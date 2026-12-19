import {sendRefusals} from '../bridge-notices.ts';
import {renderExportText, type UiLocale} from '../ui-locale.ts';
import { randomUUID } from 'node:crypto';
import { fileCodec } from '../files/codec.ts';
import { supportsTextPreview } from '../files/formats.ts';
import { attachmentBytes } from '../files/bytes.ts';
import type {} from '@deepseek-ai/dsh-skill';
import { flushLiveSessionLog, readSessionLogText } from '@deepseek-ai/dsh-session-log-export';
import type { Context } from '@deepseek-ai/cordis';
import { WorkspaceActiveSessionError } from '@deepseek-ai/dsh-workspace';
import type { SessionId } from '@deepseek-ai/dsh-session';
import type { PeerScope } from '@deepseek-ai/dsh-typert-protocol';
import type { LinkedReadSelection, NativeBrowserClient } from '../browser/native-client.ts';
import { MAX_SHARED_TABS } from '../browser/context.ts';
import {BROWSER_STATE_FORMAT_HEADER, COMPACT_BROWSER_STATE_FORMAT, browserSurfaceWire} from '../browser/surface-state-wire.ts';
import {conversationViewStamp} from '../browser/conversation-view.ts';
import {validWorkspacePreviewQuery} from '../browser/workspace-preview.ts';
import type { NativeRegionPicker } from '../browser/region-picker.ts';
import { executeRegeneration, regenerationIntent } from '../host/regeneration.ts';
import {executePendingContinuation} from '../host/pending-continuation.ts';
import {pendingContinuationIntent} from '../pending-continuation.ts';
import { editQuestion, editQuestionIntent } from '../host/edit-question.ts';
import { captureDraftRemovals } from '../host/capture-draft-removals.ts';
import { searchConversationHistory } from '../host/history-query.ts';
import { NativeChannelError } from '../browser/native-channel.ts';
import { normalizeBrowserLink } from '../browser/links.ts';
import { quotedQuestion } from '../browser/selection.ts';
import { IMAGE_UPLOAD_PATH, assistantPromptContent, imageUploadBody, imageUploadQuery, documentUploadQuery, validImageReference, imageBelongsToSession } from './image-attachments.ts';
import { FILE_LIMITS, FILE_MEDIA, fileFormat } from '../files/formats.ts';
import { ActionApprovalInbox } from './action-approvals.ts';
import { diagnosticLog } from '../host/diagnostic-export.ts';
import { textDrafts, TextDraftError } from '../host/text-drafts.ts';
import { TEXT_DRAFT_LIMITS, textDraftFields, textDraftUuid } from '../text-drafts.ts';
import { fileReference } from '../files/references.ts';
import { sessionFilesWithStoppedHistory, verifiedStoppedHistoryInputs } from '../host/stopped-history.ts';
import { sameImageReference } from '../images/references.ts';
import { IMAGE_INPUT_LIMITS } from '../images/policy.ts';
import type { FileUploadReceiptId } from '@deepseek-ai/dsh-client-file-upload';
import type {} from '@deepseek-ai/dsh-api-gateway';
import type { SessionPromptValue } from '@deepseek-ai/dsh-api-session-controller';
import type {ModelSelection} from '@deepseek-ai/dsh-api-session-controller/types';
import { ACTION_APPROVAL_STREAM, BROWSER_STATE_STREAM, STREAM_LIMIT, STREAM_RESPONSE_BYTES, STREAM_BATCH_MAX, STREAM_BATCH_WINDOW_MS } from '../stream-carrier.ts';
import {interruptionTarget, INTERJECTION_STALE} from '../interruption.ts';
import {InterruptionError, stopForInterruption} from '../host/interruption.ts';
import {conversationSequences} from '../host/conversation-visibility.ts';
import { hasAcceptedPrompt } from '../host/prompt-idempotency.ts';
import { refreshSelectedModelMetadata } from '../host/model-settings.ts';
import {createModelCatalogMetadata} from '../host/model-catalog-metadata.ts';
import type {Agent} from '@deepseek-ai/dsh-agent';

const MAX_BODY = 256 * 1024;
const STREAM_READ_MS = 1000;
const STREAM_ADMISSION_MS = 5000;
const STREAM_IDLE_MS = 60_000;
const encoder = new TextEncoder();
type Dict = Record<string, unknown>;
const object = (value: unknown): value is Dict => value !== null && typeof value === 'object' && !Array.isArray(value);
const exact = (value: unknown, keys: readonly string[], required = keys): value is Dict => object(value)
  && Object.keys(value).every(key => keys.includes(key)) && required.every(key => Object.hasOwn(value, key));
const identifier = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{1,160}$/.test(value);
class Refusal extends Error { constructor(readonly status: number, message: string) { super(message); } }
class SelectionAdmissionError extends Error {
  constructor(readonly code: 'session/agent-busy'|'session/model-unavailable', message: string) {super(message);}
}
const requireThat: (condition: unknown, message: string) => asserts condition = (condition, message) => {
  if (!condition) throw new Refusal(400, message);
};
const json = (value: unknown, status = 200) => Response.json(value, { status, headers: { 'cache-control': 'no-store' } });
function linkedReadSelection(value: unknown): value is LinkedReadSelection {
  return exact(value, ['windowId', 'tabId', 'documentId', 'url', 'targetStamp', 'targetRevision']) &&
    identifier(value.windowId) && identifier(value.tabId) && identifier(value.documentId) &&
    identifier(value.targetStamp) && Number.isSafeInteger(value.targetRevision) && Number(value.targetRevision) >= 0 &&
    typeof value.url === 'string' && value.url.length > 0 && value.url.length <= 4096;
}

class Uplink implements AsyncIterable<unknown>, AsyncIterator<unknown> {
  private values: unknown[] = [];
  private wake?: () => void;
  private ended = false;
  push(value: unknown) {
    if (this.ended) return;
    if (this.values.length >= 32) throw new Refusal(429, 'Stream uplink window exceeded');
    this.values.push(value); this.wake?.(); this.wake = undefined;
  }
  [Symbol.asyncIterator]() { return this; }
  async next(): Promise<IteratorResult<unknown>> {
    while (!this.ended && this.values.length === 0) await new Promise<void>(resolve => { this.wake = resolve; });
    return this.values.length > 0 ? { value: this.values.shift(), done: false } : { value: undefined, done: true };
  }
  async return(): Promise<IteratorResult<unknown>> {
    this.ended = true; this.values.length = 0; this.wake?.(); this.wake = undefined;
    return { value: undefined, done: true };
  }
}
type StreamPacket = { readonly text: string; readonly bytes: number } & (
  { readonly terminal: true } | { readonly terminal: false; readonly valueText: string; readonly valueBytes: number }
);
interface LiveStream {
  readonly uplink?: Uplink;
  packet?: StreamPacket;
  demand(): Promise<void>;
  renew(): void;
  close(): Promise<void>;
}
interface View { readonly compactBrowserState: boolean; readonly id: string; readonly approvals: ActionApprovalInbox; peer: PeerScope; sessions: Set<string>; streams: Map<string, LiveStream>; timer: ReturnType<typeof setTimeout>; readonly surfaceId: string | undefined; readonly lifetime: AbortController; watching: boolean;
  wakeStreamRead?: (packetReady?: boolean) => void;
  streamReadCursor: number;
  earlyStreamCancels: Map<string, number>;
  picker?: NativeRegionPicker; openingPicker?: boolean }

function streamPacket(id: string, type: 'data' | 'end' | 'error' | 'lost', value?: unknown): StreamPacket {
  if (type === 'data') {
    // Encode an opaque official value once: byte admission and the eventual batch use identical JSON.
    const valueText = JSON.stringify(value);
    if (valueText === undefined) throw new Error('Assistant stream value is not JSON');
    const text = `{"id":${JSON.stringify(id)},"type":"data","value":${valueText}}`;
    const bytes = encoder.encode(text).byteLength;
    if (bytes > STREAM_RESPONSE_BYTES - 2) throw new Error('Assistant stream frame exceeds the limit');
    return { text, bytes, terminal: false, valueText, valueBytes: encoder.encode(valueText).byteLength };
  }
  const text = JSON.stringify({ id, type, ...type === 'error' ? { error: value } : {} });
  const bytes = encoder.encode(text).byteLength;
  if (bytes > STREAM_RESPONSE_BYTES - 2) throw new Error('Assistant stream frame exceeds the limit');
  return { text, bytes, terminal: true };
}

export interface AssistantHttpBridge {
  /** Authentication, Host and Origin checks must already have succeeded in the HTTP owner. */
  handle(request: Request, surfaceId?: string): Promise<Response>;
  dispose(): Promise<void>;
}

/** Physical carrier only. No socket listener, model state, retry queue or history store. */
export function createAssistantHttpBridge(host: Context, options: { leaseMs?: number; browser?: NativeBrowserClient; locale?: UiLocale } = {}): AssistantHttpBridge {
  const views = new Map<string, View>();
  const closingViews = new Set<Promise<unknown>>();
  const admissions = new Map<string, { requestId: string; done: Promise<void>; surfaceId?: string; cancel?: () => void }>();
  const captureRemovals = captureDraftRemovals(host);
  const editorDrafts = textDrafts(host);
  const api = host.connection.createSharedFetchHandler('/api');
  const modelMetadata = createModelCatalogMetadata(host);
  const leaseMs = options.leaseMs ?? 300_000;
  let disposed = false;
  const removeApprovalResponder = options.browser?.setActionApprovalResponder(async (originId, surfaceId, request) => {
    const view = views.get(originId);
    if (!view || view.surfaceId !== surfaceId || view.lifetime.signal.aborted || !view.sessions.has(request.sessionId)) return { outcome: 'unavailable' };
    return view.approvals.ask(request.sessionId, request.requestId, AbortSignal.any([request.signal, view.lifetime.signal]),
      request.submissionPreview, request.opensTaskTabs, request.tabClose?.preview, request.tabActivation?.preview, request.approvalPage,
      request.linkedActionPreview, request.workspaceAction, request.browserTabsClose?.preview);
  });
  async function releaseWorkspacePreparation(view: View, sessionId: string, requestId: string): Promise<void> {
    const admission = admissions.get(sessionId);
    if (admission?.requestId === requestId) await admission.done;
    // Only the official Inbox/session events transfer a prepared Native lease
    // to execution. Neither starting prompt() nor an HTTP receipt proves it.
    let owner = host.agents.get(sessionId as SessionId);
    if (!owner) {
      const resolved = await host.sessionController.resolveAgent(sessionId as SessionId);
      if ('error' in resolved) throw resolved.error;
      owner = resolved.agent;
    }
    if (!hasAcceptedPrompt(owner, requestId)) await options.browser!.endActionRequest(view.id, view.surfaceId, sessionId, requestId);
  }
  async function closeView(id: string) {
    const view = views.get(id);
    if (!view) return;
    views.delete(id); clearTimeout(view.timer); view.lifetime.abort(); view.approvals.close();
    const pending = Promise.allSettled([() => view.picker && captureRemovals.close(view.picker), () => view.peer.dispose(),
      ...options.browser?.conversationRequests(view.id, view.surfaceId).map(row =>
        () => releaseWorkspacePreparation(view, row.sessionId, row.requestId)) ?? [],
      ...[...view.streams.values()].map(stream => () => stream.close())].map(async cleanup => { await cleanup(); }));
    closingViews.add(pending); return pending.finally(() => { closingViews.delete(pending); });
  }
  const removeSurfaceListener = options.browser?.onSurfaceClosed(surfaceId => {
    for (const [id, view] of views) if (view.surfaceId === surfaceId) void closeView(id).catch(() => undefined);
  });
  function renew(id: string, view: View) {
    clearTimeout(view.timer);
    view.timer = setTimeout(() => { void closeView(id); }, leaseMs);
    view.timer.unref();
  }
  async function body(request: Request): Promise<unknown> {
    requireThat(request.headers.get('content-type')?.split(';')[0]?.trim() === 'application/json', 'JSON required');
    const reader = request.body?.getReader();
    requireThat(reader, 'JSON body required');
    const chunks: Uint8Array[] = [];
    let length = 0;
    return (async () => {
      while (true) {
        const next = await reader.read();
        if (next.done) break;
        length += next.value.byteLength;
        if (length > MAX_BODY) throw new Refusal(413, 'Request is too large');
        chunks.push(next.value);
      }
      const bytes = new Uint8Array(length);
      let offset = 0;
      for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
      try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
      catch { throw new Refusal(400, 'Invalid JSON'); }
    })().finally(async () => { await reader.cancel().catch(() => {}); reader.releaseLock(); });
  }
  function scoped(view: View, value: unknown): asserts value is string {
    requireThat(identifier(value) && view.sessions.has(value), 'Session is outside this view scope');
  }
  function registerBrowserSessions(view: View, state: import('../browser/session-contract.ts').NativeSurfaceState): void {
    // Both were verified by the trusted browser adapter; physical correlation
    // may be missing while a valid material conversation remains usable.
    if (state.sessionId !== null) view.sessions.add(state.sessionId);
    if (state.materialView?.sessionId) view.sessions.add(state.materialView.sessionId);
  }
  function page(view: View, request: unknown, follow: boolean) {
    const fields = follow ? ['address', 'activate', 'assistantStream', 'maxMessages', 'turnWindow']
      : ['address', 'beforeSeq', 'throughSeq', 'maxMessages', 'turnWindow'];
    requireThat(exact(request, fields, ['address']), 'Invalid session journal request');
    requireThat(exact(request.address, ['kind', 'sessionId']) && request.address.kind === 'session', 'Only ordinary sessions are available');
    scoped(view, request.address.sessionId);
    if (request.maxMessages !== undefined) requireThat(Number.isSafeInteger(request.maxMessages) && Number(request.maxMessages) > 0 && Number(request.maxMessages) <= 500, 'Invalid history window');
    if (request.beforeSeq !== undefined) requireThat(Number.isSafeInteger(request.beforeSeq) && Number(request.beforeSeq) >= 0, 'Invalid history cursor');
    if (request.throughSeq !== undefined) requireThat(Number.isSafeInteger(request.throughSeq) && Number(request.throughSeq) >= 0, 'Invalid history cut');
    if (request.turnWindow !== undefined) requireThat(exact(request.turnWindow, ['minMessages', 'minTurns'])
      && Number.isSafeInteger(request.turnWindow.minMessages) && Number(request.turnWindow.minMessages) >= 0 && Number(request.turnWindow.minMessages) <= 200
      && Number.isSafeInteger(request.turnWindow.minTurns) && Number(request.turnWindow.minTurns) >= 0 && Number(request.turnWindow.minTurns) <= 200, 'Invalid turn window');
    if (request.activate !== undefined) requireThat(request.activate === true, 'Invalid activation flag');
    if (request.assistantStream !== undefined) requireThat(request.assistantStream === true, 'Invalid assistant stream flag');
  }
  function validate(view: View, endpoint: string, payload: unknown, stream: boolean): Dict {
    requireThat(exact(payload, ['args']) && object(payload.args), 'Invalid official arguments');
    const args = payload.args;
    if (!stream && endpoint === 'models/catalog') {
      requireThat(exact(args, []), 'Empty model catalog arguments required'); return args;
    }
    if (!stream && endpoint === 'session/selectModel') {
      requireThat(exact(args, ['request']) && exact(args.request, ['sessionId', 'provider', 'model', 'reasoningEffort'], ['sessionId', 'provider', 'model']), 'Invalid model selection');
      scoped(view, args.request.sessionId);
      requireThat(identifier(args.request.provider) && typeof args.request.model === 'string' && args.request.model.length > 0
        && args.request.model.length <= 512 && !/[\u0000-\u001f]/.test(args.request.model), 'Invalid model route');
      // The adapter's exact model metadata below owns the offered levels.
      requireThat(args.request.reasoningEffort === undefined || typeof args.request.reasoningEffort === 'string'
        && args.request.reasoningEffort.length > 0 && args.request.reasoningEffort.length <= 80
        && !/[\u0000-\u0020]/.test(args.request.reasoningEffort), 'Invalid thinking selection');
      return args;
    }
    if (stream && (endpoint === '$events' || endpoint === 'session/control')) {
      requireThat(exact(args, []), 'Empty stream arguments required'); return args;
    }
    if (stream && endpoint === 'session/follow') {
      requireThat(exact(args, ['request']), 'Invalid follow arguments'); page(view, args.request, true); return args;
    }
    if (!stream && endpoint === 'session/list') {
      requireThat(exact(args, ['_request']) && exact(args._request, []), 'Invalid list arguments'); return args;
    }
    if (!stream && endpoint === 'session/search') {
      requireThat(exact(args, ['request']) && exact(args.request, ['query']) && typeof args.request.query === 'string'
        && args.request.query.trim().length > 0 && args.request.query.length <= 256, 'Invalid chat search query');
      return args;
    }
    if (!stream && endpoint === 'session/create') {
      requireThat(exact(args, ['request']) && exact(args.request, []), 'Create accepts no overrides'); return args;
    }
    if (!stream && ['session/cancel', 'session/projections'].includes(endpoint)) {
      requireThat(exact(args, ['request']) && exact(args.request, ['sessionId']), 'Invalid session arguments');
      scoped(view, args.request.sessionId); return args;
    }
    if (!stream && endpoint === 'session/page') {
      requireThat(exact(args, ['request']), 'Invalid page arguments'); page(view, args.request, false); return args;
    }
    if (!stream && endpoint === 'session/attachment') {
      requireThat(exact(args, ['request']) && exact(args.request, ['sessionId', 'attachment']), 'Invalid image read arguments');
      scoped(view, args.request.sessionId);
      requireThat(validImageReference(args.request.attachment), 'Invalid image reference');
      return args;
    }
    if (!stream && endpoint === 'session/prompt') {
      requireThat(exact(args, ['request']) && exact(args.request, ['sessionId', 'requestId', 'mode', 'content', 'clientTimeZone'], ['sessionId', 'requestId', 'mode', 'content']), 'Invalid prompt arguments');
      const prompt = args.request;
      scoped(view, prompt.sessionId);
      requireThat(identifier(prompt.requestId) && (prompt.mode === 'queue' || prompt.mode === 'steer'), 'Only identified queue or step prompts are available');
      requireThat(assistantPromptContent(prompt.content) !== undefined, `Only text and up to ${IMAGE_INPUT_LIMITS.maxImagesPerMessage} uploaded images are available`);
      requireThat(prompt.clientTimeZone === undefined || typeof prompt.clientTimeZone === 'string' && prompt.clientTimeZone.length <= 80, 'Invalid time zone');
      return args;
    }
    if(!stream&&endpoint==='session/updateQueue'){
      requireThat(exact(args,['request'])&&exact(args.request,['sessionId','itemId','action']),'Invalid queue arguments');
      const update=args.request;scoped(view,update.sessionId);
      requireThat(identifier(update.itemId)&&object(update.action),'Invalid queue occurrence');
      const action=update.action;
      requireThat(action.kind==='edit'?exact(action,['kind','content'])&&Array.isArray(action.content)&&action.content.length>0
        &&action.content.every(part=>exact(part,['type','text'])&&part.type==='text'&&typeof part.text==='string')
        &&action.content.map(part=>part.text).join('\n').trim().length>0&&action.content.map(part=>part.text).join('\n').length<=64000
        :exact(action,['kind'])&&(action.kind==='remove'||action.kind==='steer'),'Invalid queue action');
      return args;
    }
    throw new Refusal(403, 'Method is not available in the assistant');
  }
  async function unary(request: Request, view: View, endpoint: string, value: unknown): Promise<Response> {
    const envelope = ['type', 'rpcId', 'method', 'payload'];
    requireThat(exact(value, endpoint === 'session/prompt' ? [...envelope, 'linkedSources', 'interruption', 'promptModel'] : envelope, envelope) && value.type === 'client-request'
      && identifier(value.rpcId) && value.method === endpoint, 'Invalid official request envelope');
    const linkedSources = Object.hasOwn(value, 'linkedSources') ? value.linkedSources : [];
    requireThat(Array.isArray(linkedSources) && linkedSources.length <= MAX_SHARED_TABS && linkedSources.every(linkedReadSelection)
      && (!linkedSources.length || (options.browser && view.surfaceId)), 'Invalid linked browser sources');
    const args = validate(view, endpoint, value.payload, false);
    const conversationStamp = endpoint === 'session/prompt' ? request.headers.get('x-aegis-conversation-stamp') : null;
    if (conversationStamp !== null) {
      requireThat(conversationViewStamp(conversationStamp) && options.browser && view.surfaceId
        && !request.headers.has('x-aegis-selection') && !request.headers.has('x-aegis-input-scope'),
        'An exact conversation view cannot use a browser source scope');
      const quotes = quotedQuestion(assistantPromptContent((args.request as Dict).content)!.text).selections;
      requireThat(!quotes.length || options.browser!.usesWindowConversation(view.surfaceId!)
        && quotes.every(quote => quote.sessionId === (args.request as Dict).sessionId),
        'Quoted page material is not enabled for this conversation view');
    }
    const interruption = value.interruption;
    const promptModel = value.promptModel as ModelSelection | undefined;
    requireThat(promptModel === undefined || interruption !== undefined && endpoint === 'session/prompt'
      && exact(promptModel, ['provider', 'model', 'reasoningEffort'], ['provider', 'model']), 'A model handoff requires an identified prompt');
    if (promptModel) validate(view, 'session/selectModel', {args: {request: {
      sessionId: (args.request as Dict).sessionId, ...promptModel,
    }}}, false);
    requireThat(interruption === undefined || interruptionTarget(interruption) && endpoint === 'session/prompt'
      && object(args.request) && args.request.mode === 'queue'
      && (promptModel !== undefined || !linkedSources.length && (args.request.content as {type: string}[]).every(part => part.type === 'text')),
      'Interruption requires an identified prompt');
    // The existing admission record owns cancellation, including a potentially
    // long image preparation. It is not an Agent execution state or new queue.
    const interruptControl = endpoint === 'session/prompt' ? new AbortController() : undefined;
    requireThat(!linkedSources.length || object(args.request) && args.request.mode === 'queue',
      'Linked browser sources require a queued prompt');
    const signal = AbortSignal.any([request.signal, view.lifetime.signal, ...interruptControl ? [interruptControl.signal] : [],
      ...endpoint === 'session/search' ? [AbortSignal.timeout(12_000)] : []]);
    let beforePrompt: (() => Promise<void>) | undefined;
    let dispatchSignal = signal;
    const dispatch = async () => {
      signal.throwIfAborted();
      if (endpoint === 'session/attachment') {
        const image = args.request as Dict & { sessionId: string; attachment: import('@deepseek-ai/dsh-attachment').ImageAttachmentRef };
        const material = await host.sessionQuery.readSession(image.sessionId as SessionId);
        signal.throwIfAborted();
        const visible = conversationSequences(material.events);
        // Calls are provenance only; only current human-history users/results grant image membership.
        const images = material.events.filter(event => event.type === 'tool/call' || visible.has(event.seq));
        if (!imageBelongsToSession(images, image.attachment)
          && !verifiedStoppedHistoryInputs(material.events, visible).some(message => message.source.kind === 'user'
            && message.content.some(block => block.type === 'image' && sameImageReference(block.attachment, image.attachment)))) {
          throw new Refusal(403, 'Image is outside this session material');
        }
      }
      if (endpoint === 'session/prompt' && options.browser) {
        const prompt = args.request as Dict & { sessionId: string; requestId: string };
        const selectionKey = request.headers.get('x-aegis-selection') ?? undefined;
        const inputScope = request.headers.get('x-aegis-input-scope');
        requireThat(inputScope === null || inputScope === 'selection-only', 'Invalid input scope');
        const quotes = quotedQuestion(assistantPromptContent(prompt.content)!.text).selections;
        requireThat(inputScope !== 'selection-only' || quotes.length > 0 && quotes.every(quote => quote.sessionId === prompt.sessionId), 'Quoted selections are required');
        if (view.surfaceId !== undefined && conversationStamp === null) requireThat(identifier(selectionKey), 'A browser selection is required');
        const bind = async () => {
          if (conversationStamp !== null) {
            if (admissions.has(`surface:${view.surfaceId}`)) throw new SelectionAdmissionError('session/agent-busy', '正在切换对话，请稍后发送；草稿已保留。');
            const leaseSignal = await options.browser!.bindConversationRequest(view.surfaceId!, prompt.sessionId,
              prompt.requestId, conversationStamp, view.id, signal,undefined,linkedSources as LinkedReadSelection[]);
            dispatchSignal = AbortSignal.any([signal, leaseSignal]);
            dispatchSignal.throwIfAborted();
          } else await options.browser!.bindPrompt(view.surfaceId, prompt.sessionId, prompt.requestId, selectionKey,
            inputScope === 'selection-only', {id: view.id, signal: view.lifetime.signal}, linkedSources, signal);
        };
        try {
          await bind();
          if (beforePrompt) {
            await beforePrompt(); beforePrompt = undefined;
            signal.throwIfAborted();
            // Cancellation convergence is an await. Revalidate the same
            // Native selection before admitting text, never retarget a tab.
            await bind();
          }
        }
        catch (error) {
          if (!(error instanceof NativeChannelError)) throw error;
          // The official Client reads application failures from this envelope,
          // not a non-2xx body. No Host turn has been admitted at this point.
          return json({ type: 'server-response', rpcId: value.rpcId, result: { ok: false, error: {
            code: 'gateway/bad-request', details: {},
            message: conversationStamp !== null ? '对话连接已变化，请确认当前对话后重试；草稿已保留。'
              : linkedSources.length && ['stale-document', 'scope-mismatch', 'not-shared', 'protocol-error'].includes(error.code)
              ? sendRefusals['send.sourceChanged'] : ['stale-document', 'scope-mismatch'].includes(error.code)
              ? sendRefusals['send.tabChanged'] : sendRefusals['send.tabUnavailable'],
          } } });
        }
        if (view.lifetime.signal.aborted || (view.surfaceId !== undefined && !options.browser.hasSurface(view.surfaceId))) {
          throw new Refusal(410, 'Assistant view expired before submission');
        }
      }
      signal.throwIfAborted();
      if (beforePrompt) await beforePrompt();
      signal.throwIfAborted();
      const result = await api.fetch(new Request(`http://127.0.0.1/api/${endpoint}`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ type: value.type, rpcId: value.rpcId, method: value.method, payload: value.payload }), signal: dispatchSignal,
      }), view.peer);
      signal.throwIfAborted();
      if (result.ok && ['session/create', 'session/list', 'session/search'].includes(endpoint)) {
        const reply = await result.clone().json() as { result?: { ok?: boolean; value?: { sessionId?: string; items?: { sessionId: string }[] } } };
        signal.throwIfAborted();
        if (reply.result?.ok) {
          if (identifier(reply.result.value?.sessionId)) view.sessions.add(reply.result.value.sessionId);
          for (const item of reply.result.value?.items ?? []) if (identifier(item.sessionId)) view.sessions.add(item.sessionId);
        }
      }
      signal.throwIfAborted();
      return result;
    };
    const busy = () => json({ type: 'server-response', rpcId: value.rpcId, result: { ok: false, error: {
      code: 'session/agent-busy', message: sendRefusals['send.answerRunning'], details: {},
    } } });
    const selectionRefusal = (error: SelectionAdmissionError) => json({type: 'server-response', rpcId: value.rpcId,
      result: {ok: false, error: {code: error.code, message: error.message, details: {}}}});
    // Both an idle selection and a send-time handoff use the adapter's catalog,
    // metadata revision and the official Controller. No parallel model state.
    const prepareSelection = async (selection: ModelSelection, owner: Agent, current: () => boolean) => {
      const check = () => {
        signal.throwIfAborted();
        if (host.agents.get(owner.id) !== owner || owner.status === 'running' || owner.inbox.nextTurn.length
          || owner.inbox.nextStep.length || !current()) throw new SelectionAdmissionError('session/agent-busy', sendRefusals['send.answerRunning']);
      };
      check();
      const catalog = await host.modelController.catalog(); check();
      if (!catalog.groups.some(group => group.id === selection.provider && group.models.some(model => model.id === selection.model)))
        throw new SelectionAdmissionError('session/model-unavailable', sendRefusals['send.modelUnavailable']);
      const metadata = await refreshSelectedModelMetadata(host, selection, signal); check();
      const revision = () => host.settings.describe().find(row => row.ns === 'model-providers')?.revision;
      if (revision() !== metadata.revision) throw new SelectionAdmissionError('session/agent-busy', sendRefusals['send.answerRunning']);
      const info = await host.llm.resolveModelInfo(selection.provider, selection.model, signal); check();
      if (revision() !== metadata.revision) throw new SelectionAdmissionError('session/agent-busy', sendRefusals['send.answerRunning']);
      if (selection.reasoningEffort !== undefined && !info.reasoning?.efforts.some(effort => effort.id === selection.reasoningEffort))
        throw new SelectionAdmissionError('session/model-unavailable', sendRefusals['send.reasoningUnsupported']);
    };
    if (endpoint === 'models/catalog') {
      const response = await dispatch();
      const frame = await response.json() as {result?: {ok?: boolean;value?: import('@deepseek-ai/dsh-api-settings-controller/types').ModelCatalog}};
      if (!frame.result?.ok || !frame.result.value) return json(frame,response.status);
      const catalog = await modelMetadata.enrich(frame.result.value,signal);
      return json({...frame,result:{...frame.result,value:catalog}},response.status);
    }
    if (endpoint === 'session/selectModel') {
      const selection = args.request as Dict & { sessionId: string; provider: string; model: string; reasoningEffort?: string };
      // Share the short admission fence with prompts and retry, never run state.
      if (admissions.has(selection.sessionId)) return busy();
      let finish!: () => void;
      const admission = { requestId: `model-${value.rpcId}`, done: new Promise<void>(resolve => { finish = resolve; }) };
      admissions.set(selection.sessionId, admission);
      try {
        const resolved = await host.sessionController.resolveAgent(selection.sessionId as SessionId);
        if (!('agent' in resolved) || resolved.agent.status === 'running' || resolved.agent.inbox.nextTurn.length || resolved.agent.inbox.nextStep.length) return busy();
        await prepareSelection(selection as ModelSelection, resolved.agent, () => true);
        return await dispatch();
      } catch (error) {if (error instanceof SelectionAdmissionError) return selectionRefusal(error); throw error;
      } finally { if (admissions.get(selection.sessionId) === admission) admissions.delete(selection.sessionId); finish(); }
    }
    // Stop remains immediate; it also fences an in-flight interrupt admission
    // so that completing its old cancellation cannot submit a new task later.
    if (endpoint === 'session/cancel') admissions.get((args.request as {sessionId: string}).sessionId)?.cancel?.();
    if (endpoint !== 'session/prompt') return dispatch();
    const prompt = args.request as Dict & { sessionId: string; requestId: string };
    while (true) {
      const previous = admissions.get(prompt.sessionId);
      if (!previous) break;
      if (previous.requestId !== prompt.requestId) return busy();
      await previous.done; request.signal.throwIfAborted();
    }
    let finish!: () => void;
    const admission = { requestId: prompt.requestId, done: new Promise<void>(resolve => { finish = resolve; }),
      ...conversationStamp !== null ? {surfaceId: view.surfaceId!} : {},
      ...interruptControl ? {cancel: () => interruptControl.abort()} : {}};
    admissions.set(prompt.sessionId, admission);
    let admissionAgent: Agent | undefined;
    try {
      const resolved = await host.sessionController.resolveAgent(prompt.sessionId as SessionId);
      admissionAgent = 'agent' in resolved ? resolved.agent : undefined;
      signal.throwIfAborted();
      if (view.surfaceId !== undefined && (!options.browser || !options.browser.hasSurface(view.surfaceId)))
        throw new Refusal(410, 'Assistant view expired before submission');
      // Admission is owned by the Host log, not by a pending queue or HTTP receipt.
      // Replay only its original acceptance; never bind, interrupt, or admit again.
      if ('agent' in resolved && hasAcceptedPrompt(resolved.agent, prompt.requestId)) {
        const accepted: SessionPromptValue = { accepted: true };
        return json({ type: 'server-response', rpcId: value.rpcId, result: { ok: true, value: accepted } });
      }
      if (conversationStamp !== null && admissions.has(`surface:${view.surfaceId}`)) return busy();
      if ('agent' in resolved) {
        if (interruption) beforePrompt = async () => {
          const owner = resolved.agent;
          // Immediate model handoff ends a turn. It cannot bypass an active
          // work-page control lease; ordinary same-model input still uses the
          // official steer path and waits for explicit Done. This eligibility
          // check uses Native ownership, not a racy last-message/phase guess.
          if (owner.status === 'running' && options.browser?.workspaceControlActive(owner.id))
            throw new SelectionAdmissionError('session/agent-busy', '工作页任务尚未结束，请等待任务结束或停止后再切换模型发送；草稿已保留。');
          // A different model must not silently take ownership of older queued input.
          if (promptModel && (owner.inbox.nextTurn.length || owner.inbox.nextStep.length))
            throw new SelectionAdmissionError('session/agent-busy', sendRefusals['send.pendingBeforeSwitch']);
          if (promptModel) {
            const catalog = await host.modelController.catalog(); signal.throwIfAborted();
            if (!catalog.groups.some(group => group.id === promptModel.provider && group.models.some(model => model.id === promptModel.model)))
              throw new SelectionAdmissionError('session/model-unavailable', sendRefusals['send.modelUnavailable']);
          }
          await stopForInterruption(owner, interruption, signal);
          if (!promptModel) return;
          const end = owner.session.snapshotEvents().findLast(event => event.type === 'turn/end');
          const sameBoundary = () => end !== undefined && owner.session.snapshotEvents().findLast(event => event.type === 'turn/start' || event.type === 'turn/end')?.seq === end.seq;
          await prepareSelection(promptModel, owner, sameBoundary);
          try {await host.sessionController.selectModel({sessionId: owner.id, ...promptModel});}
          catch {throw new SelectionAdmissionError('session/model-unavailable', sendRefusals['send.modelUnavailable']);}
          signal.throwIfAborted();
          const selected = owner.model.current();
          if (host.agents.get(owner.id) !== owner || owner.status === 'running' || owner.inbox.nextStep.length || owner.inbox.nextTurn.length || !sameBoundary()
            || selected?.provider !== promptModel.provider || selected.model !== promptModel.model || selected.reasoningEffort !== promptModel.reasoningEffort)
            throw new InterruptionError(INTERJECTION_STALE);
        };
        if (assistantPromptContent(prompt.content)!.attachmentCount > 0) {
          let total = 0, imageCount = 0, documents = 0;
          for (const part of prompt.content as { type: string; receiptId?: string }[]) if (part.type === 'file') {
            const staged = host.fileUploads.resolve(resolved.agent, part.receiptId as FileUploadReceiptId);
            if (staged?.type === 'file') {
              const ref = fileReference(staged.attachment);
              requireThat(ref && fileFormat(ref.name) && ref.bytes <= FILE_LIMITS.bytes && ++documents <= FILE_LIMITS.count, 'Invalid document attachment');
            } else {
              requireThat(staged?.type === 'image' && validImageReference(staged.attachment) && ++imageCount <= IMAGE_INPUT_LIMITS.maxImagesPerMessage
                && staged.encodedBytes <= IMAGE_INPUT_LIMITS.maxImageBytes, 'Attachment was not uploaded for this session');
              total += staged.encodedBytes;
            }
          }
          requireThat(total <= IMAGE_INPUT_LIMITS.maxMessageImageBytes, 'Image message byte limit exceeded');
        }
      }
      return await dispatch();
    } catch (error) {
      if (error instanceof SelectionAdmissionError) return selectionRefusal(error);
      if (error instanceof InterruptionError) return json({type: 'server-response', rpcId: value.rpcId, result: {ok: false, error: {
        code: 'session/agent-busy', message: error.message, details: {},
      }}});
      throw error;
    } finally {
      try {
        // Bind may commit without a prompt ever being accepted. The official
        // durable admission fact, not the HTTP receipt, transfers this lease.
        let accepted = false;
        try {
          // API dispatch may resolve successfully after the outer lookup failed.
          // Query its current official Agent before retiring an accepted lease.
          let owner = host.agents.get(prompt.sessionId as SessionId) ?? admissionAgent;
          if (!owner) {
            const current = await host.sessionController.resolveAgent(prompt.sessionId as SessionId);
            if ('error' in current) throw current.error;
            owner = current.agent;
          }
          accepted = hasAcceptedPrompt(owner, prompt.requestId);
        }
        catch (error) {await options.browser?.endBrowserNavigation(prompt.sessionId, prompt.requestId).catch(() => {}); throw error;}
        if (!accepted) await options.browser?.endBrowserNavigation(prompt.sessionId, prompt.requestId);
      } finally {if (admissions.get(prompt.sessionId) === admission) admissions.delete(prompt.sessionId); finish();}
    }
  }
  function open(request: Request, view: View, input: unknown): Response {
    requireThat(exact(input, ['id', 'endpoint', 'payload']) && identifier(input.id) && typeof input.endpoint === 'string', 'Invalid stream open');
    requireThat(!view.streams.has(input.id) && view.streams.size < STREAM_LIMIT, 'Stream limit or duplicate stream id');
    const { id, endpoint, payload } = input;
    if ((view.earlyStreamCancels.get(id) ?? 0) > Date.now()) throw new Refusal(409, 'Stream was cancelled before opening');
    const browserWatch = endpoint === BROWSER_STATE_STREAM;
    const approvalWatch = endpoint === ACTION_APPROVAL_STREAM;
    let afterVersion = 0;
    if (browserWatch || approvalWatch) {
      requireThat(exact(payload, ['afterVersion']) && Number.isSafeInteger(payload.afterVersion) && Number(payload.afterVersion) >= 0, 'Invalid watch cursor');
      afterVersion = Number(payload.afterVersion);
      if (browserWatch && (view.surfaceId === undefined || options.browser === undefined)) throw new Refusal(403, 'Browser context is not connected');
      if (browserWatch && view.watching) throw new Refusal(429, 'A browser watch is already open');
    } else {
      validate(view, endpoint, payload, true);
    }
    request.signal.throwIfAborted();
    view.lifetime.signal.throwIfAborted();
    const controller = new AbortController();
    const uplink = new Uplink();
    let iterator: AsyncIterator<unknown> | undefined;
    let pulling: Promise<void> | undefined;
    let closed = false;
    let lease: ReturnType<typeof setTimeout>;
    const renewLease = (milliseconds: number) => {
      clearTimeout(lease);
      lease = setTimeout(() => { void stream.close().catch(() => {}); }, milliseconds);
      lease.unref();
    };
    async function* watch(): AsyncGenerator<unknown> {
      if (!browserWatch) {
        yield await view.approvals.watch(afterVersion, controller.signal);
        return;
      }
      while (!controller.signal.aborted) {
        const state = await options.browser!.watch(view.surfaceId!, afterVersion, controller.signal);
        registerBrowserSessions(view, state);
        yield browserSurfaceWire(state, view.compactBrowserState);
        // Keep the window's existing slot in the multiplexed downlink. Reopening
        // after every snapshot can strand a new slot behind an unrelated idle read.
        afterVersion = state.version;
      }
    }
    async function nextPacket(): Promise<StreamPacket> {
      if (iterator === undefined) {
        iterator = browserWatch || approvalWatch ? watch()
          : (await host.typertGateway.wireStream.open(endpoint, payload, uplink, view.peer, controller.signal))[Symbol.asyncIterator]();
        if (closed) {
          await iterator.return?.();
          return streamPacket(id, 'lost');
        }
      }
      const next = await iterator.next();
      return next.done ? streamPacket(id, 'end') : streamPacket(id, 'data', next.value);
    }
    const stream: LiveStream = {
      uplink: browserWatch || approvalWatch ? undefined : uplink,
      renew() { renewLease(STREAM_IDLE_MS); },
      demand() {
        if (closed || stream.packet !== undefined) return Promise.resolve();
        if (pulling) return pulling;
        const pending = nextPacket().catch(error => {
          try { return streamPacket(id, 'error', host.typertGateway.wireStream.failure(error)); }
          catch { return streamPacket(id, 'lost'); }
        }).then(packet => {
          // Clear before waking the reader: the next demand must never reuse a settled pull.
          pulling = undefined;
          if (closed) return;
          stream.packet = packet;
          view.wakeStreamRead?.(true);
        });
        pulling = pending;
        return pending;
      },
      async close() {
        if (closed) return;
        closed = true;
        clearTimeout(lease);
        view.streams.delete(id);
        if (browserWatch) view.watching = false;
        controller.abort();
        view.wakeStreamRead?.();
        await uplink.return();
        await iterator?.return?.();
      },
    };
    view.streams.set(id, stream);
    if (browserWatch) view.watching = true;
    renewLease(STREAM_ADMISSION_MS);
    stream.demand();
    return json({ ok: true });
  }
  async function waitForPull(pull: Promise<void>, deadline: number, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    const remaining = deadline - performance.now();
    if (remaining <= 0) return;
    const stopped = Promise.withResolvers<void>();
    const abort = () => stopped.resolve();
    const timer = setTimeout(abort, remaining);
    signal.addEventListener('abort', abort, { once: true });
    await Promise.race([pull, stopped.promise]).finally(() => { clearTimeout(timer); signal.removeEventListener('abort', abort); });
    signal.throwIfAborted();
  }
  async function readStreams(request: Request, view: View, input: unknown): Promise<Response> {
    requireThat(exact(input, ['ids']) && Array.isArray(input.ids) && input.ids.length > 0 && input.ids.length <= STREAM_LIMIT
      && input.ids.every(identifier) && new Set(input.ids).size === input.ids.length, 'Invalid stream read');
    if (view.wakeStreamRead) throw new Refusal(409, 'A stream read is already open for this view');
    const ids: string[] = input.ids;
    const signal = AbortSignal.any([request.signal, view.lifetime.signal]);
    signal.throwIfAborted();
    return (async () => {
      await new Promise<void>(resolve => {
        const finish = () => { clearTimeout(timer); signal.removeEventListener('abort', finish); resolve(); };
        const timer = setTimeout(finish, STREAM_READ_MS);
        // Also reserves this view throughout the later async drain; concurrent reads cannot consume it.
        view.wakeStreamRead = (packetReady = false) => {
          // A new subscription can receive data while an older batch owns the only read.
          // Wake once on arrival. The drain below still consumes only the requested IDs.
          if (packetReady || ids.some(id => {
            const stream = view.streams.get(id);
            return !stream || stream.packet !== undefined;
          })) finish();
        };
        signal.addEventListener('abort', finish, { once: true });
        for (const id of ids) { const stream = view.streams.get(id); stream?.renew(); void stream?.demand(); }
        view.wakeStreamRead();
      });
      signal.throwIfAborted();
      // Adapt the fixed rc1 LiveShare bounded-drain mechanism, not its per-pull wait budget.
      // One deadline covers every stream here; no persistent multi-value or execution queue is added.
      const deadline = performance.now() + STREAM_BATCH_WINDOW_MS;
      const start = view.streamReadCursor % ids.length;
      view.streamReadCursor = (start + 1) % ids.length;
      const frames: { id: string; owner: LiveStream | undefined; text: string; terminal: boolean }[] = [];
      let bytes = 2;
      for (let offset = 0; offset < ids.length; offset++) {
        const index = (start + offset) % ids.length, id = ids[index]!;
        const stream = view.streams.get(id), packet = stream ? stream.packet : streamPacket(id, 'lost');
        if (!packet) continue;
        const available = STREAM_RESPONSE_BYTES - bytes - Number(frames.length > 0);
        if (packet.bytes > available) { view.streamReadCursor = index; break; }
        const prefix = `{"id":${JSON.stringify(id)},"type":"data","values":[`;
        const batchBase = encoder.encode(prefix).byteLength + 2; // ]}
        if (!stream || packet.terminal || batchBase + packet.valueBytes > available) {
          // Preserve the exact old single-value maximum when the values wrapper cannot fit it.
          frames.push({ id, owner: stream, text: packet.text, terminal: packet.terminal }); bytes += packet.bytes + Number(frames.length > 1);
          // Normal terminal retirement waits for the final owner check across every awaited stream.
          if (stream && !packet.terminal) stream.packet = undefined;
          continue;
        }
        const values: string[] = [];
        let frameBytes = batchBase;
        while (values.length < STREAM_BATCH_MAX) {
          signal.throwIfAborted();
          if (view.streams.get(id) !== stream) break;
          const current = stream.packet;
          if (!current || current.terminal) break;
          const size = frameBytes + current.valueBytes + Number(values.length > 0);
          if (size > available) break; // The unconsumed head remains for the next read.
          values.push(current.valueText); frameBytes = size; stream.packet = undefined;
          if (values.length >= STREAM_BATCH_MAX || performance.now() >= deadline) break;
          const pull = stream.demand();
          if (!stream.packet) await waitForPull(pull, deadline, signal);
        }
        signal.throwIfAborted();
        if (values.length === 0 || view.streams.get(id) !== stream) continue;
        frames.push({ id, owner: stream, text: prefix + values.join(',') + ']}', terminal: false }); bytes += frameBytes + Number(frames.length > 1);
      }
      signal.throwIfAborted();
      // A later stream's await may have retired an earlier collected owner.
      // Commit one response snapshot only after rechecking every original stream instance.
      const current = frames.filter(frame => frame.owner ? view.streams.get(frame.id) === frame.owner : !view.streams.has(frame.id));
      const response = new Response(`[${current.map(frame => frame.text).join(',')}]`, { headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
      for (const frame of current) if (frame.terminal && frame.owner) {
        frame.owner.packet = undefined; void frame.owner.close().catch(() => {});
      }
      return response;
    })().finally(() => { view.wakeStreamRead = undefined; });
  }

  return {
    async handle(request, surfaceId) {
      try {
        if (disposed) return json({ error: 'Assistant bridge is closed' }, 503);
        const url = new URL(request.url);
        if (request.method !== 'POST') return json({ error: 'POST required' }, 405);
        const imageUpload = url.pathname === IMAGE_UPLOAD_PATH;
        requireThat((imageUpload || url.search === '') && url.hash === '', 'Unexpected query');
        const value = imageUpload ? undefined : await body(request);
        // Body reading yields. A native surface may have been revoked since
        // HTTP authentication; never create a new Peer for that stale scope.
        if (surfaceId !== undefined && (!options.browser || !options.browser.hasSurface(surfaceId))) {
          return json({ error: 'Assistant native surface expired' }, 410);
        }
        if (url.pathname === '/bridge/view/open') {
          requireThat(exact(value, []), 'Empty view request required');
          if (views.size >= 32) throw new Refusal(429, 'Too many assistant views');
          // Reconnected follow/control streams can arrive before the Client's
          // list refresh. Publish the View only after the same official owner
          // catalog has established its existing session scope.
          const visible = await host.sessionController.list({}, request.signal);
          request.signal.throwIfAborted();
          if (disposed) return json({ error: 'Assistant bridge is closed' }, 503);
          if (surfaceId !== undefined && (!options.browser || !options.browser.hasSurface(surfaceId))) {
            return json({ error: 'Assistant native surface expired' }, 410);
          }
          if (views.size >= 32) throw new Refusal(429, 'Too many assistant views');
          const id = randomUUID();
          const view: View = { compactBrowserState: request.headers.get(BROWSER_STATE_FORMAT_HEADER) === COMPACT_BROWSER_STATE_FORMAT,
            id, approvals: new ActionApprovalInbox(), peer: host.connection.createPeer({ principal: { kind: 'owner' }, interactions: 'answer' }), sessions: new Set(visible.items.map(item => item.sessionId)), streams: new Map(), timer: undefined!, surfaceId, lifetime: new AbortController(), watching: false, streamReadCursor: 0, earlyStreamCancels: new Map() };
          views.set(id, view); renew(id, view);
          return json({ viewId: id });
        }
        const id = request.headers.get('x-aegis-view');
        const view = id === null ? undefined : views.get(id);
        if (!view || id === null || view.surfaceId !== surfaceId) return json({ error: 'Assistant view expired' }, 410);
        renew(id, view);
        requireThat(!request.headers.has('x-aegis-conversation-stamp') || url.pathname === '/bridge/api/session/prompt',
          'Conversation view scope is only supported for prompt admission');
        if (url.pathname === '/bridge/browser/conversation-view') {
          requireThat(options.browser && view.surfaceId !== undefined && object(value), 'Native conversation view required');
          const signal = AbortSignal.any([request.signal, view.lifetime.signal]);
          if (value.operation === 'state') {
            requireThat(exact(value, ['operation']), 'Exact conversation state required');
            return json(await options.browser.readConversationView(view.surfaceId, signal));
          }
          const create = value.operation === 'create';
          requireThat(conversationViewStamp(value.expectedStamp) && (create
            ? exact(value, ['operation','expectedStamp', ...Object.hasOwn(value,'currentSourceKey') ? ['currentSourceKey'] : []])
              && (value.currentSourceKey === undefined || identifier(value.currentSourceKey))
            : exact(value, ['operation', 'sessionId', 'expectedStamp']) && value.operation === 'select'),
            'Exact conversation intent required');
          if (!create) scoped(view, value.sessionId);
          const key = `surface:${view.surfaceId}`;
          // One short admission fence, not a run lock or another submission queue.
          // Check and install without an await; CAS never overlaps pending input.
          if (admissions.has(key) || [...admissions.values()].some(row => row.surfaceId === view.surfaceId))
            return json({error: '消息正在发送或对话正在切换，请稍后重试。'}, 409);
          let finish!: () => void;
          const admission = {requestId: `view-${randomUUID()}`, done: new Promise<void>(resolve => {finish = resolve;})};
          admissions.set(key, admission);
          try {
            if (!create) return json(await options.browser.selectConversationView(view.surfaceId, value.sessionId as string, value.expectedStamp as string, signal));
            const state = await options.browser.createWindowConversation(view.surfaceId, value.expectedStamp as string,
              value.currentSourceKey as string | undefined, signal);
            registerBrowserSessions(view, state); return json(browserSurfaceWire(state, view.compactBrowserState));
          }
          finally {if (admissions.get(key) === admission) admissions.delete(key); finish();}
        }
        if (url.pathname === '/bridge/browser/settings') {
          requireThat(exact(value, []) && view.surfaceId !== undefined && !!options.browser, 'Native settings navigation required');
          await options.browser!.openSettings(view.surfaceId!, AbortSignal.any([request.signal, view.lifetime.signal]));
          return json({ ok: true });
        }
        if (url.pathname === '/bridge/browser/action-approval/close') {
          requireThat(exact(value, []), 'Empty approval close required'); view.approvals.close('unavailable'); return json({ ok: true });
        }
        if (url.pathname === '/bridge/browser/action-approval/answer') {
          const keys = ['id', 'sessionId', 'requestId', 'outcome'];
          if (value && typeof value === 'object' && 'grantScope' in value) keys.push('grantScope');
          requireThat(exact(value, keys) && identifier(value.id) && identifier(value.requestId)
            && (value.grantScope === undefined || value.grantScope === 'task' || value.grantScope === 'session')
            && ['allowed-once', 'rejected', 'cancelled'].includes(String(value.outcome)), 'Invalid approval answer');
          scoped(view, value.sessionId);
          if (!view.approvals.answer(value.id, value.sessionId, value.requestId, value.outcome as 'allowed-once' | 'rejected' | 'cancelled', value.grantScope as 'task' | 'session' | undefined)) return json({ error: '确认已失效。' }, 409);
          return json({ ok: true }); // Answering never grants Native authority here.
        }
        if (url.pathname === '/bridge/browser/workspace-request/prepare') {
          requireThat(exact(value, ['sessionId', 'requestId', 'stamp', 'currentSourceKey',...object(value)&&Object.hasOwn(value,'linkedSources')?['linkedSources']:[]]) && identifier(value.requestId)
            && conversationViewStamp(value.stamp) && (value.currentSourceKey === null || identifier(value.currentSourceKey)), 'Exact workspace preparation required');
          scoped(view, value.sessionId);
          if (!options.browser || !view.surfaceId || admissions.has(`surface:${view.surfaceId}`)) return json({error: '当前对话尚未就绪。'}, 409);
          const selector = value.currentSourceKey === null ? undefined : options.browser.currentSourceForGesture(view.surfaceId, value.currentSourceKey);
          const references=value.linkedSources??[];
          requireThat(Array.isArray(references)&&references.length<=MAX_SHARED_TABS&&references.every(linkedReadSelection),'Invalid linked references');
          await options.browser.bindConversationRequest(view.surfaceId, value.sessionId, value.requestId, value.stamp, view.id,
            AbortSignal.any([request.signal, view.lifetime.signal]), selector,references as LinkedReadSelection[]);
          return json({prepared: true});
        }
        if (url.pathname === '/bridge/browser/workspace-request/release') {
          requireThat(exact(value, ['sessionId', 'requestId']) && identifier(value.requestId), 'Exact prepared request required');
          scoped(view, value.sessionId);
          if (!options.browser || !view.surfaceId) return json({error: 'Native preparation unavailable'}, 409);
          await releaseWorkspacePreparation(view, value.sessionId, value.requestId);
          return json({released: true});
        }
        if (url.pathname === '/bridge/browser/action-request/end') {
          requireThat(exact(value, ['sessionId', 'requestId']) && identifier(value.requestId), 'Exact action request required');
          scoped(view, value.sessionId);
          if (!options.browser) return json({ error: '网页操作当前不可用。' }, 409);
          await options.browser.endActionRequest(view.id, view.surfaceId, value.sessionId, value.requestId);
          return json({ retired: true });
        }
        if (url.pathname === '/bridge/browser/action-permission') {
          requireThat(exact(value, ['sessionId', 'operation']) && ['state', 'revoke'].includes(String(value.operation)), 'Invalid permission operation');
          scoped(view, value.sessionId);
          if (!options.browser || !view.surfaceId) return json({ error: '当前连接不支持网页操作权限。' }, 409);
          return json(await options.browser.actionPermission(view.surfaceId, value.sessionId, value.operation as 'state' | 'revoke', AbortSignal.any([request.signal, view.lifetime.signal])));
        }
        if (url.pathname === '/bridge/skills') {
          requireThat(exact(value, []), 'Empty skills request required');
          const registry = host.get('skills');
          const rows = registry ? await registry.list({ signal: AbortSignal.any([request.signal, view.lifetime.signal]) }) : [];
          return json(rows.filter(row => row.invocation.userInvocable).slice(0, 64)
            .map(({ name, description }) => ({ name, description: description.slice(0, 500) })));
        }
        if (imageUpload) {
          const image = imageUploadQuery(url, request.headers.get('content-type'));
          const upload = image ?? documentUploadQuery(url, request.headers.get('content-type'));
          requireThat(upload !== undefined, 'Unsupported upload format');
          scoped(view, upload.sessionId);
          const signal = AbortSignal.any([request.signal, view.lifetime.signal]);
          signal.throwIfAborted();
          const init: RequestInit & { duplex: 'half' } = { method: 'POST', headers: { 'content-type': 'application/octet-stream' },
            body: imageUploadBody(request.body, signal, image ? IMAGE_INPUT_LIMITS.maxImageBytes : FILE_LIMITS.bytes), signal, duplex: 'half' };
          const result = await api.fetch(new Request(`http://127.0.0.1/api/session/uploadFileBinary${url.search}`, init), view.peer);
          signal.throwIfAborted();
          return result;
        }
        if (url.pathname === '/bridge/view/heartbeat' || url.pathname === '/bridge/view/close') {
          requireThat(exact(value, []), 'Empty view request required');
          if (url.pathname.endsWith('/close')) await closeView(id);
          return json({ ok: true });
        }
        if (['/bridge/editor/draft/read', '/bridge/editor/draft/write', '/bridge/editor/draft/accept'].includes(url.pathname)) {
          const operation = url.pathname.slice(url.pathname.lastIndexOf('/') + 1);
          const keys = operation === 'read' ? ['sessionId'] : operation === 'accept' ? ['sessionId', 'version', 'revision']
            : ['sessionId', 'version', 'revision', 'text', 'imageIds', 'documentIds', 'hasSelections'];
          requireThat(exact(value, keys), 'Invalid editor draft request'); scoped(view, value.sessionId);
          const signal = AbortSignal.any([request.signal, view.lifetime.signal]);
          if (operation === 'read') return json(await editorDrafts.read(value.sessionId, signal));
          requireThat(textDraftUuid(value.version) && (value.revision === '' || textDraftUuid(value.revision)), 'Invalid editor draft version');
          if (operation === 'accept') {
            try { await flushLiveSessionLog({ sessions: host.sessions }, value.sessionId as SessionId, signal); }
            catch { throw new TextDraftError('DRAFT_STORAGE'); }
            return json(await editorDrafts.accept({ sessionId: value.sessionId, version: value.version, revision: value.revision }, signal));
          }
          if (typeof value.text === 'string' && value.text.length > TEXT_DRAFT_LIMITS.characters) throw new TextDraftError('DRAFT_LIMIT');
          requireThat(textDraftFields(value) && textDraftUuid(value.revision), 'Invalid editor draft fields');
          return json(await editorDrafts.write({ sessionId: value.sessionId, version: value.version, revision: value.revision,
            text: value.text, imageIds: value.imageIds, documentIds: value.documentIds, hasSelections: value.hasSelections }, signal));
        }
        if (url.pathname === '/bridge/session/archived' || url.pathname === '/bridge/session/archive') {
          const archive = url.pathname.endsWith('/archive');
          requireThat(exact(value, archive ? ['sessionId'] : []), 'Invalid archive request');
          if (archive) {
            scoped(view, value.sessionId);
            if (admissions.has(value.sessionId)) return json({ error: '会话仍在处理请求。' }, 409);
            let finish!: () => void;
            const admission = { requestId: `archive-${value.sessionId}`, done: new Promise<void>(resolve => { finish = resolve; }) };
            admissions.set(value.sessionId, admission);
            try {
              await host.workspaceRegistry.archiveSession(value.sessionId as SessionId);
              try { await editorDrafts.remove(value.sessionId); }
              catch { return json({ code: 'DRAFT_STORAGE', error: '会话已归档，但本机草稿未能清理，请重试。' }, 500); }
            }
            catch (error) { return json({ error: '会话未能归档。' }, error instanceof WorkspaceActiveSessionError ? 409 : 500); }
            finally { if (admissions.get(value.sessionId) === admission) admissions.delete(value.sessionId); finish(); }
          }
          return json({ sessionIds: host.workspaceRegistry.archivedSessionIds.filter(sessionId => view.sessions.has(sessionId)) });
        }
        if (url.pathname === '/bridge/session/export-markdown') {
          requireThat(exact(value, ['sessionId', 'versions']), 'Invalid Markdown export request');
          scoped(view, value.sessionId);
          requireThat(Array.isArray(value.versions) && value.versions.length <= 500 && value.versions.every(pair => Array.isArray(pair)
            && pair.length === 2 && pair.every(n => Number.isSafeInteger(n) && n >= 0)), 'Invalid answer versions');
          const signal = AbortSignal.any([request.signal, view.lifetime.signal]);
          const { conversationText } = await import('../client/conversation-export.js');
          using observed = await host.sessionQuery.observeSession(value.sessionId as SessionId, { signal, projectionMode: 'none' });
          signal.throwIfAborted();
          const versions = new Map(value.versions as [number, number][]);
          const markdown = renderExportText(options.locale ?? 'zh-CN', () => conversationText(observed.events, versions));
          return new Response(markdown, {
            headers: { 'content-type': 'text/markdown;charset=utf-8', 'cache-control': 'no-store' } });
        }
        if (url.pathname === '/bridge/session/export-log') {
          requireThat(exact(value, ['sessionId']), 'Invalid session export request');
          scoped(view, value.sessionId);
          const signal = AbortSignal.any([request.signal, view.lifetime.signal]);
          signal.throwIfAborted();
          try {
            // Official durability barrier and canonical serializer. No Agent
            // activation, arbitrary path, attachment traversal or second store.
            await flushLiveSessionLog({ sessions: host.sessions }, value.sessionId as SessionId, signal);
            const text = await readSessionLogText(host.sessionPersistence, value.sessionId as SessionId, signal);
            signal.throwIfAborted();
            if (text === undefined) return json({ error: '会话记录不存在。' }, 404);
            return new Response(diagnosticLog(text), { headers: { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store' } });
          } catch {
            signal.throwIfAborted();
            return json({ error: '会话日志未能完整读取，请重试。' }, 500);
          }
        }
        if (url.pathname === '/bridge/session/file' || url.pathname === '/bridge/session/file-preview') {
          requireThat(exact(value, ['sessionId', 'attachmentId', 'name']), 'Invalid file request');
          scoped(view, value.sessionId);
          const signal = AbortSignal.any([request.signal, view.lifetime.signal]);
          const material = await host.sessionQuery.readSession(value.sessionId as SessionId);
          signal.throwIfAborted();
          const file = sessionFilesWithStoppedHistory(material.events).find(file => file.attachmentId === value.attachmentId && file.name === value.name);
          requireThat(file && file.bytes <= FILE_LIMITS.bytes, 'File is outside this session material');
          if (url.pathname === '/bridge/session/file-preview') {
            if (!supportsTextPreview(file.name)) return json({error: '此格式暂不支持预览，请保存原文件后用本机应用打开。'}, 415);
            try {
              const result = await fileCodec({operation: 'source', name: file.name, data: await attachmentBytes(host, file, signal)}, signal);
              signal.throwIfAborted();
              requireThat('text' in result && result.text.length <= FILE_LIMITS.extractedCharacters && !result.text.includes('\0'), 'Invalid text source');
              return json({text: result.text, status: result.text.trim() ? 'extracted' : 'no-text'});
            } catch {
              signal.throwIfAborted();
              return json({ error: '文件暂时无法预览，可保存原文件查看。' }, 422);
            }
          }
          const iterator = host.attachments.readFileStream(file, signal)[Symbol.asyncIterator](); let bytes = 0;
          const source = new ReadableStream<Uint8Array>({ async pull(controller) {
            try { signal.throwIfAborted(); const next = await iterator.next(); signal.throwIfAborted();
              if (next.done) { if (bytes !== file.bytes) throw new Error('Incomplete file'); controller.close(); }
              else { bytes += next.value.byteLength; if (bytes > file.bytes) throw new Error('File size changed'); controller.enqueue(next.value); }
            } catch (error) { controller.error(error); await iterator.return?.(); }
          }, async cancel() { await iterator.return?.(); } });
          const format = fileFormat(file.name);
          return new Response(source, { headers: { 'content-type': format ? FILE_MEDIA[format] : 'application/octet-stream', 'cache-control': 'no-store' } });
        }
        if (url.pathname === '/bridge/question/edit') {
          requireThat(exact(value, ['sessionId', 'intent', 'selectionKey', 'conversationStamp'], ['sessionId', 'intent'])
            && (value.conversationStamp === undefined || conversationViewStamp(value.conversationStamp)), 'Invalid edit request');
          scoped(view, value.sessionId); const intent = editQuestionIntent(value.intent);
          requireThat(intent, 'Invalid edit intent');
          const control = new AbortController();
          const signal = AbortSignal.any([request.signal, view.lifetime.signal, control.signal]);
          let expected: { sessionId: string; version: number } | undefined;
          if (options.browser && view.surfaceId) {
            if (value.conversationStamp !== undefined) {
              const selected = await options.browser.readConversationView(view.surfaceId, signal);
              requireThat(selected.sessionId === value.sessionId && selected.stamp === value.conversationStamp, 'Edit conversation changed');
            }
            requireThat(identifier(value.selectionKey), 'Invalid browser selection');
            const state = await options.browser.state(view.surfaceId, signal);
            if (state.sessionId !== value.sessionId || state.selectionKey !== value.selectionKey) throw new Refusal(409, '页面已切换，请在当前对话重新编辑。');
            expected = { sessionId: state.sessionId, version: state.version };
          }
          if (admissions.has(value.sessionId)) throw new Refusal(409, '当前操作尚未结束，请稍后重试。');
          let finish!: () => void;
          const admission = { requestId: `edit-${intent.actionId}`, done: new Promise<void>(resolve => { finish = resolve; }), cancel: () => control.abort() };
          admissions.set(value.sessionId, admission);
          try {
            let opened = false;
            let preparedChild: SessionId | undefined;
            let sessionId: SessionId;
            try { sessionId = await editQuestion(host, value.sessionId as SessionId, intent, signal,
              expected && options.browser && view.surfaceId ? async (childId,active) => {
                preparedChild=childId;view.sessions.add(childId);
                const state=await options.browser!.openBranch(view.surfaceId!,childId,value.selectionKey as string,active,expected!);
                if(state.sessionId!==childId||!state.selectionKey)throw new NativeChannelError('stale-document');
                if (value.conversationStamp !== undefined) {
                  const selected = await options.browser!.selectConversationView(view.surfaceId!, childId, value.conversationStamp as string, active);
                  await options.browser!.bindConversationRequest(view.surfaceId!, childId, intent.actionId, selected.stamp, view.id, active);
                } else await options.browser!.bindPrompt(view.surfaceId,childId,intent.actionId,state.selectionKey,false,
                  {id:view.id,signal:view.lifetime.signal},[],active);
                opened=true;return 'current';
              } : undefined);
            } finally {
              if(preparedChild){const agent=host.agents.get(preparedChild);
                if(!agent||!hasAcceptedPrompt(agent,intent.actionId))await options.browser?.endBrowserNavigation(preparedChild,intent.actionId).catch(()=>{});}
            }
            view.sessions.add(sessionId);
            if (expected && options.browser && view.surfaceId) {
              try { if(!opened){await options.browser.openHistory(view.surfaceId, sessionId, value.selectionKey as string, signal, expected); opened = true;} }
              catch { /* The saved branch remains available; never retarget a navigation or retry this CAS. */ }
            }
            return json({ sessionId, opened });
          } catch {
            return json({ error: '更新未能确认，请重试；已建立的分支会保留在历史中。' }, 409);
          } finally { if (admissions.get(value.sessionId) === admission) admissions.delete(value.sessionId); finish(); }
        }
        if (url.pathname === '/bridge/history/search') {
          requireThat(exact(value, ['query']) && typeof value.query === 'string' && value.query.trim().length > 0
            && value.query.length <= 256 && !value.query.includes('\0'), 'Invalid conversation search');
          const signal = AbortSignal.any([request.signal, view.lifetime.signal, AbortSignal.timeout(12_000)]);
          const result = await searchConversationHistory(host, value.query as string, signal);
          signal.throwIfAborted();
          if (view.surfaceId !== undefined && !options.browser?.hasSurface(view.surfaceId)) throw new Refusal(410, 'Assistant native surface expired');
          for (const item of result.items) view.sessions.add(item.sessionId);
          return json(result);
        }
        if (url.pathname === '/bridge/answer/retry') {
          requireThat(exact(value, ['sessionId', 'intent']), 'Invalid retry request');
          scoped(view, value.sessionId); const intent = regenerationIntent(value.intent);
          requireThat(intent, 'Invalid retry intent');
          if (admissions.has(value.sessionId)) return json({ kind: 'error', text: '当前操作尚未结束，请稍后重试。' }, 409);
          const control = new AbortController();
          let finish!: () => void;
          const admission = { requestId: `retry-${intent.actionId}`, done: new Promise<void>(resolve => { finish = resolve; }), cancel: () => control.abort() };
          admissions.set(value.sessionId, admission);
          try {
            const result = await executeRegeneration(host, value.sessionId as SessionId, intent, AbortSignal.any([request.signal, view.lifetime.signal, control.signal]));
            return json(result, result.kind === 'success' ? 200 : 409);
          } finally { if (admissions.get(value.sessionId) === admission) admissions.delete(value.sessionId); finish(); }
        }
        if (url.pathname === '/bridge/answer/continue-pending') {
          requireThat(exact(value, ['sessionId', 'intent']), 'Invalid pending continuation request');
          scoped(view, value.sessionId); const intent = pendingContinuationIntent(value.intent);
          requireThat(intent, 'Invalid pending continuation intent');
          if (admissions.has(value.sessionId)) return json({kind: 'error', text: '当前操作尚未结束，请稍后重试。'}, 409);
          const control = new AbortController();
          const signal = AbortSignal.any([request.signal, view.lifetime.signal, control.signal]);
          let finish!: () => void;
          const admission = {requestId: intent.actionId, done: new Promise<void>(resolve => {finish = resolve;}), cancel: () => control.abort()};
          admissions.set(value.sessionId, admission);
          try {
            signal.throwIfAborted();
            const result = await executePendingContinuation(host, value.sessionId as SessionId, intent, signal);
            return json(result, result.kind === 'success' ? 200 : 409);
          } finally {if (admissions.get(value.sessionId) === admission) admissions.delete(value.sessionId); finish();}
        }
        if (url.pathname === '/bridge/browser/image-draft-removals') {
          requireThat(exact(value, ['sessionId', 'regionIds']) && Array.isArray(value.regionIds)
            && value.regionIds.length <= IMAGE_INPUT_LIMITS.maxImagesPerMessage && value.regionIds.every(identifier), 'Invalid draft reconciliation');
          scoped(view, value.sessionId);
          return json({ removedRegionIds: await captureRemovals.removed(value.sessionId as string, value.regionIds as string[]) });
        }
        if (url.pathname.startsWith('/bridge/browser/regions/')) {
          const command = url.pathname.slice('/bridge/browser/regions/'.length);
          requireThat(['start', 'status', 'read', 'remove', 'seal', 'end'].includes(command), 'Unknown region operation');
          requireThat(exact(value, command === 'start' ? ['sessionId','selectionKey','maxRegions', ...object(value) && Object.hasOwn(value,'gesture') ? ['gesture'] : []]
            : command === 'read' || command === 'remove' ? ['sessionId','captureId','regionId'] : ['sessionId','captureId']), 'Invalid region operation');
          scoped(view, value.sessionId);
          if (!view.surfaceId || !options.browser) throw new Refusal(403, 'Browser is not connected');
          const signal = AbortSignal.any([request.signal, view.lifetime.signal]);
          if (command === 'start') {
            requireThat(identifier(value.selectionKey) && Number.isSafeInteger(value.maxRegions) && Number(value.maxRegions) > 0 && Number(value.maxRegions) <= IMAGE_INPUT_LIMITS.maxImagesPerMessage, 'Invalid region budget');
            if (view.openingPicker) throw new Refusal(409, 'A region selector is already opening');
            view.openingPicker = true;
            try {
              if (view.picker) {
                const old = view.picker;
                if (!old.closed && (await old.status(signal)).state !== 'canceled') throw new Refusal(409, 'A region selector is already active');
                // Failed cleanup is not an eternal admission lock. Native still
                // refuses a genuinely live capture; this handle cannot be reused.
                await old.dispose().catch(() => {}); if (view.picker === old) view.picker = undefined;
              }
              const picker = await options.browser.beginRegions(view.surfaceId, value.sessionId as string, value.selectionKey as string, Number(value.maxRegions), signal, value.gesture as import('../browser/session-contract.ts').BrowserViewGesture | undefined);
              if (signal.aborted) { await picker.dispose(); signal.throwIfAborted(); }
              view.picker = picker; return json({ captureId: picker.id });
            } finally { view.openingPicker = false; }
          }
          requireThat(identifier(value.captureId), 'Invalid region selector');
          const picker = view.picker;
          if (!picker || picker.id !== value.captureId || picker.sessionId !== value.sessionId) throw new Refusal(409, 'Region selector is no longer active');
          if (command === 'end') { const removedRegionIds = await picker.dispose(); await captureRemovals.record(picker.sessionId, removedRegionIds); if (view.picker === picker) view.picker = undefined; return json({ ok: true, removedRegionIds }); }
          if (command === 'seal') { await picker.seal(signal); return json({ ok: true }); }
          if (command === 'status') {
            const state = await picker.status(signal);
            await captureRemovals.record(picker.sessionId, state.removedRegionIds);
            return json({ captureId: picker.id, state: state.state, finished: state.finished, removedRegionIds: state.removedRegionIds, ...state.reason ? { reason: state.reason } : {},
              regions: state.regions.map(({ id, state, reason }) => ({ id, state, ...reason ? { reason } : {} })) });
          }
          requireThat(identifier(value.regionId), 'Invalid region');
          if (command === 'remove') { await picker.remove(value.regionId, signal); await captureRemovals.record(picker.sessionId, [value.regionId as string]); return json({ ok: true }); }
          const capture = await picker.read(value.regionId, signal); signal.throwIfAborted();
          return new Response(new Uint8Array(capture.data), { headers: { 'content-type': 'image/png', 'cache-control': 'no-store',
            'x-aegis-capture-title': encodeURIComponent(capture.manifest.document.title), 'x-aegis-captured-at': capture.manifest.capturedAt } });
        }
        if (url.pathname === '/bridge/browser/workspace-link') {
          requireThat(exact(value, ['sessionId', 'stamp', 'url', 'newTab'], ['sessionId', 'stamp', 'url']) &&
            (value.newTab === undefined || value.newTab === true) && options.browser && view.surfaceId, 'Invalid workspace link');
          scoped(view, value.sessionId);
          requireThat(conversationViewStamp(value.stamp) && typeof value.url === 'string', 'Invalid workspace link');
          await options.browser.showWorkspaceLink(view.surfaceId, value.sessionId as string, value.stamp as string, value.url,
            AbortSignal.any([request.signal, view.lifetime.signal]), value.newTab === true);
          return json({ok: true});
        }
        if (url.pathname === '/bridge/browser/workspace-preview') {
          requireThat(exact(value, ['sessionId', 'stamp', 'query']) && options.browser && view.surfaceId, 'Invalid workspace preview');
          scoped(view, value.sessionId);
          requireThat(conversationViewStamp(value.stamp) && validWorkspacePreviewQuery(value.query), 'Invalid workspace preview');
          return json(await options.browser.workspacePreview(view.surfaceId, value.sessionId as string,
            value.stamp as string, value.query, AbortSignal.any([request.signal, view.lifetime.signal])));
        }
        if (['/bridge/browser/state', '/bridge/browser/share', '/bridge/browser/new', '/bridge/browser/history', '/bridge/browser/link', '/bridge/browser/selection', '/bridge/browser/selection-ack', '/bridge/browser/capture', '/bridge/browser/linked-sources'].includes(url.pathname)) {
          const command = url.pathname.slice('/bridge/browser/'.length);
          const referenceView=command==='linked-sources'&&object(value)&&Object.hasOwn(value,'viewStamp');
          requireThat(exact(value, command === 'state' ? []
            : referenceView?['sessionId','viewStamp']
            : command === 'share' ? ['sessionId', 'tabId', 'enabled', 'selectionKey', ...object(value) && Object.hasOwn(value, 'sourceSelectionId') ? ['sourceSelectionId'] : [], ...object(value) && Object.hasOwn(value,'gesture') ? ['gesture'] : []]
              : command === 'capture' ? ['sessionId','selectionKey', ...object(value) && Object.hasOwn(value,'gesture') ? ['gesture'] : []]
              : command === 'link' ? ['sessionId', 'url', 'selectionKey']
                : command === 'history' && object(value) && Object.hasOwn(value, 'fromSharedOffer')
                  ? ['sessionId', 'selectionKey', 'fromSharedOffer']
                : command === 'selection-ack' || command === 'selection' && object(value) && Object.hasOwn(value, 'intentId') ? ['sessionId', 'selectionKey', 'intentId'] : ['sessionId', 'selectionKey']), 'Invalid browser context command');
          if (['share', 'history', 'link', 'new', 'selection', 'selection-ack', 'capture', 'linked-sources'].includes(command)) {
            scoped(view, value.sessionId);
            requireThat(referenceView?conversationViewStamp(value.viewStamp):identifier(value.selectionKey), 'Invalid browser selection');
          }
          if (command === 'share') requireThat(identifier(value.tabId) && typeof value.enabled === 'boolean', 'Invalid sharing intent');
          if (Object.hasOwn(value, 'sourceSelectionId')) requireThat(identifier(value.sourceSelectionId) && value.enabled === true, 'Invalid source quote');
          if (Object.hasOwn(value, 'intentId')) requireThat(identifier(value.intentId), 'Invalid quote intent');
          const link = command === 'link' ? normalizeBrowserLink(value.url) : undefined;
          if (command === 'link') requireThat(link !== undefined, 'Invalid browser link');
          if (view.surfaceId === undefined || options.browser === undefined) {
            if (command !== 'state') throw new Refusal(403, 'Browser context is not connected');
            return json({ status: 'unavailable', enabled: false, document: null });
          }
          const signal = AbortSignal.any([request.signal, view.lifetime.signal]);
          if (command === 'linked-sources') {
            return json(await options.browser.linkedReadChoices(view.surfaceId, value.sessionId as string, referenceView?undefined:value.selectionKey as string, signal,referenceView?value.viewStamp as string:undefined));
          }
          if (command === 'capture') {
            const capture = await options.browser.captureRegion(view.surfaceId, value.sessionId as string, value.selectionKey as string, signal, value.gesture as import('../browser/session-contract.ts').BrowserViewGesture | undefined);
            signal.throwIfAborted();
            return new Response(new Uint8Array(capture.data), { headers: { 'content-type': 'image/png', 'cache-control': 'no-store',
              'x-aegis-capture-title': encodeURIComponent(capture.manifest.document.title), 'x-aegis-captured-at': capture.manifest.capturedAt } });
          }
          if (command === 'selection') return json(await options.browser.captureSelection(view.surfaceId, value.sessionId as string, value.selectionKey as string, signal, value.intentId as string | undefined));
          if (command === 'selection-ack') {
            await options.browser.acknowledgeSelection(view.surfaceId, value.sessionId as string, value.selectionKey as string, value.intentId as string, signal);
            return json({ ok: true });
          }
          if (command === 'history') {
            if (Object.hasOwn(value, 'fromSharedOffer')) requireThat(value.fromSharedOffer === true, 'Invalid shared conversation intent');
            await options.browser.openHistory(view.surfaceId, value.sessionId as string, value.selectionKey as string, signal,
              undefined, value.fromSharedOffer === true);
            return json({ ok: true });
          }
          if (command === 'link') {
            await options.browser.openLink(view.surfaceId, value.sessionId as string, link!, value.selectionKey as string, signal);
            return json({ ok: true });
          }
          const state = command === 'share' ? await options.browser.share(view.surfaceId, value.sessionId as string, value.tabId as string,
            value.enabled as boolean, value.selectionKey as string, signal, value.sourceSelectionId as string | undefined, value.gesture as import('../browser/session-contract.ts').BrowserViewGesture | undefined)
            : command === 'new' ? await options.browser.newConversation(view.surfaceId, value.sessionId as string, value.selectionKey as string, signal)
              : await options.browser.state(view.surfaceId, signal);
          registerBrowserSessions(view, state);
          return json(browserSurfaceWire(state, view.compactBrowserState));
        }
        if (url.pathname.startsWith('/bridge/api/')) return await unary(request, view, url.pathname.slice('/bridge/api/'.length), value);
        if (url.pathname === '/bridge/stream/open') return open(request, view, value);
        if (url.pathname === '/bridge/stream/read') return await readStreams(request, view, value);
        if (url.pathname === '/bridge/stream/cancel') {
          requireThat(exact(value, ['id']) && identifier(value.id), 'Invalid stream cancellation');
          const stream = view.streams.get(value.id);
          if (stream) void stream.close().catch(() => {});
          else {
            // A network error can discard the open receipt before the request finishes arriving.
            const now = Date.now();
            const cancelled = view.earlyStreamCancels;
            for (const [streamId, expiry] of cancelled) if (expiry <= now) cancelled.delete(streamId);
            cancelled.set(value.id, now + STREAM_ADMISSION_MS);
            if (cancelled.size > 2 * STREAM_LIMIT) cancelled.delete(cancelled.keys().next().value!);
          }
          return json({ ok: true });
        }
        if (url.pathname === '/bridge/stream/uplink') {
          requireThat(exact(value, ['id', 'value']) && identifier(value.id), 'Invalid stream uplink');
          const stream = view.streams.get(value.id);
          if (!stream?.uplink) throw new Refusal(404, 'Stream uplink unavailable');
          stream.renew();
          stream.uplink.push(value.value); return json({ ok: true });
        }
        return json({ error: 'Unknown assistant carrier route' }, 404);
      } catch (error) {
        if (error instanceof TextDraftError) return json({ code: error.code, error: error.message }, error.status);
        if (new URL(request.url).pathname.startsWith('/bridge/browser/regions/')) {
          const nativeCodes = ['canceled', 'timeout', 'stale-document', 'scope-mismatch', 'viewport-changed', 'capture-too-large', 'protocol-error'];
          const code = error instanceof NativeChannelError && nativeCodes.includes(error.code) ? error.code
            : error instanceof Refusal && error.message === 'Region selector is no longer active' ? 'selector-ended'
              : error instanceof Refusal && error.message === 'A region selector is already active' ? 'selector-active'
                : error instanceof Refusal && error.status === 400 ? 'protocol-error' : 'unavailable';
          return json({ code, error: '截图操作未能完成。' }, error instanceof Refusal ? error.status : code === 'unavailable' ? 503 : 409);
        }
        if (error instanceof NativeChannelError && error.code === 'canceled' && new URL(request.url).pathname === '/bridge/browser/capture') {
          return json({ code: 'canceled', error: '截图已取消。' }, 409);
        }
        if (error instanceof NativeChannelError && new URL(request.url).pathname === '/bridge/browser/capture') {
          const code = ['viewport-changed', 'stale-document', 'scope-mismatch', 'timeout', 'capture-too-large', 'unsupported-page'].includes(error.code)
            ? error.code : 'unavailable';
          return json({ code, error: '截图未能完成。' }, ['viewport-changed', 'stale-document', 'scope-mismatch'].includes(code) ? 409 : 503);
        }
        if (error instanceof NativeChannelError && ['no-selection', 'selection-too-large'].includes(error.code)) return json({ error: error.code === 'no-selection'
          ? '未取得选中文字，请在网页正文中重新选择，并从右键菜单“问问 AI 助手”添加。暂不支持输入框或内嵌页面。'
          : '选中文字过长，请缩小到 8,000 字符以内。', code: error.code }, 409);
        if (error instanceof NativeChannelError && new URL(request.url).pathname === '/bridge/browser/conversation-view')
          return json({error: ['stale-document', 'scope-mismatch'].includes(error.code)
            ? '对话连接已变化，请重新读取后再试。' : '对话连接暂时不可用，请重试。'},
          ['stale-document', 'scope-mismatch'].includes(error.code) ? 409 : 503);
        if (error instanceof NativeChannelError) return json({ error: ['stale-document', 'scope-mismatch'].includes(error.code)
          ? sendRefusals['send.tabChanged'] : sendRefusals['send.tabUnavailable'] }, ['stale-document', 'scope-mismatch'].includes(error.code) ? 409 : 503);
        return json({ error: error instanceof Refusal ? error.message : 'Assistant carrier request failed' }, error instanceof Refusal ? error.status : 500);
      }
    },
    async dispose() { disposed = true; modelMetadata.dispose(); removeApprovalResponder?.(); removeSurfaceListener?.(); await Promise.allSettled([...views.keys()].map(closeView)); await Promise.allSettled([...closingViews]); },
  };
}
