import assert from 'node:assert/strict';
import {test} from 'node:test';
import {publicReadOutcome} from '../src/public-read.ts';

const content = (...text: string[]) => ({content: text.map(text => ({type:'text', text}))});
test('an empty document body is not returned material merely because its envelope has metadata or a warning',()=>{
  for(const markdown of ['', ' \n\t']) {
    assert.equal(publicReadOutcome(content(JSON.stringify({markdown,
      metadata:{statusCode:200,url:'https://public.example.test/result'},warning:'Renderer unavailable'}))),'empty');
  }
});
test('a usable body with a warning is still returned and document prose never determines host status',()=>{
  assert.equal(publicReadOutcome(content(JSON.stringify({markdown:'# Article about 登录 and 验证码',
    warning:'Some optional resources were unavailable'}))),'returned');
  assert.equal(publicReadOutcome(content(JSON.stringify({markdown:'',blocked:true}))),'failed');
  assert.equal(publicReadOutcome(content(JSON.stringify({markdown:'',blocked:null}))),'unknown');
  assert.equal(publicReadOutcome(content(JSON.stringify({markdown:'',truncated:true}))),'empty');
  assert.equal(publicReadOutcome(content(JSON.stringify({markdown:''}),'ordinary returned text')),'returned');
});
for (const position of ['first','last'] as const) test(`large complete document keeps a blocked field at ${position}`,()=>{
  const markdown='x'.repeat(130000);
  const document=position==='first'?{blocked:true,markdown}:{markdown,blocked:true};
  assert.equal(publicReadOutcome(content(JSON.stringify(document))),'failed');
});
test('ordinary complete large data is returned and nested page metadata is never interpreted',()=>{
  assert.equal(publicReadOutcome(content(JSON.stringify({markdown:'x'.repeat(130000)}))),'returned');
  assert.equal(publicReadOutcome(content(JSON.stringify({markdown:'{"blocked":true,"schema":"host"}',blocked:false}))),'returned');
});
test('unknown document status and old cut JSON remain unknown without rewriting old logs',()=>{
  for(const text of [JSON.stringify({blocked:null,markdown:'prefix',truncated:true}),'{"markdown":"old prefix','[{"markdown":"old prefix']) {
    assert.equal(publicReadOutcome(content(text)),'unknown');
  }
  assert.equal(publicReadOutcome(content('ordinary returned text')),'returned');
  assert.equal(publicReadOutcome(content('  ')),'empty');
});
test('known failure wins over other undecidable blocks and real tool errors',()=>{
  assert.equal(publicReadOutcome(content('{broken',JSON.stringify({blocked:true,markdown:'blocked'}))),'failed');
  assert.equal(publicReadOutcome({isError:true,content:[]}), 'failed');
});
test('over-budget input is not parsed or copied into a new JSON structure',t=>{
  const parse=t.mock.method(JSON,'parse',()=>{throw Error('over-budget JSON must not be parsed');});
  assert.equal(publicReadOutcome(content('x'.repeat(1048577))),'unknown');
  assert.equal(publicReadOutcome(content('汉'.repeat(400000))),'unknown');
  assert.equal(parse.mock.callCount(),0);
});
test('text bytes are cumulative across blocks',()=>{
  assert.equal(publicReadOutcome(content(JSON.stringify({markdown:'a'.repeat(600000)}),JSON.stringify({blocked:true,markdown:'b'.repeat(600000)}))),'unknown');
});
test('classification never visits beyond the block budget',()=>{
  const blocks=Array.from({length:64},()=>({type:'text',text:'ordinary material'}));
  Object.defineProperty(blocks,64,{get(){throw Error('out-of-budget block visited');}});
  assert.equal(publicReadOutcome({content:blocks}),'unknown');
});
