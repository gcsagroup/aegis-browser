import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { LlmAdapter, ToolCallId, type GenerateOptions, type LlmModelInfo, type LlmResolvedModelInfo, type StreamChunk } from '@deepseek-ai/dsh-llm';
import { defineTool } from '@deepseek-ai/dsh-tools';
import { startAssistantHost } from '../src/host/host.ts';
import { companyHostOptions, parseCompanyModelConfig } from '../src/host/company-model.ts';
import { createTestClient } from './support/client.ts';
import { inProcessCarrier, publishedClientModules, waitFor } from './support/runtime.ts';
import { projectTranscript } from '../src/client/transcript.ts';

// Controlled summaries test the real DSH transaction, not Gemma's summary quality.
class CompactionFixture extends LlmAdapter {
  calls: GenerateOptions[] = [];
  mode: 'good' | 'length' | 'error' | 'cancel' | 'finish-cancel' | 'tools' = 'good';
  entered = Promise.withResolvers<void>();
  release = Promise.withResolvers<void>();
  override async listModels(provider: string): Promise<readonly LlmModelInfo[]> {
    return [{ provider, id: 'm', name: 'CONTROLLED' }];
  }
  override async resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    return { provider, id: model, name: 'CONTROLLED', context: { contextWindow: 65536 } };
  }
  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.calls.push(options); const summary = options.purpose === 'compaction';
    if (!summary && (this.mode === 'tools' && this.calls.length < 3 || this.mode === 'length' && this.calls.length === 4)) {
      yield { type: 'block-start', index: 0, blockType: 'tool-call' };
      yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: ToolCallId(`grow-${this.calls.length}`), name: 'grow_test', arguments: '{}' } };
      yield { type: 'finish', reason: { kind: 'tool-calls' } }; return;
    }
    if (summary && this.mode === 'cancel') { this.entered.resolve(); await delay(30000, undefined, { signal: options.signal }); }
    const text = summary ? 'Historical verified fact: UNIQUE-FACT-7319. Earlier discussion retained as a summary.' : 'OK';
    yield { type: 'block-start', index: 0, blockType: 'text' };
    yield { type: 'text-delta', index: 0, text };
    yield { type: 'block-end', index: 0, block: { type: 'text', text } };
    yield { type: 'finish', reason: summary && this.mode === 'length' ? { kind: 'max-tokens' }
      : summary && this.mode === 'error' ? { kind: 'error', failure: { code: 'CONTROLLED', message: 'controlled summary error' } } : { kind: 'stop' } };
    if (summary && this.mode === 'finish-cancel') { this.entered.resolve(); await this.release.promise; }
  }
}

for (const mode of ['good', 'length', 'error', 'cancel', 'finish-cancel', 'tools'] as const) {
  test(`official pre-step compaction: ${mode}; keeps current question and durable same-session history`, { timeout: 30000 }, async t => {
    const root = fileURLToPath(new URL('../.artifacts/compaction-tests/', import.meta.url)); await mkdir(root, { recursive: true });
    const dataRoot = await mkdtemp(join(root, 'profile-')), model = new CompactionFixture();
    const policy = companyHostOptions(dataRoot, parseCompanyModelConfig({ baseURL: 'http://127.0.0.1:1/v1',
      model: 'm', authentication: 'none', contextWindow: 65536 })).compaction!;
    let host = await startAssistantHost({ dataRoot, model: { provider: 'controlled', model: 'm' },
      compaction: { ...policy, modelPolicies: [{ ...policy.modelPolicies![0]!, provider: 'controlled' }] },
      prepare(ctx) { ctx.inject(['llm'], child => child.llm.registerAdapter(['controlled'], model));
        if (mode === 'tools' || mode === 'length') ctx.inject(['tools'], child => { child.tools.register(defineTool({ name: 'grow_test', description: 'CONTROLLED TEST ONLY', parameters: {},
          output: { schema: { type: 'string' }, render: (_args: unknown, value: string) => [{ type: 'text', text: value }] },
          execute: async () => 'current tool evidence '.repeat(mode === 'length' ? 1 : 9000) })); }); } });
    let carrier = inProcessCarrier(host), client = await createTestClient(carrier.transport, publishedClientModules());
    t.after(async () => { await client.dispose(); await carrier.dispose(); await host.fiber.dispose(); await rm(dataRoot, { recursive: true, force: true }); });
    await waitFor(client.connection.generation, value => value !== undefined);
    const id = await client.sessions.create(); let reference = client.sessions.retain(id, { source: 'assistantView' }), binding = await reference.ready;
    t.after(() => reference.release());
    const events = () => binding.eventSource.getSnapshot().entries.map(row => row.event);
    const end = async (turn: number) => { await waitFor(binding.eventSource, () => events().some(event => event.type === 'turn/end' && event.data.turn === turn));
      await waitFor(binding.session, state => !state.running); };
    const send = async (text: string) => {
      const submission = binding.session.beginSubmission({ mode: 'queue', text, attachments: [] });
      assert.equal((await binding.session.prompt([{ type: 'text', text }], 'queue', undefined, submission.requestId)).ok, true);
    };
    if (mode === 'tools') {
      model.mode = 'tools'; const question = 'CURRENT-ACTIVE-WORK'; await send(question); await end(1);
      assert.equal(model.calls.length, 3);
      assert.ok(model.calls.every(call => call.purpose !== 'compaction'));
      assert.ok(model.calls.every(call => call.messages.filter(message => message.content.some(block => block.type === 'text' && block.text === question)).length === 1));
      assert.equal(events().filter(event => event.type === 'tool/result').length, 2);
      assert.equal(events().filter(event => event.type === 'compaction/summary').length, 0);
      return;
    }
    // Both fit below the production input budget individually; together create pressure for turn 3.
    for (let turn = 1; turn <= 2; turn++) { await send(`old-${turn} ` + 'detail '.repeat(16000) + ' UNIQUE-FACT-7319'); await end(turn); }
    assert.equal(model.calls.length, 2); model.mode = mode;
    const question = 'CURRENT-QUESTION-EXACT: what was UNIQUE-FACT-7319?';
    await send(question);
    if (mode === 'cancel' || mode === 'finish-cancel') {
      await model.entered.promise;
      await waitFor(binding.eventSource, () => events().some(event => event.type === 'compaction/start' && event.data.turn === 3));
      assert.match(projectTranscript(events()).progressText, /正在整理较早的对话/,
        'the live official Host/Client delivery must expose compaction before cancellation');
      await binding.session.cancel(); model.release.resolve();
    }
    await end(3);
    const summaries = events().filter(event => event.type === 'compaction/summary');
    const auxiliary = model.calls.filter(call => call.purpose === 'compaction');
    assert.equal(auxiliary.length, 1, 'no summary retry loop');
    assert.ok(!auxiliary[0]!.messages.some(message => message.content.some(block => block.type === 'text' && block.text === question)), 'pending question is outside old-history compaction');
    if (mode === 'good') {
      assert.equal(summaries.length, 1); assert.equal(binding.sessionId, id);
      const main = model.calls.filter(call => call.purpose !== 'compaction').at(-1)!;
      assert.equal(main.messages.filter(message => message.content.some(block => block.type === 'text' && block.text === question)).length, 1);
      assert.ok(main.messages.some(message => message.source?.kind === 'compact-checkpoint' && message.content.some(block => block.type === 'text' && block.text.includes('UNIQUE-FACT-7319'))));
      assert.equal(projectTranscript(events()).rows.filter(row => row.kind === 'user').length, 3);
      const before = model.calls.length;
      reference.release(); await client.dispose(); await carrier.dispose(); await host.fiber.dispose();
      host = await startAssistantHost({ dataRoot, model: { provider: 'controlled', model: 'm' },
        compaction: { ...policy, modelPolicies: [{ ...policy.modelPolicies![0]!, provider: 'controlled' }] },
        prepare(ctx) { ctx.inject(['llm'], child => child.llm.registerAdapter(['controlled'], model)); } });
      carrier = inProcessCarrier(host); client = await createTestClient(carrier.transport, publishedClientModules());
      await waitFor(client.connection.generation, value => value !== undefined);
      await client.sessions.refresh();
      reference = client.sessions.retain(id, { source: 'assistantView' }); binding = await reference.ready;
      assert.equal(model.calls.length, before, 'cold history opening is read-only');
      await send('AFTER-COLD-RESTORE'); await end(4);
      assert.equal(model.calls.length, before + 1); assert.equal(binding.sessionId, id);
      assert.ok(!model.calls.at(-1)!.messages.some(message => message.content.some(block => block.type === 'text' && block.text.startsWith('old-1 '))), 'cold restore uses persisted surface, not raw-log expansion');
    } else {
      assert.equal(summaries.length, 0, 'failed or cancelled summaries do not publish a checkpoint');
      if (mode === 'cancel' || mode === 'finish-cancel') { assert.equal(model.calls.length, 3); assert.equal(events().findLast(event => event.type === 'turn/end')?.data.reason.kind, 'aborted'); }
      else if (mode === 'length') {
        assert.equal(model.calls.length, 5, 'tool execution continued after the truncated checkpoint');
        assert.ok(model.calls.at(-1)!.messages.some(m => m.role === 'tool'));
        model.mode = 'good';
        await send('retry on a new turn'); await end(4);
        assert.equal(model.calls.filter(c => c.purpose === 'compaction').length, 2);
        assert.equal(events().filter(e => e.type === 'compaction/summary').length, 1);
      }
      else assert.equal(model.calls.length, 4, 'normal next attempt is not an overflow retry loop');
    }
  });
}
