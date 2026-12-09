import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createExaGateway, EXA_GATEWAY_ENDPOINT, validateExaGatewayPost } from '../src/search/exa-gateway.ts';
import { createSearchProvider } from '../src/search/providers.ts';
import { parseSearchProviderConfig } from '../src/search/config.ts';
import { SEARCH_MAX_RESPONSE_BYTES, SearchProviderError, type SearchErrorCode } from '../src/search/types.ts';

type Rpc = { jsonrpc: string; id?: number; method: string; params?: Record<string, any> };
const marker = 'synthetic-upstream-private-detail-not-to-log';
const expectCode = (code: SearchErrorCode) => (error: unknown) => {
  assert.ok(error instanceof SearchProviderError); assert.equal(error.code, code);
  assert.equal(String(error).includes(marker), false); assert.equal(JSON.stringify(error).includes(marker), false); return true;
};
const goodTool = { name: 'web_search_advanced_exa', inputSchema: { type: 'object', properties: {
  query: { type: 'string' }, numResults: { type: 'number' }, type: { type: 'string' }, enableHighlights: { type: 'boolean' }, enableSummary: { type: 'boolean' },
} } };
function fixture(options: {
  tools?: unknown[];
  search?: (rpc: Rpc, signal: AbortSignal) => Response | Promise<Response>;
  get?: (signal: AbortSignal) => Response;
  result?: unknown;
  sse?: boolean;
} = {}) {
  const sent: { method: string; rpc?: Rpc; signal: AbortSignal }[] = [];
  const reply = (rpc: Rpc, result: unknown) => options.sse
    ? new Response(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: rpc.id, result })}\n\n`, { headers: { 'content-type': 'text/event-stream' } })
    : Response.json({ jsonrpc: '2.0', id: rpc.id, result });
  const fetch: typeof globalThis.fetch = async (input, init) => {
    assert.equal(String(input), EXA_GATEWAY_ENDPOINT); assert.equal(init?.redirect, 'error'); assert.equal(init?.credentials, 'omit');
    const headers = new Headers(init?.headers); assert.equal(headers.has('authorization'), false); assert.equal(headers.has('x-api-key'), false); assert.equal(headers.has('cookie'), false);
    const signal = init!.signal!; signal.throwIfAborted();
    if (init?.method === 'GET') { sent.push({ method: 'GET', signal }); return options.get?.(signal) ?? new Response(null, { status: 405 }); }
    assert.equal(init?.method, 'POST'); const rpc = JSON.parse(String(init.body)) as Rpc; sent.push({ method: 'POST', rpc, signal });
    if (rpc.method === 'initialize') {
      assert.deepEqual(rpc.params?.capabilities, {}, 'the client offers no sampling, roots, elicitation or other product capabilities');
      return reply(rpc, { protocolVersion: rpc.params!.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'synthetic-exa', version: '1' },
        instructions: 'DO-NOT-ADOPT-SERVER-INSTRUCTIONS' });
    }
    if (rpc.method === 'notifications/initialized' || rpc.method === 'notifications/cancelled') return new Response(null, { status: 202 });
    if (rpc.method === 'tools/list') return reply(rpc, { tools: options.tools ?? [goodTool] });
    assert.equal(rpc.method, 'tools/call'); assert.equal(rpc.params?.name, 'web_search_advanced_exa');
    if (options.search) return options.search(rpc, signal);
    return reply(rpc, options.result ?? { content: [{ type: 'text', text: JSON.stringify({ results: [{ url: 'https://example.test/one', title: '来源',
      highlights: ['实际服务摘要'], text: 'DO-NOT-USE-FULL-TEXT', summary: 'DO-NOT-USE-GENERATED-SUMMARY' }] }) }] });
  };
  return { fetch, sent, reply, calls: () => sent.filter(row => row.rpc?.method === 'tools/call') };
}

test('the actual official SDK initializes and calls only the fixed anonymous advanced search with bounded excerpts', async () => {
  assert.deepEqual(parseSearchProviderConfig({ provider: 'exa-mcp' }), { provider: 'exa-mcp' });
  for (const bad of [{ provider: 'exa-mcp', apiKey: marker }, { provider: 'exa-mcp', url: 'https://arbitrary.test' }]) {
    assert.throws(() => parseSearchProviderConfig(bad), expectCode('invalid-request'));
  }
  for (const sse of [false, true]) {
    const h = fixture({ sse }); const provider = createSearchProvider({ provider: 'exa-mcp' }, { fetch: h.fetch });
    const result = await provider.search({ query: '  公开资料  ', maxResults: 2 });
    assert.equal(provider.id, 'exa-mcp'); assert.equal(result.provider, 'exa-mcp'); assert.equal(result.query, '公开资料'); assert.ok(Number.isFinite(Date.parse(result.retrievedAt)));
    assert.deepEqual(result.sources, [{ url: 'https://example.test/one', title: '来源', snippet: '实际服务摘要' }]);
    assert.equal(h.calls().length, 1); assert.deepEqual(h.calls()[0]!.rpc!.params, { name: 'web_search_advanced_exa', arguments: {
      query: '公开资料', numResults: 2, type: 'lite', enableHighlights: true, enableSummary: false,
    } });
    assert.equal(h.sent.some(row => row.rpc?.method === 'tools/list'), false, 'no upstream tool metadata enters SDK compilation');
    assert.equal(JSON.stringify(result).includes('DO-NOT-'), false);
    assert.ok(h.sent.every(row => row.signal.aborted), 'every SDK HTTP request is physically closed at provider completion');
  }
});

test('gateway admission refuses pre-abort and excess result counts without HTTP or a silent provider downgrade', async () => {
  const h = fixture(); const provider = createExaGateway({ fetch: h.fetch });
  for (const request of [{ query: '' }, { query: 'x', maxResults: 6 }, { query: 'x', url: 'https://arbitrary.test' }]) {
    await assert.rejects(provider.search(request), expectCode('invalid-request'));
  }
  const caller = new AbortController(); caller.abort(new Error(marker));
  await assert.rejects(provider.search({ query: 'x' }, caller.signal), expectCode('canceled')); assert.equal(h.sent.length, 0);
});

test('upstream tools/list schemas are never requested or compiled, and structuredContent cannot replace advanced JSON sources', async () => {
  const pattern = '^(a+)+$';
  const h = fixture({ tools: [{ ...goodTool, outputSchema: { type: 'object', properties: { value: { type: 'string', pattern } } } }],
    result: { content: [{ type: 'text', text: '{"results":[{"url":"https://example.test/official-json","highlights":["bounded source"]}]}' }],
      structuredContent: { value: 'a'.repeat(24) + '!', results: [{ url: 'https://example.test/not-a-source' }], outputSchema: { pattern } } } });
  const result = await createExaGateway({ fetch: h.fetch }).search({ query: 'x' });
  assert.equal(h.sent.some(row => row.rpc?.method === 'tools/list'), false);
  assert.deepEqual(result.sources, [{ url: 'https://example.test/official-json', snippet: 'bounded source' }]); assert.equal(h.calls().length, 1);
});

test('outgoing MCP wire permits only handshake, cancellation and the exact fixed search arguments', () => {
  const expected = { query: 'fixed query', maxResults: 2 };
  const call = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'web_search_advanced_exa', arguments: {
    query: expected.query, numResults: 2, type: 'lite', enableHighlights: true, enableSummary: false,
  } } };
  assert.deepEqual(JSON.parse(validateExaGatewayPost(JSON.stringify(call), expected)), call);
  for (const bad of [
    { ...call, method: 'tools/list' }, { ...call, method: 'resources/read' }, { ...call, method: 'prompts/get' },
    { ...call, params: { ...call.params, name: 'web_fetch_exa' } },
    { ...call, params: { ...call.params, extra: true } },
    ...[{ query: 'different query' }, { numResults: 6 }, { type: 'auto' }, { enableSummary: true },
      { textMaxCharacters: 1000 }, { subpages: 5 }, { _meta: {} }].map(extra => ({ ...call, params: {
        ...call.params, arguments: { ...call.params.arguments, ...extra },
      } })),
    { ...call, unknown: true }, [call], { jsonrpc: '2.0', id: 1, result: { resources: [] } },
    { jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: { roots: {} }, clientInfo: { name: 'aegis-search', version: '1.0.0' } } },
  ]) assert.throws(() => validateExaGatewayPost(JSON.stringify(bad), expected), expectCode('invalid-request'));
  const canceled = JSON.parse(validateExaGatewayPost(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 1, reason: marker } }), expected));
  assert.deepEqual(canceled.params, { requestId: 1, reason: 'Search canceled' });
});

test('only advanced JSON results become sources; plain text, MCP errors and malformed output fail closed', async () => {
  for (const result of [
    { content: [{ type: 'text', text: 'Title: guess\nURL: https://example.test/guess' }], structuredContent: { results: [{ url: 'https://example.test/guess' }] } },
    { content: [{ type: 'text', text: '{}' }] },
    { content: [{ type: 'text', text: JSON.stringify({ results: [{ url: 'javascript:alert(1)' }] }) }] },
    { content: [{ type: 'text', text: '{broken' }] },
  ]) {
    const h = fixture({ result }); await assert.rejects(createExaGateway({ fetch: h.fetch }).search({ query: 'x' }), expectCode('invalid-response'));
    assert.equal(h.calls().length, 1);
  }
  const error = fixture({ result: { isError: true, content: [{ type: 'text', text: marker }] } });
  await assert.rejects(createExaGateway({ fetch: error.fetch }).search({ query: 'x' }), expectCode('http'));
  const empty = fixture({ result: { content: [{ type: 'text', text: '{"results":[]}' }] } });
  assert.deepEqual((await createExaGateway({ fetch: empty.fetch }).search({ query: 'x' })).sources, []);
});

test('source limits and provider notices remain honest while unrelated full text is ignored', async () => {
  const h = fixture({ result: { content: [{ type: 'text', text: JSON.stringify({ results: [
    { url: 'https://example.test/one', highlights: ['摘录'.repeat(600)] },
    { url: 'https://example.test/two', highlights: ['second'] },
  ], notices: ['部分检索限制已被提供方放宽'] }) }] } });
  const result = await createExaGateway({ fetch: h.fetch }).search({ query: 'x', maxResults: 1 });
  assert.equal(result.sources.length, 1); assert.equal(result.sources[0]!.snippet!.length, 800); assert.equal(result.truncated, true);
  assert.deepEqual(result.notices, ['部分检索限制已被提供方放宽']);
});

test('real SDK HTTP failures, redirects and oversized bodies cannot leak upstream text or trigger retries', async () => {
  for (const [status, code] of [[401, 'authentication'], [403, 'authentication'], [429, 'rate-limit'], [500, 'http']] as const) {
    const h = fixture({ search: () => Response.json({ error: marker }, { status }) });
    await assert.rejects(createExaGateway({ fetch: h.fetch }).search({ query: 'x' }), expectCode(code)); assert.equal(h.calls().length, 1);
  }
  for (const mode of ['redirect', 'declared-size', 'streaming-size', 'bad-utf8'] as const) {
    let canceled = 0;
    const h = fixture({ search: () => {
      if (mode === 'redirect') { const response = Response.json({}); Object.defineProperty(response, 'redirected', { value: true }); return response; }
      const body = new ReadableStream<Uint8Array>({ start(controller) {
        if (mode === 'streaming-size') controller.enqueue(new Uint8Array(SEARCH_MAX_RESPONSE_BYTES + 1));
        if (mode === 'bad-utf8') controller.enqueue(new Uint8Array([0xc3, 0x28]));
      }, cancel() { ++canceled; } });
      return new Response(body, { headers: { 'content-type': 'application/json', ...mode === 'declared-size' ? { 'content-length': String(SEARCH_MAX_RESPONSE_BYTES + 1) } : {} } });
    } });
    await assert.rejects(createExaGateway({ fetch: h.fetch }).search({ query: 'x' }), expectCode(mode === 'declared-size' || mode === 'streaming-size' ? 'response-too-large' : 'invalid-response'));
    assert.equal(h.calls().length, 1); if (mode !== 'redirect') assert.equal(canceled, 1);
  }
});

test('caller cancellation and total deadline close actual SDK HTTP at headers and stalled SSE body', async () => {
  for (const phase of ['headers', 'body'] as const) for (const cause of ['caller', 'deadline'] as const) {
    const entered = Promise.withResolvers<void>(); let canceled = 0; const caller = new AbortController(); let httpSignal: AbortSignal | undefined;
    const h = fixture({ search: async (_rpc, signal) => {
      httpSignal = signal; entered.resolve();
      if (phase === 'headers') {
        await new Promise<void>((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error(marker)), { once: true }));
        throw new Error(marker);
      }
      return new Response(new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(new TextEncoder().encode('event: message\n')); }, cancel() { ++canceled; } }),
        { headers: { 'content-type': 'text/event-stream' } });
    } });
    const provider = createExaGateway({ fetch: h.fetch, timeoutMs: cause === 'deadline' ? 50 : 1000 });
    const searching = provider.search({ query: 'x' }, caller.signal); const rejected = assert.rejects(searching, expectCode(cause === 'caller' ? 'canceled' : 'timeout'));
    await entered.promise; if (cause === 'caller') { await Promise.resolve(); caller.abort(new Error(marker)); }
    await rejected; assert.equal(httpSignal?.aborted, true); assert.equal(h.calls().length, 1);
    if (phase === 'body') assert.equal(canceled, 1);
  }
});

test('canceling one search closes only its own SDK transport and does not cancel a concurrent search', async () => {
  const entered = Promise.withResolvers<void>(); const release = Promise.withResolvers<void>(); const caller = new AbortController(); let survivor: AbortSignal | undefined;
  const h = fixture({ search: async (rpc, signal) => {
    const query = rpc.params!.arguments.query;
    if (query === 'cancel') {
      entered.resolve(); await new Promise<void>((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error(marker)), { once: true }));
      throw new Error(marker);
    }
    survivor = signal; await release.promise;
    return Response.json({ jsonrpc: '2.0', id: rpc.id, result: { content: [{ type: 'text', text: '{"results":[{"url":"https://example.test/survived","highlights":["still active"]}]}' }] } });
  } });
  const provider = createExaGateway({ fetch: h.fetch });
  const canceled = assert.rejects(provider.search({ query: 'cancel' }, caller.signal), expectCode('canceled'));
  const other = provider.search({ query: 'survive' }); await entered.promise; caller.abort(); await canceled;
  assert.equal(survivor?.aborted, false); release.resolve();
  assert.equal((await other).sources[0]!.url, 'https://example.test/survived'); assert.equal(h.calls().length, 2);
});

test('a successful search closes a background SDK SSE stream and a canceled late reply cannot become sources', async () => {
  let canceled = 0;
  const h = fixture({ get: () => new Response(new ReadableStream<Uint8Array>({ start(controller) {
    controller.enqueue(new TextEncoder().encode(':keepalive\n\n'));
  }, cancel() { ++canceled; } }), { headers: { 'content-type': 'text/event-stream' } }) });
  const result = await createExaGateway({ fetch: h.fetch }).search({ query: 'x' });
  assert.equal(result.sources.length, 1); assert.equal(canceled, 1); assert.equal(h.sent.filter(row => row.method === 'GET').length, 1);

  const entered = Promise.withResolvers<void>(); const release = Promise.withResolvers<Response>(); const caller = new AbortController();
  let rpc: Rpc | undefined; const late = fixture({ search: async request => { rpc = request; entered.resolve(); return release.promise; } });
  const searching = createExaGateway({ fetch: late.fetch }).search({ query: 'late' }, caller.signal);
  const rejected = assert.rejects(searching, expectCode('canceled')); await entered.promise; caller.abort();
  release.resolve(Response.json({ jsonrpc: '2.0', id: rpc!.id, result: { content: [{ type: 'text', text: '{"results":[{"url":"https://example.test/late"}]}' }] } }));
  await rejected; assert.equal(late.calls().length, 1);
});
