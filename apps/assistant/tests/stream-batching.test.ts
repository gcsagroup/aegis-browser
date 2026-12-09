import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdir, mkdtemp, rm} from 'node:fs/promises';
import {resolve, join, sep} from 'node:path';
import {setImmediate as tick, setTimeout as delay} from 'node:timers/promises';
import {LlmAdapter, type GenerateOptions, type LlmModelInfo, type StreamChunk} from '@deepseek-ai/dsh-llm';
import {startAssistantHost} from '../src/host/host.ts';
import {createAssistantHttpBridge} from '../src/server/transport.ts';
import {createAssistantHttpTransport} from '../src/client/http-transport.ts';
import {projectTranscript} from '../src/client/transcript.ts';
import {createTestClient, type TestAssistantClient} from './support/client.ts';
import {publishedClientModules, waitFor} from './support/runtime.ts';

const token = 'controlled-batching-test-token'.padEnd(40, 'x');
const epoch = () => performance.timeOrigin + performance.now();
const burstText = Array.from({length: 512}, (_, index) => 'abcdefghijklmnopqrstuvwxyz'[index % 26]).join('');
const stoppedPrefix = 'partial-before-stop';
const resumedAnswer = 'after-stop-ok';
const textOf = (blocks: readonly {type: string; text?: string}[]) => blocks.filter(block => block.type === 'text').map(block => block.text ?? '').join('');

async function until(predicate: () => boolean, label: string, timeout = 20_000): Promise<void> {
  const limit = performance.now() + timeout;
  while (performance.now() < limit) {if (predicate()) return; await delay(2);}
  throw new Error('Timed out waiting for ' + label);
}

interface FixtureCall {
  readonly question: string;
  produced: number;
  closed: boolean;
  aborted: boolean;
}
/** Controlled adapter, not an Ollama/cloud or renderer performance acceptance. */
class BurstModel extends LlmAdapter {
  readonly calls: FixtureCall[] = [];
  override async listModels(provider: string): Promise<readonly LlmModelInfo[]> {
    return [{provider, id: 'fixture', name: 'TEST ONLY fixed small deltas'}];
  }
  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    const signal = options.signal; assert.ok(signal, 'the real Host supplies an abortable call lifetime');
    const question = textOf(options.messages.findLast(message => message.source?.kind === 'user')?.content ?? []);
    const answer = question === 'cancel' ? stoppedPrefix : question === 'after-cancel' ? resumedAnswer : burstText;
    const call = {question, produced: 0, closed: false, aborted: false}; this.calls.push(call);
    try {
      yield {type: 'block-start', index: 0, blockType: 'text'};
      for (const character of answer) {
        signal.throwIfAborted();
        yield {type: 'text-delta', index: 0, text: character}; call.produced++;
        // Give the real Host listeners a turn without Windows 1ms timer quantization.
        await tick(undefined, {signal});
      }
      if (question === 'cancel') await delay(60_000, undefined, {signal});
      yield {type: 'block-end', index: 0, block: {type: 'text', text: answer}};
      yield {type: 'finish', reason: {kind: 'stop'}};
    } finally {call.closed = true; call.aborted = signal.aborted;}
  }
}

async function fixture() {
  const root = resolve('.artifacts/stream-batching-tests'); await mkdir(root, {recursive: true});
  const dataRoot = await mkdtemp(join(root, 'profile-')), model = new BurstModel();
  const host = await startAssistantHost({dataRoot, model: {provider: 'fixture-only', model: 'fixture'},
    contextualTitles: false, skills: false,
    prepare(ctx) {ctx.inject(['llm'], child => {child.llm.registerAdapter(['fixture-only'], model);});},
  });
  const bridge = createAssistantHttpBridge(host);
  let carrier: Awaited<ReturnType<typeof createAssistantHttpTransport>> | undefined;
  let client: TestAssistantClient | undefined;
  let reference: ReturnType<TestAssistantClient['sessions']['retain']> | undefined;
  let inFlight = 0, readRequests = 0, disposed = false;
  const dispose = async () => {
    if (disposed) return; disposed = true;
    reference?.release();
    try {await client?.dispose();} finally {
      try {await carrier?.dispose();} finally {
        try {await bridge.dispose();} finally {await host.fiber.dispose();}
      }
    }
    await until(() => inFlight === 0, 'all controlled fetches released', 3000);
    assert.equal(model.calls.filter(call => !call.closed).length, 0, 'no producer survives disposal');
    assert.ok(resolve(dataRoot).startsWith(root + sep));
    await rm(dataRoot, {recursive: true, force: true});
  };
  try {
    carrier = await createAssistantHttpTransport({token, baseURL: 'http://127.0.0.1', fetch: async (input, init) => {
      assert.equal(new URL(String(input)).origin, 'http://127.0.0.1');
      inFlight++;
      try {
        if (new URL(String(input)).pathname === '/bridge/stream/read') readRequests++;
        const response = await bridge.handle(new Request(input, init));
        // Existing injected-fetch seam; controlled response delay, not measured Native/socket RTT.
        await delay(8, undefined, {signal: init?.signal ?? undefined});
        return response;
      } finally {inFlight--;}
    }});
    client = await createTestClient(carrier.transport, publishedClientModules());
    await waitFor(client.connection.generation, value => value !== undefined);
    const sid = await client.sessions.create();
    reference = client.sessions.retain(sid, {source: 'assistantView'});
    const binding = await reference.ready;
    const events = () => binding.eventSource.getSnapshot().entries.map(entry => entry.event);
    const answer = (turn: number) => events().filter(event => event.type === 'assistant/message' && event.data.turn === turn)
      .map(event => event.type === 'assistant/message' ? textOf(event.data.message.content) : '').join('');
    const send = async (text: string) => {
      const submission = binding.session.beginSubmission({mode: 'queue', text, attachments: []});
      assert.equal((await binding.session.prompt([{type: 'text', text}], 'queue', undefined, submission.requestId)).ok, true);
    };
    return {host, model, binding, events, answer, send, sid, dispose, readRequests: () => readRequests};
  } catch (error) {await dispose(); throw error;}
}

test('a 512 small-delta answer reaches the official Client promptly after Host completion', {timeout: 45_000}, async t => {
  const h = await fixture(); t.after(h.dispose);
  let clientEndAt: number | undefined, fullTextAt: number | undefined;
  const observe = () => {
    if (h.answer(1) === burstText) fullTextAt ??= epoch();
    if (h.events().some(event => event.type === 'turn/end' && event.data.turn === 1)) clientEndAt ??= epoch();
  };
  const release = h.binding.eventSource.subscribe(observe); t.after(release);
  await h.send('burst');
  await until(() => {observe(); return clientEndAt !== undefined && fullTextAt !== undefined;}, 'complete ordered answer and formal Client end');
  const hostEvents = h.host.sessions.get(h.sid)!.snapshotEvents();
  const hostEnd = hostEvents.find(event => event.type === 'turn/end' && event.data.turn === 1);
  const clientEnd = h.events().find(event => event.type === 'turn/end' && event.data.turn === 1);
  assert.ok(hostEnd?.type === 'turn/end' && clientEnd?.type === 'turn/end');
  assert.equal(hostEnd.data.reason.kind, 'completed');
  assert.equal(clientEnd.data.reason.kind, 'completed');
  assert.equal(clientEnd.seq, hostEnd.seq);
  assert.equal(h.answer(1), burstText, 'every character remains in order');
  const formal = hostEvents.filter(event => event.type === 'assistant/message' && event.data.turn === 1)
    .map(event => event.type === 'assistant/message' ? textOf(event.data.message.content) : '').join('');
  assert.equal(formal, burstText, 'the controlled Host committed the complete original answer');
  const seqs = h.events().map(event => event.seq);
  assert.equal(new Set(seqs).size, seqs.length, 'no duplicated official event');
  assert.ok(seqs.every((seq, index) => index === 0 || seq > seqs[index - 1]), 'event order is monotonic');
  assert.equal(h.events().filter(event => event.type === 'llm/retry').length, 0);
  const endLag = clientEndAt! - hostEnd.time, bodyLag = fullTextAt! - hostEnd.time;
  t.diagnostic(JSON.stringify({controlled: true,addedPerFetchResponseDelayMs:8,deltaCount:512,readRequests:h.readRequests(),endLagMs:endLag,bodyLagMs:bodyLag}));
  // Ample margin for CI; the previous one-packet carrier measured several seconds of tail.
  assert.ok(Math.max(endLag, bodyLag) < 1500, 'local delivery must not serialize hundreds of response waits after the model already ended');
});

test('stop cancels the actual producer promptly and a later ordinary question still completes', {timeout: 30_000}, async t => {
  const h = await fixture(); t.after(h.dispose);
  await h.send('cancel');
  await until(() => {
    const row = projectTranscript(h.events(), {live: h.binding.session.getSnapshot().running}).rows
      .find(row => row.kind === 'turn' && row.turn === 1);
    return h.binding.session.getSnapshot().running && row?.kind === 'turn' && row.answers.map(answer => answer.text).join('').length >= 8;
  }, 'live partial before Stop');
  const began = epoch();
  assert.equal((await h.binding.session.cancel()).ok, true);
  await until(() => h.model.calls[0]?.closed === true, 'producer cancellation');
  const producerClosedAt = epoch();
  assert.equal(h.model.calls[0].aborted, true);
  const hostEnd = h.host.sessions.get(h.sid)!.snapshotEvents().find(event => event.type === 'turn/end' && event.data.turn === 1);
  assert.ok(hostEnd?.type === 'turn/end');
  assert.deepEqual(structuredClone(hostEnd.data.reason), {kind: 'aborted', reason: {kind: 'user'}});
  assert.ok(producerClosedAt - began < 1500, 'Stop must reach the producer without draining answer packets first');
  await until(() => h.events().some(event => event.type === 'turn/end' && event.data.turn === 1), 'Client stopped turn');
  const partial = h.answer(1); assert.ok(partial.length > 0);
  assert.equal(partial, stoppedPrefix.slice(0, partial.length), 'partial content is preserved in order');
  const hostPartial = h.host.sessions.get(h.sid)!.snapshotEvents()
    .filter(event => event.type === 'assistant/message' && event.data.turn === 1)
    .map(event => event.type === 'assistant/message' ? textOf(event.data.message.content) : '').join('');
  assert.equal(partial, hostPartial, 'Client receives the exact formally interrupted content');
  await h.send('after-cancel');
  await until(() => h.events().some(event => event.type === 'turn/end' && event.data.turn === 2), 'ordinary turn after Stop');
  assert.equal(h.answer(2), resumedAnswer);
  // session/follow's turn/end and the independent session/control projection settle separately.
  await waitFor(h.binding.session, state => !state.running, 'official control idle after turn 2', 5000);
  assert.equal(h.binding.session.getSnapshot().running, false);
  assert.deepEqual(h.model.calls.map(call => call.question), ['cancel', 'after-cancel']);
  assert.equal(h.events().filter(event => event.type === 'llm/retry').length, 0, 'a user Stop never retries');
});

function framedFetch(frame: (id: string) => unknown): typeof globalThis.fetch {
  let id = '', read = 0;
  return async (input, init) => {
    const path = new URL(String(input)).pathname;
    if (path === '/bridge/view/open') return Response.json({viewId: 'controlled-frame-view'});
    if (path === '/bridge/stream/open') id = (JSON.parse(String(init?.body)) as {id: string}).id;
    if (path === '/bridge/stream/read') return Response.json([read++ === 0 ? frame(id) : {id, type: 'end'}]);
    return Response.json({ok: true});
  };
}

test('the client unpacks ordered values while retaining the legacy single-value frame', async t => {
  let id = '', reads = 0;
  const carrier = await createAssistantHttpTransport({token, baseURL: 'http://127.0.0.1', fetch: async (input, init) => {
    const path = new URL(String(input)).pathname;
    if (path === '/bridge/view/open') return Response.json({viewId: 'ordered-frame-view'});
    if (path === '/bridge/stream/open') id = (JSON.parse(String(init?.body)) as {id: string}).id;
    if (path === '/bridge/stream/read') {
      const frame = reads++ === 0 ? {id, type: 'data', values: ['first', 'second', 'third']}
        : reads === 2 ? {id, type: 'data', value: 'legacy'} : {id, type: 'end'};
      return Response.json([frame]);
    }
    return Response.json({ok: true});
  }});
  t.after(() => carrier.dispose());
  const values: unknown[] = [];
  for await (const value of carrier.transport.openStream!('$events', {}, new AbortController().signal)) values.push(value);
  assert.deepEqual(values, ['first', 'second', 'third', 'legacy']);
});

test('cancellation is checked between values already received in one batch', async t => {
  const lifetime = new AbortController();
  const carrier = await createAssistantHttpTransport({token, baseURL: 'http://127.0.0.1',
    fetch: framedFetch(id => ({id, type: 'data', values: [1, 2, 3]}))});
  t.after(() => carrier.dispose());
  const iterator = carrier.transport.openStream!('$events', {}, lifetime.signal)[Symbol.asyncIterator]();
  assert.deepEqual(await iterator.next(), {value: 1, done: false});
  lifetime.abort(new Error('controlled stop between values'));
  await assert.rejects(iterator.next(), /controlled stop between values/);
});

for (const [label, fields] of [
  ['empty', {values: []}],
  ['over-limit', {values: Array.from({length: 65}, (_, index) => index)}],
  ['ambiguous single-and-batch', {value: 'legacy', values: ['batch']}],
] as const) test('invalid ' + label + ' data batches fail closed', async t => {
  const carrier = await createAssistantHttpTransport({token, baseURL: 'http://127.0.0.1',
    fetch: framedFetch(id => ({id, type: 'data', ...fields}))});
  t.after(() => carrier.dispose());
  const consume = async () => {for await (const _ of carrier.transport.openStream!('$events', {}, new AbortController().signal)) { /* demand full validation */ }};
  await assert.rejects(consume(), /Invalid assistant stream response/);
});
