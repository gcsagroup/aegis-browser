import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {ToolCallId,type GenerateOptions,type StreamChunk} from '@deepseek-ai/dsh-llm';
import {startAssistantHost} from '../src/host/host.ts';
import {createTestClient} from './support/client.ts';
import {FixtureModel,inProcessCarrier,publishedClientModules,waitFor} from './support/runtime.ts';
import {conversationNative} from './support/conversation-native.ts';

for(const mode of ['acknowledged','lost-ack','not-stopped'] as const)test(`workspace next-request recovery after conditional End: ${mode}`,
  {timeout:30000},async t=>{
  const root=fileURLToPath(new URL('../.artifacts/workspace-timeout-recovery/',import.meta.url));
  await mkdir(root,{recursive:true});const dataRoot=await mkdtemp(join(root,'profile-'));
  const page={targetId:'owned-work',targetStamp:'work-stamp',url:'https://example.test/work',title:'Work',documentId:'work-document'};
  const epoch=randomUUID(),heldAck=Promise.withResolvers<unknown>();
  const conditionalEnds:Record<string,unknown>[]=[],workspaceEffects:Record<string,unknown>[]=[];
  const loseAck=mode==='lost-ack',unconfirmed=mode==='not-stopped';
  let loseFirstAck=loseAck,enforceConditional=true;
  const native=conversationNative({timeoutMs:1500,workspaceVersion:1,workspaceControlVersion:1,
    beforeEnd(payload){
      conditionalEnds.push({...payload});
      if(enforceConditional)assert.equal(payload.expectedControlEpoch,epoch,'never replace the conditional stop with an unconditional End');
      if(enforceConditional&&unconfirmed)throw Error('timeout');
    },
    endReply(){if(loseFirstAck){loseFirstAck=false;return heldAck.promise;}return {ended:true};},
    workspaceReply(payload){
      if(payload.operation==='control')return {version:1,operation:'control',epoch,phase:'assistant'};
      if(payload.operation==='list')return {version:1,operation:'list',selectionStamp:'selected-origin',pages:[page]};
      workspaceEffects.push({...payload});
      if(payload.operation==='navigate')throw Error('timeout');
      assert.equal(payload.operation,'open');
      return {version:1,operation:'open',selectionStamp:'selected-origin',dispatch:'dispatched',createdTabId:'new-work',
        targetId:'new-work',targetStamp:'new-stamp',navigation:{status:'committed',url:'https://example.test/new'},presentation:{status:'background'}};
    }});
  const model=new class extends FixtureModel{override async *stream(options:GenerateOptions):AsyncIterable<StreamChunk>{
    const index=this.calls.push(options)-1;
    let args:Record<string,unknown>|undefined;
    if(index===0)args={operation:'list'};
    if(index===1){
      const last=options.messages.findLast(m=>m.role==='tool')?.content.find(b=>b.type==='text');
      assert.ok(last?.type==='text');const observed=JSON.parse(last.text).pages[0];
      args={operation:'navigate',target_id:observed.targetId,target_stamp:observed.targetStamp,url:observed.url};
    }
    if(index===3)args={operation:'open',url:'https://example.test/new'};
    if(args){
      assert.ok(options.tools?.some(tool=>tool.name==='browser_workspace'));
      yield {type:'block-start',index:0,blockType:'tool-call'};
      yield {type:'block-end',index:0,block:{type:'tool-call',id:ToolCallId('timeout-recovery-'+index),name:'browser_workspace',arguments:JSON.stringify(args)}};
      yield {type:'finish',reason:{kind:'tool-calls'}};return;
    }
    yield {type:'block-start',index:0,blockType:'text'};
    yield {type:'block-end',index:0,block:{type:'text',text:index===2?'这次跳转未确认。':'新请求已经执行，旧输入没有重放。'}};
    yield {type:'finish',reason:{kind:'stop'}};
  }}();
  const host=await startAssistantHost({dataRoot,browserContext:native.native.browser,skills:false,contextualTitles:false,
    model:{provider:'fixture-only',model:'fixture'},prepare(ctx){ctx.inject(['llm'],child=>child.llm.registerAdapter(['fixture-only'],model));}});
  const carrier=inProcessCarrier(host),client=await createTestClient(carrier.transport,publishedClientModules());
  let retained:ReturnType<typeof client.sessions.retain>|undefined;
  t.after(async()=>{enforceConditional=false;heldAck.resolve({ended:true});retained?.release();await client.dispose();await carrier.dispose();
    await host.fiber.dispose();await native.native.close();await rm(dataRoot,{recursive:true,force:true});});
  await waitFor(client.connection.generation,value=>value!==undefined);
  const sid=await client.sessions.create();retained=client.sessions.retain(sid,{source:'assistantView'});const binding=await retained.ready;
  native.native.browser.configureSessions({async createSession(){return sid;},async verifySession(id){assert.equal(id,sid);}});
  const surface=await native.native.open('timeout-recovery-host');
  const view=await native.native.browser.selectConversationView(surface.id,sid,(await native.native.browser.readConversationView(surface.id)).stamp);
  const events=()=>binding.eventSource.getSnapshot().entries.map(row=>row.event);
  const requests:string[]=[];
  for(const [index,text]of ['在这页继续看看','换一个网站，在后台打开 example.test/new'].entries()){
    const input=binding.session.beginSubmission({mode:'queue',text,attachments:[]});requests.push(input.requestId);
    await native.native.browser.bindConversationRequest(surface.id,sid,input.requestId,view.stamp,'timeout-recovery-owner');
    assert.equal((await binding.session.prompt([{type:'text',text}],'queue',undefined,input.requestId)).ok,true);
    await waitFor(binding.eventSource,()=>events().some(e=>e.type==='turn/end'&&e.data.turn===index+1));
    await waitFor(binding.session,state=>!state.running);
    const end=events().find(e=>e.type==='turn/end'&&e.data.turn===index+1)!;
    await writeFile(join(root,'last-evidence.json'),JSON.stringify({requests,events:events(),conditionalEnds,workspaceEffects,
      native:native.native.requests,modelCalls:model.calls.length},null,2));
    if(index===0){
      assert.equal(end.type==='turn/end'&&end.data.reason.kind,loseAck||unconfirmed?'error':'completed');
      assert.equal(native.leases.get(input.requestId)?.ended,!unconfirmed,'only the controlled Native stop fact establishes retirement');
      assert.equal(model.calls.length,3,'the original model had already produced its honest closing answer');
      assert.equal(conditionalEnds.length,1);
    }else{
      assert.equal(end.type==='turn/end'&&end.data.reason.kind,unconfirmed?'error':'completed',
        'closed old lease must recover, but unconfirmed stop cannot authorize fresh webpage effects: '+JSON.stringify(end));
    }
  }
  assert.notEqual(requests[0],requests[1]);
  if(unconfirmed){
    assert.deepEqual(workspaceEffects.map(p=>[p.operation,p.requestId]),[['navigate',requests[0]]]);
    assert.equal(model.calls.length,3,'no fresh model or input may bypass the unresolved exact Native stop');
    assert.ok(conditionalEnds.length>=2&&conditionalEnds.every(p=>p.requestId===requests[0]&&p.expectedControlEpoch===epoch));
    assert.equal(native.leases.get(requests[0]!)?.ended,false);
    return;
  }
  assert.deepEqual(workspaceEffects.map(p=>[p.operation,p.requestId]),[['navigate',requests[0]],['open',requests[1]]],
    'old unknown navigation is not replayed and only the fresh request opens a page');
  const oldEnds=conditionalEnds.filter(p=>p.requestId===requests[0]);
  assert.equal(oldEnds.length,loseAck?2:1,'recover only by confirming exactly the old conditional End');
  assert.ok(oldEnds.every(p=>p.expectedControlEpoch===epoch));
  assert.ok(events().some(e=>e.type==='user/message'&&e.data.source.kind==='user'&&'rpcId' in e.data.source&&e.data.source.rpcId===requests[1]));
  assert.equal(model.calls.length,5);
});
