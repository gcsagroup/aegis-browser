import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {conversationNative} from './support/conversation-native.ts';
import type {BrowserContextPreparation} from '../src/host/browser-context.ts';

// Real source adapter and framed transport; Native facts and the reply delay
// are controlled. These are not Chromium or real-model acceptance tests.
async function setup(t: TestContext) {
  const text = 'REFERENCE-BIND-RACE-READABLE';
  const n = conversationNative({workspaceVersion: 1, workspaceActionsVersion: 1,
    workspaceControlVersion: 1, workspaceCurrentSourceVersion: 1,
    linkedReadSupported: true, linkedViewReadVersion: 2,
    pageReply() {
      return {text, page: {contentVersion: 'c'.repeat(64), totalBytes: text.length,
        scanTruncated: false, offset: 0, endOffset: text.length, nextOffset: null,
        text, matchCount: 0, matches: [], sections: [], nextSectionIndex: null, status: 'complete'}};
    },
  });
  t.after(() => n.native.close());
  const browser = n.native.browser;
  browser.configureSessions({async createSession() {throw Error('No implicit conversation is allowed in this test');},
    async verifySession() {},
  });
  n.native.addTab({tabId: 'article-A', windowId: 'origin', bindingSessionId: 'chat-A',
    sharedSessionIds: ['chat-A'], url: 'https://example.test/article'});
  n.native.addTab({tabId: 'current-B', windowId: 'origin', bindingSessionId: 'page-B',
    sharedSessionIds: [], url: 'https://example.test/current', activate: true});
  const surface = await n.native.open('reference-bind-race-view', 'origin');
  await browser.state(surface.id);
  const view = await browser.selectConversationView(surface.id, 'chat-A',
    (await browser.readConversationView(surface.id)).stamp);
  const request = {sessionId: 'chat-A', requestId: 'reference-bind-race-rid',
    signal: AbortSignal.timeout(10_000)} as BrowserContextPreparation;
  const bind = (originId: string) => browser.bindConversationRequest(surface.id, request.sessionId,
    request.requestId, view.stamp, originId, request.signal);
  // Pointer identity is intentionally checked in addition to the public read:
  // a stale preparer must not replace the already accepted request owner.
  const bindings = Reflect.get(browser, 'bindings') as ReadonlyMap<string, unknown>;
  return {...n, browser, surface, request, bind, bindings, text};
}

for (const owner of ['same', 'different'] as const) {
  test(`a late initial reference proof cannot replace or end the winning RID: ${owner} HTTP owner`, async t => {
    const h = await setup(t);
    const gate = h.native.pauseNextReferenceScopeReply();
    t.after(gate.resume);
    // The gate is after the first successful Native scope check. This first
    // caller has frozen only article-A, but has not published its binding.
    const first = h.bind('first-http-view').then(() => ({ok: true as const}),
      (error: unknown) => ({ok: false as const,
        code: error && typeof error === 'object' && 'code' in error ? error.code : undefined}));
    await gate.entered;
    assert.equal(h.native.requests.filter(row => row.method === 'context/navigation-bind').length, 0,
      'the delayed first preparer must not already have acquired a lease');

    h.native.addTab({tabId: 'late-A', windowId: 'origin', bindingSessionId: 'chat-A',
      sharedSessionIds: ['chat-A'], url: 'https://example.test/late'});
    await h.browser.state(h.surface.id);
    await h.bind(owner === 'same' ? 'first-http-view' : 'second-http-view');
    const winner = h.bindings.get(h.request.requestId);
    assert.ok(winner, 'a competing preparation must actually have completed before releasing the first');
    const token = h.leases.get(h.request.requestId)?.token;
    assert.ok(token);
    assert.equal(h.leases.get(h.request.requestId)?.ended, false);
    assert.deepEqual((await h.browser.prepare(h.request)).linkedSources?.map(row => row.id), ['article-A', 'late-A'],
      'the accepted binding has its own verified, immutable source set');
    const endsBefore = h.native.requests.filter(row => row.method === 'context/navigation-end').length;

    gate.resume();
    const delayed = await first;
    assert.equal(h.bindings.get(h.request.requestId), winner,
      'a late preparer must preserve the original winning binding object');
    assert.equal(h.leases.get(h.request.requestId)?.token, token,
      'the winning Native token must not be replaced');
    assert.equal(h.leases.get(h.request.requestId)?.ended, false,
      'a stale proof failure must not end a lease already owned by the winner');
    assert.equal(h.native.requests.filter(row => row.method === 'context/navigation-end').length, endsBefore,
      'the losing preparation must not send an end for the accepted request');
    if (owner === 'different') {
      assert.deepEqual(delayed, {ok: false, code: 'scope-mismatch'},
        'a different HTTP owner cannot adopt the accepted request');
    }

    assert.deepEqual((await h.browser.prepare(h.request)).linkedSources?.map(row => row.id), ['article-A', 'late-A']);
    const read = await h.browser.read({...h.request, sourceId: 'late-A', documentId: 'document-late-A',
      query: {kind: 'read', offset: 0}});
    assert.equal(read.view.text, h.text, 'the winning request must remain usable after the loser settles');
    assert.equal(h.browser.actionsAvailable(h.request), false);
    assert.equal(h.native.requests.some(row => row.method.startsWith('context/action')), false);
  });
}

test('canceling a matching preparation retry must not end the accepted request', async t => {
  const h = await setup(t);
  await h.bind('accepted-http-view');
  const winner = h.bindings.get(h.request.requestId);
  const token = h.leases.get(h.request.requestId)?.token;
  assert.ok(winner);
  assert.ok(token);
  assert.deepEqual((await h.browser.prepare(h.request)).linkedSources?.map(row => row.id), ['article-A']);
  const endsBefore = h.native.requests.filter(row => row.method === 'context/navigation-end').length;
  const retryAbort = new AbortController();
  const gate = h.native.pauseNextLinkedScope();
  t.after(gate.resume);
  // Existing gate for verifying an expected proof, before its Native reply.
  // The retry shares the accepted binding but owns only its own HTTP wait.
  const retry = h.browser.bindConversationRequest(h.surface.id, h.request.sessionId,
    h.request.requestId, (await h.browser.readConversationView(h.surface.id)).stamp,
    'accepted-http-view', AbortSignal.any([h.request.signal, retryAbort.signal]))
    .then(() => ({ok: true as const}), () => ({ok: false as const}));
  await gate.entered;
  retryAbort.abort(new Error('controlled retry cancellation'));
  assert.deepEqual(await retry, {ok: false}, 'the retry wait must actually have been canceled');
  assert.equal(h.bindings.get(h.request.requestId), winner);
  assert.equal(h.leases.get(h.request.requestId)?.token, token);
  assert.equal(h.leases.get(h.request.requestId)?.ended, false,
    'an HTTP retry cancellation is not cancellation of the accepted Native owner');
  assert.equal(h.native.requests.filter(row => row.method === 'context/navigation-end').length, endsBefore);
  gate.resume();
  assert.deepEqual((await h.browser.prepare(h.request)).linkedSources?.map(row => row.id), ['article-A']);
  const read = await h.browser.read({...h.request, sourceId: 'article-A', documentId: 'document-article-A',
    query: {kind: 'read', offset: 0}});
  assert.equal(read.view.text, h.text, 'the original accepted request remains usable after the retry is canceled');
});

test('canceling the initial preparer must not end a binding already accepted by a matching retry', async t => {
  const h = await setup(t);
  const creatorAbort = new AbortController();
  const gate = h.native.pauseNextLinkedScope();
  t.after(gate.resume);
  const creator = h.browser.bindConversationRequest(h.surface.id, h.request.sessionId,
    h.request.requestId, (await h.browser.readConversationView(h.surface.id)).stamp,
    'accepted-http-view', AbortSignal.any([h.request.signal, creatorAbort.signal]))
    .then(() => ({ok: true as const}), () => ({ok: false as const}));
  await gate.entered;
  const winner = h.bindings.get(h.request.requestId);
  const token = h.leases.get(h.request.requestId)?.token;
  assert.ok(winner, 'the creator has published its Native-bound owner before the proof verification wait');
  assert.ok(token, 'this gate must be after Native bind, not the earlier metadata proof');
  assert.equal(h.leases.get(h.request.requestId)?.ended, false);

  await h.bind('accepted-http-view');
  assert.equal(h.bindings.get(h.request.requestId), winner,
    'the completed matching retry must have reused this exact binding');
  assert.deepEqual((await h.browser.prepare(h.request)).linkedSources?.map(row => row.id), ['article-A']);
  const endsBefore = h.native.requests.filter(row => row.method === 'context/navigation-end').length;
  creatorAbort.abort(new Error('controlled initial preparer cancellation'));
  assert.deepEqual(await creator, {ok: false}, 'the initial caller must actually have been canceled');
  assert.equal(h.bindings.get(h.request.requestId), winner);
  assert.equal(h.leases.get(h.request.requestId)?.token, token);
  assert.equal(h.leases.get(h.request.requestId)?.ended, false,
    'the creator cannot clean up an owner already accepted by another preparation');
  assert.equal(h.native.requests.filter(row => row.method === 'context/navigation-end').length, endsBefore);
  gate.resume();
  assert.deepEqual((await h.browser.prepare(h.request)).linkedSources?.map(row => row.id), ['article-A']);
  const read = await h.browser.read({...h.request, sourceId: 'article-A', documentId: 'document-article-A',
    query: {kind: 'read', offset: 0}});
  assert.equal(read.view.text, h.text, 'the accepted request remains usable after the first caller is canceled');
});
