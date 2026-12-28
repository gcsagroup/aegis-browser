import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { resolve, sep, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setImmediate } from 'node:timers/promises';
import type { Context } from '@deepseek-ai/cordis';
import type { SessionReference } from '@deepseek-ai/dsh-api-session-controller/client';
import type { TestAssistantClient } from './support/client.ts';
import { startAssistantHost } from '../src/host/host.ts';
import { createTestClient } from './support/client.ts';
import { FixtureModel, inProcessCarrier, publishedClientModules, waitFor } from './support/runtime.ts';

test('official Host/Client: chat, idempotent receipt, detach, stop and journal restart', { timeout: 30_000 }, async t => {
  const artifactRoot = fileURLToPath(new URL('../.artifacts/tests/', import.meta.url));
  await mkdir(artifactRoot, { recursive: true });
  const dataRoot = await mkdtemp(join(artifactRoot, 'host-'));
  let host: Context | undefined;
  let client: TestAssistantClient | undefined;
  let carrier: ReturnType<typeof inProcessCarrier> | undefined;
  let reference: SessionReference | undefined;
  t.after(async () => {
    reference?.release();
    await client?.dispose();
    await carrier?.dispose();
    await host?.fiber.dispose();
    assert.ok(resolve(dataRoot).startsWith(resolve(artifactRoot) + sep));
    await rm(dataRoot, { recursive: true, force: true });
  });
  const fixture = new FixtureModel();
  const options = {
    dataRoot, model: { provider: 'fixture-only', model: 'fixture' },
    prepare(ctx: Parameters<NonNullable<Parameters<typeof startAssistantHost>[0]['prepare']>>[0]) {
      ctx.inject(['llm'], child => { child.llm.registerAdapter(['fixture-only'], fixture); });
    },
  };
  host = await startAssistantHost(options);
  const modules = publishedClientModules();
  carrier = inProcessCarrier(host);
  client = await createTestClient(carrier.transport, modules);
  await waitFor(client.connection.generation, value => value !== undefined, 'first connection');
  const sessionId = await client.sessions.create();
  reference = client.sessions.retain(sessionId, { source: 'assistantView' });
  let binding = await reference.ready;
  const submission = binding.session.beginSubmission({ mode: 'queue', text: 'hello', attachments: [] });
  const content = [{ type: 'text' as const, text: 'hello' }];
  assert.equal((await binding.session.prompt(content, 'queue', undefined, submission.requestId)).ok, true);
  await waitFor(binding.session, state => !state.running && fixture.calls.length === 1, 'first model turn');
  assert.equal(fixture.calls.length, 1);
  // Same request id crosses the real Host admission boundary twice.
  assert.equal((await binding.session.prompt(content, 'queue', undefined, submission.requestId)).ok, true);
  assert.equal(fixture.calls.length, 1);
  assert.ok(binding.eventSource.getSnapshot().entries.length > 0);
  assert.deepEqual(fixture.calls[0]?.tools?.map(tool => tool.name), ['create_file', 'skill']);

  const followup = binding.session.beginSubmission({ mode: 'queue', text: 'followup', attachments: [] });
  await binding.session.prompt([{ type: 'text', text: 'followup' }], 'queue', undefined, followup.requestId);
  await waitFor(binding.session, state => !state.running && fixture.calls.length === 2, 'followup turn');
  const history = fixture.calls[1]!.messages.flatMap(message => message.content.flatMap(block => block.type === 'text' ? [block.text] : []));
  assert.ok(history.includes('hello'));
  assert.ok(history.includes('fixture-answer-1'));
  assert.ok(history.includes('followup'));

  const stopSubmission = binding.session.beginSubmission({ mode: 'queue', text: 'hold-for-stop', attachments: [] });
  await binding.session.prompt([{ type: 'text', text: 'hold-for-stop' }], 'queue', undefined, stopSubmission.requestId);
  // Stream deltas update the event source independently of the session state.
  await waitFor(binding.eventSource, () => binding.session.getSnapshot().running && fixture.calls.length === 3, 'model waiting for stop');
  assert.equal(fixture.calls.length, 3);
  assert.equal((await binding.session.cancel()).ok, true);
  await waitFor(binding.session, state => !state.running, 'stopped model turn');
  assert.equal(fixture.cancellations, 1);

  const background = binding.session.beginSubmission({ mode: 'queue', text: 'hold-for-stop', attachments: [] });
  await binding.session.prompt([{ type: 'text', text: 'hold-for-stop' }], 'queue', undefined, background.requestId);
  await waitFor(binding.eventSource, () => binding.session.getSnapshot().running && fixture.calls.length === 4, 'background model turn');
  reference.release();
  await setImmediate();
  assert.equal(fixture.calls[3]!.signal?.aborted, false, 'releasing a view must not cancel the Host turn');
  const previousRpc = client.connection.rpc;
  const listRequest = { args: { _request: {} } };
  assert.equal((await previousRpc.call('/api', 'session/list', listRequest)).ok, true);
  await client.dispose();
  await carrier.dispose();
  assert.equal(carrier.signal.aborted, true, 'transport close must release its Peer');
  const denied = await previousRpc.call('/api', 'session/list', listRequest);
  assert.equal(denied.ok, false);
  if (!denied.ok) assert.equal(denied.error.code, 'gateway/peer-disposed');
  await setImmediate();
  assert.equal(fixture.calls[3]!.signal?.aborted, false, 'closing the connection must not cancel the Host turn');
  carrier = inProcessCarrier(host);
  client = await createTestClient(carrier.transport, modules);
  await waitFor(client.connection.generation, value => value !== undefined);
  await client.sessions.refresh();
  reference = client.sessions.retain(sessionId, { source: 'assistantView' });
  binding = await reference.ready;
  await waitFor(binding.session, state => state.running, 'reattached running turn');
  assert.equal((await binding.session.cancel()).ok, true);
  await waitFor(binding.session, state => !state.running, 'reattached turn stopped');
  assert.equal(fixture.cancellations, 2);
  // Control-idle and journal delivery are separate official streams. Wait for durable settlement.
  await waitFor(binding.eventSource, state => state.entries.some(entry =>
    entry.event.type === 'turn/end' && entry.event.data.turn === 4), 'durable fourth turn');
  const beforeRestart = binding.eventSource.getSnapshot().entries.map(entry => entry.event);
  assert.ok(beforeRestart.every(event => event.type !== 'assistant/live-chunk'));
  assert.ok(beforeRestart.length > 0);
  reference.release();
  await client.dispose();
  await carrier.dispose();
  await host.fiber.dispose();

  // New official services read the durable journal; no product chat database is involved.
  host = await startAssistantHost(options);
  carrier = inProcessCarrier(host);
  client = await createTestClient(carrier.transport, modules);
  await waitFor(client.connection.generation, value => value !== undefined);
  await client.sessions.refresh();
  reference = client.sessions.retain(sessionId, { source: 'assistantView' });
  binding = await reference.ready;
  assert.deepEqual(binding.eventSource.getSnapshot().entries.map(entry => entry.event), beforeRestart);
  assert.equal(fixture.calls.length, 4, 'restart must not replay the last prompt');
  assert.equal(binding.sessionId, sessionId);
  const afterRestart = binding.session.beginSubmission({ mode: 'queue', text: 'after-restart', attachments: [] });
  assert.equal((await binding.session.prompt([{ type: 'text', text: 'after-restart' }], 'queue', undefined, afterRestart.requestId)).ok, true);
  await waitFor(binding.session, state => !state.running && fixture.calls.length === 5, 'continued cold session');
  const restoredContext = fixture.calls[4]!.messages.flatMap(message => message.content.flatMap(block => block.type === 'text' ? [block.text] : []));
  for (const text of ['hello', 'fixture-answer-1', 'followup', 'after-restart']) assert.ok(restoredContext.includes(text));
});

test('Host refuses ready state when the configured model adapter is absent', async t => {
  const artifactRoot = fileURLToPath(new URL('../.artifacts/tests/', import.meta.url));
  await mkdir(artifactRoot, { recursive: true });
  const dataRoot = await mkdtemp(join(artifactRoot, 'missing-adapter-'));
  t.after(async () => {
    assert.ok(resolve(dataRoot).startsWith(resolve(artifactRoot) + sep));
    await rm(dataRoot, { recursive: true, force: true });
  });
  await assert.rejects(startAssistantHost({
    dataRoot, model: { provider: 'not-installed', model: 'not-configured' },
  }), /no adapter registered/);
});
