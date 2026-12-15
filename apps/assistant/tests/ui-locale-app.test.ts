import assert from 'node:assert/strict';
import {test} from 'node:test';
import {randomBytes} from 'node:crypto';
import {mkdtemp, mkdir, rm} from 'node:fs/promises';
import {join, dirname, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {ReasoningEffortId, type GenerateOptions, type StreamChunk} from '@deepseek-ai/dsh-llm';
import type {SessionId} from '@deepseek-ai/dsh-session/types';
import {startAssistantHost} from '../src/host/host.ts';
import {listenAssistantApp} from '../src/server/app.ts';
import {settleModelWrites} from '../src/host/model-selection.ts';
import {openAppTestPage} from './support/app-page.ts';
import {FixtureModel} from './support/runtime.ts';
import {uiText} from '../src/ui-locale.ts';
import {imageFacilities} from './support/image-facilities.ts';

const question = '保存 关闭 {0} <script>资料</script>', answer = '# 保存\n\n关闭\n\n```txt\n保存\n```';
class LocaleFixture extends FixtureModel {
  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.calls.push(options);
    yield {type: 'block-start', index: 0, blockType: 'text'};
    yield {type: 'text-delta', index: 0, text: answer};
    yield {type: 'block-end', index: 0, block: {type: 'text', text: answer}};
    yield {type: 'finish', reason: {kind: 'stop'}};
  }
}

for (const locale of ['en', 'zh-TW'] as const) test('localized sidebar keeps choices local and preserves user/model contents: ' + locale, {timeout: 30_000}, async t => {
  const base = fileURLToPath(new URL('../.artifacts/ui-locale/', import.meta.url)); await mkdir(base, {recursive: true});
  const dataRoot = await mkdtemp(join(base, 'profile-')), fixture = new LocaleFixture();
  fixture.listModels = async provider => [{provider, id: 'fixture', name: '关闭', inputModalities: ['text'],
    reasoning: {efforts: ['off', 'low', 'high'].map(id => ({id: ReasoningEffortId(id), name: id})), defaultEffort: ReasoningEffortId('low')}}];
  fixture.resolveModel = async provider => ({...(await fixture.listModels(provider))[0]!, context: {contextWindow: 32768}});
  const host = await startAssistantHost({dataRoot, uiLocale: locale, model: {provider: 'fixture-only', model: 'fixture'},
    prepare(ctx) {ctx.inject(['llm'], child => child.llm.registerAdapter(['fixture-only'], fixture));}});
  const token = randomBytes(32).toString('hex'), app = await listenAssistantApp(host, token, {uiLocale: locale});
  let page: Awaited<ReturnType<typeof openAppTestPage>> | undefined;
  t.after(async () => {try {await page?.close();} finally {await app.dispose(); await settleModelWrites(host); await host.fiber.dispose(); assert.equal(dirname(resolve(dataRoot)), resolve(base)); await rm(dataRoot, {recursive: true, force: true});}});
  let view = '';
  page = await openAppTestPage({origin: app.origin, token, initializeWindow: imageFacilities().initializeWindow,
    beforeRequest: async request => { view = request.headers.get('x-aegis-view') ?? view; }});
  await page.wait(() => !!page?.sessionId && !page.button('model-toggle').disabled, 'localized sidebar ready');
  assert.equal(page.dom.window.document.documentElement.lang, locale);
  assert.equal(page.element('messages').querySelector('.welcome')?.textContent, uiText('chat.welcome', {}, locale), 'Client synchronization must retain the localized welcome, not restore its hardcoded source');
  assert.equal(page.button('send').getAttribute('aria-label'), uiText('chat.send', {}, locale));
  const prompts = page.dom.window.document.querySelector<HTMLElement>('.draft-prompts')!;
  assert.ok(!prompts.hidden);
  assert.ok(prompts.textContent!.includes(locale === 'en' ? 'Only material you provide is used.' : '只使用你提供的資料。'));
  function clickPrompt(label: string) {
    const button = Array.from(prompts.querySelectorAll('button')).find(item => item.textContent === label);
    assert.ok(button && !button.closest('[hidden]'), label);
    button.click();
  }
  page.edit(question);
  clickPrompt(locale === 'en' ? 'Translate' : '翻譯');
  assert.equal(page.input.value, question + '\n' + (locale === 'en'
    ? 'Translate the material I provide into English, keeping the formatting.' : '請把我提供的內容翻譯成繁體中文，保留原文格式。'));
  clickPrompt(locale === 'en' ? 'Undo' : '復原');
  assert.equal(page.input.value, question);
  page.edit('');
  assert.equal(page.element('model-toggle').querySelector('.model-name')!.textContent, '关闭', 'provider model names are data, never UI translation keys');
  page.button('model-toggle').click();
  assert.equal(page.element('model-picker').getAttribute('aria-label'), uiText('model.andReasoning', {}, locale));
  const slider = page.element<HTMLInputElement>('reasoning-range');
  assert.equal(slider.getAttribute('aria-label'), uiText('reasoning.strength', {}, locale));
  slider.dispatchEvent(new page.dom.window.KeyboardEvent('keydown', {key: 'ArrowRight', bubbles: true, cancelable: true}));
  slider.dispatchEvent(new page.dom.window.KeyboardEvent('keyup', {key: 'ArrowRight', bubbles: true}));
  assert.equal(page.element('model-effort').textContent, uiText('reasoning.high', {}, locale));
  assert.equal(fixture.calls.length, 0, 'opening and adjusting controls cannot request a model');
  page.button('model-toggle').click();
  for (let round = 1; round <= 2; round++) {
    page.edit(question); await page.wait(() => !page!.button('send').disabled, 'localized send ready'); page.button('send').click();
    await page.wait(() => fixture.calls.length === round && page!.button('stop').hidden && page!.element('messages').querySelectorAll('.message.assistant')[round - 1]?.querySelector('pre code')?.textContent?.trim() === '保存', 'localized response completed');
    // 正常对话把系统提示放在第一条消息中。自动标题请求另用独立的 system 字段。
    const first = fixture.calls[round - 1]!.messages[0]!;
    assert.equal(first.role, 'system');
    const system = JSON.stringify(first.content);
    assert.ok(system.includes(locale === 'en' ? '默认使用English回答' : '默认使用繁體中文回答'));
    assert.doesNotMatch(system, /默认使用中文/);
    assert.equal(page.rows('user').at(-1)?.includes(question), true);
    const last: Element = page.element('messages').querySelectorAll('.message.assistant')[round - 1]!;
    assert.equal(last.querySelector('h2')?.textContent, '保存'); assert.equal(last.querySelector('pre code')?.textContent?.trim(), '保存');
    assert.equal(fixture.calls.at(-1)!.reasoningEffort, 'high');
    assert.ok(fixture.calls.at(-1)!.messages.some(message => message.source?.kind === 'user' && message.content.some(block => block.type === 'text' && block.text === question)));
  }
  assert.ok(view);
  const response = await fetch(app.origin + '/bridge/session/export-markdown', {
    method: 'POST', headers: {authorization: `Bearer ${token}`, origin: app.origin, 'content-type': 'application/json', 'x-aegis-view': view},
    body: JSON.stringify({sessionId: page.sessionId, versions: []}),
  });
  assert.equal(response.status, 200);
  const markdown = await response.text();
  assert.ok(markdown.includes(locale === 'en' ? '## User' : '## 使用者'));
  assert.ok(markdown.includes(locale === 'en' ? '## Assistant' : '## 助理'));
  assert.ok(markdown.includes(question) && markdown.includes('保存'));
  const events = (await host.sessionQuery.readSession(page.sessionId as SessionId)).events;
  assert.equal(events.filter(event => event.type === 'turn/end' && event.data.reason.kind === 'completed').length, 2);
  assert.equal(events.filter(event => event.type === 'user/message' && event.data.source.kind === 'user').length, 2);
  const before = fixture.calls.length;
  page.edit('图片和文件失败时，保留这个草稿');
  const paste = new page.dom.window.Event('paste', {bubbles: true, cancelable: true});
  const large = new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'large.png', {type: 'image/png'});
  Object.defineProperty(paste, 'clipboardData', {value: {items: [{kind: 'file', type: 'image/png', getAsFile: () => large}]}});
  page.input.dispatchEvent(paste); assert.equal(paste.defaultPrevented, true);
  await page.wait(() => !page!.element('attachment-notice').hidden, 'localized image size refusal');
  assert.equal(page.element('attachment-notice-text').textContent, uiText('image.byteLimit', {}, locale));
  assert.equal(page.input.value, '图片和文件失败时，保留这个草稿');
  assert.equal(fixture.calls.length, before);
  const drop = new page.dom.window.Event('drop', {bubbles: true, cancelable: true});
  const invalid = new File(['content'], 'unknown.exe', {type: 'application/octet-stream'});
  Object.defineProperty(drop, 'dataTransfer', {value: {types: ['Files'], files: [invalid], items: [{kind: 'file', webkitGetAsEntry: () => ({isDirectory: false})}]}});
  page.element('messages').dispatchEvent(drop); assert.equal(drop.defaultPrevented, true);
  const unsupported = uiText('file.unsupportedFormat', {}, locale);
  await page.wait(() => page!.element('status').textContent === unsupported, 'localized document format refusal', true);
  assert.equal(page.input.value, '图片和文件失败时，保留这个草稿');
  assert.equal(fixture.calls.length, before);
  assert.deepEqual(page.errors, []);
});
