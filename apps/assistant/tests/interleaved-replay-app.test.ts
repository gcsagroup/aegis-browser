import assert from 'node:assert/strict';
import {decodeBrowserModelContext} from '../src/browser/model-context.ts';
import {test} from 'node:test';
import {mkdir, mkdtemp, rm, writeFile} from 'node:fs/promises';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomBytes} from 'node:crypto';
import {ToolCallId, type GenerateOptions, type StreamChunk} from '@deepseek-ai/dsh-llm';
import type {SessionId} from '@deepseek-ai/dsh-session/types';
import {startAssistantHost} from '../src/host/host.ts';
import {listenAssistantApp} from '../src/server/app.ts';
import {FixtureModel} from './support/runtime.ts';
import {createNativeFixture} from './support/native.ts';
import {openAppTestPage} from './support/app-page.ts';
import {NativeChannelError} from '../src/browser/native-channel.ts';
import type {BrowserTurnPayload} from '../src/browser/turn-context.ts';
import type {SessionEvent} from '@deepseek-ai/dsh-session/types';
import type {DshWindow} from '@deepseek-ai/dsh-client-modules/client';
import type {ISessions} from '@deepseek-ai/dsh-api-session-controller/client';
import {pendingContinuationSource} from '../src/pending-continuation.ts';
import {continuationPrompt} from '../src/continuation.ts';

/** Observe this page's published service without constructing another Client/view. */
function observeSessions(window: Awaited<ReturnType<typeof openAppTestPage>>['dom']['window'], observe: (sessions: ISessions) => void) {
  type Facade = NonNullable<DshWindow['__ModuleLoader__']>;
  let facade: Facade | undefined;
  Object.defineProperty(window, '__ModuleLoader__', {configurable: true, get: () => facade, set(value: Facade) {
    facade = new Proxy(value, {get(target, property) {
      if (property !== 'create') {const member: unknown = Reflect.get(target, property, target); return typeof member === 'function' ? member.bind(target) : member;}
      const create = target.create;
      return (...args: Parameters<typeof create>) => {
        const modules = create.apply(target, args), entries = modules.entries, start = entries.start;
        entries.start = (...startArgs: Parameters<typeof start>) => {
          startArgs[0].ctx.inject(['sessions'], context => {const service = context.get('sessions') as ISessions | undefined; if (service) observe(service);});
          return start.apply(entries, startArgs);
        };
        return modules;
      };
    }});
  }});
}

class ReplayModel extends FixtureModel {
  readonly plan: ((options: GenerateOptions) => AsyncIterable<StreamChunk>)[] = [];
  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.calls.push(options);
    const next = this.plan.shift(); assert.ok(next, 'each controlled generation is planned'); yield* next(options);
  }
}
const answer = (text: string) => async function* (): AsyncIterable<StreamChunk> {
  yield {type: 'block-start', index: 0, blockType: 'text'};
  yield {type: 'block-end', index: 0, block: {type: 'text', text}};
  yield {type: 'finish', reason: {kind: 'stop'}};
};
const gate = () => ({entered: Promise.withResolvers<void>(), release: Promise.withResolvers<void>()});
async function held(hold: ReturnType<typeof gate>, signal?: AbortSignal) {
  hold.entered.resolve(); signal?.throwIfAborted();
  const stopped = Promise.withResolvers<never>(), abort = () => stopped.reject(signal?.reason);
  signal?.addEventListener('abort', abort, {once: true});
  return Promise.race([hold.release.promise, stopped.promise]).finally(() => {signal?.removeEventListener('abort', abort);});
}
function browserFacts(events: readonly SessionEvent[]): BrowserTurnPayload[] {
  return events.flatMap(event => {
    if (event.type !== 'user/message') return [];
    const source = event.data.source as {kind: string; form?: string; sections?: readonly {name: string; text: string}[]};
    return source.kind === 'runtime-context' && source.form === 'snapshot' ? (source.sections ?? [])
      .filter(section => section.name === 'aegis.browser-turn-context').map(section => decodeBrowserModelContext(JSON.parse(section.text)) as unknown as BrowserTurnPayload) : [];
  });
}

/** One uninterrupted scenario, including background work and cross-module
 * failure. Controlled Native/model/search facts, real compiled UI/Host/Client. */
for (const changeSharing of [false, true]) for (const delivery of ['queue', 'steer'] as const) for (const ending of ['error', 'aborted'] as const)
test(`continuous log replay (${changeSharing ? 'sharing changes' : 'unchanged sharing'}, ${delivery}, ${ending})`, {timeout: 50_000}, async t => {
  const base = fileURLToPath(new URL('../../.artifacts/composer-feedback-20261125/', import.meta.resolve('@gcsa-aegis/assistant/package.json')));
  await mkdir(base, {recursive: true}); const root = await mkdtemp(join(base, 'continuous-home-'));
  const evidence = await mkdtemp(join(base, `replay-${changeSharing ? 'changed' : 'unchanged'}-`));
  const model = new ReplayModel(), native = createNativeFixture(), first = gate(), search = gate(), failure = gate(), recovery = gate(), correctionPreparation = gate();
  let pageSessions: ISessions | undefined, reference: ReturnType<ISessions['retain']> | undefined;
  let queuedSelection: {sessionId: SessionId; requestId: string; selectionKey: string} | undefined, queuedHttpRequests = 0;
  let armCorrection = false, correctionRequestId: string | undefined;
  const trace: {operation: string; sessionId: string; users: number; answers: number; statusError: boolean}[] = [];
  const preparations: {requestId: string; outcome: string; code?: string}[] = [];
  const prepare = native.browser.prepare.bind(native.browser);
  native.browser.prepare = async request => {
    // In the guide variant, change sharing before this exact new request is prepared.
    if (delivery === 'steer' && correctionRequestId !== undefined && request.requestId === correctionRequestId) await held(correctionPreparation, request.signal);
    try {const result = await prepare(request); preparations.push({requestId: request.requestId, outcome: result.status}); return result;}
    catch (error) {preparations.push({requestId: request.requestId, outcome: 'error', code: error instanceof NativeChannelError ? error.code : 'other'}); throw error;}
  };
  let searches = 0, settingsRequests = 0;
  const host = await startAssistantHost({dataRoot: root, skills: false, contextualTitles: false, browserContext: native.browser,
    model: {provider: 'continuous-replay', model: 'fixture'}, search: {id: 'exa-mcp', async search(request, signal) {
      searches++; await held(search, signal); return {provider: 'exa-mcp', query: request.query, retrievedAt: new Date().toISOString(),
        sources: [{url: 'https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/429', title: 'MDN 429', snippet: 'Too Many Requests'}], truncated: false};
    }}, prepare(ctx) {ctx.inject(['llm'], child => child.llm.registerAdapter(['continuous-replay'], model));}});
  native.browser.configureSessions({async createSession() {return (await host.sessionController.create({})).sessionId;},
    async verifySession(sessionId) {await host.sessionController.page({address: {kind: 'session', sessionId: sessionId as SessionId}, maxMessages: 1}, AbortSignal.timeout(5000));}});
  const app = await listenAssistantApp(host, randomBytes(32).toString('hex'), {browser: native.browser});
  const scope = await native.open('continuous-replay');
  native.navigate(scope.tabId, {url: 'https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/429', title: 'MDN 429', text: 'SHARED-A: 429 Too Many Requests'});
  const page = await openAppTestPage({origin: app.origin, token: scope.token,
    initializeWindow(window) {observeSessions(window, value => {pageSessions = value;});}, async beforeRequest(request) {
    if (new URL(request.url).pathname === '/bridge/browser/settings') {settingsRequests++; return Response.json({error: 'controlled settings outage'}, {status: 503});}
    if (new URL(request.url).pathname !== '/bridge/api/session/prompt' || !queuedSelection && !armCorrection) return;
    const frame: unknown = await request.clone().json(); assert.ok(frame && typeof frame === 'object' && 'payload' in frame);
    const payload = frame.payload; assert.ok(payload && typeof payload === 'object' && 'args' in payload);
    const args = payload.args; assert.ok(args && typeof args === 'object' && 'request' in args);
    const prompt = args.request; assert.ok(prompt && typeof prompt === 'object' && 'requestId' in prompt && typeof prompt.requestId === 'string'
      && 'sessionId' in prompt && 'mode' in prompt);
    if (queuedSelection?.requestId === prompt.requestId) {
      assert.equal(prompt.sessionId, queuedSelection.sessionId); assert.equal(prompt.mode, 'queue');
      assert.equal(request.headers.get('x-aegis-selection'), null);
      request.headers.set('x-aegis-selection', queuedSelection.selectionKey); queuedHttpRequests++;
    }
    if (armCorrection) {assert.equal(prompt.sessionId, originalId); assert.equal(prompt.mode, 'steer'); correctionRequestId = prompt.requestId; armCorrection = false;}
  }});
  const record = (operation: string) => trace.push({operation, sessionId: page.sessionId, users: page.rows('user').length, answers: page.rows('assistant').length,
    statusError: page.element('status').classList.contains('error')});
  const send = async (text: string, steer = false) => {page.edit(text); await page.wait(() => !page.button('send').disabled, 'replay draft ready', true);
    if(steer)page.input.dispatchEvent(new page.dom.window.KeyboardEvent('keydown',{key:'Enter',ctrlKey:true,bubbles:true,cancelable:true}));else page.button('send').click();};
  t.after(async () => {
    try {
      // Snapshot the failed phase before cleanup releases any model/preparation gate.
      await writeFile(join(evidence, 'trace.json'), JSON.stringify(trace, null, 2));
      await writeFile(join(evidence, 'events.json'), JSON.stringify({calls: model.calls.length, preparations,
        sessions: host.sessions.list().map(session => ({id: session.id, events: session.snapshotEvents().flatMap(event =>
          event.type === 'turn/start' || event.type === 'turn/end' ? [{type: event.type, seq: event.seq, data: event.data}] : [])}))}, null, 2));
    } finally {
      first.release.resolve(); search.release.resolve(); failure.release.resolve(); recovery.release.resolve(); correctionPreparation.release.resolve();
      reference?.release(); await page.close(); await app.dispose(); await host.fiber.dispose(); await native.close();
      assert.equal(dirname(resolve(root)), resolve(base)); await rm(root, {recursive: true, force: true});
    }
  });
  t.diagnostic(`Isolated continuous replay evidence: ${evidence}`);
  await page.wait(() => !!page.sessionId && !page.input.disabled && !page.sharingPending, 'replay native selection');
  const originalId = page.sessionId as SessionId;
  assert.ok(pageSessions); await page.wait(() => !!pageSessions?.list.getSnapshot().byId[originalId], 'same replay page knows the Session');
  reference = pageSessions.retain(originalId, {source: 'assistantView'}); const binding = await reference.ready;
  const queued = async (text: string) => {
    await page.wait(() => binding.session.getSnapshot().running, 'official Client sees the live request before queue setup', true);
    const state = await native.browser.state(scope.id); assert.equal(state.sessionId, originalId); assert.equal(state.activeTabId, scope.tabId); assert.ok(state.selectionKey);
    const submission = binding.session.beginSubmission({mode: 'queue', text, attachments: []}), beforeHttp = queuedHttpRequests;
    queuedSelection = {sessionId: originalId, requestId: submission.requestId, selectionKey: state.selectionKey};
    assert.equal((await binding.session.prompt([{type: 'text', text}], 'queue', undefined, submission.requestId)).ok, true);
    assert.equal(queuedHttpRequests, beforeHttp + 1, 'the exact queue RPC uses the same authenticated carrier and selection');
    const events = host.sessions.get(originalId)!.snapshotEvents();
    const accepted = events.flatMap(event => event.type === 'agent/inbox/spliced' && event.data.target === 'next-turn' ? event.data.inserted : [])
      .find(message => message.source.kind === 'user' && 'rpcId' in message.source && message.source.rpcId === submission.requestId);
    assert.ok(accepted); assert.equal(events.some(event => event.type === 'user/message' && event.data.id === accepted.id), false, 'queued occurrence is not claimed before its gate settles');
    return accepted;
  };
  model.plan.push(async function* (options) {await held(first, options.signal); yield* answer('第一点：临时保存。第二点：加速和省流量。第三点：过期更新。')();}, answer('第二点：就像把常用的书放在身边，不用每次跑去借。'));
  await send('用三点解释浏览器缓存'); await first.entered.promise;
  await page.wait(() => page.input.value === '' && !page.button('stop').hidden, 'replay first accepted'); record('first question running');
  const correctionText = '把第二点改成面向小学生的说法';
  const correction = await (async () => {
    if (delivery === 'queue') {
      const accepted = await queued(correctionText);
      await page.wait(() => page.element('input-delivery').textContent!.includes('把第二点'), 'replay correction queued'); return accepted;
    }
    armCorrection = true; await send(correctionText, true); await correctionPreparation.entered.promise;
    assert.ok(correctionRequestId); assert.equal(model.calls[0]!.signal?.aborted, true, 'guide interrupts the old sampler before background switching');
    const accepted = host.sessions.get(originalId)!.snapshotEvents().flatMap(event => event.type === 'agent/inbox/spliced' ? event.data.inserted : [])
      .find(message => message.source.kind === 'user' && 'rpcId' in message.source && message.source.rpcId === correctionRequestId);
    assert.ok(accepted); await page.wait(() => page.input.value === '', 'guide correction accepted'); return accepted;
  })();
  page.edit('保留这份草稿，不要发送'); record('follow-up accepted and another draft retained');

  native.addTab({tabId: 'replay-B', title: 'Selenium form', url: 'https://www.selenium.dev/selenium/web/web-form.html', text: 'SHARED-B MUST NOT LEAK TO FIRST CALL',
    creation: {kind: 'existing', userInitiated: null}, activate: true});
  await page.wait(() => page.sessionId !== originalId && !page.input.disabled && !page.sharingPending, 'replay switched to another tab');
  const otherId = page.sessionId; page.edit('另一个标签的草稿'); record('switch away while original generation is held');
  native.activate(scope.tabId);
  await page.wait(() => page.sessionId === originalId && page.input.value === '保留这份草稿，不要发送' && !page.sharingPending, 'replay original draft restored');
  if (changeSharing) {page.toggleCurrentSharing(); await page.wait(() => !page.sharingPending, 'replay unshare current page'); page.closePicker();}
  assert.equal(model.calls[0]!.signal?.aborted, delivery === 'steer', 'only the explicit guide interrupts sampling; ordinary background switching does not');
  assert.doesNotMatch(JSON.stringify(model.calls[0]!.messages), /SHARED-B MUST NOT LEAK/); record('return and change sharing');

  page.button('more').click();
  await page.wait(() => !page.element('history-panel').hidden && !page.button('conversation-settings-open').hidden
    && !page.button('conversation-settings-open').disabled, 'replay visible settings menu action');
  page.button('conversation-settings-open').click();
  const settingsError = '设置页打开结果未能确认，请检查浏览器标签页后重试。';
  await page.wait(() => settingsRequests === 1 && page.element('status').classList.contains('error')
    && page.element('status').textContent === settingsError, 'replay settings command fails visibly', true).catch(error=>{
      t.diagnostic(JSON.stringify({phase:'settings-failure-observation',settingsRequests,sid:page.sessionId,originalId,
        users:page.rows('user').length,answers:page.rows('assistant').length,inputDisabled:page.input.disabled,
        panelHidden:page.element('history-panel').hidden,configureDisabled:page.button('conversation-settings-open').disabled,
        status:page.element('status').textContent,statusError:page.element('status').classList.contains('error'),
        nativeMethods:native.requests.slice(-8).map(packet=>packet.method)}));
      throw error;
    });
  assert.doesNotMatch(page.element('status').textContent!, /controlled settings outage/);
  assert.equal(page.element('history-panel').hidden, true, 'the settings menu is consumed synchronously on activation');
  assert.equal(model.calls[0]!.signal?.aborted, delivery === 'steer'); record('settings failure leaves chat running');
  const readsBeforeCompletion = native.requests.filter(packet => packet.method === 'context/read').length;
  first.release.resolve(); correctionPreparation.release.resolve();
  const initialAnswers = delivery === 'queue' ? 2 : 1;
  await page.wait(() => page.rows('assistant').length === initialAnswers && page.button('stop').hidden, 'replay original and correction finish', true);
  assert.equal(settingsRequests, 1); assert.equal(page.element('status').textContent, settingsError);
  assert.equal(page.input.value, '保留这份草稿，不要发送'); assert.equal(model.calls.length, 2);
  const correctedEvents = host.sessions.get(originalId)!.snapshotEvents();
  assert.equal(correctedEvents.filter(event => event.type === 'user/message' && event.data.id === correction.id).length, 1);
  assert.equal(model.calls[1]!.messages.findLast(message => message.source?.kind === 'user')?.id, correction.id);
  assert.deepEqual(correctedEvents.filter(event => event.type === 'turn/end').map(event => event.data.reason.kind), Array.from({length: initialAnswers}, () => 'completed'));
  if (delivery === 'steer') assert.deepEqual(page.rows('assistant'), ['第二点：就像把常用的书放在身边，不用每次跑去借。'], 'no answer is fabricated for the interrupted sampler without text');
  if (changeSharing) {
    const events = host.sessions.get(originalId)!.snapshotEvents();
    const contexts = browserFacts(events);
    const changed = contexts.at(-1)!;
    assert.equal(changed.preparationError, 'scope-changed'); assert.deepEqual(changed.sources, []);
    assert.equal(changed.capabilities.pageActions, false); assert.equal(changed.capabilities.pageRead, false);
    assert.equal(changed.linkedSources, undefined);
    assert.equal(native.requests.filter(packet => packet.method === 'context/read').length, readsBeforeCompletion,
      'an accepted text follow-up does not renew stale webpage reading authority');
  }
  native.activate('replay-B'); await page.wait(() => page.sessionId === otherId && page.input.value === '另一个标签的草稿'
    && !page.element('status').classList.contains('error'), 'replay other draft intact after settings error', true);
  native.activate(scope.tabId); await page.wait(() => page.sessionId === originalId && page.input.value === '保留这份草稿，不要发送', 'replay back to original again');
  record('both turns complete and both drafts survive repeated switches');

  model.plan.push(async function* () {
    yield {type: 'block-start', index: 0, blockType: 'tool-call'};
    yield {type: 'block-end', index: 0, block: {type: 'tool-call', id: ToolCallId('continuous-search'), name: 'web_search', arguments: JSON.stringify({query: 'MDN HTTP 429 official'})}};
    yield {type: 'finish', reason: {kind: 'tool-calls'}};
  }, answer('检索摘要：429 表示请求过多。[MDN 429](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/429)'));
  await send('搜索 MDN429，并附这次取得的来源'); await search.entered.promise;
  await page.wait(() => page.input.value === '', 'replay search accepted'); page.edit('搜索时继续写的草稿');
  native.activate('replay-B'); await page.wait(() => page.sessionId === otherId, 'replay search continues in background');
  native.activate(scope.tabId); await page.wait(() => page.sessionId === originalId && page.input.value === '搜索时继续写的草稿', 'replay return during search');
  if (changeSharing) {page.toggleCurrentSharing(); await page.wait(() => !page.sharingPending, 'replay update sharing during public search'); page.closePicker();}
  search.release.resolve();
  await page.wait(() => page.rows('assistant').length === initialAnswers + 1 && page.button('stop').hidden, 'replay public search completes');
  assert.equal(searches, 1); assert.equal(page.input.value, '搜索时继续写的草稿'); record('search completes after switch, return, sharing and draft changes');

  model.plan.push(async function* (options) {
    await held(failure, options.signal);
    yield {type: 'finish', reason: {kind: 'error', failure: {code: 'PI_AI_ERROR', message: 'controlled input preparation failure'}}};
  }, async function* (options) {await held(recovery, options.signal); yield* answer('已继续处理原先接收的消息。')();});
  await send('读取当前共享页面'); await failure.entered.promise;
  await page.wait(() => page.input.value === '', 'replay failing request accepted');
  const acceptedFollowup = await queued('再用一句话说明');
  await page.wait(() => page.input.value === '' && page.element('input-delivery').textContent!.includes('再用一句话'), 'replay follow-up accepted before failure');
  if (ending === 'error') failure.release.resolve(); else page.button('stop').click();
  await page.wait(() => page.button('stop').hidden && host.sessions.get(originalId)!.snapshotEvents()
    .some(event => event.type === 'turn/end' && event.data.reason.kind === ending), 'replay formal failure visible', true);
  record('formal failure retains accepted follow-up');
  const failedEnd = host.sessions.get(originalId)!.snapshotEvents().findLast(event => event.type === 'turn/end'); assert.ok(failedEnd?.type === 'turn/end'); assert.equal(failedEnd.data.reason.kind, ending);
  // Host settlement and hidden Stop do not prove that the Client Inbox,
  // admission cleanup and current Native binding have all synchronized.
  // Wait for the exact public recovery control, not an arbitrary enabled Send.
  await page.wait(() => !page.button('send').disabled && page.button('send').dataset.action === 'resume-pending'
    && page.button('send').dataset.ownerSession === originalId && page.button('send').dataset.ownerTurn === String(failedEnd.data.turn),
  'replay exact pending recovery action synchronized', true);
  assert.equal(page.button('send').disabled, false, 'accepted pending input must have an explicit recovery path after a formal failure');
  native.navigate(scope.tabId, {text: 'NEW-SCOPE-739-MUST-NOT-ENTER-OLDER-QUESTION'});
  await page.wait(() => !page.sharingPending && !page.button('send').disabled, 'replay new page does not rewrite accepted pending scope', true);
  page.button('send').click(); page.button('send').click(); await recovery.entered.promise;
  assert.equal(JSON.stringify(model.calls.at(-1)!.messages).includes('NEW-SCOPE-739-MUST-NOT-ENTER-OLDER-QUESTION'), false,
    'an explicit recovery does not silently replace the original pending message scope with its new cue scope');
  const recoveredFacts = browserFacts(host.sessions.get(originalId)!.snapshotEvents()).at(-1)!;
  assert.equal(recoveredFacts.preparationError, 'scope-changed'); assert.deepEqual(recoveredFacts.sources, []);
  assert.equal(recoveredFacts.capabilities.pageRead, false); assert.equal(recoveredFacts.capabilities.pageActions, false);
  native.activate('replay-B'); await page.wait(() => page.sessionId === otherId, 'replay switch after recovery admission', true);
  native.activate(scope.tabId); await page.wait(() => page.sessionId === originalId, 'replay return while recovery model is held', true);
  recovery.release.resolve();
  await page.wait(() => page.rows('assistant').includes('已继续处理原先接收的消息。') && page.button('stop').hidden, 'replay queued input recovered once', true);
  const events = (await host.sessionQuery.readSession(originalId)).events;
  const texts = events.flatMap(event => event.type === 'user/message' && event.data.source.kind === 'user'
    ? [event.data.content.filter(part => part.type === 'text').map(part => part.text).join('')] : []);
  assert.equal(texts.filter(text => text === '再用一句话说明').length, 1);
  const controls=events.flatMap(event=>event.type==='user/message'&&pendingContinuationSource(event.data.source)?[event.data]:[]);assert.equal(controls.length,1);
  const control=controls[0]!,controlSource=pendingContinuationSource(control.source);assert.ok(controlSource);
  assert.equal(controlSource.ownerSessionId,originalId);assert.equal(controlSource.parentTurn,failedEnd.data.turn);assert.equal(controlSource.parentEndSeq,Number(failedEnd.seq));
  assert.equal(controlSource.actionId,`pending-${failedEnd.data.turn}-${Number(failedEnd.seq)}`);
  const cue=control.content.flatMap(part=>part.type==='text'?[part.text]:[]).join('');assert.equal(cue,continuationPrompt('pending',ending==='aborted'?'user-stop':'error'));
  assert.ok(model.calls.at(-1)!.messages.some(message=>message.id===control.id&&pendingContinuationSource(message.source)?.actionId===controlSource.actionId
    &&message.content.some(part=>part.type==='text'&&part.text===cue)));
  assert.equal(texts.includes(cue),false,'the control does not invent a new ordinary user input');
  const originalPending = events.find(event => event.type === 'user/message' && event.data.source.kind === 'user'
    && event.data.content.some(part => part.type === 'text' && part.text === '再用一句话说明'));
  assert.ok(originalPending?.type === 'user/message' && 'rpcId' in originalPending.data.source);
  assert.equal(originalPending.data.id,acceptedFollowup.id);assert.equal(events.filter(event=>event.type==='user/message'&&event.data.id===acceptedFollowup.id).length,1);
  assert.equal(model.calls.at(-1)!.messages.findLast(message=>message.source?.kind==='user')?.id,acceptedFollowup.id);
  assert.equal(recoveredFacts.requestId, originalPending.data.source.rpcId);
  assert.equal([...page.element('messages').querySelectorAll<HTMLElement>('.assistant-turn')].find(row=>row.dataset.questionId===acceptedFollowup.id)
    ?.querySelector<HTMLButtonElement>('.copy-answer')?.hidden,false,'the recovered answer keeps the original pending owner');
  assert.equal(page.errors.length, 0); record('recovery finishes once without replaying messages or actions');
});

test('a Native CU observation followed by steering retires the old action owner before answering the new input', {timeout: 30_000}, async t => {
  const base = fileURLToPath(new URL('../../.artifacts/composer-feedback-20261125/', import.meta.resolve('@gcsa-aegis/assistant/package.json')));
  await mkdir(base, {recursive: true}); const root = await mkdtemp(join(base, 'cu-steer-home-'));
  const model = new ReplayModel(), beforeSteer = gate(), afterSteer = gate();
  const native = createNativeFixture({preauthorizedActions: true, actionReply(method, payload) {
    if (method === 'context/action-begin') return {accepted: true};
    if (method === 'context/action-end') return {inputStopped: true};
    return {sourceId: payload.document.tabId, documentId: payload.document.documentId, url: payload.document.url,
      status: 'observed', ref: '12345678-1234-1234-1234-123456789abc', nodes: [], truncated: false, inputStopped: true,
      view: {active: true, rootScroller: null}};
  }});
  const host = await startAssistantHost({dataRoot: root, skills: false, contextualTitles: false, browserContext: native.browser,
    model: {provider: 'cu-steer-replay', model: 'fixture'}, prepare(ctx) {ctx.inject(['llm'], child => child.llm.registerAdapter(['cu-steer-replay'], model));}});
  native.browser.configureSessions({async createSession() {return (await host.sessionController.create({})).sessionId;}, async verifySession() {}});
  const app = await listenAssistantApp(host, randomBytes(32).toString('hex'), {browser: native.browser}), scope = await native.open('cu-steer');
  const page = await openAppTestPage({origin: app.origin, token: scope.token});
  t.after(async () => {beforeSteer.release.resolve(); afterSteer.release.resolve(); await page.close(); await app.dispose(); await host.fiber.dispose(); await native.close();
    assert.equal(dirname(resolve(root)), resolve(base)); await rm(root, {recursive: true, force: true});});
  await page.wait(() => !!page.sessionId && !page.input.disabled && !page.sharingPending, 'CU steering selection');
  const sid = page.sessionId as SessionId;
  model.plan.push(async function* () {
    yield {type: 'block-start', index: 0, blockType: 'tool-call'};
    yield {type: 'block-end', index: 0, block: {type: 'tool-call', id: ToolCallId('cu-steer-observe'), name: 'browser_observe', arguments: JSON.stringify({source_id: scope.tabId})}};
    yield {type: 'finish', reason: {kind: 'tool-calls'}};
  }, async function* (options) {await held(beforeSteer, options.signal); yield* answer('已完成一次页面观察。')();},
  async function* (options) {await held(afterSteer, options.signal); yield* answer('书签用于保存网页地址。')();});
  page.edit('观察当前共享页面'); await page.wait(() => !page.button('send').disabled, 'CU request ready'); page.button('send').click(); await beforeSteer.entered.promise;
  const opened = native.requests.find(packet => packet.method === 'context/action-begin'); assert.ok(opened);
  const oldRequest = String(opened.payload.requestId); assert.equal(native.browser.actionExecutionEnded(sid, oldRequest), false);
  page.edit('换成普通问答：书签是什么？'); await page.wait(() => !page.button('send').disabled, 'new direction ready');
  page.input.dispatchEvent(new page.dom.window.KeyboardEvent('keydown',{key:'Enter',ctrlKey:true,bubbles:true,cancelable:true}));
  await page.wait(() => page.input.value === '', 'new direction admitted'); beforeSteer.release.resolve(); await afterSteer.entered.promise;
  assert.equal(native.browser.actionExecutionEnded(sid, oldRequest), true, 'new RPC context cannot leave the previous CU request live');
  assert.equal(native.requests.filter(packet => packet.method === 'context/action-end' && packet.payload.requestId === oldRequest).length, 1);
  afterSteer.release.resolve(); await page.wait(() => page.rows('assistant').includes('书签用于保存网页地址。') && page.button('stop').hidden, 'steered answer completes');
  const events = host.sessions.get(sid)!.snapshotEvents();
  assert.deepEqual(events.filter(event => event.type === 'turn/end').map(event => event.data.reason.kind), ['completed']);
  assert.equal(native.requests.filter(packet => packet.method === 'context/action' && packet.payload.query.operation === 'observe').length, 1);
});
