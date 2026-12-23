// Copyright 2026 GCSA
import assert from 'node:assert/strict';
import test from 'node:test';
import {runInContext} from 'node:vm';
import {JSDOM} from 'jsdom';
import ts from 'typescript';
import {patchedResources} from './patch-resources.mjs';

const editor = 'chrome/browser/resources/aegis_agent/reading_workspace.ts';
const core = 'chrome/browser/ui/webui/aegis_agent/reading_workspace.cc';
const java = 'chrome/android/java/src/org/chromium/chrome/browser/settings/';
const dialog = java + 'AegisSettings.java';
const menu = java + 'AegisSettingsCatalog.java';
const files = patchedResources('patches-android', [editor, core, dialog, menu],
  '-feat-reading-workspace-145.patch');

function open(t) {
  const dom = new JSDOM('<body data-page-translation="model"><input id="reading-group">' +
    '<div id="reading-draft"></div>', {runScripts: 'outside-only'});
  const w = dom.window;
  t.after(() => w.close());
  w.loadTimeData = {getString: key => key, getStringF: (key, n) => key + n};
  const code = files.get(editor).replace(/^import .*;$/gm, '').replace(/^export /gm, '');
  const script = ts.transpileModule(code, {compilerOptions: {target: ts.ScriptTarget.ES2022}}).outputText;
  const Reader = runInContext(script + '\nReadingWorkspace;', dom.getInternalVMContext(), {filename: editor});
  const sent = [];
  const workspace = Object.assign(Object.create(Reader.prototype), {
    run: command => sent.push(command), canTranslate: true, edits: new Map(),
    model: 'local', destination: 'http://127.0.0.1:8080/v1',
  });
  return {w, workspace, sent, draft: w.document.querySelector('#reading-draft')};
}

test('Android 预览分段、服务和目标语言，展开与选择都不发送，一次授权仅允许一次请求', t => {
  const {w, workspace, sent, draft} = open(t);
  const paragraphs = ['<img src=x>', 'Children under 12 enter free.'];
  const record = {id: 'id1', kind: 'web', url: 'https://example.invalid/', text: paragraphs.join('\n'),
    paragraphs, note: '', quote: '', group: '', translation: []};
  draft.append(workspace.editor(record, true));
  assert.equal(w.document.title, 'AegisTranslationReady');
  assert.match(draft.querySelector('summary').textContent, /2$/);
  assert.equal(draft.querySelector('details').open, false);
  draft.querySelector('summary').click();
  assert.equal(draft.querySelector('details').open, true);
  assert.equal(draft.querySelector('img'), null);
  assert.equal(draft.querySelector('pre').textContent, paragraphs.join('\n\n'));
  assert.equal(draft.querySelector('bdi').textContent, workspace.destination);
  const language = draft.querySelector('select');
  language.value = 'zh-TW';
  language.dispatchEvent(new w.Event('change'));
  assert.equal(sent.length, 0);
  const section = draft.querySelector('.reading-editor');
  for (let i = 0; i < 2; ++i) section.dispatchEvent(new w.Event('aegis-send'));
  assert.deepEqual(JSON.parse(JSON.stringify(sent)), [{op: 'translate', id: record.id,
    language: 'zh-TW', destination: workspace.destination, model: workspace.model}]);
});

test('Android 表单和隐私阻止时不发送，缺模型时显示设置入口', t => {
  const {w, workspace, sent, draft} = open(t);
  for (const error of ['translation_form', 'translation_protected']) {
    workspace.showPageOptions(error);
    assert.equal(draft.querySelectorAll('button').length, 1);
    draft.querySelector('button').click();
    assert.equal(w.document.title, 'AegisTranslationLocal');
  }
  workspace.showPageOptions('translation_setup');
  assert.equal(draft.querySelectorAll('button').length, 2);
  draft.querySelector('button').click();
  assert.equal(w.document.title, 'AegisTranslationSetup');
  assert.equal(sent.length, 0);
  assert.match(files.get(core), /passwords > 0 \|\| forms > 0 \|\| frames > 1[\s\S]+?"translation_form"[\s\S]+?return;/);
});

test('Android 原生授权限定为当前来源，显示原文不再弹出确认列表', () => {
  const source = files.get(dialog);
  assert.match(source, /new CheckBox\(browser\)/);
  assert.match(source, /send\.setEnabled\(false\)/);
  assert.match(source, /!consent\.isChecked\(\) \|\| !current\.getAsBoolean\(\)[\s\S]+?aegis-send/);
  assert.match(source, /frame == source\.getMainFrame\(\) && url\.equals\(tab\.getUrl\(\)\.getSpec\(\)\)/);
  const choose = files.get(menu).split('void choosePageTranslation(')[1].split('String[] names = methods')[0];
  assert.match(choose, /aegisPageTranslation\?\.restore\(\)/);
  assert.doesNotMatch(choose, /AlertDialog/);
});

test('Android 默认云服务缺密钥时引导配置，自定义免密地址可继续，失败仍可切换本机', t => {
  const {draft, workspace, sent, w} = open(t);
  const native = files.get(core);
  assert.match(native, /destination == aegis::DefaultModelBaseUrl\(\*provider\) &&\s*!core->HasModelApiKey/);
  workspace.showPageOptions('translation_failed');
  const [settings, local] = draft.querySelectorAll('button');
  settings.click();
  assert.equal(w.document.title, 'AegisTranslationSetup');
  local.click();
  assert.equal(w.document.title, 'AegisTranslationLocal');
  assert.equal(sent.length, 0);
});

test('Android 在原页消除单一儿童年龄歧义，兼顾简繁，保留金额、区间和排除语义', t => {
  const dom = new JSDOM('<p></p>', {url: 'https://example.invalid/', runScripts: 'outside-only'});
  t.after(() => dom.window.close());
  const w = dom.window;
  w.TextEncoder = TextEncoder;
  w.Element.prototype.checkVisibility = () => true;
  const code = files.get(core).split('kPageText[] = R"js(')[1].split(')js";')[0];
  const capture = runInContext(code, dom.getInternalVMContext(), {filename: core});
  const p = w.document.querySelector('p');
  function translated(source, output, language = 'zh-CN') {
    p.textContent = source;
    assert.equal(capture('qa')[0], source);
    assert.equal(w.aegisPageTranslation.apply('qa', [output], language), true);
    const result = p.textContent;
    w.aegisPageTranslation.restore();
    assert.equal(p.textContent, source);
    return result;
  }

  const article = 'Tickets cost $18.50 per adult. Children under 12 enter free.';
  const output = '成人票价为每张18.50美元，12岁以下儿童免费入场。';
  const expected = '成人票价为每张18.50美元，未满12岁的儿童免费入场。';
  assert.equal(translated(article, output), expected);
  assert.equal(translated('Kids under 8 ride free.', '8 歲以下的兒童免費乘車。', 'zh-TW'),
    '未滿8歲的兒童免費乘車。');
  for (const [source, text] of [
    ['Children 12 and under enter free.', '12岁以下儿童免费入场。'],
    ['No children under 12 may enter.', '12岁以下儿童不得入场。'],
    ['Children under 12 may not enter.', '12岁以下儿童不得入场。'],
    ['Everyone except children under 12 may enter.', '除12岁以下儿童外均可入场。'],
    ['Children under 12 enter free except on Sundays.', output],
    ['Children under 12 and over 6 enter free.', '6至12岁以下儿童免费入场。'],
    ['Children under 12 enter free. Kids under 8 travel free.', output],
    ['Children under 12 months travel free.', output],
    ['Children under $12 enter free.', output],
    ['Tickets under 12 enter a lottery.', output],
    [article, '112岁以下儿童免费入场。'],
    [article, '12岁以下儿童免费，18岁以上收费。'],
    [article, '12歲以下兒童免費入場。'],
    [article, expected],
  ]) assert.equal(translated(source, text), text, source);
  assert.equal(translated(article, output, 'en'), output);
  assert.equal(translated(article, output, null), output);
  assert.equal(translated('Accessible route map and accessible exits',
      '可访问的路线图和可进入的出口'), '无障碍路线图和无障碍出口');
  assert.equal(translated('Accessible file', '可访问的文件'), '可访问的文件');
  // 原结果在 64 KiB 边缘时仍保留模型输出，不因措辞修正而扩大上限。
  const long = output + 'x'.repeat(65536 - Buffer.byteLength(JSON.stringify([output])));
  assert.equal(translated(article, long) === long, true);
});

test('Android 阅读使用当前译文对应的原段落，控件和后来变动的正文不可混入', t => {
  const dom = new JSDOM('<h1>Title</h1><p>Open</p><button>Saved</button><input value="secret">',
    {url: 'https://example.invalid/', runScripts: 'outside-only'});
  t.after(() => dom.window.close());
  const w = dom.window;
  w.TextEncoder = TextEncoder;
  w.Element.prototype.checkVisibility = () => true;
  const code = files.get(core).split('kPageText[] = R"js(')[1].split(')js";')[0];
  const capture = runInContext(code, dom.getInternalVMContext(), {filename: core});
  assert.deepEqual([...capture('qa')], ['Title', 'Open']);
  const page = w.aegisPageTranslation;
  assert.equal(page.reading(), null);
  assert.equal(page.apply('qa', ['标题', '开放'], 'zh-CN'), true);
  assert.deepEqual([...page.reading().original], ['Title', 'Open']);
  assert.deepEqual([...page.reading().translated], ['标题', '开放']);
  w.document.querySelector('p').textContent = '内容刚更新';
  assert.equal(page.reading(), null);
  page.restore();
  assert.equal(w.document.querySelector('p').textContent, '内容刚更新');
});

test('Android 阅读时可切回原文再看译文，保留引文和批注，不再请求翻译', t => {
  const {w, workspace, sent, draft} = open(t);
  w.document.documentElement.lang = 'zh-CN';
  delete w.document.body.dataset.pageTranslation;
  const direction = w.document.createElement('select');
  direction.id = 'reading-direction';
  w.document.body.append(direction);
  const record = {id: 'id1', kind: 'web', url: 'https://example.invalid/', title: '活动',
    text: 'Open', paragraphs: ['Open'], note: '', quote: 'Open', group: '', translation: ['开放']};
  draft.append(workspace.editor(record, true));
  const [translated, source, compare] = draft.querySelectorAll('.reading-modes button');
  const note = draft.querySelector('#reading-draft-note');
  note.value = '下次再看';
  assert.equal(translated.textContent, '译文');
  assert.equal(translated.getAttribute('aria-pressed'), 'true');
  assert.equal(draft.querySelector('.reading-passage').parentElement.hidden, true);
  assert.equal(note.closest('details').open, false);
  source.click();
  assert.equal(source.getAttribute('aria-pressed'), 'true');
  assert.equal(draft.querySelector('.reading-original').hidden, false);
  assert.equal(draft.querySelector('mark').textContent, 'Open');
  compare.click();
  assert.equal(draft.querySelector('.reading-original').hidden, true);
  assert.equal(draft.querySelector('.reading-passage').parentElement.hidden, false);
  assert.equal(draft.querySelector('.reading-passage').textContent, '开放Open');
  translated.click();
  assert.equal(draft.querySelector('.reading-passage').parentElement.hidden, true);
  assert.match(draft.textContent, /临时阅读 · 未保存/);
  assert.equal(draft.querySelector('.primary').textContent, '保存到阅读库');
  assert.equal(note.value, '下次再看');
  assert.deepEqual(sent, []);
});
