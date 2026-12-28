import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { startAssistantHost } from '../src/host/host.ts';
import { companyHostOptions, parseCompanyModelConfig } from '../src/host/company-model.ts';
import { createTestClient } from './support/client.ts';
import { inProcessCarrier, publishedClientModules, waitFor } from './support/runtime.ts';
import { projectTranscript } from '../src/client/transcript.ts';

// Real HTTP/SSE and the locked company adapter, not a simulated LlmAdapter.
// The endpoint is controlled; this does not measure Gemma or remote GPU abort.
test('stream cancellation and production idle timeouts preserve partial text and allow the next turn', { timeout: 170_000 }, async t => {
  type Mode = 'cancel' | 'silent' | 'partial' | 'good';
  let mode: Mode = 'cancel', generated = 0;
  let entered = Promise.withResolvers<void>(), disconnected = Promise.withResolvers<void>();
  const requests: Record<string, any>[] = [];
  const attempts = new Map<string, number>();
  const stalledClosed = new Set<string>();
  const server = createServer(async (request, response) => {
    let body = ''; for await (const chunk of request) body += chunk;
    if (request.url === '/tokenize') {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ count: 1000, max_model_len: 65536 })); return;
    }
    assert.equal(request.url, '/v1/chat/completions');
    const payload = JSON.parse(body); requests.push(payload); generated++;
    const input = payload.messages.findLast((message: any) => message.role === 'user'
      && Array.isArray(message.content) && message.content.length === 1 && message.content[0]?.type === 'text'
      && /^stream recovery: (cancel|silent|partial|good)$/.test(message.content[0].text))?.content[0].text;
    assert.ok(input, 'bind the HTTP attempt to the submitted user input');
    const current = input.slice('stream recovery: '.length) as Mode;
    const attempt = (attempts.get(current) ?? 0) + 1; attempts.set(current, attempt);
    const stalled = (current === 'silent' || current === 'partial') && attempt === 1;
    const good = current === 'good' || !stalled && current !== 'cancel';
    const close = disconnected;
    response.once('close', () => {if (stalled) stalledClosed.add(current); close.resolve();});
    response.writeHead(200, { 'content-type': 'text/event-stream' }); response.flushHeaders();
    const data = (delta: object, finish_reason: string | null = null) => response.write(`data: ${JSON.stringify({
      id: 'controlled-stream', model: 'm', choices: [{ index: 0, delta, finish_reason }],
    })}\n\n`);
    if (good || current !== 'silent') data({ content: good ? 'recovered' : `partial-before-${current}` });
    if (good) {
      data({}, 'stop');
      response.end(`data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 1000, completion_tokens: 1, total_tokens: 1001 } })}\n\ndata: [DONE]\n\n`);
    }
    entered.resolve();
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address(); assert.ok(address && typeof address === 'object');
  t.after(async () => { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); });
  const root = fileURLToPath(new URL('../.artifacts/stream-recovery-tests/', import.meta.url));
  await mkdir(root, { recursive: true }); const dataRoot = await mkdtemp(join(root, 'profile-'));
  const host = await startAssistantHost({ ...companyHostOptions(dataRoot, parseCompanyModelConfig({
    baseURL: `http://127.0.0.1:${address.port}/v1`, model: 'm', authentication: 'none', contextWindow: 65536,
  })), contextualTitles: false });
  const carrier = inProcessCarrier(host), client = await createTestClient(carrier.transport, publishedClientModules());
  t.after(async () => { await client.dispose(); await carrier.dispose(); await host.fiber.dispose(); await rm(dataRoot, { recursive: true, force: true }); });
  await waitFor(client.connection.generation, value => value !== undefined);
  const id = await client.sessions.create(), reference = client.sessions.retain(id, { source: 'assistantView' }), binding = await reference.ready;
  t.after(() => reference.release());
  const events = () => binding.eventSource.getSnapshot().entries.map(row => row.event);
  const end = (turn: number) => events().findLast(event => event.type === 'turn/end' && event.data.turn === turn);
  const send = async (nextMode: Mode) => {
    mode = nextMode; entered = Promise.withResolvers<void>(); disconnected = Promise.withResolvers<void>();
    const text = `stream recovery: ${mode}`, submission = binding.session.beginSubmission({ mode: 'queue', text, attachments: [] });
    assert.equal((await binding.session.prompt([{ type: 'text', text }], 'queue', undefined, submission.requestId)).ok, true);
    await Promise.race([entered.promise, delay(5000).then(() => { throw Error('SSE endpoint was not reached'); })]);
  };
  const settled = async (turn: number, kind: string, timeoutMs = 5000) => {
    // Longer than the production 60s idle watchdog; no runtime setting override.
    const deadline = performance.now() + timeoutMs;
    while (!end(turn) && performance.now() < deadline) await delay(20);
    await writeFile(join(root, 'latest-events.json'), JSON.stringify(events(), null, 2));
    const event = end(turn); assert.equal(event?.type === 'turn/end' ? event.data.reason.kind : undefined, kind);
    await waitFor(binding.session, state => !state.running);
    await writeFile(join(root, 'latest-events.json'), JSON.stringify(events(), null, 2));
    t.diagnostic(`turn=${turn} terminal=${kind} generated=${generated}`);
    return event;
  };
  const closed = async () => Promise.race([disconnected.promise, delay(3000).then(() => { throw Error('SSE HTTP response did not close'); })]);
  const answer = (turn: number) => projectTranscript(events()).rows.find(row => row.kind === 'turn' && row.turn === turn);
  const text = (turn: number) => {
    const row = answer(turn); return row?.kind === 'turn' ? row.answers.map(answer => answer.text).join('') : '';
  };
  await send('cancel');
  await waitFor(binding.eventSource, () => text(1).includes('partial-before-cancel'), 'first streamed text before user stop');
  assert.equal((await binding.session.cancel()).ok, true);
  await settled(1, 'aborted'); await closed();
  assert.equal(text(1), 'partial-before-cancel');
  await send('good'); await settled(2, 'completed');
  for (const [current, turn] of [['silent', 3], ['partial', 5]] as const) {
    await send(current); const started = performance.now();
    await settled(turn, 'completed', 75_000);
    assert.ok(stalledClosed.has(current), 'the timed-out HTTP stream closed before recovery');
    const retries = events().filter(event => event.type === 'llm/retry' && event.data.turn === turn);
    assert.equal(retries.length, 1, 'one visible official retry for this logical request');
    const retry = retries[0]!; assert.ok(retry.type === 'llm/retry');
    assert.equal(retry.data.failure.code, 'TIMEOUT');
    assert.equal(retry.data.step, 1);
    assert.equal(events().filter(event => event.type === 'llm/retry-started' && event.data.retryId === retry.data.retryId).length, 1);
    assert.equal(attempts.get(current), 2);
    assert.equal(text(turn), 'recovered', 'failed partial output must not contaminate the successful answer');
    assert.ok(performance.now() - started >= 55_000, 'the production idle timeout must not silently shrink');
    if (current === 'partial') {
      const attempt = events().find(event => event.type === 'assistant/attempt' && event.data.turn === turn);
      assert.ok(attempt && JSON.stringify(attempt).includes('partial-before-partial'), 'the failed partial remains in its durable attempt');
    }
    await send('good'); await settled(turn + 1, 'completed');
    assert.equal(text(turn + 1), 'recovered');
  }
  assert.equal(generated, 8, 'six submissions plus the two recorded official retries');
  assert.equal(requests.length, 8);
  assert.equal(events().filter(event => event.type === 'llm/retry').length, 2);
  assert.equal(events().some(event => event.type === 'llm/retry' && event.data.turn === 1), false, 'user Stop is never retried');
  assert.equal(events().filter(event => event.type === 'turn/end').length, 6);
  assert.ok(events().filter(event => event.type === 'turn/end').every(event => event.data.turn >= 1 && event.data.turn <= 6));
});
