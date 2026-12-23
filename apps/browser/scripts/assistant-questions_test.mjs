// 使用实际助手页面和问答代码验证消息边界。原生的来源检查还需在应用内验收。
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {join} from 'node:path';
import vm from 'node:vm';
import {JSDOM} from 'jsdom';

const ts = createRequire(new URL('../../../packages/core/package.json', import.meta.url))('typescript');
const base = join(import.meta.dirname, '../overlay/chrome/browser/resources/aegis_agent');
const source = ts.sys.readFile(join(base, 'agent.ts'));
assert.ok(source, '助手源文件应存在且非空');
const block = source.slice(source.indexOf('function initializeQuestions('),
                           source.indexOf('function renderView()'));
const bundle = ts.transpileModule(block, {
  compilerOptions: {target: ts.ScriptTarget.ES2022},
}).outputText;
const dom = await JSDOM.fromFile(join(base, 'agent.html'));
const {document, Event} = dom.window;
// 网页标题可含看似标签的文字，助手必须按浏览器返回的标题原样显示。
const article = await JSDOM.fromFile(join(import.meta.dirname, 'testdata/assistant-source-title.html'),
                                    {url: 'https://example.com/'});
const page = article.window.document;
assert.ok(page.title.startsWith('<') && page.title.endsWith('>'));
const el = id => document.getElementById('question-' + id);
const snapshot = {
  agentEnabled: true, modelConfigured: true, modelName: '测试模型',
  modelConnectionRevision: '1', activeTabId: 1, activeOrigin: page.location.origin,
  taskId: '',
};
const calls = [];
let finish;
let sourceText = '测试正文';
let answer = '测试回复';
let expired = false;
let protectedPage = false;
const handler = {
  async readingCommand(wire) {
    if (wire === 'question:cancel') return {};
    if (wire === 'question:advanced') {
      calls.push('高级助手');
      return {};
    }
    const cmd = JSON.parse(wire.replace(/^question:/, ''));
    calls.push(cmd);
    const reply = data => ({result: JSON.stringify(data)});
    if (cmd.op === 'choose') return reply({tabs: [{id: 42, title: page.title, host: page.location.hostname}]});
    if (cmd.op === 'select') return reply({});
    if (cmd.op === 'source' && protectedPage) return {error: 'tabs_changed'};
    if (cmd.op === 'source') return reply({
      source: '文档', title: page.title, host: page.location.hostname,
    });
    if (cmd.op === 'preview') return reply({
      id: '单次令牌', question: cmd.question, text: cmd.source ? sourceText : '',
      model: '测试模型', destination: 'http://127.0.0.1/v1',
    });
    if (expired && cmd.op === 'send') return {error: 'tabs_changed'};
    if (cmd.op === 'send') return new Promise(done => {
      finish = () => done(reply({answer}));
    });
    assert.equal(cmd.op, 'open_tool');
    return {};
  },
};
const panel = vm.runInNewContext(bundle + '\ninitializeQuestions()', {
  document, snapshot, launchGoal: '', activeView: 'task', proxy: {handler},
  element: id => document.getElementById(id), packText: zh => zh,
  renderView: () => panel.render(),
});
const click = async id => {
  el(id).click();
  await new Promise(resolve => setImmediate(resolve));
};
panel.render();
assert.equal(el('view').hidden, false);
assert.equal(el('plain').getAttribute('aria-pressed'), 'true');
assert.ok(el('action').disabled);
el('input').value = '只发送这个问题';
el('input').dispatchEvent(new Event('input'));
await click('action');
assert.deepEqual(calls, [{op: 'preview', question: '只发送这个问题', source: ''}]);
assert.equal(el('body').textContent, '只发送这个问题');
await click('back');
await click('page');
assert.deepEqual(el('source').textContent.split('\n'), [page.title, page.location.hostname]);
assert.equal(el('source').querySelector('img'), null);
await click('action');
assert.match(el('body').textContent, /测试正文/);
assert.match(el('recipient').textContent, /测试模型.*127.0.0.1/);
snapshot.activeTabId++;
panel.render();
assert.equal(el('paper').hidden, true);
assert.equal(el('plain').getAttribute('aria-pressed'), 'true');
assert.equal(el('input').value, '只发送这个问题');
await click('action');
snapshot.modelConnectionRevision = '2';
panel.render();
assert.equal(el('paper').hidden, true);
assert.equal(calls.some(c => c.op === 'send'), false);
await click('page');
await click('action');
await click('action');
await click('action');
assert.deepEqual(calls.filter(c => c.op === 'send'), [{op: 'send', id: '单次令牌'}]);
await click('back');
finish();
await new Promise(resolve => setImmediate(resolve));
assert.equal(el('paper').hidden, true);
assert.match(el('notice').textContent, /可能已收到/);
await click('action');
await click('action');
finish();
await new Promise(resolve => setImmediate(resolve));
assert.equal(el('body').textContent, '测试回复');
assert.equal(el('action').textContent, '新问题');
assert.equal(el('new').hidden, true);
assert.equal(el('evidence').hidden, true);
await click('action');
assert.equal(el('input').value, '');
assert.equal(el('action').disabled, true);
// 回答里的来源和问题可核对，续问只重新选择当前页，不能转发上一轮内容或复用许可。
await click('page');
for (const question of ['第一问', '第二问']) {
  el('input').value = question;
  el('input').dispatchEvent(new Event('input'));
  assert.equal(el('action').textContent, '预览发送内容');
  await click('action');
  assert.deepEqual(calls.at(-1), {op: 'preview', question, source: '文档'});
  assert.equal(el('action').textContent, '确认发送');
  await click('action');
  finish();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(el('asked').textContent, question);
  assert.equal(el('editor').hidden, true);
  assert.equal(el('evidence').hidden, false);
  assert.equal(el('excerpt').textContent, '测试正文');
  assert.equal(el('action').textContent, '继续问此页');
  assert.equal(el('new').hidden, false);
  const count = calls.length;
  await click(question === '第一问' ? 'action' : 'new');
  assert.equal(el('input').value, '');
  assert.equal(el('excerpt').textContent, '');
  assert.equal(el('action').disabled, true);
  assert.equal(el('history').hidden, question !== '第一问');
  assert.equal(el('history').open, false);
  assert.equal(el('reference').textContent, question === '第一问' ? answer : '');
  assert.equal(el('page').getAttribute('aria-pressed'), String(question === '第一问'));
  assert.deepEqual(calls.slice(count), question === '第一问' ? [{op: 'source', tab: snapshot.activeTabId}] : []);
}
const justBeforeMenu = calls.length;
panel.askPage(snapshot.activeTabId + 1);
assert.equal(calls.length, justBeforeMenu);
panel.askPage(snapshot.activeTabId);
await new Promise(resolve => setImmediate(resolve));
assert.deepEqual(calls.slice(justBeforeMenu), [{op: 'source', tab: snapshot.activeTabId}]);
assert.equal(el('page').getAttribute('aria-pressed'), 'true');
assert.equal(el('excerpt').textContent, '');
protectedPage = true;
el('input').value = '保留草稿';
await click('page');
assert.equal(el('choose').hidden, false);
await click('choose');
assert.deepEqual(calls.at(-1), {op: 'choose'});
assert.equal(el('input').value, '保留草稿');
protectedPage = false;
const choice = el('choices').querySelector('button');
assert.equal(choice.querySelector('img'), null);
assert.ok(choice.textContent.includes(page.title));
choice.click();
await new Promise(resolve => setImmediate(resolve));
assert.deepEqual(calls.at(-1), {op: 'select', tab: 42});
snapshot.activeTabId = 42;
panel.render();
await new Promise(resolve => setImmediate(resolve));
assert.deepEqual(calls.at(-1), {op: 'source', tab: 42});
assert.equal(el('input').value, '保留草稿');
assert.match(el('recipient').textContent, /本次问题＋所选网页/);
assert.equal(el('action').textContent, '预览发送内容');
assert.equal(el('excerpt').textContent, '');
// 成人价和免费地图不是儿童票价格的证据。保留原回答，不能为了修正再调用一次模型。
const verify = vm.runInNewContext(bundle + '\ncheckAdmission', {packText: zh => zh});
const question = 'Can a visitor aged 12 enter free and get a free map?';
sourceText = 'Tickets cost $23.75 per adult. Children under 12 enter free.\nVisitors aged 12 and under receive a free pocket map.';
answer = '不能免费入场，但可以拿到免费地图。\n所以要买票，票价为“Tickets cost $23.75 per adult.”中的23.75美元（该句只提到成人票价）。';
assert.equal(verify(question, sourceText, 'Tickets cost $23.75 per adult. No other price is stated.'), '');
assert.equal(verify(question, sourceText, '只有成人票价是23.75美元，未说明儿童票价。'), '');
assert.equal(verify(question, sourceText + ' Children aged 12 pay $10.', answer), '');
assert.equal(verify(question, sourceText + ' Visitors aged 12 pay the adult rate.', answer), '');
assert.equal(verify('Total admission for one adult and an 11 year old?', sourceText, answer), '');
assert.match(verify(question, '成人票价为 ￥ 23.75 元，未满12岁免票。', '需要支付23.75元。'), /该年龄票价未说明/);
assert.match(verify(question, '€23,75 per adult. Kids under 12 enter free.', 'It costs 23,75 euros.'), /该年龄票价未说明/);
assert.equal(verify(question, sourceText + ' 儿童票 8.50 元。', answer), '');
assert.match(verify(question, sourceText + ' ID ' + '9'.repeat(32000), answer), /该年龄票价未说明/);
el('input').value = question;
const beforeWarning = calls.length;
await click('action');
await click('action');
finish();
await new Promise(resolve => setImmediate(resolve));
assert.deepEqual(calls.slice(beforeWarning).map(c => c.op), ['preview', 'send']);
assert.match(el('body').textContent, /12 岁不符合免票条件，可领取免费地图。[\s\S]*原文未证实 · 该年龄票价未说明/);
assert.doesNotMatch(el('body').textContent, /23\.75/);
assert.equal(el('original').hidden, false);
assert.equal(el('original').open, false);
assert.equal(el('raw').textContent, answer);
await click('new');
assert.equal(el('raw').textContent, '');
assert.equal(el('original').hidden, true);
expired = true;
el('input').value = '旧网页上的问题';
el('input').dispatchEvent(new Event('input'));
await click('page');
await click('action');
await click('action');
assert.match(el('notice').textContent, /页面或模型已更改/);
assert.equal(el('paper').hidden, true);
assert.equal(el('plain').getAttribute('aria-pressed'), 'true');
assert.equal(el('input').value, '旧网页上的问题');
await click('advanced');
assert.equal(el('view').hidden, true);
await click('advanced');
assert.equal(el('view').hidden, false);
snapshot.agentEnabled = false;
panel.render();
await click('action');
assert.deepEqual(calls.at(-1), {op: 'open_tool', tool: 'ai'});
const installed = vm.runInNewContext(bundle + '\ninitializeQuestions(true)', {
  document, snapshot, launchGoal: '', activeView: 'task', proxy: {handler},
  element: id => document.getElementById(id), packText: zh => zh,
});
snapshot.taskId = '已有任务';
installed.render();
assert.equal(el('view').hidden, false);
assert.equal(document.getElementById('tool-drawer').hidden, true);
assert.equal(document.getElementById('pause-button').closest('nav').hidden, true);
assert.equal(document.getElementById('timeline').closest('section').hidden, true);
await click('reading');
assert.deepEqual(calls.at(-1), {op: 'open_tool', tool: 'reading', closeEmpty: false});
await click('advanced');
assert.equal(calls.at(-1), '高级助手');
article.window.close();
dom.window.close();
console.log('问答通过。单次预览与发送、来源和模型失效、原文引用、续问和新问题、标签选择、阅读库与高级操作。');
