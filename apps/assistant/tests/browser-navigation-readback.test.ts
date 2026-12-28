import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test, type TestContext} from 'node:test';
import type {SessionId} from '@deepseek-ai/dsh-session/types';
import type {SessionRequestId} from '@deepseek-ai/dsh-api-session-controller/types';
import {createNativeFixture} from './support/native.ts';

// Actual NativeClient and framed channel, with controlled browser-owned facts.
// No Chromium, Host, real model, viewport measurement or automatic CU approval.
const start = 'https://example.test/guide';
const destination = start + '?view=public#clean-up';
const body = 'CURRENT-SAME-DOCUMENT-CLEAN-UP-BODY';
type Options = {url?: string; newDocument?: boolean; unknown?: boolean; wrongStamp?: boolean; hold?: boolean};
async function setup(t: TestContext, options: Options = {}) {
  const sid = 'readback-session' as SessionId, rid = 'readback-request' as SessionRequestId;
  const turn = new AbortController(), origin = new AbortController(), token = randomUUID();
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const url = options.url ?? destination;
  const native = createNativeFixture({navigationVersion: 2, linkedReadSupported: true,
    async navigationReply(method, payload) {
      if (method === 'context/navigation-bind') return {token, sourceId: payload.sourceId, sourceStamp: payload.sourceStamp};
      if (method === 'context/navigation-end') return {ended: true};
      assert.equal(method, 'context/navigation'); assert.equal(payload.token, token);
      assert.equal(payload.sessionId, sid); assert.equal(payload.requestId, rid);
      if (payload.operation === 'activate') {
        assert.equal(payload.targetId, 'B');
        return {operation: 'activate', dispatch: 'dispatched', targetId: 'B', targetStamp: source.context.tabs.get('B')!.linkedStamp,
          navigation: {status: 'not-requested'}, presentation: {status: 'shown'}};
      }
      assert.equal(payload.sourceId, 'A');
      if (payload.target === 'new') {
        const child = native.addTab({tabId: 'new-child', url, documentId: 'child-document', bindingSessionId: sid,
          creation: {kind: 'assistant-task', userInitiated: false, sourceTabId: 'A', sourceSessionId: sid,
            sourceRequestId: rid, sourceKind: 'browser-navigation'}});
        return {operation: 'navigate', dispatch: 'dispatched', targetId: child.tabId, targetStamp: child.tab.linkedStamp,
          createdTabId: child.tabId, navigation: {status: 'committed', url}, presentation: {status: 'shown'}};
      }
      assert.equal(payload.target, 'current');
      native.navigate('A', {url, documentId: options.newDocument ? 'replacement-document' : 'document-A', text: body});
      // Model realistic Native invalidation: the old read grant loses this exact document.
      for (const grant of source.context.grants.values()) grant.documents = grant.documents.filter(document => document.tabId !== 'A');
      const targetStamp = options.wrongStamp ? randomUUID() : source.tab.linkedStamp;
      entered.resolve(); if (options.hold) await release.promise;
      return {operation: 'navigate', dispatch: 'dispatched', targetId: 'A', targetStamp,
        navigation: options.unknown ? {status: 'unknown'} : {status: 'committed', url}, presentation: {status: 'shown'}};
    },
    actionReply() {assert.fail('read-only navigation must not open, observe or grant CU');},
  });
  t.after(async () => {release.resolve(); await native.close();});
  const source = native.addTab({tabId: 'A', url: start, documentId: 'document-A', text: 'ORIGINAL-BODY', bindingSessionId: sid, sharedSessionIds: [sid]});
  native.addTab({tabId: 'B', url: 'https://example.test/other', documentId: 'document-B', text: 'UNCHANGED-SIBLING', bindingSessionId: sid, sharedSessionIds: [sid]});
  native.browser.configureSessions({async createSession() {assert.fail('the existing SID must not change');}, async verifySession() {}});
  const surface = await native.open('readback-view'), state = await native.browser.state(surface.id);
  assert.equal(state.sessionId, sid); assert.ok(state.selectionKey);
  const request = {sessionId: sid, requestId: rid, signal: turn.signal};
  await native.browser.bindPrompt(surface.id, sid, rid, state.selectionKey, false, {id: 'readback-origin', signal: origin.signal});
  const initial = await native.browser.prepare(request); assert.equal(initial.sources[0]?.text, 'ORIGINAL-BODY');
  assert.equal(native.browser.actionsAvailable(request), true, 'fixture supports CU but none has been approved or opened');
  const navigate = () => native.browser.navigateBrowser({...request, url, target: 'current'});
  const calls = (method: string) => native.requests.filter(row => row.method === method);
  const noCU = () => assert.equal(native.requests.some(row => row.method.startsWith('context/action')), false);
  return {native, source, surface, request, sid, rid, origin, turn, navigate, calls, noCU,
    entered: entered.promise, release: () => release.resolve()};
}

for (const newDocument of [false, true]) test(`a committed current navigation on the ${newDocument ? 'same-origin new document' : 'same shared physical document'} renews shared scope without opening or granting CU`, {timeout: 10000}, async t => {
  const h = await setup(t, {newDocument}), receipt = await h.navigate();
  assert.equal(receipt.navigation.status, 'committed'); assert.equal(receipt.presentation.status, 'shown');
  assert.equal(JSON.stringify(receipt).includes('targetStamp'), false);
  assert.equal(JSON.stringify(receipt).includes('view=public'), false, 'private URL metadata stays out of the public receipt');
  const fresh = await h.native.browser.prepare(h.request);
  assert.equal(fresh.status, 'ready');
  assert.equal(fresh.sources.find(source => source.id === 'A')?.text, body);
  assert.equal(fresh.sources.find(source => source.id === 'A')?.url, destination);
  assert.equal(fresh.sources.find(source => source.id === 'A')?.documentId, newDocument ? 'replacement-document' : 'document-A');
  assert.equal(fresh.sources.find(source => source.id === 'B')?.text, 'UNCHANGED-SIBLING');
  assert.equal(h.native.browser.readAvailable(h.request), true);
  assert.equal(h.native.browser.actionsAvailable(h.request), true, 'a never-started entry may request its first separate approval on the fresh document');
  assert.equal(h.native.browser.actionNavigationPending(h.sid, h.rid), false);
  if (newDocument) {
    const reads = h.calls('context/read').length;
    await assert.rejects(h.native.browser.read({...h.request, sourceId: 'A', documentId: 'document-A', query: {kind: 'find', text: 'clean-up', offset: 0}}));
    assert.equal(h.calls('context/read').length, reads, 'the old document cannot borrow the new read grant');
  }
  h.noCU(); assert.equal(h.calls('context/navigation').length, 1);
});

test('cross-origin changes, unknown results and wrong actual stamps do not renew reads', {timeout: 20000}, async t => {
  for (const [name, options] of [
    ['cross-origin', {url: 'https://other.test/guide#clean-up'}],
    ['unknown', {unknown: true}], ['wrong target stamp', {wrongStamp: true}],
  ] as const) await t.test(name, async sub => {
    const h = await setup(sub, options); await h.navigate();
    const fresh = await h.native.browser.prepare(h.request);
    assert.equal(fresh.status, 'unavailable'); assert.equal(fresh.sources.length, 0);
    assert.equal(h.native.browser.readAvailable(h.request), false); h.noCU();
  });
});

test('a later new-tab navigation, activation or end cannot reuse an earlier current-tab readback', {timeout: 15000}, async t => {
  for (const operation of ['new', 'activate', 'end'] as const) await t.test(operation, async sub => {
    const h = await setup(sub); await h.navigate();
    assert.equal(h.native.browser.readAvailable(h.request), true);
    if (operation === 'new') await h.native.browser.navigateBrowser({...h.request, url: destination, target: 'new'});
    else if (operation === 'activate') await h.native.browser.activateBrowserTab({...h.request, sourceId: 'B'});
    else await h.native.browser.endBrowserNavigation(h.sid, h.rid);
    assert.equal(h.native.browser.readAvailable(h.request), false);
    assert.equal(h.native.browser.actionsAvailable(h.request), false); h.noCU();
  });
});

test('manual selection ABA, sharing ABA or a sibling document change during the reply cannot renew reads', {timeout: 20000}, async t => {
  for (const boundary of ['selection', 'sharing', 'sibling', 'foreign navigation'] as const) await t.test(boundary, async sub => {
    const h = await setup(sub, {hold: true, newDocument: true}), pending = h.navigate(); await h.entered;
    if (boundary === 'selection') {h.native.activate('B'); h.native.activate('A');}
    else if (boundary === 'sharing') {
      const before = await h.native.browser.state(h.surface.id); assert.ok(before.selectionKey);
      await h.native.browser.share(h.surface.id, h.sid, 'B', false, before.selectionKey);
      const changed = await h.native.browser.state(h.surface.id); assert.ok(changed.selectionKey);
      await h.native.browser.share(h.surface.id, h.sid, 'B', true, changed.selectionKey);
    } else if (boundary === 'sibling') h.native.navigate('B', {documentId: 'different-sibling-document'});
    else h.native.navigate('A', {url: destination, documentId: 'foreign-document-at-same-url'});
    h.release(); const receipt = await pending; assert.equal(receipt.navigation.status, 'committed');
    const fresh = await h.native.browser.prepare(h.request);
    assert.equal(fresh.status, 'unavailable'); assert.equal(fresh.sources.length, 0); h.noCU();
  });
});

test('Stop during read-grant renewal cannot install a late scope or restart CU', {timeout: 10000}, async t => {
  const h = await setup(t), pin = h.native.pauseNextShare(), pending = h.navigate();
  let completed = false; void pending.then(() => {completed = true;}, () => {completed = true;});
  assert.equal(await Promise.race([pin.entered.then(() => true), pending.then(() => false, () => false)]), true,
    'the successful navigation must reach the existing read-grant renewal');
  assert.equal(completed, false); const reason = new Error('controlled caller Stop'); h.turn.abort(reason);
  const rejected = assert.rejects(pending, reason); pin.resume(); await rejected;
  const fresh = await h.native.browser.prepare({...h.request, signal: new AbortController().signal});
  assert.equal(fresh.status, 'unavailable'); assert.equal(fresh.sources.length, 0); h.noCU();
});
