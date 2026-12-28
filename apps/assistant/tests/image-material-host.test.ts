import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {crc32,deflateSync} from 'node:zlib';
import {randomUUID} from 'node:crypto';
import {createAssistantMessage,createUserMessage,createToolResultMessage,ToolCallId} from '@deepseek-ai/dsh-llm';
import {CompactionId,compactCheckpointSource} from '@deepseek-ai/dsh-compaction';
import {deriveEventMessage,type Session,type SessionId} from '@deepseek-ai/dsh-session';
import type {ImageAttachmentRef} from '@deepseek-ai/dsh-attachment';
import {estimateMessage} from '@deepseek-ai/dsh-token-meter/estimate';
import {startAssistantHost} from '../src/host/host.ts';
import {createAssistantHttpBridge} from '../src/server/transport.ts';
import {imageBelongsToSession} from '../src/server/image-attachments.ts';
import {FixtureModel} from './support/runtime.ts';
import {PUBLIC_IMAGES_KIND} from '../src/images/public-images.ts';

function png(pixel=11){
  const chunk=(name:string,data:Buffer)=>{const tag=Buffer.from(name),size=Buffer.alloc(4),sum=Buffer.alloc(4);size.writeUInt32BE(data.length);sum.writeUInt32BE(crc32(Buffer.concat([tag,data])));return Buffer.concat([size,tag,data,sum]);};
  const info=Buffer.alloc(13);info.writeUInt32BE(1);info.writeUInt32BE(1,4);info[8]=8;info[9]=6;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',info),chunk('IDAT',deflateSync(Buffer.from([0,pixel,22,33,255]))),chunk('IEND',Buffer.alloc(0))]);
}
async function setup(t:TestContext){
  const root=await mkdtemp(join(tmpdir(),'aegis-image-membership-')),model=new FixtureModel();
  const host=await startAssistantHost({dataRoot:root,skills:false,contextualTitles:false,model:{provider:'fixture-only',model:'fixture'},prepare(ctx){ctx.inject(['llm'],child=>{child.llm.registerAdapter(['fixture-only'],model);});}});
  const bridge=createAssistantHttpBridge(host);t.after(async()=>{await bridge.dispose();await host.fiber.dispose();await rm(root,{recursive:true,force:true});});
  const request=(path:string,body:object,viewId?:string)=>bridge.handle(new Request('http://127.0.0.1'+path,{method:'POST',headers:{'content-type':'application/json',...viewId?{'x-aegis-view':viewId}:{}},body:JSON.stringify(body)}));
  const view=(await (await request('/bridge/view/open',{})).json()).viewId as string;
  const rpc=(name:string,body:object)=>request('/bridge/api/'+name,{type:'client-request',rpcId:randomUUID(),method:name,payload:{args:{request:body}}},view);
  const create=async()=>{const response=await rpc('session/create',{});assert.equal(response.status,200);const value=await response.json();assert.equal(value.result.ok,true);return value.result.value.sessionId as SessionId;};
  const read=(id:SessionId,attachment:ImageAttachmentRef)=>rpc('session/attachment',{sessionId:id,attachment});
  const [reference]=await host.attachments.saveImages([{mediaType:'image/png',data:png()}]);assert.ok(reference);
  const authorize=async(id:SessionId)=>{const response=await request('/bridge/history/search',{query:'展示公开图片'},view);assert.equal(response.status,200);const result=await response.json();assert.ok(result.items.some((item:{sessionId:string})=>item.sessionId===id),'real history search grants the exact child');};
  return {host,model,create,read,reference,authorize};
}
function seed(session:Session,reference:ImageAttachmentRef,turn=1){
  session.append('turn/start',{turn});session.append('step/start',{turn,step:1});
  const human=session.append('user/message',createUserMessage({source:{kind:'user'},content:[{type:'text',text:'展示公开图片'}]}),{surfaceOp:'append'});
  const id=ToolCallId('image-proof-'+turn);session.append('assistant/message',{turn,step:1,stream:[],message:createAssistantMessage({source:{provider:'fixture-only',model:'fixture'},content:[{type:'tool-call',id,name:'find_images',arguments:'{"query":"public photo"}'}]})},{surfaceOp:'append'});
  const call=session.append('tool/call',{turn,step:1,callId:id,name:'find_images',arguments:'{"query":"public photo"}'});
  const attachment={attachmentId:reference.attachmentId,mediaType:reference.mediaType,bytes:reference.bytes,width:reference.width,height:reference.height,...reference.name===undefined?{}:{name:reference.name},...reference.originalDimensions===undefined?{}:{originalDimensions:{width:reference.originalDimensions.width,height:reference.originalDimensions.height}}};
  const result=session.append('tool/result',{turn,step:1,message:createToolResultMessage({callId:id,isError:false,content:[{type:'text',text:'已取得1张公开图片。'}]}),meta:{kind:PUBLIC_IMAGES_KIND,provider:'exa-mcp',retrievedAt:new Date().toISOString(),images:[{attachment,title:'公开来源',sourceUrl:'https://publisher.example/photo'}],skipped:0}},{surfaceOp:'append',sourceEventSeqs:[call.seq]});
  session.append('step/end',{turn,step:1});session.append('turn/end',{turn,reason:{kind:'completed'}});return {human,result};
}
function checkpoint(session:Session){
  const events=session.snapshotEvents(),nodes=[...session.surface.nodes],start=nodes[0]!,end=nodes.at(-1)!,id=CompactionId(randomUUID()),summary=[{type:'text' as const,text:'历史图片已归档。'}];
  session.append('compaction/start',{compactionId:id,turn:null});session.append('compaction/summary',{compactionId:id,summary,shadowedRange:{start,end},shadowedSeqs:nodes,shadowedTokenCount:nodes.reduce((sum,seq)=>sum+estimateMessage(deriveEventMessage(events[Number(seq)]!)!),0),provider:'fixture-record-only',model:'no-inference'});
  const record=session.append('user/message',createUserMessage({source:compactCheckpointSource(id),content:summary}),{surfaceOp:{op:'replace',startSeq:start,endSeq:end},sourceEventSeqs:nodes});
  session.append('compaction/end',{compactionId:id,turn:null});return record;
}

test('actual attachment endpoint uses raw call provenance with canonical visible result and retains exact SID/ref denial',async t=>{
  const h=await setup(t),id=await h.create(),other=await h.create();seed(h.host.sessions.get(id)!,h.reference);
  const raw=await h.host.sessionQuery.readSession(id),surface=await h.host.sessionQuery.readSurface(id);
  assert.equal(raw.events.filter(event=>event.type==='tool/call').length,1);assert.equal(surface.events.map(event=>String(event.type)).includes('tool/call'),false);
  assert.equal(imageBelongsToSession(surface.events,h.reference),false,'model surface cannot prove the raw tool/call pair');
  const response=await h.read(id,h.reference);assert.equal(response.status,200,'same-SID formal paired tool image is readable');
  const value=await response.json();assert.equal(value.result.ok,true);assert.equal(Buffer.from(value.result.value.data,'base64').byteLength,h.reference.bytes);
  assert.equal((await h.read(other,h.reference)).status,403,'an independently authorized SID cannot borrow another SID image');
  assert.equal((await h.read(id,{...h.reference,width:2})).status,403,'valid-looking hash with forged metadata remains denied');assert.equal(h.model.calls.length,0);
});

test('official checkpoint keeps human image history readable while semantic replacement of that checkpoint denies raw provenance',async t=>{
  const h=await setup(t),id=await h.create(),session=h.host.sessions.get(id)!;seed(session,h.reference);const saved=checkpoint(session);
  assert.equal((await h.host.sessionQuery.readSurface(id)).events.some(event=>event.type==='tool/result'),false,'model compaction actually removed the tool result from its surface');
  assert.equal((await h.read(id,h.reference)).status,200,'trusted official checkpoint expands original human history');
  session.append('user/message',createUserMessage({source:{kind:'user'},content:[{type:'text',text:'已替换的会话资料'}]}),{surfaceOp:{op:'replace',startSeq:saved.seq,endSeq:saved.seq},sourceEventSeqs:[saved.seq]});
  assert.equal(imageBelongsToSession((await h.host.sessionQuery.readSession(id)).events,h.reference),true,'raw-only membership would incorrectly revive the replaced picture');
  assert.equal((await h.read(id,h.reference)).status,403,'semantic replacement is not a license to recover old images');assert.equal(h.model.calls.length,0);
});

test('historical Inbox insertion does not authorize an image before formal admission or after explicit removal',async t=>{
  const h=await setup(t),id=await h.create(),agent=await h.host.sessionController.resolveAgent(id);assert.ok('agent'in agent);const owner=agent.agent;
  const message=createUserMessage({source:{kind:'user'},content:[{type:'image',attachment:h.reference}]});owner.send(message,'next-step',false);
  assert.equal(imageBelongsToSession((await h.host.sessionQuery.readSession(id)).events,h.reference),true,'old raw Inbox insertion still exists but is not surface membership');
  assert.equal((await h.read(id,h.reference)).status,403,'pending Inbox read capability is not added by this repair');assert.equal(owner.inbox.remove(message.id),true);
  assert.equal((await h.read(id,h.reference)).status,403,'removed historical insertion cannot revive authorization');
  owner.session.append('user/message',message,{surfaceOp:'append'});assert.equal((await h.read(id,h.reference)).status,200,'the formal current user image retains its existing capability');assert.equal(h.model.calls.length,0);
});


test('official fork cut cannot borrow a later parent image but retains an actually inherited paired result',async t=>{
  const h=await setup(t),id=await h.create(),session=h.host.sessions.get(id)!,first=seed(session,h.reference);
  const beforeResult=await h.host.sessionController.fork({sessionId:id,atSeq:first.human.seq});
  const withResult=await h.host.sessionController.fork({sessionId:id,atSeq:first.result.seq});
  const [later]=await h.host.attachments.saveImages([{mediaType:'image/png',data:png(88)}]);assert.ok(later);assert.notEqual(later.attachmentId,h.reference.attachmentId);seed(session,later,2);
  await h.authorize(beforeResult.sessionId);await h.authorize(withResult.sessionId);
  assert.equal((await h.read(beforeResult.sessionId,h.reference)).status,403,'fork before the actual tool result has no image membership');
  assert.equal((await h.read(withResult.sessionId,h.reference)).status,200,'the child legitimately inherits the paired result in its exact prefix');
  assert.equal((await h.read(withResult.sessionId,later)).status,403,'querying the child never reads a later parent tail');assert.equal((await h.read(id,later)).status,200);assert.equal(h.model.calls.length,0);
});
