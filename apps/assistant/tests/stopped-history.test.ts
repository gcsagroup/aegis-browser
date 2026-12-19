import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdir,mkdtemp,rm} from 'node:fs/promises';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {crc32,deflateSync} from 'node:zlib';
import {ToolCallId,type GenerateOptions,type StreamChunk} from '@deepseek-ai/dsh-llm';
import type {SessionId} from '@deepseek-ai/dsh-session/types';
import type {} from '@deepseek-ai/dsh-compaction-image-offload/projection';
import {startAssistantHost} from '../src/host/host.ts';
import {executeRegeneration} from '../src/host/regeneration.ts';
import {regenerationSource} from '../src/regeneration.ts';
import {conversationText} from '../src/client/conversation-export.ts';
import {projectTranscript} from '../src/client/transcript.ts';
import {createTestClient} from './support/client.ts';
import {FixtureModel,inProcessCarrier,publishedClientModules,waitFor} from './support/runtime.ts';

function png(){
  const chunk=(type:string,data:Uint8Array)=>{const value=Buffer.concat([Buffer.from(type),data]),head=Buffer.alloc(4),tail=Buffer.alloc(4);head.writeUInt32BE(data.length);tail.writeUInt32BE(crc32(value));return Buffer.concat([head,value,tail]);};
  const header=Buffer.alloc(13);header.writeUInt32BE(1);header.writeUInt32BE(1,4);header[8]=8;header[9]=6;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',deflateSync(Buffer.from([0,255,0,0,255]))),chunk('IEND',Buffer.alloc(0))]);
}
class Held extends FixtureModel{
  readonly first=Promise.withResolvers<void>();readonly second=Promise.withResolvers<void>();readonly releaseFirst=Promise.withResolvers<void>();
  constructor(readonly multiple=false){super();}
  override async listModels(provider:string){return [{provider,id:'fixture',name:'TEST ONLY',inputModalities:['text','image'] as const}];}
  override async *stream(options:GenerateOptions):AsyncIterable<StreamChunk>{
    this.calls.push(options);const last=options.messages.findLast(message=>message.source?.kind==='user');
    const text=last?.content.flatMap(block=>block.type==='text'?[block.text]:[]).join('')??'';
    if(text.startsWith('OLD-')){
      yield {type:'block-start',index:0,blockType:'text'};yield {type:'text-delta',index:0,text:'PARTIAL-STOPPED'};
      const stopped=Promise.withResolvers<never>(),abort=()=>stopped.reject(options.signal?.reason);options.signal?.addEventListener('abort',abort,{once:true});
      if(this.calls.length===1)this.first.resolve();
      else if(!this.multiple||text==='OLD-B')this.second.resolve();
      try{options.signal?.throwIfAborted();if(this.multiple&&this.calls.length===1)await Promise.race([this.releaseFirst.promise,stopped.promise]);else await stopped.promise;}
      finally{options.signal?.removeEventListener('abort',abort);}
      if(this.multiple){
        yield {type:'block-end',index:0,block:{type:'text',text:'PARTIAL-STOPPED'}};
        yield {type:'block-start',index:1,blockType:'tool-call'};
        yield {type:'block-end',index:1,block:{type:'tool-call',id:ToolCallId('old-document-list'),name:'read_document',arguments:'{}'}};
        yield {type:'finish',reason:{kind:'tool-calls'}};return;
      }
    }
    yield {type:'block-start',index:0,blockType:'text'};yield {type:'block-end',index:0,block:{type:'text',text:'RECOVERED-CONTROLLED'}};yield {type:'finish',reason:{kind:'stop'}};
  }
}
async function open(root:string,model=new Held()){
  const host=await startAssistantHost({dataRoot:root,skills:false,contextualTitles:false,model:{provider:'stopped-history-only',model:'fixture'},
    prepare(ctx){ctx.inject(['llm'],child=>child.llm.registerAdapter(['stopped-history-only'],model));}});
  const carrier=inProcessCarrier(host),client=await createTestClient(carrier.transport,publishedClientModules());
  await waitFor(client.connection.generation,value=>value!==undefined);const refs:{release():void}[]=[];let closed=false;
  return {host,model,client,async retain(id:SessionId){await client.sessions.refresh();const ref=client.sessions.retain(id,{source:'assistantView'});refs.push(ref);return ref.ready;},
    async close(){if(closed)return;closed=true;for(const ref of refs)ref.release();await client.dispose();await carrier.dispose();await host.sessionPersistence.flush();await host.fiber.dispose();}};
}
const isHistory=(event:{type:string;data:any})=>event.type==='user/message'&&event.data.source.kind==='aegis-stopped-history';

for(const offloaded of [false,true])
test(`stopped history preserves identity, ${offloaded?'offloaded':'live'} image, pending input, cold continuation and fork history`,{timeout:40000},async t=>{
  const base=fileURLToPath(new URL('../.artifacts/stopped-history-tests/',import.meta.url));await mkdir(base,{recursive:true});const root=await mkdtemp(join(base,'home-'));let h=await open(root);
  t.after(async()=>{await h.close();assert.equal(dirname(resolve(root)),resolve(base));await rm(root,{recursive:true,force:true});});
  const id=await h.client.sessions.create();let binding=await h.retain(id);
  assert.equal((await binding.session.prompt([{type:'text',text:'OLD-FIRST'},{type:'image',mediaType:'image/png',data:png().toString('base64'),name:'history.png'}],'queue')).ok,true);
  await h.model.first.promise;
  assert.equal((await binding.session.prompt([{type:'text',text:'PENDING-FIRST'}],'queue')).ok,true);
  assert.equal((await binding.session.cancel()).ok,true);
  await waitFor(binding.eventSource,state=>state.entries.some(row=>row.event.type==='turn/end'&&row.event.data.turn===1),'first formal stop');
  await waitFor(binding.session,state=>!state.running);
  using before=await h.host.sessionQuery.observeSession(id,{projectionMode:'none'});
  const original=before.events.find(event=>event.type==='user/message'&&event.data.source.kind==='user');assert.ok(original?.type==='user/message');const originalJson=JSON.stringify(original);
  const image=original.data.content.find(block=>block.type==='image');assert.ok(image?.type==='image');
  if(offloaded)h.host.sessions.get(id)!.append('image/offload',{targets:[{seq:original.seq,imageIndexes:[0]}]});
  assert.equal((await binding.session.prompt([{type:'text',text:'继续处理待发消息'}],'steer')).ok,true);
  await waitFor(binding.eventSource,state=>state.entries.some(row=>row.event.type==='turn/end'&&row.event.data.turn===2),'pending recovery completed');await waitFor(binding.session,state=>!state.running);
  const visible=h.model.calls.at(-1)!.messages.find(message=>message.id===original.data.id);assert.ok(visible);
  assert.equal(visible.source?.kind as string,'aegis-stopped-history','the stopped request must be historical data in actual model input');
  assert.ok(visible.content.some(block=>block.type==='text'&&block.text==='OLD-FIRST'),'original text is preserved verbatim');
  assert.deepEqual(visible.content.find(block=>block.type==='image'),{...image,...offloaded?{offloaded:true}:{}});
  using after=await h.host.sessionQuery.observeSession(id,{projectionMode:'none'});
  assert.equal(JSON.stringify(after.events.find(event=>event.seq===original.seq)),originalJson,'raw user event remains exact');
  const histories=after.events.filter(isHistory);assert.equal(histories.length,1);assert.equal(histories[0]!.surfaceOp==='append',false);
  const without=after.events.filter(event=>!isHistory(event));assert.equal(conversationText(after.events),conversationText(without),'history annotations do not alter the human export');
  assert.equal(projectTranscript(after.events).rows.filter(row=>row.kind==='user'&&row.text==='OLD-FIRST').length,1);
  assert.equal(after.events.filter(event=>event.type==='user/message'&&event.data.source.kind==='user'&&event.data.content.some(block=>block.type==='text'&&block.text==='PENDING-FIRST')).length,1);
  assert.equal((await binding.session.readAttachment(image.attachment)).ok,true,'original image remains readable to its original Session');
  assert.equal((await binding.session.prompt([{type:'text',text:'OLD-SECOND'}],'queue')).ok,true);await h.model.second.promise;
  assert.equal((await binding.session.cancel()).ok,true);await waitFor(binding.eventSource,state=>state.entries.some(row=>row.event.type==='turn/end'&&row.event.data.turn===3));await waitFor(binding.session,state=>!state.running);
  assert.equal((await binding.session.prompt([{type:'text',text:'NEXT'}],'queue')).ok,true);await waitFor(binding.eventSource,state=>state.entries.some(row=>row.event.type==='turn/end'&&row.event.data.turn===4));await waitFor(binding.session,state=>!state.running);
  await h.close();h=await open(root);binding=await h.retain(id);
  assert.equal((await binding.session.prompt([{type:'text',text:'AFTER-COLD'}],'queue')).ok,true);await waitFor(binding.session,state=>!state.running&&h.model.calls.length===1);
  using cold=await h.host.sessionQuery.observeSession(id,{projectionMode:'none'});assert.equal(cold.events.filter(isHistory).length,2,'cold recovery does not duplicate decisions');
  assert.equal(h.model.calls[0]!.messages.find(message=>message.id===original.data.id)?.content.find(block=>block.type==='image')?.offloaded,offloaded||undefined);
  assert.equal((await binding.session.readAttachment(image.attachment)).ok,true);
  const {sessionId:forkId}=await h.host.sessionController.fork({sessionId:id,atSeq:cold.events.at(-1)!.seq});
  const fork=h.host.sessions.get(forkId);assert.ok(fork);
  assert.deepEqual(fork.deriveMessages(),h.host.sessions.get(id)!.deriveMessages(),'official fork preserves the current model history');
  using forked=await h.host.sessionQuery.observeSession(fork.id,{projectionMode:'none'});assert.equal(forked.events.filter(isHistory).length,2,'fork must not reactivate or duplicate inherited stopped inputs');
  const other=await h.client.sessions.create(),otherBinding=await h.retain(other);
  assert.equal((await otherBinding.session.prompt([{type:'text',text:'UNRELATED'}],'queue')).ok,true);await waitFor(otherBinding.session,state=>!state.running&&h.model.calls.length===2);
  assert.equal(JSON.stringify(h.model.calls.at(-1)!.messages).includes('OLD-FIRST'),false,'stopped history cannot cross Session boundaries');
});

test('stopped history retires each admitted user input while preserving real tool pairs and unclaimed pending input',{timeout:30000},async t=>{
  const base=fileURLToPath(new URL('../.artifacts/stopped-history-tests/',import.meta.url));await mkdir(base,{recursive:true});const root=await mkdtemp(join(base,'multi-'));const model=new Held(true),h=await open(root,model);
  t.after(async()=>{model.releaseFirst.resolve();await h.close();assert.equal(dirname(resolve(root)),resolve(base));await rm(root,{recursive:true,force:true});});
  const id=await h.client.sessions.create(),binding=await h.retain(id);
  assert.equal((await binding.session.prompt([{type:'text',text:'OLD-A'}],'queue')).ok,true);await model.first.promise;
  model.releaseFirst.resolve();
  await waitFor(binding.eventSource,state=>state.entries.some(row=>row.event.type==='tool/result'&&row.event.data.message.toolCallId==='old-document-list'),'the original tool pair exists before immediate guidance');
  assert.equal((await binding.session.prompt([{type:'text',text:'OLD-B'}],'steer')).ok,true);await model.second.promise;
  await waitFor(binding.eventSource,state=>state.entries.some(row=>row.event.type==='user/message'&&row.event.data.source.kind==='user'&&row.event.data.content.some(block=>block.type==='text'&&block.text==='OLD-B')),'OLD-B is the current admitted input before Stop');
  assert.equal((await binding.session.prompt([{type:'text',text:'PENDING-NEW'}],'queue')).ok,true);assert.equal((await binding.session.cancel()).ok,true);
  await waitFor(binding.eventSource,state=>state.entries.some(row=>row.event.type==='turn/end'&&row.event.data.turn===1));await waitFor(binding.session,state=>!state.running);
  using before=await h.host.sessionQuery.observeSession(id,{projectionMode:'none'});const toolPairs=before.events.filter(event=>event.type==='tool/call'||event.type==='tool/result');assert.equal(toolPairs.length,2);
  assert.equal((await binding.session.prompt([{type:'text',text:'继续处理待发消息'}],'steer')).ok,true);await waitFor(binding.eventSource,state=>state.entries.some(row=>row.event.type==='turn/end'&&row.event.data.turn===2));await waitFor(binding.session,state=>!state.running);
  using after=await h.host.sessionQuery.observeSession(id,{projectionMode:'none'});assert.equal(after.events.filter(isHistory).length,2);assert.deepEqual(after.events.filter(event=>event.type==='tool/call'||event.type==='tool/result'),toolPairs);
  const last=model.calls.at(-1)!.messages;assert.equal(last.filter(message=>(message.source?.kind as string)==='aegis-stopped-history').length,2);
  assert.ok(last.some(message=>message.source?.kind==='user'&&message.content.some(block=>block.type==='text'&&block.text==='PENDING-NEW')),'new pending occurrence remains an actual active user request');
});

test('Stop during history preparation rejects stale work and the next input retires every still-visible stopped request',{timeout:30000},async t=>{
  const base=fileURLToPath(new URL('../.artifacts/stopped-history-tests/',import.meta.url));await mkdir(base,{recursive:true});const root=await mkdtemp(join(base,'waiting-')),h=await open(root);
  const entered=Promise.withResolvers<void>(),release=Promise.withResolvers<void>(),aborted=Promise.withResolvers<void>();
  t.after(async()=>{release.resolve();await h.close();assert.equal(dirname(resolve(root)),resolve(base));await rm(root,{recursive:true,force:true});});
  const id=await h.client.sessions.create(),binding=await h.retain(id);
  assert.equal((await binding.session.prompt([{type:'text',text:'OLD-BEFORE-PREPARATION'}],'queue')).ok,true);await h.model.first.promise;
  assert.equal((await binding.session.cancel()).ok,true);await waitFor(binding.eventSource,state=>state.entries.some(row=>row.event.type==='turn/end'&&row.event.data.turn===1));await waitFor(binding.session,state=>!state.running);
  using stopped=await h.host.sessionQuery.observeSession(id,{projectionMode:'none'});const original=stopped.events.find(event=>event.type==='user/message'&&event.data.source.kind==='user');assert.ok(original?.type==='user/message');
  const observe=h.host.sessionQuery.observeSession.bind(h.host.sessionQuery);let armed=true;
  h.host.sessionQuery.observeSession=async(...args)=>{
    const observed=await observe(...args);
    if(armed&&args[0]===id&&args[1]?.projectionMode==='none'&&observed.events.findLast(event=>event.type==='turn/start')?.data.turn===2){
      armed=false;const signal=args[1]?.signal,abort=()=>aborted.resolve();signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)abort();entered.resolve();
      try{await release.promise;}finally{signal?.removeEventListener('abort',abort);}
    }
    return observed;
  };
  assert.equal((await binding.session.prompt([{type:'text',text:'NEXT-STOP-DURING-PREPARATION'}],'queue')).ok,true);await entered.promise;
  const cancel=binding.session.cancel();await aborted.promise;
  using held=await observe(id,{projectionMode:'none'});assert.equal(held.events.filter(isHistory).length,0,'no stale replacement while the read is outstanding');
  release.resolve();assert.equal((await cancel).ok,true);await waitFor(binding.eventSource,state=>state.entries.some(row=>row.event.type==='turn/end'&&row.event.data.turn===2));await waitFor(binding.session,state=>!state.running);
  using canceled=await observe(id,{projectionMode:'none'});assert.equal(canceled.events.filter(isHistory).length,0,'aborted pre-step must not mutate history after the read returns');
  assert.equal((await binding.session.prompt([{type:'text',text:'NEXT-AFTER-BOTH-STOPS'}],'queue')).ok,true);await waitFor(binding.eventSource,state=>state.entries.some(row=>row.event.type==='turn/end'&&row.event.data.turn===3));await waitFor(binding.session,state=>!state.running);
  const old=h.model.calls.at(-1)!.messages.find(message=>message.id===original.data.id);assert.equal(old?.source?.kind as string,'aegis-stopped-history','an earlier stop skipped by cancellation still needs historicalization');
});

test('a stopped regeneration is historical on the next pending recovery, preserving its original action identity',{timeout:30000},async t=>{
  const entered=Promise.withResolvers<void>();
  class Model extends FixtureModel{
    override async *stream(options:GenerateOptions):AsyncIterable<StreamChunk>{
      this.calls.push(options);const last=options.messages.findLast(message=>message.source?.kind==='user'||regenerationSource(message.source));
      if(regenerationSource(last?.source)){
        const stopped=Promise.withResolvers<never>(),abort=()=>stopped.reject(options.signal?.reason);options.signal?.addEventListener('abort',abort,{once:true});entered.resolve();
        try{options.signal?.throwIfAborted();await stopped.promise;}finally{options.signal?.removeEventListener('abort',abort);}
      }
      yield {type:'block-start',index:0,blockType:'text'};yield {type:'block-end',index:0,block:{type:'text',text:'REGEN-CONTROLLED'}};yield {type:'finish',reason:{kind:'stop'}};
    }
  }
  const base=fileURLToPath(new URL('../.artifacts/stopped-history-tests/',import.meta.url));await mkdir(base,{recursive:true});const root=await mkdtemp(join(base,'regen-'));const model=new Model();
  const host=await startAssistantHost({dataRoot:root,skills:false,contextualTitles:false,model:{provider:'regen-stop-only',model:'fixture'},prepare(ctx){ctx.inject(['llm'],child=>child.llm.registerAdapter(['regen-stop-only'],model));}});
  const carrier=inProcessCarrier(host),client=await createTestClient(carrier.transport,publishedClientModules());let ref:{release():void}|undefined;
  t.after(async()=>{ref?.release();await client.dispose();await carrier.dispose();await host.fiber.dispose();assert.equal(dirname(resolve(root)),resolve(base));await rm(root,{recursive:true,force:true});});
  await waitFor(client.connection.generation,value=>value!==undefined);const id=await client.sessions.create();const reference=client.sessions.retain(id,{source:'assistantView'});ref=reference;const binding=await reference.ready;
  assert.equal((await binding.session.prompt([{type:'text',text:'BASE-QUESTION'}],'queue')).ok,true);await waitFor(binding.eventSource,state=>state.entries.some(row=>row.event.type==='turn/end'));await waitFor(binding.session,state=>!state.running);
  using first=await host.sessionQuery.observeSession(id,{projectionMode:'none'});const end=first.events.findLast(event=>event.type==='turn/end');assert.ok(end?.type==='turn/end');
  assert.equal((await executeRegeneration(host,id,{actionId:'stop-regeneration-case',endedTurn:end.data.turn,endSeq:Number(end.seq)},AbortSignal.timeout(5000))).kind,'success');await entered.promise;
  assert.equal((await binding.session.prompt([{type:'text',text:'PENDING-AFTER-REGEN'}],'queue')).ok,true);assert.equal((await binding.session.cancel()).ok,true);await waitFor(binding.eventSource,state=>state.entries.some(row=>row.event.type==='turn/end'&&row.event.data.turn===2));await waitFor(binding.session,state=>!state.running);
  using stopped=await host.sessionQuery.observeSession(id,{projectionMode:'none'});const original=stopped.events.find(event=>event.type==='user/message'&&regenerationSource(event.data.source));assert.ok(original?.type==='user/message');const raw=JSON.stringify(original);
  assert.equal((await binding.session.prompt([{type:'text',text:'继续处理待发消息'}],'steer')).ok,true);await waitFor(binding.eventSource,state=>state.entries.some(row=>row.event.type==='turn/end'&&row.event.data.turn===3));await waitFor(binding.session,state=>!state.running);
  assert.equal(model.calls.at(-1)!.messages.find(message=>message.id===original.data.id)?.source?.kind as string,'aegis-stopped-history');
  using after=await host.sessionQuery.observeSession(id,{projectionMode:'none'});assert.equal(JSON.stringify(after.events.find(event=>event.seq===original.seq)),raw,'regeneration action/version identity stays in the raw log');
  assert.equal(model.calls.at(-1)!.messages.find(message=>message.source?.kind==='user')?.source?.kind,'user','the original completed question remains untouched');
});

test('regeneration remains an explicit current user request after Stop, while the old request becomes history',{timeout:30000},async t=>{
  const base=fileURLToPath(new URL('../.artifacts/stopped-history-tests/',import.meta.url));await mkdir(base,{recursive:true});const root=await mkdtemp(join(base,'resume-')),h=await open(root);
  t.after(async()=>{await h.close();assert.equal(dirname(resolve(root)),resolve(base));await rm(root,{recursive:true,force:true});});
  const id=await h.client.sessions.create(),binding=await h.retain(id);
  assert.equal((await binding.session.prompt([{type:'text',text:'OLD-EXPLICIT-RETRY'}],'queue')).ok,true);await h.model.first.promise;assert.equal((await binding.session.cancel()).ok,true);await waitFor(binding.eventSource,state=>state.entries.some(row=>row.event.type==='turn/end'));await waitFor(binding.session,state=>!state.running);
  using stopped=await h.host.sessionQuery.observeSession(id,{projectionMode:'none'});const end=stopped.events.findLast(event=>event.type==='turn/end'),original=stopped.events.find(event=>event.type==='user/message'&&event.data.source.kind==='user');assert.ok(end?.type==='turn/end'&&original?.type==='user/message');
  assert.equal((await executeRegeneration(h.host,id,{actionId:'explicit-retry-after-stop',endedTurn:end.data.turn,endSeq:Number(end.seq)},AbortSignal.timeout(5000))).kind,'success');await waitFor(binding.eventSource,state=>state.entries.some(row=>row.event.type==='turn/end'&&row.event.data.turn===2));await waitFor(binding.session,state=>!state.running);
  const last=h.model.calls.at(-1)!.messages;assert.equal(last.find(message=>message.id===original.data.id)?.source?.kind as string,'aegis-stopped-history');
  const explicit=last.find(message=>regenerationSource(message.source)?.actionId==='explicit-retry-after-stop');assert.ok(explicit);assert.ok(explicit.content.some(block=>block.type==='text'&&block.text==='OLD-EXPLICIT-RETRY'));
});
