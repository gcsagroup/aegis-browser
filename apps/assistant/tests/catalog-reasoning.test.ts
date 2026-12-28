import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp, mkdir, rm} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {createUserMessage, ReasoningEffortId} from '@deepseek-ai/dsh-llm';
import {catalogReasoning} from '../src/host/catalog-reasoning.ts';
import {startAssistantHost} from '../src/host/host.ts';
import {createModelSettings} from '../src/host/model-settings.ts';

test('catalog reasoning needs the exact installed endpoint, protocol and model identity', () => {
  const found = catalogReasoning('openai-completions', 'https://api.deepseek.com/', 'deepseek-flash');
  assert.deepEqual(found.reasoningEfforts, {off: null, low: 'low', high: 'high', max: 'max'});
  assert.equal(found.compat?.thinkingFormat, 'deepseek');
  for (const [api, url, id] of [
    ['openai-completions', 'https://gateway.example.test', 'deepseek-flash'],
    ['openai-completions', 'https://api.deepseek.com/v1', 'deepseek-flash'],
    ['openai-completions', 'https://api.deepseek.com', 'new-unconfirmed-model'],
    ['anthropic-messages', 'https://api.deepseek.com', 'deepseek-flash'],
  ]) assert.deepEqual(catalogReasoning(api!, url!, id!), {});
});

test('normal saved user route exposes official efforts and uses their real DSH wire mapping', {timeout: 30_000}, async t => {
  // Real official Host, settings and encoder. All HTTP is intercepted locally;
  // no paid generation (including high/max) or credential is sent to a service.
  const base = fileURLToPath(new URL('../.artifacts/catalog-reasoning/', import.meta.url)); await mkdir(base, {recursive: true});
  const dataRoot = await mkdtemp(join(base, 'profile-'));
  const host = await startAssistantHost({dataRoot, skills: false, contextualTitles: false});
  t.after(async () => {await host.fiber.dispose(); await rm(dataRoot, {recursive: true, force: true});});
  const settings = createModelSettings(host), initial = await settings.handle({op: 'state'}); assert.ok(initial.ok && initial.state);
  const saved = await settings.handle({op: 'save', revision: initial.state.revision, draft: {name: '官方目录测试', api: 'openai-completions', baseURL: 'https://api.deepseek.com',
    auth: 'key', apiKey: 'TEST_ONLY_REASONING_KEY', models: [{id: 'deepseek-flash', contextWindow: 1048576, maxTokens: 4096, images: true}]}});
  assert.ok(saved.ok && saved.state);
  const provider = saved.state.providers[0]!.id; assert.match(provider, /^aegis-user-/);
  const info = await host.llm.resolveModelInfo(provider, 'deepseek-flash');
  assert.deepEqual(info.reasoning?.efforts.map(effort => effort.id), ['off', 'low', 'high', 'max']);
  assert.equal(info.context?.contextWindow, 1048576, 'catalog reasoning must not replace confirmed capacity');
  const calls: Record<string, unknown>[] = []; let expectedEndpoint = 'https://api.deepseek.com/chat/completions';
  t.mock.method(globalThis, 'fetch', async (input: unknown, init?: RequestInit) => {
    assert.equal(String(input), expectedEndpoint);
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer TEST_ONLY_REASONING_KEY');
    calls.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
    return new Response('data: '+JSON.stringify({id: 'test', object: 'chat.completion.chunk', model: 'deepseek-flash', choices: [{index: 0, delta: {role: 'assistant', content: 'OK'}, finish_reason: 'stop'}]})+'\n\ndata: [DONE]\n\n', {headers: {'content-type': 'text/event-stream'}});
  });
  for (const effort of [undefined, 'off', 'low', 'high', 'low']) {
    const call = await host.llm.prepareCall({provider, model: 'deepseek-flash', maxTokens: 64, ...effort ? {reasoningEffort: ReasoningEffortId(effort)} : {}});
    for await (const _ of call.stream({...call.config, messages: [createUserMessage({source: {kind: 'user'}, content: [{type: 'text', text: 'OK'}]})]})) { /* consume actual SDK stream */ }
  }
  assert.equal(calls.length, 5);
  assert.deepEqual(calls.map(call => call.thinking), [{type: 'disabled'}, {type: 'disabled'}, {type: 'enabled'}, {type: 'enabled'}, {type: 'enabled'}]);
  assert.deepEqual(calls.map(call => call.reasoning_effort), [undefined, undefined, 'low', 'high', 'low']);

  const alias = await settings.handle({op: 'save', revision: saved.state.revision, draft: {name: '官方别名测试', api: 'openai-completions', baseURL: 'https://inference.baseten.co/v1',
    auth: 'key', apiKey: 'TEST_ONLY_REASONING_KEY', models: [{id: 'zai-org/GLM-5.2', contextWindow: 200000, maxTokens: 4096, images: false}]}});
  assert.ok(alias.ok && alias.state); const aliasProvider = alias.state.providers.find(row => row.baseURL === 'https://inference.baseten.co/v1')!.id;
  expectedEndpoint = 'https://inference.baseten.co/v1/chat/completions'; calls.length = 0;
  for (const effort of ['off', 'high']) {
    const call = await host.llm.prepareCall({provider: aliasProvider, model: 'zai-org/GLM-5.2', maxTokens: 64, reasoningEffort: ReasoningEffortId(effort)});
    for await (const _ of call.stream({...call.config, messages: [createUserMessage({source: {kind: 'user'}, content: [{type: 'text', text: 'OK'}]})]})) { /* real encoder, intercepted HTTP */ }
  }
  assert.deepEqual(calls.map(call => call.reasoning_effort), ['none', 'high']);
  assert.deepEqual(calls.map(call => call.chat_template_args), [{enable_thinking: false}, {enable_thinking: true}]);

  // Existing route-level switches retain their lower-layer inheritance;
  // a partial model compat keeps its explicit field and gets only other gaps.
  const descriptor = host.settings.describe().find(row => row.ns === 'model-providers')!;
  const route = (descriptor.value as {providers: Record<string, Record<string, unknown>>}).providers[provider]!;
  await host.settings.mutate('model-providers', [{op: 'set', path: ['providers', provider], value: {...route,
    compat: {thinkingFormat: 'qwen-chat-template'}, models: [{id: 'deepseek-flash', contextWindow: 1048576, maxTokens: 4096, input: ['text', 'image'], compat: {supportsStore: true}}]}}], descriptor.revision);
  const prior = await settings.handle({op: 'state'}); assert.ok(prior.ok && prior.state);
  const edited = await settings.handle({op: 'save', revision: prior.state.revision, draft: {id: provider, name: '保留显式设置', api: 'openai-completions', baseURL: 'https://api.deepseek.com',
    auth: 'key', models: [{id: 'deepseek-flash', contextWindow: 1048576, maxTokens: 4096, images: true}]}}); assert.ok(edited.ok);
  const after = host.settings.describe().find(row => row.ns === 'model-providers')!.value as {providers: Record<string, {compat: {thinkingFormat: string}; models: {compat: {supportsStore: boolean; thinkingFormat?: string; requiresReasoningContentOnAssistantMessages: boolean}}[]}>};
  assert.equal(after.providers[provider]!.compat.thinkingFormat, 'qwen-chat-template');
  assert.equal(after.providers[provider]!.models[0]!.compat.thinkingFormat, undefined, 'inferred model field cannot shadow explicit route field');
  assert.equal(after.providers[provider]!.models[0]!.compat.supportsStore, true);
  assert.equal(after.providers[provider]!.models[0]!.compat.requiresReasoningContentOnAssistantMessages, true);
});

test('custom routes keep native DSH levels across protocols and discovery keeps served limits', async t => {
  const base = fileURLToPath(new URL('../.artifacts/catalog-reasoning/', import.meta.url)); await mkdir(base, {recursive: true});
  const dataRoot = await mkdtemp(join(base, 'profile-'));
  const host = await startAssistantHost({dataRoot, skills: false, contextualTitles: false});
  t.after(async () => {await host.fiber.dispose(); await rm(dataRoot, {recursive: true, force: true});});
  const settings = createModelSettings(host);
  for (const [api, baseURL, id, native] of [
    ['openai-responses', 'https://api.openai.com/v1', 'gpt-5-mini', 'openai'],
    ['anthropic-messages', 'https://api.anthropic.com', 'claude-sonnet-4-6', 'anthropic'],
    ['google-generative-ai', 'https://generativelanguage.googleapis.com/v1beta', 'gemini-2.5-flash', 'google'],
  ] as const) {
    const draft = {api, baseURL, name: native, auth: 'key' as const, apiKey: 'TEST_ONLY', models: []};
    const discovery = t.mock.method(host.llm, 'discoverModels', async () => [{id, contextWindow: 65536}, {id: 'unknown'}]);
    const found = await settings.handle({op: 'discover', draft});
    discovery.mock.restore();
    assert.ok(found.ok && found.models);
    assert.equal(found.models[0]?.contextWindow, 65536);
    assert.deepEqual(found.models[0]?.inputModalities, ['text', 'image']);
    assert.deepEqual(found.models[1], {id: 'unknown'});
    const state = await settings.handle({op: 'state'}); assert.ok(state.ok && state.state);
    const saved = await settings.handle({op: 'save', revision: state.state.revision, draft: {...draft,
      models: [{id, contextWindow: 65536, maxTokens: 4096, images: true}]}});
    assert.ok(saved.ok && saved.state, JSON.stringify(saved));
    const route = saved.state.providers.find(row => row.baseURL === baseURL)!.id;
    const info = await host.llm.resolveModelInfo(route, id);
    const descriptor = host.settings.describe().find(row => row.ns === 'model-providers');
    assert.ok(descriptor);
    await host.settings.mutate('model-providers', [{op: 'set', path: ['providers', native], value: {api, baseURL, apiKeyEnv: (descriptor.value as {providers: Record<string, {apiKeyEnv: string}>}).providers[route]!.apiKeyEnv, models: [{id}]}}], descriptor.revision);
    const expected = await host.llm.resolveModelInfo(native, id);
    assert.ok(expected.reasoning?.efforts.length);
    assert.deepEqual(info.reasoning?.efforts, expected.reasoning.efforts);
    assert.equal(info.context?.contextWindow, 65536);
    const sent: Record<string, unknown>[] = [];
    const transport = t.mock.method(globalThis, 'fetch', async (_url: unknown, init?: RequestInit) => {
      sent.push(JSON.parse(String(init?.body)));
      return new Response('data: [DONE]\n\n', {headers: {'content-type': 'text/event-stream'}});
    });
    try {
      for (const provider of [native, route]) {
        const call = await host.llm.prepareCall({provider, model: id, maxTokens: 8192, reasoningEffort: ReasoningEffortId('high')});
        for await (const _ of call.stream({...call.config, messages: [createUserMessage({source: {kind: 'user'}, content: [{type: 'text', text: 'OK'}]})]})) { /* capture encoder output only */ }
      }
    } finally {transport.mock.restore();}
    assert.equal(sent.length, 2);
    const options = (body: Record<string, unknown>) => body.reasoning ?? body.thinking ?? (body.generationConfig as Record<string, unknown>)?.thinkingConfig;
    assert.ok(options(sent[0]!), api);
    assert.deepEqual(options(sent[1]!), options(sent[0]!), api);
  }
});
