import { randomUUID } from 'node:crypto';
import type { Readable, Writable } from 'node:stream';
import { NATIVE_SESSION_CHANNEL_VERSION } from './session-contract.ts';

export const MAX_NATIVE_FRAME = 1_048_576;
const REQUEST_TIMEOUT_MS = 10_000;
// Keep the Host deadline after the Native watchdog for navigation-capable input.
// Actor may spend 10s observing a navigation before it can acknowledge input.
const ACTOR_INPUT_REQUEST_TIMEOUT_MS = 16_000;
// Workspace execution has its own 15s stop watchdog. The browser waits 1s
// for its acknowledgement, then the host allows 1s for the transport.
const WORKSPACE_ACTION_REQUEST_TIMEOUT_MS = 17_000;
const METHODS = new Set(['surface/open', 'context/catalog', 'context/bind', 'context/rebind', 'context/pins', 'context/read', 'context/selection', 'context/ack-selection', 'context/open-session', 'context/open-link', 'context/capture-begin', 'context/capture-status', 'context/capture-read', 'context/capture-release', 'context/capture-seal', 'context/action-permission', 'context/action-begin', 'context/action', 'context/action-end']);
for (const method of ['context/screenshot-begin','context/screenshot-status','context/screenshot-read','context/screenshot-release']) METHODS.add(method);
for (const method of ['context/workspace-screenshot-begin','context/workspace-screenshot-status','context/workspace-screenshot-read','context/workspace-screenshot-release']) METHODS.add(method);
for (const method of ['context/navigation-bind', 'context/navigation', 'context/navigation-end']) METHODS.add(method);
METHODS.add('context/open-settings'); // Fixed product navigation, never a model-selected URL.
METHODS.add('context/open-branch');
METHODS.add('context/tab-command');
METHODS.add('context/download-status');
METHODS.add('context/conversation-view');
METHODS.add('context/workspace');
METHODS.add('context/workspace-preview');
const ERRORS = new Set(['unavailable', 'not-found', 'unsupported-page', 'no-current-page', 'page-loading', 'page-dialog-open', 'stale-document', 'observation-required', 'control-changed', 'invalid-target', 'range-exhausted', 'not-shared',
  'scope-mismatch', 'foreground-required', 'busy', 'canceled', 'timeout', 'protocol-error', 'service-lost', 'no-selection', 'selection-too-large', 'capture-too-large', 'viewport-changed',
  'submission-expired', 'submission-unavailable', 'tab-close-expired', 'tab-close-requires-user',
  'tab-close-requires-background', 'tab-close-last-page', 'tab-close-no-survivor', 'tab-close-protected', 'tab-activation-expired', 'quote-sharing-retired']);
const idValid = (id: unknown): id is string => typeof id === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(id);
const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const keys = (value: Record<string, unknown>, expected: readonly string[]) => Object.keys(value).length === expected.length
  && expected.every(key => Object.hasOwn(value, key));

export class NativeChannelError extends Error {
  /** Delivery facts only; a code by itself does not prove no effect occurred. */
  constructor(readonly code: string, readonly delivery?: 'refused' | 'not-dispatched') {
    super(code === 'submission-expired' ? '提交预览已失效，本次没有发起新的提交。请重新核对页面。'
      : code === 'submission-unavailable' ? '当前无法为这份表单准备完整的提交确认。请在网页中核对并手动提交。'
      : code === 'tab-close-expired' ? '关页确认已失效，标签仍由你控制。'
      : code === 'tab-activation-expired' ? '标签页或前台状态已变化，这次切换未执行。'
      : code === 'tab-close-requires-user' ? '页面需要处理离开确认。请检查页面后手动关闭。'
      : code === 'tab-close-last-page' ? '为保留助手窗口，未关闭最后一个标签页。'
      : code === 'tab-close-no-survivor' ? '需要保留一个本会话已共享的标签页，本次未关闭。'
      : code === 'tab-close-protected' ? '该标签页已固定或不属于本会话的助手任务，本次未关闭。'
      : code === 'tab-close-requires-background' ? '任务标签仍在前台，本次未关闭。先切回发起页，再申请关闭此标签。'
      : `Native browser channel: ${code}`);
    this.name = 'NativeChannelError';
  }
}

/** Only raised before the download command can reach the browser. */
export class DownloadNotApproved extends NativeChannelError {
  constructor(readonly approvalOutcome: 'unavailable' | 'cancelled' | 'rejected') {
    super('download-approval-' + approvalOutcome, 'not-dispatched');
  }
}

/** Native rejects these before creating a submission challenge or dispatching input. */
export function correctableSubmissionPreparation(error: unknown): error is NativeChannelError {
  return error instanceof NativeChannelError
    && ['submission-unavailable', 'observation-required', 'invalid-target', 'foreground-required'].includes(error.code);
}

export interface NativeChannelOptions {
  readonly input: Readable;
  readonly output: Writable;
  readonly onRequest: (method: string, payload: unknown, signal: AbortSignal) => unknown | Promise<unknown>;
  readonly onEvent: (method: string, payload: unknown) => void;
  readonly onClose?: () => void;
  /** Test-only override for all deadlines. */
  readonly timeoutMs?: number;
}

/** Transport only: framing, bounded requests and physical cancellation; no DSH run state. */
export class NativeChannel {
  private readonly pending = new Map<string, { resolve: (value: unknown) => void; reject: (reason: unknown) => void; cleanup: () => void }>();
  private readonly incoming = new Map<string, AbortController>();
  private readonly seenIncoming = new Set<string>();
  private readonly retired = new Set<string>();
  private readonly header = Buffer.alloc(4);
  private headerOffset = 0;
  private body: Buffer | undefined;
  private bodyOffset = 0;
  private writeTail: Promise<void> = Promise.resolve();
  private queuedBytes = 0;
  private queuedFrames = 0;
  private closed = false;
  private readonly timeout: number;
  constructor(private readonly options: NativeChannelOptions) {
    const { input, output, timeoutMs } = options;
    this.timeout = timeoutMs ?? REQUEST_TIMEOUT_MS;
    if (!Number.isSafeInteger(this.timeout) || this.timeout < 1 || this.timeout > REQUEST_TIMEOUT_MS) throw new NativeChannelError('protocol-error');
    input.on('data', this.receive);
    input.on('end', this.ended);
    input.on('close', this.ended);
    input.on('error', this.failed);
    output.on('error', this.failed);
    output.on('close', this.failed);
  }

  get available(): boolean { return !this.closed; }

  request(method: 'context/workspace-screenshot-begin' | 'context/workspace-screenshot-status' | 'context/workspace-screenshot-read' | 'context/workspace-screenshot-release' | 'context/workspace-preview' | 'context/workspace' | 'context/conversation-view' | 'context/screenshot-begin' | 'context/screenshot-status' | 'context/screenshot-read' | 'context/screenshot-release' | 'context/download-status' | 'context/tab-command' | 'context/navigation-bind' | 'context/navigation' | 'context/navigation-end' | 'context/catalog' | 'context/bind' | 'context/rebind' | 'context/pins' | 'context/read' | 'context/read-created' | 'context/read-retired-navigation' | 'context/read-linked' | 'context/read-linked-scope' | 'context/reference-scope' | 'context/reference-read' | 'context/selection' | 'context/ack-selection' | 'context/open-session' | 'context/open-branch' | 'context/open-link' | 'context/open-settings' | 'context/capture-begin' | 'context/capture-status' | 'context/capture-read' | 'context/capture-release' | 'context/capture-seal' | 'context/action-permission' | 'context/action-begin' | 'context/action-linked-prepare' | 'context/action-linked-begin' | 'context/action' | 'context/action-end', payload: unknown, signal?: AbortSignal): Promise<unknown> {
    if (this.closed) return Promise.reject(new NativeChannelError('service-lost'));
    if (signal?.aborted) return Promise.reject(signal.reason);
    if (this.pending.size >= 16) return Promise.reject(new NativeChannelError('unavailable', 'not-dispatched'));
    const operation = method === 'context/action' && object(payload) && object(payload.query)
      ? payload.query.operation : undefined;
    const workspaceInput = method === 'context/workspace' && object(payload) && payload.operation === 'action';
    const timeout = this.options.timeoutMs !== undefined ? this.timeout
      : workspaceInput ? WORKSPACE_ACTION_REQUEST_TIMEOUT_MS
      : operation === 'click' || operation === 'approved-submit' || method === 'context/navigation-end'
        ? ACTOR_INPUT_REQUEST_TIMEOUT_MS : this.timeout;
    const id = randomUUID();
    return new Promise((resolve, reject) => {
      const finish = (error: unknown) => {
        const row = this.pending.get(id);
        if (!row) return;
        this.pending.delete(id); this.retire(id); row.cleanup(); reject(error);
        void this.write({ version: NATIVE_SESSION_CHANNEL_VERSION, kind: 'event', method: 'request/cancel', payload: { id } }).catch(() => {});
      };
      const abort = () => finish(signal?.reason ?? new NativeChannelError('canceled'));
      const timer = setTimeout(() => finish(new NativeChannelError('timeout')), timeout);
      this.pending.set(id, { resolve, reject, cleanup: () => { clearTimeout(timer); signal?.removeEventListener('abort', abort); } });
      signal?.addEventListener('abort', abort, { once: true });
      if (signal?.aborted) { abort(); return; }
      void this.write({ version: NATIVE_SESSION_CHANNEL_VERSION, kind: 'request', id, method, payload }).catch(() => this.fail());
    });
  }

  private readonly failed = () => this.fail();
  private readonly ended = () => this.fail();
  private readonly receive = (data: Buffer | string) => {
    if (this.closed || !Buffer.isBuffer(data)) { this.fail(); return; }
    try {
      let offset = 0;
      while (offset < data.length && !this.closed) {
        if (!this.body) {
          const count = Math.min(4 - this.headerOffset, data.length - offset);
          data.copy(this.header, this.headerOffset, offset, offset + count);
          this.headerOffset += count; offset += count;
          if (this.headerOffset < 4) continue;
          const size = this.header.readUInt32LE();
          if (size === 0 || size > MAX_NATIVE_FRAME) throw new NativeChannelError('protocol-error');
          this.body = Buffer.allocUnsafe(size); this.bodyOffset = 0;
        }
        const count = Math.min(this.body.length - this.bodyOffset, data.length - offset);
        data.copy(this.body, this.bodyOffset, offset, offset + count);
        this.bodyOffset += count; offset += count;
        if (this.bodyOffset === this.body.length) {
          const json = new TextDecoder('utf-8', { fatal: true }).decode(this.body);
          this.body = undefined; this.headerOffset = 0; this.bodyOffset = 0;
          this.dispatch(JSON.parse(json));
        }
      }
    } catch { this.fail(); }
  };

  private dispatch(value: unknown): void {
    if (!object(value) || value.version !== NATIVE_SESSION_CHANNEL_VERSION) throw new NativeChannelError('protocol-error');
    if (value.kind === 'response') {
      if (!idValid(value.id) || typeof value.ok !== 'boolean'
        || !keys(value, value.ok ? ['version', 'kind', 'id', 'ok', 'result'] : ['version', 'kind', 'id', 'ok', 'error'])
        || (!value.ok && (typeof value.error !== 'string' || !ERRORS.has(value.error)))) {
        throw new NativeChannelError('protocol-error');
      }
      const row = this.pending.get(value.id);
      // Neither a recent retired id nor an older/unsolicited valid response can
      // acquire a caller. UUIDs are generated only here and never reused.
      if (!row) return;
      this.pending.delete(value.id); this.retire(value.id); row.cleanup();
      if (value.ok) row.resolve(value.result); else row.reject(new NativeChannelError(String(value.error), 'refused'));
      return;
    }
    if (value.kind === 'event') {
      if (!keys(value, ['version', 'kind', 'method', 'payload']) || !['request/cancel', 'surface/closed', 'context/closed', 'context/changed', 'context/action-interrupted', 'context/action-context-changed'].includes(String(value.method))) {
        throw new NativeChannelError('protocol-error');
      }
      if (value.method === 'request/cancel') {
        if (!object(value.payload) || !keys(value.payload, ['id']) || !idValid(value.payload.id)) throw new NativeChannelError('protocol-error');
        this.incoming.get(value.payload.id)?.abort(new NativeChannelError('canceled'));
        this.incoming.delete(value.payload.id);
      } else this.options.onEvent(String(value.method), value.payload);
      return;
    }
    if (value.kind !== 'request' || !keys(value, ['version', 'kind', 'id', 'method', 'payload'])
      || !idValid(value.id) || !METHODS.has(String(value.method)) || value.method !== 'surface/open'
      || this.seenIncoming.has(value.id) || this.incoming.size >= 16) {
      throw new NativeChannelError('protocol-error');
    }
    const id = value.id;
    const controller = new AbortController();
    this.incoming.set(id, controller); this.seenIncoming.add(id);
    if (this.seenIncoming.size > 4096) this.seenIncoming.delete(this.seenIncoming.values().next().value!);
    const timer = setTimeout(() => { controller.abort(new NativeChannelError('timeout')); this.incoming.delete(id); }, this.timeout);
    void Promise.resolve().then(() => this.options.onRequest(String(value.method), value.payload, controller.signal)).then(
      result => { if (!this.closed && !controller.signal.aborted) return this.write({ version: NATIVE_SESSION_CHANNEL_VERSION, kind: 'response', id, ok: true, result }); },
      () => { if (!this.closed && !controller.signal.aborted) return this.write({ version: NATIVE_SESSION_CHANNEL_VERSION, kind: 'response', id, ok: false, error: 'protocol-error' }); },
    ).catch(() => this.fail()).finally(() => { clearTimeout(timer); this.incoming.delete(id); });
  }

  private retire(id: string): void {
    this.retired.add(id);
    if (this.retired.size > 4096) this.retired.delete(this.retired.values().next().value!);
  }

  private write(value: unknown): Promise<void> {
    if (this.closed) return Promise.reject(new NativeChannelError('service-lost'));
    const data = Buffer.from(JSON.stringify(value));
    if (data.length > MAX_NATIVE_FRAME) return Promise.reject(new NativeChannelError('protocol-error'));
    if (this.queuedFrames >= 64 || this.queuedBytes + data.length + 4 > 2 * MAX_NATIVE_FRAME) {
      this.fail(); return Promise.reject(new NativeChannelError('service-lost'));
    }
    const frame = Buffer.allocUnsafe(data.length + 4); frame.writeUInt32LE(data.length); data.copy(frame, 4);
    this.queuedFrames++; this.queuedBytes += frame.length;
    const written = this.writeTail.then(() => new Promise<void>((resolve, reject) => {
      if (this.closed) { reject(new NativeChannelError('service-lost')); return; }
      let settled = false;
      const finish = (error?: unknown) => {
        if (settled) return;
        settled = true;
        this.options.output.off('error', failed); this.options.output.off('close', failed);
        if (error) reject(new NativeChannelError('service-lost')); else resolve();
      };
      const failed = () => finish(new NativeChannelError('service-lost'));
      this.options.output.once('error', failed); this.options.output.once('close', failed);
      try { this.options.output.write(frame, error => finish(error)); } catch { failed(); }
    })).finally(() => { this.queuedFrames--; this.queuedBytes -= frame.length; });
    this.writeTail = written.catch(() => {});
    return written;
  }

  private fail(): void {
    if (this.closed) return;
    this.closed = true;
    this.options.input.off('data', this.receive); this.options.input.off('end', this.ended); this.options.input.off('close', this.ended);
    // Keep error listeners until stream teardown; queued write callbacks can fail later.
    this.options.output.off('close', this.failed);
    for (const row of this.pending.values()) { row.cleanup(); row.reject(new NativeChannelError('service-lost')); }
    this.pending.clear();
    for (const controller of this.incoming.values()) controller.abort(new NativeChannelError('service-lost'));
    this.incoming.clear(); this.body = undefined;
    this.options.input.destroy(); this.options.output.destroy();
    this.options.onClose?.();
  }

  async close(): Promise<void> { this.fail(); await this.writeTail; }
}

/** A verified refusal before mouse movement or input, after the ticket was retired. */
export class WorkpageInputRefusal extends NativeChannelError {
  constructor(readonly inputReason: 'center-obscured'|'no-visible-point'|'detached'|'identity-mismatch'|'restricted-target'|'input-state-changed',
    readonly blocker?:{readonly hit:string; readonly layer:string; readonly position:string;
      readonly bounds:readonly number[]; readonly point:readonly number[]}) {
    super('invalid-target','refused');
  }
}
