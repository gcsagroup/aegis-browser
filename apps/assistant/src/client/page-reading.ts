export interface PageReadingDisplay {
  sourceId: string; documentId: string; title: string; url: string; capturedAt: string;
  offset: number; endOffset: number; contentVersion: string; scanTruncated: boolean; snippet: string;
  operation: 'find' | 'read'; matchCount: number;
}
/** Presentation of official tool metadata only; neither prose nor a live read grant. */
export function pageReadingDisplay(value: unknown): PageReadingDisplay | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const v = value as Record<string, unknown>;
  if (v.kind !== 'aegis-page-read.v1' || !['find', 'read'].includes(String(v.operation)) || typeof v.matchCount !== 'number'
    || !Number.isSafeInteger(v.matchCount) || v.matchCount < 0 || v.matchCount > 4 * 1024 * 1024 + 1
    || !['sourceId', 'documentId'].every(key => typeof v[key] === 'string' && !!v[key] && String(v[key]).length <= 256)
    || typeof v.title !== 'string' || v.title.length > 512 || typeof v.url !== 'string' || v.url.length > 4096
    || typeof v.capturedAt !== 'string' || !Number.isFinite(Date.parse(v.capturedAt)) || typeof v.contentVersion !== 'string' || !/^[a-f0-9]{64}$/.test(v.contentVersion)
    || typeof v.offset !== 'number' || !Number.isSafeInteger(v.offset) || v.offset < 0 || typeof v.endOffset !== 'number'
    || !Number.isSafeInteger(v.endOffset) || v.endOffset < v.offset || v.endOffset > 4 * 1024 * 1024
    || typeof v.scanTruncated !== 'boolean' || typeof v.snippet !== 'string' || Array.from(v.snippet).length > 240) return;
  try { const url = new URL(v.url); if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return; } catch { return; }
  return { sourceId: String(v.sourceId), documentId: String(v.documentId), title: v.title, url: v.url, capturedAt: v.capturedAt,
    offset: v.offset, endOffset: v.endOffset, contentVersion: v.contentVersion, scanTruncated: v.scanTruncated, snippet: v.snippet,
    operation: v.operation as 'find' | 'read', matchCount: v.matchCount };
}
