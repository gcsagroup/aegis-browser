import {resolveObjectURL} from 'node:buffer';
import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomBytes} from 'node:crypto';
import {crc32,deflateSync} from 'node:zlib';
import {ToolCallId,type GenerateOptions,type StreamChunk} from '@deepseek-ai/dsh-llm';
import type {SessionEvent,SessionId} from '@deepseek-ai/dsh-session/types';
import {startAssistantHost} from '../src/host/host.ts';
import {listenAssistantApp} from '../src/server/app.ts';
import {installFindImages,type ImageRetriever} from '../src/host/find-images.ts';
import {readPublicImages} from '../src/images/public-images.ts';
import {PublicImageError} from '../src/images/public-image-fetch.ts';
import {defineTool} from '@deepseek-ai/dsh-tools';
import {FixtureModel} from './support/runtime.ts';
import {openAppTestPage} from './support/app-page.ts';

function png(width=1,height=1):Buffer {
  const chunk=(name:string,data:Buffer)=>{const tag=Buffer.from(name),size=Buffer.alloc(4),sum=Buffer.alloc(4);size.writeUInt32BE(data.length);sum.writeUInt32BE(crc32(Buffer.concat([tag,data])));return Buffer.concat([size,tag,data,sum]);};
  const info=Buffer.alloc(13);info.writeUInt32BE(width);info.writeUInt32BE(height,4);info[8]=8;info[9]=6;
  const rows=Buffer.alloc((width*4+1)*height);for(let y=0;y<height;y++)randomBytes(width*4).copy(rows,y*(width*4+1)+1);
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',info),chunk('IDAT',deflateSync(rows)),chunk('IEND',Buffer.alloc(0))]);
}
class PicturesModel extends FixtureModel {
  constructor(readonly number: number) {super();}
  override async listModels(provider:string){return [{provider,id:'fixture',name:'TEXT ONLY CONTROL',inputModalities:['text'] as const,context:{contextWindow:32768}}];}
  override async resolveModel(provider:string,id:string){return {provider,id,name:'TEXT ONLY CONTROL',inputModalities:['text'] as const,context:{contextWindow:32768}};}
  override async *stream(options:GenerateOptions):AsyncIterable<StreamChunk>{
    this.calls.push(options);
    if(this.calls.length<=2){const read=this.calls.length===1;
      yield {type:'block-start',index:0,blockType:'tool-call'};
      yield {type:'block-end',index:0,block:{type:'tool-call',id:ToolCallId(read?'public-source':'public-pictures'),
        name:read?'mcp__firecrawl-public__firecrawl_scrape':'find_images',
        arguments:JSON.stringify(read?{url:'https://publisher.example/page-0'}:{source_call_id:'public-source',image_urls:Array.from({length:this.number},(_,i)=>'https://cdn.example/picture-'+i+'.png')})}};
      yield {type:'finish',reason:{kind:'tool-calls'}};return;}
    const text=this.calls.length===3?'已找到公开图片。':'17';yield {type:'block-start',index:0,blockType:'text'};yield {type:'text-delta',index:0,text};yield {type:'block-end',index:0,block:{type:'text',text}};yield {type:'finish',reason:{kind:'stop'}};
  }
}
async function setup(t:TestContext,retrieve:ImageRetriever,number=1){
  const root=await mkdtemp(join(tmpdir(),'aegis-public-images-')),model=new PicturesModel(number);let sourceReads=0;
  const boot=()=>startAssistantHost({dataRoot:root,skills:false,contextualTitles:false,model:{provider:'fixture-only',model:'fixture'},prepare(ctx){
    ctx.inject(['llm'],child=>{child.llm.registerAdapter(['fixture-only'],model);});
    ctx.on('agent/created',({agent})=>{agent.ctx.tools.register(defineTool({name:'mcp__firecrawl-public__firecrawl_scrape',description:'TEST ONLY source page',
      parameters:{url:{type:'string',required:true}},output:{schema:{type:'string'},render:(_args,value)=>[{type:'text',text:value}]},
      execute:async()=>{sourceReads++;return JSON.stringify({markdown:Array.from({length:number},(_,i)=>'![公开照片 '+i+'](https://cdn.example/picture-'+i+'.png)').join('\n\n'),metadata:{sourceURL:'https://publisher.example/page-0',title:'公开照片来源'}});}
    }));return undefined;});
    installFindImages(ctx,retrieve);
  }});
  let host=await boot();const token=randomBytes(32).toString('hex');let app=await listenAssistantApp(host,token);
  const pages:Awaited<ReturnType<typeof openAppTestPage>>[]=[];
  t.after(async()=>{for(const page of pages)await page.close();await app.dispose();await host.fiber.dispose();await rm(root,{recursive:true,force:true});});
  const open=async(storage?:Record<string,string>)=>{const page=await openAppTestPage({origin:app.origin,token,storage,initializeWindow(window){Object.assign(window,{Blob});Object.assign(window.URL,{createObjectURL:URL.createObjectURL.bind(URL),revokeObjectURL:URL.revokeObjectURL.bind(URL)});}});pages.push(page);await page.wait(()=>!!page.sessionId&&!page.button('new').disabled&&page.element('status').textContent==='','actual image Client ready');return page;};
  const send=async(page:Awaited<ReturnType<typeof openAppTestPage>>,text:string)=>{page.edit(text);await page.wait(()=>!page.button('send').disabled,'actual model catalog and send control ready');page.button('send').click();};
  const events=async(id:string)=>(await host.sessionController.page({address:{kind:'session',sessionId:id as SessionId},maxMessages:100},AbortSignal.timeout(5000))).records.flatMap(row=>row.type==='event'?[row.event as SessionEvent]:[]);
  const cold=async()=>{for(const page of pages)await page.close();pages.length=0;await app.dispose();await host.fiber.dispose();host=await boot();app=await listenAssistantApp(host,token);};
  return {get host(){return host;},model,open,events,cold,send,sourceReads:()=>sourceReads};
}

test('HTTP image failures remain distinguishable in actual model feedback without changing attachment metadata', {timeout:30000},async t=>{
  const statuses=[403,404,503];let index=0;
  const h=await setup(t,async()=>{throw new PublicImageError('http',statuses[index++]);},3),page=await h.open();
  await h.send(page,'给我看看公开照片');await page.wait(()=>h.model.calls.length===3&&page.button('stop').hidden,'failed retrieval settles');
  const result=(await h.events(page.sessionId)).find(e=>e.type==='tool/result'&&e.data.message.toolCallId==='public-pictures');assert.ok(result?.type==='tool/result');
  const text=result.data.message.content.find(block=>block.type==='text');assert.ok(text?.type==='text');
  const feedback=JSON.parse(text.text);
  assert.deepEqual(feedback.failures,statuses.map((status,i)=>({image_url:`https://cdn.example/picture-${i}.png`,code:'http',http_status:status})));
  assert.equal(feedback.skipped,3);assert.deepEqual(feedback.images,[]);
  assert.equal(readPublicImages(result.data.meta)?.images.length,0,'existing strict metadata parser still accepts the receipt');
  assert.equal('failures' in (result.data.meta as object),false,'diagnostics are model feedback, not attachment authority');
  assert.match(JSON.stringify(h.model.calls[2]!.messages),/http_status/);
});

test('text-only model finds and displays durable images, reopens the same SID, then chats without image input', {timeout:35000},async t=>{
  const h=await setup(t,async()=>({mediaType:'image/png',data:png(800,800)}));let page=await h.open();
  await h.send(page,'给我看看公开照片');
  await page.wait(()=>page.rows('assistant').join('').includes('已找到公开图片。')&&!!page.element('messages').querySelector('.public-images img:not([hidden])'),'Host attachment is delivered to the inline picture');
  const id=page.sessionId,events=await h.events(id),result=events.find(e=>e.type==='tool/result'&&e.data.message.toolCallId==='public-pictures');assert.ok(result?.type==='tool/result');
  const receipt=readPublicImages(result.data.meta);assert.equal(receipt?.images.length,1);assert.ok(receipt!.images[0]!.attachment.bytes>1048576,'the actual normalized image exceeds 1 MiB');assert.ok(result.data.message.content.every(block=>block.type==='text'),'picture presentation never becomes image input');
  assert.equal(JSON.stringify(h.model.calls[2]!.messages).includes('sha256:'),false,'private attachment metadata is absent from the model history');
  assert.equal(resolveObjectURL(page.element('messages').querySelector<HTMLImageElement>('.public-images img')!.src)?.size,receipt!.images[0]!.attachment.bytes,'actual HTTP bytes reach the UI Blob; JSDOM does not prove pixel decoding');
  assert.equal(page.element('messages').querySelector('.public-images a')?.getAttribute('href'),'https://publisher.example/page-0');
  const storage=page.storage();await h.cold();
  page=await h.open(storage);await page.wait(()=>!!page.element('messages').querySelector('.public-images img:not([hidden])'),'durable tool image >1 MiB loads after actual Host disposal and restart');assert.equal(page.sessionId,id);
  await h.send(page,'7加10呢');await page.wait(()=>page.rows('assistant').join('').includes('17'),'same-session ordinary followup');
  assert.equal(page.sessionId,id);assert.equal(h.sourceReads(),1);assert.equal(h.model.calls.length,4);
  assert.ok(h.model.calls.every(call=>!JSON.stringify(call.messages).includes('sha256:')),'all model history remains text-only');
  const ends=(await h.events(id)).filter(e=>e.type==='turn/end');assert.equal(ends.length,2);assert.ok(ends.every(e=>e.type==='turn/end'&&e.data.reason.kind==='completed'));
});

test('image decoder rejects malformed and oversized pixel input before publishing any successful picture', {timeout:30000},async t=>{
  let index=0;const h=await setup(t,async()=>({mediaType:'image/png',data:index++===0?Buffer.from('not an image'):png(20000)}),2),page=await h.open();
  await h.send(page,'图片');await page.wait(()=>page.rows('assistant').join('').includes('已找到公开图片。'),'formal completion after refused image bytes');
  const result=(await h.events(page.sessionId)).find(e=>e.type==='tool/result'&&e.data.message.toolCallId==='public-pictures');assert.ok(result?.type==='tool/result');
  const receipt=readPublicImages(result.data.meta);assert.equal(receipt?.images.length,0);assert.equal(receipt?.skipped,2);assert.equal(page.element('messages').querySelector('.public-images .image-thumbnail'),null);
});

test('local tool deadline preserves already committed pictures in a text-only result', {timeout:35000},async t=>{
  const local=new AbortController(),timeout=AbortSignal.timeout.bind(AbortSignal);
  t.mock.method(AbortSignal,'timeout',(ms:number)=>ms===20000?local.signal:timeout(ms));
  let attempts=0;
  const h=await setup(t,async(_url,signal)=>{
    if(attempts++===0)return {mediaType:'image/png',data:png()};
    setImmediate(()=>local.abort(new DOMException('Test local deadline','TimeoutError')));
    return await new Promise<never>((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));
  },2),page=await h.open();
  await h.send(page,'图片');await page.wait(()=>page.rows('assistant').join('').includes('已找到公开图片。'),'completed with actual partial images');
  const result=(await h.events(page.sessionId)).find(e=>e.type==='tool/result'&&e.data.message.toolCallId==='public-pictures');assert.ok(result?.type==='tool/result');
  const receipt=readPublicImages(result.data.meta);assert.equal(receipt?.images.length,1);assert.equal(receipt?.skipped,1);
  assert.ok(result.data.message.content.every(block=>block.type==='text'));assert.match(JSON.stringify(result.data.message.content),/已取得图片/);
});

test('caller Stop during a second fetch publishes no partial picture receipt and does not resume the tool', {timeout:35000},async t=>{
  let attempts=0,canceled=0;
  const h=await setup(t,async(_url,signal)=>{
    if(attempts++===0)return {mediaType:'image/png',data:png()};
    return await new Promise<never>((_,reject)=>signal.addEventListener('abort',()=>{canceled++;reject(signal.reason);},{once:true}));
  },2),page=await h.open();
  await h.send(page,'图片');await page.wait(()=>attempts===2,'second fetch entered');
  h.host.sessionController.cancel({sessionId:page.sessionId as SessionId});
  await page.wait(async()=>canceled===1&&(await h.events(page.sessionId)).some(e=>e.type==='turn/end'),'formal stop after picture fetch cancellation');
  const events=await h.events(page.sessionId),result=events.find(e=>e.type==='tool/result'&&e.data.message.toolCallId==='public-pictures');
  assert.ok(result?.type==='tool/result');assert.equal(readPublicImages(result.data.meta),undefined);assert.equal(result.data.message.isError,true);
  assert.equal(page.element('messages').querySelector('.public-images .image-thumbnail'),null);assert.equal(attempts,2);assert.equal(h.model.calls.length,2);
  const end=events.find(e=>e.type==='turn/end');assert.ok(end?.type==='turn/end');assert.equal(end.data.reason.kind,'aborted');
});
