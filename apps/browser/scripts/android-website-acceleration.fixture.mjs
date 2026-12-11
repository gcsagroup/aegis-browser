// 重放 APK 使用的 Android 设置资源，覆盖未登录且门户不可达时的模式切换。
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {initializeAccountQuotaCard} from './chrome/browser/resources/aegis/account_proxy.js';
import {JSDOM} from 'jsdom';

function loadSettings(t) {
  const dom = new JSDOM(readFileSync('chrome/browser/resources/aegis/aegis.html', 'utf8'), {
    url: 'chrome://aegis/#account',
    pretendToBeVisual: true,
  });
  const {window} = dom;
  const {document} = window;
  Object.defineProperty(window.navigator, 'platform', {value: 'Linux armv8l'});
  t.mock.getter(globalThis, 'navigator', () => window.navigator);
  globalThis.document = document;
  globalThis.Option = window.Option;
  const lifecycle = new window.AbortController();
  t.after(() => {
    lifecycle.abort();
    dom.window.close();
    delete globalThis.document;
    delete globalThis.Option;
  });

  return {document, lifecycle};
}

test('Android 的设置页可在门户离线时查看自动规则并切回手动', async (t) => {
  const {document, lifecycle} = loadSettings(t);
  const state = {mode: 'auto', automaticSupported: true, globalSupported: false,
    globalModeAdmitted: false, status: 'signed_out', offerSwitchToManual: true};
  const requests = [];
  await initializeAccountQuotaCard(document.getElementById('account-quota-settings'),
      lifecycle.signal, async (action, input) => {
        requests.push({action, input});
        if (action === 'session') throw new Error('测试门户离线');
        assert.equal(action, 'websiteAcceleration');
        if (input.switchToManual) {
          Object.assign(state, {mode: 'manual', status: 'manual', offerSwitchToManual: false});
        }
        return state;
      }, 'zh-CN');

  const signedOut = document.querySelector('section#signedOut');
  assert.ok(signedOut, '未登录提示必须能作为命名区域进入 Chromium 无障碍树');
  const heading = signedOut.querySelector('h2');
  assert.equal(signedOut.getAttribute('aria-labelledby'), heading.id);
  assert.equal(heading.textContent, '尚未登录 Aegis Link');

  const modes = document.getElementById('accelMode');
  const panel = document.getElementById('websiteAcceleration');
  const rules = document.getElementById('accelAutoControls');
  const restore = document.getElementById('accelSwitchManual');
  assert.ok(requests.some(request => request.action === 'session'));
  assert.equal(panel.hidden, false);
  assert.equal(modes.value, 'auto');
  assert.deepEqual(Array.from(modes.options, option => option.value), ['manual', 'auto']);
  assert.equal(rules.hidden, false);
  assert.match(document.getElementById('accelState').textContent, /未回退直连/);
  assert.equal(restore.hidden, false);
  restore.click();
  await Promise.resolve();
  assert.deepEqual(requests.at(-1), {action: 'websiteAcceleration', input: {switchToManual: true}});
  assert.equal(modes.value, 'manual');
  assert.equal(rules.hidden, true);
  assert.equal(restore.hidden, true);
});

test('已登录时流量标签关联到实际用量和余额', async (t) => {
  const {document, lifecycle} = loadSettings(t);
  const replies = new Map([
    ['session', {id: 'fixture', email: 'user@example.test', proxyControls: false,
      websiteAcceleration: true}],
    ['subscription', {plan: '测试套餐', end: '2027-02-03T00:00:00Z',
      usedBytes: '1024', remainingBytes: '2048', quotaBytes: '3072'}],
    ['websiteAcceleration', {mode: 'auto', automaticSupported: true, status: 'ready'}],
  ]);
  await initializeAccountQuotaCard(document.getElementById('account-quota-settings'),
      lifecycle.signal, async action => replies.get(action), 'zh-CN');

  assert.equal(document.getElementById('quotaRows').hidden, false);
  assert.match(document.getElementById('plan').textContent, /测试套餐.*到期/);
  for (const [key, formatted] of [['used', '1.00 KiB'], ['remaining', '2.00 KiB']]) {
    const value = document.getElementById(key + 'Value');
    const label = document.getElementById(key + 'Label');
    assert.equal(value.localName, 'output');
    assert.equal(label.control, value);
    assert.ok(label.textContent);
    assert.equal(value.value, formatted);
  }
});

for (const [name, status, usedBytes, remainingBytes, balance, message] of [
  ['有余额但没有可用节点', 'no_nodes', '1024', '2048', '2.00 KiB', '当前账号暂无可用节点'],
  ['已用完流量且没有可用节点', 'no_nodes', '3072', '0', '0 B', '当前账号暂无可用节点'],
  ['目录读取失败', 'unavailable', '1024', '2048', '2.00 KiB', '连接服务暂时不可用'],
  ['正在读取目录', 'connecting', '1024', '2048', '2.00 KiB', '正在准备连接服务'],
]) {
  test(name, async (t) => {
    const {document, lifecycle} = loadSettings(t);
    const replies = new Map([
      ['session', {id: 'fixture', email: 'user@example.test', proxyControls: false,
        websiteAcceleration: true}],
      ['subscription', {plan: '测试套餐', end: '2027-02-03T00:00:00Z',
        quotaBytes: '3072', usedBytes, remainingBytes}],
      ['websiteAcceleration', {mode: 'auto', automaticSupported: true, status}],
    ]);
    await initializeAccountQuotaCard(document.getElementById('account-quota-settings'),
        lifecycle.signal, async action => replies.get(action), 'zh-CN');

    const copy = document.getElementById('accelState').textContent;
    assert.ok(copy.includes(message), copy);
    assert.doesNotMatch(copy, /续期|额度不足|暂无可用额度/);
    assert.equal(document.getElementById('remainingValue').value, balance);
    if (status === 'no_nodes') {
      assert.match(copy, /未回退直连/);
      assert.match(copy, /其他网站保持直连/);
    }
  });
}
