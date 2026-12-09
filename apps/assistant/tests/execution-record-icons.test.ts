import assert from 'node:assert/strict';
import {test} from 'node:test';
import {projectExecutionRecords} from '../src/client/execution-records.ts';
import type {TranscriptEvent} from '../src/client/transcript.ts';

test('formal tool names and operation kinds choose glyphs without interpreting display text', () => {
  const expected: [string, Record<string, unknown>, string][] = [
    ['web_search', {query: '点击网页，下载文件'}, 'search'], ['read_page', {source_id: 'A'}, 'page'],
    ['browser_action', {operation: 'click'}, 'click'], ['browser_action', {operation: 'fill'}, 'edit'],
    ['browser_set_checked', {}, 'check'], ['browser_save_link', {}, 'download'], ['unrecognized_tool', {}, 'settings'], ['constructor', {}, 'settings'], ['toString', {}, 'settings'],
  ];
  const events = [{type: 'turn/start', data: {turn: 1}, seq: 0, time: 1}, ...expected.map(([name, args], i) => ({
    type: 'tool/call', data: {turn: 1, step: 1, callId: 'glyph-' + i, name, arguments: JSON.stringify(args)}, seq: i + 1, time: i + 2,
  }))] as TranscriptEvent[];
  assert.deepEqual(projectExecutionRecords(events, 1).get(1)!.map(record => Reflect.get(record, 'icon')), expected.map(item => item[2]));
});
