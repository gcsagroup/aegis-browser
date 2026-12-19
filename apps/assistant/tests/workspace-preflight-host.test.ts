import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdir,mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {ToolCallId,type GenerateOptions,type StreamChunk} from '@deepseek-ai/dsh-llm';
import {startAssistantHost} from '../src/host/host.ts';
import {createTestClient} from './support/client.ts';
import {FixtureModel,inProcessCarrier,publishedClientModules,waitFor} from './support/runtime.ts';
import {inputPreparation} from './support/input-preparation.ts';
import {projectExecutionRecords} from '../src/client/execution-records.ts';

for(const mode of ['observation-required','stale-target'] as const)test('official workspace preflight persists structured no-dispatch and continues through fresh observation: '+mode, {timeout:30000},async t=>{
  const root=fileURLToPath(new URL('../.artifacts/workspace-preflight-host/',import.meta.url));await mkdir(root,{recursive:true});
  const dataRoot=await mkdtemp(join(root,'profile-'));
  const page={targetId:'owned-work',targetStamp:'work-stamp',url:'https://example.test/work',title:'Work',documentId:'work-document'};
  const ref=randomUUID(),generation=randomUUID();let actionCalls=0;
  const native=inputPreparation(t,page,{workspaceVersion:1,workspaceActionsVersion:2,workspaceReply(p){
    if(p.operation==='finish-input') return {inputStopped:true,acknowledged:true};
    assert.equal(p.operation,'action');actionCalls++;
    if(actionCalls===2){
      if(mode==='observation-required')throw Error('observation-required');
      return {version:1,operation:'action',dispatch:'not-dispatched',failureCode:'stale-document',targetId:p.targetId,targetStamp:p.targetStamp};
    }
    const status='observed';
    const ticket={playwrightNode:2,expectedValue:''};
    return {version:1,operation:'action',actorGeneration:generation,page,
      document:{profileId:'fixture-profile',windowId:'fixture-window',tabId:page.targetId,documentId:page.documentId,url:page.url,title:page.title},
      action:p.query.operation!=='observe'?ticket:{sourceId:page.targetId,documentId:page.documentId,url:page.url,status,inputStopped:true,
        ref,nodes:[],truncated:false,view:{active:false,rootScroller:null}}};
  }});
  const model=new class extends FixtureModel {override async *stream(options:GenerateOptions){
    const step=this.calls.push(options)-1;
    if(step<4) {
      assert.ok(options.tools?.some(tool=>tool.name==='browser_workspace_action'));
      const args={operation:step%2===0?'observe':'fill',target_id:page.targetId,target_stamp:page.targetStamp,
        ...step%2===0?{}:{ref,node_id:2,text:'13800138000'}};
      yield {type:'block-start',index:0,blockType:'tool-call'} as StreamChunk;
      yield {type:'block-end',index:0,block:{type:'tool-call',id:ToolCallId(`owned-${step}`),name:'browser_workspace_action',arguments:JSON.stringify(args)}} as StreamChunk;
      yield {type:'finish',reason:{kind:'tool-calls'}} as StreamChunk;return;
    }
    yield {type:'block-start',index:0,blockType:'text'} as StreamChunk;
    yield {type:'block-end',index:0,block:{type:'text',text:'CONTROLLED WORK ACTION FINISHED'}} as StreamChunk;
    yield {type:'finish',reason:{kind:'stop'}} as StreamChunk;
  }}();
  const host=await startAssistantHost({dataRoot,browserContext:native.native.browser,skills:false,contextualTitles:false,
    model:{provider:'fixture-only',model:'fixture'},prepare(ctx){ctx.inject(['llm'],child=>{child.llm.registerAdapter(['fixture-only'],model);});}});
  const carrier=inProcessCarrier(host),client=await createTestClient(carrier.transport,publishedClientModules());
  let refSession:ReturnType<typeof client.sessions.retain>|undefined;
  t.after(async()=>{refSession?.release();await client.dispose();await carrier.dispose();await host.fiber.dispose();await native.native.close();await rm(dataRoot,{recursive:true,force:true});});
  await waitFor(client.connection.generation,v=>v!==undefined);
  const sid=await client.sessions.create();refSession=client.sessions.retain(sid,{source:'assistantView'});const binding=await refSession.ready;
  native.native.browser.configureSessions({async createSession(){return sid;},async verifySession(id){assert.equal(id,sid);}});
  const surface=await native.native.open('workspace-action-host');
  const view=await native.native.browser.selectConversationView(surface.id,sid,(await native.native.browser.readConversationView(surface.id)).stamp);
  const input=binding.session.beginSubmission({mode:'queue',text:'帮我点进去看看',attachments:[]});
  await native.native.browser.bindConversationRequest(surface.id,sid,input.requestId,view.stamp,'http-owner');
  assert.equal((await binding.session.prompt([{type:'text',text:'帮我点进去看看'}],'queue',undefined,input.requestId)).ok,true);
  await waitFor(binding.eventSource,s=>s.entries.some(row=>row.event.type==='turn/end'));
  await waitFor(binding.session,s=>!s.running);
  const events=(await host.sessionQuery.readSession(sid)).events;
  assert.equal(events.filter(row=>row.type==='tool/call').length,4);
  assert.equal(events.filter(row=>row.type==='tool/result').length,4);
  const results=events.filter(row=>row.type==='tool/result');
  const refusals=results.filter(row=>row.data.message.isError);
  assert.equal(refusals.length,mode==='observation-required'?1:0);
  if(mode==='observation-required'){
    assert.equal(refusals[0]!.data.error?.name,'HarnessError');
    assert.equal(refusals[0]!.data.error?.code,'observation-required');
  }else{
    const fact=JSON.parse(results[1]!.data.message.content.filter(b=>b.type==='text').map(b=>b.text).join(''));
    const {requestedOperation,feedback,nextObservation,observationError,...original}=fact;
    assert.deepEqual(original,{version:1,operation:'action',dispatch:'not-dispatched',failureCode:'stale-document',targetId:page.targetId,targetStamp:page.targetStamp});
    assert.equal(requestedOperation,'fill');assert.equal(observationError,undefined);
    assert.equal(nextObservation.action.status,'observed');assert.equal(nextObservation.targetId,page.targetId);
    assert.equal(nextObservation.targetStamp,page.targetStamp);assert.equal(nextObservation.documentId,page.documentId);
    assert.equal(nextObservation.action.ref,ref);assert.equal(nextObservation.action.inputStopped,true);
    assert.match(feedback,/未派发/);
    const records=projectExecutionRecords(events).get(1)!;
    assert.equal(records[1]!.state,'not-dispatched');assert.equal(records[1]!.resolved,true);
  }
  const successful=results.filter(row=>!row.data.message.isError&&row!==results[1]);
  assert.equal(successful.length,3);
  assert.ok(JSON.stringify(successful.at(-1)).includes('applied'));
  assert.equal(events.filter(row=>row.type==='turn/end').every(row=>row.data.reason.kind==='completed'),true);
  const actual=native.native.requests.filter(row=>row.method==='context/workspace'&&['action','list','finish-input'].includes(String(row.payload.operation)))
    .map(row=>row.payload.operation==='action'?'action:'+row.payload.query.operation:row.payload.operation);
  assert.deepEqual(native.effects,['fill']);
  assert.deepEqual(actual,['action:observe','list','action:fill','list','action:observe','action:observe',
    'list','action:fill','finish-input','action:observe'],
    'only the two model-proposed fills may be requested; recovery and readback add observations, not hidden input retries');
  assert.equal(actionCalls,6);assert.equal(native.leases.get(input.requestId)?.ended,true);
  assert.equal(native.native.requests.some(row=>['context/action','context/action-begin','context/pins'].includes(row.method)),false);
});
