// Fixed product refusals shared by the Host and the safe UI error boundary.
export const PENDING_CONTINUATION_CANCELLED = '上次继续请求已取消，请重新操作。';
export const PENDING_CONTINUATION_STOPPED = '继续已取消，待处理消息会保留。';

export interface PendingContinuationIntent {
  actionId: string;
  endedTurn: number;
  endSeq: number;
}
export interface PendingContinuationSource {
  kind: 'aegis-pending-continuation';
  ownerSessionId: string;
  actionId: string;
  commandId: string;
  parentTurn: number;
  parentEndSeq: number;
}
declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap { 'aegis-pending-continuation': PendingContinuationSource }
}
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const id = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{1,160}$/.test(value);
const sequence = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

export function pendingContinuationIntent(value: unknown): PendingContinuationIntent | undefined {
  if (!object(value) || Object.keys(value).length !== 3 || !sequence(value.endedTurn) || value.endedTurn < 1
    || !sequence(value.endSeq) || value.actionId !== `pending-${value.endedTurn}-${value.endSeq}`) return;
  return {actionId: value.actionId, endedTurn: value.endedTurn, endSeq: value.endSeq};
}
/** Host-created provenance only; neither this source nor the command grants browser access. */
export function pendingContinuationSource(value: unknown): PendingContinuationSource | undefined {
  if (!object(value) || Object.keys(value).length !== 6 || value.kind !== 'aegis-pending-continuation'
    || !id(value.ownerSessionId) || !id(value.commandId) || !sequence(value.parentTurn) || value.parentTurn < 1
    || !sequence(value.parentEndSeq) || value.actionId !== `pending-${value.parentTurn}-${value.parentEndSeq}`) return;
  return {kind: value.kind, ownerSessionId: value.ownerSessionId, actionId: value.actionId, commandId: value.commandId,
    parentTurn: value.parentTurn, parentEndSeq: value.parentEndSeq};
}
