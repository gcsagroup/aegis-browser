import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {createNativeFixture} from './support/native.ts';
import type {NativeSurfaceState, NativeTabRecord} from '../src/browser/session-contract.ts';

/** Real NativeBrowserClient/session-service and framed transport; synthetic
 * browser facts and the public session factory. No Native window or LLM. */
function setup(t: TestContext, onVerify?: (id: string) => Promise<void>) {
  const native = createNativeFixture(), sessions = new Set<string>(), releases: (() => void)[] = [];
  let created = 0;
  native.browser.configureSessions({async createSession() {const id = `task-source-${++created}`; sessions.add(id); return id;},
    async verifySession(id) {await onVerify?.(id); if (!sessions.has(id)) throw Error('controlled missing official session');}});
  t.after(async () => {for (const release of releases) release(); await native.close();});
  return {native, sessions, releases, get created() {return created;}};
}
async function source(h: ReturnType<typeof setup>) {
  const surface = await h.native.open(), state = await h.native.browser.state(surface.id);
  assert.ok(state.sessionId && state.activeTabId);
  return {surface, state};
}
const provenance = (state: NativeSurfaceState): NativeTabRecord['creation'] => ({kind: 'assistant-task', userInitiated: false,
  sourceTabId: state.activeTabId!, sourceSessionId: state.sessionId!});

test('task-tab background binding preserves its source CID for restore without granting body access', async t => {
  const h = setup(t), {surface, state} = await source(h);
  const child = h.native.addTab({tabId: 'background-task', creation: provenance(state), text: 'PRIVATE-TASK-BODY'});
  const original = await h.native.browser.state(surface.id);
  assert.equal(original.sessionId, state.sessionId); assert.equal(original.activeTabId, state.activeTabId);
  assert.equal(child.tab.record.bindingSessionId, state.sessionId, 'the native restore hint must exist even before this task tab is selected');
  assert.deepEqual(child.tab.record.sharedSessionIds, []); assert.equal(h.created, 1);
  assert.ok(h.native.requests.filter(row => row.method === 'context/pins').every(row => !row.payload.tabIds.includes(child.tabId)));
  assert.equal(h.native.requests.some(row => row.method === 'context/action-begin' || row.method === 'context/read-created'), false);
});

test('task-tab source CID survives a closed opener and does not share the new active document', async t => {
  const h = setup(t), {surface, state} = await source(h);
  const child = h.native.addTab({tabId: 'orphan-task', creation: provenance(state)});
  h.native.closeTab(state.activeTabId!); h.native.activate(child.tabId);
  const selected = await h.native.browser.state(surface.id);
  assert.equal(selected.sessionId, state.sessionId); assert.equal(selected.activeTabId, child.tabId);
  assert.equal(selected.enabled, false); assert.deepEqual(selected.sharedTabs, []); assert.equal(h.created, 1);
});

test('task-tab captures the creation-time CID rather than following a later opener conversation', async t => {
  const h = setup(t), {surface, state} = await source(h);
  const child = h.native.addTab({tabId: 'captured-task', creation: provenance(state)}), opener = child.context.tabs.get(state.activeTabId!)!;
  h.sessions.add('newer-opener-chat'); opener.record = {...opener.record, bindingSessionId: 'newer-opener-chat'};
  h.native.activate(child.tabId);
  const selected = await h.native.browser.state(surface.id);
  assert.equal(selected.sessionId, state.sessionId); assert.equal(opener.record.bindingSessionId, 'newer-opener-chat'); assert.equal(h.created, 1); assert.equal(selected.enabled, false);
});

test('task-tab explicit newer Native binding wins over its original creation provenance', async t => {
  const h = setup(t), {surface, state} = await source(h); h.sessions.add('explicit-other-chat');
  const child = h.native.addTab({tabId: 'already-bound-task', creation: provenance(state), bindingSessionId: 'explicit-other-chat', activate: true});
  const selected = await h.native.browser.state(surface.id);
  assert.equal(selected.sessionId, 'explicit-other-chat'); assert.equal(child.tab.record.bindingSessionId, 'explicit-other-chat'); assert.equal(selected.enabled, false); assert.equal(h.created, 1);
});

test('task-tab missing source lookup is retried without replacing it with a new conversation', async t => {
  const h = setup(t), {surface, state} = await source(h); h.sessions.delete(state.sessionId!);
  const child = h.native.addTab({tabId: 'missing-source-task', creation: provenance(state), activate: true});
  await assert.rejects(h.native.browser.state(surface.id), /controlled missing official session/);
  assert.equal(child.tab.record.bindingSessionId, null); assert.equal(h.created, 1);
  h.sessions.add(state.sessionId!);
  const recovered = await h.native.browser.state(surface.id);
  assert.equal(recovered.sessionId, state.sessionId); assert.equal(child.tab.record.bindingSessionId, state.sessionId); assert.equal(recovered.enabled, false); assert.equal(h.created, 1);
});

test('task-tab guarded binding retry adopts a Native assignment committed during old-CID verification', async t => {
  const entered = Promise.withResolvers<void>(), released = Promise.withResolvers<void>(); let hold = false, captured = '';
  const h = setup(t, async id => {if (hold && id === captured) {hold = false; entered.resolve(); await released.promise;}});
  h.releases.push(() => released.resolve());
  const {surface, state} = await source(h); captured = state.sessionId!; hold = true; h.sessions.add('late-native-choice');
  const child = h.native.addTab({tabId: 'late-bound-task', creation: provenance(state), bindingSessionId: captured, activate: true});
  const selecting = h.native.browser.state(surface.id); await entered.promise;
  child.tab.record = {...child.tab.record, bindingSessionId: 'late-native-choice'}; h.native.emitChanged(); released.resolve();
  const selected = await selecting;
  assert.equal(selected.sessionId, 'late-native-choice'); assert.equal(child.tab.record.bindingSessionId, 'late-native-choice'); assert.equal(h.created, 1); assert.equal(selected.enabled, false);
});

test('task-tab Native restore binding continues the original chat without restoring task permission or page sharing', async t => {
  const h = setup(t); h.sessions.add('restored-task-chat');
  h.native.addTab({tabId: 'restored-child', creation: {kind: 'history', userInitiated: true}, bindingSessionId: 'restored-task-chat', activate: true});
  const surface = await h.native.open(), selected = await h.native.browser.state(surface.id);
  assert.equal(selected.sessionId, 'restored-task-chat'); assert.equal(h.created, 0); assert.equal(selected.enabled, false); assert.deepEqual(selected.sharedTabs, []);
  assert.equal(h.native.requests.some(row => row.method === 'context/action-begin'), false);
});

test('task-tab inheritance never follows an equal URL or ancestry fields on script, unknown or independent tabs', async t => {
  const h = setup(t), {surface, state} = await source(h);
  for (const kind of ['script', 'unknown', 'independent'] as const) {
    h.native.addTab({tabId: 'unrelated-' + kind, url: state.document!.url, creation: {kind, userInitiated: kind === 'independent', sourceTabId: state.activeTabId!, sourceSessionId: state.sessionId!}, activate: true});
    const selected = await h.native.browser.state(surface.id);
    assert.notEqual(selected.sessionId, state.sessionId); assert.equal(selected.enabled, kind === 'independent');
  }
  assert.equal(h.created, 4);
});

for (const patch of [{sourceSessionId: undefined}, {sourceTabId: undefined}, {userInitiated: true}] as const) test('task-tab rejects malformed Native assistant provenance: ' + Object.keys(patch)[0], async t => {
  const h = setup(t), {surface, state} = await source(h);
  h.native.addTab({tabId: 'malformed-task', creation: {...provenance(state), ...patch}, activate: true});
  await assert.rejects(h.native.browser.state(surface.id), /protocol-error/); assert.equal(h.created, 1);
});
