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
import {conversationNative} from './support/conversation-native.ts';

test('official Host advertises negotiated work actions, persists unknown and continues with fresh observation', {timeout:30000},async t=>{
  const root=fileURLToPath(new URL('../.artifacts/workspace-actions-host/',import.meta.url));await mkdir(root,{recursive:true});
  const dataRoot=await mkdtemp(join(root,'profile-'));
  const page={targetId:'owned-work',targetStamp:'work-stamp',url:'https://example.test/work',title:'Work',documentId:'work-document'};
  const ref=randomUUID(),generation=randomUUID();let actionCalls=0;
  const native=conversationNative({workspaceVersion:1,workspaceActionsVersion:1,workspaceReply(p){
    if(p.operation==='list') return {version:1,operation:'list',selectionStamp:'selection',pages:[page]};
    assert.equal(p.operation,'action');actionCalls++;
    const status=p.query.operation==='observe'?'observed':actionCalls===2?'unknown':'applied';
    return {version:1,operation:'action',actorGeneration:generation,page,
      document:{profileId:'fixture-profile',windowId:'fixture-window',tabId:page.targetId,documentId:page.documentId,url:page.url,title:page.title},
      action:{sourceId:page.targetId,documentId:page.documentId,url:page.url,status,inputStopped:status!=='unknown',
        ref:status==='observed'?ref:null,nodes:[],truncated:false,view:status==='observed'?{active:false,rootScroller:null}:null}};
  }});
  const model=new class extends FixtureModel {override async *stream(options:GenerateOptions){
    const step=this.calls.push(options)-1;
    if(step<4) {
      assert.ok(options.tools?.some(tool=>tool.name==='browser_workspace_action'));
      const args={operation:step%2===0?'observe':'click',target_id:page.targetId,target_stamp:page.targetStamp,
        ...step%2===0?{}:{ref,node_id:2}};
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
  assert.ok(JSON.stringify(events.filter(row=>row.type==='tool/result')).includes('unknown'));
  assert.equal(events.filter(row=>row.type==='turn/end').every(row=>row.data.reason.kind==='completed'),true);
  assert.equal(actionCalls,4);assert.equal(native.leases.get(input.requestId)?.ended,true);
  assert.equal(native.native.requests.some(row=>['context/action','context/action-begin','context/pins'].includes(row.method)),false);
});

test('SDK and workspace argument rejection both precede Native dispatch, then a corrected open continues', {timeout:30000},async t=>{
  const root=fileURLToPath(new URL('../.artifacts/workspace-argument-host/',import.meta.url));await mkdir(root,{recursive:true});
  const dataRoot=await mkdtemp(join(root,'profile-'));let opens=0;
  const native=conversationNative({workspaceVersion:1,workspaceReply(p){
    if(p.operation==='list')return {version:1,operation:'list',selectionStamp:'selection',pages:[]};
    assert.equal(p.operation,'open');opens++;
    return {version:1,operation:'open',createdTabId:'owned',targetId:'owned',targetStamp:'stamp',selectionStamp:'selection',
      dispatch:'dispatched',navigation:{status:'committed',url:'https://example.test/'},presentation:{status:'background'}};
  }});
  const model=new class extends FixtureModel {override async *stream(options:GenerateOptions){
    const step=this.calls.push(options)-1;
    if(step<3){
      assert.equal(opens,0,'neither rejected invocation may reach Native');
      const args={operation:'open',url:'https://example.test/',...step===0?{query:{}}:step===1?{query:{kind:'read',offset:0}}:{}};
      yield {type:'block-start',index:0,blockType:'tool-call'} as StreamChunk;
      yield {type:'block-end',index:0,block:{type:'tool-call',id:ToolCallId(`argument-${step}`),name:'browser_workspace',arguments:JSON.stringify(args)}} as StreamChunk;
      yield {type:'finish',reason:{kind:'tool-calls'}} as StreamChunk;return;
    }
    yield {type:'block-start',index:0,blockType:'text'} as StreamChunk;
    yield {type:'block-end',index:0,block:{type:'text',text:'CORRECTED OPEN'}} as StreamChunk;
    yield {type:'finish',reason:{kind:'stop'}} as StreamChunk;
  }}();
  const host=await startAssistantHost({dataRoot,browserContext:native.native.browser,skills:false,contextualTitles:false,
    model:{provider:'fixture-only',model:'fixture'},prepare(ctx){ctx.inject(['llm'],child=>{child.llm.registerAdapter(['fixture-only'],model);});}});
  const carrier=inProcessCarrier(host),client=await createTestClient(carrier.transport,publishedClientModules());
  let refSession:ReturnType<typeof client.sessions.retain>|undefined;
  t.after(async()=>{refSession?.release();await client.dispose();await carrier.dispose();await host.fiber.dispose();await native.native.close();
    assert.ok(dataRoot.startsWith(root));await rm(dataRoot,{recursive:true,force:true});});
  await waitFor(client.connection.generation,v=>v!==undefined);
  const sid=await client.sessions.create();refSession=client.sessions.retain(sid,{source:'assistantView'});const binding=await refSession.ready;
  native.native.browser.configureSessions({async createSession(){return sid;},async verifySession(id){assert.equal(id,sid);}});
  const surface=await native.native.open('workspace-arguments');
  const view=await native.native.browser.selectConversationView(surface.id,sid,(await native.native.browser.readConversationView(surface.id)).stamp);
  const input=binding.session.beginSubmission({mode:'queue',text:'打开网页',attachments:[]});
  await native.native.browser.bindConversationRequest(surface.id,sid,input.requestId,view.stamp,'http-owner');
  assert.equal((await binding.session.prompt([{type:'text',text:'打开网页'}],'queue',undefined,input.requestId)).ok,true);
  await waitFor(binding.eventSource,s=>s.entries.some(row=>row.event.type==='turn/end'));await waitFor(binding.session,s=>!s.running);
  const events=(await host.sessionQuery.readSession(sid)).events;
  const errors=events.filter(row=>row.type==='tool/result'&&row.data.message.isError);
  assert.equal(errors.length,2);for(const event of errors)if(event.type==='tool/result'){
    assert.equal(event.data.error?.name,'ToolArgsError');assert.equal(event.data.error?.code,'INVALID_ARGS');
  }
  assert.equal(opens,1);assert.equal(events.filter(row=>row.type==='turn/end').every(row=>row.data.reason.kind==='completed'),true);
});
