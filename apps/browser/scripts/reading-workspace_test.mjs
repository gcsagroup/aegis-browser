// 在真实 DOM 中执行阅读模块，覆盖惰性文本、授权、搜索、保存冲突与编辑保留。
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {dirname, resolve} from 'node:path';
import vm from 'node:vm';
import {fileURLToPath} from 'node:url';
import {JSDOM} from 'jsdom';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const ts = createRequire(root + '/packages/core/package.json')('typescript');
const base = root + '/apps/browser/overlay/chrome/browser/resources/aegis_agent/';
const dom = new JSDOM(readFileSync(base + 'agent.html', 'utf8'));
const {document} = dom.window;
const code = ts.transpileModule(readFileSync(base + 'reading_workspace.ts', 'utf8'), {
  compilerOptions: {target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS},
}).outputText;
const exports = {};
const localCalls = [];
let localReply = {ready: false};
let onReady;
let researchManifest = {minim: {bundled: false}, phishlang: {bundled: false}};
let manifestAvailable = true;
const fetches = [];
class LocalAiClient {
  async run(request) { localCalls.push(request); if (localReply instanceof Error) throw localReply; return localReply; }
  cancel() {}
}
vm.runInNewContext(code, {exports, document, Error, URL, TextEncoder, window: dom.window,
  fetch: async url => {
    fetches.push(url);
    return {ok: manifestAvailable, json: async () => researchManifest};
  },
  require: name => name.includes('language_packs') ? {packText: zh => zh, LanguagePacks: class {
    constructor(root, callback) { onReady = callback; }
    fillDirections(select, text, selected) {
      for (const value of ['zh-en', 'fr-en']) { const option = document.createElement('option'); option.value = value; select.append(option); }
      if (selected) select.value = selected;
    }
    showRoute() {}
  }} : name.includes('local_ai_client') ? {LocalAiClient} : {loadTimeData: {getBoolean: () => false, getString: name => name}}});
const fixture = {id: 'a', url: 'https://fixture.invalid/article', title: '<img src=x onerror=alert(1)>',
  kind: 'web', page: 0, text: '原文与唯一关键词', note: '批注', quote: '原文', group: '项目甲',
  paragraphs: ['原文与唯一关键词'], translation: ['unique translation'], language: 'en', archived: false, created: '1'};
assert.equal(exports.matchesReading(fixture, 'UNIQUE TRANSLATION'), true);
assert.equal(exports.matchesReading(fixture, '唯一关键词'), true);
assert.equal(exports.matchesReading(fixture, '不存在'), false);
const warnings = (source, target) => Array.from(exports.translationWarnings(source, target));
assert.deepEqual(warnings('金额为人民币1,234.56元。', 'The amount is RMB 1,234.36.'), ['NumberWarning']);
assert.deepEqual(warnings('价格为85元。', 'The price is $85.'), ['UnitWarning']);
assert.deepEqual(warnings('Keep 12.5 MB.', '保留12.50 MB。'), []);
assert.deepEqual(warnings('2026-10-13: 30%', '2026年10月13日：30%'), []);
assert.deepEqual(warnings('The date is 03/04/2026.', '日期为03/04/2026。'), ['DateWarning']);
assert.deepEqual(warnings('The rate is 59.94 fps.', '速率为59.94帧率。'), ['UnitWarning']);
assert.deepEqual(warnings('100 MB/s', '100 Mb/s'), ['UnitWarning']);
assert.deepEqual(warnings('12 cm, 0.05 mm, 250 mL', '12厘米、0.05毫米、250毫升'), []);
assert.deepEqual(warnings('温度为−5°C。', 'The temperature is 5°C.'), ['NumberWarning']);
assert.deepEqual(warnings('Count: 2', 'Count: two'), ['NumberWarning'], '保守提示可以覆盖数字改写，不宣称一定误译');
assert.deepEqual(warnings('The amount is 999999999999999999.01.', '金额为999999999999999999.02。'), ['NumberWarning']);
assert.deepEqual(warnings('The file is not saved.', '文件尚未保存。'), []);
const calls = [];
let reply = {records: [fixture], revision: 'rev1', tabs: [{id: 7, title: fixture.title, url: fixture.url}]};
let error = '';
const proxy = {handler: {readingCommand: async request => {
  calls.push(JSON.parse(request));
  return {result: JSON.stringify(reply), error};
}}};
const workspace = new exports.ReadingWorkspace(proxy);
const el = id => document.getElementById('reading-' + id);
const event = (node, type) => node.dispatchEvent(new dom.window.Event(type));
const flush = () => new Promise(resolve => setImmediate(resolve));
// 清单使用索引签名；读取两个资源状态不下载资源，也不启动研究模型。
await flush();
for (const manifest of [
  {minim: {bundled: false}, phishlang: {bundled: false}},
  {minim: {bundled: false}, phishlang: {bundled: true}},
  {minim: {bundled: true}, phishlang: {bundled: false}},
  {},
]) {
  researchManifest = manifest;
  await workspace.describeExperiments();
  for (const name of ['minim', 'phishlang']) {
    assert.equal(el(name + '-resource').textContent.includes('当前版本未包含模型资源'),
        manifest[name]?.bundled === false);
    assert.equal(el(name + '-resource').textContent.includes('模型清单已载入'),
        manifest[name]?.bundled !== false);
  }
}
manifestAvailable = false;
await workspace.describeExperiments();
for (const name of ['minim', 'phishlang']) {
  assert.equal(el(name + '-resource').textContent, '无法读取资源状态，请重新打开本页。');
}
assert.ok(fetches.every(url => url === './local_ai/research_manifest.json'));
assert.equal(localCalls.length, 0);
manifestAvailable = true;
researchManifest = {minim: {bundled: false}, phishlang: {bundled: false}};
await workspace.describeExperiments();
// 实验分类独立展开时回读原开关，不依赖翻译卡片，也不启动本机模型。
reply.minimEnabled = true; reply.phishlangEnabled = false;
el('research-settings').open = true; event(el('research-settings'), 'toggle');
await flush();
assert.equal(calls.at(-1).op, 'list');
assert.equal(el('minim').checked, true);
assert.equal(el('phishlang').checked, false);
assert.equal(localCalls.length, 0);
reply.minimEnabled = false;
el('research-settings').open = false;
// 网页翻译只预选原标签，不凭地址触发提取、模型调用或其他标签的读取。
const beforeTranslation = calls.length;
await workspace.refresh(7);
assert.equal(el('tabs').querySelector('input').checked, true);
assert.equal(el('capture').disabled, false);
assert.match(el('status').textContent, /本机翻译/);
await workspace.refresh(42);
assert.equal(el('tabs').querySelector('input').checked, false);
assert.equal(el('capture').disabled, true);
assert.deepEqual(calls.slice(beforeTranslation).map(call => call.op), ['list', 'list']);
await workspace.refresh();
assert.equal(el('tabs').querySelector('img'), null);
assert.equal(el('tabs').querySelector('span').textContent.includes(fixture.title), true);
assert.equal(el('capture').disabled, true);
const checkbox = el('tabs').querySelector('input'); checkbox.checked = true; event(checkbox, 'change');
assert.equal(el('capture').disabled, false);
assert.equal(el('split').disabled, true);
el('group').value = '项目甲'; event(el('group'), 'input');
assert.equal(el('stash').disabled, false);
const details = el('records').querySelector('details'); details.open = true; event(details, 'toggle');
assert.equal(details.querySelector('mark').textContent, '原文');
assert.equal(details.querySelector('img'), null);
el('search').value = '不存在'; event(el('search'), 'input');
assert.equal(el('records').querySelectorAll('details').length, 0);
reply = {draft: {...fixture, translation: []}, canTranslate: true,
  destination: 'http://127.0.0.1:8000/v1', model: 'fixture-model'};
event(el('capture'), 'click'); await flush();
assert.equal(calls.at(-1).tab, 7);
const button = name => [...el('draft').querySelectorAll('button')].find(b => b.textContent === 'reading' + name);
assert.equal(button('Translate').disabled, true);
assert.equal(button('Analyze').disabled, true);
assert.equal(localCalls.length, 0, '默认关闭时不加载研究模型');
el('draft-note').value = '未保存的编辑'; el('draft-group').value = '草稿项目';
const consent = el('draft').querySelector('input[type=checkbox]');
consent.checked = true; event(consent, 'change');
assert.equal(button('Translate').disabled, false);
reply = {draft: fixture}; event(button('Translate'), 'click'); await flush();
assert.equal(calls.at(-1).destination, 'http://127.0.0.1:8000/v1');
assert.equal(calls.at(-1).model, 'fixture-model');
assert.equal(el('draft-note').value, '未保存的编辑');
assert.equal(el('draft-group').value, '草稿项目');
assert.equal(el('draft').querySelector('input[type=checkbox]').checked, false);
error = 'library_changed'; event(button('Save'), 'click'); await flush();
assert.equal(calls.at(-1).revision, 'rev1');
assert.equal(calls.at(-1).note, '未保存的编辑');
assert.equal(el('draft-note').value, '未保存的编辑');
assert.equal(el('status').textContent, 'readingChanged');
assert.equal(el('refresh').disabled, false);
error = ''; reply = {draft: fixture, canTranslate: false};
event(el('capture'), 'click'); await flush();
const prohibited = el('draft').querySelector('input[type=checkbox]');
prohibited.checked = true; event(prohibited, 'change');
assert.equal(button('Translate').disabled, true);
reply = {minimEnabled: true, phishlangEnabled: false};
el('minim').checked = true; event(el('minim'), 'change'); await flush();
assert.equal(calls.at(-1).op, 'research_settings');
assert.equal(calls.at(-1).minim, true);
assert.equal(button('Analyze').disabled, false);
assert.equal(localCalls.length, 0, '开启开关本身也不执行推理');
el('draft-note').value = '离线翻译前的批注';
const chosenDirection = el('draft').querySelector('.reading-local-controls select');
chosenDirection.value = 'fr-en'; event(chosenDirection, 'change');
localReply = Error('package_missing_or_corrupt');
event(button('LocalTranslate'), 'click'); await flush();
const warning = el('draft').querySelector('[data-missing-route]');
assert.equal(warning.textContent, 'readingPackMissing');
onReady(new Set(['en-zh']));
assert.notEqual(warning.textContent, '', '其他方向安装成功不能清除警告');
onReady(new Set(['fr-en']));
assert.equal(warning.textContent, '');
assert.equal(el('draft-note').value, '离线翻译前的批注');
event(button('LocalTranslate'), 'click'); await flush();
chosenDirection.value = 'zh-en'; event(chosenDirection, 'change');
assert.equal(warning.textContent, '', '切换方向不沿用上一方向的提醒');
chosenDirection.value = 'fr-en'; event(chosenDirection, 'change');
localReply = {translations: ['Offline translation'], language: 'en'};
reply = {draft: {...fixture, translation: ['Offline translation'], note: '离线翻译前的批注'}};
event(button('LocalTranslate'), 'click'); await flush(); await flush();
assert.equal(localCalls.at(-1).op, 'translate');
assert.equal(localCalls.at(-1).direction, 'fr-en');
assert.equal(calls.at(-1).op, 'translate_local');
assert.equal(calls.at(-1).draft, true);
assert.equal(calls.at(-1).note, '离线翻译前的批注');
assert.equal(el('draft-note').value, '离线翻译前的批注');
assert.equal(el('draft').querySelector('.reading-local-controls select').value, 'fr-en', '翻译回包重绘后保留用户选择的方向');
assert.equal(el('draft').querySelector('.reading-pairs').textContent.includes('Offline translation'), true);
assert.equal(localCalls.some(request => request.op === 'research'), false);
// 下载管理会刷新资料列表；已保存条目里尚未提交的批注不能因此丢失。
reply = {records: [fixture], minimEnabled: true, phishlangEnabled: false};
el('search').value = ''; event(el('search'), 'input');
await workspace.refresh();
let opened = el('records').querySelector('details'); opened.open = true; event(opened, 'toggle');
const editedNote = opened.querySelectorAll('textarea')[1];
editedNote.value = '下载语言包之前尚未保存的批注'; event(editedNote, 'input');
await workspace.refresh();
opened = el('records').querySelector('details');
assert.equal(opened.querySelectorAll('textarea')[1].value, '下载语言包之前尚未保存的批注');
el('search').value = '暂时隐藏条目'; event(el('search'), 'input');
el('search').value = ''; event(el('search'), 'input');
opened = el('records').querySelector('details'); opened.open = true; event(opened, 'toggle');
assert.equal(opened.querySelectorAll('textarea')[1].value, '下载语言包之前尚未保存的批注');
const saveRecord = () => [...opened.querySelectorAll('button')].find(b => b.textContent === 'readingSave');
error = 'library_changed'; event(saveRecord(), 'click'); await flush();
await workspace.refresh();
assert.equal(opened.querySelectorAll('textarea')[1].value, '下载语言包之前尚未保存的批注');
error = ''; reply = {records: [{...fixture, note: '下载语言包之前尚未保存的批注'}]};
event(saveRecord(), 'click'); await flush();
assert.equal(calls.at(-1).note, '下载语言包之前尚未保存的批注');
reply = {records: [{...fixture, note: '另一窗口后续更新'}]};
await workspace.refresh();
opened = el('records').querySelector('details');
assert.equal(opened.querySelectorAll('textarea')[1].value, '另一窗口后续更新', '保存成功后清除编辑副本，允许读取后续更新');
reply = {records: [{...fixture, paragraphs: ['费用为人民币1,234.56元。'],
  translation: ['The fee is $1,234.36.']}]};
await workspace.refresh();
opened = el('records').querySelector('details'); opened.open = true; event(opened, 'toggle');
assert.equal(opened.querySelectorAll('.reading-translation-warning').length, 2);
assert.ok(opened.textContent.includes('readingTranslationCaution'));
assert.ok(opened.textContent.includes('费用为人民币1,234.56元。'));
assert.ok(opened.textContent.includes('The fee is $1,234.36.'), '提示不得改写译文');
// 阅读器的语言包入口展开同页管理器，保留原文与批注，不触发下载。
let settingsOpened = 0;
const style = document.createElement('style');
style.textContent = readFileSync(base + 'agent.css', 'utf8');
document.head.append(style);
document.getElementById('aegis-settings-link').addEventListener('click', event => {
  event.preventDefault();
  settingsOpened++;
});
const managePacks = [...opened.querySelectorAll('button')]
    .find(button => button.textContent === 'readingManagePacks');
assert.ok(managePacks);
const callsBefore = calls.length;
const localCallsBefore = localCalls.length;
const noteBefore = opened.querySelectorAll('textarea')[1].value;
for (const standalone of [false, true]) {
  document.body.className = standalone ? 'central-settings reading-workspace-only' : 'central-settings';
  el('view').hidden = false;
  el('ai-settings').open = false;
  assert.equal(dom.window.getComputedStyle(el('ai-settings')).display, 'none');
  event(managePacks, 'click');
  assert.equal(settingsOpened, 0);
  assert.equal(el('ai-settings').open, true);
  assert.equal(dom.window.getComputedStyle(el('ai-settings')).display, 'block',
      `${standalone ? '独立工作区' : '侧栏'}的管理语言包入口必须可见`);
  assert.equal(opened.querySelectorAll('textarea')[1].value, noteBefore);
  if (!standalone) {
    el('view').hidden = true;
    assert.equal(dom.window.getComputedStyle(el('ai-settings')).display, 'none',
        '切回其他侧栏视图时不显示阅读设置');
  }
}
assert.equal(calls.length, callsBefore, '打开设置不修改资料或启动下载');
assert.equal(localCalls.length, localCallsBefore, '打开管理器不执行本机模型或下载');
// 网页翻译保留原文档。用户选择默认模型服务也需要确认每次发送。
dom.window.HTMLElement.prototype.scrollIntoView = () => {};
const pageCalls = [];
let preference = 'local';
let googleError = '';
let modelError = '';
let translated = false;
let pageChanged = false;
let aiBlocked;
const page = new exports.ReadingWorkspace({handler: {readingCommand: async wire => {
  const request = JSON.parse(wire.replace(/^page:/, ''));
  pageCalls.push(request);
  if (request.op === 'translate' && modelError) return {error: modelError};
  if (request.op === 'google' && googleError) return {error: googleError};
  if (request.op === 'page_method') preference = request.method || preference;
  else assert.ok(wire.startsWith('page:'));
  if (request.op === 'apply') translated = true;
  if (request.op === 'restore') translated = false;
  if (request.op === 'read') {
    if (pageChanged) return {error: 'tabs_changed'};
    assert.ok(translated);
    return {result: JSON.stringify({reading: [[fixture.title, fixture.translation[0]]]})};
  }
  return {result: JSON.stringify({method: preference, translated, draft: fixture,
    destination: 'http://127.0.0.1', model: 'fixture', aiBlocked, canTranslate: !aiBlocked})};
}}});
await page.initializePageMethod();
const pref = document.querySelector('select[aria-label="默认网页翻译方式"]');
assert.equal(pref.value, 'local');
const methods = ['local', 'model', 'google'];
assert.deepEqual(Array.from(pref.options, option => option.value), [...methods, 'ask']);
const chooseDefault = async method => {
  pref.value = method;
  event(pref, 'change');
  await flush();
  assert.equal(preference, method);
};
const panel = selector => document.querySelector('#page-translation ' + selector);
const action = text => [...document.querySelectorAll('#page-translation button')].find(b => b.textContent === text);
// 新用户只预选本机，缺包时保留管理入口，不下载也不转交在线服务。
const local = vm.runInNewContext(code + '\nlocalTranslation', {exports: {}, require: () => ({})});
const guidance = 'Ask at the entrance for an accessible route map.';
assert.equal(local('en-zh', guidance, '可访问的路线图'), '无障碍路线图');
assert.equal(local('en-zh', 'The museum has accessible exits.', '可进入的出口'), '无障碍出口');
for (const source of ['Files are accessible to visitors.', 'The museum has no accessible route map.',
                      'The network lists an accessible route map.', 'The museum route map is accessible online.']) {
  assert.equal(local('en-zh', source, '可访问的路线图'), '可访问的路线图');
}
assert.equal(local('fr-zh', guidance, '可访问的路线图'), '可访问的路线图');
const beforeDefault = localCalls.length;
await page.showPageTranslation(true);
assert.equal(panel('h2').textContent, '翻译网页');
assert.equal(panel('select').value, 'local');
assert.deepEqual(Array.from(panel('select').options, option => option.value), methods);
assert.equal(localCalls.length, beforeDefault);
localReply = new Error('package_missing_or_corrupt');
action('在原网页翻译').click();
await flush();
assert.equal(panel('[role="status"]').textContent, 'readingPackMissing');
assert.equal(panel('a').href, 'chrome://settings/aegisReading');
assert.equal(panel('a').hidden, false);
assert.deepEqual(localCalls.slice(beforeDefault).map(request => request.op), ['translate']);
assert.deepEqual(pageCalls.map(request => request.op), ['page_method', 'capture']);
panel('a').click();
await flush();
assert.deepEqual(pageCalls.at(-1), {op: 'open_tool', tool: 'packs', id: fixture.id});
// “每次询问”保留用户的选择，单次切换方式不会覆盖默认值。
await chooseDefault('ask');
await page.showPageTranslation(true);
assert.deepEqual(Array.from(panel('select').options, option => option.value), methods);
assert.equal(panel('select').selectedIndex, -1);
assert.equal(panel('[role="status"]').textContent, '请选择翻译方式');
assert.equal(action('在原网页翻译').disabled, true);
panel('select').value = 'local';
event(panel('select'), 'change');
assert.equal(action('在原网页翻译').disabled, false);
assert.equal(preference, 'ask');
await chooseDefault('model');
document.body.className = 'central-settings reading-workspace-only';
await page.showPageTranslation(true);
assert.equal(dom.window.getComputedStyle(document.getElementById('page-translation')).display,
    'block', '独立阅读侧栏应显示原网页翻译卡');
assert.equal(dom.window.getComputedStyle(document.getElementById('task-view')).display,
    'none', '显示翻译卡不能恢复旧任务面板');
assert.equal(panel('select').value, 'model');
assert.equal(action('确认发送并翻译').disabled, true);
const approve = panel('input[type="checkbox"]');
approve.click();
assert.equal(action('确认发送并翻译').disabled, false);
assert.match(panel('.page-consent').textContent, /1 段正文发送给 fixture（http:\/\/127.0.0.1）/);
const target = panel('select[aria-label="readingLanguage"]');
target.value = 'zh-TW';
event(target, 'change');
assert.equal(approve.checked, false, '改变目标语言须重新确认');
approve.click();
approve.click();
assert.equal(action('确认发送并翻译').disabled, true);
assert.equal(pageCalls.some(r => r.op === 'translate'), false);
// 返回结构不完整时不改写网页、不重发，允许重新确认后再试。
modelError = 'translation_incomplete';
const beforeInvalid = pageCalls.length;
approve.click();
action('确认发送并翻译').click();
await flush();
assert.deepEqual(pageCalls.slice(beforeInvalid).map(r => r.op), ['translate']);
assert.equal(translated, false);
assert.ok(document.querySelector('#page-translation').textContent.includes('未能读取完整译文，已保留原文'));
assert.equal(approve.checked, false);
assert.equal(action('确认发送并翻译').disabled, true);
assert.equal(panel('select').disabled, false);
modelError = '';
approve.click();
action('确认发送并翻译').click();
await flush();
assert.deepEqual(pageCalls.slice(-2).map(r => r.op), ['translate', 'apply']);
assert.equal(pageCalls.at(-2).language, 'zh-TW');
assert.equal(pageCalls.at(-1).id, fixture.id);
assert.equal(pageCalls.at(-1).translation[0], fixture.translation[0]);
const readStart = pageCalls.length;
action('阅读此页').click();
await flush();
assert.equal(panel('article').textContent, fixture.translation[0]);
action('查看原文').click();
assert.equal(panel('article').textContent, fixture.title);
assert.equal(panel('article img'), null, '原文不能被解析成网页标签');
action('查看译文').click();
assert.equal(panel('article').textContent, fixture.translation[0]);
action('返回翻译').click();
assert.deepEqual(pageCalls.slice(readStart), [{op: 'read', id: fixture.id}]);
assert.ok(translated, '切换对照只应影响阅读区');
action('对照原文').click();
await flush();
assert.equal(panel('article').textContent, fixture.title);
assert.equal(panel('article img'), null);
assert.equal(pageCalls.at(-1).op, 'read');
action('返回翻译').click();
pageChanged = true;
action('阅读此页').click();
await flush();
assert.equal(panel('article'), null);
assert.equal(action('阅读此页').disabled, false);
pageChanged = false;
action('打开阅读库').click();
await flush();
assert.deepEqual(pageCalls.at(-1), {op: 'open_tool', tool: 'reading', id: fixture.id, closeEmpty: true});
// 即使翻译后更换默认方式，也要先提供还原，不能自动把译文交给其他服务。
await chooseDefault('google');
await page.showPageTranslation(true);
assert.equal(pageCalls.some(r => r.op === 'google'), false);
action('显示原文').click();
await flush();
assert.equal(translated, false);
await page.showPageTranslation(true);
assert.equal(panel('select').value, 'google');
for (const [reason, message] of [
  ['google_translation_unconfigured', '未配置 Google 翻译的 API 密钥'],
  ['translation_unavailable', 'Google 翻译在此页面暂不可用'],
]) {
  googleError = reason;
  const count = pageCalls.length;
  action('打开 Google 翻译').click();
  await flush();
  assert.ok(document.querySelector('#page-translation').textContent.includes(message));
  assert.equal(panel('select').disabled, false);
  assert.deepEqual(pageCalls.slice(count).map(call => call.op), ['google']);
}
googleError = '';
action('打开 Google 翻译').click();
await flush();
assert.equal(pageCalls.at(-1).op, 'google');
await chooseDefault('model');
for (const [reason, message] of [['forms', '含表单'], ['protected', '受保护'],
                                  ['length', '过长'], ['settings', '配置模型']]) {
  aiBlocked = reason;
  await page.showPageTranslation(true);
  assert.equal(panel('.page-consent').hidden, true);
  assert.ok(panel('[role="status"]').textContent.includes(message));
  assert.equal(panel('a[href="chrome://settings/aegisAi"]').hidden, reason !== 'settings');
  assert.equal(action('确认发送并翻译').disabled, true);
}
panel('a[href="chrome://settings/aegisAi"]').click();
await flush();
assert.deepEqual(pageCalls.at(-1), {op: 'open_tool', tool: 'ai', id: fixture.id});
await chooseDefault('local');
localReply = {translations: ['original'], language: 'en'};
await page.showPageTranslation(true);
assert.equal(panel('select').value, 'local');
action('在原网页翻译').click();
await flush();
assert.equal(pageCalls.at(-1).op, 'apply');
assert.deepEqual(pageCalls.at(-1).translation, ['original']);
assert.equal(pageCalls.filter(r => r.op === 'translate').length, 2);
// 535 本机英译简中输出的原始行。只修正同一行的明确年龄上限。
const fare = 'Tickets cost $18.50 per adult. Children under 12 enter free.';
const ambiguous = '每张成人票价为18.50美元。 12岁以下儿童免费入场。';
const childAgeCases = [
  [fare, ambiguous, '每张成人票价为18.50美元。 未满12岁的儿童免费入场。'],
  ['Tickets cost £8. Kids under 6 enter free.', '票价8英镑。6岁以下儿童免费。', '票价8英镑。未满6岁的儿童免费。'],
  ['Tickets cost € 8,50. Kids under 6 enter free.', '票价8.50欧元。6岁以下儿童免费。', '票价8.50欧元。未满6岁的儿童免费。'],
  ['Kids under 8 travel free.', '8 岁以下的孩子免费。', '未满8岁的孩子免费。'],
  ['No children under 12 may enter.', ambiguous],
  ['Children under 12 may not enter.', ambiguous],
  ['Children under 12 enter free except on Sundays.', ambiguous],
  ['Children under 12 and over 6 enter free.', ambiguous],
  ['Children under 12 enter free. Kids under 8 travel free.', ambiguous],
  ['Children under 12 months travel free.', ambiguous],
  ['Tickets under 12 enter a lottery.', ambiguous],
  [fare, '12岁以下儿童不得入场。'],
  [fare, '11岁以下儿童免费入场。'],
  [fare, '12岁及以下儿童免费入场。'],
  [fare, '12岁以下儿童和 60 岁以上人士免费。'],
  [fare, '12歲以下兒童免費。'],
];
localReply = {translations: childAgeCases.map(row => row[1])};
const sourceLines = childAgeCases.map(row => row[0]);
const localResult = async direction => Array.from(await page.translateNodes(sourceLines, direction, el('view')));
assert.deepEqual(await localResult('en-zh'), childAgeCases.map(row => row[2] ?? row[1]));
assert.deepEqual(await localResult('fr-zh'), localReply.translations);
// 模型翻译与本机翻译应遵循相同的数字和条件限制。
action('显示原文').click();
await flush();
aiBlocked = undefined;
await chooseDefault('model');
fixture.paragraphs = sourceLines;
fixture.text = sourceLines.join('\n');
fixture.translation = localReply.translations;
await page.showPageTranslation(true);
panel('input[type="checkbox"]').click();
action('确认发送并翻译').click();
await flush();
assert.equal(pageCalls.at(-1).op, 'apply');
assert.deepEqual(pageCalls.at(-1).translation, childAgeCases.map(row => row[2] ?? row[1]));
await page.showPageTranslation(false);
assert.equal(document.getElementById('page-translation'), null);
// 从主菜单直接读原文。切换到翻译面板不能默认调用模型。
translated = false;
document.body.className = 'central-settings';
fixture.readPage = true;
const beforeRead = pageCalls.length;
await page.showPageTranslation(true);
assert.equal(panel('h2').textContent, '阅读此页');
assert.equal(panel('article').textContent, fixture.paragraphs.join(''));
action('翻译网页').click();
await flush();
assert.equal(panel('h2').textContent, '翻译网页');
assert.deepEqual(pageCalls.slice(beforeRead).map(c => c.op), ['capture']);
action('返回助手').click();
assert.equal(document.querySelector('#page-translation'), null);
dom.window.close();
console.log('阅读模块真实 DOM 回归通过：选择、文本、高亮、搜索、授权、译文、冲突、实验默认关闭和本机译文保存。');
