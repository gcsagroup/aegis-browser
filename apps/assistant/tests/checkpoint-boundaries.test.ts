import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LlmAdapter, ToolCallId, type GenerateOptions, type LlmModelInfo, type StreamChunk } from '@deepseek-ai/dsh-llm';
import { defineTool } from '@deepseek-ai/dsh-tools';
import { startAssistantHost } from '../src/host/host.ts';
import { createTestClient } from './support/client.ts';
import { inProcessCarrier, publishedClientModules, waitFor } from './support/runtime.ts';

class BoundaryModel extends LlmAdapter {
  calls = 0;
  constructor(readonly tool: boolean) { super(); }
  override async listModels(provider: string): Promise<readonly LlmModelInfo[]> {
    return [{ provider, id: 'boundary', name: 'CHECKPOINT TEST ONLY' }];
  }
  override async *stream(_options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.calls++;
    if (this.tool && this.calls === 1) {
      yield { type: 'block-start', index: 0, blockType: 'tool-call' };
      yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: ToolCallId('boundary-call'), name: 'boundary_effect', arguments: '{}' } };
      yield { type: 'finish', reason: { kind: 'tool-calls' } }; return;
    }
    yield { type: 'block-start', index: 0, blockType: 'text' };
    yield { type: 'block-end', index: 0, block: { type: 'text', text: 'boundary answer' } };
    yield { type: 'finish', reason: { kind: 'stop' } };
  }
}
async function setup(t: TestContext, withTool: boolean) {
  const base = fileURLToPath(new URL('../../.artifacts/restart-recovery-20261115/checkpoint-boundaries/',
    import.meta.resolve('@gcsa-aegis/assistant/package.json')));
  await mkdir(base, { recursive: true }); const root = await mkdtemp(join(base, 'home-'));
  const model = new BoundaryModel(withTool); let effects = 0;
  const host = await startAssistantHost({ dataRoot: root, skills: false, contextualTitles: false,
    model: { provider: 'checkpoint-boundary', model: 'boundary' }, prepare(ctx) {
      ctx.inject(['llm'], child => child.llm.registerAdapter(['checkpoint-boundary'], model));
      ctx.inject(['tools'], child => child.tools.register(defineTool({ name: 'boundary_effect', description: 'CONTROLLED TEST ONLY', parameters: {},
        output: { schema: { type: 'string' }, render: (_args: unknown, result: string) => [{ type: 'text', text: result }] },
        execute: async () => { effects++; return 'effect happened'; },
      })));
    } });
  const carrier = inProcessCarrier(host), client = await createTestClient(carrier.transport, publishedClientModules());
  const id = await client.sessions.create(), reference = client.sessions.retain(id, { source: 'assistantView' }), binding = await reference.ready;
  t.after(async () => { reference.release(); await client.dispose(); await carrier.dispose(); await host.fiber.dispose();
    assert.equal(dirname(resolve(root)), resolve(base)); await rm(root, { recursive: true, force: true }); });
  const events = () => binding.eventSource.getSnapshot().entries.map(row => row.event);
  return { host, model, binding, events, get effects() { return effects; }, async send() {
    const submission = binding.session.beginSubmission({ mode: 'queue', text: 'checkpoint boundary request', attachments: [] });
    assert.equal((await binding.session.prompt([{ type: 'text', text: 'checkpoint boundary request' }], 'queue', undefined, submission.requestId)).ok, true);
  }, async ended() {
    await waitFor(binding.eventSource, () => events().some(row => row.type === 'turn/end'));
    await waitFor(binding.session, state => !state.running);
  } };
}

test('a rejected semantic checkpoint prevents the model adapter from starting', { timeout: 15000 }, async t => {
  const h = await setup(t, false);
  const release = h.host.on('session/flush', () => { throw new Error('CONTROLLED_CHECKPOINT_FAILURE'); });
  try {
    await h.send(); await h.ended();
    assert.equal(h.model.calls, 0); assert.equal(h.effects, 0);
    assert.equal(h.events().filter(row => row.type === 'turn/end').at(-1)?.data.reason.kind, 'error');
  } finally { release(); }
});

test('a rejected recorded-call checkpoint prevents the tool body and records an error', { timeout: 15000 }, async t => {
  const h = await setup(t, true); let rejected = false;
  const release = h.host.on('session/flush', session => {
    if (!rejected && session.snapshotEvents().some(row => row.type === 'tool/call')) {
      rejected = true; throw new Error('CONTROLLED_TOOL_CHECKPOINT_FAILURE');
    }
  });
  try {
    await h.send(); await h.ended();
    assert.equal(rejected, true); assert.equal(h.effects, 0);
    const result = h.events().filter(row => row.type === 'tool/result').find(row => row.data.message.toolCallId === 'boundary-call');
    assert.ok(result?.data.message.isError);
    assert.equal(h.model.calls, 2, 'only the explicit failed tool result is followed by normal answer generation');
  } finally { release(); }
});

test('cancellation during a recorded-call checkpoint cannot later dispatch the tool', { timeout: 15000 }, async t => {
  const h = await setup(t, true), entered = Promise.withResolvers<void>(), unblock = Promise.withResolvers<void>();
  let signal: AbortSignal | undefined, held = false;
  const stopObserving = h.host.on('tools/execute', (execution, next) => { signal = execution.signal; return next(); }, { prepend: true });
  const stopHolding = h.host.on('session/flush', async session => {
    if (!held && session.snapshotEvents().some(row => row.type === 'tool/call')) {
      held = true; entered.resolve(); await unblock.promise;
    }
  });
  try {
    await h.send(); await entered.promise; assert.ok(signal);
    const aborted = new Promise<void>(resolve => { if (signal!.aborted) resolve(); else signal!.addEventListener('abort', () => resolve(), { once: true }); });
    const cancellation = h.binding.session.cancel(); await aborted; unblock.resolve();
    assert.equal((await cancellation).ok, true); await h.ended();
    assert.equal(h.effects, 0); assert.equal(h.model.calls, 1);
    const result = h.events().filter(row => row.type === 'tool/result').find(row => row.data.message.toolCallId === 'boundary-call');
    assert.ok(result?.data.message.isError);
    assert.equal(result?.data.error?.code, 'ABORTED_BEFORE_DISPATCH');
    assert.equal(h.events().filter(row => row.type === 'turn/end').at(-1)?.data.reason.kind, 'aborted');
  } finally { unblock.resolve(); stopHolding(); stopObserving(); }
});
