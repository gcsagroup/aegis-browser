import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdir, mkdtemp, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {ToolCallId, type GenerateOptions, type StreamChunk} from '@deepseek-ai/dsh-llm';
import type {SessionId} from '@deepseek-ai/dsh-session/types';
import {startAssistantHost} from '../src/host/host.ts';
import {readTaskTabSharingFact} from '../src/browser/session-contract.ts';
import {createNativeFixture} from './support/native.ts';
import {createTestClient} from './support/client.ts';
import {FixtureModel, inProcessCarrier, publishedClientModules, waitFor} from './support/runtime.ts';

/** Controlled adapter, official Host/Client. No network model or Native window. */
class CreateTabModel extends FixtureModel {
  constructor(private readonly beforeAnswer: () => void) {super();}
  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.calls.push(options);
    const name = this.calls.length === 1 ? 'browser_observe' : this.calls.length === 2 ? 'browser_open_tab' : undefined;
    if (name) {
      assert.ok(options.tools?.some(tool => tool.name === name), 'real resolved tool is available');
      yield {type: 'block-start', index: 0, blockType: 'tool-call'};
      yield {type: 'block-end', index: 0, block: {type: 'tool-call', id: ToolCallId('create-tab-' + this.calls.length), name,
        arguments: JSON.stringify(name === 'browser_observe' ? {source_id: 'source'} : {source_id: 'source', url: 'https://example.test/created'})}};
      yield {type: 'finish', reason: {kind: 'tool-calls'}}; return;
    }
    if (this.calls.length === 3) this.beforeAnswer();
    yield {type: 'block-start', index: 0, blockType: 'text'};
    yield {type: 'block-end', index: 0, block: {type: 'text', text: 'CONTROLLED ANSWER'}};
    yield {type: 'finish', reason: {kind: 'stop'}};
  }
}

for (const mode of ['shared', 'limit', 'pins-failure'] as const) test('official task boundary auto-sharing preserves the completed answer: ' + mode, {timeout: 30_000}, async t => {
  let dataRoot: string | undefined, host: Awaited<ReturnType<typeof startAssistantHost>> | undefined;
  let carrier: ReturnType<typeof inProcessCarrier> | undefined, client: Awaited<ReturnType<typeof createTestClient>> | undefined;
  let reference: ReturnType<Awaited<ReturnType<typeof createTestClient>>['sessions']['retain']> | undefined;
  const native = createNativeFixture({preauthorizedActions: true, actionReply(method, payload) {
    if (method === 'context/action-begin') return {accepted: true};
    if (method === 'context/action-end') return {inputStopped: true};
    const receipt = {sourceId: payload.document.tabId, documentId: payload.document.documentId, url: payload.document.url,
      ref: null, nodes: [], truncated: false, inputStopped: true, view: null};
    if (payload.query.operation === 'observe') return {...receipt, status: 'observed', ref: '12345678-1234-1234-1234-123456789abc', view: {active: true, rootScroller: null}};
    assert.equal(payload.query.operation, 'open-tab');
    native.addTab({tabId: 'created', url: payload.query.url, creation: {kind: 'assistant-task', userInitiated: false,
      sourceTabId: payload.document.tabId, sourceSessionId: payload.sessionId}});
    return {...receipt, status: 'applied', createdTabId: 'created'};
  }});
  t.after(async () => {reference?.release(); try {await client?.dispose();} finally {try {await carrier?.dispose();}
    finally {try {await host?.fiber.dispose();} finally {await native.close(); if (dataRoot) await rm(dataRoot, {recursive: true, force: true});}}}});
  const base = fileURLToPath(new URL('../.artifacts/task-sharing-host/', import.meta.url)); await mkdir(base, {recursive: true});
  dataRoot = await mkdtemp(join(base, 'profile-')); native.addTab({tabId: 'source'});
  const model = new CreateTabModel(() => {if (mode === 'pins-failure') native.failNextPins();});
  host = await startAssistantHost({dataRoot, skills: false, contextualTitles: false, browserContext: native.browser,
    model: {provider: 'fixture-only', model: 'fixture'}, prepare(ctx) {ctx.inject(['llm'], child => child.llm.registerAdapter(['fixture-only'], model));}});
  carrier = inProcessCarrier(host); client = await createTestClient(carrier.transport, publishedClientModules());
  await waitFor(client.connection.generation, value => value !== undefined);
  const currentClient = client;
  native.browser.configureSessions({createSession: () => currentClient.sessions.create(), async verifySession() {}});
  const surface = await native.open(); let state = await native.browser.state(surface.id); assert.ok(state.sessionId);
  const sid = state.sessionId as SessionId;
  reference = client.sessions.retain(sid, {source: 'assistantView'}); const binding = await reference.ready;
  if (mode === 'limit') for (let index = 0; index < 9; index++) {
    native.addTab({tabId: 'prior-' + index, creation: {kind: 'unknown', userInitiated: null}});
    state = await native.browser.share(surface.id, sid, 'prior-' + index, true, state.selectionKey!);
  }
  const events = () => structuredClone(binding.eventSource.getSnapshot().entries.map(row => row.event));
  const send = async (text: string) => {
    const submission = binding.session.beginSubmission({mode: 'queue', text, attachments: []});
    state = await native.browser.state(surface.id);
    await native.browser.bindPrompt(surface.id, sid, submission.requestId, state.selectionKey!, false,
      {id: 'controlled-host-view', signal: new AbortController().signal});
    assert.equal((await binding.session.prompt([{type: 'text', text}], 'queue', undefined, submission.requestId)).ok, true);
    return submission.requestId;
  };
  const rid = await send('请在新标签打开阅读页');
  await waitFor(binding.eventSource, () => events().some(event => event.type === 'turn/end' && event.data.turn === 1));
  await waitFor(binding.session, value => !value.running);
  state = await native.browser.state(surface.id);
  assert.equal(state.tabs.find(tab => tab.tabId === 'created')?.shared, mode === 'shared');
  const end = events().find(event => event.type === 'turn/end' && event.data.turn === 1);
  assert.equal(end?.type === 'turn/end' && end.data.reason.kind, 'completed');
  assert.ok(events().some(event => event.type === 'assistant/message' && event.data.message.content.some(part => part.type === 'text' && part.text === 'CONTROLLED ANSWER')));
  const facts = () => events().flatMap(event => event.type === 'user/message' ? [readTaskTabSharingFact(event.data.source)].filter(fact => fact !== undefined) : []);
  if (mode === 'shared') assert.deepEqual(facts(), []);
  else assert.deepEqual(facts().map(fact => ({...fact})), [{kind: 'aegis-browser-task-sharing', turn: 1, requestId: rid,
    status: mode === 'limit' ? 'partial' : 'failed', reason: mode === 'limit' ? 'limit' : 'unconfirmed', added: 0, remaining: 1}]);
  assert.equal(events().filter(event => event.type === 'user/message' && event.data.source.kind === 'user').length, 1,
    'receipt fact is neither another user question nor an Inbox insertion');
  await send('接着普通聊天');
  await waitFor(binding.eventSource, () => events().some(event => event.type === 'turn/end' && event.data.turn === 2));
  await waitFor(binding.session, value => !value.running);
  assert.equal(facts().length, mode === 'shared' ? 0 : 1, 'idle and next-turn release cannot duplicate the old fact');
  assert.equal(events().filter(event => event.type === 'turn/start').length, 2);
  assert.equal(model.calls.length, 4);
});
