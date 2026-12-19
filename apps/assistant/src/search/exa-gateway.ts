import type { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { waitForAbort } from '../abort.ts';
import {searchTails} from './excerpt-recovery.ts';
import { normalizeSearchRequest, normalizeSearchSources, SEARCH_MAX_RESPONSE_BYTES, SearchProviderError,
  type SearchProvider, type SearchRequest, type SearchResult } from './types.ts';

export const EXA_GATEWAY_ENDPOINT = 'https://mcp.exa.ai/mcp?tools=web_search_advanced_exa';
const TOOL = 'web_search_advanced_exa';
const FETCH_TOOL = 'web_fetch_exa';
const FETCH_LIMIT = 6000;
type Call = {query: string; maxResults: number} | {url: string};
const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const invalid = () => new SearchProviderError('invalid-response');
const exact = (value: unknown, required: readonly string[], optional: readonly string[] = []): value is Record<string, unknown> => object(value)
  && required.every(key => Object.hasOwn(value, key)) && Object.keys(value).every(key => required.includes(key) || optional.includes(key));
const rpcId = (value: unknown) => Number.isSafeInteger(value) && Number(value) >= 0
  || typeof value === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(value);

/** Validate the SDK's outgoing wire, not remote tool metadata or executable schemas. */
export function validateExaGatewayPost(raw: unknown, expected: { query: string; maxResults: number }): string {
  return validatePost(raw, {query:expected.query, maxResults:expected.maxResults});
}
function validatePost(raw: unknown, expected: Call): string {
  if (typeof raw !== 'string' || raw.length > 16_384) throw new SearchProviderError('invalid-request');
  let message: unknown;
  try { message = JSON.parse(raw); } catch { throw new SearchProviderError('invalid-request'); }
  if (!exact(message, ['jsonrpc', 'method'], ['id', 'params']) || message.jsonrpc !== '2.0') throw new SearchProviderError('invalid-request');
  if (message.method === 'initialize') {
    if (!rpcId(message.id) || !exact(message.params, ['protocolVersion', 'capabilities', 'clientInfo'])
      || typeof message.params.protocolVersion !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(message.params.protocolVersion)
      || !exact(message.params.capabilities, []) || !exact(message.params.clientInfo, ['name', 'version'])
      || message.params.clientInfo.name !== 'aegis-search' || message.params.clientInfo.version !== '1.0.0') throw new SearchProviderError('invalid-request');
  } else if (message.method === 'notifications/initialized') {
    if (message.id !== undefined || message.params !== undefined && !exact(message.params, [])) throw new SearchProviderError('invalid-request');
  } else if (message.method === 'notifications/cancelled') {
    if (message.id !== undefined || !exact(message.params, ['requestId'], ['reason']) || !rpcId(message.params.requestId)
      || message.params.reason !== undefined && typeof message.params.reason !== 'string') throw new SearchProviderError('invalid-request');
    // A caller's error reason can contain local diagnostics. The remote needs
    // only the request identity and a fixed cancellation reason.
    message = { ...message, params: { requestId: message.params.requestId, reason: 'Search canceled' } };
  } else if (message.method === 'tools/call') {
    if (!rpcId(message.id) || !exact(message.params, ['name', 'arguments'])) throw new SearchProviderError('invalid-request');
    if ('url' in expected) {
      const args = message.params.arguments;
      if (message.params.name !== FETCH_TOOL || !exact(args, ['urls','maxCharacters']) || args.maxCharacters !== FETCH_LIMIT
        || !Array.isArray(args.urls) || args.urls.length !== 1 || args.urls[0] !== expected.url) throw new SearchProviderError('invalid-request');
    } else if (message.params.name !== TOOL
      || !exact(message.params.arguments, ['query', 'numResults', 'type', 'enableHighlights', 'enableSummary'])
      || message.params.arguments.query !== expected.query || message.params.arguments.numResults !== expected.maxResults
      || message.params.arguments.type !== 'lite' || message.params.arguments.enableHighlights !== true
      || message.params.arguments.enableSummary !== false) throw new SearchProviderError('invalid-request');
  } else throw new SearchProviderError('invalid-request');
  return JSON.stringify(message);
}

function parseResult(result: unknown, maxResults: number) {
  if (!object(result) || result.isError === true) throw new SearchProviderError('http');
  if (!Array.isArray(result.content) || result.content.length !== 1 || !object(result.content[0])
    || result.content[0].type !== 'text' || typeof result.content[0].text !== 'string') throw invalid();
  let payload: unknown;
  try { payload = JSON.parse(result.content[0].text); } catch { throw invalid(); }
  const mapped = normalizeSearchSources('exa-mcp', payload, maxResults);
  if (!object(payload) || payload.notices === undefined) return mapped;
  if (!Array.isArray(payload.notices) || payload.notices.some(value => typeof value !== 'string')) throw invalid();
  const notices = payload.notices.slice(0, 8).map(value => Array.from(value as string).slice(0, 400).join(''));
  return { ...mapped, truncated: mapped.truncated || payload.notices.length > 8 || payload.notices.some(value => (value as string).length > 400),
    notices: Object.freeze(notices) };
}

function publicCopy(result: unknown, url: string): string | undefined {
  if (!object(result) || result.isError || !Array.isArray(result.content) || result.content.length !== 1) return;
  const block = result.content[0];
  if (!object(block) || block.type !== 'text' || typeof block.text !== 'string') return;
  const lines = block.text.split(/\r?\n/);
  if (!lines[0]?.startsWith('# ') || lines[1] !== 'URL: '+url) return;
  const text = lines.slice(2).join('\n').trim();
  if (!text || text.length > FETCH_LIMIT + 512) return;
  return text.slice(0, /[\uD800-\uDBFF]/.test(text[FETCH_LIMIT - 1] ?? '') ? FETCH_LIMIT - 1 : FETCH_LIMIT);
}

/** Anonymous search, with separately opted-in retrieval of a search hit. */
export function createExaGateway(options: { fetch?: typeof globalThis.fetch; timeoutMs?: number; recoverPublicResults?: boolean } = {}): SearchProvider {
  const timeoutMs = options.timeoutMs ?? 15_000;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30_000) throw new SearchProviderError('invalid-request');
  const networkFetch = options.fetch ?? globalThis.fetch.bind(globalThis);
  async function call(accepted: Call, caller?: AbortSignal) {
    const endpoint = 'url' in accepted ? 'https://mcp.exa.ai/mcp?tools=web_fetch_exa' : EXA_GATEWAY_ENDPOINT;
    if (caller?.aborted) throw new SearchProviderError('canceled');
    const deadline = new AbortController(); const lifetime = new AbortController();
    const active = AbortSignal.any([deadline.signal, lifetime.signal, ...(caller ? [caller] : [])]);
    const timer = setTimeout(() => deadline.abort(), timeoutMs);
    // Ordinary chat never uses the MCP SDK. Include first-use loading in this
    // request's existing deadline, and recheck cancellation before any network.
    const [{ Client }, { StreamableHTTPClientTransport: Transport }] = await waitForAbort(Promise.all([
      import('@modelcontextprotocol/sdk/client/index.js'), import('@modelcontextprotocol/sdk/client/streamableHttp.js'),
    ]), active).then(modules => { active.throwIfAborted(); return modules; }).catch(error => {
      clearTimeout(timer); lifetime.abort();
      if (caller?.aborted) throw new SearchProviderError('canceled');
      if (deadline.signal.aborted) throw new SearchProviderError('timeout');
      throw error;
    });
    const operations = new Set<Promise<void>>();
    let firstFailure: SearchProviderError | undefined;
    let closeStarted = false; let closePromise = Promise.resolve();
    const client = new Client({ name: 'aegis-search', version: '1.0.0' }, { capabilities: {}, enforceStrictCapabilities: true });
    let transport!: StreamableHTTPClientTransport;
    const close = () => {
      if (!closeStarted) { closeStarted = true; closePromise = client.close().catch(() => {}); }
      return closePromise;
    };
    const failed = (error: SearchProviderError) => { firstFailure ??= error; void close(); return error; };
    const fixedFetch: typeof globalThis.fetch = async (input, init) => {
      const done = Promise.withResolvers<void>(); operations.add(done.promise);
      void done.promise.then(() => operations.delete(done.promise));
      let handedOff = false; let response: Response | undefined;
      try {
        const target = new URL(input instanceof Request ? input.url : String(input));
        const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
        const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
        if (target.href !== endpoint || !['POST', 'GET'].includes(method)
          || ['authorization', 'x-api-key', 'cookie'].some(name => headers.has(name))) throw new SearchProviderError('invalid-request');
        const requestBody = method === 'POST' ? validatePost(init?.body, accepted) : undefined;
        if (method === 'GET' && init?.body !== undefined && init.body !== null) throw new SearchProviderError('invalid-request');
        const signal = AbortSignal.any([active, ...(init?.signal ? [init.signal] : [])]);
        signal.throwIfAborted();
        response = await networkFetch(target, { ...init, method, body: requestBody, headers, redirect: 'error', credentials: 'omit', cache: 'no-store', signal });
        signal.throwIfAborted();
        if (response.redirected || response.url && response.url !== endpoint) throw invalid();
        if (method === 'GET' && response.status === 405) { await response.body?.cancel().catch(() => {}); return new Response(null, { status: 405 }); }
        if (!response.ok) {
          const status = response.status;
          throw new SearchProviderError(status === 401 || status === 403 ? 'authentication' : status === 429 ? 'rate-limit'
            : status === 402 ? 'quota' : 'http', status);
        }
        if (response.status === 202 || response.status === 204) { await response.body?.cancel().catch(() => {}); return new Response(null, { status: response.status }); }
        if (!/^(?:application\/json|text\/event-stream)(?:\s*;|$)/i.test(response.headers.get('content-type') ?? '') || !response.body) throw invalid();
        const length = response.headers.get('content-length');
        if (length && /^\d+$/.test(length) && Number(length) > SEARCH_MAX_RESPONSE_BYTES) throw new SearchProviderError('response-too-large');
        const reader = response.body.getReader(); let bytes = 0; const utf8 = new TextDecoder('utf-8', { fatal: true });
        let canceled: Promise<void> | undefined; let finished = false;
        const finish = () => {
          if (finished) return; finished = true; signal.removeEventListener('abort', aborted);
          try { reader.releaseLock(); } catch { /* A canceled pending pull settles before its operation is retired. */ }
          done.resolve();
        };
        const cancel = () => canceled ??= reader.cancel().catch(() => {}).finally(finish);
        const aborted = () => { void cancel(); };
        signal.addEventListener('abort', aborted, { once: true });
        const body = new ReadableStream<Uint8Array>({
          async pull(controller) {
            try {
              signal.throwIfAborted(); const next = await reader.read(); signal.throwIfAborted();
              if (next.done) { utf8.decode(); controller.close(); finish(); return; }
              bytes += next.value.byteLength;
              if (bytes > SEARCH_MAX_RESPONSE_BYTES) throw new SearchProviderError('response-too-large');
              utf8.decode(next.value, { stream: true }); controller.enqueue(next.value);
            } catch (error) {
              if (!active.aborted) failed(error instanceof SearchProviderError ? error : invalid());
              controller.error(error); await cancel();
            }
          },
          cancel,
        });
        handedOff = true;
        return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
      } catch (error) {
        if (response?.body && !response.body.locked) await response.body.cancel().catch(() => {});
        if (active.aborted) throw error;
        throw failed(error instanceof SearchProviderError ? error : new SearchProviderError('network'));
      } finally { if (!handedOff) done.resolve(); }
    };
    transport = new Transport(new URL(endpoint), {
      fetch: fixedFetch, requestInit: { redirect: 'error', credentials: 'omit' }, redirectPolicy: 'same-origin',
      reconnectionOptions: { maxRetries: 0, initialReconnectionDelay: 1000, maxReconnectionDelay: 1000, reconnectionDelayGrowFactor: 1 },
    });
    client.onerror = () => { if (!active.aborted) failed(firstFailure ?? invalid()); };
    const aborted = () => { void close(); };
    active.addEventListener('abort', aborted, { once: true });
    const rpcOptions = { signal: active, timeout: timeoutMs, maxTotalTimeout: timeoutMs };
    try {
      active.throwIfAborted();
      await client.connect(transport, rpcOptions); active.throwIfAborted();
      // This is a known fixed tool. Discovery would let the SDK compile remote
      // outputSchema and install metadata we neither need nor trust.
      const result = await client.callTool('url' in accepted ? {name:FETCH_TOOL, arguments:{urls:[accepted.url],maxCharacters:FETCH_LIMIT}}
        : { name: TOOL, arguments: { query: accepted.query, numResults: accepted.maxResults,
        type: 'lite', enableHighlights: true, enableSummary: false } }, undefined, rpcOptions);
      active.throwIfAborted();
      if (firstFailure) throw firstFailure;
      return result;
    } catch (error) {
      if (caller?.aborted) throw new SearchProviderError('canceled');
      if (deadline.signal.aborted) throw new SearchProviderError('timeout');
      throw firstFailure ?? (error instanceof SearchProviderError ? error : invalid());
    } finally {
      clearTimeout(timer); active.removeEventListener('abort', aborted); lifetime.abort();
      await close();
      // Official close aborts transport HTTP; wait for every accepted request/body
      // to quiesce before the owning DSH tool may report its final outcome.
      while (operations.size) await Promise.all([...operations]);
    }
  }
  return Object.freeze({ id: 'exa-mcp' as const, async search(request: SearchRequest, caller?: AbortSignal): Promise<SearchResult> {
    const accepted = normalizeSearchRequest(request, 5);
    const result = await call(accepted, caller);
    if (caller?.aborted) throw new SearchProviderError('canceled');
    const mapped = parseResult(result, accepted.maxResults);
    const tails = searchTails.getStore();
    if (options.recoverPublicResults === true && tails) for (const {url} of mapped.sources) {
      const entry = tails.get(url);
      if (!entry || url.length > 1024 || !publicCopyAddress(url)) continue;
      entry.readPublicCopy = async signal => publicCopy(await call({url}, signal), url);
    }
    return Object.freeze({ provider: 'exa-mcp', query: accepted.query, retrievedAt: new Date().toISOString(), ...mapped });
  } });
}

function publicCopyAddress(url:string):boolean {
  const match=/^https:\/\/([^/]+)\/[^?#]*$/i.exec(url);
  if(!match)return false;
  const labels=match[1].split('.');
  const suffix=labels.pop();
  return labels.length>0 && !!suffix && /^[a-z]{2,63}$/i.test(suffix) && labels.every(label=>/^[a-z0-9-]+$/i.test(label));
}
