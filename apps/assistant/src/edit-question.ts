export interface EditOrigin {
  actionId: string; parentSessionId: string; parentMessageId: string; cut: number; childSessionId: string;
  browserContext?: unknown;
  /** Host-only provenance. Live authority still requires a fresh Native binding. */
  browserMode?: 'current';
}
declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap { 'aegis-edited-user': { kind: 'user'; rpcId: string; aegisEdit: EditOrigin } }
}
export function editOrigin(value: unknown): EditOrigin | undefined {
  if (!value || typeof value !== 'object' || !('aegisEdit' in value) || !value.aegisEdit || typeof value.aegisEdit !== 'object') return;
  const v = value.aegisEdit as Record<string, unknown>;
  if (!['actionId', 'parentSessionId', 'parentMessageId', 'childSessionId'].every(key => typeof v[key] === 'string' && /^[A-Za-z0-9_-]{1,160}$/.test(v[key] as string))
    || !Number.isSafeInteger(v.cut) || Number(v.cut) < -1
    || v.browserMode !== undefined && v.browserMode !== 'current') return;
  return v as unknown as EditOrigin;
}
