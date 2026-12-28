import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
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

const ref = '12345678-1234-1234-1234-123456789abc';
type NativeFixture = ReturnType<typeof createNativeFixture>;
type ActionReply = NonNullable<NonNullable<Parameters<typeof createNativeFixture>[0]>['actionReply']>;
const reply: ActionReply = (method, payload) => method === 'context/action-begin' ? {accepted: true}
  : method === 'context/action-end' ? {inputStopped: true}
  : {sourceId: 'A', documentId: payload.document.documentId, url: payload.document.url,
    status: payload.query.operation === 'observe' ? 'observed' : 'applied',
    ref: payload.query.operation === 'observe' ? ref : null,
    nodes: payload.query.operation === 'observe' ? [{node_id: 7, label: 'Name', in_viewport: true}] : [],
    truncated: false, inputStopped: true, view: payload.query.operation === 'observe' ? {active: true, rootScroller: null} : null};
const effects = (fixture: NativeFixture) => fixture.requests.filter(packet => packet.method === 'context/action' && packet.payload.query.operation === 'fill');

/** Public NativeClient APIs over actual framed bytes; synthetic Native facts, no real browser. */
async function bound(t: TestContext, actionReply: ActionReply = reply) {
  const native = createNativeFixture({preauthorizedActions: true, actionReply});
  t.after(() => native.close()); native.addTab({tabId: 'A'});
  native.browser.configureSessions({createSession: async () => 'session-guide-native', verifySession: async () => {}});
  const surface = await native.open(), turn = new AbortController(), state = await native.browser.state(surface.id, turn.signal);
  const sid = state.sessionId as SessionId, requestId = 'guide-native-request' as SessionRequestId;
  await native.browser.bindPrompt(surface.id, sid, requestId, state.selectionKey!);
  await native.browser.prepare({sessionId: sid, requestId, signal: turn.signal});
  const request = {sessionId: sid, requestId, sourceId: 'A', documentId: 'document-A', signal: turn.signal};
  await native.browser.authorizeActions(request, async () => {throw new Error('Preexisting session grant must not ask again');});
  assert.equal((await native.browser.action({...request, query: {operation: 'observe'}})).status, 'observed');
  return {native, surface, sid, request, turn};
}

test('an admitted guide cancels the actual Native approval card; a late allow cannot dispatch its old action', {timeout: 25_000}, async t => {
  const root = await mkdtemp(join(tmpdir(), 'aegis-guide-native-'));
  const native = createNativeFixture({actionReply: reply}); native.addTab({tabId: 'A'});
  let host: Awaited<ReturnType<typeof startAssistantHost>> | undefined;
  let bridge: ReturnType<typeof createAssistantHttpBridge> | undefined;
  let http: Awaited<ReturnType<typeof createAssistantHttpTransport>> | undefined;
  let client: Awaited<ReturnType<typeof createTestClient>> | undefined;
  let reference: ReturnType<Awaited<ReturnType<typeof createTestClient>>['sessions']['retain']> | undefined;
  t.after(async () => {reference?.release(); try {await client?.dispose();} finally {try {await http?.dispose();} finally {try {await bridge?.dispose();} finally {try {await host?.fiber.dispose();} finally {
    await native.close(); assert.equal(dirname(resolve(root)), resolve(tmpdir())); assert.match(basename(root), /^aegis-guide-native-/); await rm(root, {recursive: true, force: true});
  }}}}});
  const model = new class extends FixtureModel {
    override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
      this.calls.push(options);
      if (this.calls.length === 1) {
        assert.ok(options.tools?.some(tool => tool.name === 'browser_observe'));
        yield {type: 'block-start', index: 0, blockType: 'tool-call'};
        yield {type: 'block-end', index: 0, block: {type: 'tool-call', id: ToolCallId('held-native-observe'), name: 'browser_observe', arguments: '{"source_id":"A"}'}};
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
  const surface = await native.open(); bridge = createAssistantHttpBridge(host, {browser: native.browser});
  const activeBridge = bridge;
  http = await createAssistantHttpTransport({token: surface.token, baseURL: 'http://127.0.0.1', fetch: async (input, init) => activeBridge.handle(new Request(input, init), surface.id)});
  const state = await http.browserState() as {sessionId: SessionId; selectionKey: string};
  client = await createTestClient(http.transport, publishedClientModules()); await waitFor(client.connection.generation, value => value !== undefined);
  await client.sessions.refresh(); reference = client.sessions.retain(state.sessionId, {source: 'assistantView'}); const binding = await reference.ready;
  const events = () => activeHost.agents.get(state.sessionId)!.session.snapshotEvents();
  const send = async (text: string, mode: 'queue' | 'steer') => {
    const submission = binding.session.beginSubmission({mode, text, attachments: []}); http!.rememberSubmissionSelection(submission.requestId, state.selectionKey);
    const result = await binding.session.prompt([{type: 'text', text}], mode, undefined, submission.requestId); assert.equal(result.ok, true); return submission.requestId;
  };
  const firstCard = waitForActionApproval(http, 0, AbortSignal.timeout(5000));
  const firstRID = await send('查看当前表单', 'queue'), question = await firstCard;
  const shown = await http.watchActionApprovals(0, AbortSignal.timeout(5000));
  assert.equal(shown.pending?.id, question.id, 'cancellation must observe the exact real card, not its initial empty seed');
  assert.equal(question.requestId, firstRID); assert.equal(native.requests.filter(packet => packet.method === 'context/action').length, 0);
  const canceledCard = http.watchActionApprovals(shown.version, AbortSignal.timeout(5000));
  const guideRID = await send('11加6呢', 'steer'); assert.notEqual(guideRID, firstRID);
  assert.equal((await canceledCard).pending, null, 'the real Native approval card must close without any user answer');
  await assert.rejects(http.answerActionApproval(question, 'allowed-once', 'session'), 'late allow of the canceled old card must be rejected');
  await waitFor(binding.eventSource, () => events().some(event => event.type === 'turn/end'), 'guide proceeds without releasing old approval');
  await waitFor(binding.session, state => !state.running);
  const log = events();
  assert.equal(native.requests.filter(packet => packet.method === 'context/action').length, 0);
  assert.equal(native.requests.filter(packet => packet.method === 'context/action-permission' && packet.payload.operation === 'grant').length, 0);
  const asked = log.find(event => event.type === 'approval/asked'); assert.ok(asked?.type === 'approval/asked');
  assert.ok(log.some(event => event.type === 'approval/decided' && event.data.id === asked.data.id && event.data.outcome === 'cancelled'));
  const oldResults = log.filter(event => event.type === 'tool/result' && event.data.message.toolCallId === 'held-native-observe');
  assert.equal(oldResults.length, 1, 'old tool call is settled exactly once');
  assert.equal(oldResults[0]!.type === 'tool/result' && oldResults[0].data.message.isError, true, 'a canceled preparation cannot invent an observation');
  assert.deepEqual(log.filter(event => event.type === 'step/start').map(event => [event.data.turn, event.data.step]), [[1, 1], [1, 2]]);
  assert.ok(log.some(event => event.type === 'assistant/message' && event.data.message.content.some(block => block.type === 'text' && block.text === '17')));
  assert.deepEqual(log.filter(event => event.type === 'turn/end').map(event => event.data.reason.kind), ['completed']);
  const rids = log.flatMap(event => event.type === 'user/message' && event.data.source.kind === 'user' && 'rpcId' in event.data.source ? [event.data.source.rpcId] : []);
  assert.deepEqual(rids, [firstRID, guideRID]); assert.equal(model.calls.length, 2);
});

test('preparation abort during held Native refresh sends no new effect and does not retire the session grant', {timeout: 10_000}, async t => {
  const h = await bound(t), preparation = new AbortController(), gate = h.native.pauseNextCatalog();
  const before = h.native.requests.filter(packet => packet.method === 'context/action-end').length;
  const operation = h.native.browser.action({...h.request, query: {operation: 'fill', ref, nodeId: 7, text: 'only-once'}}, {preparationSignal: preparation.signal});
  const rejected = assert.rejects(operation, error => error === preparation.signal.reason);
  try {await gate.entered; preparation.abort(new DOMException('fixture guide superseded preparation', 'AbortError'));}
  finally {gate.resume();}
  await rejected;
  assert.equal(h.turn.signal.aborted, false); assert.equal(effects(h.native).length, 0);
  assert.equal(h.native.requests.filter(packet => packet.method === 'context/action-end').length, before, 'a rejected preflight cannot end a healthy old runner');
  assert.deepEqual(await h.native.browser.actionPermission(h.surface.id, h.sid, 'state'), {allowed: true, revision: 1, scope: 'session'});
  assert.equal(h.native.browser.actionsAvailable(h.request), true);
});

test('once the Native channel owns an effect, guide preparation cancellation preserves its real ACK exactly once', {timeout: 10_000}, async t => {
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>(); let acknowledgements = 0;
  t.after(() => release.resolve());
  const h = await bound(t, async (method, payload) => {
    if (method === 'context/action' && payload.query.operation === 'fill') {
      assert.equal(Object.hasOwn(payload, 'preparationSignal'), false, 'trusted preparation control never becomes Native wire data');
      assert.doesNotMatch(JSON.stringify(payload), /preparationSignal/, 'no nested request field may carry preparation control either');
      entered.resolve(); await release.promise; acknowledgements++; return reply(method, payload);
    }
    return reply(method, payload);
  });
  const preparation = new AbortController(); let settled = false;
  const operation = h.native.browser.action({...h.request, query: {operation: 'fill', ref, nodeId: 7, text: 'only-once'}}, {preparationSignal: preparation.signal})
    .then(value => {settled = true; return {ok: true as const, value};}, error => {settled = true; return {ok: false as const, error};});
  await entered.promise; preparation.abort(new DOMException('fixture guide after channel ownership', 'AbortError')); await nextTask();
  assert.equal(h.turn.signal.aborted, false); assert.equal(settled, false, 'a pending real ACK cannot be abandoned because preparation was superseded');
  assert.equal(effects(h.native).length, 1); assert.equal(h.native.requests.filter(packet => packet.method === 'context/action-end').length, 0);
  release.resolve(); const outcome = await operation; assert.equal(outcome.ok, true);
  assert.equal(outcome.value.status, 'applied'); assert.equal(outcome.value.inputStopped, true); assert.equal(acknowledgements, 1); assert.equal(effects(h.native).length, 1);
  await h.native.browser.endActions(h.sid, h.request.requestId);
  assert.equal(h.native.requests.filter(packet => packet.method === 'context/action-end').length, 1);
  assert.deepEqual(await h.native.browser.actionPermission(h.surface.id, h.sid, 'state'), {allowed: true, revision: 1, scope: 'session'});
});
