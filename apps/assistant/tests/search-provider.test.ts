import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseSearchProviderConfig } from '../src/search/config.ts';
import { createSearchProvider, SEARCH_MAX_RESPONSE_BYTES } from '../src/search/providers.ts';
import { SearchProviderError, type SearchErrorCode } from '../src/search/types.ts';

const key = 'search-test-credential-not-a-real-secret';
const config = { provider: 'tavily' as const, apiKey: key };
const errorCode = (code: SearchErrorCode) => (error: unknown) => {
  assert.ok(error instanceof SearchProviderError); assert.equal(error.code, code);
  assert.equal(String(error).includes(key), false); assert.equal(JSON.stringify(error).includes(key), false);
  return true;
};

test('search deployment config has no ambient credentials, endpoint override or implicit provider', () => {
  assert.throws(() => parseSearchProviderConfig(undefined), errorCode('unavailable'));
  for (const bad of [{}, { provider: 'unknown', apiKey: key }, { ...config, endpoint: 'http://127.0.0.1/private' },
    { provider: { toString: () => 'tavily' }, apiKey: key }, { provider: 'tavily' }, { ...config, apiKey: '' },
    { ...config, apiKey: ' key ' }, { ...config, apiKey: 'line\nsecret' }]) {
    assert.throws(() => parseSearchProviderConfig(bad), errorCode('invalid-request'));
  }
  assert.deepEqual(parseSearchProviderConfig(config), config);
  assert.throws(() => createSearchProvider(config, { timeoutMs: 30_001 }), errorCode('invalid-request'));
  assert.equal(JSON.stringify(createSearchProvider(config)).includes(key), false, 'provider public state must not expose its credential');
});

test('Tavily uses the fixed official search endpoint and retains only bounded source excerpts and true metadata', async () => {
  const sent: { url: string; init: RequestInit }[] = [];
  const provider = createSearchProvider(config, { fetch: async (input, init) => {
    sent.push({ url: String(input), init: init! });
    return Response.json({ query: 'provider query cannot replace the actual request', answer: 'DO-NOT-RETURN-GENERATED-ANSWER', results: [
      { title: '真实来源', url: 'HTTPS://EXAMPLE.test/article', content: '片段 '.repeat(500), published_date: 'Tue, 11 Mar 2025 17:00:00 GMT', raw_content: 'DO-NOT-RETURN-FULL-PAGE' },
      { title: 'duplicate', url: 'https://example.test/article', content: 'duplicate' },
      { title: 'unsafe', url: 'javascript:alert(1)', content: 'ignored' },
      { title: '背景来源', url: 'http://192.168.9.101:8001/fact', content: '第二段摘要', published_date: '2 days ago' },
      { title: 'over cap', url: 'https://example.test/extra', content: 'not retained' },
    ] });
  } });
  const before = Date.now(); const result = await provider.search({ query: '  查询最新事实  ', maxResults: 2 }); const after = Date.now();
  assert.equal(provider.id, 'tavily'); assert.equal(sent.length, 1); assert.equal(sent[0]!.url, 'https://api.tavily.com/search');
  assert.equal(sent[0]!.init.redirect, 'error'); assert.equal(sent[0]!.init.credentials, 'omit');
  assert.equal(new Headers(sent[0]!.init.headers).get('authorization'), `Bearer ${key}`);
  assert.deepEqual(JSON.parse(String(sent[0]!.init.body)), { query: '查询最新事实', search_depth: 'basic', topic: 'general', max_results: 2,
    chunks_per_source: 1, include_answer: false, include_raw_content: false, include_images: false, include_published_date: true, auto_parameters: false });
  assert.equal(result.provider, 'tavily'); assert.equal(result.query, '查询最新事实');
  assert.ok(Date.parse(result.retrievedAt) >= before && Date.parse(result.retrievedAt) <= after);
  assert.deepEqual(result.sources.map(source => source.url), ['https://example.test/article', 'http://192.168.9.101:8001/fact']);
  assert.equal(result.sources[0]!.snippet!.length, 800); assert.ok(result.sources[0]!.snippet!.endsWith('…'));
  assert.equal(result.sources[0]!.publishedAt, '2025-03-11T17:00:00.000Z');
  assert.equal(result.sources[1]!.publishedAt, undefined, 'relative ages cannot become fabricated publication instants');
  assert.equal(result.truncated, true); assert.ok(Object.isFrozen(result.sources));
  assert.equal(JSON.stringify(result).includes('DO-NOT-RETURN'), false);
});

test('Exa requests only search highlights and maps them without adopting full text or generated summaries', async () => {
  const provider = createSearchProvider({ provider: 'exa', apiKey: key }, { fetch: async (input, init) => {
    assert.equal(String(input), 'https://api.exa.ai/search');
    const headers = new Headers(init!.headers); assert.equal(headers.get('x-api-key'), key); assert.equal(headers.has('authorization'), false);
    assert.deepEqual(JSON.parse(String(init!.body)), { query: '资料', type: 'auto', numResults: 5, contents: { highlights: true } });
    return Response.json({ requestId: 'test-id', results: [{ url: 'https://example.test/source', title: '标题',
      highlights: ['第一条摘要', '第二条摘要'], publishedDate: '2026-11-08T04:00:00Z', text: 'DO-NOT-RETURN-FULL-TEXT', summary: 'DO-NOT-RETURN-SUMMARY' }] });
  } });
  const result = await provider.search({ query: '资料' });
  assert.deepEqual(result.sources, [{ url: 'https://example.test/source', title: '标题', snippet: '第一条摘要 第二条摘要', publishedAt: '2026-11-08T04:00:00.000Z' }]);
  assert.equal(result.truncated, false); assert.equal(JSON.stringify(result).includes('DO-NOT-RETURN'), false);
});

test('invalid requests and pre-cancel never contact a search service; valid empty results remain distinguishable', async () => {
  let requests = 0;
  const provider = createSearchProvider(config, { fetch: async () => { requests++; return Response.json({ results: [] }); } });
  for (const request of [{ query: '' }, { query: '  ' }, { query: 'x'.repeat(2001) }, { query: 'line\nquery' },
    { query: 'x', maxResults: 0 }, { query: 'x', maxResults: 11 }, { query: 'x', url: 'https://arbitrary.test' }]) {
    await assert.rejects(provider.search(request), errorCode('invalid-request'));
  }
  const canceled = new AbortController(); canceled.abort(new Error(key));
  await assert.rejects(provider.search({ query: 'valid' }, canceled.signal), errorCode('canceled')); assert.equal(requests, 0);
  const empty = await provider.search({ query: 'nothing matched' }); assert.equal(requests, 1);
  assert.deepEqual(empty.sources, []); assert.equal(empty.truncated, false);
});

test('HTTP, quota, authentication and malformed responses are typed errors rather than invented empty searches', async () => {
  for (const [status, code] of [[401, 'authentication'], [403, 'authentication'], [402, 'quota'], [429, 'rate-limit'], [432, 'quota'], [500, 'http'], [302, 'http']] as const) {
    let requests = 0;
    const provider = createSearchProvider(config, { fetch: async () => { requests++; return Response.json({ error: key }, { status }); } });
    await assert.rejects(provider.search({ query: 'x' }), (error: unknown) => {
      errorCode(code)(error); assert.equal((error as SearchProviderError).status, status); return true;
    });
    assert.equal(requests, 1, 'errors are not automatically retried');
  }
  for (const response of [new Response('<html>gateway</html>', { headers: { 'content-type': 'text/html' } }),
    Response.json({ error: key, results: [] }), Response.json({}), Response.json({ results: [{}] }),
    Response.json({ results: [{ url: 'https://example.test/', title: 3 }] }),
    Response.json({ results: [{ url: 'file:///C:/private' }] }),
    new Response('bad json', { headers: { 'content-type': 'application/json' } }),
    new Response(new Uint8Array([0xc3, 0x28]), { headers: { 'content-type': 'application/json' } })]) {
    const provider = createSearchProvider(config, { fetch: async () => response });
    await assert.rejects(provider.search({ query: 'x' }), errorCode('invalid-response'));
  }
  const redirected = Response.json({ results: [] }); Object.defineProperty(redirected, 'redirected', { value: true });
  await assert.rejects(createSearchProvider(config, { fetch: async () => redirected }).search({ query: 'x' }), errorCode('invalid-response'));
  await assert.rejects(createSearchProvider(config, { fetch: async () => { throw new Error(`request error ${key}`); } }).search({ query: 'x' }), errorCode('network'));
});

test('response byte limits cancel declared and streaming oversized bodies', async () => {
  for (const declared of [true, false]) {
    let canceled = 0;
    const response = new Response(new ReadableStream<Uint8Array>({ start(controller) {
      if (!declared) controller.enqueue(new Uint8Array(SEARCH_MAX_RESPONSE_BYTES + 1));
    }, cancel() { ++canceled; } }), { headers: { 'content-type': 'application/json',
      ...declared ? { 'content-length': String(SEARCH_MAX_RESPONSE_BYTES + 1) } : {} } });
    const provider = createSearchProvider(config, { fetch: async () => response });
    await assert.rejects(provider.search({ query: 'x' }), errorCode('response-too-large')); assert.equal(canceled, 1);
  }
});

test('caller stop and deadline abort the actual request and settle a stalled response body', async () => {
  for (const phase of ['headers', 'body'] as const) for (const cause of ['caller', 'deadline'] as const) {
    const entered = Promise.withResolvers<void>(); const caller = new AbortController(); let observed: AbortSignal | undefined; let canceled = 0;
    const provider = createSearchProvider(config, { timeoutMs: cause === 'deadline' ? 20 : 500,
      fetch: async (_input, init) => {
        observed = init!.signal!; entered.resolve();
        if (phase === 'body') return new Response(new ReadableStream<Uint8Array>({ start(controller) {
          controller.enqueue(new TextEncoder().encode('{"results":['));
        }, cancel() { ++canceled; } }), { headers: { 'content-type': 'application/json' } });
        await new Promise<void>((_resolve, reject) => observed!.addEventListener('abort', () => reject(new Error(key)), { once: true }));
        throw new Error('unreachable');
      } });
    const searching = provider.search({ query: 'x' }, caller.signal);
    const rejected = assert.rejects(searching, errorCode(cause === 'caller' ? 'canceled' : 'timeout'));
    await entered.promise;
    if (cause === 'caller') { await Promise.resolve(); caller.abort(new Error(key)); }
    await rejected; assert.equal(observed?.aborted, true);
    if (phase === 'body') assert.equal(canceled, 1);
  }
});

test('a response that arrives after cancellation cannot become sources or trigger a retry', async () => {
  const entered = Promise.withResolvers<void>(); const release = Promise.withResolvers<Response>(); const caller = new AbortController(); let requests = 0;
  const provider = createSearchProvider(config, { fetch: async () => { ++requests; entered.resolve(); return release.promise; } });
  const searching = provider.search({ query: '资料' }, caller.signal); const rejected = assert.rejects(searching, errorCode('canceled'));
  await entered.promise; caller.abort(new Error(key));
  release.resolve(Response.json({ results: [{ url: 'https://example.test/late', content: 'late excerpt must not be accepted' }] }));
  await rejected; assert.equal(requests, 1);
});
