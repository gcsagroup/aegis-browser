import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import type { Context } from '@deepseek-ai/cordis';
import type { SessionId } from '@deepseek-ai/dsh-session/types';
import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm';
import { startAssistantHost } from '../src/host/host.ts';
import { listenAssistantApp } from '../src/server/app.ts';
import { FixtureModel } from './support/runtime.ts';
import { createNativeFixture } from './support/native.ts';
import { openAppTestPage } from './support/app-page.ts';

const ANSWER = '# 回答\n\n这是 **重点**，用**“中文例子”**说明。\n\n- 第一项\n  - 子项\n- 第二项\n\n```ts\nconst value = "<b>literal</b>";\n```\n\n[查看来源](https://source.example.test/article?a=1&b=2#section-9.3.1)\n\n| 名称 | 数量 |\n| --- | ---: |\n| 苹果 | 2 |';
/** Controlled official adapter; this never claims real-model output quality. */
class MarkdownModel extends FixtureModel {
  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.calls.push(options);
    yield { type: 'block-start', index: 0, blockType: 'text' };
    yield { type: 'text-delta', index: 0, text: ANSWER.slice(0, 70) };
    yield { type: 'text-delta', index: 0, text: ANSWER.slice(70) };
    yield { type: 'block-end', index: 0, block: { type: 'text', text: ANSWER } };
    yield { type: 'finish', reason: { kind: 'stop' } };
  }
}

async function setup(t: TestContext) {
  const base = fileURLToPath(new URL('../.artifacts/app-markdown/', import.meta.url));
  await mkdir(base, { recursive: true }); const dataRoot = await mkdtemp(join(base, 'profile-'));
  const native = createNativeFixture(); const model = new MarkdownModel();
  let host: Context | undefined; let app: Awaited<ReturnType<typeof listenAssistantApp>> | undefined;
  const pages: Awaited<ReturnType<typeof openAppTestPage>>[] = [];
  t.after(async () => {
    try { for (const page of pages) await page.close(); } finally {
      try { await app?.dispose(); } finally {
        try { await host?.fiber.dispose(); } finally {
          await native.close(); assert.equal(dirname(resolve(dataRoot)), resolve(base));
          await rm(dataRoot, { recursive: true, force: true });
        }
      }
    }
  });
  host = await startAssistantHost({ dataRoot, browserContext: native.browser, model: { provider: 'fixture-only', model: 'fixture' },
    prepare(ctx) { ctx.inject(['llm'], child => { child.llm.registerAdapter(['fixture-only'], model); }); } });
  const officialHost = host;
  native.browser.configureSessions({
    async createSession() { return (await officialHost.sessionController.create({})).sessionId; },
    async verifySession(sessionId) { await officialHost.sessionController.page({ address: { kind: 'session', sessionId: sessionId as SessionId }, maxMessages: 1 }, AbortSignal.timeout(5000)); },
  });
  const token = randomBytes(32).toString('hex'); app = await listenAssistantApp(host, token, { browser: native.browser });
  const listening = app;
  const open = async (capability: string, options: Partial<Parameters<typeof openAppTestPage>[0]> = {}) => {
    const page = await openAppTestPage({ origin: listening.origin, token: capability, ...options }); pages.push(page);
    await page.wait(() => !!page.sessionId && !page.input.disabled && page.element('status').textContent === '', 'official Client ready'); return page;
  };
  return { host, native, model, token, open };
}

test('built Markdown UI over TCP: official replies, literal user text, link inherits chat and history reopens', { timeout: 40_000 }, async t => {
  const h = await setup(t); const scope = await h.native.open('markdown-page');
  let page = await h.open(scope.token);
  const id = page.sessionId;
  const userText = '**这是一条用户原文** <b>literal</b>';
  page.edit(userText); await page.wait(() => !page.button('send').disabled, 'literal question ready to send'); page.button('send').click();
  await page.wait(() => page.button('stop').hidden && !!page.element('messages').querySelector('.assistant tbody'), 'final formatted reply');
  const user = page.element('messages').querySelector('.user')!;
  assert.equal(user.textContent, userText); assert.equal(user.querySelector('.user-question')?.childElementCount, 0);
  assert.equal(user.querySelector('a,strong,script'), null, 'user text remains literal inside its presentation wrapper');
  const message = page.element('messages').querySelector('.assistant')!;
  assert.equal(message.querySelector('strong')?.textContent, '重点');
  assert.equal(message.querySelectorAll('strong')[1]?.textContent, '“中文例子”');
  assert.equal(message.querySelector('a')?.getAttribute('target'), '_blank');
  assert.equal(message.querySelector('li > ul > li')?.textContent, '子项');
  assert.equal(message.querySelector('pre code')?.textContent, 'const value = "<b>literal</b>";');
  assert.equal(message.querySelectorAll('b,img,script').length, 0);
  assert.equal(h.native.requests.filter(request => request.method === 'context/open-link').length, 0, 'rendering never opens a link');

  // Shared A can be removed, but an explicit answer-link still opens shared B
  // in the same chat, exactly like the confirmed user-link product rule.
  page.button('shared-summary').click(); page.toggleCurrentSharing();
  await page.wait(() => !page.sharingPending && !page.button('add-pages').disabled && page.element('shared-count').textContent === '未共享标签页', 'A unshared');
  const reads = h.native.requests.filter(request => request.method === 'context/read').length;
  const oldPage = page.currentPage;
  (message.querySelector('a') as HTMLAnchorElement).click();
  await page.wait(async () => {
    const state = await h.native.browser.state(scope.id);
    return state.activeTabId !== scope.tabId && state.sharedTabs.length === 1 && state.sharedTabs[0]!.tabId === state.activeTabId;
  }, 'clicked B inherited chat and sharing');
  await page.wait(() => page.currentPage !== oldPage && !page.sharingPending && !page.button('add-pages').disabled, 'UI selected B');
  assert.equal(page.currentSharing().parentElement!.title, 'https://source.example.test/article?a=1&b=2#section-9.3.1');
  page.closePicker();
  assert.equal(page.sessionId, id);
  assert.equal(h.native.requests.filter(request => request.method === 'context/open-link').length, 1);
  assert.equal(h.native.requests.filter(request => request.method === 'context/read').length, reads, 'link click grants no automatic body fetch');
  assert.equal(h.model.calls.length, 1);

  const stable = message.querySelector('strong');
  page.edit('第二个问题'); await page.wait(() => !page.button('send').disabled, 'second question ready to send'); page.button('send').click();
  await page.wait(() => page.button('stop').hidden && page.element('messages').querySelectorAll('.assistant tbody').length === 2, 'second formatted reply');
  assert.equal(page.element('messages').querySelector('.assistant strong'), stable, 'new messages retain previous answer DOM');
  const stored = page.storage(); await page.close(); page = await h.open(scope.token, { storage: stored });
  await page.wait(() => page.element('messages').querySelectorAll('.assistant pre').length === 2, 'formatted history reopened');
  assert.equal(page.sessionId, id); assert.equal(h.model.calls.length, 2);
  assert.equal(page.element('messages').querySelector('.assistant a')?.getAttribute('href'), 'https://source.example.test/article?a=1&b=2#section-9.3.1');
});

test('a link click captured before switching tabs cannot navigate the new chat', { timeout: 30_000 }, async t => {
  const h = await setup(t); const scope = await h.native.open('markdown-race');
  const entered = Promise.withResolvers<void>(); const release = Promise.withResolvers<void>();
  const answered = Promise.withResolvers<number>();
  t.after(() => release.resolve());
  const page = await h.open(scope.token, { async beforeRequest(request) {
    if (new URL(request.url).pathname === '/bridge/browser/link') {
      entered.resolve(); await release.promise;
      const headers = new Headers(request.headers); headers.set('origin', new URL(request.url).origin);
      const response = await fetch(request, { headers }); answered.resolve(response.status); return response;
    }
  } });
  const a = page.sessionId;
  page.edit('给我链接'); await page.wait(() => !page.button('send').disabled, 'link question ready to send'); page.button('send').click();
  await page.wait(() => page.button('stop').hidden && !!page.element('messages').querySelector('.assistant a'), 'link ready');
  (page.element('messages').querySelector('.assistant a') as HTMLAnchorElement).click(); await entered.promise;
  h.native.addTab({ tabId: 'new-independent', activate: true, creation: { kind: 'independent', userInitiated: true } });
  await page.wait(() => !!page.sessionId && page.sessionId !== a && !page.input.disabled, 'independent chat selected');
  release.resolve();
  // Drain the old click through the real HTTP bridge. It cannot update the new
  // chat or reach the native opening method with a newly borrowed selection.
  assert.equal(await answered.promise, 409);
  await page.wait(() => page.element('status').textContent === '', 'new chat remains usable');
  assert.equal(h.native.requests.filter(request => request.method === 'context/open-link').length, 0);
  assert.equal(page.rows('assistant').length, 0);
});

test('unpaired app renders Markdown but explains navigation is unavailable', { timeout: 30_000 }, async t => {
  const h = await setup(t); const page = await h.open(h.token);
  page.edit('给我链接'); await page.wait(() => !page.button('send').disabled, 'unpaired question ready to send'); page.button('send').click();
  await page.wait(() => page.button('stop').hidden && !!page.element('messages').querySelector('.assistant a'), 'plain chat reply');
  (page.element('messages').querySelector('.assistant a') as HTMLAnchorElement).click();
  assert.ok(page.element('status').textContent?.includes('复制链接地址'));
  assert.equal(h.native.requests.filter(request => request.method === 'context/open-link').length, 0);
});
