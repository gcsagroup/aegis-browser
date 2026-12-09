import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm';
import type { SessionId } from '@deepseek-ai/dsh-session/types';
import { InterjectionModel } from './support/interjection-model.ts';
import { startAssistantHost } from '../src/host/host.ts';
import { listenAssistantApp } from '../src/server/app.ts';
import { createAssistantHttpTransport } from '../src/client/http-transport.ts';
import { createTestClient } from './support/client.ts';
import { publishedClientModules, waitFor } from './support/runtime.ts';

async function setup(t: TestContext, model = new InterjectionModel(), releaseHeldCleanup = () => {}) {
  const base = fileURLToPath(new URL('../../.artifacts/restart-recovery-20261115/interjection/', import.meta.resolve('@gcsa-aegis/assistant/package.json')));
  await mkdir(base, { recursive: true }); const root = await mkdtemp(join(base, 'home-'));
  const claims: {sessionId: SessionId; requestId: string; turn: number}[] = [];
  const proposedSteps: (typeof claims[number] & {step: number})[] = [];
  const host = await startAssistantHost({ dataRoot: root, skills: false, contextualTitles: false,
    model: { provider: 'interjection-fixture', model: 'interjection' },
    prepare(ctx) {
      ctx.inject(['llm'], child => child.llm.registerAdapter(['interjection-fixture'], model));
      // Claims are live Agent dispatch facts, not persisted SessionEvents.
      ctx.on('agent/inbox/claimed', ({agent, message, turn}) => {
        if (message.source.kind === 'user' && 'rpcId' in message.source)
          claims.push({sessionId: agent.id, requestId: message.source.rpcId, turn});
      });
      ctx.on('agent/pre-step', ({agent, messages, turn, step}, next) => {
        for (const message of messages) if (message.source.kind === 'user' && 'rpcId' in message.source)
          proposedSteps.push({sessionId: agent.id, requestId: message.source.rpcId, turn, step});
        return next();
      });
    } });
  const token = randomBytes(32).toString('hex'), app = await listenAssistantApp(host, token);
  const http = await createAssistantHttpTransport({ token, baseURL: app.origin,
    fetch(input, init) { const request = new Request(input, init), headers = new Headers(request.headers); headers.set('origin', app.origin); return fetch(request, { headers }); } });
  const client = await createTestClient(http.transport, publishedClientModules()), id = await client.sessions.create();
  const reference = client.sessions.retain(id, { source: 'assistantView' }), binding = await reference.ready;
  t.after(async () => { releaseHeldCleanup(); model.release.resolve(); model.secondRelease.resolve(); reference.release(); await client.dispose(); await http.dispose(); await app.dispose(); await host.fiber.dispose();
    assert.equal(dirname(resolve(root)), resolve(base)); await rm(root, { recursive: true, force: true }); });
  const events = () => binding.eventSource.getSnapshot().entries.map(entry => entry.event);
  return { host, id, model, binding, events, claims, proposedSteps, async send(text: string, mode: 'queue' | 'steer') {
    const submission = binding.session.beginSubmission({ mode, text, attachments: [] });
    const result = await binding.session.prompt([{ type: 'text', text }], mode, undefined, submission.requestId);
    return { result, requestId: submission.requestId };
  } };
}

test('official guide interrupts sampling while step and queued turn retain their exact RPCs', { timeout: 25000 }, async t => {
  const h = await setup(t, new InterjectionModel(true));
  const first = await h.send('first task', 'queue'); assert.equal(first.result.ok, true); await h.model.entered.promise;
  const step = await h.send('supplement this task', 'steer');
  await h.model.secondEntered.promise;
  const turn = await h.send('a separate next task', 'queue');
  assert.equal(step.result.ok, true); assert.equal(turn.result.ok, true);
  assert.equal(h.model.cancelled, 1); assert.equal(h.model.calls.length, 2);
  const admitted = (await h.host.sessionQuery.readSession(h.id)).events;
  for (const [target, rpc] of [['next-step', step.requestId], ['next-turn', turn.requestId]] as const)
    assert.ok(admitted.some(event => event.type === 'agent/inbox/spliced' && event.data.target === target
      && event.data.inserted.some(message => message.source.kind === 'user' && 'rpcId' in message.source && message.source.rpcId === rpc)));
  assert.deepEqual(h.claims.filter(claim => claim.requestId === step.requestId),
    [{sessionId: h.id, requestId: step.requestId, turn: 1}], 'the exact guide is claimed once by the original turn');
  assert.deepEqual(h.proposedSteps.filter(proposal => proposal.requestId === step.requestId),
    [{sessionId: h.id, requestId: step.requestId, turn: 1, step: 2}], 'the claimed guide owns the original turn second step');
  h.model.secondRelease.resolve();
  await waitFor(h.binding.eventSource, () => h.events().filter(event => event.type === 'turn/end').length === 2);
  await waitFor(h.binding.session, value => !value.running);
  assert.equal(h.model.calls.length, 3); assert.equal(h.model.cancelled, 1);
  assert.ok(h.model.calls[1]!.includes('supplement this task'));
  assert.ok(!h.model.calls[1]!.includes('a separate next task'));
  assert.ok(h.model.calls[2]!.includes('a separate next task'));
  const userRpcs = h.events().flatMap(event => event.type === 'user/message' && event.data.source.kind === 'user'
    && 'rpcId' in event.data.source ? [event.data.source.rpcId] : []);
  assert.deepEqual([...userRpcs], [first.requestId, step.requestId, turn.requestId]);
  const starts = h.events().filter(event => event.type === 'step/start');
  assert.deepEqual([...starts].map(event => event.data.turn), [1, 1, 2]);
});

test('explicit Stop keeps its native cancellation semantics for queued and step input', { timeout: 25000 }, async t => {
  const cleanupEntered = Promise.withResolvers<void>(), cleanupRelease = Promise.withResolvers<void>();
  class CleanupModel extends InterjectionModel {
    override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
      try { yield* super.stream(options); }
      finally {
        // Hold real sampler cleanup after its guide abort. This leaves both
        // accepted inputs unclaimed until the independent parent Stop arrives.
        if (this.calls.length === 1 && options.signal?.aborted) {
          cleanupEntered.resolve(); await cleanupRelease.promise;
        }
      }
    }
  }
  const h = await setup(t, new CleanupModel(), () => cleanupRelease.resolve());
  assert.equal((await h.send('first task', 'queue')).result.ok, true); await h.model.entered.promise;
  assert.equal((await h.send('supplement this task', 'steer')).result.ok, true);
  await cleanupEntered.promise;
  assert.equal((await h.send('a separate next task', 'queue')).result.ok, true);
  assert.equal((await h.binding.session.cancel()).ok, true);
  cleanupRelease.resolve();
  await waitFor(h.binding.session, value => !value.running);
  await waitFor(h.binding.eventSource, () => h.events().some(event => event.type === 'turn/end'));
  assert.equal(h.model.cancelled, 1); assert.equal(h.model.calls.length, 1);
  assert.equal(h.events().filter(event => event.type === 'turn/end').at(-1)?.data.reason.kind, 'aborted');
  const resolved = await h.host.sessionController.resolveAgent(h.id);
  assert.ok('agent' in resolved);
  assert.equal(resolved.agent.inbox.nextStep.length, 1);
  assert.equal(resolved.agent.inbox.nextTurn.length, 1, 'The official cancel uses keepInbox; Stop cannot silently discard accepted input');
});
