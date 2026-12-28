import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';
import { faviconDataUrl } from '../src/browser/favicon.ts';
import { pageIcon, updatePageIcon } from '../src/client/page-icon.ts';

const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==';

test('favicon metadata accepts bounded PNG only, without fetching external URLs or parsing SVG', () => {
  assert.equal(faviconDataUrl(png), png);
  for (const input of [undefined, 'https://example.test/favicon.ico', 'data:image/svg+xml,<svg onload="alert(1)"/>', 'data:text/html;base64,PHNjcmlwdD4=', png + ' ', 'data:image/png;base64,' + 'A'.repeat(12000)]) {
    assert.equal(faviconDataUrl(input), undefined);
  }
  const bytes = Buffer.from(png.slice(22), 'base64'); bytes.writeUInt32BE(33, 16);
  assert.equal(faviconDataUrl('data:image/png;base64,' + bytes.toString('base64')), undefined);
});

test('real page icons replace the fallback and a late image error cannot replace a newer icon', t => {
  const dom = new JSDOM(); t.after(() => dom.window.close());
  const holder = pageIcon(dom.window.document); assert.ok(holder.querySelector('svg'));
  updatePageIcon(holder, png); const first = holder.querySelector('img')!; assert.equal(first.src, png);
  updatePageIcon(holder, undefined); assert.ok(holder.querySelector('svg'));
  updatePageIcon(holder, png); const second = holder.querySelector('img')!;
  first.dispatchEvent(new dom.window.Event('error')); assert.equal(holder.firstChild, second);
  second.dispatchEvent(new dom.window.Event('error')); assert.ok(holder.querySelector('svg'));
});

test('unopened source identities are local, stable, and limited to validated website hosts', t => {
  const dom = new JSDOM(); t.after(() => dom.window.close());
  const document = dom.window.document;
  const first = pageIcon(document, undefined, 'https://www.mcdonalds.com.cn/news');
  const sameSite = pageIcon(document, undefined, 'https://mcdonalds.com.cn/other?q=private');
  assert.equal(first.querySelector('.source-monogram')?.textContent, 'M');
  assert.equal(first.querySelector('.source-monogram')?.className, sameSite.querySelector('.source-monogram')?.className);
  assert.equal(first.getAttribute('aria-hidden'), 'true');
  assert.equal(first.querySelectorAll('img,script,style').length, 0);
  assert.equal(first.querySelector('[style]'), null, 'the hostname is never inserted into a style value');
  for (const url of ['javascript:alert(1)', 'file:///C:/secret', 'https://user:secret@example.test', ' https://example.test', 'invalid']) {
    const bad = pageIcon(document, undefined, url);
    assert.equal(bad.querySelector('.source-monogram'), null); assert.ok(bad.querySelector('svg'));
  }
  updatePageIcon(first, undefined, 'https://b.example.test/');
  assert.equal(first.querySelector('.source-monogram')?.textContent, 'B');
});

test('a favicon error uses the current source identity and an old source callback cannot replace it', t => {
  const dom = new JSDOM(); t.after(() => dom.window.close());
  const holder = pageIcon(dom.window.document, png, 'https://a.example.test/');
  const oldImage = holder.querySelector('img')!;
  updatePageIcon(holder, png, 'https://b.example.test/');
  const current = holder.querySelector('img')!; assert.notEqual(current, oldImage);
  oldImage.dispatchEvent(new dom.window.Event('error')); assert.equal(holder.firstChild, current);
  current.dispatchEvent(new dom.window.Event('error'));
  assert.equal(holder.querySelector('.source-monogram')?.textContent, 'B');
  updatePageIcon(holder, undefined);
  assert.ok(holder.querySelector('svg'), 'a shared-page caller without a source URL keeps its original generic fallback');
});
