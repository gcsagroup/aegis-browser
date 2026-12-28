import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createServer} from 'node:http';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {build} from 'esbuild';
import {JSDOM} from 'jsdom';
import {installDialogSupport} from './support/dialog.ts';
import {startAssistantHost} from '../src/host/host.ts';
import {createModelSettings} from '../src/host/model-settings.ts';
import {listenAssistantApp} from '../src/server/app.ts';
import {openAppTestPage} from './support/app-page.ts';
import type {AssistantProviderDraft, ModelSettingsRequest, ModelSettingsResponse} from '../src/model-settings.ts';

test('actual settings bulk discovery saves more than 64 models and the official Client sidebar shows the entire provider group', {timeout: 45000}, async t => {
  const dataRoot = await mkdtemp(join(tmpdir(), 'aegis-bulk-models-'));
  let host: Awaited<ReturnType<typeof startAssistantHost>>|undefined, app: Awaited<ReturnType<typeof listenAssistantApp>>|undefined;
  let page: Awaited<ReturnType<typeof openAppTestPage>>|undefined, dom: JSDOM|undefined, dispose = () => {};
  const advertised = Array.from({length: 80}, (_,i) => ({id: `bulk-${i}`, name: `Bulk ${i}`, context_window: 32768, max_output_tokens: 4096}));
  let listing: {id: string; name?: string; context_window?: number; max_output_tokens?: number}[] = [...advertised, advertised[0]!];
  const http: {method: string|undefined; path: string|undefined}[] = [];
  const probes: Record<string, unknown>[] = [];
  const server = createServer((request, response) => {http.push({method: request.method, path: request.url}); request.resume();
    response.setHeader('content-type', 'application/json');
    if (request.method === 'GET' && request.url === '/v1/models') response.end(JSON.stringify({data: listing}));
    else if (request.method === 'POST' && request.url === '/v1/chat/completions') {
      let raw = ''; request.on('data', chunk => raw += chunk);
      request.on('end', () => {
        assert.equal(request.headers.authorization, 'Bearer TEST_ONLY_BULK_KEY');
        const payload = JSON.parse(raw) as Record<string, unknown>; probes.push(payload);
        assert.equal(payload.model, advertised[0]!.id); assert.equal(payload.max_completion_tokens, 64);
        assert.equal(payload.max_tokens, undefined, 'the generic OpenAI adapter uses its declared completion cap field');
        assert.deepEqual((payload.tools as {function:{name:string}}[]).map(tool=>tool.function.name), ['connection_check']);
        assert.deepEqual(payload.messages, [{role: 'user', content: [{type: 'text', text: 'Call connection_check with code 37.'}]}]);
        response.setHeader('content-type', 'text/event-stream');
        response.end('data: '+JSON.stringify({id: 'fixture-probe', object: 'chat.completion.chunk', model: payload.model,
          choices: [{index: 0, delta: {role: 'assistant', content: 'OK'}, finish_reason: 'stop'}]})+'\n\ndata: [DONE]\n\n');
      });
    }
    else {response.statusCode = 500; response.end('{}');}});
  t.after(async () => {
    dispose(); dom?.window.close();
    try {await page?.close();} finally {try {await app?.dispose();} finally {try {await host?.fiber.dispose();} finally {
      server.closeAllConnections(); if (server.listening) await new Promise<void>(done => server.close(() => done()));
      assert.equal(dirname(resolve(dataRoot)), resolve(tmpdir())); await rm(dataRoot, {recursive: true, force: true});
    }}}
  });
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
  host = await startAssistantHost({dataRoot, skills: false, contextualTitles: false}); const manager = createModelSettings(host);
  const dir = new URL('../browser/overlay/chrome/browser/resources/settings/aegis_page/', import.meta.resolve('@gcsa-aegis/assistant/package.json'));
  const compiled = await build({entryPoints: [fileURLToPath(new URL('assistant_models.ts', dir))], bundle: true, write: false, format: 'esm', platform: 'browser'});
  const module = await import('data:text/javascript;base64,' + Buffer.from(compiled.outputFiles[0]!.text).toString('base64'));
  const html = await readFile(new URL('aegis_page.html', dir), 'utf8'), begin = html.indexOf('<section aria-labelledby="assistant-models-title">'); assert.ok(begin >= 0);
  dom = new JSDOM('<body><main></main></body>', {url: 'https://settings.test', pretendToBeVisual: true});
  installDialogSupport(dom.window);
  const window = dom.window, root = window.document.querySelector('main')!.attachShadow({mode: 'open'}); root.innerHTML = html.slice(begin, html.indexOf('</section>', begin) + 10); window.confirm = () => true;
  const commands: ModelSettingsRequest[] = [];
  dispose = module.initializeAssistantModels(root, async (envelope: {id: string; request?: ModelSettingsRequest; cancel?: true}): Promise<ModelSettingsResponse> => {
    if (envelope.cancel) return {ok: true}; assert.ok(envelope.request); commands.push(structuredClone(envelope.request)); return manager.handle(envelope.request);
  }, () => {});
  const element = <T extends HTMLElement>(id: string) => root.querySelector<T>('#assistant-' + id)!;
  const button = (id: string) => element<HTMLButtonElement>(id), edit = (id: string, value: string) => {const node = element<HTMLInputElement>(id); node.value = value; node.dispatchEvent(new window.Event('input', {bubbles: true}));};
  const idle = async () => {const signal = AbortSignal.timeout(10000); while (element('editor').getAttribute('aria-busy') === 'true') await delay(5, undefined, {signal});};
  await idle(); button('new').click(); edit('url', `http://127.0.0.1:${(server.address() as {port: number}).port}/v1`); edit('key', 'TEST_ONLY_BULK_KEY');
  button('discover').click(); await idle();
  assert.equal(element<HTMLInputElement>('name').value, '连接1'); assert.equal(root.querySelectorAll('.assistant-model-row').length, 0);
  assert.equal(element<HTMLDialogElement>('discovery-dialog').open, true); assert.equal(root.querySelectorAll('.assistant-discovery-choice input[type=checkbox]').length, 80);
  assert.equal(commands.filter(request => request.op === 'save').length, 0);
  const before = await manager.handle({op: 'state'}); assert.ok(before.ok && before.state); assert.deepEqual(before.state.providers, []);
  button('discovery-cancel').click(); assert.equal(root.querySelectorAll('.assistant-model-row').length, 0); assert.equal(element<HTMLDialogElement>('discovery-dialog').open, false);
  const afterCancel = await manager.handle({op: 'state'}); assert.ok(afterCancel.ok && afterCancel.state); assert.deepEqual(afterCancel.state, before.state);
  button('discover').click(); await idle();
  assert.ok([...root.querySelectorAll<HTMLInputElement>('.assistant-discovery-choice input[type=checkbox]')].every(node => node.checked && !node.disabled));
  button('discovery-apply').click(); assert.equal(root.querySelectorAll('.assistant-model-row').length, 80);
  edit('name', 'Discovered fleet'); element<HTMLFormElement>('editor').dispatchEvent(new window.Event('submit', {bubbles: true, cancelable: true})); await idle();
  assert.equal(element('status').getAttribute('role'), 'status');
  const saved = await manager.handle({op: 'state'}); assert.ok(saved.ok && saved.state); const provider = saved.state.providers[0]!;
  assert.equal(commands.filter(request => request.op === 'save').length, 1, 'only the explicit confirmed form save writes the full catalog');
  assert.equal(provider.models.length, 80); assert.deepEqual(provider.models.map(model => model.id), advertised.map(model => model.id));
  assert.deepEqual(saved.state.default, {provider: provider.id, model: advertised[0]!.id}); assert.doesNotMatch(JSON.stringify(saved), /TEST_ONLY_BULK_KEY/);
  app = await listenAssistantApp(host, '9'.repeat(64)); page = await openAppTestPage({origin: app.origin, token: '9'.repeat(64)}); const sidebar = page;
  await sidebar.wait(() => !!sidebar.sessionId && !sidebar.button('model-toggle').disabled, 'official Client with configured bulk route');
  sidebar.button('model-toggle').click(); await sidebar.wait(() => sidebar.element('model-picker').querySelectorAll('.model-choice').length === 80, 'all saved models render in their provider group');
  assert.ok(sidebar.element('model-picker').textContent?.includes('Discovered fleet'));
  assert.deepEqual([...sidebar.element('model-picker').querySelectorAll<HTMLButtonElement>('.model-choice')].map(row => row.dataset.modelKey).sort(), advertised.map(model => `${provider.id}/${model.id}`).sort());
  assert.equal(probes.length, 1, 'saving validates exactly one model rather than probing the whole catalog');
  assert.equal(sidebar.rows('assistant').length, 0, 'the pre-save probe does not create a conversation message');
  const persisted = await readFile(host.settings.documentPath, 'utf8');
  const request: AssistantProviderDraft = {id: provider.id, name: provider.name, api: provider.api, baseURL: provider.baseURL, auth: 'key', apiKey: '', models: []};
  listing = Array.from({length: 1001}, (_,i) => ({id: `too-many-${i}`}));
  const excess = await manager.handle({op: 'discover', draft: request}); assert.ok(!excess.ok && excess.code === 'MODEL_LIMIT', 'discovery cannot silently slice a larger catalog');
  listing = Array.from({length: 1001}, () => ({id: 'same-model'}));
  const duplicates = await manager.handle({op: 'discover', draft: request}); assert.ok(duplicates.ok); assert.equal(duplicates.models?.length, 1, 'the ceiling counts unique adopted IDs');
  listing = Array.from({length: 1000}, (_,i) => ({id: 'x'.repeat(500) + i, name: '名'.repeat(128)}));
  const largeReply = await manager.handle({op: 'discover', draft: request}); assert.ok(!largeReply.ok && largeReply.code === 'MODEL_LIMIT', 'UTF-8 response admission preserves the Native 256KiB ceiling');
  const largeDraft = {...request, models: Array.from({length: 220}, (_,i) => ({id: 'm'.repeat(240) + i, name: '名'.repeat(128), contextWindow: 32768, maxTokens: 4096, images: false}))};
  const largeSave = await manager.handle({op: 'save', draft: largeDraft, revision: saved.state.revision}); assert.ok(!largeSave.ok && largeSave.code === 'MODEL_LIMIT', 'direct facade writes obey the same 128KiB request budget');
  assert.equal(await readFile(host.settings.documentPath, 'utf8'), persisted, 'resource refusal cannot change the saved 80-model route');
  assert.deepEqual(http.map(call => `${call.method} ${call.path}`), [
    'GET /v1/models', 'GET /v1/models', 'POST /v1/chat/completions', 'GET /v1/models', 'GET /v1/models', 'GET /v1/models',
  ], 'only five explicit discoveries and one pre-save probe reach the controlled endpoint');
});
