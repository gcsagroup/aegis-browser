/** Positions refer to the original flattened native text, in UTF-8 bytes. */
export const MAX_PAGE_SCAN_BYTES = 4 * 1024 * 1024;
export const MAX_PAGE_EXCERPT_BYTES = 12_000;
export const MAX_PAGE_CONTEXT_BYTES = 1024;
export const NATIVE_PAGE_READ_VERSION = 4;
/** A selector in one snapshot, never an access grant. */
export interface BrowserPageReference {
  readonly documentId: string;
  readonly contentVersion: string;
  readonly offset: number;
  readonly sectionIndex?: number;
}
export interface BrowserPageQuery {
  readonly kind: 'find' | 'read' | 'outline';
  readonly offset: number;
  readonly text?: string;
  readonly headingsOnly?: boolean;
  readonly contentVersion?: string;
  readonly sectionIndex?: number;
}
export interface BrowserPageSection {
  readonly index: number;
  readonly start: number;
  readonly end: number | null;
  readonly availableEnd: number;
  readonly level: number | null;
  readonly title: string;
  readonly titleTruncated: boolean;
  readonly boundary: 'next-heading' | 'loaded-end' | 'unknown-heading' | 'scan-limit';
  /** A browser-verified fragment, or no confirmed deep target. Never a grant. */
  readonly anchor: { readonly fragment: string; readonly containingSection: boolean } | null;
}
export interface BrowserPageView {
  readonly contentVersion: string;
  readonly totalBytes: number;
  readonly scanTruncated: boolean;
  readonly offset: number;
  readonly endOffset: number;
  readonly nextOffset: number | null;
  readonly text: string;
  readonly matchCount: number;
  readonly matches: readonly { offset: number; text: string; heading: boolean; sectionIndex?: number }[];
  readonly sections: readonly BrowserPageSection[];
  /** Find-only locators in match-offset order, independent of the snippet page. */
  readonly headingPreviews?: readonly { readonly sectionIndex: number; readonly offset: number }[];
  readonly headingPreviewsTruncated?: boolean;
  readonly nextSectionIndex: number | null;
  /** This response's supported scope, not cumulative coverage or comprehension. */
  readonly status: 'complete' | 'partial' | 'truncated';
  readonly contextBefore?: { readonly offset: number; readonly endOffset: number; readonly text: string };
}
export interface BrowserPageReadRequest {
  readonly sessionId: string;
  readonly requestId: string;
  readonly sourceId: string;
  readonly documentId: string;
  readonly query: BrowserPageQuery;
  readonly signal: AbortSignal;
  /** Host-driven read of the exact task-created tab after the main frame is parsed. */
  readonly afterDOMContentLoaded?: true;
}
// Presentation of a native snapshot only. Never a new read or input grant.
export function pageReadMeta(value: BrowserPageReadResult, operation: 'find' | 'read') {
  const {sourceId, documentId, title, url, capturedAt, view} = value;
  return {kind: 'aegis-page-read.v1', operation, matchCount: view.matchCount,
    sourceId, documentId, title, url, capturedAt, offset: view.offset, endOffset: view.endOffset,
    contentVersion: view.contentVersion, scanTruncated: view.scanTruncated,
    snippet: Array.from(view.text || view.sections[0]?.title || view.matches[0]?.text || '').slice(0, 240).join('')};
}

export interface BrowserPageReadResult {
  readonly sourceId: string;
  readonly documentId: string;
  readonly title: string;
  readonly url: string;
  readonly capturedAt: string;
  readonly view: BrowserPageView;
}

const integer = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0;
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
// This validator runs both in the host and when the browser replays tool results.
const encoder = new TextEncoder();
const byteLength = (value: string) => encoder.encode(value).byteLength;
const text = (value: unknown, limit: number): value is string => typeof value === 'string'
  && value.length <= limit && value.isWellFormed() && byteLength(value) <= limit;

export function parseBrowserPageReference(value: unknown): BrowserPageReference {
  if (!object(value) || !text(value.documentId, 256) || !value.documentId
    || /[\u0000-\u001f]/.test(value.documentId) || typeof value.contentVersion !== 'string' || !/^[a-f0-9]{64}$/.test(value.contentVersion)
    || !integer(value.offset) || value.offset > MAX_PAGE_SCAN_BYTES
    || Object.keys(value).some(key => !['documentId', 'contentVersion', 'offset', 'sectionIndex'].includes(key))
    || Object.hasOwn(value, 'sectionIndex') && (!integer(value.sectionIndex) || value.sectionIndex >= 100_000)) {
    throw new Error('网页引用无效，请重新定位并使用工具返回的引用。');
  }
  return Object.freeze({ documentId: value.documentId, contentVersion: value.contentVersion, offset: value.offset,
    ...value.sectionIndex !== undefined ? { sectionIndex: value.sectionIndex as number } : {} });
}

/** Validate native facts before they enter a durable tool result. No inferred titles or coverage. */
export function parseBrowserPageView(value: unknown, query: BrowserPageQuery): BrowserPageView {
  const invalid = (): never => { throw new Error('网页补读结果或范围无效。'); };
  if (!object(value) || typeof value.contentVersion !== 'string' || !/^[a-f0-9]{64}$/.test(value.contentVersion)
    || query.contentVersion !== undefined && query.contentVersion !== value.contentVersion
    || !integer(value.totalBytes) || value.totalBytes > MAX_PAGE_SCAN_BYTES || typeof value.scanTruncated !== 'boolean'
    || value.offset !== query.offset || !integer(value.endOffset) || value.endOffset < query.offset || value.endOffset > value.totalBytes
    || !(value.nextOffset === null || integer(value.nextOffset) && value.nextOffset > query.offset && value.nextOffset <= value.totalBytes)
    || !text(value.text, MAX_PAGE_EXCERPT_BYTES) || !integer(value.matchCount) || !Array.isArray(value.matches) || value.matches.length > 20
    || !Array.isArray(value.sections) || value.sections.length > 20
    || !(value.nextSectionIndex === null || integer(value.nextSectionIndex) && value.nextSectionIndex < 100_000)
    || !['complete', 'partial', 'truncated'].includes(String(value.status))) return invalid();
  const total = value.totalBytes;
  const rawSections = value.sections, rawMatches = value.matches;
  const sections: BrowserPageSection[] = rawSections.map((s: unknown, i: number) => {
    if (!object(s) || !Object.hasOwn(s, 'anchor') || !integer(s.index) || s.index >= 100_000 || !integer(s.start) || !integer(s.availableEnd)
      || s.start > s.availableEnd || s.availableEnd > total || !(s.end === null || s.end === s.availableEnd)
      || !(s.level === null || integer(s.level) && s.level >= 1 && s.level <= 6)
      || !text(s.title, 600) || typeof s.titleTruncated !== 'boolean'
      || !['next-heading', 'loaded-end', 'unknown-heading', 'scan-limit'].includes(String(s.boundary))
      || ((s.boundary === 'next-heading' || s.boundary === 'loaded-end') !== (s.end !== null))
      || s.end !== null && s.level === null
      || s.boundary === 'loaded-end' && (s.availableEnd !== total || value.scanTruncated)
      || s.boundary === 'scan-limit' && (!value.scanTruncated || s.availableEnd !== total)
      || i > 0 && (s.index <= rawSections[i - 1].index || s.start < rawSections[i - 1].start)) return invalid();
    let anchor: BrowserPageSection['anchor'] = null;
    if (s.anchor !== null) {
      const a = s.anchor;
      if (s.level === null || !object(a) || Object.keys(a).length !== 2 ||
          typeof a.fragment !== 'string' || a.fragment.length > 1536 ||
          !/^(?:[a-zA-Z0-9._~!()*/-]|%[a-fA-F0-9]{2})+$/.test(a.fragment) ||
          typeof a.containingSection !== 'boolean') return invalid();
      anchor = Object.freeze({ fragment: a.fragment, containingSection: a.containingSection });
    }
    return Object.freeze({ index: s.index, start: s.start, end: s.end as number | null, availableEnd: s.availableEnd,
      level: s.level as number | null, title: s.title, titleTruncated: s.titleTruncated, boundary: s.boundary as BrowserPageSection['boundary'], anchor });
  });
  const matches = rawMatches.map((match: unknown, i: number) => {
    if (!object(match) || !integer(match.offset) || match.offset < query.offset || match.offset >= total
      || !text(match.text, 600) || typeof match.heading !== 'boolean'
      || i > 0 && match.offset <= rawMatches[i - 1].offset
      || match.sectionIndex !== undefined && (!match.heading || !integer(match.sectionIndex)
        || !sections.some(s => s.index === match.sectionIndex && s.start <= (match.offset as number) && (match.offset as number) < s.availableEnd))) return invalid();
    return Object.freeze({ offset: match.offset, text: match.text, heading: match.heading,
      ...match.sectionIndex !== undefined ? { sectionIndex: match.sectionIndex as number } : {} });
  });
  let headingPreviews: BrowserPageView['headingPreviews'];
  if (query.kind === 'find') {
    if (!Object.hasOwn(value, 'headingPreviews') || !Object.hasOwn(value, 'headingPreviewsTruncated')
      || !Array.isArray(value.headingPreviews) || value.headingPreviews.length > 20
      || typeof value.headingPreviewsTruncated !== 'boolean'
      || value.headingPreviews.length > value.matchCount
      || value.headingPreviewsTruncated && (value.headingPreviews.length !== 20 || value.matchCount <= 20)) return invalid();
    const raw = value.headingPreviews, seen = new Set<number>();
    headingPreviews = Object.freeze(raw.map((preview: unknown, i: number) => {
      if (!object(preview) || Object.keys(preview).length !== 2
        || Object.keys(preview).some(key => !['sectionIndex', 'offset'].includes(key)) || !integer(preview.sectionIndex)
        || !integer(preview.offset) || preview.offset < query.offset || preview.offset >= total
        || i > 0 && preview.offset <= raw[i - 1].offset || seen.has(preview.sectionIndex)
        || !sections.some(s => s.index === preview.sectionIndex && s.start <= (preview.offset as number)
          && (preview.offset as number) < s.availableEnd)) return invalid();
      // Cross-check only facts in the delivered snippet page, without rescanning text.
      if (matches.some(m => m.offset === preview.offset && (!m.heading || m.sectionIndex !== preview.sectionIndex)
        || m.heading && m.sectionIndex === preview.sectionIndex && m.offset < (preview.offset as number))) return invalid();
      seen.add(preview.sectionIndex);
      return Object.freeze({ sectionIndex: preview.sectionIndex, offset: preview.offset });
    }));
    // Each preview resolves once, and the canonical pool contains exactly those owners.
    if (sections.length !== headingPreviews.length) return invalid();
  } else if (Object.hasOwn(value, 'headingPreviews') || Object.hasOwn(value, 'headingPreviewsTruncated')) return invalid();
  let expectedStatus: BrowserPageView['status'];
  if (query.kind === 'read') {
    const section = sections[0];
    if (matches.length || value.matchCount || value.nextSectionIndex !== null
      || sections.length !== (query.sectionIndex === undefined ? 0 : 1)
      || section && (section.index !== query.sectionIndex || query.offset < section.start || query.offset > section.availableEnd)
      || value.endOffset !== query.offset + byteLength(value.text)) return invalid();
    const end = section?.availableEnd ?? total, start = section?.start ?? 0;
    const known = section ? section.end !== null : !value.scanTruncated;
    const limited = section ? section.boundary === 'scan-limit' : value.scanTruncated;
    if (value.endOffset > end || value.nextOffset !== (value.endOffset < end ? value.endOffset : null)) return invalid();
    expectedStatus = value.endOffset < end || limited ? 'truncated'
      : !known || query.offset !== start ? 'partial' : 'complete';
  } else {
    if (value.text !== '' || value.endOffset !== total || value.contextBefore !== undefined) return invalid();
    if (query.kind === 'find') {
      if (value.nextSectionIndex !== null || value.matchCount > total + 1 || matches.length !== Math.min(20, value.matchCount)
        || query.headingsOnly === true && matches.some(m => !m.heading)
        || (value.matchCount > 20 ? value.nextOffset === null || value.nextOffset <= matches.at(-1)!.offset : value.nextOffset !== null)) return invalid();
    } else {
      const first = query.sectionIndex ?? 0;
      if (query.offset !== 0 || matches.length || value.nextOffset !== null || value.matchCount > 100_000
        || sections.length !== Math.min(20, value.matchCount) || sections.some((s, i) => s.index !== first + i)
        || value.nextSectionIndex !== (value.matchCount > 20 ? first + 20 : null)) return invalid();
    }
    expectedStatus = value.scanTruncated ? 'truncated' : value.nextOffset !== null || value.nextSectionIndex !== null ? 'partial' : 'complete';
  }
  if (value.status !== expectedStatus) return invalid();
  let contextBefore: BrowserPageView['contextBefore'];
  if (value.contextBefore !== undefined) {
    const before = value.contextBefore;
    if (query.kind !== 'read' || !object(before) || Object.keys(before).length !== 3
      || !integer(before.offset) || before.endOffset !== query.offset || before.offset > query.offset
      || !text(before.text, MAX_PAGE_CONTEXT_BYTES) || before.offset + byteLength(before.text) !== query.offset) return invalid();
    contextBefore = Object.freeze({ offset: before.offset, endOffset: query.offset, text: before.text });
  }
  return Object.freeze({ contentVersion: value.contentVersion, totalBytes: total, scanTruncated: value.scanTruncated,
    offset: query.offset, endOffset: value.endOffset, nextOffset: value.nextOffset as number | null,
    text: value.text, matchCount: value.matchCount, matches: Object.freeze(matches), sections: Object.freeze(sections),
    nextSectionIndex: value.nextSectionIndex as number | null, status: expectedStatus,
    ...headingPreviews !== undefined ? { headingPreviews, headingPreviewsTruncated: value.headingPreviewsTruncated as boolean } : {},
    ...contextBefore ? { contextBefore } : {} });
}
