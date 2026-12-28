import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { defineTool } from '@deepseek-ai/dsh-tools';
import { ToolCallId, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm';
import { BROWSER_FINAL_TOOL_CALL } from '../src/browser/actions.ts';
import { startAssistantHost } from '../src/host/host.ts';
import { createTestClient } from './support/client.ts';
import { FixtureModel, inProcessCarrier, publishedClientModules, waitFor } from './support/runtime.ts';

// Actual official Host/Client and executor. Only the adapter/tool bodies are
// controlled, read-only fixtures. No browser, model server, network or key.
const limit = 20;
type Pattern = 'repeat' | 'alternate' | 'unknown' | 'multi';
class ToolLoopModel extends FixtureModel {
  constructor(readonly pattern: Pattern, readonly force?: 'known' | 'unknown') { super(); }
  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.calls.push(options);
    // Playwright uses the actual tool schema. The separate text catalog is native-only.
    const offered = Array.from(options.tools ?? [], tool => tool.name);
    if (this.calls.length <= limit) assert.ok(offered.includes('counted_probe'));
    else assert.deepEqual(offered, [], 'configured closing step cannot offer tools');
    const step = this.calls.length;
    assert.ok(step <= limit + 1, 'test safety gate: product must not ask for another tool-bearing model step');
    if (step === limit + 1 && !this.force) {
      assert.equal(options.tools?.length ?? 0, 0, 'the one final request must have no tool schema');
      yield { type: 'block-start', index: 0, blockType: 'text' };
      yield { type: 'block-end', index: 0, block: { type: 'text', text: '操作达到上限，已有观察已记录，任务尚未完成。' } };
      yield { type: 'finish', reason: { kind: 'stop' } };
      return;
    }
    const count = this.pattern === 'multi' && step <= limit ? 2 : 1;
    for (let index = 0; index < count; index++) {
      const name = step === limit + 1 ? this.force === 'known' ? 'counted_probe' : 'invented_probe'
        : this.pattern === 'unknown' ? 'invented_probe'
        : this.pattern === 'alternate' && step % 2 === 0 ? 'alternate_probe' : 'counted_probe';
      yield { type: 'block-start', index, blockType: 'tool-call' };
      yield { type: 'block-end', index, block: { type: 'tool-call', id: ToolCallId(`budget-${step}-${index}`),
        name, arguments: '{}' } };
    }
    yield { type: 'finish', reason: { kind: 'tool-calls' } };
  }
}

for (const pattern of ['repeat', 'alternate', 'unknown', 'multi'] as const) {
  test(`a ${pattern} tool loop closes once at the explicitly configured turn budget`, { timeout: 30_000 }, async t => {
    const base = join(tmpdir(), 'aegis-budget-tests');
    await mkdir(base, { recursive: true });
    const root = await mkdtemp(join(base, pattern + '-')), model = new ToolLoopModel(pattern);
    let bodies = 0;
    const host = await startAssistantHost({ dataRoot: root, playwrightEndpoint: 'http://127.0.0.1:1', playwrightStepBudget: limit, skills: false, contextualTitles: false,
      model: { provider: 'budget-fixture-only', model: 'fixture' },
      prepare(ctx) {
        ctx.inject(['llm'], child => { child.llm.registerAdapter(['budget-fixture-only'], model); });
        ctx.inject(['tools'], child => {
          for (const name of ['counted_probe', 'alternate_probe']) child.tools.register(defineTool({
            name, description: 'Controlled read-only test observation', parameters: {},
            output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
            execute: async () => { bodies++; return 'CONTROLLED OBSERVATION'; },
          }));
        });
      } });
    const carrier = inProcessCarrier(host), client = await createTestClient(carrier.transport, publishedClientModules());
    let retained: ReturnType<typeof client.sessions.retain> | undefined;
    t.after(async () => {
      retained?.release(); await client.dispose(); await carrier.dispose(); await host.fiber.dispose();
      assert.equal(dirname(resolve(root)), resolve(base)); await rm(root, { recursive: true, force: true });
    });
    await waitFor(client.connection.generation, value => value !== undefined);
    const sid = await client.sessions.create(); retained = client.sessions.retain(sid, { source: 'assistantView' });
    const binding = await retained.ready, events = () => binding.eventSource.getSnapshot().entries.map(row => row.event);
    assert.equal((await binding.session.prompt([{ type: 'text', text: 'Continue the controlled read-only tool task.' }], 'queue')).ok, true);
    await waitFor(binding.eventSource, () => events().some(event => event.type === 'turn/end'));
    await waitFor(binding.session, snapshot => !snapshot.running);
    const terminal = events().find(event => event.type === 'turn/end');
    assert.equal(terminal?.type === 'turn/end' && terminal.data.reason.kind, 'completed', JSON.stringify(terminal));
    assert.equal(model.calls.length, limit + 1);
    assert.equal(bodies, pattern === 'unknown' ? 0 : pattern === 'multi' ? limit * 2 : limit);
    assert.equal(events().filter(event => event.type === 'tool/call').length, pattern === 'multi' ? limit * 2 : limit);
    const facts = events().filter(event => event.type === 'user/message' && String(event.data.source.kind) === 'aegis-tool-budget');
    assert.equal(facts.length, 1, 'the Host persists exhaustion once before the final request');
    assert.match(JSON.stringify(facts[0]), /"limit":20/);
    assert.match(JSON.stringify(facts[0]), /"used":20/);
    assert.ok(model.calls.at(-1)!.messages.some(message => String(message.source?.kind) === 'aegis-tool-budget'),
      'the final model sees the same official persisted fact');
  });
}

for (const force of ['known', 'unknown'] as const) {
  test(`the final request cannot execute a ${force} tool or start another model request`, { timeout: 30_000 }, async t => {
    const base = join(tmpdir(), 'aegis-budget-tests');
    await mkdir(base, { recursive: true });
    const root = await mkdtemp(join(base, force + '-')), model = new ToolLoopModel('repeat', force);
    let bodies = 0;
    const host = await startAssistantHost({ dataRoot: root, playwrightEndpoint: 'http://127.0.0.1:1', playwrightStepBudget: limit, skills: false, contextualTitles: false,
      model: { provider: 'budget-fixture-only', model: 'fixture' },
      prepare(ctx) {
        ctx.inject(['llm'], child => { child.llm.registerAdapter(['budget-fixture-only'], model); });
        ctx.inject(['tools'], child => { child.tools.register(defineTool({
          name: 'counted_probe', description: 'Controlled read-only test observation', parameters: {},
          output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
          execute: async () => { bodies++; return 'CONTROLLED OBSERVATION'; },
        })); });
      } });
    const carrier = inProcessCarrier(host), client = await createTestClient(carrier.transport, publishedClientModules());
    let retained: ReturnType<typeof client.sessions.retain> | undefined;
    t.after(async () => {
      retained?.release(); await client.dispose(); await carrier.dispose(); await host.fiber.dispose();
      assert.equal(dirname(resolve(root)), resolve(base)); await rm(root, { recursive: true, force: true });
    });
    await waitFor(client.connection.generation, value => value !== undefined);
    const sid = await client.sessions.create(); retained = client.sessions.retain(sid, { source: 'assistantView' });
    const binding = await retained.ready, events = () => binding.eventSource.getSnapshot().entries.map(row => row.event);
    assert.equal((await binding.session.prompt([{ type: 'text', text: 'Continue the controlled read-only tool task.' }], 'queue')).ok, true);
    await waitFor(binding.eventSource, () => events().some(event => event.type === 'turn/end'));
    await waitFor(binding.session, snapshot => !snapshot.running);
    const terminal = events().find(event => event.type === 'turn/end');
    assert.ok(terminal?.type === 'turn/end' && terminal.data.reason.kind === 'error', JSON.stringify(terminal));
    assert.equal(terminal.data.reason.error.code, BROWSER_FINAL_TOOL_CALL);
    assert.equal(model.calls.length, limit + 1);
    assert.equal(bodies, limit, 'the final registered-tool proposal must have no side effect');
    const calls = events().filter(event => event.type === 'tool/call');
    const results = events().filter(event => event.type === 'tool/result');
    assert.equal(calls.length, limit + 1); assert.equal(results.length, limit + 1);
    assert.equal(results.at(-1)?.data.message.isError, true, 'even the invalid final proposal settles through the official pipeline');
  });
}
