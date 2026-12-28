import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ToolCallId, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm';
import type { SessionId } from '@deepseek-ai/dsh-session/types';
import { BROWSER_TURN_SECTION } from '../src/browser/turn-context.ts';
import { BROWSER_MODEL_CONTEXT_SCHEMA } from '../src/browser/model-context.ts';
import type { SessionRequestId } from '@deepseek-ai/dsh-api-session-controller/types';
import { startAssistantHost } from '../src/host/host.ts';
import { createNativeFixture } from './support/native.ts';
import { createTestClient } from './support/client.ts';
import { FixtureModel, inProcessCarrier, publishedClientModules, waitFor } from './support/runtime.ts';

// Framed synthetic Native facts and a controlled adapter only: no browser,
// Native process, external model request, or SDK replacement is started here.
const ref = '12345678-1234-1234-1234-123456789abc';

async function pendingNavigation(t: TestContext, { shareOther = false, linked = false } = {}) {
  let navigate = () => {};
  const releases: (() => void)[] = [];
  const native = createNativeFixture({ preauthorizedActions: true, linkedReadSupported: linked,
    pageReply: () => { throw new Error('not a page-range test'); },
    actionReply: (method, payload) => {
      if (method === 'context/action-begin') return { accepted: true };
      if (method === 'context/action-end') return { inputStopped: true };
      assert.equal(method, 'context/action');
      const identity = { sourceId: 'A', documentId: payload.document.documentId, url: payload.document.url };
      if (payload.query.operation === 'observe') return { ...identity, status: 'observed', ref,
        nodes: [{ node_id: 7 }], truncated: false, inputStopped: true, view: { active: true, rootScroller: null } };
      assert.equal(payload.query.operation, 'click');
      navigate();
      return { ...identity, status: 'document-changed', changeKind: 'new-document', ref: null, nodes: [], truncated: false, inputStopped: true, view: null };
    } });
  t.after(async () => { for (const release of releases) release(); await native.close(); });
  native.addTab({ tabId: 'A', text: 'ORIGINAL-A' });
  if (shareOther) native.addTab({ tabId: 'B', text: 'ORIGINAL-B' });
  native.browser.configureSessions({ createSession: async () => 'navigation-negative-session', verifySession: async () => {} });
  const surface = await native.open();
  let state = await native.browser.state(surface.id);
  const sessionId = state.sessionId as SessionId;
  if (shareOther) state = await native.browser.share(surface.id, sessionId, 'B', true, state.selectionKey!);
  const stop = new AbortController();
  const request = { sessionId, requestId: 'navigation-negative-request' as SessionRequestId, signal: stop.signal };
  const selected = { tabId: 'remote-page', documentId: 'document-remote-page', windowId: 'remote-window', url: 'https://example.test/remote-page' };
  if (linked) {
    native.addTab({ ...selected, bindingSessionId: 'own-remote-chat', sharedSessionIds: [sessionId], text: 'REMOTE-CONTENTS' });
    const remote = await native.open('remote-surface', selected.windowId);
    await native.browser.state(remote.id);
  }
  const linkedChoices = linked ? await native.browser.linkedReadChoices(surface.id, sessionId, state.selectionKey!, stop.signal) : [];
  await native.browser.bindPrompt(surface.id, sessionId, request.requestId, state.selectionKey!, false,
    linked ? { id: 'navigation-view', signal: stop.signal } : undefined, linkedChoices.map(({ title: _title, ...choice }) => choice));
  const initial = await native.browser.prepare(request);
  assert.equal(initial.sources.length, shareOther ? 2 : 1);
  assert.equal(initial.linkedSources?.[0]?.id, linked ? selected.tabId : undefined);
  await native.browser.authorizeActions(request, async () => { throw new Error('fixture permission was already granted'); });
  navigate = () => native.navigate('A', { documentId: 'document-next', url: 'https://example.test/next', text: 'NEW-A' });
  const action = { ...request, sourceId: 'A', documentId: 'document-A' };
  await native.browser.action({ ...action, query: { operation: 'observe' } });
  assert.equal((await native.browser.action({ ...action, query: { operation: 'click', ref, nodeId: 7 } })).status, 'document-changed');
  assert.equal(native.browser.actionNavigationPending(sessionId, request.requestId), true);
  const pauseRefresh = () => { const gate = native.pauseNextRead('A'); releases.push(gate.resume); return gate; };
  const assertNotRevived = async () => {
    assert.equal(native.browser.actionExecutionEnded(sessionId, request.requestId), true);
    assert.equal(native.browser.actionToolsAvailable(sessionId, request.requestId), false);
    const freshSignal = new AbortController().signal;
    await assert.rejects(native.browser.refreshActionContext({ ...request, signal: freshSignal }));
    await assert.rejects(native.browser.action({ ...action, signal: freshSignal, documentId: 'document-next', query: { operation: 'observe' } }));
    assert.deepEqual(native.requests.filter(p => p.method === 'context/action').map(p => p.payload.query.operation), ['observe', 'click']);
    assert.equal(native.requests.filter(p => p.method === 'context/action-begin').length, 1,
      'a late capture must not reopen the logical execution');
  };
  return { native, surface, request, selected, stop, pauseRefresh, assertNotRevived };
}

for (const cancellation of ['turn signal', 'surface lifetime'] as const) {
  test(`navigation refresh rejects ${cancellation} cancellation before a delayed capture returns`, { timeout: 15000 }, async t => {
    const f = await pendingNavigation(t), gate = f.pauseRefresh();
    const refreshing = f.native.browser.refreshActionContext(f.request);
    const outcome = refreshing.then(() => 'resolved' as const, () => 'rejected' as const);
    await gate.entered;
    if (cancellation === 'turn signal') f.stop.abort(new Error('controlled turn cancellation'));
    else f.native.closeSurface(f.surface.id);
    const beforeLateReply = await Promise.race([outcome, delay(1000, 'still-waiting' as const)]);
    gate.resume();
    assert.equal(await outcome, 'rejected');
    assert.equal(beforeLateReply, 'rejected', 'cancellation must settle before the held Native reply, not merely reject after it');
    await f.assertNotRevived();
  });
}

test('permission revoked during navigation capture cannot be restored by its late reply', { timeout: 15000 }, async t => {
  const f = await pendingNavigation(t), gate = f.pauseRefresh();
  const refreshing = f.native.browser.refreshActionContext(f.request);
  const rejected = assert.rejects(refreshing);
  await gate.entered;
  assert.equal((await f.native.browser.actionPermission(f.surface.id, f.request.sessionId, 'revoke')).allowed, false);
  gate.resume();
  await rejected;
  await f.assertNotRevived();
});

test('a different shared document changing during navigation capture retires the original request', { timeout: 15000 }, async t => {
  const f = await pendingNavigation(t, { shareOther: true }), gate = f.pauseRefresh();
  const refreshing = f.native.browser.refreshActionContext(f.request);
  const rejected = assert.rejects(refreshing);
  await gate.entered;
  f.native.navigate('B', { documentId: 'document-other-next', text: 'CHANGED-OTHER-DOCUMENT' });
  gate.resume();
  await rejected;
  await f.assertNotRevived();
});

test('a local navigation refresh cannot prefetch or restore a retired remote read scope', { timeout: 15000 }, async t => {
  const f = await pendingNavigation(t, { linked: true }), gate = f.pauseRefresh();
  const refreshing = f.native.browser.refreshActionContext(f.request);
  await gate.entered;
  f.native.browser.retireLinkedRead(f.request.sessionId, f.request.requestId);
  gate.resume();
  const result = await refreshing;
  assert.deepEqual(result?.sources.map(source => source.text), ['NEW-A']);
  assert.equal(result?.linkedSources, undefined);
  assert.equal(f.native.browser.actionToolsAvailable(f.request.sessionId, f.request.requestId), true);
  await assert.rejects(f.native.browser.read({ ...f.request, sourceId: f.selected.tabId, documentId: f.selected.documentId,
    query: { kind: 'read', offset: 0 } }), /not-shared/);
  assert.ok(!f.native.requests.some(row => row.method === 'context/read-linked'));
});

test('another old-document action in the same batch cannot use the navigation handoff', async t => {
  const f = await pendingNavigation(t);
  await assert.rejects(f.native.browser.action({ ...f.request, sourceId: 'A', documentId: 'document-A',
    query: { operation: 'click', ref, nodeId: 7 } }), /stale-document/);
  await f.assertNotRevived();
});

const steeringText = '停止刚才的网页任务，只解释书签是什么。';
class SteeringModel extends FixtureModel {
  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.calls.push(options);
    const generation = this.calls.length;
    if (generation <= 2) {
      const name = generation === 1 ? 'browser_observe' : 'browser_action';
      assert.ok(options.tools?.some(tool => tool.name === name));
      yield { type: 'block-start', index: 0, blockType: 'tool-call' };
      yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: ToolCallId(`negative-navigation-${generation}`), name,
        arguments: JSON.stringify(generation === 1 ? { source_id: 'A' } : { source_id: 'A', operation: 'click', ref, node_id: 7 }) } };
      yield { type: 'finish', reason: { kind: 'tool-calls' } };
      return;
    }
    if (generation === 3) {
      // rc.1 freezes supported schemas before pre-step learns that the old
      // executor failed to stop. Exercise the actual permission guard anyway.
      assert.ok(options.tools?.some(tool => tool.name === 'browser_action'));
      yield { type: 'block-start', index: 0, blockType: 'tool-call' };
      yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: ToolCallId('rejected-after-failed-stop'),
        name: 'browser_action', arguments: JSON.stringify({ source_id: 'A', operation: 'click', ref, node_id: 7 }) } };
      yield { type: 'finish', reason: { kind: 'tool-calls' } };
      return;
    }
    assert.equal(generation, 4, 'one controlled invalid proposal reaches a normal answer, without retrying the old executor');
    const rejected = options.messages.findLast(message => message.role === 'tool');
    assert.ok(rejected?.isError);
    assert.match(JSON.stringify(rejected.content), /当前请求没有可用的网页操作权限/);
    const user = options.messages.findLast(message => message.source?.kind === 'user');
    assert.equal(user?.content.filter(b => b.type === 'text').map(b => b.text).join('\n'), steeringText);
    yield { type: 'block-start', index: 0, blockType: 'text' };
    yield { type: 'block-end', index: 0, block: { type: 'text', text: 'CONTROLLED ORDINARY STEERING ANSWER' } };
    yield { type: 'finish', reason: { kind: 'stop' } };
  }
}

test('a new steer remains once in the same turn with no CU after ending the prior executor fails', { timeout: 30000 }, async t => {
  const base = fileURLToPath(new URL('../.artifacts/action-navigation-negative-host/', import.meta.url));
  await mkdir(base, { recursive: true });
  const root = await mkdtemp(join(base, 'fixture-')), model = new SteeringModel();
  const changed = Promise.withResolvers<void>(), releaseClick = Promise.withResolvers<void>();
  let navigate = () => {}, mutations = 0, failedEnds = 0;
  const native = createNativeFixture({ preauthorizedActions: true,
    pageReply: () => { throw new Error('not a page-range test'); },
    actionReply: async (method, payload) => {
      if (method === 'context/action-begin') return { accepted: true };
      if (method === 'context/action-end') { failedEnds++; throw new Error('controlled End ACK failure'); }
      const identity = { sourceId: 'A', documentId: payload.document.documentId, url: payload.document.url };
      if (payload.query.operation === 'observe') return { ...identity, status: 'observed', ref, nodes: [{ node_id: 7 }],
        truncated: false, inputStopped: true, view: { active: true, rootScroller: null } };
      assert.equal(payload.query.operation, 'click'); assert.equal(++mutations, 1);
      navigate(); changed.resolve(); await releaseClick.promise;
      return { ...identity, status: 'document-changed', changeKind: 'new-document', ref: null, nodes: [], truncated: false, inputStopped: true, view: null };
    } });
  native.addTab({ tabId: 'A', text: 'ORIGINAL-A' });
  navigate = () => native.navigate('A', { documentId: 'document-next', url: 'https://example.test/next', text: 'NEW-A' });
  const host = await startAssistantHost({ dataRoot: root, browserContext: native.browser, contextualTitles: false, skills: false,
    model: { provider: 'fixture-only', model: 'fixture' },
    prepare(ctx) { ctx.inject(['llm'], child => { child.llm.registerAdapter(['fixture-only'], model); }); } });
  const carrier = inProcessCarrier(host), client = await createTestClient(carrier.transport, publishedClientModules());
  await waitFor(client.connection.generation, value => value !== undefined);
  native.browser.configureSessions({ createSession: () => client.sessions.create(), verifySession: async () => {} });
  const surface = await native.open(), state = await native.browser.state(surface.id), sid = state.sessionId!;
  const retained = client.sessions.retain(sid as Parameters<typeof client.sessions.retain>[0], { source: 'assistantView' });
  const binding = await retained.ready;
  t.after(async () => {
    releaseClick.resolve(); retained.release();
    await client.dispose(); await carrier.dispose(); await host.fiber.dispose(); await native.close();
    assert.equal(dirname(resolve(root)), resolve(base)); await rm(root, { recursive: true, force: true });
  });
  const events = () => binding.eventSource.getSnapshot().entries.map(row => row.event);
  const initial = binding.session.beginSubmission({ mode: 'queue', text: '打开下一页。', attachments: [] });
  await native.browser.bindPrompt(surface.id, sid, initial.requestId, state.selectionKey!);
  assert.equal((await binding.session.prompt([{ type: 'text', text: '打开下一页。' }], 'queue', undefined, initial.requestId)).ok, true);
  await changed.promise;
  // Bind the real steer to the new document while the prior click result is
  // still in flight, so this test isolates claimed-message preservation.
  const live = await native.browser.state(surface.id);
  const steering = binding.session.beginSubmission({ mode: 'steer', text: steeringText, attachments: [] });
  await native.browser.bindPrompt(surface.id, sid, steering.requestId, live.selectionKey!);
  assert.equal((await binding.session.prompt([{ type: 'text', text: steeringText }], 'steer', undefined, steering.requestId)).ok, true);
  releaseClick.resolve();
  await waitFor(binding.eventSource, () => events().some(e => e.type === 'turn/end' && e.data.reason.kind === 'completed'));
  await waitFor(binding.session, value => !value.running);
  assert.equal(events().filter(e => e.type === 'turn/end').length, 1);
  assert.equal(events().find(e => e.type === 'turn/end')?.data.turn, 1);
  const submitted = events().filter(e => e.type === 'user/message' && e.data.source.kind === 'user'
    && 'rpcId' in e.data.source && e.data.source.rpcId === steering.requestId);
  assert.equal(submitted.length, 1, 'the already-claimed steer must be admitted exactly once');
  assert.equal(native.browser.actionExecutionEnded(sid, initial.requestId), true);
  const ends = native.requests.filter(p => p.method === 'context/action-end');
  assert.equal(ends.length, 1); assert.equal(ends[0]!.payload.requestId, initial.requestId);
  const context = model.calls[2]!.messages.filter(message => String(message.source?.kind) === 'runtime-context').at(-1)!;
  const source = context.source as { sections?: readonly { name: string; text: string }[] };
  const section = source.sections?.find(section => section.name === BROWSER_TURN_SECTION); assert.ok(section);
  const fact = JSON.parse(section.text); assert.equal(fact.requestId, steering.requestId);
  assert.equal(fact.schema, BROWSER_MODEL_CONTEXT_SCHEMA);
  assert.equal(Object.hasOwn(fact, 'status'), false); assert.equal(Object.hasOwn(fact, 'capabilities'), false);
  assert.equal(fact.sourceScope.status, 'unavailable'); assert.deepEqual(fact.sources, []);
  assert.equal(fact.sourceScope.capabilities.pageActions, false);
  const rejectedCall = events().find(event => event.type === 'tool/call' && event.data.callId === 'rejected-after-failed-stop');
  assert.ok(rejectedCall?.type === 'tool/call');
  const header = events().findLast(event => event.type === 'request/header' && event.seq < rejectedCall.seq);
  assert.ok(header?.type === 'request/header' && header.data.header.tools?.some(tool => tool.name === 'browser_action'),
    'the deliberate proposal must use the real frozen header, not fail as UNKNOWN_TOOL');
  const rejectedResult = events().find(event => event.type === 'tool/result' && event.data.message.toolCallId === rejectedCall.data.callId);
  assert.ok(rejectedResult?.type === 'tool/result' && rejectedResult.data.message.isError);
  assert.match(JSON.stringify(rejectedResult.data.message.content), /当前请求没有可用的网页操作权限/);
  assert.ok(!['UNKNOWN_TOOL', 'observation-required'].includes(rejectedResult.data.error?.code ?? ''));
  assert.ok(!events().some(event => event.type === 'approval/asked' && event.data.callId === rejectedCall.data.callId));
  assert.equal(native.requests.filter(packet => packet.method === 'context/action-begin').length, 1, 'no new executor or grant after the failed stop');
  assert.ok(events().some(e => e.type === 'assistant/message' && e.data.message.content.some(b => b.type === 'text' && b.text === 'CONTROLLED ORDINARY STEERING ANSWER')));
  assert.equal(model.calls.length, 4); assert.equal(mutations, 1); assert.equal(failedEnds, 1);
  assert.deepEqual(native.requests.filter(p => p.method === 'context/action').map(p => p.payload.query.operation), ['observe', 'click']);
});
