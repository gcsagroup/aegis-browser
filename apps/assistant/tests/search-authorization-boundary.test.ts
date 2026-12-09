import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ToolCallId, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm';
import type { SessionId } from '@deepseek-ai/dsh-session/types';
import { startAssistantHost } from '../src/host/host.ts';
import { NATIVE_CREATED_TAB_READY_READ_VERSION } from '../src/browser/actions.ts';
import type { ActionApprovalDecision } from '../src/browser/action-permission.ts';
import { createNativeFixture } from './support/native.ts';
import { createTestClient } from './support/client.ts';
import { FixtureModel, inProcessCarrier, publishedClientModules, waitFor } from './support/runtime.ts';

const sourceId = 'example-home';
const startUrl = 'https://example.test/';
const guideUrl = `${startUrl}guide`;
const observedRef = '12345678-1234-1234-1234-123456789abc';

/** Controlled model proposals only; not a real LLM or real browser acceptance. */
class BoundaryModel extends FixtureModel {
  proposal?: { name: 'web_search' | 'browser_observe'; args: object };
  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.calls.push(options);
    const proposal = this.proposal;
    this.proposal = undefined;
    if (proposal) {
      assert.ok(options.tools?.some(tool => tool.name === proposal.name), 'proposal must use an actually offered tool');
      yield { type: 'block-start', index: 0, blockType: 'tool-call' };
      yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: ToolCallId('boundary-proposal'),
        name: proposal.name, arguments: JSON.stringify(proposal.args) } };
      yield { type: 'finish', reason: { kind: 'tool-calls' } }; return;
    }
    yield { type: 'block-start', index: 0, blockType: 'text' };
    yield { type: 'block-end', index: 0, block: { type: 'text', text: 'CONTROLLED BOUNDARY COMPLETE' } };
    yield { type: 'finish', reason: { kind: 'stop' } };
  }
}

/** Official Host/Client and real framed bytes; all Native facts are test fixtures. */
async function setup(t: TestContext) {
  const base = fileURLToPath(new URL('../.artifacts/search-authorization-boundary-tests/', import.meta.url));
  await mkdir(base, { recursive: true });
  const root = await mkdtemp(join(base, 'profile-')), model = new BoundaryModel();
  const searches: string[] = [];
  const native = createNativeFixture({ actionsVersion: NATIVE_CREATED_TAB_READY_READ_VERSION,
    preauthorizedActions: false, actionReply(method, request) {
      if (method === 'context/action-begin') return { accepted: true };
      if (method === 'context/action-end') return { inputStopped: true };
      assert.equal(method, 'context/action');
      assert.equal(request.query.operation, 'observe');
      assert.equal(request.document.tabId, sourceId);
      return { sourceId, documentId: request.document.documentId, url: request.document.url,
        status: 'observed', ref: observedRef, nodes: [], truncated: false, inputStopped: true,
        view: { active: true, rootScroller: null } };
    }, pageReply() { throw new Error('Search/observe boundary must not read a created page'); } });
  native.addTab({ tabId: sourceId, url: startUrl, title: 'Example 官网', text: 'Example official homepage.' });
  const host = await startAssistantHost({ dataRoot: root, skills: false, contextualTitles: false,
    model: { provider: 'fixture-only', model: 'fixture' }, browserContext: native.browser,
    search: { id: 'exa-mcp', async search(request) {
      searches.push(request.query);
      return { provider: 'exa-mcp', query: request.query, retrievedAt: new Date().toISOString(), truncated: false,
        sources: [{ url: guideUrl, title: 'Official installation guide', snippet: 'Index-only installation excerpt.' }] };
    } },
    prepare(ctx) { ctx.inject(['llm'], child => { child.llm.registerAdapter(['fixture-only'], model); }); },
  });
  const carrier = inProcessCarrier(host), client = await createTestClient(carrier.transport, publishedClientModules());
  await waitFor(client.connection.generation, value => value !== undefined);
  native.browser.configureSessions({ createSession: () => client.sessions.create(), verifySession: async () => {} });
  const surface = await native.open(), state = await native.browser.state(surface.id), sid = state.sessionId;
  assert.ok(sid && state.selectionKey, 'fresh visible surface has an actual session and source selection');
  const selectionKey = state.selectionKey;
  assert.equal(state.status, 'readable');
  assert.deepEqual(state.sharedTabs.map(tab => ({ id: tab.tabId, url: tab.url })), [{ id: sourceId, url: startUrl }]);
  const reference = client.sessions.retain(sid as SessionId, { source: 'assistantView' });
  const binding = await reference.ready;
  let releaseApproval = () => {};
  t.after(async () => {
    releaseApproval(); reference.release(); await client.dispose(); await carrier.dispose();
    await host.fiber.dispose(); await native.close(); await rm(root, { recursive: true, force: true });
  });
  const events = () => Array.from(binding.eventSource.getSnapshot().entries, row => row.event);
  const inputs = () => native.requests.filter(row => row.method === 'context/action' || row.method === 'context/action-begin');
  const grants = () => native.requests.filter(row => row.method === 'context/action-permission' && row.payload.operation === 'grant');
  return { native, model, sid, surface, searches, events, eventSource: binding.eventSource, inputs, grants,
    onCleanup(callback: () => void) { releaseApproval = callback; },
    async send(text: string) {
      const submission = binding.session.beginSubmission({ mode: 'queue', text, attachments: [] });
      await native.browser.bindPrompt(surface.id, sid, submission.requestId, selectionKey, false,
        { id: 'search-boundary-origin', signal: new AbortController().signal });
      assert.equal((await binding.session.prompt([{ type: 'text', text }], 'queue', undefined, submission.requestId)).ok, true);
      return submission.requestId;
    },
    async completed() {
      await waitFor(binding.eventSource, () => events().some(event => event.type === 'turn/end' && event.data.turn === 1));
      await waitFor(binding.session, value => !value.running);
      const terminal = events().find(event => event.type === 'turn/end' && event.data.turn === 1);
      assert.ok(terminal?.type === 'turn/end');
      assert.equal(terminal.data.reason.kind, 'completed', 'the actual official turn must settle normally');
    },
  };
}

test('public search does not implicitly request CU approval or dispatch browser actions', { timeout: 30_000 }, async t => {
  const s = await setup(t), approvals: { sessionId: string; requestId: string }[] = [];
  s.native.browser.setActionApprovalResponder(async (_origin, _surface, question) => {
    approvals.push({ sessionId: question.sessionId, requestId: question.requestId });
    // Preserve the forbidden proposal and allow the old implementation to end,
    // rather than hanging the test or granting an implicit browser operation.
    return { outcome: 'rejected' };
  });
  s.model.proposal = { name: 'web_search', args: { query: 'Example official installation guide' } };
  await s.send('从 Example 官网查找官方使用指南，核对安装步骤。');
  await s.completed();
  assert.deepEqual(s.searches, ['Example official installation guide']);
  const calls = s.events().filter(event => event.type === 'tool/call');
  assert.deepEqual(calls.map(event => event.data.name), ['web_search'], 'the model never proposed any CU tool');
  const result = s.events().find(event => event.type === 'tool/result' && event.data.message.toolCallId === calls[0]!.data.callId);
  assert.ok(result?.type === 'tool/result');
  assert.notEqual(result.data.message.isError, true);
  const meta = result.data.meta;
  assert.ok(meta && typeof meta === 'object' && 'sources' in meta && Array.isArray(meta.sources));
  const urls = Array.from(meta.sources, source => {
    assert.ok(source && typeof source === 'object' && !Array.isArray(source) && 'url' in source);
    assert.equal(typeof source.url, 'string');
    return source.url;
  });
  assert.deepEqual(urls, [guideUrl], 'the real search result includes the distinct same-origin candidate');
  assert.deepEqual(s.inputs(), [], 'search alone cannot observe/open/act in Native');
  assert.deepEqual(s.grants(), [], 'search alone cannot grant CU permission');
  assert.equal(s.native.requests.filter(row => row.method === 'context/read-created').length, 0);
  assert.equal(s.events().filter(event => event.type === 'approval/asked').length, 0,
    'a successful public search must not create an implicit browser approval');
  assert.equal(approvals.length, 0);
});

test('an explicit observe proposal still waits for real CU approval before one Native observation', { timeout: 30_000 }, async t => {
  const s = await setup(t), approvals: { sessionId: string; requestId: string }[] = [];
  const asked = Promise.withResolvers<void>(), decision = Promise.withResolvers<ActionApprovalDecision>();
  s.onCleanup(() => { decision.resolve({ outcome: 'cancelled' }); });
  s.native.browser.setActionApprovalResponder(async (_origin, _surface, question) => {
    approvals.push({ sessionId: question.sessionId, requestId: question.requestId }); asked.resolve(); return decision.promise;
  });
  s.model.proposal = { name: 'browser_observe', args: { source_id: sourceId } };
  const requestId = await s.send('看一下当前网页的控件。');
  await asked.promise;
  await waitFor(s.eventSource, () => s.events().some(event => event.type === 'approval/asked'), 'formal approval publication');
  assert.equal(approvals.length, 1);
  assert.equal(approvals[0]!.sessionId, s.sid);
  assert.equal(approvals[0]!.requestId, requestId);
  assert.deepEqual(s.inputs(), [], 'unapproved observe must not reach Native begin/action');
  assert.deepEqual(s.grants(), [], 'no permission is fabricated before the user decision');
  const approval = s.events().find(event => event.type === 'approval/asked');
  assert.ok(approval?.type === 'approval/asked');
  assert.equal(approval.data.toolName, 'aegis.browser-control');
  const call = s.events().find(event => event.type === 'tool/call' && event.data.callId === approval.data.callId);
  assert.ok(call?.type === 'tool/call');
  assert.equal(call.data.name, 'browser_observe');
  decision.resolve({ outcome: 'allowed-once', grantScope: 'task' });
  await s.completed();
  assert.equal(s.events().filter(event => event.type === 'approval/asked').length, 1);
  const granted = s.grants();
  assert.equal(granted.length, 1);
  assert.equal(granted[0]!.payload.sessionId, s.sid);
  assert.equal(granted[0]!.payload.requestId, requestId);
  assert.equal(granted[0]!.payload.scope, 'task');
  const observations = s.native.requests.filter(row => row.method === 'context/action');
  assert.equal(observations.length, 1);
  assert.equal(observations[0]!.payload.query.operation, 'observe');
  assert.equal(observations[0]!.payload.sessionId, s.sid);
  assert.equal(observations[0]!.payload.requestId, requestId);
  assert.equal(observations[0]!.payload.document.tabId, sourceId);
  assert.equal(observations[0]!.payload.document.documentId, `document-${sourceId}`);
  assert.equal(observations[0]!.payload.document.url, startUrl);
  assert.ok(s.events().some(event => event.type === 'approval/decided' && event.data.id === approval.data.id
    && event.data.outcome === 'allowed-once'));
  const result = s.events().find(event => event.type === 'tool/result' && event.data.message.toolCallId === call.data.callId);
  assert.ok(result?.type === 'tool/result');
  assert.notEqual(result.data.message.isError, true);
  const receipt = JSON.parse(result.data.message.content.filter(block => block.type === 'text').map(block => block.text).join(''));
  assert.equal(receipt.status, 'observed');
  assert.equal(receipt.sourceId, sourceId);
  assert.equal(receipt.documentId, `document-${sourceId}`);
  assert.equal(receipt.ref, observedRef);
  assert.equal(receipt.inputStopped, true);
  assert.equal(s.searches.length, 0);
});
