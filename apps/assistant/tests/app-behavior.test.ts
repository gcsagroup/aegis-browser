import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import type { Context } from '@deepseek-ai/cordis';
import type { SessionEvent, SessionId } from '@deepseek-ai/dsh-session/types';
import { startAssistantHost } from '../src/host/host.ts';
import { listenAssistantApp } from '../src/server/app.ts';
import { FixtureModel } from './support/runtime.ts';
import { openAppTestPage } from './support/app-page.ts';
import { createUserMessage, LlmError, resolveRetryPolicy } from '@deepseek-ai/dsh-llm';

async function setup(t: TestContext, maxRetries?: number) {
  const root = fileURLToPath(new URL('../.artifacts/app-behavior/', import.meta.url));
  await mkdir(root, { recursive: true });
  const dataRoot = await mkdtemp(join(root, 'profile-'));
  const fixture = new FixtureModel();
  if (maxRetries !== undefined) fixture.providerRetryPolicy = () => resolveRetryPolicy({mode: 'normal', maxRetries}, 'dom-settlement-fixture');
  const token = randomBytes(32).toString('hex');
  let host: Context | undefined;
  let app: Awaited<ReturnType<typeof listenAssistantApp>> | undefined;
  const pages: Awaited<ReturnType<typeof openAppTestPage>>[] = [];
  const lifetime = new AbortController();
  t.after(async () => {
    try { for (const page of pages) await page.close(); }
    finally {
      lifetime.abort();
      try { await app?.dispose(); } finally {
        try { await host?.fiber.dispose(); } finally {
          assert.ok(resolve(dataRoot).startsWith(resolve(root) + sep));
          await rm(dataRoot, { recursive: true, force: true });
        }
      }
    }
  });
  host = await startAssistantHost({ dataRoot, model: { provider: 'fixture-only', model: 'fixture' },
    prepare(ctx: Context) { ctx.inject(['llm'], child => { child.llm.registerAdapter(['fixture-only'], fixture); }); } });
  const activeHost = host;
  app = await listenAssistantApp(activeHost, token);
  const listening = app;
  const open = async (options: Partial<Parameters<typeof openAppTestPage>[0]> = {}) => {
    const page = await openAppTestPage({ origin: listening.origin, token, ...options });
    pages.push(page);
    await page.wait(() => !page.button('new').disabled && !!page.sessionId, 'initial session');
    return page;
  };
  const events = async (sessionId: string) => {
    const page = await activeHost.sessionController.page({ address: { kind: 'session', sessionId: sessionId as SessionId }, maxMessages: 200 }, lifetime.signal);
    return page.records.flatMap(row => row.type === 'event' ? [row.event as SessionEvent] : []);
  };
  // Run controlled local history turns through the official Agent so its turn
  // counter and journal agree. Empty drafts have no normal history-list row.
  const historySession = async () => {
    const result = await activeHost.sessionController.create({});
    const resolved = await activeHost.sessionController.resolveAgent(result.sessionId); assert.ok('agent' in resolved);
    resolved.agent.followup(createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: '已保存的历史提问' }] }));
    await resolved.agent.whenIdle();
    return result;
  };
  return { fixture, host: activeHost, open, events, historySession };
}

test('long repeated streaming text remains manually stoppable through the official cancel path', { timeout: 20_000 }, async t => {
  const h = await setup(t); let requested = 0;
  const source = '1. **反复核对**\n\n    仍在生成同一段内容，保持手动停止可用。\n\n'.repeat(180) + 'STREAM-END';
  h.fixture.stream = async function* (options) {
    this.calls.push(options);
    yield { type: 'block-start', index: 0, blockType: 'text' };
    for (let offset = 0; offset < source.length; offset += 60) {
      options.signal?.throwIfAborted();
      yield { type: 'text-delta', index: 0, text: source.slice(offset, offset + 60) };
      await delay(1, undefined, { signal: options.signal });
    }
    try { await delay(60_000, undefined, { signal: options.signal }); }
    catch (error) { this.cancellations++; throw error; }
  };
  const page = await h.open({ async beforeRequest(request) {
    if (new URL(request.url).pathname === '/bridge/api/session/cancel') requested = performance.now();
  } });
  page.edit('受控长流式输出'); await page.wait(() => !page.button('send').disabled, 'stream input ready'); page.button('send').click();
  await page.wait(() => page.rows('assistant').some(text => text?.includes('STREAM-END')), 'long text delivered');
  const edit = page.element('messages').querySelector<HTMLButtonElement>('.edit-question')!;
  const copy = page.element('messages').querySelector<HTMLButtonElement>('.copy-question')!;
  assert.equal(edit.hidden, true, 'a sent message has no edit affordance while its turn is running');
  assert.equal(copy.hidden, false); assert.equal(copy.disabled, false, 'copy remains available during the task');
  const clicked = performance.now(); page.button('stop').click();
  await page.wait(() => page.button('stop').hidden && page.element('messages').textContent?.includes('本轮已停止。') === true, 'formal user abort');
  const ended = performance.now();
  assert.ok(requested >= clicked && requested - clicked < 1000, 'cancel dispatch must not be trapped behind rendering');
  assert.ok(ended - clicked < 3000, 'the controlled provider must converge to a formal stop promptly');
  assert.equal(h.fixture.cancellations, 1); assert.equal(h.fixture.calls.length, 1);
  await page.wait(() => !edit.hidden && !edit.disabled, 'edit returns after official stop');
  const end = (await h.events(page.sessionId)).findLast(event => event.type === 'turn/end');
  assert.equal(end?.type === 'turn/end' ? end.data.reason.kind : undefined, 'aborted');
  t.diagnostic(`controlled stop: dispatch ${Math.round(requested - clicked)}ms; formal UI terminal ${Math.round(ended - clicked)}ms`);
});

for (const ending of ['stop', 'timeout', 'timeout-delayed'] as const) test(`settling an official streamed answer (${ending}) retains its DOM and selection`, { timeout: 15_000 }, async t => {
  // The official SDK freezes provider policy at registration. This DOM-only
  // case disables retries before Host boot; recovery has separate tests.
  const finish = Promise.withResolvers<void>(), errorEntered = Promise.withResolvers<void>(), releaseError = Promise.withResolvers<void>();
  t.after(() => {finish.resolve();releaseError.resolve();});
  const h = await setup(t, 0), timeout = ending !== 'stop';
  let targetSessionId: string | undefined;
  if (ending === 'timeout-delayed') h.host.on('agent/created', ({agent}) => {
    agent.ctx.on('agent/request-error', async (request, next) => {
      if (request.agent.id === targetSessionId && request.failure.code === 'TIMEOUT' && request.turn === 1 && request.step === 1) {
        errorEntered.resolve();await releaseError.promise;
      }
      return next();
    });
    return undefined;
  });
  h.fixture.stream = async function* (options) {
    this.calls.push(options);
    yield { type: 'block-start', index: 0, blockType: 'text' };
    yield { type: 'text-delta', index: 0, text: '已经显示的 **回答**。' };
    await finish.promise;
    if (timeout) throw new LlmError('CONTROLLED TEST TIMEOUT', 'TIMEOUT');
    yield { type: 'block-end', index: 0, block: { type: 'text', text: '已经显示的 **回答**。' } };
    yield { type: 'finish', reason: { kind: 'stop' } };
  };
  const page = await h.open(); targetSessionId = page.sessionId;
  page.edit('正常回答'); await page.wait(() => !page.button('send').disabled, 'answer input ready'); page.button('send').click();
  await page.wait(() => page.rows('assistant').includes('已经显示的 回答。'), 'live answer');
  const body = page.element('messages').querySelector('.assistant')!, text = body.querySelector('strong')!.firstChild!;
  const selection = page.dom.window.getSelection()!, range = page.dom.window.document.createRange(); range.selectNodeContents(text); selection.addRange(range);
  let settledRender = false;
  const notice = page.element('messages').querySelector('.turn-notice')!;
  const observer = new page.dom.window.MutationObserver(mutations => {
    // Every answer-part render writes its message key. A notice render without
    // that write witnesses the gap where the Client has retired live parts and
    // the UI is retaining their DOM until the held formal turn result arrives.
    if (mutations.some(change => change.target === notice && change.attributeName === 'hidden')
      && !mutations.some(change => change.target === body && change.attributeName === 'data-message-key')) settledRender = true;
  });
  observer.observe(page.element('messages'), {subtree:true,attributes:true,attributeFilter:['hidden','data-message-key']});
  t.after(() => observer.disconnect());
  finish.resolve();
  if (ending === 'timeout-delayed') {
    await errorEntered.promise;
    await page.wait(() => settledRender, 'retired live-part render while failed attempt awaits its turn result');
    await new Promise<void>(resolve => page.dom.window.requestAnimationFrame(() => page.dom.window.requestAnimationFrame(() => resolve())));
    const events = await h.events(page.sessionId);
    assert.ok(events.some(event => event.type === 'assistant/attempt'));
    assert.ok(!events.some(event => event.type === 'turn/end'), 'official waterfall still holds the terminal event');
    assert.equal(page.element('messages').querySelector('.assistant'), body);
    assert.equal(selection.toString(), '回答');
    releaseError.resolve();
  }
  await page.wait(() => page.button('stop').hidden, 'settled answer', timeout);
  if (timeout) await page.wait(() => page.element('messages').textContent!.includes('等待模型输出超时'), 'formal error notice', true);
  assert.equal(page.element('messages').querySelector('.assistant'), body);
  assert.equal(selection.toString(), '回答'); assert.equal(selection.anchorNode, text);
});

test('built UI over TCP: multi-turn, stop, draft preservation and reopening a running Host', { timeout: 45_000 }, async t => {
  const h = await setup(t);
  let page = await h.open();
  assert.equal(page.dom.window.document.body.classList.contains('starting'), false);
  assert.equal(page.element('loading-state').hidden, true);
  const id = page.sessionId;
  const complete = async (turn: number) => page.wait(async () => {
    const end = (await h.events(id)).findLast(event => event.type === 'turn/end' && event.data.turn === turn);
    return end?.type === 'turn/end' && end.data.reason.kind === 'completed' && page.button('stop').hidden
      && page.rows('assistant').includes(`fixture-answer-${turn}`);
  }, `completed turn ${turn}`);

  page.edit('first-question');
  await page.wait(() => !page.button('send').disabled, 'first input ready');
  page.button('send').click();
  page.button('send').click();
  await complete(1);
  assert.deepEqual(page.rows('assistant'), ['fixture-answer-1']);
  assert.equal(h.fixture.calls.length, 1, 'a double click must not submit twice');

  page.edit('follow-up');
  await page.wait(() => !page.button('send').disabled, 'follow-up ready');
  page.input.dispatchEvent(new page.dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await complete(2);
  const context = h.fixture.calls[1]!.messages.flatMap(message => message.content.flatMap(block => block.type === 'text' ? [block.text] : []));
  for (const text of ['first-question', 'fixture-answer-1', 'follow-up']) assert.ok(context.includes(text));
  assert.equal(page.rows('user').length, 2);

  page.edit('hold-for-stop'); await page.wait(() => !page.button('send').disabled, 'stoppable turn ready'); page.button('send').click();
  await page.wait(() => h.fixture.calls.length === 3 && !page.button('stop').hidden && page.input.value === ''
    && page.rows('assistant').includes('fixture-answer-3'), 'running partial answer');
  assert.equal(page.button('jump-latest').dataset.running, 'true');
  page.edit('draft-after-stop');
  assert.equal(h.fixture.calls.length, 3, 'typing an unsent draft cannot submit it');
  assert.equal(page.button('stop').hidden, true);
  page.button('more').click();
  await page.wait(() => !page.element('history-panel').hidden && !page.button('stop-current-task').hidden
    && !page.button('stop-current-task').disabled, 'visible menu stop with an unsent draft');
  page.button('stop-current-task').click();
  await page.wait(async () => {
    const end = (await h.events(id)).findLast(event => event.type === 'turn/end' && event.data.turn === 3);
    return h.fixture.cancellations === 1 && page.button('stop').hidden && page.button('jump-latest').dataset.running === 'false'
      && end?.type === 'turn/end' && end.data.reason.kind === 'aborted' && end.data.reason.reason.kind === 'user';
  }, 'official aborted turn after UI stop');
  assert.ok(page.rows('assistant').includes('fixture-answer-3'), 'stop must preserve partial text');
  assert.equal(page.input.value, 'draft-after-stop');
  assert.equal(page.button('jump-latest').dataset.running, 'false');
  await page.wait(() => !page.button('send').disabled, 'draft ready after stop'); page.button('send').click(); await complete(4);
  assert.equal(h.fixture.calls.length, 4);

  page.edit('unsent-draft');
  const stored = page.storage();
  const transcript = [...page.rows('user'), ...page.rows('assistant')];
  await page.close();
  page = await h.open({ storage: stored });
  assert.equal(page.sessionId, id);
  assert.equal(page.input.value, 'unsent-draft');
  assert.deepEqual([...page.rows('user'), ...page.rows('assistant')], transcript);
  assert.equal(h.fixture.calls.length, 4, 'reopening a completed chat must not replay a prompt');

  page.edit('hold-for-stop'); await page.wait(() => !page.button('send').disabled, 'background input ready'); page.button('send').click();
  await page.wait(() => h.fixture.calls.length === 5 && !page.button('stop').hidden && page.input.value === ''
    && page.rows('assistant').includes('fixture-answer-5'), 'background turn with partial text');
  page.edit('draft-while-background');
  const runningStorage = page.storage();
  await page.close();
  assert.equal(h.fixture.calls[4]!.signal?.aborted, false, 'closing the actual UI/HTTP view must not stop the Host');
  page = await h.open({ storage: runningStorage });
  await page.wait(() => !page.button('send').hidden && !page.button('send').disabled && page.button('stop').hidden && page.rows('assistant').includes('fixture-answer-5'), 'reopened running turn and partial text');
  assert.equal(page.sessionId, id);
  assert.equal(page.input.value, 'draft-while-background');
  assert.equal(h.fixture.calls.length, 5, 'a running turn must not be resubmitted on reopen');
  page.button('more').click();
  await page.wait(() => !page.element('history-panel').hidden && !page.button('stop-current-task').hidden
    && !page.button('stop-current-task').disabled, 'visible menu stop after reattach');
  page.button('stop-current-task').click();
  await page.wait(async () => {
    const end = (await h.events(id)).findLast(event => event.type === 'turn/end' && event.data.turn === 5);
    return h.fixture.cancellations === 2 && page.button('stop').hidden && page.button('jump-latest').dataset.running === 'false'
      && end?.type === 'turn/end' && end.data.reason.kind === 'aborted' && end.data.reason.reason.kind === 'user';
  }, 'official user stop after reattach');
  assert.equal(page.sessionId, id); assert.equal(page.input.value, 'draft-while-background');
  assert.equal(h.fixture.calls.length, 5); assert.ok(page.rows('assistant').includes('fixture-answer-5'));
  assert.deepEqual(page.errors, []);
});

test('a pre-text model failure remains in its turn after another question and reopening, without entering answer copy', { timeout: 35_000 }, async t => {
  const h = await setup(t); const original = h.fixture.stream.bind(h.fixture); let fail = true;
  const expectedNotice = '模型服务拒绝了访问，请检查服务的访问权限或连接配置。';
  h.fixture.stream = async function* (options) {
    if (fail) {
      fail = false; this.calls.push(options);
      yield { type: 'finish', reason: { kind: 'error', failure: { code: 'AUTH', message: 'controlled pre-text provider failure' } } }; return;
    }
    yield* original(options);
  };
  let page = await h.open(); const id = page.sessionId;
  page.edit('first question with no answer'); await page.wait(() => !page.button('send').disabled, 'failing question ready'); page.button('send').click();
  await page.wait(async () => page.button('stop').hidden && (await h.events(id)).some(event => event.type === 'turn/end' && event.data.reason.kind === 'error')
    && page.element('messages').querySelector('.turn-notice')?.textContent === expectedNotice, 'durable failed-turn notice', true);
  assert.equal(page.rows('assistant').length, 0); assert.equal(page.element('messages').querySelector('.copy-answer')?.hasAttribute('hidden'), true);
  page.edit('second question'); await page.wait(() => !page.button('send').disabled, 'later question ready', true); page.button('send').click();
  await page.wait(() => page.button('stop').hidden && page.rows('assistant').includes('fixture-answer-2'), 'later question succeeds', true);
  assert.equal(page.element('status').classList.contains('error'), false, 'the earlier error must not replace the later success');
  const writes: string[] = [];
  Object.defineProperty(page.dom.window.navigator, 'clipboard', { value: { async writeText(text: string) { writes.push(text); } } });
  const copy = [...page.element('messages').querySelectorAll<HTMLButtonElement>('.copy-answer')].find(button => !button.hidden)!; copy.click();
  await page.wait(() => writes.length === 1, 'copy successful answer only'); assert.deepEqual(writes, ['fixture-answer-2']);
  const storage = page.storage(); await page.close(); page = await h.open({ storage });
  await page.wait(() => page.element('messages').querySelector('.turn-notice')?.textContent === expectedNotice, 'failed-turn notice survives reopen');
  assert.equal(page.sessionId, id); assert.equal(h.fixture.calls.length, 2, 'failure replay must not call the model');
  assert.ok(page.rows('assistant').includes('fixture-answer-2'));
});

test('an observed later turn retires a previous live error in another sidebar without erasing its durable failure', {timeout: 30_000}, async t => {
  const h = await setup(t, 0), original = h.fixture.stream.bind(h.fixture);
  let fail = true;
  h.fixture.stream = async function* (options) {
    if (fail) {
      fail = false; this.calls.push(options);
      yield {type: 'finish', reason: {kind: 'error', failure: {code: 'AUTH', message: 'controlled first-turn failure'}}}; return;
    }
    yield* original(options);
  };
  const first = await h.open(), id = first.sessionId;
  first.edit('first question'); await first.wait(() => !first.button('send').disabled, 'failure sendable'); first.button('send').click();
  await first.wait(async () => first.button('stop').hidden && (await h.events(id)).some(event => event.type === 'turn/end' && event.data.reason.kind === 'error')
    && !!first.element('messages').querySelector('.turn-notice'), 'original failed turn recorded', true);
  const second = await h.open({storage: first.storage()}); assert.equal(second.sessionId, id);
  second.edit('another question'); await second.wait(() => !second.button('send').disabled, 'other sidebar sendable', true); second.button('send').click();
  for (const page of [first, second]) {
    await page.wait(() => page.button('stop').hidden && page.rows('assistant').includes('fixture-answer-2'), 'later successful turn observed', true);
    assert.equal(page.element('status').classList.contains('error'), false, 'the old live failure cannot describe the newly completed turn');
    assert.match(page.element('messages').querySelector('.turn-notice')!.textContent!, /拒绝了访问/, 'the original failure remains at its own turn');
  }
  // A fresh live activation failure has no journal turn. Historical success
  // must not hide it; a list refresh is not another Host execution start.
  h.host.emit('api-session/error', id as SessionId, 'controlled activation failure');
  await first.wait(() => first.element('status').classList.contains('error'), 'new unpositioned failure remains visible', true);
  first.showHistory();
  await first.wait(() => first.historyItems.length > 0, 'history baseline arrives after live failure', true);
  assert.equal(first.element('status').classList.contains('error'), true);
  fail = true;
  second.edit('third question fails freshly'); await second.wait(() => !second.button('send').disabled, 'new failure sendable', true); second.button('send').click();
  for (const page of [first, second]) {
    await page.wait(async () => page.button('stop').hidden && (await h.events(id)).filter(e => e.type === 'turn/end').length === 3
      && [...page.element('messages').querySelectorAll<HTMLElement>('.turn-notice')].filter(node => !node.hidden && node.textContent?.trim()).length === 2
      && !page.element('status').classList.contains('error') && !page.element('status').textContent, 'fresh failure appears only at its turn in both sidebars', true);
    for (const notice of [...page.element('messages').querySelectorAll<HTMLElement>('.turn-notice')].filter(node => !node.hidden))
      assert.match(notice.textContent!, /拒绝了访问/);
  }
});

test('input and output limits remain distinct across official delivery, copy and reopening without automatic requests', { timeout: 35_000 }, async t => {
  const h = await setup(t), original = h.fixture.stream.bind(h.fixture);
  h.fixture.stream = async function* (options) {
    const turn = this.calls.length + 1;
    if (turn > 3) { yield* original(options); return; }
    this.calls.push(options);
    if (turn === 1) {
      yield { type: 'finish', reason: { kind: 'error', failure: { code: 'CONTEXT_WINDOW_EXCEEDED', message: 'PRIVATE PROVIDER DETAIL' } } }; return;
    }
    if (turn === 2) {
      yield { type: 'block-start', index: 0, blockType: 'text' };
      yield { type: 'text-delta', index: 0, text: '已保留的部分答案' };
      yield { type: 'block-end', index: 0, block: { type: 'text', text: '已保留的部分答案' } };
    } else {
      yield { type: 'block-start', index: 0, blockType: 'reasoning' };
      yield { type: 'block-end', index: 0, block: { type: 'reasoning', text: 'PRIVATE REASONING' } };
      yield { type: 'block-start', index: 1, blockType: 'text' };
      yield { type: 'block-end', index: 1, block: { type: 'text', text: ' \n\t' } };
    }
    yield { type: 'finish', reason: { kind: 'max-tokens' } };
  };
  let page = await h.open(); const id = page.sessionId;
  const expected = [/上下文空间/, /可能不完整/, /未返回文字回答/];
  for (let turn = 1; turn <= 3; turn++) {
    page.edit(`limit-${turn}`); await page.wait(() => !page.button('send').disabled, `ready for limit ${turn}`, true); page.button('send').click();
    await page.wait(async () => page.button('stop').hidden && expected[turn - 1]!.test(page.element('messages').querySelectorAll('.turn-notice')[turn - 1]?.textContent ?? '')
      && (await h.events(id)).some(event => event.type === 'turn/end' && event.data.turn === turn), `limit turn ${turn}`, true);
    assert.doesNotMatch(page.dom.window.document.body.textContent!, /PRIVATE/);
    if (turn === 1) {
      assert.equal(page.element('messages').querySelector<HTMLElement>('.turn-notice')!.hidden, false);
      assert.equal(page.element('status').textContent, '', 'the same context failure must not be repeated above the composer');
    }
  }
  const notices = () => [...page.element('messages').querySelectorAll('.turn-notice')].map(element => element.textContent);
  assert.match(notices()[0]!, /上下文空间/); assert.match(notices()[1]!, /可能不完整/); assert.match(notices()[2]!, /未返回文字回答/);
  assert.deepEqual(page.rows('assistant'), ['已保留的部分答案']);
  assert.equal([...page.element('messages').querySelectorAll<HTMLButtonElement>('.copy-answer')].filter(button => !button.hidden).length, 1, 'no blank answer copy action');
  assert.doesNotMatch(page.element('messages').textContent!, /PRIVATE/);
  const writes: string[] = [];
  Object.defineProperty(page.dom.window.navigator, 'clipboard', { value: { async writeText(text: string) { writes.push(text); } } });
  [...page.element('messages').querySelectorAll<HTMLButtonElement>('.copy-answer')].find(button => !button.hidden)!.click();
  await page.wait(() => writes.length === 1, 'copy partial answer'); assert.deepEqual(writes, ['已保留的部分答案']);
  const before = notices(), storage = page.storage(); await page.close(); page = await h.open({ storage });
  await page.wait(() => notices().length === before.length, 'replayed terminal notices');
  assert.deepEqual(notices(), before); assert.equal(h.fixture.calls.length, 3, 'reopen must not continue, retry or regenerate');
  page.edit('普通问题'); await page.wait(() => !page.button('send').disabled, 'ready for ordinary question'); page.button('send').click();
  await page.wait(() => page.button('stop').hidden && page.rows('assistant').includes('fixture-answer-4'), 'ordinary later turn succeeds', true);
  assert.equal(h.fixture.calls.length, 4); assert.deepEqual(page.errors, []);
});

for (const edit of ['typed-while-B-loads', '']) test(`history load preserves ${edit ? 'new typing' : 'an explicit clear'}`, { timeout: 30_000 }, async t => {
  const h = await setup(t);
  const { sessionId: a } = await h.historySession();
  const { sessionId: b } = await h.historySession();
  const selected = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  t.after(() => { release.resolve(); });
  const page = await h.open({ storage: { 'aegis.selected': a, [`aegis.draft.${b}`]: JSON.stringify({ revision: 'old', text: 'old-B-draft' }) },
    async beforeRequest(request) {
      if (new URL(request.url).pathname !== '/bridge/stream/open') return;
      const body = await request.clone().json();
      if (body.endpoint === 'session/follow' && body.payload?.args?.request?.address?.sessionId === b) {
        selected.resolve(); await release.promise;
      }
    } });
  page.edit('saved-A-draft');
  page.openHistory(b);
  await selected.promise;
  page.edit(edit);
  release.resolve();
  await page.wait(() => page.sessionId === b && page.element('status').textContent === '', 'loaded B');
  assert.equal(page.input.value, edit);
  assert.equal(JSON.parse(page.storage()[`aegis.draft.${a}`]!).text, 'saved-A-draft');
  assert.equal(JSON.parse(page.storage()[`aegis.draft.${b}`]!).text, edit);
  assert.equal(h.fixture.calls.length, 2, 'history navigation adds no calls beyond the two controlled seed turns');
});

test('a late new-chat create must not replace a later history selection', { timeout: 30_000 }, async t => {
  const h = await setup(t);
  const { sessionId: a } = await h.historySession();
  const { sessionId: b } = await h.historySession();
  const creating = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const created = Promise.withResolvers<void>();
  t.after(() => { release.resolve(); });
  let intercept = false;
  const page = await h.open({ storage: { 'aegis.selected': a },
    async beforeRequest(request) {
      if (intercept && new URL(request.url).pathname === '/bridge/api/session/create') {
        creating.resolve(); await release.promise;
        const headers = new Headers(request.headers); headers.set('origin', new URL(request.url).origin);
        const response = await fetch(request, { headers }); created.resolve(); return response;
      }
    } });
  intercept = true;
  page.button('new').click();
  await creating.promise;
  page.openHistory(b);
  await page.wait(() => page.sessionId === b && page.element('status').textContent === '', 'newer B selection');
  release.resolve();
  await created.promise;
  await page.wait(() => h.host.sessions.list().length === 3 && page.element('status').textContent === '', 'late create receipt');
  page.showHistory(); assert.equal(page.historyItems.length, 2, 'the never-selected empty late chat is not a sent conversation');
  assert.equal(page.sessionId, b, 'the last user selection wins even when a prior create completes later');
  assert.equal(page.storage()['aegis.selected'], b);
  assert.equal(h.fixture.calls.length, 2, 'the late create adds no calls beyond the two controlled seed turns');
});

test('a failed new-chat request must not abandon the history session already loading', { timeout: 30_000 }, async t => {
  const h = await setup(t);
  const { sessionId: a } = await h.historySession();
  const { sessionId: b } = await h.historySession();
  const following = Promise.withResolvers<void>();
  const releaseFollow = Promise.withResolvers<void>();
  const creating = Promise.withResolvers<void>();
  const releaseFailure = Promise.withResolvers<void>();
  t.after(() => { releaseFollow.resolve(); releaseFailure.resolve(); });
  const page = await h.open({ storage: { 'aegis.selected': a },
    async beforeRequest(request) {
      const path = new URL(request.url).pathname;
      if (path === '/bridge/stream/open') {
        const body = await request.clone().json();
        if (body.endpoint === 'session/follow' && body.payload?.args?.request?.address?.sessionId === b) {
          following.resolve(); await releaseFollow.promise;
        }
      }
      if (path === '/bridge/api/session/create') {
        const body = await request.clone().json();
        creating.resolve(); await releaseFailure.promise;
        // Controlled transport failure only; other requests use actual TCP and
        // official services. No replacement service is used to make boot pass.
        return Response.json({ type: 'server-response', rpcId: body.rpcId,
          result: { ok: false, error: { code: 'test/create-failed', message: 'controlled-create-failure', details: {} } } });
      }
    } });
  page.openHistory(b);
  await following.promise;
  page.edit('B-draft');
  page.button('new').click();
  await creating.promise;
  releaseFailure.resolve();
  await page.wait(() => page.element('status').textContent?.includes('controlled-create-failure') === true, 'visible create failure', true);
  releaseFollow.resolve();
  await page.wait(() => page.sessionId === b && !page.button('send').disabled, 'B remains usable after create failed', true);
  assert.equal(page.input.value, 'B-draft');
  assert.equal(page.element('status').classList.contains('error'), false);
  assert.equal(h.fixture.calls.length, 2, 'the failed create adds no calls beyond the two controlled seed turns');
});

test('a send receipt clears its captured editor while the same session is loading again', { timeout: 30_000 }, async t => {
  const h = await setup(t);
  const { sessionId: a } = await h.historySession();
  const { sessionId: b } = await h.historySession();
  const prompting = Promise.withResolvers<void>();
  const releasePrompt = Promise.withResolvers<void>();
  const following = Promise.withResolvers<void>();
  const releaseFollow = Promise.withResolvers<void>();
  t.after(() => { releasePrompt.resolve(); releaseFollow.resolve(); });
  let holdReturn = false;
  const page = await h.open({ storage: { 'aegis.selected': a },
    async beforeRequest(request) {
      const path = new URL(request.url).pathname;
      if (path === '/bridge/api/session/prompt') {
        prompting.resolve(); await releasePrompt.promise;
      }
      if (holdReturn && path === '/bridge/stream/open') {
        const body = await request.clone().json();
        if (body.endpoint === 'session/follow' && body.payload?.args?.request?.address?.sessionId === a) {
          following.resolve(); await releaseFollow.promise;
        }
      }
    } });
  page.edit('pending-question'); await page.wait(() => !page.button('send').disabled, 'pending question ready'); page.button('send').click();
  await prompting.promise;
  assert.ok(page.rows('user').includes('pending-question'));
  page.openHistory(b);
  await page.wait(() => page.sessionId === b && page.element('status').textContent === '', 'B ready');
  assert.ok(!page.rows('user').includes('pending-question'));
  page.edit('B-independent-draft');
  await page.wait(() => !page.button('send').disabled, 'B draft ready independently');
  assert.equal(page.button('send').disabled, false, 'A pending receipt must not block B');
  holdReturn = true;
  page.openHistory(a);
  await following.promise;
  assert.equal(page.input.value, '', 'the pending bubble already owns the visible text');
  assert.equal(JSON.parse(page.storage()[`aegis.draft.${a}`]!).text, 'pending-question');
  releasePrompt.resolve();
  await page.wait(() => JSON.parse(page.storage()[`aegis.draft.${a}`]!).text === '', 'old prompt receipt clears its draft');
  assert.equal(page.input.value, '', 'the selected editor must clear even before its new binding is ready');
  releaseFollow.resolve();
  await page.wait(() => page.sessionId === a && page.element('status').textContent === ''
    && page.rows('assistant').includes('fixture-answer-3'), 'A loaded after its receipt');
  assert.equal(page.input.value, '');
  assert.equal(h.fixture.calls.length, 3, 'one send in addition to the two controlled history turns');
});

test('first text appears before admission, stays local and reconciles once', {timeout: 30000}, async t => {
  const h = await setup(t);
  const gate = Promise.withResolvers<void>();
  t.after(() => gate.resolve());
  const page = await h.open({async beforeRequest(request) {
    if (new URL(request.url).pathname === '/bridge/api/session/prompt') await gate.promise;
  }});
  page.edit('你好');
  await page.wait(() => !page.button('send').disabled, 'ready');
  page.button('send').click();
  assert.deepEqual(page.rows('user'), ['你好']);
  const bubble = page.element('messages').querySelector('.user-message');
  assert.equal(bubble?.getAttribute('aria-busy'), 'true');
  assert.equal(h.fixture.calls.length, 0);
  assert.equal(page.input.value, '');
  assert.ok(Object.values(page.storage()).some(value => value.includes('你好')));
  gate.resolve();
  await page.wait(() => page.rows('assistant').includes('fixture-answer-1'), 'answer');
  assert.deepEqual(page.rows('user'), ['你好']);
  assert.equal(page.element('messages').querySelector('.user-message'), bubble);
  assert.equal(bubble?.hasAttribute('aria-busy'), false);
  assert.equal(page.input.value, '');
});

test('a second draft survives a delayed first admission, even for identical text', {timeout:30000}, async t => {
  const h = await setup(t);
  const gate = Promise.withResolvers<void>();
  t.after(() => gate.resolve());
  const page = await h.open({async beforeRequest(request) {
    if (new URL(request.url).pathname === '/bridge/api/session/prompt') await gate.promise;
  }});
  page.edit('hello');
  await page.wait(() => !page.button('send').disabled, 'ready');
  page.button('send').click();
  assert.equal(page.input.value, '');
  page.edit('hello');
  gate.resolve();
  await page.wait(() => page.rows('assistant').includes('fixture-answer-1'), 'answer');
  assert.equal(page.input.value, 'hello');
  assert.deepEqual(page.rows('user'), ['hello']);
});

test('refusing admission rolls back only the local bubble and preserves the draft', {timeout: 30000}, async t => {
  const h = await setup(t);
  const page = await h.open({async beforeRequest(request) {
    if (new URL(request.url).pathname === '/bridge/api/session/prompt') return new Response('', {status: 403});
  }});
  page.edit('保留这句');
  await page.wait(() => !page.button('send').disabled, 'ready');
  page.button('send').click();
  assert.deepEqual(page.rows('user'), ['保留这句']);
  await page.wait(() => page.rows('user').length === 0 && page.element('status').classList.contains('error'), 'refused', true);
  assert.match(page.element('status').textContent ?? '', /输入内容已保留/);
  assert.equal(page.input.value, '保留这句');
  assert.equal(h.fixture.calls.length, 0);
});

test('an offline first launch can connect to the local assistant without an online event', { timeout: 20_000 }, async t => {
  const h = await setup(t);
  const page = await h.open({ initializeWindow(window) {
    Object.defineProperty(window.navigator, 'onLine', { value: false });
  } });
  assert.equal(page.dom.window.navigator.onLine, false);
  assert.ok(page.sessionId);
  assert.equal(page.button('new').disabled, false);
});
