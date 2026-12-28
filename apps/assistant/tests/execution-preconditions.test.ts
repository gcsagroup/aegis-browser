import assert from 'node:assert/strict';
import {test} from 'node:test';
import {JSDOM} from 'jsdom';
import {projectExecutionRecords} from '../src/client/execution-records.ts';
import {projectTranscript, type TranscriptEvent} from '../src/client/transcript.ts';
import {createExecutionProcess} from '../src/client/execution-process.ts';

type Args = Record<string, unknown> | string;
const typed = {name: 'HarnessError', code: 'observation-required'};
const applied = (sourceId = 'A', extra: Record<string, unknown> = {}) => ({sourceId, documentId: 'doc-A', status: 'applied', inputStopped: true, view: {active: true, rootScroller: null}, nodes: [], ref: null, truncated: false, ...extra});
const verifiedFill = (node_id: number, actualValue: string) => applied('A', {
  url: 'https://example.test/form', fillVerification: {node_id, status: 'matched', actualValue},
});
function scenario(name = 'browser_activate_tab', args: Args = {source_id: 'A'}, error: unknown = typed) {
  const events: TranscriptEvent[] = []; let seq = 0;
  const add = (type: TranscriptEvent['type'], data: unknown) => {const event = {seq: ++seq, time: 1_790_000_000_000 + seq, type, data} as TranscriptEvent; events.push(event); return event;};
  const call = (id: string, tool: string, params: Args, turn = 1, step = 1) => add('tool/call', {turn, step, callId: id, name: tool, arguments: typeof params === 'string' ? params : JSON.stringify(params)});
  const result = (id: string, body: unknown, turn = 1, step = 1) => add('tool/result', {turn, step, message: {toolCallId: id, isError: false, content: [{type: 'text', text: JSON.stringify(body)}]}});
  const end = (turn = 1) => {add('assistant/message', {turn, step: 10, message: {role: 'assistant', content: [{type: 'text', text: '本轮步骤已结束。'}]}}); add('turn/end', {turn, reason: {kind: 'completed'}});};
  add('turn/start', {turn: 1}); add('step/start', {turn: 1, step: 1});
  add('user/message', {id: 'initial-input', role: 'user', source: {kind: 'user', rpcId: 'initial-request'}, content: [{type: 'text', text: '受控原输入'}]});
  call('first', name, args);
  const rejected = add('tool/result', {turn: 1, step: 1, message: {toolCallId: 'first', isError: true, content: [{type: 'text', text: 'Error: observation-required：本次未执行。'}]}, ...error === undefined ? {} : {error}});
  return {events, add, call, result, end, rejected, retry(params: Args = args, body = applied(), tool = name, turn = 1) {call('later', tool, params, turn, 3); result('later', body, turn, 3);}};
}
/** Replace a formal event immutably; ToolMessage fields stay readonly. */
function structuredResult(s: ReturnType<typeof scenario>, body: unknown) {
  const original = s.rejected;
  if (original.type !== 'tool/result') throw new Error('fixture must contain a ToolResult');
  const replacement: Extract<TranscriptEvent, {type: 'tool/result'}> = {
    ...original, data: {...original.data, error: undefined, message: {...original.data.message,
      isError: false, content: [{type: 'text', text: JSON.stringify(body)}]}},
  };
  const index = s.events.indexOf(original); assert.ok(index >= 0); s.events[index] = replacement;
}
const records = (events: TranscriptEvent[], turn = 1) => projectExecutionRecords(events).get(turn)!;
const first = (events: TranscriptEvent[]) => records(events)[0]!;
type TurnRow = Extract<ReturnType<typeof projectTranscript>['rows'][number], {kind: 'turn'}>;
const notice = (events: TranscriptEvent[], turn = 1) => projectTranscript(events).rows.find((row): row is TurnRow => row.kind === 'turn' && row.turn === turn);
const fill = (extra: Record<string, unknown> = {}) => ({source_id: 'A', operation: 'fill', ref: 'ref-a', node_id: 7, text: 'PRIVATE_FILL_VALUE', ...extra});

test('typed product preflight is not-dispatched while its original RPC error stays durable', () => {
  const s = scenario(); assert.equal(first(s.events).state, 'not-dispatched'); assert.match(first(s.events).text, /未执行/);
  assert.equal((s.rejected as Extract<TranscriptEvent, {type: 'tool/result'}>).data.message.isError, true);
});

test('active preflight does not flash a turn notice; an unresolved formal end discloses it', () => {
  const s = scenario(); assert.equal(notice(s.events)?.actionNotice, undefined);
  s.end(); assert.equal(notice(s.events)?.actionNotice, '操作记录：切换标签页未执行');
});

test('real observe then matched applied activation resolves only the current notice and preserves the rejected history row', () => {
  const s = scenario(); s.call('observe', 'browser_observe', {source_id: 'A'}, 1, 2); s.result('observe', {...applied(), status: 'observed', ref: 'new-ref'}, 1, 2);
  assert.equal(Reflect.get(first(s.events), 'resolved'), undefined); assert.equal(notice(s.events)?.actionNotice, undefined);
  s.retry(); s.end(); assert.equal(first(s.events).state, 'not-dispatched'); assert.equal(Reflect.get(first(s.events), 'resolved'), true);
  assert.equal(notice(s.events)?.actionNotice, undefined); assert.match(first(s.events).text, /未执行/);
  assert.deepEqual(records(structuredClone(s.events)), records(s.events), 'full cold replay yields the same facts');
});

for (const [label, params, tool, turn] of [
  ['different source', {source_id: 'B'}, 'browser_activate_tab', 1],
  ['different tool', {source_id: 'A'}, 'browser_switch_tab', 1],
  ['different turn', {source_id: 'A'}, 'browser_activate_tab', 2],
] as const) test(label + ' cannot resolve an earlier preflight', () => {
  const s = scenario(); if (turn === 2) {s.end(); s.add('turn/start', {turn: 2});}
  s.retry(params, applied(params.source_id), tool, turn); s.end(turn);
  assert.equal(Reflect.get(first(s.events), 'resolved'), undefined); assert.equal(notice(s.events)?.actionNotice, '操作记录：切换标签页未执行');
});

for (const [label, patch] of [['ref', {ref: 'ref-b'}], ['fill text', {text: 'OTHER_VALUE'}], ['node', {node_id: 8}]] as const)
  test('all args match: changing ' + label + ' does not resolve a fill preflight', () => {
    const params = fill(patch), s = scenario('browser_action', fill());
    s.retry(params, verifiedFill(Number(params.node_id), String(params.text))); s.end();
    assert.equal(Reflect.get(first(s.events), 'resolved'), undefined); assert.match(notice(s.events)?.actionNotice ?? '', /未执行/);
  });

test('flat primitive property order does not change a command, and sensitive values never enter records or DOM', () => {
  const args = fill(), s = scenario('browser_action', args);
  s.retry(Object.fromEntries(Object.entries(args).reverse()), verifiedFill(7, 'PRIVATE_FILL_VALUE')); s.end();
  assert.equal(Reflect.get(first(s.events), 'resolved'), true); assert.equal(notice(s.events)?.actionNotice, undefined);
  assert.doesNotMatch(JSON.stringify(records(s.events)), /PRIVATE_FILL_VALUE|ref-a|canonicalCommand|"args"/);
  const dom = new JSDOM('<body/>'), view = createExecutionProcess(dom.window.document); view.update(records(s.events), true, 'completed', 1000);
  assert.doesNotMatch(view.element.outerHTML, /PRIVATE_FILL_VALUE|ref-a/);
  assert.equal(view.element.textContent, ''); assert.equal(view.element.hidden, true);
  assert.equal(view.element.querySelector('button, .execution-list, .execution-viewport'), null, 'terminal presentation remains one line without a hidden disclosure');
  dom.window.close();
});

test('the real Native lines string array supports reordered own keys without reordering lines', () => {
  const args = {source_id: 'A', operation: 'fill', ref: 'ref-a', node_id: 7, lines: ['PRIVATE_LINE', '', '乙']}, s = scenario('browser_action', args);
  s.retry(Object.fromEntries(Object.entries(args).reverse()), verifiedFill(7, 'PRIVATE_LINE\n\n乙')); s.end();
  assert.equal(Reflect.get(first(s.events), 'resolved'), true); assert.equal(notice(s.events)?.actionNotice, undefined);
  assert.doesNotMatch(JSON.stringify(records(s.events)), /PRIVATE_LINE|"lines"/);
});
for (const lines of [['乙', '甲'], ['甲', '丙']]) test('different line contents/order cannot resolve ' + JSON.stringify(lines), () => {
  const args = {source_id: 'A', operation: 'fill', ref: 'ref-a', node_id: 7, lines: ['甲', '乙']}, s = scenario('browser_action', args);
  s.retry({...args, lines}, verifiedFill(7, lines.join('\n'))); s.end(); assert.equal(Reflect.get(first(s.events), 'resolved'), undefined);
});

for (const [label, args, name] of [
  ['nested object', {...fill(), unknown: {value: 1}}, 'browser_action'],
  ['other array', {...fill(), unknown: ['one']}, 'browser_action'],
  ['object in lines', {...fill(), lines: [{value: 'one'}]}, 'browser_action'],
  ['nested array in lines', {...fill(), lines: [['one']]}, 'browser_action'],
  ['lines on another tool', {source_id: 'A', lines: ['one']}, 'browser_activate_tab'],
  ['missing source', {}, 'browser_activate_tab'],
  ['invalid JSON', '{', 'browser_activate_tab'],
  ['over-budget arguments', JSON.stringify({...fill(), text: 'x'.repeat(9000)}), 'browser_action'],
  ['non-finite number', '{"source_id":"A","amount":1e400}', 'browser_activate_tab'],
] as const) test('unsupported command identity remains unresolved: ' + label, () => {
  const s = scenario(name, args); s.retry(args); s.end(); assert.equal(first(s.events).state, 'not-dispatched');
  assert.equal(Reflect.get(first(s.events), 'resolved'), undefined); assert.match(notice(s.events)?.actionNotice ?? '', /未执行/);
});

for (const [label, body] of [
  ['missing active', applied('A', {view: {rootScroller: null}})], ['inactive', applied('A', {view: {active: false}})],
  ['missing stop', applied('A', {inputStopped: undefined})], ['unconfirmed stop', applied('A', {inputStopped: false})],
  ['another receipt source', applied('B')], ['unknown receipt', applied('A', {status: 'unknown'})],
] as const) test('activation is not domain-confirmed with ' + label, () => {
  const s = scenario(); s.retry({source_id: 'A'}, body); s.end();
  assert.equal(Reflect.get(first(s.events), 'resolved'), undefined); assert.match(notice(s.events)?.actionNotice ?? '', /未执行/);
});

for (const [label, name, error] of [
  ['generic same code', 'browser_activate_tab', {name: 'Error', code: 'observation-required'}],
  ['different Host code', 'browser_activate_tab', {name: 'HarnessError', code: 'timeout'}],
  ['opaque MCP same code', 'mcp__playwright-mcp__browser_click', typed],
  ['plain text only', 'browser_activate_tab', null],
] as const) test(label + ' keeps unknown side effects visible immediately', () => {
  const s = scenario(name, {source_id: 'A'}, error); assert.equal(first(s.events).state, 'unknown');
  assert.match(notice(s.events)?.actionNotice ?? '', /结果未确认/);
});

test('a lost acknowledgement never joins the recoverable list even after matching domain success', () => {
  const s = scenario('browser_activate_tab', {source_id: 'A'}, {name: 'NativeChannelError', code: 'timeout'}); s.retry(); s.end();
  assert.equal(first(s.events).state, 'unknown'); assert.equal(Reflect.get(first(s.events), 'resolved'), undefined);
  assert.match(notice(s.events)?.actionNotice ?? '', /结果未确认/);
});

test('a duplicate result cannot overwrite the first preflight outcome or resolve itself', () => {
  const s = scenario(); s.result('first', applied()); s.end(); assert.equal(first(s.events).state, 'not-dispatched');
  assert.equal(Reflect.get(first(s.events), 'resolved'), undefined); assert.equal(notice(s.events)?.actionNotice, '操作记录：切换标签页未执行');
});


test('same official turn but a different admitted user input cannot resolve the earlier display segment', () => {
  const s = scenario(); s.add('step/start', {turn: 1, step: 3});
  s.add('user/message', {id: 'later-input', role: 'user', source: {kind: 'user', rpcId: 'later-request'}, content: [{type: 'text', text: '这是另一个输入'}]});
  s.retry(); s.end(); assert.equal(Reflect.get(first(s.events), 'resolved'), undefined);
  const rows = projectTranscript(s.events).rows.filter(row => row.kind === 'turn' && row.turn === 1);
  assert.equal(rows.length, 2, 'the real order projection owns two input segments within one execution turn');
  assert.deepEqual(rows.map(row => row.kind === 'turn' && row.questionId), ['initial-input', 'later-input']);
  assert.match(rows.map(row => row.kind === 'turn' ? row.actionNotice ?? '' : '').join(' '), /未执行/);
});

test('a runtime-context user-message is not a new human input boundary', () => {
  const s = scenario(); s.add('user/message', {id: 'runtime-context', role: 'user', source: {kind: 'runtime-context', form: 'snapshot', sections: []}, content: []});
  s.retry(); s.end(); assert.equal(Reflect.get(first(s.events), 'resolved'), true); assert.equal(notice(s.events)?.actionNotice, undefined);
});


for (const status of ['observation-required', 'invalid-target']) test('a strict existing structured ' + status + ' not-dispatched receipt uses the same category', () => {
  const s = scenario(); structuredResult(s, {status, operationDispatched: false, sourceId: 'A'});
  assert.equal(first(s.events).state, 'not-dispatched'); assert.equal(notice(s.events)?.actionNotice, undefined);
  s.retry(); s.end(); assert.equal(Reflect.get(first(s.events), 'resolved'), true); assert.equal(notice(s.events)?.actionNotice, undefined);
});

for (const body of [
  {status: 'observation-required', operationDispatched: true},
  {status: 'observation-required'},
  {status: 'other-status', operationDispatched: false},
  {status: 'observation-required', operationDispatched: false, operationOutcome: 'unknown'},
  {status: 'observation-required', operationDispatched: false, sourceId: 'B'},
]) test('malformed or contradictory structured preflight is not declassified: ' + JSON.stringify(body), () => {
  const s = scenario(); structuredResult(s, {...applied(), ...body});
  assert.equal(first(s.events).state, 'unknown');
});


test('a preflight result arriving after a new input cannot be resolved by that new input', () => {
  const s = scenario(), delayed = (s.rejected as Extract<TranscriptEvent, {type: 'tool/result'}>).data;
  s.events.pop(); // Replace the initially emitted result with one later formal result; sequence gaps are allowed in loaded windows.
  s.add('step/start', {turn: 1, step: 3});
  s.add('user/message', {id: 'later-input', role: 'user', source: {kind: 'user', rpcId: 'later-request'}, content: [{type: 'text', text: '新输入'}]});
  s.add('tool/result', delayed); s.retry(); s.end();
  assert.equal(first(s.events).state, 'not-dispatched'); assert.equal(Reflect.get(first(s.events), 'resolved'), undefined);
});

test('an old input late success cannot resolve the new input preflight', () => {
  const s = scenario(); s.call('old-success', 'browser_activate_tab', {source_id: 'A'}, 1, 2);
  s.add('step/start', {turn: 1, step: 3});
  s.add('user/message', {id: 'later-input', role: 'user', source: {kind: 'user', rpcId: 'later-request'}, content: [{type: 'text', text: '新输入'}]});
  s.call('new-preflight', 'browser_activate_tab', {source_id: 'A'}, 1, 3);
  const failure = structuredClone((s.rejected as Extract<TranscriptEvent, {type: 'tool/result'}>).data);
  s.add('tool/result', {...failure, step: 3, message: {...failure.message, toolCallId: 'new-preflight'}});
  s.result('old-success', applied(), 1, 2); s.end();
  const current = records(s.events).find(record => record.key.endsWith(':new-preflight'))!;
  assert.equal(current.state, 'not-dispatched'); assert.equal(Reflect.get(current, 'resolved'), undefined);
});
