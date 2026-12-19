import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateSync } from 'node:zlib';
import type { SessionId } from '@deepseek-ai/dsh-session/types';
import { startAssistantHost } from '../src/host/host.ts';
import { captureDraftRemovals } from '../src/host/capture-draft-removals.ts';
import { listenAssistantApp } from '../src/server/app.ts';
import { createNativeFixture } from './support/native.ts';
import {conversationNative} from './support/conversation-native.ts';
import { FixtureModel } from './support/runtime.ts';
import { imageFacilities } from './support/image-facilities.ts';
import { openAppTestPage } from './support/app-page.ts';
import { IMAGE_INPUT_LIMITS } from '../src/images/policy.ts';

function pixels() {
  const chunk = (name: string, data: Buffer) => { const p = Buffer.concat([Buffer.from(name), data]), h = Buffer.alloc(4), t = Buffer.alloc(4); h.writeUInt32BE(data.length); t.writeUInt32BE(crc32(p)); return Buffer.concat([h, p, t]); };
  const h = Buffer.alloc(13); h.writeUInt32BE(2); h.writeUInt32BE(2, 4); h[8] = 8; h[9] = 6;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), chunk('IHDR', h), chunk('IDAT', deflateSync(Buffer.alloc(18))), chunk('IEND', Buffer.alloc(0))]);
}
async function setup(t: TestContext, independentView = false) {
  const png = pixels(); const regions = new Map<string, 'pending' | 'ready'>(), removed = new Set<string>();
  let document: unknown, sessionId = '', sealed = false, serial = 0, captureId = '', closed = false;
  const captureReply = (method: string, p: Record<string, any>) => {
    if (method === 'context/capture-begin') { assert.equal(p.maxRegions, IMAGE_INPUT_LIMITS.maxImagesPerMessage); document = p.document; sessionId = p.sessionId; sealed = false; captureId = `picker-${++serial}`; return { captureId }; }
    if (method === 'context/capture-status') return { captureId, state: 'pending', finished: sealed, removedRegionIds: [...removed], regions: [...regions].map(([id, state]) => ({ captureId: id, state,
      ...state === 'ready' ? { manifest: { captureId: id, sessionId, document, source: 'browser-region', mimeType: 'image/png', width: 2, height: 2, capturedAt: '2026-11-10T00:00:00Z', byteLength: png.length, sha256: createHash('sha256').update(png).digest('hex') } } : {} })) };
    if (method === 'context/capture-read') return { captureId: p.regionId, offset: p.offset, data: png.toString('base64'), done: true };
    if (method === 'context/capture-seal') { sealed = true; return { ok: true }; }
    if (method === 'context/capture-release') {
      if (p.regionId) { regions.delete(p.regionId); removed.add(p.regionId); return { released: true }; }
      return { released: true, removedRegionIds: [...removed] };
    }
    throw new Error('Unexpected capture method');
  };
  const routing = independentView ? conversationNative({workspaceVersion:1,workspaceActionsVersion:2,workspaceControlVersion:1,workspaceCurrentSourceVersion:1,
    workspaceReply(p){assert.equal(p.operation,'control');return {version:1,operation:'control',epoch:'capture-test-control',phase:'assistant'};},
    captureReply, bindReply(reply,p){return p.currentSource ? {...reply,currentSource:{status:'ready',page:{targetId:p.currentSource.sourceId,
      targetStamp:p.currentSource.sourceStamp,url:'https://capture.test/current',title:'Current B',documentId:'document-B'}}} : reply;}}) : undefined;
  const native = routing?.native ?? createNativeFixture({captureReply});
  const base = fileURLToPath(new URL('../.artifacts/capture-multi/', import.meta.url)); await mkdir(base, { recursive: true });
  const dataRoot = await mkdtemp(join(base, 'profile-')); const model = new FixtureModel();
  model.listModels = async provider => [{ provider, id: 'fixture', name: 'Controlled', inputModalities: ['text', 'image'] }];
  const host = await startAssistantHost({ dataRoot, model: { provider: 'fixture-only', model: 'fixture' }, browserContext: native.browser,
    prepare(ctx) { ctx.inject(['llm'], child => { child.llm.registerAdapter(['fixture-only'], model); }); } });
  native.browser.configureSessions({ async createSession() { return (await host.sessionController.create({})).sessionId; },
    async verifySession(id) { await host.sessionController.page({ address: { kind: 'session', sessionId: id as SessionId }, maxMessages: 1 }, AbortSignal.timeout(5000)); } });
  native.addTab({ tabId: 'A', title: 'Capture fixture', url: 'https://capture.test/', activate: true });
  const app = await listenAssistantApp(host, randomBytes(32).toString('hex'), { browser: native.browser }), facilities = imageFacilities();
  const pages: Awaited<ReturnType<typeof openAppTestPage>>[] = [];
  const open = async (surfaceId: string, beforeRequest?: (request: Request) => Promise<void>) => {
    const scope = await native.open(surfaceId); const page = await openAppTestPage({ origin: app.origin, token: scope.token, beforeRequest, initializeWindow: facilities.initializeWindow,
      expectedCloseStatus: () => closed && surfaceId === 'first' ? 403 : 200 }); pages.push(page);
    // 会话编号先于原生绑定写入。等用户真正能打开添加菜单再切换网页。
    await page.wait(() => !!page.sessionId && page.element('loading-state').hidden
      && !page.button('capture-region').hidden && !page.button('capture-region').disabled, 'native screenshot ready');
    if (routing) {
      // A provisional tab binding can render before the independent chat is confirmed.
      const initial = page.sessionId;
      await page.wait(() => !page.button('new').disabled && !!routing.fact(surfaceId).sessionId,
        'independent conversation initialized');
      assert.equal(routing.fact(surfaceId).sessionId, initial);
      assert.equal(page.sessionId, initial);
    }
    return page;
  };
  t.after(async () => { for (const page of pages) await page.close(); await app.dispose(); await host.fiber.dispose(); await native.close(); await rm(dataRoot, { recursive: true, force: true }); });
  const start = async (page: Awaited<ReturnType<typeof openAppTestPage>>) => { page.button('add-pages').click(); page.button('capture-region').click(); await page.wait(() => serial > 0, 'multi selector started'); };
  return { host, model, native, facilities, regions, removed, open, start, finish() { sealed = true; },
    closeNative() { closed = true; native.closeSurface('first'); },
    get sealed() { return sealed; } };
}
const count = (page: Awaited<ReturnType<typeof openAppTestPage>>) => page.element('image-items').querySelectorAll('.draft-image').length;

test('actual composer retains chat A references on page B, edits them, captures B into A, and sends the image', {timeout:35000},async t=>{
  const h=await setup(t,true),page=await h.open('first'),sid=page.sessionId;
  const other=(await h.host.sessionController.create({})).sessionId;
  h.native.addTab({tabId:'B',title:'Current B',documentId:'document-B',url:'https://capture.test/current',bindingSessionId:other,sharedSessionIds:[],activate:true});
  await page.wait(()=>page.element('shared-summary').title?.includes('Current B')===true,'current page follows B');
  assert.equal(page.dom.window.document.getElementById('current-page'),null);
  assert.equal(page.sessionId,sid);assert.equal(page.element('shared-page').hidden,false);
  assert.equal(page.element('shared-single').hidden,false,'the original A reference remains visible');
  page.button('add-pages').click();
  await page.wait(()=>!!page.dom.window.document.querySelector<HTMLInputElement>('input[data-tab-id="B"]'),'B can be selected');
  const checkbox=page.dom.window.document.querySelector<HTMLInputElement>('input[data-tab-id="B"]')!;
  checkbox.click();
  await page.wait(()=>page.element('shared-count').textContent?.includes('2')===true,'B added to A references');
  checkbox.click();
  await page.wait(()=>page.element('shared-single').hidden===false,'B removed without removing A');
  page.button('add-pages').click();
  await h.start(page);
  h.regions.set('from-B','ready');await page.wait(()=>count(page)===1,'B screenshot attached to A');
  const begin=h.native.requests.find(r=>r.method==='context/capture-begin')!;
  assert.equal(begin.payload.sessionId,other);assert.equal(begin.payload.document.tabId,'B');
  page.element('image-items').querySelector<HTMLButtonElement>('button[data-remove-image]')!.click();
  await page.wait(()=>count(page)===0&&h.removed.has('from-B'),'B capture removal updates the A draft');
  const removal=h.native.requests.find(r=>r.method==='context/capture-release'&&r.payload.regionId==='from-B')!;
  assert.equal(removal.payload.sessionId,other,'removal keeps the original Native B owner');
  h.regions.set('replacement-from-B','ready');await page.wait(()=>count(page)===1,'another B screenshot can replace it in A');
  h.finish();
  await page.wait(() => !page.button('capture-region').disabled
    && h.native.requests.some(r => r.method === 'context/capture-release' && !r.payload.regionId), 'capture ended');
  page.edit('这张图是什么？');page.button('send').click();
  await page.wait(()=>h.model.calls.length===1&&page.button('stop').hidden,'screenshot sent through actual composer');
  assert.equal(page.sessionId,sid);assert.equal(count(page),0);
  assert.equal(h.model.calls[0]!.messages.flatMap(m=>m.content).filter(b=>b.type==='image').length,1);
});

test('32 regions can be added, unchanged polls do not reload drafts or flicker Send, and deleting at capacity permits replacement', { timeout: 45_000 }, async t => {
  const h = await setup(t), page = await h.open('first'); await h.start(page);
  for (let n = 1; n <= IMAGE_INPUT_LIMITS.maxImagesPerMessage; ++n) {
    h.regions.set(`R${n}`, 'ready');
    await page.wait(() => count(page) === n && !page.button('send').disabled, `region ${n} is usable`);
  }
  const polls = () => h.native.requests.filter(r => r.method === 'context/capture-status').length;
  const before = polls(), reads = h.facilities.state.reads;
  const mutations: MutationRecord[] = [];
  const observer = new page.dom.window.MutationObserver(rows => mutations.push(...rows));
  observer.observe(page.button('send'), { attributes: true, attributeFilter: ['disabled'] });
  await page.wait(() => polls() >= before + 4, 'four unchanged native polls');
  observer.disconnect(); assert.equal(mutations.length, 0, 'an unchanged picker cannot toggle Send');
  assert.equal(h.facilities.state.reads, reads, 'unchanged status cannot reload IndexedDB drafts');
  h.regions.delete('R2'); h.removed.add('R2');
  await page.wait(() => count(page) === IMAGE_INPUT_LIMITS.maxImagesPerMessage - 1 && !page.button('send').disabled, 'native deletion is reflected');
  const afterDeleteReads = h.facilities.state.reads, afterDeletePolls = polls();
  await page.wait(() => polls() >= afterDeletePolls + 3, 'repeated cumulative deletion receipts');
  assert.equal(h.facilities.state.reads, afterDeleteReads, 'old tombstones cannot continually reload drafts');
  h.regions.set('replacement', 'ready');
  await page.wait(() => count(page) === IMAGE_INPUT_LIMITS.maxImagesPerMessage && !page.button('send').disabled, 'capacity is reusable');
  h.finish(); await page.wait(() => h.native.requests.some(p => p.method === 'context/capture-release' && !p.payload.regionId), 'full selector ended');
  const starts = h.native.requests.filter(p => p.method === 'context/capture-begin').length;
  // A native release request precedes its HTTP reply and the UI's finally
  // cleanup. Wait for the actual user-facing entry, not the outgoing packet.
  await page.wait(() => !page.button('add-pages').disabled && !page.button('capture-region').disabled, 'selector teardown has restored the action');
  page.button('add-pages').click(); assert.equal(page.button('capture-region').disabled, false);
  page.button('capture-region').click();
  await page.wait(() => page.element('status').textContent?.includes(`已添加 ${IMAGE_INPUT_LIMITS.maxImagesPerMessage} 张图片`) === true, 'capacity notice is visible instead of a silently disabled action');
  assert.equal(h.native.requests.filter(p => p.method === 'context/capture-begin').length, starts);
  page.button('send').click();
  await page.wait(() => h.model.calls.length === 1 && page.button('stop').hidden, '32 images sent once');
  assert.equal(h.model.calls[0]!.messages.flatMap(m => m.content).filter(b => b.type === 'image').length, IMAGE_INPUT_LIMITS.maxImagesPerMessage);
});

test('multi picker continuously adds and removes regions, and sending drains a previously accepted pending click', { timeout: 35_000 }, async t => {
  const h = await setup(t), page = await h.open('first'); await h.start(page);
  h.regions.set('R1', 'ready'); await page.wait(() => count(page) === 1 && !page.button('send').disabled, 'first region added without exiting');
  h.regions.set('R2', 'ready'); await page.wait(() => count(page) === 2, 'second region added');
  h.regions.delete('R1'); h.removed.add('R1'); await page.wait(() => count(page) === 1, 'native close removes its draft');
  h.regions.set('R3', 'pending'); page.button('send').click(); await page.wait(() => h.sealed, 'send seals new selection');
  assert.equal(h.model.calls.length, 0, 'cannot send before accepted click finishes');
  h.regions.set('R3', 'ready'); await page.wait(() => h.model.calls.length === 1 && page.button('stop').hidden, 'remaining two images delivered');
  assert.equal(h.model.calls[0]!.messages.flatMap(m => m.content).filter(b => b.type === 'image').length, 2);
});

test('thumbnail removal is sent back to the active native selector and does not reappear on polling', { timeout: 30_000 }, async t => {
  const h = await setup(t), page = await h.open('first'); await h.start(page);
  h.regions.set('R1', 'ready'); h.regions.set('R2', 'ready'); await page.wait(() => count(page) === 2, 'two drafts');
  page.element('image-items').querySelector<HTMLButtonElement>('button[data-remove-image]')!.click();
  await page.wait(() => count(page) === 1 && h.regions.size === 1, 'both views remove same region');
  assert.equal(h.removed.size, 1); page.edit('remaining image'); await page.wait(() => !page.button('send').disabled, 'send admitted'); page.button('send').click();
  await page.wait(() => h.model.calls.length === 1 && page.button('stop').hidden, 'one image sent');
  assert.equal(h.model.calls[0]!.messages.flatMap(m => m.content).filter(b => b.type === 'image').length, 1);
});

test('native × immediately followed by surface closure is reconciled before a reopened view can send its old IDB draft', { timeout: 35_000 }, async t => {
  const h = await setup(t), page = await h.open('first'); await h.start(page);
  h.regions.set('R1', 'ready'); await page.wait(() => count(page) === 1, 'draft persisted'); const id = page.sessionId;
  h.regions.delete('R1'); h.removed.add('R1'); h.closeNative();
  await page.close();
  assert.deepEqual(await captureDraftRemovals(h.host).removed(id, ['R1']), ['R1']);
  const restored = await h.open('second'); await restored.wait(() => restored.sessionId === id && restored.element('image-preview').hidden, 'deleted draft remains absent');
  assert.equal(count(restored), 0); assert.equal(restored.button('send').disabled, true); assert.equal(h.model.calls.length, 0);
});

test('a view with an old in-memory image must recheck native deletion receipts before uploading', { timeout: 30_000 }, async t => {
  const h = await setup(t), page = await h.open('first'); await h.start(page);
  h.regions.set('R1', 'ready'); await page.wait(() => count(page) === 1 && !page.button('send').disabled, 'draft present');
  h.finish(); await page.wait(() => h.native.requests.some(p => p.method === 'context/capture-release' && !p.payload.regionId), 'picker ended with a retained draft');
  assert.equal(count(page), 1, 'old view still has an in-memory row');
  // Simulate a deletion receipt from another authorized native cleanup.
  await captureDraftRemovals(h.host).record(page.sessionId, ['R1']);
  page.button('send').click();
  await page.wait(() => page.element('status').classList.contains('error') || count(page) === 0, 'stale screenshot refused', true);
  assert.equal(h.model.calls.length, 0);
});

test('adding native screenshots does not flash a transient text status above the composer', { timeout: 30_000 }, async t => {
  const h=await setup(t),page=await h.open('first');await h.start(page);
  const messages:string[]=[];
  const observer=new page.dom.window.MutationObserver(()=>{const text=page.element('status').textContent?.trim();if(text)messages.push(text);});
  observer.observe(page.element('status'),{childList:true,characterData:true,subtree:true});
  try {
    for(let n=1;n<=4;n++){h.regions.set(`R${n}`,'ready');await page.wait(()=>count(page)===n,'native draft '+n);}
    assert.deepEqual(messages,[]);
  } finally {observer.disconnect();}
});

test('a second view cannot send a draft deleted from the first view after selection has ended', { timeout: 30_000 }, async t => {
  const h = await setup(t), first = await h.open('first'); await h.start(first);
  h.regions.set('R1', 'ready'); await first.wait(() => count(first) === 1, 'draft is persisted');
  h.finish(); await first.wait(() => h.native.requests.some(p => p.method === 'context/capture-release' && !p.payload.regionId), 'picker closed');
  const second = await h.open('second'); await second.wait(() => count(second) === 1 && !second.button('send').disabled, 'second view has old draft');
  first.element('image-items').querySelector<HTMLButtonElement>('button[data-remove-image]')!.click();
  await first.wait(() => count(first) === 0, 'first view deletes IDB draft');
  assert.equal(count(second), 1, 'other view still displays its stale preview');
  second.button('send').click();
  await second.wait(() => second.element('status').classList.contains('error') || count(second) === 0, 'stale draft is refused before upload', true);
  assert.equal(h.model.calls.length, 0);
});

test('发送截图等待资料准备时原生选择器已经关闭，仍只发送一次并保留图片', {timeout: 35_000}, async t => {
  const h = await setup(t, true);
  const release = Promise.withResolvers<void>();
  let preparing = false, seals = 0;
  const page = await h.open('first', async request => {
    const path = new URL(request.url).pathname;
    if (path === '/bridge/browser/regions/seal') seals++;
    if (path === '/bridge/browser/workspace-request/prepare') {
      preparing = true;
      await release.promise;
    }
  });
  const sessionId = page.sessionId;
  await h.start(page);
  h.regions.set('ready-before-send', 'ready');
  await page.wait(() => count(page) === 1 && !page.button('send').disabled, '截图可发送');
  page.edit('请描述这张截图');
  page.button('send').click();
  try {
    await page.wait(() => preparing, '开始准备资料');
    h.finish();
    await page.wait(() => !page.button('capture-region').disabled
      && h.native.requests.some(r => r.method === 'context/capture-release' && !r.payload.regionId), '已关闭原生截图选择器');
  } finally { release.resolve(); }
  await page.wait(() => h.model.calls.length === 1 && page.button('stop').hidden, '发送完成');
  assert.equal(page.sessionId, sessionId);
  assert.equal(seals, 0);
  assert.equal(h.model.calls[0]!.messages.flatMap(m => m.content).filter(b => b.type === 'image').length, 1);
});
