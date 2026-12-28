import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {setImmediate as tick} from 'node:timers/promises';
import {build} from 'esbuild';
import {JSDOM} from 'jsdom';

test('the actual settings element retires a pending initialization on detach and reattach', async t => {
  const dir = new URL('../browser/overlay/chrome/browser/resources/settings/aegis_page/', import.meta.resolve('@gcsa-aegis/assistant/package.json'));
  const html = await readFile(new URL('aegis_page.html', dir), 'utf8');
  const begin = html.indexOf('<section aria-labelledby="assistant-models-title">');
  const visionBegin = html.indexOf('<p id="vision-unavailable"'); assert.ok(visionBegin >= 0);
  const visionEnd = html.indexOf('</details>', visionBegin); assert.ok(visionEnd > visionBegin);
  const notice = html.indexOf('<p id="load-notice"'); assert.ok(notice >= 0);
  const content = html.match(/<div id="feature-content"[^>]*>/)?.[0]; assert.ok(content);
  // Keep the actual loading shell around the two AI sections. Polymer stamping,
  // the unrelated settings-section child and Chrome routing remain shell seams.
  const section = html.slice(notice, html.indexOf('</p>', notice) + 4) + content
    + html.slice(begin, html.indexOf('</section>', begin) + 10)
    + html.slice(visionBegin, visionEnd + 10) + '</div>';
  const compiled = await build({entryPoints: [fileURLToPath(new URL('aegis_page.ts', dir))], bundle: true, write: false, format: 'iife', platform: 'browser', plugins: [{name: 'native-shell-only', setup(builder) {
    builder.onResolve({filter: /.*/}, args => {
      if (args.path === '../router.js' || args.path === '../route.js' || args.path === '../settings_page/settings_section.js'
          || args.path.startsWith('chrome:') || args.path.endsWith('icons.html.js') || args.path.endsWith('downloads_page.js') || args.path.endsWith('i18n_setup.js') || args.path.endsWith('aegis_page.html.js') || args.path.startsWith('/aegis/')) return {path: args.path, namespace: 'shell'};
      return;
    });
    builder.onLoad({filter: /.*/, namespace: 'shell'}, args => {
      if (args.path.includes('polymer_bundled')) return {contents: `export const flush=()=>{}; export class PolymerElement extends HTMLElement {constructor(){
        super();
        const props = this.constructor.properties;
        this.assistantRuntime_ = props.assistantRuntime_.value();
        this.agentAvailable_ = props.agentAvailable_.value();
        this.attachShadow({mode:'open'}).innerHTML=this.constructor.template;
      } connectedCallback(){} disconnectedCallback(){}}`};
      if (args.path.endsWith('/js/cr.js')) return {contents: `export const addWebUiListener=()=>({}); export const removeWebUiListener=()=>{}; export const sendWithPromise=(...args)=>globalThis.nativeRequest(...args);`};
      if (args.path === '../route.js') return {contents: `export const getSettingsCatalog=()=>{globalThis.nativeRouterReads++;throw Error('此用例不加载原生目录');};`};
      if (args.path === '../router.js') return {contents: `export const Router={getInstance(){globalThis.nativeRouterReads++;throw new Error('Chrome navigation is outside this AI lifecycle fixture');}};`};
      if (args.path.endsWith('i18n_setup.js')) return {contents: `export const loadTimeData={getString:()=> 'zh-CN', getBoolean:key=>key==='aegisAssistantRuntime'};`};
      if (args.path.endsWith('aegis_page.html.js')) return {contents: `export const getTemplate=()=>${JSON.stringify(section)};`};
      if (args.path.endsWith('/i18n.js')) return {contents: `globalThis.AegisI18n={setLocale(){},translate(){},t:value=>value};`};
      if (args.path.endsWith('/gestures.js')) return {contents: `export const initializeGestures=()=>()=>{};`};
      return {contents: ''};
    });
  }}]});
  const dom = new JSDOM('<body/>', {url: 'https://settings.test', runScripts: 'dangerously', pretendToBeVisual: true});
  t.after(() => dom.window.close()); let states = 0, visionStates = 0;
  if (!dom.window.TextEncoder) Object.defineProperty(dom.window, 'TextEncoder', {value: TextEncoder});
  Object.assign(dom.window, {nativeRouterReads: 0, nativeRequest: async (_method: string, envelope: {request?: {op: string}}) => {
    if (envelope.request?.op === 'state') states++;
    if (envelope.request?.op === 'vision-state') {visionStates++; return {ok: true, vision: {kind: 'aegis-local-vision-state', revision: 0, enabled: false, phase: 'not-installed', installed: false, package: {id: 'fixture-local', name: 'Fixture vision', downloadBytes: 1000}}};}
    return {ok: true, state: {revision: 0, writable: true, protocols: ['openai-completions'], providers: [], deployment: [], default: {provider: '', model: ''}}};
  }});
  dom.window.eval(compiled.outputFiles[0]!.text);
  const page = dom.window.document.createElement('settings-aegis-page') as HTMLElement & {mode: string; assistantRuntime_: boolean};
  // This shell does not apply Polymer property defaults; select the Native AI
  // presentation explicitly, just as it selects the AI route below.
  page.assistantRuntime_ = true;
  page.mode = 'ai';
  const listeners = new Set<EventListenerOrEventListenerObject>();
  const add = page.addEventListener.bind(page), remove = page.removeEventListener.bind(page);
  page.addEventListener = ((type: string, listener: EventListenerOrEventListenerObject, options?: boolean|AddEventListenerOptions) => {
    if (type === 'aegis-form-dirty') {
      const signal = typeof options === 'object' ? options.signal : undefined;
      if (!signal?.aborted) listeners.add(listener);
      signal?.addEventListener('abort', () => listeners.delete(listener), {once: true});
    }
    add(type, listener, options);
  }) as typeof page.addEventListener;
  page.removeEventListener = ((type: string, listener: EventListenerOrEventListenerObject, options?: boolean|EventListenerOptions) => {if (type === 'aegis-form-dirty') listeners.delete(listener); remove(type, listener, options);}) as typeof page.removeEventListener;
  dom.window.document.body.append(page); page.remove(); dom.window.document.body.append(page);
  await tick(); await tick();
  assert.equal(states, 1, 'only the current connection may initialize the form and read state');
  assert.equal(visionStates, 1, 'local vision polling starts only for the current settings connection');
  assert.equal(listeners.size, 1, 'dirty listener belongs to the current connection');
  assert.equal((page.shadowRoot!.querySelector('#feature-content') as HTMLElement & {inert: boolean}).inert, false, 'the real initialization releases the loading shell');
  assert.equal(page.shadowRoot!.querySelector<HTMLDetailsElement>('#vision-panel')!.hidden, false);
  dom.window.history.replaceState(null, '', '#api-key');
  dom.window.dispatchEvent(new dom.window.Event('hashchange'));
  assert.equal(page.shadowRoot!.activeElement, page.shadowRoot!.querySelector('#assistant-key'));
  assert.equal(states, 1, '同页聚焦不会重新请求模型或丢失草稿');
  page.shadowRoot!.querySelector<HTMLButtonElement>('#assistant-close-editor')!.click();
  dom.window.confirm = () => false;
  page.dispatchEvent(new dom.window.CustomEvent('aegis-form-dirty', {detail: true}));
  assert.equal(dom.window.dispatchEvent(new dom.window.Event('aegis-settings-before-route', {cancelable: true})), false, 'the actual dirty event protects an unsaved form');
  page.dispatchEvent(new dom.window.CustomEvent('aegis-form-dirty', {detail: false}));
  assert.equal(dom.window.dispatchEvent(new dom.window.Event('aegis-settings-before-route', {cancelable: true})), true);
  page.remove(); assert.equal(listeners.size, 0, 'detaching releases the exact dirty listener');
  const form = page.shadowRoot!.querySelector<HTMLFormElement>('#assistant-editor')!;
  page.shadowRoot!.querySelector<HTMLButtonElement>('#assistant-new')!.click();
  assert.equal(form.hidden, true, 'disposed form listeners cannot reopen a detached editor');
  assert.equal((dom.window as unknown as {nativeRouterReads: number}).nativeRouterReads, 0, 'this test cannot silently claim Chrome routing coverage');
});
