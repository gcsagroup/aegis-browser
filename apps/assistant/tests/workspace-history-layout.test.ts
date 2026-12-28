import assert from 'node:assert/strict';
import {test} from 'node:test';
import {archiveWorkspaceLayout} from '../src/host/browser-observation-retention.ts';

const nodes = [
  ...Array.from({length: 25}, (_, node_id) => ({node_id, kind: 1, in_viewport: true})),
  {node_id: 30, text: '72', kind: 2, link_url_complete: 'https://example.org', in_viewport: true},
  {node_id: 31, field_value: 'abc', label: 'field', is_checked: false, is_disabled: true},
];
const snapshot = {targetId:'tab-1',documentId:'d',action:{inputStopped:true, status:'observed', ref:'once',
  documentId:'d',sourceId:'tab-1',nodes}};
test('old action layouts retain text, values, links and failure facts, never create a live ref', () => {
  const result = {nativeError:{delivery:'refused'}, action:{status:'unknown'}, nextObservation:snapshot};
  const prefix = 'Error: not dispatched\n';
  const body = prefix + JSON.stringify(result);
  const compact = archiveWorkspaceLayout(body,true)!;
  assert.ok(compact.startsWith(prefix));
  const parsed = JSON.parse(compact.slice(prefix.length));
  assert.deepEqual(parsed.nativeError,result.nativeError);
  assert.deepEqual(parsed.action,result.action);
  assert.equal(parsed.nextObservation.action.ref,undefined);
  assert.deepEqual(parsed.nextObservation.action.historicalNodes,
    [{node_id:30,kind:2,text:'72',link_url_complete:'https://example.org'}, nodes.at(-1)]);
  assert.equal(archiveWorkspaceLayout(compact,true),undefined);
  assert.equal(archiveWorkspaceLayout(JSON.stringify({...snapshot,targetId:'other'}),false),undefined);
  assert.equal(archiveWorkspaceLayout('broken',false),undefined);
});
