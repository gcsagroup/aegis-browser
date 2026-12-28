// Copyright 2026 GCSA
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import test from 'node:test';
import {JSDOM} from 'jsdom';
import {patchedResources} from './patch-resources.mjs';

const ts = createRequire(new URL('../../../../packages/core/package.json', import.meta.url))('typescript');
const java = 'chrome/android/java/src/org/chromium/chrome/browser/aegis/';
const native = 'chrome/browser/ui/webui/aegis/aegis_android_file_preview.cc';
const reading = 'chrome/browser/ui/webui/aegis_agent/reading_workspace.cc';
const editor = 'chrome/browser/resources/aegis_agent/reading_workspace.ts';
const files = patchedResources('patches-android', [
  java + 'AegisPdfPreview.java', java + 'AegisPdfRenderService.java',
  java + 'AegisFilePreview.java', native, reading, editor,
], '-feat-reading-workspace-145.patch');

test('Android 本地 PDF 指定页单次传递，隐私模式与无文字层不可保存', () => {
  const renderer = files.get(java + 'AegisPdfRenderService.java');
  const preview = files.get(java + 'AegisPdfPreview.java');
  const picker = files.get(java + 'AegisFilePreview.java');
  assert.match(renderer, /renderer\.openPage\(message.arg1\)[\s\S]*pageText\(page\)/);
  assert.match(renderer, /SDK_INT < 35[\s\S]*page.getTextContents\(\)/);
  assert.match(preview, /!incognito && Build.VERSION.SDK_INT >= 35/);
  assert.match(preview, /mNotes.setEnabled\(extract && !mPageText.isEmpty\(\)\)/);
  assert.match(preview, /putExtra\("page", mPage \+ 1\)/);
  assert.match(picker, /sLocalPdfs.get\(tab\)[\s\S]*PdfUtils.decodePdfPageUrl/);
  assert.match(picker, /activity.getCurrentTabModel\(\).isIncognito\(\)\) return;/);
  assert.match(files.get(native), /!contents.GetBrowserContext\(\)->IsOffTheRecord\(\)[\s\S]*GetLastCommittedURL\(\) == pending->target[\s\S]*Now\(\) < pending->expires[\s\S]*RemoveUserData/);
  assert.match(files.get(reading), /NewEntry\(GURL\(\), name, "pdf", page\)[\s\S]*model_allowed_ = false/);
});

test('Android PDF 批注只提交笔记、选段与分组，不发送文件名、内容或 URI', t => {
  const dom = new JSDOM('<input id="reading-group">', {runScripts: 'outside-only'});
  t.after(() => dom.window.close());
  const w = dom.window;
  w.loadTimeData = {getString: key => key};
  const code = files.get(editor).replace(/^import .*;$/gm, '').replace(/^export /gm, '');
  w.eval(ts.transpileModule(code, {compilerOptions: {target: ts.ScriptTarget.ES2022}}).outputText +
      '\nglobalThis.Reader = ReadingWorkspace;');
  const commands = [];
  const workspace = Object.assign(Object.create(w.Reader.prototype), {
    edits: new Map(), run: request => commands.push(request),
  });
  const record = {title: '报告.pdf', kind: 'pdf', id: 'pdf-5', page: 5, url: '',
    text: '<img src=x>\n第五页', note: '', quote: '', group: '', paragraphs: ['第五页'],
    translation: [], archived: false};
  const draft = workspace.editor(record, true);
  w.document.body.append(draft);
  assert.equal(draft.querySelector('pre').textContent, record.text);
  assert.equal(draft.querySelector('img,select,.reading-local-controls'), null);
  assert.equal(draft.querySelector('p').textContent, 'PDF 5');
  const range = w.document.createRange();
  const text = draft.querySelector('pre').firstChild;
  range.setStart(text, record.text.indexOf('第五页'));
  range.setEnd(text, record.text.length);
  w.getSelection().addRange(range);
  const [quote, save] = draft.querySelectorAll('button');
  quote.click();
  draft.querySelector('#reading-draft-note').value = '要点';
  draft.querySelector('#reading-draft-group').value = '样例';
  save.click();
  assert.deepEqual(JSON.parse(JSON.stringify(commands)), [{
    op: 'save', id: 'pdf-5', quote: '第五页', note: '要点', group: '样例', archived: false,
  }]);
  const saved = workspace.editor(record, false);
  assert.doesNotMatch(saved.textContent, /readingOpen|readingTranslate|readingConsent/);
  assert.match(saved.textContent, /readingArchive/);
});
