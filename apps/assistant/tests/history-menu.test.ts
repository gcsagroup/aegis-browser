import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { startAssistantHost } from '../src/host/host.ts';
import { listenAssistantApp } from '../src/server/app.ts';
import { FixtureModel } from './support/runtime.ts';
import { openAppTestPage } from './support/app-page.ts';

test('history list stays plain; right-click copy/export targets A without leaving B or generating more output', { timeout: 30_000 }, async t => {
  const root = await mkdtemp(join(tmpdir(), 'aegis-history-menu-')), model = new FixtureModel();
  const host = await startAssistantHost({ dataRoot: root, model: { provider: 'fixture-only', model: 'fixture' },
    prepare(ctx) { ctx.inject(['llm'], c => { c.llm.registerAdapter(['fixture-only'], model); }); } });
  const token = randomBytes(32).toString('hex'), app = await listenAssistantApp(host, token); let copied = '', downloaded = 0;
  let opened: Awaited<ReturnType<typeof openAppTestPage>> | undefined;
  t.after(async () => { await opened?.close(); await app.dispose(); await host.fiber.dispose(); assert.ok(root.startsWith(join(tmpdir(), 'aegis-history-menu-'))); await rm(root, { recursive: true, force: true }); });
  const requests: { path: string; body: unknown }[] = [];
  const page = opened = await openAppTestPage({ origin: app.origin, token,
    beforeRequest: async request => { if (request.url.includes('/bridge/session/export-')) requests.push({ path: new URL(request.url).pathname, body: await request.clone().json() }); },
    initializeWindow(window) {
      Object.defineProperty(window.navigator, 'clipboard', { value: { async writeText(text: string) { copied = text; } } });
      Object.assign(window.URL, { createObjectURL() { return 'blob:history-export'; }, revokeObjectURL() {} });
      window.HTMLAnchorElement.prototype.click = function() { assert.match(this.download, /\.md$/); downloaded++; };
    } });
  await page.wait(() => !!page.sessionId && !page.input.disabled, 'ready');
  page.edit('问题A-1301'); await page.wait(() => !page.button('send').disabled, 'A ready'); page.button('send').click(); await page.wait(() => page.rows('assistant').includes('fixture-answer-1') && page.button('stop').hidden, 'A done');
  const a = page.sessionId; page.button('add-pages').click(); page.button('new').click();
  await page.wait(() => page.sessionId !== a && !page.input.disabled, 'B selected'); const b = page.sessionId;
  page.edit('问题B-2402'); await page.wait(() => !page.button('send').disabled, 'B ready'); page.button('send').click(); await page.wait(() => page.rows('assistant').includes('fixture-answer-2') && page.button('stop').hidden, 'B done');
  page.button('more').click();
  for (const id of ['copy-conversation', 'download-conversation', 'archive-conversation']) assert.ok(!page.element('history-panel').contains(page.element(id)));
  assert.ok(page.element('history-panel').contains(page.element('conversation-settings-open')), 'settings shares the history menu');
  assert.equal(page.button('conversation-settings-open').hidden, true, 'a non-native page cannot fabricate a browser settings entry');
  assert.equal(page.dom.window.document.querySelector('header #conversation-settings-open'), null);
  assert.equal(page.dom.window.document.getElementById('history-more'), null);
  page.showHistoryContext(a);
  assert.deepEqual([...page.element('history-context').querySelectorAll('button')].map(b=>b.textContent),['复制','导出会话文件','归档']);
  assert.ok(page.button('copy-conversation').querySelector('svg'));
  page.button('copy-conversation').click(); await page.wait(() => copied.includes('问题A-1301'), 'A copied');
  assert.ok(!copied.includes('问题B-2402')); assert.equal(page.sessionId, b); assert.equal(model.calls.length, 2);
  page.showHistoryContext(a); page.button('download-conversation').click(); page.button('export-save').click();
  await page.wait(() => downloaded === 1, 'A export download started after one click');
  assert.equal((requests.at(-1)?.body as { sessionId: string }).sessionId, a); assert.equal(page.sessionId, b); assert.equal(model.calls.length, 2);
});
