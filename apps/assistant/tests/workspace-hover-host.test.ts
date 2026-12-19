import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {mkdir,mkdtemp,rm} from 'node:fs/promises';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {ToolCallId,type GenerateOptions,type StreamChunk} from '@deepseek-ai/dsh-llm';
import {startAssistantHost} from '../src/host/host.ts';
import {createTestClient} from './support/client.ts';
import {FixtureModel,inProcessCarrier,publishedClientModules,waitFor} from './support/runtime.ts';
import {conversationNative} from './support/conversation-native.ts';

const page={targetId:'hover-work',targetStamp:'hover-stamp',url:'https://example.test/work',title:'Work',documentId:'hover-document'};
const ref=randomUUID();
const args=()=>({target_id:page.targetId,target_stamp:page.targetStamp,ref,node_id:2});
function* call(id:string,name:string,parameters:unknown):Generator<StreamChunk>{
  yield {type:'block-start',index:0,blockType:'tool-call'};
  yield {type:'block-end',index:0,block:{type:'tool-call',id:ToolCallId(id),name,arguments:JSON.stringify(parameters)}};
  yield {type:'finish',reason:{kind:'tool-calls'}};
}
function* answer(text:string):Generator<StreamChunk>{
  yield {type:'block-start',index:0,blockType:'text'};
  yield {type:'block-end',index:0,block:{type:'text',text}};
  yield {type:'finish',reason:{kind:'stop'}};
}

async function connect(t:TestContext,native:ReturnType<typeof conversationNative>,model:FixtureModel){
  const root=fileURLToPath(new URL('../.artifacts/workspace-hover-host/',import.meta.url));await mkdir(root,{recursive:true});
  const dataRoot=await mkdtemp(join(root,'profile-'));
  const host=await startAssistantHost({dataRoot,browserContext:native.native.browser,skills:false,contextualTitles:false,
    model:{provider:'fixture-only',model:'fixture'},prepare(ctx){ctx.inject(['llm'],child=>child.llm.registerAdapter(['fixture-only'],model));}});
  const carrier=inProcessCarrier(host),client=await createTestClient(carrier.transport,publishedClientModules());
  let retained:ReturnType<typeof client.sessions.retain>|undefined;
  t.after(async()=>{retained?.release();await client.dispose();await carrier.dispose();await host.fiber.dispose();await native.native.close();
    assert.equal(dirname(resolve(dataRoot)),resolve(root));await rm(dataRoot,{recursive:true,force:true});});
  await waitFor(client.connection.generation,v=>v!==undefined);
  const sid=await client.sessions.create();retained=client.sessions.retain(sid,{source:'assistantView'});const binding=await retained.ready;
  native.native.browser.configureSessions({async createSession(){return sid;},async verifySession(id){assert.equal(id,sid);}});
  const surface=await native.native.open('hover-host');
  const view=await native.native.browser.selectConversationView(surface.id,sid,(await native.native.browser.readConversationView(surface.id)).stamp);
  const requests:string[]=[];
  const send=async(text:string)=>{
    const previous=(await host.sessionQuery.readSession(sid)).events.filter(e=>e.type==='turn/end').length;
    const input=binding.session.beginSubmission({mode:'queue',text,attachments:[]});requests.push(input.requestId);
    await native.native.browser.bindConversationRequest(surface.id,sid,input.requestId,view.stamp,'hover-http-owner');
    assert.equal((await binding.session.prompt([{type:'text',text}],'queue',undefined,input.requestId)).ok,true);
    return {input,previous};
  };
  const finished=async(previous:number)=>{
    await waitFor(binding.eventSource,s=>s.entries.filter(row=>row.event.type==='turn/end').length===previous+1);
    await waitFor(binding.session,s=>!s.running);
    return (await host.sessionQuery.readSession(sid)).events;
  };
  return {host,binding,sid,send,finished,requests};
}

for(const version of [undefined,2,1])test(`official Host hover schema and exact dispatch use independent capability ${version??'absent'}`,{timeout:30000},async t=>{
  const epoch=randomUUID(),generation=randomUUID();let dispatches=0;
  const native=conversationNative({workspaceVersion:1,workspaceActionsVersion:2,workspaceControlVersion:1,workspaceHoverVersion:version,
    workspaceReply(p){
      if(p.operation==='control')return {version:1,operation:'control',phase:'assistant',epoch};
      assert.equal(p.operation,'action');assert.equal(p.controlEpoch,epoch);assert.deepEqual(p.query,{operation:'hover',ref,nodeId:2});dispatches++;
      return {version:1,operation:'action',actorGeneration:generation,page,
        document:{profileId:'fixture-profile',windowId:'fixture-window',tabId:page.targetId,documentId:page.documentId,url:page.url,title:page.title},
        action:{sourceId:page.targetId,documentId:page.documentId,url:page.url,status:'applied',inputStopped:true,ref:null,nodes:[],truncated:false,view:null}};
    }});
  const model=new class extends FixtureModel {override async *stream(options:GenerateOptions){
    const step=this.calls.push(options)-1,tool=options.tools?.find(tool=>tool.name==='browser_workspace_hover');
    assert.equal(!!tool,version===1,'old/unknown handshake must not advertise a pointer effect');
    const ordinary=options.tools?.find(tool=>tool.name==='browser_workspace_action');assert.ok(ordinary);
    const parameters=ordinary.parameters as {properties?:{operation?:{enum?:unknown}}};
    assert.deepEqual(parameters.properties?.operation?.enum,['observe','click','fill','scroll','drag']);
    if(version!==1){yield* answer('仍可普通回答');return;}
    assert.ok(tool);assert.deepEqual(Object.keys(tool.parameters.properties??{}).sort(),['node_id','ref','target_id','target_stamp']);
    if(step===0){yield* call('old-tool-hover','browser_workspace_action',{operation:'hover',...args()});return;}
    if(step===1){assert.equal(dispatches,0);yield* call('extra-field-hover','browser_workspace_hover',{...args(),button:'left'});return;}
    if(step===2){assert.equal(dispatches,0);yield* call('exact-hover','browser_workspace_hover',args());return;}
    yield* answer('已移到控件，尚未核实菜单');
  }}();
  const h=await connect(t,native,model),sent=await h.send('先移上去看看，不用点');
  const events=await h.finished(sent.previous);
  assert.equal(events.findLast(e=>e.type==='turn/end')?.data.reason.kind,'completed');
  assert.equal(dispatches,version===1?1:0);
  if(version===1){
    const results=events.filter(e=>e.type==='tool/result');assert.equal(results.length,3);
    assert.equal(results[0]!.data.message.isError,true);assert.equal(results[1]!.data.message.isError,true);
    assert.notEqual(results[2]!.data.message.isError,true);
  }
  assert.equal(native.native.requests.some(r=>['context/action','context/pins','context/action-begin'].includes(r.method)),false);
  assert.equal(native.leases.get(sent.input.requestId)?.ended,true);
});

for(const mode of ['human','cap-retired','taking-stop'] as const)test(`hover preparation respects ${mode} and the next ordinary question`,{timeout:30000},async t=>{
  let phase:'assistant'|'taking'|'human'='assistant',epoch=randomUUID(),controlOwner:string|undefined,enabled=true,dispatches=0;
  const waiting=Promise.withResolvers<void>();
  const native=conversationNative({workspaceVersion:1,workspaceActionsVersion:2,workspaceControlVersion:1,workspaceHoverVersion:1,
    workspaceReply(p){
      dispatches+=p.operation==='action'?1:0;
      assert.equal(p.operation,'control','a refused hover must never reach Native action dispatch');
      if(controlOwner&&controlOwner!==p.requestId&&native.leases.get(controlOwner)?.ended){phase='assistant';epoch=randomUUID();enabled=true;}
      controlOwner=p.requestId;if(phase==='taking')waiting.resolve();
      return {version:1,operation:'control',phase,epoch};
    }});
  const eligible=native.native.browser.workspaceHoverAvailable.bind(native.native.browser);
  native.native.browser.workspaceHoverAvailable=(sid,rid)=>enabled&&eligible(sid,rid);
  const model=new class extends FixtureModel {override async *stream(options:GenerateOptions){
    const step=this.calls.push(options)-1;
    if(step===0){
      assert.ok(options.tools?.some(tool=>tool.name==='browser_workspace_hover'));
      if(mode==='cap-retired')enabled=false;else{phase=mode==='human'?'human':'taking';epoch=randomUUID();}
      yield* call('hover-before-control-change','browser_workspace_hover',args());return;
    }
    if(step===1&&mode==='human')assert.match(JSON.stringify(options.messages.filter(m=>m.role==='tool')),/用户.*接管/);
    yield* answer(step===1&&mode!=='taking-stop'?'你先操作，我继续回答。':'56');
  }}();
  const h=await connect(t,native,model),first=await h.send('先移上去，别点');
  if(mode==='taking-stop'){
    await Promise.race([waiting.promise,h.finished(first.previous).then(()=>assert.fail('taking must wait for exact control settlement or Stop'))]);
    assert.equal(dispatches,0);
    assert.equal((await h.binding.session.cancel()).ok,true);
  }
  let events=await h.finished(first.previous);
  assert.equal(dispatches,0);assert.equal(native.leases.get(first.input.requestId)?.ended,true);
  const result=events.find(e=>e.type==='tool/result');
  if(mode==='human'){assert.ok(result?.type==='tool/result');assert.equal(result.data.message.isError,true);}
  if(mode==='taking-stop')assert.equal(events.findLast(e=>e.type==='turn/end')?.data.reason.kind,'aborted');
  const next=await h.send('换个话题，8乘7是多少');events=await h.finished(next.previous);
  assert.equal(events.findLast(e=>e.type==='turn/end')?.data.reason.kind,'completed');
  assert.notEqual(first.input.requestId,next.input.requestId);assert.equal(dispatches,0);
  assert.equal(native.leases.get(next.input.requestId)?.ended,true);
});
