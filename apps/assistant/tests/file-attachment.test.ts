import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {JSDOM} from 'jsdom';
import type {FileAttachmentRef} from '@deepseek-ai/dsh-attachment/types';
import {createFileAttachment} from '../src/client/file-attachment.ts';
import {createFileCard} from '../src/client/file-card.ts';
import {CODE_TEXT_FORMATS, type FileTextPreview} from '../src/files/formats.ts';
import {CODE_FIXTURES} from './support/code-files.ts';
import {installDialogSupport} from './support/dialog.ts';
const tick = () => new Promise(resolve => setImmediate(resolve));
function setup(t: TestContext, preview: (signal: AbortSignal) => Promise<FileTextPreview>, read = async (_signal: AbortSignal) => new Blob(['original']), name = '笔记.txt') {
  const dom = new JSDOM('<body></body>'); installDialogSupport(dom.window);
  const saved: Blob[] = [], downloads = {save(blob: Blob) {saved.push(blob);}, dispose() {}};
  const file = {attachmentId: 'sha256:' + 'a'.repeat(64), name, bytes: 8} as FileAttachmentRef, links: string[] = [];
  const view = createFileAttachment(dom.window.document, file, {preview, read, downloads, openLink: url => links.push(url)}); dom.window.document.body.append(view.element);
  t.after(() => {view.dispose(); dom.window.close();});
  const open = () => view.element.querySelector('button')!.click();
  const dialog = () => dom.window.document.querySelector<HTMLDialogElement>('dialog')!;
  return {dom, view, open, dialog, saved, file, downloads, links};
}
test('sent file is a compact open action; preview is plain text, paged losslessly, and cached only in its own view', async t => {
  const text = '甲'.repeat(11999) + '😀' + '<script>not executable</script>', calls: number[] = [];
  const h = setup(t, async () => {calls.push(1); return {text, status: 'extracted'};});
  assert.equal(h.view.element.textContent, '笔记.txt'); assert.equal(h.view.element.querySelector('small'), null);
  assert.equal(h.view.element.querySelector('[data-icon="download"]'), null); assert.equal(calls.length, 0);
  h.open(); h.open(); await tick(); assert.equal(calls.length, 1); assert.equal(h.saved.length, 0);
  const first = h.dialog().querySelector('pre')!.textContent!; assert.equal(first.length, 11999);
  h.dialog().querySelectorAll<HTMLButtonElement>('nav button')[1]!.click();
  assert.equal(first + h.dialog().querySelector('pre')!.textContent, text); assert.equal(h.dialog().querySelector('script'), null);
  h.dialog().close(); h.open(); await tick(); assert.equal(calls.length, 1); assert.equal(h.dialog().querySelector('nav span')!.textContent, '1 / 2');
});
test('closed parse cannot overwrite a reopened preview; disposal aborts the current reader', async t => {
  const first = Promise.withResolvers<FileTextPreview>(), signals: AbortSignal[] = [];
  const h = setup(t, signal => {signals.push(signal); return signals.length === 1 ? first.promise : Promise.resolve({text: 'new result', status: 'extracted'});});
  h.open(); h.dialog().close(); assert.equal(signals[0]!.aborted, true);
  h.open(); await tick(); first.resolve({text: 'stale result', status: 'extracted'}); await tick();
  assert.equal(h.dialog().querySelector('pre')!.textContent, 'new result');
  h.view.dispose(); assert.equal(signals[1]!.aborted, true); assert.equal(h.dom.window.document.querySelector('dialog'), null);
});
for (const status of ['partial', 'no-text'] as const) test('file preview represents extraction status ' + status, async t => {
  const h = setup(t, async () => ({text: 'page headings', status})); h.open(); await tick();
  assert.match(h.dialog().querySelector('.file-preview-status')!.textContent!, status === 'partial' ? /部分/ : /没有可预览/);
  assert.equal(h.dialog().querySelector('pre')!.textContent, status === 'partial' ? 'page headings' : '');
});
test('preview failure retries explicitly and a closed late download cannot save', async t => {
  let calls = 0; const bytes = Promise.withResolvers<Blob>(), signals: AbortSignal[] = [];
  const h = setup(t, async () => {if (++calls === 1) throw Error('private path'); return {text: 'ready', status: 'extracted'};}, signal => {signals.push(signal); return bytes.promise;});
  h.open(); await tick(); assert.doesNotMatch(h.dialog().textContent!, /private path/);
  [...h.dialog().querySelectorAll('button')].find(b => b.textContent === '重试')!.click(); await tick(); assert.equal(calls, 2);
  const download = h.dialog().querySelector<HTMLButtonElement>('[aria-label="下载 笔记.txt"]')!; download.click();
  h.dialog().close(); assert.equal(signals[0]!.aborted, true); bytes.resolve(new Blob(['original'])); await tick(); download.click(); assert.equal(h.saved.length, 0);
});
test('generated file delivery saves its original bytes on the first click', async t => {
  const h = setup(t, async () => ({text: '', status: 'no-text'}));
  const card = createFileCard(h.dom.window.document, h.file, {read: async () => new Blob(['original']), downloads: h.downloads}); t.after(() => card.dispose());
  assert.equal(card.element.querySelector('small')!.textContent, '1 KB'); card.element.querySelector('button')!.click(); await tick();
  assert.equal(h.saved.length, 1); assert.equal(await h.saved[0]!.text(), 'original');
});

test('Markdown previews reuse formatted headings, table, code and safe links; source round-trip keeps the rendered DOM', async t => {
  const source = '# 清单\n\n**蓝鲸**\n\n| 项目 | 数量 |\n| --- | --- |\n| 茶 | 3 |\n\n```js\nconst n = 3;\n```\n\n[来源](https://example.com/)\n\n![外图](https://example.com/tracker.png)\n\n<script>doNotRun()</script>\n';
  const h = setup(t, async () => ({text: source, status: 'extracted'}), undefined, '清单.MD'); h.open(); await tick();
  const article = h.dialog().querySelector<HTMLElement>('article')!;
  assert.equal(article.hidden, false); assert.equal(article.querySelector('h2')!.textContent, '清单');
  assert.equal(article.querySelector('strong')!.textContent, '蓝鲸'); assert.equal(article.querySelector('td')!.textContent, '茶');
  assert.equal(article.querySelector('code')!.textContent, 'const n = 3;'); assert.equal(article.querySelector('script,img'), null);
  article.querySelector<HTMLAnchorElement>('a')!.click(); assert.deepEqual(h.links, ['https://example.com/']);
  const heading = article.querySelector('h2');
  h.dialog().querySelectorAll<HTMLButtonElement>('.file-preview-modes button')[1]!.click();
  assert.equal(article.hidden, true); assert.equal(h.dialog().querySelector<HTMLElement>(':scope>pre')!.textContent, source);
  h.dialog().querySelectorAll<HTMLButtonElement>('.file-preview-modes button')[0]!.click();
  assert.equal(article.hidden, false); assert.equal(article.querySelector('h2'), heading, 'same-source WeakMap cache does not hide cleared DOM');
});

test('large Markdown explicitly uses bounded original text instead of rendering broken fragments', async t => {
  const source = '# 长文件\n' + '甲'.repeat(100001), h = setup(t, async () => ({text: source, status: 'extracted'}), undefined, 'large.md');
  h.open(); await tick(); assert.match(h.dialog().querySelector('.file-preview-status')!.textContent!, /原文/);
  assert.equal(h.dialog().querySelector<HTMLButtonElement>('.file-preview-modes button')!.disabled, true);
  assert.equal(h.dialog().querySelector<HTMLElement>(':scope>pre')!.textContent!.length, 12000);
});

for (const name of ['表格.xlsx', '论文.pdf', '页面.html']) test('unsupported preview never decodes or displays binary data: ' + name, async t => {
  const h = setup(t, async () => {assert.fail('unsupported file must not be decoded as text');}, undefined, name);
  h.open(); await tick(); assert.match(h.dialog().querySelector('.file-preview-status')!.textContent!, /暂不支持预览/);
  assert.equal(h.dialog().querySelector('pre')!.textContent, ''); assert.equal(h.dialog().querySelector('iframe,object,embed'), null);
  assert.ok(h.dialog().querySelector('[aria-label="下载 ' + name + '"]'));
});

for (const format of CODE_TEXT_FORMATS) test('code preview is exact inert source: ' + format, async t => {
  const source = CODE_FIXTURES[format], h = setup(t, async () => ({text: source, status: 'extracted'}), undefined, `源码.${format}`);
  h.open(); await tick();
  assert.equal(h.dialog().querySelector('pre')!.textContent, source);
  assert.equal(h.dialog().querySelector('script,style,iframe,object,embed'), null);
  assert.equal(h.dialog().querySelector<HTMLElement>('article')!.hidden, true);
  assert.equal(h.dialog().querySelector('article')!.childElementCount, 0);
  assert.equal(h.dialog().querySelector<HTMLElement>('.file-preview-modes')!.hidden, true);
  assert.equal(h.dialog().querySelector('pre')!.childElementCount, 0);
  assert.equal((h.dom.window as unknown as {__codePreviewExecuted?: boolean}).__codePreviewExecuted, undefined);
});
