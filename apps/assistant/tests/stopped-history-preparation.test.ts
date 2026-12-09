import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {randomBytes} from 'node:crypto';
import {mkdtemp, rm, readFile, readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {basename, dirname, join, resolve} from 'node:path';
import {crc32, deflateSync} from 'node:zlib';
import {ToolCallId, type GenerateOptions, type LlmModelInfo, type LlmResolvedModelInfo, type StreamChunk, type UserMessage} from '@deepseek-ai/dsh-llm';
import type {SessionBinding} from '@deepseek-ai/dsh-api-session-controller/client';
import type {SessionEvent} from '@deepseek-ai/dsh-session/types';
import {sessionFormatCatalog} from '@deepseek-ai/dsh-session-format-catalog';
import {stoppedHistoryPublication, publicationMatchesKnownOrigins} from '../src/stopped-history.ts';
import {verifiedStoppedHistoryInputs} from '../src/host/stopped-history.ts';
import {startAssistantHost} from '../src/host/host.ts';
import {stopForInterruption} from '../src/host/interruption.ts';
import {listenAssistantApp} from '../src/server/app.ts';
import {createAssistantHttpTransport} from '../src/client/http-transport.ts';
import {projectTranscript} from '../src/client/transcript.ts';
import {regenerationInputs} from '../src/regeneration.ts';
import {createTestClient} from './support/client.ts';
import {FixtureModel, inProcessCarrier, publishedClientModules, waitFor} from './support/runtime.ts';

type Content = Parameters<SessionBinding['session']['prompt']>[0];
type EchoAttachments = Parameters<SessionBinding['session']['beginSubmission']>[0]['attachments'];
const FIRST = '先给我一份说明。';
const GUIDE = '请记住这次尚未完成的请求。';
const NEXT = '刚才我让你做什么？';
const FILE_TEXT = '原始附件中的专用短句：青竹与白鹭。';

function text(message: {content: readonly {type: string; text?: string}[]}) {
  return message.content.flatMap(block => block.type === 'text' ? [block.text ?? ''] : []).join('');
}
function png() {
  const chunk = (type: string, data: Uint8Array) => {
    const value = Buffer.concat([Buffer.from(type), data]), head = Buffer.alloc(4), tail = Buffer.alloc(4);
    head.writeUInt32BE(data.length); tail.writeUInt32BE(crc32(value)); return Buffer.concat([head, value, tail]);
  };
  const header = Buffer.alloc(13); header.writeUInt32BE(1); header.writeUInt32BE(1, 4); header[8] = 8; header[9] = 6;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.from([0,255,0,0,255]))), chunk('IEND', Buffer.alloc(0))]);
}
async function* bytes(value: Uint8Array) {yield value;}
async function held(release: Promise<void>, signal: AbortSignal) {
  const stopped = Promise.withResolvers<never>(), abort = () => stopped.reject(signal.reason);
  signal.addEventListener('abort', abort, {once: true});
  return (async () => {signal.throwIfAborted(); await Promise.race([release, stopped.promise]);})().finally(() => {signal.removeEventListener('abort', abort);});
}

/** Controlled adapter: assertions inspect actual GenerateOptions, not this fixture's answer semantics. */
class PreparationModel extends FixtureModel {
  readonly first = Promise.withResolvers<void>();
  readonly releaseFirst = Promise.withResolvers<void>();
  constructor(readonly readFile = false) {super();}
  override async resolveModel(provider: string, id: string): Promise<LlmResolvedModelInfo> {
    return {provider, id, name: 'CONTROLLED STOPPED PREPARATION', inputModalities: ['text', 'image'], context: {contextWindow: 262144}};
  }
  override async listModels(provider: string): Promise<readonly LlmModelInfo[]> {return [await this.resolveModel(provider, 'fixture')];}
  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.calls.push(options);
    const current = options.messages.findLast(message => message.source?.kind === 'user');
    if (current && text(current) === FIRST) {
      assert.ok(options.signal);
      yield {type: 'block-start', index: 0, blockType: 'text'};
      yield {type: 'text-delta', index: 0, text: 'PARTIAL-OLD-ANSWER'};
      this.first.resolve(); await held(this.releaseFirst.promise, options.signal);
    }
    const readResult = options.messages.some(message => message.role === 'tool' && message.toolCallId === 'stopped-file-read');
    if (this.readFile && current && text(current) === NEXT && !readResult
      && options.tools?.some(tool => tool.name === 'read_document')) {
      yield {type: 'block-start', index: 0, blockType: 'tool-call'};
      yield {type: 'block-end', index: 0, block: {type: 'tool-call', id: ToolCallId('stopped-file-read'), name: 'read_document',
        arguments: JSON.stringify({file: 'original.txt', operation: 'read'})}};
      yield {type: 'finish', reason: {kind: 'tool-calls'}}; return;
    }
    yield {type: 'block-start', index: 0, blockType: 'text'};
    yield {type: 'block-end', index: 0, block: {type: 'text', text: 'CONTROLLED FOLLOW-UP COMPLETE'}};
    yield {type: 'finish', reason: {kind: 'stop'}};
  }
}

async function setup(t: TestContext, readFile = false) {
  const root = await mkdtemp(join(tmpdir(), 'aegis-stopped-preparation-')), model = new PreparationModel(readFile);
  const preparation = Promise.withResolvers<void>(), releasePreparation = Promise.withResolvers<void>();
  const claims: {id: string; requestId: string; turn: number}[] = [];
  let guideRID: string | undefined, preparationAborted = false;
  const host = await startAssistantHost({dataRoot: root, skills: false, contextualTitles: false,
    model: {provider: 'stopped-preparation-fixture', model: 'fixture'}, prepare(ctx) {
      ctx.inject(['llm'], child => {child.llm.registerAdapter(['stopped-preparation-fixture'], model);});
      ctx.on('agent/created', ({agent}) => {
        agent.ctx.on('agent/inbox/claimed', ({message, turn}) => {
          if (message.source.kind === 'user' && 'rpcId' in message.source) claims.push({id: message.id, requestId: message.source.rpcId, turn});
        });
        agent.ctx.on('agent/pre-step', async (step, next) => {
          if (guideRID && step.messages.some(message => message.source.kind === 'user' && 'rpcId' in message.source && message.source.rpcId === guideRID)) {
            const abort = () => {preparationAborted = true;};
            step.signal.addEventListener('abort', abort, {once: true}); preparation.resolve();
            try {await held(releasePreparation.promise, step.signal);}
            finally {step.signal.removeEventListener('abort', abort);}
          }
          return next();
        });
        return undefined;
      });
    }});
  const token = randomBytes(32).toString('hex'), app = await listenAssistantApp(host, token);
  const http = await createAssistantHttpTransport({token, baseURL: app.origin, fetch(input, init) {
    const request = new Request(input, init), headers = new Headers(request.headers); headers.set('origin', app.origin);
    return fetch(request, {headers});
  }});
  const client = await createTestClient(http.transport, publishedClientModules());
  await waitFor(client.connection.generation, value => value !== undefined);
  const references: ReturnType<typeof client.sessions.retain>[] = [];
  async function retain(id: Awaited<ReturnType<typeof client.sessions.create>>) {
    const reference = client.sessions.retain(id, {source: 'assistantView'}); references.push(reference); return reference.ready;
  }
  const sid = await client.sessions.create(), binding = await retain(sid);
  t.after(async () => {
    releasePreparation.resolve(); model.releaseFirst.resolve(); for (const reference of references) reference.release();
    try {await client.dispose();} finally {try {await http.dispose();} finally {try {await app.dispose();} finally {
      try {await host.fiber.dispose();} finally {
        assert.equal(dirname(resolve(root)), resolve(tmpdir())); assert.match(basename(root), /^aegis-stopped-preparation-/);
        await rm(root, {recursive: true, force: true});
      }
    }}}
  });
  const raw = async () => Array.from((await host.sessionQuery.readSession(sid)).events);
  async function start() {
    const submission = binding.session.beginSubmission({mode: 'queue', text: FIRST, attachments: []});
    assert.equal((await binding.session.prompt([{type: 'text', text: FIRST}], 'queue', undefined, submission.requestId)).ok, true);
    await model.first.promise;
  }
  async function stopClaimed(content: Content = [{type: 'text', text: GUIDE}], attachments: EchoAttachments = []) {
    await start();
    const submission = binding.session.beginSubmission({mode: 'steer', text: GUIDE, attachments}); guideRID = submission.requestId;
    assert.equal((await binding.session.prompt(content, 'steer', undefined, submission.requestId)).ok, true);
    await preparation.promise;
    const before = await raw(), inputs = regenerationInputs(before);
    const original = [...inputs.messages.values()].find(message => message.source.kind === 'user' && 'rpcId' in message.source && message.source.rpcId === guideRID);
    assert.ok(original); assert.equal(inputs.claimed.get(original.id), 1);
    assert.equal(claims.filter(row => row.id === original.id && row.requestId === guideRID).length, 1);
    assert.equal(inputs.pending.some(message => message.id === original.id), false);
    assert.equal(before.some(event => event.type === 'user/message' && event.data.id === original.id), false);
    assert.equal(model.calls.length, 1, 'the claimed guide has not reached a model request');
    assert.equal((await binding.session.cancel()).ok, true);
    await waitFor(binding.eventSource, state => state.entries.some(row => row.event.type === 'turn/end'
      && row.event.data.turn === 1 && row.event.data.reason.kind === 'aborted' && row.event.data.reason.reason.kind === 'user'));
    await waitFor(binding.session, state => !state.running);
    assert.equal(preparationAborted, true);
    const stopped = await raw();
    assert.equal(stopped.filter(event => event.type === 'agent/inbox/spliced'
      && event.data.inserted.some(message => message.id === original.id)).length, 1);
    assert.equal(stopped.some(event => event.type === 'user/message' && event.data.id === original.id), false);
    assert.equal(projectTranscript(stopped).rows.filter(row => row.kind === 'user' && row.key === `user:${original.id}`).length, 1,
      'the accepted/claimed original user row is retained before the next request');
    return {original, requestId: submission.requestId, content};
  }
  async function follow() {
    const submission = binding.session.beginSubmission({mode: 'queue', text: NEXT, attachments: []});
    assert.equal((await binding.session.prompt([{type: 'text', text: NEXT}], 'queue', undefined, submission.requestId)).ok, true);
    await waitFor(binding.eventSource, state => state.entries.some(row => row.event.type === 'turn/end' && row.event.data.turn === 2));
    await waitFor(binding.session, state => !state.running);
    const calls = model.calls.filter(options => options.messages.some(message => message.source?.kind === 'user' && 'rpcId' in message.source && message.source.rpcId === submission.requestId));
    assert.ok(calls.length); return {requestId: submission.requestId, calls};
  }
  return {host, client, model, binding, sid, http, raw, retain, start, stopClaimed, follow, claims};
}

function historyIn(options: GenerateOptions, original: UserMessage) {
  const all = options.messages.filter(message => message.id === original.id);
  assert.equal(all.length, 1, 'actual model input includes the stopped original identity once');
  const history = all[0]!;
  assert.equal(history.source?.kind, 'aegis-stopped-history', 'stopped history is not fabricated ordinary user consumption');
  assert.ok(history.content.some(block => block.type === 'text' && block.text === GUIDE), 'the exact original expression remains material');
  assert.match(text(history), /不是尚待执行的任务/);
  return history;
}

test('a preparation-stopped claimed guide becomes original-source history in the actual next request, without replay', {timeout: 30_000}, async t => {
  const h = await setup(t), stopped = await h.stopClaimed(), next = await h.follow();
  historyIn(next.calls[0]!, stopped.original);
  assert.equal(next.calls[0]!.messages.filter(message => message.source?.kind === 'user' && 'rpcId' in message.source && message.source.rpcId === next.requestId).length, 1);
  const events = await h.raw();
  assert.equal(events.filter(event => event.type === 'user/message' && event.data.id === stopped.original.id && event.data.source.kind === 'user').length, 0);
  assert.equal(events.filter(event => event.type === 'tool/call').length, 0, 'a historical request does not execute old effects');
  const published = events.find(event => event.type === 'user/message' && event.data.id === stopped.original.id);
  assert.ok(published); const publication = stoppedHistoryPublication(published); assert.ok(publication);
  assert.equal(verifiedStoppedHistoryInputs(events).filter(message => message.id === stopped.original.id).length, 1);
  assert.equal(publicationMatchesKnownOrigins(publication, []), true, 'a paginated publication is a hint, not complete authorization');
  assert.equal(verifiedStoppedHistoryInputs([published], new Set([published.seq])).length, 0, 'missing raw proof cannot authorize bytes');
  assert.equal(verifiedStoppedHistoryInputs(events, new Set()).length, 0, 'retired human surface grants no historical attachment access');
  const rejects = (replacement: SessionEvent) => assert.equal(verifiedStoppedHistoryInputs(events.map(event =>
    event.seq === replacement.seq ? replacement : event)).some(message => message.id === stopped.original.id), false);
  rejects({...publication.event, data: {...publication.event.data, source: {...publication.source,
    originalInput: {kind: 'rpc' as const, id: 'a-different-request'}}}});
  rejects({...publication.event, data: {...publication.event.data, content: [{type: 'text' as const, text: 'forged original material'}]}});
  const claim = events.find(event => event.seq === publication.source.claimSeq); assert.ok(claim?.type === 'agent/inbox/spliced');
  rejects({...claim, data: {...claim.data, outcome: 'canceled'}});
  const end = events.find(event => event.seq === publication.source.endSeq); assert.ok(end?.type === 'turn/end');
  rejects({...end, data: {...end.data, turn: end.data.turn + 1}});

  const calls = h.model.calls.length;
  assert.equal((await h.binding.session.prompt(stopped.content, 'steer', undefined, stopped.requestId)).ok, true);
  assert.equal(h.model.calls.length, calls, 'retrying the accepted original RID cannot run or publish it again');
  assert.equal((await h.raw()).filter(event => event.type === 'user/message' && event.data.id === stopped.original.id).length, 1);
});

test('a stopped claimed file is offered on the first follow-up step and read through real tool/download authorization', {timeout: 30_000}, async t => {
  const h = await setup(t, true), uploaded = await h.host.fileUploads.uploadStream({sessionId: h.sid, name: 'original.txt', data: bytes(Buffer.from(FILE_TEXT))});
  const stopped = await h.stopClaimed([{type: 'text', text: GUIDE}, {type: 'file', receiptId: uploaded.receiptId}],
    [{type: 'file', value: uploaded.file}]);
  assert.deepEqual(stopped.original.content.find(block => block.type === 'file')?.attachment, uploaded.file);
  const next = await h.follow();
  assert.ok(next.calls[0]!.tools?.some(tool => tool.name === 'read_document'), 'the first next-question catalog can read the stopped original file');
  historyIn(next.calls[0]!, stopped.original);
  const results = (await h.raw()).filter(event => event.type === 'tool/result');
  assert.equal(results.length, 1); assert.equal(results[0]!.data.message.isError, false);
  assert.ok(text(results[0]!.data.message).includes(FILE_TEXT), 'the actual authorized reader returned the file bytes');
  const downloaded = await h.http.sessionFile(h.sid, uploaded.file, new AbortController().signal);
  assert.equal(await downloaded.text(), FILE_TEXT);
  const foreign = await h.client.sessions.create(); await h.retain(foreign);
  await assert.rejects(h.http.sessionFile(foreign, uploaded.file, new AbortController().signal));
});

test('a stopped claimed image retains its canonical reference and actual same-session byte access, never foreign access', {timeout: 30_000}, async t => {
  const h = await setup(t), uploaded = await h.host.fileUploads.uploadImageStream({sessionId: h.sid, name: 'original.png', mediaType: 'image/png', data: bytes(png())});
  const stopped = await h.stopClaimed([{type: 'text', text: GUIDE}, {type: 'file', receiptId: uploaded.receiptId}],
    [{type: 'image', value: {previewUrl: 'blob:test-only-original-image', width: 1, height: 1}}]);
  assert.deepEqual(stopped.original.content.find(block => block.type === 'image')?.attachment, uploaded.image);
  assert.equal((await h.binding.session.readAttachment(uploaded.image)).ok, false, 'claim alone is not authorization to expose bytes');
  const next = await h.follow(), history = historyIn(next.calls[0]!, stopped.original);
  assert.deepEqual(history.content.find(block => block.type === 'image')?.attachment, uploaded.image);
  const read = await h.binding.session.readAttachment(uploaded.image); assert.equal(read.ok, true);
  if (read.ok) assert.deepEqual(Buffer.from(read.value.data), Buffer.from((await h.host.attachments.readImage(uploaded.image)).data));
  const foreign = await h.client.sessions.create(), foreignBinding = await h.retain(foreign);
  assert.equal((await foreignBinding.session.readAttachment(uploaded.image)).ok, false);
});

test('unclaimed pending and explicitly canceled input cannot acquire stopped-history file/image authority', {timeout: 30_000}, async t => {
  const h = await setup(t); await h.start();
  const file = await h.host.fileUploads.uploadStream({sessionId: h.sid, name: 'original.txt', data: bytes(Buffer.from(FILE_TEXT))});
  const image = await h.host.fileUploads.uploadImageStream({sessionId: h.sid, mediaType: 'image/png', name: 'original.png', data: bytes(png())});
  const submission = h.binding.session.beginSubmission({mode: 'queue', text: GUIDE, attachments: [{type: 'file', value: file.file},
    {type: 'image', value: {previewUrl: 'blob:test-only-pending-image', width: 1, height: 1}}]});
  assert.equal((await h.binding.session.prompt([{type: 'text', text: GUIDE}, {type: 'file', receiptId: file.receiptId},
    {type: 'file', receiptId: image.receiptId}], 'queue', undefined, submission.requestId)).ok, true);
  const pending = regenerationInputs(await h.raw()).pending.find(message => message.source.kind === 'user' && 'rpcId' in message.source && message.source.rpcId === submission.requestId);
  assert.ok(pending); assert.equal(h.claims.some(row => row.id === pending.id), false);
  assert.equal((await h.binding.session.readAttachment(image.image)).ok, false);
  await assert.rejects(h.http.sessionFile(h.sid, file.file, new AbortController().signal));
  const resolved = await h.host.sessionController.resolveAgent(h.sid); assert.ok('agent' in resolved);
  assert.equal(resolved.agent.inbox.remove(pending.id), true);
  assert.equal(regenerationInputs(await h.raw()).canceled.has(pending.id), true);
  assert.equal((await h.binding.session.cancel()).ok, true);
  await waitFor(h.binding.eventSource, state => state.entries.some(row => row.event.type === 'turn/end' && row.event.data.turn === 1));
  await waitFor(h.binding.session, state => !state.running);
  const next = await h.follow();
  assert.equal(next.calls[0]!.messages.some(message => message.id === pending.id), false);
  assert.equal(next.calls[0]!.tools?.some(tool => tool.name === 'read_document'), false);
  assert.equal((await h.raw()).some(event => event.type === 'user/message' && event.data.id === pending.id), false);
  assert.equal((await h.binding.session.readAttachment(image.image)).ok, false);
  await assert.rejects(h.http.sessionFile(h.sid, file.file, new AbortController().signal));
  assert.equal((await h.raw()).filter(event => event.type === 'tool/call').length, 0);
});

/** This adapter never calls tools: only the next ordinary question may reach it. */
class ColdPreparationModel extends FixtureModel {
  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.calls.push(options);
    yield {type: 'block-start', index: 0, blockType: 'text'};
    yield {type: 'block-end', index: 0, block: {type: 'text', text: 'CONTROLLED COLD PREPARATION COMPLETE'}};
    yield {type: 'finish', reason: {kind: 'stop'}};
  }
}
async function openColdPreparation(root: string, holdFirst: boolean) {
  const model = new ColdPreparationModel(), preparing = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const host = await startAssistantHost({dataRoot: root, skills: false, contextualTitles: false,
    model: {provider: 'cold-preparation-fixture', model: 'fixture'}, prepare(ctx) {
      ctx.inject(['llm'], child => {child.llm.registerAdapter(['cold-preparation-fixture'], model);});
      if (holdFirst) ctx.on('agent/created', ({agent}) => {
        agent.ctx.on('agent/pre-step', async (step, next) => {
          if (step.turn === 1 && step.step === 1) {preparing.resolve(); await held(release.promise, step.signal);}
          return next();
        }, {prepend: true});
        return undefined;
      });
    }});
  const carrier = inProcessCarrier(host), client = await createTestClient(carrier.transport, publishedClientModules());
  await waitFor(client.connection.generation, value => value !== undefined);
  let reference: ReturnType<typeof client.sessions.retain> | undefined, closed = false;
  return {host, client, model, preparing, release,
    async retain(id: Awaited<ReturnType<typeof client.sessions.create>>) {
      await client.sessions.refresh(); reference = client.sessions.retain(id, {source: 'assistantView'}); return reference.ready;
    },
    async close() {
      if (closed) return; closed = true; release.resolve(); reference?.release();
      try {await client.dispose();} finally {try {await carrier.dispose();} finally {
        try {await host.sessionPersistence.flush();} finally {await host.fiber.dispose();}
      }}
    },
  };
}
/** Validate the real writer's physical rows, including its normalized header.
 * Session.header alone omits writer-owned defaults; never synthesize those here.
 */
async function strictColdPreparationLog(root: string): Promise<void> {
  const files: string[] = [];
  async function walk(directory: string): Promise<void> {
    for (const entry of await readdir(directory, {withFileTypes: true})) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) await walk(path);
      else if (entry.name === 'session.v4.jsonl') files.push(path);
    }
  }
  await walk(root); assert.equal(files.length, 1, 'validate the real single persisted Session');
  const rows: unknown[] = (await readFile(files[0]!, 'utf8')).trim().split(/\r?\n/).map(line => JSON.parse(line));
  const reader = sessionFormatCatalog.createRestore(rows[0], {recovery: 'strict', validation: 'current'});
  for (const row of rows.slice(1)) reader.decodeRow(row);
  reader.finish();
}
async function preparationError(operation: () => Promise<unknown>): Promise<Error | undefined> {
  try {await operation(); return undefined;} catch (error) {return error instanceof Error ? error : new Error(String(error));}
}
for (const mode of ['exact-interjection-hook', 'user-stop'] as const)
test(`first claimed input stopped before its system head remains strictly restorable after ${mode}`, {timeout: 30_000}, async t => {
  const root = await mkdtemp(join(tmpdir(), 'aegis-cold-preparation-')); let h = await openColdPreparation(root, true);
  t.after(async () => {await h.close(); assert.equal(dirname(resolve(root)), resolve(tmpdir()));
    assert.match(basename(root), /^aegis-cold-preparation-/); await rm(root, {recursive: true, force: true});});
  const sid = await h.client.sessions.create(), binding = await h.retain(sid);
  const rid = binding.session.beginSubmission({mode: 'queue', text: GUIDE, attachments: []}).requestId;
  assert.equal((await binding.session.prompt([{type: 'text', text: GUIDE}], 'queue', undefined, rid)).ok, true);
  await h.preparing.promise;
  const session = h.host.sessions.get(sid); assert.ok(session);
  const before = session.snapshotEvents(), start = before.find(event => event.type === 'turn/start'); assert.ok(start?.type === 'turn/start');
  assert.equal(before.some(event => ['system/message', 'user/message', 'step/start'].includes(event.type)), false,
    'the first claim is genuinely held before any protected surface head or ordinary user publication');
  assert.ok(before.some(event => event.type === 'agent/inbox/spliced' && event.data.removedCount === 1));
  assert.equal(h.model.calls.length, 0);
  if (mode === 'user-stop') assert.equal((await binding.session.cancel()).ok, true);
  else {
    const resolved = await h.host.sessionController.resolveAgent(sid); assert.ok('agent' in resolved);
    await stopForInterruption(resolved.agent, {turn: start.data.turn, startSeq: Number(start.seq)}, AbortSignal.timeout(5000));
  }
  await waitFor(binding.eventSource, state => state.entries.some(row => row.event.type === 'turn/end' && row.event.data.turn === 1));
  await waitFor(binding.session, state => !state.running);
  assert.equal(h.model.calls.length, 0, 'the stopped original never entered the adapter');
  await h.host.sessionPersistence.flush(); await strictColdPreparationLog(root);
  const nextRID = binding.session.beginSubmission({mode: 'queue', text: NEXT, attachments: []}).requestId;
  assert.equal((await binding.session.prompt([{type: 'text', text: NEXT}], 'queue', undefined, nextRID)).ok, true);
  await waitFor(binding.eventSource, state => state.entries.some(row => row.event.type === 'turn/end' && row.event.data.turn === 2));
  await waitFor(binding.session, state => !state.running);
  assert.equal(h.model.calls.length, 1, 'only the new ordinary question is sampled');
  const original = before.flatMap(event => event.type === 'agent/inbox/spliced' ? event.data.inserted : []).find(message =>
    message.source.kind === 'user' && 'rpcId' in message.source && message.source.rpcId === rid); assert.ok(original);
  historyIn(h.model.calls[0]!, original);
  const events = session.snapshotEvents();
  assert.equal(events.filter(event => event.type === 'tool/call').length, 0, 'recovering history never replays old effects');
  assert.equal(verifiedStoppedHistoryInputs(events).filter(message => message.id === original.id).length, 1);
  await h.host.sessionPersistence.flush();
  const strictFailure = await preparationError(() => strictColdPreparationLog(root));
  await h.close(); h = await openColdPreparation(root, false);
  // Always exercise real cold loading even if the independent strict read failed.
  let coldBinding: SessionBinding | undefined;
  const coldFailure = await preparationError(async () => {coldBinding = await h.retain(sid);
    const cold = await h.host.sessionQuery.readSession(sid);
    assert.equal(Array.from(cold.events).filter(event => stoppedHistoryPublication(event)?.source.originalId === original.id).length, 1);
    assert.equal(h.model.calls.length, 0, 'cold loading cannot start a model or old task');
  });
  if (strictFailure || coldFailure) t.diagnostic(JSON.stringify({mode, strict: strictFailure?.message, cold: coldFailure?.message,
    order: events.filter(event => ['user/message', 'system/message', 'step/start'].includes(event.type)).map(event => ({seq: event.seq, type: event.type}))}));
  assert.equal(strictFailure, undefined, 'the actual persisted rows must pass strict/current validation');
  assert.equal(coldFailure, undefined, 'the actual closed Profile must reopen through the official Host/Client');
  const publication = events.map(stoppedHistoryPublication).find(value => value?.source.originalId === original.id);
  assert.ok(publication?.source.claimSeq !== undefined);
  assert.equal(publication.event.surfaceOp, 'append');
  assert.equal(Object.hasOwn(publication.event, 'sourceEventSeqs'), false,
    'official decision messages really use the citation-free event envelope; the Source still proves the raw origins');
  const head = events.find(event => event.type === 'system/message');
  const currentInput = events.find(event => event.type === 'user/message' && event.data.source.kind === 'user'
    && event.data.content.some(block => block.type === 'text' && block.text === NEXT));
  assert.ok(head && currentInput);
  assert.ok(head.seq < publication.event.seq && publication.event.seq < currentInput.seq,
    'the official protected head precedes recovered history, which precedes the current ordinary request');
  assert.ok(coldBinding);
  const afterColdText = '冷重开之后继续普通聊天。';
  const afterCold = coldBinding.session.beginSubmission({mode: 'queue', text: afterColdText, attachments: []});
  assert.equal((await coldBinding.session.prompt([{type: 'text', text: afterColdText}], 'queue', undefined, afterCold.requestId)).ok, true);
  await waitFor(coldBinding.eventSource, state => state.entries.some(row => row.event.type === 'turn/end' && row.event.data.turn === 3));
  await waitFor(coldBinding.session, state => !state.running);
  assert.equal(h.model.calls.length, 1, 'cold re-open and a new question cannot sample the stopped original');
  historyIn(h.model.calls[0]!, original);
  const afterColdEvents = Array.from((await h.host.sessionQuery.readSession(sid)).events);
  assert.equal(afterColdEvents.filter(event => stoppedHistoryPublication(event)?.source.originalId === original.id).length, 1,
    'a real request after cold re-open must not publish the stopped history again');
  assert.equal(afterColdEvents.filter(event => event.type === 'tool/call').length, 0);
  await h.host.sessionPersistence.flush(); await strictColdPreparationLog(root);
});
