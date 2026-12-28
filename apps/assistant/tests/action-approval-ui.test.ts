import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate as tick } from 'node:timers/promises';
import { JSDOM } from 'jsdom';
import { createActionApprovalPanel } from '../src/client/action-approval.ts';
import type { ActionPermissionState } from '../src/browser/action-permission.ts';
import { parseActionApproval, type ActionApprovalSnapshot } from '../src/browser/action-permission.ts';
import { createSettingsMenu } from '../src/client/conversation-settings.ts';
import { ActionApprovalInbox } from '../src/server/action-approvals.ts';
import { installDialogSupport } from './support/dialog.ts';

test('inline permission keeps chat and typing available, answers task/session once, cancels Esc and cannot migrate to another chat', async t => {
  const dom = new JSDOM('<body><main>Current conversation</main><footer><form id="composer"><textarea></textarea></form></footer></body>', { pretendToBeVisual: true }); t.after(() => dom.window.close());
  const document = dom.window.document, inbox = new ActionApprovalInbox(), lifetime = new AbortController();
  const cancelled: object[] = [], errors: string[] = [], answers: object[] = []; let session = 'sid';
  const form = document.querySelector<HTMLFormElement>('#composer')!, input = document.querySelector('textarea')!; input.focus();
  const ui = createActionApprovalPanel(document, { before: form, signal: lifetime.signal, sessionId: () => session, failed: text => errors.push(text),
    http: {
      watchActionApprovals: async (version, signal) => parseActionApproval(await inbox.watch(version, signal)),
      async answerActionApproval(question, outcome, grantScope) { answers.push({ outcome, ...grantScope ? { grantScope } : {} }); assert.equal(inbox.answer(question.id, question.sessionId, question.requestId, outcome, grantScope), true); },
      async closeActionApprovals() { inbox.close('unavailable'); },
      async endActionRequest(sessionId, requestId) { cancelled.push({ sessionId, requestId }); },
    } });
  t.after(async () => { lifetime.abort(); inbox.close(); await ui.dispose(); });
  for (const [index, mode] of ['task', 'session', 'esc', 'switch', 'linked'].entries()) {
    if (mode === 'linked') session = 'sid';
    const linkedTarget = mode === 'linked' ? { title: '后台 B', origin: 'https://example.test' } : undefined;
    const pending = inbox.ask('sid', `rid${index}`, lifetime.signal, undefined, index === 0 ? true : undefined,
      undefined, undefined, undefined, linkedTarget); await tick();
    const panel = document.querySelector<HTMLElement>('#browser-action-approval')!;
    assert.equal(panel.hidden, false); assert.equal(panel.nextElementSibling, form); assert.equal(document.querySelector('dialog'), null);
    assert.equal(panel.querySelector('#action-approval-description')!.textContent!.includes('后台打开'), index === 0);
    assert.equal(document.activeElement, input, 'a permission card must not steal the draft focus');
    const taskControl = panel.querySelector<HTMLButtonElement>('.approval-primary')!;
    const sessionControl = panel.querySelector<HTMLButtonElement>('.approval-session')!;
    assert.equal(taskControl.classList.contains('approval-emphasis'), mode === 'linked');
    assert.equal(sessionControl.classList.contains('approval-emphasis'), mode !== 'linked');
    if (mode !== 'linked') assert.equal(taskControl.textContent, '允许');
    input.value = 'Draft stays editable'; input.dispatchEvent(new dom.window.Event('input', { bubbles: true })); assert.equal(input.disabled, false);
    if (mode === 'linked') {
      assert.match(panel.textContent!, /后台 B/);
      assert.match(panel.textContent!, /https:\/\/example\.test/);
      const question = inbox.snapshot().pending!;
      assert.equal(inbox.answer(question.id, 'sid', question.requestId, 'allowed-once', 'session'), false);
      assert.equal(panel.querySelector<HTMLButtonElement>('.approval-session')!.hidden, true);
    }
    if (mode === 'task' || mode === 'session' || mode === 'linked') { const allow = panel.querySelector<HTMLButtonElement>(mode === 'session' ? '.approval-session' : '.approval-primary')!; allow.click(); allow.click(); }
    else if (mode === 'esc') document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    else { session = 'other'; ui.changed(); }
    assert.deepEqual(await pending, mode === 'task' || mode === 'session' ? { outcome: 'allowed-once', grantScope: mode }
      : mode === 'linked' ? { outcome: 'allowed-once' } : { outcome: 'cancelled' }); await tick(); assert.equal(panel.hidden, true);
  }
  assert.deepEqual(answers, [{ outcome: 'allowed-once', grantScope: 'task' }, { outcome: 'allowed-once', grantScope: 'session' }, { outcome: 'cancelled' }, { outcome: 'cancelled' }, { outcome: 'allowed-once' }]); assert.deepEqual(cancelled, [{ sessionId: 'sid', requestId: 'rid2' }, { sessionId: 'sid', requestId: 'rid3' }]); assert.deepEqual(errors, []);
});

for (const choice of ['allow','skip','escape'] as const) test(`save preview ${choice} preserves the draft and only Escape ends page control`, async t => {
  const ended: string[][] = [];
  const dom = new JSDOM('<body><form><textarea>Draft</textarea></form></body>', {pretendToBeVisual:true});
  const document = dom.window.document, inbox = new ActionApprovalInbox(), controller = new AbortController();
  const input = document.querySelector('textarea')!;
  input.focus();
  const panel = createActionApprovalPanel(document, {before: document.querySelector('form')!, signal:controller.signal,
    sessionId:()=> 'sid', failed: message=>assert.fail(message), http:{
      watchActionApprovals: async (version,signal)=>parseActionApproval(await inbox.watch(version,signal)),
      async answerActionApproval(question,outcome,grantScope){
        assert.equal(grantScope,undefined);
        assert.ok(inbox.answer(question.id,question.sessionId,question.requestId,outcome,grantScope));
      },
      async closeActionApprovals(){inbox.close();},
      async endActionRequest(sessionId, requestId){ended.push([sessionId,requestId]);},
    }});
  t.after(async()=>{controller.abort();inbox.close();await panel.dispose();dom.window.close();});
  const pending=inbox.ask('sid','request',controller.signal,undefined,undefined,undefined,undefined,undefined,undefined,
    {operation:'download',detail:'https://example.test/image.jpg'});
  await tick();
  const card=document.querySelector<HTMLElement>('#browser-action-approval')!;
  assert.equal(card.hidden,false);
  assert.match(card.textContent!,/https:\/\/example\.test\/image\.jpg/);
  const info = card.querySelector('details')!;
  assert.equal(info.open, false);
  assert.equal(info.querySelector('summary strong')!.textContent, 'image.jpg');
  assert.equal(info.querySelector('summary span')!.textContent, 'example.test');
  info.querySelector('summary')!.click();
  assert.equal(info.open, true);
  assert.equal(document.activeElement,input);
  assert.ok(card.querySelector<HTMLButtonElement>('.approval-session')!.hidden);
  const button=card.querySelector<HTMLButtonElement>('.approval-primary')!;
  assert.equal(button.textContent,'下载文件');
  const skip=card.querySelector<HTMLButtonElement>('.action-deny')!;
  assert.equal(skip.textContent,'不下载');
  assert.match(card.textContent!,/Esc.*停止本轮网页操作/);
  if (choice==='escape') input.dispatchEvent(new dom.window.KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));
  else (choice==='skip'?skip:button).click();
  assert.deepEqual(await pending,{outcome:choice==='allow'?'allowed-once':choice==='skip'?'rejected':'cancelled'});
  await tick();
  assert.deepEqual(ended,choice==='escape'?[['sid','request']]:[]);
  assert.equal(input.value,'Draft');
});

test('failed watch hides the approval answerer without permanently closing its View', async t => {
  const dom = new JSDOM('<body><form id="composer"></form></body>'); t.after(() => dom.window.close());
  const inbox = new ActionApprovalInbox(), errors: string[] = [], connectionErrors: (string | undefined)[] = []; let closes = 0;
  const ui = createActionApprovalPanel(dom.window.document, { before: dom.window.document.querySelector('#composer')!, signal: new AbortController().signal, sessionId: () => 'sid', failed: text => errors.push(text),
    watchChanged: message => connectionErrors.push(message),
    http: { async watchActionApprovals() { throw new Error('controlled HTTP 503'); }, async answerActionApproval() { assert.fail('no stale answer'); }, async closeActionApprovals() { closes++; inbox.close('unavailable'); }, async endActionRequest() { assert.fail('no pending owner'); } } });
  await tick(); assert.equal(closes, 0); assert.equal(errors.length, 0); assert.equal(connectionErrors.length, 1); assert.deepEqual(await inbox.ask('sid', 'later', new AbortController().signal), { outcome: 'unavailable' });
  await ui.dispose();
});

test('a watcher failure hides an already displayed question without stopping its task or closing its View', async t => {
  const dom = new JSDOM('<body><form id="composer"></form></body>'); t.after(() => dom.window.close());
  const failure = Promise.withResolvers<never>(); let calls = 0, closes = 0, cancels = 0;
  const ui = createActionApprovalPanel(dom.window.document, { before: dom.window.document.querySelector('#composer')!, signal: new AbortController().signal, sessionId: () => 'sid', failed: () => {},
    http: {
      async watchActionApprovals() { return ++calls === 1 ? { version: 1, pending: { id: 'question', sessionId: 'sid', requestId: 'rid' } } : failure.promise; },
      async answerActionApproval() { assert.fail('an old question cannot be answered'); }, async closeActionApprovals() { closes++; },
      async endActionRequest() { cancels++; },
    } });
  await tick(); const panel = dom.window.document.querySelector<HTMLElement>('#browser-action-approval')!; assert.equal(panel.hidden, false);
  failure.reject(new Error('controlled lost watcher')); await tick(); await tick(); assert.equal(panel.hidden, true); assert.equal(cancels, 0); assert.equal(closes, 0); await ui.dispose();
});

test('a replacement submission question replaces its visible preview before it can be approved', async t => {
  const dom = new JSDOM('<body><form id="composer"></form></body>'); t.after(() => dom.window.close());
  const replacement = Promise.withResolvers<any>(), lifetime = new AbortController(); let calls = 0;
  const answers: string[] = [];
  const question = (id: string) => ({ id, sessionId: 'sid', requestId: `rid-${id}`,
    submissionPreview: { destination: `https://example.test/${id}`, method: 'POST' as const,
      submitterLabel: `Submit ${id}`, fields: [{ label: 'Name', value: `User ${id}` }] } });
  const ui = createActionApprovalPanel(dom.window.document, { before: dom.window.document.querySelector('#composer')!, signal: lifetime.signal, sessionId: () => 'sid', failed: () => {},
    http: {
      async watchActionApprovals(_version, signal) {
        if (++calls === 1) return { version: 1, pending: question('A') };
        if (calls === 2) return replacement.promise;
        return new Promise<never>((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
      },
      async answerActionApproval(q, _outcome, grantScope) { assert.equal(grantScope, undefined); answers.push(q.id); }, async closeActionApprovals() {}, async endActionRequest() {},
    } });
  t.after(async () => { lifetime.abort(); await ui.dispose(); });
  await tick(); const panel = dom.window.document.querySelector<HTMLElement>('#browser-action-approval')!;
  assert.match(panel.textContent!, /User A/);
  assert.match(panel.textContent!, /POST/); assert.equal(panel.querySelector<HTMLElement>('.approval-session')!.hidden, true);
  assert.equal(panel.querySelector<HTMLElement>('.approval-primary')!.classList.contains('approval-emphasis'), true);
  const oldControls = [...panel.querySelectorAll<HTMLButtonElement>('.approval-actions button')];
  const hint = panel.querySelector('details')!;
  assert.equal(hint.open, false);
  assert.equal(panel.querySelector('.submission-approval-preview')!.closest('details'), null,
    'form destination and values remain visible when the hint is collapsed');
  hint.querySelector('summary')!.click();
  assert.equal(hint.open, true);
  assert.deepEqual(answers, []);
  replacement.resolve({ version: 2, pending: question('B') }); await tick();
  assert.equal(panel.querySelector('details')!.open, false);
  assert.match(panel.textContent!, /User B/, 'the button must never approve B while showing the form or fields of A');
  assert.ok(!panel.textContent!.includes('User A'));
  for (const oldControl of oldControls) {
    assert.equal(oldControl.isConnected, false);
    oldControl.click();
  }
  assert.deepEqual(answers, [], 'activation of detached controls cannot answer the new card');
  const current = panel.querySelector<HTMLButtonElement>('.approval-primary')!;
  current.focus(); ui.changed();
  assert.equal(dom.window.document.activeElement, current, 'rendering the same visible question keeps focus');
  current.click(); await tick(); assert.deepEqual(answers, ['B']);
});

test('permission menu refuses a grant belonging to a different displayed SID', async t => {
  const dom = new JSDOM('<body><section><button id="configure"></button><button id="revoke"></button><p></p></section></body>');t.after(()=>dom.window.close());
  const document=dom.window.document,panel=document.querySelector('section')!,configure=document.querySelector<HTMLButtonElement>('#configure')!,revoke=document.querySelector<HTMLButtonElement>('#revoke')!,status=document.querySelector('p')!;
  let sid='A';const revokes:string[]=[],state=Promise.withResolvers<ActionPermissionState>();
  const menu=createSettingsMenu(document,{panel,configure,revoke,status,close(){},error(){},actions:{sessionId:()=>sid,state:()=>state.promise,async revoke(id){revokes.push(id);return {allowed:false,revision:2,scope:'none'};}}});t.after(()=>menu.dispose());
  menu.refresh();state.resolve({allowed:true,revision:1,scope:'session'});await tick();assert.equal(revoke.hidden,false);
  sid='B';revoke.click();assert.deepEqual(revokes,[]);assert.equal(revoke.hidden,true);await tick();assert.equal(revoke.hidden,false);revoke.click();await tick();assert.deepEqual(revokes,['B']);assert.equal(revoke.hidden,true);
});

test('a control approval requires a duration, while submission approval cannot authorize a duration', async t => {
  const inbox = new ActionApprovalInbox(), lifetime = new AbortController(); t.after(() => { lifetime.abort(); inbox.close(); });
  const initial = await inbox.watch(0, lifetime.signal); assert.equal(initial.pending, null);
  const control = inbox.ask('sid', 'control-rid', lifetime.signal);
  const question = (await inbox.watch(initial.version, lifetime.signal)).pending!;
  assert.equal(inbox.answer(question.id, question.sessionId, question.requestId, 'allowed-once'), false);
  assert.equal(inbox.answer(question.id, question.sessionId, question.requestId, 'rejected', 'session'), false);
  assert.equal(inbox.answer(question.id, question.sessionId, question.requestId, 'allowed-once', 'task'), true);
  assert.deepEqual(await control, { outcome: 'allowed-once', grantScope: 'task' });
  const submission = inbox.ask('sid', 'submit-rid', lifetime.signal, { destination: 'https://example.test/submit', method: 'POST', submitterLabel: 'Submit', fields: [] });
  const next = inbox.snapshot().pending!;
  assert.equal(inbox.answer(next.id, next.sessionId, next.requestId, 'allowed-once', 'session'), false);
  assert.equal(inbox.answer(next.id, next.sessionId, next.requestId, 'allowed-once', 'task'), false);
  assert.equal(inbox.answer(next.id, next.sessionId, next.requestId, 'allowed-once'), true);
  assert.deepEqual(await submission, { outcome: 'allowed-once' });
});

for (const key of ['tabClosePreview', 'tabActivationPreview'] as const) test(`Esc retires the exact ${key} request even when the approval reply HTTP never settles`, async t => {
  const dom = new JSDOM('<body><form id="composer"><textarea></textarea></form></body>'); t.after(() => dom.window.close());
  const lifetime = new AbortController(), changed = Promise.withResolvers<ActionApprovalSnapshot>(); let polls = 0;
  const ended: object[] = [], errors: string[] = [];
  const ui = createActionApprovalPanel(dom.window.document, { before: dom.window.document.querySelector('#composer')!, signal: lifetime.signal,
    sessionId: () => 'sid', failed: value => errors.push(value), http: {
      async watchActionApprovals(_version, signal) {
        if (++polls === 1) return { version: 1, pending: { id: 'A', sessionId: 'sid', requestId: 'ridA',
          [key]: { title: 'Background draft', origin: 'https://example.test' } } };
        if (polls === 2) return changed.promise;
        return new Promise<never>((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
      },
      async answerActionApproval() { return new Promise<void>(() => {}); },
      async endActionRequest(sessionId, requestId) { ended.push({ sessionId, requestId }); changed.resolve({ version: 2, pending: null }); },
      async closeActionApprovals() {},
    } });
  t.after(async () => { lifetime.abort(); await ui.dispose(); }); await tick();
  const panel = dom.window.document.querySelector<HTMLElement>('#browser-action-approval')!;
  assert.match(panel.textContent!, /Background draft/);
  assert.match(panel.textContent!, key === 'tabClosePreview' ? /关闭这个标签页/ : /切到这个标签页/);
  assert.match(panel.textContent!, /https:\/\/example\.test/);
  assert.equal(panel.querySelector<HTMLElement>('.approval-session')!.hidden, true);
  dom.window.document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  await tick(); await tick();
  assert.deepEqual(ended, [{ sessionId: 'sid', requestId: 'ridA' }]); assert.deepEqual(errors, []);
  assert.equal(panel.hidden, true);
});

test('a late failed answer for A cannot retire or block a new approval B in the same SID', async t => {
  const dom = new JSDOM('<body><form id="composer"></form></body>'); t.after(() => dom.window.close());
  const lifetime = new AbortController(), next = Promise.withResolvers<ActionApprovalSnapshot>(), oldAnswer = Promise.withResolvers<void>(); let polls = 0;
  const ended: string[] = [], errors: string[] = [];
  const question = (id: string) => ({ id, sessionId: 'sid', requestId: `rid${id}`, submissionPreview: {
    destination: `https://example.test/${id}`, method: 'POST' as const, submitterLabel: 'Submit', fields: [{ label: 'Name', value: `User ${id}` }],
  } });
  const ui = createActionApprovalPanel(dom.window.document, { before: dom.window.document.querySelector('#composer')!, signal: lifetime.signal,
    sessionId: () => 'sid', failed: value => errors.push(value), http: {
      async watchActionApprovals(_version, signal) {
        if (++polls === 1) return { version: 1, pending: question('A') };
        if (polls === 2) return next.promise;
        return new Promise<never>((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
      },
      async answerActionApproval(q) { if (q.id === 'A') await oldAnswer.promise; },
      async endActionRequest(_sid, rid) { ended.push(rid); }, async closeActionApprovals() {},
    } });
  t.after(async () => { lifetime.abort(); await ui.dispose(); }); await tick();
  const panel = dom.window.document.querySelector<HTMLElement>('#browser-action-approval')!;
  panel.querySelector<HTMLButtonElement>('.approval-primary')!.click(); await tick();
  next.resolve({ version: 2, pending: question('B') }); await tick();
  assert.match(panel.textContent!, /User B/); assert.equal(panel.querySelector<HTMLButtonElement>('.approval-primary')!.disabled, false);
  oldAnswer.reject(new Error('controlled old reply failure')); await tick(); await tick();
  assert.deepEqual(ended, []); assert.deepEqual(errors, []); assert.match(panel.textContent!, /User B/);
});

test('a retired request with a stalled End receipt cannot hide or modify the next approval', async t => {
  for (const lateFailure of [false, true]) await t.test(lateFailure ? 'late End failure' : 'late End success', async t => {
    const dom = new JSDOM('<body><form id="composer"><textarea></textarea></form></body>'); t.after(() => dom.window.close());
    const lifetime = new AbortController(), next = Promise.withResolvers<ActionApprovalSnapshot>(), oldEnd = Promise.withResolvers<void>(); let polls = 0;
    const ended: string[] = [], answered: string[] = [], errors: string[] = [];
    const question = (id: string) => ({ id, sessionId: 'sid', requestId: `rid${id}`, submissionPreview: {
      destination: `https://example.test/${id}`, method: 'POST' as const, submitterLabel: 'Submit', fields: [{ label: 'Name', value: `User ${id}` }],
    } });
    const ui = createActionApprovalPanel(dom.window.document, { before: dom.window.document.querySelector('#composer')!, signal: lifetime.signal,
      sessionId: () => 'sid', failed: value => errors.push(value), http: {
        async watchActionApprovals(_version, signal) {
          if (++polls === 1) return { version: 1, pending: question('A') };
          if (polls === 2) return next.promise;
          return new Promise<never>((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
        },
        async answerActionApproval(q) { answered.push(q.id); },
        async endActionRequest(_sid, rid) { ended.push(rid); await oldEnd.promise; }, async closeActionApprovals() {},
      } });
    t.after(async () => { lifetime.abort(); oldEnd.resolve(); await ui.dispose(); }); await tick();
    const document = dom.window.document, panel = document.querySelector<HTMLElement>('#browser-action-approval')!;
    document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); await tick();
    assert.deepEqual(ended, ['ridA']);
    // The server has retired A and is asking about B; A's HTTP response alone is stalled.
    next.resolve({ version: 2, pending: question('B') }); await tick();
    assert.equal(panel.hidden, false, 'a lost old End response must not hide the authoritative new question');
    assert.equal(panel.dataset.approvalId, 'B'); assert.match(panel.textContent!, /User B/);
    assert.equal(panel.querySelector<HTMLButtonElement>('.approval-primary')!.disabled, false);
    if (lateFailure) oldEnd.reject(new Error('controlled late A End failure')); else oldEnd.resolve();
    await tick(); await tick();
    assert.equal(panel.dataset.approvalId, 'B'); assert.equal(panel.hidden, false);
    assert.equal(panel.querySelector<HTMLButtonElement>('.approval-primary')!.disabled, false);
    assert.deepEqual(ended, ['ridA']); assert.deepEqual(errors, []);
    panel.querySelector<HTMLButtonElement>('.approval-primary')!.click(); await tick(); assert.deepEqual(answered, ['A', 'B']);
  });
});

test('an empty approval snapshot cannot hide an unconfirmed Native input-stop error', async t => {
  const dom = new JSDOM('<body><form id="composer"></form></body>'); t.after(() => dom.window.close());
  const lifetime = new AbortController(), next = Promise.withResolvers<ActionApprovalSnapshot>(), oldEnd = Promise.withResolvers<void>(); let polls = 0;
  const errors: string[] = [], ended: string[] = [];
  const ui = createActionApprovalPanel(dom.window.document, { before: dom.window.document.querySelector('#composer')!, signal: lifetime.signal,
    sessionId: () => 'sid', failed: value => errors.push(value), http: {
      async watchActionApprovals(_version, signal) {
        if (++polls === 1) return { version: 1, pending: { id: 'A', sessionId: 'sid', requestId: 'ridA' } };
        if (polls === 2) return next.promise;
        return new Promise<never>((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
      },
      async answerActionApproval() {}, async endActionRequest(_sid, rid) { ended.push(rid); await oldEnd.promise; }, async closeActionApprovals() {},
    } });
  t.after(async () => { lifetime.abort(); oldEnd.resolve(); await ui.dispose(); }); await tick();
  dom.window.document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); await tick();
  next.resolve({ version: 2, pending: null }); await tick();
  oldEnd.reject(new Error('原任务的输入停止尚未确认')); await tick(); await tick();
  assert.deepEqual(ended, ['ridA']); assert.deepEqual(errors, ['原任务的输入停止尚未确认']);
  assert.equal(dom.window.document.querySelector<HTMLElement>('#browser-action-approval')!.hidden, true);
});

test('switching chats while an allow response is stalled hides and retires only its original request', async t => {
  const dom = new JSDOM('<body><form id="composer"></form></body>'); t.after(() => dom.window.close());
  const lifetime = new AbortController(), next = Promise.withResolvers<ActionApprovalSnapshot>(), oldEnd = Promise.withResolvers<void>(); let polls = 0, sid = 'A';
  const ended: object[] = [], errors: string[] = [];
  const ui = createActionApprovalPanel(dom.window.document, { before: dom.window.document.querySelector('#composer')!, signal: lifetime.signal,
    sessionId: () => sid, failed: value => errors.push(value), http: {
      async watchActionApprovals(_version, signal) {
        if (++polls === 1) return { version: 1, pending: { id: 'questionA', sessionId: 'A', requestId: 'ridA' } };
        if (polls === 2) return next.promise;
        return new Promise<never>((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
      },
      async answerActionApproval() { return new Promise<void>(() => {}); },
      async endActionRequest(sessionId, requestId) { ended.push({ sessionId, requestId }); await oldEnd.promise; }, async closeActionApprovals() {},
    } });
  t.after(async () => { lifetime.abort(); oldEnd.resolve(); await ui.dispose(); }); await tick();
  const panel = dom.window.document.querySelector<HTMLElement>('#browser-action-approval')!;
  panel.querySelector<HTMLButtonElement>('.approval-primary')!.click(); await tick();
  sid = 'B'; ui.changed(); ui.changed(); await tick();
  assert.equal(panel.hidden, true); assert.deepEqual(ended, [{ sessionId: 'A', requestId: 'ridA' }]);
  next.resolve({ version: 2, pending: { id: 'questionB', sessionId: 'B', requestId: 'ridB' } }); await tick();
  assert.equal(panel.hidden, false); assert.equal(panel.dataset.approvalId, 'questionB');
  oldEnd.resolve(); await tick(); await tick();
  assert.equal(panel.dataset.approvalId, 'questionB'); assert.equal(panel.querySelector<HTMLButtonElement>('.approval-primary')!.disabled, false);
  assert.deepEqual(ended, [{ sessionId: 'A', requestId: 'ridA' }]); assert.deepEqual(errors, []);
});

for (const returning of [false, true]) test(
  `approved activation keeps the task approval on the exact document when ${returning ? 'returning to A' : 'switching to B'}`, async t => {
  const dom = new JSDOM('<body><form id="composer"></form></body>'); t.after(() => dom.window.close());
  const lifetime = new AbortController(), next = Promise.withResolvers<ActionApprovalSnapshot>();
  const firstAnswer = Promise.withResolvers<void>();
  let polls = 0, sid = returning ? 'chat-B' : 'chat-A';
  const a = { tabId: 'tab-A', documentId: 'doc-A' }, b = { tabId: 'tab-B', documentId: 'doc-B' };
  const landed = returning ? a : b;
  let activePage = returning ? b : a;
  const ended: string[] = [], answered: string[] = [];
  const ui = createActionApprovalPanel(dom.window.document, {
    before: dom.window.document.querySelector('#composer')!, signal: lifetime.signal,
    sessionId: () => sid, activePage: () => activePage, failed: assert.fail,
    http: {
      async watchActionApprovals(_version, signal) {
        const owner = { sessionId: 'chat-A', requestId: 'rid-A' };
        if (++polls === 1) return { version: 1, pending: { id: 'activate', ...owner,
          ...returning ? { approvalPage: b } : {},
          tabActivationPreview: { title: 'B form', origin: 'https://example.test' } } };
        if (polls === 2) return next.promise;
        return new Promise<never>((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
      },
      async answerActionApproval(question, outcome) {
        answered.push(`${question.sessionId}/${question.id}/${outcome}`);
        if (question.id === 'activate') await firstAnswer.promise;
      },
      async endActionRequest(sessionId, requestId) { ended.push(`${sessionId}/${requestId}`); },
      async closeActionApprovals() {},
    },
  });
  t.after(async () => { lifetime.abort(); firstAnswer.resolve(); await ui.dispose(); }); await tick();
  const panel = dom.window.document.querySelector<HTMLElement>('#browser-action-approval')!;
  const allow = panel.querySelector<HTMLButtonElement>('.approval-primary')!;
  allow.click();
  if (!returning) {
    sid = 'chat-B'; ui.changed();
    assert.equal(panel.hidden, true);
  }
  assert.deepEqual(ended, []);
  next.resolve({ version: 2, pending: { id: 'submit', sessionId: 'chat-A', requestId: 'rid-A', approvalPage: landed,
    submissionPreview: { destination: 'https://example.test/submit', method: 'POST', submitterLabel: 'Submit', fields: [] } } });
  await tick();
  assert.equal(panel.hidden, true, 'a follow-up ask can arrive before the active document update');
  activePage = landed; sid = returning ? 'chat-A' : 'chat-B'; ui.changed();
  assert.equal(panel.hidden, false);
  assert.match(panel.textContent!, /来自另一条会话/);
  activePage = { ...landed, documentId: 'replacement-doc' };
  allow.click(); ui.changed(); await tick();
  assert.equal(panel.hidden, true);
  assert.deepEqual(answered, ['chat-A/activate/allowed-once', 'chat-A/submit/cancelled']);
  assert.deepEqual(ended, ['chat-A/rid-A']);
});
