import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {mkdtemp, mkdir, rm, writeFile} from 'node:fs/promises';
import {basename, dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {createUserMessage, ToolCallId, type GenerateOptions, type StreamChunk} from '@deepseek-ai/dsh-llm';
import type {SessionId} from '@deepseek-ai/dsh-session/types';
import {startAssistantHost} from '../src/host/host.ts';
import {executePendingContinuation} from '../src/host/pending-continuation.ts';
import {pendingContinuationIntent, pendingContinuationSource, type PendingContinuationIntent} from '../src/pending-continuation.ts';
import {regenerationInputs} from '../src/regeneration.ts';
import {browserContextNotice} from '../src/client/browser-context.ts';
import {conversationText} from '../src/client/conversation-export.ts';
import {listenAssistantApp} from '../src/server/app.ts';
import {FixtureModel} from './support/runtime.ts';
import {createNativeFixture} from './support/native.ts';
import {openAppTestPage} from './support/app-page.ts';
import type {DshWindow} from '@deepseek-ai/dsh-client-modules/client';
import type {ISessions} from '@deepseek-ai/dsh-api-session-controller/client';

type Page = Awaited<ReturnType<typeof openAppTestPage>>;
// Existing native-session-initialization seam: observe this page's actual service.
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
const bounded = <T>(promise: Promise<T>) => Promise.race([promise, delay(5000, undefined, {ref: false}).then((): never => {throw new Error('controlled pending gate expired');})]);

async function setup(t: TestContext, options: {lostReceipt?: boolean; holdResume?: boolean} = {}) {
  const base = fileURLToPath(new URL('../.artifacts/pending-continuation-command/', import.meta.url));
  await mkdir(base, {recursive: true}); const root = await mkdtemp(join(base, 'profile-'));
  const searching = Promise.withResolvers<void>(), releaseSearch = Promise.withResolvers<void>(), searchAborted = Promise.withResolvers<void>();
  const resuming = Promise.withResolvers<void>(), releaseResume = Promise.withResolvers<void>(), releaseReceipt = Promise.withResolvers<void>();
  let searches = 0, prompts = 0, continuations = 0, sessions: ISessions | undefined;
  let diagnosticAgent: import('@deepseek-ai/dsh-agent').Agent | undefined;
  let diagnosticBinding: Awaited<ReturnType<ISessions['retain']>['ready']> | undefined;
  const trace: object[] = [];
  class Model extends FixtureModel {
    override async *stream(input: GenerateOptions): AsyncIterable<StreamChunk> {
      this.calls.push(input);
      if (this.calls.length === 1) {
        yield {type: 'block-start', index: 0, blockType: 'tool-call'};
        yield {type: 'block-end', index: 0, block: {type: 'tool-call', id: ToolCallId('pending-search'), name: 'web_search', arguments: '{"query":"controlled pending boundary"}'}};
        yield {type: 'finish', reason: {kind: 'tool-calls'}}; return;
      }
      resuming.resolve();
      if (options.holdResume) {
        await Promise.race([releaseResume.promise, new Promise<void>(done => input.signal?.addEventListener('abort', () => done(), {once: true}))]);
        input.signal?.throwIfAborted();
      }
      yield {type: 'block-start', index: 0, blockType: 'text'};
      yield {type: 'block-end', index: 0, block: {type: 'text', text: `PENDING-DONE-${this.calls.length}`}};
      yield {type: 'finish', reason: {kind: 'stop'}};
    }
  }
  const model = new Model(), native = createNativeFixture();
  const host = await startAssistantHost({dataRoot: root, skills: false, contextualTitles: false, browserContext: native.browser,
    model: {provider: 'pending-only', model: 'fixture'}, search: {id: 'exa-mcp', async search(request, signal) {
      const aborted = () => searchAborted.resolve(); signal?.addEventListener('abort', aborted, {once: true});
      if (signal?.aborted) aborted();
      searches++; searching.resolve();
      try {
        await releaseSearch.promise;
        return {provider: 'exa-mcp', query: request.query, retrievedAt: new Date().toISOString(), sources: [], truncated: false};
      } finally {signal?.removeEventListener('abort', aborted);}
    }}, prepare(context) {context.inject(['llm'], child => child.llm.registerAdapter(['pending-only'], model));}});
  native.browser.configureSessions({async createSession() {return (await host.sessionController.create({})).sessionId;},
    async verifySession(sessionId) {await host.sessionController.page({address: {kind: 'session', sessionId: sessionId as SessionId}, maxMessages: 1}, AbortSignal.timeout(5000));}});
  const app = await listenAssistantApp(host, '5'.repeat(64), {browser: native.browser}), surface = await native.open('pending-command');
  native.navigate(surface.tabId, {url: 'https://example.test/original', text: 'ORIGINAL-PENDING-MATERIAL'});
  let page: Page | undefined, reference: ReturnType<ISessions['retain']> | undefined;
  t.after(async () => {
    try {
      const state = diagnosticBinding?.session.getSnapshot();
      await writeFile(join(base, basename(root) + '.evidence.json'), JSON.stringify({test: t.name, trace, searches, prompts, continuations,
        modelInputs: model.calls.map(input => input.messages), events: diagnosticAgent?.session.snapshotEvents(),
        inbox: diagnosticAgent && {step: diagnosticAgent.inbox.nextStep, turn: diagnosticAgent.inbox.nextTurn},
        client: state && {running: state.running, pendingSubmissions: state.pendingSubmissions},
        ui: page && {sid: page.sessionId, input: page.input.value, status: page.element('status').textContent,
          pending: page.element('input-delivery').textContent, loadingHidden: page.element('loading-state').hidden,
          send: {action: page.button('send').dataset.action, hidden: page.button('send').hidden, disabled: page.button('send').disabled},
          answers: page.rows('assistant'), errors: page.errors}}, null, 2));
    } finally {
      releaseSearch.resolve(); releaseResume.resolve(); releaseReceipt.resolve(); reference?.release();
      await page?.close(); await app.dispose(); await host.fiber.dispose(); await native.close();
      assert.equal(dirname(resolve(root)), resolve(base)); await rm(root, {recursive: true, force: true});
    }
  });
  page = await openAppTestPage({origin: app.origin, token: surface.token, initializeWindow(window) {observeSessions(window, value => {sessions = value;});},
    async beforeRequest(request) {if (new URL(request.url).pathname === '/bridge/api/session/prompt') prompts++;},
    async afterResponse(request) {
      if (new URL(request.url).pathname !== '/bridge/answer/continue-pending') return;
      continuations++;
      if (options.lostReceipt) {await releaseReceipt.promise; throw new Error('controlled lost command receipt');}
    }});
  const ui = page;
  await ui.wait(() => !!ui.sessionId && !ui.input.disabled && !ui.sharingPending, 'pending Client ready');
  const sid = ui.sessionId as SessionId; assert.ok(sessions);
  await ui.wait(() => !!sessions?.list.getSnapshot().byId[sid] && ui.element('loading-state').hidden
    && !ui.button('new').disabled, 'same Client catalog knows the Native SID');
  reference = sessions.retain(sid, {source: 'assistantView'}); const binding = await reference.ready;
  const resolved = await host.sessionController.resolveAgent(sid); assert.ok('agent' in resolved); const agent = resolved.agent;
  diagnosticAgent = agent; diagnosticBinding = binding;
  const events = () => agent.session.snapshotEvents();
  const controls = () => events().flatMap(event => event.type === 'user/message' && pendingContinuationSource(event.data.source) ? [event.data] : []);
  const send = async (text: string) => {ui.edit(text); await ui.wait(() => !ui.button('send').disabled, 'pending input ready', true); ui.button('send').click(); await ui.wait(() => ui.input.value === '', 'pending accepted', true);};
  await send('开始受控搜索'); await bounded(searching.promise); await send('只处理这条原消息');
  const pending = agent.inbox.nextStep.find(message => message.source.kind === 'user'); assert.ok(pending);
  await ui.wait(() => !ui.button('stop').hidden && !ui.button('stop').disabled, 'actual Stop control ready', true);
  ui.button('stop').click(); await bounded(searchAborted.promise); releaseSearch.resolve();
  await ui.wait(() => ui.button('stop').hidden && ui.button('send').dataset.action === 'resume-pending' && !ui.button('send').disabled, 'official Stop with pending', true);
  await agent.whenIdle();
  const end = events().findLast(event => event.type === 'turn/end'); assert.ok(end?.type === 'turn/end'); assert.equal(end.data.reason.kind, 'aborted');
  const intent = {actionId: `pending-${end.data.turn}-${Number(end.seq)}`, endedTurn: end.data.turn, endSeq: Number(end.seq)};
  return {host, app, native, surface, ui, binding, agent, sid, intent, pending, model, events, controls, send, releaseReceipt, releaseResume, resuming, trace,
    counts: () => ({searches, prompts, continuations})};
}

test('pending command keeps the original question and scope despite a lost receipt and double click', {timeout: 30_000}, async t => {
  const h = await setup(t, {lostReceipt: true});
  h.native.navigate(h.surface.tabId, {url: 'https://example.test/later', text: 'LATER-MUST-NOT-ENTER-PENDING'});
  await h.ui.wait(() => !h.ui.sharingPending, 'later document settled', true);
  h.ui.button('send').click(); h.ui.button('send').click();
  await h.ui.wait(() => h.ui.rows('assistant').includes('PENDING-DONE-2') && h.ui.button('stop').hidden, 'pending formal answer before lost receipt', true);
  h.ui.edit('未发送草稿');
  await h.ui.wait(() => !h.ui.button('send').disabled, 'durable acceptance releases command carrier', true);
  assert.equal(h.ui.input.value, '未发送草稿'); assert.equal(h.counts().prompts, 2); assert.equal(h.counts().searches, 1);
  assert.equal(h.controls().length, 1); assert.equal(h.counts().continuations, 1);
  assert.equal(h.events().filter(event => event.type === 'user/message' && event.data.id === h.pending.id).length, 1);
  assert.equal(h.model.calls[1]!.messages.findLast(message => message.source?.kind === 'user')?.id, h.pending.id);
  assert.equal(JSON.stringify(h.model.calls[1]!.messages).includes('LATER-MUST-NOT-ENTER-PENDING'), false);
  assert.ok([...h.ui.element('messages').querySelectorAll<HTMLElement>('.assistant-turn')]
    .find(row => row.dataset.questionId === h.pending.id)?.querySelector<HTMLButtonElement>('.copy-answer')?.hidden === false);
  const completed = h.events().findLast(event => event.type === 'turn/end');
  assert.ok(completed?.type === 'turn/end'); assert.equal(completed.data.reason.kind, 'completed');
  const started = h.events().find(event => event.type === 'turn/start' && event.data.turn === completed.data.turn);
  assert.ok(started?.type === 'turn/start');
  const formalScope = h.events().flatMap(event => event.type === 'user/message'
    && Number(event.seq) > Number(started.seq) && Number(event.seq) < Number(completed.seq)
    ? [browserContextNotice(event.data.source)] : []).find(notice => notice?.label === '共享范围或页面已变化');
  const modelScope = h.model.calls[1]!.messages.map(message => browserContextNotice(message.source))
    .find(notice => notice?.label === '共享范围或页面已变化');
  assert.ok(formalScope?.unavailable && formalScope.scopeNote, 'the formal resumed turn retains its changed-scope fact');
  assert.ok(modelScope?.unavailable && modelScope.scopeNote, 'the model receives the same changed-scope boundary');
  assert.equal(modelScope.scopeNote, formalScope.scopeNote);
  const pendingAnswer = [...h.ui.element('messages').querySelectorAll<HTMLElement>('.assistant-turn')]
    .find(row => row.dataset.questionId === h.pending.id);
  assert.ok(pendingAnswer);
  const terminalNotice = pendingAnswer.querySelector<HTMLParagraphElement>('.turn-notice'); assert.ok(terminalNotice);
  const answerText = [...pendingAnswer.querySelectorAll<HTMLElement>('.turn-answers > .message.assistant')]
    .map(node => node.textContent ?? '').join('');
  assert.equal(answerText, 'PENDING-DONE-2');
  assert.equal(pendingAnswer.querySelectorAll('.turn-answers > .workspace-preview').length, 1,
    'the browser preview remains separate from the complete assistant answer text');
  // Keep the source fact and its materials note; do not append it to a successful answer or export.
  assert.deepEqual({turnNotice: {text: terminalNotice.textContent, hidden: terminalNotice.hidden},
    exportHasScopePostamble: conversationText(h.events()).includes(formalScope.scopeNote)},
  {turnNotice: {text: '', hidden: true}, exportHasScopePostamble: false});
  assert.equal((await executePendingContinuation(h.host, h.sid, h.intent, new AbortController().signal)).kind, 'success');
  await h.agent.whenIdle(); assert.equal(h.model.calls.length, 2, 'retry only acknowledges the original accepted command');
  assert.equal((await executePendingContinuation(h.host, h.sid, {...h.intent, actionId: `pending-${h.intent.endedTurn}-${h.intent.endSeq + 1}`,
    endSeq: h.intent.endSeq + 1}, new AbortController().signal)).kind, 'error', 'a well-formed stale target cannot wake the Inbox');
  h.releaseReceipt.resolve(); await h.send('后续普通问题');
  await h.ui.wait(() => h.ui.rows('assistant').includes('PENDING-DONE-3') && h.ui.button('stop').hidden, 'later ordinary chat', true);
  assert.deepEqual(h.ui.errors, []);
});

for (const phase of ['resolve', 'inspect'] as const)
test(`Stop cancels pending-command ${phase} before its one enqueue`, {timeout: 30_000}, async t => {
  const h = await setup(t), entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const cancelObserved = Promise.withResolvers<void>();
  const resolveAgent = h.host.sessionController.resolveAgent, observe = h.host.sessionQuery.observeSession, cancel = h.host.sessionController.cancel;
  let held = false;
  h.host.sessionController.resolveAgent = async function(...args) {
    if (phase === 'resolve' && args[0] === h.sid && !held) {held = true; entered.resolve(); await release.promise;}
    return resolveAgent.apply(this, args);
  };
  h.host.sessionQuery.observeSession = async function(...args) {
    if (phase === 'inspect' && args[0] === h.sid && !held) {
      held = true; const signal = args[1]?.signal;
      const aborted = () => {h.trace.push({phase, gate: 'held-query-signal-aborted'}); cancelObserved.resolve();};
      signal?.addEventListener('abort', aborted, {once: true});
      if (signal?.aborted) aborted();
      entered.resolve();
      try {await release.promise;} finally {signal?.removeEventListener('abort', aborted);}
    }
    return observe.apply(this, args);
  };
  h.host.sessionController.cancel = function(...args) {
    const result = cancel.apply(this, args);
    if (args[0].sessionId === h.sid) {h.trace.push({phase, gate: 'official-cancel-called'}); cancelObserved.resolve();}
    return result;
  };
  try {
    h.ui.button('send').click(); await bounded(entered.promise);
    h.trace.push({phase, gate: 'entered', commands: h.events().filter(event => event.type === 'command/run').map(event => event.data), status: h.agent.status});
    const cancelling = h.binding.session.cancel(); void cancelling.catch(() => {});
    await bounded(cancelObserved.promise);
    release.resolve();
    assert.equal((await cancelling).ok, true, 'same Client sends the real cancellation RPC');
    h.trace.push({phase, gate: 'cancel-ack', status: h.agent.status});
    await h.ui.wait(() => h.ui.button('send').dataset.action === 'resume-pending' && !h.ui.button('send').disabled, 'cancelled admission released', true);
    assert.equal(h.controls().length, 0); assert.equal(h.model.calls.length, 1);
    assert.ok(h.agent.inbox.nextStep.some(message => message.id === h.pending.id));
  } finally {release.resolve(); h.host.sessionController.resolveAgent = resolveAgent; h.host.sessionQuery.observeSession = observe; h.host.sessionController.cancel = cancel;}
});

test('Stop after pending admission does not re-run the consumed command on receipt retry', {timeout: 30_000}, async t => {
  const h = await setup(t, {holdResume: true}); h.ui.button('send').click(); await bounded(h.resuming.promise);
  assert.equal((await h.binding.session.cancel()).ok, true); h.releaseResume.resolve(); await h.agent.whenIdle();
  const end = h.events().findLast(event => event.type === 'turn/end'); assert.ok(end?.type === 'turn/end'); assert.equal(end.data.reason.kind, 'aborted');
  assert.equal((await executePendingContinuation(h.host, h.sid, h.intent, new AbortController().signal)).kind, 'success');
  await h.agent.whenIdle(); assert.equal(h.controls().length, 1); assert.equal(h.model.calls.length, 2);
});

test('pending command preserves official next-step batch and queued-turn FIFO without a control-only turn', {timeout: 30_000}, async t => {
  const h = await setup(t);
  // Public Agent Inbox fixture inputs, not forged persisted events or a second queue.
  const queued = ['QUEUED-A', 'QUEUED-B'].map(text => createUserMessage({source: {kind: 'user'}, content: [{type: 'text', text}]}));
  for (const message of queued) h.agent.send(message, 'next-turn', false);
  assert.equal((await executePendingContinuation(h.host, h.sid, h.intent, new AbortController().signal)).kind, 'success');
  await h.agent.whenIdle(); assert.equal(h.model.calls.length, 3); assert.equal(h.controls().length, 1);
  const delivered = h.events().flatMap(event => event.type === 'user/message' && event.data.source.kind === 'user' ? [event.data.id] : []);
  for (const message of [h.pending, ...queued]) assert.equal(delivered.filter(id => id === message.id).length, 1);
  assert.ok(delivered.indexOf(queued[0]!.id) < delivered.indexOf(queued[1]!.id));
  assert.equal(h.events().filter(event => event.type === 'turn/start').length, 3, 'no trailing control-only turn');
  assert.equal(h.counts().searches, 1);
});

test('a cancelled own command stays rejected through both the Host and the actual Client UI', {timeout: 30_000}, async t => {
  const h = await setup(t);
  const marker = createUserMessage({source: {kind: 'aegis-pending-continuation', ownerSessionId: h.sid, actionId: h.intent.actionId,
    commandId: 'controlled-parked-command', parentTurn: h.intent.endedTurn, parentEndSeq: h.intent.endSeq}, content: [{type: 'text', text: 'controlled cancelled command'}]});
  h.agent.send(marker, 'next-step', false); assert.equal(h.agent.inbox.remove(marker.id), true);
  assert.equal((await executePendingContinuation(h.host, h.sid, h.intent, new AbortController().signal)).kind, 'error');
  assert.equal(h.model.calls.length, 1); assert.ok(h.agent.inbox.nextStep.some(message => message.id === h.pending.id));
  await h.ui.wait(() => {
    const events = Array.from(h.binding.eventSource.getSnapshot().entries, entry => entry.event);
    const inputs = regenerationInputs(events), source = pendingContinuationSource(inputs.messages.get(marker.id)?.source);
    return source?.ownerSessionId === h.sid && source.actionId === h.intent.actionId
      && inputs.canceled.has(marker.id) && !inputs.claimed.has(marker.id);
  }, 'same Client observed the exact marker insertion and its formal cancellation', true);
  h.trace.push({gate: 'cancelled-marker-visible-to-client', markerId: marker.id,
    clientEvents: Array.from(h.binding.eventSource.getSnapshot().entries, entry => entry.event)});
  await h.ui.wait(() => h.ui.button('send').dataset.action === 'resume-pending' && !h.ui.button('send').disabled,
    'cancelled-marker continuation control ready', true);
  h.ui.button('send').click();
  await h.ui.wait(() => h.ui.element('status').textContent === '上次继续请求已取消，请重新操作。', 'cancelled occurrence is not a lost-receipt acceptance', true);
  assert.equal(h.model.calls.length, 1); assert.equal(h.controls().length, 0);
  const aborted = new AbortController(); aborted.abort();
  await assert.rejects(executePendingContinuation(h.host, h.sid, h.intent, aborted.signal), {name: 'AbortError'});
  assert.equal(pendingContinuationIntent({...h.intent, actionId: 'another-action'}), undefined);
  assert.equal(pendingContinuationSource({...marker.source, ownerSessionId: ''}), undefined);
});

test('a known parked control is not acceptance of a new UI wake attempt cancelled before resolution', {timeout: 30_000}, async t => {
  const h = await setup(t);
  h.host.commands.register({name: 'test-park-client-control', description: 'Controlled existing pending command', recordInput: false,
    handler({agent, commandId}) {
      assert.equal(agent, h.agent);
      agent.send(createUserMessage({source: {kind: 'aegis-pending-continuation', ownerSessionId: h.sid,
        actionId: h.intent.actionId, commandId, parentTurn: h.intent.endedTurn, parentEndSeq: h.intent.endSeq},
        content: [{type: 'text', text: 'CONTROLLED-EXISTING-PARKED-CONTROL'}]}), 'next-step', false);
      return {kind: 'success'};
    }});
  const parked = await h.host.commands.execute(h.agent, '/test-park-client-control', [], new AbortController().signal);
  assert.equal(parked?.result.kind, 'success');
  const marker = h.agent.inbox.nextStep.find(message => pendingContinuationSource(message.source)?.actionId === h.intent.actionId);
  assert.ok(marker); await h.host.sessionPersistence.flush();
  await h.ui.wait(() => {
    const inputs = regenerationInputs(Array.from(h.binding.eventSource.getSnapshot().entries, entry => entry.event));
    return inputs.pending.some(message => message.id === marker.id) && !inputs.claimed.has(marker.id);
  }, 'same Client knows the still-pending existing control', true);
  const insertions = () => h.events().filter(event => event.type === 'agent/inbox/spliced'
    && event.data.inserted.some(message => pendingContinuationSource(message.source)?.actionId === h.intent.actionId)).length;
  const before = insertions(), entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>(), cancelled = Promise.withResolvers<void>();
  const resolveAgent = h.host.sessionController.resolveAgent, cancel = h.host.sessionController.cancel;
  let held = false;
  h.host.sessionController.resolveAgent = async function(...args) {
    if (args[0] === h.sid && !held) {held = true; entered.resolve(); await release.promise;}
    return resolveAgent.apply(this, args);
  };
  h.host.sessionController.cancel = function(...args) {
    const result = cancel.apply(this, args);
    if (args[0].sessionId === h.sid) {h.trace.push({gate: 'parked-attempt-official-cancel-called'}); cancelled.resolve();}
    return result;
  };
  try {
    await h.ui.wait(() => h.ui.button('send').dataset.action === 'resume-pending' && !h.ui.button('send').disabled, 'parked control can request an explicit wake', true);
    h.ui.button('send').click(); await bounded(entered.promise);
    const releasedBeforeThisAttempt = !h.ui.button('send').disabled;
    h.trace.push({gate: 'parked-resolve-held', prematurelyReleased: releasedBeforeThisAttempt, markerId: marker.id});
    const cancellation = h.binding.session.cancel(); void cancellation.catch(() => {});
    await bounded(cancelled.promise); release.resolve(); assert.equal((await cancellation).ok, true);
    await h.ui.wait(() => !h.ui.button('send').disabled, 'cancelled parked attempt finished', true);
    assert.equal(h.model.calls.length, 1); assert.equal(insertions(), before, 'cancel before resolution adds or re-arms no control');
    assert.ok(h.agent.inbox.nextStep.some(message => message.id === h.pending.id));
    assert.ok(h.agent.inbox.nextStep.some(message => message.id === marker.id));
    assert.equal(h.events().some(event => event.type === 'user/message' && event.data.id === h.pending.id), false);
    assert.equal(h.controls().length, 0);
    assert.equal(releasedBeforeThisAttempt, false, 'an old pending insertion cannot settle this new carrier');
    assert.match(h.ui.element('status').textContent ?? '', /继续.*(?:取消|未能开始|未开始)/);
  } finally {release.resolve(); h.host.sessionController.resolveAgent = resolveAgent; h.host.sessionController.cancel = cancel;}
});
