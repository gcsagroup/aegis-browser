/** Product error presentation only. Never retain provider text, bodies, URLs or causes. */
import {PENDING_CONTINUATION_CANCELLED, PENDING_CONTINUATION_STOPPED} from '../pending-continuation.ts';
import {uiText} from '../ui-locale.ts';
const notices = {
  PENDING_CONTINUATION_CANCELLED: ['continuation', PENDING_CONTINUATION_CANCELLED],
  PENDING_CONTINUATION_STOPPED: ['continuation', PENDING_CONTINUATION_STOPPED],
  PENDING_CONTINUATION_REJECTED: ['continuation', '继续未能开始，请重试。'],
  STARTUP_FAILED: ['startup', '助手暂时未能启动，请关闭后重新打开侧栏。'],
  STARTUP_TIMEOUT: ['startup', '聊天页面初始化超时，请关闭后重新打开侧栏。'],
  STARTUP_CAPABILITY_REQUIRED: ['startup-capability', '请从浏览器的助手侧栏打开此页面。'],
  STARTUP_CONNECTION_EXPIRED: ['startup-bootstrap', '助手连接已失效，请关闭后重新打开侧栏。'],
  STARTUP_HTTP_FAILED: ['startup-bootstrap', '助手服务暂时不可用，请关闭后重新打开侧栏。'],
  STARTUP_BOOT_REQUEST_FAILED: ['startup-bootstrap', '助手连接未能建立，请检查连接后重新打开侧栏。'],
  STARTUP_BOOT_RESPONSE_INVALID: ['startup-bootstrap', '助手连接信息未能正确读取，请关闭后重新打开侧栏。'],
  STARTUP_RESOURCE_FAILED: ['startup-resources', '助手界面资源未能加载，请关闭后重新打开侧栏。'],
  STARTUP_VIEW_UNAVAILABLE: ['startup-transport', '助手连接暂时不可用，请关闭后重新打开侧栏。'],
  STARTUP_CLIENT_UNAVAILABLE: ['startup-client', '助手界面未能准备完成，请关闭后重新打开侧栏。'],
  STARTUP_PLUGIN_UNAVAILABLE: ['startup-client', '助手所需组件未能就绪，请关闭后重新打开侧栏。'],
  STARTUP_SESSION_UNAVAILABLE: ['startup-session', '对话暂时未能打开，请关闭后重新打开侧栏。'],
  MODEL_SELECTION_UNAVAILABLE: ['model-select', '模型设置暂时无法打开，请恢复连接后重试。'],
  MODEL_SELECTION_BUSY: ['model-select', '当前任务状态已变化，消息尚未发送；请等待或停止后重试，草稿已保留。'],
  MODEL_SELECTION_REJECTED: ['model-select', '这次模型设置未被接受，请检查所选模型、思考选项和访问权限后重试。'],
  MODEL_SELECTION_UNCONFIRMED: ['model-select', '模型选择尚未确认，消息尚未发送；请等待同步后重试，草稿已保留。'],
  REASONING_NOT_APPLIED: ['model-select', '思考强度未能应用，消息尚未发送；请检查连接或重新选择档位，草稿已保留。'],
  ARCHIVE_UNCONFIRMED: ['session-archive', '归档结果暂时无法确认，请先检查历史列表；若会话仍在运行，请停止后再重试。'],
} as const;

export type UiErrorCode = keyof typeof notices;
export type StartupErrorCode = Extract<UiErrorCode, `STARTUP_${string}`>;
export type UiErrorPhase = typeof notices[UiErrorCode][0];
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
  readonly remoteCode?: string;
  readonly httpStatus?: number;
  constructor(code: UiErrorCode, facts: { remoteCode?: string; httpStatus?: number } = {}) {
    const known = Object.hasOwn(notices, code) ? code : 'STARTUP_FAILED';
    super(notices[known][1]); this.name = 'AssistantUiError'; this.code = known; this.phase = notices[known][0];
    if (facts.remoteCode && remoteCodes.has(facts.remoteCode)) this.remoteCode = facts.remoteCode;
    if (Number.isInteger(facts.httpStatus) && facts.httpStatus! >= 100 && facts.httpStatus! <= 599) this.httpStatus = facts.httpStatus;
  }
}

/** Reportable fixed identifiers only; never format an original provider/transport Error. */
export function formatUiError(error: AssistantUiError): string {
  const safe = new AssistantUiError(error.code, error);
  return uiText('{0}（错误码：{1}{2}）', {'0': uiText(safe.message), '1': safe.code,
    '2': safe.httpStatus === undefined ? '' : uiText('；HTTP {0}', {'0': safe.httpStatus})});
}

export function startupFailure(error: unknown, fallback: StartupErrorCode = 'STARTUP_FAILED'): AssistantUiError {
  // Recreate the fixed message even if somebody changed an existing Error.message.
  try {
    if (error instanceof AssistantUiError && Object.hasOwn(notices, error.code) && error.code.startsWith('STARTUP_')) return new AssistantUiError(error.code, error);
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
        return {message: uiText('暂时无法确认这个模型的图片能力，请检查连接后重试；草稿已保留。')};
      if (details.reason === 'MODEL_DOES_NOT_SUPPORT_IMAGES' || details.reason === 'LOCAL_VISION_DISABLED')
        return {message: uiText('当前模型不支持图片。请换用支持图片的模型，或在设置中开启本地视觉辅助；草稿已保留。'), settings: true};
      if (details.reason === 'LOCAL_VISION_UNAVAILABLE')
        return {message: uiText('本地视觉辅助暂不可用，请在设置中检查安装状态，或换用支持图片的模型；草稿已保留。'), settings: true};
      if (details.reason === 'LOCAL_VISION_FAILED')
        return {message: uiText('本地视觉辅助未能读取图片，请重试或换用支持图片的模型；草稿已保留。'), settings: true};
      if (details.reason === 'LOCAL_VISION_RUNTIME_MISSING')
        return {message: uiText('本地视觉运行组件不完整，请更新 Aegis，或换用支持图片的模型；草稿已保留。'), settings: true};
    }
  } catch { /* Untrusted accessors cannot replace the caller's safe fallback. */ }
}
export function knownSubmissionRefusal(error: unknown): string | undefined {return imageInputRefusal(error)?.message;}
