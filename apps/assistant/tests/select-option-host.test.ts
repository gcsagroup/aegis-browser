import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { ToolCallId, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm';
import { startAssistantHost } from '../src/host/host.ts';
import { createNativeFixture } from './support/native.ts';
import { createTestClient } from './support/client.ts';
import { FixtureModel, inProcessCarrier, publishedClientModules, waitFor } from './support/runtime.ts';

class SelectModel extends FixtureModel {
  actions: { name: string; args: object }[] = [];
  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.calls.push(options);
    const action = this.actions.shift();
    if (action) {
      assert.ok(options.tools?.some(tool => tool.name === action.name), `missing ${action.name}`);
      yield { type: 'block-start', index: 0, blockType: 'tool-call' };
      yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: ToolCallId(`select-${this.calls.length}`), name: action.name, arguments: JSON.stringify(action.args) } };
      yield { type: 'finish', reason: { kind: 'tool-calls' } }; return;
    }
    yield { type: 'block-start', index: 0, blockType: 'text' };
    yield { type: 'block-end', index: 0, block: { type: 'text', text: 'CONTROLLED RESULT' } };
    yield { type: 'finish', reason: { kind: 'stop' } };
  }
}

test('select tool preserves empty value, delivers results, corrects old refs without replay and owns cancellation', { timeout: 30000 }, async t => {
  const base = fileURLToPath(new URL('../.artifacts/select-host/', import.meta.url)); await mkdir(base, { recursive: true });
  const root = await mkdtemp(join(base, 'profile-')), model = new SelectModel();
  const ref = '12345678-1234-1234-1234-123456789abc';
  let valid = false, selected = 'initial', applied = 0;
  let unknownNext = false;
  let unavailableReadback = false;
  let holdReadback = false;
  let readbackGate: ReturnType<ReturnType<typeof createNativeFixture>['pauseNextRead']> | undefined;
  let pending: ReturnType<typeof Promise.withResolvers<unknown>> | undefined;
  const readbackText = 'Recovered exact shared document after unknown select';
  const native = createNativeFixture({ preauthorizedActions: true, pageReply: payload => ({ text: payload.query.kind==='read'?readbackText:'',
    page: { contentVersion: 'd'.repeat(64), totalBytes: readbackText.length, scanTruncated: false, offset: 0,
      endOffset: readbackText.length, nextOffset: null, nextSectionIndex: null, text: payload.query.kind==='read'?readbackText:'',
      matchCount: payload.query.kind==='find'?1:0, matches: payload.query.kind==='find'?[{offset:0,text:readbackText,heading:false}]:[],
      sections: [], status: 'complete', ...payload.query.kind==='find'?{headingPreviews:[],headingPreviewsTruncated:false}:{} } }),
    actionReply: (method, payload) => {
      if (method === 'context/action-begin') return { accepted: true };
      if (method === 'context/action-end') return { inputStopped: true };
      const q = payload.query;
      if (q.operation === 'select') {
        assert.equal(typeof q.value, 'string'); assert.equal(q.nodeId, 7);
        if (!valid || q.ref !== ref) throw new Error('observation-required');
        if (!['', 'beta'].includes(q.value)) throw new Error('invalid-target');
        if (pending) return pending.promise;
        if (unknownNext) {
          unknownNext = false;
          if (unavailableReadback) native.failNextRead('page-loading');
          if (holdReadback) readbackGate = native.pauseNextRead('A');
          return { sourceId: 'A', documentId: payload.document.documentId, url: payload.document.url,
            status: 'unknown', ref: null, nodes: [], truncated: false, inputStopped: false, view: null };
        }
        valid = false; selected = q.value; ++applied;
      } else assert.equal(q.operation, 'observe');
      const observing = q.operation === 'observe'; if (observing) valid = true;
      return { sourceId: 'A', documentId: payload.document.documentId, url: payload.document.url,
        status: observing ? 'observed' : 'applied', ref: observing ? ref : null, nodes: observing ? [{ node_id: 7, form_control_type: 12,
          select_options: ['', 'beta'].map(value => ({ value, text: value || 'Empty choice', is_selected: selected === value, is_disabled: false })), options_incomplete: false }] : [],
        truncated: false, inputStopped: true, view: observing ? { active: true, rootScroller: null } : null };
    } });
  native.addTab({ tabId: 'A', text: 'shared material '.repeat(1500) });
  const host = await startAssistantHost({ dataRoot: root, model: { provider: 'fixture-only', model: 'fixture' }, browserContext: native.browser,
    contextualTitles: false, prepare(ctx) { ctx.inject(['llm'], child => { child.llm.registerAdapter(['fixture-only'], model); }); } });
  const carrier = inProcessCarrier(host), client = await createTestClient(carrier.transport, publishedClientModules());
  await waitFor(client.connection.generation, value => value !== undefined);
  native.browser.configureSessions({ createSession: () => client.sessions.create(), verifySession: async () => {} });
  const surface = await native.open(), state = await native.browser.state(surface.id), sid = state.sessionId!;
  const reference = client.sessions.retain(sid as Parameters<typeof client.sessions.retain>[0], { source: 'assistantView' }), binding = await reference.ready;
  t.after(async () => { pending?.resolve({}); readbackGate?.resume(); reference.release(); await client.dispose(); await carrier.dispose(); await host.fiber.dispose(); await native.close(); await rm(root, { recursive: true, force: true }); });
  const events = () => binding.eventSource.getSnapshot().entries.map(row => row.event);
  const send = async (text: string, turn: number, reason = 'completed') => {
    const submission = binding.session.beginSubmission({ mode: 'queue', text, attachments: [] });
    await native.browser.bindPrompt(surface.id, sid, submission.requestId, state.selectionKey!);
    assert.equal((await binding.session.prompt([{ type: 'text', text }], 'queue', undefined, submission.requestId)).ok, true);
    try {
      await waitFor(binding.eventSource, () => events().some(event => event.type === 'turn/end' && event.data.turn === turn), 'select turn ' + turn);
    } catch {
      const evidence = join(base, 'failed-turn-' + turn + '.json');
      await writeFile(evidence, JSON.stringify({turn, events: events(), modelCalls: model.calls,
        nativeRequests: native.requests}, null, 2));
      throw new Error('Select turn ' + turn + ' did not end; full controlled evidence: ' + evidence
        + '; calls=' + model.calls.length + '; latest=' + JSON.stringify(events().slice(-4).map(e => ({type:e.type,data:e.type==='turn/end'?e.data:undefined}))));
    }
    await waitFor(binding.session, value => !value.running);
    const end = events().find(event => event.type === 'turn/end' && event.data.turn === turn);
    assert.equal(end?.type === 'turn/end' && end.data.reason.kind, reason, JSON.stringify(end));
  };
  const observe = { name: 'browser_observe', args: { source_id: 'A' } };
  const select = (value: unknown, extra = {}) => ({ name: 'browser_select_option', args: { source_id: 'A', ref, node_id: 7, value, ...extra } });
  model.actions.push(observe, select(''), observe);
  await send('选择空值选项并核对', 1);
  assert.equal(selected, ''); assert.equal(applied, 1);
  const delivered = model.calls.at(-1)!.messages.findLast(message => message.role === 'tool')?.content.find(block => block.type === 'text');
  assert.equal(delivered?.type, 'text');
  if (delivered?.type !== 'text') throw new Error('Missing actual tool result in the next model request');
  const snapshot = JSON.parse(delivered.text);
  assert.equal(snapshot.nodes[0].select_options[0].text, 'Empty choice');
  assert.equal(snapshot.nodes[0].select_options[0].value, '');
  assert.equal(snapshot.nodes[0].select_options[0].is_selected, true);
  const count = native.requests.filter(row => row.method.startsWith('context/action')).length;
  await send('普通聊天：三加四', 2);
  assert.equal(native.requests.filter(row => row.method.startsWith('context/action')).length, count);

  // The Host must reject missing/nonstring values before opening an executor.
  model.actions.push(select(undefined), select(1), select('beta', { node_id: 0 }), select('beta', { ref: 'old-ref' }), select('beta', { source_id: 'foreign-source' }));
  await send('检查错误参数', 3);
  assert.equal(native.requests.filter(row => row.method.startsWith('context/action')).length, count);
  assert.equal(applied, 1);

  model.actions.push(observe, select('beta'), select('beta'), observe, select(''));
  await send('选择后误用旧ref，再显式重新观察', 4);
  assert.equal(applied, 3, 'old-ref refusal must not replay an action');
  assert.ok(events().some(event => event.type === 'tool/result' && event.data.turn === 4 && event.data.message.isError));
  const turns = model.calls.filter(call => JSON.stringify(call.messages).includes('observation-required'));
  assert.ok(turns.some(call => call.tools?.some(tool => tool.name === 'browser_observe')));

  pending = Promise.withResolvers(); model.actions.push(observe, select('beta'));
  const beforeCancel = native.requests.filter(row => row.method === 'context/action').length;
  const cancelling = send('选择beta时取消', 5, 'aborted');
  while (native.requests.filter(row => row.method === 'context/action').length < beforeCancel + 2) await delay(5);
  assert.equal((await binding.session.cancel()).ok, true); await cancelling;
  assert.equal(native.requests.filter(row => row.method === 'context/read' && row.payload.query).length, 0,
    'an explicit Client stop must not trigger a readback');
  const cancelled = events().findLast(event => event.type === 'tool/result');
  assert.ok(JSON.stringify(cancelled).includes('not-confirmed-by-this-result'));
  assert.equal(applied, 3);
  pending.resolve({}); pending = undefined;
  const after = native.requests.filter(row => row.method.startsWith('context/action')).length;
  await send('现在普通聊天', 6);
  assert.equal(native.requests.filter(row => row.method.startsWith('context/action')).length, after);
  assert.ok(JSON.stringify(model.calls.at(-1)!.messages).includes('interrupted-by-user'));

  unknownNext = true; model.actions.push(observe, select('beta'),{name:'find_in_page',args:{source_id:'A',query:'Recovered'}});
  const beforeUnknown = model.calls.length;
  const beforeReadback = native.requests.length;
  await send('观察后选项发生变化', 7);
  assert.equal(model.calls.length, beforeUnknown + 4, 'the model chooses an independently authorized read after bounded readback');
  assert.equal(applied, 3);
  const input = model.calls.at(-1)!;
  assert.ok(input.tools?.some(tool=>tool.name==='find_in_page'));
  assert.equal(input.tools?.some(tool=>tool.name==='browser_select_option'),false);
  assert.match(JSON.stringify(input.messages), /Recovered exact shared document/);
  const persisted = events().find(event => event.type === 'user/message' && String(event.data.source.kind) === 'runtime-context'
    && JSON.stringify(event.data.content).includes(readbackText));
  assert.ok(persisted, 'readback evidence must enter the official runtime context');
  const recoveryPackets = native.requests.slice(beforeReadback);
  assert.equal(recoveryPackets.filter(row => row.method === 'context/read' && row.payload.query).length, 2);
  assert.deepEqual(recoveryPackets.filter(row => row.method === 'context/action').map(row => row.payload.query.operation), ['observe', 'select']);
  assert.equal(recoveryPackets.filter(row => row.method === 'context/action-begin').length, 1);
  const finalCount = native.requests.filter(row => row.method.startsWith('context/action')).length;
  await send('普通聊天继续', 8);
  assert.equal(native.requests.filter(row => row.method.startsWith('context/action')).length, finalCount);

  unknownNext = true; unavailableReadback = true; model.actions.push(observe, select('beta'));
  const beforeUnavailable = native.requests.length;
  await send('页面仍在加载时如实结束', 9);
  const unavailable = model.calls.at(-1)!;
  assert.ok(unavailable.tools?.some(tool=>tool.name==='find_in_page'));
  assert.equal(unavailable.tools?.some(tool=>tool.name==='browser_select_option'),false);
  const unavailableSection = unavailable.messages.flatMap(message =>
    (message.source as { sections?: readonly { name: string; text: string }[] }).sections ?? [])
    .findLast(section => section.name === 'aegis.browser-retired-readback');
  assert.ok(unavailableSection);
  assert.deepEqual(JSON.parse(unavailableSection.text.split('\n').at(-1)!), { reason: 'unknown', status: 'state-unknown' });
  assert.equal(native.requests.slice(beforeUnavailable).filter(row => row.method === 'context/read' && row.payload.query).length, 1);
  unavailableReadback = false;

  unknownNext = true; holdReadback = true; model.actions.push(observe, select('beta'));
  const beforeSteering = model.calls.length;
  const checking = send('核对过程中收到下一条任务', 10, 'aborted');
  while (!readbackGate) await delay(5);
  await readbackGate.entered;
  const text = '先停下，改问三加四';
  const steering = binding.session.beginSubmission({ mode: 'steer', text, attachments: [] });
  await native.browser.bindPrompt(surface.id, sid, steering.requestId, state.selectionKey!);
  assert.equal((await binding.session.prompt([{ type: 'text', text }], 'steer', undefined, steering.requestId)).ok, true);
  readbackGate.resume();
  await checking;
  await waitFor(binding.eventSource, () => events().some(event => event.type === 'turn/end' && event.data.turn === 11));
  assert.equal(model.calls.length, beforeSteering + 3, 'only the two initial tool requests and the new question reach the model');
  const admitted = events().filter(event => event.type === 'user/message' && event.data.source.kind === 'user'
    && 'rpcId' in event.data.source && event.data.source.rpcId === steering.requestId);
  assert.equal(admitted.length, 1);

  // The twentieth tool batch retires Native execution at the same boundary at
  // which the shared budget closes. Its one authorized readback still belongs
  // to this closing step; the budget fact cannot be lost or duplicated.
  holdReadback = false; // The preceding steering case deliberately held its readback.
  unknownNext = true;
  model.actions.push(...Array.from({length: 19}, () => observe), select('beta'));
  const beforeCollision = model.calls.length, beforeCollisionRequests = native.requests.length;
  await send('达到工具预算的同时选项状态未知', 12);
  assert.equal(model.calls.length, beforeCollision + 21);
  const collisionFinal = model.calls.at(-1)!;
  assert.equal(collisionFinal.tools?.length ?? 0, 0);
  assert.match(JSON.stringify(collisionFinal.messages), /Recovered exact shared document/);
  const collisionFacts = events().filter(event => event.type === 'user/message'
    && event.data.source.kind === 'aegis-tool-budget' && event.data.source.turn === 12);
  assert.equal(collisionFacts.length, 1);
  assert.equal(collisionFacts[0]?.type === 'user/message' && collisionFacts[0].data.source.kind === 'aegis-tool-budget'
    && collisionFacts[0].data.source.used, 20);
  const collisionPackets = native.requests.slice(beforeCollisionRequests);
  assert.equal(collisionPackets.filter(row => row.method === 'context/read' && row.payload.query).length, 1);
  assert.equal(collisionPackets.filter(row => row.method === 'context/action').length, 20);
  const afterCollision = native.requests.length;
  await send('停止后普通聊天', 13);
  assert.equal(native.requests.slice(afterCollision).filter(row => row.method === 'context/action').length, 0);
});

test('direct select cancellation reaches the next current context without an observe or slash command', { timeout: 30000 }, async t => {
  const base = fileURLToPath(new URL('../.artifacts/direct-select-host/', import.meta.url)); await mkdir(base, { recursive: true });
  const root = await mkdtemp(join(base, 'profile-')), model = new SelectModel();
  const pending = Promise.withResolvers<unknown>();
  const native = createNativeFixture({ preauthorizedActions: true, pageReply: () => { throw new Error('not a page query test'); },
    actionReply: (method, payload) => {
      if (method === 'context/action-begin') return { accepted: true };
      if (method === 'context/action-end') return { inputStopped: true };
      assert.equal(payload.query.operation, 'select', 'no observe may mask the new tool consumer');
      // Hold a direct request before its response/validation. No action is
      // applied, and this is not a claim that an unobserved ref is valid.
      return pending.promise;
    } });
  native.addTab({ tabId: 'A', text: 'controlled shared material' });
  const host = await startAssistantHost({ dataRoot: root, browserContext: native.browser,
    model: { provider: 'fixture-only', model: 'fixture' }, contextualTitles: false, skills: false,
    prepare(ctx) { ctx.inject(['llm'], child => { child.llm.registerAdapter(['fixture-only'], model); }); } });
  const carrier = inProcessCarrier(host), client = await createTestClient(carrier.transport, publishedClientModules());
  await waitFor(client.connection.generation, value => value !== undefined);
  native.browser.configureSessions({ createSession: () => client.sessions.create(), verifySession: async () => {} });
  const surface = await native.open(), state = await native.browser.state(surface.id), sid = state.sessionId!;
  const reference = client.sessions.retain(sid as Parameters<typeof client.sessions.retain>[0], { source: 'assistantView' }), binding = await reference.ready;
  t.after(async () => { pending.resolve({}); reference.release(); await client.dispose(); await carrier.dispose(); await host.fiber.dispose(); await native.close(); await rm(root, { recursive: true, force: true }); });
  const events = () => host.agents.get(sid as Parameters<typeof host.agents.get>[0])!.session.snapshotEvents();
  const send = async (text: string) => {
    const submission = binding.session.beginSubmission({ mode: 'queue', text, attachments: [] });
    await native.browser.bindPrompt(surface.id, sid, submission.requestId, state.selectionKey!);
    assert.equal((await binding.session.prompt([{ type: 'text', text }], 'queue', undefined, submission.requestId)).ok, true);
  };
  const end = async (turn: number) => {
    await waitFor(binding.eventSource, () => events().some(event => event.type === 'turn/end' && event.data.turn === turn));
    await waitFor(binding.session, value => !value.running);
    return events().find(event => event.type === 'turn/end' && event.data.turn === turn);
  };
  model.actions.push({ name: 'browser_select_option', args: { source_id: 'A', node_id: 7,
    ref: '12345678-1234-1234-1234-123456789abc', value: '' } });
  await send('请选择表单中的空选项');
  while (!native.requests.some(row => row.method === 'context/action' && row.payload.query.operation === 'select')) await delay(5);
  assert.deepEqual(events().filter(event => event.type === 'tool/call').map(event => event.data.name), ['browser_select_option']);
  assert.equal((await binding.session.cancel()).ok, true);
  const cancelled = await end(1);
  assert.deepEqual(cancelled?.type === 'turn/end' && cancelled.data.reason, { kind: 'aborted', reason: { kind: 'user' } });
  const count = native.requests.filter(row => row.method.startsWith('context/action')).length;
  const ordinary = '现在普通聊天：只回答三加四';
  await send(ordinary); await end(2);
  assert.equal(native.requests.filter(row => row.method.startsWith('context/action')).length, count);
  const input = model.calls.at(-1)!;
  const questionIndex = input.messages.findLastIndex(message => message.source?.kind === 'user'
    && message.content.some(block => block.type === 'text' && block.text === ordinary));
  const contextIndex = input.messages.findLastIndex(message => (message.source as { kind: string }).kind === 'runtime-context');
  assert.ok(questionIndex >= 0 && contextIndex > questionIndex, 'inspect the snapshot admitted for this new question, not an old context');
  const current = input.messages[contextIndex]!;
  const source = current.source as { kind: string; form?: string; sections?: readonly { name: string; text: string }[] };
  assert.equal(source.form, 'snapshot');
  const interruption = source.sections?.find(section => section.name === 'aegis.browser-action-interruption');
  const body = current.content.filter(block => block.type === 'text').map(block => block.text).join('\n');
  const bodyCarriesSection = !!interruption && body.includes(interruption.text);
  assert.equal(input.system, undefined, 'the official loop owns the leading system message');
  assert.equal(input.messages[0]?.role, 'system');
  t.diagnostic(JSON.stringify({ cancelledTurn: 1, currentQuestionIndex: questionIndex, currentContextIndex: contextIndex,
    currentContextId: current.id, currentSection: interruption ?? null, bodyCarriesSection,
    currentSystemCount: input.messages.filter(message => message.role === 'system').length }));
  assert.ok(interruption, 'direct select must be an interruption consumer without relying on another browser tool');
  assert.deepEqual(JSON.parse(interruption.text), { turn: 1, status: 'interrupted-by-user',
    lastOperationOutcome: 'unverified-after-interruption', previousTurnCancelled: true });
  assert.ok(bodyCarriesSection, 'the current model-facing body must carry the named source fact');
  const calls = model.calls.length;
  await send('第二个普通问题'); await end(3);
  assert.equal(model.calls.length, calls + 1);
  const next = model.calls.at(-1)!.messages.findLast(message => (message.source as { kind: string }).kind === 'runtime-context');
  assert.ok(next);
  const nextSource = next.source as { sections?: readonly { name: string; text: string }[] };
  assert.equal(nextSource.sections?.some(section => section.name === 'aegis.browser-action-interruption'), false,
    'a completed ordinary turn clears the current cancellation notice even when history retains it');
  assert.equal(native.requests.filter(row => row.method.startsWith('context/action')).length, count);
});
