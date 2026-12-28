import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join, resolve, sep } from 'node:path';
import { createHash } from 'node:crypto';
import { joinContextSections } from '@deepseek-ai/dsh-system-prompt';
import type { Context } from '@deepseek-ai/cordis';
import { createUserMessage, LlmAdapter, ToolCallId, type GenerateOptions, type StreamChunk, type LlmModelInfo, type LlmResolvedModelInfo, type UserMessage } from '@deepseek-ai/dsh-llm';
import type { SessionEvent } from '@deepseek-ai/dsh-session';
import type { SessionBinding, SessionReference } from '@deepseek-ai/dsh-api-session-controller/client';
import { startAssistantHost } from '../src/host/host.ts';
import { snapshotContext } from '../src/host/browser-context.ts';
import { capturedBrowserContext, decodeBrowserSnapshot, resolveBrowserSnapshot, renderBrowserEvidence } from '../src/host/browser-context-retention.ts';
import { browserHistory } from '../src/host/browser-history.ts';
import { originalBrowserSnapshot, editQuestion } from '../src/host/edit-question.ts';
import { executeRegeneration } from '../src/host/regeneration.ts';
import { projectTranscript } from '../src/client/transcript.ts';
import { BROWSER_TURN_SECTION, BROWSER_EVIDENCE_PROJECTION } from '../src/browser/turn-context.ts';
import { companyHostOptions, parseCompanyModelConfig } from '../src/host/company-model.ts';
import type { BrowserTurnPayload } from '../src/browser/turn-context.ts';
import { createTestClient, type TestAssistantClient } from './support/client.ts';
import { inProcessCarrier, publishedClientModules, waitFor } from './support/runtime.ts';

const BODY = 'CANDIDATE-BODY-UNIQUE-' + 'verbatim {{data}} '.repeat(500);
class EvidenceFixture extends LlmAdapter {
  calls: GenerateOptions[] = [];
  probe = false;
  override async listModels(provider: string): Promise<readonly LlmModelInfo[]> { return [{ provider, id: 'm', name: 'CONTROLLED' }]; }
  override async resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    return { provider, id: model, name: 'CONTROLLED', context: { contextWindow: 65536 } };
  }
  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.calls.push(options);
    if (this.probe) {
      this.probe = false;
      yield { type: 'block-start', index: 0, blockType: 'tool-call' };
      yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: ToolCallId('candidate-list'),
        name: 'read_history_source', arguments: '{"operation":"list"}' } };
      yield { type: 'finish', reason: { kind: 'tool-calls' } }; return;
    }
    yield { type: 'block-start', index: 0, blockType: 'text' };
    yield { type: 'block-end', index: 0, block: { type: 'text', text: options.purpose === 'compaction' ? 'Controlled intentionally lossy summary.' : 'OK' } };
    yield { type: 'finish', reason: { kind: 'stop' } };
  }
}
const modelText = (call: GenerateOptions) => call.messages.flatMap(message => message.content)
  .filter(block => block.type === 'text').map(block => block.text).join('\n');

test('no-source rendering scopes its permissions without looking up nonexistent body witnesses', () => {
  const emptyAgent = { session: { surface: { nodes: [] }, eventAt() { throw new Error('No source must not inspect body witnesses'); } } } as unknown as Parameters<typeof renderBrowserEvidence>[0];
  for (const status of ['unavailable', 'not-shared'] as const) {
    const current: BrowserTurnPayload = { schema: 'aegis.browser-turn-context.v1', requestId: 'ordinary-empty', status, sources: [],
      capabilities: { webpage: status !== 'unavailable', selection: false, screenshot: false, webSearch: false, pageRead: false, pageActions: false } };
    const model=JSON.parse(renderBrowserEvidence(emptyAgent,current,new Map(),snapshotContext));
    assert.equal(model.sourceScope.status,status);assert.equal(model.sourceScope.capabilities.pageActions,false);
    assert.equal(model.capabilities,undefined);assert.deepEqual(model.sources,[]);
  }
});
async function setup(t: TestContext, hook?: (ctx: Context) => void, nativeCompaction = false) {
  const base = fileURLToPath(new URL('../.artifacts/browser-context-retention/', import.meta.url));
  await mkdir(base, { recursive: true }); const dataRoot = await mkdtemp(join(base, 'profile-'));
  const model = new EvidenceFixture(); let text = BODY, documentId = 'doc', shared = true, capture = 0;
  const basic = nativeCompaction ? companyHostOptions(dataRoot, parseCompanyModelConfig({ baseURL: 'http://127.0.0.1:1/v1',
    model: 'm', authentication: 'none', contextWindow: 65536 })).compaction! : undefined;
  let host: Context, client: TestAssistantClient, carrier: ReturnType<typeof inProcessCarrier>;
  const refs = new Set<SessionReference>();
  const disconnect = async () => { for (const ref of refs) ref.release(); refs.clear(); await Promise.allSettled([client?.dispose(), carrier?.dispose()]); };
  const boot = async () => {
    host = await startAssistantHost({ dataRoot, model: { provider: 'controlled-candidate', model: 'm' },
      ...basic ? { compaction: { ...basic, modelPolicies: [{ ...basic.modelPolicies![0]!, provider: 'controlled-candidate' }] } } : {},
      browserContext: { async prepare() { return shared ? { status: 'ready', sources: [{ id: 'page', documentId,
        title: 'Source', url: 'https://example.org/source', capturedAt: new Date(1700000000000 + ++capture * 1000).toISOString(), text, truncated: true }] }
        : { status: 'not-shared', sources: [] }; } },
      prepare(ctx) { ctx.inject(['llm'], child => child.llm.registerAdapter(['controlled-candidate'], model)); hook?.(ctx); } });
    carrier = inProcessCarrier(host); client = await createTestClient(carrier.transport, publishedClientModules());
    await waitFor(client.connection.generation, value => value !== undefined);
  };
  await boot();
  t.after(async () => { try { await disconnect(); } finally { try { await host?.fiber.dispose(); } finally {
    assert.ok(resolve(dataRoot).startsWith(resolve(base) + sep)); await rm(dataRoot, { recursive: true, force: true }); } } });
  const retain = async (id: Parameters<TestAssistantClient['sessions']['retain']>[0]) => {
    const ref = client.sessions.retain(id, { source: 'assistantView' }); refs.add(ref); return ref.ready;
  };
  const events = async (id: SessionBinding['sessionId']) => {
    using observed = await host.sessionQuery.observeSession(id, { projectionMode: 'none', signal: AbortSignal.timeout(5000) });
    return structuredClone(observed.events);
  };
  return { model, get host() { return host; }, retain, events,
    session: async () => retain(await client.sessions.create()),
    restart: async () => { await disconnect(); await host.fiber.dispose(); await boot(); await client.sessions.refresh(); },
    setText(value: string) { text = value; }, setDocument(value: string) { documentId = value; }, unshare() { shared = false; }, share() { shared = true; } };
}
async function send(binding: SessionBinding, text: string, turn: number) {
  const submission = binding.session.beginSubmission({ mode: 'queue', text, attachments: [] });
  assert.equal((await binding.session.prompt([{ type: 'text', text }], 'queue', undefined, submission.requestId)).ok, true);
  await waitFor(binding.eventSource, state => state.entries.some(({ event }) => event.type === 'turn/end'
    && event.data.turn === turn && event.data.reason.kind === 'completed'));
  await waitFor(binding.session, state => !state.running);
  return submission.requestId;
}

test('evidence projection keeps prior messages stable, one literal body, source receipts and a stable multi-step projection across cold restore', { timeout: 35000 }, async t => {
  const h = await setup(t); let binding = await h.session(); const id = binding.sessionId;
  await send(binding, 'first exact question', 1);
  h.model.probe = true; const request = await send(binding, 'second exact question', 2);
  assert.equal(h.model.calls.length, 3);
  for (const call of h.model.calls) assert.equal(modelText(call).split('CANDIDATE-BODY-UNIQUE-').length - 1, 1);
  const historicalMessages=(call:GenerateOptions)=>call.messages.filter(message=>message.source?.kind!=='system-prompt');
  const frames=h.model.calls.map(call=>{
    const frames=call.messages.filter(message=>message.source?.kind==='system-prompt');
    assert.equal(frames.length,1);assert.equal(call.messages[0],frames[0]);assert.equal(frames[0]!.role,'system');
    const text=frames[0]!.content.filter(block=>block.type==='text').map(block=>block.text).join('\n');
    const catalog=text.split('\n').filter(line=>line.startsWith('{"kind":"aegis-offered-tools.v1"'));
    assert.equal(catalog.length,1,'the current tool header cannot retain an older positive directory');
    assert.deepEqual(JSON.parse(catalog[0]!).tools,(call.tools??[]).map(tool=>tool.name).sort());
    return {message:frames[0]!,rest:text.replace(catalog[0]!,'CURRENT_EXECUTOR_TOOL_NAMES')};
  });
  assert.ok(frames.every(frame=>frame.rest===frames[0]!.rest),'only the actual current tool-name line may vary; the remaining system instructions stay identical');
  assert.deepEqual(frames[2]!.message,frames[1]!.message,'an unchanged tool set keeps the complete current system header stable');
  const first = historicalMessages(h.model.calls[0]!);
  assert.deepEqual(historicalMessages(h.model.calls[1]!).slice(0, first.length), first, 'later admission does not replace any historical message');
  const second = historicalMessages(h.model.calls[1]!);
  assert.deepEqual(historicalMessages(h.model.calls[2]!).slice(0, second.length), second, 'tool step does not toggle full/omitted runtime snapshots');
  let events = await h.events(id);
  const question = events.find(event => event.type === 'user/message' && event.data.source.kind === 'user'
    && 'rpcId' in event.data.source && event.data.source.rpcId === request);
  assert.ok(question?.type === 'user/message'); assert.deepEqual(question.data.content, [{ type: 'text', text: 'second exact question' }]);
  const receipt = capturedBrowserContext(question.data.source, snapshotContext)!;
  assert.equal(receipt.sources[0]!.text, BODY); assert.equal(receipt.sources[0]!.capturedAt, '2023-11-14T22:13:22.000Z');
  assert.deepEqual(originalBrowserSnapshot(events, question.data.id), receipt);
  const row = projectTranscript(events).rows.find(row => row.kind === 'turn' && row.turn === 2);
  assert.ok(row?.kind === 'turn'); assert.equal(row.evidence.browser?.pages?.[0]?.snippet, Array.from(BODY.trim().replace(/\s+/g, ' ')).slice(0, 240).join(''));
  assert.equal(row.evidence.browser?.pages?.[0]?.capturedAt, receipt.sources[0]!.capturedAt);
  assert.equal(events.filter(event => event.type === 'compaction/prune').length, 0, 'new projection does not run the old retroactive writer');
  const count = h.model.calls.length; await h.restart(); binding = await h.retain(id); assert.equal(h.model.calls.length, count);
  await send(binding, 'third after cold open', 3);
  assert.equal(modelText(h.model.calls.at(-1)!).split('CANDIDATE-BODY-UNIQUE-').length - 1, 1);
  events = await h.events(id); const history = browserHistory(events, h.host.sessions.get(id)!.surface.nodes.map(Number));
  assert.ok(history.excerpts.some(item => item.text === BODY && item.capturedAt === '2023-11-14T22:13:23.000Z'));
  h.unshare(); await send(binding, 'ordinary after revoke', 4);
  const after = await h.events(id), latest = after.findLast(event => event.type === 'user/message' && event.data.source.kind === 'user');
  assert.ok(latest?.type === 'user/message'); assert.equal(capturedBrowserContext(latest.data.source, snapshotContext)!.status, 'not-shared');
  assert.ok(!h.model.calls.at(-1)!.tools?.some(tool => ['browser_action', 'browser_observe', 'read_page'].includes(tool.name)));
});

test('evidence projection restores a full body when request preparation prunes its witness, without repeated appends', { timeout: 30000 }, async t => {
  let armed = false, removed = false;
  const h = await setup(t, ctx => ctx.on('agent/request', async ({ agent, turn }, next) => {
    if (armed && turn === 2 && !removed) {
      const event = agent.session.surface.nodes.map(seq => agent.session.eventAt(seq)).find(event => event
        && decodeBrowserSnapshot(event, snapshotContext)?.payload.sources.some(source => source.text === BODY));
      assert.ok(event); const snapshot = decodeBrowserSnapshot(event, snapshotContext)!;
      const { evidenceProjection: _projection, evidenceNote: _note, ...legacy } = snapshot.payload;
      const sections = snapshot.sections.map(section => section.name !== BROWSER_TURN_SECTION ? section : { ...section,
        text: JSON.stringify({ ...legacy, sources: snapshot.payload.sources.map(({ text: _text, ...source }) => ({ ...source, textOmitted: true })) }) });
      agent.session.append('compaction/prune', { shadowedRange: { start: event.seq, end: event.seq }, shadowedSeqs: [event.seq], shadowedTokenCount: 1 });
      agent.session.append('user/message', createUserMessage({ source: { kind: 'aegis-browser-context-retention', originalSeq: Number(event.seq), omitted: [] },
        content: [{ type: 'text', text: JSON.stringify({ schema: 'aegis.browser-history.v1', sections }) }] }),
      { surfaceOp: { op: 'replace', startSeq: event.seq, endSeq: event.seq }, sourceEventSeqs: [event.seq] });
      removed = true;
    }
    return next();
  }));
  const binding = await h.session(); await send(binding, 'first', 1); armed = true; h.model.probe = true;
  await send(binding, 'second', 2); assert.equal(removed, true);
  for (const call of h.model.calls.slice(1)) assert.equal(modelText(call).split('CANDIDATE-BODY-UNIQUE-').length - 1, 1);
  const events = await h.events(binding.sessionId), snapshots = events.filter(event => event.type === 'user/message'
    && (event.data.source as { kind: string }).kind === 'runtime-context' && event.seq > (events.find(event => event.type === 'turn/start' && event.data.turn === 2)!.seq));
  assert.equal(snapshots.length, 1, 'promoted full view remains fixed for the following tool step');
  assert.ok(JSON.stringify(snapshots[0]).includes(BROWSER_EVIDENCE_PROJECTION));
});

test('body references reject wrong hash, self/future references, changed document identity and human imitations', () => {
  const context = { schema: 'aegis.browser-turn-context.v1', requestId: 'request', status: 'ready',
    capabilities: { webpage: true, selection: false, screenshot: false, webSearch: false, pageActions: false },
    sources: [{ id: 'page', documentId: 'doc', title: 'Source', url: 'https://example.org/source', capturedAt: '2026-11-13T00:00:00Z', text: BODY, truncated: true }] };
  const make = (seq: number, payload: unknown): SessionEvent => {
    const sections = [{ name: BROWSER_TURN_SECTION, text: JSON.stringify(payload) }];
    return { type: 'user/message', seq, time: seq, surfaceOp: 'append', data: { id: `message-${seq}`, role: 'user',
      source: { kind: 'runtime-context', form: 'snapshot', sections }, content: [{ type: 'text', text: joinContextSections(sections) }] } } as unknown as SessionEvent;
  };
  const body = make(10, context), hash = createHash('sha256').update(BODY).digest('hex');
  const omitted = (ref: { eventSeq: number; sourceId: string; sha256: string }, documentId = 'doc') => make(20, { ...context,
    evidenceProjection: BROWSER_EVIDENCE_PROJECTION, sources: context.sources.map(({ text: _text, ...source }) => ({ ...source,
      documentId, capturedAt: '2026-11-13T00:01:00Z', textOmitted: true, bodyRef: ref })) });
  const good = omitted({ eventSeq: 10, sourceId: 'page', sha256: hash });
  const resolve = (event: SessionEvent) => resolveBrowserSnapshot(event, new Map([[10, body], [20, event]]), snapshotContext);
  assert.equal(resolve(good)!.payload.sources[0]!.text, BODY);
  assert.equal(resolve(good)!.payload.sources[0]!.capturedAt, '2026-11-13T00:01:00Z');
  for (const bad of [omitted({ eventSeq: 10, sourceId: 'page', sha256: '0'.repeat(64) }),
    omitted({ eventSeq: 20, sourceId: 'page', sha256: hash }), omitted({ eventSeq: 30, sourceId: 'page', sha256: hash }),
    omitted({ eventSeq: 10, sourceId: 'page', sha256: hash }, 'different-document')]) assert.equal(resolve(bad), undefined);
  const imitation = { ...good, data: { ...good.data, source: { kind: 'user' } } } as unknown as SessionEvent;
  assert.equal(resolve(imitation), undefined);
});

test('real DSH basic pressure summary removes the old body and the next actual request restores it, including cold continuation', { timeout: 45000 }, async t => {
  const h = await setup(t, undefined, true); let binding = await h.session(); const id = binding.sessionId;
  await send(binding, 'original', 1); await send(binding, 'repeat', 2);
  let events = await h.events(id);
  const firstBody = events.find(event => decodeBrowserSnapshot(event, snapshotContext)?.payload.sources.some(source => source.text === BODY));
  assert.ok(firstBody);
  let turn = 2, summary: SessionEvent | undefined;
  for (let attempt = 0; attempt < 4; attempt++) {
    await send(binding, `pressure-${attempt} ` + 'detail '.repeat(16000), ++turn);
    events = await h.events(id);
    summary = events.find(event => event.type === 'compaction/summary' && event.data.shadowedSeqs.includes(firstBody.seq));
    if (summary) break;
  }
  assert.ok(summary?.type === 'compaction/summary', 'must actually run basic summary and shadow the original literal body');
  assert.ok(h.model.calls.some(call => call.purpose === 'compaction'));
  const main = h.model.calls.filter(call => call.purpose !== 'compaction');
  assert.ok(modelText(main.at(-1)!).includes(BODY), 'this is actual admitted model content, not source metadata');
  assert.ok(!h.host.sessions.get(id)!.surface.nodes.includes(firstBody.seq));
  const newBody = events.findLast(event => Number(event.seq) > Number(summary!.seq)
    && decodeBrowserSnapshot(event, snapshotContext)?.payload.sources.some(source => source.text === BODY));
  assert.ok(newBody, 'refresh must append literal text again after compaction');
  await h.restart(); binding = await h.retain(id); await send(binding, 'after summary cold reopen', ++turn);
  assert.ok(modelText(h.model.calls.at(-1)!).includes(BODY));
  const after = await h.events(id), history = browserHistory(after, h.host.sessions.get(id)!.surface.nodes.map(Number));
  assert.ok(history.excerpts.some(item => item.text === BODY));
});

test('cold legacy v1 duplicates stay verbatim; the new producer adds no third literal copy and does not run legacy migration', { timeout: 30000 }, async t => {
  const h = await setup(t); let binding = await h.session(); const id = binding.sessionId;
  await send(binding, 'first', 1);
  const session = h.host.sessions.get(id)!;
  const original = session.surface.nodes.map(seq => session.eventAt(seq)).find(event => event
    && decodeBrowserSnapshot(event, snapshotContext)?.payload.sources.some(source => source.text === BODY))!;
  const decoded = decodeBrowserSnapshot(original, snapshotContext)!;
  const { evidenceProjection: _projection, evidenceNote: _note, ...legacy } = decoded.payload;
  const sections = decoded.sections.map(section => section.name === BROWSER_TURN_SECTION ? { ...section, text: JSON.stringify(legacy) } : section);
  const resolved = await h.host.sessionController.resolveAgent(id); assert.ok('agent' in resolved);
  let legacySeq = -1;
  await resolved.agent.runMaintenance(async () => {
    // Deliberately persist an old producer-shaped duplicate. This is a legacy
    // compatibility fixture, not a claim to have restored a user's old Profile.
    const message = createUserMessage({ source: { kind: 'runtime-context', form: 'snapshot', sections } as unknown as UserMessage['source'],
      content: [{ type: 'text', text: joinContextSections(sections) }] });
    legacySeq = Number(session.append('user/message', message, { surfaceOp: 'append' }).seq);
  });
  await h.restart(); binding = await h.retain(id); await send(binding, 'after old snapshot cold open', 2);
  assert.equal(modelText(h.model.calls.at(-1)!).split('CANDIDATE-BODY-UNIQUE-').length - 1, 2);
  const events = await h.events(id);
  assert.ok(h.host.sessions.get(id)!.surface.nodes.map(Number).includes(legacySeq));
  assert.deepEqual(decodeBrowserSnapshot(events.find(event => Number(event.seq) === legacySeq)!, snapshotContext)?.payload, legacy);
  assert.equal(events.filter(event => event.type === 'compaction/prune').length, 0);
});

test('changed bodies are not duplicates; edit and regeneration retain the original full capture rather than the omitted model view', { timeout: 35000 }, async t => {
  const h = await setup(t); const binding = await h.session(), id = binding.sessionId;
  await send(binding, 'first', 1); await send(binding, 'second', 2);
  let events = await h.events(id), original = events.filter(event => event.type === 'user/message' && event.data.source.kind === 'user').at(-1)!;
  assert.ok(original.type === 'user/message'); const receipt = capturedBrowserContext(original.data.source, snapshotContext)!;
  const fork = await editQuestion(h.host, id, { actionId: 'candidate-edit', messageId: original.data.id, text: 'edited second' }, AbortSignal.timeout(10000));
  const child = await h.retain(fork); await waitFor(child.eventSource, state => state.entries.some(({ event }) => event.type === 'turn/end'));
  const childModel = h.model.calls.at(-1)!; assert.ok(modelText(childModel).includes(BODY));
  assert.ok(modelText(childModel).includes(receipt.sources[0]!.capturedAt));
  const end = events.findLast(event => event.type === 'turn/end')!;
  assert.ok(end.type === 'turn/end');
  const regen = await executeRegeneration(h.host, id, { actionId: 'candidate-regen', endedTurn: 2, endSeq: Number(end.seq) }, AbortSignal.timeout(10000));
  assert.equal(regen.kind, 'success'); await waitFor(binding.eventSource, state => state.entries.some(({ event }) => event.type === 'turn/end' && event.data.turn === 3));
  assert.ok(modelText(h.model.calls.at(-1)!).includes(BODY)); assert.ok(modelText(h.model.calls.at(-1)!).includes(receipt.sources[0]!.capturedAt));
  h.setDocument('different-live-document'); await send(binding, 'same text in a different document', 4);
  const newDocument = h.model.calls.at(-1)!.messages.flatMap(message => message.content).filter(block => block.type === 'text')
    .map(block => block.text).find(text => text.includes(BROWSER_EVIDENCE_PROJECTION) && text.includes('different-live-document'));
  assert.ok(newDocument?.includes(BODY), 'same text does not hide a new document identity');
  h.setText(BODY + ' CHANGED-LAST-CHAR'); await send(binding, 'changed source', 5);
  const last = h.model.calls.at(-1)!; assert.ok(modelText(last).includes('CHANGED-LAST-CHAR'));
  events = await h.events(id); assert.ok(events.some(event => event.type === 'user/message'
    && capturedBrowserContext(event.data.source, snapshotContext)?.sources[0]?.text.endsWith('CHANGED-LAST-CHAR')));
});


test('revocation before cold restore preserves historical evidence without reading a same-URL replacement until explicitly reshared', {timeout:35000}, async t=>{
  const h=await setup(t,undefined,true);let binding=await h.session();const id=binding.sessionId;
  await send(binding,'保留已经取得的来源资料',1);
  const original=(await h.events(id)).find(e=>e.type==='user/message'&&e.data.source.kind==='user');
  assert.ok(original?.type==='user/message');
  const old=capturedBrowserContext(original.data.source,snapshotContext)!;
  assert.equal(old.sources[0]?.documentId,'doc');assert.equal(old.sources[0]?.text,BODY);
  h.unshare();h.setDocument('replacement-same-url');h.setText('UNAUTHORIZED-REPLACEMENT-841');
  const count=h.model.calls.length;await h.restart();binding=await h.retain(id);
  assert.equal(h.model.calls.length,count,'cold restore cannot invoke a model or read a page by itself');
  h.model.probe=true;await send(binding,'只查已保存的历史来源，不重新授权网页',2);
  const calls=h.model.calls.slice(count),events=await h.events(id);
  const current=events.findLast(e=>e.type==='user/message'&&e.data.source.kind==='user');assert.ok(current?.type==='user/message');
  const now=capturedBrowserContext(current.data.source,snapshotContext)!;
  assert.equal(now.status,'not-shared');assert.deepEqual(now.sources,[]);
  for(const call of calls){
    assert.doesNotMatch(modelText(call),/UNAUTHORIZED-REPLACEMENT-841/);
    assert.ok(!call.tools?.some(tool=>['read_page','browser_observe','browser_action'].includes(tool.name)),'history is not a fresh read or operation grant');
  }
  const history=browserHistory(events,h.host.sessions.get(id)!.surface.nodes.map(Number));
  assert.ok(history.excerpts.some(item=>item.text===BODY),'revocation does not erase previously acquired evidence');
  const listed=events.findLast(e=>e.type==='tool/result');assert.ok(listed?.type==='tool/result');assert.equal(listed.data.message.isError,false,JSON.stringify(listed.data));
  h.share();await send(binding,'现在明确重新共享后读取当前文档',3);
  const latest=(await h.events(id)).findLast(e=>e.type==='user/message'&&e.data.source.kind==='user');assert.ok(latest?.type==='user/message');
  const fresh=capturedBrowserContext(latest.data.source,snapshotContext)!;
  assert.equal(fresh.status,'ready');assert.equal(fresh.sources[0]?.documentId,'replacement-same-url');
  assert.equal(fresh.sources[0]?.text,'UNAUTHORIZED-REPLACEMENT-841');
  assert.equal(fresh.sources[0]?.url,old.sources[0]?.url,'same URL does not equate old and replacement document authority');
});
