import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdir, mkdtemp, rm} from 'node:fs/promises';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {ToolCallId, type GenerateOptions, type StreamChunk} from '@deepseek-ai/dsh-llm';
import {startAssistantHost} from '../src/host/host.ts';
import {createTestClient} from './support/client.ts';
import {FixtureModel, inProcessCarrier, publishedClientModules, waitFor} from './support/runtime.ts';

test('healthy public research uses request lifetimes instead of the retired whole-turn minute', {timeout: 20_000}, async t => {
  const base = fileURLToPath(new URL('../.artifacts/research-request-lifecycle/', import.meta.url));
  await mkdir(base, {recursive: true}); const root = await mkdtemp(join(base, 'profile-'));
  // Advance monotonic elapsed time only: this is a policy regression, not a
  // claim that a real model or browser ran for 65 wall-clock seconds.
  const monotonic = performance.now.bind(performance); let elapsed = 0, searches = 0;
  t.mock.method(performance, 'now', () => monotonic() + elapsed);
  class Research extends FixtureModel {
    override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
      this.calls.push(options);
      if (this.calls.length === 1) {
        elapsed = 65_000;
        yield {type: 'block-start', index: 0, blockType: 'tool-call'};
        yield {type: 'block-end', index: 0, block: {type: 'tool-call', id: ToolCallId('research'),
          name: 'web_search', arguments: JSON.stringify({query: 'controlled public source'})}};
        yield {type: 'finish', reason: {kind: 'tool-calls'}}; return;
      }
      yield {type: 'block-start', index: 0, blockType: 'text'};
      yield {type: 'block-end', index: 0, block: {type: 'text', text: 'The acquired source remains usable.'}};
      yield {type: 'finish', reason: {kind: 'stop'}};
    }
  }
  const model = new Research();
  const host = await startAssistantHost({dataRoot: root, model: {provider: 'fixture-only', model: 'fixture'}, skills: false,
    search: {id: 'exa-mcp', async search(request, signal) {
      signal?.throwIfAborted(); searches++;
      return {provider: 'exa-mcp', query: request.query, retrievedAt: new Date().toISOString(), truncated: false,
        sources: [{url: 'https://example.test/source', title: 'Controlled source', snippet: 'Available evidence'}]};
    }}, prepare(ctx) {ctx.inject(['llm'], child => child.llm.registerAdapter(['fixture-only'], model));}});
  const carrier = inProcessCarrier(host), client = await createTestClient(carrier.transport, publishedClientModules());
  await waitFor(client.connection.generation, value => value !== undefined);
  const sid = await client.sessions.create(), ref = client.sessions.retain(sid, {source: 'assistantView'}), binding = await ref.ready;
  t.after(async () => {ref.release(); await client.dispose(); await carrier.dispose(); await host.fiber.dispose();
    assert.equal(dirname(resolve(root)), resolve(base)); await rm(root, {recursive: true, force: true});});
  assert.equal((await binding.session.prompt([{type: 'text', text: 'Research this public question.'}], 'queue')).ok, true);
  await waitFor(binding.eventSource, state => state.entries.some(row => row.event.type === 'turn/end'), 'formal research end');
  const end = binding.eventSource.getSnapshot().entries.findLast(row => row.event.type === 'turn/end')!.event;
  assert.ok(end.type === 'turn/end'); assert.equal(end.data.reason.kind, 'completed');
  assert.equal(searches, 1); assert.equal(model.calls.length, 2);
});
