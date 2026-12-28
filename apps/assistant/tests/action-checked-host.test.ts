import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {mkdir,mkdtemp,rm} from 'node:fs/promises';
import {join,resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {ToolCallId,type GenerateOptions,type StreamChunk} from '@deepseek-ai/dsh-llm';
import {startAssistantHost} from '../src/host/host.ts';
import {createNativeFixture} from './support/native.ts';
import {createTestClient} from './support/client.ts';
import {FixtureModel,inProcessCarrier,publishedClientModules,waitFor} from './support/runtime.ts';
import {flushLiveSessionLog,readSessionLogText} from '@deepseek-ai/dsh-session-log-export';
import {diagnosticLog} from '../src/host/diagnostic-export.ts';
import {BROWSER_ACTION_TOOLS} from '../src/browser/actions.ts';

class Model extends FixtureModel {
  todo=1; checked=true;
  override async *stream(options:GenerateOptions):AsyncIterable<StreamChunk>{
    this.calls.push(options);
    if(this.todo-->0){
      assert.ok(options.tools?.some(t=>t.name==='browser_set_checked'));
      yield {type:'block-start',index:0,blockType:'tool-call'};
      yield {type:'block-end',index:0,block:{type:'tool-call',id:ToolCallId(`check-${this.calls.length}`),name:'browser_set_checked',arguments:JSON.stringify({source_id:'A',node_id:7,checked:this.checked})}};
      yield {type:'finish',reason:{kind:'tool-calls'}};return;
    }
    yield {type:'block-start',index:0,blockType:'text'};
    yield {type:'block-end',index:0,block:{type:'text',text:'CONTROLLED TEST ONLY'}};
    yield {type:'finish',reason:{kind:'stop'}};
  }
}
type Mode='success'|'no-op'|'mismatch'|'unknown'|'sensitive'|'disabled'|'radio-false'|'missing'|'inactive'|'duplicate'|'alias'|'cancel'|'scope-change'|'missing-after'|'unknown-after';
async function run(t:TestContext,mode:Mode,repeat=false){
  const base=fileURLToPath(new URL('../.artifacts/checked-experiment/',import.meta.url));await mkdir(base,{recursive:true});
  const dataRoot=await mkdtemp(join(base,'profile-')),model=new Model();model.todo=repeat?2:1;
  if(mode==='radio-false')model.checked=false;
  let checked=mode==='no-op',observations=0,clicks=0,liveRef='';
  const observedEntered=Promise.withResolvers<void>(),releaseObservation=Promise.withResolvers<void>();t.after(()=>releaseObservation.resolve());
  const native=createNativeFixture({preauthorizedActions:true,actionReply(method,payload){
    if(method==='context/action-begin')return {accepted:true};
    if(method==='context/action-end')return {inputStopped:true};
    assert.equal(method,'context/action');
    const q=payload.query;
    const result={sourceId:'A',documentId:payload.document.documentId,url:payload.document.url,ref:null,nodes:[],truncated:false,inputStopped:true,view:null};
    if(q.operation==='observe'){
      liveRef=`12345678-1234-1234-1234-${String(++observations).padStart(12,'0')}`;
      const node={node_id:7,form_control_type:mode==='radio-false'?7:2,...mode==='unknown-after'&&observations>1?{}:{is_checked:checked},is_disabled:mode==='disabled',is_sensitive_control:mode==='sensitive',...mode==='alias'?{click_target_node_id:8}:{}};
      const answer={...result,status:'observed',ref:liveRef,view:{active:mode!=='inactive',rootScroller:null},nodes:mode==='missing'||mode==='missing-after'&&observations>1?[]:mode==='duplicate'?[node,{...node}]:[node]};
      if(mode==='cancel'&&observations===1){observedEntered.resolve();return releaseObservation.promise.then(()=>answer);}
      if(mode==='scope-change'&&observations===1)native.navigate('A',{url:'https://example.test/replaced'});
      return answer;
    }
    assert.equal(q.operation,'click');assert.equal(q.ref,liveRef);assert.equal(q.nodeId,7);liveRef='';clicks++;
    if(mode==='unknown')return {...result,status:'unknown',inputStopped:false};
    if(mode!=='mismatch')checked=!checked;
    return {...result,status:'applied'};
  }});
  native.addTab({tabId:'A',text:'CONTROLLED NATIVE CHECKBOX'});
  const host=await startAssistantHost({dataRoot,browserContext:native.browser,skills:false,contextualTitles:false,model:{provider:'fixture-only',model:'fixture'},prepare(ctx){ctx.inject(['llm'],c=>c.llm.registerAdapter(['fixture-only'],model));}});
  const carrier=inProcessCarrier(host),client=await createTestClient(carrier.transport,publishedClientModules());
  await waitFor(client.connection.generation,x=>x!==undefined);
  native.browser.configureSessions({createSession:()=>client.sessions.create(),verifySession:async()=>{}});
  const surface=await native.open(),state=await native.browser.state(surface.id),sid=state.sessionId!;
  const reference=client.sessions.retain(sid as Parameters<typeof client.sessions.retain>[0],{source:'assistantView'}),binding=await reference.ready;
  t.after(async()=>{reference.release();await client.dispose();await carrier.dispose();await host.fiber.dispose();await native.close();assert.equal(dirname(resolve(dataRoot)),resolve(base));await rm(dataRoot,{recursive:true,force:true});});
  const send=async(text:string)=>{
    const sub=binding.session.beginSubmission({mode:'queue',text,attachments:[]});
    const live=await native.browser.state(surface.id);
    await native.browser.bindPrompt(surface.id,sid,sub.requestId,live.selectionKey!);
    assert.equal((await binding.session.prompt([{type:'text',text}],'queue',undefined,sub.requestId)).ok,true);
  };
  await send('CONTROLLED state task');
  if(mode==='cancel'){
    await observedEntered.promise;
    assert.equal((await binding.session.cancel()).ok,true);
    releaseObservation.resolve();
  }
  await waitFor(binding.eventSource,()=>binding.eventSource.getSnapshot().entries.some(x=>x.event.type==='turn/end'));
  const events=binding.eventSource.getSnapshot().entries.map(x=>x.event);
  const results=events.filter(x=>x.type==='tool/result');
  const texts=model.calls.slice(1).map(c=>c.messages.findLast(m=>m.role==='tool')?.content.filter(b=>b.type==='text').map(b=>b.text).join('')??'');
  return {model,observations,clicks,checked,events,results,texts,host,sid,binding,native,send};
}
test('already checked performs zero clicks, including repeated explicit state requests',{timeout:30000},async t=>{
  const r=await run(t,'no-op',true);assert.equal(r.clicks,0);assert.equal(r.observations,2);assert.equal(r.results.length,2);
  for(const text of r.texts)assert.equal(JSON.parse(text).action,'none');
});
test('one state change is verified and a repeated request is a no-op',{timeout:30000},async t=>{
  const r=await run(t,'success',true);assert.equal(r.clicks,1);assert.equal(r.observations,3);assert.equal(r.checked,true);
  assert.equal(JSON.parse(r.texts[0]!).status,'verified');assert.equal(JSON.parse(r.texts[1]!).action,'none');
});
test('failed final state is reported without another click',{timeout:30000},async t=>{
  const r=await run(t,'mismatch');assert.equal(r.clicks,1);assert.equal(r.observations,2);assert.equal(JSON.parse(r.texts[0]!).status,'state-mismatch');
});
test('unknown Native outcome retains its stop facts and does not reobserve or replay',{timeout:30000},async t=>{
  const r=await run(t,'unknown');assert.equal(r.clicks,1);assert.equal(r.observations,1);
  assert.equal(r.model.calls.length,2,'retiring uncertain input must still permit one ordinary model step');
  const message=r.results[0]!.data.message;
  const result=JSON.parse(message.content.filter(b=>b.type==='text').map(b=>b.text).join(''));
  assert.equal(result.status,'unknown');assert.equal(result.inputStopped,false);
  assert.deepEqual(JSON.parse(r.texts[0]!),result,'the next model must receive the original uncertainty and stop facts');
  for(const name of [...BROWSER_ACTION_TOOLS,'browser_download','browser_close_tabs'])
    assert.equal((r.model.calls[1]!.tools ?? []).some(tool=>tool.name===name),false,`${name} must not revive the retired executor`);
  assert.equal(r.events.filter(event=>event.type==='turn/start').length,1,'no replacement turn may be invented');
  const end=r.events.findLast(event=>event.type==='turn/end');
  assert.equal(end?.type==='turn/end'&&end.data.reason.kind,'completed');
});
for(const mode of ['sensitive','disabled','radio-false','missing','inactive','duplicate','alias'] as const)
  test(`${mode} cannot cause a state-tool click`,{timeout:30000},async t=>{
    const r=await run(t,mode);assert.equal(r.clicks,0);assert.equal(r.observations,1);assert.equal(r.results.length,1);assert.equal(r.results[0]!.data.message.isError,true);
  });
for(const mode of ['missing-after','unknown-after'] as const)
  test(`${mode} is unknown verification, not a proved final mismatch`,{timeout:30000},async t=>{
    const r=await run(t,mode);assert.equal(r.clicks,1);assert.equal(r.observations,2);
    const result=JSON.parse(r.texts[0]!);assert.equal(result.status,'verification-unavailable');assert.equal(result.after_checked,null);
  });
test('Client cancel during the internal observation cannot dispatch its later click',{timeout:30000},async t=>{
  const r=await run(t,'cancel');assert.equal(r.clicks,0);assert.equal(r.observations,1);assert.equal(r.model.calls.length,1);
  const end=r.events.find(e=>e.type==='turn/end');assert.equal(end?.type,'turn/end');if(end?.type==='turn/end')assert.deepEqual(JSON.parse(JSON.stringify(end.data.reason)),{kind:'aborted',reason:{kind:'user'}});
});
test('replacing the source document during the internal observation cannot click its old node',{timeout:30000},async t=>{
  const r=await run(t,'scope-change');assert.equal(r.clicks,0);assert.equal(r.observations,1);
});
test('the next ordinary turn knows a checked-only task was cancelled and does not resume it',{timeout:30000},async t=>{
  const r=await run(t,'cancel');const count=r.native.requests.filter(p=>p.method.startsWith('context/action')).length;
  await r.send('只说明刚才的中断，不要继续操作。');
  await waitFor(r.binding.eventSource,()=>r.binding.eventSource.getSnapshot().entries.some(x=>x.event.type==='turn/end'&&x.event.data.turn===2));
  assert.equal(r.model.calls.length,2);
  const context=r.model.calls[1]!.messages.flatMap(m=>m.content.filter(b=>b.type==='text').map(b=>b.text)).join('\n');
  assert.match(context,/"previousTurnCancelled":true/);
  assert.equal(r.native.requests.filter(p=>p.method.startsWith('context/action')).length,count);
});
test('official diagnostic export preserves checked-state facts without form contents',{timeout:30000},async t=>{
  const r=await run(t,'success');
  await flushLiveSessionLog({sessions:r.host.sessions},r.sid as Parameters<typeof flushLiveSessionLog>[1],new AbortController().signal);
  const raw=await readSessionLogText(r.host.sessionPersistence,r.sid as Parameters<typeof readSessionLogText>[1],new AbortController().signal);assert.ok(raw);
  const lines=raw.trim().split('\n').map(line=>JSON.parse(line));
  const result=lines.find(e=>e.type==='tool/result');assert.ok(result);
  for(const block of result.data.message.content)if(block.type==='text'){
    const value=JSON.parse(block.text);value.privateLabel='PRIVATE-CHECKED-LABEL person@example.test';value.field_value='Bearer fixture-secret';
    block.text=JSON.stringify(value);
  }
  const exported=diagnosticLog(lines.map(line=>JSON.stringify(line)).join('\n')+'\n');
  assert.doesNotMatch(exported,/PRIVATE-CHECKED-LABEL|person@example|fixture-secret/);
  const rows=exported.trim().split('\n').map(line=>JSON.parse(line));
  assert.ok(rows.some(e=>e.type==='tool/call'&&e.data.name==='browser_set_checked'));
  const facts=rows.find(e=>e.type==='tool/result').data.message.facts[0];
  assert.equal(facts.status,'verified');assert.equal(facts.desired_checked,true);assert.equal(facts.before_checked,false);assert.equal(facts.after_checked,true);assert.equal(facts.action,'clicked-once');
});
