import assert from 'node:assert/strict';
import {test} from 'node:test';
import {projectExecutionRecords} from '../src/client/execution-records.ts';
import {projectTranscript, type TranscriptEvent} from '../src/client/transcript.ts';

const destination = 'https://second.example/paper';
function receipt(operation: 'navigate' | 'activate', targetId = 'origin', extra: object = {}) {
  return {kind: 'aegis-browser-navigation', operation, sourceId: 'origin', targetId, dispatch: 'dispatched',
    navigation: operation === 'activate' ? {status: 'not-requested'} : {status: 'committed', displayUrl: destination},
    presentation: {status: 'shown'}, ...extra};
}
function project(name: 'browser_navigate' | 'browser_activate_tab', args: object, value: object, isError = false) {
  const events: TranscriptEvent[] = [];
  const add = (type: TranscriptEvent['type'], data: unknown) => events.push({type, data, seq: events.length + 1, time: 1000 + events.length} as TranscriptEvent);
  add('turn/start', {turn: 1});
  add('tool/call', {turn: 1, step: 1, callId: 'navigation', name, arguments: JSON.stringify(args)});
  add('tool/result', {turn: 1, step: 1, message: {toolCallId: 'navigation', isError, content: [{type: 'text', text: JSON.stringify(value)}]}});
  add('turn/end', {turn: 1, reason: {kind: 'completed'}});
  const record = projectExecutionRecords(events).get(1)![0]!;
  const row = projectTranscript(events).rows.find(row => row.kind === 'turn'); assert.ok(row?.kind === 'turn');
  return {record, row};
}

test('verified browser navigation in the original tab has no false unknown notice even without a model-supplied source', () => {
  const {record, row} = project('browser_navigate', {url: destination}, receipt('navigate'));
  assert.equal(record.state, 'succeeded'); assert.equal(record.icon, 'page'); assert.equal(row.actionNotice, undefined);
});

test('a foreground new-page receipt must match the explicitly requested new target', () => {
  const {record, row} = project('browser_navigate', {source_id: 'origin', url: destination, target: 'new'},
    receipt('navigate', 'actual-child', {createdTabId: 'actual-child'}));
  assert.equal(record.state, 'succeeded'); assert.equal(row.actionNotice, undefined);
});

test('browser-level activation correlates the requested target, not the original anchor', () => {
  const {record, row} = project('browser_activate_tab', {source_id: 'actual-child'}, receipt('activate', 'actual-child'));
  assert.equal(record.state, 'succeeded'); assert.equal(row.actionNotice, undefined);
});

for (const extra of [
  {navigation: {status: 'error', displayUrl: destination}},
  {presentation: {status: 'not-shown'}},
]) test('an explicit negative navigation/display fact stays a failed step: ' + JSON.stringify(extra), () => {
  const {record, row} = project('browser_navigate', {source_id: 'origin', url: destination}, receipt('navigate', 'origin', extra));
  assert.equal(record.state, 'failed'); assert.ok(row.actionNotice);
});

test('a stable non-dispatch fact is not an unknown side effect', () => {
  const value = receipt('navigate', 'origin', {dispatch: 'not-dispatched', navigation: {status: 'unknown'}, presentation: {status: 'unknown'}});
  const {record, row} = project('browser_navigate', {source_id: 'origin', url: destination}, value);
  assert.equal(record.state, 'not-dispatched'); assert.ok(row.actionNotice?.includes('未执行'));
});

test('activation rejected before dispatch stays non-dispatched when its closed target has no live identity', () => {
  const value = receipt('activate', 'actual-child', {targetId: undefined, dispatch: 'not-dispatched', presentation: {status: 'unknown'}});
  const {record, row} = project('browser_activate_tab', {source_id: 'actual-child'}, value);
  assert.equal(record.state, 'not-dispatched'); assert.ok(row.actionNotice?.includes('未执行'));
});
for (const item of [
  {label: 'a different live target', args: {source_id: 'actual-child'}, value: receipt('activate', 'other', {dispatch: 'not-dispatched', presentation: {status: 'unknown'}})},
  {label: 'missing requested identity', args: {}, value: receipt('activate', 'actual-child', {targetId: undefined, dispatch: 'not-dispatched', presentation: {status: 'unknown'}})},
]) test('a non-dispatched activation still requires valid call correlation: ' + item.label, () => {
  assert.equal(project('browser_activate_tab', item.args, item.value).record.state, 'unknown');
});

for (const item of [
  {label: 'an uncommitted target', args: {url: destination}, value: receipt('navigate', 'origin', {navigation: {status: 'unknown'}})},
  {label: 'a wrong original source', args: {source_id: 'other', url: destination}, value: receipt('navigate')},
  {label: 'new page instead of default current', args: {url: destination}, value: receipt('navigate', 'actual-child', {createdTabId: 'actual-child'})},
  {label: 'the old tab instead of explicit new', args: {url: destination, target: 'new'}, value: receipt('navigate')},
  {label: 'a private raw Native result', args: {url: destination}, value: receipt('navigate', 'origin', {token: 'PRIVATE-NAVIGATION-TOKEN-CANARY'})},
]) test('uncertain or mismatched browser navigation cannot become completed: ' + item.label, () => {
  const {record, row} = project('browser_navigate', item.args, item.value);
  assert.equal(record.state, 'unknown'); assert.ok(row.actionNotice?.includes('未确认'));
  assert.doesNotMatch(record.text, /PRIVATE-NAVIGATION-TOKEN-CANARY/);
});

test('a canceled tool result never becomes successful from a receipt-shaped body', () => {
  const {record, row} = project('browser_navigate', {url: destination}, receipt('navigate'), true);
  assert.equal(record.state, 'unknown'); assert.ok(row.actionNotice?.includes('未确认'));
});

function navigationRetry(options: {anchor?: string; target?: string; input?: boolean; uncertain?: boolean} = {}) {
  const events: TranscriptEvent[] = [];
  const add = (type: TranscriptEvent['type'], data: unknown) => events.push({type, data, seq: events.length + 1, time: 2000 + events.length} as TranscriptEvent);
  const call = (id: string, step: number, args: object, value: object) => {
    add('tool/call', {turn: 1, step, callId: id, name: 'browser_navigate', arguments: JSON.stringify(args)});
    add('tool/result', {turn: 1, step, message: {toolCallId: id, isError: false, content: [{type: 'text', text: JSON.stringify(value)}]}});
  };
  add('turn/start', {turn: 1});
  call('preflight', 1, {url: destination}, receipt('navigate', 'origin', {dispatch: options.uncertain ? 'unknown' : 'not-dispatched', navigation: {status: 'unknown'}, presentation: {status: 'unknown'}}));
  if (options.input) add('user/message', {id: 'later-input', role: 'user', source: {kind: 'user', rpcId: 'later-request'}, content: [{type: 'text', text: '另一个输入'}]});
  const anchor = options.anchor ?? 'origin', isNew = options.target === 'new';
  call('retry', 2, {url: destination, ...options.target ? {target: options.target} : {}},
    receipt('navigate', isNew ? 'actual-child' : anchor, {sourceId: anchor, ...isNew ? {createdTabId: 'actual-child'} : {}}));
  add('turn/end', {turn: 1, reason: {kind: 'completed'}});
  return {first: projectExecutionRecords(events).get(1)![0]!, rows: projectTranscript(events).rows};
}

test('an omitted-source exact retry resolves its preflight only with the same verified anchor', () => {
  const {first, rows} = navigationRetry(); assert.equal(first.state, 'not-dispatched'); assert.equal(first.resolved, true);
  assert.ok(rows.every(row => row.kind !== 'turn' || row.actionNotice === undefined));
});
for (const [label, options] of [
  ['different frozen anchor', {anchor: 'other'}], ['different target mode', {target: 'new'}],
  ['a new human input', {input: true}], ['unknown original dispatch', {uncertain: true}],
] as const) test('an omitted source does not erase ' + label, () => {
  const {first, rows} = navigationRetry(options); assert.equal(first.resolved, undefined);
  assert.ok(rows.some(row => row.kind === 'turn' && row.actionNotice));
});

for (const source_id of [null, '']) test('an invalid explicit source is not replaced by the receipt anchor: ' + source_id, () => {
  const {record} = project('browser_navigate', {url: destination, source_id}, receipt('navigate'));
  assert.equal(record.state, 'unknown');
});
