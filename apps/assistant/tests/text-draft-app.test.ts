import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { IDBFactory } from 'fake-indexeddb';
import { crc32, deflateSync } from 'node:zlib';
import { createUserMessage } from '@deepseek-ai/dsh-llm';
import { startAssistantHost } from '../src/host/host.ts';
import { textDrafts } from '../src/host/text-drafts.ts';
import { listenAssistantApp } from '../src/server/app.ts';
import { FixtureModel } from './support/runtime.ts';
import { openAppTestPage } from './support/app-page.ts';
import { imageFacilities } from './support/image-facilities.ts';
import type { TextDraftSnapshot } from '../src/text-drafts.ts';

function pasteText(page: Page, text: string) {
  const event = new page.dom.window.Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clipboardData', { value: { items: [], getData: (type: string) => type === 'text/plain' ? text : '' } });
  page.input.dispatchEvent(event); assert.equal(event.defaultPrevented, true);
}

type Page = Awaited<ReturnType<typeof openAppTestPage>>;
function pastedImage(page: Page) {
  const chunk = (type: string, data: Uint8Array) => {
    const payload = Buffer.concat([Buffer.from(type), data]), head = Buffer.alloc(4), tail = Buffer.alloc(4);
    head.writeUInt32BE(data.length); tail.writeUInt32BE(crc32(payload)); return Buffer.concat([head, payload, tail]);
  };
  const header = Buffer.alloc(13); header.writeUInt32BE(2); header.writeUInt32BE(2, 4); header[8] = 8; header[9] = 6;
  const bytes = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(Buffer.alloc(18))), chunk('IEND', Buffer.alloc(0))]);
  const event = new page.dom.window.Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clipboardData', { value: { items: [{ kind: 'file', type: 'image/png', getAsFile: () => new File([bytes], 'new.png', { type: 'image/png' }) }] } });
  page.input.dispatchEvent(event); assert.equal(event.defaultPrevented, true);
}
function delayDocumentTransaction(database: IDBFactory, mode: IDBTransactionMode, release: Promise<void>, started: () => void) {
  let held = false;
  return new Proxy(database, { get(target, property) {
    if (property !== 'open') { const value = Reflect.get(target, property, target); return typeof value === 'function' ? value.bind(target) : value; }
    return (name: string, version?: number) => {
      const request = database.open(name, version);
      if (name === 'aegis-assistant-documents') request.addEventListener('success', () => {
        const db = request.result, original = db.transaction.bind(db);
        db.transaction = ((...args: Parameters<typeof db.transaction>) => {
          const transaction = original(...args);
          if (args[1] !== mode || held) return transaction;
          held = true; started();
          return new Proxy(transaction, { get(target, key) { const value = Reflect.get(target, key, target); return typeof value === 'function' ? value.bind(target) : value; },
            set(target, key, value) { if (key === 'oncomplete' && typeof value === 'function') target.oncomplete = event => { void release.then(() => value.call(target, event)); }; else Reflect.set(target, key, value, target); return true; } });
        }) as typeof db.transaction;
      });
      return request;
    };
  } });
}
async function setup(t: TestContext) {
  const base = fileURLToPath(new URL('../.artifacts/restart-recovery-20261115/client-app/', import.meta.url));
  await mkdir(base, { recursive: true }); const root = await mkdtemp(join(base, 'profile-'));
  const model = new FixtureModel(), token = randomBytes(32).toString('hex'), pages: Page[] = [], unblock: (() => void)[] = [];
  const start = async () => {
    const host = await startAssistantHost({ dataRoot: root, contextualTitles: false, model: { provider: 'fixture-only', model: 'fixture' },
      prepare(ctx) { ctx.inject(['llm'], child => child.llm.registerAdapter(['fixture-only'], model)); } });
    return { host, app: await listenAssistantApp(host, token) };
  };
  let running = await start();
  t.after(async () => {
    for (const release of unblock) release();
    try { for (const page of pages) await page.close(); }
    finally {
      try { await running.app.dispose(); } finally { await running.host.fiber.dispose(); }
      assert.equal(dirname(resolve(root)), resolve(base)); await rm(root, { recursive: true, force: true });
    }
  });
  return {
    model, get host() { return running.host; },
    releaseOnClose(release: () => void) { unblock.push(release); },
    async restart() { for (const page of pages) await page.close(); await running.app.dispose(); await running.host.fiber.dispose(); running = await start(); },
    async history() {
      const { sessionId } = await running.host.sessionController.create({});
      const resolved = await running.host.sessionController.resolveAgent(sessionId); assert.ok('agent' in resolved);
      resolved.agent.followup(createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: '受控历史' }] })); await resolved.agent.whenIdle(); return sessionId;
    },
    async seed(id: string, text: string, markers: Partial<Pick<TextDraftSnapshot, 'imageIds' | 'documentIds' | 'hasSelections'>> = {}) {
      const store = textDrafts(running.host), before = await store.read(id);
      return store.write({ sessionId: id, version: before.version, revision: randomUUID(), text, imageIds: [], documentIds: [], hasSelections: false, ...markers });
    },
    async open(id?: string, options: Partial<Parameters<typeof openAppTestPage>[0]> = {}, database = new IDBFactory()) {
      const facilities = imageFacilities();
      const page = await openAppTestPage({ origin: running.app.origin, token, ...id ? { storage: { 'aegis.selected': id } } : {}, ...options,
        initializeWindow(window) { facilities.initializeWindow(window); Object.assign(window, { indexedDB: database }); options.initializeWindow?.(window); } });
      pages.push(page); await page.wait(() => !!page.sessionId && !page.button('new').disabled, 'real Client ready', true); return page;
    },
  };
}

test('the actual app restores only text after a Host restart and keeps drafts outside the formal session', { timeout: 40_000 }, async t => {
  const h = await setup(t), page = await h.open();
  page.edit('未发送的重启恢复文字');
  await page.wait(async () => (await textDrafts(h.host).read(page.sessionId)).text === page.input.value, 'Host acknowledged text');
  const id = page.sessionId; await h.restart(); const reopened = await h.open(id);
  await reopened.wait(() => reopened.input.value === '未发送的重启恢复文字' && !reopened.button('send').disabled, 'cold Host text restored');
  assert.equal(h.model.calls.length, 0);
  const session = await h.host.sessionQuery.readSession(id as Parameters<typeof h.host.sessionQuery.readSession>[0]);
  assert.doesNotMatch(JSON.stringify(session), /未发送的重启恢复文字/);
});

test('the built app preserves complete compact text across session switches, cold recovery and late acceptance', { timeout: 45_000 }, async t => {
  const h = await setup(t), a = await h.history(), b = await h.history(); await h.seed(b, 'B独立草稿');
  const page = await h.open(a), text = '完整粘贴记录🙂\n'.repeat(3600), tail = '\n只总结三点。', expected = text + tail;
  pasteText(page, text); page.edit(tail);
  await page.wait(async () => (await textDrafts(h.host).read(a)).text === expected, 'complete long draft persisted');
  assert.equal(page.input.value, tail); assert.ok(page.element('composer').querySelector('.text-block'));
  assert.ok(page.element('composer').textContent!.length < 1000);
  page.openHistory(b); await page.wait(() => page.sessionId === b && page.input.value === 'B独立草稿', 'B has no hidden A prefix');
  page.openHistory(a); await page.wait(() => page.sessionId === a && page.input.value === '' && !!page.element('composer').querySelector('.text-block'), 'A restored compactly');
  await h.restart();
  const started = Promise.withResolvers<void>(), release = Promise.withResolvers<void>(); h.releaseOnClose(() => release.resolve());
  const reopened = await h.open(a, { async beforeRequest(request) {
    if (request.url.endsWith('/bridge/api/session/prompt')) { started.resolve(); await release.promise; }
  } });
  await reopened.wait(() => !reopened.button('send').disabled && !!reopened.element('composer').querySelector('.text-block'), 'cold complete draft ready');
  assert.equal(reopened.input.value, ''); assert.equal((await textDrafts(h.host).read(a)).text, expected);
  reopened.button('send').click(); await started.promise;
  assert.equal(reopened.element('composer').querySelector('.text-block'), null);
  assert.equal(reopened.input.value, '');
  reopened.edit('接纳期间的新问题');
  await reopened.wait(async () => (await textDrafts(h.host).read(a)).text === '接纳期间的新问题', 'new revision saved before old acceptance');
  release.resolve();
  await reopened.wait(() => h.model.calls.some(call => call.messages.some(message => message.source?.kind === 'user'
    && message.content.some(block => block.type === 'text' && block.text === expected.trim()))), 'official model receives the entire original text');
  const resolved = await h.host.sessionController.resolveAgent(a); assert.ok('agent' in resolved); await resolved.agent.whenIdle();
  assert.equal((await textDrafts(h.host).read(a)).text, '接纳期间的新问题');
  assert.equal(reopened.input.value, '接纳期间的新问题');
});

test('switching to an equal-text conversation retires the old compact-text editor before its save can affect the new owner', { timeout: 35_000 }, async t => {
  const h = await setup(t), a = await h.history(), b = await h.history(), text = '同文不同会话\n'.repeat(900);
  await h.seed(a, text); await h.seed(b, text); const page = await h.open(a);
  await page.wait(() => !!page.element('composer').querySelector('.text-block-open'), 'A compact text ready');
  page.element('composer').querySelector<HTMLButtonElement>('.text-block-open')!.click();
  const dialog = page.dom.window.document.querySelector<HTMLDialogElement>('.text-block-dialog')!;
  [...dialog.querySelectorAll('button')].find(button => button.textContent === '编辑文本')!.click();
  const editor = dialog.querySelector('textarea')!; editor.value = '原A弹窗的未保存修改'; editor.dispatchEvent(new page.dom.window.Event('input'));
  const staleSave = [...dialog.querySelectorAll('button')].find(button => button.textContent === '保存')!;
  page.openHistory(b); await page.wait(() => page.sessionId === b && !dialog.open, 'B selection closes A preview even with identical text');
  staleSave.click(); assert.equal((await textDrafts(h.host).read(b)).text, text);
  assert.equal(page.dom.window.document.querySelector('.text-block-dialog'), null);
  t.diagnostic(JSON.stringify({ stage: 'B-selected-before-draft-hydration', draftState: page.element('composer').dataset.textDraftState,
    compactBlocks: page.element('composer').querySelectorAll('.text-block').length, textareaCharacters: page.input.value.length }));
  await page.wait(() => page.element('composer').dataset.textDraftState === 'saved' && !!page.element('composer').querySelector('.text-block'), 'B full draft restored before appending to it');
  page.input.value = 'B后问'; page.input.dispatchEvent(new page.dom.window.Event('input'));
  await page.wait(async () => (await textDrafts(h.host).read(b)).text === text + 'B后问', 'only the current owner can change B');
});

for (const text of ['新输入胜过迟到恢复', '']) test(`late persistent read preserves ${text ? 'new typing' : 'an explicit clear'}`, { timeout: 30_000 }, async t => {
  const h = await setup(t), id = await h.history(); await h.seed(id, '旧保存文字');
  const started = Promise.withResolvers<void>(), release = Promise.withResolvers<void>(); h.releaseOnClose(() => release.resolve());
  const page = await h.open(id, { async beforeRequest(request) {
    if (!request.url.endsWith('/bridge/editor/draft/read')) return;
    started.resolve(); await release.promise;
  } });
  await started.promise; page.edit('中间输入'); page.edit(text); release.resolve();
  await page.wait(async () => (await textDrafts(h.host).read(id)).text === text, 'new editor choice persisted');
  assert.equal(page.input.value, text);
});

test('switching sessions while A read is delayed never puts A text into B and still saves new A typing', { timeout: 35_000 }, async t => {
  const h = await setup(t), a = await h.history(), b = await h.history(); await h.seed(a, '旧A'); await h.seed(b, 'B独立文字');
  const release = Promise.withResolvers<void>(); h.releaseOnClose(() => release.resolve());
  const page = await h.open(a, { async beforeRequest(request) {
    if (request.url.endsWith('/bridge/editor/draft/read') && (await request.clone().json()).sessionId === a) await release.promise;
  } });
  page.edit('A新输入'); page.openHistory(b);
  await page.wait(() => page.sessionId === b && page.input.value === 'B独立文字', 'B restored independently');
  release.resolve(); await page.wait(async () => (await textDrafts(h.host).read(a)).text === 'A新输入', 'background A saved');
  assert.equal(page.input.value, 'B独立文字');
});

test('a late official acceptance clears A without deleting newer B in the same editor', { timeout: 35_000 }, async t => {
  const h = await setup(t), started = Promise.withResolvers<void>(), release = Promise.withResolvers<void>(); h.releaseOnClose(() => release.resolve());
  const page = await h.open(undefined, { async beforeRequest(request) {
    if (request.url.endsWith('/bridge/api/session/prompt')) { started.resolve(); await release.promise; }
  } });
  page.edit('已提交A'); await page.wait(() => !page.button('send').disabled, 'A send enabled'); page.button('send').click();
  await started.promise; page.edit('后来输入B');
  await page.wait(async () => (await textDrafts(h.host).read(page.sessionId)).text === '后来输入B', 'B saved before A receipt');
  release.resolve(); await page.wait(() => page.rows('assistant').includes('fixture-answer-1') && page.button('stop').hidden, 'A formally accepted');
  assert.equal(page.input.value, '后来输入B'); assert.equal((await textDrafts(h.host).read(page.sessionId)).text, '后来输入B');
});

for (const nextText of ['', '下一条']) test('late receipt preserves a new image with ' + (nextText ? 'new text' : 'no text') + ' across restart', { timeout: 35_000 }, async t => {
  const h = await setup(t), started = Promise.withResolvers<void>(), release = Promise.withResolvers<void>(); h.releaseOnClose(() => release.resolve());
  const database = new IDBFactory();
  let uploads = 0;
  const page = await h.open(undefined, { async beforeRequest(request) {
    if (request.url.includes('/bridge/api/session/upload')) ++uploads;
    if (request.url.endsWith('/bridge/api/session/prompt')) { started.resolve(); await release.promise; }
  } }, database);
  page.edit('A原文字'); await page.wait(() => !page.button('send').disabled, 'A send enabled'); page.button('send').click(); await started.promise;
  assert.equal(page.input.value, '');
  if (nextText) page.edit(nextText);
  pastedImage(page);
  await page.wait(async () => page.element('image-items').children.length === 1 && (await textDrafts(h.host).read(page.sessionId)).imageIds.length === 1, 'new unsent image has its own snapshot');
  release.resolve(); await page.wait(() => page.rows('assistant').includes('fixture-answer-1') && page.button('stop').hidden, 'older A accepted');
  assert.equal(page.input.value, nextText);
  assert.equal(page.element('image-items').children.length, 1);
  const id = page.sessionId, saved = await textDrafts(h.host).read(id);
  assert.equal(saved.text, nextText);
  assert.equal(saved.imageIds.length, 1);
  assert.equal(uploads, 0);
  assert.equal(h.model.calls.length, 1);
  assert.ok(h.model.calls[0]!.messages.some(m => m.source?.kind === 'user'
    && m.content.some(b => b.type === 'text' && b.text === 'A原文字')));
  await h.restart();
  const reopened = await h.open(id, {}, database);
  await reopened.wait(() => reopened.element('image-items').children.length === 1, 'unsent image restored');
  assert.equal(reopened.sessionId, id);
  assert.equal(reopened.input.value, nextText);
  assert.deepEqual((await textDrafts(h.host).read(id)).imageIds, saved.imageIds);
});

test('draft write failure still allows ordinary chatting and uses a distinct post-send cleanup notice', { timeout: 35_000 }, async t => {
  const h = await setup(t), page = await h.open(undefined, { async beforeRequest(request) {
    if (/\/bridge\/editor\/draft\/(write|accept)$/.test(new URL(request.url).pathname)) return Response.json({ code: 'DRAFT_STORAGE', error: 'Bearer secret C:/private/draft' }, { status: 500 });
  } });
  page.edit('保存失败仍可正常发送');
  await page.wait(() => page.element('status').textContent!.includes('可以继续聊天') && !page.button('send').disabled, 'fixed save failure', true);
  page.button('send').click(); await page.wait(() => page.rows('assistant').includes('fixture-answer-1') && page.input.value === '', 'official chat succeeded', true);
  await page.wait(() => page.element('status').textContent!.includes('消息已发送'), 'fixed acceptance-cleanup failure', true);
  assert.doesNotMatch(page.element('status').textContent!, /secret|private|当前输入仍保留/);
});

test('missing images, documents and quotes are explicit and cannot send until the user chooses text only', { timeout: 35_000 }, async t => {
  const h = await setup(t), id = (await h.host.sessionController.create({})).sessionId;
  await h.seed(id, '这是啥', { imageIds: [randomUUID()], documentIds: [randomUUID()], hasSelections: true }); const page = await h.open(id);
  await page.wait(() => !page.element('draft-recovery-notice').hidden, 'missing material notice');
  assert.equal(page.input.value, '这是啥'); assert.equal(page.button('send').disabled, true);
  page.input.dispatchEvent(new page.dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); assert.equal(h.model.calls.length, 0);
  assert.equal(page.element('image-items').children.length, 0); assert.equal(page.element('quote-items').children.length, 0);
  page.button('draft-keep-text').click(); await page.wait(() => page.element('draft-recovery-notice').hidden && !page.button('send').disabled, 'intentional text-only choice');
  page.button('send').click(); await page.wait(() => page.rows('assistant').includes('fixture-answer-1') && page.button('stop').hidden, 'text-only send accepted');
  assert.equal(h.model.calls.length, 1);
});

test('surviving local document bytes finish loading before recovery claims they are missing', { timeout: 35_000 }, async t => {
  const h = await setup(t), id = (await h.host.sessionController.create({})).sessionId, database = new IDBFactory(), fileId = randomUUID();
  await h.seed(id, '仍在本机的附件', { documentIds: [fileId] });
  await new Promise<void>((resolve, reject) => {
    const request = database.open('aegis-assistant-documents', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('documents', { keyPath: 'sessionId' });
    request.onerror = () => reject(request.error); request.onsuccess = () => {
      const db = request.result, transaction = db.transaction('documents', 'readwrite');
      transaction.objectStore('documents').put({ sessionId: `documents:${id}`, files: [{ id: fileId, name: 'kept.txt', blob: new Blob(['kept']) }] });
      transaction.oncomplete = () => { db.close(); resolve(); }; transaction.onerror = () => reject(transaction.error);
    };
  });
  const release = Promise.withResolvers<void>(), readStarted = Promise.withResolvers<void>(); h.releaseOnClose(() => release.resolve());
  const delayedDatabase = delayDocumentTransaction(database, 'readonly', release.promise, () => readStarted.resolve());
  const page = await h.open(id, {}, delayedDatabase); await readStarted.promise;
  await page.wait(() => page.input.value === '仍在本机的附件', 'Host text arrived while local attachment load is held');
  assert.equal(page.element('draft-recovery-notice').hidden, true); assert.equal(page.button('send').disabled, true);
  release.resolve();
  await page.wait(() => page.element('document-preview').textContent!.includes('kept.txt') && !page.button('send').disabled, 'real IndexedDB document loaded');
  assert.equal(page.element('draft-recovery-notice').hidden, true);
});

test('a new equal-count attachment cannot impersonate an old missing ID after slow hydration', { timeout: 35_000 }, async t => {
  const h = await setup(t), id = (await h.host.sessionController.create({})).sessionId, oldId = randomUUID();
  await h.seed(id, '原来的问题', { documentIds: [oldId] });
  const release = Promise.withResolvers<void>(), hydration = Promise.withResolvers<void>(); h.releaseOnClose(() => release.resolve());
  const page = await h.open(id, { async beforeRequest(request) {
    if (request.url.endsWith('/bridge/editor/draft/read')) { hydration.resolve(); await release.promise; }
  } });
  await hydration.promise; page.edit('新的问题');
  assert.equal(page.button('upload-documents').disabled, true, 'pending hydration cannot accept attachment picker input');
  const transfer = {types: ['Files'], files: [new File(['blocked'], 'blocked.txt')], items: [{kind: 'file'}], dropEffect: 'copy'};
  const drag = new page.dom.window.Event('dragover', {bubbles: true, cancelable: true}); Object.defineProperty(drag, 'dataTransfer', {value: transfer});
  page.dom.window.dispatchEvent(drag); assert.equal(drag.defaultPrevented, true); assert.equal(transfer.dropEffect, 'none');
  const drop = new page.dom.window.Event('drop', {bubbles: true, cancelable: true}); Object.defineProperty(drop, 'dataTransfer', {value: transfer});
  page.dom.window.dispatchEvent(drop); assert.equal(drop.defaultPrevented, true);
  assert.equal(page.element('document-preview').hidden, true, 'blocked hydration drop never adds local bytes');
  assert.deepEqual((await textDrafts(h.host).read(id)).documentIds, [oldId], 'blocked input cannot rewrite the expected attachment identity');
  assert.equal(page.element('draft-recovery-notice').hidden, true, 'pending hydration cannot guess a loss');
  release.resolve(); await page.wait(() => !page.button('upload-documents').disabled && !page.element('draft-recovery-notice').hidden,
    'hydration finishes and the old missing attachment is known', true);
  page.button('add-pages').click(); page.button('upload-documents').click();
  const input = page.element<HTMLInputElement>('document-input');
  Object.defineProperty(input, 'files', { configurable: true, value: [new File(['new'], 'new.txt')] });
  input.dispatchEvent(new page.dom.window.Event('change', { bubbles: true }));
  await page.wait(() => page.element('document-preview').textContent!.includes('new.txt') && !page.element('draft-recovery-notice').hidden,
    'a new equal-count local attachment cannot satisfy the old missing ID', true);
  assert.equal(page.button('draft-keep-text').textContent, '使用当前附件'); assert.equal(page.button('send').disabled, true);
  assert.equal(page.input.value, '新的问题');
  page.button('draft-keep-text').click(); await page.wait(() => !page.button('send').disabled, 'explicit use of new current attachment');
  await page.wait(async () => {
    const stored = await textDrafts(h.host).read(id); return stored.documentIds.length === 1 && !stored.documentIds.includes(oldId);
  }, 'only the explicitly adopted new ID is saved');
  assert.match(page.element('document-preview').textContent!, /new\.txt/);
});

test('archiving clears the local editor without trying to save a new draft into the archived session', { timeout: 35_000 }, async t => {
  const h = await setup(t), id = await h.history(); await h.seed(id, '归档时清理的文字');
  let archived = false, writesAfterArchive = 0;
  const page = await h.open(id, { async beforeRequest(request) {
    if (request.url.endsWith('/bridge/session/archive')) archived = true;
    if (archived && request.url.endsWith('/bridge/editor/draft/write')) ++writesAfterArchive;
  } });
  await page.wait(() => page.input.value === '归档时清理的文字' && page.element('composer').dataset.textDraftState === 'saved', 'saved draft before archive');
  page.showHistoryContext(); page.button('archive-conversation').click();
  const dialog = page.element<HTMLDialogElement>('archive-conversation-dialog');
  assert.equal(dialog.open, true); dialog.querySelector<HTMLButtonElement>('.dialog-primary')!.click();
  await page.wait(() => !dialog.open && page.input.disabled, 'archive completed');
  assert.equal(page.input.value, ''); assert.equal((await textDrafts(h.host).read(id)).text, ''); assert.equal(writesAfterArchive, 0);
});

test('a background A attachment commit persists its own missing-file marker before a cold restart', { timeout: 40_000 }, async t => {
  const h = await setup(t), a = await h.history(), b = await h.history(); await h.seed(a, 'A需要后台文件'); await h.seed(b, 'B独立文字');
  const release = Promise.withResolvers<void>(), started = Promise.withResolvers<void>(); h.releaseOnClose(() => release.resolve());
  const database = delayDocumentTransaction(new IDBFactory(), 'readwrite', release.promise, () => started.resolve());
  const page = await h.open(a, {}, database); await page.wait(() => !page.button('upload-documents').disabled, 'A file editor ready');
  page.button('add-pages').click(); page.button('upload-documents').click();
  const input = page.element<HTMLInputElement>('document-input');
  Object.defineProperty(input, 'files', { configurable: true, value: [new File(['A file'], 'background.txt')] });
  input.dispatchEvent(new page.dom.window.Event('change', { bubbles: true })); await started.promise;
  page.openHistory(b); await page.wait(() => page.sessionId === b && page.input.value === 'B独立文字', 'B owns the editor while A commits');
  release.resolve(); await page.wait(async () => (await textDrafts(h.host).read(a)).documentIds.length === 1, 'background A metadata acknowledged');
  assert.equal(page.input.value, 'B独立文字'); await h.restart(); const reopened = await h.open(a);
  await reopened.wait(() => reopened.input.value === 'A需要后台文件' && !reopened.element('draft-recovery-notice').hidden, 'cold A has an explicit missing file');
  assert.equal(reopened.button('send').disabled, true);
});

test('background acceptance removes sent X metadata while preserving later B text through a cold restart', { timeout: 40_000 }, async t => {
  const h = await setup(t), a = await h.history(), c = await h.history(); await h.seed(a, 'A带文件'); await h.seed(c, 'C独立文字');
  const started = Promise.withResolvers<void>(), release = Promise.withResolvers<void>(); h.releaseOnClose(() => release.resolve());
  const page = await h.open(a, { async beforeRequest(request) {
    if (request.url.endsWith('/bridge/api/session/prompt')) { started.resolve(); await release.promise; }
  } });
  await page.wait(() => !page.button('upload-documents').disabled, 'A attachment editor ready');
  page.button('add-pages').click(); page.button('upload-documents').click();
  const input = page.element<HTMLInputElement>('document-input');
  Object.defineProperty(input, 'files', { configurable: true, value: [new File(['sent X'], 'sent-x.txt')] });
  input.dispatchEvent(new page.dom.window.Event('change', { bubbles: true }));
  await page.wait(async () => !page.button('send').disabled && (await textDrafts(h.host).read(a)).documentIds.length === 1, 'A X metadata saved');
  page.button('send').click(); await started.promise; page.edit('后来B文字');
  await page.wait(async () => (await textDrafts(h.host).read(a)).text === '后来B文字', 'later B snapshot saved');
  page.openHistory(c); await page.wait(() => page.sessionId === c && page.input.value === 'C独立文字', 'C selected before A acceptance');
  release.resolve(); await page.wait(async () => {
    const stored = await textDrafts(h.host).read(a); return stored.text === '后来B文字' && stored.documentIds.length === 0;
  }, 'background A cleanup updates only its accepted X metadata');
  assert.equal(page.input.value, 'C独立文字');
  const resolved = await h.host.sessionController.resolveAgent(a); assert.ok('agent' in resolved); await resolved.agent.whenIdle();
  await h.restart(); const reopened = await h.open(a);
  await reopened.wait(() => reopened.input.value === '后来B文字' && !reopened.button('send').disabled, 'B text remains usable after cold restart');
  assert.equal(reopened.element('draft-recovery-notice').hidden, true); assert.equal(reopened.element('document-preview').hidden, true);
});
