import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { ToolCallId, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm';
import { APC_ANCHOR, parseActionResult, type BrowserActionRequest } from '../src/browser/actions.ts';
import { startAssistantHost } from '../src/host/host.ts';
import { projectTranscript } from '../src/client/transcript.ts';
import { createNativeFixture } from './support/native.ts';
import { createTestClient } from './support/client.ts';
import { FixtureModel, inProcessCarrier, publishedClientModules, waitFor } from './support/runtime.ts';

const failureCodes = ['kSelectNoSuchOption', 'kSelectOptionDisabled', 'kObservedTargetElementChanged'] as const;
const ref = (index: number) => `12345678-1234-1234-1234-${String(index).padStart(12, '0')}`;
const nineFields = { sourceId: 'A', documentId: 'document-A', url: 'https://example.test/A',
  status: 'applied', ref: null, nodes: [], truncated: false, inputStopped: true, view: null };

test('only a settled click can report a disappeared DOM target as not applied', () => {
  const request: BrowserActionRequest = { sessionId: 'controlled-session', requestId: 'controlled-request',
    sourceId: 'A', documentId: 'document-A', signal: new AbortController().signal,
    query: { operation: 'click', ref: ref(1), nodeId: 7 } };
  const lostTarget = { ...nineFields, status: 'not-applied', failureCode: 'kInvalidDomNodeId' };
  assert.deepEqual(parseActionResult(lostTarget, request, nineFields.url, false, false, true), lostTarget);
  assert.throws(() => parseActionResult(lostTarget, request, nineFields.url), 'a separately approved submission is not an ordinary click');
  assert.throws(() => parseActionResult({ ...lostTarget, inputStopped: false }, request, nineFields.url, false, false, true));
  assert.throws(() => parseActionResult(lostTarget,
    { ...request, query: { ...request.query, operation: 'fill', text: 'sample' } }, nineFields.url));
});

for (const failureCode of ['kScrollOffsetDidNotChange', 'kScrollTargetNotUserScrollable'] as const) {
  test('settled ' + failureCode + ' is a scroll-only not-applied fact and never reclassifies unknown', () => {
    const request: BrowserActionRequest = { sessionId: 'controlled-session', requestId: 'controlled-request',
      sourceId: 'A', documentId: 'document-A', signal: new AbortController().signal,
      query: { operation: 'scroll', ref: ref(1), direction: 'down', amount: 500 } };
    const value = { ...nineFields, status: 'not-applied', failureCode };
    assert.deepEqual(parseActionResult(value, request, nineFields.url), value);
    for (const operation of ['observe', 'click', 'fill', 'select', 'drag', 'press-enter', 'switch'] as const) {
      assert.throws(() => parseActionResult(value, { ...request, query: { ...request.query, operation } }, nineFields.url),
        'a scroll validation fact cannot authorize not-applied for ' + operation);
    }
    for (const change of [
      { inputStopped: false }, { ref: ref(1) }, { nodes: [{ node_id: 7 }] },
      { view: { active: true, rootScroller: null } },
      { sourceId: 'other' }, { documentId: 'other' }, { url: 'https://example.test/other' },
      { failureCode: 'kElementOffscreen' }, { failureCode: failureCode + ' ' }, { extra: true },
    ]) assert.throws(() => parseActionResult({ ...value, ...change }, request, nineFields.url),
      'not-applied still requires a stopped, observation-free result for the exact operation and document');
    for (const inputStopped of [false, true]) {
      const unknown = { ...nineFields, status: 'unknown', failureCode, inputStopped };
      assert.deepEqual(parseActionResult(unknown, request, nineFields.url), unknown,
        'the same bounded code does not turn an unknown result into a confirmed refusal');
    }
    for (const status of ['applied', 'observed', 'document-changed'])
      assert.throws(() => parseActionResult({ ...value, status }, request, nineFields.url),
        'failureCode cannot decorate a different status');
  });
}

test('not-applied adds only the bounded select failure fact to the existing nine-field result', () => {
  const request: BrowserActionRequest = { sessionId: 'controlled-session', requestId: 'controlled-request',
    sourceId: 'A', documentId: 'document-A', signal: new AbortController().signal,
    query: { operation: 'select', ref: ref(1), nodeId: 7, value: 'b' } };
  const parse = (value: unknown, query = request.query) => parseActionResult(value, { ...request, query }, nineFields.url);
  assert.equal(Object.keys(nineFields).length, 9);
  for (const status of ['applied', 'unknown']) {
    const legacy = { ...nineFields, status };
    assert.deepEqual(parse(legacy), legacy, 'legacy result fields must remain unchanged');
  }
  for (const changeKind of ['new-document', 'same-document']) {
    const changed = { ...nineFields, status: 'document-changed', changeKind };
    assert.equal(Object.keys(changed).length, 10);
    assert.deepEqual(parse(changed), changed, 'v11 navigation adds its exact Native transition kind');
  }
  assert.throws(() => parse({ ...nineFields, status: 'document-changed' }), 'v11 navigation cannot reuse an untyped nine-field result');
  const observed = { ...nineFields, status: 'observed', ref: ref(1), nodes: [],
    view: { active: true, rootScroller: null } };
  assert.deepEqual(parse(observed, { operation: 'observe' }), observed);
  for (const failureCode of failureCodes) {
    const value = { ...nineFields, status: 'not-applied', failureCode };
    assert.deepEqual(parse(value), value, `preserve the exact ${failureCode} result`);
    for (const operation of ['observe', 'click', 'fill', 'scroll', 'switch'] as const)
      assert.throws(() => parse(value, { ...request.query, operation }), `not-applied is not ${operation}`);
    for (const change of [
      { failureCode: undefined }, { failureCode: null }, { failureCode: 1 },
      { failureCode: 'kElementDisabled' }, { failureCode: 'kSelectInvalidElement' },
      { failureCode: `${failureCode} ` }, { inputStopped: false },
      { ref: ref(1) }, { nodes: [{ node_id: 7 }] },
      { view: { active: true, rootScroller: null } },
      { sourceId: 'other' }, { documentId: 'other' }, { url: 'https://example.test/other' },
      { extra: 'not-a-protocol-field' },
    ]) assert.throws(() => parse({ ...value, ...change }), JSON.stringify(change));
    for (const status of ['applied', 'document-changed', 'observed'])
      assert.throws(() => parse({ ...value, status }), `failureCode may not decorate ${status}`);
    for (const key of Object.keys(nineFields)) {
      const missing = { ...value } as Record<string, unknown>; delete missing[key];
      assert.throws(() => parse(missing), `required existing field ${key} must not disappear`);
    }
  }
  // A bounded failure fact is also useful when the outcome is still unknown;
  // its presence does not reclassify that result as a safe unapplied action.
  for (const failureCode of [...failureCodes, 'kElementDisabled', 'actor-result-count-invalid', 'actor-result-missing'])
    for (const inputStopped of [false, true]) {
      const unknown = { ...nineFields, status: 'unknown', inputStopped, failureCode };
      assert.deepEqual(parse(unknown), unknown, 'unknown preserves bounded Actor/structural codes');
    }
  for (const failureCode of [undefined, null, 1, '', 'k', 'kselectNoSuchOption',
    'arbitrary-page-error', 'kSelectNoSuchOption\n', `k${'A'.repeat(96)}`])
    assert.throws(() => parse({ ...nineFields, status: 'unknown', failureCode }), 'unknown still rejects unbounded/invalid failure codes');
  assert.throws(() => parse({ ...nineFields, status: 'not-applied' }), 'not-applied requires its exact failureCode');
  assert.throws(() => parse({ ...nineFields, failureCode: failureCodes[0] }), 'failureCode alone is not a status');
});

type Action = { name: string; args: object };
type Decision = (options: GenerateOptions) => Action | undefined;
const lastToolText = (options: GenerateOptions): string => {
  const message = options.messages.findLast(row => row.role === 'tool');
  assert.ok(message, 'the next actual GenerateOptions must contain the settled tool result');
  return message.content.filter(block => block.type === 'text').map(block => block.text).join('\n');
};
const lastToolResult = (options: GenerateOptions): Record<string, unknown> => JSON.parse(lastToolText(options));

/** Scripted decisions exercise the real official loop, not real-model recovery quality. */
class NonAppliedModel extends FixtureModel {
  decisions: Decision[] = [];
  finalText = 'CONTROLLED RESULT ONLY';
  pauseAtGeneration?: number;
  readonly pauseEntered = Promise.withResolvers<void>();
  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.calls.push(options);
    if (this.calls.length === this.pauseAtGeneration) {
      this.pauseEntered.resolve();
      // Hold before any next tool call is emitted; only the real Client cancel
      // releases this generation through the official AbortSignal.
      await delay(60_000, undefined, { signal: options.signal });
      throw new Error('controlled cancellation did not arrive');
    }
    const action = this.decisions.shift()?.(options);
    if (action) {
      assert.ok(options.tools?.some(tool => tool.name === action.name), `missing ${action.name}`);
      yield { type: 'block-start', index: 0, blockType: 'tool-call' };
      yield { type: 'block-end', index: 0, block: { type: 'tool-call',
        id: ToolCallId(`nonapplied-${this.calls.length}`), name: action.name, arguments: JSON.stringify(action.args) } };
      yield { type: 'finish', reason: { kind: 'tool-calls' } }; return;
    }
    yield { type: 'block-start', index: 0, blockType: 'text' };
    yield { type: 'block-end', index: 0, block: { type: 'text', text: this.finalText } };
    yield { type: 'finish', reason: { kind: 'stop' } };
  }
}

async function fixture(t: TestContext, failureCode: typeof failureCodes[number] | 'kClickSuppressed' | 'submit-control' | 'sensitive-control'
  | 'scope-mismatch' | 'observation-required' | 'invalid-target' | 'kInvalidDomNodeId' | 'kScrollOffsetDidNotChange' | 'kScrollTargetNotUserScrollable' | 'applied-fill' | 'kTypeTargetChangedBeforeMouseDown',
  fillTarget?: 'link' | 'stale-input') {
  const base = fileURLToPath(new URL('../.artifacts/nonapplied-host/', import.meta.url));
  await mkdir(base, { recursive: true });
  const root = await mkdtemp(join(base, 'profile-')), model = new NonAppliedModel();
  const unknownFailure = failureCode === 'kClickSuppressed';
  const policyRefusal = failureCode === 'submit-control' || failureCode === 'sensitive-control';
  const scopeFailure = failureCode === 'scope-mismatch';
  const preInputFill = failureCode === 'kTypeTargetChangedBeforeMouseDown';
  const observationRecovery = failureCode === 'observation-required' || failureCode === 'invalid-target' || failureCode === 'kInvalidDomNodeId'
    || failureCode === 'kScrollOffsetDidNotChange' || failureCode === 'kScrollTargetNotUserScrollable';
  let observation = 0, validRef: string | null = null, selects = 0, selected = 'a', clicks = 0, fills = 0, text = '';
  const native = createNativeFixture({ preauthorizedActions: true,
    ...preInputFill ? { actionsVersion: 30 } : {},
    pageReply: () => { throw new Error('not a page-reading test'); },
    actionReply: (method, payload) => {
      if (method === 'context/action-begin') return { accepted: true };
      if (method === 'context/action-end') return { inputStopped: true };
      assert.equal(method, 'context/action');
      const q = payload.query;
      const identity = { sourceId: 'A', documentId: payload.document.documentId, url: payload.document.url };
      if (q.operation === 'observe') {
        validRef = ref(++observation);
        return { ...nineFields, ...identity, status: 'observed', ref: validRef,
          nodes: fillTarget === 'link' ? [
            { kind: APC_ANCHOR, node_id: 8, in_viewport: true, is_disabled: false, click_target_node_id: 8, text: 'https://example.test/search' },
          ] : failureCode === 'applied-fill' || preInputFill ? [
            { node_id: 10, form_control_type: 8, in_viewport: true, label: 'Search', field_value: text },
          ] : observationRecovery ? [
            { node_id: observation === 1 ? 8 : 9, form_control_type: 16, in_viewport: true, label: 'Search' },
            { node_id: 10, form_control_type: 8, in_viewport: true, label: 'Search' },
            { node_id: 11, form_control_type: 2, in_viewport: true, is_checked: true },
            { kind: 20, node_id: 12, in_viewport: true, click_target_node_id: 11, text: 'Include archived' },
            { node_id: 13, form_control_type: 10, in_viewport: true, is_sensitive_control: true },
          ] : policyRefusal || scopeFailure ? [{ node_id: 8, form_control_type: 17 }, { node_id: 9, form_control_type: 16 }]
            : unknownFailure ? [{ node_id: 8 }] : [{ node_id: 7, form_control_type: 12, options_incomplete: false,
            select_options: (selects ? ['a', 'c'] : ['a', 'b', 'c']).map(value => ({
              value, text: value, is_selected: value === selected, is_disabled: false })) }],
          view: { active: true, rootScroller: null } };
      }
      if (failureCode === 'applied-fill' || preInputFill) {
        assert.equal(q.operation, 'fill'); assert.equal(q.nodeId, 10);
        assert.equal(q.ref, validRef);
        validRef = null;
        if (preInputFill && ++fills === 1)
          return { ...nineFields, ...identity, status: 'not-applied', failureCode };
        text = String(q.text);
        return { ...nineFields, ...identity, status: 'applied' };
      }
      if (policyRefusal || scopeFailure) {
        assert.ok(validRef); assert.equal(q.ref, validRef);
        if (q.operation === 'prepare-submit') {
          assert.equal(failureCode, 'submit-control'); assert.equal(q.nodeId, 8);
          // Native preparation can discover a sensitive associated control
          // after the initial click reports an ordinary submit affordance.
          return { ...nineFields, ...identity, status: 'requires-user', policyReason: 'sensitive-control' };
        }
        assert.equal(q.operation, 'click');
        if (scopeFailure) { assert.equal(q.nodeId, 8); throw new Error('scope-mismatch'); }
        if (q.nodeId === 8) return { ...nineFields, ...identity, status: 'requires-user', policyReason: failureCode };
        assert.equal(q.nodeId, 9); assert.equal(++clicks, 1, 'only the model explicit legal action may click'); validRef = null;
        return { ...nineFields, ...identity, status: 'applied' };
      }
      if (unknownFailure) {
        assert.equal(q.operation, 'click'); assert.equal(q.nodeId, 8);
        assert.ok(validRef); assert.equal(q.ref, validRef); validRef = null;
        return { ...nineFields, ...identity, status: 'unknown', failureCode, inputStopped: false };
      }
      if (observationRecovery) {
        const failedOperation = failureCode === 'kScrollOffsetDidNotChange' || failureCode === 'kScrollTargetNotUserScrollable' ? 'scroll'
          : failureCode === 'invalid-target' || fillTarget === 'stale-input' ? 'fill' : 'click';
        assert.equal(q.operation, observation === 1 ? failedOperation : 'click');
        if (observation === 1) {
          if (failureCode === 'observation-required' || failureCode === 'invalid-target') throw new Error(failureCode);
          validRef = null;
          return { ...nineFields, ...identity, status: 'not-applied', failureCode };
        }
        assert.equal(observation, 2);
        assert.equal(q.ref, validRef);
        assert.equal(q.nodeId, 9);
        assert.equal(++clicks, 1);
        validRef = null;
        return { ...nineFields, ...identity, status: 'applied' };
      }
      assert.equal(q.operation, 'select'); assert.equal(q.nodeId, 7);
      assert.ok(validRef, 'fixture never accepts a consumed ref without a fresh observation');
      assert.equal(q.ref, validRef); validRef = null;
      if (++selects === 1) {
        assert.equal(q.value, 'b');
        return { ...nineFields, ...identity, status: 'not-applied', failureCode };
      }
      assert.equal(selects, 2, 'no automatic retry or replay is allowed');
      assert.equal(q.value, 'c'); selected = q.value;
      return { ...nineFields, ...identity, status: 'applied' };
    } });
  native.addTab({ tabId: 'A', text: 'CONTROLLED NATIVE FACTS ONLY' });
  const host = await startAssistantHost({ dataRoot: root, browserContext: native.browser, skills: false,
    contextualTitles: false, model: { provider: 'fixture-only', model: 'fixture' },
    prepare(ctx) { ctx.inject(['llm'], child => { child.llm.registerAdapter(['fixture-only'], model); }); } });
  const carrier = inProcessCarrier(host), client = await createTestClient(carrier.transport, publishedClientModules());
  await waitFor(client.connection.generation, value => value !== undefined);
  native.browser.configureSessions({ createSession: () => client.sessions.create(), verifySession: async () => {} });
  const surface = await native.open(), state = await native.browser.state(surface.id), sid = state.sessionId!;
  const reference = client.sessions.retain(sid as Parameters<typeof client.sessions.retain>[0], { source: 'assistantView' });
  const binding = await reference.ready;
  t.after(async () => {
    reference.release(); await client.dispose(); await carrier.dispose(); await host.fiber.dispose(); await native.close();
    assert.equal(dirname(resolve(root)), resolve(base)); await rm(root, { recursive: true, force: true });
  });
  const events = () => Array.from(binding.eventSource.getSnapshot().entries, row => row.event);
  const send = async (text: string) => {
    const submission = binding.session.beginSubmission({ mode: 'queue', text, attachments: [] });
    await native.browser.bindPrompt(surface.id, sid, submission.requestId, state.selectionKey!);
    assert.equal((await binding.session.prompt([{ type: 'text', text }], 'queue', undefined, submission.requestId)).ok, true);
    return submission;
  };
  const ended = async (turn: number) => {
    await waitFor(binding.eventSource, () => events().some(event => event.type === 'turn/end' && event.data.turn === turn));
    await waitFor(binding.session, value => !value.running);
    const event = events().find(row => row.type === 'turn/end' && row.data.turn === turn);
    assert.ok(event?.type === 'turn/end'); return event;
  };
  return { native, model, binding, sid, send, ended, events, selected: () => selected, clicks: () => clicks, text: () => text,
    operations: () => native.requests.filter(row => row.method === 'context/action') };
}

const observe: Decision = () => ({ name: 'browser_observe', args: { source_id: 'A' } });
const click: Decision = options => {
  const observed = lastToolResult(options); assert.equal(observed.status, 'observed'); assert.equal(observed.ref, ref(1));
  return { name: 'browser_action', args: { source_id: 'A', operation: 'click', ref: observed.ref, node_id: 8 } };
};
const select = (value: string, expectedRef: string): Decision => options => {
  const observed = lastToolResult(options);
  assert.equal(observed.status, 'observed'); assert.equal(observed.ref, expectedRef);
  return { name: 'browser_select_option', args: { source_id: 'A', ref: observed.ref, node_id: 7, value } };
};

test('pre-mousedown fill refusal reaches the next model decision without automatic observation or input replay', { timeout: 30_000 }, async t => {
  const f = await fixture(t, 'kTypeTargetChangedBeforeMouseDown');
  const fill: Decision = options => ({ name: 'browser_action', args: {
    source_id: 'A', operation: 'fill', node_id: 10, ref: lastToolResult(options).ref, text: '广州美食',
  } });
  f.model.decisions.push(observe, fill, options => {
    const receipt = lastToolResult(options);
    assert.equal(receipt.status, 'not-applied'); assert.equal(receipt.failureCode, 'kTypeTargetChangedBeforeMouseDown');
    assert.equal(receipt.inputStopped, true); assert.equal(receipt.documentObservationRequired, true);
    assert.equal(Object.hasOwn(receipt, 'ref'), false); assert.equal(Object.hasOwn(receipt, 'nextObservation'), false);
    assert.equal(f.text(), '');
    assert.deepEqual(f.operations().map(row => row.payload.query.operation), ['observe', 'fill']);
    return observe(options);
  }, fill);
  const submission = await f.send('广州附近的美食');
  assert.equal((await f.ended(1)).data.reason.kind, 'completed');
  assert.equal(f.text(), '广州美食');
  assert.deepEqual(f.operations().map(row => row.payload.query.operation), ['observe', 'fill', 'observe', 'fill', 'observe']);
  assert.equal(f.operations()[1]!.payload.query.ref, ref(1));
  assert.equal(f.operations()[3]!.payload.query.ref, ref(2));
  for (const packet of f.operations()) assert.equal(packet.payload.requestId, submission.requestId);
  assert.equal(f.native.requests.filter(row => row.method === 'context/action-begin').length, 1);
  const settled = f.events().find(e => e.type === 'tool/result' && e.data.message.content.some(b => b.type === 'text' && b.text.includes('kTypeTargetChangedBeforeMouseDown')));
  assert.ok(settled?.type === 'tool/result');
  assert.equal(lastToolText(f.model.calls[2]!), settled.data.message.content.filter(b => b.type === 'text').map(b => b.text).join('\n'));
});

test('Client stop after a pre-mousedown refusal prevents the proposed fresh observation and fill', { timeout: 30_000 }, async t => {
  const f = await fixture(t, 'kTypeTargetChangedBeforeMouseDown');
  f.model.decisions.push(observe, options => ({ name: 'browser_action', args: {
    source_id: 'A', operation: 'fill', node_id: 10, ref: lastToolResult(options).ref, text: '广州美食',
  } }), observe);
  f.model.pauseAtGeneration = 3;
  await f.send('广州附近的美食');
  const end = f.ended(1);
  assert.equal(await Promise.race([f.model.pauseEntered.promise.then(() => true), end.then(() => false)]), true);
  assert.equal((await f.binding.session.cancel()).ok, true);
  assert.deepEqual(JSON.parse(JSON.stringify((await end).data.reason)), {kind: 'aborted', reason: {kind: 'user'}});
  assert.deepEqual(f.operations().map(row => row.payload.query.operation), ['observe', 'fill']);
  assert.equal(f.text(), '');
});

test('filling a visible text control returns its fresh actual value and reference', { timeout: 30_000 }, async t => {
  const f = await fixture(t, 'applied-fill');
  f.model.decisions.push(observe, options => ({
    name: 'browser_action', args: { source_id: 'A', operation: 'fill', node_id: 10,
      ref: lastToolResult(options).ref, text: 'independent search query' },
  }));
  await f.send('把搜索词填写到搜索框，并检查填写结果。');
  assert.equal((await f.ended(1)).data.reason.kind, 'completed');
  const receipt = lastToolResult(f.model.calls.at(-1)!);
  assert.equal(receipt.status, 'applied');
  const next = receipt.nextObservation as { ref: string; nodes: { field_value: string }[] };
  assert.equal(next.ref, ref(2));
  assert.equal(next.nodes[0]?.field_value, 'independent search query');
  assert.deepEqual(f.operations().map(row => row.payload.query.operation), ['observe', 'fill', 'observe']);
});

for (const reason of ['observation-required', 'invalid-target', 'kInvalidDomNodeId', 'kScrollOffsetDidNotChange', 'kScrollTargetNotUserScrollable'] as const) {
  test(`a confirmed ${reason} returns one current observation and never replays input`, { timeout: 30_000 }, async t => {
    const f = await fixture(t, reason);
    const operation = reason === 'kScrollOffsetDidNotChange' || reason === 'kScrollTargetNotUserScrollable' ? 'scroll' : reason === 'invalid-target' ? 'fill' : 'click';
    f.model.decisions.push(observe, options => {
      const observed = lastToolResult(options);
      assert.deepEqual(observed.editableControls, [{ node_id: 10, controlKind: 'search-input', label: 'Search' }]);
      assert.deepEqual(observed.checkableControls, [{ node_id: 11, controlKind: 'checkbox', label: 'Include archived', checked: true }]);
      assert.equal((observed.nodes as { control_kind?: string }[])[0]?.control_kind, 'button');
      if (operation === 'click') return click(options);
      const parameters = operation === 'fill' ? { node_id: 8, text: 'test' } : { direction: 'down', amount: 500 };
      return { name: 'browser_action', args: { source_id: 'A', operation, ref: observed.ref, ...parameters } };
    }, options => {
      const result = lastToolResult(options);
      assert.equal(result.status, reason === 'observation-required' || reason === 'invalid-target' ? reason : 'not-applied');
      const current = result.nextObservation as { status: string; ref: string; nodes: { node_id: number }[] };
      assert.equal(current?.status, 'observed');
      assert.equal(current.ref, ref(2));
      if (operation === 'fill') assert.match(String(result.correction), /8 是按钮/);
      assert.equal(f.clicks(), 0);
      if (reason === 'kScrollTargetNotUserScrollable') {
        assert.equal(result.failureCode, reason); assert.equal(result.inputStopped, true);
        assert.equal(Object.hasOwn(result, 'ref'), false, 'the consumed input ref cannot be returned as a usable next ref');
        assert.notEqual(current.ref, ref(1), 'only a fresh observation can admit the next input');
        assert.equal(f.native.requests.filter(row => row.method === 'context/action-end').length, 0,
          'a validation refusal must not retire the same request before the next model decision');
      }
      assert.deepEqual(f.operations().map(row => row.payload.query.operation), ['observe', operation, 'observe']);
      return { name: 'browser_action', args: { source_id: 'A', operation: 'click', ref: current.ref, node_id: current.nodes[0]!.node_id } };
    });
    const submission = await f.send('观察并操作控件。');
    const end = await f.ended(1);
    assert.equal(end.data.reason.kind, 'completed', JSON.stringify(end));
    assert.equal(f.clicks(), 1);
    assert.deepEqual(f.operations().map(row => row.payload.query.operation), ['observe', operation, 'observe', 'click', 'observe']);
    const clicked = lastToolResult(f.model.calls.at(-1)!);
    assert.equal(clicked.status, 'applied');
    assert.equal(clicked.visibleChange, 'not-observed', 'the observation ref change is not a visible page change');
    assert.match(String(clicked.correction), /不要重复/);
    assert.equal((clicked.nextObservation as { ref: string }).ref, ref(3));
    if (reason === 'kScrollTargetNotUserScrollable') {
      assert.equal(f.model.calls.length, 4); assert.equal(f.model.decisions.length, 0);
      assert.equal(f.native.requests.filter(row => row.method === 'context/action-begin').length, 1);
      for (const packet of f.operations()) {
        assert.equal(packet.payload.sessionId, f.sid); assert.equal(packet.payload.requestId, submission.requestId);
        assert.equal(packet.payload.document.documentId, 'document-A');
      }
      const operations = f.operations();
      assert.equal(operations[1]!.payload.query.ref, ref(1));
      assert.equal(operations[3]!.payload.query.ref, ref(2), 'the explicit follow-up uses the refreshed ref, never the refused scroll ref');
      assert.equal(operations.filter(row => row.payload.query.operation === 'scroll').length, 1, 'no automatic scroll replay');
      const settled = f.events().find(event => event.type === 'tool/result'
        && event.data.message.content.some(block => block.type === 'text' && block.text.includes(reason)));
      assert.ok(settled?.type === 'tool/result'); assert.equal(settled.data.message.isError, false);
      const delivered = settled.data.message.content.filter(block => block.type === 'text').map(block => block.text).join('\n');
      assert.equal(lastToolText(f.model.calls[2]!), delivered, 'the official receipt and actual next model input agree byte-for-byte');
      assert.equal(f.events().some(event => event.type === 'turn/end' && event.data.reason.kind === 'aborted'), false);
      const rendered = projectTranscript(f.events()).rows.find(row => row.kind === 'turn' && row.turn === 1);
      assert.ok(rendered?.kind === 'turn'); assert.equal(rendered.ended, true);
      assert.equal(rendered.notice, '', 'the real official events must not project an aborted/stopped UI notice');
      assert.equal(rendered.answers.map(answer => answer.text).join(''), f.model.finalText);
    }
  });
}

for (const target of ['link', 'stale-input'] as const) {
  test(`unapplied fill on a ${target} gives actionable feedback without dispatching another input`, { timeout: 30_000 }, async t => {
    const link = target === 'link';
    const failureCode = link ? 'invalid-target' : 'observation-required';
    const f = await fixture(t, failureCode, target);
    f.model.decisions.push(observe, options => ({
      name: 'browser_action', args: { source_id: 'A', operation: 'fill', node_id: link ? 8 : 10,
        ref: link ? lastToolResult(options).ref : ref(0), text: 'search terms' },
    }));
    await f.send('在页面上填写搜索词。');
    assert.equal((await f.ended(1)).data.reason.kind, 'completed');
    const receipt = lastToolResult(f.model.calls.at(-1)!);
    assert.equal(receipt.status, failureCode);
    assert.equal(receipt.operationDispatched, false);
    const next = receipt.nextObservation as { ref: string; editableControls?: unknown[] };
    assert.equal(next.ref, ref(2));
    assert.equal(!!next.editableControls?.length, !link);
    assert.match(String(receipt.correction), /本次未填写.*nextObservation/);
    assert.match(String(receipt.correction), link ? /8 是链接.*未列出.*入口/ : /ref 已失效.*editableControls/);
    assert.deepEqual(f.operations().map(row => row.payload.query.operation), ['observe', 'fill', 'observe']);
  });
}

for (const failureCode of failureCodes) test(`settled ${failureCode} reaches the next model decision and permits fresh explicit select`, { timeout: 30000 }, async t => {
  const f = await fixture(t, failureCode);
  f.model.decisions.push(observe, select('b', ref(1)), options => {
    const result = lastToolResult(options);
    assert.equal(result.status, 'not-applied'); assert.equal(result.failureCode, failureCode);
    assert.equal(result.inputStopped, true);
    assert.equal(result.documentObservationRequired, true);
    assert.equal(Object.hasOwn(result, 'ref'), false);
    assert.deepEqual(result.nodes, []); assert.equal(result.view, null);
    assert.equal(f.selected(), 'a');
    assert.deepEqual(f.operations().map(row => row.payload.query.operation), ['observe', 'select'],
      'the provider may not observe or replay before the next model decision');
    return observe(options);
  }, select('c', ref(2)));
  const submission = await f.send('请选择合适选项；若页面选项发生变化，请据实际页面继续。');
  const end = await f.ended(1);
  assert.equal(end.data.reason.kind, 'completed', JSON.stringify(end));
  assert.equal(f.model.calls.length, 5); assert.equal(f.model.decisions.length, 0);
  assert.deepEqual(f.operations().map(row => row.payload.query.operation), ['observe', 'select', 'observe', 'select']);
  assert.equal(f.selected(), 'c');
  for (const packet of f.operations()) {
    assert.equal(packet.payload.sessionId, f.sid); assert.equal(packet.payload.requestId, submission.requestId);
    assert.equal(packet.payload.document.documentId, 'document-A');
  }
  assert.equal(f.native.requests.filter(row => row.method === 'context/action-begin').length, 1);
  const settled = f.events().find(event => event.type === 'tool/result' && event.data.turn === 1
    && event.data.message.content.some(block => block.type === 'text' && block.text.includes(failureCode)));
  assert.ok(settled?.type === 'tool/result'); assert.equal(settled.data.message.isError, false);
  const delivered = settled.data.message.content.filter(block => block.type === 'text').map(block => block.text).join('\n');
  assert.equal(lastToolText(f.model.calls[2]!), delivered, 'formal settled result and next actual model input must agree byte-for-byte');
  assert.equal(lastToolResult(f.model.calls[4]!).status, 'applied');
  const count = f.native.requests.filter(row => row.method.startsWith('context/action')).length;
  await f.send('普通聊天：三加四是多少？');
  assert.equal((await f.ended(2)).data.reason.kind, 'completed');
  assert.equal(f.native.requests.filter(row => row.method.startsWith('context/action')).length, count);
  assert.equal(f.model.calls.length, 6);
});

test('Client cancellation after a settled not-applied result prevents any new observe or select', { timeout: 30000 }, async t => {
  const f = await fixture(t, failureCodes[0]);
  f.model.decisions.push(observe, select('b', ref(1)), observe, select('c', ref(2)));
  f.model.pauseAtGeneration = 3;
  const submission = await f.send('选择选项；我可能中断本轮。');
  const terminal = f.ended(1);
  const paused = await Promise.race([f.model.pauseEntered.promise.then(() => true), terminal.then(() => false)]);
  assert.equal(paused, true, 'not-applied must admit a next model generation before the explicit Client cancellation');
  assert.equal(lastToolResult(f.model.calls[2]!).status, 'not-applied');
  assert.equal((await f.binding.session.cancel()).ok, true);
  const end = await terminal;
  assert.deepEqual(JSON.parse(JSON.stringify(end.data.reason)), { kind: 'aborted', reason: { kind: 'user' } });
  assert.deepEqual(f.operations().map(row => row.payload.query.operation), ['observe', 'select']);
  assert.equal(f.selected(), 'a');
  f.model.decisions.length = 0; f.model.pauseAtGeneration = undefined;
  const inputPackets = () => f.native.requests.filter(row => row.method === 'context/action' || row.method === 'context/action-begin');
  const count = inputPackets().length;
  assert.equal(count, 3, 'one opening and exactly the original observe/select');
  await f.send('现在只进行普通聊天。');
  assert.equal((await f.ended(2)).data.reason.kind, 'completed');
  assert.equal(inputPackets().length, count, 'neither a new executor opening nor any observe/select may follow cancellation');
  assert.deepEqual(f.operations().map(row => row.payload.query.operation), ['observe', 'select']);
  // agent/status cleanup is asynchronous: an end receipt may arrive after the
  // aborted turn is projected. It must belong to the cancelled request only.
  const ends = f.native.requests.filter(row => row.method === 'context/action-end');
  for (const packet of [...inputPackets(), ...ends]) {
    assert.equal(packet.payload.sessionId, f.sid);
    assert.equal(packet.payload.requestId, submission.requestId);
  }
  t.diagnostic(JSON.stringify({ cancelledInputPackets: count, afterOrdinaryInputPackets: inputPackets().length,
    endPackets: ends.length, allEndsBelongToCancelledRequest: true }));
});

test('unknown preserves a concrete Actor code and seals input while allowing an honest model conclusion', { timeout: 30000 }, async t => {
  const f = await fixture(t, 'kClickSuppressed');
  f.model.decisions.push(observe, options => {
    const observed = lastToolResult(options);
    assert.equal(observed.status, 'observed'); assert.equal(observed.ref, ref(1));
    return { name: 'browser_action', args: { source_id: 'A', operation: 'click', ref: observed.ref, node_id: 8 } };
  }, options=>{
    assert.equal(options.tools?.some(tool=>tool.name==='browser_observe'||tool.name==='browser_action'||tool.name==='browser_select_option'),false);
    assert.equal(lastToolResult(options).failureCode,'kClickSuppressed');
    return undefined;
  });
  f.model.finalText='原点击结果未知，未重复输入；这份夹具未提供独立网页读取。';
  await f.send('点击控件；如果结果未知，请不要重复操作。');
  const end = await f.ended(1);
  assert.deepEqual(JSON.parse(JSON.stringify(end.data.reason)), {kind:'completed'});
  assert.equal(f.model.calls.length, 3, 'the next actual model input retains the unknown fact and denies old inputs');
  assert.equal(f.model.decisions.length, 0);
  assert.ok(f.events().some(event=>event.type==='assistant/message'&&event.data.message.content.some(block=>block.type==='text'&&block.text===f.model.finalText)));
  assert.deepEqual(f.operations().map(row => row.payload.query.operation), ['observe', 'click']);
  assert.equal(f.selected(), 'a');
  const settled = f.events().find(event => event.type === 'tool/result' && event.data.turn === 1
    && event.data.message.content.some(block => block.type === 'text' && block.text.includes('kClickSuppressed')));
  assert.ok(settled?.type === 'tool/result'); assert.equal(settled.data.message.isError, false);
  const result = JSON.parse(settled.data.message.content.filter(block => block.type === 'text').map(block => block.text).join('\n'));
  assert.equal(result.status, 'unknown'); assert.equal(result.failureCode, 'kClickSuppressed');
  assert.equal(result.inputStopped, false);
  f.model.decisions.length = 0;
  const inputCount = f.native.requests.filter(row => row.method === 'context/action' || row.method === 'context/action-begin').length;
  await f.send('现在只进行普通聊天。');
  assert.equal((await f.ended(2)).data.reason.kind, 'completed');
  assert.equal(f.native.requests.filter(row => row.method === 'context/action' || row.method === 'context/action-begin').length, inputCount);
});

for (const policyReason of ['submit-control', 'sensitive-control'] as const)
test(`predispatch ${policyReason} reaches the next official model decision without retiring the task`, { timeout: 30000 }, async t => {
  const f = await fixture(t, policyReason);
  f.model.decisions.push(observe, click, options => {
    const refused = lastToolResult(options);
    assert.deepEqual(refused, { ...nineFields, status: 'requires-user', policyReason: 'sensitive-control', operationPermission: 'session' });
    const expected = policyReason === 'submit-control' ? ['observe', 'click', 'prepare-submit'] : ['observe', 'click'];
    assert.deepEqual(f.operations().map(row => row.payload.query.operation), expected);
    assert.equal(f.clicks(), 0, 'policy refusal and provider continuation cannot click on their own');
    assert.equal(f.native.requests.filter(row => row.method === 'context/action-end').length, 0);
    return { name: 'browser_action', args: { source_id: 'A', operation: 'click', ref: ref(1), node_id: 9 } };
  });
  const submission = await f.send('请处理网页任务；被禁止的控件由我处理，可选择其他合法入口。');
  assert.equal((await f.ended(1)).data.reason.kind, 'completed');
  assert.equal(f.model.calls.length, 4); assert.equal(f.clicks(), 1);
  const expected = policyReason === 'submit-control' ? ['observe', 8, 8, 9] : ['observe', 8, 9];
  assert.deepEqual(f.operations().map(row => row.payload.query.nodeId ?? row.payload.query.operation), expected);
  assert.equal(f.native.requests.filter(row => row.method === 'context/action-begin').length, 1);
  for (const packet of f.operations()) { assert.equal(packet.payload.sessionId, f.sid); assert.equal(packet.payload.requestId, submission.requestId); }
  const committed = f.events().find(event => event.type === 'tool/result' && event.data.message.content.some(block => block.type === 'text' && block.text.includes('"policyReason"')));
  assert.ok(committed?.type === 'tool/result'); assert.equal(committed.data.message.isError, false);
  const text = committed.data.message.content.filter(block => block.type === 'text').map(block => block.text).join('\n');
  assert.equal(lastToolText(f.model.calls[2]!), text, 'the formal fact and next actual model input must agree byte-for-byte');
});

test('a policy refusal allows an honest final answer without another action', { timeout: 30000 }, async t => {
  const f = await fixture(t, 'sensitive-control');
  f.model.finalText = '该敏感控件需要用户处理；本次未派发该动作。'; f.model.decisions.push(observe, click);
  await f.send('若控件需我处理，请如实说明边界。');
  assert.equal((await f.ended(1)).data.reason.kind, 'completed'); assert.equal(f.model.calls.length, 3);
  assert.equal(lastToolResult(f.model.calls[2]!).status, 'requires-user'); assert.equal(f.clicks(), 0);
  assert.deepEqual(f.operations().map(row => row.payload.query.operation), ['observe', 'click']);
});

test('explicit Client cancellation after a policy refusal prevents the next planned legal action', { timeout: 30000 }, async t => {
  const f = await fixture(t, 'submit-control'); f.model.decisions.push(observe, click, observe); f.model.pauseAtGeneration = 3;
  await f.send('该提交控件需要我处理；我可能取消。'); const terminal = f.ended(1);
  assert.equal(await Promise.race([f.model.pauseEntered.promise.then(() => true), terminal.then(() => false)]), true);
  assert.equal(lastToolResult(f.model.calls[2]!).status, 'requires-user'); assert.equal((await f.binding.session.cancel()).ok, true);
  assert.deepEqual(JSON.parse(JSON.stringify((await terminal).data.reason)), { kind: 'aborted', reason: { kind: 'user' } });
  assert.equal(f.clicks(), 0); assert.deepEqual(f.operations().map(row => row.payload.query.operation), ['observe', 'click', 'prepare-submit']);
});

test('an original scope mismatch seals input without suppressing an honest model conclusion', { timeout: 30000 }, async t => {
  const f = await fixture(t, 'scope-mismatch'); f.model.decisions.push(observe, click, options=>{
    assert.match(lastToolText(options),/scope-mismatch/);
    assert.equal(options.tools?.some(tool=>tool.name==='browser_observe'||tool.name==='browser_action'),false);
    return undefined;
  });
  f.model.finalText='原网页授权范围已变化，没有继续网页操作。';
  await f.send('校验真实授权错误不得被当作控件策略拒绝。');
  assert.deepEqual(JSON.parse(JSON.stringify((await f.ended(1)).data.reason)), {kind:'completed'});
  assert.equal(f.model.calls.length, 3); assert.equal(f.model.decisions.length, 0); assert.equal(f.clicks(), 0);
  assert.ok(f.events().some(event=>event.type==='assistant/message'&&event.data.message.content.some(block=>block.type==='text'&&block.text===f.model.finalText)));
  assert.deepEqual(f.operations().map(row => row.payload.query.operation), ['observe', 'click']);
});
