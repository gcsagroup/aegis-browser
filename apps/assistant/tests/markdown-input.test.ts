import assert from 'node:assert/strict';
import {test} from 'node:test';
import {fileCodec} from '../src/files/codec.ts';
import {FILE_LIMITS} from '../src/files/formats.ts';

const signal=()=>AbortSignal.timeout(15000);
const source=['# 值班交接','','- [ ] Review','- [x] Plan','- [X] Publish','  - [ ] 子任务',
  '','[说明](https://example.test/guide?lang=zh#anchor)','','```ts','const literal = "- [x] 只是代码";','```',
  '','| 项目 | 状态 |','| --- | --- |','| 验收 | [ ] |',''].join('\r\n');

test('Markdown reading preserves task state, link destinations and literal code instead of flattening semantic content',async()=>{
  const parsed=await fileCodec({operation:'parse',name:'交接.MD',data:Buffer.from(source)},signal());
  assert.ok('text' in parsed);assert.equal(parsed.text,source);
  assert.equal(parsed.text.indexOf('- [x] Plan'),source.indexOf('- [x] Plan'));
  assert.equal(parsed.status,'extracted');assert.deepEqual(parsed.warnings,[]);
  assert.deepEqual(parsed.sections,[{label:'正文',start:0,end:source.length}]);
  const preview=await fileCodec({operation:'source',name:'交接.md',data:Buffer.from(source)},signal());
  assert.ok('text' in preview);assert.equal(preview.text,parsed.text,'Preview and model reading must refer to the same source positions');
});

test('Markdown keeps the existing BOM decoding and honest legacy-encoding warning',async()=>{
  const text='- [ ] 待办\n- [x] 已完成\n';
  for(const data of [Buffer.from('\uFEFF'+text,'utf8'),Buffer.from('\uFEFF'+text,'utf16le'),Buffer.from('\uFEFF'+text,'utf16le').swap16()]){
    const parsed=await fileCodec({operation:'parse',name:'清单.md',data},signal());
    assert.ok('text' in parsed);assert.equal(parsed.text,text);assert.deepEqual(parsed.warnings,[]);
  }
  const legacy=await fileCodec({operation:'parse',name:'legacy.md',data:Buffer.concat([Buffer.from('- [x] '),Buffer.from('d6d0cec4','hex')])},signal());
  assert.ok('text' in legacy);assert.equal(legacy.text,'- [x] 中文');assert.equal(legacy.status,'partial');
  assert.deepEqual(legacy.warnings,['按GB18030兼容编码读取，请核对字符。']);
});

test('Markdown raw reading retains binary refusal, extraction budget and pre-cancel behavior',async()=>{
  await assert.rejects(fileCodec({operation:'parse',name:'binary.md',data:Buffer.from('# 标题\0binary')},signal()));
  await assert.rejects(fileCodec({operation:'parse',name:'large.md',data:Buffer.from('x'.repeat(FILE_LIMITS.extractedCharacters+1))},signal()));
  const controller=new AbortController();controller.abort(new Error('cancel Markdown input'));
  await assert.rejects(fileCodec({operation:'parse',name:'canceled.md',data:Buffer.from(source)},controller.signal),/cancel Markdown input/);
});
