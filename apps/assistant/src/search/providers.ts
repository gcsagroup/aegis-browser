import { parseSearchProviderConfig } from './config.ts';
import { createExaGateway } from './exa-gateway.ts';
import { SearchProviderError, SEARCH_MAX_RESPONSE_BYTES, normalizeSearchRequest, normalizeSearchSources,
  type SearchProvider, type SearchProviderConfig, type SearchRequest, type SearchResult } from './types.ts';
export { SEARCH_MAX_RESPONSE_BYTES, SEARCH_MAX_RESULTS, SEARCH_SNIPPET_CHARS, SEARCH_QUERY_CHARS } from './types.ts';
const endpoints = { tavily: 'https://api.tavily.com/search', exa: 'https://api.exa.ai/search' } as const;
const failure = () => new SearchProviderError('invalid-response');

async function boundedJson(response: Response, signal: AbortSignal): Promise<unknown> {
  if (!/^application\/(?:[a-z0-9.+-]+\+)?json(?:\s*;|$)/i.test(response.headers.get('content-type') ?? '')) {
    await response.body?.cancel().catch(() => {}); throw failure();
  }
  const length = response.headers.get('content-length');
  if (length && /^\d+$/.test(length) && Number(length) > SEARCH_MAX_RESPONSE_BYTES) {
    await response.body?.cancel().catch(() => {}); throw new SearchProviderError('response-too-large');
  }
  if (!response.body) throw failure();
  const reader = response.body.getReader(); const chunks: Uint8Array[] = []; let size = 0;
  const aborted = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener('abort', aborted, { once: true });
  return (async () => {
    signal.throwIfAborted();
    while (true) {
      const next = await reader.read(); signal.throwIfAborted();
      if (next.done) break;
      size += next.value.byteLength;
      if (size > SEARCH_MAX_RESPONSE_BYTES) throw new SearchProviderError('response-too-large');
      chunks.push(next.value);
    }
    const bytes = new Uint8Array(size); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
    catch { throw failure(); }
  })().finally(async () => {
    signal.removeEventListener('abort', aborted);
    await reader.cancel().catch(() => {}); reader.releaseLock();
  });
}

/** Select an explicit HTTP API or the fixed anonymous SDK gateway; never arbitrary retrieval. */
export function createSearchProvider(input: SearchProviderConfig, options: { fetch?: typeof globalThis.fetch; timeoutMs?: number } = {}): SearchProvider {
  const config = parseSearchProviderConfig(input);
  if (config.provider === 'exa-mcp') return createExaGateway({...options, recoverPublicResults: config.recoverPublicResults});
  const timeoutMs = options.timeoutMs ?? 15_000;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30_000) throw new SearchProviderError('invalid-request');
  const fetch = options.fetch ?? globalThis.fetch.bind(globalThis);
  return Object.freeze({ id: config.provider, async search(request: SearchRequest, signal?: AbortSignal): Promise<SearchResult> {
    const accepted = normalizeSearchRequest(request);
    if (signal?.aborted) throw new SearchProviderError('canceled');
    const deadline = new AbortController(); const combined = signal ? AbortSignal.any([signal, deadline.signal]) : deadline.signal;
    const timer = setTimeout(() => deadline.abort(), timeoutMs);
    const body = config.provider === 'tavily' ? { query: accepted.query, search_depth: 'basic', topic: 'general',
      max_results: accepted.maxResults, chunks_per_source: 1, include_answer: false, include_raw_content: false, include_images: false,
      include_published_date: true, auto_parameters: false }
      : { query: accepted.query, type: 'auto', numResults: accepted.maxResults, contents: { highlights: true } };
    let response: Response | undefined;
    try {
      response = await fetch(endpoints[config.provider], { method: 'POST', redirect: 'error', credentials: 'omit', cache: 'no-store', signal: combined,
        headers: { accept: 'application/json', 'content-type': 'application/json',
          ...config.provider === 'tavily' ? { authorization: `Bearer ${config.apiKey}` } : { 'x-api-key': config.apiKey } }, body: JSON.stringify(body) });
      combined.throwIfAborted();
      // Test transports must not turn a refused redirect into an ordinary success.
      if (response.redirected || response.url && response.url !== endpoints[config.provider]) throw failure();
      if (!response.ok) {
        const status = response.status;
        throw new SearchProviderError(status === 401 || status === 403 ? 'authentication' : status === 429 ? 'rate-limit'
          : status === 402 || status === 432 || status === 433 ? 'quota' : 'http', status);
      }
      const payload = await boundedJson(response, combined); combined.throwIfAborted();
      const result = normalizeSearchSources(config.provider, payload, accepted.maxResults);
      return Object.freeze({ provider: config.provider, query: accepted.query, retrievedAt: new Date().toISOString(), ...result });
    } catch (error) {
      if (signal?.aborted) throw new SearchProviderError('canceled');
      if (deadline.signal.aborted) throw new SearchProviderError('timeout');
      if (error instanceof SearchProviderError) throw error;
      throw new SearchProviderError('network');
    } finally {
      clearTimeout(timer);
      if (response?.body && !response.body.locked) await response.body.cancel().catch(() => {});
    }
  } });
}
