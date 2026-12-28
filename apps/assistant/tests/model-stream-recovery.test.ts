import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {createServer, type ServerResponse} from 'node:http';
import {mkdir, mkdtemp, rm} from 'node:fs/promises';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomBytes} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {Config, PiAiAdapter} from '@deepseek-ai/dsh-llm-pi-ai';
import {resolveRetryPolicy} from '@deepseek-ai/dsh-llm';
import {InMemoryCredentialStore, type Model, type Provider} from '@earendil-works/pi-ai';
import {stream, streamSimple} from '@earendil-works/pi-ai/api/openai-completions';
import {startAssistantHost} from '../src/host/host.ts';
import {listenAssistantApp} from '../src/server/app.ts';
import {createTestClient} from './support/client.ts';
import {inProcessCarrier, publishedClientModules, waitFor} from './support/runtime.ts';
import {openAppTestPage} from './support/app-page.ts';

type Scenario = 'first-event-stall' | 'midstream-stall' | 'healthy-stream' | 'auth' | 'backoff' | 'tool-preparation';
async function fixture(t: TestContext, scenario: Scenario) {
  let requests = 0, stalledRequestClosed = false;
  const cleanups: (() => void | Promise<void>)[] = [];
  t.after(async () => {for (const dispose of cleanups.reverse()) await dispose();});
  const send = (res: ServerResponse, text: string, finish = false) => {
    res.write(`data: ${JSON.stringify({id: 'controlled', object: 'chat.completion.chunk', created: 1,
      model: 'fixture', choices: [{index: 0, delta: text ? {content: text} : {}, finish_reason: finish ? 'stop' : null}]})}\n\n`);
    if (finish) res.end('data: [DONE]\n\n');
  };
  const server = createServer((req, res) => {
    if (!req.url?.endsWith('/chat/completions')) {res.writeHead(404); res.end(); return;}
    const index = ++requests; req.resume();
    if (scenario === 'auth') {res.writeHead(401, {'content-type': 'application/json'}); res.end(JSON.stringify({error: {message: 'CONTROLLED PRIVATE AUTH'}})); return;}
    if (scenario === 'backoff' && index === 1) {res.writeHead(503, {'content-type': 'application/json'}); res.end(JSON.stringify({error: {message: 'CONTROLLED PRIVATE OUTAGE'}})); return;}
    res.writeHead(200, {'content-type': 'text/event-stream'}); res.flushHeaders();
    if(scenario==='tool-preparation'&&index===1){
      const lifetime=new AbortController();res.once('close',()=>{stalledRequestClosed=true;lifetime.abort();});
      void(async()=>{let first=true;while(!lifetime.signal.aborted){
        res.write(`data: ${JSON.stringify({id:'controlled-tool',object:'chat.completion.chunk',model:'fixture',choices:[{index:0,delta:{tool_calls:[{index:0,
          ...first?{id:'preparing-file',type:'function'}:{},function:{...first?{name:'create_file'}:{},arguments:first?'{"content":"PRIVATE-FILE-CONTENT':' '}}]},finish_reason:null}]})}\n\n`);
        first=false;await delay(100,undefined,{signal:lifetime.signal});
      }})().catch(error=>{if(!lifetime.signal.aborted)res.destroy(error);});return;
    }
    if (index === 1 && (scenario === 'first-event-stall' || scenario === 'midstream-stall')) {
      if (scenario === 'midstream-stall') send(res, 'PARTIAL-CONTROLLED');
      res.once('close', () => {stalledRequestClosed = true;}); return;
    }
    if (scenario === 'healthy-stream') {
      const lifetime = new AbortController(); res.once('close', () => lifetime.abort());
      void (async () => {for (let i = 0; i < 8; i++) {send(res, 'tick '); await delay(100, undefined, {signal: lifetime.signal});}
        send(res, 'RECOVERED', true);})().catch(error => {if (!lifetime.signal.aborted) res.destroy(error);});
    } else send(res, 'RECOVERED', true);
  });
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
  cleanups.push(async () => {server.closeAllConnections(); await new Promise<void>(done => server.close(() => done()));});
  const base = fileURLToPath(new URL('../.artifacts/model-stream-recovery/', import.meta.url));
  await mkdir(base, {recursive: true}); const root = await mkdtemp(join(base, 'profile-'));
  cleanups.push(async () => {assert.equal(dirname(resolve(root)), resolve(base)); await rm(root, {recursive: true, force: true});});
  const providerId = 'controlled-stream', baseURL = `http://127.0.0.1:${(server.address() as {port: number}).port}/v1`;
  // Accelerated request limits are test-only. The real official adapter owns
  // HTTP/SSE conversion and its idle watchdog, not a synthetic timer in a model.
  const defaults = Config({providers: {[providerId]: {streamIdleTimeoutMs: 500, timeoutMs: 3000}}}).providers.get()[providerId]!;
  const model: Model<'openai-completions'> = {id: 'fixture', name: 'CONTROLLED TEST ONLY', provider: providerId,
    api: 'openai-completions', baseUrl: baseURL, contextWindow: 8192, maxTokens: 512, input: ['text'], reasoning: false,
    cost: {input: 0, output: 0, cacheRead: 0, cacheWrite: 0}, compat: {maxTokensField: 'max_tokens', supportsDeveloperRole: false}};
  const piProvider: Provider<'openai-completions'> = {id: providerId, name: 'CONTROLLED TEST ONLY',
    auth: {apiKey: {name: 'Synthetic key', async resolve() {return {auth: {apiKey: 'fixture-only'}};}}}, getModels: () => [model], stream, streamSimple};
  const backoff = scenario === 'backoff' ? 1000 : 20;
  const adapter = new PiAiAdapter({profiles: () => new Map([[providerId, {provider: providerId, displayName: 'CONTROLLED TEST ONLY', baseURL,
    timeoutMs: defaults.timeoutMs, streamIdleTimeoutMs: defaults.streamIdleTimeoutMs!,
    maxRequestImageBytes: defaults.maxRequestImageBytes!, maxRequestImages: defaults.maxRequestImages!,
    imageOffloadCountQuantum: 10, requestImagePixelBudget: defaults.requestImagePixelBudget!, requestImageBudgetCount: defaults.requestImageBudgetCount ?? 20,
      ...defaults.requestImageMaxBytes === undefined ? {} : {maxImageBytes: defaults.requestImageMaxBytes},
    retryPolicy: resolveRetryPolicy({mode: 'normal', maxRetries: 1, backoff: {initialDelayMs: backoff, maxDelayMs: backoff, jitterRatio: 0}}, 'controlled'),
    configuredMaxTokens: new Map(), modelErrors: new Map(), piProvider}]]), resolveApiKey: async () => 'fixture-only',
    auth: {credentials: new InMemoryCredentialStore(), authContext: {async env() {return undefined;}, async fileExists() {return false;}}}});
  const host = await startAssistantHost({dataRoot: root, model: {provider: providerId, model: 'fixture'}, skills: false,
    prepare(ctx) {ctx.inject(['llm'], child => child.llm.registerAdapter([providerId], adapter));}});
  cleanups.push(() => host.fiber.dispose());
  const carrier = inProcessCarrier(host), client = await createTestClient(carrier.transport, publishedClientModules());
  cleanups.push(async () => {await client.dispose(); await carrier.dispose();});
  await waitFor(client.connection.generation, value => value !== undefined);
  const sid = await client.sessions.create(), ref = client.sessions.retain(sid, {source: 'assistantView'}), binding = await ref.ready;
  cleanups.push(() => ref.release());
  return {host, sid, binding, requests: () => requests, stalledClosed: () => stalledRequestClosed,
    cleanup: (dispose: () => void | Promise<void>) => {cleanups.push(dispose);},
    events: () => binding.eventSource.getSnapshot().entries.map(row => row.event)};
}

for (const scenario of ['first-event-stall', 'midstream-stall', 'healthy-stream', 'auth'] as const)
  test(`official HTTP/SSE request recovery: ${scenario}`, {timeout: 25_000}, async t => {
    const f = await fixture(t, scenario);
    assert.equal((await f.binding.session.prompt([{type: 'text', text: 'Controlled request.'}], 'queue')).ok, true);
    await waitFor(f.binding.eventSource, () => f.events().some(event => event.type === 'turn/end'), 'official terminal');
    const end = f.events().findLast(event => event.type === 'turn/end')!;
    assert.ok(end.type === 'turn/end'); assert.equal(end.data.reason.kind, scenario === 'auth' ? 'error' : 'completed');
    const stalled = scenario === 'first-event-stall' || scenario === 'midstream-stall';
    assert.equal(f.requests(), stalled ? 2 : 1); assert.equal(f.events().filter(event => event.type === 'llm/retry').length, stalled ? 1 : 0);
    if (stalled) {
      assert.equal(f.events().find(event => event.type === 'llm/retry')!.data.failure.code, 'TIMEOUT');
      await waitFor(f.binding.session, () => f.stalledClosed(), 'cancelled stream closed');
    }
    if (scenario !== 'auth') assert.ok(f.events().some(event => event.type === 'assistant/message'
      && event.data.message.content.some(block => block.type === 'text' && block.text.includes('RECOVERED'))));
  });

test('real composer shows official backoff, Stop cancels the wait, and the next question recovers', {timeout: 25_000}, async t => {
  const f = await fixture(t, 'backoff'), token = randomBytes(32).toString('hex');
  const app = await listenAssistantApp(f.host, token); f.cleanup(() => app.dispose());
  const page = await openAppTestPage({origin: app.origin, token}); f.cleanup(() => page.close());
  await page.wait(() => !!page.sessionId && !page.button('new').disabled, 'composer ready');
  page.edit('Controlled request.'); await page.wait(() => !page.button('send').disabled, 'send ready'); page.button('send').click();
  const progress = () => page.dom.window.document.querySelector('.turn-progress:not([hidden]) .progress-text')?.textContent ?? '';
  await page.wait(() => /等待自动重试.*1\/1/.test(progress()), 'official retry visible');
  assert.doesNotMatch(progress(), /PRIVATE|CONTROLLED/);
  page.button('stop').click(); await page.wait(() => page.button('stop').hidden, 'stop terminal'); await delay(1100);
  assert.equal(f.requests(), 1, 'Stop must prevent the scheduled second HTTP request');
  page.edit('Next question.'); await page.wait(() => !page.button('send').disabled, 'next send ready'); page.button('send').click();
  await page.wait(() => page.rows('assistant').includes('RECOVERED') && page.button('stop').hidden, 'next reply');
  assert.equal(f.requests(), 2); assert.deepEqual(page.errors, []);
});

test('real composer shows streamed file preparation, Stop prevents dispatch, and the next question recovers',{timeout:25_000},async t=>{
  const f=await fixture(t,'tool-preparation'),token=randomBytes(32).toString('hex');
  const app=await listenAssistantApp(f.host,token);f.cleanup(()=>app.dispose());
  const page=await openAppTestPage({origin:app.origin,token});f.cleanup(()=>page.close());
  await page.wait(()=>!!page.sessionId&&!page.input.disabled,'file preparation composer');
  page.edit('Prepare a long document.');await page.wait(()=>!page.button('send').disabled,'file request ready');page.button('send').click();
  const progress=()=>page.dom.window.document.querySelector('.turn-progress:not([hidden]) .progress-text')?.textContent??'';
  await page.wait(()=>progress().includes('正在准备文件内容'),'file content preparation visible');
  assert.doesNotMatch(progress(),/PRIVATE|可下载|已生成/);
  const session=f.host.sessions.list().find(session=>session.id===page.sessionId);assert.ok(session);
  const events=()=>session.snapshotEvents();
  assert.equal(events().some(event=>event.type==='tool/call'),false,'partial model arguments are not dispatched');
  page.button('stop').click();await page.wait(()=>events().some(event=>event.type==='turn/end'&&event.data.reason.kind==='aborted')&&page.button('stop').hidden,'file preparation stopped');
  assert.equal(events().some(event=>event.type==='tool/call'),false);
  assert.equal(events().some(event=>event.type==='llm/retry'),false);
  await page.wait(()=>f.stalledClosed(),'partial argument HTTP stream closed');
  page.edit('Next question.');await page.wait(()=>!page.button('send').disabled,'post-file question ready');page.button('send').click();
  await page.wait(()=>page.rows('assistant').includes('RECOVERED')&&page.button('stop').hidden,'post-file reply');
  assert.equal(f.requests(),2);assert.doesNotMatch(progress(),/准备文件/);assert.deepEqual(page.errors,[]);
});
