import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {JSDOM} from 'jsdom';
import {createExecutionProcess} from '../src/client/execution-process.ts';
import type {ExecutionRecord} from '../src/client/execution-records.ts';
import {formatElapsedTime} from '../src/client/task-progress.ts';
import {answerVersions, presentTurnProgress, projectTranscript, type TranscriptEvent, type TranscriptRow} from '../src/client/transcript.ts';

type TurnRow = Extract<TranscriptRow, {kind: 'turn'}>;
const record = (key = 'operation', state: ExecutionRecord['state'] = 'succeeded'): ExecutionRecord => ({key, turn: 1, step: 1, label: '读取资料', state, text: '资料已返回', settled: state !== 'running' && state !== 'approval'});
const elapsed = (row: TurnRow) => (row as TurnRow & {elapsedMs?: number}).elapsedMs;
function setup(t: TestContext) {
  const dom = new JSDOM('<!doctype html><body></body>'), view = createExecutionProcess(dom.window.document);
  dom.window.document.body.append(view.element); t.after(() => dom.window.close());
  return {dom, view, title: view.element.querySelector<HTMLElement>('.execution-title')};
}
// Passing a future optional projection field must run on the pre-change view
// too: the red oracle is visible behavior, never a missing-API compile error.
const update = (view: ReturnType<typeof createExecutionProcess>, records: readonly ExecutionRecord[], terminal: boolean, endKind: string | undefined, elapsedMs?: number) =>
  Reflect.apply(view.update, view, [records, terminal, endKind, elapsedMs]);
function timeline() {
  const events: TranscriptEvent[] = [];
  const add = (type: TranscriptEvent['type'], data: unknown, time = 1000) => {const event = {type, data, time, seq: events.length + 1} as TranscriptEvent; events.push(event); return event;};
  const start = (turn: number, time = 1000) => add('turn/start', {turn}, time);
  const question = (id: string, time = 1000) => add('user/message', {id, role: 'user', source: {kind: 'user', rpcId: 'rpc-' + id}, content: [{type: 'text', text: id}]}, time);
  const answer = (turn: number, step: number, time = 1000) => add('assistant/message', {turn, step, message: {id: `answer-${turn}-${step}`, role: 'assistant', content: [{type: 'text', text: '正式回答'}]}}, time);
  const end = (turn: number, time: number, kind: 'completed' | 'aborted' = 'completed') => add('turn/end', {turn, reason: kind === 'aborted' ? {kind, reason: {kind: 'user'}} : {kind}}, time);
  return {events, add, start, question, answer, end};
}
const turns = (events: readonly TranscriptEvent[]) => projectTranscript(events).rows.filter((row): row is TurnRow => row.kind === 'turn');

for (const [milliseconds, text] of [[45_000, '45秒'], [59_999, '59秒'], [60_000, '1分0秒'], [65_000, '1分5秒'],
  [3_599_999, '59分59秒'], [3_600_000, '1小时0分0秒'], [3_723_000, '1小时2分3秒']] as const) {
  test(`whole-turn duration still formats as ${text} while the completed heading stays hidden`, t => {
    const {view, title} = setup(t); update(view, [record()], true, 'completed', milliseconds);
    assert.equal(formatElapsedTime(milliseconds), text); assert.equal(title, null); assert.equal(view.element.hidden, true);
    assert.equal(view.element.querySelector('button,[aria-expanded]'), null);
    update(view, [record(), record('parallel-operation')], true, 'completed', milliseconds);
    assert.equal(view.element.hidden, true, 'operation count cannot restore a completed heading');
  });
}

test('running progress uses the same duration units while keeping approval and actual activity ahead of the terminal heading', t => {
  const trace = timeline(); trace.start(1); trace.question('q1'); trace.add('step/start', {turn: 1, step: 1});
  const facts = projectTranscript(trace.events), {view, title} = setup(t);
  for (const [seconds, text] of [[59, '59秒'], [60, '1分0秒'], [3599, '59分59秒'], [3600, '1小时0分0秒']] as const) {
    const activity = presentTurnProgress(trace.events.map(event => ({event})), facts, {running: true, connected: true}, 1000 + seconds * 1000);
    assert.ok(activity.text.includes('总用时' + text), activity.text);
    update(view, [record('approval', 'approval')], false, undefined, seconds * 1000);
    assert.equal(title, null, 'the global progress owns active approval and phase text');
    update(view, [record('running', 'running')], false, undefined, seconds * 1000);
    assert.equal(title, null);
  }
});

for (const kind of ['completed', 'aborted'] as const) test(`${kind} duration survives cold replay and later clock ticks without growing`, t => {
  const trace = timeline(); trace.start(1); trace.question('q1'); trace.answer(1, 1); trace.end(1, 66_000, kind);
  const row = turns(trace.events)[0]!; assert.equal(elapsed(row), 65_000);
  const {view, title} = setup(t); update(view, [record()], row.ended, row.endKind, elapsed(row)); assert.equal(title, null); assert.equal(view.element.hidden, true);
  t.mock.method(Date, 'now', () => 99_000_000); update(view, [record()], true, kind, elapsed(row)); assert.equal(elapsed(row), 65_000); assert.equal(view.element.hidden, true);
  const restored = turns(JSON.parse(JSON.stringify(trace.events)) as TranscriptEvent[])[0]!; assert.equal(elapsed(restored), 65_000);
  const cold = setup(t); update(cold.view, [record()], restored.ended, restored.endKind, elapsed(restored)); assert.equal(cold.title, null); assert.equal(cold.view.element.hidden, true);
});

test('missing, invalid or reversed formal boundaries never fabricate a zero-duration history heading', t => {
  for (const startTime of [undefined, Number.NaN, 67_000]) {
    const trace = timeline(); if (startTime !== undefined) trace.start(1, startTime); trace.answer(1, 1); trace.end(1, 66_000);
    const row = turns(trace.events)[0]!; assert.equal(elapsed(row), undefined);
    const {view, title} = setup(t); update(view, [record()], true, 'completed', elapsed(row)); assert.equal(title, null); assert.equal(view.element.hidden, true); assert.doesNotMatch(view.element.textContent!, /用时/);
  }
  const trace = timeline(); trace.start(1); trace.answer(1, 1); assert.equal(elapsed(turns(trace.events)[0]!), undefined, 'an open or disconnected history tail is not a terminal duration');
});

test('steering display segments share the real turn duration while answer versions keep their own turn boundaries', () => {
  const trace = timeline(); trace.start(1); trace.question('q1'); trace.add('step/start', {turn: 1, step: 1}); trace.answer(1, 1);
  trace.question('q2', 20_000); trace.add('step/start', {turn: 1, step: 2}, 20_000); trace.answer(1, 2, 30_000); const ended = trace.end(1, 66_000);
  const original = turns(trace.events); assert.equal(original.length, 2); assert.deepEqual(original.map(elapsed), [65_000, 65_000]);
  trace.start(2, 100_000); trace.add('user/message', {id: 'regeneration', role: 'user', content: [{type: 'text', text: '重新回答'}], source: {kind: 'aegis-regeneration', actionId: 'duration-regeneration', commandId: 'duration-command', rootTurn: 1, parentTurn: 1, parentEndSeq: ended.seq, originalMessageId: 'q2'}}, 100_000);
  trace.add('step/start', {turn: 2, step: 1}, 100_000); trace.answer(2, 1, 101_000); trace.end(2, 101_000);
  const projected = projectTranscript(trace.events).rows;
  const selected = (choice: Map<number, number>) => answerVersions(projected, choice).rows.filter((row): row is TurnRow => row.kind === 'turn');
  assert.deepEqual(selected(new Map()).map(elapsed), [65_000, 1000]); assert.deepEqual(selected(new Map([[1, 1]])).map(elapsed), [65_000, 65_000]);
});

// Failure/stop reasons remain in their original notice, outside the duration line.
test('duration stays fixed across stopped-turn refreshes, with no disclosure or empty chat heading', t => {
  const {view, title} = setup(t); const stopped = [record('failed', 'failed'), record('unknown', 'unknown')];
  update(view, stopped, true, 'aborted', 65_000);
  assert.equal(title, null); assert.equal(view.element.hidden, true); assert.doesNotMatch(view.element.textContent!, /成功|未确认|项|用时/);
  assert.equal(view.element.querySelector('button,[aria-expanded]'), null);
  update(view, stopped, true, 'aborted', 65_000);
  assert.equal(view.element.hidden, true, 'repeated updates cannot restore a completed heading');
  assert.equal(view.element.querySelector('button,[aria-expanded]'), null);
  update(view, [], true, 'completed', 65_000); assert.equal(view.element.hidden, true, 'normal chat has no empty operation heading');
});
