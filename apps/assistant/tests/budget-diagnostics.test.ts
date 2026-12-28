import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { budgetPayload, type BudgetFact, type BudgetObserver } from '../src/host/token-budget.ts';
import { createBudgetDiagnosticSink, BUDGET_DIAGNOSTICS_MAX_BYTES } from '../src/host/budget-diagnostics.ts';
import { startAssistantHost } from '../src/host/host.ts';
import { companyHostOptions, parseCompanyModelConfig } from '../src/host/company-model.ts';

test('numeric budget observations preserve boundaries, failures, abort identity and bad-sink independence', { timeout: 15000 }, async t => {
  let mode = 'ok', count = 1000, serverMax = 65536, requests = 0;
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const server = createServer(async (request, response) => {
    requests++; assert.equal(request.url, '/tokenize');
    for await (const _ of request) { /* drain the unchanged private test payload */ }
    if (mode === 'hold') { entered.resolve(); await release.promise; }
    if (mode === 'http') { response.writeHead(503); response.end('PRIVATE_COUNTER_ERROR'); return; }
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(mode === 'decode' ? 'PRIVATE_MALFORMED_BODY' : JSON.stringify({ count: mode === 'validate' ? -1 : count, max_model_len: serverMax }));
  });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r)); const address = server.address(); assert.ok(address && typeof address === 'object');
  t.after(async () => { release.resolve(); server.closeAllConnections(); await new Promise<void>(r => server.close(() => r())); });
  const route = { baseURL: `http://127.0.0.1:${address.port}/v1`, model: 'budget-fixture', contextWindow: 65536 };
  const payload = { model: 'budget-fixture', messages: [{ role: 'user', content: 'PRIVATE_PAGE_TEXT' }], max_tokens: 60000 };
  const facts: BudgetFact[] = [], observe: BudgetObserver = fact => { assert.ok(Object.isFrozen(fact)); facts.push(fact); };
  const run = (sink: BudgetObserver | undefined = observe, signal?: AbortSignal, ceiling = 65536) => budgetPayload(payload, route, ceiling, signal, sink);
  count = 61439; const allowed = await run() as { max_tokens: number }; assert.equal(allowed.max_tokens, 1);
  assert.deepEqual(Object.fromEntries(['count', 'serverMax', 'routeWindow', 'effectiveWindow', 'ceiling', 'reserve', 'room', 'allowedMaxTokens', 'requestedMaxTokens'].map(k => [k, facts.at(-1)![k as keyof BudgetFact]])),
    { count: 61439, serverMax: 65536, routeWindow: 65536, effectiveWindow: 65536, ceiling: 65536, reserve: 4096, room: 1, allowedMaxTokens: 1, requestedMaxTokens: 60000 });
  count = 61440; await assert.rejects(run(), e => e instanceof Error && e.message.startsWith('CONTEXT_WINDOW_EXCEEDED:'));
  assert.equal(facts.at(-1)!.outcome, 'blocked'); assert.equal(facts.at(-1)!.room, 0); assert.equal(facts.at(-1)!.allowedMaxTokens, null);
  count = 1000; serverMax = 20000; assert.equal((await run(observe, undefined, 64) as { max_tokens: number }).max_tokens, 64);
  assert.equal(facts.at(-1)!.effectiveWindow, 20000); assert.equal(facts.at(-1)!.ceiling, 64);
  for (const [next, stage] of [['http', 'status'], ['decode', 'decode'], ['validate', 'validate']]) {
    mode = next!; await assert.rejects(run());
    assert.equal(facts.at(-1)!.outcome, 'failed'); assert.equal(facts.at(-1)!.stage, stage); assert.equal(facts.at(-1)!.count, null);
  }
  mode = 'ok';
  for (const sink of [() => { throw Error('PRIVATE_SINK_THROW'); }, async () => { throw Error('PRIVATE_SINK_REJECT'); }]) {
    assert.equal((await run(sink) as { max_tokens: number }).max_tokens, 14904);
    count = 61440; serverMax = 65536;
    await assert.rejects(run(sink), e => e instanceof Error && e.message.startsWith('CONTEXT_WINDOW_EXCEEDED:'));
    count = 1000; serverMax = 20000;
  }
  const pending = Promise.withResolvers<void>();
  await Promise.race([run(() => pending.promise), delay(2000, undefined, { ref: false }).then(() => { throw Error('diagnostic I/O was awaited'); })]); pending.resolve();
  const stopped = new AbortController(), reason = Error('PRIVATE_STOP_REASON'); stopped.abort(reason); const before = requests;
  await assert.rejects(run(observe, stopped.signal), e => e === reason); assert.equal(requests, before);
  assert.equal(facts.at(-1)!.stage, 'before-counter'); assert.equal(facts.at(-1)!.outcome, 'aborted');
  mode = 'hold'; const stop = new AbortController(), work = run(observe, stop.signal); await entered.promise; stop.abort(reason);
  await assert.rejects(work, e => e === reason); release.resolve();
  assert.equal(facts.at(-1)!.stage, 'fetch'); assert.equal(facts.at(-1)!.externalAborted, true); assert.equal(facts.at(-1)!.counterAborted, true);
  assert.equal(payload.max_tokens, 60000); assert.ok(!JSON.stringify(facts).includes('PRIVATE'));
});

test('Profile binding defaults to no writes and the explicit local log is bounded and allowlisted', async t => {
  const base = fileURLToPath(new URL('../.artifacts/budget-diagnostic-tests/', import.meta.url)); await mkdir(base, { recursive: true });
  const root = await mkdtemp(join(base, 'profile-')), other = join(base, 'other-profile');
  t.after(async () => { assert.equal(dirname(resolve(root)), resolve(base)); await rm(root, { recursive: true, force: true }); });
  assert.equal(createBudgetDiagnosticSink(root, undefined), undefined);
  assert.equal(createBudgetDiagnosticSink(root, 'relative'), undefined);
  assert.equal(createBudgetDiagnosticSink(root, other), undefined);
  assert.equal(await stat(join(root, 'runtime')).then(() => true, () => false), false);
  const sink = createBudgetDiagnosticSink(root, root); assert.ok(sink);
  const fact: BudgetFact = { outcome: 'allowed', stage: 'budget', time: 1, elapsedMs: 2, counterMs: 2,
    count: 1000, serverMax: 65536, routeWindow: 65536, effectiveWindow: 65536, ceiling: 64, reserve: 4096,
    room: 60440, requestedMaxTokens: 64, allowedMaxTokens: 64, httpStatus: 200, externalAborted: false, counterAborted: false };
  await sink({ ...fact, message: 'PRIVATE_PAGE', url: 'PRIVATE_URL', key: 'PRIVATE_KEY', error: 'PRIVATE_ERROR' } as BudgetFact);
  const path = join(root, 'runtime', 'budget-facts.jsonl'); const first = await readFile(path, 'utf8'); assert.ok(!first.includes('PRIVATE'));
  let last: ReturnType<BudgetObserver> = undefined;
  for (let i = 0; i < 1200; i++) last = sink(fact);
  await last;
  const bytes = await readFile(path); assert.ok(bytes.length <= BUDGET_DIAGNOSTICS_MAX_BYTES);
  assert.ok(bytes.toString().trim().split('\n').every(line => JSON.parse(line).count === 1000));
  const resumed = createBudgetDiagnosticSink(root, root); assert.ok(resumed); await resumed(fact);
  assert.ok((await stat(path)).size <= BUDGET_DIAGNOSTICS_MAX_BYTES, 'existing log size also counts toward the file bound');
});

test('actual HostOptions and official company adapter preserve payloads with default, bound and failing file sinks', { timeout: 20000 }, async t => {
  const sent: object[] = [], counts: object[] = [];
  const sentBytes: Buffer[] = [], countedBytes: Buffer[] = [];
  const server = createServer(async (request, response) => {
    const parts: Buffer[] = []; for await (const part of request) parts.push(Buffer.from(part));
    const bytes = Buffer.concat(parts), body = bytes.toString('utf8');
    if (request.url === '/tokenize') {
      countedBytes.push(bytes); counts.push(JSON.parse(body)); response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ count: 1000, max_model_len: 65536 })); return;
    }
    sentBytes.push(bytes); sent.push(JSON.parse(body)); response.writeHead(200, { 'content-type': 'text/event-stream' });
    response.end(`data: ${JSON.stringify({ id: 'diagnostic-fixture', model: 'budget-fixture', choices: [{ index: 0, delta: { content: 'OK' }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`);
  });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r)); const address = server.address(); assert.ok(address && typeof address === 'object');
  t.after(async () => { server.closeAllConnections(); await new Promise<void>(r => server.close(() => r())); });
  const base = fileURLToPath(new URL('../.artifacts/budget-diagnostic-host/', import.meta.url)); await mkdir(base, { recursive: true });
  const config = parseCompanyModelConfig({ baseURL: `http://127.0.0.1:${address.port}/v1`, model: 'budget-fixture', contextWindow: 65536, authentication: 'none' });
  for (const kind of ['off', 'bound', 'bad']) {
    const root = await mkdtemp(join(base, kind + '-')), writes: Promise<void>[] = [];
    const sink = createBudgetDiagnosticSink(root, kind === 'off' ? undefined : root);
    if (kind === 'bad') await mkdir(join(root, 'runtime', 'budget-facts.jsonl'), { recursive: true });
    const host = await startAssistantHost({ ...companyHostOptions(root, config), skills: false, contextualTitles: false,
      onBudgetFact: sink ? fact => { const write = Promise.resolve(sink(fact)); writes.push(write); return write; } : undefined });
    try {
      const chunks = [];
      for await (const chunk of host.llm.stream({ provider: 'aegis-company', model: 'budget-fixture', messages: [{ role: 'user', content: [{ type: 'text', text: 'PRIVATE_MESSAGE' }] }] })) chunks.push(chunk);
      assert.ok(chunks.some(c => c.type === 'finish' && c.reason.kind === 'stop')); await Promise.all(writes);
      if (kind === 'off') assert.equal(await stat(join(root, 'runtime', 'budget-facts.jsonl')).then(() => true, () => false), false);
      if (kind === 'bound') {
        const log = await readFile(join(root, 'runtime', 'budget-facts.jsonl'), 'utf8'); assert.ok(!log.includes('PRIVATE'));
        const fact = JSON.parse(log); assert.equal(fact.count, 1000); assert.equal(fact.allowedMaxTokens, 60440); assert.equal(fact.outcome, 'allowed');
      }
    } finally { await host.fiber.dispose(); assert.equal(dirname(resolve(root)), resolve(base)); await rm(root, { recursive: true, force: true }); }
  }
  assert.equal(sent.length, 3); assert.equal(counts.length, 3);
  assert.deepEqual(sent[1], sent[0]); assert.deepEqual(sent[2], sent[0]);
  assert.deepEqual(counts[1], counts[0]); assert.deepEqual(counts[2], counts[0]);
  assert.ok(sentBytes[1]!.equals(sentBytes[0]!) && sentBytes[2]!.equals(sentBytes[0]!), 'actual generation request bytes are unchanged');
  assert.ok(countedBytes[1]!.equals(countedBytes[0]!) && countedBytes[2]!.equals(countedBytes[0]!), 'actual token-count request bytes are unchanged');
});
