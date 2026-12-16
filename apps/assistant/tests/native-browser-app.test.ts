import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, readFile, readdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay, setImmediate as nextTask } from 'node:timers/promises';
import type { Context } from '@deepseek-ai/cordis';
import type { SessionId, SessionEvent } from '@deepseek-ai/dsh-session/types';
import { startAssistantHost } from '../src/host/host.ts';
import { listenAssistantApp } from '../src/server/app.ts';
import { createAssistantHttpBridge } from '../src/server/transport.ts';
import { createAssistantHttpTransport } from '../src/client/http-transport.ts';
import { FixtureModel } from './support/runtime.ts';
import { createNativeFixture } from './support/native.ts';
import { openAppTestPage } from './support/app-page.ts';
import { quotedQuestion } from '../src/browser/selection.ts';
import { crc32, deflateSync } from 'node:zlib';
import { imageFacilities } from './support/image-facilities.ts';
import { BROWSER_TURN_SECTION, type BrowserTurnPayload } from '../src/browser/turn-context.ts';
import { ToolCallId } from '@deepseek-ai/dsh-llm';
import { BROWSER_STATE_STREAM } from '../src/stream-carrier.ts';
import {InterjectionModel} from './support/interjection-model.ts';

async function setup(t: TestContext, options: Parameters<typeof createNativeFixture>[0] = {}, imageInput = false) {
  const base = fileURLToPath(new URL('../.artifacts/native-app-tests/', import.meta.url));
  await mkdir(base, { recursive: true });
  const dataRoot = await mkdtemp(join(base, 'profile-'));
  const native = createNativeFixture(options);
  const model = new FixtureModel();
  if (imageInput) model.listModels = async provider => [{ provider, id: 'fixture', name: 'TEST ONLY', inputModalities: ['text', 'image'] }];
  const facilities = imageInput ? imageFacilities() : undefined;
  let host: Context | undefined;
  let app: Awaited<ReturnType<typeof listenAssistantApp>> | undefined;
  const pages: Awaited<ReturnType<typeof openAppTestPage>>[] = [];
  t.after(async () => {
    try { for (const page of pages) await page.close(); } finally {
      try { await app?.dispose(); } finally {
        try { await host?.fiber.dispose(); } finally {
          await native.close();
          assert.equal(dirname(resolve(dataRoot)), resolve(base));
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
  const token = randomBytes(32).toString('hex');
  app = await listenAssistantApp(host, token, { browser: native.browser });
  const listening = app;
  const call = async (capability: string, path: string, body?: object, viewId?: string, selectionKey?: string) => fetch(listening.origin + path, {
    method: body === undefined ? 'GET' : 'POST', headers: { authorization: `Bearer ${capability}`, origin: listening.origin,
      ...body === undefined ? {} : { 'content-type': 'application/json' }, ...viewId ? { 'x-aegis-view': viewId } : {},
      ...selectionKey ? { 'x-aegis-selection': selectionKey } : {} },
    ...body === undefined ? {} : { body: JSON.stringify(body) },
  });
  const open = async (capability: string, storage?: Record<string, string>, expectedCloseStatus?: 200 | 403 | (() => 200 | 403),
    beforeRequest?: Parameters<typeof openAppTestPage>[0]['beforeRequest'], denyStorageWrites = false) => {
    const page = await openAppTestPage({ origin: listening.origin, token: capability, storage, expectedCloseStatus, beforeRequest, denyStorageWrites,
      ...facilities ? { initializeWindow: facilities.initializeWindow } : {} }); pages.push(page);
    await page.wait(() => !!page.sessionId && !page.input.disabled && !page.sharingPending && !page.button('add-pages').disabled
      && page.element('messages').childElementCount > 0, 'native scoped Client');
    return page;
  };
  return { native, model, host, app: listening, token, call, open, dataRoot };
}

test('returning from a recent independent tab shows its official history while archive validation remains pending', {timeout: 20_000}, async t => {
  const h = await setup(t), a = await h.native.open('tab-return-loading');
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>(); let hold = false;
  t.after(() => release.resolve());
  const page = await h.open(a.token, undefined, undefined, async request => {
    if (!hold || new URL(request.url).pathname !== '/bridge/session/archived') return;
    hold = false; entered.resolve(); await release.promise;
  });
  const sid = page.sessionId;
  page.edit('A 的问题');await page.wait(()=>!page.button('send').disabled,'A is ready');page.button('send').click();
  await page.wait(()=>page.rows('assistant').includes('fixture-answer-1')&&page.button('stop').hidden,'A has an actual completed answer');
  page.edit('A 的草稿');
  h.native.addTab({tabId: 'independent-return', activate: true, creation: {kind: 'independent', userInitiated: true}});
  await page.wait(() => page.sessionId !== sid && page.element('loading-state').hidden && !page.button('model-toggle').disabled, 'independent B is ready');
  page.edit('B 的草稿'); hold = true; h.native.activate(a.tabId);
  await entered.promise;
  assert.equal(page.element('loading-state').hidden, true, 'returning to retained official history must not clear the conversation behind another loader');
  assert.ok(page.rows('assistant').includes('fixture-answer-1'),'A history is already visible while metadata is pending');
  assert.equal(page.button('send').disabled, true, 'archive validation still fences writes');
  release.resolve();
  await page.wait(() => page.sessionId === sid && page.element('loading-state').hidden && !page.button('model-toggle').disabled, 'A returns through the official session binding');
  assert.equal(page.input.value, 'A 的草稿');
  assert.equal(h.native.surfaces.size, 1, 'a tab conversation change does not open another sidebar');
  assert.equal(h.model.calls.length, 1, 'view restoration cannot start another LLM request');
});

test('warm history stays readable when another view archives it, while no new prompt or draft loss is allowed', {timeout: 25_000}, async t => {
  const h=await setup(t),a=await h.native.open('warm-archive');
  const entered=Promise.withResolvers<void>(),release=Promise.withResolvers<void>();let hold=false,prompts=0;
  t.after(()=>release.resolve());
  const page=await h.open(a.token,undefined,undefined,async request=>{
    const path=new URL(request.url).pathname;if(path==='/bridge/api/session/prompt')prompts++;
    if(path==='/bridge/session/archived'&&hold){hold=false;entered.resolve();await release.promise;}
  });
  const sid=page.sessionId as SessionId;page.edit('A 的问题');await page.wait(()=>!page.button('send').disabled,'A may send');page.button('send').click();
  await page.wait(()=>page.rows('assistant').includes('fixture-answer-1')&&page.button('stop').hidden,'A answered');page.edit('保留 A 的草稿');
  h.native.addTab({tabId:'archive-B',activate:true,creation:{kind:'independent',userInitiated:true}});
  await page.wait(()=>page.sessionId!==sid&&!page.input.disabled&&!page.element('loading-state').hidden===false,'B ready');
  await h.host.workspaceRegistry.archiveSession(sid);
  hold=true;h.native.activate(a.tabId);await entered.promise;
  assert.equal(page.element('loading-state').hidden,true);assert.ok(page.rows('assistant').includes('fixture-answer-1'));
  assert.equal(page.button('send').disabled,true);page.button('send').click();await delay(40);
  assert.equal(prompts,1);assert.equal(h.model.calls.length,1);assert.equal(page.input.value,'保留 A 的草稿');
  release.resolve();await page.wait(()=>page.element('status').textContent?.includes('已归档')===true,'fresh archive status');
  assert.equal(page.button('send').disabled,true);assert.equal(page.input.value,'保留 A 的草稿');assert.equal(prompts,1);
});

test('recent official scopes survive rapid A B C D switching with slow stream cancellation and bounded reuse', {timeout: 35_000}, async t => {
  const h=await setup(t),a=await h.native.open('warm-budget'),follows=new Map<string,number>();
  const page=await h.open(a.token,undefined,undefined,async request=>{
    const path=new URL(request.url).pathname;
    if(path==='/bridge/stream/cancel')await delay(100);
    if(path==='/bridge/stream/open'){
      const body=await request.clone().json() as {endpoint?:string;payload?:{args?:{request?:{address?:{sessionId?:string}}}}};
      const sid=body.payload?.args?.request?.address?.sessionId;
      if(body.endpoint==='session/follow'&&sid)follows.set(sid,(follows.get(sid)??0)+1);
    }
  });
  const ids=[page.sessionId],tabs=[a.tabId];page.edit('draft A');
  for(const label of ['B','C','D']){
    const tabId='warm-budget-'+label;tabs.push(tabId);h.native.addTab({tabId,activate:true,creation:{kind:'independent',userInitiated:true}});
    await page.wait(()=>!ids.includes(page.sessionId)&&!page.input.disabled&&page.element('loading-state').hidden,'new '+label+' ready');
    ids.push(page.sessionId);page.edit('draft '+label);
  }
  for(const index of [1,2,3,2,1,3]){
    h.native.activate(tabs[index]!);await page.wait(()=>page.sessionId===ids[index]&&!page.input.disabled&&page.element('loading-state').hidden,'warm recent '+index);
    assert.equal(page.input.value,'draft '+['A','B','C','D'][index]);
    assert.equal(follows.get(ids[index]!),1,'warm visits reuse the same official history follow');
  }
  h.native.activate(a.tabId);await page.wait(()=>page.sessionId===ids[0]&&!page.input.disabled&&page.element('loading-state').hidden,'evicted A can reopen normally');
  assert.equal(page.input.value,'draft A');assert.equal(follows.get(ids[0]!),2,'the fourth distinct chat evicts one official scope rather than retaining every tab');
  assert.equal(h.model.calls.length,0);assert.equal(h.native.surfaces.size,1);
});

function pasteFixtureImage(page: Awaited<ReturnType<typeof openAppTestPage>>) {
  const chunk = (kind: string, data: Buffer) => {
    const payload = Buffer.concat([Buffer.from(kind), data]), head = Buffer.alloc(4), tail = Buffer.alloc(4);
    head.writeUInt32BE(data.length); tail.writeUInt32BE(crc32(payload)); return Buffer.concat([head, payload, tail]);
  };
  const header = Buffer.alloc(13); header.writeUInt32BE(2); header.writeUInt32BE(2, 4); header[8] = 8; header[9] = 6;
  const bytes = Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), chunk('IHDR', header), chunk('IDAT', deflateSync(Buffer.alloc(18))), chunk('IEND', Buffer.alloc(0))]);
  const paste = new page.dom.window.Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(paste, 'clipboardData', { value: { items: [{ kind: 'file', type: 'image/png', getAsFile: () => new File([bytes], 'controlled-chart.png', { type: 'image/png' }) }] } });
  page.input.dispatchEvent(paste); assert.equal(paste.defaultPrevented, true);
}

function browserFacts(events: readonly SessionEvent[]): BrowserTurnPayload[] {
  return events.flatMap(event => {
    if (event.type !== 'user/message') return [];
    const source = event.data.source as { kind: string; form?: string; sections?: readonly { name: string; text: string }[] };
    return source.kind === 'runtime-context' && source.form === 'snapshot' ? (source.sections ?? [])
      .filter(section => section.name === BROWSER_TURN_SECTION).map(section => JSON.parse(section.text) as BrowserTurnPayload) : [];
  });
}

test('natural operations ask once in the built sidebar while shared long-page chat performs no actions', { timeout: 30000 }, async t => {
  const h = await setup(t, { pageReply: () => { throw new Error('No page-range queries in this test'); },
    actionReply: (method, payload) => method === 'context/action-begin' ? { accepted: true } : method === 'context/action-end' ? { inputStopped: true }
      : { sourceId: payload.document.tabId, documentId: payload.document.documentId, url: payload.document.url,
        status: 'observed', ref: '12345678-1234-1234-1234-123456789abc', nodes: [], truncated: false, inputStopped: true, view: { active: true, rootScroller: null } } });
  const scope = await h.native.open('browser-action-gesture'); scope.surface.text = 'x'.repeat(20000);
  const page = await h.open(scope.token); let didObserve = false;
  h.model.stream = async function* (options) {
    this.calls.push(options);
    const actual = options.messages.findLast(message => message.source?.kind === 'user')?.content.find(block => block.type === 'text');
    if (actual?.type === 'text' && quotedQuestion(actual.text).question === '观察当前控件' && !didObserve) {
      didObserve = true; assert.ok(options.tools?.some(tool => tool.name === 'browser_observe'));
      yield { type: 'block-start', index: 0, blockType: 'tool-call' };
      yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: ToolCallId('http-observe'), name: 'browser_observe', arguments: JSON.stringify({ source_id: scope.tabId }) } };
      yield { type: 'finish', reason: { kind: 'tool-calls' } }; return;
    }
    yield { type: 'block-start', index: 0, blockType: 'text' };
    yield { type: 'block-end', index: 0, block: { type: 'text', text: `fixture-answer-${this.calls.length}` } };
    yield { type: 'finish', reason: { kind: 'stop' } };
  };
  page.edit('共享长页时随便聊聊：书签是什么？'); await page.wait(() => !page.button('send').disabled, 'ordinary question ready to send'); page.button('send').click();
  await page.wait(() => page.rows('assistant').includes('fixture-answer-1') && page.button('stop').hidden, 'ordinary answer');
  assert.ok(h.model.calls[0]!.tools?.some(tool => tool.name.startsWith('browser_')), 'discovery is stable but does not grant execution');
  assert.equal(h.native.requests.filter(packet => packet.method.startsWith('context/action')).length, 0);
  page.edit('观察当前控件'); await page.wait(() => !page.button('send').disabled, 'observation ready to send'); page.button('send').click();
  await page.wait(() => page.dom.window.document.querySelector<HTMLElement>('#browser-action-approval')?.hidden === false, 'first operation confirmation');
  assert.equal(h.native.requests.filter(packet => ['context/action-begin', 'context/action'].includes(packet.method)).length, 0);
  page.dom.window.document.querySelector<HTMLButtonElement>('#browser-action-approval .approval-session')!.click();
  await page.wait(() => page.rows('assistant').includes('fixture-answer-3') && page.button('stop').hidden, 'explicit observation');
  assert.equal(h.native.requests.filter(packet => packet.method === 'context/action').length, 1);
  assert.equal(h.native.requests.filter(packet => packet.method === 'context/action-end').length, 1);
  page.edit('现在普通聊天即可'); await page.wait(() => !page.button('send').disabled, 'ordinary continuation ready to send'); page.button('send').click();
  await page.wait(() => page.rows('assistant').includes('fixture-answer-4') && page.button('stop').hidden, 'ordinary continuation');
  assert.ok(h.model.calls[3]!.tools?.some(tool => tool.name.startsWith('browser_')));
  assert.equal(h.native.requests.filter(packet => packet.method === 'context/action').length, 1);
  assert.equal(h.native.requests.filter(packet => packet.method === 'context/action-permission' && packet.payload.operation === 'grant').length, 1);
});

test('interrupted body extraction permits a fresh approved observation through the built sidebar without inventing text', {timeout: 25_000}, async t => {
  let failures = 0;
  const h = await setup(t, {
    onReadFailure() {if (++failures === 1) h.native.failNextRead('stale-document');},
    actionReply: (method, payload) => method === 'context/action-begin' ? {accepted: true} : method === 'context/action-end' ? {inputStopped: true}
      : {sourceId: payload.document.tabId, documentId: payload.document.documentId, url: payload.document.url,
        status: 'observed', ref: '12345678-1234-1234-1234-123456789abc', nodes: [], truncated: false,
        inputStopped: true, view: {active: true, rootScroller: null}},
  });
  const surface = await h.native.open('initial-body-interruption'); surface.surface.text = 'UNREAD_BODY_CANARY';
  const page = await h.open(surface.token);
  h.model.stream = async function* (options) {
    this.calls.push(options);
    if (this.calls.length === 1) {
      assert.ok(options.tools?.some(tool => tool.name === 'browser_observe'));
      assert.match(JSON.stringify(options.messages), /observationSources/);
      assert.doesNotMatch(JSON.stringify(options.messages), /UNREAD_BODY_CANARY/);
      yield {type: 'block-start', index: 0, blockType: 'tool-call'};
      yield {type: 'block-end', index: 0, block: {type: 'tool-call', id: ToolCallId('reobserve-initial-page'), name: 'browser_observe',
        arguments: JSON.stringify({source_id: surface.tabId})}};
      yield {type: 'finish', reason: {kind: 'tool-calls'}};return;
    }
    yield {type: 'block-start', index: 0, blockType: 'text'};
    yield {type: 'block-end', index: 0, block: {type: 'text', text: '已重新观察当前页面'}};
    yield {type: 'finish', reason: {kind: 'stop'}};
  };
  h.native.failNextRead('stale-document');
  page.edit('看看当前页面');await page.wait(() => !page.button('send').disabled, 'question ready');page.button('send').click();
  await page.wait(() => page.dom.window.document.querySelector<HTMLElement>('#browser-action-approval')?.hidden === false, 'ordinary CU confirmation');
  assert.equal(h.native.requests.some(row => row.method === 'context/action'), false);
  page.dom.window.document.querySelector<HTMLButtonElement>('#browser-action-approval .approval-session')!.click();
  await page.wait(() => page.rows('assistant').includes('已重新观察当前页面') && page.button('stop').hidden, 'observation answer rendered');
  assert.doesNotMatch(page.element('messages').textContent ?? '', /网页资料记录无法识别/);
  const resolved = await h.host!.sessionController.resolveAgent(page.sessionId as SessionId);assert.ok('agent' in resolved);
  const events = resolved.agent.session.snapshotEvents(), facts = browserFacts(events);
  const scope = facts.find(row => row.preparationError === 'read-interrupted');assert.ok(scope);
  assert.deepEqual(scope.sources, []);assert.equal(scope.observationSources?.[0]?.id, surface.tabId);
  assert.equal(scope.capabilities.webpage, false);assert.equal(scope.capabilities.pageActions, true);
  const result = events.find(row => row.type === 'tool/result' && row.data.message.toolCallId === 'reobserve-initial-page');
  assert.ok(result?.type === 'tool/result');assert.notEqual(result.data.message.isError, true);
  assert.equal(h.native.requests.filter(row => row.method === 'context/read').length, 2);
  assert.deepEqual(h.native.requests.filter(row => row.method === 'context/action').map(row => row.payload.query.operation), ['observe']);
});

test('editing a sent question opens the official child once with current shared material and no CU grant', { timeout: 25_000 }, async t => {
  const h = await setup(t), scope = await h.native.open('edited-question');
  const page = await h.open(scope.token), parentId = page.sessionId;
  page.edit('原问题'); await page.wait(() => !page.button('send').disabled, 'original question ready to send'); page.button('send').click();
  await page.wait(() => page.rows('assistant').includes('fixture-answer-1') && page.button('stop').hidden, 'original answer');
  const oldState = await h.native.browser.state(scope.id);
  scope.surface.text = 'UPDATED-CURRENT-PAGE-8931';
  page.element('messages').querySelector<HTMLButtonElement>('.edit-question')!.click();
  const editor = page.element('messages').querySelector<HTMLTextAreaElement>('.message-editor')!;
  editor.value = '更新后的问题'; editor.dispatchEvent(new page.dom.window.Event('input', { bubbles: true }));
  page.element('messages').querySelector<HTMLButtonElement>('.update-question')!.click();
  await page.wait(() => page.sessionId !== parentId && page.rows('assistant').includes('fixture-answer-2'), 'edited child');
  assert.deepEqual(page.rows('user'), ['更新后的问题']);
  const current = await h.native.browser.state(scope.id);
  assert.equal(current.activeTabId, oldState.activeTabId); assert.equal(current.sharedTabs.length, 1);
  assert.equal(h.native.requests.filter(packet => packet.method === 'context/open-branch').length, 1);
  assert.equal(h.native.requests.filter(packet => packet.method === 'context/read').length, 2, 'the confirmed edit retains history and captures fresh shared material');
  assert.equal(h.native.requests.filter(packet => packet.method === 'context/action-permission' && packet.payload.operation === 'grant').length, 0);
  using child = await h.host.sessionQuery.observeSession(current.sessionId as SessionId, { projectionMode: 'none' });
  using parent = await h.host.sessionQuery.observeSession(parentId as SessionId, { projectionMode: 'none' });
  assert.ok(browserFacts(parent.events).some(fact => fact.sources.some(source => source.text.includes('CONTROLLED-PAGE'))), 'editing leaves the original parent material intact');
  assert.ok(browserFacts(child.events).some(fact => fact.sources.some(source => source.text.includes('UPDATED-CURRENT-PAGE-8931'))));
  assert.match(page.element('messages').textContent ?? '', /更新后的问题/);
});

test('image plus quotes use shared A+B through official admission, exclude unshared C, and retry frozen material', { timeout: 40_000 }, async t => {
  const h = await setup(t, {}, true), scope = await h.native.open('image-shared');
  scope.surface.text = 'SHARED-CHART-A-6721: the product chart uses annual prices.';
  const page = await h.open(scope.token);
  h.native.addTab({ tabId: 'B', title: '产品说明 B', text: 'SHARED-SPECS-B-3827',
    creation: { kind: 'user-link', userInitiated: true, sourceTabId: scope.tabId } });
  h.native.addTab({ tabId: 'C', text: 'UNSHARED-C-NEVER-READ-9416' });
  await page.wait(() => !page.sharingPending && page.element('shared-count').textContent?.includes('2') === true, 'A+B shared');
  h.native.selectText(scope.tabId, 'QUOTED-CHART-CAPTION-2851'); h.native.offerSelection(scope.tabId);
  await page.wait(() => !page.element('quote-preview').hidden, 'quote ready');
  pasteFixtureImage(page);
  await page.wait(() => page.element('image-items').children.length === 1 && !page.button('send').disabled, 'picture ready');
  assert.equal(page.element('quote-scope').hidden, true);
  assert.doesNotMatch(page.element('image-scope').textContent!, /不读取/);
  page.edit('结合图片、引用及共享的产品网页，核对单位和差异'); await page.wait(() => !page.button('send').disabled, 'blended question ready to send'); page.button('send').click();
  await page.wait(() => h.model.calls.length === 1 && page.rows('assistant').includes('fixture-answer-1') && page.button('stop').hidden, 'blended turn complete');
  const call = h.model.calls[0]!, material = JSON.stringify(call.messages);
  assert.match(material, /SHARED-CHART-A-6721/); assert.match(material, /SHARED-SPECS-B-3827/); assert.match(material, /QUOTED-CHART-CAPTION-2851/);
  assert.doesNotMatch(material, /UNSHARED-C-NEVER-READ-9416/);
  const originalImages = call.messages.flatMap(message => message.content).filter(block => block.type === 'image'); assert.equal(originalImages.length, 1);
  const journal = await h.host.sessionQuery.readSurface(page.sessionId as SessionId), facts = browserFacts(journal.events);
  assert.deepEqual(facts.at(-1)?.sources.map(source => source.id), [scope.tabId, 'B']); assert.equal(facts.at(-1)?.inputScope, undefined);
  assert.ok(journal.events.some(event => event.type === 'user/message' && event.data.source.kind === 'user' && event.data.content.some(block => block.type === 'image')));
  assert.equal(page.element('messages').querySelectorAll('.page-sources .source-card').length, 2);
  const readCount = h.native.requests.filter(request => request.method === 'context/read').length;
  h.native.navigate(scope.tabId, { text: 'LATER-A-NOT-FOR-RETRY-7392' });
  await page.wait(() => !page.sharingPending && !page.button('add-pages').disabled, 'new live document ready');
  await page.wait(() => !page.element('messages').querySelector<HTMLButtonElement>('.retry-answer')!.disabled, 'retry enabled');
  page.element('messages').querySelector<HTMLButtonElement>('.retry-answer')!.click();
  await page.wait(() => h.model.calls.length === 2 && page.rows('assistant').includes('fixture-answer-2') && page.button('stop').hidden, 'image regeneration');
  assert.equal(h.native.requests.filter(request => request.method === 'context/read').length, readCount, 'retry reuses the frozen material');
  assert.doesNotMatch(JSON.stringify(h.model.calls[1]!.messages), /LATER-A-NOT-FOR-RETRY-7392/);
  const repeated = h.model.calls[1]!.messages.findLast(message => message.content.some(block => block.type === 'image'))!;
  assert.deepEqual(repeated.content.filter(block => block.type === 'image'), originalImages, 'new retry input keeps the same official attachment reference');
});

test('image upload cannot admit a prompt into another tab conversation after its selected source changes', { timeout: 30_000 }, async t => {
  const h = await setup(t, {}, true), scope = await h.native.open('image-upload-tab');
  const arrived = Promise.withResolvers<void>(), resume = Promise.withResolvers<void>(); t.after(() => resume.resolve());
  const page = await h.open(scope.token, undefined, undefined, async request => {
    if (new URL(request.url).pathname === '/bridge/api/session/uploadFileBinary') { arrived.resolve(); await resume.promise; }
  });
  const oldId = page.sessionId;
  pasteFixtureImage(page); await page.wait(() => page.element('image-items').children.length === 1 && !page.button('send').disabled, 'old image draft');
  page.button('send').click(); await arrived.promise;
  const other = h.native.addTab({ tabId: 'unrelated-new', text: 'NEW-CID-MATERIAL-NEVER-READ-4206', activate: true });
  await page.wait(() => !!page.sessionId && page.sessionId !== oldId && !page.sharingPending, 'independent new tab');
  resume.resolve();
  h.native.activate(scope.tabId);
  await page.wait(() => page.sessionId === oldId && page.button('stop').hidden && page.element('image-items').children.length === 1
    && !page.button('send').disabled, 'old prompt has settled and retained image is sendable again', true);
  assert.equal(h.model.calls.length, 0);
  assert.equal(h.native.requests.some(request => request.method === 'context/read' && request.payload.document.tabId === other.tabId), false);
});

test('image-only question on unshared A uses only shared background B; revoking all shares reads nothing new', { timeout: 40_000 }, async t => {
  const h = await setup(t, {}, true), scope = await h.native.open('image-background');
  scope.surface.text = 'UNSHARED-A-NOT-IMAGE-CONTEXT-1937'; const page = await h.open(scope.token);
  h.native.addTab({ tabId: 'B', text: 'SHARED-B-CHART-UNITS-6719', creation: { kind: 'user-link', userInitiated: true, sourceTabId: scope.tabId } });
  await page.wait(() => !page.sharingPending && page.element('shared-count').textContent?.includes('2') === true, 'both shared');
  page.toggleCurrentSharing(); await page.wait(() => !page.sharingPending && page.currentPage.startsWith('未共享：'), 'A explicitly unshared');
  pasteFixtureImage(page); await page.wait(() => page.element('image-items').children.length === 1 && !page.button('send').disabled, 'image ready');
  assert.equal(page.input.value, ''); page.button('send').click();
  await page.wait(() => h.model.calls.length === 1 && page.rows('assistant').includes('fixture-answer-1') && page.button('stop').hidden, 'image-only sent');
  assert.match(JSON.stringify(h.model.calls[0]!.messages), /SHARED-B-CHART-UNITS-6719/); assert.doesNotMatch(JSON.stringify(h.model.calls[0]!.messages), /UNSHARED-A-NOT-IMAGE-CONTEXT-1937/);
  const facts = browserFacts((await h.host.sessionQuery.readSurface(page.sessionId as SessionId)).events);
  assert.deepEqual(facts.at(-1)?.messagePage, { tabId: scope.tabId, shared: false, readable: true }); assert.deepEqual(facts.at(-1)?.sources.map(source => source.id), ['B']);
  page.button('remove-single').click(); await page.wait(() => !page.sharingPending && page.element('shared-page').hidden, 'all shares removed');
  h.native.navigate('B', { text: 'REVOKED-B-NEW-MATERIAL-8206' });
  const reads = h.native.requests.filter(request => request.method === 'context/read').length;
  pasteFixtureImage(page); await page.wait(() => page.element('image-items').children.length === 1 && !page.button('send').disabled, 'next image ready'); page.button('send').click();
  await page.wait(() => h.model.calls.length === 2 && page.rows('assistant').includes('fixture-answer-2') && page.button('stop').hidden, 'unshared image sent');
  assert.equal(h.native.requests.filter(request => request.method === 'context/read').length, reads);
  assert.doesNotMatch(JSON.stringify(h.model.calls[1]!.messages), /REVOKED-B-NEW-MATERIAL-8206/);
  assert.deepEqual(browserFacts((await h.host.sessionQuery.readSurface(page.sessionId as SessionId)).events).at(-1)?.sources, []);
});

test('image turn keeps its authorized image when a changing shared document cannot be read', { timeout: 30_000 }, async t => {
  const h = await setup(t, {}, true), scope = await h.native.open('image-revocation'), page = await h.open(scope.token);
  const read = h.native.pauseNextRead(scope.tabId); t.after(() => read.resume());
  pasteFixtureImage(page); await page.wait(() => page.element('image-items').children.length === 1 && !page.button('send').disabled, 'image ready'); page.button('send').click();
  await read.entered;
  h.native.navigate(scope.tabId, { text: 'RACED-PAGE-MUST-NOT-ENTER-9184' }); read.resume();
  await page.wait(async () => {
    using log = await h.host.sessionQuery.observeSession(page.sessionId as SessionId, { projectionMode: 'none' });
    return log.events.some(event => event.type === 'turn/end');
  }, 'image turn completes without the changed webpage', true);
  assert.equal(h.model.calls.length, 1);
  using log = await h.host.sessionQuery.observeSession(page.sessionId as SessionId, { projectionMode: 'none' });
  assert.equal(log.events.findLast(event => event.type === 'turn/end')?.data.reason.kind, 'completed');
  const changed = browserFacts(log.events).at(-1)!;
  assert.equal(changed.preparationError, 'scope-changed'); assert.deepEqual(changed.sources, []);
  assert.equal(changed.capabilities.pageActions, false);
  assert.ok(h.model.calls[0]!.messages.some(message => message.content.some(block => block.type === 'image')));
  assert.ok(log.events.some(event => (event.type === 'user/message' ? [event.data] : event.type === 'agent/inbox/spliced' ? event.data.inserted : [])
    .some(message => message.source.kind === 'user' && message.content.some(block => block.type === 'image'))));
  assert.equal(browserFacts(log.events).some(fact => fact.sources.some(source => source.text.includes('RACED-PAGE'))), false);
});

test('native picker keeps unavailable capture discoverable without admitting a capture request', { timeout: 30_000 }, async t => {
  const h = await setup(t); const scope = await h.native.open('capture-discovery');
  const page = await h.open(scope.token); page.button('add-pages').click();
  assert.equal(page.element('page-picker').hidden, false);
  assert.equal(page.button('capture-region').hidden, false);
  assert.equal(page.button('capture-region').disabled, true);
  assert.match(page.button('capture-region').title, /当前页面暂不可框选/);
  page.button('capture-region').click();
  assert.equal(h.native.requests.filter(row => row.method.startsWith('context/capture-')).length, 0);
  page.button('picker-more').click();
  assert.equal(page.element('picker-actions').hidden, true);
  page.button('picker-back').click();
  assert.equal(page.element('picker-actions').hidden, false);
  assert.equal(page.button('capture-region').hidden, false);
});

test('native picker enables confirmed pixel capture and preserves new-chat behavior', { timeout: 30_000 }, async t => {
  const h = await setup(t, { captureReply() { assert.fail('opening a menu must not start a capture'); } });
  const scope = await h.native.open('capture-available'); const page = await h.open(scope.token);
  const before = page.sessionId; page.button('add-pages').click();
  assert.equal(page.button('capture-region').hidden, false);
  assert.equal(page.button('capture-region').disabled, false);
  page.button('new').click();
  await page.wait(() => page.sessionId !== before && !page.button('new').disabled, 'new chat from the same picker');
  assert.equal(h.model.calls.length, 0);
});

test('pending native tab identity releases the old model binding and cannot change its route', { timeout: 30_000 }, async t => {
  const h = await setup(t); const scope = await h.native.open('model-pending-tab'); const page = await h.open(scope.token);
  await page.wait(() => !page.button('model-toggle').disabled && page.element('model-toggle').textContent?.includes('TEST ONLY') === true, 'model active on known tab');
  page.button('model-toggle').click(); assert.equal(page.element('model-picker').hidden, false);
  const id = page.sessionId;
  h.native.addTab({ tabId: 'model-unknown-origin', creation: { kind: 'pending', userInitiated: null }, activate: true });
  await page.wait(() => !page.sessionId && page.button('model-toggle').disabled, 'unbound native selection has no active model control');
  assert.equal(page.element('model-picker').hidden, true);
  page.button('model-toggle').click(); assert.equal(page.element('model-picker').hidden, true);
  h.native.activate(scope.tabId);
  await page.wait(() => page.sessionId === id && !page.button('model-toggle').disabled, 'known tab restores its own official binding');
});

test('quoted selection: preview, submit, official durability and shared-page background', { timeout: 30_000 }, async t => {
  const h = await setup(t); const scope = await h.native.open('quote-surface');
  const page = await h.open(scope.token); const id = page.sessionId;
  h.native.selectText(scope.tabId, 'QUOTED-MATERIAL-中文 <script>not executable</script>');
  page.edit('解释这段话'); h.native.offerSelection(scope.tabId);
  await page.wait(() => !page.element('quote-preview').hidden && !page.button('send').disabled, 'selection preview');
  assert.equal(page.input.value, '解释这段话');
  assert.ok(page.element('quote-text').textContent?.includes('QUOTED-MATERIAL'));
  assert.equal(page.element('quote-preview').querySelector('script'), null);
  assert.equal(h.native.requests.filter(row => row.method === 'context/read').length, 0);
  const beforePins = h.native.requests.filter(row => row.method === 'context/pins').length;
  page.button('send').click();
  await page.wait(() => h.model.calls.length === 1 && page.rows('assistant').includes('fixture-answer-1') && page.element('quote-preview').hidden, 'quoted turn completion');
  const prompt = h.model.calls[0]!.messages.findLast(row => row.source?.kind === 'user')!;
  const text = prompt.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('');
  assert.equal(quotedQuestion(text).selections[0]?.text, 'QUOTED-MATERIAL-中文 <script>not executable</script>');
  assert.equal(h.native.requests.filter(row => row.method === 'context/read').length, 1, 'the explicitly shared page supplies quote context');
  const readingGrants = h.native.requests.filter(row => row.method === 'context/pins').slice(beforePins);
  assert.ok(readingGrants.length > 0, 'whole-page reads require a fresh native grant');
  assert.ok(readingGrants.every(row => JSON.stringify(row.payload).includes(scope.tabId)));
  assert.deepEqual((await h.native.browser.state(scope.id)).sharedTabs.map(tab => tab.tabId), [scope.tabId], 'submitting the quote does not widen the shared collection');
  const allText = JSON.stringify(h.model.calls[0]!.messages);
  assert.ok(allText.includes(`CONTROLLED-PAGE-${scope.tabId}`));
  const events = await h.host.sessionQuery.readSurface(id as SessionId);
  assert.ok(events.events.some(event => event.type === 'user/message' && event.data.source.kind === 'user'
    && event.data.content.some(block => block.type === 'text' && block.text === text)));
  assert.equal(page.element('messages').textContent?.includes('aegis.quoted-selection.v1'), false, 'wire metadata stays out of the chat bubble');
});

test('a short quote keeps prior conversation and full shared context; manual unshare only revokes new reads', { timeout: 40_000 }, async t => {
  const h = await setup(t), scope = await h.native.open('quote-context-history');
  scope.surface.text = 'POLICY-SOURCE-7916：旧错误示例说“所有报销无需审批”；最终规则是超过500元须主管审批，任何金额均不得自动付款。';
  const page = await h.open(scope.token), id = page.sessionId;
  page.edit('记住当前任务编号TASK-PINE-5712，先总结这份政策的最终要求'); await page.wait(() => !page.button('send').disabled, 'first contextual question ready to send'); page.button('send').click();
  await page.wait(() => page.rows('assistant').includes('fixture-answer-1') && page.button('stop').hidden, 'first contextual turn');
  h.native.addTab({ tabId: 'unshared-other', text: 'FOREIGN-PAGE-NOT-FOR-QUOTE-6821' });
  h.native.selectText(scope.tabId, '所有报销无需审批'); h.native.offerSelection(scope.tabId);
  await page.wait(() => !page.element('quote-preview').hidden && !page.button('send').disabled, 'short quote ready');
  assert.equal(page.input.value, ''); assert.equal(page.element('quote-scope').hidden, true);
  page.button('send').click();
  await page.wait(() => page.rows('assistant').includes('fixture-answer-2') && page.button('stop').hidden, 'quote default request answered in same chat');
  assert.equal(page.sessionId, id); assert.equal(h.model.calls.length, 2);
  const messages = h.model.calls[1]!.messages, material = JSON.stringify(messages);
  assert.match(material, /TASK-PINE-5712/); assert.match(material, /fixture-answer-1/); assert.match(material, /POLICY-SOURCE-7916/);
  assert.match(material, /最终规则是超过500元须主管审批/); assert.doesNotMatch(material, /FOREIGN-PAGE-NOT-FOR-QUOTE-6821/);
  const submitted = messages.findLast(message => message.source?.kind === 'user')!;
  assert.doesNotMatch(JSON.stringify(submitted.content), /本轮只使用引用内容|不读取整页/);
  assert.equal(h.native.requests.filter(request => request.method === 'context/read').length, 2);
  assert.deepEqual(browserFacts((await h.host.sessionQuery.readSurface(id as SessionId)).events).at(-1)?.sources.map(source => source.id), [scope.tabId]);

  h.native.navigate(scope.tabId, { text: 'REVOKED-NEW-POLICY-NEVER-READ-5937' });
  await page.wait(() => !page.sharingPending && !page.button('add-pages').disabled, 'navigated quote source');
  h.native.selectText(scope.tabId, '另一个很短的引用'); h.native.offerSelection(scope.tabId);
  await page.wait(() => !page.element('quote-preview').hidden && !page.button('send').disabled, 'later quote prepared');
  page.toggleCurrentSharing(); await page.wait(() => !page.sharingPending && page.currentPage.startsWith('未共享：'), 'manual unshare after quote');
  page.edit('沿用刚才的任务，解释引用；不要把历史资料当成当前页面'); await page.wait(() => !page.button('send').disabled, 'unshared contextual question ready to send'); page.button('send').click();
  await page.wait(() => page.rows('assistant').includes('fixture-answer-3') && page.button('stop').hidden, 'unshared contextual quote complete');
  const last = JSON.stringify(h.model.calls[2]!.messages);
  assert.match(last, /TASK-PINE-5712/); assert.match(last, /fixture-answer-1/);
  assert.doesNotMatch(last, /REVOKED-NEW-POLICY-NEVER-READ-5937|FOREIGN-PAGE-NOT-FOR-QUOTE-6821/);
  assert.equal(h.native.requests.filter(request => request.method === 'context/read').length, 2, 'quote metadata does not override later page revocation');
  assert.deepEqual(browserFacts((await h.host.sessionQuery.readSurface(id as SessionId)).events).at(-1)?.sources, []);
});

test('quote is persisted by official Inbox admission before pre-step can run', { timeout: 30_000 }, async t => {
  const h = await setup(t); const gate = Promise.withResolvers<void>(); const entered = Promise.withResolvers<void>();
  h.host.on('agent/created', ({ agent }) => {
    agent.ctx.on('agent/pre-step', async (_step, next) => { entered.resolve(); await gate.promise; return next(); });
    return undefined;
  });
  const scope = await h.native.open('quote-admission'); const page = await h.open(scope.token);
  h.native.selectText(scope.tabId, 'DURABLE-BEFORE-PRE-STEP-2718');
  h.native.offerSelection(scope.tabId); await page.wait(() => !page.element('quote-preview').hidden && !page.button('send').disabled, 'prepared quote');
  page.edit('解释'); await page.wait(() => !page.button('send').disabled, 'durable quote question ready to send'); page.button('send').click(); await entered.promise;
  try {
    await page.wait(async () => {
      const root = join(h.dataRoot, 'sessions'); const files = await readdir(root, { recursive: true });
      for (const file of files) if (file.includes(page.sessionId) && file.endsWith('session.v4.jsonl')) {
        if ((await readFile(join(root, file), 'utf8')).includes('DURABLE-BEFORE-PRE-STEP-2718')) return true;
      }
      return false;
    }, 'official durable quote while pre-step is blocked');
    assert.equal(h.model.calls.length, 0);
  } finally { gate.resolve(); }
  await page.wait(() => page.rows('assistant').includes('fixture-answer-1'), 'release official turn');
});

test('older native capability hides selection entry and refuses capture without unknown RPC', { timeout: 30_000 }, async t => {
  const h = await setup(t, { selectionSupported: false }); const scope = await h.native.open('quote-old-native'); const page = await h.open(scope.token);
  assert.equal(page.element('page-picker').querySelector('#quote-selection'), null);
  const state = await h.native.browser.state(scope.id);
  await assert.rejects(h.native.browser.captureSelection(scope.id, page.sessionId, state.selectionKey!), /unsupported-page/);
  assert.equal(h.native.requests.filter(row => row.method === 'context/selection').length, 0);
});

test('navigation during selection capture rejects stale document without adding a quote', { timeout: 30_000 }, async t => {
  const h = await setup(t); const scope = await h.native.open('quote-nav-race'); const page = await h.open(scope.token);
  h.native.selectText(scope.tabId, 'STALE-QUOTE'); const gate = h.native.pauseNextSelection();
  page.edit('keep question'); h.native.offerSelection(scope.tabId); await gate.entered;
  h.native.navigate(scope.tabId, { url: 'https://example.test/changed', title: 'changed' }); gate.resume();
  await page.wait(() => page.element('status').classList.contains('error'), 'stale quote error', true);
  assert.equal(page.element('quote-preview').hidden, true); assert.equal(page.input.value, 'keep question');
  assert.equal(h.native.requests.filter(row => row.method === 'context/read').length, 0);
});

test('removing one quote does not cancel a different incoming quote or resurrect the removed one', { timeout: 30_000 }, async t => {
  const h = await setup(t); const scope = await h.native.open('quote-remove'); const page = await h.open(scope.token);
  h.native.selectText(scope.tabId, 'first quote'); h.native.offerSelection(scope.tabId);
  await page.wait(() => !page.element('quote-preview').hidden && !page.button('send').disabled, 'first quote');
  const gate = h.native.pauseNextSelection(); h.native.selectText(scope.tabId, 'late quote');
  h.native.offerSelection(scope.tabId); await gate.entered;
  page.button('remove-quote').click(); gate.resume();
  await page.wait(() => page.element('quote-text')?.textContent === 'late quote' && !page.button('send').disabled, 'second quote independently arrives');
  assert.equal(page.element('quote-items').children.length, 1);
  page.edit('普通问题'); await page.wait(() => !page.button('send').disabled, 'question after quote removal ready to send'); page.button('send').click();
  await page.wait(() => h.model.calls.length === 1 && page.rows('assistant').includes('fixture-answer-1'), 'ordinary question after removal');
  assert.ok(JSON.stringify(h.model.calls[0]!.messages).includes('late quote'));
  assert.ok(!JSON.stringify(h.model.calls[0]!.messages).includes('first quote'));
});

test('quote draft survives session switching and navigation with its original source', { timeout: 30_000 }, async t => {
  const h = await setup(t); const scope = await h.native.open('quote-switch'); const page = await h.open(scope.token); const id = page.sessionId;
  h.native.selectText(scope.tabId, 'original selected text'); h.native.offerSelection(scope.tabId);
  await page.wait(() => !page.element('quote-preview').hidden && !page.button('send').disabled, 'original quote');
  page.edit('question A');
  const b = h.native.addTab({ activate: true, title: 'unrelated B' });
  await page.wait(() => page.sessionId !== id && !page.input.disabled, 'independent B');
  assert.equal(page.element('quote-preview').hidden, true); page.edit('question B');
  h.native.activate(scope.tabId);
  await page.wait(() => page.sessionId === id && page.input.value === 'question A' && !page.element('quote-preview').hidden, 'A quote restored');
  const originalTitle = page.element('quote-title').title;
  h.native.navigate(scope.tabId, { title: 'new document', url: 'https://example.test/new', text: 'NEW-PAGE-NOT-REQUESTED' });
  await page.wait(() => page.element('shared-single').title.includes('new document'), 'navigation metadata');
  assert.equal(page.element('quote-title').title, originalTitle);
  await page.wait(() => !page.button('send').disabled, 'navigated quote ready to send');
  page.button('send').click();
  await page.wait(() => h.model.calls.length === 1 && page.rows('assistant').includes('fixture-answer-1'), 'static quote after navigation');
  const text = h.model.calls[0]!.messages.findLast(row => row.source?.kind === 'user')!.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('');
  assert.equal(quotedQuestion(text).selections[0]?.document.url, `https://example.test/${scope.tabId}`);
  assert.deepEqual(h.native.requests.filter(row => row.method === 'context/read').map(row => row.payload.document.tabId), [scope.tabId]);
  const sources = browserFacts((await h.host.sessionQuery.readSurface(id as SessionId)).events).at(-1)!.sources;
  assert.equal(sources[0]?.url, 'https://example.test/new'); assert.equal(sources[0]?.text, 'NEW-PAGE-NOT-REQUESTED');
  assert.notEqual(sources[0]?.documentId, quotedQuestion(text).selections[0]?.document.documentId, 'newly shared context never rewrites the older quote snapshot');
  h.native.activate(b.tabId); await page.wait(() => page.input.value === 'question B', 'B untouched');
});

test('menu quotes accumulate, can be removed separately and send with an empty question', { timeout: 30_000 }, async t => {
  const h = await setup(t); const scope = await h.native.open('quote-multiple'); const page = await h.open(scope.token);
  for (const text of ['first distinct material', 'middle removable material', 'last distinct material']) {
    h.native.selectText(scope.tabId, text); h.native.offerSelection(scope.tabId);
    await page.wait(() => page.element('quote-items').textContent?.includes(text) && !page.button('send').disabled, `quote added: ${text}`);
  }
  assert.equal(page.input.value, ''); assert.equal(page.element('quote-items').children.length, 3);
  page.button('remove-quote-1').click();
  assert.equal(page.element('quote-items').children.length, 2); assert.equal(page.input.value, '');
  h.native.emitChanged(3); await nextTask();
  await page.wait(() => !page.button('send').disabled, 'remaining quotes ready to send');
  page.button('send').click();
  await page.wait(() => page.rows('assistant').includes('fixture-answer-1'), 'quote-only completed response');
  const prompt = h.model.calls[0]!.messages.findLast(row => row.source?.kind === 'user')!;
  const text = prompt.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('');
  assert.deepEqual(quotedQuestion(text).selections.map(quote => quote.text), ['first distinct material', 'last distinct material']);
  assert.equal(quotedQuestion(text).question, '');
  assert.deepEqual(h.native.requests.filter(row => row.method === 'context/read').map(row => row.payload.document.tabId), [scope.tabId]);
  assert.equal(page.element('quote-preview').hidden, true);
  assert.equal(page.element('messages').querySelectorAll('.sent-quote').length, 2);
});

test('menu capture before the first sidebar opens binds to its official conversation', { timeout: 30_000 }, async t => {
  const h = await setup(t); const scope = await h.native.open('quote-cold');
  h.native.selectText(scope.tabId, 'captured before Client exists'); h.native.offerSelection(scope.tabId);
  const page = await h.open(scope.token);
  await page.wait(() => page.element('quote-text')?.textContent === 'captured before Client exists' && !page.button('send').disabled, 'cold quote delivered');
  assert.equal(page.input.value, '');
  page.button('send').click(); await page.wait(() => page.rows('assistant').includes('fixture-answer-1'), 'cold quote completion');
  assert.deepEqual(h.native.requests.filter(row => row.method === 'context/read').map(row => row.payload.document.tabId), [scope.tabId]);
});

test('ack loss before native commit retries without a new version or duplicate quote', { timeout: 30_000 }, async t => {
  const h = await setup(t); const scope = await h.native.open('quote-ack'); const page = await h.open(scope.token);
  h.native.failNextQuoteAck(); h.native.selectText(scope.tabId, 'exactly once visible'); h.native.offerSelection(scope.tabId);
  await page.wait(() => h.native.requests.filter(row => row.method === 'context/ack-selection').length >= 2, 'bounded ack retry');
  await page.wait(() => !page.button('send').disabled, 'delivery settled');
  assert.equal(page.element('quote-items').children.length, 1);
  const firstAck = h.native.requests.findIndex(row => row.method === 'context/ack-selection');
  assert.equal(h.native.requests.slice(firstAck).filter(row => row.method === 'context/selection').length, 0, 'ack retries do not recapture material or re-share');
  assert.deepEqual((await h.native.browser.state(scope.id)).pendingSelectionIds, []);
  page.button('remove-quote').click(); h.native.emitChanged(2); await nextTask(); await nextTask();
  assert.equal(page.element('quote-preview').hidden, true); assert.equal(page.button('send').disabled, true);
});

test('lost acknowledgement response after native commit leaves one removable quote', { timeout: 30_000 }, async t => {
  const h = await setup(t); const scope = await h.native.open('quote-ack-reply'); let intercepted = false;
  const page = await h.open(scope.token, undefined, undefined, async request => {
    if (new URL(request.url).pathname !== '/bridge/browser/selection-ack' || intercepted) return;
    intercepted = true; const headers = new Headers(request.headers); headers.set('origin', h.app.origin);
    const response = await fetch(request.clone(), { headers }); assert.equal(response.status, 200);
    return Response.json({ error: 'controlled lost acknowledgement response' }, { status: 503 });
  });
  h.native.selectText(scope.tabId, 'already committed once'); h.native.offerSelection(scope.tabId);
  await page.wait(() => intercepted && !page.element('quote-preview').hidden && !page.button('send').disabled, 'quote with lost receipt');
  h.native.emitChanged(3); await nextTask(); await nextTask();
  assert.equal(page.element('quote-items').children.length, 1);
  assert.deepEqual((await h.native.browser.state(scope.id)).pendingSelectionIds, []);
  page.button('remove-quote').click();
  assert.equal(page.element('quote-preview').hidden, true);
});

test('terminal capture failure is reported and retires even when its first acknowledgement fails', { timeout: 30_000 }, async t => {
  const h = await setup(t); const scope = await h.native.open('quote-terminal'); const page = await h.open(scope.token);
  h.native.failNextQuoteAck(); h.native.selectText(scope.tabId, 'x'.repeat(8001)); h.native.offerSelection(scope.tabId);
  await page.wait(() => h.native.requests.filter(row => row.method === 'context/ack-selection').length >= 2, 'terminal error acknowledgement retry', true);
  await page.wait(() => page.element('status').textContent?.includes('8,000'), 'visible oversize explanation', true);
  assert.equal(page.element('quote-preview').hidden, true);
  assert.deepEqual((await h.native.browser.state(scope.id)).pendingSelectionIds, []);
});

test('storage quota does not lose in-view quotes or prevent a quote-only official send', { timeout: 30_000 }, async t => {
  const h = await setup(t); const scope = await h.native.open('quote-storage');
  const page = await h.open(scope.token, undefined, undefined, undefined, true);
  const material = '  第一段原文\n\n第二段\t原文  ';
  h.native.selectText(scope.tabId, material); h.native.offerSelection(scope.tabId);
  await page.wait(() => !page.element('quote-preview').hidden && !page.button('send').disabled, 'memory-backed preview');
  page.button('send').click(); await page.wait(() => page.rows('assistant').includes('fixture-answer-1'), 'quota-independent send');
  const text = h.model.calls[0]!.messages.findLast(row => row.source?.kind === 'user')!.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('');
  assert.equal(quotedQuestion(text).selections[0]?.text, material);
  assert.equal(h.native.requests.filter(row => row.method === 'context/read').length, 1);
});

test('a fresh quote automatically shares its source, keeps the question and does not undo a later removal', { timeout: 30_000 }, async t => {
  const h = await setup(t); const scope = await h.native.open('quote-auto-share'); const page = await h.open(scope.token);
  page.toggleCurrentSharing(); await page.wait(() => page.element('shared-summary').textContent?.includes('未共享') && !page.sharingPending, 'source initially unshared');
  page.edit('解释这个片段'); h.native.failNextQuoteAck();
  h.native.selectText(scope.tabId, 'fresh quote source material'); h.native.offerSelection(scope.tabId);
  await page.wait(() => !page.element('quote-preview').hidden && !page.element('shared-single').hidden && !page.button('send').disabled, 'source auto shared');
  assert.equal(page.input.value, '解释这个片段');
  assert.equal((await h.native.browser.state(scope.id)).enabled, true);
  page.toggleCurrentSharing(); await page.wait(() => page.element('shared-summary').textContent?.includes('未共享') && !page.sharingPending, 'manual source denial');
  await page.wait(() => h.native.requests.filter(row => row.method === 'context/ack-selection').length >= 2, 'ack retried after denial');
  assert.equal((await h.native.browser.state(scope.id)).enabled, false);
  assert.equal(page.element('quote-preview').hidden, false);
  page.button('send').click(); await page.wait(() => page.rows('assistant').includes('fixture-answer-1'), 'quote sends after manual unshare');
  assert.equal(h.native.requests.filter(row => row.method === 'context/read').length, 0);
});

test('a quote waits for an earlier manual sharing receipt and then applies its newer source gesture', { timeout: 30_000 }, async t => {
  const h = await setup(t); const scope = await h.native.open('quote-sharing-busy'); const page = await h.open(scope.token);
  const gate = h.native.pauseNextShare(); page.toggleCurrentSharing(); await gate.entered;
  h.native.selectText(scope.tabId, 'newer user quote'); h.native.offerSelection(scope.tabId); gate.resume();
  await page.wait(() => !page.element('quote-preview').hidden && !page.element('shared-single').hidden && !page.button('send').disabled, 'newer quote source admitted');
  assert.equal((await h.native.browser.state(scope.id)).enabled, true);
  assert.ok(page.element('quote-text').textContent?.includes('newer user quote'));
});

test('a newer manual cancellation wins over a delayed first quote from another view', { timeout: 30_000 }, async t => {
  const h = await setup(t); const scope = await h.native.open('quote-late-first'); const page = await h.open(scope.token);
  const state = await h.native.browser.state(scope.id); const gate = h.native.pauseNextSelection();
  h.native.selectText(scope.tabId, 'late quote should remain usable'); h.native.offerSelection(scope.tabId); await gate.entered;
  await h.native.browser.share(scope.id, state.sessionId!, scope.tabId, false, state.selectionKey!);
  await page.wait(() => page.element('shared-summary').textContent?.includes('未共享'), 'newer manual choice reflected');
  gate.resume();
  await page.wait(() => !page.element('quote-preview').hidden && !page.button('send').disabled, 'late quote still added');
  assert.equal((await h.native.browser.state(scope.id)).enabled, false, 'late first delivery must not reopen a newer manual denial');
  assert.ok(page.element('shared-summary').textContent?.includes('未共享'));
  page.button('send').click(); await page.wait(() => page.rows('assistant').includes('fixture-answer-1'), 'quote sends without overriding denial');
  assert.equal(h.native.requests.filter(row => row.method === 'context/read').length, 0);
});

test('v1 first quote delivery preserves a prior Native denial and sends only the selected text', {timeout:30_000}, async t => {
  const h=await setup(t,{quoteSharingVersion:1});
  const scope=await h.native.open('quote-native-early-denial');
  const state=await h.native.browser.state(scope.id);
  h.native.selectText(scope.tabId,'这段只是静态引用，不同意重新共享整页');
  h.native.offerSelection(scope.tabId);
  assert.equal(h.native.requests.some(row=>row.method==='context/selection'),false);
  await h.native.browser.share(scope.id,state.sessionId!,scope.tabId,false,state.selectionKey!);
  const page=await h.open(scope.token);
  await page.wait(()=>!page.element('quote-preview').hidden&&!page.button('send').disabled,'denied source quote remains editable');
  assert.equal((await h.native.browser.state(scope.id)).enabled,false);
  assert.ok(page.element('shared-summary').textContent?.includes('未共享'));
  page.edit('这段啥意思');page.button('send').click();
  await page.wait(()=>page.rows('assistant').includes('fixture-answer-1'),'official send after Native denial');
  assert.equal(h.native.requests.filter(row=>row.method==='context/read').length,0);
  const sent=h.model.calls[0]!.messages.findLast(row=>row.source?.kind==='user')!.content
    .flatMap(block=>block.type==='text'?[block.text]:[]).join('');
  assert.equal(quotedQuestion(sent).selections[0]?.text,'这段只是静态引用，不同意重新共享整页');
});

test('v1 a newer quote remains usable after the older UI cancellation committed but lost its receipt', {timeout:30_000}, async t => {
  const h=await setup(t,{quoteSharingVersion:1});
  const scope=await h.native.open('quote-ui-lost-manual-receipt');
  const page=await h.open(scope.token);page.edit('帮我解释一下');
  let captured=false;
  h.native.failNextPinsAck(()=>{
    h.native.selectText(scope.tabId,'这是在取消已完成之后重新选择的内容');
    h.native.offerSelection(scope.tabId);captured=true;
  });
  page.toggleCurrentSharing();
  await page.wait(()=>{
    const status=page.element('status'), failed=status.classList.contains('error');
    if(failed) assert.equal(status.textContent,'共享设置未能确认，请重试。','only the deliberately lost manual receipt may temporarily warn');
    return captured&&!page.sharingPending&&!page.element('quote-preview').hidden
      &&!page.element('shared-single').hidden&&!page.button('send').disabled&&!failed;
  },'new quote survives cancellation retry and clears the old warning',true);
  assert.equal(page.element('status').classList.contains('error'),false);
  assert.equal((await h.native.browser.state(scope.id)).enabled,true);
  assert.equal(page.input.value,'帮我解释一下');
  // The user can still withdraw the fresh page grant while keeping the text.
  page.toggleCurrentSharing();
  await page.wait(()=>!page.sharingPending&&page.element('shared-summary').textContent?.includes('未共享'),'new explicit cancellation');
  assert.ok(page.element('quote-text').textContent?.includes('取消已完成之后'));
  page.button('send').click();await page.wait(()=>page.rows('assistant').includes('fixture-answer-1'),'next send after cancellation and recovery');
  assert.equal(h.native.requests.filter(row=>row.method==='context/read').length,0);
});

test('a delayed quote capture retry cannot refresh away a newer manual cancellation', { timeout: 30_000 }, async t => {
  const h = await setup(t); const scope = await h.native.open('quote-late-retry'); const page = await h.open(scope.token);
  const state = await h.native.browser.state(scope.id); const gate = h.native.pauseNextSelection(); h.native.failNextSelection();
  h.native.selectText(scope.tabId, 'retried quote remains useful'); h.native.offerSelection(scope.tabId); await gate.entered;
  await h.native.browser.share(scope.id, state.sessionId!, scope.tabId, false, state.selectionKey!);
  await page.wait(() => page.element('shared-summary').textContent?.includes('未共享'), 'manual cancellation before failure'); gate.resume();
  await page.wait(() => !page.element('quote-preview').hidden && !page.button('send').disabled, 'quote recovered after transient failure', true);
  assert.equal((await h.native.browser.state(scope.id)).enabled, false, 'retry must preserve the first gesture fence');
  assert.ok(h.native.requests.filter(row => row.method === 'context/selection').length > 1);
  assert.ok(page.element('quote-text').textContent?.includes('retried quote remains useful'));
});

test('source navigation during auto-sharing keeps the quote without sharing the replacement document', { timeout: 30_000 }, async t => {
  const h = await setup(t); const scope = await h.native.open('quote-auto-nav'); const page = await h.open(scope.token);
  page.toggleCurrentSharing(); await page.wait(() => page.element('shared-summary').textContent?.includes('未共享') && !page.sharingPending, 'unshared source');
  const gate = h.native.pauseNextShare(); h.native.selectText(scope.tabId, 'original quoted content'); h.native.offerSelection(scope.tabId);
  await gate.entered; h.native.navigate(scope.tabId, { url: 'https://example.test/other-page', text: 'REPLACEMENT-NOT-REQUESTED' }); gate.resume();
  await page.wait(() => page.element('status').textContent?.includes('共享未能确认') && !page.button('send').disabled, 'visible source failure', true);
  assert.equal((await h.native.browser.state(scope.id)).enabled, false);
  assert.ok(page.element('quote-text').textContent?.includes('original quoted content'));
  page.button('send').click(); await page.wait(() => page.rows('assistant').includes('fixture-answer-1'), 'static quote remains usable');
  assert.equal(h.native.requests.filter(row => row.method === 'context/read').length, 0);
  assert.ok(!JSON.stringify(h.model.calls[0]!.messages).includes('REPLACEMENT-NOT-REQUESTED'));
});

test('a full shared set preserves all ten sources and the quote while reporting the source limit', { timeout: 30_000 }, async t => {
  const h = await setup(t); const scope = await h.native.open('quote-auto-limit'); const page = await h.open(scope.token);
  let state = await h.native.browser.state(scope.id); const sid = state.sessionId!; const key = state.selectionKey!;
  await h.native.browser.share(scope.id, sid, scope.tabId, false, key);
  const expected: string[] = [];
  for (let index = 0; index < 10; index++) {
    const tab = h.native.addTab({ activate: false }); expected.push(tab.tabId);
    state = await h.native.browser.share(scope.id, sid, tab.tabId, true, key);
  }
  await page.wait(() => page.element('shared-summary').textContent?.includes('10'), 'ten shared sources');
  h.native.selectText(scope.tabId, 'quote with no room to auto share'); h.native.offerSelection(scope.tabId);
  await page.wait(() => page.element('status').textContent?.includes('最多共享 10') && !page.button('send').disabled, 'source limit explanation', true);
  state = await h.native.browser.state(scope.id);
  assert.deepEqual(state.sharedTabs.map(tab => tab.tabId).sort(), expected.sort()); assert.equal(state.enabled, false);
  assert.equal(page.element('quote-preview').hidden, false);
  page.button('send').click(); await page.wait(() => page.rows('assistant').includes('fixture-answer-1'), 'quote-only send at share limit');
  assert.deepEqual(h.native.requests.filter(row => row.method === 'context/read').map(row => row.payload.document.tabId).sort(), expected.sort(), 'full shared collection is read without authorizing the unshared quote source');
});

test('HTTP views are paired to native capabilities and cannot request another window or upload snapshots', { timeout: 30_000 }, async t => {
  const h = await setup(t);
  const a = await h.native.open('surface-A', 'window-A');
  const b = await h.native.open('surface-B', 'window-B');
  assert.equal((await (await h.call(a.token, '/boot')).json()).browser.connected, true);
  assert.equal((await (await h.call(h.token, '/boot')).json()).browser.connected, false);
  const aView = (await (await h.call(a.token, '/bridge/view/open', {})).json()).viewId;
  const plainView = (await (await h.call(h.token, '/bridge/view/open', {})).json()).viewId;
  const { sessionId } = await h.host!.sessionController.create({});
  const list = { type: 'client-request', rpcId: randomUUID(), method: 'session/list', payload: { args: { _request: {} } } };
  assert.equal((await h.call(a.token, '/bridge/api/session/list', list, aView)).status, 200);
  assert.equal((await h.call(h.token, '/bridge/api/session/list', { ...list, rpcId: randomUUID() }, plainView)).status, 200);
  assert.equal((await h.call(b.token, '/bridge/browser/state', { sessionId }, aView)).status, 410);
  assert.equal((await h.call(a.token, '/bridge/view/open', { surfaceId: b.id })).status, 400);
  assert.equal((await h.call(a.token, '/bridge/browser/state', { sessionId, windowId: 'window-B' }, aView)).status, 400);
  assert.equal((await h.call(a.token, '/bridge/browser/share', { sessionId, enabled: true, snapshot: { text: 'forged' } }, aView)).status, 400);
  const state = await (await h.call(a.token, '/bridge/browser/state', {}, aView)).json();
  assert.equal(state.document.windowId, 'window-A');
  assert.equal((await (await h.call(h.token, '/bridge/browser/state', {}, plainView)).json()).status, 'unavailable');
  assert.equal(h.native.requests.filter(request => request.method === 'context/read').length, 0, 'metadata and unpaired chat must not read pages');
  h.native.closeSurface(a.id);
  assert.equal((await h.call(a.token, '/boot')).status, 403);
  assert.equal((await h.call(b.token, '/bridge/view/heartbeat', {}, aView)).status, 410);
  assert.equal(h.model.calls.length, 0);

  // A second carrier owns an independent Native connection; the active app's
  // approval answerer must never be replaced by another HTTP bridge.
  const slowNative = createNativeFixture(), slowScope = await slowNative.open('slow-body-surface');
  const carrier = createAssistantHttpBridge(h.host!, { browser: slowNative.browser });
  let body!: ReadableStreamDefaultController<Uint8Array>;
  const stream = new ReadableStream<Uint8Array>({ start(controller) { body = controller; } });
  const request = new Request('http://127.0.0.1/bridge/view/open', { method: 'POST', headers: { 'content-type': 'application/json' },
    body: stream, duplex: 'half' } as RequestInit);
  try {
    assert.equal(slowNative.browser.hasSurface(slowScope.id), true);
    const opening = carrier.handle(request, slowScope.id);
    slowNative.closeSurface(slowScope.id);
    body.enqueue(new TextEncoder().encode('{}')); body.close();
    assert.equal((await opening).status, 410, 'revocation while body is pending must prevent a stale Peer from opening');
  } finally { await carrier.dispose(); await slowNative.close(); }
});

test('built app reads only its paired current page; unshare, navigation, reshare and reopening retain scope', { timeout: 40_000 }, async t => {
  const h = await setup(t);
  const scope = await h.native.open('current-page');
  let page = await h.open(scope.token);
  await page.wait(() => !page.sharingPending && !page.button('add-pages').disabled && page.currentPage?.startsWith('共享：'), 'default current-page metadata');
  const id = page.sessionId;
  page.edit('总结当前页'); await page.wait(() => !page.button('send').disabled, 'current-page question ready to send'); page.button('send').click();
  await page.wait(() => page.rows('assistant').includes('fixture-answer-1') && page.button('stop').hidden, 'native-backed first turn');
  assert.ok(JSON.stringify(h.model.calls[0]!.messages).includes(`CONTROLLED-PAGE-${scope.tabId}`));
  assert.equal(page.element('messages').querySelectorAll('.page-sources .source-card').length, 1);
  assert.equal(h.native.requests.filter(request => request.method === 'context/read').length, 1);
  const changing = h.native.pauseNextShare();
  t.after(() => { changing.resume(); });
  page.edit('共享切换中先保留这条草稿');
  page.toggleCurrentSharing();
  await changing.entered;
  assert.equal(page.button('send').disabled, true, 'sending must wait for the native sharing acknowledgement');
  page.input.dispatchEvent(new page.dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  assert.equal(h.model.calls.length, 1);
  assert.equal(page.input.value, '共享切换中先保留这条草稿');
  changing.resume();
  await page.wait(() => page.currentPage?.startsWith('未共享：') && !page.sharingPending && !page.button('add-pages').disabled, 'native revocation acknowledged');
  page.edit('普通聊天无需网页'); await page.wait(() => !page.button('send').disabled, 'unshared chat ready to send'); page.button('send').click();
  await page.wait(() => page.rows('assistant').includes('fixture-answer-2') && page.button('stop').hidden, 'ordinary chat after revocation');
  assert.equal(h.native.requests.filter(request => request.method === 'context/read').length, 1);
  h.native.navigate(scope.tabId, { documentId: 'document-after-navigation', url: 'https://example.test/new-page', title: '新页面', text: 'NATIVE-NEW-PAGE-ONLY' });
  await page.wait(() => page.currentPage === '未共享：新页面', 'navigation updates metadata without enabling sharing');
  const storage = page.storage(); await page.close(); h.native.closeSurface(scope.id);
  const reopenedScope = await h.native.open('reopened-current-page');
  // Same trusted window, replacement surface and capability; the native page
  // descriptor is still the same page, not a URL-based conversation lookup.
  page = await h.open(reopenedScope.token, storage);
  await page.wait(() => page.sessionId === id && page.currentPage === '未共享：新页面', 'sharing intent persists across a view replacement');
  assert.equal(h.model.calls.length, 2);
  page.toggleCurrentSharing();
  await page.wait(() => page.currentPage === '共享：新页面' && !page.sharingPending && !page.button('add-pages').disabled, 'explicitly shared new document');
  page.edit('现在总结新页面'); await page.wait(() => !page.button('send').disabled, 'reshared page question ready to send'); page.button('send').click();
  await page.wait(() => page.rows('assistant').includes('fixture-answer-3') && page.button('stop').hidden, 'second document read');
  assert.equal(h.native.requests.filter(request => request.method === 'context/read').length, 2);
  assert.ok(JSON.stringify(h.model.calls[2]!.messages).includes('NATIVE-NEW-PAGE-ONLY'));
  assert.equal([...page.element('messages').querySelectorAll('.page-sources a')].at(-1)?.getAttribute('href'), 'https://example.test/new-page');
  assert.deepEqual(page.rows('user'), ['总结当前页', '普通聊天无需网页', '现在总结新页面']);
});

test('plus new conversation uses official creation, preserves X history/draft and moves only B', { timeout: 40_000 }, async t => {
  const h = await setup(t); const scope = await h.native.open('new-chat-ui');
  const page = await h.open(scope.token); const x = page.sessionId;
  page.edit('X 的唯一记录'); await page.wait(() => !page.button('send').disabled, 'X first question ready to send'); page.button('send').click();
  await page.wait(() => page.rows('assistant').includes('fixture-answer-1') && page.button('stop').hidden, 'X completed');
  page.edit('X 的保留草稿');
  const b = h.native.addTab({ title: 'B 页面', text: 'B-ONLY', activate: true,
    creation: { kind: 'user-link', userInitiated: true, sourceTabId: scope.tabId } });
  await page.wait(() => page.currentPage === '共享：B 页面' && !page.button('add-pages').disabled, 'B inherits X');
  assert.equal(page.sessionId, x); page.button('add-pages').click();
  assert.equal(page.element('picker-actions').hidden, false); assert.equal(page.button('new').disabled, false);
  assert.equal(page.element('history-panel').contains(page.button('new')), false);
  page.button('new').click(); page.button('new').click();
  await page.wait(() => page.sessionId !== x && !page.input.disabled && !page.button('add-pages').disabled
    && page.element('messages').childElementCount > 0 && page.element('page-picker').hidden, 'official Y selected');
  const y = page.sessionId;
  assert.equal(page.input.value, ''); assert.deepEqual(page.rows('user'), []);
  page.edit('只读新聊天的当前页'); await page.wait(() => !page.button('send').disabled, 'Y ready to send'); page.button('send').click();
  await page.wait(() => page.rows('assistant').includes('fixture-answer-2') && page.button('stop').hidden, 'Y answer');
  const modelInput = JSON.stringify(h.model.calls[1]!.messages);
  assert.ok(modelInput.includes('B-ONLY')); assert.equal(modelInput.includes('X 的唯一记录'), false);
  assert.equal(modelInput.includes(scope.surface.text), false, 'new Y cannot inherit A text');
  page.edit('Y 草稿');
  h.native.activate(scope.tabId);
  await page.wait(() => page.sessionId === x && page.rows('assistant').includes('fixture-answer-1'), 'A still owns X');
  assert.equal(page.input.value, 'X 的保留草稿');
  const actual = await h.native.browser.state(scope.id);
  assert.deepEqual(actual.sharedTabs.map(tab => tab.tabId), [scope.tabId]);
  h.native.activate(b.tabId);
  await page.wait(() => page.sessionId === y && page.rows('assistant').includes('fixture-answer-2'), 'B owns Y');
  assert.equal(page.input.value, 'Y 草稿'); assert.equal(h.native.requests.filter(row => row.method === 'context/rebind').length, 1);
});

test('new conversation cannot bypass HTTP view scope or accept caller-chosen target identities', { timeout: 30_000 }, async t => {
  const h = await setup(t); const a = await h.native.open('new-http-A', 'window-A'); const b = await h.native.open('new-http-B', 'window-B');
  const av = (await (await h.call(a.token, '/bridge/view/open', {})).json()).viewId;
  const bv = (await (await h.call(b.token, '/bridge/view/open', {})).json()).viewId;
  const state = await (await h.call(a.token, '/bridge/browser/state', {}, av)).json();
  const body = { sessionId: state.sessionId, selectionKey: state.selectionKey };
  assert.equal((await h.call(b.token, '/bridge/browser/new', body, av)).status, 410);
  assert.equal((await h.call(b.token, '/bridge/browser/new', body, bv)).status, 400);
  assert.equal((await h.call(a.token, '/bridge/browser/new', { ...body, targetSessionId: 'injected' }, av)).status, 400);
  assert.equal((await h.call(a.token, '/bridge/browser/new', { ...body, selectionKey: 'stale-selection' }, av)).status, 409);
  assert.equal(h.native.requests.filter(row => row.method === 'context/rebind').length, 0);
  const response = await h.call(a.token, '/bridge/browser/new', body, av); assert.equal(response.status, 200);
  const fresh = await response.json(); assert.notEqual(fresh.sessionId, state.sessionId);
  const official = await h.host!.sessionController.page({ address: { kind: 'session', sessionId: fresh.sessionId }, maxMessages: 1 }, AbortSignal.timeout(5000));
  assert.ok(official, 'new identity really exists in the official Host');
});

test('new conversation does not cancel an already running old Host turn or lose its draft', { timeout: 35_000 }, async t => {
  const h = await setup(t); const gate = Promise.withResolvers<void>(); let entered = false;
  const original = h.model.stream.bind(h.model);
  h.model.stream = async function* (options) {
    for await (const chunk of original(options)) {
      yield chunk;
      if (chunk.type === 'text-delta' && chunk.text === 'fixture-answer-1') { entered = true; await gate.promise; }
    }
  };
  // Release before setup's Host cleanup, including assertion/wait failures.
  try {
    const scope = await h.native.open('new-with-running-X'); const page = await h.open(scope.token); const x = page.sessionId;
    h.native.addTab({ tabId: 'B', activate: true, creation: { kind: 'user-link', userInitiated: true, sourceTabId: scope.tabId } });
    await page.wait(() => page.currentPage === '共享：页面 B' && !page.button('add-pages').disabled, 'B inherits');
    page.edit('旧轮继续完成'); await page.wait(() => !page.button('send').disabled, 'old conversation question ready to send'); page.button('send').click();
    await page.wait(() => entered, 'controlled old generation entered');
    await page.wait(() => page.element('jump-latest').dataset.running === 'true', 'X is running'); page.edit('旧 X 的下一条草稿');
    page.button('add-pages').click(); assert.equal(page.button('new').disabled, false); page.button('new').click();
    await page.wait(() => page.sessionId !== x && !page.sharingPending && !page.button('add-pages').disabled, 'Y starts while X runs');
    const oldSignal = h.model.calls[0]!.signal; assert.ok(oldSignal); assert.equal(oldSignal.aborted, false); assert.equal(h.model.cancellations, 0);
    h.native.activate(scope.tabId);
    await page.wait(() => page.sessionId === x && page.element('jump-latest').dataset.running === 'true', 'A still sees running X');
    assert.equal(page.input.value, '旧 X 的下一条草稿');
    gate.resolve(); await page.wait(() => page.rows('assistant').includes('fixture-answer-1') && page.element('jump-latest').dataset.running === 'false', 'X naturally completes');
    const journal = await h.host!.sessionController.page({ address: { kind: 'session', sessionId: x as SessionId }, maxMessages: 200 }, AbortSignal.timeout(5000));
    assert.ok(journal.records.some(record => record.type === 'event' && (record.event as SessionEvent).type === 'turn/end'
      && (record.event as Extract<SessionEvent, { type: 'turn/end' }>).data.reason.kind === 'completed'));
    assert.equal(page.input.value, '旧 X 的下一条草稿');assert.equal(h.model.cancellations, 0);
  } finally { gate.resolve(); }
});

test('pending new conversation blocks Enter and failed CAS leaves a visible error and the original draft', { timeout: 30_000 }, async t => {
  const h = await setup(t); const scope = await h.native.open('new-failure'); let prompts = 0;
  const page = await h.open(scope.token, undefined, undefined, async request => { if (new URL(request.url).pathname === '/bridge/api/session/prompt') ++prompts; }); const x = page.sessionId;
  page.edit('绝不能被误发到旧 X');
  const gate = h.native.pauseNextRebind(); t.after(() => gate.resume());
  page.button('add-pages').click(); page.button('new').click(); await gate.entered;
  page.input.dispatchEvent(new page.dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await nextTask(); assert.equal(prompts, 0); assert.equal(h.model.calls.length, 0);
  h.native.navigate(scope.tabId, { text: 'new document invalidates CAS' }); gate.resume();
  await page.wait(() => page.element('status').textContent?.includes('新对话未能确认') === true && !page.sharingPending,
    'failed new-chat message persists', true);
  assert.equal(page.sessionId, x); assert.equal(page.input.value, '绝不能被误发到旧 X');
  assert.deepEqual(page.rows('user'), []); assert.equal(h.model.calls.length, 0);
});

test('closing the native UI during input preparation preserves the accepted Host turn and its window scope', { timeout: 30_000 }, async t => {
  const h = await setup(t);
  const scope = await h.native.open('background-preparation');
  const gate = h.native.pauseNextRead();
  t.after(() => { gate.resume(); });
  let closeStatus: 200 | 403 = 200;
  let page = await h.open(scope.token, undefined, () => closeStatus);
  const id = page.sessionId as SessionId;
  page.edit('关侧栏期间也应完成已经接受的网页提问'); await page.wait(() => !page.button('send').disabled, 'background preparation question ready to send'); page.button('send').click();
  await gate.entered;
  await page.wait(() => !page.button('stop').hidden, 'the Client observes the accepted preparing turn');
  assert.equal(h.model.calls.length, 0, 'the Host is still preparing its first model input');
  assert.equal(page.button('stop').hidden, false);
  const storage = page.storage();
  // Native teardown precedes pagehide in the real View. Its token and Peer
  // disappear, while the actual window context and the accepted input remain.
  h.native.closeSurface(scope.id);
  assert.equal(h.native.browser.resolveCapability(scope.token), undefined);
  closeStatus = 403;
  await page.close();
  gate.resume();
  const deadline = AbortSignal.timeout(8000);
  while (true) {
    deadline.throwIfAborted();
    const journal = await h.host!.sessionController.page({ address: { kind: 'session', sessionId: id }, maxMessages: 200 }, deadline);
    const complete = journal.records.some(record => {
      if (record.type !== 'event') return false;
      const event = record.event as SessionEvent;
      return event.type === 'turn/end' && event.data.reason.kind === 'completed';
    });
    if (complete) {
      assert.ok(JSON.stringify(journal.records).includes(`CONTROLLED-PAGE-${scope.tabId}`));
      break;
    }
    await delay(10, undefined, { signal: deadline });
  }
  assert.equal(h.model.calls.length, 1);
  assert.ok(JSON.stringify(h.model.calls[0]!.messages).includes(`CONTROLLED-PAGE-${scope.tabId}`));
  const replacement = await h.native.open('after-background-preparation');
  page = await h.open(replacement.token, storage);
  await page.wait(() => page.sessionId === id && page.rows('assistant').includes('fixture-answer-1'), 'reopen completed background preparation');
  assert.equal(h.model.calls.length, 1, 'a new View must not replay the accepted input');
});

test('built sidebar inherits A+B, isolates top-plus blank tabs and switches drafts and official journals', { timeout: 40_000 }, async t => {
  const h = await setup(t);
  const scope = await h.native.open('multi-tab');
  const page = await h.open(scope.token);
  const x = page.sessionId;
  page.edit('任务 X 草稿');
  const b = h.native.addTab({ title: 'B 资料', text: 'ONLY-B-FACT', activate: true,
    creation: { kind: 'user-link', userInitiated: true, sourceTabId: scope.tabId } });
  await page.wait(() => page.sessionId === x && page.currentPage === '共享：B 资料'
    && page.element('shared-count').textContent === '正在分享 2 个标签页', 'A-linked B inherits conversation and both shared pages');
  assert.equal(page.input.value, '任务 X 草稿');
  page.edit('比较 A 和 B'); await page.wait(() => !page.button('send').disabled, 'multi-page question ready to send'); page.button('send').click();
  await page.wait(() => page.rows('assistant').includes('fixture-answer-1') && page.button('stop').hidden, 'multi-page first turn');
  const first = JSON.stringify(h.model.calls[0]!.messages);
  assert.ok(first.includes(`CONTROLLED-PAGE-${scope.tabId}`) && first.includes('ONLY-B-FACT'));
  assert.equal(page.element('messages').querySelectorAll('.page-sources .source-card').length, 2);
  page.edit('X 独有草稿');
  const c = h.native.addTab({ title: '新标签页', url: 'chrome://newtab/', documentId: null, activate: true,
    creation: { kind: 'independent', userInitiated: true } });
  await page.wait(() => !!page.sessionId && page.sessionId !== x && !page.input.disabled && page.input.value === ''
    && page.element('messages').childElementCount > 0, 'top-plus binds before a readable document exists');
  const y = page.sessionId;
  assert.deepEqual(page.rows('user'), []);
  assert.equal(page.button('new').hidden, false);
  page.edit('Y 专属问题'); await page.wait(() => !page.button('send').disabled, 'blank-tab question ready to send'); page.button('send').click();
  await page.wait(() => page.rows('assistant').includes('fixture-answer-2') && page.button('stop').hidden, 'blank tab ordinary chat');
  assert.equal(JSON.stringify(h.model.calls[1]!.messages).includes('比较 A 和 B'), false);
  assert.equal(h.native.requests.filter(request => request.method === 'context/read').length, 2, 'blank chat adds no page reads');
  page.edit('Y 独有草稿');
  h.native.activate(scope.tabId);
  await page.wait(() => page.sessionId === x && page.rows('assistant').includes('fixture-answer-1'), 'switch back to X');
  assert.equal(page.input.value, 'X 独有草稿');
  assert.deepEqual(page.rows('user'), ['比较 A 和 B']);
  h.native.activate(b.tabId);
  await page.wait(() => page.currentPage === '共享：B 资料', 'same conversation different active page');
  assert.equal(page.sessionId, x); assert.equal(page.input.value, 'X 独有草稿');
  h.native.activate(c.tabId);
  await page.wait(() => page.sessionId === y && page.rows('assistant').includes('fixture-answer-2'), 'switch to Y');
  assert.equal(page.input.value, 'Y 独有草稿');
  assert.deepEqual(page.rows('user'), ['Y 专属问题']);
});

test('unshared A still passes conversation to user-opened B; background shares never become the current page', { timeout: 40_000 }, async t => {
  const h = await setup(t);
  const scope = await h.native.open('unshared-source');
  const page = await h.open(scope.token); const x = page.sessionId;
  page.toggleCurrentSharing();
  await page.wait(() => page.currentPage?.startsWith('未共享：') && !page.sharingPending && !page.button('add-pages').disabled, 'unshare A');
  const b = h.native.addTab({ title: '用户新开 B', text: 'B-ALONE-SHARED', activate: true,
    creation: { kind: 'user-link', userInitiated: true, sourceTabId: scope.tabId } });
  await page.wait(() => page.sessionId === x && page.currentPage === '共享：用户新开 B'
    && page.element('shared-count').textContent === '正在分享 1 个标签页', 'unshared source still owns inherited B');
  h.native.activate(scope.tabId);
  h.native.navigate(scope.tabId, { url: 'https://example.test/C', title: '同标签 C', text: 'C-MUST-NOT-BE-READ' });
  await page.wait(() => page.currentPage === '未共享：同标签 C', 'same-tab navigation retains unsharing');
  assert.equal(page.sessionId, x);
  page.edit('当前页面写了什么？'); await page.wait(() => !page.button('send').disabled, 'background-shared page question ready to send'); page.button('send').click();
  await page.wait(() => page.rows('assistant').includes('fixture-answer-1') && page.button('stop').hidden, 'only B is read');
  assert.ok(page.element('messages').querySelector('.page-sources .source-notice')?.textContent?.includes('发问时所在页面未共享'));
  const modelInput = JSON.stringify(h.model.calls[0]!.messages);
  assert.ok(modelInput.includes('B-ALONE-SHARED'));
  assert.equal(modelInput.includes('C-MUST-NOT-BE-READ'), false);
  assert.ok(modelInput.includes(`\\"tabId\\":\\"${scope.tabId}\\",\\"shared\\":false`));
  assert.deepEqual(h.native.requests.filter(request => request.method === 'context/read').map(request => request.payload.document.tabId), [b.tabId]);
});

test('same URL duplicate and bookmark chats stay separate; script tabs require explicit sharing; history loads an old chat', { timeout: 40_000 }, async t => {
  const h = await setup(t); const scope = await h.native.open('independent');
  const page = await h.open(scope.token); const x = page.sessionId;
  page.edit('X 的唯一问题'); await page.wait(() => !page.button('send').disabled, 'independent X question ready to send'); page.button('send').click();
  await page.wait(() => page.rows('assistant').includes('fixture-answer-1') && page.button('stop').hidden, 'original chat');
  const ids = new Set([x]);
  for (const title of ['收藏夹', '复制标签']) {
    h.native.addTab({ title, url: scope.surface.record.url, activate: true, creation: { kind: 'independent', userInitiated: true } });
    await page.wait(() => !ids.has(page.sessionId) && !page.input.disabled && page.element('messages').childElementCount > 0, `independent ${title}`);
    ids.add(page.sessionId); assert.deepEqual(page.rows('user'), []);
  }
  const popup = h.native.addTab({ title: '非主动打开', activate: true, text: 'UNSHARED-SCRIPT-SECRET',
    creation: { kind: 'script', userInitiated: false, sourceTabId: scope.tabId, sourceSessionId: x } });
  await page.wait(() => !ids.has(page.sessionId) && page.currentPage === '未共享：非主动打开'
    && page.element('messages').childElementCount > 0, 'script tab isolated without automatic sharing');
  const popupId = page.sessionId;
  assert.equal(page.element('shared-count').textContent, '未共享标签页');
  page.edit('普通聊天'); await page.wait(() => !page.button('send').disabled, 'popup chat ready to send'); page.button('send').click();
  await page.wait(() => page.rows('assistant').includes('fixture-answer-2') && page.button('stop').hidden, 'popup ordinary chat');
  assert.equal(JSON.stringify(h.model.calls[1]!.messages).includes('UNSHARED-SCRIPT-SECRET'), false);
  page.toggleCurrentSharing();
  await page.wait(() => page.currentPage === '共享：非主动打开' && !page.sharingPending && !page.button('add-pages').disabled, 'explicit share works on popup');
  // History switches only the current tab's binding; both journals survive.
  const before = h.native.contexts.get(scope.windowId)!.tabs.size;
  page.openHistory(x);
  await page.wait(() => page.sessionId === x && page.rows('assistant').includes('fixture-answer-1'), 'historical chat in current tab');
  assert.equal(h.native.contexts.get(scope.windowId)!.tabs.size, before);
  assert.equal(popup.tab.record.bindingSessionId, x);
  assert.notEqual(popupId, x);
  assert.deepEqual(page.rows('user'), ['X 的唯一问题']);
});

test('an old prompt scope is refused before Host admission and cannot be retargeted to an identical-URL tab', { timeout: 30_000 }, async t => {
  const h = await setup(t); const a = await h.native.open('stale-scope');
  const view = (await (await h.call(a.token, '/bridge/view/open', {})).json()).viewId;
  const state = await (await h.call(a.token, '/bridge/browser/state', {}, view)).json();
  h.native.addTab({ url: a.surface.record.url, activate: true, creation: { kind: 'independent', userInitiated: true } });
  const prompt = { type: 'client-request', rpcId: randomUUID(), method: 'session/prompt', payload: { args: { request: {
    sessionId: state.sessionId, requestId: randomUUID(), mode: 'queue', content: [{ type: 'text', text: 'MUST-NOT-ENTER-EITHER-CHAT' }],
  } } } };
  const result = await h.call(a.token, '/bridge/api/session/prompt', prompt, view, state.selectionKey);
  assert.equal(result.status, 200);
  const reply = await result.json();
  assert.equal(reply.result.ok, false); assert.equal(reply.result.error.message, '标签页已切换，请在当前页面重新发送。');
  const journal = await h.host.sessionController.page({ address: { kind: 'session', sessionId: state.sessionId }, maxMessages: 200 }, AbortSignal.timeout(5000));
  assert.equal(JSON.stringify(journal.records).includes('MUST-NOT-ENTER-EITHER-CHAT'), false);
  assert.equal(h.model.calls.length, 0);
});

test('switching Native tabs while interrupt convergence waits refuses the correction before official admission', {timeout: 25000}, async t => {
  const h = await setup(t), surface = await h.native.open('interrupt-scope');
  const controlled = new InterjectionModel(); h.model.stream = options => controlled.stream(options);
  const release = Promise.withResolvers<void>(), entered = Promise.withResolvers<void>();
  t.after(() => {release.resolve(); controlled.release.resolve();});
  const view = (await (await h.call(surface.token, '/bridge/view/open', {})).json()).viewId;
  const state = await (await h.call(surface.token, '/bridge/browser/state', {}, view)).json();
  const frame = (text: string) => ({type: 'client-request', rpcId: randomUUID(), method: 'session/prompt', payload: {args: {request: {
    sessionId: state.sessionId, requestId: randomUUID(), mode: 'queue', content: [{type: 'text', text}],
  }}}});
  assert.equal((await (await h.call(surface.token, '/bridge/api/session/prompt', frame('first task'), view, state.selectionKey)).json()).result.ok, true);
  await controlled.entered.promise;
  const resolved = await h.host.sessionController.resolveAgent(state.sessionId); assert.ok('agent' in resolved);
  const start = resolved.agent.session.snapshotEvents().findLast(e => e.type === 'turn/start')!;
  const whenIdle = resolved.agent.whenIdle.bind(resolved.agent);
  resolved.agent.whenIdle = async () => {entered.resolve(); await release.promise; await whenIdle();};
  const pending = h.call(surface.token, '/bridge/api/session/prompt', {...frame('MUST-NOT-FOLLOW-THE-NEW-TAB'),
    interruption: {turn: start.data.turn, startSeq: Number(start.seq)}}, view, state.selectionKey);
  await entered.promise;
  h.native.addTab({url: surface.surface.record.url, activate: true, creation: {kind: 'independent', userInitiated: true}});
  await h.native.browser.state(surface.id); release.resolve();
  const result = await (await pending).json();
  assert.equal(result.result.ok, false); assert.equal(result.result.error.message, '标签页已切换，请在当前页面重新发送。');
  assert.equal(controlled.cancelled, 1); assert.equal(controlled.calls.length, 1);
  assert.equal(JSON.stringify(resolved.agent.session.snapshotEvents()).includes('MUST-NOT-FOLLOW-THE-NEW-TAB'), false);
});

test('the authenticated transport includes only selected linked sources in the official Host turn', { timeout: 30_000 }, async t => {
  let remoteText = 'LINKED-B-EVIDENCE-421';
  const h = await setup(t, { linkedReadSupported: true, pageReply: ({ document, query }) => {
    assert.equal(document.tabId, 'B');
    assert.deepEqual(query, { kind: 'read', offset: 0 });
    const bytes = Buffer.byteLength(remoteText);
    return { text: remoteText, truncated: false, page: { contentVersion: createHash('sha256').update(remoteText).digest('hex'),
      totalBytes: bytes, scanTruncated: false, offset: 0, endOffset: bytes, nextOffset: null, nextSectionIndex: null,
      text: remoteText, matchCount: 0, matches: [], sections: [], status: 'complete' } };
  } });
  const shouldRead = new Set<string>();
  const stream = h.model.stream;
  h.model.stream = async function* (options) {
    const question = options.messages.findLast(message => message.source?.kind === 'user')?.content.find(block => block.type === 'text');
    if (question?.type !== 'text' || !shouldRead.delete(question.text)) { yield* stream.call(this, options); return; }
    this.calls.push(options);
    assert.ok(options.tools?.some(tool => tool.name === 'read_page'));
    yield { type: 'block-start', index: 0, blockType: 'tool-call' };
    yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: ToolCallId(randomUUID()), name: 'read_page', arguments: '{"source_id":"B"}' } };
    yield { type: 'finish', reason: { kind: 'tool-calls' } };
  };
  const reads = () => h.native.requests.filter(row => row.method === 'context/read-linked');
  const a = await h.native.open('linked-origin', 'window-A');
  a.surface.text = 'LOCAL-A-SURVIVES-REVOKING-B';
  const state = await h.native.browser.state(a.id);
  assert.ok(state.sessionId && state.selectionKey);
  const sid = state.sessionId, key = state.selectionKey;
  const independent = (await h.host.sessionController.create({})).sessionId;
  const url = 'https://example.test/linked-form';
  h.native.addTab({ tabId: 'B', windowId: 'window-B', url, bindingSessionId: independent,
    sharedSessionIds: [sid], text: 'LINKED-B-EVIDENCE-421' });
  h.native.addTab({ tabId: 'C', windowId: 'window-B', url, bindingSessionId: independent,
    text: 'UNSHARED-C-MARKER-872' });
  const b = await h.native.open('linked-target', 'window-B');
  await h.native.browser.state(b.id);
  const client = await createAssistantHttpTransport({ token: a.token, baseURL: h.app.origin,
    async fetch(input, init) {
      const headers = new Headers(init?.headers);
      headers.set('origin', h.app.origin);
      return fetch(input, { ...init, headers });
    },
  });
  t.after(() => client.dispose());
  await client.browserState();
  const fetchRpc = client.transport.fetch;
  assert.ok(fetchRpc);
  const choices = await h.native.browser.linkedReadChoices(a.id, sid, key, AbortSignal.timeout(5000));
  assert.equal(choices.length, 1);
  const { title, ...initialSelection } = choices[0]!;
  let selected = initialSelection;
  assert.equal(title, '页面 B');
  assert.deepEqual(await client.browserLinkedReadChoices(sid, key), [{ ...selected, title }]);
  const send = async (text: string, sources: readonly typeof selected[] = []) => {
    const requestId = randomUUID();
    client.rememberSubmissionSelection(requestId, key, false, sources);
    const frame = { type: 'client-request', rpcId: randomUUID(), method: 'session/prompt', payload: { args: { request: {
      sessionId: sid, requestId, mode: 'queue', content: [{ type: 'text', text }],
    } } } };
    const response = await fetchRpc(h.app.origin + '/api/session/prompt', { method: 'POST', body: JSON.stringify(frame) });
    assert.equal(response.status, 200);
    return (await response.json()).result;
  };
  const readOnNextTurn = async (question: string) => {
    shouldRead.add(question);
    assert.equal((await send(question, [selected])).ok, true);
  };
  const rejected = await send('Refuse the unshared source.', [{ ...selected, tabId: 'C', documentId: 'document-C' }]);
  assert.equal(rejected.ok, false);
  assert.equal(h.model.calls.length, 0);
  assert.equal((await send('Ordinary local question.')).ok, true);
  const waitForCalls = async (count: number) => {
    const signal = AbortSignal.timeout(5000);
    while (h.model.calls.length < count) await delay(5, undefined, { signal });
  };
  await waitForCalls(1);
  assert.doesNotMatch(JSON.stringify(h.model.calls[0]!.messages), /LINKED-B-EVIDENCE-421|UNSHARED-C-MARKER-872/);
  await readOnNextTurn('Read the selected page.');
  await waitForCalls(3);
  assert.match(JSON.stringify(h.model.calls[1]!.messages), /linkedSources/);
  assert.doesNotMatch(JSON.stringify(h.model.calls[1]!.messages), /LINKED-B-EVIDENCE-421|UNSHARED-C-MARKER-872/);
  assert.match(JSON.stringify(h.model.calls[2]!.messages), /LINKED-B-EVIDENCE-421/);
  assert.doesNotMatch(JSON.stringify(h.model.calls[2]!.messages), /UNSHARED-C-MARKER-872/);
  assert.deepEqual(reads().map(row => row.payload.document.tabId), ['B']);

  const preparing = Promise.withResolvers<void>();
  const ready = Promise.withResolvers<void>();
  t.after(() => ready.resolve());
  const prepareCall = h.model.prepareCall;
  h.model.prepareCall = async function (provider, model, signal) {
    const call = await prepareCall.call(this, provider, model, signal);
    preparing.resolve();
    await ready.promise;
    return call;
  };
  const preparingText = 'Read while the model adapter prepares.';
  const lateBody = 'LATE-B-DURING-ADAPTER-PREPARATION-651';
  remoteText = lateBody;
  h.native.navigate('B', { documentId: 'document-B', text: remoteText }, b.windowId);
  assert.equal((await send('Refuse the physically obsolete source proof.', [selected])).ok, false);
  assert.equal(h.model.calls.length, 3); assert.equal(reads().length, 1, 'stale source proof cannot admit a model request or remote read');
  const refreshedChoice = (await client.browserLinkedReadChoices(sid, key) as typeof choices).find(choice => choice.tabId === 'B');
  assert.ok(refreshedChoice);
  const { title: refreshedTitle, ...refreshedSelection } = refreshedChoice; assert.equal(refreshedTitle, title);
  selected = refreshedSelection;
  await readOnNextTurn(preparingText);
  await preparing.promise;
  assert.equal(reads().length, 1, 'Model preparation must not initiate a new remote extraction.');
  h.native.setSurfaceVisible(a.id, false);
  h.native.setSurfaceVisible(a.id, true);
  ready.resolve();
  await waitForCalls(5);
  assert.equal(reads().length, 1, 'A tool using the stale proof must stop before remote extraction.');
  const afterPreparation = await h.host.sessionQuery.readSurface(sid as SessionId);
  const question = afterPreparation.events.find(event => event.type === 'user/message' && event.data.source.kind === 'user' &&
    event.data.content.some(block => block.type === 'text' && block.text === preparingText));
  assert.ok(question?.type === 'user/message' && 'aegisBrowserReceipt' in question.data.source);
  assert.deepEqual(question.data.source.aegisBrowserReceipt.snapshot.sources.map(source => source.text), ['LOCAL-A-SURVIVES-REVOKING-B']);
  assert.equal(question.data.source.aegisBrowserReceipt.snapshot.linkedSources, undefined);
  assert.equal(JSON.stringify(afterPreparation.events).includes(lateBody), false,
    'A revoked body must not appear in the original question receipt or any runtime-context event.');
  assert.doesNotMatch(JSON.stringify(h.model.calls.slice(3)), /LATE-B-DURING-ADAPTER-PREPARATION-651/);

  const flight = h.native.pauseNextLinkedReadReply();
  t.after(() => flight.resume());
  remoteText = 'LATE-B-EXTRACTED-BUT-NOT-ADMITTED-752';
  await readOnNextTurn('Read the new document contents.');
  await flight.entered;
  h.native.setSurfaceVisible(a.id, false);
  h.native.setSurfaceVisible(a.id, true);
  flight.resume();
  await waitForCalls(7);
  const afterFlight = await h.host.sessionQuery.readSurface(sid as SessionId);
  assert.doesNotMatch(JSON.stringify(afterFlight.events), /LATE-B-EXTRACTED-BUT-NOT-ADMITTED-752/);
  assert.doesNotMatch(JSON.stringify(h.model.calls.slice(5)), /LATE-B-EXTRACTED-BUT-NOT-ADMITTED-752/);

  remoteText = 'FRESH-B-WHEN-A-CANNOT-BE-READ-430';
  h.native.failNextRead('unsupported-page');
  await readOnNextTurn('Read the selected page while the local page cannot be extracted.');
  await waitForCalls(9);
  const afterUnsupported = await h.host.sessionQuery.readSurface(sid as SessionId);
  const failedLocal = browserFacts(afterUnsupported.events).findLast(row => row.preparationError === 'unsupported-page');
  assert.equal(failedLocal?.linkedSources?.[0]?.id, 'B');
  assert.deepEqual(failedLocal.sources, []);
  assert.match(JSON.stringify(h.model.calls[8]!.messages), /FRESH-B-WHEN-A-CANNOT-BE-READ-430/);

  remoteText = 'FRESH-B-AFTER-REOPEN-859';
  await client.setBrowserSharing(sid, a.tabId, false, key);
  await readOnNextTurn('Read the only selected source after reopening.');
  await waitForCalls(11);
  const afterUnsharing = await h.host.sessionQuery.readSurface(sid as SessionId);
  const linkedOnly = browserFacts(afterUnsharing.events).findLast(row => row.linkedSources?.length);
  assert.equal(linkedOnly?.status, 'not-shared');
  assert.deepEqual(linkedOnly.sources, []);
  assert.equal(linkedOnly.capabilities.pageRead, true);
  assert.equal(linkedOnly.capabilities.pageActions, false);
  assert.match(JSON.stringify(h.model.calls[10]!.messages), /FRESH-B-AFTER-REOPEN-859/);
});

test('the sidebar selects a remote page for one turn and preserves its independent chat and stale draft', { timeout: 45_000 }, async t => {
  const body = 'REMOTE-B-FROM-SIDEBAR-134';
  const h = await setup(t, { linkedReadSupported: true, pageReply: ({ document, query }) => {
    assert.equal(document.tabId, 'remote-B');
    assert.deepEqual(query, { kind: 'read', offset: 0 });
    const bytes = Buffer.byteLength(body);
    return { text: body, truncated: false, page: { contentVersion: createHash('sha256').update(body).digest('hex'),
      totalBytes: bytes, scanTruncated: false, offset: 0, endOffset: bytes, nextOffset: null, nextSectionIndex: null,
      text: body, matchCount: 0, matches: [], sections: [], status: 'complete' } };
  } });
  const a = await h.native.open('composer-A', 'window-A');
  const page = await h.open(a.token);
  const sid = page.sessionId;
  page.edit('建立需要共享资料的会话');
  await page.wait(() => !page.button('send').disabled, 'origin prompt ready');
  page.button('send').click();
  await page.wait(() => page.rows('assistant').includes('fixture-answer-1') && page.button('stop').hidden, 'origin history accepted');

  const url = 'https://example.test/same-address';
  h.native.addTab({ tabId: 'remote-B', windowId: 'window-B', title: '跨窗口表单', url, activate: true });
  h.native.addTab({ tabId: 'remote-D', windowId: 'window-B', title: '另一个同网址页面', url });
  const b = await h.native.open('composer-B', 'window-B');
  const remote = await h.open(b.token);
  const independent = remote.sessionId;
  assert.notEqual(independent, sid);
  h.native.addTab({ tabId: 'share-C', windowId: 'window-B', activate: true });
  await remote.wait(() => remote.sessionId !== independent && !remote.button('add-pages').disabled, 'independent control tab');
  remote.showHistory();
  await remote.wait(() => remote.historyItems.some(row => row.dataset.sessionId === sid), 'first chat appears in second window history');
  remote.openHistory(sid);
  await remote.wait(() => remote.sessionId === sid && !remote.button('add-pages').disabled, 'explicitly continue the first chat from C');
  const remoteShare = (tabId: string) => remote.element('page-options').querySelector<HTMLInputElement>(`input[data-tab-id="${tabId}"]`)!;
  remote.button('add-pages').click();
  for (const id of ['remote-B', 'remote-D']) {
    remoteShare(id).click();
    await remote.wait(() => !remote.sharingPending && remoteShare(id).checked, `confirmed share of ${id}`);
  }
  h.native.activate('remote-B', b.windowId);
  await remote.wait(() => remote.sessionId === independent, 'B keeps its own chat after sharing');

  let useTool = true;
  const stream = h.model.stream;
  h.model.stream = async function* (options) {
    const user = options.messages.findLast(message => message.source?.kind === 'user');
    if (!useTool || !user?.content.some(block => block.type === 'text' && block.text === '读取选中的另一个窗口页面')) {
      yield* stream.call(this, options); return;
    }
    useTool = false; this.calls.push(options);
    yield { type: 'block-start', index: 0, blockType: 'tool-call' };
    yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: ToolCallId(randomUUID()), name: 'read_page', arguments: '{"source_id":"remote-B"}' } };
    yield { type: 'finish', reason: { kind: 'tool-calls' } };
  };
  const choice = (tabId: string) => page.element('linked-source-options').querySelector<HTMLInputElement>(`input[data-tab-id="${tabId}"]`);
  const showLinkedChoices = () => { page.closePicker(); page.button('add-pages').click(); page.button('picker-linked').click(); };
  showLinkedChoices();
  await page.wait(() => !!choice('remote-B') && !!choice('remote-D'), 'two shared cross-window choices');
  choice('remote-B')!.click();
  assert.equal(choice('remote-D')?.checked, false);
  assert.match(page.element('linked-source-preview').textContent ?? '', /跨窗口表单/);
  assert.ok(!h.native.requests.some(row => row.method === 'context/read-linked'));
  page.closePicker(); page.edit('读取选中的另一个窗口页面');
  await page.wait(() => !page.button('send').disabled, 'linked question ready');
  page.button('send').click();
  await page.wait(() => page.rows('assistant').includes('fixture-answer-3') && page.button('stop').hidden, 'linked question completed');
  assert.deepEqual(h.native.requests.filter(row => row.method === 'context/read-linked').map(row => row.payload.document.tabId), ['remote-B']);
  assert.match(JSON.stringify(h.model.calls[2]!.messages), /REMOTE-B-FROM-SIDEBAR-134/);
  assert.equal(page.element('linked-source-preview').hidden, true);
  assert.equal(remote.sessionId, independent);

  showLinkedChoices();
  await page.wait(() => !!choice('remote-B'), 'select B before revocation'); choice('remote-B')!.click(); page.closePicker();
  h.native.activate('share-C', b.windowId);
  await remote.wait(() => remote.sessionId === sid && !remote.button('add-pages').disabled, 'return to C to withdraw sharing');
  remote.button('add-pages').click(); remoteShare('remote-B').click();
  await remote.wait(() => !remote.sharingPending && !remoteShare('remote-B').checked, 'B no longer shared');
  page.edit('保留这条未发送的草稿');
  await page.wait(() => !page.button('send').disabled, 'stale question ready'); page.button('send').click();
  await page.wait(() => page.element('status').textContent?.includes('跨窗口网页已变化') === true, 'explicit stale source refusal', true);
  assert.equal(page.input.value, '保留这条未发送的草稿');
  assert.equal(h.model.calls.length, 3);
  assert.equal(page.rows('user').length, 2);
  showLinkedChoices();
  await page.wait(() => !!choice('remote-D'), 'still authorized same-window neighbor remains selectable', true);
  assert.equal(choice('remote-B'), null);
});

test('prompt admission preserves its pending guard without flashing a sending status', {timeout: 20000}, async t => {
  const h=await setup(t),scope=await h.native.open('quiet-admission');
  const entered=Promise.withResolvers<void>(),release=Promise.withResolvers<void>();t.after(()=>release.resolve());
  const page=await h.open(scope.token,undefined,undefined,async request=>{
    if(new URL(request.url).pathname==='/bridge/api/session/prompt'){entered.resolve();await release.promise;}
  });
  page.edit('先回答这个问题');await page.wait(()=>!page.button('send').disabled,'question ready');page.button('send').click();
  await entered.promise;assert.equal(h.model.calls.length,0);assert.equal(page.button('send').disabled,true);
  assert.equal(page.element('status').textContent,'');
  release.resolve();await page.wait(()=>page.rows('assistant').includes('fixture-answer-1')&&page.button('stop').hidden,'admission completes normally');
  assert.equal(h.model.calls.length,1);
});

test('built Client shows a Chinese stale-selection refusal and keeps the unsent draft', { timeout: 30_000 }, async t => {
  const h = await setup(t); const a = await h.native.open('late-submit');
  const entered = Promise.withResolvers<void>(); const resume = Promise.withResolvers<void>();
  t.after(() => { resume.resolve(); });
  const page = await h.open(a.token, undefined, undefined, async request => {
    if (new URL(request.url).pathname === '/bridge/api/session/prompt') {
      entered.resolve(); await resume.promise;
    }
  });
  const x = page.sessionId; page.edit('切换前尚未接受的草稿'); await page.wait(() => !page.button('send').disabled, 'stale-selection probe ready to send'); page.button('send').click();
  await entered.promise;
  const b = h.native.addTab({ title: 'B', activate: true, creation: { kind: 'user-link', userInitiated: true, sourceTabId: a.tabId } });
  await page.wait(() => page.currentPage === '共享：B', 'same-chat tab selection changes while submission is delayed');
  assert.equal(page.sessionId, x);
  resume.resolve();
  await page.wait(() => page.element('status').textContent?.includes('标签页已切换') && !page.button('send').disabled, 'official Client exposes the scope refusal', true);
  assert.equal(page.input.value, '切换前尚未接受的草稿');
  assert.equal(h.model.calls.length, 0);
  assert.deepEqual(page.rows('user'), []);
  assert.equal(h.native.requests.filter(request => request.method === 'context/read').length, 0);
  assert.notEqual(b.tabId, a.tabId);
});

test('a delayed old share reply cannot roll selection back after a later watch disconnects', { timeout: 30_000 }, async t => {
  const h = await setup(t); const a = await h.native.open('out-of-order');
  const shareReceived = Promise.withResolvers<void>(); const shareRelease = Promise.withResolvers<void>();
  const shareConsumed = Promise.withResolvers<void>();
  const reconnectWaiting = Promise.withResolvers<void>(); const reconnectRelease = Promise.withResolvers<void>();
  let failNextWatch = false; let holdReconnect = false;
  let browserWatchId: string | undefined;
  t.after(() => { shareRelease.resolve(); reconnectRelease.resolve(); });
  const page = await h.open(a.token, undefined, undefined, async request => {
    const path = new URL(request.url).pathname;
    if (path === '/bridge/browser/state' && holdReconnect) { reconnectWaiting.resolve(); await reconnectRelease.promise; }
    const opening = path === '/bridge/stream/open' ? await request.clone().json() : undefined;
    const browserWatch = opening?.endpoint === BROWSER_STATE_STREAM;
    if (browserWatch) { assert.equal(typeof opening.id, 'string'); browserWatchId = opening.id; }
    const reading = path === '/bridge/stream/read';
    if (!browserWatch && !reading && path !== '/bridge/browser/share') return;
    const headers = new Headers(request.headers); headers.set('origin', h.app.origin);
    const response = await fetch(request, { headers });
    if (path === '/bridge/browser/share') {
      shareReceived.resolve(); await shareRelease.promise;
      const text = response.text.bind(response);
      Object.defineProperty(response, 'text', { value: async () => {
        const body = await text(); shareConsumed.resolve(); return body;
      } });
      return response;
    }
    if (reading && response.ok && failNextWatch) {
      const frames = await response.clone().json(); assert.ok(Array.isArray(frames));
      if (frames.some(frame => frame.id === browserWatchId)) {
        failNextWatch = false; holdReconnect = true;
        const untouched = JSON.stringify(frames.filter(frame => frame.id !== browserWatchId));
        const replaced = frames.map(frame => frame.id === browserWatchId
          ? { id: frame.id, type: 'error', error: { code: 'test/browser-watch-disconnected', message: 'Controlled browser watch disconnect', details: {} } }
          : frame);
        assert.equal(JSON.stringify(replaced.filter(frame => frame.id !== browserWatchId)), untouched,
          'a browser watch fault must preserve every other multiplexed stream');
        return Response.json(replaced, { status: response.status });
      }
    }
    return response;
  });
  page.edit('X 待发草稿'); page.toggleCurrentSharing(); await shareReceived.promise;
  const e = h.native.addTab({ title: '独立 E', activate: true, creation: { kind: 'independent', userInitiated: true } });
  await page.wait(() => page.currentPage === '共享：独立 E', 'watch moves to independent E before old share reply');
  const y = page.sessionId; page.edit('E 待发草稿');
  failNextWatch = true;
  h.native.navigate(e.tabId, { title: 'E 新标题', documentId: e.tab.record.documentId });
  await reconnectWaiting.promise;
  assert.equal(page.input.disabled, true);
  assert.equal(page.element('shared-page').hidden, true);
  // The native title can arrive before the selected official Client is ready.
  await page.wait(() => page.element('loading-state').hidden, 'selected chat remains readable during reconnect', true);
  assert.equal(page.element('status').hidden, false);
  assert.match(page.element('status').textContent ?? '', /标签页连接.*重连/);
  const viewport = page.element('messages');
  Object.defineProperties(viewport, { clientHeight: { get: () => 200 }, scrollHeight: { get: () => 1000 } });
  viewport.scrollTop = 100; viewport.dispatchEvent(new page.dom.window.WheelEvent('wheel')); viewport.dispatchEvent(new page.dom.window.Event('scroll'));
  const jump = page.button('jump-latest'); assert.equal(jump.hidden, false); jump.focus(); jump.click();
  assert.equal(jump.hidden, true); assert.equal(page.dom.window.document.activeElement, viewport, 'disabled editor falls back to the readable transcript');
  const previousMessage = page.element('messages').firstChild;
  shareRelease.resolve();
  // Observe actual response consumption, then let its promise continuations
  // settle. Message-node replacement is a bug, not an application receipt.
  await shareConsumed.promise; await nextTask();
  assert.equal(page.element('messages').firstChild, previousMessage);
  assert.equal(page.sessionId, y); assert.equal(page.input.value, 'E 待发草稿');
  assert.equal(page.input.disabled, true);
  assert.match(page.element('status').textContent ?? '', /标签页连接.*重连/, 'late replies must not clear the visible reconnect reason');
  reconnectRelease.resolve();
  await page.wait(() => page.currentPage === '共享：E 新标题' && !page.input.disabled, 'fresh native selection reconnects', true);
  assert.equal(page.sessionId, y); assert.equal(page.input.value, 'E 待发草稿');
  assert.equal(page.element('status').textContent, '');
});

test('draft typing and native metadata preserve rendered messages and the selected answer text', { timeout: 30_000 }, async t => {
  const h = await setup(t); const scope = await h.native.open('stable-messages'); const page = await h.open(scope.token);
  page.edit('第一问'); await page.wait(() => !page.button('send').disabled, 'first stable question ready to send'); page.button('send').click();
  await page.wait(() => page.rows('assistant').includes('fixture-answer-1') && page.button('stop').hidden, 'first stable answer');
  const answer = page.dom.window.document.querySelector('.message.assistant')!;
  const text = answer.firstChild!;
  const selection = page.dom.window.getSelection()!; const range = page.dom.window.document.createRange();
  range.selectNodeContents(answer); selection.removeAllRanges(); selection.addRange(range);
  page.edit('正在输入新草稿');
  assert.equal(page.dom.window.document.querySelector('.message.assistant'), answer);
  assert.equal(answer.firstChild, text); assert.equal(selection.toString(), 'fixture-answer-1');
  assert.equal(page.element('messages').getAttribute('aria-live'), null, 'the transcript is not one repeatedly announced live region');
  assert.equal(page.element('answer-announcement').textContent, '新回答已完成。');
  assert.equal(page.element('page-options').childElementCount, 0, 'a never-opened hidden picker creates no rows');
  h.native.navigate(scope.tabId, { title: '仅标题改变', documentId: scope.surface.record.documentId });
  await page.wait(() => page.currentPage === '共享：仅标题改变', 'native metadata reaches the surface');
  assert.equal(page.dom.window.document.querySelector('.message.assistant'), answer);
  assert.equal(answer.firstChild, text); assert.equal(selection.toString(), 'fixture-answer-1');
  assert.equal(page.element('page-options').childElementCount, 0);
  page.edit('hold-for-stop'); await page.wait(() => !page.button('send').disabled, 'streamed question ready to send'); page.button('send').click();
  await page.wait(() => page.rows('assistant').includes('fixture-answer-2') && !page.button('stop').hidden, 'a later streamed answer');
  assert.equal(page.dom.window.document.querySelector('.message.assistant'), answer);
  assert.equal(answer.firstChild, text, 'streaming appends/changes only the new row');
  page.button('stop').click(); await page.wait(() => page.button('stop').hidden, 'stop later turn');
});

test('native picker keeps keyed checkboxes, restores keyboard focus and skips hidden-list work', { timeout: 40_000 }, async t => {
  const h = await setup(t); const scope = await h.native.open('picker-focus');
  const extra = h.native.addTab({ tabId: 'extra', title: '背景 E', creation: { kind: 'existing', userInitiated: null } });
  const page = await h.open(scope.token); const doc = page.dom.window.document;
  const checkbox = (id: string) => page.element('page-options').querySelector<HTMLInputElement>(`input[data-tab-id="${id}"]`)!;
  const escape = (target: Element) => target.dispatchEvent(new page.dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  page.button('add-pages').focus(); page.button('add-pages').click();
  assert.equal(page.button('add-pages').getAttribute('aria-expanded'), 'true');
  assert.equal(page.button('add-pages').getAttribute('aria-controls'), 'page-picker');
  const a = checkbox(scope.tabId); const e = checkbox(extra.tabId);
  assert.equal(doc.activeElement, a);
  const gate = h.native.pauseNextShare(); t.after(() => gate.resume());
  a.click(); await gate.entered;
  assert.equal(checkbox(scope.tabId), a); assert.equal(doc.activeElement, page.button('picker-more'));
  h.native.navigate(scope.tabId, { title: 'A 新标题', documentId: scope.surface.record.documentId });
  gate.resume();
  await page.wait(() => !a.disabled && !a.checked && page.currentPage === '未共享：A 新标题', 'revocation acknowledgement and title change');
  assert.equal(checkbox(scope.tabId), a); assert.equal(doc.activeElement, a, 'same-scope ACK returns to the same checkbox');
  const another = h.native.pauseNextShare(); t.after(() => another.resume());
  a.click(); await another.entered; page.input.focus(); another.resume();
  await page.wait(() => !page.sharingPending && page.currentPage === '共享：A 新标题', 'enable acknowledgement after leaving the menu');
  assert.equal(doc.activeElement, page.input, 'a later user focus choice wins over ACK restoration');
  assert.equal(page.element('page-picker').hidden, true, 'leaving by keyboard also closes the menu');
  page.button('add-pages').click(); assert.equal(doc.activeElement, a); escape(a);
  assert.equal(page.element('page-picker').hidden, true); assert.equal(doc.activeElement, page.button('add-pages'));
  assert.equal(page.button('add-pages').getAttribute('aria-expanded'), 'false');
  const changes: MutationRecord[] = [];
  const observer = new page.dom.window.MutationObserver(records => changes.push(...records));
  observer.observe(page.element('page-options'), { childList: true, subtree: true, attributes: true, characterData: true });
  h.native.navigate(extra.tabId, { title: '隐藏时改 E', documentId: extra.tab.record.documentId });
  h.native.navigate(scope.tabId, { title: 'A 再改标题', documentId: scope.surface.record.documentId });
  await page.wait(() => page.currentPage === '共享：A 再改标题', 'hidden picker metadata');
  assert.equal(changes.length + observer.takeRecords().length, 0, 'closed picker does not rebuild or mutate its cached list');
  observer.disconnect();
  page.input.focus(); page.input.value = ''; page.input.setSelectionRange(0, 0);
  const mention = new page.dom.window.KeyboardEvent('keydown', { key: '@', bubbles: true, cancelable: true });
  page.input.dispatchEvent(mention);
  assert.equal(mention.defaultPrevented, true); assert.equal(doc.activeElement, a);
  assert.equal(checkbox(extra.tabId), e); assert.ok(e.parentElement!.textContent!.includes('隐藏时改 E'));
  escape(a); assert.equal(doc.activeElement, page.input, '@ returns to its own input opener');
  page.button('add-pages').focus(); page.button('add-pages').click();
  const x = page.sessionId;
  h.native.addTab({ title: '独立新页', activate: true, creation: { kind: 'independent', userInitiated: true } });
  await page.wait(() => page.sessionId !== x && page.element('messages').childElementCount > 0, 'new conversation loaded');
  assert.equal(page.element('page-picker').hidden, true); assert.equal(page.button('add-pages').getAttribute('aria-expanded'), 'false');
  assert.equal(doc.activeElement, page.button('add-pages'), 'closing an owned old picker leaves an available control, not a hidden checkbox');
});

test('keyboard focus leaving either menu dismisses it without stealing focus, drafts or shared tabs', { timeout: 30_000 }, async t => {
  const h = await setup(t); const scope = await h.native.open('menu-focus-exit'); const page = await h.open(scope.token);
  h.native.addTab({ title: '关联 B', creation: { kind: 'user-link', sourceTabId: scope.tabId, userInitiated: true } });
  await page.wait(() => page.element('shared-count').textContent === '正在分享 2 个标签页', 'shared summary available');
  const doc = page.dom.window.document; page.edit('第一行草稿\n第二行草稿');
  page.button('add-pages').click(); page.button('picker-more').click();
  assert.equal(page.element('page-picker').hidden, false);
  page.button('shared-summary').focus();
  assert.equal(page.element('page-picker').hidden, true); assert.equal(page.button('add-pages').getAttribute('aria-expanded'), 'false');
  assert.equal(doc.activeElement, page.button('shared-summary'));
  page.button('more').click();
  assert.equal(doc.activeElement, page.button('conversation-settings-open'), 'empty history offers a keyboard-accessible settings destination'); assert.equal(page.element('history-panel').hidden, false);
  page.input.focus();
  assert.equal(page.element('history-panel').hidden, true); assert.equal(page.button('more').getAttribute('aria-expanded'), 'false');
  assert.equal(doc.activeElement, page.input); assert.equal(page.input.value, '第一行草稿\n第二行草稿');
  assert.equal(page.element('shared-count').textContent, '正在分享 2 个标签页'); assert.equal(h.model.calls.length, 0);
});

test('a delayed retain never steals a newer control focus and pending send/stop leave an available focus target', { timeout: 30_000 }, async t => {
  const h = await setup(t); const scope = await h.native.open('retain-focus');
  const other = (await h.host.sessionController.create({})).sessionId;
  const entered = Promise.withResolvers<void>(); const release = Promise.withResolvers<void>(); t.after(() => release.resolve());
  const page = await h.open(scope.token, undefined, undefined, async request => {
    if (new URL(request.url).pathname !== '/bridge/stream/open') return;
    const body = await request.clone().json();
    if (body.endpoint === 'session/follow' && body.payload?.args?.request?.address?.sessionId === other) { entered.resolve(); await release.promise; }
  });
  page.input.focus();
  h.native.addTab({ title: '延迟加载', activate: true, bindingSessionId: other, creation: { kind: 'history', userInitiated: true } });
  await entered.promise; page.button('add-pages').focus(); release.resolve();
  await page.wait(() => page.sessionId === other && page.element('messages').childElementCount > 0, 'delayed official binding ready');
  assert.equal(page.dom.window.document.activeElement, page.button('add-pages'));
  page.edit('hold-for-stop'); await page.wait(() => !page.button('send').disabled, 'focus probe ready to send'); page.button('send').focus(); page.button('send').click();
  assert.equal(page.dom.window.document.activeElement, page.input, 'disabled Send yields focus to the composer');
  await page.wait(() => !page.button('stop').hidden && page.rows('assistant').includes('fixture-answer-1'), 'running turn has Stop');
  page.button('stop').focus(); page.button('stop').click();
  assert.equal(page.dom.window.document.activeElement, page.input, 'pending Stop does not strand focus on a disabled/hidden button');
  await page.wait(() => page.button('stop').hidden, 'stopped turn');
  const sharing = h.native.pauseNextShare(); t.after(() => sharing.resume());
  if (page.element('shared-details').hidden) page.button('shared-summary').click();
  page.currentSharing().focus(); page.toggleCurrentSharing(); await sharing.entered;
  assert.equal(page.dom.window.document.activeElement, page.button('picker-more'), 'pending checkbox change leaves a visible picker focus target');
  page.input.focus();
  page.edit('在临时焦点位置继续输入的新草稿'); sharing.resume();
  await page.wait(() => !page.sharingPending && !page.button('add-pages').disabled, 'sharing command settled');
  assert.equal(page.dom.window.document.activeElement, page.input, 'typing at an existing anchor prevents an ACK from taking focus back');
  assert.equal(page.input.value, '在临时焦点位置继续输入的新草稿');
});

test('browser operation choice lives in the add menu and only changes the unsent draft', { timeout: 30_000 }, async t => {
  const h = await setup(t); const scope = await h.native.open('browser-mode-menu'); const page = await h.open(scope.token);
  const mode = page.button('browser-mode');
  assert.ok(page.element('picker-actions').contains(mode));
  assert.equal(page.dom.window.document.querySelector('.composer-row #browser-mode'), null);
  page.edit('核对当前表单，不提交。');
  page.button('add-pages').click(); mode.click();
  assert.equal(page.input.value, '/browser-use 核对当前表单，不提交。');
  assert.equal(mode.getAttribute('aria-pressed'), 'true');
  assert.equal(page.element('page-picker').hidden, true);
  assert.equal(page.dom.window.document.activeElement, page.input);
  page.button('add-pages').click(); mode.click();
  assert.equal(page.input.value, '核对当前表单，不提交。');
  assert.equal(mode.getAttribute('aria-pressed'), 'false');
  assert.equal(page.element('page-picker').hidden, true);
  assert.equal(h.model.calls.length, 0, 'menu selection never submits a turn');
});

test('unified composer expands the real shared set and removing a source does not rebind its chat', { timeout: 30_000 }, async t => {
  const h = await setup(t); const a = await h.native.open('composer-layout'); const page = await h.open(a.token);
  const x = page.sessionId;
  const b = h.native.addTab({ title: 'B 的长标题', activate: true, creation: { kind: 'user-link', userInitiated: true, sourceTabId: a.tabId } });
  await page.wait(() => page.element('shared-count').textContent === '正在分享 2 个标签页', 'summary includes both linked sources');
  const composer = page.element('composer');
  assert.ok(composer.contains(page.element('shared-page')) && composer.contains(page.input));
  assert.equal(page.element('shared-details').hidden, true);
  page.button('shared-summary').click();
  assert.equal(page.button('shared-summary').getAttribute('aria-expanded'), 'true');
  assert.equal(page.element('shared-options').children.length, 2);
  const row = (id: string) => page.element('shared-options').querySelector<HTMLElement>(`.shared-row[data-tab-id="${id}"]`)!;
  const bRow = row(b.tabId); assert.ok(bRow.textContent?.includes('当前标签页'));
  const remove = row(a.tabId).querySelector('button')!; remove.focus(); remove.click();
  await page.wait(() => page.element('shared-count').textContent === '正在分享 1 个标签页'
    && !page.sharingPending && !page.button('add-pages').disabled, 'remove only A from shared set');
  assert.equal(page.sessionId, x); assert.equal(b.tab.record.bindingSessionId, x);
  assert.equal(row(b.tabId), bRow, 'remaining shared source keeps its DOM identity');
  assert.equal(page.dom.window.document.activeElement, page.input, '2-to-1 does not leave focus on the hidden multi-summary');
  assert.equal(page.element('shared-single').hidden, false);
  assert.ok(page.element('shared-single').title.includes('B 的长标题'));
  page.input.dispatchEvent(new page.dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(page.element('shared-details').hidden, true);
  page.button('add-pages').click();
  const aCheckbox = page.element('page-options').querySelector<HTMLInputElement>(`input[data-tab-id="${a.tabId}"]`)!;
  assert.equal(aCheckbox.checked, false); assert.equal(page.button('add-pages').getAttribute('aria-expanded'), 'true'); assert.equal(page.button('add-pages').getAttribute('aria-label'), '关闭添加菜单');
  page.closePicker();
  page.edit('对比框不应改变聊天'); await page.wait(() => !page.button('send').disabled, 'layout question ready to send'); page.button('send').click();
  await page.wait(() => page.rows('assistant').includes('fixture-answer-1') && page.button('stop').hidden, 'same official chat after layout actions');
  assert.deepEqual(h.native.requests.filter(request => request.method === 'context/read').map(request => request.payload.document.tabId), [b.tabId]);
  page.button('shared-summary').click(); page.currentSharing().focus();
  h.native.addTab({ title: '换一个聊天', activate: true });
  await page.wait(() => page.sessionId !== x && page.element('messages').childElementCount > 0, 'switch while an inline details control owns focus');
  assert.equal(page.element('shared-details').hidden, true);
  assert.equal(page.dom.window.document.activeElement, page.button('add-pages'), 'closing the picker leaves its visible entry focused');
});

test('history menu is keyboard accessible and loads a historical session in the current native tab', { timeout: 30_000 }, async t => {
  const h = await setup(t); const scope = await h.native.open('menu-layout'); const page = await h.open(scope.token);
  page.edit('这是对话的标题'); await page.wait(() => !page.button('send').disabled, 'history title question ready to send'); page.button('send').click();
  await page.wait(() => page.rows('assistant').includes('fixture-answer-1') && page.button('stop').hidden, 'first official message');
  const x = page.sessionId; assert.equal(page.element('conversation-title').textContent, '这是对话的标题');
  assert.equal(page.element('history-panel').hidden, true);
  page.button('more').focus(); page.button('more').click();
  assert.equal(page.button('more').getAttribute('aria-expanded'), 'true');
  assert.equal(page.dom.window.document.querySelector('#history-tools'), null);
  page.button('more').dispatchEvent(new page.dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  assert.equal(page.element('history-panel').hidden, true); assert.equal(page.dom.window.document.activeElement, page.button('more'));
  h.native.addTab({ title: '独立页 E', activate: true });
  await page.wait(() => page.sessionId !== x && page.element('messages').childElementCount > 0, 'another chat');
  assert.equal(page.element('conversation-title').textContent, '新对话');
  page.button('more').click(); page.openHistory(x);
  await page.wait(() => page.sessionId === x && page.rows('assistant').includes('fixture-answer-1'), 'history retains original official chat');
  assert.equal(page.element('history-panel').hidden, true);
  assert.equal(page.dom.window.document.activeElement, page.button('more'));
  assert.equal(h.native.requests.filter(request => request.method === 'context/open-session').length, 1);
});

test('closing shared details on a new conversation prevents a late removal from changing the new draft', { timeout: 30_000 }, async t => {
  const h = await setup(t); const scope = await h.native.open('layout-late-remove'); const page = await h.open(scope.token);
  const x = page.sessionId;
  const remove = page.button('remove-single');
  const gate = h.native.pauseNextShare(); t.after(() => gate.resume());
  remove.focus(); remove.click(); await gate.entered;
  h.native.addTab({ title: '独立 E', activate: true }); gate.resume();
  await page.wait(() => page.sessionId !== x && page.element('messages').childElementCount > 0, 'late removal stays with its accepted conversation');
  const y = page.sessionId; page.edit('Y 的新草稿');
  await page.wait(() => page.element('shared-count').textContent === '正在分享 1 个标签页', 'new conversation source visible');
  assert.equal(page.element('shared-details').hidden, true); assert.equal(page.sessionId, y); assert.equal(page.input.value, 'Y 的新草稿');
  assert.equal(h.model.calls.length, 0);
});

test('zero sharing hides the source row and plus can restore it without losing the chat or draft', { timeout: 30_000 }, async t => {
  const h = await setup(t); const scope = await h.native.open('single-share-layout'); const page = await h.open(scope.token);
  const id = page.sessionId; page.edit('留在输入框的草稿');
  assert.equal(page.element('shared-single').hidden, false); assert.equal(page.button('shared-summary').hidden, true);
  assert.ok(page.element('shared-single').title.includes(scope.surface.record.title));
  assert.equal(page.element('shared-single-title').textContent, '正在分享 1 个标签页', 'single share uses the same compact count as multiple shares');
  page.button('remove-single').focus(); page.button('remove-single').click();
  await page.wait(() => !page.sharingPending && page.element('shared-count').textContent === '未共享标签页', 'last page removed');
  assert.equal(page.element('shared-page').hidden, true, 'do not reserve a row for absent sources');
  assert.equal(page.element('shared-details').hidden, true); assert.equal(page.button('shared-summary').hidden, true);
  assert.equal(page.dom.window.document.activeElement, page.input, 'last source removal returns focus to the existing input');
  assert.equal(page.element('page-picker').hidden, true);
  page.button('add-pages').click(); assert.equal(page.element('shared-details').hidden, true);
  assert.equal(page.element('page-picker').hidden, false); assert.equal(page.button('add-pages').getAttribute('aria-expanded'), 'true'); assert.equal(page.button('add-pages').getAttribute('aria-label'), '关闭添加菜单');
  page.currentSharing().click();
  await page.wait(() => !page.sharingPending && !page.element('shared-single').hidden, 'shared first tab from plus menu');
  assert.equal(page.element('shared-page').hidden, false);
  assert.equal(page.button('shared-summary').hidden, true); page.closePicker();
  assert.equal(page.input.value, '留在输入框的草稿'); assert.equal(page.sessionId, id);
  assert.equal(h.native.requests.filter(request => request.method === 'context/read').length, 0);
});

test('quick candidates, all tabs and back preserve selection; a late acknowledgement cannot focus a retired submenu', { timeout: 30_000 }, async t => {
  const h = await setup(t); const scope = await h.native.open('picker-subpages'); const page = await h.open(scope.token);
  for (let i = 0; i < 5; i++) h.native.addTab({ tabId: `candidate-${i}`, title: `候选网页 ${i}`, creation: { kind: 'independent', userInitiated: true } });
  page.button('add-pages').click();
  await page.wait(() => page.element('page-options').children.length === 3, 'quick view is limited to three candidates');
  const gate = h.native.pauseNextShare(); t.after(() => gate.resume());
  page.currentSharing().focus(); page.currentSharing().click(); await gate.entered;
  page.button('picker-more').click(); assert.equal(page.element('page-options').children.length, 6);
  assert.equal(page.dom.window.document.activeElement, page.button('picker-back'));
  const retired = page.element('page-options').querySelector<HTMLInputElement>('input[data-tab-id="candidate-4"]')!;
  page.button('picker-back').click(); assert.equal(page.element('page-options').children.length, 3); assert.equal(retired.isConnected, false);
  retired.disabled = false; retired.checked = false; retired.click();
  page.closePicker(); page.input.focus(); page.edit('关闭菜单后继续输入'); gate.resume();
  await page.wait(() => !page.sharingPending, 'accepted share acknowledgement');
  assert.equal(page.dom.window.document.activeElement, page.input); assert.equal(page.input.value, '关闭菜单后继续输入');
  assert.ok(h.native.requests.filter(request => request.method === 'context/pins').every(request => !request.payload.tabIds.includes('candidate-4')));
  assert.equal((await h.native.browser.state(scope.id)).sharedTabs.length, 0);
  assert.equal(page.element('page-picker').hidden, true);
});

test('single-share X removes B when active A is not shared, without closing tabs or changing the chat', { timeout: 30_000 }, async t => {
  const h = await setup(t); const scope = await h.native.open('single-target'); const page = await h.open(scope.token); const id = page.sessionId;
  page.button('remove-single').click(); await page.wait(() => !page.sharingPending && page.element('shared-count').textContent === '未共享标签页', 'unshare A');
  const b = h.native.addTab({ title: '唯一共享的 B', activate: true, creation: { kind: 'user-link', userInitiated: true, sourceTabId: scope.tabId } });
  await page.wait(() => !page.element('shared-single').hidden && page.element('shared-single').title.includes('唯一共享的 B'), 'B is the only shared source');
  assert.equal(page.element('shared-single-title').textContent, '正在分享 1 个标签页');
  assert.equal(page.button('remove-single').getAttribute('aria-label'), '取消共享：唯一共享的 B', 'the removal still names the actual shared page, not the unshared active page');
  h.native.activate(scope.tabId); await page.wait(() => page.currentPage.startsWith('未共享：'), 'active A is still unshared');
  page.button('remove-single').click(); await page.wait(() => !page.sharingPending && page.element('shared-single').hidden, 'B removed through the single-share X');
  const state = await h.native.browser.state(scope.id); assert.equal(state.sharedTabs.length, 0); assert.equal(state.tabs.length, 2);
  assert.equal(state.activeTabId, scope.tabId); assert.equal(page.sessionId, id); assert.equal(b.tab.record.bindingSessionId, id);
});

test('sharing an independent tab with no sent messages preserves its own chat and draft', { timeout: 30_000 }, async t => {
  const h = await setup(t);
  const scope = await h.native.open('share-blank-chat');
  const page = await h.open(scope.token);
  const a = page.sessionId;
  page.edit('A 已发送的问题');
  await page.wait(() => !page.button('send').disabled, 'A ready to send');
  page.button('send').click();
  await page.wait(() => page.rows('assistant').includes('fixture-answer-1')
    && page.button('stop').hidden, 'A has its own history');

  const b = h.native.addTab({ title: '已有草稿的 B', activate: true });
  await page.wait(() => !!page.sessionId && page.sessionId !== a && !page.input.disabled,
    'B initializes its independent chat without sending a message');
  const bChat = page.sessionId;
  assert.deepEqual(page.rows('user'), []);
  page.edit('B 尚未发送的草稿');

  h.native.activate(scope.tabId);
  await page.wait(() => page.sessionId === a && !page.button('add-pages').disabled, 'back to A');
  const c = h.native.addTab({ title: '未打开助手的 C' });
  page.button('add-pages').click();
  const choice = (tabId: string) => page.element('page-options')
    .querySelector<HTMLInputElement>(`input[data-tab-id="${tabId}"]`);
  for (const tabId of [b.tabId, c.tabId]) {
    await page.wait(() => choice(tabId)?.disabled === false, 'page available for sharing');
    choice(tabId)!.click();
    await page.wait(() => !page.sharingPending && choice(tabId)?.checked === true, 'share accepted in A');
  }
  page.closePicker();
  assert.equal(c.tab.record.bindingSessionId, null, 'sharing never initializes an unopened chat');

  h.native.activate(b.tabId);
  await page.wait(() => page.sessionId === bChat && page.input.value === 'B 尚未发送的草稿',
    'B keeps its unsent draft');
  assert.deepEqual(page.rows('user'), []);
  assert.deepEqual(page.rows('assistant'), []);
  assert.equal(page.currentPage, '共享：已有草稿的 B');
  assert.equal(page.button('continue-shared-conversation').hidden, true);

  h.native.activate(c.tabId);
  await page.wait(() => !!page.sessionId && page.sessionId !== a && page.sessionId !== bChat
    && !page.button('continue-shared-conversation').hidden, 'C remains independent and offers A explicitly');
  assert.deepEqual(page.rows('user'), []);
  assert.equal(c.tab.record.bindingSessionId, page.sessionId);
  const independentC = page.sessionId;
  const replacedOffer = page.button('continue-shared-conversation');
  h.native.activate(b.tabId);
  await page.wait(() => page.sessionId === bChat && !replacedOffer.isConnected, 'moving tabs retires the old offer');
  replacedOffer.click();
  assert.equal(b.tab.record.bindingSessionId, bChat);
  h.native.activate(c.tabId);
  await page.wait(() => page.sessionId === independentC && !page.button('continue-shared-conversation').hidden,
    'C gets its own fresh offer after re-selection');
  page.button('continue-shared-conversation').click();
  await page.wait(() => page.sessionId === a && page.rows('user').includes('A 已发送的问题'),
    'C joins A after the user clicks continue');
  assert.deepEqual(page.rows('user'), ['A 已发送的问题']);
  assert.equal(c.tab.record.bindingSessionId, a);
  assert.equal(h.model.calls.length, 1, 'displaying a shared conversation does not send a prompt');
  page.edit('从 C 继续问 A');
  await page.wait(() => !page.button('send').disabled, 'shared chat can send');
  page.button('send').click();
  await page.wait(() => page.rows('assistant').includes('fixture-answer-2') && page.button('stop').hidden,
    'the same A conversation receives the prompt from C');
  const aRows = await h.host.sessionQuery.readSurface(a as SessionId);
  assert.ok(aRows.events.some(event => event.type === 'user/message' &&
    event.data.content.some(block => block.type === 'text' && block.text === '从 C 继续问 A')));
  assert.equal(c.tab.record.bindingSessionId, a);
  page.edit('A 的共享草稿');
  h.native.activate(scope.tabId);
  await page.wait(() => page.sessionId === a && page.input.value === 'A 的共享草稿'
    && page.currentPage === '共享：页面 tab-share-blank-chat',
    'A and C show one conversation draft');
  h.native.activate(c.tabId);
  await page.wait(() => page.currentPage === '共享：未打开助手的 C', 'C is active again');
  page.toggleCurrentSharing();
  await page.wait(() => page.currentPage === '未共享：未打开助手的 C', 'C revokes only its page share');
  assert.equal(page.sessionId, a);
  assert.deepEqual(page.rows('user'), ['A 已发送的问题', '从 C 继续问 A']);
  assert.equal(page.input.value, 'A 的共享草稿');

  page.button('new').click();
  await page.wait(() => !!page.sessionId && page.sessionId !== a && page.sessionId !== independentC
    && page.input.value === '' && !page.input.disabled, 'explicit new chat separates C');
  assert.deepEqual(page.rows('user'), []);
  assert.equal(c.tab.record.bindingSessionId, page.sessionId);
  h.native.activate(scope.tabId);
  await page.wait(() => page.sessionId === a && page.input.value === 'A 的共享草稿'
    && page.rows('user').includes('从 C 继续问 A'), 'A still has the original shared conversation and draft');
});

test('preparation progress makes no unconfirmed read claim and actions wait for the official turn end', { timeout: 30_000 }, async t => {
  const h = await setup(t); const scope = await h.native.open('generation-layout'); const page = await h.open(scope.token);
  const read = h.native.pauseNextRead(); t.after(() => read.resume());
  page.edit('hold-for-stop'); await page.wait(() => !page.button('send').disabled, 'preparation question ready to send'); page.button('send').click(); await read.entered;
  await page.wait(() => page.element('messages').querySelector<HTMLElement>('.turn-progress')?.hidden === false, 'native preparation has inline progress');
  assert.equal(page.element('messages').querySelector('.turn-progress')?.textContent, '正在准备本轮请求…');
  assert.equal(page.element('status').textContent, ''); assert.equal(h.model.calls.length, 0);
  read.resume();
  await page.wait(() => page.rows('assistant').length === 1 && !page.button('stop').hidden, 'live partial answer');
  const turn = page.element('messages').querySelector<HTMLElement>('.assistant-turn')!;
  assert.equal(turn.querySelector<HTMLElement>('.answer-actions')!.hidden, true);
  assert.equal(turn.querySelector<HTMLButtonElement>('.copy-answer')!.hidden, true);
  assert.equal(turn.querySelector<HTMLElement>('.answer-sources')!.hidden, true);
  page.button('stop').click(); await page.wait(() => page.button('stop').hidden && turn.querySelector<HTMLElement>('.answer-actions')!.hidden === false, 'official abort settles partial answer actions');
  assert.equal(turn.querySelector<HTMLButtonElement>('.copy-answer')!.hidden, false);
  assert.equal(turn.querySelector<HTMLElement>('.answer-sources')!.hidden, false);
});

test('source sheet preserves its true scope and Escape is reserved for the native modal above a background disclosure', { timeout: 30_000 }, async t => {
  const h = await setup(t); const scope = await h.native.open('source-sheet'); const page = await h.open(scope.token);
  const b = h.native.addTab({ title: 'B 的资料', activate: true, creation: { kind: 'user-link', userInitiated: true, sourceTabId: scope.tabId } });
  await page.wait(() => page.element('shared-count').textContent === '正在分享 2 个标签页', 'two sources');
  page.toggleCurrentSharing(); await page.wait(() => !page.sharingPending && !page.element('shared-single').hidden, 'B stays current but unshared');
  page.edit('仅参考实际共享资料'); await page.wait(() => !page.button('send').disabled, 'source-sheet question ready to send'); page.button('send').click();
  await page.wait(() => page.rows('assistant').length === 1 && page.button('stop').hidden, 'source-bearing answer');
  const open = page.element('messages').querySelector<HTMLButtonElement>('.source-toggle')!; open.focus(); open.click();
  const dialog = page.element('messages').querySelector<HTMLDialogElement>('dialog')!;
  assert.equal(dialog.open, true); assert.ok([...dialog.querySelectorAll('.source-notice')].some(note => note.textContent?.includes('发问时所在页面未共享')));
  assert.equal(dialog.querySelectorAll('.source-card').length, 1); assert.equal(dialog.querySelector('img'), null);
  assert.equal(dialog.querySelector('a')?.getAttribute('href'), scope.surface.record.url);
  dialog.close();
  // Make a background multi-share disclosure, then open the already completed source sheet.
  page.toggleCurrentSharing(); await page.wait(() => !page.sharingPending && page.element('shared-count').textContent === '正在分享 2 个标签页', 're-add B'); page.closePicker();
  page.button('shared-summary').click(); open.click(); assert.equal(dialog.open, true);
  const escape = new page.dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }); dialog.dispatchEvent(escape);
  assert.equal(escape.defaultPrevented, false, 'the background page must not cancel the native dialog Escape action');
  assert.equal(page.element('shared-details').hidden, false, 'Escape cannot act on the covered shared list');
  dialog.querySelector<HTMLButtonElement>('[aria-label="返回对话"]')!.click(); assert.equal(dialog.open, false);
  assert.equal(page.dom.window.document.activeElement, open); assert.equal(page.sessionId, b.tab.record.bindingSessionId);
});

test('cached native favicons update shared tabs, picker and completed sources without changing the conversation or reading pages', { timeout: 30_000 }, async t => {
  const png = (red: number) => {
    const chunk = (type: string, bytes: Buffer) => { const body = Buffer.concat([Buffer.from(type), bytes]), size = Buffer.alloc(4), checksum = Buffer.alloc(4); size.writeUInt32BE(bytes.length); checksum.writeUInt32BE(crc32(body)); return Buffer.concat([size, body, checksum]); };
    const header = Buffer.alloc(13); header.writeUInt32BE(1); header.writeUInt32BE(1, 4); header[8] = 8; header[9] = 6;
    return 'data:image/png;base64,' + Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), chunk('IHDR', header), chunk('IDAT', deflateSync(Buffer.from([0,red,70,180,255]))), chunk('IEND', Buffer.alloc(0))]).toString('base64');
  };
  const h = await setup(t), scope = await h.native.open('favicons');
  const red = png(200), blue = png(20); scope.surface.record = { ...scope.surface.record, faviconDataUrl: red }; h.native.emitChanged();
  const page = await h.open(scope.token), id = page.sessionId;
  const sharedIcon = () => page.element('shared-single').querySelector<HTMLImageElement>('.shared-icons img')?.src;
  await page.wait(() => sharedIcon() === red, 'cached native page icon');
  page.button('add-pages').click(); assert.equal(page.element('page-options').querySelector('img')?.getAttribute('src'), red); page.closePicker();
  page.edit('总结资料'); await page.wait(() => !page.button('send').disabled, 'favicon source question ready to send'); page.button('send').click();
  await page.wait(() => page.button('stop').hidden && !!page.element('messages').querySelector('.source-toggle img'), 'completed source icon');
  const reads = h.native.requests.filter(request => request.method === 'context/read').length;
  scope.surface.record = { ...scope.surface.record, faviconDataUrl: blue }; h.native.emitChanged();
  await page.wait(() => sharedIcon() === blue && page.element('messages').querySelector('.source-toggle img')?.getAttribute('src') === blue, 'same-count icon update');
  assert.equal(page.sessionId, id); assert.equal(h.model.calls.length, 1);
  assert.equal(h.native.requests.filter(request => request.method === 'context/read').length, reads, 'icons are display metadata, not page-reading authority');
  scope.surface.record = { ...scope.surface.record, faviconDataUrl: undefined }; h.native.emitChanged();
  await page.wait(() => !sharedIcon() && !!page.element('shared-single').querySelector('.page-icon svg'), 'missing favicon falls back');
});


test('pending shared-page mutation and a new global model default cannot retarget the current conversation', { timeout: 30000 }, async t => {
  const h = await setup(t);
  h.model.listModels = async provider => ['fixture', 'alternate'].map(id => ({ provider, id, name: id === 'fixture' ? 'BASE ROUTE' : 'ALTERNATE ROUTE' }));
  const scope = await h.native.open('share-default-sequence'), page = await h.open(scope.token), sid = page.sessionId as SessionId;
  // Establish a durable explicit route: a blank SID intentionally inherits a live global default.
  h.host.agents.get(sid)!.model.select({ provider: 'fixture-only', model: 'fixture' });
  const original = h.host.agents.get(sid)!.model.current();
  page.toggleCurrentSharing(); await page.wait(() => !page.sharingPending && page.element('shared-summary').textContent!.includes('未共享'), 'initial unshare');
  page.edit('SHARED MODEL QUESTION');
  const gate = h.native.pauseNextShare(); let entered = false; void gate.entered.then(() => { entered = true; });
  try {
    page.toggleCurrentSharing(); await page.wait(() => entered && page.sharingPending, 'actual shared mutation held');
    assert.equal(page.button('send').disabled, true);
    await h.host.agentDefaultModel.saveSelection({ provider: 'fixture-only', model: 'alternate' });
    assert.deepEqual(h.host.agents.get(sid)!.model.current(), original, 'global default does not select a model on A');
    assert.equal(page.sessionId, sid); assert.equal(page.input.value, 'SHARED MODEL QUESTION');
    gate.resume(); await page.wait(() => !page.sharingPending && !page.button('model-toggle').disabled, 'shared facts and catalog settled');
    assert.deepEqual(h.host.agents.get(sid)!.model.current(), original, 'releasing share cannot silently switch A either');
    page.button('model-toggle').click();
    await page.wait(() => !!page.element('model-picker').querySelector('[data-model-key="fixture-only/alternate"]'), 'alternate route available');
    page.element('model-picker').querySelector<HTMLButtonElement>('[data-model-key="fixture-only/alternate"]')!.click();
    await page.wait(() => page.element('model-toggle').textContent!.includes('ALTERNATE ROUTE') && !page.button('send').disabled, 'official explicit selection');
    page.button('send').click(); await page.wait(() => page.rows('assistant').includes('fixture-answer-1') && page.element('jump-latest').dataset.running === 'false', 'selected route completes');
    assert.equal(h.model.calls.length, 1); assert.equal(h.model.calls[0]!.model, 'alternate');
    const material = await h.host.sessionQuery.readSession(sid);
    assert.equal(browserFacts(material.events).at(-1)!.status, 'ready');
    assert.equal(browserFacts(material.events).at(-1)!.sources[0]?.id, scope.tabId);
    assert.equal((await h.native.browser.state(scope.id)).sessionId, sid); assert.deepEqual(page.errors, []);
  } finally { gate.resume(); }
});

test('export after unsharing and same-URL navigation uses committed conversation evidence without reading the replacement', { timeout: 30000 }, async t => {
  const h = await setup(t), scope = await h.native.open('share-export-sequence'); let view = '';
  h.native.navigate(scope.tabId, { text: 'BODY-READ-BEFORE-REVOCATION' });
  const page = await h.open(scope.token, undefined, undefined, async request => { view = request.headers.get('x-aegis-view') || view; });
  h.native.selectText(scope.tabId, 'QUOTE-READ-BEFORE-REVOCATION'); h.native.offerSelection(scope.tabId);
  await page.wait(() => page.element('quote-text')?.textContent?.includes('QUOTE-READ-BEFORE-REVOCATION') && !page.button('send').disabled, 'quote ready');
  page.edit('EXPORT ORIGINAL MATERIAL'); page.button('send').click();
  await page.wait(() => page.rows('assistant').includes('fixture-answer-1') && page.element('jump-latest').dataset.running === 'false', 'formal answer settled');
  const sid = page.sessionId as SessionId;
  assert.match(JSON.stringify(h.model.calls[0]!.messages), /BODY-READ-BEFORE-REVOCATION/);
  page.toggleCurrentSharing(); await page.wait(() => !page.sharingPending && page.element('shared-summary').textContent!.includes('未共享'), 'explicitly revoked');
  const priorReads = h.native.requests.filter(row => row.method === 'context/read').length;
  const priorDocument = (await h.native.browser.state(scope.id)).document!, url = priorDocument.url;
  h.native.navigate(scope.tabId, { url, text: 'BODY-UNREAD-AFTER-REVOCATION' });
  const replacement = (await h.native.browser.state(scope.id)).document!;
  assert.equal(replacement.url, url); assert.notEqual(replacement.documentId, priorDocument.documentId);
  await page.wait(() => !page.sharingPending && !page.input.disabled, 'replacement metadata settled');
  assert.ok(view);
  const md = await h.call(scope.token, '/bridge/session/export-markdown', { sessionId: sid, versions: [] }, view);
  assert.equal(md.status, 200); const markdown = await md.text();
  assert.match(markdown, /QUOTE-READ-BEFORE-REVOCATION/); assert.match(markdown, /EXPORT ORIGINAL MATERIAL/); assert.match(markdown, /fixture-answer-1/);
  const log = await h.call(scope.token, '/bridge/session/export-log', { sessionId: sid }, view);
  assert.equal(log.status, 200); const jsonl = await log.text(), lines = jsonl.trim().split('\n').map(row => JSON.parse(row));
  assert.equal(lines[0].id, sid); assert.equal(lines[0].restorable, false); assert.ok(lines.some(row => row.type === 'turn/end' && row.data.reason.kind === 'completed'));
  for (const text of [markdown, jsonl, JSON.stringify((await h.host.sessionQuery.readSession(sid)).events)]) assert.doesNotMatch(text, /BODY-UNREAD-AFTER-REVOCATION/);
  assert.equal(h.native.requests.filter(row => row.method === 'context/read').length, priorReads, 'export cannot reacquire revoked page body');
  assert.equal(h.model.calls.length, 1); assert.equal((await h.native.browser.state(scope.id)).enabled, false); assert.deepEqual(page.errors, []);
});


test('shared page with no readable document explains only the captured facts, preserves history and makes zero new reads', { timeout: 30000 }, async t => {
  const h = await setup(t), scope = await h.native.open('shared-unreadable-notice'), page = await h.open(scope.token);
  page.edit('先记录旧页面'); await page.wait(() => !page.button('send').disabled, 'first source ready'); page.button('send').click();
  await page.wait(() => page.rows('assistant').includes('fixture-answer-1') && page.element('jump-latest').dataset.running === 'false', 'old context completed');
  const before = h.native.requests.filter(row => row.method === 'context/read').length;
  h.native.navigate(scope.tabId, { documentId: null, text: '' });
  await page.wait(() => !page.sharingPending && !page.input.disabled, 'same shared tab has no readable document');
  assert.equal((await h.native.browser.state(scope.id)).enabled, true);
  page.edit('没有当前页正文也可以解释书签'); await page.wait(() => !page.button('send').disabled, 'ordinary question remains available'); page.button('send').click();
  await page.wait(() => page.rows('assistant').includes('fixture-answer-2') && page.element('jump-latest').dataset.running === 'false', 'ordinary answer completed');
  const facts = browserFacts((await h.host.sessionQuery.readSession(page.sessionId as SessionId)).events), latest = facts.at(-1)!;
  assert.equal(latest.status, 'not-shared'); assert.deepEqual(latest.sources, []);
  assert.equal(latest.messagePage?.shared, true); assert.equal(latest.messagePage?.readable, false);
  assert.equal(h.native.requests.filter(row => row.method === 'context/read').length, before, 'no readable identity means zero new extraction attempts');
  const notice = () => page.element('messages').querySelector<HTMLElement>('.assistant-turn[data-turn="2"] .turn-notice');
  assert.equal(notice()!.hidden, true, 'missing-page bookkeeping is not appended as reassurance text');
  const body = notice()!.textContent!;
  assert.equal(page.element('messages').querySelector<HTMLElement>('.assistant-turn[data-turn="2"] .answer-sources')!.hidden, true, 'missing body never opens an empty sources dialog');
  assert.equal(page.rows('assistant').length, 2); assert.equal(page.element('messages').querySelectorAll('.page-sources .source-card').length, 1, 'older evidence remains distinct');
  page.toggleCurrentSharing(); await page.wait(() => !page.sharingPending && page.element('shared-summary').textContent!.includes('未共享'), 'current live grant revoked');
  assert.equal(notice()!.textContent, body, 'historical notice never follows the live permission');
  assert.deepEqual(page.errors, []);
});

test('model configuration from picker reports its failed fixed settings request while history is already closed', {timeout:30000}, async t=>{
  const h=await setup(t), scope=await h.native.open('picker-settings-failure');let requests=0;
  const page=await h.open(scope.token,undefined,undefined,async request=>{
    if(new URL(request.url).pathname==='/bridge/browser/settings') {requests++;return Response.json({error:'PRIVATE-SETTINGS-FAILURE'},{status:503});}
  });
  const sid=page.sessionId;
  await page.wait(()=>!page.button('model-toggle').disabled,'actual model catalog enables the picker');
  assert.equal(page.element('history-panel').hidden,true);
  page.button('model-toggle').click();
  const configure=page.element('model-picker').querySelector<HTMLButtonElement>('.model-configure')!;
  assert.equal(page.element('model-picker').hidden,false,'the configure action must be visible through its parent');
  assert.ok(configure && !configure.hidden && !configure.disabled);
  configure.click();
  await page.wait(()=>requests===1&&page.element('status').classList.contains('error'),'picker settings failure visible',true);
  assert.match(page.element('status').textContent!,/设置页打开结果未能确认/);
  assert.doesNotMatch(page.element('status').textContent!,/PRIVATE/);
  assert.equal(page.sessionId,sid);assert.equal(h.model.calls.length,0);
});

for(const timing of ['error-before-binding','error-after-binding'] as const) test(`fixed settings failure survives ${timing}`,{timeout:30000},async t=>{
  const h=await setup(t),scope=await h.native.open('settings-order-'+timing);
  const other=(await h.host.sessionController.create({})).sessionId;
  const following=Promise.withResolvers<void>(),releaseFollow=Promise.withResolvers<void>();
  const asked=Promise.withResolvers<void>(),releaseError=Promise.withResolvers<void>();let requests=0;
  t.after(()=>{releaseFollow.resolve();releaseError.resolve();});
  const page=await h.open(scope.token,undefined,undefined,async request=>{
    const path=new URL(request.url).pathname;
    if(path==='/bridge/stream/open') {
      const body=await request.clone().json();
      if(body.endpoint==='session/follow'&&body.payload?.args?.request?.address?.sessionId===other) {following.resolve();await releaseFollow.promise;}
    }
    if(path==='/bridge/browser/settings') {requests++;asked.resolve();await releaseError.promise;return Response.json({error:'PRIVATE_ORDER_FAILURE'},{status:503});}
  });
  h.native.addTab({title:'延迟加载设置',activate:true,bindingSessionId:other,creation:{kind:'history',userInitiated:true}});
  await following.promise;
  await page.wait(()=>page.sessionId===other,'new selection intent is visible');
  page.edit('设置期间保留的草稿');page.button('more').click();
  await page.wait(()=>!page.element('history-panel').hidden&&!page.button('conversation-settings-open').disabled,'fixed navigation remains actionable while history loads');
  page.button('conversation-settings-open').click();await asked.promise;
  assert.equal(page.element('history-panel').hidden,true);
  if(timing==='error-before-binding') {
    releaseError.resolve();
    await page.wait(()=>!page.button('conversation-settings-open').disabled,'error facade settles before history binding',true);
    releaseFollow.resolve();
  } else {
    releaseFollow.resolve();
    await page.wait(()=>!page.button('model-toggle').disabled,'history binding settles before settings error');
    releaseError.resolve();
  }
  await page.wait(()=>!page.button('model-toggle').disabled&&page.element('status').classList.contains('error'),'binding keeps the new settings error',true);
  assert.match(page.element('status').textContent!,/设置页打开结果未能确认/);assert.doesNotMatch(page.element('status').textContent!,/PRIVATE/);
  assert.equal(page.input.value,'设置期间保留的草稿');assert.equal(page.sessionId,other);assert.equal(requests,1);assert.equal(h.model.calls.length,0);
});

test('模板只改当前会话草稿，替换和撤销都不启动模型', {timeout: 20_000}, async t => {
  const h = await setup(t), a = await h.native.open('draft-prompts');
  const page = await h.open(a.token);
  const click = (name: string) => {
    const candidates = page.dom.window.document.querySelectorAll<HTMLButtonElement>('.draft-prompts button');
    const button = Array.from(candidates).find(button => button.textContent === name);
    assert.ok(button && !button.closest('[hidden]'));
    button.click();
  };
  page.edit('原稿');
  click('摘要');
  assert.match(page.input.value, /^原稿\n请总结/);
  click('替换原稿');
  assert.doesNotMatch(page.input.value, /原稿/);
  click('撤销');
  assert.equal(page.input.value, '原稿');
  click('更多模板');
  click('比较');
  assert.match(page.input.value, /^原稿\n请比较/);
  assert.equal(h.model.calls.length, 0);
});
