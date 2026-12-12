import test from 'node:test';
import {downloadBindings, assertDownloadDispatch} from './downloads-template-bindings.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createRequire} from 'node:module';
import vm from 'node:vm';
import {JSDOM} from 'jsdom';
const ts = createRequire(new URL('../../../../packages/core/package.json', import.meta.url))('typescript');
const root = new URL('../../overlay/chrome/browser/resources/', import.meta.url);
const read = path => fs.readFileSync(new URL(path, root), 'utf8');
const compile = source => ts.transpileModule(source, {compilerOptions: {target: ts.ScriptTarget.ES2022}}).outputText;

// 迁移清单独立列出既有控件；新增分类不得以简化旧表单代替完整迁移。
const legacyGroups = {
  privacy: ['tracker', 'phish', 'fingerprint', 'fp-probe', 'miner-guard', 'link-sanitize', 'cookie-janitor', 'cname-uncloak', 'bounce-tracking', 'policy-worker', 'filter-auto', 'filter-update'],
  ai: ['privacy-ai', 'model-provider', 'model-endpoint', 'model-api-key', 'model-select', 'model-custom', 'model-load', 'model-save', 'model-key-clear', 'summarize', 'browser-agent', 'browser-agent-open'],
  downloads: [],
  tools: ['ai-control'],
};
function legacy({isMac = false, lang = 'zh-CN'} = {}) {
  const dom = new JSDOM(read('aegis/aegis.html'), {url: 'https://aegis.invalid/', runScripts: 'outside-only'});
  dom.window.document.documentElement.lang = lang;
  const w = dom.window;
  const calls = [];
  const saved = {profileAvailable: true, enabled: true, trackerBlocking: false, phishInterstitial: true, fingerprintGuard: true, minerGuard: false, linkSanitize: true, cookieJanitor: false, cnameUncloak: true, bounceTracking: false, policyWorker: true, privacyAi: true, browserAgentAvailable: true, browserAgentEnabled: false, aiControl: false, aiControlAvailable: true, filterListAutoUpdate: false, filterListHostCount: 123, modelProvider: 'remote-openai', modelBaseUrl: 'https://model.invalid/v1', modelName: 'saved-model', modelApiKeyConfigured: true, recentEvents: []};
  w.getRequiredElement = id => w.document.getElementById(id);
  w.addWebUiListener = () => {};
  w.embeddedSettings = false;
  w.isMac = isMac;
  w.sendWithPromise = async (op, ...args) => {
    calls.push([op, ...args]);
    if (op === 'setModuleEnabled') saved[args[0]] = args[1];
    return {...saved};
  };
  const tree = ts.createSourceFile('aegis.ts', read('aegis/aegis.ts').split('// 复用完整设置控件；')[0], ts.ScriptTarget.Latest, true);
  const source = tree.statements.filter(node => !ts.isImportDeclaration(node)).map(node => node.getText(tree)).join('\n').split('// 复用完整设置控件；')[0];
  w.eval(compile(source));
  return {dom, w, calls, saved};
}

// 域名、来源和次数各自可读；不可信描述按文本显示，清空会话后不留下旧记录。
test('防护详情按原顺序显示记录，支持缺省字段、聚合次数和空会话', () => {
  const {dom, w} = legacy();
  const doc = w.document;
  const unsafe = '<example>规则</example>';
  w.fillActivityLog([
    {kind: 'block', site: 'page.test', domain: 'asset.test', reason: unsafe, details: ['a', 'b'], count: 4},
    {kind: 'cookie', site: 'page.test', count: 1},
    {kind: 'param', count: 1},
  ]);
  const rows = doc.querySelectorAll('#activity-log li');
  assert.deepEqual([...rows].map(row => row.querySelector('.event-target').textContent),
                   ['asset.test', 'page.test', '当前页面']);
  assert.equal(rows[0].querySelector('.event-reason').textContent, unsafe + ' · a, b');
  assert.equal(rows[0].querySelector('example'), null);
  assert.equal(rows[0].querySelector('.event-repeat').textContent, '×4');
  assert.equal(rows[1].querySelector('.event-repeat, .event-reason'), null);
  assert.equal(doc.getElementById('activity-empty').hidden, true);
  w.fillActivityLog([]);
  assert.equal(doc.querySelector('#activity-log li'), null);
  assert.equal(doc.getElementById('activity-empty').hidden, false);
  dom.window.close();
});

test('完整迁移防护、摘要、工具和下载控件，没有重复 ID 或丢失旧设置', () => {
  const dom = new JSDOM(read('aegis/aegis.html'));
  const doc = dom.window.document;
  const ids = [...doc.querySelectorAll('[id]')].map(el => el.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const [group, controls] of Object.entries(legacyGroups)) {
    for (const id of controls) assert(doc.getElementById(id), `${group} 遗漏 ${id}`);
  }
  assert(doc.querySelector('#downloads aegis-download-panel'));
  assert(doc.querySelector('.privacy #privacy-ai'));
  const agent = new JSDOM(read('aegis_agent/agent.html'));
  for (const id of ['model-provider','model-base-url','model-name','model-api-key','model-options','model-routing-mode','model-quality-score','model-latency-score','model-cost','model-efforts','model-profile-default','model-profile-basic','model-profile-strong','model-input-price','model-cache-price','model-output-price','model-supports-tools','model-supports-long-context','model-supports-strong-reasoning','model-pool','typesafe-enabled','typesafe-api-key','clear-typesafe-key-button','reading-language-packs','reading-minim','reading-phishlang']) {
    const el = agent.window.document.getElementById(id);
    assert(el?.closest('#model-details, #reading-ai-settings, #typesafe-details, #reading-research-settings'), `助手设置遗漏 ${id}`);
  }
  dom.window.close(); agent.window.close();
});

test('打开旧配置只读取状态，混合开关、模型地址和密钥状态不被默认值覆盖', async () => {
  const {dom, w, calls, saved} = legacy();
  const before = JSON.stringify(saved);
  await w.init();
  assert.deepEqual(calls, [['getStatus']]);
  assert.equal(JSON.stringify(saved), before);
  assert.equal(w.document.getElementById('tracker').checked, false);
  assert.equal(w.document.getElementById('phish').checked, true);
  assert.equal(w.document.getElementById('filter-auto').checked, false);
  assert.equal(w.document.getElementById('model-endpoint').value, saved.modelBaseUrl);
  assert.equal(w.document.getElementById('model-custom').value, saved.modelName);
  assert.equal(w.document.getElementById('model-api-key').value, '');
  dom.window.close();
});

test('macOS 站点隔离策略沿用指纹防护布尔值，保留三语、保存反馈和失败回滚', async () => {
  for (const [lang, site, off] of [
    ['zh-CN', '按站点隔离（推荐）', '关闭'], ['zh-TW', '按網站隔離（建議）', '關閉'],
    ['en-US', 'Isolate by site (recommended)', 'Off'],
  ]) {
    const {dom, w, calls, saved} = legacy({isMac: true, lang});
    try {
      saved.fingerprintGuard = false;
      await w.init();
      const mode = w.document.getElementById('fingerprint');
      assert.equal(mode.tagName, 'SELECT');
      assert.equal(mode.value, 'off');
      assert.equal(mode.getAttribute('aria-labelledby'), 'fingerprint-label');
      assert.equal(mode.getAttribute('aria-describedby'), 'fingerprint-hint');
      assert.deepEqual([...mode.options].map(o => o.text), [site, off]);
      assert.deepEqual(calls, [['getStatus']]);
      mode.value = 'site';
      mode.dispatchEvent(new w.Event('change'));
      assert(mode.disabled);
      await new Promise(resolve => setImmediate(resolve));
      assert.deepEqual(calls.at(-1), ['setModuleEnabled', 'fingerprintGuard', true]);
      assert.equal(saved.fingerprintGuard, true);
      assert.equal(mode.disabled, false);
      w.sendWithPromise = async () => { throw Error('unavailable'); };
      mode.value = 'off';
      mode.dispatchEvent(new w.Event('change'));
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(mode.value, 'site');
      assert.equal(w.document.getElementById('fingerprint-feedback').getAttribute('role'), 'status');
      w.applyStatus({...saved, profileAvailable: false});
      assert(mode.disabled);
    } finally {
      dom.window.close();
    }
  }
});

test('仅修改选中的开关，不覆盖其他开关、模型或授权状态', async () => {
  const {dom, w, calls, saved} = legacy();
  const before = {...saved};
  await w.init();
  const toggle = w.document.getElementById('tracker');
  toggle.checked = true; toggle.dispatchEvent(new w.Event('change'));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls, [['getStatus'], ['setModuleEnabled', 'trackerBlocking', true]]);
  assert.deepEqual(saved, {...before, trackerBlocking: true});
  dom.window.close();
});

test('伪装跟踪开关显示保存值，主跟踪器关闭时不会误显示配置丢失', async () => {
  const {dom, w, saved} = legacy();
  saved.trackerBlocking = false;
  saved.cnameUncloak = false;
  saved.cnameUncloakConfigured = true;
  await w.init();
  assert.equal(w.document.getElementById('tracker').checked, false);
  assert.equal(w.document.getElementById('cname-uncloak').checked, true);
  dom.window.close();
});

test('分类页错误显示在当前可见区域，不藏到摘要表单里', () => {
  const {dom, w} = legacy();
  for (const section of ['privacy', 'downloads', 'tools']) {
    w.document.body.dataset.settings = section;
    w.showResult('当前配置不可用');
    const result = w.document.getElementById('settings-result');
    assert.equal(result.hidden, false);
    assert.equal(result.textContent, '当前配置不可用');
    assert.equal(w.document.getElementById('privacy-result').hidden, true);
  }
  w.document.body.dataset.settings = 'ai';
  w.showResult('摘要已完成');
  assert.equal(w.document.getElementById('privacy-result').textContent, '摘要已完成');
  dom.window.close();
});

test('隐私分类在三种语言下都指向原生第三方 Cookie 例外和网站数据页面', async () => {
  // 设置模板只作解析；独立空白文档只通过常规 script 元素加载仓库固定的翻译资源。
  const settings = new JSDOM(read('settings/aegis_page/aegis_page.html'));
  const dom = new JSDOM('', {url: 'chrome://settings/aegisPrivacy', runScripts: 'dangerously', resources: 'usable'});
  const w = dom.window;
  try {
    const privacy = [...settings.window.document.querySelectorAll('template')].find(template =>
      template.getAttribute('if') === "[[isMode_(mode, 'privacy')]]");
    const section = w.document.importNode(privacy.content.querySelector('section'), true);
    w.document.body.replaceChildren(section);
    const script = w.document.createElement('script');
    const loaded = new Promise((resolve, reject) => {
      script.onload = resolve;
      script.onerror = () => reject(new Error('本地翻译资源未载入'));
    });
    script.src = new URL('aegis/enhancements_shared/i18n.js', root).href;
    w.document.head.append(script);
    await loaded;
    const links = [...section.querySelectorAll('a')];
    assert.deepEqual(links.map(link => link.href), ['chrome://settings/cookies', 'chrome://settings/content/all']);
    for (const [locale, label] of [['zh-CN', '第三方 Cookie 与网站例外'],
      ['zh-TW', '第三方 Cookie 與網站例外'], ['en-US', 'Third-party cookies and site exceptions']]) {
      w.AegisI18n.setLocale(locale);
      w.AegisI18n.translate(section);
      assert.equal(links[0].textContent, label);
    }
    assert(read('settings/route.ts').includes("r.COOKIES = r.PRIVACY.createChild('/cookies')"));
  } finally {
    w.close();
    settings.window.close();
  }
});

// 首页直接使用隐私页的分组和双行控件；有条件的入口仍由各自的可用状态控制。
test('功能设置使用一张原生列表卡片，并保留各入口的图标和副标题', t => {
  const dom = new JSDOM(read('settings/aegis_page/aegis_page.html'));
  t.after(() => dom.window.close());
  const section = dom.window.document.querySelector('settings-section#feature-section');
  assert.equal(section.getAttribute('page-title'), '[[pageTitle_(mode)]]');
  const home = [...section.querySelectorAll('template')].find(
    template => template.getAttribute('if') === "[[isMode_(mode, 'home')]]");
  assert.deepEqual([...home.content.children].map(el => el.localName), ['nav']);
  const nav = home.content.querySelector('nav');
  for (const [gate, route] of [['linkAvailable_', 'Link'], ['proxyAvailable_', 'Proxy']]) {
    const conditional = nav.querySelector(`template[if="[[${gate}]]"]`);
    const row = conditional.content.querySelector('cr-link-row');
    assert.equal(row.querySelector('a').getAttribute('href'), '/aegis' + route);
    assert.equal(row.querySelector('[slot="sub-label"]').textContent, `$i18n{aegis${route}Description}`);
    conditional.replaceWith(conditional.content);
  }
  assert.equal(nav.children.length, 11);
  for (const row of nav.children) {
    assert.equal(row.localName, 'cr-link-row');
    assert.ok(row.getAttribute('start-icon'));
    assert.ok(row.querySelector('[slot="sub-label"]').textContent);
    assert.equal(row.querySelector('a[slot="label"]').tabIndex, -1);
  }
});

test('设置侧栏的 Aegis 入口涵盖 Link 和其他功能分类', () => {
  const menu = new JSDOM(read('settings/settings_menu/settings_menu.html.ts'));
  assert.deepEqual([...menu.window.document.querySelectorAll('a[href^="/aegis"]')].map(el => el.getAttribute('href')), ['/aegis']);
  const html = read('settings/aegis_page/aegis_page.html');
  const route = read('settings/route.ts');
  for (const page of ['Link','Proxy','Privacy','Enhancements','Reading','Gestures','Ai','Downloads','Tools','Experiments']) {
    assert(html.includes(`href="/aegis${page}"`));
    assert(route.includes(`r.AEGIS.createSection('/aegis${page}'`));
  }
  assert(!read('settings/privacy_page/privacy_page.html.ts').includes('aegisLinkRow'));
  assert(!read('settings/privacy_page/privacy_page.ts').includes('onAegisSettingsClick_'));
  assert(!html.includes('settings:code'));
  assert(!html.includes('settings:appearance'));
  menu.window.close();
});

// 两个旧书签均替换为原生设置路由。脚本标识只作为片段，不能改变跳转来源。
test('代理与脚本使用设置侧栏，旧脚本深链接保留目标标签与草稿', () => {
  const main = read('settings/settings_main/settings_main.html.ts');
  const path = read('settings/route.ts');
  const page = read('settings/aegis_page/aegis_page.html');
  for (const [file, route, mode] of [['enhancements', 'aegisScripts', 'scripts'], ['proxy', 'aegisProxy', 'proxy']]) {
    assert.ok(path.includes("createSection('/" + route + "'"));
    assert.ok(main.includes('id="' + route + '"'));
    assert.ok(main.includes('<settings-aegis-page mode="' + mode + '"'));
    assert.ok(page.includes('href="/' + route + '"'));
    const module = read('aegis/' + file + '.js');
    const redirect = module.slice(module.lastIndexOf('if (location.origin'));
    let target;
    const hash = '#tab=target&script=new';
    new Function('location', redirect)({origin: 'chrome://aegis', pathname: '/' + file + '.html', hash, replace: url => target = url});
    assert.equal(target, 'chrome://settings/' + route + (mode === 'scripts' ? hash : ''));
  }
});

test('设置模式显示完整助手配置，移除隐藏任务输入焦点，侧栏只保留统一入口', () => {
  const tree = ts.createSourceFile('agent.ts', read('aegis_agent/agent.ts'), ts.ScriptTarget.Latest, true);
  const fn = tree.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'initializeSettingsPresentation');
  assert(fn);
  const height = tree.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'observeSettingsHeight');
  for (const settingsSection of ['', 'ai', 'experiments', 'reading']) {
    const settingsMode = settingsSection !== '';
    const dom = new JSDOM(read('aegis_agent/agent.html'), {url: 'https://agent.invalid/', runScripts: 'outside-only'});
    const w = dom.window; const messages = [];
    w.settingsMode = settingsMode;
    w.settingsSection = settingsSection;
    w.element = id => w.document.getElementById(id);
    w.loadTimeData = {getBoolean: () => false, getString: () => 'Aegis 功能设置'};
    w.ResizeObserver = class {observe() {}};
    w.postMessage = (...args) => messages.push(args);
    w.main = w.document.querySelector('main');
    w.eval(compile(fn.getText(tree) + '\n' + height.getText(tree)));
    w.initializeSettingsPresentation();
    assert.equal(messages.length, 0, '等待首份模型配置后才允许父页面显示');
    w.observeSettingsHeight();
    const style = w.document.createElement('style');
    const css = read('aegis_agent/agent.css');
    // 提取完整规则区段；后续中文注释不得被截成未闭合注释。
    style.textContent = css.slice(css.indexOf('/* 桌面全局配置集中到设置中心'), css.indexOf('body.initializing main')) +
        css.slice(css.indexOf('#reading-view label:'), css.indexOf('#reading-tabs span'));
    w.document.head.append(style);
    const shared = read('aegis/settings_shared.css');
    const common = w.document.createElement('style');
    common.textContent = shared.slice(shared.indexOf('/* 跨 WebUI'), shared.indexOf('.settings-page-heading {'));
    w.document.head.append(common);
    assert.equal(w.element('reading-minim').getAttribute('role'), 'switch');
    assert.equal(w.getComputedStyle(w.element('reading-minim')).width, '26px');
    assert.equal(w.getComputedStyle(w.element('reading-minim').closest('label')).display, 'flex');
    for (const id of ['model-details','reading-ai-settings','typesafe-details','reading-research-settings']) {
      const expected = settingsSection === 'experiments' ? id === 'reading-research-settings' : settingsSection === 'reading' ? id === 'reading-ai-settings' : settingsSection === 'ai' && ['model-details', 'typesafe-details'].includes(id);
      assert.equal(w.getComputedStyle(w.element(id)).display !== 'none', expected, `${settingsSection}: ${id}`);
      assert.equal(w.element(id).open, expected);
    }
    assert.equal(w.document.body.classList.contains('settings-only'), settingsMode);
    assert.equal(w.document.body.classList.contains('central-settings'), !settingsMode);
    assert.equal(w.element('aegis-settings-link').hidden, settingsMode);
    if (settingsMode) {
      assert(!w.element('goal').hasAttribute('autofocus'));
      assert.equal(messages.length, 1);
      assert.equal(messages[0][0].type, 'aegis-settings-height');
      assert.equal(messages[0][1], 'chrome://settings');
      assert.deepEqual(Object.keys(messages[0][0]).sort(), ['height','type']);
    } else assert.equal(messages.length, 0);
    dom.window.close();
  }
});

// 父页按 main 的边框盒设置 iframe 高度，卡片和错误提示的外边距也必须留在这个盒内。
test('Link 只在嵌入设置时把卡片外边距计入测量容器', () => {
  const dom = new JSDOM(read('aegis/account.html'));
  try {
    const {document, getComputedStyle} = dom.window;
    // jsdom 无法解析首启窗口的嵌套 CSS，只加载普通设置页和嵌入页的规则。
    const css = read('aegis/account.css');
    const sheet = document.createElement('style');
    sheet.textContent = css.slice(css.indexOf('body.account-settings {'));
    document.head.append(sheet);
    document.body.classList.add('account-settings', 'settings-surface', 'embedded-account');
    document.getElementById('sync').hidden = false;
    const main = document.querySelector('main');
    assert.equal(getComputedStyle(main).display, 'flow-root');
    document.body.classList.remove('embedded-account');
    assert.equal(getComputedStyle(main).display, 'block');
  } finally {
    dom.window.close();
  }
});

// 父框架向外延伸的宽度须与受测正文的内边距匹配，四周阴影可见且卡片边缘仍与原生栏对齐。
test('账号、防护和助手嵌入卡片共用绘制留白，独立工作区沿用自身布局', () => {
  const shared = read('aegis/settings_shared.css');
  const host = read('settings/aegis_page/aegis_page.html');
  const gutter = '--settings-frame-gutter';
  const size = Number(shared.match(/--settings-frame-gutter:\s*(\d+)px/)[1]);
  assert.ok(size >= 8);
  const frameStyle = host.match(/\biframe\s*\{([^}]+)\}/)[1];
  assert.ok(frameStyle.includes(`width: calc(100% + 2 * var(${gutter}))`));
  assert.ok(frameStyle.includes(`margin: calc(-1 * var(${gutter}))`));
  const rule = shared.split('}').find(part => part.includes(`padding: var(${gutter})`));
  const selector = rule.slice(0, rule.indexOf('{')).replace(/\/\*[\s\S]*?\*\//g, '').trim();
  const dom = new JSDOM('<main></main><section role="status"></section>');
  const {document} = dom.window;
  for (const mode of ['legacy', 'agent', 'account', 'workspace']) {
    const body = document.body;
    body.removeAttribute('data-settings');
    body.className = '';
    if (mode === 'legacy') body.dataset.settings = 'privacy';
    if (mode === 'agent') body.classList.add('settings-only');
    if (mode === 'account') body.classList.add('settings-surface', 'embedded-account');
    assert.equal(document.querySelectorAll(selector).length, mode === 'workspace' ? 0 : 2, mode);
  }
  dom.window.close();
});

test('布局通知只接受当前内部子页，拒绝伪造来源和越界尺寸', () => {
  const tree = ts.createSourceFile('settings.ts', read('settings/aegis_page/aegis_page.ts'), ts.ScriptTarget.Latest, true);
  const cls = tree.statements.find(node => ts.isClassDeclaration(node));
  const handler = cls.members.find(node => node.name?.getText(tree) === 'onFrameMessage_');
  const attrs = new Map();
  const frame = {contentWindow: {}, classList: {contains: () => false}, style: {height: '320px'}, setAttribute: (k, v) => attrs.set(k, v)};
  const owner = {shadowRoot: {querySelectorAll: () => [frame]}};
  const code = compile(`const callback = ${handler.initializer.getText(tree)}; return callback;`);
  const onMessage = new Function(code).call(owner);
  const send = patch => onMessage({source: frame.contentWindow, origin: 'chrome://aegis', data: {type: 'aegis-settings-height', height: 800}, ...patch});
  send({origin: 'https://aegis'}); assert.equal(frame.style.height, '320px');
  send({source: {}}); assert.equal(frame.style.height, '320px');
  send({data: {type: 'setModuleEnabled', height: 800}}); assert.equal(frame.style.height, '320px');
  assert.equal(attrs.has('data-first-layout'), false);
  send({}); assert.equal(frame.style.height, '800px');
  assert.ok(attrs.has('data-first-layout'));
  send({data: {type: 'aegis-settings-height', height: Infinity}}); assert.equal(frame.style.height, '800px');
  send({data: {type: 'aegis-settings-height', height: -100}}); assert.equal(frame.style.height, '320px');
  send({data: {type: 'aegis-settings-height', height: 1e8}}); assert.equal(frame.style.height, '24000px');
  frame.contentWindow = null;
  send({source: null}); assert.equal(frame.style.height, '24000px');
});

test('设置搜索能找到嵌入分类里的过滤列表、模型密钥、语言包与下载限速', async () => {
  const tree = ts.createSourceFile('settings.ts', read('settings/aegis_page/aegis_page.ts'), ts.ScriptTarget.Latest, true);
  const cls = tree.statements.find(node => ts.isClassDeclaration(node));
  const method = cls.members.find(node => node.name?.getText(tree) === 'searchContents');
  const rootMethod = cls.members.find(node => node.name?.getText(tree) === 'checkedRoot_');
  const checkedRoot = new Function(compile(`return function() ${rootMethod.body.getText(tree)};`))();
  const search = new Function('flush', compile(`return function(query: string) ${method.body.getText(tree)};`))(() => {});
  for (const [mode, terms] of Object.entries({
    privacy: ['过滤列表', '挖矿', 'fingerprint', '過濾規則'],
    ai: ['网页摘要', 'API 密钥', '模型池', 'TypeSafe'],
    reading: ['语言包', 'translation', 'Markdown'],
    experiments: ['实验功能', 'MINIM', 'PhishLang', '段落评分', '實驗模型'],
    downloads: ['限速', '磁力链接', 'DHT'],
    tools: ['工具连接', '权限', 'CDP'],
  })) {
    // 原生分组的标题位于另一棵影子树，即使本页没有文本也应可搜到。
    const owner = {mode, pageTitle_: () => '当前分组标题', checkedRoot_: checkedRoot,
      shadowRoot: {textContent: '', querySelectorAll: () => []}};
    assert.equal((await search.call(owner, '当前分组标题')).matchCount, 1);
    for (const query of terms) assert.equal((await search.call(owner, query)).matchCount, 1, `${mode}: ${query}`);
    assert.equal((await search.call(owner, '不存在的功能')).matchCount, 0);
    if (mode === 'ai') assert.equal((await search.call(owner, 'MINIM')).matchCount, 0);
  }
});

test('嵌入设置请求校验来源、接口和参数，读写返回后台结果，离页不回写', async () => {
  const tree = ts.createSourceFile('settings.ts', read('settings/aegis_page/aegis_page.ts'), ts.ScriptTarget.Latest, true);
  const cls = tree.statements.find(node => ts.isClassDeclaration(node));
  const handler = cls.members.find(node => node.name?.getText(tree) === 'onFrameMessage_');
  const forward = cls.members.find(node => node.name?.getText(tree) === 'forwardRequest_');
  const calls = [], replies = [];
  const frame = {isConnected: true, contentWindow: {postMessage: (...args) => replies.push(args)}, classList: {contains: () => false}, style: {}};
  const owner = {isConnected: true, shadowRoot: {querySelectorAll: () => [frame]}};
  owner.forwardRequest_ = new Function('sendWithPromise', compile(`return async function(frame, data) ${forward.body.getText(tree)};`))(async (...args) => {calls.push(args); return {trackerBlocking: args[2] ?? true};});
  const onMessage = new Function(compile(`return ${handler.initializer.getText(tree)};`)).call(owner);
  const data = {type: 'aegis-settings-request', id: 'settings-1', method: 'setModuleEnabled', args: ['trackerBlocking', false]};
  const send = patch => onMessage({source: frame.contentWindow, origin: 'chrome://aegis', data, ...patch});
  send({origin: 'https://aegis'}); send({source: {}});
  assert.equal(calls.length, 0);
  send({}); await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls, [['setModuleEnabled', 'trackerBlocking', false]]);
  assert.deepEqual(replies[0], [{type: 'aegis-settings-response', id: 'settings-1', result: {trackerBlocking: false}}, 'chrome://aegis']);
  for (const bad of [{method: 'deleteProfile'}, {method: 'toString'}, {args: ['trackerBlocking', 'false']}, {id: '__proto__'}]) send({data: {...data, ...bad}});
  assert.equal(calls.length, 1);
  owner.isConnected = false;
  const before = replies.length; send({}); await new Promise(resolve => setImmediate(resolve));
  assert.equal(replies.length, before);
});

// 账号读写只能由当前 Link 表单发起。每次请求使用自己的应答端口，离页后的结果作废。
test('Link 原生桥接校验来源、路由、操作及应答端口', async () => {
  const tree = ts.createSourceFile('settings.ts', read('settings/aegis_page/aegis_page.ts'), ts.ScriptTarget.Latest, true);
  const cls = tree.statements.find(ts.isClassDeclaration);
  const member = name => cls.members.find(node => node.name?.getText(tree) === name);
  const location = {pathname: '/aegisLink'};
  const frame = {id: 'account-frame', isConnected: true, contentWindow: {}, classList: {contains: () => false}};
  const owner = {mode: 'link', isConnected: true, shadowRoot: {querySelectorAll: () => [frame]}};
  const calls = [], replies = [];
  let finish, fail, closed = 0;
  const port = {postMessage: message => replies.push(message), close: () => ++closed};
  owner.forwardAccountRequest_ = new Function('location', 'sendWithPromise',
      compile(`return async function(frame, reply, data) ${member('forwardAccountRequest_').body.getText(tree)};`))(
      location, (...args) => {
        calls.push(args);
        return new Promise((resolve, reject) => { finish = resolve; fail = reject; });
      });
  const receive = new Function('location', compile(`return ${member('onFrameMessage_').initializer.getText(tree)};`)).call(owner, location);
  const request = {type: 'aegis-link-request', action: 'session', input: {}};
  const send = (patch = {}) => receive({source: frame.contentWindow, origin: 'chrome://aegis', ports: [port], data: request, ...patch});
  send({origin: 'https://aegis'}); send({source: {}}); send({ports: []});
  send({data: {type: 'aegis-settings-request', method: 'getStatus'}});
  location.pathname = '/aegisProxy'; send(); location.pathname = '/aegisLink';
  for (const change of [{action: 'login'}, {action: 'logout'}, {action: 'finishAutoSync'}, {input: []}]) {
    send({data: {...request, ...change}});
  }
  assert.equal(calls.length, 0);
  assert.deepEqual(replies.splice(0), Array(4).fill({error: 'unavailable'}));
  send(); finish({id: 'example'}); await new Promise(setImmediate);
  assert.deepEqual(calls, [['aegisLinkAccount', 'session', {}]]);
  assert.deepEqual(replies.splice(0), [{result: {id: 'example'}}]);
  assert.equal(owner.needsSignin_, false);
  send(); fail('signin'); await new Promise(setImmediate);
  assert.deepEqual(replies.splice(0), [{error: 'signin'}]);
  assert.equal(owner.needsSignin_, true);
  send(); frame.isConnected = false; finish({id: 'stale'}); await new Promise(setImmediate);
  send();
  assert.deepEqual(calls.map(call => call[1]), ['session', 'session', 'session']);
  assert.equal(owner.needsSignin_, true);
  assert.equal(replies.length, 0);
  assert.equal(closed, 7);
});

// 两个详情共用一个明确的登录操作，重复点击只启动一次，打开失败后可在原页重试。
test('账号与代理的登录按钮仅在确认未登录时生效', async () => {
  const tree = ts.createSourceFile('settings.ts', read('settings/aegis_page/aegis_page.ts'), ts.ScriptTarget.Latest, true);
  const members = tree.statements.find(ts.isClassDeclaration).members;
  const body = name => members.find(node => node.name?.getText(tree) === name).body.getText(tree);
  const accountMode = new Function(compile(`return function(mode) ${body('isAccountMode_')};`))();
  const template = read('settings/aegis_page/aegis_page.html');
  const dom = new JSDOM(template.replace(/<template\b[^>]*>|<\/template>/g, ''));
  const cards = dom.window.document.querySelectorAll('#account-signin');
  assert.equal(cards.length, 1);
  const button = cards[0].querySelector('button');
  assert.equal(button.getAttribute('on-click'), 'onSigninClick_');
  assert.equal(button.textContent.trim(), '登录 Aegis Link');
  assert.equal(accountMode('home'), false);
  for (const mode of ['link', 'proxy']) {
    assert.equal(accountMode(mode), true);
    const owner = {mode, needsSignin_: false};
    const calls = [];
    let finish, fail;
    const click = new Function('sendWithPromise', compile(`return async function(event) ${body('onSigninClick_')};`))(
        (...args) => {
          calls.push(args);
          return new Promise((resolve, reject) => { finish = resolve; fail = reject; });
        }).bind(owner, {currentTarget: button});
    await click();
    assert.equal(calls.length, 0);
    owner.needsSignin_ = true;
    const pending = click();
    await click();
    assert.deepEqual(calls, [['aegisLinkAccount', 'login', {}]]);
    fail('unavailable'); await pending;
    assert.equal(owner.signinFailed_, true);
    assert.equal(button.disabled, false);
    const retry = click();
    finish(true); await retry;
    assert.equal(calls.length, 2);
    assert.equal(owner.signinFailed_, false);
  }
  dom.window.close();
});

// 运行账号页入口，验证旧书签、专用窗口和嵌入表单均进入正确流程，访客会话仍会解绑。
test('普通账号地址进入设置侧栏，登录意图、欢迎页、退出窗和后台同步各自保留', async () => {
  const tree = ts.createSourceFile('account.js', read('aegis/account.js'), ts.ScriptTarget.Latest, true);
  const program = tree.statements.filter(node => !ts.isImportDeclaration(node)).map(node => node.getText(tree)).join('\n');
  const AsyncFunction = Object.getPrototypeOf(async function() {}).constructor;
  async function open({hash = '', search = '', welcome = false, embedded = false, error = 'signin'} = {}) {
    const dom = new JSDOM(read('aegis/account.html'));
    const calls = [], redirects = [];
    let unbound = 0;
    const dispatch = async (action) => {
      calls.push(action);
      if (action === 'isWelcomeWindow') return welcome;
      if (action === 'session') throw error;
      return true;
    };
    const parent = {
      postMessage(message, origin, ports) {
        assert.equal(origin, 'chrome://settings');
        if (message.type === 'aegis-settings-height') {
          assert.ok(calls.includes('session'), '账号页确认身份后再报告首次布局');
          return;
        }
        const [reply] = ports;
        dispatch(message.action).then(result => reply.postMessage({result}), error => reply.postMessage({error}));
      },
    };
    const win = {addEventListener() {}};
    win.parent = embedded ? parent : win;
    // 端口对只连接发起请求的文档和它的父页，测试在同一轮微任务中投递应答。
    class Channel {
      port1 = {close() {}};
      port2 = {postMessage: data => queueMicrotask(() => this.port1.onmessage({data}))};
    }
    const globals = {
      window: win, parent, document: dom.window.document, catalog: {}, MessageChannel: Channel,
      ResizeObserver: class { observe() {} },
      location: {hash, search, pathname: '/account.html', replace: url => redirects.push(url)},
      navigator: {language: 'zh-CN', locks: {request: (_name, operation) => operation()}},
      sendWithPromise: (_method, action) => dispatch(action), bindAccount: value => value,
      unbindAccount: () => ++unbound, openSignoutDialog: () => calls.push('signoutDialog'),
    };
    await new AsyncFunction(...Object.keys(globals), program)(...Object.values(globals));
    await new Promise(setImmediate);
    const welcomeHidden = dom.window.document.getElementById('welcome').hidden;
    const retryHidden = dom.window.document.getElementById('retry').hidden;
    dom.window.close();
    return {calls, redirects, unbound, welcomeHidden, retryHidden};
  }
  for (const hash of ['', '#welcome']) {
    const result = await open({hash});
    assert.deepEqual(result.redirects, ['chrome://settings/aegisLink']);
    assert.deepEqual(result.calls, ['isWelcomeWindow']);
  }
  for (const [options, actions] of [
    [{welcome: true, hash: '#welcome'}, ['isWelcomeWindow', 'session']],
    [{search: '?view=signout'}, ['isWelcomeWindow', 'signoutDialog']],
    [{search: '?view=portal-profile'}, ['isWelcomeWindow', 'session']],
    [{hash: '#autosync'}, ['isWelcomeWindow', 'session', 'finishAutoSync']],
    [{hash: '#signin'}, ['isWelcomeWindow', 'login']],
    [{hash: '#login-recovery'}, ['isWelcomeWindow', 'session']],
    [{embedded: true, hash: '#settings'}, ['session']],
  ]) {
    const result = await open(options);
    assert.deepEqual(result.redirects, []);
    assert.deepEqual(result.calls, actions);
    assert.equal(result.unbound, Number(actions.includes('session')));
    if (options.embedded) assert.equal(result.welcomeHidden, true);
    if (options.hash === '#login-recovery') assert.equal(result.welcomeHidden, false);
  }
  const offline = await open({embedded: true, hash: '#settings', error: 'network'});
  assert.deepEqual(offline.calls, ['session']);
  assert.equal(offline.welcomeHidden, true);
  assert.equal(offline.retryHidden, false);
});

test('子页通过父框架获取并保存设置，不直接调用无效的 chrome.send', async () => {
  const tree = ts.createSourceFile('aegis.ts', read('aegis/aegis.ts'), ts.ScriptTarget.Latest, true);
  const request = tree.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'requestSettings');
  const messages = [], pending = new Map();
  const run = new Function('parent', 'window', 'settingsRequests', compile(`const embeddedSettings = true; let settingsRequestId = 0; ${request.getText(tree)} return requestSettings;`))(
    {postMessage: (...args) => messages.push(args)}, {setTimeout: () => 1}, pending);
  const promise = run('getStatus');
  assert.deepEqual(messages[0], [{type: 'aegis-settings-request', id: 'settings-1', method: 'getStatus', args: []}, 'chrome://settings']);
  pending.get('settings-1').resolve({trackerBlocking: true});
  assert.deepEqual(await promise, {trackerBlocking: true});
});

function downloadsSettings() {
  const tree = ts.createSourceFile('downloads.ts', read('settings/downloads_page/downloads_page.ts'), ts.ScriptTarget.Latest, true);
  const cls = tree.statements.find(node => ts.isClassDeclaration(node));
  const owner = {aegisSettingsReady_: true, aegisSaveChain_: Promise.resolve(), aegisSaveGeneration_: 0, aegisStrings_: {saving: '保存中', saved: '已保存', failed: '失败'}};
  for (const name of ['applyAegisDownloadSettings_', 'currentAegisDownloadSettings_', 'saveAegisDownloadSettings_', 'loadAegisDownloadSettings_', 'onAegisLimitChange_']) {
    const method = cls.members.find(node => node.name?.getText(tree) === name);
    owner[name] = new Function(compile(`return ${method.modifiers?.some(n => n.kind === ts.SyntaxKind.AsyncKeyword) ? 'async ' : ''}function(${method.parameters.map(n => n.getText(tree)).join(',')}) ${method.body.getText(tree)};`))();
  }
  return owner;
}

test('下载模板的全部事件回调保留组件上下文和实际事件控件', () => {
  const callbacks = downloadBindings(ts, read('settings/downloads_page/downloads_page.html.ts'));
  const dom = new JSDOM();
  try {
    for (const {type, method, markup} of callbacks) {
      const template = dom.window.document.createElement('template');
      template.innerHTML = markup;
      const control = template.content.firstElementChild;
      assert(control, 'dispatch uses the parsed template control');
      const tag = control.localName;
      if (tag === 'select') {
        if (!control.querySelector('option[value="custom"]')) control.append(new dom.window.Option('自定义', 'custom'));
        control.value = 'custom';
      } else control.value = tag === 'cr-input' ? '128' : 'retry';
      control.id = control.id.replace('${kind}', 'Download');
      if (tag === 'cr-toggle') control.checked = true;
      dom.window.document.body.append(control);
      const calls = [];
      const owner = {[method]: function(event) {
        calls.push({owner: this, event, target: event?.currentTarget, value: event?.currentTarget?.value});
      }};
      // Resolve the actual checked template method reference, then apply Lit's
      // host receiver contract. This unit test is not the native15 Lit renderer.
      const callback = owner[method];
      const listener = event => callback.call(owner, event);
      const event = new dom.window.Event(type);
      control.addEventListener(type, listener);
      control.dispatchEvent(event);
      control.removeEventListener(type, listener);
      assertDownloadDispatch(owner, control, event, calls);
      control.remove();
    }
  } finally {
    dom.window.close();
  }
});

test('下载限速模式只接受真实选择控件，正常切换仍保存相同数值', () => {
  const tree = ts.createSourceFile('downloads.ts', read('settings/downloads_page/downloads_page.ts'), ts.ScriptTarget.Latest, true);
  const cls = tree.statements.find(node => ts.isClassDeclaration(node));
  const method = cls.members.find(node => node.name?.getText(tree) === 'onAegisLimitModeChange_');
  const dom = new JSDOM('', {runScripts: 'outside-only'});
  const select = dom.window.document.createElement('select'), button = dom.window.document.createElement('button');
  select.id = 'aegisDownloadMode';
  select.append(new dom.window.Option('不限速', 'unlimited'), new dom.window.Option('自定义', 'custom'));
  dom.window.document.body.append(select, button);
  // 在控件所属 DOM 环境执行真实处理器，让 instanceof 检查使用同一组构造器。
  const run = vm.runInContext(compile(`(function(event: Event) ${method.body.getText(tree)});`), dom.getInternalVMContext());
  const saved = [], owner = {aegisTorrentDownloadLimitKib_: 128, aegisTorrentUploadLimitKib_: 64,
    saveAegisDownloadSettings_() { saved.push([this.aegisTorrentDownloadLimitKib_, this.aegisTorrentUploadLimitKib_]); }};
  select.value = 'unlimited'; run.call(owner, {currentTarget: select});
  select.value = 'custom'; run.call(owner, {currentTarget: select});
  select.id = 'aegisUploadMode'; select.value = 'unlimited'; run.call(owner, {currentTarget: select});
  select.value = 'custom'; run.call(owner, {currentTarget: select});
  for (const currentTarget of [null, dom.window.document.querySelector('button')]) run.call(owner, {currentTarget});
  assert.deepEqual(saved, [[0, 64], [256, 64], [256, 0], [256, 256]]);
  dom.window.close();
});

for (const file of ['aegis/aegis.ts', 'aegis_agent/agent.ts']) {
  test(`${file} 搜索消息逐层拒绝伪造来源，合法搜索仍展开并定位`, () => {
    const tree = ts.createSourceFile('settings.ts', read(file), ts.ScriptTarget.Latest, true);
    const statement = tree.statements.find(node => ts.isExpressionStatement(node) && node.getText(tree).startsWith("window.addEventListener('message'"));
    assert(statement);
    const callbackName = statement.expression.arguments[1].getText(tree);
    const callback = tree.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.getText(tree) === callbackName);
    assert(callback, '消息监听器使用真实的具名处理函数');
    const dom = new JSDOM('', {runScripts: 'outside-only'});
    const document = dom.window.document, parent = dom.window.parent;
    const previous = document.createElement('p'), details = document.createElement('details');
    const summary = document.createElement('summary'), label = document.createElement('label');
    previous.dataset.searchMatch = 'true'; previous.textContent = '旧结果';
    summary.textContent = '模型'; label.textContent = '模型密钥';
    details.append(summary, label); document.body.append(previous, details);
    let scrolled = 0;
    label.scrollIntoView = () => { ++scrolled; };
    const receive = vm.runInContext(compile(`(${callback.getText(tree)});`), dom.getInternalVMContext());
    const valid = {source: parent, origin: 'chrome://settings', data: {type: 'aegis-settings-search', query: ' 密钥 '}};
    for (const change of [{source: {}}, {origin: 'https://settings'}, {origin: 'chrome://settings.evil'},
      {data: null}, {data: {type: 'other', query: '密钥'}}, {data: {type: 'aegis-settings-search', query: 1}}]) {
      receive({...valid, ...change});
      assert.equal(document.querySelector('[data-search-match]').textContent, '旧结果');
      assert.equal(scrolled, 0);
    }
    receive(valid);
    assert.equal(document.querySelector('[data-search-match]'), label);
    assert.equal(document.querySelector('details').open, true);
    assert.equal(scrolled, 1);
    receive({...valid, data: {...valid.data, query: ''}});
    assert.equal(document.querySelector('[data-search-match]'), null);
    dom.window.close();
  });
}

const initialDownloads = () => ({parallelMode: 3, reduceOnMetered: false, reduceOnBattery: true, torrentDhtEnabled: false, torrentPexEnabled: true, torrentDownloadLimitKib: 128, torrentUploadLimitKib: 64});

test('全局下载参数串行保存并使用后台读回结果，拒绝非法限速', async () => {
  const owner = downloadsSettings();
  let stored = initialDownloads();
  const saves = [];
  owner.browserProxy_ = {getAegisDownloadSettings: async () => stored, setAegisDownloadSettings: async settings => {saves.push(settings); stored = settings; return stored;}};
  await owner.loadAegisDownloadSettings_();
  assert.deepEqual(owner.currentAegisDownloadSettings_(), stored);
  const invalid = {id: 'aegisTorrentDownloadLimit', value: '257.9'};
  owner.onAegisLimitChange_({currentTarget: invalid});
  assert.equal(invalid.invalid, true);
  assert.equal(owner.aegisTorrentDownloadLimitKib_, 128);
  owner.onAegisLimitChange_({currentTarget: {id: 'aegisTorrentDownloadLimit', value: '257'}});
  owner.onAegisLimitChange_({currentTarget: {id: 'aegisTorrentUploadLimit', value: '129'}});
  await owner.aegisSaveChain_;
  assert.equal(saves.length, 2);
  assert.equal(stored.torrentDownloadLimitKib, 257);
  assert.equal(stored.torrentUploadLimitKib, 129);
  assert.equal(stored.parallelMode, 3);
  assert.equal(owner.aegisSaveStatus_, '已保存');
  owner.browserProxy_.setAegisDownloadSettings = async () => {throw Error('拒绝保存');};
  owner.onAegisLimitChange_({currentTarget: {id: 'aegisTorrentUploadLimit', value: '999'}});
  await owner.aegisSaveChain_;
  assert.equal(owner.aegisTorrentUploadLimitKib_, 129);
  assert.equal(owner.aegisSaveStatus_, '失败');
});

for (const reloadFails of [false, true]) {
  test(`下载保存冲突作废后续排队草稿，回读${reloadFails ? '失败可重试' : '成功与后台一致'}`, async () => {
    const owner = downloadsSettings();
    let stored = initialDownloads();
    let reads = 0;
    const saves = [];
    owner.browserProxy_ = {
      getAegisDownloadSettings: async () => {
        if (++reads === 2 && reloadFails) throw Error('读取失败');
        return {...stored};
      },
      setAegisDownloadSettings: async (settings, expected) => {
        saves.push({settings, expected});
        if (saves.length === 1) {
          stored = {...stored, parallelMode: 6}; // 另一窗口先保存了新值。
          throw Error('settings_changed');
        }
        assert.deepEqual(expected, stored);
        stored = {...settings};
        return {...stored};
      },
    };
    await owner.loadAegisDownloadSettings_();
    owner.onAegisLimitChange_({currentTarget: {id: 'aegisTorrentDownloadLimit', value: '257'}});
    owner.onAegisLimitChange_({currentTarget: {id: 'aegisTorrentUploadLimit', value: '129'}});
    await owner.aegisSaveChain_;
    assert.equal(saves.length, 1, '冲突后不得继续写入已作废的排队草稿');
    assert.deepEqual(stored, {...initialDownloads(), parallelMode: 6});
    assert.equal(owner.aegisSaveStatus_, '失败');
    assert.equal(owner.aegisSettingsReady_, !reloadFails);
    if (reloadFails) {
      owner.saveAegisDownloadSettings_();
      await owner.aegisSaveChain_;
      assert.equal(saves.length, 1, '未恢复可信设置前禁止继续保存');
      await owner.loadAegisDownloadSettings_();
    }
    assert.deepEqual(owner.currentAegisDownloadSettings_(), stored);
    owner.onAegisLimitChange_({currentTarget: {id: 'aegisTorrentUploadLimit', value: '513'}});
    await owner.aegisSaveChain_;
    assert.equal(saves.length, 2);
    assert.deepEqual(stored, {...initialDownloads(), parallelMode: 6, torrentUploadLimitKib: 513});
    assert.deepEqual(owner.currentAegisDownloadSettings_(), stored);
    assert.equal(owner.aegisSaveStatus_, '已保存');
  });
}

test('新任务预览使用后台刚读取的下载默认值，不沿用页面打开时的缓存', () => {
  const path = new URL('../../overlay/ui/webui/resources/cr_components/aegis_downloads/aegis_download_panel.ts', import.meta.url);
  const tree = ts.createSourceFile('panel.ts', fs.readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true);
  const cls = tree.statements.find(node => ts.isClassDeclaration(node));
  const method = cls.members.find(node => node.name?.getText(tree) === 'setTorrentPreview_');
  const run = new Function('formatBytes', 'document', compile(`return function(preview, zh) ${method.body.getText(tree)};`))(() => '0', {documentElement: {lang: 'zh-CN'}});
  const owner = {torrentDhtDefault_: true, torrentPexDefault_: true, torrentDownloadLimitDefault_: 0, torrentUploadLimitDefault_: 256};
  run.call(owner, {ok: true, requestId: 'preview', name: '验收', defaultDhtEnabled: false, defaultPexEnabled: false, defaultDownloadLimitKib: 257, defaultUploadLimitKib: 129}, true);
  assert.equal(owner.torrentDhtDefault_, false);
  assert.equal(owner.torrentPexDefault_, false);
  assert.equal(owner.torrentDownloadLimitDefault_, 257);
  assert.equal(owner.torrentUploadLimitDefault_, 129);
  run.call(owner, {ok: true, requestId: 'second', defaultDhtEnabled: true, defaultPexEnabled: true, defaultDownloadLimitKib: 0, defaultUploadLimitKib: 256}, true);
  assert.equal(owner.torrentDownloadLimitDefault_, 0);
  assert.equal(owner.torrentUploadLimitDefault_, 256);
});

// 模拟原生开关收到点击后的状态变化，验证文字转发与控件自身的点击不会叠加。
test('下载任务协议开关整行可点，文件选择与任务确认仍按复选框处理', () => {
  const base = new URL('../../overlay/ui/webui/resources/cr_components/aegis_downloads/', import.meta.url);
  const template = fs.readFileSync(new URL('aegis_download_panel.html.ts', base), 'utf8');
  const source = fs.readFileSync(new URL('aegis_download_panel.ts', base), 'utf8');
  const tree = ts.createSourceFile('panel.ts', source, ts.ScriptTarget.Latest, true);
  // 模板使用的原生开关必须在导入组件时注册，类型导入在生成的 JS 中会被移除。
  assert.ok(tree.statements.some(node => ts.isImportDeclaration(node) && !node.importClause &&
      node.moduleSpecifier.text === '//resources/cr_elements/cr_toggle/cr_toggle.js'));
  const component = tree.statements.find(node => ts.isClassDeclaration(node));
  const method = component.members.find(node => node.name?.getText(tree) === 'onProtocolOptionClick_');
  const dom = new JSDOM(template);
  try {
    const {document, HTMLElement, customElements} = dom.window;
    class Toggle extends HTMLElement {
      constructor() {
        super();
        this.checked = false;
        this.addEventListener('click', () => { this.checked = !this.checked; });
      }
    }
    customElements.define('cr-toggle', Toggle);
    const onRowClick = new Function(compile(`return function(event) ${method.body.getText(tree)};`))();
    for (const id of ['dht', 'pex']) {
      const toggle = document.getElementById(id);
      const row = toggle.closest('.toggle');
      assert.match(row.getAttribute('@click'), /this\.onProtocolOptionClick_/);
      row.addEventListener('click', onRowClick);
      document.getElementById(toggle.getAttribute('aria-labelledby')).click();
      assert.equal(toggle.checked, true, id);
      toggle.click();
      assert.equal(toggle.checked, false, id);
    }
    for (const selector of ['input[data-file-index]', '#disclosure']) {
      assert.equal(document.querySelector(selector).type, 'checkbox');
      assert.equal(document.querySelector(selector).getAttribute('role'), null);
    }
  } finally {
    dom.window.close();
  }
});

// 直接对各来源的真实模板验收：只有一种下拉外观，交互继续使用原生 select。
// 下载页由 Lit 生成动态选项，手势与语言包列表则在收到数据后创建控件。
// 独立设置标签各自加载 CSS；嵌入分区由父页约束宽度，避免重复应用百分比。
test('独立设置和工作区复用原生内容栏尺寸', () => {
  const shared = read('aegis/settings_shared.css');
  assert.match(shared, /--settings-width:\s*var\(--cr-centered-card-max-width,/);
  assert.match(shared, /--settings-width:\s*var\(--cr-centered-card-max-width, 840px\)/);
  assert.match(shared, /--settings-column-width:\s*calc\(100% - 2 \* var\(--settings-column-inset, 20px\)\)/);
  const shell = read('settings/settings_ui/settings_ui.css');
  assert.match(shell, /--cr-centered-card-max-width:\s*840px/);
  assert.match(shell, /--cr-toolbar-field-max-width:\s*var\(--cr-centered-card-max-width\)/);
  for (const page of ['account', 'access_options', 'gestures', 'aegis']) {
    const dom = new JSDOM(read(`aegis/${page}.html`));
    assert.ok(dom.window.document.querySelector('link[href="settings_shared.css"]'), page);
    if (page === 'access_options') {
      assert.ok(dom.window.document.querySelector('header.settings-column'));
      assert.ok(dom.window.document.querySelector('main.settings-column'));
    }
    dom.window.close();
  }
});

test('布尔偏好统一为有标签的开关，退出确认和批量选择保持复选框', () => {
  for (const page of ['aegis/aegis.html', 'aegis/gestures.html', 'aegis/markdown.html',
    'aegis_agent/agent.html', 'settings/aegis_page/aegis_page.html']) {
    const dom = new JSDOM(read(page).replace(/<template\b[^>]*>/g, '<div>').replaceAll('</template>', '</div>'));
    const controls = [...dom.window.document.querySelectorAll('input[type="checkbox"]')];
    assert.ok(controls.length, page);
    for (const control of controls) {
      assert.equal(control.getAttribute('role'), 'switch', control.id);
      assert.ok(control.labels.length, control.id);
      control.checked = false;
      if (control.id === 'assistant-vision-enabled') {
        assert.equal(control.disabled, true, '读取本地视觉状态前必须禁止开启');
        control.labels[0].click();
        assert.equal(control.checked, false, '点击标签不能绕过初始禁用状态');
        control.disabled = false;
      }
      control.labels[0].click();
      assert.equal(control.checked, true, control.id);
    }
    dom.window.close();
  }
  assert.equal(JSDOM.fragment(read('aegis/account.html')).querySelector('#removeExtensions').getAttribute('role'), null);
  assert.match(read('aegis_agent/language_packs.ts'), /check\.type = 'checkbox'/);
});

test('Aegis 设置页的原生选择器共用同一份样式', () => {
  const pages = [
    'aegis/aegis.html', 'aegis/markdown.html',
    'aegis/gestures.html', 'aegis_agent/agent.html',
    'settings/aegis_page/aegis_page.html', 'settings/downloads_page/downloads_page.html.ts',
  ];
  for (const page of pages) {
    const source = read(page);
    assert.match(source, /href="(?:aegis\/)?settings_shared\.css"/, page);
    const selects = [...source.matchAll(/<select\b[^>]*>/g)];
    assert.ok(selects.length, page);
    for (const [element] of selects) assert.match(element, /class="[^"]*\baegis-select\b/, page);
  }
  for (const page of ['aegis/gestures.ts', 'aegis_agent/language_packs.ts', 'aegis_agent/reading_workspace.ts']) {
    assert.match(read(page), /className = 'aegis-select'/, page);
  }
  const css = read('aegis/settings_shared.css');
  assert.match(css, /@media \(forced-colors: none\)[\s\S]*::picker\(select\)/);
  assert.match(css, /select\.aegis-select:focus-visible/);
  assert.match(read('aegis/BUILD.gn'), /"settings_shared\.css"/);
  assert.match(read('aegis_agent/BUILD.gn'), /input_files_base_dir = rebase_path\("\.\.\/aegis", "\/\/"\)\s*input_files = \[ "settings_shared\.css" \]/);
});
