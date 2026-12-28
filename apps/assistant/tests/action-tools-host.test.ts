import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { createUserMessage, ToolCallId, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm';
import { deriveEventMessage, isAppendSurfaceEvent } from '@deepseek-ai/dsh-session';
import { foldSurface } from '@deepseek-ai/dsh-session-store';
import { startAssistantHost } from '../src/host/host.ts';
import { NATIVE_CREATED_TAB_READY_READ_VERSION } from '../src/browser/actions.ts';
import type { ActionApprovalDecision } from '../src/browser/action-permission.ts';
import { createNativeFixture } from './support/native.ts';
import { createTestClient } from './support/client.ts';
import { FixtureModel, inProcessCarrier, publishedClientModules, waitFor } from './support/runtime.ts';

class ActionsModel extends FixtureModel {
  queue: { name: string; args: object }[] = [];
  nextBatchSize = 1;
  pauseAnswer?: Promise<void>;
  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.calls.push(options); const actions = this.queue.splice(0, this.nextBatchSize); this.nextBatchSize = 1;
    if (actions.length) {
      for (const [index, action] of actions.entries()) {
        assert.ok(options.tools?.some(tool => tool.name === action.name), 'the official resolved tool set must include the actual action');
        yield { type: 'block-start', index, blockType: 'tool-call' };
        yield { type: 'block-end', index, block: { type: 'tool-call', id: ToolCallId(`action-${this.calls.length}-${index}`),
          name: action.name, arguments: JSON.stringify(action.args) } };
      }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }; return;
    }
    await this.pauseAnswer;
    yield { type: 'block-start', index: 0, blockType: 'text' };
    yield { type: 'block-end', index: 0, block: { type: 'text', text: 'CONTROLLED COMPLETE' } };
    yield { type: 'finish', reason: { kind: 'stop' } };
  }
}

test('official search stays read-only while explicit approved tools read only their exact created page', { timeout: 30_000 }, async t => {
  const base = fileURLToPath(new URL('../.artifacts/action-host-tests/', import.meta.url)); await mkdir(base, { recursive: true });
  const root = await mkdtemp(join(base, 'search-readback-'));
  type Command = {name: string; args: object};
  class ExplicitModel extends FixtureModel {
    plan: ((options: GenerateOptions) => Promise<Command[]>)[] = [];
    override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
      this.calls.push(options); const actions = await this.plan.shift()?.(options) ?? [];
      if (actions.length) {
        for (const [index, action] of actions.entries()) {
          assert.ok(options.tools?.some(tool => tool.name === action.name), 'the actual resolved tool set must advertise the explicit action');
          yield {type: 'block-start', index, blockType: 'tool-call'};
          yield {type: 'block-end', index, block: {type: 'tool-call', id: ToolCallId(`explicit-${this.calls.length}-${index}`), name: action.name, arguments: JSON.stringify(action.args)}};
        }
        yield {type: 'finish', reason: {kind: 'tool-calls'}}; return;
      }
      yield {type: 'block-start', index: 0, blockType: 'text'};
      yield {type: 'block-end', index: 0, block: {type: 'text', text: 'CONTROLLED COMPLETE'}};
      yield {type: 'finish', reason: {kind: 'stop'}};
    }
  }
  const model = new ExplicitModel(), start = 'https://example.test/', target = `${start}guide`, body = 'Browser-extracted installation and configuration instructions.';
  const command = (name: string, args: object) => async () => [{name, args}];
  const valueOf = (options: GenerateOptions) => {
    const block = options.messages.findLast(message => message.role === 'tool')?.content.find(block => block.type === 'text');
    return block?.type === 'text' && block.text.startsWith('{') ? JSON.parse(block.text) : undefined;
  };
  let created = 0, creation = Promise.withResolvers<string>(), approval = Promise.withResolvers<void>(), decision = Promise.withResolvers<ActionApprovalDecision>();
  let thirdSearch = Promise.withResolvers<true>(), overlap = false;
  const beforeCommit = Promise.withResolvers<void>(), commit = Promise.withResolvers<void>(), beforeRevoke = Promise.withResolvers<void>(), revoked = Promise.withResolvers<void>();
  let exactChild = '', pageRef: {documentId: string; contentVersion: string; offset: number} | undefined;
  const native = createNativeFixture({actionsVersion: NATIVE_CREATED_TAB_READY_READ_VERSION, actionReply(method, p) {
    if (method === 'context/action-begin') return {accepted: true};
    if (method === 'context/action-end') return {inputStopped: true};
    assert.equal(p.document.tabId, 'starting-tab');
    const result = {sourceId: p.document.tabId, documentId: p.document.documentId, url: p.document.url, ref: null, nodes: [], truncated: false, inputStopped: true, view: null};
    if (p.query.operation === 'observe') return {...result, status: 'observed', ref: '12345678-1234-1234-1234-123456789abc', view: {active: true, rootScroller: null}};
    assert.equal(p.query.operation, 'open-tab'); assert.equal(p.query.url, target);
    const createdTabId = `child-${++created}`;
    native.addTab({tabId: createdTabId, url: target, documentId: null, title: 'Guide', creation: {
      kind: 'assistant-task', userInitiated: false, sourceTabId: result.sourceId, sourceSessionId: p.sessionId, sourceRequestId: p.requestId}});
    creation.resolve(createdTabId); return {...result, status: 'applied', createdTabId};
  }, pageReply(p) {
    assert.equal(p.document.tabId, exactChild);
    assert.equal(p.document.documentId, 'committed-guide');
    assert.equal(p.afterDOMContentLoaded, undefined, 'explicit page tools use actual refs, not the retired private auto-read helper');
    assert.ok(p.query.kind === 'outline' || p.query.kind === 'read');
    const readText = p.query.kind === 'read' ? body : '';
    return {text: readText, truncated: false, page: {contentVersion: 'a'.repeat(64), totalBytes: Buffer.byteLength(body), scanTruncated: false,
      offset: 0, endOffset: Buffer.byteLength(body), nextOffset: null, nextSectionIndex: null, status: 'complete', text: readText, matchCount: 0, matches: [], sections: []}};
  }});
  native.addTab({tabId: 'starting-tab', url: start}); native.addTab({tabId: 'preexisting-tab', url: target});
  const host = await startAssistantHost({dataRoot: root, skills: false, contextualTitles: false, model: {provider: 'fixture-only', model: 'fixture'}, browserContext: native.browser,
    search: {id: 'exa-mcp', async search(request) {
      if (request.query === 'public guide 2') thirdSearch.resolve(true);
      if (request.query === 'public guide 1') overlap = await Promise.race([thirdSearch.promise, delay(1_000, false)]);
      return {provider: 'exa-mcp', query: request.query, retrievedAt: new Date().toISOString(), truncated: false,
        sources: [{url: 'https://different.test/guide', snippet: 'Offsite snippet.'}, {url: start}, {url: target, snippet: 'Index-only snippet.'}]};
    }}, prepare(ctx) {ctx.inject(['llm'], child => {child.llm.registerAdapter(['fixture-only'], model);});}});
  const carrier = inProcessCarrier(host), client = await createTestClient(carrier.transport, publishedClientModules());
  native.browser.setActionApprovalResponder(async (_origin, _surface, request) => {assert.equal(request.opensTaskTabs, true); approval.resolve(); return decision.promise;});
  await waitFor(client.connection.generation, value => value !== undefined);
  native.browser.configureSessions({createSession: () => client.sessions.create(), verifySession: async () => {}});
  const surface = await native.open(), state = await native.browser.state(surface.id), sid = state.sessionId!;
  const reference = client.sessions.retain(sid as Parameters<typeof client.sessions.retain>[0], {source: 'assistantView'}), binding = await reference.ready;
  t.after(async () => {commit.resolve(); revoked.resolve(); decision.resolve({outcome: 'cancelled'}); reference.release(); await client.dispose(); await carrier.dispose(); await host.fiber.dispose(); await native.close(); await rm(root, {recursive: true, force: true});});
  const events = () => Array.from(binding.eventSource.getSnapshot().entries, row => row.event);
  const operations = () => native.requests.filter(row => row.method === 'context/action').map(row => row.payload.query.operation);
  const reads = () => native.requests.filter(row => row.method === 'context/read-created');
  const send = async (text: string) => {
    const submission = binding.session.beginSubmission({mode: 'queue', text, attachments: []});
    await native.browser.bindPrompt(surface.id, sid, submission.requestId, state.selectionKey!, false, {id: 'test-origin', signal: new AbortController().signal});
    assert.equal((await binding.session.prompt([{type: 'text', text}], 'queue', undefined, submission.requestId)).ok, true); return submission.requestId;
  };
  const end = async (turn: number) => {await waitFor(binding.eventSource, () => events().some(e => e.type === 'turn/end' && e.data.turn === turn)); await waitFor(binding.session, value => !value.running);};
  const searchBatch = async () => [0, 1, 2].map(i => ({name: 'web_search', args: {query: `public guide ${i}`}}));
  model.plan.push(searchBatch); await send('在 Example 官网查找官方使用指南，核对安装步骤。'); await end(1);
  assert.equal(overlap, true, 'pure searches overlap without waiting for a browser continuation');
  assert.equal(events().filter(e => e.type === 'approval/asked').length, 0);
  assert.deepEqual(operations(), []); assert.equal(reads().length, 0);
  assert.ok(JSON.stringify(model.calls.at(-1)!.messages).includes('Index-only snippet.'));
  assert.ok(!JSON.stringify(model.calls.at(-1)!.messages).includes(body), 'indexed snippets are not browser body evidence');

  model.plan.push(command('browser_observe', {source_id: 'starting-tab'}), command('browser_open_tab', {source_id: 'starting-tab', url: target}),
    async options => {
      const opened = valueOf(options); assert.equal(opened?.createdTabId, 'child-1'); exactChild = opened.createdTabId;
      return [{name: 'find_in_page', args: {source_id: exactChild}}];
    }, async () => {beforeCommit.resolve(); await commit.promise; return [{name: 'find_in_page', args: {source_id: exactChild}}];},
    async options => {
      const located = valueOf(options); assert.equal(located?.sourceId, exactChild); assert.ok(located?.pageRef);
      pageRef = located.pageRef; assert.ok(pageRef); assert.equal(pageRef.documentId, 'committed-guide');
      native.failNextRead('page-loading'); return [{name: 'read_page', args: {source_id: exactChild, ref: pageRef}}];
    }, async () => [{name: 'read_page', args: {source_id: exactChild, ref: pageRef}}],
    async options => {
      assert.equal(valueOf(options)?.view.text, body, 'the actual successful explicit read reaches the next model request');
      return [{name: 'browser_open_tab', args: {source_id: 'starting-tab', url: target}}];
    });
  await send('在后台打开官方指南并读取正文。'); await approval.promise;
  assert.deepEqual(operations(), [], 'the explicit CU call waits for the existing approval');
  decision.resolve({outcome: 'allowed-once', grantScope: 'task'});
  const tabId = await creation.promise; await beforeCommit.promise;
  assert.equal(tabId, exactChild); assert.notEqual(tabId, 'preexisting-tab');
  assert.equal(reads().length, 0, 'the exact child without a committed document cannot reach Native body reading');
  assert.ok(events().some(e => e.type === 'tool/result' && e.data.turn === 2 && e.data.message.isError), 'the pre-commit locator failed formally');
  native.navigate(tabId, {documentId: 'committed-guide'}); commit.resolve(); await end(2);
  assert.deepEqual(operations(), ['observe', 'open-tab']); assert.equal(created, 1, 'reuse cannot reopen the child');
  assert.deepEqual(reads().map(p => p.payload.query.kind), ['outline', 'read', 'read'], 'one explicit locator, then only the failed read is retried');
  assert.ok(reads().every(p => p.payload.document.tabId === tabId && p.payload.document.documentId === 'committed-guide'));
  assert.deepEqual(reads().slice(1).map(p => p.payload.query), [
    {kind: 'read', offset: 0, contentVersion: 'a'.repeat(64)}, {kind: 'read', offset: 0, contentVersion: 'a'.repeat(64)}]);
  const secondResults = events().filter(e => e.type === 'tool/result').filter(e => e.data.turn === 2);
  assert.equal(secondResults.filter(e => e.data.message.isError).length, 2, 'only pre-commit lookup and the injected page-loading read fail');
  assert.ok(secondResults.some(e => e.data.message.isError && JSON.stringify(e.data.message.content).includes('page-loading')));
  assert.ok(secondResults.some(e => !e.data.message.isError && JSON.stringify(e.data.message.content).includes(body)));
  assert.ok(secondResults.some(e => !e.data.message.isError && JSON.stringify(e.data.message.content).includes('existing-task-tab')));
  const ask = events().find(e => e.type === 'approval/asked');
  assert.ok(ask?.type === 'approval/asked' && ask.data.toolName === 'aegis.browser-control');
  assert.ok(events().some(e => e.type === 'tool/call' && e.data.callId === ask.data.callId && e.data.name === 'browser_observe'));
  const activation = model.calls.flatMap(call => call.tools ?? []).find(tool => tool.name === 'browser_activate_tab');
  assert.ok(activation); assert.match(activation.description, /applied.*inputStopped=true.*view.active=true/);

  approval = Promise.withResolvers<void>(); decision = Promise.withResolvers<ActionApprovalDecision>();
  model.plan.push(command('browser_observe', {source_id: 'starting-tab'}));
  await send('请再次观察当前网页控件。'); await approval.promise; decision.resolve({outcome: 'rejected'}); await end(3);
  assert.equal(events().filter(e => e.type === 'approval/asked').length, 2);
  assert.deepEqual(operations(), ['observe', 'open-tab']);
  assert.ok(events().some(e => e.type === 'approval/decided' && e.data.outcome === 'rejected'));
  assert.ok(events().some(e => e.type === 'tool/result' && e.data.turn === 3 && e.data.message.isError && JSON.stringify(e.data.message.content).includes('用户未允许本会话网页操作；本次没有执行网页动作。')));
  const rejectedTurn = events().find(e => e.type === 'turn/end' && e.data.turn === 3);
  assert.ok(rejectedTurn?.type === 'turn/end' && rejectedTurn.data.reason.kind === 'completed');

  approval = Promise.withResolvers<void>(); decision = Promise.withResolvers<ActionApprovalDecision>(); creation = Promise.withResolvers<string>();
  model.plan.push(command('browser_observe', {source_id: 'starting-tab'}), command('browser_open_tab', {source_id: 'starting-tab', url: target}),
    async options => {assert.equal(valueOf(options)?.createdTabId, 'child-2'); beforeRevoke.resolve(); await revoked.promise; return [];});
  const revokedRequest = await send('在后台打开一页新的官方指南。'); await approval.promise;
  decision.resolve({outcome: 'allowed-once', grantScope: 'task'}); const revokedTab = await creation.promise; await beforeRevoke.promise;
  const beforeRevokedRead = reads().length, beforeRevokedActions = operations().length;
  await native.browser.actionPermission(surface.id, sid, 'revoke'); native.navigate(revokedTab, {documentId: 'revoked-guide'});
  const retiredRequest = {sessionId: binding.sessionId, requestId: revokedRequest, signal: AbortSignal.timeout(5_000)};
  assert.equal(await native.browser.resolveCreatedReadDocument(retiredRequest, revokedTab), undefined);
  await assert.rejects(native.browser.read({...retiredRequest, sourceId: revokedTab, documentId: 'revoked-guide', query: {kind: 'outline', offset: 0}}));
  assert.equal(reads().length, beforeRevokedRead, 'revocation fences even a real newly committed child before Native reading');
  assert.equal(operations().length, beforeRevokedActions, 'retired old actions cannot be replayed');
  revoked.resolve(); await end(4); assert.deepEqual(operations(), ['observe', 'open-tab', 'observe', 'open-tab']);

  thirdSearch = Promise.withResolvers<true>(); overlap = false;
  model.plan.push(searchBatch); await send('在 Example 官网搜索另一个公开指南。'); await end(5);
  assert.equal(overlap, true, 'later pure searches still run in the official parallel pool');
  assert.equal(events().filter(e => e.type === 'approval/asked').length, 3, 'later searches add no Native approval');
  assert.deepEqual(operations(), ['observe', 'open-tab', 'observe', 'open-tab']); assert.equal(reads().length, 3);
});

test('official DSH claims the exact authorized request, records four action kinds, then restores ordinary chat', { timeout: 30000 }, async t => {
  const base = fileURLToPath(new URL('../.artifacts/action-host-tests/', import.meta.url)); await mkdir(base, { recursive: true });
  const root = await mkdtemp(join(base, 'profile-')), model = new ActionsModel();
  let failAction = false;
  let injectPluginContext: (() => void) | undefined;
  let consumeReferences = false, observationValid = false, applied = 0;
  let linkedChoiceAvailable = true;
  let pendingAction: ReturnType<typeof Promise.withResolvers<unknown>> | undefined;
  const ref = '12345678-1234-1234-1234-123456789abc';
  const observedNodes = [
    { node_id: 7, label: 'A button' },
    { node_id: 91, kind: 22, click_target_node_id: 91, in_viewport: true, link_target_blank: true, link_url_complete: true, text: 'https://example.test/child' },
    { node_id: 92, kind: 20, click_target_node_id: 91, in_viewport: true, text: 'Open new' },
    { node_id: 93, kind: 22, click_target_node_id: 93, in_viewport: true, text: 'https://example.test/start' },
    { node_id: 94, kind: 20, click_target_node_id: 93, in_viewport: true, text: 'Requirements' },
    { node_id: 95, kind: 20, click_target_node_id: 91, in_viewport: true, text: ' page  ' },
    { node_id: 96, kind: 20, click_target_node_id: 91, text: 'Unknown geometry' },
    { node_id: 97, kind: 20, click_target_node_id: 91, in_viewport: true, is_sensitive_control: true, text: 'Private' },
    { node_id: 98, kind: 22, click_target_node_id: 98, in_viewport: true, text: 'https://example.test/long' },
    { node_id: 99, kind: 20, click_target_node_id: 98, in_viewport: true, text: '界'.repeat(100) },
    { node_id: 100, kind: 22, click_target_node_id: 100, in_viewport: false, link_target_blank: true, text: 'https://example.test/offscreen' },
  ];
  const native = createNativeFixture({ actionsVersion: 19, preauthorizedActions: true, pageReply: () => { throw new Error('Not a page-query test'); },
    actionReply: (method, payload) => {
      if (method === 'context/action-begin') return { accepted: true };
      if (method === 'context/action-end') return { inputStopped: true };
      if (failAction) throw new Error('controlled Native failure');
      if (pendingAction) return pendingAction.promise;
      if (payload.query.operation === 'observe') linkedChoiceAvailable = false;
      if (consumeReferences) {
        if (payload.query.operation === 'observe') observationValid = true;
        else {
          if (!observationValid) throw new Error('observation-required');
          observationValid = false; ++applied;
        }
      }
      return { sourceId: 'A', documentId: payload.document.documentId, url: payload.document.url,
        status: payload.query.operation === 'observe' ? 'observed' : 'applied', ref: payload.query.operation === 'observe' ? ref : null,
        nodes: payload.query.operation === 'observe' ? observedNodes : [], truncated: false, inputStopped: true,
        view: payload.query.operation === 'observe' ? { active: true, rootScroller: {
          x: 0, y: 0, width: 1021, height: 840, scrollWidth: 1021, scrollHeight: 980,
        } } : payload.query.operation === 'switch' ? { active: true, rootScroller: null } : null };
    } });
  native.addTab({ tabId: 'A', text: 'x'.repeat(20000) });
  const prepare = native.browser.prepare.bind(native.browser);
  native.browser.prepare = async request => {
    const context = await prepare(request);
    return linkedChoiceAvailable ? { ...context, linkedSources: [
      { id: 'linked-choice', documentId: 'linked-doc', url: 'https://example.test/linked', title: 'Linked choice' },
    ] } : context;
  };
  native.browser.linkedActionsAvailable = () => linkedChoiceAvailable;
  const officialGuide = 'https://example.test/official-guide';
  const host = await startAssistantHost({ dataRoot: root, model: { provider: 'fixture-only', model: 'fixture' }, browserContext: native.browser,
    search: { id: 'exa-mcp', async search(request) {
      return { provider: 'exa-mcp', query: request.query, retrievedAt: new Date().toISOString(), truncated: false,
        sources: [{ url: request.query === 'controlled independent source after input failure'
          ? 'https://example.test/independent-retirement-source' : officialGuide,
          title: 'Official guide', snippet: 'Search excerpt for the guide.' }] };
    } },
    contextualTitles: false, prepare(ctx) {
      ctx.inject(['llm'], child => { child.llm.registerAdapter(['fixture-only'], model); });
      ctx.on('agent/created', ({ agent }) => { injectPluginContext = () => agent.inject(createUserMessage({
        source: { kind: 'working-directory' }, content: [{ type: 'text', text: 'FIXTURE-CONTEXT-NOT-A-NEW-TASK' }],
      })); return undefined; });
    } });
  const carrier = inProcessCarrier(host), client = await createTestClient(carrier.transport, publishedClientModules());
  await waitFor(client.connection.generation, value => value !== undefined);
  native.browser.configureSessions({ createSession: () => client.sessions.create(), verifySession: async () => {} });
  const surface = await native.open(), state = await native.browser.state(surface.id), sid = state.sessionId!;
  const reference = client.sessions.retain(sid as Parameters<typeof client.sessions.retain>[0], { source: 'assistantView' }), binding = await reference.ready;
  t.after(async () => { reference.release(); await client.dispose(); await carrier.dispose(); await host.fiber.dispose(); await native.close(); assert.equal(dirname(resolve(root)), resolve(base)); await rm(root, { recursive: true, force: true }); });
  const observe = { name: 'browser_observe', args: { source_id: 'A' } };
  model.queue.push({ name: 'browser_switch_tab', args: { source_id: 'A' } });
  for (const args of [{ operation: 'click', node_id: 7 }, { operation: 'fill', node_id: 7, lines: ['周六参加河岸清理', '自备饮水'] },
    { operation: 'scroll', direction: 'down', amount: 600 }]) {
    model.queue.push(observe);
    if (args.operation === 'fill') model.queue.push({ name: 'browser_action', args: { source_id: 'A', ref, node_id: 7,
      operation: 'fill', text: 'do not silently choose a representation', lines: ['first', 'second'] } });
    model.queue.push({ name: 'browser_action', args: { source_id: 'A', ref, ...args } });
  }
  const events = () => binding.eventSource.getSnapshot().entries.map(row => row.event);
  const send = async (text: string, turn: number, actions: boolean, reason = 'completed') => {
    const submission = binding.session.beginSubmission({ mode: 'queue', text, attachments: [] });
    await native.browser.bindPrompt(surface.id, sid, submission.requestId, state.selectionKey!);
    assert.equal((await binding.session.prompt([{ type: 'text', text }], 'queue', undefined, submission.requestId)).ok, true);
    await waitFor(binding.eventSource, () => events().some(event => event.type === 'turn/end' && event.data.turn === turn));
    await waitFor(binding.session, value => !value.running);
    const terminal = events().find(event => event.type === 'turn/end' && event.data.turn === turn);
    assert.equal(terminal?.type === 'turn/end' && terminal.data.reason.kind, reason, JSON.stringify(terminal));
  };
  await send('/browser-use 执行基础动作', 1, true);
  const observeTool = model.calls[0]?.tools?.find(tool => tool.name === 'browser_observe');
  assert.match(JSON.stringify(observeTool?.parameters ?? {}), /linkedSources/,
    'the model must learn which argument selects an explicitly linked work page');
  const first = events().filter(event => event.type === 'tool/result'); assert.equal(first.length, 8);
  assert.equal(first.filter(event => event.type === 'tool/result' && event.data.message.isError).length, 1,
    'ambiguous text plus lines is rejected before any Native fill');
  assert.equal(native.requests.filter(packet => packet.method === 'context/action' && packet.payload.query?.operation === 'fill').length, 1);
  assert.equal(native.requests.find(packet => packet.method === 'context/action' && packet.payload.query?.operation === 'fill')?.payload.query.text,
    '周六参加河岸清理\n自备饮水', 'separate lines must reach Native as an actual newline, without an escape rewrite');
  const projected = first.filter(event => event.type === 'tool/result' && !event.data.message.isError).map(event => {
    assert.equal(event.type, 'tool/result');
    if (event.type !== 'tool/result') throw new Error('Missing formal tool result');
    return JSON.parse(event.data.message.content.filter(block => block.type === 'text').map(block => block.text).join(''));
  });
  assert.equal(projected.filter(result => result.status === 'observed').length, 3);
  const actions = projected.filter(result => result.status === 'applied' && result.view === null);
  assert.equal(actions.length, 3);
  assert.ok(actions.every(result => result.documentObservationRequired === true && !Object.hasOwn(result, 'ref')));
  const observed = projected.find(result => result.status === 'observed');
  assert.equal(observed.ref, ref, 'only the observation exposes the next action reference');
  assert.deepEqual(observed.newTabLinks, [{ node_id: 91, link_text: 'Open new page' }]);
  assert.ok(Object.keys(observed).indexOf('newTabLinks') < Object.keys(observed).indexOf('nodes'),
    'the model sees the verified viewport candidates before the complete nodes');
  assert.ok(projected.filter(result => result.status !== 'observed').every(result => !Object.hasOwn(result, 'newTabLinks')));
  assert.deepEqual(projected.find(result => result.status === 'observed')?.rootContentOutsideViewport,
    { above: false, below: true }, 'a complete viewport still reports additional document content below it');
  assert.deepEqual(projected.find(result => result.status === 'observed')?.nodes, observedNodes.map(node => {
    if (node.node_id === 91) return { ...node, link_text: 'Open new page' };
    if (node.node_id === 93) return { ...node, link_text: 'Requirements' };
    return node;
  }), 'labels reach the durable tool result on their exact link targets');
  for (const result of projected) assert.equal(result.observationScope,
    result.status === 'observed' ? 'viewport-with-unknown-geometry-and-ancestors' : undefined,
    'viewport scope must be in the actual durable Host tool result, not just the tool description');
  assert.equal(native.requests.filter(packet => packet.method === 'context/action-end').length, 1);
  const callCount = model.calls.length, nativeCount = native.requests.filter(packet => packet.method.startsWith('context/action')).length;
  await send('共享了长网页，但我只想问：书签是什么？', 2, false);
  assert.equal(model.calls.length, callCount + 1);
  assert.ok(model.calls.at(-1)!.tools?.some(tool => tool.name === 'browser_action' || tool.name === 'browser_observe'));
  assert.equal(native.requests.filter(packet => packet.method.startsWith('context/action')).length, nativeCount);
  assert.ok(model.calls.at(-1)!.tools?.some(tool => tool.name === 'browser_switch_tab'));
  failAction = true; model.queue.push(observe,{name:'web_search',args:{query:'controlled independent source after input failure'}});
  const beforeRetirement = model.calls.length;
  await send('/browser-use 观察页面', 3, true);
  assert.equal(model.calls.length, beforeRetirement + 3, 'the model must actually choose and consume the independent search before its conclusion');
  assert.ok(JSON.stringify(model.calls.at(-1)!.messages).includes('https://example.test/independent-retirement-source'));
  const retired = events().find(event => event.type === 'turn/end' && event.data.turn === 3);
  assert.deepEqual(retired?.type === 'turn/end' && retired.data.reason,
    { kind: 'completed' });
  failAction = false; pendingAction = Promise.withResolvers(); model.queue.push(observe);
  const beforeCancellation = native.requests.filter(packet => packet.method === 'context/action').length;
  const cancelled = send('/browser-use 观察并继续填写', 4, true, 'aborted');
  while (native.requests.filter(packet => packet.method === 'context/action').length === beforeCancellation) await delay(5);
  const packet = native.requests.findLast(packet => packet.method === 'context/action')!;
  native.interruptActions(surface.contextId, sid, 'wrong-request'); await delay(20);
  assert.equal(binding.session.getSnapshot().running, true);
  native.interruptActions(surface.contextId, sid, packet.payload.requestId);
  native.interruptActions(surface.contextId, sid, packet.payload.requestId);
  await cancelled;
  const interruptedResult = events().findLast(event => event.type === 'tool/result');
  assert.ok(JSON.stringify(interruptedResult).includes('interrupted'));
  assert.ok(JSON.stringify(interruptedResult).includes('not-confirmed-by-this-result'));
  pendingAction.resolve({}); pendingAction = undefined;
  const countBeforeOrdinary = native.requests.filter(packet => packet.method.startsWith('context/action')).length;
  await send('现在只回答三加四', 5, false);
  assert.equal(native.requests.filter(packet => packet.method.startsWith('context/action')).length, countBeforeOrdinary);
  const nextInput = JSON.stringify(model.calls.at(-1)!.messages);
  assert.ok(nextInput.includes('interrupted-by-user'), 'the next actual model input must identify the user interruption');
  assert.ok(nextInput.includes('用户已中断'));
  assert.ok(model.calls.at(-1)!.tools?.some(tool => tool.name.startsWith('browser_')));
  const paused = Promise.withResolvers<void>(); model.pauseAnswer = paused.promise;
  const callsBeforeLate = model.calls.length, normal = send('继续普通聊天', 6, false);
  while (model.calls.length === callsBeforeLate) await delay(5);
  native.interruptActions(surface.contextId, sid, packet.payload.requestId); await delay(20);
  assert.equal(binding.session.getSnapshot().running, true, 'an old Esc receipt must not cancel the new ordinary turn');
  paused.resolve(); await normal;
  model.pauseAnswer = undefined;
  const preparing = native.pauseNextRead('A'), beforePreparing = model.calls.length;
  const beginsBeforePreparation = native.requests.filter(packet => packet.method === 'context/action-begin').length;
  const early = send('/browser-use 请读取页面后操作', 7, true, 'aborted');
  await preparing.entered;
  assert.equal(model.calls.length, beforePreparing, 'capture has not reached model generation');
  assert.equal(native.requests.filter(packet => packet.method === 'context/action-begin').length, beginsBeforePreparation, 'preparing a shared page must not pre-arm CU');
  assert.equal((await binding.session.cancel()).ok, true);
  await early; preparing.resume();
  await send('现在正常回答', 8, false);
  const earlyInput = JSON.stringify(model.calls.at(-1)!.messages);
  assert.ok(earlyInput.includes('interrupted-by-user'));
  consumeReferences = true;
  const fill = { name: 'browser_action', args: { source_id: 'A', operation: 'fill', ref, node_id: 7, text: 'draft' } };
  model.queue.push(observe, fill, fill, observe, fill);
  const beforeRecovery = model.calls.length;
  await send('/browser-use 连续填写两个字段并核对', 9, true);
  assert.equal(applied, 2, 'the rejected old reference must not apply or be replayed');
  const recovery = model.calls.slice(beforeRecovery);
  assert.equal(recovery.length, 6);
  assert.ok(recovery[0]!.tools?.some(tool => tool.name === 'browser_action'), 'supported generic action schemas stay discoverable before the new request obtains its own observation');
  assert.ok(recovery[1]!.tools?.some(tool => tool.name === 'browser_action'), 'the accepted observation retains the same supported action schema');
  assert.ok(recovery.every(call => call.tools?.some(tool => tool.name === 'browser_observe')), 'a reference rejection must preserve explicit observation admission');
  assert.ok(JSON.stringify(recovery[3]!.messages).includes('observation-required'));
  assert.ok(events().some(event => event.type === 'tool/result' && event.data.turn === 9 && event.data.message.isError));
  const afterRecovery = native.requests.filter(packet => packet.method.startsWith('context/action')).length;
  await send('共享长网页时普通聊天', 10, false);
  assert.equal(native.requests.filter(packet => packet.method.startsWith('context/action')).length, afterRecovery);
  assert.ok(model.calls.at(-1)!.tools?.some(tool => tool.name.startsWith('browser_')));

  consumeReferences = false;
  pendingAction = Promise.withResolvers(); model.queue.push(observe);
  const beforeSteer = model.calls.length;
  const beforeFailure = native.requests.filter(packet => packet.method === 'context/action').length;
  const failed = send('观察页面后操作', 11, true, 'aborted');
  while (native.requests.filter(packet => packet.method === 'context/action').length === beforeFailure) await delay(5);
  assert.ok(injectPluginContext); injectPluginContext();
  const steeringText = '停止这项工作，普通聊天：书签是什么？';
  const steering = binding.session.beginSubmission({ mode: 'steer', text: steeringText, attachments: [] });
  await native.browser.bindPrompt(surface.id, sid, steering.requestId, state.selectionKey!);
  assert.equal((await binding.session.prompt([{ type: 'text', text: steeringText }], 'steer', undefined, steering.requestId)).ok, true);
  pendingAction.reject(new Error('controlled Native failure during steering')); pendingAction = undefined;
  await failed;
  await waitFor(binding.eventSource, () => events().some(event => event.type === 'turn/end' && event.data.turn === 12));
  await waitFor(binding.session, value => !value.running);
  assert.equal(model.calls.length, beforeSteer + 2, 'one failing generation and one subsequent ordinary answer, no retry loop');
  const steeredMessages = events().filter(event => event.type === 'user/message' && event.data.source.kind === 'user'
    && 'rpcId' in event.data.source && event.data.source.rpcId === steering.requestId);
  assert.equal(steeredMessages.length, 1, 'the already-claimed steering message is admitted exactly once');
  assert.ok(JSON.stringify(model.calls.at(-1)!.messages).includes(steeringText));
  assert.equal(model.calls.at(-1)!.messages.filter(message => JSON.stringify(message).includes('FIXTURE-CONTEXT-NOT-A-NEW-TASK')).length, 1,
    'plugin context accompanies the real user instead of opening its own model turn');
  const steeringEnd = events().find(event => event.type === 'turn/end' && event.data.turn === 12);
  assert.equal(steeringEnd?.type === 'turn/end' && steeringEnd.data.reason.kind, 'completed');

  const beforeRight = native.requests.length;
  model.queue.push(observe,
    { name: 'browser_action', args: { source_id: 'A', operation: 'scroll', ref: ref.slice(0, -1), direction: 'down', amount: 2000 } },
    { name: 'browser_action', args: { source_id: 'A', operation: 'fill', ref, node_id: 7, text: 'no write', button: 'right' } },
    { name: 'browser_action', args: { source_id: 'A', operation: 'click', ref, node_id: 7, button: 'middle' } },
    { name: 'browser_action', args: { source_id: 'A', operation: 'click', ref, node_id: 7, button: 'right' } });
  await send('右键查看这个网页的菜单', 13, true);
  const rightPackets = native.requests.slice(beforeRight).filter(row => row.method === 'context/action');
  assert.deepEqual(rightPackets.map(row => row.payload.query.operation), ['observe', 'click']);
  assert.equal(rightPackets[1]!.payload.query.button, 'right');
  const invalidResults = events().filter(event => event.type === 'tool/result' && event.data.turn === 13 && event.data.message.isError);
  assert.equal(invalidResults.length, 3);
  assert.match(JSON.stringify(invalidResults[0]), /observation-required.*ref 格式错误.*browser_observe/);
  const afterRight = native.requests.filter(row => row.method.startsWith('context/action')).length;
  await send('现在只聊天：书签是什么？', 14, false);
  assert.equal(native.requests.filter(row => row.method.startsWith('context/action')).length, afterRight);

  const beforeAlternateFill = native.requests.length;
  const args = { source_id: 'A', operation: 'fill', ref, node_id: 7 };
  model.queue.push(observe,
    { name: 'browser_action', args: { ...args, fill: 'one', text: 'two' } },
    { name: 'browser_action', args: { ...args, fill: 'one', lines: ['two'] } },
    { name: 'browser_action', args: { ...args, operation: 'click', fill: 'no click' } },
    { name: 'browser_action', args: { ...args, fill: 'Displayed' } },
    observe, { name: 'browser_action', args: { ...args, fill: '', text: '' } });
  await send('填写显示出来的输入框，然后清空', 15, true);
  const alternateFill = native.requests.slice(beforeAlternateFill).filter(row => row.method === 'context/action');
  assert.deepEqual(alternateFill.map(row => row.payload.query.operation), ['observe', 'fill', 'observe', 'fill']);
  assert.deepEqual(alternateFill.filter(row => row.payload.query.operation === 'fill').map(row => row.payload.query.text), ['Displayed', '']);

  const beforeLookup = model.calls.length;
  model.queue.push({ name: 'web_search', args: { query: 'official guide on example.test' } }, observe);
  await send('从当前官网查找使用指南，核对配置和操作顺序。', 16, true);
  const [beforeSearch, beforeObservation, afterObservation] = model.calls.slice(beforeLookup);
  const hasTool = (call: GenerateOptions, name: string) => call.tools?.some(tool => tool.name === name) === true;
  assert.ok(beforeSearch && beforeObservation && afterObservation);
  assert.equal(hasTool(beforeSearch, 'web_search'), true);
  assert.equal(hasTool(beforeObservation, 'browser_observe'), true);
  assert.equal(hasTool(beforeObservation, 'browser_open_tab'), true, 'supported opening remains discoverable before observing its source');
  assert.equal(hasTool(afterObservation, 'browser_open_tab'), true);
  assert.ok(!JSON.stringify(beforeSearch.messages).includes(officialGuide), 'the starting model input must not include the target link');
  const inputWithSearchResult = JSON.stringify(beforeObservation.messages);
  assert.ok(inputWithSearchResult.includes(officialGuide), 'the search result supplies the target link');
  assert.ok(inputWithSearchResult.includes('用户要求打开、点开或进入网页时，默认在用户发问时的当前标签内打开'),
    'opening a page for the user defaults to their current tab rather than a new task tab');
  assert.ok(inputWithSearchResult.includes('先对目标共享标签调用 browser_observe'),
    'navigation still requires observing the authorized target');
  assert.ok(inputWithSearchResult.includes('仅后台查找、阅读或核对资料时，保持用户正在看的页面'),
    'research alone must not replace the page the user is viewing');
  const navigationDescription = beforeObservation.tools!.find(tool => tool.name === 'browser_navigate')!.description;
  assert.match(navigationDescription, /默认在发问时冻结的当前标签内打开。只有明确要求新标签时才用target=new并前台显示/);
  assert.match(navigationDescription, /支持独立浏览器导航的版本无需先共享或观察HTML，可正常跨站/);
  assert.match(navigationDescription, /同源网页继续操作仍需核实新文档及有效授权；旧浏览器仅支持已观察的同源current导航/);
  assert.match(navigationDescription, /导航与前台结果分别看正式回执，不代表正文已读或获准操作DOM。结果未知不重开/);
  assert.match(beforeObservation.tools!.find(tool => tool.name === 'browser_open_tab')!.description, /仅用于原CU任务的同源后台工作页，在当前窗口后台打开已观察共享页的同源网址。支持独立导航时，用户要网页打开给其看优先browser_navigate，明确新页用target=new；.*创建或读取不代表已展示；用户要求给其看新页时，先观察createdTabId，再用browser_activate_tab核对前台显示/);
  assert.ok(inputWithSearchResult.includes('link_url_complete=true'), 'current-tab navigation needs a positive exact-URL fact');
  assert.ok(inputWithSearchResult.includes('不要直接点击'), 'a known blank-target link cannot silently open another tab for current-tab intent');
  assert.match(beforeObservation.tools!.find(tool => tool.name === 'browser_observe')!.description, /link_url_complete.*未改写/);
  assert.match(beforeObservation.tools!.find(tool => tool.name === 'browser_action')!.description, /link_target_blank.*不要直接点击/);
  assert.ok(inputWithSearchResult.includes('创建标签或读取正文不代表已展示'), 'showing a new page requires an actual foreground transition');
  assert.equal(hasTool(beforeObservation, 'browser_activate_tab'), false, 'Native v19 keeps its legacy capability boundary');
  assert.equal(hasTool(beforeObservation, 'browser_switch_tab'), true);
  assert.ok(inputWithSearchResult.includes('搜索摘要只用于发现来源'), 'site verification requires page evidence');
});


test('official DSH keeps one turn while routing explicit shared targets and never dispatches an unshared tab', { timeout: 30000 }, async t => {
  const base = fileURLToPath(new URL('../.artifacts/action-host-tests/', import.meta.url));
  await mkdir(base, { recursive: true });
  const root = await mkdtemp(join(base, 'profile-'));
  const model = new ActionsModel();
  const url = 'https://example.test/same';
  const refs = { A: 'a0000000-0000-4000-8000-000000000001', B: 'b0000000-0000-4000-8000-000000000001' };
  const nextRefA = 'a0000000-0000-4000-8000-000000000002';
  const changedRefA = 'a0000000-0000-4000-8000-000000000003';
  const repeatedText = 'CONTROLLED-DENSE-OBSERVATION';
  const paragraphs = Array.from({ length: 30 }, (_, index) => ({ node_id: 100 + index, text: repeatedText + 'x'.repeat(80) }));
  let readsA = 0;
  const native = createNativeFixture({ preauthorizedActions: true, actionReply(method, payload) {
    if (method === 'context/action-begin') return { accepted: true };
    if (method === 'context/action-end') return { inputStopped: true };
    const sourceId = payload.document.tabId as keyof typeof refs;
    assert.ok(Object.hasOwn(refs, sourceId));
    const observing = payload.query.operation === 'observe';
    if (observing && sourceId === 'A') readsA++;
    const changed = sourceId === 'A' && readsA === 3;
    const ref = sourceId === 'A' && readsA > 1 ? changed ? changedRefA : nextRefA : refs[sourceId];
    return { sourceId, documentId: payload.document.documentId, url,
      status: observing ? 'observed' : 'applied', ref: observing ? ref : null,
      nodes: observing ? [{ node_id: 7, label: 'Display name', form_control_type: 23,
        field_value: changed ? 'actual-new-value' : 'actual-old-value' },
        { node_id: 8, kind: 22, click_target_node_id: 8, in_viewport: true, link_target_blank: true,
          text: 'https://example.test/child' },
        { node_id: 9, kind: 20, click_target_node_id: 8, in_viewport: true, text: 'Open child' },
        ...paragraphs] : [], truncated: false, inputStopped: true,
      view: observing ? { active: sourceId === 'A', rootScroller: null } : null };
  } });
  native.addTab({ tabId: 'A', url, title: 'Same title', text: 'CONTROLLED-A-MATERIAL' });
  const host = await startAssistantHost({ dataRoot: root, model: { provider: 'fixture-only', model: 'fixture' },
    browserContext: native.browser, contextualTitles: false, prepare(ctx) {
      ctx.inject(['llm'], child => { child.llm.registerAdapter(['fixture-only'], model); });
    } });
  const carrier = inProcessCarrier(host);
  const client = await createTestClient(carrier.transport, publishedClientModules());
  await waitFor(client.connection.generation, value => value !== undefined);
  native.browser.configureSessions({ createSession: () => client.sessions.create(), verifySession: async () => {} });
  const bSession = await client.sessions.create();
  native.addTab({ tabId: 'B', url, title: 'Same title', text: 'CONTROLLED-B-MATERIAL', bindingSessionId: bSession, activate: false });
  native.addTab({ tabId: 'C', url, title: 'Same title', text: 'UNSHARED-C-MATERIAL', activate: false });
  const surface = await native.open();
  const initial = await native.browser.state(surface.id);
  const sid = initial.sessionId!;
  assert.notEqual(sid, bSession);
  assert.equal(initial.activeTabId, 'A');
  const state = await native.browser.share(surface.id, sid, 'B', true, initial.selectionKey!);
  const reference = client.sessions.retain(sid as Parameters<typeof client.sessions.retain>[0], { source: 'assistantView' });
  t.after(async () => {
    reference.release();
    await client.dispose(); await carrier.dispose(); await host.fiber.dispose(); await native.close();
    assert.equal(dirname(resolve(root)), resolve(base));
    await rm(root, { recursive: true, force: true });
  });
  const binding = await reference.ready;
  const observe = (tab: string) => ({ name: 'browser_observe', args: { source_id: tab } });
  model.queue.push(observe('A'), observe('B'), { name: 'browser_action', args: {
    source_id: 'B', operation: 'fill', ref: refs.B, node_id: 7, text: 'B-only',
  } }, observe('A'), observe('A'), observe('C'));
  const text = '请查看两个共享页面，把指定值填在第二个页面，然后回到第一个页面复核。';
  const submission = binding.session.beginSubmission({ mode: 'queue', text, attachments: [] });
  await native.browser.bindPrompt(surface.id, sid, submission.requestId, state.selectionKey!);
  assert.equal((await binding.session.prompt([{ type: 'text', text }], 'queue', undefined, submission.requestId)).ok, true);
  const events = () => binding.eventSource.getSnapshot().entries.map(row => row.event);
  await waitFor(binding.eventSource, () => events().some(event => event.type === 'turn/end'));
  await waitFor(binding.session, value => !value.running);
  const actionRequests = native.requests.filter(packet => packet.method === 'context/action');
  assert.deepEqual(actionRequests.map(({ payload }) => [
    payload.sessionId, payload.requestId, payload.document.tabId, payload.document.documentId, payload.query.operation,
  ]), [
    [sid, submission.requestId, 'A', 'document-A', 'observe'],
    [sid, submission.requestId, 'B', 'document-B', 'observe'],
    [sid, submission.requestId, 'B', 'document-B', 'fill'],
    [sid, submission.requestId, 'A', 'document-A', 'observe'],
    [sid, submission.requestId, 'A', 'document-A', 'observe'],
  ]);
  assert.equal(native.requests.filter(packet => packet.method === 'context/action-begin').length, 1);
  assert.equal(events().filter(event => event.type === 'turn/start').length, 1);
  const tools = events().filter(event => event.type === 'tool/result');
  const originalTools = tools.filter(isAppendSurfaceEvent);
  assert.equal(originalTools.length, 6);
  assert.equal(tools.filter(event => event.data.message.isError).length, 1);
  assert.match(JSON.stringify(tools.at(-1)), /本轮无法操作这个网页/);
  const originalA = originalTools.find(event => event.type === 'tool/result' && JSON.stringify(event.data.message).includes(refs.A));
  assert.ok(originalA && JSON.stringify(originalA).includes(repeatedText));
  const replacement = tools.find(event => typeof event.surfaceOp === 'object');
  assert.equal(tools.filter(event => typeof event.surfaceOp === 'object').length, 1);
  assert.ok(replacement && !JSON.stringify(replacement.data.message).includes(refs.A));
  assert.match(JSON.stringify(originalA.data.message), /newTabLinks/);
  assert.doesNotMatch(JSON.stringify(replacement.data.message), /newTabLinks/);
  const lastInput = model.calls.at(-1)!.messages.filter(message => message.role === 'tool');
  assert.equal(lastInput.filter(message => JSON.stringify(message).includes('historical-duplicate')).length, 1);
  assert.ok(lastInput.every(message => !JSON.stringify(message).includes(refs.A)));
  for (const retained of [refs.B, nextRefA, changedRefA, 'actual-new-value'])
    assert.ok(lastInput.some(message => JSON.stringify(message).includes(retained)), `missing distinct evidence ${retained}`);
  const replay = foldSurface(host.agents.get(binding.sessionId)!.session.snapshotEvents());
  assert.ok(replay.nodes.includes(replacement.seq));
  assert.ok(!replay.nodes.includes(originalA.seq));
  assert.equal(deriveEventMessage(originalA)?.id, deriveEventMessage(replacement)?.id);
  assert.ok(model.calls.every(call => !JSON.stringify(call.messages).includes('UNSHARED-C-MATERIAL')));
  assert.equal((await native.browser.state(surface.id)).activeTabId, 'A');
});

test('official DSH routes owned drag with two exact ids, rejects a self-drop before Native, and leaves ordinary chat unchanged', { timeout: 30000 }, async t => {
  const base = fileURLToPath(new URL('../.artifacts/action-owned-drag-tests/', import.meta.url));
  await mkdir(base, { recursive: true });
  const root = await mkdtemp(join(base, 'profile-')), model = new ActionsModel();
  const ref = '12345678-1234-1234-1234-123456789abc';
  let moved = false;
  const native = createNativeFixture({ preauthorizedActions: true,
    pageReply: () => { throw new Error('not a page-query test'); },
    actionReply: (method, payload) => {
      if (method === 'context/action-begin') return { accepted: true };
      if (method === 'context/action-end') return { inputStopped: true };
      const observing = payload.query.operation === 'observe';
      if (!observing) {
        assert.deepEqual(payload.query, { operation: 'drag', ref, nodeId: 71, toNodeId: 92 });
        moved = true;
      }
      return { sourceId: 'A', documentId: payload.document.documentId, url: payload.document.url,
        status: observing ? 'observed' : 'applied', ref: observing ? ref : null,
        nodes: observing ? [{ node_id: 71, label: 'Apple', parent_node_id: moved ? 92 : 1 },
          { node_id: 92, label: 'Fruits' }] : [], truncated: false, inputStopped: true,
        view: observing ? { active: true, rootScroller: null } : null };
    } });
  native.addTab({ tabId: 'A', text: 'CONTROLLED TEST DRAG PAGE' });
  const host = await startAssistantHost({ dataRoot: root, contextualTitles: false, skills: false,
    model: { provider: 'fixture-only', model: 'fixture' }, browserContext: native.browser,
    prepare(ctx) { ctx.inject(['llm'], child => { child.llm.registerAdapter(['fixture-only'], model); }); } });
  const carrier = inProcessCarrier(host), client = await createTestClient(carrier.transport, publishedClientModules());
  await waitFor(client.connection.generation, value => value !== undefined);
  native.browser.configureSessions({ createSession: () => client.sessions.create(), verifySession: async () => {} });
  const surface = await native.open(), state = await native.browser.state(surface.id), sid = state.sessionId!;
  const retained = client.sessions.retain(sid as Parameters<typeof client.sessions.retain>[0], { source: 'assistantView' });
  const binding = await retained.ready;
  t.after(async () => {
    retained.release(); await client.dispose(); await carrier.dispose(); await host.fiber.dispose(); await native.close();
    assert.equal(dirname(resolve(root)), resolve(base)); await rm(root, { recursive: true, force: true });
  });
  const events = () => binding.eventSource.getSnapshot().entries.map(row => row.event);
  const send = async (text: string, turn: number) => {
    const submission = binding.session.beginSubmission({ mode: 'queue', text, attachments: [] });
    await native.browser.bindPrompt(surface.id, sid, submission.requestId, state.selectionKey!);
    assert.equal((await binding.session.prompt([{ type: 'text', text }], 'queue', undefined, submission.requestId)).ok, true);
    await waitFor(binding.eventSource, () => events().some(event => event.type === 'turn/end' && event.data.turn === turn));
    await waitFor(binding.session, value => !value.running);
    const terminal = events().find(event => event.type === 'turn/end' && event.data.turn === turn);
    assert.equal(terminal?.type === 'turn/end' && terminal.data.reason.kind, 'completed');
  };
  model.queue.push({ name: 'browser_observe', args: { source_id: 'A' } },
    { name: 'browser_drag_and_drop', args: { source_id: 'A', ref, from_node_id: 71, to_node_id: 71 } },
    { name: 'browser_drag_and_drop', args: { source_id: 'A', ref, from_node_id: 71, to_node_id: 92 } },
    { name: 'browser_observe', args: { source_id: 'A' } });
  await send('把苹果拖到水果区，完成后检查页面。', 1);
  const actions = native.requests.filter(row => row.method === 'context/action');
  assert.deepEqual(actions.map(row => row.payload.query.operation), ['observe', 'drag', 'observe']);
  assert.deepEqual(actions[1]!.payload.query, { operation: 'drag', ref, nodeId: 71, toNodeId: 92 });
  const results = events().filter(event => event.type === 'tool/result');
  assert.equal(results.length, 4);
  assert.equal(results.filter(event => event.type === 'tool/result' && event.data.message.isError).length, 1);
  assert.ok(JSON.stringify(results.at(-1)).includes('parent_node_id'));
  assert.equal(moved, true, 'controlled state changes only on the one real Native transport dispatch');
  const before = native.requests.filter(row => row.method.startsWith('context/action')).length;
  const calls = model.calls.length;
  await send('现在只解释一下什么是书签。', 2);
  assert.equal(model.calls.length, calls + 1);
  assert.equal(native.requests.filter(row => row.method.startsWith('context/action')).length, before);
});
