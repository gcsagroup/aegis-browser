import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { flushLiveSessionLog, readSessionLogText } from '@deepseek-ai/dsh-session-log-export';
import { startAssistantHost } from '../src/host/host.ts';
import { createAssistantHttpBridge } from '../src/server/transport.ts';
import { createAssistantHttpTransport } from '../src/client/http-transport.ts';
import { createTestClient } from './support/client.ts';
import { FixtureModel, publishedClientModules, waitFor } from './support/runtime.ts';

test('diagnostic download omits private content, preserves official correlation and does not mutate or replay the chat', { timeout: 30000 }, async t => {
  const base = fileURLToPath(new URL('../.artifacts/diagnostic-export/', import.meta.url));
  await mkdir(base, { recursive: true }); const root = await mkdtemp(join(base, 'home-'));
  const model = new FixtureModel();
  const host = await startAssistantHost({ dataRoot: root, model: { provider: 'fixture-only', model: 'fixture' }, contextualTitles: false,
    prepare(ctx) { ctx.inject(['llm'], child => child.llm.registerAdapter(['fixture-only'], model)); } });
  const token = randomBytes(32).toString('hex'), bridge = createAssistantHttpBridge(host);
  const transport = await createAssistantHttpTransport({ token, baseURL: 'http://127.0.0.1', fetch: async (input, init) => bridge.handle(new Request(input, init)) });
  const client = await createTestClient(transport.transport, publishedClientModules());
  const id = await client.sessions.create(), reference = client.sessions.retain(id, { source: 'assistantView' }), binding = await reference.ready;
  t.after(async () => { reference.release(); await client.dispose(); await transport.dispose(); await bridge.dispose(); await host.fiber.dispose();
    assert.equal(dirname(resolve(root)), resolve(base)); await rm(root, { recursive: true, force: true }); });
  const privateText = 'PRIVATE-DIAGNOSTIC-CONTENT person@example.test 13800138000 Bearer fixture-company-secret';
  const submission = binding.session.beginSubmission({ mode: 'queue', text: privateText, attachments: [] });
  assert.equal((await binding.session.prompt([{ type: 'text', text: privateText }], 'queue', undefined, submission.requestId)).ok, true);
  const completed = () => binding.eventSource.getSnapshot().entries.filter(entry => entry.type === 'event'
    && entry.event.type === 'turn/end' && entry.event.data.reason.kind === 'completed').length;
  await waitFor(binding.eventSource, () => completed() === 1);
  // A live logical event is not a durable JSONL cut. Use the same official
  // flush barrier as the download, rather than depending on checkpoint timing.
  await flushLiveSessionLog({ sessions: host.sessions }, id, new AbortController().signal);
  const before = await host.sessionQuery.readSession(id);
  const raw = await readSessionLogText(host.sessionPersistence, id, new AbortController().signal);
  assert.ok(raw?.includes(privateText), 'the canonical source remains complete and private');
  const text = await (await transport.sessionLog(id, new AbortController().signal)).text();
  assert.doesNotMatch(text, /PRIVATE-DIAGNOSTIC-CONTENT|person@example|13800138000|fixture-company-secret|Authorization|C:\\\\Users/);
  assert.equal(text.includes(token), false);
  const rows = text.trim().split('\n').map(line => JSON.parse(line));
  assert.equal(rows[0].type, 'diagnostic/session'); assert.equal(rows[0].format, 'aegis-diagnostics.v1');
  assert.equal(rows[0].id, id); assert.equal(rows[0].restorable, false);
  const originalUser = before.events.find(event => event.type === 'user/message' && event.data.source.kind === 'user')!;
  const user = rows.find(row => row.type === 'user/message' && row.seq === originalUser.seq);
  assert.equal(user.time, originalUser.time); assert.equal(user.data.source.rpcId, submission.requestId);
  assert.ok(rows.some(row => row.type === 'assistant/message' && Array.isArray(row.data.stream)));
  assert.ok(rows.some(row => row.type === 'turn/end' && row.data.reason.kind === 'completed'));
  assert.deepEqual((await host.sessionQuery.readSession(id)).events, before.events);
  assert.equal(model.calls.length, 1, 'export performs no generation or replay');
  const next = binding.session.beginSubmission({ mode: 'queue', text: 'ordinary question after export', attachments: [] });
  assert.equal((await binding.session.prompt([{ type: 'text', text: 'ordinary question after export' }], 'queue', undefined, next.requestId)).ok, true);
  await waitFor(binding.eventSource, () => completed() === 2);
  assert.equal((await host.sessionQuery.readSession(id)).events.filter(event => event.type === 'user/message' && event.data.source.kind === 'user').length, 2);
  const held = binding.session.beginSubmission({ mode: 'queue', text: 'hold-for-stop', attachments: [] });
  assert.equal((await binding.session.prompt([{ type: 'text', text: 'hold-for-stop' }], 'queue', undefined, held.requestId)).ok, true);
  await waitFor(binding.eventSource, () => binding.session.getSnapshot().running && model.calls.length === 3, 'generation active before export');
  await transport.sessionLog(id, new AbortController().signal);
  assert.equal(binding.session.getSnapshot().running, true, 'export cannot stop or complete the running task');
  assert.equal(model.calls.length, 3, 'an active export cannot generate a replacement request');
  assert.equal((await binding.session.cancel()).ok, true);
  await waitFor(binding.session, state => !state.running);
  assert.equal(model.cancellations, 1, 'the explicit cancellation still reaches the same model request');
});
