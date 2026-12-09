import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {randomUUID} from 'node:crypto';
import {mkdir, mkdtemp, rm} from 'node:fs/promises';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {ToolCallId, type GenerateOptions, type StreamChunk} from '@deepseek-ai/dsh-llm';
import {startAssistantHost} from '../src/host/host.ts';
import type {BrowserContextProvider, BrowserContextPreparation} from '../src/host/browser-context.ts';
import {createSourceDirectory, sourceDirectoryPage} from '../src/browser/source-directory.ts';
import {createTestClient} from './support/client.ts';
import {FixtureModel, inProcessCarrier, publishedClientModules, waitFor} from './support/runtime.ts';
import type {BrowserPageReadRequest} from '../src/browser/page-read.ts';
import {projectExecutionRecords} from '../src/client/execution-records.ts';
import {projectTranscript} from '../src/client/transcript.ts';

const BODY = 'CONTROLLED BODY DELIVERED BY PROVIDER READ';
const sources = Array.from({length: 47}, (_, i) => ({id: `source-${i}`, documentId: `doc-${i}`,
  url: `https://example.test/article/${i}`, title: `Article ${i}`}));
class DirectoryModel extends FixtureModel {
  readonly cursors = new Set<string>();
  constructor(readonly readOverride?: string) {super();}
  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.calls.push(options);
    const question = options.messages.findLast(m => m.source?.kind === 'user')?.content.find(p => p.type === 'text');
    const previous = options.messages.findLast(m => m.role === 'tool')?.content.find(p => p.type === 'text');
    let value; try {value = previous?.type === 'text' ? JSON.parse(previous.text) : undefined;} catch {}
    let call: {name: string; args: object} | undefined;
    if (question?.type === 'text' && question.text === '8乘7是多少') {
      yield {type: 'block-start', index: 0, blockType: 'text'};
      yield {type: 'block-end', index: 0, block: {type: 'text', text: '56'}};
      yield {type: 'finish', reason: {kind: 'stop'}}; return;
    }
    if (!previous) call = {name: 'list_page_sources', args: {}};
    else if (value?.items && value.nextCursor && !this.cursors.has(value.nextCursor)) {
      this.cursors.add(value.nextCursor); call = {name: 'list_page_sources', args: {cursor: value.nextCursor}};
    }
    else if (value?.items) call = {name: 'read_page', args: {source_id: this.readOverride ?? value.items[0].id}};
    if (call) {
      yield {type: 'block-start', index: 0, blockType: 'tool-call'};
      yield {type: 'block-end', index: 0, block: {type: 'tool-call', id: ToolCallId(`directory-${this.calls.length}`),
        name: call.name, arguments: JSON.stringify(call.args)}};
      yield {type: 'finish', reason: {kind: 'tool-calls'}}; return;
    }
    yield {type: 'block-start', index: 0, blockType: 'text'};
    yield {type: 'block-end', index: 0, block: {type: 'text', text: 'DIRECTORY CHAIN COMPLETE'}};
    yield {type: 'finish', reason: {kind: 'stop'}};
  }
}

// Real official Host/Client; controlled authority and model. Not Native capacity or cloud acceptance.
async function setup(t: TestContext, options: {malformed?: boolean; repeatCursor?: boolean; hold?: boolean; readOverride?: string} = {}) {
  const model = new DirectoryModel(options.readOverride), entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  let held = false, preparations = 0;
  let owner: {sid: string; rid: string; active: boolean; directory: ReturnType<typeof createSourceDirectory>} | undefined;
  const when: {sid: string; rid: string; preparations: number; available: boolean}[] = [], reads: BrowserPageReadRequest[] = [];
  const currentOwner = (request: {sessionId: string; requestId: string}) => {
    assert.ok(owner?.active && owner.sid === request.sessionId && owner.rid === request.requestId); return owner;
  };
  const provider: BrowserContextProvider = {
    sourceDirectoryAvailable(sid, rid) {const available = owner?.active === true && owner.sid === sid && owner.rid === rid;
      when.push({sid, rid, preparations, available}); return available;},
    async prepare(request) {const row = currentOwner(request); preparations++; return {status: 'not-shared', sources: [],
      linkedSources: row.directory.items.slice(0, 10), sourceDirectory: {version: 1, total: row.directory.items.length}};},
    readAvailable(request) {return owner?.active === true && request.sessionId === owner.sid && request.requestId === owner.rid;},
    async listSourceDirectory(request, cursor) {
      const row = currentOwner(request), page = sourceDirectoryPage(row.directory, cursor);
      if (options.hold && !held) {held = true; entered.resolve(); await release.promise;}
      if (options.malformed) return {...page, items: [{...page.items[0]!, edge: 'PRIVATE EDGE MUST NOT LEAK'}]} as unknown as typeof page;
      if (options.repeatCursor && cursor) return {...page, nextCursor: cursor};
      return page;
    },
    async resolveReferenceReadDocument(request, id) {return currentOwner(request).directory.items.find(s => s.id === id);},
    async read(request) {
      const row = currentOwner(request), source = row.directory.items.find(s => s.id === request.sourceId);
      assert.ok(source); assert.equal(source.documentId, request.documentId); reads.push(request);
      return {sourceId: source.id, documentId: source.documentId, url: source.url, title: source.title, capturedAt: '2026-12-07T00:00:00Z',
        view: {contentVersion: 'f'.repeat(64), totalBytes: BODY.length, scanTruncated: false, offset: 0, endOffset: BODY.length,
          nextOffset: null, text: BODY, matchCount: 0, matches: [], sections: [], nextSectionIndex: null, status: 'complete'}};
    },
    async endBrowserNavigation(sid, rid) {if (owner?.sid === sid && owner.rid === rid) owner.active = false;},
  };
  const root = fileURLToPath(new URL('../.artifacts/source-directory-host/', import.meta.url)); await mkdir(root, {recursive: true});
  const dataRoot = await mkdtemp(join(root, 'profile-'));
  const host = await startAssistantHost({dataRoot, skills: false, contextualTitles: false, browserContext: provider,
    model: {provider: 'fixture-only', model: 'fixture'},
    prepare(ctx) {ctx.inject(['llm'], child => child.llm.registerAdapter(['fixture-only'], model));}});
  const carrier = inProcessCarrier(host), client = await createTestClient(carrier.transport, publishedClientModules());
  await waitFor(client.connection.generation, v => v !== undefined);
  const sid = await client.sessions.create(), reference = client.sessions.retain(sid, {source: 'assistantView'}), binding = await reference.ready;
  t.after(async () => {release.resolve(); reference.release();
    try {await client.dispose(); await carrier.dispose();} finally {await host.fiber.dispose();
      assert.equal(dirname(resolve(dataRoot)), resolve(root)); await rm(dataRoot, {recursive: true, force: true});}});
  const events = () => binding.eventSource.getSnapshot().entries.map(r => r.event);
  const send = async (text = '帮我看看后面那些资料') => {
    const sub = binding.session.beginSubmission({mode: 'queue', text, attachments: []});
    owner = {sid, rid: sub.requestId, active: true, directory: createSourceDirectory(randomUUID(), sources)};
    assert.equal((await binding.session.prompt([{type: 'text', text}], 'queue', undefined, sub.requestId)).ok, true); return sub.requestId;
  };
  const done = async (turn = 1) => {await waitFor(binding.eventSource, () => events().some(e => e.type === 'turn/end' && e.data.turn === turn));
    await waitFor(binding.session, s => !s.running);};
  return {model, when, reads, binding, events, send, done, entered, release};
}

test('official first-step schema discovers the exact RID directory and reads a non-preview second-page source', {timeout: 20_000}, async t => {
  const h = await setup(t), rid = await h.send(); await h.done();
  assert.ok(h.when.some(w => w.rid === rid && w.preparations === 0 && w.available), 'discovery must use the claim before pre-step');
  assert.ok(h.model.calls[0]!.tools?.some(tool => tool.name === 'list_page_sources'));
  assert.equal(JSON.stringify(h.model.calls[0]!.messages).includes('source-32'), false, 'second-page identity was not smuggled into the preview');
  assert.equal(h.reads.length, 1); assert.equal(h.reads[0]!.requestId, rid);
  assert.equal(h.reads[0]!.sourceId, 'source-32');
  for (const call of h.model.calls.slice(0, 3)) assert.equal(JSON.stringify(call.messages).includes(BODY), false, 'directory metadata never supplies body evidence');
  const results = h.events().filter(e => e.type === 'tool/result'); assert.equal(results.length, 3);
  assert.ok(results.every(e => !e.data.message.isError));
  const values = results.map(e => JSON.parse(e.data.message.content.find(p => p.type === 'text')!.text));
  assert.equal(values[0].items.length, 32); assert.equal(values[1].items.length, 15); assert.equal(values[2].view.text, BODY);
  const prompt = h.events().find(e => e.type === 'user/message' && e.data.source.kind === 'user');
  assert.ok(prompt?.type === 'user/message' && 'aegisBrowserReceipt' in prompt.data.source);
  assert.deepEqual(prompt.data.source.aegisBrowserReceipt.snapshot.sourceDirectory, {version: 1, total: 47});
  assert.equal(JSON.stringify(prompt.data.source).includes('directory.id'), false);
  const records = projectExecutionRecords(h.events()).get(1)!;
  assert.ok(records.slice(0, 2).every(r => r.readOnly && r.state === 'succeeded'));
  assert.equal(Reflect.get(projectTranscript(h.events()).rows.find(r => r.kind === 'turn')!, 'actionNotice'), undefined);
});

for (const kind of ['forged', 'malformed', 'repeat-cursor'] as const)
test(`directory ${kind} data cannot become page evidence or private output`, {timeout: 20_000}, async t => {
  const h = await setup(t, kind === 'forged' ? {readOverride: 'not-shared'} : kind === 'malformed' ? {malformed: true} : {repeatCursor: true});
  await h.send(); await h.done();
  assert.equal(h.reads.length, 0);
  const results = h.events().filter(e => e.type === 'tool/result');
  assert.ok(results.some(e => e.data.message.isError));
  assert.equal(JSON.stringify(h.events()).includes('PRIVATE EDGE MUST NOT LEAK'), false);
});

test('Stop ends a pending directory read without waiting for or delivering a late provider response; the next turn continues', {timeout: 20_000}, async t => {
  const h = await setup(t, {hold: true}); await h.send(); await h.entered.promise;
  assert.equal((await h.binding.session.cancel()).ok, true); await h.done();
  const before = h.events().filter(e => e.type === 'tool/result' && !e.data.message.isError).length;
  h.release.resolve(); await delay(30);
  assert.equal(h.events().filter(e => e.type === 'tool/result' && !e.data.message.isError).length, before);
  assert.equal(h.reads.length, 0);
  await h.send('8乘7是多少'); await h.done(2);
  assert.ok(h.events().some(e => e.type === 'assistant/message' && e.data.message.content.some(p => p.type === 'text' && p.text === '56')));
});
