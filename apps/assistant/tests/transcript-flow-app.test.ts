import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {basename, dirname, join, resolve} from 'node:path';
import {ToolCallId, type GenerateOptions, type StreamChunk} from '@deepseek-ai/dsh-llm';
import type {SessionId} from '@deepseek-ai/dsh-session/types';
import {startAssistantHost} from '../src/host/host.ts';
import {listenAssistantApp} from '../src/server/app.ts';
import {projectTranscript, type TranscriptEvent} from '../src/client/transcript.ts';
import {FixtureModel} from './support/runtime.ts';
import {openAppTestPage} from './support/app-page.ts';

type Gate = ReturnType<typeof Promise.withResolvers<void>>;
async function held(gate: Gate, signal?: AbortSignal) {
  if (!signal) return gate.promise;
  const canceled = Promise.withResolvers<never>(), abort = () => canceled.reject(signal.reason);
  signal.addEventListener('abort', abort, {once: true});
  return (async () => {signal.throwIfAborted(); await Promise.race([gate.promise, canceled.promise]);})().finally(() => {signal.removeEventListener('abort', abort);});
}

/** Real official Host/Client and built application DOM. No Native or cloud model. */
test('stream, tool-window steering, reverse body completion, edit branch and next turn keep top-to-bottom output', {timeout: 40_000}, async t => {
  const root = await mkdtemp(join(tmpdir(), 'aegis-transcript-flow-'));
  const first = Promise.withResolvers<void>(), second = Promise.withResolvers<void>(), secondDelta = Promise.withResolvers<void>();
  const a = Promise.withResolvers<void>(), b = Promise.withResolvers<void>();
  const startedSearches = new Set<string>(), completedBodies: string[] = [];
  let host: Awaited<ReturnType<typeof startAssistantHost>> | undefined;
  let app: Awaited<ReturnType<typeof listenAssistantApp>> | undefined;
  let page: Awaited<ReturnType<typeof openAppTestPage>> | undefined;
  t.after(async () => {
    for (const gate of [first, second, secondDelta, a, b]) gate.resolve();
    try {await page?.close();} finally {try {await app?.dispose();} finally {try {await host?.fiber.dispose();} finally {
      assert.equal(dirname(resolve(root)), resolve(tmpdir())); assert.match(basename(root), /^aegis-transcript-flow-/);
      await rm(root, {recursive: true, force: true});
    }}}
  });
  const model = new class extends FixtureModel {
    override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
      this.calls.push(options); const n = this.calls.length;
      if (n === 2) await held(secondDelta, options.signal);
      const prefix = n === 1 ? 'OLDER_ALPHA' : n === 2 ? 'NEWER_BETA' : n === 3 ? 'NEXT_GAMMA' : 'EDITED_DELTA';
      yield {type: 'block-start', index: 0, blockType: 'text'};
      yield {type: 'text-delta', index: 0, text: prefix};
      if (n <= 2) await held(n === 1 ? first : second, options.signal);
      const full = prefix + (n <= 2 ? '_END' : '');
      if (n <= 2) yield {type: 'text-delta', index: 0, text: '_END'};
      yield {type: 'block-end', index: 0, block: {type: 'text', text: full}};
      if (n === 1) {
        for (const [index, query] of ['alpha', 'beta'].entries()) {
          yield {type: 'block-start', index: index + 1, blockType: 'tool-call'};
          yield {type: 'block-end', index: index + 1, block: {type: 'tool-call', id: ToolCallId('flow-' + query), name: 'web_search', arguments: JSON.stringify({query})}};
        }
        yield {type: 'finish', reason: {kind: 'tool-calls'}};
      } else yield {type: 'finish', reason: {kind: 'stop'}};
    }
  }();
  host = await startAssistantHost({dataRoot: root, skills: false, contextualTitles: false, model: {provider: 'fixture-only', model: 'fixture'},
    search: {id: 'exa-mcp', async search(request, signal) {
      const isA = request.query === 'alpha'; assert.ok(isA || request.query === 'beta');
      startedSearches.add(request.query); await held(isA ? a : b, signal); completedBodies.push(request.query);
      return {provider: 'exa-mcp', query: request.query, retrievedAt: new Date().toISOString(), truncated: false, sources: []};
    }}, prepare(ctx) {ctx.inject(['llm'], child => child.llm.registerAdapter(['fixture-only'], model));}});
  app = await listenAssistantApp(host, '6'.repeat(64)); page = await openAppTestPage({origin: app.origin, token: '6'.repeat(64)});
  const ui = page;
  await ui.wait(() => !!ui.sessionId && !ui.button('model-toggle').disabled, 'controlled flow ready');
  const originalSID = ui.sessionId as SessionId, session = host.sessions.list().find(x => x.id === originalSID); assert.ok(session);
  const order = () => [...ui.element('messages').children].flatMap(node => node.classList.contains('user-message')
    ? ['U:' + node.querySelector('.user-question')?.textContent]
    : [...node.querySelectorAll('.message.assistant')].map(answer => 'A:' + answer.textContent));
  const send = async (text: string) => {ui.edit(text); await ui.wait(() => !ui.button('send').disabled, 'send ' + text); ui.button('send').click();};
  const activeAboveBody = () => {
    const progress = ui.dom.window.document.querySelector<HTMLElement>('.turn-progress:not([hidden])'); assert.ok(progress);
    const slot = progress.closest<HTMLElement>('.execution-header'), turn = slot?.closest<HTMLElement>('.assistant-turn'); assert.ok(slot && turn);
    assert.equal(turn.firstElementChild, slot, 'one activity slot stays before the current input segment body');
    assert.equal(ui.dom.window.document.querySelectorAll('.turn-progress').length, 1);
    assert.equal(ui.dom.window.document.querySelectorAll('.turn-progress[role=status]').length, 1);
    return turn;
  };
  await send('FIRST_INPUT'); await ui.wait(() => ui.rows('assistant').includes('OLDER_ALPHA'), 'first real text delta');
  const oldAnswer = ui.element('messages').querySelector<HTMLElement>('.message.assistant')!, oldTurn = oldAnswer.closest<HTMLElement>('.assistant-turn')!;
  assert.deepEqual(order(), ['U:FIRST_INPUT', 'A:OLDER_ALPHA']);
  // The streaming-immediate-guide policy has its own dedicated regression.
  // Here both real tool bodies are already dispatched before the user guides.
  first.resolve();
  await ui.wait(() => {const ev = session.snapshotEvents(); return ev.filter(e => e.type === 'tool/call').length === 2;}, 'two formal calls');
  await ui.wait(() => startedSearches.size === 2, 'both actual search operations entered');
  await ui.wait(() => ui.rows('assistant').includes('OLDER_ALPHA_END'), 'live text settled without loss');
  assert.equal(ui.element('messages').querySelector('.message.assistant'), oldAnswer, 'live-to-formal settlement keeps the original DOM node');
  await ui.wait(()=>!!ui.dom.window.document.querySelector('.turn-progress:not([hidden])'), 'real visible tool activity before layout assertion');
  assert.equal(activeAboveBody(), oldTurn);
  ui.edit('STEER_INPUT'); await ui.wait(() => !ui.button('send').disabled, 'guide during dispatched tools');
  ui.input.dispatchEvent(new ui.dom.window.KeyboardEvent('keydown', {key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true}));
  await ui.wait(async () => {
    const resolved=await host!.sessionController.resolveAgent(originalSID);
    if(!('agent'in resolved))return false;
    const matches=resolved.agent.inbox.nextStep.filter(item=>item.source.kind==='user'
      &&item.content.some(part=>part.type==='text'&&part.text==='STEER_INPUT'));
    if(ui.input.value!==''||matches.length!==1)return false;
    const item=matches[0]!;
    return session.snapshotEvents().filter(event=>event.type==='agent/inbox/spliced'&&event.data.target==='next-step'
      &&event.data.inserted.some(value=>value.id===item.id&&value.source.kind==='user'&&'rpcId'in value.source&&item.source.kind==='user'&&'rpcId'in item.source
        &&value.source.rpcId===item.source.rpcId&&JSON.stringify(value.content)===JSON.stringify(item.content))).length===1;
  }, 'official next-step admission');
  assert.deepEqual(order(), ['U:FIRST_INPUT', 'A:OLDER_ALPHA_END'], 'pending input is not yet a claimed user message');
  b.resolve();
  await ui.wait(() => completedBodies.includes('beta'), 'later provider body actually completes while alpha stays held');
  assert.deepEqual(completedBodies, ['beta']);
  assert.equal(session.snapshotEvents().filter(e => e.type === 'tool/result').length, 0,
    'rc1 publishes results in call order: completed beta cannot bypass held alpha');
  assert.deepEqual(order(), ['U:FIRST_INPUT', 'A:OLDER_ALPHA_END'], 'reverse body completion must not move old output after pending input');
  assert.equal(activeAboveBody(), oldTurn);
  a.resolve(); await ui.wait(() => model.calls.length === 2 && ui.rows('user').includes('STEER_INPUT'), 'official claim reaches a held next model request');
  const newTurn = activeAboveBody(); assert.notEqual(newTurn, oldTurn); assert.equal(newTurn.dataset.turn, oldTurn.dataset.turn);
  assert.ok(newTurn.previousElementSibling?.classList.contains('user-message'));
  secondDelta.resolve(); await ui.wait(() => ui.rows('assistant').includes('NEWER_BETA'), 'claimed input owns the next real text delta');
  assert.deepEqual(order(), ['U:FIRST_INPUT', 'A:OLDER_ALPHA_END', 'U:STEER_INPUT', 'A:NEWER_BETA']);
  assert.equal(ui.element('messages').querySelector('.message.assistant'), oldAnswer); assert.equal(oldAnswer.parentElement?.closest('.assistant-turn'), oldTurn);
  assert.ok(newTurn.textContent?.includes('NEWER_BETA'));
  assert.equal(ui.dom.window.document.querySelector('.turn-progress:not([hidden])'), null, 'the new plain-text segment does not borrow prior input tools to retain writing activity');
  second.resolve(); await ui.wait(() => ui.element('jump-latest').dataset.running === 'false' && ui.rows('assistant').includes('NEWER_BETA_END'), 'same official turn ends');
  assert.deepEqual(order(), ['U:FIRST_INPUT', 'A:OLDER_ALPHA_END', 'U:STEER_INPUT', 'A:NEWER_BETA_END']);
  assert.equal(ui.element('messages').querySelector('.message.assistant'), oldAnswer);
  const firstEvents = [...session.snapshotEvents()];
  assert.deepEqual(firstEvents.filter(e => e.type === 'step/start').map(e => e.data.turn), [1, 1]);
  assert.deepEqual(completedBodies, ['beta', 'alpha'], 'provider completion really was reversed');
  assert.deepEqual(firstEvents.filter(e => e.type === 'tool/result').map(e => e.data.message.toolCallId), ['flow-alpha', 'flow-beta'], 'formal results retain the official model/call order');
  assert.deepEqual(firstEvents.filter(e => e.type === 'turn/end').map(e => e.data.reason.kind), ['completed']);
  await send('NEXT_INPUT'); await ui.wait(() => ui.rows('assistant').includes('NEXT_GAMMA') && ui.element('jump-latest').dataset.running === 'false', 'independent next turn');
  const full = ['U:FIRST_INPUT', 'A:OLDER_ALPHA_END', 'U:STEER_INPUT', 'A:NEWER_BETA_END', 'U:NEXT_INPUT', 'A:NEXT_GAMMA'];
  assert.deepEqual(order(), full); assert.equal(ui.element('messages').querySelector('.message.assistant'), oldAnswer);
  const originalCompleted = [...session.snapshotEvents()];
  const editable = [...ui.element('messages').querySelectorAll<HTMLElement>('.user-message')].find(n => n.querySelector('.user-question')?.textContent === 'NEXT_INPUT')!;
  const edit = editable.querySelector<HTMLButtonElement>('.edit-question')!; await ui.wait(() => !edit.disabled, 'formal terminal permits editing'); edit.click();
  const editor = editable.querySelector<HTMLTextAreaElement>('.message-editor')!; editor.value = 'EDITED_INPUT'; editor.dispatchEvent(new ui.dom.window.Event('input', {bubbles: true}));
  editable.querySelector<HTMLButtonElement>('.update-question')!.click();
  await ui.wait(() => ui.sessionId !== originalSID && ui.rows('assistant').includes('EDITED_DELTA') && ui.element('jump-latest').dataset.running === 'false', 'real branch selected');
  assert.deepEqual(order(), [...full.slice(0, 4), 'U:EDITED_INPUT', 'A:EDITED_DELTA']);
  assert.deepEqual(session.snapshotEvents(), originalCompleted, 'editing never mutates the complete original journal');
  ui.showHistory(); await ui.wait(() => ui.historyItems.some(item => item.dataset.sessionId === originalSID), 'original real history row available');
  ui.openHistory(originalSID); await ui.wait(() => ui.sessionId === originalSID && ui.rows('assistant').includes('NEXT_GAMMA'), 'original history restored');
  assert.deepEqual(order(), full, 'editing does not rewrite, reorder or truncate the original conversation'); assert.deepEqual(ui.errors, []);
});

// This consumer replay tests an admitted late-result window, not a claim that
// the official executor runs another step before its entire tool batch settles.
test('late earlier-step receipt cannot relocate already streamed text under a newer claimed input', () => {
  const ev = (type: string, data: unknown): TranscriptEvent => ({type, data, seq: 0, time: 1} as TranscriptEvent);
  const user = (id: string) => ev('user/message', {id, role: 'user', source: {kind: 'user'}, content: [{type: 'text', text: id}]});
  const events = [ev('turn/start', {turn: 1}), user('FIRST'), ev('step/start', {turn: 1, step: 1}),
    ev('assistant/live-chunk', {turn: 1, step: 1, attemptId: 'A', chunk: {type: 'text-delta', index: 0, text: 'OLDER'}}),
    ev('tool/call', {turn: 1, step: 1, callId: 'late', name: 'web_search', arguments: '{"query":"old"}'}),
    user('SECOND'), ev('step/start', {turn: 1, step: 2}),
    ev('assistant/live-chunk', {turn: 1, step: 2, attemptId: 'B', chunk: {type: 'text-delta', index: 0, text: 'NEWER'}})];
  const rows = (prefix: TranscriptEvent[]) => projectTranscript(prefix.map((e, i) => ({...e, seq: i + 1} as TranscriptEvent))).rows;
  const before = rows(events), after = rows([...events, ev('tool/result', {turn: 1, step: 1, message: {toolCallId: 'late', content: [], isError: false}})]);
  const visible = (input: typeof before) => input.map(row => row.kind === 'user' ? 'U:' + row.text : 'A:' + row.answers.map(a => a.text).join(''));
  assert.deepEqual(visible(before), ['U:FIRST', 'A:OLDER', 'U:SECOND', 'A:NEWER']); assert.deepEqual(visible(after), visible(before));
  assert.deepEqual(after.map(row => row.key), before.map(row => row.key));
  const turns = after.filter(row => row.kind === 'turn'); assert.deepEqual(turns[0]!.operations?.map(record => record.key), ['1:1:late']); assert.equal(turns[1]!.operations?.length ?? 0, 0);
});
