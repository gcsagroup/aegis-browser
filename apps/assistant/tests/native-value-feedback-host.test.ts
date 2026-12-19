import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { Context } from '@deepseek-ai/cordis';
import { ToolCallId } from '@deepseek-ai/dsh-llm';
import SessionData from '@deepseek-ai/dsh-session-data-persisted';
import SessionProjections from '@deepseek-ai/dsh-session-projection';
import * as NativeRegistry from '@deepseek-ai/dsh-tool-registry-native';
import { SystemPrompt } from '@deepseek-ai/dsh-system-prompt';
import { ToolsService, type ToolRunContext } from '@deepseek-ai/dsh-tools';
import { installActionTools } from '../src/host/action-tools.ts';
import type { BrowserContextProvider } from '../src/host/browser-context.ts';
import type { BrowserActionQuery, BrowserActionRequest, BrowserActionResult } from '../src/browser/actions.ts';
import { BROWSER_TURN_SCHEMA, type BrowserTurnPayload } from '../src/browser/turn-context.ts';

// Registered-tool contract tests for optional Native value feedback and
// ordinary text read-back. The provider below is controlled; this
// does not prove Native parsing/authorization, durable DSH ABORTED, or a task.
const MODE = 'current-native-value' as const;
const SESSION = 'controlled-session';
const SOURCE = 'controlled-source';
const DOCUMENT = 'controlled-document';
const URL = 'https://fixture.example/native-value';
const REF = '12345678-1234-1234-1234-123456789012';
const NEXT_REF = '12345678-1234-1234-1234-123456789013';
type FeedbackResult = BrowserActionResult & { readonly feedbackMode?: typeof MODE };
type FeedbackRequest = BrowserActionRequest & {
  readonly query: BrowserActionQuery & { readonly feedback?: typeof MODE };
};
type HostEffectReceipt<T = FeedbackResult> = T extends FeedbackResult
  ? Omit<T, 'ref'> & {readonly ref?: never; readonly documentObservationRequired: true} : never;
type HostActionReceipt = FeedbackResult | HostEffectReceipt;
type ToolValue = HostActionReceipt & {readonly actionResult?: HostActionReceipt; readonly observationScope?: string};
interface Control {
  readonly scope: BrowserTurnPayload;
  readonly controller: AbortController;
  replaceScope(scope: BrowserTurnPayload): void;
}
type Handler = (request: FeedbackRequest, control: Control) => FeedbackResult | Promise<FeedbackResult>;

const fields = {
  sourceId: SOURCE, documentId: DOCUMENT, url: URL, ref: null,
  nodes: [], truncated: false, inputStopped: true, view: null,
} as const;
const applied = (): FeedbackResult => ({ ...fields, status: 'applied' });
const marked = (): FeedbackResult => ({ ...applied(), feedbackMode: MODE });
// Host public action evidence is distinct from the unchanged Native wire receipt.
const publicFields = {sourceId: SOURCE, documentId: DOCUMENT, url: URL, nodes: [], truncated: false, inputStopped: true, view: null} as const;
const publicApplied = (): ToolValue => ({...publicFields, status: 'applied', documentObservationRequired: true});
const publicMarked = (): ToolValue => ({...publicApplied(), feedbackMode: MODE});
const observed = (value: string, type = 28): FeedbackResult => ({
  ...fields, status: 'observed', ref: NEXT_REF,
  nodes: [{ node_id: 7, form_control_type: type, field_value: value }],
  view: { active: true, rootScroller: null },
});

async function fixture(t: TestContext, handler: Handler, nativeValueFeedback?: boolean,
  initialControl: Record<string, unknown> = {node_id: 7}) {
  const ctx = new Context();
  t.after(() => ctx.fiber.dispose());
  // Actual installed services and defineTool validation, not a replacement registry.
  await ctx.plugin(SessionData).await();
  await ctx.plugin(SessionProjections).await();
  await ctx.plugin(SystemPrompt).await();
  await ctx.plugin(ToolsService).await();
  await ctx.plugin(NativeRegistry).await();
  let scope: BrowserTurnPayload = {
    schema: BROWSER_TURN_SCHEMA, status: 'ready', requestId: 'controlled-request',
    sources: [{ id: SOURCE, documentId: DOCUMENT, url: URL, title: 'Controlled fixture',
      capturedAt: '2026-11-18T00:00:00.000Z', text: '', truncated: false }],
    capabilities: { webpage: true, selection: false, screenshot: false, webSearch: false, pageActions: true },
  };
  const initialScope = scope, requests: FeedbackRequest[] = [], setupRequests: FeedbackRequest[] = [], nativeResults: FeedbackResult[] = [];
  let establishingObservation = true;
  const controller = new AbortController();
  const control: Control = {
    get scope() { return scope; }, controller,
    replaceScope(next) { scope = next; },
  };
  // This seam represents an already-authorized provider. Real approval and
  // Native response validation remain their existing integration regressions.
  const provider: BrowserContextProvider = {
    prepare: async () => scope,
    actionToolsAvailable: (sid, rid) => sid === SESSION && rid === scope.requestId,
    action: async request => {
      if (establishingObservation) {
        setupRequests.push(request);
        return {...fields, status: 'observed', ref: REF, nodes: [initialControl], view: {active: true, rootScroller: null}};
      }
      requests.push(request); const result = await handler(request, control); nativeResults.push(structuredClone(result)); return result;
    },
  };
  if (nativeValueFeedback === undefined) {
    installActionTools(ctx, provider, () => scope, () => scope.requestId ?? undefined);
  } else {
    installActionTools(ctx, provider, () => scope, () => scope.requestId ?? undefined, { nativeValueFeedback });
  }
  // get() inspects the actual registered definition. This intentionally does
  // not assert step admission, a model decision, or the ToolsService executor.
  const tool = ctx.tools.get('browser_action');
  assert.ok(tool, 'installActionTools must register the real browser_action');
  const registeredTool = tool;
  const observeTool = ctx.tools.get('browser_observe'); assert.ok(observeTool);
  const observeCall = ToolCallId('controlled-native-value-initial-observe');
  const initial = await observeTool.execute({source_id: SOURCE}, {
    callId: observeCall, rootCallId: observeCall, name: 'browser_observe', arguments: {source_id: SOURCE},
    agent: {id: SESSION} as NonNullable<ToolRunContext['agent']>,
    token: Symbol('controlled-public-observe') as ToolRunContext['token'], signal: controller.signal,
    deferContext: () => assert.fail('the initial observation must not inject extra context'),
    concludeTurn: () => assert.fail('observation cannot conclude the task'),
  });
  assert.equal(typeof initial, 'string');
  const initialValue = JSON.parse(initial as string) as ToolValue;
  assert.equal(initialValue.status, 'observed'); assert.equal(initialValue.ref, REF);
  assert.equal(setupRequests.length, 1); assertBound(setupRequests[0]!, initialScope, controller.signal);
  assert.deepEqual(setupRequests[0]!.query, {operation: 'observe'});
  establishingObservation = false;
  async function invokeArgs(args: unknown): Promise<ToolValue> {
    const callId = ToolCallId('controlled-native-value-fill');
    const exec: ToolRunContext = {
      callId, rootCallId: callId, name: 'browser_action', arguments: args,
      // The tool body consumes agent.id only; no fabricated Agent loop runs.
      agent: { id: SESSION } as NonNullable<ToolRunContext['agent']>,
      token: Symbol('controlled-direct-call') as ToolRunContext['token'],
      signal: controller.signal,
      deferContext: () => assert.fail('this tool must not inject extra context'),
      concludeTurn: () => assert.fail('an action result must not conclude the user task'),
    };
    const value = await registeredTool.execute(args, exec);
    assert.equal(typeof value, 'string');
    return JSON.parse(value as string) as ToolValue;
  }
  return {
    initialScope, requests, nativeResults, controller, invokeArgs,
    invoke(text = '60'): Promise<ToolValue> {
      return invokeArgs({ source_id: SOURCE, operation: 'fill', ref: REF, node_id: 7, text });
    },
  };
}

function assertBound(request: FeedbackRequest, scope: BrowserTurnPayload, signal: AbortSignal) {
  assert.equal(request.sessionId, SESSION);
  assert.equal(request.requestId, scope.requestId);
  assert.equal(request.sourceId, SOURCE);
  assert.equal(request.documentId, scope.sources[0]!.documentId);
  assert.equal(request.signal, signal, 'both RPCs must carry the original cancellation signal');
}

function observationFailed(error: unknown): boolean {
  assert.ok(error instanceof Error);
  assert.deepEqual(JSON.parse(error.message), {
    status: 'observation-failed', actionResult: publicMarked(),
    observationResult: 'unavailable', taskCompletion: 'not-established',
  });
  return true;
}

for (const row of [
  {name: 'unchanged field after applied typing', value: '', incomplete: false, expected: 'mismatched'},
  {name: 'actual requested text', value: 'MX Master 3S', incomplete: false, expected: 'matched'},
  {name: 'truncated value cannot prove equality', value: 'MX Master 3S', incomplete: true, expected: 'unavailable'},
]) {
  test('ordinary text fill reports read-back effect: ' + row.name, async t => {
    const f = await fixture(t, request => request.query.operation === 'fill' ? applied() : {
      ...fields, status: 'observed', ref: NEXT_REF, view: {active: true, rootScroller: null},
      nodes: [{node_id: 7, form_control_type: 10, field_value: row.value, field_value_incomplete: row.incomplete}],
    }, undefined, {node_id: 7, form_control_type: 10, field_value: '', in_viewport: true});
    const value = await f.invoke('MX Master 3S');
    assert.equal(value.status, 'applied', 'the original dispatch fact is preserved');
    const verification = Object.getOwnPropertyDescriptor(value, 'fillVerification')?.value as
      {status?: string; node_id?: number} | undefined;
    assert.equal(verification?.status, row.expected);
    assert.equal(verification?.node_id, 7);
    assert.deepEqual(f.requests.map(r => r.query.operation), ['fill', 'observe'], 'verification never retries writing');
  });
}

for (const row of [
  { name: 'date', type: 23, requested: '2026-11-18', actual: '2026-11-19' },
  { name: 'range', type: 28, requested: '60', actual: '71' },
]) {
  test(`opt-in ${row.name}: only Native marker triggers one bound observation with actual current value`, async t => {
    const after = observed(row.actual, row.type);
    const f = await fixture(t, request => request.query.operation === 'fill' ? marked() : after, true);
    const value = await f.invoke(row.requested);
    assert.deepEqual(f.requests.map(request => request.query.operation), ['fill', 'observe']);
    for (const request of f.requests) assertBound(request, f.initialScope, f.controller.signal);
    assert.equal(f.requests[0]!.query.feedback, MODE);
    assert.equal(f.requests[0]!.query.text, row.requested);
    const query = f.requests[1]!.query;
    assert.equal(query.feedback, undefined);
    assert.equal(query.ref, undefined);
    assert.equal(query.nodeId, undefined);
    assert.equal(query.text, undefined);
    assert.equal(value.status, 'observed');
    assert.equal(value.ref, NEXT_REF);
    assert.deepEqual(value.nodes, after.nodes.map(node => ({...node, control_kind: row.type === 23 ? 'date-input' : 'slider'})), 'the public observation keeps the actual value and adds only its fixed control-kind description');
    assert.equal(value.observationScope, 'viewport-with-unknown-geometry-and-ancestors');
    assert.deepEqual(value.actionResult, publicMarked());
    assert.deepEqual(f.nativeResults, [marked(), after], 'the raw Native receipts retain ref:null and the actual observation without Host projection fields');
  });
}

for (const option of [undefined, false] as const) {
  test(`feedback ${option === undefined ? 'omitted' : 'false'}: default fill stays one RPC`, async t => {
    const f = await fixture(t, () => applied(), option);
    assert.deepEqual(await f.invoke(), publicApplied());
    assert.deepEqual(f.nativeResults, [applied()], 'the one raw Native receipt remains unchanged');
    assert.equal(f.requests.length, 1);
    assert.equal(f.requests[0]!.query.feedback, undefined);
  });
}

test('opt-in ordinary text without Native marker does not add an observation', async t => {
  const f = await fixture(t, () => applied(), true);
  assert.deepEqual(await f.invoke('ordinary text'), publicApplied());
  assert.deepEqual(f.nativeResults, [applied()]);
  assert.equal(f.requests.length, 1);
  // Host cannot infer the live input type from model text. Native selects the mode.
  assert.equal(f.requests[0]!.query.feedback, MODE);
});

for (const {result, projected} of [
  {result: applied(), projected: publicApplied()},
  {result: {...fields, status: 'not-applied', failureCode: 'kElementDisabled'}, projected: {...publicFields, status: 'not-applied', failureCode: 'kElementDisabled', documentObservationRequired: true}},
  {result: {...fields, status: 'unknown', inputStopped: false}, projected: {...fields, status: 'unknown', inputStopped: false}},
  {result: {...fields, status: 'document-changed', changeKind: 'new-document'}, projected: {...publicFields, status: 'document-changed', changeKind: 'new-document', documentObservationRequired: true}},
] satisfies {result: FeedbackResult; projected: ToolValue}[]) {
  test(`opt-in ${result.status} without marker is preserved with zero extra RPCs`, async t => {
    const f = await fixture(t, () => result, true);
    assert.deepEqual(await f.invoke(), projected);
    assert.deepEqual(f.nativeResults, [result], 'the underlying Native receipt is not rewritten');
    assert.equal(f.requests.length, 1);
  });
}

for (const after of [
  { ...fields, status: 'unknown', inputStopped: false },
  { ...fields, status: 'document-changed', changeKind: 'new-document' },
] satisfies FeedbackResult[]) {
  test(`after-observe ${after.status} remains root; historical applied cannot conceal it`, async t => {
    const f = await fixture(t, request => request.query.operation === 'fill' ? marked() : after, true);
    const value = await f.invoke();
    assert.deepEqual(value, { ...after, actionResult: publicMarked() });
    assert.deepEqual(f.nativeResults, [marked(), after]);
    assert.equal(f.requests.length, 2, 'no retry, fallback observation, or mutation');
  });
}

for (const change of ['same-identities-new-payload', 'request', 'document'] as const) {
  test(`scope replacement (${change}) during fill blocks the automatic read`, async t => {
    const f = await fixture(t, (_request, control) => {
      const old = control.scope;
      control.replaceScope({ ...old,
        ...change === 'request' ? { requestId: 'different-request' } : {},
        ...change === 'document' ? { sources: [{ ...old.sources[0]!, documentId: 'different-document' }] } : {},
      });
      return marked();
    }, true);
    await assert.rejects(f.invoke(), /轮次已失效/);
    assert.equal(f.requests.length, 1, 'never read using either the old or replacement scope');
  });
}

test('scope replacement while automatic observation is in flight rejects its stale result', async t => {
  const f = await fixture(t, (request, control) => {
    if (request.query.operation === 'fill') return marked();
    control.replaceScope({ ...control.scope, requestId: 'different-request' });
    return observed('71');
  }, true);
  await assert.rejects(f.invoke(), observationFailed);
  assert.equal(f.requests.length, 2);
});

for (const phase of ['fill', 'observe'] as const) {
  test(`cancellation during ${phase} propagates and never returns historical applied as success`, async t => {
    const reason = new Error(`controlled cancellation during ${phase}`);
    const f = await fixture(t, (request, control) => {
      if (request.query.operation === phase) control.controller.abort(reason);
      return request.query.operation === 'fill' ? marked() : observed('71');
    }, true);
    await assert.rejects(f.invoke(), error => error === reason);
    assert.equal(f.requests.length, phase === 'fill' ? 1 : 2);
  });
}

test('provider fill error escapes unchanged without retry or an applied wrapper', async t => {
  const reason = new Error('controlled fill error');
  const f = await fixture(t, () => { throw reason; }, true);
  await assert.rejects(f.invoke(), error => error === reason);
  assert.equal(f.requests.length, 1);
});

test('provider observe error rejects with historical action only and no private exception text', async t => {
  const reason = new Error('PRIVATE_PROVIDER_EXCEPTION_MUST_NOT_BE_COPIED');
  const f = await fixture(t, request => {
    if (request.query.operation === 'observe') throw reason;
    return marked();
  }, true);
  await assert.rejects(f.invoke(), observationFailed);
  assert.equal(f.requests.length, 2, 'failure must not retry observation or mutation');
});

test('cancellation takes priority when automatic observation also throws', async t => {
  const reason = new Error('controlled cancellation reason');
  const f = await fixture(t, (request, control) => {
    if (request.query.operation === 'observe') {
      control.controller.abort(reason);
      throw new Error('PRIVATE_PROVIDER_EXCEPTION_MUST_NOT_REPLACE_ABORT');
    }
    return marked();
  }, true);
  await assert.rejects(f.invoke(), error => error === reason);
  assert.equal(f.requests.length, 2);
});


// Additional prepared tests: the real registered definition is invoked, not
// the SDK executor/Agent loop or a real model. Existing Host regressions own
// durable errors, cancellation, authorization and ordinary-chat integration.
const GENERIC_ARGUMENT_ERROR = '网页操作参数无效：click/fill 需 node_id；click可选button为left/right；fill 需text或lines（二选一，合计最多4000字符）；scroll 需 direction 和 1至2000 的 amount。';
const LINES_ARGUMENT_ERROR = '多行填写参数无效：fill的text与lines二选一；lines需非空字符串数组，空行使用空字符串。';
const PRIVATE_ARGUMENT_VALUE = 'https://private.invalid/PRIVATE_VALUE_MUST_NOT_APPEAR_IN_ERROR';
for (const row of [
  { name: 'scroll node_id/text', args: { operation: 'scroll', node_id: 7, text: PRIVATE_ARGUMENT_VALUE, direction: 'right', amount: 60 }, expected: 'scroll 不允许字段 node_id、text' },
  { name: 'fill direction/amount', args: { operation: 'fill', node_id: 7, text: PRIVATE_ARGUMENT_VALUE, direction: 'right', amount: 60 }, expected: 'fill 不允许字段 direction、amount' },
  { name: 'scroll node_id', args: { operation: 'scroll', node_id: 7, direction: 'right', amount: 60 }, expected: 'scroll 不允许字段 node_id' },
]) {
  test('argument feedback: exact mixed ' + row.name + ' rejects before the provider', async t => {
    const f = await fixture(t, () => assert.fail('invalid parameters must not call the provider'));
    const args = { source_id: SOURCE, ref: REF, ...row.args }, original = structuredClone(args);
    await assert.rejects(f.invokeArgs(args), error => {
      assert.ok(error instanceof Error);
      assert.equal(error.message, '网页操作参数无效：' + row.expected + '。本次未执行。');
      for (const privateValue of [PRIVATE_ARGUMENT_VALUE, REF, URL]) assert.equal(error.message.includes(privateValue), false);
      return true;
    });
    assert.equal(f.requests.length, 0); assert.deepEqual(args, original, 'do not delete arguments or change operation');
  });
}

test('argument feedback: valid click fill scroll keep the original query shapes and one call each', async t => {
  const f = await fixture(t, () => applied());
  const cases = [
    { args: { operation: 'click', node_id: 7, button: 'right' }, expected: { operation: 'click', ref: REF, nodeId: 7, button: 'right' } },
    { args: { operation: 'fill', node_id: 7, lines: ['first', 'second'] }, expected: { operation: 'fill', ref: REF, nodeId: 7, text: 'first\nsecond' } },
    { args: { operation: 'scroll', direction: 'down', amount: 600 }, expected: { operation: 'scroll', ref: REF, direction: 'down', amount: 600 } },
  ];
  for (const row of cases) {
    const args = { source_id: SOURCE, ref: REF, ...row.args }, original = structuredClone(args);
    assert.deepEqual(await f.invokeArgs(args), publicApplied()); assert.deepEqual(args, original);
  }
  assert.equal(f.requests.length, 3, 'no extra repair, action or observation');
  assert.deepEqual(f.nativeResults, [applied(), applied(), applied()], 'all three Native receipts keep their original wire shape');
  for (const [index, request] of f.requests.entries()) {
    assertBound(request, f.initialScope, f.controller.signal);
    const actual = Object.fromEntries(Object.entries(request.query).filter(([, value]) => value !== undefined));
    assert.deepEqual(actual, cases[index]!.expected);
  }
});

test('argument feedback: invalid references and generic validation do not disclose arguments', async t => {
  const f = await fixture(t, () => assert.fail('rejected inputs must not call the provider'));
  for (const row of [
    { args: { source_id: SOURCE, ref: 'PRIVATE_INVALID_REF', operation: 'fill', node_id: 7, text: PRIVATE_ARGUMENT_VALUE },
      expected: /^observation-required.*ref 格式错误/ },
    { args: { source_id: SOURCE, ref: REF, operation: 'fill', text: PRIVATE_ARGUMENT_VALUE }, expected: GENERIC_ARGUMENT_ERROR },
    { args: { source_id: SOURCE, ref: REF, operation: 'fill', node_id: 7, text: PRIVATE_ARGUMENT_VALUE, lines: ['first'] }, expected: LINES_ARGUMENT_ERROR },
  ]) await assert.rejects(f.invokeArgs(row.args), error => {
    assert.ok(error instanceof Error);
    if (typeof row.expected === 'string') assert.equal(error.message, row.expected);
    else assert.match(error.message, row.expected);
    assert.equal(error.message.includes(PRIVATE_ARGUMENT_VALUE), false); assert.equal(error.message.includes('PRIVATE_INVALID_REF'), false); return true;
  });
  assert.equal(f.requests.length, 0);
});
