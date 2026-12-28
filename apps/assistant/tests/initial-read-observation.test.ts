import assert from 'node:assert/strict';
import {test} from 'node:test';
import type {SessionId} from '@deepseek-ai/dsh-session/types';
import type {SessionRequestId} from '@deepseek-ai/dsh-api-session-controller/types';
import {createNativeFixture} from './support/native.ts';
import {snapshotContext} from '../src/host/browser-context.ts';
import {BrowserSessionService, type BrowserSessionBridge} from '../src/browser/session-service.ts';

// Actual framed NativeClient calls, synthetic Native facts; no browser/LLM.
test('canceled initial reads retain only a strictly verified observation target, never a captured body', async t => {
  let failures = 0, packetsAtLastFailure = 0, approvals = 0;
  const native = createNativeFixture({
    onReadFailure() {
      if (++failures === 1) native.failNextRead('stale-document');
      else packetsAtLastFailure = native.packets.length;
    },
    actionReply(method, payload) {
      if (method === 'context/action-begin') return {accepted: true};
      if (method === 'context/action-end') return {inputStopped: true};
      assert.equal(payload.query.operation, 'observe', 'recovery must never replay page input');
      return {sourceId: payload.document.tabId, documentId: payload.document.documentId, url: payload.document.url,
        status: 'observed', ref: '11111111-1111-4111-8111-111111111111', nodes: [], truncated: false,
        inputStopped: true, view: {active: true, rootScroller: null}};
    },
  });
  t.after(() => native.close());
  const sessionId = 'initial-read-observation' as SessionId, requestId = 'initial-read-request' as SessionRequestId;
  native.addTab({tabId: 'A', documentId: 'document-A', url: 'https://example.test/current', title: 'Current page',
    text: 'BODY_MUST_NOT_BE_INVENTED', bindingSessionId: sessionId, sharedSessionIds: [sessionId], activate: true});
  native.browser.configureSessions({async createSession() {return sessionId;}, async verifySession() {}});
  const surface = await native.open(), state = await native.browser.state(surface.id);
  const request = {sessionId, requestId, signal: AbortSignal.timeout(5_000)};
  await native.browser.bindPrompt(surface.id, sessionId, requestId, state.selectionKey!, false, {id: 'origin', signal: request.signal});
  native.failNextRead('stale-document');
  const context = await native.browser.prepare(request);
  assert.equal(context.status, 'unavailable');
  assert.deepEqual(context.sources, [], 'a partial/failed capture is not body evidence');
  assert.equal(context.preparationError, 'read-interrupted');
  assert.deepEqual((context as unknown as Record<string, unknown>).observationSources,
    [{id: 'A', documentId: 'document-A', url: 'https://example.test/current', title: 'Current page'}]);
  assert.doesNotMatch(JSON.stringify(context), /BODY_MUST_NOT_BE_INVENTED|capturedAt|bodyRef/);
  const reads = native.requests.filter(row => row.method === 'context/read');
  assert.equal(reads.length, 2, 'no additional retry beyond the existing one');
  assert.equal(reads[1]!.payload.revision, reads[0]!.payload.revision);
  const afterFailure = native.packets.slice(packetsAtLastFailure).filter(row => row.kind === 'request');
  assert.deepEqual(afterFailure.map(row => row.method), ['context/pins'], 'verification must not refresh, renew, or read');
  assert.equal(afterFailure[0]!.payload.expectedRevision, reads[0]!.payload.revision);
  assert.equal(native.requests.some(row => row.method.startsWith('context/action')), false);
  await native.browser.authorizeActions(request, async () => {approvals++;return {outcome: 'allowed-once', grantScope: 'task'};});
  assert.equal(approvals, 1, 'body failure does not bypass ordinary CU approval');
  const observed = await native.browser.action({...request, sourceId: 'A', documentId: 'document-A', query: {operation: 'observe'}});
  assert.equal(observed.status, 'observed');
  assert.equal(native.requests.filter(row => row.method === 'context/action').length, 1);
});

for (const boundary of ['grant-epoch', 'same-url-new-document', 'retired', 'cancelled', 'prior-capture'] as const) test(
  'interrupted initial-read recovery refuses ' + boundary + ' and a new request remains usable', async t => {
    let failures = 0;
    const origin = new AbortController();
    const sessionId = 'negative-initial-read' as SessionId, requestId = 'negative-request' as SessionRequestId;
    const native = createNativeFixture({
      actionReply: method => method === 'context/action-end' ? {inputStopped: true} : assert.fail('no CU input in a refusal test'),
      onReadFailure() {
        if (++failures === 1) native.failNextRead('stale-document');
        else if (boundary === 'grant-epoch') {
          const grants = native.contexts.values().next().value!.grants, old = grants.get(sessionId)!;
          grants.set(sessionId, {...old, revision: old.revision + 2}); // Native revoke/regrant, same visible documents.
        } else if (boundary === 'same-url-new-document') native.navigate('A', {documentId: 'replacement', text: 'FRESH_BODY'});
        else if (boundary === 'retired') void native.browser.endActions(sessionId, requestId);
        else if (boundary === 'cancelled') origin.abort(Error('EXACT_USER_STOP'));
      },
    });
    t.after(() => native.close());
    native.addTab({tabId: 'A', documentId: 'original', text: 'FRESH_BODY', bindingSessionId: sessionId,
      sharedSessionIds: [sessionId], activate: true});
    native.browser.configureSessions({async createSession() {return sessionId;}, async verifySession() {}});
    const surface = await native.open(), state = await native.browser.state(surface.id);
    const request = {sessionId, requestId, signal: origin.signal};
    await native.browser.bindPrompt(surface.id, sessionId, requestId, state.selectionKey!, false, {id: 'origin', signal: origin.signal});
    if (boundary === 'prior-capture') assert.equal((await native.browser.prepare(request)).status, 'ready');
    native.failNextRead('stale-document');
    if (boundary === 'cancelled') await assert.rejects(native.browser.prepare(request), error => error === origin.signal.reason);
    else {
      const context = await native.browser.prepare(request);
      assert.equal(context.preparationError, 'scope-changed');
      assert.deepEqual(context.sources, []);assert.equal(context.observationSources, undefined);
    }
    assert.equal(native.requests.some(row => row.method === 'context/action'), false);
    const freshState = await native.browser.state(surface.id), fresh = {sessionId, requestId: 'fresh-negative-request' as SessionRequestId,
      signal: AbortSignal.timeout(5_000)};
    await native.browser.bindPrompt(surface.id, sessionId, fresh.requestId, freshState.selectionKey!, false, {id: 'fresh-origin', signal: fresh.signal});
    const next = await native.browser.prepare(fresh);
    assert.equal(next.status, 'ready');assert.equal(next.sources[0]!.text, 'FRESH_BODY');
    assert.equal(next.sources[0]!.documentId, boundary === 'same-url-new-document' ? 'replacement' : 'original');
    assert.equal(next.observationSources, undefined, 'the old missing-body fact cannot contaminate a new request');
  });

test('interrupted multi-page capture publishes no partial body and verifies the complete pins including unsupported tabs', async t => {
  let failures = 0;
  const native = createNativeFixture({onReadFailure() {if (++failures === 1) native.failNextRead('stale-document');},
    actionReply: () => assert.fail('preparation cannot open CU')});
  t.after(() => native.close());
  const sessionId = 'atomic-observation' as SessionId, requestId = 'atomic-request' as SessionRequestId;
  for (const [tabId, documentId] of [['A', 'doc-A'], ['B', 'doc-B'], ['unsupported', null]] as const)
    native.addTab({tabId, documentId, text: 'PARTIAL_BODY_MUST_NOT_ESCAPE', bindingSessionId: sessionId, sharedSessionIds: [sessionId], activate: tabId === 'A'});
  native.browser.configureSessions({async createSession() {return sessionId;}, async verifySession() {}});
  const surface = await native.open(), state = await native.browser.state(surface.id);
  const request = {sessionId, requestId, signal: AbortSignal.timeout(5_000)};
  await native.browser.bindPrompt(surface.id, sessionId, requestId, state.selectionKey!);
  const gate = native.pauseNextRead('B'), pending = native.browser.prepare(request);
  t.after(() => gate.resume());
  await gate.entered; native.failNextRead('stale-document');gate.resume();
  const context = await pending;
  assert.equal(context.preparationError, 'read-interrupted');assert.deepEqual(context.sources, []);
  assert.deepEqual(context.observationSources?.map(row => row.id), ['A', 'B']);
  assert.doesNotMatch(JSON.stringify(context), /PARTIAL_BODY|capturedAt|bodyRef/);
  const verify = native.requests.at(-1)!;assert.equal(verify.method, 'context/pins');
  assert.deepEqual(verify.payload.tabIds, ['A', 'B', 'unsupported']);
  assert.deepEqual(verify.payload.documents.map((row: {tabId: string}) => row.tabId), ['A', 'B']);
  assert.equal(native.requests.filter(row => row.method === 'context/read').length, 3);
});

test('closing the source surface during strict verification refuses its late reply and a fresh surface can continue', async t => {
  let failures = 0;
  const verification = Promise.withResolvers<ReturnType<ReturnType<typeof createNativeFixture>['pauseNextShare']>>();
  const native = createNativeFixture({actionReply: () => assert.fail('no CU in a closing surface'),
    onReadFailure() {
      if (++failures === 1) native.failNextRead('stale-document');
      else {const gate = native.pauseNextShare();verification.resolve(gate);}
    }});
  t.after(() => native.close());
  const sessionId = 'closing-observation' as SessionId;
  native.addTab({tabId: 'A', text: 'CURRENT_FRESH_BODY', bindingSessionId: sessionId, sharedSessionIds: [sessionId], activate: true});
  native.browser.configureSessions({async createSession() {return sessionId;}, async verifySession() {}});
  const surface = await native.open(), state = await native.browser.state(surface.id);
  const request = {sessionId, requestId: 'closing-read' as SessionRequestId, signal: AbortSignal.timeout(5_000)};
  await native.browser.bindPrompt(surface.id, sessionId, request.requestId, state.selectionKey!);
  native.failNextRead('stale-document');
  const rejected = assert.rejects(native.browser.prepare(request), {code: 'service-lost'});
  const gate = await verification.promise;t.after(() => gate.resume());await gate.entered;
  native.closeSurface(surface.id);await rejected;gate.resume();
  const fresh = await native.open(), nextState = await native.browser.state(fresh.id);
  const nextRequest = {...request, requestId: 'fresh-surface-read' as SessionRequestId};
  await native.browser.bindPrompt(fresh.id, sessionId, nextRequest.requestId, nextState.selectionKey!);
  const context = await native.browser.prepare(nextRequest);
  assert.equal(context.status, 'ready');assert.equal(context.sources[0]!.text, 'CURRENT_FRESH_BODY');assert.equal(context.observationSources, undefined);
  assert.equal(native.requests.some(row => row.method === 'context/action'), false);
});

test('unread observation identity validation never accepts body data, duplicate IDs, or a different status', () => {
  const reference = {id: 'A', documentId: 'D', url: 'https://example.test/page', title: 'Page'};
  const good = {status: 'unavailable', sources: [], preparationError: 'read-interrupted', observationSources: [reference]};
  assert.deepEqual(snapshotContext(good), good, 'history projection must retain the declaration without granting tools');
  for (const invalid of [
    {...good, preparationError: 'scope-changed'}, {...good, observationSources: []}, {...good, observationSources: [reference, reference]},
    {...good, observationSources: [{...reference, text: ''}]}, {...good, observationSources: [{...reference, url: 'https://user:pass@example.test/'}]},
    {...good, linkedSources: []}, {...good, observationSources: undefined},
  ]) assert.throws(() => snapshotContext(invalid), JSON.stringify(invalid));
});

test('strict read-grant verification rejects scope changes during the Native await and while queued', async () => {
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();let calls = 0;
  const bridge: BrowserSessionBridge = {
    async pins(_sid, _ids, _documents, _signal, options) {
      calls++;assert.deepEqual(options, {expectedRevision: 7});entered.resolve();await release.promise;return {revision:7,intentApplied:true};
    },
    async catalog() {assert.fail('verification must not refresh');}, async bind() {assert.fail('verification must not bind');},
    async rebind() {assert.fail('verification must not rebind');}, async openSession() {assert.fail('verification must not create');},
    async openLink() {assert.fail('verification must not navigate');},
  };
  const lifetime = new AbortController(), service = new BrowserSessionService({profileId: 'P', windowId: 'W'}, lifetime.signal, bridge);
  const document = {profileId: 'P', windowId: 'W', tabId: 'A', documentId: 'D', url: 'https://example.test/page', title: 'Page'};
  service.registry.attachTab(document, 'S', true);
  const original = {sourceRevision: service.registry.sourceRevision('S'), sharingVersion: service.sharingVersion,
    tabIds: ['A'], documents: [document], revision: 7};
  const first = assert.rejects(service.verifyReadGrant('S', original, lifetime.signal), {code: 'stale-document'});
  await entered.promise;
  const second = assert.rejects(service.verifyReadGrant('S', original, lifetime.signal), {code: 'stale-document'});
  service.registry.unshareTab('S', 'A');release.resolve();
  await Promise.all([first, second]);assert.equal(calls, 1, 'the queued stale scope must fail before Native verification');
});
