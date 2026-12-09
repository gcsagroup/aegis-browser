import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test, type TestContext} from 'node:test';
import {conversationNative} from './support/conversation-native.ts';
import type {BrowserContextPreparation} from '../src/host/browser-context.ts';
import type {BrowserDocument} from '../src/browser/context.ts';

type Packet = {kind: string; id?: string; method?: string; payload?: Record<string, any>; result?: any; ok?: boolean; error?: unknown};
type Capabilities = Record<string, unknown>;
const sid = 'chat-A';
const text = 'CONTROLLED-DIRECTORY-32-BODY';
const timeout = {timeout: 15_000};
const decode = (value: unknown): Packet => {
  assert.ok(Buffer.isBuffer(value), 'fixture sends one complete v2 frame per write');
  assert.equal(value.readUInt32LE(), value.length - 4);
  return JSON.parse(value.subarray(4).toString('utf8')) as Packet;
};
const encode = (frame: Packet) => {
  const body = Buffer.from(JSON.stringify(frame));
  const framed = Buffer.alloc(body.length + 4); framed.writeUInt32LE(body.length); body.copy(framed, 4);
  return framed;
};

/** Advertise synthetic Native facts through real framed bytes. The original
 * fixture's pins<=10 implementation remains untouched; these tests do not claim
 * to test Native pins32. Production Native acceptance needs its own C++ tests. */
function harness(t: TestContext, caps: Capabilities | null = {sharedDirectoryVersion: 1, sharedDirectoryLimit: 32}) {
  const n = conversationNative({conversationLifecycleVersion: 1, quoteSharingVersion: 1,
    workspaceVersion: 1, workspaceActionsVersion: 1, workspaceControlVersion: 1, workspaceCurrentSourceVersion: 1,
    linkedReadSupported: true, linkedViewReadVersion: 3,
    pageReply() {return {text, page: {contentVersion: 'd'.repeat(64), totalBytes: text.length,
      scanTruncated: false, offset: 0, endOffset: text.length, nextOffset: null,
      text, matchCount: 0, matches: [], sections: [], nextSectionIndex: null, status: 'complete'}};}});
  const sent = new Map<string, Packet>();
  const outgoing: Packet[] = [];
  const outgoingWaiters: {match: (packet: Packet) => boolean; resolve: (packet: Packet) => void}[] = [];
  const trace: {order: number; direction: 'request' | 'delivered'; packet: Packet; request?: Packet}[] = [];
  const holds: {match: (request: Packet, response: Packet) => boolean;
    entered: ReturnType<typeof Promise.withResolvers<Packet>>;
    release: ReturnType<typeof Promise.withResolvers<void>>; used: boolean}[] = [];
  const originalIn = n.native.input.write.bind(n.native.input);
  const originalOut = n.native.output.write.bind(n.native.output);
  n.native.output.write = ((chunk: unknown, ...args: any[]) => {
    const packet = decode(chunk);
    outgoing.push(packet);
    for (const waiter of outgoingWaiters) if (waiter.match(packet)) waiter.resolve(packet);
    if (packet.kind === 'request') {
      assert.ok(packet.id); sent.set(packet.id, packet);
      trace.push({order: trace.length, direction: 'request', packet});
    }
    return (originalOut as any)(chunk, ...args);
  }) as typeof n.native.output.write;
  n.native.input.write = ((chunk: unknown, ...args: any[]) => {
    const packet = decode(chunk);
    if (packet.kind === 'request' && packet.method === 'surface/open') {
      packet.payload = {...packet.payload, createdTabSharingVersion: 1, ...caps ?? {}};
    }
    const request = packet.kind === 'response' && packet.id ? sent.get(packet.id) : undefined;
    const deliver = () => {
      trace.push({order: trace.length, direction: 'delivered', packet, request});
      return (originalIn as any)(encode(packet), ...args);
    };
    const hold = request && holds.find(row => !row.used && row.match(request, packet));
    if (!hold) return deliver();
    hold.used = true; hold.entered.resolve(request);
    void hold.release.promise.then(deliver);
    return true;
  }) as typeof n.native.input.write;
  t.after(async () => {for (const hold of holds) hold.release.resolve(); await n.native.close();});
  n.native.browser.configureSessions({async createSession() {throw Error('No implicit chat in capacity tests');}, async verifySession() {}});
  const holdReply = (match: (request: Packet, response: Packet) => boolean) => {
    const entered = Promise.withResolvers<Packet>(), release = Promise.withResolvers<void>();
    holds.push({match, entered, release, used: false});
    return {entered: entered.promise, resume: () => release.resolve()};
  };
  const waitForOutgoing = (match: (packet: Packet) => boolean) => {
    const prior = outgoing.find(match); if (prior) return Promise.resolve(prior);
    return new Promise<Packet>(resolve => outgoingWaiters.push({match, resolve}));
  };
  const doc = (windowId: string, row: ReturnType<typeof n.native.addTab>['tab']): BrowserDocument => ({
    profileId: 'fixture-profile', windowId, tabId: row.record.tabId, documentId: row.record.documentId!,
    url: row.record.url, title: row.record.title});
  function commitFixtureMembers(windowId: string) {
    const context = n.native.contexts.get(windowId)!;
    const rows = [...context.tabs.values()].filter(row => row.record.sharedSessionIds.includes(sid));
    const prior = context.grants.get(sid);
    context.grants.set(sid, {revision: (prior?.revision ?? 0) + 1,
      tabIds: rows.map(row => row.record.tabId), documents: rows.filter(row => row.record.documentId !== null).map(row => doc(windowId, row)),
      referenceStamps: new Map(rows.map(row => [row.record.tabId, prior?.referenceStamps.get(row.record.tabId) ?? randomUUID()]))});
  }
  function addMembers(count: number, windowId = 'origin', prefix = 'source') {
    for (let i = 0; i < count; i++) n.native.addTab({tabId: `${prefix}-${i}`, windowId,
      bindingSessionId: sid, sharedSessionIds: [sid], url: `https://example.test/${prefix}/${i}`});
    commitFixtureMembers(windowId);
  }
  async function open(windowId = 'origin', id = 'capacity-view') {
    if (![...n.native.contexts.get(windowId)?.tabs.values() ?? []].some(row => row.record.tabId === `current-${windowId}`))
      n.native.addTab({tabId: `current-${windowId}`, windowId, bindingSessionId: 'page-B', sharedSessionIds: [], activate: true});
    const surface = await n.native.open(id, windowId);
    n.native.chooseConversation(surface.id, sid);
    const state = await n.native.browser.state(surface.id);
    const view = await n.native.browser.readConversationView(surface.id);
    assert.equal(view.sessionId, sid);
    return {surface, state, view};
  }
  const request = (id = randomUUID(), signal: AbortSignal = AbortSignal.timeout(8000)) =>
    ({sessionId: sid, requestId: id, signal}) as BrowserContextPreparation;
  const bind = (opened: Awaited<ReturnType<typeof open>>, req: BrowserContextPreparation, refs: readonly any[] = [], origin = 'capacity-http') =>
    n.native.browser.bindConversationRequest(opened.surface.id, sid, req.requestId, opened.view.stamp, origin, req.signal, undefined, refs);
  const read = (req: BrowserContextPreparation, sourceId: string) => n.native.browser.read({...req,
    sourceId, documentId: `document-${sourceId}`, query: {kind: 'read', offset: 0}});
  const bumpWithoutNotification = (windowId = 'origin') => {
    // Native changes twice, returning to identical public metadata. This must
    // not depend on Changed delivery or a local Registry symbol being replaced.
    const context = n.native.contexts.get(windowId)!;
    context.revision += 2;
  };
  const replaceNativeEdgeWithoutNotification = (sourceId: string, windowId = 'origin') => {
    const context = n.native.contexts.get(windowId)!, grant = context.grants.get(sid)!;
    assert.ok(grant.tabIds.includes(sourceId));
    grant.referenceStamps.set(sourceId, randomUUID()); grant.revision++; context.revision += 2;
  };
  return {...n, browser: n.native.browser, trace, outgoing, waitForOutgoing, holdReply, addMembers, commitFixtureMembers,
    open, request, bind, read, bumpWithoutNotification, replaceNativeEdgeWithoutNotification};
}

async function reached(hold: {entered: Promise<Packet>}, pending: Promise<unknown>) {
  assert.equal(await Promise.race([hold.entered.then(() => true), pending.then(() => false, error => {
    throw new Error(`Coverage precondition: operation rejected before the real reply gate: ${String(error)}`, {cause: error});
  })]), true,
    'Coverage precondition: real framed request/reply gate must be reached before settlement');
}
function scopeRequests(h: ReturnType<typeof harness>, rid: string) {
  return h.trace.filter(row => row.direction === 'request' && row.packet.method === 'context/reference-scope'
    && row.packet.payload?.requestId === rid);
}
function exactBatchCoverage(rows: ReturnType<typeof scopeRequests>, expected: readonly string[]) {
  assert.ok(rows.length > 0);
  for (const row of rows) assert.ok(row.packet.payload!.sources.length > 0 && row.packet.payload!.sources.length <= 10,
    'Directory capacity must not widen the Native proof batch');
  assert.deepEqual([...new Set(rows.flatMap(row => row.packet.payload!.sources.map((source: any) => source.document.tabId)))].sort(), [...expected].sort());
}

test('legacy remains ten and a refused eleventh member preserves the confirmed collection', timeout, async t => {
  const h = harness(t, null); h.addMembers(10); const opened = await h.open(), req = h.request();
  await h.bind(opened, req); assert.equal((await h.browser.listSourceDirectory(req)).total, 10);
  h.native.addTab({tabId: 'eleventh', windowId: 'origin', bindingSessionId: 'page-B', sharedSessionIds: []});
  const state = await h.browser.state(opened.surface.id);
  await assert.rejects(h.browser.share(opened.surface.id, sid, 'eleventh', true, state.selectionKey!, undefined, undefined,
    {viewStamp: opened.view.stamp, currentSourceKey: state.currentSourceKey!}));
  assert.equal((await h.browser.state(opened.surface.id)).sharedTabs.length, 10);
  assert.equal(h.native.contexts.get('origin')!.grants.get(sid)!.tabIds.length, 10);
});

for (const count of [11, 32]) test(`cap32 freezes all ${count} sources using <=10 batches before and after lease.ready, with no body prefetch`, timeout, async t => {
  const h = harness(t); h.addMembers(count); const opened = await h.open(), req = h.request();
  await h.bind(opened, req);
  const expected = Array.from({length: count}, (_, i) => `source-${i}`);
  const lease = h.trace.find(row => row.direction === 'delivered' && row.request?.method === 'context/navigation-bind'
    && row.request.payload?.requestId === req.requestId); assert.ok(lease);
  const scopes = scopeRequests(h, req.requestId);
  exactBatchCoverage(scopes.filter(row => row.order < lease.order), expected);
  exactBatchCoverage(scopes.filter(row => row.order > lease.order), expected);
  const closing = h.trace.filter(row => row.direction === 'request' && row.packet.method === 'context/catalog' && row.order > scopes.at(-1)!.order);
  assert.ok(closing.some(row => row.packet.payload?.contextId === opened.surface.contextId), 'Native catalog closure follows the complete final proof pass');
  assert.equal(h.native.requests.filter(row => row.method === 'context/reference-read').length, 0);
  assert.equal(h.native.requests.some(row => row.method.startsWith('context/action')), false);
  const found: string[] = []; let cursor: string | undefined;
  do {const page = await h.browser.listSourceDirectory(req, cursor); found.push(...page.items.map(row => row.id)); cursor = page.nextCursor ?? undefined;} while (cursor);
  assert.deepEqual(found, expected);
  assert.equal((await h.read(req, `source-${count - 1}`)).view.text, text);
});

test('cap32 refuses member33 without dispatching a partial pins replacement or dropping original members', timeout, async t => {
  const h = harness(t); h.addMembers(32); const opened = await h.open(), req = h.request(); await h.bind(opened, req);
  h.native.addTab({tabId: 'thirty-third', windowId: 'origin', bindingSessionId: 'page-B', sharedSessionIds: []});
  const state = await h.browser.state(opened.surface.id), pinsBefore = h.native.requests.filter(row => row.method === 'context/pins').length;
  await assert.rejects(h.browser.share(opened.surface.id, sid, 'thirty-third', true, state.selectionKey!, undefined, undefined,
    {viewStamp: opened.view.stamp, currentSourceKey: state.currentSourceKey!}));
  assert.equal(h.native.requests.filter(row => row.method === 'context/pins').length, pinsBefore);
  assert.equal((await h.browser.state(opened.surface.id)).sharedTabs.length, 32);
  assert.equal((await h.browser.listSourceDirectory(req)).total, 32);
});

for (const caps of [{sharedDirectoryVersion: 1}, {sharedDirectoryLimit: 32},
  {sharedDirectoryVersion: 2, sharedDirectoryLimit: 32}, {sharedDirectoryVersion: 1, sharedDirectoryLimit: 64}])
test(`unknown or unpaired directory capability is refused: ${JSON.stringify(caps)}`, timeout, async t => {
  const h = harness(t, caps); h.addMembers(1);
  await assert.rejects(h.open(), /fixture registration refused/);
  assert.deepEqual(h.outgoing.filter(packet => packet.kind === 'response').map(({ok, error}) => ({ok, error})),
    [{ok: false, error: 'protocol-error'}], 'The actual framed registration reply must refuse the capability');
});

for (const [name, missing] of Object.entries({lifecycle: {conversationLifecycleVersion: undefined},
  createdSharing: {createdTabSharingVersion: undefined}, quoteSharing: {quoteSharingVersion: undefined},
  referenceV3: {linkedViewReadVersion: 2}, linkedRead: {linkedReadSupported: false}, pageRead: {pageReadSupported: false},
  pageReadProtocol: {pageReadVersion: undefined}}))
test(`directory32 requires its negotiated dependency: ${name}`, timeout, async t => {
  const h = harness(t, {sharedDirectoryVersion: 1, sharedDirectoryLimit: 32, ...missing}); h.addMembers(1);
  await assert.rejects(h.open(), /fixture registration refused/);
  assert.deepEqual(h.outgoing.filter(packet => packet.kind === 'response').map(({ok, error}) => ({ok, error})),
    [{ok: false, error: 'protocol-error'}]);
});

for (const phase of ['initial-proof', 'lease-ready'] as const)
test(`coalesced catalog ABA during ${phase} cannot prepare a mixed epoch; fresh RID still progresses`, timeout, async t => {
  const h = harness(t); h.addMembers(11); const opened = await h.open(), req = h.request();
  const gate = h.holdReply(request => request.payload?.requestId === req.requestId
    && request.method === (phase === 'initial-proof' ? 'context/reference-scope' : 'context/navigation-bind'));
  const pending = h.bind(opened, req); void pending.catch(() => {}); await reached(gate, pending);
  const original = [...h.native.contexts.get('origin')!.tabs.keys()];
  h.bumpWithoutNotification(); gate.resume();
  await assert.rejects(pending, {code: 'stale-document'});
  assert.deepEqual([...h.native.contexts.get('origin')!.tabs.keys()], original, 'public member identity is identical after ABA');
  assert.equal(h.browser.sourceDirectoryAvailable(sid, req.requestId), false);
  assert.equal(h.native.requests.some(row => row.method === 'context/reference-read'), false);
  const next = h.request(); await h.bind(opened, next); assert.equal((await h.browser.listSourceDirectory(next)).total, 11);
});

test('all selected contexts close after all proofs; a remote coalesced ABA cannot hide behind a valid target edge', timeout, async t => {
  const h = harness(t); h.addMembers(11); const opened = await h.open();
  h.addMembers(1, 'remote', 'remote'); const remote = await h.open('remote', 'remote-view');
  const choices = await h.browser.linkedReadChoices(opened.surface.id, sid, undefined, AbortSignal.timeout(8000), opened.view.stamp);
  const selected = choices.filter(row => row.windowId === 'remote').map(({title: _title, ...row}) => row); assert.equal(selected.length, 1);
  const req = h.request(), gate = h.holdReply(request => request.method === 'context/reference-scope' && request.payload?.requestId === req.requestId);
  const pending = h.bind(opened, req, selected); void pending.catch(() => {}); await reached(gate, pending);
  const edge = h.native.contexts.get('remote')!.grants.get(sid)!.referenceStamps.get('remote-0');
  h.bumpWithoutNotification('remote'); gate.resume();
  await assert.rejects(pending, {code: 'stale-document'});
  assert.equal(h.native.contexts.get('remote')!.grants.get(sid)!.referenceStamps.get('remote-0'), edge,
    'Target edge/doc stayed intact; the candidate catalog epoch still changed');
  const next = h.request(); await h.bind(opened, next, selected);
  const scopes = scopeRequests(h, next.requestId), lastProof = scopes.at(-1)!.order;
  const closingContexts = new Set(h.trace.filter(row => row.direction === 'request' && row.order > lastProof
    && row.packet.method === 'context/catalog').map(row => row.packet.payload!.contextId));
  assert.ok(closingContexts.has(opened.surface.contextId)); assert.ok(closingContexts.has(remote.surface.contextId));
  assert.equal((await h.browser.listSourceDirectory(next)).total, 12);
});

for (const unreadableLocal of [false, true])
test(`empty readable local baseline cannot be replaced during remote refresh (unreadable local=${unreadableLocal})`, timeout, async t => {
  const h = harness(t);
  if (unreadableLocal) {
    h.native.addTab({tabId: 'unreadable-local', windowId: 'origin', documentId: null,
      bindingSessionId: sid, sharedSessionIds: [sid]}); h.commitFixtureMembers('origin');
  }
  const opened = await h.open(); assert.equal(opened.state.sharedTabs.length, unreadableLocal ? 1 : 0);
  assert.equal(opened.state.sharedTabs.filter(row => row.document !== null).length, 0,
    'Coverage precondition: the candidate has no readable local source');
  h.addMembers(1, 'remote', 'remote'); const remote = await h.open('remote', 'remote-view');
  const choices = await h.browser.linkedReadChoices(opened.surface.id, sid, undefined, AbortSignal.timeout(8000), opened.view.stamp);
  const selected = choices.filter(row => row.windowId === 'remote').map(({title: _title, ...row}) => row); assert.equal(selected.length, 1);
  const req = h.request(), gate = h.holdReply(request => request.method === 'context/catalog'
    && request.payload?.contextId === remote.surface.contextId);
  const pending = h.bind(opened, req, selected); void pending.catch(() => {}); await reached(gate, pending);
  assert.equal(scopeRequests(h, req.requestId).length, 0, 'The remote baseline refresh is still awaiting its actual reply');
  h.native.addTab({tabId: 'added-local', windowId: 'origin', bindingSessionId: sid, sharedSessionIds: [sid]});
  h.commitFixtureMembers('origin');
  const refreshed = await h.browser.state(opened.surface.id);
  assert.ok(refreshed.sharedTabs.some(row => row.tabId === 'added-local' && row.document?.documentId === 'document-added-local'),
    'Coverage precondition: the concurrent origin refresh has accepted the new readable local source');
  gate.resume(); await assert.rejects(pending, {code: 'stale-document'});
  assert.equal(h.browser.sourceDirectoryAvailable(sid, req.requestId), false);
  const next = h.request(); await h.bind(opened, next, selected);
  assert.deepEqual((await h.browser.listSourceDirectory(next)).items.map(row => row.id), ['added-local', 'remote-0']);
  assert.equal(h.native.requests.some(row => row.method === 'context/reference-read'), false);
});

test('a saturated native catalog is not treated as an unchanged epoch', timeout, async t => {
  const h = harness(t); h.addMembers(11); const opened = await h.open(); h.native.contexts.get('origin')!.revision = 0x7fffffff;
  const req = h.request(); await assert.rejects(h.bind(opened, req), {code: 'stale-document'});
  assert.equal(h.browser.sourceDirectoryAvailable(sid, req.requestId), false);
  assert.equal(h.native.requests.some(row => row.method === 'context/reference-read'), false);
});

test('Native-only withdrawal and regrant retires its old edge while another original target can still be read', timeout, async t => {
  const h = harness(t); h.addMembers(11); const opened = await h.open(), req = h.request(); await h.bind(opened, req);
  const directory = await h.browser.listSourceDirectory(req); h.replaceNativeEdgeWithoutNotification('source-10');
  const readsBefore = h.native.requests.filter(row => row.method === 'context/reference-read').length;
  await assert.rejects(h.read(req, 'source-10'));
  assert.equal(h.native.requests.filter(row => row.method === 'context/reference-read').length, readsBefore);
  assert.equal((await h.read(req, 'source-0')).view.text, text);
  assert.deepEqual(await h.browser.listSourceDirectory(req), directory, 'frozen metadata does not renew the withdrawn edge');
  const next = h.request(); await h.bind(opened, next); assert.equal((await h.read(next, 'source-10')).view.text, text);
});

test('Stop while the committed lease reply is held cannot publish a directory from its late ACK', timeout, async t => {
  const h = harness(t); h.addMembers(11); const opened = await h.open(), stop = new AbortController(), req = h.request(undefined, stop.signal);
  const gate = h.holdReply(request => request.method === 'context/navigation-bind' && request.payload?.requestId === req.requestId);
  const pending = h.bind(opened, req); void pending.catch(() => {}); await reached(gate, pending);
  const dispatched = await gate.entered;
  const canceled = h.waitForOutgoing(packet => packet.kind === 'event' && packet.method === 'request/cancel' && packet.payload?.id === dispatched.id);
  stop.abort(new Error('CONTROLLED stop during directory freeze')); gate.resume();
  await assert.rejects(pending, /CONTROLLED stop/);
  await canceled; // Exact RPC cancellation frame, not a Native cleanup ACK.
  assert.equal(h.browser.sourceDirectoryAvailable(sid, req.requestId), false);
  await assert.rejects(h.browser.listSourceDirectory(req));
  assert.equal(h.native.requests.some(row => row.method === 'context/reference-read'), false);
});

test('same RID contenders reuse the prepared winner and later growth cannot expand its frozen directory', timeout, async t => {
  const h = harness(t); h.addMembers(11); const opened = await h.open(), req = h.request();
  const gate = h.holdReply(request => request.method === 'context/reference-scope' && request.payload?.requestId === req.requestId);
  const first = h.bind(opened, req); void first.catch(() => {}); await reached(gate, first);
  await h.bind(opened, req); const winner = await h.browser.listSourceDirectory(req); gate.resume(); await first;
  assert.deepEqual(await h.browser.listSourceDirectory(req), winner);
  assert.equal(h.native.requests.filter(row => row.method === 'context/navigation-bind' && row.payload.requestId === req.requestId).length, 1);
  h.native.addTab({tabId: 'late-member', windowId: 'origin', bindingSessionId: sid, sharedSessionIds: [sid]}); h.commitFixtureMembers('origin');
  await h.browser.state(opened.surface.id); await h.bind(opened, req);
  assert.deepEqual(await h.browser.listSourceDirectory(req), winner);
  assert.equal(await h.browser.resolveReferenceReadDocument(req, 'late-member'), undefined);
  const next = h.request(); await h.bind(opened, next); assert.equal((await h.browser.listSourceDirectory(next)).total, 12);
});
