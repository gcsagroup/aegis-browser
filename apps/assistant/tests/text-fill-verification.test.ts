import assert from 'node:assert/strict';
import {test} from 'node:test';
import {browserFillText, readFillVerification, verifyFilledText} from '../src/browser/action-feedback.ts';
import type {BrowserActionResult} from '../src/browser/actions.ts';

// Pure producer/consumer evidence contracts. Real tool execution and Native
// side effects remain covered by the separate Host and renderer regressions.
const source = {sourceId: 'A', documentId: 'document-A', url: 'https://example.test/form', nodeId: 7, controlType: 10};
const ref = '12345678-1234-1234-1234-123456789abc';
const field = (value: unknown, extra: Record<string, unknown> = {}) => ({node_id: 7, form_control_type: 10, field_value: value, ...extra});
function observation(nodes: readonly Record<string, unknown>[], change: {
  sourceId?: string; documentId?: string; url?: string; truncated?: boolean; inputStopped?: boolean;
} = {}): BrowserActionResult {
  return {sourceId: source.sourceId, documentId: source.documentId, url: source.url,
    status: 'observed', inputStopped: true, ref, nodes, truncated: false,
    view: {active: true, rootScroller: null}, ...change};
}
function receipt(fillVerification: unknown, change: Record<string, unknown> = {}): Record<string, unknown> {
  return {sourceId: source.sourceId, documentId: source.documentId, url: source.url,
    status: 'applied', inputStopped: true, fillVerification, ...change};
}
const args = (text = '目标文字'): Record<string, unknown> => ({operation: 'fill', source_id: source.sourceId, node_id: 7, text});

test('fill text aliases and lines preserve exact Unicode, empty values and actual newlines', () => {
  const rows: {name: string; input: Record<string, unknown>; expected: string}[] = [
    {name: 'text', input: {operation: 'fill', text: '小明🙂'}, expected: '小明🙂'},
    {name: 'fill alias', input: {operation: 'fill', fill: '小明🙂'}, expected: '小明🙂'},
    {name: 'identical aliases', input: {operation: 'fill', text: '值', fill: '值'}, expected: '值'},
    {name: 'clear', input: {operation: 'fill', text: ''}, expected: ''},
    {name: 'empty line', input: {operation: 'fill', lines: ['']}, expected: ''},
    {name: 'multiline', input: {operation: 'fill', lines: ['第一行', '', '第三行']}, expected: '第一行\n\n第三行'},
    {name: 'literal backslash', input: {operation: 'fill', text: 'one\\ntwo'}, expected: 'one\\ntwo'},
    {name: 'boundary', input: {operation: 'fill', text: 'x'.repeat(4000)}, expected: 'x'.repeat(4000)},
  ];
  for (const row of rows) assert.equal(browserFillText(row.input), row.expected, row.name);
  for (const input of [
    {}, {operation: 'click', text: 'value'}, {operation: 'fill'},
    {operation: 'fill', text: 'a', fill: 'b'}, {operation: 'fill', fill: 7},
    {operation: 'fill', text: 'a', lines: ['a']}, {operation: 'fill', fill: 'a', lines: ['a']},
    {operation: 'fill', lines: []}, {operation: 'fill', lines: [1]}, {operation: 'fill', lines: 'one'},
    {operation: 'fill', text: 'x'.repeat(4001)}, {operation: 'fill', lines: ['x'.repeat(4001)]},
  ]) assert.equal(browserFillText(input), undefined);
});

test('one exact complete field proves the current value, including known empty and truncated surrounding content', () => {
  for (const text of ['目标文字', '', '第一行\n第二行', 'one\\ntwo']) {
    const observed = observation([field(text)]), original = structuredClone(observed);
    const proof = verifyFilledText(source, text, observed);
    assert.deepEqual(proof, {node_id: 7, status: 'matched', actualValue: text});
    assert.equal(readFillVerification(receipt(proof), args(text)), 'matched');
    assert.deepEqual(observed, original, 'value proof must not rewrite or repair the observation');
  }
  const surroundTruncated = verifyFilledText(source, '目标文字', observation([field('目标文字')], {truncated: true}));
  assert.deepEqual(surroundTruncated, {node_id: 7, status: 'matched', actualValue: '目标文字'},
    'global truncation does not mean the unique target field_value is incomplete');
  const search = {...source, controlType: 8};
  assert.deepEqual(verifyFilledText(search, '搜索文字', observation([field('搜索文字', {form_control_type: 8})])),
    {node_id: 7, status: 'matched', actualValue: '搜索文字'});
  assert.deepEqual(verifyFilledText(source, 'one\\ntwo', observation([field('one\ntwo')])),
    {node_id: 7, status: 'mismatched', actualValue: 'one\ntwo'}, 'no unescaping is allowed while comparing values');
});

test('a foreign, sensitive, incomplete, replaced or ambiguous field cannot produce a match', () => {
  const rows: {name: string; observed: BrowserActionResult | undefined}[] = [
    {name: 'no observation', observed: undefined},
    {name: 'another source', observed: observation([field('目标文字')], {sourceId: 'B'})},
    {name: 'another document', observed: observation([field('目标文字')], {documentId: 'document-B'})},
    {name: 'another URL', observed: observation([field('目标文字')], {url: 'https://example.test/other'})},
    {name: 'input stop unconfirmed', observed: observation([field('目标文字')], {inputStopped: false})},
    {name: 'target missing', observed: observation([])},
    {name: 'replacement node', observed: observation([field('目标文字', {node_id: 8})])},
    {name: 'same kind but another type', observed: observation([field('目标文字', {form_control_type: 8})])},
    {name: 'sensitive', observed: observation([field('目标文字', {is_sensitive_control: true})])},
    {name: 'truncated field equals expected prefix', observed: observation([field('目标文字', {field_value_incomplete: true})])},
    {name: 'value missing', observed: observation([{node_id: 7, form_control_type: 10}])},
    {name: 'non-string value', observed: observation([field(7)])},
    {name: 'two identical IDs', observed: observation([field('目标文字'), field('目标文字')])},
    {name: 'two conflicting IDs', observed: observation([field('目标文字'), field('other')])},
    {name: 'oversized value', observed: observation([field('x'.repeat(4001))])},
    {name: 'dispatch is not an observation', observed: {sourceId: 'A', documentId: 'document-A', url: source.url,
      status: 'applied', inputStopped: true, ref: null, nodes: [], truncated: false, view: null}},
  ];
  for (const row of rows) {
    const proof = verifyFilledText(source, '目标文字', row.observed);
    assert.deepEqual(proof, {node_id: 7, status: 'unavailable'}, row.name);
    assert.equal(readFillVerification(receipt(proof), args()), undefined, row.name + ' cannot become UI success');
  }
  assert.deepEqual(verifyFilledText({...source, controlType: undefined}, '目标文字', observation([field('目标文字')])),
    {node_id: 7, status: 'unavailable'}, 'unknown original control type cannot be inferred from the new observation');
});

test('the UI evidence reader rejects self-contradictory or unpaired fill proofs', () => {
  const matched = {node_id: 7, status: 'matched', actualValue: '目标文字'};
  const changed = verifyFilledText(source, '目标文字', observation([field('实际未改')]));
  assert.deepEqual(changed, {node_id: 7, status: 'mismatched', actualValue: '实际未改'});
  assert.equal(readFillVerification(receipt(changed), args()), 'mismatched');
  for (const proof of [
    undefined, null, [], {}, {node_id: 7, status: 'matched'},
    {...matched, actualValue: '实际未改'}, {...matched, node_id: 8}, {...matched, actualValue: 7},
    {...matched, status: 'mismatched'}, {...matched, status: 'verified'}, {...matched, status: ['matched']},
    {...matched, extra: true}, {...matched, actualValue: 'x'.repeat(4001)},
  ]) assert.equal(readFillVerification(receipt(proof), args()), undefined);
  for (const change of [
    {status: 'unknown'}, {status: 'document-changed'}, {status: 'not-applied'},
    {inputStopped: false}, {sourceId: 'B'}, {documentId: ''},
  ]) assert.equal(readFillVerification(receipt(matched, change), args()), undefined);
  assert.equal(readFillVerification(receipt(matched), {...args(), operation: 'click'}), undefined);
  assert.equal(readFillVerification(receipt(matched), {...args(), text: '目标文字', fill: 'another'}), undefined);
  assert.equal(readFillVerification(receipt(matched), {...args(), node_id: 0}), undefined);
  assert.equal(readFillVerification(receipt({node_id: 7, status: 'matched', actualValue: 'first\n\nlast'}),
    {operation: 'fill', source_id: 'A', node_id: 7, lines: ['first', '', 'last']}), 'matched');
  assert.equal(readFillVerification(receipt(matched), {operation: 'fill', source_id: 'A', node_id: 7, fill: '目标文字'}), 'matched');
});

test('missing or invalid source identities never match merely because both sides agree', () => {
  const proof = {node_id: 7, status: 'matched', actualValue: '目标文字'};
  const noSource = receipt(proof);
  delete noSource.sourceId;
  assert.equal(readFillVerification(noSource, {operation: 'fill', node_id: 7, text: '目标文字'}), undefined);
  for (const id of ['', 'A\u0000', 'x'.repeat(257)]) {
    assert.equal(readFillVerification(receipt(proof, {sourceId: id}), {...args(), source_id: id}), undefined);
  }
});
