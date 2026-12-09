import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startAssistantHost } from '../src/host/host.ts';
import { listenAssistantApp } from '../src/server/app.ts';
import { FixtureModel } from './support/runtime.ts';
import { openAppTestPage } from './support/app-page.ts';
import { imageFacilities } from './support/image-facilities.ts';
import type { SessionId } from '@deepseek-ai/dsh-session/types';
import { IDBFactory } from 'fake-indexeddb';
import { crc32, deflateSync } from 'node:zlib';

type Page = Awaited<ReturnType<typeof openAppTestPage>>;
const secret = 'fixture-secret-never-show';
const rawFailure = `Bearer ${secret}; http://private-model.invalid/v1; C:\\private\\model.json`;
const realUsers = (events: { type: string; data: any }[]) => events.filter(e => e.type === 'user/message' && e.data.source.kind === 'user');
async function setup(t: TestContext) {
  const base = fileURLToPath(new URL('../.artifacts/submission-recovery/', import.meta.url));
  await mkdir(base, { recursive: true });
  const root = await mkdtemp(join(base, 'home-')), model = new FixtureModel(), pages: Page[] = [];
  const host = await startAssistantHost({ dataRoot: root, contextualTitles: false,
    model: { provider: 'fixture-only', model: 'fixture' },
    prepare(ctx) { ctx.inject(['llm'], child => child.llm.registerAdapter(['fixture-only'], model)); } });
  const token = randomBytes(32).toString('hex'), app = await listenAssistantApp(host, token);
  t.after(async () => {
    for (const page of pages) await page.close();
    await app.dispose(); await host.fiber.dispose();
    assert.equal(dirname(resolve(root)), resolve(base)); await rm(root, { recursive: true, force: true });
  });
  const facilities = imageFacilities();
  const objects = new Set<string>();
  return { host, model, app, async open(beforeRequest?: Parameters<typeof openAppTestPage>[0]['beforeRequest']) {
    const page = await openAppTestPage({ origin: app.origin, token, beforeRequest, initializeWindow(window) {
      facilities.initializeWindow(window); Object.assign(window, { indexedDB: new IDBFactory() });
      Object.assign(window.URL, {
        createObjectURL() { const url = `blob:${app.origin}/${randomBytes(8).toString('hex')}`; objects.add(url); return url; },
        revokeObjectURL(url: string) { objects.delete(url); },
      });
    } });
    pages.push(page); await page.wait(() => !!page.sessionId && !page.button('new').disabled, 'ready'); return page;
  }, objects };
}
const renderFrame = (page: Page) => new Promise<void>(resolve => page.dom.window.requestAnimationFrame(() =>
  page.dom.window.requestAnimationFrame(() => resolve())));

async function loseReceipt(t: TestContext, beforeOpen?: (host: Awaited<ReturnType<typeof setup>>['host']) => void,
  extra?: Parameters<typeof openAppTestPage>[0]['beforeRequest']) {
  const h = await setup(t), release = Promise.withResolvers<void>(), threw = Promise.withResolvers<void>();
  beforeOpen?.(h.host);
  let first = true;
  const page = await h.open(async request => {
    if (!first || new URL(request.url).pathname !== '/bridge/api/session/prompt') return extra?.(request);
    first = false;
    const headers = new Headers(request.headers); headers.set('origin', h.app.origin);
    const response = await fetch(request, { headers }); assert.equal(response.status, 200); await response.arrayBuffer();
    await release.promise; threw.resolve(); throw new TypeError(rawFailure);
  });
  return { ...h, page, release: () => release.resolve(), async settleLostReceipt() { release.resolve(); await threw.promise; await renderFrame(page); } };
}

test('formal acceptance clears the captured question even when its successful HTTP receipt is lost', { timeout: 30000 }, async t => {
  const h = await loseReceipt(t);
  try {
    h.page.edit('fixture first question'); await h.page.wait(() => !h.page.button('send').disabled, 'first question ready'); h.page.button('send').click();
    await h.page.wait(() => h.page.rows('assistant').includes('fixture-answer-1') && h.page.button('stop').hidden, 'official answer', true);
    await h.settleLostReceipt();
    assert.equal(h.page.input.value, '');
    assert.equal(h.page.element('status').classList.contains('error'), false);
    assert.equal(h.page.button('send').disabled, true);
    h.page.button('send').click();
    assert.equal(realUsers((await h.host.sessionQuery.readSession(h.page.sessionId as SessionId)).events).length, 1);
    assert.equal(h.model.calls.length, 1);
  } finally { h.release(); }
});

test('acceptance releases the editor before a held receipt, without clearing a newer draft or masking its next send', { timeout: 30000 }, async t => {
  const h = await loseReceipt(t);
  try {
    h.page.edit('fixture first question'); await h.page.wait(() => !h.page.button('send').disabled, 'first question ready'); h.page.button('send').click();
    await h.page.wait(() => h.page.rows('assistant').includes('fixture-answer-1') && h.page.button('stop').hidden, 'official answer before receipt', true);
    assert.equal(h.page.input.value, '');
    h.page.edit('fixture new question');
    await h.page.wait(() => !h.page.button('send').disabled, 'accepted request releases next editor before receipt');
    await h.settleLostReceipt();
    assert.equal(h.page.input.value, 'fixture new question');
    assert.equal(h.page.element('status').classList.contains('error'), false);
    h.page.button('send').click();
    await h.page.wait(() => h.page.rows('assistant').includes('fixture-answer-2') && h.page.button('stop').hidden, 'next ordinary answer');
    assert.deepEqual(realUsers((await h.host.sessionQuery.readSession(h.page.sessionId as SessionId)).events)
      .map(e => e.data.content.filter((b: any) => b.type === 'text').map((b: any) => b.text).join('')), ['fixture first question', 'fixture new question']);
  } finally { h.release(); }
});

test('an unconfirmed send keeps the question and gives private recovery guidance without replay', { timeout: 30000 }, async t => {
  const h = await setup(t); let attempts = 0;
  const page = await h.open(async request => {
    if (new URL(request.url).pathname === '/bridge/api/session/prompt') { attempts++; throw new TypeError(rawFailure); }
  });
  page.edit('fixture unconfirmed question'); await page.wait(() => !page.button('send').disabled, 'question ready'); page.button('send').click();
  await page.wait(() => page.element('status').classList.contains('error') && !page.button('send').disabled, 'unconfirmed notice', true);
  assert.equal(page.input.value, 'fixture unconfirmed question');
  assert.doesNotMatch(page.element('status').textContent!, /fixture-secret|private-model|private\\model|Bearer/);
  assert.match(page.element('status').textContent!, /确认|检查|连接|重试/);
  assert.equal(attempts, 1); assert.equal(h.model.calls.length, 0);
  assert.equal(realUsers((await h.host.sessionQuery.readSession(page.sessionId as SessionId)).events).length, 0);
});

test('a late accepted-send failure cannot expose a newer Stop failure through its fallback notice', { timeout: 30000 }, async t => {
  const h = await loseReceipt(t, undefined, async request => {
    if (new URL(request.url).pathname === '/bridge/api/session/cancel') throw new TypeError(rawFailure);
  });
  try {
    h.page.edit('fixture first question'); await h.page.wait(() => !h.page.button('send').disabled, 'first ready'); h.page.button('send').click();
    await h.page.wait(() => h.page.rows('assistant').includes('fixture-answer-1') && h.page.button('stop').hidden, 'accepted first answer');
    h.page.edit('hold-for-stop'); await h.page.wait(() => !h.page.button('send').disabled, 'next ready'); h.page.button('send').click();
    await h.page.wait(() => h.model.calls.length === 2 && !h.page.button('stop').hidden && !h.page.button('stop').disabled, 'second model request is running');
    h.page.button('stop').click();
    await h.page.wait(() => h.page.element('status').classList.contains('error'), 'Stop rejection', true);
    await h.settleLostReceipt();
    assert.doesNotMatch(h.page.element('status').textContent!, /fixture-secret|private-model|private\\model|Bearer/);
    assert.match(h.page.element('status').textContent!, /停止|任务状态/);
    assert.equal(h.model.calls.length, 2);
  } finally { h.release(); }
});

function png() {
  const chunk = (type: string, bytes: Uint8Array) => {
    const data = Buffer.concat([Buffer.from(type), bytes]), size = Buffer.alloc(4), crc = Buffer.alloc(4);
    size.writeUInt32BE(bytes.length); crc.writeUInt32BE(crc32(data)); return Buffer.concat([size, data, crc]);
  };
  const header = Buffer.alloc(13); header.writeUInt32BE(2); header.writeUInt32BE(2, 4); header[8] = 8; header[9] = 6;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), chunk('IHDR', header), chunk('IDAT', deflateSync(Buffer.alloc(18))), chunk('IEND', Buffer.alloc(0))]);
}

test('accepted image submission keeps its preview until official retirement, while the lost receipt remains pending', { timeout: 30000 }, async t => {
  let entered = false; const resume = Promise.withResolvers<void>();
  const h = await loseReceipt(t, host => host.on('agent/created', ({ agent }) => {
    agent.ctx.on('agent/pre-step', async (_step, next) => { entered = true; await resume.promise; return next(); }); return undefined;
  }));
  try {
    const paste = new h.page.dom.window.Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(paste, 'clipboardData', { value: { items: [{ kind: 'file', type: 'image/png',
      getAsFile: () => new File([new Uint8Array(png())], 'fixture.png', { type: 'image/png' }) }] } });
    h.page.input.dispatchEvent(paste);
    await h.page.wait(() => h.page.element('image-items').querySelectorAll('.draft-image').length === 1 && !h.page.button('send').disabled, 'image ready');
    const draftUrls = new Set(h.objects);
    h.page.button('send').click(); await h.page.wait(() => entered, 'official pre-step held');
    await h.page.wait(() => h.page.element('image-items').querySelectorAll('.draft-image').length === 0, 'accepted image draft cleared');
    await renderFrame(h.page);
    // The custom transcript waits for a formal user row; the SDK still owns
    // this submitted preview before that row, independently of DOM rendering.
    const previews = [...h.objects].filter(url => !draftUrls.has(url));
    assert.equal(previews.length, 1, 'the accepted submission still owns its exact preview URL');
    const url = previews[0]!;
    resume.resolve();
    await h.page.wait(() => h.page.rows('assistant').includes('fixture-answer-1') && h.page.button('stop').hidden, 'image turn completed');
    await renderFrame(h.page); assert.equal(h.objects.has(url), false, 'official retirement releases the preview');
    await h.settleLostReceipt();
    assert.equal(h.page.element('status').classList.contains('error'), false);
    assert.equal(h.model.calls.length, 1);
  } finally { resume.resolve(); h.release(); }
});
