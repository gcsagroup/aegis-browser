import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {conversationNative} from './support/conversation-native.ts';
import type {BrowserContextPreparation} from '../src/host/browser-context.ts';

async function setup(t: TestContext, version = 3, long = false, empty = false) {
  const text = 'ACTUAL-CONTROLLED-NATIVE-PAGE';
  const n = conversationNative({workspaceVersion: 1, workspaceActionsVersion: 1, workspaceControlVersion: 1, workspaceCurrentSourceVersion: 1,
    linkedReadSupported: true, linkedViewReadVersion: version,
    pageReply() {return {text, page: {contentVersion: 'd'.repeat(64), totalBytes: text.length, scanTruncated: false,
      offset: 0, endOffset: text.length, nextOffset: null, text, matchCount: 0, matches: [], sections: [], nextSectionIndex: null, status: 'complete'}};}});
  t.after(() => n.native.close());
  const browser = n.native.browser;
  browser.configureSessions({async createSession() {throw Error('No implicit conversation');}, async verifySession() {}});
  n.native.addTab({tabId: 'current', windowId: 'origin', bindingSessionId: 'page-B', sharedSessionIds: [], url: 'https://example.test/current', activate: true});
  if (!empty) for (let i = 0; i < (long ? 10 : 2); i++) n.native.addTab({tabId: `source-${i}`, windowId: 'origin',
    bindingSessionId: 'chat-A', sharedSessionIds: ['chat-A'],
    url: `https://example.test/${i}/` + (long ? 'a'.repeat(4000) : ''), title: long ? '中'.repeat(512) : `Article ${i}`});
  const surface = await n.native.open('directory-view', 'origin'); await browser.state(surface.id);
  const view = await browser.selectConversationView(surface.id, 'chat-A', (await browser.readConversationView(surface.id)).stamp);
  const request = {sessionId: 'chat-A', requestId: 'directory-rid', signal: AbortSignal.timeout(5000)} as BrowserContextPreparation;
  await browser.bindConversationRequest(surface.id, request.sessionId, request.requestId, view.stamp, 'directory-http', request.signal);
  return {...n, browser, surface, view, request, text};
}

test('v3 source discovery and resolution carry only frozen metadata; only read actually obtains a body', async t => {
  const h = await setup(t), prepared = await h.browser.prepare(h.request);
  assert.deepEqual(prepared.sourceDirectory, {version: 1, total: 2});
  assert.equal(h.browser.sourceDirectoryAvailable('chat-A', h.request.requestId), true, 'tools.resolve uses the exact already claimed RID');
  const page = await h.browser.listSourceDirectory(h.request);
  assert.deepEqual(page.items.map(s => s.id), ['source-0', 'source-1']);
  const source = await h.browser.resolveReferenceReadDocument(h.request, 'source-1');
  assert.equal(source?.documentId, 'document-source-1');
  assert.equal(await h.browser.resolveReferenceReadDocument(h.request, 'not-a-source'), undefined);
  assert.equal(h.native.requests.filter(r => r.method === 'context/reference-read').length, 0);
  assert.equal(h.browser.actionsAvailable(h.request), false);
  assert.equal((await h.browser.read({...h.request, sourceId: source!.id, documentId: source!.documentId,
    query: {kind: 'read', offset: 0}})).view.text, h.text);
  assert.equal(h.native.requests.filter(r => r.method === 'context/reference-read').length, 1);
  assert.equal(h.native.requests.some(r => r.method.startsWith('context/action')), false);
});

test('long v3 metadata paginates under the existing ten-member cap and cursors cannot cross requests', async t => {
  const h = await setup(t, 3, true);
  const first = await h.browser.listSourceDirectory(h.request); assert.ok(first.nextCursor); assert.equal(first.total, 10);
  const following = await h.browser.listSourceDirectory(h.request, first.nextCursor);
  assert.ok(following.items.length > 0);
  assert.equal(following.items[0]!.id, `source-${first.items.length}`);
  await assert.rejects(h.browser.listSourceDirectory({...h.request, sessionId: 'chat-B'} as BrowserContextPreparation, first.nextCursor));
  const next = {...h.request, requestId: 'directory-next-rid'} as BrowserContextPreparation;
  await h.browser.bindConversationRequest(h.surface.id, 'chat-A', next.requestId, h.view.stamp, 'directory-next-http', next.signal);
  await assert.rejects(h.browser.listSourceDirectory(next, first.nextCursor));
  assert.equal((await h.browser.listSourceDirectory(next)).total, 10);
  assert.equal(h.native.requests.filter(r => r.method === 'context/reference-read').length, 0);
});

test('frozen source discovery does not expand on additions or revive a withdrawn original document', async t => {
  const h = await setup(t), original = await h.browser.listSourceDirectory(h.request);
  h.native.addTab({tabId: 'late', windowId: 'origin', bindingSessionId: 'chat-A', sharedSessionIds: ['chat-A'], url: 'https://example.test/late'});
  const state = await h.browser.state(h.surface.id);
  await h.browser.share(h.surface.id, 'chat-A', 'source-1', false, state.selectionKey!, undefined, undefined,
    {viewStamp: h.view.stamp, currentSourceKey: state.currentSourceKey!});
  assert.deepEqual(await h.browser.listSourceDirectory(h.request), original, 'metadata is submission history, not renewed permission');
  assert.equal(await h.browser.resolveReferenceReadDocument(h.request, 'late'), undefined);
  const source = await h.browser.resolveReferenceReadDocument(h.request, 'source-1'); assert.ok(source);
  await assert.rejects(h.browser.read({...h.request, sourceId: source.id, documentId: source.documentId, query: {kind: 'read', offset: 0}}));
  assert.equal((await h.browser.read({...h.request, sourceId: 'source-0', documentId: 'document-source-0', query: {kind: 'read', offset: 0}})).view.text, h.text);
});

for (const loss of ['surface', 'view-ABA', 'end'] as const)
test(`directory and resolution require their original owner after ${loss}`, async t => {
  const h = await setup(t); await h.browser.listSourceDirectory(h.request);
  if (loss === 'surface') h.native.closeSurface(h.surface.id);
  if (loss === 'view-ABA') {h.replace(h.surface.id, 'chat-C'); h.replace(h.surface.id, 'chat-A');}
  if (loss === 'end') await h.browser.endBrowserNavigation('chat-A', h.request.requestId);
  await assert.rejects(h.browser.listSourceDirectory(h.request));
  await assert.rejects(h.browser.resolveReferenceReadDocument(h.request, 'source-0'));
});

test('an empty v3 directory still belongs to its request; v2 does not acquire the new directory capability', async t => {
  const empty = await setup(t, 3, false, true);
  assert.deepEqual(await empty.browser.listSourceDirectory(empty.request), {version: 1, total: 0, items: [], nextCursor: null});
  await empty.browser.endBrowserNavigation('chat-A', empty.request.requestId);
  await assert.rejects(empty.browser.listSourceDirectory(empty.request));
  const old = await setup(t, 2);
  assert.equal((await old.browser.prepare(old.request)).sourceDirectory, undefined);
  assert.equal(old.browser.sourceDirectoryAvailable('chat-A', old.request.requestId), false);
  await assert.rejects(old.browser.listSourceDirectory(old.request));
});
