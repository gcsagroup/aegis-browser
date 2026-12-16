// 用实际的设置模板和本地状态快照检查脚本管理器与阅读器的交互。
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
async function manager(locale = 'zh-CN', enabled = false, target = 'script-1') {
  // 空目标模拟从设置直接打开列表，其他用例从盾牌深链接进入编辑器。
  const hash = target ? '#tab=second&script=' + target : '';
  const dom = new JSDOM(settingsToolHtml('enhancement-root'), {url: 'https://settings.invalid/' + hash, runScripts: 'outside-only'});
  const w = dom.window;
  w.TextEncoder = TextEncoder;
  w.confirm = () => true;
  w.requestAnimationFrame = callback => callback(0);
  w.HTMLElement.prototype.scrollIntoView = () => {};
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

// 展开只影响标题下方，空选择和已选中但无匹配脚本是两种不同状态。
test('运行详情就地选页，收起保留选择，目标关闭后清空回执和网页操作', async t => {
  const {dom, state} = await manager('zh-CN', false, '');
  t.after(() => dom.window.close());
  const el = id => dom.window.document.getElementById(id);
  const panel = el('runtime-panel');
  const summary = panel.querySelector('summary');
  const tabs = el('tabs');
  const select = value => {
    tabs.value = value;
    tabs.dispatchEvent(new dom.window.Event('change'));
  };
  assert.equal(panel.open, false);
  summary.click();
  assert.equal(panel.open, true);
  assert.ok(panel.contains(tabs));
  assert.equal(el('target-panel').hidden, false);
  assert.equal(el('runtime').textContent, '');
  assert.equal(el('scope').textContent, '');
  assert.equal(el('runtime-results').hidden, true);
  assert.equal(el('recovery-actions').hidden, true);
  select('first');
  assert.match(el('runtime').textContent, /没有适用脚本/);
  assert.equal(el('runtime-results').hidden, false);
  select('second');
  summary.click();
  assert.equal(panel.open, false);
  summary.click();
  assert.equal(tabs.value, 'second');
  assert.match(el('runtime').textContent, /试运行 · 已执行/);
  assert.equal(el('recovery-scope').textContent, 'https://second.test/');
  state.tabs = [];
  await el('refresh').onclick();
  assert.equal(tabs.value, '');
  assert.match(el('scope').textContent, /另一个标签/);
  assert.equal(el('runtime').textContent, '');
  assert.equal(el('runtime-results').hidden, true);
  assert.equal(el('recovery-actions').hidden, true);
  assert.equal(el('notice').textContent, '');
  dom.window.sendWithPromise = async () => { throw Error('刷新失败'); };
  await el('refresh').onclick();
  assert.equal(el('target-status').textContent, '刷新失败');
  assert.equal(el('notice').textContent, '');
});

// 试运行和恢复操作共用同一目标。清空后刷新不能再次自动选中深链接里的网页。
test('编辑器返回列表后选择器归位，恢复操作可定位到未选择的网页控件', async t => {
  const {dom, requests} = await manager();
  t.after(() => dom.window.close());
  const doc = dom.window.document;
  const el = id => doc.getElementById(id);
  const tabs = el('tabs');
  assert.ok(el('editor').contains(tabs));
  tabs.value = '';
  tabs.dispatchEvent(new dom.window.Event('change'));
  await el('refresh').onclick();
  await el('trial').onclick();
  assert.equal(doc.activeElement, tabs);
  assert.equal(tabs.value, '');
  assert.ok(!requests.some(r => r.op === 'trial'));
  await el('back-list').onclick();
  assert.ok(el('runtime-panel').contains(tabs));
  assert.equal(el('runtime-panel').open, false);
  el('recover').closest('details').open = true;
  await el('choose-recovery-target').onclick();
  assert.equal(el('runtime-panel').open, true);
  assert.equal(doc.activeElement, tabs);
  assert.ok(!requests.some(r => r.op === 'recover'));
  tabs.value = 'first';
  tabs.dispatchEvent(new dom.window.Event('change'));
  assert.equal(el('recovery-actions').hidden, false);
  await el('recover').onclick();
  assert.equal(requests.find(r => r.op === 'recover').document, 'old');
});

// 导入和两个编写入口共用原生按钮，隐藏的文件选择器不能多占一个键盘焦点。
test('导入按钮同步打开文件选择器，取消后可再次打开并保留当前列表', async t => {
  const {dom, requests} = await manager('zh-CN', false, '');
  t.after(() => dom.window.close());
  const doc = dom.window.document;
  const picker = doc.getElementById('import');
  const trigger = doc.getElementById('import-script');
  const actions = doc.querySelectorAll('#manager .settings-actions > button');
  assert.deepEqual([...actions].map(button => button.id), ['new', 'new-ai', 'import-script']);
  assert.equal(picker.hidden, true);
  assert.equal(picker.type, 'file');
  let opened = 0;
  picker.addEventListener('click', event => {
    event.preventDefault();
    opened++;
  });
  trigger.focus();
  trigger.click();
  assert.equal(opened, 1);
  picker.dispatchEvent(new dom.window.Event('cancel'));
  trigger.click();
  assert.equal(opened, 2);
  assert.equal(doc.activeElement, trigger);
  assert.equal(doc.getElementById('manager').hidden, false);
  assert.deepEqual(requests.map(request => request.op), ['state']);
});

// 次要命令由原生浮层承载，回退以存储实际返回的历史为准，不能仅依赖修订号。
test('更多操作仅在有历史时允许回退，点击命令收起浮层并提交当前版本', async t => {
  const {dom, state, requests} = await manager();
  t.after(() => dom.window.close());
  const doc = dom.window.document;
  const el = id => doc.getElementById(id);
  const menu = el('script-actions');
  assert.equal(el('script-more').getAttribute('popovertarget'), menu.id);
  assert.equal(menu.getAttribute('popover'), 'auto');
  assert.ok(menu.contains(el('export')));
  assert.ok(menu.contains(el('rollback')));
  assert.equal(el('rollback').disabled, true);
  let closed = false;
  menu.hidePopover = () => { closed = true; };
  el('rollback').click();
  assert.equal(closed, false);
  assert.ok(!requests.some(r => r.op === 'script-rollback'));

  await el('back-list').onclick();
  state.scripts[0].history = [{source: state.scripts[0].source}];
  state.scripts[0].revision = 2;
  doc.querySelector('#scripts button').click();
  assert.equal(el('rollback').disabled, false);
  el('rollback').click();
  assert.equal(closed, true);
  await new Promise(resolve => setImmediate(resolve));
  const rollback = requests.find(r => r.op === 'script-rollback');
  assert.equal(rollback.id, 'script-1');
  assert.equal(rollback.revision, 2);
  await el('back-list').onclick();
  await el('new').onclick();
  assert.equal(el('rollback').disabled, true);
  assert.equal(el('export').disabled, false);
});

test('盾牌新建与 AI 编写都保留当前标签，打开时仅获取状态', async t => {
  for (const writer of [false, true]) {
    const {dom, requests} = await manager('zh-CN', false, writer ? 'new&writer=ai' : 'new');
    t.after(() => dom.window.close());
    const doc = dom.window.document;
    assert.equal(doc.getElementById('editor').hidden, false);
    assert.equal(doc.getElementById('ai-editor').open, writer);
    if (writer) assert.equal(doc.activeElement.id, 'goal');
    assert.equal(doc.getElementById('tabs').value, 'second');
    assert.match(doc.getElementById('source').value, /second\.test/);
    assert.deepEqual(requests.map(request => request.op), ['state']);
  }
});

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

test('脚本需求变更后丢弃晚到草稿，显式生成后可以回退且不会启用', async t => {
  const {dom, requests, state} = await manager('zh-CN', false, 'new&writer=ai');
  t.after(() => dom.window.close());
  const w = dom.window;
  const el = id => w.document.getElementById(id);
  const original = el('source').value;
  const proposal = original + '\n// <img src=x onerror=alert(1)>';
  state.model = 'local-fixture';
  state.destination = 'https://fixture.invalid';
  const pending = Promise.withResolvers();
  w.sendWithPromise = async (_, request) => {
    requests.push(structuredClone(request));
    return pending.promise;
  };
  el('goal').value = '标注页面';
  const run = el('generate').onclick();
  el('goal').value = '只标注标题';
  pending.resolve({output: proposal});
  await run;
  assert.equal(el('source').value, original);
  await el('generate').onclick();
  const review = w.document.querySelector('.script-review');
  assert.equal(review.hidden, false);
  assert.match(review.textContent, /onerror/);
  assert.equal(review.querySelector('img'), null);
  review.querySelector('button').click();
  assert.equal(el('source').value, original);
  assert.equal(review.hidden, true);
  assert.deepEqual(requests.map(r => r.op), ['state', 'model', 'model']);
});

test('Markdown 的来源、复制和图片授权跟随界面语言，原文保持不变', t => {
  const dom = viewer();
  t.after(() => dom.window.close());
  const w = dom.window;
  const doc = w.document;
  const text = '# 本地导入 · 只读\n\n    代码块\n';
  w.AegisMarkdown.configure({locale: 'en-US'});
  w.AegisMarkdown.load({title: '例子.md', text, baseURL: ''});
  assert.equal(doc.getElementById('origin').textContent, 'Local import · read only');
  assert.equal(doc.getElementById('title').textContent, '例子.md');
  assert.equal(doc.querySelector('.code-copy').textContent, 'Copy');
  assert.equal(w.AegisMarkdown.text(), text);
  assert.match(doc.getElementById('remote-images').textContent, /load/i);
  w.AegisMarkdown.configure({locale: 'zh-Hant'});
  assert.equal(doc.getElementById('title').textContent, '例子.md');
  assert.equal(doc.getElementById('origin').textContent, '本地導入 · 唯讀');
  assert.equal(doc.querySelector('.code-copy').textContent, '複製');
});

test('新脚本模板和模型失败提示跟随界面语言，自动网址仅包含来源', async t => {
  const raw = 'https://user:pass@second.test:8443/private/hidden?token=url-secret#url-frag';
  const origin = 'https://second.test:8443';
  const detail = 'model request failed (HTTP 400)';
  for (const [locale, name, failure] of [
    ['en-US', 'My site enhancement', 'The model returned no usable result: '],
    ['zh-TW', '我的網頁增強', '模型未傳回可用結果：'],
    ['zh-CN', '我的网页增强', '模型未返回可用结果：'],
  ]) {
    const {dom, state} = await manager(locale, false, 'new&writer=ai');
    const w = dom.window;
    t.after(() => w.close());
    const el = id => w.document.getElementById(id);
    assert.ok(el('source').value.includes('// @name ' + name + '\n'));
    const source = el('source').value.replace('https://second.test/*', 'https://second.test/articles/*') +
        '\n// 保留用户源码和示例参数 ?q=original';
    const goal = '用户指令包含 https://other.test/selected?keep=1';
    el('source').value = source;
    el('goal').value = goal;
    state.tabs[1].url = raw;
    state.model = 'fixture';
    state.destination = 'https://fixture.invalid';
    let confirmation, sent;
    w.confirm = text => { confirmation = text; return true; };
    w.sendWithPromise = async (_, request) => {
      if (request.op === 'read-page') {
        return {result: {result: {value: {url: raw, title: '本地合成标题', structure: []}}}};
      }
      sent = request;
      return {error: '模型未返回可用结果：' + detail};
    };
    await el('context').onclick();
    const preview = el('context-preview').textContent;
    assert.equal(JSON.parse(preview).url, origin);
    await el('generate').onclick();
    assert.equal(el('notice').textContent, failure + detail);
    assert.equal(sent.op, 'model');
    assert.equal(sent.url, raw, '浏览器仍用全地址核对当前标签、导航与权限');
    const input = JSON.parse(sent.input.split('\n').at(-1));
    assert.equal(input.address, origin);
    assert.equal(input.goal, goal);
    assert.equal(input.source, source);
    assert.ok(input.error.endsWith(preview));
    for (const value of [preview, confirmation, sent.input]) {
      assert.ok(value.includes(origin));
      assert.doesNotMatch(value, /user:pass|private\/hidden|url-secret|url-frag/);
    }
    const core = w.AegisEnhancementsCore;
    assert.equal(core.scriptOrigin('http://[::1]:8080/page'), 'http://[::1]:8080');
    for (const url of ['file:///tmp/test', 'chrome://settings', 'data:text/plain,test', 'invalid']) {
      assert.equal(core.scriptOrigin(url), '');
    }
    const direct = JSON.parse(core.prompt(goal, raw, 'local', source).split('\n').at(-1));
    assert.equal(direct.address, origin);
    assert.equal(direct.source, source);
  }
});

test('页面结构不自动附加完整地址，Markdown 仍可解析相对路径', () => {
  const helper = read('../../aegis/enhancements/enhancement_tab_helper.cc');
  assert.match(helper, /url:location\.origin,title:document\.title,structure:/);
  assert.doesNotMatch(helper, /url:location\.href,title:document\.title,structure:/);
  assert.match(helper, /baseURL: location\.href/);
});

test('仅翻译内置提示，动态权限名和脚本自身的输出保持不变', async t => {
  const {dom} = await manager('en-US');
  t.after(() => dom.window.close());
  const {errorText} = dom.window.AegisI18n;
  assert.equal(errorText('不支持的权限：自定义 API'), 'Unsupported permission: 自定义 API');
  assert.equal(errorText('脚本输出：不支持的权限：测试'), '脚本输出：不支持的权限：测试');
  assert.equal(errorText('HTTP 502'), 'HTTP 502');
});

test('试运行拒绝元数据缺失的脚本，错误按界面语言展示且不得执行', async t => {
  const {dom, requests} = await manager('en-US');
  t.after(() => dom.window.close());
  const doc = dom.window.document;
  doc.getElementById('source').value = '// 用户原始内容';
  await doc.getElementById('trial').onclick();
  assert.equal(doc.getElementById('notice').textContent,
      'Add complete UserScript metadata at the beginning of the script.');
  assert.deepEqual(requests.map(r => r.op), ['state']);
});
