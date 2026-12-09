import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ToolCallId,type GenerateOptions,type StreamChunk} from '@deepseek-ai/dsh-llm';
import {startAssistantHost} from '../src/host/host.ts';
import {createTestClient} from './support/client.ts';
import {FixtureModel,inProcessCarrier,publishedClientModules,waitFor} from './support/runtime.ts';
import {conversationNative} from './support/conversation-native.ts';

for(const supported of [true,false])test(`official Host download catalog and persistent receipt: capability=${supported}`,{timeout:30000},async t=>{
  const dataRoot=await mkdtemp(join(tmpdir(),'aegis-work-download-'));
  const native=conversationNative({workspaceVersion:1,workspaceControlVersion:1,...supported?{workspaceDownloadsVersion:1}:{},workspaceReply(p){
    if(p.operation==='control')return {version:1,operation:'control',epoch:'control-A',phase:'assistant'};
    assert.equal(p.operation,'download');assert.equal(p.controlEpoch,'control-A');
    return {version:1,operation:'download',download:{kind:'aegis-browser-download',sourceId:'owned',guid:'actual-fixture-guid',
      status:'in-progress',fileName:'original.pdf',mimeType:'application/pdf',receivedBytes:0,totalBytes:80}};
  }});
  const model=new class extends FixtureModel {override async *stream(options:GenerateOptions){
    const step=this.calls.push(options)-1;
    assert.equal(options.tools?.some(tool=>tool.name==='browser_workspace_download'),supported);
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
  const view=await native.native.browser.selectConversationView(surface.id,sid,(await native.native.browser.readConversationView(surface.id)).stamp);
  const input=binding.session.beginSubmission({mode:'queue',text:'把原件下载给我',attachments:[]});
  await native.native.browser.bindConversationRequest(surface.id,sid,input.requestId,view.stamp,'download-host-owner');
  assert.equal((await binding.session.prompt([{type:'text',text:'把原件下载给我'}],'queue',undefined,input.requestId)).ok,true);
  await waitFor(binding.eventSource,s=>s.entries.some(row=>row.event.type==='turn/end'));await waitFor(binding.session,s=>!s.running);
  const events=(await host.sessionQuery.readSession(sid)).events;
  assert.equal(events.filter(row=>row.type==='tool/call').length,supported?1:0);
  if(supported)assert.ok(JSON.stringify(events.filter(row=>row.type==='tool/result')).includes('actual-fixture-guid'));
  const wires=native.native.requests.filter(row=>row.method==='context/workspace'&&row.payload.operation==='download');
  assert.equal(wires.length,supported?1:0);
  if(supported){assert.equal(wires[0]!.payload.sessionId,sid);assert.equal(wires[0]!.payload.requestId,input.requestId);}
  assert.equal(native.leases.get(input.requestId)?.ended,true);
});
