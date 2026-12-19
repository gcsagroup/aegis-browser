// Android 补丁里的真实模块对接桌面端 v2 信封。模拟门户和原生书签库，不碰登录 Cookie。
import assert from 'node:assert/strict';
import {hkdfSync, randomBytes, randomUUID} from 'node:crypto';
import test from 'node:test';
import {importAccountKey, seal, unseal} from '../../overlay/chrome/browser/resources/aegis/account_crypto.js';
import {patchedResources} from './patch-resources.mjs';
import {startLinkFixture} from './link-loopback-fixture.mjs';
import {synchronize} from '../../overlay/chrome/browser/resources/aegis/account_sync.js';
import {collectionCall} from '../../overlay/chrome/browser/resources/aegis/account_version.js';

const base = 'chrome/browser/resources/aegis/';
const moduleName = base + 'account_bookmark_sync.js';
const version = base + 'account_version.js';
const sources = patchedResources('patches-android', [moduleName, version], '0419-android-link-bookmarks.patch');
const asModule = body => 'data:text/javascript;base64,' + Buffer.from(body).toString('base64');
const sync = await import(asModule(sources.get(moduleName).replace('./account_version.js', asModule(sources.get(version)))));
const user = {id: 'test-user', email: 'a@example.net', origin: 'https://portal.example'};
const binding = JSON.stringify(['aegis-link-v1', user.origin, user.id, 'bookmark_tree']);
const item = name => ({id: randomUUID(), title: name, url: 'https://' + name + '.example/'});

test('Android 只追加已勾选的网页，保留目录、重复项、完整 Int64 版本及原有移动收藏', async () => {
  const key = randomBytes(32);
  const master = await importAccountKey(key.toString('base64'));
  const old = item('old'), upload = item('upload'), omitted = item('omitted');
  const local = [old, upload, omitted];
  const download = item('download');
  const remote = {
    bar: [{title: '目录', id: randomUUID(), children: [download, {...download, id: randomUUID()}]}],
    mobile: [old], other: [{...item('unsafe'), url: 'javascript:void(0)'}],
  };
  const envelope = await seal(remote, master, binding);
  let updated, appended;
  const call = async (op, input) => {
    if (op === 'session') return user;
    assert.equal(input.account, user.id);
    assert.equal(input.collection, 'bookmark_tree');
    if (op === 'bookmarkProfile') {
      if (input.append) {
        assert.deepEqual(input.expected, local);
        appended = input.append;
      }
      return local;
    }
    if (op === 'read') return '{"data":{"version":9007199254740993,"envelope":"' + envelope + '"}}';
    if (op === 'bookmarkKey') {
      const salt = Buffer.from(input.salt, 'base64');
      assert.equal(salt.byteLength, 16);
      return Buffer.from(hkdfSync('sha256', key, salt, binding, 32)).toString('base64');
    }
    assert.equal(op, 'write');
    assert.match(input.change, /"expected_version":9007199254740993,/);
    updated = (await unseal(JSON.parse(input.change).envelope, master, binding)).value;
    return '{"data":{"version":9007199254740994}}';
  };
  const preview = await sync.compareBookmarks(call, user);
  assert.deepEqual(preview.upload, [upload, omitted]);
  assert.deepEqual(preview.download, [download]);
  assert.equal(updated, undefined);
  await sync.commitBookmarks(call, user, preview, new Set([upload.id, download.id]));
  assert.deepEqual(updated, {...remote, mobile: [old, upload]});
  assert.deepEqual(appended, [download]);
});

test('Android 换号、旧集合、本机变化、重复 UUID 和不明字段拒绝写入', async () => {
  const original = item('example');
  let local = [original], current = user, legacy = 0;
  const call = async (op, input) => {
    if (op === 'session') return current;
    if (op === 'bookmarkProfile' && !input.append) return local;
    if (op === 'read') return JSON.stringify({data: {version: input.collection === 'bookmarks' ? legacy : 0}});
    assert.fail('不可写入');
  };
  const initial = await sync.compareBookmarks(call, user);
  const commit = () => sync.commitBookmarks(call, user, initial, new Set([original.id]));
  current = {...user, id: 'other'};
  await assert.rejects(commit, /signin/);
  current = user;
  legacy = 1;
  await assert.rejects(commit, /legacy/);
  legacy = 0;
  local = [item('changed')];
  await assert.rejects(commit, /conflict/);
  const tree = {bar: [original], other: [], mobile: []};
  assert.throws(() => sync.mobilePlan([], {...tree, mobile: [original]}), /invalid/);
  assert.throws(() => sync.mobilePlan([], {...tree, extra: true}), /invalid/);
  assert.deepEqual(sync.mobilePlan([{...item('secret'), url: 'https://user:secret@example.net/'}], tree).upload, []);
});

for (const kind of ['reading_list', 'history_tabs']) {
  test('Android ' + kind + ' 与桌面密文互通，手动合并，不传敏感网址或其他集合', async () => {
    const historic = kind === 'history_tabs';
    const key = randomBytes(32);
    const master = await importAccountKey(key.toString('base64'));
    const domain = JSON.stringify(['aegis-link-v1', user.origin, user.id, kind]);
    const prefix = historic ? '13344473600123457 ' : '';
    const entry = (title, read = false) => historic ? title : {title, read};
    const selected = prefix + 'https://selected.example/';
    const incoming = prefix + 'https://incoming.example/';
    const omitted = prefix + 'https://omitted.example/';
    const local = {[selected]: entry('选中'), [omitted]: entry('未选')};
    const remote = {[incoming]: entry('桌面网页', true),
      [prefix + 'https://user:secret@private.example/']: entry('不可导入')};
    const payload = rows => historic ? {visits: rows} : rows;
    const envelope = await seal(payload(remote), master, domain);
    let written, added;
    const call = async (op, input) => {
      if (op === 'session') return user;
      assert.equal(input.collection, kind);
      if (op === 'collectionProfile') {
        if (!input.append) return local;
        assert.deepEqual(input.expected, local);
        added = input.append;
        return {};
      }
      if (op === 'read') return JSON.stringify({data: {version: 8, envelope}});
      if (op === 'bookmarkKey') {
        return Buffer.from(hkdfSync('sha256', key, Buffer.from(input.salt, 'base64'), domain, 32)).toString('base64');
      }
      assert.equal(op, 'write');
      const change = JSON.parse(input.change);
      assert.equal(change.expected_version, 8);
      written = (await unseal(change.envelope, master, domain)).value;
      return '{"data":{"version":9}}';
    };
    const preview = await sync.compareBookmarks(call, user, kind);
    assert.deepEqual(preview.upload.map(row => row.id), [selected, omitted]);
    assert.deepEqual(preview.download.map(row => row.id), [incoming]);
    assert.equal(written, undefined);
    assert.equal(added, undefined);
    await assert.rejects(sync.commitBookmarks(call, {...user, id: 'other'}, preview, new Set([selected])), /signin/);
    await sync.commitBookmarks(call, user, preview, new Set([selected, incoming]));
    assert.deepEqual(written, payload({...remote, [selected]: local[selected]}));
    assert.deepEqual(added, {[incoming]: remote[incoming]});
  });
}

test('Android 拒绝未授权集合并在本机历史变化时停止同步', async () => {
  let local = {'13344473600123458 https://example.org/': '网页'};
  const call = async op => {
    if (op === 'session') return user;
    if (op === 'collectionProfile') return local;
    if (op === 'read') return '{"data":{"version":0}}';
    assert.fail('不可写入');
  };
  await assert.rejects(sync.compareBookmarks(call, user, 'addresses'), /invalid/);
  const plan = await sync.compareBookmarks(call, user, 'history_tabs');
  local = {};
  await assert.rejects(sync.commitBookmarks(call, user, plan, new Set([plan.upload[0].id])), /conflict/);
});

// 只模拟原生 WebUI 的本机资料、认证和密钥桥接。移动端对比/提交、桌面端三方合并和两侧密文都走产品模块。
async function accountAt(origin) {
  const cookie = 'aegis_test_session=' + randomUUID();
  let user, csrf;
  const request = async (method, path, body) => {
    const headers = {cookie};
    if (user) headers['X-Aegis-Browser-Account'] = user.id;
    if (method !== 'GET') Object.assign(headers, {
      Origin: origin, 'Content-Type': 'application/json', 'X-CSRF-Token': csrf,
    });
    const response = await fetch(origin + '/api/v1/' + path, {
      method, headers, body, redirect: 'error', signal: AbortSignal.timeout(5000),
    });
    const text = await response.text();
    if (!response.ok) throw new Error(String(response.status));
    return text;
  };
  const session = async () => {
    const {data} = JSON.parse(await request('GET', 'auth/session'));
    csrf = data.csrf_token;
    user = {...data.principal, origin};
    return user;
  };
  await session();
  const key = JSON.parse(await request('POST', 'me/browser-sync/key', '{}')).data.key;
  const master = await importAccountKey(key);
  const remote = (op, input) => request(op === 'write' ? 'PUT' : 'GET',
    'me/browser-sync/' + input.collection, input.change);
  return {
    user, session, master, remote,
    logout: () => request('POST', 'auth/logout', '{}'),
    derive(input) {
      const context = JSON.stringify(['aegis-link-v1', origin, user.id, input.collection]);
      return Buffer.from(hkdfSync('sha256', Buffer.from(key, 'base64'), Buffer.from(input.salt, 'base64'),
        context, 32)).toString('base64');
    },
  };
}

test('本机空账号往返三类资料，验证加密、桌面合并、版本争用、换号和退出', async t => {
  const fixture = await startLinkFixture();
  t.after(() => fixture.close());
  if (!navigator.locks) {
    Object.defineProperty(navigator, 'locks', {configurable: true, value: {request: (_, action) => action()}});
    t.after(() => { delete navigator.locks; });
  }
  const a = await accountAt(fixture.origin);
  const b = await accountAt(fixture.origin);
  assert.notEqual(a.user.id, b.user.id);
  // 桌面首次关联时三类资料共用同一次登录，各自的基线只能在账号和集合绑定内复用。
  const desktopUser = {...a.user, epoch: randomUUID(), firstLink: true};
  for (const kind of ['bookmark_tree', 'history_tabs', 'reading_list']) {
    const bookmarks = kind === 'bookmark_tree', history = kind === 'history_tabs';
    const entry = n => {
      const url = 'https://fixture.example.invalid/item-' + n + '/';
      const title = '合成记录 ' + n;
      if (bookmarks) return {id: randomUUID(), title, url};
      if (history) return [String(13344473600123456n + BigInt(n)) + ' ' + url, title];
      return [url, {title, read: n % 2 === 0}];
    };
    const entries = Array.from({length: 64}, (_, n) => entry(n));
    const local = bookmarks ? entries : Object.fromEntries(entries);
    const native = async (action, input) => {
      if (action === 'session') return a.session();
      assert.equal(input.account, a.user.id);
      if (action === 'bookmarkKey') return a.derive(input);
      if (action === (bookmarks ? 'bookmarkProfile' : 'collectionProfile')) {
        if (input.append) {
          assert.deepEqual(input.expected, local);
          if (bookmarks) local.push(...input.append);
          else Object.assign(local, input.append);
        }
        return structuredClone(local);
      }
      assert.ok(['read', 'write'].includes(action));
      return a.remote(action, input);
    };
    const initial = await sync.compareBookmarks(native, a.user, kind);
    assert.equal(initial.remote.version, 0);
    assert.equal(initial.upload.length, 64);
    const choices = new Set(initial.upload.slice(0, 32).map(row => row.id));
    await sync.commitBookmarks(native, a.user, initial, choices);
    const stale = await sync.compareBookmarks(native, a.user, kind);
    assert.equal(stale.upload.length, 32);
    const asDesktop = rows => bookmarks ? {bar: [], other: [], mobile: rows}
      : history ? {visits: Object.fromEntries(rows)} : Object.fromEntries(rows);
    let desktop = asDesktop([]), baseline;
    const desktopBridge = async (action, input) => {
      assert.equal(input.account, desktopUser.id);
      assert.equal(input.collection, kind);
      if (action === 'profile') {
        if (!Object.hasOwn(input, 'value')) return structuredClone(desktop);
        assert.deepEqual(input.before, desktop);
        // link_history.cc 读取时返回 {visits}，写入时只接收访问记录映射。
        if (history) assert.ok(!Object.hasOwn(input.value, 'visits'));
        desktop = structuredClone(history ? {visits: input.value} : input.value);
        return true;
      }
      assert.ok(['read', 'write'].includes(action));
      return a.remote(action, input);
    };
    const boundKey = JSON.stringify(['aegis-link-v1', desktopUser.origin, desktopUser.id, kind]);
    const store = {
      async read(key) {
        assert.equal(key, boundKey);
        return structuredClone(baseline);
      },
      async save(key, master, next) {
        assert.equal(key, boundKey);
        assert.equal(master, a.master);
        assert.equal(next.epoch, desktopUser.epoch);
        baseline = structuredClone(next);
      },
    };
    const call = (action, input) => collectionCall(desktopBridge, action, input);
    const rejectLegacy = () => assert.fail('空账号不应发生旧协议迁移');
    const desktopSync = () => synchronize(call, desktopUser, kind, a.master, store, rejectLegacy);
    // 门户返回的账号信息本身不能替代原生登录会话，也不能触发本地或远端读写。
    await assert.rejects(synchronize(() => assert.fail('缺少会话时不可访问资料'),
      a.user, kind, a.master, store), /account/);
    await desktopSync();
    const transferred = entries.slice(0, 32);
    assert.deepEqual(desktop, asDesktop(transferred));
    const added = entry(100);
    desktop = asDesktop([...transferred, added]);
    await desktopSync();
    const staleChoice = new Set([stale.upload[0].id]);
    await assert.rejects(sync.commitBookmarks(native, a.user, stale, staleChoice), /conflict/);
    await assert.rejects(sync.commitBookmarks(native, b.user, stale, staleChoice), /signin/);
    const updated = await sync.compareBookmarks(native, a.user, kind);
    assert.equal(updated.download.length, 1);
    await sync.commitBookmarks(native, a.user, updated, new Set([updated.download[0].id]));
    assert.deepEqual(bookmarks ? local.at(-1) : local[added[0]], bookmarks ? added : added[1]);
    const final = await sync.compareBookmarks(native, a.user, kind);
    assert.equal(final.download.length, 0);
    assert.equal(final.upload.length, 32);
    assert.equal(JSON.parse(await b.remote('read', {collection: kind})).data.version, 0);

    // 八个独立客户端同时用同一个版本提交，最多一个可以成功。
    const change = JSON.stringify({expected_version: final.remote.version, envelope: final.remote.envelope});
    const concurrent = await Promise.allSettled(Array.from({length: 8}, () =>
      a.remote('write', {collection: kind, change})));
    assert.equal(concurrent.filter(r => r.status === 'fulfilled').length, 1);
    assert.equal(concurrent.filter(r => r.reason?.message === '409').length, 7);
  }
  await a.logout();
  await assert.rejects(a.session(), /401/);
  await assert.rejects(a.remote('read', {collection: 'history_tabs'}), /401/);
  assert.equal((await b.session()).id, b.user.id);
  await b.logout();
});

test('移动端加密同步只传选中的普通地址和明确选择方向的请勿跟踪设置', async t => {
  const fixture = await startLinkFixture();
  t.after(() => fixture.close());
  const a = await accountAt(fixture.origin);
  const home = randomUUID(), other = randomUUID(), remoteId = randomUUID();
  // 用合成内容替代原生地址卡片，只有原生校验后生成的脱敏摘要能进入列表。
  const local = {
    addresses: {[home]: 'YWJj', [other]: 'cXdl'},
    settings: {enable_do_not_track: false},
  };
  const added = {[remoteId]: 'YWJk'};
  const cloud = {
    addresses: added,
    settings: {enable_do_not_track: true, 'webkit.webprefs.default_fixed_font_size': 14},
  };
  const context = kind => JSON.stringify(['aegis-link-v1', a.user.origin, a.user.id, kind]);
  for (const [collection, data] of Object.entries(cloud)) {
    const envelope = await seal(data, a.master, context(collection));
    await a.remote('write', {collection, change: JSON.stringify({expected_version: 0, envelope})});
  }
  let checks = 0;
  const native = async (op, input) => {
    if (op === 'session') return a.session();
    if (op === 'bookmarkKey') return a.derive(input);
    if (op !== 'collectionProfile') return a.remote(op, input);
    if (input.preview)
      return Object.fromEntries(Object.keys(input.preview).map(key => [key, '测试城市 · ***123']));
    const rows = local[input.collection];
    if (input.verifyAdded) {
      assert.deepEqual(input.verifyAdded, added);
      return {pending: ++checks === 1};
    }
    if (input.append) {
      assert.deepEqual(input.expected, rows);
      Object.assign(rows, input.append);
    }
    return structuredClone(rows);
  };
  const readCloud = async kind => {
    const {data} = JSON.parse(await a.remote('read', {collection: kind}));
    return (await unseal(data.envelope, a.master, context(kind))).value;
  };
  const withoutDuplicates = await sync.compareBookmarks(async (op, input) => {
    const response = await native(op, input);
    if (input?.preview) {
      response[remoteId] = null;
      response[other] = null;
    }
    return response;
  }, a.user, 'addresses');
  assert.equal(withoutDuplicates.download.length, 0);
  assert.deepEqual(withoutDuplicates.upload.map(row => row.id), [home]);
  const addresses = await sync.compareBookmarks(native, a.user, 'addresses');
  assert.equal(addresses.upload.length, 2);
  assert.equal(addresses.download[0].title, '测试城市 · ***123');
  assert.equal(addresses.download[0].url.includes(remoteId), false);
  // 入队不等于落库。回读失败时拒绝报告成功，也不再提交一次。
  let submitted = 0;
  await assert.rejects(sync.commitBookmarks(async (op, input) => {
    if (input?.append) {
      ++submitted;
      return {};
    }
    if (input?.verifyAdded) throw Error('conflict');
    return native(op, input);
  }, a.user, addresses, new Set([remoteId])), /conflict/);
  assert.equal(submitted, 1);
  await sync.commitBookmarks(native, a.user, addresses, new Set([home, remoteId]));
  assert.equal(checks, 2);
  assert.deepEqual(await readCloud('addresses'), {...added, [home]: 'YWJj'});
  assert.deepEqual(local.addresses, {...added, [home]: 'YWJj', [other]: 'cXdl'});
  await assert.rejects(sync.commitBookmarks(native, a.user, addresses, new Set([other])), /conflict/);
  const preview = await sync.compareBookmarks(native, a.user, 'settings');
  await assert.rejects(sync.commitBookmarks(native, a.user, preview, new Set(['send', 'receive'])), /invalid/);
  assert.deepEqual(await readCloud('settings'), cloud.settings);
  await sync.commitBookmarks(native, a.user, preview, new Set(['receive']));
  assert.deepEqual(local.settings, {enable_do_not_track: true});
  await assert.rejects(sync.commitBookmarks(native, a.user, preview, new Set(['send'])), /conflict/);
  local.settings.enable_do_not_track = false;
  const changed = await sync.compareBookmarks(native, a.user, 'settings');
  await sync.commitBookmarks(native, a.user, changed, new Set(['send']));
  assert.deepEqual(await readCloud('settings'), {...cloud.settings, enable_do_not_track: false});
  const done = await sync.compareBookmarks(native, a.user, 'settings');
  assert.deepEqual([done.upload, done.download], [[], []]);
  await a.logout();
});
