import {uiText} from '../ui-locale.ts';
import type {UiMessageId} from '../ui-messages.ts';
import {refusalId, retryRefusals} from '../bridge-notices.ts';
import type { ClientTransportHooks } from '@deepseek-ai/dsh-client-connection/client';
import { normalizeBrowserLink } from '../browser/links.ts';
import {validWorkspacePreviewQuery, parseWorkspacePreview, type WorkspacePreviewQuery, type WorkspacePreviewResult} from '../browser/workspace-preview.ts';
import type { LinkedReadSelection } from '../browser/native-client.ts';
import type {BrowserViewGesture} from '../browser/session-contract.ts';
import {parseBrowserSurfaceState, type BrowserSurfaceState} from './browser-context.ts';
import {BROWSER_STATE_FORMAT_HEADER, COMPACT_BROWSER_STATE_FORMAT} from '../browser/surface-state-wire.ts';

/** Keep the public carrier result complete; the compact marker belongs only
 * to the wire. Legacy/unconnected responses keep their existing contract. */
function decodeBrowserState(value: unknown): unknown {
  return value !== null && typeof value === 'object' && 'browserStateFormat' in value
    ? parseBrowserSurfaceState(value) : value;
}
import {conversationViewStamp, parseConversationView, type NativeConversationView} from '../browser/conversation-view.ts';
import {interruptionTarget, type InterruptionTarget} from '../interruption.ts';
import type {ModelSelection} from '@deepseek-ai/dsh-api-session-controller/types';
import type { FileUploadFetch } from '@deepseek-ai/dsh-client-file-upload/types';
import { IMAGE_INPUT_LIMITS, assistantImageMediaType } from '../images/policy.ts';
import { FILE_LIMITS, fileFormat, type FileTextPreview } from '../files/formats.ts';
import type { FileAttachmentRef } from '@deepseek-ai/dsh-attachment/types';
import { parseSkillChoices, type SkillChoice } from '../skills/catalog.ts';
import { parseActionApproval, parseActionPermission, type ActionApprovalQuestion, type ActionApprovalSnapshot, type ActionPermissionState, type ActionGrantScope } from '../browser/action-permission.ts';
import { textDraftSnapshot, type TextDraftSnapshot, type TextDraftWrite, type TextDraftAccept, type TextDraftErrorCode } from '../text-drafts.ts';
import { ACTION_APPROVAL_STREAM, BROWSER_STATE_STREAM, STREAM_RESPONSE_BYTES, STREAM_BATCH_MAX, STREAM_LIMIT } from '../stream-carrier.ts';
import {PENDING_CONTINUATION_CANCELLED, PENDING_CONTINUATION_STOPPED, type PendingContinuationIntent} from '../pending-continuation.ts';
import {AssistantUiError} from './error-notice.ts';

type StreamFrame = { id: string } & (
  { type: 'data'; value: unknown } | { type: 'data'; values: readonly unknown[] } | { type: 'end' | 'lost' } |
  { type: 'error'; error: { code: string; message: string; details: object } }
);
function isStreamFrame(frame: unknown): frame is StreamFrame {
  if (!frame || typeof frame !== 'object' || !('id' in frame) || typeof frame.id !== 'string' || !('type' in frame)) return false;
  if (frame.type === 'data') {
    const single = 'value' in frame, batch = 'values' in frame;
    return single !== batch && (!batch || Array.isArray(frame.values) && frame.values.length > 0 && frame.values.length <= STREAM_BATCH_MAX);
  }
  if (frame.type === 'end' || frame.type === 'lost') return true;
  return frame.type === 'error' && 'error' in frame && typeof frame.error === 'object' && frame.error !== null
    && 'message' in frame.error && typeof frame.error.message === 'string' && 'code' in frame.error && typeof frame.error.code === 'string'
    && 'details' in frame.error && typeof frame.error.details === 'object' && frame.error.details !== null;
}
interface Options { token: string; baseURL?: string; fetch?: typeof globalThis.fetch; heartbeatMs?: number; signal?: AbortSignal }
interface SourceSubmissionSelection {
  readonly purpose: 'source-bound';
  readonly key: string;
  readonly selectionOnly: boolean;
  readonly linkedSources: readonly LinkedReadSelection[];
}
type SubmissionSelection = SourceSubmissionSelection | {readonly purpose: 'conversation-view'; readonly stamp: string;readonly linkedSources:readonly LinkedReadSelection[]};
export interface BrowserRegionPicker {
  status(): Promise<{ state: 'pending' | 'canceled'; reason?: string; finished: boolean; removedRegionIds: readonly string[]; regions: { id: string; state: 'pending' | 'ready' | 'canceled'; reason?: string }[] }>;
  read(regionId: string): Promise<{ blob: Blob; title: string; capturedAt: string }>;
  remove(regionId: string): Promise<void>;
  seal(): Promise<void>;
  dispose(): Promise<readonly string[]>;
}
export class BrowserSelectionError extends Error {
  constructor(message: string, readonly code?: 'no-selection' | 'selection-too-large') { super(message); }
}
const captureMessages = new Map<string, UiMessageId>([
  ['canceled', 'capture.cancelled'], ['viewport-changed', 'capture.viewportChanged'],
  ['stale-document', 'capture.pageSwitched'], ['scope-mismatch', 'capture.tabSwitched'],
  ['capture-too-large', 'capture.oversizedSelection'], ['timeout', 'capture.timeout'],
  ['unsupported-page', 'capture.unsupported'],
]);
export class BrowserCaptureError extends Error {
  constructor(message: string, readonly code?: string) { super(message); }
}
export class DraftPersistenceError extends Error {
  constructor(readonly code: TextDraftErrorCode = 'DRAFT_STORAGE') { super(uiText('draft.saveRetry')); }
}
export interface AssistantHttpTransport {
  readEditorDraft(sessionId: string): Promise<TextDraftSnapshot>;
  writeEditorDraft(request: TextDraftWrite): Promise<TextDraftSnapshot>;
  acceptEditorDraft(request: TextDraftAccept): Promise<TextDraftSnapshot>;
  archivedSessions(): Promise<readonly string[]>;
  archiveSession(sessionId: string): Promise<readonly string[]>;
  sessionMarkdown(sessionId: string, versions: ReadonlyMap<number, number>, signal: AbortSignal): Promise<string>;
  skills(): Promise<readonly SkillChoice[]>;
  watchActionApprovals(afterVersion: number, signal: AbortSignal): Promise<ActionApprovalSnapshot>;
  answerActionApproval(question: ActionApprovalQuestion, outcome: 'allowed-once' | 'rejected' | 'cancelled', grantScope?: ActionGrantScope, signal?: AbortSignal): Promise<void>;
  closeActionApprovals(): Promise<void>;
  endActionRequest(sessionId: string, requestId: string): Promise<void>;
  actionPermission(sessionId: string, operation: 'state' | 'revoke'): Promise<ActionPermissionState>;
  sessionLog(sessionId: string, signal: AbortSignal): Promise<Blob>;
  sessionFile(sessionId: string, file: FileAttachmentRef, signal: AbortSignal): Promise<Blob>;
  sessionFilePreview(sessionId: string, file: FileAttachmentRef, signal: AbortSignal): Promise<FileTextPreview>;
  searchHistory(query: string, signal: AbortSignal): Promise<import('@deepseek-ai/dsh-api-session-controller/types').SessionSearchValue>;
  transport: ClientTransportHooks;
  fileUploadFetch: FileUploadFetch;
  dispose(): Promise<void>;
  onBeforeClose(cleanup: () => Promise<void>): () => void;
  removedImageDraftRegions(sessionId: string, regionIds: readonly string[]): Promise<readonly string[]>;
  browserState(): Promise<unknown>;
  conversationView(signal?: AbortSignal): Promise<NativeConversationView>;
  selectConversation(sessionId: string, expectedStamp: string, signal?: AbortSignal): Promise<NativeConversationView>;
  createWindowConversation(expectedStamp: string, currentSourceKey?: string, signal?: AbortSignal): Promise<BrowserSurfaceState>;
  prepareWorkspaceRequest(sessionId: string, requestId: string, stamp: string, currentSourceKey: string | null, signal: AbortSignal,linkedSources?:readonly LinkedReadSelection[]): Promise<void>;
  releaseWorkspacePreparation(sessionId: string, requestId: string): Promise<void>;
  browserLinkedReadChoices(sessionId: string, selectionKey: string, signal?: AbortSignal,viewStamp?:string): Promise<unknown>;
  watchBrowserState(afterVersion: number, signal?: AbortSignal): Promise<unknown>;
  watchBrowserStates(afterVersion: number, signal?: AbortSignal): AsyncIterable<unknown>;
  setBrowserSharing(sessionId: string, tabId: string, enabled: boolean, selectionKey: string, sourceSelectionId?: string, gesture?: BrowserViewGesture): Promise<unknown>;
  newBrowserConversation(sessionId: string, selectionKey: string): Promise<unknown>;
  captureBrowserSelection(sessionId: string, selectionKey: string, signal?: AbortSignal, intentId?: string): Promise<unknown>;
  captureBrowserRegion(sessionId: string, selectionKey: string, signal?: AbortSignal, gesture?: BrowserViewGesture): Promise<{ blob: Blob; title: string; capturedAt: string }>;
  beginBrowserRegions(sessionId: string, selectionKey: string, maxRegions: number, signal: AbortSignal, gesture?: BrowserViewGesture): Promise<BrowserRegionPicker>;
  retryAnswer(sessionId: string, intent: { actionId: string; endedTurn: number; endSeq: number }, preparationSignal?: AbortSignal): Promise<void>;
  continuePending(sessionId: string, intent: PendingContinuationIntent): Promise<void>;
  editQuestion(sessionId: string, intent: { actionId: string; messageId: string; text: string }, selectionKey?: string, preparationSignal?: AbortSignal, conversationStamp?: string): Promise<{ sessionId: string; opened: boolean }>;
  acknowledgeBrowserSelection(sessionId: string, selectionKey: string, intentId: string, signal?: AbortSignal): Promise<void>;
  openBrowserHistory(sessionId: string, selectionKey: string, fromSharedOffer?: boolean): Promise<void>;
  openBrowserLink(sessionId: string, url: string, selectionKey: string): Promise<void>;
  showWorkspaceLink(sessionId: string, stamp: string, url: string, newTab?: boolean): Promise<void>;
  workspacePreview(sessionId: string, stamp: string, query: WorkspacePreviewQuery, signal: AbortSignal): Promise<WorkspacePreviewResult>;
  openAssistantSettings(): Promise<void>;
  rememberSubmissionSelection(requestId: string, selectionKey: string, selectionOnly?: boolean,
    linkedSources?: readonly LinkedReadSelection[]): void;
  rememberSubmissionConversation(requestId: string, stamp: string,linkedSources?:readonly LinkedReadSelection[]): void;
  rememberSubmissionInterruption(requestId: string, target: InterruptionTarget, model?: ModelSelection): void;
}

/** Authenticated loopback carrier; official Client still owns RPC envelopes and all projection state. */
export async function createAssistantHttpTransport(options: Options): Promise<AssistantHttpTransport> {
  options.signal?.throwIfAborted();
  const base = new URL(options.baseURL ?? globalThis.location.origin);
  if (!['http:', 'https:'].includes(base.protocol) || !['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname)
    || base.username || base.password || base.search || base.hash || !/^[\x21-\x7e]{32,256}$/.test(options.token)) {
    throw new Error('Assistant transport requires an explicit loopback origin and in-memory token');
  }
  const doFetch = options.fetch ?? globalThis.fetch.bind(globalThis);
  const lifetime = new AbortController();
  const draftLifetime = new AbortController();
  const closeHooks = new Set<() => Promise<void>>();
  const activeSignal = options.signal === undefined ? lifetime.signal : AbortSignal.any([lifetime.signal, options.signal]);
  let viewId: string | undefined;
  let opening: Promise<string> | undefined;
  let disposed = false;
  interface RemoteStream {
    view: string;
    endpoint: string;
    signal: AbortSignal;
    retire(reason: Error): void;
    cancel(): Promise<void>;
    cleanup?: Promise<void>;
  }
  // Exact remote resources, including lost open/cancel receipts. This is not a
  // request queue: active streams remain concurrent and business calls never replay.
  const remoteStreams = new Map<string, RemoteStream>();
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  const submissionSelections = new Map<string, SubmissionSelection>();
  const submissionInterruptions = new Map<string, {target: InterruptionTarget; model?: ModelSelection}>();
  async function ensureView(signal: AbortSignal = activeSignal): Promise<string> {
    signal.throwIfAborted();
    if (disposed) throw new Error('Assistant view is closed');
    if (viewId) return viewId;
    const pending = opening ??= (async () => {
      // A View is shared by independent callers. Bound the whole local open,
      // including its body, without letting one caller abort its siblings.
      const openingSignal = AbortSignal.any([activeSignal, AbortSignal.timeout(5000)]);
      const response = await doFetch(new URL('/bridge/view/open', base), {
        method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${options.token}`,
          [BROWSER_STATE_FORMAT_HEADER]: COMPACT_BROWSER_STATE_FORMAT }, body: '{}', signal: openingSignal,
      });
      if (!response.ok) throw new Error(`Assistant view open failed: HTTP ${response.status}`);
      const data: unknown = await response.json();
      if (typeof data !== 'object' || data === null || !('viewId' in data) || typeof data.viewId !== 'string' || !/^[A-Za-z0-9_-]{1,160}$/.test(data.viewId)) {
        throw new Error('Invalid assistant view response');
      }
      if (disposed || openingSignal.aborted) {
        await closeView(data.viewId);
        if (disposed) throw new Error('Assistant view is closed');
        openingSignal.throwIfAborted();
      }
      return viewId = data.viewId;
    })().finally(() => { opening = undefined; });
    if (signal === activeSignal) return pending;
    return new Promise<string>((resolve, reject) => {
      const aborted = () => { signal.removeEventListener('abort', aborted); reject(signal.reason); };
      signal.addEventListener('abort', aborted, { once: true });
      pending.then(value => { signal.removeEventListener('abort', aborted); resolve(value); },
        error => { signal.removeEventListener('abort', aborted); reject(error); });
    });
  }
  async function post(path: string, body: string, signal?: AbortSignal, keepalive = false, explicitView?: string,
    selectionKey?: string, selectionOnly = false, conversationStamp?: string): Promise<Response> {
    signal?.throwIfAborted();
    const id = explicitView ?? await ensureView(signal);
    const response = await doFetch(new URL(path, base), {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${options.token}`, 'x-aegis-view': id,
        ...selectionKey ? { 'x-aegis-selection': selectionKey } : {}, ...selectionOnly ? { 'x-aegis-input-scope': 'selection-only' } : {},
        ...conversationStamp ? {'x-aegis-conversation-stamp': conversationStamp} : {} },
      body, keepalive, ...signal ? { signal } : {},
    });
    if (response.status === 410) {
      if (viewId === id) viewId = undefined;
      for (const [streamId, stream] of remoteStreams) if (stream.view === id) {
        remoteStreams.delete(streamId);
        // The old View is no longer addressable; this is not a stream-close ACK.
        // Only logical streams recover; the failed RPC is still returned to
        // its caller. Opening another View retains Native surface checks.
        stream.retire(streamCarrierError('Assistant view expired'));
      }
    }
    return response;
  }
  async function closeView(id: string): Promise<void> {
    await post('/bridge/view/close', '{}', AbortSignal.timeout(2000), true, id)
      .then(response => { void response.body?.cancel(); }).catch(() => {});
  }
  /** A decision has already been made; only its HTTP receipt is pending.
   * Allow the Native 10s RPC watchdog plus transport margin. Keep this signal
   * through body consumption; it never limits the human approval watch.
   */
  async function nativeReceipt<T>(unconfirmed: string, operation: (signal: AbortSignal) => Promise<T>, signal?: AbortSignal): Promise<T> {
    const deadline = AbortSignal.timeout(12_000);
    try { return await operation(AbortSignal.any([activeSignal, deadline, ...signal ? [signal] : []])); }
    catch (error) {
      if (deadline.aborted && !activeSignal.aborted && !signal?.aborted) throw new Error(unconfirmed);
      throw error;
    }
  }
  function streamCarrierError(message: string, cause?: unknown): Error {
    // The official Gateway normalizes this public marker across Client bundles.
    return Object.assign(new Error(message, { cause }), { dshRemoteStreamFailure: { kind: 'carrier' } });
  }
  function streamHttpError(status: number, message: string): Error {
    return [408, 429, 502, 503, 504].includes(status) ? streamCarrierError(message) : new Error(message);
  }
  async function streamIO<T>(operation: () => Promise<T>, caller: AbortSignal): Promise<T> {
    try { return await operation(); }
    catch (error) {
      // Only physical fetch/body operations enter here. HTTP/protocol validation
      // stays outside, as do caller cancellation and permanent View disposal.
      caller.throwIfAborted(); activeSignal.throwIfAborted();
      throw streamCarrierError(error instanceof Error ? error.message : 'Assistant stream I/O failed', error);
    }
  }
  type StreamWaiter = PromiseWithResolvers<StreamFrame>;
  type Delivery = { frame: StreamFrame } | { error: unknown };
  interface StreamSlot {
    ready?: Delivery;
    waiting?: StreamWaiter;
    ended?: true;
  }
  interface Downlink {
    streams: Map<string, StreamSlot>;
    reading: boolean;
  }
  const downlinks = new Map<string, Downlink>();
  async function reclaimStreams(owner: string, signal: AbortSignal) {
    const retired = [...remoteStreams.values()].filter(stream => stream.view === owner && stream.signal.aborted);
    if (!retired.length) return;
    signal.throwIfAborted();
    const pending = Promise.all(retired.map(stream => stream.cancel()));
    // A new caller can leave immediately without aborting shared physical cleanup.
    await new Promise<void>((resolve, reject) => {
      const abort = () => { signal.removeEventListener('abort', abort); reject(signal.reason); };
      signal.addEventListener('abort', abort, { once: true });
      pending.then(() => { signal.removeEventListener('abort', abort); resolve(); },
        error => { signal.removeEventListener('abort', abort); reject(error); });
      if (signal.aborted) abort();
    });
  }
  function deliver(slot: StreamSlot, delivery: Delivery) {
    if ('error' in delivery || delivery.frame.type !== 'data') slot.ended = true;
    const waiting = slot.waiting;
    slot.waiting = undefined;
    if (waiting === undefined) slot.ready = delivery;
    else if ('error' in delivery) waiting.reject(delivery.error);
    else waiting.resolve(delivery.frame);
  }
  async function readStreams(owner: string, downlink: Downlink) {
    downlink.reading = true;
    return (async () => {
      while (true) {
        const batch = new Map([...downlink.streams].filter(([, slot]) => !slot.ended && slot.ready === undefined));
        if (batch.size === 0) return;
        try {
          const signal = AbortSignal.any([activeSignal, AbortSignal.timeout(5000)]);
          const body = JSON.stringify({ ids: [...batch.keys()] });
          const response = await streamIO(() => post('/bridge/stream/read', body, signal, false, owner), activeSignal);
          if (!response.ok) {
            const message = `Assistant stream read failed: HTTP ${response.status}`;
            // Let the official Client rebuild a cursor-based read stream. Do
            // not replay prompts/actions or classify auth/protocol faults as transient.
            throw streamHttpError(response.status, message);
          }
          const bytes = await streamIO(() => response.arrayBuffer(), activeSignal);
          if (bytes.byteLength > STREAM_RESPONSE_BYTES) throw new Error('Assistant stream response exceeds the limit');
          const frames: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
          if (!Array.isArray(frames) || frames.length > batch.size || !frames.every(isStreamFrame)
            || new Set(frames.map(frame => frame.id)).size !== frames.length || frames.some(frame => !batch.has(frame.id))) {
            throw new Error('Invalid assistant stream response');
          }
          for (const frame of frames) {
            const slot = batch.get(frame.id)!;
            if (downlink.streams.get(frame.id) === slot) deliver(slot, { frame });
          }
        } catch (error) {
          // A lost response may have consumed the frames. Let official Client recover via fresh logical streams.
          for (const [id, slot] of batch) if (downlink.streams.get(id) === slot) deliver(slot, { error });
        }
      }
    })().finally(() => {
      downlink.reading = false;
      if (downlink.streams.size === 0) downlinks.delete(owner);
    });
  }
  function subscribe(owner: string, id: string, signal: AbortSignal) {
    let downlink = downlinks.get(owner);
    if (!downlink) {
      downlink = { streams: new Map(), reading: false };
      downlinks.set(owner, downlink);
    }
    const carrier = downlink;
    const slot: StreamSlot = {};
    carrier.streams.set(id, slot);
    const start = () => { if (!carrier.reading) void readStreams(owner, carrier); };
    return {
      async next(): Promise<StreamFrame> {
        signal.throwIfAborted();
        const ready = slot.ready;
        slot.ready = undefined;
        if (ready !== undefined) {
          if ('error' in ready) throw ready.error;
          if (ready.frame.type === 'data') start();
          return ready.frame;
        }
        const waiter = Promise.withResolvers<StreamFrame>();
        slot.waiting = waiter;
        start();
        return waiter.promise;
      },
      close() {
        carrier.streams.delete(id);
        if (!carrier.reading && carrier.streams.size === 0) downlinks.delete(owner);
        slot.waiting?.reject(signal.reason);
        slot.waiting = undefined;
      },
    };
  }
  async function* openStream(endpoint: string, payload: unknown, signal: AbortSignal, uplink?: AsyncIterable<unknown>) {
    const id = crypto.randomUUID();
    const streamLifetime = new AbortController();
    const combined = AbortSignal.any([signal, activeSignal, streamLifetime.signal]);
    const owner = await ensureView(combined);
    await reclaimStreams(owner, combined);
    combined.throwIfAborted();
    if (disposed || viewId !== owner) throw new Error('Assistant view changed before stream admission');
    if (remoteStreams.size >= STREAM_LIMIT) throw new Error('Assistant stream cleanup is not confirmed');
    if (endpoint === BROWSER_STATE_STREAM && [...remoteStreams.values()].some(stream => stream.view === owner
      && stream.endpoint === endpoint && !stream.signal.aborted)) throw new Error('An assistant browser watch is already active');
    let uplinkFailure: unknown;
    let subscription: ReturnType<typeof subscribe> | undefined;
    const remote: RemoteStream = { view: owner, endpoint, signal: combined, retire: reason => streamLifetime.abort(reason), cancel: () => cancel() };
    const cancel = (): Promise<void> => {
      subscription?.close();
      if (remoteStreams.get(id) !== remote) return Promise.resolve();
      if (remote.cleanup) return remote.cleanup;
      // Cleanup must remain deliverable after either caller or carrier cancellation.
      const pending: Promise<void> = (async () => {
        // The old stream signal is already aborted; cleanup has its own bounded
        // lifetime, while a successor's wait can still be cancelled independently.
        const body = JSON.stringify({ id });
        const response = await streamIO(() => post('/bridge/stream/cancel', body, AbortSignal.timeout(2000), true, owner), activeSignal);
        if (response.status === 410) { await response.body?.cancel(); return; }
        if (!response.ok) throw new Error(`Assistant stream cancellation failed: HTTP ${response.status}`);
        const bytes = await streamIO(() => response.arrayBuffer(), activeSignal);
        const value: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
        if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== 1
          || !('ok' in value) || value.ok !== true) throw new Error('Invalid assistant stream cancellation receipt');
        if (remoteStreams.get(id) === remote) remoteStreams.delete(id);
      })().finally(() => { if (remote.cleanup === pending) remote.cleanup = undefined; });
      return remote.cleanup = pending;
    };
    remoteStreams.set(id, remote);
    const onAbort = () => { void cancel().catch(() => {}); };
    try {
      const openingSignal = AbortSignal.any([combined, AbortSignal.timeout(5000)]);
      const body = JSON.stringify({ id, endpoint, payload });
      const response = await streamIO(() => post('/bridge/stream/open', body, openingSignal, false, owner), combined);
      if (!response.ok) {
        // A 410 may already have retired this exact stream while opening it.
        // Preserve that carrier/owner reason instead of replacing it with a generic HTTP error.
        combined.throwIfAborted();
        throw streamHttpError(response.status, `Assistant stream failed: HTTP ${response.status}`);
      }
      await streamIO(() => response.body?.cancel() ?? Promise.resolve(), combined);
      combined.throwIfAborted();
      subscription = subscribe(owner, id, combined);
      combined.addEventListener('abort', onAbort, { once: true });
      if (uplink) {
        void (async () => {
          for await (const value of uplink) {
            combined.throwIfAborted();
            const accepted = await post('/bridge/stream/uplink', JSON.stringify({ id, value }), combined, false, owner);
            if (!accepted.ok) throw new Error(`Assistant uplink failed: HTTP ${accepted.status}`);
            await accepted.body?.cancel();
          }
        })().catch(error => { uplinkFailure = error; streamLifetime.abort(error); });
      }
      while (true) {
        const frame = await subscription.next();
        combined.throwIfAborted();
        if (frame.type === 'data') {
          // The carrier batches values; the official Client still sees the original ordered protocol.
          if ('values' in frame) for (const value of frame.values) { combined.throwIfAborted(); yield value; }
          else yield frame.value;
        }
        else if (frame.type === 'end') return;
        else if (frame.type === 'error') {
          const error = new Error(frame.error.message) as Error & { dshRemoteStreamFailure: object };
          error.dshRemoteStreamFailure = { kind: 'remote', code: frame.error.code, details: frame.error.details };
          throw error;
        } else throw streamCarrierError('Assistant stream ended without terminal frame');
      }
    } catch (error) { throw uplinkFailure ?? error; }
    finally {
      const interrupted = combined.aborted;
      streamLifetime.abort();
      combined.removeEventListener('abort', onAbort);
      // A caller abort is observable as soon as the local slot closes, even if cleanup still uses the network.
      if (interrupted) void cancel().catch(() => {});
      else await cancel().catch(() => {});
    }
  }
  async function watch(endpoint: string, afterVersion: number, signal = activeSignal): Promise<unknown> {
    for await (const snapshot of openStream(endpoint, { afterVersion }, signal)) return snapshot;
    throw new Error('Assistant watch ended without a snapshot');
  }
  const transport: ClientTransportHooks = {
    async fetch(input, init) {
      const target = new URL(input, base);
      if (target.origin !== base.origin || target.search || target.hash || !/^\/api\/[A-Za-z0-9_$.-]+\/[A-Za-z0-9_$.-]+$/.test(target.pathname)
        || init.method !== 'POST' || typeof init.body !== 'string') throw new Error('Invalid assistant RPC target');
      let selection: SubmissionSelection | undefined;
      let body = init.body;
      if (target.pathname === '/api/session/prompt') {
        const frame = JSON.parse(init.body) as { payload?: { args?: { request?: { requestId?: string } } } };
        const id = frame.payload?.args?.request?.requestId;
        if (typeof id === 'string') selection = submissionSelections.get(id);
        const interruption = typeof id === 'string' ? submissionInterruptions.get(id) : undefined;
        if (selection?.linkedSources.length || interruption) body = JSON.stringify({...frame,
          ...selection?.linkedSources.length ? {linkedSources: selection.linkedSources} : {},
          ...interruption ? {interruption: interruption.target, ...interruption.model ? {promptModel: interruption.model} : {}} : {}});
      }
      return post(`/bridge${target.pathname}`, body, AbortSignal.any([activeSignal, ...init.signal ? [init.signal] : []]), false, undefined,
        selection?.purpose === 'source-bound' ? selection.key : undefined,
        selection?.purpose === 'source-bound' && selection.selectionOnly,
        selection?.purpose === 'conversation-view' ? selection.stamp : undefined);
    },
    openStream,
  };
  let close: Promise<void> | undefined;
  const dispose = (): Promise<void> => close ??= (async () => {
    disposed = true; clearInterval(heartbeat); submissionSelections.clear(); submissionInterruptions.clear(); lifetime.abort();
    await Promise.allSettled([...closeHooks].map(cleanup => cleanup())); closeHooks.clear();
    draftLifetime.abort();
    options.signal?.removeEventListener('abort', onAbort);
    globalThis.removeEventListener?.('pagehide', onHide);
    const id = viewId; viewId = undefined;
    if (id) await closeView(id);
  })();
  const onAbort = () => { void dispose(); };
  const onHide = () => { void dispose(); };
  options.signal?.addEventListener('abort', onAbort, { once: true });
  globalThis.addEventListener?.('pagehide', onHide, { once: true });
  try {
    // Register lifetime cleanup before opening: a response can arrive after cancellation.
    if (options.signal?.aborted) { void dispose(); options.signal.throwIfAborted(); }
    await ensureView();
    activeSignal.throwIfAborted();
    let heartbeatPending = false;
    heartbeat = setInterval(() => {
      if (heartbeatPending || disposed) return;
      heartbeatPending = true;
      void post('/bridge/view/heartbeat', '{}', activeSignal).catch(() => {}).finally(() => { heartbeatPending = false; });
    }, options.heartbeatMs ?? 30_000);
    (heartbeat as unknown as { unref?(): void }).unref?.();
  } catch (error) {
    await dispose();
    throw error;
  }
  async function browserCommand(path: string, payload: object, signal?: AbortSignal): Promise<unknown> {
    const combined = signal ? AbortSignal.any([activeSignal, signal]) : activeSignal;
    const response = await post(path, JSON.stringify(payload), combined);
    if (!response.ok) {
      if (path.startsWith('/bridge/browser/regions/')) await captureFailure(response);
      if (path === '/bridge/browser/selection' && response.status === 409) {
        const failure: unknown = await response.json();
        if (failure && typeof failure === 'object' && 'error' in failure && typeof failure.error === 'string' && failure.error.length <= 256) {
          const code = 'code' in failure && (failure.code === 'no-selection' || failure.code === 'selection-too-large') ? failure.code : undefined;
          const message = code === 'selection-too-large' ? uiText('quote.selectionTooLong')
            : code === 'no-selection' ? uiText('quote.useContextMenu')
            : uiText('quote.selectAgain');
          throw new BrowserSelectionError(message, code);
        }
      }
      throw new Error(path === '/bridge/browser/selection' ? uiText('quote.selectAgain') : uiText('sharing.disconnected'));
    }
    return response.json();
  }
  async function captureFailure(response: Response): Promise<never> {
    const messages: Record<string, string> = {
      'timeout': uiText('capture.incomplete'),
      'canceled': uiText('capture.cancelledKeepImages'),
      'stale-document': uiText('capture.tabChanged'),
      'scope-mismatch': uiText('capture.sourceChanged'),
      'viewport-changed': uiText('capture.sizeChanged'),
      'capture-too-large': uiText('capture.reduceSelection'),
      'selector-ended': uiText('capture.endedKeepImages'),
      'selector-active': uiText('capture.alreadyOpen'),
      'protocol-error': uiText('capture.syncFailed'),
      'unavailable': uiText('capture.retryKeepImages'),
    };
    let code = 'unavailable';
    try { const value: unknown = await response.json(); if (value && typeof value === 'object' && 'code' in value && typeof value.code === 'string' && Object.hasOwn(messages, value.code)) code = value.code; } catch { /* Fixed screenshot-specific fallback. */ }
    throw new BrowserCaptureError(messages[code]!, code);
  }
  async function editorDraftCommand(operation: 'read' | 'write' | 'accept', request: object): Promise<TextDraftSnapshot> {
    try {
      const draftSignal = AbortSignal.any([draftLifetime.signal, ...options.signal ? [options.signal] : [], AbortSignal.timeout(5_000)]);
      const response = await post(`/bridge/editor/draft/${operation}`, JSON.stringify(request), draftSignal, false, viewId);
      const value: unknown = await response.json();
      if (!response.ok) {
        const code = value && typeof value === 'object' && 'code' in value ? value.code : undefined;
        throw new DraftPersistenceError(code === 'DRAFT_CONFLICT' || code === 'DRAFT_LIMIT' ? code : 'DRAFT_STORAGE');
      }
      if (!textDraftSnapshot(value)) throw new DraftPersistenceError();
      return value;
    } catch (error) { throw error instanceof DraftPersistenceError ? error : new DraftPersistenceError(); }
  }
  const fileUploadFetch: FileUploadFetch = async (input, init) => {
    const target = new URL(input, base);
    const keys = [...target.searchParams.keys()];
    if (target.origin !== base.origin || target.pathname !== '/api/session/uploadFileBinary' || target.hash
      || keys.some(key => !['sessionId', 'name', 'mediaType'].includes(key)) || new Set(keys).size !== keys.length
      || !/^[A-Za-z0-9_-]{1,160}$/.test(target.searchParams.get('sessionId') ?? '')
      || !(target.searchParams.has('mediaType') ? assistantImageMediaType(target.searchParams.get('mediaType')) : fileFormat(target.searchParams.get('name') ?? '')) || init.method !== 'POST'
      || !(init.body instanceof Blob) || init.body.size < 1 || init.body.size > (target.searchParams.has('mediaType') ? IMAGE_INPUT_LIMITS.maxImageBytes : FILE_LIMITS.bytes)) {
      throw new Error(uiText('file.invalidUpload'));
    }
    const owner = await ensureView();
    const headers = new Headers(init.headers); headers.set('authorization', `Bearer ${options.token}`); headers.set('x-aegis-view', owner);
    headers.set('content-type', 'application/octet-stream');
    return doFetch(new URL(`/bridge${target.pathname}${target.search}`, base), { method: 'POST', body: init.body, headers,
      signal: AbortSignal.any([activeSignal, ...init.signal ? [init.signal] : []]) });
  };
  return { transport, dispose, fileUploadFetch, onBeforeClose(cleanup) { closeHooks.add(cleanup); return () => { closeHooks.delete(cleanup); }; },
    readEditorDraft: sessionId => editorDraftCommand('read', { sessionId }),
    writeEditorDraft: request => editorDraftCommand('write', request),
    acceptEditorDraft: request => editorDraftCommand('accept', request),
    async archivedSessions() {
      const response = await post('/bridge/session/archived', '{}', activeSignal);
      if (!response.ok) throw new Error(uiText('archive.statusUnavailable'));
      return (await response.json() as { sessionIds: string[] }).sessionIds;
    },
    async archiveSession(sessionId) {
      const response = await post('/bridge/session/archive', JSON.stringify({ sessionId }), activeSignal);
      if (!response.ok) throw new Error(response.status === 409 ? uiText('archive.running') : uiText('archive.failed'));
      return (await response.json() as { sessionIds: string[] }).sessionIds;
    },
    async sessionMarkdown(sessionId, versions, signal) {
      const response = await post('/bridge/session/export-markdown', JSON.stringify({ sessionId, versions: [...versions] }), AbortSignal.any([activeSignal, signal]));
      if (!response.ok) throw new Error(uiText('archive.incompleteHistory'));
      const text = await response.text(); signal.throwIfAborted(); return text;
    },
    async skills() { return parseSkillChoices(await browserCommand('/bridge/skills', {})); },
    async watchActionApprovals(afterVersion, signal) {
      return parseActionApproval(await watch(ACTION_APPROVAL_STREAM, afterVersion, signal));
    },
    async answerActionApproval(question, outcome, grantScope, signal) {
      // Never open a replacement view to deliver an old answer after Reload.
      const owner = viewId; if (!owner || disposed) throw new Error(uiText('approval.stale'));
      await nativeReceipt(uiText('approval.receiptTimeout'), async receiptSignal => {
        const response = await post('/bridge/browser/action-approval/answer', JSON.stringify({ id: question.id, sessionId: question.sessionId, requestId: question.requestId, outcome,
          ...grantScope === undefined ? {} : { grantScope } }), receiptSignal, false, owner);
        if (!response.ok) throw new Error(uiText('approval.notDelivered'));
        const value: unknown = await response.json();
        if (!value || typeof value !== 'object' || !('ok' in value) || value.ok !== true) throw new Error(uiText('approval.invalidReceipt'));
      }, signal);
    },
    async closeActionApprovals() {
      const owner = viewId; if (!owner || disposed) return;
      await nativeReceipt(uiText('approval.closeTimeout'), async receiptSignal => {
        const response = await post('/bridge/browser/action-approval/close', '{}', receiptSignal, false, owner);
        if (!response.ok) throw new Error(uiText('approval.closeFailed'));
      });
    },
    async endActionRequest(sessionId, requestId) {
      const owner = viewId; if (!owner || disposed) throw new Error(uiText('approval.viewExpired'));
      await nativeReceipt(uiText('approval.stopTimeout'), async receiptSignal => {
        const response = await post('/bridge/browser/action-request/end', JSON.stringify({ sessionId, requestId }), receiptSignal, false, owner);
        if (!response.ok) throw new Error(uiText('approval.stopUnconfirmed'));
        const value: unknown = await response.json();
        if (!value || typeof value !== 'object' || Object.keys(value).length !== 1 || !('retired' in value) || value.retired !== true)
          throw new Error(uiText('approval.invalidStop'));
      });
    },
    async actionPermission(sessionId, operation) { return parseActionPermission(await browserCommand('/bridge/browser/action-permission', { sessionId, operation })); },
    async sessionFilePreview(sessionId, file, signal) {
      const response = await post('/bridge/session/file-preview', JSON.stringify({ sessionId, attachmentId: file.attachmentId, name: file.name }), AbortSignal.any([activeSignal, signal]));
      if (!response.ok) { await response.body?.cancel(); throw new Error(uiText('file.previewUnavailable')); }
      const value: unknown = await response.json(); signal.throwIfAborted();
      if (!value || typeof value !== 'object' || Object.keys(value).length !== 2 || !('text' in value) || typeof value.text !== 'string'
        || value.text.length > FILE_LIMITS.extractedCharacters || !('status' in value) || typeof value.status !== 'string' || !['extracted', 'partial', 'no-text'].includes(value.status))
        throw new Error(uiText('file.invalidPreview'));
      return value as FileTextPreview;
    },
    async sessionFile(sessionId, file, signal) {
      const response = await post('/bridge/session/file', JSON.stringify({ sessionId, attachmentId: file.attachmentId, name: file.name }), AbortSignal.any([activeSignal, signal]));
      if (!response.ok) { await response.body?.cancel(); throw new Error(uiText('file.readFailed')); }
      const blob = await response.blob(); signal.throwIfAborted();
      if (blob.size !== file.bytes) throw new Error(uiText('file.incompleteRead')); return blob;
    },
    async sessionLog(sessionId, signal) {
      const response = await post('/bridge/session/export-log', JSON.stringify({ sessionId }), AbortSignal.any([activeSignal, signal]));
      if (!response.ok || response.headers.get('content-type')?.split(';')[0] !== 'application/x-ndjson') {
        await response.body?.cancel();
        throw new Error(uiText('export.incompleteLog'));
      }
      const result = await response.blob();
      signal.throwIfAborted();
      return result;
    },
    async searchHistory(query, signal) {
      const response = await post('/bridge/history/search', JSON.stringify({ query }), AbortSignal.any([activeSignal, signal]));
      const value: unknown = await response.json();
      if (!response.ok || !value || typeof value !== 'object' || !('items' in value) || !Array.isArray(value.items) || value.items.length > 20
        || !('hasMore' in value) || typeof value.hasMore !== 'boolean' || value.items.some(item => !item || typeof item !== 'object'
          || typeof item.sessionId !== 'string' || !/^[A-Za-z0-9_-]{1,160}$/.test(item.sessionId) || typeof item.snippet !== 'string' || Array.from(item.snippet).length > 240)) {
        throw new Error(uiText('history.searchUnavailable'));
      }
      return value as import('@deepseek-ai/dsh-api-session-controller/types').SessionSearchValue;
    },
    async removedImageDraftRegions(sessionId, regionIds) {
      const response = await post('/bridge/browser/image-draft-removals', JSON.stringify({ sessionId, regionIds }), activeSignal);
      if (!response.ok) throw new BrowserCaptureError(uiText('capture.deleteUnconfirmed'));
      const value: unknown = await response.json();
      if (!value || typeof value !== 'object' || !('removedRegionIds' in value) || !Array.isArray(value.removedRegionIds)
        || value.removedRegionIds.some(id => typeof id !== 'string' || !regionIds.includes(id))) throw new BrowserCaptureError(uiText('capture.invalidRemoval'));
      return value.removedRegionIds as string[];
    },
    async editQuestion(sessionId, intent, selectionKey, preparationSignal, conversationStamp) {
      const owner = await ensureView(preparationSignal);
      preparationSignal?.throwIfAborted();
      // Cancellation fences preparation, not a write that may already be accepted.
      const reply = await post('/bridge/question/edit', JSON.stringify({ sessionId, intent, ...selectionKey ? { selectionKey } : {},
        ...conversationStamp ? {conversationStamp} : {} }), activeSignal, false, owner);
      const result: unknown = await reply.json();
      if (!reply.ok || !result || typeof result !== 'object' || !('sessionId' in result) || typeof result.sessionId !== 'string' || !/^[A-Za-z0-9_-]{1,160}$/.test(result.sessionId)
        || !('opened' in result) || typeof result.opened !== 'boolean') {
        throw new Error(uiText('question.branchUnconfirmed'));
      }
      return { sessionId: result.sessionId, opened: result.opened };
    },
    async retryAnswer(sessionId, intent, preparationSignal) {
      const owner = await ensureView(preparationSignal);
      preparationSignal?.throwIfAborted();
      const reply = await post('/bridge/answer/retry', JSON.stringify({ sessionId, intent }), activeSignal, false, owner);
      const result: unknown = await reply.json();
      if (!result || typeof result !== 'object' || !('kind' in result)) throw new Error(uiText('retry.unconfirmed'));
      if (!reply.ok || result.kind !== 'success') {
        // 仅展示已登记的产品提示，服务商诊断和原始响应留在本次请求内。
        const message = refusalId(retryRefusals, 'text' in result ? result.text : undefined);
        const error = new Error(uiText(message ?? 'answer.retryUnavailable'));
        Object.assign(error, { retryRejected: true }); throw error;
      }
    },
    async continuePending(sessionId, intent) {
      const reply = await post('/bridge/answer/continue-pending', JSON.stringify({sessionId, intent}), activeSignal);
      const result: unknown = await reply.json();
      if (!result || typeof result !== 'object' || !('kind' in result)) throw new Error(uiText('continuation.unconfirmed'));
      if (result.kind === 'error') {
        const text = 'text' in result ? result.text : undefined;
        throw new AssistantUiError(text === PENDING_CONTINUATION_CANCELLED ? 'PENDING_CONTINUATION_CANCELLED'
          : text === PENDING_CONTINUATION_STOPPED ? 'PENDING_CONTINUATION_STOPPED' : 'PENDING_CONTINUATION_REJECTED');
      }
      if (!reply.ok || result.kind !== 'success') throw new Error(uiText('continuation.unconfirmed'));
    },
    browserState: async () => decodeBrowserState(await browserCommand('/bridge/browser/state', {})),
    browserLinkedReadChoices: (sessionId, selectionKey, signal,viewStamp) => browserCommand('/bridge/browser/linked-sources', { sessionId, ...viewStamp?{viewStamp}:{selectionKey} }, signal),
    watchBrowserState: async (afterVersion, signal) => decodeBrowserState(await watch(BROWSER_STATE_STREAM, afterVersion, signal)),
    async *watchBrowserStates(afterVersion, signal = activeSignal) {
      for await (const state of openStream(BROWSER_STATE_STREAM, { afterVersion }, signal)) yield decodeBrowserState(state);
    },
    setBrowserSharing: async (sessionId, tabId, enabled, selectionKey, sourceSelectionId, gesture) => decodeBrowserState(await browserCommand('/bridge/browser/share', {
      sessionId, tabId, enabled, selectionKey, ...sourceSelectionId ? { sourceSelectionId } : {}, ...gesture ? {gesture} : {},
    })),
    newBrowserConversation: async (sessionId, selectionKey) => decodeBrowserState(await browserCommand('/bridge/browser/new', { sessionId, selectionKey })),
    captureBrowserSelection: (sessionId, selectionKey, signal, intentId) => browserCommand('/bridge/browser/selection', { sessionId, selectionKey, ...intentId ? { intentId } : {} }, signal),
    async beginBrowserRegions(sessionId, selectionKey, maxRegions, signal, gesture) {
      const ownerView = await ensureView();
      const validId = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{1,160}$/.test(v);
      const basePath = '/bridge/browser/regions/';
      const response = await browserCommand(basePath + 'start', { sessionId, selectionKey, maxRegions, ...gesture ? {gesture} : {} }, signal);
      if (!response || typeof response !== 'object' || !('captureId' in response) || !validId(response.captureId)) throw new BrowserCaptureError(uiText('capture.openFailed'));
      const captureId = response.captureId;
      const combined = AbortSignal.any([activeSignal, signal]); let ending: Promise<readonly string[]> | undefined;
      let sealing: Promise<void> | undefined;
      const dispose = () => ending ??= (async () => {
        signal.removeEventListener('abort', aborted);
        // 发送和原生选区关闭可能同时到达。先发出的停止选择请求必须先结束。
        // 请求失败仍要释放选区，错误由原来的发送方处理。
        if (sealing) await sealing.catch(() => {});
        const reply = await post(basePath + 'end', JSON.stringify({ sessionId, captureId }), undefined, true, ownerView);
        if (!reply.ok) await captureFailure(reply);
        const result = await reply.json();
        if (!Array.isArray(result?.removedRegionIds) || result.removedRegionIds.length > IMAGE_INPUT_LIMITS.maxCaptureOperations || !result.removedRegionIds.every(validId)) throw new BrowserCaptureError(uiText('capture.invalidEnd'));
        return result.removedRegionIds as string[];
      })();
      const aborted = () => { void dispose().catch(() => {}); }; signal.addEventListener('abort', aborted, { once: true });
      if (signal.aborted) { await dispose(); signal.throwIfAborted(); }
      return { dispose, async seal() {
          combined.throwIfAborted();
          if (ending) {
            // 选择器已在关闭。复用同一份移除记录，不能再次操作已释放的选区。
            await ending;
          } else {
            sealing ??= browserCommand(basePath + 'seal', { sessionId, captureId }, combined).then(() => {});
            await sealing;
          }
          combined.throwIfAborted();
        },
        async status() {
          const raw = await browserCommand(basePath + 'status', { sessionId, captureId }, combined);
          if (!raw || typeof raw !== 'object' || !('state' in raw) || !['pending','canceled'].includes(String(raw.state))
            || !('captureId' in raw) || raw.captureId !== captureId || !('finished' in raw) || typeof raw.finished !== 'boolean'
            || !('removedRegionIds' in raw) || !Array.isArray(raw.removedRegionIds) || raw.removedRegionIds.length > IMAGE_INPUT_LIMITS.maxCaptureOperations || !raw.removedRegionIds.every(validId)
            || !('regions' in raw) || !Array.isArray(raw.regions) || raw.regions.length > IMAGE_INPUT_LIMITS.maxImagesPerMessage) throw new BrowserCaptureError(uiText('capture.invalidState'));
          const regions = raw.regions.map((v: unknown) => {
            if (!v || typeof v !== 'object' || !('id' in v) || !validId(v.id) || !('state' in v) || !['pending','ready','canceled'].includes(String(v.state))) throw new BrowserCaptureError(uiText('capture.invalidSelection'));
            return { id: v.id, state: v.state as 'pending' | 'ready' | 'canceled', ...'reason' in v && typeof v.reason === 'string' ? { reason: v.reason } : {} };
          });
          if (new Set(regions.map(r => r.id)).size !== regions.length) throw new BrowserCaptureError(uiText('capture.duplicateRegion'));
          return { state: raw.state as 'pending' | 'canceled', regions, finished: raw.finished, removedRegionIds: raw.removedRegionIds as string[], ...'reason' in raw && typeof raw.reason === 'string' ? { reason: raw.reason } : {} };
        },
        async read(regionId) {
          if (!validId(regionId)) throw new BrowserCaptureError(uiText('capture.invalidRegion'));
          const reply = await post(basePath + 'read', JSON.stringify({ sessionId, captureId, regionId }), combined);
          if (!reply.ok) await captureFailure(reply);
          if (reply.headers.get('content-type')?.split(';')[0] !== 'image/png') throw new BrowserCaptureError(uiText('capture.invalidFormat'));
          const data = await reply.arrayBuffer(), title = decodeURIComponent(reply.headers.get('x-aegis-capture-title') ?? uiText('capture.page')), capturedAt = reply.headers.get('x-aegis-captured-at') ?? '';
          if (!data.byteLength || data.byteLength > IMAGE_INPUT_LIMITS.maxImageBytes || title.length > 512 || capturedAt.length > 64 || !Number.isFinite(Date.parse(capturedAt))) throw new BrowserCaptureError(uiText('capture.invalidContent'));
          return { blob: new Blob([data], { type: 'image/png' }), title, capturedAt };
        },
        async remove(regionId) {
          if (!validId(regionId)) throw new BrowserCaptureError(uiText('capture.invalidRegion'));
          await browserCommand(basePath + 'remove', { sessionId, captureId, regionId }, combined);
        },
      };
    },
    async captureBrowserRegion(sessionId, selectionKey, signal, gesture) {
      const combined = signal ? AbortSignal.any([activeSignal, signal]) : activeSignal;
      const response = await post('/bridge/browser/capture', JSON.stringify({ sessionId, selectionKey, ...gesture ? {gesture} : {} }), combined);
      if (!response.ok) {
        let code: string | undefined;
        try { const failure = await response.json(); if (typeof failure?.code === 'string') code = failure.code; } catch { /* Safe fallback. */ }
        throw new BrowserCaptureError(uiText(captureMessages.get(code ?? '') ?? 'capture.empty'), code);
      }
      if (response.headers.get('content-type')?.split(';')[0] !== 'image/png') throw new BrowserCaptureError(uiText('capture.invalidFormat'));
      const data = await response.arrayBuffer();
      if (!data.byteLength || data.byteLength > IMAGE_INPUT_LIMITS.maxImageBytes) throw new BrowserCaptureError(uiText('capture.oversizedRegion'));
      const title = decodeURIComponent(response.headers.get('x-aegis-capture-title') ?? uiText('capture.page'));
      const capturedAt = response.headers.get('x-aegis-captured-at') ?? '';
      if (title.length > 512 || capturedAt.length > 64 || !Number.isFinite(Date.parse(capturedAt))) throw new BrowserCaptureError(uiText('capture.invalidSource'));
      return { blob: new Blob([data], { type: 'image/png' }), title, capturedAt };
    },
    async acknowledgeBrowserSelection(sessionId, selectionKey, intentId, signal) {
      await browserCommand('/bridge/browser/selection-ack', { sessionId, selectionKey, intentId }, signal);
    },
    async openBrowserHistory(sessionId, selectionKey, fromSharedOffer) {
      await browserCommand('/bridge/browser/history', { sessionId, selectionKey, ...fromSharedOffer ? { fromSharedOffer: true } : {} });
    },
    async openAssistantSettings() {
      try {
        const result = await nativeReceipt(uiText('settings.checkTabs'), signal => browserCommand('/bridge/browser/settings', {}, signal));
        if (!result || typeof result !== 'object' || !('ok' in result) || result.ok !== true) throw new Error('Invalid settings acknowledgement');
      }
      catch { throw new Error(uiText('settings.checkTabs')); }
    },
    async openBrowserLink(sessionId, url, selectionKey) {
      const target = normalizeBrowserLink(url);
      if (target === undefined) throw new Error(uiText('link.invalidScheme'));
      try {
        const result = await browserCommand('/bridge/browser/link', { sessionId, url: target, selectionKey });
        if (typeof result !== 'object' || result === null || Object.keys(result).length !== 1 || !('ok' in result) || result.ok !== true) throw new Error('Invalid link acknowledgement');
      } catch {
        // The tab might already exist even when its acknowledgement was lost.
        throw new Error(uiText('link.checkTabs'));
      }
    },
    async showWorkspaceLink(sessionId, stamp, url, newTab) {
      const target = normalizeBrowserLink(url);
      if (target === undefined) throw new Error(uiText('link.invalidScheme'));
      const result = await browserCommand('/bridge/browser/workspace-link', {sessionId, stamp, url: target, ...(newTab ? {newTab: true} : {})});
      if (typeof result !== 'object' || result === null || Object.keys(result).length !== 1 || !('ok' in result) || result.ok !== true)
        throw new Error(uiText('workspace.showUnconfirmed'));
    },
    async workspacePreview(sessionId, stamp, query, signal) {
      if (!validWorkspacePreviewQuery(query)) throw Error(uiText('workspace.invalidPreview'));
      const raw = await browserCommand('/bridge/browser/workspace-preview', {sessionId, stamp, query}, signal);
      const result = parseWorkspacePreview(raw, query);
      if (!result) throw Error(uiText('workspace.previewUnconfirmed'));
      return result;
    },
    rememberSubmissionInterruption(requestId, target, model) {
      if (!/^[A-Za-z0-9_-]{1,160}$/.test(requestId) || !interruptionTarget(target)) throw new Error('Invalid interruption scope');
      const old = submissionInterruptions.get(requestId);
      if (old && (old.target.turn !== target.turn || old.target.startSeq !== target.startSeq || JSON.stringify(old.model) !== JSON.stringify(model))) throw new Error('A submission cannot change interruption target or model');
      submissionInterruptions.set(requestId, {target: {...target}, ...model ? {model: {...model}} : {}});
      while (submissionInterruptions.size > 1024) submissionInterruptions.delete(submissionInterruptions.keys().next().value!);
    },
    rememberSubmissionSelection(requestId, selectionKey, selectionOnly = false, linkedSources = []) {
      if (!/^[A-Za-z0-9_-]{1,160}$/.test(requestId) || !/^[A-Za-z0-9_-]{1,160}$/.test(selectionKey)) throw new Error('Invalid browser message scope');
      const old = submissionSelections.get(requestId);
      if (old !== undefined && (old.purpose !== 'source-bound' || old.key !== selectionKey || old.selectionOnly !== selectionOnly
        || JSON.stringify(old.linkedSources) !== JSON.stringify(linkedSources))) throw new Error('A submission cannot change browser selection');
      submissionSelections.delete(requestId);
      submissionSelections.set(requestId, {purpose: 'source-bound', key: selectionKey, selectionOnly, linkedSources: linkedSources.map(source => ({ ...source })) });
      // DSH remains the message and idempotency owner.
      while (submissionSelections.size > 1024) submissionSelections.delete(submissionSelections.keys().next().value!);
    },
    rememberSubmissionConversation(requestId, stamp,linkedSources=[]) {
      if (!/^[A-Za-z0-9_-]{1,160}$/.test(requestId) || !conversationViewStamp(stamp)) throw new Error('Invalid conversation message scope');
      const old = submissionSelections.get(requestId);
      if (old && (old.purpose !== 'conversation-view' || old.stamp !== stamp || JSON.stringify(old.linkedSources)!==JSON.stringify(linkedSources))) throw new Error('A submission cannot change conversation scope');
      submissionSelections.delete(requestId);
      submissionSelections.set(requestId, {purpose: 'conversation-view', stamp,linkedSources:linkedSources.map(source=>({...source}))});
      while (submissionSelections.size > 1024) submissionSelections.delete(submissionSelections.keys().next().value!);
    },
    async conversationView(signal) {
      const active = AbortSignal.any([activeSignal, ...signal ? [signal] : []]);
      const response = await post('/bridge/browser/conversation-view', JSON.stringify({operation: 'state'}), active);
      if (!response.ok) throw new Error(uiText('chat.unavailable'));
      const result = parseConversationView(await response.json());
      active.throwIfAborted();
      if (!result) throw new Error(uiText('chat.invalidResponse'));
      return result;
    },
    async prepareWorkspaceRequest(sessionId, requestId, stamp, currentSourceKey, signal,linkedSources) {
      const active = AbortSignal.any([activeSignal, signal]);
      try {
        const response = await post('/bridge/browser/workspace-request/prepare',
          JSON.stringify({sessionId, requestId, stamp, currentSourceKey,...linkedSources?.length?{linkedSources}:{} }), active);
        active.throwIfAborted();
        if (!response.ok) throw new AssistantUiError(response.status === 409 ? 'WORKSPACE_PREPARATION_CHANGED' : 'WORKSPACE_PREPARATION_UNAVAILABLE', {httpStatus:response.status});
        let value: unknown;
        try {value = await response.json();} catch {active.throwIfAborted();throw new AssistantUiError('WORKSPACE_PREPARATION_UNCONFIRMED');}
        active.throwIfAborted();
        if (!value || typeof value !== 'object' || Object.keys(value).length !== 1 || !('prepared' in value) || value.prepared !== true)
          throw new AssistantUiError('WORKSPACE_PREPARATION_UNCONFIRMED');
      } catch (error) {
        active.throwIfAborted();
        throw error instanceof AssistantUiError ? error : new AssistantUiError('WORKSPACE_PREPARATION_UNAVAILABLE');
      }
    },
    async releaseWorkspacePreparation(sessionId, requestId) {
      const response = await post('/bridge/browser/workspace-request/release', JSON.stringify({sessionId, requestId}), activeSignal);
      if (!response.ok) throw new Error(uiText('chat.cleanupUnconfirmed'));
    },
    async selectConversation(sessionId, expectedStamp, signal) {
      if (!/^[A-Za-z0-9_-]{1,160}$/.test(sessionId) || !conversationViewStamp(expectedStamp)) throw new Error('Invalid conversation selection');
      const active = AbortSignal.any([activeSignal, ...signal ? [signal] : []]);
      const response = await post('/bridge/browser/conversation-view', JSON.stringify({operation: 'select', sessionId, expectedStamp}), active);
      if (!response.ok) throw new Error(response.status === 409 ? uiText('chat.busy') : uiText('chat.switchUnconfirmed'));
      const result = parseConversationView(await response.json());
      active.throwIfAborted();
      if (!result || result.sessionId !== sessionId) throw new Error(uiText('chat.switchReload'));
      return result;
    },
    async createWindowConversation(expectedStamp, currentSourceKey, signal) {
      if (!conversationViewStamp(expectedStamp) || currentSourceKey !== undefined && !/^[A-Za-z0-9_-]{1,256}$/.test(currentSourceKey))
        throw new Error('Invalid new conversation intent');
      const active = AbortSignal.any([activeSignal, ...signal ? [signal] : []]);
      const response = await post('/bridge/browser/conversation-view',
        JSON.stringify({operation:'create',expectedStamp,...currentSourceKey !== undefined ? {currentSourceKey} : {}}), active);
      if (!response.ok) throw new Error(uiText('chat.newCheck'));
      const result = parseBrowserSurfaceState(await response.json()); active.throwIfAborted();
      if (result.conversationLifecycleVersion !== 1 || !result.materialView?.sessionId) throw new Error(uiText('chat.newStatus'));
      return result;
    },
  };
}
