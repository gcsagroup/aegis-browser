import assert from 'node:assert/strict';
import { test } from 'node:test';
import { acceptDraft, readDraft, writeDraft, touchDraft } from '../src/client/draft.ts';
const storage = () => {
  const values = new Map<string, string>();
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
};
test('accepted background send clears its captured draft without clearing the selected conversation', () => {
  const cache = storage();
  const sent = writeDraft(cache, 'A', 'A question');
  writeDraft(cache, 'B', 'B new draft');
  assert.equal(acceptDraft(cache, 'A', sent), true);
  assert.equal(readDraft(cache, 'A').text, '');
  assert.equal(readDraft(cache, 'B').text, 'B new draft');
});
test('late send receipt preserves a newer draft even when the user retypes identical text', () => {
  const cache = storage();
  const sent = writeDraft(cache, 'A', 'question');
  writeDraft(cache, 'A', ''); writeDraft(cache, 'A', 'question');
  assert.equal(acceptDraft(cache, 'A', sent), false);
  assert.equal(readDraft(cache, 'A').text, 'question');
});
test('a successful attachment edit protects unchanged question text from an older acceptance', () => {
  const cache = storage(), sent = writeDraft(cache, 'A', 'question');
  touchDraft(cache, 'A');
  assert.equal(acceptDraft(cache, 'A', sent), false);
  assert.equal(readDraft(cache, 'A').text, 'question');
});
