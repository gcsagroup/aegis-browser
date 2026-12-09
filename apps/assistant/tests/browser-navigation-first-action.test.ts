import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test, type TestContext} from 'node:test';
import type {SessionId} from '@deepseek-ai/dsh-session/types';
import type {SessionRequestId} from '@deepseek-ai/dsh-api-session-controller/types';
import {createNativeFixture} from './support/native.ts';

// Actual NativeBrowserClient and framed channel; controlled Native documents,
// read grants and action replies. This is not Chromium or real-model acceptance.
const originalURL = 'https://example.test/rules';
const nextURL = 'https://example.test/form';
const freshBody = 'CURRENT FORM: the name field is initially unchanged.';
const freshRef = '12345678-1234-1234-1234-123456789ac1';
type Options = {sameDocument?: boolean; hold?: boolean; url?: string; unknown?: boolean; wrongStamp?: boolean};

async function setup(t: TestContext, options: Options = {}) {
  const sid = 'first-action-session' as SessionId, rid = 'first-action-request' as SessionRequestId;
  const turn = new AbortController(), origin = new AbortController(), token = randomUUID();
  const entered = Promise.withResolvers<void>(), released = Promise.withResolvers<void>();
  const url = options.url ?? (options.sameDocument ? originalURL + '#form' : nextURL);
  const nextDocument = options.sameDocument ? 'document-original' : 'document-current';
  let field = 'UNCHANGED', fills = 0, observations = 0, approvals = 0, currentRef: string | undefined;
  const native = createNativeFixture({navigationVersion: 2, linkedReadSupported: true,
    async navigationReply(method, payload) {
      if (method === 'context/navigation-bind') return {token, sourceId: payload.sourceId, sourceStamp: payload.sourceStamp};
      if (method === 'context/navigation-end') return {ended: true};
      assert.equal(method, 'context/navigation'); assert.equal(payload.token, token);
      assert.equal(payload.sessionId, sid); assert.equal(payload.requestId, rid);
      assert.equal(payload.operation, 'navigate'); assert.equal(payload.sourceId, 'A');
      assert.equal(payload.target, 'current'); assert.equal(payload.url, url);
      native.navigate('A', {url, documentId: nextDocument, text: freshBody});
      const targetStamp = options.wrongStamp ? randomUUID() : source.tab.linkedStamp;
      entered.resolve(); if (options.hold) await released.promise;
      return {operation: 'navigate', dispatch: 'dispatched', targetId: 'A', targetStamp,
        navigation: options.unknown ? {status: 'unknown'} : {status: 'committed', url},
        presentation: {status: 'shown'}};
    },
    actionReply(method, payload) {
      assert.equal(payload.sessionId, sid); assert.equal(payload.requestId, rid);
      if (method === 'context/action-end') {currentRef = undefined; return {inputStopped: true};}
      const grant = source.context.grants.get(sid); assert.ok(grant);
      assert.equal(payload.revision, grant.revision, 'Begin and action use the latest acknowledged Native read revision');
      const document = grant.documents.find(row => row.tabId === 'A'); assert.ok(document);
      assert.equal(document.documentId, source.tab.record.documentId); assert.equal(document.url, source.tab.record.url);
      if (method === 'context/action-begin') return {accepted: true};
      assert.equal(method, 'context/action');
      assert.deepEqual(payload.document, document, 'the old captured document cannot borrow the new grant');
      const identity = {sourceId: 'A', documentId: document.documentId, url: document.url,
        truncated: false, inputStopped: true};
      if (payload.query.operation === 'observe') {
        ++observations; currentRef = freshRef;
        return {...identity, status: 'observed', ref: currentRef,
          nodes: [{node_id: 7, form_control_type: 10, field_value: field}], view: {active: true, rootScroller: null}};
      }
      assert.equal(payload.query.operation, 'fill'); assert.equal(payload.query.nodeId, 7);
      assert.equal(payload.query.ref, currentRef); currentRef = undefined;
      field = payload.query.text; ++fills;
      return {...identity, status: 'applied', ref: null, nodes: [], view: null};
    },
  });
  t.after(async () => {released.resolve(); await native.close();});
  const source = native.addTab({tabId: 'A', url: originalURL, documentId: 'document-original', text: 'ORIGINAL RULES',
    bindingSessionId: sid, sharedSessionIds: [sid]});
  native.addTab({tabId: 'B', url: 'https://example.test/sibling', documentId: 'document-sibling', text: 'UNCHANGED SIBLING',
    bindingSessionId: sid, sharedSessionIds: [sid]});
  native.browser.configureSessions({async createSession() {assert.fail('navigation cannot create another SID');}, async verifySession() {}});
  const surface = await native.open('first-action-view'), initial = await native.browser.state(surface.id);
  assert.equal(initial.sessionId, sid); assert.ok(initial.selectionKey);
  const request = {sessionId: sid, requestId: rid, signal: turn.signal};
  await native.browser.bindPrompt(surface.id, sid, rid, initial.selectionKey, false, {id: 'first-action-origin', signal: origin.signal});
  const original = await native.browser.prepare(request); assert.equal(original.sources.find(row => row.id === 'A')?.documentId, 'document-original');
  const oldReadRevision = source.context.grants.get(sid)!.revision;
  const calls = (method: string) => native.requests.filter(row => row.method === method);
  const approve = async () => {++approvals; return {outcome: 'allowed-once' as const, grantScope: 'task' as const};};
  const navigate = () => native.browser.navigateBrowser({...request, url}); // Public default target is current.
  const noEntry = () => {
    assert.equal(calls('context/action-permission').filter(row => row.payload.operation === 'grant').length, 0);
    assert.equal(calls('context/action-begin').length, 0); assert.equal(calls('context/action').length, 0);
    assert.equal(fills, 0); assert.equal(observations, 0);
  };
  const cannotEnter = async () => {
    assert.equal(native.browser.actionToolsAvailable(sid, rid), false);
    const before = approvals;
    await assert.rejects(native.browser.authorizeActions({...request, signal: new AbortController().signal}, approve));
    assert.equal(approvals, before, 'terminal or unproved ownership cannot ask again');
    assert.equal(calls('context/action-begin').length, 0); assert.equal(calls('context/action').length, 0); assert.equal(fills, 0);
  };
  const firstEntry = async () => {
    const fresh = await native.browser.prepare(request), page = fresh.sources.find(row => row.id === 'A');
    assert.equal(fresh.status, 'ready'); assert.ok(page); assert.equal(page.documentId, nextDocument);
    assert.equal(page.url, url); assert.equal(page.text, freshBody);
    assert.equal(fresh.sources.find(row => row.id === 'B')?.text, 'UNCHANGED SIBLING');
    const permission = await native.browser.authorizeActions(request, approve);
    assert.equal(permission.allowed, true); assert.equal(permission.scope, 'task');
    const observed = await native.browser.action({...request, sourceId: 'A', documentId: page.documentId, query: {operation: 'observe'}});
    assert.equal(observed.status, 'observed'); assert.equal(observed.ref, freshRef);
    const filled = await native.browser.action({...request, sourceId: 'A', documentId: page.documentId,
      query: {operation: 'fill', ref: observed.ref!, nodeId: 7, text: 'FRESH DOCUMENT VALUE'}});
    assert.equal(filled.status, 'applied'); assert.equal(filled.inputStopped, true);
    assert.equal(field, 'FRESH DOCUMENT VALUE'); assert.equal(fills, 1); assert.equal(observations, 1); assert.equal(approvals, 1);
    const grants = calls('context/action-permission').filter(row => row.payload.operation === 'grant'); assert.equal(grants.length, 1);
    const grant = grants[0]!.payload;
    assert.equal(grant.readRevision, source.context.grants.get(sid)!.revision);
    assert.ok(grant.readRevision > oldReadRevision); assert.equal(grant.sessionId, sid); assert.equal(grant.requestId, rid);
    assert.deepEqual(calls('context/action-begin').map(row => [row.payload.sessionId, row.payload.requestId,
      row.payload.revision, row.payload.permissionRevision]), [[sid, rid, grant.readRevision, permission.revision]]);
    assert.equal(calls('context/action-end').length, 0, 'first entry never retires and revives the same CU RID');
    assert.equal(calls('context/navigation').length, 1);
  };
  return {native, source, surface, sid, rid, request, turn, origin, navigate, noEntry, cannotEnter, firstEntry,
    entered: entered.promise, release: () => released.resolve(), approve, approvals: () => approvals, field: () => field, calls};
}

for (const sameDocument of [false, true]) test('unopened current navigation admits first task CU on the fresh ' +
  (sameDocument ? 'same document' : 'same-origin document'), {timeout: 10_000}, async t => {
  const h = await setup(t, {sameDocument}); h.noEntry();
  const receipt = await h.navigate(); assert.equal(receipt.navigation.status, 'committed'); assert.equal(receipt.presentation.status, 'shown');
  h.noEntry(); await h.firstEntry();
});

test('an in-flight unopened navigation cannot admit CU before its actual reply and fresh pins', {timeout: 10_000}, async t => {
  const h = await setup(t, {hold: true}), pending = h.navigate(); await h.entered;
  assert.equal(h.native.browser.actionsAvailable(h.request), false);
  assert.equal(h.native.browser.workspaceActionSignal(h.sid, h.rid), undefined,
    'an unopened navigation cannot create a competing workspace lease while it owns the handoff');
  await assert.rejects(h.native.browser.authorizeActions(h.request, h.approve)); assert.equal(h.approvals(), 0); h.noEntry();
  h.release(); assert.equal((await pending).navigation.status, 'committed'); await h.firstEntry();
});

test('exact preparation cancellation before navigation dispatch preserves the unopened original document', {timeout: 10_000}, async t => {
  const h = await setup(t), preparation = new AbortController(), reason = new Error('proposal superseded before Native navigation');
  // ready was settled by bindPrompt. run() first resumes ready, then awaits its
  // preflight callback; this microtask cancels before its next dispatch check.
  const pending = h.native.browser.navigateBrowser({...h.request, url: nextURL}, {preparationSignal: preparation.signal});
  queueMicrotask(() => preparation.abort(reason));
  await assert.rejects(pending, reason);
  assert.equal(h.request.signal.aborted, false); assert.equal(h.origin.signal.aborted, false);
  assert.equal(h.calls('context/navigation').length, 0); h.noEntry();
  assert.equal(h.native.browser.actionsAvailable(h.request), true, 'a cancelled unowned proposal cannot end this first CU entry');
  const permission = await h.native.browser.authorizeActions(h.request, h.approve); assert.equal(permission.allowed, true);
  const observed = await h.native.browser.action({...h.request, sourceId: 'A', documentId: 'document-original', query: {operation: 'observe'}});
  assert.ok(observed.ref);
  const result = await h.native.browser.action({...h.request, sourceId: 'A', documentId: 'document-original',
    query: {operation: 'fill', ref: observed.ref, nodeId: 7, text: 'ORIGINAL DOCUMENT VALUE'}});
  assert.equal(result.status, 'applied'); assert.equal(h.field(), 'ORIGINAL DOCUMENT VALUE');
  assert.equal(h.approvals(), 1); assert.equal(h.calls('context/action-begin').length, 1);
  assert.equal(h.calls('context/action-end').length, 0);
});

for (const boundary of ['ended', 'declined', 'grant-attempted', 'workspace-lease'] as const) test('current navigation cannot renew CU already ' + boundary,
  {timeout: 10_000}, async t => {
    const h = await setup(t);
    let workspace: AbortSignal | undefined;
    if (boundary === 'ended') await h.native.browser.endActions(h.sid, h.rid);
    else if (boundary === 'declined') await assert.rejects(h.native.browser.authorizeActions(h.request,
      async () => ({outcome: 'rejected'})), /用户未允许/);
    else if (boundary === 'workspace-lease') {
      workspace = h.native.browser.workspaceActionSignal(h.sid, h.rid); assert.ok(workspace); assert.equal(workspace.aborted, false);
    }
    else await h.native.browser.authorizeActions(h.request, h.approve);
    await h.navigate(); await h.cannotEnter();
    if (workspace) assert.equal(workspace.aborted, true, 'the existing workspace owner retains ordinary navigation retirement');
    assert.equal(h.calls('context/action-permission').filter(row => row.payload.operation === 'grant').length,
      boundary === 'grant-attempted' ? 1 : 0);
  });

for (const boundary of ['end', 'Stop', 'revoke', 'navigation-end'] as const) test('late current navigation proof cannot undo ' + boundary,
  {timeout: 10_000}, async t => {
    const h = await setup(t, {hold: true}), pending = h.navigate();
    const settled = pending.then(() => undefined, () => undefined); await h.entered;
    if (boundary === 'end') await h.native.browser.endActions(h.sid, h.rid);
    else if (boundary === 'Stop') h.origin.abort(new Error('explicit caller Stop'));
    else if (boundary === 'navigation-end') await h.native.browser.endBrowserNavigation(h.sid, h.rid);
    else await h.native.browser.actionPermission(h.surface.id, h.sid, 'revoke');
    h.release(); await settled; await h.cannotEnter(); h.noEntry();
    if (boundary === 'navigation-end') assert.equal(h.calls('context/action-end').length, 0, 'no CU runner existed to stop');
  });

for (const [name, options] of [
  ['cross-origin', {url: 'https://other.test/form'}], ['unknown', {unknown: true}], ['wrong stamp', {wrongStamp: true}],
] as const) test('unopened navigation with ' + name + ' cannot acquire a first CU grant', {timeout: 10_000}, async t => {
  const h = await setup(t, options); await h.navigate(); await h.cannotEnter(); h.noEntry();
});
