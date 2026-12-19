import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateSync } from 'node:zlib';
import { startAssistantHost } from '../src/host/host.ts';
import { listenAssistantApp } from '../src/server/app.ts';
import { FixtureModel } from './support/runtime.ts';
import { openAppTestPage } from './support/app-page.ts';
import { imageFacilities } from './support/image-facilities.ts';

type Page = Awaited<ReturnType<typeof openAppTestPage>>;
type Window = Page['dom']['window'];
const deferred = () => Promise.withResolvers<void>();

function png(): Uint8Array {
  const chunk = (type: string, data: Uint8Array) => {
    const payload = Buffer.concat([Buffer.from(type), data]); const head = Buffer.alloc(4); head.writeUInt32BE(data.length);
    const tail = Buffer.alloc(4); tail.writeUInt32BE(crc32(payload)); return Buffer.concat([head, payload, tail]);
  };
  const header = Buffer.alloc(13); header.writeUInt32BE(2); header.writeUInt32BE(2, 4); header[8] = 8; header[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(Buffer.alloc(18))), chunk('IEND', Buffer.alloc(0))]);
}

async function gate(pending: Promise<void>, signal: AbortSignal, aborted?: () => void) {
  signal.throwIfAborted();
  await new Promise<void>((accept, reject) => {
    const abort = () => { aborted?.(); reject(signal.reason); };
    signal.addEventListener('abort', abort, { once: true });
    pending.then(() => { signal.removeEventListener('abort', abort); accept(); }, reject);
    if (signal.aborted) abort();
  });
}

async function setup(t: TestContext, textOnly = false) {
  const base = fileURLToPath(new URL('../.artifacts/image-app/', import.meta.url)); await mkdir(base, { recursive: true });
  const dataRoot = await mkdtemp(join(base, 'profile-')); const pages: Page[] = [];
  const fixture = new FixtureModel();
  if (textOnly) fixture.resolveModel = async (provider, id) => ({provider, id, name: 'CONTROLLED TEXT PRIMARY', inputModalities: ['text']});
  fixture.listModels = async provider => [{ provider, id: 'fixture', name: 'TEST ONLY', inputModalities: ['text', 'image'] }];
  const host = await startAssistantHost({ dataRoot, model: { provider: 'fixture-only', model: 'fixture' },
    prepare(ctx) { ctx.inject(['llm'], child => { child.llm.registerAdapter(['fixture-only'], fixture); }); } });
  const token = randomBytes(32).toString('hex'); const app = await listenAssistantApp(host, token);
  t.after(async () => {
    try { for (const page of pages) await page.close(); }
    finally { try { await app.dispose(); } finally { try { await host.fiber.dispose(); } finally {
      assert.ok(resolve(dataRoot).startsWith(resolve(base) + sep)); await rm(dataRoot, { recursive: true, force: true });
    } } }
  });
  const facilities = imageFacilities();
  const open = async (beforeRequest?: Parameters<typeof openAppTestPage>[0]['beforeRequest'], ready = true) => {
    const page = await openAppTestPage({ origin: app.origin, token, initializeWindow: facilities.initializeWindow, beforeRequest }); pages.push(page);
    if (ready) await page.wait(() => !page.button('new').disabled && !!page.sessionId, 'image page ready');
    return page;
  };
  return { host, fixture, facilities, open };
}
function paste(page: Page, count = 1) {
  const event = new page.dom.window.Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clipboardData', { value: { items: Array.from({length:count},(_,n)=>({ kind: 'file', type: 'image/png', getAsFile: () => new File([new Uint8Array(png())], `fixture-${n}.png`, { type: 'image/png' }) })) } });
  page.input.dispatchEvent(event); assert.equal(event.defaultPrevented, true);
}
const imageCount = (page: Page) => page.element('image-items').querySelectorAll('.draft-image').length;

test('image UI: an explicit retry retains its image refusal until the new attempt settles',{timeout:30000},async t=>{
 const h=await setup(t,true);let attempts=0;
 const entered=deferred(),release=deferred();t.after(()=>release.resolve());
 const page=await h.open(async request=>{
  if(new URL(request.url).pathname==='/bridge/api/session/prompt'&&++attempts===2){entered.resolve();await gate(release.promise,request.signal);}
 });
 await addPicture(page);page.edit('这张图是什么');await page.wait(()=>!page.button('send').disabled,'image send ready');
 page.button('send').click();await page.wait(()=>page.element('status').classList.contains('error')&&page.button('stop').hidden,'first typed refusal',true);
 const notice=page.element('status').textContent;assert.match(notice??'',/不支持图片/);
 page.button('send').click();await entered.promise;
 assert.equal(page.element('status').textContent,notice,'retrying the same material must not blank its actionable refusal');
 assert.equal(imageCount(page),1);assert.equal(page.input.value,'这张图是什么');
 release.resolve();await page.wait(()=>page.button('stop').hidden&&!page.button('send').disabled,'retry refused',true);
 assert.match(page.element('status').textContent??'',/不支持图片/);assert.equal(h.fixture.calls.length,0);
});
async function addPicture(page: Page) { paste(page); await page.wait(() => imageCount(page) === 1 && !page.button('send').disabled, 'prepared image draft'); }

for (const operation of ['send','edit','retry'] as const) test('image UI: Stop remains reachable throughout local image preparation for '+operation, {timeout:30_000}, async t=>{
  const h=await setup(t,true),page=await h.open(),entered=deferred(),release=deferred();t.after(()=>release.resolve());
  let hold=operation==='send';
  h.host.localVision.ready=async signal=>{signal.throwIfAborted();return true;};h.host.localVision.available=()=>true;
  h.host.localVision.observe=async({image,signal})=>{
    await h.host.attachments.readImage(image,signal);
    if(hold){entered.resolve();await release.promise;signal.throwIfAborted();}
    return {kind:'local-visual-observation',text:'CONTROLLED IMAGE OBSERVATION',packageId:'controlled-ui-package',elapsedMs:1,validate(){signal.throwIfAborted();}};
  };
  await addPicture(page);page.edit('看下这张图');page.button('send').click();
  if(operation!=='send'){
    await page.wait(()=>h.fixture.calls.length===1&&page.button('stop').hidden,'initial image turn settled');hold=true;
    if(operation==='retry')page.element('messages').querySelector<HTMLButtonElement>('.retry-answer')!.click();
    else{
      page.element('messages').querySelector<HTMLButtonElement>('.edit-question')!.click();
      const editor=page.element('messages').querySelector<HTMLTextAreaElement>('.message-editor')!;editor.value='图片里是什么';editor.dispatchEvent(new page.dom.window.Event('input',{bubbles:true}));
      page.element('messages').querySelector<HTMLButtonElement>('.update-question')!.click();
    }
  }
  await entered.promise;
  await page.wait(()=>!page.button('stop').hidden&&!page.button('stop').disabled,'Stop is visible before main inference');
  page.button('stop').click();release.resolve();
  await page.wait(()=>page.button('stop').hidden,'image preparation cancellation settles',true);
  assert.equal(h.fixture.calls.length,operation==='send'?0:1,'a late observation cannot start another main turn');
  if(operation==='send'){
    assert.equal(imageCount(page),1);assert.equal(page.input.value,'看下这张图');
    assert.match(page.element('status').textContent!,/已停止等待/);
    assert.match(page.element('status').textContent!,/是否已接收/,'local cancellation cannot claim the Host never accepted the input');
    assert.equal(page.element('status').classList.contains('error'),false,'a user Stop keeps the receipt warning visible without presenting a service failure');
  }
  else if(operation==='edit')assert.ok(page.element('messages').querySelector('.message-editor'),'the canceled edit remains editable');
});

test('image UI: an oversized paste keeps the first ten images, shows a dismissible notice and sends only that prefix', { timeout: 30_000 }, async t => {
  const h=await setup(t), page=await h.open(); paste(page,12);
  await page.wait(()=>imageCount(page)===10&&!page.button('send').disabled&&!page.element('attachment-notice').hidden,'first ten retained');
  assert.match(page.element('attachment-notice-text').textContent!,/已保留前 10 张/);
  page.button('dismiss-attachment-notice').click(); assert.equal(page.element('attachment-notice').hidden,true);
  page.button('send').click();
  await page.wait(()=>h.fixture.calls.length===1&&page.button('stop').hidden,'prefix sent once');
  assert.equal(h.fixture.calls[0]!.messages.flatMap(m=>m.content).filter(b=>b.type==='image').length,10);
});

test('image UI: modal Escape is not consumed by a background disclosure; removing a focused image preserves keyboard navigation', { timeout: 30_000 }, async t => {
  const h = await setup(t); const page = await h.open(); await addPicture(page);
  await page.wait(() => !!page.element('image-items').querySelector('img[src]'), 'image URL ready');
  const thumbnail = page.element('image-items').querySelector<HTMLButtonElement>('.image-thumbnail')!;
  // JSDOM models modal events, not Chromium's top layer. Real Escape closing
  // and background hit testing are checked separately in isolated Chrome.
  page.element('shared-details').hidden = false; thumbnail.click();
  const dialog = page.dom.window.document.querySelector<HTMLDialogElement>('.image-lightbox')!;
  assert.equal(dialog.open, true);
  const escape = new page.dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }); dialog.dispatchEvent(escape);
  assert.equal(escape.defaultPrevented, false); assert.equal(page.element('shared-details').hidden, false);
  dialog.close();
  const remove = page.element('image-items').querySelector<HTMLButtonElement>('.remove-image')!;
  remove.focus(); remove.click(); await page.wait(() => imageCount(page) === 0, 'focused image removed');
  assert.equal(page.dom.window.document.activeElement, page.input);
  await addPicture(page);
  const nextRemove = page.element('image-items').querySelector<HTMLButtonElement>('.remove-image')!;
  nextRemove.focus(); nextRemove.click(); page.button('more').focus();
  await page.wait(() => imageCount(page) === 0, 'second image removed after focus moves');
  assert.equal(page.dom.window.document.activeElement, page.button('more'), 'late cleanup cannot steal a newer focus choice');
});

test('image UI: delayed official upload exposes Stop and aborts its carrier without submitting a model prompt', { timeout: 30_000 }, async t => {
  const h = await setup(t); const entered = deferred(); const aborted = deferred(); let prompts = 0;
  const page = await h.open(async request => {
    const path = new URL(request.url).pathname;
    if (path === '/bridge/api/session/prompt') ++prompts;
    if (path === '/bridge/api/session/uploadFileBinary') {
      entered.resolve(); await gate(new Promise<void>(() => {}), request.signal, () => aborted.resolve());
    }
  });
  await addPicture(page); page.button('send').click(); await entered.promise;
  assert.equal(page.button('stop').hidden, false); assert.equal(page.button('stop').disabled, false);
  assert.doesNotMatch(page.element('status').textContent ?? '', /正在准备附件|正在准备图片/);
  page.button('stop').click(); await aborted.promise;
  await page.wait(() => page.element('status').textContent?.includes('已取消') === true && page.button('stop').hidden, 'upload cancellation shown', true);
  assert.equal(prompts, 0); assert.equal(h.fixture.calls.length, 0); assert.equal(imageCount(page), 1);
});

test('image UI: stopping a dropped image upload keeps its draft and explicit retry submits it once', {timeout: 30_000}, async t => {
  const h = await setup(t), entered = deferred(), aborted = deferred(); let hold = true, prompts = 0, uploads = 0;
  const page = await h.open(async request => {
    const path = new URL(request.url).pathname;
    if (path === '/bridge/api/session/prompt') ++prompts;
    if (path === '/bridge/api/session/uploadFileBinary') {
      ++uploads;
      // The first HTTP carrier is held before dispatch; cancellation must not
      // wake it up later when the user deliberately makes another attempt.
      if (hold) { hold = false; entered.resolve(); await gate(new Promise<void>(() => {}), request.signal, () => aborted.resolve()); }
    }
  });
  await page.wait(() => !page.button('upload-documents').disabled, 'drop entry ready');
  const dropped = new page.dom.window.Event('drop', {bubbles: true, cancelable: true});
  Object.defineProperty(dropped, 'dataTransfer', {value: {types: ['Files'], files: [new File([new Uint8Array(png())], 'retry.png', {type: 'image/png'})]}});
  page.element('messages').dispatchEvent(dropped); assert.equal(dropped.defaultPrevented, true);
  await page.wait(() => imageCount(page) === 1 && !page.button('send').disabled, 'dropped image ready');
  const draftId = page.element('image-items').querySelector<HTMLElement>('.draft-image')!.dataset.imageId;
  page.edit('看看这张图'); page.button('send').click(); await entered.promise;
  assert.equal(page.button('stop').hidden, false); assert.equal(page.button('stop').disabled, false);
  page.button('stop').click(); await aborted.promise;
  await page.wait(() => page.element('status').textContent?.includes('已取消') === true && page.button('stop').hidden, 'first carrier cancelled', true);
  assert.equal(prompts, 0); assert.equal(h.fixture.calls.length, 0); assert.equal(imageCount(page), 1);
  assert.equal(page.element('image-items').querySelector<HTMLElement>('.draft-image')!.dataset.imageId, draftId);
  assert.equal((await h.host.sessionQuery.readSession(page.sessionId as Parameters<typeof h.host.sessionQuery.readSession>[0])).events.filter(event => event.type === 'user/message').length, 0);
  page.edit('再看看这张图'); await page.wait(() => !page.button('send').disabled, 'explicit retry ready', true); page.button('send').click();
  await page.wait(() => h.fixture.calls.length === 1 && page.button('stop').hidden && imageCount(page) === 0, 'explicit retry finished');
  assert.equal(uploads, 2); assert.equal(prompts, 1);
  const events = (await h.host.sessionQuery.readSession(page.sessionId as Parameters<typeof h.host.sessionQuery.readSession>[0])).events;
  const users = events.filter(event => event.type === 'user/message' && event.data.source.kind === 'user'); assert.equal(users.length, 1);
  assert.ok(users[0]!.type === 'user/message'); assert.equal(users[0]!.data.content.filter(block => block.type === 'image').length, 1);
  assert.equal(h.fixture.calls[0]!.messages.flatMap(message => message.content).filter(block => block.type === 'image').length, 1);
});

test('image UI: a failed background upload is shown when A is revisited and never appears in B', { timeout: 30_000 }, async t => {
  const h = await setup(t); const entered = deferred(); const fail = deferred();
  const page = await h.open(async request => {
    if (new URL(request.url).pathname === '/bridge/api/session/uploadFileBinary') {
      entered.resolve(); await gate(fail.promise, request.signal); throw new Error('controlled-image-upload-failure');
    }
  });
  const a = page.sessionId;
  page.edit('seed A'); await page.wait(() => !page.button('send').disabled, 'A seed admission ready'); page.button('send').click();
  await page.wait(() => h.fixture.calls.length === 1 && page.button('stop').hidden && page.input.value === '', 'A has official history');
  await addPicture(page);
  page.button('new').click(); await page.wait(() => page.sessionId !== a && !page.button('new').disabled, 'B created'); const b = page.sessionId;
  // New CID visibility precedes the official binding and asynchronous IDB load.
  // A user can only send after that admission button is enabled.
  page.edit('seed B'); await page.wait(() => !page.button('send').disabled, 'B seed admission ready'); page.button('send').click();
  await page.wait(() => h.fixture.calls.length === 2 && page.button('stop').hidden && page.input.value === '', 'B has official history');
  page.openHistory(a); await page.wait(() => page.sessionId === a && imageCount(page) === 1 && !page.button('send').disabled, 'A restored');
  page.button('send').click(); await entered.promise;
  page.openHistory(b); await page.wait(() => page.sessionId === b && page.button('stop').hidden, 'B selected during A upload');
  fail.resolve();
  await page.wait(() => !page.element('status').classList.contains('error'), 'B remains free from A error');
  page.openHistory(a);
  await page.wait(() => page.sessionId === a && page.element('status').textContent?.includes('消息尚未提交') === true, 'A failure retained after return', true);
  assert.doesNotMatch(page.element('status').textContent!, /controlled-image-upload-failure/);
  assert.equal(imageCount(page), 1); assert.equal(h.fixture.calls.length, 2, 'failed image admission adds no model call');
  page.openHistory(b); await page.wait(() => page.sessionId === b && !page.element('status').classList.contains('error'), 'A error does not leak back to B');
});

test('image UI: official acceptance followed by draft cleanup failure says already sent', { timeout: 30_000 }, async t => {
  const h = await setup(t); const page = await h.open(); await addPicture(page);
  h.facilities.state.failNextDelete = true; page.button('send').click();
  await page.wait(() => page.element('status').textContent?.includes('消息已接收') === true, 'accepted cleanup warning', true);
  await page.wait(() => h.fixture.calls.length === 1 && page.rows('assistant').includes('fixture-answer-1') && page.button('stop').hidden, 'accepted image turn completes', true);
  assert.match(page.element('status').textContent ?? '', /避免重复发送/);
  assert.equal(page.input.value, ''); assert.equal(imageCount(page), 1); assert.equal(h.facilities.rows.size, 1);
  assert.ok(h.fixture.calls[0]!.messages.some(message => message.content.some(block => block.type === 'image')));
});

test('image UI: a known editor CID accepts pasted drafts before its official binding is ready', { timeout: 30_000 }, async t => {
  const h = await setup(t); const following = deferred(); const release = deferred(); let held = false;
  const page = await h.open(async request => {
    if (!held && new URL(request.url).pathname === '/bridge/stream/open') {
      const body = await request.clone().json() as { endpoint?: string };
      if (body.endpoint === 'session/follow') { held = true; following.resolve(); await gate(release.promise, request.signal); }
    }
  }, false);
  await following.promise; await page.wait(() => !!page.sessionId && !page.input.disabled, 'CID available while binding is blocked');
  assert.equal(page.dom.window.document.body.classList.contains('starting'), true);
  assert.equal(page.element('loading-state').hidden, false);
  assert.equal(page.element('conversation-title').classList.contains('pending-title'), true);
  const id = page.sessionId; paste(page);
  await page.wait(() => imageCount(page) === 1, 'early paste retained locally');
  assert.equal(page.button('send').disabled, true); assert.equal(h.fixture.calls.length, 0);
  assert.equal([...h.facilities.rows.values()][0]?.sessionId, id);
  release.resolve();
  await page.wait(() => !page.button('new').disabled && !page.button('send').disabled, 'official binding becomes ready');
  assert.equal(page.dom.window.document.body.classList.contains('starting'), false);
  assert.equal(page.element('loading-state').hidden, true);
  assert.equal(page.sessionId, id); assert.equal(imageCount(page), 1);
});
