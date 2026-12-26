// 在补丁队列实际生成的 Android 模块上验证与桌面协议互通、跨账号隔离和失败恢复。
import assert from 'node:assert/strict';
import {hkdfSync, randomBytes, randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {setImmediate} from 'node:timers/promises';
import {JSDOM} from 'jsdom';
import {importAccountKey, seal, unseal} from '../../overlay/chrome/browser/resources/aegis/account_crypto.js';
import {patchedResources} from './patch-resources.mjs';

const root = 'chrome/browser/resources/aegis/';
const names = ['auto', 'mobile_base', 'merge', 'bookmarks', 'local', 'version', 'bookmark_sync', 'switches'];
const paths = names.map(name => root + 'account_' + name + '.js');
const scheduler = 'chrome/browser/ui/webui/aegis/link_background_sync.cc';
paths.push(scheduler);
const files = patchedResources('patches-android', paths, '0425-android-link-bookmarks.patch');

test('五项默认值只在原生登录核验成功后写入，已保存的空选择与部分选择不能被补开', () => {
  // 覆盖授权来源和旧版本迁移边界，不能通过刷新后台会话或页面展示授权上传。
  const source = files.get(scheduler);
  const defaults = source.split('void InitializeSyncDefaultsAfterLogin(')[1].split('bool SyncKindEnabled(')[0];
  assert.match(source, /kKinds\[\] = \{\s*"bookmark_tree", "history_tabs", "reading_list", "addresses", "settings"\};/);
  assert.match(source, /!previous.empty\(\) && !state->Find\(previous\)[\s\S]*state->Set\(previous, base::DictValue\(\)\)/);
  assert.match(defaults, /owner.empty\(\) \|\| Owner\(profile\) != owner \|\| SyncEpoch\(profile\).empty\(\) \|\|\s+State\(profile\).Find\(owner\)\) \{\s+return;/);
  assert.match(defaults, /for \(auto kind : kKinds\) \{\s+selection.Set\(kind, true\);[\s\S]*state->Set\(owner, std::move\(selection\)\);[\s\S]*CommitPendingWrite\(\)/);
  assert.equal(source.match(/InitializeSyncDefaultsAfterLogin\(/g).length, 1);
});
const urls = new Map();
// 所有相对导入都解析到同一批重放结果，防止测试混用宿主机旧资源。
function moduleURL(name) {
  if (!urls.has(name)) {
    const source = files.get(root + name).replace(/from "\.\/([^"]+)"/g, (_, child) =>
      'from "' + moduleURL(child) + '"');
    urls.set(name, 'data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
  }
  return urls.get(name);
}
const {runSync} = await import(moduleURL('account_auto.js'));
const {crypt} = await import(moduleURL('account_bookmark_sync.js'));
const tree = mobile => ({bar: [], other: [], mobile});
const bookmark = title => ({id: randomUUID(), title, url: 'https://' + title + '.example/'});
const row = (title, read = false) => ({title, read});
const dnt = 'enable_do_not_track';

test('桌面和移动使用相同的书签、三方合并、私有记录与完整版本模块', () => {
  for (const name of ['bookmarks', 'merge', 'local', 'version']) {
    const path = root + 'account_' + name + '.js';
    const desktop = readFileSync(new URL('../../overlay/' + path, import.meta.url), 'utf8');
    assert.equal(files.get(path).replaceAll('\r\n', '\n'), desktop.replaceAll('\r\n', '\n'));
  }
});

// 原生仅返回按账号、用途和盐派生的密钥。云端通过 PC 的真实信封模块读写，使用独立快照。
async function fixture(t, local) {
  if (!navigator.locks) {
    Object.defineProperty(navigator, 'locks', {configurable: true, value: {request: (_, run) => run()}});
    t.after(() => { delete navigator.locks; });
  }
  const key = randomBytes(32);
  const master = await importAccountKey(key.toString('base64'));
  const user = {origin: 'https://portal.example', id: randomUUID(),
    sync: {epoch: randomUUID(), firstLink: true, enabled: Object.keys(local)}};
  const snapshots = new Map(), bases = new Map(), events = [];
  const binding = kind => JSON.stringify(['aegis-link-v1', user.origin, user.id, kind]);
  async function desktop(kind, value) {
    const version = (snapshots.get(kind)?.version ?? 0) + 1;
    snapshots.set(kind, {version, envelope: await seal(value, master, binding(kind))});
  }
  async function cloud(kind) {
    return (await unseal(snapshots.get(kind).envelope, master, binding(kind))).value;
  }
  async function call(action, input) {
    if (action === 'session') return structuredClone(user);
    const kind = input.collection;
    events.push([action, kind]);
    assert.equal(input.account, user.id);
    assert.equal(input.epoch, user.sync.epoch);
    assert.ok(user.sync.enabled.includes(kind === 'bookmarks' ? 'bookmark_tree' : kind));
    if (action === 'autoProfile') {
      if (input.value || input.append) {
        assert.deepEqual(input.before ?? input.expected, local[kind]);
        if (!input.validate) local[kind] = structuredClone(input.value ?? input.append);
      }
      return structuredClone(local[kind]);
    }
    if (action === 'bookmarkKey') {
      const scope = input.baseline ? 'mobile-base:' + kind : kind;
      return Buffer.from(hkdfSync('sha256', key, Buffer.from(input.salt, 'base64'), binding(scope), 32))
          .toString('base64');
    }
    if (action === 'read') return JSON.stringify({data: snapshots.get(kind) ?? {version: 0}});
    assert.equal(action, 'write');
    const {expected_version, envelope} = JSON.parse(input.change);
    const current = snapshots.get(kind)?.version ?? 0;
    if (current !== expected_version) throw Error('conflict');
    const {value} = await unseal(envelope, master, binding(kind));
    await desktop(kind, value);
    return JSON.stringify({data: {version: current + 1}});
  }
  const sync = (bridge = call) => runSync(bridge, (_, account, kind) => {
    const id = account.id + '/' + kind;
    return {
      async read() { return structuredClone(bases.get(id)); },
      async save(value) { bases.set(id, structuredClone(value)); },
    };
  });
  return {sync, desktop, cloud, events, call, user, snapshots};
}

test('五类资料和 PC 往返，保留桌面专属字段，传播改名、移动、已读和精确删除，空轮不重写', async t => {
  const entry = bookmark('local'), address = randomUUID();
  const visit = '13344473600123456 https://visit.example/';
  const secret = visit + '?private=1';
  const url = 'https://read.example/';
  const local = {
    bookmark_tree: tree([entry]), history_tabs: {[visit]: '访问'}, reading_list: {},
    settings: {[dnt]: false}, addresses: {[address]: 'AQID'},
  };
  const {sync, desktop, cloud, events} = await fixture(t, local);
  const folder = {id: randomUUID(), title: '目录', children: [bookmark('desktop')]};
  await desktop('bookmark_tree', {...tree([]), bar: [folder]});
  await desktop('reading_list', {[url]: row('文章'), [url + '#a']: row('隐私')});
  await desktop('history_tabs', {visits: {[secret]: '隐私'}});
  await desktop('settings', {[dnt]: true, other: 15});
  assert.equal(await sync(), true);
  assert.deepEqual(local.bookmark_tree.bar, [folder]);
  assert.deepEqual(local.settings, {[dnt]: true});
  assert.deepEqual(local.reading_list, {[url]: row('文章')});
  assert.deepEqual(local.history_tabs, {[visit]: '访问'});
  const changed = {...entry, title: '桌面改名'};
  await desktop('bookmark_tree', {...tree([changed]), bar: [folder]});
  local.bookmark_tree.other.push(local.bookmark_tree.mobile.pop());
  local.reading_list[url].read = true;
  local.history_tabs = {};
  local.settings[dnt] = false;
  await desktop('addresses', {[address]: 'BAUG'});
  assert.equal(await sync(), true);
  assert.deepEqual((await cloud('bookmark_tree')).other, [changed]);
  assert.deepEqual(local.bookmark_tree.other, [changed]);
  assert.deepEqual(await cloud('settings'), {[dnt]: false, other: 15});
  assert.deepEqual(await cloud('reading_list'), {[url]: row('文章', true), [url + '#a']: row('隐私')});
  assert.deepEqual(await cloud('history_tabs'), {visits: {[secret]: '隐私'}});
  assert.deepEqual(local.addresses, {[address]: 'BAUG'});
  events.length = 0;
  assert.equal(await sync(), true);
  assert.equal(events.some(([op]) => op === 'write'), false);
});

test('首次迁移旧书签时只读旧集合，为重复项分配不同 ID，无法解密时不创建空树', async t => {
  const local = {bookmark_tree: tree([])};
  const {sync, desktop, cloud, events, snapshots} = await fixture(t, local);
  const link = {title: '旧版收藏', url: 'https://legacy.example/'};
  await desktop('bookmarks', [link, link]);
  const sealed = snapshots.get('bookmarks').envelope;
  snapshots.get('bookmarks').envelope = 'invalid';
  assert.equal(await sync(), false);
  assert.equal(snapshots.has('bookmark_tree'), false);
  snapshots.get('bookmarks').envelope = sealed;
  assert.equal(await sync(), true);
  const {bar} = await cloud('bookmark_tree');
  assert.equal(bar.length, 2);
  assert.notEqual(bar[0].id, bar[1].id);
  assert.deepEqual(bar, local.bookmark_tree.bar);
  assert.deepEqual(events.filter(([op]) => op === 'write'), [['write', 'bookmark_tree']]);
});

test('关闭全部类别不读资料，切换账号不上传旧目录，重登保留未关联记录', async t => {
  const privateEntry = bookmark('private');
  const local = {bookmark_tree: tree([privateEntry])};
  const {sync, user, events, cloud} = await fixture(t, local);
  user.sync.enabled = ['passwords', 'unknown'];
  assert.equal(await sync(), true);
  assert.deepEqual(events, []);
  user.sync = {enabled: ['bookmark_tree'], firstLink: false, epoch: randomUUID()};
  assert.equal(await sync(), true);
  assert.deepEqual(await cloud('bookmark_tree'), tree([]));
  const shared = bookmark('new');
  local.bookmark_tree.mobile.push(shared);
  assert.equal(await sync(), true);
  assert.deepEqual(await cloud('bookmark_tree'), tree([shared]));
  user.sync.epoch = randomUUID();
  assert.equal(await sync(), true);
  assert.deepEqual(local.bookmark_tree, tree([privateEntry, shared]));
  assert.deepEqual(await cloud('bookmark_tree'), tree([shared]));
});

test('同一条目两端冲突保留各自版本，单类损坏不影响其他类别，登录失效立即停止', async t => {
  const url = 'https://item.example/';
  const local = {reading_list: {[url]: row('原始')}, settings: {[dnt]: true}};
  const {sync, desktop, cloud, snapshots, call, events} = await fixture(t, local);
  assert.equal(await sync(), true);
  local.reading_list[url] = row('手机');
  await desktop('reading_list', {[url]: row('桌面')});
  assert.equal(await sync(), false);
  assert.equal(await sync(), false);
  assert.equal(local.reading_list[url].title, '手机');
  assert.equal((await cloud('reading_list'))[url].title, '桌面');
  snapshots.get('reading_list').envelope = 'invalid';
  local.settings[dnt] = false;
  assert.equal(await sync(), false);
  assert.equal((await cloud('settings'))[dnt], false);
  events.length = 0;
  assert.equal(await sync((op, input) => {
    if (op === 'read') throw 'signin';
    return call(op, input);
  }), false);
  assert.ok(events.every(([, kind]) => kind === 'reading_list'));
});

test('CAS 争用最多重试一次，本地回读失败时不报告完成，密钥区分基线和云端', async t => {
  const local = {reading_list: {'https://a.example/': row('A')}};
  const {sync, call, desktop, cloud, user} = await fixture(t, local);
  let writes = 0;
  assert.equal(await sync((op, input) => {
    if (op === 'write') { writes++; throw Error('conflict'); }
    return call(op, input);
  }), false);
  assert.equal(writes, 2);
  await desktop('reading_list', {'https://b.example/': row('B')});
  assert.equal(await sync((op, input) => {
    if (op === 'autoProfile' && input.value && !input.validate) return {};
    return call(op, input);
  }), false);
  assert.equal(await sync(), true);
  assert.deepEqual(await cloud('reading_list'), local.reading_list);
  const scoped = (op, input) => call(op, {...input, epoch: user.sync.epoch});
  const sealed = await crypt(scoped, user, 'reading_list', undefined, {ids: ['private']}, true);
  await assert.rejects(crypt(scoped, user, 'reading_list', sealed));
  assert.deepEqual(await crypt(scoped, user, 'reading_list', sealed, undefined, true), {ids: ['private']});
});

// 每个用例单独挂载补丁生成的开关面板，并由测试决定原生桥何时返回。
function switchesFixture(t, call) {
  const dom = new JSDOM('<main><div id="summary"></div></main>', {runScripts: 'outside-only', pretendToBeVisual: true});
  const w = dom.window;
  const controller = new w.AbortController();
  t.after(() => { controller.abort(); w.close(); });
  const main = w.document.querySelector('main');
  w.eval(files.get(root + 'account_switches.js').replace('export function', 'globalThis.panel = function'));
  const show = w.panel(main, controller.signal, call, 'zh-CN', () => assert.fail('不应触发额外会话重试'));
  return {show, main, controller};
}

test('开启时只接受当前账号的确认点击，取消和换号都不授权，退出后迟到结果不能重绘', async t => {
  const gate = Promise.withResolvers(), requests = [];
  const {show, main, controller} = switchesFixture(t, (op, input) => {
    requests.push([op, input]);
    return gate.promise;
  });
  const user = {id: 'A', email: 'a@example.test', sync: {epoch: 'epoch-a', enabled: []}};
  show(user);
  const toggle = main.querySelector('input');
  const dialog = main.querySelector('dialog');
  // JSDOM 不提供原生模态层，模拟开关状态。真正的瞬时手势另在模拟器上验证。
  dialog.showModal = () => { dialog.open = true; };
  dialog.close = () => { dialog.open = false; };
  const [cancel, accept] = dialog.querySelectorAll('button');
  assert.equal(main.querySelectorAll('[role=switch]').length, 5);
  toggle.click();
  assert.equal(dialog.open, true);
  assert.ok(dialog.textContent.includes(user.email));
  cancel.click();
  assert.equal(toggle.checked, false);
  toggle.click();
  show({...user, id: 'B', sync: {...user.sync, epoch: 'epoch-b'}});
  assert.equal(dialog.open, false);
  accept.click();
  assert.equal(requests.length, 0);
  show(user);
  toggle.click();
  // 同一会话的定时刷新不会让尚未授权的类别自动开启。
  show(structuredClone(user));
  assert.equal(requests.length, 0);
  accept.click();
  assert.equal(requests.length, 1);
  assert.equal(requests[0][0], 'syncKind');
  assert.equal(requests[0][1].epoch, user.sync.epoch);
  show(null);
  gate.resolve({...user.sync, enabled: ['bookmark_tree']});
  await setImmediate();
  assert.equal(main.querySelector('section').hidden, true);
  controller.abort();
  assert.equal(main.querySelector('section'), null);
});

test('关闭分类等待原生保存回执，刷新不提前确认，全部关闭后禁用立即同步', async t => {
  const gate = Promise.withResolvers();
  const user = {id: 'A', sync: {epoch: 'epoch-a', enabled: ['addresses']}};
  const actions = [];
  const {show, main} = switchesFixture(t, (op, input) => {
    actions.push([op, input.collection, input.enabled]);
    return op === 'syncNow' ? Promise.resolve(user.sync) : gate.promise;
  });
  show(user);
  const toggle = main.querySelector('[data-kind="addresses"]');
  const now = main.querySelector('section > div > button');
  now.click();
  await setImmediate();
  toggle.click();
  // 定时会话核验可能已经读到内存中的新值，需等待这次保存完成才能向用户回显。
  const off = {...user.sync, enabled: []};
  show({...user, sync: off});
  assert.equal(toggle.checked, true);
  assert.equal(toggle.disabled, true);
  gate.resolve(off);
  await setImmediate();
  assert.equal(toggle.checked, false);
  assert.equal(toggle.disabled, false);
  assert.equal(now.disabled, true);
  assert.deepEqual(actions, [['syncNow', undefined, undefined], ['syncKind', 'addresses', false]]);
});
