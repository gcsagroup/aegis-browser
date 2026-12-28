import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdir, mkdtemp, rm, readFile, writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {createUserMessage, ReasoningEffortId} from '@deepseek-ai/dsh-llm';
import {startAssistantHost} from '../src/host/host.ts';
import {createModelSettings} from '../src/host/model-settings.ts';
import {ollamaThinking, ollamaReasoning} from '../src/host/ollama-thinking.ts';
import {PiAiAdapter} from '@deepseek-ai/dsh-llm-pi-ai';

test('Ollama declarations never invent tiers or confuse unknown with disabled', () => {
  for (const value of [undefined, {}, {values: [false, true]}, {values: [false, 'ultra'], default: 'ultra'},
    {values: [false, true], default: 'high'}, {values: [false, false], default: false}]) assert.equal(ollamaThinking(value), undefined);
  assert.deepEqual(ollamaReasoning(ollamaThinking({values: [false], default: false})!), {reasoningEfforts: false, defaultEffort: 'off'});
  assert.deepEqual(ollamaReasoning(ollamaThinking({values: [false, true], default: true})!).reasoningEfforts,
    {off: 'none', medium: 'medium'});
  assert.deepEqual(ollamaReasoning(ollamaThinking({values: [false, 'low', 'high', 'max'], default: 'high'})!).reasoningEfforts,
    {off: 'none', low: 'low', high: 'high', max: 'max'});
});

test('saved Ollama metadata drives native defaults, explicit effort, wire encoding and cold recovery', {timeout: 30000}, async t => {
  const base = fileURLToPath(new URL('../.artifacts/ollama-reasoning/', import.meta.url)); await mkdir(base, {recursive: true});
  const root = await mkdtemp(join(base, 'profile-'));
  const open = () => startAssistantHost({dataRoot: root, skills: false, contextualTitles: false});
  let host = await open();
  t.after(async () => {await host.fiber.dispose(); await rm(root, {recursive: true, force: true});});
  const metadata: Record<string, {values: (boolean|string)[]; default: boolean|string}> = {
    'gemma4:31b': {values: [false, true], default: false}, hy4: {values: [false, true], default: true},
    'deepseek-v4.1-flash:1017': {values: [false, 'low', 'high', 'max'], default: 'high'},
  };
  const calls: Record<string, unknown>[] = [];
  t.mock.method(globalThis, 'fetch', async (input: unknown, init?: RequestInit) => {
    const url = String(input), body = JSON.parse(String(init?.body));
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer TEST_ONLY_OLLAMA_KEY');
    if (url === 'https://ollama.com/api/show') return Response.json({thinking: metadata[body.model]});
    assert.equal(url, 'https://ollama.com/v1/chat/completions'); calls.push(body);
    return new Response('data: '+JSON.stringify({id: 'test', object: 'chat.completion.chunk', model: body.model,
      choices: [{index: 0, delta: {role: 'assistant', content: 'OK'}, finish_reason: 'stop'}]})+'\n\ndata: [DONE]\n\n',
      {headers: {'content-type': 'text/event-stream'}});
  });
  let manager = createModelSettings(host), state = await manager.handle({op: 'state'}); assert.ok(state.ok && state.state);
  const draft = {name: 'Ollama test only', api: 'openai-completions', baseURL: 'https://ollama.com/v1', auth: 'key',
    apiKey: 'TEST_ONLY_OLLAMA_KEY', models: Object.keys(metadata).map(id => ({id, contextWindow: 8192, maxTokens: 512, images: false}))};
  const saved = await manager.handle({op: 'save', revision: state.state.revision, draft}); assert.ok(saved.ok && saved.state);
  const provider = saved.state.providers[0]!.id;
  for (const [id, expected, levels] of [['gemma4:31b', 'off', ['off', 'medium']], ['hy4', 'medium', ['off', 'medium']],
    ['deepseek-v4.1-flash:1017', 'high', ['off', 'low', 'high', 'max']]] as const) {
    const info = await host.llm.resolveModelInfo(provider, id);
    assert.equal(info.reasoning?.defaultEffort, expected); assert.deepEqual(info.reasoning?.efforts.map(e => e.id), levels);
    assert.equal((await host.llm.resolveCallConfig({provider, model: id})).reasoningEffort, expected);
    for (const selected of [undefined, ...levels]) {
      const call = await host.llm.prepareCall({provider, model: id, maxTokens: 512,
        ...selected === undefined ? {} : {reasoningEffort: ReasoningEffortId(selected)}});
      assert.equal(call.config.reasoningEffort, selected ?? expected);
      assert.equal(call.adapterDefaults.reasoningEffort, selected === undefined ? true : undefined,
        'native default origin must survive headers/projection/cold recovery');
      for await (const _ of call.stream({...call.config, messages: [createUserMessage({source: {kind: 'user'}, content: [{type: 'text', text: '你好'}]})]})) {}
      assert.equal(calls.at(-1)!.reasoning_effort, (selected ?? expected) === 'off' ? 'none' : selected ?? expected);
      assert.equal(calls.at(-1)!.thinking, undefined, 'Ollama uses OpenAI compatibility, not direct DeepSeek vendor controls');
    }
  }
  await assert.rejects(host.llm.prepareCall({provider, model: 'hy4', reasoningEffort: ReasoningEffortId('high')}), {code: 'UNSUPPORTED_REASONING_EFFORT'});
  const revision = () => host.settings.describe().find(row => row.ns === 'model-providers')!.revision;
  await host.settings.mutate('model-providers', [{op:'set',path:['providers',provider,'reasoning'],value:'off'}], revision());
  assert.equal((await host.llm.prepareCall({provider, model: 'hy4'})).config.reasoningEffort, 'off');
  await host.settings.mutate('model-providers', [{op:'unset',path:['providers',provider,'reasoning']}], revision());
  assert.equal((await host.llm.prepareCall({provider, model: 'hy4'})).config.reasoningEffort, 'medium');
  const patchPath = host.settings.documentPath;
  await host.fiber.dispose();
  const oldPatch = (await readFile(patchPath, 'utf8')).replaceAll('@gcsa-aegis/assistant/model-providers', '@deepseek-ai/dsh-llm-pi-ai');
  await writeFile(patchPath, oldPatch);
  host = await open(); manager = createModelSettings(host);
  assert.equal(await readFile(join(root, 'runtime-profile-v3/cordis.patch.before-model-defaults.yml'), 'utf8'), oldPatch,
    'old-name config is preserved byte-for-byte before migration');
  assert.equal((await host.llm.resolveModelInfo(provider, 'hy4')).reasoning?.defaultEffort, 'medium');
  metadata.hy4!.default = false;
  state = await manager.handle({op: 'state'}); assert.ok(state.ok && state.state);
  const edited = await manager.handle({op: 'save', revision: state.state.revision, draft: {...draft, id: provider}});
  assert.ok(edited.ok);
  assert.equal((await host.llm.prepareCall({provider, model: 'hy4'})).config.reasoningEffort, 'off', 'unspecified follows refreshed service default');
  assert.equal((await host.llm.prepareCall({provider, model: 'hy4', reasoningEffort: ReasoningEffortId('medium')})).config.reasoningEffort,
    'medium', 'an explicit user choice wins over service default');
  for (const thinking of [{values: [false], default: false}, {values: [false, true], default: true}]) {
    metadata.hy4 = thinking;
    state = await manager.handle({op: 'state'}); assert.ok(state.ok && state.state);
    assert.ok((await manager.handle({op: 'save', revision: state.state.revision, draft: {...draft, id: provider}})).ok);
    const info = await host.llm.resolveModelInfo(provider, 'hy4');
    assert.equal(info.reasoning?.defaultEffort, thinking.default ? 'medium' : undefined,
      'service-owned false -> true must recover without discarding the saved connection');
  }
  const nativePrepare = PiAiAdapter.prototype.prepareCall;
  let gate = Promise.withResolvers<void>(), entered = Promise.withResolvers<void>();
  t.mock.method(PiAiAdapter.prototype, 'prepareCall', async function(this: PiAiAdapter, ...args: Parameters<PiAiAdapter['prepareCall']>) {
    const call = await nativePrepare.apply(this, args); entered.resolve(); await gate.promise; return call;
  });
  const count = calls.length, pending = host.llm.prepareCall({provider, model: 'hy4'});
  await entered.promise;
  const descriptor = host.settings.describe().find(row => row.ns === 'model-providers')!;
  await host.settings.mutate('model-providers', [{op: 'set', path: ['reasoningDefaults', provider, 'models', 'hy4'], value: 'off'}], descriptor.revision);
  gate.resolve(); await assert.rejects(pending, {code: 'MODEL_CONFIGURATION_CHANGED'});
  gate = Promise.withResolvers<void>(); entered = Promise.withResolvers<void>();
  const controller = new AbortController(), canceled = host.llm.prepareCall({provider, model: 'hy4'}, controller.signal);
  await entered.promise; controller.abort(); gate.resolve(); await assert.rejects(canceled, {name: 'AbortError'});
  assert.equal(calls.length, count, 'configuration churn and cancellation never dispatch inference');
});
