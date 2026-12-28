import assert from 'node:assert/strict';
import {test} from 'node:test';
import {randomUUID} from 'node:crypto';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {basename, dirname, join, resolve} from 'node:path';
import {setImmediate as nextTask} from 'node:timers/promises';
import {ToolCallId, type GenerateOptions, type StreamChunk} from '@deepseek-ai/dsh-llm';
import type {SessionId} from '@deepseek-ai/dsh-session/types';
import type {SessionRequestId} from '@deepseek-ai/dsh-api-session-controller/types';
import {startAssistantHost} from '../src/host/host.ts';
import {createAssistantHttpBridge} from '../src/server/transport.ts';
import {createAssistantHttpTransport} from '../src/client/http-transport.ts';
import {createNativeFixture} from './support/native.ts';
import {createTestClient, waitForActionApproval} from './support/client.ts';
import {FixtureModel, publishedClientModules, waitFor} from './support/runtime.ts';

const ref = '12345678-1234-1234-1234-123456789abc', fresh = '22345678-1234-1234-1234-123456789abc';

for (const owned of [false, true]) test(`guide ${owned ? 'after Native ownership drains ACK without discarding a used' : 'during approved preflight discards its unused'} submission challenge`, {timeout: 25_000}, async t => {
  const root = await mkdtemp(join(tmpdir(), 'aegis-guide-challenge-'));
  const ackEntered = Promise.withResolvers<void>(), ackRelease = Promise.withResolvers<void>();
  let prepared: {challenge: string; requestId: string; callId: string} | undefined;
  let preparations = 0, effects = 0, discards = 0, clearedByEnd = 0, ackCount = 0;
  let refresh: ReturnType<ReturnType<typeof createNativeFixture>['pauseNextCatalog']> | undefined;
  const native = createNativeFixture({preauthorizedActions: true, async actionReply(method, payload) {
    if (method === 'context/action-begin') return {accepted: true};
    if (method === 'context/action-end') {if (prepared) clearedByEnd++; prepared = undefined; return {inputStopped: true};}
    const base = {sourceId: payload.document.tabId, documentId: payload.document.documentId, url: payload.document.url,
      ref: null, nodes: [], truncated: false, inputStopped: true, view: null};
    switch (payload.query.operation) {
      case 'observe': return {...base, status: 'observed', ref: effects ? fresh : ref,
        nodes: [{node_id: 7, label: 'Search input', form_control_type: 8, field_value: 'fixture value', in_viewport: true}], view: {active: true, rootScroller: null}};
      case 'prepare-enter':
        assert.equal(prepared, undefined); assert.equal(payload.query.ref, ref); assert.equal(payload.query.nodeId, 7);
        assert.equal(payload.query.callId, 'challenge-enter');
        prepared = {challenge: randomUUID(), requestId: payload.requestId, callId: payload.query.callId}; preparations++;
        return {challenge: prepared.challenge, preview: {destination: 'https://example.test/submit', method: 'POST', trigger: 'enter', submitterLabel: 'Search', fields: [{label: 'Query', value: 'fixture value'}]}};
      case 'discard-submit':
        assert.ok(prepared); assert.equal(payload.query.challenge, prepared.challenge); assert.equal(payload.query.callId, prepared.callId);
        assert.equal(payload.requestId, prepared.requestId); discards++; prepared = undefined; return {discarded: true};
      case 'approved-submit':
        assert.ok(prepared); assert.equal(payload.query.challenge, prepared.challenge); assert.equal(payload.query.callId, prepared.callId);
        assert.equal(payload.requestId, prepared.requestId); prepared = undefined; effects++;
        ackEntered.resolve(); await ackRelease.promise; ackCount++; return {...base, status: 'applied'};
      default: throw new Error('Unexpected Native operation in challenge cleanup fixture');
    }
  }});
  native.addTab({tabId: 'A'});
  let host: Awaited<ReturnType<typeof startAssistantHost>> | undefined;
  let bridge: ReturnType<typeof createAssistantHttpBridge> | undefined;
  let http: Awaited<ReturnType<typeof createAssistantHttpTransport>> | undefined;
  let client: Awaited<ReturnType<typeof createTestClient>> | undefined;
  let reference: ReturnType<Awaited<ReturnType<typeof createTestClient>>['sessions']['retain']> | undefined;
  t.after(async () => {refresh?.resume(); ackRelease.resolve(); reference?.release(); try {await client?.dispose();} finally {try {await http?.dispose();} finally {try {await bridge?.dispose();} finally {try {await host?.fiber.dispose();} finally {
    await native.close(); assert.equal(dirname(resolve(root)), resolve(tmpdir())); assert.match(basename(root), /^aegis-guide-challenge-/); await rm(root, {recursive: true, force: true});
  }}}}});
  const model = new class extends FixtureModel {
    override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
      this.calls.push(options); const n = this.calls.length;
      if (n <= 2) {
        const name = n === 1 ? 'browser_observe' : 'browser_press_enter'; assert.ok(options.tools?.some(tool => tool.name === name));
        yield {type: 'block-start', index: 0, blockType: 'tool-call'};
        yield {type: 'block-end', index: 0, block: {type: 'tool-call', id: ToolCallId(n === 1 ? 'challenge-observe' : 'challenge-enter'), name,
          arguments: JSON.stringify(n === 1 ? {source_id: 'A'} : {source_id: 'A', ref, node_id: 7})}};
        yield {type: 'finish', reason: {kind: 'tool-calls'}}; return;
      }
      yield {type: 'block-start', index: 0, blockType: 'text'};
      yield {type: 'block-end', index: 0, block: {type: 'text', text: '17'}};
      yield {type: 'finish', reason: {kind: 'stop'}};
    }
  }();
  host = await startAssistantHost({dataRoot: root, browserContext: native.browser, skills: false, contextualTitles: false,
    model: {provider: 'fixture-only', model: 'fixture'}, prepare(ctx) {ctx.inject(['llm'], child => child.llm.registerAdapter(['fixture-only'], model));}});
  const activeHost = host;
  native.browser.configureSessions({createSession: async () => (await activeHost.sessionController.create({})).sessionId, verifySession: async () => {}});
  const surface = await native.open(); bridge = createAssistantHttpBridge(host, {browser: native.browser}); const activeBridge = bridge;
  http = await createAssistantHttpTransport({token: surface.token, baseURL: 'http://127.0.0.1', fetch: async (input, init) => activeBridge.handle(new Request(input, init), surface.id)});
  const state = await http.browserState() as {sessionId: SessionId; selectionKey: string};
  client = await createTestClient(http.transport, publishedClientModules()); await waitFor(client.connection.generation, value => value !== undefined);
  await client.sessions.refresh(); reference = client.sessions.retain(state.sessionId, {source: 'assistantView'}); const binding = await reference.ready;
  const log = () => activeHost.agents.get(state.sessionId)!.session.snapshotEvents();
  const card = waitForActionApproval(http, 0, AbortSignal.timeout(5000));
  const submission = binding.session.beginSubmission({mode: 'queue', text: '在这个表单按回车', attachments: []});
  http.rememberSubmissionSelection(submission.requestId, state.selectionKey);
  assert.equal((await binding.session.prompt([{type: 'text', text: '在这个表单按回车'}], 'queue', undefined, submission.requestId)).ok, true);
  const question = await card; assert.ok(question.submissionPreview);
  assert.equal(preparations, 1); assert.equal(effects, 0); assert.ok(prepared);
  if (!owned) refresh = native.pauseNextCatalog();
  await http.answerActionApproval(question, 'allowed-once');
  if (owned) await ackEntered.promise; else await refresh!.entered;
  // Use the public controller admission here: its text-only prompt can be admitted
  // while Native refresh is held. A browser HTTP submit first freezes selection
  // through that same refresh; full Client+Native-card guide wiring is tested separately.
  const guideRID = randomUUID() as SessionRequestId;
  await activeHost.sessionController.prompt({sessionId: state.sessionId, requestId: guideRID, mode: 'steer', content: [{type: 'text', text: '11加6呢'}]}, AbortSignal.timeout(5000));
  if (owned) {
    assert.equal(model.calls.length, 2, 'the owned command must settle before the guided sampler starts');
    await nextTask(); assert.equal(ackCount, 0); assert.equal(discards, 0); assert.equal(effects, 1);
    ackRelease.resolve();
  } else {
    assert.equal(effects, 0); refresh!.resume();
  }
  await waitFor(binding.eventSource, () => log().some(event => event.type === 'turn/end'), 'guided challenge task closes');
  await waitFor(binding.session, value => !value.running);
  const events = log(), results = events.filter(event => event.type === 'tool/result' && event.data.message.toolCallId === 'challenge-enter');
  t.diagnostic(JSON.stringify({owned, preparations, effects, discards, clearedByEnd, ackCount, actionQueries: native.requests.filter(packet => packet.method === 'context/action').map(packet => packet.payload.query.operation)}));
  assert.equal(preparations, 1); assert.equal(results.length, 1); assert.equal(results[0]!.type === 'tool/result' && results[0].data.message.isError, !owned);
  assert.equal(effects, owned ? 1 : 0); assert.equal(ackCount, owned ? 1 : 0);
  assert.equal(discards, owned ? 0 : 1, owned ? 'a channel-owned command cannot be blindly discarded' : 'a precisely rejected preflight must discard its unused exact challenge');
  assert.equal(clearedByEnd, 0, 'normal request-end is not a substitute for discarding a known unused challenge');
  assert.ok(events.some(event => event.type === 'assistant/message' && event.data.message.content.some(block => block.type === 'text' && block.text === '17')));
  assert.deepEqual(events.filter(event => event.type === 'turn/end').map(event => event.data.reason.kind), ['completed']);
  assert.equal(model.calls.length, 3);
});
