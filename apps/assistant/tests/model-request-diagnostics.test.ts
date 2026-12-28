import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'node:http';
import { channel, subscribe, unsubscribe } from 'node:diagnostics_channel';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { startAssistantHost } from '../src/host/host.ts';
import { companyHostOptions, parseCompanyModelConfig } from '../src/host/company-model.ts';
import { createModelRequestDiagnosticSink, MODEL_REQUEST_DIAGNOSTICS_MAX_BYTES, withLocalVisionRequestDiagnostics, type ModelRequestFact } from '../src/host/model-request-diagnostics.ts';
import { FixtureModel } from './support/runtime.ts';
import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm';

const base = fileURLToPath(new URL('../.artifacts/model-request-diagnostic/', import.meta.url));
const frame = 'data: ' + JSON.stringify({ id: 'probe', model: 'probe-model', choices: [{ index: 0, delta: { content: 'OK' }, finish_reason: 'stop' }] }) + '\n\ndata: [DONE]\n\n';
async function until(check: () => boolean, label: string) { const end = Date.now() + 5000; while (!check()) { assert.ok(Date.now() < end, label); await delay(5); } }
const options = { provider: 'aegis-company', model: 'probe-model', messages: [{ role: 'user' as const, content: [{ type: 'text' as const, text: 'PRIVATE_PROMPT_CANARY' }] }] };

test('local process facts have no invented stream and share the existing private bounded sink', { timeout: 15000 }, async t => {
  await mkdir(base,{recursive:true});const root=await mkdtemp(join(base,'local-facts-'));
  t.after(async()=>{assert.equal(dirname(root),resolve(base));await rm(root,{recursive:true,force:true});});
  const sink=createModelRequestDiagnosticSink(root,root)!,path=join(root,'runtime/model-request-facts.jsonl');
  await sink({phase:'local-child-exit',purpose:'local-vision',time:Date.now(),elapsedMs:12,childPid:4500,processSignal:'SIGTERM',private:'PRIVATE_RUNTIME',key:'SECRET_AUTH'} as ModelRequestFact);
  await sink({phase:'local-observe-error-before-cleanup',purpose:'local-vision',operationId:2,time:Date.now(),elapsedMs:35000,callerAborted:false,code:'TIMEOUT'});
  await sink({phase:'local-child-exit',purpose:'local-vision',streamId:0,time:Date.now(),elapsedMs:1,childPid:4500});
  await sink({phase:'local-stop-start',purpose:'local-vision',time:Date.now(),elapsedMs:0});
  const text=await readFile(path,'utf8'),rows=text.trim().split('\n').map(line=>JSON.parse(line));assert.equal(rows.length,2);
  assert.equal(rows[0].childPid,4500);assert.equal(rows[0].processSignal,'SIGTERM');assert.equal(Object.hasOwn(rows[0],'streamId'),false);
  assert.equal(Object.hasOwn(rows[0],'callerAborted'),false,'process exit is not an assertion about a caller Stop');
  assert.equal(rows[1].operationId,2);assert.equal(rows[1].callerAborted,false);assert.equal(rows[1].code,'TIMEOUT');assert.doesNotMatch(text,/PRIVATE|SECRET/);
  await writeFile(path,'x'.repeat(MODEL_REQUEST_DIAGNOSTICS_MAX_BYTES-300));const reopened=createModelRequestDiagnosticSink(root,root)!;
  await reopened({phase:'local-observe-start',purpose:'local-vision',operationId:9,time:Date.now(),elapsedMs:0});
  await reopened({phase:'local-observe-start',purpose:'local-vision',operationId:10,time:Date.now(),elapsedMs:0});
  assert.ok((await stat(path)).size<=MODEL_REQUEST_DIAGNOSTICS_MAX_BYTES);assert.match(await readFile(path,'utf8'),/diagnostic-limit/);
});

test('reused local streams and a late old HTTP event retain immutable operation ownership', { timeout: 20000 }, async t => {
  await mkdir(base,{recursive:true});const root=await mkdtemp(join(base,'local-owner-')),facts:ModelRequestFact[]=[],requests:object[]=[];
  class LocalFixture extends FixtureModel{
    override async *stream(input:GenerateOptions):AsyncIterable<StreamChunk>{const request={};requests.push(request);channel('undici:request:create').publish({request});yield* super.stream(input);}
  }
  const host=await startAssistantHost({dataRoot:root,skills:false,contextualTitles:false,model:{provider:'fixture-only',model:'fixture'},
    onModelRequestFact:fact=>{facts.push(fact);},prepare(ctx){ctx.inject(['llm'],child=>child.llm.registerAdapter(['fixture-only'],new LocalFixture()));}});
  t.after(async()=>{await host.fiber.dispose();assert.equal(dirname(root),resolve(base));await rm(root,{recursive:true,force:true});});
  const operation={operationId:1,childPid:4501,started:performance.now()};
  const run=()=>host.llm.stream({provider:'fixture-only',model:'fixture',messages:options.messages,purpose:'aegis-local-visual-observation'});
  await withLocalVisionRequestDiagnostics(operation,async()=>{for await(const _ of run()){};});
  operation.operationId=2;operation.childPid=4502;operation.started=performance.now();
  await withLocalVisionRequestDiagnostics(operation,async()=>{for await(const _ of run()){};});
  const before=facts.length;channel('undici:request:headers').publish({request:requests[0],response:{statusCode:200}});
  assert.equal(facts.length,before+1);const late=facts.at(-1)!;
  assert.equal(late.phase,'response-headers');assert.equal(late.operationId,1);assert.equal(late.childPid,4501);assert.equal(late.purpose,'local-vision');
  assert.deepEqual(facts.filter(f=>f.phase==='stream-start').map(f=>[f.operationId,f.childPid]),[[1,4501],[2,4502]]);
  assert.ok(facts.every(f=>Number.isSafeInteger(f.operationElapsedMs)&&f.operationElapsedMs!>=0));
  await host.fiber.dispose();const disposed=facts.length;channel('undici:request:headers').publish({request:requests[0],response:{statusCode:200}});assert.equal(facts.length,disposed);
});

test('optional diagnostics preserve actual request bytes, responses and bad-sink behavior through official PiAI', { timeout: 30000 }, async t => {
  const bodies: Buffer[] = []; const phases: ModelRequestFact[] = []; const writes: Promise<void>[] = [];
  const server = createServer(async (req, res) => {
    const pieces: Buffer[] = []; for await (const part of req) pieces.push(Buffer.from(part)); bodies.push(Buffer.concat(pieces));
    if (req.url === '/tokenize') res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ count: 42, max_model_len: 65536 }));
    else res.writeHead(200, { 'content-type': 'text/event-stream' }).end(frame);
  });
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done)); const address = server.address(); assert.ok(address && typeof address === 'object');
  t.after(async () => { server.closeAllConnections(); await new Promise<void>(done => server.close(() => done())); });
  await mkdir(base, { recursive: true }); const config = parseCompanyModelConfig({ baseURL: 'http://127.0.0.1:' + address.port + '/v1', model: 'probe-model', contextWindow: 65536, maxTokens: 512, authentication: 'none' });
  const external = () => {}; subscribe('undici:request:create', external); t.after(() => unsubscribe('undici:request:create', external));
  for (const mode of ['off', 'bound', 'throwing', 'bad-disk']) {
    const root = await mkdtemp(join(base, mode + '-')), sink = createModelRequestDiagnosticSink(root, mode === 'off' ? undefined : root);
    if (mode === 'bad-disk') await mkdir(join(root, 'runtime', 'model-request-facts.jsonl'), { recursive: true });
    const host = await startAssistantHost({ ...companyHostOptions(root, config), skills: false, contextualTitles: false,
      onModelRequestFact: mode === 'off' ? undefined : fact => { phases.push(fact); if (mode === 'throwing') throw Error('PRIVATE_SINK_FAILURE'); const pending = Promise.resolve(sink!(fact)); writes.push(pending); return pending; } });
    try {
      const chunks = []; for await (const chunk of host.llm.stream(options)) chunks.push(chunk);
      assert.ok(chunks.some(chunk => chunk.type === 'finish' && chunk.reason.kind === 'stop'));
      await Promise.all(writes);
      if (mode === 'bound') {
        const text = await readFile(join(root, 'runtime', 'model-request-facts.jsonl'), 'utf8'); assert.doesNotMatch(text, /PRIVATE|127\.0\.0\.1|local-no-auth|probe-model/);
        const rows = text.trim().split('\n').map(line => JSON.parse(line));
        assert.ok(rows.some(row => row.phase === 'model-first-visible'));
        const created = rows.filter(row => row.phase === 'request-created'); assert.deepEqual(created.map(row => row.requestKind), ['token-count', 'model']);
        assert.equal(new Set(created.map(row => row.requestId)).size, 2, 'nested counter and generation must not reuse HTTP IDs');
        assert.equal(rows.filter(row => row.phase === 'response-headers').length, 2);
      }
      if (mode === 'off') assert.equal(await stat(join(root, 'runtime', 'model-request-facts.jsonl')).then(() => true, () => false), false);
    } finally { await host.fiber.dispose(); assert.equal(channel('undici:request:create').hasSubscribers, true, 'dispose retains unrelated subscriber'); assert.equal(dirname(resolve(root)), resolve(base)); await rm(root, { recursive: true, force: true }); }
  }
  assert.equal(bodies.length, 8); for (let i = 2; i < bodies.length; i++) assert.ok(bodies[i]!.equals(bodies[i % 2]!), 'diagnostics cannot alter counted or generated bytes');
  assert.ok(phases.some(fact => fact.phase === 'response-first-bytes' && fact.receivedBodyBytes! > 0));
});

for (const mode of ['before-headers', 'after-headers', 'heartbeat', 'reset', 'cancel'] as const) test('network phase boundary: ' + mode, { timeout: 20000 }, async t => {
  let entered = false; const release = Promise.withResolvers<void>(), facts: ModelRequestFact[] = [];
  const server = createServer(async (req, res) => {
    req.resume(); if (req.url === '/tokenize') { res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ count: 42, max_model_len: 65536 })); return; }
    entered = true;
    if (mode !== 'before-headers') { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.flushHeaders(); }
    if (mode === 'heartbeat') res.write(': heartbeat with no model event\n\n');
    await release.promise;
    if (mode === 'reset') { res.destroy(); return; }
    if (mode === 'before-headers') res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.end(frame);
  });
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done)); const address = server.address(); assert.ok(address && typeof address === 'object');
  await mkdir(base, { recursive: true }); const root = await mkdtemp(join(base, mode + '-'));
  const config = parseCompanyModelConfig({ baseURL: 'http://127.0.0.1:' + address.port + '/v1', model: 'probe-model', contextWindow: 65536, maxTokens: 512, authentication: 'none' });
  const host = await startAssistantHost({ ...companyHostOptions(root, config), skills: false, contextualTitles: false, onModelRequestFact: fact => { facts.push(fact); } });
  const abort = new AbortController(), chunks: unknown[] = [];
  const task = (async () => { try { for await (const chunk of host.llm.stream({ ...options, signal: abort.signal })) chunks.push(chunk); return undefined; } catch (error) { return error; } })();
  try {
    await until(() => entered && facts.some(f => f.phase === 'request-body-sent' && f.requestKind === 'model'), 'real model request sent');
    if (mode === 'before-headers') assert.equal(facts.some(f => f.phase === 'response-headers' && f.requestKind === 'model'), false);
    else await until(() => facts.some(f => f.phase === 'response-headers' && f.requestKind === 'model'), 'actual model response headers');
    if (mode === 'heartbeat') await until(() => facts.some(f => f.phase === 'response-first-bytes' && f.requestKind === 'model'), 'body bytes are not visible model content');
    else assert.equal(facts.some(f => f.phase === 'response-first-bytes' && f.requestKind === 'model'), false);
    assert.equal(facts.some(f => f.phase === 'model-first-visible'), false);
    if (mode === 'cancel') abort.abort(new Error('PRIVATE_CANCEL_REASON'));
    release.resolve(); await task;
    if (mode === 'cancel' || mode === 'reset') { await until(() => facts.some(f => f.phase === 'transport-error'), 'observed transport termination'); assert.equal(facts.some(f => f.phase === 'model-first-visible'), false); }
    else assert.equal(facts.some(f => f.phase === 'model-first-visible'), true);
    assert.doesNotMatch(JSON.stringify(facts), /PRIVATE|127\.0\.0\.1|heartbeat/);
  } finally { release.resolve(); abort.abort(); await task; await host.fiber.dispose(); server.closeAllConnections(); await new Promise<void>(done => server.close(() => done())); await rm(root, { recursive: true, force: true }); }
});

test('diagnostic sink is Profile bound, private, bounded across reopen and explicit about dropped events', { timeout: 15000 }, async t => {
  await mkdir(base, { recursive: true }); const root = await mkdtemp(join(base, 'sink-'));
  t.after(async () => { await rm(root, { recursive: true, force: true }); });
  assert.equal(createModelRequestDiagnosticSink(root, undefined), undefined); assert.equal(createModelRequestDiagnosticSink(root, join(root, 'other')), undefined);
  await mkdir(join(root, 'runtime')); const path = join(root, 'runtime', 'model-request-facts.jsonl');
  await writeFile(path, 'x'.repeat(MODEL_REQUEST_DIAGNOSTICS_MAX_BYTES - 300));
  const sink = createModelRequestDiagnosticSink(root, root)!;
  const fact = { phase: 'stream-start', streamId: 1, time: Date.now(), elapsedMs: 1, private: 'PRIVATE_CANARY', headers: 'SECRET_AUTH', code: 'PRIVATE_CODE' } as ModelRequestFact;
  await sink(fact); await sink(fact); await sink(fact);
  const text = await readFile(path, 'utf8'); assert.ok(Buffer.byteLength(text) <= MODEL_REQUEST_DIAGNOSTICS_MAX_BYTES); assert.ok(text.includes('diagnostic-limit')); assert.doesNotMatch(text, /PRIVATE|SECRET/);
  assert.doesNotThrow(() => sink(Object.defineProperty({}, 'phase', { get() { throw Error('PRIVATE_GETTER'); } }) as ModelRequestFact));
});


test('two Hosts and pooled requests retain their own diagnostic owner; unrelated HTTP is excluded', { timeout: 20000 }, async t => {
  const release = Promise.withResolvers<void>(); let generations = 0;
  const server = createServer(async (req, res) => {
    req.resume(); if (req.url === '/tokenize') { res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ count: 42, max_model_len: 65536 })); return; }
    if (req.url === '/unrelated') { res.end('OK'); return; }
    generations++; await release.promise; res.writeHead(200, { 'content-type': 'text/event-stream' }).end(frame);
  });
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done)); const address = server.address(); assert.ok(address && typeof address === 'object');
  await mkdir(base, { recursive: true }); const roots = await Promise.all(['a-', 'b-'].map(prefix => mkdtemp(join(base, prefix))));
  const logs: ModelRequestFact[][] = [[], []], config = parseCompanyModelConfig({ baseURL: 'http://127.0.0.1:' + address.port + '/v1', model: 'probe-model', contextWindow: 65536, maxTokens: 512, authentication: 'none' });
  const hosts = await Promise.all(roots.map((root, i) => startAssistantHost({ ...companyHostOptions(root, config), skills: false, contextualTitles: false, onModelRequestFact: fact => { logs[i]!.push(fact); } })));
  const sidA = 'session-11111111-1111-4111-8111-111111111111', sidB = 'session-22222222-2222-4222-8222-222222222222';
  const consume = async (i: number) => { const chunks = []; for await (const chunk of hosts[i]!.llm.stream({ ...options, sessionId: (i ? sidB : sidA) as NonNullable<Parameters<typeof hosts[0]['llm']['stream']>[0]['sessionId']> })) chunks.push(chunk); return chunks; };
  const running = [consume(0), consume(1)];
  try {
    await until(() => generations === 2, 'parallel official calls entered'); const count = logs.map(log => log.length);
    await (await fetch('http://127.0.0.1:' + address.port + '/unrelated')).text(); assert.deepEqual(logs.map(log => log.length), count);
    release.resolve(); await Promise.all(running);
    await hosts[0]!.fiber.dispose(); await consume(1);
    assert.equal(logs[0]!.filter(f => f.phase === 'stream-start').length, 1); assert.equal(logs[1]!.filter(f => f.phase === 'stream-start').length, 2);
    assert.ok(logs[0]!.every(f => f.sessionId === sidA)); assert.ok(logs[1]!.every(f => f.sessionId === sidB));
    for (const log of logs) for (const id of new Set(log.map(f => f.streamId))) assert.equal(log.filter(f => f.streamId === id && f.phase === 'request-created').length, 2);
  } finally { release.resolve(); await Promise.allSettled(running); await Promise.all(hosts.map(host => host.fiber.dispose())); server.closeAllConnections(); await new Promise<void>(done => server.close(() => done())); await Promise.all(roots.map(root => rm(root, { recursive: true, force: true }))); }
});

test('slow consumer is measured separately from next-event waits and return closes only its active HTTP stream', { timeout: 20000 }, async t => {
  let closed = false, sendSecond = () => {}; const facts: ModelRequestFact[] = [];
  const server = createServer((req, res) => {
    req.resume(); if (req.url === '/tokenize') { res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ count: 42, max_model_len: 65536 })); return; }
    sendSecond = () => res.write('data: ' + JSON.stringify({ id: 'probe', model: 'probe-model', choices: [{ index: 0, delta: { content: 'SECOND' }, finish_reason: null }] }) + '\n\n');
    res.on('close', () => { closed = true; }); res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write('data: ' + JSON.stringify({ id: 'probe', model: 'probe-model', choices: [{ index: 0, delta: { content: 'FIRST' }, finish_reason: null }] }) + '\n\n');
  });
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done)); const address = server.address(); assert.ok(address && typeof address === 'object');
  await mkdir(base, { recursive: true }); const root = await mkdtemp(join(base, 'return-'));
  const config = parseCompanyModelConfig({ baseURL: 'http://127.0.0.1:' + address.port + '/v1', model: 'probe-model', contextWindow: 65536, maxTokens: 512, authentication: 'none' });
  const host = await startAssistantHost({ ...companyHostOptions(root, config), skills: false, contextualTitles: false, onModelRequestFact: fact => { facts.push(fact); } });
  const abort = new AbortController(), iterator = host.llm.stream({ ...options, signal: abort.signal })[Symbol.asyncIterator]();
  try {
    while (!facts.some(f => f.phase === 'model-first-visible')) await iterator.next();
    await delay(120); sendSecond(); const second = await iterator.next();
    assert.ok(!second.done && second.value.type === 'text-delta' && second.value.text === 'SECOND', 'original chunk order is retained');
    await delay(120); await iterator.return?.();
    await until(() => closed, 'return cancels original network stream'); assert.equal(abort.signal.aborted, false, 'consumer close cannot abort the caller-owned signal');
    const end = facts.findLast(f => f.phase === 'stream-return'); assert.ok(end); assert.ok(end.consumerCloseGapMs! >= 100); assert.ok(end.consumerNextGapMs! >= 100); assert.ok(end.maxConsumerNextGapMs! >= 100); assert.ok(end.cleanupMs! >= 0);
    assert.ok(end.events! > 0); assert.doesNotMatch(JSON.stringify(facts), /PRIVATE|FIRST|127\.0\.0\.1/);
  } finally { abort.abort(); await iterator.return?.(); await host.fiber.dispose(); server.closeAllConnections(); await new Promise<void>(done => server.close(() => done())); await rm(root, { recursive: true, force: true }); }
});

test('official OpenAI length conversion is recorded as max-tokens, not an unknown or successful stop', { timeout: 15000 }, async t => {
  const facts: ModelRequestFact[] = []; const server = createServer((req, res) => {
    req.resume(); if (req.url === '/tokenize') res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ count: 42, max_model_len: 65536 }));
    else res.writeHead(200, { 'content-type': 'text/event-stream' }).end(frame.replace('"finish_reason":"stop"', '"finish_reason":"length"'));
  });
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done)); const address = server.address(); assert.ok(address && typeof address === 'object');
  await mkdir(base, { recursive: true }); const root = await mkdtemp(join(base, 'length-'));
  const config = parseCompanyModelConfig({ baseURL: 'http://127.0.0.1:' + address.port + '/v1', model: 'probe-model', contextWindow: 65536, maxTokens: 512, authentication: 'none' });
  const host = await startAssistantHost({ ...companyHostOptions(root, config), skills: false, contextualTitles: false, onModelRequestFact: fact => { facts.push(fact); } });
  try { for await (const _ of host.llm.stream(options)) { /* consume original chunks unchanged */ } assert.equal(facts.find(f => f.phase === 'model-finish')?.finishKind, 'max-tokens'); }
  finally { await host.fiber.dispose(); server.closeAllConnections(); await new Promise<void>(done => server.close(() => done())); await rm(root, { recursive: true, force: true }); }
});
