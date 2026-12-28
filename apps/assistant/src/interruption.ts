export interface InterruptionTarget { readonly turn: number; readonly startSeq: number }
export const INTERJECTION_REASON = 'aegis-user-interjection';
export const INTERJECTION_STALE = '回答状态已变化，本条消息尚未提交，请核对后重试。';
export const INTERJECTION_UNCONFIRMED = '未能确认原回答已停止，本条消息尚未提交，草稿已保留。';
export const INTERJECTION_CANCELLED = '已取消这次插话，本条消息尚未提交，草稿已保留。';
export function interruptionTarget(value: unknown): value is InterruptionTarget {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const row = value as Record<string, unknown>;
  return Object.keys(row).length === 2 && Number.isSafeInteger(row.turn) && Number(row.turn) > 0
    && Number.isSafeInteger(row.startSeq) && Number(row.startSeq) >= 0;
}
