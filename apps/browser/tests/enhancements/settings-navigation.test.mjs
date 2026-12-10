// 在同一设置文档内点击真实链接，用产品 Router 验证历史、片段和取消导航的行为。
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import test from 'node:test';
import {JSDOM} from 'jsdom';

const ts = createRequire(new URL('../../../../packages/core/package.json', import.meta.url))('typescript');
const settings = new URL('../../overlay/chrome/browser/resources/settings/', import.meta.url);
const read = path => readFileSync(new URL(path, settings), 'utf8');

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
  icon.closest('cr-toolbar').setAttribute('narrow', '');
  assert.equal(dom.window.getComputedStyle(icon).display, 'none');
  for (const [id, name] of [['aegisSettingsLink', 'cr:settings-filled'], ['about-menu', 'cr:info']]) {
    const entry = document.getElementById(id);
    const glyph = entry.querySelector('cr-icon[aria-hidden="true"]');
    assert.equal(glyph?.getAttribute('icon'), name);
    assert.equal(entry.querySelector('img'), null);
  }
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
      ['prepareContent_', 'checkedRoot_', 'element_']);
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
