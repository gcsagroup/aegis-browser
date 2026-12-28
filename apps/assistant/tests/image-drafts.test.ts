import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ImageDraftError, ImageDraftStore, prepareDraftImage, type ImageDraft, type ImageDraftBackend, type PreparedDraftImage } from '../src/client/image-drafts.ts';
import { IMAGE_INPUT_LIMITS } from '../src/images/policy.ts';

const deferred = () => Promise.withResolvers<void>();
function png(width = 10, height = 20, size = 33): Blob {
  const data = new Uint8Array(size); const view = new DataView(data.buffer);
  data.set([137, 80, 78, 71, 13, 10, 26, 10]); view.setUint32(8, 13);
  data.set([73, 72, 68, 82], 12); view.setUint32(16, width); view.setUint32(20, height);
  return new Blob([data], { type: 'image/png' });
}
const prepared = (size = 33): PreparedDraftImage => ({ blob: png(10, 20, size), mediaType: 'image/png', width: 10, height: 20 });
class MemoryBackend implements ImageDraftBackend {
  readonly rows = new Map<string, ImageDraft>();
  private tail: Promise<void> = Promise.resolve();
  listGate?: { entered: ReturnType<typeof deferred>; release: ReturnType<typeof deferred> };
  mutateGate?: { entered: ReturnType<typeof deferred>; release: ReturnType<typeof deferred> };
  failure?: Error;
  private key(row: Pick<ImageDraft, 'sessionId' | 'id'>) { return `${row.sessionId}:${row.id}`; }
  async list(sessionId: string, signal: AbortSignal): Promise<readonly ImageDraft[]> {
    const snapshot = [...this.rows.values()].filter(row => row.sessionId === sessionId);
    if (this.listGate) { const gate = this.listGate; this.listGate = undefined; gate.entered.resolve(); await gate.release.promise; }
    signal.throwIfAborted(); if (this.failure) throw this.failure; return snapshot;
  }
  mutate(sessionId: string, change: (rows: readonly ImageDraft[]) => readonly ImageDraft[], signal: AbortSignal): Promise<readonly ImageDraft[]> {
    // The seam models an atomic readwrite transaction, including across two view stores.
    const result = this.tail.then(async () => {
      if (this.mutateGate) { const gate = this.mutateGate; this.mutateGate = undefined; gate.entered.resolve(); await gate.release.promise; }
      signal.throwIfAborted(); if (this.failure) throw this.failure;
      const current = [...this.rows.values()].filter(row => row.sessionId === sessionId); const next = change(current);
      signal.throwIfAborted();
      for (const row of current) this.rows.delete(this.key(row));
      for (const row of next) this.rows.set(this.key(row), row);
      return next;
    });
    this.tail = result.then(() => {}, () => {}); return result;
  }
  dispose() {}
}
const gate = () => ({ entered: deferred(), release: deferred() });
const isCode = (code: string) => (error: unknown) => error instanceof ImageDraftError && error.code === code;

test('image preparation verifies bytes, probes dimensions and keeps only display source metadata', async () => {
  let closes = 0;
  const source = { kind: 'clipboard' as const, title: 'description', capturedAt: '2026-11-09T00:00:00.000Z', documentId: 'not-a-grant' };
  const image = await prepareDraftImage(png(), 'C:\\private\\shot.png', undefined, source, {
    decoder: async blob => { assert.equal(blob.type, 'image/png'); return { width: 10, height: 20, close() { ++closes; } }; },
  });
  assert.equal(image.name, 'shot.png'); assert.equal(image.width, 10); assert.equal(image.height, 20); assert.equal(closes, 1);
  assert.deepEqual(image.source, { kind: 'clipboard', title: 'description', capturedAt: source.capturedAt });
  assert.ok(Object.isFrozen(image)); assert.ok(Object.isFrozen(image.source));
});

test('unsupported, MIME-spoofed and over-budget images fail before bitmap allocation', async () => {
  let decodes = 0; const options = { decoder: async () => { ++decodes; return { width: 1, height: 1 }; } };
  await assert.rejects(prepareDraftImage(new Blob(['<svg/>'], { type: 'image/svg+xml' }), undefined, undefined, undefined, options), isCode('invalid-image'));
  await assert.rejects(prepareDraftImage(new Blob([await png().arrayBuffer()], { type: 'image/jpeg' }), undefined, undefined, undefined, options), isCode('invalid-image'));
  await assert.rejects(prepareDraftImage(png(4001, 4000), undefined, undefined, undefined, options), isCode('limit'));
  await assert.rejects(prepareDraftImage(png(8193, 1), undefined, undefined, undefined, options), isCode('limit'));
  await assert.rejects(prepareDraftImage(png(1, 1, IMAGE_INPUT_LIMITS.maxImageBytes + 1), undefined, undefined, undefined, options), isCode('limit'));
  assert.equal(decodes, 0);
});

test('decoder failure and dishonest decoded dimensions do not create a prepared image', async () => {
  await assert.rejects(prepareDraftImage(png(), undefined, undefined, undefined, { decoder: async () => { throw new Error('corrupt decoder payload'); } }), isCode('invalid-image'));
  let closed = false;
  await assert.rejects(prepareDraftImage(png(), undefined, undefined, undefined, {
    decoder: async () => ({ width: 5000, height: 5000, close() { closed = true; } }),
  }), isCode('limit'));
  assert.equal(closed, true);
});

test('cancelling preparation rejects promptly and releases a bitmap that arrives later', async () => {
  const decoding = Promise.withResolvers<{ width: number; height: number; close(): void }>(); const entered = deferred();
  const controller = new AbortController(); let closed = false;
  const result = prepareDraftImage(png(), undefined, controller.signal, undefined, { decoder: () => { entered.resolve(); return decoding.promise; } });
  await entered.promise; controller.abort(); await assert.rejects(result, { name: 'AbortError' });
  decoding.resolve({ width: 10, height: 20, close() { closed = true; } }); await Promise.resolve(); await Promise.resolve();
  assert.equal(closed, true);
});

test('draft images are session-scoped and a second store reopens the same unsubmitted blobs', async () => {
  const backend = new MemoryBackend(); const first = new ImageDraftStore({ backend });
  const a = await first.add('A', prepared()); const b = await first.add('B', prepared()); first.dispose();
  const reopened = new ImageDraftStore({ backend });
  assert.deepEqual((await reopened.list('A')).map(row => row.id), [a.id]);
  assert.deepEqual((await reopened.list('B')).map(row => row.id), [b.id]);
  await reopened.remove('A', b.id);
  assert.equal((await reopened.list('B')).length, 1, 'foreign image IDs cannot delete another conversation draft');
  reopened.dispose();
});

test('concurrent view stores enforce the image-count budget atomically', async () => {
  const backend = new MemoryBackend(); const a = new ImageDraftStore({ backend }); const b = new ImageDraftStore({ backend });
  const results = await Promise.allSettled(Array.from({ length: IMAGE_INPUT_LIMITS.maxImagesPerMessage + 2 }, (_, index) => (index % 2 ? a : b).add('A', prepared())));
  assert.equal(results.filter(row => row.status === 'fulfilled').length, IMAGE_INPUT_LIMITS.maxImagesPerMessage);
  for (const result of results) if (result.status === 'rejected') assert.ok(isCode('limit')(result.reason));
  assert.equal((await a.list('A')).length, IMAGE_INPUT_LIMITS.maxImagesPerMessage); a.dispose(); b.dispose();
});

test('aggregate encoded-byte budget is independent of the count and per-image budget', async () => {
  const backend = new MemoryBackend(); const store = new ImageDraftStore({ backend });
  await store.add('A', prepared(5 * 1024 * 1024)); await store.add('A', prepared(5 * 1024 * 1024));
  await assert.rejects(store.add('A', prepared(3 * 1024 * 1024)), isCode('limit'));
  assert.equal((await store.list('A')).length, 2); store.dispose();
});

test('small compressed files cannot create an unbounded decoded-pixel draft, and existing rows remain readable and removable', async () => {
  const backend = new MemoryBackend(), store = new ImageDraftStore({ backend });
  const large = { blob: png(4000,4000), mediaType: 'image/png' as const, width: 4000, height: 4000 };
  for (let n=0;n<4;n++) await store.add('A',large);
  await assert.rejects(store.add('A',large),isCode('limit'));
  const rows=await store.list('A'); assert.equal(rows.length,4);
  await store.remove('A',rows[0]!.id); await store.add('A',prepared());
  assert.equal((await store.list('A')).length,4);store.dispose();
});

test('acceptance deletes only captured IDs and preserves later additions in both conversations', async () => {
  const backend = new MemoryBackend(); const store = new ImageDraftStore({ backend });
  const sent = await store.add('A', prepared()); const newer = await store.add('A', prepared()); const other = await store.add('B', prepared());
  await store.accept('A', [sent.id]); await store.accept('A', [sent.id]);
  assert.deepEqual((await store.list('A')).map(row => row.id), [newer.id]);
  assert.deepEqual((await store.list('B')).map(row => row.id), [other.id]); store.dispose();
});

test('a load started before removal cannot return a late snapshot that resurrects the deleted image', async () => {
  const backend = new MemoryBackend(); const store = new ImageDraftStore({ backend }); const image = await store.add('A', prepared());
  const pending = gate(); backend.listGate = pending; const loading = store.list('A');
  await pending.entered.promise; const stale = assert.rejects(loading, isCode('stale')); const removal = store.remove('A', image.id);
  pending.release.resolve(); await stale; await removal;
  assert.deepEqual(await store.list('A'), []); store.dispose();
});

test('cancelling a delayed add does not commit it or block later editor operations', async () => {
  const backend = new MemoryBackend(); const store = new ImageDraftStore({ backend }); const pending = gate(); backend.mutateGate = pending;
  const controller = new AbortController(); const adding = store.add('A', prepared(), controller.signal); const rejected = assert.rejects(adding, { name: 'AbortError' });
  await pending.entered.promise; controller.abort(); pending.release.resolve(); await rejected;
  assert.deepEqual(await store.list('A'), []); await store.add('A', prepared()); assert.equal((await store.list('A')).length, 1); store.dispose();
});

test('dispose rejects pending and subsequent operations without claiming persistence', async () => {
  const backend = new MemoryBackend(); const store = new ImageDraftStore({ backend }); const pending = gate(); backend.mutateGate = pending;
  const adding = store.add('A', prepared()); const rejected = assert.rejects(adding, isCode('disposed'));
  await pending.entered.promise; store.dispose(); pending.release.resolve(); await rejected;
  await assert.rejects(store.list('A'), isCode('disposed')); assert.equal(backend.rows.size, 0);
});

test('storage failure is explicit and does not prevent retry after the underlying store recovers', async () => {
  const backend = new MemoryBackend(); const store = new ImageDraftStore({ backend }); backend.failure = new Error('quota exhausted');
  await assert.rejects(store.add('A', prepared()), isCode('storage-failed')); assert.equal(backend.rows.size, 0);
  backend.failure = undefined; await store.add('A', prepared()); assert.equal((await store.list('A')).length, 1); store.dispose();
});

test('IndexedDB is accessed lazily and an unavailable factory is an explicit failure', async () => {
  let opens = 0; const factory = { open() { ++opens; throw new Error('storage denied'); } } as unknown as IDBFactory;
  const store = new ImageDraftStore({ indexedDB: factory }); assert.equal(opens, 0);
  await assert.rejects(store.list('A'), isCode('storage-unavailable')); assert.equal(opens, 1);
  await assert.rejects(store.list('A'), isCode('storage-unavailable')); assert.equal(opens, 2, 'a failed opening is not cached forever'); store.dispose();
});
