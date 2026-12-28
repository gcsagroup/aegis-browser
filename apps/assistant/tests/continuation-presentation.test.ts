import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setImmediate as nextTask } from 'node:timers/promises';
import type { Context } from '@deepseek-ai/cordis';
import type { SessionId } from '@deepseek-ai/dsh-session/types';
import type { SessionReference } from '@deepseek-ai/dsh-api-session-controller/client';
import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm';
import { continuationPrompt } from '../src/continuation.ts';
import { startAssistantHost } from '../src/host/host.ts';
import { listenAssistantApp } from '../src/server/app.ts';
import { projectTranscript } from '../src/client/transcript.ts';
import { createTestClient } from './support/client.ts';
import { FixtureModel, inProcessCarrier, publishedClientModules, waitFor } from './support/runtime.ts';
import { openAppTestPage } from './support/app-page.ts';
import { pendingContinuationSource } from '../src/pending-continuation.ts';
import type { DshWindow } from '@deepseek-ai/dsh-client-modules/client';
import type { ISessions } from '@deepseek-ai/dsh-api-session-controller/client';

type Page = Awaited<ReturnType<typeof openAppTestPage>>;
type PageOptions = Parameters<typeof openAppTestPage>[0];
const textOf = (content: readonly { type: string; text?: string }[]) =>
  content.flatMap(block => block.type === 'text' ? [block.text ?? ''] : []).join('');
const questions = (page: Page) => [...page.dom.window.document.querySelectorAll<HTMLElement>('.user-question')];
const rowFor = (page: Page, question: string) => {
  const node = questions(page).find(node => node.textContent === question);
  assert.ok(node, 'the actual transcript must contain the expected visible question');
  const row = node.closest<HTMLElement>('.user-message'); assert.ok(row); return row;
};

/** Observe this page's actual service, without constructing another Client/view. */
function observeSessions(window: Page['dom']['window'], observe: (sessions: ISessions) => void) {
  type Facade = NonNullable<DshWindow['__ModuleLoader__']>;
  let facade: Facade | undefined;
  Object.defineProperty(window, '__ModuleLoader__', { configurable: true, get: () => facade, set(value: Facade) {
    facade = new Proxy(value, { get(target, property) {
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
    } });
  } });
}

/** Actual product Host, published Client modules, HTTP and built app. All generations
 * use this in-process fixture adapter; no external model, Chromium or CU is involved.
 * Restart below creates new Host/Client/app services from disk in the same process;
 * it does not claim abrupt-process or power-loss recovery coverage. */
async function fixture(t: TestContext, model: FixtureModel) {
  const base = fileURLToPath(new URL('../.artifacts/continuation-presentation/', import.meta.url));
  await mkdir(base, { recursive: true }); const root = await mkdtemp(join(base, 'profile-'));
  let host: Context | undefined, app: Awaited<ReturnType<typeof listenAssistantApp>> | undefined, token = '';
  const pages: Page[] = [], beforeClose: (() => void | Promise<void>)[] = [];
  const copied: string[] = [], saved: { name: string; blob: Blob }[] = [];
  const boot = async () => {
    host = await startAssistantHost({ dataRoot: root, skills: false, contextualTitles: false,
      model: { provider: 'presentation-fixture-only', model: 'fixture' },
      prepare(ctx) { ctx.inject(['llm'], child => child.llm.registerAdapter(['presentation-fixture-only'], model)); } });
    token = randomBytes(32).toString('hex'); app = await listenAssistantApp(host, token);
  };
  const close = async () => {
    for (const release of beforeClose) await release();
    for (const page of pages.splice(0)) await page.close();
    const oldApp = app; app = undefined; await oldApp?.dispose();
    const oldHost = host; host = undefined; await oldHost?.fiber.dispose();
  };
  t.after(async () => {
    await close(); assert.equal(dirname(resolve(root)), resolve(base));
    await rm(root, { recursive: true, force: true });
  });
  await boot();
  const open = async (options: Pick<PageOptions, 'beforeRequest' | 'afterResponse' | 'storage' | 'initializeWindow'> = {}) => {
    assert.ok(app); const origin = app.origin, objects = new Map<string, Blob>(); let serial = 0;
    const page = await openAppTestPage({ origin, token, ...options, initializeWindow(window) {
      Object.assign(window, { Blob });
      Object.defineProperty(window.navigator, 'clipboard', { value: { async writeText(text: string) { copied.push(text); } } });
      Object.assign(window.URL, {
        createObjectURL(blob: Blob) { const id = `blob:${origin}/continuation-export-${++serial}`; objects.set(id, blob); return id; },
        revokeObjectURL(id: string) { objects.delete(id); },
      });
      window.HTMLAnchorElement.prototype.click = function() {
        const blob = objects.get(this.href); assert.ok(blob, 'export uses the actual prepared Blob');
        assert.match(this.download, /\.md$/); saved.push({ name: this.download, blob });
      };
      options.initializeWindow?.(window);
    } });
    pages.push(page);
    // select() exposes SID and enables the editor before its official binding
    // and startup have settled. Wait for the actual loading boundary as well.
    await page.wait(() => !!page.sessionId && !page.input.disabled && page.element('loading-state').hidden, 'presentation app fully loaded', true);
    return page;
  };
  const historyTarget = async (page: Page, sid: string) => {
    page.showHistory();
    const target = () => page.historyItems.find(row => row.dataset.sessionId === sid);
    await page.wait(() => !!target()?.isConnected && !target()!.disabled, 'history target actionable', true);
    return target()!;
  };
  return { model, copied, saved, get host() { assert.ok(host); return host; }, open,
    beforeClose(release: () => void | Promise<void>) { beforeClose.push(release); },
    async restart() { const previous = host; await close(); await boot(); assert.notEqual(host, previous); },
    async reopen(page: Page, sid: string) {
      const target = await historyTarget(page, sid); let clicked = false;
      target.addEventListener('click', () => { clicked = true; }, { once: true });
      assert.equal(target.disabled, false, 'the single history click is actionable at dispatch'); page.openHistory(sid);
      assert.equal(clicked, true, 'the driver must dispatch an actual history click rather than call click on a disabled row');
      await page.wait(() => page.sessionId === sid && page.element('history-panel').hidden && !page.input.disabled && page.element('loading-state').hidden, 'history reopened and loaded', true);
    },
    async copyQuestion(page: Page, visible: string) {
      const before = copied.length; rowFor(page, visible).querySelector<HTMLButtonElement>('.copy-question')!.click();
      await page.wait(() => copied.length === before + 1, 'question copied', true); return copied.at(-1)!;
    },
    async copyConversation(page: Page, sid: string) {
      await historyTarget(page, sid); page.showHistoryContext(sid); const before = copied.length;
      page.button('copy-conversation').click(); await page.wait(() => copied.length === before + 1, 'server Markdown copied', true);
      return copied.at(-1)!;
    },
    async markdown(page: Page, sid: string) {
      await historyTarget(page, sid); page.showHistoryContext(sid); page.button('download-conversation').click();
      const before = saved.length; page.button('export-save').click();
      await page.wait(() => saved.length === before + 1, 'server Markdown download prepared', true);
      const file = saved.at(-1)!; assert.equal(file.name, `Aegis-${sid}.md`);
      const text = await file.blob.text();
      page.dom.window.document.querySelector<HTMLDialogElement>('#conversation-export')!.close(); return text;
    },
  };
}

async function send(page: Page, text: string) {
  page.edit(text); await page.wait(() => !page.button('send').disabled && page.button('send').dataset.action === 'send', 'ordinary send enabled', true);
  page.button('send').click(); await page.wait(() => page.input.value === '', 'ordinary input accepted', true);
}
const userInputs = (options: GenerateOptions) => options.messages.filter(message => message.source?.kind === 'user').map(message => textOf(message.content));

// The actual pending command supplies the long model-facing cue. Its HTTP
// receipt is deliberately late while official events have already accepted it.
test('paused pending continuation stays short through late receipt, SID switch, question copy and Markdown without hiding similar user prose', { timeout: 60000 }, async t => {
  const model = new FixtureModel(), h = await fixture(t, model);
  const received = Promise.withResolvers<void>(), release = Promise.withResolvers<void>(), returned = Promise.withResolvers<void>();
  h.beforeClose(() => { release.resolve(); }); let promptRequests = 0, commandRequests = 0, sessions: ISessions | undefined;
  const page = await h.open({ initializeWindow(window) { observeSessions(window, service => { sessions = service; }); },
    async beforeRequest(request) { if (new URL(request.url).pathname === '/bridge/api/session/prompt') ++promptRequests; },
    async afterResponse(request, response) {
    if (new URL(request.url).pathname !== '/bridge/answer/continue-pending') return;
    assert.equal(++commandRequests, 1, 'the single explicit continuation uses its command carrier');
    assert.equal(response.status, 200); received.resolve(); await release.promise; returned.resolve();
  } });
  await send(page, 'hold-for-stop');
  await page.wait(() => model.calls.length === 1 && !page.button('stop').hidden, 'controlled original turn running', true);
  const sid = page.sessionId as SessionId, pendingQuestion = 'NEW QUEUED USER INPUT'; assert.ok(sessions);
  await page.wait(() => !!sessions?.list.getSnapshot().byId[sid], 'same page catalog knows the queued Session', true);
  const reference = sessions.retain(sid, { source: 'assistantView' }); h.beforeClose(() => reference.release());
  const owner = await reference.ready; assert.equal(owner.session.sessionId, sid);
  // Busy Send guides immediately. Queue fixture setup uses the same official
  // Session and HTTP transport; this non-Native fixture has no selection header.
  const submission = owner.session.beginSubmission({ mode: 'queue', text: pendingQuestion, attachments: [] });
  assert.equal((await owner.session.prompt([{ type: 'text', text: pendingQuestion }], 'queue', undefined, submission.requestId)).ok, true);
  const admitted = h.host.sessions.list().find(session => session.id === sid); assert.ok(admitted);
  const pending = admitted.snapshotEvents().flatMap(event => event.type === 'agent/inbox/spliced' && event.data.target === 'next-turn' ? event.data.inserted : [])
    .find(message => message.source.kind === 'user' && 'rpcId' in message.source && message.source.rpcId === submission.requestId);
  assert.ok(pending); assert.equal(textOf(pending.content), pendingQuestion);
  assert.equal(admitted.snapshotEvents().some(event => event.type === 'user/message' && event.data.id === pending.id), false, 'queued occurrence is not claimed before Stop');
  await page.wait(() => [...page.dom.window.document.querySelectorAll('.input-pending-preview')].some(row => row.textContent === 'NEW QUEUED USER INPUT'), 'actual pending input visible', true);
  page.button('stop').click();
  await page.wait(() => page.button('stop').hidden && page.button('send').dataset.action === 'resume-pending' && !page.button('send').disabled, 'stopped turn exposes pending continuation', true);
  const cue = continuationPrompt('pending', 'user-stop'), label = '继续处理待处理消息';
  const stopped = admitted.snapshotEvents().findLast(event => event.type === 'turn/end'); assert.ok(stopped?.type === 'turn/end');
  assert.equal(stopped.data.reason.kind, 'aborted');
  page.button('send').click(); await received.promise;
  await page.wait(() => model.calls.length === 2 && page.rows('assistant').includes('fixture-answer-2') && page.button('stop').hidden && questions(page).some(node => node.textContent === pendingQuestion), 'formal claim precedes late HTTP receipt', true);
  // readSurface is the conversation projection, which excludes control events.
  // The live official Session journal owns turn/end and its terminal reason.
  const completed = () => admitted.snapshotEvents().some(event => event.type === 'turn/end' && event.data.turn === 2 && event.data.reason.kind === 'completed');
  await page.wait(completed, 'official Host continuation terminal', true);
  assert.equal(completed(), true, 'continuation has a formal successful terminal');
  const controls = model.calls[1]!.messages.filter(message => pendingContinuationSource(message.source)); assert.equal(controls.length, 1);
  const control = pendingContinuationSource(controls[0]!.source)!;
  assert.equal(control.ownerSessionId, sid); assert.equal(control.parentTurn, stopped.data.turn); assert.equal(control.parentEndSeq, Number(stopped.seq));
  assert.equal(control.actionId, `pending-${stopped.data.turn}-${Number(stopped.seq)}`);
  assert.equal(textOf(controls[0]!.content), cue, 'the real controlled generation receives the complete internal guidance');
  assert.equal(userInputs(model.calls[1]!).includes(cue), false, 'control is not a new ordinary user question');
  assert.ok(userInputs(model.calls[1]!).includes(pendingQuestion));
  assert.equal(model.calls[1]!.messages.findLast(message => message.source?.kind === 'user')?.id, pending.id);
  assert.equal(admitted.snapshotEvents().filter(event => event.type === 'user/message' && event.data.id === pending.id).length, 1, 'original pending occurrence is claimed once');
  assert.equal(promptRequests, 2, 'pending continuation sends no third ordinary prompt');
  assert.equal(questions(page).filter(node => node.textContent === label).length, 0);
  assert.equal(rowFor(page, pendingQuestion).querySelector<HTMLButtonElement>('.edit-question')!.hidden, false);
  await page.wait(() => [...page.element('messages').querySelectorAll<HTMLElement>('.assistant-turn')]
    .find(row => row.dataset.questionId === pending.id)?.querySelector<HTMLButtonElement>('.copy-answer')?.hidden === false, 'formal answer belongs to the original pending question', true);
  assert.doesNotMatch(page.element('messages').textContent!, /本次只处理这些消息|结果未知时先核实/);
  assert.equal(await h.copyQuestion(page, pendingQuestion), pendingQuestion);
  page.edit('A UNSENT DRAFT');
  await page.wait(() => !page.button('add-pages').disabled, 'new conversation action available', true);
  page.button('add-pages').click(); page.button('new').click();
  await page.wait(() => !!page.sessionId && page.sessionId !== sid && !page.input.disabled, 'different SID selected before old receipt', true);
  const other = page.sessionId; page.edit('B UNSENT DRAFT'); release.resolve();
  await returned.promise; await nextTask();
  await page.wait(() => page.sessionId === other && page.input.value === 'B UNSENT DRAFT' && !page.element('status').classList.contains('error'), 'late continuation receipt leaves selected draft alone', true);
  const copied = await h.copyConversation(page, sid), markdown = await h.markdown(page, sid);
  for (const text of [copied, markdown]) { assert.ok(text.includes(pendingQuestion)); assert.ok(text.includes('fixture-answer-2'));
    assert.ok(!text.includes(label)); assert.ok(!text.includes(cue)); assert.ok(!text.includes('B UNSENT DRAFT')); }
  assert.equal(page.sessionId, other, 'history export does not activate the source conversation');
  assert.equal(model.calls.length, 2, 'copy/export and the late receipt cannot replay a generation');
  await h.reopen(page, sid);
  const similar = '这是一条真实用户说明，请完整保留以下文字：' + cue + '并且这是额外的用户内容。';
  await send(page, similar);
  await page.wait(() => model.calls.length === 3 && page.rows('assistant').includes('fixture-answer-3') && page.button('stop').hidden, 'similar real user prose completed', true);
  const ordinary = rowFor(page, similar); assert.equal(ordinary.querySelector<HTMLButtonElement>('.edit-question')!.hidden, false);
  assert.equal(await h.copyQuestion(page, similar), similar, 'near-match genuine prose remains literal and copyable');
  const surface = await h.host.sessionQuery.readSurface(sid);
  const visible = projectTranscript(surface.events).rows.find(row => row.kind === 'user' && row.text === similar);
  assert.ok(visible?.kind === 'user'); assert.equal(visible.command, undefined);
  const finalMarkdown = await h.markdown(page, sid);
  assert.ok(finalMarkdown.includes(similar));
  assert.equal(finalMarkdown.split(cue).length - 1, 1, 'only genuine quoted user prose contains the full cue; the command remains short');
  assert.equal(surface.events.filter(event => event.type === 'user/message' && event.data.source.kind === 'user' && textOf(event.data.content) === cue).length, 0);
  const durableControls = surface.events.flatMap(event => event.type === 'user/message' && pendingContinuationSource(event.data.source) ? [event.data] : []);
  assert.equal(durableControls.length, 1); assert.equal(textOf(durableControls[0]!.content), cue);
  assert.deepEqual(pendingContinuationSource(durableControls[0]!.source), control, 'durable control retains its exact Host-owned provenance');
  assert.deepEqual(page.errors, []);
});

class HeldQueueModel extends FixtureModel {
  readonly entered = Promise.withResolvers<void>();
  readonly release = Promise.withResolvers<void>();
  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.calls.push(options); const text = `CONTROLLED QUEUE ANSWER ${this.calls.length}`;
    yield { type: 'block-start', index: 0, blockType: 'text' };
    yield { type: 'text-delta', index: 0, text };
    if (this.calls.length === 1) {
      const aborted = Promise.withResolvers<never>(), abort = () => aborted.reject(options.signal?.reason);
      options.signal?.addEventListener('abort', abort, { once: true }); this.entered.resolve();
      try { options.signal?.throwIfAborted(); await Promise.race([this.release.promise, aborted.promise]); }
      finally { options.signal?.removeEventListener('abort', abort); }
    }
    yield { type: 'block-end', index: 0, block: { type: 'text', text } };
    yield { type: 'finish', reason: { kind: 'stop' } };
  }
}

test('official Inbox commands stay short while queued, formally claimed, cold-reopened, copied and exported while durable model inputs stay complete', { timeout: 60000 }, async t => {
  const model = new HeldQueueModel(), h = await fixture(t, model); h.beforeClose(() => { model.release.resolve(); });
  const page = await h.open(); await send(page, 'CONTROLLED FIRST TURN'); await model.entered.promise;
  const sid = page.sessionId as SessionId, carrier = inProcessCarrier(h.host);
  let client: Awaited<ReturnType<typeof createTestClient>> | undefined, reference: SessionReference | undefined, detached = false;
  const detach = async () => {
    if (detached) return; detached = true;
    try { reference?.release(); await client?.dispose(); }
    finally { await carrier.dispose(); }
  };
  // Own the new connection before any catalog/retain operation can fail.
  h.beforeClose(detach);
  client = await createTestClient(carrier.transport, publishedClientModules());
  await waitFor(client.connection.generation, value => value !== undefined, 'official queue Client connected');
  // This SID was created by the app's independent Client. Refresh this Client's
  // official catalog before retaining it; do not bypass resolveTarget's guard.
  await client.sessions.refresh();
  reference = client.sessions.retain(sid, { source: 'assistantView' }); const binding = await reference.ready;
  const commands = [
    { prompt: continuationPrompt('pending', 'user-stop'), label: '继续处理待处理消息' },
    { prompt: continuationPrompt('pending', 'error'), label: '继续处理待处理消息' },
    { prompt: continuationPrompt('pending', 'ended'), label: '继续处理待处理消息' },
    { prompt: continuationPrompt('task', 'user-stop'), label: '继续任务' },
    { prompt: '继续刚才未完成的任务，请先核对当前状态再继续。', label: '继续任务' },
  ];
  for (const command of commands) {
    const submission = binding.session.beginSubmission({ mode: 'queue', text: command.label, attachments: [] });
    assert.equal((await binding.session.prompt([{ type: 'text', text: command.prompt }], 'queue', undefined, submission.requestId)).ok, true);
  }
  await page.wait(() => page.dom.window.document.querySelectorAll('.input-pending-preview').length === commands.length, 'official Inbox commands rendered', true);
  const previews = [...page.dom.window.document.querySelectorAll<HTMLElement>('.input-pending-preview')];
  assert.deepEqual(previews.map(row => row.textContent), commands.map(row => row.label));
  assert.deepEqual(previews.map(row => row.title), commands.map(row => row.label));
  for (const button of page.dom.window.document.querySelectorAll<HTMLButtonElement>('#input-delivery [aria-label="编辑排队消息"]')) assert.equal(button.disabled, true);
  for (const command of commands) assert.ok(!page.element('input-delivery').textContent!.includes(command.prompt));
  assert.equal(model.calls.length, 1, 'queue receipt alone does not run another model step');
  model.release.resolve();
  await page.wait(() => model.calls.length >= 2 && page.button('stop').hidden && questions(page).filter(node => commands.some(command => command.label === node.textContent)).length === commands.length && page.element('input-delivery').hidden, 'official claim replaces queued cards with short transcript rows', true);
  await waitFor(binding.eventSource, state => state.entries.some(row => row.event.type === 'turn/end' && row.event.data.turn >= 2 && row.event.data.reason.kind === 'completed'), 'formal queue-consumption terminal');
  for (const command of commands) {
    assert.ok(model.calls.some(call => userInputs(call).includes(command.prompt)), 'claimed model input keeps the original full command');
    assert.ok(!page.element('messages').textContent!.includes(command.prompt));
    assert.ok(rowFor(page, command.label).querySelector<HTMLButtonElement>('.edit-question')!.hidden);
    assert.equal(await h.copyQuestion(page, command.label), command.label);
  }
  const markdown = await h.markdown(page, sid);
  for (const command of commands) { assert.ok(markdown.includes(command.label)); assert.ok(!markdown.includes(command.prompt)); }
  const before = await h.host.sessionQuery.readSurface(sid), generations = model.calls.length, storage = page.storage();
  const durableCommands = before.events.flatMap(event => event.type === 'user/message' && event.data.source.kind === 'user' ? [textOf(event.data.content)] : []).filter(text => commands.some(command => command.prompt === text));
  assert.deepEqual(durableCommands, commands.map(row => row.prompt), 'presentation cannot rewrite the durable user inputs');
  await detach(); await h.restart();
  const restored = await h.open({ storage }); await h.reopen(restored, sid);
  await restored.wait(() => questions(restored).filter(node => commands.some(command => command.label === node.textContent)).length === commands.length, 'cold Host journal presents short commands', true);
  assert.equal(model.calls.length, generations, 'cold opening/history selection cannot replay an old model request');
  for (const command of commands) {
    assert.ok(!restored.element('messages').textContent!.includes(command.prompt));
    assert.equal(await h.copyQuestion(restored, command.label), command.label);
  }
  assert.equal(await h.copyConversation(restored, sid), markdown);
  assert.equal(await h.markdown(restored, sid), markdown, 'server Markdown after cold restore keeps the same public presentation');
  const after = await h.host.sessionQuery.readSurface(sid);
  assert.deepEqual(after.events, before.events, 'new Host services recover the original official journal, not a sanitized replacement');
  assert.equal(model.calls.length, generations); assert.deepEqual(restored.errors, []);
});
