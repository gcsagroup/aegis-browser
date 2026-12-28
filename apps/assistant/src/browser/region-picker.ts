import { createHash } from 'node:crypto';
import { parseCaptureManifest, type BrowserCaptureDocument, type BrowserCaptureManifest, type BrowserRegionCapture } from './capture.ts';
import { NativeChannelError } from './native-channel.ts';
import { IMAGE_INPUT_LIMITS } from '../images/policy.ts';

export interface RegionPickerState { captureId: string; state: 'pending' | 'canceled'; reason?: string; finished: boolean; removedRegionIds: readonly string[];
  regions: { id: string; state: 'pending' | 'ready' | 'canceled'; manifest?: BrowserCaptureManifest; reason?: string }[] }
export interface NativeRegionPicker {
  readonly id: string; readonly sessionId: string;
  readonly closed: boolean;
  status(signal?: AbortSignal): Promise<RegionPickerState>;
  read(id: string, signal?: AbortSignal): Promise<BrowserRegionCapture>;
  remove(id: string, signal?: AbortSignal): Promise<void>;
  seal(signal?: AbortSignal): Promise<void>;
  dispose(): Promise<readonly string[]>;
}
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const id = (v: unknown): v is string => typeof v === 'string' && /^[a-zA-Z0-9_-]{1,160}$/.test(v);
const failure = () => new NativeChannelError('protocol-error');
const reasons = new Set(['canceled','stale-document','viewport-changed','timeout','capture-too-large','unavailable']);

/** A bounded native resource lease. Images are never retained here or put in JSON. */
export function regionPicker(options: { captureId: string; sessionId: string; document: BrowserCaptureDocument; maxRegions: number;
  /** HTTP/draft destination only; manifests and Native packets keep sessionId. */
  attachmentSessionId?: string;
  /** Controlled lease tests only; the product keeps the native two-minute lease. */
  leaseMs?: number;
  signal: AbortSignal; current(signal: AbortSignal): Promise<void>;
  request(method: 'context/capture-status' | 'context/capture-read' | 'context/capture-release' | 'context/capture-seal', extra: object, signal?: AbortSignal): Promise<unknown> }): NativeRegionPicker {
  const lifetime = new AbortController(); let closing: Promise<readonly string[]> | undefined, expired = false;
  const removed = (raw: unknown): readonly string[] => {
    if (!object(raw) || !Array.isArray(raw.removedRegionIds) || raw.removedRegionIds.length > IMAGE_INPUT_LIMITS.maxCaptureOperations || !raw.removedRegionIds.every(id)) throw failure();
    return raw.removedRegionIds as string[];
  };
  const active = (signal?: AbortSignal) => AbortSignal.any([options.signal, lifetime.signal, ...signal ? [signal] : []]);
  const dispose = () => closing ??= (async () => {
    lifetime.abort(); clearTimeout(expiry); options.signal.removeEventListener('abort', abort);
    const result = await options.request('context/capture-release', {}, AbortSignal.timeout(2000));
    return removed(result);
  })();
  const abort = () => { void dispose().catch(() => {}); };
  const expiry = setTimeout(() => { expired = true; abort(); }, options.leaseMs ?? 120_000); expiry.unref();
  options.signal.addEventListener('abort', abort, { once: true });
  const ended = async (signal?: AbortSignal): Promise<RegionPickerState> => {
    signal?.throwIfAborted(); options.signal.throwIfAborted();
    const removedRegionIds = await dispose();
    signal?.throwIfAborted(); options.signal.throwIfAborted();
    return { captureId: options.captureId, state: 'canceled', reason: 'timeout', finished: true, regions: [], removedRegionIds };
  };
  const status = async (signal?: AbortSignal): Promise<RegionPickerState> => {
    if (expired) return ended(signal);
    try {
    const current = active(signal); current.throwIfAborted();
    const raw = await options.request('context/capture-status', {}, current);
    if (!object(raw) || raw.captureId !== options.captureId) throw failure();
    const removedRegionIds = removed(raw);
    if (typeof raw.finished !== 'boolean') throw failure();
    if (raw.state === 'canceled' && reasons.has(String(raw.reason))) return { captureId: options.captureId, state: 'canceled', reason: String(raw.reason), regions: [], removedRegionIds, finished: raw.finished };
    await options.current(current);
    if (raw.state !== 'pending' || !Array.isArray(raw.regions) || raw.regions.length > options.maxRegions) throw failure();
    const regions = raw.regions.map(value => {
      if (!object(value) || !id(value.captureId) || !['pending', 'ready', 'canceled'].includes(String(value.state))) throw failure();
      if (value.state === 'ready') return { id: value.captureId, state: 'ready' as const, manifest: parseCaptureManifest(value.manifest, value.captureId, options.sessionId, options.document) };
      if (value.state === 'canceled' && !reasons.has(String(value.reason))) throw failure();
      return { id: value.captureId, state: value.state as 'pending' | 'canceled', ...value.reason ? { reason: String(value.reason) } : {} };
    });
    if (new Set(regions.map(row => row.id)).size !== regions.length) throw failure();
    current.throwIfAborted(); return { captureId: options.captureId, state: 'pending', regions, removedRegionIds, finished: raw.finished };
    } catch (error) { if (expired) return ended(signal); throw error; }
  };
  if (options.signal.aborted) abort();
  return { id: options.captureId, sessionId: options.attachmentSessionId ?? options.sessionId, get closed() { return lifetime.signal.aborted; }, status, dispose,
    async seal(signal) {
      if (expired) { await ended(signal); return; }
      try { const current = active(signal); await options.current(current); await options.request('context/capture-seal', {}, current); }
      catch (error) { if (expired) { await ended(signal); return; } throw error; }
    },
    async remove(regionId, signal) {
      if (!id(regionId)) throw failure();
      signal?.throwIfAborted(); options.signal.throwIfAborted();
      if (expired) throw new NativeChannelError('timeout');
      try {
        const current = active(signal); await options.current(current);
        const reply = await options.request('context/capture-release', { regionId }, current);
        if (!object(reply) || reply.released !== true) throw failure();
      } catch (error) {
        signal?.throwIfAborted(); options.signal.throwIfAborted();
        if (expired) throw new NativeChannelError('timeout'); throw error;
      }
    },
    async read(regionId, signal) {
      if (!id(regionId)) throw failure();
      signal?.throwIfAborted(); options.signal.throwIfAborted();
      if (expired) throw new NativeChannelError('timeout');
      try {
      const current = active(signal), before = await status(current);
      const manifest = before.regions.find(row => row.id === regionId && row.state === 'ready')?.manifest;
      if (!manifest) throw new NativeChannelError(before.reason === 'timeout' ? 'timeout' : 'stale-document');
      const data = Buffer.alloc(manifest.byteLength); let offset = 0;
      while (offset < data.length) {
        const raw = await options.request('context/capture-read', { regionId, offset }, current);
        if (!object(raw) || raw.captureId !== regionId || raw.offset !== offset || typeof raw.data !== 'string'
          || raw.data.length > 180_000 || typeof raw.done !== 'boolean') throw failure();
        const chunk = Buffer.from(raw.data, 'base64');
        if (chunk.toString('base64') !== raw.data || chunk.length !== Math.min(128 * 1024, data.length - offset)
          || raw.done !== (offset + chunk.length === data.length)) throw failure();
        chunk.copy(data, offset); offset += chunk.length;
      }
      if (createHash('sha256').update(data).digest('hex') !== manifest.sha256
        || !data.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))
        || data.readUInt32BE(16) !== manifest.width || data.readUInt32BE(20) !== manifest.height) throw failure();
      const after = await status(current);
      if (!after.regions.some(row => row.id === regionId && row.manifest?.sha256 === manifest.sha256)) throw new NativeChannelError('stale-document');
      current.throwIfAborted(); return { manifest, data };
      } catch (error) {
        signal?.throwIfAborted(); options.signal.throwIfAborted();
        if (expired) throw new NativeChannelError('timeout'); throw error;
      }
    },
  };
}
