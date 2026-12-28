import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {createServer} from 'node:http';
import {mkdir, mkdtemp, readFile, rm} from 'node:fs/promises';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setImmediate as tick, setTimeout as delay} from 'node:timers/promises';
import {build} from 'esbuild';
import {JSDOM} from 'jsdom';
import {installDialogSupport} from './support/dialog.ts';
import type {Context} from '@deepseek-ai/cordis';
import {startAssistantHost} from '../src/host/host.ts';
import {createModelSettings} from '../src/host/model-settings.ts';
import type {AssistantModelSettings, AssistantProviderDraft, AssistantProviderView, ModelSettingsRequest, ModelSettingsResponse} from '../src/model-settings.ts';

type Envelope = {id: string; request: ModelSettingsRequest} | {id: string; cancel: true};
type FormModule = {initializeAssistantModels(root: ShadowRoot, request: (value: Envelope) => Promise<ModelSettingsResponse>, dirty: (value: boolean) => void, ready?: () => void, translate?: (cn: string, tw: string, en: string) => string): () => void};
const A = 'aegis-user-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const B = 'aegis-user-bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const original: AssistantProviderView = {id: A, name: 'Original A', api: 'openai-completions', baseURL: 'https://original.example.test/v1', auth: 'key', keyConfigured: true,
  models: [{id: 'retained-model', name: 'Original capability', contextWindow: 98304, maxTokens: 8192, images: true}]};
const updated: AssistantProviderView = {...original, name: 'External A', api: 'anthropic-messages', baseURL: 'https://updated.example.test/api', keyConfigured: false,
  models: [{id: 'retained-model', name: 'Changed capability', contextWindow: 65536, maxTokens: 1024, images: false},
    {id: 'added-model', name: 'Added capability', contextWindow: 262144, maxTokens: 16384, images: true}]};
const other: AssistantProviderView = {...original, id: B, name: 'Other B'};
const initialState = (): AssistantModelSettings => ({revision: 1, writable: true,
  protocols: ['openai-completions', 'openai-responses', 'anthropic-messages'], providers: structuredClone([original]), deployment: [], default: {provider: A, model: 'retained-model'}});
const latestState = (): AssistantModelSettings => ({...initialState(), revision: 2,
  protocols: ['openai-completions', 'anthropic-messages'], providers: structuredClone([other, updated])});

// Compile the actual overlay form when the test executes. No alternate form or
// implementation-private editor API is supplied by these tests.
let formAssets: Promise<{module: FormModule; section: string}> | undefined;
function actualForm() {
  return formAssets ??= (async () => {
    const dir = new URL('../browser/overlay/chrome/browser/resources/settings/aegis_page/', import.meta.resolve('@gcsa-aegis/assistant/package.json'));
    const compiled = await build({entryPoints: [fileURLToPath(new URL('assistant_models.ts', dir))], bundle: true, write: false, format: 'esm', platform: 'browser'});
    const module = await import('data:text/javascript;base64,' + Buffer.from(compiled.outputFiles[0]!.text).toString('base64')) as FormModule;
    const markup = await readFile(new URL('aegis_page.html', dir), 'utf8');
    const begin = markup.indexOf('<section aria-labelledby="assistant-models-title">'); assert.ok(begin >= 0);
    const end = markup.indexOf('</section>', begin); assert.ok(end > begin);
    return {module, section: markup.slice(begin, end + '</section>'.length)};
  })();
}

async function mount(t: TestContext, service: (value: Envelope) => Promise<ModelSettingsResponse>, translate?: (cn: string, tw: string, en: string) => string) {
  const assets = await actualForm();
  const dom = new JSDOM('<body><main id="host"></main></body>', {url: 'https://settings.test', pretendToBeVisual: true});
  installDialogSupport(dom.window);
  const root = dom.window.document.querySelector('#host')!.attachShadow({mode: 'open'}); root.innerHTML = assets.section;
  const calls: Envelope[] = [], confirmations: string[] = []; let allowDiscard = true, dirty = false;
  dom.window.confirm = message => {confirmations.push(String(message)); return allowDiscard;};
  const dispose = assets.module.initializeAssistantModels(root, async value => {calls.push(structuredClone(value)); return service(value);}, value => {dirty = value;}, undefined, translate);
  t.after(() => {dispose(); dom.window.close();});
  const element = <T extends HTMLElement>(id: string) => root.querySelector<T>('#assistant-' + id)!;
  const input = (id: string) => element<HTMLInputElement>(id);
  const button = (id: string) => element<HTMLButtonElement>(id);
  const protocol = element<HTMLSelectElement>('protocol'), form = element<HTMLFormElement>('editor');
  async function idle() {
    const signal = AbortSignal.timeout(5000);
    while (form.getAttribute('aria-busy') === 'true') await delay(5, undefined, {signal});
    await tick();
  }
  const commands = () => calls.flatMap(value => 'request' in value ? [value.request] : []);
  const saves = () => commands().filter((value): value is Extract<ModelSettingsRequest, {op: 'save'}> => value.op === 'save');
  const modelIds = () => [...root.querySelectorAll<HTMLInputElement>('.assistant-model-id')].map(node => node.value);
  const addModel = (id: string) => {button('add-model').click(); const node = root.querySelector<HTMLInputElement>('.assistant-model-row:last-child .assistant-model-id')!; node.value = id; node.dispatchEvent(new dom.window.Event('input', {bubbles: true}));};
  const snapshot = () => ({name: input('name').value, url: input('url').value, key: input('key').value, protocol: protocol.value,
    protocols: [...protocol.options].map(option => option.value), ids: modelIds().join('\n')});
  const edit = (id: string, value: string) => {const node = input(id); node.value = value; node.dispatchEvent(new dom.window.Event('input', {bubbles: true}));};
  const editProvider = (name: string) => {
    const row = [...root.querySelectorAll<HTMLElement>('.assistant-connection')].find(node => node.querySelector('strong')?.textContent === name);
    assert.ok(row, 'the intended saved connection exists in the actual list');
    row.querySelector<HTMLButtonElement>('[data-assistant-op="edit"]')!.click();
  };
  await idle();
  return {dom, root, form, input, button, protocol, element, calls, commands, saves, confirmations, snapshot, edit, editProvider, idle,
    get dirty() {return dirty;}, confirm(value: boolean) {allowDiscard = value;},
    status: () => element('status').textContent ?? '', modelIds, addModel,
    async offerReload() {form.dispatchEvent(new dom.window.Event('submit', {bubbles: true, cancelable: true})); await idle(); assert.equal(button('state-reload').hidden, false, 'a real conflict exposes explicit baseline recovery');},
    async refresh() {assert.equal(button('state-reload').hidden, false); button('state-reload').click(); await idle();},
    async submit() {form.dispatchEvent(new dom.window.Event('submit', {bubbles: true, cancelable: true})); await idle();}};
}

test('native validation label uses the locale for both default states', async t => {
  const configured = initialState();
  const empty = {...configured, providers: [], default: {provider: '', model: ''}};
  for (const [state, label] of [[configured, 'Validation model'], [empty, 'Model to validate and set as default']] as const) {
    const h = await mount(t, async () => ({ok:true, state}), (_cn, _tw, en) => en);
    h.button('new').click();
    h.addModel('fixture');
    const selector = h.element('validation-model');
    assert.equal(selector.getAttribute('aria-label'), null);
    const labelId = selector.getAttribute('aria-labelledby');
    assert.equal(labelId, 'assistant-validation-purpose');
    assert.equal(h.root.getElementById(labelId)?.textContent, label);
  }
});

function controlledService() {
  let current = initialState(), nextRead: ModelSettingsResponse | Promise<ModelSettingsResponse> | undefined;
  return {
    state(value: AssistantModelSettings) {current = structuredClone(value);},
    nextRead(value: ModelSettingsResponse | Promise<ModelSettingsResponse>) {nextRead = value;},
    async handle(value: Envelope): Promise<ModelSettingsResponse> {
      if ('cancel' in value) return {ok: true};
      if (value.request.op === 'state') {
        const held = nextRead; nextRead = undefined;
        return held ?? {ok: true, state: structuredClone(current)};
      }
      if (value.request.op === 'save') return {ok: false, code: 'SETTINGS_CONFLICT', error: '受控保存拒绝；草稿保留。'};
      if (value.request.op === 'test') {
        // Reaching the CAS conflict requires the existing pre-save credential
        // probe to succeed. This fixture tests refresh, not key rejection.
        assert.equal(value.request.model, value.request.draft.models[0]!.id);
        return {ok: true, elapsedMs: 1};
      }
      throw Error('Unexpected form operation');
    },
  };
}

test('only a failed initial settings read exposes retry; successful retry is quiet and enables a fresh editor', async t => {
  let reads = 0;
  const h = await mount(t, async value => {
    if ('cancel' in value) return {ok: true};
    assert.equal(value.request.op, 'state');
    return ++reads === 1 ? {ok: false, code: 'SETTINGS_UNAVAILABLE', error: '受控读取失败，请重试。'} : {ok: true, state: initialState()};
  });
  assert.equal(h.button('state-retry').hidden, false); assert.equal(h.button('state-reload').hidden, true); assert.equal(h.button('new').disabled, true);
  h.button('state-retry').click(); await h.idle(); assert.equal(reads, 2);
  assert.equal(h.button('state-retry').hidden, true); assert.equal(h.status(), ''); assert.equal(h.element('status').hidden, true); assert.equal(h.root.querySelector('#assistant-refresh'), null);
  h.button('new').click(); assert.equal(h.form.hidden, false); assert.equal(h.input('key').value, ''); assert.deepEqual(h.modelIds(), []);
});

test('a removed-source discovery exposes explicit recovery; refusing it keeps Key and draft without any new request', async t => {
  let removed = false;
  const h = await mount(t, async value => {
    if ('cancel' in value) return {ok: true};
    if (value.request.op === 'state') return {ok: true, state: removed ? {...latestState(), providers: []} : initialState()};
    assert.equal(value.request.op, 'discover'); removed = true; return {ok: false, code: 'NOT_FOUND', error: '连接已移除，请重新载入。'};
  });
  h.editProvider(original.name); h.edit('name', 'Keep removed draft'); h.edit('key', 'TEST_ONLY_REMOVED_DISCOVERY_KEY');
  h.button('discover').click(); await h.idle(); assert.equal(h.element('discovery-error').hidden, false); assert.equal(h.button('state-reload').hidden, false);
  const before = h.snapshot(), callsBefore = h.calls.length; h.confirm(false); await h.refresh();
  assert.equal(h.calls.length, callsBefore); assert.deepEqual(h.snapshot(), before); assert.equal(h.dirty, true); assert.equal(h.form.hidden, false);
  h.confirm(true); await h.refresh(); assert.equal(h.form.hidden, true); assert.equal(h.input('key').value, ''); assert.equal(h.dirty, false); assert.equal(h.saves().length, 0); assert.match(h.status(), /移除|不存在/);
});

test('declining refresh sends no state request and preserves the draft, Key, original protocol, model metadata and revision', async t => {
  const service = controlledService(), h = await mount(t, service.handle);
  h.editProvider(original.name); h.edit('name', 'Unsaved A'); h.edit('key', 'TEST_ONLY_PREVIOUS_PROTOCOL');
  h.protocol.value = 'openai-responses'; h.protocol.dispatchEvent(new h.dom.window.Event('change', {bubbles: true}));
  assert.equal(h.input('key').value, '', '切换协议时清空原密钥，禁止带到新接口');
  h.edit('key', 'TEST_ONLY_UNSAVED_KEY');
  await h.offerReload();
  const before = h.snapshot(), stateCalls = h.commands().filter(value => value.op === 'state').length;
  service.state(latestState()); h.confirm(false); await h.refresh();
  assert.equal(h.confirmations.length, 1); assert.match(h.confirmations[0]!, /放弃/);
  assert.equal(h.commands().filter(value => value.op === 'state').length, stateCalls, 'refusal is local and cannot advance the settings snapshot');
  assert.deepEqual(h.snapshot(), before); assert.equal(h.dirty, true);
  await h.submit(); const saved = h.saves().at(-1)!; assert.ok(saved);
  assert.equal(saved.revision, 1); assert.equal(saved.draft.id, A); assert.equal(saved.draft.apiKey, 'TEST_ONLY_UNSAVED_KEY');
  assert.equal(saved.draft.api, 'openai-responses'); assert.deepEqual(saved.draft.models, original.models);
});

test('accepting discard does not clear a draft or Key when the state request fails', async t => {
  const service = controlledService(), h = await mount(t, service.handle);
  h.editProvider(original.name); h.edit('name', 'Keep after read failure'); h.edit('key', 'TEST_ONLY_PREVIOUS_PROTOCOL');
  h.protocol.value = 'openai-responses'; h.protocol.dispatchEvent(new h.dom.window.Event('change', {bubbles: true}));
  assert.equal(h.input('key').value, '', '切换协议时清空原密钥，禁止带到新接口');
  h.edit('key', 'TEST_ONLY_RETAIN_ON_READ_FAILURE');
  await h.offerReload();
  const before = h.snapshot(); service.state(latestState());
  service.nextRead({ok: false, code: 'FAILED', error: '受控读取失败，草稿仍保留。'}); await h.refresh();
  assert.equal(h.confirmations.length, 1); assert.equal(h.commands().filter(value => value.op === 'state').length, 2);
  assert.deepEqual(h.snapshot(), before); assert.equal(h.dirty, true); assert.match(h.status(), /读取失败/);
  await h.submit(); const saved = h.saves().at(-1)!; assert.ok(saved);
  assert.equal(saved.revision, 1); assert.deepEqual(saved.draft.models, original.models);
  assert.equal(saved.draft.apiKey, 'TEST_ONLY_RETAIN_ON_READ_FAILURE');
});

test('typing during an accepted refresh invalidates its late state without replacing the new input or editor baseline', async t => {
  const service = controlledService(), h = await mount(t, service.handle);
  h.editProvider(original.name); h.edit('key', 'TEST_ONLY_KEEP_DURING_READ');
  await h.offerReload();
  const reply = Promise.withResolvers<ModelSettingsResponse>(); t.after(() => reply.resolve({ok: true, state: latestState()}));
  service.nextRead(reply.promise); h.button('state-reload').click();
  const read = h.calls.findLast(value => 'request' in value && value.request.op === 'state'); assert.ok(read);
  assert.equal(h.form.getAttribute('aria-busy'), 'true'); assert.equal(h.input('key').value, 'TEST_ONLY_KEEP_DURING_READ');
  h.edit('name', 'Typed while rereading');
  assert.ok(h.calls.some(value => 'cancel' in value && value.id === read.id), 'the existing request generation retires the pending read');
  const typed = h.snapshot(); reply.resolve({ok: true, state: latestState()}); await tick(); await h.idle();
  assert.equal(h.confirmations.length, 1); assert.deepEqual(h.snapshot(), typed); assert.equal(h.dirty, true);
  await h.submit(); const saved = h.saves().at(-1)!; assert.ok(saved);
  assert.equal(saved.revision, 1); assert.equal(saved.draft.id, A); assert.equal(saved.draft.name, 'Typed while rereading'); assert.deepEqual(saved.draft.models, original.models);
});

for (const dirty of [false, true]) test(`${dirty ? 'accepted dirty' : 'clean'} refresh replaces the whole baseline by the same source ID, not the first provider`, async t => {
  const service = controlledService(), h = await mount(t, service.handle); h.editProvider(original.name);
  if (dirty) {h.edit('name', 'Discarded local name'); h.edit('key', 'TEST_ONLY_DISCARDED_KEY');}
  await h.offerReload();
  service.state(latestState()); const canceledBefore = h.calls.filter(value => 'cancel' in value).length; await h.refresh();
  assert.equal(h.confirmations.length, dirty ? 1 : 0); assert.equal(h.form.hidden, false); assert.equal(h.dirty, false);
  assert.equal(h.input('name').value, updated.name); assert.equal(h.input('url').value, updated.baseURL); assert.equal(h.protocol.value, updated.api);
  assert.equal(h.input('key').value, ''); assert.doesNotMatch(h.input('key').placeholder, /已保存/);
  assert.deepEqual(h.modelIds(), updated.models.map(model => model.id));
  assert.equal(h.calls.filter(value => 'cancel' in value).length, canceledBefore, 'accepting a completed state read must not send it a spurious cancel');
  await h.submit(); const saved = h.saves().at(-1)!; assert.ok(saved);
  assert.equal(saved.revision, 2); assert.equal(saved.draft.id, A); assert.equal(saved.draft.apiKey, ''); assert.deepEqual(saved.draft.models, updated.models);
});

for (const dirty of [false, true]) test(`${dirty ? 'accepted dirty' : 'clean'} refresh closes a removed source and never silently turns it into a new connection`, async t => {
  const service = controlledService(), h = await mount(t, service.handle); h.editProvider(original.name);
  if (dirty) h.edit('key', 'TEST_ONLY_REMOVED_CONNECTION_KEY');
  await h.offerReload(); const savesBeforeReload = h.saves().length;
  service.state({...latestState(), providers: structuredClone([other])}); await h.refresh();
  assert.equal(h.confirmations.length, dirty ? 1 : 0); assert.equal(h.form.hidden, true); assert.equal(h.input('key').value, ''); assert.equal(h.dirty, false);
  assert.match(h.status(), /移除|不存在/); assert.equal(h.saves().length, savesBeforeReload, 'rereading is not a write or recreation');
  h.button('new').click(); assert.equal(h.form.hidden, false); assert.match(h.element('editor-title').textContent!, /添加/);
  h.edit('name', 'Explicit new connection'); h.edit('url', 'https://new.example.test/v1'); h.edit('key', 'TEST_ONLY_EXPLICIT_NEW_KEY'); h.addModel('new-model');
  await h.submit(); const saved = h.saves().at(-1)!; assert.ok(saved); assert.equal(saved.revision, 2); assert.equal(saved.draft.id, undefined);
});

test('an accepted refresh of a new draft creates an empty new baseline at the latest revision', async t => {
  const service = controlledService(), h = await mount(t, service.handle); h.button('new').click();
  h.edit('name', 'Unsaved new connection'); h.edit('url', 'https://unsaved.example.test/v1'); h.edit('key', 'TEST_ONLY_NEW_DRAFT_KEY'); h.addModel('retained-model');
  await h.offerReload();
  service.state(latestState()); await h.refresh();
  assert.equal(h.confirmations.length, 1); assert.equal(h.form.hidden, false); assert.equal(h.dirty, false); assert.match(h.element('editor-title').textContent!, /添加/);
  assert.equal(h.input('name').value,'连接1','the discarded name is replaced by a fresh distinct suggestion');
  for (const id of ['url', 'key']) assert.equal(h.input(id).value, '', `${id} belongs to the discarded new draft`);
  assert.deepEqual(h.modelIds(), []); assert.equal(h.root.querySelector('#assistant-candidates'), null); assert.doesNotMatch(h.input('key').placeholder, /已保存/);
  h.edit('name', 'New after reread'); h.edit('url', 'https://explicit.example.test/v1'); h.edit('key', 'TEST_ONLY_NEW_BASELINE_KEY'); h.addModel('retained-model');
  await h.submit(); const saved = h.saves().at(-1)!; assert.ok(saved);
  assert.equal(saved.revision, 2); assert.equal(saved.draft.id, undefined);
  assert.deepEqual(saved.draft.models, [{id: 'retained-model', contextWindow: 131072, maxTokens: 4096, images: false}], 'a fresh connection cannot inherit capabilities from a saved provider');
});

test('the actual form refreshes through createModelSettings, while a later other-provider write is still refused by official CAS', {timeout: 30000}, async t => {
  const base = fileURLToPath(new URL('../.artifacts/model-settings-refresh/', import.meta.url)); await mkdir(base, {recursive: true});
  const dataRoot = await mkdtemp(join(base, 'profile-')); let host: Context | undefined, unlock = () => {}, restore = () => {}, httpCalls = 0;
  const server = createServer((request, response) => {httpCalls++; request.resume(); response.setHeader('content-type', 'application/json'); response.end(JSON.stringify({data: [{id: 'local-model'}]}));});
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
  t.after(async () => {
    unlock(); restore();
    try {await host?.fiber.dispose();} finally {
      server.closeAllConnections(); await new Promise<void>(done => server.close(() => done()));
      assert.equal(dirname(resolve(dataRoot)), resolve(base)); await rm(dataRoot, {recursive: true, force: true});
    }
  });
  host = await startAssistantHost({dataRoot, skills: false, contextualTitles: false}); const active = host, manager = createModelSettings(active);
  const state = async () => {const value = await manager.handle({op: 'state'}); assert.ok(value.ok && value.state); return value.state;};
  const draft: AssistantProviderDraft = {name: 'Host A', api: 'openai-completions', baseURL: `http://127.0.0.1:${(server.address() as {port: number}).port}/v1`, auth: 'key', apiKey: 'TEST_ONLY_REFRESH_HOST_KEY',
    models: [{id: 'local-model', name: 'Loopback fixture', contextWindow: 32768, maxTokens: 4096, images: false}]};
  const a = await manager.handle({op: 'save', revision: (await state()).revision, draft}); assert.ok(a.ok && a.state); const aId = a.state.providers[0]!.id;
  const b = await manager.handle({op: 'save', revision: (await state()).revision, draft: {...draft, name: 'Host B'}}); assert.ok(b.ok && b.state);
  const bId = b.state.providers.find(provider => provider.id !== aId)!.id, replies: ModelSettingsResponse[] = [];
  // This uses the real Host settings/credential stores and CAS. Native WebUI
  // framing is not simulated as a second service; the form calls the facade.
  const h = await mount(t, async value => {
    if ('cancel' in value) return {ok: true};
    const response = await manager.handle(value.request); if (value.request.op === 'save') replies.push(response); return response;
  });
  h.editProvider('Host A');
  await active.settings.mutate('model-providers', [{op: 'set', path: ['providers', aId, 'displayName'], value: 'Externally renamed A'}], (await state()).revision);
  await h.offerReload(); const firstConflict = replies.at(-1); assert.ok(firstConflict && !firstConflict.ok); assert.equal(firstConflict.code, 'SETTINGS_CONFLICT');
  const refreshedRevision = (await state()).revision; await h.refresh();
  assert.equal(h.input('name').value, 'Externally renamed A'); assert.equal(h.input('key').value, ''); assert.equal(h.dirty, false);
  h.edit('name', 'Unsaved local A');
  // Pause after the facade's first revision check, inside saved-Key resolution.
  // The external write then races the real dsh-settings mutate/CAS boundary.
  const entered = Promise.withResolvers<void>(), released = Promise.withResolvers<void>(); let holdKey = true;
  const resolveKey = active.credentials.resolve.bind(active.credentials); unlock = () => released.resolve();
  active.credentials.resolve = async ref => {const value = await resolveKey(ref); if (holdKey) {holdKey = false; entered.resolve(); await released.promise;} return value;};
  restore = () => {active.credentials.resolve = resolveKey;};
  const submitting = h.submit();
  await Promise.race([entered.promise, delay(5000, undefined, {ref: false}).then(() => {throw Error('the real save never reached saved-Key resolution');})]);
  await active.settings.mutate('model-providers', [{op: 'set', path: ['providers', bId, 'displayName'], value: 'Concurrent external B'}], refreshedRevision);
  const beforeRefusal = await readFile(active.settings.documentPath, 'utf8'); released.resolve(); await submitting;
  const refused = replies.at(-1); assert.ok(refused && !refused.ok); assert.equal(refused.code, 'SETTINGS_CONFLICT');
  assert.equal(h.saves().at(-1)!.revision, refreshedRevision); assert.equal(h.saves().at(-1)!.draft.id, aId); assert.equal(h.dirty, true);
  assert.equal(await readFile(active.settings.documentPath, 'utf8'), beforeRefusal, 'CAS refusal cannot overwrite the concurrent provider or the saved route');
  assert.equal((await state()).providers.find(provider => provider.id === aId)!.name, 'Externally renamed A');
  await h.refresh(); assert.equal(h.input('name').value, 'Externally renamed A'); assert.equal(h.dirty, false); assert.equal(h.input('key').value, '');
  h.edit('name', 'Explicit newest A'); await h.submit(); assert.equal(replies.at(-1)!.ok, true);
  const final = await state(); assert.equal(final.providers.find(provider => provider.id === aId)!.name, 'Explicit newest A');
  assert.equal(final.providers.find(provider => provider.id === bId)!.name, 'Concurrent external B');
  assert.equal(httpCalls, 0, 'settings refresh/save must not generate a model request or probe any endpoint');
  assert.doesNotMatch(JSON.stringify(final), /TEST_ONLY_REFRESH_HOST_KEY/);
});
