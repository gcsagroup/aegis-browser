// 验证升级后的设置页仍按当前路由管理 Aegis 页面生命周期。
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import test from 'node:test';
import vm from 'node:vm';
import {JSDOM} from 'jsdom';

const ts = createRequire(new URL('../../../packages/core/package.json', import.meta.url))('typescript');
const directory = new URL('../overlay/chrome/browser/resources/settings/settings_main/', import.meta.url);
const source = readFileSync(new URL('settings_main.ts', directory), 'utf8');
const template = readFileSync(new URL('settings_main.html.ts', directory), 'utf8');
const parsed = ts.createSourceFile('settings_main.ts', source, ts.ScriptTarget.Latest, true);
const element = parsed.statements.find(node => ts.isClassDeclaration(node) && node.name?.text === 'SettingsMainElement');
const method = element?.members.find(node => node.name?.getText(parsed) === 'renderAegisPlugin_');
assert.ok(method, '原生设置页必须保留独立的 Aegis 生命周期入口');
const compiled = ts.transpileModule(`class Subject { ${method.getText(parsed)} }; globalThis.Subject = Subject;`, {
  compilerOptions: {target: ts.ScriptTarget.ES2022},
}).outputText;
const context = {};
vm.runInNewContext(compiled, context);

function fixture() {
  const page = new context.Subject();
  page.inSearchMode_ = false;
  page.lastRoute_ = null;
  page.currentQuery_ = '';
  page.routes_ = {AEGIS: {}, AEGIS_ENHANCEMENTS: {}, AEGIS_LINK: {}, AEGIS_SCRIPTS: {}, AEGIS_PROXY: {}};
  // 上游会缓存访问过的页面；Aegis 页面不应因此留在隐藏 DOM 中。
  page.hasSearched_ = true;
  page.renderedRoutes_ = new Set();
  const route = {contains: value => value?.section === 'ocr'};
  page.renderedRoutes_.add(route);
  return {page, route};
}

test('离开 Aegis 页面后卸载，访问记录和历史搜索不延长页面生命周期', () => {
  const {page, route} = fixture();
  assert.equal(page.renderAegisPlugin_(route), false);
  page.lastRoute_ = route;
  assert.equal(page.renderAegisPlugin_(route), true);
  assert.equal(page.renderAegisPlugin_({contains: () => true}), false);
  page.lastRoute_ = {section: 'privacy'};
  assert.equal(page.renderAegisPlugin_(route), false);
  page.lastRoute_ = null;
  assert.equal(page.renderAegisPlugin_(route), false);
});

test('搜索仅挂载目录，清空搜索即使尚在合并结果也恢复当前路由', () => {
  const {page, route} = fixture();
  page.lastRoute_ = route;
  page.currentQuery_ = '图片识字';
  page.inSearchMode_ = true;
  assert.equal(page.renderAegisPlugin_(page.routes_.AEGIS), true);
  assert.equal(page.renderAegisPlugin_(route), false);
  page.currentQuery_ = '';
  assert.equal(page.renderAegisPlugin_(route), true);
  assert.equal(page.renderAegisPlugin_(page.routes_.AEGIS), false);
  page.inSearchMode_ = false;
  assert.equal(page.renderAegisPlugin_(route), true);
});

test('Link、脚本和代理只在各自可用的活动路由挂载', () => {
  const {page} = fixture();
  const {AEGIS_ENHANCEMENTS: parent, AEGIS_SCRIPTS: scripts, AEGIS_PROXY: proxy} = page.routes_;
  page.lastRoute_ = scripts;
  assert.equal(page.renderAegisPlugin_(parent), false);
  assert.equal(page.renderAegisPlugin_(scripts), true);
  assert.equal(page.renderAegisPlugin_(proxy), false);
  page.lastRoute_ = proxy;
  assert.equal(page.renderAegisPlugin_(proxy), true);
  page.lastRoute_ = page.routes_.AEGIS_LINK;
  assert.equal(page.renderAegisPlugin_(page.routes_.AEGIS_LINK), true);
  page.inSearchMode_ = true;
  page.currentQuery_ = '脚本';
  assert.equal(page.renderAegisPlugin_(page.routes_.AEGIS_LINK), false);
  assert.equal(page.renderAegisPlugin_(parent), false);
  assert.equal(page.renderAegisPlugin_(page.routes_.AEGIS), true);
  assert.equal(page.renderAegisPlugin_(scripts), false);
  assert.equal(page.renderAegisPlugin_(proxy), false);
  page.routes_.AEGIS_PROXY = undefined;
  assert.equal(page.renderAegisPlugin_(undefined), false);
});

test('所有 Aegis 分组按路由渲染，并与原生设置共用居中内容栏', () => {
  const expected = new Map([
    ['AEGIS', 'home'], ['AEGIS_LINK', 'link'], ['AEGIS_AI', 'ai'], ['AEGIS_EXPERIMENTS', 'experiments'],
    ['AEGIS_DOWNLOADS', 'downloads'], ['AEGIS_OCR', 'ocr'], ['AEGIS_TOOLS', 'tools'],
    ['AEGIS_ENHANCEMENTS', 'enhancements'], ['AEGIS_READING', 'reading'],
    ['AEGIS_GESTURES', 'gestures'], ['AEGIS_PRIVACY', 'privacy'],
    ['AEGIS_SCRIPTS', 'scripts'], ['AEGIS_PROXY', 'proxy'], ['AEGIS_NETWORK', 'network'],
  ]);
  const branches = [...template.matchAll(/this\.renderAegisPlugin_\(this\.routes_\.(AEGIS(?:_[A-Z]+)?)\) \? html`\s*<settings-aegis-page mode="([^"]+)" class="cr-centered-card-container"><\/settings-aegis-page>\s*` : ''/g)];
  assert.equal(branches.length, expected.size);
  assert.deepEqual(new Map(branches.map(match => [match[1], match[2]])), expected);
  assert.doesNotMatch(template, /this\.renderPlugin_\(this\.routes_\.AEGIS|\[\[|dom-if/);
});

// 以实际表单和模块验证业务逻辑。仅替换 Chromium 的 WebUI、路由与宿主传输。
const read = name => readFileSync(new URL('../' + name, directory), 'utf8');
const markup = read('aegis_page/aegis_page.html');
function moduleFrom(name, dependencies = {}, globals = {}) {
  const output = ts.transpileModule(read(name), {compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS,
  }});
  const exports = {};
  const factory = vm.compileFunction(output.outputText, ['exports', 'require', ...Object.keys(globals)], {filename: name});
  factory(exports, path => dependencies[path] || {}, ...Object.values(globals));
  return exports;
}
const catalog = moduleFrom('aegis_page/settings_catalog.ts');
const routesFor = (locale, windows, service) => catalog.settingsCatalog(locale, path =>
  !(windows ? path === '/aegisNetwork' : path === '/aegisProxy') &&
  !(service ? path === '/aegisExperiments' || path.endsWith('#enable') : path.endsWith('#vision')));
for (const locale of ['zh-CN', 'zh-TW', 'en-US']) for (const windows of [true, false]) {
  for (const service of [true, false]) {
    test([locale, windows ? 'Windows' : 'Mac', service ? '服务版' : '普通版'].join(' '), () => {
      const list = routesFor(locale, windows, service);
      const find = q => catalog.matchingSettings(list, q).map(item => item.path);
      assert.equal(find('').length, 9);
      assert.equal(new Set(list.map(item => item.id)).size, list.length);
      assert.deepEqual(find('磁力'), ['chrome://downloads/#magnet', '/aegisDownloads#bt']);
      assert.deepEqual(find('magnet'), ['chrome://downloads/#magnet', '/aegisDownloads#bt']);
      assert.deepEqual(find('DHT'), ['/aegisDownloads#bt']);
      for (const query of ['userjs','USER.JS','用户脚本','使用者腳本']) assert.ok(find(query).includes('/aegisScripts'));
      assert.deepEqual(find('AI 編寫'), ['/aegisScripts#ai-write']);
      for (const query of ['严格指纹','嚴格指紋','strict fingerprint','本站严格模式','本站嚴格模式','strict mode','网页电池信息','網頁電池資訊','battery access']) assert.deepEqual(find(query), ['/aegisPrivacy#fingerprint']);
      const fingerprint = list.find(item => item.path === '/aegisPrivacy#fingerprint');
      assert.match(fingerprint.title, /四档|四種模式|Four site options/);
      assert.doesNotMatch(fingerprint.title, /严格模式|嚴格模式|strict mode/i);
      for (const query of ['OCR','图片识字','圖片識字']) assert.deepEqual(find(query), ['/aegisOcr']);
      for (const query of ['密钥','金鑰','API Key','api-key']) assert.ok(find(query).includes('/aegisAi#api-key'));
      assert.deepEqual(find('markdown'), ['/aegisReading#markdown']);
      assert.ok(find('代理').includes(windows ? '/aegisProxy' : '/aegisNetwork'));
      assert.equal(find('代理').includes('/aegisProxy'), windows);
      assert.equal(find('实验功能').includes('/aegisExperiments'), !service);
      assert.equal(find('本地视觉').includes('/aegisAi#vision'), service);
      assert.deepEqual(find('这个短语不应命中任何设置'), []);
      assert.equal(find('手势').length, 1);
    });
  }
}

test('受限资料隐藏未注册入口，浏览器原有选项仍可按地址进入', () => {
  const list = catalog.settingsCatalog('zh-CN', path => !['/aegisLink','/aegisProxy','/aegisNetwork','chrome://extensions'].includes(path));
  const paths = new Set(list.map(item => item.path));
  for (const path of ['/people','/autofill','/privacy','/performance','/ai','/appearance','/search','/defaultBrowser','/onStartup','/languages','/downloads','/accessibility','/system','/reset','/help']) assert.ok(paths.has(path), path);
  for (const path of ['/aegisLink','/aegisProxy','/aegisNetwork','chrome://extensions']) assert.ok(!paths.has(path), path);
});

const {initializeAssistantModels} = moduleFrom('aegis_page/assistant_models.ts');
const idle = () => new Promise(resolve => setImmediate(resolve));
function modelFixture() {
  const models = ['one', 'two'].map(id => ({id, name:'name-'+id, contextWindow:200, maxTokens:20, images:false}));
  return {revision:1, writable:true, protocols:['openai-completions','anthropic-messages'], deployment:[],
    default:{provider:'p',model:'two'},providers:[{id:'p',name:'fixture',baseURL:'https://one.invalid/v1',api:'openai-completions',auth:'key',keyConfigured:true,models}]};
}
async function mount(t, handler, hash = '', locale = 'zh-CN') {
  const {window} = new JSDOM('<main></main>', {url:'https://settings.test/aegisAi'+hash});
  const root = window.document.querySelector('main').attachShadow({mode:'open'});
  const from = markup.indexOf('<section aria-labelledby="assistant-models-title">');
  root.innerHTML = markup.slice(from, markup.indexOf('</section>', from)+10);
  const el = id => root.getElementById('assistant-'+id);
  const edit = (id, value) => { el(id).value = value; el(id).dispatchEvent(new window.Event('input',{bubbles:true})); };
  const events = [];
  const flags = {ready:0,dirty:false};
  const off = initializeAssistantModels(root, async command => {
    events.push(command);
    if (command.cancel) return {ok:true};
    return handler(command.request);
  }, dirty => {flags.dirty=dirty;}, () => {flags.ready++;},
      (...args) => catalog.localized(locale, ...args));
  t.after(() => {off();window.close();});
  await idle();
  return {root, el, edit, events, flags, window};
}
test('独立助手初始化后仍区分高级操作与普通问答的模型连接', async t => {
  for (const [locale, title] of [
    ['zh-CN', '高级操作的模型服务'],
    ['zh-TW', '進階操作的模型服務'],
    ['en', 'Models for advanced actions'],
  ]) {
    const {el} = await mount(t, () => ({ok: true, state: modelFixture()}), '', locale);
    assert.equal(el('models-title').textContent, title);
  }
});

for (const [locale, failed, retry, connected, current, confirm] of [
  ['zh-CN', '读取失败', '重试', '本机助手服务已连接。', '当前默认', '下载并开启'],
  ['zh-TW', '無法連線', '重試', '本機助手服務已連線。', '目前預設', '下載並啟用'],
  ['en-US', 'Could not reach', 'Retry', 'Local assistant connected.', 'Current default', 'Download and enable'],
]) {
  test(locale + ' 缺少服务时保持可重试状态，连接成功后显示默认模型与视觉下载确认', async t => {
    let attempts = 0;
    const h = await mount(t, () => ++attempts === 1 ?
      {ok:false, error:'ignored-internal-path'} : {ok:true, state:modelFixture()}, '', locale);
    assert.equal(h.el('summary').textContent, '');
    assert.ok(h.el('status').textContent.includes(failed));
    assert.ok(!h.el('status').textContent.includes('ignored-internal-path'));
    assert.equal(h.el('state-retry').textContent, retry);
    h.el('state-retry').click();
    await idle();
    assert.ok(h.el('summary').textContent.startsWith(connected));
    assert.ok(h.el('summary').textContent.includes('name-two'));
    assert.equal(h.root.querySelector('[data-assistant-op="default"]').textContent, current);
    const from = markup.indexOf('<section id="assistant-vision-section"');
    const vision = h.window.document.createElement('div').attachShadow({mode:'open'});
    vision.innerHTML = markup.slice(from, markup.indexOf('</section>', from)+10);
    const {initializeAssistantVision} = moduleFrom('aegis_page/assistant_vision.ts', {}, {crypto: h.window.crypto});
    let unsupported = 0;
    const off = initializeAssistantVision(vision,
      async () => ({ok:false, code:'UNSUPPORTED'}), () => { unsupported++; },
      (...args) => catalog.localized(locale, ...args));
    await idle();
    assert.equal(unsupported, 1);
    assert.equal(vision.getElementById('assistant-vision-confirm').textContent, confirm);
    off();
  });
}
test('配置密钥直达当前连接，服务地址与协议变更清空密钥、撤销旧请求', async t => {
  const state = modelFixture();
  let resolve; const promise = new Promise(done => {resolve = done;});
  const held = {promise, resolve};
  const h = await mount(t, op => op.op === 'state' ? {ok:true,state} : held.promise, '#api-key');
  assert.equal(h.flags.ready, 1);
  assert.equal(h.root.activeElement, h.el('key'));
  assert.equal(h.el('key').value, '');
  h.edit('key', 'fixture-only');
  h.el('discover').click();
  h.edit('url', 'https://two.invalid/v1');
  assert.equal(h.el('key').value, '');
  assert.equal(h.el('key').placeholder, '');
  assert.equal(h.events.at(-1).cancel, true);
  assert.equal(h.events.at(-1).id, h.events.at(-2).id);
  h.edit('key','other-fixture');
  h.edit('protocol','anthropic-messages');
  assert.equal(h.el('key').value,'');
  held.resolve({ok:true,models:[{id:'stale'}]});
  await idle();
  assert.equal(h.el('discovery-dialog').open,false);
  assert.doesNotMatch(h.root.textContent, /fixture-only|other-fixture|stale/);
  assert.equal(h.flags.dirty,true);
});

test('默认模型按选择提交，支持同一连接中的第二项',async t => {
  const state = modelFixture(); state.default.model = 'one';
  const h = await mount(t, body => body.op === 'default' ?
    {ok:true,state:{...state,default:{provider:body.id,model:body.model}}} : {ok:true,state});
  const select = h.root.querySelector('[data-assistant-op="model"]');
  assert.equal(select.value, 'one');
  select.value = 'two'; select.dispatchEvent(new h.window.Event('change'));
  h.root.querySelector('[data-assistant-op="default"]').click();
  await idle();
  assert.deepEqual(h.events.at(-1).request,{op:'default',id:'p',model:'two'});
  assert.match(h.el('summary').textContent,/name-two/);
  assert.equal(h.root.querySelector('[data-assistant-op="default"]').disabled,true);
});

test('服务失败只显示一次恢复操作，重试后才初始化本地视觉', async t => {
  let attempts = 0;
  const h = await mount(t, () => ++attempts === 1 ? {ok:false,error:'连接失败'} : {ok:true,state:modelFixture()});
  assert.equal(h.flags.ready,0);
  assert.equal(h.el('state-retry').hidden,false);
  assert.equal(h.el('new').disabled,true);
  h.el('state-retry').click();
  await idle();
  assert.equal(h.flags.ready,1);
  assert.equal(h.el('new').disabled,false);
});

test('探测期间可取消，迟到的成功结果不能保存草稿',async t => {
  let resolve; const promise = new Promise(done => {resolve = done;});
  const held = {promise, resolve};
  const h = await mount(t, cmd => cmd.op === 'state' ? {ok:true,state:modelFixture()} : held.promise);
  h.root.querySelector('[data-assistant-op="edit"]').click();
  h.edit('key','test-key');
  h.el('editor').dispatchEvent(new h.window.Event('submit',{cancelable:true}));
  assert.equal(h.el('stop').hidden,false);
  h.el('stop').click();
  held.resolve({ok:true});
  await idle();
  assert.ok(h.events.some(item => item.cancel));
  assert.ok(!h.events.some(item => item.request?.op === 'save'));
  assert.equal(h.el('key').value,'test-key');
  assert.equal(h.flags.dirty,true);
});

test('一处嵌入页不回报高度，另一处独立可编辑；伪造来源或窗口不生效', async t => {
  const {window} = new JSDOM('<main></main>', {url:'https://settings.test/aegisAi'});
  t.after(() => window.close());
  const root = window.document.querySelector('main').attachShadow({mode:'open'});
  root.innerHTML = '<div id="feature-content" inert><button id="editable"></button><div><iframe class="legacy-frame"></iframe><p class="frame-state"><span></span><button></button></p></div><div><iframe class="agent-frame"></iframe><p class="frame-state"><span></span><button></button></p></div></div><p id="load-message"></p><button id="load-retry"></button>';
  const {SettingsAegisPageElement} = moduleFrom('aegis_page/aegis_page.ts', {
    './settings_catalog.js':catalog,
    '../i18n_setup.js':{loadTimeData:{getString:()=>'zh-CN'}},
    'chrome://resources/polymer/v3_0/polymer/polymer_bundled.min.js': {PolymerElement:class {shadowRoot=root;}},
  }, {window,location:window.location,customElements:{define(){}}});
  const element = new SettingsAegisPageElement();
  const abort = new window.AbortController();
  element.initialize_=async()=>{};
  element.mode='ai';
  await element.prepareContent_(abort.signal);
  assert.equal(root.getElementById('feature-content').inert,false);
  assert.doesNotMatch(markup, /#feature-content:has\(/);
  const [a,b] = root.querySelectorAll('iframe');
  Object.defineProperty(a, 'contentWindow',{value:{}});
  Object.defineProperty(b, 'contentWindow',{value:{}});
  const timers=[];
  window.setTimeout = fn => timers.push(fn);
  for (const frame of [a,b]) element.watchFrame_(frame,abort.signal);
  const receive = (source,origin,height) => element.onFrameMessage_({source,origin,data:{type:'aegis-settings-height',height}});
  receive(a.contentWindow,'chrome-untrusted://aegis-agent',400);
  receive({},'chrome://aegis',400);
  receive(a.contentWindow,'chrome://aegis',Infinity);
  assert.equal(a.hasAttribute('data-first-layout'),false);
  receive(a.contentWindow,'chrome://aegis',490);
  assert.equal(a.style.height,'490px');
  timers.forEach(fn => fn());
  assert.equal(b.parentNode.querySelector('button').hidden,false);
  assert.equal(a.parentNode.querySelector('button').hidden,true);
  b.parentNode.querySelector('button').click();
  assert.equal(b.parentNode.querySelector('button').hidden,true);
  assert.equal(a.style.height,'490px');
  abort.abort();
});

// 159 在组件初始化时读取搜索模式。两种模式都须经过真实组件的事件处理。
function searchSettingsData(enabled) {
  return {loadTimeData: {getBoolean(key) {
    assert.equal(key, 'enableSettingsSearch2026');
    return enabled;
  }}};
}

test('159 下拉搜索独立更新查询，不写入页面搜索历史', () => {
  const router = {initializeRouteFromUrl() {}};
  const {SettingsUiElement} = moduleFrom('settings_ui/settings_ui.ts', {
    'chrome://resources/js/assert.js': {assert},
    '../i18n_setup.js': searchSettingsData(true),
    'chrome://resources/cr_elements/find_shortcut_mixin_lit.js': {FindShortcutMixinLit: base => base},
    'chrome://resources/lit/v3_0/lit.rollup.js': {CrLitElement: class {}},
    '../router.js': {RouteObserverMixinLit: base => base, Router: {getInstance: () => router}},
    '../search_metrics_recorder.js': {SearchMetricsRecorder: class {}},
  }, {customElements: {define() {}}});
  const view = new SettingsUiElement();
  // 从真实模板取出搜索事件，独立调用时应更新原组件，重新渲染仍复用同一函数。
  const {getHtml} = moduleFrom('settings_ui/settings_ui.html.ts', {
    'chrome://resources/lit/v3_0/lit.rollup.js': {
      html(strings, ...values) {
        const index = strings.findIndex(part => part.endsWith('@search-changed="'));
        return values[index];
      },
    },
  });
  const changeSearch = getHtml.call(view);
  assert.equal(changeSearch, view.onSearchChanged_);
  assert.equal(getHtml.call(view), changeSearch);
  for (const detail of ['隐私', '隐私设置', '']) {
    changeSearch({detail});
    assert.equal(view.lastSearchQuery_, detail);
  }
  assert.throws(() => view.onSearchResultInteraction_(), assert.AssertionError);
});

test('搜索过程中更新同一历史项，清空时后退，并记住原位置和片段', () => {
  const {window} = new JSDOM('', {url:'https://settings.test/aegisReading#markdown'});
  const routes = {BASIC:{path:'/'}};
  const saved = new URL(window.location.href);
  let back = 0;
  const history = {state:null,back(){ back++; }};
  const actions = [];
  const router = {
    currentRoute:{path:'/aegisReading'}, params:new URLSearchParams(),
    initializeRouteFromUrl(){},
    getQueryParameters(){return this.params;},
    navigateTo(route, params) {
      history.state=this.currentRoute.path;
      this.currentRoute=route;
      this.params=params;
      actions.push('navigate');
    },
    updateRouteParams(params){ this.params=params; actions.push('update'); },
  };
  const {SettingsUiElement} = moduleFrom('settings_ui/settings_ui.ts', {
    'chrome://resources/js/assert.js': {assert},
    '../i18n_setup.js': searchSettingsData(false),
    'chrome://resources/cr_elements/find_shortcut_mixin_lit.js':{FindShortcutMixinLit:base=>base},
    'chrome://resources/lit/v3_0/lit.rollup.js':{CrLitElement:class {}},
    '../route.js':{routes},
    '../router.js':{RouteObserverMixinLit:base=>base,Router:{getInstance:()=>router}},
    '../search_metrics_recorder.js':{SearchMetricsRecorder:class {}},
  },{window,location:window.location,history,customElements:{define(){}}});
  const view=new SettingsUiElement();
  view.$={container:{scrollTop:432}};
  view.onSearchChanged_({detail:'磁'});
  view.lastSearchQuery_='磁';
  view.onSearchChanged_({detail:'磁力'});
  view.lastSearchQuery_='磁力';
  assert.equal(router.params.get('search'),'磁力');
  view.onSearchChanged_({detail:''});
  assert.deepEqual(actions,['navigate','update']);
  assert.deepEqual(view.searchOrigin_,{url:saved.href,top:432});
  assert.equal(back,1);
  window.close();
});

function anchorPage(t, mode, html) {
  const {window} = new JSDOM('<main></main>', {url: 'https://settings.test/aegisAi', pretendToBeVisual: true});
  t.after(() => window.close());
  const root = window.document.querySelector('main').attachShadow({mode: 'open'});
  root.innerHTML = '<div id="feature-content">' + html + '</div>';
  const {SettingsAegisPageElement} = moduleFrom('aegis_page/aegis_page.ts', {
    './settings_catalog.js': catalog,
    '../i18n_setup.js': {loadTimeData: {getBoolean: key => key === 'aegisLinkAvailable'}},
    'chrome://resources/polymer/v3_0/polymer/polymer_bundled.min.js': {PolymerElement: class {
      shadowRoot = root;
      isConnected = true;
      scrollIntoView() {}
    }},
  }, {window, Event: window.Event, location: window.location, customElements: {define() {}}});
  const page = new SettingsAegisPageElement();
  page.mode = mode;
  return {page, root, window};
}

test('额度只显示在网络或代理页，搜索、首页和账号页不再显示或请求额度', t => {
  const {page} = anchorPage(t, 'home', '');
  for (const mode of ['network', 'proxy']) {
    assert.equal(page.showUsage_(mode, false), true);
    assert.equal(page.showUsage_(mode, true), false);
  }
  for (const mode of ['home', 'link', 'privacy', 'ai']) assert.equal(page.showUsage_(mode, false), false);
});

test('脚本同页直达仅打开并聚焦需求框，已有输入和目标标签保持不变', t => {
  const {page, root, window} = anchorPage(t, 'scripts', `
    <select id="tabs"><option value=""></option><option value="t1"></option><option value="t2"></option></select>
    <button id="new-ai">AI 编写</button><section id="editor" hidden>
    <details id="ai-editor"><textarea id="goal"></textarea></details><button id="generate">生成</button></section>`);
  let opened = 0, sent = 0, scrolled = 0;
  const node = id => root.getElementById(id);
  node('goal').scrollIntoView = () => {scrolled++;};
  node('new-ai').onclick = () => {opened++; node('editor').hidden = false;};
  node('generate').onclick = () => {sent++;};
  window.history.replaceState(null, '', '/aegisScripts#tab=t1&script=new&writer=ai');
  page.revealAnchor_();
  assert.equal(node('ai-editor').open, true);
  assert.equal(node('tabs').value, 't1');
  node('goal').value = '保留输入';
  node('ai-editor').open = false;
  window.history.replaceState(null, '', '#ai-write');
  page.revealAnchor_();
  assert.equal(node('ai-editor').open, true);
  assert.equal(root.activeElement, node('goal'));
  assert.equal(node('goal').value, '保留输入');
  assert.equal(node('tabs').value, 't1');
  assert.equal(opened, 1);
  assert.equal(sent, 0);
  assert.equal(scrolled, 2);
});

test('普通 AI 等候真实布局后仅聚焦目标来源，另一个框架晚到时修正位置，指纹入口遵循同一规则', t => {
  const {page, root, window} = anchorPage(t, 'ai',
    '<iframe class="legacy-frame"></iframe><iframe class="agent-frame"></iframe>');
  const [legacy, agent] = root.querySelectorAll('iframe');
  const calls = [];
  const frames = new Map();
  let next = 0, scrolled = 0;
  window.requestAnimationFrame = fn => {frames.set(++next, fn); return next;};
  window.cancelAnimationFrame = id => {frames.delete(id);};
  const flush = () => {for (const fn of frames.values()) fn(); frames.clear();};
  for (const frame of [legacy, agent]) Object.defineProperty(frame, 'contentWindow', {
    value: {postMessage: (data, origin) => calls.push([frame, data.type, data.target, origin])},
  });
  agent.scrollIntoView = () => {scrolled++;};
  const receive = (frame, origin) => page.onFrameMessage_({source:frame.contentWindow, origin,
    data:{type:'aegis-settings-height', height:640}});
  window.history.replaceState(null, '', '#api-key');
  page.revealAnchor_();
  receive(agent, 'chrome://aegis');
  flush();
  assert.equal(calls.length, 0);
  receive(agent, 'chrome-untrusted://aegis-agent');
  flush();
  receive(legacy, 'chrome://aegis');
  flush();
  assert.equal(scrolled, 2);
  assert.equal(calls.length, 2);
  for (const call of calls) assert.deepEqual(call, [agent, 'aegis-settings-focus', 'api-key', 'chrome-untrusted://aegis-agent']);
  window.history.replaceState(null, '', '#enable');
  page.revealAnchor_();
  flush();
  assert.deepEqual(calls.at(-1), [legacy, 'aegis-settings-focus', 'enable', 'chrome://aegis']);
  page.mode = 'privacy';
  window.history.replaceState(null, '', '/aegisPrivacy#fingerprint');
  page.revealAnchor_();
  flush();
  assert.equal(page.showFingerprintHint_, true);
  assert.deepEqual(calls.at(-1), [legacy, 'aegis-settings-focus', 'fingerprint', 'chrome://aegis']);
  window.history.replaceState(null, '', '/aegisPrivacy#other');
  page.revealAnchor_();
  flush();
  assert.equal(calls.length, 4);
  assert.equal(page.showFingerprintHint_, false);
});

test('返回搜索页后将键盘焦点和滚动位置还给原结果，普通输入不抢焦点', t => {
  const {window} = new JSDOM('<main><settings-aegis-page mode="home"></settings-aegis-page></main>',
    {url: 'https://settings.test/?search=UserJS'});
  t.after(() => window.close());
  const main = window.document.querySelector('main');
  const root = main.firstElementChild.attachShadow({mode:'open'});
  root.innerHTML = '<a class="directory-entry" href="/aegisScripts">用户脚本管理器</a>';
  const link = root.querySelector('a');
  let back = false;
  const router = {initializeRouteFromUrl(){}, lastRouteChangeWasPopstate: () => back};
  const {SettingsUiElement} = moduleFrom('settings_ui/settings_ui.ts', {
    'chrome://resources/js/assert.js': {assert},
    '../i18n_setup.js': searchSettingsData(false),
    'chrome://resources/cr_elements/find_shortcut_mixin_lit.js': {FindShortcutMixinLit: base => base},
    'chrome://resources/lit/v3_0/lit.rollup.js': {CrLitElement: class {}},
    '../router.js': {RouteObserverMixinLit: base => base, Router: {getInstance: () => router}},
    '../search_metrics_recorder.js': {SearchMetricsRecorder: class {onSearchFinished() {}}},
  }, {window, HTMLAnchorElement:window.HTMLAnchorElement, customElements:{define() {}}});
  const view = new SettingsUiElement();
  view.$ = {container:{scrollTop:235}, main:{$:{switcher:main}}};
  view.lastSearchQuery_ = 'UserJS';
  const results = {detail:{query:'UserJS', matchCount:1}};
  view.captureResult_({button:0, composedPath:() => [link]});
  view.$.container.scrollTop = 0;
  view.restorePosition_ = top => {view.$.container.scrollTop = top;};
  view.onSearchFinished_(results);
  assert.equal(root.activeElement, null);
  back = true;
  view.onSearchFinished_(results);
  assert.equal(root.activeElement, link);
  assert.equal(view.$.container.scrollTop, 235);
});
