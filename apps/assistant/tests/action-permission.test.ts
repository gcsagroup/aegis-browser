import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import type { SessionId } from '@deepseek-ai/dsh-session/types';
import type { SessionRequestId } from '@deepseek-ai/dsh-api-session-controller/types';
import { createNativeFixture } from './support/native.ts';
import { ActionApprovalInbox } from '../src/server/action-approvals.ts';
import { parseActionPermission, type ActionApprovalDecision, type ActionGrantScope } from '../src/browser/action-permission.ts';

const ref = '12345678-1234-1234-1234-123456789abc';
const approveFor = (grantScope: ActionGrantScope): ActionApprovalDecision => ({ outcome: 'allowed-once', grantScope });
const result = (p: Record<string, any>) => ({ sourceId: 'A', documentId: p.document.documentId, url: p.document.url,
  status: 'observed', ref, nodes: [], truncated: false, inputStopped: true, view: { active: true, rootScroller: null } });
async function setup(t: import('node:test').TestContext, options: Parameters<typeof createNativeFixture>[0] = {}) {
  const native = createNativeFixture({ actionReply: (method, p) => method === 'context/action-begin' ? { accepted: true }
    : method === 'context/action-end' ? { inputStopped: true } : result(p), ...options });
  t.after(() => native.close()); native.addTab({ tabId: 'A' });
  native.browser.configureSessions({ createSession: async () => 'permission-session', verifySession: async () => {} });
  const surface = await native.open(), state = await native.browser.state(surface.id), sessionId = state.sessionId as SessionId;
  const bind = async (requestId: string, signal = new AbortController().signal) => {
    await native.browser.bindPrompt(surface.id, sessionId, requestId, state.selectionKey!);
    const request = { sessionId, requestId: requestId as SessionRequestId, signal };
    await native.browser.prepare(request); return request;
  };
  return { native, surface, sessionId, bind, observe: (request: Awaited<ReturnType<typeof bind>>) => native.browser.action({ ...request, sourceId: 'A', documentId: 'document-A', query: { operation: 'observe' } }) };
}

test('Native permission state has an explicit scope and never exposes its task RID', async t => {
  for (const preauthorizedActions of [false, true]) {
    const h = await setup(t, { preauthorizedActions });
    assert.deepEqual(await h.native.browser.actionPermission(h.surface.id, h.sessionId, 'state'),
      preauthorizedActions ? { allowed: true, revision: 1, scope: 'session' } : { allowed: false, revision: 0, scope: 'none' });
  }
  for (const value of [
    { allowed: true, revision: 1 },
    { allowed: false, revision: 0, scope: 'task' },
    { allowed: true, revision: 1, scope: 'none' },
    { allowed: true, revision: 1, scope: 'task', requestId: 'hidden-task' },
  ]) assert.throws(() => parseActionPermission(value), /权限状态无效/);
});

test('task approval covers all actions in one RID, retires at end, and asks again for the next RID', async t => {
  const h = await setup(t), first = await h.bind('whole-task'); let asks = 0;
  const approve = async () => { asks++; return approveFor('task'); };
  assert.deepEqual(await h.native.browser.authorizeActions(first, approve), { allowed: true, revision: 1, scope: 'task' });
  await h.observe(first);
  await h.native.browser.authorizeActions(first, approve); await h.observe(first);
  assert.equal(asks, 1);
  assert.equal(h.native.requests.filter(p => p.method === 'context/action-begin').length, 1);
  assert.equal(h.native.requests.filter(p => p.method === 'context/action').length, 2);
  assert.deepEqual(await h.native.browser.actionPermission(h.surface.id, h.sessionId, 'state'), { allowed: true, revision: 1, scope: 'task' });
  await h.native.browser.endActions(h.sessionId, first.requestId);
  assert.deepEqual(await h.native.browser.actionPermission(h.surface.id, h.sessionId, 'state'), { allowed: false, revision: 2, scope: 'none' });
  await assert.rejects(h.observe(first));
  const next = await h.bind('next-task');
  assert.deepEqual(await h.native.browser.authorizeActions(next, approve), { allowed: true, revision: 3, scope: 'task' });
  await h.observe(next);
  assert.equal(asks, 2);
  const grants = h.native.requests.filter(p => p.method === 'context/action-permission' && p.payload.operation === 'grant');
  assert.deepEqual(grants.map(p => [p.payload.requestId, p.payload.scope]), [[first.requestId, 'task'], [next.requestId, 'task']]);
});

test('a passive selection change does not retarget an admitted Native request', async t => {
  let visibleSource = 'A';
  const h = await setup(t, { actionReply: (method, payload) => {
    if (method === 'context/action-begin') return { accepted: true };
    if (method === 'context/action-end') return { inputStopped: true };
    return { ...result(payload), view: { active: visibleSource === 'A', rootScroller: null } };
  } });
  const original = await h.native.browser.state(h.surface.id);
  assert.ok(original.document);
  h.native.addTab({ tabId: 'B', bindingSessionId: 'other-chat', url: original.document.url });
  const request = await h.bind('background-owner');
  await h.native.browser.authorizeActions(request, async () => approveFor('task'));
  await h.observe(request);

  visibleSource = 'B';
  h.native.activate('B');
  const selection = await h.native.browser.state(h.surface.id);
  assert.equal(selection.activeTabId, 'B');
  assert.equal(selection.sessionId, 'other-chat');
  const observation = await h.observe(request);
  assert.equal(observation.view?.active, false);

  const calls = h.native.requests.filter(row => row.method === 'context/action');
  assert.equal(calls.length, 2);
  for (const { payload } of calls) {
    assert.equal(payload.sessionId, h.sessionId);
    assert.equal(payload.requestId, request.requestId);
    assert.equal(payload.document.tabId, 'A');
    assert.equal(payload.document.documentId, original.document.documentId);
    assert.equal(payload.permissionRevision, 1);
  }
  assert.equal(h.native.requests.filter(row => row.method === 'context/action-begin').length, 1);
  assert.equal(h.native.requests.filter(row => row.method === 'context/action-end').length, 0);
  await h.native.browser.endActions(h.sessionId, request.requestId);
});

test('task grant retirement precedes a custom stop receipt even when begin was never sent', async t => {
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  t.after(() => release.resolve());
  const h = await setup(t, { actionReply: (method, p) => {
    if (method === 'context/action-end') { entered.resolve(); return release.promise.then(() => ({ inputStopped: true })); }
    return method === 'context/action-begin' ? { accepted: true } : result(p);
  } });
  const request = await h.bind('grant-only'); await h.native.browser.authorizeActions(request, async () => approveFor('task'));
  const ending = h.native.browser.endActions(h.sessionId, request.requestId);
  await entered.promise;
  assert.equal(h.native.requests.filter(p => p.method === 'context/action-begin').length, 0);
  assert.deepEqual(await h.native.browser.actionPermission(h.surface.id, h.sessionId, 'state'), { allowed: false, revision: 2, scope: 'none' });
  release.resolve(); await ending;
});

test('an old RID end cannot clear a newer task grant or advance its permission revision', async t => {
  const h = await setup(t), old = await h.bind('older-task');
  await h.native.browser.authorizeActions(old, async () => approveFor('task'));
  const newer = await h.bind('newer-task'); let asks = 0;
  await h.native.browser.authorizeActions(newer, async () => { asks++; return approveFor('task'); });
  assert.equal(asks, 1, 'another RID cannot consume an existing task scope');
  await h.native.browser.endActions(h.sessionId, old.requestId);
  assert.deepEqual(await h.native.browser.actionPermission(h.surface.id, h.sessionId, 'state'), { allowed: true, revision: 2, scope: 'task' });
  await h.observe(newer);
  assert.equal(h.native.requests.findLast(p => p.method === 'context/action')!.payload.permissionRevision, 2);
  await h.native.browser.endActions(h.sessionId, newer.requestId);
  assert.deepEqual(await h.native.browser.actionPermission(h.surface.id, h.sessionId, 'state'), { allowed: false, revision: 3, scope: 'none' });
});

test('execution checks exact task RID even when a controlled state receipt claims session scope', async t => {
  const h = await setup(t, { permissionReply: (p, state) => p.operation === 'state' && state.scope === 'task'
    ? { ...state, scope: 'session' } : state });
  const owner = await h.bind('native-task-owner'); await h.native.browser.authorizeActions(owner, async () => approveFor('task'));
  await h.observe(owner);
  const other = await h.bind('wrong-task-rid');
  await h.native.browser.authorizeActions(other, async () => { assert.fail('controlled session receipt skips this prompt'); });
  await assert.rejects(h.observe(other));
  const wrongBegin = h.native.requests.find(p => p.method === 'context/action-begin' && p.payload.requestId === other.requestId)!;
  assert.equal(wrongBegin.payload.permissionRevision, 1, 'the rejection must not rely on a revision mismatch');
  assert.equal(h.native.requests.filter(p => p.method === 'context/action' && p.payload.requestId === other.requestId).length, 0);
  // The receipt remains deliberately inconsistent; ending the rejected RID
  // still cannot clear the underlying task grant or advance its epoch.
  assert.deepEqual(await h.native.browser.actionPermission(h.surface.id, h.sessionId, 'state'), { allowed: true, revision: 1, scope: 'session' });
});

test('a lost task grant receipt sends end before begin and does not reuse the old scope', async t => {
  let grants = 0;
  const h = await setup(t, { permissionReply: (p, state) => {
    if (p.operation === 'grant' && ++grants === 1) throw new Error('controlled lost committed grant receipt');
    return state;
  } });
  const request = await h.bind('lost-task-receipt'); let asks = 0;
  const approve = async () => { asks++; return approveFor('task'); };
  await assert.rejects(h.native.browser.authorizeActions(request, approve));
  await assert.rejects(h.native.browser.authorizeActions(request, approve));
  assert.equal(asks, 1); assert.equal(grants, 1);
  assert.equal(h.native.requests.filter(p => p.method === 'context/action-begin').length, 0);
  assert.deepEqual(h.native.requests.filter(p => p.method === 'context/action-end').map(p => p.payload.requestId), [request.requestId]);
  assert.deepEqual(await h.native.browser.actionPermission(h.surface.id, h.sessionId, 'state'), { allowed: false, revision: 2, scope: 'none' });
  const next = await h.bind('after-lost-task-receipt'); await h.native.browser.authorizeActions(next, approve); await h.observe(next);
  assert.equal(asks, 2); assert.equal(grants, 2);
});

test('cancellation while a committed task grant receipt is pending retires its exact RID before begin', async t => {
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>(); let grants = 0;
  t.after(() => release.resolve());
  const h = await setup(t, { permissionReply: async (p, state) => {
    if (p.operation === 'grant' && ++grants === 1) { entered.resolve(); await release.promise; }
    return state;
  } });
  const cancel = new AbortController(), request = await h.bind('cancel-grant-receipt', cancel.signal); let asks = 0;
  const interruptions: { sessionId: string; requestId: string }[] = [];
  t.after(h.native.browser.onActionInterrupted(event => interruptions.push(event)));
  const approve = async () => { asks++; return approveFor('task'); };
  const pending = h.native.browser.authorizeActions(request, approve), rejected = assert.rejects(pending);
  await entered.promise;
  h.native.interruptActions(h.surface.contextId, 'other-session', request.requestId);
  h.native.interruptActions(h.surface.contextId, h.sessionId, 'other-request');
  h.native.interruptActions(h.surface.contextId, h.sessionId, request.requestId);
  await delay(0);
  assert.deepEqual(interruptions, [{ sessionId: h.sessionId, requestId: request.requestId }], 'grant-only interruption binds exact SID/RID');
  cancel.abort(); await rejected;
  assert.equal(h.native.requests.filter(p => p.method === 'context/action-begin').length, 0);
  assert.deepEqual(h.native.requests.filter(p => p.method === 'context/action-end').map(p => p.payload.requestId), [request.requestId]);
  assert.equal(h.native.browser.actionExecutionEnded(h.sessionId, request.requestId), true);
  assert.equal(h.native.browser.actionExecutionEnded(h.sessionId, 'other-request'), false);
  assert.deepEqual(await h.native.browser.actionPermission(h.surface.id, h.sessionId, 'state'), { allowed: false, revision: 2, scope: 'none' });
  release.resolve(); await delay(0); // The late old receipt must not revive it.
  const next = await h.bind('after-cancelled-task-receipt');
  await h.native.browser.authorizeActions(next, approve); await h.observe(next);
  assert.equal(asks, 2); assert.equal(grants, 2);
});

test('natural chat preparation has zero action I/O; actual tool asks once then uses Native session permission', async t => {
  const h = await setup(t), request = await h.bind('first-natural');
  assert.equal(h.native.requests.filter(p => p.method.startsWith('context/action')).length, 0);
  assert.equal(h.native.browser.actionToolsAvailable(h.sessionId, request.requestId), true);
  await assert.rejects(h.observe(request), /not-shared/, 'discovery cannot grant operation authority');
  let asks = 0; const approve = async () => { asks++; return approveFor('session'); };
  await h.native.browser.authorizeActions(request, approve); await h.native.browser.authorizeActions(request, approve);
  assert.equal(asks, 1); assert.equal(h.native.requests.filter(p => p.method === 'context/action-begin').length, 0);
  await h.observe(request); await h.native.browser.endActions(h.sessionId, request.requestId);
  const begin = h.native.requests.find(p => p.method === 'context/action-begin')!;
  assert.equal(begin.payload.permissionRevision, 1);
  assert.deepEqual(await h.native.browser.actionPermission(h.surface.id, h.sessionId, 'state'), { allowed: true, revision: 1, scope: 'session' });
  const next = await h.bind('next-natural'); await h.native.browser.authorizeActions(next, approve); await h.observe(next);
  assert.equal(asks, 1); assert.equal(h.native.requests.filter(p => p.method === 'context/action-permission' && p.payload.operation === 'grant').length, 1);
  const before = h.native.requests.length; await h.bind('ordinary-shared-long-page');
  assert.equal(h.native.requests.slice(before).filter(p => p.method.startsWith('context/action')).length, 0);
});

test('rejection is one attempt per request; a late allow after revoke cannot restore old authority', async t => {
  const h = await setup(t), denied = await h.bind('denied'); let asks = 0;
  const deny = async () => { asks++; return { outcome: 'rejected' } as const; };
  await assert.rejects(h.native.browser.authorizeActions(denied, deny), /未允许/);
  await assert.rejects(h.native.browser.authorizeActions(denied, deny)); assert.equal(asks, 1);
  const waiting = await h.bind('waiting'), answer = Promise.withResolvers<ActionApprovalDecision>(), entered = Promise.withResolvers<void>();
  const pending = h.native.browser.authorizeActions(waiting, () => { entered.resolve(); return answer.promise; });
  const rejected = assert.rejects(pending); await entered.promise;
  assert.deepEqual(await h.native.browser.actionPermission(h.surface.id, h.sessionId, 'revoke'), { allowed: false, revision: 1, scope: 'none' });
  answer.resolve(approveFor('task')); await rejected;
  assert.equal(h.native.requests.filter(p => p.method === 'context/action-permission' && p.payload.operation === 'grant').length, 0);
  const fresh = await h.bind('fresh'); await h.native.browser.authorizeActions(fresh, async () => approveFor('task')); await h.observe(fresh);
  assert.equal(h.native.requests.findLast(p => p.method === 'context/action')!.payload.permissionRevision, 2);
  await assert.rejects(h.observe(waiting));
});

test('navigation, cancellation and origin view replacement cannot consume an old allowed-once answer', async t => {
  for (const change of ['navigate', 'cancel', 'close-view'] as const) {
    const h = await setup(t), lifetime = new AbortController(), signal = new AbortController();
    const state = await h.native.browser.state(h.surface.id);
    await h.native.browser.bindPrompt(h.surface.id, h.sessionId, 'origin', state.selectionKey!, false, { id: 'view-A', signal: lifetime.signal });
    await assert.rejects(h.native.browser.bindPrompt(h.surface.id, h.sessionId, 'origin', state.selectionKey!, false, { id: 'view-B', signal: lifetime.signal }), /scope-mismatch/);
    const request = { sessionId: h.sessionId, requestId: 'origin' as SessionRequestId, signal: signal.signal }; await h.native.browser.prepare(request);
    const entered = Promise.withResolvers<void>(), answer = Promise.withResolvers<ActionApprovalDecision>();
    const pending = h.native.browser.authorizeActions(request, () => { entered.resolve(); return answer.promise; });
    const rejected = assert.rejects(pending); await entered.promise;
    if (change === 'navigate') h.native.navigate('A', {}); else if (change === 'cancel') signal.abort(); else lifetime.abort();
    answer.resolve(approveFor('task')); await rejected;
    assert.equal(h.native.requests.filter(p => p.method === 'context/action-permission' && p.payload.operation === 'grant').length, 0, change);
  }
});

test('unknown grant and simultaneous stop/permission failures are contained without retry or unhandled rejection', async t => {
  const h = await setup(t, { preauthorizedActions: true,
    actionReply: (method, p) => { if (method === 'context/action-end') throw new Error('controlled end failure'); return method === 'context/action-begin' ? { accepted: true } : result(p); },
    permissionReply: async (p, state) => { if (p.operation === 'revoke') { await delay(30); throw new Error('controlled revoke failure'); } return { ...state }; },
  });
  const request = await h.bind('active'); await h.native.browser.authorizeActions(request, async () => approveFor('task')); await h.observe(request);
  await assert.rejects(h.native.browser.actionPermission(h.surface.id, h.sessionId, 'revoke'));
  await delay(60); await assert.rejects(h.observe(request));
  assert.equal(h.native.requests.filter(p => p.method === 'context/action-end').length, 1);
  const lost = await setup(t, { permissionReply: (p, state) => { if (p.operation === 'grant') throw new Error('lost grant receipt'); return { ...state }; } });
  const r = await lost.bind('lost'); let asks = 0;
  const approve = async () => { asks++; return approveFor('task'); };
  await assert.rejects(lost.native.browser.authorizeActions(r, approve)); await assert.rejects(lost.native.browser.authorizeActions(r, approve));
  assert.equal(asks, 1); assert.equal(lost.native.requests.filter(p => p.method === 'context/action-begin').length, 0);
  assert.equal(lost.native.requests.filter(p => p.method === 'context/action-end').length, 1);
  assert.deepEqual(await lost.native.browser.actionPermission(lost.surface.id, lost.sessionId, 'state'), { allowed: false, revision: 2, scope: 'none' });
});

test('UI inbox requires a live answerer, binds exact ask, and drops late or replayed answers', async () => {
  const inbox = new ActionApprovalInbox(), signal = new AbortController();
  assert.deepEqual(await inbox.ask('sid', 'rid', signal.signal), { outcome: 'unavailable' });
  await inbox.watch(1, signal.signal);
  const pending = inbox.ask('sid', 'rid', signal.signal), question = inbox.snapshot().pending!;
  assert.equal(inbox.answer(question.id, 'other', 'rid', 'allowed-once', 'task'), false);
  assert.equal(inbox.answer(question.id, 'sid', 'rid', 'allowed-once'), false, 'ordinary actions require an explicit duration');
  assert.equal(inbox.answer(question.id, 'sid', 'rid', 'allowed-once', 'task'), true); assert.deepEqual(await pending, approveFor('task'));
  assert.equal(inbox.answer(question.id, 'sid', 'rid', 'allowed-once', 'task'), false);
  const abandoned = inbox.ask('sid', 'next', signal.signal), old = inbox.snapshot().pending!; signal.abort();
  assert.deepEqual(await abandoned, { outcome: 'cancelled' }); assert.equal(inbox.answer(old.id, 'sid', 'next', 'allowed-once', 'session'), false); inbox.close();
});

test('failed UI watcher expires independently of normal chat and a slow human can keep its answerer alive', async () => {
  const inbox = new ActionApprovalInbox({ pollMs: 15, leaseMs: 40 }), signal = new AbortController();
  await inbox.watch(1, signal.signal); const pending = inbox.ask('sid', 'rid', signal.signal);
  await delay(65); assert.deepEqual(await pending, { outcome: 'unavailable' }); assert.deepEqual(await inbox.ask('sid', 'later', signal.signal), { outcome: 'unavailable' });
  const alive = new ActionApprovalInbox({ pollMs: 15, leaseMs: 40 }); await alive.watch(1, signal.signal);
  const slow = alive.ask('sid', 'slow', signal.signal);
  for (let i = 0; i < 6; i++) await alive.watch(alive.snapshot().version, signal.signal);
  const question = alive.snapshot().pending!; assert.ok(question); alive.answer(question.id, 'sid', 'slow', 'rejected'); assert.deepEqual(await slow, { outcome: 'rejected' }); alive.close();
});
