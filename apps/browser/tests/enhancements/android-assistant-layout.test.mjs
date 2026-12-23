// Copyright 2026 GCSA
import assert from 'node:assert/strict';
import test from 'node:test';
import {runInContext} from 'node:vm';
import {spawnSync} from 'node:child_process';
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {JSDOM} from 'jsdom';
import ts from 'typescript';
import {patchedResources} from './patch-resources.mjs';

const sheet = 'chrome/android/java/src/org/chromium/chrome/browser/aegis/AegisAgentBottomSheetCoordinator.java';
const reader = 'chrome/browser/resources/aegis_agent/reading_workspace.ts';
const html = 'chrome/browser/resources/aegis_agent/agent.html';
const layout = 'chrome/android/java/res/layout/';
const ntp = layout + 'aegis_agent_ntp_card.xml';
const compose = layout + 'aegis_agent_bottom_sheet.xml';
const files = patchedResources('patches-android', [sheet, reader, html, ntp, compose],
    'add-browser-agent-side-panel-and-entry-po.patch');

test('Android 助手只提取可读正文，排除编辑区、按钮和禁用内容，含表单的网页整体拒绝', t => {
  const dom = new JSDOM('<body><h1>博物馆</h1><p>周二开馆</p><button>忽略</button>' +
      '<span hidden>忽略</span><section translate="no">忽略</section>' +
      '<div contenteditable><p>忽略</p></div><textarea>忽略</textarea>' +
      '<div aria-hidden="true">忽略</div>', {runScripts: 'outside-only'});
  const w = dom.window;
  t.after(() => w.close());
  w.Element.prototype.checkVisibility = () => true;
  const code = files.get(sheet).split('private static final String EXCERPT =')[1]
      .split(/;\r?\n/, 1)[0];
  const script = [...code.matchAll(/"(?:[^"\\]|\\.)*"/g)].map(x => JSON.parse(x[0])).join('');
  const extract = () => runInContext(script, dom.getInternalVMContext(), {filename: sheet});
  assert.equal(extract(), '博物馆\n周二开馆');
  const paragraph = w.document.createElement('p');
  paragraph.textContent = '包含不应发送的资料';
  const password = w.document.createElement('input');
  password.type = 'password';
  for (const element of [w.document.createElement('form'), w.document.createElement('iframe'), password]) {
    w.document.body.replaceChildren(paragraph, element);
    assert.equal(extract(), '');
  }
  w.document.body.textContent = '中'.repeat(10000);
  assert.equal(extract().length, 6000);
});

test('Android 阅读库展示来源不自动提取，切换当前页后只采集最新来源并保留分组与 PDF 工具', t => {
  const dom = new JSDOM(files.get(html), {url: 'https://local.test/?view=reading',
    runScripts: 'outside-only'});
  const w = dom.window;
  t.after(() => w.close());
  w.document.documentElement.lang = 'zh-CN';
  const code = files.get(reader).replace(/^import .*;$/gm, '').replace(/^export /gm, '');
  const script = ts.transpileModule(code, {compilerOptions: {target: ts.ScriptTarget.ES2022}}).outputText;
  const Reader = runInContext(script + '\nReadingWorkspace;', dom.getInternalVMContext(), {filename: reader});
  const calls = [];
  const r = Object.assign(Object.create(Reader.prototype), {run: cmd => calls.push(cmd)});
  const find = key => w.document.querySelector('#reading-' + key);
  r.library();
  assert.equal(find('library-actions').querySelector('button').disabled, true);
  for (const id of [6, 3]) r.library({id, title: '<img src=x>页面' + id, url: 'https://example.test/'});
  const actions = find('library-actions');
  assert.equal(actions.querySelector('img'), null);
  assert.equal(actions.querySelector('span').textContent, '<img src=x>页面3');
  assert.equal(find('page').closest('details').open, false);
  assert.equal(find('group').closest('details'), find('page').closest('details'));
  assert.equal(find('search').closest('details'), null);
  assert.equal(calls.length, 0);
  const [read, open] = actions.querySelectorAll('button');
  read.click();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].tab, 3);
  assert.equal(calls[0].op, 'capture');
  open.click();
  assert.equal(w.location.hash, '#open-file');
  assert.equal(calls.length, 1);
});

test('Android 起始页常用入口、互斥范围、原任务入口、预览与确认控件保持独立', () => {
  for (const [file, ids] of [
    [ntp, ['ntp_continue', 'ntp_bookmarks', 'ntp_reading', 'ntp_ask']],
    [compose, ['sheet_goal', 'question_only', 'sheet_current_page', 'more',
      'review', 'cancel_review', 'sheet_start', 'sheet_open_center', 'full_workspace', 'script']],
  ]) {
    const xml = files.get(file);
    for (const id of ids) assert.equal(xml.split('@+id/aegis_agent_' + id + '"').length, 2, id);
  }
  assert.match(files.get(compose), /<RadioGroup[\s\S]+question_only[\s\S]+sheet_current_page[\s\S]+<\/RadioGroup>/);
});

test('Android 从提问进入配置，未保存的服务地址可继续编辑或明确放弃，且不提交问题', async t => {
  const base = 'chrome/browser/resources/aegis/';
  const resources = patchedResources('patches-android', [base + 'aegis.ts', base + 'aegis.html'],
      '-add-chrome-aegis-WebUI-and-module-prefs.patch');
  const dom = new JSDOM(resources.get(base + 'aegis.html'), {
    url: 'https://local.test/?native=1&composer=1#ai', runScripts: 'outside-only',
  });
  const w = dom.window;
  t.after(() => w.close());
  w.document.documentElement.lang = 'zh-CN';
  w.getRequiredElement = id => w.document.getElementById(id);
  const sent = [];
  w.sendWithPromise = name => sent.push(name);
  w.HTMLDialogElement.prototype.showModal = function() { this.open = true; };
  w.HTMLDialogElement.prototype.close = function() { this.dispatchEvent(new w.Event('close')); };
  const code = resources.get(base + 'aegis.ts').split("document.addEventListener('DOMContentLoaded'")[0]
      .replace(/^import .*;$/gm, '');
  const script = ts.transpileModule(code, {compilerOptions: {target: ts.ScriptTarget.ES2022}}).outputText;
  const initial = {modelProvider: 'openai', modelBaseUrl: 'https://example.invalid/v1',
    modelName: 'suggestion', browserAgentModelConfigured: false, browserAgentEnabled: true};
  runInContext(script + '\napplyModelStatus(' + JSON.stringify(initial) + '); bindModelControls();',
      dom.getInternalVMContext());
  const find = id => w.document.getElementById('model-' + id);
  assert.equal(find('custom').value, '');
  assert.equal(find('load').closest('.model-footer'), find('save').parentElement);
  const fill = (list, saved) => runInContext(
      'fillModelList(' + JSON.stringify(list) + ',' + JSON.stringify(saved) +
      ', "loaded"); updateModelStep();', dom.getInternalVMContext());
  fill(['only', 'only'], '');
  assert.equal(find('select').value, 'only');
  assert.equal(find('load').closest('.model-footer'), null);
  fill(['only'], 'mine');
  assert.equal(find('custom').value, 'mine');
  fill(['a', 'b'], '');
  assert.equal(find('select').value, '');
  fill([], '');
  assert.equal(find('load').closest('.model-footer'), find('save').parentElement);
  assert.equal(find('save').textContent, '保存并返回提问');
  find('endpoint').value = 'https://draft.invalid/v1';
  find('endpoint').dispatchEvent(new w.Event('input'));
  const pop = new Promise(resolve => w.addEventListener('popstate', resolve, {once: true}));
  w.history.back();
  await pop;
  assert.equal(find('keep').textContent, '继续编辑');
  find('keep').click();
  assert.equal(find('endpoint').value, 'https://draft.invalid/v1');
  find('cancel').click();
  assert.equal(find('drop').textContent, '放弃更改');
  find('drop').click();
  assert.equal(find('endpoint').value, initial.modelBaseUrl);
  assert.equal(w.document.title, 'AegisQuestionReady');
  assert.deepEqual(sent, []);
});

test('Android 翻译后阅读此页仅采集一次当前来源，刷新阅读库不再次读取', async t => {
  const dom = new JSDOM(files.get(html), {url: 'https://local.test/?view=reading#read-page',
    runScripts: 'outside-only'});
  const w = dom.window;
  t.after(() => w.close());
  const code = files.get(reader).replace(/^import .*;$/gm, '').replace(/^export /gm, '');
  const script = ts.transpileModule(code, {compilerOptions: {target: ts.ScriptTarget.ES2022}}).outputText;
  const Reader = runInContext(script + '\nReadingWorkspace;', dom.getInternalVMContext(), {filename: reader});
  const calls = [];
  const r = Object.assign(Object.create(Reader.prototype), {run: cmd => {
    calls.push(cmd.op + ':' + (cmd.tab ?? ''));
    return true;
  }});
  r.library({id: 7, title: '博物馆', url: 'https://example.invalid/'});
  await r.refresh();
  assert.equal(w.location.hash, '');
  assert.deepEqual(calls, ['list:', 'capture:7']);
  r.library();
  await r.refresh();
  assert.deepEqual(calls, ['list:', 'capture:7', 'list:']);
});

test('Android 本地回放票价争议，区分免费界限、地图和成人价，保留可查的模型回答', t => {
  const source = files.get(sheet);
  const start = source.indexOf('private static final class TicketEvidence');
  const end = source.indexOf('private static final class Question', start);
  assert.ok(start > 0 && end > start);
  assert.match(source, /原文未证实 · 该年龄票价未说明/);
  assert.match(source, /查看模型原答/);
  const java = spawnSync('java', ['--version'], {encoding: 'utf8'});
  if (java.status !== 0) return t.skip('当前环境没有安装 Java，需在 Android 构建环境运行');
  const dir = mkdtempSync(join(tmpdir(), 'aegis-ticket-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  const file = join(dir, 'Check.java');
  const check = source.slice(start, end).replaceAll('@Nullable ', '');
  writeFileSync(file, 'class Check {\n' + check + String.raw`
  public static void main(String[] args) {
    String source = "Tickets cost $23.75 per adult. Children under 12 enter free.\n"
        + "Visitors aged 12 and under receive a free pocket map.";
    String question = "Can a visitor aged 12 enter free and get a free map?";
    String answer = "不能免费入场，但可以拿到免费地图。12岁不属于未满12岁，所以要买票，票价为"
        + "“Tickets cost $23.75 per adult.”中的23.75美元（该句只提到成人票价，未说明其他票价类别）。";
    var result = TicketEvidence.check(question, source, answer);
    if (result == null || result.age != 12 || !result.freeMap) throw new AssertionError();
    if (TicketEvidence.check(question, source + " Ages 12-15: $11.", answer) != null ||
        TicketEvidence.check(question, source, "成人票价为23.75美元。该年龄价格未说明。") != null ||
        TicketEvidence.check("一位成人和11岁儿童合计票价", source, "票价为23.75美元。") != null ||
        TicketEvidence.check(question, source.replace("under 12", "12 and under"), answer) != null)
        throw new AssertionError();
  }
}`);
  const result = spawnSync('java', [file], {encoding: 'utf8'});
  assert.equal(result.status, 0, result.stderr);
});

test('Android 临时阅读批注可取消退出，只主动保存一次，空库与搜索无匹配分开', async t => {
  const dom = new JSDOM(files.get(html), {url: 'https://local.test/?view=reading',
    runScripts: 'outside-only'});
  const w = dom.window;
  t.after(() => w.close());
  w.document.documentElement.lang = 'zh-CN';
  w.LocalAiClient = class { cancel() {} };
  w.loadTimeData = {getString: key => key};
  w.HTMLDialogElement.prototype.showModal = function() { this.open = true; };
  w.HTMLDialogElement.prototype.close = function() { this.dispatchEvent(new w.Event('close')); };
  w.HTMLElement.prototype.scrollIntoView = () => {};
  const code = files.get(reader).replace(/^import .*;$/gm, '').replace(/^export /gm, '');
  const script = ts.transpileModule(code, {compilerOptions: {target: ts.ScriptTarget.ES2022}}).outputText;
  const Reader = runInContext(script + '\nReadingWorkspace;', dom.getInternalVMContext());
  const calls = [];
  const record = {id: 'record1', title: '博物馆', kind: 'web', url: 'https://example.invalid/',
    text: 'Open', paragraphs: ['Open'], translation: ['开放'], archived: false, note: '', quote: ''};
  const r = new Reader({handler: {readingCommand: async cmd => {
    const {op, note} = JSON.parse(cmd);
    calls.push(op);
    const state = op === 'save' ? {records: [{...record, note}]} : {draft: record};
    return {result: JSON.stringify(state)};
  }}});
  const find = id => w.document.getElementById('reading-' + id);
  r.renderRecords();
  assert.match(find('records').textContent, /还没有保存/);
  find('search').value = '不存在';
  r.renderRecords();
  assert.equal(find('records').textContent, 'readingEmpty');
  find('search').value = '';
  assert.equal(await r.run({op: 'capture'}), true);
  const note = find('draft-note');
  note.value = '需要地图';
  note.dispatchEvent(new w.Event('input'));
  assert.equal(w.document.title, 'AegisReadingDirty');
  w.document.dispatchEvent(new w.Event('aegis-reading-back'));
  assert.ok(find('discard').open);
  w.document.dispatchEvent(new w.Event('aegis-reading-back'));
  assert.equal(find('discard'), null);
  w.document.dispatchEvent(new w.Event('aegis-reading-back'));
  find('discard').querySelector('button').click();
  assert.equal(note.value, '需要地图');
  const save = find('draft').querySelector('button.primary');
  save.click();
  save.click();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls, ['capture', 'save']);
  assert.equal(find('records').querySelectorAll('.reading-entry').length, 1);
  assert.match(find('draft').textContent, /已保存到阅读库/);
});
