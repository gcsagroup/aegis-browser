import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { setImmediate as tick } from 'node:timers/promises';
import { JSDOM } from 'jsdom';
import { createActionApprovalPanel } from '../src/client/action-approval.ts';
import { ActionApprovalInbox } from '../src/server/action-approvals.ts';

test('F1 an idle approval observer recovers in its existing manager after one fetch failure', { timeout: 5000 }, async t => {
  const dom = new JSDOM('<body><form></form></body>'), inbox = new ActionApprovalInbox();
  const resumed = Promise.withResolvers<void>(); let watches = 0, closes = 0;
  const lifetime = new AbortController(), errors: string[] = [];
  const ui = createActionApprovalPanel(dom.window.document, {
    before: dom.window.document.querySelector('form')!, sessionId: () => 'f1-sid', signal: lifetime.signal,
    failed: message => errors.push(message),
    http: {
      async watchActionApprovals(version, signal) {
        if (++watches === 1) throw new TypeError('controlled approval fetch failure');
        const result = inbox.watch(version, signal); resumed.resolve(); return result;
      },
      async closeActionApprovals() { closes++; inbox.close('unavailable'); },
      async answerActionApproval() { assert.fail('no automatic approval or cancellation'); },
      async endActionRequest() { assert.fail('an idle watch failure must not end a task'); },
    },
  });
  t.after(async () => { lifetime.abort(); await ui.dispose(); dom.window.close(); });
  assert.equal(await Promise.race([resumed.promise.then(() => true), delay(1500, false)]), true,
    'the same manager must resume watching, rather than permanently exiting after the first fault');
  assert.equal(closes, 0, 'transient loss does not send a broad View close');
  const ask = inbox.ask('f1-sid', 'new-request', lifetime.signal); void ask.catch(() => {});
  await new Promise<void>(resolve => setImmediate(resolve));
  const panel = dom.window.document.querySelector<HTMLElement>('#browser-action-approval')!;
  assert.equal(panel.hidden, false); assert.equal(panel.dataset.approvalId, inbox.snapshot().pending!.id);
  assert.equal(watches >= 2, true);
});

test('F1 expired approval observation can renew without reviving the expired question or a disposed View', { timeout: 3000 }, async () => {
  // These are the existing constructor limits, not a production timeout override.
  const inbox = new ActionApprovalInbox({ leaseMs: 40, pollMs: 10 });
  const firstWatch = inbox.watch(0, new AbortController().signal);
  const first = inbox.ask('f1-sid', 'old-request', new AbortController().signal);
  const q = inbox.snapshot().pending!; assert.ok(q); await firstWatch;
  assert.deepEqual(await Promise.race([first, delay(300, 'lease-expiry-not-observed')]), { outcome: 'unavailable' }); // Actual expiry, not a private mutation.
  assert.equal(inbox.snapshot().pending, null);
  assert.deepEqual(await inbox.ask('f1-sid', 'offline-request', new AbortController().signal), { outcome: 'unavailable' });
  const renewed = await inbox.watch(0, new AbortController().signal);
  assert.equal(renewed.pending, null);
  assert.equal(inbox.answer(q.id, q.sessionId, q.requestId, 'allowed-once', 'task'), false);
  const freshLifetime = new AbortController();
  const fresh = inbox.ask('f1-sid', 'fresh-request', freshLifetime.signal);
  const current = inbox.snapshot().pending!; assert.ok(current);
  assert.notEqual(current.id, q.id);
  assert.equal(inbox.answer(current.id, current.sessionId, current.requestId, 'rejected'), true);
  assert.deepEqual(await fresh, { outcome: 'rejected' });
  inbox.close();
  await assert.rejects(inbox.watch(0, new AbortController().signal), /closed/);
  assert.deepEqual(await inbox.ask('f1-sid', 'disposed-request', freshLifetime.signal), { outcome: 'unavailable' });
});

test('F1 the first empty approval watch seeds immediately and ordinary renewal does not busy-loop', { timeout: 3000 }, async () => {
  const inbox = new ActionApprovalInbox({ leaseMs: 2000, pollMs: 1000 });
  try {
    const first = await Promise.race([inbox.watch(0, new AbortController().signal), delay(100, undefined)]);
    assert.ok(first, 'a first watch cannot require a pending question or a 20-second production poll');
    assert.deepEqual(first, { version: 1, pending: null });
    const caller = new AbortController(); let settled = false;
    const next = inbox.watch(first.version, caller.signal).finally(() => { settled = true; }); void next.catch(() => {});
    await tick(); assert.equal(settled, false); assert.equal(inbox.snapshot().version, first.version);
    caller.abort(new Error('finished renewal control')); await assert.rejects(next, /finished renewal/);
  } finally { inbox.close(); }
});

test('F1 a still-pending question may recover after a short observation failure without ending its task', { timeout: 5000 }, async t => {
  const dom = new JSDOM('<body><form></form></body>'), inbox = new ActionApprovalInbox({ leaseMs: 2000, pollMs: 1000 });
  const lifetime = new AbortController(), recovered = Promise.withResolvers<void>();
  let fail: ((error: Error) => void) | undefined, failed = false, ends = 0, closes = 0, answers = 0;
  const actionErrors: string[] = [], observation: (string | undefined)[] = [];
  const ui = createActionApprovalPanel(dom.window.document, {
    before: dom.window.document.querySelector('form')!, sessionId: () => 'f1-sid', signal: lifetime.signal,
    failed: message => actionErrors.push(message),
    watchChanged: message => { observation.push(message); if (failed && message === undefined) recovered.resolve(); },
    http: {
      async watchActionApprovals(version, signal) {
        const controller = new AbortController(), fault = Promise.withResolvers<never>(); fail = fault.reject;
        try { return await Promise.race([inbox.watch(version, AbortSignal.any([signal, controller.signal])), fault.promise]); }
        finally { controller.abort(); }
      },
      async closeActionApprovals() { closes++; inbox.close('unavailable'); },
      async endActionRequest() { ends++; },
      async answerActionApproval(q, outcome, scope) { answers++; assert.equal(inbox.answer(q.id, q.sessionId, q.requestId, outcome, scope), true); },
    },
  });
  t.after(async () => { lifetime.abort(); await ui.dispose(); inbox.close(); dom.window.close(); });
  await tick();
  const request = inbox.ask('f1-sid', 'same-live-request', lifetime.signal), question = inbox.snapshot().pending!;
  await tick(); const panel = dom.window.document.querySelector<HTMLElement>('#browser-action-approval')!;
  assert.equal(panel.hidden, false); assert.equal(panel.dataset.approvalId, question.id);
  failed = true; fail!(new TypeError('controlled watch fetch failure')); await tick();
  assert.equal(panel.hidden, true); assert.equal(ends, 0); assert.equal(closes, 0); assert.equal(answers, 0);
  assert.equal(inbox.snapshot().pending?.id, question.id, 'lost observation is not a decision on the real pending question');
  await recovered.promise;
  assert.equal(panel.hidden, false); assert.equal(panel.dataset.approvalId, question.id);
  assert.deepEqual(actionErrors, [], 'transient watch errors do not enter the durable action-error owner');
  assert.ok(observation.some(message => message?.includes('正在重连'))); assert.equal(observation.at(-1), undefined);
  panel.querySelector<HTMLButtonElement>('.action-deny')!.click();
  assert.deepEqual(await request, { outcome: 'rejected' }); assert.equal(answers, 1);
});

test('F1 an approval version rollback fails closed without replaying old decisions or task cleanup', async t => {
  const dom = new JSDOM('<body><form></form></body>'), lifetime = new AbortController();
  const replacement = Promise.withResolvers<{ version: number; pending: { id: string; sessionId: string; requestId: string } }>();
  const health: (string | undefined)[] = []; let watches = 0, answers = 0, ends = 0, closes = 0;
  const ui = createActionApprovalPanel(dom.window.document, {
    before: dom.window.document.querySelector('form')!, sessionId: () => 'f1-sid', signal: lifetime.signal,
    failed: assert.fail, watchChanged: message => health.push(message), http: {
      async watchActionApprovals() { return ++watches === 1 ? { version: 5, pending: { id: 'old-question', sessionId: 'f1-sid', requestId: 'old-rid' } } : replacement.promise; },
      async answerActionApproval() { answers++; }, async endActionRequest() { ends++; }, async closeActionApprovals() { closes++; },
    },
  });
  t.after(async () => { lifetime.abort(); await ui.dispose(); dom.window.close(); });
  await tick(); const panel = dom.window.document.querySelector<HTMLElement>('#browser-action-approval')!;
  assert.equal(panel.hidden, false);
  replacement.resolve({ version: 1, pending: { id: 'new-view-question', sessionId: 'f1-sid', requestId: 'new-rid' } }); await tick();
  assert.equal(panel.hidden, true); assert.match(health.at(-1)!, /重新打开助手/);
  assert.equal(watches, 2); assert.equal(answers, 0); assert.equal(ends, 0); assert.equal(closes, 0);
});
