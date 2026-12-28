import {settingsToolHtml} from './settings-tools-fixture.mjs';
// 代理设置由设置路由挂载。以可控的原生回执检查切回标签、失联和旧会话竞争。
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {runInContext} from 'node:vm';
import {JSDOM} from 'jsdom';

const root = new URL('../../overlay/chrome/browser/resources/aegis/', import.meta.url);
const read = name => readFileSync(new URL(name, root), 'utf8');
const settle = () => new Promise(resolve => setImmediate(resolve));

test('未登录、暂时失联和有效订阅各有对应界面，返回页面自动核验', async t => {
  const dom = new JSDOM(settingsToolHtml('proxy-root'), {runScripts: 'outside-only', pretendToBeVisual: true});
  t.after(() => dom.window.close());
  const w = dom.window;
  const doc = w.document;
  const el = id => doc.getElementById(id);
  let session = 'signin';
  let subscription = Promise.resolve({plan: 'Sample'});
  const calls = [];
  w.sendWithPromise = async (_, method, data) => {
    calls.push(method);
    if (method === 'session') {
      if (typeof session === 'string') throw session;
      return session;
    }
    if (method === 'subscription') return subscription;
    assert.equal(method, 'proxy');
    return {account: data.account, mode: 'direct', nodes: [], status: 'direct', node: ''};
  };
  const timers = new Map();
  let next = 0;
  w.setTimeout = (callback, delay) => { timers.set(++next, {callback, delay}); return next; };
  w.clearTimeout = id => timers.delete(id);
  async function runTimer(delay) {
    const timer = [...timers.entries()].find(([, task]) => task.delay === delay);
    assert.ok(timer, '缺少自动核验定时器 ' + delay);
    timers.delete(timer[0]);
    timer[1].callback();
    await settle();
  }
  function visibility(hidden) {
    Object.defineProperty(doc, 'hidden', {value: hidden, configurable: true});
    doc.dispatchEvent(new w.Event('visibilitychange'));
  }
  // 在 jsdom 的独立上下文加载仓库内的代理资源，使事件与计时器属于同一测试窗口。
  runInContext(read('account_proxy.js').replaceAll('export function', 'function') +
         '\n' + read('proxy.js').replace(/^import .*;$/gm, '').replace('export function', 'function') + '\nwindow.lifecycle = new AbortController(); initializeProxy(document.getElementById(\'proxy-root\'), lifecycle.signal, required => { window.needsSignin = required; });', dom.getInternalVMContext(), {filename: 'proxy-fixture.js'});
  await settle();
  assert.deepEqual(calls, ['session']);
  assert.equal(el('proxyRefresh'), null);
  // 会话失效只通知父页展示共用登录卡片，轮询本身不能发起登录。
  assert.equal(w.needsSignin, true);
  assert.equal(el('proxy-root').hidden, true);
  assert.equal(el('proxies').hidden, true);
  assert.equal(el('proxy-root').querySelector('a[href*="signin"], #login'), null);

  // 失联不能宣称直连；服务恢复后无需用户操作就能展示新账号和套餐。
  session = 'network';
  await runTimer(60000);
  assert.equal(w.needsSignin, false);
  assert.equal(el('proxy-root').hidden, false);
  assert.match(el('plan').textContent, /Cannot verify sign-in/);
  session = {id: 'a', email: 'a@example.test'};
  await runTimer(10000);
  assert.equal(el('identity').textContent, session.email);
  assert.equal(el('plan').textContent, 'Sample');
  assert.equal(el('proxies').hidden, false);

  // 离开时有套餐请求未完成。换号返回后，旧回执不能重新填充身份或节点。
  const stale = Promise.withResolvers();
  subscription = stale.promise;
  await runTimer(60000);
  visibility(true);
  assert.equal(el('identity').textContent, '');
  assert.equal(el('proxies').hidden, true);
  session = {id: 'b', email: 'b@example.test'};
  subscription = Promise.resolve({plan: 'Current'});
  visibility(false);
  await runTimer(0);
  stale.resolve({plan: 'Stale'});
  await settle();
  assert.equal(el('planStatus').textContent, '');
  await runTimer(0);
  assert.equal(el('identity').textContent, session.email);
  assert.equal(el('plan').textContent, 'Current');
  // 切换设置侧栏不触发文档隐藏。路由卸载后不可继续轮询或响应可见性变化。
  w.lifecycle.abort();
  const callCount = calls.length;
  visibility(true);
  visibility(false);
  await settle();
  assert.equal(timers.size, 0);
  assert.equal(calls.length, callCount);
});
