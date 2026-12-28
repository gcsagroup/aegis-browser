import assert from 'node:assert/strict';
import {test} from 'node:test';
import {JSDOM} from 'jsdom';
import {compactExecutionGroups, executionGroupText, projectExecutionRecords, type ExecutionGroup} from '../src/client/execution-records.ts';
import {createExecutionProcess} from '../src/client/execution-process.ts';
import {projectTranscript, type TranscriptEvent} from '../src/client/transcript.ts';

function trace() {
  const events: TranscriptEvent[] = [];
  const add = (type: TranscriptEvent['type'], data: unknown) => {events.push({type, data, seq: events.length + 1, time: 1000 + events.length} as TranscriptEvent);};
  const call = (id: string, step = 1, name = 'web_search', args: unknown = {query: id}, turn = 1) => add('tool/call', {turn, step, callId: id, name, arguments: JSON.stringify(args)});
  const result = (id: string, step = 1, turn = 1) => add('tool/result', {turn, step, message: {toolCallId: id, isError: true, content: []}, error: {code: 'AEGIS_SEARCH_TIMEOUT'}});
  add('turn/start', {turn: 1});
  return {events, add, call, result, records: () => projectExecutionRecords(events, 1).get(1) ?? []};
}

for (const firstResult of ['a', 'b']) test(`one same-step search group survives ${firstResult}-first receipts without splitting or changing its first key`, () => {
  const h = trace(); h.call('a'); h.call('b');
  const before = compactExecutionGroups(h.records()); assert.equal(before.length, 1); const key = before[0]!.key;
  h.result(firstResult); const mixed = compactExecutionGroups(h.records());
  assert.equal(mixed.length, 1, 'a receipt settles one record, not the identity of its same-step row');
  assert.equal(mixed[0]!.key, key); assert.deepEqual(mixed[0]!.records.map(r => r.key), ['1:1:a', '1:1:b']);
  assert.match(executionGroupText(mixed[0]!), /^正在/);
  h.result(firstResult === 'a' ? 'b' : 'a'); const done = compactExecutionGroups(h.records());
  assert.equal(done.length, 1); assert.equal(done[0]!.key, key); assert.match(executionGroupText(done[0]!), /已完成$/);
  assert.deepEqual(done[0]!.records.map(r => r.state), ['failed', 'failed'], 'finished means receipts arrived, never business success');
});

for (const category of ['search', 'read'] as const) test(`a mixed ${category} row stays running even when its first record has settled`, () => {
  const h = trace(); const tool = category === 'search' ? 'web_search' : 'read_page';
  const args = (id: string) => category === 'search' ? {query: id} : {source_id: id, url: `https://${id}.example.test/article`};
  h.call('a', 1, tool, args('a')); h.call('b', 1, tool, args('b')); h.result('a');
  const records = h.records(), saved = structuredClone(records);
  const group: ExecutionGroup = {key: records[0]!.key, records, label: category === 'search' ? '搜索a、b' : '读取a.example.test、b.example.test'};
  assert.match(executionGroupText(group), /^正在/, 'all members, not just the first result, determine whether work is still pending');
  assert.doesNotMatch(executionGroupText(group), /已完成/); assert.deepEqual(records, saved, 'the compact label must not rewrite record facts');
});

test('reverse results and a new batch update one activity line without replacing it or moving the answer', t => {
  const dom = new JSDOM('<body><main><p class="answer">ANSWER_BODY</p></main></body>'); t.after(() => dom.window.close());
  const view = createExecutionProcess(dom.window.document), answer = dom.window.document.querySelector('.answer')!;
  answer.before(view.element);
  const progress = dom.window.document.createElement('p'); progress.className = 'turn-progress'; progress.setAttribute('role', 'status');
  const h = trace(), render = () => {
    view.update(h.records(), false); progress.textContent = projectTranscript(h.events, {live: true}).progressText; view.activity(progress);
    assert.equal(view.element.nextElementSibling, answer); assert.equal(view.element.querySelector('[role=status]'), progress);
    assert.equal(view.element.querySelector('button,[aria-expanded],.execution-list,.execution-item'), null);
  };
  const observer = new dom.window.MutationObserver(() => {}); observer.observe(answer.parentElement!, {childList: true}); t.after(() => observer.disconnect());
  h.call('a'); h.call('b'); render(); const firstKey = compactExecutionGroups(h.records())[0]!.key;
  h.result('b'); render(); assert.match(progress.textContent!, /正在搜索/);
  h.result('a'); render(); assert.equal(compactExecutionGroups(h.records())[0]!.key, firstKey);
  h.call('c', 2); h.call('d', 2); render();
  assert.deepEqual(compactExecutionGroups(h.records()).map(group => group.key), [firstKey, '1:2:c'], 'new batch appends facts without rewriting the earlier group');
  h.result('c', 2); render(); assert.match(progress.textContent!, /正在搜索/); assert.match(progress.textContent!, /d/);
  h.result('d', 2); render();
  const groups = compactExecutionGroups(h.records()); assert.equal(groups[0]!.key, firstKey);
  assert.ok(groups.every(group => /已完成$/.test(executionGroupText(group))));
  assert.deepEqual(h.records().map(record => record.state), ['failed', 'failed', 'failed', 'failed'], 'one-line presentation never rewrites failure facts');
  assert.deepEqual(observer.takeRecords().flatMap(m => [...m.removedNodes]), [], 'receipts and a new batch never detach the activity slot or answer');
  assert.equal(answer.textContent, 'ANSWER_BODY');
});

test('approval, writes, different steps and turns remain barriers rather than reorder candidates', () => {
  const h = trace(); h.call('a'); h.call('approval');
  h.add('approval/asked', {id: 'approval-id', toolName: 'web_search', callId: 'approval'}); h.call('b');
  h.call('write', 1, 'browser_action', {source_id: 'A', operation: 'fill', text: 'fixture'}); h.call('c'); h.call('d', 2);
  const first = h.records(); h.add('turn/start', {turn: 2}); h.call('other-turn', 2, 'web_search', {query: 'other'}, 2);
  const second = projectExecutionRecords(h.events, 2).get(2)!;
  const groups = compactExecutionGroups([...first, ...second]);
  assert.deepEqual(groups.map(g => g.key), ['1:1:a', '1:1:approval', '1:1:b', '1:1:write', '1:1:c', '1:2:d', '2:2:other-turn']);
  assert.ok(groups.every(g => g.records.length === 1)); assert.match(executionGroupText(groups[1]!), /等待你确认/);
});

test('reading still needs a safe subject and never merges across opening a tab', () => {
  const h = trace(); h.call('read-a', 1, 'read_page', {source_id: 'A', url: 'https://a.example.test/article'});
  h.call('open', 1, 'browser_open_tab', {source_id: 'A', url: 'https://b.example.test/'});
  h.call('read-b', 1, 'read_page', {source_id: 'B', url: 'https://b.example.test/article'});
  h.call('no-subject', 1, 'read_page', {source_id: 'B'}); h.call('read-c', 1, 'read_page', {source_id: 'C', url: 'https://c.example.test/article'});
  assert.deepEqual(compactExecutionGroups(h.records()).map(g => g.key), ['1:1:read-a', '1:1:open', '1:1:read-b', '1:1:no-subject', '1:1:read-c']);
});

test('unsettled stopped history never fabricates all-receipts-completed', () => {
  const h = trace(); h.call('a'); h.call('b'); h.add('turn/end', {turn: 1, reason: {kind: 'aborted', reason: {kind: 'user'}}});
  const groups = compactExecutionGroups(h.records()); assert.equal(groups.length, 1); assert.doesNotMatch(executionGroupText(groups[0]!), /正在|已完成/);
  assert.ok(groups[0]!.records.every(r => r.state === 'stopped' && !r.settled));
});

test('compact completion preserves failed search facts and a separate unknown side-effect notice', () => {
  const h = trace(); h.call('a'); h.call('b'); h.result('b'); h.result('a');
  h.call('click', 2, 'browser_action', {source_id: 'A', operation: 'click'}); h.result('click', 2);
  h.add('turn/end', {turn: 1, reason: {kind: 'completed'}});
  const records = h.records(), saved = structuredClone(records), groups = compactExecutionGroups(records);
  assert.equal(groups.length, 2); assert.match(executionGroupText(groups[0]!), /已完成$/); assert.match(executionGroupText(groups[1]!), /结果未确认/);
  assert.deepEqual(records, saved); assert.deepEqual(records.map(r => r.state), ['failed', 'failed', 'unknown']);
  const row = projectTranscript(h.events).rows.find(r => r.kind === 'turn'); assert.ok(row?.kind === 'turn');
  assert.equal(row.evidence.searches.length, 2); assert.ok(row.evidence.searches.every(s => s.display.error === 'AEGIS_SEARCH_TIMEOUT'));
  assert.match(row.actionNotice ?? '', /结果未确认/);
});
