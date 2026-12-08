import {settingsToolHtml} from './settings-tools-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {JSDOM} from 'jsdom';
const root = new URL('../../overlay/chrome/browser/resources/aegis/', import.meta.url);
const read = path => fs.readFileSync(new URL(path, root), 'utf8');
function viewer() {
  const dom = new JSDOM(read('enhancements_shared/viewer.html'), {url: 'https://viewer.invalid/', runScripts: 'outside-only'});
  const w = dom.window;
  w.TextEncoder = TextEncoder;
  w.matchMedia = () => ({matches: false});
  Object.defineProperty(w.navigator, 'language', {value: 'zh-CN'});
  w.HTMLElement.prototype.scrollIntoView = () => {};
  for (const script of ['vendor/markdown-it.min.js', 'vendor/task-lists.min.js', 'vendor/highlight.min.js', 'vendor/purify.min.js', 'i18n.js', 'core.js', 'viewer.js'])
    w.eval(read('enhancements_shared/' + script));
  return dom;
}
test('阅读外观不授予图片权限，换文档撤销图片授权与旧源码状态', () => {
  const dom = viewer(), w = dom.window, doc = w.document;
  const payload = {title: '安全文档', text: '# 标题\n![外图](https://example.com/p.png)\n<script>window.leaked=true</script>', baseURL: 'https://example.com/a.md'};
  assert.equal(w.AegisMarkdown.load(payload), true);
  assert.equal(doc.querySelector('article img').getAttribute('src'), '');
  w.AegisMarkdown.configure({embedded: true, preferences: {theme: 'dark', font: 19, width: 1100, family: 'serif', spacing: 210}});
  assert.equal(doc.body.className, 'embedded');
  assert.equal(doc.documentElement.style.getPropertyValue('--font'), '19px');
  assert.equal(doc.querySelector('article img').getAttribute('src'), '');
  assert.equal(w.leaked, undefined);
  assert.equal(doc.querySelector('article script'), null);
  w.AegisMarkdown.command('remote-images');
  assert.equal(doc.querySelector('article img').getAttribute('src'), 'https://example.com/p.png');
  w.AegisMarkdown.command('source-toggle');
  assert.equal(doc.getElementById('source').hidden, false);
  assert.equal(doc.getElementById('source').textContent, payload.text);
  w.AegisMarkdown.load({...payload, title: '另一份文档'});
  assert.equal(doc.getElementById('source').hidden, true);
  assert.equal(doc.getElementById('source').textContent, '');
  assert.equal(doc.querySelector('article img').getAttribute('src'), '');
  assert.equal(doc.getElementById('remote-images').textContent, '加载外部图片');
  dom.window.close();
});
test('阅读器接受超过旧上限的完整文档，按 UTF-8 字节拦截超限文档', () => {
  const dom = viewer(), w = dom.window, doc = w.document;
  try {
    const maximumBytes = w.AegisEnhancementsCore.limits.markdown;
    assert.equal(maximumBytes, 16 * 1024 * 1024);
    const text = '# 长文验收\n\n```text\n' + 'x'.repeat(3 * 1024 * 1024) + '\n```\n\n## 文档末尾';
    assert.equal(w.AegisMarkdown.load({text}), true);
    assert.equal(doc.querySelector('article h2').textContent, '文档末尾');
    assert.equal(w.AegisMarkdown.text(), text);
    assert.equal(w.AegisMarkdown.load({text: 'é'.repeat(maximumBytes / 2) + 'x'}), false);
    assert.match(doc.getElementById('notice').textContent, /16 MiB/);
    assert.equal(doc.querySelector('article h2').textContent, '文档末尾');
  } finally {
    w.close();
  }
});
test('阅读器拒绝非受信来源命令，并按需展开查找和目录', () => {
  const dom = viewer(), w = dom.window, doc = w.document;
  w.AegisMarkdown.load({title: '原文', text: '# 原文'});
  w.dispatchEvent(new w.MessageEvent('message', {source: w, origin: 'https://evil.invalid', data: {type: 'load', value: {text: '# 替换'}}}));
  assert.equal(w.AegisMarkdown.text(), '# 原文');
  assert.equal(doc.getElementById('findbar').hidden, true);
  w.AegisMarkdown.command('find-toggle');
  assert.equal(doc.getElementById('findbar').hidden, false);
  assert.equal(doc.activeElement.id, 'query');
  w.AegisMarkdown.command('outline-toggle');
  assert.equal(doc.getElementById('outline').hidden, true);
  w.AegisMarkdown.command('arbitrary-handler');
  assert.equal(w.AegisMarkdown.text(), '# 原文');
  dom.window.close();
});
async function manager(locale = 'zh-CN', enabled = false) {
  const dom = new JSDOM(settingsToolHtml('enhancement-root'), {url: 'https://settings.invalid/#tab=second&script=script-1', runScripts: 'outside-only'});
  const w = dom.window;
  w.TextEncoder = TextEncoder;
  w.confirm = () => true;
  Object.defineProperty(w.navigator, 'language', {value: 'zh-CN'});
  w.loadTimeData = {getString: () => locale};
  w.eval(read('enhancements_shared/i18n.js'));
  w.eval(read('enhancements_shared/core.js'));
  w.eval(read('enhancements_shared/vendor/acorn.js'));
  const source = w.AegisEnhancementsCore.template('https://second.test/');
  const script = {id: 'script-1', revision: 1, source, metadata: w.AegisEnhancementsCore.parse(source), enabled, world: 'isolated', allFrames: false};
  const state = {sites: [], scripts: [script], tabs: [{id: 'first', url: 'https://first.test/', document: 'old'}, {id: 'second', url: 'https://second.test/', document: 'new', statuses: {'script-1': {status: 'completed', trial: true}}, menus: [{id: 'menu-1', script: 'script-1', label: '<img src=x>切换'}]}]};
  const requests = [];
  w.sendWithPromise = async (_, request) => { requests.push(request); return state; };
  const code = read('enhancements.js').replace(/^import .*;\r?\n/gm, '').replace('export async function initializeEnhancements', 'globalThis.initializeEnhancements = async function');
  w.eval(code);
  const lifecycle = new w.AbortController();
  await w.initializeEnhancements(w.document.getElementById('enhancement-root'), lifecycle.signal);
  return {dom, requests, state, lifecycle};
}

test('脚本开关只在用户确认权限后提交，保存失败恢复上一次状态', async t => {
  const {dom, requests} = await manager();
  t.after(() => dom.window.close());
  const w = dom.window;
  const toggle = w.document.querySelector('#scripts input[role="switch"]');
  assert.equal(toggle.checked, false);
  w.confirm = () => false;
  toggle.click();
  assert.equal(toggle.checked, false);
  assert.ok(!requests.some(r => r.op === 'script-enable'));
  let requested;
  w.confirm = () => true;
  w.sendWithPromise = async (_, r) => { requested = r; throw Error('save failed'); };
  toggle.click();
  assert.equal(toggle.disabled, true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(requested.enabled, true);
  assert.equal(toggle.checked, false);
  assert.equal(toggle.disabled, false);
});

for (const change of ['unchanged', 'selection', 'navigation', 'same-url-document', 'closed', 'save-error']) {
  test(`试运行绑定确认时的标签和文档：${change}`, async () => {
    const {dom, requests, state} = await manager(), w = dom.window, doc = w.document;
    try {
      // Both pages match; target authorization must not rely on URL matching alone.
      doc.getElementById('source').value = state.scripts[0].source.replace('https://second.test/*', '*://*/*');
      let resolveSave, rejectSave;
      w.sendWithPromise = async (_, request) => {
        requests.push(structuredClone(request));
        if (request.op === 'script-save') {
          state.scripts[0].source = request.source;
          return new Promise((resolve, reject) => { resolveSave = resolve; rejectSave = reject; });
        }
        return structuredClone(state);
      };
      const confirmations = [];
      w.confirm = text => { confirmations.push(text); return true; };
      const pending = doc.getElementById('trial').onclick();
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(typeof resolveSave, 'function');
      assert.equal(confirmations.length, 1);
      assert.match(confirmations[0], /https:\/\/second\.test\//);
      assert.equal(requests.filter(r => r.op === 'trial').length, 0);
      if (change === 'selection') {
        doc.getElementById('tabs').value = 'first';
        doc.getElementById('tabs').dispatchEvent(new w.Event('change'));
      } else if (change === 'navigation') {
        state.tabs[1] = {...state.tabs[1], url: 'https://second.test/next', document: 'next'};
      } else if (change === 'same-url-document') {
        state.tabs[1] = {...state.tabs[1], document: 'reloaded'};
      } else if (change === 'closed') {
        state.tabs = state.tabs.filter(tab => tab.id !== 'second');
      }
      if (change === 'save-error') rejectSave(Error('save failed'));
      else resolveSave(structuredClone(state));
      await pending;
      const trials = requests.filter(r => r.op === 'trial');
      if (change === 'unchanged') {
        assert.equal(trials.length, 1);
        assert.deepEqual(trials[0], {op: 'trial', tab: 'second', url: 'https://second.test/', document: 'new', id: 'script-1'});
      } else {
        assert.equal(trials.length, 0, '未确认的新目标或保存失败均不能发起试运行');
        assert.ok(doc.getElementById('notice').textContent);
      }
      assert.equal(doc.getElementById('trial').disabled, false);
    } finally { dom.window.close(); }
  });
}
test('从盾牌深链接到准确标签及脚本，命令保留文档标识且按脚本分组', async () => {
  const {dom, requests} = await manager(), w = dom.window, doc = w.document;
  assert.equal(doc.getElementById('tabs').value, 'second');
  assert.equal(doc.getElementById('editor').hidden, false);
  assert.equal(doc.getElementById('manager').hidden, true);
  assert.match(doc.getElementById('runtime').textContent, /试运行 · 已执行/);
  assert.equal(doc.querySelector('#runtime img'), null);
  doc.querySelector('#runtime button').click();
  await new Promise(resolve => setImmediate(resolve));
  const request = requests.find(value => value.op === 'menu');
  assert.equal(request.tab, 'second');
  assert.equal(request.document, 'new');
  assert.equal(request.id, 'menu-1');
  dom.window.close();
});

test('三语切换只改变阅读控件，保留文档标题、正文、源码和图片授权边界', () => {
  const dom = viewer(), w = dom.window, doc = w.document;
  w.AegisMarkdown.load({title: '阅读库', text: '# 阅读库\n复制原文'});
  w.AegisMarkdown.configure({embedded: true, locale: 'en'});
  assert.equal(doc.getElementById('outline-toggle').textContent, 'Outline');
  assert.equal(doc.getElementById('query').placeholder, 'Find in document');
  assert.equal(doc.getElementById('title').textContent, '阅读库');
  assert.match(doc.getElementById('document').textContent, /复制原文/);
  assert.equal(w.AegisMarkdown.text(), '# 阅读库\n复制原文');
  w.AegisMarkdown.configure({embedded: true, locale: 'zh-Hant'});
  assert.equal(doc.getElementById('copy-source').textContent, '複製原文');
  w.AegisMarkdown.command('find-toggle');
  doc.getElementById('query').value = '复制'; doc.getElementById('find').click();
  assert.equal(doc.getElementById('image-permissions').hidden, true);
  dom.window.close();
});

test('脚本管理界面跟随应用语言，保留脚本名称与源码', async () => {
  const {dom} = await manager('en', true), doc = dom.window.document;
  assert.match(doc.getElementById('scripts').textContent, /Enabled/);
  const toggle = doc.querySelector('#scripts input[role="switch"]');
  assert.equal(toggle.checked, true);
  assert.match(toggle.getAttribute('aria-label'), /^Enable /);
  assert.doesNotMatch(doc.getElementById('scripts').textContent, /已启用|停用/);
  assert.match(doc.getElementById('source').value, /我的网页增强/);
  dom.window.close();
});

// 搜索无匹配结果仍可继续筛选。删空后再次渲染，过期的查询和状态不能影响新导入的脚本。
test('脚本管理器按脚本列表切换筛选区并清除过期筛选', async () => {
  const {dom, state} = await manager();
  try {
    const el = id => dom.window.document.getElementById(id);
    assert.equal(el('script-filters').hidden, false);
    el('script-search').value = 'missing';
    el('script-search').dispatchEvent(new dom.window.Event('input'));
    assert.match(el('scripts').textContent, /没有匹配/);
    assert.equal(el('script-filters').hidden, false);
    state.scripts.length = 0;
    el('script-filter').value = 'disabled';
    el('script-filter').dispatchEvent(new dom.window.Event('change'));
    assert.equal(el('script-filters').hidden, true);
    assert.equal(el('script-filter').value, 'all');
    assert.equal(el('script-search').value, '');
  } finally {
    dom.window.close();
  }
});

// 从编辑器通过设置侧栏离开时保护当前草稿，卸载后原分区不再拦截导航。
test('设置侧栏离开脚本草稿时尊重取消选择，卸载后移除路由监听', async () => {
  const {dom, lifecycle} = await manager();
  try {
    const w = dom.window;
    const source = w.document.getElementById('source');
    source.value += '\n// 草稿修改';
    w.confirm = () => false;
    const leave = () => w.dispatchEvent(new w.Event('aegis-settings-before-route', {cancelable: true}));
    assert.equal(leave(), false);
    lifecycle.abort();
    assert.equal(leave(), true);
  } finally {
    dom.window.close();
  }
});
