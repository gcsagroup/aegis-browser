// 校验桌面内置页的导航样式，以及设置文档内真实链接的路由、历史和取消行为。
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import test from 'node:test';
import {JSDOM} from 'jsdom';

const ts = createRequire(new URL('../../../../packages/core/package.json', import.meta.url))('typescript');
const settings = new URL('../../overlay/chrome/browser/resources/settings/', import.meta.url);
const read = path => readFileSync(new URL(path, settings), 'utf8');

test('扩展侧栏的导航与设置侧栏一致，商店入口保留独立样式', t => {
  // 两个 WebUI 各有独立的样式作用域。只比较菜单状态，避免把商店推广行误当作导航项。
  function render(menuId, css) {
    const dom = new JSDOM(`<style>${css}</style>
      <cr-menu-selector id="${menuId}">
        <a class="cr-nav-menu-item" href="#list" selected>列表</a>
        <a class="cr-nav-menu-item" href="#shortcuts">快捷键</a>
      </cr-menu-selector>
      <div class="cr-nav-menu-item" id="moreExtensions"><a href="#store">商店</a></div>`);
    t.after(() => dom.window.close());
    const [selected, other, store] = dom.window.document.querySelectorAll('.cr-nav-menu-item');
    function snapshot(item) {
      item.focus();
      const style = dom.window.getComputedStyle(item);
      const {borderRadius, marginInline, paddingInlineStart, fontWeight, backgroundColor} = style;
      // 外框是否绘制取决于线型。JSDOM 31 的简写仍可带宽度和颜色，26 只返回简写。
      const outlineHidden = (style.outlineStyle || style.outline) === 'none';
      return {borderRadius, marginInline, paddingInlineStart, fontWeight, outlineHidden, backgroundColor};
    }
    return {selected: snapshot(selected), other: snapshot(other), store: snapshot(store)};
  }
  const settingsMenu = render('menu', read('settings_menu/settings_menu.css'));
  // 商店链接的刷新主题使用嵌套 CSS，旧版 JSDOM 只能解析前面的侧栏规则。
  const [sidebarCss] = read('../extensions/sidebar.css').split(':host-context([webui-refresh-2026]) {');
  const extensionsMenu = render('sectionMenu', sidebarCss);
  assert.deepEqual(extensionsMenu.selected, settingsMenu.selected);
  assert.deepEqual(extensionsMenu.other, settingsMenu.other);
  assert.equal(extensionsMenu.selected.borderRadius, '12px');
  assert.equal(extensionsMenu.selected.fontWeight, '600');
  assert.ok(extensionsMenu.selected.outlineHidden);
  assert.ok(extensionsMenu.other.outlineHidden);
  assert.notEqual(extensionsMenu.store.borderRadius, extensionsMenu.selected.borderRadius);
});

test('标题使用原生工具栏尺寸，功能设置和关于入口各有独立图标', t => {
  // 以桌面 Aegis 分支的实际模板和样式验证标题间距、窄屏收起和侧栏图标语义。
  const dom = new JSDOM(read('settings_ui/settings_ui.html.ts') + read('settings_menu/settings_menu.html.ts'));
  t.after(() => dom.window.close());
  const {document} = dom.window;
  const style = document.createElement('style');
  style.textContent = read('settings_ui/settings_ui.css');
  document.head.append(style);
  const icon = document.querySelector('#settingsAppIcon');
  assert.deepEqual([icon.width, icon.height], [24, 24]);
  assert.equal(dom.window.getComputedStyle(icon).marginInlineEnd, '16px');
  const home = icon.closest('#aegisSettingsLink');
  assert.equal(home.getAttribute('href'), '/aegis');
  assert.equal(home.getAttribute('aria-label'), '$i18n{aegisSettingsTitle}');
  assert.equal(icon.src, '/aegis/account_icon.png');
  assert.notEqual(dom.window.getComputedStyle(home).display, 'none');
  icon.closest('cr-toolbar').setAttribute('narrow', '');
  assert.equal(dom.window.getComputedStyle(home).display, 'none');
  const catalog = {};
  new Function('exports', ts.transpileModule(read('aegis_page/settings_catalog.ts'), {
    compilerOptions: {target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS},
  }).outputText)(catalog);
  const about = catalog.settingsCatalog('zh-CN', () => true).find(item => item.id === 'about-menu');
  assert.equal(about.path, '/help');
  assert.equal(about.icon, 'cr:info');
  assert.equal(about.primary, true);
  assert.ok(document.querySelector('cr-menu-selector cr-icon[icon="${item.icon}"][aria-hidden="true"]'));
});

function classSource(path, name, methods) {
  const tree = ts.createSourceFile(path, read(path), ts.ScriptTarget.Latest, true);
  const element = tree.statements.find(node => ts.isClassDeclaration(node) && node.name.text === name);
  return methods.map(method => element.members.find(node => node.name?.getText(tree) === method).getText(tree)).join('\n');
}

test('样式与数据均就绪才显示正文，加载失败可重试，已离开的分区忽略回包', async t => {
  const dom = new JSDOM('', {runScripts: 'outside-only'});
  t.after(() => dom.window.close());
  const w = dom.window;
  const methods = classSource('aegis_page/aegis_page.ts', 'SettingsAegisPageElement',
      ['prepareContent_', 'revealAnchor_', 'checkedRoot_', 'element_']);
  w.eval(ts.transpileModule(`customElements.define('test-load', class extends HTMLElement { ${methods} });`,
      {compilerOptions: {target: ts.ScriptTarget.ES2022}}).outputText);
  for (const outcome of ['success', 'css-error', 'read-error', 'leave']) {
    // 独立控制首份数据和样式返回顺序，同时保留标题的可访问性。
    const page = w.document.createElement('test-load');
    const root = page.attachShadow({mode: 'open'});
    root.innerHTML = '<header></header><link rel="stylesheet"><p id="load-message"></p><button id="load-retry"></button><main id="feature-content"></main>';
    const content = root.querySelector('main');
    const abort = new w.AbortController();
    let finish, fail;
    page.initialize_ = () => new Promise((resolve, reject) => { finish = resolve; fail = reject; });
    page.translate_ = s => s;
    const ready = page.prepareContent_(abort.signal);
    assert.equal(content.inert, true);
    assert.ok(root.querySelector('#load-retry').hidden);
    if (outcome === 'leave') {
      root.querySelector('link').dispatchEvent(new w.Event('load'));
      abort.abort();
    }
    if (outcome === 'read-error') fail(new Error('unavailable'));
    else finish();
    await Promise.resolve();
    assert.equal(content.inert, true);
    root.querySelector('link').dispatchEvent(new w.Event(outcome === 'css-error' ? 'error' : 'load'));
    await ready;
    assert.equal(content.inert, outcome !== 'success');
    assert.equal(root.querySelector('#load-retry').hidden, ['success', 'leave'].includes(outcome));
  }
});

test('详情与返回使用当前设置路由，未保存时拦截进入账号设置', t => {
  const dom = new JSDOM('<main></main>', {url: 'https://settings.test/aegis', runScripts: 'outside-only'});
  t.after(() => dom.window.close());
  const w = dom.window;
  const bindings = classSource('aegis_page/aegis_page.ts', 'SettingsAegisPageElement', ['ready', 'onSettingsLinkClick_']);
  const navigation = classSource('router.ts', 'Router', ['getRouteForPath', 'navigateTo', 'routeDictionary_']);
  const code = `
    const CANONICAL_PATH_REGEX = /^(\\/)([\\/\\-\\w]+)(\\/)$/;
    class Router {
      static getInstance() { return globalThis.router; }
      getQueryParameters() { return new URLSearchParams(); }
      setCurrentRoute(route) { this.currentRoute = route; }
      ${navigation}
    }
    globalThis.router = new Router();
    class Base extends HTMLElement { ready() {} }
    customElements.define('test-page', class extends Base { ${bindings} });
  `;
  w.eval(ts.transpileModule(code, {compilerOptions: {target: ts.ScriptTarget.ES2022}}).outputText);
  const page = w.document.createElement('test-page');
  w.document.body.append(page);
  const root = page.attachShadow({mode: 'open'});
  root.innerHTML = read('aegis_page/aegis_page.html').replace(/<template\b[^>]*>/g, '<div>').replaceAll('</template>', '</div>');
  page.ready();
  const links = [...root.querySelectorAll('a[href^="/"]')];
  const router = w.router;
  router.routes_ = Object.fromEntries(['/aegis', ...links.map(a => a.pathname)].map(path => [path, {path}]));
  router.currentRoute = router.routes_['/aegis'];
  function click(target, options) {
    return target.dispatchEvent(new w.MouseEvent('click', {bubbles: true, composed: true, cancelable: true, ...options}));
  }
  // 监听路由处理后的状态，再阻止 JSDOM 的默认跳转，验证浏览器仍能处理新标签与外部链接。
  function expectsBrowserClick(target, options) {
    let handled;
    w.addEventListener('click', e => { handled = e.defaultPrevented; e.preventDefault(); }, {once: true});
    click(target, options);
    assert.equal(handled, false);
  }
  const detail = root.querySelector('a[href="/aegisEnhancements"]');
  expectsBrowserClick(detail, {ctrlKey: true});
  expectsBrowserClick(detail, {button: 1});
  expectsBrowserClick(root.querySelector('a[href^="chrome://aegis/"]'));
  assert.equal(w.history.length, 1);
  for (const link of links) {
    // 从原生行的键盘按钮激活时，事件到达页面后仍导航到同一条真实链接。
    assert.equal(click(link.closest('cr-link-row') || link), false);
    assert.equal(w.location.pathname + w.location.hash, link.pathname + link.hash);
    assert.equal(router.currentRoute.path, link.pathname);
  }
  const back = root.querySelector('.settings-back');
  back.href = '/aegisEnhancements';
  assert.equal(click(back), false);
  assert.equal(w.history.state, links.at(-1).pathname);
  assert.equal(w.location.pathname, '/aegisEnhancements');
  const before = w.history.length;
  w.addEventListener('aegis-settings-before-route', e => e.preventDefault(), {once: true});
  // 离开草稿前先执行路由拦截，不能挂载账号页并触发其登录检查。
  assert.equal(click(root.querySelector('a[href="/aegisLink"]')), false);
  assert.equal(w.history.length, before);
  assert.equal(w.location.pathname, '/aegisEnhancements');
});

test('旧网络地址只跳到该资料已注册的代理或额度页，原查询和位置不变', t => {
  const method = classSource('router.ts', 'Router', ['initializeRouteFromUrl']);
  const compiled = ts.transpileModule('class Router {' + method + '}; return Router;', {
    compilerOptions: {target: ts.ScriptTarget.ES2022},
  }).outputText;
  for (const windows of [false, true]) {
    const oldPath = windows ? '/aegisNetwork' : '/aegisProxy';
    const path = windows ? '/aegisProxy' : '/aegisNetwork';
    const dom = new JSDOM('', {url: 'https://settings.test' + oldPath + '?test=1#quota'});
    t.after(() => dom.window.close());
    const Router = new Function('assert', 'window', compiled)(assert, dom.window);
    const router = new Router();
    router.routes_ = {BASIC: {path: '/'}, [windows ? 'AEGIS_PROXY' : 'AEGIS_NETWORK']: {path}};
    router.getRouteForPath = () => null;
    router.recordMetrics = actual => assert.equal(actual, path);
    router.updateTitle_ = () => {};
    router.initializeRouteFromUrl();
    assert.equal(router.currentRoute.path, path);
    assert.equal(dom.window.location.href, 'https://settings.test' + path + '?test=1#quota');
    assert.equal(dom.window.history.length, 1);
  }
});

test('首页与旧目录直接打开隐私控件，只有搜索时挂载结果页和清除侧栏选中态', () => {
  const tree = ts.createSourceFile('route.ts', read('route.ts'), ts.ScriptTarget.Latest, true);
  const method = tree.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'getTopLevelRoute');
  const routes = {BASIC: {path: '/'}, AEGIS: {path: '/aegis'}, AEGIS_PRIVACY: {path: '/aegisPrivacy'}};
  const params = new URLSearchParams();
  const Router = {getInstance: () => ({getQueryParameters: () => params})};
  const getTopLevelRoute = new Function('Router', 'routes', 'return function() ' + method.body.getText(tree))(Router, routes);
  const methods = classSource('settings_menu/settings_menu.ts', 'SettingsMenuElement', ['currentRouteChanged']);
  const menu = new Function('Router', 'getTopLevelRoute', ts.transpileModule(
    'class Menu {' + methods + '}; return new Menu();', {compilerOptions: {target: ts.ScriptTarget.ES2022}}).outputText)(Router, getTopLevelRoute);
  menu.entries_ = [{path: '/aegisPrivacy', group: '隐私与网站权限'}];
  menu.setSelectedPath_ = path => {menu.selected = path;};
  for (const root of [routes.BASIC, routes.AEGIS]) {
    params.delete('search');
    assert.equal(getTopLevelRoute(), routes.AEGIS_PRIVACY);
    menu.currentRouteChanged(root);
    assert.equal(menu.selected, '/aegisPrivacy');
    params.set('search', '磁力');
    assert.equal(getTopLevelRoute(), routes.AEGIS);
    menu.currentRouteChanged(root);
    assert.equal(menu.selected, '');
    assert.equal(menu.activeGroup_, '');
  }
});
