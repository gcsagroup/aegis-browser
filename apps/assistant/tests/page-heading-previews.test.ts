import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseBrowserPageView, type BrowserPageQuery } from '../src/browser/page-read.ts';

const query: BrowserPageQuery = { kind: 'find', offset: 0, text: 'needle' };
const section = (index: number, start: number, end: number) => ({ index, start, end, availableEnd: end,
  level: 2, title: `Title ${index}`, titleTruncated: false, boundary: end === 400 ? 'loaded-end' : 'next-heading', anchor: null });
const found = () => ({ contentVersion: 'a'.repeat(64), totalBytes: 400, scanTruncated: false,
  offset: 0, endOffset: 400, nextOffset: 21, text: '', matchCount: 22,
  matches: Array.from({ length: 20 }, (_, i) => ({ offset: i + 1, text: 'body needle', heading: false })),
  sections: [section(0, 200, 400)], nextSectionIndex: null, status: 'partial',
  headingPreviews: [{ sectionIndex: 0, offset: 210 }], headingPreviewsTruncated: false });

test('find preserves a known real heading beyond the first twenty body snippets', () => {
  const raw = found();
  const parsed = parseBrowserPageView(raw, query);
  assert.deepEqual(parsed, raw);
  assert.ok(Object.isFrozen(parsed));
});

test('preview order follows matching byte offsets even when nested owners are [1,0]', () => {
  const raw = { ...found(), sections: [section(0, 0, 400), section(1, 200, 300)],
    headingPreviews: [{ sectionIndex: 1, offset: 210 }, { sectionIndex: 0, offset: 220 }] };
  assert.deepEqual(parseBrowserPageView(raw, query), raw);
});

const matchedHeading = () => ({ ...found(), matchCount: 1, nextOffset: null, status: 'complete',
  matches: [{ offset: 210, text: 'needle', heading: true, sectionIndex: 0 }] });

test('preview rejects a returned non-heading match at the same offset', () => {
  const valid = matchedHeading();
  assert.deepEqual(parseBrowserPageView(valid, query), valid);
  assert.throws(() => parseBrowserPageView({ ...valid,
    matches: [{ offset: 210, text: 'body needle', heading: false }] }, query));
});

test('preview rejects a different returned heading owner at the same offset', () => {
  const valid = { ...matchedHeading(), matchCount: 2,
    matches: [{ offset: 205, text: 'needle parent', heading: true, sectionIndex: 0 },
      { offset: 210, text: 'needle child', heading: true, sectionIndex: 1 }],
    sections: [section(0, 200, 400), section(1, 205, 350)],
    headingPreviews: [{ sectionIndex: 0, offset: 205 }, { sectionIndex: 1, offset: 210 }] };
  assert.deepEqual(parseBrowserPageView(valid, query), valid);
  assert.throws(() => parseBrowserPageView({ ...valid,
    matches: [valid.matches[0], { ...valid.matches[1], sectionIndex: 0 }] }, query));
});

test('preview rejects a later offset when an earlier heading match already proves the same owner', () => {
  const valid = matchedHeading();
  assert.deepEqual(parseBrowserPageView(valid, query), valid);
  assert.throws(() => parseBrowserPageView({ ...valid,
    headingPreviews: [{ sectionIndex: 0, offset: 220 }] }, query));
});

test('find validates exact preview pool, bounded unique references and unchanged match fences', () => {
  const raw = found();
  const withoutPreviews = { ...raw } as Record<string, unknown>; delete withoutPreviews.headingPreviews;
  const withoutFlag = { ...raw } as Record<string, unknown>; delete withoutFlag.headingPreviewsTruncated;
  for (const value of [withoutPreviews, withoutFlag, { ...raw, headingPreviews: undefined },
    { ...raw, headingPreviewsTruncated: undefined }, { ...raw, headingPreviewsTruncated: true },
    { ...raw, headingPreviews: [] }, { ...raw, sections: [] },
    { ...raw, sections: [section(0, 200, 400), section(1, 250, 300)] },
    ...[null, { sectionIndex: 0, offset: -1 }, { sectionIndex: 0, offset: 199 },
      { sectionIndex: 0, offset: 400 }, { sectionIndex: 1, offset: 210 },
      { sectionIndex: 0, offset: 210, title: 'invented' }].map(preview => ({ ...raw, headingPreviews: [preview] })),
    { ...raw, headingPreviews: [{ sectionIndex: 0, offset: 210 }, { sectionIndex: 0, offset: 220 }] },
    { ...raw, sections: [section(0, 0, 400), section(1, 200, 300)],
      headingPreviews: [{ sectionIndex: 0, offset: 220 }, { sectionIndex: 1, offset: 210 }] },
    { ...raw, matches: [{ offset: 1, text: 'body needle', heading: false, sectionIndex: 0 }, ...raw.matches.slice(1)] },
    { ...raw, matches: [{ offset: 1, text: 'body needle', heading: true, sectionIndex: 0 }, ...raw.matches.slice(1)] },
  ]) assert.throws(() => parseBrowserPageView(value, query));
  const sections = Array.from({ length: 20 }, (_, i) => section(i, 200 + i, 400));
  const full = { ...raw, sections, headingPreviews: sections.map(s => ({ sectionIndex: s.index, offset: s.start })),
    headingPreviewsTruncated: true };
  assert.deepEqual(parseBrowserPageView(full, query), full);
  assert.throws(() => parseBrowserPageView({ ...full, matchCount: 20, nextOffset: null, status: 'complete' }, query));
  assert.throws(() => parseBrowserPageView({ ...full, sections: [...sections, section(20, 250, 400)],
    headingPreviews: [...full.headingPreviews, { sectionIndex: 20, offset: 250 }] }, query));
  assert.throws(() => parseBrowserPageView(raw, { ...query, offset: 215 }));
});

test('read and outline omit find-only preview fields, including explicit undefined', () => {
  for (const kind of ['read', 'outline'] as const) {
    const q: BrowserPageQuery = { kind, offset: 0 };
    const raw = { ...found(), matches: [], matchCount: 0, nextOffset: null, sections: [], status: 'complete' } as Record<string, unknown>;
    delete raw.headingPreviews; delete raw.headingPreviewsTruncated;
    if (kind === 'read') { raw.text = 'x'.repeat(400); }
    assert.deepEqual(parseBrowserPageView(raw, q), raw);
    for (const patch of [{ headingPreviews: [] }, { headingPreviewsTruncated: false },
      { headingPreviews: undefined }, { headingPreviewsTruncated: undefined }]) {
      assert.throws(() => parseBrowserPageView({ ...raw, ...patch }, q));
    }
  }
});
