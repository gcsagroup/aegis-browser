import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdir,mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {ToolCallId,type GenerateOptions,type StreamChunk} from '@deepseek-ai/dsh-llm';
import {projectTranscript} from '../src/client/transcript.ts';
import {startAssistantHost} from '../src/host/host.ts';
import {createTestClient} from './support/client.ts';
import {FixtureModel,inProcessCarrier,publishedClientModules,waitFor} from './support/runtime.ts';
import {conversationNative} from './support/conversation-native.ts';

for(const returned of [true,false]) test(`Done during final generation refreshes the same task; returned=${returned}`,
  {timeout:10000},async t=>{
  const root=fileURLToPath(new URL('../.artifacts/workspace-return-generation/',import.meta.url));
  await mkdir(root,{recursive:true});const dataRoot=await mkdtemp(join(root,'profile-'));
  const page={targetId:'owned-work',targetStamp:'work-stamp',url:'https://example.test/form',title:'Form',documentId:'work-document'};
  let phase:'assistant'|'human'='assistant',epoch=randomUUID(),observations=0;
  const native=conversationNative({workspaceVersion:1,workspaceActionsVersion:2,workspaceControlVersion:1,
    beforeEnd(p){assert.equal(p.expectedControlEpoch,epoch);},workspaceReply(p){
      if(p.operation==='control')return {version:1,operation:'control',phase,epoch};
      assert.equal(p.operation,'action');assert.equal(p.controlEpoch,epoch);
      assert.equal(p.query.operation,'observe','an interrupted effect must never be replayed');observations++;
      return {version:1,operation:'action',actorGeneration:randomUUID(),page,
        document:{profileId:'profile',windowId:'window',tabId:page.targetId,documentId:page.documentId,url:page.url,title:page.title},
        action:{sourceId:page.targetId,documentId:page.documentId,url:page.url,status:'observed',inputStopped:true,
          ref:randomUUID(),nodes:[],truncated:false,view:{active:false,rootScroller:null}}};
    }});
  const model=new class extends FixtureModel {override async *stream(options:GenerateOptions){
    const step=this.calls.push(options)-1;
    if(step===0){
      phase='human';epoch=randomUUID();
      yield {type:'block-start',index:0,blockType:'tool-call'} as StreamChunk;
      yield {type:'block-end',index:0,block:{type:'tool-call',id:ToolCallId('interrupted-fill'),name:'browser_workspace_action',
        arguments:JSON.stringify({operation:'fill',target_id:page.targetId,target_stamp:page.targetStamp,ref:randomUUID(),node_id:1,text:'阿七'})}} as StreamChunk;
      yield {type:'finish',reason:{kind:'tool-calls'}} as StreamChunk;return;
    }
    const runtime=options.messages.filter(m=>String(m.source?.kind)==='runtime-context').flatMap(m=>m.content)
      .filter(b=>b.type==='text').flatMap(b=>b.text.split('\n'));
    const control=JSON.parse(runtime.findLast(line=>line.startsWith('{"kind":"aegis-workspace-control"'))!);
    if(step===1){
      assert.equal(control.phase,'human');
      assert.match(control.handoff,/本轮结束.*发消息继续/);
      // Native Done arrives after the request was frozen, while its response is streaming.
      yield {type:'block-start',index:0,blockType:'text'} as StreamChunk;
      yield {type:'text-delta',index:0,text:'用户已接管，'} as StreamChunk;
      if(returned){phase='assistant';epoch=randomUUID();}
      yield {type:'block-end',index:0,block:{type:'text',text:'用户已接管，本次填写未派发。'}} as StreamChunk;
      yield {type:'finish',reason:{kind:'stop'}} as StreamChunk;return;
    }
    assert.equal(control.phase,'assistant');assert.equal(control.epoch,epoch);
    assert.equal(control.handoff,undefined);
    if(step===2){
      assert.match(JSON.stringify(options.messages),/交还/);
      yield {type:'block-start',index:0,blockType:'tool-call'} as StreamChunk;
      yield {type:'block-end',index:0,block:{type:'tool-call',id:ToolCallId('fresh-observation'),name:'browser_workspace_action',
        arguments:JSON.stringify({operation:'observe',target_id:page.targetId,target_stamp:page.targetStamp})}} as StreamChunk;
      yield {type:'finish',reason:{kind:'tool-calls'}} as StreamChunk;return;
    }
    yield {type:'block-start',index:0,blockType:'text'} as StreamChunk;
    yield {type:'block-end',index:0,block:{type:'text',text:'已重新核对当前表格。'}} as StreamChunk;
    yield {type:'finish',reason:{kind:'stop'}} as StreamChunk;
  }}();
  const host=await startAssistantHost({dataRoot,browserContext:native.native.browser,skills:false,contextualTitles:false,
    model:{provider:'fixture-only',model:'fixture'},prepare(ctx){ctx.inject(['llm'],child=>child.llm.registerAdapter(['fixture-only'],model));}});
  const carrier=inProcessCarrier(host),client=await createTestClient(carrier.transport,publishedClientModules());
  let retained:ReturnType<typeof client.sessions.retain>|undefined;
  t.after(async()=>{retained?.release();await client.dispose();await carrier.dispose();await host.fiber.dispose();
    await native.native.close();await rm(dataRoot,{recursive:true,force:true});});
  await waitFor(client.connection.generation,v=>v!==undefined);
  const sid=await client.sessions.create();retained=client.sessions.retain(sid,{source:'assistantView'});const binding=await retained.ready;
  native.native.browser.configureSessions({async createSession(){return sid;},async verifySession(id){assert.equal(id,sid);}});
  const surface=await native.native.open('return-generation');
  const view=await native.native.browser.selectConversationView(surface.id,sid,(await native.native.browser.readConversationView(surface.id)).stamp);
  const text='姓名填阿七，先别提交';const input=binding.session.beginSubmission({mode:'queue',text,attachments:[]});
  await native.native.browser.bindConversationRequest(surface.id,sid,input.requestId,view.stamp,'http-owner');
  assert.equal((await binding.session.prompt([{type:'text',text}],'queue',undefined,input.requestId)).ok,true);
  await waitFor(binding.eventSource,s=>s.entries.some(row=>row.event.type==='turn/end'));
  await waitFor(binding.session,s=>!s.running);
  const events=(await host.sessionQuery.readSession(sid)).events;
  assert.equal(model.calls.length,returned?4:2,'Done must refresh this same task, while a human-held task must finish without waiting');
  assert.equal(observations,returned?1:0);
  const answers=(rows:typeof events)=>projectTranscript(rows).rows.flatMap(r=>r.kind==='turn'?r.answers.map(a=>a.text):[]);
  const held='用户已接管，本次填写未派发。';
  assert.deepEqual(answers(events),[returned?'已重新核对当前表格。':held]);
  if(returned){
    const resumed=events.findIndex(e=>e.type==='user/message'&&e.data.source.kind==='aegis-workspace-control-return');
    assert.ok(resumed>0);
    assert.deepEqual(answers(events.slice(0,resumed)),[held]);
    assert.deepEqual(answers(events.slice(0,resumed+1)),[]);
    assert.deepEqual(answers(events.filter((e,i)=>i<resumed||e.type!=='assistant/message')),[held]);
  }
  assert.equal(events.filter(e=>e.type==='turn/start').length,1,'continuation belongs to the original task');
  assert.equal(events.filter(e=>e.type==='turn/end'&&e.data.reason.kind==='completed').length,1);
  assert.equal(native.leases.get(input.requestId)?.ended,true);
});
