import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test, type TestContext} from 'node:test';
import type {SessionId} from '@deepseek-ai/dsh-session/types';
import type {SessionRequestId} from '@deepseek-ai/dsh-api-session-controller/types';
import {createNativeFixture} from './support/native.ts';

const ref = '12345678-1234-1234-1234-123456789abc';
const destination = 'https://second.example/paper';

async function armedCu(t: TestContext) {
  const sid = 'preflight-session' as SessionId, rid = 'preflight-request' as SessionRequestId, token = randomUUID();
  const stopEntered = Promise.withResolvers<void>(), stopRelease = Promise.withResolvers<void>();
  let field = '', holdStop = false;
  const native = createNativeFixture({navigationVersion: 1, preauthorizedActions: true,
    navigationReply(method, payload) {
      if (method === 'context/navigation-bind') return {token, sourceId: payload.sourceId, sourceStamp: payload.sourceStamp};
      if (method === 'context/navigation-end') return {ended: true};
      assert.equal(method, 'context/navigation'); assert.equal(payload.operation, 'navigate'); assert.equal(payload.sourceId, 'A');
      assert.equal(payload.url, destination);
      return {operation: 'navigate', dispatch: 'dispatched', targetId: 'A', targetStamp: randomUUID(),
        navigation: {status: 'committed', url: destination}, presentation: {status: 'shown'}};
    },
    async actionReply(method, payload) {
      if (method === 'context/action-begin') return {accepted: true};
      if (method === 'context/action-end') {if (holdStop) {stopEntered.resolve(); await stopRelease.promise;} return {inputStopped: true};}
      assert.equal(method, 'context/action'); assert.equal(payload.requestId, rid); assert.equal(payload.document.tabId, 'A');
      const identity = {sourceId: 'A', documentId: payload.document.documentId, url: payload.document.url, truncated: false, inputStopped: true};
      if (payload.query.operation === 'observe') return {...identity, status: 'observed', ref,
        nodes: [{node_id: 7, form_control_type: 23, field_value: field}], view: {active: true, rootScroller: null}};
      assert.equal(payload.query.operation, 'fill'); assert.equal(payload.query.ref, ref); assert.equal(payload.query.nodeId, 7);
      field = payload.query.text;
      return {...identity, status: 'applied', ref: null, nodes: [], view: null};
    },
  });
  t.after(async () => {stopRelease.resolve(); await native.close();});
  native.addTab({tabId: 'A', bindingSessionId: sid, sharedSessionIds: [sid]});
  native.addTab({tabId: 'child', bindingSessionId: sid, creation: {kind: 'assistant-task', userInitiated: false,
    sourceTabId: 'A', sourceSessionId: sid, sourceRequestId: rid}});
  native.browser.configureSessions({async createSession() {assert.fail('The source is already bound');}, async verifySession(id) {assert.equal(id, sid);}});
  const surface = await native.open('preflight-view'), state = await native.browser.state(surface.id); assert.ok(state.selectionKey && state.document);
  const request = {sessionId: sid, requestId: rid, signal: new AbortController().signal};
  await native.browser.bindPrompt(surface.id, sid, rid, state.selectionKey, false, {id: 'preflight-origin', signal: request.signal});
  const context = await native.browser.prepare(request); assert.deepEqual(context.sources.map(row => row.id), ['A']);
  await native.browser.authorizeActions(request, async () => assert.fail('A real fixture session grant is present'));
  const action = {...request, sourceId: 'A', documentId: state.document.documentId};
  const observed = await native.browser.action({...action, query: {operation: 'observe'}}); assert.equal(observed.ref, ref);
  const fill = async (text: string) => {const result = await native.browser.action({...action, query: {operation: 'fill', ref, nodeId: 7, text}});
    assert.equal(result.status, 'applied'); assert.equal(field, text);};
  await fill('before invalid request'); assert.equal(native.browser.actionExecutionEnded(sid, rid), false);
  assert.equal((await native.browser.action({...action, query: {operation: 'observe'}})).ref, ref, 'the invalid request starts with a fresh observation after the first fill');
  return {native, request, fill, stopEntered: stopEntered.promise, releaseStop: () => stopRelease.resolve(), holdStop: () => {holdStop = true;},
    stops: () => native.requests.filter(row => row.method === 'context/action-end'),
    navigationCalls: () => native.requests.filter(row => row.method === 'context/navigation')};
}

for (const [name, input, code] of [
  ['another source', {sourceId: 'another-tab', url: destination}, 'scope-mismatch'],
  ['malformed URL', {url: 'not a URL'}, 'protocol-error'],
  ['file URL', {url: 'file:///private.pdf'}, 'protocol-error'],
  ['URL credentials', {url: 'https://name:secret@second.example/paper'}, 'protocol-error'],
] as const) test('zero-dispatch navigation validation preserves the exact live CU: ' + name, {timeout: 10_000}, async t => {
  const h = await armedCu(t);
  await assert.rejects(h.native.browser.navigateBrowser({...h.request, ...input}), {code});
  assert.equal(h.navigationCalls().length, 0); assert.equal(h.stops().length, 0, 'invalid parameters must not stop already authorized input');
  assert.equal(h.native.browser.actionExecutionEnded(h.request.sessionId, h.request.requestId), false);
  await h.fill('corrected and continued');
});

test('a closed activation target is rejected before stopping the original observed CU', {timeout: 10_000}, async t => {
  const h = await armedCu(t); assert.equal(h.native.browser.browserNavigationActivationAvailable(h.request.sessionId, h.request.requestId, 'child'), true);
  h.native.closeTab('child');
  await assert.rejects(h.native.browser.activateBrowserTab({...h.request, sourceId: 'child'}), {code: 'scope-mismatch'});
  assert.equal(h.navigationCalls().length, 0); assert.equal(h.stops().length, 0, 'a known closed target is not an input retirement');
  assert.equal(h.native.browser.actionExecutionEnded(h.request.sessionId, h.request.requestId), false);
  await h.fill('still the original draft');
});

test('a valid cross-site navigation still waits for the original CU stop ACK before dispatch', {timeout: 10_000}, async t => {
  const h = await armedCu(t); h.holdStop();
  const navigation = h.native.browser.navigateBrowser({...h.request, url: destination});
  assert.equal(await Promise.race([h.stopEntered.then(() => true), navigation.then(() => false)]), true);
  assert.equal(h.stops().length, 1); assert.equal(h.navigationCalls().length, 0);
  h.releaseStop(); const receipt = await navigation;
  assert.equal(h.navigationCalls().length, 1); assert.equal(receipt.dispatch, 'dispatched');
  assert.equal(receipt.navigation.status, 'committed'); assert.equal(receipt.presentation.status, 'shown');
  assert.equal(h.native.browser.actionExecutionEnded(h.request.sessionId, h.request.requestId), true);
});


test('an activation target replaced while the CU stop ACK is pending cannot inherit its earlier stamp', {timeout: 10_000}, async t => {
  const h = await armedCu(t); h.holdStop();
  const activation = h.native.browser.activateBrowserTab({...h.request, sourceId: 'child'});
  const rejected = assert.rejects(activation, {code: 'stale-document'});
  assert.equal(await Promise.race([h.stopEntered.then(() => true), activation.then(() => false, () => false)]), true);
  assert.equal(h.navigationCalls().length, 0);
  h.native.navigate('child', {documentId: 'replacement-child-document'}); h.releaseStop();
  await rejected;
  assert.equal(h.stops().length, 1); assert.equal(h.navigationCalls().length, 0, 'the new document cannot inherit the preflight target');
});
