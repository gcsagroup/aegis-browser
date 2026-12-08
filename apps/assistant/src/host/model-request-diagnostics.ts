import { AsyncLocalStorage } from 'node:async_hooks';
import { subscribe, unsubscribe } from 'node:diagnostics_channel';
import { appendFile, mkdir, stat } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import type { Context } from '@deepseek-ai/cordis';
import { chunkHasVisibleText, isAgentLoopRequest } from '@deepseek-ai/dsh-llm';

export const MODEL_REQUEST_DIAGNOSTICS_ENV = 'AEGIS_ASSISTANT_MODEL_DIAGNOSTICS_ROOT';
export const MODEL_REQUEST_DIAGNOSTICS_MAX_BYTES = 512 * 1024;
export const LOCAL_VISION_PHASES = ['local-observe-start', 'local-paths-start', 'local-paths-end', 'local-child-spawn', 'local-child-error', 'local-listening', 'local-handshake-start',
  'local-authenticated', 'local-bootstrap-removed', 'local-registry-start', 'local-ready', 'local-start-error', 'local-prepare-start', 'local-prepare-end',
  'local-observe-end', 'local-observe-error-before-cleanup', 'local-child-exit', 'local-close-start', 'local-close-end', 'local-stop-start', 'local-stop-end', 'local-stop-error'] as const;
export type LocalVisionPhase = typeof LOCAL_VISION_PHASES[number];
export const MODEL_REQUEST_PHASES = ['stream-start', 'model-first-event', 'model-first-visible', 'model-finish', 'stream-end', 'stream-error', 'stream-return',
  'request-created', 'headers-sent', 'request-body-sent', 'response-headers', 'response-first-bytes', 'response-end', 'transport-error', 'diagnostic-limit', ...LOCAL_VISION_PHASES] as const;
export interface ModelRequestFact {
  readonly phase: typeof MODEL_REQUEST_PHASES[number];
  /** Runtime lifecycle phases do not invent an LLM stream identity. */
  readonly streamId?: number;
  readonly time: number;
  readonly elapsedMs: number;
  readonly sessionId?: string;
  readonly purpose?: 'agent' | 'auxiliary' | 'unspecified' | 'local-vision';
  readonly operationId?: number;
  readonly operationElapsedMs?: number;
  readonly childPid?: number;
  readonly processExitCode?: number;
  readonly processSignal?: 'SIGTERM' | 'SIGKILL' | 'SIGINT' | 'SIGHUP';
  readonly requestId?: number;
  readonly requestKind?: 'model' | 'token-count';
  readonly httpStatus?: number;
  readonly receivedBodyBytes?: number;
  readonly chunks?: number;
  readonly lastByteElapsedMs?: number;
  readonly maxBodyChunkGapMs?: number;
  readonly events?: number;
  readonly nextEventWaitMs?: number;
  readonly maxNextEventWaitMs?: number;
  readonly consumerNextGapMs?: number;
  readonly maxConsumerNextGapMs?: number;
  readonly consumerCloseGapMs?: number;
  readonly cleanupMs?: number;
  readonly maxModelEventGapMs?: number;
  readonly finishKind?: 'stop' | 'max-tokens' | 'length' | 'tool-calls' | 'error' | 'aborted' | 'content-filter' | 'other';
  readonly callerAborted?: boolean;
  readonly abortReason?: 'timeout' | 'cancelled' | 'other';
  readonly code?: string;
}
export type ModelRequestObserver = (fact: Readonly<ModelRequestFact>) => void | Promise<void>;
const codes = new Set(['TIMEOUT', 'ABORTED', 'ABORT_ERR', 'TRANSPORT', 'AUTH', 'INVALID_CREDENTIAL', 'MISSING_CREDENTIAL', 'RATE_LIMIT', 'SERVER', 'ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED',
  'ECONNRESET', 'ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT', 'UND_ERR_ABORTED', 'UND_ERR_SOCKET', 'CERT_HAS_EXPIRED', 'ERR_TLS_CERT_ALTNAME_INVALID',
  'RUNTIME_FAILED', 'CANCELLED', 'EMPTY_RESPONSE', 'BUSY', 'UNSUPPORTED', 'ENOENT', 'EACCES', 'EPERM']);
const codeOf = (error: unknown): string | undefined => { try { const code = (error as {code?: unknown})?.code; return typeof code === 'string' && codes.has(code) ? code : (error as {name?: unknown})?.name === 'AbortError' ? 'ABORT_ERR' : undefined; } catch { return; } };
const sidOf = (value: unknown): string | undefined => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value.replace(/^session-/, '')) ? value : undefined;
export interface ModelRequestDiagnosticSink extends ModelRequestObserver { flush(): Promise<void> }
const finishKinds = ['stop', 'max-tokens', 'length', 'tool-calls', 'error', 'aborted', 'content-filter', 'other'] as const;
const integer = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const positiveInteger = (value: unknown): value is number => integer(value) && value > 0;
interface Scope { owner: object; started: number; emit: (phase: ModelRequestFact['phase'], extra?: Partial<ModelRequestFact>) => void; kind: 'model' | 'token-count'; signal?: AbortSignal; counter: { requests: number } }
const scopes = new AsyncLocalStorage<Scope>();
export interface LocalVisionDiagnosticOperation { readonly operationId: number; readonly started: number; readonly childPid?: number }
const localVisionOperations = new AsyncLocalStorage<Readonly<LocalVisionDiagnosticOperation>>();
/** Diagnostic attribution only. The SDK request purpose/body and signal stay intact. */
export function withLocalVisionRequestDiagnostics<T>(operation: LocalVisionDiagnosticOperation | undefined, run: () => T): T {
  return operation ? localVisionOperations.run(Object.freeze({ ...operation }), run) : run();
}
/** Only labels an existing product-owned preflight; does not start or control work. */
export function withModelRequestPhase<T>(kind: Scope['kind'], run: () => T): T {
  const scope = scopes.getStore(); return scope ? scopes.run({ ...scope, kind }, run) : run();
}

/** Explicit Profile opt-in. Rejects caller extras; no prompts, endpoints, headers, payloads or raw errors. */
export function createModelRequestDiagnosticSink(dataRoot: string, boundRoot: string | undefined): ModelRequestDiagnosticSink | undefined {
  if (!boundRoot || !isAbsolute(dataRoot) || !isAbsolute(boundRoot) || resolve(dataRoot) !== resolve(boundRoot)) return;
  const directory = join(dataRoot, 'runtime'), path = join(directory, 'model-request-facts.jsonl');
  let admitted = 0, limited = false, diskLimited = false, tail = Promise.resolve();
  const limitLine = () => JSON.stringify({ schema: 'aegis.model-request-fact.v1', phase: 'diagnostic-limit', pid: process.pid, time: Date.now() }) + '\n';
  const sink: ModelRequestObserver = fact => {
    try {
      const lifecycle = LOCAL_VISION_PHASES.includes(fact.phase as LocalVisionPhase);
      if (limited || !MODEL_REQUEST_PHASES.includes(fact.phase)
        || (lifecycle ? fact.purpose !== 'local-vision' || fact.streamId !== undefined || (!positiveInteger(fact.operationId) && !positiveInteger(fact.childPid)) : !integer(fact.streamId))
        || fact.purpose === 'local-vision' && !lifecycle && !positiveInteger(fact.operationId)) return tail;
      const line = JSON.stringify({ schema: 'aegis.model-request-fact.v1', pid: process.pid, phase: fact.phase, ...integer(fact.streamId) ? { streamId: fact.streamId } : {},
        time: integer(fact.time) ? fact.time : null, elapsedMs: integer(fact.elapsedMs) ? fact.elapsedMs : null,
        ...sidOf(fact.sessionId) ? { sessionId: fact.sessionId } : {},
        ...['agent', 'auxiliary', 'unspecified', 'local-vision'].includes(fact.purpose ?? '') ? { purpose: fact.purpose } : {},
        ...positiveInteger(fact.operationId) ? {operationId:fact.operationId} : {},
        ...positiveInteger(fact.childPid) ? {childPid:fact.childPid} : {},
        ...integer(fact.operationElapsedMs) ? {operationElapsedMs:fact.operationElapsedMs} : {},
        ...typeof fact.processExitCode === 'number' && Number.isSafeInteger(fact.processExitCode) ? { processExitCode: fact.processExitCode } : {},
        ...['SIGTERM', 'SIGKILL', 'SIGINT', 'SIGHUP'].includes(fact.processSignal ?? '') ? { processSignal: fact.processSignal } : {},
        ...integer(fact.requestId) ? { requestId: fact.requestId } : {},
        ...['model', 'token-count'].includes(fact.requestKind ?? '') ? { requestKind: fact.requestKind } : {},
        ...integer(fact.httpStatus) && fact.httpStatus >= 100 && fact.httpStatus <= 599 ? { httpStatus: fact.httpStatus } : {},
        ...integer(fact.receivedBodyBytes) ? { receivedBodyBytes: fact.receivedBodyBytes } : {},
        ...integer(fact.chunks) ? { chunks: fact.chunks } : {}, ...integer(fact.lastByteElapsedMs) ? { lastByteElapsedMs: fact.lastByteElapsedMs } : {},
        ...Object.fromEntries(['maxBodyChunkGapMs', 'events', 'nextEventWaitMs', 'maxNextEventWaitMs', 'consumerNextGapMs', 'maxConsumerNextGapMs', 'consumerCloseGapMs', 'cleanupMs', 'maxModelEventGapMs'].flatMap(key => { const value = fact[key as keyof ModelRequestFact]; return integer(value) ? [[key, value]] : []; })),
        ...fact.finishKind && finishKinds.includes(fact.finishKind) ? { finishKind: fact.finishKind } : {},
        ...!lifecycle || typeof fact.callerAborted === 'boolean' ? { callerAborted: fact.callerAborted === true } : {},
        ...['timeout','cancelled','other'].includes(fact.abortReason??'') ? {abortReason:fact.abortReason} : {},
        ...fact.code && codes.has(fact.code) ? { code: fact.code } : {} }) + '\n';
      const bytes = Buffer.byteLength(line), reserve = 256;
      const isLimit = admitted + bytes + reserve > MODEL_REQUEST_DIAGNOSTICS_MAX_BYTES;
      const output = isLimit ? limitLine() : line;
      if (isLimit) limited = true;
      admitted += Buffer.byteLength(output);
      tail = tail.then(async () => {
        await mkdir(directory, { recursive: true });
        const size = await stat(path).then(info => info.size, error => { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 0; throw error; });
        if (diskLimited) return;
        if (size + Buffer.byteLength(output) + (isLimit ? 0 : reserve) <= MODEL_REQUEST_DIAGNOSTICS_MAX_BYTES) await appendFile(path, output);
        else { limited = true; diskLimited = true; if (size + reserve <= MODEL_REQUEST_DIAGNOSTICS_MAX_BYTES) await appendFile(path, limitLine()); }
      }).catch(() => {});
      return tail;
    } catch { /* Observation must never fail execution or echo private diagnostics. */ }
  };
  return Object.assign(sink, { flush: () => tail });
}

/** Official LLM stream and Undici observations only: no fetch replacement, tee, timers, retry or controller state. */
export function installModelRequestDiagnostics(ctx: Context, observe: ModelRequestObserver | undefined): void {
  if (!observe) return;
  const owner = {}, requests = new WeakMap<object, { scope: Scope; id: number; bytes: number; chunks: number; lastByteElapsedMs?: number; maxBodyChunkGapMs: number; first: boolean }>();
  let streams = 0;
  const notify = (fact: ModelRequestFact) => { try { const pending = observe(Object.freeze(fact)); if (pending) void Promise.resolve(pending).catch(() => {}); } catch { /* Optional sink only. */ } };
  ctx.effect(() => {
    const callbacks: [string, (message: unknown) => void][] = [];
    for (const [name, phase] of [
      ['undici:request:create', 'request-created'], ['undici:client:sendHeaders', 'headers-sent'], ['undici:request:bodySent', 'request-body-sent'],
      ['undici:request:headers', 'response-headers'], ['undici:request:bodyChunkReceived', 'response-first-bytes'],
      ['undici:request:trailers', 'response-end'], ['undici:request:error', 'transport-error'],
    ] as const) {
      const callback = (message: unknown) => {
        try {
          const data = message as { request?: object; response?: {statusCode?: number}; chunk?: Uint8Array; error?: unknown };
          if (!data?.request || typeof data.request !== 'object') return;
          if (phase === 'request-created') {
            const scope = scopes.getStore(); if (scope?.owner !== owner) return;
            requests.set(data.request, { scope, id: ++scope.counter.requests, bytes: 0, chunks: 0, maxBodyChunkGapMs: 0, first: false });
          }
          const record = requests.get(data.request); if (!record) return;
          if (phase === 'response-first-bytes') {
            if (!ArrayBuffer.isView(data.chunk) || data.chunk.byteLength === 0) return;
            record.bytes += data.chunk.byteLength; record.chunks++;
            const at = Math.round(performance.now() - record.scope.started);
            if (record.lastByteElapsedMs !== undefined) record.maxBodyChunkGapMs = Math.max(record.maxBodyChunkGapMs, at - record.lastByteElapsedMs);
            record.lastByteElapsedMs = at;
            if (record.first) return; record.first = true;
          }
          record.scope.emit(phase, { requestId: record.id, requestKind: record.scope.kind, receivedBodyBytes: record.bytes, chunks: record.chunks, lastByteElapsedMs: record.lastByteElapsedMs, maxBodyChunkGapMs: record.maxBodyChunkGapMs,
            ...phase === 'response-headers' ? { httpStatus: data.response?.statusCode } : {},
            ...phase === 'transport-error' ? { code: codeOf(data.error) } : {} });
          if (phase === 'response-end' || phase === 'transport-error') requests.delete(data.request);
        } catch { /* Channel subscriber exceptions must not escape into Undici. */ }
      };
      callbacks.push([name, callback]); subscribe(name, callback);
    }
    return () => { for (const [name, callback] of callbacks) unsubscribe(name, callback); };
  });
  ctx.inject(['llm'], child => child.on('llm/stream', (request, next) => {
    const started = performance.now(), streamId = ++streams, sessionId = sidOf(request.sessionId);
    const operation = request.purpose === 'aegis-local-visual-observation' ? localVisionOperations.getStore() : undefined;
    const purpose = operation ? 'local-vision' : isAgentLoopRequest(request) ? 'agent' : request.purpose ? 'auxiliary' : 'unspecified';
    const emit: Scope['emit'] = (phase, extra = {}) => notify({ phase, streamId, time: Date.now(), elapsedMs: Math.round(performance.now() - started),
      ...sessionId ? { sessionId } : {}, purpose, callerAborted: request.signal?.aborted === true, ...extra,
      ...operation ? { operationId: operation.operationId, childPid: operation.childPid, operationElapsedMs: Math.round(performance.now() - operation.started) } : {} });
    const scope: Scope = { owner, started, emit, kind: 'model', signal: request.signal, counter: { requests: 0 } };
    const source = scopes.run(scope, next);
    return { async *[Symbol.asyncIterator]() {
      const iterator = scopes.run(scope, () => source[Symbol.asyncIterator]()); let done = false, failed = false, first = true, visible = false;
      let nextEventWaitMs = 0, maxNextEventWaitMs = 0, consumerNextGapMs = 0, maxConsumerNextGapMs = 0, consumerCloseGapMs = 0;
      let events = 0, maxModelEventGapMs = 0, lastEventAt: number | undefined, yieldedAt: number | undefined;
      const summary = () => ({ events, nextEventWaitMs: Math.round(nextEventWaitMs), maxNextEventWaitMs: Math.round(maxNextEventWaitMs),
        consumerNextGapMs: Math.round(consumerNextGapMs), maxConsumerNextGapMs: Math.round(maxConsumerNextGapMs), consumerCloseGapMs: Math.round(consumerCloseGapMs), maxModelEventGapMs: Math.round(maxModelEventGapMs) });
      emit('stream-start');
      try {
        while (true) {
          const waitingAt = performance.now();
          let result: Awaited<ReturnType<typeof iterator.next>>;
          try { result = await scopes.run(scope, () => iterator.next()); }
          finally { const wait = performance.now() - waitingAt; nextEventWaitMs += wait; maxNextEventWaitMs = Math.max(maxNextEventWaitMs, wait); }
          if (result.done) { done = true; emit('stream-end', summary()); return; }
          const at = performance.now(); events++; if (lastEventAt !== undefined) maxModelEventGapMs = Math.max(maxModelEventGapMs, at - lastEventAt); lastEventAt = at;
          if (first) { first = false; emit('model-first-event'); }
          if (!visible && chunkHasVisibleText(result.value)) { visible = true; emit('model-first-visible'); }
          if (result.value.type === 'finish') {
            const reason = result.value.reason;
            emit('model-finish', { finishKind: finishKinds.find(kind => kind === reason.kind) ?? 'other', code: reason.kind === 'error' ? codeOf(reason.failure) : undefined });
          }
          yieldedAt = performance.now(); yield result.value;
          const gap = performance.now() - yieldedAt; consumerNextGapMs += gap; maxConsumerNextGapMs = Math.max(maxConsumerNextGapMs, gap); yieldedAt = undefined;
        }
      } catch (error) { failed = true; emit('stream-error', { ...summary(), code: codeOf(error) }); throw error; }
      finally {
        if (yieldedAt !== undefined) { consumerCloseGapMs += performance.now() - yieldedAt; yieldedAt = undefined; }
        if (!done) {
          const closingAt = performance.now();
          try { await scopes.run(scope, () => iterator.return?.()); } catch (error) { if (!failed) throw error; }
          finally { emit('stream-return', { ...summary(), cleanupMs: Math.round(performance.now() - closingAt) }); }
        }
      }
    } };
  }));
}
