import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {mkdir, mkdtemp, rm, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {ToolCallId, type GenerateOptions, type StreamChunk} from '@deepseek-ai/dsh-llm';
import {defineTool} from '@deepseek-ai/dsh-tools';
import {startAssistantHost} from '../src/host/host.ts';
import type {BrowserContextProvider, BrowserContextPreparation} from '../src/host/browser-context.ts';
import type {BrowserNavigationReceipt} from '../src/browser/navigation.ts';
import {createTestClient} from './support/client.ts';
import {FixtureModel, inProcessCarrier, publishedClientModules, waitFor} from './support/runtime.ts';
import {createNativeFixture} from './support/native.ts';
import {snapshotContext} from '../src/host/browser-context.ts';
import {resolveBrowserSnapshot} from '../src/host/browser-context-retention.ts';

const ref = '12345678-1234-1234-1234-123456789abc';
const destination = 'https://second.example/paper';
const receipt = (operation: 'navigate' | 'activate', targetId: string, created = false): BrowserNavigationReceipt => ({
  kind: 'aegis-browser-navigation', operation, sourceId: operation === 'activate' ? 'source' : 'frozen-blank', targetId, dispatch: 'dispatched', ...(created ? {createdTabId: targetId} : {}),
  navigation: operation === 'activate' ? {status: 'not-requested'} : {status: 'committed', displayUrl: destination},
  presentation: {status: 'shown'},
} as const);
const call = (name: string, args: object, index: number): StreamChunk[] => [
  {type: 'block-start', index: 0, blockType: 'tool-call'},
  {type: 'block-end', index: 0, block: {type: 'tool-call', id: ToolCallId('navigation-' + index), name, arguments: JSON.stringify(args)}},
  {type: 'finish', reason: {kind: 'tool-calls'}},
];
const answer = (): StreamChunk[] => [{type: 'block-start', index: 0, blockType: 'text'},
  {type: 'block-end', index: 0, block: {type: 'text', text: 'CONTROLLED ANSWER'}}, {type: 'finish', reason: {kind: 'stop'}}];

for (const newDocument of [false, true]) test(`actual Host publishes a ${newDocument ? 'same-origin new-document' : 'same-document'} navigation readback without granting or opening CU`, {timeout: 30000}, async t => {
  const url = 'https://example.test/long-document#clean-up', body = 'READBACK-CURRENT-CLEAN-UP-BODY', token = randomUUID();
  let navigations = 0;
  const native = createNativeFixture({navigationVersion: 2, linkedReadSupported: true,
    navigationReply(method, payload) {
      if (method === 'context/navigation-bind') return {token, sourceId: payload.sourceId, sourceStamp: payload.sourceStamp};
      if (method === 'context/navigation-end') return {ended: true};
      assert.equal(payload.operation, 'navigate'); assert.equal(payload.target, 'current'); assert.equal(payload.sourceId, 'A');
      native.navigate('A', {url, documentId: newDocument ? 'new-guide-document' : 'document-A', text: body}); ++navigations;
      for (const grant of source.context.grants.values()) grant.documents = grant.documents.filter(document => document.tabId !== 'A');
      return {operation: 'navigate', dispatch: 'dispatched', targetId: 'A', targetStamp: source.tab.linkedStamp,
        navigation: {status: 'committed', url}, presentation: {status: 'shown'}};
    }, actionReply() {assert.fail('this readback must not enter CU');}});
  const model = new class extends FixtureModel {override async *stream(options: GenerateOptions) {
    this.calls.push(options);
    if (this.calls.length === 1) {yield* call('browser_navigate', {url, target: 'current'}, 1); return;}
    // Scope failures still finish normally; the business oracle below is the red.
    yield* answer();
  }}();
  const h = await harness(t, native.browser, model); t.after(() => native.close());
  native.browser.configureSessions({async createSession() {return h.sid;}, async verifySession(id) {assert.equal(id, h.sid);}});
  const source = native.addTab({tabId: 'A', url: 'https://example.test/long-document', documentId: 'document-A',
    bindingSessionId: h.sid, sharedSessionIds: [h.sid], text: 'ORIGINAL-DOCUMENT-BODY'});
  const surface = await native.open('host-readback-view'), state = await native.browser.state(surface.id); assert.ok(state.selectionKey);
  const text = '就在当前页滚到这里', input = h.binding.session.beginSubmission({mode: 'queue', text, attachments: []});
  await native.browser.bindPrompt(surface.id, h.sid, input.requestId, state.selectionKey, false,
    {id: 'actual-host-readback', signal: new AbortController().signal});
  assert.equal((await h.binding.session.prompt([{type: 'text', text}], 'queue', undefined, input.requestId)).ok, true);
  await h.finish(1);
  const events = h.host.agents.get(h.sid)!.session.snapshotEvents(), bySeq = new Map(events.map(event => [Number(event.seq), event]));
  const scope = events.flatMap(event => {const snapshot = resolveBrowserSnapshot(event, bySeq, snapshotContext); return snapshot ? [snapshot.payload] : [];}).at(-1);
  assert.ok(scope); assert.equal(scope.requestId, input.requestId); assert.equal(scope.status, 'ready');
  const capabilities = scope.capabilities;
  assert.ok(capabilities && typeof capabilities === 'object' && !Array.isArray(capabilities));
  assert.ok('pageRead' in capabilities && 'pageActions' in capabilities);
  assert.equal(capabilities.pageRead, true);
  assert.equal(capabilities.pageActions, true, 'a never-started entry may request separate approval; no CU is granted or opened by navigation');
  assert.equal(scope.sources.find(row => row.id === 'A')?.url, url);
  assert.equal(scope.sources.find(row => row.id === 'A')?.documentId, newDocument ? 'new-guide-document' : 'document-A');
  assert.ok(JSON.stringify({system: model.calls[1]?.system, messages: model.calls[1]?.messages}).includes(body));
  assert.equal(navigations, 1); assert.equal(model.calls.length, 2);
  assert.equal(native.requests.some(row => row.method.startsWith('context/action')), false);
});

test('actual Host finishes a current-page open with sharing, then supplies its body to the next ordinary question', {timeout: 30_000}, async t => {
  const body = 'ACTUAL-NEXT-TURN-OPENED-PAGE';
  const native = createNativeFixture({navigationVersion: 3, navigationSharingVersion: 1,
    navigationReply(method, payload) {
      if (method === 'context/navigation-bind') return {token: randomUUID(), sourceId: payload.sourceId, sourceStamp: payload.sourceStamp};
      if (method === 'context/navigation-end') return {ended: true};
      native.navigate('A', {url: destination, documentId: 'opened-current-document', text: body});
      return {operation: 'navigate', dispatch: 'dispatched', targetId: 'A', targetStamp: source.tab.linkedStamp,
        navigation: {status: 'committed', url: destination}, presentation: {status: 'shown'}};
    }, actionReply() {assert.fail('sharing must not authorize CU');}});
  const model = new class extends FixtureModel {override async *stream(options: GenerateOptions) {
    this.calls.push(options);
    if (this.calls.length === 1) {yield* call('browser_navigate', {url: destination, target: 'current'}, 1); return;}
    yield* answer();
  }}();
  const h = await harness(t, native.browser, model); t.after(() => native.close());
  native.browser.configureSessions({async createSession() {return h.sid;}, async verifySession(id) {assert.equal(id, h.sid);}});
  const source = native.addTab({tabId: 'A', url: 'chrome://newtab/', documentId: null, bindingSessionId: h.sid, sharedSessionIds: []});
  const surface = await native.open('host-current-sharing');
  for (const [index, text] of ['帮我打开这个网页', '这个页面写的什么'].entries()) {
    const state = await native.browser.state(surface.id);
    const input = h.binding.session.beginSubmission({mode: 'queue', text, attachments: []});
    await native.browser.bindPrompt(surface.id, h.sid, input.requestId, state.selectionKey!, false,
      {id: 'host-current-sharing-origin', signal: new AbortController().signal});
    assert.equal((await h.binding.session.prompt([{type: 'text', text}], 'queue', undefined, input.requestId)).ok, true);
    await h.finish(index + 1);
    assert.equal((await native.browser.state(surface.id)).sharedTabs.some(tab => tab.tabId === 'A'), true);
  }
  assert.ok(JSON.stringify({system: model.calls[2]?.system, messages: model.calls[2]?.messages}).includes(body));
  assert.equal(native.requests.filter(row => row.method === 'context/navigation').length, 1);
  assert.equal(native.requests.some(row => row.method === 'context/action-begin'), false);
});

async function harness(t: TestContext, provider: BrowserContextProvider, model: FixtureModel, unclassified?:()=>void) {
  const base = fileURLToPath(new URL('../.artifacts/browser-navigation-host/', import.meta.url));
  await mkdir(base, {recursive: true}); const dataRoot = await mkdtemp(join(base, 'profile-'));
  let host: Awaited<ReturnType<typeof startAssistantHost>> | undefined, carrier: ReturnType<typeof inProcessCarrier> | undefined;
  let client: Awaited<ReturnType<typeof createTestClient>> | undefined;
  let reference: ReturnType<Awaited<ReturnType<typeof createTestClient>>['sessions']['retain']> | undefined;
  t.after(async () => {reference?.release(); try {await client?.dispose();} finally {try {await carrier?.dispose();}
    finally {try {await host?.fiber.dispose();} finally {await rm(dataRoot, {recursive: true, force: true});}}}});
  host = await startAssistantHost({dataRoot, browserContext: provider, contextualTitles: false, skills: false,
    model: {provider: 'fixture-only', model: 'fixture'}, prepare(ctx) {ctx.inject(['llm','tools'], child => {
      child.llm.registerAdapter(['fixture-only'], model);
      if(unclassified)child.tools.register(defineTool({name:'retirement_unclassified',description:'Controlled undeclared effect.',parameters:{},
        output:{schema:{type:'string'},render:(_args,value)=>[{type:'text',text:value}]},
        execute:async()=>{unclassified();return 'CONTROLLED EFFECT EXECUTED';}}));
    });}});
  carrier = inProcessCarrier(host); client = await createTestClient(carrier.transport, publishedClientModules());
  await waitFor(client.connection.generation, value => value !== undefined);
  const sid = await client.sessions.create(); await client.sessions.refresh(); reference = client.sessions.retain(sid, {source: 'assistantView'});
  const binding = await reference.ready;
  const send = async (text: string) => {const submission = binding.session.beginSubmission({mode: 'queue', text, attachments: []});
    assert.equal((await binding.session.prompt([{type: 'text', text}], 'queue', undefined, submission.requestId)).ok, true); return submission.requestId;};
  const finish = async (turn: number) => {await waitFor(binding.eventSource, () => binding.eventSource.getSnapshot().entries.some(row =>
    row.event.type === 'turn/end' && row.event.data.turn === turn)); await waitFor(binding.session, value => !value.running);
    const events = binding.eventSource.getSnapshot().entries.map(row => row.event);
    const end = events.find(row => row.type === 'turn/end' && row.data.turn === turn);
    const traces = process.env.AEGIS_TEST_NAVIGATION_TRACE_DIR ?? join(base, 'traces'); await mkdir(traces, {recursive: true});
    await writeFile(join(traces, `${model.constructor.name || 'fixture'}-${turn}-${process.pid}-${Date.now()}.json`), JSON.stringify({
      sid, turn, modelCalls: model.calls.length, events: events.filter(event => event.type === 'tool/call' || event.type === 'tool/result'
        || event.type === 'turn/start' || event.type === 'turn/end'),
    }, null, 2));
    assert.equal(end?.type === 'turn/end' && end.data.reason.kind, 'completed'); return events;};
  return {sid, binding, send, finish, host};
}

for (const target of ['current', 'new'] as const) test('browser navigation from a non-readable anchor uses its own backend: ' + target, {timeout: 30_000}, async t => {
  const operations: object[] = [], ended = new Set<string>(); let cuCalls = 0;
  const provider = {
    async prepare() {return {status: 'not-shared' as const, sources: [], messagePage: {tabId: 'frozen-blank', shared: false, readable: false}};},
    browserNavigationAvailable: (_sid: string, rid: string) => !ended.has(rid),
    async navigateBrowser(request: BrowserContextPreparation & {sourceId?: string; url: string; target?: 'current' | 'new'}) {
      request.signal.throwIfAborted(); assert.equal(request.url, destination); assert.equal(request.target ?? 'current', target);
      assert.equal(request.sourceId, undefined, 'omitted public source is resolved only by the bound backend'); operations.push(request);
      return receipt('navigate', target === 'current' ? 'frozen-blank' : 'actual-created-child', target === 'new');
    },
    async endBrowserNavigation(_sid: string, rid: string) {ended.add(rid);},
    async action() {++cuCalls; throw new Error('DOM CU must not be called by browser navigation');},
    actionsAvailable: () => false, actionToolsAvailable: () => false,
  };
  const model = new class extends FixtureModel { override async *stream(options: GenerateOptions) {
    this.calls.push(options); if (this.calls.length === 1) {assert.ok(options.tools?.some(tool => tool.name === 'browser_navigate'));
      yield* call('browser_navigate', {url: destination, ...(target === 'new' ? {target: 'new'} : {})}, 1); return;}
    const last = options.messages.findLast(row => row.role === 'tool'); assert.ok(last);
    const value = JSON.parse(last.content.filter(part => part.type === 'text').map(part => part.text).join(''));
    assert.deepEqual(value, receipt('navigate', target === 'current' ? 'frozen-blank' : 'actual-created-child', target === 'new'));
    assert.ok(!JSON.stringify(value).match(/token|Stamp|documentId|inputStopped|applied/)); yield* answer();
  }}();
  const h = await harness(t, provider, model), rid = await h.send('打开论文给我看看'); await h.finish(1);
  assert.equal(operations.length, 1); assert.equal(cuCalls, 0); assert.ok(ended.has(rid), 'even a no-CU turn retires its navigation lease');
});

test('a plain chat turn retires its bound browser navigation request without opening CU', {timeout: 30_000}, async t => {
  const ended = new Set<string>(); let dispatched = 0;
  const provider = {async prepare() {return {status: 'unavailable' as const, sources: []};},
    browserNavigationAvailable: () => true, async navigateBrowser() {++dispatched; throw new Error('not requested');},
    async endBrowserNavigation(_sid: string, rid: string) {ended.add(rid);}};
  const model = new class extends FixtureModel {override async *stream(options: GenerateOptions) {this.calls.push(options); yield* answer();}}();
  const h = await harness(t, provider, model), rid = await h.send('7加8呢'); await h.finish(1);
  assert.ok(ended.has(rid)); assert.equal(dispatched, 0);
});

test('unknown creation offers one exact activation while preserving independent historical information', {timeout: 30_000}, async t => {
  let retired = false, activations = 0, clicks = 0, reads = 0; const ended = new Set<string>();
  const target = Object.freeze({kind: 'creation-only' as const, reason: 'unknown' as const,
    createdPages: [{sourceId: 'actual-child', title: 'Created paper', displayUrl: destination}]});
  const provider = {
    async prepare() {return {status: 'ready' as const, sources: [{id: 'source', documentId: 'document-source', url: 'https://first.example/',
      title: 'Source', capturedAt: '2026-11-27T00:00:00Z', text: 'CONTROLLED SOURCE', truncated: false}], messagePage: {tabId: 'source', shared: true, readable: true}};},
    browserNavigationAvailable: (_sid: string, rid: string) => !ended.has(rid),
    async activateBrowserTab(request: BrowserContextPreparation & {sourceId: string; createdOnly?: boolean}) {
      request.signal.throwIfAborted(); assert.equal(request.sourceId, 'actual-child'); assert.equal(request.createdOnly, true);
      assert.equal(activations++, 0); return receipt('activate', 'actual-child');
    },
    async endBrowserNavigation(_sid: string, rid: string) {ended.add(rid);},
    actionsAvailable: () => !retired, actionToolsAvailable: () => !retired,
    async action(request: {query: {operation: string}; sourceId: string; documentId: string}) {
      const base = {sourceId: request.sourceId, documentId: request.documentId, url: 'https://first.example/', nodes: [], truncated: false};
      if (request.query.operation === 'observe') return {...base, status: 'observed' as const, ref, inputStopped: true, view: {active: true, rootScroller: null}};
      assert.equal(request.query.operation, 'click'); ++clicks; retired = true;
      return {...base, status: 'unknown' as const, ref: null, inputStopped: false, view: null};
    },
    actionExecutionEnded: () => retired, retiredActionTarget: () => retired ? target : undefined,
    async readRetiredAction() {++reads; return undefined;}, async endActions() {},
  };
  const model = new class extends FixtureModel {override async *stream(options: GenerateOptions) {
    this.calls.push(options); const index = this.calls.length;
    if (index === 1) {yield* call('browser_observe', {source_id: 'source'}, index); return;}
    if (index === 2) {yield* call('browser_action', {source_id: 'source', operation: 'click', ref, node_id: 7}, index); return;}
    if (index === 3) {assert.deepEqual(options.tools?.map(tool => tool.name).sort(), ['browser_activate_tab','read_history_source']);
      yield* call('browser_activate_tab', {source_id: 'actual-child'}, index); return;}
    assert.deepEqual(options.tools?.map(tool=>tool.name),['read_history_source']);
    if(index===4){yield* call('read_history_source',{operation:'list'},index);return;}
    assert.equal(index, 5);
    assert.ok(JSON.stringify(options.messages.findLast(message=>message.role==='tool')).includes('https://first.example/'));
    yield* answer();
  }}();
  const h = await harness(t, provider, model), rid = await h.send('在新标签页点开论文详情给我看看'); const events = await h.finish(1);
  assert.equal(clicks, 1); assert.equal(activations, 1); assert.equal(reads, 0); assert.ok(ended.has(rid));
  assert.ok(events.some(event => event.type === 'tool/result' && event.data.message.content.some(part => part.type === 'text' && part.text.includes('"status":"unknown"'))));
});
test('a consumed creation-only activation cannot turn into a general navigation mutation exemption',{timeout:30000},async t=>{
  let retired=false,activated=0,clicks=0,unclassified=0,downloads=0,ended=false;
  const target=Object.freeze({kind:'creation-only' as const,reason:'unknown' as const,
    createdPages:[{sourceId:'actual-child',title:'Created paper',displayUrl:destination}]});
  const provider:BrowserContextProvider={
    async prepare(){return {status:'ready',sources:[{id:'source',documentId:'document-source',url:'https://first.example/',
      title:'Source',capturedAt:'2026-11-27T00:00:00Z',text:'CONTROLLED SOURCE',truncated:false}]};},
    browserNavigationAvailable:()=>!ended,browserNavigationUsed:()=>activated>0,
    browserTabCommandsAvailable:()=>!ended,
    async downloadBrowserTab(){++downloads;throw Error('unexpected download effect');},
    async activateBrowserTab(request){assert.equal(request.createdOnly,true);assert.equal(request.sourceId,'actual-child');
      ++activated;return receipt('activate','actual-child');},
    async endBrowserNavigation(){ended=true;},actionsAvailable:()=>!retired,actionToolsAvailable:()=>!retired,
    async action(request){const base={sourceId:request.sourceId,documentId:request.documentId,url:'https://first.example/',nodes:[],truncated:false};
      if(request.query.operation==='observe')return {...base,status:'observed',ref,inputStopped:true,view:{active:true,rootScroller:null}};
      assert.equal(request.query.operation,'click');++clicks;retired=true;
      return {...base,status:'unknown',ref:null,inputStopped:false,view:null};},
    actionExecutionEnded:()=>retired,retiredActionTarget:()=>retired&&activated===0?target:undefined,
    async readRetiredAction(){return undefined;},async endActions(){},
  };
  const model=new class extends FixtureModel{override async *stream(options:GenerateOptions){
    this.calls.push(options);const index=this.calls.length;
    if(index===1){yield* call('browser_observe',{source_id:'source'},index);return;}
    if(index===2){yield* call('browser_action',{source_id:'source',operation:'click',ref,node_id:7},index);return;}
    if(index===3){yield* call('browser_activate_tab',{source_id:'actual-child'},index);return;}
    // If the old policy incorrectly offers the effect, exercise the real body
    // so the negative oracle is not merely a schema-count assertion.
    if(index===4&&options.tools?.some(tool=>tool.name==='retirement_unclassified')){
      yield* call('retirement_unclassified',{},index);return;
    }
    if(index===4)assert.equal(options.tools?.some(tool=>['retirement_unclassified','browser_download','browser_close_tabs','browser_activate_tab','browser_action'].includes(tool.name)),false);
    yield* answer();
  }}();
  const h=await harness(t,provider,model,()=>++unclassified);await h.send('显示已创建的页面，未知输入不得重放或扩大能力。');
  await h.finish(1);assert.equal(activated,1);assert.equal(clicks,1);assert.equal(downloads,0);assert.equal(unclassified,0);
});

test('a normal independent navigation may reuse its call id across steps without losing the existing command scope',{timeout:30000},async t=>{
  let actorEnded=false,navigations=0,downloads=0,ended=false;
  const provider:BrowserContextProvider={
    async prepare(){return {status:'unavailable',sources:[]};},
    browserNavigationAvailable:()=>!ended,browserNavigationUsed:()=>navigations>0,
    actionExecutionEnded:()=>actorEnded,browserTabCommandsAvailable:()=>!ended,
    async navigateBrowser(){actorEnded=true;++navigations;return receipt('navigate','source');},
    async downloadBrowserTab(){++downloads;return {kind:'aegis-browser-download',sourceId:'source',status:'complete',guid:randomUUID(),
      fileName:'controlled.txt',mimeType:'text/plain',receivedBytes:5,totalBytes:5};},
    async endBrowserNavigation(){ended=true;},async endActions(){},
  };
  const model=new class extends FixtureModel{override async *stream(options:GenerateOptions){
    this.calls.push(options);const index=this.calls.length;
    if(index<=2){
      if(index===2)assert.ok(!options.messages.findLast(message=>message.role==='tool')?.isError);
      assert.ok(options.tools?.some(tool=>tool.name==='browser_navigate'));
      yield* call('browser_navigate',{url:destination,target:'current'},1);return;
    }
    if(index===3){assert.ok(!options.messages.findLast(message=>message.role==='tool')?.isError);
      assert.ok(options.tools?.some(tool=>tool.name==='browser_download'));
      yield* call('browser_download',{source_id:'source'},3);return;}
    yield* answer();
  }}();
  const h=await harness(t,provider,model);await h.send('正常独立导航后下载，不恢复旧CU。');await h.finish(1);
  assert.equal(navigations,2);assert.equal(downloads,1);assert.equal(model.calls.length,4);
});

// Dual-cap routing preserves the existing exact-document CU handoff; it does not
// use the independent navigation lease as a retry after a failed CU operation.
test('dual-cap current same-origin navigation preserves guide back and fill before an independent cross-site navigation', {timeout: 30_000}, async t => {
  let document = 'document-A', url = 'https://first.example/form', pending = false, independent = 0, field = '';
  const ended = new Set<string>(), cu: {operation: string; documentId: string; url: string}[] = [];
  const context = () => ({status: 'ready' as const, sources: [{id: 'A', documentId: document, url, title: 'Form',
    capturedAt: '2026-11-27T00:00:00Z', text: 'CONTROLLED PAGE', truncated: false}], messagePage: {tabId: 'A', shared: true, readable: true}});
  const provider: BrowserContextProvider = {
    async prepare() {return context();}, actionsAvailable: () => true, actionToolsAvailable: () => true,
    actionNavigationAvailable: () => !pending, actionNavigationPending: () => pending,
    browserNavigationAvailable: (_sid, rid) => !ended.has(rid), browserNavigationUsed: () => independent > 0,
    async refreshActionContext() {pending = false; return context();},
    async action(request) {
      assert.equal(request.sourceId, 'A'); assert.equal(request.documentId, document);
      const identity = {sourceId: 'A', documentId: document, url, nodes: [], truncated: false, inputStopped: true as const};
      cu.push({operation: request.query.operation, documentId: document, url});
      if (request.query.operation === 'observe') return {...identity, status: 'observed', ref, view: {active: true, rootScroller: null}};
      if (request.query.operation === 'navigate') {
        const next = request.query.url; assert.ok(next === 'https://first.example/guide' || next === 'https://first.example/form');
        url = next; document = next.endsWith('/guide') ? 'document-guide' : 'document-returned'; pending = true;
        return {...identity, status: 'document-changed', changeKind: 'new-document', ref: null, view: null};
      }
      assert.equal(request.query.operation, 'fill'); assert.equal(request.documentId, 'document-returned');
      assert.equal(request.query.ref, ref); assert.equal(request.query.nodeId, 7); field = request.query.text!;
      return {...identity, status: 'applied', ref: null, view: null};
    },
    async navigateBrowser(request) {
      assert.equal(request.sourceId, undefined); assert.equal(request.url, destination); assert.equal(request.target, 'current');
      assert.equal(field, 'kept draft'); ++independent;
      return {...receipt('navigate', 'A'), sourceId: 'A'};
    }, async endActions() {}, async endBrowserNavigation(_sid, rid) {ended.add(rid);},
  };
  const plan: [string, object][] = [
    ['browser_observe', {source_id: 'A'}],
    ['browser_navigate', {url: 'https://first.example/guide'}],
    ['browser_observe', {source_id: 'A'}],
    ['browser_navigate', {source_id: 'A', url: 'https://first.example/form', target: 'current'}],
    ['browser_observe', {source_id: 'A'}],
    ['browser_action', {source_id: 'A', operation: 'fill', ref, node_id: 7, text: 'kept draft'}],
    ['browser_navigate', {url: destination}],
  ];
  const model = new class extends FixtureModel {override async *stream(options: GenerateOptions) {
    this.calls.push(options); const next = plan[this.calls.length - 1];
    if (next) {assert.ok(options.tools?.some(tool => tool.name === next[0]), next[0]); yield* call(next[0], next[1], this.calls.length);}
    else yield* answer();
  }}();
  const h = await harness(t, provider, model), rid = await h.send('填好草稿，看看同站指南再回来继续填写，最后打开论文给我看');
  await h.finish(1); assert.equal(independent, 1); assert.equal(field, 'kept draft');
  assert.deepEqual(cu.map(row => [row.operation, row.documentId]), [['observe', 'document-A'], ['navigate', 'document-A'],
    ['observe', 'document-guide'], ['navigate', 'document-guide'], ['observe', 'document-returned'], ['fill', 'document-returned']]);
  assert.ok(ended.has(rid));
});

test('official queue to steer preserves that navigation lease while explicit removal retires only the removed request', {timeout: 30_000}, async t => {
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>(); t.after(() => release.resolve());
  const ended = new Set<string>(), navigated: string[] = [];
  const provider: BrowserContextProvider = {
    async prepare() {return {status: 'not-shared', sources: [], messagePage: {tabId: 'frozen-blank', shared: false, readable: false}};},
    browserNavigationAvailable: (_sid, rid) => !ended.has(rid), async endBrowserNavigation(_sid, rid) {ended.add(rid);},
    async navigateBrowser(request) {assert.equal(ended.has(request.requestId), false); navigated.push(request.requestId); return receipt('navigate', 'frozen-blank');},
  };
  const model = new class extends FixtureModel {override async *stream(options: GenerateOptions) {
    this.calls.push(options);
    if (this.calls.length === 1) {entered.resolve(); await release.promise; options.signal?.throwIfAborted(); yield* answer(); return;}
    if (this.calls.length === 2) {assert.ok(options.tools?.some(tool => tool.name === 'browser_navigate')); yield* call('browser_navigate', {url: destination}, 2); return;}
    yield* answer();
  }}();
  const h = await harness(t, provider, model), first = await h.send('先解释这个问题'); await entered.promise;
  const steered = await h.send('打开论文给我看'), removed = await h.send('另一个问题');
  const agent = h.host.agents.get(h.sid)!;
  const find = (rid: string) => agent.inbox.nextTurn.find(row => row.source.kind === 'user' && 'rpcId' in row.source && row.source.rpcId === rid);
  const steeringItem = find(steered), removedItem = find(removed); assert.ok(steeringItem && removedItem);
  assert.equal((await h.binding.session.updateQueue(steeringItem.id, {kind: 'steer'})).ok, true);
  assert.equal((await h.binding.session.updateQueue(removedItem.id, {kind: 'remove'})).ok, true);
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(ended.has(steered), false, 'synchronous official remove then steer must not be mistaken for deletion');
  assert.equal(ended.has(removed), true); assert.equal(ended.has(first), false);
  assert.ok(agent.inbox.nextStep.some(row => row.id === steeringItem.id)); assert.equal(find(removed), undefined);
  release.resolve(); await h.finish(1);
  assert.deepEqual(navigated, [steered]); assert.ok(ended.has(steered)); assert.ok(ended.has(first));
  assert.equal(agent.inbox.nextTurn.length + agent.inbox.nextStep.length, 0);
});

for (const scenario of [
  {name: 'v1 anchor keeps its existing CU backend', version: 1 as const, source: 'A', available: true, cu: 1, browser: 0},
  {name: 'v2 observed anchor uses the browser backend', version: 2 as const, source: 'A', available: true, cu: 0, browser: 1},
  {name: 'v2 non-anchor keeps the restricted CU backend', version: 2 as const, source: 'B', available: true, cu: 1, browser: 0},
  {name: 'v2 ended anchor cannot fall back to CU', version: 2 as const, source: 'A', available: false, cu: 0, browser: 0},
]) test('navigation version fixes backend ownership: ' + scenario.name, {timeout: 30_000}, async t => {
  const sources = ['A', 'B'].map(id => ({id, documentId: 'document-' + id, url: 'https://first.example/' + id,
    title: id, capturedAt: '2026-11-28T00:00:00Z', text: 'CONTROLLED SOURCE ' + id, truncated: false}));
  let observed = false, cuNavigations = 0, browserNavigations = 0;
  // This optional capability query is explicit in the prerepair test as well;
  // its absence in production must cause a behavioral red, not a type error.
  const provider: BrowserContextProvider & {browserNavigationVersion(sessionId: string, requestId: string): 1 | 2 | undefined} = {
    async prepare() {return {status: 'ready', sources, messagePage: {tabId: 'A', shared: true, readable: true}};},
    browserNavigationVersion: () => scenario.version,
    browserNavigationAvailable: () => !observed || scenario.available,
    actionsAvailable: () => true, actionToolsAvailable: () => true, actionNavigationAvailable: () => true,
    async action(request) {
      const source = sources.find(row => row.id === request.sourceId); assert.ok(source);
      assert.equal(request.documentId, source.documentId);
      const base = {sourceId: source.id, documentId: source.documentId, url: source.url, nodes: [], truncated: false,
        inputStopped: true as const};
      if (request.query.operation === 'observe') {
        observed = true; return {...base, status: 'observed', ref, view: {active: true, rootScroller: null}};
      }
      assert.equal(request.query.operation, 'navigate'); ++cuNavigations;
      return {...base, status: 'unknown', inputStopped: false, ref: null, view: null};
    },
    async navigateBrowser(request) {
      ++browserNavigations; assert.equal(request.sourceId, scenario.source); assert.equal(request.target, 'current');
      return {...receipt('navigate', 'A'), sourceId: 'A', navigation: {status: 'committed', displayUrl: 'https://first.example/guide'}};
    }, async endActions() {}, async endBrowserNavigation() {},
  };
  const model = new class extends FixtureModel {override async *stream(options: GenerateOptions) {
    this.calls.push(options);
    if (this.calls.length === 1) {yield* call('browser_observe', {source_id: scenario.source}, 1); return;}
    if (this.calls.length === 2) {
      yield* call('browser_navigate', {source_id: scenario.source, url: 'https://first.example/guide'}, 2); return;
    }
    yield* answer();
  }}();
  const h = await harness(t, provider, model); await h.send('点开指南给我看'); await h.finish(1);
  assert.equal(observed, true); assert.equal(cuNavigations, scenario.cu); assert.equal(browserNavigations, scenario.browser);
});
