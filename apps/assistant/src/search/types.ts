import { normalizeBrowserLink } from '../browser/links.ts';
import {searchTails} from './excerpt-recovery.ts';

export type SearchProviderId = 'tavily' | 'exa' | 'exa-mcp';
export type SearchProviderConfig = { readonly provider: 'tavily' | 'exa'; readonly apiKey: string } | { readonly provider: 'exa-mcp'; readonly recoverPublicResults?: boolean };
export interface SearchRequest { readonly query: string; readonly maxResults?: number }
export interface SearchSource {
  /** Provider-returned image candidate; not a retrieved image or a model-authored URL. */
  readonly image?: string;
  readonly url: string;
  readonly title?: string;
  /** Search-service excerpts, never a claim that this application read the full page. */
  readonly snippet?: string;
  readonly publishedAt?: string;
}
export interface SearchResult {
  readonly provider: SearchProviderId;
  readonly query: string;
  /** Host time at which the bounded search response was accepted. */
  readonly retrievedAt: string;
  readonly sources: readonly SearchSource[];
  readonly truncated: boolean;
  /** Provider notices about result limitations, not instructions. */
  readonly notices?: readonly string[];
}
export interface SearchProvider {
  readonly id: SearchProviderId;
  search(request: SearchRequest, signal?: AbortSignal): Promise<SearchResult>;
}
export type SearchErrorCode = 'unavailable' | 'invalid-request' | 'canceled' | 'timeout' | 'authentication'
  | 'rate-limit' | 'quota' | 'network' | 'http' | 'invalid-response' | 'response-too-large';
const messages: Record<SearchErrorCode, string> = {
  unavailable: '搜索服务尚未配置。', 'invalid-request': '搜索参数无效。', canceled: '搜索已取消。', timeout: '搜索服务请求超时。',
  authentication: '搜索服务鉴权失败。', 'rate-limit': '搜索服务请求过于频繁。', quota: '搜索服务额度不足。',
  network: '搜索服务连接失败。', http: '搜索服务返回错误。', 'invalid-response': '搜索服务响应无法识别。',
  'response-too-large': '搜索服务响应超过大小限制。',
};
/** Stable diagnostics deliberately omit remote bodies, queries, credentials and chained errors. */
export class SearchProviderError extends Error {
  readonly code: SearchErrorCode;
  readonly status?: number;
  constructor(code: SearchErrorCode, status?: number) {
    super(messages[code]); this.name = 'SearchProviderError'; this.code = code;
    if (status !== undefined) this.status = status;
  }
}

export const SEARCH_MAX_RESPONSE_BYTES = 1_048_576;
export const SEARCH_MAX_RESULTS = 10;
export const SEARCH_SNIPPET_CHARS = 800;
export const SEARCH_QUERY_CHARS = 2000;
const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const failure = () => new SearchProviderError('invalid-response');

export function normalizeSearchRequest(value: SearchRequest, limit = SEARCH_MAX_RESULTS): { query: string; maxResults: number } {
  if (!object(value) || Object.keys(value).some(key => !['query', 'maxResults'].includes(key))
    || typeof value.query !== 'string' || value.query.length > SEARCH_QUERY_CHARS || !value.query.trim()
    || /[\u0000-\u001f\u007f-\u009f]/.test(value.query)
    || value.maxResults !== undefined && (!Number.isSafeInteger(value.maxResults) || value.maxResults < 1 || value.maxResults > limit)) {
    throw new SearchProviderError('invalid-request');
  }
  return { query: value.query.trim(), maxResults: value.maxResults ?? Math.min(5, limit) };
}
function capText(value: string, max: number): { text: string; cut: boolean } {
  const normalized = value.replace(/\s+/gu, ' ').trim();
  if (normalized.length <= max) return { text: normalized, cut: false };
  let end = max - 1;
  if (/[\uD800-\uDBFF]/.test(normalized[end - 1]!)) --end;
  return { text: normalized.slice(0, end) + '…', cut: true };
}
function optionalText(value: unknown): string | undefined {
  if (value === undefined || value === null) return;
  if (typeof value !== 'string') throw failure();
  return value;
}
function publication(value: unknown): string | undefined {
  const raw = optionalText(value);
  if (!raw || raw.length > 128 || !(/T.*(?:Z|[+-]\d\d:\d\d)$/i.test(raw) || /\b(?:GMT|UTC)\b/i.test(raw))) return;
  const timestamp = Date.parse(raw);
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : undefined;
}
/** Shared provider boundary: excerpts and actual source metadata, never full text or generated answers. */
export function normalizeSearchSources(provider: SearchProviderId, payload: unknown, maxResults: number): { sources: readonly SearchSource[]; truncated: boolean } {
  if (!object(payload) || !Array.isArray(payload.results) || Object.hasOwn(payload, 'error') || Object.hasOwn(payload, 'detail')) throw failure();
  const sources: SearchSource[] = []; const seen = new Set<string>(); let truncated = false;
  for (const raw of payload.results) {
    if (!object(raw) || typeof raw.url !== 'string') throw failure();
    const url = normalizeBrowserLink(raw.url);
    if (!url) { truncated = true; continue; }
    if (seen.has(url)) continue;
    seen.add(url);
    if (sources.length >= maxResults) { truncated = true; continue; }
    const title = capText(optionalText(raw.title) ?? '', 512);
    let excerpt = '';
    if (provider === 'tavily') excerpt = optionalText(raw.content) ?? '';
    else if (raw.highlights !== undefined && raw.highlights !== null) {
      if (!Array.isArray(raw.highlights) || raw.highlights.some(item => typeof item !== 'string')) throw failure();
      excerpt = raw.highlights.join('\n');
    }
    const snippet = capText(excerpt, SEARCH_SNIPPET_CHARS);
    const tails = searchTails.getStore();
    if (tails && provider !== 'tavily') {
      // Include a short overlap so a split sentence or table row keeps its context.
      const extended = snippet.cut ? capText(excerpt, 2400).text : '';
      let start = Math.max(0, snippet.text.length - 81);
      if (/[\uDC00-\uDFFF]/.test(extended.charAt(start))) --start;
      tails.set(url, {tail: extended.slice(start)});
    }
    const publishedAt = publication(provider === 'tavily' ? raw.published_date : raw.publishedDate);
    truncated ||= title.cut || snippet.cut;
    const image = provider === 'exa' || provider === 'exa-mcp' ? normalizeBrowserLink(raw.image) : undefined;
    sources.push(Object.freeze({ url, ...image ? {image} : {}, ...title.text ? { title: title.text } : {}, ...snippet.text ? { snippet: snippet.text } : {},
      ...publishedAt ? { publishedAt } : {} }));
  }
  if (payload.results.length > 0 && sources.length === 0) throw failure();
  return { sources: Object.freeze(sources), truncated };
}
