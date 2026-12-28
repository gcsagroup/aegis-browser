import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';
import { createCopyControl } from '../src/client/clipboard.ts';

test('copy success returns to the copy icon after brief feedback even when the answer does not change', async t => {
  const dom = new JSDOM('<!doctype html><body></body>'); t.after(() => dom.window.close());
  Object.defineProperty(dom.window.navigator, 'clipboard', {value: {async writeText() {}}});
  const control = createCopyControl(dom.window.document, {label: '复制回答', text: () => 'unchanged answer', success: '已复制。', iconOnly: true});
  dom.window.document.body.append(control.button, control.notice);
  control.button.click(); await new Promise(resolve => setImmediate(resolve));
  assert.equal(control.button.getAttribute('aria-label'), '已复制');
  await new Promise(resolve => setTimeout(resolve, 1700));
  assert.equal(control.button.getAttribute('aria-label'), '复制回答');
  assert.equal(control.notice.textContent, '');
});

test('whole-answer copy captures the clicked raw version, not later text or action labels', async t => {
  const dom = new JSDOM('<!doctype html><body></body>'); t.after(() => dom.window.close());
  const writes: string[] = []; const accepted = Promise.withResolvers<void>();
  Object.defineProperty(dom.window.navigator, 'clipboard', { value: {
    async writeText(text: string) { writes.push(text); await accepted.promise; }, readText() { assert.fail('no clipboard read'); },
  } });
  let source = '# 回答\n\n**重点**\n\n```ts\nconst n = 1;\n```';
  const expected = source;
  const control = createCopyControl(dom.window.document, { label: '复制回答', text: () => source, success: '回答已复制。' });
  dom.window.document.body.append(control.button, control.notice);
  control.button.click(); control.button.click(); source = 'new reply in another chat';
  await new Promise(resolve => setImmediate(resolve)); assert.deepEqual(writes, [expected]);
  assert.notEqual(control.button.textContent, '已复制');
  accepted.resolve(); await new Promise(resolve => setImmediate(resolve)); assert.equal(control.button.textContent, '复制回答', 'a changed answer is not marked as the copied version');
  assert.ok(!writes[0]!.includes('复制回答'));
});

test('icon copy retains an accessible name and clears stale success when streamed content changes', async t => {
  const dom = new JSDOM('<!doctype html><body></body>'); t.after(() => dom.window.close());
  const writes: string[] = []; let text = 'partial';
  Object.defineProperty(dom.window.navigator, 'clipboard', { value: { async writeText(value: string) { writes.push(value); } } });
  const control = createCopyControl(dom.window.document, { label: '复制回答', text: () => text, success: '已复制。', iconOnly: true });
  dom.window.document.body.append(control.button, control.notice);
  assert.equal(control.button.textContent, ''); assert.equal(control.button.getAttribute('aria-label'), '复制回答');
  control.button.click(); await new Promise(resolve => setImmediate(resolve)); assert.equal(control.button.getAttribute('aria-label'), '已复制');
  text = 'complete'; control.reset(); assert.equal(control.button.getAttribute('aria-label'), '复制回答');
  assert.equal(control.button.querySelectorAll('svg[aria-hidden=true]').length, 1);
  control.button.click(); await new Promise(resolve => setImmediate(resolve)); assert.deepEqual(writes, ['partial', 'complete']);
});

test('a clipboard rejection is visible and a detached old message never steals focus', async t => {
  const dom = new JSDOM('<!doctype html><body><textarea></textarea></body>'); t.after(() => dom.window.close());
  const denied = Promise.withResolvers<void>();
  Object.defineProperty(dom.window.navigator, 'clipboard', { value: { writeText: () => denied.promise } });
  const control = createCopyControl(dom.window.document, { label: '复制回答', text: () => 'one', success: 'done' });
  dom.window.document.body.append(control.button, control.notice); control.button.click();
  denied.reject(new Error('denied')); await new Promise(resolve => setImmediate(resolve));
  assert.equal(control.button.textContent, '复制失败'); assert.equal(control.notice.className, 'copy-notice');
  assert.ok(control.notice.textContent?.includes('Ctrl+C'));
  control.button.remove(); control.notice.remove();
  const editor = dom.window.document.querySelector('textarea')!; editor.focus();
  control.button.click(); await new Promise(resolve => setImmediate(resolve));
  assert.equal(dom.window.document.activeElement, editor);
});

test('a settled copy never announces success or failure in a different history context', async t => {
  const dom = new JSDOM('<!doctype html><body></body>'); t.after(() => dom.window.close());
  let key = 1; const pending: ReturnType<typeof Promise.withResolvers<void>>[] = [], writes: string[] = [];
  Object.defineProperty(dom.window.navigator, 'clipboard', { value: { writeText(text: string) {
    writes.push(text); const result = Promise.withResolvers<void>(); pending.push(result); return result.promise;
  } } });
  const control = createCopyControl(dom.window.document, { label: '复制会话', success: '已复制。', currentKey: () => key, text: () => `会话-${key}` });
  dom.window.document.body.append(control.button, control.notice);
  for (const fail of [false, true]) {
    const captured = key; control.button.click(); await new Promise(resolve => setImmediate(resolve));
    ++key; control.reset();
    if (fail) pending.at(-1)!.reject(new Error('controlled clipboard rejection')); else pending.at(-1)!.resolve();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(writes.at(-1), `会话-${captured}`); assert.equal(control.button.textContent, '复制会话');
    assert.equal(control.notice.textContent, ''); assert.ok(!control.button.hasAttribute('aria-busy'));
  }
});
