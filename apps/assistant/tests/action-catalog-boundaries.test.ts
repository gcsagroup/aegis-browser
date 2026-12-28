import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ToolCallId, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm';
import ApprovalService from '@deepseek-ai/dsh-user-approval';
import { startAssistantHost } from '../src/host/host.ts';
import { installActionTools } from '../src/host/action-tools.ts';
import type { BrowserContextProvider, BrowserContextPreparation } from '../src/host/browser-context.ts';
import { BROWSER_TURN_SCHEMA, type BrowserTurnPayload } from '../src/browser/turn-context.ts';
import type { BrowserActionRequest, BrowserActionResult } from '../src/browser/actions.ts';
import { createTestClient } from './support/client.ts';
import { FixtureModel, inProcessCarrier, publishedClientModules, waitFor } from './support/runtime.ts';

// Real official Host/Client, tool admission, dispatch and durable results. Only
// the model, provider and scope callbacks supplied to installActionTools are
// controlled fixtures; this does not exercise Native or a real browser/model.
const ref = '12345678-1234-1234-1234-123456789abc';
const source = Object.freeze({ id: 'A', documentId: 'document-A', url: 'https://example.test/', title: 'Fixture A',
  capturedAt: '2026-11-26T00:00:00.000Z', text: 'CONTROLLED FIXTURE ONLY', truncated: false });
const linked = Object.freeze({ id: 'linked-A', documentId: 'linked-document-A', url: 'https://example.test/linked', title: 'Fixture linked A' });
type Call = { name: string; args: object };
type Decision = (options: GenerateOptions) => Call;
class CatalogBoundaryModel extends FixtureModel {
  decisions: Decision[] = [];
  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.calls.push(options);
    const call = this.decisions.shift()?.(options);
    if (call) {
      assert.ok(options.tools?.some(tool => tool.name === call.name), `the actual resolved catalog must contain ${call.name}`);
      yield { type: 'block-start', index: 0, blockType: 'tool-call' };
      yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: ToolCallId(`catalog-boundary-${this.calls.length}`),
        name: call.name, arguments: JSON.stringify(call.args) } };
      yield { type: 'finish', reason: { kind: 'tool-calls' } };
      return;
    }
    yield { type: 'block-start', index: 0, blockType: 'text' };
    yield { type: 'block-end', index: 0, block: { type: 'text', text: 'CONTROLLED BOUNDARY COMPLETE' } };
    yield { type: 'finish', reason: { kind: 'stop' } };
  }
}

function controlledProvider(linkedOnly = false) {
  const state = {
    scope: Object.freeze({ schema: BROWSER_TURN_SCHEMA, requestId: null, status: 'ready', sources: Object.freeze([source]),
      linkedSources: Object.freeze([linked]), capabilities: Object.freeze({ webpage: true, selection: false, screenshot: false,
        webSearch: false, pageActions: !linkedOnly, linkedActions: true }) }) as BrowserTurnPayload,
    claimed: undefined as string | undefined,
    supported: true,
    authorizations: 0,
    actions: [] as BrowserActionRequest[],
    linkedActions: [] as BrowserActionRequest[],
  };
  const result = (request: BrowserActionRequest): BrowserActionResult => {
    const observing = request.query.operation === 'observe';
    return { sourceId: request.sourceId, documentId: request.documentId,
      url: request.sourceId === linked.id ? linked.url : source.url, status: observing ? 'observed' : 'applied',
      ref: observing ? ref : null, nodes: observing ? [{ node_id: 7, form_control_type: 10, in_viewport: true }] : [],
      truncated: false, inputStopped: true, view: observing ? { active: true, rootScroller: null } : null };
  };
  const provider: BrowserContextProvider = {
    prepare: async () => state.scope,
    actionToolsAvailable: () => state.supported && !linkedOnly,
    actionTabCreationAvailable: () => state.supported && !linkedOnly,
    linkedActionsAvailable: () => state.supported && linkedOnly,
    authorizeActions: async () => { state.authorizations++; },
    action: async request => {
      state.actions.push(request);
      assert.equal(request.query.operation, 'observe', 'this boundary fixture must never dispatch an open or write');
      return result(request);
    },
    linkedAction: async request => {
      state.linkedActions.push(request);
      assert.ok(['observe', 'fill'].includes(request.query.operation), 'a linked click must be rejected before reaching the provider');
      return result(request);
    },
  };
  return { state, provider };
}

async function boundaryHost(t: TestContext, fixture: ReturnType<typeof controlledProvider>) {
  const base = fileURLToPath(new URL('../.artifacts/action-catalog-boundaries/', import.meta.url));
  await mkdir(base, { recursive: true });
  const root = await mkdtemp(join(base, 'fixture-')), model = new CatalogBoundaryModel();
  const host = await startAssistantHost({ dataRoot: root, skills: false, contextualTitles: false,
    model: { provider: 'fixture-only', model: 'fixture' }, prepare(ctx) {
      // This provider declares authorizeActions, so installActionTools requires
      // the real approval service even though this controlled provider never asks.
      ctx.plugin(ApprovalService, { policy: 'never' });
      ctx.inject(['llm'], child => { child.llm.registerAdapter(['fixture-only'], model); });
      // Exercise the exported product tools in the real Agent scope. These two
      // callbacks represent the trusted Host's frozen facts, not model input.
      ctx.on('agent/created', ({ agent }) => {
        installActionTools(agent.ctx, fixture.provider, () => fixture.state.scope, () => fixture.state.claimed);
        return undefined;
      });
    } });
  const carrier = inProcessCarrier(host), client = await createTestClient(carrier.transport, publishedClientModules());
  await waitFor(client.connection.generation, value => value !== undefined);
  const sid = await client.sessions.create(), retained = client.sessions.retain(sid, { source: 'assistantView' });
  const binding = await retained.ready;
  t.after(async () => {
    retained.release(); await client.dispose(); await carrier.dispose(); await host.fiber.dispose();
    assert.equal(dirname(resolve(root)), resolve(base)); await rm(root, { recursive: true, force: true });
  });
  const events = () => binding.eventSource.getSnapshot().entries.map(row => row.event);
  return { model, binding, events,
    async send() {
      const text = 'CONTROLLED ACTION CATALOG BOUNDARY';
      const submission = binding.session.beginSubmission({ mode: 'queue', text, attachments: [] });
      fixture.state.claimed = submission.requestId;
      fixture.state.scope = Object.freeze({ ...fixture.state.scope, requestId: submission.requestId });
      assert.equal((await binding.session.prompt([{ type: 'text', text }], 'queue', undefined, submission.requestId)).ok, true);
    },
    async ended() {
      await waitFor(binding.eventSource, () => events().some(event => event.type === 'turn/end'));
      await waitFor(binding.session, value => !value.running);
    },
  };
}

const observe = (source_id: string): Decision => () => ({ name: 'browser_observe', args: { source_id } });
const linkedFill: Decision = () => ({ name: 'browser_action', args: { source_id: linked.id, operation: 'fill', ref, node_id: 7, text: 'FIXTURE DRAFT' } });
const linkedClick: Decision = () => ({ name: 'browser_action', args: { source_id: linked.id, operation: 'click', ref, node_id: 7 } });

test('a late existing-tab lookup cannot succeed after cancellation, revocation or request replacement', { timeout: 60_000 }, async t => {
  for (const boundary of ['cancel', 'revoke', 'replace-request'] as const) await t.test(boundary, { timeout: 20_000 }, async child => {
    const fixture = controlledProvider(), entered = Promise.withResolvers<BrowserContextPreparation>(), late = Promise.withResolvers<string>();
    fixture.provider.findCreatedTab = async (request, url) => {
      assert.equal(url, 'https://example.test/next'); entered.resolve(request);
      // Deliberately ignore cancellation: the caller must reject a late reply.
      return late.promise;
    };
    const h = await boundaryHost(child, fixture);
    h.model.decisions = [observe(source.id), () => ({ name: 'browser_open_tab', args: { source_id: source.id, url: 'https://example.test/next' } })];
    try {
      await h.send();
      const pending = await Promise.race([
        entered.promise,
        waitFor(h.binding.eventSource, () => h.events().some(event => event.type === 'turn/end'), 'lookup entry or early terminal').then(() => {
          assert.fail('The fixture ended before findCreatedTab: ' + JSON.stringify(h.events().filter(event =>
            event.type === 'tool/result' || event.type === 'turn/end')));
        }),
      ]);
      await waitFor(h.binding.eventSource, () => h.events().some(event =>
        event.type === 'tool/result' && event.data.message.toolCallId === 'catalog-boundary-1'), 'first observation result delivery');
      const observed = h.events().find(event => event.type === 'tool/result' && event.data.message.toolCallId === 'catalog-boundary-1');
      assert.ok(observed?.type === 'tool/result' && !observed.data.message.isError, JSON.stringify(observed));
      assert.deepEqual(fixture.state.actions.map(request => request.query.operation), ['observe']);
      assert.equal(fixture.state.authorizations, 1, 'only the initial observation reached authorization');
      if (boundary === 'cancel') {
        const aborted = new Promise<void>(accept => {
          if (pending.signal.aborted) accept(); else pending.signal.addEventListener('abort', () => accept(), { once: true });
        });
        const cancellation = h.binding.session.cancel(); await aborted;
        late.resolve('late-existing-task-tab');
        assert.equal((await cancellation).ok, true);
      } else {
        if (boundary === 'revoke') fixture.state.supported = false;
        else {
          // Isolate the claimed-RID check: the current snapshot itself stays unchanged.
          fixture.state.claimed = 'replacement-request';
        }
        late.resolve('late-existing-task-tab');
      }
      await h.ended();
      assert.deepEqual(fixture.state.actions.map(request => request.query.operation), ['observe'], 'zero open/write dispatches');
      assert.equal(fixture.state.authorizations, 1, 'a late lookup must not start a new approval or authorization');
      const open = h.events().find(event => event.type === 'tool/result' && event.data.message.toolCallId === 'catalog-boundary-2');
      assert.ok(open?.type === 'tool/result' && open.data.message.isError, JSON.stringify(open));
      assert.doesNotMatch(JSON.stringify(open.data.message.content), /existing-task-tab|late-existing-task-tab/);
      if (boundary !== 'cancel') {
        assert.equal(h.model.calls.length, 3, 'the formal tool failure reaches one normal recovery decision');
        assert.match(JSON.stringify(h.model.calls[2]!.messages), /操作轮次已失效/);
      }
    } finally { late.resolve('late-existing-task-tab'); }
  });
});

test('linked fills require the observed snapshot and request; linked clicks never dispatch', { timeout: 30_000 }, async t => {
  const fixture = controlledProvider(true), h = await boundaryHost(t, fixture);
  h.model.decisions = [
    observe(linked.id),
    linkedFill,
    linkedClick,
    options => {
      // Identical document data in a new immutable batch is not the old grant.
      fixture.state.scope = Object.freeze({ ...fixture.state.scope, linkedSources: Object.freeze([...fixture.state.scope.linkedSources!]) });
      return linkedFill(options);
    },
    linkedClick,
    observe(linked.id),
    linkedFill,
    options => {
      // Keep the same linked array while changing RID, isolating that guard.
      fixture.state.claimed = 'replacement-linked-request';
      fixture.state.scope = Object.freeze({ ...fixture.state.scope, requestId: fixture.state.claimed });
      return linkedFill(options);
    },
    linkedClick,
  ];
  await h.send(); await h.ended();
  assert.deepEqual(fixture.state.actions, [], 'linked-only admission must not dispatch shared-page actions');
  assert.deepEqual(fixture.state.linkedActions.map(request => request.query.operation), ['observe', 'fill', 'observe', 'fill']);
  assert.equal(fixture.state.authorizations, 0, 'linked targets do not borrow shared-page authorization');
  const results = h.events().filter(event => event.type === 'tool/result');
  assert.equal(results.length, 9);
  for (const index of [0, 1, 5, 6]) assert.equal(results[index]!.data.message.isError, false, `same-snapshot observe/fill result ${index}`);
  for (const index of [3, 7]) {
    const result = results[index]!;
    assert.equal(result.data.message.isError, true);
    assert.equal(result.data.error?.code, 'observation-required');
    assert.match(JSON.stringify(result.data.message.content), /browser_observe/);
    assert.match(JSON.stringify(h.model.calls[index + 1]!.messages), /observation-required/, 'the official next decision receives the recoverable failure');
  }
  for (const index of [2, 4, 8]) {
    assert.equal(results[index]!.data.message.isError, true);
    assert.match(JSON.stringify(results[index]!.data.message.content), /仅支持观察和填写/);
  }
});
