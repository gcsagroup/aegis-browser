// 在补丁队列实际生成的 Android 模块上验证与桌面协议互通、跨账号隔离和失败恢复。
import assert from 'node:assert/strict';
import {hkdfSync, randomBytes, randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {setImmediate} from 'node:timers/promises';
import {runInContext} from 'node:vm';
import {JSDOM} from 'jsdom';
import {catalog} from '../../overlay/chrome/browser/resources/aegis/account_catalog.js';
import {importAccountKey, seal, unseal} from '../../overlay/chrome/browser/resources/aegis/account_crypto.js';
import {crypt, files, handler, root, runSync, scheduler} from './android-link-resources.mjs';

test('设置页只提交开关，后台独立处理定时重试和全部关闭', () => {
  // 旧页面也不能通过原生桥请求立即同步。更改选择仍需登录代次、用户手势和持久化回执。
  const source = files.get(handler);
  assert.doesNotMatch(source, /"syncNow"|"syncState"/);
  const choice = source.split('if (action == "syncKind") {')[1].split('if (sync_action)')[0];
  assert.match(choice, /CanAccessSync\(input\)[\s\S]*Field\(input, "epoch"\) != epoch_/);
  assert.match(choice, /ConsumeTransientUserActivation\(\)[\s\S]*SetSyncKind\([\s\S]*CommitPendingWrite\([\s\S]*SyncChoiceSaved/);
  const background = files.get(scheduler);
  assert.match(background, /void Finish\(bool success\)[\s\S]*&Scheduler::Rest/);
  assert.match(background, /void Rest\(\)[\s\S]*else if \(Enabled\(profile_\)\)[\s\S]*&Scheduler::Run/);
});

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
// 普通五项全关时仍须允许已授权设备恢复密码库，普通后台页面不得建立新授权。
test('密码库恢复与交互授权走独立路径，绑定前台手势和当前登录代次', () => {
  const source = files.get(handler);
  const choice = source.split('if (action == "passwordSync") {')[1].split('if (action == "syncKind")')[0];
  assert.match(choice, /!session \|\| background [^]*!CanAccessSync\(input\)[^]*Field\(input, "epoch"\) != epoch_/);
  assert.match(choice, /ConsumeTransientUserActivation\(\)[^]*vault_consent_->Enable/);
  assert.match(source, /IsSyncDocument\(profile, web_ui\(\)->GetWebContents\(\)\)[^]*ResumeVaultSession/);
  const schedulerCode = files.get(scheduler).split('bool Enabled(Profile* profile) {')[1].split('class Scheduler')[0];
  assert.match(schedulerCode, /!owner.empty\(\)[^]*GetDict\(kVaultDevices\)[^]*FindBool\("sync:" \+ owner\).value_or\(false\)/);
});

const tree = mobile => ({bar: [], other: [], mobile});
const bookmark = title => ({id: randomUUID(), title, url: 'https://' + title + '.example/'});
const row = (title, read = false) => ({title, read});
const dnt = 'enable_do_not_track';
const prompt = 'download.prompt_for_download';
const suggest = 'search.suggest_enabled';
const preload = 'net.network_prediction_options';
const engine = 'search.prepopulate_id';

test('两端原生适配器共用可写清单，下载询问和主页使用安卓实际入口', () => {
  // 这些字段分别依赖浏览器服务、平台枚举和 Java 开关，不能把整份 PrefService 暴露给网页。
  const path = 'chrome/browser/ui/webui/aegis/link_sync_settings.';
  for (const ext of ['cc', 'h']) {
    const desktop = readFileSync(new URL('../../overlay/' + path + ext, import.meta.url), 'utf8');
    assert.equal(files.get(path + ext).replaceAll('\r\n', '\n'), desktop.replaceAll('\r\n', '\n'));
  }
  const source = files.get(path + 'cc');
  assert.match(files.get(handler), /rows = aegis::link::SyncSettings\(profile, input\)/);
  assert.match(source, /IsUserModifiable\(\)/);
  assert.match(source, /kPromptForDownloadAndroid[\s\S]*DownloadPromptStatus::DONT_SHOW/);
  // 生成的非共享 JNI 头只能由注册 AegisSettings 的桥接文件引入。
  assert.doesNotMatch(source, /AegisSettings_jni\.h/);
  assert.match(source, /AndroidHomeButtonForSync\(\)[\s\S]*ApplySyncedAndroidHomeButton\(value.GetBool\(\)\)/);
  assert.match(source, /CanDefaultSearchProviderBeModifiedByUser[\s\S]*CanMakeDefault/);
  assert.match(source, /kTrackerBlockingEnabled, &AegisService::SetTrackerBlockingEnabled/);
  // 地区历史不是当前资格。功能关闭或账号不符合条件时不得仅凭历史同步。
  assert.match(source, /kUniversalOptOutSettings[\s\S]*opt_out->IsEligible\(\)/);
  assert.doesNotMatch(source, /kUniversalOptOutEligible/);
  assert.doesNotMatch(source, /kModelApiKey|kAgentEnabled|kFingerprintFarblingSecret|kSiteGeolocationPins/);
});

test('桌面和移动使用相同的书签、三方合并、私有记录与完整版本模块', () => {
  for (const name of ['bookmarks', 'merge', 'local', 'settings', 'version']) {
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
      if (input.value) {
        assert.deepEqual(input.before, local[kind]);
        if (!input.validate) local[kind] = structuredClone(input.value);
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
  return {sync, desktop, cloud, events, call, user, snapshots, bases};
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

test('从单项基线升级，逐项合并新增字段、受管项和桌面专属值，关闭后不再访问设置', async t => {
  // 已有的账号值优先。缺失字段从本机补齐，不把受管项缺席或旧版缺键当成删除。
  const local = {settings: {[dnt]: false}};
  const {sync, desktop, cloud, events, user} = await fixture(t, local);
  assert.equal(await sync(), true);
  const fixed = 'webkit.webprefs.default_fixed_font_size';
  Object.assign(local.settings, {[suggest]: true, [prompt]: false});
  await desktop('settings', {[dnt]: false, [prompt]: true, [fixed]: 17});
  assert.equal(await sync(), true);
  assert.deepEqual(local.settings, {[dnt]: false, [suggest]: true, [prompt]: true});
  assert.deepEqual(await cloud('settings'), {...local.settings, [fixed]: 17});
  delete local.settings[prompt];
  local.settings[suggest] = false;
  await desktop('settings', {[dnt]: true, [suggest]: true, [prompt]: false, [fixed]: 16});
  assert.equal(await sync(), true);
  assert.deepEqual(local.settings, {[dnt]: true, [suggest]: false});
  assert.deepEqual(await cloud('settings'), {...local.settings, [prompt]: false, [fixed]: 16});
  user.sync.enabled = [];
  events.length = 0;
  local.settings[suggest] = true;
  assert.equal(await sync(), true);
  assert.deepEqual(events, []);
  assert.equal((await cloud('settings'))[suggest], false);
});

test('全局隐私控制不可用时保留账号值，恢复资格后才允许双向变更', async t => {
  // 模拟原生服务只在有资格的设备上返回该字段。资格变化不能上传删除或覆盖云端选择。
  const gpc = 'universal_optout.enabled';
  const local = {settings: {[suggest]: true}};
  const {sync, desktop, cloud} = await fixture(t, local);
  await desktop('settings', {[gpc]: true});
  assert.equal(await sync(), true);
  assert.deepEqual(local.settings, {[suggest]: true});
  assert.deepEqual(await cloud('settings'), {[gpc]: true, [suggest]: true});
  local.settings[gpc] = false;
  assert.equal(await sync(), true);
  assert.equal(local.settings[gpc], true);
  local.settings[gpc] = false;
  assert.equal(await sync(), true);
  assert.equal((await cloud('settings'))[gpc], false);
  delete local.settings[gpc];
  local.settings[suggest] = false;
  assert.equal(await sync(), true);
  assert.deepEqual(await cloud('settings'), {[gpc]: false, [suggest]: false});
});

test('预加载并发冲突保留两端原值，地区不可用的搜索引擎不阻塞其他字段', async t => {
  // 重试不能以任意一端的冲突值推进基线。提供商仅在本机确认可选后才恢复。
  const local = {settings: {[engine]: 1, [preload]: 0, [dnt]: false}};
  const {sync, desktop, cloud, call} = await fixture(t, local);
  let available = false;
  const bridge = (op, input) => {
    if (op === 'autoProfile' && input.searchCandidate !== undefined) {
      assert.equal(input.searchCandidate, 3);
      return {available};
    }
    return call(op, input);
  };
  assert.equal(await sync(bridge), true);
  local.settings[preload] = 2;
  await desktop('settings', {[engine]: 3, [preload]: 3, [dnt]: true});
  assert.equal(await sync(bridge), false);
  assert.equal(await sync(bridge), false);
  assert.deepEqual(local.settings, {[engine]: 1, [preload]: 2, [dnt]: true});
  assert.deepEqual(await cloud('settings'), {[engine]: 3, [preload]: 3, [dnt]: true});
  available = true;
  local.settings[preload] = 3;
  assert.equal(await sync(bridge), true);
  assert.equal(local.settings[engine], 3);
});

test('登录代次变化只隔离离线修改项，单项重新一致后再接续', async t => {
  // 重新登录期间的本机选择不得上传，也不能让同账号其余字段停摆。
  const local = {settings: {[dnt]: true, [prompt]: false}};
  const {sync, desktop, user, cloud} = await fixture(t, local);
  assert.equal(await sync(), true);
  user.sync.epoch = randomUUID();
  user.sync.firstLink = false;
  local.settings[dnt] = false;
  await desktop('settings', {[dnt]: true, [prompt]: true});
  assert.equal(await sync(), true);
  assert.deepEqual(local.settings, {[dnt]: false, [prompt]: true});
  assert.equal((await cloud('settings'))[dnt], true);
  local.settings[dnt] = true;
  assert.equal(await sync(), true);
  local.settings[dnt] = false;
  assert.equal(await sync(), true);
  assert.equal((await cloud('settings'))[dnt], false);
});

test('换号后不上传原账号的自定义设置和稍后加载的引擎', async t => {
  // 首次读取时有些原生模型尚未加载，后续轮次同样要遵守换号时的隔离边界。
  const local = {settings: {[dnt]: true, [suggest]: false}};
  const {sync, user, cloud, call, snapshots} = await fixture(t, local);
  assert.equal(await sync(), true);
  user.id = randomUUID();
  user.sync.epoch = randomUUID();
  user.sync.firstLink = false;
  const bridge = (op, input) => {
    if (op === 'autoProfile' && input.defaults) return {[dnt]: false, [suggest]: false};
    return call(op, input);
  };
  // 模拟新账号的空集合，原账号基线仍留在按账号隔离的本地存储中。
  snapshots.clear();
  assert.equal(await sync(bridge), true);
  assert.deepEqual(await cloud('settings'), {[suggest]: false});
  local.settings[engine] = 3;
  local.settings[suggest] = true;
  assert.equal(await sync(bridge), true);
  assert.deepEqual(await cloud('settings'), {[suggest]: true});
  assert.deepEqual(local.settings, {[dnt]: true, [engine]: 3, [suggest]: true});
});

test('非法设置、预检失败和回读不一致均不推进共同基线', async t => {
  // 提交前校验必须先于云端写入。提交后未读回完整原像时，不宣告成功。
  const local = {settings: {[dnt]: false, [preload]: 0}};
  const {sync, desktop, call, events, bases} = await fixture(t, local);
  assert.equal(await sync(), true);
  const old = structuredClone(bases);
  local.settings[dnt] = true;
  events.length = 0;
  await desktop('settings', {[dnt]: false, [preload]: '2'});
  assert.equal(await sync(), false);
  await desktop('settings', {[dnt]: false, [preload]: 99});
  assert.equal(await sync((op, input) => {
    if (op === 'autoProfile' && input.validate) throw Error('invalid');
    return call(op, input);
  }), false);
  assert.equal(events.some(([action]) => action === 'write'), false);
  assert.deepEqual(bases, old);
  await desktop('settings', {[dnt]: false, [preload]: 2});
  assert.equal(await sync((op, input) => {
    if (op === 'autoProfile' && input.value && !input.validate) return {};
    return call(op, input);
  }), false);
  assert.deepEqual(bases, old);
  assert.equal(await sync(), true);
  assert.deepEqual(local.settings, {[dnt]: true, [preload]: 2});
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
  // 仅在当前 JSDOM 环境加载仓库补丁生成的开关模块。
  runInContext(files.get(root + 'account_switches.js').replace('export function', 'globalThis.panel = function'),
      dom.getInternalVMContext());
  const show = w.panel(main, controller.signal, call, 'zh-CN', () => assert.fail('不应触发额外会话重试'));
  return {show, main, controller};
}

test('安卓同步开关按桌面端顺序展示，密码库不可用时仅隐藏首项', t => {
  // 原生返回的是已授权集合，不能用勾选状态或返回顺序决定开关的显示顺序。
  const {show, main} = switchesFixture(t, () => assert.fail('展示开关不应更改授权'));
  const user = {id: 'A', sync: {epoch: 'e', enabled: ['settings', 'bookmark_tree']}};
  const shared = ['bookmark_tree', 'history_tabs', 'reading_list', 'addresses', 'settings'];
  const desktopOrder = Object.keys(catalog).filter(kind => shared.includes(kind));
  const visible = () => Array.from(main.querySelectorAll('label:not([hidden]) [role=switch]'),
    input => input.dataset.kind);
  show({...user, passwordSync: false});
  assert.deepEqual(visible(), ['passwords', ...desktopOrder]);
  assert.deepEqual(catalog.settings, ['Sync settings', '同步设置', '同步設定']);
  assert.equal(main.querySelector('[data-kind="settings"]').closest('label').textContent, '同步设置');
  show(user);
  assert.deepEqual(visible(), desktopOrder);
});

test('开启时只接受当前账号的确认点击，取消和换号都不授权，退出后迟到结果不能重绘', async t => {
  const gate = Promise.withResolvers(), requests = [];
  const {show, main, controller} = switchesFixture(t, (op, input) => {
    requests.push([op, input]);
    return gate.promise;
  });
  const user = {id: 'A', email: 'a@example.test', sync: {epoch: 'epoch-a', enabled: []}};
  show(user);
  const toggle = main.querySelector('[data-kind="bookmark_tree"]');
  const dialog = main.querySelector('dialog');
  // JSDOM 不提供原生模态层，模拟开关状态。真正的瞬时手势另在模拟器上验证。
  dialog.showModal = () => { dialog.open = true; };
  dialog.close = () => { dialog.open = false; };
  const [cancel, accept] = dialog.querySelectorAll('button');
  assert.equal(main.querySelectorAll('label:not([hidden]) [role=switch]').length, 5);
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

test('关闭最后一项等待原生保存回执，刷新不提前确认，也不额外请求同步', async t => {
  const gate = Promise.withResolvers();
  const user = {id: 'A', sync: {epoch: 'epoch-a', enabled: ['addresses']}};
  const actions = [];
  const {show, main} = switchesFixture(t, (op, input) => {
    actions.push([op, input.collection, input.enabled]);
    return gate.promise;
  });
  show(user);
  const toggle = main.querySelector('[data-kind="addresses"]');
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
  assert.equal(main.querySelector('header span').textContent, '未开启');
  assert.equal(main.querySelector('section > div'), null);
  assert.deepEqual(actions, [['syncKind', 'addresses', false]]);
});

test('保存开关失败时保留原选择并在原说明处提示，重试成功后恢复说明', async t => {
  // 区分用户操作失败和后台任务延迟，后者不需要用户干预。
  const sync = {epoch: 'epoch-a', enabled: ['settings'], status: 'deferred'};
  let attempts = 0;
  const {show, main} = switchesFixture(t, async () => {
    if (++attempts === 1) throw Error('unavailable');
    return {...sync, enabled: []};
  });
  show({id: 'A', sync});
  const toggle = main.querySelector('[data-kind="settings"]');
  const hint = main.querySelector('.meta');
  const description = hint.textContent;
  toggle.click();
  await setImmediate();
  assert.equal(toggle.checked, true);
  assert.equal(toggle.disabled, false);
  assert.match(hint.textContent, /未能保存同步设置/);
  toggle.click();
  await setImmediate();
  assert.equal(toggle.checked, false);
  assert.equal(hint.textContent, description);
  assert.equal(attempts, 2);
});

// 密码库授权必须独立确认，不能因五类资料默认开启而开始读写，失败后保留原选择。
test('密码同步只经原生授权，并与普通集合的开关隔离', async t => {
  const requests = [];
  let fail = true;
  const {show, main} = switchesFixture(t, async (action, input) => {
    requests.push([action, {...input}]);
    if (fail) throw Error('locked');
    return input.enabled;
  });
  const enabled = ['addresses', 'settings', 'history_tabs', 'reading_list', 'bookmark_tree'];
  show({id: 'A', email: 'test@example.test', passwordSync: false, sync: {epoch: 'e', enabled}});
  const control = main.querySelector('[data-kind=passwords]');
  const dialog = main.querySelector('dialog');
  dialog.showModal = () => { dialog.open = true; };
  dialog.close = () => { dialog.open = false; };
  const accept = dialog.querySelector('.primary');
  assert.equal(main.querySelectorAll('input:checked').length, 5);
  assert.equal(control.checked, false);
  control.click();
  assert.equal(requests.length, 0);
  assert.match(dialog.textContent, /端到端加密/);
  accept.click();
  await setImmediate();
  assert.equal(control.checked, false);
  assert.match(main.querySelector('.meta').textContent, /重新登录/);
  fail = false;
  control.click();
  accept.click();
  await setImmediate();
  assert.equal(control.checked, true);
  assert.deepEqual(requests[1], ['passwordSync', {account: 'A', epoch: 'e', enabled: true}]);
  control.click();
  await setImmediate();
  assert.deepEqual(requests[2], ['passwordSync', {account: 'A', epoch: 'e', enabled: false}]);
  assert.equal(main.querySelectorAll('input:checked').length, 5);
});
