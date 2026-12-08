export const NATIVE_CONVERSATION_VIEW_VERSION = 1;
/** Native routing facts only, never a document or browser-input permission. */
export interface NativeConversationView {
  readonly sessionId: string | null;
  readonly stamp: string;
}
export const conversationSessionIdentity = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9_-]{1,160}$/.test(value);
export const conversationViewStamp = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);

export function parseConversationView(value: unknown): NativeConversationView | undefined {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return;
  const row = value as Record<string, unknown>;
  if (Object.keys(row).length !== 2 || !Object.hasOwn(row, 'sessionId') || !Object.hasOwn(row, 'stamp')
    || row.sessionId !== null && !conversationSessionIdentity(row.sessionId) || !conversationViewStamp(row.stamp))
    return;
  return Object.freeze({sessionId: row.sessionId as string | null, stamp: row.stamp});
}
