import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { SessionId } from '@deepseek-ai/dsh-session/types';
import { ToolCallId, createUserMessage, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm';
import { defineTool } from '@deepseek-ai/dsh-tools';
import type { SessionBinding, SessionReference } from '@deepseek-ai/dsh-api-session-controller/client';
import { setTimeout as delay } from 'node:timers/promises';
import { IDBFactory } from 'fake-indexeddb';
import { startAssistantHost } from '../src/host/host.ts';
import { listenAssistantApp } from '../src/server/app.ts';
import { FixtureModel, publishedClientModules, waitFor } from './support/runtime.ts';
import { createNativeFixture } from './support/native.ts';
import { openAppTestPage } from './support/app-page.ts';
import { createAssistantHttpTransport } from '../src/client/http-transport.ts';
import { createTestClient } from './support/client.ts';
import { createInputDelivery, inboxBlocksContinuation } from '../src/client/input-delivery.ts';
import { regenerationInputs } from '../src/regeneration.ts';
import {DEFAULT_TOOL_STEP_BUDGET, toolBudgetSource} from '../src/tool-budget.ts';

class TaskModel extends FixtureModel {
  plan: ((options: GenerateOptions) => AsyncIterable<StreamChunk>)[] = [];
  override async listModels(provider: string) { return [{ provider, id: 'fixture', name: 'TEST ONLY', inputModalities: ['text', 'image'] as const }]; }
  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.calls.push(options);
    const next = this.plan.shift(); if (next) { yield* next(options); return; }
    yield { type: 'block-start', index: 0, blockType: 'text' };
    yield { type: 'block-end', index: 0, block: { type: 'text', text: `CONTROLLED ANSWER ${this.calls.length}` } };
    yield { type: 'finish', reason: { kind: 'stop' } };
  }
}

const budgetFixtureTool = 'controlled-continuation-read';
async function setup(t: TestContext, options: Parameters<typeof createNativeFixture>[0] = {}, budgetFixture = false, stepBudget?: number) {
  const base = fileURLToPath(new URL('../.artifacts/task-continuation/', import.meta.url)); await mkdir(base, { recursive: true });
  const dataRoot = await mkdtemp(join(base, 'profile-')), model = new TaskModel(), native = createNativeFixture(options);
  const fixtureReads: (string | undefined)[] = [];
  const host = await startAssistantHost({ dataRoot, browserContext: native.browser, model: { provider: 'fixture-only', model: 'fixture' },
    ...(stepBudget === undefined ? {} : {playwrightEndpoint: 'http://127.0.0.1:1', playwrightStepBudget: stepBudget}),
    prepare(ctx) {
      ctx.inject(['llm'], child => child.llm.registerAdapter(['fixture-only'], model));
      if (budgetFixture) ctx.inject(['tools'], child => child.tools.register(defineTool({
        name: budgetFixtureTool, description: 'CONTROLLED TEST ONLY: inert read-only budget observation', parameters: {marker: {type: 'string'}},
        output: {schema: {type: 'string'}, render: (_args, value) => [{type: 'text', text: value}]},
        async execute(args) { fixtureReads.push(args.marker); return 'CONTROLLED READ ONLY'; },
      })));
    } });
  native.browser.configureSessions({ async createSession() { return (await host.sessionController.create({})).sessionId; },
    async verifySession(sessionId) { await host.sessionController.page({ address: { kind: 'session', sessionId: sessionId as SessionId }, maxMessages: 1 }, AbortSignal.timeout(5000)); } });
  const app = await listenAssistantApp(host, randomBytes(32).toString('hex'), { browser: native.browser });
  const scope = await native.open('task-continuation'), pages: Awaited<ReturnType<typeof openAppTestPage>>[] = [];
  const indexedDB = new IDBFactory(); let objectSerial = 0;
  const open = async (beforeRequest?: Parameters<typeof openAppTestPage>[0]['beforeRequest']) => {
    const page = await openAppTestPage({ origin: app.origin, token: scope.token, beforeRequest, initializeWindow(window) {
      Object.assign(window, { indexedDB, Blob, File, createImageBitmap: async () => ({ width: 1, height: 1, close() {} }) });
      Object.assign(window.URL, { createObjectURL: () => `blob:${app.origin}/task-${++objectSerial}`, revokeObjectURL() {} });
    } }); pages.push(page);
    await page.wait(() => !!page.sessionId && !page.input.disabled && !page.sharingPending && !page.button('add-pages').disabled, 'scoped task Client'); return page;
  };
  t.after(async () => { for (const page of pages) await page.close(); await app.dispose(); await host.fiber.dispose(); await native.close();
    assert.equal(dirname(resolve(dataRoot)), resolve(base)); await rm(dataRoot, { recursive: true, force: true }); });
  return { native, model, host, app, scope, open, fixtureReads: () => fixtureReads.slice() };
}

const fail = async function* (): AsyncIterable<StreamChunk> { throw new Error('CONTROLLED MODEL FAILURE'); };
const tool = (name: string, args: object | ((options: GenerateOptions) => object)) => async function* (options: GenerateOptions): AsyncIterable<StreamChunk> {
  yield { type: 'block-start', index: 0, blockType: 'tool-call' };
  yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: ToolCallId(randomUUID()), name, arguments: JSON.stringify(typeof args === 'function' ? args(options) : args) } };
  yield { type: 'finish', reason: { kind: 'tool-calls' } };
};
const lastResult = (options: GenerateOptions) => JSON.parse(options.messages.findLast(message => message.role === 'tool')!.content
  .filter(block => block.type === 'text').map(block => block.text).join('\n')) as { ref: string };
const continueButton = (page: Awaited<ReturnType<typeof openAppTestPage>>) => {
  const button = page.button('send'); return !button.hidden && button.ariaLabel === '继续任务' ? button : null;
};
async function failedTask(h: Awaited<ReturnType<typeof setup>>, page: Awaited<ReturnType<typeof openAppTestPage>>) {
  h.model.plan.push(fail); await send(page, '原始任务');
  await page.wait(() => !!continueButton(page) && !continueButton(page)!.disabled && page.button('stop').hidden, 'formal failed task can continue', true);
}
async function send(page: Awaited<ReturnType<typeof openAppTestPage>>, text: string) {
  page.edit(text); await page.wait(() => !page.button('send').disabled, 'new user request sendable', true); page.button('send').click();
}

for (const steps of [19, 20, 21]) test('default tool execution completes naturally after ' + steps + ' steps', {timeout: 60_000}, async t => {
  const h = await setup(t, {}, true), page = await h.open();
  const sid = page.sessionId as SessionId;
  const resolved = await h.host.sessionController.resolveAgent(sid);
  assert.ok('agent' in resolved);
  for (let i = 0; i < steps; ++i)
    h.model.plan.push(tool(budgetFixtureTool, {marker: 'first-turn-' + i}));
  await send(page, '继续核对这些记录，处理完告诉我');
  await page.wait(() => page.button('stop').hidden
    && page.element('messages').textContent!.includes(`CONTROLLED ANSWER ${steps + 1}`),
    'model answer rendered and official turn settled', true);
  const before = resolved.agent.session.snapshotEvents();
  const end = before.findLast(e => e.type === 'turn/end');
  assert.equal(end?.type === 'turn/end' && end.data.reason.kind, 'completed');
  const facts = before.flatMap(e => e.type === 'user/message' && toolBudgetSource(e.data.source) ? [toolBudgetSource(e.data.source)!] : []);
  assert.deepEqual(facts, []);
  assert.equal(continueButton(page), null);
  assert.deepEqual(h.fixtureReads(), Array.from({length: steps}, (_, i) => 'first-turn-' + i));
  assert.equal(h.model.calls.length, steps + 1);
  await send(page, '下一题');
  await page.wait(() => page.button('stop').hidden && h.model.calls.length === steps + 2, 'next turn settled', true);
  assert.equal(h.fixtureReads().length, steps);
});

test('an explicitly configured budget closing answer exposes explicit continuation and the fresh turn resets the tool budget', {timeout: 60_000}, async t => {
  const h = await setup(t, {}, true, DEFAULT_TOOL_STEP_BUDGET), page = await h.open();
  const sid = page.sessionId as SessionId;
  const resolved = await h.host.sessionController.resolveAgent(sid);
  assert.ok('agent' in resolved);
  for (let i = 0; i < DEFAULT_TOOL_STEP_BUDGET; ++i)
    h.model.plan.push(tool(budgetFixtureTool, {marker: 'first-turn-' + i}));
  await send(page, '继续核对这些记录，处理完告诉我');
  await page.wait(() => page.button('stop').hidden
    && page.element('messages').textContent!.includes(`CONTROLLED ANSWER ${DEFAULT_TOOL_STEP_BUDGET + 1}`),
    'real closing answer rendered and official turn settled', true);
  const before = resolved.agent.session.snapshotEvents();
  const end = before.findLast(e => e.type === 'turn/end');
  assert.equal(end?.type === 'turn/end' && end.data.reason.kind, 'completed');
  const facts = before.flatMap(e => e.type === 'user/message' && toolBudgetSource(e.data.source) ? [toolBudgetSource(e.data.source)!] : []);
  assert.equal(facts.length, 1, 'only an actual persisted Host budget fact enables budget continuation');
  assert.equal(facts[0]!.used, DEFAULT_TOOL_STEP_BUDGET);
  assert.equal(h.fixtureReads().length, DEFAULT_TOOL_STEP_BUDGET);
  assert.equal(h.model.calls.length, DEFAULT_TOOL_STEP_BUDGET + 1, 'no hidden automatic continuation');
  assert.ok(continueButton(page), 'normal completed closing is not proof that the user task is complete');
  page.edit('先换个问题');
  assert.equal(page.button('send').ariaLabel, '发送', 'a real new draft keeps the normal send action');
  page.edit('');
  await page.wait(() => !!continueButton(page) && !continueButton(page)!.disabled, 'explicit budget continuation ready', true);
  h.model.plan.push(tool(budgetFixtureTool, {marker: 'explicit-fresh-turn'}));
  continueButton(page)!.click();
  continueButton(page)?.click();
  await page.wait(() => page.button('stop').hidden && h.model.calls.length === DEFAULT_TOOL_STEP_BUDGET + 3,
    'one fresh official continuation turn settled', true);
  const after = resolved.agent.session.snapshotEvents();
  assert.equal(after.filter(e => e.type === 'turn/start').length, 2, 'double click admits only one new turn');
  assert.ok(h.model.calls.at(-1)!.tools?.some(t => t.name === budgetFixtureTool), 'fresh turn regains tools through the existing executor');
  assert.equal(h.fixtureReads().length, DEFAULT_TOOL_STEP_BUDGET + 1);
  assert.equal(h.fixtureReads().at(-1), 'explicit-fresh-turn', 'only the new model proposal executes, not a replay of the previous tool');
  assert.equal(continueButton(page), null, 'old budget evidence does not taint a later ordinary completed turn');
});

test('an empty failed task uses composer play instead of an answer-row continuation', { timeout: 30_000 }, async t => {
  const h = await setup(t), page = await h.open();
  assert.equal(page.button('send').ariaLabel, '发送'); assert.equal(page.button('send').disabled, true);
  await failedTask(h, page);
  assert.equal(page.button('send').ariaLabel, '继续任务', 'continuation belongs in the original send position');
  assert.ok(page.button('send').querySelector('svg[data-icon="play"]'));
  assert.equal(page.element('messages').querySelector('.continue-task'), null, 'no separate continuation control below the answer');
  for (const ctrlKey of [false, true]) page.input.dispatchEvent(new page.dom.window.KeyboardEvent('keydown', { key: 'Enter', ctrlKey, bubbles: true, cancelable: true }));
  await delay(30); assert.equal(h.model.calls.length, 1, 'empty textarea Enter never resumes a task');
  page.edit('   \n '); page.input.dispatchEvent(new page.dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  await delay(30); assert.equal(h.model.calls.length, 1, 'whitespace is not a continuation shortcut');
  page.edit('未发送的草稿'); assert.equal(page.button('send').ariaLabel, '发送');
  assert.equal(page.button('send').querySelector('[data-icon="play"]'), null); assert.equal(page.input.value, '未发送的草稿');
  page.edit(''); await page.wait(() => !!continueButton(page) && !continueButton(page)!.disabled, 'cleared composer restores play', true);
  assert.ok(page.button('send').querySelector('[data-icon="play"]'));
});

test('only the latest failed formal turn offers composer continuation and completed chat keeps text regeneration alone', { timeout: 30_000 }, async t => {
  const h = await setup(t); h.model.plan.push(fail); const page = await h.open(); await send(page, '原始任务');
  await page.wait(() => page.button('stop').hidden && !!page.element('messages').querySelector('.turn-notice:not([hidden])')?.textContent?.trim() && !page.element('status').classList.contains('error')
    && !!page.element('messages').querySelector('.retry-answer:not([hidden]):not(:disabled)'), 'failed task', true);
  await page.wait(() => !!continueButton(page) && !continueButton(page)!.disabled && page.button('stop').hidden
    && !!page.element('messages').querySelector('.turn-notice:not([hidden])')?.textContent?.trim() && !page.element('status').classList.contains('error'), 'failed task continuation control enabled', true);
  const continueTask = continueButton(page);
  assert.ok(continueTask && !continueTask.hidden, 'the latest machine-classified failed turn exposes task continuation');
  assert.equal(continueTask.ariaLabel, '继续任务'); assert.match(page.element('messages').querySelector<HTMLButtonElement>('.retry-answer')!.title, /文字.*原问题资料|原问题资料.*文字/);
  continueTask.click(); continueTask.click();
  await page.wait(() => h.model.calls.length === 2 && page.rows('assistant').includes('CONTROLLED ANSWER 2') && page.button('stop').hidden, 'continued task complete', true);
  assert.equal(h.model.calls.length, 2); assert.equal(continueButton(page), null); assert.equal(page.button('send').disabled, true);
  assert.ok(page.element('messages').querySelector('.retry-answer:not([hidden])'));
  assert.equal(h.native.requests.filter(packet => packet.method.startsWith('context/action')).length, 0, 'a continued ordinary question grants or executes no webpage action');
  h.model.plan.push(async function* () {
    yield { type: 'block-start', index: 0, blockType: 'text' };
    yield { type: 'block-end', index: 0, block: { type: 'text', text: '即使回答中写着“错误，请重试”，完成终态仍由正式事实决定。' } };
    yield { type: 'finish', reason: { kind: 'stop' } };
  });
  await send(page, '普通聊天'); await page.wait(() => h.model.calls.length === 3 && page.button('stop').hidden && page.rows('assistant').some(text => text?.includes('完成终态')), 'ordinary completed chat');
  assert.equal(continueButton(page), null, 'prose cannot classify a turn as interrupted');
});

test('a quote, image, or file alone keeps the composer in send mode until explicitly removed', { timeout: 30_000 }, async t => {
  const h = await setup(t); let uploads = 0;
  const page = await h.open(async request => { if (new URL(request.url).pathname === '/bridge/api/session/uploadFileBinary') ++uploads; });
  await failedTask(h, page);
  h.native.selectText(h.scope.tabId, 'LOCAL QUOTE'); h.native.offerSelection(h.scope.tabId);
  await page.wait(() => !page.element('quote-preview').hidden && page.button('send').ariaLabel === '发送', 'quote-only draft remains send', true);
  assert.equal(page.input.value, ''); assert.equal(continueButton(page), null);
  page.element('quote-items').querySelector<HTMLButtonElement>('[data-remove-quote]')!.click();
  await page.wait(() => !!continueButton(page) && !continueButton(page)!.disabled, 'removing quote restores play', true);

  const paste = new page.dom.window.Event('paste', { bubbles: true, cancelable: true });
  const bytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==', 'base64');
  Object.defineProperty(paste, 'clipboardData', { value: { items: [{ kind: 'file', type: 'image/png', getAsFile: () => new File([bytes], 'local.png', { type: 'image/png' }) }] } });
  page.input.dispatchEvent(paste);
  await page.wait(() => page.element('image-items').children.length === 1 && page.button('send').ariaLabel === '发送', 'image-only draft remains send', true);
  assert.equal(continueButton(page), null);
  page.element('image-items').querySelector<HTMLButtonElement>('[data-remove-image]')!.click();
  await page.wait(() => !!continueButton(page) && !continueButton(page)!.disabled, 'removing image restores play', true);

  page.button('add-pages').click(); page.button('upload-documents').click();
  const picker = page.element<HTMLInputElement>('document-input'); Object.defineProperty(picker, 'files', { configurable: true, value: [new File(['LOCAL FILE'], 'local.txt')] });
  picker.dispatchEvent(new page.dom.window.Event('change', { bubbles: true }));
  await page.wait(() => page.element('document-preview').textContent!.includes('local.txt') && page.button('send').ariaLabel === '发送', 'file-only draft remains send', true);
  assert.equal(continueButton(page), null);
  page.element('document-preview').querySelector<HTMLButtonElement>('button')!.click();
  await page.wait(() => !!continueButton(page) && !continueButton(page)!.disabled, 'removing file restores play', true);
  assert.equal(h.model.calls.length, 1, 'editing and removing attachments never submits the task');
  assert.equal(uploads, 0, 'image drafts are not uploaded by changing button mode');
});

test('composer continuation after a model failure preserves unknown input facts and uses fresh current sources without sending drafts', { timeout: 40_000 }, async t => {
  let observed = 0, clicks = 0, value = '';
  const h = await setup(t, { preauthorizedActions: true, actionReply(method, payload) {
    if (method === 'context/action-begin') return { accepted: true };
    if (method === 'context/action-end') return { inputStopped: true };
    const base = { sourceId: payload.document.tabId, documentId: payload.document.documentId, url: payload.document.url,
      ref: null, nodes: [], truncated: false, inputStopped: true, view: null };
    if (payload.query.operation === 'observe') return { ...base, status: 'observed', ref: `12345678-1234-1234-1234-${String(++observed).padStart(12, '0')}`,
      nodes: [{ node_id: 7 }], view: { active: true, rootScroller: null } };
    if (payload.query.operation === 'click') { ++clicks; return { ...base, status: 'unknown', inputStopped: false }; }
    assert.equal(payload.query.operation, 'fill'); value = payload.query.text; return { ...base, status: 'applied' };
  } });
  const source = h.scope.tabId;
  h.model.plan.push(tool('browser_observe', { source_id: source }), tool('browser_action', options => ({ source_id: source, operation: 'click', ref: lastResult(options).ref, node_id: 7 })), fail);
  let uploads = 0; const promptHeaders: string[] = [];
  const page = await h.open(async request => { const path = new URL(request.url).pathname;
    if (path === '/bridge/api/session/uploadFileBinary') uploads++;
    if (path === '/bridge/api/session/prompt') promptHeaders.push(request.headers.get('x-aegis-selection') ?? '');
  });
  await send(page, '操作当前网页');
  await page.wait(() => !!continueButton(page) && !continueButton(page)!.disabled && page.button('stop').hidden, 'formal model failure after uncertain input', true);
  const sid = page.sessionId; assert.equal(clicks, 1); assert.equal(h.model.calls.length, 3);
  const uncertain = JSON.parse(h.model.calls[2]!.messages.findLast(message => message.role === 'tool')!.content
    .filter(block => block.type === 'text').map(block => block.text).join(''));
  assert.equal(uncertain.status, 'unknown'); assert.equal(uncertain.inputStopped, false);
  h.native.navigate(source, { text: 'CURRENT-PAGE-FOR-CONTINUATION', url: 'https://example.test/current' });
  h.native.addTab({ tabId: 'current-shared-B', text: 'CURRENT-SHARED-B-FOR-CONTINUATION', creation: { kind: 'user-link', userInitiated: true, sourceTabId: source } });
  h.native.addTab({ tabId: 'unshared-C', text: 'UNSHARED-C-MUST-NOT-READ' });
  await page.wait(() => !page.sharingPending && !page.button('add-pages').disabled && page.element('shared-count').textContent!.includes('2'), 'current document and A+B sharing selected', true);
  page.edit('UNSENT DRAFT MUST STAY');
  h.native.selectText(source, 'UNSENT QUOTE MUST STAY'); h.native.offerSelection(source);
  await page.wait(() => !page.element('quote-preview').hidden, 'unsent quote', true);
  const paste = new page.dom.window.Event('paste', { bubbles: true, cancelable: true });
  const bytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==', 'base64');
  Object.defineProperty(paste, 'clipboardData', { value: { items: [{ kind: 'file', type: 'image/png', getAsFile: () => new File([bytes], 'unsent.png', { type: 'image/png' }) }] } });
  page.input.dispatchEvent(paste);
  assert.equal(page.button('upload-documents').disabled, true, 'image preparation owns the attachment admission boundary');
  await page.wait(() => page.element('image-items').children.length === 1 && !page.button('upload-documents').disabled,
    'pasted image preparation finished before opening the file picker', true);
  page.button('add-pages').click(); page.button('upload-documents').click();
  const input = page.element<HTMLInputElement>('document-input'); Object.defineProperty(input, 'files', { configurable: true, value: [new File(['UNSENT FILE MUST STAY'], 'unsent.txt')] });
  input.dispatchEvent(new page.dom.window.Event('change', { bubbles: true }));
  await page.wait(() => page.element('image-items').children.length === 1 && page.element('document-preview').textContent!.includes('unsent.txt')
    && page.button('send').ariaLabel === '发送', 'draft materials remain local and restore normal send', true);
  const draft = page.input.value, quotes = page.element('quote-items').textContent, images = page.element('image-items').children.length;
  assert.equal(continueButton(page), null); assert.equal(uploads, 0); assert.equal(h.model.calls.length, 3);
  assert.equal(page.input.value, draft); assert.equal(page.element('quote-items').textContent, quotes); assert.equal(page.element('image-items').children.length, images);
  assert.match(page.element('document-preview').textContent!, /unsent.txt/);
  // Only explicit user edits/removals make this composer eligible to continue.
  page.edit(''); page.element('quote-items').querySelector<HTMLButtonElement>('[data-remove-quote]')!.click();
  page.element('image-items').querySelector<HTMLButtonElement>('[data-remove-image]')!.click();
  page.element('document-preview').querySelector<HTMLButtonElement>('button')!.click();
  await page.wait(() => page.element('image-items').children.length === 0 && page.element('document-preview').hidden
    && page.element('quote-preview').hidden && !!continueButton(page) && !continueButton(page)!.disabled, 'explicitly emptied materials restore play', true);
  h.model.plan.push(tool('browser_observe', { source_id: source }), tool('browser_action', options => ({ source_id: source, operation: 'fill', ref: lastResult(options).ref, node_id: 7, text: 'VERIFIED-CONTINUED' })));
  const selectedKey = (await h.native.browser.state(h.scope.id)).selectionKey;
  continueButton(page)!.click(); continueButton(page)?.click();
  await page.wait(() => h.model.calls.length === 6 && page.rows('assistant').includes('CONTROLLED ANSWER 6') && page.button('stop').hidden, 'fresh task completed', true);
  assert.equal(page.sessionId, sid); assert.equal(clicks, 1, 'unknown click is never replayed'); assert.equal(value, 'VERIFIED-CONTINUED'); assert.equal(uploads, 0);
  assert.equal(page.input.value, ''); assert.equal(page.element('image-items').children.length, 0); assert.equal(page.element('document-preview').hidden, true);
  const latest = h.model.calls[3]!, question = latest.messages.findLast(message => message.source?.kind === 'user')!;
  assert.match(JSON.stringify(latest.messages), /CURRENT-PAGE-FOR-CONTINUATION/);
  assert.match(JSON.stringify(latest.messages), /CURRENT-SHARED-B-FOR-CONTINUATION/); assert.doesNotMatch(JSON.stringify(latest.messages), /UNSHARED-C-MUST-NOT-READ/);
  assert.doesNotMatch(JSON.stringify(latest.messages), /UNSENT|unsent\./); assert.equal(question.content.filter(block => block.type !== 'text').length, 0);
  const begins = h.native.requests.filter(packet => packet.method === 'context/action-begin'); assert.equal(begins.length, 2);
  assert.equal(begins[0]!.payload.sessionId, begins[1]!.payload.sessionId); assert.notEqual(begins[0]!.payload.requestId, begins[1]!.payload.requestId);
  const freshObserve = h.native.requests.filter(packet => packet.method === 'context/action' && packet.payload.query.operation === 'observe').at(-1)!;
  assert.equal(freshObserve.payload.document.url, 'https://example.test/current'); assert.equal(freshObserve.payload.requestId, begins[1]!.payload.requestId);
  assert.ok(promptHeaders.every(Boolean)); assert.equal(promptHeaders.length, 2); assert.equal(promptHeaders[1], selectedKey, 'selection receipt belongs to the current Native choice; RPC identity is fresh');
});

test('an accepted play survives a lost receipt once; the shared send reference follows the current composer without replaying an old owner', { timeout: 35_000 }, async t => {
  const h = await setup(t), accepted = Promise.withResolvers<void>(), release = Promise.withResolvers<void>(); t.after(() => release.resolve());
  let requests = 0; const page = await h.open(async request => {
    if (new URL(request.url).pathname !== '/bridge/api/session/prompt' || ++requests !== 2) return;
    const headers = new Headers(request.headers); headers.set('origin', new URL(request.url).origin);
    const result = await fetch(request, { headers }); assert.equal(result.status, 200); await result.text(); accepted.resolve();
    await release.promise; return Response.json({ kind: 'error', text: 'CONTROLLED LOST RECEIPT' }, { status: 503 });
  });
  await failedTask(h, page); const sid = page.sessionId, oldButton = continueButton(page)!;
  oldButton.click(); oldButton.click(); await accepted.promise;
  page.edit('LATER NEW DRAFT');
  await page.wait(() => page.rows('assistant').includes('CONTROLLED ANSWER 2') && page.button('stop').hidden, 'formal continuation accepted before carrier returns', true);
  assert.equal(page.input.value, 'LATER NEW DRAFT'); assert.equal(h.model.calls.length, 2); assert.equal(requests, 2);
  h.native.addTab({ tabId: 'other-task-chat', activate: true });
  await page.wait(() => !!page.sessionId && page.sessionId !== sid && !page.sharingPending && !page.input.disabled, 'switched to independent SID', true);
  assert.equal(oldButton, page.button('send'), 'send is a shared current-view control, not an old answer-row closure');
  assert.equal(oldButton.ariaLabel, '发送'); assert.equal(oldButton.dataset.ownerSession, undefined);
  oldButton.disabled = false; oldButton.click(); release.resolve(); await delay(50);
  assert.equal(h.model.calls.length, 2); assert.equal(requests, 2); assert.equal(page.input.value, '');
  h.native.activate(h.scope.tabId); await page.wait(() => page.sessionId === sid && page.input.value === 'LATER NEW DRAFT', 'original draft still belongs to its SID', true);
  assert.equal(h.model.calls.length, 2);
});

test('switching SID before continuation admission rejects its captured selection instead of following the new page or draft', { timeout: 30_000 }, async t => {
  const h = await setup(t), entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>(); t.after(() => release.resolve());
  let requests = 0; const page = await h.open(async request => {
    if (new URL(request.url).pathname === '/bridge/api/session/prompt' && ++requests === 2) { entered.resolve(); await release.promise; }
  });
  await failedTask(h, page); const sid = page.sessionId; continueButton(page)!.click(); await entered.promise; page.edit('A UNSENT DRAFT');
  h.native.addTab({ tabId: 'before-admission-switch', activate: true });
  await page.wait(() => !!page.sessionId && page.sessionId !== sid && !page.input.disabled && !page.sharingPending, 'B selected before A admission', true);
  page.edit('B UNSENT DRAFT'); release.resolve(); await delay(100); assert.equal(h.model.calls.length, 1); assert.equal(page.input.value, 'B UNSENT DRAFT');
  assert.equal(page.element('status').classList.contains('error'), false, 'A failure is not presented as B failure');
  h.native.activate(h.scope.tabId);
  await page.wait(() => page.sessionId === sid && page.input.value === 'A UNSENT DRAFT' && page.button('send').ariaLabel === '发送', 'A late draft remains ordinary send', true);
  assert.equal(continueButton(page), null);
  const material = await h.host.sessionQuery.readSurface(sid as SessionId);
  assert.equal(material.events.filter(event => event.type === 'user/message' && event.data.source.kind === 'user').length, 1);
});

test('cancel waits for the original Native stop ACK and a revoked permission requires a fresh approval on continuation', { timeout: 40_000 }, async t => {
  const endEntered = Promise.withResolvers<void>(), releaseEnd = Promise.withResolvers<void>(), holding = Promise.withResolvers<void>();
  t.after(() => releaseEnd.resolve()); let pauseEnd = false;
  const h = await setup(t, { actionReply(method, payload) {
    if (method === 'context/action-begin') return { accepted: true };
    if (method === 'context/action-end') { if (pauseEnd) { endEntered.resolve(); return releaseEnd.promise.then(() => ({ inputStopped: true })); } return { inputStopped: true }; }
    return { sourceId: payload.document.tabId, documentId: payload.document.documentId, url: payload.document.url,
      status: 'observed', ref: randomUUID(), nodes: [], truncated: false, inputStopped: true, view: { active: true, rootScroller: null } };
  } });
  const source = h.scope.tabId;
  h.model.plan.push(tool('browser_observe', { source_id: source }), async function* (options) {
    holding.resolve(); await delay(60_000, undefined, { signal: options.signal }); throw new Error('controlled stop not received');
  });
  const page = await h.open(); await send(page, '查看这个网页后等我停止');
  const approval = page.dom.window.document.querySelector<HTMLElement>('#browser-action-approval')!;
  await page.wait(() => !approval.hidden, 'initial approval');
  approval.querySelector<HTMLButtonElement>('.approval-session')!.click(); await holding.promise;
  pauseEnd = true; page.button('stop').click(); await endEntered.promise;
  assert.ok(!continueButton(page) || continueButton(page)!.disabled, 'no new task before the previous physical input stop ACK');
  assert.equal(h.native.requests.filter(packet => packet.method === 'context/action-begin').length, 1);
  releaseEnd.resolve();
  await page.wait(() => page.button('stop').hidden && !!continueButton(page) && !continueButton(page)!.disabled, 'cancelled turn after Native ACK', true);
  page.showHistory();
  await page.wait(() => !page.button('revoke-page-actions').hidden, 'permission state loaded in the merged menu', true);
  page.button('revoke-page-actions').click();
  await page.wait(() => page.element('settings-menu-status').textContent!.includes('已撤销网页操作权限'), 'Native permission revoked', true);
  assert.equal(h.native.requests.filter(packet => packet.method === 'context/action-permission' && packet.payload.operation === 'revoke').length, 1);
  page.button('more').click();
  h.model.plan.push(tool('browser_observe', { source_id: source })); continueButton(page)!.click();
  await page.wait(() => !approval.hidden, 'continuation asks again after revocation', true);
  assert.equal(h.native.requests.filter(packet => packet.method === 'context/action-begin').length, 1);
  approval.dispatchEvent(new page.dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  await page.wait(() => approval.hidden && page.button('stop').hidden, 'cancelled continuation confirmation', true);
  assert.equal(h.native.requests.filter(packet => packet.method === 'context/action-begin').length, 1);
  assert.equal(h.native.requests.filter(packet => packet.method === 'context/action-permission' && packet.payload.operation === 'grant').length, 1);
});

test('text regeneration keeps original materials and cannot silently gain CU even when the model requests an observation', { timeout: 30_000 }, async t => {
  const h = await setup(t, { preauthorizedActions: true, actionReply(method, payload) {
    if (method === 'context/action-begin') return { accepted: true };
    if (method === 'context/action-end') return { inputStopped: true };
    return { sourceId: payload.document.tabId, documentId: payload.document.documentId, url: payload.document.url,
      status: 'observed', ref: randomUUID(), nodes: [], truncated: false, inputStopped: true, view: { active: true, rootScroller: null } };
  } });
  const page = await h.open(); await failedTask(h, page);
  const reads = h.native.requests.filter(packet => packet.method === 'context/read').length;
  h.native.navigate(h.scope.tabId, { text: 'LIVE PAGE IS NOT REGEN MATERIAL' });
  h.model.plan.push(tool('browser_observe', { source_id: h.scope.tabId }));
  page.element('messages').querySelector<HTMLButtonElement>('.retry-answer')!.click();
  await page.wait(() => h.model.calls.length >= 2 && page.button('stop').hidden && !!page.element('messages').querySelector('.retry-answer:not([hidden])'), 'text-only regeneration settled', true);
  assert.equal(h.native.requests.filter(packet => packet.method === 'context/read').length, reads);
  assert.equal(h.native.requests.filter(packet => packet.method === 'context/action' || packet.method === 'context/action-begin').length, 0);
  assert.doesNotMatch(JSON.stringify(h.model.calls[1]!.messages), /LIVE PAGE IS NOT REGEN MATERIAL/);
});

test('a later explicitly successful continuation clears an older local submission error without swallowing a new rejection', { timeout: 30_000 }, async t => {
  const h = await setup(t); let requests = 0;
  const page = await h.open(async request => {
    if (new URL(request.url).pathname === '/bridge/api/session/prompt' && ++requests === 2)
      return Response.json({ kind: 'error', text: 'CONTROLLED ADMISSION FAILURE' }, { status: 503 });
  });
  await failedTask(h, page); continueButton(page)!.click();
  await page.wait(() => requests === 2 && !!continueButton(page) && !continueButton(page)!.disabled && page.element('status').classList.contains('error'), 'new continuation rejection stays visible', true);
  assert.equal(h.model.calls.length, 1); continueButton(page)!.click();
  await page.wait(() => h.model.calls.length === 2 && page.rows('assistant').includes('CONTROLLED ANSWER 2') && page.button('stop').hidden, 'explicit next continuation accepted', true);
  assert.equal(page.element('status').textContent, '', 'the prior local command error no longer owns the successful new request');
});

test('an accepted continuation cannot be submitted again while the official new-turn stream is still delayed', { timeout: 30_000 }, async t => {
  const h = await setup(t), blocked = Promise.withResolvers<void>(), accepted = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  t.after(() => release.resolve()); let hold = false, attempts = 0;
  const page = await h.open(async request => {
    const path = new URL(request.url).pathname;
    if (path === '/bridge/api/session/prompt' && ++attempts === 2) {
      const headers = new Headers(request.headers); headers.set('origin', new URL(request.url).origin);
      const response = await fetch(request, { headers }); assert.equal(response.status, 200); accepted.resolve(); return response;
    }
    if (path !== '/bridge/stream/open') return;
    const headers = new Headers(request.headers); headers.set('origin', new URL(request.url).origin);
    const response = await fetch(request, { headers }); assert.ok(response.body); const reader = response.body.getReader();
    return new Response(new ReadableStream({ async pull(controller) {
      const chunk = await reader.read();
      if (hold) { blocked.resolve(); await release.promise; }
      if (chunk.done) controller.close(); else controller.enqueue(chunk.value);
    }, async cancel() { await reader.cancel(); } }), { status: response.status, headers: response.headers });
  });
  await failedTask(h, page); const button = continueButton(page)!; hold = true; button.click(); await accepted.promise; await blocked.promise;
  await page.wait(() => !page.button('upload-documents').disabled, 'the accepted command released its admission lock', true);
  try {
    assert.equal(button.hidden, false, 'the delayed feed still shows the old terminal');
    assert.equal(button.disabled, true, 'official accepted-pending facts keep the old continuation unavailable');
    button.dispatchEvent(new page.dom.window.MouseEvent('click', { bubbles: true })); await delay(30); assert.equal(attempts, 2);
  } finally { hold = false; release.resolve(); }
  await page.wait(() => page.rows('assistant').includes('CONTROLLED ANSWER 2') && page.button('stop').hidden, 'new formal terminal after feed release', true);
  assert.equal(h.model.calls.length, 2);
});

test('a fresh official Client respects Host Inbox seed outside its retained event window and waits for a known Inbox', { timeout: 30_000 }, async t => {
  const h = await setup(t), page = await h.open(); await failedTask(h, page);
  const sid = page.sessionId as SessionId, resolved = await h.host.sessionController.resolveAgent(sid); assert.ok('agent' in resolved);
  await resolved.agent.whenIdle();
  const pending = createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'HOST ACCEPTED OUTSIDE RETAINED WINDOW' }] });
  resolved.agent.send(pending, 'next-turn', false);
  const session = h.host.sessions.get(sid)!;
  for (let index = 0; index < 60; index++) session.append('model/selection', { provider: 'fixture-only', model: 'fixture' });
  const http = await createAssistantHttpTransport({ token: h.scope.token, baseURL: h.app.origin, fetch(input, init) {
    const request = new Request(input, init), headers = new Headers(request.headers); headers.set('origin', h.app.origin); return fetch(request, { headers });
  } });
  const client = await createTestClient(http.transport, publishedClientModules());
  let reference: SessionReference | undefined;
  let delivery: ReturnType<typeof createInputDelivery> | undefined;
  try {
    await waitFor(client.connection.generation, generation => generation !== undefined);
    await client.sessions.refresh();
    assert.ok(client.sessions.list.getSnapshot().byId[sid], 'the connected fresh catalog contains the existing SID');
    reference = client.sessions.retain(sid, { source: 'assistantView' });
    const owner = await reference.ready, face = owner.session.projections.faceOf('inbox');
    const queued = (value: unknown) => value && typeof value === 'object' && Array.isArray((value as Record<string, unknown>)['next-turn'])
      && ((value as Record<string, unknown>)['next-turn'] as unknown[]).length === 1;
    await waitFor(face, value => !!queued(value));
    assert.equal(owner.session.getSnapshot().pendingSubmissions.length, 0, 'this fresh Client has no local accepted echo');
    const entries = owner.eventSource.getSnapshot().entries;
    const tail = entries.filter(entry => entry.event.type === 'model/selection').slice(-12);
    assert.equal(tail.length, 12); assert.equal(tail.at(-1)!.event.seq, entries.at(-1)!.event.seq);
    // A controlled SDK window cut, not a claim that this test drove natural
    // pagination or restarted Chromium. The Host projection stays complete.
    const source = owner.eventSource as SessionBinding['eventSource'] & { replace(entries: typeof tail, hasMore: boolean): void };
    source.replace(tail, true);
    const store = owner.session.projections as SessionBinding['session']['projections'] & {
      clear(): void; seed(value: { values: Record<string, unknown>; asOfSeq: number }): void;
    };
    const value = structuredClone(face.getSnapshot()), cut = Number(entries.at(-1)!.event.seq);
    store.clear(); store.seed({ values: { inbox: value }, asOfSeq: cut });
    assert.equal(regenerationInputs(source.getSnapshot().entries.map(entry => entry.event)).pending.length, 0);
    assert.equal(resolved.agent.inbox.nextTurn.length, 1);
    assert.equal(inboxBlocksContinuation(owner), true, 'Host seed outranks the absence of an insertion in the retained window');
    assert.equal(resolved.agent.inbox.remove(pending.id), true);
    resolved.agent.send(createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'HOST ACCEPTED NEXT STEP' }] }), 'next-step', false);
    await waitFor(face, snapshot => !!snapshot && typeof snapshot === 'object'
      && ((snapshot as Record<string, unknown>)['next-step'] as unknown[])?.length === 1
      && ((snapshot as Record<string, unknown>)['next-turn'] as unknown[])?.length === 0);
    assert.equal(inboxBlocksContinuation(owner), true, 'the real next-step queue independently blocks continuation');
    const stepValue = structuredClone(face.getSnapshot()), stepCut = Number(source.getSnapshot().entries.at(-1)!.event.seq);
    store.clear(); assert.equal(face.getSnapshot(), undefined);
    assert.equal(inboxBlocksContinuation(owner), true, 'an unknown Inbox cannot be treated as an empty Inbox');
    store.seed({ values: { inbox: stepValue }, asOfSeq: stepCut });
    let controls = 0;
    delivery = createInputDelivery(page.dom.window.document, () => ++controls); delivery.bind(owner);
    const before = controls;
    resolved.agent.inbox.clear(); await waitFor(face, snapshot => !!snapshot && typeof snapshot === 'object'
      && ((snapshot as Record<string, unknown>)['next-step'] as unknown[])?.length === 0
      && ((snapshot as Record<string, unknown>)['next-turn'] as unknown[])?.length === 0);
    assert.equal(inboxBlocksContinuation(owner), false, 'a new complete Host empty value releases the guard');
    assert.ok(controls > before, 'Inbox-only changes refresh the existing composer controls subscription');
    assert.equal(h.model.calls.length, 1, 'seed/window inspection neither wakes nor replays pending work');
  } finally { delivery?.dispose(); reference?.release(); await client.dispose(); await http.dispose(); }
});
