import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseActionResult, type BrowserActionRequest } from '../src/browser/actions.ts';

const request: BrowserActionRequest = { sessionId: 'fixture-session', requestId: 'fixture-request',
  sourceId: 'A', documentId: 'document-A', signal: new AbortController().signal,
  query: { operation: 'fill', ref: '12345678-1234-1234-1234-123456789abc', nodeId: 7,
    text: '60', feedback: 'current-native-value' } };
const url = 'https://example.test/fixture';
const applied = { sourceId: 'A', documentId: 'document-A', url, status: 'applied',
  ref: null, nodes: [], view: null, truncated: false, inputStopped: true };
const marked = { ...applied, feedbackMode: 'current-native-value' };

test('native feedback is an optional fixed policy fact bound to the requested fill result', () => {
  assert.equal(parseActionResult(marked, request, url).feedbackMode, 'current-native-value');
  assert.equal(parseActionResult(applied, request, url).feedbackMode, undefined,
    'ordinary Text or default policy need not select native feedback');
  const normal: BrowserActionRequest = { ...request, query: { operation: 'fill',
    ref: request.query.ref, nodeId: 7, text: 'ordinary text' } };
  assert.equal(parseActionResult(applied, normal, url).status, 'applied');
  assert.throws(() => parseActionResult(marked, normal, url), /结果无效/);
  for (const feedbackMode of [null, false, true, '', 'verified', 'current-value', 0, {}])
    assert.throws(() => parseActionResult({ ...marked, feedbackMode }, request, url), /结果无效/);
  for (const query of [{ operation: 'click', ref: request.query.ref, nodeId: 7, feedback: 'current-native-value' },
    { operation: 'scroll', ref: request.query.ref, direction: 'down', amount: 100, feedback: 'current-native-value' }])
    assert.throws(() => parseActionResult(marked, { ...request, query } as BrowserActionRequest, url), /结果无效/);
});

test('native feedback cannot upgrade failed, changed, unknown, unstopped or foreign results', () => {
  for (const changed of [{ status: 'unknown' }, { status: 'not-applied', failureCode: 'kSelectNoSuchOption' },
    { status: 'document-changed', changeKind: 'same-document' }, { status: 'requires-user', policyReason: 'sensitive-control' },
    { inputStopped: false }, { sourceId: 'B' }, { documentId: 'document-B' }, { url: 'https://other.test/' },
    { unexpected: true }])
    assert.throws(() => parseActionResult({ ...marked, ...changed }, request, url), /结果无效/);
  const observed = { ...marked, status: 'observed', ref: request.query.ref, nodes: [],
    view: { active: true, rootScroller: null } };
  assert.throws(() => parseActionResult(observed,
    { ...request, query: { operation: 'observe' } }, url), /结果无效/);
});
