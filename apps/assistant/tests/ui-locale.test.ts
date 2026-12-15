import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {JSDOM} from 'jsdom';
import type {UiMessageId} from '../src/ui-messages.ts';
import {refusalId, retryRefusals, sendRefusals} from '../src/bridge-notices.ts';
import {normalizeUiLocale, renderExportText, uiText} from '../src/ui-locale.ts';
import {AssistantUiError, formatUiError, imageInputRefusal} from '../src/client/error-notice.ts';
import {taskProgress, formatElapsedTime} from '../src/client/task-progress.ts';
import {reasoningLabel} from '../src/client/reasoning-control.ts';
import {continuationLabel, continuationPrompt} from '../src/continuation.ts';
import {executionGroupText, projectExecutionRecords, type ExecutionRecord} from '../src/client/execution-records.ts';
import {projectTranscript, type TranscriptEvent} from '../src/client/transcript.ts';
import {INTERJECTION_CANCELLED, INTERJECTION_REASON, INTERJECTION_STALE, INTERJECTION_UNCONFIRMED} from '../src/interruption.ts';
import {PENDING_CONTINUATION_CANCELLED, PENDING_CONTINUATION_STOPPED} from '../src/pending-continuation.ts';

test('UI locale follows the browser language families with a bounded fallback', () => {
  for (const value of [undefined, '', 'zh', 'zh-CN', 'zh-SG', 'zh-Hans-TW']) assert.equal(normalizeUiLocale(value), 'zh-CN');
  for (const value of ['zh-TW', 'zh-HK', 'zh-MO', 'zh_Hant', 'ZH-hAnt-CN']) assert.equal(normalizeUiLocale(value), 'zh-TW');
  for (const value of ['en', 'en-US', 'fr', 'ja', '" onload="alert(1)', '<script>']) assert.equal(normalizeUiLocale(value), 'en');
});

test('替换参数不会再次解释插入内容，非法标识不读取原型', () => {
  assert.equal(uiText('progress.searchQuery', {'0': '{1} $& <script>保存</script>'}, 'en'), 'Searching for “{1} $& <script>保存</script>”…');
  // @ts-expect-error 编译时拒绝未登记的标识，仍覆盖来自无类型脚本的异常输入。
  assert.equal(uiText('an unknown literal {x}', {'x': 'a'}, 'en'), 'an unknown literal a');
  // @ts-expect-error 原型继承的属性不能充当词条。
  assert.equal(uiText('__proto__', {}, 'en'), '__proto__');
  assert.equal(uiText('reasoning.off', {}, 'zh-CN'), '关闭');
  assert.equal(uiText('reasoning.off', {}, 'en'), 'Off');
});

for (const locale of ['zh-CN', 'en', 'zh-TW'] as const) test('built static UI is localized before startup: ' + locale, async () => {
  const html = await readFile(new URL('../browser/' + (locale === 'zh-CN' ? 'index' : 'index.' + locale) + '.html', import.meta.url), 'utf8');
  const dom = new JSDOM(html);
  try {
    assert.doesNotMatch(html, /\{\{|\}\}/, '构建后的页面不能保留未替换的标识');
    const document = dom.window.document;
    assert.equal(document.documentElement.lang, locale);
    assert.equal(document.getElementById('send')!.getAttribute('aria-label'), uiText('chat.send', {}, locale));
    assert.equal(document.getElementById('loading-label')!.textContent, uiText('assistant.preparing', {}, locale));
    assert.equal(document.getElementById('input')!.getAttribute('placeholder'), uiText('chat.mentionHint', {}, locale));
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
      assert.equal(image?.message, uiText('image.modelUnsupported'));
      const compact = taskProgress({searches: [], reads: [], tools: [], compacting: true, thinking: false, readCount: 0, hasContext: false});
      assert.equal(compact, uiText('progress.compacting'));
      assert.equal(taskProgress({searches: [], reads: [], tools: [], compacting: false, thinking: false, readCount: 0, hasContext: false}), uiText('progress.preparing'));
      assert.equal(reasoningLabel(undefined, 'low'), uiText('reasoning.low'));
      assert.equal(reasoningLabel(undefined, 'off'), uiText('reasoning.off'));
      assert.equal(formatElapsedTime(61000), uiText('stats.minutes', {'0': 1, '1': 1}));
      const record: ExecutionRecord = {key: 'call-1', turn: 1, step: 1, label: uiText('action.viewPage'), state: 'unknown', text: '', readOnly: false, settled: true};
      assert.equal(executionGroupText({key: record.key, records: [record], label: record.label}), uiText('action.groupUnconfirmed', {'0': record.label}));
      assert.equal(record.state, 'unknown', 'localized labels cannot promote an unknown action to success');
      const events = [
        {type: 'turn/start', seq: 1, time: 1, data: {turn: 1}},
        {type: 'step/start', seq: 2, time: 2, data: {turn: 1, step: 1}},
        {type: 'tool/call', seq: 3, time: 3, data: {turn: 1, step: 1, callId: 'click', name: 'browser_action', arguments: JSON.stringify({source_id: 'A', operation: 'click'})}},
        {type: 'tool/result', seq: 4, time: 4, data: {turn: 1, step: 1, message: {toolCallId: 'click', isError: false, content: [{type: 'text', text: JSON.stringify({sourceId: 'A', inputStopped: true, status: 'applied'})}]}}},
        {type: 'turn/end', seq: 5, time: 5, data: {turn: 1, reason: {kind: 'aborted', reason: {kind: 'hook', reason: INTERJECTION_REASON}}}},
      ] as TranscriptEvent[];
      const click = projectExecutionRecords(events).get(1)![0]!;
      assert.equal(click.state, 'succeeded'); assert.equal(click.text, uiText('action.clicked'), 'receipt presentation must use tool facts, not a translated label comparison');
      const stopped = projectTranscript(events).rows.find(row => row.kind === 'turn');
      assert.ok(stopped?.kind === 'turn');
      assert.equal(stopped.notice, '', 'immediate guidance preserves the stop fact without a redundant user-facing notice');
      assert.equal(continuationLabel(prompt), uiText('continuation.pending'));
      assert.equal(continuationLabel('继续刚才未完成的任务，请先核对当前状态再继续。'), uiText('continuation.task'));
      assert.equal(continuationLabel('continuation.task'), undefined);
      assert.equal(continuationLabel(prompt + '原文'), undefined);
      assert.equal(continuationPrompt('pending', 'user-stop'), prompt, 'locale must not rewrite model-facing control inputs');
    }
  } finally {
    if (previous) Object.defineProperty(globalThis, 'document', previous); else Reflect.deleteProperty(globalThis, 'document');
  }
});

test('发送和重新回答仅接受本操作的旧协议值，外部返回的词条名不能充当提示', () => {
  const verify = <Key extends UiMessageId>(table: Record<Key, string>) => {
    for (const key of Object.keys(table) as Key[]) {
      assert.equal(refusalId(table, table[key]), key);
      assert.equal(refusalId(table, key), undefined);
      assert.equal(refusalId(table, table[key] + ' SECRET'), undefined);
      assert.doesNotMatch(uiText(key, {}, 'en'), /\p{Script=Han}/u);
    }
  };
  verify(sendRefusals);
  verify(retryRefusals);
  assert.equal(refusalId(sendRefusals, retryRefusals['retry.invalid']), undefined);
  assert.equal(refusalId(retryRefusals, sendRefusals['send.tabChanged']), undefined);
  assert.equal(refusalId(sendRefusals, INTERJECTION_CANCELLED), 'interruption.cancelled');
  assert.equal(refusalId(sendRefusals, INTERJECTION_STALE), 'interruption.stale');
  assert.equal(refusalId(sendRefusals, INTERJECTION_UNCONFIRMED), 'interruption.unconfirmed');
});

test('插话和继续请求的原始状态保持不变，显示时按界面语言翻译', () => {
  for (const [key, original] of [
    ['interruption.cancelled', INTERJECTION_CANCELLED], ['interruption.stale', INTERJECTION_STALE],
    ['interruption.unconfirmed', INTERJECTION_UNCONFIRMED], ['continuation.cancelled', PENDING_CONTINUATION_CANCELLED],
    ['continuation.stopped', PENDING_CONTINUATION_STOPPED],
  ] as const) {
    assert.equal(uiText(key, {}, 'zh-CN'), original);
    assert.doesNotMatch(uiText(key, {}, 'en'), /\p{Script=Han}/u);
    assert.notEqual(uiText(key, {}, 'zh-TW'), original);
  }
  for (const locale of ['en', 'zh-TW'] as const) {
    assert.equal(renderExportText(locale, () => new AssistantUiError('PENDING_CONTINUATION_CANCELLED').localizedMessage),
      uiText('continuation.cancelled', {}, locale));
    assert.equal(renderExportText(locale, () => new AssistantUiError('PENDING_CONTINUATION_STOPPED').localizedMessage),
      uiText('continuation.stopped', {}, locale));
  }
  assert.equal(reasoningLabel(undefined, '__proto__'), '__proto__');
  assert.equal(reasoningLabel(undefined, 'constructor'), 'constructor');
  assert.equal(reasoningLabel(undefined, 'reasoning.low'), 'reasoning.low');
});

test('导出异常和嵌套操作都不能覆盖其它窗口的语言', () => {
  const render = () => uiText('prompt.translate');
  assert.equal(renderExportText('en', () => {
    assert.equal(renderExportText('zh-TW', render), '翻譯');
    assert.throws(() => renderExportText('zh-CN', () => { throw Error('导出中断'); }));
    return render();
  }), 'Translate');
  assert.equal(render(), '翻译');
});
