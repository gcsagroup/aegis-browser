// Copyright 2026 GCSA
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const root = new URL('../../overlay/chrome/browser/resources/aegis/file_viewer/', import.meta.url);
const fixtures = new URL('../../../ios/Tests/Fixtures/file-viewer/', import.meta.url);
// 与真实 Worker 使用同一套发布资源。样本也供 iOS 的 WKWebView 回归使用。
function reader() {
  const context = vm.createContext({Uint8Array, ArrayBuffer, DataView, TextDecoder, TextEncoder, atob, btoa, Blob, ReadableStream, DecompressionStream,
    setTimeout, clearTimeout, setImmediate, clearImmediate, console});
  context.self = context;
  for (const script of ['vendor/xlsx.full.min.js', 'vendor/mammoth.min.js', 'vendor/markdown-it.min.js', 'parser.js']) {
    vm.runInContext(readFileSync(new URL(script, root), 'utf8'), context, {filename: script});
  }
  return {xlsx: context.XLSX, parse: (name, bytes, encoding) => context.AegisFileParser.parse(name, Uint8Array.from(bytes).buffer, encoding)};
}
const {xlsx, parse} = reader();
test('Word 正文和表格来自原文，Excel 保留两个工作表', async () => {
  const word = await parse('会议.docx', readFileSync(new URL('meeting.docx', fixtures)));
  assert.match(word.html, /项目会议纪要/);
  assert.match(word.html, /<table>[\s\S]*会议表格内容/);
  const {sheets} = await parse('账本.xlsx', readFileSync(new URL('ledger.xlsx', fixtures)));
  assert.deepEqual(Array.from(sheets, s => s.name), ['本期', '上期']);
  assert.equal(sheets[1].cells[0][2], '上期明细');
});
test('文本按 BOM 识别 UTF-16，支持中文旧编码和空文件', async () => {
  assert.equal((await parse('中文.log', Buffer.from('\uFEFF完整中文', 'utf16le'))).text, '完整中文');
  assert.equal((await parse('中文.txt', [0xd6, 0xd0, 0xce, 0xc4], 'gb18030')).text, '中文');
  assert.equal((await parse('空.txt', [])).text, '');
});
test('CSV 保留前导零、引号内的逗号、换行，以及以等号开头的原文', async () => {
  const csv = '账号,名称,备注\r\n00123,"中,文","第一行\n第二行"\r\n00001,=1+2,"引号""内容"';
  const values = Array.from((await parse('账目.csv', Buffer.from(csv))).sheets[0].cells, cell => cell[2]);
  for (const text of ['00123', '中,文', '第一行\n第二行', '00001', '=1+2', '引号"内容']) assert.ok(values.includes(text), text);
});
for (const format of ['xlsx', 'xls']) {
  test(format + ' 金额、百分比、日期及已保存的公式结果按文件显示', async () => {
    const doc = xlsx.utils.book_new();
    const sheet = {A1:{t:'n',v:1234.5,z:'#,##0.00'}, B1:{t:'n',v:0.25,z:'0%'}, C1:{t:'n',v:45292,z:'yyyy-mm-dd'},
      D1:{t:'n',v:6,f:'2*3'}, '!ref':'A1:D1'};
    xlsx.utils.book_append_sheet(doc,sheet,'明细');
    const bytes = xlsx.write(doc,{type:'array',bookType:format === 'xls' ? 'biff8' : 'xlsx',compression:true});
    const data = await parse('表.'+format,new Uint8Array(bytes));
    assert.deepEqual(Array.from(data.sheets[0].cells, cell=>cell[2]), ['1,234.50','25%','2024-01-01','6']);
  });
}
test('Markdown 保留原文，排版禁用原始 HTML', async () => {
  const data = await parse('说明.md', Buffer.from('# 标题\n\n<aside>正文</aside>'));
  assert.match(data.html, /<h1>标题/); assert.match(data.html, /&lt;aside&gt;/);
  assert.ok(data.text.startsWith('# 标题'));
});
test('拒绝不受支持、截断、超限文件和加密 Office 容器', async () => {
  await assert.rejects(parse('旧版.doc', []), /其他应用/);
  await assert.rejects(parse('坏.xlsx', [1, 2, 3]), /损坏/);
  await assert.rejects(parse('大.txt', new Uint8Array(20*1024*1024 + 1)), /20 MiB/);
  await assert.rejects(parse('加密.docx', [208,207,17,224,161,177,26,225]), /加密/);
});
test('缺少缓存的公式明确显示公式，已缓存文本结果保持原值', async () => {
  const bytes = readFileSync(new URL('../../testdata/file-viewer/formula.xlsx', import.meta.url));
  const {cells} = (await parse('公式.xlsx', bytes)).sheets[0];
  assert.deepEqual(Array.from(cells[1]), [0, 1, '=1+2', true]);
  assert.deepEqual(Array.from(cells[2]), [0, 2, '4', false]);
  assert.deepEqual(Array.from(cells[3]), [0, 3, '中文', false]);
});

test('CSV 首列含标签样式文字时按原文显示，并保留空行列', async () => {
  const {sheets} = await parse('字段.csv', Buffer.from('<b>标题</b>,类型,\r\n,,\r\n'));
  assert.equal(sheets[0].cells[0][2], '<b>标题</b>');
  assert.equal(sheets[0].rows, 2);
  assert.equal(sheets[0].columns, 3);
  await assert.rejects(parse('格式错误.csv', Buffer.from('"未闭合')), /未闭合/);
});
test('带图片的 Word 提供本地图片数据和正文', async () => {
  const bytes = readFileSync(new URL('../../testdata/file-viewer/illustrated.docx', import.meta.url));
  const result = await parse('带图片.docx', bytes);
  assert.match(result.html, /data:image\/png;base64,/);
  assert.match(result.html, /引用文献/);
});
