import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { SessionReference } from '@deepseek-ai/dsh-api-session-controller/client';
import { startAssistantHost } from '../src/host/host.ts';
import { createTestClient, type TestAssistantClient } from './support/client.ts';
import { FixtureModel, inProcessCarrier, publishedClientModules, waitFor } from './support/runtime.ts';

test('a running query baseline preserves a fresh live error, while another Client starting the next Host run retires it', { timeout: 30_000 }, async t => {
  const artifactRoot = fileURLToPath(new URL('../.artifacts/client-live-error/', import.meta.url));
  await mkdir(artifactRoot, { recursive: true });
  const dataRoot = await mkdtemp(join(artifactRoot, 'profile-'));
  const clients: TestAssistantClient[] = [];
  const carriers: ReturnType<typeof inProcessCarrier>[] = [];
  const references: SessionReference[] = [];
  let host: Awaited<ReturnType<typeof startAssistantHost>> | undefined;
  t.after(async () => {
    for (const reference of references) reference.release();
    try { for (const client of clients) await client.dispose(); }
    finally {
      try { for (const carrier of carriers) await carrier.dispose(); }
      finally {
        try { await host?.fiber.dispose(); }
        finally {
          assert.equal(dirname(resolve(dataRoot)), resolve(artifactRoot));
          await rm(dataRoot, { recursive: true, force: true });
        }
      }
    }
  });
  const fixture = new FixtureModel();
  host = await startAssistantHost({ dataRoot, skills: false, contextualTitles: false,
    model: { provider: 'fixture-only', model: 'fixture' },
    prepare(ctx) { ctx.inject(['llm'], child => child.llm.registerAdapter(['fixture-only'], fixture)); },
  });
  const modules = publishedClientModules();
  const senderCarrier = inProcessCarrier(host); carriers.push(senderCarrier);
  const senderClient = await createTestClient(senderCarrier.transport, modules); clients.push(senderClient);
  const observerCarrier = inProcessCarrier(host); carriers.push(observerCarrier);
  const baselines: { sessionId: string; running: boolean }[][] = [];
  const observerClient = await createTestClient({ ...observerCarrier.transport,
    async fetch(input, init) {
      const response = await observerCarrier.transport.fetch!(input, init);
      if (new URL(input, 'http://127.0.0.1/').pathname === '/api/session/list') {
        const frame = await response.clone().json() as {
          result?: { ok?: boolean; value?: { items?: { sessionId: string; running: boolean }[] } };
        };
        assert.ok(frame.result);
        assert.equal(frame.result.ok, true, 'observe the real successful session.list reply');
        assert.ok(frame.result.value);
        assert.ok(Array.isArray(frame.result.value.items));
        baselines.push(frame.result.value.items.map(({ sessionId, running }) => ({ sessionId, running })));
      }
      return response;
    },
  }, modules); clients.push(observerClient);
  for (const client of clients) await waitFor(client.connection.generation, value => value !== undefined);
  const id = await senderClient.sessions.create();
  await observerClient.sessions.refresh();
  const senderReference = senderClient.sessions.retain(id, { source: 'assistantView' }); references.push(senderReference);
  const observerReference = observerClient.sessions.retain(id, { source: 'assistantView' }); references.push(observerReference);
  const sender = await senderReference.ready, observer = await observerReference.ready;
  const events = () => observer.eventSource.getSnapshot().entries.map(entry => entry.event);
  const startHeldTurn = async (turn: number) => {
    const text = 'hold-for-stop';
    const submission = sender.session.beginSubmission({ mode: 'queue', text, attachments: [] });
    assert.equal((await sender.session.prompt([{ type: 'text', text }], 'queue', undefined, submission.requestId)).ok, true);
    await waitFor(observer.eventSource, window => window.entries.some(entry => entry.event.type === 'assistant/live-chunk'
      && entry.event.data.turn === turn), `held turn ${turn} reaches the observing Client`);
    await waitFor(observer.session, state => state.running, `held turn ${turn} is running`);
    assert.equal(fixture.calls.length, turn);
    assert.equal(events().some(event => event.type === 'turn/end' && event.data.turn === turn), false);
  };
  const stopHeldTurn = async (turn: number) => {
    assert.equal((await sender.session.cancel()).ok, true);
    await waitFor(observer.eventSource, window => window.entries.some(entry => entry.event.type === 'turn/end'
      && entry.event.data.turn === turn && entry.event.data.reason.kind === 'aborted'), `turn ${turn} is formally stopped`);
    await waitFor(observer.session, state => !state.running, `turn ${turn} is idle`);
  };
  await startHeldTurn(1);
  // Test-only unpositioned diagnostic. The held provider and durable turn stay
  // running; this is not a simulated provider failure or a product terminal.
  const diagnostic = 'controlled live diagnostic during an existing run';
  host.emit('api-session/error', id, diagnostic);
  await waitFor(observer.session, state => state.lastAgentError === diagnostic, 'fresh live diagnostic');
  const baselineCount = baselines.length;
  // Official refresh -> remote session.list -> refreshList installs each
  // resident Session's running baseline. Observe the actual wire reply too,
  // so a cached list or an idle baseline cannot qualify this regression.
  await observerClient.sessions.refresh();
  assert.equal(baselines.length, baselineCount + 1, 'refresh completes a new real list query');
  assert.equal(baselines.at(-1)!.find(row => row.sessionId === id)?.running, true);
  assert.equal(observer.session.getSnapshot().running, true);
  assert.equal(observer.session.getSnapshot().lastAgentError, diagnostic, 'running=true from a query is not a new execution');
  await stopHeldTurn(1);
  assert.equal(observer.session.getSnapshot().lastAgentError, diagnostic, 'idle alone does not retire an unpositioned error');
  // Only the other Client submits. The observer cannot clear its own error
  // through prompt(); it must receive the real subsequent Host start.
  await startHeldTurn(2);
  await waitFor(observer.session, state => state.lastAgentError === null, 'next live Host start retires the old diagnostic');
  assert.equal(observer.session.getSnapshot().running, true);
  await stopHeldTurn(2);
});
