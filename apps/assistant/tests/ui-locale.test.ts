import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {JSDOM} from 'jsdom';
import {uiMessages} from '../src/ui-messages.ts';
import {normalizeUiLocale, uiText} from '../src/ui-locale.ts';
import {AssistantUiError, formatUiError, imageInputRefusal} from '../src/client/error-notice.ts';
import {taskProgress, formatElapsedTime} from '../src/client/task-progress.ts';
import {reasoningLabel} from '../src/client/reasoning-control.ts';
import {continuationPrompt} from '../src/continuation.ts';
import {executionGroupText, projectExecutionRecords, type ExecutionRecord} from '../src/client/execution-records.ts';
import {projectTranscript, type TranscriptEvent} from '../src/client/transcript.ts';
import {INTERJECTION_REASON} from '../src/interruption.ts';

test('UI locale follows the browser language families with a bounded fallback', () => {
  for (const value of [undefined, '', 'zh', 'zh-CN', 'zh-SG', 'zh-Hans-TW']) assert.equal(normalizeUiLocale(value), 'zh-CN');
  for (const value of ['zh-TW', 'zh-HK', 'zh-MO', 'zh_Hant', 'ZH-hAnt-CN']) assert.equal(normalizeUiLocale(value), 'zh-TW');
  for (const value of ['en', 'en-US', 'fr', 'ja', '" onload="alert(1)', '<script>']) assert.equal(normalizeUiLocale(value), 'en');
});

test('all catalogue translations preserve placeholders; substitutions are not reinterpreted', () => {
  const fields = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map(match => match[1]).sort();
  for (const [key, row] of Object.entries(uiMessages)) {
    const source = '2' in row ? String(row[2]) : key;
    for (const translation of row.slice(0, 2)) {
      assert.ok(translation.trim(), 'missing translation: ' + key);
      assert.deepEqual(fields(translation), fields(source), 'translation must retain named fields: ' + key);
    }
  }
  assert.equal(uiText('正在搜索「{0}」…', {'0': '{1} $& <script>保存</script>'}, 'en'), 'Searching for “{1} $& <script>保存</script>”…');
  assert.equal(uiText('an unknown literal {x}', {'x': 'a'}, 'en'), 'an unknown literal a');
  assert.equal(uiText('__proto__', {}, 'en'), '__proto__');
  assert.equal(uiText('reasoning.off', {}, 'zh-CN'), '关闭');
  assert.equal(uiText('reasoning.off', {}, 'en'), 'Off');
});

for (const locale of ['zh-CN', 'en', 'zh-TW'] as const) test('built static UI is localized before startup: ' + locale, async () => {
  const html = await readFile(new URL('../browser/' + (locale === 'zh-CN' ? 'index' : 'index.' + locale) + '.html', import.meta.url), 'utf8');
  const dom = new JSDOM(html);
  try {
    const document = dom.window.document;
    assert.equal(document.documentElement.lang, locale);
    assert.equal(document.getElementById('send')!.getAttribute('aria-label'), uiText('发送', {}, locale));
    assert.equal(document.getElementById('loading-label')!.textContent, uiText('正在准备助手…', {}, locale));
    assert.equal(document.getElementById('input')!.getAttribute('placeholder'), uiText('输入 @ 即可添加标签页', {}, locale));
    if (locale === 'en') {
      assert.doesNotMatch(document.body.textContent ?? '', /\p{Script=Han}/u);
      for (const element of document.querySelectorAll('[aria-label],[placeholder],[title]')) for (const attr of ['aria-label','placeholder','title'])
        assert.doesNotMatch(element.getAttribute(attr) ?? '', /\p{Script=Han}/u);
    }
  } finally {dom.window.close();}
});

test('localized model, image and compaction notices do not change protocol errors or continuation prompts', () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const raw = new AssistantUiError('STARTUP_HTTP_FAILED', {httpStatus: 503}), originalMessage = raw.message;
  const prompt = continuationPrompt('pending', 'user-stop');
  try {
    for (const locale of ['en', 'zh-TW']) {
      Object.defineProperty(globalThis, 'document', {configurable: true, value: {documentElement: {lang: locale}}});
      raw.message = 'PRIVATE https://secret.invalid Bearer canary';
      const notice = formatUiError(raw);
      assert.doesNotMatch(notice, /PRIVATE|secret\.invalid|canary/);
      assert.match(notice, /STARTUP_HTTP_FAILED/); assert.match(notice, /HTTP 503/);
      assert.equal(new AssistantUiError('STARTUP_HTTP_FAILED').message, originalMessage, 'the raw fixed error contract stays unchanged');
      const image = imageInputRefusal({code: 'session/attachment-invalid', details: {reason: 'MODEL_DOES_NOT_SUPPORT_IMAGES'}});
      assert.equal(image?.settings, true);
      assert.equal(image?.message, uiText('当前模型不支持图片。请换用支持图片的模型，或在设置中开启本地视觉辅助；草稿已保留。'));
      const compact = taskProgress({searches: [], reads: [], tools: [], compacting: true, thinking: false, readCount: 0, hasContext: false});
      assert.equal(compact, uiText('正在整理较早的对话，随后继续当前任务…'));
      assert.equal(reasoningLabel(undefined, 'low'), uiText('低'));
      assert.equal(reasoningLabel(undefined, 'off'), uiText('reasoning.off'));
      assert.equal(formatElapsedTime(61000), uiText('{0}分{1}秒', {'0': 1, '1': 1}));
      const record: ExecutionRecord = {key: 'call-1', turn: 1, step: 1, label: uiText('查看网页'), state: 'unknown', text: '', readOnly: false, settled: true};
      assert.equal(executionGroupText({key: record.key, records: [record], label: record.label}), uiText('{0}，结果未确认', {'0': record.label}));
      assert.equal(record.state, 'unknown', 'localized labels cannot promote an unknown action to success');
      const events = [
        {type: 'turn/start', seq: 1, time: 1, data: {turn: 1}},
        {type: 'step/start', seq: 2, time: 2, data: {turn: 1, step: 1}},
        {type: 'tool/call', seq: 3, time: 3, data: {turn: 1, step: 1, callId: 'click', name: 'browser_action', arguments: JSON.stringify({source_id: 'A', operation: 'click'})}},
        {type: 'tool/result', seq: 4, time: 4, data: {turn: 1, step: 1, message: {toolCallId: 'click', isError: false, content: [{type: 'text', text: JSON.stringify({sourceId: 'A', inputStopped: true, status: 'applied'})}]}}},
        {type: 'turn/end', seq: 5, time: 5, data: {turn: 1, reason: {kind: 'aborted', reason: {kind: 'hook', reason: INTERJECTION_REASON}}}},
      ] as TranscriptEvent[];
      const click = projectExecutionRecords(events).get(1)![0]!;
      assert.equal(click.state, 'succeeded'); assert.equal(click.text, uiText('网页点击已执行'), 'receipt presentation must use tool facts, not a translated label comparison');
      const stopped = projectTranscript(events).rows.find(row => row.kind === 'turn');
      assert.ok(stopped?.kind === 'turn');
      assert.equal(stopped.notice, '', 'immediate guidance preserves the stop fact without a redundant user-facing notice');
      assert.equal(continuationPrompt('pending', 'user-stop'), prompt, 'locale must not rewrite model-facing control inputs');
    }
  } finally {
    if (previous) Object.defineProperty(globalThis, 'document', previous); else Reflect.deleteProperty(globalThis, 'document');
  }
});
