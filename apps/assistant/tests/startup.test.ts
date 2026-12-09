import assert from 'node:assert/strict';
import { test } from 'node:test';
import { finishStartup } from '../src/client/startup.ts';

test('page startup timeout rejects, notifies cleanup and prevents late creation', async () => {
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  let cleaned = 0;
  let created = 0;
  const startup = finishStartup(async signal => {
    signal.addEventListener('abort', () => { cleaned++; }, { once: true });
    await pending;
    signal.throwIfAborted();
    created++;
  }, 25);
  await assert.rejects(startup, /初始化超时/);
  assert.equal(cleaned, 1);
  release();
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(created, 0);
});

test('successful startup clears its deadline without aborting the connected view', async () => {
  let signal: AbortSignal | undefined;
  await finishStartup(async active => { signal = active; }, 25);
  await new Promise(resolve => setTimeout(resolve, 40));
  assert.equal(signal?.aborted, false);
});
