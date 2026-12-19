import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import type { Context } from '@deepseek-ai/cordis';
import { startAssistantHost } from '../src/host/host.ts';
import {createModelSettings} from '../src/host/model-settings.ts';
import { createAssistantHttpBridge } from '../src/server/transport.ts';
import { createAssistantHttpTransport, BrowserCaptureError } from '../src/client/http-transport.ts';
import { NativeChannelError } from '../src/browser/native-channel.ts';
import { FixtureModel, publishedClientModules, waitFor } from './support/runtime.ts';
import { createTestClient } from './support/client.ts';
import { createNativeFixture } from './support/native.ts';
import {BROWSER_STATE_FORMAT_HEADER, COMPACT_BROWSER_STATE_FORMAT} from '../src/browser/surface-state-wire.ts';
import {parseBrowserSurfaceState} from '../src/client/browser-context.ts';
import type { SessionId } from '@deepseek-ai/dsh-session/types';
import { BROWSER_STATE_STREAM } from '../src/stream-carrier.ts';
import type { NativeSurfaceState } from '../src/browser/session-contract.ts';

const token = 'transport-test-token-only-not-a-production-secret';

test('重新回答的已登记错误按界面语言显示，未知错误使用安全提示', async t => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', {configurable: true, value: {documentElement: {lang: 'en-US'}}});
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'document', previous);
    else Reflect.deleteProperty(globalThis, 'document');
  });
  let text = '重新回答请求无效。';
  const carrier = await createAssistantHttpTransport({token, baseURL: 'http://127.0.0.1', fetch: async input => {
    const path = new URL(String(input)).pathname;
    if (path === '/bridge/view/open') return Response.json({viewId: 'ready-view'});
    if (path === '/bridge/answer/retry') return Response.json({kind: 'error', text}, {status: 409});
    return Response.json({ok: true});
  }});
  t.after(() => carrier.dispose());
  const retry = () => carrier.retryAnswer('chat', {actionId: 'retry-test', endedTurn: 1, endSeq: 8}, new AbortController().signal);
  await assert.rejects(retry(), {message: 'Invalid request for a new answer.'});
  for (text of ['服务商原始诊断 SECRET', 'retry.invalid', 'chat.send', '发送', '标签页已切换，请在当前页面重新发送。'])
    await assert.rejects(retry(), {message: 'Could not start a new answer. Try again.'});
});

for (const action of ['edit', 'retry'] as const) {
  const path = action === 'edit' ? '/bridge/question/edit' : '/bridge/answer/retry';
  const invoke = (carrier: Awaited<ReturnType<typeof createAssistantHttpTransport>>, signal: AbortSignal) => action === 'edit'
    ? carrier.editQuestion('chat', {actionId: 'same-action', messageId: 'question', text: 'changed'}, undefined, signal)
    : carrier.retryAnswer('chat', {actionId: 'same-action', endedTurn: 1, endSeq: 8}, signal);

  test(`${action} preparation cancellation fences the last ready-view await before dispatch`, async t => {
    let writes = 0;
    const carrier = await createAssistantHttpTransport({token, baseURL: 'http://127.0.0.1', fetch: async input => {
      const current = new URL(String(input)).pathname;
      if (current === '/bridge/view/open') return Response.json({viewId: 'ready-view'});
      if (current === path) ++writes;
      return Response.json({ok: true});
    }});
    t.after(() => carrier.dispose());
    const preparation = new AbortController(), reason = new Error('cancel this preparation');
    const pending = invoke(carrier, preparation.signal);
    preparation.abort(reason);
    await assert.rejects(pending, error => error === reason);
    await assert.rejects(invoke(carrier, preparation.signal), error => error === reason);
    assert.equal(writes, 0, 'neither a canceled await continuation nor an already canceled caller can write');
  });

  test(`${action} canceled during shared view reopening cannot write or cancel a sibling`, async t => {
    let opens = 0, writes = 0;
    const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
    const carrier = await createAssistantHttpTransport({token, baseURL: 'http://127.0.0.1', fetch: async input => {
      const current = new URL(String(input)).pathname;
      if (current === '/bridge/view/open') {
        if (++opens > 1) { entered.resolve(); await release.promise; }
        return Response.json({viewId: `view-${opens}`});
      }
      if (current === '/bridge/session/archived') return Response.json({}, {status: 410});
      if (current === path) ++writes;
      return Response.json({ok: true});
    }});
    t.after(() => carrier.dispose());
    try {
      await assert.rejects(carrier.archivedSessions());
      const preparation = new AbortController(), reason = new Error('cancel only the unsent command');
      const pending = invoke(carrier, preparation.signal);
      const rejected = assert.rejects(pending, error => error === reason);
      await entered.promise;
      const sibling = carrier.browserState();
      preparation.abort(reason); await rejected;
      assert.equal(writes, 0);
      release.resolve(); assert.deepEqual(await sibling, {ok: true});
      assert.equal(opens, 2, 'the shared view open survives cancellation without duplicate opens');
      assert.equal(writes, 0, 'the late view ACK cannot revive the canceled command');
    } finally { release.resolve(); }
  });

  test(`${action} keeps a dispatched write receipt when its preparation is later canceled`, async t => {
    let writes = 0, writeSignal: AbortSignal | null | undefined;
    const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
    const carrier = await createAssistantHttpTransport({token, baseURL: 'http://127.0.0.1', fetch: async (input, init) => {
      const current = new URL(String(input)).pathname;
      if (current === '/bridge/view/open') return Response.json({viewId: 'dispatched-view'});
      if (current === path) {
        ++writes; writeSignal = init?.signal; entered.resolve(); await release.promise;
        return Response.json(action === 'edit' ? {sessionId: 'branch', opened: true} : {kind: 'success'});
      }
      return Response.json({ok: true});
    }});
    t.after(() => carrier.dispose());
    try {
      const preparation = new AbortController(), pending = invoke(carrier, preparation.signal);
      await entered.promise; preparation.abort();
      assert.ok(writeSignal); assert.equal(writeSignal.aborted, false, 'Stop preparation cannot discard an already dispatched write');
      release.resolve();
      assert.deepEqual(await pending, action === 'edit' ? {sessionId: 'branch', opened: true} : undefined);
      assert.equal(writes, 1);
    } finally { release.resolve(); }
  });
}

test('model directory discovers missing thinking controls without changing the active adapter, settings or global default',{timeout:30000},async t=>{
  const native=createNativeFixture(),h=await setup(native),surface=await native.open('reasoning-directory');
  t.after(async()=>{try{await h.dispose();}finally{await native.close();}});
  let enriched=false;const requested:string[]=[];
  t.mock.method(globalThis,'fetch',async(input:string|URL|Request,init?:RequestInit)=>{
    assert.equal(String(input),'https://ollama.com/api/show');requested.push(JSON.parse(init!.body as string).model);
    return Response.json({capabilities:['completion','thinking'],...enriched?{thinking:{values:[false,true],default:true}}:{}});
  });
  const manager=createModelSettings(h.host),initial=await manager.handle({op:'state'});assert.ok(initial.ok&&initial.state);
  const saved=await manager.handle({op:'save',revision:initial.state.revision,draft:{name:'Controlled cloud',api:'openai-completions',baseURL:'https://ollama.com/v1',auth:'key',apiKey:'CONTROLLED_METADATA_ONLY',models:['surface-model','different-default'].map(id=>({id,contextWindow:65536,maxTokens:4096,images:false}))}});assert.ok(saved.ok&&saved.state);
  const provider=saved.state.providers[0]!.id;
  const post=(path:string,value:unknown,view?:string)=>h.bridge.handle(new Request('http://127.0.0.1'+path,{method:'POST',headers:{'content-type':'application/json',...view?{'x-aegis-view':view}:{}},body:JSON.stringify(value)}),surface.id);
  const view=(await(await post('/bridge/view/open',{})).json()).viewId;
  const state=await(await post('/bridge/browser/state',{},view)).json();const resolved=await h.host.sessionController.resolveAgent(state.sessionId);assert.ok('agent'in resolved);
  resolved.agent.model.select({provider,model:'surface-model'});await h.host.agentDefaultModel.saveSelection({provider,model:'different-default'});
  const before=resolved.agent.session.snapshotEvents(),revision=h.host.settings.describe().find(row=>row.ns==='model-providers')!.revision;requested.length=0;enriched=true;
  for(const method of ['models/initializeDefaultModel','settings/describe','credentials/list','session/modelCatalog']){
    const response=await post('/bridge/api/'+method,{type:'client-request',rpcId:'blocked',method,payload:{args:{}}},view);
    assert.equal(response.status,403,method);
  }
  const catalog=()=>post('/bridge/api/models/catalog',{type:'client-request',rpcId:'metadata-directory',method:'models/catalog',payload:{args:{}}},view);
  const response=await catalog();assert.equal(response.status,200);const result=await response.json();assert.equal(result.result.ok,true);
  assert.deepEqual(requested.sort(),['different-default','surface-model']);
  const models=result.result.value.groups.find((group:{id:string})=>group.id===provider).models;
  assert.ok(models.every((model:{reasoning?:{defaultEffort:string}})=>model.reasoning?.defaultEffort==='medium'));
  assert.equal((await h.host.llm.resolveModelInfo(provider,'surface-model')).reasoning,undefined,'UI discovery does not change running call preparation');
  assert.equal((await h.host.llm.resolveModelInfo(provider,'different-default')).reasoning,undefined);assert.equal(h.host.agentDefaultModel.currentSelection().model,'different-default');
  assert.deepEqual(resolved.agent.session.snapshotEvents(),before,'directory refresh does not write a selection or start a task');
  await catalog();assert.deepEqual(requested.sort(),['different-default','surface-model'],'cached metadata does not add requests');assert.equal(h.fixture.calls.length,0);
  assert.equal(h.host.settings.describe().find(row=>row.ns==='model-providers')!.revision,revision,'read-only discovery leaves configuration generation unchanged');
  await h.host.settings.mutate('model-providers',[{op:'set',path:['providers',provider,'models','0','reasoningEfforts'],value:false}],revision);
  const manual=await(await catalog()).json();assert.equal(manual.result.value.groups.find((group:{id:string})=>group.id===provider).models.find((model:{id:string})=>model.id==='surface-model').reasoning,undefined,'cached controls never override an explicit false');
  const changed=h.host.settings.describe().find(row=>row.ns==='model-providers')!.revision;
  await h.host.settings.mutate('model-providers',[{op:'set',path:['providers',provider,'baseURL'],value:'https://different.example/v1'}],changed);
  const foreign=await(await catalog()).json();assert.ok(foreign.result.value.groups.find((group:{id:string})=>group.id===provider).models.every((model:{reasoning?:unknown})=>model.reasoning===undefined),'old service metadata does not cross endpoints');
  assert.equal(requested.length,2,'saved credentials are never forwarded to an unknown metadata endpoint');
});

test('approval control receipts are bounded without retrying or reopening the view', { timeout: 15_000 }, async t => {
  const requests: string[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const path = new URL(String(input)).pathname; requests.push(path);
    if (path === '/bridge/view/open') return Response.json({ viewId: 'receipt-test-view' });
    if (path.startsWith('/bridge/browser/action-')) {
      const signal = init!.signal!;
      if (JSON.parse(String(init?.body)).requestId === 'body-request') return new Response(new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('{"ok":'));
          signal.addEventListener('abort', () => controller.error(signal.reason), { once: true });
        },
      }), { headers: { 'content-type': 'application/json' } });
      return new Promise<Response>((_resolve, reject) => {
        if (signal.aborted) reject(signal.reason);
        else signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      });
    }
    return Response.json({ ok: true });
  };
  const carrier = await createAssistantHttpTransport({ token, baseURL: 'http://127.0.0.1', fetch });
  t.after(() => carrier.dispose());
  const settled = Promise.allSettled([
    carrier.answerActionApproval({ id: 'ask', sessionId: 'chat', requestId: 'request' }, 'allowed-once', 'task'),
    carrier.endActionRequest('chat', 'request'), carrier.closeActionApprovals(),
    carrier.answerActionApproval({ id: 'body-ask', sessionId: 'chat', requestId: 'body-request' }, 'allowed-once', 'task'),
    carrier.endActionRequest('chat', 'body-request'),
  ]);
  const results = await settled;
  assert.equal(results.length, 5);
  for (const result of results) { assert.equal(result.status, 'rejected'); if (result.status === 'rejected') assert.match(result.reason.message, /超时|未.*确认/); }
  assert.equal(requests.filter(path => path === '/bridge/view/open').length, 1);
  assert.equal(requests.filter(path => path.startsWith('/bridge/browser/action-')).length, 5, 'uncertain control commands must not be repeated');
});

test('every multi-region HTTP phase preserves screenshot errors instead of reporting a webpage-sharing failure', { timeout: 30_000 }, async t => {
  const native = createNativeFixture(), h = await setup(native), surface = await native.open('multi-errors');
  let failure = '', sequence = 0;
  native.browser.beginRegions = async (_surface, sessionId) => {
    if (failure === 'start') throw new NativeChannelError('timeout');
    const id = `picker-${++sequence}`; let closed = false;
    const fail = (phase: string) => { if (failure === phase) throw new NativeChannelError('timeout'); };
    return { id, sessionId, get closed() { return closed; },
      async status() { fail('status'); return { captureId: id, state: 'pending', finished: false, removedRegionIds: [], regions: [] }; },
      async read() { fail('read'); throw new Error('No image in error fixture'); },
      async remove() { fail('remove'); }, async seal() { fail('seal'); },
      async dispose() { fail('end'); closed = true; return []; } };
  };
  t.after(async () => { await h.dispose(); await native.close(); });
  for (const phase of ['start', 'status', 'read', 'remove', 'seal', 'end']) {
    const transport = await createAssistantHttpTransport({ token, baseURL: 'http://127.0.0.1',
      fetch: async (input, init) => h.bridge.handle(new Request(input, init), surface.id) });
    try {
      const state = await transport.browserState() as { sessionId: string; selectionKey: string };
      failure = phase === 'start' ? phase : '';
      const begin = () => transport.beginBrowserRegions(state.sessionId, state.selectionKey, 10, new AbortController().signal);
      const operation = async () => {
        if (phase === 'start') { await begin(); return; }
        const picker = await begin(); failure = phase;
        if (phase === 'status') await picker.status();
        else if (phase === 'read') await picker.read('R');
        else if (phase === 'remove') await picker.remove('R');
        else if (phase === 'seal') await picker.seal();
        else await picker.dispose();
      };
      await assert.rejects(operation(), error => error instanceof BrowserCaptureError && error.code === 'timeout'
        && /截图未完成/.test(error.message) && !error.message.includes('网页共享'), phase);
    } finally { failure = ''; await transport.dispose(); }
  }
  assert.equal(h.fixture.calls.length, 0);
});

async function setup(native?: ReturnType<typeof createNativeFixture>) {
  const root = fileURLToPath(new URL('../.artifacts/http-tests/', import.meta.url));
  await mkdir(root, { recursive: true });
  const dataRoot = await mkdtemp(join(root, 'profile-'));
  const fixture = new FixtureModel();
  const host = await startAssistantHost({
    dataRoot, model: { provider: 'fixture-only', model: 'fixture' },
    ...(native ? { browserContext: native.browser } : {}),
    prepare(ctx: Context) { ctx.inject(['llm'], child => { child.llm.registerAdapter(['fixture-only'], fixture); }); },
  });
  native?.browser.configureSessions({ async createSession() { return (await host.sessionController.create({})).sessionId; },
    async verifySession(sessionId) { await host.sessionController.page({ address: { kind: 'session', sessionId: sessionId as SessionId }, maxMessages: 1 }, AbortSignal.timeout(5000)); } });
  const bridge = createAssistantHttpBridge(host, { browser: native?.browser });
  const fetch: typeof globalThis.fetch = async (input, init) => bridge.handle(new Request(input, init));
  const create = () => createAssistantHttpTransport({ token, baseURL: 'http://127.0.0.1', fetch });
  return { host, fixture, bridge, fetch, create, async dispose() {
    await bridge.dispose(); await host.fiber.dispose();
    assert.ok(resolve(dataRoot).startsWith(resolve(root) + sep));
    await rm(dataRoot, { recursive: true, force: true });
  } };
}

test('one browser state feed follows repeated tab changes without reopening and preserves the stale-selection fence', { timeout: 20_000 }, async t => {
  const native = createNativeFixture(), h = await setup(native), surface = await native.open('continuous-browser-state');
  const opened: string[] = [], cancelled: string[] = [];
  const transport = await createAssistantHttpTransport({ token, baseURL: 'http://127.0.0.1', fetch: async (input, init) => {
    const request = new Request(input, init), path = new URL(request.url).pathname;
    const body = await request.clone().json() as { id?: string; endpoint?: string };
    if (path === '/bridge/stream/open' && body.endpoint === BROWSER_STATE_STREAM) opened.push(body.id!);
    if (path === '/bridge/stream/cancel') cancelled.push(body.id!);
    return h.bridge.handle(request, surface.id);
  } });
  const controller = new AbortController(), signal = AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)]);
  let feed: AsyncIterator<unknown> | undefined;
  t.after(async () => {
    controller.abort(); await feed?.return?.();
    await transport.dispose(); await h.dispose(); await native.close();
  });
  const before = await transport.browserState() as NativeSurfaceState;
  const original = before.activeTabId!;
  native.addTab({ tabId: 'continuous-peer', activate: false, bindingSessionId: before.sessionId!, sharedSessionIds: [before.sessionId!] });
  feed = transport.watchBrowserStates(before.version, signal)[Symbol.asyncIterator]();
  let latest = before;
  async function selected(tabId: string) {
    native.activate(tabId);
    do {
      const next = await feed!.next(); assert.equal(next.done, false);
      latest = next.value as NativeSurfaceState;
    } while (latest.activeTabId !== tabId);
    assert.equal(latest.sessionId, before.sessionId);
  }
  await selected('continuous-peer');
  await assert.rejects(transport.watchBrowserState(latest.version, signal), /browser watch is already active/);
  for (const tab of [original, 'continuous-peer', original, 'continuous-peer']) await selected(tab);
  assert.equal(opened.length, 1, 'snapshots must retain the same logical slot instead of joining an unrelated idle read anew');
  await assert.rejects(native.browser.bindPrompt(surface.id, before.sessionId!, 'old-feed-selection', before.selectionKey!),
    (error: unknown) => error instanceof NativeChannelError && error.code === 'stale-document');
  await native.browser.bindPrompt(surface.id, latest.sessionId!, 'fresh-feed-selection', latest.selectionKey!);
  const pending = feed.next(); void pending.catch(() => {});
  controller.abort(); await assert.rejects(pending); await feed.return?.();
  const replacement = transport.watchBrowserState(latest.version, AbortSignal.timeout(5000));
  native.emitChanged();
  assert.equal((await replacement as NativeSurfaceState).activeTabId, 'continuous-peer');
  assert.equal(opened.length, 2, 'only disposal creates a successor slot');
  assert.ok(cancelled.includes(opened[0]!), 'successor admission must reclaim the exact original slot');
  assert.equal(h.fixture.calls.length, 0, 'state synchronization must never call an LLM');
});

test('capture errors keep their native reason through HTTP and show actionable fixed UI text', { timeout: 30_000 }, async t => {
  const native = createNativeFixture(); const h = await setup(native);
  const surface = await native.open('capture-errors');
  let reason = 'viewport-changed';
  // Controlled producer failure only; framing/selection itself has separate tests.
  native.browser.captureRegion = async () => { throw new NativeChannelError(reason); };
  const transport = await createAssistantHttpTransport({ token, baseURL: 'http://127.0.0.1',
    fetch: async (input, init) => h.bridge.handle(new Request(input, init), surface.id) });
  t.after(async () => { try { await transport.dispose(); } finally {
    try { await h.dispose(); } finally { await native.close(); }
  } });
  const state = await transport.browserState() as { sessionId: string; selectionKey: string };
  for (const [code, wording] of [['viewport-changed', /页面大小或缩放/], ['stale-document', /页面已切换/],
    ['capture-too-large', /缩小范围/], ['timeout', /等待超时/], ['unavailable', /未取得截图/], ['canceled', /已取消截图/]] as const) {
    reason = code;
    await assert.rejects(transport.captureBrowserRegion(state.sessionId, state.selectionKey), error =>
      error instanceof BrowserCaptureError && error.code === code && wording.test(error.message));
  }
  assert.equal(h.fixture.calls.length, 0);
});

test('an idle browser state feed waits again after its unchanged twenty-second heartbeat', { timeout: 30_000 }, async t => {
  const native = createNativeFixture(), h = await setup(native), surface = await native.open('idle-browser-state');
  let calls = 0;
  const watch = native.browser.watch.bind(native.browser);
  native.browser.watch = async (...args) => { calls++; return watch(...args); };
  const transport = await createAssistantHttpTransport({ token, baseURL: 'http://127.0.0.1',
    fetch: (input, init) => h.bridge.handle(new Request(input, init), surface.id) });
  const controller = new AbortController();
  let feed: AsyncIterator<unknown> | undefined;
  t.after(async () => { controller.abort(); await feed?.return?.(); await transport.dispose(); await h.dispose(); await native.close(); });
  const initial = await transport.browserState() as NativeSurfaceState;
  feed = transport.watchBrowserStates(initial.version, controller.signal)[Symbol.asyncIterator]();
  const start = performance.now(), next = await feed.next();
  assert.equal(next.done, false);
  assert.equal((next.value as NativeSurfaceState).version, initial.version);
  assert.ok(performance.now() - start >= 19_000, 'an unchanged cursor must use the real idle wait instead of spinning');
  const pending = feed.next(); void pending.catch(() => {});
  await delay(50);
  assert.equal(calls, 2, 'the same-version heartbeat must begin one more waiting watch, not reuse the initial cursor in a loop');
  controller.abort(); await assert.rejects(pending);
  assert.equal(h.fixture.calls.length, 0);
});

test('official Client works through HTTP envelopes and logical streams; closing view leaves Host running', { timeout: 30_000 }, async t => {
  const harness = await setup();
  let transport = await harness.create();
  let client = await createTestClient(transport.transport, publishedClientModules());
  let reference: ReturnType<typeof client.sessions.retain> | undefined;
  t.after(async () => { reference?.release(); await client.dispose(); await transport.dispose(); await harness.dispose(); });
  await waitFor(client.connection.generation, value => value !== undefined);
  const id = await client.sessions.create();
  reference = client.sessions.retain(id, { source: 'assistantView' });
  let binding = await reference.ready;
  const request = binding.session.beginSubmission({ mode: 'queue', text: 'hold-for-stop', attachments: [] });
  assert.equal((await binding.session.prompt([{ type: 'text', text: 'hold-for-stop' }], 'queue', undefined, request.requestId)).ok, true);
  await waitFor(binding.eventSource, () => binding.session.getSnapshot().running && harness.fixture.calls.length === 1);
  reference.release(); reference = undefined;
  await client.dispose(); await transport.dispose();
  assert.equal(harness.fixture.calls[0]?.signal?.aborted, false);
  transport = await harness.create();
  client = await createTestClient(transport.transport, publishedClientModules());
  await waitFor(client.connection.generation, value => value !== undefined);
  await client.sessions.refresh();
  reference = client.sessions.retain(id, { source: 'assistantView' });
  binding = await reference.ready;
  await waitFor(binding.session, state => state.running);
  assert.equal((await binding.session.cancel()).ok, true);
  await waitFor(binding.session, state => !state.running);
  await waitFor(binding.eventSource, state => state.entries.some(entry => entry.event.type === 'turn/end'));
  assert.equal(harness.fixture.cancellations, 1);
  const events = binding.eventSource.getSnapshot().entries.map(entry => entry.event);
  const end = events.findLast(event => event.type === 'turn/end');
  assert.equal(end?.type === 'turn/end' ? end.data.reason.kind : undefined, 'aborted');
});

test('carrier rejects method/field expansion, foreign scopes and concurrent second prompts', { timeout: 30_000 }, async t => {
  const harness = await setup();
  t.after(() => harness.dispose());
  async function request(path: string, value: unknown, view?: string) {
    return harness.bridge.handle(new Request(`http://127.0.0.1${path}`, {
      method: 'POST', headers: { 'content-type': 'application/json', ...view ? { 'x-aegis-view': view } : {} }, body: JSON.stringify(value),
    }));
  }
  const a = (await (await request('/bridge/view/open', {})).json()).viewId as string;
  const b = (await (await request('/bridge/view/open', {})).json()).viewId as string;
  let sequence = 0;
  const rpc = (endpoint: string, args: unknown, view = a) => request(`/bridge/api/${endpoint}`, {
    type: 'client-request', rpcId: `rpc-${++sequence}`, method: endpoint, payload: { args },
  }, view);
  for (const override of [{ cwd: 'C:\\private' }, { agentPreset: 'coding' }, { sessionId: 'chosen' }, { workspaceId: 'workspace' }]) {
    assert.equal((await rpc('session/create', { request: override })).status, 400);
  }
  for (const method of ['commands/execute', 'session/openWorkspacePath']) {
    assert.equal((await rpc(method, { request: {} })).status, 403);
  }
  assert.equal((await rpc('session/attachment', { request: {} })).status, 400);
  assert.equal((await rpc('session/selectModel', { request: {} })).status, 400, 'model selection is public but still requires its narrow contract');
  const created = await (await rpc('session/create', { request: {} })).json();
  assert.equal(created.result.ok, true);
  const id = created.result.value.sessionId as string;
  const model = { sessionId: id, provider: 'fixture-only', model: 'fixture' };
  for (const extra of [{ baseURL: 'http://untrusted.test/' }, { reasoningEffort: 'invalid effort' }, { reasoningEffort: true }, { maxTokens: 99999 }]) {
    assert.equal((await rpc('session/selectModel', { request: { ...model, ...extra } })).status, 400);
  }
  for (const reasoningEffort of ['medium', 'high']) {
    const unsupported = await (await rpc('session/selectModel', { request: { ...model, reasoningEffort } })).json();
    assert.equal(unsupported.result.ok, false); assert.equal(unsupported.result.error.code, 'session/model-unavailable');
  }
  assert.equal((await rpc('session/cancel', { request: { sessionId: id } }, b)).status, 400);
  const prompt = { sessionId: id, requestId: 'first', mode: 'queue', content: [{ type: 'text', text: 'hold-for-stop' }] };
  for (const invalid of [
    { ...prompt, mode: 'unsupported' }, { ...prompt, content: [] },
    { ...prompt, content: [{ type: 'file', receiptId: 'file-receipt' }] }, { ...prompt, extra: true },
  ]) assert.equal((await rpc('session/prompt', { request: invalid })).status, 400);
  const replies = await Promise.all([
    rpc('session/prompt', { request: prompt }),
    rpc('session/prompt', { request: { ...prompt, requestId: 'second' } }),
  ]);
  const outcomes = await Promise.all(replies.map(response => response.json()));
  assert.equal(outcomes.filter(value => value.result.ok).length, 1);
  assert.equal(outcomes.filter(value => value.result.error?.code === 'session/agent-busy').length, 1);
  // Admission is not model execution; native pre-step providers may still be
  // loading their first catalog after the receipt has been accepted.
  const started = AbortSignal.timeout(5000);
  while (!harness.fixture.calls.length) await delay(10, undefined, { signal: started });
  assert.equal(harness.fixture.calls.length, 1);
  const duplicate = await (await rpc('session/prompt', { request: prompt })).json();
  assert.equal(duplicate.result.ok, true);
  assert.equal(harness.fixture.calls.length, 1);
  assert.equal((await (await rpc('session/cancel', { request: { sessionId: id } })).json()).result.ok, true);
  const oversized = await request('/bridge/api/session/create', { junk: 'x'.repeat(270_000) }, a);
  assert.equal(oversized.status, 413);
  assert.equal((await request('/bridge/view/close', {}, a)).status, 200);
  assert.equal((await rpc('session/list', { _request: {} })).status, 410);
});

test('official queue mutations remain text-only and cannot address a foreign Native view session', {timeout:20_000},async t=>{
  const native=createNativeFixture(),h=await setup(native);t.after(async()=>{await h.dispose();await native.close();});
  const post=(path:string,value:unknown,view?:string,surface?:string)=>h.bridge.handle(new Request('http://127.0.0.1'+path,{
    method:'POST',headers:{'content-type':'application/json',...view?{'x-aegis-view':view}:{}},body:JSON.stringify(value)}),surface);
  const a=await native.open('queue-http-A','window-A'),b=await native.open('queue-http-B','window-B');
  const av=(await(await post('/bridge/view/open',{},undefined,a.id)).json()).viewId;
  const bv=(await(await post('/bridge/view/open',{},undefined,b.id)).json()).viewId;
  const state=await(await post('/bridge/browser/state',{},av,a.id)).json();
  await post('/bridge/browser/state',{},bv,b.id);
  let sequence=0;
  const rpc=(request:unknown,view=av,surface=a.id)=>post('/bridge/api/session/updateQueue',{
    type:'client-request',rpcId:'queue-http-'+(++sequence),method:'session/updateQueue',payload:{args:{request}}},view,surface);
  const request={sessionId:state.sessionId,itemId:'pending-occurrence',action:{kind:'remove'}};
  assert.equal((await rpc(request,bv,b.id)).status,400,'another native window cannot mutate this session');
  for(const action of [{kind:'interrupt'},{kind:'remove',requestId:'forged'},{kind:'edit',content:[{type:'image',text:'no'}]},
    {kind:'edit',content:[{type:'text',text:'new',source:{kind:'system'}}]},{kind:'edit',content:[{type:'text',text:' '}]}]){
    assert.equal((await rpc({...request,action})).status,400);
  }
  for(const action of [{kind:'remove'},{kind:'steer'},{kind:'edit',content:[{type:'text',text:'ordinary text'}]}]){
    const response=await rpc({...request,action});assert.equal(response.status,200);
    const result=(await response.json()).result;assert.equal(result.ok,false);assert.equal(result.error.code,'session/queue-item-not-found');
  }
  assert.equal(h.fixture.calls.length,0,'editing the official Inbox cannot start or emulate a model request');
});

test('HTTP stream rejects truncation and preserves official structural remote failures', async t => {
  let mode: 'truncated' | 'remote' = 'truncated';
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('/view/open')) return Response.json({ viewId: 'test-view' });
    if (url.pathname.endsWith('/stream/read')) {
      const [id] = JSON.parse(String(init?.body)).ids;
      return mode === 'truncated' ? new Response('[{"id":') : Response.json([
        { id, type: 'error', error: { code: 'test/remote', message: 'controlled remote failure', details: {} } },
      ]);
    }
    return Response.json({ ok: true });
  };
  const carrier = await createAssistantHttpTransport({ token, baseURL: 'http://127.0.0.1', fetch });
  t.after(() => carrier.dispose());
  const consume = async () => { for await (const _ of carrier.transport.openStream!('$events', { args: {} }, new AbortController().signal)) { /* inspect termination */ } };
  await assert.rejects(consume(), SyntaxError);
  mode = 'remote';
  await assert.rejects(consume(), (error: Error & { dshRemoteStreamFailure?: { code: string; kind: string } }) => {
    assert.equal(error.dshRemoteStreamFailure?.kind, 'remote');
    assert.equal(error.dshRemoteStreamFailure?.code, 'test/remote'); return true;
  });
});

test('a view reads past a slow stream and cancels it without ending its sibling', { timeout: 10_000 }, async t => {
  const harness = await setup();
  let entered!: () => void;
  const waiting = new Promise<void>(resolve => { entered = resolve; });
  const returning = Promise.withResolvers<void>();
  const finishReturn = Promise.withResolvers<void>();
  t.after(() => finishReturn.resolve());
  let slowPursuits = 0;
  const releaseSecond = Promise.withResolvers<void>();
  t.after(() => releaseSecond.resolve());
  // Attack the physical lifetime edge with an abort-throwing iterator; the normal graph uses real Gateway above.
  const hostile = new Proxy(harness.host, { get(target, key, receiver) {
    if (key !== 'typertGateway') return Reflect.get(target, key, receiver);
    return { wireStream: {
      failure: target.typertGateway.wireStream.failure,
      async open(_endpoint: string, _payload: unknown, _uplink: AsyncIterable<unknown>, _peer: unknown, signal: AbortSignal) {
        if (slowPursuits > 0) return (async function* () { yield 'first'; await releaseSecond.promise; yield 'second'; })();
        return { [Symbol.asyncIterator]() { return {
          async next(): Promise<IteratorResult<unknown>> {
            slowPursuits++;
            entered();
            await new Promise<void>((_accept, reject) => {
              if (signal.aborted) reject(new Error('Controlled abort'));
              else signal.addEventListener('abort', () => reject(new Error('Controlled abort')), { once: true });
            });
            return { done: true, value: undefined };
          },
          async return(): Promise<IteratorResult<unknown>> {
            returning.resolve();
            await finishReturn.promise;
            return { done: true, value: undefined };
          },
        }; } };
      },
    } };
  } });
  const bridge = createAssistantHttpBridge(hostile);
  t.after(async () => { await bridge.dispose(); await harness.dispose(); });
  const post = (path: string, value: unknown, view?: string) => bridge.handle(new Request(`http://127.0.0.1${path}`, {
    method: 'POST', headers: { 'content-type': 'application/json', ...view ? { 'x-aegis-view': view } : {} }, body: JSON.stringify(value),
  }));
  const view = (await (await post('/bridge/view/open', {})).json()).viewId as string;
  const open = (id: string) => post('/bridge/stream/open', { id, endpoint: '$events', payload: { args: {} } }, view);
  const read = (...ids: string[]) => post('/bridge/stream/read', { ids }, view);
  assert.equal((await open('slow')).status, 200);
  await waiting;
  assert.deepEqual(await (await read('slow')).json(), []);
  assert.deepEqual(await (await read('slow')).json(), []);
  assert.equal(slowPursuits, 1, 'idle reads must not start another upstream next');
  assert.equal((await post('/bridge/stream/cancel', { id: 'late-open' }, view)).status, 200);
  assert.equal((await open('late-open')).status, 409, 'a late open cannot revive a retired ID');
  // During first binding, the browser watch may already own the only pending read.
  const previous = read('slow');
  await delay(10);
  assert.equal((await open('fast')).status, 200);
  const stale = await Promise.race([previous, delay(500, undefined, { ref: false })]);
  assert.ok(stale, 'new stream data must wake the old read before its idle timeout');
  assert.deepEqual(await stale.json(), [], 'the earlier request cannot consume a new stream');
  const first = await (await read('slow', 'fast')).json();
  assert.equal(first.length, 1); assert.equal(first[0].id, 'fast'); assert.equal(first[0].type, 'data');
  assert.deepEqual(first[0].values ?? [first[0].value], ['first']);
  const otherView = (await (await post('/bridge/view/open', {})).json()).viewId as string;
  assert.deepEqual(await (await post('/bridge/stream/read', { ids: ['fast'] }, otherView)).json(), [{ id: 'fast', type: 'lost' }]);
  const reading = read('slow');
  const closed = await post('/bridge/stream/cancel', { id: 'slow' }, view);
  assert.equal(closed.status, 200);
  assert.deepEqual(await (await reading).json(), [{ id: 'slow', type: 'lost' }]);
  await returning.promise;
  releaseSecond.resolve();
  const second = await (await read('fast')).json();
  assert.equal(second.length, 1); assert.equal(second[0].id, 'fast'); assert.equal(second[0].type, 'data');
  assert.deepEqual(second[0].values ?? [second[0].value], ['second']);
  assert.deepEqual(await (await read('fast')).json(), [{ id: 'fast', type: 'end' }]);
  finishReturn.resolve();
});

test('carrier cancellation aborts ordinary requests while close and cancel still reach the server', async t => {
  const lifetime = new AbortController();
  const sent: { path: string; signal?: AbortSignal | null }[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    // Real fetch refuses an already-aborted signal before transmitting anything.
    init?.signal?.throwIfAborted();
    const path = new URL(String(input)).pathname;
    sent.push({ path, signal: init?.signal });
    if (path.endsWith('/view/open')) return Response.json({ viewId: 'cancelled-view' });
    if (path.endsWith('/stream/read')) {
      const [id] = JSON.parse(String(init?.body)).ids;
      return Response.json([{ id, type: 'data', value: { connected: true } }]);
    }
    return Response.json({ ok: true });
  };
  const carrier = await createAssistantHttpTransport({ token, baseURL: 'http://127.0.0.1', fetch, signal: lifetime.signal });
  t.after(() => carrier.dispose());
  await carrier.transport.fetch!('/api/session/list', { method: 'POST', body: '{}' });
  const stream = carrier.transport.openStream!('$events', { args: {} }, new AbortController().signal)[Symbol.asyncIterator]();
  assert.deepEqual(await stream.next(), { done: false, value: { connected: true } });
  lifetime.abort(new Error('controlled startup timeout'));
  await carrier.dispose();
  await stream.return?.();
  for (const path of ['/bridge/view/open', '/bridge/api/session/list', '/bridge/stream/open', '/bridge/stream/read']) {
    assert.equal(sent.find(row => row.path === path)?.signal?.aborted, true, `${path} did not receive carrier cancellation`);
  }
  for (const path of ['/bridge/view/close', '/bridge/stream/cancel']) {
    const cleanup = sent.filter(row => row.path === path);
    assert.equal(cleanup.length, 1, `${path} did not reach the server once`);
    assert.notEqual(cleanup[0]?.signal?.aborted, true, `${path} inherited the cancelled request signal`);
  }
});

test('caller can abort a pending stream admission without waiting for its cleanup receipt', { timeout: 3000 }, async t => {
  const started = Promise.withResolvers<string>();
  const cleanup = Promise.withResolvers<string>();
  const release = Promise.withResolvers<Response>();
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const path = new URL(String(input)).pathname;
    if (path.endsWith('/view/open')) return Response.json({ viewId: 'pending-admission' });
    const payload = JSON.parse(String(init?.body));
    if (path.endsWith('/stream/open')) {
      started.resolve(payload.id);
      await new Promise<never>((_resolve, reject) => {
        init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason), { once: true });
      });
    }
    if (path.endsWith('/stream/cancel')) {
      cleanup.resolve(payload.id);
      return release.promise;
    }
    return Response.json({ ok: true });
  };
  const carrier = await createAssistantHttpTransport({ token, baseURL: 'http://127.0.0.1', fetch });
  t.after(async () => { release.resolve(Response.json({ ok: true })); await carrier.dispose(); });
  const caller = new AbortController();
  const stream = carrier.transport.openStream!('$events', { args: {} }, caller.signal)[Symbol.asyncIterator]();
  const reading = stream.next();
  const id = await started.promise;
  caller.abort(new Error('cancelled caller'));
  await assert.rejects(reading, /cancelled caller/);
  assert.equal(await cleanup.promise, id);
});

test('canceling a stream waiting for View recovery leaves its sibling able to recover', { timeout: 3000 }, async t => {
  const entered = Promise.withResolvers<void>();
  const receipt = Promise.withResolvers<Response>();
  let opens = 0, admissions = 0, recoverySignal: AbortSignal | undefined;
  const carrier = await createAssistantHttpTransport({ token, baseURL: 'http://127.0.0.1', fetch: async (input, init) => {
    init?.signal?.throwIfAborted();
    const path = new URL(String(input)).pathname;
    if (path.endsWith('/view/open')) {
      if (++opens === 1) return Response.json({ viewId: 'expired-view' });
      recoverySignal = init!.signal!; entered.resolve(); return receipt.promise;
    }
    if (path.endsWith('/api/session/list')) return new Response('', { status: 410 });
    if (path.endsWith('/stream/open')) admissions++;
    if (path.endsWith('/stream/read')) return Response.json(JSON.parse(String(init?.body)).ids.map((id: string) => ({ id, type: 'end' })));
    return Response.json({ ok: true });
  } });
  t.after(async () => { receipt.resolve(Response.json({ viewId: 'recovered-view' })); await carrier.dispose(); });
  await carrier.transport.fetch!('/api/session/list', { method: 'POST', body: '{}' });
  const caller = new AbortController();
  const first = carrier.transport.openStream!('$events', {}, caller.signal)[Symbol.asyncIterator]().next();
  const sibling = carrier.transport.openStream!('$events', {}, new AbortController().signal)[Symbol.asyncIterator]().next();
  const cancelled = first.then(() => 'resolved', error => error.message);
  await entered.promise;
  caller.abort(new Error('cancelled during View recovery'));
  assert.equal(await Promise.race([cancelled, delay(500, 'still waiting')]), 'cancelled during View recovery');
  assert.equal(recoverySignal?.aborted, false, 'one caller must not cancel the shared recovery');
  receipt.resolve(Response.json({ viewId: 'recovered-view' }));
  assert.deepEqual(await sibling, { done: true, value: undefined });
  assert.equal(opens, 2, 'sibling callers share one recovered View');
  assert.equal(admissions, 1, 'the cancelled caller must not open a stream after recovery');
});

for (const phase of ['headers', 'body'] as const) test(`View recovery bounds stalled ${phase} and permits a later healthy attempt`, { timeout: 8000 }, async t => {
  let opens = 0, stalled = true, recoverySignal: AbortSignal | undefined;
  const carrier = await createAssistantHttpTransport({ token, baseURL: 'http://127.0.0.1', fetch: async (input, init) => {
    init?.signal?.throwIfAborted();
    const path = new URL(String(input)).pathname;
    if (path.endsWith('/view/open')) {
      if (++opens === 1 || !stalled) return Response.json({ viewId: `view-${opens}` });
      const signal = recoverySignal = init!.signal!;
      if (phase === 'headers') return new Promise<Response>((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      });
      return new Response(new ReadableStream({ start(controller) {
        controller.enqueue(new TextEncoder().encode('{"viewId":'));
        signal.addEventListener('abort', () => controller.error(signal.reason), { once: true });
      } }), { headers: { 'content-type': 'application/json' } });
    }
    if (path.endsWith('/api/session/list')) return new Response('', { status: stalled ? 410 : 200 });
    return Response.json({ ok: true });
  } });
  t.after(() => carrier.dispose());
  await carrier.transport.fetch!('/api/session/list', { method: 'POST', body: '{}' });
  const stream = carrier.transport.openStream!('$events', {}, new AbortController().signal)[Symbol.asyncIterator]();
  const outcome = await Promise.race([
    stream.next().then(() => 'unexpected success', error => error.name), delay(6000, 'still waiting'),
  ]);
  assert.equal(outcome, 'TimeoutError', 'a failed recovery must settle instead of blocking official Client reconnection');
  assert.equal(recoverySignal?.aborted, true);
  stalled = false;
  assert.equal((await carrier.transport.fetch!('/api/session/list', { method: 'POST', body: '{}' })).status, 200);
  assert.equal(opens, 3, 'the failed shared opening must be released for a fresh attempt');
});

test('cancellation before opening sends nothing and a late opening receipt is independently closed', async () => {
  const cancelled = new AbortController();
  cancelled.abort(new Error('already closed'));
  let requests = 0;
  await assert.rejects(createAssistantHttpTransport({ token, baseURL: 'http://127.0.0.1', signal: cancelled.signal,
    fetch: async () => { requests++; return Response.json({}); },
  }), /already closed/);
  assert.equal(requests, 0);

  const lifetime = new AbortController();
  const receipt = Promise.withResolvers<Response>();
  const sent: { path: string; signal?: AbortSignal | null }[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    init?.signal?.throwIfAborted();
    const path = new URL(String(input)).pathname;
    sent.push({ path, signal: init?.signal });
    // Model a response which was already accepted before cancellation and arrives late.
    if (path.endsWith('/view/open')) return receipt.promise;
    return Response.json({ ok: true });
  };
  const opening = createAssistantHttpTransport({ token, baseURL: 'http://127.0.0.1', fetch, signal: lifetime.signal });
  lifetime.abort(new Error('cancel while opening'));
  receipt.resolve(Response.json({ viewId: 'late-view' }));
  await assert.rejects(opening, /Assistant view is closed/);
  assert.deepEqual(sent.map(row => row.path), ['/bridge/view/open', '/bridge/view/close']);
  assert.equal(sent[0]?.signal?.aborted, true);
  assert.equal(sent[1]?.signal?.aborted, false);
});

test('a late View receipt has bounded independent cleanup even when the Host stays unavailable', { timeout: 4000 }, async () => {
  const lifetime = new AbortController(), receipt = Promise.withResolvers<Response>();
  const sent: { path: string; signal?: AbortSignal | null }[] = [];
  const opening = createAssistantHttpTransport({ token, baseURL: 'http://127.0.0.1', signal: lifetime.signal,
    fetch: async (input, init) => {
      const path = new URL(String(input)).pathname; sent.push({ path, signal: init?.signal });
      if (path.endsWith('/view/open')) return receipt.promise;
      assert.equal(path, '/bridge/view/close');
      const signal = init!.signal!;
      signal.throwIfAborted();
      return new Promise<Response>((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
    },
  });
  lifetime.abort(new Error('closed before late receipt'));
  receipt.resolve(Response.json({ viewId: 'late-view' }));
  await assert.rejects(opening, /Assistant view is closed/);
  assert.deepEqual(sent.map(row => row.path), ['/bridge/view/open', '/bridge/view/close']);
  assert.equal(sent[1]?.signal?.aborted, true, 'cleanup uses its own deadline');
  assert.notEqual(sent[1]?.signal, lifetime.signal);
});

test('link carrier sends one narrow normalized command and never retries an unknown or failed reply', async t => {
  const requests: { path: string; value: unknown }[] = [];
  let reply: 'ok' | 'error' | 'malformed' | 'lost' = 'ok';
  const carrier = await createAssistantHttpTransport({ token, baseURL: 'http://127.0.0.1', fetch: async (input, init) => {
    const path = new URL(String(input)).pathname;
    requests.push({ path, value: JSON.parse(String(init?.body)) });
    if (path.endsWith('/view/open')) return Response.json({ viewId: 'link-view' });
    if (!path.endsWith('/browser/link')) return Response.json({ ok: true });
    if (reply === 'lost') throw new Error('controlled connection lost after possible native open');
    if (reply === 'error') return Response.json({ error: 'not confirmed' }, { status: 503 });
    return Response.json(reply === 'malformed' ? { ok: true, tabId: 'unexpected' } : { ok: true });
  } });
  t.after(() => carrier.dispose());
  await assert.rejects(carrier.openBrowserLink('chat', 'javascript:alert(1)', 'selection'));
  assert.equal(requests.filter(request => request.path.endsWith('/browser/link')).length, 0);
  await carrier.openBrowserLink('chat', 'HTTP://192.168.9.101:8001', 'selection');
  assert.deepEqual(requests.find(request => request.path.endsWith('/browser/link'))?.value,
    { sessionId: 'chat', url: 'http://192.168.9.101:8001/', selectionKey: 'selection' });
  for (const failure of ['error', 'malformed', 'lost'] as const) {
    reply = failure; const before = requests.length;
    await assert.rejects(carrier.openBrowserLink('chat', 'https://example.test/once', 'selection'));
    assert.equal(requests.length, before + 1, 'the carrier must not open a replacement view or repeat a possibly accepted click');
  }
});

test('settings navigation carries no destination or credentials and does not repeat uncertain opens', async t => {
  const requests: {path: string; value: unknown}[] = []; let ok = true;
  const carrier = await createAssistantHttpTransport({token, baseURL: 'http://127.0.0.1', fetch: async (input, init) => {
    const path = new URL(String(input)).pathname; requests.push({path, value: JSON.parse(String(init?.body))});
    if (path.endsWith('/view/open')) return Response.json({viewId: 'settings-view'});
    return Response.json({ok});
  }}); t.after(() => carrier.dispose());
  await carrier.openAssistantSettings(); assert.deepEqual(requests.find(row => row.path.endsWith('/browser/settings'))?.value, {});
  ok = false; const before = requests.length; await assert.rejects(carrier.openAssistantSettings(), /打开结果未能确认/);
  assert.equal(requests.length, before + 1);
});

test('link HTTP boundary rejects expanded payloads, plain chat, foreign windows and stale selections', { timeout: 30_000 }, async t => {
  const native = createNativeFixture(); const harness = await setup(native);
  t.after(async () => { try { await harness.dispose(); } finally { await native.close(); } });
  // This lower-level bridge receives an already authenticated native surface
  // from its HTTP owner. It never accepts that surface from the JSON body.
  const post = (path: string, value: unknown, view?: string, surfaceId?: string) => harness.bridge.handle(new Request(`http://127.0.0.1${path}`, {
    method: 'POST', headers: { 'content-type': 'application/json', ...view ? { 'x-aegis-view': view } : {} }, body: JSON.stringify(value),
  }), surfaceId);
  const a = await native.open('http-link-A', 'window-A'); const b = await native.open('http-link-B', 'window-B');
  const aView = (await (await post('/bridge/view/open', {}, undefined, a.id)).json()).viewId;
  const bView = (await (await post('/bridge/view/open', {}, undefined, b.id)).json()).viewId;
  const aState = await (await post('/bridge/browser/state', {}, aView, a.id)).json();
  const bState = await (await post('/bridge/browser/state', {}, bView, b.id)).json();
  const value = { sessionId: aState.sessionId, url: 'https://example.test/clicked', selectionKey: aState.selectionKey };
  for (const url of ['javascript:alert(1)', 'data:text/html,x', 'file:///C:/private', '/relative',
    'https://name:password@example.test/', 'https://example.test/\n', 'https://example.test/' + 'x'.repeat(4096)]) {
    assert.equal((await post('/bridge/browser/link', { ...value, url }, aView, a.id)).status, 400);
  }
  for (const expanded of [{ ...value, sourceTabId: b.tabId }, { ...value, contextId: b.contextId }, { ...value, snapshot: { text: 'forged' } }, { ...value, extra: true }]) {
    assert.equal((await post('/bridge/browser/link', expanded, aView, a.id)).status, 400);
  }
  assert.equal((await post('/bridge/browser/link', value, aView, b.id)).status, 410);
  assert.equal((await post('/bridge/browser/link', value, bView, b.id)).status, 400);
  // Discovering a CID in the official catalog still cannot make it the selected
  // native source for a different window.
  const list = { type: 'client-request', rpcId: 'link-list', method: 'session/list', payload: { args: { _request: {} } } };
  assert.equal((await post('/bridge/api/session/list', list, bView, b.id)).status, 200);
  assert.equal((await post('/bridge/browser/link', { ...value, selectionKey: bState.selectionKey }, bView, b.id)).status, 409);
  const plain = (await (await post('/bridge/view/open', {})).json()).viewId;
  assert.equal((await post('/bridge/api/session/list', { ...list, rpcId: 'plain-link-list' }, plain)).status, 200);
  assert.equal((await post('/bridge/browser/link', value, plain)).status, 403);
  native.addTab({ tabId: 'new-http-A', windowId: 'window-A', activate: true });
  assert.equal((await post('/bridge/browser/link', value, aView, a.id)).status, 409);
  assert.equal(native.requests.some(packet => packet.method === 'context/open-link'), false);
  const fresh = await (await post('/bridge/browser/state', {}, aView, a.id)).json();
  const opened = await post('/bridge/browser/link', { sessionId: fresh.sessionId, url: 'http://192.168.9.101:8001/explicit-click', selectionKey: fresh.selectionKey }, aView, a.id);
  assert.equal(opened.status, 200); assert.deepEqual(await opened.json(), { ok: true });
  assert.equal(native.requests.filter(packet => packet.method === 'context/open-link').length, 1);
  assert.equal(native.requests.filter(packet => packet.method === 'context/read').length, 0);
  assert.equal(harness.fixture.calls.length, 0, 'explicit navigation does not invoke the model');
});

// F1: the failed HTTP phases below never reach the real bridge. In particular,
// the preceding read has already completed; server request-abort is no oracle.
for (const loss of ['next-read-and-cancel', 'open-receipt-and-cancel'] as const) {
  test(`F1 exact browser watch recovers after lost ${loss} without waiting for its lease`, { timeout: 15_000 }, async t => {
    const native = createNativeFixture(), h = await setup(native), surface = await native.open(`f1-${loss}`);
    const nextRead = Promise.withResolvers<void>(), releaseRead = Promise.withResolvers<void>();
    let outage = false, faulted = false, reads = 0;
    const opens: { id: string; view: string; status: number }[] = [], cancels: { id: string; view: string; reached: boolean }[] = [];
    const carrier = await createAssistantHttpTransport({ token, baseURL: 'http://127.0.0.1', fetch: async (input, init) => {
      init?.signal?.throwIfAborted();
      const request = new Request(input, init), path = new URL(request.url).pathname;
      const body = await request.clone().json() as { id?: string; endpoint?: string };
      const view = request.headers.get('x-aegis-view') ?? '';
      if (path === '/bridge/stream/cancel') {
        cancels.push({ id: body.id!, view, reached: !outage });
        if (outage) throw new TypeError('controlled F1 offline before bridge');
      }
      if (path === '/bridge/stream/read' && loss === 'next-read-and-cancel' && ++reads === 2) {
        nextRead.resolve(); await releaseRead.promise;
        throw new TypeError('controlled F1 offline before bridge');
      }
      const response = await h.bridge.handle(request, surface.id);
      if (path === '/bridge/stream/read' && loss === 'next-read-and-cancel' && reads === 1) {
        assert.equal(response.status, 200);
        assert.deepEqual(await response.clone().json(), [], 'the preceding real read must be a complete successful empty reply');
      }
      if (path === '/bridge/stream/open' && body.endpoint === BROWSER_STATE_STREAM) {
        opens.push({ id: body.id!, view, status: response.status });
        if (loss === 'open-receipt-and-cancel' && !faulted) {
          faulted = true; outage = true;
          assert.equal(response.status, 200, 'the real remote resource exists before its receipt is lost');
          throw new TypeError('controlled F1 lost open receipt');
        }
      }
      return response;
    } });
    t.after(async () => { releaseRead.resolve(); try { await carrier.dispose(); } finally { await h.dispose(); await native.close(); } });
    const before = await carrier.browserState() as NativeSurfaceState;
    const first = carrier.watchBrowserState(before.version, new AbortController().signal);
    void first.catch(() => {});
    if (loss === 'next-read-and-cancel') {
      await Promise.race([nextRead.promise, first.then(() => { throw new Error('F1 precondition: watch settled before the intended lost read'); })]);
      outage = true; releaseRead.resolve();
    }
    await assert.rejects(first, /controlled F1/);
    const original = opens[0]!; assert.equal(original.status, 200); assert.ok(original.view);
    assert.ok(cancels.some(row => row.id === original.id && !row.reached), 'the first cleanup must really miss the server');
    outage = false; native.emitChanged();
    const recovered = await carrier.watchBrowserState(before.version, new AbortController().signal) as NativeSurfaceState;
    assert.equal(recovered.sessionId, before.sessionId);
    assert.equal(recovered.activeTabId, before.activeTabId);
    assert.equal(recovered.document?.documentId, before.document?.documentId);
    assert.ok(cancels.some(row => row.id === original.id && row.view === original.view && row.reached), 'recovery must clean the exact old ID in its original View');
    assert.equal(opens.length, 2); assert.equal(opens[1]!.view, original.view); assert.equal(opens[1]!.status, 200);
    assert.equal(h.fixture.calls.length, 0);
  });
}

test('F1 repeated outages do not exhaust the real View stream capacity with abandoned logical streams', { timeout: 25_000 }, async t => {
  const h = await setup();
  const hostile = new Proxy(h.host, { get(target, key, receiver) {
    if (key !== 'typertGateway') return Reflect.get(target, key, receiver);
    return { wireStream: { failure: target.typertGateway.wireStream.failure,
      async open(_endpoint: string, _payload: unknown, _uplink: AsyncIterable<unknown>, _peer: unknown, signal: AbortSignal) {
        return (async function* () {
          await new Promise<never>((_resolve, reject) => {
            if (signal.aborted) reject(signal.reason);
            else signal.addEventListener('abort', () => reject(signal.reason), { once: true });
          });
          yield 'unreachable';
        })();
      },
    } };
  } });
  const bridge = createAssistantHttpBridge(hostile);
  let offline = false, arm = false;
  let entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  let ids = new Set<string>(), read200 = new Set<string>();
  const views = new Set<string>(), statuses: number[] = [];
  const lifetime = new AbortController();
  const carrier = await createAssistantHttpTransport({ token, baseURL: 'http://127.0.0.1', fetch: async (input, init) => {
    init?.signal?.throwIfAborted();
    const request = new Request(input, init), path = new URL(request.url).pathname;
    const body = await request.clone().json() as { id?: string; ids?: string[] };
    if (path === '/bridge/stream/cancel' && offline) throw new TypeError('controlled repeated offline before bridge');
    if (path === '/bridge/stream/read' && arm) {
      arm = false; entered.resolve(); await release.promise;
      throw new TypeError('controlled repeated offline before bridge');
    }
    const response = await bridge.handle(request);
    if (path === '/bridge/stream/open') {
      statuses.push(response.status); views.add(request.headers.get('x-aegis-view')!);
      if (response.ok) ids.add(body.id!);
    }
    if (path === '/bridge/stream/read' && response.ok) {
      assert.deepEqual(await response.clone().json(), [], 'the real pending producers return a complete empty read');
      for (const id of body.ids!) if (ids.has(id)) read200.add(id);
      if (ids.size === 4 && read200.size === 4) arm = true;
    }
    return response;
  } });
  t.after(async () => { offline = false; release.resolve(); lifetime.abort(); try { await carrier.dispose(); } finally { await bridge.dispose(); await h.dispose(); } });
  const openFour = () => Array.from({ length: 4 }, () => carrier.transport.openStream!('$events', { args: {} }, lifetime.signal)[Symbol.asyncIterator]().next());
  for (let round = 0; round < 3; round++) {
    ids = new Set(); read200 = new Set(); entered = Promise.withResolvers<void>(); release = Promise.withResolvers<void>();
    const streams = openFour(); for (const stream of streams) void stream.catch(() => {});
    // A real early rejection is surfaced as such, rather than hidden by a fixture timeout.
    await Promise.race([entered.promise, ...streams.map(stream => stream.then(() => { throw new Error('Unexpected producer data'); }))]);
    assert.equal(ids.size, 4); assert.equal(read200.size, 4);
    offline = true; release.resolve();
    const stopped = await Promise.allSettled(streams);
    assert.ok(stopped.every(row => row.status === 'rejected' && /controlled repeated offline/.test(String(row.reason))));
    offline = false;
  }
  ids = new Set(); read200 = new Set(); entered = Promise.withResolvers<void>(); release = Promise.withResolvers<void>();
  const healthy = openFour(); for (const stream of healthy) void stream.catch(() => {});
  await Promise.race([entered.promise, ...healthy.map(stream => stream.then(() => { throw new Error('Unexpected producer data'); }))]);
  assert.equal(ids.size, 4, 'four new real streams must fit after three drops, with the unchanged server limit');
  assert.equal(views.size, 1, 'a new View is not a cleanup workaround');
  assert.deepEqual(statuses, Array(16).fill(200));
  assert.equal(h.fixture.calls.length, 0);
  lifetime.abort(new Error('finished recovery control')); release.resolve();
  await Promise.allSettled(healthy);
});

test('F1 cancelled caller returns while exact cleanup is held, and its successor cannot pass the cleanup receipt', { timeout: 5000 }, async t => {
  const reading = Promise.withResolvers<void>(), cleanup = Promise.withResolvers<void>(), release = Promise.withResolvers<Response>();
  const lateRead = Promise.withResolvers<Response>();
  let opens = 0; const ids: string[] = [], cleanupSignals: AbortSignal[] = [];
  const carrier = await createAssistantHttpTransport({ token, baseURL: 'http://127.0.0.1', fetch: async (input, init) => {
    init?.signal?.throwIfAborted();
    const path = new URL(String(input)).pathname, body = JSON.parse(String(init?.body));
    if (path === '/bridge/view/open') return Response.json({ viewId: 'f1-held-cleanup' });
    if (path === '/bridge/stream/open') { opens++; ids.push(body.id); return Response.json({ ok: true }); }
    if (path === '/bridge/stream/cancel' && body.id === ids[0]) {
      cleanupSignals.push(init!.signal!); cleanup.resolve(); return release.promise;
    }
    if (path === '/bridge/stream/read' && body.ids.includes(ids[0])) {
      reading.resolve(); return lateRead.promise;
    }
    if (path === '/bridge/stream/read') return Response.json(body.ids.map((id: string) => ({ id, type: 'data', value: 'successor-data' })));
    return Response.json({ ok: true });
  } });
  t.after(async () => { release.resolve(Response.json({ ok: true })); lateRead.resolve(Response.json([])); await carrier.dispose(); });
  const caller = new AbortController();
  const first = carrier.transport.openStream!(BROWSER_STATE_STREAM, { afterVersion: 0 }, caller.signal)[Symbol.asyncIterator]().next();
  await reading.promise; caller.abort(new Error('cancelled original watch'));
  await assert.rejects(first, /cancelled original watch/); await cleanup.promise;
  const second = carrier.transport.openStream!(BROWSER_STATE_STREAM, { afterVersion: 0 }, new AbortController().signal)[Symbol.asyncIterator]();
  const result = second.next(); void result.catch(() => {});
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(opens, 1, 'replacement admission cannot outrun unknown exact cleanup');
  assert.equal(cleanupSignals.length, 1, 'both callers share the one cleanup already in flight');
  assert.equal(cleanupSignals[0]!.aborted, false, 'cleanup does not inherit the original aborted caller');
  release.resolve(Response.json({ ok: true }));
  lateRead.resolve(Response.json([{ id: ids[0], type: 'data', value: 'late-old-data' }]));
  assert.deepEqual(await result, { done: false, value: 'successor-data' });
  await second.return?.();
});

for (const failure of ['http-error', 'invalid-receipt', 'timeout'] as const) {
  test(`F1 ${failure} cleanup remains unknown until an exact acknowledged retry`, { timeout: 8000 }, async t => {
    let healthy = false, opens = 0; const opened: string[] = [], cancelled: string[] = [];
    const carrier = await createAssistantHttpTransport({ token, baseURL: 'http://127.0.0.1', fetch: async (input, init) => {
      init?.signal?.throwIfAborted();
      const path = new URL(String(input)).pathname, body = JSON.parse(String(init?.body));
      if (path === '/bridge/view/open') return Response.json({ viewId: 'f1-unknown-cleanup' });
      if (path === '/bridge/stream/open') { opens++; opened.push(body.id); }
      if (path === '/bridge/stream/read') return Response.json(body.ids.map((id: string) => ({ id, type: 'data', value: 'live-resource-data' })));
      if (path === '/bridge/stream/cancel') {
        cancelled.push(body.id);
        if (!healthy) {
          if (failure === 'http-error') return new Response('', { status: 503 });
          if (failure === 'invalid-receipt') return Response.json({ ok: false });
          return new Promise<Response>((_resolve, reject) => {
            const signal = init!.signal!;
            const abort = () => reject(signal.reason);
            signal.addEventListener('abort', abort, { once: true }); if (signal.aborted) abort();
          });
        }
      }
      return Response.json({ ok: true });
    } });
    t.after(async () => { healthy = true; await carrier.dispose(); });
    const stream = () => carrier.transport.openStream!('$events', { args: {} }, new AbortController().signal)[Symbol.asyncIterator]();
    const first = stream(); assert.deepEqual(await first.next(), { done: false, value: 'live-resource-data' }); await first.return?.();
    assert.equal(opens, 1);
    await assert.rejects(stream().next(), /cancellation|receipt|timed out|Timeout/i);
    assert.equal(opens, 1, 'an unacknowledged cleanup cannot silently release its remote resource');
    assert.deepEqual(cancelled, [opened[0], opened[0]]);
    healthy = true;
    const recovered = stream(); assert.deepEqual(await recovered.next(), { done: false, value: 'live-resource-data' }); await recovered.return?.();
    assert.equal(opens, 2);
    assert.equal(cancelled[2], opened[0], 'the later attempt still addresses the original unknown resource');
  });
}

test('F1 a second browser watcher cannot retire an active owner or block a distinct active sibling admission', { timeout: 5000 }, async t => {
  const read = Promise.withResolvers<void>(), reply = Promise.withResolvers<Response>();
  const opened: { id: string; endpoint: string }[] = [], cancelled: string[] = [];
  let released = false;
  const carrier = await createAssistantHttpTransport({ token, baseURL: 'http://127.0.0.1', fetch: async (input, init) => {
    const path = new URL(String(input)).pathname, body = JSON.parse(String(init?.body));
    if (path === '/bridge/view/open') return Response.json({ viewId: 'f1-active-owner' });
    if (path === '/bridge/stream/open') opened.push(body);
    if (path === '/bridge/stream/cancel') cancelled.push(body.id);
    if (path === '/bridge/stream/read') {
      if (!released) { read.resolve(); return reply.promise; }
      return Response.json(body.ids.map((id: string) => ({ id, type: 'data', value: id === opened[0]!.id ? 'original-data' : 'sibling-data' })));
    }
    return Response.json({ ok: true });
  } });
  t.after(async () => { released = true; reply.resolve(Response.json([])); await carrier.dispose(); });
  const first = carrier.transport.openStream!(BROWSER_STATE_STREAM, { afterVersion: 0 }, new AbortController().signal)[Symbol.asyncIterator]();
  const firstRead = first.next(); await read.promise;
  await assert.rejects(carrier.transport.openStream!(BROWSER_STATE_STREAM, { afterVersion: 0 }, new AbortController().signal)[Symbol.asyncIterator]().next(), /already active/);
  assert.equal(opened.length, 1); assert.deepEqual(cancelled, []);
  const sibling = carrier.transport.openStream!('$events', { args: {} }, new AbortController().signal)[Symbol.asyncIterator]();
  const siblingRead = sibling.next();
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(opened.length, 2, 'an active watcher is not a global stream-admission mutex');
  released = true; reply.resolve(Response.json([{ id: opened[0]!.id, type: 'data', value: 'original-data' }]));
  assert.deepEqual(await firstRead, { done: false, value: 'original-data' });
  assert.deepEqual(await siblingRead, { done: false, value: 'sibling-data' });
  await first.return?.(); await sibling.return?.();
});

test('F1 a caller cancelled during cleanup and a disposed View cannot reopen on its late receipt', { timeout: 5000 }, async () => {
  let opens = 0, cleanups = 0; const held = Promise.withResolvers<void>(), receipt = Promise.withResolvers<Response>();
  const views: string[] = [];
  const carrier = await createAssistantHttpTransport({ token, baseURL: 'http://127.0.0.1', fetch: async (input, init) => {
    const path = new URL(String(input)).pathname, body = JSON.parse(String(init?.body));
    if (path === '/bridge/view/open') { views.push('f1-disposed-cleanup'); return Response.json({ viewId: views[0] }); }
    if (path === '/bridge/stream/open') opens++;
    if (path === '/bridge/stream/read') return Response.json(body.ids.map((id: string) => ({ id, type: 'data', value: 'live-resource-data' })));
    if (path === '/bridge/stream/cancel') {
      if (++cleanups === 1) throw new TypeError('controlled cleanup was lost');
      held.resolve(); return receipt.promise;
    }
    return Response.json({ ok: true });
  } });
  try {
    const first = carrier.transport.openStream!('$events', { args: {} }, new AbortController().signal)[Symbol.asyncIterator]();
    assert.deepEqual(await first.next(), { done: false, value: 'live-resource-data' }); await first.return?.();
    const caller = new AbortController();
    const successor = carrier.transport.openStream!('$events', { args: {} }, caller.signal)[Symbol.asyncIterator]().next();
    void successor.catch(() => {});
    await Promise.race([held.promise, successor.then(() => { throw new Error('Successor outran the unknown cleanup'); })]);
    caller.abort(new Error('cancelled while exact cleanup was held'));
    await assert.rejects(successor, /cancelled while exact cleanup/);
    await carrier.dispose(); receipt.resolve(Response.json({ ok: true }));
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(opens, 1); assert.equal(views.length, 1);
  } finally { receipt.resolve(Response.json({ ok: true })); await carrier.dispose(); }
});

test('F1 a late cleanup from an expired View cannot clear or feed its replacement owner', { timeout: 5000 }, async t => {
  const oldRead = Promise.withResolvers<void>(), oldReply = Promise.withResolvers<Response>(), oldCancel = Promise.withResolvers<Response>();
  const newRead = Promise.withResolvers<void>(), newReply = Promise.withResolvers<Response>();
  const opened: { view: string; id: string }[] = []; let viewOpens = 0;
  const carrier = await createAssistantHttpTransport({ token, baseURL: 'http://127.0.0.1', fetch: async (input, init) => {
    const path = new URL(String(input)).pathname, body = JSON.parse(String(init?.body));
    const view = new Headers(init?.headers).get('x-aegis-view')!;
    if (path === '/bridge/view/open') return Response.json({ viewId: `f1-view-${++viewOpens}` });
    if (path === '/bridge/api/session/list') return new Response('', { status: 410 });
    if (path === '/bridge/stream/open') opened.push({ view, id: body.id });
    if (path === '/bridge/stream/read') {
      if (view === 'f1-view-1') { oldRead.resolve(); return oldReply.promise; }
      newRead.resolve(); return newReply.promise;
    }
    if (path === '/bridge/stream/cancel' && view === 'f1-view-1') return oldCancel.promise;
    return Response.json({ ok: true });
  } });
  t.after(async () => { oldReply.resolve(Response.json([])); newReply.resolve(Response.json([])); oldCancel.resolve(Response.json({ ok: true })); await carrier.dispose(); });
  const original = new AbortController();
  const first = carrier.transport.openStream!(BROWSER_STATE_STREAM, { afterVersion: 0 }, original.signal)[Symbol.asyncIterator]().next();
  await oldRead.promise; original.abort(new Error('original View caller ended'));
  await assert.rejects(first, /original View caller ended/);
  assert.equal((await carrier.transport.fetch!('/api/session/list', { method: 'POST', body: '{}' })).status, 410);
  const second = carrier.transport.openStream!(BROWSER_STATE_STREAM, { afterVersion: 0 }, new AbortController().signal)[Symbol.asyncIterator]();
  const reading = second.next(); await newRead.promise;
  oldCancel.resolve(Response.json({ ok: true }));
  oldReply.resolve(Response.json([{ id: opened[0]!.id, type: 'data', value: 'late-original-data' }])); await new Promise<void>(resolve => setImmediate(resolve));
  await assert.rejects(carrier.transport.openStream!(BROWSER_STATE_STREAM, { afterVersion: 0 }, new AbortController().signal)[Symbol.asyncIterator]().next(), /already active/);
  assert.deepEqual(opened.map(row => row.view), ['f1-view-1', 'f1-view-2']);
  newReply.resolve(Response.json([{ id: opened[1]!.id, type: 'data', value: 'current-View-data' }]));
  assert.deepEqual(await reading, { done: false, value: 'current-View-data' }); await second.return?.();
});

test('F1 an acknowledged stream open with an interrupted response body remains a physical carrier failure', async t => {
  const paths: string[] = [];
  const carrier = await createAssistantHttpTransport({token: 'r'.repeat(64), baseURL: 'http://127.0.0.1:19481', fetch: async input => {
    const path = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url).pathname;
    paths.push(path);
    if (path === '/bridge/view/open') return Response.json({viewId: 'open-body-view'});
    if (path === '/bridge/stream/open') return new Response(new ReadableStream({start(controller) {
      controller.error(new TypeError('CONTROLLED acknowledged-open body interrupted'));
    }}));
    if (path === '/bridge/stream/cancel' || path === '/bridge/view/close') return Response.json({ok: true});
    assert.fail('Unexpected controlled transport route');
  }});
  t.after(() => carrier.dispose());
  await assert.rejects(carrier.transport.openStream!('controlled/body', {}, new AbortController().signal)[Symbol.asyncIterator]().next(), error => {
    assert.ok(error instanceof Error);
    assert.deepEqual((error as Error & {dshRemoteStreamFailure?: unknown}).dshRemoteStreamFailure, {kind: 'carrier'});
    return true;
  });
  assert.equal(paths.filter(path => path === '/bridge/stream/open').length, 1);
  assert.equal(paths.filter(path => path === '/bridge/stream/cancel').length, 1);
  assert.equal(paths.includes('/bridge/stream/read'), false, 'no journal frame is invented after an unconfirmed opening body');
});

test('browser state codec is per view and covers state, share, old new, watch and modern create', async t => {
  const native = createNativeFixture(), h = await setup(native), surface = await native.open('state-codec');
  const base = await native.browser.state(surface.id);
  const stamp = '10000000-0000-4000-8000-000000000001';
  const tabs = Array.from({length: 32}, (_, i) => {
    const document = {profileId: 'profile-test', windowId: 'window-test', tabId: `codec-${i}`, documentId: `doc-${i}`,
      url: `https://example.test/${i}`, title: `Codec ${i}`};
    return {tabId: document.tabId, url: document.url, title: document.title, document, shared: true};
  });
  const state: NativeSurfaceState = {...base, version: 100, tabs, sharedTabs: tabs, activeTabId: tabs[0]!.tabId,
    document: tabs[0]!.document, captureDocument: null, canCaptureRegion: false, enabled: true, status: 'readable',
    sharedDirectoryVersion: 1, sharedDirectoryLimit: 32, conversationLifecycleVersion: 1,
    canUseWorkspace: true, canUseCurrentSource: true, materialView: {sessionId: base.sessionId, stamp}};
  for (const method of ['state', 'watch', 'share', 'newConversation', 'createWindowConversation'] as const)
    t.mock.method(native.browser, method, async () => state);
  const carriers: Awaited<ReturnType<typeof createAssistantHttpTransport>>[] = [];
  t.after(async () => {for (const carrier of carriers) await carrier.dispose(); await h.dispose(); await native.close();});
  const post = (path: string, body: unknown, view?: string, compact = false) => h.bridge.handle(new Request('http://127.0.0.1' + path,
    {method: 'POST', headers: {'content-type': 'application/json', ...view ? {'x-aegis-view': view} : {},
      ...compact ? {[BROWSER_STATE_FORMAT_HEADER]: COMPACT_BROWSER_STATE_FORMAT} : {}}, body: JSON.stringify(body)}), surface.id);
  const legacyView = (await (await post('/bridge/view/open', {})).json()).viewId as string;
  const compactView = (await (await post('/bridge/view/open', {}, undefined, true)).json()).viewId as string;
  for (const [view, compact] of [[legacyView, false], [compactView, true]] as const) {
    for (const [path, body] of [['/bridge/browser/state', {}],
      ['/bridge/browser/share', {sessionId: base.sessionId, tabId: tabs[0]!.tabId, enabled: false, selectionKey: base.selectionKey}],
      ['/bridge/browser/new', {sessionId: base.sessionId, selectionKey: base.selectionKey}],
      ['/bridge/browser/conversation-view', {operation: 'create', expectedStamp: stamp}]] as const) {
      const response = await post(path, body, view); assert.equal(response.status, 200);
      const wire = await response.json(); assert.equal(Object.hasOwn(wire, 'sharedTabs'), !compact, path);
      assert.equal(parseBrowserSurfaceState(wire).sharedTabs.length, 32);
    }
  }
  const wireReads: unknown[] = [];
  const carrier = await createAssistantHttpTransport({token, baseURL: 'http://127.0.0.1', fetch: async (input, init) => {
    const request = new Request(input, init), response = await h.bridge.handle(request, surface.id);
    if (new URL(request.url).pathname === '/bridge/stream/read') wireReads.push(await response.clone().json());
    return response;
  }}); carriers.push(carrier);
  const watched = await carrier.watchBrowserState(0, AbortSignal.timeout(5000));
  assert.equal(Object.hasOwn(watched as object, 'sharedTabs'), true, 'carrier normalizes the wire before public consumers');
  assert.equal(parseBrowserSurfaceState(watched).sharedTabs.length, 32);
  assert.ok(JSON.stringify(wireReads).includes('compact-v1')); assert.equal(JSON.stringify(wireReads).includes('"sharedTabs"'), false);
  const created = await carrier.createWindowConversation(stamp);
  assert.equal(parseBrowserSurfaceState(created).sharedTabs.length, 32, 'normalized modern-create can be parsed again');
  assert.equal(state.sharedTabs.length, 32, 'wire projection never mutates internal state');
});

for (const rejectSeal of [false, true]) test('截图停止选择与关闭按请求顺序处理，停止失败时仍释放资源 ' + rejectSeal, async t => {
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const paths: string[] = [];
  const carrier = await createAssistantHttpTransport({token, baseURL: 'http://127.0.0.1', fetch: async input => {
    const path = new URL(String(input)).pathname;
    if (path === '/bridge/view/open') return Response.json({viewId: 'ready-view'});
    if (path.startsWith('/bridge/browser/regions/')) paths.push(path.split('/').at(-1)!);
    if (path.endsWith('/start')) return Response.json({captureId: 'capture-1'});
    if (path.endsWith('/seal')) {
      entered.resolve();
      await release.promise;
      if (rejectSeal) return Response.json({code: 'selector-ended'}, {status: 409});
    }
    if (path.endsWith('/end')) return Response.json({removedRegionIds: ['removed-1']});
    return Response.json({ok: true});
  }});
  t.after(() => carrier.dispose());
  const signal = new AbortController();
  const picker = await carrier.beginBrowserRegions('chat', 'key', 1, signal.signal);
  const stopping = picker.seal();
  await entered.promise;
  const ending = picker.dispose();
  try {
    await delay(0);
    assert.deepEqual(paths, ['start', 'seal']);
  } finally { release.resolve(); }
  if (rejectSeal) await assert.rejects(stopping, BrowserCaptureError);
  else await stopping;
  assert.deepEqual(await ending, ['removed-1']);
  await picker.seal();
  signal.abort();
  await assert.rejects(picker.seal(), {name: 'AbortError'});
  assert.deepEqual(paths, ['start', 'seal', 'end']);
});
