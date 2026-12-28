import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdir, mkdtemp, rm, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {ToolCallId, type GenerateOptions, type StreamChunk} from '@deepseek-ai/dsh-llm';
import type {SessionId} from '@deepseek-ai/dsh-session/types';
import {startAssistantHost} from '../src/host/host.ts';
import {projectTranscript} from '../src/client/transcript.ts';
import {createNativeFixture} from './support/native.ts';
import {createTestClient} from './support/client.ts';
import {FixtureModel, inProcessCarrier, publishedClientModules, waitFor} from './support/runtime.ts';

const ref = '12345678-1234-1234-1234-123456789abc';
const followup = '改为普通问答，不再处理旧页面';

class UnknownCreationModel extends FixtureModel {
  readonly secondEntered = Promise.withResolvers<void>();
  readonly secondRelease = Promise.withResolvers<void>();
  constructor(holdSecond: boolean) {super(); if (!holdSecond) this.secondRelease.resolve();}
  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.calls.push(options);
    const index = this.calls.length;
    if (index <= 2) {
      if (index === 2) {this.secondEntered.resolve(); await this.secondRelease.promise;}
      const name = index === 1 ? 'browser_observe' : 'browser_action';
      assert.ok(options.tools?.some(tool => tool.name === name));
      yield {type: 'block-start', index: 0, blockType: 'tool-call'};
      yield {type: 'block-end', index: 0, block: {type: 'tool-call', id: ToolCallId('unknown-create-' + index), name,
        arguments: JSON.stringify(index === 1 ? {source_id: 'source'} : {source_id: 'source', operation: 'click', ref, node_id: 7})}};
      yield {type: 'finish', reason: {kind: 'tool-calls'}}; return;
    }
    const isFollowup = JSON.stringify(options.messages).includes(followup);
    if (!isFollowup) {
      const input = JSON.stringify({system: options.system, messages: options.messages});
      assert.ok(input.includes('creation-only') && input.includes('recovered-child') && input.includes('Actual created reference'),
        'the actual formal model input contains the exact task-created page fact');
      assert.ok(!input.includes('fixture-secret') && !input.includes('private-fragment'), 'creation metadata cannot reverse URL redaction');
      assert.deepEqual(options.tools?.map(tool=>tool.name),['read_history_source'],
        'old inputs stay sealed while the existing session history reader remains independently valid');
      if(index===3){
        yield {type:'block-start',index:0,blockType:'tool-call'};
        yield {type:'block-end',index:0,block:{type:'tool-call',id:ToolCallId('unknown-create-history'),
          name:'read_history_source',arguments:JSON.stringify({operation:'list'})}};
        yield {type:'finish',reason:{kind:'tool-calls'}};return;
      }
      assert.equal(index,4);
      assert.ok(options.messages.findLast(message=>message.role==='tool')?.content.some(block=>block.type==='text'&&block.text.includes('source')));
    }
    yield {type: 'block-start', index: 0, blockType: 'text'};
    yield {type: 'block-end', index: 0, block: {type: 'text', text: isFollowup ? 'NEW QUESTION ANSWER' : '已确认新标签创建；正文和原点击结果仍未核实。'}};
    yield {type: 'finish', reason: {kind: 'stop'}};
  }
}

for (const mode of ['closing', 'user-stop', 'claimed-steering'] as const) test('official unknown-creation lifecycle: ' + mode, {timeout: 30_000}, async t => {
  let root: string | undefined, host: Awaited<ReturnType<typeof startAssistantHost>> | undefined;
  let carrier: ReturnType<typeof inProcessCarrier> | undefined, client: Awaited<ReturnType<typeof createTestClient>> | undefined;
  let reference: ReturnType<Awaited<ReturnType<typeof createTestClient>>['sessions']['retain']> | undefined;
  let gate: ReturnType<ReturnType<typeof createNativeFixture>['pauseNextCatalog']> | undefined;
  let nativeUnknownReplies = 0;
  const gateReady = Promise.withResolvers<void>(), model = new UnknownCreationModel(mode === 'claimed-steering');
  const native = createNativeFixture({preauthorizedActions: true, actionReply(method, payload) {
    if (method === 'context/action-begin') return {accepted: true};
    if (method === 'context/action-end') {
      if (mode !== 'closing' && !gate) {gate = native.pauseNextCatalog(); gateReady.resolve();}
      return {inputStopped: true};
    }
    const receipt = {sourceId: payload.document.tabId, documentId: payload.document.documentId, url: payload.document.url,
      ref: null, nodes: [], truncated: false, inputStopped: true, view: null};
    if (payload.query.operation === 'observe') return {...receipt, status: 'observed', ref,
      nodes: [{node_id: 7, kind: 22, click_target_node_id: 7, text: 'https://example.test/first-document', in_viewport: true}],
      view: {active: true, rootScroller: null}};
    assert.equal(payload.query.operation, 'click');
    native.addTab({tabId: 'recovered-child', url: 'https://second.example/article?private=fixture-secret#private-fragment',
      title: 'Actual created reference', text: 'ACTUAL CHILD BODY', creation: {kind: 'assistant-task', userInitiated: false,
        sourceTabId: payload.document.tabId, sourceSessionId: payload.sessionId, sourceRequestId: payload.requestId}});
    ++nativeUnknownReplies;
    return {...receipt, status: 'unknown', inputStopped: false};
  }});
  t.after(async () => {model.secondRelease.resolve(); gate?.resume(); reference?.release(); try {await client?.dispose();}
    finally {try {await carrier?.dispose();} finally {try {await host?.fiber.dispose();}
      finally {await native.close(); if (root) await rm(root, {recursive: true, force: true});}}}});
  const base = fileURLToPath(new URL('../.artifacts/task-created-closing/', import.meta.url)); await mkdir(base, {recursive: true});
  root = await mkdtemp(join(base, 'profile-')); native.addTab({tabId: 'source'});
  host = await startAssistantHost({dataRoot: root, skills: false, contextualTitles: false, browserContext: native.browser,
    model: {provider: 'fixture-only', model: 'fixture'}, prepare(ctx) {ctx.inject(['llm'], child => {child.llm.registerAdapter(['fixture-only'], model);});}});
  carrier = inProcessCarrier(host); client = await createTestClient(carrier.transport, publishedClientModules());
  await waitFor(client.connection.generation, value => value !== undefined);
  const officialHost = host, currentClient = client;
  native.browser.configureSessions({createSession: () => currentClient.sessions.create(), async verifySession(id) {
    await officialHost.sessionController.page({address: {kind: 'session', sessionId: id as SessionId}, maxMessages: 1}, AbortSignal.timeout(5_000));
  }});
  const surface = await native.open(); const initial = await native.browser.state(surface.id); assert.ok(initial.sessionId);
  const sid = initial.sessionId as SessionId; await client.sessions.refresh();
  reference = client.sessions.retain(sid, {source: 'assistantView'}); const binding = await reference.ready;
  const events = () => structuredClone(binding.eventSource.getSnapshot().entries.map(row => row.event));
  const prepare = async (text: string, mode: 'queue' | 'steer' = 'queue') => {
    const submission = binding.session.beginSubmission({mode, text, attachments: []});
    const state = await native.browser.state(surface.id);
    await native.browser.bindPrompt(surface.id, sid, submission.requestId, state.selectionKey!, false,
      {id: 'official-creation-view', signal: new AbortController().signal});
    return submission;
  };
  const original = await prepare('请点击链接打开论文新标签');
  assert.equal((await binding.session.prompt([{type: 'text', text: '请点击链接打开论文新标签'}], 'queue', undefined, original.requestId)).ok, true);
  let steering: ReturnType<typeof binding.session.beginSubmission> | undefined;
  if (mode === 'claimed-steering') {
    await model.secondEntered.promise;
    // Legal frozen admission before the old lookup is held; the actual official
    // steer is sent later. Merely admitting a queued RID must not retire input.
    steering = await prepare(followup, 'steer'); model.secondRelease.resolve();
  }
  if (mode !== 'closing') {
    const reachedLookup = gateReady.promise.then(async () => {assert.ok(gate); await gate.entered; return true;});
    const endedWithoutLookup = waitFor(binding.eventSource,
      () => events().some(event => event.type === 'turn/end' && event.data.turn === 1)).then(() => false);
    assert.equal(await Promise.race([reachedLookup, endedWithoutLookup]), true,
      'the real unknown-creation path reaches the controlled catalog before ending');
    assert.ok(gate);
    assert.equal(binding.session.getSnapshot().running, true, 'the controlled recovery is still live before stop/steer');
    if (mode === 'user-stop') assert.equal((await binding.session.cancel()).ok, true);
    else {assert.ok(steering); assert.equal((await binding.session.prompt([{type: 'text', text: followup}], 'steer', undefined, steering.requestId)).ok, true);}
    gate.resume();
  }
  const terminalTurn = mode === 'claimed-steering' ? 2 : 1;
  await waitFor(binding.eventSource, () => events().some(event => event.type === 'turn/end' && event.data.turn === terminalTurn));
  await waitFor(binding.session, value => !value.running);
  const rows = events(), firstEnd = rows.find(event => event.type === 'turn/end' && event.data.turn === 1);
  const answers = rows.flatMap(event => event.type === 'assistant/message' ? event.data.message.content.flatMap(part => part.type === 'text' ? [part.text] : []) : []);
  const state = await native.browser.state(surface.id);
  const projected = projectTranscript(rows), turn = projected.rows.find(row => row.kind === 'turn' && row.turn === 1);
  // Persist controlled official results before asserting, so a new lifecycle
  // failure cannot erase the exact cancellation/end/notice evidence in cleanup.
  const traces = process.env.AEGIS_TEST_CREATION_TRACE_DIR ?? join(base, 'traces'); await mkdir(traces, {recursive: true});
  await writeFile(join(traces, `${mode}-${process.pid}-${Date.now()}.json`), JSON.stringify({mode, nativeUnknownReplies,
    turns: rows.filter(row => row.type === 'turn/start' || row.type === 'turn/end'),
    results: rows.filter(row => row.type === 'tool/result'), answers,
    notices: projected.rows.filter(row => row.kind === 'turn').map(row => ({turn: row.turn, actionNotice: row.actionNotice, endKind: row.endKind})),
    childShared: state.tabs.find(tab => tab.tabId === 'recovered-child')?.shared,
    clickCount: native.requests.filter(row => row.method === 'context/action' && row.payload.query.operation === 'click').length}, null, 2));
  assert.equal(native.requests.filter(row => row.method === 'context/action' && row.payload.query.operation === 'click').length, 1, 'the unknown effect is never replayed');
  assert.equal(nativeUnknownReplies, 1, 'the actual controlled Native unknown reply occurred before optional recovery/cancellation');
  const click = rows.find(event => event.type === 'tool/result' && event.data.message.toolCallId === 'unknown-create-2');
  assert.ok(click?.type === 'tool/result');
  const clickText = click.data.message.content.flatMap(part => part.type === 'text' ? [part.text] : []); assert.equal(clickText.length, 1);
  if (mode === 'user-stop') {
    // action-tools post-execute retains cancellation as a conservative outcome;
    // its signal.throwIfAborted must not be bypassed to expose a stale success.
    assert.equal(click.data.message.isError, true);
    assert.deepEqual(JSON.parse(clickText[0]!), {status: 'interrupted', cause: 'user', operationOutcome: 'unknown',
      inputStopped: 'not-confirmed-by-this-result', message: '用户已中断本轮操作；已发生的操作不保证撤回。'});
    assert.equal(turn?.kind === 'turn' && turn.actionNotice, '操作记录：点击网页控件结果未确认');
  } else {
    assert.equal(click.data.message.isError, false);
    const receipt = JSON.parse(clickText[0]!); assert.equal(receipt.status, 'unknown'); assert.equal(receipt.inputStopped, false);
  }
  if (mode === 'closing') {
    assert.equal(firstEnd?.type === 'turn/end' && firstEnd.data.reason.kind, 'completed');
    assert.deepEqual(answers, ['已确认新标签创建；正文和原点击结果仍未核实。']); assert.equal(model.calls.length, 4);
    assert.equal(state.tabs.find(tab => tab.tabId === 'recovered-child')?.shared, true);
    assert.ok(turn?.kind === 'turn' && turn.actionNotice, 'the original unknown side-effect notice survives the useful closing answer');
  } else {
    assert.equal(answers.includes('已确认新标签创建；正文和原点击结果仍未核实。'), false, 'stop/claimed input cannot create an unsolicited old answer');
    assert.equal(state.tabs.find(tab => tab.tabId === 'recovered-child')?.shared, false);
    if (mode === 'user-stop') {
      assert.equal(firstEnd?.type === 'turn/end' && firstEnd.data.reason.kind === 'aborted' && firstEnd.data.reason.reason.kind, 'user');
      assert.deepEqual(answers, []); assert.equal(model.calls.length, 2);
    }
    else {assert.deepEqual(answers, ['NEW QUESTION ANSWER']); assert.equal(rows.filter(event => event.type === 'user/message' && event.data.source.kind === 'user').length, 2);}
  }
});
