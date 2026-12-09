import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {startAssistantHost} from '../src/host/host.ts';
import {createModelSettings} from '../src/host/model-settings.ts';

async function setup(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'aegis-capacity-'));
  const host = await startAssistantHost({dataRoot: root, skills: false, contextualTitles: false});
  t.after(async () => {await host.fiber.dispose(); assert.equal(dirname(resolve(root)), resolve(tmpdir())); await rm(root, {recursive: true, force: true});});
  const manager = createModelSettings(host);
  host.llm.discoverModels = async () => [{id: 'cloud-model'}];
  const discover = (signal?: AbortSignal) => manager.handle({op: 'discover', draft: {
    name: '', api: 'openai-completions', baseURL: 'https://ollama.com/v1', auth: 'key', apiKey: 'TEST_ONLY_CAP_KEY', models: [],
  }}, signal);
  return {host, manager, discover};
}

test('Host discovery enriches the actual directory and leaves settings untouched until save', {timeout: 30000}, async t => {
  const h = await setup(t);
  t.mock.method(globalThis, 'fetch', async () => Response.json({model_info: {'general.architecture': 'x', 'x.context_length': 1048576}}));
  const result = await h.discover(); assert.ok(result.ok); assert.equal(result.models?.[0]?.contextWindow, 1048576);
  const state = await h.manager.handle({op: 'state'}); assert.ok(state.ok); assert.deepEqual(state.state?.providers, []);
});

test('declared image capability survives discovery, official save and resolved model admission metadata', {timeout: 30000}, async t => {
  const h = await setup(t);
  t.mock.method(globalThis, 'fetch', async () => Response.json({capabilities: ['completion', 'vision'],
    model_info: {'general.architecture': 'x', 'x.context_length': 8192}}));
  const found = await h.discover(); assert.ok(found.ok && found.models?.length);
  const state = await h.manager.handle({op: 'state'}); assert.ok(state.ok && state.state);
  const saved = await h.manager.handle({op: 'save', revision: state.state.revision, draft: {
    name: 'TEST ONLY capability provider', api: 'openai-completions', baseURL: 'https://ollama.com/v1',
    auth: 'key', apiKey: 'TEST_ONLY_CAP_KEY', models: found.models.map(model => ({id: model.id,
      contextWindow: model.contextWindow ?? 32768, maxTokens: 512, images: model.inputModalities?.includes('image') ?? false})),
  }});
  assert.ok(saved.ok && saved.state); assert.equal(saved.state.providers[0]!.models[0]!.images, true);
  const info = await h.host.llm.resolveModelInfo(saved.state.providers[0]!.id, 'cloud-model');
  assert.deepEqual(info.inputModalities, ['text', 'image'], 'the official adapter must expose image capability to prompt admission');
});

test('Host keeps the directory and gives a safe notice when optional metadata fails', {timeout: 30000}, async t => {
  const h = await setup(t);
  t.mock.method(globalThis, 'fetch', async () => new Response('TEST_ONLY_CAP_KEY SECRET_BODY', {status: 500}));
  const result = await h.discover(); assert.ok(result.ok); assert.deepEqual(result.models, [{id: 'cloud-model'}]);
  assert.match(result.notice!, /上下文容量未获取/); assert.doesNotMatch(JSON.stringify(result), /TEST_ONLY_CAP_KEY|SECRET_BODY/);
});

test('optional metadata hitting the shared discovery deadline preserves the confirmed directory', {timeout: 30000}, async t => {
  const h = await setup(t), timeout = AbortSignal.timeout.bind(AbortSignal);
  t.mock.method(AbortSignal, 'timeout', (ms: number) => timeout(ms === 15000 ? 15 : ms));
  t.mock.method(globalThis, 'fetch', async (_url: string, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
    init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason), {once: true});
  }));
  // Native timeout signals are unref'ed; this only keeps the test process alive.
  const hold = setInterval(() => {}, 1000); t.after(() => clearInterval(hold));
  const result = await h.discover(); assert.ok(result.ok); assert.deepEqual(result.models, [{id: 'cloud-model'}]); assert.match(result.notice!, /上下文容量未获取/);
});

test('user cancellation during metadata rejects adoption instead of returning a late partial directory', {timeout: 30000}, async t => {
  const h = await setup(t), controller = new AbortController(), entered = Promise.withResolvers<void>();
  t.mock.method(globalThis, 'fetch', async (_url: string, init?: RequestInit) => {
    entered.resolve(); return new Promise<Response>((_resolve, reject) => init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason), {once: true}));
  });
  const pending = h.discover(controller.signal); await entered.promise; controller.abort();
  const result = await pending; assert.ok(!result.ok); assert.equal(result.code, 'CANCELLED'); assert.equal('models' in result, false);
});
