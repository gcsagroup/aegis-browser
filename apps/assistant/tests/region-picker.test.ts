import assert from 'node:assert/strict';
import { test } from 'node:test';
import { regionPicker, type NativeRegionPicker } from '../src/browser/region-picker.ts';
import { NativeChannelError } from '../src/browser/native-channel.ts';
import { IMAGE_INPUT_LIMITS } from '../src/images/policy.ts';
import { setTimeout as delay } from 'node:timers/promises';

const document = { profileId: 'P', windowId: 'W', tabId: 'T', documentId: 'D', title: 'Capture fixture', url: 'https://capture.test/' };
const timeout = (error: unknown) => error instanceof NativeChannelError && error.code === 'timeout';
test('expiry cancels an in-flight status without turning it into a generic connection failure, and drains removal receipts once', { timeout: 5000 }, async () => {
  const released = Promise.withResolvers<void>(); let releases = 0, reads = 0;
  const picker = regionPicker({ captureId: 'C', sessionId: 'S', document, maxRegions: 10, leaseMs: 30,
    signal: new AbortController().signal, current: async signal => signal.throwIfAborted(),
    async request(method, _extra, signal) {
      if (method === 'context/capture-release') { ++releases; released.resolve(); return { removedRegionIds: ['deleted'] }; }
      if (method === 'context/capture-read') ++reads;
      return new Promise((_resolve, reject) => {
        if (signal?.aborted) reject(signal.reason); else signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
      });
    } });
  const pending = picker.status(); await released.promise;
  assert.deepEqual(await pending, { captureId: 'C', state: 'canceled', reason: 'timeout', finished: true, regions: [], removedRegionIds: ['deleted'] });
  assert.equal((await picker.status()).reason, 'timeout');
  await picker.seal(); await assert.rejects(picker.read('R'), timeout); await assert.rejects(picker.remove('R'), timeout);
  assert.deepEqual(await picker.dispose(), ['deleted']); assert.equal(releases, 1); assert.equal(reads, 0);
});

test('expiry does not override an owner revocation or conceal a failed native cleanup', { timeout: 5000 }, async () => {
  const owner = new AbortController(), released = Promise.withResolvers<void>(), finish = Promise.withResolvers<unknown>();
  const picker = regionPicker({ captureId: 'C', sessionId: 'S', document, maxRegions: 10, leaseMs: 20,
    signal: owner.signal, current: async signal => signal.throwIfAborted(),
    async request() { released.resolve(); return finish.promise; } });
  await released.promise; const pending = picker.status(); owner.abort(); finish.resolve({ removedRegionIds: [] });
  await assert.rejects(pending, { name: 'AbortError' }); await assert.rejects(picker.read('R'), { name: 'AbortError' });
  await picker.dispose();
  const failed = Promise.withResolvers<void>();
  const broken = regionPicker({ captureId: 'B', sessionId: 'S', document, maxRegions: 10, leaseMs: 20,
    signal: new AbortController().signal, current: async () => {},
    async request() { failed.resolve(); throw new NativeChannelError('unavailable'); } });
  await failed.promise;
  await assert.rejects(broken.status(), error => error instanceof NativeChannelError && error.code === 'unavailable');
});

test('native status accepts the configured image count but rejects over-capacity and duplicate regions', async () => {
  let rows = Array.from({ length: IMAGE_INPUT_LIMITS.maxImagesPerMessage }, (_, n) => ({ captureId: `R${n}`, state: 'pending' }));
  const picker: NativeRegionPicker = regionPicker({ captureId: 'C', sessionId: 'S', document, maxRegions: IMAGE_INPUT_LIMITS.maxImagesPerMessage,
    signal: new AbortController().signal, current: async signal => signal.throwIfAborted(),
    async request(method) { return method === 'context/capture-release' ? { removedRegionIds: [] }
      : { captureId: 'C', state: 'pending', finished: false, removedRegionIds: [], regions: rows }; } });
  try {
    assert.equal((await picker.status()).regions.length, IMAGE_INPUT_LIMITS.maxImagesPerMessage);
    rows.push({ captureId: 'overflow', state: 'pending' });
    await assert.rejects(picker.status(), error => error instanceof NativeChannelError && error.code === 'protocol-error');
    rows = [{ captureId: 'R', state: 'pending' }, { captureId: 'R', state: 'pending' }];
    await assert.rejects(picker.status(), error => error instanceof NativeChannelError && error.code === 'protocol-error');
  } finally { await picker.dispose(); }
});

test('an in-flight region removal interrupted by lease expiry is a timeout, with full cleanup remaining independent', { timeout: 5000 }, async () => {
  let cleanup = 0;
  const picker = regionPicker({ captureId: 'C', sessionId: 'S', document, maxRegions: 10, leaseMs: 30,
    signal: new AbortController().signal, current: async signal => signal.throwIfAborted(),
    async request(_method, extra, signal) {
      if (!('regionId' in extra)) { ++cleanup; return { removedRegionIds: ['R'] }; }
      return new Promise((_resolve, reject) => {
        if (signal?.aborted) reject(signal.reason); else signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
      });
    } });
  await Promise.all([assert.rejects(picker.remove('R'), timeout), delay(50)]);
  assert.deepEqual(await picker.dispose(), ['R']); assert.equal(cleanup, 1);
});

test('replacement selections retain the full bounded deletion ledger without increasing the active-image limit', async () => {
  let removed = Array.from({ length: IMAGE_INPUT_LIMITS.maxCaptureOperations }, (_, n) => `removed-${n}`);
  const picker = regionPicker({ captureId: 'C', sessionId: 'S', document, maxRegions: IMAGE_INPUT_LIMITS.maxImagesPerMessage,
    signal: new AbortController().signal, current: async signal => signal.throwIfAborted(),
    async request(method) { return method === 'context/capture-release' ? { removedRegionIds: [] }
      : { captureId: 'C', state: 'pending', finished: false, removedRegionIds: removed, regions: [] }; } });
  try {
    assert.equal((await picker.status()).removedRegionIds.length, 64);
    removed = [...removed, 'overflow'];
    await assert.rejects(picker.status(), error => error instanceof NativeChannelError && error.code === 'protocol-error');
  } finally { await picker.dispose(); }
});
