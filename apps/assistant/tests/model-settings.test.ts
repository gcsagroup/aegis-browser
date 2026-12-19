import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Context } from '@deepseek-ai/cordis';
import type {} from '@deepseek-ai/dsh-config-editor';
import { startAssistantHost } from '../src/host/host.ts';
import { createModelSettings } from '../src/host/model-settings.ts';
import { listenAssistantApp } from '../src/server/app.ts';
import type { AssistantModelSettings, AssistantProviderDraft, ModelSettingsRequest } from '../src/model-settings.ts';
import { openAppTestPage } from './support/app-page.ts';

test('Ollama HTTP never reaches discovery, validation or persistence', async t => {
  const base=fileURLToPath(new URL('../.artifacts/model-management/',import.meta.url)); await mkdir(base,{recursive:true});
  const root=await mkdtemp(join(base,'insecure-')),host=await startAssistantHost({dataRoot:root,contextualTitles:false,skills:false}),manager=createModelSettings(host);
  t.after(async()=>{await host.fiber.dispose();assert.equal(dirname(resolve(root)),resolve(base));await rm(root,{recursive:true,force:true});});
  const draft:AssistantProviderDraft={name:'Cloud',api:'openai-completions',baseURL:'http://OLLAMA.COM./v1',auth:'key',models:[{id:'test',contextWindow:4096,maxTokens:512,images:false}]};
  const initial=await manager.handle({op:'state'});assert.ok(initial.ok&&initial.state);
  for (const action of [{op:'discover',draft},{op:'test',draft,model:'test'},{op:'save',draft,revision:initial.state.revision}] as const) {
    const result = await manager.handle(action);
    assert.equal(result.ok,false); assert.equal(result.code,'HTTPS_REQUIRED');
  }
  assert.deepEqual(await manager.handle({op:'state'}),initial);
});

test('initial model must belong to the new catalog and cannot replace an existing default',async t=>{
  const base=fileURLToPath(new URL('../.artifacts/model-management/',import.meta.url));await mkdir(base,{recursive:true});
  const root=await mkdtemp(join(base,'initial-model-')),host=await startAssistantHost({dataRoot:root,contextualTitles:false,skills:false}),manager=createModelSettings(host);
  t.after(async()=>{await host.fiber.dispose();assert.equal(dirname(resolve(root)),resolve(base));await rm(root,{recursive:true,force:true});});
  const draft:AssistantProviderDraft={name:'Initial choice',api:'openai-completions',baseURL:'https://initial.example.test/v1',auth:'key',apiKey:'TEST_ONLY_INITIAL_MODEL_KEY',models:[{id:'first',contextWindow:4096,maxTokens:512,images:false},{id:'verified',contextWindow:4096,maxTokens:512,images:false}]};
  const initial=await manager.handle({op:'state'});assert.ok(initial.ok&&initial.state);
  for(const initialModel of ['outside-catalog',[],null]){
    const result=await manager.handle({op:'save',draft,revision:initial.state.revision,initialModel});assert.ok(!result.ok&&result.code==='INVALID_CONFIG');
    const state=await manager.handle({op:'state'});assert.ok(state.ok&&state.state);assert.equal(state.state.providers.length,0);assert.equal(state.state.revision,initial.state.revision);
  }
  const saved=await manager.handle({op:'save',draft,revision:initial.state.revision,initialModel:'verified'});assert.ok(saved.ok&&saved.state);
  assert.equal(saved.state.default.model,'verified');assert.deepEqual(saved.state.providers[0]!.models.map(m=>m.id),['first','verified']);
  const second=await manager.handle({op:'save',draft:{...draft,name:'Additional choice'},revision:saved.state.revision,initialModel:'first'});assert.ok(second.ok&&second.state);
  assert.deepEqual(second.state.default,saved.state.default,'a later connection cannot replace the current default through an initial choice');
});

test('edited keys reach discovery and saved calls without falling back when a public directory accepts any key', {timeout: 30000}, async t => {
  const base = fileURLToPath(new URL('../.artifacts/model-management/', import.meta.url)); await mkdir(base, {recursive: true});
  const root = await mkdtemp(join(base, 'key-priority-'));
  const host = await startAssistantHost({dataRoot: root, skills: false, contextualTitles: false}), manager = createModelSettings(host);
  const oldKey = 'TEST_ONLY_OLD_KEY', replacement = 'TEST_ONLY_REPLACEMENT_KEY';
  const seen: Array<'old'|'replacement'|'other'> = []; let publicDirectory = false;
  const server = createServer((request, response) => {
    const authorization = request.headers.authorization;
    seen.push(authorization === 'Bearer ' + oldKey ? 'old' : authorization === 'Bearer ' + replacement ? 'replacement' : 'other'); request.resume();
    if (request.url === '/v1/models' && (publicDirectory || authorization === 'Bearer ' + oldKey)) {
      response.setHeader('content-type', 'application/json'); response.end(JSON.stringify({data: [{id: 'fixture-model'}]})); return;
    }
    if (authorization !== 'Bearer ' + oldKey) {
      response.statusCode = 401; response.setHeader('content-type', 'application/json'); response.end(JSON.stringify({error: {type: 'authentication_error', message: 'Controlled rejection'}})); return;
    }
    response.setHeader('content-type', 'text/event-stream'); response.end('data: ' + JSON.stringify({id: 'probe', model: 'fixture-model', choices: [{index: 0, delta: {role: 'assistant', content: 'OK'}, finish_reason: 'stop'}]}) + '\n\ndata: [DONE]\n\n');
  });
  t.after(async () => {server.closeAllConnections(); if (server.listening) await new Promise<void>(done => server.close(() => done())); await host.fiber.dispose(); assert.equal(dirname(resolve(root)), resolve(base)); await rm(root, {recursive: true, force: true});});
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
  const state = async () => {const result = await manager.handle({op: 'state'}); assert.ok(result.ok && result.state); return result.state;};
  const draft: AssistantProviderDraft = {name: 'Key priority fixture', api: 'openai-completions', baseURL: `http://127.0.0.1:${(server.address() as {port: number}).port}/v1`, auth: 'key', apiKey: oldKey, models: [{id: 'fixture-model', contextWindow: 4096, maxTokens: 512, images: false}]};
  const saved = await manager.handle({op: 'save', draft, revision: (await state()).revision}); assert.ok(saved.ok && saved.state);
  assert.equal(seen.length, 0, 'configuration save does not authenticate against a remote service');
  const edited = {...draft, id: saved.state.providers[0]!.id, apiKey: replacement};
  const rejected = await manager.handle({op: 'discover', draft: {...edited, models: []}});
  assert.equal(rejected.ok, false); assert.deepEqual(seen, ['replacement'], 'an edited nonempty key wins over the old saved key');
  publicDirectory = true;
  const listed = await manager.handle({op: 'discover', draft: {...edited, models: []}});
  assert.ok(listed.ok); assert.equal(listed.models?.[0]?.id, 'fixture-model'); assert.deepEqual(seen, ['replacement', 'replacement']);
  const beforeSave = seen.length;
  const replaced = await manager.handle({op: 'save', draft: edited, revision: (await state()).revision}); assert.ok(replaced.ok);
  assert.equal(seen.length, beforeSave, 'saving the replacement key is not a connection test');
  const denied = await manager.handle({op: 'test', draft: {...edited, apiKey: ''}, model: 'fixture-model'});
  assert.ok(!denied.ok && denied.code === 'AUTH'); assert.equal(seen.at(-1), 'replacement', 'saved calls cannot silently fall back to the old credential');
  const restored = await manager.handle({op: 'save', draft: {...edited, apiKey: oldKey}, revision: (await state()).revision}); assert.ok(restored.ok);
  const accepted = await manager.handle({op: 'test', draft: {...edited, apiKey: ''}, model: 'fixture-model'});
  assert.ok(accepted.ok); assert.equal(seen.at(-1), 'old');
});

test('model management supports cold setup, real discovery/calls, safe key reuse, conflict and restart', { timeout: 30_000 }, async t => {
  const base = fileURLToPath(new URL('../.artifacts/model-management/', import.meta.url)); await mkdir(base, { recursive: true });
  const root = await mkdtemp(join(base, 'profile-')); let host: Context | undefined;
  let app: Awaited<ReturnType<typeof listenAssistantApp>>|undefined, page: Awaited<ReturnType<typeof openAppTestPage>>|undefined;
  const calls: { path: string; key?: string }[] = [];
  const server = createServer((req, res) => {
    calls.push({ path: req.url!, key: req.headers.authorization }); req.resume();
    if (req.url === '/v1/models') { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ data: [{ id: 'fixture-model', context_window: 131072, max_model_len: 4096, max_output_tokens: 8192 }, {id: "served-model", max_model_len: 1048576}, {id: "invalid-model", max_model_len: -1}] })); return; }
    res.setHeader('content-type', 'text/event-stream'); res.end('data: ' + JSON.stringify({ id: 'probe', model: 'fixture-model',
      choices: [{ index: 0, delta: { role: 'assistant', content: 'OK' }, finish_reason: 'stop' }] }) + '\n\ndata: [DONE]\n\n');
  });
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
  t.after(async () => { await page?.close(); await app?.dispose(); server.closeAllConnections(); server.close(); await host?.fiber.dispose(); assert.equal(dirname(resolve(root)), resolve(base)); await rm(root, { recursive: true, force: true }); });
  const open = () => startAssistantHost({ dataRoot: root, skills: false, contextualTitles: false });
  host = await open(); let manager = createModelSettings(host);
  const state = async () => { const result = await manager.handle({ op: 'state' }); assert.ok(result.ok && result.state); return result.state; };
  const request = async (value: ModelSettingsRequest) => { const result = await manager.handle(value); assert.equal(result.ok, true, JSON.stringify(result)); return result; };
  const initial = await state(); assert.deepEqual(initial.default, { provider: '', model: '' }); assert.deepEqual(initial.providers, []);
  assert.deepEqual((await host.modelController.catalog()).groups, [], 'cold settings do not mount a fake model');
  const token = 'c'.repeat(64); app = await listenAssistantApp(host, token); page = await openAppTestPage({origin: app.origin, token});
  await page.wait(() => !!page?.sessionId, 'unconfigured Host still opens an official chat');
  page.edit('TEST_ONLY_COLD_CHAT'); assert.equal(page.button('send').disabled, true, 'unconfigured chat cannot send a doomed request');
  const draft: AssistantProviderDraft = { name: 'Local fixture', api: 'openai-completions', baseURL: `http://127.0.0.1:${(server.address() as { port: number }).port}/v1`,
    auth: 'key', apiKey: 'TEST_ONLY_INITIAL_KEY', models: [{ id: 'fixture-model', contextWindow: 4096, maxTokens: 512, images: false }] };
  const discovered = await request({ op: 'discover', draft: {...draft, name: '', models: []} }); assert.ok(discovered.ok); assert.deepEqual(discovered.models, [{ id: 'fixture-model', name: 'fixture-model', contextWindow: 131072, maxTokens: 8192 }, {id: 'served-model', name: 'served-model', contextWindow: 1048576}, {id: 'invalid-model', name: 'invalid-model'}]);
  // A controlled official-discovery seam checks the facade's whitelist. The
  // current HTTP parser does not disclose modalities; this is not a claim that it does.
  const endpointDiscovery = host.llm.discoverModels.bind(host.llm);
  host.llm.discoverModels = async () => [{id: 'future-discovery', contextWindow: 1024, maxTokens: 4096, inputModalities: ['text', 'image']},
    {id: 'invalid-capacity', contextWindow: Number.NaN, maxTokens: -1}];
  try {
    const richer = await request({op: 'discover', draft: {...draft, name: '', models: []}}); assert.ok(richer.ok);
    assert.deepEqual(richer.models, [{id: 'future-discovery', contextWindow: 1024, maxTokens: 4096, inputModalities: ['text', 'image']}, {id: 'invalid-capacity'}]);
  } finally { host.llm.discoverModels = endpointDiscovery; }
  const probed = await request({ op: 'test', draft, model: 'fixture-model' }); assert.ok(probed.ok && typeof probed.elapsedMs === 'number');
  assert.ok(calls.every(call => call.key === 'Bearer TEST_ONLY_INITIAL_KEY'));
  const saved = await request({ op: 'save', draft, revision: initial.revision }); assert.ok(saved.ok && saved.state);
  const id = saved.state.providers[0]!.id; assert.match(id, /^aegis-user-/); assert.equal(saved.state.default.provider, id);
  assert.equal((await host.llm.listModels(id))[0]?.id, 'fixture-model');
  page.dom.window.dispatchEvent(new page.dom.window.Event('focus'));
  await page.wait(() => !page!.button('model-toggle').disabled && page!.element('model-toggle').textContent!.includes('fixture-model'), 'live catalog refresh after settings save');
  // A chat opened before setup may own an empty model projection. Make an
  // explicit official selection instead of pretending its model changed.
  if (page.button('send').disabled) {
    page.button('model-toggle').click();
    await page.wait(() => !!page!.element('model-picker').querySelector('[role=menuitemradio]'), 'configured model becomes selectable');
    page.element('model-picker').querySelector<HTMLButtonElement>('[role=menuitemradio]')!.click();
  }
  await page.wait(() => !page!.button('send').disabled, 'configured chat can submit'); page.button('send').click();
  await page.wait(() => page!.rows('assistant').some(row => row?.includes('OK')), 'saved route returns a real HTTP answer through official Host and Client');
  await page.close(); page = undefined; await app.dispose(); app = undefined;
  const withKey = { ...draft, id, auth: 'key' as const, apiKey: 'TEST_ONLY_WRITE_ONLY_KEY' };
  await request({ op: 'save', draft: withKey, revision: (await state()).revision });
  const keyed = await state(); assert.equal(keyed.providers[0]!.keyConfigured, true); assert.doesNotMatch(JSON.stringify(keyed), /TEST_ONLY_WRITE_ONLY_KEY/);
  assert.doesNotMatch(await readFile(host.settings.documentPath, 'utf8'), /TEST_ONLY_WRITE_ONLY_KEY/);
  const retained = { ...draft, id, auth: 'key' as const, apiKey: '' };
  await request({ op: 'test', draft: retained, model: 'fixture-model' }); assert.equal(calls.at(-1)?.key, 'Bearer TEST_ONLY_WRITE_ONLY_KEY');
  const count = calls.length;
  const changed = { ...retained, baseURL: 'http://127.0.0.1:1/v1' };
  for (const op of ['discover', 'test', 'save'] as const) {
    const refused = await manager.handle({ op, draft: changed, model: 'fixture-model', revision: keyed.revision });
    assert.ok(!refused.ok && refused.code === 'KEY_REQUIRED');
  }
  assert.equal(calls.length, count, 'saved key must never be dispatched to a changed destination');
  const duplicate = await manager.handle({ op: 'save', revision: keyed.revision, draft: { ...draft, id: 'company' } }); assert.equal(duplicate.ok, false);
  const stale = await manager.handle({ op: 'save', revision: initial.revision, draft: retained }); assert.ok(!stale.ok && stale.code === 'SETTINGS_CONFLICT');
  // Fault after the credential write: a failed official config commit must
  // preserve the prior working key/address pair, not mutate the old key in place.
  const mutate = host.settings.mutate.bind(host.settings);
  host.settings.mutate = async () => { throw new Error('TEST_ONLY_PRIVATE_DISK_FAILURE'); };
  const failed = await manager.handle({ op: 'save', revision: keyed.revision, draft: { ...withKey, apiKey: 'TEST_ONLY_NEW_KEY' } });
  assert.ok(!failed.ok && !failed.error.includes('TEST_ONLY_PRIVATE'));
  host.settings.mutate = mutate;
  await request({ op: 'test', draft: retained, model: 'fixture-model' }); assert.equal(calls.at(-1)?.key, 'Bearer TEST_ONLY_WRITE_ONLY_KEY');
  host.settings.mutate = async (...args) => { await mutate(...args); throw new Error('TEST_ONLY_LOST_COMMIT_RECEIPT'); };
  const uncertain = await manager.handle({op: 'save', revision: (await state()).revision, draft: {...withKey, apiKey: 'TEST_ONLY_COMMITTED_KEY'}});
  assert.ok(!uncertain.ok && uncertain.code === 'SAVE_UNCONFIRMED'); host.settings.mutate = mutate;
  await request({op: 'test', draft: retained, model: 'fixture-model'}); assert.equal(calls.at(-1)?.key, 'Bearer TEST_ONLY_COMMITTED_KEY', 'uncertain commits must not erase a referenced fresh key');
  await host.fiber.dispose(); host = await open(); manager = createModelSettings(host);
  assert.equal((await state()).default.provider, id); await request({ op: 'test', draft: retained, model: 'fixture-model' });
  assert.equal(calls.at(-1)?.key, 'Bearer TEST_ONLY_COMMITTED_KEY');
});

test('default persistence and provider edits share a fence through the actual official write', { timeout: 20_000 }, async t => {
  const base = fileURLToPath(new URL('../.artifacts/model-management/', import.meta.url)); await mkdir(base, { recursive: true });
  const root = await mkdtemp(join(base, 'fence-')); const host = await startAssistantHost({dataRoot: root, skills: false});
  t.after(async () => { await host.fiber.dispose(); assert.equal(dirname(resolve(root)), resolve(base)); await rm(root, {recursive: true, force: true}); });
  const manager = createModelSettings(host);
  const state = async () => { const result = await manager.handle({op: 'state'}); assert.ok(result.ok && result.state); return result.state; };
  const draft: AssistantProviderDraft = {name: 'Fixture', api: 'openai-completions', baseURL: 'http://127.0.0.1:1/v1', auth: 'key', apiKey: 'TEST_ONLY_KEY',
    models: [{id: 'model', contextWindow: 4096, maxTokens: 512, images: false}]};
  const first = await manager.handle({op: 'save', draft, revision: (await state()).revision}); assert.ok(first.ok && first.state);
  const a = first.state.providers[0]!.id;
  const second = await manager.handle({op: 'save', draft: {...draft, name: 'Second'}, revision: (await state()).revision}); assert.ok(second.ok && second.state);
  const b = second.state.providers.find(row => row.id !== a)!.id;
  const refused = await manager.handle({op: 'save', revision: (await state()).revision, draft: {...draft, id: a, models: [{...draft.models[0]!, id: 'replacement'}]}});
  assert.ok(!refused.ok && refused.code === 'DEFAULT_IN_USE'); assert.equal((await state()).providers.find(row => row.id === a)!.models[0]!.id, 'model');
  const edit = host.configEditor.edit.bind(host.configEditor), entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  host.configEditor.edit = async (entry, change) => { if (entry.options.id === 'agent-default-model') {entered.resolve(); await release.promise;} return edit(entry, change); };
  const choosing = manager.handle({op: 'default', id: b, model: 'model'}); await entered.promise;
  const removed = await manager.handle({op: 'remove', id: b, revision: (await state()).revision}); assert.ok(!removed.ok && removed.code === 'SETTINGS_BUSY');
  await assert.rejects(host.agentDefaultModel.saveSelection({provider: a, model: 'model'}), /另一个模型设置正在保存/);
  release.resolve(); assert.equal((await choosing).ok, true); host.configEditor.edit = edit;
  assert.equal((await state()).default.provider, b);
  const current = host.settings.describe().find(row => row.ns === 'model-providers')!;
  await host.settings.mutate('model-providers', [{op: 'set', path: ['providers', b, 'timeoutMs'], value: 45_000}, {op: 'set', path: ['providers', b, 'streamIdleTimeoutMs'], value: 9000}], current.revision);
  const renamed = await manager.handle({op: 'save', draft: {...draft, id: b, name: 'Renamed', apiKey: ''}, revision: (await state()).revision}); assert.equal(renamed.ok, true);
  const raw = host.settings.describe().find(row => row.ns === 'model-providers')!.value as {providers: Record<string, {timeoutMs: number; streamIdleTimeoutMs: number}>};
  assert.equal(raw.providers[b]!.timeoutMs, 45_000); assert.equal(raw.providers[b]!.streamIdleTimeoutMs, 9000);
});

test('v2 official default patches migrate with all routes intact and the old layer untouched', { timeout: 20_000 }, async t => {
  const base = fileURLToPath(new URL('../.artifacts/model-management/', import.meta.url)); await mkdir(base, {recursive: true});
  const root = await mkdtemp(join(base, 'legacy-')), legacy = join(root, 'runtime-profile-v2', 'cordis.patch.yml'); await mkdir(dirname(legacy));
  const id = 'aegis-user-12345678-1234-1234-1234-123456789abc';
  const patch = JSON.stringify([{id: 'agent-default-model', name: '@deepseek-ai/dsh-agent-default-model', config: {provider: id, model: 'model'}},
    {id: 'model-providers', name: '@deepseek-ai/dsh-llm-pi-ai', config: {providers: {[id]: {api: 'openai-completions', baseURL: 'http://127.0.0.1:1/v1', models: [{id: 'model', contextWindow: 4096, maxTokens: 512}]}}}}]);
  await writeFile(legacy, patch); let host: Context|undefined;
  t.after(async () => {await host?.fiber.dispose(); assert.equal(dirname(resolve(root)), resolve(base)); await rm(root, {recursive: true, force: true});});
  host = await startAssistantHost({dataRoot: root, skills: false});
  assert.equal(host.agentDefaultModel.currentSelection().provider, id); assert.equal((await host.llm.listModels(id))[0]!.id, 'model');
  assert.equal(await readFile(legacy, 'utf8'), patch); assert.match(host.settings.documentPath, /runtime-profile-v3/);
  await host.fiber.dispose(); host = undefined;
  await writeFile(legacy, 'this backup is intentionally invalid now');
  host = await startAssistantHost({dataRoot: root, skills: false}); assert.equal(host.agentDefaultModel.currentSelection().provider, id);
});

test('settings HTTP endpoint accepts only native settings Origin and process capability', { timeout: 20_000 }, async t => {
  const base = fileURLToPath(new URL('../.artifacts/model-management/', import.meta.url)); await mkdir(base, { recursive: true });
  const root = await mkdtemp(join(base, 'http-')); const host = await startAssistantHost({ dataRoot: root, skills: false });
  const token = 'a'.repeat(64), app = await listenAssistantApp(host, token);
  t.after(async () => { await app.dispose(); await host.fiber.dispose(); assert.equal(dirname(resolve(root)), resolve(base)); await rm(root, { recursive: true, force: true }); });
  const call = (origin: string, bearer = token, body = '{"op":"state"}') => fetch(app.origin + '/settings/models', { method: 'POST',
    headers: { origin, authorization: `Bearer ${bearer}` }, body });
  for (const origin of [app.origin, 'https://example.invalid', 'chrome://aegis', 'chrome://settings.evil', 'null']) assert.equal((await call(origin)).status, 403);
  assert.equal((await call('chrome://settings', 'b'.repeat(64))).status, 403);
  assert.equal((await call('chrome://settings', token, 'x')).status, 400);
  assert.equal((await call('chrome://settings', token, ' '.repeat(129 * 1024))).status, 413);
  const response = await call('chrome://settings'); assert.equal(response.status, 200);
  const result = await response.json() as { ok: boolean; state: AssistantModelSettings }; assert.equal(result.ok, true); assert.deepEqual(result.state.providers, []);
  assert.doesNotMatch(JSON.stringify(result), new RegExp(token));
});


for(const phase of ['before-commit','after-commit'] as const) test('leaving settings '+phase+' does not roll back a real save or strand its key across cold restart',{timeout:30000},async t=>{
  const base=fileURLToPath(new URL('../.artifacts/model-management/',import.meta.url));await mkdir(base,{recursive:true});const root=await mkdtemp(join(base,'leave-'));
  const entered=Promise.withResolvers<void>(),release=Promise.withResolvers<void>();let host:Context|undefined;const requests:string[]=[];
  const server=createServer((req,res)=>{requests.push(req.headers.authorization??'');req.resume();res.setHeader('content-type','application/json');res.end(JSON.stringify({data:[{id:'lifecycle-model'}]}));});
  await new Promise<void>(done=>server.listen(0,'127.0.0.1',done));
  t.after(async()=>{release.resolve();await host?.fiber.dispose();server.closeAllConnections();await new Promise<void>(done=>server.close(()=>done()));assert.equal(dirname(resolve(root)),resolve(base));await rm(root,{recursive:true,force:true});});
  const open=()=>startAssistantHost({dataRoot:root,skills:false,contextualTitles:false});host=await open();let manager=createModelSettings(host);
  const initial=await manager.handle({op:'state'});assert.ok(initial.ok&&initial.state);
  const draft:AssistantProviderDraft={name:'Lifecycle fixture',api:'openai-completions',baseURL:'http://127.0.0.1:'+(server.address() as {port:number}).port+'/v1',auth:'key',apiKey:'TEST_ONLY_LIFECYCLE_KEY',models:[{id:'lifecycle-model',contextWindow:4096,maxTokens:512,images:false}]};
  const mutate=host.settings.mutate.bind(host.settings);host.settings.mutate=async(...args)=>{
    if(args[0]!=='model-providers')return mutate(...args);
    if(phase==='before-commit'){entered.resolve();await release.promise;}
    const result=await mutate(...args);
    if(phase==='after-commit'){entered.resolve();await release.promise;}
    return result;
  };
  const caller=new AbortController(),saving=manager.handle({op:'save',draft,revision:initial.state.revision},caller.signal);
  // This gate is an actual settings write; caller cancellation is not rollback.
  await Promise.race([entered.promise,new Promise<never>((_resolve,reject)=>t.signal.addEventListener('abort',()=>reject(t.signal.reason),{once:true}))]);caller.abort();assert.equal(caller.signal.aborted,true);
  const during=await manager.handle({op:'state'});assert.ok(during.ok&&during.state);assert.equal(during.state.providers.length,phase==='before-commit'?0:1);
  release.resolve();const saved=await saving;assert.ok(saved.ok&&saved.state);host.settings.mutate=mutate;
  assert.equal(saved.state.providers.length,1);const id=saved.state.providers[0]!.id;
  assert.equal(saved.state.providers[0]!.keyConfigured,true);assert.equal(saved.state.default.provider,id);
  const duplicate=await manager.handle({op:'save',draft,revision:initial.state.revision});assert.ok(!duplicate.ok&&duplicate.code==='SETTINGS_CONFLICT');
  assert.doesNotMatch(JSON.stringify(saved.state),/TEST_ONLY_LIFECYCLE_KEY/);assert.doesNotMatch(await readFile(host.settings.documentPath,'utf8'),/TEST_ONLY_LIFECYCLE_KEY/);
  const persisted=await readFile(host.settings.documentPath,'utf8');await host.fiber.dispose();host=undefined;host=await open();manager=createModelSettings(host);
  const cold=await manager.handle({op:'state'});assert.ok(cold.ok&&cold.state);assert.equal(await readFile(host.settings.documentPath,'utf8'),persisted,'the persistent patch survives; live descriptor revisions restart with the Host');assert.equal(cold.state.providers.length,1);assert.equal(cold.state.providers[0]!.id,id);assert.equal(cold.state.default.provider,id);
  const retained={...draft,id,apiKey:''};const discovery=await manager.handle({op:'discover',draft:retained});assert.ok(discovery.ok);assert.equal(discovery.models?.[0]?.id,'lifecycle-model');assert.deepEqual(requests,['Bearer TEST_ONLY_LIFECYCLE_KEY']);
  const changed=await manager.handle({op:'discover',draft:{...retained,baseURL:draft.baseURL+'/changed'}});assert.ok(!changed.ok&&changed.code==='KEY_REQUIRED');assert.equal(requests.length,1,'a changed address never receives the old key');
});
