import assert from 'node:assert/strict';
import {test} from 'node:test';
import {projectExecutionRecords} from '../src/client/execution-records.ts';
import {projectTranscript, type TranscriptEvent} from '../src/client/transcript.ts';

function scenario(body: unknown, isError = false) {
  const events: TranscriptEvent[] = [];
  const add = (type: TranscriptEvent['type'], data: unknown) => events.push({seq: events.length + 1,
    time: 1790000000000 + events.length, type, data} as TranscriptEvent);
  add('turn/start', {turn: 1});
  add('user/message', {id: 'question', role: 'user', source: {kind: 'user', rpcId: 'directory-request'}, content: [{type: 'text', text: '有哪些资料？'}]});
  add('tool/call', {turn: 1, step: 1, callId: 'directory', name: 'list_page_sources', arguments: '{}'});
  add('tool/result', {turn: 1, step: 1, message: {toolCallId: 'directory', isError, content: [{type: 'text', text: JSON.stringify(body)}]}});
  add('turn/end', {turn: 1, reason: {kind: 'completed'}});
  return events;
}
test('a directory receipt proves only a metadata query, without body evidence or an unconfirmed-action notice', () => {
  const events = scenario({version: 1, total: 1, items: [{id: 'A', documentId: 'doc-A', title: 'Title', url: 'https://example.test/'}], nextCursor: null});
  const record = projectExecutionRecords(events).get(1)![0]!;
  assert.equal(record.readOnly, true); assert.equal(record.state, 'succeeded'); assert.equal(record.label, '查看来源目录');
  const row = projectTranscript(events).rows.find(r => r.kind === 'turn'); assert.ok(row?.kind === 'turn');
  assert.equal(row.actionNotice, undefined); assert.equal(row.evidence.reads?.length ?? 0, 0);
});
test('malformed directory output remains a visible read failure rather than a side-effect unknown', () => {
  for (const events of [scenario({version: 1, total: 1, items: [], nextCursor: 'loop'}), scenario({error: 'failed'}, true)]) {
    const record = projectExecutionRecords(events).get(1)![0]!;
    assert.equal(record.readOnly, true); assert.equal(record.state, 'failed'); assert.match(record.text, /未成功/);
    const row = projectTranscript(events).rows.find(r => r.kind === 'turn'); assert.ok(row?.kind === 'turn');
    assert.equal(row.actionNotice, undefined); assert.equal(row.evidence.reads?.length ?? 0, 0);
  }
});
