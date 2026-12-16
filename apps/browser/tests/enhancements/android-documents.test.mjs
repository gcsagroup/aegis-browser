// Copyright 2026 GCSA
import assert from 'node:assert/strict';
import test from 'node:test';
import {JSDOM} from 'jsdom';
import {patchedResources} from './patch-resources.mjs';

const dir = 'chrome/browser/resources/aegis/';
const files = patchedResources('patches-android',
  ['files.js', 'files.html', 'enhancements_shared/i18n.js'].map(f => dir + f),
  '-offline-file-viewer-assets.patch');
const reader = 'chrome-untrusted://aegis-files';

async function open(t, filename, data, locale = 'zh-CN') {
  const dom = new JSDOM(files.get(dir + 'files.html'), {url: 'https://aegis.invalid/files.html#ticket', runScripts: 'outside-only'});
  const w = dom.window;
  t.after(() => w.close());
  const el = id => w.document.getElementById(id);
  w.TextDecoder = TextDecoder;
  w.loadTimeData = {getString: () => locale};
  const calls = [];
  w.sendWithPromise = async (name, req) => {
    if (name === 'aegisTakePreviewFile') return {name: filename, base64: Buffer.from(data).toString('base64')};
    assert.equal(name, 'aegisEnhancements');
    calls.push(req);
    if (req.op === 'reading-model') return {destination: 'https://example.invalid/v1', model: 'local'};
    if (req.op === 'model') return {output: '<img src=x>'};
    return {};
  };
  el('reading').showModal = () => { el('reading').open = true; };
  el('reading').close = () => { el('reading').open = false; el('reading').onclose(); };
  w.eval(files.get(dir + 'enhancements_shared/i18n.js'));
  w.eval(files.get(dir + 'files.js').replace(/^import .*;$/gm, ''));
  await new Promise(resolve => setImmediate(resolve));
  const frame = w.document.querySelector('iframe[src$="markdown/viewer.html"]');
  const messages = [];
  if (frame) frame.contentWindow.postMessage = (body, origin) => {
    assert.equal(origin, reader);
    messages.push(body);
  };
  const ready = (source, origin) => w.dispatchEvent(new w.MessageEvent('message', {source, origin, data: {type: 'ready'}}));
  return {w, el, frame, calls, ready, messages};
}

test('Markdown 只交给当前阅读器，AI 只在确认后发送编辑过的选段', async t => {
  const {w, frame, el, ready, messages, calls} = await open(t, '报告.MARKDOWN', '# 正文\n私密附录');
  assert.ok(frame);
  ready(w, reader);
  ready(frame.contentWindow, 'https://example.invalid');
  assert.equal(messages.length, 0);
  ready(frame.contentWindow, reader);
  assert.equal(messages[1].value.text, '# 正文\n私密附录');
  assert.equal(calls.length, 0);
  await el('md-ai').onclick();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].op, 'reading-model');
  el('excerpt').value = '只读正文';
  await el('send').onclick();
  assert.equal(calls[1].confirmed, true);
  assert.equal(calls[1].kind, 'markdown');
  assert.match(calls[1].input, /只读正文/);
  assert.doesNotMatch(calls[1].input, /私密附录/);
  assert.equal(el('answer').childElementCount, 0);
  assert.equal(el('answer').textContent, '<img src=x>');
  el('close').click();
  assert.equal(el('excerpt').value, '');
});

test('阅读器按应用语言显示，区域代码传入内嵌文档', async t => {
  for (const [locale, button, origin] of [
    ['zh-CN', 'AI 阅读', '本地导入 · 只读'],
    ['zh-TW', 'AI 閱讀', '本地導入 · 唯讀'],
    ['en-US', 'AI reading', 'Local import · read only'],
  ]) {
    const {w, frame, el, ready, messages} = await open(t, 'memo.md', '# 标题', locale);
    ready(frame.contentWindow, reader);
    assert.equal(messages[0].type, 'configure');
    assert.equal(messages[0].value.locale, locale);
    assert.equal(el('md-ai').textContent.trim(), button);
    assert.equal(w.AegisI18n.t('本地导入 · 只读'), origin);
  }
});

test('二进制、非 UTF-8 和非 Markdown 文档继续走原阅读器', async t => {
  for (const [name, bytes] of [['x.md', [255, 254]], ['y.md', [65, 0]], ['a.csv', '标题,数量']]) {
    const {frame, el, calls} = await open(t, name, bytes);
    assert.equal(frame, null);
    assert.equal(el('md-ai').hidden, true);
    assert.equal(calls.length, 0);
  }
});

test('Android 本机摘要默认使用应用语言，保留显式中文选项、正文和服务端诊断', async t => {
  for (const [locale, expected] of [
    ['en-US', 'Summarize in English'],
    ['zh-Hant', '用繁體中文摘要'],
    ['zh-MO', '用繁體中文摘要'],
    ['zh-CN', '用中文总结'],
  ]) {
    const {w, el, calls} = await open(t, '语言.md', '# 标题', locale);
    await el('md-ai').onclick();
    const tasks = el('task');
    assert.equal(tasks.value, expected);
    assert.equal(calls.length, 1);
    el('excerpt').value = '正文 / original';
    await el('send').onclick();
    assert.equal(calls[1].input, expected + '\n\n正文 / original');
    assert.equal(el('answer').textContent, '<img src=x>');
    if (locale !== 'zh-CN') {
      tasks.selectedIndex = 1;
      await el('send').onclick();
      assert.equal(calls[2].input, '用简体中文总结\n\n正文 / original');
    }
    if (locale === 'en-US') {
      w.sendWithPromise = async () => ({error: {message: '模型未返回可用结果：HTTP 400 · 诊断'}});
      await el('send').onclick();
      assert.equal(el('answer').textContent, 'The model returned no usable result: HTTP 400 · 诊断');
    }
  }
});
