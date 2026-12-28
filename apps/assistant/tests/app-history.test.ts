import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { setImmediate as nextTask } from 'node:timers/promises';
import type { SessionId } from '@deepseek-ai/dsh-session/types';
import { startAssistantHost } from '../src/host/host.ts';
import { listenAssistantApp } from '../src/server/app.ts';
import { FixtureModel } from './support/runtime.ts';
import { createNativeFixture } from './support/native.ts';
import { openAppTestPage } from './support/app-page.ts';

async function setup(t: TestContext, beforeRequest?: Parameters<typeof openAppTestPage>[0]['beforeRequest']) {
  const base = fileURLToPath(new URL('../.artifacts/app-history/', import.meta.url)); await mkdir(base, { recursive: true });
  const dataRoot = await mkdtemp(join(base, 'profile-')); const model = new FixtureModel(); const native = createNativeFixture();
  const host = await startAssistantHost({ dataRoot, browserContext: native.browser, model: { provider: 'fixture-only', model: 'fixture' },
    prepare(ctx) { ctx.inject(['llm'], child => { child.llm.registerAdapter(['fixture-only'], model); }); } });
  native.browser.configureSessions({
    async createSession() { return (await host.sessionController.create({})).sessionId; },
    async verifySession(sessionId) { await host.sessionController.page({ address: { kind: 'session', sessionId: sessionId as SessionId }, maxMessages: 1 }, AbortSignal.timeout(5000)); },
  });
  native.addTab({ tabId: 'A', activate: true, text: 'PRIVATE-CONTEXT-A-NOT-AN-ANSWER' }); const scope = await native.open('history-ui');
  const app = await listenAssistantApp(host, randomBytes(32).toString('hex'), { browser: native.browser });
  const closePages: (() => Promise<void>)[] = [];
  t.after(async () => { try { for (const close of closePages.toReversed()) await close(); } finally { try { await app.dispose(); } finally {
    try { await host.fiber.dispose(); } finally { await native.close(); assert.equal(dirname(resolve(dataRoot)), resolve(base)); await rm(dataRoot, { recursive: true, force: true }); }
  } } });
  let bridgeHeaders = new Headers();
  const page = await openAppTestPage({ origin: app.origin, token: scope.token, beforeRequest: async request => {
    if (request.headers.has('x-aegis-view')) bridgeHeaders = new Headers(request.headers);
    return beforeRequest?.(request);
  } }); closePages.push(() => page.close());
  await page.wait(() => !!page.sessionId && !page.input.disabled && page.element('status').textContent === '', 'initial native history Client');
  const a = page.sessionId as SessionId;
  page.edit('孤帆5301'); await page.wait(() => !page.button('send').disabled, 'A send ready'); page.button('send').click();
  await page.wait(() => page.button('stop').hidden && page.rows('assistant').includes('fixture-answer-1'), 'A complete');
  native.addTab({ tabId: 'B', activate: true, creation: { kind: 'independent', userInitiated: true }, text: 'PRIVATE-CONTEXT-B-NOT-AN-ANSWER' });
  await page.wait(() => page.sessionId !== a && !page.input.disabled && page.element('status').textContent === '', 'B selected');
  const b = page.sessionId as SessionId;
  page.edit('海盐9401'); await page.wait(() => !page.button('send').disabled, 'B send ready'); page.button('send').click();
  await page.wait(() => page.button('stop').hidden && page.rows('assistant').includes('fixture-answer-2'), 'B complete');
  // UI completion is not the official journal's durability boundary. These
  // cases test response ordering, not SQLite's refusal during materialization.
  await host.sessionPersistence.flush();
  const route = (path: string, body: unknown) => {
    const headers = new Headers(bridgeHeaders); headers.set('origin', app.origin); headers.set('content-type', 'application/json');
    return fetch(app.origin + path, { method: 'POST', headers, body: JSON.stringify(body) });
  };
  return { page, model, native, scope, a, b, host, app, route, closePages };
}

test('history opens the actual old chat and continues without mixing B', { timeout: 35000 }, async t=>{
 const h=await setup(t),{page}=h;
 page.openHistory(h.a);await page.wait(()=>page.sessionId===h.a&&page.rows('assistant').includes('fixture-answer-1'),'A restored');
 assert.equal(page.rows('assistant').includes('fixture-answer-2'),false);page.edit('继续原来的问题');await page.wait(()=>!page.button('send').disabled,'history continuation ready');page.button('send').click();
 await page.wait(()=>page.button('stop').hidden&&page.rows('assistant').includes('fixture-answer-3'),'A continued');
 const texts=h.model.calls[2].messages.flatMap(m=>m.content).filter(b=>b.type==='text').map(b=>b.text);
 assert.ok(texts.includes('孤帆5301'));assert.ok(!texts.includes('海盐9401'));
});

test('archive uses captured A, preserves logs, and refreshes another real Client view on history open', { timeout:35000 },async t=>{
 const h=await setup(t),{page}=h;
 const peerScope=await h.native.open('archive-peer');
 const peer=await openAppTestPage({origin:h.app.origin,token:peerScope.token});h.closePages.push(()=>peer.close());
 await peer.wait(()=>peer.sessionId===h.b&&!peer.input.disabled,'second view of B');
 page.showHistoryContext(h.a);page.button('archive-conversation').click();
 const dialog=page.dom.window.document.querySelector<HTMLDialogElement>('dialog[aria-label="归档会话"]');
 assert.ok(dialog?.open);dialog.querySelector<HTMLButtonElement>('button.dialog-primary')!.click();
 await page.wait(()=>!dialog.open,'official archive');assert.equal(page.sessionId,h.b);
 assert.ok(h.host.workspaceRegistry.archivedSessionIds.includes(h.a));assert.ok(!h.host.workspaceRegistry.archivedSessionIds.includes(h.b));
 const log=await h.host.sessionController.page({address:{kind:'session',sessionId:h.a},maxMessages:100},AbortSignal.timeout(5000));assert.ok(log.records.length>0);
 peer.showHistory();await peer.wait(()=>!peer.historyItems.some(b=>b.dataset.sessionId===h.a),'other view refresh excludes archived A');assert.equal(peer.sessionId,h.b);
 page.showHistory();await page.wait(()=>!page.historyItems.some(b=>b.dataset.sessionId===h.a),'archived A removed');
 page.button('more').click();await h.host.workspaceRegistry.archiveSession(h.b);
 page.showHistory();await page.wait(()=>page.input.disabled&&page.button('send').disabled,'externally archived B locked');
 assert.equal(page.element('messages').querySelector<HTMLButtonElement>('.retry-answer')!.disabled,true);
 assert.match(page.element('status').textContent,/已归档/);assert.equal(page.sessionId,h.b);assert.equal(h.model.calls.length,2);
});

test('history context cannot activate detached or closed choices', {timeout:35000},async t=>{
 const h=await setup(t);h.page.showHistory();const row=h.page.historyItems.find(b=>b.dataset.sessionId===h.a);assert.ok(row);
 h.page.button('more').click();row.click();await nextTask();assert.equal(h.page.sessionId,h.b);
 assert.equal(h.native.requests.filter(r=>r.method==='context/open-session').length,0);
});

test('archive rejects active turns and ungranted sessions without canceling or switching the live chat', { timeout:35000 }, async t=>{
 const h=await setup(t),{page}=h;
 const foreign=(await h.host.sessionController.create({})).sessionId;
 const outside=await h.route('/bridge/session/archive',{sessionId:foreign});assert.equal(outside.status,400);assert.match(await outside.text(),/outside this view scope/);
 assert.equal((await h.route('/bridge/session/archive',{sessionId:h.a,stopActivity:true})).status,400);
 page.edit('hold-for-stop');await page.wait(()=>!page.button('send').disabled,'active turn input ready');page.button('send').click();await page.wait(()=>!page.button('stop').hidden&&h.model.calls.length===3,'active official turn');
 assert.equal((await h.route('/bridge/session/archive',{sessionId:h.b})).status,409);
 assert.ok(!h.host.workspaceRegistry.archivedSessionIds.includes(h.b));assert.equal(page.sessionId,h.b);assert.equal(page.button('stop').hidden,false);
 page.button('stop').click();await page.wait(()=>page.button('stop').hidden,'user stop acknowledged');
});
