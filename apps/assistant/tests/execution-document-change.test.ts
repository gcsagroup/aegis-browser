import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createToolResultMessage, ToolCallId} from '@deepseek-ai/dsh-llm';
import {SessionSeq} from '@deepseek-ai/dsh-session/types';
import {projectExecutionRecords} from '../src/client/execution-records.ts';
import {projectTranscript, type TranscriptEvent} from '../src/client/transcript.ts';

const source = 'https://example.test/article';
const change = {sourceId: 'A', documentId: 'doc-A', url: source, status: 'document-changed',
  changeKind: 'same-document', inputStopped: true, truncated: false, nodes: [], view: null};
function project(body: object, options: {args?: object; isError?: boolean} = {}) {
  const args = {source_id: 'A', operation: 'click', node_id: 7, ref: '12345678-1234-1234-1234-123456789abc', ...options.args};
  const events = [
    {type: 'turn/start', data: {turn: 1}},
    {type: 'tool/call', data: {turn: 1, step: 1, callId: 'clicked', name: 'browser_action', arguments: JSON.stringify(args)}},
    {type: 'tool/result', surfaceOp: 'append', data: {turn: 1, step: 1, message: createToolResultMessage({callId: ToolCallId('clicked'), isError: options.isError ?? false,
      content: [{type: 'text', text: JSON.stringify(body)}]})}},
    {type: 'turn/end', data: {turn: 1, reason: {kind: 'completed'}}},
  ].map((event, i) => ({...event, seq: SessionSeq(i + 1), time: 1000 + i})) as TranscriptEvent[];
  const record = projectExecutionRecords(events).get(1)![0]!;
  const row = projectTranscript(events).rows.find(row => row.kind === 'turn');
  assert.ok(row?.kind === 'turn');
  return {record, row, events};
}

for (const changeKind of ['same-document', 'new-document'])
test(`an ordinary stopped click with a formal ${changeKind} receipt reports the page change without an unknown warning`, () => {
  const {record, row} = project({...change, changeKind});
  assert.equal(record.state, 'succeeded');
  assert.equal(record.text, '页面已变化');
  assert.equal(row.actionNotice, undefined);
  assert.equal(row.answers.length, 0, 'a page effect does not fabricate a completed answer');
});

for (const patch of [
  {inputStopped: false}, {status: 'unknown'}, {sourceId: 'other'}, {documentId: ''},
  {changeKind: 'guessed'}, {changeKind: ['new-document']}, {truncated: true}, {url: 'javascript:alert(1)'},
  {failureCode: 'kElementDisabled'}, {policyReason: 'sensitive-control'},
  {operationOutcome: 'unknown'}, {nodes: [{node_id: 7}]}, {view: {active: true}},
  {ref: '12345678-1234-1234-1234-123456789abc'},
  {submissionDispatch: 'attempted', submissionResult: 'not-established-by-click'},
]) test('a conflicting or unresolved page-change body stays unknown: ' + JSON.stringify(patch), () => {
  const {record, row} = project({...change, ...patch});
  assert.equal(record.state, 'unknown');
  assert.ok(row.actionNotice);
});

for (const options of [{isError: true}, {args: {operation: 'fill', text: 'query'}}, {args: {button: 'right'}}])
test('page change only settles an ordinary successful click: ' + JSON.stringify(options), () => {
  assert.equal(project(change, options).record.state, 'unknown');
});

test('an attempted submission that changed document remains an unverified submission', () => {
  const {record, row} = project({...change, changeKind: 'new-document', submissionDispatch: 'attempted',
    submissionResult: 'not-established-by-click; observe the actual page result'});
  assert.equal(record.state, 'unknown');
  assert.ok(row.actionNotice);
});

test('a settled page-change call does not erase another unverified click in the same turn', () => {
  const {events} = project(change);
  const first = events[1]! as Extract<TranscriptEvent, {type: 'tool/call'}>;
  const oldCall = {...first, seq: SessionSeq(2), data: {...first.data, callId: ToolCallId('unknown-click')}};
  const oldResult: TranscriptEvent = {type: 'tool/result', seq: SessionSeq(3), time: 1001, surfaceOp: 'append', data: {turn: 1, step: 1,
    message: createToolResultMessage({callId: ToolCallId('unknown-click'), isError: false,
      content: [{type: 'text', text: JSON.stringify({...change, status: 'unknown', inputStopped: false})}]})}};
  const combined = [events[0]!, oldCall, oldResult, ...events.slice(1)].map((event, i) => ({...event, seq: SessionSeq(i + 1)}));
  const records = projectExecutionRecords(combined).get(1)!;
  assert.equal(records[0]!.state, 'unknown'); assert.equal(records[0]!.resolved, undefined);
  assert.equal(records[1]!.state, 'succeeded');
});

test('a page-change effect does not resolve a previous preflight for the same complete command', () => {
  const {events} = project(change);
  const first = events[1]! as Extract<TranscriptEvent, {type: 'tool/call'}>;
  const callId = ToolCallId('preflight');
  const preflight = {...first, data: {...first.data, callId}};
  const rejected: TranscriptEvent = {type: 'tool/result', seq: SessionSeq(3), time: 1001, surfaceOp: 'append',
    data: {turn: 1, step: 1, error: {name: 'HarnessError', code: 'observation-required'},
      message: createToolResultMessage({callId, isError: true, content: [{type: 'text', text: 'Observation required'}]})}};
  const combined = [events[0]!, preflight, rejected, ...events.slice(1)].map((event, i) => ({...event, seq: SessionSeq(i + 1)}));
  const records = projectExecutionRecords(combined).get(1)!;
  assert.equal(records[0]!.state, 'not-dispatched');
  assert.equal(records[0]!.resolved, undefined, 'a page effect must not acquire another command confirmation');
  assert.equal(records[1]!.state, 'succeeded');
  const row = projectTranscript(combined).rows.find(row => row.kind === 'turn');
  assert.ok(row?.kind === 'turn'); assert.match(row.actionNotice ?? '', /未执行/);
});
