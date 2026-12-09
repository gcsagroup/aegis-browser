import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdir, mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { defineTool } from '@deepseek-ai/dsh-tools';
import { LlmError, ToolCallId, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm';
import type { SessionBinding, SessionReference } from '@deepseek-ai/dsh-api-session-controller/client';
import type { SessionEvent, SessionId } from '@deepseek-ai/dsh-session/types';
import type { ToolBudgetSource } from '../src/tool-budget.ts';
import { startAssistantHost } from '../src/host/host.ts';
import { createTestClient } from './support/client.ts';
import { FixtureModel, inProcessCarrier, publishedClientModules, waitFor } from './support/runtime.ts';

// Real official Host, Client, executor, inbox and JSONL persistence. Only this
// read-only observation tool and model adapter are controlled; no browser/key.
const limit = 20, toolName = 'public_budget_read_probe', finalText = 'CONTROLLED BUDGET FINAL';
const preparationFailureCode = 'CONTROLLED_BUDGET_REQUEST_PREPARATION_FAILED';
type BudgetEvent = SessionEvent<'user/message'> & { readonly data: { readonly source: ToolBudgetSource } };
const budgetFacts = (events: readonly SessionEvent[]): BudgetEvent[] => events.filter(
  (event): event is BudgetEvent => event.type === 'user/message' && event.data.source.kind === 'aegis-tool-budget',
);
// The published Client factories run in a VM realm in support/runtime.ts.
// Localize their data at this boundary so strict comparisons still check the
// full durable event (including JSONL identity), rather than realm prototypes.
const eventsOf = (binding: SessionBinding): SessionEvent[] => structuredClone(
  binding.eventSource.getSnapshot().entries.flatMap(row => row.type === 'event' ? [row.event] : []),
);

class ReadOnlyLoopModel extends FixtureModel {
  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.calls.push(options);
    assert.ok(this.calls.length <= limit * 3, 'controlled fixture safety ceiling, not a product budget override');
    const offered = options.tools?.some(tool => tool.name === toolName);
    const block = offered
      ? { type: 'tool-call' as const, id: ToolCallId('boundary-read-' + this.calls.length), name: toolName, arguments: '{}' }
      : { type: 'text' as const, text: finalText };
    yield { type: 'block-start', index: 0, blockType: block.type };
    yield { type: 'block-end', index: 0, block };
    yield { type: 'finish', reason: { kind: offered ? 'tool-calls' : 'stop' } };
  }
}

async function profile(prefix: string) {
  const base = fileURLToPath(new URL('../.artifacts/tool-loop-budget-tests/', import.meta.url));
  await mkdir(base, { recursive: true });
  return { base, root: await mkdtemp(join(base, 'boundaries-' + prefix + '-')) };
}

async function open(root: string, options: { pauseAt?: number; failFinalPreparation?: boolean } = {}) {
  const model = new ReadOnlyLoopModel(), held = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const preparations: { turn: number; step: number; facts: readonly BudgetEvent[] }[] = [];
  let bodies = 0;
  const host = await startAssistantHost({
    dataRoot: root, skills: false, contextualTitles: false,
    model: { provider: 'tool-budget-boundaries-fixture-only', model: 'fixture' },
    // Deliberately no Playwright workspace or budget override: ordinary public
    // tools must receive the product's default twenty-step turn budget.
    prepare(ctx) {
      ctx.inject(['llm'], child => { child.llm.registerAdapter(['tool-budget-boundaries-fixture-only'], model); });
      ctx.inject(['tools'], child => { child.tools.register(defineTool({
        name: toolName, description: 'CONTROLLED TEST ONLY: read-only observation with no external effect', parameters: {},
        output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
        async execute() {
          bodies++;
          if (bodies === options.pauseAt) { held.resolve(); await release.promise; }
          return 'CONTROLLED READ-ONLY OBSERVATION';
        },
      })); });
      if (options.failFinalPreparation) ctx.on('agent/created', ({ agent }) => {
        // Official prepareRequest invokes this public request-configuration
        // waterfall before assembly/dispatch. Do not patch its private method.
        agent.ctx.on('agent/request', (request, next) => {
          if (request.turn === 1 && request.step === limit + 1) {
            preparations.push({ turn: request.turn, step: request.step,
              facts: structuredClone(budgetFacts(agent.session.snapshotEvents())) });
            throw new LlmError('Controlled next-request preparation failure', preparationFailureCode);
          }
          return next();
        });
        return undefined;
      });
    },
  });
  const carrier = inProcessCarrier(host), client = await createTestClient(carrier.transport, publishedClientModules());
  await waitFor(client.connection.generation, value => value !== undefined);
  const refs: SessionReference[] = [];
  let closed = false;
  return {
    host, client, model, held, release, preparations, bodies: () => bodies,
    async retain(id: SessionId) {
      await client.sessions.refresh();
      const ref = client.sessions.retain(id, { source: 'assistantView' }); refs.push(ref); return ref.ready;
    },
    async close() {
      if (closed) return;
      closed = true; release.resolve();
      for (const ref of refs) ref.release();
      await client.dispose(); await carrier.dispose(); await host.sessionPersistence.flush(); await host.fiber.dispose();
    },
  };
}

async function send(binding: SessionBinding, text: string, mode: 'queue' | 'steer' = 'queue') {
  const submission = binding.session.beginSubmission({ mode, text, attachments: [] });
  assert.equal((await binding.session.prompt([{ type: 'text', text }], mode, undefined, submission.requestId)).ok, true);
  return submission.requestId;
}

async function ended(binding: SessionBinding, turn: number, kind: 'completed' | 'error' = 'completed') {
  await waitFor(binding.eventSource, () => eventsOf(binding).some(event => event.type === 'turn/end' && event.data.turn === turn),
    'official turn ' + turn + ' end', 15_000);
  await waitFor(binding.session, snapshot => !snapshot.running, 'official turn ' + turn + ' idle');
  const terminal = eventsOf(binding).find(event => event.type === 'turn/end' && event.data.turn === turn);
  assert.ok(terminal?.type === 'turn/end');
  assert.equal(terminal.data.reason.kind, kind, JSON.stringify(terminal));
  return terminal;
}

test('ordinary steering changes RID inside one official turn without replenishing the public tool budget', { timeout: 30_000 }, async t => {
  const { base, root } = await profile('steer'), h = await open(root, { pauseAt: 7 });
  t.after(async () => {
    await h.close(); assert.equal(dirname(resolve(root)), resolve(base)); await rm(root, { recursive: true, force: true });
  });
  const sid = await h.client.sessions.create(), binding = await h.retain(sid);
  const original = await send(binding, 'Start the controlled read-only task.');
  await h.held.promise;
  const steering = await send(binding, 'Keep reading under this corrected request.', 'steer');
  assert.notEqual(steering, original);
  h.release.resolve();
  await ended(binding, 1);

  const events = eventsOf(binding), facts = budgetFacts(events);
  assert.equal(events.filter(event => event.type === 'turn/start').length, 1, 'ordinary steering remains in the same official turn');
  assert.equal(h.bodies(), limit, 'the seven pre-steer observations remain charged after changing RID');
  assert.equal(events.filter(event => event.type === 'tool/call').length, limit);
  assert.equal(h.model.calls.length, limit + 1);
  assert.equal(facts.length, 1);
  assert.deepEqual(facts[0]!.data.source, { kind: 'aegis-tool-budget', turn: 1, limit, used: limit,
    reason: 'step-budget', requestId: steering });
  const users = events.filter((event): event is SessionEvent<'user/message'> => event.type === 'user/message' && event.data.source.kind === 'user');
  assert.deepEqual(users.map(event => 'rpcId' in event.data.source ? event.data.source.rpcId : undefined), [original, steering]);
  const final = h.model.calls.at(-1)!;
  assert.equal(final.tools?.length ?? 0, 0);
  const admitted = final.messages.findLast(message => message.source?.kind === 'user');
  assert.ok(admitted?.source && 'rpcId' in admitted.source && admitted.source.rpcId === steering,
    'the tool-free final answer receives the newly claimed user request');
});

test('a later official turn in the same Session receives a fresh default twenty-step public tool budget', { timeout: 30_000 }, async t => {
  const { base, root } = await profile('next-turn'), h = await open(root);
  t.after(async () => {
    await h.close(); assert.equal(dirname(resolve(root)), resolve(base)); await rm(root, { recursive: true, force: true });
  });
  const sid = await h.client.sessions.create(), binding = await h.retain(sid);
  const first = await send(binding, 'First controlled read-only task.'); await ended(binding, 1);
  assert.equal(h.bodies(), limit);
  assert.equal(h.model.calls.at(-1)!.tools?.length ?? 0, 0);

  const second = await send(binding, 'A separate controlled read-only task.'); await ended(binding, 2);
  const events = eventsOf(binding), facts = budgetFacts(events);
  assert.equal(h.bodies(), limit * 2, 'the new turn can actually execute twenty new read-only bodies');
  assert.equal(h.model.calls.length, (limit + 1) * 2);
  assert.ok(h.model.calls[limit + 1]!.tools?.some(tool => tool.name === toolName), 'the new turn reopens the real tool catalog');
  for (const turn of [1, 2]) {
    assert.equal(events.filter(event => event.type === 'tool/call' && event.data.turn === turn).length, limit);
    assert.equal(events.filter(event => event.type === 'assistant/message' && event.data.turn === turn
      && event.data.message.content.some(block => block.type === 'text' && block.text === finalText)).length, 1);
  }
  assert.deepEqual(facts.map(event => event.data.source), [
    { kind: 'aegis-tool-budget', turn: 1, limit, used: limit, reason: 'step-budget', requestId: first },
    { kind: 'aegis-tool-budget', turn: 2, limit, used: limit, reason: 'step-budget', requestId: second },
  ]);
});

test('exhaustion is logged before the next prepareRequest can fail and cold reopening restores only that fact', { timeout: 30_000 }, async t => {
  const { base, root } = await profile('prepare-failure');
  let h = await open(root, { failFinalPreparation: true });
  t.after(async () => {
    await h.close(); assert.equal(dirname(resolve(root)), resolve(base)); await rm(root, { recursive: true, force: true });
  });
  const sid = await h.client.sessions.create(), binding = await h.retain(sid);
  const requestId = await send(binding, 'Read until the controlled preparation boundary.');
  const terminal = await ended(binding, 1, 'error');
  assert.equal(terminal.data.reason.kind === 'error' ? terminal.data.reason.error.code : undefined, preparationFailureCode);
  assert.equal(h.bodies(), limit);
  assert.equal(h.model.calls.length, limit, 'failed preparation must never dispatch the tool-free final generation');
  assert.equal(h.preparations.length, 1);
  const factsBeforeThrow = h.preparations[0]!.facts;
  assert.equal(factsBeforeThrow.length, 1, 'the official log already contains exhaustion when request preparation begins');
  assert.deepEqual(factsBeforeThrow[0]!.data.source, { kind: 'aegis-tool-budget', turn: 1, limit, used: limit,
    reason: 'step-budget', requestId });
  assert.ok(Number(factsBeforeThrow[0]!.seq) < Number(terminal.seq));

  await h.host.sessionPersistence.flush();
  const paths = await readdir(join(root, 'sessions'), { recursive: true });
  const journals = await Promise.all(paths.filter(path => path.includes(sid) && path.endsWith('session.v4.jsonl'))
    .map(path => readFile(join(root, 'sessions', path), 'utf8')));
  assert.ok(journals.length > 0, 'read the actual official JSONL, not only the live Client projection');
  const diskEvents = journals.flatMap(text => text.trim().split('\n').filter(Boolean).map(line => JSON.parse(line) as SessionEvent));
  assert.deepEqual(budgetFacts(diskEvents), factsBeforeThrow, 'the fact survives the preparation error on the official disk journal');

  await h.close(); h = await open(root);
  const cold = await h.retain(sid);
  await waitFor(cold.eventSource, () => budgetFacts(eventsOf(cold)).length === 1, 'cold exhaustion fact restored');
  await waitFor(cold.session, snapshot => !snapshot.running, 'cold session stays idle');
  // Give the official inbox/Client publications a turn to reveal an accidental
  // resume. Reopening is an observation, not another user prompt.
  await delay(50);
  assert.deepEqual(budgetFacts(eventsOf(cold)), factsBeforeThrow, 'cold recovery neither loses nor duplicates the fact');
  assert.equal(h.model.calls.length, 0, 'retaining the historical Session does not regenerate its final answer');
  assert.equal(h.bodies(), 0, 'historical exhaustion does not rerun a tool');
  assert.equal(eventsOf(cold).filter(event => event.type === 'turn/start').length, 1);
  assert.equal(eventsOf(cold).filter(event => event.type === 'turn/end').length, 1);
});