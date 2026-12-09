import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate as tick } from 'node:timers/promises';
import { JSDOM } from 'jsdom';
import type { SessionBinding } from '@deepseek-ai/dsh-api-session-controller/client';
import { createCompactTextInput } from '../src/client/compact-text.ts';
import { createUserMessage } from '../src/client/user-message.ts';
import { createPendingInput } from '../src/client/pending-input.ts';
import { TEXT_DRAFT_LIMITS } from '../src/text-drafts.ts';
import { installDialogSupport } from './support/dialog.ts';

function paste(input: HTMLTextAreaElement, text: string) {
  const event = new input.ownerDocument.defaultView!.Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clipboardData', { value: { items: [], getData(type: string) {
    assert.equal(type, 'text/plain', 'Large clipboard HTML is never parsed'); return text;
  } } });
  input.dispatchEvent(event); return event;
}

test('large pastes preserve selected insertion and later blocks exactly while keeping text out of the editor DOM', t => {
  const dom = new JSDOM('<textarea></textarea>'); t.after(() => dom.window.close());
  const input = dom.window.document.querySelector('textarea')!, editor = createCompactTextInput(input);
  t.after(editor.dispose); input.before(editor.element);
  editor.value = 'before REPLACE after'; input.setSelectionRange(7, 14);
  const payload = '中文🙂 {"line":"value"}\r\n'.repeat(600);
  assert.equal(paste(input, payload).defaultPrevented, true);
  assert.equal(editor.value, 'before ' + payload + ' after'); assert.equal(input.value, '');
  input.value = '\nfollow up'; input.dispatchEvent(new dom.window.Event('input'));
  input.setSelectionRange(1, 7); const second = 'second'.repeat(700); paste(input, second);
  input.value = '\nlast question'; input.dispatchEvent(new dom.window.Event('input'));
  assert.equal(editor.value, 'before ' + payload + ' after\n' + second + ' up\nlast question');
  assert.equal(editor.element.querySelectorAll('.text-block').length, 2);
  assert.ok(editor.element.textContent!.length < 350); assert.equal(dom.window.document.querySelector('dialog'), null);
  editor.element.querySelectorAll<HTMLButtonElement>('.text-block-remove')[1]!.click();
  assert.equal(editor.value, 'before ' + payload + ' after\nlast question');
});

test('an overflowing paste is rejected before the native textarea can truncate it and preserves the complete draft', t => {
  const dom = new JSDOM('<textarea></textarea>'); t.after(() => dom.window.close());
  const input = dom.window.document.querySelector('textarea')!, editor = createCompactTextInput(input);
  t.after(editor.dispose); input.before(editor.element);
  const full = '汉'.repeat(TEXT_DRAFT_LIMITS.characters); paste(input, full);
  assert.equal(editor.value, full); assert.equal(input.maxLength, 0);
  assert.equal(paste(input, '不能丢').defaultPrevented, true); assert.equal(editor.value, full);
  assert.match(editor.element.textContent!, /64,000/);
  editor.element.querySelector<HTMLButtonElement>('.text-block-remove')!.click();
  assert.equal(editor.value, ''); assert.equal(input.maxLength, TEXT_DRAFT_LIMITS.characters);
  assert.equal(paste(input, 'x'.repeat(TEXT_DRAFT_LIMITS.characters + 1)).defaultPrevented, true);
  assert.equal(editor.value, ''); assert.equal(editor.element.querySelector('.text-block'), null);
});

test('restoring and switching full canonical values does not carry a hidden prefix into another draft', t => {
  const dom = new JSDOM('<textarea></textarea>'); t.after(() => dom.window.close());
  const input = dom.window.document.querySelector('textarea')!, editor = createCompactTextInput(input);
  t.after(editor.dispose); input.before(editor.element);
  const a = 'A完整记录🙂\n'.repeat(2200); editor.value = a; assert.equal(editor.value, a);
  assert.equal(input.value, ''); editor.value = 'B独立草稿'; assert.equal(editor.value, 'B独立草稿');
  assert.equal(editor.element.querySelector('.text-block'), null);
  editor.value = a; input.value = '后问'; input.dispatchEvent(new dom.window.Event('input'));
  assert.equal(editor.value, a + '后问');
});

test('a long sent question copies the original and edits through the original update callback', async t => {
  const dom = new JSDOM('<body></body>'); t.after(() => dom.window.close()); installDialogSupport(dom.window);
  const document = dom.window.document, copied: string[] = [], updated: string[] = [], text = '完整原文🙂\n'.repeat(3500);
  Object.defineProperty(dom.window.navigator, 'clipboard', { value: { async writeText(value: string) { copied.push(value); } } });
  const view = createUserMessage(document, { kind: 'user', key: 'long', text, selections: [] }, {
    quote: () => document.createElement('span'), readImage: async () => { throw new Error('No images'); },
    update: async (_row, value) => { updated.push(value); },
  }); t.after(view.dispose); document.body.append(view.element);
  assert.ok(view.element.querySelector('.user-question')!.textContent!.length < 200);
  view.element.querySelector<HTMLButtonElement>('.copy-question')!.click(); await tick(); assert.deepEqual(copied, [text]);
  view.element.querySelector<HTMLButtonElement>('.edit-question')!.click(); const input = view.element.querySelector('textarea')!;
  assert.equal(input.value, ''); input.value = '新要求'; input.dispatchEvent(new dom.window.Event('input'));
  view.element.querySelector<HTMLButtonElement>('.update-question')!.click(); await tick(); assert.deepEqual(updated, [text + '新要求']);
});

test('a queued long question sends the complete edited text to the existing queue API', async t => {
  const dom = new JSDOM('<body></body>'); t.after(() => dom.window.close());
  const document = dom.window.document, text = '待处理原文\n'.repeat(3500), calls: unknown[] = [];
  const owner = { sessionId: 'queue-owner', session: { async updateQueue(id: string, action: unknown) { calls.push({ id, action }); return { ok: true }; } } } as unknown as SessionBinding;
  const view = createPendingInput(document, owner, { id: 'item', kind: 'next-turn', content: [{ type: 'text', text }] }, () => {});
  t.after(view.dispose); document.body.append(view.element); view.update({ enabled: true, running: false, paused: true });
  view.element.querySelector<HTMLButtonElement>('[aria-label="编辑排队消息"]')!.click();
  const input = view.element.querySelector('textarea')!; assert.equal(input.value, ''); input.value = '新增要求'; input.dispatchEvent(new dom.window.Event('input'));
  view.element.querySelector<HTMLButtonElement>('[aria-label="保存修改"]')!.click(); await tick();
  assert.deepEqual(calls, [{ id: 'item', action: { kind: 'edit', content: [{ type: 'text', text: text + '新增要求' }] } }]);
});
