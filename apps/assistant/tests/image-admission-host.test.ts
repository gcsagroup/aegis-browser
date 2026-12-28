import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,dirname,resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
import {crc32,deflateSync} from 'node:zlib';
import {setTimeout as delay} from 'node:timers/promises';
import {LlmAdapter,ToolCallId,createUserMessage,type GenerateOptions,type StreamChunk,type LlmModelInfo,type LlmResolvedModelInfo} from '@deepseek-ai/dsh-llm';
import {defineTool} from '@deepseek-ai/dsh-tools';
import type {SessionRequestId} from '@deepseek-ai/dsh-api-session-controller/types';
import {startAssistantHost} from '../src/host/host.ts';
import {prepareImageAdmission} from '../src/host/image-admission.ts';
import {editQuestion} from '../src/host/edit-question.ts';
import {executeRegeneration} from '../src/host/regeneration.ts';

function png(pixel:number){
  const chunk=(type:string,data:Buffer)=>{const payload=Buffer.concat([Buffer.from(type),data]),head=Buffer.alloc(4),tail=Buffer.alloc(4);
    head.writeUInt32BE(data.length);tail.writeUInt32BE(crc32(payload));return Buffer.concat([head,payload,tail]);};
  const header=Buffer.alloc(13);header.writeUInt32BE(1);header.writeUInt32BE(1,4);header[8]=8;header[9]=6;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',deflateSync(Buffer.from([0,pixel,pixel,pixel,255]))),chunk('IEND',Buffer.alloc(0))]);
}
const image=(pixel:number)=>({type:'image' as const,mediaType:'image/png' as const,data:png(pixel).toString('base64')});
class Model extends LlmAdapter {
  calls:GenerateOptions[]=[];
  override async listModels(provider:string):Promise<readonly LlmModelInfo[]>{return ['text','vision','legacy'].map(id=>({provider,id,name:'CONTROLLED '+id}));}
  override async resolveModel(provider:string,model:string):Promise<LlmResolvedModelInfo>{
    const inputModalities:LlmResolvedModelInfo['inputModalities']=model==='legacy'?undefined:model==='vision'?['text','image']:['text'];
    return {provider,id:model,name:'CONTROLLED',context:{contextWindow:262144},...inputModalities===undefined?{}:{inputModalities}};
  }
  override async *stream(options:GenerateOptions):AsyncIterable<StreamChunk>{
    this.calls.push(options);yield {type:'block-start',index:0,blockType:'text'};
    yield {type:'block-end',index:0,block:{type:'text',text:'CONTROLLED ANSWER'}};yield {type:'finish',reason:{kind:'stop'}};
  }
}
async function fixture(t:TestContext,selection='text'){
  const base=tmpdir(),root=await mkdtemp(join(base,'aegis-image-admission-'));let model=new Model();
  const boot=()=>startAssistantHost({dataRoot:root,model:{provider:'controlled-image',model:selection},skills:false,contextualTitles:false,compaction:{auto:false},
    prepare(ctx){ctx.inject(['llm'],child=>child.llm.registerAdapter(['controlled-image'],model));}});
  let host=await boot(),observations=0;
  const local=()=>{
    host.localVision.ready=async signal=>{signal.throwIfAborted();return true;};host.localVision.available=()=>true;
    const state=host.localVision.state.bind(host.localVision);host.localVision.state=()=>({...state(),enabled:true,installed:true});
    host.localVision.observe=async({image,signal})=>{signal.throwIfAborted();await host.attachments.readImage(image,signal);observations++;
      return {kind:'local-visual-observation',text:'CONTROLLED OBSERVATION '+observations,packageId:'controlled-package',elapsedMs:1,validate(){signal.throwIfAborted();}};};
  };local();
  const {sessionId}=await host.sessionController.create({});let result=await host.sessionController.resolveAgent(sessionId);assert.ok('agent'in result);let agent=result.agent;
  t.after(async()=>{await host.fiber.dispose();assert.equal(dirname(resolve(root)),resolve(base));await rm(root,{recursive:true,force:true});});
  const events=async()=>{using observed=await host.sessionQuery.observeSession(agent.id,{projectionMode:'none'});return [...observed.events];};
  const settle=async(turn:number)=>{const timeout=AbortSignal.timeout(10000);for(;;){const all=await events();if(all.some(e=>e.type==='turn/end'&&e.data.turn===turn)){await agent.whenIdle();return all;}
    await delay(5,undefined,{signal:timeout});}};
  const send=(content:Parameters<typeof host.sessionController.prompt>[0]['content'],signal=AbortSignal.timeout(10000),requestId=randomUUID() as SessionRequestId)=>
    host.sessionController.prompt({sessionId:agent.id,content,mode:'queue',requestId},signal);
  return {get host(){return host;},get agent(){return agent;},get model(){return model;},get observations(){return observations;},events,settle,send,
    async reopen(){await host.fiber.dispose();model=new Model();host=await boot();local();result=await host.sessionController.resolveAgent(sessionId);assert.ok('agent'in result);agent=result.agent;}};
}
const observations=(call:GenerateOptions)=>call.messages.flatMap(message=>message.content).filter(block=>block.type==='text'&&block.text.includes('CONTROLLED OBSERVATION'));
const hasImages=(call:GenerateOptions)=>call.messages.some(message=>message.content.some(block=>block.type==='image'));
function requestImageTool(h:Awaited<ReturnType<typeof fixture>>,args:Record<string,unknown>){
  const id=ToolCallId(randomUUID()),before=h.model.calls.length,stream=h.model.stream.bind(h.model);
  h.model.stream=async function*(options){
    if(h.model.calls.length===before){
      h.model.calls.push(options);assert.ok(options.tools?.some(tool=>tool.name==='read_image'),'the real first-step catalog must offer the image reader');
      yield {type:'block-start',index:0,blockType:'tool-call'};
      yield {type:'block-end',index:0,block:{type:'tool-call',id,name:'read_image',arguments:JSON.stringify(args)}};
      yield {type:'finish',reason:{kind:'tool-calls'}};return;
    }
    yield* stream(options);
  };
  return id;
}
function imageToolResult(events:Awaited<ReturnType<Awaited<ReturnType<typeof fixture>>['events']>>,id:string){
  const result=events.find(event=>event.type==='tool/result'&&event.data.message.toolCallId===id);
  assert.ok(result?.type==='tool/result');return result.data.message;
}
function imageMessage(events:Awaited<ReturnType<Awaited<ReturnType<typeof fixture>>['events']>>){
  const message=events.find(event=>event.type==='user/message'&&event.data.content.some(block=>block.type==='image'));
  assert.ok(message?.type==='user/message');const block=message.data.content.find(block=>block.type==='image');assert.ok(block?.type==='image');return {message,ref:block.attachment};
}

for(const mode of ['vision','legacy'])test('image admission keeps native/unspecified capability and never calls auxiliary: '+mode,{timeout:20000},async t=>{
  const h=await fixture(t,mode);h.host.localVision.ready=async()=>{throw Error('native must not await local readiness');};
  await h.send([image(1)]);const events=await h.settle(1);
  assert.equal(h.observations,0);assert.equal(hasImages(h.model.calls[0]!),true);
  assert.ok(events.some(e=>e.type==='user/message'&&e.data.source.kind==='user'&&e.data.content.some(b=>b.type==='image')));
});

test('text primary sees durable observations and official placeholders; 1+1 and cold reopen never reanalyze old images',{timeout:30000},async t=>{
  const h=await fixture(t);await h.send([{type:'text',text:'first image'},image(1)]);await h.settle(1);
  await h.send([{type:'text',text:'second image'},image(2)]);let events=await h.settle(2);
  assert.equal(h.observations,2);assert.ok(h.model.calls.every(call=>!hasImages(call)));
  assert.ok(observations(h.model.calls[0]!).some(b=>b.type==='text'&&b.text.includes('CONTROLLED OBSERVATION 1')));
  assert.ok(observations(h.model.calls[1]!).some(b=>b.type==='text'&&b.text.includes('CONTROLLED OBSERVATION 2')));
  const originals=events.filter(e=>e.type==='user/message'&&e.data.source.kind==='user');
  assert.equal(originals.filter(e=>e.type==='user/message'&&e.data.content.some(b=>b.type==='image')).length,2);
  assert.ok(originals.every(e=>e.type==='user/message'&&'imageAdmission'in e.data.source));
  assert.equal(events.filter(e=>e.type==='user/message'&&e.data.source.kind==='aegis-image-observation').length,2);
  await h.reopen();h.host.localVision.observe=async()=>{throw Error('formal observations must survive cold reopen');};
  await h.send([{type:'text',text:'compare both earlier images'}]);events=await h.settle(3);
  assert.equal(h.observations,2);assert.equal(hasImages(h.model.calls[0]!),false);
  assert.ok(observations(h.model.calls[0]!).some(b=>b.type==='text'&&b.text.includes('CONTROLLED OBSERVATION 1')));
  assert.equal(events.filter(e=>e.type==='user/message'&&e.data.source.kind==='aegis-image-observation').length,2);
});

test('ordinary followups with retained native images never start implicit auxiliary inference',{timeout:20000},async t=>{
  const h=await fixture(t,'vision');await h.send([image(3)]);await h.settle(1);assert.equal(h.observations,0);
  h.agent.model.select({provider:'controlled-image',model:'text'});await h.send([{type:'text',text:'read earlier image'}]);await h.settle(2);
  assert.equal(h.observations,0);assert.equal(hasImages(h.model.calls[1]!),false);assert.equal(observations(h.model.calls[1]!).length,0);
  await h.send([{type:'text',text:'continue'}]);await h.settle(3);assert.equal(h.observations,0);
});

test('an official image/offload decision does not resurrect an old image through auxiliary vision',{timeout:20000},async t=>{
  const h=await fixture(t,'vision');await h.send([image(14)]);const events=await h.settle(1);
  const original=events.find(e=>e.type==='user/message'&&e.data.content.some(b=>b.type==='image'));assert.ok(original?.type==='user/message');
  h.agent.session.append('image/offload',{targets:[{seq:original.seq,imageIndexes:[0]}]});
  h.agent.model.select({provider:'controlled-image',model:'text'});
  h.host.localVision.ready=async()=>{throw Error('offloaded history must not check or start auxiliary vision');};
  await h.send([{type:'text',text:'continue after official image offload'}]);const final=await h.settle(2);
  assert.equal(h.observations,0);assert.equal(observations(h.model.calls[1]!).length,0);assert.equal(hasImages(h.model.calls[1]!),false);
  assert.equal(final.filter(e=>e.type==='image/offload').length,1);
  assert.equal(final.filter(e=>e.type==='user/message'&&e.data.source.kind==='aegis-image-observation').length,0);
});

for(const mode of ['unavailable','failed'])test('ordinary text never retries an unobserved historical image: '+mode,{timeout:20000},async t=>{
  const h=await fixture(t,'vision');await h.send([image(15)]);await h.settle(1);h.agent.model.select({provider:'controlled-image',model:'text'});
  let attempts=0;h.host.localVision.available=()=>mode!=='unavailable';
  h.host.localVision.observe=async()=>{attempts++;throw Error('controlled historical observation failure');};
  await h.send([{type:'text',text:'a new ordinary text question'}]);const events=await h.settle(2);
  const end=events.findLast(e=>e.type==='turn/end');assert.ok(end?.type==='turn/end');assert.equal(end.data.reason.kind,'completed');
  assert.equal(attempts,0);assert.equal(hasImages(h.model.calls[1]!),false);assert.equal(observations(h.model.calls[1]!).length,0);
  await h.send([{type:'text',text:'17乘19是多少'}]);await h.settle(3);assert.equal(attempts,0);
});

test('unobserved legacy image does not delay or discard the new observation in an accepted 1+1 request',{timeout:20000},async t=>{
  const h=await fixture(t,'vision');await h.send([image(16)]);const events=await h.settle(1);
  const old=events.find(e=>e.type==='user/message'&&e.data.content.some(b=>b.type==='image'));assert.ok(old?.type==='user/message');
  const original=old.data.content.find(b=>b.type==='image');assert.ok(original?.type==='image');
  h.agent.model.select({provider:'controlled-image',model:'text'});const observe=h.host.localVision.observe.bind(h.host.localVision);let oldAttempts=0;
  h.host.localVision.observe=async input=>{if(input.image.attachmentId===original.attachment.attachmentId){oldAttempts++;throw Error('controlled old image failure');}return observe(input);};
  await h.send([{type:'text',text:'compare the new image with the old one'},image(17)]);const final=await h.settle(2);
  const end=final.findLast(e=>e.type==='turn/end');assert.ok(end?.type==='turn/end');assert.equal(end.data.reason.kind,'completed');
  assert.equal(h.observations,1);assert.equal(oldAttempts,0);
  assert.ok(observations(h.model.calls[1]!).some(b=>b.type==='text'&&b.text.includes('CONTROLLED OBSERVATION 1')));
});

test('formal screenshot-shaped tool images do not trigger hidden historical inference',{timeout:20000},async t=>{
  const h=await fixture(t,'vision'),ref=await h.host.attachments.saveImage({data:png(18),mediaType:'image/png'}),stream=h.model.stream.bind(h.model);
  h.host.tools.register(defineTool({name:'controlled_native_screenshot',description:'CONTROLLED screenshot ImageBlock fixture',parameters:{},
    output:{schema:{type:'string'},render:(_args:unknown,_value:string)=>[{type:'image',attachment:ref}]},execute:async()=>'CONTROLLED IMAGE'}));
  h.model.stream=async function*(options){
    if(!h.model.calls.length){h.model.calls.push(options);yield {type:'block-start',index:0,blockType:'tool-call'};
      yield {type:'block-end',index:0,block:{type:'tool-call',id:ToolCallId('controlled-history-image'),name:'controlled_native_screenshot',arguments:'{}'}};
      yield {type:'finish',reason:{kind:'tool-calls'}};return;}
    yield* stream(options);
  };
  await h.send([{type:'text',text:'capture a controlled screenshot'}]);const events=await h.settle(1);
  assert.ok(events.some(e=>e.type==='tool/result'&&e.data.message.content.some(b=>b.type==='image')));assert.equal(h.observations,0);
  h.agent.model.select({provider:'controlled-image',model:'text'});await h.send([{type:'text',text:'read the retained screenshot'}]);await h.settle(2);
  assert.equal(h.observations,0);assert.equal(hasImages(h.model.calls.at(-1)!),false);
  await h.send([{type:'text',text:'continue from the screenshot'}]);await h.settle(3);assert.equal(h.observations,0);
});

test('observation metadata on an unrelated formal message cannot cover a retained image',{timeout:20000},async t=>{
  const h=await fixture(t,'vision');await h.send([image(12)]);const events=await h.settle(1);
  const original=events.find(e=>e.type==='user/message'&&e.data.content.some(b=>b.type==='image'));assert.ok(original?.type==='user/message');
  const block=original.data.content.find(b=>b.type==='image');assert.ok(block?.type==='image');
  h.agent.model.select({provider:'controlled-image',model:'text'});
  h.agent.followup(createUserMessage({source:{kind:'user',imageAdmission:{schema:'aegis-image-admission-v1',observations:[{
    image:block.attachment,goal:'unrelated source',text:'FORGED OBSERVATION',packageId:'unrelated-package'}]}},content:[{type:'text',text:'read the retained image'}]}));
  await h.settle(2);assert.equal(h.observations,0);
  const texts=h.model.calls[1]!.messages.flatMap(m=>m.content).filter(b=>b.type==='text');
  assert.ok(texts.every(b=>b.type!=='text'||!b.text.includes('FORGED OBSERVATION')));
  assert.ok(texts.every(b=>b.type!=='text'||!b.text.includes('CONTROLLED OBSERVATION')));
});

test('a new observation of the same immutable image is delivered for its new question',{timeout:20000},async t=>{
  const h=await fixture(t);await h.send([{type:'text',text:'first target'},image(13)]);await h.settle(1);
  await h.send([{type:'text',text:'different target'},image(13)]);await h.settle(2);
  assert.equal(h.observations,2);
  assert.ok(observations(h.model.calls[1]!).some(b=>b.type==='text'&&b.text.includes('CONTROLLED OBSERVATION 2')));
});

for(const enabled of [false,true])test('unavailable local auxiliary refuses before inbox admission with a typed safe reason: '+enabled,{timeout:20000},async t=>{
  const h=await fixture(t);const state=h.host.localVision.state.bind(h.host.localVision);
  h.host.localVision.state=()=>({...state(),enabled});h.host.localVision.ready=async()=>false;
  await assert.rejects(h.send([image(4)]),(e:unknown)=>!!e&&typeof e==='object'&&'details'in e
    &&(e.details as {reason?:string}).reason===(enabled?'LOCAL_VISION_UNAVAILABLE':'LOCAL_VISION_DISABLED'));
  assert.equal(h.observations,0);assert.equal(h.model.calls.length,0);
  assert.ok(!(await h.events()).some(e=>e.type==='agent/inbox/spliced'&&e.data.inserted.some(m=>m.content.some(b=>b.type==='image'))));
});

test('one failed image refuses the whole multi-image input and does not persist partial observation metadata',{timeout:20000},async t=>{
  const h=await fixture(t);let calls=0;const observe=h.host.localVision.observe.bind(h.host.localVision);
  h.host.localVision.observe=async input=>{if(++calls===2)throw Error('controlled private failure must not escape');return observe(input);};
  await assert.rejects(h.send([image(5),image(6)]),(e:unknown)=>!!e&&typeof e==='object'&&'details'in e&&(e.details as {reason?:string}).reason==='LOCAL_VISION_FAILED');
  assert.equal(calls,2);assert.equal(h.model.calls.length,0);
  assert.ok(!(await h.events()).some(e=>e.type==='user/message'||e.type==='agent/inbox/spliced'));
});

test('Stop refuses a pending auxiliary result and late completion cannot enqueue',{timeout:20000},async t=>{
  const h=await fixture(t),entered=Promise.withResolvers<void>(),release=Promise.withResolvers<void>();t.after(()=>release.resolve());
  const observe=h.host.localVision.observe.bind(h.host.localVision);h.host.localVision.observe=async input=>{entered.resolve();await release.promise;return observe(input);};
  const controller=new AbortController(),pending=h.send([image(7)],controller.signal);await entered.promise;controller.abort();
  await assert.rejects(pending);release.resolve();await delay(5);
  assert.equal(h.model.calls.length,0);assert.ok(!(await h.events()).some(e=>e.type==='user/message'||e.type==='agent/inbox/spliced'));
});

test('all image observations share one total deadline instead of resetting a per-image budget',{timeout:20000},async t=>{
  const h=await fixture(t),timeout=AbortSignal.timeout.bind(AbortSignal),deadline=new AbortController();let budgets=0;
  t.mock.method(AbortSignal,'timeout',(ms:number)=>{if(ms!==90000)return timeout(ms);budgets++;return deadline.signal;});
  const signals:AbortSignal[]=[],observe=h.host.localVision.observe.bind(h.host.localVision);let calls=0;
  h.host.localVision.observe=async input=>{signals.push(input.signal);if(++calls===1)return observe(input);deadline.abort(new DOMException('controlled total deadline','TimeoutError'));input.signal.throwIfAborted();throw Error('unreachable');};
  await assert.rejects(h.send([image(8),image(9)]),(e:unknown)=>!!e&&typeof e==='object'&&'details'in e&&(e.details as {reason?:string}).reason==='LOCAL_VISION_FAILED');
  assert.equal(budgets,1);assert.equal(new Set(signals).size,1);assert.equal(calls,2);assert.equal(h.model.calls.length,0);
});

test('native allow still validates model and configuration generation before enqueue',{timeout:20000},async t=>{
  const h=await fixture(t,'vision'),content=[{type:'image' as const,attachment:await h.host.attachments.saveImage({data:png(10),mediaType:'image/png'})}];
  const decision=await prepareImageAdmission(h.host,{agent:h.agent,model:h.agent.model.current()!,content,signal:AbortSignal.timeout(5000)});
  assert.equal(decision.sourceMetadata,undefined);assert.equal(decision.validate?.(),undefined);
  h.agent.model.select({provider:'controlled-image',model:'text'});assert.throws(()=>decision.validate?.());
  h.agent.model.select({provider:'controlled-image',model:'vision'});
  const next=await prepareImageAdmission(h.host,{agent:h.agent,model:h.agent.model.current()!,content});
  const describe=h.host.settings.describe.bind(h.host.settings);t.mock.method(h.host.settings,'describe',()=>describe().map(row=>row.ns==='model-providers'?{...row,revision:row.revision+1}:row));
  assert.throws(()=>next.validate?.());assert.equal(h.observations,0);
});

for(const mode of ['text','vision'])test('edit and regeneration share image preparation and retain original image blocks: '+mode,{timeout:30000},async t=>{
  const h=await fixture(t,'vision');await h.send([{type:'text',text:'original question'},image(11)]);const events=await h.settle(1);
  const original=events.find(e=>e.type==='user/message'&&e.data.source.kind==='user');assert.ok(original?.type==='user/message');
  const end=events.findLast(e=>e.type==='turn/end');assert.ok(end?.type==='turn/end');
  h.agent.model.select({provider:'controlled-image',model:mode});
  const retried=await executeRegeneration(h.host,h.agent.id,{actionId:'image-regen',endedTurn:1,endSeq:Number(end.seq)},AbortSignal.timeout(15000));
  assert.equal(retried.kind,'success');await h.settle(2);
  const childId=await editQuestion(h.host,h.agent.id,{actionId:'image-edit',messageId:original.data.id,text:'edited question'},AbortSignal.timeout(15000));
  const target=await h.host.sessionController.resolveAgent(childId);assert.ok('agent'in target);await target.agent.whenIdle();
  using child=await h.host.sessionQuery.observeSession(childId,{projectionMode:'none'});
  const edited=child.events.find(e=>e.type==='user/message'&&e.data.source.kind==='user'&&'aegisEdit'in e.data.source);assert.ok(edited?.type==='user/message');
  assert.deepEqual(edited.data.content.filter(b=>b.type==='image'),original.data.content.filter(b=>b.type==='image'));
  assert.equal(h.observations,mode==='text'?2:0);
  assert.ok(h.model.calls.slice(1).every(call=>hasImages(call)===(mode==='vision')));
});

test('text selection with image history allows new text but image edits and regeneration still require image admission',{timeout:30000},async t=>{
  const h=await fixture(t,'vision');await h.send([{type:'text',text:'original image question'},image(16)]);const before=await h.settle(1);
  const original=before.find(e=>e.type==='user/message'&&e.data.source.kind==='user'),end=before.findLast(e=>e.type==='turn/end');
  assert.ok(original?.type==='user/message');assert.ok(end?.type==='turn/end');
  const state=h.host.localVision.state.bind(h.host.localVision);h.host.localVision.state=()=>({...state(),enabled:false});
  h.host.localVision.ready=async()=>false;h.host.localVision.available=()=>false;
  await h.host.sessionController.selectModel({sessionId:h.agent.id,provider:'controlled-image',model:'text'});
  const retry=await executeRegeneration(h.host,h.agent.id,{actionId:'disabled-image-regen',endedTurn:1,endSeq:Number(end.seq)},AbortSignal.timeout(10000));
  assert.equal(retry.kind,'error');
  await assert.rejects(editQuestion(h.host,h.agent.id,{actionId:'disabled-image-edit',messageId:original.data.id,text:'changed image question'},AbortSignal.timeout(10000)),/不支持图片/);
  assert.equal(h.model.calls.length,1);assert.equal(h.observations,0);
  const rejected=await h.events();assert.equal(rejected.some(e=>e.type==='agent/inbox/spliced'&&e.data.inserted.some(m=>m.source.kind==='aegis-regeneration')),false);
  assert.deepEqual(rejected.find(e=>e.type==='user/message'&&e.seq===original.seq),original,'refused image actions retain original history');
  await h.send([{type:'text',text:'13加8是多少'}]);const after=await h.settle(2);
  assert.equal(after.findLast(e=>e.type==='turn/end')?.data.reason.kind,'completed');assert.equal(h.model.calls.length,2);assert.equal(hasImages(h.model.calls[1]!),false);assert.equal(h.observations,0);
});

test('read_image list is available on the first image step and never infers pixels',{timeout:20000},async t=>{
  const h=await fixture(t,'vision'),id=requestImageTool(h,{operation:'list'});
  h.host.localVision.observe=async()=>{throw Error('listing must not start local inference');};
  await h.send([{type:'text',text:'我发了什么图片？'},image(30)]);const events=await h.settle(1),{ref}=imageMessage(events);
  const result=imageToolResult(events,id);assert.notEqual(result.isError,true);
  const text=result.content.find(block=>block.type==='text');assert.ok(text?.type==='text');
  const listed=JSON.parse(text.text);assert.equal(listed.status,'listed');assert.equal(listed.images.length,1);
  assert.equal(listed.images[0].image_id,ref.attachmentId,'list must provide the complete official ID, not a guessed prefix');
  assert.equal(listed.next_offset,null);assert.equal(h.observations,0);
});

test('read_image native path returns original pixels and ignores enabled auxiliary',{timeout:20000},async t=>{
  const h=await fixture(t,'vision');await h.send([image(31)]);const initial=await h.settle(1),{ref}=imageMessage(initial);
  h.host.localVision.observe=async()=>{throw Error('vision primary must not use fallback');};
  const id=requestImageTool(h,{operation:'observe',image_id:ref.attachmentId,question:'再看看这张图。'});
  await h.send([{type:'text',text:'再看看这张图。'}]);const events=await h.settle(2),result=imageToolResult(events,id);
  assert.notEqual(result.isError,true);const returned=result.content.filter(block=>block.type==='image');assert.equal(returned.length,1);
  assert.equal(returned[0]!.attachment.attachmentId,ref.attachmentId);assert.equal(hasImages(h.model.calls.at(-1)!),true);assert.equal(h.observations,0);
});

test('read_image resolves a complete digest only within the retained session',{timeout:30000},async t=>{
  const h=await fixture(t,'vision');await h.send([image(31),image(32)]);
  const {ref}=imageMessage(await h.settle(1));
  assert.match(ref.attachmentId,/^sha256:[a-f0-9]{64}$/);
  const digest=ref.attachmentId.slice(7);
  let turn=1;
  const observe=async(image_id:string)=>{
    const id=requestImageTool(h,{operation:'observe',image_id,question:'Read this image'});
    await h.send([{type:'text',text:'Read this image'}]);
    return imageToolResult(await h.settle(++turn),id);
  };
  for(const invalid of [digest.slice(0,8),digest.slice(0,-1),digest.slice(0,-1)+(digest.endsWith('0')?'1':'0')]){
    const result=await observe(invalid);
    assert.equal(result.isError,true);assert.equal(result.content.some(block=>block.type==='image'),false);
  }
  const result=await observe(digest);
  assert.notEqual(result.isError,true);
  assert.deepEqual(result.content.filter(block=>block.type==='image').map(block=>block.attachment.attachmentId),[ref.attachmentId]);
});

test('read_image text path publishes one official observation result without auxiliary user duplication',{timeout:20000},async t=>{
  const h=await fixture(t,'vision');await h.send([image(32)]);const initial=await h.settle(1),{ref}=imageMessage(initial);
  h.agent.model.select({provider:'controlled-image',model:'text'});
  const id=requestImageTool(h,{operation:'observe',image_id:ref.attachmentId,question:'图里有什么？'});
  await h.send([{type:'text',text:'图里有什么？'}]);let events=await h.settle(2),result=imageToolResult(events,id);
  assert.notEqual(result.isError,true);assert.equal(result.content.some(block=>block.type==='image'),false);assert.equal(h.observations,1);
  assert.ok(result.content.some(block=>block.type==='text'&&block.text.includes('CONTROLLED OBSERVATION 1')));
  assert.equal(hasImages(h.model.calls.at(-1)!),false);
  assert.equal(events.filter(event=>event.type==='user/message'&&event.data.source.kind==='aegis-image-observation').length,0);
  await h.send([{type:'text',text:'13加8是多少'}]);events=await h.settle(3);assert.equal(h.observations,1,'ordinary followup must not re-read a historical image');
  assert.equal(events.filter(event=>event.type==='tool/result'&&event.data.message.toolCallId===id).length,1);
});

test('read_image failure reaches the model and permits a later explicit retry without hidden attempts',{timeout:30000},async t=>{
  const h=await fixture(t,'vision');await h.send([image(33)]);const initial=await h.settle(1),{ref}=imageMessage(initial);
  h.agent.model.select({provider:'controlled-image',model:'text'});const observe=h.host.localVision.observe.bind(h.host.localVision);let attempts=0;
  h.host.localVision.observe=async input=>{if(++attempts===1)throw Error('PRIVATE_LOCAL_RUNTIME_ERROR');return observe(input);};
  const first=requestImageTool(h,{operation:'observe',image_id:ref.attachmentId,question:'这张图里是什么？'});
  await h.send([{type:'text',text:'这张图里是什么？'}]);let events=await h.settle(2),result=imageToolResult(events,first);
  assert.equal(result.isError,true);assert.equal(attempts,1);
  const seen=h.model.calls.at(-1)!.messages.filter(message=>message.role==='tool');
  assert.ok(seen.some(message=>message.isError===true&&message.content.some(block=>block.type==='text'&&block.text.includes('未完成'))));
  assert.ok(seen.every(message=>message.content.every(block=>block.type!=='text'||!block.text.includes('PRIVATE_LOCAL_RUNTIME_ERROR'))));
  await h.send([{type:'text',text:'13加8是多少'}]);await h.settle(3);assert.equal(attempts,1);
  const retry=requestImageTool(h,{operation:'observe',image_id:ref.attachmentId,question:'再看一次图里的内容。'});
  await h.send([{type:'text',text:'再看一次。'}]);events=await h.settle(4);result=imageToolResult(events,retry);
  assert.notEqual(result.isError,true);assert.equal(attempts,2);assert.equal(h.observations,1);
});

test('read_image denies a foreign session reference even when its bytes exist in the same Profile',{timeout:30000},async t=>{
  const h=await fixture(t,'vision');await h.send([image(34)]);const initial=await h.settle(1),foreign=imageMessage(initial).ref;
  const {sessionId}=await h.host.sessionController.create({}),resolved=await h.host.sessionController.resolveAgent(sessionId);assert.ok('agent'in resolved);const other=resolved.agent;
  const settle=async(turn:number)=>{const timeout=AbortSignal.timeout(10000);for(;;){using view=await h.host.sessionQuery.observeSession(sessionId,{projectionMode:'none'});const all=[...view.events];if(all.some(e=>e.type==='turn/end'&&e.data.turn===turn)){await other.whenIdle();return all;}await delay(5,undefined,{signal:timeout});}};
  const send=(content:Parameters<typeof h.send>[0])=>h.host.sessionController.prompt({sessionId,content,mode:'queue',requestId:randomUUID() as SessionRequestId},AbortSignal.timeout(10000));
  await send([image(35)]);await settle(1);other.model.select({provider:'controlled-image',model:'text'});
  assert.ok((await h.host.attachments.readImage(foreign)).data.length,'the negative case must share the real CAS');
  const id=requestImageTool(h,{operation:'observe',image_id:foreign.attachmentId,question:'这张图里是什么？'});
  await send([{type:'text',text:'这张图里是什么？'}]);const events=await settle(2),result=imageToolResult(events,id);
  assert.equal(result.isError,true);assert.equal(h.observations,0);
  assert.ok(result.content.some(block=>block.type==='text'&&block.text.includes('当前会话')));
  const bare=requestImageTool(h,{operation:'observe',image_id:foreign.attachmentId.slice(7),question:'Read this image'});
  await send([{type:'text',text:'Read this image'}]);
  const denied=imageToolResult(await settle(3),bare);
  assert.equal(denied.isError,true);assert.equal(h.observations,0);
  assert.equal(denied.content.some(block=>block.type==='image'),false);
});

test('read_image rejects an image offloaded while its local observation is in flight',{timeout:20000},async t=>{
  const h=await fixture(t,'vision');await h.send([image(36)]);const initial=await h.settle(1),{ref,message}=imageMessage(initial);
  h.agent.model.select({provider:'controlled-image',model:'text'});
  const entered=Promise.withResolvers<void>(),release=Promise.withResolvers<void>(),observe=h.host.localVision.observe.bind(h.host.localVision);
  h.host.localVision.observe=async input=>{entered.resolve();await release.promise;return observe(input);};
  const id=requestImageTool(h,{operation:'observe',image_id:ref.attachmentId,question:'再看一下。'});
  try{
    await h.send([{type:'text',text:'再看一下。'}]);await entered.promise;
    h.agent.session.append('image/offload',{targets:[{seq:message.seq,imageIndexes:[0]}]});release.resolve();
    const events=await h.settle(2),result=imageToolResult(events,id);assert.equal(result.isError,true);
    assert.ok(result.content.every(block=>block.type!=='text'||!block.text.includes('CONTROLLED OBSERVATION')));
    assert.ok(!h.model.calls.at(-1)!.tools?.some(tool=>tool.name==='read_image'),'offloaded images must not keep the reader available');
  }finally{release.resolve();}
});

for(const boundary of ['Stop','model-change'] as const)test('read_image never publishes a late observation after '+boundary,{timeout:20000},async t=>{
  const h=await fixture(t,'vision');await h.send([image(37)]);const initial=await h.settle(1),{ref}=imageMessage(initial);h.agent.model.select({provider:'controlled-image',model:'text'});
  const entered=Promise.withResolvers<void>(),release=Promise.withResolvers<void>(),observe=h.host.localVision.observe.bind(h.host.localVision);
  h.host.localVision.observe=async input=>{entered.resolve();await release.promise;return observe(input);};
  const id=requestImageTool(h,{operation:'observe',image_id:ref.attachmentId,question:'再看一下。'});
  try{
    await h.send([{type:'text',text:'再看一下。'}]);await entered.promise;
    if(boundary==='Stop')assert.equal(h.host.sessionController.cancel({sessionId:h.agent.id}).accepted,true);
    else h.agent.model.select({provider:'controlled-image',model:'vision'});
    release.resolve();const events=await h.settle(2);
    if(boundary==='Stop')assert.equal(events.findLast(event=>event.type==='turn/end')?.data.reason.kind,'aborted');
    const results=events.filter(event=>event.type==='tool/result'&&event.data.message.toolCallId===id);
    assert.ok(results.every(event=>event.type==='tool/result'&&event.data.message.isError===true));
    assert.ok(h.model.calls.slice(1).every(call=>call.messages.every(message=>message.content.every(block=>block.type!=='text'||!block.text.includes('CONTROLLED OBSERVATION')))));
  }finally{release.resolve();}
});
