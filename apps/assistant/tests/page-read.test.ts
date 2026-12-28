import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { createNativeFixture } from './support/native.ts';
import type { BrowserContextPreparation } from '../src/host/browser-context.ts';
import { parseBrowserPageReference, parseBrowserPageView, type BrowserPageQuery, type BrowserPageReadRequest, type BrowserPageView } from '../src/browser/page-read.ts';

const BODY = 'DEEP-UNIQUE-EVIDENCE 中文🧭';
const OFFSET = 100_000;
const VERSION = 'a'.repeat(64);

test('snapshot references preserve the selected document and version without carrying authority', () => {
  const reference = { documentId: 'actual-document', contentVersion: VERSION, offset: 12000, sectionIndex: 3 };
  const parsed = parseBrowserPageReference(reference);
  assert.deepEqual(parsed, reference); assert.notEqual(parsed, reference); assert.ok(Object.isFrozen(parsed));
  assert.equal(parseBrowserPageReference({ documentId: 'actual-document', contentVersion: VERSION, offset: 0 }).sectionIndex, undefined);
  for (const patch of [{ documentId: '' }, { documentId: '\ud800' }, { contentVersion: 'old-position' },
    { offset: -1 }, { offset: 4 * 1024 * 1024 + 1 }, { sectionIndex: -1 }, { sectionIndex: 100000 },
    { sectionIndex: undefined }, { authorized: true }, { sessionId: 'other-session' }]) {
    assert.throws(() => parseBrowserPageReference({ ...reference, ...patch }));
  }
});
const view = (query: BrowserPageQuery, version = VERSION): BrowserPageView => ({ contentVersion: version,
  totalBytes: OFFSET + Buffer.byteLength(BODY), scanTruncated: false, offset: query.offset,
  endOffset: OFFSET + Buffer.byteLength(BODY), nextOffset: null,
  text: query.kind === 'read' ? BODY : '', matchCount: query.kind === 'find' ? 1 : 0,
  matches: query.kind === 'find' ? [{ offset: OFFSET, text: BODY, heading: true }] : [],
  sections: [], nextSectionIndex: null, status: query.kind === 'read' ? 'partial' : 'complete',
  ...query.kind === 'find' ? { headingPreviews: [], headingPreviewsTruncated: false } : {} });

test('an older native surface never advertises supplementary reading support', async t => {
  const native = createNativeFixture(); t.after(() => native.close());
  native.browser.configureSessions({ async createSession() { return 'old-native-chat'; }, async verifySession() {} });
  const surface = await native.open(), state = await native.browser.state(surface.id);
  const request = { sessionId: state.sessionId!, requestId: 'old-request', signal: AbortSignal.timeout(5000) } as BrowserContextPreparation;
  await native.browser.bindPrompt(surface.id, request.sessionId, request.requestId, state.selectionKey!);
  await native.browser.prepare(request);
  assert.equal(native.browser.pageToolsAvailable(request.sessionId), false);
  assert.equal(native.browser.readAvailable(request), false);
});

for (const pageReadVersion of [null, 1, 2, 3]) test(`legacy read capability ${pageReadVersion ?? 'boolean only'} cannot advertise the new contract; ordinary page preparation still works`, async t => {
  let queryReads = 0;
  const native = createNativeFixture({ pageReadVersion, pageReply: () => { queryReads++; throw new Error('must not call'); } });
  t.after(() => native.close());
  native.browser.configureSessions({ async createSession() { return 'legacy-contract-chat'; }, async verifySession() {} });
  native.addTab({ tabId: 'legacy-A', text: 'Ordinary shared-page evidence still available' });
  const surface = await native.open(), state = await native.browser.state(surface.id);
  const request = { sessionId: state.sessionId!, requestId: 'legacy-contract-request', signal: AbortSignal.timeout(5000) } as BrowserContextPreparation;
  await native.browser.bindPrompt(surface.id, request.sessionId, request.requestId, state.selectionKey!);
  const context = await native.browser.prepare(request);
  assert.equal(context.sources[0]?.text, 'Ordinary shared-page evidence still available');
  assert.equal(native.browser.pageToolsAvailable(request.sessionId), false);
  assert.equal(native.browser.readAvailable(request), false); assert.equal(queryReads, 0);
});

async function setup(t: TestContext, timeoutMs?: number) {
  let contentVersion = VERSION;
  const native = createNativeFixture({ timeoutMs, pageReply: payload => {
    const page = view(payload.query, contentVersion); return { text: page.text, page };
  } });
  t.after(() => native.close()); let count = 0;
  native.browser.configureSessions({ async createSession() { return `page-chat-${++count}`; }, async verifySession() {} });
  native.addTab({ tabId: 'A', text: 'SHORT-PREFIX-ONLY', truncated: true });
  const surface = await native.open(); const state = await native.browser.state(surface.id);
  const sessionId = state.sessionId!, requestId = 'page-request';
  await native.browser.bindPrompt(surface.id, sessionId, requestId, state.selectionKey!);
  await native.browser.prepare({ sessionId, requestId, signal: AbortSignal.timeout(5000) } as BrowserContextPreparation);
  const request = (query: BrowserPageQuery, signal = AbortSignal.timeout(5000)): BrowserPageReadRequest => ({
    sessionId, requestId, sourceId: 'A', documentId: state.document!.documentId, query, signal,
  });
  return { native, surface, state, request, changeContent() { contentVersion = 'b'.repeat(64); } };
}

test('native supplementary reads use the frozen request and document; only the selected source crosses the channel', async t => {
  const h = await setup(t), before = h.native.requests.filter(row => row.method === 'context/read').length;
  const found = await h.native.browser.read(h.request({ kind: 'find', offset: 0, text: 'DEEP-UNIQUE' }));
  assert.equal(found.view.matches[0]!.offset, OFFSET);
  const read = await h.native.browser.read(h.request({ kind: 'read', offset: OFFSET, contentVersion: found.view.contentVersion }));
  assert.equal(read.view.text, BODY);
  assert.equal(h.native.requests.filter(row => row.method === 'context/read').length, before + 2);
  for (const change of [{ sourceId: 'unshared' }, { documentId: 'wrong-document' }, { requestId: 'unknown-request' }, { sessionId: 'other-cid' }]) {
    await assert.rejects(h.native.browser.read({ ...h.request({ kind: 'read', offset: OFFSET }), ...change }));
  }
  assert.equal(h.native.requests.filter(row => row.method === 'context/read').length, before + 2, 'denied reads do not reach native text extraction');
  h.changeContent(); await assert.rejects(h.native.browser.read(h.request({ kind: 'read', offset: OFFSET, contentVersion: VERSION })));
});

async function linkedReadSetup(t: TestContext) {
  const native = createNativeFixture({ linkedReadSupported: true, pageReply: payload => {
    const page = view(payload.query);
    return { text: page.text, page };
  } });
  t.after(() => native.close());
  const sessionId = 'origin-conversation';
  native.browser.configureSessions({
    async createSession() { assert.fail('Every fixture tab has a conversation'); }, async verifySession() {},
  });
  const url = 'https://example.test/identical';
  native.addTab({ tabId: 'A', windowId: 'window-A', url, bindingSessionId: sessionId, sharedSessionIds: [sessionId], text: 'LOCAL-A' });
  native.addTab({ tabId: 'B', windowId: 'window-B', url, bindingSessionId: 'own-B', sharedSessionIds: [sessionId], text: 'REMOTE-B' });
  native.addTab({ tabId: 'C', windowId: 'window-B', url, bindingSessionId: 'own-C', text: 'PRIVATE-C' });
  native.addTab({ tabId: 'E', windowId: 'window-B', url, bindingSessionId: 'own-E', sharedSessionIds: [sessionId], text: 'REMOTE-E' });
  native.addTab({ tabId: 'D', windowId: 'window-D', url, bindingSessionId: sessionId, sharedSessionIds: [sessionId], text: 'UNSELECTED-D' });
  const a = await native.open('surface-A', 'window-A');
  const b = await native.open('surface-B', 'window-B');
  const d = await native.open('surface-D', 'window-D');
  const state = await native.browser.state(a.id);
  await native.browser.state(b.id);
  await native.browser.state(d.id);
  const choices = async () => (await native.browser.linkedReadChoices(a.id, sessionId, state.selectionKey!, AbortSignal.timeout(5000)))
    .map(({ title: _title, ...choice }) => choice);
  const offered = await choices();
  const selected = offered.find(choice => choice.tabId === 'B')!;
  const lifetime = new AbortController();
  const origin = { id: 'origin-view', signal: lifetime.signal };
  const request = (requestId: string) => ({ sessionId, requestId, signal: AbortSignal.timeout(5000) }) as BrowserContextPreparation;
  const bind = (requestId: string, sources: readonly typeof selected[] = [selected]) =>
    native.browser.bindPrompt(a.id, sessionId, requestId, state.selectionKey!, false, origin, sources);
  const read = (requestId: string) => native.browser.read({ ...request(requestId), sourceId: 'B', documentId: selected.documentId,
    query: { kind: 'find', offset: 0, text: 'DEEP-UNIQUE' } });
  return { native, a, b, d, state, selected, offered, choices, origin, lifetime, request, bind, read };
}

test('cross-window text and supplementary queries stay on the exact source selected for a request', async t => {
  const h = await linkedReadSetup(t);
  await h.bind('ordinary', []);
  const ordinary = await h.native.browser.prepare(h.request('ordinary'));
  assert.deepEqual(ordinary.sources.map(row => row.text), ['LOCAL-A']);
  assert.ok(!h.native.requests.some(row => row.method === 'context/read-linked'));
  await assert.rejects(h.bind('wrong-window', [{ ...h.selected, windowId: h.a.windowId }]), /scope-mismatch/);
  await assert.rejects(h.bind('unshared', [{ ...h.selected, tabId: 'C', documentId: 'document-C' }]), /not-shared/);
  const beforeBinding = h.native.requests.length;
  await h.bind('chosen-B');
  const bindingRequests = h.native.requests.slice(beforeBinding);
  const originRefresh = bindingRequests.findLastIndex(row => row.method === 'context/catalog' && row.payload.contextId === h.a.contextId);
  const nativeProof = bindingRequests.findIndex(row => row.method === 'context/read-linked-scope');
  assert.ok(originRefresh >= 0 && nativeProof > originRefresh, 'The Native proof must see revocations during the final origin refresh.');
  await assert.rejects(h.bind('chosen-B', [{ ...h.selected, windowId: h.d.windowId, tabId: 'D', documentId: 'document-D' }]), /stale-document/);
  const request = h.request('chosen-B');
  const context = await h.native.browser.prepare(request);
  assert.deepEqual(context.sources.map(row => [row.id, row.text]), [['A', 'LOCAL-A']]);
  assert.deepEqual(context.linkedSources, [{ id: 'B', documentId: h.selected.documentId, title: '页面 B', url: h.selected.url }]);
  assert.ok(!h.native.requests.some(row => row.method === 'context/read-linked'));
  const query = { ...request, sourceId: 'B', documentId: 'document-B', query: { kind: 'find', offset: 0, text: 'DEEP-UNIQUE' } as const };
  const result = await h.native.browser.read(query);
  assert.equal(result.view.matches[0]!.offset, OFFSET);
  await assert.rejects(h.native.browser.read({ ...query, sourceId: 'D', documentId: 'document-D' }));
  const reads = h.native.requests.filter(row => row.method === 'context/read-linked');
  assert.deepEqual(reads.map(row => [row.payload.originSurfaceId, row.payload.originTabId, row.payload.contextId, row.payload.requestId, row.payload.document.tabId]),
    [[h.a.id, 'A', h.b.contextId, request.requestId, 'B']]);
  const confirmations = h.native.requests.filter(row => row.method === 'context/read-linked-scope' && row.payload.expected);
  const originStamp = confirmations[0]!.payload.expected.originStamp;
  assert.ok(typeof originStamp === 'string' && originStamp.length);
  assert.ok(reads.every(row => row.payload.originStamp === originStamp));
  assert.equal((await h.native.browser.state(h.b.id)).sessionId, 'own-B');
});

test('selecting a linked source cannot follow a same-document URL change before send', async t => {
  const h = await linkedReadSetup(t);
  h.native.navigate('B', { documentId: h.selected.documentId, url: h.selected.url + '#updated' }, h.b.windowId);
  await assert.rejects(h.bind('old-page'), /not-shared/);
  assert.ok(!h.native.requests.some(row => row.method === 'context/read-linked'));
});

test('navigation preserves the shared tab but requires a fresh linked choice for its current document', async t => {
  const h = await linkedReadSetup(t);
  const before = h.native.requests.filter(row => row.method === 'context/pins' && row.payload.contextId === h.b.contextId).length;
  await h.bind('before-target-navigation');
  const { url, documentId } = h.selected;
  h.native.navigate('B', { url: `${url}#other`, documentId }, h.b.windowId);
  h.native.navigate('B', { url, documentId }, h.b.windowId);
  const restored = (await h.choices()).find(choice => choice.tabId === 'B')!;
  assert.equal(restored.url, url);
  assert.equal(restored.documentId, documentId);
  assert.equal(restored.targetRevision, h.selected.targetRevision);
  assert.notEqual(restored.targetStamp, h.selected.targetStamp);
  await assert.rejects(h.bind('stale-picker-choice'), /stale-document/);
  await assert.rejects(h.read('before-target-navigation'), /stale-document/);
  assert.ok(!h.native.requests.some(row => row.method === 'context/read-linked'));

  h.native.navigate('B', { url: `${url}?new-page` }, h.b.windowId);
  const choices = await h.choices();
  const current = choices.find(choice => choice.tabId === 'B')!;
  assert.notEqual(current.documentId, documentId);
  assert.ok(choices.some(choice => choice.tabId === 'E'), 'the same-window neighbor is still available');
  await h.bind('fresh-picker-choice', [current]);
  const result = await h.native.browser.read({ ...h.request('fresh-picker-choice'), sourceId: 'B', documentId: current.documentId,
    query: { kind: 'find', offset: 0, text: 'DEEP-UNIQUE' } });
  assert.equal(result.view.matches[0]?.text, BODY);
  assert.equal(h.native.requests.filter(row => row.method === 'context/pins' && row.payload.contextId === h.b.contextId).length, before);
});

test('a reopened sidebar cannot reuse its old extraction proof', async t => {
  const h = await linkedReadSetup(t);
  await h.bind('before-hide');
  h.native.setSurfaceVisible(h.a.id, false);
  h.native.setSurfaceVisible(h.a.id, true);
  const local = await h.native.browser.prepare(h.request('before-hide'));
  assert.deepEqual(local.sources.map(source => source.text), ['LOCAL-A']);
  await assert.rejects(h.read('before-hide'), /stale-document/);
  const checks = h.native.requests.filter(row => row.method === 'context/read-linked-scope' && row.payload.requestId === 'before-hide');
  assert.equal(checks.length, 2);
  assert.ok(!h.native.requests.some(row => row.method === 'context/read-linked'), 'The old read never starts extraction.');

  await h.bind('after-reopen');
  const fresh = await h.native.browser.prepare(h.request('after-reopen'));
  assert.deepEqual(fresh.sources.map(source => source.text), ['LOCAL-A']);
  assert.equal((await h.read('after-reopen')).view.matches[0]?.text, BODY);
  const reads = h.native.requests.filter(row => row.method === 'context/read-linked');
  assert.deepEqual(reads.map(row => row.payload.requestId), ['after-reopen']);
  assert.notEqual(reads[0]!.payload.originStamp, checks[1]!.payload.expected.originStamp);
});

test('a linked batch checks two selected documents together without repinning any remote grants', async t => {
  const h = await linkedReadSetup(t);
  const remotePins = () => h.native.requests.filter(row => row.method === 'context/pins' && row.payload.contextId === h.b.contextId).length;
  const before = remotePins();
  await h.bind('two-linked-pages', [h.selected, h.offered.find(choice => choice.tabId === 'E')!]);
  const context = await h.native.browser.prepare(h.request('two-linked-pages'));
  assert.deepEqual(context.sources.map(source => source.text), ['LOCAL-A']);
  assert.deepEqual(context.linkedSources?.map(source => source.id), ['B', 'E']);
  await h.read('two-linked-pages');
  assert.equal(remotePins(), before);
  const checks = h.native.requests.filter(row => row.method === 'context/read-linked-scope' && row.payload.requestId === 'two-linked-pages');
  assert.deepEqual(checks.map(row => row.payload.sources.map((source: { document: { tabId: string } }) => source.document.tabId)),
    [['B', 'E'], ['B', 'E'], ['B', 'E']]);
  assert.ok(!checks[0]!.payload.expected && checks[1]!.payload.expected && checks[2]!.payload.expected);
});

for (const side of ['origin', 'target'] as const) test(`cross-window text arriving after ${side} closure cannot reach either request`, async t => {
  const h = await linkedReadSetup(t);
  await h.bind('closed');
  await h.native.browser.prepare(h.request('closed'));
  const gate = h.native.pauseNextLinkedReadReply();
  t.after(() => gate.resume());
  const rejected = assert.rejects(h.read('closed'), /service-lost|unavailable/);
  await gate.entered;
  if (side === 'origin') h.native.closeSurface(h.a.id);
  else h.native.closeContext(h.b.windowId);
  await rejected;
  gate.resume();
  const current = await h.native.browser.state(h.d.id);
  await h.native.browser.bindPrompt(h.d.id, current.sessionId!, 'still-live', current.selectionKey!);
  const live = await h.native.browser.prepare(h.request('still-live'));
  assert.deepEqual(live.sources.map(source => source.text), ['UNSELECTED-D']);
});

test('a prepared linked query cannot deliver text after its grant is revoked and restored', async t => {
  const h = await linkedReadSetup(t);
  await h.bind('regrant');
  const request = h.request('regrant');
  await h.native.browser.prepare(request);
  const gate = h.native.pauseNextLinkedScope();
  t.after(() => gate.resume());
  const read = h.native.browser.read({ ...request, sourceId: 'B', documentId: 'document-B',
    query: { kind: 'find', offset: 0, text: 'DEEP-UNIQUE' } });
  const rejected = assert.rejects(read, /stale-document/);
  await gate.entered;
  // Native revoke and regrant have restored the original membership, so only
  // the authority epoch differs. No local source or content identity changes.
  h.native.contexts.get(h.b.windowId)!.grants.get(request.sessionId)!.revision += 2;
  gate.resume();
  await rejected;
});

for (const change of ['regranted-other-window', 'reopened-origin'] as const) test(`the full remote source proof rejects an in-flight read after ${change}`, async t => {
  const h = await linkedReadSetup(t);
  const request = h.request(change);
  await h.bind(change, [h.selected, h.offered.find(choice => choice.tabId === 'D')!]);
  await h.native.browser.prepare(request);
  const gate = h.native.pauseNextLinkedReadReply();
  t.after(() => gate.resume());
  const rejected = assert.rejects(h.read(change), /stale-document/);
  await gate.entered;
  assert.deepEqual(h.native.requests.filter(row => row.method === 'context/read-linked').map(row => row.payload.document.tabId), ['B']);
  if (change === 'regranted-other-window') {
    h.native.contexts.get(h.d.windowId)!.grants.get(request.sessionId)!.revision += 2;
  } else {
    h.native.setSurfaceVisible(h.a.id, false);
    h.native.setSurfaceVisible(h.a.id, true);
  }
  gate.resume();
  await rejected;
  await h.bind('new-request', [(await h.choices()).find(choice => choice.tabId === 'B')!]);
  const fresh = await h.native.browser.prepare(h.request('new-request'));
  assert.deepEqual(fresh.sources.map(source => source.text), ['LOCAL-A']);
  assert.equal((await h.read('new-request')).view.matches[0]?.text, BODY);
});

test('native permission epochs fence a revoke/regrant hidden by catalog coalescing', async t => {
  const h = await setup(t); const context = [...h.native.contexts.values()][0]!;
  // Same final catalog, newer native permission grant: no changed() signal for the Host to rely on.
  context.grants.get(h.state.sessionId!)!.revision += 2;
  const before = h.native.requests.filter(row => row.method === 'context/read').length;
  await assert.rejects(h.native.browser.read(h.request({ kind: 'read', offset: OFFSET })), /stale-document/);
  assert.equal(h.native.requests.filter(row => row.method === 'context/read').length, before);
});

for (const change of ['navigate', 'unshare', 'regrant', 'close', 'new-share', 'window-close', 'stop'] as const) {
  test(`supplementary read cannot survive ${change}`, async t => {
    const h = await setup(t); const gate = h.native.pauseNextRead(); const stop = new AbortController();
    const pending = h.native.browser.read(h.request({ kind: 'read', offset: OFFSET }, stop.signal));
    const rejected = assert.rejects(pending); await gate.entered;
    if (change === 'navigate') h.native.navigate('A', { text: 'OTHER-DOCUMENT' });
    if (change === 'unshare' || change === 'regrant') {
      await h.native.browser.share(h.surface.id, h.state.sessionId!, 'A', false, h.state.selectionKey!);
      if (change === 'regrant') await h.native.browser.share(h.surface.id, h.state.sessionId!, 'A', true, h.state.selectionKey!);
    }
    if (change === 'close') h.native.closeTab('A');
    if (change === 'new-share') {
      h.native.addTab({ tabId: 'B' });
      await h.native.browser.share(h.surface.id, h.state.sessionId!, 'B', true, h.state.selectionKey!);
    }
    if (change === 'window-close') h.native.closeContext();
    if (change === 'stop') stop.abort(new Error('user-stop'));
    gate.resume(); await rejected;
  });
}

test('page view validation rejects hidden omissions, wrong heading matches, versions and impossible byte ranges', () => {
  const query: BrowserPageQuery = { kind: 'find', offset: 0, text: 'DEEP', headingsOnly: true };
  const valid = view(query); assert.deepEqual(parseBrowserPageView(valid, query), valid);
  for (const patch of [{ matchCount: 21 }, { nextOffset: 1 }, { matches: [{ ...valid.matches[0], heading: false }] },
    { totalBytes: 8_000_000 }, { offset: 1 }, { matches: [] }, { contentVersion: 'bad' }, { text: 'UNDECLARED' }]) {
    assert.throws(() => parseBrowserPageView({ ...valid, ...patch }, query));
  }
  const read: BrowserPageQuery = { kind: 'read', offset: OFFSET, contentVersion: VERSION };
  assert.throws(() => parseBrowserPageView({ ...view(read), nextOffset: OFFSET }, read));
  assert.throws(() => parseBrowserPageView(view(read, 'b'.repeat(64)), read));
});

test('nearby context preserves original byte ranges without changing the scoped read body', () => {
  const query: BrowserPageQuery = { kind: 'read', offset: OFFSET };
  const before = '15.5.9\n中文🧭\n';
  const contextBefore = { offset: OFFSET - Buffer.byteLength(before), endOffset: OFFSET, text: before };
  const result = parseBrowserPageView({ ...view(query), contextBefore }, query);
  assert.deepEqual(result.contextBefore, contextBefore);
  assert.equal(result.offset, OFFSET); assert.equal(result.text, BODY);
  assert.ok(Object.isFrozen(result.contextBefore));
  assert.equal(parseBrowserPageView(view(query), query).contextBefore, undefined, 'nearby context is optional');
  for (const patch of [null, {}, { ...contextBefore, offset: -1 }, { ...contextBefore, endOffset: OFFSET + 1 },
    { ...contextBefore, offset: OFFSET + 1 }, { ...contextBefore, text: 'different byte length' },
    { ...contextBefore, text: '\ud800' }, { offset: OFFSET - 1025, endOffset: OFFSET, text: 'x'.repeat(1025) },
    { ...contextBefore, sectionComplete: true }]) {
    assert.throws(() => parseBrowserPageView({ ...view(query), contextBefore: patch }, query));
  }
  const find: BrowserPageQuery = { kind: 'find', offset: 0, text: 'DEEP' };
  assert.throws(() => parseBrowserPageView({ ...view(find), contextBefore }, find));
});

test('section metadata distinguishes one delivered segment from known boundaries and cumulative coverage', () => {
  const body = '标题\n条件与例外', total = Buffer.byteLength(body), contentVersion = VERSION;
  const section = { index: 7, start: 0, end: total, availableEnd: total, level: 2, title: '标题', titleTruncated: false, boundary: 'loaded-end', anchor: null };
  const query: BrowserPageQuery = { kind: 'read', offset: 0, sectionIndex: 7, contentVersion };
  const whole = { contentVersion, totalBytes: total, scanTruncated: false, offset: 0, endOffset: total, nextOffset: null,
    text: body, matchCount: 0, matches: [], sections: [section], nextSectionIndex: null, status: 'complete' };
  assert.equal(parseBrowserPageView(whole, query).status, 'complete');
  const offset = Buffer.byteLength('标题\n');
  const suffix = { ...whole, offset, text: body.slice('标题\n'.length), status: 'partial' };
  assert.equal(parseBrowserPageView(suffix, { ...query, offset }).status, 'partial');
  assert.throws(() => parseBrowserPageView({ ...suffix, status: 'complete' }, { ...query, offset }), 'reaching the end does not prove the prefix was delivered');
  const unknown = { ...whole, status: 'partial', sections: [{ ...section, end: null, boundary: 'unknown-heading' }] };
  assert.equal(parseBrowserPageView(unknown, query).sections[0]!.end, null);
  assert.throws(() => parseBrowserPageView({ ...unknown, status: 'complete' }, query));
  for (const patch of [{ ...section, index: 8 }, { ...section, start: 1 }, { ...section, end: total - 1 },
    { ...section, level: null }, { ...section, boundary: 'scan-limit' }, { ...section, availableEnd: total + 1 }]) {
    assert.throws(() => parseBrowserPageView({ ...whole, sections: [patch] }, query));
  }
  assert.throws(() => parseBrowserPageView({ ...whole, nextSectionIndex: 8 }, query));
});

test('outline pagination uses ordinals even when multiple empty headings share a byte offset', () => {
  const sections = Array.from({ length: 20 }, (_, i) => ({ index: i, start: 0, end: 0, availableEnd: 0,
    level: 2, title: '', titleTruncated: false, boundary: 'next-heading', anchor: null }));
  const query: BrowserPageQuery = { kind: 'outline', offset: 0 };
  const result = { contentVersion: VERSION, totalBytes: 0, scanTruncated: false, offset: 0, endOffset: 0, nextOffset: null,
    text: '', matchCount: 21, matches: [], sections, nextSectionIndex: 20, status: 'partial' };
  assert.equal(parseBrowserPageView(result, query).sections.length, 20);
  for (const patch of [{ nextSectionIndex: 0 }, { nextSectionIndex: null }, { sections: sections.slice(1) },
    { status: 'complete' }, { sections: sections.map(s => ({ ...s, index: 0 })) }]) {
    assert.throws(() => parseBrowserPageView({ ...result, ...patch }, query));
  }
});

test('heading anchor metadata is encoded, bounded, typed and separate from reading completeness', () => {
  const query: BrowserPageQuery = { kind: 'read', offset: OFFSET, sectionIndex: 0 };
  const total = OFFSET + Buffer.byteLength(BODY);
  const section = { index: 0, start: OFFSET, end: total, availableEnd: total, level: 2,
    title: 'Verified', titleTruncated: false, boundary: 'loaded-end', anchor: null };
  const raw = { ...view(query), status: 'complete', sections: [{ ...section,
    anchor: { fragment: 'part%3A~%3Atext%3Dx/%E4%B8%AD', containingSection: true } }] };
  const parsed = parseBrowserPageView(raw, query);
  assert.deepEqual(parsed.sections[0]!.anchor, raw.sections[0]!.anchor);
  assert.ok(Object.isFrozen(parsed.sections[0]!.anchor));
  assert.equal(parseBrowserPageView({ ...raw, sections: [section] }, query).sections[0]!.anchor, null);
  const { anchor: _anchor, ...oldSection } = section;
  assert.throws(() => parseBrowserPageView({ ...raw, sections: [oldSection] }, query), 'a v2 binary must not masquerade as the v3 result contract');
  for (const anchor of [{ fragment: 'https://other.test/', containingSection: false },
    { fragment: 'x:~:text=other', containingSection: false }, { fragment: 'bad%Q0', containingSection: false },
    { fragment: 'part#other', containingSection: false }, { fragment: '', containingSection: false },
    { fragment: 'x'.repeat(1537), containingSection: false }, { fragment: 'part', containingSection: 'yes' },
    { fragment: 'part', containingSection: false, trusted: true }]) {
    assert.throws(() => parseBrowserPageView({ ...raw, sections: [{ ...section, anchor }] }, query));
  }
});

test('unsupported extraction is an explicit unavailable batch, never an empty successful body or a sticky page state', async t => {
  const h = await setup(t);
  h.native.addTab({ tabId: 'B', text: 'SECOND-PAGE' });
  await h.native.browser.share(h.surface.id, h.state.sessionId!, 'B', true, h.state.selectionKey!);
  const state = await h.native.browser.state(h.surface.id);
  const request = { sessionId: state.sessionId!, requestId: 'unsupported-batch', signal: AbortSignal.timeout(5000) } as BrowserContextPreparation;
  await h.native.browser.bindPrompt(h.surface.id, request.sessionId, request.requestId, state.selectionKey!);
  const gate = h.native.pauseNextRead('B'), pending = h.native.browser.prepare(request);
  await gate.entered; h.native.failNextRead('unsupported-page'); gate.resume();
  assert.deepEqual(await pending, { status: 'unavailable', sources: [], preparationError: 'unsupported-page' }, 'earlier successful A in this atomic batch is not published as a partial success');
  const next = { ...request, requestId: 'next-supported-batch' } as BrowserContextPreparation;
  await h.native.browser.bindPrompt(h.surface.id, next.sessionId, next.requestId, state.selectionKey!);
  const recovered = await h.native.browser.prepare(next);
  assert.equal(recovered.status, 'ready'); assert.equal(recovered.sources.length, 2); assert.equal(recovered.preparationError, undefined);
  h.native.failNextRead('protocol-error');
  await assert.rejects(h.native.browser.prepare(next), /protocol-error/, 'invalid IPC is not converted into an unavailable-source fact');
});

for (const change of ['stop', 'unshare'] as const) test(`unsupported extraction cannot swallow ${change}`, async t => {
  const h = await setup(t), stop = new AbortController();
  const gate = h.native.pauseNextRead(); h.native.failNextRead('unsupported-page');
  const pending = h.native.browser.prepare({ sessionId: h.state.sessionId!, requestId: 'page-request', signal: stop.signal } as BrowserContextPreparation);
  const rejected = change === 'stop' ? assert.rejects(pending) : undefined; await gate.entered;
  if (change === 'stop') stop.abort(new Error('user-stop'));
  else await h.native.browser.share(h.surface.id, h.state.sessionId!, 'A', false, h.state.selectionKey!);
  gate.resume();
  if (rejected) await rejected;
  else assert.deepEqual(await pending, { status: 'unavailable', sources: [], preparationError: 'scope-changed' },
    'unsharing discards the entire old capture while allowing the queued text question to proceed');
});

for (const change of ['same-grant', 'renewed-grant', 'renewed-after-read', 'cancel'] as const) test(`initial read retries a transient stale reply only under the original grant: ${change}`, { timeout: 5000 }, async t => {
  const native = createNativeFixture({ actionReply: () => { throw new Error('Preparation cannot dispatch actions'); } });
  t.after(() => native.close());
  native.addTab({ tabId: 'A', text: 'CURRENT-PAGE' });
  native.browser.configureSessions({ async createSession() { return 'read-recovery'; }, async verifySession() {} });
  const surface = await native.open(), state = await native.browser.state(surface.id);
  const stop = new AbortController();
  const request = { sessionId: state.sessionId!, requestId: 'read-recovery', signal: stop.signal } as BrowserContextPreparation;
  await native.browser.bindPrompt(surface.id, request.sessionId, request.requestId, state.selectionKey!);
  const gate = native.pauseNextRead();
  native.failNextRead('stale-document');
  const pending = native.browser.prepare(request);
  const rejected = change === 'cancel' ? assert.rejects(pending, /user-stop/) : undefined;
  await gate.entered;
  const grant = [...native.contexts.values()][0]!.grants.get(request.sessionId)!;
  const revision = grant.revision;
  const retryRead = change === 'renewed-after-read' ? native.pauseNextRead() : undefined;
  if (change === 'renewed-grant') ++grant.revision;
  if (change === 'cancel') stop.abort(new Error('user-stop'));
  gate.resume();
  if (retryRead) {
    await retryRead.entered;
    const verify = native.pauseNextShare();
    retryRead.resume();
    await verify.entered;
    ++grant.revision;
    verify.resume();
  }
  if (rejected) await rejected;
  else if (change === 'same-grant') assert.equal((await pending).sources[0]?.text, 'CURRENT-PAGE');
  else assert.deepEqual(await pending, { status: 'unavailable', sources: [], preparationError: 'scope-changed' },
    'a renewed grant cannot replace the original question capture');
  const readRequests = native.requests.filter(row => row.method === 'context/read');
  const retried = change === 'same-grant' || change === 'renewed-after-read';
  assert.equal(readRequests.length, retried ? 2 : 1);
  assert.ok(readRequests.every(row => row.payload.revision === revision));
  if (retried) assert.equal(native.requests.filter(row => row.method === 'context/pins' &&
    row.payload.expectedRevision === revision).length, 2);
  assert.equal(native.requests.some(row => row.method.startsWith('context/action')), false);
});
