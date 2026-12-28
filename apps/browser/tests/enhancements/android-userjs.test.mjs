// Copyright 2026 GCSA
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {patchedResources} from './patch-resources.mjs';
import {JSDOM} from 'jsdom';

const read = path => readFileSync(new URL('../../' + path, import.meta.url), 'utf8');
const dir = 'patches-android/';
const filename = read(dir + 'series').split('\n').find(name => name.endsWith('-android-userjs.patch'));
const patch = read(dir + filename);
// 使用 Android 实际交付的新增文件，防止只测试了桌面副本。
const current = patchedResources('patches-android', [
  'chrome/browser/resources/aegis/enhancements_shared/i18n.js',
  'chrome/browser/resources/aegis/enhancements_shared/core.js',
  'chrome/browser/resources/aegis/enhancements.js',
  'chrome/browser/resources/aegis/enhancements.html',
  'chrome/browser/resources/aegis/enhancements_shared/site_rules.js',
  'chrome/browser/ui/webui/aegis/aegis_enhancement_handler.cc',
  'chrome/browser/aegis/enhancements/enhancement_tab_helper.cc',
], '-android-userjs.patch');
function added(path) {
  if (current.has(path)) return current.get(path);
  const block = patch.split('diff --git a/' + path + ' b/' + path + '\n')[1]?.split('\ndiff --git ')[0];
  assert.match(block, /^new file mode /);
  return block.split('\n').filter(line => line.startsWith('+') && !line.startsWith('+++ b/'))
      .map(line => line.slice(1)).join('\n') + '\n';
}
const web = 'chrome/browser/resources/aegis/';
const native = 'chrome/browser/aegis/enhancements/';
const script = added(web + 'enhancements.js');
const html = added(web + 'enhancements.html');

test('Android 使用桌面同版授权存储、匹配规则、语法分析器及隔离运行时', () => {
  for (const path of [native + 'enhancement_store.cc', native + 'enhancement_store.h',
    ...['core.js', 'script_runtime.js', 'tests/matching-vectors.json', 'vendor/acorn.js'].map(name => web + 'enhancements_shared/' + name)]) {
    assert.equal(added(path).trimEnd(), read('overlay/' + path).trimEnd(), path);
  }
  const handler = added('chrome/browser/ui/webui/aegis/aegis_enhancement_handler.cc');
  assert.ok(handler.includes('url != GURL("chrome://aegis/enhancements.html")'));
  assert.ok(handler.includes('EnhancementTabHelper::Find('));
  assert.ok(handler.includes('result.Remove("values")'));
  assert.ok(handler.includes('r.FindBool("confirmed") != true'));
  assert.ok(handler.includes('GetPendingEntry()'));
  assert.ok(patch.includes('getTabCreator(tab.isIncognito())'));
  assert.ok(patch.includes('EnhancementTabHelper::CreateForWebContents'));
});

async function manager(t, source = 22, locale = 'zh-CN') {
  const dom = new JSDOM(html, {url: 'https://settings.invalid/#source=' + source, runScripts: 'outside-only'});
  const w = dom.window;
  t.after(() => w.close());
  w.TextEncoder = TextEncoder;
  w.TextDecoder = TextDecoder;
  w.loadTimeData = {getString: () => locale};
  w.confirm = () => assert.fail('设置页不能依赖浏览器确认框');
  w.scrollTo = () => {};
  for (const file of ['i18n.js', 'core.js', 'vendor/acorn.js']) {
    w.eval(added(web + 'enhancements_shared/' + file));
  }
  const core = w.AegisEnhancementsCore;
  const state = {aiEnabled: true, model: 'fixture', destination: 'http://127.0.0.1:8081', sites: [], scripts: [],
    tabs: [{id: 'aa', androidId: 11, url: 'https://first.test/', document: 'old'},
      {id: 'bb', androidId: 22, url: 'https://second.test/', document: 'new'}]};
  const requests = [];
  const mock = {reply: () => state, choose: () => true};
  // jsdom 缺少模态关闭行为。只补浏览器方法，选择和取消都点击实际生成的按钮。
  w.HTMLDialogElement.prototype.showModal = function() {
    this.open = true;
    const answer = mock.choose(this.querySelector('p').textContent);
    if (answer !== undefined) this.querySelectorAll('button')[answer ? 1 : 0].click();
  };
  w.HTMLDialogElement.prototype.close = function(value = '') {
    if (!this.open) return;
    this.returnValue = value;
    this.open = false;
    this.dispatchEvent(new w.Event('close'));
  };
  w.sendWithPromise = async (name, data) => {
    assert.equal(name, 'aegisEnhancements');
    requests.push(data);
    return mock.reply(data);
  };
  const code = script.replace(/^import .*;\r?\n/gm, '').replace('export async function', 'async function');
  await w.eval(code);
  const el = id => w.document.getElementById(id);
  const click = id => el(id).onclick();
  return {el, click, w, requests, mock, state, core};
}

test('标签编号绑定来源，不默选无关页面，不自动提交或执行脚本', async t => {
  const {el, requests, click} = await manager(t);
  assert.equal(el('tabs').value, 'bb');
  await click('new-ai');
  assert.equal(el('ai-editor').open, true);
  assert.match(el('source').value, /second\.test/);
  assert.deepEqual(requests.map(x => x.op), ['state', 'prepare']);
  const absent = await manager(t, 77);
  assert.equal(absent.el('tabs').value, '');
  assert.deepEqual(absent.requests.map(x => x.op), ['state']);
});

test('AI 编写只在确认后发送选定页面和草稿，结构另行预览，结果要手动保存', async t => {
  const {el, click, mock, requests, state, core} = await manager(t);
  await click('new-ai');
  el('goal').value = '将标题改为蓝色';
  mock.choose = () => false;
  await click('generate');
  assert.equal(requests.some(r => r.op === 'model'), false);
  const generated = core.template(state.tabs[1].url) + '\n// 已生成';
  mock.choose = () => true;
  mock.reply = r => r.op === 'read-page' ? {result: {result: {value: {title: '页面结构样本'}}}} : {output: generated};
  await click('context');
  await click('generate');
  const sent = requests.at(-1);
  assert.equal(sent.op, 'model');
  assert.equal(sent.confirmed, true);
  assert.equal(sent.tab, 'bb');
  assert.equal(sent.document, 'new');
  assert.match(sent.input, /页面结构样本/);
  assert.match(sent.input, /Aegis Android/);
  assert.equal(el('source').value, generated);
  assert.equal(requests.some(r => r.op === 'trial' || r.op.startsWith('script-')), false);
});

test('保存时同网址重载，试运行不得落到新文档', async t => {
  const {click, el, core, state, mock, requests} = await manager(t);
  await click('new');
  mock.reply = r => {
    if (r.op === 'script-save') {
      state.scripts = [{...r, id: 'id', revision: 1, enabled: false, metadata: core.parse(r.source)}];
      state.tabs[1] = {...state.tabs[1], document: 'reloaded'};
    }
    return state;
  };
  await click('trial');
  assert.equal(requests.some(r => r.op === 'script-save'), true);
  assert.equal(requests.some(r => r.op === 'trial'), false);
  assert.match(el('notice').textContent, /目标网页已变化/);
});

test('无效脚本和取消授权均不启用，回退保持草稿状态', async t => {
  const {click, requests, el, core, state, mock} = await manager(t);
  await click('new');
  const initial = el('source').value;
  el('source').value = initial + '\n(';
  await click('save');
  assert.equal(requests.some(r => r.op === 'script-save'), false);
  el('source').value = initial;
  mock.reply = r => {
    if (r.op === 'script-save') state.scripts = [{...r, id: 'saved', revision: 1, metadata: core.parse(initial)}];
    if (r.op === 'script-rollback') state.scripts[0].source = initial + '\n// 已回退';
    return state;
  };
  mock.choose = () => false;
  await click('enable-reviewed');
  assert.equal(requests.some(r => r.op === 'script-enable'), false);
  await click('rollback');
  assert.equal(requests.find(r => r.op === 'script-rollback')?.id, 'saved');
  assert.match(el('source').value, /已回退/);
});

test('导入只进入草稿，导出保留 UTF-8 源码，拒绝超限文件', async t => {
  const {el, w, click, core, state, requests} = await manager(t);
  const source = core.template(state.tabs[1].url) + '\n// 中文';
  const bytes = new TextEncoder().encode(source);
  const file = {size: bytes.length, arrayBuffer: async () => bytes.buffer};
  Object.defineProperty(el('import'), 'files', {value: [file]});
  await el('import').onchange();
  assert.equal(el('source').value, source);
  assert.equal(el('editor').hidden, false);
  let saved, name;
  w.Blob = Blob;
  w.URL.createObjectURL = blob => {saved = blob; return 'blob:qa';};
  w.URL.revokeObjectURL = () => {};
  w.HTMLAnchorElement.prototype.click = function() { name = this.download; };
  await click('export');
  assert.equal(await saved.text(), source);
  assert.match(name, /\.user\.js$/);
  file.size = 65537;
  await el('import').onchange();
  assert.match(el('notice').textContent, /64 KiB/);
  assert.deepEqual(requests.map(r => r.op), ['state', 'prepare']);
});

test('正式授权、按站暂停和恢复、菜单命令与全停恢复均使用选定的脚本和网页', async t => {
  const {el, click, core, state, requests, mock} = await manager(t);
  const source = core.template(state.tabs[1].url);
  const record = {source, id: 'saved', revision: 1, world: 'isolated', allFrames: false,
    metadata: core.parse(source), enabled: false, disabledOrigins: []};
  state.scripts.push(record);
  mock.reply = r => {
    if (r.op === 'script-enable') record.enabled = r.enabled;
    if (r.op === 'script-site') record.disabledOrigins = r.enabled ? [] : [r.origin];
    if (r.op === 'script-enable' || r.op === 'script-site') record.revision++;
    return state;
  };
  await click('refresh');
  const toggle = el('scripts').querySelector('input');
  toggle.checked = true;
  await toggle.onchange();
  assert.equal(record.enabled, true);
  const command = label => Array.from(el('runtime').querySelectorAll('button'))
      .find(button => button.textContent === label).onclick();
  await command('暂停本站');
  assert.deepEqual(record.disabledOrigins, ['https://second.test']);
  state.tabs[1].menus = [{id: 'item', label: 'QA', script: record.id}];
  await command('恢复本站');
  assert.deepEqual(record.disabledOrigins, []);
  await command('QA');
  const menu = requests.at(-1);
  assert.deepEqual([menu.op, menu.id, menu.tab, menu.document], ['menu', 'item', 'bb', 'new']);
  mock.choose = () => false;
  await click('recover');
  assert.ok(!requests.some(r => r.op === 'recover'));
  mock.choose = () => true;
  await click('recover');
  assert.equal(requests.find(r => r.op === 'recover').tab, 'bb');
  assert.deepEqual(requests.slice(-2).map(r => r.op), ['recover', 'state']);
  assert.match(el('notice').textContent, /已停用/);
});

test('脚本确认默认取消，等待期间只允许一个弹窗，草稿变化或离开页面均不发送', async t => {
  const {w, el, click, requests, mock} = await manager(t, 22, 'en-US');
  await click('new-ai');
  el('goal').value = 'QA';
  mock.choose = () => undefined;
  const pending = click('generate');
  const dialog = el('script-confirm');
  assert.ok(dialog.open);
  assert.equal(dialog.querySelector('button[autofocus]').textContent, 'Cancel');
  assert.equal(dialog.getAttribute('aria-describedby'), 'script-confirm-detail');
  await click('recover');
  assert.equal(w.document.querySelectorAll('dialog').length, 1);
  el('source').value += '\n// 已修改';
  dialog.querySelector('.primary').click();
  await pending;
  assert.equal(el('script-confirm'), null);
  const leaving = click('generate');
  assert.ok(el('script-confirm').open);
  w.dispatchEvent(new w.Event('pagehide'));
  await leaving;
  assert.equal(el('script-confirm'), null);
  assert.deepEqual(requests.map(r => r.op), ['state', 'prepare']);
});

test('删除脚本先显示名称，取消保留草稿，同一次操作只提交一个原始版本', async t => {
  const {el, click, core, requests, state, mock} = await manager(t, 22, 'en-US');
  const source = core.template(state.tabs[1].url);
  const name = '<img src=x> ' + 'long-name'.repeat(15);
  state.scripts.push({source, id: 'draft', revision: 7, world: 'isolated', allFrames: false,
    metadata: {...core.parse(source), name}, enabled: false, disabledOrigins: []});
  await click('refresh');
  const button = [...el('scripts').querySelectorAll('button')].find(b => b.textContent === 'Delete');
  mock.choose = () => undefined;
  const cancel = button.onclick();
  assert.ok(el('script-confirm-detail').textContent.includes(name));
  assert.equal(el('script-confirm').querySelector('img'), null);
  el('script-confirm').querySelector('button[autofocus]').click();
  await cancel;
  assert.ok(!requests.some(r => r.op === 'script-remove'));
  const accepted = button.onclick();
  await button.onclick();
  el('script-confirm').querySelector('.primary').click();
  await accepted;
  const deletions = requests.filter(r => r.op === 'script-remove');
  assert.equal(deletions.length, 1);
  assert.equal(deletions[0].id, 'draft');
  assert.equal(deletions[0].revision, 7);
});

test('关闭隐私 AI 时不发送请求，重新配置后取消生成不会覆盖正在编辑的内容', async t => {
  const {el, click, mock, state, requests} = await manager(t);
  state.tabs[1].url = 'https://second.test:8443/private/doc?code=restricted#section';
  await click('new-ai');
  el('goal').value = '改颜色';
  state.aiEnabled = false;
  await click('generate');
  assert.ok(!requests.some(r => r.op === 'model'));
  assert.match(el('notice').textContent, /开启隐私 AI/);
  state.aiEnabled = true;
  let done;
  mock.reply = r => r.op === 'model' ? new Promise(resolve => {done = resolve;}) : state;
  let prompt;
  mock.choose = message => {prompt = message; return true;};
  const generating = click('generate');
  await new Promise(resolve => setImmediate(resolve));
  const origin = new URL(state.tabs[1].url).origin;
  assert.equal(prompt.split('\n').at(-1), '随请求发送的网站来源：' + origin);
  assert.doesNotMatch(prompt, /\/private\/doc|code=restricted|#section/);
  const pending = requests.at(-1);
  assert.equal(pending.op, 'model');
  assert.equal(pending.url, state.tabs[1].url);
  assert.equal(JSON.parse(pending.input.split('\n').at(-1)).address, origin);
  assert.doesNotMatch(pending.input, /\/private\/doc|code=restricted|#section/);
  await click('cancel');
  el('source').value = '继续编辑';
  done({output: '旧请求'});
  await generating;
  assert.equal(el('source').value, '继续编辑');
  assert.equal(el('generate').disabled, false);
});

test('试运行携带已保存版本，旧管理器不能试运行另一处刚改过的版本', async t => {
  const {el, click, core, state, requests, mock} = await manager(t);
  await click('new');
  mock.reply = r => {
    if (r.op === 'script-save') state.scripts = [{...r, id: 'save-id', revision: 3, metadata: core.parse(r.source)}];
    if (r.op === 'trial') return {error: '脚本版本已经变化，请刷新管理器。'};
    return state;
  };
  await click('trial');
  assert.equal(requests.find(r => r.op === 'trial').revision, 3);
  assert.match(el('notice').textContent, /脚本版本已经变化/);
  const handler = added('chrome/browser/ui/webui/aegis/aegis_enhancement_handler.cc');
  assert.match(handler, /script->FindInt\("revision"\) != r.FindInt\("revision"\)/);
  assert.ok(handler.includes('!core->IsPrivacyAiEnabled()'));
  assert.match(patch, /link\.href = group\.id === 'userjs' \? 'enhancements\.html'/);
});

test('模型返回未支持权限时清空旧权限摘要，并以当前界面语言报错', async t => {
  const {el, click, requests} = await manager(t, 22, 'en-US');
  await click('new');
  await click('check');
  assert.match(el('permissions').textContent, /GM_addStyle/);
  el('source').value = el('source').value.replace('GM_addStyle', 'GM_setValue');
  await click('save');
  assert.equal(el('permissions').textContent, '');
  assert.match(el('notice').textContent, /Unsupported grant: GM_setValue/);
  assert.ok(!requests.some(r => r.op === 'script-save'));
});

test('网站规则继承、本站停用、编辑和删除携带保存时的基线', async t => {
  const {el, click, requests, state, mock, core} = await manager(t);
  const origin = 'https://second.test';
  el('rule-subdomains').checked = el('rule-copy').checked = true;
  mock.reply = r => {
    if (r.op === 'site-save') state.sites = [r.rule];
    if (r.op === 'site-remove') state.sites = [];
    return state;
  };
  await click('rule-save');
  const saved = requests.find(r => r.op === 'site-save');
  assert.equal(saved.expected, null);
  assert.equal(saved.rule.origin, origin);
  assert.equal(core.siteRule(state.sites, 'https://child.second.test/').copy, true);
  assert.equal(core.siteRule(state.sites, 'https://notsecond.test/'), null);
  assert.equal(core.siteRule(state.sites, 'http://child.second.test/'), null);
  el('rule-disabled').checked = true;
  await click('rule-save');
  assert.deepEqual(requests.at(-1).expected, saved.rule);
  assert.equal(state.sites[0].disabled, true);
  await el('rule-list').querySelector('button:last-child').onclick();
  assert.equal(requests.at(-1).op, 'site-remove');
  assert.equal(requests.at(-1).expected.disabled, true);
  assert.equal(state.sites.length, 0);
});

test('Android 仅在独立环境恢复用户选择的菜单和复制行为', t => {
  const dom = new JSDOM('<p>正文</p>', {runScripts: 'outside-only'});
  t.after(() => dom.window.close());
  const w = dom.window;
  w.eval(added(web + 'enhancements_shared/site_rules.js'));
  w.AegisInstallSiteRules({copy: true, menu: false});
  const p = w.document.querySelector('p');
  for (const type of ['copy', 'contextmenu']) p.addEventListener(type, e => e.preventDefault());
  assert.equal(p.dispatchEvent(new w.Event('copy', {cancelable: true})), true);
  assert.equal(p.dispatchEvent(new w.Event('contextmenu', {cancelable: true})), false);
  assert.match(added(native + 'enhancement_tab_helper.cc'), /"worldName", "aegis_site_rules"/);
});

test('Android 盾牌直达当前标签的 AI 草稿，取消后忽略迟到结果，预览只显示文本', async t => {
  const {el, click, mock, requests, w} = await manager(t, '22&draft=1');
  assert.equal(el('ai-editor').open, true);
  assert.equal(w.document.activeElement, el('goal'));
  assert.equal(el('tabs').value, 'bb');
  assert.equal(el('cancel').hidden, true);
  assert.deepEqual(requests.map(r => r.op), ['state', 'prepare']);
  const initial = el('source').value;
  el('goal').value = '测试需求';
  let complete;
  mock.reply = r => r.op === 'model' ? new Promise(resolve => { complete = resolve; }) : {};
  const request = click('generate');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(el('cancel').hidden, false);
  await click('cancel');
  complete({output: '// 迟到结果'});
  await request;
  assert.equal(el('cancel').hidden, true);
  assert.equal(el('source').value, initial);
  el('source').value += '\n// <img src=x onerror=bad()>';
  el('source').dispatchEvent(new w.Event('input'));
  assert.equal(el('script-diff').hidden, false);
  assert.match(el('script-diff').textContent, /<img src=x/);
  assert.equal(el('script-diff').querySelector('img'), null);
});

test('Android 脚本只调整执行范围也要显示权限差异，恢复原范围后收起', async t => {
  const {click, el, requests, w} = await manager(t);
  await click('new');
  assert.equal(el('script-diff').hidden, true);
  el('frames').checked = true;
  el('frames').dispatchEvent(new w.Event('change'));
  assert.match(el('script-diff').textContent, /范围和权限变更/);
  assert.match(el('script-diff').textContent, /子框架/);
  el('frames').checked = false;
  el('frames').dispatchEvent(new w.Event('change'));
  assert.equal(el('script-diff').hidden, true);
  assert.deepEqual(requests.map(r => r.op), ['state', 'prepare']);
});

test('Android 脚本草稿的确认框与模型只使用网站来源，完整 URL 留在本机校验', async t => {
  const {el, click, mock, requests, state, core} = await manager(t, 22, 'en-US');
  const address = 'https://member:pass@second.test:8443/private/path?token=hidden#part';
  const origin = 'https://second.test:8443';
  state.tabs[1].url = address;
  await click('new-ai');
  assert.match(el('source').value, /@name My site enhancement/);
  const source = el('source').value + '\n// 用户脚本的地址 https://example.org/path?x=keep';
  el('source').value = source;
  el('goal').value = '保留 &x=1';
  mock.reply = req => req.op === 'read-page' ?
    {result: {result: {value: {url: address, title: '页面标题'}}}} : {output: source};
  await click('context');
  let notice;
  mock.choose = message => { notice = message; return true; };
  await click('generate');
  const sent = requests.at(-1);
  assert.equal(sent.op, 'model');
  assert.equal(sent.url, address);
  for (const text of [notice, sent.input, el('context-preview').textContent]) {
    assert.ok(text.includes(origin));
    assert.doesNotMatch(text, /member:pass|private\/path|token=hidden|#part/);
  }
  const input = JSON.parse(sent.input.split('\n').at(-1));
  assert.equal(input.address, origin);
  assert.equal(input.source, source);
  assert.equal(input.goal, '保留 &x=1');
  assert.match(input.error, /页面标题/);
  assert.equal(core.scriptOrigin('file:///private/index.html'), '');
  assert.equal(core.scriptOrigin('invalid'), '');
  assert.match(added(native + 'enhancement_tab_helper.cc'), /url:location\.origin,title:document\.title,structure:/);
});

test('Android 新模板和已知错误随界面语言切换，模型诊断和用户原稿保留', async t => {
  for (const [locale, title, prefix] of [
    ['en-US', 'My site enhancement', 'The model returned no usable result: '],
    ['zh-CN', '我的网页增强', '模型未返回可用结果：'],
    ['zh-MO', '我的網頁增強', '模型未傳回可用結果：'],
  ]) {
    const {el, click, mock} = await manager(t, 22, locale);
    await click('new-ai');
    const source = el('source').value;
    assert.ok(source.includes('@name ' + title));
    el('goal').value = '示例';
    mock.reply = () => ({error: '模型未返回可用结果：HTTP 409 · 诊断'});
    await click('generate');
    assert.equal(el('notice').textContent, prefix + 'HTTP 409 · 诊断');
    assert.equal(el('source').value, source);
  }
});
