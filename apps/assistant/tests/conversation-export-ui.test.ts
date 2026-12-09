import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { setImmediate as tick } from 'node:timers/promises';
import { JSDOM } from 'jsdom';
import { createConversationExport } from '../src/client/conversation-settings.ts';
import { createFileDownloads } from '../src/client/file-downloads.ts';
import { installDialogSupport } from './support/dialog.ts';

function setup(t: TestContext, markdown: (signal: AbortSignal) => Promise<string>, log = async () => new Blob(['diagnostic-only'])) {
  const dom = new JSDOM('<body></body>', { pretendToBeVisual: true }); t.after(() => dom.window.close()); installDialogSupport(dom.window);
  const document = dom.window.document, objects = new Map<string, Blob>(), released: string[] = [], saved: { blob: Blob; name: string }[] = [];
  let serial = 0, failClick = false;
  Object.assign(dom.window.URL, {
    createObjectURL(blob: Blob) { const id = `blob:export-${++serial}`; objects.set(id, blob); return id; },
    revokeObjectURL(id: string) { released.push(id); objects.delete(id); },
  });
  dom.window.HTMLAnchorElement.prototype.click = function() {
    if (failClick) throw new Error('controlled native handoff failure');
    saved.push({ blob: objects.get(this.href)!, name: this.download });
  };
  const downloads = createFileDownloads(document); t.after(() => downloads.dispose());
  const ui = createConversationExport(document, { downloads, log }); t.after(() => ui.dispose());
  const open = (next = markdown) => ui.open({ sessionId: 'session-A', markdown: next }); open();
  return { ui, open, document, saved, objects, released, downloads,
    get failClick() { return failClick; }, set failClick(value: boolean) { failClick = value; },
    save: document.querySelector<HTMLButtonElement>('#export-save')!, format: document.querySelector<HTMLSelectElement>('#export-format')!,
    status: document.querySelector<HTMLElement>('#export-status')!, dialog: document.querySelector<HTMLDialogElement>('#conversation-export')! };
}

test('one export click prepares the chosen format and initiates download without claiming completion', async t => {
  const h = setup(t, async () => '# 可见会话');
  assert.equal(h.save.textContent, '下载文件'); h.save.click(); h.save.click();
  assert.equal(h.save.disabled, true); await tick(); assert.equal(h.saved.length, 1);
  assert.equal(h.saved[0]!.name, 'Aegis-session-A.md'); assert.equal(await h.saved[0]!.blob.text(), '# 可见会话');
  assert.equal(h.status.textContent, '已发起下载，请在浏览器下载列表中查看。'); assert.doesNotMatch(h.status.textContent!, /已下载|下载完成|已保存/);
  h.format.value = 'jsonl'; h.format.dispatchEvent(new h.document.defaultView!.Event('change', { bubbles: true }));
  h.save.click(); await tick(); assert.equal(h.saved.length, 2);
  assert.equal(h.saved[1]!.name, 'Aegis-session-A.diagnostics.jsonl'); assert.equal(await h.saved[1]!.blob.text(), 'diagnostic-only');
  assert.equal(h.document.querySelector('a[download]'), null, 'temporary anchor is removed after handoff');
  assert.equal(h.objects.size, 2, 'the original download component retains live object URLs for Chromium');
  h.downloads.dispose(); assert.equal(h.objects.size, 0); assert.equal(h.released.length, 2);
});

test('closing during preparation cancels handoff and a late read cannot replace a newly opened export', async t => {
  let resolve!: (value: string) => void, captured!: AbortSignal;
  const h = setup(t, signal => { captured = signal; return new Promise(done => { resolve = done; }); });
  h.save.click(); h.dialog.close(); assert.equal(captured.aborted, true);
  h.open(async () => 'NEW SESSION MATERIAL'); h.save.click(); await tick(); assert.equal(h.saved.length, 1);
  resolve('OLD LATE MATERIAL'); await tick(); assert.equal(h.saved.length, 1);
  assert.equal(await h.saved[0]!.blob.text(), 'NEW SESSION MATERIAL'); assert.match(h.status.textContent!, /已发起下载/);
});

test('preparation and download failures remain retryable; a failed handoff immediately releases its object URL', async t => {
  let reads = 0;
  const h = setup(t, async () => { if (++reads === 1) throw new Error('controlled incomplete read'); return 'COMPLETE MATERIAL'; });
  h.save.click(); await tick(); assert.equal(h.saved.length, 0); assert.match(h.status.textContent!, /未能完整准备/); assert.equal(h.save.disabled, false);
  h.failClick = true; h.save.click(); await tick(); assert.equal(h.saved.length, 0); assert.match(h.status.textContent!, /未能发起下载/);
  assert.equal(h.objects.size, 0); assert.equal(h.released.length, 1); assert.equal(h.save.disabled, false);
  h.failClick = false; h.save.click(); await tick(); assert.equal(h.saved.length, 1); assert.equal(reads, 2, 'explicit retry uses the complete prepared file');
  assert.equal(await h.saved[0]!.blob.text(), 'COMPLETE MATERIAL');
});

test('successful export URLs keep the existing delayed release bound', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = setup(t, async () => 'VISIBLE'); h.save.click(); await tick(); assert.equal(h.objects.size, 1);
  t.mock.timers.tick(59_999); assert.equal(h.objects.size, 1);
  t.mock.timers.tick(1); assert.equal(h.objects.size, 0); assert.equal(h.released.length, 1);
});
