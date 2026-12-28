import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setImmediate } from 'node:timers/promises';
import type { Context } from '@deepseek-ai/cordis';
import type { SessionBinding, SessionReference } from '@deepseek-ai/dsh-api-session-controller/client';
import { startAssistantHost, type AssistantHostOptions } from '../src/host/host.ts';
import { BROWSER_TURN_SCHEMA, BROWSER_TURN_SECTION, MAX_BROWSER_TURN_TEXT,
  type BrowserContextPreparation, type BrowserContextProvider, type BrowserTurnContext,
  type BrowserTurnPayload, type BrowserTurnSource, snapshotContext } from '../src/host/browser-context.ts';
import { capturedBrowserContext, resolveBrowserSnapshot } from '../src/host/browser-context-retention.ts';
import type { SessionEvent } from '@deepseek-ai/dsh-session';
import { createTestClient, type TestAssistantClient } from './support/client.ts';
import { FixtureModel, inProcessCarrier, publishedClientModules, waitFor } from './support/runtime.ts';
import { projectTranscript } from '../src/client/transcript.ts';
import { CompactionId } from '@deepseek-ai/dsh-compaction';

import {
  BrowserContextRegistry, BrowserContextError, MAX_SHARED_TABS,
  type BrowserDocument, type BrowserReadBridge,
} from '../src/browser/context.ts';

const scope = { profileId: 'profile-1', windowId: 'window-1' };
const page = (id: string, documentId = `${id}-doc`): BrowserDocument => ({
  ...scope, tabId: id, documentId, title: id, url: `https://example.org/${documentId}`,
});
const signal = () => new AbortController().signal;
const bridge: BrowserReadBridge = {
  async readPage(request) { return { ...request, text: `Read ${request.documentId}`, capturedAt: new Date().toISOString(), truncated: false }; },
};

test('moving an unshared B cannot interrupt X preparing its still-shared A', async () => {
  const registry = new BrowserContextRegistry(scope);
  registry.attachTab(page('A'), 'X'); registry.attachTab(page('B'), 'X', false);
  const gate = Promise.withResolvers<void>(); const entered = Promise.withResolvers<void>();
  const reading = registry.capture('X', { async readPage(request, readSignal) {
    entered.resolve(); await gate.promise; readSignal.throwIfAborted(); return bridge.readPage(request, readSignal);
  } }, signal());
  await entered.promise; const revision = registry.sourceRevision('X');
  registry.rebindTab('B', 'X', 'Y');
  assert.equal(registry.sourceRevision('X'), revision); gate.resolve();
  assert.deepEqual((await reading).map(source => source.tabId), ['A']);
  assert.deepEqual(registry.sharedTabs('Y').map(source => source.tabId), ['B']);
});

test('top + is independent; linked tabs and right-click opener retain the source conversation even after unsharing', () => {
  const registry = new BrowserContextRegistry(scope);
  registry.attachTab(page('A'), 'chat-A');
  assert.equal(registry.linkedSession(undefined), undefined);
  assert.equal(registry.linkedSession('A'), 'chat-A');
  registry.attachTab(page('B'), registry.linkedSession('A')!);
  registry.attachTab(page('E'), 'chat-B');
  registry.shareTabs('chat-A', ['E']);
  assert.equal(registry.sessionForTab('E'), 'chat-B');
  assert.equal(registry.linkedSession('E'), 'chat-B');
  registry.unshareTab('chat-B', 'E');
  assert.equal(registry.linkedSession('E'), 'chat-B');
  assert.deepEqual(registry.sharedPages('chat-A').map(p => p.tabId), ['A', 'B', 'E']);
});

test('navigate C to D updates live sources; close and native restore retain conversation without URL mapping', async () => {
  const registry = new BrowserContextRegistry(scope);
  for (const id of ['A', 'B', 'C']) registry.attachTab(page(id), 'chat-A');
  const sent = await registry.capture('chat-A', bridge, signal());
  registry.navigateTab(page('C', 'D'));
  assert.equal(registry.sessionForTab('C'), 'chat-A');
  assert.equal(registry.sharedPages('chat-A')[2]?.documentId, 'D');
  assert.equal(sent[2]?.documentId, 'C-doc');
  const binding = registry.closeTab('C')!;
  assert.equal(registry.sharedPages('chat-A').length, 2);
  registry.restoreTab(page('new-native-tab', 'D-restored'), binding);
  assert.equal(registry.sessionForTab('new-native-tab'), 'chat-A');
  assert.equal(registry.sharedPages('chat-A')[2]?.documentId, 'D-restored');
  registry.attachTab(page('another-same-URL', 'D-restored'), 'chat-independent');
  assert.equal(registry.sessionForTab('another-same-URL'), 'chat-independent');
});

for (const change of ['navigate', 'unshare', 'close', 'unshare-and-reshare'] as const) {
  test(`read result is rejected when an earlier source ${change}s during a later read`, async () => {
    const registry = new BrowserContextRegistry(scope);
    registry.attachTab(page('A'), 'chat-A');
    registry.attachTab(page('B'), 'chat-A');
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const reading = registry.capture('chat-A', {
      async readPage(request, readSignal) {
        if (request.tabId === 'B') { entered.resolve(); await release.promise; }
        return bridge.readPage(request, readSignal);
      },
    }, signal());
    await entered.promise;
    if (change === 'navigate') registry.navigateTab(page('A', 'replacement-document'));
    if (change === 'unshare') registry.unshareTab('chat-A', 'A');
    if (change === 'close') registry.closeTab('A');
    if (change === 'unshare-and-reshare') {
      registry.unshareTab('chat-A', 'A');
      registry.shareTabs('chat-A', ['A']);
    }
    release.resolve();
    await assert.rejects(reading, (e: unknown) => e instanceof BrowserContextError && e.code === 'source-changed');
  });
}

test('Profile/window isolation, document response validation and restricted scheme fail closed', async () => {
  const registry = new BrowserContextRegistry(scope);
  assert.throws(() => registry.attachTab({ ...page('bad'), profileId: 'other' }, 'chat-A'));
  assert.throws(() => registry.attachTab({ ...page('bad'), windowId: 'other' }, 'chat-A'));
  registry.attachTab(page('A'), 'chat-A');
  await assert.rejects(registry.capture('chat-A', {
    async readPage(request) { return { ...await bridge.readPage(request, signal()) as object, documentId: 'wrong' }; },
  }, signal()), /identity/);
  registry.navigateTab({ ...page('A', 'native'), url: 'chrome://settings' });
  let called = false;
  assert.deepEqual(await registry.capture('chat-A', {
    async readPage() { called = true; throw new Error('must not be called'); },
  }, signal()), []);
  assert.equal(called, false);
});

test('sharing is atomic at the limit and reading honors cancellation', async () => {
  const registry = new BrowserContextRegistry(scope);
  for (let i = 0; i < MAX_SHARED_TABS; i++) registry.attachTab(page(String(i)), 'chat-A');
  assert.throws(() => registry.attachTab(page('overflow'), 'chat-A'), /At most/);
  assert.equal(registry.sessionForTab('overflow'), undefined);
  registry.attachTab(page('extra'), 'chat-B', false);
  assert.throws(() => registry.shareTabs('chat-A', ['extra']), /At most/);
  assert.equal(registry.sharedPages('chat-A').length, MAX_SHARED_TABS);
  const abort = new AbortController();
  abort.abort();
  await assert.rejects(registry.capture('chat-A', bridge, abort.signal), { name: 'AbortError' });
});

test('removing B while A is being read cancels preparation before dispatching B', async () => {
  const registry = new BrowserContextRegistry(scope);
  registry.attachTab(page('A'), 'chat-A');
  registry.attachTab(page('B'), 'chat-A');
  const entered = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  const calls: string[] = [];
  let nativeSignal: AbortSignal | undefined;
  const reading = registry.capture('chat-A', {
    async readPage(request, readSignal) {
      calls.push(request.tabId);
      if (request.tabId === 'A') { nativeSignal = readSignal; entered.resolve(); await resume.promise; }
      return bridge.readPage(request, readSignal);
    },
  }, signal());
  const rejected = assert.rejects(reading, (error: unknown) => error instanceof BrowserContextError && error.code === 'source-changed');
  await entered.promise;
  registry.unshareTab('chat-A', 'B');
  resume.resolve();
  await rejected;
  assert.deepEqual(calls, ['A']);
  assert.equal(nativeSignal?.aborted, true);
});

test('revocation ends preparation even when the current bridge ignores abort', { timeout: 1000 }, async t => {
  const registry = new BrowserContextRegistry(scope);
  registry.attachTab(page('A'), 'chat-A');
  const entered = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  t.after(() => resume.resolve());
  let nativeSignal: AbortSignal | undefined;
  const reading = registry.capture('chat-A', {
    async readPage(request, readSignal) {
      nativeSignal = readSignal;
      entered.resolve();
      await resume.promise;
      return bridge.readPage(request, readSignal);
    },
  }, signal());
  const rejected = assert.rejects(reading, (error: unknown) => error instanceof BrowserContextError && error.code === 'source-changed');
  await entered.promise;
  registry.unshareTab('chat-A', 'A');
  assert.equal(nativeSignal?.aborted, true);
  await rejected;
});

test('revocation isolates concurrent preparations by session without aborting their caller', { timeout: 1000 }, async () => {
  const registry = new BrowserContextRegistry(scope);
  registry.attachTab(page('A'), 'chat-A');
  registry.attachTab(page('B'), 'chat-B');
  const parent = new AbortController();
  const requests: Array<{ request: Parameters<BrowserReadBridge['readPage']>[0]; signal: AbortSignal; result: ReturnType<typeof Promise.withResolvers<unknown>> }> = [];
  const paused: BrowserReadBridge = { readPage(request, readSignal) {
    const result = Promise.withResolvers<unknown>();
    requests.push({ request, signal: readSignal, result });
    return result.promise;
  } };
  const first = registry.capture('chat-A', paused, parent.signal);
  const second = registry.capture('chat-A', paused, parent.signal);
  const other = registry.capture('chat-B', paused, parent.signal);
  const changed = (error: unknown) => error instanceof BrowserContextError && error.code === 'source-changed';
  const rejected = Promise.all([assert.rejects(first, changed), assert.rejects(second, changed)]);
  registry.unshareTab('chat-A', 'A');
  await rejected;
  assert.equal(parent.signal.aborted, false);
  assert.deepEqual(requests.map(read => read.signal.aborted), [true, true, false]);
  const unaffected = requests[2]!;
  unaffected.result.resolve(await bridge.readPage(unaffected.request, unaffected.signal));
  assert.equal((await other)[0]?.tabId, 'B');
  requests[0]!.result.resolve(await bridge.readPage(requests[0]!.request, parent.signal));
  requests[1]!.result.reject(new Error('late bridge failure after revocation'));
  registry.shareTabs('chat-A', ['A']);
  assert.equal((await registry.capture('chat-A', bridge, parent.signal))[0]?.tabId, 'A');
});

const source = (id: string, text: string): BrowserTurnSource => ({ id, documentId: `document-${id}`,
  url: `https://example.test/${id}`, title: `TEST ONLY ${id}`, capturedAt: '2026-11-07T08:00:00.000Z', text, truncated: false });
// The published Client runs in isolated VM realms. Normalize its JSON wire
// data to this test realm before comparing nested arrays across a restart.
const events = (binding: SessionBinding) => structuredClone(binding.eventSource.getSnapshot().entries.map(row => row.event));
const facts = (binding: SessionBinding): BrowserTurnPayload[] => {
  const journal = events(binding).filter(event => event.type !== 'assistant/live-chunk') as SessionEvent[];
  const bySeq = new Map(journal.map(event => [Number(event.seq), event]));
  return journal.flatMap(event => {
    if (event.type !== 'user/message') return [];
    const origin = event.data.source as { kind: string; form?: string };
    if (origin.kind !== 'runtime-context' || origin.form !== 'snapshot') return [];
    const snapshot = resolveBrowserSnapshot(event, bySeq, snapshotContext);
    if (!snapshot) return [];
    // Reconstruct only the source bodies; current capability changes must come
    // from this actual runtime event, not the question's initial UI receipt.
    const { schema, requestId, capabilities } = snapshot.payload;
    return [{ schema, requestId, ...snapshotContext(snapshot.payload), capabilities } as BrowserTurnPayload];
  });
};
const scopeFacts = (binding: SessionBinding): string[] => events(binding).flatMap(event => {
  if (event.type !== 'user/message') return [];
  const source = event.data.source as { kind: string; sections?: readonly { name: string; text: string }[] };
  return source.kind === 'runtime-context' ? (source.sections ?? [])
    .filter(section => section.name === 'aegis.browser-reading-scope').map(section => section.text) : [];
});
const acceptedInputs = (binding: SessionBinding, requestId: string) => events(binding).flatMap(event =>
  event.type === 'agent/inbox/spliced' ? event.data.inserted.filter(message => message.source.kind === 'user'
    && 'rpcId' in message.source && message.source.rpcId === requestId) : []);

async function setup(t: TestContext, browserContext?: BrowserContextProvider) {
  const root = fileURLToPath(new URL('../.artifacts/browser-input-tests/', import.meta.url));
  await mkdir(root, { recursive: true });
  const dataRoot = await mkdtemp(join(root, 'profile-'));
  const fixture = new FixtureModel();
  let host: Context | undefined;
  let client: TestAssistantClient | undefined;
  let carrier: ReturnType<typeof inProcessCarrier> | undefined;
  const references = new Set<SessionReference>();
  async function disconnect() {
    for (const reference of references) reference.release();
    references.clear();
    await (async () => { await client?.dispose(); })().finally(() => carrier?.dispose());
    client = undefined; carrier = undefined;
  }
  t.after(async () => {
    try { await disconnect(); } finally {
      try { await host?.fiber.dispose(); } finally {
        assert.ok(resolve(dataRoot).startsWith(resolve(root) + sep));
        await rm(dataRoot, { recursive: true, force: true });
      }
    }
  });
  const options: AssistantHostOptions = { dataRoot, model: { provider: 'fixture-only', model: 'fixture' }, browserContext,
    prepare(ctx) { ctx.inject(['llm'], child => { child.llm.registerAdapter(['fixture-only'], fixture); }); } };
  async function connect() {
    host = await startAssistantHost(options);
    carrier = inProcessCarrier(host);
    client = await createTestClient(carrier.transport, publishedClientModules());
    await waitFor(client.connection.generation, generation => generation !== undefined);
  }
  async function retain(id: Parameters<TestAssistantClient['sessions']['retain']>[0]) {
    const reference = client!.sessions.retain(id, { source: 'assistantView' });
    references.add(reference);
    return reference.ready;
  }
  await connect();
  return { fixture, get host() { return host!; },
    async session() { return retain(await client!.sessions.create()); }, retain,
    async restart() { await disconnect(); await host!.fiber.dispose(); host = undefined; await connect(); await client!.sessions.refresh(); },
  };
}

async function send(binding: SessionBinding, text: string) {
  const submitted = binding.session.beginSubmission({ mode: 'queue', text, attachments: [] });
  const result = await binding.session.prompt([{ type: 'text', text }], 'queue', undefined, submitted.requestId);
  assert.equal(result.ok, true);
  return submitted.requestId;
}

async function ended(binding: SessionBinding, turn: number, kind: 'completed' | 'aborted' | 'error') {
  await waitFor(binding.eventSource, state => state.entries.some(row => row.event.type === 'turn/end'
    && row.event.data.turn === turn && row.event.data.reason.kind === kind), `durable ${kind} turn ${turn}`);
  await waitFor(binding.session, state => !state.running, 'official idle');
}

test('repeated excerpts stay bounded across four same-session turns and cold recovery; raw snapshots and questions remain intact', { timeout: 30_000 }, async t => {
  let capture = 0;
  const text = 'UNIQUE-EXCERPT-MARKER-' + 'body with literal {{data}} '.repeat(400);
  const h = await setup(t, { async prepare() { return { status: 'ready', sources: [{ ...source('A', text),
    capturedAt: new Date(1700000000000 + ++capture * 1000).toISOString() }] }; } });
  let binding = await h.session(); const id = binding.sessionId;
  const copies = () => h.fixture.calls.map(call => call.messages.filter(message => message.content.some(block =>
    block.type === 'text' && block.text.includes('UNIQUE-EXCERPT-MARKER-'))).length);
  for (let index = 1; index <= 4; index++) {
    if (index === 3) { await h.restart(); binding = await h.retain(id); assert.equal(h.fixture.calls.length, 2, 'opening history does not generate'); }
    await send(binding, `ordinary-${index}`); await ended(binding, index, 'completed');
  }
  assert.deepEqual(copies(), [1, 1, 1, 1]);
  const recorded = facts(binding); assert.equal(recorded.length, 4);
  assert.ok(recorded.every(value => value.sources[0]!.text === text));
  assert.equal(new Set(recorded.map(value => value.requestId)).size, 4);
  const replacements = events(binding).filter(event => event.type === 'user/message' && event.surfaceOp !== 'append');
  assert.equal(replacements.length, 0, 'new snapshots do not rewrite an earlier model prefix');
  const captures = events(binding).flatMap(event => event.type === 'user/message'
    ? capturedBrowserContext(event.data.source, snapshotContext) ?? [] : []);
  assert.equal(captures.length, 4); assert.ok(captures.every(value => value.sources[0]!.text === text));
  const rows = projectTranscript(events(binding)).rows;
  assert.equal(rows.filter(row => row.kind === 'user').length, 4, 'capture provenance never adds human questions');
  assert.equal(rows.filter(row => row.kind === 'turn' && row.evidence.browser?.pages?.[0]?.snippet).length, 4);
  assert.ok(h.fixture.calls[3]!.messages.some(message => message.content.some(block => block.type === 'text' && block.text === 'ordinary-1')));
});

test('partial multi-source retention can compact again without losing unique older bodies or merging different documents', { timeout: 30_000 }, async t => {
  const body = (marker: string) => marker + ' full original excerpt '.repeat(150);
  const p1 = body('P1-UNIQUE'), p2 = body('P2-UNIQUE'), q1 = body('Q1-UNIQUE'), q2 = body('Q2-UNIQUE');
  const versions = [[p1, q1], [p2, q1], [p2, q2], [p2, q2]];
  let capture = 0;
  const h = await setup(t, { async prepare() { const [p, q] = versions[capture++]!;
    return { status: 'ready', sources: [source('P', p!), source('Q', q!)] }; } });
  const binding = await h.session();
  for (let turn = 1; turn <= 4; turn++) { await send(binding, `compare-${turn}`); await ended(binding, turn, 'completed'); }
  const messages = h.fixture.calls[3]!.messages;
  const count = (marker: string) => messages.filter(message => message.content.some(block => block.type === 'text' && block.text.includes(marker))).length;
  assert.deepEqual([count('P1-UNIQUE'), count('P2-UNIQUE'), count('Q1-UNIQUE'), count('Q2-UNIQUE')], [1, 1, 1, 1]);
  assert.deepEqual(facts(binding).map(value => value.sources.map(source => source.text)), versions, 'raw historical evidence is unchanged');
});

test('a cold seed boundary ends an orphaned compaction lock without disabling subsequent excerpt retention', { timeout: 30_000 }, async t => {
  const text = 'ORPHAN-EXCERPT-' + 'original evidence '.repeat(550);
  const h = await setup(t, { async prepare() { return { status: 'ready', sources: [source('A', text)] }; } });
  let binding = await h.session(); const id = binding.sessionId;
  for (let turn = 1; turn <= 2; turn++) { await send(binding, `before-orphan-${turn}`); await ended(binding, turn, 'completed'); }
  const resolved = await h.host.sessionController.resolveAgent(id); assert.ok('agent' in resolved);
  resolved.agent.session.append('compaction/start', { compactionId: CompactionId('controlled-orphan'), turn: null });
  await h.host.sessionPersistence.flush(); await h.restart(); binding = await h.retain(id);
  await send(binding, 'after-orphan'); await ended(binding, 3, 'completed');
  assert.ok(events(binding).some(event => event.type === 'session/end-seed'));
  assert.equal(h.fixture.calls.length, 3);
  assert.equal(h.fixture.calls[2]!.messages.filter(message => message.content.some(block => block.type === 'text' && block.text.includes('ORPHAN-EXCERPT-'))).length, 1);
});

test('retention distinguishes last-character changes and document identity, while unsharing remains a current permission fact', { timeout: 30_000 }, async t => {
  const a = 'unchanged prefix '.repeat(500) + 'EXCERPT-END-A', b = a.slice(0, -1) + 'B';
  let turn = 0;
  const h = await setup(t, { async prepare() {
    turn++; if (turn === 3) return { status: 'not-shared', sources: [] };
    return { status: 'ready', sources: [{ ...source('A', turn < 4 ? a : b),
      ...(turn === 5 ? { documentId: 'different-document-at-same-URL' } : {}) }] };
  } });
  const binding = await h.session();
  for (let n = 1; n <= 5; n++) { await send(binding, `permission-${n}`); await ended(binding, n, 'completed'); }
  const count = (index: number, marker: string) => h.fixture.calls[index]!.messages.filter(message => message.content.some(block => block.type === 'text' && block.text.includes(marker))).length;
  assert.equal(facts(binding)[2]!.status, 'not-shared'); assert.equal(facts(binding)[2]!.capabilities.pageRead, false);
  assert.equal(count(2, 'EXCERPT-END-A'), 1, 'old evidence may remain without current permission');
  assert.equal(count(3, 'EXCERPT-END-A'), 1); assert.equal(count(3, 'EXCERPT-END-B'), 1, 'a last-character edit is not a duplicate');
  assert.equal(count(4, 'EXCERPT-END-B'), 2, 'same URL/text does not merge different documents');
});

test('official Host/Client persists unavailable capability facts without changing the question or adding tools', { timeout: 30_000 }, async t => {
  const h = await setup(t);
  const binding = await h.session();
  const requestId = await send(binding, 'What page do you actually have?');
  await ended(binding, 1, 'completed');
  const [context] = facts(binding);
  assert.deepEqual(context, { schema: BROWSER_TURN_SCHEMA, requestId, status: 'unavailable', sources: [],
    capabilities: { webpage: false, selection: false, screenshot: false, webSearch: false, pageActions: false, pageRead: false } });
  const questions = events(binding).flatMap(event => event.type === 'user/message' && event.data.source.kind === 'user' ? [event.data] : []);
  assert.equal(questions.length, 1);
  assert.deepEqual(questions[0]!.content, [{ type: 'text', text: 'What page do you actually have?' }]);
  assert.ok('rpcId' in questions[0]!.source && questions[0]!.source.rpcId === requestId);
  assert.ok(h.fixture.calls[0]!.messages.some(message => message.content.some(block => block.type === 'text'
    && block.text.includes('aegis.browser-model-context.v2') && block.text.includes('"sourceScope":{"status":"unavailable"'))));
  assert.deepEqual(h.fixture.calls[0]!.tools?.map(tool => tool.name), ['create_file', 'skill']);
  const before = facts(binding);
  const id = binding.sessionId;
  await h.restart();
  const restored = await h.retain(id);
  assert.deepEqual(facts(restored), before, 'a fresh official Host must restore the standard context event from JSONL');
  assert.equal(h.fixture.calls.length, 1, 'restoring facts must not replay the prompt');
});

test('trusted pages are frozen per turn, preserve source attribution and literal template-looking page text', { timeout: 30_000 }, async t => {
  const mutable = { status: 'ready' as const, sources: [{ ...source('A', 'PAGE-A {{not_a_prompt_variable}}') }] };
  const requests: BrowserContextPreparation[] = [];
  const h = await setup(t, { async prepare(request) { requests.push(request); return mutable; } });
  const binding = await h.session();
  const first = await send(binding, 'first question unchanged');
  await ended(binding, 1, 'completed');
  const firstFacts = facts(binding)[0]!;
  assert.equal(firstFacts.requestId, first);
  assert.equal(firstFacts.sources[0]!.text, 'PAGE-A {{not_a_prompt_variable}}');
  assert.equal(firstFacts.sources[0]!.url, 'https://example.test/A');
  assert.equal(firstFacts.capabilities.webpage, true);
  assert.equal(requests[0]!.sessionId, binding.sessionId);
  assert.equal(requests[0]!.requestId, first);
  mutable.sources[0]!.text = 'PAGE-B'; mutable.sources[0]!.documentId = 'document-B';
  mutable.sources[0]!.url = 'https://example.test/B'; mutable.sources[0]!.title = 'TEST ONLY B';
  const second = await send(binding, 'second question unchanged');
  await ended(binding, 2, 'completed');
  const recorded = facts(binding);
  assert.deepEqual(recorded[0], firstFacts, 'provider mutation must not rewrite an already admitted turn');
  assert.equal(recorded[1]!.requestId, second);
  assert.equal(recorded[1]!.sources[0]!.documentId, 'document-B');
  assert.equal(recorded[1]!.sources[0]!.text, 'PAGE-B');
  const modelHistory = h.fixture.calls[1]!.messages.flatMap(message => message.content.flatMap(block => block.type === 'text' ? [block.text] : []));
  assert.ok(modelHistory.includes('first question unchanged') && modelHistory.includes('second question unchanged'));
  assert.ok(modelHistory.some(text => text.includes('PAGE-A {{not_a_prompt_variable}}')));
  assert.ok(modelHistory.some(text => text.includes('PAGE-B')));
  assert.deepEqual(h.fixture.calls.map(call => call.tools?.map(tool => tool.name)), [
    ['create_file', 'skill'],
    ['create_file', 'read_history_source', 'skill'],
  ], 'the second request may retrieve its already-delivered history, without enabling current-page tools');
  assert.ok(recorded.every(context => !context.capabilities.pageRead && !context.capabilities.pageActions));
});

test('cancel during preparation discards late pages and keeps a later turn free of canceled sources', { timeout: 30_000 }, async t => {
  const preparing = Promise.withResolvers<BrowserContextPreparation>();
  const release = Promise.withResolvers<BrowserTurnContext>();
  let calls = 0;
  const h = await setup(t, { async prepare(request) {
    if (++calls === 1) { preparing.resolve(request); return release.promise; }
    return { status: 'not-shared', sources: [] };
  } });
  t.after(() => { release.resolve({ status: 'ready', sources: [source('late', 'LATE-PAGE-MUST-NOT-ENTER')] }); });
  let binding = await h.session();
  const canceledRequest = await send(binding, 'cancel before native input arrives');
  const active = await preparing.promise;
  assert.equal(h.fixture.calls.length, 0);
  assert.equal((await binding.session.cancel()).ok, true);
  await ended(binding, 1, 'aborted');
  assert.equal(active.signal.aborted, true);
  assert.deepEqual(acceptedInputs(binding, canceledRequest).map(message => message.content),
    [[{ type: 'text', text: 'cancel before native input arrives' }]], 'accepted input remains in the official inbox journal');
  release.resolve({ status: 'ready', sources: [source('late', 'LATE-PAGE-MUST-NOT-ENTER')] });
  await setImmediate();
  assert.equal(h.fixture.calls.length, 0);
  assert.equal(JSON.stringify(events(binding)).includes('LATE-PAGE-MUST-NOT-ENTER'), false);
  const sessionId = binding.sessionId;
  await h.restart(); binding = await h.retain(sessionId);
  assert.equal(acceptedInputs(binding, canceledRequest).length, 1, 'cold replay must retain the canceled accepted question');
  assert.equal(facts(binding).length, 0, 'no page context was admitted before cancellation');
  const next = await send(binding, 'continue without shared pages');
  await ended(binding, 2, 'completed');
  assert.equal(facts(binding).at(-1)!.requestId, next);
  assert.equal(facts(binding).at(-1)!.status, 'not-shared');
  assert.equal(JSON.stringify(h.fixture.calls).includes('LATE-PAGE-MUST-NOT-ENTER'), false);
});

test('concurrent session preparation has independent holders and request identities', { timeout: 30_000 }, async t => {
  const held = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let heldId: string;
  const h = await setup(t, { async prepare(request) {
    if (request.sessionId === heldId) { held.resolve(); await release.promise; }
    return { status: 'ready', sources: [source(String(request.sessionId), `ONLY-${request.sessionId}`)] };
  } });
  t.after(() => { release.resolve(); });
  const a = await h.session(); const b = await h.session(); heldId = a.sessionId;
  const aid = await send(a, 'question A'); await held.promise;
  const bid = await send(b, 'question B'); await ended(b, 1, 'completed');
  assert.equal(facts(b)[0]!.requestId, bid);
  assert.equal(facts(b)[0]!.sources[0]!.text, `ONLY-${b.sessionId}`);
  release.resolve(); await ended(a, 1, 'completed');
  assert.equal(facts(a)[0]!.requestId, aid);
  assert.equal(facts(a)[0]!.sources[0]!.text, `ONLY-${a.sessionId}`);
  assert.equal(JSON.stringify(facts(a)).includes(`ONLY-${b.sessionId}`), false);
});

test('Host bounds page text honestly and rejects an invalid provider result before a model call', { timeout: 30_000 }, async t => {
  let valid = true;
  const h = await setup(t, { async prepare() { return valid ? { status: 'ready', sources: [
    source('one', 'a'.repeat(10_000)), source('two', 'b'.repeat(9_000)), source('three', 'tail'),
  ] } : { status: 'ready', sources: [] }; } });
  const binding = await h.session();
  await send(binding, 'bounded input'); await ended(binding, 1, 'completed');
  const pages = facts(binding)[0]!.sources;
  assert.equal(pages.reduce((total, page) => total + page.text.length, 0), MAX_BROWSER_TURN_TEXT);
  assert.deepEqual(pages.map(page => [page.text.length, page.truncated]), [[5_998, true], [5_998, true], [4, false]]);
  valid = false;
  const rejectedRequest = await send(binding, 'invalid input cannot silently reuse old pages'); await ended(binding, 2, 'error');
  assert.equal(h.fixture.calls.length, 1);
  assert.equal(facts(binding).length, 1);
  assert.deepEqual(acceptedInputs(binding, rejectedRequest).map(message => message.content),
    [[{ type: 'text', text: 'invalid input cannot silently reuse old pages' }]], 'prepare failure does not erase an already accepted question');
  const id = binding.sessionId;
  await h.restart();
  const restored = await h.retain(id);
  assert.equal(acceptedInputs(restored, rejectedRequest).length, 1);
  assert.equal(facts(restored).length, 1, 'failed preparation cannot replace the earlier formal snapshot');
});

test('official Host persists the submitted-page marker and native truncation, rejecting contradictory page claims', { timeout: 30_000 }, async t => {
  let input: BrowserTurnContext = { status: 'ready', messagePage: { tabId: 'A', shared: false, readable: true },
    sources: [{ ...source('B', 'ONLY-SHARED-B'), truncated: true }] };
  const h = await setup(t, { async prepare() { return input; } }); const binding = await h.session();
  await send(binding, 'question from unshared A'); await ended(binding, 1, 'completed');
  assert.deepEqual(facts(binding)[0]!.messagePage, { tabId: 'A', shared: false, readable: true });
  assert.equal(facts(binding)[0]!.sources[0]!.id, 'B'); assert.equal(facts(binding)[0]!.sources[0]!.truncated, true);
  const admittedScope = scopeFacts(binding);
  assert.equal(admittedScope.length, 1, 'scope explanation is admitted by the official loop alongside the source facts');
  assert.ok(admittedScope[0]!.includes('当前页面没有共享'));
  assert.ok(admittedScope[0]!.includes('全部来自其他标签页'));
  assert.ok(h.fixture.calls[0]!.messages.some(message => message.content.some(block => block.type === 'text'
    && block.text.includes(admittedScope[0]!))), 'the official renderer forwards the admitted section text, not its event metadata name');
  const baselineCalls = h.fixture.calls.length;
  input = { status: 'ready', messagePage: { tabId: 'A', shared: true, readable: true }, sources: [source('B', 'NOT-A')] };
  const missingSource = await send(binding, 'shared current page absent from source is invalid'); await ended(binding, 2, 'error');
  assert.equal(h.fixture.calls.length, baselineCalls); assert.equal(facts(binding).length, 1);
  assert.equal(acceptedInputs(binding, missingSource).length, 1);
  input = { status: 'ready', messagePage: { tabId: 'A', shared: false, readable: true }, sources: [source('A', 'CLAIMED-UNSHARED-A')] };
  await send(binding, 'unshared page cannot appear as read source'); await ended(binding, 3, 'error');
  assert.equal(h.fixture.calls.length, baselineCalls); assert.equal(facts(binding).length, 1);
  const sessionId = binding.sessionId; await h.restart(); const restored = await h.retain(sessionId);
  assert.deepEqual(facts(restored)[0]!.messagePage, { tabId: 'A', shared: false, readable: true });
  assert.equal(facts(restored)[0]!.sources[0]!.truncated, true); assert.equal(h.fixture.calls.length, baselineCalls);
  assert.deepEqual(scopeFacts(restored), admittedScope, 'restart replays the original scope explanation without regenerating it');
});

test('legacy attachments-only material survives cold replay while later shared-page turns use their own scope', { timeout: 30_000 }, async t => {
  let input: BrowserTurnContext = { status: 'not-shared', inputScope: 'attachments-only', sources: [] };
  const h = await setup(t, { async prepare() { return input; } });
  let binding = await h.session(); await send(binding, 'previous image-only policy'); await ended(binding, 1, 'completed');
  const before = structuredClone(facts(binding)), scopes = scopeFacts(binding), id = binding.sessionId;
  assert.equal(before[0]?.inputScope, 'attachments-only'); assert.match(scopes[0]!, /没有读取共享网页正文/);
  input = { status: 'ready', messagePage: { tabId: 'A', shared: true, readable: true }, sources: [source('A', 'NEW-SHARED-PAGE-2183')] };
  await h.restart(); binding = await h.retain(id);
  assert.deepEqual(facts(binding), before); assert.deepEqual(scopeFacts(binding), scopes); assert.equal(h.fixture.calls.length, 1);
  await send(binding, 'new shared-page question'); await ended(binding, 2, 'completed');
  assert.deepEqual(facts(binding)[0], before[0]); assert.equal(facts(binding).at(-1)?.inputScope, undefined);
  assert.equal(facts(binding).at(-1)?.sources[0]?.text, 'NEW-SHARED-PAGE-2183');
  assert.match(scopeFacts(binding).at(-1)!, /不要因为有图片就忽略网页/);
});

test('official reading scope follows current-page readability and legacy identity without rewriting older turns', { timeout: 30_000 }, async t => {
  let input: BrowserTurnContext = { status: 'ready', messagePage: { tabId: 'A', shared: true, readable: true }, sources: [source('A', 'BODY-A')] };
  const h = await setup(t, { async prepare() { return input; } }); const binding = await h.session();
  await send(binding, 'current A'); await ended(binding, 1, 'completed');
  const first = scopeFacts(binding)[0]!; assert.ok(first.includes('来源标识为 "A"'));
  input = { status: 'ready', messagePage: { tabId: 'A', shared: true, readable: false }, sources: [source('B', 'BODY-B')] };
  await send(binding, 'current page cannot be read'); await ended(binding, 2, 'completed');
  assert.ok(scopeFacts(binding)[1]!.includes('当前页面本轮无法读取'));
  assert.equal(scopeFacts(binding)[1]!.includes('没有共享'), false, 'unsupported is not an invented unshare');
  input = { status: 'ready', sources: [source('B', 'BODY-B')] };
  await send(binding, 'legacy source without a message-page identity'); await ended(binding, 3, 'completed');
  assert.ok(scopeFacts(binding)[2]!.includes('没有提供发问时所在标签的身份'));
  input = { status: 'not-shared', messagePage: { tabId: 'A', shared: false, readable: true }, sources: [] };
  await send(binding, 'ordinary chat still has no browser prerequisite'); await ended(binding, 4, 'completed');
  assert.ok(scopeFacts(binding)[3]!.includes('当前页面没有共享'));
  assert.equal(scopeFacts(binding)[0], first);
  assert.equal(h.fixture.calls.length, 4);
});

test('empty current-page scope never implies other tab evidence, including after cold replay', { timeout: 30_000 }, async t => {
  let input: BrowserTurnContext = { status: 'not-shared', sources: [],
    messagePage: { tabId: 'A', shared: false, readable: true } };
  const h = await setup(t, { async prepare() { return input; } });
  const binding = await h.session();
  const currentPages = [{ shared: false, readable: true }, { shared: true, readable: false }];
  for (const [index, page] of currentPages.entries()) {
    input = { status: 'not-shared', sources: [], messagePage: { tabId: 'A', ...page } };
    await send(binding, 'Which web evidence is actually available this turn?');
    await ended(binding, index + 1, 'completed');
    assert.equal(facts(binding).at(-1)!.sources.length, 0);
    const scope = scopeFacts(binding).at(-1)!;
    assert.ok(scope.includes('没有取得其他共享网页正文'));
    assert.equal(scope.includes('下面列出的已共享网页资料全部来自其他标签页'), false);
    assert.equal(scope.includes('其他已共享标签页的资料不能冒充当前页'), false);
    assert.ok(h.fixture.calls[index]!.messages.some(message => message.content.some(block => block.type === 'text' && block.text.includes(scope))));
  }
  input = { status: 'ready', sources: [source('B', 'OTHER-TAB-EVIDENCE')],
    messagePage: { tabId: 'A', shared: false, readable: true } };
  await send(binding, 'Now another shared tab really is available'); await ended(binding, 3, 'completed');
  assert.ok(scopeFacts(binding).at(-1)!.includes('全部来自其他标签页'));
  assert.equal(facts(binding).at(-1)!.sources[0]!.id, 'B');
  const before = scopeFacts(binding), sessionId = binding.sessionId;
  await h.restart();
  assert.deepEqual(scopeFacts(await h.retain(sessionId)), before);
  assert.equal(h.fixture.calls.length, 3, 'scope correction adds no model request and replay performs no inference');
});
