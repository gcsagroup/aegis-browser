import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import type {SessionId} from '@deepseek-ai/dsh-session/types';
import type {SessionRequestId} from '@deepseek-ai/dsh-api-session-controller/types';
import {NATIVE_ACTION_VERSION} from '../src/browser/actions.ts';
import {BrowserSessionService} from '../src/browser/session-service.ts';
import {createNativeFixture} from './support/native.ts';

const ref = '12345678-1234-1234-1234-123456789abc';
const target = 'https://example.test/task-created';
type SharingResult = {kind: string; added: number; remaining: number; reason?: string};
// Optional only for the original-source red: assert the user-visible sharing
// outcome even before the new internal boundary method exists.
const finish = (browser: ReturnType<typeof createNativeFixture>['browser'], sid: string, rid: string) =>
  (browser as typeof browser & {finishTaskSharing?: (sid: string, rid: string) => Promise<SharingResult>}).finishTaskSharing?.(sid, rid);

async function setup(t: TestContext, options: {stop?: () => unknown; child?: {documentId?: string | null}} = {}) {
  const releases: (() => void)[] = [];
  const native = createNativeFixture({actionsVersion: NATIVE_ACTION_VERSION, preauthorizedActions: true,
    actionReply(method, payload) {
      if (method === 'context/action-begin') return {accepted: true};
      if (method === 'context/action-end') return options.stop?.() ?? {inputStopped: true};
      const document = payload.document;
      const receipt = {sourceId: document.tabId, documentId: document.documentId, url: document.url,
        status: 'applied', ref: null, nodes: [], truncated: false, inputStopped: true, view: null};
      if (payload.query.operation === 'open-tab') {
        const child = native.addTab({tabId: 'task-child', url: target, text: 'ACTUAL-CREATED-BODY', ...options.child,
          creation: {kind: 'assistant-task', userInitiated: false, sourceTabId: document.tabId, sourceSessionId: payload.sessionId}});
        return {...receipt, createdTabId: child.tabId};
      }
      assert.equal(payload.query.operation, 'observe');
      return {...receipt, status: 'observed', ref, view: {active: true, rootScroller: null}};
    }});
  t.after(async () => {for (const release of releases) release(); await native.close();});
  native.addTab({tabId: 'source'});
  native.browser.configureSessions({async createSession() {return 'auto-share-session';}, async verifySession() {}});
  const surface = await native.open(), state = await native.browser.state(surface.id);
  assert.ok(state.sessionId && state.selectionKey && state.document);
  const sid = state.sessionId as SessionId, rid = 'creator-request' as SessionRequestId, signal = AbortSignal.timeout(10_000);
  const origin = new AbortController();
  const request = {sessionId: sid, requestId: rid, signal};
  await native.browser.bindPrompt(surface.id, sid, rid, state.selectionKey, false, {id: 'creator-view', signal: origin.signal});
  await native.browser.prepare(request);
  await native.browser.authorizeActions(request, async () => {throw Error('controlled session permission already allowed');});
  const action = {...request, sourceId: state.document.tabId, documentId: state.document.documentId};
  await native.browser.action({...action, query: {operation: 'observe'}});
  async function open() {return native.browser.action({...action, query: {operation: 'open-tab', url: target}});}
  return {native, surface, sid, rid, state, signal, request, action, open, origin, releases};
}

test('confirmed task tab joins its original CID once after input ends, without interrupting live actions or opening its sidebar', async t => {
  const h = await setup(t);
  assert.equal((await h.open()).createdTabId, 'task-child');
  const before = await h.native.browser.state(h.surface.id);
  assert.equal(before.tabs.find(tab => tab.tabId === 'task-child')?.shared, false);
  assert.equal(h.native.surfaces.size, 1, 'no child sidebar was opened');
  await h.native.browser.action({...h.action, query: {operation: 'observe'}});
  assert.equal(h.native.requests.filter(row => row.method === 'context/action-end').length, 0);
  await h.native.browser.endActions(h.sid, h.rid);
  assert.equal((await h.native.browser.state(h.surface.id)).tabs.find(tab => tab.tabId === 'task-child')?.shared, false,
    'mid-step retirement must leave a closing readback grant intact');
  await finish(h.native.browser, h.sid, h.rid);
  const after = await h.native.browser.state(h.surface.id);
  assert.equal(after.sessionId, h.sid); assert.equal(after.tabs.find(tab => tab.tabId === 'task-child')?.shared, true);
  const pins = h.native.requests.filter(row => row.method === 'context/pins').length;
  await finish(h.native.browser, h.sid, h.rid);
  assert.equal(h.native.requests.filter(row => row.method === 'context/pins').length, pins, 'finish is one-shot');
  assert.equal(h.native.requests.filter(row => row.method === 'context/action-end').length, 1);
  const next = {...h.request, requestId: 'next-request' as SessionRequestId};
  await h.native.browser.bindPrompt(h.surface.id, h.sid, next.requestId, after.selectionKey!, false, {id: 'next-view', signal: h.origin.signal});
  const prepared = await h.native.browser.prepare(next);
  assert.deepEqual(prepared.sources.map(source => source.id), ['source', 'task-child']);
  assert.equal(prepared.sources.find(source => source.id === 'task-child')?.text, 'ACTUAL-CREATED-BODY');
  assert.equal(h.native.requests.filter(row => row.method === 'context/action-begin').length, 1, 'sharing alone never arms another action runner');
});

test('a queued ordinary request is re-frozen only across the exact automatic addition, keeping its original tab identity', async t => {
  const h = await setup(t); await h.open();
  h.native.activate('task-child');
  const state = await h.native.browser.state(h.surface.id), next = {...h.request, requestId: 'queued-request' as SessionRequestId};
  await h.native.browser.bindPrompt(h.surface.id, h.sid, next.requestId, state.selectionKey!, false, {id: 'queued-view', signal: h.origin.signal});
  await h.native.browser.endActions(h.sid, h.rid); await finish(h.native.browser, h.sid, h.rid);
  const prepared = await h.native.browser.prepare(next);
  assert.equal(prepared.status, 'ready');
  assert.deepEqual(prepared.messagePage, {tabId: 'task-child', shared: true, readable: true});
  assert.deepEqual(prepared.sources.map(source => source.id), ['source', 'task-child']);
});

test('explicit unshare during the task wins over its deferred automatic addition and subsequent refreshes', async t => {
  const h = await setup(t); await h.open();
  let state = await h.native.browser.state(h.surface.id);
  state = await h.native.browser.share(h.surface.id, h.sid, 'task-child', true, state.selectionKey!);
  await h.native.browser.share(h.surface.id, h.sid, 'task-child', false, state.selectionKey!);
  await h.native.browser.endActions(h.sid, h.rid); await finish(h.native.browser, h.sid, h.rid);
  for (let read = 0; read < 2; read++) assert.equal((await h.native.browser.state(h.surface.id)).tabs.find(tab => tab.tabId === 'task-child')?.shared, false);
});

test('an unconfirmed input stop never adds a sharing grant or retries the stop', async t => {
  const h = await setup(t, {stop: () => ({inputStopped: false})}); await h.open();
  await assert.rejects(h.native.browser.endActions(h.sid, h.rid), /停止尚未确认/);
  const attempt = finish(h.native.browser, h.sid, h.rid); if (attempt) await assert.rejects(attempt, /停止尚未确认/);
  assert.equal((await h.native.browser.state(h.surface.id)).tabs.find(tab => tab.tabId === 'task-child')?.shared, false);
  assert.equal(h.native.requests.filter(row => row.method === 'context/action-end').length, 1);
});

test('concurrent task finish waits for the same exact stop acknowledgement before its one sharing commit', async t => {
  const entered = Promise.withResolvers<void>(), released = Promise.withResolvers<void>();
  const h = await setup(t, {stop: async () => {entered.resolve(); await released.promise; return {inputStopped: true};}});
  h.releases.push(() => released.resolve()); await h.open();
  const first = finish(h.native.browser, h.sid, h.rid), second = finish(h.native.browser, h.sid, h.rid);
  assert.ok(first); assert.equal(first, second, 'one promise owns the finish, not two automatic attempts');
  await entered.promise;
  assert.equal((await h.native.browser.state(h.surface.id)).tabs.find(tab => tab.tabId === 'task-child')?.shared, false);
  assert.equal(h.native.requests.some(row => row.method === 'context/pins' && row.payload.tabIds.includes('task-child')), false);
  released.resolve(); await first;
  assert.equal((await h.native.browser.state(h.surface.id)).tabs.find(tab => tab.tabId === 'task-child')?.shared, true);
  assert.equal(h.native.requests.filter(row => row.method === 'context/action-end').length, 1);
  assert.equal(h.native.requests.filter(row => row.method === 'context/pins' && row.payload.tabIds.includes('task-child')).length, 1);
});

test('an unshare with an unconfirmed pins receipt still retires the earlier automatic sharing intent', async t => {
  const h = await setup(t); await h.open();
  let state = await h.native.browser.state(h.surface.id);
  state = await h.native.browser.share(h.surface.id, h.sid, 'task-child', true, state.selectionKey!);
  h.native.failNextPins();
  await assert.rejects(h.native.browser.share(h.surface.id, h.sid, 'task-child', false, state.selectionKey!));
  await h.native.browser.endActions(h.sid, h.rid); await finish(h.native.browser, h.sid, h.rid);
  assert.equal((await h.native.browser.state(h.surface.id)).tabs.find(tab => tab.tabId === 'task-child')?.shared, false);
});

test('a later user withdrawal survives finish, refresh and another surface on the same window', async t => {
  const h = await setup(t); await h.open(); await h.native.browser.endActions(h.sid, h.rid); await finish(h.native.browser, h.sid, h.rid);
  let state = await h.native.browser.state(h.surface.id);
  assert.equal(state.tabs.find(tab => tab.tabId === 'task-child')?.shared, true);
  state = await h.native.browser.share(h.surface.id, h.sid, 'task-child', false, state.selectionKey!);
  await finish(h.native.browser, h.sid, h.rid);
  const second = await h.native.open('another-settings-surface');
  const restored = await h.native.browser.state(second.id);
  assert.equal(restored.sessionId, h.sid); assert.equal(restored.tabs.find(tab => tab.tabId === 'task-child')?.shared, false);
});

test('sharing a still-blank actual created tab needs no timer and does not invent a readable document', async t => {
  const h = await setup(t, {child: {documentId: null}}); await h.open();
  await h.native.browser.endActions(h.sid, h.rid); await finish(h.native.browser, h.sid, h.rid);
  let state = await h.native.browser.state(h.surface.id);
  assert.equal(state.tabs.find(tab => tab.tabId === 'task-child')?.shared, true);
  assert.equal(state.tabs.find(tab => tab.tabId === 'task-child')?.document, null);
  h.native.navigate('task-child', {url: target, documentId: 'committed-child'});
  state = await h.native.browser.state(h.surface.id);
  assert.equal(state.tabs.find(tab => tab.tabId === 'task-child')?.shared, true);
});

test('a shared-scope limit preserves all prior pages and explicitly reports the unshared created tab', async t => {
  const h = await setup(t);
  let state = await h.native.browser.state(h.surface.id);
  for (let index = 0; index < 9; index++) {
    const tab = h.native.addTab({tabId: 'prior-' + index, creation: {kind: 'unknown', userInitiated: null}});
    state = await h.native.browser.share(h.surface.id, h.sid, tab.tabId, true, state.selectionKey!);
  }
  // Re-admit a creator after explicit user choices, then create normally.
  const rid = 'full-scope-creator' as SessionRequestId, request = {...h.request, requestId: rid};
  await h.native.browser.bindPrompt(h.surface.id, h.sid, rid, state.selectionKey!, false, {id: 'full-view', signal: h.origin.signal});
  await h.native.browser.prepare(request); await h.native.browser.authorizeActions(request, async () => {throw Error('already allowed');});
  await h.native.browser.action({...h.action, requestId: rid, query: {operation: 'open-tab', url: target}});
  await h.native.browser.endActions(h.sid, rid);
  const result = await finish(h.native.browser, h.sid, rid);
  assert.deepEqual(result && {kind: result.kind, added: result.added, remaining: result.remaining, reason: result.reason},
    {kind: 'partial', added: 0, remaining: 1, reason: 'limit'});
  state = await h.native.browser.state(h.surface.id); assert.equal(state.sharedTabs.length, 10);
  assert.equal(state.sharedTabs.some(tab => tab.tabId === 'task-child'), false);
});

test('a pins failure is an optional sharing failure, not an unconfirmed stop or a retryable page action', async t => {
  const h = await setup(t); await h.open(); await h.native.browser.endActions(h.sid, h.rid);
  h.native.failNextPins();
  const result = await finish(h.native.browser, h.sid, h.rid);
  assert.deepEqual(result && {kind: result.kind, added: result.added, remaining: result.remaining, reason: result.reason},
    {kind: 'failed', added: 0, remaining: 1, reason: 'unconfirmed'});
  assert.equal((await h.native.browser.state(h.surface.id)).tabs.find(tab => tab.tabId === 'task-child')?.shared, false);
  await finish(h.native.browser, h.sid, h.rid);
  assert.equal((await h.native.browser.state(h.surface.id)).tabs.find(tab => tab.tabId === 'task-child')?.shared, false);
  assert.equal(h.native.requests.filter(row => row.method === 'context/action' && row.payload.query.operation === 'open-tab').length, 1);
});

for (const change of ['closed', 'other-CID', 'foreign-window', 'disposed-view'] as const) test('task sharing never claims a retired or foreign target: ' + change, async t => {
  const h = await setup(t); await h.open();
  const context = h.native.contexts.get('fixture-window')!, child = context.tabs.get('task-child')!;
  if (change === 'closed') h.native.closeTab('task-child');
  if (change === 'other-CID') {child.record = {...child.record, bindingSessionId: 'newer-user-chat'}; h.native.emitChanged();}
  if (change === 'foreign-window') {context.tabs.delete('task-child'); h.native.addTab({tabId: 'task-child', windowId: 'different-window', creation: child.record.creation, bindingSessionId: h.sid}); h.native.emitChanged();}
  if (change === 'disposed-view') h.origin.abort();
  await h.native.browser.endActions(h.sid, h.rid); await finish(h.native.browser, h.sid, h.rid);
  const state = await h.native.browser.state(h.surface.id);
  assert.equal(state.tabs.some(tab => tab.tabId === 'task-child' && tab.shared), false);
});

for (const mode of ['prepared', 'selection-only', 'source-changed'] as const) test('automatic sharing cannot upgrade an old input scope: ' + mode, async t => {
  const h = await setup(t); await h.open();
  const state = await h.native.browser.state(h.surface.id), next = {...h.request, requestId: 'frozen-' + mode as SessionRequestId};
  await h.native.browser.bindPrompt(h.surface.id, h.sid, next.requestId, state.selectionKey!, mode === 'selection-only', {id: 'frozen-view', signal: h.origin.signal});
  if (mode === 'prepared') await h.native.browser.prepare(next);
  if (mode === 'source-changed') h.native.navigate('source', {documentId: 'new-user-document'});
  await h.native.browser.endActions(h.sid, h.rid); await finish(h.native.browser, h.sid, h.rid);
  const prepared = await h.native.browser.prepare(next);
  assert.equal(prepared.sources.some(source => source.id === 'task-child'), false);
  if (mode === 'selection-only') assert.equal(prepared.inputScope, 'selection-only');
  else assert.equal(prepared.preparationError, 'scope-changed');
});

test('a manual change after the sharing transaction cannot re-freeze a pending owner before preparation', async t => {
  const h = await setup(t); await h.open();
  const state = await h.native.browser.state(h.surface.id), next = {...h.request, requestId: 'interleaved-request' as SessionRequestId};
  await h.native.browser.bindPrompt(h.surface.id, h.sid, next.requestId, state.selectionKey!, false, {id: 'interleaved-view', signal: h.origin.signal});
  // Read-only ownership oracle: there is no public getter for an unused
  // binding. The final public prepare must additionally reject the changed scope.
  const bindings = (h.native.browser as unknown as {bindings: ReadonlyMap<string, object>}).bindings;
  const originalOwner = bindings.get(next.requestId);
  const original = BrowserSessionService.prototype.finishTaskSharing;
  t.mock.method(BrowserSessionService.prototype, 'finishTaskSharing', async function(this: BrowserSessionService, ...args: Parameters<typeof original>) {
    const result = await original.apply(this, args);
    await h.native.browser.share(h.surface.id, h.sid, 'task-child', false, state.selectionKey!);
    return result;
  });
  await h.native.browser.endActions(h.sid, h.rid); await finish(h.native.browser, h.sid, h.rid);
  assert.equal(bindings.get(next.requestId) === originalOwner, true, 'a later manual revision must fence the automatic pending handoff');
  assert.equal((await h.native.browser.prepare(next)).preparationError, 'scope-changed');
});
