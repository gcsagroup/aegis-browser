import {uiText} from '../ui-locale.ts';
import { IMAGE_INPUT_LIMITS, assistantImageMediaType, type AssistantImageMediaType } from '../images/policy.ts';

/** Draft source/deletion lineage only. It grants no tab, document, screen or clipboard access. */
export interface ImageDraftSource {
  readonly kind: 'browser-region' | 'clipboard' | 'file';
  readonly title?: string;
  readonly capturedAt?: string;
  readonly regionId?: string;
}
export interface PreparedDraftImage {
  readonly blob: Blob;
  readonly mediaType: AssistantImageMediaType;
  readonly name?: string;
  readonly width: number;
  readonly height: number;
  readonly source?: ImageDraftSource;
}
export interface ImageDraft extends PreparedDraftImage {
  readonly sessionId: string;
  readonly id: string;
  readonly createdAt: string;
}
export type ImageDraftErrorCode = 'invalid-image' | 'unsupported-image' | 'limit' | 'storage-unavailable' | 'storage-failed' | 'disposed' | 'stale';
export class ImageDraftError extends Error {
  constructor(readonly code: ImageDraftErrorCode, message: string) { super(message); this.name = 'ImageDraftError'; }
}
export interface DecodedDraftImage { readonly width: number; readonly height: number; close?(): void }
export type DraftImageDecoder = (blob: Blob, signal?: AbortSignal) => Promise<DecodedDraftImage>;

function checkSignal(signal?: AbortSignal): void { signal?.throwIfAborted(); }
function abortable<T>(pending: Promise<T>, signal?: AbortSignal, late?: (value: T) => void): Promise<T> {
  if (!signal) return pending;
  return new Promise((resolve, reject) => {
    let settled = false;
    const abort = () => { if (settled) return; settled = true; signal.removeEventListener('abort', abort); reject(signal.reason ?? new DOMException(uiText('common.cancelled'), 'AbortError')); };
    signal.addEventListener('abort', abort, { once: true });
    pending.then(value => {
      if (settled) { late?.(value); return; }
      settled = true; signal.removeEventListener('abort', abort); resolve(value);
    }, error => { if (settled) return; settled = true; signal.removeEventListener('abort', abort); reject(error); });
    if (signal.aborted) abort();
  });
}
function dimensions(width: number, height: number): void {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1) throw new ImageDraftError('invalid-image', uiText('image.invalidSize'));
  if (width > IMAGE_INPUT_LIMITS.maxImageDimension || height > IMAGE_INPUT_LIMITS.maxImageDimension || width * height > IMAGE_INPUT_LIMITS.maxImagePixels) {
    throw new ImageDraftError('limit', uiText('image.dimensionsTooLarge'));
  }
}
function bytes(blob: Blob): void {
  if (!blob || typeof blob.arrayBuffer !== 'function' || typeof blob.slice !== 'function' || !Number.isSafeInteger(blob.size) || blob.size < 1) {
    throw new ImageDraftError('invalid-image', uiText('image.noData'));
  }
  if (blob.size > IMAGE_INPUT_LIMITS.maxImageBytes) throw new ImageDraftError('limit', uiText('image.byteLimit'));
}
function displayName(name?: string): string | undefined {
  if (name === undefined) return undefined;
  if (typeof name !== 'string') throw new ImageDraftError('invalid-image', uiText('image.invalidName'));
  const result = name.split(/[\\/]/).at(-1)?.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 160);
  return result || undefined;
}
function displaySource(source?: ImageDraftSource): ImageDraftSource | undefined {
  if (source === undefined) return undefined;
  if (!source || !['browser-region', 'clipboard', 'file'].includes(source.kind)
    || source.title !== undefined && typeof source.title !== 'string'
    || source.capturedAt !== undefined && (typeof source.capturedAt !== 'string' || source.capturedAt.length > 64 || !Number.isFinite(Date.parse(source.capturedAt)))
    || source.regionId !== undefined && (source.kind !== 'browser-region' || typeof source.regionId !== 'string' || !/^[A-Za-z0-9_-]{1,160}$/.test(source.regionId))) {
    throw new ImageDraftError('invalid-image', uiText('image.invalidSource'));
  }
  return Object.freeze({ kind: source.kind,
    ...source.title === undefined ? {} : { title: source.title.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 512) },
    ...source.capturedAt === undefined ? {} : { capturedAt: source.capturedAt },
    ...source.regionId === undefined ? {} : { regionId: source.regionId } });
}

/** Read intrinsic dimensions before allocating a decoded bitmap. The decoder still verifies the complete image. */
function imageHeader(data: Uint8Array): { mediaType: AssistantImageMediaType; width: number; height: number } {
  const fail = () => new ImageDraftError('invalid-image', uiText('image.unsupportedFormat'));
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const ascii = (offset: number, text: string) => offset + text.length <= data.length && [...text].every((char, index) => data[offset + index] === char.charCodeAt(0));
  if (data.length >= 33 && data[0] === 137 && ascii(1, 'PNG\r\n\x1a\n') && view.getUint32(8) === 13 && ascii(12, 'IHDR')) {
    return { mediaType: 'image/png', width: view.getUint32(16), height: view.getUint32(20) };
  }
  if (data.length >= 4 && data[0] === 0xff && data[1] === 0xd8) {
    let offset = 2;
    while (offset + 3 < data.length) {
      if (data[offset++] !== 0xff) throw fail();
      while (offset < data.length && data[offset] === 0xff) ++offset;
      const marker = data[offset++];
      if (marker === 0xda || marker === 0xd9 || marker === undefined) break;
      if (marker === 0x01 || marker >= 0xd0 && marker <= 0xd7) continue;
      if (offset + 2 > data.length) throw fail();
      const length = view.getUint16(offset);
      if (length < 2 || offset + length > data.length) throw fail();
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        if (length < 8) throw fail();
        return { mediaType: 'image/jpeg', width: view.getUint16(offset + 5), height: view.getUint16(offset + 3) };
      }
      offset += length;
    }
    throw fail();
  }
  if (data.length >= 30 && ascii(0, 'RIFF') && ascii(8, 'WEBP')) {
    if (view.getUint32(4, true) + 8 > data.length) throw fail();
    if (ascii(12, 'VP8X')) {
      if (view.getUint32(16, true) < 10 || (data[20]! & 2) !== 0) throw new ImageDraftError('unsupported-image', uiText('image.animated'));
      const u24 = (offset: number) => data[offset]! | data[offset + 1]! << 8 | data[offset + 2]! << 16;
      return { mediaType: 'image/webp', width: u24(24) + 1, height: u24(27) + 1 };
    }
    if (ascii(12, 'VP8 ') && data[23] === 0x9d && data[24] === 1 && data[25] === 0x2a) {
      return { mediaType: 'image/webp', width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff };
    }
    if (ascii(12, 'VP8L') && data[20] === 0x2f) {
      const packed = view.getUint32(21, true);
      return { mediaType: 'image/webp', width: (packed & 0x3fff) + 1, height: (packed >>> 14 & 0x3fff) + 1 };
    }
  }
  throw fail();
}
const browserDecoder: DraftImageDecoder = async (blob, signal) => {
  checkSignal(signal);
  if (typeof globalThis.createImageBitmap !== 'function') throw new ImageDraftError('unsupported-image', uiText('image.decoderUnavailable'));
  return abortable(globalThis.createImageBitmap(blob), signal, bitmap => bitmap.close());
};

/** Prepare a static, user-provided raster. No clipboard read, page read, upload or sharing happens here. */
export async function prepareDraftImage(blob: Blob, name?: string, signal?: AbortSignal, source?: ImageDraftSource,
  options: { decoder?: DraftImageDecoder } = {}): Promise<PreparedDraftImage> {
  checkSignal(signal); bytes(blob);
  const header = imageHeader(new Uint8Array(await abortable(blob.arrayBuffer(), signal)));
  dimensions(header.width, header.height);
  if (blob.type && blob.type.toLowerCase() !== header.mediaType) throw new ImageDraftError('invalid-image', uiText('image.typeMismatch'));
  const normalized = blob.type === header.mediaType ? blob : blob.slice(0, blob.size, header.mediaType);
  let decoded: DecodedDraftImage | undefined;
  try {
    decoded = await abortable((options.decoder ?? browserDecoder)(normalized, signal), signal, image => image.close?.());
    checkSignal(signal); dimensions(decoded.width, decoded.height);
    return Object.freeze({ blob: normalized, mediaType: header.mediaType, width: decoded.width, height: decoded.height,
      ...displayName(name) ? { name: displayName(name) } : {}, ...source ? { source: displaySource(source) } : {} });
  } catch (error) {
    if (signal?.aborted || error instanceof ImageDraftError) throw error;
    throw new ImageDraftError('invalid-image', uiText('image.decodeFailed'));
  } finally { decoded?.close?.(); }
}

/** Test seam. Production uses one IDB readwrite transaction for the complete session mutation. */
export interface ImageDraftBackend {
  list(sessionId: string, signal: AbortSignal): Promise<readonly ImageDraft[]>;
  mutate(sessionId: string, change: (rows: readonly ImageDraft[]) => readonly ImageDraft[], signal: AbortSignal): Promise<readonly ImageDraft[]>;
  dispose(): void;
}
function identity(value: unknown): value is string { return typeof value === 'string' && /^[A-Za-z0-9_-]{1,256}$/.test(value); }
function checkedPrepared(value: PreparedDraftImage): PreparedDraftImage {
  bytes(value.blob); dimensions(value.width, value.height);
  if (!assistantImageMediaType(value.mediaType) || value.blob.type !== value.mediaType) throw new ImageDraftError('invalid-image', uiText('image.invalidFormat'));
  const name = displayName(value.name); const source = displaySource(value.source);
  return Object.freeze({ blob: value.blob, mediaType: value.mediaType, width: value.width, height: value.height,
    ...name ? { name } : {}, ...source ? { source } : {} });
}
function checkedRows(rows: readonly ImageDraft[], sessionId: string): readonly ImageDraft[] {
  if (!Array.isArray(rows)) throw new ImageDraftError('storage-failed', uiText('image.draftCorrupt'));
  const ids = new Set<string>();
  const result = rows.map(row => {
    if (!row || row.sessionId !== sessionId || !identity(row.id) || ids.has(row.id) || typeof row.createdAt !== 'string' || !Number.isFinite(Date.parse(row.createdAt))) {
      throw new ImageDraftError('storage-failed', uiText('image.draftCorrupt'));
    }
    ids.add(row.id);
    return Object.freeze({ ...checkedPrepared(row), sessionId, id: row.id, createdAt: row.createdAt });
  });
  if (result.length > IMAGE_INPUT_LIMITS.maxImagesPerMessage) throw new ImageDraftError('limit', uiText('image.countLimit', {'0': IMAGE_INPUT_LIMITS.maxImagesPerMessage}));
  if (result.reduce((sum, row) => sum + row.blob.size, 0) > IMAGE_INPUT_LIMITS.maxMessageImageBytes) throw new ImageDraftError('limit', uiText('image.totalBytes'));
  return Object.freeze(result.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)));
}
const storageFailure = (error: unknown) => error instanceof ImageDraftError || error instanceof DOMException && error.name === 'AbortError'
  ? error : new ImageDraftError('storage-failed', uiText('image.saveDraftFailed'));

class IndexedImageDraftBackend implements ImageDraftBackend {
  private opening?: Promise<IDBDatabase>;
  private database?: IDBDatabase;
  private disposed = false;
  constructor(private readonly suppliedFactory?: IDBFactory) {}
  private open(): Promise<IDBDatabase> {
    if (this.disposed) return Promise.reject(new ImageDraftError('disposed', uiText('image.draftClosed')));
    if (this.opening) return this.opening;
    const opening = this.opening = new Promise((resolve, reject) => {
      let failed = false;
      const fail = () => { failed = true; reject(new ImageDraftError('storage-unavailable', uiText('image.storageUnavailable'))); };
      try {
        const factory = this.suppliedFactory ?? globalThis.indexedDB;
        if (!factory) { fail(); return; }
        const request = factory.open('aegis-assistant-image-drafts', 1);
        request.onupgradeneeded = () => {
          const store = request.result.createObjectStore('images', { keyPath: ['sessionId', 'id'] });
          store.createIndex('session', 'sessionId', { unique: false });
        };
        request.onerror = fail; request.onblocked = fail;
        request.onsuccess = () => {
          const db = request.result;
          if (failed || this.disposed) { db.close(); fail(); return; }
          this.database = db;
          db.onversionchange = () => { this.disposed = true; db.close(); };
          resolve(db);
        };
      } catch { fail(); }
    });
    void opening.catch(() => { if (this.opening === opening) this.opening = undefined; });
    return opening;
  }
  private async run(sessionId: string, signal: AbortSignal, change?: (rows: readonly ImageDraft[]) => readonly ImageDraft[]): Promise<readonly ImageDraft[]> {
    const db = await abortable(this.open(), signal); checkSignal(signal);
    if (this.disposed) throw new ImageDraftError('disposed', uiText('image.draftClosed'));
    return new Promise((resolve, reject) => {
      let tx: IDBTransaction;
      try { tx = db.transaction('images', change ? 'readwrite' : 'readonly'); }
      catch (error) { reject(storageFailure(error)); return; }
      let result: readonly ImageDraft[] = []; let failure: unknown;
      const abort = () => { failure = signal.reason ?? new DOMException(uiText('common.cancelled'), 'AbortError'); try { tx.abort(); } catch { /* Already committed. */ } };
      const cleanup = () => signal.removeEventListener('abort', abort);
      tx.oncomplete = () => { cleanup(); resolve(result); };
      tx.onabort = () => { cleanup(); reject(failure ?? storageFailure(tx.error)); };
      tx.onerror = () => { failure ??= storageFailure(tx.error); };
      signal.addEventListener('abort', abort, { once: true });
      try {
        const store = tx.objectStore('images'); const read = store.index('session').getAll(sessionId);
        read.onsuccess = () => {
          try {
            checkSignal(signal);
            const current = read.result as ImageDraft[];
            result = change ? change(current) : current;
            if (change) {
              const previous = new Set(current.map(row => row.id)); const next = new Set(result.map(row => row.id));
              for (const row of current) if (!next.has(row.id)) store.delete([sessionId, row.id]);
              for (const row of result) if (!previous.has(row.id)) store.add(row);
            }
          } catch (error) { failure = error; try { tx.abort(); } catch { /* Already aborted. */ } }
        };
        read.onerror = () => { failure = storageFailure(read.error); };
        if (signal.aborted) abort();
      } catch (error) { failure = storageFailure(error); try { tx.abort(); } catch { cleanup(); reject(failure); } }
    });
  }
  list(sessionId: string, signal: AbortSignal) { return this.run(sessionId, signal); }
  mutate(sessionId: string, change: (rows: readonly ImageDraft[]) => readonly ImageDraft[], signal: AbortSignal) { return this.run(sessionId, signal, change); }
  dispose(): void { this.disposed = true; this.database?.close(); }
}

/** Only unsubmitted editor images. Official accepted images and history never live here. */
export class ImageDraftStore {
  private readonly backend: ImageDraftBackend;
  private readonly lifetime = new AbortController();
  private tail: Promise<void> = Promise.resolve();
  private readonly revisions = new Map<string, number>();
  private disposed = false;
  constructor(options: { backend?: ImageDraftBackend; indexedDB?: IDBFactory } = {}) {
    this.backend = options.backend ?? new IndexedImageDraftBackend(options.indexedDB);
  }
  private session(id: string) { if (!identity(id)) throw new ImageDraftError('storage-failed', uiText('image.invalidSession')); }
  private changed(id: string) { this.revisions.set(id, (this.revisions.get(id) ?? 0) + 1); }
  private schedule<T>(work: (signal: AbortSignal) => Promise<T>, signal?: AbortSignal): Promise<T> {
    if (this.disposed) return Promise.reject(new ImageDraftError('disposed', uiText('image.draftClosed')));
    const active = signal ? AbortSignal.any([signal, this.lifetime.signal]) : this.lifetime.signal;
    const result = this.tail.then(async () => {
      checkSignal(active);
      try { return await work(active); } catch (error) { if (active.aborted) throw active.reason; throw storageFailure(error); }
    });
    this.tail = result.then(() => {}, () => {}); return result;
  }
  async list(sessionId: string): Promise<readonly ImageDraft[]> {
    this.session(sessionId); const revision = this.revisions.get(sessionId) ?? 0;
    return this.schedule(async signal => {
      const rows = checkedRows(await this.backend.list(sessionId, signal), sessionId); checkSignal(signal);
      if ((this.revisions.get(sessionId) ?? 0) !== revision) throw new ImageDraftError('stale', uiText('image.draftChanged'));
      return rows;
    });
  }
  async add(sessionId: string, prepared: PreparedDraftImage, signal?: AbortSignal): Promise<ImageDraft> {
    this.session(sessionId); const image = checkedPrepared(prepared); const row: ImageDraft = Object.freeze({ ...image, sessionId, id: crypto.randomUUID(), createdAt: new Date().toISOString() });
    this.changed(sessionId);
    return this.schedule(async active => {
      const rows = await this.backend.mutate(sessionId, current => {
        const next = checkedRows([...checkedRows(current, sessionId), row], sessionId);
        if (next.reduce((sum, image) => sum + image.width * image.height, 0) > IMAGE_INPUT_LIMITS.maxDraftPixels) {
          throw new ImageDraftError('limit', uiText('image.totalDimensions'));
        }
        return next;
      }, active);
      const saved = checkedRows(rows, sessionId).find(image => image.id === row.id);
      if (!saved) throw new ImageDraftError('storage-failed', uiText('image.saveDraftFailed'));
      return saved;
    }, signal);
  }
  remove(sessionId: string, id: string): Promise<void> { return this.accept(sessionId, [id]); }
  async accept(sessionId: string, ids: readonly string[]): Promise<void> {
    this.session(sessionId);
    if (!Array.isArray(ids) || !ids.every(identity)) return Promise.reject(new ImageDraftError('storage-failed', uiText('image.invalidDraft')));
    const removed = new Set(ids); this.changed(sessionId);
    return this.schedule(async signal => {
      await this.backend.mutate(sessionId, current => checkedRows(current, sessionId).filter(image => !removed.has(image.id)), signal);
    });
  }
  dispose(): void {
    if (this.disposed) return; this.disposed = true;
    this.lifetime.abort(new ImageDraftError('disposed', uiText('image.draftClosed'))); this.backend.dispose(); this.revisions.clear();
  }
}
