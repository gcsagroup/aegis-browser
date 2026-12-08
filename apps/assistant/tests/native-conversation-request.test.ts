import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test, type TestContext} from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import {conversationNative} from './support/conversation-native.ts';
import {NativeChannelError} from '../src/browser/native-channel.ts';
import type {BrowserContextPreparation} from '../src/host/browser-context.ts';

async function setup(t: TestContext, options: {version?: number; verify?: () => Promise<void>;
  bindReply?: (reply: Record<string, unknown>) => unknown; endReply?: () => unknown;
  selectRefusal?: (payload: Record<string, any>) => string | undefined} = {}) {
  const h = conversationNative({requestOwnerVersion: options.version, bindReply: options.bindReply, endReply: options.endReply,
    selectRefusal: options.selectRefusal});
  t.after(() => h.native.close());
  const verified: string[] = [];
  h.native.browser.configureSessions({async createSession() {throw Error('No new chat in admission');},
    async verifySession(sid) {verified.push(sid); await options.verify?.();}});
  h.native.addTab({tabId: 'user-B', documentId: 'document-B', url: 'https://example.test/user-B',
    bindingSessionId: 'page-B', sharedSessionIds: []});
  const surface = await h.native.open('request-surface');
  const initial = await h.native.browser.readConversationView(surface.id);
  const view = await h.native.browser.selectConversationView(surface.id, 'chat-A', initial.stamp);
  const bind = (rid = 'request-A', stamp = view.stamp) => h.native.browser.bindConversationRequest(surface.id, 'chat-A', rid, stamp, 'http-A');
  return {...h, surface, view, bind, verified};
}

test('view request survives user browsing and closed source; its own prepare grants no page material or old tools', async t => {
  const h = await setup(t), baseline = h.native.requests.length;
  const signal = await h.bind();
  assert.equal(signal.aborted, false);
  assert.deepEqual(h.native.requests.slice(baseline).map(r => r.method), ['context/navigation-bind', 'context/conversation-view']);
  const prepare = () => h.native.browser.prepare({sessionId: 'chat-A', requestId: 'request-A', signal: AbortSignal.timeout(2000)} as BrowserContextPreparation);
  assert.deepEqual(await prepare(), {status: 'unavailable', sources: []});
  h.native.browser.retireLinkedRead('chat-A', 'request-A');
  assert.equal(signal.aborted, false);
  h.native.addTab({tabId: 'other-C', documentId: 'document-C', bindingSessionId: 'page-C', sharedSessionIds: []});
  h.native.activate('other-C'); h.native.navigate('user-B', {documentId: 'B2', text: 'PRIVATE USER PAGE B'});
  h.native.closeTab('user-B');
  await delay(5); // allow legacy context-changed metadata refresh; it is not disabled by this test
  await h.bind(); assert.equal(signal.aborted, false);
  assert.deepEqual(await prepare(), {status: 'unavailable', sources: []});
  for (const available of [h.native.browser.browserNavigationAvailable, h.native.browser.browserTabInfoAvailable,
    h.native.browser.browserTabCommandsAvailable, h.native.browser.actionToolsAvailable])
    assert.equal(available.call(h.native.browser, 'chat-A', 'request-A'), false);
  assert.equal(h.native.requests.some(r => ['context/read', 'context/action', 'context/screenshot-begin'].includes(r.method)), false);
  await h.native.browser.endBrowserNavigation('other-chat', 'request-A'); assert.equal(signal.aborted, false);
  await h.native.browser.endBrowserNavigation('chat-A', 'request-A'); assert.equal(signal.aborted, true);
  assert.equal(h.leases.get('request-A')?.ended, true);
  await assert.rejects(h.bind(), {code: 'canceled'});
});

test('request purposes cannot change in either direction, before source selection side effects', async t => {
  const h = await setup(t); await h.bind();
  let before = h.native.requests.length;
  await assert.rejects(h.native.browser.bindPrompt(h.surface.id, 'chat-A', 'request-A', 'bad-selection'), {code: 'scope-mismatch'});
  assert.equal(h.native.requests.length, before);
  const state = await h.native.browser.state(h.surface.id);
  await h.native.browser.bindPrompt(h.surface.id, state.sessionId!, 'source-request', state.selectionKey!);
  before = h.native.requests.length;
  await assert.rejects(h.bind('source-request'), {code: 'scope-mismatch'});
  assert.equal(h.native.requests.length, before);
});

test('same SID CAS keeps leases; changed or unknown CAS retires only exact old Surface stamp', async t => {
  const h = await setup(t), signal = await h.bind();
  const peer = await h.native.open('peer-surface');
  const peerView = await h.native.browser.selectConversationView(peer.id, 'chat-A', (await h.native.browser.readConversationView(peer.id)).stamp);
  const peerSignal = await h.native.browser.bindConversationRequest(peer.id, 'chat-A', 'peer-request', peerView.stamp, 'peer-http');
  assert.deepEqual(await h.native.browser.selectConversationView(h.surface.id, 'chat-A', h.view.stamp), h.view);
  assert.equal(signal.aborted, false);
  await h.native.browser.selectConversationView(h.surface.id, 'chat-C', h.view.stamp);
  assert.equal(signal.aborted, true); assert.equal(peerSignal.aborted, false);
  const gate = h.native.pauseNextConversationViewReply(); t.after(() => gate.resume());
  const caller = new AbortController();
  const pending = h.native.browser.selectConversationView(peer.id, 'chat-C', peerView.stamp, caller.signal);
  const rejected = assert.rejects(pending);
  await gate.entered; caller.abort(Error('ACK consumer left')); await rejected;
  assert.equal(peerSignal.aborted, true);
  assert.equal((await h.native.browser.readConversationView(peer.id)).sessionId, 'chat-C');
  gate.resume();
});

test('duplicate pending admission re-reads Native facts; a changed view cannot reuse a ready lease', async t => {
  const h = await setup(t), signal = await h.bind();
  h.replace(h.surface.id, 'chat-C');
  await assert.rejects(h.bind(), {code: 'stale-document'});
  assert.equal(signal.aborted, true);
  assert.equal(h.native.requests.filter(r => r.method === 'context/navigation-bind').length, 1);
});

test('Surface closure and exact-origin cancellation end view leases, unrelated origins do not', async t => {
  const h = await setup(t), signal = await h.bind();
  await assert.rejects(h.native.browser.endActionRequest('foreign-http', h.surface.id, 'chat-A', 'request-A'), {code: 'scope-mismatch'});
  assert.equal(signal.aborted, false);
  await h.native.browser.endActionRequest('http-A', h.surface.id, 'chat-A', 'request-A');
  assert.equal(signal.aborted, true);
  const next = await h.bind('next-request'); h.native.closeSurface(h.surface.id);
  await delay(5); assert.equal(next.aborted, true);
});

test('unsupported owner versions and canceled Host verification never dispatch a view bind', async t => {
  const h = await setup(t, {version: 2});
  await assert.rejects(h.bind(), {code: 'unavailable'});
  assert.equal(h.native.requests.some(r => r.method === 'context/navigation-bind'), false);
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  let gated = false;
  const k = await setup(t, {verify: async () => {if (gated) {entered.resolve(); await release.promise;}}});
  gated = true;
  const caller = new AbortController();
  const pending = k.native.browser.bindConversationRequest(k.surface.id, 'chat-A', 'canceled-request', k.view.stamp, 'http-A', caller.signal);
  const rejected = assert.rejects(pending);
  await entered.promise; caller.abort(); release.resolve(); await rejected;
  assert.equal(k.native.requests.some(r => r.method === 'context/navigation-bind'), false);
  await assert.rejects(k.bind('invalid-stamp', randomUUID()), {code: 'stale-document'});
});

test('an idle live conversation lease survives admission record pressure without re-binding its RID', async t => {
  const h = await setup(t), signal = await h.bind();
  // Public old lightweight inputs fill the shared bounded store; no private map seam.
  for (let i = 0; i < 4100; i++) await h.native.browser.bindPrompt(undefined, 'ordinary-chat', `old-source-${i}`);
  await h.bind(); assert.equal(signal.aborted, false);
  assert.equal(h.native.requests.filter(row => row.method === 'context/navigation-bind').length, 1);
});

test('a failed formal SID verification before CAS leaves the existing valid request lease alone', async t => {
  let fail = false;
  const h = await setup(t, {verify: async () => {if (fail) throw Error('Session not found');}}), signal = await h.bind();
  const before = h.native.requests.length; fail = true;
  await assert.rejects(h.native.browser.selectConversationView(h.surface.id, 'missing-chat', h.view.stamp), /Session not found/);
  assert.equal(signal.aborted, false); assert.equal(h.native.requests.length, before);
});

test('an explicit Native busy CAS refusal keeps the accepted lease and framed channel usable', async t => {
  let busy = false;
  const h = await setup(t, {selectRefusal: () => busy ? 'busy' : undefined});
  const signal = await h.bind(), lease = h.leases.get('request-A');
  assert.ok(lease); assert.equal(lease.ended, false); busy = true;
  const ends = h.native.requests.filter(row => row.method === 'context/navigation-end').length;
  await assert.rejects(h.native.browser.selectConversationView(h.surface.id, 'chat-C', h.view.stamp),
    {code:'busy',delivery:'refused'});
  assert.equal(signal.aborted, false, 'a known refusal must not cancel the accepted request');
  assert.equal(h.leases.get('request-A'), lease); assert.equal(lease.ended, false);
  assert.equal(h.native.requests.filter(row => row.method === 'context/navigation-end').length, ends);
  assert.deepEqual(await h.native.browser.readConversationView(h.surface.id), h.view);
  await h.bind(); assert.equal(signal.aborted, false);
});

test('busy-shaped cancellation after a committed CAS is still unknown and retires the old lease', async t => {
  const h = await setup(t), signal = await h.bind();
  const gate = h.native.pauseNextConversationViewReply(); t.after(() => gate.resume());
  const caller = new AbortController();
  const pending = h.native.browser.selectConversationView(h.surface.id, 'chat-C', h.view.stamp, caller.signal);
  const rejected = assert.rejects(pending, {code:'busy'});
  await gate.entered; caller.abort(new NativeChannelError('busy')); await rejected;
  assert.equal(signal.aborted, true, 'a code without a refused delivery is not proof of no effect');
  assert.equal(h.leases.get('request-A')?.ended, true);
  assert.equal((await h.native.browser.readConversationView(h.surface.id)).sessionId, 'chat-C');
  gate.resume();
});

test('a malformed bind ACK still releases its recognizable exact Native token without granting a scope', async t => {
  for (const malformed of ['extra-field', 'wrong-stamp', 'wrong-purpose']) await t.test(malformed, async t => {
    const h = await setup(t, {bindReply: reply => ({...reply, ...malformed === 'extra-field' ? {unexpected: true}
      : malformed === 'wrong-stamp' ? {viewStamp: randomUUID()} : {purpose: 'source-bound'}})});
    await assert.rejects(h.bind(), {code: 'protocol-error'});
    assert.equal(h.leases.get('request-A')?.ended, true);
    assert.equal(h.native.requests.filter(row => row.method === 'context/navigation-end').length, 1);
    assert.equal(h.native.browser.browserNavigationAvailable('chat-A', 'request-A'), false);
  });
});

test('record pressure cannot evict a view whose End ACK is still pending', async t => {
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const h = await setup(t, {endReply: async () => {entered.resolve(); await release.promise; return {ended: true};}});
  t.after(() => release.resolve());
  await h.bind(); const ending = h.native.browser.endBrowserNavigation('chat-A', 'request-A'); await entered.promise;
  for (let i = 0; i < 4100; i++) await h.native.browser.bindPrompt(undefined, 'ordinary-chat', `source-${i}`);
  const rejected = assert.rejects(h.bind(), {code: 'canceled'});
  release.resolve(); await ending; await rejected;
  assert.equal(h.native.requests.filter(row => row.method === 'context/navigation-bind').length, 1,
    'the unconfirmed old RID remains fenced rather than being re-admitted after eviction');
});

test('explicit Native bind refusals remain reclaimable rather than exhausting the shared admission store', async t => {
  const h = await setup(t);
  for (let i = 0; i < 4100; i++) await assert.rejects(h.bind(`refused-${i}`, randomUUID()), {code: 'stale-document'});
  const signal = await h.bind('valid-after-refusals'); assert.equal(signal.aborted, false);
  assert.equal(h.leases.size, 1);
});
