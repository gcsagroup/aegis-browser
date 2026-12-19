import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';
import type { SessionBinding } from '@deepseek-ai/dsh-api-session-controller/client';
import { createUserMessage } from '@deepseek-ai/dsh-llm';
import { readConversationText } from '../src/client/conversation-export.ts';
import { createCopyControl } from '../src/client/clipboard.ts';

test('complete copy traverses older official pages at the captured cursor and excludes later arrivals', async () => {
  const event = (seq: number, text: string) => ({ type: 'user/message', seq, time: seq,
    data: createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text }] }) });
  const all = [event(0, '最早的问题'), event(1, '中间的问题'), event(2, '最后的问题')];
  const requests: { beforeSeq?: number; throughSeq?: number }[] = [];
  const binding = { sessionId: 'captured-chat', session: { projections: { faceOf: () => ({ getSnapshot: () => undefined }) } }, eventSource: { getSnapshot: () => ({ entries: [{ type: 'event', event: all.at(-1) }] }) },
    ctx: { remote: { session: { async page(request: { beforeSeq?: number; throughSeq?: number }) {
      requests.push(request);
      if (requests.length === 1) all.push(event(3, '复制点击后的新消息'));
      const index = request.beforeSeq === undefined ? 2 : request.beforeSeq - 1;
      return { ok: true, value: { records: [{ type: 'event', event: all[index] }], cursor: 2, hasMore: index > 0 } };
    } } } } } as unknown as SessionBinding;
  const text = await readConversationText(binding, new Map(), new AbortController().signal);
  assert.match(text, /最早的问题[\s\S]*中间的问题[\s\S]*最后的问题/); assert.doesNotMatch(text, /新消息/);
  assert.deepEqual(requests.map(request => [request.beforeSeq, request.throughSeq]), [[undefined, 2], [2, 2], [1, 2]]);
});

test('an async copy keeps the clicked conversation and never reads it twice after switching', async t => {
  const dom = new JSDOM('<!doctype html><body></body>'); t.after(() => dom.window.close());
  const result = Promise.withResolvers<string>(), written = Promise.withResolvers<void>();
  let selected = 'A', reads = 0, copied = '';
  Object.defineProperty(dom.window.navigator, 'clipboard', { value: { async writeText(text: string) { copied = text; written.resolve(); } } });
  const control = createCopyControl(dom.window.document, { label: '复制整段对话', success: '已复制', currentKey: () => selected,
    text() { reads++; return result.promise; } });
  dom.window.document.body.append(control.button, control.notice); control.button.click(); selected = 'B'; result.resolve('A 的完整对话');
  await written.promise; await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(reads, 1); assert.equal(copied, 'A 的完整对话'); assert.equal(control.button.getAttribute('aria-label'), '复制整段对话');
});
