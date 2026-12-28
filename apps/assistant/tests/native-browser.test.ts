import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { PassThrough, Writable } from 'node:stream';
import { setImmediate } from 'node:timers/promises';
import { NativeChannel, MAX_NATIVE_FRAME } from '../src/browser/native-channel.ts';
import { createNativeFixture } from './support/native.ts';
import type { BrowserContextPreparation } from '../src/host/browser-context.ts';
import type { NativeSurfaceState } from '../src/browser/session-contract.ts';
import { normalizeBrowserLink } from '../src/browser/links.ts';
const prep = (sessionId: string, requestId: string, signal = new AbortController().signal) => ({ sessionId, requestId, signal }) as BrowserContextPreparation;
const bytes = (value: unknown) => { const json = Buffer.from(JSON.stringify(value)); const frame = Buffer.alloc(json.length + 4); frame.writeUInt32LE(json.length); json.copy(frame, 4); return frame; };
function setup(t: TestContext, timeoutMs?: number) {
  const native = createNativeFixture({ timeoutMs }); t.after(() => native.close());
  let created = 0; const sessions = new Set<string>();
  native.browser.configureSessions({ async createSession() { const id = `test-chat-${++created}`; sessions.add(id); return id; },
    async verifySession(id) { if (!sessions.has(id)) throw new Error('controlled official lookup failure'); } });
  return { native, sessions, get created() { return created; } };
}
async function bind(native: ReturnType<typeof createNativeFixture>, surfaceId: string, requestId: string, state?: NativeSurfaceState) {
  state ??= await native.browser.state(surfaceId); assert.ok(state.sessionId && state.selectionKey);
  await native.browser.bindPrompt(surfaceId, state.sessionId, requestId, state.selectionKey); return state;
}

test('workspace catalog metadata belongs to the accepted request and cannot renew a changed sharing scope', async t => {
  const {native}=setup(t),scope=await native.open('workspace-catalog');
  let state=await native.browser.state(scope.id);const sid=state.sessionId!,key=state.selectionKey!,tab=state.activeTabId!;
  const origin=new AbortController();
  await native.browser.bindPrompt(scope.id,sid,'shared-request',key,false,{id:'catalog-view',signal:origin.signal});
  assert.equal(native.browser.workspaceSharedPagesAvailable(sid,'shared-request'),true);
  assert.equal(native.browser.workspaceSharedPagesAvailable('wrong-session','shared-request'),false);
  assert.equal(native.browser.workspaceSharedPagesAvailable(sid,'unknown-request'),false);
  state=await native.browser.share(scope.id,sid,tab,false,key);
  assert.equal(native.browser.workspaceSharedPagesAvailable(sid,'shared-request'),false);
  await native.browser.bindPrompt(scope.id,sid,'unshared-request',key,false,{id:'catalog-view',signal:origin.signal});
  assert.equal(native.browser.workspaceSharedPagesAvailable(sid,'unshared-request'),false);
  state=await native.browser.share(scope.id,sid,tab,true,key);
  assert.equal(native.browser.workspaceSharedPagesAvailable(sid,'shared-request'),false,'re-sharing cannot renew an earlier request');
  assert.equal(native.browser.workspaceSharedPagesAvailable(sid,'unshared-request'),false);
  await native.browser.bindPrompt(scope.id,sid,'fresh-request',key,false,{id:'catalog-view',signal:origin.signal});
  assert.equal(native.browser.workspaceSharedPagesAvailable(sid,'fresh-request'),true);
  await native.browser.bindPrompt(scope.id,sid,'quote-request',key,true,{id:'catalog-view',signal:origin.signal});
  assert.equal(native.browser.workspaceSharedPagesAvailable(sid,'quote-request'),false);
  await native.browser.endActions(sid,'fresh-request');
  assert.equal(native.browser.workspaceSharedPagesAvailable(sid,'fresh-request'),false);
  await native.browser.bindPrompt(scope.id,sid,'cancelled-request',key,false,{id:'catalog-view',signal:origin.signal});
  origin.abort();assert.equal(native.browser.workspaceSharedPagesAvailable(sid,'cancelled-request'),false);
  assert.equal(native.requests.some(row=>row.method==='context/action'),false,'catalog inspection grants and dispatches no page action');
});

test('withdrawing a remote share fences linked input while Native pins are still pending', async t => {
  const ref = '12345678-1234-1234-1234-123456789abc';
  const native = createNativeFixture({
    linkedReadSupported: true, linkedActionSupported: true, preauthorizedActions: true,
    actionReply(method, payload) {
      if (method === 'context/action-linked-prepare') return { challenge: ref, preview: { title: 'Remote B', origin: 'https://fixture.test' } };
      if (method === 'context/action-linked-begin') return { accepted: true };
      if (method === 'context/action-end') return { inputStopped: true };
      assert.equal(method, 'context/action');
      assert.equal(payload.query.operation, 'observe', 'withdrawn input must never arrive at the old Native grant');
      return { status: 'observed', sourceId: 'B', documentId: payload.document.documentId, url: payload.document.url,
        ref, nodes: [], truncated: false, inputStopped: true, view: { active: false, rootScroller: null } };
    },
  });
  t.after(() => native.close());
  let counter = 0;
  native.browser.configureSessions({ async createSession() { return `linked-test-${++counter}`; }, async verifySession() {} });
  const origin = await native.open('linked-origin', 'window-A');
  const state = await native.browser.state(origin.id);
  assert.ok(state.sessionId && state.selectionKey);
  const sid = state.sessionId, request = prep(sid, 'linked-write');
  native.addTab({ tabId: 'B', windowId: 'window-B', url: 'https://fixture.test/form', sharedSessionIds: [sid] });
  native.addTab({ tabId: 'C', windowId: 'window-B', bindingSessionId: sid, activate: true });
  const remote = await native.open('linked-target', 'window-B');
  const targetState = await native.browser.state(remote.id);
  assert.ok(targetState.selectionKey && targetState.sessionId === sid);
  const choices = await native.browser.linkedReadChoices(origin.id, sid, state.selectionKey, request.signal);
  assert.equal(choices.length, 1);
  const { title: _title, ...target } = choices[0]!;
  await native.browser.bindPrompt(origin.id, sid, request.requestId, state.selectionKey, false, { id: 'origin-view', signal: request.signal }, [target]);
  const targetRequest = { ...request, sourceId: 'B', documentId: target.documentId };
  const approve = async () => ({ outcome: 'allowed-once' as const });
  const observed = await native.browser.linkedAction({ ...targetRequest, query: { operation: 'observe' } }, approve);
  assert.equal(observed.ref, ref);
  const gate = native.pauseNextShare();
  t.after(gate.resume);
  const withdrawing = native.browser.share(remote.id, sid, 'B', false, targetState.selectionKey);
  await gate.entered;
  await assert.rejects(native.browser.linkedAction({ ...targetRequest,
    query: { operation: 'fill', ref, nodeId: 1, text: 'must not write' } }, approve), /stale-document/);
  assert.equal(native.requests.filter(row => row.method === 'context/action').length, 1);
  assert.ok(native.requests.some(row => row.method === 'context/action-end' && row.payload.requestId === request.requestId));
  gate.resume();
  await withdrawing;
});

test('automatic source sharing consumes a quote gesture once across views and never reopens a later denial', async t => {
  const h = setup(t); const first = await h.native.open('quote-share-one'); const second = await h.native.open('quote-share-two');
  let state = await h.native.browser.state(first.id); const sid = state.sessionId!; const key = state.selectionKey!; const tabId = state.activeTabId!;
  h.native.selectText(tabId, 'explicit source quote'); const quoteId = h.native.offerSelection(tabId);
  const before = h.native.requests.filter(row => row.method === 'context/pins').length;
  state = await h.native.browser.share(first.id, sid, tabId, true, key, undefined, quoteId);
  assert.equal(state.enabled, true);
  assert.equal(h.native.requests.filter(row => row.method === 'context/pins').length, before, 'already shared does not cancel or replace grants');
  state = await h.native.browser.share(first.id, sid, tabId, false, key); assert.equal(state.enabled, false);
  const afterDenial = h.native.requests.filter(row => row.method === 'context/pins').length;
  state = await h.native.browser.share(second.id, sid, tabId, true, key, undefined, quoteId);
  assert.equal(state.enabled, false, 'a second view cannot replay the old gesture');
  assert.equal(h.native.requests.filter(row => row.method === 'context/pins').length, afterDenial);
  state = await h.native.browser.share(first.id, sid, tabId, true, key);
  assert.equal(state.enabled, true, 'a new explicit manual choice still works');
});

test('automatic source sharing rejects wrong tabs and navigation after source proof but before pins', async t => {
  const h = setup(t); const scope = await h.native.open('quote-source-fence');
  let state = await h.native.browser.state(scope.id); const sid = state.sessionId!; const key = state.selectionKey!; const tabId = state.activeTabId!;
  state = await h.native.browser.share(scope.id, sid, tabId, false, key);
  const other = h.native.addTab({ activate: false });
  h.native.selectText(tabId, 'frozen old document'); const quoteId = h.native.offerSelection(tabId);
  await assert.rejects(h.native.browser.share(scope.id, sid, other.tabId, true, key, undefined, quoteId), /scope-mismatch/);
  await assert.rejects(h.native.browser.share(scope.id, sid, tabId, true, key, undefined, 'unowned-quote'), /stale-document/);
  const gate = h.native.pauseNextShare();
  const sharing = h.native.browser.share(scope.id, sid, tabId, true, key, undefined, quoteId); const rejected = assert.rejects(sharing, /stale-document/);
  await gate.entered; h.native.navigate(tabId, { url: 'https://example.test/new-source' }); gate.resume(); await rejected;
  state = await h.native.browser.state(scope.id);
  assert.equal(state.selectionKey, key, 'same-tab navigation alone cannot serve as the document fence');
  assert.equal(state.enabled, false); assert.equal(state.sharedTabs.length, 0);
});

test('quote sharing fence survives failed capture and another view retry; a fresh gesture can share again', async t => {
  const h = setup(t); const first = await h.native.open('quote-retry-one'); const second = await h.native.open('quote-retry-two');
  const state = await h.native.browser.state(first.id); const sid = state.sessionId!; const key = state.selectionKey!; const tabId = state.activeTabId!;
  h.native.selectText(tabId, 'same gesture across retry'); const quoteId = h.native.offerSelection(tabId);
  const gate = h.native.pauseNextSelection(); h.native.failNextSelection();
  const capturing = h.native.browser.captureSelection(first.id, sid, key, undefined, quoteId); const rejected = assert.rejects(capturing, /timeout/);
  await gate.entered;
  await h.native.browser.share(second.id, sid, tabId, false, key); gate.resume(); await rejected;
  await h.native.browser.captureSelection(second.id, sid, key, undefined, quoteId);
  const retried = await h.native.browser.share(second.id, sid, tabId, true, key, undefined, quoteId);
  assert.equal(retried.enabled, false, 'retrying an old gesture cannot adopt a newer permission fence');
  h.native.selectText(tabId, 'fresh explicit user gesture'); const freshId = h.native.offerSelection(tabId);
  const fresh = await h.native.browser.share(second.id, sid, tabId, true, key, undefined, freshId);
  assert.equal(fresh.enabled, true);
});

test('wall clock correction cannot expire a still-live native quote permission fence', async t => {
  const h = setup(t); const scope = await h.native.open('quote-clock-fence');
  const state = await h.native.browser.state(scope.id); const sid = state.sessionId!; const key = state.selectionKey!; const tabId = state.activeTabId!;
  h.native.selectText(tabId, 'native intent still live by monotonic time'); const quoteId = h.native.offerSelection(tabId);
  await h.native.browser.captureSelection(scope.id, sid, key, undefined, quoteId);
  await h.native.browser.share(scope.id, sid, tabId, false, key);
  const wallNow = Date.now(); t.mock.method(Date, 'now', () => wallNow + 180_000);
  await h.native.browser.captureSelection(scope.id, sid, key, undefined, quoteId);
  const result = await h.native.browser.share(scope.id, sid, tabId, true, key, undefined, quoteId);
  assert.equal(result.enabled, false, 'correcting wall time must not revive a gesture rejected by a newer manual choice');
});

test('new conversation moves only B, removes its old grant and preserves third-party manual sharing', async t => {
  const h = setup(t); h.native.addTab({ tabId: 'A', activate: true }); const surface = await h.native.open();
  const a = await h.native.browser.state(surface.id); const x = a.sessionId!;
  h.native.addTab({ tabId: 'B', activate: true, creation: { kind: 'user-link', userInitiated: true, sourceTabId: 'A' } });
  const b = await h.native.browser.state(surface.id);
  h.native.addTab({ tabId: 'E', activate: true }); let e = await h.native.browser.state(surface.id);
  e = await h.native.browser.share(surface.id, e.sessionId!, 'B', true, e.selectionKey!);
  h.native.activate('B'); const old = await h.native.browser.state(surface.id);
  const fresh = await h.native.browser.newConversation(surface.id, x, old.selectionKey!);
  assert.notEqual(fresh.sessionId, x); assert.deepEqual(fresh.sharedTabs.map(tab => tab.tabId), ['B']);
  assert.equal(h.created, 3); assert.equal(fresh.activeTabId, 'B');
  const context = h.native.contexts.get(surface.windowId)!;
  assert.deepEqual([...context.tabs.get('B')!.record.sharedSessionIds].sort(), [e.sessionId!, fresh.sessionId!].sort());
  assert.deepEqual(context.grants.get(x)!.tabIds, ['A']);
  h.native.activate('A'); const back = await h.native.browser.state(surface.id);
  assert.equal(back.sessionId, b.sessionId); assert.deepEqual(back.sharedTabs.map(tab => tab.tabId), ['A']);
  await assert.rejects(h.native.browser.newConversation(surface.id, x, old.selectionKey!));
  assert.equal(h.created, 3, 'a stale intent cannot create another official conversation');
});

test('new conversation on an unreadable blank tab is usable without granting text access', async t => {
  const h = setup(t); h.native.addTab({ tabId: 'blank', url: 'chrome://newtab/', documentId: null });
  const surface = await h.native.open(); const old = await h.native.browser.state(surface.id);
  const next = await h.native.browser.newConversation(surface.id, old.sessionId!, old.selectionKey!);
  assert.notEqual(next.sessionId, old.sessionId); assert.equal(next.status, 'unsupported');
  assert.equal(next.enabled, true); assert.equal(next.document, null);
  await bind(h.native, surface.id, 'blank-new', next);
  assert.equal((await h.native.browser.prepare(prep(next.sessionId!, 'blank-new'))).sources.length, 0);
});

test('moving B preserves another tab denial whose native acknowledgement has not succeeded', async t => {
  const h = setup(t); h.native.addTab({ tabId: 'A', activate: true }); const surface = await h.native.open();
  const a = await h.native.browser.state(surface.id); const x = a.sessionId!;
  h.native.addTab({ tabId: 'B', activate: true, creation: { kind: 'user-link', userInitiated: true, sourceTabId: 'A' } });
  const b = await h.native.browser.state(surface.id);
  h.native.failNextPins(2);
  await assert.rejects(h.native.browser.share(surface.id, x, 'A', false, b.selectionKey!));
  const fresh = await h.native.browser.newConversation(surface.id, x, b.selectionKey!);
  assert.notEqual(fresh.sessionId, x);
  h.native.activate('A'); const old = await h.native.browser.state(surface.id);
  assert.equal(old.sessionId, x); assert.deepEqual(old.sharedTabs, []);
  assert.deepEqual(h.native.contexts.get(surface.windowId)!.grants.get(x)?.tabIds ?? [], [], 'the retained denial eventually reaches native too');
});

test('unknown ACK plus failed reconciliation is recovered by the next native state without a second creation', async t => {
  const h = setup(t, 120); const surface = await h.native.open(); const old = await h.native.browser.state(surface.id);
  const gate = h.native.pauseNextRebindReply(); t.after(() => gate.resume());
  const pending = h.native.browser.newConversation(surface.id, old.sessionId!, old.selectionKey!);
  const rejected = assert.rejects(pending);
  await gate.entered; h.native.failNextCatalog(3); await rejected;
  const actual = await h.native.browser.state(surface.id);
  assert.notEqual(actual.sessionId, old.sessionId); assert.equal(h.created, 2);
  assert.equal(h.native.requests.filter(row => row.method === 'context/rebind').length, 1);
  assert.equal(h.native.requests.filter(row => row.method === 'context/pins' && row.payload.sessionId === old.sessionId && row.payload.tabIds.includes(old.activeTabId!)).length, 1, 'X was only shared before the move');
});

test('new conversation freezes the native revision before awaiting official creation', async t => {
  const native = createNativeFixture(); t.after(() => native.close());
  const entered = Promise.withResolvers<void>(); const release = Promise.withResolvers<void>(); t.after(() => release.resolve());
  let created = 0;
  native.browser.configureSessions({ async createSession() {
    if (++created === 2) { entered.resolve(); await release.promise; }
    return `official-${created}`;
  }, async verifySession() {} });
  native.addTab({ tabId: 'A', activate: true }); native.addTab({ tabId: 'C' });
  const surface = await native.open(); const old = await native.browser.state(surface.id);
  const pending = native.browser.newConversation(surface.id, old.sessionId!, old.selectionKey!); const rejected = assert.rejects(pending);
  await entered.promise; native.activate('C'); native.activate('A'); release.resolve(); await rejected;
  assert.equal((await native.browser.state(surface.id)).sessionId, old.sessionId);
  assert.equal(created, 2); assert.equal(native.requests.filter(row => row.method === 'context/rebind').length, 1);
});

test('accepted new conversation survives surface closure and a late ACK returns the actual new active tab', async t => {
  const h = setup(t); h.native.addTab({ tabId: 'A', activate: true }); h.native.addTab({ tabId: 'C' });
  const surface = await h.native.open(); const old = await h.native.browser.state(surface.id);
  const gate = h.native.pauseNextRebindReply(); t.after(() => gate.resume());
  const pending = h.native.browser.newConversation(surface.id, old.sessionId!, old.selectionKey!); await gate.entered;
  h.native.closeSurface(surface.id); h.native.activate('C'); gate.resume();
  const result = await pending;
  assert.equal(result.activeTabId, 'C'); assert.notEqual(result.sessionId, old.sessionId);
  const replacement = await h.native.open(); const state = await h.native.browser.state(replacement.id);
  assert.equal(state.activeTabId, 'C');
  if (result.sessionId !== null) assert.equal(state.sessionId, result.sessionId);
  h.native.activate('A'); const moved = await h.native.browser.state(replacement.id);
  assert.notEqual(moved.sessionId, old.sessionId); assert.notEqual(moved.sessionId, state.sessionId);
  assert.deepEqual(moved.sharedTabs.map(tab => tab.tabId), ['A']);
});

test('a lost rebind ACK is reconciled from native and concurrent duplicate intent creates only one session', async t => {
  const h = setup(t, 200); const surface = await h.native.open(); const old = await h.native.browser.state(surface.id);
  const gate = h.native.pauseNextRebindReply(); t.after(() => gate.resume());
  const one = h.native.browser.newConversation(surface.id, old.sessionId!, old.selectionKey!);
  const two = h.native.browser.newConversation(surface.id, old.sessionId!, old.selectionKey!);
  await gate.entered;
  const [a, b] = await Promise.all([one, two]);
  assert.equal(a.sessionId, b.sessionId); assert.notEqual(a.sessionId, old.sessionId); assert.equal(h.created, 2);
  assert.equal(h.native.requests.filter(packet => packet.method === 'context/rebind').length, 1);
  const renewed = await h.native.browser.state(surface.id); assert.equal(renewed.sessionId, a.sessionId);
});

for (const change of ['switch', 'switch-back', 'navigate', 'close'] as const) {
  test(`new conversation rejects native ${change} while creation/CAS is pending without overwriting current state`, async t => {
    const h = setup(t); h.native.addTab({ tabId: 'A', activate: true }); h.native.addTab({ tabId: 'C' });
    const surface = await h.native.open(); const old = await h.native.browser.state(surface.id);
    const gate = h.native.pauseNextRebind(); t.after(() => gate.resume());
    const pending = h.native.browser.newConversation(surface.id, old.sessionId!, old.selectionKey!);
    const rejected = assert.rejects(pending);
    await gate.entered;
    if (change === 'navigate') h.native.navigate('A', { text: 'different document' });
    else if (change === 'close') h.native.closeTab('A');
    else { h.native.activate('C'); if (change === 'switch-back') h.native.activate('A'); }
    gate.resume(); await rejected;
    const actual = await h.native.browser.state(surface.id);
    if (change === 'navigate' || change === 'switch-back') assert.equal(actual.sessionId, old.sessionId);
    else assert.equal(actual.activeTabId, 'C');
    assert.equal(h.native.contexts.get(surface.windowId)!.tabs.get('A')?.record.bindingSessionId ?? null, change === 'close' ? null : old.sessionId);
  });
}

test('existing active tab is lazily bound and shared; background existing tabs are identities without chats', async t => {
  const h = setup(t); const a = h.native.addTab({ tabId: 'A', creation: { kind: 'existing', userInitiated: null }, activate: true });
  h.native.addTab({ tabId: 'background', creation: { kind: 'existing', userInitiated: null } });
  const surface = await h.native.open(); assert.equal(h.created, 0);
  const state = await h.native.browser.state(surface.id);
  assert.equal(h.created, 1); assert.equal(state.activeTabId, 'A'); assert.deepEqual(state.sharedTabs.map(tab => tab.tabId), ['A']);
  assert.equal(state.tabs.length, 2); assert.equal(h.native.requests.filter(row => row.method === 'context/read').length, 0);
  await bind(h.native, surface.id, 'first', state);
  const context = await h.native.browser.prepare(prep(state.sessionId!, 'first'));
  assert.equal(context.sources[0]!.text, a.tab.text); assert.deepEqual(context.messagePage, { tabId: 'A', shared: true, readable: true });
});

test('an obsolete background restored CID cannot disable a healthy chat or create a replacement', async t => {
  const h = setup(t); h.sessions.add('valid-chat');
  h.native.addTab({ tabId: 'valid', activate: true, bindingSessionId: 'valid-chat' });
  h.native.addTab({ tabId: 'orphan', bindingSessionId: 'deleted-chat', creation: { kind: 'history', userInitiated: true } });
  const surface = await h.native.open();
  let state = await h.native.browser.state(surface.id);
  assert.equal(state.sessionId, 'valid-chat'); assert.equal(h.created, 0);
  assert.equal(h.native.requests.some(row => row.method === 'context/bind' && row.payload.tabId === 'orphan'), false);
  h.native.activate('orphan'); await assert.rejects(h.native.browser.state(surface.id));
  assert.equal(h.created, 0, 'an unavailable old conversation must not be replaced');
  h.native.activate('valid'); state = await h.native.browser.state(surface.id);
  assert.equal(state.sessionId, 'valid-chat'); assert.equal(h.created, 0);
});

test('delayed initial binding adopts the newer Native assignment after a guarded stale reply', async t => {
  const native = createNativeFixture();
  const entered = Promise.withResolvers<void>(), resume = Promise.withResolvers<void>();
  t.after(async () => { resume.resolve(); await native.close(); });
  let creates = 0;
  native.browser.configureSessions({
    async createSession() { ++creates; return 'unnecessary-session'; },
    async verifySession(id) {
      assert.ok(id === 'old-restored-chat' || id === 'newer-native-chat');
      if (id === 'old-restored-chat') { entered.resolve(); await resume.promise; }
    },
  });
  const { tab } = native.addTab({ tabId: 'A', bindingSessionId: 'old-restored-chat' });
  const surface = await native.open();
  const opening = native.browser.state(surface.id);
  await entered.promise;
  // A newer browser-owned binding of the exact same physical document lands
  // while the old session's official validation is still in flight.
  tab.record = { ...tab.record, bindingSessionId: 'newer-native-chat' };
  native.emitChanged();
  resume.resolve();
  const state = await opening;
  assert.equal(state.activeTabId, 'A');
  assert.equal(state.sessionId, 'newer-native-chat');
  assert.equal(tab.record.bindingSessionId, 'newer-native-chat');
  assert.equal(creates, 0);
  const binds = native.requests.filter(row => row.method === 'context/bind');
  assert.deepEqual(binds.map(row => row.payload.sessionId), ['old-restored-chat', 'newer-native-chat']);
});

test('restored sharing for an unbound background tab does not create its own conversation or re-share the active tab', async t => {
  const h = setup(t); h.sessions.add('restored-chat');
  h.native.addTab({ tabId: 'A', activate: true, bindingSessionId: 'restored-chat', creation: { kind: 'existing', userInitiated: null } });
  h.native.addTab({ tabId: 'E', creation: { kind: 'existing', userInitiated: null }, sharedSessionIds: ['restored-chat'], text: 'RESTORED-SHARED-E' });
  const surface = await h.native.open(); const state = await bind(h.native, surface.id, 'restored-request');
  assert.equal(state.sessionId, 'restored-chat'); assert.equal(state.enabled, false); assert.equal(h.created, 0);
  assert.deepEqual(state.sharedTabs.map(tab => tab.tabId), ['E']);
  const input = await h.native.browser.prepare(prep('restored-chat', 'restored-request'));
  assert.deepEqual(input.sources.map(source => source.id), ['E']); assert.equal(input.sources[0]!.text, 'RESTORED-SHARED-E');
  assert.equal(h.created, 0);
});

test('A unshared still gives user-link B its frozen chat, sharing only B; navigation never re-shares A', async t => {
  const h = setup(t); h.native.addTab({ tabId: 'A', activate: true }); const surface = await h.native.open();
  let state = await h.native.browser.state(surface.id); const chatA = state.sessionId!;
  state = await h.native.browser.share(surface.id, chatA, 'A', false, state.selectionKey!);
  h.native.addTab({ tabId: 'B', activate: true, creation: { kind: 'user-link', userInitiated: true, sourceTabId: 'A' } });
  state = await h.native.browser.state(surface.id);
  assert.equal(state.sessionId, chatA); assert.deepEqual(state.sharedTabs.map(tab => tab.tabId), ['B']);
  h.native.navigate('A', { url: 'https://example.test/C', text: 'NEW-C' }); h.native.activate('A');
  state = await h.native.browser.state(surface.id); assert.equal(state.sessionId, chatA); assert.equal(state.enabled, false);
  await bind(h.native, surface.id, 'A-question', state);
  const input = await h.native.browser.prepare(prep(chatA, 'A-question'));
  assert.deepEqual(input.sources.map(source => source.id), ['B']); assert.deepEqual(input.messagePage, { tabId: 'A', shared: false, readable: true });
  assert.equal(input.sources.some(source => source.text.includes('NEW-C')), false);
  h.native.addTab({ tabId: 'independent', activate: true }); const other = await h.native.browser.state(surface.id);
  assert.notEqual(other.sessionId, chatA);
  h.native.addTab({ tabId: 'late-child', activate: true, creation: { kind: 'user-link', userInitiated: true,
    sourceTabId: 'A', sourceSessionId: chatA } }); h.native.closeTab('A');
  assert.equal((await h.native.browser.state(surface.id)).sessionId, chatA, 'creation-time session survives a missing source tab');
});

// User requirement changed: an assistant's task tab continues the source chat.
// Conversation continuity still grants no automatic body-sharing permission.
test('assistant-created tab keeps the source chat without auto-sharing its body', async t => {
  const h = setup(t);
  const surface = await h.native.open();
  const source = await h.native.browser.state(surface.id);
  assert.ok(source.sessionId && source.activeTabId && source.document);
  const created = h.native.addTab({ tabId: 'work-tab', url: source.document.url,
    text: 'PRIVATE-WORK-TAB', creation: { kind: 'assistant-task', userInitiated: false,
      sourceTabId: source.activeTabId, sourceSessionId: source.sessionId } });
  await bind(h.native, surface.id, 'source-read-after-open');
  const input = await h.native.browser.prepare(prep(source.sessionId, 'source-read-after-open'));
  assert.deepEqual(input.sources.map(row => row.id), [source.activeTabId]);
  assert.equal(JSON.stringify(input).includes('PRIVATE-WORK-TAB'), false);
  assert.equal(h.created, 1);
  h.native.activate(created.tabId);
  const inspected = await h.native.browser.state(surface.id);
  assert.equal(inspected.sessionId, source.sessionId);
  assert.deepEqual(inspected.sharedTabs.map(tab => tab.tabId), [source.activeTabId]);
  assert.equal(inspected.sharedTabs.some(tab => tab.tabId === created.tabId), false);
  assert.equal(h.created, 1, 'selecting a task tab cannot mint another conversation');
  assert.equal(inspected.enabled, false);
});

test('top + blank tab and same-URL independent tabs get separate chats; unknown/script tabs never auto-share', async t => {
  const h = setup(t); const surface = await h.native.open(); const a = await h.native.browser.state(surface.id);
  for (const kind of ['independent', 'unknown', 'script'] as const) {
    h.native.addTab({ tabId: kind, url: 'chrome://newtab/', documentId: null, activate: true,
      creation: { kind, userInitiated: kind === 'independent' ? true : false } });
    const blank = await h.native.browser.state(surface.id); assert.notEqual(blank.sessionId, a.sessionId);
    assert.equal(blank.enabled, kind === 'independent'); assert.equal(blank.status, 'unsupported');
    h.native.navigate(kind, { url: a.document!.url, text: `BODY-${kind}` });
    const loaded = await h.native.browser.state(surface.id); assert.equal(loaded.sessionId, blank.sessionId); assert.equal(loaded.enabled, kind === 'independent');
  }
});

test('switching to another chat cannot redirect an accepted A+B read; shared sources preserve truncation', async t => {
  const h = setup(t); h.native.addTab({ tabId: 'A', text: 'A-ONLY', truncated: true, activate: true }); const surface = await h.native.open();
  const a = await h.native.browser.state(surface.id);
  h.native.addTab({ tabId: 'B', text: 'B-ONLY', creation: { kind: 'user-link', userInitiated: true, sourceTabId: 'A' } });
  await bind(h.native, surface.id, 'read-ab'); const gate = h.native.pauseNextRead(); t.after(() => gate.resume());
  const reading = h.native.browser.prepare(prep(a.sessionId!, 'read-ab')); await gate.entered;
  h.native.addTab({ tabId: 'E', text: 'NEVER-E', activate: true }); const e = await h.native.browser.state(surface.id);
  assert.notEqual(e.sessionId, a.sessionId); gate.resume();
  const input = await reading;
  assert.deepEqual(input.sources.map(source => source.id), ['A', 'B']); assert.equal(input.sources[0]!.truncated, true);
  assert.equal(JSON.stringify(input).includes('NEVER-E'), false);
  await assert.rejects(h.native.browser.bindPrompt(surface.id, a.sessionId!, 'stale', a.selectionKey!));
  h.native.activate('A'); const again = await h.native.browser.state(surface.id);
  await assert.rejects(h.native.browser.bindPrompt(surface.id, a.sessionId!, 'read-ab', e.selectionKey!));
  assert.equal(again.sessionId, a.sessionId);
});

test('manual plus changes the shared set without rebinding the target chat, and revocation cancels preparation', async t => {
  const h = setup(t); h.native.addTab({ tabId: 'A', activate: true }); const surface = await h.native.open();
  const a = await h.native.browser.state(surface.id); h.native.addTab({ tabId: 'E', activate: true });
  const e = await h.native.browser.state(surface.id); h.native.activate('A'); const active = await h.native.browser.state(surface.id);
  const shared = await h.native.browser.share(surface.id, a.sessionId!, 'E', true, active.selectionKey!);
  assert.deepEqual(shared.sharedTabs.map(tab => tab.tabId), ['A', 'E']);
  await bind(h.native, surface.id, 'pending'); const gate = h.native.pauseNextRead('E'); t.after(() => gate.resume());
  const reading = h.native.browser.prepare(prep(a.sessionId!, 'pending')); await gate.entered;
  await h.native.browser.share(surface.id, a.sessionId!, 'E', false, shared.selectionKey!);
  assert.deepEqual(await reading, {status: 'unavailable', sources: [], preparationError: 'scope-changed'});
  gate.resume(); await setImmediate();
  h.native.activate('E'); assert.equal((await h.native.browser.state(surface.id)).sessionId, e.sessionId);
  assert.ok(h.native.packets.some(packet => packet.kind === 'event' && packet.method === 'request/cancel'));
});

test('A and B keep their own chats when shared; user-opened C inherits A and can unshare A', async t => {
  const { native, sessions } = setup(t);
  native.addTab({ tabId: 'A', activate: true });
  const surface = await native.open();
  const state = () => native.browser.state(surface.id);
  const shares = (value: NativeSurfaceState) => value.sharedTabs.map(tab => tab.tabId).sort();
  const select = async (tabId: string) => { native.activate(tabId); return state(); };
  const a = await state();
  assert.ok(a.sessionId && a.selectionKey);
  assert.deepEqual(shares(a), ['A']);
  native.addTab({ tabId: 'B', activate: true });
  const b = await state();
  assert.ok(b.sessionId);
  assert.notEqual(b.sessionId, a.sessionId);
  assert.deepEqual(shares(b), ['B']);

  const backToA = await select('A');
  const addedB = await native.browser.share(surface.id, a.sessionId, 'B', true, backToA.selectionKey!);
  assert.deepEqual(shares(addedB), ['A', 'B']);
  const bWhileShared = await select('B');
  assert.equal(bWhileShared.sessionId, b.sessionId);
  assert.deepEqual(shares(bWhileShared), ['B']);
  const aWithB = await select('A');
  const removedB = await native.browser.share(surface.id, a.sessionId, 'B', false, aWithB.selectionKey!);
  assert.deepEqual(shares(removedB), ['A']);

  native.addTab({ tabId: 'C', activate: true,
    creation: { kind: 'user-link', sourceTabId: 'A', userInitiated: true } });
  const c = await state();
  assert.equal(c.sessionId, a.sessionId);
  assert.deepEqual(shares(c), ['A', 'C']);
  const removedA = await native.browser.share(surface.id, a.sessionId, 'A', false, c.selectionKey!);
  assert.deepEqual(shares(removedA), ['C']);
  native.navigate('A', { url: 'https://example.test/A-next' });
  const aAfterRemoval = await select('A');
  assert.equal(aAfterRemoval.sessionId, a.sessionId);
  assert.deepEqual(shares(aAfterRemoval), ['C']);
  const bAfterRemoval = await select('B');
  assert.equal(bAfterRemoval.sessionId, b.sessionId);
  assert.deepEqual(shares(bAfterRemoval), ['B']);
  assert.deepEqual(sessions, new Set([a.sessionId, b.sessionId]));
});

test('sharing an unused independent tab offers the existing chat without switching it', async t => {
  const { native } = setup(t);
  const a = native.addTab({ tabId: 'A', activate: true });
  const c = native.addTab({
    tabId: 'C', creation: { kind: 'independent', userInitiated: true }, text: 'C shared ordinary evidence',
  });
  const surface = await native.open();
  const source = await native.browser.state(surface.id);
  assert.ok(source.sessionId && source.selectionKey);
  await native.browser.share(surface.id, source.sessionId, c.tabId, true, source.selectionKey);
  native.activate(c.tabId);
  const independent = await native.browser.state(surface.id);
  assert.ok(independent.sessionId && independent.sessionId !== source.sessionId && independent.selectionKey);
  assert.equal(independent.sharedConversationOffer, source.sessionId);
  assert.equal(c.tab.record.bindingSessionId, independent.sessionId);
  await assert.rejects(native.browser.bindPrompt(surface.id, source.sessionId, 'not-joined', independent.selectionKey));

  await native.browser.openHistory(surface.id, source.sessionId, independent.selectionKey, undefined, undefined, true);
  const joined = await native.browser.state(surface.id);
  assert.equal(joined.sessionId, source.sessionId);
  assert.equal(joined.sharedConversationOffer, undefined);
  assert.equal(c.tab.record.bindingSessionId, source.sessionId);

  const unshared = await native.browser.share(surface.id, source.sessionId, c.tabId, false, joined.selectionKey!);
  assert.equal(unshared.sessionId, source.sessionId);
  assert.equal(c.tab.record.bindingSessionId, source.sessionId);
  assert.deepEqual(unshared.sharedTabs.map(tab => tab.tabId), [a.tabId]);
});

test('an untouched shared tab can start its own chat, while ambiguous sharing never picks a conversation', async t => {
  const { native } = setup(t);
  native.addTab({ tabId: 'A', activate: true });
  native.addTab({ tabId: 'C' });
  native.addTab({ tabId: 'D' });
  const surface = await native.open();
  const a = await native.browser.state(surface.id);
  assert.ok(a.sessionId && a.selectionKey);
  await native.browser.share(surface.id, a.sessionId, 'C', true, a.selectionKey);
  await native.browser.share(surface.id, a.sessionId, 'D', true, a.selectionKey);

  native.activate('C');
  const shared = await native.browser.state(surface.id);
  assert.equal(shared.sharedConversationOffer, a.sessionId);
  const c = await native.browser.newConversation(surface.id, shared.sessionId!, shared.selectionKey!);
  assert.notEqual(c.sessionId, a.sessionId);
  assert.notEqual(c.sessionId, shared.sessionId);
  assert.equal(c.sharedConversationOffer, undefined);
  assert.ok(c.sessionId && c.selectionKey);
  await native.browser.share(surface.id, c.sessionId, 'D', true, c.selectionKey);

  native.activate('D');
  const d = await native.browser.state(surface.id);
  assert.ok(d.sessionId && d.sessionId !== a.sessionId && d.sessionId !== c.sessionId);
  assert.equal(d.sharedConversationOffer, undefined);
  await assert.rejects(native.browser.openHistory(surface.id, a.sessionId, d.selectionKey!,
    undefined, undefined, true));
});

test('an already owned chat refuses the unused-tab continue entry', async t => {
  const { native } = setup(t);
  native.addTab({ tabId: 'A', activate: true });
  native.addTab({ tabId: 'B' });
  const surface = await native.open();
  const a = await native.browser.state(surface.id);
  assert.ok(a.sessionId && a.selectionKey);
  native.activate('B');
  const placeholder = await native.browser.state(surface.id);
  assert.ok(placeholder.sessionId && placeholder.selectionKey);
  const owned = await native.browser.newConversation(surface.id, placeholder.sessionId, placeholder.selectionKey);
  native.activate('A');
  const returnedToA = await native.browser.state(surface.id);
  await native.browser.share(surface.id, a.sessionId, 'B', true, returnedToA.selectionKey!);
  native.activate('B');
  const b = await native.browser.state(surface.id);
  assert.ok(b.sessionId && b.sessionId === owned.sessionId && b.selectionKey);
  assert.equal(b.sharedConversationOffer, undefined);
  await assert.rejects(native.browser.openHistory(surface.id, a.sessionId, b.selectionKey,
    undefined, undefined, true), { code: 'stale-document' });
  assert.equal((await native.browser.state(surface.id)).sessionId, b.sessionId);
});

test('navigation during a multi-page capture discards the entire batch while preserving the pending question', async t => {
  const h = setup(t); h.native.addTab({ tabId: 'A', activate: true }); const surface = await h.native.open(); const a = await h.native.browser.state(surface.id);
  h.native.addTab({ tabId: 'B', creation: { kind: 'user-link', userInitiated: true, sourceTabId: 'A' } });
  await bind(h.native, surface.id, 'navigation'); const gate = h.native.pauseNextRead('B'); t.after(() => gate.resume());
  const reading = h.native.browser.prepare(prep(a.sessionId!, 'navigation')); await gate.entered;
  h.native.navigate('A', { text: 'REPLACED-A' }); gate.resume();
  assert.deepEqual(await reading, {status: 'unavailable', sources: [], preparationError: 'scope-changed'});
});

test('closing Surface preserves accepted preparation and replacement Surface can revoke it; context close/stop still cancel', async t => {
  const h = setup(t); const surface = await h.native.open(); const state = await bind(h.native, surface.id, 'background');
  const gate = h.native.pauseNextRead(); t.after(() => gate.resume());
  const reading = h.native.browser.prepare(prep(state.sessionId!, 'background')); await gate.entered;
  h.native.closeSurface(surface.id); assert.equal(h.native.browser.resolveCapability(surface.token), undefined);
  await assert.rejects(h.native.browser.state(surface.id)); gate.resume(); assert.equal((await reading).status, 'ready');
  const replacement = await h.native.open(); const restored = await h.native.browser.state(replacement.id);
  assert.equal(restored.sessionId, state.sessionId);
  const gate2 = h.native.pauseNextRead(); t.after(() => gate2.resume()); await bind(h.native, replacement.id, 'stop');
  const abort = new AbortController(); const stop = h.native.browser.prepare(prep(state.sessionId!, 'stop', abort.signal));
  const rejected = assert.rejects(stop); await gate2.entered; abort.abort(new Error('official stop')); await rejected; gate2.resume();
  const gate3 = h.native.pauseNextRead(); t.after(() => gate3.resume()); await bind(h.native, replacement.id, 'window-close');
  const closing = h.native.browser.prepare(prep(state.sessionId!, 'window-close')); const rejected3 = assert.rejects(closing);
  await gate3.entered; h.native.closeContext(); await rejected3; gate3.resume();
});

test('catalog pages apply atomically and retry a stale revision without creating partial conversations', async t => {
  const h = setup(t);
  for (let i = 0; i < 40; i++) h.native.addTab({ tabId: `tab-${i}`, creation: { kind: 'existing', userInitiated: null }, activate: i === 0 });
  const surface = await h.native.open(); const gate = h.native.pauseNextCatalogPage(); t.after(() => gate.resume());
  const loading = h.native.browser.state(surface.id); await gate.entered; assert.equal(h.created, 0);
  h.native.navigate('tab-0', { title: 'updated', text: 'CURRENT', url: 'https://example.test/current' }); gate.resume();
  const state = await loading; assert.equal(state.tabs.length, 40); assert.equal(h.created, 1); assert.equal(state.document!.url, 'https://example.test/current');
});

test('many native change notices coalesce behind a blocked catalog without dropping user commands or scope cancellation', async t => {
  const h = setup(t);
  for (let i = 0; i < 40; i++) h.native.addTab({ tabId: `catalog-${i}`, creation: { kind: 'existing', userInitiated: null }, activate: i === 0 });
  const surface = await h.native.open(); await h.native.browser.state(surface.id);
  const before = h.native.requests.filter(packet => packet.method === 'context/catalog').length;
  const gate = h.native.pauseNextCatalogPage(); t.after(() => gate.resume());
  h.native.emitChanged(); await gate.entered;
  h.native.emitChanged(1000);
  const userState = h.native.browser.state(surface.id); gate.resume();
  assert.equal((await userState).activeTabId, 'catalog-0');
  const after = h.native.requests.filter(packet => packet.method === 'context/catalog').length;
  assert.ok(after - before < 24, `notifications should coalesce, not create ${after - before} catalog requests`);
  h.native.failNextCatalog(3); h.native.emitChanged(); await setImmediate(); h.native.failNextCatalog(0);
  assert.equal((await h.native.browser.state(surface.id)).activeTabId, 'catalog-0');
  const closingGate = h.native.pauseNextCatalogPage(); t.after(() => closingGate.resume());
  h.native.emitChanged(); await closingGate.entered; h.native.emitChanged(1000); h.native.closeContext();
  closingGate.resume(); await assert.rejects(h.native.browser.state(surface.id));
});

test('a delayed official session creation cannot publish the tab that is no longer active', async t => {
  const native = createNativeFixture(); t.after(() => native.close());
  const entered = Promise.withResolvers<void>(); const release = Promise.withResolvers<void>(); t.after(() => release.resolve());
  let serial = 0;
  native.browser.configureSessions({ async createSession() { const id = ++serial; if (id === 1) { entered.resolve(); await release.promise; } return `delayed-${id}`; }, async verifySession() {} });
  native.addTab({ tabId: 'A', creation: { kind: 'existing', userInitiated: null }, activate: true });
  native.addTab({ tabId: 'E', creation: { kind: 'existing', userInitiated: null } });
  const surface = await native.open(); const loading = native.browser.state(surface.id); await entered.promise;
  native.activate('E'); release.resolve(); const state = await loading;
  assert.equal(state.activeTabId, 'E'); assert.equal(state.sessionId, 'delayed-2');
});

test('pending provenance does not briefly enter an old chat; missing official history is not replaced with a new one', async t => {
  const h = setup(t); h.native.addTab({ tabId: 'pending', activate: true, creation: { kind: 'pending', userInitiated: null } }); const surface = await h.native.open();
  const state = await h.native.browser.state(surface.id); assert.equal(state.sessionId, null); assert.equal(h.created, 0);
  h.native.addTab({ tabId: 'missing', activate: true, bindingSessionId: 'missing-official-chat', creation: { kind: 'history', userInitiated: true } });
  await assert.rejects(h.native.browser.state(surface.id), /lookup failure/); assert.equal(h.created, 0);
});

test('failed native pins retain local denial, and initialization retries retain default sharing', async t => {
  const h = setup(t); const surface = await h.native.open(); h.native.failNextPins(3);
  await assert.rejects(h.native.browser.state(surface.id));
  h.native.failNextPins(0); let state = await h.native.browser.state(surface.id);
  assert.equal(h.created, 1, 'a failed bind/pins attempt must not create a replacement chat');
  assert.equal(state.enabled, true); assert.ok(surface.surface.record.sharedSessionIds.includes(state.sessionId!));
  h.native.failNextPins();
  await assert.rejects(h.native.browser.share(surface.id, state.sessionId!, state.activeTabId!, false, state.selectionKey!));
  state = await h.native.browser.state(surface.id); assert.equal(state.enabled, false, 'native failure cannot roll back the accepted product denial');
  state = await h.native.browser.share(surface.id, state.sessionId!, state.activeTabId!, false, state.selectionKey!);
  assert.equal(state.enabled, false); assert.equal(surface.surface.record.sharedSessionIds.includes(state.sessionId!), false);
});

test('a pre-aborted sharing command causes no native pins or local sharing mutation', async t => {
  const h = setup(t); const surface = await h.native.open(); const state = await h.native.browser.state(surface.id);
  const before = h.native.requests.filter(packet => packet.method === 'context/pins').length;
  const abort = new AbortController(); abort.abort(new Error('already canceled before admission'));
  await assert.rejects(h.native.browser.share(surface.id, state.sessionId!, state.activeTabId!, false, state.selectionKey!, abort.signal));
  assert.equal(h.native.requests.filter(packet => packet.method === 'context/pins').length, before);
  assert.equal((await h.native.browser.state(surface.id)).enabled, true);
});

test('accepted sharing mutations survive Surface/HTTP closure but remain revocable by their actual Window', async t => {
  for (const closing of ['surface', 'http', 'window'] as const) {
    const h = setup(t); const surface = await h.native.open(); const state = await h.native.browser.state(surface.id);
    const gate = h.native.pauseNextShare(); t.after(() => gate.resume());
    const uiAbort = new AbortController();
    const changing = h.native.browser.share(surface.id, state.sessionId!, state.activeTabId!, false, state.selectionKey!, uiAbort.signal);
    const rejected = closing === 'window' ? assert.rejects(changing) : undefined;
    await gate.entered;
    if (closing === 'window') h.native.closeContext();
    else if (closing === 'surface') h.native.closeSurface(surface.id);
    else uiAbort.abort(new Error('HTTP caller disconnected after admission'));
    gate.resume();
    if (closing === 'window') { await rejected; await assert.rejects(h.native.browser.state(surface.id)); continue; }
    assert.equal((await changing).enabled, false);
    const replacement = closing === 'surface' ? await h.native.open() : surface;
    const restored = await bind(h.native, replacement.id, `after-${closing}`);
    assert.equal(restored.sessionId, state.sessionId); assert.equal(restored.enabled, false);
    const input = await h.native.browser.prepare(prep(state.sessionId!, `after-${closing}`));
    assert.equal(input.sources.length, 0);
    assert.equal(h.native.requests.some(packet => packet.method === 'context/read'), false);
    assert.equal(surface.surface.record.sharedSessionIds.includes(state.sessionId!), false);
  }
});

test('a lost revocation acknowledgement never re-shares bound A or an unbound background E from native replicas', { timeout: 15_000 }, async t => {
  for (const target of ['A', 'E']) {
    const h = setup(t, 100);
    h.native.addTab({ tabId: 'A', activate: true });
    if (target === 'E') h.native.addTab({ tabId: 'E', text: 'MUST-STAY-UNSHARED-E', creation: { kind: 'existing', userInitiated: null } });
    const surface = await h.native.open(); let state = await h.native.browser.state(surface.id); const chat = state.sessionId!;
    if (target === 'E') state = await h.native.browser.share(surface.id, chat, 'E', true, state.selectionKey!);
    const before = h.native.packets.length;
    const gate = h.native.pauseNextShare(); t.after(() => gate.resume());
    const changing = h.native.browser.share(surface.id, chat, target, false, state.selectionKey!);
    const timedOut = assert.rejects(changing, /timeout/); await gate.entered;
    h.native.closeSurface(surface.id); await timedOut;
    const replacement = await h.native.open();
    if (target === 'E') h.native.failNextPins(); // Keep the old X replica present for the Y initialization below.
    state = await h.native.browser.state(replacement.id);
    assert.equal(state.sharedTabs.some(tab => tab.tabId === target), false);
    if (target === 'E') {
      assert.ok(h.native.contexts.get('fixture-window')!.tabs.get('E')!.record.sharedSessionIds.includes(chat),
        'the stale native X replica must still exist when testing Y initialization');
      assert.equal(h.created, 1, 'sharing background E must not create its own conversation');
      h.native.activate('E'); const own = await h.native.browser.state(replacement.id);
      assert.notEqual(own.sessionId, chat); assert.equal(own.enabled, true, 'first existing E ownership defaults shared to its new Y regardless of E in X');
      assert.equal(h.created, 2);
      h.native.activate('A'); state = await h.native.browser.state(replacement.id);
      assert.equal(state.sessionId, chat); assert.equal(state.sharedTabs.some(tab => tab.tabId === 'E'), false);
    }
    gate.resume(); await setImmediate();
    state = await bind(h.native, replacement.id, `after-lost-${target}`);
    const input = await h.native.browser.prepare(prep(chat, `after-lost-${target}`));
    assert.equal(input.sources.some(source => source.id === target), false);
    assert.equal(h.native.requests.some(packet => packet.method === 'context/read' && packet.payload.sessionId === chat && packet.payload.document.tabId === target), false);
    assert.equal(h.native.packets.slice(before).some(packet => packet.method === 'context/pins' && packet.payload.sessionId === chat && packet.payload.tabIds.includes(target)), false);
    if (target === 'E') {
      h.native.failNextPins();
      await assert.rejects(h.native.browser.share(replacement.id, chat, 'E', true, state.selectionKey!));
      state = await h.native.browser.state(replacement.id); assert.equal(state.sharedTabs.some(tab => tab.tabId === 'E'), false);
      state = await h.native.browser.share(replacement.id, chat, 'E', true, state.selectionKey!);
      assert.equal(state.sharedTabs.some(tab => tab.tabId === 'E'), true, 'only an explicit successful enable expands X again');
    }
  }
});

test('title-only updates do not revoke a read and the native truncation fact survives unchanged', async t => {
  const h = setup(t); const surface = await h.native.open(); const state = await bind(h.native, surface.id, 'title-update');
  const gate = h.native.pauseNextRead(); t.after(() => gate.resume());
  const reading = h.native.browser.prepare(prep(state.sessionId!, 'title-update')); await gate.entered;
  h.native.navigate(surface.tabId, { title: 'new title', documentId: surface.surface.record.documentId, truncated: true });
  gate.resume(); const result = await reading; assert.equal(result.sources[0]!.title, 'new title'); assert.equal(result.sources[0]!.truncated, true);
});

test('closing a scope before the queued surface-open handler cannot revive an old capability', async t => {
  for (const closeWindow of [false, true]) {
    const h = setup(t); const opening = h.native.open('opening');
    if (closeWindow) h.native.closeContext(); else h.native.closeSurface('opening');
    await assert.rejects(opening); assert.equal(h.native.browser.hasSurface('opening'), false);
  }
});

test('history rebinds the current native tab to the verified old session, and watch ends on scope closure', async t => {
  const h = setup(t); const surface = await h.native.open(); const a = await h.native.browser.state(surface.id);
  h.native.addTab({ tabId: 'E', activate: true }); const e = await h.native.browser.state(surface.id);
  await h.native.browser.openHistory(surface.id, a.sessionId!, e.selectionKey!);
  const history = await h.native.browser.state(surface.id); assert.equal(history.sessionId, a.sessionId); assert.equal(history.activeTabId, e.activeTabId);
  assert.equal(h.native.contexts.get(surface.windowId)!.tabs.size, 2);
  assert.equal(history.sharedTabs.some(tab => tab.tabId === e.activeTabId), false, 'history lookup must not automatically share an unrelated page');
  const watch = h.native.browser.watch(surface.id, history.version); const rejected = assert.rejects(watch);
  h.native.closeSurface(surface.id); await rejected;
});

test('native capability and prompt correlation cannot cross a window or be downgraded to plain chat', async t => {
  const h = setup(t); const aSurface = await h.native.open('A', 'window-A'); const a = await bind(h.native, aSurface.id, 'same-request');
  const bSurface = await h.native.open('B', 'window-B'); const b = await h.native.browser.state(bSurface.id);
  await assert.rejects(h.native.browser.bindPrompt(bSurface.id, b.sessionId!, 'same-request', b.selectionKey!));
  await assert.rejects(h.native.browser.bindPrompt(undefined, a.sessionId!, 'same-request'));
  assert.deepEqual(await h.native.browser.prepare(prep('plain-chat', 'unbound')), { status: 'unavailable', sources: [] });
});

test('closing one window during an action cannot resolve its late reply or retire the linked chat in the other window', { timeout: 10_000 }, async t => {
  const entered = Promise.withResolvers<void>(), late = Promise.withResolvers<void>();
  const ref = '12345678-1234-1234-1234-123456789abc';
  const native = createNativeFixture({ actionsVersion: 22, preauthorizedActions: true, actionReply: async (method, payload) => {
    if (method === 'context/action-begin') return { accepted: true };
    if (method === 'context/action-end') return { inputStopped: true };
    assert.equal(method, 'context/action');
    const document = payload.document;
    const identity = { sourceId: document.tabId, documentId: document.documentId, url: document.url };
    if (payload.query.operation === 'observe') return { ...identity, status: 'observed', ref,
      nodes: [{ node_id: 7 }], truncated: false, inputStopped: true, view: { active: true, rootScroller: null } };
    assert.equal(payload.query.operation, 'fill');
    if (document.tabId === 'A') { entered.resolve(); await late.promise; }
    return { ...identity, status: 'applied', ref: null, nodes: [], truncated: false, inputStopped: true, view: null };
  } });
  t.after(async () => { late.resolve(); await native.close(); });
  const sid = 'same-conversation-both-windows';
  native.browser.configureSessions({ async createSession() { assert.fail('Both windows already have an official conversation'); },
    async verifySession(id) { assert.equal(id, sid); } });
  const url = 'https://example.test/same-form';
  for (const tab of ['A', 'B']) native.addTab({ tabId: tab, windowId: 'window-' + tab, url,
    bindingSessionId: sid, sharedSessionIds: [sid], activate: true });
  const a = await native.open('surface-A', 'window-A'), b = await native.open('surface-B', 'window-B');
  const arm = async (surface: typeof a, rid: string) => {
    const state = await bind(native, surface.id, rid);
    assert.equal(state.sessionId, sid);
    assert.ok(state.document);
    const request = prep(sid, rid);
    const context = await native.browser.prepare(request);
    assert.deepEqual(context.sources.map(row => row.id), [surface.tabId]);
    await native.browser.authorizeActions(request, async () => assert.fail('The same conversation already has a session grant'));
    const target = { ...request, sourceId: surface.tabId, documentId: state.document.documentId };
    assert.equal((await native.browser.action({ ...target, query: { operation: 'observe' } })).ref, ref);
    return () => native.browser.action({ ...target, query: { operation: 'fill', ref, nodeId: 7, text: surface.tabId } });
  };
  const fillA = await arm(a, 'original-A'), fillB = await arm(b, 'independent-B');
  const lost = assert.rejects(fillA(), /service-lost/);
  await entered.promise;
  const acceptedInterruptions: string[] = [], liveNotice = Promise.withResolvers<void>();
  const off = native.browser.onActionInterrupted(event => {
    acceptedInterruptions.push(event.requestId);
    if (event.requestId === 'independent-B') liveNotice.resolve();
  });
  t.after(off);
  native.closeContext(a.windowId);
  await lost;
  late.resolve();
  native.interruptActions(a.contextId, sid, 'independent-B');
  native.interruptActions(b.contextId, sid, 'original-A');
  assert.equal((await fillB()).status, 'applied');
  assert.equal((await native.browser.state(b.id)).sessionId, sid);
  assert.deepEqual(acceptedInterruptions, []);
  const mutations = native.requests.filter(row => row.method === 'context/action' && row.payload.query.operation === 'fill');
  assert.deepEqual(mutations.map(row => [row.payload.contextId, row.payload.requestId, row.payload.document.tabId]),
    [[a.contextId, 'original-A', 'A'], [b.contextId, 'independent-B', 'B']]);
  const stops = native.packets.filter(row => row.kind === 'request' && row.method === 'context/action-end');
  assert.deepEqual(stops.map(row => [row.payload.contextId, row.payload.requestId]), [[a.contextId, 'original-A']]);
  assert.equal(native.browser.actionExecutionEnded(sid, 'original-A'), true);
  assert.equal(native.browser.actionExecutionEnded(sid, 'independent-B'), false);
  native.interruptActions(b.contextId, sid, 'independent-B');
  await liveNotice.promise;
  assert.deepEqual(acceptedInterruptions, ['independent-B']);
});

test('history keeps target live shares, moves only current binding and never navigates the website', async t => {
  const h=setup(t);const surface=await h.native.open();const a=await h.native.browser.state(surface.id),x=a.sessionId!;
  const url=surface.surface.record.url;
  const b=h.native.addTab({tabId:'B',activate:true,creation:{kind:'user-link',userInitiated:true,sourceTabId:a.activeTabId!,sourceSessionId:x}});
  await h.native.browser.state(surface.id);
  h.native.addTab({tabId:'E',activate:true});const e=await h.native.browser.state(surface.id),y=e.sessionId!;
  h.native.activate(a.activeTabId!);const selected=await h.native.browser.state(surface.id);
  await h.native.browser.openHistory(surface.id,y,selected.selectionKey!);
  const moved=await h.native.browser.state(surface.id);
  assert.equal(moved.activeTabId,a.activeTabId);assert.equal(moved.sessionId,y);assert.equal(moved.tabs.length,3);
  assert.equal(surface.surface.record.url,url);assert.equal(b.tab.record.bindingSessionId,x);
  assert.deepEqual(moved.sharedTabs.map(tab=>tab.tabId),['E']);
  h.native.activate('B');const remaining=await h.native.browser.state(surface.id);
  assert.equal(remaining.sessionId,x);assert.deepEqual(remaining.sharedTabs.map(tab=>tab.tabId),['B']);
  h.native.activate(a.activeTabId!);const reopened=await h.native.open('history-reopen');
  assert.equal((await h.native.browser.state(reopened.id)).sessionId,y);
});

test('history opened after editing rejects navigation since the original edit gesture', async t => {
  const h = setup(t); const surface = await h.native.open();
  const before = await h.native.browser.state(surface.id);
  h.native.addTab({ tabId: 'branch-target', activate: true });
  const target = await h.native.browser.state(surface.id);
  h.native.activate(before.activeTabId!); const selected = await h.native.browser.state(surface.id);
  h.native.navigate(selected.activeTabId!, { url: 'https://example.test/new-document', documentId: 'new-document', title: 'new document' });
  const changed = await h.native.browser.state(surface.id);
  assert.equal(changed.selectionKey, selected.selectionKey, 'same tab navigation retains the session key');
  assert.notEqual(changed.document?.documentId, selected.document?.documentId);
  await assert.rejects(h.native.browser.openHistory(surface.id, target.sessionId!, selected.selectionKey!, undefined,
    { sessionId: selected.sessionId!, version: selected.version }));
  assert.equal((await h.native.browser.state(surface.id)).sessionId, selected.sessionId);
  assert.equal(h.native.requests.filter(packet => packet.method === 'context/open-session').length, 0);
});

test('edit history guard also rejects navigation between unreadable documents', async t => {
  const h = setup(t); h.native.addTab({ tabId: 'internal', url: 'chrome://newtab/', documentId: null, activate: true });
  const surface = await h.native.open(), before = await h.native.browser.state(surface.id);
  h.native.addTab({ tabId: 'target', activate: true }); const target = await h.native.browser.state(surface.id);
  h.native.activate(before.activeTabId!); const selected = await h.native.browser.state(surface.id);
  h.native.navigate(selected.activeTabId!, { url: 'chrome://settings/', documentId: null });
  const changed = await h.native.browser.state(surface.id);
  assert.equal(selected.document, null); assert.equal(changed.document, null); assert.equal(changed.selectionKey, selected.selectionKey);
  await assert.rejects(h.native.browser.openHistory(surface.id, target.sessionId!, selected.selectionKey!, undefined,
    { sessionId: selected.sessionId!, version: selected.version }));
  assert.equal(h.native.requests.filter(packet => packet.method === 'context/open-session').length, 0);
});

test('lost history acknowledgement is reconciled once, without a second tab or a new page grant', async t=>{
  const h=setup(t,40);const surface=await h.native.open();const a=await h.native.browser.state(surface.id);
  h.native.addTab({tabId:'E',activate:true});const e=await h.native.browser.state(surface.id);
  const gate=h.native.pauseNextRebindReply();t.after(()=>gate.resume());
  const opening=h.native.browser.openHistory(surface.id,a.sessionId!,e.selectionKey!);
  await gate.entered;await opening;gate.resume();
  const state=await h.native.browser.state(surface.id);
  assert.equal(state.activeTabId,'E');assert.equal(state.sessionId,a.sessionId);assert.equal(state.tabs.length,2);
  assert.equal(state.sharedTabs.some(tab=>tab.tabId==='E'),false);
  assert.equal(h.native.requests.filter(packet=>packet.method==='context/open-session').length,1);
});

test('history cannot revive the target conversation pending sharing denial', async t=>{
  const h=setup(t);const surface=await h.native.open();const a=await h.native.browser.state(surface.id);
  h.native.addTab({tabId:'E',activate:true});let y=await h.native.browser.state(surface.id);
  h.native.addTab({tabId:'F',activate:false,creation:{kind:'script',userInitiated:false}});y=await h.native.browser.state(surface.id);
  y=await h.native.browser.share(surface.id,y.sessionId!,'F',true,y.selectionKey!);
  h.native.failNextPins();await assert.rejects(h.native.browser.share(surface.id,y.sessionId!,'F',false,y.selectionKey!));
  h.native.activate(a.activeTabId!);const x=await h.native.browser.state(surface.id);
  await h.native.browser.openHistory(surface.id,y.sessionId!,x.selectionKey!);
  const moved=await h.native.browser.state(surface.id);
  assert.equal(moved.sessionId,y.sessionId);assert.deepEqual(moved.sharedTabs.map(tab=>tab.tabId),['E']);
  assert.equal(h.native.contexts.get(surface.windowId)!.tabs.get('F')!.record.sharedSessionIds.includes(y.sessionId!),false);
});

test('history verification rejects navigation and switching away then back, without retargeting the click', async t=>{
  for(const kind of ['navigation','away-back']){
    const native=createNativeFixture();t.after(()=>native.close());const entered=Promise.withResolvers<void>(),release=Promise.withResolvers<void>();t.after(()=>release.resolve());let serial=0;
    native.browser.configureSessions({async createSession(){return `chat-${++serial}`;},async verifySession(id){if(id==='old'){entered.resolve();await release.promise;}}});
    const surface=await native.open();const a=await native.browser.state(surface.id);
    const opening=native.browser.openHistory(surface.id,'old',a.selectionKey!),rejected=assert.rejects(opening);await entered.promise;
    if(kind==='navigation'){native.navigate(a.activeTabId!,{url:'https://example.test/changed'});await native.browser.state(surface.id);}
    else {native.addTab({tabId:'B',activate:true});await native.browser.state(surface.id);native.activate(a.activeTabId!);await native.browser.state(surface.id);}
    release.resolve();await rejected;
    assert.equal(native.requests.some(packet=>packet.method==='context/open-session'),false);
    assert.equal((await native.browser.state(surface.id)).sessionId,a.sessionId);
  }
});

test('submitted page markers and source membership are frozen before preparation, rather than silently switching inputs', async t => {
  const h = setup(t); const surface = await h.native.open(); const a = await bind(h.native, surface.id, 'before-revocation');
  await h.native.browser.share(surface.id, a.sessionId!, a.activeTabId!, false, a.selectionKey!);
  assert.deepEqual(await h.native.browser.prepare(prep(a.sessionId!, 'before-revocation')),
    {status: 'unavailable', sources: [], preparationError: 'scope-changed'});
  assert.equal(h.native.requests.some(packet => packet.method === 'context/read'), false);
});

test('a scope change racing with Stop remains cancellation and protocol failures remain errors', async t => {
  const h = setup(t), surface = await h.native.open(), state = await bind(h.native, surface.id, 'stop-and-navigation');
  const gate = h.native.pauseNextRead(); t.after(gate.resume);
  const stop = new AbortController(), reason = new Error('explicit task stop');
  const pending = h.native.browser.prepare(prep(state.sessionId!, 'stop-and-navigation', stop.signal));
  const rejected = assert.rejects(pending, error => error === reason);
  await gate.entered; h.native.navigate(surface.tabId, {text: 'REPLACEMENT-MUST-NOT-BE-USED'}); stop.abort(reason); gate.resume(); await rejected;
  const current = await bind(h.native, surface.id, 'protocol-failure');
  h.native.failNextRead('protocol-error');
  await assert.rejects(h.native.browser.prepare(prep(current.sessionId!, 'protocol-failure')), /protocol-error/);
});

test('a fresh explicit request can read after reshare without renewing the old request or its read authority', async t => {
  const native = createNativeFixture({linkedReadSupported: true}); t.after(() => native.close());
  native.browser.configureSessions({async createSession() {return 'reshare-owner';}, async verifySession() {}});
  const surface = await native.open(), state = await bind(native, surface.id, 'old-request');
  assert.equal((await native.browser.prepare(prep(state.sessionId!, 'old-request'))).status, 'ready');
  const unshared = await native.browser.share(surface.id, state.sessionId!, surface.tabId, false, state.selectionKey!);
  const shared = await native.browser.share(surface.id, state.sessionId!, surface.tabId, true, unshared.selectionKey!);
  await bind(native, surface.id, 'fresh-request', shared);
  assert.equal((await native.browser.prepare(prep(state.sessionId!, 'fresh-request'))).status, 'ready');
  const reads = native.requests.filter(packet => packet.method === 'context/read').length;
  assert.deepEqual(await native.browser.prepare(prep(state.sessionId!, 'old-request')),
    {status: 'unavailable', sources: [], preparationError: 'scope-changed'});
  await assert.rejects(native.browser.read({...prep(state.sessionId!, 'old-request'), sourceId: surface.tabId,
    documentId: shared.document!.documentId, query: {kind: 'read', offset: 0}}), /stale-document/);
  assert.equal(native.requests.filter(packet => packet.method === 'context/read').length, reads);
});

test('a delayed history verification cannot open a tab after the user selected another conversation', async t => {
  const native = createNativeFixture(); t.after(() => native.close());
  const entered = Promise.withResolvers<void>(); const release = Promise.withResolvers<void>(); t.after(() => release.resolve());
  let serial = 0;
  native.browser.configureSessions({ async createSession() { return `history-chat-${++serial}`; }, async verifySession(id) { if (id === 'old') { entered.resolve(); await release.promise; } } });
  const surface = await native.open(); const a = await native.browser.state(surface.id);
  const opening = native.browser.openHistory(surface.id, 'old', a.selectionKey!); const rejected = assert.rejects(opening); await entered.promise;
  native.addTab({ tabId: 'E', activate: true }); await native.browser.state(surface.id); release.resolve(); await rejected;
  assert.equal(native.requests.some(packet => packet.method === 'context/open-session'), false);
});

test('clicked links accept only complete credential-free HTTP(S) URLs and never fetch their body', async t => {
  for (const bad of [undefined, '', '/relative', '//example.test/path', 'javascript:alert(1)', 'data:text/html,x', 'file:///C:/private',
    'https://name:secret@example.test/', 'http://name@example.test/', 'https://example.test/\npath', 'https://example.test/\u007f',
    'https:\\example.test/', ' https://example.test/', 'https://example.test/' + 'x'.repeat(4096)]) {
    assert.equal(normalizeBrowserLink(bad), undefined, String(bad));
  }
  assert.equal(normalizeBrowserLink('HTTP://192.168.9.101:8001/path?q=1#part'), 'http://192.168.9.101:8001/path?q=1#part');
  const h = setup(t); const surface = await h.native.open(); let state = await h.native.browser.state(surface.id);
  const chat = state.sessionId!; const source = state.activeTabId!;
  state = await h.native.browser.share(surface.id, chat, source, false, state.selectionKey!);
  for (const bad of ['javascript:alert(1)', 'https://name:secret@example.test/', 'https://example.test/\n']) {
    await assert.rejects(h.native.browser.openLink(surface.id, chat, bad, state.selectionKey!));
  }
  assert.equal(h.native.requests.some(packet => packet.method === 'context/open-link'), false);
  await h.native.browser.openLink(surface.id, chat, 'http://192.168.9.101:8001/path?q=1#part', state.selectionKey!);
  const linked = await h.native.browser.state(surface.id);
  assert.equal(linked.sessionId, chat); assert.notEqual(linked.activeTabId, source);
  assert.deepEqual(linked.sharedTabs.map(tab => tab.tabId), [linked.activeTabId]);
  assert.equal(linked.tabs.find(tab => tab.tabId === source)?.shared, false);
  const opened = h.native.requests.filter(packet => packet.method === 'context/open-link'); assert.equal(opened.length, 1);
  assert.deepEqual(opened[0]!.payload, { contextId: surface.contextId, sessionId: chat, sourceTabId: source, url: 'http://192.168.9.101:8001/path?q=1#part' });
  const target = h.native.contexts.get(surface.windowId)!.tabs.get(linked.activeTabId!)!.record;
  assert.deepEqual(target.creation, { kind: 'user-link', userInitiated: true, sourceTabId: source, sourceSessionId: chat });
  assert.equal(h.native.requests.filter(packet => packet.method === 'context/read').length, 0);
});

test('a clicked link cannot use another window, a stale selection or a pre-aborted/closed surface', async t => {
  const h = setup(t); const aSurface = await h.native.open('link-A', 'window-A'); const a = await h.native.browser.state(aSurface.id);
  const bSurface = await h.native.open('link-B', 'window-B'); const b = await h.native.browser.state(bSurface.id);
  await assert.rejects(h.native.browser.openLink(bSurface.id, a.sessionId!, 'https://example.test/link', a.selectionKey!));
  const aborted = new AbortController(); aborted.abort(new Error('pre-aborted link'));
  const count = h.native.packets.filter(packet => packet.kind === 'request').length;
  await assert.rejects(h.native.browser.openLink(aSurface.id, a.sessionId!, 'https://example.test/link', a.selectionKey!, aborted.signal), /pre-aborted link/);
  assert.equal(h.native.packets.filter(packet => packet.kind === 'request').length, count);
  h.native.addTab({ tabId: 'new-A', windowId: 'window-A', activate: true });
  await assert.rejects(h.native.browser.openLink(aSurface.id, a.sessionId!, 'https://example.test/link', a.selectionKey!));
  h.native.closeSurface(bSurface.id);
  await assert.rejects(h.native.browser.openLink(bSurface.id, b.sessionId!, 'https://example.test/link', b.selectionKey!));
  assert.equal(h.native.requests.some(packet => packet.method === 'context/open-link'), false);
});

test('a View user-link creation inherits its verified chat while the physical source keeps another chat', async t => {
  const h=setup(t),surface=await h.native.open('view-link-origin');
  const original=await h.native.browser.state(surface.id),source=original.activeTabId!,sourceChat=original.sessionId!;
  const viewChat='verified-view-A';h.sessions.add(viewChat);
  const sourceRecord=h.native.contexts.get(surface.windowId)!.tabs.get(source)!.record;
  const before=structuredClone(sourceRecord);
  const link=h.native.addTab({tabId:'view-user-link',activate:true,url:'https://example.test/destination',
    creation:{kind:'user-link',userInitiated:true,sourceTabId:source,sourceSessionId:viewChat}});
  const state=await h.native.browser.state(surface.id);
  assert.equal(state.sessionId,viewChat);assert.equal(state.activeTabId,link.tabId);
  assert.equal(link.tab.record.bindingSessionId,viewChat);assert.deepEqual(link.tab.record.sharedSessionIds,[viewChat]);
  const currentSource=h.native.contexts.get(surface.windowId)!.tabs.get(source)!.record;
  assert.deepEqual(currentSource,before);assert.equal(currentSource.bindingSessionId,sourceChat);
  assert.equal(h.native.requests.filter(packet=>packet.method==='context/read').length,0);
});

test('opening a clicked link inherits its chat without expanding an already full ten-tab sharing set', async t => {
  const h = setup(t); const surface = await h.native.open('link-full'); let state = await h.native.browser.state(surface.id);
  const chat = state.sessionId!;
  for (let index = 0; index < 9; index++) {
    const tab = h.native.addTab({ tabId: `shared-${index}`, creation: { kind: 'existing', userInitiated: null } });
    state = await h.native.browser.share(surface.id, chat, tab.tabId, true, state.selectionKey!);
  }
  assert.equal(state.sharedTabs.length, 10);
  await h.native.browser.openLink(surface.id, chat, 'https://example.test/eleventh', state.selectionKey!);
  const linked = await h.native.browser.state(surface.id);
  assert.equal(linked.sessionId, chat); assert.equal(linked.sharedTabs.length, 10); assert.equal(linked.enabled, false);
  assert.equal(linked.sharedTabs.some(tab => tab.tabId === linked.activeTabId), false);
  assert.equal(h.native.requests.some(packet => packet.method === 'context/read'), false);
});

test('link verification rechecks selection, and an accepted click survives UI close but not window close', async t => {
  for (const finish of ['switch', 'surface', 'window'] as const) {
    const native = createNativeFixture(); t.after(() => native.close());
    const entered = Promise.withResolvers<void>(); const release = Promise.withResolvers<void>(); t.after(() => release.resolve());
    let checking = false; let created = 0;
    native.browser.configureSessions({ async createSession() { return `link-chat-${++created}`; }, async verifySession() {
      if (checking) { checking = false; entered.resolve(); await release.promise; }
    } });
    const surface = await native.open(`link-${finish}`); const state = await native.browser.state(surface.id);
    checking = true;
    const ui = new AbortController();
    const opening = native.browser.openLink(surface.id, state.sessionId!, 'https://example.test/clicked', state.selectionKey!, ui.signal);
    const outcome = finish === 'surface' ? opening : assert.rejects(opening);
    await entered.promise;
    if (finish === 'switch') native.addTab({ tabId: 'other', activate: true });
    else if (finish === 'surface') { native.closeSurface(surface.id); ui.abort(new Error('view closed after acceptance')); }
    else native.closeContext();
    release.resolve(); await outcome;
    const links = native.requests.filter(packet => packet.method === 'context/open-link'); assert.equal(links.length, finish === 'surface' ? 1 : 0);
    if (finish === 'surface') {
      const replacement = await native.open('link-replacement'); const current = await native.browser.state(replacement.id);
      assert.equal(current.sessionId, state.sessionId); assert.equal(current.document?.url, 'https://example.test/clicked');
    }
  }
});

test('a missing link acknowledgement never retries a native open command', async t => {
  const h = setup(t, 80); const surface = await h.native.open(); const state = await h.native.browser.state(surface.id);
  const gate = h.native.pauseNextLinkReply(); t.after(() => gate.resume());
  const opening = h.native.browser.openLink(surface.id, state.sessionId!, 'https://example.test/once', state.selectionKey!);
  const rejected = assert.rejects(opening, /timeout/); await gate.entered; await rejected;
  assert.equal(h.native.requests.filter(packet => packet.method === 'context/open-link').length, 1);
  gate.resume(); await setImmediate();
  const replacement = await h.native.open('after-unknown-link'); const current = await h.native.browser.state(replacement.id);
  assert.equal(current.document?.url, 'https://example.test/once');
  assert.equal(h.native.requests.filter(packet => packet.method === 'context/open-link').length, 1);
});

test('v2 framing rejects old version, malformed UTF8, extra fields, oversized and truncated frames', async t => {
  assert.equal(MAX_NATIVE_FRAME, 1_048_576);
  for (const [data, ended] of [[bytes({ version: 1, kind: 'event', method: 'surface/closed', payload: { surfaceId: 'bad' } }), false],
    [bytes({ version: 2, kind: 'event', method: 'surface/closed', payload: { surfaceId: 'bad' }, forged: true }), false],
    [Buffer.from([1, 0, 16, 0]), false], [Buffer.from([2, 0, 0, 0, 0xc3, 0x28]), false], [Buffer.from([20, 0, 0, 0, 0x7b]), true]] as const) {
    const input = new PassThrough(); const output = new PassThrough(); output.resume(); let closed = false;
    const channel = new NativeChannel({ input, output, onRequest: () => ({}), onEvent: () => {}, onClose: () => { closed = true; } });
    t.after(() => channel.close()); input.write(data); if (ended) input.end(); await setImmediate(); assert.equal(closed, true);
  }
});

test('transport limits pending and blocked writes without a lifetime request quota', async t => {
  for (const padding of ['', 'x'.repeat(300_000)]) {
    const input = new PassThrough(); const output = new Writable({ write(_chunk, _encoding, _callback) {} });
    const channel = new NativeChannel({ input, output, timeoutMs: 2, onRequest: () => ({}), onEvent: () => {} }); t.after(() => channel.close());
    for (let wave = 0; wave < 6 && channel.available; wave++) await Promise.all(Array.from({ length: 16 }, () => assert.rejects(channel.request('context/catalog', { contextId: 'test', fixturePadding: padding }))));
    assert.equal(channel.available, false); await channel.close();
  }
});
