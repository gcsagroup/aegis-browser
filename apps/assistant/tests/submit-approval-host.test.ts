import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ToolCallId, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm';
import type { SessionId } from '@deepseek-ai/dsh-session/types';
import { startAssistantHost } from '../src/host/host.ts';
import type { BrowserContextProvider } from '../src/host/browser-context.ts';
import { createAssistantHttpBridge } from '../src/server/transport.ts';
import { createAssistantHttpTransport } from '../src/client/http-transport.ts';
import { APC_ANCHOR, NATIVE_ACTION_VERSION, NATIVE_CLICK_TAB_CREATION_VERSION } from '../src/browser/actions.ts';
import { createNativeFixture } from './support/native.ts';
import { createTestClient } from './support/client.ts';
import { FixtureModel, publishedClientModules, waitFor } from './support/runtime.ts';

const ref = '12345678-1234-1234-1234-123456789abc';
const refreshedRef = '22345678-1234-1234-1234-123456789abc';
const repeatedRef = '32345678-1234-1234-1234-123456789abc';
const preview = { destination: 'https://example.test/submit', method: 'POST' as const,
  submitterLabel: 'Submit Form', fields: [{ label: 'Name', value: 'Test User' }] };
class SubmitModel extends FixtureModel {
  queue: { name: string; args: object }[] = [];
  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.calls.push(options); const action = this.queue.shift();
    if (action) {
      assert.ok(options.tools?.some(tool => tool.name === action.name));
      yield { type: 'block-start', index: 0, blockType: 'tool-call' };
      yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: ToolCallId(`submit-${this.calls.length}`), name: action.name, arguments: JSON.stringify(action.args) } };
      yield { type: 'finish', reason: { kind: 'tool-calls' } }; return;
    }
    yield { type: 'block-start', index: 0, blockType: 'text' };
    yield { type: 'block-end', index: 0, block: { type: 'text', text: '42' } };
    yield { type: 'finish', reason: { kind: 'stop' } };
  }
}

/** Actual Host/HTTP/DSH with controlled Native facts. Not a real form or model acceptance. */
async function setup(t: TestContext, actionsVersion?: number, preauthorizedActions = true) {
  const base = fileURLToPath(new URL('../.artifacts/submit-approval-host-tests/', import.meta.url)); await mkdir(base, { recursive: true });
  const root = await mkdtemp(join(base, 'profile-')), model = new SubmitModel();
  type CatalogGate = ReturnType<ReturnType<typeof createNativeFixture>['pauseNextCatalog']>;
  const enterGateReady = Promise.withResolvers<CatalogGate>();
  const control = { sensitive: false, sensitiveForm: false, previewUnavailable: false, enterReadback: false, enterViewportMoves: false,
    enterPreviewMethod: 'POST' as 'POST' | 'GET' | 'ENTER', uncertainEnter: false, reread: 'none' as 'none' | 'same' | 'changed',
    visibleRecoveryControls: false,
    clickNavigation: undefined as { method: 'GET' | 'POST'; destination: string } | undefined,
    expectControlGrant: false,
    pauseEnterDispatch: false, enterDispatchGate: undefined as CatalogGate | undefined,
    failDecision: false, loseReply: false, submitted: 0, discarded: 0, closed: 0, closeDiscarded: 0, activated: 0, activationDiscarded: 0,
    activationGate: undefined as { entered: ReturnType<typeof Promise.withResolvers<void>>; release: ReturnType<typeof Promise.withResolvers<void>> } | undefined };
  let events = (): readonly { type: string; seq: number; data: any }[] => [];
  let pending: { challenge: string; requestId: string; callId: string } | undefined;
  let pendingClose: { challenge: string; requestId: string; callId: string; tabId: string } | undefined;
  let pendingActivation: { challenge: string; requestId: string; callId: string; tabId: string; documentId: string } | undefined;
  let observed: { requestId: string; tabId: string; documentId: string } | undefined;
  let previewRefused = false;
  let created = 0;
  let postEnterReads = 0;
  const dense = Array.from({ length: 30 }, (_, i) => ({ node_id: 100 + i, text: 'Dense page data '.repeat(8) }));
  const challenges: string[] = [], httpBodies: string[] = [];
  const native = createNativeFixture({ actionsVersion, preauthorizedActions, actionReply(method, p) {
    if (method === 'context/action-begin') return { accepted: true };
    if (method === 'context/action-end') { pending = undefined; pendingClose = undefined; pendingActivation = undefined; observed = undefined; return { inputStopped: true }; }
    const result = { sourceId: p.document.tabId, documentId: p.document.documentId, url: p.document.url,
      ref: null, nodes: [], truncated: false, inputStopped: true, view: null };
    switch (p.query.operation) {
      case 'observe': {
        observed = { requestId: p.requestId, tabId: result.sourceId, documentId: result.documentId };
        if (control.clickNavigation && result.documentId === 'document-result') {
          return { ...result, status: 'observed', ref: refreshedRef, view: { active: true, rootScroller: null },
            nodes: [{ node_id: 12, kind: APC_ANCHOR, in_viewport: true, click_target_node_id: 12, label: 'Result detail' }] };
        }
        const afterEnter = control.enterReadback && control.submitted > 0;
        const reread = afterEnter && control.reread !== 'none' && ++postEnterReads > 1;
        const label = reread && control.reread === 'changed' ? 'Later change'
          : control.enterViewportMoves && afterEnter ? 'Suggestions closed' : 'Submit Form';
        const recoveryControls = control.visibleRecoveryControls ? [
          { node_id: 9, form_control_type: 17, has_form_owner: true, label: 'Search records', in_viewport: true, click_target_node_id: 9 },
          { node_id: 10, form_control_type: 16, label: 'Disabled action', in_viewport: true, click_target_node_id: 10, is_disabled: true },
          { node_id: 11, form_control_type: 16, label: 'Hidden action', in_viewport: false, click_target_node_id: 11 },
          { node_id: 12, form_control_type: 16, label: 'Sensitive action', in_viewport: true, click_target_node_id: 12, is_sensitive_control: true },
        ] : [];
        return { ...result, status: 'observed', ref: reread ? repeatedRef : previewRefused || afterEnter ? refreshedRef : ref,
          nodes: [{ node_id: 7, label,
          ...(control.enterReadback ? { in_viewport: true } : {}),
          ...control.visibleRecoveryControls ? { form_control_type: 8, field_value: 'record query' } : {} },
          { node_id: 8, label: 'Mark visited' }, ...recoveryControls, ...control.reread === 'none' ? [] : dense],
          view: { active: true, rootScroller: null } };
      }
      case 'open-tab': {
        assert.equal(result.sourceId, 'A');
        const createdTabId = `work-${++created}`;
        native.addTab({ tabId: createdTabId, url: p.query.url, title: 'Background draft',
          creation: { kind: 'assistant-task', userInitiated: false, sourceTabId: 'A', sourceSessionId: p.sessionId } });
        return { ...result, status: 'applied', createdTabId };
      }
      case 'prepare-close-tab': {
        assert.match(result.sourceId, /^work-/); assert.equal(pendingClose, undefined);
        pendingClose = { challenge: randomUUID(), requestId: p.requestId, callId: p.query.callId, tabId: result.sourceId };
        challenges.push(pendingClose.challenge);
        return { challenge: pendingClose.challenge, preview: { title: 'Background draft', origin: 'https://example.test' } };
      }
      case 'discard-close-tab':
      case 'approved-close-tab': {
        assert.ok(pendingClose);
        assert.equal(p.query.challenge, pendingClose.challenge); assert.equal(p.query.callId, pendingClose.callId);
        assert.equal(p.requestId, pendingClose.requestId); assert.equal(result.sourceId, pendingClose.tabId);
        if (p.query.operation === 'discard-close-tab') {
          pendingClose = undefined; control.closeDiscarded++;
          return { discarded: true };
        }
        const decision = events().findLast(event => event.type === 'approval/decided');
        const asked = events().find(event => event.type === 'approval/asked' && event.data.id === decision?.data.id);
        assert.equal(asked?.data.toolName, 'aegis.browser-close-tab');
        assert.equal(asked?.data.callId, pendingClose.callId); assert.equal(decision?.data.outcome, 'allowed-once');
        pendingClose = undefined; control.closed++;
        native.closeTab(result.sourceId);
        if (control.loseReply) throw new Error('controlled lost close receipt');
        return { ...result, status: 'applied' };
      }
      case 'prepare-activate-tab': {
        assert.match(result.sourceId, /^(?:A|B|work-\d+)$/); assert.equal(pendingActivation, undefined);
        assert.deepEqual(observed, { requestId: p.requestId, tabId: result.sourceId, documentId: result.documentId });
        pendingActivation = { challenge: randomUUID(), requestId: p.requestId, callId: p.query.callId,
          tabId: result.sourceId, documentId: result.documentId };
        challenges.push(pendingActivation.challenge);
        const prepared = { challenge: pendingActivation.challenge,
          preview: { title: result.sourceId === 'A' ? 'Shared form' : 'Background draft', origin: 'https://example.test' } };
        control.activationGate?.entered.resolve();
        return control.activationGate ? control.activationGate.release.promise.then(() => prepared) : prepared;
      }
      case 'discard-activate-tab':
      case 'approved-activate-tab': {
        assert.ok(pendingActivation);
        assert.equal(p.query.challenge, pendingActivation.challenge); assert.equal(p.query.callId, pendingActivation.callId);
        assert.equal(p.requestId, pendingActivation.requestId); assert.equal(result.sourceId, pendingActivation.tabId);
        assert.equal(result.documentId, pendingActivation.documentId);
        pendingActivation = undefined;
        if (p.query.operation === 'discard-activate-tab') { ++control.activationDiscarded; return { discarded: true }; }
        // support/native.ts checked this live Native permission revision before this callback.
        assert.ok(Number.isSafeInteger(p.permissionRevision) && p.permissionRevision > 0);
        assert.equal(events().some(event => event.type === 'approval/asked'
          && event.data.toolName === 'aegis.browser-activate-tab'), false,
        'the existing CU grant authorizes ordinary activation; no fabricated per-activation approval');
        ++control.activated;
        native.activate(result.sourceId);
        return { ...result, status: 'applied', view: { active: true, rootScroller: null } };
      }
      case 'click':
        if (control.clickNavigation && result.documentId === 'document-result') {
          assert.equal(p.query.nodeId, 12);
          assert.equal(p.query.ref, refreshedRef);
          return { ...result, status: 'applied' };
        }
        if (p.query.nodeId === 8) {
          assert.match(result.sourceId, /^work-\d+$/);
          assert.equal(control.activated, 1);
          assert.deepEqual(observed, { requestId: p.requestId, tabId: result.sourceId, documentId: result.documentId });
          return { ...result, status: 'applied' };
        }
        return { ...result, status: 'requires-user', policyReason: control.sensitive ? 'sensitive-control' : 'submit-control' };
      case 'prepare-enter':
      case 'prepare-submit': {
        assert.equal(control.sensitive, false); assert.equal(pending, undefined);
        const recoveryClick = p.query.operation === 'prepare-submit' && control.visibleRecoveryControls && control.submitted === 1;
        assert.equal(p.query.ref, recoveryClick ? refreshedRef : ref);
        assert.equal(p.query.nodeId, recoveryClick ? 9 : 7);
        if (control.sensitiveForm) return { ...result, status: 'requires-user', policyReason: 'sensitive-control' };
        if (control.previewUnavailable) {
          previewRefused = true;
          throw new Error('submission-unavailable');
        }
        pending = { challenge: randomUUID(), requestId: p.requestId, callId: p.query.callId };
        challenges.push(pending.challenge);
        if (p.query.operation === 'prepare-enter' && control.pauseEnterDispatch) {
          control.enterDispatchGate = native.pauseNextCatalog();
          enterGateReady.resolve(control.enterDispatchGate);
        }
        return { challenge: pending.challenge,
          preview: p.query.operation === 'prepare-enter' ? { ...preview, trigger: 'enter', method: control.enterPreviewMethod,
            destination: control.enterPreviewMethod === 'ENTER' ? result.url : preview.destination }
            : { ...preview, ...control.clickNavigation } };
      }
      case 'discard-submit':
        assert.equal(p.query.challenge, pending?.challenge); pending = undefined; ++control.discarded;
        return { discarded: true };
      case 'approved-submit': {
        assert.ok(pending); assert.equal(p.query.challenge, pending.challenge);
        assert.equal(p.requestId, pending.requestId); assert.equal(p.query.callId, pending.callId);
        if (control.expectControlGrant) {
          assert.equal(events().some(event => event.type === 'approval/asked' && event.data.callId === pending?.callId), false);
        } else {
          const decision = events().findLast(event => event.type === 'approval/decided');
          const asked = events().find(event => event.type === 'approval/asked' && event.data.id === decision?.data.id);
          assert.equal(asked?.data.toolName, 'aegis.browser-submit');
          assert.equal(asked?.data.callId, pending.callId); assert.equal(decision?.data.outcome, 'allowed-once');
        }
        pending = undefined; ++control.submitted;
        if (control.loseReply) throw new Error('controlled lost reply after dispatch');
        if (control.uncertainEnter) return { ...result, status: 'unknown', inputStopped: false };
        if (control.clickNavigation) {
          native.navigate(result.sourceId, { url: 'https://example.test/results?q=Test',
            documentId: 'document-result', text: 'New result page' });
          return { ...result, status: 'document-changed', changeKind: 'new-document' };
        }
        return { ...result, status: 'applied' };
      }
      default: assert.fail('Unexpected controlled Native operation');
    }
  } });
  native.addTab({ tabId: 'A', text: 'Shared form context '.repeat(500) });
  const host = await startAssistantHost({ dataRoot: root, browserContext: native.browser,
    model: { provider: 'fixture-only', model: 'fixture' }, skills: false, contextualTitles: false,
    prepare(ctx) {
      ctx.inject(['llm'], child => { child.llm.registerAdapter(['fixture-only'], model); });
      ctx.on('agent/created', ({ agent }) => {
        const session = agent.session as unknown as { append(...args: unknown[]): unknown }, append = session.append;
        session.append = function(...args) {
          if (control.failDecision && args[0] === 'approval/decided') throw new Error('controlled durable decision failure');
          return Reflect.apply(append, this, args);
        };
        return undefined;
      });
    } });
  native.browser.configureSessions({ createSession: async () => (await host.sessionController.create({})).sessionId, verifySession: async () => {} });
  const surface = await native.open(), bridge = createAssistantHttpBridge(host, { browser: native.browser });
  const httpOptions = { token: surface.token, baseURL: 'http://127.0.0.1', fetch: async (input: string | URL | Request, init?: RequestInit) => {
    if (typeof init?.body === 'string') httpBodies.push(init.body);
    return bridge.handle(new Request(input, init), surface.id);
  } };
  const http = await createAssistantHttpTransport(httpOptions), other = await createAssistantHttpTransport(httpOptions);
  const state = await http.browserState() as { sessionId: string; selectionKey: string }; await other.browserState();
  const client = await createTestClient(http.transport, publishedClientModules());
  await waitFor(client.connection.generation, value => value !== undefined); await client.sessions.refresh();
  const reference = client.sessions.retain(state.sessionId as SessionId, { source: 'assistantView' }), binding = await reference.ready;
  events = () => host.agents.get(state.sessionId as SessionId)!.session.snapshotEvents();
  t.after(async () => { control.enterDispatchGate?.resume(); control.activationGate?.release.resolve(); reference.release(); await client.dispose(); await http.dispose(); await other.dispose(); await bridge.dispose(); await host.fiber.dispose(); await native.close(); await rm(root, { recursive: true, force: true }); });
  let turn = 0, version = 0;
  const submissions = new Map<number, string>();
  const send = async (actions: boolean | 'enter' | 'close' | 'activate' | 'activate-owned' | 'activate-owned-click' | 'activate-shared-submit' | 'return-shared-submit' = true,
    following: typeof model.queue = []) => {
    const openOwned = actions === 'activate-owned' || actions === 'activate-owned-click';
    const currentTurn = ++turn, text = actions === 'enter' ? '请在当前输入框按一次回车。' : actions === 'close' ? '打开背景草稿页，检查后关闭它。' : actions === 'activate' ? '切到共享的表单页让我看。' : openOwned ? '打开草稿页，然后切过去确认内容。' : actions ? '请提交这份普通表单' : '共享着表单，但只回答六乘七';
    if (actions === 'enter') model.queue.push({ name: 'browser_observe', args: { source_id: 'A' } },
      { name: 'browser_press_enter', args: { source_id: 'A', ref, node_id: 7 } });
    else if (actions === 'close') model.queue.push({ name: 'browser_observe', args: { source_id: 'A' } },
      { name: 'browser_open_tab', args: { source_id: 'A', url: 'https://example.test/draft' } },
      { name: 'browser_close_tab', args: { source_id: `work-${created + 1}` } });
    else if (actions === 'activate') model.queue.push({ name: 'browser_observe', args: { source_id: 'A' } },
      { name: 'browser_activate_tab', args: { source_id: 'A' } });
    else if (openOwned) {
      const work = `work-${created + 1}`;
      model.queue.push({ name: 'browser_observe', args: { source_id: 'A' } },
        { name: 'browser_open_tab', args: { source_id: 'A', url: 'https://example.test/draft' } },
        { name: 'browser_observe', args: { source_id: work } },
        { name: 'browser_activate_tab', args: { source_id: work } },
        { name: 'browser_observe', args: { source_id: work } });
      if (actions === 'activate-owned-click') model.queue.push(
        { name: 'browser_action', args: { source_id: work, operation: 'click', ref, node_id: 8 } },
        { name: 'browser_observe', args: { source_id: work } },
        { name: 'browser_action', args: { source_id: work, operation: 'click', ref, node_id: 7 } });
    }
    else if (actions === 'activate-shared-submit' || actions === 'return-shared-submit') {
      const target = actions === 'return-shared-submit' ? 'A' : 'B';
      model.queue.push({ name: 'browser_observe', args: { source_id: 'B' } },
        { name: 'browser_activate_tab', args: { source_id: 'B' } });
      if (target === 'A') model.queue.push({ name: 'browser_observe', args: { source_id: 'A' } },
        { name: 'browser_activate_tab', args: { source_id: 'A' } });
      model.queue.push({ name: 'browser_observe', args: { source_id: target } },
        { name: 'browser_action', args: { source_id: target, operation: 'click', ref, node_id: 7 } });
    }
    else if (actions) model.queue.push({ name: 'browser_observe', args: { source_id: 'A' } },
      { name: 'browser_action', args: { source_id: 'A', operation: 'click', ref, node_id: 7 } });
    model.queue.push(...following);
    const submission = binding.session.beginSubmission({ mode: 'queue', text, attachments: [] });
    submissions.set(currentTurn, submission.requestId);
    const selected = await native.browser.state(surface.id);
    assert.equal(selected.sessionId,state.sessionId);
    assert.ok(selected.selectionKey);
    http.rememberSubmissionSelection(submission.requestId, selected.selectionKey);
    assert.equal((await binding.session.prompt([{ type: 'text', text }], 'queue', undefined, submission.requestId)).ok, true);
    return currentTurn;
  };
  const ended = async (currentTurn: number) => {
    try { await waitFor(binding.eventSource, () => events().some(event => event.type === 'turn/end' && event.data.turn === currentTurn)); }
    catch { throw new Error(`No terminal for turn ${currentTurn}; approvals=${JSON.stringify(events().filter(event => event.type.startsWith('approval/')).map(event => ({ type: event.type, id: event.data.id, outcome: event.data.outcome })))}`); }
    await waitFor(binding.session, value => !value.running);
  };
  const question = async () => {
    for (;;) {
      const next = await http.watchActionApprovals(version, AbortSignal.timeout(12_000)); version = next.version;
      if (next.pending) return next.pending;
    }
  };
  const ops = () => native.requests.filter(packet => packet.method === 'context/action').map(packet => packet.payload.query.operation);
  const requestId = (currentTurn: number) => { const id = submissions.get(currentTurn); assert.ok(id); return id; };
  const endedWithoutActivationApproval = async (currentTurn: number) => {
    await waitFor(binding.eventSource, () => events().some(event => event.type === 'turn/end' && event.data.turn === currentTurn)
      || events().some(event => event.type === 'approval/asked' && event.data.toolName === 'aegis.browser-activate-tab'));
    assert.equal(events().some(event => event.type === 'approval/asked' && event.data.toolName === 'aegis.browser-activate-tab'), false);
    await ended(currentTurn);
  };
  return { control, model, native, http, other, binding, state, events, send, ended, endedWithoutActivationApproval,
    question, ops, requestId, challenges, httpBodies, enterGateReady: enterGateReady.promise, pendingActivation: () => pendingActivation };
}

for (const [method, destination, automaticObservation] of [
  ['GET', 'https://example.test/results', true],
  ['GET', 'https://other.test/results', false],
  ['POST', 'https://example.test/results', false],
] as const) {
  test(`an approved ${method} click to ${destination} only hands off a same-origin GET observation`, { timeout: 30_000 }, async t => {
    const s = await setup(t);
    s.control.clickNavigation = { method, destination };
    const approval = s.question(), turn = await s.send();
    const question = await approval;
    assert.deepEqual(question.submissionPreview, { ...preview, method, destination });
    assert.deepEqual(s.ops(), ['observe', 'click', 'prepare-submit']);
    // A schema is discoverable before observing; only the same-origin GET path supplies the new ref.
    // The other paths must reject this exact proposal before any Native input.
    s.model.queue.push({ name: 'browser_action',
      args: { source_id: 'A', operation: 'click', ref: refreshedRef, node_id: 12 } });
    await s.http.answerActionApproval(question, 'allowed-once');
    await s.ended(turn);
    assert.equal(s.control.submitted, 1);
    assert.deepEqual(s.ops().slice(0, 4), ['observe', 'click', 'prepare-submit', 'approved-submit']);
    const generation = s.model.calls[2];
    assert.ok(generation, 'the original turn continues on the result page');
    assert.equal(s.events().findLast(event => event.type === 'turn/end')?.data.reason.kind, 'completed');
    assert.ok(JSON.stringify(generation.messages).includes('New result page'));
    assert.ok(generation.tools?.some(tool => tool.name === 'browser_observe'));
    assert.equal(generation.tools?.some(tool => tool.name === 'browser_action'), true,
      'supported schema discovery is independent of the observation required for dispatch');
    const context = generation.messages.findLast(message => String(message.source?.kind) === 'runtime-context');
    assert.equal(JSON.stringify(context?.content ?? []).includes(refreshedRef), automaticObservation);
    assert.equal(JSON.stringify(context?.content ?? []).includes('Result detail'), automaticObservation);
    const operations = s.native.requests.filter(entry => entry.method === 'context/action');
    assert.deepEqual(operations.slice(4).map(entry => [entry.payload.query.operation, entry.payload.document.documentId]),
      automaticObservation ? [['observe', 'document-result'], ['click', 'document-result'], ['observe', 'document-result']] : []);
    if (!automaticObservation) {
      const proposed = s.events().find(event => event.type === 'tool/call' && event.data.name === 'browser_action'
        && JSON.parse(event.data.arguments).node_id === 12);
      assert.ok(proposed, 'the negative must exercise the visible schema rather than skip the call');
      const rejected = s.events().find(event => event.type === 'tool/result' && event.data.step === proposed.data.step
        && event.data.message.toolCallId === proposed.data.callId);
      assert.equal(rejected?.data.message.isError, true);
      assert.equal(rejected?.data.error?.code, 'observation-required');
      assert.match(rejected?.data.message.content[0].text ?? '', /browser_observe.*同一 source_id/);
    }
    await assert.rejects(s.http.answerActionApproval(question, 'allowed-once'));
  });
}

for (const method of ['GET', 'ENTER'] as const) {
  test(`ordinary ${method} Enter uses the live CU grant without another approval or a fabricated decision`, {timeout: 30_000}, async t => {
    const s = await setup(t);
    s.control.expectControlGrant = true;
    s.control.enterReadback = true;
    s.control.enterViewportMoves = true;
    s.control.enterPreviewMethod = method;
    await s.http.watchActionApprovals(0, AbortSignal.timeout(5000));
    const turn = await s.send('enter');
    await waitFor(s.binding.eventSource, () => s.events().some(e => e.type === 'approval/asked' || e.type === 'turn/end'));
    assert.equal(s.events().filter(e => e.type === 'approval/asked').length, 0,
      'an existing Native CU grant must cover an ordinary Enter');
    await s.ended(turn);
    assert.equal(s.control.submitted, 1);
    assert.deepEqual(s.ops(), ['observe', 'prepare-enter', 'approved-submit', 'observe']);
    assert.equal(s.challenges.length, 1, 'Native still prepares and consumes one exact input challenge');
    const receipt = JSON.parse(s.events().findLast(e => e.type === 'tool/result')!.data.message.content[0].text);
    assert.equal(receipt.operationPermission, 'session');
    assert.equal(Object.hasOwn(receipt, 'approvalOutcome'), false, 'no new approval was requested or decided');
    assert.equal(receipt.nextObservation.ref, refreshedRef);
    assert.equal(receipt.visibleChange, 'observed');
    assert.match(receipt.submissionResult, /not-established-by-enter/);
  });
}

test('a task CU grant covers ordinary Enter and expires normally after that task', {timeout: 30_000}, async t => {
  const s = await setup(t, undefined, false);
  s.control.expectControlGrant = true;
  s.control.enterReadback = true;
  s.control.enterPreviewMethod = 'ENTER';
  const pending = s.question(), turn = await s.send('enter');
  const question = await pending;
  assert.equal(question.submissionPreview, undefined);
  await s.http.answerActionApproval(question, 'allowed-once', 'task');
  await waitFor(s.binding.eventSource, () => s.events().some(e => e.type === 'turn/end')
    || s.events().filter(e => e.type === 'approval/asked').length > 1);
  assert.equal(s.events().filter(e => e.type === 'approval/asked').length, 1);
  await s.ended(turn);
  assert.equal(s.control.submitted, 1);
  const receipt = JSON.parse(s.events().findLast(e => e.type === 'tool/result')!.data.message.content[0].text);
  assert.equal(receipt.operationPermission, 'task');
  assert.equal(Object.hasOwn(receipt, 'approvalOutcome'), false);
  assert.equal((await s.http.actionPermission(s.state.sessionId, 'state') as {allowed: boolean}).allowed, false);
});

test('ordinary Enter with an unknown outcome neither repeats input nor continues stale page work', {timeout: 30_000}, async t => {
  const s = await setup(t);
  s.control.expectControlGrant = true;
  s.control.enterPreviewMethod = 'ENTER';
  s.control.uncertainEnter = true;
  s.control.enterReadback = true;
  const turn = await s.send('enter');
  await s.ended(turn);
  assert.deepEqual(s.ops(), ['observe', 'prepare-enter', 'approved-submit']);
  assert.equal(s.control.submitted, 1);
  assert.equal(s.events().some(e => e.type === 'approval/asked'), false);
  const receipt = JSON.parse(s.events().findLast(e => e.type === 'tool/result')!.data.message.content[0].text);
  assert.equal(receipt.status, 'unknown');
  assert.equal(receipt.inputStopped, false);
  assert.equal(receipt.nextObservation, undefined);
  assert.equal(s.events().findLast(e => e.type === 'turn/end')!.data.reason.kind, 'completed');
  assert.equal(s.model.calls.length, 3);
  assert.equal(s.native.browser.pageToolsAvailable(s.state.sessionId!),false,'this fixture has no negotiated ordinary body reader');
  assert.equal(s.model.calls.at(-1)!.tools?.some(tool=>tool.name==='browser_press_enter'),false);
  const followup = await s.send(false);
  await s.ended(followup);
  assert.equal(s.events().findLast(e => e.type === 'turn/end' && e.data.turn === followup)!.data.reason.kind, 'completed');
  assert.ok(s.events().some(e => e.type === 'assistant/message' && e.data.turn === followup
    && e.data.message.content.some((block: {type: string; text?: string}) => block.type === 'text' && block.text === '42')));
  assert.deepEqual(s.ops(), ['observe', 'prepare-enter', 'approved-submit']);
});

for (const interruption of ['stop', 'revoke'] as const) {
  test(`ordinary Enter cannot dispatch after ${interruption} during its prepared preflight`, {timeout: 30_000}, async t => {
    const s = await setup(t);
    s.control.expectControlGrant = true;
    s.control.enterPreviewMethod = 'ENTER';
    s.control.pauseEnterDispatch = true;
    const turn = await s.send('enter');
    const gate = await s.enterGateReady;
    await gate.entered;
    assert.equal(s.control.submitted, 0);
    if (interruption === 'stop') assert.equal((await s.binding.session.cancel()).ok, true);
    else await s.http.actionPermission(s.state.sessionId, 'revoke');
    gate.resume();
    await s.ended(turn);
    assert.equal(s.control.submitted, 0);
    assert.equal(s.ops().includes('approved-submit'), false);
    assert.equal(s.events().some(e => e.type === 'approval/asked'), false);
    assert.equal(s.challenges.length, 1);
  });
}

for (const [decision, hasFreshObservation, viewportMoves, previewMethod] of [
  ['allowed-once', true, false, 'POST'], ['allowed-once', true, true, 'POST'],
  ['allowed-once', false, false, 'POST'],
  ['rejected', false, false, 'POST'], ['cancelled', false, false, 'POST'],
] as const) {
  test(`an Enter request dispatches only on this card's allowed-once decision (${decision}, ${previewMethod}, fresh observation ${hasFreshObservation}, viewport change ${viewportMoves})`, { timeout: 30_000 }, async t => {
    const s = await setup(t);
    s.control.enterReadback = hasFreshObservation;
    s.control.enterViewportMoves = viewportMoves;
    s.control.enterPreviewMethod = previewMethod;
    const approval = s.question();
    const turn = await s.send('enter');
    const question = await approval;
    assert.deepEqual(question.submissionPreview, { ...preview, trigger: 'enter', method: previewMethod });
    assert.deepEqual(s.ops(), ['observe', 'prepare-enter']);
    assert.equal(s.control.submitted, 0);
    await s.http.answerActionApproval(question, decision);
    await s.ended(turn);
    const dispatched = decision === 'allowed-once' ? 1 : 0;
    assert.equal(s.control.submitted, dispatched);
    assert.equal(s.ops().filter(op => op === 'approved-submit').length, dispatched);
    assert.equal(s.ops().filter(op => op === 'observe').length, 1 + dispatched);
    const reply = JSON.parse(s.events().findLast(event => event.type === 'tool/result')!.data.message.content[0].text);
    assert.equal(reply.nextObservation?.ref, hasFreshObservation ? refreshedRef : undefined);
    if (dispatched) {
      assert.match(reply.submissionResult, /not-established-by-enter/);
      assert.equal(reply.visibleChange, hasFreshObservation ? viewportMoves ? 'observed' : 'not-observed' : undefined);
      assert.equal(reply.pageTransition, hasFreshObservation ? 'same-document-and-url-at-observation' : undefined);
      if (hasFreshObservation) {
        assert.equal(reply.nextObservation.documentId, reply.documentId);
        assert.equal(reply.nextObservation.url, reply.url);
        assert.match(reply.correction, /nextObservation/);
        assert.match(reply.correction, /不要重复回车或换入口重复/);
        assert.equal(/只读检索/.test(reply.correction), previewMethod !== 'POST');
      }
      assert.equal(reply.documentObservationRequired, hasFreshObservation ? undefined : true);
      assert.equal(Object.hasOwn(reply, 'ref'), false);
    } else {
      assert.equal(reply.pageTransition, undefined);
      assert.equal(reply.correction, undefined);
    }
    assert.deepEqual(s.ops(), dispatched ? ['observe', 'prepare-enter', 'approved-submit', 'observe']
      : ['observe', 'prepare-enter', ...decision === 'rejected' ? ['discard-submit'] : []]);
    if (decision === 'cancelled') assert.ok(s.native.requests.some(row => row.method === 'context/action-end'));
    await assert.rejects(s.http.answerActionApproval(question, 'allowed-once'));
  });
}

test('approved Enter with an unknown stop outcome never reads a continuation or retries', { timeout: 30_000 }, async t => {
  const s = await setup(t);
  s.control.uncertainEnter = true;
  s.control.enterReadback = true;
  const approval = s.question(), turn = await s.send('enter');
  await s.http.answerActionApproval(await approval, 'allowed-once');
  await s.ended(turn);
  assert.equal(s.control.submitted, 1);
  assert.deepEqual(s.ops(), ['observe', 'prepare-enter', 'approved-submit']);
  const reply = JSON.parse(s.events().findLast(event => event.type === 'tool/result')!.data.message.content[0].text);
  assert.equal(reply.status, 'unknown');
  assert.equal(reply.inputStopped, false);
  assert.equal(reply.pageTransition, undefined);
  assert.equal(reply.nextObservation, undefined);
  assert.equal(reply.correction, undefined);
});

test('same-page GET Enter returns actionable controls with a fresh ref and allows a later full observation', { timeout: 30_000 }, async t => {
  const s = await setup(t);
  s.control.enterReadback = true;
  s.control.enterViewportMoves = true;
  s.control.reread = 'changed';
  s.control.enterPreviewMethod = 'GET';
  s.control.visibleRecoveryControls = true;
  s.control.expectControlGrant = true;
  const approval = s.question();
  const turn = await s.send('enter', [
    { name: 'browser_action', args: { source_id: 'A', operation: 'click', ref: refreshedRef, node_id: 9 } },
    { name: 'browser_observe', args: { source_id: 'A' } },
  ]);
  const followup = await approval;
  assert.equal(followup.requestId, s.requestId(turn));
  assert.equal(followup.submissionPreview?.method, 'POST');
  assert.equal(s.events().filter(e => e.type === 'approval/asked').length, 1, 'only the later POST click asks');
  assert.equal(s.control.submitted, 1, 'a later click has its own approval and has not dispatched');
  await s.http.answerActionApproval(followup, 'rejected');
  await s.ended(turn);

  const replies = s.events().filter(event => event.type === 'tool/result')
    .map(event => JSON.parse(event.data.message.content[0].text));
  const enter = replies.find(receipt => receipt.submissionDispatch === 'attempted');
  assert.equal(enter.nextObservation.observationScope, 'visible-actionable-controls');
  assert.equal(enter.nextObservation.ref, refreshedRef);
  assert.equal(enter.nextObservation.documentId, enter.documentId);
  assert.deepEqual(enter.nextObservation.nodes.map((node: { node_id: number }) => node.node_id), [7, 9]);
  assert.equal(enter.nextObservation.nodes[1].label, 'Search records');
  assert.equal(enter.nextObservation.nodes[1].control_kind, 'submit-button');
  assert.match(enter.submissionResult, /not-established-by-enter/);
  assert.equal(replies.find(receipt => receipt.status === 'submission-rejected')?.submissionDispatch, 'not-sent');

  const full = replies.at(-1);
  assert.equal(full.ref, repeatedRef);
  assert.equal(full.observationScope, 'viewport-with-unknown-geometry-and-ancestors');
  assert.equal(full.nodes[0].label, 'Later change');
  assert.equal(full.nodes.length, 36);
  assert.deepEqual(s.ops(), ['observe', 'prepare-enter', 'approved-submit', 'observe', 'click', 'prepare-submit', 'discard-submit', 'observe']);
});

test('same-page POST Enter retains the full observation even when visible controls could be summarized', { timeout: 30_000 }, async t => {
  const s = await setup(t);
  s.control.enterReadback = true;
  s.control.reread = 'same';
  s.control.visibleRecoveryControls = true;
  const approval = s.question();
  const turn = await s.send('enter');
  const question = await approval;
  assert.equal(question.submissionPreview?.method, 'POST');
  await s.http.answerActionApproval(question, 'allowed-once');
  await s.ended(turn);

  const receipt = JSON.parse(s.events().findLast(event => event.type === 'tool/result')!.data.message.content[0].text);
  assert.equal(receipt.nextObservation.observationScope, 'viewport-with-unknown-geometry-and-ancestors');
  assert.equal(receipt.nextObservation.ref, refreshedRef);
  assert.equal(receipt.nextObservation.nodes.length, 36);
  assert.deepEqual(s.ops(), ['observe', 'prepare-enter', 'approved-submit', 'observe']);
});

for (const reread of ['same', 'changed'] as const) {
  test(`a later ${reread} observation preserves the approved Enter receipt and projects current page facts`, { timeout: 30_000 }, async t => {
    const s = await setup(t);
    s.control.enterReadback = true;
    s.control.enterViewportMoves = true;
    s.control.reread = reread;
    const approval = s.question(), turn = await s.send('enter');
    const question = await approval;
    s.model.queue.push({ name: 'browser_observe', args: { source_id: 'A' } });
    await s.http.answerActionApproval(question, 'allowed-once');
    await s.ended(turn);
    assert.deepEqual(s.ops(), ['observe', 'prepare-enter', 'approved-submit', 'observe', 'observe']);
    const readBody = (message: { content: readonly { type: string; text?: string }[] }) =>
      JSON.parse(message.content.find(block => block.type === 'text')!.text!);
    const journal = s.events().filter(event => event.type === 'tool/result').map(event => readBody(event.data.message));
    const original = journal.find(receipt => receipt.submissionDispatch === 'attempted');
    assert.equal(original.nextObservation.ref, refreshedRef);
    assert.equal(original.nextObservation.nodes.length, 32);
    const projected = s.model.calls.at(-1)!.messages.flatMap(message =>
      message.role === 'tool' ? [readBody(message as Parameters<typeof readBody>[0])] : []);
    const old = projected.find(receipt => receipt.submissionDispatch === 'attempted');
    const latest = projected.at(-1);
    const { nextObservation: _originalView, ...originalFacts } = original;
    const { nextObservation, ...projectedFacts } = old;
    assert.deepEqual(projectedFacts, originalFacts);
    assert.equal(latest.ref, repeatedRef);
    assert.equal(latest.nodes.length, 32);
    if (reread === 'same') {
      assert.equal(nextObservation.status, 'historical-duplicate');
      assert.equal(nextObservation.ref, undefined);
      assert.equal(nextObservation.nodes, undefined);
    } else {
      assert.deepEqual(nextObservation, original.nextObservation);
      assert.equal(latest.nodes[0].label, 'Later change');
    }
  });
}

test('a rejected submission preview leaves the original task usable without dispatch or approval', { timeout: 30_000 }, async t => {
  const s = await setup(t);
  s.control.previewUnavailable = true;
  await s.ended(await s.send());
  assert.deepEqual(s.ops(), ['observe', 'click', 'prepare-submit', 'observe']);
  assert.equal(s.control.submitted, 0);
  assert.equal(s.challenges.length, 0);
  assert.equal(s.events().some(event => event.type === 'approval/asked'), false);
  const message = s.events().findLast(event => event.type === 'tool/result')?.data.message;
  assert.equal(message?.isError, false);
  const receipt = JSON.parse(message.content[0].text);
  assert.equal(receipt.status, 'submission-unavailable');
  assert.equal(receipt.operationDispatched, false);
  assert.equal(receipt.nextObservation.ref, refreshedRef);
  assert.equal(receipt.nextObservation.sourceId, 'A');
  assert.ok(s.events().some(event => event.type === 'assistant/message' && JSON.stringify(event.data).includes('42')));
});

test('a newly created work tab becomes visible in its inherited source conversation without moving the original DSH request', { timeout: 30_000 }, async t => {
  const s = await setup(t);
  const turn = await s.send('activate-owned'); await s.endedWithoutActivationApproval(turn);
  const visible = await s.http.browserState() as { activeTabId: string; sessionId: string; tabs: { tabId: string; shared: boolean }[] };
  assert.equal(visible.activeTabId, 'work-1');
  assert.equal(visible.sessionId, s.state.sessionId, 'the exact task opener CID is inherited, not a new conversation');
  assert.deepEqual(visible.tabs.map(tab => [tab.tabId, tab.shared]), [['A', true], ['work-1', true]],
    'only the real task-created tab joins the original sharing set after confirmed task end');
  const operations = s.native.requests.filter(row => row.method === 'context/action');
  assert.deepEqual(operations.map(row => [row.payload.query.operation, row.payload.document.tabId]),
    [['observe', 'A'], ['open-tab', 'A'], ['observe', 'work-1'], ['prepare-activate-tab', 'work-1'], ['approved-activate-tab', 'work-1'], ['observe', 'work-1']]);
  assert.ok(operations.every(row => row.payload.requestId === s.requestId(turn) && row.payload.sessionId === s.state.sessionId));
  assert.deepEqual(s.events().filter(event => event.type === 'approval/asked'), []);
});

for (const version of [NATIVE_CLICK_TAB_CREATION_VERSION, NATIVE_ACTION_VERSION]) {
  test(`a created tab dispatches ordinary clicks only to the supported Native version ${version}`, { timeout: 30_000 }, async t => {
    const s = await setup(t, version);
    const turn = await s.send('activate-owned-click'); await s.endedWithoutActivationApproval(turn);
    const queries = s.native.requests.filter(row => row.method === 'context/action');
    const clicks = queries.filter(row => row.payload.query.operation === 'click');
    assert.deepEqual(clicks.map(row => [row.payload.document.tabId, row.payload.query.nodeId]),
      version === NATIVE_ACTION_VERSION ? [['work-1', 8], ['work-1', 7]] : []);
    assert.ok(queries.every(row => row.payload.requestId === s.requestId(turn) && row.payload.sessionId === s.state.sessionId));
    assert.equal(queries.some(row => row.payload.query.operation === 'prepare-submit'), false);
    assert.deepEqual(s.events().filter(event => event.type === 'approval/asked'), []);
  });
}

for (const mode of ['approve', 'leave', 'return'] as const) test(
  `a shared tab keeps the original submission owner on ${mode}`, { timeout: 30_000 }, async t => {
  const s = await setup(t);
  const b = s.native.addTab({ tabId: 'B', bindingSessionId: 'independent-B', text: 'Shared form B' });
  await s.http.setBrowserSharing(s.state.sessionId, 'B', true, s.state.selectionKey);
  if (mode === 'approve') s.model.queue.push(
    { name: 'browser_observe', args: { source_id: 'A' } },
    { name: 'browser_activate_tab', args: { source_id: 'B' } });
  const approval = s.question();
  const turn = await s.send(mode === 'return' ? 'return-shared-submit' : 'activate-shared-submit');
  const q = await approval;
  assert.ok(q.submissionPreview, 'ordinary activation must not insert an approval before the real submission');
  assert.equal(q.tabActivationPreview, undefined);
  assert.equal(q.sessionId, s.state.sessionId); assert.equal(q.requestId, s.requestId(turn));
  assert.deepEqual(q.approvalPage, mode === 'return'
    ? { tabId: 'A', documentId: 'document-A' } : { tabId: 'B', documentId: b.tab.record.documentId });
  const commands = s.native.requests.filter(row => row.method === 'context/action');
  const firstClick = commands.findIndex(row => row.payload.query.operation === 'click');
  const preparation = commands.slice(0, firstClick).map(row => [row.payload.query.operation, row.payload.document.tabId]);
  const expectedPreparation = [['observe', 'B'], ['observe', 'B'], ['prepare-activate-tab', 'B'], ['approved-activate-tab', 'B']];
  if (mode === 'approve') {
    expectedPreparation.unshift(['observe', 'A']);
    const proposed = s.events().find(event => event.type === 'tool/call' && event.data.name === 'browser_activate_tab'
      && JSON.parse(event.data.arguments).source_id === 'B');
    assert.ok(proposed);
    const unobserved = s.events().find(event => event.type === 'tool/result' && event.data.step === proposed.data.step
      && event.data.message.toolCallId === proposed.data.callId);
    assert.equal(unobserved?.data.message.isError, true);
    assert.equal(unobserved?.data.error?.code, 'observation-required');
    assert.match(unobserved?.data.message.content[0].text ?? '', /先用 browser_observe 观察同一 source_id 的目标标签/);
    const observedB = s.events().find(event => event.type === 'tool/call' && event.data.name === 'browser_observe'
      && JSON.parse(event.data.arguments).source_id === 'B');
    assert.ok(observedB && unobserved && unobserved.seq < observedB.seq,
      'the unobserved proposal is rejected before the actual target observation');
  }
  if (mode === 'return') expectedPreparation.push(['observe', 'A'], ['prepare-activate-tab', 'A'], ['approved-activate-tab', 'A']);
  expectedPreparation.push(['observe', mode === 'return' ? 'A' : 'B']);
  assert.deepEqual(preparation, expectedPreparation);
  assert.ok(commands.every(row => row.payload.requestId === s.requestId(turn) && row.payload.sessionId === s.state.sessionId));
  assert.deepEqual(s.events().filter(event => event.type === 'approval/asked').map(event => event.data.toolName), ['aegis.browser-submit']);
  assert.equal(s.control.submitted, 0);
  const visible = await s.http.browserState() as { sessionId: string; activeTabId: string };
  assert.equal(visible.sessionId, mode === 'return' ? s.state.sessionId : 'independent-B');
  assert.equal(visible.activeTabId, mode === 'return' ? 'A' : 'B');
  await assert.rejects(s.other.answerActionApproval(q, 'allowed-once'));
  if (mode === 'leave') {
    s.native.addTab({ tabId: 'C', bindingSessionId: 'independent-C', url: b.tab.record.url, activate: true });
    await s.ended(turn);
    await assert.rejects(s.http.answerActionApproval(q, 'allowed-once'));
    assert.equal(s.control.submitted, 0);
    assert.ok(!s.ops().includes('approved-submit'));
    return;
  }
  await s.http.answerActionApproval(q, 'allowed-once'); await s.ended(turn);
  assert.equal(s.control.submitted, 1);
  assert.deepEqual(s.native.requests.filter(row => row.method === 'context/action' && row.payload.query.operation === 'approved-submit')
    .map(row => [row.payload.sessionId, row.payload.requestId, row.payload.document.tabId]),
    [[s.state.sessionId, s.requestId(turn), mode === 'return' ? 'A' : 'B']]);
});

test('visible activation consumes the Native challenge under an existing CU grant without another approval', { timeout: 30_000 }, async t => {
  const s = await setup(t);
  s.model.queue.push({ name: 'browser_activate_tab', args: { source_id: 'A' } });
  const turn = await s.send('activate'); await s.endedWithoutActivationApproval(turn);
  assert.deepEqual(s.ops(), ['observe', 'prepare-activate-tab', 'approved-activate-tab']);
  assert.ok(!s.model.calls[0]?.tools?.some(tool => tool.name === 'browser_switch_tab'));
  assert.ok(s.model.calls[0]?.tools?.some(tool => tool.name === 'browser_activate_tab'),
    'a discoverable schema is not authorization to skip observing the target');
  assert.ok(s.model.calls[2]?.tools?.some(tool => tool.name === 'browser_activate_tab'));
  const firstRefusal = s.events().find(event => event.type === 'tool/result' && event.data.turn === turn && event.data.message.isError);
  assert.equal(firstRefusal?.data.error?.code, 'observation-required');
  assert.match(firstRefusal?.data.message.content[0].text ?? '', /browser_observe.*同一 source_id/);
  assert.equal(s.control.activated, 1); assert.equal(s.control.activationDiscarded, 0);
  assert.deepEqual(s.events().filter(event => event.type === 'approval/asked'), []);
  const nextFirstStep = s.model.calls.length, beforeNext = s.native.requests.length;
  s.model.queue.push({ name: 'browser_activate_tab', args: { source_id: 'A' } });
  const next = await s.send('activate'); await s.endedWithoutActivationApproval(next);
  assert.ok(s.model.calls[nextFirstStep]?.tools?.some(tool => tool.name === 'browser_activate_tab'));
  const nextRefusal = s.events().find(event => event.type === 'tool/result' && event.data.turn === next && event.data.message.isError);
  assert.equal(nextRefusal?.data.error?.code, 'observation-required',
    'the earlier RID observation cannot authorize this new request, even for the same document');
  assert.deepEqual(s.native.requests.slice(beforeNext).filter(row => row.method === 'context/action')
    .map(row => row.payload.query.operation), ['observe', 'prepare-activate-tab', 'approved-activate-tab'],
  'no preparation or activation is dispatched before this RID supplies its own fresh observation');
  assert.equal(s.control.activated, 2);
  const result = s.events().findLast(event => event.type === 'tool/result');
  assert.equal(result?.data.message.isError, false);
  const receipt = JSON.parse(result!.data.message.content[0].text);
  assert.equal(receipt.status, 'applied'); assert.equal(receipt.inputStopped, true);
  assert.deepEqual(receipt.view, { active: true, rootScroller: null });
  for (const challenge of s.challenges) {
    assert.ok(!JSON.stringify(s.events()).includes(challenge));
    assert.ok(!JSON.stringify(s.model.calls).includes(challenge));
    assert.ok(s.httpBodies.every(body => !body.includes(challenge)));
  }
  const before = s.ops(); await s.ended(await s.send(false)); assert.deepEqual(s.ops(), before);
});

for (const grantScope of ['task', 'session'] as const) test(
  `a real ${grantScope} CU approval suffices for activation without a fabricated second decision`, { timeout: 30_000 }, async t => {
  const s = await setup(t, undefined, false);
  const waiting = s.question(), turn = await s.send('activate'), q = await waiting;
  assert.equal(q.tabActivationPreview, undefined); assert.equal(s.control.activated, 0);
  assert.deepEqual(s.ops(), [], 'no observation or activation is dispatched without the first CU grant');
  await s.http.answerActionApproval(q, 'allowed-once', grantScope);
  await s.endedWithoutActivationApproval(turn);
  assert.equal(s.control.activated, 1);
  const asked = s.events().filter(event => event.type === 'approval/asked');
  assert.deepEqual(asked.map(event => event.data.toolName), ['aegis.browser-control']);
  assert.deepEqual(s.events().filter(event => event.type === 'approval/decided').map(event => [event.data.id, event.data.outcome]),
    [[asked[0]!.data.id, 'allowed-once']]);
  const grant = s.native.requests.find(row => row.method === 'context/action-permission' && row.payload.operation === 'grant')!;
  assert.equal(grant.payload.scope, grantScope); assert.equal(grant.payload.sessionId, s.state.sessionId);
  assert.equal(grant.payload.requestId, s.requestId(turn));
  const permission = await s.http.actionPermission(s.state.sessionId, 'state') as { allowed: boolean; scope: string };
  assert.equal(permission.allowed, grantScope === 'session');
  assert.equal(permission.scope, grantScope === 'session' ? 'session' : 'none');
});

test('denying the initial CU grant never prepares or applies ordinary activation', { timeout: 30_000 }, async t => {
  const s = await setup(t, undefined, false);
  const waiting = s.question(), turn = await s.send('activate'), q = await waiting;
  await s.http.answerActionApproval(q, 'rejected'); await s.ended(turn);
  assert.equal(s.control.activated, 0); assert.deepEqual(s.ops(), []);
  assert.deepEqual(s.events().filter(event => event.type === 'approval/asked').map(event => event.data.toolName), ['aegis.browser-control']);
});

for (const authority of ['missing', 'void'] as const) test(
  `ordinary activation fails closed when the CU authority returns ${authority} evidence`, { timeout: 30_000 }, async t => {
  const s = await setup(t);
  const provider: BrowserContextProvider = s.native.browser;
  const authorize = s.native.browser.authorizeActions.bind(s.native.browser);
  let calls = 0;
  provider.authorizeActions = async (...args) => {
    if (++calls > 1) return undefined;
    const permission = await authorize(...args);
    // The first observation has a real grant; only the later activation loses its authority seam.
    if (authority === 'missing') Object.defineProperty(provider, 'authorizeActions', { value: undefined, configurable: true });
    return permission;
  };
  const turn = await s.send('activate'); await s.endedWithoutActivationApproval(turn);
  assert.deepEqual(s.ops(), ['observe']);
  assert.equal(s.control.activated, 0); assert.equal(s.challenges.length, 0);
  const result = s.events().findLast(event => event.type === 'tool/result');
  assert.equal(result?.data.message.isError, true);
  assert.match(result?.data.message.content[0].text ?? '', /没有已确认的网页操作许可/);
  assert.deepEqual(s.events().filter(event => event.type === 'approval/asked'), []);
});

for (const interruption of ['revoke', 'cancel', 'native-aba'] as const) test(
  `a ${interruption} while activation preparation is in flight prevents consuming its challenge`, { timeout: 30_000 }, async t => {
  const s = await setup(t);
  const gate = { entered: Promise.withResolvers<void>(), release: Promise.withResolvers<void>() }; s.control.activationGate = gate;
  const turn = await s.send('activate');
  try {
    await gate.entered.promise;
    assert.deepEqual(s.ops(), ['observe', 'prepare-activate-tab']); assert.equal(s.control.activated, 0);
    if (interruption === 'revoke') await s.http.actionPermission(s.state.sessionId, 'revoke');
    else if (interruption === 'cancel') assert.equal((await s.binding.session.cancel()).ok, true);
    else {
      s.native.addTab({ tabId: 'C', bindingSessionId: 'independent-C' });
      s.native.activate('C');
      // Controlled Native interruption fact, not a claim that this fixture proves physical ABA detection.
      const context = [...s.native.contexts.values()][0]!;
      s.native.interruptActions(context.contextId, s.state.sessionId, s.requestId(turn));
      s.native.activate('A');
    }
  } finally { gate.release.resolve(); }
  await s.ended(turn);
  assert.equal(s.control.activated, 0); assert.equal(s.ops().includes('approved-activate-tab'), false);
  assert.equal(s.pendingActivation(), undefined, 'request retirement discards the one-use Native challenge');
  assert.deepEqual(s.events().filter(event => event.type === 'approval/asked'), []);
  assert.ok(s.native.requests.some(row => row.method === 'context/action-end' && row.payload.requestId === s.requestId(turn)));
  const before = s.ops(); await s.ended(await s.send(false)); assert.deepEqual(s.ops(), before);
});

test('closing a task-created tab requires its own durable approval; denial retains the tab and lost receipts do not replay', { timeout: 30_000 }, async t => {
  const s = await setup(t);
  const approvedQuestion = s.question(), approvedTurn = await s.send('close'), q = await approvedQuestion;
  assert.deepEqual(q.tabClosePreview, { title: 'Background draft', origin: 'https://example.test' });
  assert.equal(q.submissionPreview, undefined);
  assert.equal(q.opensTaskTabs, undefined);
  assert.equal(s.control.closed, 0);
  await assert.rejects(s.other.answerActionApproval(q, 'allowed-once'));
  await assert.rejects(s.http.answerActionApproval(q, 'allowed-once', 'session'));
  await s.http.answerActionApproval(q, 'allowed-once');
  await s.ended(approvedTurn);
  assert.equal(s.control.closed, 1);
  const closeAvailable = s.model.calls.map(call => call.tools?.some(tool => tool.name === 'browser_close_tab') ?? false);
  assert.deepEqual(closeAvailable, [false, false, true, false]);
  assert.match(JSON.stringify(s.events().findLast(event => event.type === 'tool/result')), /closed/);
  const rejectedQuestion = s.question(), rejectedTurn = await s.send('close'), rejected = await rejectedQuestion;
  await s.http.answerActionApproval(rejected, 'rejected');
  await s.ended(rejectedTurn);
  assert.equal(s.control.closeDiscarded, 1);
  assert.equal(s.ops().filter(op => op === 'approved-close-tab').length, 1);
  const visible = await s.http.browserState() as { activeTabId: string; tabs: { tabId: string }[] };
  assert.equal(visible.activeTabId, 'A');
  assert.deepEqual(visible.tabs.map(tab => tab.tabId), ['A', 'work-2']);
  s.control.loseReply = true;
  const lostQuestion = s.question(), lostTurn = await s.send('close'), lost = await lostQuestion;
  await s.http.answerActionApproval(lost, 'allowed-once');
  await s.ended(lostTurn);
  assert.equal(s.control.closed, 2);
  assert.equal(s.ops().filter(op => op === 'approved-close-tab').length, 2);
  assert.equal(s.events().findLast(event => event.type === 'tool/result')?.data.message.isError, true);
  for (const challenge of s.challenges) {
    assert.ok(!JSON.stringify(s.events()).includes(challenge));
    assert.ok(s.httpBodies.every(body => !body.includes(challenge)));
  }
  await s.ended(await s.send(false));
  assert.equal(s.control.closed, 2);
});

test('ordinary submit asks formal approval, commits before dispatch, and keeps the challenge out of UI/model; denial and ordinary chat remain safe', { timeout: 30_000 }, async t => {
  const s = await setup(t);
  let watching = s.question(), turn = await s.send(), q = await watching;
  assert.deepEqual(q.submissionPreview, preview); assert.ok(!('challenge' in q));
  assert.equal(s.control.submitted, 0); await assert.rejects(s.other.answerActionApproval(q, 'allowed-once'));
  await s.http.answerActionApproval(q, 'allowed-once'); await s.ended(turn);
  assert.equal(s.control.submitted, 1); assert.equal(s.ops().filter(op => op === 'approved-submit').length, 1);
  const result = s.events().findLast(event => event.type === 'tool/result')!;
  assert.match(JSON.stringify(result), /not-established-by-click/);
  for (const challenge of s.challenges) {
    assert.ok(!JSON.stringify(s.events()).includes(challenge), 'challenge must not enter durable model-visible records');
    assert.ok(!JSON.stringify(s.model.calls).includes(challenge));
    assert.ok(!s.httpBodies.some(body => body.includes(challenge)), 'the UI never redeems a Native challenge');
  }
  watching = s.question(); turn = await s.send(); q = await watching;
  await s.http.answerActionApproval(q, 'rejected'); await s.ended(turn);
  assert.equal(s.control.submitted, 1); assert.equal(s.control.discarded, 1);
  const rejected = JSON.stringify(s.events().findLast(event => event.type === 'tool/result'));
  assert.match(rejected, /submission-rejected/);
  assert.match(rejected, /not-sent/);
  assert.match(rejected, /助手未提交表单/);
  assert.doesNotMatch(rejected, /submit-control|requires-user/);
  const before = s.ops().length; await s.ended(await s.send(false)); assert.equal(s.ops().length, before);
});

test('sensitive controls never prepare or request a submission exception', { timeout: 20_000 }, async t => {
  const s = await setup(t); s.control.sensitive = true; await s.ended(await s.send());
  assert.equal(s.control.submitted, 0); assert.ok(!s.ops().includes('prepare-submit'));
  assert.equal(s.events().filter(event => event.type === 'approval/asked').length, 0);
  assert.match(JSON.stringify(s.events().findLast(event => event.type === 'tool/result')), /sensitive-control/);
});

test('a sensitive associated form found during preview remains a typed refusal without a challenge or approval', { timeout: 20_000 }, async t => {
  const s = await setup(t); s.control.sensitiveForm = true; await s.ended(await s.send());
  assert.equal(s.control.submitted, 0); assert.equal(s.challenges.length, 0);
  assert.equal(s.events().filter(event => event.type === 'approval/asked').length, 0);
  const result = s.events().findLast(event => event.type === 'tool/result')!;
  assert.equal(result.data.message.isError, false); assert.match(JSON.stringify(result), /sensitive-control/);
});

test('revoking permission clears a live submission approval without requiring an answer', { timeout: 20_000 }, async t => {
  const s = await setup(t), watching = s.question(), turn = await s.send(), q = await watching;
  await s.http.actionPermission(q.sessionId, 'revoke'); await s.ended(turn);
  await assert.rejects(s.http.answerActionApproval(q, 'allowed-once'));
  assert.equal(s.control.submitted, 0); assert.ok(!s.ops().includes('approved-submit'));
  assert.ok(s.events().some(event => event.type === 'approval/decided' && event.data.outcome === 'cancelled'));
});

test('a real target document replacement clears a live submission approval without accepting a stale preview', { timeout: 20_000 }, async t => {
  const s = await setup(t), watching = s.question(), turn = await s.send(), q = await watching;
  s.native.navigate('A', { documentId: 'replacement-document' }); await s.ended(turn);
  await assert.rejects(s.http.answerActionApproval(q, 'allowed-once'));
  assert.equal(s.control.submitted, 0); assert.ok(!s.ops().includes('approved-submit'));
});

test('cancellation while waiting never dispatches and a late answer cannot revive the submission', { timeout: 20_000 }, async t => {
  const s = await setup(t), watching = s.question(), turn = await s.send(), q = await watching;
  assert.equal((await s.binding.session.cancel()).ok, true); await s.ended(turn);
  await assert.rejects(s.http.answerActionApproval(q, 'allowed-once')); assert.equal(s.control.submitted, 0);
  assert.ok(!s.ops().includes('approved-submit'));
  const before = s.ops().length; await s.ended(await s.send(false)); assert.equal(s.ops().length, before);
});

test('a UI allow without a durable DSH decision cannot submit', { timeout: 20_000 }, async t => {
  const s = await setup(t); s.control.failDecision = true;
  const watching = s.question(), turn = await s.send(), q = await watching;
  await s.http.answerActionApproval(q, 'allowed-once'); await s.ended(turn);
  assert.equal(s.control.submitted, 0); assert.equal(s.control.discarded, 1);
  assert.ok(!s.events().some(event => event.type === 'approval/decided'));
});

test('an uncertain dispatch result is not replayed and does not affect later ordinary chat', { timeout: 20_000 }, async t => {
  const s = await setup(t); s.control.loseReply = true;
  const watching = s.question(), turn = await s.send(), q = await watching;
  await s.http.answerActionApproval(q, 'allowed-once'); await s.ended(turn);
  assert.equal(s.control.submitted, 1); assert.equal(s.ops().filter(op => op === 'approved-submit').length, 1);
  assert.ok(s.native.requests.some(packet => packet.method === 'context/action-end'));
  const before = s.ops().length; await s.ended(await s.send(false)); assert.equal(s.ops().length, before);
});
