import assert from 'node:assert/strict';
import {test} from 'node:test';
import {projectExecutionRecords} from '../src/client/execution-records.ts';
import {projectTranscript, type TranscriptEvent} from '../src/client/transcript.ts';

/** The observe/control pair preserves the real af-ds1 journal seq17/18 policy
 * name and call ID. Other cases are explicit controlled formal-event boundaries. */
function trace(name = 'browser_observe', policy = 'aegis.browser-control', callId = 'call_lr5uj9l7') {
  const events: TranscriptEvent[] = []; let seq = 0;
  const add = (type: TranscriptEvent['type'], data: unknown) => events.push({seq: ++seq, time: 1000 + seq, type, data} as TranscriptEvent);
  const start = (turn = 1) => {add('turn/start', {turn}); add('step/start', {turn, step: 1});};
  const call = (id = callId, tool = name, turn = 1, step = 1) => add('tool/call', {turn, step, callId: id, name: tool, arguments: JSON.stringify(tool === 'web_search' ? {query: 'controlled search'} : {source_id: 'A'})});
  const ask = (id = 'native-control-question', toolName = policy, idOfCall = callId) => add('approval/asked', {id, toolName, callId: idOfCall});
  const result = (id = callId, turn = 1, step = 1) => add('tool/result', {turn, step, message: {toolCallId: id, isError: false, content: [{type: 'text', text: '{}'}]}});
  start(); call();
  return {events, add, start, call, ask, result};
}
const projected = (events: readonly TranscriptEvent[], turn = 1) => ({
  records: projectExecutionRecords(events, turn).get(turn)!,
  progress: projectTranscript(events, {live: true}),
});
function waiting(events: readonly TranscriptEvent[], turn = 1) {
  const {records, progress} = projected(events, turn);
  assert.equal(records.at(-1)!.state, 'approval');
  assert.equal(progress.progressPhase, 'approval'); assert.match(progress.progressText, /等待.*确认/);
}

test('the actual Native observe/control policy alias drives both the record and top approval phase', () => {
  const h = trace(); h.ask(); waiting(h.events);
});
for (const [tool, policy] of [
  ['web_search', 'aegis.browser-control'],
  ['browser_action', 'aegis.browser-linked-control'], ['browser_observe', 'aegis.browser-linked-control'],
  ['browser_close_tab', 'aegis.browser-close-tab'],
  ['browser_action', 'aegis.browser-submit'], ['browser_press_enter', 'aegis.browser-submit'],
] as const) test('only the actual Host policy mapping is recognized: ' + tool + '/' + policy, () => {
  const h = trace(tool, policy); h.ask(); waiting(h.events);
});
for (const [tool, policy] of [
  ['browser_observe', 'aegis.browser-made-up'], ['browser_observe', 'aegis.browser-submit'],
  ['browser_action', 'aegis.browser-close-tab'], ['web_search', 'aegis.browser-linked-control'],
  ['mcp__playwright-mcp__browser_click', 'aegis.browser-control'], ['untrusted_tool', 'aegis.browser-control'],
] as const) test('unknown or wrong-kind Native aliases cannot attach: ' + tool + '/' + policy, () => {
  const h = trace(tool, policy); h.ask(); const p = projected(h.events);
  assert.notEqual(p.records[0]!.state, 'approval'); assert.notEqual(p.progress.progressPhase, 'approval');
});
test('same-name workspace approval retains its existing identity contract', () => {
  const h = trace('mcp__playwright-mcp__browser_click', 'mcp__playwright-mcp__browser_click'); h.ask(); waiting(h.events);
});
test('a Native alias never guesses between unresolved same-ID calls in different steps', () => {
  const h = trace(); h.add('step/start', {turn: 1, step: 2}); h.call('call_lr5uj9l7', 'browser_action', 1, 2); h.ask();
  const p = projected(h.events); assert.deepEqual(p.records.map(r => r.state), ['running', 'running']); assert.notEqual(p.progress.progressPhase, 'approval');
  h.result('call_lr5uj9l7', 1, 1); h.ask('now-unique'); waiting(h.events);
});
test('unrelated and old decisions cannot release the exact current Native question', () => {
  const h = trace(); h.ask(); h.add('approval/decided', {id: 'unrelated', outcome: 'allowed-once'}); waiting(h.events);
  h.add('approval/decided', {id: 'native-control-question', outcome: 'allowed-once'});
  const p = projected(h.events); assert.equal(p.records[0]!.state, 'running'); assert.notEqual(p.progress.progressPhase, 'approval');
  assert.doesNotMatch(p.records[0]!.text, /成功|已执行/);
});
test('an exact rejection remains not-approved until the result and is not advertised as execution', () => {
  const h = trace(); h.ask(); h.add('approval/decided', {id: 'native-control-question', outcome: 'rejected'});
  const p = projected(h.events); assert.equal(p.records[0]!.state, 'not-approved'); assert.notEqual(p.progress.progressPhase, 'approval');
});
test('a result or formal terminal fences later Native questions for that call', () => {
  for (const ended of [false, true]) {
    const h = trace(); if (ended) h.add('turn/end', {turn: 1, reason: {kind: 'aborted'}}); else h.result(); h.ask();
    const p = projected(h.events); assert.notEqual(p.records[0]!.state, 'approval'); assert.notEqual(p.progress.progressPhase, 'approval');
  }
});
test('an old-turn decision cannot attach to a reused call ID in a later official turn', () => {
  const h = trace(); h.ask('old-question'); h.add('turn/end', {turn: 1, reason: {kind: 'aborted'}});
  h.start(2); h.call('call_lr5uj9l7', 'browser_observe', 2); h.ask('new-question'); h.add('approval/decided', {id: 'old-question', outcome: 'allowed-once'});
  waiting(h.events, 2); assert.equal(projected(h.events, 1).records[0]!.state, 'stopped', 'an aborted read-only observe retains the existing stopped contract');
});
test('runtime-context material and repeated projection do not clear an unresolved human question', () => {
  const h = trace(); h.ask(); h.add('user/message', {id: 'context-only', role: 'user', source: {kind: 'runtime-context', form: 'snapshot', sections: []}, content: []});
  waiting(h.events); waiting(structuredClone(h.events));
});

// Rejecting a Native continuation belongs to that exact call, not every other
// search/tool in its batch. Pending results/evidence are still retained.
test('a refused web_search Native continuation ends its own pending presentation before the result', () => {
  const h = trace('web_search'); h.ask(); h.add('approval/decided', {id: 'native-control-question', outcome: 'rejected'});
  const p = projected(h.events); assert.equal(p.records[0]!.state, 'not-approved');
  assert.match(p.progress.progressText, /正在结束本次操作/); assert.equal(p.progress.progressPhase, 'tool'); assert.equal(p.progress.searchInProgress, false);
});
test('one refused search continuation cannot mask another real search in the same batch', () => {
  const h = trace('web_search'); h.call('peer-search', 'web_search'); h.ask(); h.add('approval/decided', {id: 'native-control-question', outcome: 'rejected'});
  let p = projected(h.events); assert.deepEqual(p.records.map(r => r.state), ['not-approved', 'running']);
  assert.equal(p.progress.searchInProgress, true); assert.doesNotMatch(p.progress.progressText, /正在结束本次操作/);
  h.result(); p = projected(h.events); assert.equal(p.progress.searchInProgress, true); assert.equal(p.progress.progressPhase, 'search'); assert.match(p.progress.progressText, /正在搜索/);
});
test('one refused search continuation cannot end a different live tool', () => {
  const h = trace('web_search'); h.call('peer-action', 'browser_action'); h.ask(); h.add('approval/decided', {id: 'native-control-question', outcome: 'rejected'});
  let p = projected(h.events); assert.equal(p.progress.searchInProgress, false); assert.doesNotMatch(p.progress.progressText, /正在结束本次操作/);
  h.result(); p = projected(h.events); assert.equal(p.progress.progressPhase, 'tool'); assert.doesNotMatch(p.progress.progressText, /正在结束本次操作/); assert.equal(p.records.at(-1)!.state, 'running');
});
test('an allowed web_search continuation remains a real pending search until its result', () => {
  const h = trace('web_search'); h.ask(); h.add('approval/decided', {id: 'native-control-question', outcome: 'allowed-once'});
  const p = projected(h.events); assert.equal(p.records[0]!.state, 'running'); assert.equal(p.progress.searchInProgress, true);
  assert.equal(p.progress.progressPhase, 'search'); assert.match(p.progress.progressText, /正在搜索/);
});
