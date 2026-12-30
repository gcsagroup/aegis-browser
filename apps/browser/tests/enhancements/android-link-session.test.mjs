// 用 APK 的账号页资源和可控的单请求原生桥验证登录交互、会话变化与同步确认。
import assert from 'node:assert/strict';
import test from 'node:test';
import {setImmediate} from 'node:timers/promises';
import {runInContext} from 'node:vm';
import {JSDOM} from 'jsdom';
import ts from 'typescript';
import {patchedResources} from './patch-resources.mjs';

const files = ['account_proxy', 'account_switches', 'proxy']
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
  const session = {id: 'A', status: 'deferred'};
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
        if (session.error) throw session.error;
        if (!session.id) throw 'signin';
        return {id: session.id, email: session.id, origin: 'https://example.invalid', proxyControls: false,
          sync: {epoch: session.id, enabled: ['bookmark_tree'], status: session.status}};
      }
      if (action === 'subscription') {
        if (session.planError) throw session.planError;
        return {plan: 'QA'};
      }
      if (action === 'logout') return true;
      throw Error('未知操作 ' + action);
    } finally {
      active = undefined;
    }
  };
  runInContext(script + '\nglobalThis.init = initializeProxy;', dom.getInternalVMContext());
  await w.init(doc.querySelector('main'), controller.signal);
  const panel = doc.querySelector('.link-sync');
  const identity = doc.getElementById('identity');
  assert.equal(doc.querySelector('.link-manual,select'), null);
  assert.deepEqual(calls, ['session', 'subscription']);
  calls.length = 0;
  return {w, doc, session, controller, calls, hold, fire, panel, identity, timers};
}

test('后台等待重试、运行和完成时，账号页只显示同步选择，不轮询进度或提供手动入口', async t => {
  const {session, fire, calls, timers, panel} = await fixture(t);
  // 开启确认框仍可使用，卡片末尾不留状态行、操作按钮或空分隔栏。
  assert.equal(panel.querySelector(':scope > div, [role="status"], button:not(dialog button)'), null);
  assert.equal(panel.querySelectorAll('label:not([hidden]) [role="switch"]').length, 5);
  assert.equal(panel.querySelector('header span').textContent, '1 of 5 on');
  const initial = panel.textContent;
  assert.doesNotMatch(initial, /pending|retry|Sync now/i);
  for (const status of ['running', 'done', 'idle']) {
    session.status = status;
    await fire(60000);
    assert.equal(panel.textContent, initial);
    assert.deepEqual([...timers.keys()], [60000]);
    assert.deepEqual(calls.splice(0), ['session', 'subscription']);
  }
});

test('同账号刷新和换号后仅显示当前账号的同步选择', async t => {
  const {fire, session, calls, panel, identity} = await fixture(t);
  await fire(60000);
  session.id = 'B';
  await fire(60000);
  assert.deepEqual(calls, ['session', 'subscription', 'session', 'subscription']);
  assert.equal(identity.textContent, 'B');
  assert.equal(panel.querySelectorAll('input:checked').length, 1);
});

test('登录过期后清空身份，自动同步控件不可见', async t => {
  const {session, fire, calls, panel, identity} = await fixture(t);
  session.id = '';
  await fire(60000);
  assert.equal(identity.textContent, '');
  assert.equal(panel.hidden, true);
  assert.deepEqual(calls, ['session']);
});

// 会话核验失败不能被解释为退出。退避期间不能露出旧身份、手动操作或提交同步选择。
test('账号断线后自动退避，联网事件合并为一次只读核验', async t => {
  const {w, doc, session, fire, calls, timers, panel, identity} = await fixture(t);
  session.error = 'network';
  const card = doc.querySelector('main');
  for (const delay of [60000, 2000, 4000, 8000, 16000, 30000]) {
    await fire(delay);
    assert.ok(card.hidden && panel.hidden);
    assert.equal(identity.textContent, '');
    assert.equal(doc.querySelector('#plan').textContent, '');
    assert.deepEqual(calls.splice(0), ['session']);
  }
  assert.deepEqual([...timers.keys()], [30000]);
  session.error = null;
  session.id = 'B';
  w.dispatchEvent(new w.Event('online'));
  w.dispatchEvent(new w.Event('online'));
  assert.deepEqual([...timers.keys()], [0]);
  await fire(0);
  assert.equal(card.hidden || panel.hidden, false);
  assert.equal(identity.textContent, 'B');
  assert.deepEqual(calls, ['session', 'subscription']);
  assert.deepEqual([...timers.keys()], [60000]);
});

// 套餐信息失败不阻断已验证的同步面板，失去账号绑定时则要先撤下旧表单。
test('套餐离线静默恢复，绑定失效后重新核验，离页停止恢复', async t => {
  const {w, doc, session, controller, fire, timers, panel, calls} = await fixture(t);
  session.planError = 'network';
  await fire(60000);
  assert.equal(panel.hidden, false);
  assert.doesNotMatch(doc.querySelector('#plan').textContent, /retry|unavailable/i);
  session.planError = 'signin';
  await fire(2000);
  assert.ok(panel.hidden && doc.querySelector('main').hidden);
  assert.deepEqual([...timers.keys()], [4000]);
  controller.abort();
  w.dispatchEvent(new w.Event('online'));
  assert.equal(timers.size, 0);
  assert.deepEqual(calls, ['session', 'subscription', 'session', 'subscription']);
});

for (const action of ['退出登录', '隐藏页面', '离开分区']) {
  test('Android ' + action + '后不接受先前会话的迟到回包', async t => {
    const {w, doc, hold, fire, calls, panel, controller} = await fixture(t);
    const release = hold('session');
    const refresh = fire(60000);
    await setImmediate();
    if (action === '退出登录') doc.getElementById('signOut').click();
    if (action === '隐藏页面') {
      Object.defineProperty(doc, 'hidden', {value: true});
      doc.dispatchEvent(new w.Event('visibilitychange'));
    }
    if (action === '离开分区') controller.abort();
    release();
    await refresh;
    await setImmediate();
    const expected = ['session'];
    if (action === '退出登录') expected.push('logout');
    assert.deepEqual(calls, expected);
    assert.ok(panel.hidden || !panel.isConnected);
  });
}

// 首次原生状态读取暂时失败时保留进度占位。只重发只读请求，恢复后不遗留延迟任务。
test('账号首屏状态失败后自动读取，离开账号入口不重试其他设置', async t => {
  const dom = new JSDOM('', {
    runScripts: 'outside-only', pretendToBeVisual: true, url: 'https://example.invalid/?native=1#account',
  });
  const w = dom.window;
  t.after(() => w.close());
  const code = sources.get(page);
  const loading = code.slice(code.indexOf('async function waitForAccountRead'), code.indexOf('async function mountAccount'));
  const waits = new Map();
  const calls = [];
  w.setTimeout = (fn, delay) => { waits.set(delay, fn); return delay; };
  w.clearTimeout = id => waits.delete(id);
  w.sendWithPromise = async action => {
    calls.push(action);
    if (calls.length === 2) return {isAndroid: true};
    throw Error('unavailable');
  };
  // 仅读取补丁中的 WebUI 模块，保持每个用例的全局变量和计时器独立。
  runInContext(ts.transpileModule(loading + '\nglobalThis.read = readInitialStatus;', {
    compilerOptions: {target: ts.ScriptTarget.ES2022},
  }).outputText, dom.getInternalVMContext());
  const first = w.read();
  await setImmediate();
  assert.deepEqual([...waits.keys()], [2000]);
  waits.get(2000)();
  assert.equal((await first).isAndroid, true);
  assert.deepEqual(calls, ['getStatus', 'getStatus']);
  w.history.replaceState(null, '', '/#privacy');
  await assert.rejects(w.read(), /unavailable/);
  assert.equal(waits.size, 0);
});

test('账号首帧不显示防护中心，离页后的加载回包不能替换新页面或泄露上次身份', async t => {
  // 在原生状态返回前检查静态入口。模块失败在原地自动恢复，不能销毁原始表单。
  const dom = new JSDOM(sources.get(html), {
    runScripts: 'outside-only', pretendToBeVisual: true, url: 'https://example.invalid/?native=1#account',
  });
  const w = dom.window;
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
  const status = code.slice(code.indexOf('async function waitForAccountRead'), code.indexOf('async function init()'));
  const lifecycle = code.slice(code.indexOf('let accountLifecycle:'), code.indexOf('void initializeImageOcrSettings()'));
  w.initializeMobileSettings = (_, options) => { w.mount = options.onAccountActiveChange; };
  w.statusFixture = {accountQuotaAvailable: true};
  runInContext(ts.transpileModule((status + lifecycle)
      .replace('status.accountQuotaAvailable', 'statusFixture.accountQuotaAvailable')
      .replace("import('/' + 'proxy.js')", 'loadProxy()'), {
    compilerOptions: {target: ts.ScriptTarget.ES2022},
  }).outputText, dom.getInternalVMContext());
  w.mount(true);
  await setImmediate();
  assert.ok(pending().querySelector('progress'));
  w.mount(false);
  assert.equal(pending(), null);
  const waits = new Map();
  w.setTimeout = (fn, delay) => { waits.set(delay, fn); return delay; };
  w.clearTimeout = id => waits.delete(id);
  w.loadProxy = async () => { throw Error('offline'); };
  w.mount(true);
  first.resolve();
  await setImmediate();
  assert.equal(card.hidden, true);
  assert.equal(pending().textContent, '');
  assert.equal(pending().querySelector('button'), null);
  assert.deepEqual([...waits.keys()], [2000]);
  w.loadProxy = async () => ({initializeProxy: async root => { root.hidden = false; }});
  w.dispatchEvent(new w.Event('online'));
  await setImmediate();
  assert.equal(waits.size, 0);
  assert.equal(w.getComputedStyle(pending()).display, 'none');
  assert.equal(card.hidden, false);
  assert.equal(card.querySelector('#login'), form);
  w.mount(false);
  assert.equal(pending(), null);
  assert.equal(card.hidden, true);
  w.loadProxy = async () => { throw Error('offline'); };
  w.mount(true);
  await setImmediate();
  assert.equal(waits.size, 1);
  w.mount(false);
  assert.equal(waits.size, 0);
});

test('账号页只展示有效额度，五项开关读取原生选择，刷新套餐不显示旧账号', async t => {
  // 用真实布局检查已过期套餐、缺失用量和空选择，套餐状态不得控制同步权限。
  const dom = new JSDOM(sources.get(html), {
    runScripts: 'outside-only', pretendToBeVisual: true, url: 'https://example.invalid/#account',
  });
  const w = dom.window;
  const controller = new w.AbortController();
  t.after(() => { controller.abort(); w.close(); });
  const root = w.document.querySelector('#account-quota-settings');
  w.document.documentElement.lang = 'zh-CN';
  root.closest('main').dataset.detail = 'account';
  Object.assign(w, {TextEncoder, TextDecoder});
  runInContext(script + '\nglobalThis.init = initializeProxy;', dom.getInternalVMContext());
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
  assert.equal(el('.link-manual'), null);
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
  assert.equal(el('.link-sync > div'), null);
});

// 门户不可用不表示未登录。联网后由会话核验决定登录卡，自动恢复不能重放登录动作。
test('Android 头像进入 Link 详情，断网静默等待，确认未登录后才接受用户登录', async t => {
  const dom = new JSDOM(sources.get(html), {
    url: 'https://aegis.test/?native=1#account', runScripts: 'outside-only', pretendToBeVisual: true,
  });
  const w = dom.window;
  const controller = new w.AbortController();
  t.after(() => {
    controller.abort();
    w.close();
  });
  w.document.documentElement.lang = 'zh-CN';
  Object.assign(w, {URL, TextEncoder, TextDecoder, exports: {}});
  runInContext(ts.transpileModule(sources.get(settings), {
    compilerOptions: {target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS},
  }).outputText, dom.getInternalVMContext());
  runInContext(script + '\nglobalThis.init = initializeProxy;', dom.getInternalVMContext());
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
    if (action === 'login') return calls.length === 3 ? first.promise : true;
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
  assert.ok(root.hidden && root.querySelector('#signedOut').hidden);
  assert.equal(root.querySelector('#plan').textContent, '');
  assert.deepEqual(calls, [['aegisLinkAccount', 'session']]);
  w.dispatchEvent(new w.Event('online'));
  await recheck();
  assert.equal(login.closest('[hidden]'), null);
  assert.equal(login.textContent, '登录 Aegis Link');
  assert.match(root.querySelector('#directHint').textContent, /首次登录默认加密同步.*历史记录.*地址/);
  assert.doesNotMatch(root.textContent, /Google/);
  assert.deepEqual(calls.map(([, action]) => action), ['session', 'session']);
  login.click();
  login.click();
  assert.equal(login.disabled, true);
  assert.deepEqual(calls.slice(2), [['aegisLinkAccount', 'login']]);

  first.reject('unavailable');
  await setImmediate();
  assert.equal(typeof recheck, 'function');
  await recheck();
  assert.equal(login.closest('[hidden]'), null);
  assert.equal(login.disabled, false);
  login.click();
  assert.deepEqual(calls.slice(3), [['aegisLinkAccount', 'session'], ['aegisLinkAccount', 'login']]);
});
