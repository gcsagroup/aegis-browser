import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import type {Context} from '@deepseek-ai/cordis';
import type {} from '@deepseek-ai/dsh-settings';
import type {} from '@deepseek-ai/dsh-api-session-controller';
import type {ModelCatalog, ModelCatalogModel} from '@deepseek-ai/dsh-api-session-controller/types';
import type {PiAiProviderProfile} from '@deepseek-ai/dsh-llm-pi-ai';
import {createModelCatalogMetadata} from '../src/host/model-catalog-metadata.ts';

// Controlled module tests: no Profile, real credentials, network or generation.
// All fetches are replaced per test; mocks are restored by node:test.
type Group = readonly [provider: string, models: readonly string[]];
interface Descriptor {
  ns: string;
  revision: number;
  value: {providers: Record<string, PiAiProviderProfile>};
}
interface RequestFact {url: string; model: string; authorization: string | null; signal: AbortSignal}
const high: ModelCatalogModel['reasoning'] = {
  efforts: [{id: 'low', name: 'low'}, {id: 'high', name: 'high'}], defaultEffort: 'high',
};
const binary: ModelCatalogModel['reasoning'] = {
  efforts: [{id: 'off', name: 'off'}, {id: 'medium', name: 'medium'}], defaultEffort: 'medium',
};
const catalog = (groups: readonly Group[]): ModelCatalog => ({
  default: {provider: groups[0]![0], model: groups[0]![1][0]!},
  routableProviders: groups.map(([id]) => id),
  groups: groups.map(([id, models]) => ({id, name: id, models: models.map(id => ({id, name: id}))})),
  failures: [],
});
const response = () => Response.json({thinking: {values: ['low', 'high'], default: 'high'}});
function request(input: unknown, init?: RequestInit): RequestFact {
  assert.equal(String(input), 'https://ollama.com/api/show');
  assert.ok(init); assert.equal(init.method, 'POST'); assert.equal(init.redirect, 'error');
  assert.ok(init.signal); assert.equal(new Headers(init.headers).get('content-type'), 'application/json');
  return {url: String(input), model: (JSON.parse(String(init.body)) as {model: string}).model,
    authorization: new Headers(init.headers).get('authorization'), signal: init.signal};
}
function held(signal: AbortSignal): Promise<Response> {
  return new Promise((_resolve, reject) => {
    if (signal.aborted) {reject(signal.reason); return;}
    signal.addEventListener('abort', () => reject(signal.reason), {once: true});
  });
}
function fixture(t: TestContext, groups: readonly Group[] = [['provider', ['a']]]) {
  let descriptor: Descriptor = {ns: 'model-providers', revision: 1, value: {providers: Object.fromEntries(
    groups.map(([id, models]) => [id, {api: 'openai-completions', baseURL: 'https://ollama.com/v1',
      apiKeyEnv: 'UNIT_KEY_A', models: models.map(id => ({id}))} satisfies PiAiProviderProfile]),
  )}};
  let official = catalog(groups), writes = 0, freshCatalogs = 0;
  const credentialRefs: string[] = [];
  const credentials = new Map([['UNIT_KEY_A', 'UNIT_ONLY_A'], ['UNIT_KEY_B', 'UNIT_ONLY_B']]);
  const host = {
    settings: {describe: () => [descriptor], mutate() {++writes; throw new Error('metadata must not write settings');}},
    credentials: {async resolve(ref: string) {credentialRefs.push(ref); const value = credentials.get(ref); return value === undefined ? undefined : {value};}},
    agentDefaultModel: {saveSelection() {++writes; throw new Error('metadata must not change the default');}},
    sessionController: {async modelCatalog() {++freshCatalogs; return structuredClone(official);}},
  } as unknown as Context;
  const service = createModelCatalogMetadata(host);
  t.after(() => {service.dispose(); assert.equal(writes, 0, 'metadata lookup never changes settings or the default');});
  return {service, initial: catalog(groups), credentialRefs, descriptor: () => descriptor,
    freshCatalogs: () => freshCatalogs,
    replace(next: Descriptor, fresh: ModelCatalog = official) {descriptor = next; official = structuredClone(fresh);},
  };
}

test('catalog metadata enriches the exact model once and a cache hit preserves the official catalog', async t => {
  const f = fixture(t), calls: RequestFact[] = [], initial = structuredClone(f.initial);
  t.mock.method(globalThis, 'fetch', async (input: unknown, init?: RequestInit) => {calls.push(request(input, init)); return response();});
  const first = await f.service.enrich(f.initial, new AbortController().signal);
  const second = await f.service.enrich(f.initial, new AbortController().signal);
  assert.deepEqual(first.groups[0]!.models[0]!.reasoning, high); assert.deepEqual(second, first);
  assert.equal(calls.length, 1); assert.equal(calls[0]!.model, 'a');
  assert.deepEqual(f.credentialRefs, ['UNIT_KEY_A']); assert.equal(calls[0]!.authorization, 'Bearer UNIT_ONLY_A');
  assert.deepEqual(first.default, initial.default); assert.deepEqual(first.routableProviders, initial.routableProviders);
  assert.deepEqual(first.failures, initial.failures); assert.deepEqual(f.initial, initial, 'the official input snapshot is not mutated');
});

test('cached metadata never overrides an explicit false or a manually declared reasoning map', async t => {
  const f = fixture(t); let calls = 0;
  t.mock.method(globalThis, 'fetch', async (input: unknown, init?: RequestInit) => {request(input, init); ++calls; return response();});
  await f.service.enrich(f.initial, new AbortController().signal);
  const disabled = structuredClone(f.descriptor()); disabled.revision++;
  disabled.value.providers.provider!.models![0]!.reasoningEfforts = false; f.replace(disabled);
  assert.deepEqual(await f.service.enrich(f.initial, new AbortController().signal), f.initial);
  const manual = structuredClone(disabled); manual.revision++;
  manual.value.providers.provider!.models![0]!.reasoningEfforts = {low: 'low'};
  const declared: ModelCatalog = {...f.initial, groups: [{...f.initial.groups[0]!,
    models: [{id: 'a', name: 'a', reasoning: {efforts: [{id: 'low', name: 'Manual effort'}]}}]}]};
  f.replace(manual, declared);
  assert.deepEqual(await f.service.enrich(declared, new AbortController().signal), declared);
  assert.equal(calls, 1, 'explicit settings do not trigger another metadata lookup');
});

test('caller cancellation rejects a held metadata lookup and does not publish its result', {timeout: 10_000}, async t => {
  const f = fixture(t), entered = Promise.withResolvers<void>(), caller = new AbortController(); let calls = 0;
  const fetchMock = t.mock.method(globalThis, 'fetch', async (input: unknown, init?: RequestInit) => {
    const fact = request(input, init); ++calls; entered.resolve(); return held(fact.signal);
  });
  const pending = f.service.enrich(f.initial, caller.signal); await entered.promise;
  const stopped = new DOMException('controlled caller stop', 'AbortError'); caller.abort(stopped);
  await assert.rejects(pending, error => error === stopped);
  fetchMock.mock.mockImplementation(async (input: unknown, init?: RequestInit) => {request(input, init); ++calls; return response();});
  const retry = await f.service.enrich(f.initial, new AbortController().signal);
  assert.deepEqual(retry.groups[0]!.models[0]!.reasoning, high);
  assert.equal(calls, 2, 'a cancelled lookup cannot leave a successful cache entry');
});

test('an internal timeout after configuration changes cannot republish old cached reasoning', {timeout: 10_000}, async t => {
  const f = fixture(t, [['provider', ['a', 'b']]]); let calls = 0;
  const fetchMock = t.mock.method(globalThis, 'fetch', async (input: unknown, init?: RequestInit) => {request(input, init); ++calls; return response();});
  await f.service.enrich(catalog([['provider', ['a']]]), new AbortController().signal);
  const deadline = new AbortController(), entered = Promise.withResolvers<void>();
  t.mock.method(AbortSignal, 'timeout', () => deadline.signal);
  fetchMock.mock.mockImplementation(async (input: unknown, init?: RequestInit) => {
    const fact = request(input, init); ++calls; assert.equal(fact.model, 'b'); entered.resolve(); return held(fact.signal);
  });
  const pending = f.service.enrich(f.initial, new AbortController().signal); await entered.promise;
  const changed = structuredClone(f.descriptor()); changed.revision++;
  changed.value.providers.provider!.models![0]!.reasoningEfforts = false; f.replace(changed, f.initial);
  deadline.abort(new DOMException('controlled metadata deadline', 'TimeoutError'));
  const actual = await pending;
  assert.deepEqual(actual, f.initial, 'the new official directory wins even when the optional query failed');
  assert.equal(actual.groups[0]!.models[0]!.reasoning, undefined);
  assert.equal(f.freshCatalogs(), 1); assert.equal(calls, 2);
});

test('exhausting the total metadata deadline never starts a later provider lookup', async t => {
  const f = fixture(t, [['p1', ['a']], ['p2', ['b']], ['p3', ['c']]]);
  const deadlines: AbortController[] = [], calls: string[] = [];
  t.mock.method(AbortSignal, 'timeout', () => {const controller = new AbortController(); deadlines.push(controller); return controller.signal;});
  t.mock.method(globalThis, 'fetch', async (input: unknown, init?: RequestInit) => {
    const fact = request(input, init); calls.push(fact.model);
    if (fact.model === 'a') {
      deadlines[0]!.abort(new DOMException('controlled total deadline', 'TimeoutError'));
      throw fact.signal.reason;
    }
    return response();
  });
  const actual = await f.service.enrich(f.initial, new AbortController().signal);
  assert.deepEqual(calls, ['a'], 'later providers cannot receive a renewed time budget');
  assert.deepEqual(actual, f.initial, 'a completed deadline does not manufacture capabilities for unqueried models');
});

test('invalid service reasoning stays unknown and repeated reads do not retry immediately', async t => {
  const f = fixture(t); let calls = 0;
  t.mock.method(globalThis, 'fetch', async (input: unknown, init?: RequestInit) => {
    request(input, init); ++calls;
    return Response.json({thinking: {values: ['made-up-level'], default: 'made-up-level'}});
  });
  for (let read = 0; read < 2; read++) assert.deepEqual(await f.service.enrich(f.initial, new AbortController().signal), f.initial);
  assert.equal(calls, 1, 'an unknown response is not an explicit false and does not create an immediate retry loop');
});

test('changing the credential reference refreshes capability and a gateway cannot reuse the old endpoint cache', async t => {
  const f = fixture(t), calls: RequestFact[] = [];
  t.mock.method(globalThis, 'fetch', async (input: unknown, init?: RequestInit) => {
    const fact = request(input, init); calls.push(fact);
    return fact.authorization === 'Bearer UNIT_ONLY_B'
      ? Response.json({thinking: {values: [false, true], default: true}}) : response();
  });
  assert.deepEqual((await f.service.enrich(f.initial, new AbortController().signal)).groups[0]!.models[0]!.reasoning, high);
  const newKey = structuredClone(f.descriptor()); newKey.revision++;
  newKey.value.providers.provider!.apiKeyEnv = 'UNIT_KEY_B'; f.replace(newKey);
  assert.deepEqual((await f.service.enrich(f.initial, new AbortController().signal)).groups[0]!.models[0]!.reasoning, binary);
  assert.deepEqual(f.credentialRefs, ['UNIT_KEY_A', 'UNIT_KEY_B']);
  assert.deepEqual(calls.map(call => call.authorization), ['Bearer UNIT_ONLY_A', 'Bearer UNIT_ONLY_B']);
  const gateway = structuredClone(newKey); gateway.revision++;
  gateway.value.providers.provider!.baseURL = 'https://ollama.com.example.test/v1'; f.replace(gateway);
  assert.deepEqual(await f.service.enrich(f.initial, new AbortController().signal), f.initial);
  assert.equal(calls.length, 2, 'a non-exact gateway receives no lookup and inherits no official endpoint capability');
});

test('cancelling one concurrent caller does not cancel another caller or its usable cache result', {timeout: 10_000}, async t => {
  const f = fixture(t), entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const caller = new AbortController(); let calls = 0;
  t.mock.method(globalThis, 'fetch', async (input: unknown, init?: RequestInit) => {
    const fact = request(input, init); ++calls; entered.resolve();
    await Promise.race([release.promise, held(fact.signal)]); return response();
  });
  const first = f.service.enrich(f.initial, caller.signal); await entered.promise;
  const second = f.service.enrich(f.initial, new AbortController().signal);
  try {
    const stopped = new DOMException('controlled first caller stop', 'AbortError'); caller.abort(stopped);
    await assert.rejects(first, error => error === stopped); release.resolve();
    assert.deepEqual((await second).groups[0]!.models[0]!.reasoning, high);
    const completedCalls = calls;
    assert.deepEqual((await f.service.enrich(f.initial, new AbortController().signal)).groups[0]!.models[0]!.reasoning, high);
    assert.equal(calls, completedCalls, 'the surviving caller can populate a reusable cache');
  } finally {release.resolve(); await Promise.allSettled([first, second]);}
});
