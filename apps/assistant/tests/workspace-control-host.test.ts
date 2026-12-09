import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdir,mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {ToolCallId,type GenerateOptions,type StreamChunk} from '@deepseek-ai/dsh-llm';
import {startAssistantHost} from '../src/host/host.ts';
import {createTestClient} from './support/client.ts';
import {FixtureModel,inProcessCarrier,publishedClientModules,waitFor} from './support/runtime.ts';
import {conversationNative} from './support/conversation-native.ts';
import {createAssistantHttpBridge} from '../src/server/transport.ts';
import {createAssistantHttpTransport} from '../src/client/http-transport.ts';
import {verifiedStoppedHistoryInputs} from '../src/host/stopped-history.ts';

for (const mode of ['done','stop','generation-stop','steer','steer-stop','handoff','retire-race','retire-error','plain-human'] as const) test(`official Host workspace control: ${mode}`,
  {timeout:30000},async t=>{
  const stop=mode==='stop'||mode==='steer-stop'||mode==='generation-stop',steer=mode==='steer'||mode==='steer-stop',race=mode==='retire-race',fault=mode==='retire-error';
  const root=fileURLToPath(new URL('../.artifacts/workspace-control-host/',import.meta.url));await mkdir(root,{recursive:true});
  const dataRoot=await mkdtemp(join(root,'profile-'));
  const page={targetId:'owned-work',targetStamp:'work-stamp',url:'https://example.test/work',title:'Work',documentId:'work-document'};
  let epoch=randomUUID(),phase:'assistant'|'taking'|'human'=mode==='plain-human'?'human':'assistant',actionCalls=0,controlOwner:string|undefined;
  const waiting=Promise.withResolvers<void>();
  const generating=Promise.withResolvers<void>();
  const raced=Promise.withResolvers<void>();let conflicted=false;
  const native=conversationNative({workspaceVersion:1,workspaceActionsVersion:1,workspaceControlVersion:1,beforeEnd(p){
    if(p.expectedControlEpoch!==undefined) {
      if(fault&&!conflicted) {conflicted=true;phase='human';epoch=randomUUID();raced.resolve();throw Error('timeout');}
      if(race&&!conflicted) {conflicted=true;phase='human';epoch=randomUUID();raced.resolve();}
      if(p.expectedControlEpoch!==epoch) throw Error('control-changed');
    }
  },workspaceReply(p){
    if(p.operation==='control') {
      if(controlOwner&&controlOwner!==p.requestId&&native.leases.get(controlOwner)?.ended){phase='assistant';epoch=randomUUID();}
      controlOwner=p.requestId;
      if(phase!=='assistant') waiting.resolve();
      return {version:1,operation:'control',epoch,phase};
    }
    assert.equal(p.operation,'action');assert.equal(p.controlEpoch,epoch);actionCalls++;
    assert.equal(p.query.operation,'observe','the paused click must never reach Native');
    return {version:1,operation:'action',actorGeneration:randomUUID(),page,
      document:{profileId:'fixture-profile',windowId:'fixture-window',tabId:page.targetId,documentId:page.documentId,url:page.url,title:page.title},
      action:{sourceId:page.targetId,documentId:page.documentId,url:page.url,status:'observed',inputStopped:true,
        ref:randomUUID(),nodes:[],truncated:false,view:{active:false,rootScroller:null}}};
  }});
  let resumeSample:{epoch:string;requestId:unknown;controlChanged:boolean;line:string|undefined}|undefined;
  const model=new class extends FixtureModel {override async *stream(options:GenerateOptions){
    const step=this.calls.push(options)-1;
    if(mode==='plain-human') {
      const fact=options.messages.filter(m=>String(m.source?.kind)==='runtime-context').flatMap(m=>m.content.filter(b=>b.type==='text').flatMap(b=>b.text.split('\n')))
        .findLast(line=>line.startsWith('{"kind":"aegis-workspace-control"'));
      assert.ok(fact);assert.equal(JSON.parse(fact).phase,step===0?'human':'assistant','the model receives the actual sampled control phase');
      yield {type:'block-start',index:0,blockType:'text'} as StreamChunk;
      yield {type:'block-end',index:0,block:{type:'text',text:step===0?'56':'还可以继续回答'}} as StreamChunk;
      yield {type:'finish',reason:{kind:'stop'}} as StreamChunk;return;
    }
    if(step===1&&!stop) {
      const context=options.messages.findLast(message=>String(message.source?.kind)==='runtime-context');
      const text=context?.content.filter(block=>block.type==='text').map(block=>block.text).join('\n')??'';
      const line=text.split('\n').findLast(line=>line.startsWith('{"kind":"aegis-workspace-control"'));
      const user=options.messages.findLast(message=>message.source?.kind==='user');
      resumeSample={epoch,line,controlChanged:!steer,
        requestId:user?.source?.kind==='user'&&'rpcId' in user.source?user.source.rpcId:undefined};
    }
    if(mode==='generation-stop'||mode==='steer-stop'&&step===1) {
      yield {type:'block-start',index:0,blockType:'text'} as StreamChunk;
      yield {type:'text-delta',index:0,text:'正在看'} as StreamChunk;
      generating.resolve();await delay(60000,undefined,{signal:options.signal});return;
    }
    if(step===0) {phase='taking';epoch=randomUUID();}
    if(step<2) {
      yield {type:'block-start',index:0,blockType:'tool-call'} as StreamChunk;
      yield {type:'block-end',index:0,block:{type:'tool-call',id:ToolCallId(`control-${step}`),name:'browser_workspace_action',
        arguments:JSON.stringify({operation:step===0?'click':'observe',target_id:page.targetId,target_stamp:page.targetStamp,
          ...step===0?{ref:randomUUID(),node_id:2}:{}})}} as StreamChunk;
      yield {type:'finish',reason:{kind:'tool-calls'}} as StreamChunk;return;
    }
    yield {type:'block-start',index:0,blockType:'text'} as StreamChunk;
    yield {type:'block-end',index:0,block:{type:'text',text:'CONTROLLED CONTINUED AFTER DONE'}} as StreamChunk;
    yield {type:'finish',reason:{kind:'stop'}} as StreamChunk;
  }}();
  const host=await startAssistantHost({dataRoot,browserContext:native.native.browser,skills:false,contextualTitles:false,
    model:{provider:'fixture-only',model:'fixture'},prepare(ctx){ctx.inject(['llm'],child=>{child.llm.registerAdapter(['fixture-only'],model);});}});
  const carrier=inProcessCarrier(host),client=await createTestClient(carrier.transport,publishedClientModules());
  let retained:ReturnType<typeof client.sessions.retain>|undefined;
  t.after(async()=>{phase='assistant';retained?.release();await client.dispose();await carrier.dispose();await host.fiber.dispose();await native.native.close();await rm(dataRoot,{recursive:true,force:true});});
  await waitFor(client.connection.generation,v=>v!==undefined);
  const sid=await client.sessions.create();retained=client.sessions.retain(sid,{source:'assistantView'});const binding=await retained.ready;
  native.native.browser.configureSessions({async createSession(){return sid;},async verifySession(id){assert.equal(id,sid);}});
  const surface=await native.native.open('workspace-control-host');
  const view=await native.native.browser.selectConversationView(surface.id,sid,(await native.native.browser.readConversationView(surface.id)).stamp);
  const question=mode==='plain-human'?'8乘7是多少？':'进去看看';
  const input=binding.session.beginSubmission({mode:'queue',text:question,attachments:[]});
  await native.native.browser.bindConversationRequest(surface.id,sid,input.requestId,view.stamp,'http-owner');
  assert.equal((await binding.session.prompt([{type:'text',text:question}],'queue',undefined,input.requestId)).ok,true);
  if(mode==='plain-human') {
    await waitFor(binding.eventSource,s=>s.entries.some(row=>row.event.type==='turn/end'));
    await waitFor(binding.session,s=>!s.running);
    assert.equal(native.leases.get(input.requestId)?.ended,true,'plain text completes without Done after the exact Native End ACK');
    const next=binding.session.beginSubmission({mode:'queue',text:'那再聊点别的',attachments:[]});
    await native.native.browser.bindConversationRequest(surface.id,sid,next.requestId,view.stamp,'http-owner');
    assert.equal((await binding.session.prompt([{type:'text',text:'那再聊点别的'}],'queue',undefined,next.requestId)).ok,true);
    await waitFor(binding.eventSource,s=>s.entries.filter(row=>row.event.type==='turn/end').length===2);
    await waitFor(binding.session,s=>!s.running);
    const events=(await host.sessionQuery.readSession(sid)).events;
    assert.equal(events.filter(row=>row.type==='tool/call').length,0);assert.equal(actionCalls,0);assert.equal(model.calls.length,2);
    assert.equal(events.filter(row=>row.type==='turn/end'&&row.data.reason.kind==='completed').length,2);
    assert.equal(native.leases.get(next.requestId)?.ended,true);return;
  }
  await (mode==='generation-stop'?generating.promise:waiting.promise);
  await waitFor(binding.session,s=>s.running);
  assert.equal(actionCalls,0);
  assert.equal(native.leases.get(input.requestId)?.ended,false);
  let followupId:string|undefined;
  if(mode==='handoff') {
    const bridge=createAssistantHttpBridge(host,{browser:native.native.browser});
    const http=await createAssistantHttpTransport({token:'x'.repeat(64),baseURL:'http://127.0.0.1',
      fetch:(input,init)=>bridge.handle(new Request(input,init),surface.id)});
    const second=await createTestClient(http.transport,publishedClientModules());
    let retainedSecond:ReturnType<typeof second.sessions.retain>|undefined;
    try {
      await waitFor(second.connection.generation,v=>v!==undefined);await second.sessions.refresh();
      retainedSecond=second.sessions.retain(sid,{source:'assistantView'});const face=await retainedSecond.ready;
      const start=(await host.sessionQuery.readSession(sid)).events.findLast(row=>row.type==='turn/start');assert.ok(start);
      const next=face.session.beginSubmission({mode:'queue',text:'换个模型继续',attachments:[]});
      http.rememberSubmissionConversation(next.requestId,view.stamp);
      http.rememberSubmissionInterruption(next.requestId,{turn:start.data.turn,startSeq:Number(start.seq)});
      const reply=await face.session.prompt([{type:'text',text:'换个模型继续'}],'queue',undefined,next.requestId);
      assert.equal(reply.ok,false);if(!reply.ok) assert.match(reply.error.message,/草稿已保留/);
      assert.equal(native.leases.get(input.requestId)?.ended,false,'rejected handoff cannot cancel the owner');
      assert.equal(model.calls.length,1);
    } finally {retainedSecond?.release();await second.dispose();await http.dispose();await bridge.dispose();}
  }
  if(steer) {
    const followup=binding.session.beginSubmission({mode:'steer',text:'再看看里面的内容',attachments:[]});
    followupId=followup.requestId;
    await native.native.browser.bindConversationRequest(surface.id,sid,followup.requestId,view.stamp,'http-owner');
    assert.equal((await binding.session.prompt([{type:'text',text:'再看看里面的内容'}],'steer',undefined,followup.requestId)).ok,true);
    await delay(300);
    assert.equal(native.leases.get(input.requestId)?.ended,true,'steering fully retires the old task through its exact conditional End');
    assert.equal(actionCalls,mode==='steer-stop'?0:1,'only a fresh request observation may execute; the old click is never replayed');
    assert.equal(model.calls.length,mode==='steer-stop'?2:3,'the new question can run without returning the completed old task');
  }
  if(stop) assert.equal((await binding.session.cancel()).ok,true);
  else {
    // Native must acknowledge stopped input before an explicit Done may return
    // control. Stable human/no-Done is covered by workspace-human-control-host.
    phase='human';epoch=randomUUID();
    phase='assistant';epoch=randomUUID();
  }
  if(fault) {
    await raced.promise;
    await waitFor(binding.eventSource,s=>s.entries.some(row=>row.event.type==='turn/end'));
    await waitFor(binding.session,s=>!s.running);
    assert.equal(native.leases.get(input.requestId)?.ended,false,'lost End ACK must not force unconditional retirement');
    const followup=binding.session.beginSubmission({mode:'queue',text:'继续看看',attachments:[]});
    await native.native.browser.bindConversationRequest(surface.id,sid,followup.requestId,view.stamp,'http-owner');
    assert.equal((await binding.session.prompt([{type:'text',text:'继续看看'}],'queue',undefined,followup.requestId)).ok,true);
    // The explicit next question may retry the exact old conditional End; it
    // must never replace the lost ACK with unconditional cleanup.
    await waitFor(binding.eventSource,s=>s.entries.filter(row=>row.event.type==='turn/end').length===2);
    assert.equal(model.calls.length,4);
    await waitFor(binding.eventSource,s=>s.entries.filter(row=>row.event.type==='turn/end').length===2);
    await waitFor(binding.session,s=>!s.running);
    assert.equal(native.leases.get(input.requestId)?.ended,true);
    assert.equal(native.leases.get(followup.requestId)?.ended,true);
    return;
  }
  if(race) {
    await raced.promise;
    assert.equal(native.leases.get(input.requestId)?.ended,false,'the stale-epoch attempt cannot end Native');
    assert.equal(host.agents.get(sid)?.status,'running','CAS conflict retries instead of pretending the stale End succeeded');
  }
  await waitFor(binding.eventSource,s=>s.entries.some(row=>row.event.type==='turn/end'));
  await waitFor(binding.session,s=>!s.running);
  const events=(await host.sessionQuery.readSession(sid)).events;
  if(!stop) {
    assert.ok(resumeSample?.line,'After Done the model must receive the current Native control fact, not only an old pause result');
    const fact=JSON.parse(resumeSample.line);
    assert.equal(fact.requestId,resumeSample.requestId);
    assert.equal(fact.phase,'assistant');assert.equal(fact.epoch,resumeSample.epoch);
    assert.equal(fact.controlChanged,resumeSample.controlChanged,'A new claimed request must not inherit the old request control change');
    assert.ok(events.some(event=>event.type==='user/message'&&String(event.data.source.kind)==='runtime-context'
      &&event.data.content.some(block=>block.type==='text'&&block.text.includes(resumeSample!.line!))),
      'The actual model control fact must also be durable in the official session');
  }
  const ends=events.filter(row=>row.type==='turn/end');assert.equal(ends.length,1);
  assert.equal(ends[0]!.data.reason.kind,stop?'aborted':'completed');
  assert.equal(events.filter(row=>row.type==='turn/start').length,1);
  if(mode==='steer-stop') {
    for(let i=0;i<200&&[input.requestId,followupId].some(id=>id&&!native.leases.get(id)?.ended);i++) await delay(5);
    assert.equal(native.leases.get(input.requestId)?.ended,true);
    assert.equal(native.leases.get(followupId!)?.ended,true);
    assert.equal(actionCalls,0);assert.equal(model.calls.length,2);
    // Stopped claimed input is published by the existing history hook on the
    // next real turn, not materialized retroactively into the canceled turn.
    phase='assistant';epoch=randomUUID();
    const resumed=binding.session.beginSubmission({mode:'queue',text:'继续',attachments:[]});
    await native.native.browser.bindConversationRequest(surface.id,sid,resumed.requestId,view.stamp,'http-owner');
    assert.equal((await binding.session.prompt([{type:'text',text:'继续'}],'queue',undefined,resumed.requestId)).ok,true);
    await waitFor(binding.eventSource,s=>s.entries.filter(row=>row.event.type==='turn/end').length===2);
    await waitFor(binding.session,s=>!s.running);
    const after=(await host.sessionQuery.readSession(sid)).events;
    const restored=[...verifiedStoppedHistoryInputs(after),...after.flatMap(row=>row.type==='user/message'&&row.data.source.kind==='user'?[row.data]:[])];
    assert.ok(restored.some(message=>message.source.kind==='user'&&'rpcId' in message.source
      &&message.source.rpcId===followupId&&message.content.some(block=>block.type==='text'&&block.text==='再看看里面的内容')),
      'the accepted steering input must enter the next actual request with exact identity and text');
    assert.equal(after.filter(row=>row.type==='turn/end').at(-1)!.data.reason.kind,'completed');
    assert.equal(native.leases.get(resumed.requestId)?.ended,true);
    assert.equal(model.calls.length,3);
    return;
  }
  const users=events.flatMap(row=>row.type==='user/message'&&row.data.source.kind==='user'?[row.data]:[]);
  // DSH may have claimed steering without materializing it as a user/message
  // when Stop arrives. The existing verified stopped-history projection must
  // retain that exact accepted input as well as the original question.
  const history=new Map([...users,...verifiedStoppedHistoryInputs(events)].map(message=>[message.id,message]));
  assert.equal(history.size,steer?2:1);
  if(followupId) assert.ok([...history.values()].some(message=>message.source.kind==='user'
    &&'rpcId' in message.source&&message.source.rpcId===followupId&&message.content.some(block=>block.type==='text'&&block.text==='再看看里面的内容')));
  assert.equal((users[0]!.source as {rpcId?:string}).rpcId,input.requestId);
  assert.equal(actionCalls,stop?0:1);
  assert.equal(events.filter(row=>row.type==='tool/call').length,mode==='generation-stop'?0:stop?1:2);
  assert.equal(events.filter(row=>row.type==='tool/result').length,mode==='generation-stop'?0:stop?1:2);
  if(stop) for(let i=0;i<200&&[input.requestId,followupId].some(id=>id&&!native.leases.get(id)?.ended);i++) await delay(5);
  assert.equal(native.leases.get(input.requestId)?.ended,true);
  if(followupId) assert.equal(native.leases.get(followupId)?.ended,true);
  // A late Done cannot start another model step after an actual Stop.
  phase='assistant';epoch=randomUUID();assert.equal(model.calls.length,stop?1:3);
});
