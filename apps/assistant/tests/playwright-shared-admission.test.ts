import assert from 'node:assert/strict';
import { test } from 'node:test';
import { matchesSharedPlaywrightTarget, parseSharedPlaywrightTabList } from '../src/host/playwright-workspace.ts';
import type { WorkspaceDocument } from '../src/host/playwright-approval-document.ts';
import type { SharedPlaywrightTarget } from '../src/browser/session-contract.ts';

const target: SharedPlaywrightTarget = {
  tabId: 'tab-shared', documentId: 'doc-one', url: 'https://example.test/one', targetId: 'cdp-shared',
};
const document = (overrides: Partial<WorkspaceDocument> = {}): WorkspaceDocument => ({
  frame: 'frame-one', loader: 'loader-one', url: target.url, targetId: target.targetId, ...overrides,
});

test('shared Playwright admission binds the exact native target, not a same-URL tab', () => {
  assert.equal(matchesSharedPlaywrightTarget(document(), [target]), true);
  assert.equal(matchesSharedPlaywrightTarget(document({ targetId: 'cdp-other' }), [target]), false);
  assert.equal(matchesSharedPlaywrightTarget(document({ targetId: undefined }), [target]), false);
});

test('shared Playwright admission follows the same tab after navigation', () => {
  const navigated: SharedPlaywrightTarget = { ...target, documentId: 'doc-two', url: 'https://example.test/two' };
  assert.equal(matchesSharedPlaywrightTarget(document({ url: navigated.url, loader: 'loader-two' }), [navigated]), true);
  assert.equal(matchesSharedPlaywrightTarget(document(), [navigated]), false);
});

test('a pending approval cannot transfer to another grant, even at the same URL', () => {
  const current = document();
  assert.equal(matchesSharedPlaywrightTarget(current, [{ ...target }], target), true);
  assert.equal(matchesSharedPlaywrightTarget(current, [], target), false);
  for (const changed of [{ documentId: 'reloaded' }, { tabId: 'replacement' }, { targetId: 'other' }]) {
    const replacement = { ...target, ...changed };
    const after = document({ targetId: replacement.targetId });
    assert.equal(matchesSharedPlaywrightTarget(after, [replacement]), true);
    assert.equal(matchesSharedPlaywrightTarget(after, [replacement], target), false);
  }
});

test('shared Playwright tab-list parsing keeps non-current rows', () => {
  assert.deepEqual(parseSharedPlaywrightTabList([
    '### Result',
    '- 0: (current) [Aegis 助手](http://127.0.0.1:9000/)',
    '- 1: [Shared target](http://127.0.0.1:9000/shared)',
    '- 2: [Another target](https://example.test/page)',
  ].join('\n')), [
    { index: 0, url: 'http://127.0.0.1:9000/' },
    { index: 1, url: 'http://127.0.0.1:9000/shared' },
    { index: 2, url: 'https://example.test/page' },
  ]);
});
