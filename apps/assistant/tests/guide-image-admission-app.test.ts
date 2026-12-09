import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,dirname,resolve} from 'node:path';
import {randomBytes} from 'node:crypto';
import {crc32,deflateSync} from 'node:zlib';
import type {GenerateOptions,LlmModelInfo} from '@deepseek-ai/dsh-llm';
import type {SessionId} from '@deepseek-ai/dsh-session/types';
import {startAssistantHost} from '../src/host/host.ts';
import {listenAssistantApp} from '../src/server/app.ts';
import {InterjectionModel} from './support/interjection-model.ts';
import {openAppTestPage} from './support/app-page.ts';
import {imageFacilities} from './support/image-facilities.ts';

function png() {
  const chunk=(type:string,data:Uint8Array)=>{const payload=Buffer.concat([Buffer.from(type),data]),head=Buffer.alloc(4),tail=Buffer.alloc(4);head.writeUInt32BE(data.length);tail.writeUInt32BE(crc32(payload));return Buffer.concat([head,payload,tail]);};
  const header=Buffer.alloc(13);header.writeUInt32BE(2);header.writeUInt32BE(2,4);header[8]=8;header[9]=6;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',deflateSync(Buffer.alloc(18))),chunk('IEND',Buffer.alloc(0))]);
}

for(const supportsImage of [false,true])test(`busy image guidance: image admission ${supportsImage?'accepts before preemption':'refuses without preemption or losing the draft'}`,{timeout:30_000},async t=>{
  const root=await mkdtemp(join(tmpdir(),'aegis-guide-image-'));
  const model=new class extends InterjectionModel {
    readonly requests:GenerateOptions[]=[];
    override async resolveModel(provider:string,id:string):Promise<LlmModelInfo>{return{provider,id,name:'CONTROLLED IMAGE GUIDANCE',inputModalities:supportsImage?['text','image']:['text']};}
    override async listModels(provider:string):Promise<readonly LlmModelInfo[]>{return[await this.resolveModel(provider,'interjection')];}
    override async *stream(request:GenerateOptions){this.requests.push(request);yield* super.stream(request);}
  };
  const host=await startAssistantHost({dataRoot:root,skills:false,contextualTitles:false,model:{provider:'guide-image-fixture',model:'interjection'},prepare(ctx){ctx.inject(['llm'],child=>child.llm.registerAdapter(['guide-image-fixture'],model));}});
  assert.deepEqual((await host.llm.resolveModelInfo('guide-image-fixture','interjection')).inputModalities,supportsImage?['text','image']:['text'],'the exact model admission metadata, not only its advisory catalog, is controlled');
  const token=randomBytes(32).toString('hex'),app=await listenAssistantApp(host,token);
  const uploadEntered=Promise.withResolvers<void>(),releaseUpload=Promise.withResolvers<void>();
  let promptReply:unknown;
  const page=await openAppTestPage({origin:app.origin,token,initializeWindow:imageFacilities().initializeWindow,beforeRequest:async request=>{
    if(new URL(request.url).pathname==='/bridge/api/session/uploadFileBinary'){uploadEntered.resolve();await releaseUpload.promise;}
  },afterResponse:async(request,response)=>{if(new URL(request.url).pathname==='/bridge/api/session/prompt')promptReply=await response.clone().json();}});
  t.after(async()=>{releaseUpload.resolve();model.release.resolve();await page.close();await app.dispose();await host.fiber.dispose();assert.equal(dirname(resolve(root)),resolve(tmpdir()));await rm(root,{recursive:true,force:true});});
  await page.wait(()=>!!page.sessionId&&!page.button('new').disabled,'image guidance page ready');const sid=page.sessionId as SessionId;
  page.edit('讲讲计算机的发展');await page.wait(()=>!page.button('send').disabled,'initial prompt ready');page.button('send').click();await model.entered.promise;
  await page.wait(()=>page.input.value===''&&!page.button('stop').hidden,'old request held');
  const paste=new page.dom.window.Event('paste',{bubbles:true,cancelable:true});
  Object.defineProperty(paste,'clipboardData',{value:{items:[{kind:'file',type:'image/png',getAsFile:()=>new File([new Uint8Array(png())],'guide.png',{type:'image/png'})}]}});page.input.dispatchEvent(paste);
  page.edit('先看这张图');await page.wait(()=>page.element('image-items').querySelectorAll('.draft-image').length===1&&!page.button('send').disabled,'same image draft ready');
  assert.equal(page.button('send').ariaLabel,'立即引导');page.button('send').click();await uploadEntered.promise;
  assert.equal(model.cancelled,0,'a held upload is not an admitted new input');assert.equal(model.calls.length,1);
  releaseUpload.resolve();
  if(supportsImage){
    await page.wait(()=>model.requests.length===2&&page.button('stop').hidden&&page.input.value==='','accepted image guide completed');
    assert.equal(model.cancelled,1);assert.equal(model.requests[0]!.signal?.aborted,true);
    assert.equal(model.requests[1]!.messages.flatMap(message=>message.content).filter(block=>block.type==='image').length,1);
    assert.equal(page.element('image-items').querySelectorAll('.draft-image').length,0);
    const events=(await host.sessionQuery.readSession(sid)).events;
    assert.deepEqual(events.filter(event=>event.type==='turn/end').map(event=>event.data.reason.kind),['completed']);
    assert.deepEqual(events.filter(event=>event.type==='step/start').map(event=>event.data.turn),[1,1]);
    assert.equal(events.filter(event=>event.type==='user/message'&&event.data.source.kind==='user').length,2);
  }else{
    try{await page.wait(()=>page.element('status').textContent?.includes('不支持图片')===true,'formal image admission refusal',true);}
    catch(error){t.diagnostic(JSON.stringify({promptReply,cancelled:model.cancelled,calls:model.calls.length,status:page.element('status').textContent,draft:page.input.value,images:page.element('image-items').querySelectorAll('.draft-image').length}));throw error;}
    assert.equal(model.cancelled,0);assert.equal(model.requests[0]!.signal?.aborted,false);assert.equal(model.calls.length,1);
    assert.equal(page.input.value,'先看这张图');assert.equal(page.element('image-items').querySelectorAll('.draft-image').length,1);
    model.release.resolve();await page.wait(()=>page.rows('assistant').includes('interjection answer 1')&&page.button('stop').hidden,'old response still completes',true);
    const events=(await host.sessionQuery.readSession(sid)).events;
    assert.deepEqual(events.filter(event=>event.type==='turn/end').map(event=>event.data.reason.kind),['completed']);
    assert.equal(events.filter(event=>event.type==='user/message'&&event.data.source.kind==='user').length,1);
    assert.equal(model.calls.length,1);
  }
});
