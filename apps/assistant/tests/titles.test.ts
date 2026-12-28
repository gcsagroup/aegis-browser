import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm';
import { startAssistantHost } from '../src/host/host.ts';
import { listenAssistantApp } from '../src/server/app.ts';
import { FixtureModel } from './support/runtime.ts';
import { openAppTestPage } from './support/app-page.ts';
import type { SessionId, SessionEvent } from '@deepseek-ai/dsh-session/types';
import { ToolCallId } from '@deepseek-ai/dsh-llm';
import { waitForTitlePredecessor } from '../src/host/titles.ts';

class TitleModel extends FixtureModel {
  titles: GenerateOptions[] = [];
  gate = Promise.withResolvers<void>();
  fail = false;
  failMain = false;
  titleSettlements = 0;
  mode: 'delta' | 'complete' | 'tool-end' | 'no-finish' = 'delta';
  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    if (options.purpose === 'aegis-session-title') {
      this.titles.push(options);
      try {
        await Promise.race([this.gate.promise, delay(10_000, undefined, { signal: options.signal, ref: false })]);
        options.signal?.throwIfAborted(); if (this.fail) throw new Error('controlled auxiliary failure');
        const text = 'GTA6 PC版发售时间';
        if (this.mode === 'complete') { yield { type: 'block-end', index: 0, block: { type: 'text', text } }; yield { type: 'finish', reason: { kind: 'stop' } }; return; }
        yield { type: 'block-start', index: 0, blockType: 'text' }; yield { type: 'text-delta', index: 0, text };
        if (this.mode === 'tool-end') yield { type: 'block-end', index: 1, block: { type: 'tool-call', id: ToolCallId('forbidden-title-tool'), name: 'web_search', arguments: '{}' } };
        if (this.mode === 'no-finish') return;
        yield { type: 'block-end', index: 0, block: { type: 'text', text } }; yield { type: 'finish', reason: { kind: 'stop' } }; return;
      } finally { this.titleSettlements++; }
    }
    if (this.failMain) {
      this.failMain = false; this.calls.push(options);
      yield { type: 'finish', reason: { kind: 'error', failure: { code: 'AUTH', message: 'controlled main failure before an answer' } } }; return;
    }
    if (JSON.stringify(options.messages).includes('hold-for-stop')) { yield* super.stream(options); return; }
    this.calls.push(options); const text = '这段对话讨论《GTA6》的 PC 版本发售安排；日期需要依据官方公告。';
    yield { type: 'block-start', index: 0, blockType: 'text' }; yield { type: 'text-delta', index: 0, text };
    yield { type: 'block-end', index: 0, block: { type: 'text', text } }; yield { type: 'finish', reason: { kind: 'stop' } };
  }
}
async function setup(t: TestContext) {
  const base = fileURLToPath(new URL('../.artifacts/title-tests/', import.meta.url)); await mkdir(base, { recursive: true });
  const dataRoot = await mkdtemp(join(base, 'profile-')); const models: TitleModel[] = [];
  const pages: Awaited<ReturnType<typeof openAppTestPage>>[] = [];
  const instances: { host: Awaited<ReturnType<typeof startAssistantHost>>; app: Awaited<ReturnType<typeof listenAssistantApp>> }[] = [];
  t.after(async () => { for (const model of models) model.gate.resolve(); for (const page of pages) await page.close();
    for (const instance of instances.reverse()) { await instance.app.dispose(); await instance.host.fiber.dispose(); }
    assert.equal(dirname(resolve(dataRoot)), resolve(base)); await rm(dataRoot, { recursive: true, force: true }); });
  const open = async (storage?: Record<string, string>, contextualTitles = true, uiLocale?: 'en' | 'zh-TW') => {
    const model = new TitleModel(); models.push(model);
    const host = await startAssistantHost({ dataRoot, contextualTitles, uiLocale, model: { provider: 'fixture-only', model: 'fixture' },
      browserContext: { async prepare() { return { status: 'ready', sources: [{ id: 'page', documentId: 'doc', title: 'GTA6 官方页面', url: 'https://example.test/gta6', text: 'PRIVATE-BODY-NOT-TITLE-INPUT', capturedAt: new Date().toISOString(), truncated: false }] }; } },
      prepare(ctx) { ctx.inject(['llm'], child => child.llm.registerAdapter(['fixture-only'], model)); } });
    const token = randomBytes(32).toString('hex'); const app = await listenAssistantApp(host, token, {uiLocale}); instances.push({ host, app });
    const page = await openAppTestPage({ origin: app.origin, token, storage }); pages.push(page);
    await page.wait(() => !!page.sessionId && !page.button('new').disabled && !page.element('status').textContent, 'contextual-title Client');
    return { host, app, page, model };
  };
  return { open, instances, pages };
}

for (const locale of ['en', 'zh-TW'] as const) test('自动标题使用当前窗口语言 ' + locale, {timeout: 30_000}, async t => {
  const {page, model} = await (await setup(t)).open(undefined, true, locale);
  model.gate.resolve();
  page.edit('How do I save a page?');
  await page.wait(() => !page.button('send').disabled, '等待发送');
  page.button('send').click();
  await page.wait(() => model.titles.length === 1, '等待自动标题请求');
  assert.ok(JSON.stringify(model.titles[0]!.system).includes(locale === 'en' ? '请用English' : '请用繁體中文'));
  assert.deepEqual(model.titles[0]!.tools, []);
});

test('official title provider uses completed answer context, persists the summary, and cold reopening does not regenerate it', { timeout: 40_000 }, async t => {
  const h = await setup(t); const first = await h.open(); const { page, model, host } = first;
  page.edit('pc版什么时候出'); await page.wait(() => !page.button('send').disabled, 'title question ready'); page.button('send').click();
  // Host title generation and the Client title projection travel on separate streams.
  // Keep the auxiliary model held, then require this page to leave its blank title.
  await page.wait(() => page.button('stop').hidden && model.titles.length === 1
    && page.rows('user').includes('pc版什么时候出') && page.rows('assistant').length === 1
    && page.element('conversation-title').textContent !== '新对话', 'Client fallback projection arrives while title is pending');
  assert.equal(page.element('conversation-title').textContent, 'pc版什么时候出', 'official fallback identifies the chat while its summary is pending');
  assert.ok(JSON.stringify(model.titles[0]!.messages).includes('GTA6'));
  assert.ok(!JSON.stringify(model.titles[0]!.messages).includes('PRIVATE-BODY-NOT-TITLE-INPUT'));
  assert.deepEqual(model.titles[0]!.tools, []); assert.equal(model.titles[0]!.maxTokens, 64);
  model.gate.resolve();
  await page.wait(() => page.element('conversation-title').textContent === 'GTA6 PC版发售时间', 'formal context summary reaches UI');
  page.edit('换个话题，解释一下浏览器书签'); await page.wait(() => !page.button('send').disabled, 'new topic ready'); page.button('send').click();
  await page.wait(() => page.button('stop').hidden && model.calls.length === 2, 'follow-up completes');
  await host.sessionPersistence.flush();
  assert.equal(model.titles.length, 1, 'later turns make no auxiliary title call');
  assert.equal(page.element('conversation-title').textContent, 'GTA6 PC版发售时间', 'the first accepted title survives topic changes');
  const id = page.sessionId; const storage = page.storage();
  const journal = await host.sessionController.page({ address: { kind: 'session', sessionId: id as SessionId }, maxMessages: 100 }, AbortSignal.timeout(5000));
  assert.ok(journal.records.some(row => { if (row.type !== 'event') return false; const event = row.event as SessionEvent; return event.type === 'session/title' && event.data.source.kind === 'provider'; }));
  await page.close(); h.pages.splice(h.pages.indexOf(page), 1); await first.app.dispose(); await host.fiber.dispose(); h.instances.splice(h.instances.findIndex(instance => instance.host === host), 1);
  const reopened = await h.open(storage); reopened.model.gate.resolve();
  await reopened.page.wait(() => reopened.page.element('conversation-title').textContent === 'GTA6 PC版发售时间', 'cold persisted summary');
  assert.equal(reopened.model.calls.length, 0); assert.equal(reopened.model.titles.length, 0);
});

test('editing the first question creates a real seeded branch and titles its first completed answer without a second prompt', { timeout: 35_000 }, async t => {
  const h = await setup(t); const { page, model, host } = await h.open(); model.fail = true; model.gate.resolve();
  page.edit('原先的问题'); await page.wait(() => !page.button('send').disabled, 'seed parent ready'); page.button('send').click();
  await page.wait(() => page.button('stop').hidden && model.titleSettlements === 1, 'parent completed with fallback');
  const parentId = page.sessionId;
  model.fail = false;
  const wrapper = page.element('messages').querySelector<HTMLElement>('.user-message')!;
  wrapper.querySelector<HTMLButtonElement>('.edit-question')!.click();
  const editor = wrapper.querySelector<HTMLTextAreaElement>('.message-editor')!;
  editor.value = 'pc版什么时候出'; editor.dispatchEvent(new page.dom.window.Event('input', {bubbles: true}));
  wrapper.querySelector<HTMLButtonElement>('.update-question')!.click();
  await page.wait(() => page.sessionId !== parentId && page.button('stop').hidden && model.calls.length === 2, 'edited branch completed');
  const child = host.sessions.get(page.sessionId as SessionId)!;
  assert.equal(child.header.isSeeded, true, 'seed comes from official fork, not a fabricated header');
  assert.equal(child.snapshotEvents().filter(event => event.type === 'user/message' && event.data.source.kind === 'user').length, 1);
  await page.wait(() => page.element('conversation-title').textContent === 'GTA6 PC版发售时间', 'seeded first answer supplies its summary');
  assert.equal(model.titles.length, 2, 'one title request per completed branch');
  assert.equal(child.snapshotEvents().filter(event => event.type === 'session/title' && event.data.source.kind === 'provider').length, 1);
});

test('a queued auxiliary wait cancels before its unrelated predecessor finishes', async () => {
  const held = Promise.withResolvers<void>(); const cancellation = new AbortController();
  const waiting = waitForTitlePredecessor(held.promise, cancellation.signal); cancellation.abort(new Error('superseded queued title'));
  await assert.rejects(waiting, /superseded queued title/); held.resolve();
});

for (const mode of ['complete', 'tool-end', 'no-finish'] as const) test(`official title stream assembly handles ${mode} without adopting tools or a missing success`, { timeout: 30_000 }, async t => {
  const h = await setup(t); const { page, model } = await h.open(); model.mode = mode; model.gate.resolve();
  page.edit('pc版什么时候出'); await page.wait(() => !page.button('send').disabled, 'title stream input ready'); page.button('send').click();
  await page.wait(() => model.titles.length === 1 && page.button('stop').hidden && page.rows('assistant').length === 1, 'title stream delivered');
  if (mode === 'complete') await page.wait(() => page.element('conversation-title').textContent === 'GTA6 PC版发售时间', 'complete-block text accepted');
  else { await delay(50); assert.equal(page.element('conversation-title').textContent, 'pc版什么时候出'); }
  assert.equal(model.calls.length, 1); assert.equal(page.element('status').classList.contains('error'), false);
});

test('an older completed chat without a summary is backfilled on cold open, without rerunning the conversation', { timeout: 35_000 }, async t => {
  const h = await setup(t); const first = await h.open(undefined, false);
  first.page.edit('pc版什么时候出'); await first.page.wait(() => !first.page.button('send').disabled, 'backfill seed input ready'); first.page.button('send').click();
  await first.page.wait(() => first.page.button('stop').hidden && first.page.rows('assistant').length === 1, 'legacy completed chat');
  const storage = first.page.storage(); await first.page.close(); h.pages.splice(h.pages.indexOf(first.page), 1);
  await first.app.dispose(); await first.host.fiber.dispose(); h.instances.splice(h.instances.findIndex(instance => instance.host === first.host), 1);
  const second = await h.open(storage); second.model.gate.resolve();
  await second.page.wait(() => second.page.element('conversation-title').textContent === 'GTA6 PC版发售时间', 'legacy context summary backfilled');
  assert.equal(second.model.calls.length, 0); assert.equal(second.model.titles.length, 1);
});

test('auxiliary title failure cannot fail a completed chat and retains the official fallback', { timeout: 30_000 }, async t => {
  const h = await setup(t); const { page, model } = await h.open(); model.fail = true; model.gate.resolve();
  page.edit('pc版什么时候出'); await page.wait(() => !page.button('send').disabled, 'auxiliary failure input ready'); page.button('send').click();
  await page.wait(() => page.button('stop').hidden && model.titles.length === 1 && page.rows('assistant').length === 1, 'chat succeeds independently');
  await delay(50); assert.equal(page.element('status').classList.contains('error'), false);
  assert.equal(page.element('conversation-title').textContent, 'pc版什么时候出'); assert.equal(model.calls.length, 1);
});

test('a stopped main turn makes no title-model call, and a user-pinned official title stays pinned', { timeout: 35_000 }, async t => {
  const h = await setup(t); const { page, model, host } = await h.open(); model.gate.resolve();
  page.edit('hold-for-stop'); await page.wait(() => !page.button('send').disabled, 'stopped title input ready'); page.button('send').click();
  await page.wait(() => !page.button('stop').hidden && page.rows('assistant').length === 1, 'partial main response'); page.button('stop').click();
  await page.wait(() => page.button('stop').hidden, 'official stop'); assert.equal(model.titles.length, 0);
  const session = host.sessions.get(page.sessionId as SessionId)!; host.sessionTitle.rename(session, '用户固定的主题');
  page.edit('继续聊GTA6'); await page.wait(() => !page.button('send').disabled, 'pinned continuation ready'); page.button('send').click(); await page.wait(() => page.button('stop').hidden && model.calls.length === 2, 'continue with pinned title');
  await page.wait(() => page.element('conversation-title').textContent === '用户固定的主题', 'pinned title in UI'); assert.equal(model.titles.length, 0);
});

for (const first of ['cancelled', 'failed'] as const) test(`the first successful answer supplies one title after a ${first} first turn`, { timeout: 35_000 }, async t => {
  const h = await setup(t); const { page, model, host } = await h.open(); model.gate.resolve();
  model.failMain = first === 'failed';
  page.edit(first === 'cancelled' ? 'hold-for-stop' : '第一问未取得回答');
  await page.wait(() => !page.button('send').disabled, 'initial question ready'); page.button('send').click();
  if (first === 'cancelled') {
    await page.wait(() => !page.button('stop').hidden && page.rows('assistant').length === 1, 'initial partial answer'); page.button('stop').click();
  }
  await page.wait(() => page.button('stop').hidden && model.calls.length === 1 && (first !== 'failed' || !!page.element('messages').querySelector('.turn-notice:not([hidden])')?.textContent?.trim() && !page.element('status').classList.contains('error')), 'initial unsuccessful turn settles', first === 'failed');
  if (first === 'failed') assert.equal(!!page.element('messages').querySelector('.turn-notice:not([hidden])')?.textContent?.trim() && !page.element('status').classList.contains('error'), true);
  assert.equal(model.titles.length, 0);
  page.edit('继续讨论GTA6的PC版本'); await page.wait(() => !page.button('send').disabled, 'successful follow-up ready', first === 'failed'); page.button('send').click();
  await page.wait(() => page.button('stop').hidden && model.calls.length === 2 && !page.element('status').classList.contains('error'), 'follow-up completed and prior error cleared', first === 'failed');
  await page.wait(() => page.element('conversation-title').textContent === 'GTA6 PC版发售时间', 'title recovered after unsuccessful first turn');
  assert.equal(model.titles.length, 1);
  const session = host.sessions.get(page.sessionId as SessionId)!;
  assert.equal(session.snapshotEvents().filter(event => event.type === 'session/title' && event.data.source.kind === 'provider').length, 1);
  page.edit('换个普通话题'); await page.wait(() => !page.button('send').disabled, 'later chat ready'); page.button('send').click();
  await page.wait(() => page.button('stop').hidden && model.calls.length === 3, 'later chat completed');
  assert.equal(model.titles.length, 1, 'ordinary later turns do not regenerate an accepted title');
});

test('a failed title is retried only after a later successful answer, never immediately on the same completion', { timeout: 35_000 }, async t => {
  const h = await setup(t); const { page, model } = await h.open(); model.gate.resolve(); model.fail = true;
  page.edit('pc版什么时候出'); await page.wait(() => !page.button('send').disabled, 'first title question ready'); page.button('send').click();
  // Auxiliary settlement is a Host fact; its independent Client title
  // projection must arrive before the strict fallback assertion below.
  await page.wait(() => page.button('stop').hidden && model.titleSettlements === 1
    && page.rows('user').includes('pc版什么时候出') && page.rows('assistant').length === 1
    && page.element('conversation-title').textContent !== '新对话', 'failed auxiliary and Client fallback projection settle');
  assert.equal(model.titles.length, 1); assert.equal(page.element('conversation-title').textContent, 'pc版什么时候出');
  model.fail = false;
  page.edit('继续这个话题'); await page.wait(() => !page.button('send').disabled, 'second title question ready'); page.button('send').click();
  await page.wait(() => page.element('conversation-title').textContent === 'GTA6 PC版发售时间', 'later completion recovers failed title');
  assert.equal(model.titles.length, 2);
});

for (const pin of [false, true]) test(`overlapping successful turns share one recovery title${pin ? ' and a user rename rejects its late result' : ''}`, { timeout: 35_000 }, async t => {
  const h = await setup(t); const { page, model, host } = await h.open(); model.failMain = true;
  page.edit('尚未回答的问题'); await page.wait(() => !page.button('send').disabled, 'failed seed ready'); page.button('send').click();
  await page.wait(() => page.button('stop').hidden && model.calls.length === 1 && !!page.element('messages').querySelector('.turn-notice:not([hidden])')?.textContent?.trim() && !page.element('status').classList.contains('error'), 'failed seed settles', true);
  assert.equal(!!page.element('messages').querySelector('.turn-notice:not([hidden])')?.textContent?.trim() && !page.element('status').classList.contains('error'), true);
  page.edit('继续讨论GTA6'); await page.wait(() => !page.button('send').disabled, 'recovery ready', true); page.button('send').click();
  await page.wait(() => page.button('stop').hidden && model.titles.length === 1 && !page.element('status').classList.contains('error'), 'recovery title held and prior error cleared', true);
  page.edit('再说明一下'); await page.wait(() => !page.button('send').disabled, 'overlapping turn ready'); page.button('send').click();
  await page.wait(() => page.button('stop').hidden && model.calls.length === 3, 'next main turn is independent');
  assert.equal(model.titles.length, 1, 'a pending auxiliary call is not duplicated');
  if (pin) host.sessionTitle.rename(host.sessions.get(page.sessionId as SessionId)!, '用户确认的主题');
  model.gate.resolve();
  await page.wait(() => page.element('conversation-title').textContent === (pin ? '用户确认的主题' : 'GTA6 PC版发售时间'), 'one accepted title after overlap');
  assert.equal(model.titles.length, 1);
});

test('a later completion waits for the original automatic title instead of superseding it', { timeout: 35_000 }, async t => {
  const h = await setup(t); const { page, model } = await h.open();
  page.edit('pc版什么时候出'); await page.wait(() => !page.button('send').disabled, 'automatic title question ready'); page.button('send').click();
  await page.wait(() => page.button('stop').hidden && model.titles.length === 1, 'automatic title held');
  page.edit('之后换个话题'); await page.wait(() => !page.button('send').disabled, 'second main question ready'); page.button('send').click();
  await page.wait(() => page.button('stop').hidden && model.calls.length === 2, 'second main completes before the title');
  assert.equal(model.titles.length, 1); model.gate.resolve();
  await page.wait(() => page.element('conversation-title').textContent === 'GTA6 PC版发售时间', 'original automatic title accepted');
  assert.equal(model.titles.length, 1);
});

test('replaying an initially cancelled chat recovers a title only after a new completed answer', { timeout: 40_000 }, async t => {
  const h = await setup(t); const first = await h.open();
  first.page.edit('hold-for-stop'); await first.page.wait(() => !first.page.button('send').disabled, 'cold recovery seed ready'); first.page.button('send').click();
  await first.page.wait(() => !first.page.button('stop').hidden && first.page.rows('assistant').length === 1, 'cold recovery seed partial'); first.page.button('stop').click();
  await first.page.wait(() => first.page.button('stop').hidden, 'cold recovery seed cancelled');
  await first.host.sessionPersistence.flush(); const sid = first.page.sessionId, storage = first.page.storage();
  await first.page.close(); h.pages.splice(h.pages.indexOf(first.page), 1); await first.app.dispose(); await first.host.fiber.dispose();
  h.instances.splice(h.instances.findIndex(instance => instance.host === first.host), 1);
  const second = await h.open(storage); second.model.gate.resolve(); assert.equal(second.page.sessionId, sid);
  assert.equal(second.model.calls.length, 0); assert.equal(second.model.titles.length, 0);
  second.page.edit('继续GTA6的话题'); await second.page.wait(() => !second.page.button('send').disabled, 'cold recovery question ready'); second.page.button('send').click();
  await second.page.wait(() => second.page.element('conversation-title').textContent === 'GTA6 PC版发售时间', 'same chat cold title recovery');
  assert.equal(second.model.calls.length, 1); assert.equal(second.model.titles.length, 1);
});

test('a successful regenerated answer repairs an absent title without a second human prompt', { timeout: 35_000 }, async t => {
  const h = await setup(t); const { page, model, host } = await h.open(); model.failMain = true; model.gate.resolve();
  page.edit('pc版什么时候出'); await page.wait(() => !page.button('send').disabled, 'regenerated title seed ready'); page.button('send').click();
  const retry = () => page.element('messages').querySelector<HTMLButtonElement>('[aria-label="重新回答"]');
  await page.wait(() => page.button('stop').hidden && !!page.element('messages').querySelector('.turn-notice:not([hidden])')?.textContent?.trim() && !page.element('status').classList.contains('error') && !!retry() && !retry()!.disabled, 'failed turn offers regeneration', true);
  assert.equal(model.titles.length, 0); retry()!.click();
  await page.wait(() => page.button('stop').hidden && page.element('conversation-title').textContent === 'GTA6 PC版发售时间', 'regeneration supplies the absent title', true);
  assert.equal(model.calls.length, 2); assert.equal(model.titles.length, 1);
  const events = host.sessions.get(page.sessionId as SessionId)!.snapshotEvents();
  assert.equal(events.filter(event => event.type === 'user/message' && event.data.source.kind === 'user').length, 1);
  assert.equal(events.filter(event => event.type === 'user/message' && event.data.source.kind === 'aegis-regeneration').length, 1);
  const ended = events.findLast(event => event.type === 'turn/end');
  assert.ok(ended?.type === 'turn/end'); assert.equal(ended.data.reason.kind, 'completed');
  t.diagnostic(`Regenerated-title scope only; prior failure notice still visible: ${page.element('status').classList.contains('error')}`);
});
