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

for (const returned of [false,true]) test(returned?'fast return supplies a fresh observation without replaying the old navigation':'human takeover denies an undispatched effect without parking the turn or the next question',
  {timeout:8000},async t=>{
  const root=fileURLToPath(new URL('../.artifacts/workspace-human-control-host/',import.meta.url));
  await mkdir(root,{recursive:true});const dataRoot=await mkdtemp(join(root,'profile-'));
  let phase:'assistant'|'human'='assistant',epoch=randomUUID(),actionCalls=0,retirements=0;
  const native=conversationNative({workspaceVersion:1,workspaceActionsVersion:2,workspaceControlVersion:1,
    beforeEnd(p){assert.equal(p.expectedControlEpoch,epoch,'retirement must target the exact live Native epoch');retirements++;},
    workspaceReply(p){
      if(returned && p.operation!=='control'){
        const page={targetId:'owned-work',targetStamp:'returned-stamp',url:'https://example.test/work',title:'Work',documentId:'fresh-document'};
        if(p.operation==='list')return {version:1,operation:'list',selectionStamp:'fresh-selection',pages:[page]};
        assert.equal(p.operation,'action');assert.equal(p.query.operation,'observe');assert.equal(p.controlEpoch,epoch);
        assert.equal(p.targetStamp,page.targetStamp);actionCalls++;
        return {version:1,operation:'action',actorGeneration:randomUUID(),page,
          document:{profileId:'fixture-profile',windowId:'fixture-window',tabId:page.targetId,documentId:page.documentId,url:page.url,title:page.title},
          action:{sourceId:page.targetId,documentId:page.documentId,url:page.url,status:'observed',inputStopped:true,
            ref:randomUUID(),nodes:[],truncated:false,view:{active:false,rootScroller:null}}};
      }
      actionCalls+=p.operation==='action'?1:0;
      assert.equal(p.operation,'control','no Actor request may be dispatched while the user owns control');
      return {version:1,operation:'control',phase,epoch};
    }});
  const model=new class extends FixtureModel {
    override async *stream(options:GenerateOptions){
      const step=this.calls.push(options)-1;
      if(step===0){
        // The real failure occurs after generation sampled assistant control,
        // but before the prepared effect reaches tools/pre-execute.
        phase=returned?'assistant':'human';epoch=randomUUID();
        yield {type:'block-start',index:0,blockType:'tool-call'} as StreamChunk;
        yield {type:'block-end',index:0,block:{type:'tool-call',id:ToolCallId('human-paused-navigation'),
          name:'browser_workspace',arguments:JSON.stringify({operation:'navigate',target_id:'owned-work',
            target_stamp:'before-takeover',url:'https://example.test/next'})}} as StreamChunk;
        yield {type:'finish',reason:{kind:'tool-calls'}} as StreamChunk;return;
      }
      if(step===1){
        const result=options.messages.filter(m=>m.role==='tool').flatMap(m=>m.content)
          .filter(b=>b.type==='text').map(b=>b.text).join('\n');
        if(returned){
          assert.match(result,/"control":"returned"/);
          assert.match(result,/"dispatch":"not-dispatched"/);
          assert.match(result,/"documentId":"fresh-document"/);
        }else{
        assert.match(result,/用户.*接管/,'the formal model feedback must explain the actual human-control boundary');
        assert.match(result,/未.*(?:执行|派发)/,'the feedback must distinguish a denied preparation from an unknown effect');
        }
      }
      yield {type:'block-start',index:0,blockType:'text'} as StreamChunk;
      yield {type:'block-end',index:0,block:{type:'text',text:step===1?'你先操作，我把已查到的内容整理给你。':'可以，下一轮继续。'}} as StreamChunk;
      yield {type:'finish',reason:{kind:'stop'}} as StreamChunk;
    }
  }();
  const host=await startAssistantHost({dataRoot,browserContext:native.native.browser,skills:false,contextualTitles:false,
    model:{provider:'fixture-only',model:'fixture'},prepare(ctx){ctx.inject(['llm'],child=>child.llm.registerAdapter(['fixture-only'],model));}});
  const carrier=inProcessCarrier(host),client=await createTestClient(carrier.transport,publishedClientModules());
  let retained:ReturnType<typeof client.sessions.retain>|undefined;
  t.after(async()=>{retained?.release();await client.dispose();await carrier.dispose();await host.fiber.dispose();
    await native.native.close();await rm(dataRoot,{recursive:true,force:true});});
  await waitFor(client.connection.generation,v=>v!==undefined);
  const sid=await client.sessions.create();retained=client.sessions.retain(sid,{source:'assistantView'});const binding=await retained.ready;
  native.native.browser.configureSessions({async createSession(){return sid;},async verifySession(id){assert.equal(id,sid);}});
  const surface=await native.native.open('workspace-human-control-host');
  const view=await native.native.browser.selectConversationView(surface.id,sid,(await native.native.browser.readConversationView(surface.id)).stamp);
  const requests:string[]=[];
  for(const text of ['打开下一个视频','先别找了，聊点别的']){
    const input=binding.session.beginSubmission({mode:'queue',text,attachments:[]});requests.push(input.requestId);
    await native.native.browser.bindConversationRequest(surface.id,sid,input.requestId,view.stamp,'http-owner');
    assert.equal((await binding.session.prompt([{type:'text',text}],'queue',undefined,input.requestId)).ok,true);
    await waitFor(binding.eventSource,s=>s.entries.filter(row=>row.event.type==='turn/end').length===requests.length);
    await waitFor(binding.session,s=>!s.running);
    assert.equal(phase,returned?'assistant':'human','neither Done nor a new assistant epoch is manufactured to finish text');
    assert.equal(native.leases.get(input.requestId)?.ended,true,'completion requires the exact Native retirement ACK');
  }
  const events=(await host.sessionQuery.readSession(sid)).events;
  const result=events.find(row=>row.type==='tool/result');assert.ok(result&&result.type==='tool/result');
  assert.equal(result.data.error?.code,returned?'control-changed':'workspace-human-controlled');
  assert.equal(events.filter(row=>row.type==='turn/end'&&row.data.reason.kind==='completed').length,2);
  assert.equal(actionCalls,returned?1:0);assert.equal(model.calls.length,3);assert.equal(retirements,2);
});
