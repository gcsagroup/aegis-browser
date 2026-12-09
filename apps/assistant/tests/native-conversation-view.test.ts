import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test, type TestContext} from 'node:test';
import {createNativeFixture} from './support/native.ts';
import type {NativeConversationView} from '../src/browser/conversation-view.ts';

async function setup(t: TestContext, options: {
  version?: number | null;
  verify?: (sid: string) => Promise<void>;
  reply?: (payload: Record<string, any>) => unknown;
} = {}) {
  let fact: NativeConversationView = {sessionId: null, stamp: randomUUID()};
  const verified: string[] = [];
  const native = createNativeFixture({
    ...options.version === null ? {} : {conversationViewVersion: options.version ?? 1},
    conversationViewReply: options.reply ?? (payload => {
      if (payload.operation === 'state') return fact;
      assert.equal(payload.operation, 'select');
      if (payload.expectedStamp !== fact.stamp) throw Error('stale-document');
      if (payload.sessionId !== fact.sessionId) fact = {sessionId: payload.sessionId, stamp: randomUUID()};
      return fact;
    }),
  });
  t.after(() => native.close());
  native.addTab({tabId: 'user-page-B', url: 'https://example.test/user', documentId: 'document-B',
    bindingSessionId: 'page-B', sharedSessionIds: [], creation: {kind: 'existing', userInitiated: null}});
  native.browser.configureSessions({
    async createSession() {throw Error('View routing must not create a conversation');},
    async verifySession(sid) {verified.push(sid); await options.verify?.(sid);},
  });
  const surface = await native.open('view-routing');
  const calls = () => native.requests.filter(r => r.method === 'context/conversation-view');
  const tabs = () => [...native.contexts.values()].flatMap(c => [...c.tabs.values()].map(t => structuredClone(t.record)));
  return {native, surface, verified, calls, tabs,
    replaceFact(sid: string) {fact = {sessionId: sid, stamp: randomUUID()};},
  };
}

test('verified view SID may differ from the user page CID without catalog, binding, sharing or input side effects', async t => {
  const h = await setup(t), before = h.tabs();
  const initial = await h.native.browser.readConversationView(h.surface.id);
  assert.equal(initial.sessionId, null);
  const selected = await h.native.browser.selectConversationView(h.surface.id, 'chat-A', initial.stamp);
  assert.equal(selected.sessionId, 'chat-A'); assert.notEqual(selected.stamp, initial.stamp);
  assert.deepEqual(h.verified, ['chat-A']);
  assert.deepEqual(await h.native.browser.readConversationView(h.surface.id), selected);
  assert.deepEqual(h.tabs(), before);
  assert.deepEqual(h.native.requests.map(r => r.method),
    ['context/conversation-view', 'context/conversation-view', 'context/conversation-view']);
  assert.equal(h.native.packets.some(p => p.method === 'context/changed'), false);
});

test('an official Host verification failure never sends Native select or manufactures a fallback CID', async t => {
  const h = await setup(t, {verify: async () => {throw Error('Session not found');}});
  const initial = await h.native.browser.readConversationView(h.surface.id);
  await assert.rejects(h.native.browser.selectConversationView(h.surface.id, 'missing-chat', initial.stamp), /Session not found/);
  assert.equal(h.calls().filter(r => r.payload.operation === 'select').length, 0);
  assert.deepEqual(await h.native.browser.readConversationView(h.surface.id), initial);
});

test('cancellation or Surface closure during SID verification cannot send a late Native CAS', async t => {
  for (const close of [false, true]) await t.test(close ? 'Surface closed' : 'caller canceled', async t => {
    const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
    const h = await setup(t, {verify: async () => {entered.resolve(); await release.promise;}});
    const initial = await h.native.browser.readConversationView(h.surface.id), caller = new AbortController();
    const pending = h.native.browser.selectConversationView(h.surface.id, 'chat-A', initial.stamp, caller.signal);
    const rejected = assert.rejects(pending);
    await entered.promise;
    if (close) h.native.closeSurface(h.surface.id); else caller.abort(Error('caller left'));
    release.resolve(); await rejected;
    assert.equal(h.calls().filter(r => r.payload.operation === 'select').length, 0);
  });
});

test('a concurrent selection during Host verification is rejected by CAS and never retried or rolled back', async t => {
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const h = await setup(t, {verify: async () => {entered.resolve(); await release.promise;}});
  const initial = await h.native.browser.readConversationView(h.surface.id);
  const pending = h.native.browser.selectConversationView(h.surface.id, 'chat-A', initial.stamp);
  const rejected = assert.rejects(pending, {code: 'stale-document'});
  await entered.promise; h.replaceFact('chat-C'); release.resolve(); await rejected;
  assert.equal(h.calls().filter(r => r.payload.operation === 'select').length, 1);
  assert.equal((await h.native.browser.readConversationView(h.surface.id)).sessionId, 'chat-C');
});

test('lost select ACK leaves the committed Native fact intact until explicit readback', async t => {
  const h = await setup(t), before = h.tabs();
  const initial = await h.native.browser.readConversationView(h.surface.id);
  const gate = h.native.pauseNextConversationViewReply(); t.after(() => gate.resume());
  const caller = new AbortController();
  const pending = h.native.browser.selectConversationView(h.surface.id, 'chat-A', initial.stamp, caller.signal);
  const rejected = assert.rejects(pending, /reply consumer left/);
  await gate.entered; caller.abort(Error('reply consumer left')); await rejected;
  assert.equal(h.calls().filter(r => r.payload.operation === 'select').length, 1);
  const actual = await h.native.browser.readConversationView(h.surface.id);
  assert.equal(actual.sessionId, 'chat-A'); assert.notEqual(actual.stamp, initial.stamp);
  gate.resume();
  assert.deepEqual(h.tabs(), before);
  assert.deepEqual(h.verified, ['chat-A']);
});

test('unsupported Native versions send no routing request and do not verify a SID', async t => {
  for (const version of [null, 2]) await t.test(String(version), async t => {
    const h = await setup(t, {version});
    await assert.rejects(h.native.browser.readConversationView(h.surface.id), {code: 'unavailable'});
    await assert.rejects(h.native.browser.selectConversationView(h.surface.id, 'chat-A', randomUUID()), {code: 'unavailable'});
    assert.deepEqual(h.verified, []); assert.equal(h.calls().length, 0);
  });
});

test('invalid SID or CAS stamp is rejected before Host verification or Native dispatch', async t => {
  const h = await setup(t);
  for (const [sid, stamp] of [['chat/A', randomUUID()], ['', randomUUID()], ['x'.repeat(161), randomUUID()], ['chat-A', 'not-a-stamp']])
    await assert.rejects(h.native.browser.selectConversationView(h.surface.id, sid!, stamp!), {code: 'protocol-error'});
  assert.deepEqual(h.verified, []); assert.equal(h.calls().length, 0);
});

test('malformed Native routing facts cannot become a selected conversation or input receipt', async t => {
  const bad = [null, {}, {sessionId: 4, stamp: randomUUID()}, {sessionId: 'chat-A', stamp: 'invalid'},
    {sessionId: 'chat-A', stamp: randomUUID(), inputStopped: true}];
  for (const reply of bad) await t.test(JSON.stringify(reply), async t => {
    const h = await setup(t, {reply: () => reply});
    await assert.rejects(h.native.browser.readConversationView(h.surface.id), {code: 'protocol-error'});
  });
});

test('select ACK for a different SID is rejected without a corrective select', async t => {
  const h = await setup(t, {reply: () => ({sessionId: 'other-chat', stamp: randomUUID()})});
  await assert.rejects(h.native.browser.selectConversationView(h.surface.id, 'chat-A', randomUUID()), {code: 'protocol-error'});
  assert.equal(h.calls().length, 1); assert.deepEqual(h.verified, ['chat-A']);
});

test('request owner capability registration does not bind a request or enable navigation by itself', async t => {
  for (const requestOwnerVersion of [1, 2]) await t.test(String(requestOwnerVersion), async t => {
    const native = createNativeFixture({conversationViewVersion: 1, requestOwnerVersion,
      conversationViewReply: () => ({sessionId: null, stamp: randomUUID()})});
    t.after(() => native.close());
    const surface = await native.open('request-capability');
    assert.equal((await native.browser.readConversationView(surface.id)).sessionId, null);
    assert.equal(native.browser.browserNavigationAvailable('chat-A', 'request-A'), false);
    assert.equal(native.browser.browserTabCommandsAvailable('chat-A', 'request-A'), false);
    assert.equal(native.browser.browserTabInfoAvailable('chat-A', 'request-A'), false);
    assert.deepEqual(native.requests.map(row => row.method), ['context/conversation-view']);
  });
});
