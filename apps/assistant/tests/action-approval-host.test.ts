import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { ToolCallId, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm';
import type { SessionId } from '@deepseek-ai/dsh-session/types';
import { startAssistantHost } from '../src/host/host.ts';
import { createAssistantHttpBridge } from '../src/server/transport.ts';
import { createAssistantHttpTransport } from '../src/client/http-transport.ts';
import { createNativeFixture } from './support/native.ts';
import { createTestClient, waitForActionApproval } from './support/client.ts';
import { FixtureModel, publishedClientModules, waitFor } from './support/runtime.ts';

class OperatingModel extends FixtureModel {
  nextAction = false;
  nextOrdinaryTool = false;
  ordinaryGate?: Promise<void>;
  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.calls.push(options);
    if (this.nextOrdinaryTool) {
      this.nextOrdinaryTool = false; await this.ordinaryGate;
      assert.ok(options.tools?.some(tool => tool.name === 'read_page'));
      yield { type: 'block-start', index: 0, blockType: 'tool-call' };
      yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: ToolCallId(`ordinary-${this.calls.length}`), name: 'read_page', arguments: JSON.stringify({ source_id: 'A', ref: { documentId: 'document-A', contentVersion: 'a'.repeat(64), offset: 0 } }) } };
      yield { type: 'finish', reason: { kind: 'tool-calls' } }; return;
    }
    if (this.nextAction) {
      this.nextAction = false; assert.ok(options.tools?.some(t => t.name === 'browser_observe'));
      yield { type: 'block-start', index: 0, blockType: 'tool-call' };
      yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: ToolCallId(`observe-${this.calls.length}`), name: 'browser_observe', arguments: '{"source_id":"A"}' } };
      yield { type: 'finish', reason: { kind: 'tool-calls' } }; return;
    }
    yield { type: 'block-start', index: 0, blockType: 'text' };
    yield { type: 'block-end', index: 0, block: { type: 'text', text: '42' } };
    yield { type: 'finish', reason: { kind: 'stop' } };
  }
}

test('real Host/HTTP/DSH approval commits before Native grant, never grants from another view, then resumes natural chat', { timeout: 35_000 }, async t => {
  const base = fileURLToPath(new URL('../.artifacts/consent-host-tests/', import.meta.url)); await mkdir(base, { recursive: true });
  const root = await mkdtemp(join(base, 'profile-')), model = new OperatingModel();
  let auditAtGrant = false, getEvents = (): readonly { type: string; data: any }[] => [];
  const native = createNativeFixture({ pageReply: () => ({ text: '42', page: { contentVersion: 'a'.repeat(64), totalBytes: 2, scanTruncated: false, offset: 0, endOffset: 2,
    nextOffset: null, text: '42', matchCount: 0, matches: [], sections: [], nextSectionIndex: null, status: 'complete' } }), onPermission(payload) { if (payload.operation === 'grant') {
    const decision = getEvents().findLast(event => event.type === 'approval/decided'), asked = getEvents().findLast(event => event.type === 'approval/asked');
    auditAtGrant = decision?.data.id === asked?.data.id && decision?.data.outcome === 'allowed-once'; assert.equal(auditAtGrant, true);
  } }, actionReply: (method, p) => method === 'context/action-begin' ? { accepted: true } : method === 'context/action-end' ? { inputStopped: true }
    : { sourceId: 'A', documentId: p.document.documentId, url: p.document.url, status: 'observed', ref: '12345678-1234-1234-1234-123456789abc', nodes: [], truncated: false, inputStopped: true, view: { active: true, rootScroller: null } } });
  native.addTab({ tabId: 'A', text: 'shared long context '.repeat(1000) });
  let failDecision = false;
  const host = await startAssistantHost({ dataRoot: root, browserContext: native.browser, model: { provider: 'fixture-only', model: 'fixture' }, skills: false,
    prepare(ctx) {
      ctx.inject(['llm'], child => { child.llm.registerAdapter(['fixture-only'], model); });
      ctx.on('agent/created', ({ agent }) => {
        const session = agent.session as unknown as { append(...args: unknown[]): unknown }, append = session.append;
        session.append = function(...args) { if (args[0] === 'approval/decided' && failDecision) throw new Error('controlled audit commit failure'); return Reflect.apply(append, this, args); };
        return undefined;
      });
    } });
  native.browser.configureSessions({ createSession: async () => (await host.sessionController.create({})).sessionId, verifySession: async () => {} });
  const surface = await native.open(), bridge = createAssistantHttpBridge(host, { browser: native.browser });
  const createHttp = () => createAssistantHttpTransport({ token: surface.token, baseURL: 'http://127.0.0.1', fetch: async (input, init) => bridge.handle(new Request(input, init), surface.id) });
  const http = await createHttp(), other = await createHttp(), state = await http.browserState() as { sessionId: string; selectionKey: string };
  await other.browserState();
  const client = await createTestClient(http.transport, publishedClientModules()); await waitFor(client.connection.generation, v => v !== undefined);
  let reference: ReturnType<typeof client.sessions.retain> | undefined;
  t.after(async () => { reference?.release(); await client.dispose(); await http.dispose(); await other.dispose(); await bridge.dispose(); await host.fiber.dispose(); await native.close(); await rm(root, { recursive: true, force: true }); });
  await client.sessions.refresh();
  reference = client.sessions.retain(state.sessionId as SessionId, { source: 'assistantView' }); const binding = await reference.ready;
  getEvents = () => binding.eventSource.getSnapshot().entries.map(row => row.event);
  const actualEvents = () => host.agents.get(state.sessionId as SessionId)!.session.snapshotEvents();
  // Native instrumentation reads committed Host events, independent of client delivery lag.
  getEvents = actualEvents;
  const send = async (text: string, action: boolean) => {
    model.nextAction = action; const submission = binding.session.beginSubmission({ mode: 'queue', text, attachments: [] });
    http.rememberSubmissionSelection(submission.requestId, state.selectionKey);
    const result = await binding.session.prompt([{ type: 'text', text }], 'queue', undefined, submission.requestId); assert.equal(result.ok, true);
  };
  const ended = async (turn: number) => { await waitFor(binding.eventSource, () => getEvents().some(e => e.type === 'turn/end' && e.data.turn === turn)); await waitFor(binding.session, s => !s.running); };
  const signal = AbortSignal.timeout(25_000);
  const watch = waitForActionApproval(http, 0, signal); await send('帮我查看这个表单的真实控件', true);
  const question = await watch; assert.ok(question, JSON.stringify({ events: getEvents().filter(e => ['approval/asked', 'approval/decided', 'tool/result', 'turn/end'].includes(e.type)), native: native.requests.filter(p => p.method.startsWith('context/action')) })); assert.equal(getEvents().filter(e => e.type === 'approval/asked').length, 1);
  assert.equal(question.opensTaskTabs, true);
  assert.equal(native.requests.filter(p => ['context/action-begin', 'context/action'].includes(p.method)).length, 0);
  await assert.rejects(other.answerActionApproval(question, 'allowed-once', 'session'));
  await delay(10_050); assert.equal(binding.session.getSnapshot().running, true, 'waiting for a human must not occupy the Native 10s RPC deadline');
  assert.equal(native.requests.filter(p => p.method === 'context/action-permission' && p.payload.operation === 'grant').length, 0);
  await http.answerActionApproval(question, 'allowed-once', 'session'); await ended(1); assert.equal(auditAtGrant, true);
  const grantCount = () => native.requests.filter(p => p.method === 'context/action-permission' && p.payload.operation === 'grant').length;
  await send('再看一下当前控件', true); await ended(2); assert.equal(grantCount(), 1);
  assert.equal(getEvents().filter(e => e.type === 'approval/asked').length, 1, 'no redundant confirmation in the same conversation');
  const before = native.requests.filter(p => p.method.startsWith('context/action')).length;
  await send('共享着长网页但只算6乘7', false); await ended(3);
  assert.equal(native.requests.filter(p => p.method.startsWith('context/action')).length, before);
  await http.actionPermission(state.sessionId, 'revoke');
  // Deliberately fail the official durable decision commit. The UI answer alone
  // must never authorize Native, even when the turn later reports a tool error.
  failDecision = true;
  const nextWatch = waitForActionApproval(http, 2, signal); await send('重新查看控件', true);
  const nextQuestion = await nextWatch; assert.ok(nextQuestion);
  await http.answerActionApproval(nextQuestion, 'allowed-once', 'session'); await ended(4);
  assert.equal(grantCount(), 1); assert.equal(getEvents().filter(e => e.type === 'tool/result' && e.data.turn === 4 && e.data.message.isError).length, 1);
  failDecision = false;
  await send('现在普通聊天即可', false); await ended(5);
  const taskWatch = waitForActionApproval(http, 4, signal); await send('这次任务查看表单', true);
  const taskQuestion = await taskWatch; assert.ok(taskQuestion);
  await http.answerActionApproval(taskQuestion, 'allowed-once', 'task'); await ended(6);
  assert.equal(grantCount(), 2); assert.deepEqual(await http.actionPermission(state.sessionId, 'state'), { allowed: false, revision: 4, scope: 'none' });
  const freshWatch = waitForActionApproval(http, 6, signal); await send('新任务再次查看表单', true);
  const freshQuestion = await freshWatch; assert.ok(freshQuestion); assert.notEqual(freshQuestion.requestId, taskQuestion.requestId);
  await assert.rejects(other.endActionRequest(taskQuestion.sessionId, taskQuestion.requestId));
  await http.endActionRequest(taskQuestion.sessionId, taskQuestion.requestId);
  assert.equal(binding.session.getSnapshot().running, true, 'an old request end cannot stop the new request in the same SID');
  await http.answerActionApproval(freshQuestion, 'allowed-once', 'task'); await ended(7); assert.equal(grantCount(), 3);
  const afterTasks = native.requests.filter(p => p.method.startsWith('context/action')).length;
  await send('任务权限已结束，普通聊天继续', false); await ended(8);
  assert.equal(native.requests.filter(p => p.method.startsWith('context/action')).length, afterTasks);
  const gate = Promise.withResolvers<void>(); model.ordinaryGate = gate.promise; model.nextOrdinaryTool = true;
  const modelCalls = model.calls.length; await send('补读共享网页，再回答这道普通问题', false);
  while (model.calls.length === modelCalls) await delay(5);
  await http.actionPermission(state.sessionId, 'revoke'); gate.resolve(); await ended(9);
  assert.equal(getEvents().findLast(event => event.type === 'turn/end')?.data.reason.kind, 'completed', 'revoking CU must not abort an ordinary multi-step tool task');
  assert.equal(model.calls.length, modelCalls + 2);
  const ordinaryResult = getEvents().find(event => event.type === 'tool/result' && event.data.turn === 9);
  assert.equal(ordinaryResult?.data.message.isError, false, JSON.stringify(ordinaryResult?.data.message));
});


test('pending CU approval survives a changed global model default without switching its route or granting early', { timeout: 30000 }, async t => {
  const base = fileURLToPath(new URL('../.artifacts/consent-model-sequences/', import.meta.url)); await mkdir(base, { recursive: true });
  const root = await mkdtemp(join(base, 'profile-')), model = new OperatingModel();
  model.listModels = async provider => ['fixture', 'alternate'].map(id => ({ provider, id, name: id }));
  let actions = 0;
  const native = createNativeFixture({ actionReply: (method, p) => {
    if (method === 'context/action-begin') return { accepted: true };
    if (method === 'context/action-end') return { inputStopped: true };
    actions++;
    return { sourceId: 'A', documentId: p.document.documentId, url: p.document.url, status: 'observed', ref: '12345678-1234-1234-1234-123456789abc', nodes: [], truncated: false, inputStopped: true, view: { active: true, rootScroller: null } };
  } });
  native.addTab({ tabId: 'A', text: 'CU APPROVAL SOURCE' });
  const host = await startAssistantHost({ dataRoot: root, browserContext: native.browser, model: { provider: 'fixture-only', model: 'fixture' }, skills: false, contextualTitles: false,
    prepare(ctx) { ctx.inject(['llm'], child => { child.llm.registerAdapter(['fixture-only'], model); }); } });
  native.browser.configureSessions({ createSession: async () => (await host.sessionController.create({})).sessionId, verifySession: async () => {} });
  const surface = await native.open(), bridge = createAssistantHttpBridge(host, { browser: native.browser });
  const http = await createAssistantHttpTransport({ token: surface.token, baseURL: 'http://127.0.0.1', fetch: async (input, init) => bridge.handle(new Request(input, init), surface.id) });
  const state = await http.browserState() as { sessionId: string; selectionKey: string }, client = await createTestClient(http.transport, publishedClientModules());
  await waitFor(client.connection.generation, v => v !== undefined);
  await client.sessions.refresh(); const retained = client.sessions.retain(state.sessionId as SessionId, { source: 'assistantView' }), binding = await retained.ready;
  let second: typeof retained | undefined;
  t.after(async () => { second?.release(); retained.release(); await client.dispose(); await http.dispose(); await bridge.dispose(); await host.fiber.dispose(); await native.close(); await rm(root, { recursive: true, force: true }); });
  const events = () => host.agents.get(state.sessionId as SessionId)!.session.snapshotEvents();
  const original = host.agents.get(state.sessionId as SessionId)!.model.current();
  const watch = waitForActionApproval(http, 0, t.signal);
  model.nextAction = true; const first = binding.session.beginSubmission({ mode: 'queue', text: '只观察网页控件', attachments: [] });
  http.rememberSubmissionSelection(first.requestId, state.selectionKey);
  assert.equal((await binding.session.prompt([{ type: 'text', text: '只观察网页控件' }], 'queue', undefined, first.requestId)).ok, true);
  const pending = await watch; assert.ok(pending);
  assert.equal(actions, 0); assert.equal(native.requests.filter(p => p.method === 'context/action-begin').length, 0);
  await host.agentDefaultModel.saveSelection({ provider: 'fixture-only', model: 'alternate' });
  const refused = await client.context.remote.session.selectModel({ sessionId: state.sessionId as SessionId, provider: 'fixture-only', model: 'alternate' });
  assert.equal(refused.ok, false); if (!refused.ok) assert.equal(refused.error.code, 'session/agent-busy');
  assert.deepEqual(host.agents.get(state.sessionId as SessionId)!.model.current(), original);
  assert.equal(actions, 0); assert.equal(binding.session.getSnapshot().running, true);
  await http.answerActionApproval(pending, 'allowed-once', 'task');
  await waitFor(binding.eventSource, () => events().some(e => e.type === 'turn/end')); await waitFor(binding.session, value => !value.running);
  assert.equal(actions, 1); assert.equal(model.calls.length, 2); assert.ok(model.calls.every(call => call.model === 'fixture'));
  assert.equal(events().filter(e => e.type === 'approval/decided').length, 1);
  assert.equal(events().findLast(e => e.type === 'turn/end')?.data.reason.kind, 'completed');
  await http.newBrowserConversation(state.sessionId, state.selectionKey);
  const browserB = await http.browserState() as { sessionId: string; selectionKey: string };
  const sidB = browserB.sessionId as SessionId; assert.notEqual(sidB, state.sessionId); await client.sessions.refresh();
  second = client.sessions.retain(sidB, { source: 'assistantView' }); const b = await second.ready;
  const next = b.session.beginSubmission({ mode: 'queue', text: 'B普通聊天', attachments: [] });
  http.rememberSubmissionSelection(next.requestId, browserB.selectionKey);
  assert.equal((await b.session.prompt([{ type: 'text', text: 'B普通聊天' }], 'queue', undefined, next.requestId)).ok, true);
  await waitFor(b.eventSource, snapshot => snapshot.entries.some(row => row.event.type === 'turn/end')); await waitFor(b.session, value => !value.running);
  const callsB = model.calls.filter(call => call.sessionId === sidB); assert.equal(callsB.length, 1); assert.equal(callsB[0]!.model, 'alternate'); assert.equal(actions, 1);
});
