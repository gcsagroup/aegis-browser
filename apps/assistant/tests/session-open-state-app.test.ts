import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {randomBytes} from 'node:crypto';
import type {DshWindow} from '@deepseek-ai/dsh-client-modules/client';
import type {ISessions, SessionReference} from '@deepseek-ai/dsh-api-session-controller/client';
import type {SessionId} from '@deepseek-ai/dsh-session';
import {startAssistantHost} from '../src/host/host.ts';
import {listenAssistantApp} from '../src/server/app.ts';
import {FixtureModel} from './support/runtime.ts';
import {openAppTestPage} from './support/app-page.ts';

type Page = Awaited<ReturnType<typeof openAppTestPage>>;
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const syncNotice = '会话同步已中断，请关闭后重新打开侧栏。';
const stopNotice = '停止结果暂时无法确认。请检查当前任务状态并恢复连接后重试，避免重复发起原操作。聊天记录会保留。';

/** Observe this page's official service. No second Client/View or private snapshot. */
function observeSessions(window: Page['dom']['window'], observe: (sessions: ISessions) => void) {
  type Facade = NonNullable<DshWindow['__ModuleLoader__']>;
  let facade: Facade | undefined;
  Object.defineProperty(window, '__ModuleLoader__', {configurable: true, get: () => facade, set(value: Facade) {
    facade = new Proxy(value, {get(target, property) {
      if (property !== 'create') {
        const member: unknown = Reflect.get(target, property, target);
        return typeof member === 'function' ? member.bind(target) : member;
      }
      const create = target.create;
      return (...args: Parameters<typeof create>) => {
        const modules = create.apply(target, args), entries = modules.entries, start = entries.start;
        entries.start = (...startArgs: Parameters<typeof start>) => {
          startArgs[0].ctx.inject(['sessions'], context => {
            const service = context.get('sessions') as ISessions | undefined;
            if (service) observe(service);
          });
          return start.apply(entries, startArgs);
        };
        return modules;
      };
    }});
  }});
}

/** Real Host/HTTP/built UI/official Client, controlled local provider and one
 * explicit terminal remote failure. This is not Native or a real model test. */
async function setup(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'aegis-session-open-state-')), model = new FixtureModel();
  const host = await startAssistantHost({dataRoot: root, skills: false, contextualTitles: false,
    model: {provider: 'session-open-fixture', model: 'fixture'},
    prepare(ctx) {ctx.inject(['llm'], child => child.llm.registerAdapter(['session-open-fixture'], model));}});
  const token = randomBytes(32).toString('hex'), app = await listenAssistantApp(host, token);
  const sessionsReady = Promise.withResolvers<ISessions>(), follows = new Map<string, string>();
  const observations: {stage: string; ids?: string[]; target?: string; otherIds?: string[]}[] = [];
  let failedSID: string | undefined, faultInjected = false, dropCancelReceipt = false, prompts = 0;
  let page: Page | undefined;
  const references: SessionReference[] = [];
  t.after(async () => {
    t.diagnostic(JSON.stringify({observations, prompts, modelCalls: model.calls.length,
      visibleStatus: page?.element('status').textContent, draft: page?.input.value,
      sendDisabled: page?.button('send').disabled, sendAction: page?.button('send').dataset.action}));
    for (const reference of references) reference.release();
    try {await page?.close();} finally {try {await app.dispose();} finally {await host.fiber.dispose();
      assert.equal(dirname(resolve(root)), resolve(tmpdir())); await rm(root, {recursive: true, force: true});}}
  });
  page = await openAppTestPage({origin: app.origin, token,
    initializeWindow(window) {observeSessions(window, sessions => sessionsReady.resolve(sessions));},
    async beforeRequest(request) {
      const path = new URL(request.url).pathname;
      if (path === '/bridge/api/session/prompt') prompts++;
      if (path === '/bridge/stream/open') {
        const body: unknown = await request.clone().json();
        if (object(body) && body.endpoint === 'session/follow' && typeof body.id === 'string'
          && object(body.payload) && object(body.payload.args) && object(body.payload.args.request)
          && object(body.payload.args.request.address) && typeof body.payload.args.request.address.sessionId === 'string') {
          follows.set(body.id, body.payload.args.request.address.sessionId);
        }
      }
      const cancelFailure = path === '/bridge/api/session/cancel' && dropCancelReceipt;
      if (path !== '/bridge/stream/read' && !cancelFailure) return;
      const readBody: unknown = path === '/bridge/stream/read' ? await request.clone().json() : undefined;
      // Keep the real TCP response for every other stream in a mixed batch.
      // No synthetic empty service, cached log or patched Session state is used.
      const headers = new Headers(request.headers); headers.set('origin', app.origin);
      const response = await fetch(request, {headers, redirect: 'error', credentials: 'omit'});
      if (cancelFailure) {
        dropCancelReceipt = false; assert.equal(response.status, 200); await response.body?.cancel();
        observations.push({stage: 'actual-cancel-receipt-lost'});
        return new Response('CONTROLLED_CANCEL_RECEIPT_LOST', {status: 503});
      }
      if (!failedSID || faultInjected || !response.ok) return response;
      if (!object(readBody) || !Array.isArray(readBody.ids) || !readBody.ids.every((id): id is string => typeof id === 'string')) return response;
      const target = readBody.ids.find(id => follows.get(id) === failedSID);
      if (!target) return response;
      const frames: unknown = await response.json(); assert.ok(Array.isArray(frames));
      const kept = frames.filter(frame => !object(frame) || frame.id !== target);
      faultInjected = true;
      observations.push({stage: 'exact-follow-terminal-failure', ids: readBody.ids, target,
        otherIds: kept.flatMap(frame => object(frame) && typeof frame.id === 'string' ? [frame.id] : [])});
      return Response.json([...kept, {id: target, type: 'error', error: {
        code: 'session/not-found', message: 'CONTROLLED_TERMINAL_FOLLOW_FAILURE', details: {},
      }}]);
    },
  });
  const ui = page, sessions = await sessionsReady.promise;
  await ui.wait(() => !!ui.sessionId && ui.element('loading-state').hidden && !ui.button('model-toggle').disabled, 'official session baseline ready');
  const retain = async (id: SessionId) => {
    await ui.wait(() => !!sessions.list.getSnapshot().byId[id], 'same Client catalog has the exact SID', true);
    const reference = sessions.retain(id, {source: 'assistantView'}); references.push(reference); return reference;
  };
  const send = async (text: string) => {
    const count = model.calls.length; ui.edit(text); await ui.wait(() => !ui.button('send').disabled, 'ordinary controlled prompt ready', true);
    ui.button('send').click(); await ui.wait(() => model.calls.length === count + 1 && ui.rows('assistant').includes(`fixture-answer-${count + 1}`)
      && ui.button('stop').hidden, 'actual completed controlled answer', true);
  };
  const failFollow = (id: SessionId) => {assert.ok([...follows.values()].includes(id)); failedSID = id; faultInjected = false;};
  t.diagnostic('Controlled terminal remote follow error only; no external model/Native. ' + JSON.stringify(observations));
  return {host, model, ui, retain, send, failFollow, observations,
    clearFault() {failedSID = undefined;}, loseNextCancelReceipt() {dropCancelReceipt = true;},
    promptCount: () => prompts, faultInjected: () => faultInjected};
}

const frame = (page: Page) => new Promise<void>(done => page.dom.window.requestAnimationFrame(() => done()));

test('a terminal official follow failure blocks Send and guide, keeps the draft, and only a fresh official history open restores dispatch', {timeout: 35_000}, async t => {
  const h = await setup(t), {ui} = h, a = ui.sessionId as SessionId;
  await h.send('ORIGINAL-A'); ui.button('new').click();
  await ui.wait(() => ui.sessionId !== a && !ui.button('model-toggle').disabled && ui.element('loading-state').hidden, 'actual B baseline');
  const b = ui.sessionId as SessionId; await h.send('ORIGINAL-B');
  ui.openHistory(a); await ui.wait(() => ui.sessionId === a && ui.rows('assistant').includes('fixture-answer-1'), 'actual A history selected');
  const reference = await h.retain(a), binding = await reference.ready;
  assert.equal(binding.session.getSnapshot().openState, 'open');
  ui.edit('PRESERVED-DRAFT'); const count = h.promptCount(), calls = h.model.calls.length;
  h.failFollow(a);
  await ui.wait(() => binding.session.getSnapshot().openState === 'error', 'official Client owns the terminal follow error', true);
  assert.equal(h.faultInjected(), true); assert.ok(binding.session.getSnapshot().openError);
  assert.equal(ui.element('status').textContent, syncNotice, 'a terminal history failure must not leave a silent blank/healthy composer');
  assert.equal(ui.element('status').classList.contains('error'), true);
  assert.equal(ui.input.disabled, false); assert.equal(ui.input.value, 'PRESERVED-DRAFT'); assert.equal(ui.button('send').disabled, true);
  assert.deepEqual(ui.rows('assistant'), ['fixture-answer-1']);
  ui.button('send').click();
  ui.input.dispatchEvent(new ui.dom.window.KeyboardEvent('keydown', {key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true}));
  await frame(ui); await frame(ui);
  assert.equal(h.promptCount(), count, 'Ctrl+Enter must not bypass the disabled official dispatch gate');
  assert.equal(h.model.calls.length, calls, 'terminal follow failure never replays a user task');
  h.clearFault(); assert.equal(ui.button('send').disabled, true, 'network availability alone does not constitute a new official baseline');
  reference.release(); ui.openHistory(b);
  await ui.wait(() => ui.sessionId === b && ui.rows('assistant').includes('fixture-answer-2'), 'actual B history open');
  ui.openHistory(a);
  await ui.wait(() => ui.sessionId === a && ui.element('loading-state').hidden && ui.rows('assistant').includes('fixture-answer-1'), 'fresh A official history baseline');
  const reopened = await h.retain(a), next = await reopened.ready;
  await ui.wait(() => next.session.getSnapshot().openState === 'open' && !ui.button('send').disabled, 'only an official reopened baseline enables the preserved draft', true);
  assert.equal(ui.input.value, 'PRESERVED-DRAFT'); assert.equal(ui.element('status').textContent, '');
  assert.equal(h.promptCount(), count); assert.equal(h.model.calls.length, calls);
  assert.deepEqual(ui.errors, []);
});

test('a terminal follow failure cannot erase the existing unconfirmed Stop warning or enable empty continuation', {timeout: 30_000}, async t => {
  const h = await setup(t), {ui} = h, id = ui.sessionId as SessionId;
  const reference = await h.retain(id), binding = await reference.ready;
  ui.edit('hold-for-stop'); await ui.wait(() => !ui.button('send').disabled, 'controlled stream ready'); ui.button('send').click();
  await ui.wait(() => h.model.calls.length === 1 && !ui.button('stop').hidden, 'actual provider is running');
  h.loseNextCancelReceipt(); ui.button('stop').click();
  await ui.wait(() => ui.element('status').textContent === stopNotice && ui.button('stop').hidden
    && ui.button('send').dataset.action === 'continue', 'actual cancel completed but its receipt remains unconfirmed to the UI', true);
  assert.equal((await h.host.sessionQuery.readSession(id)).events.some(event => event.type === 'turn/end' && event.data.reason.kind === 'aborted'), true);
  const count = h.promptCount(); h.failFollow(id);
  await ui.wait(() => binding.session.getSnapshot().openState === 'error', 'terminal follow failure after the earlier Stop warning', true);
  assert.equal(ui.element('status').textContent, stopNotice, 'a generic sync error must not replace the existing unconfirmed Stop warning');
  assert.equal(ui.button('send').disabled, true); ui.button('send').click(); await frame(ui); await frame(ui);
  assert.equal(h.promptCount(), count); assert.equal(h.model.calls.length, 1);
  ui.edit('STOP-DRAFT-KEPT'); assert.equal(ui.input.disabled, false); assert.equal(ui.input.value, 'STOP-DRAFT-KEPT');
  assert.equal(ui.button('send').disabled, true); assert.equal(ui.element('status').textContent, stopNotice);
  assert.deepEqual(ui.errors, []);
});

test('terminal follow error also blocks busy Ctrl+Enter guide while the original task remains manually stoppable', {timeout: 30_000}, async t => {
  const h = await setup(t), {ui} = h, id = ui.sessionId as SessionId;
  const reference = await h.retain(id), binding = await reference.ready;
  ui.edit('hold-for-stop'); await ui.wait(() => !ui.button('send').disabled, 'controlled running task sendable'); ui.button('send').click();
  await ui.wait(() => h.model.calls.length === 1 && !ui.button('stop').hidden, 'actual provider is still running');
  ui.edit('PRESERVED-GUIDE-DRAFT'); const count = h.promptCount(); h.failFollow(id);
  await ui.wait(() => binding.session.getSnapshot().openState === 'error', 'official terminal follow error during sampling', true);
  assert.equal(ui.button('send').disabled, true); assert.equal(ui.input.disabled, false);
  ui.input.dispatchEvent(new ui.dom.window.KeyboardEvent('keydown', {key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true}));
  await frame(ui); await frame(ui);
  assert.equal(h.promptCount(), count, 'the busy guide path must not bypass the same official open-state gate');
  assert.equal(h.model.calls.length, 1); assert.equal(ui.input.value, 'PRESERVED-GUIDE-DRAFT');
  ui.edit(''); assert.equal(ui.button('stop').hidden, false); assert.equal(ui.button('stop').disabled, false);
  ui.button('stop').click();
  await ui.wait(async () => (await h.host.sessionQuery.readSession(id)).events.some(event => event.type === 'turn/end'
    && event.data.reason.kind === 'aborted' && event.data.reason.reason.kind === 'user'), 'Stop still reaches the real task despite failed history synchronization', true);
  assert.equal(h.promptCount(), count); assert.equal(h.model.calls.length, 1); assert.deepEqual(ui.errors, []);
});
