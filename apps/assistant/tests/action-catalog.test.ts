import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ToolCallId, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm';
import { startAssistantHost } from '../src/host/host.ts';
import { createNativeFixture } from './support/native.ts';
import { createTestClient } from './support/client.ts';
import { FixtureModel, inProcessCarrier, publishedClientModules, waitFor } from './support/runtime.ts';

const ref = '12345678-1234-1234-1234-123456789abc';
const names = ['browser_action', 'browser_navigate', 'browser_open_tab', 'browser_activate_tab', 'browser_press_enter'];
const withoutObservation = (source_id: string) => [
  { name: 'browser_action', args: { source_id, operation: 'click', ref, node_id: 7 } },
  { name: 'browser_navigate', args: { source_id, url: 'https://example.test/next' } },
  { name: 'browser_open_tab', args: { source_id, url: 'https://example.test/next' } },
  { name: 'browser_activate_tab', args: { source_id } },
  { name: 'browser_press_enter', args: { source_id, ref, node_id: 7 } },
];
type Call = { name: string; args: object };
class CatalogModel extends FixtureModel {
  batches: Call[][] = [];
  before?: (options: GenerateOptions, step: number) => void | Promise<void>;
  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.calls.push(options);
    await this.before?.(options, this.calls.length);
    const batch = this.batches.shift();
    if (batch?.length) {
      for (const [index, call] of batch.entries()) {
        yield { type: 'block-start', index, blockType: 'tool-call' };
        yield { type: 'block-end', index, block: { type: 'tool-call', id: ToolCallId(`catalog-${this.calls.length}-${index}`),
          name: call.name, arguments: JSON.stringify(call.args) } };
      }
      yield { type: 'finish', reason: { kind: 'tool-calls' } };
    } else {
      yield { type: 'block-start', index: 0, blockType: 'text' };
      yield { type: 'block-end', index: 0, block: { type: 'text', text: 'CONTROLLED CATALOG COMPLETE' } };
      yield { type: 'finish', reason: { kind: 'stop' } };
    }
  }
}

test('supported CU schemas survive missing observation, reject the exact unobserved target, then execute once after observing it', { timeout: 30_000 }, async t => {
  const base = fileURLToPath(new URL('../.artifacts/action-catalog-tests/', import.meta.url));
  await mkdir(base, { recursive: true });
  const root = await mkdtemp(join(base, 'targets-')), model = new CatalogModel();
  const native = createNativeFixture({
    actionReply(method, payload) {
      if (method === 'context/action-begin') return { accepted: true };
      if (method === 'context/action-end') return { inputStopped: true };
      assert.equal(method, 'context/action');
      const observing = payload.query.operation === 'observe';
      if (!observing) {
        assert.equal(payload.document.tabId, 'B');
        assert.deepEqual(payload.query, { operation: 'fill', ref, nodeId: 7, text: 'B ONLY' });
      }
      return { sourceId: payload.document.tabId, documentId: payload.document.documentId, url: payload.document.url,
        status: observing ? 'observed' : 'applied', ref: observing ? ref : null,
        nodes: observing ? [{ node_id: 7, form_control_type: 10, in_viewport: true }] : [],
        truncated: false, inputStopped: true, view: observing ? { active: true, rootScroller: null } : null };
    } });
  native.browser.setActionApprovalResponder(async () => ({ outcome: 'allowed-once', grantScope: 'task' }));
  native.addTab({ tabId: 'A' });
  const host = await startAssistantHost({ dataRoot: root, contextualTitles: false, skills: false,
    model: { provider: 'fixture-only', model: 'fixture' }, browserContext: native.browser,
    prepare(ctx) { ctx.inject(['llm'], child => { child.llm.registerAdapter(['fixture-only'], model); }); } });
  const carrier = inProcessCarrier(host), client = await createTestClient(carrier.transport, publishedClientModules());
  await waitFor(client.connection.generation, value => value !== undefined);
  native.browser.configureSessions({ createSession: () => client.sessions.create(), verifySession: async () => {} });
  const bSession = await client.sessions.create();
  native.addTab({ tabId: 'B', bindingSessionId: bSession, activate: false });
  const surface = await native.open(), initial = await native.browser.state(surface.id), sid = initial.sessionId!;
  const state = await native.browser.share(surface.id, sid, 'B', true, initial.selectionKey!);
  const retained = client.sessions.retain(sid as Parameters<typeof client.sessions.retain>[0], { source: 'assistantView' });
  const binding = await retained.ready;
  t.after(async () => {
    retained.release(); await client.dispose(); await carrier.dispose(); await host.fiber.dispose(); await native.close();
    assert.equal(dirname(resolve(root)), resolve(base)); await rm(root, { recursive: true, force: true });
  });
  const events = () => binding.eventSource.getSnapshot().entries.map(row => row.event);
  const operations = () => native.requests.filter(row => row.method === 'context/action').map(row => row.payload.query.operation);
  model.batches = [
    withoutObservation('A'),
    [{ name: 'browser_observe', args: { source_id: 'A' } }],
    withoutObservation('B'),
    [{ name: 'browser_open_tab', args: { url: 'https://example.test/next' } }],
    [{ name: 'browser_observe', args: { source_id: 'B' } },
      { name: 'browser_action', args: { source_id: 'B', operation: 'fill', ref, node_id: 7, text: 'B ONLY' } }],
  ];
  model.before = (options, step) => {
    for (const name of names) assert.ok(options.tools?.some(tool => tool.name === name),
      `a supported schema stays available before observing and after observing another target: ${name}`);
    if (step === 2) {
      assert.deepEqual(operations(), []);
      assert.equal(native.requests.filter(row => row.method === 'context/action-begin').length, 0);
      assert.equal(events().filter(event => event.type === 'approval/asked').length, 0);
    }
    if (step === 4 || step === 5) assert.deepEqual(operations(), ['observe']);
  };
  const text = '核对两个共享页面，并只填写第二页的草稿，不提交。';
  const submission = binding.session.beginSubmission({ mode: 'queue', text, attachments: [] });
  await native.browser.bindPrompt(surface.id, sid, submission.requestId, state.selectionKey!, false, { id: 'catalog-test-origin', signal: new AbortController().signal });
  assert.equal((await binding.session.prompt([{ type: 'text', text }], 'queue', undefined, submission.requestId)).ok, true);
  await waitFor(binding.eventSource, () => events().some(event => event.type === 'turn/end'));
  await waitFor(binding.session, snapshot => !snapshot.running);
  for (const name of names) assert.ok(model.calls[0]?.tools?.some(tool => tool.name === name), `first model header omitted supported tool: ${name}`);
  const terminal = events().find(event => event.type === 'turn/end');
  assert.equal(terminal?.type === 'turn/end' && terminal.data.reason.kind, 'completed', JSON.stringify(terminal));
  assert.deepEqual(operations(), ['observe', 'observe', 'fill', 'observe']);
  assert.equal(events().filter(event => event.type === 'approval/asked').length, 1, 'only the actual first observation asks for task permission');
  const results = events().filter(event => event.type === 'tool/result');
  assert.equal(results.length, 14);
  for (const index of [0, 1, 2, 3, 4, 6, 7, 8, 9, 10]) {
    const event = results[index]!;
    assert.ok(event.type === 'tool/result' && event.data.message.isError);
    assert.equal(event.data.error?.code, 'observation-required', JSON.stringify(event));
    assert.match(JSON.stringify(event.data.message.content), /browser_observe/);
  }
  assert.ok(results[11]?.type === 'tool/result' && results[11].data.message.isError, 'source_id remains required; never guess A or B');
  assert.equal(native.requests.filter(row => row.method === 'context/action-begin').length, 1);
});
