import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdir,mkdtemp,rm} from 'node:fs/promises';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {ToolCallId,type GenerateOptions,type StreamChunk} from '@deepseek-ai/dsh-llm';
import {startAssistantHost} from '../src/host/host.ts';
import {createTestClient} from './support/client.ts';
import {FixtureModel,inProcessCarrier,publishedClientModules,waitFor} from './support/runtime.ts';
import {conversationNative} from './support/conversation-native.ts';

test('official workspace scroll reports its missing parameters and allows correction without dispatching invalid input', {timeout:30000},async t=>{
  const root=fileURLToPath(new URL('../.artifacts/workspace-scroll-contract/',import.meta.url));await mkdir(root,{recursive:true});
  const dataRoot=await mkdtemp(join(root,'profile-'));
  const page={targetId:'owned-work',targetStamp:'work-stamp',url:'https://example.test/work',title:'Work',documentId:'work-document'};
  const ref=randomUUID(),generation=randomUUID(),dispatched:unknown[]=[],feedback:string[]=[];
  let properties:Record<string,{description?:string}>={};
  const native=conversationNative({workspaceVersion:1,workspaceActionsVersion:2,workspaceReply(p){
    if(p.operation==='list')return {version:1,operation:'list',selectionStamp:'selection',pages:[page]};
    assert.equal(p.operation,'action');dispatched.push(p.query);
    if(p.query.operation==='scroll')assert.deepEqual(p.query,{operation:'scroll',ref,direction:'down',amount:600});
    const status=p.query.operation==='observe'?'observed':'applied';
    return {version:1,operation:'action',actorGeneration:generation,page,
      document:{profileId:'fixture-profile',windowId:'fixture-window',tabId:page.targetId,documentId:page.documentId,url:page.url,title:page.title},
      action:{sourceId:page.targetId,documentId:page.documentId,url:page.url,status,inputStopped:true,
        ref:status==='observed'?ref:null,nodes:[],truncated:false,view:status==='observed'?{active:false,rootScroller:null}:null}};
  }});
  const model=new class extends FixtureModel {override async *stream(options:GenerateOptions){
    const step=this.calls.push(options)-1;
    const tool=options.tools?.find(tool=>tool.name==='browser_workspace_action');assert.ok(tool);
    const lastResult=options.messages.filter(message=>message.role==='tool').at(-1);
    const lastText=JSON.stringify(lastResult);
    if(step>=2&&step<=4){feedback.push(lastText);assert.equal(dispatched.length,1,'invalid scroll never reaches Native');}
    if(step<5){
      const args=step===0?{operation:'observe',target_id:page.targetId,target_stamp:page.targetStamp}
        :{operation:'scroll',target_id:page.targetId,target_stamp:page.targetStamp,direction:'down',
          ...step===1?{}:{ref},...step===2?{}:{amount:step===3?2001:600}};
      yield {type:'block-start',index:0,blockType:'tool-call'} as StreamChunk;
      yield {type:'block-end',index:0,block:{type:'tool-call',id:ToolCallId(`scroll-${step}`),name:'browser_workspace_action',arguments:JSON.stringify(args)}} as StreamChunk;
      yield {type:'finish',reason:{kind:'tool-calls'}} as StreamChunk;return;
    }
    properties=tool.parameters.properties as Record<string,{description?:string}>;
    yield {type:'block-start',index:0,blockType:'text'} as StreamChunk;
    yield {type:'block-end',index:0,block:{type:'text',text:'SCROLL CONTRACT RECOVERED'}} as StreamChunk;
    yield {type:'finish',reason:{kind:'stop'}} as StreamChunk;
  }}();
  const host=await startAssistantHost({dataRoot,browserContext:native.native.browser,skills:false,contextualTitles:false,
    model:{provider:'fixture-only',model:'fixture'},prepare(ctx){ctx.inject(['llm'],child=>{child.llm.registerAdapter(['fixture-only'],model);});}});
  const carrier=inProcessCarrier(host),client=await createTestClient(carrier.transport,publishedClientModules());
  let session:ReturnType<typeof client.sessions.retain>|undefined;
  t.after(async()=>{session?.release();await client.dispose();await carrier.dispose();await host.fiber.dispose();await native.native.close();
    assert.equal(dirname(resolve(dataRoot)),resolve(root));await rm(dataRoot,{recursive:true,force:true});});
  await waitFor(client.connection.generation,v=>v!==undefined);
  const sid=await client.sessions.create();session=client.sessions.retain(sid,{source:'assistantView'});const binding=await session.ready;
  native.native.browser.configureSessions({async createSession(){return sid;},async verifySession(id){assert.equal(id,sid);}});
  const surface=await native.native.open('workspace-scroll-contract');
  const view=await native.native.browser.selectConversationView(surface.id,sid,(await native.native.browser.readConversationView(surface.id)).stamp);
  const input=binding.session.beginSubmission({mode:'queue',text:'往下看看',attachments:[]});
  await native.native.browser.bindConversationRequest(surface.id,sid,input.requestId,view.stamp,'http-owner');
  assert.equal((await binding.session.prompt([{type:'text',text:'往下看看'}],'queue',undefined,input.requestId)).ok,true);
  await waitFor(binding.eventSource,s=>s.entries.some(row=>row.event.type==='turn/end'));
  await waitFor(binding.session,s=>!s.running);
  const events=(await host.sessionQuery.readSession(sid)).events;
  const results=events.filter(event=>event.type==='tool/result');
  assert.equal(results.length,5);assert.equal(results.filter(event=>event.data.message.isError).length,3);
  assert.match(feedback[0]!,/ref/,'missing observation reference is explained');
  assert.match(feedback[1]!,/amount/,'missing distance is explained');
  assert.match(feedback[2]!,/2000/,'distance boundary is explained');
  assert.match(properties.ref!.description??'',/scroll/);
  assert.match(properties.amount!.description??'',/2000/);
  assert.deepEqual(dispatched,[{operation:'observe'},{operation:'scroll',ref,direction:'down',amount:600},{operation:'observe'}],
    'exactly one corrected scroll followed by read-back, no invalid dispatch');
  assert.equal(model.calls.length,6);assert.equal(native.leases.get(input.requestId)?.ended,true);
  assert.ok(events.some(event=>event.type==='assistant/message'&&JSON.stringify(event.data.message).includes('SCROLL CONTRACT RECOVERED')));
  assert.equal(events.filter(event=>event.type==='turn/end').every(event=>event.data.reason.kind==='completed'),true);
});
