// 用 APK 的账号页资源和可控的单请求原生桥复现跨过套餐刷新时刻的确认操作。
import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
import test from 'node:test';
import {setImmediate} from 'node:timers/promises';
import {JSDOM} from 'jsdom';
import {patchedResources} from './patch-resources.mjs';

const files = ['account_version', 'account_bookmark_sync', 'account_proxy', 'proxy']
    .map(name => 'chrome/browser/resources/aegis/' + name + '.js');
const sources = patchedResources('patches-android', files, '-backflow-android-access-options-and-account.patch');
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
