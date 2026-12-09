import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test, type TestContext} from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import type {SessionId} from '@deepseek-ai/dsh-session/types';
import type {SessionRequestId} from '@deepseek-ai/dsh-api-session-controller/types';
import type {BrowserContextProvider} from '../src/host/browser-context.ts';
import type {BrowserDocument} from '../src/browser/context.ts';
import type {ActionPermissionState} from '../src/browser/action-permission.ts';
import {readBrowserNavigationReceipt, type BrowserNavigationReceipt} from '../src/browser/navigation.ts';
import {createNativeFixture} from './support/native.ts';

// Real NativeClient/channel frames with controlled Native facts, not Chromium,
// a real model, or a proof that the producer physically stopped renderer input.
const sourceUrl = 'https://example.test/form';
const destination = 'https://example.test/guide?private=fixture-only#section';
const oldRef = '12345678-1234-1234-1234-123456789abc';
const freshRef = '12345678-1234-1234-1234-123456789abd';
type NativeFixture = ReturnType<typeof createNativeFixture>;
type WireReply = {
  operation: 'navigate' | 'activate'; dispatch: 'dispatched' | 'not-dispatched' | 'unknown';
  targetId?: string; targetStamp?: string; createdTabId?: string;
  navigation: {status: 'committed' | 'unknown' | 'not-requested' | 'error'; url?: string};
  presentation: {status: 'shown' | 'unknown' | 'not-shown'};
  cuContinuation?: unknown;
};
type Options = {
  version?: number; kind?: 'new-document' | 'same-document'; url?: string; pureNoOp?: boolean; noOpUrl?: string; nativeEndedAtNoOp?: boolean; grantScope?: 'task' | 'session';
  cu?: 'live' | 'none' | 'authorized' | 'ended'; proof?: boolean; holdReply?: boolean; holdAcceptPermission?: boolean; rejectReopen?: boolean; tabCommands?: boolean;
  rewrite?: (reply: WireReply, native: NativeFixture) => WireReply;
};
const publicReceipt = (url = destination, targetId = 'A'): BrowserNavigationReceipt => {
  const display = new URL(url); display.search = ''; display.hash = '';
  return {kind: 'aegis-browser-navigation', operation: 'navigate', sourceId: 'A', targetId,
    dispatch: 'dispatched', navigation: {status: 'committed', displayUrl: display.href}, presentation: {status: 'shown'}};
};
const proofWith = (reply: WireReply, changes: Record<string, unknown>): WireReply => {
  assert.ok(reply.cuContinuation && typeof reply.cuContinuation === 'object' && !Array.isArray(reply.cuContinuation));
  return {...reply, cuContinuation: {...reply.cuContinuation, ...changes}};
};


async function setup(t: TestContext, options: Options = {}) {
  const sid = 'continuation-session' as SessionId, rid = 'continuation-request' as SessionRequestId;
  const turn = new AbortController(), origin = new AbortController(), token = randomUUID();
  const navigationEntered = Promise.withResolvers<void>(), navigationRelease = Promise.withResolvers<void>();
  const acceptancePermissionEntered = Promise.withResolvers<void>(), acceptancePermissionRelease = Promise.withResolvers<void>();
  let privateReplyReady = false, permissionHeld = false, beginCalls = 0;
  let reopenRejection: {permissionRevision: number; readRevision: number} | undefined;
  const url = options.url ?? destination, kind = options.kind ?? 'new-document', cu = options.cu ?? 'live';
  let epoch = 0, observations = 0, field = '', acceptedFills = 0, currentRef: string | undefined;
  let approvals = 0, onReadFailure: ((payload: Record<string, any>) => void) | undefined;
  let noOpProducerProof: {before: string; after: string} | undefined;
  let nativeOwnerEnded = false;
  const native = createNativeFixture({navigationVersion: options.version ?? 2,
    ...options.tabCommands?{tabCommandReply:()=>{throw Error('the lifecycle test does not mutate tabs');}}:{},
    onReadFailure: payload => onReadFailure?.(payload),
    async navigationReply(method, payload) {
      if (method === 'context/navigation-bind') return {token, sourceId: payload.sourceId, sourceStamp: payload.sourceStamp};
      if (method === 'context/navigation-end') return {ended: true};
      assert.equal(method, 'context/navigation'); assert.equal(payload.sessionId, sid); assert.equal(payload.requestId, rid);
      assert.equal(payload.token, token);
      if (options.pureNoOp) {
        assert.equal(payload.operation, 'navigate'); assert.equal(payload.sourceId, 'A'); assert.equal(payload.url, url);
        const snapshot = () => JSON.stringify({document: source.tab.record,
          grant: source.context.grants.get(sid), stamp: source.tab.linkedStamp,
          currentRef, privateReplyReady, epoch, field, acceptedFills, beginCalls});
        if (options.nativeEndedAtNoOp) nativeOwnerEnded = true;
        const before = snapshot();
        const noOp = {operation: 'navigate' as const, dispatch: 'not-dispatched' as const,
          navigation: {status: 'not-requested' as const, ...options.noOpUrl ? {url: options.noOpUrl} : {}}, presentation: {status: 'not-shown' as const}};
        noOpProducerProof = {before, after: snapshot()};
        return noOp;
      }
      const oldDocumentId = source.tab.record.documentId; assert.ok(oldDocumentId);
      let targetId = 'A', targetStamp: string, newDocumentId: string;
      if (payload.operation === 'activate') {
        const child = source.context.tabs.get(String(payload.targetId)); assert.ok(child?.record.documentId);
        targetId = child.record.tabId; targetStamp = child.linkedStamp; newDocumentId = child.record.documentId;
      } else {
        assert.equal(payload.operation, 'navigate'); assert.equal(payload.sourceId, 'A'); assert.equal(payload.url, url);
        newDocumentId = kind === 'same-document' ? oldDocumentId : 'document-next';
        if (payload.target === 'new') {
          const child = native.addTab({tabId: 'new-child', url, documentId: newDocumentId, bindingSessionId: sid,
            creation: {kind: 'assistant-task', userInitiated: false, sourceTabId: 'A', sourceSessionId: sid, sourceRequestId: rid,
              sourceKind: 'browser-navigation'}});
          targetId = child.tabId; targetStamp = child.tab.linkedStamp;
        } else {
          native.navigate('A', {url, documentId: newDocumentId, text: 'FRESH-GUIDE-BODY'});
          targetStamp = source.tab.linkedStamp;
        }
      }
      let reply: WireReply = {operation: payload.operation, dispatch: 'dispatched', targetId, targetStamp,
        ...(payload.target === 'new' ? {createdTabId: targetId} : {}),
        navigation: payload.operation === 'activate' ? {status: 'not-requested'} : {status: 'committed', url},
        presentation: {status: 'shown'},
        ...(options.proof !== false && cu === 'live' ? {cuContinuation: {changeKind: kind, oldDocumentId, newDocumentId, permissionRevision: epoch}} : {})};
      if (options.rewrite) reply = options.rewrite(reply, native);
      privateReplyReady = true;
      currentRef = undefined; // Producer-side navigation invalidates old observation refs, not a new Node ref cache.
      navigationEntered.resolve();
      // The Native producer owns the nonterminal input ACK. This gate holds its
      // reply; it deliberately does not fake that ACK with terminal action-end.
      if (options.holdReply) await navigationRelease.promise;
      return reply;
    },
    permissionReply: options.holdAcceptPermission ? async (payload: Record<string, unknown>, state: ActionPermissionState) => {
      if ((privateReplyReady || noOpProducerProof) && payload.operation === 'state' && !permissionHeld) {
        permissionHeld = true; acceptancePermissionEntered.resolve(); await acceptancePermissionRelease.promise;
      }
      return state;
    } : undefined,
    actionReply(method, payload) {
      assert.equal(payload.sessionId, sid); assert.equal(payload.requestId, rid);
      if (nativeOwnerEnded && (method === 'context/action' || method === 'context/action-begin')) throw new Error('scope-mismatch');
      if (method === 'context/action-begin') {
        ++beginCalls;
        if (options.rejectReopen && beginCalls === 2) {
          reopenRejection = {permissionRevision: payload.permissionRevision, readRevision: payload.revision};
          throw new Error('canceled');
        }
        return {accepted: true};
      }
      if (method === 'context/action-end') {currentRef = undefined; return {inputStopped: true};}
      assert.equal(method, 'context/action'); assert.equal(payload.document.tabId, 'A');
      const identity = {sourceId: 'A', documentId: payload.document.documentId, url: payload.document.url,
        truncated: false, inputStopped: true};
      if (payload.query.operation === 'observe') {
        currentRef = ++observations === 1 ? oldRef : freshRef;
        return {...identity, status: 'observed', ref: currentRef,
          nodes: [{node_id: 7, form_control_type: 23, field_value: field}], view: {active: true, rootScroller: null}};
      }
      assert.equal(payload.query.operation, 'fill');
      if (payload.query.ref !== currentRef) throw new Error('observation-required');
      assert.equal(payload.query.nodeId, 7); currentRef = undefined;
      field = payload.query.text; ++acceptedFills;
      return {...identity, status: 'applied', ref: null, nodes: [], view: null};
    }});
  t.after(async () => {navigationRelease.resolve(); acceptancePermissionRelease.resolve(); await native.close();});
  const source = native.addTab({tabId: 'A', url: sourceUrl, documentId: 'document-A', text: 'ORIGINAL-FORM-BODY',
    bindingSessionId: sid, sharedSessionIds: [sid]});
  native.addTab({tabId: 'B', url: 'https://example.test/other', text: 'UNCHANGED-OTHER-BODY', bindingSessionId: sid, sharedSessionIds: [sid]});
  native.addTab({tabId: 'owned-child', bindingSessionId: sid, creation: {kind: 'assistant-task', userInitiated: false,
    sourceTabId: 'A', sourceSessionId: sid, sourceRequestId: rid}});
  native.browser.configureSessions({async createSession() {assert.fail('the existing source session is already bound');}, async verifySession() {}});
  const surface = await native.open('continuation-view'), state = await native.browser.state(surface.id);
  assert.equal(state.sessionId, sid); assert.ok(state.document && state.selectionKey);
  const before = state.document, request = {sessionId: sid, requestId: rid, signal: turn.signal};
  await native.browser.bindPrompt(surface.id, sid, rid, state.selectionKey, false, {id: 'continuation-origin', signal: origin.signal});
  const originalScope = await native.browser.prepare(request);
  assert.deepEqual(originalScope.sources.map(row => row.id), ['A', 'B']);
  if (cu !== 'none') {
    const permission = await native.browser.authorizeActions(request, async () => {++approvals; return {outcome: 'allowed-once', grantScope: options.grantScope ?? 'task'};});
    assert.equal(permission.allowed, true); assert.equal(permission.scope, options.grantScope ?? 'task'); epoch = permission.revision;
    if (cu !== 'authorized') {
      const observed = await native.browser.action({...request, sourceId: 'A', documentId: before.documentId, query: {operation: 'observe'}});
      assert.equal(observed.ref, oldRef);
    }
    if (cu === 'ended') await native.browser.endActions(sid, rid);
  }
  const calls = (method: string) => native.requests.filter(row => row.method === method);
  const permission = () => native.browser.actionPermission(surface.id, sid, 'state');
  const navigate = (target: 'current' | 'new' = 'current') => native.browser.navigateBrowser({...request, url, target});
  const refresh = () => native.browser.refreshActionContext(request);
  const assertPublic = (receipt: BrowserNavigationReceipt) => {
    assert.deepEqual(receipt, publicReceipt(url)); assert.deepEqual(readBrowserNavigationReceipt(receipt), receipt);
    assert.equal(Object.hasOwn(receipt, 'cuContinuation'), false);
  };
  const assertRetired = async () => {
    assert.equal(native.browser.actionExecutionEnded(sid, rid), true);
    assert.equal(native.browser.actionToolsAvailable(sid, rid), false);
    const beginCount = calls('context/action-begin').length;
    await assert.rejects(native.browser.action({...request, signal: new AbortController().signal, sourceId: 'A',
      documentId: source.tab.record.documentId!, query: {operation: 'observe'}}));
    assert.equal(calls('context/action-begin').length, beginCount, 'a rejected continuation cannot reopen Native input');
    assert.equal(acceptedFills, 0);
  };
  return {native, surface, state, before, source, sid, rid, request, turn, origin, epoch, url, calls, permission, navigate, refresh, assertPublic, assertRetired,
    navigationEntered: navigationEntered.promise, releaseReply: () => navigationRelease.resolve(),
    acceptancePermissionEntered: acceptancePermissionEntered.promise, releaseAcceptancePermission: () => acceptancePermissionRelease.resolve(),
    field: () => field, fills: () => acceptedFills, originalScope, approvals: () => approvals,
    reopenRejection: () => reopenRejection, noOpProducerProof: () => noOpProducerProof,
    armReadConflict(hook: (payload: Record<string, any>) => void) {onReadFailure = hook; native.failNextRead('stale-document');}};
}
type Harness = Awaited<ReturnType<typeof setup>>;
async function reached(entered: Promise<void>, pending: Promise<unknown>) {
  assert.equal(await Promise.race([entered.then(() => true), pending.then(() => false, () => false)]), true,
    'the public operation must reach the held Native boundary rather than failing during setup');
}
async function freshFill(h: Harness) {
  const fresh = await h.refresh(); assert.ok(fresh); assert.equal(fresh.status, 'ready');
  const page = fresh.sources.find(row => row.id === 'A'); assert.ok(page);
  assert.equal(page.documentId, h.source.tab.record.documentId); assert.equal(page.url, h.url); assert.equal(page.text, 'FRESH-GUIDE-BODY');
  assert.equal(fresh.sources.find(row => row.id === 'B')?.text, 'UNCHANGED-OTHER-BODY');
  const observed = await h.native.browser.action({...h.request, sourceId: 'A', documentId: page.documentId, query: {operation: 'observe'}});
  assert.equal(observed.ref, freshRef);
  const filled = await h.native.browser.action({...h.request, sourceId: 'A', documentId: page.documentId,
    query: {operation: 'fill', ref: freshRef, nodeId: 7, text: 'NEW-DOC-DRAFT'}});
  assert.equal(filled.status, 'applied'); assert.equal(h.field(), 'NEW-DOC-DRAFT'); assert.equal(h.fills(), 1);
}

test('v2 same-origin current commit continues the original task only through a fresh context and observation', {timeout: 15_000}, async t => {
  const h = await setup(t), initialPermission = await h.permission();
  const receipt = await h.navigate(); h.assertPublic(receipt);
  assert.equal(h.native.browser.actionNavigationPending(h.sid, h.rid), true);
  assert.equal(h.native.browser.actionExecutionEnded(h.sid, h.rid), false);
  assert.equal(h.calls('context/action-end').length, 0, 'a continuation is not terminal retirement followed by resurrection');
  await freshFill(h);
  assert.deepEqual(await h.permission(), initialPermission);
  assert.equal(h.calls('context/action-permission').filter(row => row.payload.operation === 'grant').length, 1);
  assert.deepEqual(h.calls('context/action-begin').map(row => [row.payload.sessionId, row.payload.requestId, row.payload.permissionRevision]),
    [[h.sid, h.rid, h.epoch], [h.sid, h.rid, h.epoch]]);
  assert.equal(h.calls('context/navigation').length, 1); assert.equal(h.calls('context/action-end').length, 0);
});

test('v2 verified fragment navigation refreshes the same document without reusing its previous observation', {timeout: 15_000}, async t => {
  const h = await setup(t, {kind: 'same-document', url: sourceUrl + '#results'}), beforePermission = await h.permission();
  h.assertPublic(await h.navigate()); assert.equal(h.source.tab.record.documentId, h.before.documentId);
  await freshFill(h); assert.deepEqual(await h.permission(), beforePermission);
  assert.equal(h.calls('context/navigation').length, 1); assert.equal(h.calls('context/action-end').length, 0);
});

test('v3 preserves the v2 same-origin CU continuation with a fresh observation',async t=>{
  const h=await setup(t,{version:3}),before=await h.permission();
  h.assertPublic(await h.navigate());assert.equal(h.native.browser.actionExecutionEnded(h.sid,h.rid),false);
  await freshFill(h);assert.deepEqual(await h.permission(),before);
  assert.equal(h.calls('context/action-end').length,0);assert.equal(h.calls('context/navigation').length,1);
});

test('a held capture copy cannot restore information after the formal request end',async t=>{
  const h=await setup(t,{version:3,tabCommands:true});h.assertPublic(await h.navigate());
  const provider:BrowserContextProvider=h.native.browser;
  assert.equal(provider.browserTabInfoAvailable?.(h.sid,h.rid),true);
  const gate=h.native.pauseNextRead('A'),pending=h.refresh();
  await gate.entered;await h.native.browser.endBrowserNavigation(h.sid,h.rid);
  assert.equal(provider.browserTabInfoAvailable?.(h.sid,h.rid),false);
  gate.resume();await pending;
  assert.equal(provider.browserTabInfoAvailable?.(h.sid,h.rid),false,'publishing the late candidate cannot reset the request terminal');
  await assert.rejects(h.native.browser.browserTabs(h.request));
});

test('malformed or misplaced private continuation is rejected at the Native protocol boundary', {timeout: 30_000}, async t => {
  const cases: {name: string; options?: Options; target?: 'new'; activate?: boolean; rewrite?: Options['rewrite']}[] = [
    {name: 'null proof', rewrite: reply => ({...reply, cuContinuation: null})},
    {name: 'missing new ID', rewrite: reply => {const proof = proofWith(reply, {}).cuContinuation; assert.ok(proof && typeof proof === 'object');
      const copy = {...proof}; Reflect.deleteProperty(copy, 'newDocumentId'); return {...reply, cuContinuation: copy};}},
    {name: 'extra proof field', rewrite: reply => proofWith(reply, {sourceId: 'A'})},
    {name: 'invalid kind', rewrite: reply => proofWith(reply, {changeKind: 'probably-new'})},
    {name: 'array kind cannot coerce into the enum', rewrite: reply => proofWith(reply, {changeKind: ['new-document']})},
    {name: 'object kind is not an enum string', rewrite: reply => proofWith(reply, {changeKind: {value: 'new-document'}})},
    {name: 'number kind is not an enum string', rewrite: reply => proofWith(reply, {changeKind: 1})},
    {name: 'empty old ID', rewrite: reply => proofWith(reply, {oldDocumentId: ''})},
    {name: 'non-string new ID', rewrite: reply => proofWith(reply, {newDocumentId: 7})},
    ...[-1, 0.5, Number.MAX_SAFE_INTEGER + 1].map(value => ({name: 'invalid epoch ' + value,
      rewrite: (reply: WireReply) => proofWith(reply, {permissionRevision: value})})),
    {name: 'same-document with different IDs', rewrite: reply => proofWith(reply, {changeKind: 'same-document'})},
    {name: 'new-document with equal IDs', rewrite: reply => proofWith(reply, {newDocumentId: 'document-A'})},
    {name: 'v1 cannot carry v2 proof', options: {version: 1}},
    {name: 'activate cannot carry continuation', activate: true},
    {name: 'new target cannot carry continuation', target: 'new'},
    {name: 'wrong current target', rewrite: reply => ({...reply, targetId: 'B'})},
    {name: 'uncommitted proof', rewrite: reply => ({...reply, navigation: {status: 'unknown'}})},
    {name: 'not-dispatched proof', rewrite: reply => ({...reply, dispatch: 'not-dispatched', navigation: {status: 'not-requested'}, presentation: {status: 'not-shown'}})},
  ];
  for (const row of cases) await t.test(row.name, async sub => {
    const h = await setup(sub, {...row.options, ...(row.rewrite ? {rewrite: row.rewrite} : {})});
    await assert.rejects(row.activate ? h.native.browser.activateBrowserTab({...h.request, sourceId: 'owned-child'}) : h.navigate(row.target),
      {code: 'protocol-error'});
    assert.equal(h.calls('context/navigation').length, 1);
    await h.assertRetired();
  });
});

test('a well-formed but stale or mismatched witness cannot erase the confirmed navigation or acquire new DOM', {timeout: 30_000}, async t => {
  const cases: {name: string; options: Options}[] = [
    {name: 'wrong old document', options: {rewrite: reply => proofWith(reply, {oldDocumentId: 'unrelated-old-document'})}},
    {name: 'wrong new document', options: {rewrite: reply => proofWith(reply, {newDocumentId: 'unrelated-new-document'})}},
    {name: 'wrong action epoch', options: {rewrite: reply => proofWith(reply, {permissionRevision: 99})}},
    {name: 'different full private URL with the same safe display', options: {rewrite: reply => ({...reply,
      navigation: {status: 'committed', url: 'https://example.test/guide?private=different#section'}})}},
    {name: 'wrong target stamp', options: {rewrite: reply => ({...reply, targetStamp: randomUUID()})}},
    {name: 'another shared document changed', options: {rewrite: (reply, native) => {
      native.navigate('B', {documentId: 'changed-other-document', text: 'CHANGED-OTHER-BODY'}); return reply;}}},
    {name: 'final commit is cross-origin', options: {url: 'https://other.test/guide?fixture-only=1'}},
  ];
  for (const row of cases) await t.test(row.name, async sub => {
    const h = await setup(sub, row.options), receipt = await h.navigate(); h.assertPublic(receipt);
    await h.assertRetired();
    assert.equal(h.calls('context/navigation').length, 1); assert.equal(h.calls('context/action-begin').length, 1);
    assert.equal(h.calls('context/action-permission').filter(entry => entry.payload.operation === 'grant').length, 1);
  });
});

test('the continuation never authorizes an old-document batch action or an old observation ref', {timeout: 20_000}, async t => {
  await t.test('old-document action before refresh keeps the existing terminal rejection contract', async sub => {
    const h = await setup(sub), receipt = await h.navigate(); h.assertPublic(receipt);
    await assert.rejects(h.native.browser.action({...h.request, sourceId: 'A', documentId: h.before.documentId,
      query: {operation: 'fill', ref: oldRef, nodeId: 7, text: 'MUST-NOT-WRITE'}}), {code: 'stale-document'});
    await h.assertRetired(); assert.equal(h.calls('context/action').length, 1);
  });
  await t.test('a refreshed grant still needs a fresh Native observation', async sub => {
    const h = await setup(sub); h.assertPublic(await h.navigate());
    const fresh = await h.refresh(); assert.ok(fresh); assert.equal(fresh.status, 'ready');
    const page = fresh.sources.find(row => row.id === 'A'); assert.ok(page);
    await assert.rejects(h.native.browser.action({...h.request, sourceId: 'A', documentId: page.documentId,
      query: {operation: 'fill', ref: oldRef, nodeId: 7, text: 'MUST-NOT-WRITE'}}), {code: 'observation-required'});
    assert.equal(h.field(), ''); assert.equal(h.fills(), 0);
    const observed = await h.native.browser.action({...h.request, sourceId: 'A', documentId: page.documentId, query: {operation: 'observe'}});
    assert.equal(observed.ref, freshRef);
    const result = await h.native.browser.action({...h.request, sourceId: 'A', documentId: page.documentId,
      query: {operation: 'fill', ref: freshRef, nodeId: 7, text: 'FRESH-REF-ONLY'}});
    assert.equal(result.status, 'applied'); assert.equal(h.field(), 'FRESH-REF-ONLY'); assert.equal(h.fills(), 1);
  });
});

test('late Stop, revoke, owner and manual intent cannot revive CU or rewrite delivered navigation evidence', {timeout: 40_000}, async t => {
  const boundaries: {name: string; change: (h: Harness) => Promise<unknown> | void}[] = [
    {name: 'Stop', change: h => h.native.browser.endActions(h.sid, h.rid)},
    {name: 'turn cancellation', change: h => h.turn.abort(new Error('fixture turn stopped'))},
    {name: 'revoke', change: h => h.native.browser.actionPermission(h.surface.id, h.sid, 'revoke')},
    {name: 'origin lifetime', change: h => h.origin.abort(new Error('fixture view disposed'))},
    {name: 'surface owner closed', change: h => h.native.closeSurface(h.surface.id)},
    {name: 'same-SID selection ABA', async change(h) {h.native.activate('B'); h.native.activate('A'); await h.native.browser.state(h.surface.id);}},
    {name: 'history owner ABA', async change(h) {
      const state = await h.native.browser.state(h.surface.id); assert.ok(state.selectionKey);
      await h.native.browser.openHistory(h.surface.id, 'another-fixture-session', state.selectionKey);
      const other = await h.native.browser.state(h.surface.id); assert.equal(other.sessionId, 'another-fixture-session'); assert.ok(other.selectionKey);
      await h.native.browser.openHistory(h.surface.id, h.sid, other.selectionKey);
      assert.equal((await h.native.browser.state(h.surface.id)).sessionId, h.sid);
    }},
    {name: 'manual sharing ABA', async change(h) {
      const state = await h.native.browser.state(h.surface.id); assert.ok(state.selectionKey);
      const off = await h.native.browser.share(h.surface.id, h.sid, 'B', false, state.selectionKey); assert.ok(off.selectionKey);
      await h.native.browser.share(h.surface.id, h.sid, 'B', true, off.selectionKey);
    }},
  ];
  for (const boundary of boundaries) await t.test(boundary.name + ' during fresh capture', async sub => {
    const h = await setup(sub), receipt = await h.navigate(); h.assertPublic(receipt);
    const gate = h.native.pauseNextRead('A');
    const refresh = h.refresh(), outcome = refresh.then(value => ({kind: 'resolved' as const, value}), error => ({kind: 'rejected' as const, error}));
    try {
      await reached(gate.entered, refresh); await boundary.change(h); gate.resume();
      assert.equal((await outcome).kind, 'rejected');
      h.assertPublic(receipt); await h.assertRetired();
      assert.equal(h.calls('context/navigation').length, 1); assert.equal(h.calls('context/action-begin').length, 1);
    } finally {gate.resume();}
  });
  for (const row of [
    {name: 'origin during acceptance permission', gate: 'permission', retire: 'origin'},
    {name: 'surface during acceptance catalog', gate: 'catalog', retire: 'surface'},
    {name: 'context during acceptance catalog', gate: 'catalog', retire: 'context'},
  ] as const) await t.test(row.name + ' settles before the held reply is released', async sub => {
    const h = await setup(sub, {holdReply: true, holdAcceptPermission: row.gate === 'permission'});
    const pending = h.navigate(), outcome = pending.then(value => ({kind: 'resolved' as const, value}), error => ({kind: 'rejected' as const, error}));
    let catalogGate: ReturnType<NativeFixture['pauseNextCatalog']> | undefined;
    const timeout = new AbortController();
    try {
      await reached(h.navigationEntered, pending);
      // Commit already exists, but the private navigation reply is still held.
      // Drain the changed-event refresh with the public state API before gating
      // the next catalog, so this is acceptance rather than background work.
      await h.native.browser.state(h.surface.id);
      if (row.gate === 'catalog') catalogGate = h.native.pauseNextCatalog();
      h.releaseReply();
      await reached(catalogGate?.entered ?? h.acceptancePermissionEntered, pending);
      if (row.retire === 'origin') h.origin.abort(new Error('fixture acceptance origin retired'));
      else if (row.retire === 'surface') h.native.closeSurface(h.surface.id);
      else h.native.closeContext();
      const beforeRelease = await Promise.race([outcome, delay(1000, 'still-waiting' as const, {signal: timeout.signal})]);
      assert.ok(beforeRelease !== 'still-waiting' && beforeRelease.kind === 'resolved',
        'an owner-lifetime cancellation must settle known navigation before the held acceptance reply is released');
      h.assertPublic(beforeRelease.value); await h.assertRetired();
      assert.equal(h.calls('context/navigation').length, 1); assert.equal(h.calls('context/action-begin').length, 1);
    } finally {
      timeout.abort(); h.releaseReply(); h.releaseAcceptancePermission(); catalogGate?.resume();
      await outcome;
    }
  });
  await t.test('manual intent changed before a late valid proof preserves the committed public receipt', async sub => {
    const h = await setup(sub, {holdReply: true}), pending = h.navigate();
    try {
      await reached(h.navigationEntered, pending);
      const state = await h.native.browser.state(h.surface.id); assert.ok(state.selectionKey);
      const off = await h.native.browser.share(h.surface.id, h.sid, 'B', false, state.selectionKey); assert.ok(off.selectionKey);
      await h.native.browser.share(h.surface.id, h.sid, 'B', true, off.selectionKey);
      h.releaseReply(); h.assertPublic(await pending); await h.assertRetired();
      assert.equal(h.calls('context/navigation').length, 1);
    } finally {h.releaseReply();}
  });
  await t.test('cancellation before the private reply keeps cancellation final rather than inventing a public receipt', async sub => {
    const h = await setup(sub, {holdReply: true}), pending = h.navigate();
    const outcome = pending.then(value => ({kind: 'resolved' as const, value}), error => ({kind: 'rejected' as const, error}));
    try {
      await reached(h.navigationEntered, pending); h.turn.abort(new Error('fixture stopped before reply'));
      assert.equal((await outcome).kind, 'rejected'); h.releaseReply();
      assert.equal(h.source.tab.record.documentId, 'document-next', 'cancelling the RPC is not a rollback of a Native commit');
      await h.assertRetired(); assert.equal(h.calls('context/navigation').length, 1);
    } finally {h.releaseReply();}
  });
});

function sameDocumentEvent(h: Harness, phase: 'ready' | 'pending', after: BrowserDocument) {
  const bytes = Buffer.from(JSON.stringify({version: 2, kind: 'event', method: 'context/action-context-changed', payload: {
    contextId: h.source.context.contextId, revision: h.source.context.revision, sessionId: h.sid, requestId: h.rid,
    sourceId: 'A', changeKind: 'same-document', permissionRevision: h.epoch, oldDocument: h.before, newDocument: after, phase}}));
  const frame = Buffer.alloc(bytes.length + 4); frame.writeUInt32LE(bytes.length); bytes.copy(frame, 4); h.native.input.write(frame);
}

test('same-document RPC and generic facts do not consume a continuation twice or regress ready to pending', {timeout: 20_000}, async t => {
  for (const timing of ['before RPC reply', 'after RPC reply'] as const) await t.test(timing, async sub => {
    const h = await setup(sub, {kind: 'same-document', url: sourceUrl + '#next', holdReply: timing === 'before RPC reply'});
    const pending = h.navigate(), after = {...h.before, url: h.url};
    try {
      if (timing === 'before RPC reply') {
        await reached(h.navigationEntered, pending);
        sameDocumentEvent(h, 'ready', after); await h.permission();
        h.releaseReply();
      }
      const receipt = await pending; h.assertPublic(receipt);
      sameDocumentEvent(h, 'ready', after); sameDocumentEvent(h, 'pending', after);
      await h.permission(); // A real channel round-trip follows both Native event frames.
      assert.equal(h.native.browser.actionExecutionEnded(h.sid, h.rid), false);
      await freshFill(h);
      assert.equal(await h.refresh(), undefined, 'the consumed proof cannot be reused as lastProof');
      assert.equal(h.calls('context/action-begin').length, 2); assert.equal(h.calls('context/navigation').length, 1);
      const begins = h.calls('context/action-begin').length;
      sameDocumentEvent(h, 'pending', h.before); await h.permission();
      assert.equal(h.native.browser.actionExecutionEnded(h.sid, h.rid), true, 'a conflicting old document cannot regain the consumed slot');
      await assert.rejects(h.native.browser.action({...h.request, sourceId: 'A', documentId: h.before.documentId,
        query: {operation: 'fill', ref: oldRef, nodeId: 7, text: 'STALE-EVENT-WRITE'}}));
      assert.equal(h.field(), 'NEW-DOC-DRAFT'); assert.equal(h.fills(), 1);
      assert.equal(h.calls('context/action-begin').length, begins); h.assertPublic(receipt);
    } finally {h.releaseReply();}
  });
});
test('version, scope and original-CU boundaries do not grant continuation to legacy, foreign or ended requests', {timeout: 30_000}, async t => {
  await t.test('the optional version getter reflects only the exact immutable handshake binding', async sub => {
    const h = await setup(sub);
    // Optional public provider extension: old implementations compile and fail
    // the behavior assertion, rather than using any/casts to invent an API.
    const provider: BrowserContextProvider = h.native.browser;
    assert.equal(provider.browserNavigationVersion?.(h.sid, h.rid), 2);
    assert.equal(provider.browserNavigationVersion?.('foreign-session', h.rid), undefined);
    assert.equal(provider.browserNavigationVersion?.(h.sid, 'foreign-request'), undefined);
    await assert.rejects(h.native.browser.navigateBrowser({...h.request, sessionId: 'foreign-session' as SessionId, url: destination}), {code: 'unavailable'});
    assert.equal(h.calls('context/navigation').length, 0);
    await h.native.browser.endBrowserNavigation(h.sid, h.rid);
    assert.equal(h.native.browser.browserNavigationAvailable(h.sid, h.rid), false);
    await assert.rejects(h.navigate()); assert.equal(h.calls('context/navigation').length, 0, 'an expired v2 lease cannot fall back to a legacy navigation');
  });
  await t.test('unknown handshake version is not navigation support', async sub => {
    const h = await setup(sub, {version: 99, proof: false});
    const provider: BrowserContextProvider = h.native.browser;
    assert.equal(provider.browserNavigationVersion?.(h.sid, h.rid), undefined);
    assert.equal(h.native.browser.browserNavigationAvailable(h.sid, h.rid), false);
    await assert.rejects(h.navigate(), {code: 'unavailable'}); assert.equal(h.calls('context/navigation-bind').length, 0);
    assert.equal(h.calls('context/navigation').length, 0);
  });
  for (const options of [
    {version: 1, proof: false, cu: 'live'}, {version: 2, proof: false, cu: 'none'},
    {version: 2, proof: false, cu: 'authorized'}, {version: 2, proof: false, cu: 'ended'},
    {version: 2, proof: false, cu: 'live'}, {version: 2, proof: false, cu: 'live', url: 'https://other.test/guide'},
  ] satisfies Options[]) await t.test(JSON.stringify(options), async sub => {
    const h = await setup(sub, options), receipt = await h.navigate(); h.assertPublic(receipt);
    assert.equal(await h.refresh(), undefined); assert.equal(h.calls('context/navigation').length, 1);
    const begins = h.calls('context/action-begin').length, grants = h.calls('context/action-permission').filter(row => row.payload.operation === 'grant').length;
    await assert.rejects(h.native.browser.action({...h.request, sourceId: 'A', documentId: h.source.tab.record.documentId!, query: {operation: 'observe'}}));
    assert.equal(h.calls('context/action-begin').length, begins);
    assert.equal(h.calls('context/action-permission').filter(row => row.payload.operation === 'grant').length, grants);
    if (options.cu !== 'none') assert.equal(h.native.browser.actionExecutionEnded(h.sid, h.rid), true);
  });
  await t.test('no proof preserves an unknown outcome and does not retry navigation to guess success', async sub => {
    const h = await setup(sub, {proof: false, rewrite: reply => ({...reply, navigation: {status: 'unknown'}, presentation: {status: 'unknown'}})});
    const receipt = await h.navigate();
    assert.deepEqual(receipt, {kind: 'aegis-browser-navigation', operation: 'navigate', sourceId: 'A', targetId: 'A', dispatch: 'dispatched',
      navigation: {status: 'unknown'}, presentation: {status: 'unknown'}});
    await h.assertRetired(); assert.equal(h.calls('context/navigation').length, 1);
  });
});

test('one typed read conflict and valid ready fact after owned navigation require bounded fresh evidence, not terminal CU retirement', {timeout: 15000}, async t => {
  const h = await setup(t), beforePermission = await h.permission();
  const originalScope = JSON.stringify(h.originalScope);
  h.assertPublic(await h.navigate());
  assert.equal(h.native.browser.actionNavigationPending(h.sid, h.rid), true);
  assert.equal(h.native.browser.actionExecutionEnded(h.sid, h.rid), false);
  assert.equal(h.approvals(), 1); assert.equal(h.epoch, beforePermission.revision);
  const fullDocument = {...h.source.tab.record};
  const selectionStamp = h.source.context.selectionStamp;
  let conflictCount = 0, firstReadRevision = 0;
  h.armReadConflict(payload => {
    ++conflictCount;
    assert.equal(conflictCount, 1);
    assert.equal(payload.requestId, h.rid); assert.equal(payload.sessionId, h.sid);
    assert.equal(payload.query, undefined, 'ordinary new-document body read, not CU or page-read query');
    assert.equal(payload.document.documentId, 'document-next'); assert.equal(payload.document.url, h.url);
    const grant = h.source.context.grants.get(h.sid); assert.ok(grant);
    firstReadRevision = grant.revision; assert.equal(payload.revision, firstReadRevision);
    // Native InvalidateTab preserves pins but erases this read document; the
    // next real pins operation must renew it, not assume the old read revision.
    grant.documents = grant.documents.filter(doc => doc.tabId !== 'A');
    h.source.tab.text = 'AFTER-CONFLICT-FRESH-BODY';
    h.source.tab.linkedStamp = randomUUID(); h.native.emitChanged();
    const document = {profileId: h.state.document!.profileId, windowId: h.state.document!.windowId,
      tabId: 'A', documentId: 'document-next', url: h.url, title: fullDocument.title};
    const bytes = Buffer.from(JSON.stringify({version: 2, kind: 'event', method: 'context/action-context-changed', payload: {
      contextId: h.source.context.contextId, revision: h.source.context.revision,
      sessionId: h.sid, requestId: h.rid, sourceId: 'A', changeKind: 'same-document',
      permissionRevision: h.epoch, oldDocument: document, newDocument: document, phase: 'ready'}}));
    const frame = Buffer.alloc(bytes.length + 4); frame.writeUInt32LE(bytes.length); bytes.copy(frame, 4);
    h.native.input.write(frame); // The old typed read error frame was sent first.
  });
  const mark = h.native.requests.length;
  const result = await h.refresh().then(value => ({kind: 'resolved' as const, value}), error => ({kind: 'rejected' as const, error}));
  const rows = h.native.requests.slice(mark);
  const reads = rows.filter(row => row.method === 'context/read' && row.payload.document.tabId === 'A');
  const permissionAfter = await h.permission();
  t.diagnostic(JSON.stringify({schema: 'aegis.postcu-read-conflict-node-red.v1', conflictCount,
    outcome: result.kind, code: result.kind === 'rejected' ? result.error?.code : undefined,
    methods: rows.map(row => row.method), readRevisions: reads.map(row => row.payload.revision),
    actionEnded: h.native.browser.actionExecutionEnded(h.sid, h.rid), approvals: h.approvals(),
    permissionUnchanged: JSON.stringify(beforePermission) === JSON.stringify(permissionAfter)}));
  assert.equal(conflictCount, 1, 'the real framed RPC returned exactly one controlled typed read conflict');
  assert.deepEqual(h.source.tab.record, fullDocument, 'physical document/full URL/sharing did not change');
  assert.equal(h.source.context.selectionStamp, selectionStamp);
  assert.equal(JSON.stringify(h.originalScope), originalScope, 'the model-delivered old scope stays immutable');
  assert.equal(result.kind, 'resolved', 'a proven-live owner needs bounded fresh evidence rather than End on this read conflict');
  if (result.kind !== 'resolved') return;
  assert.ok(result.value); assert.equal(result.value.status, 'ready');
  assert.equal(result.value.sources.find(row => row.id === 'A')?.text, 'AFTER-CONFLICT-FRESH-BODY');
  assert.equal(result.value.sources.find(row => row.id === 'A')?.documentId, 'document-next');
  assert.equal(result.value.sources.find(row => row.id === 'B')?.text, 'UNCHANGED-OTHER-BODY');
  assert.equal(JSON.stringify(result.value).includes('FRESH-GUIDE-BODY'), false);
  assert.equal(JSON.stringify(result.value).includes('ORIGINAL-FORM-BODY'), false);
  assert.equal(reads.length, 2, 'exactly one failed read and one fresh RPC; no unbounded recovery');
  assert.ok(reads[1]!.payload.revision > firstReadRevision, 'erased document needs the validated fresh pins revision');
  assert.deepEqual(permissionAfter, beforePermission, 'read revision renewal does not regrant the action epoch');
  assert.equal(h.approvals(), 1);
  assert.equal(h.calls('context/action-permission').filter(row => row.payload.operation === 'grant').length, 1);
  assert.equal(h.calls('context/action-end').length, 0);
  assert.equal(h.calls('context/navigation').length, 1);
  assert.equal(h.native.browser.actionExecutionEnded(h.sid, h.rid), false);
  const document = result.value.sources.find(row => row.id === 'A')!;
  const observed = await h.native.browser.action({...h.request, sourceId: 'A', documentId: document.documentId, query: {operation: 'observe'}});
  assert.equal(observed.ref, freshRef);
  assert.equal((await h.native.browser.action({...h.request, sourceId: 'A', documentId: document.documentId,
    query: {operation: 'fill', ref: freshRef, nodeId: 7, text: 'POST-CONFLICT-CONTINUE'}})).status, 'applied');
  assert.equal(h.field(), 'POST-CONFLICT-CONTINUE'); assert.equal(h.fills(), 1);
  assert.equal(h.calls('context/action-end').length, 0);
  assert.deepEqual(h.calls('context/action-begin').map(row => [row.payload.sessionId,row.payload.requestId,row.payload.permissionRevision]),
    [[h.sid,h.rid,h.epoch],[h.sid,h.rid,h.epoch]]);
});

type ConflictHarness = Awaited<ReturnType<typeof setup>>;
function afterReadConflict(h: ConflictHarness, phase: 'pending' | 'ready' | 'retired') {
  const grant = h.source.context.grants.get(h.sid); assert.ok(grant);
  grant.documents = grant.documents.filter(doc => doc.tabId !== 'A');
  h.source.tab.text = 'AFTER-CONFLICT-FRESH-BODY';
  h.source.tab.linkedStamp = randomUUID(); h.native.emitChanged();
  const document = {profileId: h.state.document!.profileId, windowId: h.state.document!.windowId,
    tabId: 'A', documentId: 'document-next', url: h.url, title: h.source.tab.record.title};
  const bytes = Buffer.from(JSON.stringify({version: 2, kind: 'event', method: 'context/action-context-changed', payload: {
    contextId: h.source.context.contextId, revision: h.source.context.revision,
    sessionId: h.sid, requestId: h.rid, sourceId: 'A', changeKind: 'same-document',
    permissionRevision: h.epoch, oldDocument: document, newDocument: phase === 'retired' ? null : document, phase}}));
  const frame = Buffer.alloc(bytes.length + 4); frame.writeUInt32LE(bytes.length); bytes.copy(frame, 4);
  h.native.input.write(frame);
}
for (const boundary of ['Stop', 'revoke', 'retired', 'other-document', 'second-conflict', 'unmatched'] as const)
  test(`post-CU read recovery stays terminal for ${boundary}`, {timeout: 15000}, async t => {
    const h = await setup(t); h.assertPublic(await h.navigate());
    const originalScope = JSON.stringify(h.originalScope);
    let failures = 0, revoke: Promise<unknown> | undefined;
    h.armReadConflict(() => {
      ++failures;
      if (boundary === 'Stop') h.turn.abort(new Error('controlled post-CU Stop'));
      if (boundary === 'revoke') revoke = h.native.browser.actionPermission(h.surface.id, h.sid, 'revoke');
      if (boundary === 'other-document') h.native.navigate('B', {documentId: 'foreign-later-document', text: 'CHANGED-OTHER-BODY'});
      if (boundary !== 'unmatched') afterReadConflict(h, boundary === 'retired' ? 'retired' : 'ready');
      if (boundary === 'second-conflict' && failures === 1) h.native.failNextRead('stale-document');
    });
    const mark = h.native.requests.length;
    const result = await h.refresh().then(value => ({kind: 'resolved' as const, value}), error => ({kind: 'rejected' as const, error}));
    await revoke;
    const reads = h.native.requests.slice(mark).filter(row => row.method === 'context/read' && row.payload.document.tabId === 'A');
    t.diagnostic(JSON.stringify({boundary, outcome: result.kind, failures, reads: reads.length,
      methods: h.native.requests.slice(mark).map(row => row.method)}));
    assert.equal(result.kind, 'rejected');
    assert.equal(failures, boundary === 'second-conflict' ? 2 : 1);
    assert.equal(reads.length, boundary === 'second-conflict' ? 2 : 1);
    assert.equal(JSON.stringify(h.originalScope), originalScope);
    await h.assertRetired();
    assert.equal(h.approvals(), 1);
    assert.equal(h.calls('context/action-permission').filter(row => row.payload.operation === 'grant').length, 1);
    assert.equal(h.calls('context/action-begin').length, 1, 'no Begin is included in the recovery loop');
    assert.equal(h.calls('context/navigation').length, 1);
    assert.equal(h.calls('context/action').filter(row => row.payload.query.operation === 'fill').length, 0);
    afterReadConflict(h, 'ready'); await h.permission();
    assert.equal(h.native.browser.actionExecutionEnded(h.sid, h.rid), true, 'late ready cannot revive a terminal owner');
    assert.equal(h.calls('context/action-begin').length, 1);
  });

test('a pending successor waits for its matching ready phase before the one bounded fresh read', {timeout: 15000}, async t => {
  const h = await setup(t); h.assertPublic(await h.navigate());
  const beforePermission = await h.permission(), failed = Promise.withResolvers<void>();
  const originalScope = JSON.stringify(h.originalScope); let failures = 0;
  h.armReadConflict(() => {++failures; afterReadConflict(h, 'pending'); failed.resolve();});
  const mark = h.native.requests.length; let settled = false;
  const pending = h.refresh().then(value => {settled = true; return {kind: 'resolved' as const, value};},
    error => {settled = true; return {kind: 'rejected' as const, error};});
  await failed.promise; await h.permission(); await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(settled, false, 'a pending Native fact is not the input ACK');
  assert.equal(h.native.browser.actionExecutionEnded(h.sid, h.rid), false);
  assert.equal(h.calls('context/action-end').length, 0);
  assert.equal(h.native.requests.slice(mark).filter(row => row.method === 'context/pins').length, 1,
    'only the first failed capture grant exists before the matching ready fact');
  afterReadConflict(h, 'ready');
  const result = await pending;
  assert.equal(result.kind, 'resolved'); if (result.kind !== 'resolved') return;
  assert.ok(result.value); assert.equal(result.value.status, 'ready');
  assert.equal(result.value.sources.find(row => row.id === 'A')?.text, 'AFTER-CONFLICT-FRESH-BODY');
  assert.equal(JSON.stringify(result.value).includes('FRESH-GUIDE-BODY'), false);
  assert.equal(JSON.stringify(h.originalScope), originalScope);
  assert.equal(failures, 1);
  const reads = h.native.requests.slice(mark).filter(row => row.method === 'context/read' && row.payload.document.tabId === 'A');
  assert.equal(reads.length, 2); assert.ok(reads[1]!.payload.revision > reads[0]!.payload.revision);
  const observed = await h.native.browser.action({...h.request, sourceId: 'A', documentId: 'document-next', query: {operation: 'observe'}});
  assert.equal(observed.ref, freshRef);
  assert.equal((await h.native.browser.action({...h.request, sourceId: 'A', documentId: 'document-next',
    query: {operation: 'fill', ref: freshRef, nodeId: 7, text: 'POST-PENDING-CONTINUE'}})).status, 'applied');
  assert.equal(h.field(), 'POST-PENDING-CONTINUE'); assert.equal(h.fills(), 1);
  assert.equal(h.approvals(), 1); assert.deepEqual(await h.permission(), beforePermission);
  assert.equal(h.calls('context/action-end').length, 0); assert.equal(h.calls('context/navigation').length, 1);
  assert.equal(h.calls('context/action-begin').length, 2);
});

test('a physical refusal at reopen discards fresh evidence and never retries Native Begin or input', {timeout: 15000}, async t => {
  const h = await setup(t, {rejectReopen: true}); h.assertPublic(await h.navigate());
  const beforePermission = await h.permission(), originalScope = JSON.stringify(h.originalScope);
  let conflicts = 0;
  h.armReadConflict(() => {++conflicts; afterReadConflict(h, 'ready');});
  const mark = h.native.requests.length;
  const result = await h.refresh().then(value => ({kind: 'resolved' as const, value}), error => ({kind: 'rejected' as const, error}));
  const rows = h.native.requests.slice(mark), reads = rows.filter(row => row.method === 'context/read' && row.payload.document.tabId === 'A');
  t.diagnostic(JSON.stringify({boundary: 'physical-reopen-refused', outcome: result.kind,
    code: result.kind === 'rejected' ? result.error?.code : undefined, reads: reads.length,
    beginCalls: h.calls('context/action-begin').length, rejection: h.reopenRejection()}));
  assert.equal(result.kind, 'rejected'); if (result.kind === 'rejected') assert.equal(result.error.code, 'canceled');
  assert.equal(h.request.signal.aborted, false, 'the caller did not Stop; Native refused physical reuse');
  assert.equal(conflicts, 1); assert.equal(reads.length, 2);
  assert.equal(h.reopenRejection()?.permissionRevision, beforePermission.revision);
  assert.equal(h.reopenRejection()?.readRevision, reads[1]!.payload.revision);
  assert.ok(reads[1]!.payload.revision > reads[0]!.payload.revision);
  assert.equal(JSON.stringify(h.originalScope), originalScope, 'fresh candidate is not published on Begin refusal');
  await h.assertRetired();
  assert.equal(h.calls('context/action-begin').length, 2, 'one initial Begin and one refused reopen, with no replay');
  assert.equal(h.calls('context/navigation').length, 1);
  assert.equal(h.approvals(), 1);
  assert.equal(h.calls('context/action-permission').filter(row => row.payload.operation === 'grant').length, 1);
  assert.equal(h.calls('context/action').filter(row => row.payload.query.operation === 'fill').length, 0);
  afterReadConflict(h, 'ready'); await h.permission();
  assert.equal(h.native.browser.actionExecutionEnded(h.sid, h.rid), true);
  assert.equal(h.calls('context/action-begin').length, 2);
});

test('split-frame ready before the next catalog reply preserves the same bounded recovery', {timeout: 15000}, async t => {
  const h = await setup(t), beforePermission = await h.permission();
  const originalScope = JSON.stringify(h.originalScope);
  h.assertPublic(await h.navigate());
  assert.equal(h.native.browser.actionNavigationPending(h.sid, h.rid), true);
  assert.equal(h.native.browser.actionExecutionEnded(h.sid, h.rid), false);
  assert.equal(h.approvals(), 1); assert.equal(h.epoch, beforePermission.revision);
  const fullDocument = {...h.source.tab.record};
  const selectionStamp = h.source.context.selectionStamp;
  let conflictCount = 0, firstReadRevision = 0;
  const readyWritten = Promise.withResolvers<void>(), order: string[] = [];
  let catalogGate: ReturnType<typeof h.native.pauseNextCatalog> | undefined;
  let endedBeforeReady = false, heldBeforeReady = false;
  t.after(() => catalogGate?.resume());
  h.armReadConflict(payload => {
    ++conflictCount;
    assert.equal(conflictCount, 1);
    assert.equal(payload.requestId, h.rid); assert.equal(payload.sessionId, h.sid);
    assert.equal(payload.query, undefined, 'ordinary new-document body read, not CU or page-read query');
    assert.equal(payload.document.documentId, 'document-next'); assert.equal(payload.document.url, h.url);
    const grant = h.source.context.grants.get(h.sid); assert.ok(grant);
    firstReadRevision = grant.revision; assert.equal(payload.revision, firstReadRevision);
    // Native InvalidateTab preserves pins but erases this read document; the
    // next real pins operation must renew it, not assume the old read revision.
    grant.documents = grant.documents.filter(doc => doc.tabId !== 'A');
    h.source.tab.text = 'AFTER-CONFLICT-FRESH-BODY';
    catalogGate = h.native.pauseNextCatalog();
    order.push('typed-read-error-already-sent');
    void catalogGate.entered.then(() => order.push('next-catalog-held'));
    h.source.tab.linkedStamp = randomUUID(); h.native.emitChanged();
    const document = {profileId: h.state.document!.profileId, windowId: h.state.document!.windowId,
      tabId: 'A', documentId: 'document-next', url: h.url, title: fullDocument.title};
    const bytes = Buffer.from(JSON.stringify({version: 2, kind: 'event', method: 'context/action-context-changed', payload: {
      contextId: h.source.context.contextId, revision: h.source.context.revision,
      sessionId: h.sid, requestId: h.rid, sourceId: 'A', changeKind: 'same-document',
      permissionRevision: h.epoch, oldDocument: document, newDocument: document, phase: 'ready'}}));
    const frame = Buffer.alloc(bytes.length + 4); frame.writeUInt32LE(bytes.length); bytes.copy(frame, 4);
    setImmediate(() => {
      heldBeforeReady = order.includes('next-catalog-held');
      endedBeforeReady = h.native.browser.actionExecutionEnded(h.sid, h.rid);
      order.push('ready-frame-write');
      h.native.input.write(frame);
      order.push('catalog-resume-after-ready-write');
      catalogGate!.resume();
      readyWritten.resolve();
    }); // Error and producer invalidation are still synchronous; Ready is a separate I/O phase.
  });
  const mark = h.native.requests.length;
  const result = await h.refresh().then(value => ({kind: 'resolved' as const, value}), error => ({kind: 'rejected' as const, error}));
  await readyWritten.promise; await catalogGate!.entered;
  const rows = h.native.requests.slice(mark);
  const reads = rows.filter(row => row.method === 'context/read' && row.payload.document.tabId === 'A');
  const permissionAfter = await h.permission();
  t.diagnostic(JSON.stringify({schema: 'aegis.postcu-read-conflict-node-red.v1', conflictCount,
    outcome: result.kind, code: result.kind === 'rejected' ? result.error?.code : undefined,
    methods: rows.map(row => row.method), readRevisions: reads.map(row => row.payload.revision),
    actionEnded: h.native.browser.actionExecutionEnded(h.sid, h.rid), approvals: h.approvals(),
    permissionUnchanged: JSON.stringify(beforePermission) === JSON.stringify(permissionAfter)}));
  t.diagnostic(JSON.stringify({schema: 'aegis.postcu-split-ready-order.v1', order, heldBeforeReady, endedBeforeReady}));
  assert.equal(heldBeforeReady, true, 'Ready must precede the next catalog reply, not a manufactured catalog-first ordering');
  assert.deepEqual(order, ['typed-read-error-already-sent','next-catalog-held','ready-frame-write','catalog-resume-after-ready-write']);
  assert.equal(conflictCount, 1, 'the real framed RPC returned exactly one controlled typed read conflict');
  assert.deepEqual(h.source.tab.record, fullDocument, 'physical document/full URL/sharing did not change');
  assert.equal(h.source.context.selectionStamp, selectionStamp);
  assert.equal(JSON.stringify(h.originalScope), originalScope, 'the model-delivered old scope stays immutable');
  assert.equal(result.kind, 'resolved', 'a proven-live owner needs bounded fresh evidence rather than End on this read conflict');
  if (result.kind !== 'resolved') return;
  assert.ok(result.value); assert.equal(result.value.status, 'ready');
  assert.equal(result.value.sources.find(row => row.id === 'A')?.text, 'AFTER-CONFLICT-FRESH-BODY');
  assert.equal(result.value.sources.find(row => row.id === 'A')?.documentId, 'document-next');
  assert.equal(result.value.sources.find(row => row.id === 'B')?.text, 'UNCHANGED-OTHER-BODY');
  assert.equal(JSON.stringify(result.value).includes('FRESH-GUIDE-BODY'), false);
  assert.equal(JSON.stringify(result.value).includes('ORIGINAL-FORM-BODY'), false);
  assert.equal(reads.length, 2, 'exactly one failed read and one fresh RPC; no unbounded recovery');
  assert.ok(reads[1]!.payload.revision > firstReadRevision, 'erased document needs the validated fresh pins revision');
  assert.deepEqual(permissionAfter, beforePermission, 'read revision renewal does not regrant the action epoch');
  assert.equal(h.approvals(), 1);
  assert.equal(h.calls('context/action-permission').filter(row => row.payload.operation === 'grant').length, 1);
  assert.equal(h.calls('context/action-end').length, 0);
  assert.equal(h.calls('context/navigation').length, 1);
  assert.equal(h.native.browser.actionExecutionEnded(h.sid, h.rid), false);
  const document = result.value.sources.find(row => row.id === 'A')!;
  const observed = await h.native.browser.action({...h.request, sourceId: 'A', documentId: document.documentId, query: {operation: 'observe'}});
  assert.equal(observed.ref, freshRef);
  assert.equal((await h.native.browser.action({...h.request, sourceId: 'A', documentId: document.documentId,
    query: {operation: 'fill', ref: freshRef, nodeId: 7, text: 'POST-CONFLICT-CONTINUE'}})).status, 'applied');
  assert.equal(h.field(), 'POST-CONFLICT-CONTINUE'); assert.equal(h.fills(), 1);
  assert.equal(h.calls('context/action-end').length, 0);
  assert.deepEqual(h.calls('context/action-begin').map(row => [row.payload.sessionId,row.payload.requestId,row.payload.permissionRevision]),
    [[h.sid,h.rid,h.epoch],[h.sid,h.rid,h.epoch]]);
});

// No generic context/changed notification is emitted here: the held next
// catalog RPC is the recovery facts barrier itself, not background refresh.
function invalidateReadForBarrier(h: ConflictHarness) {
  const grant = h.source.context.grants.get(h.sid); assert.ok(grant);
  grant.documents = grant.documents.filter(doc => doc.tabId !== 'A');
  h.source.tab.text = 'AFTER-CONFLICT-FRESH-BODY';
  h.source.tab.linkedStamp = randomUUID(); ++h.source.context.revision;
}
function writeBarrierReady(h: ConflictHarness) {
  const document = {profileId: h.state.document!.profileId, windowId: h.state.document!.windowId,
    tabId: 'A', documentId: 'document-next', url: h.url, title: h.source.tab.record.title};
  const bytes = Buffer.from(JSON.stringify({version: 2, kind: 'event', method: 'context/action-context-changed', payload: {
    contextId: h.source.context.contextId, revision: h.source.context.revision,
    sessionId: h.sid, requestId: h.rid, sourceId: 'A', changeKind: 'same-document',
    permissionRevision: h.epoch, oldDocument: document, newDocument: document, phase: 'ready'}}));
  const frame = Buffer.alloc(bytes.length + 4); frame.writeUInt32LE(bytes.length); bytes.copy(frame, 4);
  h.native.input.write(frame);
}
for (const boundary of ['no-ready', 'barrier-error', 'Stop', 'revoke'] as const)
  test(`split-frame facts barrier stays terminal for ${boundary}`, {timeout: 15000}, async t => {
    const h = await setup(t); h.assertPublic(await h.navigate());
    const originalScope = JSON.stringify(h.originalScope), stopReason = new Error('controlled barrier Stop');
    const barrierArmed = Promise.withResolvers<void>();
    let failures = 0, gate: ReturnType<typeof h.native.pauseNextCatalog> | undefined;
    let packetsAtReadFailure = 0;
    t.after(() => gate?.resume());
    h.armReadConflict(() => {
      ++failures; invalidateReadForBarrier(h);
      packetsAtReadFailure = h.native.packets.length;
      if (boundary === 'Stop' || boundary === 'revoke') { gate = h.native.pauseNextCatalog(); barrierArmed.resolve(); }
      if (boundary === 'barrier-error') h.native.failNextCatalog(3);
    });
    const mark = h.native.requests.length;
    const pending = h.refresh().then(value => ({kind: 'resolved' as const, value}), error => ({kind: 'rejected' as const, error}));
    if (boundary === 'Stop' || boundary === 'revoke') {
      // Wait on an actual producer RPC gate, never a timer or private Binding.
      await barrierArmed.promise;
      assert.ok(gate); await gate.entered;
      assert.equal(h.native.browser.actionExecutionEnded(h.sid, h.rid), false);
      assert.equal(h.calls('context/action-end').length, 0);
      const sent = h.native.packets.slice(packetsAtReadFailure).filter(row => row.kind === 'request');
      assert.equal(sent.length, 1); assert.equal(sent[0]!.method, 'context/catalog');
      if (boundary === 'Stop') h.turn.abort(stopReason);
      else await h.native.browser.actionPermission(h.surface.id, h.sid, 'revoke');
      // A later valid frame cannot override Stop/revocation during this await.
      writeBarrierReady(h); gate.resume();
    }
    const result = await pending;
    const rows = h.native.requests.slice(mark), reads = rows.filter(row => row.method === 'context/read' && row.payload.document.tabId === 'A');
    const afterFailure = h.native.packets.slice(packetsAtReadFailure).filter(row => row.kind === 'request');
    const barrierCatalogs = afterFailure.filter(row => row.method === 'context/catalog');
    t.diagnostic(JSON.stringify({boundary, outcome: result.kind, code: result.kind === 'rejected' ? result.error?.code : undefined,
      reads: reads.length, barrierCatalogRequests: barrierCatalogs.length, failures}));
    assert.equal(result.kind, 'rejected');
    if (boundary === 'Stop' && result.kind === 'rejected') assert.equal(result.error, stopReason);
    if (boundary === 'barrier-error' && result.kind === 'rejected') assert.equal(result.error.code, 'stale-document', 'real typed catalog RPC refusal');
    assert.equal(failures, 1); assert.equal(reads.length, 1, 'a facts barrier never replays the failed body read without a matching successor');
    if (boundary === 'no-ready') assert.equal(barrierCatalogs.length, 2, 'one existing refresh roundtrip, with its first and stability catalogs');
    if (boundary === 'barrier-error') assert.equal(barrierCatalogs.length, 3, 'only existing catalog pagination stale retry budget, no extra facts loop');
    assert.equal(JSON.stringify(h.originalScope), originalScope);
    await h.assertRetired();
    assert.equal(h.approvals(), 1);
    assert.equal(h.calls('context/action-permission').filter(row => row.payload.operation === 'grant').length, 1);
    assert.equal(h.calls('context/action-begin').length, 1);
    assert.equal(h.calls('context/navigation').length, 1);
    assert.equal(h.calls('context/action').filter(row => row.payload.query.operation === 'fill').length, 0);
    writeBarrierReady(h); await h.permission();
    assert.equal(h.native.browser.actionExecutionEnded(h.sid, h.rid), true);
    assert.equal(h.calls('context/action-begin').length, 1, 'late Ready cannot reopen this owner');
  });

test('same-document hash proof followed by a same-URL read conflict needs fresh evidence on the same owner', {timeout: 15000}, async t => {
  const h = await setup(t, {kind: 'same-document', url: sourceUrl + '#guide'}), beforePermission = await h.permission();
  const originalScope = JSON.stringify(h.originalScope);
  h.assertPublic(await h.navigate());
  assert.equal(h.native.browser.actionNavigationPending(h.sid, h.rid), true);
  assert.equal(h.native.browser.actionExecutionEnded(h.sid, h.rid), false);
  assert.equal(h.approvals(), 1); assert.equal(h.epoch, beforePermission.revision);
  assert.equal(h.source.tab.record.documentId, h.before.documentId);
  assert.equal(h.before.url, sourceUrl); assert.equal(h.url, sourceUrl + '#guide');
  assert.equal(h.originalScope.sources.find(row => row.id === 'A')?.url, sourceUrl);
  assert.equal(h.source.tab.record.url, h.url);
  const fullDocument = {...h.source.tab.record};
  const selectionStamp = h.source.context.selectionStamp;
  let conflictCount = 0, firstReadRevision = 0;
  h.armReadConflict(payload => {
    ++conflictCount;
    assert.equal(conflictCount, 1);
    assert.equal(payload.requestId, h.rid); assert.equal(payload.sessionId, h.sid);
    assert.equal(payload.query, undefined, 'ordinary proof-target body read, not CU or page-read query');
    assert.equal(payload.document.documentId, h.before.documentId); assert.equal(payload.document.url, h.url);
    const grant = h.source.context.grants.get(h.sid); assert.ok(grant);
    firstReadRevision = grant.revision; assert.equal(payload.revision, firstReadRevision);
    // Native InvalidateTab preserves pins but erases this read document; the
    // next real pins operation must renew it, not assume the old read revision.
    grant.documents = grant.documents.filter(doc => doc.tabId !== 'A');
    h.source.tab.text = 'AFTER-CONFLICT-FRESH-BODY';
    h.source.tab.linkedStamp = randomUUID(); h.native.emitChanged();
    const document = {profileId: h.state.document!.profileId, windowId: h.state.document!.windowId,
      tabId: 'A', documentId: h.before.documentId, url: h.url, title: fullDocument.title};
    const bytes = Buffer.from(JSON.stringify({version: 2, kind: 'event', method: 'context/action-context-changed', payload: {
      contextId: h.source.context.contextId, revision: h.source.context.revision,
      sessionId: h.sid, requestId: h.rid, sourceId: 'A', changeKind: 'same-document',
      permissionRevision: h.epoch, oldDocument: document, newDocument: document, phase: 'ready'}}));
    const frame = Buffer.alloc(bytes.length + 4); frame.writeUInt32LE(bytes.length); bytes.copy(frame, 4);
    h.native.input.write(frame); // The old typed read error frame was sent first.
  });
  const mark = h.native.requests.length;
  const result = await h.refresh().then(value => ({kind: 'resolved' as const, value}), error => ({kind: 'rejected' as const, error}));
  const rows = h.native.requests.slice(mark);
  const reads = rows.filter(row => row.method === 'context/read' && row.payload.document.tabId === 'A');
  const permissionAfter = await h.permission();
  t.diagnostic(JSON.stringify({schema: 'aegis.postcu-samedoc-read-conflict-node-red.v1', predecessorKind: 'same-document',
    samePhysicalDocument: h.source.tab.record.documentId === h.before.documentId,
    originalUrl: h.before.url, proofTargetUrl: h.url, conflictCount,
    outcome: result.kind, code: result.kind === 'rejected' ? result.error?.code : undefined,
    methods: rows.map(row => row.method), readRevisions: reads.map(row => row.payload.revision),
    actionEnded: h.native.browser.actionExecutionEnded(h.sid, h.rid), approvals: h.approvals(),
    permissionUnchanged: JSON.stringify(beforePermission) === JSON.stringify(permissionAfter)}));
  assert.equal(conflictCount, 1, 'the real framed RPC returned exactly one controlled typed read conflict');
  assert.deepEqual(h.source.tab.record, fullDocument, 'physical document/full URL/sharing did not change');
  assert.equal(h.source.context.selectionStamp, selectionStamp);
  assert.equal(JSON.stringify(h.originalScope), originalScope, 'the model-delivered old scope stays immutable');
  assert.equal(result.kind, 'resolved', 'a proven-live owner needs bounded fresh evidence rather than End on this read conflict');
  if (result.kind !== 'resolved') return;
  assert.ok(result.value); assert.equal(result.value.status, 'ready');
  assert.equal(result.value.sources.find(row => row.id === 'A')?.text, 'AFTER-CONFLICT-FRESH-BODY');
  assert.equal(result.value.sources.find(row => row.id === 'A')?.documentId, h.before.documentId);
  assert.equal(result.value.sources.find(row => row.id === 'B')?.text, 'UNCHANGED-OTHER-BODY');
  assert.equal(JSON.stringify(result.value).includes('FRESH-GUIDE-BODY'), false);
  assert.equal(JSON.stringify(result.value).includes('ORIGINAL-FORM-BODY'), false);
  assert.equal(reads.length, 2, 'exactly one failed read and one fresh RPC; no unbounded recovery');
  assert.ok(reads[1]!.payload.revision > firstReadRevision, 'erased document needs the validated fresh pins revision');
  assert.deepEqual(permissionAfter, beforePermission, 'read revision renewal does not regrant the action epoch');
  assert.equal(h.approvals(), 1);
  assert.equal(h.calls('context/action-permission').filter(row => row.payload.operation === 'grant').length, 1);
  assert.equal(h.calls('context/action-end').length, 0);
  assert.equal(h.calls('context/navigation').length, 1);
  assert.equal(h.native.browser.actionExecutionEnded(h.sid, h.rid), false);
  const document = result.value.sources.find(row => row.id === 'A')!;
  const observed = await h.native.browser.action({...h.request, sourceId: 'A', documentId: document.documentId, query: {operation: 'observe'}});
  assert.equal(observed.ref, freshRef);
  assert.equal((await h.native.browser.action({...h.request, sourceId: 'A', documentId: document.documentId,
    query: {operation: 'fill', ref: freshRef, nodeId: 7, text: 'POST-CONFLICT-CONTINUE'}})).status, 'applied');
  assert.equal(h.field(), 'POST-CONFLICT-CONTINUE'); assert.equal(h.fills(), 1);
  assert.equal(h.calls('context/action-end').length, 0);
  assert.deepEqual(h.calls('context/action-begin').map(row => [row.payload.sessionId,row.payload.requestId,row.payload.permissionRevision]),
    [[h.sid,h.rid,h.epoch],[h.sid,h.rid,h.epoch]]);
});

test('same-document proof cannot recover a read conflict into a different target full URL', {timeout: 15000}, async t => {
  const h = await setup(t, {kind: 'same-document', url: sourceUrl + '#guide'});
  h.assertPublic(await h.navigate()); assert.equal(h.source.tab.record.documentId, h.before.documentId);
  const originalScope = JSON.stringify(h.originalScope), changedUrl = h.url + '-changed';
  let conflicts = 0;
  h.armReadConflict(() => {
    ++conflicts;
    const grant = h.source.context.grants.get(h.sid); assert.ok(grant);
    grant.documents = grant.documents.filter(document => document.tabId !== 'A');
    h.native.navigate('A', {url: changedUrl, documentId: h.before.documentId, text: 'FOREIGN-URL-BODY'});
    const before = {profileId: h.before.profileId, windowId: h.before.windowId,
      tabId: 'A', documentId: h.before.documentId, url: h.url, title: h.source.tab.record.title};
    const after = {...before, url: changedUrl};
    const bytes = Buffer.from(JSON.stringify({version: 2, kind: 'event', method: 'context/action-context-changed', payload: {
      contextId: h.source.context.contextId, revision: h.source.context.revision,
      sessionId: h.sid, requestId: h.rid, sourceId: 'A', changeKind: 'same-document',
      permissionRevision: h.epoch, oldDocument: before, newDocument: after, phase: 'ready'}}));
    const frame = Buffer.alloc(bytes.length + 4); frame.writeUInt32LE(bytes.length); bytes.copy(frame, 4);
    h.native.input.write(frame);
  });
  const mark = h.native.requests.length;
  const result = await h.refresh().then(value => ({kind: 'resolved' as const, value}), error => ({kind: 'rejected' as const, error}));
  assert.equal(conflicts, 1); assert.equal(result.kind, 'rejected');
  assert.equal(h.source.tab.record.documentId, h.before.documentId);
  assert.equal(h.source.tab.record.url, changedUrl);
  assert.equal(h.native.requests.slice(mark).filter(row => row.method === 'context/read' && row.payload.document.tabId === 'A').length, 1);
  assert.equal(JSON.stringify(h.originalScope), originalScope);
  await h.assertRetired();
  assert.equal(h.approvals(), 1);
  assert.equal(h.calls('context/action-permission').filter(row => row.payload.operation === 'grant').length, 1);
  assert.equal(h.calls('context/action-begin').length, 1);
  assert.equal(h.calls('context/navigation').length, 1);
  assert.equal(h.calls('context/action').filter(row => row.payload.query.operation === 'fill').length, 0);
});

test('a side-effect-free Native NoOp must not retire the still-valid old CU scope', {timeout: 15000}, async t => {
  const h = await setup(t, {pureNoOp: true});
  const permissionBefore = await h.permission(), oldScope = JSON.stringify(h.originalScope);
  const documentBefore = JSON.stringify(h.source.tab.record), grantBefore = JSON.stringify(h.source.context.grants.get(h.sid));
  const stampBefore = h.source.tab.linkedStamp, mark = h.native.requests.length;
  const receipt = await h.navigate();
  assert.deepEqual(receipt, {kind: 'aegis-browser-navigation', operation: 'navigate', sourceId: 'A',
    dispatch: 'not-dispatched', navigation: {status: 'not-requested'}, presentation: {status: 'not-shown'}});
  const proof = h.noOpProducerProof(); assert.ok(proof);
  assert.equal(proof.after, proof.before, 'producer returned before navigation, clearing refs, or preparing a private proof');
  const producer = JSON.parse(proof.before);
  assert.equal(producer.currentRef, oldRef); assert.equal(producer.privateReplyReady, false);
  assert.equal(producer.epoch, h.epoch); assert.equal(producer.beginCalls, 1);
  assert.equal(JSON.stringify(h.source.tab.record), documentBefore);
  assert.equal(JSON.stringify(h.source.context.grants.get(h.sid)), grantBefore);
  assert.equal(h.source.tab.linkedStamp, stampBefore);
  assert.equal(JSON.stringify(h.originalScope), oldScope);
  const observed = await h.native.browser.action({...h.request, sourceId: 'A', documentId: h.before.documentId,
    query: {operation: 'observe'}}).then(value => ({kind: 'resolved' as const, value}), error => ({kind: 'rejected' as const, error}));
  t.diagnostic(JSON.stringify({schema: 'aegis.navigation-noop-red.v1', outcome: observed.kind,
    code: observed.kind === 'rejected' ? observed.error?.code : undefined,
    actionEnded: h.native.browser.actionExecutionEnded(h.sid, h.rid),
    methods: h.native.requests.slice(mark).map(row => row.method),
    producerUnchanged: proof.before === proof.after, documentUnchanged: JSON.stringify(h.source.tab.record) === documentBefore,
    readGrantUnchanged: JSON.stringify(h.source.context.grants.get(h.sid)) === grantBefore}));
  assert.equal(observed.kind, 'resolved', 'NoOp did not change the live old scope; a fresh explicit observation must still be admitted');
  if (observed.kind !== 'resolved') return;
  assert.equal(observed.value.status, 'observed'); assert.equal(observed.value.documentId, h.before.documentId);
  assert.equal(observed.value.url, h.before.url); assert.equal(observed.value.ref, freshRef);
  assert.equal((await h.native.browser.action({...h.request, sourceId: 'A', documentId: h.before.documentId,
    query: {operation: 'fill', ref: freshRef, nodeId: 7, text: 'AFTER-NOOP-CONTINUE'}})).status, 'applied');
  assert.equal(h.field(), 'AFTER-NOOP-CONTINUE'); assert.equal(h.fills(), 1);
  assert.deepEqual(await h.permission(), permissionBefore);
  assert.equal(h.native.browser.actionExecutionEnded(h.sid, h.rid), false);
  assert.equal(h.native.browser.browserNavigationAvailable(h.sid, h.rid), false, 'NoOp may finish the independent navigation lease, never revive it');
  assert.equal(h.calls('context/action-end').length, 0);
  assert.equal(h.calls('context/action-begin').length, 1, 'the old Begin is not replayed');
  assert.equal(h.calls('context/action-permission').filter(row => row.payload.operation === 'grant').length, 1);
  assert.equal(h.approvals(), 1); assert.equal(h.calls('context/navigation').length, 1);
  assert.equal(JSON.stringify(h.originalScope), oldScope);
  assert.equal(JSON.stringify(h.source.tab.record), documentBefore); assert.equal(h.source.tab.linkedStamp, stampBefore);
});

test('a pure NoOp keeps a live session-granted scope without renewing its permission or Begin', {timeout: 15000}, async t => {
  const h = await setup(t, {pureNoOp: true, grantScope: 'session'}), before = await h.permission();
  await h.navigate();
  const observed = await h.native.browser.action({...h.request, sourceId: 'A', documentId: h.before.documentId, query: {operation: 'observe'}});
  assert.equal(observed.ref, freshRef);
  assert.equal((await h.native.browser.action({...h.request, sourceId: 'A', documentId: h.before.documentId,
    query: {operation: 'fill', ref: freshRef, nodeId: 7, text: 'SESSION-NOOP'}})).status, 'applied');
  assert.equal(h.field(), 'SESSION-NOOP'); assert.deepEqual(await h.permission(), before);
  assert.equal(h.calls('context/action-end').length, 0); assert.equal(h.calls('context/action-begin').length, 1);
  assert.equal(h.approvals(), 1); assert.equal(h.calls('context/navigation').length, 1);
  assert.equal(h.calls('context/action-permission').filter(row => row.payload.operation === 'grant').length, 1);
});

test('a Native-ended owner cannot be revived by NoOp even when session permission is still allowed', {timeout: 15000}, async t => {
  // Models Prepare/ACK followed by a Native terminal decision. NoOp means no
  // navigation dispatch; it does not attest the prior physical Actor owner.
  const h = await setup(t, {pureNoOp: true, nativeEndedAtNoOp: true, grantScope: 'session'});
  const before = await h.permission(); assert.equal(before.allowed, true); assert.equal(before.scope, 'session');
  await h.navigate(); assert.deepEqual(await h.permission(), before);
  const mark = h.native.requests.length;
  await assert.rejects(h.native.browser.action({...h.request, sourceId: 'A', documentId: h.before.documentId,
    query: {operation: 'observe'}}), {code: 'scope-mismatch'});
  assert.equal(h.native.requests.slice(mark).filter(row => row.method === 'context/action').length, 1,
    'the unchanged grant is not an Owns proof; Native refuses the explicit action');
  assert.equal(h.native.browser.actionExecutionEnded(h.sid, h.rid), true);
  assert.deepEqual(await h.permission(), before, 'persistent session permission can remain allowed after physical End');
  assert.equal(h.calls('context/action-begin').length, 1); assert.equal(h.calls('context/navigation').length, 1);
  assert.equal(h.approvals(), 1); assert.equal(h.fills(), 0);
  assert.equal(h.calls('context/action-permission').filter(row => row.payload.operation === 'grant').length, 1);
});

for (const boundary of ['Stop', 'revoke', 'source', 'other-document', 'selection'] as const)
  test(`NoOp held validation does not retain ${boundary}`, {timeout: 15000}, async t => {
    const h = await setup(t, {pureNoOp: true}), originalScope = JSON.stringify(h.originalScope);
    const gate = h.native.pauseNextCatalog(), stop = new Error('controlled NoOp Stop');
    t.after(() => gate.resume());
    const pending = h.navigate().then(value => ({kind: 'resolved' as const, value}), error => ({kind: 'rejected' as const, error}));
    await gate.entered;
    assert.equal(h.native.browser.actionExecutionEnded(h.sid, h.rid), false);
    if (boundary === 'Stop') h.turn.abort(stop);
    if (boundary === 'revoke') await h.native.browser.actionPermission(h.surface.id, h.sid, 'revoke');
    if (boundary === 'source') h.native.navigate('A', {url: sourceUrl + '/changed', documentId: 'changed-document'});
    if (boundary === 'other-document') h.native.navigate('B', {documentId: 'changed-other-document'});
    if (boundary === 'selection') {h.native.activate('B'); h.native.activate('A');}
    gate.resume();
    const result = await pending;
    if (boundary === 'Stop') {assert.equal(result.kind, 'rejected'); if (result.kind === 'rejected') assert.equal(result.error, stop);}
    else {assert.equal(result.kind, 'resolved'); if (result.kind === 'resolved') assert.equal(result.value.dispatch, 'not-dispatched');}
    await h.assertRetired(); assert.equal(JSON.stringify(h.originalScope), originalScope);
    assert.equal(h.calls('context/action-begin').length, 1); assert.equal(h.calls('context/navigation').length, 1);
    assert.equal(h.calls('context/action-permission').filter(row => row.payload.operation === 'grant').length, 1);
    assert.equal(h.approvals(), 1);
  });

test('NoOp expectedRevision validation refuses an erased old read grant without renewing it', {timeout: 15000}, async t => {
  const h = await setup(t, {pureNoOp: true}), gate = h.native.pauseNextShare();
  const before = h.source.context.grants.get(h.sid); assert.ok(before); const revision = before.revision;
  t.after(() => gate.resume());
  const pending = h.navigate(); await gate.entered;
  before.documents = before.documents.filter(row => row.tabId !== 'A'); gate.resume();
  assert.equal((await pending).dispatch, 'not-dispatched');
  assert.equal(h.source.context.grants.get(h.sid)!.revision, revision);
  assert.equal(h.source.context.grants.get(h.sid)!.documents.some(row => row.tabId === 'A'), false);
  const validations = h.calls('context/pins').filter(row => row.payload.expectedRevision !== undefined);
  assert.equal(validations.length, 1); assert.equal(validations[0]!.payload.expectedRevision, revision);
  await h.assertRetired(); assert.equal(h.calls('context/action-begin').length, 1);
  assert.equal(h.calls('context/navigation').length, 1); assert.equal(h.approvals(), 1);
});

test('an old held NoOp cannot End a verified replacement owner installed by the public refresh', {timeout: 15000}, async t => {
  const h = await setup(t, {pureNoOp: true, holdAcceptPermission: true});
  t.after(() => h.releaseAcceptancePermission());
  const pending = h.navigate(); await h.acceptancePermissionEntered;
  const grant = h.source.context.grants.get(h.sid); assert.ok(grant);
  grant.documents = grant.documents.filter(row => row.tabId !== 'A');
  h.source.tab.text = 'VERIFIED-REPLACEMENT-BODY'; h.source.tab.linkedStamp = randomUUID(); h.native.emitChanged();
  const document = {...h.before};
  const bytes = Buffer.from(JSON.stringify({version: 2, kind: 'event', method: 'context/action-context-changed', payload: {
    contextId: h.source.context.contextId, revision: h.source.context.revision,
    sessionId: h.sid, requestId: h.rid, sourceId: 'A', changeKind: 'same-document',
    permissionRevision: h.epoch, oldDocument: document, newDocument: document, phase: 'ready'}}));
  const frame = Buffer.alloc(bytes.length + 4); frame.writeUInt32LE(bytes.length); bytes.copy(frame, 4); h.native.input.write(frame);
  const fresh = await h.refresh(); assert.ok(fresh); assert.equal(fresh.status, 'ready');
  assert.equal(fresh.sources.find(row => row.id === 'A')?.text, 'VERIFIED-REPLACEMENT-BODY');
  assert.equal(h.native.browser.actionNavigationPending(h.sid, h.rid), false);
  assert.equal(h.calls('context/action-begin').length, 2, 'the separate verified public refresh installed its own copy');
  h.releaseAcceptancePermission(); assert.equal((await pending).dispatch, 'not-dispatched');
  assert.equal(h.calls('context/action-end').length, 0, 'old NoOp cleanup must not target the replacement map entry');
  assert.equal(h.native.browser.actionExecutionEnded(h.sid, h.rid), false);
  const observed = await h.native.browser.action({...h.request, sourceId: 'A', documentId: h.before.documentId, query: {operation: 'observe'}});
  assert.equal(observed.ref, freshRef);
  assert.equal((await h.native.browser.action({...h.request, sourceId: 'A', documentId: h.before.documentId,
    query: {operation: 'fill', ref: freshRef, nodeId: 7, text: 'REPLACEMENT-OWNER'}})).status, 'applied');
  assert.equal(h.field(), 'REPLACEMENT-OWNER'); assert.equal(h.approvals(), 1);
  assert.equal(h.calls('context/action-begin').length, 2); assert.equal(h.calls('context/navigation').length, 1);
  await h.native.browser.endActions(h.sid, h.rid);
  assert.equal(h.native.browser.actionExecutionEnded(h.sid, h.rid), true);
  assert.equal(h.calls('context/action-end').length, 1, 'the replacement still releases normally through its own explicit end');
});

test('a NoDisp receipt carrying a reported URL is not the strict pure NoOp preservation case', {timeout: 15000}, async t => {
  const reported = sourceUrl + '/reported-but-not-committed';
  const h = await setup(t, {pureNoOp: true, noOpUrl: reported});
  const before = JSON.stringify(h.source.tab.record), receipt = await h.navigate();
  assert.equal(receipt.dispatch, 'not-dispatched'); assert.equal(receipt.navigation.status, 'not-requested');
  assert.equal(receipt.navigation.displayUrl, reported, 'the public parser is unchanged; the mixed fact is still preserved');
  assert.equal(JSON.stringify(h.source.tab.record), before);
  const proof = h.noOpProducerProof(); assert.ok(proof); assert.equal(proof.before, proof.after);
  await h.assertRetired();
  assert.equal(h.calls('context/action-end').length, 1);
  assert.equal(h.calls('context/action-begin').length, 1); assert.equal(h.calls('context/navigation').length, 1);
  assert.equal(h.approvals(), 1);
  assert.equal(h.calls('context/action-permission').filter(row => row.payload.operation === 'grant').length, 1);
});
