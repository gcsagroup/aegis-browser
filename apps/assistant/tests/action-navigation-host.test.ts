import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ToolCallId, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm';
import { SessionId } from '@deepseek-ai/dsh-session/types';
import { APC_ANCHOR } from '../src/browser/actions.ts';
import { startAssistantHost } from '../src/host/host.ts';
import { createNativeFixture } from './support/native.ts';
import { createTestClient } from './support/client.ts';
import { FixtureModel, inProcessCarrier, publishedClientModules, waitFor } from './support/runtime.ts';

const reference = '12345678-1234-1234-1234-123456789abc';
const nextReference = 'abcd1234-1234-1234-1234-123456789abc';
const toolResult = (options: GenerateOptions) => {
  const message = options.messages.findLast(row => row.role === 'tool');
  assert.ok(message);
  return JSON.parse(message.content.filter(block => block.type === 'text').map(block => block.text).join('\n'));
};

test('an ordinary B turn can finish while the admitted A tool turn retains its original target', { timeout: 30_000 }, async t => {
  const waiting = Promise.withResolvers<void>(), continueA = Promise.withResolvers<void>(), filled = Promise.withResolvers<void>();
  const model = new class extends FixtureModel {
    override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
      const prompt = options.messages.findLast(message => message.source?.kind === 'user');
      const isA = prompt?.content.some(block => block.type === 'text' && block.text === '修改 A 页草稿');
      const toolReplies = options.messages.filter(message => message.role === 'tool').length;
      if (isA && toolReplies < 2) {
        const observed = toolReplies === 1;
        if (observed) {
          waiting.resolve();
          await continueA.promise;
          options.signal?.throwIfAborted();
        }
        yield { type: 'block-start', index: 0, blockType: 'tool-call' };
        yield { type: 'block-end', index: 0, block: { type: 'tool-call',
          id: ToolCallId(observed ? 'owned-fill' : 'owned-observe'),
          name: observed ? 'browser_action' : 'browser_observe',
          arguments: JSON.stringify(observed ? { source_id: 'A', operation: 'fill', ref: reference, node_id: 7, text: 'A only' }
            : { source_id: 'A' }) } };
        yield { type: 'finish', reason: { kind: 'tool-calls' } };
        return;
      }
      yield { type: 'block-start', index: 0, blockType: 'text' };
      yield { type: 'block-end', index: 0, block: { type: 'text', text: isA ? 'A FINISHED' : 'B CHAT FINISHED' } };
      yield { type: 'finish', reason: { kind: 'stop' } };
    }
  }();
  const base = fileURLToPath(new URL('../.artifacts/action-navigation-host/', import.meta.url));
  await mkdir(base, { recursive: true });
  const root = await mkdtemp(join(base, 'two-sessions-'));
  const native = createNativeFixture({ preauthorizedActions: true, actionReply: (method, payload) => {
    if (method === 'context/action-begin') return { accepted: true };
    if (method === 'context/action-end') return { inputStopped: true };
    assert.equal(method, 'context/action');
    assert.equal(payload.document.tabId, 'A');
    const identity = { sourceId: 'A', documentId: payload.document.documentId, url: payload.document.url };
    if (payload.query.operation === 'observe') return { ...identity, status: 'observed', ref: reference,
      nodes: [{ node_id: 7 }], truncated: false, inputStopped: true, view: { active: true, rootScroller: null } };
    assert.equal(payload.query.operation, 'fill');
    assert.equal(payload.query.text, 'A only');
    filled.resolve();
    return { ...identity, status: 'applied', ref: null, nodes: [], truncated: false, inputStopped: true, view: null };
  } });
  native.addTab({ tabId: 'A' });
  const host = await startAssistantHost({ dataRoot: root, browserContext: native.browser, contextualTitles: false, skills: false,
    model: { provider: 'fixture-only', model: 'fixture' },
    prepare(ctx) { ctx.inject(['llm'], child => { child.llm.registerAdapter(['fixture-only'], model); }); } });
  const carrier = inProcessCarrier(host), client = await createTestClient(carrier.transport, publishedClientModules());
  const releases = new Set<() => void>();
  t.after(async () => {
    continueA.resolve();
    for (const release of releases) release();
    await client.dispose(); await carrier.dispose(); await host.fiber.dispose(); await native.close();
    assert.equal(dirname(resolve(root)), resolve(base)); await rm(root, { recursive: true, force: true });
  });
  await waitFor(client.connection.generation, value => value !== undefined);
  native.browser.configureSessions({ createSession: () => client.sessions.create(), verifySession: async () => {} });
  const surface = await native.open();
  const retainCurrent = async () => {
    const state = await native.browser.state(surface.id);
    assert.ok(state.sessionId && state.selectionKey);
    const retained = client.sessions.retain(state.sessionId as Parameters<typeof client.sessions.retain>[0], { source: 'assistantView' });
    const release = () => { if (releases.delete(release)) retained.release(); };
    releases.add(release);
    const binding = await retained.ready;
    const send = async (text: string) => {
      const submission = binding.session.beginSubmission({ mode: 'queue', text, attachments: [] });
      await native.browser.bindPrompt(surface.id, state.sessionId!, submission.requestId, state.selectionKey!);
      assert.equal((await binding.session.prompt([{ type: 'text', text }], 'queue', undefined, submission.requestId)).ok, true);
      return submission.requestId;
    };
    const completed = () => waitFor(binding.eventSource, snapshot => snapshot.entries.some(row =>
      row.event.type === 'turn/end' && row.event.data.reason.kind === 'completed'));
    return { state, send, release, completed };
  };
  const a = await retainCurrent();
  const aRequest = await a.send('修改 A 页草稿');
  await waiting.promise;
  a.release();
  native.addTab({ tabId: 'B', activate: true });
  const b = await retainCurrent();
  assert.notEqual(b.state.sessionId, a.state.sessionId);
  await b.send('普通问答');
  await b.completed();
  const operations = () => native.requests.filter(row => row.method === 'context/action');
  assert.deepEqual(operations().map(row => row.payload.query.operation), ['observe']);
  continueA.resolve();
  await filled.promise;
  assert.equal((await native.browser.state(surface.id)).activeTabId, 'B');
  native.activate('A');
  const restoredA = await retainCurrent();
  assert.equal(restoredA.state.sessionId, a.state.sessionId);
  await restoredA.completed();
  assert.deepEqual(operations().map(row => [row.payload.sessionId, row.payload.requestId, row.payload.document.tabId, row.payload.query.operation]),
    [[a.state.sessionId, aRequest, 'A', 'observe'], [a.state.sessionId, aRequest, 'A', 'fill']]);
});

/** Controlled decisions test the actual DSH continuation boundary, not Gemma quality. */
const directDestination = 'https://example.test/next';

test('a clicked background tab can supply a value to the original page within one DSH request', { timeout: 30_000 }, async t => {
  const base = fileURLToPath(new URL('../.artifacts/action-navigation-host/', import.meta.url));
  await mkdir(base, { recursive: true });
  const root = await mkdtemp(join(base, 'click-roundtrip-'));
  const backgroundId = 'opened-by-click';
  const childValue = 'TAB-7SCH-4KQZ';
  const rootAfterChild = '22345678-1234-1234-1234-123456789abc';
  let field = '';
  let verified = false;
  let clickedOriginal = false;
  let childObserved = false;
  let destination: string | undefined;
  let valueFromObservation: string | undefined;
  const native = createNativeFixture({
    actionsVersion: 22, preauthorizedActions: true,
    actionReply(method, payload) {
      if (method === 'context/action-begin') return { accepted: true };
      if (method === 'context/action-end') return { inputStopped: true };
      assert.equal(method, 'context/action');
      const { tabId: sourceId, documentId, url } = payload.document;
      const envelope = { sourceId, documentId, url, truncated: false, inputStopped: true };
      const query = payload.query;
      if (query.operation === 'observe') {
        if (sourceId === backgroundId) {
          childObserved = true;
          return { ...envelope, status: 'observed', ref: reference,
            nodes: [{ node_id: 9, text: childValue }], view: { active: false, rootScroller: null } };
        }
        assert.equal(sourceId, 'A', 'never operate the same-URL decoy');
        return { ...envelope, status: 'observed', ref: childObserved ? rootAfterChild : reference,
          nodes: [{ node_id: 7, form_control_type: 10, field_value: field }, { node_id: 8 }, { node_id: 10 }],
          view: { active: true, rootScroller: null } };
      }
      assert.equal(sourceId, 'A');
      const applied = { ...envelope, status: 'applied', ref: null, nodes: [], view: null };
      if (query.operation === 'click' && query.nodeId === 10) {
        assert.equal(clickedOriginal, false);
        clickedOriginal = true;
        native.addTab({
          tabId: backgroundId, url: directDestination,
          creation: { kind: 'assistant-task', userInitiated: false, sourceTabId: 'A', sourceSessionId: payload.sessionId },
        });
        return { ...applied, createdTabId: backgroundId, createdTabUrl: directDestination };
      }
      assert.equal(query.ref, rootAfterChild, 'the old root observation must not be used');
      if (query.operation === 'fill') {
        assert.equal(query.nodeId, 7);
        field = query.text;
      } else {
        assert.equal(query.operation, 'click');
        assert.equal(query.nodeId, 8);
        verified = field === childValue;
      }
      return applied;
    },
  });
  native.addTab({ tabId: 'A' });
  native.addTab({ tabId: 'same-url-decoy', url: directDestination, text: 'NO-TOKEN' });

  const model = new class extends FixtureModel {
    override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
      const step = options.messages.filter(message => message.role === 'tool').length;
      if (step === 2) {
        const result = toolResult(options);
        assert.equal(result.documentObservationRequired, true);
        assert.equal(result.createdTabUrl, directDestination);
        destination = result.createdTabId;
      }
      if (step === 3) {
        const result = toolResult(options);
        assert.equal(result.view.active, false);
        valueFromObservation = result.nodes[0].text;
      }
      if (step === 6) assert.equal(toolResult(options).nodes[0].field_value, childValue);
      const actions = [
        ['browser_observe', { source_id: 'A' }],
        ['browser_action', { source_id: 'A', operation: 'click', node_id: 10, ref: reference }],
        ['browser_observe', { source_id: destination }],
        ['browser_observe', { source_id: 'A' }],
        ['browser_action', { source_id: 'A', operation: 'fill', node_id: 7, ref: rootAfterChild, text: valueFromObservation }],
        ['browser_observe', { source_id: 'A' }],
        ['browser_action', { source_id: 'A', operation: 'click', node_id: 8, ref: rootAfterChild }],
      ] as const;
      const action = actions[step];
      if (!action) {
        yield { type: 'block-start', index: 0, blockType: 'text' };
        yield { type: 'block-end', index: 0, block: { type: 'text', text: 'Verified on the original page' } };
        yield { type: 'finish', reason: { kind: 'stop' } };
        return;
      }
      yield { type: 'block-start', index: 0, blockType: 'tool-call' };
      yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: ToolCallId(`roundtrip-${step}`),
        name: action[0], arguments: JSON.stringify(action[1]) } };
      yield { type: 'finish', reason: { kind: 'tool-calls' } };
    }
  }();
  const host = await startAssistantHost({
    dataRoot: root, browserContext: native.browser, contextualTitles: false, skills: false,
    model: { provider: 'fixture-only', model: 'fixture' },
    prepare(ctx) { ctx.inject(['llm'], child => { child.llm.registerAdapter(['fixture-only'], model); }); },
  });
  const carrier = inProcessCarrier(host);
  const client = await createTestClient(carrier.transport, publishedClientModules());
  t.after(async () => {
    await client.dispose(); await carrier.dispose(); await host.fiber.dispose(); await native.close();
    assert.equal(dirname(resolve(root)), resolve(base)); await rm(root, { recursive: true, force: true });
  });
  await waitFor(client.connection.generation, value => value !== undefined);
  native.browser.configureSessions({ createSession: () => client.sessions.create(), verifySession: async () => {} });
  const surface = await native.open();
  const state = await native.browser.state(surface.id);
  assert.ok(state.sessionId && state.selectionKey);
  const session = client.sessions.retain(SessionId(state.sessionId), { source: 'assistantView' });
  t.after(() => session.release());
  const binding = await session.ready;
  const text = '从链接新开的标签获取值，在原页面填写并验证。';
  const submission = binding.session.beginSubmission({ mode: 'queue', text, attachments: [] });
  await native.browser.bindPrompt(surface.id, state.sessionId, submission.requestId, state.selectionKey);
  assert.equal((await binding.session.prompt([{ type: 'text', text }], 'queue', undefined, submission.requestId)).ok, true);
  const settled = await waitFor(binding.eventSource, snapshot => snapshot.entries.some(row => row.event.type === 'turn/end'));
  const turnEnd = settled.entries.find(row => row.event.type === 'turn/end')?.event;
  assert.ok(turnEnd?.type === 'turn/end');
  assert.equal(turnEnd.data.reason.kind, 'completed');
  assert.equal(verified, true);
  const actions = native.requests.filter(row => row.method === 'context/action');
  assert.deepEqual(actions.map(row => [row.payload.requestId, row.payload.document.tabId, row.payload.query.operation]),
    [['A', 'observe'], ['A', 'click'], [backgroundId, 'observe'], ['A', 'observe'],
      ['A', 'fill'], ['A', 'observe'], ['A', 'click']].map(([tab, operation]) => [submission.requestId, tab, operation]));
  const after = await native.browser.state(surface.id);
  assert.equal(after.activeTabId, 'A');
  assert.deepEqual(after.sharedTabs.map(tab => tab.tabId), ['A', backgroundId]);
  const stopIndex = native.requests.findIndex(row => row.method === 'context/action-end' && row.payload.requestId === submission.requestId);
  const shareIndex = native.requests.findIndex(row => row.method === 'context/pins' && row.payload.tabIds.includes(backgroundId));
  assert.ok(stopIndex >= 0 && shareIndex > stopIndex, 'automatic sharing follows the task input stop');
});

test('the original DSH request can open and fill only its own background tab', { timeout: 30_000 }, async t => {
  const planned = [
    ['browser_open_tab', { source_id: 'A', url: directDestination }],
    ['browser_observe', { source_id: 'A' }],
    ['browser_open_tab', { source_id: 'A', url: directDestination }],
    ['browser_observe', { source_id: 'unrelated' }],
    ['browser_observe', { source_id: 'work-tab' }],
    ['browser_action', { source_id: 'work-tab', operation: 'fill', ref: reference, node_id: 7, text: 'work only' }],
    ['browser_observe', { source_id: 'A' }],
  ] as const;
  const model = new class extends FixtureModel {
    override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
      const step = options.messages.filter(message => message.role === 'tool').length;
      assert.equal(options.tools?.some(tool => tool.name === 'browser_open_tab'), true, 'runtime support determines discovery; the first unobserved call still must fail before Native');
      if (step === 3) assert.equal(toolResult(options).createdTabId, 'work-tab');
      if (step === 5) assert.equal(toolResult(options).view.active, false);
      if (step === 6) assert.equal(toolResult(options).status, 'applied');
      if (step < planned.length) {
        const [name, args] = planned[step]!;
        yield { type: 'block-start', index: 0, blockType: 'tool-call' };
        yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: ToolCallId(`work-${step}`), name, arguments: JSON.stringify(args) } };
        yield { type: 'finish', reason: { kind: 'tool-calls' } };
        return;
      }
      yield { type: 'block-start', index: 0, blockType: 'text' };
      yield { type: 'block-end', index: 0, block: { type: 'text', text: 'WORK TAB FINISHED' } };
      yield { type: 'finish', reason: { kind: 'stop' } };
    }
  }();
  const base = fileURLToPath(new URL('../.artifacts/action-navigation-host/', import.meta.url));
  await mkdir(base, { recursive: true });
  const root = await mkdtemp(join(base, 'task-work-tab-'));
  let observedA = false, actualOpens = 0;
  const native = createNativeFixture({ actionsVersion: 18, preauthorizedActions: true, actionReply: (method, payload) => {
    if (method === 'context/action-begin') return { accepted: true };
    if (method === 'context/action-end') return { inputStopped: true };
    assert.equal(method, 'context/action');
    const { tabId: sourceId, documentId, url } = payload.document;
    const identity = { sourceId, documentId, url, truncated: false, inputStopped: true };
    assert.ok(sourceId === 'A' || sourceId === 'work-tab');
    if (payload.query.operation === 'open-tab') {
      assert.equal(sourceId, 'A'); assert.equal(payload.query.url, directDestination);
      if (!observedA) throw new Error('observation-required');
      actualOpens++;
      native.addTab({ tabId: 'work-tab', url: directDestination, text: 'WORK-TAB-BODY',
        creation: { kind: 'assistant-task', userInitiated: false, sourceTabId: 'A', sourceSessionId: payload.sessionId } });
      return { ...identity, status: 'applied', createdTabId: 'work-tab', ref: null, nodes: [], view: null };
    }
    if (payload.query.operation === 'observe') {
      if (sourceId === 'A') observedA = true;
      return { ...identity, status: 'observed', ref: reference,
        nodes: [{ node_id: 7 }], view: { active: sourceId === 'A', rootScroller: null } };
    }
    assert.equal(payload.query.operation, 'fill'); assert.equal(sourceId, 'work-tab');
    assert.equal(payload.query.text, 'work only');
    return { ...identity, status: 'applied', ref: null, nodes: [], view: null };
  } });
  native.addTab({ tabId: 'A' });
  native.addTab({ tabId: 'unrelated', url: directDestination, text: 'NOT-A-TASK-TAB' });
  const host = await startAssistantHost({ dataRoot: root, browserContext: native.browser, contextualTitles: false, skills: false,
    model: { provider: 'fixture-only', model: 'fixture' },
    prepare(ctx) { ctx.inject(['llm'], child => { child.llm.registerAdapter(['fixture-only'], model); }); } });
  const carrier = inProcessCarrier(host), client = await createTestClient(carrier.transport, publishedClientModules());
  t.after(async () => {
    await client.dispose(); await carrier.dispose(); await host.fiber.dispose(); await native.close();
    assert.equal(dirname(resolve(root)), resolve(base)); await rm(root, { recursive: true, force: true });
  });
  await waitFor(client.connection.generation, value => value !== undefined);
  native.browser.configureSessions({ createSession: () => client.sessions.create(), verifySession: async () => {} });
  const surface = await native.open(), state = await native.browser.state(surface.id);
  assert.ok(state.sessionId && state.selectionKey);
  const sessionId = SessionId(state.sessionId);
  const retained = client.sessions.retain(sessionId, { source: 'assistantView' });
  t.after(() => retained.release());
  const binding = await retained.ready;
  const text = '打开任务资料页，在后台填写草稿后检查原页。';
  const submission = binding.session.beginSubmission({ mode: 'queue', text, attachments: [] });
  await native.browser.bindPrompt(surface.id, state.sessionId, submission.requestId, state.selectionKey);
  assert.equal((await binding.session.prompt([{ type: 'text', text }], 'queue', undefined, submission.requestId)).ok, true);
  await waitFor(binding.eventSource, snapshot => snapshot.entries.some(row => row.event.type === 'turn/end' && row.event.data.reason.kind === 'completed'));
  const operations = native.requests.filter(row => row.method === 'context/action');
  assert.deepEqual(operations.map(row => [row.payload.requestId, row.payload.document.tabId, row.payload.query.operation]),
    [['A', 'observe'], ['A', 'open-tab'], ['work-tab', 'observe'], ['work-tab', 'fill'], ['A', 'observe']].map(([id, action]) => [submission.requestId, id, action]));
  assert.equal(actualOpens, 1);
  const visible = await native.browser.state(surface.id);
  assert.equal(visible.activeTabId, 'A');
  assert.deepEqual(visible.sharedTabs.map(tab => tab.tabId), ['A', 'work-tab']);
  const stopIndex = native.requests.findIndex(row => row.method === 'context/action-end' && row.payload.requestId === submission.requestId);
  const shareIndex = native.requests.findIndex(row => row.method === 'context/pins' && row.payload.tabIds.includes('work-tab'));
  assert.ok(stopIndex >= 0 && shareIndex > stopIndex, 'automatic sharing follows the task input stop');
  assert.ok(visible.tabs.some(tab => tab.tabId === 'work-tab'));
  assert.equal(await native.browser.resolveCreatedActionDocument({ sessionId, requestId: submission.requestId,
    signal: new AbortController().signal }, 'work-tab'), undefined);
});

const navigationKinds = [
  'new-document', 'new-document-revoked', 'same-document', 'late-same-document', 'background-same-document',
  'explicit-background', 'reload-background', 'history-background',
] as const;
type NavigationKind = typeof navigationKinds[number];
const clickedNewDocument = (kind: NavigationKind) => kind === 'new-document' || kind === 'new-document-revoked';
const replacesDocument = (kind: NavigationKind) =>
  clickedNewDocument(kind) || kind === 'explicit-background' || kind === 'reload-background';
const directNavigations: Partial<Record<NavigationKind, {
  name: string; query: { operation: string; url?: string; delta?: number };
}>> = {
  'explicit-background': { name: 'browser_navigate', query: { operation: 'navigate', url: directDestination } },
  'reload-background': { name: 'browser_reload_tab', query: { operation: 'reload' } },
  'history-background': { name: 'browser_traverse_history', query: { operation: 'traverse-history', delta: -2 } },
};
class NavigationModel extends FixtureModel {
  constructor(readonly kind: NavigationKind, readonly lateChange: () => void) { super(); }
  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.calls.push(options);
    const generation = this.calls.length;
    const direct = directNavigations[this.kind];
    if (this.kind === 'new-document') assert.equal(options.tools?.some(tool => tool.name === 'browser_navigate'), false);
    if (this.kind === 'explicit-background')
      assert.equal(options.tools?.some(tool => tool.name === 'browser_open_tab'), false);
    if (this.kind === 'new-document' || this.kind === 'explicit-background')
      assert.equal(options.tools?.some(tool => tool.name === 'browser_reload_tab'), false);
    const late = this.kind === 'late-same-document';
    const internalObservation = this.kind === 'reload-background' || this.kind === 'history-background';
    const initialMutation = internalObservation ? 1 : 2;
    const freshObservation = late ? 4 : initialMutation + 1;
    const recoveryNotice = '先用 browser_observe 重新观察目标标签';
    if (!internalObservation) {
      const runtimeContext = options.messages.findLast(message => String(message.source?.kind) === 'runtime-context');
      const context = JSON.stringify(runtimeContext?.content ?? []);
      assert.equal(context.includes(recoveryNotice), generation === freshObservation && this.kind !== 'new-document');
      if (generation === freshObservation && this.kind === 'new-document') {
        assert.ok(context.includes(nextReference) && context.includes('NEXT-TARGET'));
        assert.ok(!context.includes('OFFSCREEN-TARGET'));
        assert.ok(!context.includes('click_target_node_id') && !context.includes('ALIASED-CONTROL'));
      }
    }
    if (generation === freshObservation) {
      if (!late) {
        const receipt = toolResult(options);
        assert.equal(receipt.status, 'document-changed');
        assert.equal(receipt.changeKind, replacesDocument(this.kind) ? 'new-document' : 'same-document');
        if (!direct) {
          assert.equal(receipt.documentObservationRequired, true);
          assert.equal(Object.hasOwn(receipt, 'ref'), false);
        }
      }
      assert.ok(JSON.stringify(options.messages).includes('NEW-DOC-BODY'));
      for (const name of ['browser_navigate', 'browser_open_tab']) {
        const supported = name === 'browser_navigate' ? !clickedNewDocument(this.kind)
          : !clickedNewDocument(this.kind) && this.kind !== 'explicit-background';
        assert.equal(options.tools?.some(tool => tool.name === name), supported, name);
      }
      if (internalObservation) assert.ok(options.tools?.some(tool => tool.name === direct?.name));
    }
    if (late && generation === 3) this.lateChange(); // The model already received the old step context.
    if (generation <= freshObservation) {
      const followsNavigation = this.kind === 'new-document' && generation === freshObservation;
      const mutation = generation === initialMutation || late && generation === 3;
      const name = mutation || followsNavigation ? direct?.name ?? 'browser_action' : 'browser_observe';
      assert.ok(options.tools?.some(tool => tool.name === name));
      const args = followsNavigation ? { source_id: 'A', operation: 'click', ref: nextReference, node_id: 8 } : mutation
        ? direct ? { source_id: 'A', ...direct.query.url ? { url: direct.query.url } : {},
          ...direct.query.delta !== undefined ? { delta: direct.query.delta } : {} }
        : { source_id: 'A', operation: !clickedNewDocument(this.kind) && generation === 2 ? 'fill' : 'click',
          ref: reference, node_id: 7, ...!clickedNewDocument(this.kind) && generation === 2 ? { text: 'Grid' } : {} }
        : { source_id: 'A' };
      yield { type: 'block-start', index: 0, blockType: 'tool-call' };
      yield { type: 'block-end', index: 0, block: { type: 'tool-call',
        id: ToolCallId(`navigation-${generation}`), name, arguments: JSON.stringify(args) } };
      yield { type: 'finish', reason: { kind: 'tool-calls' } };
      return;
    }
    assert.equal(toolResult(options).documentId, replacesDocument(this.kind) ? 'document-next' : 'document-A');
    yield { type: 'block-start', index: 0, blockType: 'text' };
    yield { type: 'block-end', index: 0, block: { type: 'text', text: 'CONTROLLED NEXT DOCUMENT READ' } };
    yield { type: 'finish', reason: { kind: 'stop' } };
  }
}

for (const kind of navigationKinds)
test(`${kind} navigation refreshes authorized facts in the original DSH turn`, { timeout: 30000 }, async t => {
  const base = fileURLToPath(new URL('../.artifacts/action-navigation-host/', import.meta.url));
  await mkdir(base, { recursive: true });
  const root = await mkdtemp(join(base, 'profile-'));
  let navigate = () => {}, lateChange = () => {}, mutations = 0;
  const revoked = kind === 'new-document-revoked';
  const observeEntered = Promise.withResolvers<void>(), releaseObservation = Promise.withResolvers<void>();
  t.after(() => releaseObservation.resolve());
  const direct = directNavigations[kind];
  const background = !!direct || kind === 'background-same-document';
  const operation = direct?.query.operation ?? (clickedNewDocument(kind) ? 'click' : 'fill');
  const beginTargets: string[] = [];
  const model = new NavigationModel(kind, () => lateChange());
  const native: ReturnType<typeof createNativeFixture> = createNativeFixture({ preauthorizedActions: true,
    ...clickedNewDocument(kind) ? { actionsVersion: 16 } : kind === 'explicit-background' ? { actionsVersion: 17 } : {},
    pageReply: () => { throw new Error('not a page-range reading test'); },
    actionReply: async (method, payload) => {
      const context = [...native.contexts.values()].find(row => row.contextId === payload.contextId);
      assert.ok(context);
      if (method === 'context/action-begin') {
        assert.ok(context.activeTabId);
        beginTargets.push(context.activeTabId);
        return { accepted: true };
      }
      if (method === 'context/action-end') return { inputStopped: true };
      assert.equal(method, 'context/action');
      const query = payload.query, document = payload.document;
      const identity = { sourceId: 'A', documentId: document.documentId, url: document.url };
      if (query.operation === 'observe') {
        const active = context.activeTabId === 'A';
        if (background && mutations === 0) native.activate('B');
        if (clickedNewDocument(kind) && document.documentId === 'document-next') {
          if (revoked) {
            observeEntered.resolve();
            await releaseObservation.promise;
          }
          const link = (node_id: number, label: string, in_viewport: boolean) => ({
            node_id, label, kind: APC_ANCHOR, click_target_node_id: node_id, in_viewport,
          });
          return { ...identity, status: 'observed', ref: nextReference,
            nodes: [link(8, 'NEXT-TARGET', true), link(9, 'OFFSCREEN-TARGET', false),
              { node_id: 10, label: 'ALIASED-CONTROL', in_viewport: true, form_control_type: 23, click_target_node_id: 8 }],
            truncated: false, inputStopped: true, view: { active, rootScroller: null } };
        }
        return { ...identity, status: 'observed', ref: reference,
          nodes: [{ node_id: 7 }], truncated: false, inputStopped: true, view: { active, rootScroller: null } };
      }
      if (kind === 'new-document' && document.documentId === 'document-next') {
        assert.equal(query.operation, 'click');
        assert.equal(query.ref, nextReference);
        assert.equal(query.nodeId, 8);
        return { ...identity, status: 'applied', ref: null, nodes: [], truncated: false, inputStopped: true, view: null };
      }
      if (background) assert.equal(context.activeTabId, 'B');
      assert.equal(query.operation, operation);
      if (direct) assert.deepEqual(query, direct.query);
      else { assert.equal(query.ref, reference); assert.equal(query.nodeId, 7); }
      assert.equal(++mutations, 1, 'never replay the navigation action');
      if (kind !== 'late-same-document') navigate();
      // Existing result contract: the action settled and the document changed.
      // Native generation/ACK of this fact requires its own Renderer regression.
      return { ...identity, status: kind === 'late-same-document' ? 'applied' : 'document-changed',
        ...kind !== 'late-same-document' ? { changeKind: replacesDocument(kind) ? 'new-document' : 'same-document' } : {}, ref: null, nodes: [],
        truncated: false, inputStopped: true, view: null };
    } });
  native.addTab({ tabId: 'A', text: 'ORIGINAL-DOC-BODY' });
  const newUrl = kind === 'reload-background' ? 'https://example.test/A'
    : replacesDocument(kind) ? directDestination : 'https://example.test/A?q=Grid';
  navigate = () => native.navigate('A', { documentId: replacesDocument(kind) ? 'document-next' : 'document-A', url: newUrl, text: 'NEW-DOC-BODY' });
  const host = await startAssistantHost({ dataRoot: root, browserContext: native.browser, contextualTitles: false, skills: false,
    model: { provider: 'fixture-only', model: 'fixture' },
    prepare(ctx) { ctx.inject(['llm'], child => { child.llm.registerAdapter(['fixture-only'], model); }); } });
  const carrier = inProcessCarrier(host), client = await createTestClient(carrier.transport, publishedClientModules());
  await waitFor(client.connection.generation, value => value !== undefined);
  native.browser.configureSessions({ createSession: () => client.sessions.create(), verifySession: async () => {} });
  const visibleSession = background ? await client.sessions.create() : undefined;
  if (visibleSession) native.addTab({ tabId: 'B', url: 'https://example.test/A',
    text: 'UNRELATED-VISIBLE-B', bindingSessionId: visibleSession });
  const surface = await native.open(), state = await native.browser.state(surface.id), sid = state.sessionId!;
  const retained = client.sessions.retain(sid as Parameters<typeof client.sessions.retain>[0], { source: 'assistantView' });
  const binding = await retained.ready;
  t.after(async () => {
    retained.release(); await client.dispose(); await carrier.dispose(); await host.fiber.dispose(); await native.close();
    assert.equal(dirname(resolve(root)), resolve(base)); await rm(root, { recursive: true, force: true });
  });
  const prompt = kind === 'reload-background' ? '刷新页面后读取内容。'
    : kind === 'history-background' ? '后退两页后读取内容。' : '打开下一页，读取里面的内容。';
  const submission = binding.session.beginSubmission({ mode: 'queue', text: prompt, attachments: [] });
  lateChange = () => {
    navigate();
    for (const phase of ['pending', 'ready']) {
      const context = [...native.contexts.values()].find(row => row.contextId === surface.contextId)!;
      const data = Buffer.from(JSON.stringify({ version: 2, kind: 'event', method: 'context/action-context-changed', payload: {
        contextId: surface.contextId, revision: context.revision, sessionId: sid, requestId: submission.requestId,
        sourceId: 'A', changeKind: 'same-document', permissionRevision: 1,
        oldDocument: state.document, newDocument: { ...state.document, url: newUrl }, phase,
      } }));
      const frame = Buffer.alloc(data.length + 4); frame.writeUInt32LE(data.length); data.copy(frame, 4); native.input.write(frame);
    }
  };
  await native.browser.bindPrompt(surface.id, sid, submission.requestId, state.selectionKey!);
  assert.equal((await binding.session.prompt([{ type: 'text', text: prompt }], 'queue', undefined, submission.requestId)).ok, true);
  if (revoked) {
    await observeEntered.promise;
    try {
      assert.equal((await native.browser.actionPermission(surface.id, sid, 'revoke')).allowed, false);
      // The real broker interrupts this exact live Native owner on revocation.
      // The fixture permission RPC alone only changes its permission fields.
      native.interruptActions(surface.contextId, sid, submission.requestId);
    } finally {
      releaseObservation.resolve();
    }
  }
  const events = () => binding.eventSource.getSnapshot().entries.map(row => row.event);
  await waitFor(binding.eventSource, () => events().some(event => event.type === 'turn/end' && event.data.turn === 1));
  await waitFor(binding.session, value => !value.running);
  const terminal = events().find(event => event.type === 'turn/end' && event.data.turn === 1);
  const publishedNext = events().some(event => event.type === 'user/message'
    && String(event.data.source.kind) === 'runtime-context'
    && event.data.content.some(block => block.type === 'text' && block.text.includes(nextReference) && block.text.includes('NEXT-TARGET')));
  if (revoked) {
    assert.equal(terminal?.type === 'turn/end' && terminal.data.reason.kind, 'aborted');
    assert.equal(model.calls.length, 2);
    assert.equal(publishedNext, false);
    assert.equal(mutations, 1);
    assert.deepEqual(native.requests.filter(row => row.method === 'context/action')
      .map(row => [row.payload.query.operation, row.payload.document.documentId]),
      [['observe', 'document-A'], ['click', 'document-A'], ['observe', 'document-next']]);
    return;
  }
  if (kind === 'new-document') assert.equal(publishedNext, true);
  assert.equal(terminal?.type === 'turn/end' && terminal.data.reason.kind, 'completed', JSON.stringify({ terminal, beginTargets }));
  const internalObservation = kind === 'reload-background' || kind === 'history-background';
  assert.equal(model.calls.length, kind === 'late-same-document' ? 5 : internalObservation ? 3 : 4);
  assert.equal(mutations, 1);
  const operations = native.requests.filter(row => row.method === 'context/action');
  assert.deepEqual(operations.map(row => row.payload.query.operation),
    kind === 'new-document' ? ['observe', operation, 'observe', 'click', 'observe'] : ['observe', operation, 'observe']);
  assert.deepEqual(operations.map(row => row.payload.document.documentId),
    ['document-A', 'document-A', replacesDocument(kind) ? 'document-next' : 'document-A', ...kind === 'new-document' ? ['document-next', 'document-next'] : []]);
  assert.ok(operations[2]!.payload.revision > operations[1]!.payload.revision, 'read grant genuinely advances');
  assert.equal(operations[2]!.payload.permissionRevision, operations[1]!.payload.permissionRevision, 'user consent is never regenerated');
  for (const operation of operations) {
    assert.equal(operation.payload.sessionId, sid);
    assert.equal(operation.payload.requestId, submission.requestId);
  }
  if (background) {
    assert.notEqual(visibleSession, sid);
    assert.deepEqual(beginTargets, ['A', 'B']);
    const begins = native.requests.filter(row => row.method === 'context/action-begin');
    assert.equal(begins.length, 2);
    for (const { payload } of begins) {
      assert.equal(payload.sessionId, sid);
      assert.equal(payload.requestId, submission.requestId);
      assert.equal(payload.permissionRevision, 1);
    }
    assert.ok(begins[1]!.payload.revision > begins[0]!.payload.revision);
    assert.ok(operations.every(row => row.payload.document.tabId === 'A'));
    const visible = await native.browser.state(surface.id);
    assert.equal(visible.activeTabId, 'B');
    assert.equal(visible.sessionId, visibleSession);
    assert.ok(!JSON.stringify(model.calls.at(-1)?.messages).includes('UNRELATED-VISIBLE-B'));
  }
  assert.equal(events().filter(event => event.type === 'user/message' && event.data.source.kind === 'user').length, 1);
  assert.equal(events().filter(event => event.type === 'turn/start').length, 1);
});

for (const actionsVersion of [9, 10, 11, 12, 13, 14])
test(`Native v${actionsVersion} refuses CU while ordinary shared-page chat and reading still complete`, { timeout: 30000 }, async t => {
  const base = fileURLToPath(new URL('../.artifacts/action-navigation-host/', import.meta.url));
  await mkdir(base, { recursive: true });
  const root = await mkdtemp(join(base, `legacy-v${actionsVersion}-`)), model = new FixtureModel();
  const native = createNativeFixture({ actionsVersion, preauthorizedActions: true,
    pageReply: () => { throw new Error('this ordinary answer does not invoke read_page'); },
    actionReply: () => { throw new Error('legacy Native must never receive an action'); } });
  native.addTab({ tabId: 'A', text: 'AUTHORIZED LEGACY READING BODY' });
  const host = await startAssistantHost({ dataRoot: root, browserContext: native.browser, contextualTitles: false, skills: false,
    model: { provider: 'fixture-only', model: 'fixture' },
    prepare(ctx) { ctx.inject(['llm'], child => { child.llm.registerAdapter(['fixture-only'], model); }); } });
  const carrier = inProcessCarrier(host), client = await createTestClient(carrier.transport, publishedClientModules());
  await waitFor(client.connection.generation, value => value !== undefined);
  native.browser.configureSessions({ createSession: () => client.sessions.create(), verifySession: async () => {} });
  const surface = await native.open(), state = await native.browser.state(surface.id), sid = state.sessionId!;
  const retained = client.sessions.retain(sid as Parameters<typeof client.sessions.retain>[0], { source: 'assistantView' }), binding = await retained.ready;
  t.after(async () => {
    retained.release(); await client.dispose(); await carrier.dispose(); await host.fiber.dispose(); await native.close();
    assert.equal(dirname(resolve(root)), resolve(base)); await rm(root, { recursive: true, force: true });
  });
  const text = '请根据已经共享的文字解释阅读资料。';
  const submission = binding.session.beginSubmission({ mode: 'queue', text, attachments: [] });
  await native.browser.bindPrompt(surface.id, sid, submission.requestId, state.selectionKey!);
  assert.equal((await binding.session.prompt([{ type: 'text', text }], 'queue', undefined, submission.requestId)).ok, true);
  const events = () => binding.eventSource.getSnapshot().entries.map(row => row.event);
  await waitFor(binding.eventSource, () => events().some(event => event.type === 'turn/end' && event.data.turn === 1));
  await waitFor(binding.session, value => !value.running);
  const terminal = events().find(event => event.type === 'turn/end' && event.data.turn === 1);
  assert.equal(terminal?.type === 'turn/end' && terminal.data.reason.kind, 'completed');
  assert.equal(model.calls.length, 1); assert.ok(JSON.stringify(model.calls[0]!.messages).includes('AUTHORIZED LEGACY READING BODY'));
  assert.ok(model.calls[0]!.tools?.some(tool => tool.name === 'read_page'));
  assert.equal(model.calls[0]!.tools?.some(tool => ['browser_observe', 'browser_action', 'browser_select_option', 'browser_switch_tab', 'browser_drag_and_drop'].includes(tool.name)), false);
  assert.ok(native.requests.some(row => row.method === 'context/read'));
  assert.equal(native.requests.some(row => row.method.startsWith('context/action')), false);
});
