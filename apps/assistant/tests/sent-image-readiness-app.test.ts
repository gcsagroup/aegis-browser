import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {randomBytes} from 'node:crypto';
import {crc32, deflateSync} from 'node:zlib';
import type {ImageAttachmentRef} from '@deepseek-ai/dsh-attachment';
import type {GenerateOptions, LlmModelInfo, StreamChunk} from '@deepseek-ai/dsh-llm';
import {MessageId} from '@deepseek-ai/dsh-llm';
import {SessionSeq, type SessionId} from '@deepseek-ai/dsh-session';
import {startAssistantHost} from '../src/host/host.ts';
import {listenAssistantApp} from '../src/server/app.ts';
import {validImageReference, sameImageReference} from '../src/images/references.ts';
import {FixtureModel} from './support/runtime.ts';
import {openAppTestPage} from './support/app-page.ts';
import {imageFacilities} from './support/image-facilities.ts';
import {projectTranscript} from '../src/client/transcript.ts';
import {createUserMessage} from '../src/client/user-message.ts';
import {stoppedHistoryPublication, publicationMatchesKnownOrigins, STOPPED_HISTORY_PREFIX, STOPPED_HISTORY_SUFFIX} from '../src/stopped-history.ts';

type Page = Awaited<ReturnType<typeof openAppTestPage>>;
const deferred = () => Promise.withResolvers<void>();
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
async function held(promise: Promise<void>, signal: AbortSignal) {
  signal.throwIfAborted();
  await new Promise<void>((accept, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, {once: true});
    promise.then(() => {signal.removeEventListener('abort', abort); accept();}, reject);
    if (signal.aborted) abort();
  });
}
function png() {
  const chunk = (name: string, data: Buffer) => {
    const tag = Buffer.from(name), size = Buffer.alloc(4), sum = Buffer.alloc(4);
    size.writeUInt32BE(data.length); sum.writeUInt32BE(crc32(Buffer.concat([tag, data])));
    return Buffer.concat([size, tag, data, sum]);
  };
  const info = Buffer.alloc(13); info.writeUInt32BE(2); info.writeUInt32BE(2, 4); info[8] = 8; info[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', info),
    chunk('IDAT', deflateSync(Buffer.alloc(18))), chunk('IEND', Buffer.alloc(0))]);
}
class PictureModel extends FixtureModel {
  private readonly pause: {entered: ReturnType<typeof deferred>; release: ReturnType<typeof deferred>} | undefined;
  constructor(pause?: {entered: ReturnType<typeof deferred>; release: ReturnType<typeof deferred>}) {super(); this.pause = pause;}
  override async listModels(provider: string): Promise<readonly LlmModelInfo[]> {return [await this.resolveModel(provider, 'fixture')];}
  override async resolveModel(provider: string, id: string): Promise<LlmModelInfo> {
    return {provider, id, name: 'CONTROLLED SENT IMAGE FIXTURE', inputModalities: ['text', 'image']};
  }
  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    if (!this.pause || this.calls.length) {yield* super.stream(options); return;}
    this.calls.push(options); const signal = options.signal; assert.ok(signal);
    yield {type: 'block-start', index: 0, blockType: 'text'};
    yield {type: 'text-delta', index: 0, text: 'fixture-answer-1'};
    this.pause.entered.resolve(); await held(this.pause.release.promise, signal);
    yield {type: 'block-end', index: 0, block: {type: 'text', text: 'fixture-answer-1'}};
    yield {type: 'finish', reason: {kind: 'stop'}};
  }
}
interface ImageRead {
  rpcId: string; sessionId: string; attachment: ImageAttachmentRef; startedAt: number;
  status?: number; repliedAt?: number; delivered?: true;
}
async function setup(t: TestContext, holdAnswer = false) {
  const root = await mkdtemp(join(tmpdir(), 'aegis-sent-image-home-'));
  const evidence = await mkdtemp(join(tmpdir(), 'aegis-sent-image-evidence-'));
  const preparationEntered = deferred(), releasePreparation = deferred(), replyEntered = deferred(), releaseReply = deferred();
  const answerEntered = deferred(), releaseAnswer = deferred(), replyDelivered = deferred();
  const reads: ImageRead[] = [], requests = new WeakMap<Request, ImageRead>(), pages: Page[] = [];
  const objects = new Map<string, Blob>(), revoked: string[] = [], model = new PictureModel(holdAnswer ? {entered: answerEntered, release: releaseAnswer} : undefined);
  let firstPreparation = true, sequence = 0, holdReply = false;
  const host = await startAssistantHost({dataRoot: root, skills: false, contextualTitles: false,
    model: {provider: 'sent-image-fixture', model: 'fixture'}, prepare(ctx) {
      ctx.inject(['llm'], child => {child.llm.registerAdapter(['sent-image-fixture'], model);});
      ctx.on('agent/created', ({agent}) => {
        agent.ctx.on('agent/request', async (request, next) => {
          if (firstPreparation && request.turn === 1 && request.step === 1) {
            firstPreparation = false; preparationEntered.resolve();
            await held(releasePreparation.promise, request.signal);
          }
          return next();
        });
        return undefined;
      });
    }});
  const token = randomBytes(32).toString('hex'), app = await listenAssistantApp(host, token);
  const facilities = imageFacilities();
  const open = async (storage?: Parameters<typeof openAppTestPage>[0]['storage']) => {
    const page = await openAppTestPage({origin: app.origin, token, storage,
      initializeWindow(window) {
        facilities.initializeWindow(window);
        Object.assign(window.URL, {
          createObjectURL(blob: Blob) {const url = `blob:${app.origin}/sent-image-${++sequence}`; objects.set(url, blob); return url;},
          revokeObjectURL(url: string) {revoked.push(url); objects.delete(url);},
        });
      },
      async beforeRequest(request) {
        if (new URL(request.url).pathname !== '/bridge/api/session/attachment') return;
        const frame: unknown = await request.clone().json();
        assert.ok(object(frame) && typeof frame.rpcId === 'string' && object(frame.payload)
          && object(frame.payload.args) && object(frame.payload.args.request));
        const input = frame.payload.args.request;
        assert.equal(typeof input.sessionId, 'string'); assert.ok(validImageReference(input.attachment));
        // Keep the actual framed RPC identity; no guessed payload path or synthetic success.
        const row: ImageRead = {rpcId: frame.rpcId, sessionId: String(input.sessionId),
          attachment: structuredClone(input.attachment), startedAt: Date.now()};
        requests.set(request, row); reads.push(row);
      },
      async afterResponse(request, response) {
        const row = requests.get(request); if (!row) return;
        row.status = response.status; row.repliedAt = Date.now();
        if (holdReply && response.status === 200) {
          holdReply = false;
          const value: unknown = await response.clone().json();
          assert.ok(object(value) && object(value.result) && value.result.ok === true, 'hold only a genuine successful Host response');
          replyEntered.resolve(); await releaseReply.promise;
          replyDelivered.resolve();
        }
        row.delivered = true;
      }});
    pages.push(page);
    await page.wait(() => !!page.sessionId && !page.button('new').disabled && !page.button('model-toggle').disabled, 'official image binding and model catalog ready');
    return page;
  };
  const events = async (id: SessionId) => (await host.sessionQuery.readSession(id)).events;
  t.diagnostic(`Sent image evidence outside the data home: ${evidence}`);
  t.after(async () => {
    try {
      await writeFile(join(evidence, 'evidence.json'), JSON.stringify({reads, objectURLs: [...objects.keys()], revoked,
        modelCalls: model.calls.length, sessions: host.sessions.list().map(session => ({id: session.id, events: session.snapshotEvents()}))}, null, 2));
    } finally {
      releasePreparation.resolve(); releaseReply.resolve(); releaseAnswer.resolve();
      try {for (const page of pages) await page.close();}
      finally {try {await app.dispose();} finally {await host.fiber.dispose();
        assert.equal(dirname(resolve(root)), resolve(tmpdir())); await rm(root, {recursive: true, force: true});}}
    }
  });
  return {host, model, open, events, reads, objects, revoked, preparationEntered, releasePreparation, replyEntered, releaseReply,
    answerEntered, releaseAnswer, replyDelivered, armReadReply() {holdReply = true;}};
}
async function frame(page: Page) {await new Promise<void>(done => page.dom.window.requestAnimationFrame(() => done()));}
async function sendImage(h: Awaited<ReturnType<typeof setup>>, page: Page) {
  const id = page.sessionId as SessionId;
  const paste = new page.dom.window.Event('paste', {bubbles: true, cancelable: true});
  Object.defineProperty(paste, 'clipboardData', {value: {items: [{kind: 'file', type: 'image/png',
    getAsFile: () => new File([new Uint8Array(png())], 'sent-fixture.png', {type: 'image/png'})}]}});
  page.input.dispatchEvent(paste); assert.equal(paste.defaultPrevented, true); page.edit('这图写了啥');
  await page.wait(() => page.element('image-items').querySelectorAll('.draft-image').length === 1 && !page.button('send').disabled, 'image draft ready');
  page.button('send').click(); await h.preparationEntered.promise;
  const before = await h.events(id), inserted = before.find(event => event.type === 'agent/inbox/spliced'
    && event.data.inserted.some(message => message.source.kind === 'user' && message.content.some(part => part.type === 'image')));
  assert.ok(inserted?.type === 'agent/inbox/spliced');
  const message = inserted.data.inserted.find(value => value.source.kind === 'user' && value.content.some(part => part.type === 'image'));
  assert.ok(message?.source.kind === 'user' && 'rpcId' in message.source);
  const part = message.content.find(value => value.type === 'image'); assert.ok(part?.type === 'image');
  assert.ok(validImageReference(part.attachment));
  assert.equal(before.some(event => event.type === 'user/message' && event.data.id === message.id), false, 'the public preparation gate precedes formal material admission');
  const selector = `.user-message[data-message-key="user:${message.id}"]`;
  await page.wait(() => !!page.element('messages').querySelector(selector), 'the actual claimed question is visible before material admission');
  // Two real render opportunities settle the claimed view, without releasing preparation or sleeping for a guessed network delay.
  await frame(page); await frame(page);
  return {id, message, attachment: part.attachment, selector, readsWhileClaimed: h.reads.length, claimCut: before};
}
function picture(page: Page, selector: string) {return page.element('messages').querySelector<HTMLImageElement>(selector + ' .image-thumbnail img');}

test('a sent image waits for exact formal material, then loads once without retry and survives unrelated events with its lightbox', {timeout: 30_000}, async t => {
  const h = await setup(t, true), page = await h.open(), sent = await sendImage(h, page);
  assert.equal(sent.readsWhileClaimed, 0, 'a visible claim is not attachment-read authorization');
  h.releasePreparation.resolve();
  await h.answerEntered.promise;
  const formal = (await h.events(sent.id)).find(event => event.type === 'user/message' && event.data.id === sent.message.id);
  assert.ok(formal?.type === 'user/message');
  assert.equal(formal.data.content.some(part => part.type === 'image' && sameImageReference(part.attachment, sent.attachment)), true);
  await page.wait(() => !!picture(page, sent.selector)?.getAttribute('src') && !picture(page, sent.selector)!.hidden, 'sent thumbnail loads automatically after formal material');
  assert.equal(h.reads.length, 1); assert.equal(h.reads[0]!.sessionId, sent.id);
  assert.equal(sameImageReference(h.reads[0]!.attachment, sent.attachment), true); assert.equal(h.reads[0]!.status, 200);
  assert.ok(h.reads[0]!.startedAt >= formal.time, 'read begins after this exact material event');
  const thumbnail = page.element('messages').querySelector<HTMLButtonElement>(sent.selector + ' .image-thumbnail')!;
  const image = picture(page, sent.selector)!, url = image.getAttribute('src')!;
  assert.deepEqual(Buffer.from(await h.objects.get(url)!.arrayBuffer()), png(), 'the Blob contains actual stored bytes, not a simulated decode');
  assert.equal(thumbnail.querySelector('span')!.hidden, true); thumbnail.click();
  const dialog = page.dom.window.document.querySelector<HTMLDialogElement>('.image-lightbox')!; assert.equal(dialog.open, true);
  // Release the real provider stream while the lightbox is open; no click behind a modal is fabricated.
  h.releaseAnswer.resolve();
  await page.wait(() => page.rows('assistant').includes('fixture-answer-1') && page.button('stop').hidden, 'later official chunk and terminal events complete');
  assert.strictEqual(page.element('messages').querySelector(sent.selector + ' .image-thumbnail'), thumbnail);
  assert.strictEqual(picture(page, sent.selector), image); assert.equal(image.getAttribute('src'), url);
  assert.equal(h.reads.length, 1); assert.equal(h.revoked.includes(url), false);
  assert.strictEqual(page.dom.window.document.querySelector('.image-lightbox'), dialog); assert.equal(dialog.open, true);
  dialog.close(); assert.deepEqual(page.errors, []);
});

for (const close of [false, true]) test(`a late genuine image response cannot publish after ${close ? 'view disposal' : 'switching SID'}`, {timeout: 30_000}, async t => {
  const h = await setup(t), first = await h.open(), sent = await sendImage(h, first);
  h.releasePreparation.resolve();
  await first.wait(() => first.rows('assistant').includes('fixture-answer-1') && first.button('stop').hidden, 'formal history exists before testing late delivery');
  const storage = first.storage(); await first.close();
  // A fresh official view reads already-formal material even on the old implementation.
  // This makes the lifetime controls independent of the early-read bug above.
  const readsBefore = h.reads.length; h.armReadReply(); const page = await h.open(storage);
  assert.equal(page.sessionId, sent.id); await h.replyEntered.promise;
  assert.equal(h.reads.length, readsBefore + 1); const read = h.reads.at(-1)!; assert.equal(read.sessionId, sent.id);
  assert.equal(sameImageReference(read.attachment, sent.attachment), true); assert.equal(read.status, 200);
  const oldRow = page.element('messages').querySelector<HTMLElement>(sent.selector)!;
  const urlsBefore = new Set(h.objects.keys());
  if (close) await page.close();
  else {
    page.button('new').click();
    await page.wait(() => page.sessionId !== sent.id && !page.button('new').disabled && !page.input.disabled, 'a distinct official SID is selected');
    assert.equal(oldRow.isConnected, false);
  }
  h.releaseReply.resolve();
  await h.replyDelivered.promise;
  if (!close) {
    page.edit('11加6'); await page.wait(() => !page.button('send').disabled, 'new SID ordinary input ready'); page.button('send').click();
    await page.wait(() => h.model.calls.length === 2 && page.rows('assistant').includes('fixture-answer-2') && page.button('stop').hidden, 'new SID ordinary turn completes after the late response');
    await frame(page); assert.equal(page.element('messages').querySelectorAll('.message-images img').length, 0);
    assert.equal(page.element('messages').querySelector(sent.selector), null); assert.deepEqual(page.errors, []);
  } else {
    // HTTP has been released after synchronous pagehide disposal. Let its original delivery settle; no new page or owner is created.
    await new Promise<void>(done => setImmediate(done));
  }
  assert.equal(pictureFrom(oldRow)?.hasAttribute('src') ?? false, false, 'a disposed user view does not attach a late Blob');
  assert.deepEqual([...h.objects.keys()].filter(url => !urlsBefore.has(url)), [], 'late delivery creates no new object URL');
  assert.equal(h.reads.length, readsBefore + 1, 'neither a switch nor disposal retries the old request');
});
function pictureFrom(element: HTMLElement) {return element.querySelector('img');}

test('a controlled consumer rebase missing old admission evidence keeps an already loaded same-ID/ref image, while removing the owner disposes it', {timeout: 30_000}, async t => {
  const h = await setup(t), page = await h.open(), sent = await sendImage(h, page);
  h.releasePreparation.resolve();
  await page.wait(() => page.rows('assistant').includes('fixture-answer-1') && page.button('stop').hidden, 'the source material has been formally admitted');
  const full = await h.events(sent.id);
  // This leaf is a disposable consumer fixture over actual cuts, not a replacement
  // for the official Client event source used by the real app cases above.
  let window = full;
  const row = () => projectTranscript(window).rows
    .find(value => value.kind === 'user' && value.key === `user:${sent.message.id}`);
  const initial = row(); assert.ok(initial?.kind === 'user');
  let reads = 0;
  const created: string[] = [], revoked: string[] = [], create = URL.createObjectURL, revoke = URL.revokeObjectURL;
  URL.createObjectURL = blob => {const url = create(blob); created.push(url); return url;};
  URL.revokeObjectURL = url => {revoked.push(url); revoke(url);};
  const view = createUserMessage(page.dom.window.document, initial, {
    quote: () => page.dom.window.document.createElement('span'),
    async readImage(image) {++reads; const stored = await h.host.attachments.readImage(image);
      return new Blob([Uint8Array.from(stored.data).buffer], {type: stored.ref.mediaType});},
    async update() {assert.fail('this consumer-window test never edits or sends a request');},
  });
  page.dom.window.document.body.append(view.element);
  const replaceWindow = (events: typeof full) => {
    window = events;
    const next = row();
    if (next?.kind === 'user') view.setRow(next);
    else {view.dispose(); view.element.remove();}
  };
  t.after(() => {view.dispose(); URL.createObjectURL = create; URL.revokeObjectURL = revoke;});
  await page.wait(() => !!view.element.querySelector('img[src]'), 'the isolated consumer reads real stored image bytes');
  const thumbnail = view.element.querySelector<HTMLButtonElement>('.image-thumbnail')!, image = pictureFrom(view.element)!;
  const url = image.getAttribute('src')!; thumbnail.click();
  const dialog = page.dom.window.document.querySelector<HTMLDialogElement>('.image-lightbox')!; assert.equal(dialog.open, true);
  // Recompute from the actual earlier claim cut. This is a controlled consumer
  // rebase, not a claim that the official Remote normally rolls back its cursor
  // or that the canonical Session's later material/authorization has been removed.
  replaceWindow(sent.claimCut); await frame(page);
  const retained = row(); assert.ok(retained?.kind === 'user');
  assert.equal(retained.key, initial.key); assert.equal(sameImageReference(retained.images![0]!, sent.attachment), true);
  assert.strictEqual(view.element.querySelector('.image-thumbnail'), thumbnail);
  assert.strictEqual(pictureFrom(view.element), image); assert.equal(image.getAttribute('src'), url);
  assert.equal(thumbnail.disabled, false, 'missing old evidence does not disable an already loaded same-owner picture');
  assert.equal(reads, 1); assert.deepEqual(created, [url]); assert.deepEqual(revoked, []);
  assert.strictEqual(page.dom.window.document.querySelector('.image-lightbox'), dialog); assert.equal(dialog.open, true);
  replaceWindow([]);
  assert.equal(view.element.isConnected, false); assert.equal(dialog.isConnected, false);
  assert.deepEqual(revoked, [url]); assert.equal(image.hasAttribute('src'), false);
});

test('a published stopped RPC restores one cold-window human row without taking the new answer owner, and contradictory cites cannot restore it', {timeout: 30_000}, async t => {
  const h = await setup(t), page = await h.open(), sent = await sendImage(h, page);
  page.button('stop').click();
  await page.wait(async () => page.button('stop').hidden && (await h.events(sent.id)).some(event => event.type === 'turn/end'
    && event.data.reason.kind === 'aborted' && event.data.reason.reason.kind === 'user'), 'cooperative preparation Stop is formally complete');
  h.releasePreparation.resolve();
  page.edit('9减2'); await page.wait(() => !page.button('send').disabled, 'a new human question is ready'); page.button('send').click();
  await page.wait(() => page.rows('assistant').includes('fixture-answer-1') && page.button('stop').hidden, 'new question with stopped history completes');
  const events = await h.events(sent.id), publication = events.map(stoppedHistoryPublication)
    .find(value => value?.source.originalId === sent.message.id && value.source.claimSeq !== undefined);
  assert.ok(publication); assert.equal(publication.source.originalInput.kind, 'rpc');
  const current = events.findLast(event => event.type === 'user/message' && event.data.source.kind === 'user'
    && event.data.content.some(part => part.type === 'text' && part.text === '9减2'));
  assert.ok(current?.type === 'user/message');
  const start = events.findLast(event => event.type === 'turn/start'); assert.ok(start?.type === 'turn/start');
  const cold = events.filter(event => event.seq >= start.seq);
  assert.equal(cold.some(event => Number(event.seq) === publication.source.originalSeq || Number(event.seq) === publication.source.claimSeq), false,
    'this actual suffix omits the original insertion and claim');
  const coldRows = projectTranscript(cold).rows, oldKey = `user:${sent.message.id}`, currentKey = `user:${current.data.id}`;
  const old = coldRows.find(row => row.kind === 'user' && row.key === oldKey); assert.ok(old?.kind === 'user');
  assert.equal(old.text, '这图写了啥'); assert.equal(old.imageMaterialReady, true, 'publication is a read hint, not a claim of verified authorization');
  assert.equal(coldRows.filter(row => row.key === oldKey).length, 1);
  assert.ok(coldRows.findIndex(row => row.key === oldKey) < coldRows.findIndex(row => row.key === currentKey));
  const answer = coldRows.find(row => row.kind === 'turn' && row.answers.some(value => value.text === 'fixture-answer-1'));
  assert.ok(answer?.kind === 'turn'); assert.equal(answer.questionId, current.data.id, 'old history does not steal the current question owner');
  const userText = coldRows.filter(row => row.kind === 'user').map(row => row.text).join('\n');
  assert.equal(userText.includes(STOPPED_HISTORY_PREFIX), false); assert.equal(userText.includes(STOPPED_HISTORY_SUFFIX), false);
  assert.equal(userText.includes('继续处理已接收的待处理消息'), false, 'an internal control is not a restored human question');
  const fullRows = projectTranscript(events).rows;
  assert.equal(fullRows.filter(row => row.key === oldKey).length, 1, 'loading the real old claim does not duplicate the same message');
  const fullAnswer = fullRows.find(row => row.kind === 'turn' && row.answers.some(value => value.text === 'fixture-answer-1'));
  assert.ok(fullAnswer?.kind === 'turn'); assert.equal(fullAnswer.questionId, current.data.id);

  const outOfRange = {...publication.event, data: {...publication.event.data,
    source: {...publication.source, originalSeq: Number(publication.event.seq) + 1}}};
  assert.equal(projectTranscript(cold.map(event => event.seq === publication.event.seq ? outOfRange : event)).rows.some(row => row.key === oldKey), false);
  const insertion = events.find(event => Number(event.seq) === publication.source.originalSeq); assert.ok(insertion?.type === 'agent/inbox/spliced');
  const contradiction = {...insertion, data: {...insertion.data, inserted: insertion.data.inserted.map(message => message.id === sent.message.id
    ? {...message, content: [{type: 'text' as const, text: 'CONTRADICTED-ORIGIN'}]} : message)}};
  assert.equal(publicationMatchesKnownOrigins(publication, [contradiction]), false, 'a known exact insertion with different text rejects the publication hint');
  const changedReference = {...sent.attachment, width: sent.attachment.width + 1}; assert.equal(validImageReference(changedReference), true);
  const referenceContradiction = {...insertion, data: {...insertion.data, inserted: insertion.data.inserted.map(message => message.id === sent.message.id
    ? {...message, content: message.content.map(part => part.type === 'image' ? {...part, attachment: changedReference} : part)} : message)}};
  assert.equal(publicationMatchesKnownOrigins(publication, [referenceContradiction]), false, 'a known exact insertion with a different canonical image reference rejects the publication hint');
  const originalEnd = events.find(event => Number(event.seq) === publication.source.endSeq); assert.ok(originalEnd?.type === 'turn/end');
  const endContradiction = {...originalEnd, data: {...originalEnd.data, reason: {kind: 'completed' as const}}};
  // Add a contradictory cite without changing Inbox replay. Adding only an old
  // insertion to a suffix lacking the current insertion would make its ordinary
  // claim consume that old item, independently of the rejected publication.
  const knownMismatch = [...cold, endContradiction].sort((a, b) => Number(a.seq) - Number(b.seq));
  assert.equal(publicationMatchesKnownOrigins(publication, knownMismatch), false);
  assert.equal(projectTranscript(knownMismatch).rows.some(row => row.key === oldKey), false, 'an explicitly contradictory known origin cannot supply a row or read hint');

  // Display-order fixture only: two genuine-shaped publications have missing old
  // prefixes and arrive in reverse claim order. No authorization is inferred.
  const earlierSource = {...publication.source, originalId: publication.source.originalId + '-earlier',
    originalInput: {...publication.source.originalInput, id: publication.source.originalInput.id + '-earlier'},
    originalSeq: publication.source.originalSeq, claimSeq: publication.source.claimSeq! - 1};
  assert.ok(earlierSource.originalSeq >= 0 && earlierSource.originalSeq < earlierSource.claimSeq);
  const earlierSeq = SessionSeq(Number(publication.event.seq) + 1);
  const earlier = {...publication.event, seq: earlierSeq,
    data: {...publication.event.data, id: MessageId(earlierSource.originalId), source: earlierSource},
    sourceEventSeqs: [SessionSeq(earlierSource.originalSeq), SessionSeq(earlierSource.claimSeq), SessionSeq(earlierSource.endSeq)]};
  const missingPrefix = cold.filter(event => event.type !== 'user/message' || event.data.id !== current.data.id);
  const orderFixture = missingPrefix.flatMap(event => event.seq === earlierSeq ? []
    : event.seq === publication.event.seq ? [event, earlier] : [event]);
  const multiple = projectTranscript(orderFixture).rows.filter(row => row.kind === 'user');
  assert.deepEqual(multiple.map(row => row.key), [`user:${earlierSource.originalId}`, oldKey], 'missing prefix rows sort by claimSeq, not publication order');
  assert.deepEqual(page.errors, []);
});
