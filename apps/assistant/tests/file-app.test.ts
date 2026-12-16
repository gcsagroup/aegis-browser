import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, readFile, writeFile, chmod } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { IDBFactory } from 'fake-indexeddb';
import { ToolCallId, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm';
import { startAssistantHost } from '../src/host/host.ts';
import { listenAssistantApp } from '../src/server/app.ts';
import { FixtureModel } from './support/runtime.ts';
import { openAppTestPage } from './support/app-page.ts';
import { fileCodec } from '../src/files/codec.ts';
import { sessionFiles } from '../src/files/references.ts';
import {CODE_TEXT_FORMATS} from '../src/files/formats.ts';
import {CODE_FIXTURES} from './support/code-files.ts';
import { textDrafts } from '../src/host/text-drafts.ts';
import type {DshWindow} from '@deepseek-ai/dsh-client-modules/client';
import type {ISessions} from '@deepseek-ai/dsh-api-session-controller/client';
import type {SessionId} from '@deepseek-ai/dsh-session/types';

/** Observe the same page's official Client; never create a second view/client. */
function observeSessions(window: Awaited<ReturnType<typeof openAppTestPage>>['dom']['window'], observe: (sessions: ISessions) => void) {
  type Facade = NonNullable<DshWindow['__ModuleLoader__']>;
  let facade: Facade | undefined;
  Object.defineProperty(window, '__ModuleLoader__', {configurable: true, get: () => facade, set(value: Facade) {
    facade = new Proxy(value, {get(target, property) {
      if (property !== 'create') {const member: unknown = Reflect.get(target, property, target); return typeof member === 'function' ? member.bind(target) : member;}
      const create = target.create;
      return (...args: Parameters<typeof create>) => {
        const modules = create.apply(target, args), entries = modules.entries, start = entries.start;
        entries.start = (...startArgs: Parameters<typeof start>) => {
          startArgs[0].ctx.inject(['sessions'], context => {const service = context.get('sessions') as ISessions | undefined; if (service) observe(service);});
          return start.apply(entries, startArgs);
        };
        return modules;
      };
    }});
  }});
}

class FileModel extends FixtureModel {
  readonly steps = new Map<string, number>();
  constructor(readonly plan: { name: string; args: object | ((options: GenerateOptions) => object) }[] = []) { super(); }
  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.calls.push(options); const key = String(options.sessionId), step = this.steps.get(key) ?? 0; this.steps.set(key, step + 1);
    const call = this.plan[step];
    if (call) {
      yield { type: 'block-start', index: 0, blockType: 'tool-call' };
      yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: ToolCallId(`file-${step}`), name: call.name, arguments: JSON.stringify(typeof call.args === 'function' ? call.args(options) : call.args) } };
      yield { type: 'finish', reason: { kind: 'tool-calls' } }; return;
    }
    yield { type: 'block-start', index: 0, blockType: 'text' };
    yield { type: 'block-end', index: 0, block: { type: 'text', text: 'CONTROLLED FILE FINAL' } };
    yield { type: 'finish', reason: { kind: 'stop' } };
  }
}
async function setup(t: TestContext, model = new FileModel(), documentCommit?: Promise<void>, inspectSessions?: (sessions: ISessions) => void) {
  const base = fileURLToPath(new URL('../.artifacts/file-app/', import.meta.url)); await mkdir(base, { recursive: true });
  const dataRoot = await mkdtemp(join(base, 'profile-'));
  const host = await startAssistantHost({ dataRoot, model: { provider: 'fixture-only', model: 'fixture' },
    prepare(ctx) { ctx.inject(['llm'], child => { child.llm.registerAdapter(['fixture-only'], model); }); } });
  const token = randomBytes(32).toString('hex'), app = await listenAssistantApp(host, token);
  const pages: Awaited<ReturnType<typeof openAppTestPage>>[] = [], saved: { blob: Blob; name: string }[] = [], objects = new Map<string, Blob>();
  const database = new IDBFactory(); let copied = '', lastView: string | undefined, delayedCommit = false;
  const indexedDB = new Proxy(database, { get(target, property) {
    if (property !== 'open') { const value = Reflect.get(target, property, target); return typeof value === 'function' ? value.bind(target) : value; }
    return (name: string, version?: number) => {
      const request = database.open(name, version);
      if (documentCommit && name === 'aegis-assistant-documents') request.addEventListener('success', () => {
        const db = request.result, original = db.transaction.bind(db);
        db.transaction = ((...args: Parameters<typeof db.transaction>) => {
          const transaction = original(...args);
          if (args[1] !== 'readwrite' || delayedCommit) return transaction;
          delayedCommit = true;
          return new Proxy(transaction, { get(target, key) { const value = Reflect.get(target, key, target); return typeof value === 'function' ? value.bind(target) : value; },
            set(target, key, value) { if (key === 'oncomplete' && typeof value === 'function') target.oncomplete = event => { void documentCommit.then(() => value.call(target, event)); }; else Reflect.set(target, key, value, target); return true; } });
        }) as typeof db.transaction;
      });
      return request;
    };
  } });
  const open = async (afterResponse?: Parameters<typeof openAppTestPage>[0]['afterResponse']) => {
    const page = await openAppTestPage({ origin: app.origin, token, afterResponse, beforeRequest: async request => { lastView = request.headers.get('x-aegis-view') ?? lastView; }, initializeWindow(window) {
      if (inspectSessions) observeSessions(window, inspectSessions);
      Object.assign(window, { indexedDB, Blob, File });
      // Dimensions-only seam for UI scheduling; actual decoding is tested in Chromium.
      Object.assign(window, {createImageBitmap: async () => ({width: 2, height: 2, close() {}})});
      Object.assign(window.URL, { createObjectURL(blob: Blob) { const id = `blob:${app.origin}/${randomUUID()}`; objects.set(id, blob); return id; }, revokeObjectURL(id: string) { objects.delete(id); } });
      window.HTMLAnchorElement.prototype.click = function() { const blob = objects.get(this.href); assert.ok(blob); saved.push({ blob, name: this.download }); };
      Object.defineProperty(window.navigator, 'clipboard', { value: { async writeText(text: string) { copied = text; } } });
    } }); pages.push(page);
    await page.wait(() => !!page.sessionId && !page.input.disabled && !page.button('upload-documents').disabled, 'file app ready'); return page;
  };
  const call = (path: string, body: object, viewId?: string) => fetch(app.origin + path, { method: 'POST', headers: { authorization: `Bearer ${token}`,
    origin: app.origin, 'content-type': 'application/json', ...viewId ? { 'x-aegis-view': viewId } : {} }, body: JSON.stringify(body) });
  let closed = false;
  const shutdown = async () => { if (closed) return; closed = true; for (const page of pages) await page.close(); await app.dispose(); await host.fiber.dispose(); };
  t.after(async () => { await shutdown(); assert.equal(dirname(resolve(dataRoot)), resolve(base)); await rm(dataRoot, { recursive: true, force: true }); });
  return { host, model, open, saved, call, shutdown, get copied() { return copied; }, get view() { return lastView; }, dataRoot };
}

/** Synthetic DOM carrier; real Chromium file dragging is checked separately. */
function dropFiles(page: Awaited<ReturnType<typeof openAppTestPage>>, files: File[], target = page.input as HTMLElement) {
  const event = new page.dom.window.Event('drop', {bubbles: true, cancelable: true});
  Object.defineProperty(event, 'dataTransfer', {value: {types: ['Files'], files,
    items: files.map(file => ({kind: 'file', type: file.type, webkitGetAsEntry: () => ({isDirectory: false})}))}});
  target.dispatchEvent(event); return event;
}

test('explicit HTML source reaches the actual scoped download unchanged without an executable inline preview', {timeout:30000},async t=>{
  const content='<!doctype html>\n<html><head><meta charset="utf-8"><style>h1{color:blue}</style></head><body><h1>交付页面</h1><script>window.unwantedExecution=true</script></body></html>\n';
  const h=await setup(t,new FileModel([{name:'create_file',args:{name:'页面.html',format:'html',input_format:'html',content}}])),page=await h.open();
  page.edit('给我一个可以下载的网页文件');await page.wait(()=>!page.button('send').disabled,'HTML send');page.button('send').click();
  await page.wait(()=>page.rows('assistant').includes('CONTROLLED FILE FINAL')&&page.button('stop').hidden,'HTML tool completed');
  const card=page.element('messages').querySelector<HTMLElement>('.generated-files .file-card');assert.ok(card);
  card.querySelector('button')!.click();await page.wait(()=>card.textContent!.includes('已发起下载'),'HTML actual bytes fetched');
  assert.equal(h.saved.length,1);assert.equal(h.saved[0]!.name,'页面.html');
  assert.deepEqual(Buffer.from(await h.saved[0]!.blob.arrayBuffer()),Buffer.from(content,'utf8'));
  assert.equal((page.dom.window as unknown as {unwantedExecution?:boolean}).unwantedExecution,undefined);
  const material=await h.host.sessionQuery.readSession(page.sessionId as SessionId),file=sessionFiles(material.events)[0]!;
  const response=await h.call('/bridge/session/file-preview',{sessionId:page.sessionId,attachmentId:file.attachmentId,name:file.name},h.view);
  assert.equal(response.status,415,'HTML remains a downloadable file, never a same-origin script preview');
  const properties=h.model.calls[0]!.tools?.find(tool=>tool.name==='create_file')?.parameters.properties;assert.ok(properties&&typeof properties==='object'&&'input_format' in properties);
  assert.deepEqual(page.errors,[]);
});

test('file drop adds a local draft without sending and uses the existing official upload on deliberate send', {timeout: 40_000}, async t => {
  const h = await setup(t, new FileModel([{name: 'read_document', args: {file: 'drop-notes.txt'}}])), page = await h.open();
  const sid = page.sessionId; page.edit('看看这个文件');
  const dropped = dropFiles(page, [new File(['拖入记录：蓝鲸，金额3820。'], 'drop-notes.txt', {type: 'text/plain'})], page.element('messages'));
  assert.equal(dropped.defaultPrevented, true, 'a file drop must not navigate the assistant');
  await page.wait(() => page.element('document-preview').textContent!.includes('drop-notes.txt') && !page.button('send').disabled, 'dropped document ready');
  assert.equal(page.sessionId, sid); assert.equal(page.input.value, '看看这个文件');
  assert.equal(h.model.calls.length, 0, 'adding a draft is not a prompt');
  const before = await h.host.sessionQuery.readSession(sid as SessionId); assert.deepEqual(sessionFiles(before.events), []);
  page.button('send').click();
  await page.wait(() => page.rows('assistant').includes('CONTROLLED FILE FINAL') && page.button('stop').hidden, 'dropped file sent and read');
  const after = await h.host.sessionQuery.readSession(sid as SessionId); assert.equal(sessionFiles(after.events).length, 1);
  assert.equal(sessionFiles(after.events)[0]!.name, 'drop-notes.txt');
  assert.ok(h.model.calls.some(call => call.messages.some(message => message.role === 'tool' && JSON.stringify(message.content).includes('蓝鲸'))));
});

test('mixed image and document drop uses independent draft databases and sends both formal attachments once', {timeout: 40_000}, async t => {
  const model = new FileModel([{name: 'read_document', args: {file: 'mixed.txt'}}]);
  model.listModels = async provider => [{provider, id: 'fixture', name: 'TEST ONLY', inputModalities: ['text', 'image']}];
  const h = await setup(t, model), page = await h.open(); page.edit('看看这些附件');
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAC0lEQVR4nGNgQAcAABIAAXfx+gAAAAAASUVORK5CYII=', 'base64');
  assert.equal(dropFiles(page, [new File([png], 'mixed.png', {type: 'image/png'}), new File(['图文一起拖入'], 'mixed.txt')], page.element('messages')).defaultPrevented, true);
  await page.wait(() => page.element('image-items').querySelectorAll('.draft-image').length === 1 && page.element('document-preview').textContent!.includes('mixed.txt') && !page.button('send').disabled, 'both local drafts ready');
  assert.equal(page.input.value, '看看这些附件'); assert.equal(model.calls.length, 0);
  page.button('send').click(); await page.wait(() => page.rows('assistant').includes('CONTROLLED FILE FINAL') && page.button('stop').hidden, 'mixed send complete');
  const users = model.calls[0]!.messages.filter(message => message.role === 'user' && message.content.some(block => block.type === 'text' && block.text.includes('看看这些附件')));
  assert.equal(users.length, 1); const user = users[0]!;
  assert.equal(user.content.filter(block => block.type === 'image').length, 1); assert.match(JSON.stringify(user.content), /mixed\.txt/);
  const material = await h.host.sessionQuery.readSession(page.sessionId as SessionId);
  const admitted = material.events.filter(event => event.type === 'user/message' && event.data.source.kind === 'user'); assert.equal(admitted.length, 1);
  assert.ok(admitted[0]?.type === 'user/message');
  assert.equal(admitted[0].data.content.filter(block => block.type === 'file').length, 1);
  assert.equal(admitted[0].data.content.filter(block => block.type === 'image').length, 1);
  assert.ok(model.calls.some(call => call.messages.some(message => message.role === 'tool' && JSON.stringify(message.content).includes('图文一起拖入'))));
});

test('a dropped mixed draft survives closing and reopening the view before one deliberate send', {timeout: 40_000}, async t => {
  const model = new FileModel();
  model.listModels = async provider => [{provider, id: 'fixture', name: 'TEST ONLY', inputModalities: ['text', 'image']}];
  const h = await setup(t, model), page = await h.open(), sid = page.sessionId;
  page.edit('先聊一句'); await page.wait(() => !page.button('send').disabled, 'seed send ready'); page.button('send').click();
  await page.wait(() => model.calls.length === 1 && page.button('stop').hidden && page.input.value === '', 'seed chat finished');
  await page.wait(() => !page.button('upload-documents').disabled, 'drop entry ready');
  const question = '看看这些附件', contents = '重开后仍是这份记录：蓝鲸3820';
  page.edit(question);
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAC0lEQVR4nGNgQAcAABIAAXfx+gAAAAAASUVORK5CYII=', 'base64');
  assert.equal(dropFiles(page, [new File([png], 'restore.png', {type: 'image/png'}), new File([contents], 'restore.txt')], page.element('messages')).defaultPrevented, true);
  await page.wait(async () => {
    const draft = await textDrafts(h.host).read(sid);
    return draft.text === question && draft.imageIds.length === 1 && draft.documentIds.length === 1
      && page.element('composer').dataset.textDraftState === 'saved' && !page.button('send').disabled;
  }, 'mixed draft durably saved before view closes');
  const saved = await textDrafts(h.host).read(sid);
  assert.equal(page.element('image-items').querySelector<HTMLElement>('.draft-image')?.dataset.imageId, saved.imageIds[0]);
  assert.equal(model.calls.length, 1); assert.deepEqual(sessionFiles((await h.host.sessionQuery.readSession(sid as SessionId)).events), []);
  await page.close();
  // A fresh view shares the Host and IDBFactory, but not the old JS realm or
  // its localStorage. This checks persisted draft recovery, not a Host restart.
  const reopened = await h.open(); reopened.showHistory();
  await reopened.wait(() => reopened.historyItems.some(row => row.dataset.sessionId === sid), 'original chat in new view history');
  reopened.openHistory(sid);
  await reopened.wait(() => reopened.sessionId === sid && reopened.input.value === question
    && reopened.element('document-preview').textContent!.includes('restore.txt')
    && reopened.element('image-items').querySelectorAll('.draft-image').length === 1 && !reopened.button('send').disabled, 'exact mixed draft recovered');
  assert.equal(reopened.element('image-items').querySelector<HTMLElement>('.draft-image')?.dataset.imageId, saved.imageIds[0]);
  assert.deepEqual(await textDrafts(h.host).read(sid), saved); assert.equal(model.calls.length, 1, 'restoring never submits a prompt');
  reopened.button('send').click();
  await reopened.wait(() => model.calls.length === 2 && reopened.button('stop').hidden && reopened.input.value === '', 'restored draft deliberately sent once');
  const material = await h.host.sessionQuery.readSession(sid as SessionId);
  const users = material.events.filter(event => event.type === 'user/message' && event.data.source.kind === 'user');
  assert.equal(users.length, 2); const latest = users[1]!; assert.ok(latest.type === 'user/message');
  assert.equal(latest.data.content.filter(block => block.type === 'image').length, 1);
  const files = latest.data.content.filter(block => block.type === 'file'); assert.equal(files.length, 1);
  assert.equal(files[0]!.attachment.attachmentId, 'sha256:' + createHash('sha256').update(contents).digest('hex'));
  assert.equal(files[0]!.attachment.name, 'restore.txt');
  assert.equal(model.calls[1]!.messages.flatMap(message => message.content).filter(block => block.type === 'image').length, 1);
  assert.match(JSON.stringify(model.calls[1]!.messages), /restore\.txt/);
  await reopened.wait(() => reopened.element('image-items').querySelectorAll('.draft-image').length === 0
    && reopened.element('document-preview').querySelectorAll('.document-draft').length === 0, 'accepted attachments removed from local draft');
});

test('sent attachment opens a scoped text preview without another model call and saves original bytes only on demand', {timeout: 40_000}, async t => {
  const h = await setup(t); let previews = 0;
  const page = await h.open(async request => {if (new URL(request.url).pathname === '/bridge/session/file-preview') previews++;});
  const sid = page.sessionId;
  const source = '蓝鲸，3820元\n<script>只作为文字</script>';
  dropFiles(page, [new File([source], 'preview.txt')]);
  await page.wait(() => !page.button('send').disabled && page.element('document-preview').textContent!.includes('preview.txt'), 'preview draft ready');
  page.edit('看看这个文件'); page.button('send').click();
  await page.wait(() => h.model.calls.length === 1 && page.button('stop').hidden, 'attachment accepted');
  const card = page.element('messages').querySelector<HTMLElement>('.file-card')!;
  assert.equal(card.textContent, 'preview.txt'); assert.equal(card.querySelector('small'), null); assert.equal(card.querySelector('[data-icon="download"]'), null);
  card.querySelector('button')!.click();
  const dialog = () => page.dom.window.document.querySelector<HTMLDialogElement>('dialog.file-preview-dialog')!;
  await page.wait(() => dialog()?.querySelector('pre')?.textContent === source, 'actual file preview body');
  assert.equal(dialog().querySelector('script'), null); assert.equal(h.model.calls.length, 1); assert.equal(previews, 1); assert.equal(h.saved.length, 0);
  const download = dialog().querySelector<HTMLButtonElement>('[aria-label="下载 preview.txt"]')!; download.click();
  await page.wait(() => dialog().textContent!.includes('已发起下载'), 'original file prepared');
  assert.equal(h.saved.length, 1); assert.equal(await h.saved[0]!.blob.text(), source);
  dialog().close(); card.querySelector('button')!.click();
  await page.wait(() => dialog()?.querySelector('pre')?.textContent === source, 'same-owner preview reopened'); assert.equal(previews, 1);
  page.button('new').click(); await page.wait(() => page.sessionId !== sid && !page.dom.window.document.querySelector('dialog.file-preview-dialog'), 'old preview disposed after session change');
  const original = sessionFiles((await h.host.sessionQuery.readSession(sid as SessionId)).events)[0]!;
  const path = h.host.attachments.fileHostPath(original)!; const damaged = await readFile(path); damaged[0] = damaged[0]! ^ 1;
  await chmod(path, 0o600); await writeFile(path, damaged);
  assert.equal((await h.call('/bridge/session/file-preview', {sessionId: sid, attachmentId: original.attachmentId, name: original.name}, h.view)).status, 422, 'corrupt source bytes cannot become a text preview');
});

test('Markdown upload previews the exact original syntax as formatted content and original text', {timeout: 40_000}, async t => {
  const h = await setup(t), page = await h.open(), source = '# 试用记录\n\n**蓝鲸**\n\n| 项目 | 数量 |\n| --- | --- |\n| 茶 | 3 |\n\n```txt\n保留代码\n```\n';
  dropFiles(page, [new File([source], '说明.md')]);
  await page.wait(() => page.element('document-preview').textContent!.includes('说明.md') && !page.button('send').disabled, 'Markdown draft ready');
  page.edit('看看这个文件'); page.button('send').click();
  await page.wait(() => h.model.calls.length === 1 && page.button('stop').hidden, 'Markdown accepted');
  page.element('messages').querySelector<HTMLButtonElement>('.file-attachment-open')!.click();
  const dialog = () => page.dom.window.document.querySelector<HTMLDialogElement>('dialog.file-preview-dialog')!;
  await page.wait(() => dialog()?.querySelector('article h2')?.textContent === '试用记录', 'Markdown actually rendered');
  assert.equal(dialog().querySelector('article td')!.textContent, '茶'); assert.equal(dialog().querySelector('article code')!.textContent, '保留代码');
  dialog().querySelectorAll<HTMLButtonElement>('.file-preview-modes button')[1]!.click();
  assert.equal(dialog().querySelector(':scope>pre')!.textContent, source);
  dialog().querySelectorAll<HTMLButtonElement>('.file-preview-modes button')[0]!.click();
  assert.equal(dialog().querySelector<HTMLElement>('article')!.hidden, false); assert.equal(dialog().querySelector('article h2')!.textContent, '试用记录');
  assert.equal(h.model.calls.length, 1, 'reading the preview never starts another model task');
});

test('official Markdown read, find and outline retain checklist evidence and positions from the uploaded source', {timeout:40000}, async t=>{
  const source='# 交接\r\n\r\n- [ ] Review\r\n- [x] Plan\r\n\r\n[说明](https://example.test/guide#part)\r\n\r\n```txt\r\n- [x] 代码示例\r\n```\r\n';
  const h=await setup(t,new FileModel([
    {name:'read_document',args:{file:'交接.md',operation:'read'}},
    {name:'read_document',args:{file:'交接.md',operation:'find',query:'- [x] Plan'}},
    {name:'read_document',args:{file:'交接.md',operation:'outline'}},
  ])),page=await h.open();
  dropFiles(page,[new File([source],'交接.md')]);page.edit('这个清单哪些做完了？');
  await page.wait(()=>page.element('document-preview').textContent!.includes('交接.md')&&!page.button('send').disabled,'Markdown draft ready');
  page.button('send').click();
  await page.wait(()=>page.rows('assistant').includes('CONTROLLED FILE FINAL')&&page.button('stop').hidden,'official Markdown tool chain completes');
  const material=await h.host.sessionQuery.readSession(page.sessionId as SessionId);
  const results=material.events.filter(e=>e.type==='tool/result');assert.equal(results.length,3);
  const values=results.map(e=>{assert.equal(e.data.message.isError,false);const block=e.data.message.content.find(b=>b.type==='text');
    assert.ok(block?.type==='text');return JSON.parse(block.text);});
  assert.equal(values[0].text,source);assert.equal(values[0].offset,0);assert.equal(values[0].end_offset,source.length);
  assert.equal(values[0].next_offset,null);assert.equal(values[0].total_characters,source.length);
  assert.equal(values[1].matches[0].offset,source.indexOf('- [x] Plan'));assert.ok(values[1].matches[0].text.includes('- [x] Plan'));
  assert.deepEqual(values[2].sections,[{label:'正文',start:0,end:source.length}]);
  assert.equal(sessionFiles(material.events)[0]!.name,'交接.md');assert.deepEqual(values[0].warnings,[]);
});

test('a file chooser opened in A cannot add its late selection to B', {timeout: 40_000}, async t => {
  const h = await setup(t), page = await h.open(), a = page.sessionId;
  page.edit('A的普通问题'); await page.wait(() => !page.button('send').disabled, 'A send ready'); page.button('send').click();
  await page.wait(() => page.rows('assistant').includes('CONTROLLED FILE FINAL') && page.button('stop').hidden, 'A answered');
  page.button('upload-documents').click(); page.button('new').click();
  await page.wait(() => page.sessionId !== a && !page.button('upload-documents').disabled, 'B ready'); const b = page.sessionId;
  Object.defineProperty(page.element('document-input'), 'files', {configurable: true, value: [new File(['late A'], 'late-a.txt')]});
  page.element('document-input').dispatchEvent(new page.dom.window.Event('change', {bubbles: true}));
  await page.wait(() => /会话已切换，未添加文件/.test(page.element('status').textContent ?? ''), 'late chooser rejected', true);
  assert.equal(page.sessionId, b); assert.equal(page.element('document-preview').querySelectorAll('.document-draft').length, 0);
  page.openHistory(a); await page.wait(() => page.sessionId === a && !page.button('upload-documents').disabled, 'A restored', true);
  assert.equal(page.element('document-preview').querySelectorAll('.document-draft').length, 0);
});

test('a file dropped during an active answer becomes the next draft without another prompt', {timeout: 40_000}, async t => {
  const release = Promise.withResolvers<void>(); t.after(() => release.resolve());
  class WaitingModel extends FileModel {
    override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
      this.calls.push(options); yield {type: 'block-start', index: 0, blockType: 'text'};
      yield {type: 'text-delta', index: 0, text: '正在回答'};
      await release.promise;
      yield {type: 'block-end', index: 0, block: {type: 'text', text: 'CONTROLLED FILE FINAL'}};
      yield {type: 'finish', reason: {kind: 'stop'}};
    }
  }
  const model = new WaitingModel(), h = await setup(t, model), page = await h.open();
  page.edit('先回答这个'); await page.wait(() => !page.button('send').disabled, 'first send ready'); page.button('send').click();
  await page.wait(() => model.calls.length === 1 && !page.button('stop').hidden, 'answer running');
  dropFiles(page, [new File(['next only'], 'next.txt')], page.element('messages'));
  await page.wait(() => page.element('document-preview').textContent!.includes('next.txt') && !page.button('upload-documents').disabled, 'next draft ready');
  assert.equal(model.calls.length, 1); release.resolve();
  await page.wait(() => page.rows('assistant').includes('CONTROLLED FILE FINAL') && page.button('stop').hidden, 'first answer ended');
  assert.match(page.element('document-preview').textContent!, /next.txt/); assert.equal(model.calls.length, 1);
  const material = await h.host.sessionQuery.readSession(page.sessionId as SessionId); assert.deepEqual(sessionFiles(material.events), []);
});

test('a delayed dropped draft stays with A when the user switches to B', {timeout: 40_000}, async t => {
  const gate = Promise.withResolvers<void>(); t.after(() => gate.resolve());
  const h = await setup(t, new FileModel(), gate.promise), page = await h.open(), a = page.sessionId;
  page.edit('A的普通问题'); await page.wait(() => !page.button('send').disabled, 'A send ready'); page.button('send').click();
  await page.wait(() => page.rows('assistant').includes('CONTROLLED FILE FINAL') && page.button('stop').hidden, 'A answered');
  dropFiles(page, [new File(['A only'], 'a-drop.txt')], page.element('conversation-title'));
  page.button('new').click(); await page.wait(() => page.sessionId !== a && !page.input.disabled, 'B selected during A write');
  page.edit('B的普通问题'); gate.resolve(); await page.wait(() => !page.button('send').disabled, 'B ready'); page.button('send').click();
  await page.wait(() => page.rows('assistant').includes('CONTROLLED FILE FINAL') && page.button('stop').hidden, 'B answered');
  const b = await h.host.sessionQuery.readSession(page.sessionId as SessionId); assert.deepEqual(sessionFiles(b.events), []);
  page.openHistory(a); await page.wait(() => page.sessionId === a && page.element('document-preview').textContent!.includes('a-drop.txt'), 'A kept its dropped draft');
});

test('invalid dropped files retain the existing text and document draft', {timeout: 40_000}, async t => {
  const h = await setup(t), page = await h.open(), sid = page.sessionId; page.edit('保留原稿');
  dropFiles(page, [new File(['keep'], 'keep.txt')]);
  await page.wait(() => page.element('document-preview').textContent!.includes('keep.txt') && !page.button('send').disabled, 'original draft ready');
  const cases = [
    {files: [new File(['bad'], 'bad.exe')], error: /暂不支持/},
    {files: [new File(['old'], 'old.doc')], error: /旧版.*转换/},
    {files: [new File([], 'empty.txt')], error: /大于0字节/},
    {files: [new File([new Uint8Array(20 * 1024 * 1024 + 1)], 'too-large.txt')], error: /20 MiB/},
    {files: Array.from({length: 4}, (_, i) => new File(['extra'], `extra-${i}.txt`)), error: /最多添加4个/},
  ];
  for (const item of cases) {
    assert.equal(dropFiles(page, item.files).defaultPrevented, true);
    await page.wait(() => item.error.test(page.element('status').textContent ?? ''), 'localized drop refusal', true);
    assert.equal(page.input.value, '保留原稿'); assert.equal(page.element('document-preview').querySelectorAll('.document-draft').length, 1);
    assert.match(page.element('document-preview').textContent!, /keep.txt/); assert.equal(h.model.calls.length, 0);
  }
  await page.wait(() => !page.button('send').disabled, 'valid original draft is still sendable', true); page.button('send').click();
  await page.wait(() => h.model.calls.length === 1 && page.rows('assistant').includes('CONTROLLED FILE FINAL') && page.button('stop').hidden, 'explicit send succeeds after repeated invalid drops');
  const events = (await h.host.sessionQuery.readSession(sid as SessionId)).events;
  assert.deepEqual(sessionFiles(events).map(file => file.name), ['keep.txt']);
  const submitted = events.filter(event => event.type === 'user/message' && event.data.source?.kind === 'user');
  assert.equal(submitted.length, 1);
  const human = submitted[0]; assert.ok(human?.type === 'user/message');
  assert.equal(human.data.content.filter(block => block.type === 'text').map(block => block.text).join(''), '保留原稿');
  page.edit('换个问题，17加6是多少？'); await page.wait(() => !page.button('send').disabled, 'next question is sendable'); page.button('send').click();
  await page.wait(() => h.model.calls.length === 2 && page.button('stop').hidden, 'same conversation continues after correction');
  assert.equal(page.sessionId, sid); assert.equal(page.element('status').classList.contains('error'), false);
  assert.deepEqual(page.errors, []);
});

test('dropping over another history row still attaches to the current conversation', {timeout: 40_000}, async t => {
  const h = await setup(t), page = await h.open(), a = page.sessionId;
  page.edit('A的普通问题'); await page.wait(() => !page.button('send').disabled, 'A send ready'); page.button('send').click();
  await page.wait(() => page.rows('assistant').includes('CONTROLLED FILE FINAL') && page.button('stop').hidden, 'A answered');
  page.button('new').click(); await page.wait(() => page.sessionId !== a && !page.button('upload-documents').disabled, 'B ready'); const b = page.sessionId;
  page.showHistory(); await page.wait(() => !page.button('upload-documents').disabled, 'history archive check permits attachments');
  const rowA = page.historyItems.find(row => row.dataset.sessionId === a)!; assert.ok(rowA);
  dropFiles(page, [new File(['current B'], 'b-drop.txt')], rowA);
  await page.wait(() => page.element('document-preview').textContent!.includes('b-drop.txt') && !page.button('send').disabled, 'file belongs to B');
  assert.equal(page.sessionId, b); assert.equal(h.model.calls.length, 1, 'drop is not a second prompt');
  page.edit('B的文件'); page.button('send').click();
  await page.wait(() => page.rows('assistant').includes('CONTROLLED FILE FINAL') && page.button('stop').hidden, 'B sent');
  const bLog = await h.host.sessionQuery.readSession(b as SessionId); assert.equal(sessionFiles(bLog.events)[0]!.name, 'b-drop.txt');
  assert.equal(sessionFiles((await h.host.sessionQuery.readSession(a as SessionId)).events).length, 0);
  page.openHistory(a); await page.wait(() => page.sessionId === a, 'back to A'); assert.equal(page.element('document-preview').querySelectorAll('.document-draft').length, 0);
});

test('actual UI uploads CSV with official receipts, reads it through the tool, and exports the same chat', { timeout: 60_000 }, async t => {
  const h = await setup(t, new FileModel([{ name: 'read_document', args: { file: 'metrics.csv' } }])), page = await h.open();
  page.button('add-pages').click(); page.button('upload-documents').click();
  const input = page.element<HTMLInputElement>('document-input');
  Object.defineProperty(input, 'files', { configurable: true, value: [new File(['项目,数值\r\n中文测试,42'], 'metrics.csv')] });
  input.dispatchEvent(new page.dom.window.Event('change', { bubbles: true }));
  await page.wait(() => page.element('document-preview').textContent!.includes('metrics.csv') && !page.button('send').disabled, 'local file draft');
  page.button('send').click();
  await page.wait(() => page.rows('assistant').includes('CONTROLLED FILE FINAL') && page.button('stop').hidden, 'file read and final');
  const material = await h.host.sessionQuery.readSession(page.sessionId as Parameters<typeof h.host.sessionQuery.readSession>[0]);
  const read = material.events.find(event => event.type === 'tool/result'); assert.ok(read?.type === 'tool/result'); assert.equal(read.data.message.isError, false, JSON.stringify({ read: read.data,
    users: material.events.filter(event => event.type === 'user/message'), tools: h.model.calls.map(call => call.tools?.map(tool => tool.name)) }));
  assert.match(JSON.stringify(read.data.message.content), /中文测试/); assert.equal(sessionFiles(material.events).length, 1);
  assert.equal(page.element('document-preview').hidden, true); assert.equal(page.element('messages').querySelectorAll('.file-card').length, 1);
  const markdown = await h.call('/bridge/session/export-markdown', { sessionId: page.sessionId, versions: [] }, h.view);
  assert.equal(markdown.status, 200); assert.match(await markdown.text(), /metrics\.csv/);
  page.showHistoryContext(); page.button('copy-conversation').click(); await page.wait(() => h.copied.includes('metrics.csv'), 'markdown copy');
  page.showHistoryContext(); page.button('download-conversation').click(); page.button('export-save').click();
  await page.wait(() => h.saved.length === 1, 'markdown downloaded after one click');
  assert.match(page.element('export-status').textContent!, /已发起下载/);
  assert.equal(h.saved.length, 1); assert.match(h.saved[0]!.name, /\.md$/); assert.match(await h.saved[0]!.blob.text(), /metrics\.csv/);
  const format = page.element<HTMLSelectElement>('export-format'); format.value = 'jsonl'; format.dispatchEvent(new page.dom.window.Event('change', { bubbles: true }));
  page.button('export-save').click(); await page.wait(() => h.saved.length === 2, 'official log downloaded after one click');
  const lines = (await h.saved[1]!.blob.text()).trim().split('\n').map(line => JSON.parse(line));
  assert.equal(lines[0].type, 'diagnostic/session'); assert.equal(lines[0].format, 'aegis-diagnostics.v1');
  assert.equal(lines[0].id, page.sessionId); assert.ok(lines.some(event => event.type === 'tool/result'));
  assert.equal(lines[0].restorable, false); assert.match(h.saved[1]!.name, /\.diagnostics\.jsonl$/);
});

test('generated XLSX has a real download card and download remains scoped to formal session material', { timeout: 60_000 }, async t => {
  const h = await setup(t, new FileModel([{ name: 'create_file', args: { name: '../../结果.xlsx', format: 'xlsx', content: '项目,数值\r\n中文测试,42' } },
    { name: 'read_document', args: { operation: 'list' } },
    { name: 'read_document', args: options => {
      const content = options.messages.findLast(message => message.role === 'tool')!.content.find(block => block.type === 'text')!;
      return { file: JSON.parse(content.type === 'text' ? content.text : '').files[0].file_handle };
    } }]));
  // This View predates the target SID and never admits it. A new View of the
  // same owner created after the SID exists is seeded from the official list.
  const unadmitted = await (await h.call('/bridge/view/open', {})).json() as {viewId: string}, page = await h.open();
  page.edit('生成一个可下载的表格'); await page.wait(() => !page.button('send').disabled, 'send ready'); page.button('send').click();
  await page.wait(() => page.rows('assistant').includes('CONTROLLED FILE FINAL') && page.button('stop').hidden, 'generated file final');
  const card = page.element('messages').querySelector<HTMLElement>('.generated-files .file-card')!; assert.ok(card); assert.match(card.textContent!, /结果.xlsx/);
  assert.doesNotMatch(JSON.stringify(h.model.calls[1]!.messages.filter(message => message.role === 'tool')), /sha256:/, 'model file handles are not content-addressed download URIs');
  card.querySelector('button')!.click(); await page.wait(() => card.textContent!.includes('已发起下载'), 'file bytes ready');
  assert.equal(h.saved.length, 1); assert.equal(h.saved[0]!.name, '结果.xlsx');
  const parsed = await fileCodec({ operation: 'parse', name: h.saved[0]!.name, data: new Uint8Array(await h.saved[0]!.blob.arrayBuffer()) }, AbortSignal.timeout(30_000));
  assert.ok('text' in parsed); assert.match(parsed.text, /中文测试/); assert.match(parsed.text, /42/);
  const material = await h.host.sessionQuery.readSession(page.sessionId as Parameters<typeof h.host.sessionQuery.readSession>[0]), file = sessionFiles(material.events)[0]!;
  assert.equal((await h.call('/bridge/session/file', { sessionId: page.sessionId, attachmentId: file.attachmentId, name: file.name }, unadmitted.viewId)).status, 400);
  assert.equal((await h.call('/bridge/session/file-preview', { sessionId: page.sessionId, attachmentId: file.attachmentId, name: file.name }, unadmitted.viewId)).status, 400);
  const visible = await (await h.call('/bridge/view/open', {})).json() as {viewId: string};
  assert.equal((await h.call('/bridge/session/file', {sessionId: page.sessionId, attachmentId: file.attachmentId, name: file.name}, visible.viewId)).status, 200);
  const preview = await h.call('/bridge/session/file-preview', { sessionId: page.sessionId, attachmentId: file.attachmentId, name: file.name }, h.view);
  assert.equal(preview.status, 415); const unsupported = await preview.json() as {error: string; text?: string};
  assert.match(unsupported.error, /暂不支持预览/); assert.equal(unsupported.text, undefined, 'Office content is not presented as a faithful text preview');
  assert.equal((await h.call('/bridge/session/file-preview', { sessionId: page.sessionId, attachmentId: file.attachmentId, name: 'another.xlsx' }, h.view)).status, 400);
  assert.equal((await h.call('/bridge/session/export-log', { sessionId: page.sessionId }, unadmitted.viewId)).status, 400);
  assert.equal((await h.call('/bridge/session/export-markdown', { sessionId: page.sessionId, versions: [] }, unadmitted.viewId)).status, 400);
  assert.equal((await h.call('/bridge/session/export-markdown', { sessionId: page.sessionId, versions: [[1, 'bad']] }, h.view)).status, 400);
  const path = h.host.attachments.fileHostPath(file)!; assert.ok(resolve(path).startsWith(resolve(h.dataRoot) + sep));
  const damaged = await readFile(path); damaged[damaged.length - 1] = damaged.at(-1)! ^ 1; await chmod(path, 0o600); await writeFile(path, damaged);
  await assert.rejects(async () => { const response = await h.call('/bridge/session/file', { sessionId: page.sessionId, attachmentId: file.attachmentId, name: file.name }, h.view); await response.blob(); });
  assert.equal((await h.call('/bridge/session/file-preview', { sessionId: page.sessionId, attachmentId: file.attachmentId, name: file.name }, h.view)).status, 415, 'unsupported formats remain unsupported regardless of content');
});

test('ordinary chat exposes no document reader, makes one model call, and hides Native settings without a browser', { timeout: 30_000 }, async t => {
  const h = await setup(t), page = await h.open();
  await page.wait(() => !!page.dom.window.document.querySelector('.draft-prompts:not([hidden]) button'), '普通会话显示草稿模板');
  const draft = page.dom.window.document.querySelector<HTMLElement>('.draft-prompts')!;
  draft.querySelector<HTMLButtonElement>('button')!.click();
  assert.ok(page.input.value.length > 0);
  assert.equal(h.model.calls.length, 0, '填入模板不能联网或提交');
  page.edit('你好'); await page.wait(() => !page.button('send').disabled, 'send ready'); page.button('send').click();
  await page.wait(() => page.rows('assistant').includes('CONTROLLED FILE FINAL') && page.button('stop').hidden, 'normal answer');
  assert.equal(h.model.calls.length, 1); assert.equal(h.model.calls[0]!.tools?.some(tool => tool.name === 'read_document'), false);
  const material = await h.host.sessionQuery.readSession(page.sessionId as Parameters<typeof h.host.sessionQuery.readSession>[0]); assert.equal(material.events.some(event => event.type === 'tool/call'), false);
  page.button('more').click();
  assert.equal(page.element('history-panel').hidden, false);
  assert.equal(page.button('conversation-settings-open').hidden, true);
  assert.equal(page.dom.window.document.getElementById('conversation-settings'), null);
});

test('all code formats deliver actual scoped downloads and remain readable across turns and view recovery', {timeout: 120_000}, async t => {
  const plan: FileModel['plan'] = [], model = new FileModel(plan), h = await setup(t, model);
  const foreign = await (await h.call('/bridge/view/open', {})).json() as {viewId: string};
  const page = await h.open(), sid = page.sessionId;
  const nextRead = (options: GenerateOptions) => {
    const result = options.messages.findLast(message => message.role === 'tool')!.content.find(block => block.type === 'text')!;
    return {file: JSON.parse(result.type === 'text' ? result.text : '').file_handle};
  };
  for (const format of CODE_TEXT_FORMATS) {
    const step = model.steps.get(sid) ?? 0, content = CODE_FIXTURES[format];
    plan[step] = {name: 'create_file', args: {name: `../../源码.${format}`, format, content}};
    plan[step + 1] = {name: 'read_document', args: nextRead};
    const before = model.calls.length;
    page.edit(`给我${format}文件`); await page.wait(() => !page.button('send').disabled, 'code send ready'); page.button('send').click();
    await page.wait(() => model.calls.length === before + 3 && page.button('stop').hidden && page.input.value === '', 'code created and read');
    const material = await h.host.sessionQuery.readSession(sid as SessionId), files = sessionFiles(material.events), file = files.find(f => f.name === `源码.${format}`)!;
    assert.ok(file); assert.equal(file.bytes, Buffer.byteLength(content)); assert.equal(file.attachmentId, 'sha256:' + createHash('sha256').update(content).digest('hex'));
    const results = material.events.filter(event => event.type === 'tool/result');
    assert.ok(results.slice(-2).every(event => !event.data.message.isError));
    const text = results.at(-1)!.data.message.content.find(block => block.type === 'text')!;
    assert.ok(text.type === 'text'); assert.equal(JSON.parse(text.text).text, content);
    assert.ok(model.calls.at(-1)!.messages.some(message => message.role === 'tool' && message.content.some(block => block.type === 'text' && block.text.includes(JSON.stringify(content)))));
    const card = [...page.element('messages').querySelectorAll<HTMLElement>('.generated-files .file-card')].find(n => n.querySelector('strong')?.textContent === file.name)!;
    assert.ok(card); card.querySelector('button')!.click(); await page.wait(() => card.textContent!.includes('已发起下载'), 'code original bytes ready');
    const saved = h.saved.at(-1)!; assert.equal(saved.name, file.name); assert.match(saved.blob.type, /^text\/plain/);
    assert.deepEqual(Buffer.from(await saved.blob.arrayBuffer()), Buffer.from(content));
    assert.equal((await h.call('/bridge/session/file-preview', {sessionId: sid, attachmentId: file.attachmentId, name: file.name}, h.view)).status, 200);
  }
  assert.equal(h.saved.length, 9);
  const file = sessionFiles((await h.host.sessionQuery.readSession(sid as SessionId)).events)[0]!;
  for (const path of ['/bridge/session/file', '/bridge/session/file-preview']) {
    assert.equal((await h.call(path, {sessionId: sid, attachmentId: file.attachmentId, name: file.name}, foreign.viewId)).status, 400);
    assert.equal((await h.call(path, {sessionId: sid, attachmentId: file.attachmentId, name: 'wrong.py'}, h.view)).status, 400);
  }
  await page.close(); const reopened = await h.open(); reopened.showHistory();
  await reopened.wait(() => reopened.historyItems.some(row => row.dataset.sessionId === sid), 'code chat visible in history'); reopened.openHistory(sid);
  await reopened.wait(() => reopened.sessionId === sid && reopened.element('messages').querySelectorAll('.generated-files .file-card').length === 9, 'generated code cards restored');
  const before = model.calls.length; reopened.edit('2加3多少？'); await reopened.wait(() => !reopened.button('send').disabled, 'followup ready'); reopened.button('send').click();
  await reopened.wait(() => model.calls.length === before + 1 && reopened.button('stop').hidden, 'ordinary followup finished without a tool');
});

test('uploaded code keeps exact source in preview and model reading through picker and drop', {timeout: 60_000}, async t => {
  const names = ['源码.PY', '界面.tsx', '配置.yaml', '流程.yml'], contents = [CODE_FIXTURES.py, CODE_FIXTURES.tsx, CODE_FIXTURES.yaml, CODE_FIXTURES.yml];
  const model = new FileModel(names.map(file => ({name: 'read_document', args: {file}}))), h = await setup(t, model), page = await h.open();
  for (const format of CODE_TEXT_FORMATS) assert.ok((page.element('document-input') as HTMLInputElement).accept.split(',').includes('.' + format));
  page.button('add-pages').click(); page.button('upload-documents').click();
  Object.defineProperty(page.element('document-input'), 'files', {configurable: true, value: [new File([contents[0]!], names[0]!)]});
  page.element('document-input').dispatchEvent(new page.dom.window.Event('change', {bubbles: true}));
  await page.wait(() => page.element('document-preview').textContent!.includes(names[0]!), 'code picker draft');
  dropFiles(page, names.slice(1).map((name, i) => new File([contents[i + 1]!], name)));
  await page.wait(() => page.element('document-preview').querySelectorAll('.document-draft').length === 4 && !page.button('send').disabled, 'four code drafts ready');
  assert.equal(model.calls.length, 0); page.edit('这些文件写了什么？'); page.button('send').click();
  await page.wait(() => model.calls.length === 5 && page.button('stop').hidden, 'all uploaded source read');
  const material = await h.host.sessionQuery.readSession(page.sessionId as SessionId), results = material.events.filter(event => event.type === 'tool/result');
  assert.equal(results.length, 4);
  for (const [i, result] of results.entries()) {
    assert.ok(!result.data.message.isError);
    const block = result.data.message.content.find(b => b.type === 'text')!; assert.ok(block.type === 'text'); assert.equal(JSON.parse(block.text).text, contents[i]);
  }
  for (const [i, name] of names.entries()) {
    page.element('messages').querySelector<HTMLButtonElement>(`[aria-label="查看文件：${name}"]`)!.click();
    await page.wait(() => page.dom.window.document.querySelector('.file-preview-dialog>pre')?.textContent === contents[i], 'exact code source preview');
    assert.equal(page.dom.window.document.querySelector<HTMLElement>('.file-preview-dialog article')!.hidden, true);
    assert.equal(page.dom.window.document.querySelector('.file-preview-dialog>pre')!.childElementCount, 0);
    page.dom.window.document.querySelector<HTMLDialogElement>('.file-preview-dialog')!.close();
  }
  assert.equal(model.calls.length, 5, 'viewing source never executes code or prompts another model');
});

test('a delayed A draft commit cannot strand B loading or attach A files to B', { timeout: 40_000 }, async t => {
  const gate = Promise.withResolvers<void>(); t.after(() => gate.resolve());
  const h = await setup(t, new FileModel(), gate.promise), page = await h.open(), a = page.sessionId;
  page.edit('A的普通问题'); await page.wait(() => !page.button('send').disabled, 'A ready'); page.button('send').click();
  await page.wait(() => page.rows('assistant').includes('CONTROLLED FILE FINAL') && page.button('stop').hidden, 'A answer');
  page.button('add-pages').click(); page.button('upload-documents').click();
  Object.defineProperty(page.element('document-input'), 'files', { configurable: true, value: [new File(['A only'], 'a.txt')] });
  page.element('document-input').dispatchEvent(new page.dom.window.Event('change', { bubbles: true }));
  page.button('new').click(); await page.wait(() => page.sessionId !== a && !page.input.disabled, 'B selected during A commit');
  page.edit('B的普通问题'); gate.resolve(); await page.wait(() => !page.button('send').disabled, 'B not stranded'); page.button('send').click();
  await page.wait(() => page.rows('assistant').includes('CONTROLLED FILE FINAL') && page.button('stop').hidden, 'B answer');
  const b = await h.host.sessionQuery.readSession(page.sessionId as Parameters<typeof h.host.sessionQuery.readSession>[0]); assert.deepEqual(sessionFiles(b.events), []);
  page.showHistory(); page.openHistory(a); await page.wait(() => page.sessionId === a && page.element('document-preview').textContent!.includes('a.txt'), 'A kept its own draft');
});

test('same-name generated versions have distinct readable handles without guessing the latest', { timeout: 60_000 }, async t => {
  const h = await setup(t, new FileModel([
    { name: 'create_file', args: { name: '结果.txt', format: 'txt', content: '旧版本111' } },
    { name: 'create_file', args: { name: '结果.txt', format: 'txt', content: '新版本222' } },
    { name: 'read_document', args: options => {
      const content = options.messages.findLast(message => message.role === 'tool')!.content.find(block => block.type === 'text')!;
      return { file: JSON.parse(content.type === 'text' ? content.text : '').file_handle };
    } },
  ])), page = await h.open();
  page.edit('生成两个同名版本并读取指定的新版本'); await page.wait(() => !page.button('send').disabled, 'ready'); page.button('send').click();
  await page.wait(() => page.rows('assistant').includes('CONTROLLED FILE FINAL') && page.button('stop').hidden, 'same-name read finished');
  const material = await h.host.sessionQuery.readSession(page.sessionId as Parameters<typeof h.host.sessionQuery.readSession>[0]);
  const results = material.events.filter(event => event.type === 'tool/result'); assert.equal(results.length, 3);
  assert.ok(results.every(event => !event.data.message.isError)); assert.match(JSON.stringify(results[2]!.data.message.content), /新版本222/);
  assert.equal(page.element('messages').querySelectorAll('.generated-files .file-card').length, 2);
});

test('stopping an uploaded-file task preserves actual file access, one visible attachment and clean copy/download export',{timeout:30000},async t=>{
  const entered=Promise.withResolvers<void>();
  class StoppedFile extends FileModel{
    override async *stream(options:GenerateOptions):AsyncIterable<StreamChunk>{
      if(this.calls.length===0){
        this.calls.push(options);yield {type:'block-start',index:0,blockType:'text'};yield {type:'text-delta',index:0,text:'PARTIAL FILE RESPONSE'};
        const stopped=Promise.withResolvers<never>(),abort=()=>stopped.reject(options.signal?.reason);options.signal?.addEventListener('abort',abort,{once:true});entered.resolve();
        try{options.signal?.throwIfAborted();await stopped.promise;}finally{options.signal?.removeEventListener('abort',abort);}
      }else yield* super.stream(options);
    }
  }
  const model=new StoppedFile([{name:'read_document',args:options=>{
    const old=options.messages.find(message=>(message.source?.kind as string)==='aegis-stopped-history');assert.ok(old);
    const text=old.content.flatMap(block=>block.type==='text'?[block.text]:[]).join('\n');assert.match(text,/stop-history\.txt/);return {file:'stop-history.txt'};
  }}]);
  let sessions: ISessions | undefined;
  const h=await setup(t,model,undefined,value=>{sessions=value;}),page=await h.open();page.edit('请先详细分析附件');page.button('add-pages').click();page.button('upload-documents').click();
  Object.defineProperty(page.element('document-input'),'files',{configurable:true,value:[new File(['STOP-FILE-CONTENT'],'stop-history.txt')]});page.element('document-input').dispatchEvent(new page.dom.window.Event('change',{bubbles:true}));
  await page.wait(()=>page.element('document-preview').textContent!.includes('stop-history.txt')&&!page.button('send').disabled,'uploaded file ready');page.button('send').click();await entered.promise;
  const sid=page.sessionId as SessionId;assert.ok(sessions);
  await page.wait(()=>!!sessions?.list.getSnapshot().byId[sid],'same file page knows its Session');
  const reference=sessions.retain(sid,{source:'assistantView'});t.after(()=>reference.release());const owner=await reference.ready;
  // Busy Send guides immediately. This case needs an unclaimed official queue item before Stop.
  const followup='请读取原来的附件，并告诉我内容',submission=owner.session.beginSubmission({mode:'queue',text:followup,attachments:[]});
  assert.equal((await owner.session.prompt([{type:'text',text:followup}],'queue',undefined,submission.requestId)).ok,true);
  const admitted=(await h.host.sessionQuery.readSession(sid)).events;
  const pending=admitted.flatMap(event=>event.type==='agent/inbox/spliced'&&event.data.target==='next-turn'?event.data.inserted:[])
    .find(message=>message.source.kind==='user'&&'rpcId'in message.source&&message.source.rpcId===submission.requestId);assert.ok(pending);
  assert.equal(admitted.some(event=>event.type==='user/message'&&event.data.id===pending.id),false,'the original queued occurrence is unclaimed before Stop');
  await page.wait(()=>!page.button('stop').hidden&&!page.button('stop').disabled,'pending file follow-up accepted');page.button('stop').click();
  await page.wait(()=>page.button('stop').hidden&&page.button('send').dataset.action==='resume-pending'&&!page.button('send').disabled,'explicit file recovery');page.button('send').click();
  try{await page.wait(()=>page.rows('assistant').includes('CONTROLLED FILE FINAL')&&page.button('stop').hidden,'old uploaded file read by current request');}
  catch(error){await writeFile(fileURLToPath(new URL('../.artifacts/file-stop-failure.json',import.meta.url)),JSON.stringify({modelInputs:model.calls.map(call=>call.messages),events:(await h.host.sessionQuery.readSession(page.sessionId as Parameters<typeof h.host.sessionQuery.readSession>[0])).events},null,2));throw error;}
  const material=await h.host.sessionQuery.readSession(page.sessionId as Parameters<typeof h.host.sessionQuery.readSession>[0]);const read=material.events.find(event=>event.type==='tool/result');assert.ok(read?.type==='tool/result');assert.equal(read.data.message.isError,false);assert.match(JSON.stringify(read.data.message.content),/STOP-FILE-CONTENT/);
  assert.equal(material.events.filter(event=>event.type==='user/message'&&event.data.id===pending.id).length,1,'one claim of the exact file follow-up');
  assert.equal(model.calls.at(-1)!.messages.findLast(message=>message.source?.kind==='user')?.id,pending.id);
  const raw=material.events.find(event=>event.type==='user/message'&&event.data.source.kind==='user'&&event.data.content.some(block=>block.type==='file'));
  const history=material.events.find(event=>event.type==='user/message'&&(event.data.source.kind as string)==='aegis-stopped-history');assert.ok(raw?.type==='user/message'&&history?.type==='user/message');assert.deepEqual(history.data.content.find(block=>block.type==='file'),raw.data.content.find(block=>block.type==='file'),'the actual file reference survives history replacement');
  const files=sessionFiles(material.events);assert.equal(files.length,1);const path=h.host.attachments.fileHostPath(files[0]!);assert.ok(path);assert.equal(await readFile(path,'utf8'),'STOP-FILE-CONTENT');assert.equal(page.element('messages').querySelectorAll('.file-card').length,1);
  page.showHistoryContext();page.button('copy-conversation').click();await page.wait(()=>h.copied.includes('stop-history.txt'),'history copy with original attachment');assert.doesNotMatch(h.copied,/<stopped-user-request>|aegis-stopped-history/);
  page.showHistoryContext();page.button('download-conversation').click();page.button('export-save').click();await page.wait(()=>h.saved.length===1,'history export download initiated');const markdown=await h.saved[0]!.blob.text();assert.match(markdown,/stop-history\.txt/);assert.doesNotMatch(markdown,/<stopped-user-request>|aegis-stopped-history/);assert.deepEqual(page.errors,[]);
});


for(const pending of ['file','export'] as const) test('same-name files survive a late '+pending+' receipt, session switch and cold restore',{timeout:45000},async t=>{
  const h=await setup(t,new FileModel([
    {name:'create_file',args:{name:'versions.txt',format:'txt',content:'OLD-VERSION-111'}},
    {name:'create_file',args:{name:'versions.txt',format:'txt',content:'NEW-VERSION-222'}}
  ]));
  const release=Promise.withResolvers<void>();let entered=false,arm=true,returned=false,captured='';
  const page=await h.open(async(request,response)=>{
    const path=new URL(request.url).pathname;
    if(!arm||path!==(pending==='file'?'/bridge/session/file':'/bridge/session/export-markdown'))return;
    arm=false;captured=await response.clone().text();entered=true;await release.promise;returned=true;
  });
  try{
    page.edit('A-VERSIONS-QUESTION');await page.wait(()=>!page.button('send').disabled,'A files ready');page.button('send').click();
    await page.wait(()=>page.rows('assistant').includes('CONTROLLED FILE FINAL')&&page.element('jump-latest').dataset.running==='false','A versions complete');
    const a=page.sessionId as Parameters<typeof h.host.sessionQuery.readSession>[0];const material=await h.host.sessionQuery.readSession(a),files=sessionFiles(material.events);assert.equal(files.length,2);assert.notEqual(files[0]!.attachmentId,files[1]!.attachmentId);
    if(pending==='file')page.element('messages').querySelector<HTMLButtonElement>('.generated-files .file-card button')!.click();
    else {page.showHistoryContext();page.button('download-conversation').click();page.button('export-save').click();}
    await page.wait(()=>entered,'A response captured before delayed receipt');
    if(pending==='file')assert.equal(captured,'OLD-VERSION-111');else assert.match(captured,/A-VERSIONS-QUESTION/);
    if(pending==='export')page.element<HTMLDialogElement>('conversation-export').close();
    page.button('new').click();await page.wait(()=>page.sessionId!==a&&!page.input.disabled,'B selected');
    // The shared fixture plan is per session; B is intentionally ordinary chat.
    const b=page.sessionId as Parameters<typeof h.host.sessionQuery.readSession>[0];h.model.steps.set(String(b),h.model.plan.length);
    page.edit('B-ONLY-QUESTION');await page.wait(()=>!page.button('send').disabled,'B ready');page.button('send').click();
    await page.wait(()=>page.rows('user').includes('B-ONLY-QUESTION')&&page.rows('assistant').includes('CONTROLLED FILE FINAL')&&page.element('jump-latest').dataset.running==='false','B own answer and terminal visible');
    assert.equal((await h.host.sessionQuery.readSession(b)).events.some(event=>event.type==='tool/call'),false,'B fixture must not generate its own files');
    release.resolve();await page.wait(()=>returned,'old receipt released');
    assert.equal(page.element('messages').querySelectorAll('.generated-files .file-card').length,0);assert.equal(h.saved.length,0);
    page.showHistoryContext();page.button('download-conversation').click();page.button('export-save').click();await page.wait(()=>h.saved.length===1,'B export initiated');
    const bExport=await h.saved[0]!.blob.text();assert.match(bExport,/B-ONLY-QUESTION/);assert.doesNotMatch(bExport,/A-VERSIONS-QUESTION|versions\.txt/);page.element<HTMLDialogElement>('conversation-export').close();
    page.showHistory();await page.wait(()=>page.historyItems.some(row=>row.dataset.sessionId===a),'A in history');page.openHistory(a);
    await page.wait(()=>page.sessionId===a&&page.element('messages').querySelectorAll('.generated-files .file-card').length===2,'A versions restored');
    for(const [index,expected]of ['OLD-VERSION-111','NEW-VERSION-222'].entries()){
      const card=page.element('messages').querySelectorAll<HTMLElement>('.generated-files .file-card')[index]!;card.querySelector('button')!.click();
      await page.wait(()=>card.textContent!.includes('已发起下载'),'exact version prepared');
      assert.equal(await h.saved[index+1]!.blob.text(),expected);assert.equal(h.saved[index+1]!.name,'versions.txt');
    }
    assert.deepEqual(page.errors,[]);await h.shutdown();
    const cold=await startAssistantHost({dataRoot:h.dataRoot,model:{provider:'fixture-only',model:'fixture'},prepare(ctx){ctx.inject(['llm'],child=>child.llm.registerAdapter(['fixture-only'],new FileModel()));}});
    try{
      const restored=sessionFiles((await cold.sessionQuery.readSession(a)).events);assert.deepEqual(restored,files);
      for(const [index,file]of restored.entries()){
        const path=cold.attachments.fileHostPath(file);assert.ok(path);const bytes=await readFile(path);
        assert.equal(createHash('sha256').update(bytes).digest('hex'),file.attachmentId.slice(7));assert.equal(bytes.toString(),index===0?'OLD-VERSION-111':'NEW-VERSION-222');
      }
    }finally{await cold.fiber.dispose();}
  }finally{release.resolve();}
});
