import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { createAssistantMessage, createToolResultMessage, createUserMessage, ToolCallId, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm';
import type { SessionBinding } from '@deepseek-ai/dsh-api-session-controller/client';
import type { SessionId } from '@deepseek-ai/dsh-session/types';
import { startAssistantHost, type AssistantHostOptions } from '../src/host/host.ts';
import {snapshotContext, type BrowserContextProvider} from '../src/host/browser-context.ts';
import {capturedBrowserContext} from '../src/host/browser-context-retention.ts';
import { createTestClient } from './support/client.ts';
import { FixtureModel, inProcessCarrier, publishedClientModules, waitFor } from './support/runtime.ts';
import type { BrowserPageReadResult } from '../src/browser/page-read.ts';
import { NativeChannelError } from '../src/browser/native-channel.ts';
import type { TokenMeter } from '@deepseek-ai/dsh-token-meter';
import { editQuestion } from '../src/host/edit-question.ts';

const TEXT = 'Verified distant paragraph 中文🧭';
const BEFORE = '15.5.9\n';
const OFFSET = 100_000, VERSION = 'a'.repeat(64);
const source = { id: 'A', documentId: 'doc-A', url: 'https://example.test/long', title: 'Long page',
  capturedAt: '2026-11-10T00:00:00Z', text: 'x'.repeat(20000), truncated: true };

class PageModel extends FixtureModel {
  steps = new Map<string, number>();
  sourceId = 'A';
  query: string | undefined = 'Verified';
  waitMs?: number;
  preferHeadingPreviews = false;
  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.calls.push(options); const key = String(options.sessionId), step = this.steps.get(key) ?? 0; this.steps.set(key, step + 1);
    if (step < 2) {
      const previous = options.messages.findLast(message => message.role === 'tool')?.content.find(block => block.type === 'text');
      const result = previous?.type === 'text' && previous.text.startsWith('{') ? JSON.parse(previous.text) : undefined;
      const name = step === 0 ? 'find_in_page' : 'read_page', args = step === 0
        ? { source_id: this.sourceId, ...this.query === undefined ? {} : { query: this.query, headings_only: !this.preferHeadingPreviews },
          ...(this.waitMs === undefined ? {} : { wait_ms: this.waitMs }) }
        : { source_id: this.sourceId, ref: (this.preferHeadingPreviews
          ? result?.view?.sections.find((section: { index: number }) => section.index === result?.view?.headingPreviews?.[0]?.sectionIndex)?.ref : undefined)
          ?? result?.view?.matches[0]?.ref ?? result?.view?.sections[0]?.ref ?? result?.pageRef
          ?? { documentId: 'doc-A', contentVersion: VERSION, offset: OFFSET } };
      yield { type: 'block-start', index: 0, blockType: 'tool-call' };
      yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: ToolCallId(`page-${step}`), name, arguments: JSON.stringify(args) } };
      yield { type: 'finish', reason: { kind: 'tool-calls' } }; return;
    }
    yield { type: 'block-start', index: 0, blockType: 'text' };
    yield { type: 'block-end', index: 0, block: { type: 'text', text: 'CONTROLLED FINAL' } };
    yield { type: 'finish', reason: { kind: 'stop' } };
  }
}
class LegacyRetryModel extends FixtureModel {
  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.calls.push(options); const step = this.calls.length;
    if (step <= 3) {
      const previous = options.messages.findLast(m => m.role === 'tool')?.content.find(b => b.type === 'text');
      const result = step === 3 && previous?.type === 'text' ? JSON.parse(previous.text) : undefined;
      const name = step === 2 ? 'find_in_page' : 'read_page';
      const args = step === 1 ? { source_id: 'A', offset: OFFSET } : step === 2 ? { source_id: 'A', query: 'Verified' }
        : { source_id: 'A', ref: result.view.matches[0].ref };
      yield { type: 'block-start', index: 0, blockType: 'tool-call' };
      yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: ToolCallId(`migration-${step}`), name, arguments: JSON.stringify(args) } };
      yield { type: 'finish', reason: { kind: 'tool-calls' } }; return;
    }
    yield { type: 'block-start', index: 0, blockType: 'text' };
    yield { type: 'block-end', index: 0, block: { type: 'text', text: 'MIGRATED WITH FRESH REFERENCE' } };
    yield { type: 'finish', reason: { kind: 'stop' } };
  }
}
async function setup(t: TestContext, provider: BrowserContextProvider, model: FixtureModel = new PageModel(), compaction?: AssistantHostOptions['compaction']) {
  const root = fileURLToPath(new URL('../.artifacts/page-host-tests/', import.meta.url)); await mkdir(root, { recursive: true });
  const dataRoot = await mkdtemp(join(root, 'profile-'));
  const open = async () => {
    const host = await startAssistantHost({ dataRoot, model: { provider: 'fixture-only', model: 'fixture' }, browserContext: provider,
      ...compaction ? { compaction } : {},
      prepare(ctx) { ctx.inject(['llm'], child => { child.llm.registerAdapter(['fixture-only'], model); }); } });
    const carrier = inProcessCarrier(host), client = await createTestClient(carrier.transport, publishedClientModules());
    await waitFor(client.connection.generation, value => value !== undefined);
    return { host, carrier, client };
  };
  let live = await open();
  const releases = new Set<() => void>();
  const disconnect = async () => {
    for (const release of releases) release(); releases.clear();
    await live.client.dispose(); live.carrier.dispose(); await live.host.fiber.dispose();
  };
  t.after(async () => { await disconnect();
    assert.equal(dirname(resolve(dataRoot)), resolve(root)); await rm(dataRoot, { recursive: true, force: true }); });
  const retain = async (id: Parameters<typeof live.client.sessions.retain>[0]) => {
    const ref = live.client.sessions.retain(id, { source: 'assistantView' }); releases.add(() => ref.release()); return ref.ready;
  };
  const session = async () => { const id = await live.client.sessions.create(); return { id, binding: await retain(id) }; };
  return { get host() { return live.host; }, model, get client() { return live.client; }, session, retain,
    async restart() { await live.host.sessionPersistence.flush(); await disconnect(); live = await open(); await live.client.sessions.refresh(); } };
}
const events = (binding: SessionBinding) => binding.eventSource.getSnapshot().entries.map(row => row.event);
async function send(binding: SessionBinding, turn = 1, text = 'Find the distant evidence') {
  const submission = binding.session.beginSubmission({ mode: 'queue', text, attachments: [] });
  assert.equal((await binding.session.prompt([{ type: 'text', text }], 'queue', undefined, submission.requestId)).ok, true);
  await waitFor(binding.eventSource, () => events(binding).some(e => e.type === 'turn/end' && e.data.turn === turn));
  await waitFor(binding.session, state => !state.running); return submission.requestId;
}
function provider(onRead: NonNullable<BrowserContextProvider['read']>): BrowserContextProvider {
  return { async prepare() { return { status: 'ready', sources: [source] }; }, read: onRead };
}
function answer(request: Parameters<NonNullable<BrowserContextProvider['read']>>[0], version = VERSION): BrowserPageReadResult {
  const finding = request.query.kind === 'find', total = OFFSET + Buffer.byteLength(TEXT);
  return { sourceId: request.sourceId, documentId: request.documentId, title: source.title, url: source.url, capturedAt: source.capturedAt,
    view: { contentVersion: version, offset: request.query.offset, endOffset: total, nextOffset: null, totalBytes: total, scanTruncated: false,
      text: finding ? '' : TEXT, matchCount: finding ? 1 : 0, matches: finding ? [{ offset: OFFSET, text: TEXT, heading: true, sectionIndex: 0 }] : [],
      sections: [{ index: 0, start: OFFSET, end: total, availableEnd: total, level: 2, title: 'Verified', titleTruncated: false, boundary: 'loaded-end', anchor: null }],
      nextSectionIndex: null, status: 'complete',
      ...finding ? { headingPreviews: [{ sectionIndex: 0, offset: OFFSET }], headingPreviewsTruncated: false }
        : { contextBefore: { offset: request.query.offset - Buffer.byteLength(BEFORE), endOffset: request.query.offset, text: BEFORE } } } };
}

test('verified unread identities can find then read actual text but do not bypass the real-reference requirement', {timeout: 20_000}, async t => {
  const requests: Parameters<NonNullable<BrowserContextProvider['read']>>[0][] = [], model = new LegacyRetryModel();
  const h = await setup(t, {async prepare() {return {status: 'unavailable', sources: [], preparationError: 'read-interrupted',
    observationSources: [{id: source.id, documentId: source.documentId, url: source.url, title: source.title}]};},
    read: async request => {requests.push(request);assert.equal(request.documentId, source.documentId);return answer(request);}}, model);
  const {binding} = await h.session();await send(binding);
  const results = events(binding).filter(row => row.type === 'tool/result');
  assert.equal(results.length, 3);assert.equal(results[0]!.data.message.isError, true, 'read_page without a real ref stays rejected');
  assert.equal(results[1]!.data.message.isError, false);assert.equal(results[2]!.data.message.isError, false);
  assert.deepEqual(requests.map(row => row.query.kind), ['find', 'read']);
  assert.equal(requests[1]!.query.contentVersion, VERSION);
  assert.equal(requests[1]!.query.offset, OFFSET);
  assert.equal(JSON.stringify(model.calls[0]!.messages).includes(TEXT), false, 'identity metadata must not invent the page body');
});

test('historical edit keeps unread metadata as history and never grants its old identity to a new screenshot request', {timeout: 20_000}, async t => {
  let prepared = 0, captured = 0;
  const model = new class extends FixtureModel {
    override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
      this.calls.push(options);
      if (this.calls.length === 2) {
        yield {type: 'block-start', index: 0, blockType: 'tool-call'};
        yield {type: 'block-end', index: 0, block: {type: 'tool-call', id: ToolCallId('historical-unread-shot'), name: 'browser_screenshot', arguments: JSON.stringify({source_id: source.id})}};
        yield {type: 'finish', reason: {kind: 'tool-calls'}};return;
      }
      yield {type: 'block-start', index: 0, blockType: 'text'};
      yield {type: 'block-end', index: 0, block: {type: 'text', text: 'Controlled history answer'}};
      yield {type: 'finish', reason: {kind: 'stop'}};
    }
  }();
  const h = await setup(t, {async prepare() {prepared++;return {status: 'unavailable', sources: [], preparationError: 'read-interrupted',
    observationSources: [{id: source.id, documentId: source.documentId, url: source.url, title: source.title}]};},
    screenshotAvailable() {return true;},async screenshot() {captured++;assert.fail('old metadata does not grant a new request a live screenshot');}}, model);
  const {id, binding} = await h.session();await send(binding);
  const original = events(binding).find(row => row.type === 'user/message' && row.data.source.kind === 'user');assert.ok(original?.type === 'user/message');
  const childId = await editQuestion(h.host, id, {actionId: 'edit-unread', messageId: original.data.id, text: '换个问题'}, AbortSignal.timeout(5_000));
  const child = await h.retain(childId);
  await waitFor(child.eventSource, () => events(child).some(row => row.type === 'turn/end' && row.data.reason.kind === 'completed'));
  await waitFor(child.session, state => !state.running);
  const facts = events(child).flatMap(row => row.type === 'user/message' ? [capturedBrowserContext(row.data.source, snapshotContext)] : []).filter(row => row !== undefined);
  assert.equal(facts.at(-1)?.capabilities.screenshot, false);assert.equal(facts.at(-1)?.capabilities.pageActions, false);
  const result = events(child).find(row => row.type === 'tool/result' && row.data.message.toolCallId === 'historical-unread-shot');
  assert.ok(result?.type === 'tool/result');assert.equal(result.data.message.isError, true);
  assert.equal(captured, 0);assert.equal(prepared, 1, 'historical editing does not prepare the currently displayed page');
});

for (const scenario of ['appears', 'times out', 'read still queued', 'target replaced'] as const) {
  test(`page text wait ${scenario} without moving to another document`, { timeout: 15_000 }, async t => {
    const model = new PageModel();
    model.waitMs = scenario === 'times out' || scenario === 'read still queued' ? 250 : 2500;
    let samples = 0;
    const queued = Promise.withResolvers<void>();
    t.after(() => queued.resolve());
    const h = await setup(t, provider(async request => {
      assert.equal(request.sourceId, source.id);
      assert.equal(request.documentId, source.documentId);
      const result = answer(request, samples === 0 ? VERSION : 'b'.repeat(64));
      if (request.query.kind !== 'find') return result;
      assert.equal(request.query.contentVersion, undefined, 'the new page sample can have new content in the same document');
      if (++samples === 1) {
        if (scenario === 'read still queued') await queued.promise;
        return { ...result, view: { ...result.view, matchCount: 0, matches: [], sections: [], headingPreviews: [] } };
      }
      if (scenario === 'target replaced') throw new NativeChannelError('stale-document');
      return result;
    }), model);
    const { binding } = await h.session();
    await send(binding);
    const result = events(binding).find(event => event.type === 'tool/result');
    assert.ok(result?.type === 'tool/result');
    if (scenario !== 'appears') {
      assert.equal(result.data.message.isError, true);
      const content = JSON.stringify(result.data.message.content);
      assert.match(content, scenario === 'target replaced' ? /stale-document/ : /timeout/);
      assert.doesNotMatch(content, /pageRef|contentVersion/, 'missing confirmation must not return historical references');
      assert.equal(samples, scenario === 'target replaced' ? 2 : 1);
      return;
    }
    assert.equal(result.data.message.isError, false);
    const output = result.data.message.content.find(block => block.type === 'text');
    assert.ok(output?.type === 'text');
    const resultBody = JSON.parse(output.text);
    assert.equal(resultBody.waitStatus, 'matched');
    assert.equal(resultBody.view.matchCount, 1);
    assert.equal(samples, 2);
  });
}

test('heading previews survive Host JSON output and cold recovery, then reuse the canonical section ref', { timeout: 25_000 }, async t => {
  const requests: Parameters<NonNullable<BrowserContextProvider['read']>>[0][] = [];
  const model = new PageModel(); model.preferHeadingPreviews = true;
  const h = await setup(t, provider(async request => {
    requests.push(request); const result = answer(request);
    if (request.query.kind !== 'find') return result;
    return { ...result, view: { ...result.view, matchCount: 21, nextOffset: 20, status: 'partial',
      matches: Array.from({ length: 20 }, (_, offset) => ({ offset, text: 'earlier body Verified', heading: false })),
      headingPreviews: [{ sectionIndex: 0, offset: OFFSET }], headingPreviewsTruncated: false,
      sections: result.view.sections.map(s => ({ ...s, anchor: { fragment: 'verified-title', containingSection: false } })) } };
  }), model);
  const { id, binding } = await h.session(); await send(binding);
  const results = events(binding).filter(e => e.type === 'tool/result');
  assert.equal(results.length, 2); assert.ok(results.every(e => e.type === 'tool/result' && !e.data.message.isError));
  const text = model.calls[1]!.messages.findLast(m => m.role === 'tool')?.content.find(b => b.type === 'text');
  assert.ok(text?.type === 'text'); const data = JSON.parse(text.text);
  assert.deepEqual(data.view.headingPreviews, [{ sectionIndex: 0, offset: OFFSET }]);
  assert.equal(data.view.headingPreviewsTruncated, false);
  assert.equal(data.view.sections.length, 1);
  assert.deepEqual(data.view.sections[0].citation, { url: source.url + '#verified-title', kind: 'heading' });
  assert.equal(data.view.matches.length, 20); assert.equal(data.view.matches[0].heading, false);
  assert.equal(requests[1]!.query.sectionIndex, 0); assert.equal(requests[1]!.query.offset, OFFSET);
  assert.equal(requests[1]!.query.contentVersion, VERSION);
  const bodyText = model.calls[2]!.messages.findLast(m => m.role === 'tool')?.content.find(b => b.type === 'text');
  assert.ok(bodyText?.type === 'text'); const body = JSON.parse(bodyText.text);
  assert.ok(!Object.hasOwn(body.view, 'headingPreviews')); assert.ok(!Object.hasOwn(body.view, 'headingPreviewsTruncated'));
  await h.restart(); const reopened = await h.retain(id);
  await waitFor(reopened.eventSource, () => events(reopened).some(e => e.type === 'tool/result'));
  assert.deepEqual(JSON.parse(JSON.stringify(events(reopened).filter(e => e.type === 'tool/result'))), JSON.parse(JSON.stringify(results)));
  assert.equal(requests.length, 2, 'cold recovery retains formal facts without executing another read');
});

test('official page tools persist body and nearby context through cold Host/Client recovery without reading again', { timeout: 25_000 }, async t => {
  const reads: Parameters<NonNullable<BrowserContextProvider['read']>>[0][] = [];
  const h = await setup(t, provider(async request => { reads.push(request); return answer(request); }));
  const { id, binding } = await h.session(); const requestId = await send(binding);
  assert.equal(reads.length, 2); assert.equal(reads[0]!.sessionId, id); assert.equal(reads[0]!.requestId, requestId);
  assert.equal(reads[0]!.query.contentVersion, undefined); assert.equal(reads[1]!.query.contentVersion, VERSION);
  assert.deepEqual(h.model.calls[0]!.tools?.map(tool => tool.name), ['create_file', 'find_in_page', 'read_page', 'skill']);
  const results = events(binding).filter(e => e.type === 'tool/result'); assert.equal(results.length, 2);
  assert.ok(results.every(e => e.type === 'tool/result' && !e.data.message.isError));
  assert.ok(JSON.stringify(results[1]).includes(TEXT)); assert.ok(JSON.stringify(results[1]).includes('contentVersion'));
  assert.ok(JSON.stringify(h.model.calls[2]!.messages).includes('contextBefore'));
  assert.ok(JSON.stringify(h.model.calls[2]!.messages).includes('15.5.9'));
  await h.restart();
  const reopened = await h.retain(id); await waitFor(reopened.eventSource, () => events(reopened).some(e => e.type === 'tool/result'));
  assert.deepEqual(JSON.parse(JSON.stringify(events(reopened).filter(e => e.type === 'tool/result'))), JSON.parse(JSON.stringify(results)));
  assert.equal(reads.length, 2); assert.equal(h.model.calls.length, 3);
});

test('snapshot references follow the returned result across agents and fresh turns without a live version cache', { timeout: 20_000 }, async t => {
  const requests: Parameters<NonNullable<BrowserContextProvider['read']>>[0][] = [];
  let version = VERSION;
  const h = await setup(t, provider(async request => { requests.push(request); return answer(request, version); }));
  const a = await h.session(), b = await h.session(); await send(a.binding); version = 'b'.repeat(64); await send(b.binding);
  assert.equal(requests[2]!.query.contentVersion, undefined, 'another agent cannot inherit a previous coordinate version');
  (h.model as PageModel).steps.delete(a.id); await send(a.binding, 2);
  assert.equal(requests[4]!.query.contentVersion, undefined, 'fresh user turn acquires a fresh content version');
  assert.equal(requests[5]!.query.contentVersion, version);
});

test('retention preserves a stable early excerpt and never re-admits the active snapshot on each tool step', { timeout: 30_000 }, async t => {
  const model = new PageModel();
  model.resolveModel = async (provider, id) => ({ provider, id, name: 'CONTROLLED', context: { contextWindow: 65536 } });
  const h = await setup(t, provider(async request => answer(request)), model,
    { auto: true, headroomTokens: 16384, maxTokens: 4096, compactionRetries: 0, maxOverflowRetries: 0 });
  const { id, binding } = await h.session();
  for (let turn = 1; turn <= 3; turn++) { (h.model as PageModel).steps.delete(id); await send(binding, turn, `tool-turn-${turn}`); }
  assert.equal(h.model.calls.length, 9);
  const copies = h.model.calls.map(call => call.messages.filter(message => message.content.some(block => block.type === 'text'
    && block.text.includes('x'.repeat(12000)))).length);
  assert.deepEqual(copies, Array(9).fill(1), 'later turns reference the retained source instead of appending a second body');
  const snapshots = events(binding).filter(event => event.type === 'user/message'
    && (event.data.source as { kind: string }).kind === 'runtime-context');
  assert.equal(snapshots.length, 3, 'one original runtime snapshot per user turn, not per tool step');
  const original = h.model.calls[0]!.messages.find(message => (message.source as { kind: string } | undefined)?.kind === 'runtime-context')!;
  assert.deepEqual(h.model.calls[8]!.messages.find(message => message.id === original.id), original, 'stable prefix retains its original message identity and content');
  assert.equal(h.model.calls[8]!.messages.findIndex(message => message.id === original.id), h.model.calls[0]!.messages.findIndex(message => message.id === original.id));
  assert.ok(h.model.calls.every(call => call.purpose !== 'compaction'), 'ordinary bounded history makes no auxiliary call');
  const resolved = await h.host.sessionController.resolveAgent(id); assert.ok('agent' in resolved);
  const meter = h.host.get('tokenMeter') as TokenMeter; const measurement = meter.measure(resolved.agent.session);
  assert.equal(measurement.surfaceTokens, measurement.nodes.reduce((total, node) => total + node.tokens, 0));
  assert.ok(measurement.surfaceTokens < 65536 - 16384, 'deduplicated turns retain headroom without requiring a pressure prune');
});

for (const containingSection of [false, true]) test(`chapter citation preserves source identity and target precision (${containingSection ? 'container' : 'heading'})`, { timeout: 25_000 }, async t => {
  const sourceUrl = 'https://example.test/long?edition=2';
  const fragment = 'part%3A~%3Atext%3D%2F%2Fother.test%2F%E4%B8%AD';
  let reads = 0;
  const p = provider(async request => {
    reads++; const result = answer(request);
    return { ...result, url: sourceUrl, view: { ...result.view, sections: result.view.sections.map(section =>
      ({ ...section, anchor: { fragment, containingSection } })) } };
  });
  p.prepare = async () => ({ status: 'ready', sources: [{ ...source, url: sourceUrl }] });
  const h = await setup(t, p), { id, binding } = await h.session(); await send(binding);
  const results = events(binding).filter(e => e.type === 'tool/result');
  assert.equal(results.length, 2); assert.ok(results.every(e => e.type === 'tool/result' && !e.data.message.isError));
  const text = h.model.calls[2]!.messages.findLast(m => m.role === 'tool')?.content.find(b => b.type === 'text');
  assert.ok(text?.type === 'text');
  const data = JSON.parse(text.text);
  assert.deepEqual(data.view.sections[0].citation, { url: sourceUrl + '#' + fragment,
    kind: containingSection ? 'containing-section' : 'heading' });
  assert.equal(new URL(data.view.sections[0].citation.url).origin, 'https://example.test');
  assert.equal(data.view.sections[0].ref.contentVersion, VERSION);
  assert.equal(data.view.text, TEXT);
  await h.restart(); const reopened = await h.retain(id);
  await waitFor(reopened.eventSource, () => events(reopened).some(e => e.type === 'tool/result'));
  assert.deepEqual(JSON.parse(JSON.stringify(events(reopened).filter(e => e.type === 'tool/result'))), JSON.parse(JSON.stringify(results)));
  assert.equal(reads, 2);
});

for (const suffix of ['#/chapter/42', '#existing-heading']) test(`chapter citation retains an existing source fragment (${suffix})`, { timeout: 20_000 }, async t => {
  const sourceUrl = 'https://example.test/long' + suffix;
  const p = provider(async request => {
    const result = answer(request);
    return { ...result, url: sourceUrl, view: { ...result.view, sections: result.view.sections.map(section =>
      ({ ...section, anchor: { fragment: 'requirements', containingSection: false } })) } };
  });
  p.prepare = async () => ({ status: 'ready', sources: [{ ...source, url: sourceUrl }] });
  const h = await setup(t, p), { binding } = await h.session(); await send(binding);
  const text = h.model.calls[2]!.messages.findLast(m => m.role === 'tool')?.content.find(b => b.type === 'text');
  assert.ok(text?.type === 'text'); const data = JSON.parse(text.text);
  assert.equal(data.url, sourceUrl);
  assert.equal(data.view.sections[0].citation, null);
  assert.equal(data.view.text, TEXT);
});

test('chapter citation keeps an already matching target and falls back without losing evidence', { timeout: 30_000 }, async t => {
  const cases = [
    { url: 'https://example.test/long?edition=2#same', anchor: { fragment: 'same', containingSection: false },
      citation: { url: 'https://example.test/long?edition=2#same', kind: 'heading' } },
    { url: source.url, anchor: null, citation: null },
    { url: 'https://example.test/' + 'x'.repeat(3900), anchor: { fragment: 'z'.repeat(1000), containingSection: false }, citation: null },
  ];
  let current = cases[0]!;
  const p = provider(async request => {
    const result = answer(request);
    return { ...result, url: current.url, view: { ...result.view, sections: result.view.sections.map(section => ({ ...section, anchor: current.anchor })) } };
  });
  p.prepare = async () => ({ status: 'ready', sources: [{ ...source, url: current.url }] });
  const h = await setup(t, p);
  for (const example of cases) {
    current = example;
    const { binding } = await h.session(); await send(binding);
    const text = h.model.calls.at(-1)!.messages.findLast(m => m.role === 'tool')?.content.find(b => b.type === 'text');
    assert.ok(text?.type === 'text'); const data = JSON.parse(text.text);
    assert.equal(data.url, example.url);
    assert.deepEqual(data.view.sections[0].citation, example.citation);
    assert.equal(data.view.text, TEXT);
    assert.ok(events(binding).filter(e => e.type === 'tool/result').every(e => e.type === 'tool/result' && !e.data.message.isError));
  }
});

test('unshared, unavailable native capability and invented sources never reach the page provider', { timeout: 20_000 }, async t => {
  for (const kind of ['unshared', 'unsupported', 'wrong-source'] as const) {
    let calls = 0; const model = new PageModel();
    if (kind === 'wrong-source') model.sourceId = 'not-in-this-turn';
    const p = provider(async request => { calls++; return answer(request); });
    if (kind === 'unshared') p.prepare = async () => ({ status: 'not-shared', sources: [] });
    if (kind === 'unsupported') p.readAvailable = () => false;
    const h = await setup(t, p, model), { binding } = await h.session(); await send(binding);
    assert.equal(calls, 0); assert.equal(events(binding).filter(e => e.type === 'tool/result' && e.data.message.isError).length, 2);
  }
});

test('a workspace tab used as a Source remains denied but the model receives a separate lookup', {timeout:20_000}, async t=>{
  let reads=0;
  const calls:string[]=[];
  const model=new PageModel();model.sourceId='tab-10';
  const p=provider(async request=>{reads++;return answer(request);});
  p.workspaceAvailable=()=>true;
  p.workspaceControl=async()=>({version:1,operation:'control',epoch:'one',phase:'assistant'});
  p.workspace=async(_,q)=>{
    calls.push(q.operation);
    return {version:1,operation:'list',selectionStamp:'active',pages:[
      {targetId:'tab-10',targetStamp:'page-stamp',documentId:'doc',title:'Product',url:'https://example.test/product'}]};
  };
  const h=await setup(t,p,model),{binding}=await h.session();await send(binding);
  const receipt=model.calls[1]!.messages.findLast(m=>m.role==='tool');
  assert.ok(receipt?.role==='tool'&&receipt.isError);
  const text=receipt.content.find(b=>b.type==='text')?.text;
  assert.ok(text);
  assert.deepEqual(JSON.parse(text.split('\n').at(-1)!),{readCompleted:false,alternative:{tool:'browser_workspace',
    arguments:{operation:'read',target_id:'tab-10',target_stamp:'page-stamp',query:{kind:'find',offset:0,text:'Verified',headingsOnly:true}}}});
  assert.equal(reads,0);assert.deepEqual(calls,['list']);
});

test('official cancellation aborts supplementary I/O and does not resume generation', { timeout: 15_000 }, async t => {
  const entered = Promise.withResolvers<void>(); let aborted = false;
  const h = await setup(t, provider(async request => {
    entered.resolve(); try { await delay(60000, undefined, { signal: request.signal }); } catch (error) { aborted = request.signal.aborted; throw error; }
    return answer(request);
  }));
  const { binding } = await h.session(), text = 'hold page read';
  const submission = binding.session.beginSubmission({ mode: 'queue', text, attachments: [] });
  await binding.session.prompt([{ type: 'text', text }], 'queue', undefined, submission.requestId); await entered.promise;
  assert.equal((await binding.session.cancel()).ok, true);
  await waitFor(binding.eventSource, () => events(binding).some(e => e.type === 'turn/end' && e.data.reason.kind === 'aborted'));
  assert.equal(aborted, true); assert.equal(h.model.calls.length, 1);
});

test('cancelling a page wait aborts its active read without advancing the model', { timeout: 15_000 }, async t => {
  const model = new PageModel();
  model.waitMs = 5000;
  const entered = Promise.withResolvers<void>();
  let samples = 0, aborted = false;
  const h = await setup(t, provider(async request => {
    samples++;
    entered.resolve();
    try { await delay(5000, undefined, { signal: request.signal }); }
    catch (error) { aborted = request.signal.aborted; throw error; }
    return answer(request);
  }), model);
  const { binding } = await h.session(), text = 'Wait for a page update';
  const submission = binding.session.beginSubmission({ mode: 'queue', text, attachments: [] });
  assert.equal((await binding.session.prompt([{ type: 'text', text }], 'queue', undefined, submission.requestId)).ok, true);
  await entered.promise;
  assert.equal((await binding.session.cancel()).ok, true);
  await waitFor(binding.eventSource, () => events(binding).some(e => e.type === 'turn/end' && e.data.reason.kind === 'aborted'));
  assert.equal(aborted, true);
  assert.equal(samples, 1);
  assert.equal(model.calls.length, 1);
});

test('a short page and ordinary answer keep their direct input path and never perform supplementary I/O', { timeout: 15_000 }, async t => {
  let reads = 0;
  const h = await setup(t, { async prepare() { return { status: 'ready', sources: [{ ...source, text: '短页：合计42元', truncated: false }] }; },
    async read(request) { reads++; return answer(request); } }, new FixtureModel());
  const { binding } = await h.session(); await send(binding);
  assert.equal(reads, 0); assert.equal(h.model.calls.length, 1);
  assert.ok(JSON.stringify(h.model.calls[0]!.messages).includes('短页：合计42元'));
});

test('sharing a long page does not cause supplementary I/O or extra model requests for ordinary chat', { timeout: 15_000 }, async t => {
  let reads = 0;
  const h = await setup(t, provider(async request => { reads++; return answer(request); }), new FixtureModel());
  const { binding } = await h.session();
  for (const [index, text] of ['你好', '17×8只给结果', '请写一句生日祝福'].entries()) {
    await send(binding, index + 1, text);
    assert.equal(reads, 0); assert.equal(h.model.calls.length, index + 1);
  }
  assert.ok(JSON.stringify(h.model.calls[0]!.messages).includes(source.text.slice(0, 12_000)));
});

for (const completed of [true, false]) {
  test(`legacy ${completed ? 'completed' : 'interrupted'} tool history survives cold continuation without replaying a bare offset`, { timeout: 25_000 }, async t => {
    let reads = 0; const model = new LegacyRetryModel();
    const h = await setup(t, provider(async request => { reads++; return answer(request); }), model);
    const { id } = await h.session(); const session = h.host.sessions.get(id)!;
    session.append('turn/start', { turn: 1 }); session.append('step/start', { turn: 1, step: 1 });
    session.append('user/message', createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'OLD QUESTION' }] }), { surfaceOp: 'append' });
    const callId = ToolCallId('legacy-offset-call'), argumentsText = JSON.stringify({ source_id: 'A', offset: OFFSET });
    session.append('assistant/message', { turn: 1, step: 1, stream: [], message: createAssistantMessage({
      source: { provider: 'fixture-only', model: 'fixture' }, content: [{ type: 'tool-call', id: callId, name: 'read_page', arguments: argumentsText }],
    }) }, { surfaceOp: 'append' });
    const call = session.append('tool/call', { turn: 1, step: 1, callId, name: 'read_page', arguments: argumentsText });
    if (completed) {
      session.append('tool/result', { turn: 1, step: 1, message: createToolResultMessage({ callId, isError: false,
        content: [{ type: 'text', text: 'LEGACY HISTORICAL EVIDENCE' }] }) }, { surfaceOp: 'append', sourceEventSeqs: [call.seq] });
      session.append('step/end', { turn: 1, step: 1 }); session.append('turn/end', { turn: 1, reason: { kind: 'completed' } });
    }
    await h.restart(); const reopened = await h.retain(id);
    assert.equal(reads, 0); assert.equal(model.calls.length, 0, 'restoring old calls does not execute a new read or model request');
    await send(reopened, 2, 'Continue with current evidence');
    assert.equal(reads, 2, 'old naked offset fails before I/O; only fresh find + bound read run');
    const oldCall = events(reopened).find(e => e.type === 'tool/call' && e.data.callId === callId);
    assert.ok(oldCall?.type === 'tool/call'); assert.equal(oldCall.data.arguments, argumentsText, 'history is not rewritten to current arguments');
    const input = JSON.stringify(model.calls[0]!.messages);
    assert.ok(input.includes(argumentsText.replaceAll('"', '\\"')));
    if (completed) assert.ok(input.includes('LEGACY HISTORICAL EVIDENCE'));
    else assert.ok(events(reopened).some(e => e.type === 'tool/result' && e.data.message.source.callId === callId && e.data.message.isError), 'official repair marks interrupted historical work');
    assert.ok(events(reopened).some(e => e.type === 'tool/result' && e.data.message.source.callId === 'migration-1' && e.data.message.isError));
    assert.ok(JSON.stringify(model.calls[3]!.messages).includes(TEXT), 'fresh evidence reaches the actual next model input');
  });
}

for (const outline of [false, true]) {
  test(`${outline ? 'empty outline' : 'zero literal matches'} retains a snapshot-bound way to read an unstructured page`, { timeout: 15_000 }, async t => {
    const model = new PageModel(); if (outline) model.query = undefined;
    const requests: Parameters<NonNullable<BrowserContextProvider['read']>>[0][] = [];
    const body = 'Unstructured HTML evidence: sum=42; 条件=工作日';
    const h = await setup(t, provider(async request => {
      requests.push(request); const reading = request.query.kind === 'read', end = Buffer.byteLength(body);
      return { sourceId: request.sourceId, documentId: request.documentId, title: source.title, url: source.url, capturedAt: source.capturedAt,
        view: { contentVersion: VERSION, totalBytes: end, scanTruncated: false, offset: 0, endOffset: end, nextOffset: null,
          text: reading ? body : '', matchCount: 0, matches: [], sections: [], nextSectionIndex: null, status: 'complete',
          ...request.query.kind === 'find' ? { headingPreviews: [], headingPreviewsTruncated: false } : {} } };
    }), model);
    const { binding } = await h.session(); await send(binding);
    assert.equal(requests.length, 2); assert.equal(requests[0]!.query.kind, outline ? 'outline' : 'find');
    assert.equal(requests[1]!.query.kind, 'read'); assert.equal(requests[1]!.query.offset, 0);
    assert.equal(requests[1]!.query.contentVersion, VERSION);
    assert.ok(JSON.stringify(model.calls[2]!.messages).includes(body));
    assert.equal(events(binding).filter(e => e.type === 'tool/result' && e.data.message.isError).length, 0);
  });
}

for (const kind of ['stale-document', 'acquisition', 'invalid-result'] as const) {
  test(`formal tool errors preserve ${kind} without turning failure into empty evidence`, { timeout: 15_000 }, async t => {
    const h = await setup(t, provider(async request => {
      if (kind === 'stale-document') throw new NativeChannelError(kind);
      if (kind === 'acquisition') throw new Error('PRIVATE_TRANSPORT_DETAIL');
      const value = answer(request); return { ...value, view: { ...value.view, endOffset: -1 } };
    }));
    const { binding } = await h.session(); await send(binding);
    const results = events(binding).filter(e => e.type === 'tool/result');
    assert.equal(results.length, 2); assert.ok(results.every(e => e.type === 'tool/result' && e.data.message.isError));
    const expected = kind === 'acquisition' ? 'read-failed' : kind;
    assert.ok(JSON.stringify(results[0]).includes(expected));
    assert.ok(!JSON.stringify(results).includes('PRIVATE_TRANSPORT_DETAIL'));
    assert.ok(JSON.stringify(h.model.calls[1]!.messages).includes(expected), 'failure category reaches the next real Host model input');
  });
}

test('unsupported page preparation remains explicit through history and edits while ordinary chat and later reading recover', { timeout: 30_000 }, async t => {
  const { createNativeFixture } = await import('./support/native.ts');
  const native = createNativeFixture(); t.after(() => native.close());
  const model = new FixtureModel(), h = await setup(t, native.browser, model);
  native.browser.configureSessions({ async createSession() { return (await h.host.sessionController.create({})).sessionId; }, async verifySession() {} });
  native.addTab({ tabId: 'A', text: 'REAL-BODY-ONLY-AFTER-RECOVERY' });
  const surface = await native.open(), state = await native.browser.state(surface.id);
  const sessionId = state.sessionId! as SessionId;
  let binding = await h.retain(sessionId);
  const post = async (text: string, turn: number) => {
    const sub = binding.session.beginSubmission({ mode: 'queue', text, attachments: [] });
    const live = await native.browser.state(surface.id);
    await native.browser.bindPrompt(surface.id, state.sessionId!, sub.requestId, live.selectionKey!);
    assert.equal((await binding.session.prompt([{ type: 'text', text }], 'queue', undefined, sub.requestId)).ok, true);
    await waitFor(binding.eventSource, () => events(binding).some(e => e.type === 'turn/end' && e.data.turn === turn && e.data.reason.kind === 'completed'));
    await waitFor(binding.session, s => !s.running);
  };
  native.failNextRead('unsupported-page'); await post('你好', 1);
  assert.equal(model.calls.length, 1);
  assert.ok(model.calls[0]!.messages.some(m => m.content.some(b => b.type === 'text' && b.text.includes('"preparationError":"unsupported-page"'))));
  assert.ok(!JSON.stringify(model.calls[0]!.messages).includes('REAL-BODY-ONLY-AFTER-RECOVERY'));
  const original = JSON.stringify(events(binding)); assert.ok(original.includes('unsupported-page'));
  const reads = native.requests.filter(p => p.method === 'context/read').length;
  await h.restart(); binding = await h.retain(sessionId);
  assert.equal(model.calls.length, 1); assert.equal(native.requests.filter(p => p.method === 'context/read').length, reads);
  assert.equal(JSON.stringify(events(binding)), original, 'the failure is a durable fact, not a fabricated successful source');
  const question = events(binding).find(e => e.type === 'user/message' && e.data.source.kind === 'user');
  assert.ok(question?.type === 'user/message');
  const childId = await editQuestion(h.host, sessionId, { actionId: 'unsupported-edit', messageId: question.data.id, text: '你好，换个问候' }, AbortSignal.timeout(5000));
  const child = await h.retain(childId);
  await waitFor(child.eventSource, () => events(child).some(e => e.type === 'turn/end' && e.data.reason.kind === 'completed'));
  await waitFor(child.session, s => !s.running);
  assert.equal(model.calls.length, 2);
  assert.ok(model.calls[1]!.messages.some(m => m.content.some(b => b.type === 'text' && b.text.includes('"preparationError":"unsupported-page"'))));
  assert.equal(native.requests.filter(p => p.method === 'context/read').length, reads, 'editing uses the original failure fact, not current-page preparation');
  const childEvents = JSON.stringify(events(child));
  await h.restart(); const restoredChild = await h.retain(childId);
  assert.equal(JSON.stringify(events(restoredChild)), childEvents);
  assert.equal(model.calls.length, 2); assert.equal(native.requests.filter(p => p.method === 'context/read').length, reads);
  binding = await h.retain(sessionId);
  await post('17×8', 2);
  assert.equal(model.calls.length, 3); assert.ok(JSON.stringify(model.calls[2]!.messages).includes('REAL-BODY-ONLY-AFTER-RECOVERY'));
});
