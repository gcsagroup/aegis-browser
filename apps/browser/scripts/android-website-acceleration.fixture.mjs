// 重放 APK 使用的 Android 设置资源，覆盖未登录且门户不可达时的模式切换。
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {initializeAccountQuotaCard} from './chrome/browser/resources/aegis/account_proxy.js';
import {JSDOM} from 'jsdom';

test('Android 的设置页可在门户离线时查看自动规则并切回手动', async (t) => {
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
