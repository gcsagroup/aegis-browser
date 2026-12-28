import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {mkdir, mkdtemp, readFile, rm} from 'node:fs/promises';
import {createServer} from 'node:http';
import {join, resolve, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setImmediate as tick, setTimeout as delay} from 'node:timers/promises';
import {build} from 'esbuild';
import {JSDOM} from 'jsdom';
import {installDialogSupport} from './support/dialog.ts';
import {startAssistantHost} from '../src/host/host.ts';
import {createModelSettings} from '../src/host/model-settings.ts';
import type {AssistantDiscoveredModel, AssistantModelSettings, AssistantProviderDraft, ModelSettingsRequest, ModelSettingsResponse} from '../src/model-settings.ts';

type Envelope = {id: string; request: ModelSettingsRequest}|{id: string; cancel: true};
const A = 'aegis-user-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const empty = (): AssistantModelSettings => ({revision: 0, writable: true, protocols: ['openai-completions', 'anthropic-messages'], providers: [], deployment: [], default: {provider: '', model: ''}});
const original = (): AssistantModelSettings => ({...empty(), revision: 1, default: {provider: A, model: 'manual-old'}, providers: [{id: A, name: 'Existing', api: 'openai-completions', baseURL: 'https://original.example.test/v1', auth: 'key', keyConfigured: true,
  models: [{id: 'rich-old', name: 'Retained capacity', contextWindow: 131072, maxTokens: 8192, images: true}, {id: 'manual-old', contextWindow: 65536, maxTokens: 1024, images: false}]}]});
let assets: Promise<{initialize: (root: ShadowRoot, request: (value: Envelope) => Promise<ModelSettingsResponse>, dirty: (value: boolean) => void) => () => void; section: string}>|undefined;
async function mount(t: TestContext, state: AssistantModelSettings, respond: (value: ModelSettingsRequest) => Promise<ModelSettingsResponse>, validate: (value: Extract<ModelSettingsRequest, {op: 'test'}>) => Promise<ModelSettingsResponse> = async () => ({ok: true, elapsedMs: 1})) {
  assets ??= (async () => {
    const dir = new URL('../browser/overlay/chrome/browser/resources/settings/aegis_page/', import.meta.resolve('@gcsa-aegis/assistant/package.json'));
    const compiled = await build({entryPoints: [fileURLToPath(new URL('assistant_models.ts', dir))], bundle: true, write: false, format: 'esm', platform: 'browser'});
    const module = await import('data:text/javascript;base64,' + Buffer.from(compiled.outputFiles[0]!.text).toString('base64'));
    const html = await readFile(new URL('aegis_page.html', dir), 'utf8'), begin = html.indexOf('<section aria-labelledby="assistant-models-title">'); assert.ok(begin >= 0);
    return {initialize: module.initializeAssistantModels, section: html.slice(begin, html.indexOf('</section>', begin) + 10)};
  })();
  const actual = await assets, dom = new JSDOM('<body><main></main></body>', {url: 'https://settings.test', pretendToBeVisual: true});
  installDialogSupport(dom.window);
  const root = dom.window.document.querySelector('main')!.attachShadow({mode: 'open'}); root.innerHTML = actual.section; dom.window.confirm = () => true;
  const calls: Envelope[] = []; let dirty = false;
  // Most cases below exercise catalog/save UI with a successful test-provider
  // validation. Failure and cancellation cases supply their own probe reply.
  const dispose = actual.initialize(root, async value => {calls.push(structuredClone(value)); if ('cancel' in value) return {ok: true}; return value.request.op === 'state' ? {ok: true, state} : value.request.op === 'test' ? validate(value.request) : respond(value.request);}, value => {dirty = value;});
  t.after(() => {dispose(); dom.window.close();});
  const element = <T extends HTMLElement>(id: string) => root.querySelector<T>('#assistant-' + id)!;
  const button = (id: string) => element<HTMLButtonElement>(id), input = (id: string) => element<HTMLInputElement>(id);
  const edit = (node: HTMLInputElement, value: string) => {node.value = value; node.dispatchEvent(new dom.window.Event('input', {bubbles: true}));};
  const rows = () => [...root.querySelectorAll<HTMLElement>('.assistant-model-row')];
  const ids = () => rows().map(row => row.querySelector<HTMLInputElement>('.assistant-model-id')!.value);
  async function idle() {const signal = AbortSignal.timeout(5000); while (element('editor').getAttribute('aria-busy') === 'true') await delay(5, undefined, {signal}); await tick();}
  const commands = () => calls.flatMap(value => 'request' in value ? [value.request] : []);
  const saves = () => commands().filter((value): value is Extract<ModelSettingsRequest, {op: 'save'}> => value.op === 'save');
  await idle();
  return {root, dom, element, button, input, edit, rows, ids, calls, commands, saves, idle, dispose, status: () => element('status').textContent ?? '',
    get dirty() {return dirty;},
    open() {if (state.providers.length) root.querySelector<HTMLButtonElement>('[data-assistant-op="edit"]')!.click(); else button('new').click();},
    async discover() {button('discover').click(); await idle();},
    applyDiscovery() {const dialog = element<HTMLDialogElement>('discovery-dialog'); assert.ok(dialog?.open, 'successful discovery must present a candidate dialog before adoption'); button('discovery-apply').click();},
    async submit() {element<HTMLFormElement>('editor').dispatchEvent(new dom.window.Event('submit', {bubbles: true, cancelable: true})); await idle();}};
}

test('show HTTPS guidance only after an attempted connection, independent of provider', async t => {
  const reject = async () => ({ok: false as const, code: 'HTTPS_REQUIRED', error: 'Use HTTPS for this address.'});
  const form = await mount(t, original(), reject, reject);
  form.open();
  const url = form.input('url');
  form.edit(form.input('key'), 'TEST_ONLY');
  form.edit(url, 'http://OLLAMA.com.:80/v1');
  assert.equal(form.input('key').value, '', 'changing services must clear the previous credential');
  form.edit(form.input('key'), 'CLOUD_KEY');
  assert.equal(form.element('url-error').hidden, true);
  assert.ok(url.validity.valid && !form.button('discover').disabled && !form.button('save').disabled);
  assert.deepEqual(form.commands().map(c => c.op), ['state']);
  await form.discover();
  assert.equal(form.element('url-error').hidden, false);
  assert.doesNotMatch(form.element('url-error').textContent ?? '', /ollama/i);
  assert.equal(url.getAttribute('aria-invalid'), 'true');
  assert.equal(form.element('discovery-error').hidden, true);
  form.edit(url, 'http://gateway.example/v1');
  assert.equal(form.element('url-error').hidden, true);
  form.edit(form.input('key'), 'OTHER_KEY');
  await form.submit();
  assert.equal(form.element('url-error').hidden, false);
  assert.equal(form.status(), '');
  assert.deepEqual(form.commands().map(c => c.op), ['state','discover','test']);
  form.button('use-https').click();
  assert.equal(url.value, 'https://gateway.example/v1');
  assert.equal(form.element('url-error').hidden, true);
  form.edit(url, 'http://OLLAMA.com.:80/v1');
  form.edit(form.input('key'), 'CLOUD_KEY');
  await form.discover();
  form.button('use-https').click();
  assert.equal(url.value, 'https://ollama.com./v1');
  assert.equal(form.input('key').value, 'CLOUD_KEY');
  for (const address of ['https://ollama.com/v1', 'http://localhost:11434/v1', 'http://ollama.com.example.org/v1']) {
    form.edit(url, address);
    assert.equal(form.element('url-error').hidden, true);
    assert.ok(url.validity.valid && !form.button('discover').disabled && !form.button('save').disabled);
    assert.equal(form.input('key').value, '');
    assert.deepEqual(form.ids(), ['rich-old','manual-old']);
  }
});

test('the real settings form and Host save a reasoning-first catalog, while discover success never bypasses a rejected probe', {timeout: 30000}, async t => {
  const base = fileURLToPath(new URL('../.artifacts/model-management/', import.meta.url)); await mkdir(base, {recursive: true});
  let failure = 0;
  const calls: {method: string|undefined; model?: string; maxTokens?: number}[] = [];
  const server = createServer(async (request, response) => {
    let raw = ''; for await (const chunk of request) raw += chunk;
    const body = raw ? JSON.parse(raw) : {};
    calls.push({method: request.method, model: body.model, maxTokens: body.max_tokens ?? body.max_completion_tokens});
    if (request.method === 'GET') {
      response.writeHead(200, {'content-type': 'application/json'}).end(JSON.stringify({data: [{id: 'fixture-reason'}, {id: 'fixture-text'}]})); return;
    }
    if (failure) {response.writeHead(failure, {'content-type': 'application/json'}).end(JSON.stringify({error: {message: 'TEST_ONLY_PRIVATE_BODY'}})); return;}
    response.writeHead(200, {'content-type': 'text/event-stream'}).end('data: ' + JSON.stringify({
      id: 'probe', object: 'chat.completion.chunk', model: body.model,
      choices: [{index: 0, delta: {role: 'assistant', reasoning_content: 'TEST_ONLY_PRIVATE_REASONING'}, finish_reason: 'length'}],
    }) + '\n\ndata: [DONE]\n\n');
  });
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
  t.after(() => {server.closeAllConnections(); server.close();});
  for (const status of [0, 401, 403, 400]) await t.test(status ? `HTTP ${status}` : 'reasoning-only normal completion', async t => {
    failure = status; calls.length = 0;
    const root = await mkdtemp(join(base, 'form-probe-'));
    const host = await startAssistantHost({dataRoot: root, skills: false, contextualTitles: false}), settings = createModelSettings(host);
    t.after(async () => {await host.fiber.dispose(); assert.equal(dirname(resolve(root)), resolve(base)); await rm(root, {recursive: true, force: true});});
    const initial = await settings.handle({op: 'state'}); assert.ok(initial.ok && initial.state);
    const h = await mount(t, initial.state, request => settings.handle(request), request => settings.handle(request));
    h.open(); h.edit(h.input('name'), 'All selected');
    h.edit(h.input('url'), `http://127.0.0.1:${(server.address() as {port: number}).port}/v1`);
    h.edit(h.input('key'), 'TEST_ONLY_FORM_KEY');
    await h.discover(); h.applyDiscovery(); assert.deepEqual(h.ids(), ['fixture-reason', 'fixture-text']);
    await h.submit();
    const saved = await settings.handle({op: 'state'}); assert.ok(saved.ok && saved.state);
    assert.deepEqual(calls, [{method: 'GET', model: undefined, maxTokens: undefined}, {method: 'POST', model: 'fixture-reason', maxTokens: 64}], 'only the chosen probe model is called; no retry or automatic catalog walk');
    if (!status) {
      assert.equal(h.element<HTMLFormElement>('editor').hidden, true);
      assert.deepEqual(saved.state.providers[0]!.models.map(model => model.id), ['fixture-reason', 'fixture-text']);
      assert.equal(h.saves().length, 1); assert.equal(h.input('key').value, '');
    } else {
      assert.equal(saved.state.providers.length, 0); assert.equal(h.saves().length, 0);
      assert.equal(h.element<HTMLFormElement>('editor').hidden, false);
      assert.deepEqual(h.ids(), ['fixture-reason', 'fixture-text']); assert.equal(h.dirty, true);
      assert.equal(h.input('key').value, 'TEST_ONLY_FORM_KEY');
      assert.match(h.status(), /验证模型“fixture-reason”/);
      assert.match(h.status(), status === 400 ? /本次验证请求/ : /拒绝了访问/);
      assert.doesNotMatch(h.status(), /TEST_ONLY_PRIVATE|TEST_ONLY_FORM_KEY/);
    }
  });
});

test('optional metadata on a successful discovery never triggers the model selection alert', async t=>{
  const h=await mount(t,empty(),async()=>({ok:true,models:[{id:'example'}],notice:'optional metadata unavailable'}));
  h.open(); h.edit(h.input('url'),'https://example.test/v1'); h.edit(h.input('key'),'TEST_ONLY_METADATA');
  await h.discover();
  assert.ok(h.element<HTMLDialogElement>('discovery-dialog').open);
  assert.equal(h.element('discovery-dialog-error').hidden,true);
  assert.equal(h.element('discovery-dialog-error').textContent,'');
  h.applyDiscovery(); assert.deepEqual(h.ids(),['example']);
});

test('a blank connection name permits repeated discovery and blocks saving through field validation, without fabricating a timeout',async t=>{
  const models:AssistantDiscoveredModel[]=Array.from({length:26},(_,i)=>({id:'model-'+i,contextWindow:8192}));
  const h=await mount(t,empty(),async request=>request.op==='discover'?{ok:true,models}:{ok:false,code:'UNEXPECTED',error:'不应发出此操作。'});
  h.open();h.edit(h.input('url'),'https://example.test/v1');h.edit(h.input('key'),'TEST_ONLY_EMPTY_NAME');
  h.edit(h.input('name'),'');
  assert.equal(h.input('name').value,'');
  for(let i=0;i<2;i++){
    await h.discover();assert.equal(h.element<HTMLDialogElement>('discovery-dialog').open,true);h.applyDiscovery();
    assert.equal(h.rows().length,26);assert.equal(h.input('name').value,'');
    assert.equal(h.element('discovery-error').hidden,true);assert.doesNotMatch(h.status(),/超时|未填|无效/);
  }
  assert.equal(h.commands().filter(r=>r.op==='discover').length,2);
  assert.equal(h.button('save').disabled,true);assert.equal(h.input('name').validity.valueMissing,true);
  h.button('save').click();await h.submit();
  assert.equal(h.commands().some(r=>r.op==='test'||r.op==='save'),false,'invalid name is local validation, never a network timeout');
  assert.equal(h.element('discovery-error').hidden,true);
  h.edit(h.input('name'),'Example');assert.equal(h.button('save').disabled,false);
});

test('bulk discovery adds all 80 unique models without a name or preexisting ID; search edits still save the entire catalog', async t => {
  const models: AssistantDiscoveredModel[] = Array.from({length: 80}, (_,i) => ({id: `model-${i}`, name: `Model ${i}`}));
  models[0] = {id: 'model-0', name: 'Large model', contextWindow: 131072, maxTokens: 8192, inputModalities: ['text', 'image']};
  models[1] = {id: 'model-1', contextWindow: 2048};
  const state = empty(), h = await mount(t, state, async request => request.op === 'discover' ? {ok: true, models: [...models, models[0]!]} : {ok: false, code: 'CONTROLLED_SAVE', error: '受控保存拒绝，草稿保留。'});
  h.open(); assert.equal(h.button('add-model').disabled, false); assert.ok(h.root.querySelector('.assistant-model-empty'));
  for (const id of ['test', 'test-model', 'candidates', 'model-ids']) assert.equal(h.root.querySelector('#assistant-' + id), null);
  assert.equal(h.root.querySelectorAll('#assistant-editor details').length, 0);
  h.edit(h.input('url'), 'https://controlled.example.test/v1'); h.edit(h.input('key'), 'TEST_ONLY_FORM_KEY'); await h.discover();
  const discovery = h.commands().find(request => request.op === 'discover'); assert.ok(discovery?.op === 'discover');
  assert.equal(discovery.draft.name, '连接1'); assert.deepEqual(discovery.draft.models, []);
  assert.deepEqual(h.ids(), [], 'discovery is a read; the existing draft changes only after explicit confirmation');
  assert.equal(h.root.querySelectorAll('.assistant-discovery-choice input[type=checkbox]').length, 80);
  h.applyDiscovery();
  assert.deepEqual(h.ids(), models.map(model => model.id)); assert.equal(h.saves().length, 0, 'discover never persists a route');
  h.edit(h.input('model-search'), 'model-79'); assert.deepEqual(h.ids(), ['model-79']);
  h.edit(h.rows()[0]!.querySelector<HTMLInputElement>('.assistant-model-name')!, 'Edited in filtered view');
  h.edit(h.input('name'), 'All models'); await h.submit();
  const saved = h.saves().at(-1)!.draft; assert.equal(saved.models.length, 80, 'filtering cannot remove hidden draft rows');
  assert.equal(saved.models[79]!.name, 'Edited in filtered view');
  assert.deepEqual(saved.models[0], {id: 'model-0', name: 'Large model', contextWindow: 131072, maxTokens: 8192, images: true});
  assert.deepEqual(saved.models[1], {id: 'model-1', contextWindow: 2048, maxTokens: 2048, images: false});
  assert.equal(h.input('key').value, 'TEST_ONLY_FORM_KEY'); assert.equal(h.dirty, true);
  h.edit(h.input('model-search'), ''); assert.equal(h.rows().length, 80);
});

test('confirmed discovery refreshes known image and context capabilities while preserving names, order and defaults', async t => {
  const state = original(), before = structuredClone(state);
  const h = await mount(t, state, async request => request.op === 'discover' ? {ok: true, models: [
    {id: 'rich-old', name: 'Provider name must not replace user name', contextWindow: 4096, inputModalities: ['text']},
    {id: 'manual-old', contextWindow: 8192, inputModalities: ['text', 'image']},
  ]} : {ok: false, code: 'CONTROLLED_SAVE', error: '保存未完成，草稿保留。'});
  h.open(); await h.discover();
  assert.deepEqual(h.ids(), ['rich-old', 'manual-old']); assert.equal(h.dirty, false, 'discovery alone cannot alter the draft');
  h.applyDiscovery(); assert.equal(h.dirty, true, 'confirmed image and context changes must mark the draft dirty');
  await h.submit(); const saved = h.saves().at(-1)!.draft;
  assert.deepEqual(saved.models, [
    {...before.providers[0]!.models[0], contextWindow: 4096, maxTokens: 4096, images: false},
    {...before.providers[0]!.models[1], contextWindow: 8192, maxTokens: 1024, images: true},
  ]);
  assert.deepEqual(state.default, before.default); assert.equal(h.commands().some(request => request.op === 'default'), false);
});

test('canceling a capability refresh preserves the existing image declaration and all saved fields', async t => {
  const state = original(), before = structuredClone(state);
  const h = await mount(t, state, async request => request.op === 'discover' ? {ok: true, models: [
    {id: 'rich-old', inputModalities: ['text']}, {id: 'manual-old', inputModalities: ['text', 'image']},
  ]} : {ok: false, code: 'CONTROLLED_SAVE', error: '保存未完成，草稿保留。'});
  h.open(); await h.discover(); h.button('discovery-cancel').click();
  assert.equal(h.dirty, false); await h.submit();
  assert.deepEqual(h.saves().at(-1)!.draft.models, before.providers[0]!.models);
});

test('manual rows support cold edits and deletion; confirmed discovery updates advertised capacity and preserves unlisted rows and default', async t => {
  const state = original(), before = structuredClone(state);
  const h = await mount(t, state, async request => request.op === 'discover' ? {ok: true, models: [{id: 'rich-old', contextWindow: 4096}, {id: 'new-small', contextWindow: 1024}, {id: 'new-small'}]} : {ok: false, code: 'CONTROLLED_SAVE', error: '保存未完成，草稿保留。'});
  h.open(); h.button('add-model').click(); const row = h.rows().at(-1)!;
  assert.equal(h.root.activeElement, row.querySelector('.assistant-model-id'));
  h.edit(row.querySelector<HTMLInputElement>('.assistant-model-id')!, 'manual-new'); h.edit(row.querySelector<HTMLInputElement>('.assistant-model-name')!, 'My name');
  assert.equal(row.querySelector<HTMLButtonElement>('.assistant-model-remove')!.getAttribute('aria-label'), '移除模型 manual-new', 'the delete action describes the current edited ID');
  await h.discover(); h.applyDiscovery(); await h.submit(); const saved = h.saves().at(-1)!.draft;
  assert.deepEqual(saved.models.slice(0, 2), [
    {...before.providers[0]!.models[0], contextWindow: 4096, maxTokens: 4096},
    before.providers[0]!.models[1],
  ]); assert.equal(saved.models.length, 4);
  assert.deepEqual(saved.models[2], {id: 'manual-new', name: 'My name', contextWindow: 131072, maxTokens: 4096, images: false});
  assert.equal(saved.models[3]!.id, 'new-small'); assert.deepEqual(state.default, before.default); assert.equal(h.commands().some(request => request.op === 'default'), false);
  h.rows()[2]!.querySelector<HTMLButtonElement>('.assistant-model-remove')!.click(); assert.deepEqual(h.ids(), ['rich-old', 'manual-old', 'new-small']);
  assert.equal(h.root.activeElement, h.rows()[2]!.querySelector('.assistant-model-id'));
  h.button('add-model').click(); const emptyRow = h.rows().at(-1)!; const saves = h.saves().length;
  await h.submit(); assert.equal(h.saves().length, saves); assert.match(h.status(), /模型 ID/);
  h.edit(emptyRow.querySelector<HTMLInputElement>('.assistant-model-id')!, 'rich-old'); await h.submit(); assert.equal(h.saves().length, saves); assert.match(h.status(), /重复/);
});

for (const answer of [{ok: true, models: []}, {ok: false, code: 'DISCOVERY_UNSUPPORTED', error: '此协议不支持获取目录。'}, {ok: false, code: 'DISCOVERY_FAILED', error: '获取失败。'}] satisfies ModelSettingsResponse[])
test(`empty or failed discovery keeps existing rows and manual entry available: ${answer.ok ? 'empty' : answer.code}`, async t => {
  const state = original(), h = await mount(t, state, async () => answer); h.open(); const before = h.ids(); await h.discover();
  assert.deepEqual(h.ids(), before); assert.equal(h.button('add-model').disabled, false); assert.equal(h.saves().length, 0);
  h.button('add-model').click(); assert.equal(h.rows().length, before.length + 1);
});

test('input changes, cancellation, row removal and disposal fence stale discovery without losing the live draft', async t => {
  const outstanding: {resolve(value: ModelSettingsResponse): void}[] = [];
  const hold = () => {const value = Promise.withResolvers<ModelSettingsResponse>(); outstanding.push(value); return value;};
  t.after(() => {for (const value of outstanding) value.resolve({ok: false, code: 'TEST_CLEANUP', error: 'fixture disposed'});});
  const state = original(); let pending = hold();
  const h = await mount(t, state, async request => request.op === 'discover' ? pending.promise : {ok: false, code: 'CONTROLLED_SAVE', error: '草稿保留。'}); h.open();
  h.button('discover').click(); await tick(); const a = pending, requestId = h.calls.at(-1)!.id;
  h.edit(h.input('url'), 'https://new.example.test/v1'); assert.ok(h.calls.some(call => 'cancel' in call && call.id === requestId));
  pending = hold(); h.button('discover').click(); pending.resolve({ok: true, models: [{id: 'new-winner'}]}); await h.idle(); h.applyDiscovery();
  a.resolve({ok: true, models: [{id: 'late-old'}]}); await tick(); assert.deepEqual(h.ids(), ['rich-old', 'manual-old', 'new-winner']);
  assert.equal(h.element<HTMLDialogElement>('discovery-dialog').open, false, 'a retired response cannot reopen a candidate dialog');
  pending = hold(); h.button('discover').click(); const cancelId = h.calls.at(-1)!.id; h.button('close-editor').click(); pending.resolve({ok: true, models: [{id: 'late-explicit-cancel'}]}); await tick();
  assert.ok(h.calls.some(call => 'cancel' in call && call.id === cancelId)); assert.equal(h.ids().includes('late-explicit-cancel'), false); assert.equal(h.element<HTMLDialogElement>('discovery-dialog').open, false);
  assert.equal(h.element<HTMLFormElement>('editor').hidden, true); h.open(); assert.deepEqual(h.ids(), ['rich-old', 'manual-old']);
  pending = hold(); h.button('discover').click(); h.edit(h.input('name'), 'New request owner'); pending.resolve({ok: true, models: [{id: 'late-cancelled'}]}); await tick(); assert.equal(h.ids().includes('late-cancelled'), false);
  pending = hold(); h.button('discover').click(); h.rows()[0]!.querySelector<HTMLButtonElement>('.assistant-model-remove')!.click(); pending.resolve({ok: true, models: [{id: 'late-removed'}]}); await tick(); assert.deepEqual(h.ids(), ['manual-old']);
  pending = hold(); h.button('discover').click(); const form = h.element<HTMLFormElement>('editor'); h.dispose();
  // Cards now own the sole editor DOM. Disposal may detach or clear it; the
  // late reply must neither reinsert dead UI nor rewrite the retired form.
  const disposedRoot = {html: h.root.innerHTML, ids: h.ids()}, disposedForm = [...form.querySelectorAll<HTMLInputElement>('.assistant-model-id')].map(node => node.value);
  pending.resolve({ok: true, models: [{id: 'after-dispose'}]}); await tick(); assert.deepEqual({html: h.root.innerHTML, ids: h.ids()}, disposedRoot);
  assert.deepEqual([...form.querySelectorAll<HTMLInputElement>('.assistant-model-id')].map(node => node.value), disposedForm);
  assert.equal(h.element<HTMLDialogElement>('discovery-dialog').open, false);
});

for (const kind of ['count', 'utf8-bytes'] as const)
test(`oversized discovered catalog reports a useful error and leaves all existing rows unchanged: ${kind}`, async t => {
  const models = Array.from({length: kind === 'count' ? 1000 : 220}, (_,i) => ({id: kind === 'count' ? `new-${i}` : 'm'.repeat(240) + i, name: kind === 'count' ? undefined : '名'.repeat(128)}));
  const state = original(), h = await mount(t, state, async () => ({ok: true, models})); h.open(); const before = h.ids(); await h.discover();
  assert.deepEqual(h.ids(), before); h.applyDiscovery();
  assert.deepEqual(h.ids(), before); assert.equal(h.saves().length, 0); assert.equal(h.element<HTMLDialogElement>('discovery-dialog').open, true);
  assert.equal(h.element('discovery-dialog-error').hidden, false); assert.match(h.element('discovery-dialog-error').textContent!, /1000|过大/);
});

test('successful save clears the Key and dirty draft, and an invalid default remains repairable within its provider', async t => {
  const initial = original(); initial.default = {provider: A, model: 'deleted-model'};
  let current = structuredClone(initial);
  const h = await mount(t, initial, async request => {
    if (request.op === 'save') {
      const {apiKey: _key, ...publicDraft} = request.draft;
      current = {...current, revision: current.revision + 1, providers: [{...publicDraft, id: A, keyConfigured: true}]};
      return {ok: true, state: structuredClone(current), notice: '连接已保存。'};
    }
    if (request.op === 'default') {
      current = {...current, default: {provider: request.id, model: request.model}};
      return {ok: true, state: structuredClone(current)};
    }
    throw Error('Unexpected form operation');
  });
  const choose = () => h.root.querySelector<HTMLButtonElement>('[data-assistant-op="default"]')!;
  assert.equal(choose().disabled, false, 'matching provider alone cannot make an absent model a valid default');
  h.open(); h.edit(h.input('name'), 'Saved connection'); h.edit(h.input('key'), 'TEST_ONLY_SUCCESS_KEY');
  assert.equal(h.dirty, true); await h.submit();
  assert.equal(h.saves().length, 1); assert.equal(h.input('key').value, '', 'successful receipt clears the write-only credential input');
  assert.equal(h.dirty, false, 'the accepted settings snapshot settles this saved draft');
  assert.equal(choose().disabled, false, 'save cannot hide the repair action while the selected model is still absent');
  choose().click(); await h.idle();
  const repaired = h.commands().filter((request): request is Extract<ModelSettingsRequest, {op: 'default'}> => request.op === 'default');
  assert.deepEqual(repaired, [{op: 'default', id: A, model: 'rich-old'}]);
  assert.equal(choose().disabled, true, 'the acknowledged valid default is now the current connection');
});

test('removing the connection being edited clears only its editor and allows a genuinely fresh connection', async t => {
  const initial = original();
  const h = await mount(t, initial, async request => request.op === 'remove'
    ? {ok: true, state: {...empty(), revision: initial.revision + 1}, notice: '连接已移除。'}
    : {ok: false, code: 'UNEXPECTED', error: 'Unexpected operation'});
  h.open(); h.edit(h.input('name'), 'Unsaved target'); h.edit(h.input('key'), 'TEST_ONLY_REMOVED_DRAFT_KEY'); assert.equal(h.dirty, true);
  h.root.querySelector<HTMLButtonElement>('[data-assistant-op="remove"]')!.click(); await h.idle();
  assert.deepEqual(h.commands().filter(request => request.op === 'remove'), [{op: 'remove', id: A, revision: initial.revision}]);
  assert.equal(h.element<HTMLFormElement>('editor').hidden, true, 'a successful own-source removal cannot leave a deleted edit target open');
  assert.equal(h.input('key').value, ''); assert.equal(h.dirty, false);
  h.button('new').click(); assert.equal(h.element<HTMLFormElement>('editor').hidden, false); assert.equal(h.input('name').value, '连接1'); assert.equal(h.input('key').value, ''); assert.deepEqual(h.ids(), []); assert.equal(h.dirty, false);
});

test('removing another connection preserves the current draft and its original revision fence', async t => {
  const initial = original(), b = 'aegis-user-bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  initial.providers.push({...structuredClone(initial.providers[0]!), id: b, name: 'Other connection'});
  const h = await mount(t, initial, async request => request.op === 'remove'
    ? {ok: true, state: {...initial, revision: initial.revision + 1, providers: initial.providers.filter(provider => provider.id !== b)}}
    : {ok: false, code: 'SETTINGS_CONFLICT', error: '受控冲突，草稿保留。'});
  h.open(); h.edit(h.input('name'), 'Keep this draft'); h.edit(h.input('key'), 'TEST_ONLY_OTHER_DRAFT_KEY'); const ids = h.ids();
  const other = [...h.root.querySelectorAll('.assistant-connection')].find(row => row.querySelector('strong')?.textContent === 'Other connection'); assert.ok(other);
  other.querySelector<HTMLButtonElement>('[data-assistant-op="remove"]')!.click(); await h.idle();
  assert.equal(h.element<HTMLFormElement>('editor').hidden, false); assert.equal(h.input('name').value, 'Keep this draft'); assert.equal(h.input('key').value, 'TEST_ONLY_OTHER_DRAFT_KEY'); assert.deepEqual(h.ids(), ids); assert.equal(h.dirty, true);
  await h.submit(); const saved = h.saves().at(-1)!; assert.equal(saved.draft.id, A); assert.equal(saved.revision, initial.revision, 'a different removal must not rebase an old draft');
  assert.equal(h.dirty, true); assert.match(h.status(), /冲突/);
});

test('a refused removal keeps its own dirty editor and Key for correction', async t => {
  const h = await mount(t, original(), async () => ({ok: false, code: 'SETTINGS_BUSY', error: '受控移除失败，草稿保留。'}));
  h.open(); h.edit(h.input('name'), 'Retain after refusal'); h.edit(h.input('key'), 'TEST_ONLY_REFUSED_DRAFT_KEY'); const ids = h.ids();
  h.root.querySelector<HTMLButtonElement>('[data-assistant-op="remove"]')!.click(); await h.idle();
  assert.equal(h.element<HTMLFormElement>('editor').hidden, false); assert.equal(h.input('name').value, 'Retain after refusal'); assert.equal(h.input('key').value, 'TEST_ONLY_REFUSED_DRAFT_KEY'); assert.equal(h.dirty, true); assert.deepEqual(h.ids(), ids); assert.match(h.status(), /移除失败/);
});

test('changing an existing rich model ID drops its old capabilities while retaining its editable display name', async t => {
  const h = await mount(t, original(), async () => ({ok: false, code: 'CONTROLLED_SAVE', error: '受控保存拒绝。'}));
  h.open(); h.edit(h.rows()[0]!.querySelector<HTMLInputElement>('.assistant-model-id')!, 'different-model'); await h.submit();
  assert.deepEqual(h.saves().at(-1)!.draft.models[0], {id: 'different-model', name: 'Retained capacity', contextWindow: 131072, maxTokens: 4096, images: false});
});

test('discovery immediately shows button progress; response and cancel do not change a clean draft or persist settings', async t => {
  const held = Promise.withResolvers<ModelSettingsResponse>(), state = original();
  t.after(() => held.resolve({ok: false, code: 'TEST_CLEANUP', error: 'fixture disposed'}));
  const h = await mount(t, state, async () => held.promise); h.open(); const before = h.ids();
  assert.equal(h.dirty, false); h.button('discover').focus(); h.button('discover').click();
  assert.equal(h.button('discover').textContent?.trim(), '正在获取模型…', 'progress must be synchronous with the click, before any provider response');
  assert.equal(h.button('discover').disabled, true); assert.deepEqual(h.ids(), before); assert.equal(h.dirty, false);
  assert.equal(h.button('save').disabled, true, 'a discover request cannot silently consume an apparently available save action');
  held.resolve({ok: true, models: [{id: 'new-first'}, {id: 'new-last'}]}); await h.idle();
  const dialog = h.element<HTMLDialogElement>('discovery-dialog'); assert.ok(dialog?.open);
  assert.equal(h.button('discover').disabled, false); assert.equal(h.button('discover').textContent?.trim(), '获取可用模型');
  assert.equal(h.button('save').disabled, false);
  assert.deepEqual(h.ids(), before); assert.equal(h.dirty, false); assert.equal(h.saves().length, 0); assert.equal(h.input('key').value, '');
  h.button('discovery-cancel').click(); assert.equal(dialog.open, false); assert.deepEqual(h.ids(), before); assert.equal(h.dirty, false); assert.equal(h.saves().length, 0);
  await h.discover(); assert.equal(dialog.open, true);
  // JSDOM models open/close only. Dispatch the native cancel event and its
  // uncanceled default close; real Escape/inert/focus is verified by Native.
  const event = new h.dom.window.Event('cancel', {cancelable: true}); if (dialog.dispatchEvent(event) && dialog.open) dialog.close();
  assert.equal(dialog.open, false); assert.deepEqual(h.ids(), before); assert.equal(h.dirty, false); assert.equal(h.saves().length, 0);
  await h.discover(); h.input('discovery-search').focus(); h.button('discovery-close').click();
  assert.equal(dialog.open, false); assert.equal(h.root.activeElement, h.button('discover')); assert.deepEqual(h.ids(), before); assert.equal(h.dirty, false); assert.equal(h.saves().length, 0);
  assert.equal(h.element('state-reload').hidden, true); assert.equal(h.root.querySelector('#assistant-refresh'), null);
  assert.equal(h.status().includes('设置已读取'), false);
});

test('candidate search and visible-only toggle preserve hidden selections; confirmation adds only checked new models', async t => {
  const state = original(), h = await mount(t, state, async () => ({ok: true, models: [{id: 'rich-old', contextWindow: 1024},
    {id: 'alpha-a'}, {id: 'alpha-b'}, {id: 'hidden-z'}, {id: 'hidden-z'}]})); h.open(); await h.discover();
  const choices = () => [...h.root.querySelectorAll<HTMLInputElement>('.assistant-discovery-choice input[type=checkbox]')];
  assert.equal(choices().length, 4); const existing = choices().find(box => box.value === 'rich-old')!;
  assert.equal(existing.checked, true); assert.equal(existing.disabled, true); existing.click(); assert.equal(existing.checked, true);
  h.edit(h.input('discovery-search'), 'alpha'); assert.deepEqual(choices().map(box => box.value), ['alpha-a', 'alpha-b']);
  h.button('discovery-toggle').click(); assert.ok(choices().every(box => !box.checked));
  h.edit(h.input('discovery-search'), ''); assert.equal(choices().find(box => box.value === 'hidden-z')!.checked, true, 'search-hidden selection must not be cleared by the visible toggle');
  const alpha = choices().find(box => box.value === 'alpha-a')!; alpha.focus(); alpha.click();
  assert.equal(alpha.isConnected, true, 'checkbox selection cannot replace its focused DOM node'); assert.equal(h.root.activeElement, alpha);
  alpha.click(); assert.equal(alpha.checked, false); assert.equal(h.root.activeElement, alpha); alpha.click();
  assert.equal(h.dirty, false); assert.deepEqual(h.ids(), ['rich-old', 'manual-old']);
  const dialog = h.element<HTMLDialogElement>('discovery-dialog'); h.input('discovery-search').dispatchEvent(new h.dom.window.KeyboardEvent('keydown', {key: 'Enter', bubbles: true, cancelable: true}));
  assert.equal(h.saves().length, 0, 'Enter in a candidate search cannot submit the editor save form'); assert.equal(dialog.open, true);
  h.applyDiscovery(); assert.equal(dialog.open, false); assert.deepEqual(h.ids(), ['rich-old', 'manual-old', 'alpha-a', 'hidden-z']); assert.equal(h.dirty, true); assert.equal(h.saves().length, 0);
  await h.submit(); assert.deepEqual(h.saves().at(-1)!.draft.models.slice(0, 2), [
    {...state.providers[0]!.models[0], contextWindow: 1024, maxTokens: 1024},
    state.providers[0]!.models[1],
  ], 'confirmed capacity refresh clamps the existing budget while preserving every other existing and unlisted field');
  assert.equal(h.saves().at(-1)!.revision, state.revision);
});

test('zero new selections close harmlessly, and a configuration edit retires a previously opened candidate dialog', async t => {
  const h = await mount(t, original(), async () => ({ok: true, models: [{id: 'new-a'}, {id: 'new-b'}]})); h.open(); const before = h.ids();
  await h.discover(); h.button('discovery-toggle').click(); h.applyDiscovery(); assert.deepEqual(h.ids(), before); assert.equal(h.dirty, false);
  await h.discover(); const oldApply = h.button('discovery-apply');
  h.edit(h.input('url'), 'https://changed.example.test/v1'); assert.equal(h.element<HTMLDialogElement>('discovery-dialog').open, false);
  oldApply.click(); assert.deepEqual(h.ids(), before); assert.equal(h.saves().length, 0); assert.equal(h.input('url').value, 'https://changed.example.test/v1');
});

test('candidate labels treat advertised markup as text and cancellation never adopts it', async t => {
  const id = '<img src=x onerror=bad()>', name = '<script>bad()</script>';
  const h = await mount(t, original(), async () => ({ok: true, models: [{id, name}]})); h.open(); await h.discover();
  const list = h.element('discovery-list'); assert.ok(list.textContent?.includes(id)); assert.equal(list.querySelector<HTMLElement>('.assistant-discovery-id')!.title, name); assert.equal(list.querySelector('img,script'), null);
  assert.equal(list.querySelector<HTMLInputElement>('input[type=checkbox]')!.value, id);
  h.button('discovery-cancel').click(); assert.deepEqual(h.ids(), ['rich-old', 'manual-old']); assert.equal(h.dirty, false);
});

test('transport rejection is localized without exposing the thrown endpoint or losing draft and Key', async t => {
  const h = await mount(t, original(), async () => {throw Error('PRIVATE_ENGLISH_FAILURE https://private.example.test/?secret=TEST_ONLY');}); h.open();
  h.edit(h.input('key'), 'TEST_ONLY_KEEP_ON_FAILURE'); const before = h.ids(); await h.discover();
  const error = h.element('discovery-error'); assert.equal(error.hidden, false); assert.match(error.textContent!, /获取|连接|重试/);
  assert.doesNotMatch(error.textContent!, /PRIVATE_ENGLISH|private\.example|secret=/); assert.deepEqual(h.ids(), before); assert.equal(h.input('key').value, 'TEST_ONLY_KEEP_ON_FAILURE');
  assert.equal(h.saves().length, 0); assert.equal(h.element<HTMLDialogElement>('discovery-dialog').open, false); assert.equal(h.button('discover').disabled, false);
});

test('a delayed previous close event cannot retire a newly opened discovery chooser', async t => {
  let generation = 0;
  const h = await mount(t, original(), async () => ({ok: true, models: [{id: ++generation === 1 ? 'old-candidate' : 'new-candidate'}]})); h.open();
  await h.discover(); h.button('discovery-cancel').click(); await h.discover();
  const dialog = h.element<HTMLDialogElement>('discovery-dialog'); assert.equal(dialog.open, true);
  // The shim closes synchronously; this explicit late event tests only the
  // queued old-close guard, not browser top-layer timing or focus behavior.
  dialog.dispatchEvent(new h.dom.window.Event('close')); assert.equal(dialog.open, true);
  h.applyDiscovery(); assert.deepEqual(h.ids(), ['rich-old', 'manual-old', 'new-candidate']); assert.equal(h.saves().length, 0);
});

test('provider cards share one editor; clean switching, dirty refusal and confirmed switching keep the intended owner', async t => {
  const state = original(), b = 'aegis-user-bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  state.providers.push({...structuredClone(state.providers[0]!), id: b, name: 'Other connection'});
  const h = await mount(t, state, async () => ({ok: false, code: 'UNEXPECTED_WRITE', error: '不应写入。'}));
  const card = (id: string) => h.root.querySelector<HTMLElement>(`.assistant-connection[data-provider-id="${id}"]`)!;
  const edit = (id: string) => card(id).querySelector<HTMLButtonElement>('[data-assistant-op="edit"]')!;
  const form = h.element<HTMLFormElement>('editor'); let confirms = 0, allow = false; h.dom.window.confirm = () => {confirms++; return allow;};
  h.open(); assert.equal(form.closest('.assistant-connection'), card(A)); assert.equal(edit(A).getAttribute('aria-expanded'), 'true');
  edit(b).click(); assert.equal(confirms, 0); assert.equal(form.closest('.assistant-connection'), card(b)); assert.equal(edit(A).getAttribute('aria-expanded'), 'false');
  assert.equal(h.root.querySelectorAll('#assistant-editor').length, 1); assert.equal(card(A).querySelector('form'), null);
  h.edit(h.input('name'), 'Dirty B'); h.edit(h.input('key'), 'TEST_ONLY_CARD_DRAFT_KEY'); const before = h.ids();
  edit(A).click(); assert.equal(confirms, 1); assert.equal(form.closest('.assistant-connection'), card(b)); assert.equal(h.input('name').value, 'Dirty B'); assert.equal(h.input('key').value, 'TEST_ONLY_CARD_DRAFT_KEY'); assert.deepEqual(h.ids(), before); assert.equal(h.dirty, true);
  edit(b).click(); assert.equal(confirms, 2); assert.equal(form.hidden, false, 'refusing collapse cannot hide the unsaved editor');
  allow = true; edit(A).click(); assert.equal(confirms, 3); assert.equal(form.closest('.assistant-connection'), card(A)); assert.equal(h.input('name').value, state.providers[0]!.name); assert.equal(h.input('key').value, ''); assert.equal(h.dirty, false);
  edit(A).click(); assert.equal(form.hidden, true); h.button('new').click(); assert.equal(form.closest('.assistant-connection')?.id, 'assistant-editor-home'); assert.equal(form.hidden, false);
  assert.equal(h.root.querySelectorAll('#assistant-editor').length, 1); assert.equal(h.saves().length, 0); assert.equal(h.commands().some(request => request.op === 'remove' || request.op === 'default'), false);
});

test('save receipts collapse the shared editor and later removal still preserves another source draft', async t => {
  const initial = original(), b = 'aegis-user-bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'; initial.providers.push({...structuredClone(initial.providers[0]!), id: b, name: 'Other connection'});
  let state = structuredClone(initial);
  const h = await mount(t, initial, async request => {
    if (request.op === 'save') {
      const {apiKey: _key, ...draft} = request.draft; assert.equal(draft.id, A);
      state = {...state, revision: state.revision + 1, providers: state.providers.map(provider => provider.id === A ? {...draft, id: A, keyConfigured: true} : provider)};
      return {ok: true, state: structuredClone(state)};
    }
    assert.equal(request.op, 'remove'); if (request.op !== 'remove') throw Error('Unexpected operation');
    state = {...state, revision: state.revision + 1, providers: state.providers.filter(provider => provider.id !== request.id), default: request.id === A ? {provider: '', model: ''} : state.default}; return {ok: true, state: structuredClone(state)};
  });
  const card = (id: string) => h.root.querySelector<HTMLElement>(`.assistant-connection[data-provider-id="${id}"]`)!;
  const form = h.element<HTMLFormElement>('editor'); h.open(); h.edit(h.input('name'), 'Saved A'); h.edit(h.input('key'), 'TEST_ONLY_CARD_SAVE_KEY'); await h.submit();
  assert.equal(h.element('editor'), form); assert.equal(form.closest('.assistant-connection')?.id, 'assistant-editor-home'); assert.equal(card(A).querySelector('strong')!.textContent, 'Saved A'); assert.equal(form.hidden, true); assert.equal(h.input('key').value, ''); assert.equal(h.dirty, false);
  assert.equal(card(A).querySelector<HTMLButtonElement>('[data-assistant-op="edit"]')!.getAttribute('aria-expanded'), 'false');
  card(A).querySelector<HTMLButtonElement>('[data-assistant-op="edit"]')!.click();
  assert.equal(form.hidden, false); assert.equal(form.closest('.assistant-connection'), card(A));
  h.edit(h.input('name'), 'Keep after B removal'); h.edit(h.input('key'), 'TEST_ONLY_CARD_KEEP_KEY'); const before = h.ids();
  card(b).querySelector<HTMLButtonElement>('[data-assistant-op="remove"]')!.click(); await h.idle();
  assert.equal(h.element('editor'), form); assert.equal(form.closest('.assistant-connection'), card(A)); assert.equal(h.input('name').value, 'Keep after B removal'); assert.equal(h.input('key').value, 'TEST_ONLY_CARD_KEEP_KEY'); assert.deepEqual(h.ids(), before); assert.equal(h.dirty, true);
  card(A).querySelector<HTMLButtonElement>('[data-assistant-op="remove"]')!.click(); await h.idle();
  assert.equal(form.hidden, true); assert.equal(h.input('key').value, ''); assert.equal(h.dirty, false); assert.equal(h.root.querySelectorAll('.assistant-connection[data-provider-id]').length, 0); assert.equal(h.root.querySelectorAll('#assistant-editor').length, 1);
  h.button('new').click(); assert.equal(form.hidden, false); assert.equal(form.closest('.assistant-connection')?.id, 'assistant-editor-home'); assert.deepEqual(h.ids(), []);
});

test('a state receipt that removes the edited source keeps its dirty editor visible without rebasing or recreating that source', async t => {
  const initial = original(), b = 'aegis-user-bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'; initial.providers.push({...structuredClone(initial.providers[0]!), id: b, name: 'Other connection'});
  const h = await mount(t, initial, async request => request.op === 'default'
    ? {ok: true, state: {...initial, revision: initial.revision + 1, providers: initial.providers.filter(provider => provider.id === b), default: {provider: b, model: 'rich-old'}}}
    : {ok: false, code: 'NOT_FOUND', error: '原连接已被移除，草稿保留，请重新载入。'});
  h.open(); const form = h.element<HTMLFormElement>('editor'); h.edit(h.input('name'), 'Keep removed A draft'); h.edit(h.input('key'), 'TEST_ONLY_ORPHAN_EDITOR_KEY'); const before = h.ids();
  h.input('key').focus();
  h.root.querySelector<HTMLElement>(`.assistant-connection[data-provider-id="${b}"]`)!.querySelector<HTMLButtonElement>('[data-assistant-op="default"]')!.click(); await h.idle();
  assert.equal(form.isConnected, true); assert.equal(form.hidden, false); assert.equal(form.closest('.assistant-connection')?.id, 'assistant-editor-home');
  assert.equal(h.element('editor-home').hidden, false, 'an absent source card cannot hide the only copy of an unsaved draft');
  assert.equal(h.input('name').value, 'Keep removed A draft'); assert.equal(h.input('key').value, 'TEST_ONLY_ORPHAN_EDITOR_KEY'); assert.deepEqual(h.ids(), before); assert.equal(h.dirty, true);
  assert.equal(h.root.activeElement?.closest('.assistant-connection[data-provider-id]'), null, 'receipt reconciliation cannot transfer input focus to a different provider header');
  await h.submit(); const submitted = h.saves().at(-1)!; assert.equal(submitted.draft.id, A); assert.equal(submitted.revision, initial.revision);
  assert.equal(submitted.draft.apiKey, 'TEST_ONLY_ORPHAN_EDITOR_KEY'); assert.deepEqual(submitted.draft.models, initial.providers[0]!.models);
  assert.equal(form.hidden, false); assert.equal(h.element('editor-home').hidden, false); assert.equal(h.dirty, true); assert.equal(h.input('key').value, 'TEST_ONLY_ORPHAN_EDITOR_KEY');
});

test('new provider submit requires a valid model catalog while manual entry remains available after discovery fails', async t => {
  const h = await mount(t, empty(), async () => ({ok: false, code: 'DISCOVERY_FAILED', error: '获取失败，请核对地址。'}));
  h.open(); h.edit(h.input('name'), 'Manual service'); h.edit(h.input('url'), 'https://models.example.test/v1');
  assert.equal(h.button('save').disabled, true, 'an empty catalog cannot create a usable provider');
  await h.discover(); assert.equal(h.button('save').disabled, true);
  h.button('add-model').click(); assert.equal(h.button('save').disabled, true);
  h.edit(h.rows()[0]!.querySelector<HTMLInputElement>('.assistant-model-id')!, 'manual-model');
  assert.equal(h.button('save').disabled, false, 'manual configuration cannot depend on provider discovery support');
  h.button('add-model').click(); assert.equal(h.button('save').disabled, true);
  h.edit(h.rows()[1]!.querySelector<HTMLInputElement>('.assistant-model-id')!, 'manual-model');
  assert.equal(h.button('save').disabled, true, 'duplicate IDs are not a valid catalog');
  h.edit(h.rows()[1]!.querySelector<HTMLInputElement>('.assistant-model-id')!, 'another-model');
  assert.equal(h.button('save').disabled, false);
  h.edit(h.input('url'), ''); assert.equal(h.button('save').disabled, true);
  assert.equal(h.saves().length, 0, 'validation and failed discovery never persist a provider');
});

test('creating a provider waits for the save receipt, collapses after success and allows editing the saved connection', async t => {
  const held = Promise.withResolvers<ModelSettingsResponse>();
  t.after(() => held.resolve({ok: false, code: 'TEST_CLEANUP', error: 'fixture disposed'}));
  const h = await mount(t, empty(), async () => held.promise);
  h.open(); assert.equal(h.button('save').textContent, '创建提供商');
  h.edit(h.input('name'), 'New service'); h.edit(h.input('url'), 'https://models.example.test/v1'); h.edit(h.input('key'), 'TEST_ONLY_NEW_SERVICE_KEY');
  h.button('add-model').click(); h.edit(h.rows()[0]!.querySelector<HTMLInputElement>('.assistant-model-id')!, 'manual-model');
  const pending = h.submit(); await tick();
  assert.equal(h.element<HTMLFormElement>('editor').hidden, false, 'sending is not a confirmed save');
  assert.equal(h.button('save').disabled, true);
  const sent = h.saves()[0]!.draft, {apiKey: _key, ...publicDraft} = sent;
  held.resolve({ok: true, state: {...empty(), revision: 1, providers: [{...publicDraft, id: A, keyConfigured: true}], default: {provider: A, model: 'manual-model'}}, notice: '连接已保存，可在助手中选择模型。'});
  await pending;
  assert.equal(h.element<HTMLFormElement>('editor').hidden, true);
  assert.equal(h.element('editor-home').hidden, true);
  assert.equal(h.input('key').value, ''); assert.equal(h.dirty, false);
  assert.equal(h.element('status').hidden, false); assert.match(h.status(), /连接已保存/);
  assert.equal(h.root.querySelectorAll('.assistant-connection[data-provider-id]').length, 1);
  const edit = h.root.querySelector<HTMLButtonElement>('[data-assistant-op="edit"]')!;
  assert.equal(edit.getAttribute('aria-expanded'), 'false'); edit.click();
  assert.equal(h.button('save').textContent, '保存'); assert.equal(h.input('name').value, 'New service'); assert.deepEqual(h.ids(), ['manual-model']);
  assert.equal(h.input('key').value, ''); assert.match(h.input('key').placeholder, /已保存/);
});

test('failed or unconfirmed saves keep the editor and draft available for correction', async t => {
  let reply: ModelSettingsResponse = {ok: false, code: 'SAVE_UNCONFIRMED', error: '保存结果未确认，请重新载入核对。'};
  const h = await mount(t, original(), async () => reply);
  h.open(); assert.equal(h.button('save').textContent, '保存');
  h.edit(h.input('name'), 'Keep draft'); h.edit(h.input('key'), 'TEST_ONLY_UNCONFIRMED_KEY');
  await h.submit();
  assert.equal(h.element<HTMLFormElement>('editor').hidden, false); assert.equal(h.dirty, true);
  assert.equal(h.input('key').value, 'TEST_ONLY_UNCONFIRMED_KEY'); assert.equal(h.input('name').value, 'Keep draft');
  reply = {ok: true}; await h.submit();
  assert.equal(h.element<HTMLFormElement>('editor').hidden, false, 'an incomplete receipt cannot close the only draft');
  assert.equal(h.dirty, true); assert.equal(h.input('key').value, 'TEST_ONLY_UNCONFIRMED_KEY');
});

test('a rejected replacement key is never saved and cancel restores the original connection', async t => {
  const initial = original(), probes: Extract<ModelSettingsRequest, {op: 'test'}>[] = [];
  const h = await mount(t, initial, async () => ({ok: true, state: initial}), async value => {probes.push(value); return {ok: false, code: 'AUTH', error: '服务拒绝了访问，请核对 API Key 和模型权限。'};});
  h.open(); h.edit(h.input('key'), 'TEST_ONLY_BAD_REPLACEMENT'); await h.submit();
  assert.equal(probes.length, 1); assert.equal(probes[0]!.draft.apiKey, 'TEST_ONLY_BAD_REPLACEMENT');
  assert.equal(probes[0]!.model, 'manual-old', 'validate the configured default when it remains in the catalog');
  assert.equal(h.saves().length, 0); assert.equal(h.element<HTMLFormElement>('editor').hidden, false);
  assert.equal(h.input('key').value, 'TEST_ONLY_BAD_REPLACEMENT'); assert.equal(h.dirty, true); assert.match(h.status(), /拒绝/);
  h.button('close-editor').click(); h.open();
  assert.equal(h.input('key').value, ''); assert.match(h.input('key').placeholder, /已保存/); assert.deepEqual(h.ids(), ['rich-old', 'manual-old']);
});

for (const action of ['cancel', 'edit', 'validation-model'] as const) test(`a late successful validation cannot save after ${action}`, async t => {
  const held = Promise.withResolvers<ModelSettingsResponse>();
  t.after(() => held.resolve({ok: false, code: 'TEST_CLEANUP', error: 'fixture disposed'}));
  const h = await mount(t, original(), async () => ({ok: true, state: original()}), async () => held.promise);
  h.open(); h.edit(h.input('key'), 'TEST_ONLY_PENDING_KEY'); const pending = h.submit(); await tick();
  assert.equal(h.saves().length, 0, 'validation must finish before the first persistent write');
  assert.match(h.status(), /验证/); assert.equal(h.button('close-editor').disabled, false);
  const probe = h.calls.find(value => 'request' in value && value.request.op === 'test'); assert.ok(probe);
  if (action === 'cancel') h.button('close-editor').click();
  else if (action === 'edit') h.edit(h.input('key'), 'TEST_ONLY_NEWER_DRAFT');
  else {const choice=h.element<HTMLSelectElement>('validation-model');choice.value='rich-old';choice.dispatchEvent(new h.dom.window.Event('change',{bubbles:true}));}
  held.resolve({ok: true, elapsedMs: 1}); await pending; await tick();
  assert.ok(h.calls.some(value => 'cancel' in value && value.id === probe.id)); assert.equal(h.saves().length, 0);
  assert.equal(h.element<HTMLFormElement>('editor').hidden, action === 'cancel');
  if (action === 'edit') {assert.equal(h.input('key').value, 'TEST_ONLY_NEWER_DRAFT'); assert.equal(h.dirty, true);}
  if (action === 'validation-model') assert.equal(h.element<HTMLSelectElement>('validation-model').value,'rich-old');
});

test('a name-only edit saves without a model probe', async t => {
  const state = original();
  const h = await mount(t, state, async request => {
    assert.equal(request.op, 'save'); if (request.op !== 'save') throw Error('Unexpected operation');
    return {ok: true, state: {...state, revision: state.revision + 1, providers: state.providers.map(provider => ({...provider, name: request.draft.name}))}};
  });
  h.open(); h.edit(h.input('name'), 'Renamed connection'); await h.submit();
  assert.equal(h.commands().filter(value => value.op === 'test').length, 0); assert.equal(h.saves().length, 1);
  assert.equal(h.element<HTMLFormElement>('editor').hidden, true);
});

test('new connections receive a distinct editable name and explain a cleared required name',async t=>{
  const state=original();state.providers[0]!.name='连接1';
  state.providers.push({...structuredClone(state.providers[0]!),id:'aegis-user-bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',name:'连接2'});
  const h=await mount(t,state,async()=>({ok:false,code:'UNEXPECTED',error:'不应发送。'}));
  h.button('new').click();assert.equal(h.input('name').value,'连接3');assert.equal(h.dirty,false);
  h.edit(h.input('name'),'');assert.match(h.element('name-error').textContent??'',/连接名称/);assert.equal(h.element('name-error').hidden,false);
  h.edit(h.input('name'),'我的服务');assert.equal(h.element('name-error').hidden,true);
  assert.equal(h.input('name').value,'我的服务');assert.equal(h.saves().length,0);
});

test('explicitly choosing another validation model tests it without replacing the current default',async t=>{
  const initial=original(),h=await mount(t,initial,async()=>({ok:true,state:initial}));h.open();
  const choice=h.element<HTMLSelectElement>('validation-model');assert.equal(choice.value,'manual-old');
  choice.value='rich-old';choice.dispatchEvent(new h.dom.window.Event('change',{bubbles:true}));await h.submit();
  const probe=h.commands().find(r=>r.op==='test');assert.ok(probe?.op==='test');assert.equal(probe.model,'rich-old');
  assert.equal(h.saves().length,1);assert.equal(h.saves()[0]!.initialModel,undefined,'testing a model does not replace an existing default');
});

test('a public catalog and corrected Key cannot be trapped by an unavailable first model', {timeout:30000},async t=>{
  const good='TEST_ONLY_CORRECTED_KEY',bad='TEST_ONLY_WRONG_KEY';
  const calls:Array<{method:string|undefined;model?:string;goodKey:boolean}>=[];
  const server=createServer(async(req,res)=>{
    let raw='';for await(const chunk of req)raw+=chunk;
    const body=raw?JSON.parse(raw):{};const goodKey=req.headers.authorization==='Bearer '+good;
    calls.push({method:req.method,model:body.model,goodKey});
    if(req.method==='GET'){res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify({data:[{id:'blocked-model'},{id:'working-flash'}]}));return;}
    if(!goodKey||body.model==='blocked-model'){res.writeHead(goodKey?403:401,{'content-type':'application/json'}).end(JSON.stringify({error:{message:'TEST_ONLY_PROVIDER_BODY'}}));return;}
    res.writeHead(200,{'content-type':'text/event-stream'}).end('data: '+JSON.stringify({id:'probe',object:'chat.completion.chunk',model:body.model,choices:[{index:0,delta:{role:'assistant',content:'OK'},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n');
  });
  await new Promise<void>(done=>server.listen(0,'127.0.0.1',done));t.after(()=>{server.closeAllConnections();server.close();});
  const base=fileURLToPath(new URL('../.artifacts/model-management/',import.meta.url));await mkdir(base,{recursive:true});
  const root=await mkdtemp(join(base,'corrected-key-')),host=await startAssistantHost({dataRoot:root,skills:false,contextualTitles:false}),settings=createModelSettings(host);
  t.after(async()=>{await host.fiber.dispose();assert.equal(dirname(resolve(root)),resolve(base));await rm(root,{recursive:true,force:true});});
  const initial=await settings.handle({op:'state'});assert.ok(initial.ok&&initial.state);
  const h=await mount(t,initial.state,r=>settings.handle(r),r=>settings.handle(r));h.open();h.edit(h.input('name'),'My service');
  h.edit(h.input('url'),`http://127.0.0.1:${(server.address() as {port:number}).port}/v1`);h.edit(h.input('key'),good);
  await h.discover();h.applyDiscovery();await h.submit();
  assert.match(h.status(),/blocked-model/);assert.equal(h.saves().length,0);
  const choice=h.element<HTMLSelectElement>('validation-model');assert.ok(choice,'the user needs a way to choose an accessible validation model without removing the catalog');
  choice.value='working-flash';choice.dispatchEvent(new h.dom.window.Event('change',{bubbles:true}));
  h.edit(h.input('key'),bad);await h.discover();h.applyDiscovery();await h.submit();
  assert.match(h.status(),/拒绝/);assert.equal(h.input('key').value,bad);assert.equal(h.saves().length,0);
  h.edit(h.input('key'),good);assert.equal(h.status(),'');await h.discover();h.applyDiscovery();await h.submit();
  assert.equal(h.element('editor').hidden,true);assert.equal(h.saves().length,1);
  assert.deepEqual(calls.filter(c=>c.method==='POST'),[{method:'POST',model:'blocked-model',goodKey:true},{method:'POST',model:'working-flash',goodKey:false},{method:'POST',model:'working-flash',goodKey:true}]);
  const saved=await settings.handle({op:'state'});assert.ok(saved.ok&&saved.state);assert.deepEqual(saved.state.providers[0]!.models.map(m=>m.id),['blocked-model','working-flash']);
  assert.equal(saved.state.default.model,'working-flash','the first chat must use the model that was actually validated, preserving the catalog order');
});

test('an oversized save is rejected before any model validation and keeps the draft', async t => {
  const state = original();
  state.providers[0]!.models = Array.from({length: 1000}, (_, index) => ({id: `model-${index}`, name: 'n'.repeat(128), contextWindow: 32768, maxTokens: 4096, images: false}));
  state.default.model = 'model-0';
  const h = await mount(t, state, async () => ({ok: false, code: 'UNEXPECTED_WRITE', error: '不应写入。'}));
  h.open(); h.edit(h.input('key'), 'TEST_ONLY_OVERSIZED_REPLACEMENT');
  assert.equal(h.element<HTMLFormElement>('editor').checkValidity(), true, 'valid fields can still exceed the complete transport budget');
  await h.submit();
  assert.equal(h.commands().filter(value => value.op === 'test' || value.op === 'save').length, 0, 'a known unsavable draft must not send a potentially billed model request');
  assert.match(h.status(), /配置过大/); assert.equal(h.element<HTMLFormElement>('editor').hidden, false);
  assert.equal(h.input('key').value, 'TEST_ONLY_OVERSIZED_REPLACEMENT'); assert.equal(h.dirty, true);
});

test('credential errors point to the masked input on discovery and validation, without exposing the key', async t => {
  const reject = async () => ({ok: false as const, code: 'INVALID_CREDENTIAL', error: 'SECRET_SENTINEL'});
  const h = await mount(t, original(), reject, reject);
  h.open();
  const key = h.input('key'), error = h.element('key-error');
  for (const [value, reason] of [['A BC', /第 2 个字符是空格/], ['  AB\u200bC', /第 5 个字符不可见/], ['ABC，', /第 4 个字符不受支持/]] as const) {
    h.edit(key, value);
    assert.equal(error.hidden, true);
    await h.discover();
    assert.equal(error.hidden, false);
    assert.match(error.textContent!, reason);
    assert.equal(h.root.activeElement, key);
    assert.equal(key.value, value);
    assert.equal(key.getAttribute('aria-invalid'), 'true');
    assert.equal(h.element('discovery-error').hidden, true);
    assert.ok(!h.root.textContent!.includes('SECRET_SENTINEL'));
  }
  await h.submit();
  assert.equal(h.saves().length, 0);
  assert.match(error.textContent!, /第 4 个字符/);
  h.edit(key, 'TEST_ONLY');
  assert.equal(error.hidden, true);
  assert.equal(key.hasAttribute('aria-invalid'), false);
});

test('missing credential is distinct from service refusal', async t => {
  const h = await mount(t, original(), async () => ({ok: false, code: 'MISSING_CREDENTIAL', error: 'missing'}));
  h.open();
  await h.discover();
  assert.match(h.element('key-error').textContent!, /请填写 API Key/);
  h.button('close-editor').click();
  h.open();
  assert.equal(h.element('key-error').hidden, true);
});
