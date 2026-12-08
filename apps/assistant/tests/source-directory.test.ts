import assert from 'node:assert/strict';
import {test} from 'node:test';
import {randomUUID} from 'node:crypto';
import {createSourceDirectory, sourceDirectoryPage, parseSourceDirectoryDescriptor, parseSourceDirectoryPage,
  SOURCE_DIRECTORY_PAGE_BYTES} from '../src/browser/source-directory.ts';

const source = (i: number) => ({id: `tab-${i}`, documentId: `document-${i}`,
  url: `https://example.test/article/${i}`, title: `资料 ${i}`});

test('a frozen 47-source directory is completely discoverable without rewriting source identities', () => {
  const original = Array.from({length: 47}, (_, i) => source(i));
  const directory = createSourceDirectory(randomUUID(), original);
  original[0]!.title = 'later title'; original.push(source(99));
  const first = sourceDirectoryPage(directory);
  assert.equal(first.total, 47); assert.equal(first.items.length, 32); assert.ok(first.nextCursor);
  assert.deepEqual(sourceDirectoryPage(directory), first, 'replaying the first page is deterministic');
  const second = sourceDirectoryPage(directory, first.nextCursor);
  assert.equal(second.items.length, 15); assert.equal(second.nextCursor, null);
  assert.deepEqual([...first.items, ...second.items], Array.from({length: 47}, (_, i) => source(i)));
  assert.deepEqual(sourceDirectoryPage(directory, first.nextCursor), second);
  assert.ok(Object.isFrozen(first.items[0]));
});

test('directory pages bound actual UTF-8 JSON bytes without truncating long URLs or skipping rows', () => {
  const sources = Array.from({length: 17}, (_, i) => ({...source(i),
    url: `https://example.test/${i}/` + 'a'.repeat(4000), title: '中'.repeat(512)}));
  const directory = createSourceDirectory(randomUUID(), sources);
  const collected: typeof sources = [];
  let cursor: string | undefined;
  do {
    const page = sourceDirectoryPage(directory, cursor);
    assert.ok(new TextEncoder().encode(JSON.stringify(page)).length <= SOURCE_DIRECTORY_PAGE_BYTES);
    assert.ok(page.items.length > 0 && page.items.length < 32);
    collected.push(...page.items);
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  assert.deepEqual(collected, sources);
  const oversized = {...source(1), id: '中'.repeat(256), documentId: '文'.repeat(256),
    url: 'https://example.test/' + '中'.repeat(4000), title: '\u0000'.repeat(512)};
  assert.throws(() => sourceDirectoryPage(createSourceDirectory(randomUUID(), [oversized])),
    'an oversized single metadata item must fail, not loop with an empty page or truncate its URL');
});

test('a cursor belongs to exactly its frozen directory, and invalid positions never enumerate another scope', () => {
  const entries = Array.from({length: 47}, (_, i) => source(i));
  const first = createSourceDirectory(randomUUID(), entries), second = createSourceDirectory(randomUUID(), entries);
  const cursor = sourceDirectoryPage(first).nextCursor!;
  assert.throws(() => sourceDirectoryPage(second, cursor));
  for (const bad of ['', 'page-2', cursor + 'x', cursor.replace(/\d+$/, '-1'), cursor.replace(/\d+$/, '9999')])
    assert.throws(() => sourceDirectoryPage(first, bad));
  assert.deepEqual(sourceDirectoryPage(createSourceDirectory(randomUUID(), [])),
    {version: 1, total: 0, items: [], nextCursor: null});
});

test('directory contracts reject malformed or authority-bearing data rather than carrying it to a model', () => {
  assert.equal(parseSourceDirectoryDescriptor({version: 1, total: 47})?.total, 47);
  for (const value of [{version: 2, total: 1}, {version: 1, total: -1}, {version: 1, total: 5000},
    {version: 1, total: 1, token: 'not-metadata'}]) assert.equal(parseSourceDirectoryDescriptor(value), undefined);
  const page = sourceDirectoryPage(createSourceDirectory(randomUUID(), [source(1)]));
  assert.deepEqual(parseSourceDirectoryPage(page), page);
  assert.equal(parseSourceDirectoryPage({...page, items: [{...source(1), edge: 'private'}]}), undefined);
  assert.equal(parseSourceDirectoryPage({...page, items: [source(1), source(1)]}), undefined);
  assert.throws(() => createSourceDirectory(randomUUID(), [{...source(1), url: 'https://name:secret@example.test/'}]));
  assert.throws(() => createSourceDirectory(randomUUID(), [source(1), source(1)]));
});
