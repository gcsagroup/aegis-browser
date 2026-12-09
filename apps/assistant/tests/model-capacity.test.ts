import assert from 'node:assert/strict';
import {test} from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import {discoverCloudCapacities} from '../src/host/model-capacity.ts';

test('Ollama thinking controls are discovered even after context and image capability are known', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({thinking: {values: [false, 'low', 'high', 'max'], default: 'high'}}));
  const result = await discoverCloudCapacities([{id: 'opaque-model', contextWindow: 8192, inputModalities: ['text']}],
    'https://ollama.com/v1', undefined, new AbortController().signal);
  assert.deepEqual((result.models[0] as unknown as {thinking?: unknown}).thinking,
    {values: [false, 'low', 'high', 'max'], default: 'high'});
});

test('official image capability is discovered even when the context budget is already known', async t => {
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => {calls++; return Response.json({capabilities: ['completion', 'vision']});});
  const original = [{id: 'opaque-model-id', contextWindow: 8192}];
  const result = await discoverCloudCapacities(original, 'https://ollama.com/v1', undefined, new AbortController().signal);
  assert.equal(calls, 1, 'a known context length must not suppress capability discovery');
  assert.deepEqual(result.models, [{...original[0], inputModalities: ['text', 'image']}]);
  assert.deepEqual(original, [{id: 'opaque-model-id', contextWindow: 8192}], 'discovery cannot mutate the caller directory');
});

test('explicit refresh replaces stale image declarations in both directions, including fully populated metadata', async t => {
  const requests: string[] = [];
  t.mock.method(globalThis, 'fetch', async (_url: string, init?: RequestInit) => {
    const model = JSON.parse(init!.body as string).model as string; requests.push(model);
    return Response.json({capabilities: model === 'became-visual' ? ['completion', 'vision'] : ['completion']});
  });
  const thinking = {values: [false, true], default: false} as const;
  const original = [
    {id: 'became-visual', contextWindow: 8192, inputModalities: ['text'] as const, thinking: {values: [...thinking.values], default: thinking.default}},
    {id: 'became-text', contextWindow: 8192, inputModalities: ['text', 'image'] as const, thinking: {values: [...thinking.values], default: thinking.default}},
  ];
  const result = await discoverCloudCapacities(original, 'https://ollama.com/v1', undefined, new AbortController().signal);
  assert.deepEqual(requests.sort(), ['became-text', 'became-visual']);
  assert.deepEqual(result.models.map(model => model.inputModalities), [['text', 'image'], ['text']]);
  assert.deepEqual(original.map(model => model.inputModalities), [['text'], ['text', 'image']], 'caller snapshots stay unchanged');
});

test('explicit text capability and absent or malformed capabilities remain distinguishable', async t => {
  const responses = [{capabilities: ['completion']}, {capabilities: []}, {capabilities: ['vision', 7]}, {capabilities: 'vision'}];
  t.mock.method(globalThis, 'fetch', async () => Response.json(responses.shift()));
  const models = Array.from({length: 4}, (_, i) => ({id: 'opaque-' + i, contextWindow: 8192}));
  const result = await discoverCloudCapacities(models, 'https://ollama.com/v1', undefined, new AbortController().signal);
  assert.deepEqual(result.models, [{...models[0], inputModalities: ['text']}, ...models.slice(1)]);
});

test('explicit official cloud refresh replaces cached capacity with the service fact without guessing by model name', async t => {
  const requests: {url: string; init?: RequestInit}[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init?: RequestInit) => {
    requests.push({url, init});
    return Response.json({model_info: {'general.architecture': 'gemma4', 'gemma4.context_length': 262144}});
  });
  const original = [{id: 'gemma4:31b'}, {id: 'explicit-budget', contextWindow: 8192, inputModalities: ['text'] as const}];
  const result = await discoverCloudCapacities(original, 'https://ollama.com/v1', 'TEST_ONLY_KEY', new AbortController().signal);
  assert.deepEqual(result.models, [{id: 'gemma4:31b', contextWindow: 262144}, {...original[1], contextWindow: 262144}]);
  assert.equal(result.unconfirmed, 0); assert.deepEqual(original, [{id: 'gemma4:31b'}, {id: 'explicit-budget', contextWindow: 8192, inputModalities: ['text']}]);
  assert.equal(requests.length, 2, 'known capacity still needs thinking metadata'); assert.equal(requests[0]!.url, 'https://ollama.com/api/show');
  assert.deepEqual(JSON.parse(requests[1]!.init!.body as string), {model: 'explicit-budget'});
  assert.equal(requests[0]!.init!.redirect, 'error');
  assert.deepEqual(JSON.parse(requests[0]!.init!.body as string), {model: 'gemma4:31b'});
  assert.equal(new Headers(requests[0]!.init!.headers).get('authorization'), 'Bearer TEST_ONLY_KEY');
});

test('official architecture strings are opaque metadata keys, including hyphens and dots', async t => {
  const reported = new Map([
    ['muse-spark-open', {architecture: 'muse-spark', contextWindow: 1048576}],
    ['kimi-k2.6', {architecture: 'kimi-k2', contextWindow: 262144}],
    ['minimax-m3', {architecture: 'minimax-m3', contextWindow: 512000}],
    ['glm-5.2', {architecture: 'glm5.2', contextWindow: 1048576}],
  ]);
  t.mock.method(globalThis, 'fetch', async (_url: string, init?: RequestInit) => {
    const detail = reported.get(JSON.parse(init!.body as string).model)!;
    return Response.json({model_info: {'general.architecture': detail.architecture,
      [detail.architecture + '.context_length']: detail.contextWindow}});
  });
  const result = await discoverCloudCapacities([...reported.keys()].map(id => ({id})),
    'https://ollama.com/v1', undefined, new AbortController().signal);
  assert.deepEqual(result.models, [...reported].map(([id, detail]) => ({id, contextWindow: detail.contextWindow})));
  assert.equal(result.unconfirmed, 0);
});

test('architecture must be a bounded nonempty string with its own exact capacity field', async t => {
  const metadata = [
    {'general.architecture': '', '.context_length': 262144},
    {'general.architecture': 42, '42.context_length': 262144},
    {'general.architecture': 'x'.repeat(81), ['x'.repeat(81) + '.context_length']: 262144},
    {'general.architecture': 'actual', 'other.context_length': 262144},
    {'general.architecture': 'inherited'},
  ];
  Object.defineProperty(Object.prototype, 'inherited.context_length', {value: 262144, configurable: true});
  try {
    t.mock.method(globalThis, 'fetch', async () => Response.json({model_info: metadata.shift()}));
    const models = Array.from({length: 5}, (_, n) => ({id: 'unconfirmed-' + n}));
    assert.deepEqual(await discoverCloudCapacities(models, 'https://ollama.com/v1', undefined,
      new AbortController().signal), {models, unconfirmed: 5});
  } finally {Reflect.deleteProperty(Object.prototype, 'inherited.context_length');}
});

test('a proxy, local Ollama or lookalike host never inherits the official cloud maximum', async t => {
  let calls = 0; t.mock.method(globalThis, 'fetch', async () => {calls++; throw new Error('must not request');});
  for (const url of ['http://localhost:11434/v1', 'https://gateway.example/v1', 'https://ollama.com.evil.test/v1', 'http://ollama.com/v1', 'https://ollama.com/other/v1']) {
    assert.deepEqual(await discoverCloudCapacities([{id: 'gemma4:31b'}], url, 'TEST_ONLY_KEY', new AbortController().signal), {models: [{id: 'gemma4:31b'}], unconfirmed: 0});
  }
  assert.equal(calls, 0);
});

test('missing, mismatched, invalid and failed detail responses preserve the directory without guessed capacities', async t => {
  const responses = [Response.json({model_info: {'general.architecture': 'x', 'y.context_length': 1000000}}),
    Response.json({model_info: {'general.architecture': 'x', 'x.context_length': '1000000'}}),
    Response.json({model_info: {'general.architecture': 'x', 'x.context_length': 99999999}}),
    new Response('SECRET_KEY_AND_BODY', {status: 503}), new Response('not json')];
  t.mock.method(globalThis, 'fetch', async () => responses.shift()!);
  const models = Array.from({length: 5}, (_, n) => ({id: 'model-' + n}));
  const result = await discoverCloudCapacities(models, 'https://ollama.com/v1/', 'TEST_ONLY_KEY', new AbortController().signal);
  assert.deepEqual(result.models, models); assert.equal(result.unconfirmed, 5);
  assert.doesNotMatch(JSON.stringify(result), /SECRET|TEST_ONLY_KEY/);
});

test('metadata work has a total request budget and bounded concurrency even for a large directory', async t => {
  let calls = 0, pending = 0, maximum = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    calls++; pending++; maximum = Math.max(maximum, pending); await delay(2); pending--;
    return Response.json({model_info: {'general.architecture': 'x', 'x.context_length': 65536}});
  });
  const models = Array.from({length: 1000}, (_, n) => ({id: 'model-' + n}));
  const result = await discoverCloudCapacities(models, 'https://ollama.com/v1', undefined, new AbortController().signal);
  assert.equal(result.models.length, 1000); assert.equal(calls, 32); assert.ok(maximum <= 4); assert.equal(result.unconfirmed, 968);
});

test('declared and streamed oversized detail bodies are canceled rather than read without limit', async t => {
  let canceled = 0, calls = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    calls++;
    return new Response(new ReadableStream({pull(controller) {controller.enqueue(new Uint8Array(65536));}, cancel() {canceled++;}}),
      calls === 1 ? {headers: {'Content-Length': '1048576'}} : undefined);
  });
  const models = [{id: 'declared'}, {id: 'streamed'}];
  const result = await discoverCloudCapacities(models, 'https://ollama.com/v1', undefined, new AbortController().signal);
  assert.deepEqual(result.models, models); assert.equal(result.unconfirmed, 2); assert.equal(canceled, 2);
});

test('caller cancellation propagates to in-flight detail requests and rejects the result', async t => {
  const controller = new AbortController(), entered = Promise.withResolvers<void>(); let aborted = 0;
  t.mock.method(globalThis, 'fetch', async (_url: string, init?: RequestInit) => {
    entered.resolve();
    return new Promise<Response>((_resolve, reject) => init!.signal!.addEventListener('abort', () => {aborted++; reject(init!.signal!.reason);}, {once: true}));
  });
  const pending = discoverCloudCapacities([{id: 'slow'}], 'https://ollama.com/v1', undefined, controller.signal);
  await entered.promise; controller.abort();
  await assert.rejects(pending, {name: 'AbortError'}); assert.equal(aborted, 1);
});
