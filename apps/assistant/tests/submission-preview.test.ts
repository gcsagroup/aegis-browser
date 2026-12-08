import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseActionApproval, parsePreparedSubmission, parseSubmissionPreview } from '../src/browser/action-permission.ts';

const preview = { destination: 'https://example.test/submit', method: 'POST', submitterLabel: 'Submit', fields: [{ label: 'Name', value: 'Test User' }] };
test('submission preview rejects ambiguous method, unsafe URL, oversized or malformed values at the Native/UI boundary', () => {
  for (const value of [{ ...preview, method: ['POST'] }, { ...preview, method: 'post' },
    { ...preview, destination: 'javascript:alert(1)' }, { ...preview, destination: 'https://secret@example.test/' },
    { ...preview, fields: [{ label: 'Name', value: 'x'.repeat(4097) }] },
    { ...preview, fields: [{ label: 'Name', value: '汉'.repeat(1400) }] },
    { ...preview, fields: [{ label: 'Name', value: 'ok\u0000wrong' }] }, { ...preview, extra: true }]) {
    assert.throws(() => parseSubmissionPreview(value));
  }
  assert.throws(() => parsePreparedSubmission({ challenge: '-'.repeat(36), preview }));
  const input = { ...preview, fields: preview.fields.map(field => ({ ...field })) };
  const snapshot = parseActionApproval({ version: 1, pending: { id: 'id', sessionId: 'sid', requestId: 'rid', submissionPreview: input } });
  input.fields[0]!.value = 'changed after validation';
  assert.equal(snapshot.pending!.submissionPreview!.fields[0]!.value, 'Test User');
  assert.ok(Object.isFrozen(snapshot.pending!.submissionPreview!.fields[0]));
});
