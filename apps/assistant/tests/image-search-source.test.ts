import assert from 'node:assert/strict';
import {test} from 'node:test';
import {normalizeSearchSources} from '../src/search/types.ts';

test('actual Exa image candidates retain their publishing page instead of becoming model-authored links', () => {
  const result = normalizeSearchSources('exa-mcp', {results: [{url: 'https://publisher.example/article', title: 'Public photo', image: 'https://cdn.example/photo.jpg'}]}, 3);
  assert.deepEqual(result.sources, [{url: 'https://publisher.example/article', title: 'Public photo', image: 'https://cdn.example/photo.jpg'}]);
});

test('invalid image candidates do not erase otherwise valid search sources or become fetchable', () => {
  for (const image of ['javascript:bad()', 'file:///private', 'https://user:secret@cdn.example/a', {url: 'https://cdn.example/a'}]) {
    const result = normalizeSearchSources('exa-mcp', {results: [{url: 'https://publisher.example/article', image}]}, 3);
    assert.deepEqual(result.sources, [{url: 'https://publisher.example/article'}]);
  }
});
