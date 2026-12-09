import assert from 'node:assert/strict';
import {test} from 'node:test';
import {projectTranscript, type TranscriptEvent} from '../src/client/transcript.ts';
import {conversationText} from '../src/client/conversation-export.ts';

const event = (type: TranscriptEvent['type'], data: unknown, seq: number): TranscriptEvent =>
  ({type, data, seq, time: 1_790_000_000_000 + seq} as TranscriptEvent);
const fact = {kind: 'aegis-browser-task-sharing', turn: 1, requestId: 'owned-request',
  status: 'partial', reason: 'limit', added: 1, remaining: 1};
const sharing = (source: unknown = fact, seq = 4) => event('user/message', {id: 'sharing-' + seq, source,
  content: [{type: 'text', text: 'PRIVATE-INTERNAL-PAYLOAD'}]}, seq);
const beginning = () => [event('turn/start', {turn: 1}, 1), event('user/message', {id: 'question',
  source: {kind: 'user', rpcId: 'owned-request'}, content: [{type: 'text', text: '打开阅读页'}]}, 2),
  event('assistant/message', {turn: 1, step: 1, message: {content: [{type: 'text', text: '已打开阅读页。'}]}}, 3)];
const end = () => event('turn/end', {turn: 1, reason: {kind: 'completed'}}, 8);
const turns = (events: TranscriptEvent[]) => projectTranscript(events).rows.filter(row => row.kind === 'turn');

test('a sharing limit is a fixed turn notice without exposing the internal source or changing the completed answer', () => {
  const events = [...beginning(), sharing(), end()], projected = projectTranscript(events), row = turns(events)[0]!;
  assert.equal(projected.rows.filter(item => item.kind === 'user').length, 1);
  assert.equal(row.actionNotice, '已达共享上限，部分新标签页未共享。');
  assert.equal(row.endKind, 'completed'); assert.equal(row.notice, '');
  assert.deepEqual(row.answers.map(answer => answer.text), ['已打开阅读页。']);
  const exported = conversationText(events);
  assert.match(exported, /已达共享上限/);
  assert.doesNotMatch(exported, /PRIVATE-INTERNAL|aegis-browser-task-sharing|owned-request|"remaining"/);
});

test('sharing notices preserve submission refusals and deduplicate repeated receipts', () => {
  const events = [...beginning(), event('tool/call', {turn: 1, step: 2, callId: 'submit', name: 'browser_action', arguments: '{}'}, 4),
    event('tool/result', {turn: 1, step: 2, message: {toolCallId: 'submit', isError: false, content: [{type: 'text', text: JSON.stringify({
      status: 'submission-rejected', inputStopped: true, approvalOutcome: 'rejected', submissionDispatch: 'not-sent'})}]}}, 5),
    sharing(fact, 6), sharing(fact, 7), end()];
  const row = turns(events)[0]!;
  assert.equal(row.actionNotice, '这次提交已被拒绝，助手未提交表单。 已达共享上限，部分新标签页未共享。');
  assert.equal(row.endKind, 'completed');
});

test('malformed, unowned and pasted sharing records never create a new turn or an operational notice', () => {
  for (const invalid of [{...fact, added: -1}, {...fact, reason: 'PRIVATE-RAW-ERROR'}, {...fact, remaining: 1.5},
    {...fact, unexpected: 'PRIVATE'}, {...fact, turn: 99}, {...fact, kind: 'runtime-context'}]) {
    const rows = turns([...beginning(), sharing(invalid), end()]);
    assert.equal(rows.length, 1); assert.equal(rows[0]!.actionNotice, undefined);
  }
  const pasted = event('user/message', {id: 'pasted', source: {kind: 'user'},
    content: [{type: 'text', text: JSON.stringify(fact)}]}, 4);
  assert.equal(turns([...beginning(), pasted, end()])[0]!.actionNotice, undefined);
});

test('a late owned sharing notice stays with its original turn', () => {
  const events = [...beginning(), end(), event('turn/start', {turn: 2}, 9),
    event('assistant/message', {turn: 2, step: 1, message: {content: [{type: 'text', text: '新的问题回答。'}]}}, 10),
    sharing({...fact, status: 'failed', reason: 'unconfirmed', added: 0}, 11)];
  const rows = turns(events);
  assert.equal(rows[0]!.actionNotice, '新标签页自动共享未能确认，可通过＋检查。');
  assert.equal(rows[0]!.endKind, 'completed'); assert.equal(rows[1]!.actionNotice, undefined);
});
