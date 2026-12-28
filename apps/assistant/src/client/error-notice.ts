/** Product error presentation only. Never retain provider text, bodies, URLs or causes. */
import {uiText} from '../ui-locale.ts';
const notices = {
  PENDING_CONTINUATION_CANCELLED: ['continuation', 'continuation.cancelled'],
  PENDING_CONTINUATION_STOPPED: ['continuation', 'continuation.stopped'],
  PENDING_CONTINUATION_REJECTED: ['continuation', 'continuation.rejected'],
  STARTUP_FAILED: ['startup', 'startup.failed'],
  STARTUP_TIMEOUT: ['startup', 'startup.timeout'],
  STARTUP_CAPABILITY_REQUIRED: ['startup-capability', 'startup.capabilityRequired'],
  STARTUP_CONNECTION_EXPIRED: ['startup-bootstrap', 'startup.expired'],
  STARTUP_HTTP_FAILED: ['startup-bootstrap', 'startup.httpFailed'],
  STARTUP_BOOT_REQUEST_FAILED: ['startup-bootstrap', 'startup.requestFailed'],
  STARTUP_BOOT_RESPONSE_INVALID: ['startup-bootstrap', 'startup.invalidResponse'],
  STARTUP_RESOURCE_FAILED: ['startup-resources', 'startup.resourceFailed'],
  STARTUP_VIEW_UNAVAILABLE: ['startup-transport', 'startup.viewUnavailable'],
  STARTUP_CLIENT_UNAVAILABLE: ['startup-client', 'startup.clientUnavailable'],
  STARTUP_PLUGIN_UNAVAILABLE: ['startup-client', 'startup.pluginUnavailable'],
  STARTUP_SESSION_UNAVAILABLE: ['startup-session', 'startup.sessionUnavailable'],
  MODEL_SELECTION_UNAVAILABLE: ['model-select', 'model.selectionFailure'],
  MODEL_SELECTION_BUSY: ['model-select', 'model.selectionBusy'],
  MODEL_SELECTION_REJECTED: ['model-select', 'model.selectionRejected'],
  MODEL_SELECTION_UNCONFIRMED: ['model-select', 'model.selectionUnconfirmed'],
  REASONING_NOT_APPLIED: ['model-select', 'model.reasoningNotApplied'],
  WORKSPACE_PREPARATION_CHANGED: ['send-prepare', 'chat.connectionChanged'],
  WORKSPACE_PREPARATION_UNAVAILABLE: ['send-prepare', 'workspace.requestUnavailable'],
  WORKSPACE_PREPARATION_UNCONFIRMED: ['send-prepare', 'workspace.requestUnconfirmed'],
  ARCHIVE_UNCONFIRMED: ['session-archive', 'chat.archiveUnconfirmed'],
} as const;

export type UiErrorCode = keyof typeof notices;
export type StartupErrorCode = Extract<UiErrorCode, `STARTUP_${string}`>;
export type UiErrorPhase = typeof notices[UiErrorCode][0];
const noticesByCode = new Map(Object.entries(notices));
const remoteCodes = new Set(['gateway/internal', 'gateway/bad-request', 'gateway/forbidden', 'gateway/cancelled',
  'session/agent-busy', 'session/model-unavailable', 'session/not-found']);
const modelRefusals = new Set(['session/model-unavailable', 'gateway/bad-request', 'gateway/forbidden']);
function remoteCode(error: unknown): string | undefined {
  try {
    const value = error && typeof error === 'object' && 'code' in error ? error.code : undefined;
    return typeof value === 'string' && remoteCodes.has(value) ? value : undefined;
  } catch { return; }
}

/** Safe structured facts survive for diagnostics; the original Error stays with its owner. */
export class AssistantUiError extends Error {
  readonly code: UiErrorCode;
  readonly phase: UiErrorPhase;
  get localizedMessage(): string { return uiText((noticesByCode.get(this.code) ?? notices.STARTUP_FAILED)[1]); }
  readonly remoteCode?: string;
  readonly httpStatus?: number;
  constructor(code: UiErrorCode, facts: { remoteCode?: string; httpStatus?: number } = {}) {
    const notice = noticesByCode.get(code);
    const [phase, message] = notice ?? notices.STARTUP_FAILED;
    // 保留原错误的消息契约，显示时只按错误码取对应语言。
    super(uiText(message, {}, 'zh-CN')); this.name = 'AssistantUiError';
    this.code = notice ? code : 'STARTUP_FAILED'; this.phase = phase;
    if (facts.remoteCode && remoteCodes.has(facts.remoteCode)) this.remoteCode = facts.remoteCode;
    const status = facts.httpStatus;
    if (typeof status === 'number' && Number.isInteger(status) && status >= 100 && status <= 599) this.httpStatus = status;
  }
}

/** Reportable fixed identifiers only; never format an original provider/transport Error. */
export function formatUiError(error: AssistantUiError): string {
  const safe = new AssistantUiError(error.code, error);
  return uiText('error.withCode', {'0': safe.localizedMessage, '1': safe.code,
    '2': safe.httpStatus === undefined ? '' : uiText('error.httpStatus', {'0': safe.httpStatus})});
}

export function startupFailure(error: unknown, fallback: StartupErrorCode = 'STARTUP_FAILED'): AssistantUiError {
  // Recreate the fixed message even if somebody changed an existing Error.message.
  try {
    if (error instanceof AssistantUiError && noticesByCode.has(error.code) && error.code.startsWith('STARTUP_')) return new AssistantUiError(error.code, error);
  } catch { /* Untrusted error accessors must not break the safe fallback. */ }
  return new AssistantUiError(fallback, { remoteCode: remoteCode(error) });
}
export function modelSelectionFailure(error: unknown, submitted: boolean): AssistantUiError {
  const code = remoteCode(error);
  return new AssistantUiError(!submitted ? 'MODEL_SELECTION_UNAVAILABLE' : code === 'session/agent-busy' ? 'MODEL_SELECTION_BUSY'
    : code && modelRefusals.has(code) ? 'MODEL_SELECTION_REJECTED' : 'MODEL_SELECTION_UNCONFIRMED', { remoteCode: code });
}
export const archiveFailure = (error: unknown) => new AssistantUiError('ARCHIVE_UNCONFIRMED', { remoteCode: remoteCode(error) });


/** A formal admission refusal, not provider prose or an uncertain transport result. */
export function imageInputRefusal(error: unknown): {message: string; settings?: true} | undefined {
  try {
    if (!error || typeof error !== 'object' || Array.isArray(error)
      || !('code' in error) || error.code !== 'session/attachment-invalid') return;
    const details = 'details' in error ? error.details : undefined;
    if (details && typeof details === 'object' && !Array.isArray(details) && 'reason' in details) {
      if (details.reason === 'IMAGE_CAPABILITY_UNCONFIRMED')
        return {message: uiText('image.capabilityUnconfirmed')};
      if (details.reason === 'MODEL_DOES_NOT_SUPPORT_IMAGES' || details.reason === 'LOCAL_VISION_DISABLED')
        return {message: uiText('image.modelUnsupported'), settings: true};
      if (details.reason === 'LOCAL_VISION_UNAVAILABLE')
        return {message: uiText('image.localUnavailable'), settings: true};
      if (details.reason === 'LOCAL_VISION_FAILED')
        return {message: uiText('image.localReadFailed'), settings: true};
      if (details.reason === 'LOCAL_VISION_RUNTIME_MISSING')
        return {message: uiText('image.runtimeMissing'), settings: true};
    }
  } catch { /* Untrusted accessors cannot replace the caller's safe fallback. */ }
}
export function knownSubmissionRefusal(error: unknown): string | undefined {return imageInputRefusal(error)?.message;}
