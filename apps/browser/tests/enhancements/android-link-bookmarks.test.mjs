// 验证当前 APK 自动同步模块与 Windows 同步模块的双向协议。仅使用隔离服务与临时会话。
import assert from 'node:assert/strict';
import {hkdfSync, randomUUID} from 'node:crypto';
import test from 'node:test';
import {importAccountKey} from '../../overlay/chrome/browser/resources/aegis/account_crypto.js';
import {files, handler, runSync, validateBookmarkTree} from './android-link-resources.mjs';
import {startLinkFixture} from './link-loopback-fixture.mjs';
import {synchronize} from '../../overlay/chrome/browser/resources/aegis/account_sync.js';
import {collectionCall} from '../../overlay/chrome/browser/resources/aegis/account_version.js';

test('设置页不能再读取集合、派生密钥或提交所选条目', () => {
  // 即便旧页面仍缓存手动调用，资料通道只授权给当前资料的原生后台文档。
  const source = files.get(handler);
  assert.doesNotMatch(source, /bookmarkProfile|collectionProfile|verifyAdded|MobileBookmarks/);
  assert.match(source, /const bool sync_action = action == "autoProfile" \|\| action == "bookmarkKey" \|\|\s*action == "read" \|\| action == "write";/);
  assert.match(source, /action != "session" && background != sync_action/);
  assert.match(source, /IsSyncDocument\(profile, web_ui\(\)->GetWebContents\(\)\)[\s\S]*HistoryVisits\(/);
});

test('书签树只接受可无损往返的节点，不丢弃错误节点或悄悄降级为网址列表', () => {
  const link = {id: randomUUID(), title: '收藏', url: 'https://sync.example/'};
  const tree = {bar: [link], other: [], mobile: []};
  assert.equal(validateBookmarkTree(tree), tree);
  for (const item of [link, {...link, id: randomUUID(), extra: 1}, {...link, id: 'invalid'},
    {...link, id: randomUUID(), url: 'https://user@sync.example/'}, {...link, id: randomUUID(), url: 'file:///test'}]) {
    assert.throws(() => validateBookmarkTree({...tree, mobile: [item]}), /invalid/);
  }
});

// 原生接口只暴露测试账号会话和按集合派生的密钥，不访问本机实际凭据。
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

// 每个方向都传递布尔值、整数枚举和本地可选的内置搜索编号，验证加密后仍保留类型。
function browserSettings(enabled) {
  return {
    enable_do_not_track: enabled,
    'search.suggest_enabled': !enabled,
    'search.prepopulate_id': enabled ? 1 : 3,
    'browser.show_home_button': enabled,
    'download.prompt_for_download': !enabled,
    'net.network_prediction_options': enabled ? 0 : 2,
    'aegis.tracker_blocking_enabled': enabled,
    'translate.enabled': !enabled,
    'autofill.profile_enabled': enabled,
  };
}

function records(label, enabled) {
  const url = 'https://' + label + '.example/';
  return {
    bookmark_tree: {bar: [], other: [], mobile: [{id: randomUUID(), title: label, url}]},
    history_tabs: {'visits': {['13344473600123456 ' + url]: label}},
    reading_list: {[url]: {title: label, read: false}},
    addresses: {[randomUUID()]: 'AQID'},
    settings: browserSettings(enabled),
  };
}

// 两端各自保存原像。模拟平台资料存取，走真实版本解析、加密、条件写入和三方合并。
test('五项自动同步经本机 HTTP 服务从 Windows 到安卓，再从安卓更新 Windows', async t => {
  const fixture = await startLinkFixture();
  t.after(() => fixture.close());
  if (!navigator.locks) {
    Object.defineProperty(navigator, 'locks', {configurable: true, value: {request: (_, run) => run()}});
    t.after(() => { delete navigator.locks; });
  }
  const a = await accountAt(fixture.origin);
  const desktop = records('windows', true);
  const mobile = {bookmark_tree: {bar: [], other: [], mobile: []}, history_tabs: {},
    reading_list: {}, addresses: {}, settings: browserSettings(false)};
  const kinds = Object.keys(desktop);
  const pc = {...a.user, firstLink: true, epoch: randomUUID()};
  const android = {...a.user, sync: {enabled: kinds, firstLink: true, epoch: randomUUID()}};
  const pcBases = new Map(), mobileBases = new Map();
  const pcStore = {read: key => pcBases.get(key), save: (key, _, value) => pcBases.set(key, structuredClone(value))};
  const pcCall = (action, input) => {
    if (action !== 'profile') return collectionCall(a.remote, action, input);
    if (input.searchCandidate) return {available: [1, 3].includes(input.searchCandidate)};
    // Windows 的 History 快照含 visits，原生写入只收访问映射。
    if (input.value) {
      if (input.collection === 'settings') assert.deepEqual(input.before, desktop.settings);
      if (input.validate) return {};
      const next = input.collection === 'history_tabs' ? {visits: input.value} : input.value;
      desktop[input.collection] = structuredClone(next);
    }
    return structuredClone(desktop[input.collection]);
  };
  const phoneCall = (action, input) => {
    if (action === 'session') return android;
    assert.equal(input.epoch, android.sync.epoch);
    if (action === 'bookmarkKey') return a.derive(input);
    if (action !== 'autoProfile') return a.remote(action, input);
    if (input.searchCandidate) return {available: [1, 3].includes(input.searchCandidate)};
    const kind = input.collection;
    if (input.value) {
      assert.deepEqual(input.before, mobile[kind]);
      if (!input.validate) mobile[kind] = structuredClone(input.value);
    }
    return structuredClone(mobile[kind]);
  };
  const syncPhone = () => runSync(phoneCall, (_, _user, kind) => ({
    read: () => mobileBases.get(kind), save: value => mobileBases.set(kind, structuredClone(value)),
  }));
  const syncPC = async () => {
    for (const kind of kinds) await synchronize(pcCall, pc, kind, a.master, pcStore);
  };
  const compare = () => assert.deepEqual({...mobile, history_tabs: {visits: mobile.history_tabs}}, desktop);
  await syncPC();
  await assert.rejects(a.remote('write', {collection: 'settings',
    change: JSON.stringify({expected_version: 0, envelope: 'stale'})}), /409/);
  assert.equal(await syncPhone(), true);
  compare();
  const next = records('android', false);
  Object.assign(mobile, next, {history_tabs: next.history_tabs.visits});
  assert.equal(await syncPhone(), true);
  await syncPC();
  compare();
  const other = await accountAt(fixture.origin);
  assert.equal((await collectionCall(other.remote, 'read', {collection: 'settings'})).version, 0);
  await a.logout();
  await assert.rejects(a.session(), /401/);
});
