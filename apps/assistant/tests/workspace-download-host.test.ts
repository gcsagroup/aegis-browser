import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ToolCallId,type GenerateOptions,type StreamChunk} from '@deepseek-ai/dsh-llm';
import {startAssistantHost} from '../src/host/host.ts';
import {createTestClient} from './support/client.ts';
import {FixtureModel,inProcessCarrier,publishedClientModules,waitFor} from './support/runtime.ts';
import {projectExecutionFacts} from '../src/client/execution-records.ts';
import {projectTranscript} from '../src/client/transcript.ts';
import {uiText} from '../src/ui-locale.ts';
import {conversationNative} from './support/conversation-native.ts';

for(const choice of ['allowed-once','rejected','cancelled','disconnected','unsupported'] as const)
test(`official Host download catalog and persistent receipt: ${choice}`,{timeout:30000},async t=>{
  const supported=choice!=='unsupported',accepted=choice==='allowed-once';
  let questions=0;
  const dataRoot=await mkdtemp(join(tmpdir(),'aegis-work-download-'));
  const native=conversationNative({workspaceVersion:1,workspaceControlVersion:1,...supported?{workspaceDownloadsVersion:1}:{},workspaceReply(p){
    if(p.operation==='control')return {version:1,operation:'control',epoch:'control-A',phase:'assistant'};
    assert.equal(p.operation,'download');assert.equal(p.controlEpoch,'control-A');
    return {version:1,operation:'download',download:{kind:'aegis-browser-download',sourceId:'owned',guid:'actual-fixture-guid',
      status:'in-progress',fileName:'original.pdf',mimeType:'application/pdf',receivedBytes:0,totalBytes:80}};
  }});
  const model=new class extends FixtureModel {override async *stream(options:GenerateOptions){
    const step=this.calls.push(options)-1;
    if (step===0) assert.equal(options.tools?.some(tool=>tool.name==='browser_workspace_download'),supported);
    if(supported&&step===0){
      yield {type:'block-start',index:0,blockType:'tool-call'} as StreamChunk;
      yield {type:'block-end',index:0,block:{type:'tool-call',id:ToolCallId('download-call'),name:'browser_workspace_download',
        arguments:JSON.stringify({operation:'download',target_id:'owned',target_stamp:'stamp-A',url:'https://example.test/original.pdf'})}} as StreamChunk;
      yield {type:'finish',reason:{kind:'tool-calls'}} as StreamChunk;return;
    }
    yield {type:'block-start',index:0,blockType:'text'} as StreamChunk;
    yield {type:'block-end',index:0,block:{type:'text',text:'CONTROLLED DOWNLOAD CATALOG'}} as StreamChunk;
    yield {type:'finish',reason:{kind:'stop'}} as StreamChunk;
  }}();
  const host=await startAssistantHost({dataRoot,browserContext:native.native.browser,skills:false,contextualTitles:false,
    model:{provider:'fixture-only',model:'fixture'},prepare(ctx){ctx.inject(['llm'],child=>{child.llm.registerAdapter(['fixture-only'],model);});}});
  const carrier=inProcessCarrier(host),client=await createTestClient(carrier.transport,publishedClientModules());
  let ref:ReturnType<typeof client.sessions.retain>|undefined;
  t.after(async()=>{ref?.release();await client.dispose();await carrier.dispose();await host.fiber.dispose();await native.native.close();await rm(dataRoot,{recursive:true,force:true});});
  await waitFor(client.connection.generation,v=>v!==undefined);
  const sid=await client.sessions.create();ref=client.sessions.retain(sid,{source:'assistantView'});const binding=await ref.ready;
  native.native.browser.configureSessions({async createSession(){return sid;},async verifySession(id){assert.equal(id,sid);}});
  const surface=await native.native.open('download-host');
  if(choice!=='disconnected')native.native.browser.setActionApprovalResponder(async(origin,id,request)=>{
    ++questions;
    assert.equal(origin,'download-host-owner');assert.equal(id,surface.id);
    assert.equal(request.sessionId,sid);
    assert.deepEqual(request.workspaceAction,{operation:'download',detail:'https://example.test/original.pdf'});
    assert.equal(native.native.requests.some(r=>r.method==='context/workspace'&&r.payload.operation==='download'),false);
    return {outcome:accepted?'allowed-once':choice==='cancelled'?'cancelled':'rejected'};
  });
  const view=await native.native.browser.selectConversationView(surface.id,sid,(await native.native.browser.readConversationView(surface.id)).stamp);
  const input=binding.session.beginSubmission({mode:'queue',text:'把原件下载给我',attachments:[]});
  await native.native.browser.bindConversationRequest(surface.id,sid,input.requestId,view.stamp,'download-host-owner');
  assert.equal((await binding.session.prompt([{type:'text',text:'把原件下载给我'}],'queue',undefined,input.requestId)).ok,true);
  await waitFor(binding.eventSource,s=>s.entries.some(row=>row.event.type==='turn/end'));await waitFor(binding.session,s=>!s.running);
  const events=(await host.sessionQuery.readSession(sid)).events;
  if (supported) {
    // Hold back the separate sidebar End request. The approval answer can
    // reach the official loop first, even with a responsive native browser.
    assert.equal(model.calls.length,2);
    const offered=model.calls[1]!.tools!.map(tool=>tool.name);
    assert.equal(offered.includes('browser_workspace_download'),choice!=='cancelled');
    assert.equal(offered.includes('browser_workspace'),choice!=='cancelled');
  }
  assert.equal(events.filter(row=>row.type==='tool/call').length,supported?1:0);
  assert.equal(questions,supported&&choice!=='disconnected'?1:0);
  assert.equal(JSON.stringify(events.filter(row=>row.type==='tool/result')).includes('actual-fixture-guid'),accepted);
  if(supported&&choice!=='disconnected'){
    assert.equal(events.filter(e=>e.type==='approval/asked'&&e.data.callId==='download-call').length,1);
    assert.equal(events.filter(e=>e.type==='approval/decided'&&e.data.outcome===choice).length,1);
  }
  const wires=native.native.requests.filter(row=>row.method==='context/workspace'&&row.payload.operation==='download');
  assert.equal(wires.length,accepted?1:0);
  if(supported){
    const entries=projectExecutionFacts(events).records;
    const record=[...entries.values()].flat().find(item=>item.label===uiText('download.file'));
    assert.ok(record);
    assert.equal(record.state,accepted?'succeeded':choice==='rejected'?'not-approved':'not-dispatched');
    if(accepted)assert.equal(record.text,uiText('action.downloadStarted'));
    else {
      const result=events.find(e=>e.type==='tool/result');
      assert.ok(result && result.type==='tool/result');
      assert.ok(!result.data.message.isError);
      assert.ok(JSON.stringify(result.data.message.content).includes(choice==='disconnected'?'unavailable':choice));
    }
    if(choice!=='disconnected'){
      const asked=events.findIndex(e=>e.type==='approval/asked');
      assert.equal(projectTranscript(events.slice(0,asked+1),{live:true}).progressText,uiText('progress.confirmDownload'));
    }
  }
  if(accepted){assert.equal(wires[0]!.payload.sessionId,sid);assert.equal(wires[0]!.payload.requestId,input.requestId);}
  assert.equal(native.leases.get(input.requestId)?.ended,true);
});
