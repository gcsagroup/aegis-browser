import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test, type TestContext} from 'node:test';
import type {SessionId} from '@deepseek-ai/dsh-session/types';
import type {SessionRequestId} from '@deepseek-ai/dsh-api-session-controller/types';
import {createNativeFixture} from './support/native.ts';
import {BrowserSessionService} from '../src/browser/session-service.ts';

const destination = 'https://example.test/opened';

async function setup(t: TestContext, options: {legacy?: boolean; unknown?: boolean; pdf?: boolean} = {}) {
  const sid = 'current-navigation-sharing' as SessionId, rid = 'open-current' as SessionRequestId;
  const origin = new AbortController();
  const native = createNativeFixture({navigationVersion: 3, ...options.legacy ? {} : {navigationSharingVersion: 1}, navigationReply(method, payload) {
    if (method === 'context/navigation-bind') return {token: randomUUID(), sourceId: payload.sourceId, sourceStamp: payload.sourceStamp};
    if (method === 'context/navigation-end') return {ended: true};
    assert.equal(payload.operation, 'navigate'); assert.equal(payload.target, 'current');
    native.navigate('source', {url: String(payload.url), documentId: options.pdf ? null : randomUUID(), text: 'ACTUAL-OPENED-BODY'});
    return {operation: 'navigate', dispatch: 'dispatched', targetId: 'source', targetStamp: source.tab.linkedStamp,
      navigation: {status: options.unknown ? 'unknown' : 'committed', url: payload.url}, presentation: {status: 'shown'}};
  }});
  t.after(() => native.close());
  const source = native.addTab({tabId: 'source', url: 'chrome://newtab/', documentId: null,
    bindingSessionId: sid, sharedSessionIds: []});
  native.browser.configureSessions({async createSession() {assert.fail('reuse the existing chat');}, async verifySession() {}});
  const surface = await native.open('current-navigation-view'), state = await native.browser.state(surface.id);
  assert.equal(state.sessionId, sid); assert.ok(state.selectionKey);
  const request = {sessionId: sid, requestId: rid, signal: AbortSignal.timeout(5_000)};
  await native.browser.bindPrompt(surface.id, sid, rid, state.selectionKey, false, {id: 'current-navigation-origin', signal: origin.signal});
  assert.equal((await native.browser.prepare(request)).status, 'not-shared');
  return {native, source, surface, sid, rid, origin, request};
}

test('an assistant current-tab commit joins the same chat sharing set at task end and is readable next turn', async t => {
  const h = await setup(t);
  const receipt = await h.native.browser.navigateBrowser({...h.request, url: destination, target: 'current'});
  assert.equal(receipt.navigation.status, 'committed'); assert.equal(receipt.targetId, 'source');
  assert.equal((await h.native.browser.state(h.surface.id)).sharedTabs.length, 0, 'do not expand the active CU grant');
  await h.native.browser.finishTaskSharing(h.sid, h.rid);
  const after = await h.native.browser.state(h.surface.id);
  assert.equal(after.sessionId, h.sid); assert.equal(after.sharedTabs.some(tab => tab.tabId === 'source'), true);
  const next = {...h.request, requestId: 'read-opened' as SessionRequestId};
  await h.native.browser.bindPrompt(h.surface.id, h.sid, next.requestId, after.selectionKey!, false,
    {id: 'next-current-navigation-origin', signal: h.origin.signal});
  const prepared = await h.native.browser.prepare(next);
  assert.equal(prepared.status, 'ready'); assert.equal(prepared.sources.find(x => x.id === 'source')?.text, 'ACTUAL-OPENED-BODY');
  assert.equal(h.native.requests.filter(row => row.method === 'context/navigation').length, 1);
  assert.equal(h.native.requests.some(row => row.method === 'context/action-begin'), false, 'reading is not CU permission');
});

for (const change of ['explicit-unshare', 'same-url-reload', 'same-document-same-url', 'different-page', 'closed', 'other-chat', 'disposed-view', 'claimed-new-input'] as const)
  test('a current-tab sharing candidate cannot override a later user choice: ' + change, async t => {
    const h = await setup(t);
    await h.native.browser.navigateBrowser({...h.request, url: destination});
    if (change === 'explicit-unshare') {
      const state = await h.native.browser.state(h.surface.id);
      await h.native.browser.share(h.surface.id, h.sid, 'source', false, state.selectionKey!);
    }
    if (change === 'same-url-reload') h.native.navigate('source', {url: destination});
    if (change === 'same-document-same-url') h.native.navigate('source', {url: destination, documentId: h.source.tab.record.documentId});
    if (change === 'different-page') h.native.navigate('source', {url: 'https://example.test/user-page'});
    if (change === 'closed') h.native.closeTab('source');
    if (change === 'other-chat') {h.source.tab.record = {...h.source.tab.record, bindingSessionId: 'newer-chat'}; h.native.emitChanged();}
    if (change === 'disposed-view') h.origin.abort();
    if (change === 'claimed-new-input') h.native.browser.retireLinkedRead(h.sid, h.rid);
    await h.native.browser.finishTaskSharing(h.sid, h.rid);
    assert.equal((await h.native.browser.state(h.surface.id)).sharedTabs.some(tab => tab.tabId === 'source'), false);
    assert.equal(h.native.requests.filter(row => row.method === 'context/navigation').length, 1, 'never replay navigation');
  });

test('Native checks a same-document same-URL navigation epoch at the pins commit boundary', async t => {
  const h = await setup(t); await h.native.browser.navigateBrowser({...h.request, url: destination});
  const gate = h.native.pauseNextShare(); t.after(() => gate.resume());
  const finish = h.native.browser.finishTaskSharing(h.sid, h.rid); await gate.entered;
  h.native.navigate('source', {url: destination, documentId: h.source.tab.record.documentId});
  gate.resume();
  const result = await finish;
  assert.deepEqual(result, {kind: 'failed', added: 0, remaining: 1, reason: 'unconfirmed'});
  assert.equal((await h.native.browser.state(h.surface.id)).sharedTabs.length, 0);
  assert.equal(h.source.tab.record.sharedSessionIds.includes(h.sid), false, 'Native must reject before committing the grant');
  await h.native.browser.finishTaskSharing(h.sid, h.rid);
  assert.equal(h.native.requests.filter(row => row.method === 'context/pins' && row.payload.expectedNavigation).length, 1);
});

for (const mode of ['normal', 'caller-stop', 'pdf'] as const) test('confirmed current navigation shares once without granting CU: ' + mode, async t => {
  const h = await setup(t, {pdf: mode === 'pdf'}), stop = new AbortController();
  await h.native.browser.navigateBrowser({...h.request, signal: stop.signal, url: mode === 'pdf' ? destination + '.pdf' : destination});
  if (mode === 'caller-stop') stop.abort(new Error('user stopped after actual commit'));
  const results = await Promise.all([h.native.browser.finishTaskSharing(h.sid, h.rid), h.native.browser.finishTaskSharing(h.sid, h.rid)]);
  assert.deepEqual(results[0], {kind: 'shared', added: 1, remaining: 0});
  const state = await h.native.browser.state(h.surface.id);
  assert.equal(state.sharedTabs.some(tab => tab.tabId === 'source'), true);
  if (mode === 'pdf') assert.equal(state.sharedTabs[0]?.document, null, 'sharing cannot invent readable HTML for a PDF');
  assert.equal(h.native.requests.filter(row => row.method === 'context/pins' && row.payload.expectedNavigation).length, 1);
  assert.equal(h.native.requests.some(row => row.method === 'context/action-begin'), false);
});

for (const mode of ['legacy', 'unknown'] as const) test('missing atomic sharing support or unknown navigation cannot acquire a share: ' + mode, async t => {
  const h = await setup(t, {[mode]: true}); await h.native.browser.navigateBrowser({...h.request, url: destination});
  await h.native.browser.finishTaskSharing(h.sid, h.rid);
  assert.equal((await h.native.browser.state(h.surface.id)).sharedTabs.length, 0);
  assert.equal(h.native.requests.some(row => row.method === 'context/pins' && row.payload.expectedNavigation), false);
});

test('current-tab sharing respects the existing ten-tab limit', async t => {
  const h = await setup(t); await h.native.browser.navigateBrowser({...h.request, url: destination});
  for (let i = 0; i < 10; i++) h.native.addTab({tabId: 'already-shared-' + i, bindingSessionId: h.sid, sharedSessionIds: [h.sid]});
  const result = await h.native.browser.finishTaskSharing(h.sid, h.rid);
  assert.deepEqual(result, {kind: 'partial', added: 0, remaining: 1, reason: 'limit'});
  assert.equal((await h.native.browser.state(h.surface.id)).sharedTabs.length, 10);
});

test('a failed current share never replays the page operation or silently retries pins', async t => {
  const h = await setup(t); await h.native.browser.navigateBrowser({...h.request, url: destination});
  h.native.failNextPins();
  assert.deepEqual(await h.native.browser.finishTaskSharing(h.sid, h.rid), {kind: 'failed', added: 0, remaining: 1, reason: 'unconfirmed'});
  await h.native.browser.finishTaskSharing(h.sid, h.rid);
  assert.equal(h.native.requests.filter(row => row.method === 'context/pins' && row.payload.expectedNavigation).length, 1);
  assert.equal(h.native.requests.filter(row => row.method === 'context/navigation').length, 1);
});

test('a current-only candidate reports a catalog failure instead of silently skipping sharing', async t => {
  const h = await setup(t); await h.native.browser.navigateBrowser({...h.request, url: destination});
  const before = h.native.requests.filter(row => row.method === 'context/pins').length;
  t.mock.method(BrowserSessionService.prototype, 'refresh', async () => {throw new Error('controlled catalog unavailable at task finish');});
  assert.deepEqual(await h.native.browser.finishTaskSharing(h.sid, h.rid), {kind: 'failed', added: 0, remaining: 1, reason: 'unconfirmed'});
  await h.native.browser.finishTaskSharing(h.sid, h.rid);
  assert.equal(h.native.requests.filter(row => row.method === 'context/pins').length, before);
  assert.equal(h.native.requests.filter(row => row.method === 'context/navigation').length, 1);
});
