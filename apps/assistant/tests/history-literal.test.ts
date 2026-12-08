import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { mkdir, mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import type { Context } from '@deepseek-ai/cordis';
import { createAssistantMessage, createUserMessage, createToolResultMessage, ToolCallId, type ContentBlock, type MessageSource } from '@deepseek-ai/dsh-llm';
import { SessionQueryError, SessionSearchCursor } from '@deepseek-ai/dsh-session-query';
import { SqliteSessionQueryEngine } from '@deepseek-ai/dsh-session-query-sqlite';
import { SessionSeq, deriveEventMessage, type SessionId, type Session } from '@deepseek-ai/dsh-session';
import { CompactionId, compactCheckpointSource } from '@deepseek-ai/dsh-compaction';
import { estimateMessage } from '@deepseek-ai/dsh-token-meter/estimate';
import type { SessionRequestId } from '@deepseek-ai/dsh-api-session-controller/types';
import { startAssistantHost, type AssistantHostOptions } from '../src/host/host.ts';
import AssistantHistoryQuery, { HISTORY_SEARCH_BUDGET, searchConversationHistory } from '../src/host/history-query.ts';
import { conversationSequences } from '../src/host/conversation-visibility.ts';
import { createAssistantHttpBridge } from '../src/server/transport.ts';
import { listenAssistantApp } from '../src/server/app.ts';
import { FixtureModel } from './support/runtime.ts';
import { createNativeFixture } from './support/native.ts';
import { openAppTestPage } from './support/app-page.ts';

async function setup(t: TestContext) {
  const base = fileURLToPath(new URL('../.artifacts/history-literal/', import.meta.url)); await mkdir(base, { recursive: true });
  const dataRoot = await mkdtemp(join(base, 'profile-')); const models: FixtureModel[] = [];
  let host: Context;
  const extra: (() => Promise<unknown>)[] = [];
  const open = async (options: Partial<AssistantHostOptions> = {}) => {
    const model = new FixtureModel(); models.push(model);
    host = await startAssistantHost({ dataRoot, model: { provider: 'fixture-only', model: 'fixture' }, ...options,
      prepare(ctx) { ctx.inject(['llm'], child => { child.llm.registerAdapter(['fixture-only'], model); }); } });
    return host;
  };
  await open();
  t.after(async () => { try { for (const close of extra.reverse()) await close(); } finally { await host.fiber.dispose();
    assert.equal(dirname(resolve(dataRoot)), resolve(base)); await rm(dataRoot, { recursive: true, force: true }); } });
  const seed = async (question: string, blocks: ContentBlock[] = [{ type: 'text', text: '正常回答' }]) => {
    const id = (await host.sessionController.create({})).sessionId; const session = host.sessions.get(id)!;
    session.append('turn/start', { turn: 1 });
    session.append('step/start', { turn: 1, step: 1 });
    const human = session.append('user/message', createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: question }] }), { surfaceOp: 'append' });
    session.append('assistant/message', { turn: 1, step: 1, stream: [], message: createAssistantMessage({ source: { provider: 'fixture-only', model: 'fixture' }, content: blocks }) }, { surfaceOp: 'append' });
    for (const block of blocks) if (block.type === 'tool-call') {
      const call = session.append('tool/call', { turn: 1, step: 1, callId: block.id, name: block.name, arguments: block.arguments });
      session.append('tool/result', { turn: 1, step: 1, message: createToolResultMessage({ callId: block.id, isError: false,
        content: [{ type: 'text', text: '工具结果专属秘密' }] }) }, { surfaceOp: 'append', sourceEventSeqs: [call.seq] });
    }
    session.append('step/end', { turn: 1, step: 1 });
    session.append('turn/end', { turn: 1, reason: { kind: 'completed' } });
    return { id, session, human };
  };
  return { dataRoot, get host() { return host; }, seed, models, extra, async restart(options: Partial<AssistantHostOptions> = {}) { await host.fiber.dispose(); return open(options); } };
}
const isCode = (code: string) => (error: unknown) => error instanceof SessionQueryError && error.code === code;

// Persisted protocol fixture, not a claimed model generation. Engine execution
// and cancellation are separately exercised in compaction.test.ts.
async function recordCheckpoint(host: Context, session: Session, close = true) {
  using observed = await host.sessionQuery.observeSession(session.id, { projectionMode: 'none' });
  const nodes = session.surface.nodes.filter(seq => observed.events[Number(seq)]!.type !== 'system/message');
  const start = nodes[0]!, end = nodes.at(-1)!, id = CompactionId(randomUUID());
  const summary = [{ type: 'text' as const, text: 'Short checkpoint without the original visible keywords.' }];
  session.append('compaction/start', { compactionId: id, turn: null });
  session.append('compaction/summary', { compactionId: id, summary, shadowedRange: { start, end }, shadowedSeqs: [...nodes],
    shadowedTokenCount: nodes.reduce((n, seq) => n + estimateMessage(deriveEventMessage(observed.events[Number(seq)]!)!), 0), provider: 'fixture-record-only', model: 'no-inference' });
  const replacement = session.append('user/message', createUserMessage({ source: compactCheckpointSource(id), content: summary }),
    { surfaceOp: { op: 'replace', startSeq: start, endSeq: end }, sourceEventSeqs: [...nodes] });
  if (close) session.append('compaction/end', { compactionId: id, turn: null });
  return replacement;
}

test('conversation search expands nested committed checkpoints without reviving semantic replacements or exposing hidden data', { timeout: 30_000 }, async t => {
  const h = await setup(t), a = await h.seed('ORIGINAL-HUMAN-ALPHA', [{ type: 'text', text: 'ORIGINAL-ANSWER-BETA' }]);
  a.session.append('user/message', createUserMessage({ source: { kind: 'runtime-context' } as unknown as MessageSource,
    content: [{ type: 'text', text: 'HIDDEN-RUNTIME-ONLY' }] }), { surfaceOp: 'append' });
  const retired = a.session.append('user/message', createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'RETIRED-SEMANTIC-VALUE' }] }), { surfaceOp: 'append' });
  a.session.append('user/message', createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'VISIBLE-CORRECTION' }] }),
    { surfaceOp: { op: 'replace', startSeq: retired.seq, endSeq: retired.seq }, sourceEventSeqs: [retired.seq] });
  await recordCheckpoint(h.host, a.session); await recordCheckpoint(h.host, a.session, false);
  assert.equal((await h.host.sessionController.search({ query: 'ORIGINAL-HUMAN-ALPHA' }, AbortSignal.timeout(5000))).items.length, 0,
    'the SDK model-current search contract remains unchanged');
  for (const query of ['ORIGINAL-HUMAN-ALPHA', 'ORIGINAL-ANSWER-BETA', 'VISIBLE-CORRECTION']) {
    assert.deepEqual((await searchConversationHistory(h.host, query, AbortSignal.timeout(5000))).items.map(item => item.sessionId), [a.id]);
  }
  for (const query of ['RETIRED-SEMANTIC-VALUE', 'HIDDEN-RUNTIME-ONLY', 'Short checkpoint']) {
    assert.equal((await searchConversationHistory(h.host, query, AbortSignal.timeout(5000))).items.length, 0, query);
  }
  using observed = await h.host.sessionQuery.observeSession(a.id, { projectionMode: 'none' });
  const corrupted = structuredClone(observed.events), summary = corrupted.findLast(event => event.type === 'compaction/summary')!;
  assert.equal(summary.type, 'compaction/summary'); summary.data.shadowedSeqs = [];
  assert.throws(() => conversationSequences(corrupted), /checkpoint provenance/);
  await h.host.sessionPersistence.flush(); await h.restart();
  assert.deepEqual((await searchConversationHistory(h.host, 'ORIGINAL-HUMAN-ALPHA', AbortSignal.timeout(5000))).items.map(item => item.sessionId), [a.id]);
  assert.equal(h.host.agents.list().length, 0); assert.equal(h.models.flatMap(model => model.calls).length, 0);
});

test('product history search grants only completed matching results and never grants an aborted response', { timeout: 30_000 }, async t => {
  const h = await setup(t);
  const bridge = createAssistantHttpBridge(h.host); h.extra.push(() => bridge.dispose());
  const call = (path: string, body: object, viewId?: string, signal?: AbortSignal) => bridge.handle(new Request('http://127.0.0.1' + path,
    { method: 'POST', headers: { 'content-type': 'application/json', ...viewId ? { 'x-aegis-view': viewId } : {} }, body: JSON.stringify(body), signal }));
  const view = (await (await call('/bridge/view/open', {})).json()).viewId;
  // Opening a View discovers its existing owner catalog. Create the search
  // targets afterward so only an actual completed search can grant them here.
  const a = await h.seed('COMPACTED-HISTORY-TARGET'), other = await h.seed('UNRELATED-CONVERSATION');
  await recordCheckpoint(h.host, a.session);
  const page = (id: SessionId, viewId: string = view) => call('/bridge/api/session/page', { type: 'client-request', rpcId: randomUUID(), method: 'session/page',
    payload: { args: { request: { address: { kind: 'session', sessionId: id } } } } }, viewId);
  assert.equal((await page(a.id)).status, 400);
  const known = (await (await call('/bridge/view/open', {})).json()).viewId;
  assert.equal((await page(a.id, known)).status, 200, 'a new owner View discovers an already existing Session');
  const engine = h.host.get('sessionQuery') as AssistantHistoryQuery, original = engine.searchConversations.bind(engine);
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>(); t.after(() => release.resolve());
  engine.searchConversations = async (...args) => { const result = await original(...args); entered.resolve(); await release.promise; return result; };
  const abort = new AbortController(), pending = call('/bridge/history/search', { query: 'COMPACTED-HISTORY-TARGET' }, view, abort.signal);
  await entered.promise; abort.abort(); release.resolve(); assert.notEqual((await pending).status, 200);
  assert.equal((await page(a.id)).status, 400, 'an aborted query must not authorize its otherwise valid hit');
  engine.searchConversations = original;
  const result = await call('/bridge/history/search', { query: 'COMPACTED-HISTORY-TARGET' }, view); assert.equal(result.status, 200);
  assert.deepEqual((await result.json()).items.map((item: { sessionId: string }) => item.sessionId), [a.id]);
  assert.equal((await page(a.id)).status, 200); assert.equal((await page(other.id)).status, 400, 'internal visibility listing does not grant unrelated IDs');
  assert.equal((await call('/bridge/history/search', { query: 'x', sessionId: other.id }, view)).status, 400);
  assert.equal(h.models.flatMap(model => model.calls).length, 0);
});

test('a semantic replacement of a checkpoint does not resurrect its compacted original in conversation search', { timeout: 30_000 }, async t => {
  const h = await setup(t), a = await h.seed('SUPERSEDED-CHECKPOINT-HUMAN');
  const checkpoint = await recordCheckpoint(h.host, a.session);
  a.session.append('user/message', createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'SEMANTIC-CORRECTED-STATE' }] }),
    { surfaceOp: { op: 'replace', startSeq: checkpoint.seq, endSeq: checkpoint.seq }, sourceEventSeqs: [checkpoint.seq] });
  assert.equal((await searchConversationHistory(h.host, 'SUPERSEDED-CHECKPOINT-HUMAN', AbortSignal.timeout(5000))).items.length, 0);
  assert.deepEqual((await searchConversationHistory(h.host, 'SEMANTIC-CORRECTED-STATE', AbortSignal.timeout(5000))).items.map(item => item.sessionId), [a.id]);
});

test('official Host/Controller finds one- and two-character Chinese keywords in visible contiguous text, live and cold', { timeout: 35_000 }, async t => {
  const h = await setup(t); const a = await h.seed('帮我整理这两个资料页', [{ type: 'text', text: '中文' }, { type: 'text', text: '关键词：浏览器方案，AlphaBeta 🧭𠮷野。' }]);
  await h.seed('另一件完全无关的事情'); await h.host.sessionPersistence.flush();
  const original = await SqliteSessionQueryEngine.prototype.searchSessions.call(h.host.sessionQuery, { query: '整理', limit: 20,
    eventFilters: [{ kind: 'type', values: ['user/message', 'assistant/message'] }, { kind: 'surface', values: ['current'] }] });
  assert.equal(original.items.length, 0, 'the fixed official unicode61 backend reproduces the short-Chinese miss');
  const oldAgents = h.host.agents.list().length;
  for (const query of ['整', '整理', '文关', '浏览 方案', 'ALPHA', '𠮷野', '🧭']) {
    const found = await h.host.sessionController.search({ query }, AbortSignal.timeout(5000));
    assert.deepEqual(found.items.map(row => row.sessionId), [a.id], `query ${query}`);
    assert.ok(found.items[0]!.snippet.length > 0);
  }
  assert.equal(h.host.agents.list().length, oldAgents);
  await h.restart();
  assert.equal(h.host.sessions.get(a.id), undefined);
  const count = h.host.sessions.list().length;
  const cold = await h.host.sessionController.search({ query: '整理' }, AbortSignal.timeout(5000));
  assert.deepEqual(cold.items.map(row => row.sessionId), [a.id]);
  assert.equal(h.host.sessions.list().length, count, 'cold search is an unpublished observation');
  assert.equal(h.host.agents.list().length, 0);
  assert.equal(h.models.flatMap(model => model.calls).length, 0);
});

test('literal matching excludes hidden context, tool arguments, reasoning and shadowed text, and treats operators as data', { timeout: 30_000 }, async t => {
  const h = await setup(t); const a = await h.seed('字面符号 .* [a] a+b \\ $ OR 和中文测试', [
    { type: 'reasoning', text: '推理专属秘密' },
    { type: 'tool-call', id: ToolCallId('hidden-call'), name: 'hidden_tool', arguments: '{"秘密":"工具专属秘密"}' },
    { type: 'text', text: '助手可见正文；北风\n  海盐。' },
  ]);
  // The pinned loop's runtime-context declaration is not exported by its public entry.
  a.session.append('user/message', createUserMessage({ source: { kind: 'runtime-context', form: 'snapshot', sections: [] } as unknown as MessageSource,
    content: [{ type: 'text', text: '网页快照专属秘密' }] }), { surfaceOp: 'append' });
  const replaced = a.session.append('user/message', createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: '已替换专属秘密' }] }), { surfaceOp: 'append' });
  a.session.append('user/message', createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: '替换后的正文' }] }),
    { surfaceOp: { op: 'replace', startSeq: replaced.seq, endSeq: replaced.seq }, sourceEventSeqs: [replaced.seq] });
  for (const query of ['.*', '[a]', 'a+b', '\\', '$', 'OR', '助手可见', '北风 海盐']) {
    const found = await h.host.sessionController.search({ query }, AbortSignal.timeout(5000)); assert.deepEqual(found.items.map(row => row.sessionId), [a.id]);
  }
  for (const query of ['网页快照专属', '工具专属', '工具结果专属', 'hidden_tool', '推理专属', '已替换专属']) {
    assert.equal((await h.host.sessionController.search({ query }, AbortSignal.timeout(5000))).items.length, 0, query);
  }
  a.session.append('user/message', createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: '用户现在明确提到网页快照专属秘密' }] }), { surfaceOp: 'append' });
  assert.deepEqual((await h.host.sessionController.search({ query: '网页快照专属' }, AbortSignal.timeout(5000))).items.map(row => row.sessionId), [a.id]);
});

test('official result limit, signed continuations and live/cold source revisions prevent stale, duplicate or forged pages', { timeout: 35_000 }, async t => {
  const h = await setup(t); const seeds = [];
  for (let i = 0; i < 22; i++) seeds.push(await h.seed(`跨页中文资料 ${i}`));
  await h.host.sessionPersistence.flush();
  const query = { query: '中文资料', limit: 3 };
  const first = await h.host.sessionQuery.searchSessions(query); assert.equal(first.items.length, 3); assert.ok(first.nextCursor);
  const next = await h.host.sessionQuery.searchSessions({ ...query, cursor: first.nextCursor });
  assert.equal(new Set([...first.items, ...next.items].map(row => row.header.id)).size, 6);
  await assert.rejects(h.host.sessionQuery.searchSessions({ ...query, query: '不同关键词', cursor: first.nextCursor }), isCode('SESSION_QUERY_INVALID_CURSOR'));
  await assert.rejects(h.host.sessionQuery.searchSessions({ ...query, cursor: SessionSearchCursor(first.nextCursor + 'x') }), isCode('SESSION_QUERY_INVALID_CURSOR'));
  seeds[0]!.session.append('user/message', createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: '原来未命中的内容现在改变了' }] }), { surfaceOp: 'append' });
  await assert.rejects(h.host.sessionQuery.searchSessions({ ...query, cursor: first.nextCursor }), isCode('SESSION_QUERY_STALE_CURSOR'));
  const bounded = await h.host.sessionController.search({ query: '中文资料' }, AbortSignal.timeout(5000));
  assert.equal(bounded.items.length, 20); assert.equal(bounded.hasMore, true); assert.equal(new Set(bounded.items.map(row => row.sessionId)).size, 20);
  const conversation = await searchConversationHistory(h.host, '中文资料', AbortSignal.timeout(5000));
  assert.equal(conversation.items.length, 20); assert.equal(conversation.hasMore, true); assert.equal(new Set(conversation.items.map(row => row.sessionId)).size, 20);
  await h.host.sessionPersistence.flush(); await h.restart();
  const cold = await h.host.sessionQuery.searchSessions(query); assert.ok(cold.nextCursor);
  const target = seeds[0]!.id;
  // A real official write handle changes an existing cold revision without publishing it live.
  const write = await h.host.sessionPersistence.open(target, 'write');
  const read = await write.read(0);
  const last = read.events.at(-1)!;
  await write.append([{ seq: SessionSeq(Number(last.seq) + 1), time: Date.now(), type: 'turn/start', data: { turn: 2 } }]);
  await write.flush(); await write.close();
  await assert.rejects(h.host.sessionQuery.searchSessions({ ...query, cursor: cold.nextCursor }), isCode('SESSION_QUERY_STALE_CURSOR'));
});

test('pre-cancel, stalled cold read and oversized history fail explicitly without activating or returning partial matches', { timeout: 30_000 }, async t => {
  const h = await setup(t); const a = await h.seed('一个普通中文记录'); await h.host.sessionPersistence.flush(); await h.restart();
  const cancelled = new AbortController(); cancelled.abort();
  await assert.rejects(h.host.sessionQuery.searchSessions({ query: '中文' }, { signal: cancelled.signal }), isCode('SESSION_QUERY_ABORTED'));
  const persistence = h.host.sessionPersistence; const original = persistence.open.bind(persistence);
  const entered = Promise.withResolvers<void>(); let released = false;
  persistence.open = async (...args) => {
    const handle = await original(...args); if (args[1] !== 'read') return handle;
    const read = handle.read.bind(handle); const close = handle.close.bind(handle);
    handle.read = async (start, end, options) => { entered.resolve(); await delay(60_000, undefined, { signal: options?.signal }); return read(start, end, options); };
    handle.close = async () => { released = true; await close(); }; return handle;
  };
  const abort = new AbortController(); const pending = h.host.sessionQuery.searchSessions({ query: '中文' }, { signal: abort.signal });
  await entered.promise; abort.abort(); await assert.rejects(pending, isCode('SESSION_QUERY_ABORTED'));
  assert.equal(released, true); assert.equal(h.host.sessions.get(a.id), undefined); persistence.open = original;
  const originalList = persistence.list.bind(persistence);
  persistence.list = async options => (await originalList(options)).map(row => ({ ...row, sizeBytes: HISTORY_SEARCH_BUDGET.maxSessionBytes + 1 }));
  await assert.rejects(h.host.sessionQuery.searchSessions({ query: '不存在的短词' }), isCode('SESSION_QUERY_INVALID_WINDOW'));
  persistence.list = originalList;
  assert.equal(h.models.flatMap(model => model.calls).length, 0);
  const closingRead = Promise.withResolvers<void>(); let closedHandle = false;
  persistence.open = async (...args) => {
    const handle = await original(...args); if (args[1] !== 'read') return handle;
    const close = handle.close.bind(handle);
    handle.read = async (_start, _end, options) => { closingRead.resolve(); await delay(60_000, undefined, { signal: options?.signal }); assert.fail('Host teardown must cancel this read'); };
    handle.close = async () => { closedHandle = true; await close(); }; return handle;
  };
  const stopped = h.host.sessionQuery.searchSessions({ query: '中文' }); await closingRead.promise;
  const shutdown = h.host.fiber.dispose(); await assert.rejects(stopped, isCode('SESSION_QUERY_ABORTED')); await shutdown;
  assert.equal(closedHandle, true, 'Host disposal must await actual handle cleanup');
});

test('a corrupt cold journal is a query failure rather than a successful empty result', { timeout: 25_000 }, async t => {
  const h = await setup(t); const a = await h.seed('历史完整性校验'); await h.host.sessionPersistence.flush(); await h.restart();
  const stored = (await h.host.sessionPersistence.list()).find(row => row.header.id === a.id)!; assert.ok(stored.location);
  const path = resolve(stored.location.path); assert.ok(path.startsWith(resolve(h.dataRoot) + sep), 'only this test Profile may be corrupted');
  const lines = (await readFile(path, 'utf8')).split('\n'); assert.ok(lines.length > 5); lines[2] = '{"invalid-event":true}';
  await writeFile(path, lines.join('\n'));
  await assert.rejects(h.host.sessionQuery.searchSessions({ query: '根本不存在的词' }), error => error instanceof SessionQueryError
    && ['SESSION_QUERY_CORRUPT_SESSION', 'SESSION_QUERY_PERSISTENCE_FAILED'].includes(error.code));
  assert.equal(h.host.sessions.get(a.id), undefined); assert.equal(h.models.flatMap(model => model.calls).length, 0);
});

test('first-page commit races retry one fresh observation, while persistent churn fails instead of inventing a result', { timeout: 25_000 }, async t => {
  const h = await setup(t); const a = await h.seed('初始正文'); const engine = h.host.sessionQuery;
  const observe = engine.observeSession.bind(engine); let writes = 0; let churn = false;
  engine.observeSession = async (...args) => {
    const observation = await observe(...args);
    if (writes === 0 || churn) {
      a.session.append('user/message', createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: '提交竞态后的新增关键词' }] }), { surfaceOp: 'append' }); writes++;
    }
    return observation;
  };
  const fresh = await engine.searchSessions({ query: '新增' }); assert.deepEqual(fresh.items.map(row => row.header.id), [a.id]); assert.equal(writes, 1);
  churn = true;
  await assert.rejects(engine.searchSessions({ query: '新增' }), isCode('SESSION_QUERY_STALE_CURSOR'));
  assert.equal(writes, 3, 'one initial read plus one bounded fresh retry, never an unbounded retry loop');
  engine.observeSession = observe;
});

test('cancel or close during official response-body parsing cannot grant the undispatched search result', { timeout: 30_000 }, async t => {
  const h = await setup(t);
  const factory = h.host.connection.createSharedFetchHandler.bind(h.host.connection);
  let hold: { entered: ReturnType<typeof Promise.withResolvers<void>>; release: ReturnType<typeof Promise.withResolvers<void>> } | undefined;
  h.host.connection.createSharedFetchHandler = (...args) => {
    const api = factory(...args); const fetch = api.fetch.bind(api);
    api.fetch = async (...request) => {
      const response = await fetch(...request); const gate = hold;
      if (new URL(request[0].url).pathname === '/api/session/search' && gate) {
        const clone = response.clone.bind(response);
        response.clone = () => { const copy = clone(); const json = copy.json.bind(copy);
          copy.json = async () => { gate.entered.resolve(); await gate.release.promise; return json(); }; return copy; };
      }
      return response;
    };
    return api;
  };
  const bridge = createAssistantHttpBridge(h.host); h.extra.push(async () => { hold?.release.resolve(); await bridge.dispose(); });
  const call = (path: string, body: object, viewId?: string, signal?: AbortSignal) => bridge.handle(new Request('http://127.0.0.1' + path,
    { method: 'POST', headers: { 'content-type': 'application/json', ...viewId ? { 'x-aegis-view': viewId } : {} }, body: JSON.stringify(body), signal }));
  const rpc = (method: string, request: object, viewId: string, signal?: AbortSignal) => call('/bridge/api/' + method,
    { type: 'client-request', rpcId: randomUUID(), method, payload: { args: { request } } }, viewId, signal);
  for (const mode of ['request', 'view'] as const) {
    const view = (await (await call('/bridge/view/open', {})).json()).viewId;
    const query = `整理记录-${mode}`;
    const a = await h.seed('需要找到的' + query), other = await h.seed('无关正文-' + mode);
    const journal = { address: { kind: 'session', sessionId: a.id } };
    assert.equal((await rpc('session/page', journal, view)).status, 400);
    hold = { entered: Promise.withResolvers<void>(), release: Promise.withResolvers<void>() };
    const abort = new AbortController(); const pending = rpc('session/search', { query }, view, abort.signal);
    await hold.entered.promise;
    if (mode === 'request') abort.abort(); else assert.equal((await call('/bridge/view/close', {}, view)).status, 200);
    hold.release.resolve(); hold = undefined;
    assert.equal((await pending).status, 500);
    assert.equal((await rpc('session/page', journal, view)).status, mode === 'request' ? 400 : 410);
    if (mode === 'request') {
      const accepted = (await (await rpc('session/search', { query }, view)).json()).result;
      assert.equal(accepted.ok, true); assert.deepEqual(accepted.value.items.map((row: { sessionId: string }) => row.sessionId), [a.id]);
      assert.equal((await rpc('session/page', journal, view)).status, 200);
      assert.equal((await rpc('session/page', { address: { kind: 'session', sessionId: other.id } }, view)).status, 400);
    }
  }
});

test('opening and closing the plain history does not retain cold chats or call the title model', { timeout: 40_000 }, async t => {
  const h = await setup(t); const id = (await h.host.sessionController.create({})).sessionId;
  await h.host.sessionController.prompt({ sessionId: id, requestId: randomUUID() as SessionRequestId, mode: 'queue', content: [{ type: 'text', text: '帮我整理这两个资料页' }] }, AbortSignal.timeout(5000));
  for (let i = 0; ; i++) {
    const journal = await h.host.sessionController.page({ address: { kind: 'session', sessionId: id }, maxMessages: 100 }, AbortSignal.timeout(5000));
    if (journal.records.some(row => row.type === 'event' && row.event.type === 'turn/end')) break;
    assert.ok(i < 200); await delay(10);
  }
  await recordCheckpoint(h.host, h.host.sessions.get(id)!);
  await h.host.sessionPersistence.flush();
  const native = createNativeFixture(); h.extra.push(() => native.close());
  await h.restart({ contextualTitles: true, browserContext: native.browser });
  native.browser.configureSessions({ async createSession() { return (await h.host.sessionController.create({})).sessionId; },
    async verifySession(sessionId) { await h.host.sessionController.page({ address: { kind: 'session', sessionId: sessionId as SessionId }, maxMessages: 1 }, AbortSignal.timeout(5000)); } });
  native.addTab({ tabId: 'active', activate: true }); const scope = await native.open('literal-history-ui');
  const app = await listenAssistantApp(h.host, randomBytes(32).toString('hex'), { browser: native.browser }); h.extra.push(() => app.dispose());
  let follows = 0;
  const page = await openAppTestPage({ origin: app.origin, token: scope.token, beforeRequest: async request => {
    if (new URL(request.url).pathname === '/bridge/stream/open' && (await request.clone().json()).endpoint === 'session/follow') follows++;
  } }); h.extra.push(() => page.close());
  await page.wait(() => !!page.sessionId && !page.input.disabled && page.element('status').textContent === '', 'active native chat');
  const before = follows; const live = h.host.sessions.list().length;
  page.button('more').click(); await delay(20); page.showHistory();
  await page.wait(() => page.historyItems.some(button => button.dataset.sessionId === id), 'cold chat in plain history');
  page.button('more').click(); await delay(20);
  assert.equal(h.host.sessions.list().length, live); assert.equal(h.host.sessions.get(id), undefined); assert.equal(follows, before);
  assert.equal(h.models.at(-1)!.calls.length, 0, 'even opening the recent menu must not trigger a title-model call');
});
