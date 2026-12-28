import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import type {Agent} from '@deepseek-ai/dsh-agent';
import {waitForAbort} from '../src/abort.ts';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {crc32, deflateSync} from 'node:zlib';
import {createDeveloperMessage, ToolCallId, type GenerateOptions, type StreamChunk} from '@deepseek-ai/dsh-llm';
import {defineTool} from '@deepseek-ai/dsh-tools';
import {startAssistantHost} from '../src/host/host.ts';
import {installFindImages, type ImageRetriever} from '../src/host/find-images.ts';
import {readPublicImages} from '../src/images/public-images.ts';
import {imageBelongsToSession} from '../src/server/image-attachments.ts';
import {projectTranscript} from '../src/client/transcript.ts';
import {createTestClient} from './support/client.ts';
import {FixtureModel, inProcessCarrier, publishedClientModules, waitFor} from './support/runtime.ts';
import type {SearchProvider} from '../src/search/types.ts';

const SCRAPE = 'mcp__firecrawl-public__firecrawl_scrape';
const SOURCE = 'https://publisher.example/lake-story';
const PHOTO = 'https://cdn.example/lake-body-photo.png';
const LOGO = 'https://cdn.example/publisher-logo.png';
function pixel(red: number, blue: number): Buffer {
  const chunk = (name: string, data: Buffer) => {
    const type = Buffer.from(name), size = Buffer.alloc(4), sum = Buffer.alloc(4);
    size.writeUInt32BE(data.length); sum.writeUInt32BE(crc32(Buffer.concat([type, data])));
    return Buffer.concat([size, type, data, sum]);
  };
  const header = Buffer.alloc(13); header.writeUInt32BE(1); header.writeUInt32BE(1, 4); header[8] = 8; header[9] = 6;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.from([0,red,0,blue,255]))), chunk('IEND', Buffer.alloc(0))]);
}
class BodyPicturesModel extends FixtureModel {
  readonly contracts: string[] = [];
  constructor(readonly separate = false, readonly imageUrls: readonly string[] = [PHOTO]) {super();}
  override async listModels(provider: string) { return [{provider, id: 'fixture', name: 'TEXT ONLY source selection', inputModalities: ['text'] as const}]; }
  override async resolveModel(provider: string, id: string) { return {...(await this.listModels(provider))[0]!, id}; }
  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.calls.push(options);
    const n = this.calls.length;
    if (n === 1 || n === (this.separate ? 3 : 2)) {
      const properties = options.tools?.find(tool => tool.name === 'find_images')?.parameters.properties;
      const sourceContract = properties && typeof properties === 'object' && Object.hasOwn(properties, 'source_call_id');
      if (n !== 1) this.contracts.push(sourceContract ? 'source-selection' : 'legacy-query');
      // The business oracle is identical. Only the actual advertised parameter contract differs.
      const name = n === 1 ? SCRAPE : 'find_images';
      const args = n === 1 ? {url: SOURCE} : sourceContract
        ? {source_call_id: 'source-body', image_urls: [...this.imageUrls]} : {query: 'public lake photo', count: 1};
      yield {type: 'block-start', index: 0, blockType: 'tool-call'};
      yield {type: 'block-end', index: 0, block: {type: 'tool-call', id: ToolCallId(n === 1 ? 'source-body' : 'source-picture'), name, arguments: JSON.stringify(args)}};
      yield {type: 'finish', reason: {kind: 'tool-calls'}}; return;
    }
    yield {type: 'block-start', index: 0, blockType: 'text'};
    yield {type: 'block-end', index: 0, block: {type: 'text', text: '已展示所选来源图。'}};
    yield {type: 'finish', reason: {kind: 'stop'}};
  }
}

async function setupSource(t: TestContext, options: {separate?: boolean; sourcePhoto?: string; imageUrls?: readonly string[]; hold?: {enter(): void; ready: Promise<void>}} = {}) {
  const root = await mkdtemp(join(tmpdir(), 'aegis-source-photo-')), model = new BodyPicturesModel(options.separate, options.imageUrls), fetched: string[] = [];
  const sourcePhoto = options.sourcePhoto ?? PHOTO;
  let searches = 0, fetchSignal: AbortSignal | undefined;
  const sessions = new Map<string, Agent['session']>();
  const provider: SearchProvider = {id: 'exa-mcp', async search() {
    searches++; return {provider: 'exa-mcp', query: 'public lake photo', retrievedAt: new Date().toISOString(), truncated: false,
      sources: [{url: SOURCE, title: 'Lake photo source', image: LOGO}]};
  }};
  const retrieve: ImageRetriever = async (url, signal) => {fetched.push(url); fetchSignal = signal; if (options.hold) {options.hold.enter(); await waitForAbort(options.hold.ready, signal);} return {mediaType: 'image/png', data: pixel(url === sourcePhoto ? 0 : 255, url === sourcePhoto ? 255 : 0)};};
  const host = await startAssistantHost({dataRoot: root, skills: false, contextualTitles: false,
    model: {provider: 'fixture-only', model: 'fixture'}, search: provider, prepare(ctx) {
      ctx.inject(['llm'], child => {child.llm.registerAdapter(['fixture-only'], model);});
      // A controlled tool produces the exact Firecrawl document shape through the official executor.
      // No remote MCP, real model, browser, or Native process participates in this regression.
      ctx.on('agent/created', ({agent}) => {sessions.set(agent.session.id, agent.session); agent.ctx.tools.register(defineTool({name: SCRAPE, description: 'TEST ONLY public document',
        parameters: {url: {type: 'string', required: true}},
        output: {schema: {type: 'string'}, render: (_args, value) => [{type: 'text', text: value}]},
        execute: async () => JSON.stringify({markdown: `# Lake report\n\nA photographer describes the lake below.\n\n![Lake body photo](${sourcePhoto})`, metadata: {sourceURL: SOURCE, title: 'Lake photo source'}}),
      })); return undefined;});
      installFindImages(ctx, retrieve);
    }});
  const carrier = inProcessCarrier(host), client = await createTestClient(carrier.transport, publishedClientModules());
  t.after(async () => {await client.dispose(); await carrier.dispose(); await host.fiber.dispose(); await rm(root, {recursive: true, force: true});});
  const [photo, logo] = await host.attachments.saveImages([{mediaType: 'image/png', data: pixel(0,255)}, {mediaType: 'image/png', data: pixel(255,0)}]);
  assert.ok(photo && logo); assert.notEqual(photo.attachmentId, logo.attachmentId);
  await waitFor(client.connection.generation, value => value !== undefined);
  const sid = await client.sessions.create(), retained = client.sessions.retain(sid, {source: 'assistantView'}); t.after(() => retained.release());
  const binding = await retained.ready, submission = binding.session.beginSubmission({mode: 'queue', text: '给我看湖景的公开实拍图', attachments: []});
  assert.equal((await binding.session.prompt([{type: 'text', text: '给我看湖景的公开实拍图'}], 'queue', undefined, submission.requestId)).ok, true);
  return {host, client, model, binding, sid, photo, logo, fetched, searches: () => searches, signal: () => fetchSignal, session: () => sessions.get(sid)!};
}

test('actual Host publishes the LLM-selected body photo, never the webpage representative logo', {timeout: 30000}, async t => {
  const h = await setupSource(t), {binding, model, photo, logo, fetched} = h;
  await waitFor(binding.eventSource, state => state.entries.some(row => row.event.type === 'turn/end'), 'image selection turn settles');
  const events = Array.from(binding.eventSource.getSnapshot().entries, row => row.event);
  const sourceCall = events.find(e => e.type === 'tool/call' && e.data.callId === 'source-body');
  const sourceRead = events.find(e => e.type === 'tool/result' && e.data.message.toolCallId === 'source-body');
  assert.ok(sourceCall?.type === 'tool/call' && sourceCall.data.name === SCRAPE);
  assert.ok(sourceRead?.type === 'tool/result' && sourceRead.data.message.isError === false);
  assert.equal(sourceRead.data.message.content.length, 1);
  const sourceBlock = sourceRead.data.message.content[0]; assert.ok(sourceBlock?.type === 'text');
  const document = JSON.parse(sourceBlock.text) as {markdown: string; metadata: {sourceURL: string}};
  assert.equal(document.metadata.sourceURL, SOURCE); assert.ok(document.markdown.includes(`![Lake body photo](${PHOTO})`));
  t.diagnostic(JSON.stringify({sourceCallSeq: sourceCall.seq, sourceResultSeq: sourceRead.seq, sourceIsError: sourceRead.data.message.isError, sourceURL: document.metadata.sourceURL, containsBodyPhoto: document.markdown.includes(PHOTO)}));
  const result = events.find(e => e.type === 'tool/result' && e.data.message.toolCallId === 'source-picture'); assert.ok(result?.type === 'tool/result');
  assert.ok(sourceRead.seq < result.seq);
  const receipt = readPublicImages(result.data.meta);
  t.diagnostic(JSON.stringify({contract: model.contracts, fetched, searches: h.searches(), published: receipt?.images.map(x => x.attachment.attachmentId), bodyPhoto: photo.attachmentId, representativeLogo: logo.attachmentId,
    bodyAuthorized: imageBelongsToSession(events, photo), logoAuthorized: imageBelongsToSession(events, logo)}));
  assert.equal(imageBelongsToSession(events, photo), true, 'the actual source body photo must be published as same-session material');
  assert.equal(imageBelongsToSession(events, logo), false, 'the representative logo must never become a displayed result');
  assert.deepEqual(fetched, [PHOTO]);
  assert.equal(receipt?.images.length, 1); assert.equal(receipt!.images[0]!.attachment.attachmentId, photo.attachmentId);
  assert.equal(receipt!.images[0]!.sourceUrl, SOURCE);
  const schema = model.calls[0]!.tools?.find(tool => tool.name === 'find_images'); assert.ok(schema);
  const properties = schema.parameters.properties; assert.ok(properties && typeof properties === 'object');
  assert.deepEqual(Object.keys(properties).sort(), ['image_urls', 'source_call_id']);
  const required = schema.parameters.required; assert.ok(Array.isArray(required));
  assert.deepEqual(Array.from(required).sort(), ['image_urls', 'source_call_id']);
  assert.deepEqual(model.contracts, ['source-selection']);
  const row = projectTranscript(events).rows.find(row => row.kind === 'turn'); assert.ok(row?.kind === 'turn');
  assert.equal(row.images?.[0]?.attachment.attachmentId, photo.attachmentId);
  assert.equal(model.calls.length, 3); assert.ok(model.calls.every(call => call.messages.every(message => message.content.every(block => block.type !== 'image'))), 'text-only history must not receive pixels');
  const terminal = events.findLast(e => e.type === 'turn/end'); assert.ok(terminal?.type === 'turn/end' && terminal.data.reason.kind === 'completed');
});


test('retiring the official source while image retrieval is held prevents any late picture publication', {timeout: 30000}, async t => {
  let enter!: () => void, release!: () => void;
  const entered = new Promise<void>(resolve => {enter = resolve;}), ready = new Promise<void>(resolve => {release = resolve;});
  t.after(() => release());
  const h = await setupSource(t, {hold: {enter, ready}}); await entered;
  const read = h.session().snapshotEvents().find(e => e.type === 'tool/result' && e.data.message.toolCallId === 'source-body');
  assert.ok(read?.type === 'tool/result'); assert.equal(h.signal()?.aborted, false);
  h.session().append('developer/message', {turn: read.data.turn, step: read.data.step,
    message: createDeveloperMessage({source: {kind: 'tool-registry'}, content: [{type: 'text', text: 'TEST ONLY semantic source retirement'}]})},
    {surfaceOp: {op: 'replace', startSeq: read.seq, endSeq: read.seq}, sourceEventSeqs: [read.seq]});
  assert.equal(h.signal()?.aborted, false, 'this controlled source replacement does not rely on automatic cancellation');
  release();
  await waitFor(h.binding.eventSource, state => state.entries.some(row => row.event.type === 'turn/end'), 'late picture result settles');
  const events = Array.from(h.binding.eventSource.getSnapshot().entries, row => row.event);
  const result = events.find(e => e.type === 'tool/result' && e.data.message.toolCallId === 'source-picture');
  assert.ok(result?.type === 'tool/result' && result.data.message.isError === true);
  assert.equal(readPublicImages(result.data.meta), undefined);
  assert.equal(JSON.stringify(result.data.message.content).includes('candidates'), false, 'a retired source cannot publish stale candidate feedback');
  assert.equal(imageBelongsToSession(events, h.photo), false);
  const row = projectTranscript(events).rows.find(row => row.kind === 'turn'); assert.ok(row?.kind === 'turn');
  assert.equal(row.images?.length ?? 0, 0);
});

test('a visible source from the prior turn remains usable without another scrape', {timeout: 30000}, async t => {
  const h = await setupSource(t, {separate: true});
  await waitFor(h.binding.eventSource, state => state.entries.some(row => row.event.type === 'turn/end'), 'source turn completes');
  const text = '再看刚才来源的图片', submission = h.binding.session.beginSubmission({mode: 'queue', text, attachments: []});
  assert.equal((await h.binding.session.prompt([{type: 'text', text}], 'queue', undefined, submission.requestId)).ok, true);
  await waitFor(h.binding.eventSource, state => state.entries.filter(row => row.event.type === 'turn/end').length === 2, 'second turn completes');
  const events = Array.from(h.binding.eventSource.getSnapshot().entries, row => row.event);
  const source = events.find(e => e.type === 'tool/result' && e.data.message.toolCallId === 'source-body');
  const image = events.find(e => e.type === 'tool/result' && e.data.message.toolCallId === 'source-picture');
  assert.ok(source?.type === 'tool/result' && image?.type === 'tool/result'); assert.ok(source.data.turn < image.data.turn);
  assert.equal(readPublicImages(image.data.meta)?.images[0]?.attachment.attachmentId, h.photo.attachmentId);
  assert.equal(imageBelongsToSession(events, h.photo), true); assert.deepEqual(h.fetched, [PHOTO]); assert.equal(h.model.calls.length, 4);
  assert.equal(events.filter(e => e.type === 'tool/call' && e.data.name === SCRAPE).length, 1);
});

test('a different Session cannot select the first Session source ID', {timeout: 30000}, async t => {
  const h = await setupSource(t, {separate: true});
  await waitFor(h.binding.eventSource, state => state.entries.some(row => row.event.type === 'turn/end'), 'source turn completes');
  const sid = await h.client.sessions.create(), retained = h.client.sessions.retain(sid, {source: 'assistantView'}); t.after(() => retained.release());
  const binding = await retained.ready, text = '看那个来源的图', submission = binding.session.beginSubmission({mode: 'queue', text, attachments: []});
  assert.equal((await binding.session.prompt([{type: 'text', text}], 'queue', undefined, submission.requestId)).ok, true);
  await waitFor(binding.eventSource, state => state.entries.some(row => row.event.type === 'turn/end'), 'foreign source selection settles');
  const events = Array.from(binding.eventSource.getSnapshot().entries, row => row.event);
  const result = events.find(e => e.type === 'tool/result' && e.data.message.toolCallId === 'source-picture');
  assert.ok(result?.type === 'tool/result' && result.data.message.isError === true);
  assert.equal(readPublicImages(result.data.meta), undefined); assert.deepEqual(h.fetched, []);
  const feedback = JSON.stringify(result.data.message.content);
  assert.equal(feedback.includes(PHOTO), false, 'foreign source error cannot disclose its image candidates');
  assert.equal(feedback.includes('candidates'), false);
  assert.equal(imageBelongsToSession(events, h.photo), false);
});

test('an exact complete source query is downloaded unchanged through the actual Host pipeline', {timeout: 30000}, async t => {
  const full = PHOTO+'?source=public&crop=1', h = await setupSource(t, {sourcePhoto: full, imageUrls: [full]});
  await waitFor(h.binding.eventSource, state => state.entries.some(row => row.event.type === 'turn/end'), 'query selection settles');
  const events = Array.from(h.binding.eventSource.getSnapshot().entries, row => row.event);
  const result = events.find(e => e.type === 'tool/result' && e.data.message.toolCallId === 'source-picture');
  assert.ok(result?.type === 'tool/result' && result.data.message.isError === false);
  assert.deepEqual(h.fetched, [full]); assert.equal(readPublicImages(result.data.meta)?.images[0]?.attachment.attachmentId, h.photo.attachmentId);
});

for (const variant of ['missing-query', 'changed-host'] as const) test('valid source gives bounded exact parameter feedback for '+variant, {timeout: 30000}, async t => {
  const full = PHOTO+'?source=public&crop=1', selected = variant === 'missing-query' ? PHOTO : full.replace('cdn.example', 'other.example');
  const h = await setupSource(t, {sourcePhoto: full, imageUrls: [selected]});
  await waitFor(h.binding.eventSource, state => state.entries.some(row => row.event.type === 'turn/end'), 'invalid source selection settles');
  const events = Array.from(h.binding.eventSource.getSnapshot().entries, row => row.event);
  const result = events.find(e => e.type === 'tool/result' && e.data.message.toolCallId === 'source-picture');
  assert.ok(result?.type === 'tool/result' && result.data.message.isError === true);
  assert.equal(result.data.error?.code, 'INVALID_ARGS'); assert.equal(readPublicImages(result.data.meta), undefined); assert.deepEqual(h.fetched, []);
  const block = result.data.message.content[0]; assert.ok(block?.type === 'text');
  const feedback = JSON.parse(block.text.slice(block.text.indexOf('{'))) as {parameter: string; source_call_id: string; candidates: {url: string; alt: string}[]; total: number; truncated: boolean};
  assert.deepEqual(feedback, {parameter: 'image_urls', source_call_id: 'source-body', reason: 'must-match-source-image-tokens',
    candidates: [{url: full, alt: 'Lake body photo'}], total: 1, truncated: false});
  const nextTool = h.model.calls[2]?.messages.findLast(message => message.role === 'tool'); assert.ok(nextTool);
  assert.equal(JSON.stringify(nextTool.content).includes(full), true, 'the next actual model request receives the exact candidate, not only presentation meta');
});
