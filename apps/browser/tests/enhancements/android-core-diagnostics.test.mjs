// Copyright 2026 GCSA
import assert from 'node:assert/strict';
import test from 'node:test';
import {setImmediate} from 'node:timers/promises';
import {JSDOM} from 'jsdom';
import {patchedResources} from './patch-resources.mjs';

const ui = 'chrome/browser/resources/aegis/account_proxy.js';
const handler = 'chrome/browser/ui/webui/aegis/link_account_handler.cc';
const native = 'chrome/browser/aegis/access/access_account_node_source.cc';
const java = 'chrome/android/java/src/org/chromium/chrome/browser/aegis/AegisFilePreview.java';
const files = patchedResources('patches-android', [ui, handler, native, java],
    '-backflow-android-access-options-and-account.patch');
const archive = 'utc_epoch_minute,android_core_event\n28401120,start\n28401121,ready\n';

function fixture(t, call) {
  const dom = new JSDOM('<html lang="zh-Hant"><body><div></div></body></html>',
      {runScripts: 'outside-only', pretendToBeVisual: true});
  const w = dom.window;
  t.after(() => w.close());
  w.eval(files.get(ui).replaceAll('export function', 'function') +
      '\nglobalThis.diagnostics = androidCoreDiagnostics;');
  const controller = new w.AbortController();
  const display = w.diagnostics(w.document.querySelector('div'), controller.signal, call, true);
  const box = w.document.querySelector('details');
  box.open = true;
  const button = op => box.querySelector('[data-core-action="' + op + '"]');
  return {box, button, display, controller, preview: box.querySelector('pre')};
}

test('Android 核心诊断先预览，再另存或分享，清理要求再次确认', async t => {
  const calls = [];
  const {box, button, preview, controller} = fixture(t, async (action, data) => {
    calls.push({action, ...data});
    return data.op === 'archive' ? archive : true;
  });
  assert.match(box.textContent, /核心診斷/);
  assert.match(button('save').textContent, /\.csv\.gz/);
  assert.equal(button('save').disabled, true);
  assert.equal(button('share').disabled, true);
  button('archive').click();
  // 浏览器窗口与测试进程分属两个 JS 环境，等异步回调全部处理完再检查界面。
  await setImmediate();
  assert.deepEqual(calls, [{action: 'coreDiagnostics', op: 'archive'}]);
  assert.equal(preview.textContent, archive);
  const range = box.querySelector('[data-core-range]');
  assert.ok(range.textContent.includes(String(Buffer.byteLength(archive)) + ' B'));
  assert.match(range.textContent, / – /);
  for (const op of ['save', 'share']) {
    button(op).click();
    await setImmediate();
    assert.deepEqual(calls.at(-1), {action: 'coreDiagnostics', op, preview: archive});
  }
  button('clear').click();
  assert.equal(calls.length, 3);
  button('clear').click();
  await setImmediate();
  assert.equal(calls.at(-1).op, 'clear');
  assert.equal(button('save').disabled, true);
  assert.equal(preview.textContent, '已清除');
  controller.abort();
  assert.equal(box.isConnected, false);
});

test('账号失效后丢弃迟到的诊断归档', async t => {
  let complete;
  const {display, button, preview, box} = fixture(t, () =>
      new Promise(resolve => { complete = resolve; }));
  button('archive').click();
  display(false);
  complete(archive);
  await setImmediate();
  assert.equal(box.hidden, true);
  assert.equal(preview.textContent, '');
  assert.equal(button('share').disabled, true);
});

test('手动模式直接换号会撤销旧诊断，原生账号缺失或不匹配时不再展示', async t => {
  const dom = new JSDOM(`<main>
    <div id="summary"><h2 id="identity"></h2><p id="plan"></p><span id="planStatus"></span></div>
    <div id="websiteAcceleration">
      <label id="accelModeLabel"></label><select id="accelMode"></select>
      <p id="accelState"></p><button id="accelSwitchManual"></button><p id="accelHint"></p>
    </div>
  </main>`, {runScripts: 'outside-only', pretendToBeVisual: true});
  const w = dom.window;
  const controller = new w.AbortController();
  t.after(() => { controller.abort(); w.close(); });
  const timers = new Map();
  w.setTimeout = (fn, delay) => { timers.set(delay, fn); return delay; };
  w.clearTimeout = delay => timers.delete(delay);
  w.eval(files.get(ui).replaceAll('export function', 'function') +
      '\nglobalThis.init = initializeAccountQuotaCard;');
  let session = 'A', account = 'A', pending;
  const call = async action => {
    if (action === 'session') return {id: session, email: session, websiteAcceleration: true};
    if (action === 'subscription') return {};
    if (action === 'websiteAcceleration')
      return {mode: 'manual', status: 'manual', account, androidCoreDiagnostics: true};
    assert.equal(action, 'coreDiagnostics');
    return pending ?? archive;
  };
  await w.init(w.document.querySelector('main'), controller.signal, call);
  await setImmediate();
  const box = w.document.querySelector('details');
  const preview = box.querySelector('pre');
  const button = op => box.querySelector('[data-core-action="' + op + '"]');
  box.open = true;
  button('archive').click();
  await setImmediate();
  await timers.get(60000)();
  assert.equal(preview.textContent, archive);
  let complete;
  pending = new Promise(resolve => { complete = resolve; });
  button('archive').click();
  session = account = 'B';
  await timers.get(60000)();
  complete(archive);
  await setImmediate();
  assert.equal(box.open, false);
  assert.equal(box.hidden, false);
  assert.equal(preview.textContent, '');
  assert.equal(button('share').disabled, true);
  assert.equal(button('save').disabled, true);
  for (const id of ['', 'A', 'B']) {
    account = id;
    await timers.get(2500)();
    assert.equal(box.hidden, id !== 'B');
    assert.equal(preview.textContent, '');
  }
});

test('归档失败时清空上次预览，禁止保存和分享', async t => {
  let available = true;
  const {button, preview} = fixture(t, async () => {
    if (!available) throw new Error('归档已失效');
    return archive;
  });
  button('archive').click();
  await setImmediate();
  assert.equal(button('share').disabled, false);
  available = false;
  button('archive').click();
  await setImmediate();
  assert.equal(preview.textContent, '診斷無法使用，請重新封存。');
  assert.equal(button('save').disabled, true);
  assert.equal(button('share').disabled, true);
});

test('诊断归档仅记录普通会话的固定状态，禁止页面替换归档或绕过用户手势', () => {
  const code = files.get(native);
  const record = code.slice(code.indexOf('::RecordCoreEvent('), code.indexOf('::ArchiveCoreDiagnostics('));
  assert.match(record, /HasAnyOffTheRecordProfile\(\)/);
  assert.match(record, /size\(\) >= 64/);
  assert.doesNotMatch(record, /outbound_json|credentials|registration_id|node_id|account_id|\.error/);
  assert.match(code, /if \(purge_account_state\) \{\s*#if BUILDFLAG\(IS_ANDROID\)\s*ClearCoreDiagnostics\(\)/);
  assert.match(files.get(handler), /ConsumeTransientUserActivation\(\)[\s\S]*Field\(input, "preview"\) == archive[\s\S]*ExportAndroidCoreDiagnostics\(contents, archive/);
});


test('仅把确认过的脱敏归档压缩写入用户选择的文档，分享须先确认', () => {
  const source = files.get(java);
  const exportCode = source.slice(source.indexOf('boolean exportCoreDiagnostics('),
      source.indexOf('boolean pickFromWebContents('));
  assert.match(exportCode, /new AlertDialog.Builder[\s\S]*setPositiveButton[\s\S]*ACTION_SEND/);
  assert.match(exportCode, /ACTION_CREATE_DOCUMENT[\s\S]*aegis-core\.csv\.gz[\s\S]*RESULT_OK/);
  assert.match(exportCode, /foreground\(contents\) != activity[\s\S]*SCHEME_CONTENT[\s\S]*new GZIPOutputStream\(out\)[\s\S]*gzip.write\(archive.getBytes/);
});
