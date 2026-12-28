import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { startAssistantHost } from '../src/host/host.ts';
import { captureDraftRemovals } from '../src/host/capture-draft-removals.ts';
import type { NativeRegionPicker } from '../src/browser/region-picker.ts';
import { FixtureModel } from './support/runtime.ts';

const openHost = (dataRoot: string) => startAssistantHost({ dataRoot, model: { provider: 'fixture-only', model: 'fixture' },
  prepare(ctx) { ctx.inject(['llm'], child => { child.llm.registerAdapter(['fixture-only'], new FixtureModel()); }); } });

test('official deletion domain survives a cold Host restart and never crosses CID boundaries', { timeout: 25_000 }, async t => {
  const base = fileURLToPath(new URL('../.artifacts/capture-removals/', import.meta.url)); await mkdir(base, { recursive: true });
  const dataRoot = await mkdtemp(join(base, 'profile-'));
  const open = () => openHost(dataRoot);
  let host = await open(); t.after(async () => { await host.fiber.dispose(); await rm(dataRoot, { recursive: true, force: true }); });
  const receipts = captureDraftRemovals(host), released = Promise.withResolvers<readonly string[]>();
  const close = receipts.close({ sessionId: 'A', dispose: () => released.promise } as unknown as NativeRegionPicker);
  let readCompleted = false; const read = receipts.removed('A', ['R1']).then(ids => { readCompleted = true; return ids; });
  await Promise.resolve(); assert.equal(readCompleted, false, 'new view waits for native cleanup');
  released.resolve(['R1']); await close; assert.deepEqual(await read, ['R1']);
  assert.deepEqual(await receipts.removed('B', ['R1']), []);
  await host.fiber.dispose(); host = await open();
  assert.deepEqual(await captureDraftRemovals(host).removed('A', ['R1', 'unknown']), ['R1']);
  assert.deepEqual(await captureDraftRemovals(host).removed('B', ['R1']), []);
});

test('failed deletion persistence refuses later reads but still releases subsequent native pickers', { timeout: 25_000 }, async t => {
  const base = fileURLToPath(new URL('../.artifacts/capture-removals/', import.meta.url)); await mkdir(base, { recursive: true });
  const dataRoot = await mkdtemp(join(base, 'profile-'));
  const host = await openHost(dataRoot);
  t.after(async () => { await host.fiber.dispose(); await rm(dataRoot, { recursive: true, force: true }); });
  const receipts = captureDraftRemovals(host); let released = 0;
  const old = host.storageDomain.open.bind(host.storageDomain);
  host.storageDomain.open = async () => { throw new Error('controlled durable failure'); };
  try {
    await assert.rejects(receipts.record('A', ['R1']), /controlled durable failure/);
    await assert.rejects(receipts.removed('A', ['R1']), /controlled durable failure/);
    await assert.rejects(receipts.close({ sessionId: 'A', dispose: async () => { ++released; return ['R1']; } } as unknown as NativeRegionPicker), /controlled durable failure/);
    assert.equal(released, 1);
  } finally { host.storageDomain.open = old; }
});
