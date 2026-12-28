import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test, type TestContext} from 'node:test';
import type {BrowserContextPreparation} from '../src/host/browser-context.ts';
import {createNativeFixture} from './support/native.ts';

// Isolated Node-entry regression for the directly observed real14 timing:
// step refresh completes, then another ready fact arrives before navigate.
// Native remains synthetic and does not fake the real admission rejection.
const originalURL = 'https://example.test/repository';
const routeURL = 'https://example.test/repository/issues';
const destination = 'https://example.test/repository/issues/123';
const ref = '12345678-1234-1234-1234-123456789abc';

async function setup(t: TestContext) {
  const sid = 'late-route-session' as BrowserContextPreparation['sessionId'];
  const turn = new AbortController();
  const request: BrowserContextPreparation = {sessionId: sid,
    requestId: 'late-route-request' as BrowserContextPreparation['requestId'], signal: turn.signal};
  const token = randomUUID();
  let epoch = 0, ended = false, committed = false, proofPresent = false;
  const native = createNativeFixture({navigationVersion: 2,
    actionReply(method, payload) {
      if (method === 'context/action-begin') return {accepted: true};
      if (method === 'context/action-end') {ended = true; return {inputStopped: true};}
      assert.equal(method, 'context/action');
      const identity = {sourceId: 'A', documentId: payload.document.documentId, url: payload.document.url,
        inputStopped: true, truncated: false};
      if (payload.query.operation === 'observe') return {...identity, status: 'observed', ref,
        nodes: [{node_id: 7}], view: {active: true, rootScroller: null}};
      assert.equal(payload.query.operation, 'click');
      return {...identity, status: 'applied', ref: null, nodes: [], view: null};
    },
    navigationReply(method, payload) {
      if (method === 'context/navigation-bind') return {token, sourceId: payload.sourceId, sourceStamp: payload.sourceStamp};
      if (method === 'context/navigation-end') return {ended: true};
      assert.equal(method, 'context/navigation');
      assert.equal(payload.token, token); assert.equal(payload.sessionId, sid); assert.equal(payload.requestId, request.requestId);
      assert.equal(payload.url, destination);
      if (payload.target === 'new') {
        const child = native.addTab({tabId: 'created-child', documentId: 'document-child', url: destination,
          text: 'CHILD BODY', bindingSessionId: sid, sharedSessionIds: [sid], activate: true,
          creation: {kind: 'assistant-task', userInitiated: false, sourceTabId: 'A', sourceSessionId: sid,
            sourceRequestId: request.requestId, sourceKind: 'browser-navigation'}});
        committed = true; proofPresent = false;
        return {operation: 'navigate', dispatch: 'dispatched', targetId: child.tabId, targetStamp: child.tab.linkedStamp,
          createdTabId: child.tabId, navigation: {status: 'committed', url: destination}, presentation: {status: 'shown'}};
      }
      assert.equal(payload.target, 'current');
      const oldDocumentId = source.tab.record.documentId;
      native.navigate('A', {url: destination, documentId: 'document-issue', text: 'ISSUE BODY'});
      committed = true; proofPresent = !ended;
      return {operation: 'navigate', dispatch: 'dispatched', targetId: 'A', targetStamp: source.tab.linkedStamp,
        navigation: {status: 'committed', url: destination}, presentation: {status: 'shown'},
        ...proofPresent ? {cuContinuation: {changeKind: 'new-document', oldDocumentId,
          newDocumentId: 'document-issue', permissionRevision: epoch}} : {}};
    }});
  t.after(() => native.close());
  const source = native.addTab({tabId: 'A', documentId: 'document-A', url: originalURL,
    text: 'REPOSITORY BODY', bindingSessionId: sid, sharedSessionIds: [sid]});
  native.browser.configureSessions({async createSession() {assert.fail('existing fixture session');}, async verifySession() {}});
  const surface = await native.open('late-route-view'), state = await native.browser.state(surface.id);
  assert.ok(state.document && state.selectionKey);
  await native.browser.bindPrompt(surface.id, sid, request.requestId, state.selectionKey);
  await native.browser.prepare(request);
  epoch = (await native.browser.authorizeActions(request, async () => ({outcome: 'allowed-once', grantScope: 'task'}))).revision;
  const initialAction = {...request, sourceId: 'A', documentId: 'document-A'};
  await native.browser.action({...initialAction, query: {operation: 'observe'}});
  assert.equal((await native.browser.action({...initialAction, query: {operation: 'click', ref, nodeId: 7}})).status, 'applied');
  // The delayed document fact arrives only after the action's applied receipt.
  native.navigate('A', {documentId: 'document-A', url: routeURL, text: 'ISSUES BODY'});
  for (const phase of ['pending', 'ready']) {
    const bytes = Buffer.from(JSON.stringify({version: 2, kind: 'event', method: 'context/action-context-changed', payload: {
      contextId: source.context.contextId, revision: source.context.revision, sessionId: sid, requestId: request.requestId,
      sourceId: 'A', changeKind: 'same-document', permissionRevision: epoch,
      oldDocument: state.document, newDocument: {...state.document, url: routeURL}, phase}}));
    const frame = Buffer.alloc(bytes.length + 4); frame.writeUInt32LE(bytes.length); bytes.copy(frame, 4); native.input.write(frame);
  }
  await native.browser.actionPermission(surface.id, sid, 'state');
  assert.equal(native.browser.actionNavigationPending(sid, request.requestId), true);
  assert.equal(native.browser.actionExecutionEnded(sid, request.requestId), false);
  async function emitLateFact(phase: 'pending' | 'ready') {
    source.tab.linkedStamp = randomUUID(); native.emitChanged();
    const bytes = Buffer.from(JSON.stringify({version: 2, kind: 'event', method: 'context/action-context-changed', payload: {
      contextId: source.context.contextId, revision: source.context.revision, sessionId: sid, requestId: request.requestId,
      sourceId: 'A', changeKind: 'same-document', permissionRevision: epoch,
      oldDocument: {...state.document, url: routeURL}, newDocument: {...state.document, url: routeURL}, phase}}));
    const frame = Buffer.alloc(bytes.length + 4); frame.writeUInt32LE(bytes.length); bytes.copy(frame, 4); native.input.write(frame);
    await native.browser.actionPermission(surface.id, sid, 'state');
    if (!native.browser.actionExecutionEnded(sid, request.requestId)) {
      assert.equal(native.browser.actionNavigationPending(sid, request.requestId), true);
      assert.equal(native.browser.actionToolsAvailable(sid, request.requestId), true);
    }
  }
  return {native, source, request, sid, surface, turn,
    status: () => ({committed, proofPresent}),
    async prepareStep() {
      const fresh = await native.browser.refreshActionContext(request);
      assert.ok(fresh); assert.equal(fresh.sources[0]?.url, routeURL);
      assert.equal(fresh.sources[0]?.text, 'ISSUES BODY');
      assert.equal(native.browser.actionNavigationPending(sid, request.requestId), false);
      return fresh;
    },
    lateReady: () => emitLateFact('ready'),
    latePending: () => emitLateFact('pending'),
    watchRefresh() {
      const original = native.browser.refreshActionContext.bind(native.browser);
      const entered = Promise.withResolvers<void>(); let calls = 0;
      // A public-method spy only: delegate the exact request and Promise.
      native.browser.refreshActionContext = value => {++calls; entered.resolve(); return original(value);};
      return {entered: entered.promise, count: () => calls};
    },
    async consume() {
      const fresh = await native.browser.refreshActionContext(request); assert.ok(fresh);
      assert.equal(fresh?.sources[0]?.url, routeURL); assert.equal(fresh.sources[0]?.text, 'ISSUES BODY');
      assert.equal((await native.browser.action({...request, sourceId: 'A', documentId: 'document-A', query: {operation: 'observe'}})).status, 'observed');
      assert.equal(native.browser.actionNavigationPending(sid, request.requestId), false);
    }};
}

for (const late of [false, true]) test(`current navigation ${late ? 'with a ready fact arriving after step refresh' : 'without a later ready fact'} preserves the approved task`, {timeout: 15000}, async t => {
  const h = await setup(t);
  const stepScope = await h.prepareStep(), frozenStepScope = JSON.stringify(stepScope);
  if (late) await h.lateReady();
  if (late) await h.lateReady(); // A second later transition must also be consumed.
  const mark = h.native.requests.length;
  const receipt = await h.native.browser.navigateBrowser({...h.request, url: destination});
  const requests = h.native.requests.slice(mark).map(row => ({method: row.method,
    ...row.payload.query ? {operation: row.payload.query.operation} : {}}));
  const endIndex = requests.findIndex(row => row.method === 'context/action-end');
  const navigationIndex = requests.findIndex(row => row.method === 'context/navigation');
  const pinsBeforeNavigation = requests.slice(0, navigationIndex).some(row => row.method === 'context/pins');
  const ended = h.native.browser.actionExecutionEnded(h.sid, h.request.requestId);
  t.diagnostic(JSON.stringify({schema: 'aegis.late-ready-entry-regression.v1', late,
    stepScopeCapturedBeforeLateFact: true, requests, endIndex, navigationIndex, pinsBeforeNavigation,
    actionEnded: ended, ...h.status(), dispatch: receipt.dispatch,
    navigation: receipt.navigation.status, presentation: receipt.presentation.status}));
  assert.equal(JSON.stringify(stepScope), frozenStepScope, 'synchronization cannot rewrite the model-delivered step capture');
  assert.ok(navigationIndex >= 0);
  assert.equal(receipt.dispatch, 'dispatched'); assert.equal(receipt.navigation.status, 'committed');
  assert.equal(receipt.presentation.status, 'shown');
  assert.equal(endIndex, -1, 'a trusted late ready handoff must be consumed, not terminally ended before navigation');
  assert.equal(ended, false); assert.equal(h.status().proofPresent, true);
  if (late) assert.equal(pinsBeforeNavigation, true, 'the existing ACK/capture/pins handshake must precede the independent navigation');
  const fresh = await h.native.browser.refreshActionContext(h.request); assert.ok(fresh);
  assert.equal(fresh.sources[0]?.documentId, 'document-issue'); assert.equal(fresh.sources[0]?.text, 'ISSUE BODY');
  assert.equal((await h.native.browser.action({...h.request, sourceId: 'A', documentId: 'document-issue', query: {operation: 'observe'}})).status, 'observed');
});

const outcome = <T>(promise: Promise<T>) => promise.then(value => ({kind: 'resolved' as const, value}), error => ({kind: 'rejected' as const, error}));
async function reachedRefresh(watch: {entered: Promise<void>}, pending: Promise<unknown>) {
  assert.equal(await Promise.race([watch.entered.then(() => true), pending.then(() => false)]), true,
    'the navigation must enter the real existing refresh handshake before this cancellation is applied');
}
function methods(h: Awaited<ReturnType<typeof setup>>, from: number) {
  return h.native.requests.slice(from).map(row => row.method);
}
async function noRevivalAfterLateReady(h: Awaited<ReturnType<typeof setup>>, from: number) {
  const begins = h.native.requests.filter(row => row.method === 'context/action-begin').length;
  await h.lateReady();
  assert.equal(h.native.browser.actionExecutionEnded(h.sid, h.request.requestId), true);
  assert.equal(h.native.browser.actionToolsAvailable(h.sid, h.request.requestId), false);
  assert.equal(h.native.requests.filter(row => row.method === 'context/action-begin').length, begins);
  assert.equal(methods(h, from).includes('context/navigation'), false);
}

test('preparation cancellation before handshake keeps the live pending CU without navigation', async t => {
  const h = await setup(t); await h.prepareStep(); await h.lateReady();
  const watch = h.watchRefresh(), prep = new AbortController(), reason = new Error('controlled pre-handshake preparation cancel');
  prep.abort(reason); const mark = h.native.requests.length;
  await assert.rejects(h.native.browser.navigateBrowser({...h.request, url: destination}, {preparationSignal: prep.signal}), error => error === reason);
  assert.equal(watch.count(), 0); assert.equal(h.request.signal.aborted, false);
  assert.equal(h.native.browser.actionExecutionEnded(h.sid, h.request.requestId), false);
  assert.equal(h.native.browser.actionNavigationPending(h.sid, h.request.requestId), true);
  assert.equal(methods(h, mark).includes('context/action-end'), false);
  assert.equal(methods(h, mark).includes('context/navigation'), false);
});

test('preparation cancellation during held ACK may end old CU but never navigates or revives it', async t => {
  const h = await setup(t); await h.prepareStep(); await h.latePending();
  const watch = h.watchRefresh(), prep = new AbortController(), reason = new Error('controlled in-handshake preparation cancel');
  const mark = h.native.requests.length, pending = outcome(h.native.browser.navigateBrowser({...h.request, url: destination}, {preparationSignal: prep.signal}));
  await reachedRefresh(watch, pending);
  assert.equal(methods(h, mark).includes('context/pins'), false, 'no grant before the held input ACK');
  assert.equal(methods(h, mark).includes('context/navigation'), false);
  prep.abort(reason); const result = await pending;
  assert.equal(result.kind, 'rejected'); if (result.kind === 'rejected') assert.equal(result.error, reason);
  assert.equal(h.request.signal.aborted, false, 'preparation cancellation is not caller/turn Stop');
  await noRevivalAfterLateReady(h, mark);
});

test('caller Stop during held ACK wins over a later ready fact', async t => {
  const h = await setup(t); await h.prepareStep(); await h.latePending();
  const watch = h.watchRefresh(), mark = h.native.requests.length;
  const pending = outcome(h.native.browser.navigateBrowser({...h.request, url: destination}));
  await reachedRefresh(watch, pending); h.turn.abort(new Error('controlled caller Stop'));
  assert.equal((await pending).kind, 'rejected'); assert.equal(h.request.signal.aborted, true);
  await noRevivalAfterLateReady(h, mark);
});

test('permission revoke during held ACK cannot be undone by ready or fresh scope', async t => {
  const h = await setup(t); await h.prepareStep(); await h.latePending();
  const watch = h.watchRefresh(), mark = h.native.requests.length;
  const pending = outcome(h.native.browser.navigateBrowser({...h.request, url: destination}));
  await reachedRefresh(watch, pending);
  assert.equal((await h.native.browser.actionPermission(h.surface.id, h.sid, 'revoke')).allowed, false);
  await h.lateReady();
  assert.equal((await pending).kind, 'rejected'); assert.equal(h.request.signal.aborted, false);
  await noRevivalAfterLateReady(h, mark);
});

for (const invalid of ['source', 'URL'] as const) test(`invalid ${invalid} is rejected before any handoff synchronization`, async t => {
  const h = await setup(t); await h.prepareStep(); await h.lateReady();
  const watch = h.watchRefresh(), mark = h.native.requests.length;
  await assert.rejects(h.native.browser.navigateBrowser({...h.request,
    ...invalid === 'source' ? {sourceId: 'unowned-source'} : {}, url: invalid === 'URL' ? 'javascript:void(0)' : destination}),
    {code: invalid === 'source' ? 'scope-mismatch' : 'protocol-error'});
  assert.equal(watch.count(), 0); assert.equal(methods(h, mark).includes('context/action-end'), false);
  assert.equal(methods(h, mark).includes('context/navigation'), false);
  assert.equal(h.native.browser.actionExecutionEnded(h.sid, h.request.requestId), false);
});

for (const late of [false, true]) test(`new-tab navigation ${late ? 'consumes its late source handoff before ending CU' : 'does not synchronize when no handoff is pending'}`, async t => {
  const h = await setup(t); await h.prepareStep();
  if (late) await h.lateReady();
  const watch = h.watchRefresh(), mark = h.native.requests.length;
  const receipt = await h.native.browser.navigateBrowser({...h.request, url: destination, target: 'new'});
  const rows = methods(h, mark), pins = rows.indexOf('context/pins');
  const ended = rows.indexOf('context/action-end'), navigation = rows.indexOf('context/navigation');
  assert.equal(watch.count(), late ? 1 : 0); assert.equal(receipt.dispatch, 'dispatched');
  assert.equal(receipt.createdTabId, 'created-child'); assert.equal(receipt.navigation.status, 'committed');
  assert.equal(receipt.presentation.status, 'shown'); assert.equal(h.status().proofPresent, false);
  assert.ok(ended >= 0 && navigation > ended, 'old CU must end before the separate new-page navigation');
  if (late) assert.ok(pins >= 0 && pins < ended, 'consume the exact source grant before ending old CU');
  else assert.equal(pins, -1, 'no pending source handoff means no synchronization');
  assert.equal(rows.includes('context/action'), false, 'synchronization must not insert an observe or text input');
  assert.equal(h.native.browser.actionExecutionEnded(h.sid, h.request.requestId), true,
    'a separate new-page operation never inherits old CU');
  t.diagnostic(JSON.stringify({schema: 'aegis.late-ready-new-tab.v1', late, rows, pins, ended, navigation,
    createdTabId: receipt.createdTabId, ...h.status()}));
});

for (const target of ['current', 'new'] as const) test(`a newer ready fact after ${target} synchronization rejects without a loop or fallback navigation`, async t => {
  const h = await setup(t); await h.prepareStep(); await h.lateReady();
  const original = h.native.browser.refreshActionContext.bind(h.native.browser); let refreshes = 0;
  h.native.browser.refreshActionContext = async value => {
    ++refreshes; const fresh = await original(value);
    assert.equal(fresh?.status, 'ready', 'the original refresh must have installed a fresh scope');
    assert.equal(h.native.browser.actionNavigationPending(h.sid, h.request.requestId), false,
      'the next event must arrive after the previous handoff was consumed');
    // The public delegate has committed its new binding, then Native sends
    // another framed fact before that public call returns to navigation.
    await h.lateReady(); return fresh;
  };
  const mark = h.native.requests.length;
  await assert.rejects(h.native.browser.navigateBrowser({...h.request, url: destination, target}), {code: 'stale-document'});
  assert.equal(refreshes, 1, 'one bounded handshake, with no retry to chase newer facts');
  assert.equal(methods(h, mark).includes('context/navigation'), false);
  assert.equal(methods(h, mark).includes('context/action-end'), false, 'do not enter the old fallback retirement');
  assert.equal(h.native.browser.actionNavigationPending(h.sid, h.request.requestId), true);
  assert.equal(h.native.browser.actionExecutionEnded(h.sid, h.request.requestId), false);
  assert.equal(h.request.signal.aborted, false);
});
