// 用 APK 的账号页资源和可控的单请求原生桥验证登录交互、会话变化与同步确认。
import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
import test from 'node:test';
import {setImmediate} from 'node:timers/promises';
import {JSDOM} from 'jsdom';
import ts from 'typescript';
import {patchedResources} from './patch-resources.mjs';

const files = ['account_version', 'account_bookmark_sync', 'account_proxy', 'account_switches', 'proxy']
    .map(name => 'chrome/browser/resources/aegis/' + name + '.js');
const html = 'chrome/browser/resources/aegis/aegis.html';
const settings = 'chrome/browser/resources/aegis/mobile_settings.ts';
const page = 'chrome/browser/resources/aegis/aegis.ts';
const css = 'chrome/browser/resources/aegis/aegis.css';
const sources = patchedResources('patches-android', [...files, html, settings, page, css],
    '-Aegis-add-chrome-aegis-WebUI-and-module-prefs.patch');
const script = files.map(file => sources.get(file).replace(/^import .*;$/gm, '').replace(/^export /gm, '')).join('\n');

async function fixture(t) {
  const dom = new JSDOM(`<html lang="en"><main>
    <div id="summary"><h2 id="identity"></h2><p id="plan"></p><span id="planStatus"></span>
      <button id="signOut"></button></div>
  </main></html>`, {runScripts: 'outside-only', pretendToBeVisual: true});
  const w = dom.window, doc = w.document;
  const controller = new w.AbortController();
  const calls = [], overlaps = [], timers = new Map();
  t.after(() => {
    controller.abort();
    w.close();
    assert.deepEqual(overlaps, [], '原生通道同时收到两次请求');
  });
  Object.assign(w, {URL, TextEncoder, TextDecoder});
  Object.defineProperty(w, 'crypto', {value: webcrypto});
  w.confirm = () => true;
  w.setTimeout = (fn, delay) => { timers.set(delay, fn); return delay; };
  w.clearTimeout = delay => timers.delete(delay);
  function fire(delay) {
    const fn = timers.get(delay);
    assert.ok(fn, '未安排会话核验 ' + delay);
    timers.delete(delay);
    return fn();
  }
  let active, blocked;
  function hold(action) {
    const gate = Promise.withResolvers();
    blocked = {action, gate};
    return gate.resolve;
  }
  const session = {id: 'A'};
  w.sendWithPromise = async (_, action) => {
    if (active) {
      overlaps.push([active, action]);
      throw 'busy';
    }
    active = action;
    calls.push(action);
    try {
      if (blocked?.action === action) {
        const {gate} = blocked;
        blocked = undefined;
        await gate.promise;
      }
      if (action === 'session') {
        if (!session.id) throw 'signin';
        return {id: session.id, email: session.id, origin: 'https://example.invalid', proxyControls: false};
      }
      if (action === 'subscription') return {plan: 'QA'};
      if (action === 'collectionProfile') return {'13344473600123457 https://example.invalid/': '合成历史'};
      if (action === 'read') return '{"data":{"version":0}}';
      if (action === 'bookmarkKey') return Buffer.alloc(32, 7).toString('base64');
      if (action === 'write') return '{"data":{"version":1}}';
      if (action === 'logout') return true;
      throw Error('未知操作 ' + action);
    } finally {
      active = undefined;
    }
  };
  w.eval(script + '\nglobalThis.init = initializeProxy;');
  await w.init(doc.querySelector('main'), controller.signal);
  const panel = doc.querySelector('details.link-manual');
  // 打开手动区本身不发起比较，也不会上传资料。
  assert.equal(panel.open, false);
  panel.querySelector('summary').click();
  assert.equal(panel.open, true);
  const identity = doc.getElementById('identity');
  const [compare, save] = panel.querySelectorAll('button');
  const picker = panel.querySelector('select');
  picker.value = 'history_tabs';
  picker.dispatchEvent(new w.Event('change'));
  compare.click();
  await setImmediate();
  panel.querySelector('input').click();
  assert.equal(save.disabled, false);
  calls.length = 0;
  return {w, doc, session, controller, calls, hold, fire, panel, identity, save};
}

test('Android 确认同步时触发 60 秒刷新，单次写入完成后再核验套餐', async t => {
  const {hold, fire, save, calls, panel, identity} = await fixture(t);
  const release = hold('session');
  save.click();
  await setImmediate();
  const refresh = fire(60000);
  await setImmediate();
  assert.deepEqual(calls, ['session']);
  release();
  await refresh;
  assert.deepEqual(calls, ['session', 'collectionProfile', 'read', 'bookmarkKey', 'write', 'session', 'subscription']);
  assert.equal(identity.textContent, 'A');
  assert.match(panel.textContent, /Selected items synced/);
});

test('Android 同账号刷新保留勾选，换号后不执行已经排队的提交', async t => {
  const {hold, fire, save, session, calls, panel, identity} = await fixture(t);
  await fire(60000);
  assert.equal(panel.open, true);
  assert.equal(panel.querySelector('input').checked, true);
  const release = hold('session');
  const refresh = fire(60000);
  await setImmediate();
  save.click();
  session.id = 'B';
  release();
  await refresh;
  await setImmediate();
  assert.deepEqual(calls, ['session', 'subscription', 'session', 'subscription']);
  assert.equal(identity.textContent, 'B');
  assert.equal(panel.open, false);
  assert.equal(panel.querySelector('input'), null);
  assert.doesNotMatch(panel.textContent, /合成历史/);
});

test('Android 提交时登录已过期，清空身份和预览并重新核验', async t => {
  const {session, fire, save, calls, panel, identity} = await fixture(t);
  session.id = '';
  save.click();
  await setImmediate();
  assert.equal(identity.textContent, '');
  assert.equal(panel.hidden, true);
  assert.equal(panel.querySelector('input'), null);
  await fire(0);
  assert.deepEqual(calls, ['session', 'session']);
  assert.equal(panel.hidden, true);
});

for (const action of ['退出登录', '隐藏页面', '离开分区']) {
  test('Android ' + action + '撤销未完成的历史读取和待执行的刷新', async t => {
    const {w, doc, hold, fire, save, calls, panel, controller} = await fixture(t);
    const release = hold('collectionProfile');
    save.click();
    await setImmediate();
    const refresh = fire(60000);
    if (action === '退出登录') doc.getElementById('signOut').click();
    if (action === '隐藏页面') {
      Object.defineProperty(doc, 'hidden', {value: true});
      doc.dispatchEvent(new w.Event('visibilitychange'));
    }
    if (action === '离开分区') controller.abort();
    assert.ok(panel.hidden || !panel.isConnected);
    release();
    await refresh;
    await setImmediate();
    const expected = ['session', 'collectionProfile'];
    if (action === '退出登录') expected.push('logout');
    assert.deepEqual(calls, expected);
    assert.ok(panel.hidden || !panel.isConnected);
  });
}

test('账号首帧不显示防护中心，离页后的加载回包不能替换新页面或泄露上次身份', async t => {
  // 在原生状态返回前检查静态入口。模块失败后可原地重新进入，不能销毁原始表单。
  const {window: w} = new JSDOM(sources.get(html), {
    runScripts: 'outside-only', url: 'https://example.invalid/?native=1#account',
  });
  t.after(() => w.close());
  // Chromium 在处理片段定位前可能先绘制一帧，预加载状态不能依赖 :target。
  const style = w.document.createElement('style');
  style.textContent = sources.get(css);
  w.document.head.append(style);
  const main = w.document.querySelector('main');
  assert.ok(w.document.querySelector('#settings-progress > progress'));
  assert.equal(w.getComputedStyle(main).display, 'none');
  w.history.replaceState(null, '', '/');
  assert.equal(w.getComputedStyle(main).display, 'none');
  w.document.querySelector('#settings-progress').remove();
  assert.notEqual(w.getComputedStyle(main).display, 'none');
  assert.match(sources.get(page), /initializeMobileSettings\([\s\S]*getRequiredElement\('settings-progress'\).remove\(\)/);
  const card = w.document.getElementById('account-quota-settings');
  const form = card.querySelector('#login');
  const pending = () => w.document.querySelector('.link-pending');
  const first = Promise.withResolvers();
  w.getRequiredElement = id => w.document.getElementById(id);
  w.localeCode = () => 'zh-CN';
  w.loadProxy = async () => ({initializeProxy: () => first.promise});
  // 只替换动态模块和平台依赖，实际执行 WebUI 中的账号入口与取消逻辑。
  const code = sources.get(page);
  const status = code.slice(code.indexOf('function accountLoadFailed'), code.indexOf('async function init()'));
  const lifecycle = code.slice(code.indexOf('let accountLifecycle:'), code.indexOf('void initializeImageOcrSettings()'));
  w.initializeMobileSettings = (_, options) => { w.mount = options.onAccountActiveChange; };
  w.statusFixture = {accountQuotaAvailable: true};
  w.eval(ts.transpileModule(status + lifecycle
      .replace('status.accountQuotaAvailable', 'statusFixture.accountQuotaAvailable')
      .replace("import('/' + 'proxy.js')", 'loadProxy()'), {
    compilerOptions: {target: ts.ScriptTarget.ES2022},
  }).outputText);
  w.mount(true);
  await setImmediate();
  assert.ok(pending().querySelector('progress'));
  w.mount(false);
  assert.equal(pending(), null);
  w.loadProxy = async () => { throw Error('offline'); };
  w.mount(true);
  first.resolve();
  await setImmediate();
  assert.equal(card.hidden, true);
  assert.match(pending().textContent, /重新打开/);
  w.mount(false);
  w.loadProxy = async () => ({initializeProxy: async () => {}});
  w.mount(true);
  await setImmediate();
  assert.equal(pending(), null);
  assert.equal(card.hidden, false);
  assert.equal(card.querySelector('#login'), form);
});

test('账号页只展示有效额度，五项开关读取原生选择，刷新套餐不显示旧账号', async t => {
  // 用真实布局检查已过期套餐、缺失用量和空选择，套餐状态不得控制同步权限。
  const {window: w} = new JSDOM(sources.get(html), {
    runScripts: 'outside-only', pretendToBeVisual: true, url: 'https://example.invalid/#account',
  });
  const controller = new w.AbortController();
  t.after(() => { controller.abort(); w.close(); });
  const root = w.document.querySelector('#account-quota-settings');
  w.document.documentElement.lang = 'zh-CN';
  root.closest('main').dataset.detail = 'account';
  Object.assign(w, {TextEncoder, TextDecoder});
  w.eval(script + '\nglobalThis.init = initializeProxy;');
  const enabled = ['bookmark_tree', 'history_tabs', 'reading_list', 'addresses', 'settings'];
  let user = {id: 'a', email: 'a@example.invalid', proxyControls: false,
    sync: {enabled, firstLink: true, epoch: '1', status: 'done'}};
  let subscription = {state: 'expired'};
  let refresh;
  w.setTimeout = (fn, delay) => { if (delay === 60000) refresh = fn; return 1; };
  w.sendWithPromise = async (_, action) => {
    if (action === 'session') return user;
    if (action === 'subscription') return subscription;
    if (action === 'websiteAcceleration') return {mode: 'manual', status: 'ready'};
    throw Error('仅展示账号信息不能发起写入 ' + action);
  };
  await w.init(root, controller.signal);
  const el = selector => root.querySelector(selector);
  assert.equal(el('#linkAvatar').textContent, 'A');
  assert.equal(el('#planStatus').textContent, '订阅已到期');
  assert.equal(el('#quotaRows').hidden, true);
  assert.equal(root.querySelectorAll('.link-sync input:checked').length, 5);
  assert.equal(el('.link-sync header span').textContent, '已开启 5 项');
  assert.equal(el('.link-manual').open, false);
  assert.equal(root.lastElementChild.id, 'accountActions');

  subscription = {plan: 'QA', quotaBytes: '1024', usedBytes: '0', remainingBytes: '1024'};
  await refresh();
  assert.equal(el('#quotaRows').hidden, false);
  assert.equal(el('#usedValue').textContent, '0 B');
  assert.equal(el('#remainingValue').textContent, '1.00 KiB');
  subscription.remainingBytes = '500';
  user = {...user, id: 'b', email: 'b@example.invalid', sync: {epoch: '2', enabled: []}};
  await refresh();
  assert.equal(el('#linkAvatar').textContent, 'B');
  assert.equal(el('#quotaRows').hidden, true);
  assert.equal(el('.link-sync header span').textContent, '未开启');
  assert.equal(root.querySelectorAll('.link-sync input:checked').length, 0);
  assert.equal(el('.link-sync > div button').disabled, true);
});

// 从头像和设置共用的详情地址模拟门户不可用和登录请求被拒，不访问外部服务。
test('Android 头像进入 Link 详情，未登录时由用户发起登录，失败后可以重试', async t => {
  const {window: w} = new JSDOM(sources.get(html), {
    url: 'https://aegis.test/?native=1#account', runScripts: 'outside-only', pretendToBeVisual: true,
  });
  const controller = new w.AbortController();
  t.after(() => {
    controller.abort();
    w.close();
  });
  w.document.documentElement.lang = 'zh-CN';
  Object.assign(w, {URL, TextEncoder, TextDecoder, exports: {}});
  w.eval(ts.transpileModule(sources.get(settings), {
    compilerOptions: {target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS},
  }).outputText);
  w.eval(script + '\nglobalThis.init = initializeProxy;');
  const calls = [];
  const first = Promise.withResolvers();
  // 只推进失败后立即安排的会话核验，不等待周期轮询。
  let recheck;
  w.setTimeout = (fn, delay) => { if (delay === 0) recheck = fn; return 1; };
  w.sendWithPromise = async (bridge, action) => {
    // 同页网络面板独立查询本机模式，和账号登录无关。
    if (bridge === 'aegisLinkAccount' && action === 'websiteAcceleration') {
      return {mode: 'manual', status: 'ready'};
    }
    calls.push([bridge, action]);
    if (action === 'session') {
      if (calls.length === 1) throw 'unavailable';
      throw 'signin';
    }
    if (action === 'login') return calls.length === 2 ? first.promise : true;
    throw Error('意外的原生操作 ' + action);
  };
  const root = w.document.querySelector('#account-quota-settings');
  let ready;
  w.exports.initializeMobileSettings(async () => {}, {
    accountQuotaAvailable: true,
    onAccountActiveChange(active) {
      if (active) ready = w.init(root, controller.signal);
    },
  });
  await ready;
  const login = root.querySelector('#login');
  assert.equal(login.closest('[hidden]'), null);
  assert.equal(login.textContent, '登录 Aegis Link');
  assert.match(root.querySelector('#directHint').textContent, /首次登录默认加密同步.*历史记录.*地址/);
  assert.doesNotMatch(root.textContent, /Google/);
  assert.deepEqual(calls, [['aegisLinkAccount', 'session']]);
  login.click();
  login.click();
  assert.equal(login.disabled, true);
  assert.deepEqual(calls.slice(1), [['aegisLinkAccount', 'login']]);

  first.reject('unavailable');
  await setImmediate();
  assert.equal(typeof recheck, 'function');
  await recheck();
  assert.equal(login.closest('[hidden]'), null);
  assert.equal(login.disabled, false);
  login.click();
  assert.deepEqual(calls.slice(2), [['aegisLinkAccount', 'session'], ['aegisLinkAccount', 'login']]);
});
