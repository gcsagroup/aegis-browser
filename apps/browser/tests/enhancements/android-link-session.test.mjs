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
const sources = patchedResources('patches-android', [...files, html, settings],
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
  const panel = doc.querySelector('.accel-panel');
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

// 从原生头像和设置共用的详情地址挂载真实页面。模拟门户不可用和登录请求被拒，
// 只观察发往原生桥的动作，不使用设备账号，也不访问外部服务。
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
