import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test, type TestContext} from 'node:test';
import type {BrowserContextPreparation} from '../src/host/browser-context.ts';
import {createNativeFixture} from './support/native.ts';

// Controlled cache-order regression. Native frames are synthetic; no Native,
// Host or model. This does not identify the unique cause of the real GH run.
// Only the producer-side fixture tab is changed. Node Binding/registry is never
// edited: loading reaches it through a real context/catalog round trip.
const oldUrl = 'https://example.test/form', newUrl = 'https://example.test/guide';
const ref = '12345678-1234-1234-1234-123456789abc';

async function setup(t: TestContext, loading: boolean, freshReadable = true) {
  const sessionId = 'loading-cache-session' as BrowserContextPreparation['sessionId'];
  const turn = new AbortController();
  const request: BrowserContextPreparation = {sessionId,
    requestId: 'loading-cache-request' as BrowserContextPreparation['requestId'], signal: turn.signal};
  const token = randomUUID(), entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  let epoch = 0, field = '', fills = 0, returnedProof = false;
  const native = createNativeFixture({navigationVersion: 2,
    async navigationReply(method, payload) {
      if (method === 'context/navigation-bind') return {token, sourceId: payload.sourceId, sourceStamp: payload.sourceStamp};
      if (method === 'context/navigation-end') return {ended: true};
      assert.equal(method, 'context/navigation'); assert.equal(payload.token, token);
      assert.equal(payload.sessionId, sessionId); assert.equal(payload.requestId, request.requestId);
      assert.equal(payload.target, 'current'); assert.equal(payload.url, newUrl);
      const oldDocumentId = source.tab.record.documentId;
      assert.equal(oldDocumentId, 'document-A');
      if (loading) {
        native.navigate('A', {documentId: null, url: newUrl, text: 'LOADING'});
        const cached = await native.browser.state(surface.id);
        assert.equal(cached.document, null, 'real catalog reconciles a loading document into Node');
        assert.equal(cached.tabs.find(row => row.tabId === 'A')?.shared, true,
          'the user did not withdraw the shared tab while its document is loading');
        assert.equal(native.browser.actionToolsAvailable(sessionId, request.requestId), false,
          'loading cache makes the existing getter false before the valid proof arrives');
      }
      entered.resolve(); await release.promise;
      // Physical commit now exists, but its coalesced context/changed notice is
      // deliberately not delivered before this reply. A subsequent real
      // catalog request returns the actual committed document and stamp.
      source.tab.record = {...source.tab.record, documentId: 'document-next', url: newUrl};
      source.tab.text = 'COMMITTED GUIDE BODY'; source.tab.linkedStamp = randomUUID();
      ++source.context.revision;
      if (!freshReadable) {
        // The earlier commit/proof cannot replace a subsequent fresh catalog
        // that no longer exposes a readable current document.
        source.tab.record = {...source.tab.record, documentId: null};
        ++source.context.revision;
      }
      returnedProof = true;
      return {operation: 'navigate', dispatch: 'dispatched', targetId: 'A', targetStamp: source.tab.linkedStamp,
        navigation: {status: 'committed', url: newUrl}, presentation: {status: 'shown'},
        cuContinuation: {changeKind: 'new-document', oldDocumentId, newDocumentId: 'document-next', permissionRevision: epoch}};
    },
    actionReply(method, payload) {
      if (method === 'context/action-begin') return {accepted: true};
      if (method === 'context/action-end') return {inputStopped: true};
      assert.equal(method, 'context/action');
      const identity = {sourceId: 'A', documentId: payload.document.documentId, url: payload.document.url,
        inputStopped: true, truncated: false};
      if (payload.query.operation === 'observe') return {...identity, status: 'observed', ref,
        nodes: [{node_id: 7, form_control_type: 23, field_value: field}], view: {active: true, rootScroller: null}};
      assert.equal(payload.query.operation, 'fill'); assert.equal(payload.document.documentId, 'document-next');
      assert.equal(payload.query.ref, ref); assert.equal(payload.query.nodeId, 7);
      field = payload.query.text; ++fills;
      return {...identity, status: 'applied', ref: null, nodes: [], view: null};
    }});
  t.after(async () => {release.resolve(); await native.close();});
  const source = native.addTab({tabId: 'A', documentId: 'document-A', url: oldUrl,
    text: 'ORIGINAL FORM', bindingSessionId: sessionId, sharedSessionIds: [sessionId]});
  native.browser.configureSessions({async createSession() {assert.fail('existing fixture session');}, async verifySession() {}});
  const surface = await native.open('loading-cache-surface');
  const state = await native.browser.state(surface.id); assert.ok(state.selectionKey);
  await native.browser.bindPrompt(surface.id, sessionId, request.requestId, state.selectionKey);
  assert.equal((await native.browser.prepare(request)).status, 'ready');
  const permission = await native.browser.authorizeActions(request, async () => ({outcome: 'allowed-once', grantScope: 'task'}));
  epoch = permission.revision;
  await native.browser.action({...request, sourceId: 'A', documentId: 'document-A', query: {operation: 'observe'}});
  const calls = (method: string) => native.requests.filter(row => row.method === method);
  const navigate = () => native.browser.navigateBrowser({...request, url: newUrl});
  async function freshFill() {
    assert.equal(native.browser.actionExecutionEnded(sessionId, request.requestId), false,
      'a loading cache is not evidence that the valid original CU owner ended');
    assert.equal(native.browser.actionNavigationPending(sessionId, request.requestId), true);
    const fresh = await native.browser.refreshActionContext(request);
    assert.equal(fresh?.sources[0]?.documentId, 'document-next');
    assert.equal(fresh?.sources[0]?.text, 'COMMITTED GUIDE BODY');
    const next = {...request, sourceId: 'A', documentId: 'document-next'};
    assert.equal((await native.browser.action({...next, query: {operation: 'observe'}})).status, 'observed');
    assert.equal((await native.browser.action({...next, query: {operation: 'fill', ref, nodeId: 7, text: 'POST-COMMIT'}})).status, 'applied');
    assert.equal(field, 'POST-COMMIT'); assert.equal(fills, 1);
    assert.equal(calls('context/action-end').length, 0);
  }
  async function assertRetired() {
    assert.equal(native.browser.actionExecutionEnded(sessionId, request.requestId), true);
    assert.equal(native.browser.actionToolsAvailable(sessionId, request.requestId), false);
    const begins = calls('context/action-begin').length;
    await assert.rejects(native.browser.action({...request, signal: new AbortController().signal,
      sourceId: 'A', documentId: 'document-next', query: {operation: 'observe'}}));
    assert.equal(calls('context/action-begin').length, begins);
    assert.deepEqual(calls('context/action').map(row => row.payload.query.operation), ['observe']);
    assert.equal(fills, 0); assert.equal(field, '');
  }
  return {native, request, surface, turn, entered: entered.promise, commit: () => release.resolve(),
    navigate, freshFill, assertRetired, proofWasReturned: () => returnedProof};
}

for (const loading of [false, true]) test(`valid current navigation proof with ${loading ? 'loading' : 'warm'} cached catalog retains the live task`, {timeout: 15000}, async t => {
  const h = await setup(t, loading), pending = h.navigate();
  await h.entered; h.commit();
  const receipt = await pending;
  assert.equal(receipt.dispatch, 'dispatched'); assert.equal(receipt.navigation.status, 'committed');
  assert.equal(receipt.presentation.status, 'shown'); assert.equal(h.proofWasReturned(), true);
  await h.freshFill();
});

test('Stop while the catalog is loading remains final when the committed proof arrives late', {timeout: 15000}, async t => {
  const h = await setup(t, true), pending = h.navigate();
  const outcome = pending.then(() => 'resolved', () => 'rejected');
  await h.entered; h.turn.abort(new Error('controlled Stop'));
  assert.equal(await outcome, 'rejected');
  h.commit(); await h.native.browser.actionPermission(h.surface.id, h.request.sessionId, 'state');
  await h.assertRetired();
});

test('unsharing the loading tab cannot be reversed by a later valid navigation proof', {timeout: 15000}, async t => {
  const h = await setup(t, true), pending = h.navigate();
  await h.entered;
  const state = await h.native.browser.state(h.surface.id); assert.ok(state.selectionKey);
  await h.native.browser.share(h.surface.id, h.request.sessionId, 'A', false, state.selectionKey);
  h.commit();
  const receipt = await pending;
  assert.equal(receipt.navigation.status, 'committed', 'a public commit remains a real browser fact');
  await h.assertRetired();
});

test('an earlier valid proof cannot bypass a fresh catalog with no readable target', {timeout: 15000}, async t => {
  const h = await setup(t, true, false), pending = h.navigate();
  await h.entered; h.commit();
  const receipt = await pending;
  assert.equal(receipt.navigation.status, 'committed');
  assert.equal(h.proofWasReturned(), true);
  assert.equal((await h.native.browser.state(h.surface.id)).document, null);
  await h.assertRetired();
});
