import assert from 'node:assert/strict';
import {test} from 'node:test';
import {JSDOM} from 'jsdom';
import type {SessionBinding} from '@deepseek-ai/dsh-api-session-controller/client';
import {createSessionStatistics} from '../src/client/session-statistics.ts';

// Exact public projection shapes replayed from the reported short response.
// Keep the native DSH paired-sample formula. Receipt throughput is not engine TPS.
test('native tok/s retains the DSH receipt-rate formula even when output arrives in a burst', t => {
  const dom = new JSDOM('<div></div>'); t.after(() => dom.window.close());
  const values: Record<string, unknown> = {
    sessionStats: {turns: 1, steps: 1, llmMs: 2585, ttftMs: 2577, ttftSteps: 1, decodeMs: 8, decodeTokens: 25, toolMs: 0},
    tokenUsage: {uncachedInputTokens: 3943, outputTokens: 25, cacheReadTokens: 0, cacheWriteTokens: 0},
    contextPressure: {contextWindow: 32768, projectedTokens: 3961},
  };
  const listeners = new Set<() => void>();
  const binding = {session: {projections: {faceOf: (key: string) => ({getSnapshot: () => values[key], subscribe: (listener: () => void) => {listeners.add(listener); return () => listeners.delete(listener);}})}}} as unknown as SessionBinding;
  const root = dom.window.document.querySelector('div')!;
  const view = createSessionStatistics(root, {generation: {getSnapshot: () => ({id: 1, host: {home: '/controlled-test'}}), subscribe: () => () => {}}});
  t.after(() => view.dispose()); view.bind(binding);
  const speed = root.querySelector<HTMLElement>('[data-stat="speed"]')!;
  assert.equal(speed.textContent, '3125 tok/s');
  assert.equal(speed.title, '输出速度');
  values.sessionStats = {ttftMs: 10570, ttftSteps: 5, decodeMs: 13525, decodeTokens: 3307};
  for (const listener of listeners) listener();
  assert.equal(speed.textContent, '245 tok/s');
  // Missing-usage steps add TTFT only. They must not change the paired rate.
  values.sessionStats = {ttftMs: 90000, ttftSteps: 8, decodeMs: 13525, decodeTokens: 3307};
  for (const listener of listeners) listener();
  assert.equal(speed.textContent, '245 tok/s');
  values.sessionStats = {ttftMs: 0, ttftSteps: 1, decodeMs: 0, decodeTokens: 999};
  for (const listener of listeners) listener();
  assert.equal(speed.hidden, true, 'zero duration cannot become an infinite speed');
  values.sessionStats = {ttftMs: 0, ttftSteps: 1, decodeMs: 1000};
  for (const listener of listeners) listener();
  assert.equal(speed.hidden, true, 'missing provider usage is never estimated from text');
  values.sessionStats = {decodeMs: 1000, decodeTokens: 0};
  for (const listener of listeners) listener();
  assert.equal(speed.hidden, true, 'zero output is not a measured generation speed');
});
