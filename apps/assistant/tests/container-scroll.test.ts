import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {mkdir, mkdtemp, rm} from 'node:fs/promises';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {ToolCallId, type GenerateOptions, type StreamChunk} from '@deepseek-ai/dsh-llm';
import type {SessionId} from '@deepseek-ai/dsh-session/types';
import type {SessionRequestId} from '@deepseek-ai/dsh-api-session-controller/types';
import {startAssistantHost} from '../src/host/host.ts';
import {createNativeFixture} from './support/native.ts';
import {createTestClient} from './support/client.ts';
import {FixtureModel, inProcessCarrier, publishedClientModules, waitFor} from './support/runtime.ts';

// Contract tests use real framed Native bytes and the official Host/Client.
// The producer facts below are controlled; they do not claim a browser scrolled.
const CONTAINER_VERSION = 31;
const ref = (n: number) => `12345678-1234-1234-1234-${String(n).padStart(12, '0')}`;
const rootScroller = {x: 0, y: 0, width: 800, height: 600, scrollWidth: 800, scrollHeight: 2400};
const scrollContainer = {x: 0, y: 0, width: 400, height: 240, scrollWidth: 400, scrollHeight: 2200,
  userScrollableX: false, userScrollableY: true};
const containerNode = (value: unknown = scrollContainer) => ({node_id: 7, kind: 2, in_viewport: true,
  is_disabled: false, scroll_container: value});
type Payload = Record<string, any>;

async function nodeFixture(t: TestContext, version = CONTAINER_VERSION,
  nodes: () => Record<string, unknown>[] = () => [containerNode(), {node_id: 8, kind: 2, in_viewport: true}]) {
  let observation = 0, validRef: string | undefined;
  const native = createNativeFixture({actionsVersion: version, preauthorizedActions: true,
    pageReply: () => {throw new Error('No page-reading query in the container contract');},
    actionReply(method, payload) {
      if (method === 'context/action-begin') return {accepted: true};
      if (method === 'context/action-end') return {inputStopped: true};
      assert.equal(method, 'context/action');
      const q = payload.query;
      const identity = {sourceId: 'A', documentId: payload.document.documentId, url: payload.document.url};
      const receipt = {...identity, status: 'applied', ref: null, nodes: [], truncated: false,
        inputStopped: true, view: null};
      if (q.operation === 'observe') {
        validRef = ref(++observation);
        return {...receipt, status: 'observed', ref: validRef, nodes: nodes(),
          view: {active: true, rootScroller}};
      }
      if (q.ref !== validRef) throw new Error('observation-required');
      if (q.operation === 'scroll') {
        // Synthetic Native, not a Host authority map: this producer alone
        // decides whether the latest observed node is an eligible container.
        if (q.nodeId !== undefined && q.nodeId !== 7) throw new Error('invalid-target');
        validRef = undefined;
        return receipt;
      }
      if (q.operation === 'fill') {
        validRef = undefined;
        return {...receipt, status: 'not-applied', failureCode: 'kTypeTargetChangedBeforeMouseDown'};
      }
      throw new Error('Unexpected container-contract operation');
    }});
  t.after(() => native.close());
  native.addTab({tabId: 'A'});
  native.browser.configureSessions({createSession: async () => 'session-container', verifySession: async () => {}});
  const surface = await native.open(), signal = AbortSignal.timeout(15_000);
  const state = await native.browser.state(surface.id, signal), sessionId = state.sessionId as SessionId;
  const requestId = 'container-contract' as SessionRequestId;
  await native.browser.bindPrompt(surface.id, sessionId, requestId, state.selectionKey!);
  await native.browser.prepare({sessionId, requestId, signal});
  if (native.browser.actionsAvailable({sessionId, requestId, signal}))
    await native.browser.authorizeActions({sessionId, requestId, signal}, async () => {throw new Error('Fixture permission was already granted');});
  const request = {sessionId, requestId, sourceId: 'A', documentId: 'document-A', signal};
  return {native, request,
    actions: () => native.requests.filter(row => row.method === 'context/action'),
    available: () => native.browser.actionToolsAvailable(sessionId, requestId),
    observe: () => native.browser.action({...request, query: {operation: 'observe'}})};
}

test('v31 inherits v30 guarded-fill and root-scroll capabilities while preserving the six-field root view', async t => {
  const f = await nodeFixture(t);
  assert.equal(f.available(), true, 'v31 must retain the preceding action capabilities');
  const observed = await f.observe();
  assert.deepEqual(observed.view?.rootScroller, rootScroller);
  assert.deepEqual(observed.nodes[0]?.scroll_container, scrollContainer);
  const refused = await f.native.browser.action({...f.request,
    query: {operation: 'fill', ref: observed.ref!, nodeId: 7, text: '广州美食'}});
  assert.equal(refused.status, 'not-applied');
  assert.equal(refused.failureCode, 'kTypeTargetChangedBeforeMouseDown');
  assert.equal(refused.inputStopped, true);
  assert.equal(f.native.browser.actionExecutionEnded(f.request.sessionId, f.request.requestId), false);
  const fresh = await f.observe();
  const moved = await f.native.browser.action({...f.request,
    query: {operation: 'scroll', ref: fresh.ref!, direction: 'down', amount: 300}});
  assert.equal(moved.status, 'applied');
  const scroll = f.actions().find(row => row.payload.query.operation === 'scroll');
  assert.ok(scroll); assert.equal(Object.hasOwn(scroll.payload.query, 'nodeId'), false);
});

test('v30 retains root scrolling but rejects an explicit container target before any Native action dispatch', async t => {
  const f = await nodeFixture(t, 30, () => [{node_id: 7, kind: 2, in_viewport: true}]);
  assert.equal(f.available(), true);
  const observed = await f.observe();
  await assert.rejects(f.native.browser.action({...f.request,
    query: {operation: 'scroll', ref: observed.ref!, nodeId: 7, direction: 'down', amount: 300}}));
  assert.deepEqual(f.actions().map(row => row.payload.query.operation), ['observe'],
    'unsupported targeted scroll must not be silently downgraded to root or sent to the old Native');
});

test('v30 may not supply the v31 container observation field', async t => {
  const f = await nodeFixture(t, 30);
  assert.equal(f.available(), true);
  await assert.rejects(f.observe(), /网页操作结果无效/);
});

test('v31 container metadata is an exact eight-field typed range, not arbitrary page properties', async t => {
  const {height: _height, ...missing} = scrollContainer;
  const malformed: readonly [string, unknown][] = [
    ['missing height', missing], ['extra property', {...scrollContainer, suggestedNodeId: 99}],
    ['fractional offset', {...scrollContainer, x: .5}],
    ['unsafe integer', {...scrollContainer, y: Number.MAX_SAFE_INTEGER + 1}],
    ['negative dimension', {...scrollContainer, width: -1}],
    ['truthy axis', {...scrollContainer, userScrollableY: 'true'}],
    ['null', null], ['array', Object.values(scrollContainer)],
  ];
  for (const [label, value] of malformed) {
    const f = await nodeFixture(t, CONTAINER_VERSION, () => [containerNode(value)]);
    assert.equal(f.available(), true, 'metadata checks require negotiated v31, not an unsupported transport');
    await assert.rejects(f.observe(), /网页操作结果无效/, label);
    assert.equal(f.actions().length, 1, label);
  }
});

test('v31 consumes the exact observation ref and never retries an invalid container as the root', async t => {
  const f = await nodeFixture(t);
  assert.equal(f.available(), true);
  const observed = await f.observe();
  await assert.rejects(f.native.browser.action({...f.request,
    query: {operation: 'scroll', ref: observed.ref!, nodeId: 8, direction: 'down', amount: 300}}), /invalid-target/);
  assert.equal(f.native.browser.actionExecutionEnded(f.request.sessionId, f.request.requestId), false);
  assert.deepEqual(f.actions().map(row => row.payload.query.operation), ['observe', 'scroll']);
  assert.equal(f.actions()[1]!.payload.query.nodeId, 8);
  const fresh = await f.observe();
  const query = {operation: 'scroll' as const, ref: fresh.ref!, nodeId: 7, direction: 'down' as const, amount: 300};
  assert.equal((await f.native.browser.action({...f.request, query})).status, 'applied');
  await assert.rejects(f.native.browser.action({...f.request, query}), /observation-required/);
  assert.equal(f.native.browser.actionExecutionEnded(f.request.sessionId, f.request.requestId), false);
  const last = await f.observe(); assert.notEqual(last.ref, fresh.ref);
  assert.deepEqual(f.actions().filter(row => row.payload.query.operation === 'scroll').map(row => row.payload.query.nodeId), [8, 7, 7]);
});

type Decision = (options: GenerateOptions) => {name: string; args: Record<string, unknown>};
const lastResult = (options: GenerateOptions): Record<string, any> => {
  const message = options.messages.findLast(row => row.role === 'tool');
  assert.ok(message, 'the next official generation must receive the actual previous result');
  return JSON.parse(message.content.filter(block => block.type === 'text').map(block => block.text).join('\n'));
};
class ContainerModel extends FixtureModel {
  decisions: Decision[] = [];
  pauseAtGeneration?: number;
  readonly pauseEntered = Promise.withResolvers<void>();
  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.calls.push(options);
    if (this.calls.length === this.pauseAtGeneration) {
      this.pauseEntered.resolve();
      await delay(60_000, undefined, {signal: options.signal});
      throw new Error('The controlled generation was not cancelled');
    }
    const action = this.decisions.shift()?.(options);
    if (action) {
      assert.ok(options.tools?.some(tool => tool.name === action.name), 'container tools must be offered by the actual Host');
      yield {type: 'block-start', index: 0, blockType: 'tool-call'};
      yield {type: 'block-end', index: 0, block: {type: 'tool-call', id: ToolCallId(`container-${this.calls.length}`),
        name: action.name, arguments: JSON.stringify(action.args)}};
      yield {type: 'finish', reason: {kind: 'tool-calls'}}; return;
    }
    yield {type: 'block-start', index: 0, blockType: 'text'};
    yield {type: 'block-end', index: 0, block: {type: 'text', text: 'CONTROLLED CONTAINER RESULT'}};
    yield {type: 'finish', reason: {kind: 'stop'}};
  }
}

async function hostFixture(t: TestContext, version = CONTAINER_VERSION, preauthorizedActions = true) {
  const base = fileURLToPath(new URL('../.artifacts/container-scroll-host/', import.meta.url));
  await mkdir(base, {recursive: true});
  const root = await mkdtemp(join(base, 'profile-')), model = new ContainerModel();
  let observations = 0, validRef: string | undefined, innerY = 0;
  const native = createNativeFixture({actionsVersion: version, preauthorizedActions,
    pageReply: () => {throw new Error('Not a page-reading test');},
    actionReply(method, payload) {
      if (method === 'context/action-begin') return {accepted: true};
      if (method === 'context/action-end') return {inputStopped: true};
      assert.equal(method, 'context/action');
      const q = payload.query;
      const receipt = {sourceId: 'A', documentId: payload.document.documentId, url: payload.document.url,
        status: 'applied', inputStopped: true, ref: null, nodes: [], truncated: false, view: null};
      if (q.operation === 'observe') {
        validRef = ref(++observations);
        return {...receipt, status: 'observed', ref: validRef,
          nodes: [version === CONTAINER_VERSION ? containerNode({...scrollContainer, y: innerY}) : {node_id: 7, kind: 2, in_viewport: true}],
          view: {active: true, rootScroller: null}};
      }
      assert.equal(q.operation, 'scroll'); assert.equal(q.nodeId, 7, 'Host must forward the selected container without root fallback');
      assert.equal(q.ref, validRef); assert.equal(q.direction, 'down'); assert.equal(q.amount, 300);
      validRef = undefined; innerY += 300;
      return receipt;
    }});
  native.addTab({tabId: 'A', text: 'CONTROLLED CONTAINER FACTS'});
  const host = await startAssistantHost({dataRoot: root, browserContext: native.browser, skills: false,
    contextualTitles: false, model: {provider: 'fixture-only', model: 'fixture'},
    prepare(ctx) {ctx.inject(['llm'], child => {child.llm.registerAdapter(['fixture-only'], model);});}});
  const carrier = inProcessCarrier(host), client = await createTestClient(carrier.transport, publishedClientModules());
  await waitFor(client.connection.generation, value => value !== undefined);
  native.browser.configureSessions({createSession: () => client.sessions.create(), verifySession: async () => {}});
  const surface = await native.open(), state = await native.browser.state(surface.id), sid = state.sessionId!;
  const reference = client.sessions.retain(sid as Parameters<typeof client.sessions.retain>[0], {source: 'assistantView'});
  const binding = await reference.ready;
  t.after(async () => {
    reference.release(); await client.dispose(); await carrier.dispose(); await host.fiber.dispose(); await native.close();
    assert.equal(dirname(resolve(root)), resolve(base)); await rm(root, {recursive: true, force: true});
  });
  const events = () => Array.from(binding.eventSource.getSnapshot().entries, row => row.event);
  const send = async () => {
    const text = '把这个列表往下滚动一屏';
    const submission = binding.session.beginSubmission({mode: 'queue', text, attachments: []});
    await native.browser.bindPrompt(surface.id, sid, submission.requestId, state.selectionKey!);
    assert.equal((await binding.session.prompt([{type: 'text', text}], 'queue', undefined, submission.requestId)).ok, true);
    return submission;
  };
  const ended = async () => {
    await waitFor(binding.eventSource, () => events().some(event => event.type === 'turn/end'));
    await waitFor(binding.session, value => !value.running);
    const event = events().find(row => row.type === 'turn/end');
    assert.ok(event?.type === 'turn/end'); return event;
  };
  return {native, model, binding, send, ended, events, innerY: () => innerY,
    operations: () => native.requests.filter(row => row.method === 'context/action')};
}

const observe: Decision = () => ({name: 'browser_observe', args: {source_id: 'A'}});
const scroll: Decision = options => {
  const observed = lastResult(options), target = observed.nodes?.find((node: Payload) => node.node_id === 7);
  assert.equal(observed.status, 'observed'); assert.equal(target?.scroll_container?.userScrollableY, true);
  return {name: 'browser_action', args: {source_id: 'A', operation: 'scroll', ref: observed.ref,
    node_id: target.node_id, direction: 'down', amount: 300}};
};

test('Host v31 forwards the model-selected container once and waits for an explicit next observation', {timeout: 30_000}, async t => {
  const f = await hostFixture(t);
  f.model.decisions.push(observe, scroll, options => {
    const receipt = lastResult(options);
    assert.equal(receipt.status, 'applied'); assert.equal(receipt.inputStopped, true);
    assert.equal(receipt.documentObservationRequired, true); assert.equal(Object.hasOwn(receipt, 'nextObservation'), false);
    assert.deepEqual(f.operations().map(row => row.payload.query.operation), ['observe', 'scroll']);
    return observe(options);
  });
  const sent = await f.send();
  assert.equal((await f.ended()).data.reason.kind, 'completed');
  assert.equal(f.innerY(), 300);
  assert.deepEqual(f.operations().map(row => row.payload.query.operation), ['observe', 'scroll', 'observe']);
  assert.equal(f.operations()[1]!.payload.query.nodeId, 7);
  for (const packet of f.operations()) assert.equal(packet.payload.requestId, sent.requestId);
  assert.equal(f.native.requests.filter(row => row.method === 'context/action-begin').length, 1);
});

test('Host on v30 rejects a proposed container target without forwarding or silently scrolling the root', {timeout: 30_000}, async t => {
  const f = await hostFixture(t, 30);
  f.model.decisions.push(observe, options => ({name: 'browser_action', args: {source_id: 'A', operation: 'scroll',
    ref: lastResult(options).ref, node_id: 7, direction: 'down', amount: 300}}), options => {
    assert.ok(options.messages.findLast(row => row.role === 'tool')?.isError);
    assert.deepEqual(f.operations().map(row => row.payload.query.operation), ['observe']);
    return {name: 'browser_observe', args: {source_id: 'A'}};
  });
  await f.send();
  assert.equal((await f.ended()).data.reason.kind, 'completed');
  assert.equal(f.innerY(), 0);
  assert.deepEqual(f.operations().map(row => row.payload.query.operation), ['observe', 'observe']);
});

test('Client stop after container scrolling prevents the proposed next observation and any input replay', {timeout: 30_000}, async t => {
  const f = await hostFixture(t);
  f.model.decisions.push(observe, scroll, observe); f.model.pauseAtGeneration = 3;
  await f.send();
  const end = f.ended();
  assert.equal(await Promise.race([f.model.pauseEntered.promise.then(() => true), end.then(() => false)]), true);
  assert.equal((await f.binding.session.cancel()).ok, true);
  assert.deepEqual(JSON.parse(JSON.stringify((await end).data.reason)), {kind: 'aborted', reason: {kind: 'user'}});
  assert.equal(f.innerY(), 300);
  assert.deepEqual(f.operations().map(row => row.payload.query.operation), ['observe', 'scroll']);
});

test('the same Native context cannot mix v31 and v30 container capabilities in either direction', async t => {
  for (const [before, after] of [[31, 30], [30, 31]] as const) {
    const options = {actionsVersion: Number(before), actionReply() {throw new Error('Surface registration must not dispatch input');}};
    const native = createNativeFixture(options); t.after(() => native.close());
    const first = await native.open(`version-first-${before}`);
    options.actionsVersion = after; // Only the controlled producer's next registration changes.
    const rejectedId = `version-conflict-${after}`;
    await assert.rejects(native.open(rejectedId));
    assert.equal(native.browser.hasSurface(first.id), true, 'the existing context remains registered');
    assert.equal(native.browser.hasSurface(rejectedId), false, 'a conflicting surface may not reuse that context');
    assert.equal(native.requests.some(row => row.method.startsWith('context/action')), false);
  }
});

test('linked v31 observation cannot import foreground scroll-container metadata', async t => {
  let approvals = 0;
  const native = createNativeFixture({actionsVersion: CONTAINER_VERSION,
    linkedReadSupported: true, linkedActionSupported: true, preauthorizedActions: true,
    actionReply(method, payload) {
      if (method === 'context/action-linked-prepare')
        return {challenge: ref(40), preview: {title: 'Remote container', origin: 'https://fixture.test'}};
      if (method === 'context/action-linked-begin') return {accepted: true};
      if (method === 'context/action-end') return {inputStopped: true};
      assert.equal(method, 'context/action'); assert.equal(payload.query.operation, 'observe');
      return {status: 'observed', sourceId: 'B', documentId: payload.document.documentId, url: payload.document.url,
        ref: ref(41), nodes: [containerNode()], truncated: false, inputStopped: true,
        view: {active: false, rootScroller: null}};
    }});
  t.after(() => native.close());
  let session = 0;
  native.browser.configureSessions({createSession: async () => `linked-container-${++session}`, verifySession: async () => {}});
  const origin = await native.open('container-linked-origin', 'window-A');
  const state = await native.browser.state(origin.id);
  assert.ok(state.sessionId && state.selectionKey);
  const request = {sessionId: state.sessionId, requestId: 'linked-container-request' as SessionRequestId,
    signal: AbortSignal.timeout(15_000)};
  native.addTab({tabId: 'B', windowId: 'window-B', url: 'https://fixture.test/panel', sharedSessionIds: [request.sessionId]});
  native.addTab({tabId: 'C', windowId: 'window-B', bindingSessionId: request.sessionId, activate: true});
  const remote = await native.open('container-linked-target', 'window-B');
  const targetState = await native.browser.state(remote.id);
  assert.equal(targetState.sessionId, request.sessionId);
  assert.ok(targetState.selectionKey);
  const choices = await native.browser.linkedReadChoices(origin.id, request.sessionId, state.selectionKey, request.signal);
  assert.equal(choices.length, 1);
  const {title: _title, ...target} = choices[0]!;
  await native.browser.bindPrompt(origin.id, request.sessionId, request.requestId, state.selectionKey, false,
    {id: 'container-linked-view', signal: request.signal}, [target]);
  assert.equal(native.browser.linkedActionsAvailable(request.sessionId, request.requestId), true);
  await assert.rejects(native.browser.linkedAction({...request, sourceId: 'B', documentId: target.documentId,
    query: {operation: 'observe'}}, async () => {approvals++; return {outcome: 'allowed-once'};}), /网页操作结果无效/);
  assert.equal(approvals, 1, 'the test reached the actual linked permission handshake');
  assert.equal(native.requests.filter(row => row.method === 'context/action-linked-begin').length, 1);
  assert.deepEqual(native.requests.filter(row => row.method === 'context/action').map(row => row.payload.query.operation), ['observe']);
  assert.equal(native.browser.linkedActionsAvailable(request.sessionId, request.requestId), false);
});

test('Host v30 rejects an initial container proposal before observation, authorization or Native actions', {timeout: 30_000}, async t => {
  const f = await hostFixture(t, 30, false);
  f.model.decisions.push(() => ({name: 'browser_action', args: {source_id: 'A', operation: 'scroll',
    ref: ref(1), node_id: 7, direction: 'down', amount: 300}}));
  await f.send();
  assert.equal((await f.ended()).data.reason.kind, 'completed');
  const result = f.events().find(row => row.type === 'tool/result');
  assert.ok(result?.type === 'tool/result' && result.data.message.isError);
  assert.match(result.data.message.content.filter(block => block.type === 'text').map(block => block.text).join('\n'), /scroll 不允许字段 node_id/);
  assert.equal(f.events().filter(row => row.type === 'approval/asked').length, 0);
  assert.equal(f.native.requests.filter(row => row.method === 'context/action-permission' && row.payload.operation === 'grant').length, 0);
  assert.equal(f.native.requests.filter(row => row.method === 'context/action-begin').length, 0);
  assert.deepEqual(f.operations(), []);
  assert.equal(f.innerY(), 0);
});
