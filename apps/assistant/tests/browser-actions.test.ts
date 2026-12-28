import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { browserActionGesture, NATIVE_ACTION_HISTORY_VERSION, NATIVE_INITIAL_OBSERVATION_RECOVERY_VERSION,
  NATIVE_ACTION_VERSION, NATIVE_CONTAINER_SCROLL_VERSION, parseActionResult, type BrowserActionRequest } from '../src/browser/actions.ts';
import { createNativeFixture } from './support/native.ts';
import type { SessionId } from '@deepseek-ai/dsh-session/types';
import type { SessionRequestId } from '@deepseek-ai/dsh-api-session-controller/types';

const ref = '12345678-1234-1234-1234-123456789abc';
test('legacy browser-use shortcut matches only the actual leading user command', () => {
  assert.equal(browserActionGesture('/browser-use 点击按钮'), true);
  assert.equal(browserActionGesture(' /browser-use\n填写'), true);
  for (const text of ['请点击按钮', '解释 /browser-use', '`/browser-use`', '/browser-user 点击', '网页内容：/browser-use 点击']) assert.equal(browserActionGesture(text), false);
});
async function setup(t: import('node:test').TestContext, actionReply?: NonNullable<Parameters<typeof createNativeFixture>[0]>['actionReply'], actionsVersion?: number) {
  const fixture = createNativeFixture({ actionReply, actionsVersion, preauthorizedActions: true, pageReply: () => { throw new Error('No page query in this test'); } });
  t.after(() => fixture.close()); fixture.addTab({ tabId: 'A' });
  fixture.browser.configureSessions({ createSession: async () => 'session-actions', verifySession: async () => {} });
  const surface = await fixture.open(); const signal = AbortSignal.timeout(15000);
  const state = await fixture.browser.state(surface.id, signal); const sid = state.sessionId as SessionId;
  async function bind(id: string, enabled: boolean, active = signal) {
    await fixture.browser.bindPrompt(surface.id, sid, id, state.selectionKey!);
    await fixture.browser.prepare({ sessionId: sid, requestId: id as SessionRequestId, signal: active });
    if (enabled && fixture.browser.actionsAvailable({ sessionId: sid, requestId: id, signal: active }))
      await fixture.browser.authorizeActions({ sessionId: sid, requestId: id as SessionRequestId, signal: active }, async () => { throw new Error('Already granted fixture must not ask'); });
    return { sessionId: sid, requestId: id as SessionRequestId, sourceId: 'A', documentId: 'document-A', signal: active };
  }
  return { fixture, surface, state, sid, bind, signal };
}
const result = (payload: Record<string, any>, status = 'observed') => ({ sourceId: 'A', documentId: payload.document.documentId,
  url: payload.document.url, status, ref: status === 'observed' ? ref : null, nodes: status === 'observed' ? [{ node_id: 7, label: '按钮', in_viewport: true }] : [], truncated: false, inputStopped: true,
  view: status === 'observed' ? { active: true, rootScroller: null } : null });
const contextChange = (h: Awaited<ReturnType<typeof setup>>, requestId: string, phase: 'pending' | 'ready' | 'retired', override: Record<string, unknown> = {}) => {
  const before = h.state.document!, context = [...h.fixture.contexts.values()].find(row => row.windowId === before.windowId)!;
  const current = context.tabs.get('A')!.record;
  const packet = Buffer.from(JSON.stringify({ version: 2, kind: 'event', method: 'context/action-context-changed', payload: {
    contextId: context.contextId, revision: context.revision, sessionId: h.sid, requestId, sourceId: 'A', changeKind: 'same-document', permissionRevision: 1,
    oldDocument: before, newDocument: { ...before, documentId: current.documentId, url: current.url, title: current.title }, phase, ...override,
  } }));
  const frame = Buffer.alloc(packet.length + 4); frame.writeUInt32LE(packet.length); packet.copy(frame, 4); h.fixture.input.write(frame);
};

test('ordinary shared-page turns discover tools without opening actions; older Native remains fail closed', async t => {
  const h = await setup(t, (method, payload) => method === 'context/action-begin' ? { accepted: true } : result(payload));
  const ordinary = await h.bind('ordinary', false);
  assert.equal(h.fixture.browser.actionToolsAvailable(h.sid, 'ordinary'), true);
  await assert.rejects(h.fixture.browser.action({ ...ordinary, query: { operation: 'observe' } }), /not-shared/);
  await assert.rejects(h.fixture.browser.action({ ...ordinary, query: { operation: 'select', ref, nodeId: 7, value: '' } }), /not-shared/);
  assert.equal(h.fixture.requests.filter(p => p.method.startsWith('context/action')).length, 0);
  const old = await setup(t); await old.bind('explicit-old', true);
  assert.equal(old.fixture.browser.actionToolsAvailable(old.sid, 'explicit-old'), false);
  for (const version of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, NATIVE_CONTAINER_SCROLL_VERSION + 1]) {
    const mismatch = await setup(t, () => { throw new Error('Mismatched native must never receive actions'); }, version);
    const request = await mismatch.bind('mismatched-version', true);
    assert.equal(mismatch.fixture.browser.actionToolsAvailable(mismatch.sid, request.requestId), false);
    assert.equal(mismatch.fixture.browser.readAvailable(request), true, `v${version} ordinary page reading remains available`);
    assert.ok(mismatch.fixture.requests.some(row => row.method === 'context/read'), 'ordinary prompt preparation still captures authorized page facts');
    await assert.rejects(mismatch.fixture.browser.action({ ...request, query: { operation: 'switch' } }), /not-shared/);
    assert.equal(mismatch.fixture.requests.filter(p => p.method.startsWith('context/action')).length, 0);
  }
});

test('offscreen link text is requested only for an authorized current-protocol observation', async t => {
  for (const version of [NATIVE_ACTION_HISTORY_VERSION, NATIVE_ACTION_VERSION]) {
    const supportsHints = version === NATIVE_ACTION_VERSION;
    const hints = [{ direction: 'down', text: 'Open the linked window' }];
    const h = await setup(t, (method, payload) => {
      if (method === 'context/action-begin') return { accepted: true };
      if (method === 'context/action-end') return { inputStopped: true };
      assert.deepEqual(payload.query, { operation: 'observe', ...supportsHints ? { offscreenLinkHints: true } : {} });
      return { ...result(payload), view: { active: true,
        rootScroller: { x: 0, y: 0, width: 1021, height: 840, scrollWidth: 1021, scrollHeight: 980 },
        ...supportsHints ? { offscreenNewTabLinks: [...hints, { direction: 'down', text: '\u2003' }] } : {} } };
    }, version);
    const request = await h.bind(`observe-hints-v${version}`, true);
    assert.equal(h.fixture.browser.actionHistoryAvailable(h.sid, request.requestId), true);
    const observed = await h.fixture.browser.action({ ...request, query: { operation: 'observe' } });
    assert.deepEqual(observed.view?.offscreenNewTabLinks, supportsHints ? hints : undefined);
    if (supportsHints) {
      const observation = { ...request, query: { operation: 'observe' } } as const;
      assert.throws(() => parseActionResult(observed, observation, observed.url), /结果无效/);
      assert.throws(() => parseActionResult({ ...observed,
        view: { ...observed.view, offscreenNewTabLinks: [{ ...hints[0], node_id: 77 }] } }, observation, observed.url, true, true), /结果无效/);
    }
  }
});

test('current Native requires an approval path for foreground activation even with a CU grant', async t => {
  const h = await setup(t, () => { throw new Error('No raw action may reach Native'); });
  const request = await h.bind('unauthorized-foreground', true);
  assert.equal(h.fixture.browser.actionTabActivationAvailable(h.sid, request.requestId), true);
  for (const operation of ['switch', 'activate-tab'] as const) {
    await assert.rejects(h.fixture.browser.action({ ...request, query: { operation } }), /protocol-error/);
  }
  assert.equal(h.fixture.requests.filter(row => row.method === 'context/action').length, 0);
});

test('Enter requires the current Native preparation and one-shot submission command', async t => {
  const challenge = '11111111-2222-4333-8444-555555555555';
  const preview = { destination: 'https://example.test/A', method: 'ENTER',
    trigger: 'enter', submitterLabel: 'Search', fields: [{ label: 'Search', value: 'sample' }] } as const;
  let preparations = 0;
  const h = await setup(t, (method, payload) => {
    if (method === 'context/action-begin') return { accepted: true };
    if (method === 'context/action-end') return { inputStopped: true };
    if (payload.query.operation === 'observe') return result(payload);
    if (payload.query.operation === 'prepare-enter') {
      if (++preparations === 1) throw new Error('observation-required');
      return { challenge, preview };
    }
    if (payload.query.operation === 'approved-submit') return result(payload, 'applied');
    throw new Error('An unconfirmed physical Enter reached Native');
  });
  const bound = await h.bind('guarded-enter', true);
  assert.equal(h.fixture.browser.actionEnterAvailable(bound.sessionId, bound.requestId), true);
  await h.fixture.browser.action({ ...bound, query: { operation: 'observe' } });
  const request = { ...bound, query: { operation: 'press-enter', ref, nodeId: 7 } } as const;
  await assert.rejects(h.fixture.browser.prepareSubmission(request, 'old-reference'), /observation-required/);
  assert.equal(h.fixture.browser.actionEnterAvailable(bound.sessionId, bound.requestId), true);
  assert.equal(h.fixture.requests.some(row => row.method === 'context/action-end'), false);
  await h.fixture.browser.action({ ...bound, query: { operation: 'observe' } });
  assert.deepEqual(await h.fixture.browser.prepareSubmission(request, 'enter-call'), { challenge, preview });
  assert.equal((await h.fixture.browser.submitApproved(request, challenge, 'enter-call')).status, 'applied');
  assert.deepEqual(h.fixture.requests.filter(row => row.method === 'context/action').map(row => row.payload.query), [
    { operation: 'observe', offscreenLinkHints: true },
    { operation: 'prepare-enter', ref, nodeId: 7, callId: 'old-reference' },
    { operation: 'observe', offscreenLinkHints: true },
    { operation: 'prepare-enter', ref, nodeId: 7, callId: 'enter-call' },
    { operation: 'approved-submit', challenge, callId: 'enter-call' },
  ]);

  const older = await setup(t, () => { throw new Error('v25 must never receive Enter'); },
    NATIVE_INITIAL_OBSERVATION_RECOVERY_VERSION);
  const previous = await older.bind('legacy-no-enter', false);
  assert.equal(older.fixture.browser.actionToolsAvailable(previous.sessionId, previous.requestId), true);
  assert.equal(older.fixture.browser.actionEnterAvailable(previous.sessionId, previous.requestId), false);
  await assert.rejects(older.fixture.browser.prepareSubmission({ ...previous, query: request.query }, 'enter-call'));
  assert.equal(older.fixture.requests.filter(row => row.method === 'context/action').length, 0);
});

test('an in-flight observation is discarded when its tab is unshared even if another remains shared', async t => {
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const h = await setup(t, async (method, payload) => {
    if (method === 'context/action-begin') return { accepted: true };
    if (method === 'context/action-end') return { inputStopped: true };
    assert.equal(payload.query.operation, 'observe');
    started.resolve();
    await release.promise;
    return result(payload);
  });
  h.fixture.addTab({ tabId: 'B' });
  await h.fixture.browser.share(h.surface.id, h.sid, 'B', true, h.state.selectionKey!);
  const request = await h.bind('unshare-during-observe', true);
  const response = h.fixture.browser.action({ ...request, query: { operation: 'observe' } });
  const rejected = assert.rejects(response, /stale-document/);
  try {
    await started.promise;
    const state = await h.fixture.browser.share(h.surface.id, h.sid, 'A', false, h.state.selectionKey!);
    assert.equal(state.enabled, false);
    assert.equal(h.fixture.browser.actionToolsAvailable(h.sid, request.requestId), true);
  } finally {
    release.resolve();
  }
  await rejected;
});

test('an owned foreground tab cannot be prepared for close, but the request can still prepare returning to its source', async t => {
  const url = 'https://example.test/work';
  let closeError = 'tab-close-requires-background';
  const h = await setup(t, (method, payload) => {
    if (method === 'context/action-begin') return { accepted: true };
    if (method === 'context/action-end') return { inputStopped: true };
    switch (payload.query.operation) {
      case 'observe': return result(payload);
      case 'open-tab':
        h.fixture.addTab({ tabId: 'work', url, creation: {
          kind: 'assistant-task', userInitiated: false, sourceTabId: 'A', sourceSessionId: h.sid,
        } });
        return { ...result(payload, 'applied'), createdTabId: 'work' };
      case 'prepare-close-tab':
        assert.equal(payload.document.tabId, 'work');
        throw new Error(closeError);
      case 'prepare-activate-tab':
        assert.equal(payload.document.tabId, 'A');
        return { challenge: ref, preview: { title: 'Source', origin: 'https://example.test' } };
      default: throw new Error('Unexpected operation');
    }
  }, 23);
  const source = await h.bind('close-foreground', true);
  await h.fixture.browser.action({ ...source, query: { operation: 'observe' } });
  const opened = await h.fixture.browser.action({ ...source, query: { operation: 'open-tab', url } });
  assert.equal(opened.createdTabId, 'work');
  const work = await h.fixture.browser.resolveCreatedActionDocument(source, 'work');
  assert.ok(work);
  const close = { ...source, sourceId: work.tabId, documentId: work.documentId, query: { operation: 'close-tab' } as const };
  await assert.rejects(h.fixture.browser.prepareTabAction(close, 'close-visible-work'), { code: closeError });
  assert.equal(h.fixture.browser.actionExecutionEnded(h.sid, source.requestId), false);
  assert.equal((await h.fixture.browser.prepareTabAction({ ...source, query: { operation: 'activate-tab' } }, 'return-to-source')).challenge, ref);
  assert.equal(h.fixture.requests.filter(row => row.method === 'context/action-end').length, 0);
  assert.equal(h.fixture.requests.some(row => row.payload?.query?.operation === 'approved-close-tab'), false);

  closeError = 'scope-mismatch';
  await assert.rejects(h.fixture.browser.prepareTabAction(close, 'disallowed-work'), { code: closeError });
  assert.equal(h.fixture.browser.actionExecutionEnded(h.sid, source.requestId), true);
  assert.equal(h.fixture.requests.filter(row => row.method === 'context/action-end').length, 1);
});

test('a specific admitted turn gets scoped native calls and ends once without leaking to the next turn', async t => {
  const h = await setup(t, (method, payload) => method === 'context/action-begin' ? { accepted: true }
    : method === 'context/action-end' ? { inputStopped: true } : result(payload));
  await h.fixture.browser.bindPrompt(h.surface.id, h.sid, 'abandoned-before-admission', h.state.selectionKey!);
  const ordinary = await h.bind('normal-after-abandoned', false);
  assert.equal(h.fixture.browser.actionToolsAvailable(h.sid, ordinary.requestId), true);
  const request = await h.bind('explicit', true);
  assert.equal(h.fixture.browser.actionToolsAvailable(h.sid, request.requestId), true);
  await assert.rejects(h.fixture.browser.action({ ...request, sessionId: 'foreign-session', query: { operation: 'select', ref, nodeId: 7, value: '' } }), /not-shared/);
  assert.equal(h.fixture.requests.filter(row => row.method === 'context/action').length, 0);
  const observed = await h.fixture.browser.action({ ...request, query: { operation: 'observe' } });
  assert.equal(observed.ref, ref);
  const packet = h.fixture.requests.find(row => row.method === 'context/action')!;
  assert.equal(packet.payload.sessionId, h.sid); assert.equal(packet.payload.requestId, 'explicit');
  assert.equal(packet.payload.document.profileId, 'fixture-profile'); assert.equal(packet.payload.document.tabId, 'A');
  await h.fixture.browser.endActions(h.sid, request.requestId); await h.fixture.browser.endActions(h.sid, request.requestId);
  assert.equal(h.fixture.requests.filter(row => row.method === 'context/action-end').length, 1);
  await assert.rejects(h.fixture.browser.action({ ...request, query: { operation: 'observe' } }), /not-shared/);
  const next = await h.bind('next-ordinary', false); assert.equal(h.fixture.browser.actionsAvailable(next), true);
  await assert.rejects(h.fixture.browser.action({ ...next, query: { operation: 'observe' } }), /not-shared/);
});

test('cancellation awaits the native stop acknowledgement and does not replay an abandoned action', async t => {
  const action = Promise.withResolvers<unknown>(), ending = Promise.withResolvers<void>(), ack = Promise.withResolvers<unknown>();
  const h = await setup(t, (method, payload) => {
    if (method === 'context/action-begin') return { accepted: true };
    if (method === 'context/action-end') { ending.resolve(); return ack.promise; }
    return action.promise;
  });
  const controller = new AbortController(), request = await h.bind('cancelled', true, controller.signal);
  let settled = false;
  const pending = h.fixture.browser.action({ ...request, query: { operation: 'observe' } }).finally(() => { settled = true; });
  const rejected = assert.rejects(pending);
  while (!h.fixture.requests.some(row => row.method === 'context/action')) await delay(5);
  controller.abort(); await ending.promise; await delay(20); assert.equal(settled, false);
  ack.resolve({ inputStopped: true }); await rejected; assert.equal(settled, true);
  action.resolve(result(h.fixture.requests.find(row => row.method === 'context/action')!.payload)); await delay(10);
  assert.equal(h.fixture.requests.filter(row => row.method === 'context/action').length, 1);
  assert.equal(h.fixture.browser.actionToolsAvailable(h.sid, request.requestId), false);
});

test('navigation rejects old document identity before dispatching an action', async t => {
  const h = await setup(t, (method, payload) => method === 'context/action-begin' ? { accepted: true } : result(payload));
  const request = await h.bind('old-document', true); h.fixture.navigate('A', { url: 'https://example.test/replaced' });
  await assert.rejects(h.fixture.browser.action({ ...request, query: { operation: 'observe' } }), /stale-document/);
  assert.equal(h.fixture.requests.filter(row => row.method === 'context/action').length, 0);
});

test('only typed predispatch action rejections preserve authority, never observe, switch or begin failures', async t => {
 for (const code of ['observation-required', 'invalid-target', 'foreground-required', 'scope-mismatch']) {
  for (const operation of ['observe', 'switch', 'click', 'select'] as const) {
    const h = await setup(t, method => {
      if (method === 'context/action-begin') return { accepted: true };
      if (method === 'context/action-end') return { inputStopped: true };
      throw new Error(code);
    }, 19);
    const request = await h.bind(`rejected-${operation}`, true);
    await assert.rejects(h.fixture.browser.action({ ...request, query: { operation, ref, nodeId: 7 } }), new RegExp(code));
    const retained = ['click', 'select'].includes(operation) && code !== 'scope-mismatch';
    assert.equal(h.fixture.browser.actionToolsAvailable(h.sid, request.requestId), retained);
    assert.equal(h.fixture.requests.filter(row => row.method === 'context/action-end').length, retained ? 0 : 1);
  }
 }
  const h = await setup(t, method => {
    if (method === 'context/action-end') return { inputStopped: true };
    throw new Error('observation-required');
  });
  const badBegin = await h.bind('bad-begin', true);
  await assert.rejects(h.fixture.browser.action({ ...badBegin, query: { operation: 'click', ref, nodeId: 7 } }), /observation-required/);
  assert.equal(h.fixture.browser.actionToolsAvailable(h.sid, 'bad-begin'), false);
});

test('a typed policy refusal preserves the same task for an explicit legal action without replay', async t => {
  let clicks = 0;
  const h = await setup(t, (method, payload) => {
    if (method === 'context/action-begin') return { accepted: true };
    if (method === 'context/action-end') return { inputStopped: true };
    if (payload.query.operation === 'observe') return result(payload);
    assert.equal(payload.query.operation, 'click');
    if (payload.query.nodeId === 7) return { ...result(payload, 'requires-user'), policyReason: 'submit-control' };
    assert.equal(payload.query.nodeId, 8); ++clicks; return result(payload, 'applied');
  });
  const request = await h.bind('policy-refusal', true);
  await h.fixture.browser.action({ ...request, query: { operation: 'observe' } });
  const blocked = await h.fixture.browser.action({ ...request, query: { operation: 'click', ref, nodeId: 7 } });
  assert.equal(blocked.status, 'requires-user'); assert.equal(blocked.inputStopped, true);
  assert.equal(h.fixture.browser.actionToolsAvailable(h.sid, request.requestId), true);
  assert.equal(h.fixture.browser.actionExecutionEnded(h.sid, request.requestId), false);
  assert.equal(clicks, 0);
  assert.deepEqual(h.fixture.requests.filter(row => row.method === 'context/action').map(row => row.payload.query.operation), ['observe', 'click']);
  assert.equal(h.fixture.requests.filter(row => row.method === 'context/action-end').length, 0);
  const applied = await h.fixture.browser.action({ ...request, query: { operation: 'click', ref, nodeId: 8 } });
  assert.equal(applied.status, 'applied'); assert.equal(clicks, 1);
  assert.equal(h.fixture.requests.filter(row => row.method === 'context/action-begin').length, 1);
  for (const packet of h.fixture.requests.filter(row => row.method.startsWith('context/action') && row.method !== 'context/action-permission')) {
    assert.equal(packet.payload.sessionId, h.sid); assert.equal(packet.payload.requestId, request.requestId);
  }
});

test('a late policy refusal cannot revive an explicitly cancelled task', async t => {
  const denied = Promise.withResolvers<unknown>(), entered = Promise.withResolvers<void>();
  const h = await setup(t, (method, payload) => {
    if (method === 'context/action-begin') return { accepted: true };
    if (method === 'context/action-end') return { inputStopped: true };
    entered.resolve(); return denied.promise;
  });
  const lifetime = new AbortController(), request = await h.bind('cancelled-policy-refusal', true, lifetime.signal);
  const pending = h.fixture.browser.action({ ...request, query: { operation: 'click', ref, nodeId: 7 } });
  const rejected = assert.rejects(pending); await entered.promise; lifetime.abort(); await rejected;
  const packet = h.fixture.requests.find(row => row.method === 'context/action')!;
  denied.resolve({ ...result(packet.payload, 'requires-user'), policyReason: 'submit-control' }); await delay(10);
  assert.equal(h.fixture.browser.actionToolsAvailable(h.sid, request.requestId), false);
  assert.equal(h.fixture.browser.actionExecutionEnded(h.sid, request.requestId), true);
  assert.equal(h.fixture.requests.filter(row => row.method === 'context/action').length, 1);
  assert.equal(h.fixture.requests.filter(row => row.method === 'context/action-end').length, 1);
});

test('a policy refusal arriving after revocation is rejected without restoring the ended binding', async t => {
  const denied = Promise.withResolvers<unknown>(), entered = Promise.withResolvers<void>();
  const h = await setup(t, method => {
    if (method === 'context/action-begin') return { accepted: true };
    if (method === 'context/action-end') return { inputStopped: true };
    entered.resolve(); return denied.promise;
  });
  const request = await h.bind('revoked-policy-refusal', true);
  const pending = h.fixture.browser.action({ ...request, query: { operation: 'click', ref, nodeId: 7 } });
  const rejected = assert.rejects(pending, /canceled/); await entered.promise;
  assert.equal((await h.fixture.browser.actionPermission(h.surface.id, h.sid, 'revoke')).allowed, false);
  const packet = h.fixture.requests.find(row => row.method === 'context/action')!;
  denied.resolve({ ...result(packet.payload, 'requires-user'), policyReason: 'submit-control' }); await rejected;
  assert.equal(h.fixture.browser.actionToolsAvailable(h.sid, request.requestId), false);
  assert.equal(h.fixture.browser.actionExecutionEnded(h.sid, request.requestId), true);
  assert.equal(h.fixture.requests.filter(row => row.method === 'context/action-end').length, 1);
});

for (const inputStopped of [false, true])
test(`unknown action outcomes retire the task with inputStopped=${inputStopped}`, async t => {
  const h = await setup(t, (method, payload) => method === 'context/action-begin' ? { accepted: true }
    : method === 'context/action-end' ? { inputStopped: true }
    : { ...result(payload, 'unknown'), inputStopped, failureCode: 'kElementOffscreen' });
  const request = await h.bind(`unknown-policy-boundary-${inputStopped}`, true);
  const unknown = await h.fixture.browser.action({ ...request, query: { operation: 'click', ref, nodeId: 7 } });
  assert.equal(unknown.status, 'unknown'); assert.equal(unknown.failureCode, 'kElementOffscreen');
  assert.equal(h.fixture.browser.actionExecutionEnded(h.sid, request.requestId), true);
  assert.equal(h.fixture.browser.actionToolsAvailable(h.sid, request.requestId), false);
  assert.equal(h.fixture.requests.filter(row => row.method === 'context/action-end').length, 1);
});

test('policy refusal results require exact predispatch facts and never reclassify ordinary failures', () => {
  const request: BrowserActionRequest = { sessionId: 's', requestId: 'r', sourceId: 'A', documentId: 'd', signal: new AbortController().signal,
    query: { operation: 'click', ref, nodeId: 7 } };
  const value = { sourceId: 'A', documentId: 'd', url: 'https://example.test/', status: 'requires-user', policyReason: 'submit-control',
    ref: null, nodes: [], truncated: false, inputStopped: true, view: null };
  assert.deepEqual(parseActionResult(value, request, value.url), value);
  for (const operation of ['click', 'fill', 'select'] as const)
    assert.deepEqual(parseActionResult({ ...value, policyReason: 'sensitive-control' }, { ...request, query: { ...request.query, operation } }, value.url),
      { ...value, policyReason: 'sensitive-control' });
  for (const operation of ['observe', 'switch', 'scroll', 'fill', 'select'] as const)
    assert.throws(() => parseActionResult(value, { ...request, query: { ...request.query, operation } }, value.url));
  for (const change of [{ policyReason: undefined }, { policyReason: 'scope-mismatch' }, { policyReason: 'submit-control\n' },
    { inputStopped: false }, { truncated: true }, { ref }, { nodes: [{ node_id: 7 }] }, { view: { active: true, rootScroller: null } },
    { failureCode: 'kElementOffscreen' }, { sourceId: 'B' }, { documentId: 'other' }, { url: 'https://example.test/other' }, { extra: true }])
    assert.throws(() => parseActionResult({ ...value, ...change }, request, value.url));
  for (const status of ['observed', 'applied', 'not-applied', 'unknown', 'document-changed'])
    assert.throws(() => parseActionResult({ ...value, status }, request, value.url));
});

test('a confirmed no-op scroll keeps the request alive without replay', async t => {
  const h = await setup(t, (method, payload) => method === 'context/action-begin' ? { accepted: true }
    : method === 'context/action-end' ? { inputStopped: true }
    : { ...result(payload, 'not-applied'), failureCode: 'kScrollOffsetDidNotChange' });
  const request = await h.bind('known-scroll-noop', true);
  const current = { ...request, query: { operation: 'scroll', ref, direction: 'up', amount: 300 } } as const;
  const outcome = await h.fixture.browser.action(current);
  assert.equal(outcome.status, 'not-applied');
  assert.equal(outcome.failureCode, 'kScrollOffsetDidNotChange');
  assert.equal(h.fixture.browser.actionExecutionEnded(h.sid, request.requestId), false);
  assert.equal(h.fixture.requests.filter(row => row.method === 'context/action').length, 1);
  assert.equal(h.fixture.requests.filter(row => row.method === 'context/action-end').length, 0);
  assert.throws(() => parseActionResult({ ...outcome, inputStopped: false }, current, outcome.url));
  assert.throws(() => parseActionResult({ ...outcome, failureCode: 'kElementOffscreen' }, current, outcome.url));
  assert.throws(() => parseActionResult(outcome,
    { ...request, query: { operation: 'click', ref, nodeId: 7 } }, outcome.url));
});

for (const failureCode of ['kTargetNodeInteractionPointObscured', 'kTypeTargetChangedBeforeMouseDown'] as const)
test(`Native v30 preserves a pre-input fill refusal without replaying text (${failureCode})`, async t => {
  const h = await setup(t, (method, payload) => method === 'context/action-begin' ? { accepted: true }
    : method === 'context/action-end' ? { inputStopped: true }
    : payload.query.operation === 'fill'
      ? { ...result(payload, 'not-applied'), failureCode }
      : result(payload), 30);
  const request = await h.bind('obscured-fill-v30', true);
  assert.equal(h.fixture.browser.actionToolsAvailable(h.sid, request.requestId), true);
  const observed = await h.fixture.browser.action({ ...request, query: { operation: 'observe' } });
  assert.equal(observed.status, 'observed'); assert.ok(observed.ref);
  const outcome = await h.fixture.browser.action({ ...request,
    query: { operation: 'fill', ref: observed.ref, nodeId: 7, text: 'MX Master 3S' } });
  assert.equal(outcome.status, 'not-applied');
  assert.equal(outcome.failureCode, failureCode);
  assert.equal(outcome.inputStopped, true); assert.equal(outcome.ref, null); assert.deepEqual(outcome.nodes, []);
  assert.equal(h.fixture.browser.actionExecutionEnded(h.sid, request.requestId), false);
  assert.equal(h.fixture.browser.actionsAvailable(request), true);
  const refreshed = await h.fixture.browser.action({ ...request, query: { operation: 'observe' } });
  assert.equal(refreshed.status, 'observed'); assert.ok(refreshed.ref);
  const actions = h.fixture.requests.filter(row => row.method === 'context/action');
  assert.deepEqual(actions.map(row => row.payload.query.operation), ['observe', 'fill', 'observe']);
  assert.equal(actions.filter(row => row.payload.query.operation === 'fill').length, 1);
  assert.equal(actions[1]!.payload.query.text, 'MX Master 3S');
  for (const action of actions) {
    assert.equal(action.payload.sessionId, h.sid); assert.equal(action.payload.requestId, request.requestId);
    assert.equal(action.payload.document.documentId, request.documentId);
  }
  assert.equal(h.fixture.requests.filter(row => row.method === 'context/action-begin').length, 1);
  assert.equal(h.fixture.requests.filter(row => row.method === 'context/action-end').length, 0);
});

for (const [version, failureCode] of [[29, 'kTargetNodeInteractionPointObscured'],
  [29, 'kTypeTargetChangedBeforeMouseDown'], [30, 'kObservedTargetElementChanged'], [30, 'kElementOffscreen']] as const)
test(`Native v${version} does not accept an unproven fill refusal (${failureCode})`, async t => {
  const h = await setup(t, (method, payload) => method === 'context/action-begin' ? { accepted: true }
    : method === 'context/action-end' ? { inputStopped: true }
    : payload.query.operation === 'fill' ? { ...result(payload, 'not-applied'), failureCode } : result(payload), version);
  const request = await h.bind(`unproven-fill-v${version}`, true);
  assert.equal(h.fixture.browser.actionToolsAvailable(h.sid, request.requestId), true);
  const observed = await h.fixture.browser.action({ ...request, query: { operation: 'observe' } });
  assert.ok(observed.ref);
  await assert.rejects(h.fixture.browser.action({ ...request,
    query: { operation: 'fill', ref: observed.ref, nodeId: 7, text: 'MX Master 3S' } }), /网页操作结果无效/);
  assert.equal(h.fixture.browser.actionExecutionEnded(h.sid, request.requestId), true);
  assert.equal(h.fixture.browser.actionToolsAvailable(h.sid, request.requestId), false);
  await assert.rejects(h.fixture.browser.action({ ...request, query: { operation: 'observe' } }), /not-shared/);
  assert.deepEqual(h.fixture.requests.filter(row => row.method === 'context/action')
    .map(row => row.payload.query.operation), ['observe', 'fill']);
  assert.equal(h.fixture.requests.filter(row => row.method === 'context/action-end').length, 1);
});

test('same-document fill handoff refreshes read facts without changing the request or user permission', async t => {
  let navigate = () => {}, observations = 0, validRef: string | null = null, fills = 0, clicks = 0;
  const freshRef = '12345678-1234-1234-1234-123456789abd';
  const h = await setup(t, (method, payload) => {
    if (method === 'context/action-begin') return { accepted: true };
    if (method === 'context/action-end') return { inputStopped: true };
    const query = payload.query;
    if (query.operation === 'observe') {
      validRef = ++observations === 1 ? ref : freshRef; return { ...result(payload), ref: validRef };
    }
    if (query.ref !== validRef) throw new Error('observation-required');
    validRef = null;
    if (query.operation === 'fill') {
      assert.equal(++fills, 1); assert.equal(query.text, 'CSS Grid'); const identity = result(payload, 'document-changed'); navigate();
      return { ...identity, changeKind: 'same-document' };
    }
    assert.equal(query.operation, 'click'); ++clicks; return result(payload, 'applied');
  });
  const request = await h.bind('same-document-fill', true);
  navigate = () => h.fixture.navigate('A', { documentId: 'document-A', url: 'https://example.test/A?search=CSS+Grid', text: 'CURRENT SPA RESULT' });
  await h.fixture.browser.action({ ...request, query: { operation: 'observe' } });
  const permission = await h.fixture.browser.actionPermission(h.surface.id, h.sid, 'state');
  const changed = await h.fixture.browser.action({ ...request, query: { operation: 'fill', ref, nodeId: 7, text: 'CSS Grid' } });
  assert.equal(changed.status, 'document-changed'); assert.equal(changed.documentId, 'document-A'); assert.equal(changed.url, 'https://example.test/A');
  assert.equal(h.fixture.browser.actionNavigationPending(h.sid, request.requestId), true);
  const refreshed = await h.fixture.browser.refreshActionContext(request);
  assert.equal(refreshed?.sources[0]?.documentId, 'document-A'); assert.equal(refreshed?.sources[0]?.url, 'https://example.test/A?search=CSS+Grid');
  assert.equal(refreshed?.sources[0]?.text, 'CURRENT SPA RESULT');
  assert.deepEqual(await h.fixture.browser.actionPermission(h.surface.id, h.sid, 'state'), permission);
  await assert.rejects(h.fixture.browser.action({ ...request, query: { operation: 'click', ref, nodeId: 7 } }), /observation-required/);
  const observed = await h.fixture.browser.action({ ...request, query: { operation: 'observe' } }); assert.equal(observed.ref, freshRef);
  await h.fixture.browser.action({ ...request, query: { operation: 'click', ref: freshRef, nodeId: 7 } });
  assert.equal(fills, 1); assert.equal(clicks, 1);
  for (const packet of h.fixture.requests.filter(row => row.method === 'context/action')) {
    assert.equal(packet.payload.sessionId, h.sid); assert.equal(packet.payload.requestId, request.requestId);
  }
});

test('explicit fragment navigation refreshes the same request only for the browser-confirmed URL', async t => {
  for (const exact of [true, false]) {
    const destination = 'https://example.test/A#part';
    let navigate = () => {}, navigationCalls = 0;
    const h = await setup(t, (method, payload) => {
      if (method === 'context/action-begin') return { accepted: true };
      if (method === 'context/action-end') return { inputStopped: true };
      if (payload.query.operation === 'observe') return result(payload);
      assert.equal(payload.query.operation, 'navigate');
      assert.equal(payload.query.url, destination);
      ++navigationCalls;
      const previous = result(payload, 'document-changed');
      navigate();
      return { ...previous, changeKind: 'same-document' };
    });
    const request = await h.bind('explicit-fragment', true);
    navigate = () => h.fixture.navigate('A', {
      documentId: 'document-A', url: exact ? destination : 'https://example.test/A#other',
    });
    await h.fixture.browser.action({ ...request, query: { operation: 'observe' } });
    const action = h.fixture.browser.action({ ...request, query: { operation: 'navigate', url: destination } });
    if (exact) {
      assert.equal((await action).changeKind, 'same-document');
      const refreshed = await h.fixture.browser.refreshActionContext(request);
      assert.equal(refreshed?.sources[0]?.documentId, request.documentId);
      assert.equal(refreshed?.sources[0]?.url, destination);
    } else {
      await assert.rejects(action, /stale-document/);
      assert.equal(h.fixture.browser.actionNavigationPending(h.sid, request.requestId), false);
    }
    assert.equal(navigationCalls, 1);
  }
});

test('reload and history require current Native support and preserve exact document identity', async t => {
  const old = await setup(t, () => { throw new Error('Old Native received a history action'); }, 22);
  const legacy = await old.bind('old-reload', true);
  assert.equal(old.fixture.browser.actionHistoryAvailable(old.sid, legacy.requestId), false);
  await assert.rejects(old.fixture.browser.action({ ...legacy, query: { operation: 'reload' } }), /unavailable/);

  let reload = () => {};
  const h = await setup(t, (method, payload) => {
    if (method === 'context/action-begin') return { accepted: true };
    if (method === 'context/action-end') return { inputStopped: true };
    const query = payload.query;
    if (query.operation === 'observe') return result(payload);
    if (query.operation === 'traverse-history') {
      assert.deepEqual(query, { operation: 'traverse-history', delta: 0 });
      return result(payload, 'applied');
    }
    assert.deepEqual(query, { operation: 'reload' });
    const previous = result(payload, 'document-changed');
    reload();
    return { ...previous, changeKind: 'new-document' };
  }, 23);
  const request = await h.bind('history-v23', true);
  assert.equal(h.fixture.browser.actionHistoryAvailable(h.sid, request.requestId), true);
  reload = () => h.fixture.navigate('A', { documentId: 'reloaded-A', url: 'https://example.test/A' });
  await h.fixture.browser.action({ ...request, query: { operation: 'observe' } });
  assert.equal((await h.fixture.browser.action({
    ...request, query: { operation: 'traverse-history', delta: 0 },
  })).status, 'applied');
  assert.equal(h.fixture.browser.actionNavigationPending(h.sid, request.requestId), false);
  assert.equal((await h.fixture.browser.action({ ...request, query: { operation: 'reload' } })).changeKind, 'new-document');
  const refreshed = await h.fixture.browser.refreshActionContext(request);
  assert.equal(refreshed?.sources[0]?.documentId, 'reloaded-A');
  assert.equal(refreshed?.sources[0]?.url, 'https://example.test/A');
});

test('a same-document event after fill completion waits for the real ACK before refreshing the original request', async t => {
  const h = await setup(t, (method, payload) => method === 'context/action-begin' ? { accepted: true }
    : method === 'context/action-end' ? { inputStopped: true }
    : result(payload, payload.query.operation === 'observe' ? 'observed' : 'applied'));
  const request = await h.bind('debounced-same-document', true);
  await h.fixture.browser.action({ ...request, query: { operation: 'observe' } });
  assert.equal((await h.fixture.browser.action({ ...request, query: { operation: 'fill', ref, nodeId: 7, text: 'CSS Grid' } })).status, 'applied');
  const oldDocument = h.state.document!;
  const newDocument = { ...oldDocument, url: 'https://example.test/A?search=CSS+Grid' };
  h.fixture.navigate('A', { documentId: 'document-A', url: newDocument.url, text: 'DEBOUNCED SPA RESULT' });
  const notify = (phase: 'pending' | 'ready') => contextChange(h, request.requestId, phase);
  notify('pending'); assert.equal(h.fixture.browser.actionNavigationPending(h.sid, request.requestId), true);
  const pins = h.fixture.requests.filter(row => row.method === 'context/pins').length;
  let settled = false; const refreshing = h.fixture.browser.refreshActionContext(request).finally(() => { settled = true; });
  await Promise.resolve(); assert.equal(settled, false);
  assert.equal(h.fixture.requests.filter(row => row.method === 'context/pins').length, pins, 'no grant renewal before the physical stop ACK');
  notify('ready');
  const refreshed = await refreshing;
  assert.equal(refreshed?.sources[0]?.url, newDocument.url); assert.equal(refreshed?.sources[0]?.text, 'DEBOUNCED SPA RESULT');
  assert.equal(refreshed?.sources[0]?.documentId, oldDocument.documentId);
  assert.equal(h.fixture.browser.actionExecutionEnded(h.sid, request.requestId), false);
  assert.deepEqual(h.fixture.requests.filter(row => row.method === 'context/action').map(row => row.payload.query.operation), ['observe', 'fill']);
});

async function lateChange(t: import('node:test').TestContext) {
  const h = await setup(t, (method, payload) => method === 'context/action-begin' ? { accepted: true }
    : method === 'context/action-end' ? { inputStopped: true }
    : result(payload, payload.query.operation === 'observe' ? 'observed' : 'applied'));
  const stop = new AbortController(), request = await h.bind('late-url-boundary', true, stop.signal);
  await h.fixture.browser.action({ ...request, query: { operation: 'observe' } });
  await h.fixture.browser.action({ ...request, query: { operation: 'fill', ref, nodeId: 7, text: 'CSS Grid' } });
  h.fixture.navigate('A', { documentId: 'document-A', url: 'https://example.test/A?q=Grid', text: 'CURRENT GRID' });
  return { h, request, stop };
}

for (const boundary of ['turn cancellation', 'surface closed', 'channel lost', 'permission revoked', 'retired'] as const)
test(`pending same-document ACK fails closed on ${boundary} and a late ready cannot revive it`, async t => {
  const { h, request, stop } = await lateChange(t);
  contextChange(h, request.requestId, 'pending');
  const refreshing = h.fixture.browser.refreshActionContext(request), rejected = assert.rejects(refreshing);
  const pins = h.fixture.requests.filter(row => row.method === 'context/pins').length;
  if (boundary === 'turn cancellation') stop.abort();
  else if (boundary === 'surface closed') h.fixture.closeSurface(h.surface.id);
  else if (boundary === 'channel lost') h.fixture.input.destroy();
  else if (boundary === 'permission revoked') await h.fixture.browser.actionPermission(h.surface.id, h.sid, 'revoke');
  else contextChange(h, request.requestId, 'retired', { newDocument: null });
  await rejected;
  if (boundary !== 'channel lost') contextChange(h, request.requestId, 'ready');
  assert.equal(h.fixture.browser.actionToolsAvailable(h.sid, request.requestId), false);
  assert.equal(h.fixture.requests.filter(row => row.method === 'context/pins').length, pins);
  assert.deepEqual(h.fixture.requests.filter(row => row.method === 'context/action').map(row => row.payload.query.operation), ['observe', 'fill']);
});

for (const boundary of ['permission epoch', 'session', 'old URL', 'physical document', 'origin', 'invalid phase'] as const)
test(`same-document event rejects a mismatched ${boundary} without widening authority`, async t => {
  const { h, request } = await lateChange(t), old = h.state.document!;
  const changed = { ...old, url: 'https://example.test/A?q=Grid' };
  const override = boundary === 'permission epoch' ? { permissionRevision: 2 }
    : boundary === 'session' ? { sessionId: 'other-session' }
    : boundary === 'old URL' ? { oldDocument: { ...old, url: `${old.url}?old=wrong` } }
    : boundary === 'physical document' ? { newDocument: { ...changed, documentId: 'different-document' } }
    : boundary === 'origin' ? { newDocument: { ...changed, url: 'https://other.test/A' } }
    : { phase: 'applied' };
  contextChange(h, request.requestId, 'ready', override);
  assert.equal(h.fixture.browser.actionToolsAvailable(h.sid, request.requestId), false);
  assert.equal(h.fixture.browser.actionNavigationPending(h.sid, request.requestId), false);
  assert.deepEqual(h.fixture.requests.filter(row => row.method === 'context/action').map(row => row.payload.query.operation), ['observe', 'fill']);
});

test('successive same-document events coalesce before ACK, reject stale proposals and retain only freshly captured facts', async t => {
  const { h, request } = await lateChange(t);
  contextChange(h, request.requestId, 'pending');
  await assert.rejects(h.fixture.browser.action({ ...request, query: { operation: 'click', ref, nodeId: 7 } }), /stale-document/);
  assert.equal(h.fixture.browser.actionExecutionEnded(h.sid, request.requestId), false, 'a trusted delayed event only rejects the old proposal');
  const refreshing = h.fixture.browser.refreshActionContext(request);
  h.fixture.navigate('A', { documentId: 'document-A', url: 'https://example.test/A?q=Grid+Layout', text: 'LATEST GRID LAYOUT' });
  contextChange(h, request.requestId, 'pending'); contextChange(h, request.requestId, 'ready');
  const fresh = await refreshing;
  assert.equal(fresh?.sources[0]?.text, 'LATEST GRID LAYOUT'); assert.equal(fresh?.sources[0]?.url, 'https://example.test/A?q=Grid+Layout');
  assert.equal(h.fixture.requests.filter(row => row.method === 'context/action').length, 2, 'no action replay while refreshing');
});

test('another same-document change during capture fails atomically rather than accepting late read evidence', async t => {
  const { h, request } = await lateChange(t);
  contextChange(h, request.requestId, 'ready');
  const gate = h.fixture.pauseNextRead('A'); t.after(gate.resume);
  const refreshing = h.fixture.browser.refreshActionContext(request), rejected = assert.rejects(refreshing);
  await gate.entered;
  h.fixture.navigate('A', { documentId: 'document-A', url: 'https://example.test/A?q=Other', text: 'NOT THE CAPTURED RESULT' });
  contextChange(h, request.requestId, 'ready'); gate.resume();
  await rejected;
  assert.equal(h.fixture.browser.actionExecutionEnded(h.sid, request.requestId), true);
  assert.equal(h.fixture.requests.filter(row => row.method === 'context/action-begin').length, 1, 'no reopen after a torn capture');
});

test('document-changed requires the exact Native transition kind and physical-stop fact', () => {
  const request: BrowserActionRequest = { sessionId: 's', requestId: 'r', sourceId: 'A', documentId: 'd', signal: new AbortController().signal,
    query: { operation: 'fill', ref, nodeId: 7, text: 'Grid' } };
  const value = { sourceId: 'A', documentId: 'd', url: 'https://example.test/', status: 'document-changed', changeKind: 'same-document',
    ref: null, nodes: [], truncated: false, inputStopped: true, view: null };
  assert.deepEqual(parseActionResult(value, request, value.url), value);
  for (const change of [{ changeKind: undefined }, { changeKind: 'url-changed' }, { inputStopped: false }, { truncated: true },
    { failureCode: 'kElementOffscreen' }, { policyReason: 'submit-control' }, { status: 'applied' }])
    assert.throws(() => parseActionResult({ ...value, ...change }, request, value.url));
  assert.throws(() => parseActionResult(value, { ...request, query: { operation: 'observe' } }, value.url));
});

test('click open receipts require both the exact new tab and a same-origin requested URL', () => {
  const request: BrowserActionRequest = { sessionId: 's', requestId: 'r', sourceId: 'A', documentId: 'd',
    signal: new AbortController().signal, query: { operation: 'click', ref, nodeId: 7 } };
  const base = { sourceId: 'A', documentId: 'd', url: 'https://example.test/A', status: 'applied',
    ref: null, nodes: [], truncated: false, inputStopped: true, view: null };
  const valid = { ...base, createdTabId: 'work-tab', createdTabUrl: 'https://example.test/child' };
  assert.deepEqual(parseActionResult(valid, request, base.url, true), valid);
  assert.throws(() => parseActionResult(valid, request, base.url));
  assert.deepEqual(parseActionResult(base, request, base.url, true), base);
  for (const patch of [{ createdTabUrl: undefined }, { createdTabId: undefined }, { createdTabId: 'A' },
    { createdTabUrl: 'https://unrelated.test/child' }, { createdTabUrl: 'https://name@example.test/child' },
    { createdTabUrl: 'about:blank' }, { status: 'unknown' }, { inputStopped: false }]) {
    assert.throws(() => parseActionResult({ ...valid, ...patch }, request, base.url, true));
  }
  for (const query of [{ ...request.query, button: 'right' as const }, { operation: 'observe' as const },
    { operation: 'open-tab' as const, url: valid.createdTabUrl }]) {
    assert.throws(() => parseActionResult(valid, { ...request, query }, base.url, true));
  }
});

test('explicit fragment navigation accepts a verified same-document handoff only for the same URL base', () => {
  const url = 'https://example.test/page?q=1#foo';
  const request: BrowserActionRequest = { sessionId: 's', requestId: 'r', sourceId: 'A', documentId: 'd',
    signal: new AbortController().signal, query: { operation: 'navigate', url } };
  const result = { sourceId: 'A', documentId: 'd', url, status: 'document-changed', changeKind: 'same-document',
    ref: null, nodes: [], truncated: false, inputStopped: true, view: null };
  for (const destination of [url, 'https://example.test/page?q=1#bar', 'https://example.test/page?q=1#']) {
    assert.deepEqual(parseActionResult(result, { ...request, query: { operation: 'navigate', url: destination } }, url), result);
  }
  for (const destination of ['https://example.test/other#foo', 'https://example.test/page?q=2#bar',
    'https://unrelated.test/page?q=1#bar', 'https://name@example.test/page?q=1#bar', 'https://example.test/page?q=1']) {
    assert.throws(() => parseActionResult(result, { ...request, query: { operation: 'navigate', url: destination } }, url));
  }
  const removal = { ...result, changeKind: 'new-document' };
  assert.deepEqual(parseActionResult(removal,
    { ...request, query: { operation: 'navigate', url: 'https://example.test/page?q=1' } }, url), removal);
});

for (const version of [21, 22]) {
  test(`Native v${version} binds only a supported click receipt to the issuing request`, async t => {
    const url = 'https://example.test/child';
    const h = await setup(t, (method, payload) => {
      if (method === 'context/action-begin') return { accepted: true };
      if (method === 'context/action-end') return { inputStopped: true };
      assert.equal(method, 'context/action');
      if (payload.query.operation === 'observe') return result(payload);
      assert.equal(payload.query.operation, 'click');
      h.fixture.addTab({ tabId: 'work', url, creation: { kind: 'assistant-task', userInitiated: false,
        sourceTabId: 'A', sourceSessionId: h.sid } });
      return { ...result(payload, 'applied'), createdTabId: 'work', createdTabUrl: url };
    }, version);
    h.fixture.addTab({ tabId: 'decoy', url });
    const request = await h.bind('click-request', true);
    await h.fixture.browser.action({ ...request, query: { operation: 'observe' } });
    const clicked = h.fixture.browser.action({ ...request, query: { operation: 'click', ref, nodeId: 7 } });
    if (version === 21) {
      await assert.rejects(clicked, /网页操作结果无效/);
      assert.equal(await h.fixture.browser.resolveCreatedActionDocument(request, 'work'), undefined);
      return;
    }
    assert.equal((await clicked).createdTabId, 'work');
    assert.equal((await h.fixture.browser.resolveCreatedActionDocument(request, 'work'))?.url, url);
    assert.equal(await h.fixture.browser.resolveCreatedActionDocument(request, 'decoy'), undefined);
    const next = await h.bind('another-request', true);
    assert.equal(await h.fixture.browser.resolveCreatedActionDocument(next, 'work'), undefined);
    const state = await h.fixture.browser.state(h.surface.id);
    assert.equal(state.activeTabId, 'A');
    assert.deepEqual(state.sharedTabs.map(tab => tab.tabId), ['A']);
    await h.fixture.browser.endActions(h.sid, request.requestId);
    assert.equal(await h.fixture.browser.resolveCreatedActionDocument(request, 'work'), undefined);
  });
}

for (const transition of ['first commit', 'first commit from blank', 'close', 'redirect', 'retire', 'load timeout'] as const) {
  test(`first observation of a click-created tab: ${transition}`, async t => {
    const url = 'https://example.test/child';
    const h = await setup(t, (method, payload) => {
      if (method === 'context/action-begin') return { accepted: true };
      if (method === 'context/action-end') return { inputStopped: true };
      assert.equal(method, 'context/action');
      if (payload.query.operation === 'observe') return { ...result(payload), sourceId: payload.document.tabId };
      assert.equal(payload.query.operation, 'click');
      h.fixture.addTab({ tabId: 'work', url: transition === 'first commit from blank' ? 'about:blank' : url,
        documentId: null, creation: { kind: 'assistant-task', userInitiated: false, sourceTabId: 'A', sourceSessionId: h.sid } });
      return { ...result(payload, 'applied'), createdTabId: 'work', createdTabUrl: url };
    });
    const request = await h.bind('observe-loading-tab', true);
    await h.fixture.browser.action({ ...request, query: { operation: 'observe' } });
    const click = await h.fixture.browser.action({ ...request, query: { operation: 'click', ref, nodeId: 7 } });
    assert.equal(click.createdTabId, 'work');
    const resolving = h.fixture.browser.resolveCreatedActionDocument(request, 'work');
    // The surface refresh is queued behind the first lookup. Keep the document
    // pending through that lookup, independent of CPU or model speed.
    await h.fixture.browser.state(h.surface.id, h.signal);
    if (transition === 'load timeout') {
      await assert.rejects(resolving, /新标签页仍没有可读取的文档/);
      return;
    }
    if (transition === 'retire') {
      const rejected = assert.rejects(resolving, { code: 'canceled' });
      await h.fixture.browser.endActions(h.sid, request.requestId);
      await rejected;
      h.fixture.navigate('work', { url, documentId: 'first-child-document' });
      assert.equal(await h.fixture.browser.resolveCreatedActionDocument(request, 'work'), undefined);
      return;
    }
    if (transition === 'close' || transition === 'redirect') {
      if (transition === 'close') h.fixture.closeTab('work');
      else h.fixture.navigate('work', { url: 'https://example.test/other' });
      assert.equal(await resolving, undefined);
      return;
    }
    h.fixture.navigate('work', { url, documentId: 'first-child-document' });
    const document = await resolving;
    assert.equal(document?.documentId, 'first-child-document');
    assert.equal(document.url, url);
    const observation = await h.fixture.browser.action({ ...request, sourceId: 'work', documentId: document.documentId,
      query: { operation: 'observe' } });
    assert.equal(observation.sourceId, 'work');
    assert.equal(observation.status, 'observed');
  });
}

test('an approved submission cannot turn its reply into a click-created tab grant', async t => {
  const h = await setup(t, (method, payload) => {
    if (method === 'context/action-begin') return { accepted: true };
    if (method === 'context/action-end') return { inputStopped: true };
    assert.equal(payload.query.operation, 'approved-submit');
    return { ...result(payload, 'applied'), createdTabId: 'work', createdTabUrl: 'https://example.test/child' };
  }, 22);
  const request = await h.bind('approved-submission', true);
  await assert.rejects(h.fixture.browser.submitApproved({ ...request, query: { operation: 'click', ref, nodeId: 7 } },
    ref, 'submit-call'), /网页操作结果无效/);
  const sent = h.fixture.requests.filter(row => row.method === 'context/action');
  assert.deepEqual(sent.map(row => row.payload.query.operation), ['approved-submit']);
  assert.equal(h.fixture.browser.actionExecutionEnded(h.sid, request.requestId), true);
  assert.equal(await h.fixture.browser.resolveCreatedActionDocument(request, 'work'), undefined);
});

test('a click receipt arriving after cancellation cannot revive the task tab', async t => {
  const entered = Promise.withResolvers<Record<string, any>>();
  const reply = Promise.withResolvers<unknown>();
  t.after(() => reply.resolve({}));
  const h = await setup(t, (method, payload) => {
    if (method === 'context/action-begin') return { accepted: true };
    if (method === 'context/action-end') return { inputStopped: true };
    assert.equal(payload.query.operation, 'click');
    entered.resolve(payload);
    return reply.promise;
  }, 22);
  const cancel = new AbortController();
  const request = await h.bind('cancelled-popup-click', true, cancel.signal);
  const pending = h.fixture.browser.action({ ...request, query: { operation: 'click', ref, nodeId: 7 } });
  const rejected = assert.rejects(pending);
  const payload = await entered.promise;
  cancel.abort();
  await rejected;
  const url = 'https://example.test/child';
  h.fixture.addTab({ tabId: 'work', url, creation: { kind: 'assistant-task', userInitiated: false,
    sourceTabId: 'A', sourceSessionId: h.sid } });
  reply.resolve({ ...result(payload, 'applied'), createdTabId: 'work', createdTabUrl: url });
  assert.deepEqual((await h.fixture.browser.state(h.surface.id)).sharedTabs.map(tab => tab.tabId), ['A']);
  assert.equal(await h.fixture.browser.resolveCreatedActionDocument({ ...request, signal: h.signal }, 'work'), undefined);
  assert.equal(h.fixture.requests.filter(row => row.method === 'context/action').length, 1);
  assert.equal(h.fixture.requests.filter(row => row.method === 'context/action-end').length, 1);
});

test('action results cannot silently change their source, document or stop fact', () => {
  const request: BrowserActionRequest = { sessionId: 's', requestId: 'r', sourceId: 'A', documentId: 'd', signal: AbortSignal.timeout(1000), query: { operation: 'observe' } };
  const value = { sourceId: 'A', documentId: 'd', url: 'https://example.test/', status: 'observed', ref, nodes: [], truncated: false, inputStopped: true,
    view: { active: true, rootScroller: { x: 0, y: 600, width: 900, height: 800, scrollWidth: 900, scrollHeight: 3000 } } };
  assert.equal(parseActionResult(value, request, value.url).ref, ref);
  assert.equal(parseActionResult(value, request, value.url).view?.rootScroller?.y, 600);
  for (const change of [{ sourceId: 'B' }, { documentId: 'other' }, { inputStopped: false }, { ref: null }, { extra: 'hidden' },
    { view: null }, { view: { active: 'yes', rootScroller: null } }, { view: { active: true, rootScroller: { ...value.view.rootScroller, y: NaN } } },
    { nodes: [{ in_viewport: 'yes' }] }]) assert.throws(() => parseActionResult({ ...value, ...change }, request, value.url));
  const switching = { ...request, query: { operation: 'switch' as const } }, applied = { ...value, status: 'applied', ref: null, nodes: [], view: { active: true, rootScroller: null } };
  assert.equal(parseActionResult(applied, switching, value.url).view?.active, true);
  for (const change of [{ view: null }, { view: { active: false, rootScroller: null } }, { ref }, { nodes: [{ node_id: 1 }] }, { inputStopped: false }])
    assert.throws(() => parseActionResult({ ...applied, ...change }, switching, value.url));
});

test('observed field values preserve empty/unknown and reject unbound or incomplete lies', () => {
  const request: BrowserActionRequest = { sessionId: 's', requestId: 'r', sourceId: 'A', documentId: 'd', signal: AbortSignal.timeout(1000), query: { operation: 'observe' } };
  const value = { sourceId: 'A', documentId: 'd', url: 'https://example.test/', status: 'observed', ref,
    nodes: [], truncated: false, inputStopped: true, view: { active: true, rootScroller: null } };
  const parse = (node: Record<string, unknown>) => parseActionResult({ ...value, nodes: [node] }, request, value.url).nodes[0];
  const control = { node_id: 7, form_control_type: 10 };
  assert.equal(parse(control).field_value, undefined); // Old Native stays compatible.
  assert.equal(parse({ ...control, field_value: '' }).field_value, '');
  assert.equal(parse({ ...control, field_value: '已有值' }).field_value, '已有值');
  assert.equal(parse({ ...control, field_value: '[REDACTED]', field_value_incomplete: true }).field_value_incomplete, true);
  for (const node of [
    { ...control, field_value: null }, { ...control, field_value: 2 },
    { field_value: 'unbound' }, { ...control, node_id: 0, field_value: '' },
    { ...control, form_control_type: 6, field_value: 'password' },
    { ...control, form_control_type: '10', field_value: 'untyped' },
    { ...control, form_control_type: 2, field_value: 'on' },
    { ...control, is_sensitive_control: true, field_value: 'secret' },
    { ...control, field_value: '中'.repeat(683) },
    { ...control, field_value_incomplete: true },
    { ...control, field_value: '', field_value_incomplete: 'yes' },
  ]) assert.throws(() => parse(node), /网页操作结果无效/);
});


test('range constraints keep native units, step any, and reject unbound or invalid facts', () => {
  const request: BrowserActionRequest = { sessionId: 's', requestId: 'r', sourceId: 'A', documentId: 'd', signal: AbortSignal.timeout(1000), query: { operation: 'observe' } };
  const value = { sourceId: 'A', documentId: 'd', url: 'https://example.test/', status: 'observed', ref,
    nodes: [], truncated: false, inputStopped: true, view: { active: true, rootScroller: null } };
  const constraints = { min: -10, max: 225, step_base: -10, step: 0.5 };
  const node = { node_id: 7, form_control_type: 28, range_constraints: constraints };
  const parse = (item: Record<string, unknown>) => parseActionResult({ ...value, nodes: [item] }, request, value.url).nodes[0]!;
  assert.deepEqual(parse(node).range_constraints, constraints);
  assert.equal(parse({ node_id: 7, form_control_type: 28 }).range_constraints, undefined);
  assert.deepEqual(parse({ ...node, range_constraints: { ...constraints, step: null } }).range_constraints, { ...constraints, step: null });
  for (const change of [{ node_id: 0 }, { form_control_type: 10 }, { is_sensitive_control: true },
    { range_constraints: null }, { range_constraints: [] },
    ...[{ min: NaN }, { max: Infinity }, { step_base: -Infinity }, { min: 226 }, { step: 0 }, { step: -1 },
      { step: 'any' }, { step: undefined }, { extra: 1 }].map(fields => ({ range_constraints: { ...constraints, ...fields } })),
  ]) assert.throws(() => parse({ ...node, ...change }), /网页操作结果无效/);
});

test('select options keep presence and reject malformed or cross-control facts', () => {
  const request: BrowserActionRequest = { sessionId: 's', requestId: 'r', sourceId: 'A', documentId: 'd', signal: AbortSignal.timeout(1000), query: { operation: 'observe' } };
  const value = { sourceId: 'A', documentId: 'd', url: 'https://example.test/', status: 'observed', ref,
    nodes: [], truncated: false, inputStopped: true, view: { active: true, rootScroller: null } };
  const option = { value: '', text: 'Empty', is_selected: false, is_disabled: false };
  const node = { node_id: 7, form_control_type: 12, select_options: [option, { text: 'Unknown value' }], options_incomplete: false };
  const parse = (item: Record<string, unknown>) => parseActionResult({ ...value, nodes: [item] }, request, value.url).nodes[0]!;
  assert.deepEqual(parse(node).select_options, node.select_options);
  assert.equal(parse({ node_id: 7, form_control_type: 12 }).select_options, undefined);
  assert.equal(parse({ ...node, options_incomplete: true }).options_incomplete, true);
  for (const change of [{ node_id: undefined }, { form_control_type: 10 }, { is_sensitive_control: true },
    { options_incomplete: undefined }, { options_incomplete: 'false' }, { select_options: Array(65).fill(option) },
    ...[null, [], { value: null }, { value: '中'.repeat(683) }, { text: 1 }, { is_disabled: 0 },
      { value_incomplete: true }, { value: '', value_incomplete: 'yes' }, { value: '', label: 'unverified' }]
      .map(option => ({ select_options: [option] }))]) assert.throws(() => parse({ ...node, ...change }), /网页操作结果无效/);
  assert.throws(() => parse({ node_id: 7, options_incomplete: true }), /网页操作结果无效/);
});


test('native owner facts and date/range values retain strict result validation', () => {
  const request = { sourceId: 'A', documentId: 'document-A', query: { operation: 'observe' } } as BrowserActionRequest;
  const value = { sourceId: 'A', documentId: 'document-A', url: 'https://fixture.test/', status: 'observed', ref,
    nodes: [] as Record<string, unknown>[], truncated: false, inputStopped: true, view: { active: true, rootScroller: null } };
  const parse = (node: Record<string, unknown>) => parseActionResult({ ...value, nodes: [node] }, request, value.url).nodes[0]!;
  for (const owner of [undefined, false, true]) {
    const node = { node_id: 7, form_control_type: 17, ...(owner === undefined ? {} : { has_form_owner: owner }) };
    assert.equal(parse(node).has_form_owner, owner);
  }
  for (const has_form_owner of ['false', 0, null]) assert.throws(() => parse({ node_id: 7, form_control_type: 17, has_form_owner }));
  for (const form_control_type of [23, 28]) {
    assert.equal(parse({ node_id: 7, form_control_type, field_value: '37.5' }).field_value, '37.5');
    assert.throws(() => parse({ node_id: 7, form_control_type, field_value: 'private', is_sensitive_control: true }));
  }
});



test('owned drag preserves both exact endpoint ids and a pre-dispatch refusal does not retire the request', async t => {
  let refuse = true;
  const h = await setup(t, (method, payload) => {
    if (method === 'context/action-begin') return { accepted: true };
    if (method === 'context/action-end') return { inputStopped: true };
    if (payload.query.operation === 'drag' && refuse) { refuse = false; throw new Error('invalid-target'); }
    return result(payload, payload.query.operation === 'observe' ? 'observed' : 'applied');
  });
  const request = await h.bind('drag-bound', true);
  const query = { operation: 'drag' as const, ref, nodeId: 71, toNodeId: 92 };
  await assert.rejects(h.fixture.browser.action({ ...request, query }), /invalid-target/);
  assert.equal(h.fixture.requests.filter(row => row.method === 'context/action-end').length, 0);
  await h.fixture.browser.action({ ...request, query: { operation: 'observe' } });
  assert.equal((await h.fixture.browser.action({ ...request, query })).status, 'applied');
  const actions = h.fixture.requests.filter(row => row.method === 'context/action');
  assert.deepEqual(actions.map(row => row.payload.query), [query, { operation: 'observe', offscreenLinkHints: true }, query]);
  for (const row of actions) {
    assert.equal(row.payload.document.tabId, 'A');
    assert.equal(row.payload.document.documentId, 'document-A');
    assert.equal(row.payload.requestId, request.requestId);
  }
});

test('an uncertain owned drag retires the request and is not automatically replayed', async t => {
  const h = await setup(t, (method, payload) => method === 'context/action-begin' ? { accepted: true }
    : method === 'context/action-end' ? { inputStopped: true }
    : { ...result(payload, 'unknown'), failureCode: 'kDragAndReleaseUpSuppressed' });
  const request = await h.bind('drag-uncertain', true);
  const query = { operation: 'drag' as const, ref, nodeId: 71, toNodeId: 92 };
  assert.equal((await h.fixture.browser.action({ ...request, query })).status, 'unknown');
  await assert.rejects(h.fixture.browser.action({ ...request, query }), /not-shared/);
  assert.equal(h.fixture.requests.filter(row => row.method === 'context/action').length, 1);
  assert.equal(h.fixture.requests.filter(row => row.method === 'context/action-end').length, 1);
});


test('drag endpoint candidates are optional, positive and bound to public viewport nodes', () => {
  const request: BrowserActionRequest = { sessionId: 's', requestId: 'r', sourceId: 'A', documentId: 'd', signal: AbortSignal.timeout(1000), query: { operation: 'observe' } };
  const value = { sourceId: 'A', documentId: 'd', url: 'https://example.test/', status: 'observed', ref, nodes: [], truncated: false, inputStopped: true, view: { active: true, rootScroller: null } };
  const node = { node_id: 7, kind: 2, in_viewport: true, drag_endpoint_candidate: true };
  const parse = (item: Record<string, unknown>) => parseActionResult({ ...value, nodes: [item] }, request, value.url).nodes[0]!;
  assert.equal(parse(node).drag_endpoint_candidate, true);
  assert.equal(parse({ node_id: 8, kind: 20, text: 'Apple' }).drag_endpoint_candidate, undefined);
  for (const change of [{ drag_endpoint_candidate: 'true' }, { drag_endpoint_candidate: false }, { drag_endpoint_candidate: null },
    { node_id: 0 }, { node_id: undefined }, { kind: undefined }, { kind: '2' }, ...[0, 1, 3, 20].map(kind => ({ kind })),
    { in_viewport: false }, { is_sensitive_control: true }, { is_disabled: true }, { form_control_type: 28 }])
    assert.throws(() => parse({ ...node, ...change }), /网页操作结果无效/);
});

test('the optional blank target declaration belongs to its exact link', () => {
  const request: BrowserActionRequest = { sessionId: 's', requestId: 'r', sourceId: 'A', documentId: 'd', signal: AbortSignal.timeout(1000), query: { operation: 'observe' } };
  const value = { sourceId: 'A', documentId: 'd', url: 'https://example.test/', status: 'observed', ref, nodes: [], truncated: false, inputStopped: true, view: { active: true, rootScroller: null } };
  const anchor = { kind: 22, node_id: 7, click_target_node_id: 7, text: 'https://example.test/child' };
  const parse = (node: Record<string, unknown>) => parseActionResult({ ...value, nodes: [node] }, request, value.url).nodes[0];
  assert.deepEqual(parse(anchor), anchor);
  const declared = { ...anchor, link_target_blank: true };
  assert.deepEqual(parse(declared), declared);
  for (const change of [{ link_target_blank: 'true' }, { kind: 20 }, { click_target_node_id: 8 },
    { node_id: 0, click_target_node_id: 0 }, { text: undefined }, { is_sensitive_control: true }]) {
    assert.throws(() => parse({ ...declared, ...change }), /网页操作结果无效/);
  }
});


test('link URL completeness is a strict optional native fact on its exact anchor', () => {
  const request: BrowserActionRequest = { sessionId: 's', requestId: 'r', sourceId: 'A', documentId: 'd', signal: AbortSignal.timeout(1000), query: { operation: 'observe' } };
  const value = { sourceId: 'A', documentId: 'd', url: 'https://example.test/', status: 'observed', ref, nodes: [], truncated: false, inputStopped: true, view: { active: true, rootScroller: null } };
  const anchor = { node_id: 7, click_target_node_id: 7, kind: 22, text: 'https://example.test/reading' };
  const parse = (node: Record<string, unknown>) => parseActionResult({ ...value, nodes: [node] }, request, value.url).nodes[0]!;
  assert.equal(parse(anchor).link_url_complete, undefined, 'legacy observations provide no completeness proof');
  assert.equal(parse({ ...anchor, link_url_complete: false }).link_url_complete, false);
  assert.equal(parse({ ...anchor, text: 'not-an-exact-address', link_url_complete: false }).link_url_complete, false);
  assert.equal(parse({ ...anchor, link_url_complete: true }).link_url_complete, true);
  assert.equal(parse({ ...anchor, text: 'https://other.test/reading', link_url_complete: true }).link_url_complete, true,
    'completeness is a fact, not permission to navigate across origins');
  for (const change of [{ link_url_complete: 'true' }, { link_url_complete: null }, { link_url_complete: 1 },
    { kind: 20 }, { click_target_node_id: 8 }, { node_id: 0, click_target_node_id: 0 }, { text: undefined },
    { text: '' }, { text: 'not-a-url' }, { text: 'file:///private/reading' }, { text: 'https://example.test/reading?token=synthetic' }, { text: 'https://example.test/reading#part' },
    { text: 'https://user:secret@example.test/reading' }, { is_sensitive_control: true }])
    assert.throws(() => parse({ ...anchor, link_url_complete: true, ...change }), /网页操作结果无效/);
});
