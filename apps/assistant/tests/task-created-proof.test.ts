import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {createNativeFixture} from './support/native.ts';
import type {NativeTabRecord} from '../src/browser/session-contract.ts';
import type {SessionId} from '@deepseek-ai/dsh-session/types';
import type {SessionRequestId} from '@deepseek-ai/dsh-api-session-controller/types';

const reference = '12345678-1234-1234-1234-123456789abc';
const createdUrl = 'https://second.example/article?private=fixture-secret#private-fragment';

async function catalog(t: TestContext) {
  const native = createNativeFixture(); t.after(() => native.close());
  native.browser.configureSessions({async createSession() {return 'creation-wire-session';}, async verifySession() {}});
  const surface = await native.open('creation-wire-source'), state = await native.browser.state(surface.id);
  assert.ok(state.activeTabId && state.sessionId);
  return {native, surface, state};
}

test('Native catalog accepts an exact immutable task request ID without sharing or granting actions', async t => {
  const h = await catalog(t);
  const creation = {kind: 'assistant-task' as const, userInitiated: false as const, sourceTabId: h.state.activeTabId!,
    sourceSessionId: h.state.sessionId!, sourceRequestId: 'actual-creating-request'};
  h.native.addTab({tabId: 'actual-child', creation});
  const next = await h.native.browser.state(h.surface.id);
  assert.equal(next.sessionId, h.state.sessionId);
  assert.equal(next.tabs.find(tab => tab.tabId === 'actual-child')?.shared, false, 'a creation fact is not a sharing intent');
  assert.equal(h.native.requests.some(row => row.method === 'context/action-begin' || row.method === 'context/action'), false);
});

for (const change of [{sourceRequestId: ''}, {sourceRequestId: 7}, {sourceRequestId: 'bad\nidentity'},
  {kind: 'user-link' as const, userInitiated: true as const}] as const) test('Native catalog rejects an invalid or non-task request attribution: ' + JSON.stringify(change), async t => {
  const h = await catalog(t);
  // Synthetic Native wire facts, not a page/LLM supplied source. The real
  // boundary parser must reject their malformed fields rather than ignore them.
  const creation = {kind: 'assistant-task' as const, userInitiated: false as const, sourceTabId: h.state.activeTabId!,
    sourceSessionId: h.state.sessionId!, sourceRequestId: 'actual-request', ...change};
  h.native.addTab({tabId: 'invalid-child', creation: creation as unknown as NativeTabRecord['creation']});
  await assert.rejects(h.native.browser.state(h.surface.id), {code: 'protocol-error'});
});

/** Real client/channel/service, deliberately controlled Native browser facts.
 * The Native redirect/first-commit mechanism has a separate real-renderer test. */
async function recovery(t: TestContext, options: {holdCatalog?: boolean; stopConfirmed?: boolean;
  attribution?: 'sid' | 'rid' | 'legacy' | 'window'; fullScope?: boolean; taskGrant?: boolean;
  openTab?: boolean; confirmedFirst?: boolean} = {}) {
  let gate: ReturnType<ReturnType<typeof createNativeFixture>['pauseNextCatalog']> | undefined;
  const gateReady = Promise.withResolvers<void>();
  const releases: (() => void)[] = [];
  const native = createNativeFixture({preauthorizedActions: !options.taskGrant, actionReply(method, payload) {
    if (method === 'context/action-begin') return {accepted: true};
    if (method === 'context/action-end') {
      if (options.holdCatalog && !gate) {gate = native.pauseNextCatalog(); releases.push(gate.resume); gateReady.resolve();}
      return {inputStopped: options.stopConfirmed !== false};
    }
    const base = {sourceId: payload.document.tabId, documentId: payload.document.documentId, url: payload.document.url,
      ref: null, nodes: [], truncated: false, inputStopped: true, view: null};
    if (payload.query.operation === 'observe') return {...base, status: 'observed', ref: reference,
      nodes: [{node_id: 7, kind: 22, click_target_node_id: 7, text: 'https://example.test/first-document', in_viewport: true}],
      view: {active: true, rootScroller: null}};
    if (options.confirmedFirst && payload.query.operation === 'open-tab') {
      native.addTab({tabId: 'confirmed-child', url: payload.query.url, creation: {kind: 'assistant-task', userInitiated: false,
        sourceTabId: payload.document.tabId, sourceSessionId: payload.sessionId, sourceRequestId: payload.requestId}});
      return {...base, status: 'applied', createdTabId: 'confirmed-child'};
    }
    assert.equal(payload.query.operation, options.openTab ? 'open-tab' : 'click');
    native.addTab({tabId: 'recovered-child', url: createdUrl, title: 'Actual created reference', text: 'CHILD-BODY',
      ...options.attribution === 'window' ? {windowId: 'other-window'} : {}, creation: {kind: 'assistant-task', userInitiated: false,
        sourceTabId: payload.document.tabId, sourceSessionId: options.attribution === 'sid' ? 'other-session' : payload.sessionId,
        ...options.attribution === 'legacy' ? {} : {sourceRequestId: options.attribution === 'rid' ? 'other-request' : payload.requestId}}});
    return {...base, status: 'unknown', inputStopped: false};
  }});
  t.after(async () => {for (const release of releases) release(); await native.close();});
  native.addTab({tabId: 'source'});
  native.browser.configureSessions({async createSession() {return 'creation-recovery-session';}, async verifySession() {}});
  const surface = await native.open('creation-recovery-surface'); let state = await native.browser.state(surface.id);
  assert.ok(state.sessionId && state.selectionKey && state.document);
  const sid = state.sessionId as SessionId, rid = 'creation-recovery-request' as SessionRequestId;
  if (options.fullScope) for (let index = 0; index < 9; index++) {
    native.addTab({tabId: 'prior-' + index, creation: {kind: 'unknown', userInitiated: null}});
    state = await native.browser.share(surface.id, sid, 'prior-' + index, true, state.selectionKey!);
  }
  const origin = new AbortController(), request = {sessionId: sid, requestId: rid, signal: AbortSignal.timeout(10_000)};
  await native.browser.bindPrompt(surface.id, sid, rid, state.selectionKey!, false, {id: 'creation-recovery-view', signal: origin.signal});
  await native.browser.prepare(request);
  await native.browser.authorizeActions(request, async () => {
    assert.equal(options.taskGrant, true, 'only the explicit task-scope control grants permission');
    return {outcome: 'allowed-once', grantScope: 'task'};
  });
  const action = {...request, sourceId: 'source', documentId: state.document!.documentId};
  const observed = await native.browser.action({...action, query: {operation: 'observe'}}); assert.ok(observed.ref);
  return {native, surface, sid, rid, request, origin, state,
    unknown: () => native.browser.action({...action, query: options.openTab
      ? {operation: 'open-tab', url: 'https://example.test/first-document'} : {operation: 'click', nodeId: 7, ref: observed.ref!}}),
    confirmed: async () => {
      const result = await native.browser.action({...action, query: {operation: 'open-tab', url: 'https://example.test/confirmed'}});
      assert.equal(result.status, 'applied');
      await native.browser.action({...action, query: {operation: 'observe'}});
    },
    gate: async () => {await gateReady.promise; assert.ok(gate, 'exact stop was requested'); return gate;}};
}

test('unknown click retains only an exact creation fact after stop, not child document authority', async t => {
  const h = await recovery(t); const before = h.native.requests.length;
  const result = await h.unknown(); assert.equal(result.status, 'unknown'); assert.equal(result.inputStopped, false);
  assert.deepEqual(h.native.browser.retiredActionTarget(h.sid, h.rid), {kind: 'creation-only', reason: 'unknown', createdPages: [
    {sourceId: 'recovered-child', title: 'Actual created reference', displayUrl: 'https://second.example/article'}]});
  assert.equal(await h.native.browser.readRetiredAction(h.request), undefined);
  assert.equal(h.native.requests.slice(before).some(row => row.method.startsWith('context/read')), false, 'creation-only recovery reads no parent or child body');
  assert.equal(h.native.browser.actionToolsAvailable(h.sid, h.rid), false);
  await h.native.browser.finishTaskSharing(h.sid, h.rid);
  const state = await h.native.browser.state(h.surface.id);
  assert.equal(state.tabs.find(tab => tab.tabId === 'recovered-child')?.shared, true);
  assert.equal(h.native.requests.filter(row => row.method === 'context/action' && row.payload.query.operation === 'click').length, 1);
});

for (const attribution of ['sid', 'rid', 'legacy', 'window'] as const) test('unknown creation cannot borrow another attribution: ' + attribution, async t => {
  const h = await recovery(t, {attribution}); await h.unknown();
  assert.equal(h.native.browser.retiredActionTarget(h.sid, h.rid), undefined);
  await h.native.browser.finishTaskSharing(h.sid, h.rid);
  assert.equal((await h.native.browser.state(h.surface.id)).tabs.some(tab => tab.tabId === 'recovered-child' && tab.shared), false);
});

test('unconfirmed input-stop ACK cannot recover or share a task-created page', async t => {
  const h = await recovery(t, {stopConfirmed: false}); await assert.rejects(h.unknown(), /停止尚未确认/);
  assert.equal(h.native.browser.retiredActionTarget(h.sid, h.rid), undefined);
  await assert.rejects(h.native.browser.finishTaskSharing(h.sid, h.rid), /停止尚未确认/);
});

for (const retirement of ['revoke', 'stop', 'claimed-input', 'owner-lost'] as const) test('late creation lookup cannot revive a retired slot: ' + retirement, async t => {
  const h = await recovery(t, {holdCatalog: true}), pending = h.unknown();
  let settled = false; void pending.then(() => {settled = true;}, () => {settled = true;});
  const gate = await h.gate();
  assert.equal(await Promise.race([gate.entered.then(() => true), pending.then(() => false)]), true,
    'a recovering unknown result must actually await its controlled catalog');
  // PassThrough framing and fixture replies are in-memory microtasks. One event
  // loop checkpoint drains the old ACK-only path; no wall-clock sleep or private
  // slot inspection is needed to prove recovery still waits for this catalog.
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(settled, false, 'unknown action must remain unsettled after the real stop ACK while recovery catalog is held');
  if (retirement === 'revoke') await h.native.browser.actionPermission(h.surface.id, h.sid, 'revoke');
  if (retirement === 'stop') await h.native.browser.endActionRequest('creation-recovery-view', h.surface.id, h.sid, h.rid);
  if (retirement === 'claimed-input') h.native.browser.retireLinkedRead(h.sid, h.rid); // exact public hook used after official claim
  if (retirement === 'owner-lost') h.native.closeSurface(h.surface.id);
  gate.resume(); await pending;
  assert.equal(h.native.browser.retiredActionTarget(h.sid, h.rid), undefined);
  await h.native.browser.finishTaskSharing(h.sid, h.rid);
  if (retirement !== 'owner-lost') assert.equal((await h.native.browser.state(h.surface.id)).tabs.find(tab => tab.tabId === 'recovered-child')?.shared, false);
  assert.equal(h.native.requests.some(row => row.method === 'context/pins' && row.payload.tabIds.includes('recovered-child')), false);
});

test('manual unshare after an unknown creation fact retires it and cannot be filled back by finish', async t => {
  const h = await recovery(t); await h.unknown();
  const state = await h.native.browser.state(h.surface.id);
  await h.native.browser.share(h.surface.id, h.sid, 'recovered-child', false, state.selectionKey!);
  assert.equal(h.native.browser.retiredActionTarget(h.sid, h.rid), undefined);
  await h.native.browser.finishTaskSharing(h.sid, h.rid);
  assert.equal((await h.native.browser.state(h.surface.id)).tabs.find(tab => tab.tabId === 'recovered-child')?.shared, false);
});

test('recovered Native facts still respect the Host sharing limit without evicting prior sources', async t => {
  // A hostile/older Native fact can exceed the current Native pre-dispatch
  // scope check. This tests the independent Host limit, not Native admission.
  const h = await recovery(t, {fullScope: true}); await h.unknown();
  const result = await h.native.browser.finishTaskSharing(h.sid, h.rid);
  assert.deepEqual(result, {kind: 'partial', added: 0, remaining: 1, reason: 'limit'});
  assert.equal((await h.native.browser.state(h.surface.id)).sharedTabs.length, 10);
});

test('a normal task grant expires at stop without discarding the exact creation fact or sharing cleanup', async t => {
  const h = await recovery(t, {taskGrant: true}); await h.unknown();
  assert.equal(h.native.requests.filter(row => row.method === 'context/action-permission' && row.payload.operation === 'grant'
    && row.payload.scope === 'task').length, 1);
  assert.equal((await h.native.browser.actionPermission(h.surface.id, h.sid, 'state')).allowed, false,
    'the actual fixture Native task grant expires at action-end');
  assert.ok(h.native.browser.retiredActionTarget(h.sid, h.rid), 'normal expiry is not an explicit user revoke');
  await h.native.browser.finishTaskSharing(h.sid, h.rid);
  assert.equal((await h.native.browser.state(h.surface.id)).tabs.find(tab => tab.tabId === 'recovered-child')?.shared, true);
});

test('manual unshare requested while creation lookup is held wins over the later automatic finish', async t => {
  const h = await recovery(t, {holdCatalog: true}), pending = h.unknown();
  const gate = await h.gate(); await gate.entered;
  const unsharing = h.native.browser.share(h.surface.id, h.sid, 'recovered-child', false, h.state.selectionKey!);
  gate.resume(); await unsharing; await pending;
  assert.equal(h.native.browser.retiredActionTarget(h.sid, h.rid), undefined);
  await h.native.browser.finishTaskSharing(h.sid, h.rid);
  assert.equal((await h.native.browser.state(h.surface.id)).tabs.find(tab => tab.tabId === 'recovered-child')?.shared, false);
  assert.equal(h.native.requests.some(row => row.method === 'context/pins' && row.payload.tabIds.includes('recovered-child')), false);
});

test('concurrent and repeated finish consume one recovered creation without clearing its slot before pins', async t => {
  const h = await recovery(t); await h.unknown();
  const first = h.native.browser.finishTaskSharing(h.sid, h.rid), second = h.native.browser.finishTaskSharing(h.sid, h.rid);
  const results = await Promise.all([first, second]);
  assert.deepEqual(results, [{kind: 'shared', added: 1, remaining: 0}, {kind: 'shared', added: 1, remaining: 0}]);
  await h.native.browser.finishTaskSharing(h.sid, h.rid);
  assert.equal(h.native.requests.filter(row => row.method === 'context/pins' && row.payload.tabIds.includes('recovered-child')).length, 1);
});

test('typed unknown open-tab can recover exact creation metadata without upgrading its action result', async t => {
  const h = await recovery(t, {openTab: true}), result = await h.unknown();
  assert.equal(result.status, 'unknown'); assert.equal(result.inputStopped, false); assert.equal(result.createdTabId, undefined);
  assert.ok(h.native.browser.retiredActionTarget(h.sid, h.rid));
  assert.equal(await h.native.browser.readRetiredAction(h.request), undefined);
  await h.native.browser.finishTaskSharing(h.sid, h.rid);
  assert.equal((await h.native.browser.state(h.surface.id)).tabs.find(tab => tab.tabId === 'recovered-child')?.shared, true);
});

for (const retirement of ['stop', 'revoke'] as const) test('retiring during mixed finish preserves earlier confirmed cleanup: ' + retirement, async t => {
  const h = await recovery(t, {confirmedFirst: true}); await h.confirmed(); await h.unknown();
  assert.ok(h.native.browser.retiredActionTarget(h.sid, h.rid));
  const gate = h.native.pauseNextCatalog(); t.after(gate.resume);
  const finishing = h.native.browser.finishTaskSharing(h.sid, h.rid);
  let settled = false; void finishing.then(() => {settled = true;}, () => {settled = true;});
  await gate.entered; await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(settled, false, 'finish is waiting for a real catalog/serialized refresh before pins');
  if (retirement === 'stop') await h.native.browser.endActionRequest('creation-recovery-view', h.surface.id, h.sid, h.rid);
  else await h.native.browser.actionPermission(h.surface.id, h.sid, 'revoke');
  assert.equal(h.native.browser.retiredActionTarget(h.sid, h.rid), undefined);
  gate.resume(); await finishing;
  const tabs = (await h.native.browser.state(h.surface.id)).tabs;
  assert.equal(tabs.find(tab => tab.tabId === 'confirmed-child')?.shared, true, 'previously confirmed cleanup retains its existing contract');
  assert.equal(tabs.find(tab => tab.tabId === 'recovered-child')?.shared, false, 'a retired optional candidate is not filled back');
  assert.equal(h.native.requests.some(row => row.method === 'context/pins' && row.payload.tabIds.includes('recovered-child')), false,
    'retirement before the single pins dispatch excludes recovered IDs without claiming to roll back dispatched effects');
});
