import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {basename, dirname, join, resolve} from 'node:path';
import {setImmediate as nextTurn} from 'node:timers/promises';
import {test, type TestContext} from 'node:test';
import {ToolCallId, type GenerateOptions, type StreamChunk} from '@deepseek-ai/dsh-llm';
import type {SessionId} from '@deepseek-ai/dsh-session/types';
import type {SessionRequestId} from '@deepseek-ai/dsh-api-session-controller/types';
import type {BrowserNavigationReceipt} from '../src/browser/navigation.ts';
import {projectExecutionRecords} from '../src/client/execution-records.ts';
import {startAssistantHost} from '../src/host/host.ts';
import {createTestClient} from './support/client.ts';
import {createNativeFixture} from './support/native.ts';
import {FixtureModel, inProcessCarrier, publishedClientModules, waitFor} from './support/runtime.ts';

const sourceId = 'navigation-origin', childId = 'navigation-child', destination = 'https://child.example/paper';
const childBody = 'CONTROLLED-CHILD-BODY-4821';
type Fixture = ReturnType<typeof createNativeFixture>;
type AddedTab = ReturnType<Fixture['addTab']>;
type SharingResult = Awaited<ReturnType<Fixture['browser']['finishTaskSharing']>>;
type Mode = 'timely' | 'typed-unknown' | 'caller-stop-late' | 'timeout-late' | 'no-child'
  | 'foreign-sid' | 'foreign-rid' | 'foreign-parent' | 'foreign-window' | 'manual-unshare' | 'origin-close'
  | 'legacy-cu' | 'blank-child' | 'permission-revoke' | 'linked-retired' | 'mixed-cu-nav'
  | 'known-unmarked-navigation' | 'known-foreign-rid' | 'known-foreign-parent';

/** Real Native framing and product NativeClient, with synthetic creation facts.
 * No Chromium, browser window or external model is started. */
async function setup(t: TestContext, mode: Mode, options: {endReply?: () => unknown; permission?: boolean} = {}) {
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>(), replied = Promise.withResolvers<void>();
  const origin = new AbortController(), caller = new AbortController();
  const delayed = !['timely', 'typed-unknown', 'manual-unshare', 'known-unmarked-navigation', 'known-foreign-rid', 'known-foreign-parent'].includes(mode);
  let created: AddedTab | undefined;
  const native = createNativeFixture({navigationVersion: 1,
    // Native-only transport test acceleration. Host cases below keep the normal
    // production deadline; no Host startup runs under this fixture-only 1s cap.
    ...mode === 'timeout-late' ? {timeoutMs: 1000} : {},
    ...options.permission || mode === 'permission-revoke' ? {preauthorizedActions: true, actionReply() {throw new Error('this test must not dispatch CU');}} : {},
    navigationReply(method, payload) {
      if (method === 'context/navigation-bind') return {token: randomUUID(), sourceId: payload.sourceId, sourceStamp: payload.sourceStamp};
      if (method === 'context/navigation-end') return options.endReply?.() ?? {ended: true};
      assert.equal(method, 'context/navigation'); assert.equal(payload.target, 'new'); assert.equal(payload.sourceId, sourceId);
      if (mode === 'mixed-cu-nav') native.addTab({tabId: 'unmarked-cu-child', url: destination + '/old-cu',
        bindingSessionId: payload.sessionId, creation: {kind: 'assistant-task', userInitiated: false,
          sourceTabId: sourceId, sourceSessionId: payload.sessionId, sourceRequestId: payload.requestId}});
      if (mode !== 'no-child') created = native.addTab({tabId: childId, url: mode === 'blank-child' ? 'about:blank' : destination, text: childBody,
        ...mode === 'blank-child' ? {documentId: null} : {},
        ...mode === 'foreign-window' ? {windowId: 'other-window'} : {},
        bindingSessionId: mode === 'foreign-sid' ? 'other-session' : payload.sessionId,
        creation: {kind: 'assistant-task', userInitiated: false, ...['legacy-cu', 'known-unmarked-navigation'].includes(mode) ? {} : {sourceKind: 'browser-navigation' as const},
          sourceTabId: ['foreign-parent', 'known-foreign-parent'].includes(mode) ? 'other-parent' : sourceId,
          sourceSessionId: mode === 'foreign-sid' ? 'other-session' : payload.sessionId,
          sourceRequestId: ['foreign-rid', 'known-foreign-rid'].includes(mode) ? 'other-request' : payload.requestId}});
      entered.resolve();
      const respond = () => {replied.resolve(); return {operation: 'navigate', dispatch: 'dispatched', targetId: childId,
        targetStamp: randomUUID(), createdTabId: childId,
        navigation: mode === 'typed-unknown' ? {status: 'unknown'} : {status: 'committed', url: destination},
        presentation: {status: mode === 'typed-unknown' ? 'unknown' : 'shown'}};};
      return delayed ? release.promise.then(respond) : respond();
    }});
  t.after(async () => {release.resolve(); await native.close();});
  native.addTab({tabId: sourceId, url: 'chrome://newtab/', documentId: null});
  native.browser.configureSessions({async createSession() {return 'navigation-sharing-session';}, async verifySession() {}});
  const surface = await native.open('navigation-sharing-view'), initial = await native.browser.state(surface.id);
  assert.ok(initial.sessionId && initial.selectionKey);
  const sid = initial.sessionId as SessionId, rid = 'navigation-sharing-request' as SessionRequestId;
  await native.browser.bindPrompt(surface.id, sid, rid, initial.selectionKey, false, {id: 'navigation-sharing-origin', signal: origin.signal});
  return {native, surface, sid, rid, origin, caller, entered, release, replied, delayed, created: () => created};
}

for (const mode of ['timely', 'typed-unknown', 'caller-stop-late', 'timeout-late', 'no-child', 'foreign-sid',
  'foreign-rid', 'foreign-parent', 'foreign-window', 'manual-unshare', 'origin-close', 'legacy-cu', 'blank-child',
  'permission-revoke', 'linked-retired', 'mixed-cu-nav', 'known-unmarked-navigation', 'known-foreign-rid', 'known-foreign-parent'] as const) {
  test('task-created independent navigation sharing: ' + mode, {timeout: 15_000}, async t => {
    const h = await setup(t, mode);
    let receipt: BrowserNavigationReceipt | undefined, commandError: unknown;
    const pending = h.native.browser.navigateBrowser({sessionId: h.sid, requestId: h.rid, url: destination, target: 'new', signal: h.caller.signal})
      .then(value => {receipt = value;}, (error: unknown) => {commandError = error;});
    await h.entered.promise;
    if (h.delayed && mode !== 'timeout-late') {
      if (mode === 'origin-close') h.origin.abort(new Error('controlled view closed'));
      else h.caller.abort(new Error('controlled caller stopped'));
    }
    await pending;
    if (h.delayed) assert.ok(commandError instanceof Error, 'the caller has retired the original reply');
    else assert.ok(receipt);
    if (mode === 'timeout-late') assert.equal(commandError instanceof Error && 'code' in commandError && commandError.code, 'timeout');
    if (mode === 'typed-unknown') {
      assert.equal(receipt!.navigation.status, 'unknown'); assert.equal(receipt!.presentation.status, 'unknown');
    }
    let before = await h.native.browser.state(h.surface.id);
    assert.equal(before.tabs.find(tab => tab.tabId === childId)?.shared ?? false, false);
    if (mode === 'manual-unshare') {
      await h.native.browser.share(h.surface.id, h.sid, childId, true, before.selectionKey!);
      before = await h.native.browser.state(h.surface.id);
      await h.native.browser.share(h.surface.id, h.sid, childId, false, before.selectionKey!);
    }
    if (mode === 'permission-revoke') await h.native.browser.actionPermission(h.surface.id, h.sid, 'revoke');
    if (mode === 'linked-retired') h.native.browser.retireLinkedRead(h.sid, h.rid);
    const pins = () => h.native.requests.filter(row => row.method === 'context/pins' && row.payload.tabIds.includes(childId)).length;
    const beforePins = pins(), first = await h.native.browser.finishTaskSharing(h.sid, h.rid);
    h.release.resolve(); await h.replied.promise; await nextTurn();
    const second = await h.native.browser.finishTaskSharing(h.sid, h.rid), after = await h.native.browser.state(h.surface.id);
    const expectedShared = ['timely', 'typed-unknown', 'caller-stop-late', 'timeout-late', 'blank-child', 'mixed-cu-nav', 'known-unmarked-navigation'].includes(mode);
    // A timely valid RPC proves its producer without a new optional marker.
    // Catalog fallback needs that marker; the two proof channels must stay distinct.
    // Conflicting foreign catalog controls are synthetic boundary checks, not a
    // claim that real Native can forge another owner's reply.
    assert.equal(after.tabs.find(tab => tab.tabId === childId)?.shared ?? false, expectedShared,
      'real created facts must survive a lost reply, while foreign/withdrawn facts must not be adopted');
    assert.equal(first.kind, expectedShared ? 'shared' : 'skipped'); assert.deepEqual(second, first, 'finish remains one-shot after the late reply');
    assert.equal(pins() - beforePins, expectedShared ? 1 : 0, 'repeated finish cannot repeat the automatic pins commit');
    assert.equal(h.native.requests.filter(row => row.method === 'context/navigation').length, 1, 'unknown effects must never be replayed');
    if (expectedShared) {
      assert.equal(after.sessionId, h.sid); assert.equal(h.created()!.tab.record.bindingSessionId, h.sid);
      assert.equal(h.created()!.tab.record.creation.sourceSessionId, h.sid);
      assert.equal(h.created()!.tab.record.creation.sourceRequestId, h.rid);
    }
    if (mode === 'blank-child') assert.equal(after.tabs.find(tab => tab.tabId === childId)?.document, null, 'sharing a proven blank tab creates no readable document');
    if (mode === 'mixed-cu-nav') assert.equal(after.tabs.find(tab => tab.tabId === 'unmarked-cu-child')?.shared, false, 'same SID/RID/parent does not turn an old CU fact into an independent navigation producer');
    if (mode === 'typed-unknown') assert.equal(receipt!.navigation.status, 'unknown', 'sharing a proven creation must not upgrade the original navigation result');
  });
}

for (const mode of ['timely', 'stop-late'] as const) test('official Host closes independent creation and supplies its body to the next same-SID question: ' + mode,
  {timeout: 30_000}, async t => {
    const dataRoot = await mkdtemp(join(tmpdir(), 'aegis-navigation-sharing-'));
    const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
    const origin = new AbortController(); let created: AddedTab | undefined;
    let host: Awaited<ReturnType<typeof startAssistantHost>> | undefined, client: Awaited<ReturnType<typeof createTestClient>> | undefined;
    let carrier: ReturnType<typeof inProcessCarrier> | undefined, reference: ReturnType<Awaited<ReturnType<typeof createTestClient>>['sessions']['retain']> | undefined;
    const finishes: {sid: string; rid: string; result: SharingResult}[] = [];
    const finishListeners = new Set<() => void>();
    const native = createNativeFixture({navigationVersion: 1, navigationReply(method, payload) {
      if (method === 'context/navigation-bind') return {token: randomUUID(), sourceId: payload.sourceId, sourceStamp: payload.sourceStamp};
      if (method === 'context/navigation-end') return {ended: true};
      assert.equal(payload.operation, 'navigate'); assert.equal(payload.target, 'new');
      created = native.addTab({tabId: childId, url: destination, text: childBody, activate: true, bindingSessionId: payload.sessionId,
        creation: {kind: 'assistant-task', userInitiated: false, sourceKind: 'browser-navigation', sourceTabId: sourceId, sourceSessionId: payload.sessionId, sourceRequestId: payload.requestId}});
      entered.resolve();
      const receipt = {operation: 'navigate', dispatch: 'dispatched', targetId: childId, targetStamp: randomUUID(), createdTabId: childId,
        navigation: {status: 'committed', url: destination}, presentation: {status: 'shown'}};
      return mode === 'stop-late' ? release.promise.then(() => receipt) : receipt;
    }});
    // Observation only: the real browser-context release hook must call the
    // product implementation. The test never substitutes its sharing result.
    const finish = native.browser.finishTaskSharing.bind(native.browser);
    native.browser.finishTaskSharing = async (sid, rid) => {const result = await finish(sid, rid); finishes.push({sid, rid, result}); for (const listener of finishListeners) listener(); return result;};
    t.after(async () => {release.resolve(); reference?.release(); try {await client?.dispose();} finally {try {await carrier?.dispose();}
      finally {try {await host?.fiber.dispose();} finally {await native.close(); assert.equal(dirname(resolve(dataRoot)), resolve(tmpdir()));
        assert.match(basename(dataRoot), /^aegis-navigation-sharing-/); await rm(dataRoot, {recursive: true, force: true});}}}});
    const model = new class extends FixtureModel {
      override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
        this.calls.push(options);
        if (this.calls.length === 1) {
          assert.ok(options.tools?.some(tool => tool.name === 'browser_navigate'));
          yield {type: 'block-start', index: 0, blockType: 'tool-call'};
          yield {type: 'block-end', index: 0, block: {type: 'tool-call', id: ToolCallId('sharing-navigation'), name: 'browser_navigate', arguments: JSON.stringify({url: destination, target: 'new'})}};
          yield {type: 'finish', reason: {kind: 'tool-calls'}}; return;
        }
        const received = JSON.stringify(options.messages).includes(childBody);
        yield {type: 'block-start', index: 0, blockType: 'text'};
        yield {type: 'block-end', index: 0, block: {type: 'text', text: received ? 'CHILD_BODY_RECEIVED' : 'NO_CHILD_BODY'}};
        yield {type: 'finish', reason: {kind: 'stop'}};
      }
    }();
    native.addTab({tabId: sourceId, url: 'chrome://newtab/', documentId: null});
    host = await startAssistantHost({dataRoot, browserContext: native.browser, skills: false, contextualTitles: false,
      model: {provider: 'fixture-only', model: 'fixture'}, prepare(ctx) {ctx.inject(['llm'], child => {child.llm.registerAdapter(['fixture-only'], model);});}});
    carrier = inProcessCarrier(host); client = await createTestClient(carrier.transport, publishedClientModules());
    await waitFor(client.connection.generation, value => value !== undefined);
    const owner = client; native.browser.configureSessions({createSession: () => owner.sessions.create(), async verifySession() {}});
    const surface = await native.open('host-navigation-sharing-view'), initial = await native.browser.state(surface.id);
    assert.ok(initial.sessionId && initial.selectionKey); const sid = initial.sessionId as SessionId;
    await client.sessions.refresh(); reference = client.sessions.retain(sid, {source: 'assistantView'}); const binding = await reference.ready;
    const events = () => structuredClone(binding.eventSource.getSnapshot().entries.map(row => row.event));
    const send = async (text: string) => {
      const state = await native.browser.state(surface.id), submission = binding.session.beginSubmission({mode: 'queue', text, attachments: []});
      await native.browser.bindPrompt(surface.id, sid, submission.requestId, state.selectionKey!, false, {id: 'host-navigation-origin', signal: origin.signal});
      assert.equal((await binding.session.prompt([{type: 'text', text}], 'queue', undefined, submission.requestId)).ok, true);
      return submission.requestId;
    };
    const rid = await send('在新标签页打开资料给我看看'); await entered.promise;
    if (mode === 'stop-late') assert.equal((await binding.session.cancel()).ok, true);
    await waitFor(binding.eventSource, () => events().some(event => event.type === 'turn/end' && event.data.turn === 1));
    await waitFor(binding.session, value => !value.running);
    // Observe the actual Host hook, without hand-calling finish or depending
    // on an unrelated session notification after an asynchronous pins reply.
    const firstState = await waitFor({getSnapshot: () => finishes, subscribe(listener) {finishListeners.add(listener); return () => {finishListeners.delete(listener);};}},
      values => values.some(row => row.rid === rid), 'Host finishes the exact original request');
    assert.ok(firstState.some(row => row.sid === sid && row.rid === rid));
    const after = await native.browser.state(surface.id), firstEvents = events(); release.resolve(); await nextTurn();
    assert.equal(origin.signal.aborted, false, 'official Stop does not close its view/origin');
    assert.equal(created!.tab.record.bindingSessionId, sid); assert.equal(created!.tab.record.creation.sourceRequestId, rid);
    const end = firstEvents.find(event => event.type === 'turn/end' && event.data.turn === 1); assert.ok(end?.type === 'turn/end');
    assert.equal(end.data.reason.kind, mode === 'stop-late' ? 'aborted' : 'completed');
    if (mode === 'stop-late') {
      assert.equal(end.data.reason.kind === 'aborted' && end.data.reason.reason?.kind, 'user');
      const result = firstEvents.find(event => event.type === 'tool/result' && event.data.message.toolCallId === 'sharing-navigation');
      assert.ok(result?.type === 'tool/result'); assert.equal(result.data.message.isError, true);
      const body = JSON.parse(result.data.message.content.filter(block => block.type === 'text').map(block => block.text).join(''));
      assert.equal(body.operationOutcome, 'unknown');
      const record = [...projectExecutionRecords(firstEvents).values()].flat().find(record => record.key === '1:1:sharing-navigation');
      assert.equal(record?.state, 'unknown', 'sharing cannot rewrite an interrupted side effect as succeeded');
    }
    const priorCalls = model.calls.length; await send('这页写了什么');
    await waitFor(binding.eventSource, () => events().some(event => event.type === 'turn/end' && event.data.turn === 2));
    await waitFor(binding.session, value => !value.running);
    const nextPrepared = model.calls.at(-1)!;
    assert.equal(model.calls.slice(0, priorCalls).some(call => JSON.stringify(call.messages).includes(childBody)), false, 'the marker was not available from previous input/history');
    const bodyReceived = JSON.stringify(nextPrepared.messages).includes(childBody);
    assert.equal(after.sessionId, sid); assert.equal(binding.sessionId, sid);
    assert.equal(native.requests.filter(row => row.method === 'context/navigation').length, 1, 'the follow-up must not reopen the unknown navigation');
    assert.equal(after.tabs.find(tab => tab.tabId === childId)?.shared, true, JSON.stringify({mode,finishes,bodyReceived}));
    assert.equal(bodyReceived, true, 'the next actual prepared model input must contain the auto-shared child body');
    assert.ok(events().some(event => event.type === 'assistant/message' && event.data.turn === 2
      && event.data.message.content.some(block => block.type === 'text' && block.text === 'CHILD_BODY_RECEIVED')));
  });


async function loseNavigationReply(h: Awaited<ReturnType<typeof setup>>) {
  const pending = h.native.browser.navigateBrowser({sessionId: h.sid, requestId: h.rid, url: destination, target: 'new', signal: h.caller.signal});
  await h.entered.promise; h.caller.abort(new Error('controlled caller stopped'));
  await assert.rejects(pending, /controlled caller stopped/);
}
const childPins = (native: Fixture) => native.requests.filter(row => row.method === 'context/pins' && row.payload.tabIds.includes(childId));

test('independent creation waits for its exact navigation-end ACK before any sharing pins', {timeout: 15_000}, async t => {
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>(); t.after(() => release.resolve());
  const h = await setup(t, 'caller-stop-late', {endReply: async () => {entered.resolve(); await release.promise; return {ended: true};}});
  const command = h.native.browser.navigateBrowser({sessionId: h.sid, requestId: h.rid, url: destination, target: 'new', signal: h.caller.signal});
  await h.entered.promise; h.caller.abort(new Error('controlled caller stopped'));
  const rejected = assert.rejects(command, /controlled caller stopped/); await entered.promise;
  const finishing = h.native.browser.finishTaskSharing(h.sid, h.rid); let settled = false;
  void finishing.then(() => {settled = true;}, () => {settled = true;}); await nextTurn();
  assert.equal(settled, false, 'the end ACK is still genuinely held'); assert.equal(childPins(h.native).length, 0);
  release.resolve(); const result = await finishing; await rejected;
  assert.equal(result.kind, 'shared'); assert.equal((await h.native.browser.state(h.surface.id)).tabs.find(tab => tab.tabId === childId)?.shared, true);
  await h.native.browser.finishTaskSharing(h.sid, h.rid); assert.equal(childPins(h.native).length, 1);
});

test('a rejected navigation-end ACK cannot create a sharing grant', {timeout: 15_000}, async t => {
  const h = await setup(t, 'caller-stop-late', {endReply: () => ({ended: false})}); await loseNavigationReply(h);
  const first = await Promise.allSettled([h.native.browser.finishTaskSharing(h.sid, h.rid)]);
  const second = await Promise.allSettled([h.native.browser.finishTaskSharing(h.sid, h.rid)]);
  if (first[0]!.status === 'fulfilled') assert.notEqual(first[0]!.value.kind, 'shared');
  assert.equal(second[0]!.status, first[0]!.status, 'repeat finish does not change an unconfirmed ACK into success');
  assert.equal(childPins(h.native).length, 0); assert.equal((await h.native.browser.state(h.surface.id)).tabs.find(tab => tab.tabId === childId)?.shared, false);
});

for (const phase of ['catalog', 'pins'] as const) test('revocation during independent creation finish is honest about already dispatched work: ' + phase,
  {timeout: 15_000}, async t => {
    const h = await setup(t, 'caller-stop-late', {permission: true}); await loseNavigationReply(h);
    const gate = phase === 'catalog' ? h.native.pauseNextCatalog() : h.native.pauseNextShare(); t.after(gate.resume);
    const finishing = h.native.browser.finishTaskSharing(h.sid, h.rid); await gate.entered;
    const revoke = h.native.browser.actionPermission(h.surface.id, h.sid, 'revoke'); await revoke;
    gate.resume(); const result = await finishing; await nextTurn();
    const repeated = await h.native.browser.finishTaskSharing(h.sid, h.rid); assert.deepEqual(repeated, result);
    assert.equal(h.native.requests.filter(row => row.method === 'context/navigation').length, 1, 'revocation must not retry a navigation');
    const pins = childPins(h.native);
    if (phase === 'catalog') {
      assert.equal(pins.length, 0, 'a revoked recovery is removed before its sharing dispatch');
      assert.equal((await h.native.browser.state(h.surface.id)).tabs.find(tab => tab.tabId === childId)?.shared, false);
    } else {
      // pauseNextShare holds a received Native frame before the fixture commits.
      // Once released it really commits, even though the Host retired its reply.
      assert.equal(pins.length, 1); assert.equal(result.kind, 'failed'); assert.equal(result.reason, 'unconfirmed');
      const replicas = [...h.native.contexts.values()].flatMap(context => [...context.tabs.values()]);
      assert.equal(replicas.find(tab => tab.record.tabId === childId)?.record.sharedSessionIds.includes(h.sid), true,
        'a lost dispatched pins ACK is not evidence of rollback');
      assert.equal(childPins(h.native).length, 1, 'late commit and repeat finish do not dispatch another pins');
    }
  });


test('revocation after mixed confirmed-CU and recovered-navigation pins dispatch is unconfirmed, never a rollback', {timeout: 15_000}, async t => {
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const releases: (() => void)[] = [], origin = new AbortController(), caller = new AbortController();
  const cuChild = 'confirmed-cu-child', cuURL = 'https://origin.example/cu-child';
  const ref = '12345678-1234-1234-1234-123456789abc';
  const native = createNativeFixture({navigationVersion: 1, preauthorizedActions: true,
    navigationReply(method, payload) {
      if (method === 'context/navigation-bind') return {token: randomUUID(), sourceId: payload.sourceId, sourceStamp: payload.sourceStamp};
      if (method === 'context/navigation-end') return {ended: true};
      assert.equal(payload.operation, 'navigate'); assert.equal(payload.target, 'new');
      native.addTab({tabId: childId, url: destination, bindingSessionId: payload.sessionId,
        creation: {kind: 'assistant-task', userInitiated: false, sourceKind: 'browser-navigation',
          sourceTabId: sourceId, sourceSessionId: payload.sessionId, sourceRequestId: payload.requestId}});
      entered.resolve();
      return release.promise.then(() => ({operation: 'navigate', dispatch: 'dispatched', targetId: childId,
        targetStamp: randomUUID(), createdTabId: childId, navigation: {status: 'committed', url: destination}, presentation: {status: 'shown'}}));
    }, actionReply(method, payload) {
      if (method === 'context/action-begin') return {accepted: true};
      if (method === 'context/action-end') return {inputStopped: true};
      const doc = payload.document;
      const base = {sourceId: doc.tabId, documentId: doc.documentId, url: doc.url, ref: null, nodes: [], truncated: false, inputStopped: true, view: null};
      if (payload.query.operation === 'observe') return {...base, status: 'observed', ref, view: {active: true, rootScroller: null}};
      assert.equal(payload.query.operation, 'open-tab'); assert.equal(payload.query.url, cuURL);
      // This is a real confirmed old-CU map entry, created through action().
      // It deliberately has no independent-navigation producer marker.
      native.addTab({tabId: cuChild, url: cuURL, bindingSessionId: payload.sessionId,
        creation: {kind: 'assistant-task', userInitiated: false, sourceTabId: sourceId,
          sourceSessionId: payload.sessionId, sourceRequestId: payload.requestId}});
      return {...base, status: 'applied', createdTabId: cuChild};
    }});
  t.after(async () => {release.resolve(); for (const resume of releases) resume(); await native.close();});
  native.addTab({tabId: sourceId, url: 'https://origin.example/start'});
  native.browser.configureSessions({async createSession() {return 'mixed-navigation-sharing';}, async verifySession() {}});
  const surface = await native.open('mixed-navigation-sharing-view'), initial = await native.browser.state(surface.id);
  assert.ok(initial.sessionId && initial.selectionKey && initial.document);
  const sid = initial.sessionId as SessionId, rid = 'mixed-navigation-sharing-request' as SessionRequestId;
  const request = {sessionId: sid, requestId: rid, signal: AbortSignal.timeout(10_000)};
  await native.browser.bindPrompt(surface.id, sid, rid, initial.selectionKey, false, {id: 'mixed-navigation-sharing-origin', signal: origin.signal});
  await native.browser.prepare(request);
  await native.browser.authorizeActions(request, async () => {throw new Error('controlled preexisting permission must be used');});
  const action = {...request, sourceId, documentId: initial.document.documentId};
  assert.equal((await native.browser.action({...action, query: {operation: 'observe'}})).status, 'observed');
  const confirmed = await native.browser.action({...action, query: {operation: 'open-tab', url: cuURL}});
  assert.equal(confirmed.status, 'applied'); assert.equal(confirmed.createdTabId, cuChild);
  const navigation = native.browser.navigateBrowser({...request, signal: caller.signal, url: destination, target: 'new'});
  await entered.promise; caller.abort(new Error('controlled caller stopped'));
  await assert.rejects(navigation, /controlled caller stopped/);
  const gate = native.pauseNextShare(); releases.push(gate.resume);
  const finishing = native.browser.finishTaskSharing(sid, rid); let settled = false;
  void finishing.then(() => {settled = true;}, () => {settled = true;}); await gate.entered;
  const dispatched = native.packets.findLast(row => row.method === 'context/pins' && row.payload.tabIds.includes(cuChild));
  assert.ok(dispatched?.payload.tabIds.includes(childId), 'precondition: the received pins frame contains both public-path creations');
  await native.browser.actionPermission(surface.id, sid, 'revoke'); await nextTurn();
  assert.equal(settled, false, 'confirmed CU cleanup keeps the already dispatched pins pending after optional Nav recovery is revoked');
  gate.resume(); const result = await finishing; await nextTurn();
  assert.equal(result.kind, 'failed'); assert.equal(result.reason, 'unconfirmed');
  assert.equal(confirmed.status, 'applied', 'the earlier confirmed CU action is not rewritten');
  const pins = () => native.requests.filter(row => row.method === 'context/pins' && row.payload.tabIds.includes(cuChild));
  assert.equal(pins().length, 1); assert.ok(pins()[0]!.payload.tabIds.includes(childId), 'the one dispatched transaction contained confirmed CU plus recovered Nav');
  const replicas = [...native.contexts.values()].flatMap(context => [...context.tabs.values()]);
  for (const id of [cuChild, childId]) assert.equal(replicas.find(tab => tab.record.tabId === id)?.record.sharedSessionIds.includes(sid), true,
    'Native really committed after dispatch; an unconfirmed Host result must not claim rollback');
  assert.deepEqual(await native.browser.finishTaskSharing(sid, rid), result);
  assert.equal(pins().length, 1); assert.equal(native.requests.filter(row => row.method === 'context/navigation').length, 1);
});
