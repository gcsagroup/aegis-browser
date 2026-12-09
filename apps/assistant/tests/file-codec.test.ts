import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PDFDocument } from 'pdf-lib';
import { mkdtemp, copyFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { fileCodec } from '../src/files/codec.ts';
import { CODE_TEXT_FORMATS, FILE_FORMATS, FILE_LIMITS, isCodeTextFormat } from '../src/files/formats.ts';
import { CODE_FIXTURES } from './support/code-files.ts';

const signal = () => AbortSignal.timeout(50_000);
test('explicit HTML source keeps actual document bytes while default Markdown still converts', {timeout:30_000}, async () => {
  const content='<!doctype html>\n<html lang="zh"><head><meta charset="utf-8"><style>@media(max-width:600px){body{margin:8px}}</style></head><body><h1>原始页面</h1><script>throw new Error("must not execute")</script></body></html>\n';
  const request={operation:'generate' as const,format:'html' as const,inputFormat:'html' as const,content};
  const raw=await fileCodec(request,signal());assert.ok('data' in raw);
  assert.deepEqual(Buffer.from(raw.data),Buffer.from(content,'utf8'));assert.deepEqual(raw.warnings,[]);
  const markdown=await fileCodec({operation:'generate',format:'html',content:'# 默认标题\n\n正文内容。'},signal());assert.ok('data' in markdown);
  assert.match(Buffer.from(markdown.data).toString('utf8'),/<h1[^>]*>默认标题<\/h1>/);
  const invalid={...request,format:'pdf' as const};await assert.rejects(fileCodec(invalid,signal()),/HTML|html|输入/);
});
test('common downloadable formats can actually be parsed again with Chinese content', { timeout: 180_000 }, async t => {
  for (const format of FILE_FORMATS.filter(format => !isCodeTextFormat(format))) await t.test(format, async () => {
    const table = ['csv', 'xlsx', 'ods'].includes(format);
    const content = format === 'json' ? '{"项目":"中文测试","数值":42}' : table ? '项目,数值\r\n中文测试,42\r\n"带逗号,引号""",7'
      : '# 中文测试\n\n这是生成的文件。\n\n## 第二节\n\n固定数值42。\n\n[出处](https://example.test/source)';
    const made = await fileCodec({ operation: 'generate', format, content }, signal());
    assert.ok('data' in made); assert.ok(made.data.length > 0);
    const parsed = await fileCodec({ operation: 'parse', name: `roundtrip.${format}`, data: made.data }, signal());
    assert.ok('text' in parsed); assert.match(parsed.text, /中文测试/); assert.match(parsed.text, /42/);
    assert.notEqual(parsed.status, 'no-text');
  });
});

test('code files generate exact UTF-8 bytes and read/preview their original source', {timeout: 60_000}, async t => {
  for (const format of CODE_TEXT_FORMATS) await t.test(format, async () => {
    const content = CODE_FIXTURES[format];
    const made = await fileCodec({operation: 'generate', format, content}, signal());
    assert.ok('data' in made); assert.deepEqual(Buffer.from(made.data), Buffer.from(content, 'utf8')); assert.deepEqual(made.warnings, []);
    for (const operation of ['parse', 'source'] as const) {
      const read = await fileCodec({operation, name: `原始代码.${format.toUpperCase()}`, data: made.data}, signal());
      assert.ok('text' in read); assert.equal(read.text, content); assert.equal(read.format, format); assert.equal(read.status, 'extracted');
      assert.deepEqual(read.sections, [{label: '正文', start: 0, end: content.length}]);
    }
  });
});

test('code files keep worker limits, binary refusal and cancellation without weakening JSON', {timeout: 30_000}, async () => {
  for (const operation of ['parse', 'source'] as const) {
    await assert.rejects(fileCodec({operation, name: 'video.ts', data: Buffer.from('binary\0payload')}, signal()), /无法解析/);
    await assert.rejects(fileCodec({operation, name: 'app.ts', data: new Uint8Array(FILE_LIMITS.bytes + 1)}, signal()), /上限/);
  }
  await assert.rejects(fileCodec({operation: 'generate', format: 'py', content: 'x'.repeat(FILE_LIMITS.generatedCharacters + 1)}, signal()), /上限/);
  await assert.rejects(fileCodec({operation: 'generate', format: 'py', content: CODE_FIXTURES.py}, AbortSignal.abort()));
  await assert.rejects(fileCodec({operation: 'generate', format: 'json', content: 'const x = 3;'}, signal()), /无法解析/);
  await assert.rejects(fileCodec({operation: 'parse', name: 'invalid.json', data: Buffer.from('{ invalid }')}, signal()), /无法解析/);
});

test('readers reject damaged/binary input and mark a blank scanned-style PDF as no text', { timeout: 60_000 }, async () => {
  await assert.rejects(fileCodec({ operation: 'parse', name: 'damaged.docx', data: new Uint8Array([0, 1, 2]) }, signal()), /无法解析/);
  await assert.rejects(fileCodec({ operation: 'parse', name: 'not-text.txt', data: new Uint8Array([0, 1, 2]) }, signal()), /无法解析/);
  const doc = await PDFDocument.create(); doc.addPage();
  const parsed = await fileCodec({ operation: 'parse', name: 'scan.pdf', data: await doc.save() }, signal());
  assert.ok('text' in parsed); assert.equal(parsed.status, 'no-text');
});

test('CSV escaping keeps commas/newlines and explicitly reports formula neutralization', { timeout: 60_000 }, async () => {
  const made = await fileCodec({ operation: 'generate', format: 'csv', content: 'a,b\r\n"含,逗号","两行\n文字"\r\n"=1+1",安全' }, signal());
  assert.ok('data' in made); assert.ok(made.warnings.some(note => note.includes('单引号')));
  const parsed = await fileCodec({ operation: 'parse', name: 'safe.csv', data: made.data }, signal());
  assert.ok('text' in parsed); assert.match(parsed.text, /含,逗号/); assert.match(parsed.text, /'=1\+1/); assert.match(parsed.text, /文字/);
});

test('file work stops on cancellation and enforces input bounds before starting a worker', async () => {
  const controller = new AbortController(); controller.abort();
  await assert.rejects(fileCodec({ operation: 'generate', format: 'md', content: 'x' }, controller.signal));
  await assert.rejects(fileCodec({ operation: 'generate', format: 'md', content: 'x'.repeat(FILE_LIMITS.generatedCharacters + 1) }, signal()), /上限/);
});

test('common Windows text encodings preserve Chinese and fallback decoding is disclosed', { timeout: 30_000 }, async () => {
  const utf16 = await fileCodec({ operation: 'parse', name: '中文.txt', data: Buffer.from('\uFEFF中文42', 'utf16le') }, signal());
  assert.ok('text' in utf16); assert.equal(utf16.text, '中文42');
  const gbk = await fileCodec({ operation: 'parse', name: '旧编码.csv', data: new Uint8Array([0xc4,0xe3,0xba,0xc3,0x2c,0x34,0x32]) }, signal());
  assert.ok('text' in gbk); assert.match(gbk.text, /你好/); assert.equal(gbk.status, 'partial'); assert.ok(gbk.warnings.some(warning => warning.includes('GB18030')));
});

test('concurrent sessions cannot create unbounded parsing workers and capacity returns after completion', { timeout: 30_000 }, async () => {
  const first = fileCodec({ operation: 'generate', format: 'txt', content: 'first' }, signal());
  const second = fileCodec({ operation: 'generate', format: 'txt', content: 'second' }, signal());
  await assert.rejects(fileCodec({ operation: 'generate', format: 'txt', content: 'excess' }, signal()), /任务较多/);
  await Promise.all([first, second]);
  const next = await fileCodec({ operation: 'generate', format: 'txt', content: 'capacity restored' }, signal()); assert.ok('data' in next);
});

test('a worker exiting without a result settles the operation and releases processing capacity', { timeout: 15_000 }, async t => {
  // Isolate the worker fixture without adding a test-only factory to production.
  const dir = await mkdtemp(join(tmpdir(), 'aegis-worker-exit-')); t.after(() => rm(dir, { recursive: true, force: true }));
  for (const file of ['codec.js', 'formats.js']) await copyFile(new URL(`../src/files/${file}`, import.meta.url), join(dir, file));
  await writeFile(join(dir, 'package.json'), '{"type":"module"}');
  await writeFile(join(dir, 'worker.js'), 'process.exit(0);');
  const { fileCodec: isolated } = await import(pathToFileURL(join(dir, 'codec.js')).href) as { fileCodec: typeof fileCodec };
  const jobs = [1, 2].map(() => isolated({ operation: 'generate', format: 'txt', content: 'x' }, signal()));
  let timer: ReturnType<typeof setTimeout>;
  try {
    const results = await Promise.race([Promise.allSettled(jobs), new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('Worker exited but file operation did not settle')), 5000);
    })]);
    assert.ok(results.every(result => result.status === 'rejected' && /文件处理进程已停止/.test(String(result.reason))));
  } finally { clearTimeout(timer!); }
  await writeFile(join(dir, 'worker.js'), "import { parentPort } from 'node:worker_threads'; parentPort.postMessage({ok:true,value:{data:new Uint8Array([42]),warnings:[]}});");
  const recovered = await isolated({ operation: 'generate', format: 'txt', content: 'x' }, signal());
  assert.ok('data' in recovered); assert.deepEqual([...recovered.data], [42]);
});
test('source viewing preserves original Markdown, CSV and JSON syntax without Office text extraction', {timeout: 30_000}, async () => {
  for (const [name, source] of [['note.md', '# 标题\n\n**蓝鲸**\n'], ['table.csv', '名称,数值\r\n"你好,世界",42'], ['source.json', '{ "原文": true }']]) {
    const value = await fileCodec({operation: 'source', name: name!, data: Buffer.from(source!)}, signal());
    assert.ok('text' in value); assert.equal(value.text, source);
  }
  const utf16 = await fileCodec({operation: 'source', name: '中文.md', data: Buffer.from('\uFEFF# 中文', 'utf16le')}, signal());
  assert.ok('text' in utf16); assert.equal(utf16.text, '# 中文');
  await assert.rejects(fileCodec({operation: 'source', name: 'binary.txt', data: Buffer.from('PK\0binary')}, signal()));
  await assert.rejects(fileCodec({operation: 'source', name: 'paper.pdf', data: Buffer.from('%PDF-1.4')}, signal()));
});
