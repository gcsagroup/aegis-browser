// 重放 APK 使用的 Android 设置资源，覆盖未登录且门户不可达时的模式切换。
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {JSDOM} from 'jsdom';

test('Android 的设置页可在门户离线时查看自动规则并切回手动', async (t) => {
  const tree = mkdtempSync(join(tmpdir(), 'aegis-android-webui-'));
  t.after(() => rmSync(tree, {recursive: true, force: true}));
  const patches = fileURLToPath(new URL('../patches-android/', import.meta.url));
  const resources = 'chrome/browser/resources/aegis';
  const inputs = [resources + '/aegis.html', resources + '/account_proxy.js'];
  const names = readFileSync(join(patches, 'series'), 'utf8').split('\n')
      .filter(name => name && !name.startsWith('#'));
  const selected = names.map(name => join(patches, name)).filter(path => {
    const patch = readFileSync(path, 'utf8');
    return inputs.some(input => patch.includes('diff --git a/' + input + ' b/' + input + '\n'));
  });
  execFileSync('git', ['init', '-q'], {cwd: tree});
  execFileSync('git', ['apply', ...inputs.map(path => '--include=' + path), ...selected], {cwd: tree});
  const dom = new JSDOM(readFileSync(join(tree, inputs[0]), 'utf8'), {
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

  const {initializeAccountQuotaCard} = await import(pathToFileURL(join(tree, inputs[1])).href);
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
