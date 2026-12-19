import {inputPreparation} from './support/input-preparation.ts';
import {parseActionResult} from '../src/browser/actions.ts';
import {parseWorkspaceActionRefusal} from '../src/browser/workspace.ts';
import {fieldViewKey, type FieldView} from '../src/browser/workspace-field.ts';
import {projectExecutionFacts} from '../src/client/execution-records.ts';
import {channel} from 'node:diagnostics_channel';
import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {mkdir,mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {ToolCallId,type GenerateOptions,type StreamChunk} from '@deepseek-ai/dsh-llm';
import {startAssistantHost} from '../src/host/host.ts';
import {createTestClient} from './support/client.ts';
import {FixtureModel,inProcessCarrier,publishedClientModules,waitFor} from './support/runtime.ts';
import {conversationNative as fixture} from './support/conversation-native.ts';
import {NativeChannelError} from '../src/browser/native-channel.ts';

const texts=(options:GenerateOptions)=>options.messages.filter(m=>m.role==='tool').at(-1)?.content
  .filter(b=>b.type==='text').map(b=>b.text).join('\n')??'';
const oldPage={targetId:'owned-work',targetStamp:'before-stamp',documentId:'before-document',url:'https://example.test/before',title:'Before'};
const nextPage={...oldPage,targetStamp:'after-stamp',documentId:'after-document',url:'https://example.test/after',title:'After'};
const call=(step:number,name:string,args:unknown)=>({type:'tool-call' as const,id:ToolCallId(`loop-${step}`),name,arguments:JSON.stringify(args)});
const target={target_id:oldPage.targetId,target_stamp:oldPage.targetStamp};


// Model-loop cases start from completed executor facts. A scripted result
// must not masquerade as a private Playwright preparation response.
function withInputResults(options: NonNullable<Parameters<typeof fixture>[0]>) {
  const scripted = fixture(options);
  const browser = scripted.native.browser;
  const workspace = browser.workspace.bind(browser);
  browser.workspace = async (request, query) => {
    if (query.operation !== 'action' || (query.query.operation !== 'fill' && query.query.operation !== 'click'))
      return workspace(request, query);
    request.signal.throwIfAborted();
    const raw = await options.workspaceReply!(query) as Record<string,any>;
    if (raw.dispatch === 'not-dispatched') {
      const refusal = parseWorkspaceActionRefusal(raw);
      assert.ok(refusal);
      assert.equal(refusal.targetId, query.targetId);
      assert.equal(refusal.targetStamp, query.targetStamp);
      return refusal;
    }
    assert.equal(raw.document.tabId, query.targetId);
    const action = parseActionResult(raw.action, {...request, sourceId: query.targetId,
      documentId: raw.document.documentId, query: query.query}, raw.document.url, false, false, true);
    return {operation:'action', targetId:query.targetId, targetStamp:query.targetStamp,
      actorGeneration:raw.actorGeneration, documentId:raw.document.documentId, action, page:raw.page};
  };
  return scripted;
}

for(const failureCode of ['observation-required','invalid-target'] as const)
for(const operation of failureCode==='invalid-target'?['click','fill','hover'] as const:['click','fill','scroll','hover'] as const)
test(`refused ${failureCode} ${operation} supplies fresh observation without replaying input or clearing the error`,{timeout:15000},async t=>{
  const refusedRef=failureCode==='invalid-target'?'previous-observed-ref':'expired-ref';
  const freshRef=randomUUID(),generation=randomUUID(),epoch=randomUUID(),operations:string[]=[];let applied=0;
  const native=withInputResults({workspaceVersion:1,workspaceActionsVersion:2,workspaceHoverVersion:1,workspaceControlVersion:1,workspaceReply(p){
    if(p.operation==='control')return {version:1,operation:'control',phase:'assistant',epoch};
    if(p.operation==='list'){operations.push('list');return {version:1,operation:'list',selectionStamp:'selection',pages:[oldPage]};}
    assert.equal(p.operation,'action');operations.push(p.query.operation);
    const observe=p.query.operation==='observe';if(!observe){applied++;assert.equal(p.query.ref,freshRef);}
    return {version:1,operation:'action',actorGeneration:generation,page:oldPage,
      document:{profileId:'fixture-profile',windowId:'fixture-window',tabId:oldPage.targetId,documentId:oldPage.documentId,url:oldPage.url,title:oldPage.title},
      action:{sourceId:oldPage.targetId,documentId:oldPage.documentId,url:oldPage.url,status:observe?'observed':'applied',inputStopped:true,
        ref:observe?freshRef:null,nodes:observe?[{node_id:2,kind:1,text:'Actual control'}]:[],truncated:false,view:observe?{active:false,rootScroller:null}:null}};
  }});
  const workspace=native.native.browser.workspace.bind(native.native.browser);
  native.native.browser.workspace=async(request,query)=>{
    if(query.operation==='action'&&query.query.operation===operation&&query.query.ref===refusedRef){
      if(failureCode==='invalid-target')assert.equal('nodeId' in query.query?query.query.nodeId:undefined,777,'the model selected a control absent from the authorized observation');
      operations.push('refused-'+operation);throw new NativeChannelError(failureCode,'refused');
    }
    return workspace(request,query);
  };
  const name=operation==='hover'?'browser_workspace_hover':'browser_workspace_action';
  const args=(ref:string)=>({...operation==='hover'?{}:{operation},...target,ref,
    ...operation==='scroll'?{direction:'down',amount:200}:{node_id:failureCode==='invalid-target'&&ref===refusedRef?777:2},...operation==='fill'?{text:'张三'}:{}});
  const model=new class extends FixtureModel{override async *stream(options:GenerateOptions){
    const step=this.calls.push(options)-1;const content=texts(options);
    const canRecover=step===1&&content.includes('"nextObservation"')&&content.includes(freshRef);
    const block=step===0?call(step,name,args(refusedRef)):canRecover?call(step,name,args(freshRef))
      :{type:'text' as const,text:'按实际观察继续；普通问答也可进行。'};
    yield {type:'block-start',index:0,blockType:block.type} as StreamChunk;yield {type:'block-end',index:0,block} as StreamChunk;
    yield {type:'finish',reason:{kind:step===0||canRecover?'tool-calls':'stop'}} as StreamChunk;
  }}();
  const h=await harness(t,native,model);const first=await h.prompt('继续在你那页操作');
  const refusal=first.find(e=>e.type==='tool/result');assert.ok(refusal&&refusal.type==='tool/result');
  assert.equal(refusal.data.message.isError,true,'the refused input remains a formal error');
  assert.equal(refusal.data.error?.code,failureCode);
  assert.match(refusal.data.message.content.filter(b=>b.type==='text').map(b=>b.text).join('\n'),new RegExp(`"nativeError":\\{"code":"${failureCode}","delivery":"refused"`));
  assert.match(refusal.data.message.content.filter(b=>b.type==='text').map(b=>b.text).join('\n'),/"nextObservation"/,'the correction opportunity must contain real fresh observation, not only tell the model to obtain one');
  assert.equal(applied,1,'only the subsequent model-selected corrected input may execute');
  assert.deepEqual(operations,['refused-'+operation,'list','observe',operation,'observe']);
  const next=await h.prompt('先不操作了，早上好');assert.equal(next.filter(e=>e.type==='turn/end').at(-1)?.data.reason.kind,'completed');
});

for(const failureCode of ['observation-required','invalid-target'] as const)
for(const mode of failureCode==='invalid-target'?['human','target-gone','unproven-delivery'] as const:['human','target-gone','unproven-delivery','timeout'] as const)
test(`${failureCode} recovery preserves ${mode} without observing another page or retrying input`,{timeout:15000},async t=>{
  const epoch=randomUUID(),operations:string[]=[];let refused=false;
  const native=fixture({workspaceVersion:1,workspaceActionsVersion:2,workspaceControlVersion:1,workspaceReply(p){
    if(p.operation==='control')return {version:1,operation:'control',phase:refused&&mode==='human'?'human':'assistant',epoch};
    operations.push(p.operation);assert.equal(p.operation,'list','a stopped, missing or unproven target must never be observed');
    return {version:1,operation:'list',selectionStamp:'selection',pages:[{...oldPage,targetId:'another-page'}]};
  }});
  const workspace=native.native.browser.workspace.bind(native.native.browser);
  native.native.browser.workspace=async(request,query)=>{
    if(query.operation==='action'&&query.query.operation==='click'){
      operations.push('refused-click');refused=true;
      throw new NativeChannelError(mode==='timeout'?'timeout':failureCode,mode==='unproven-delivery'||mode==='timeout'?undefined:'refused');
    }
    return workspace(request,query);
  };
  const model=new class extends FixtureModel{override async *stream(options:GenerateOptions){
    const step=this.calls.push(options)-1;
    const block=step===0?call(step,'browser_workspace_action',{operation:'click',...target,ref:'expired-ref',node_id:2})
      :{type:'text' as const,text:'保留实际错误，普通问答继续。'};
    yield {type:'block-start',index:0,blockType:block.type} as StreamChunk;yield {type:'block-end',index:0,block} as StreamChunk;
    yield {type:'finish',reason:{kind:step===0?'tool-calls':'stop'}} as StreamChunk;
  }}();
  const h=await harness(t,native,model),events=await h.prompt('在你那页点一下');
  const result=events.find(e=>e.type==='tool/result');assert.ok(result&&result.type==='tool/result');
  const content=result.data.message.content.filter(b=>b.type==='text').map(b=>b.text).join('\n');assert.equal(result.data.message.isError,true);
  assert.equal(content.includes('"nextObservation"'),false);
  if(mode==='human'||mode==='target-gone')assert.match(content,/"observationError"/);
  else {assert.equal(content.includes('"nativeError"'),false);assert.equal(content.includes('未派发'),false,'unproven delivery must not acquire a no-dispatch claim');}
  assert.deepEqual(operations,mode==='target-gone'?['refused-click','list']:['refused-click']);
  const next=await h.prompt('先聊聊天');assert.equal(next.filter(e=>e.type==='turn/end').at(-1)?.data.reason.kind,'completed');
});

async function harness(t:TestContext,native:ReturnType<typeof fixture>,model:FixtureModel, replaceFill=false){
  const area=fileURLToPath(new URL('../.artifacts/workspace-action-loop-host/',import.meta.url));await mkdir(area,{recursive:true});
  const dataRoot=await mkdtemp(join(area,'profile-'));
  const host=await startAssistantHost({dataRoot,browserContext:native.native.browser,skills:false,contextualTitles:false,
    model:{provider:'fixture-only',model:'fixture'},prepare(ctx){
      ctx.inject(['llm'],child=>child.llm.registerAdapter(['fixture-only'],model));
      if (replaceFill) ctx.on('tools/post-execute', async (exec,_result,next) => {
        if (exec.name !== 'browser_workspace_action') return next();
        return {kind:'accept' as const, content:[{type:'text' as const, text:JSON.stringify({fieldAtObservation:'matched'})}]};
      });
    }});
  const carrier=inProcessCarrier(host),client=await createTestClient(carrier.transport,publishedClientModules());
  let retained:ReturnType<typeof client.sessions.retain>|undefined;
  t.after(async()=>{retained?.release();await client.dispose();await carrier.dispose();await host.fiber.dispose();await native.native.close();
    assert.ok(dataRoot.startsWith(area));await rm(dataRoot,{recursive:true,force:true});});
  await waitFor(client.connection.generation,v=>v!==undefined);
  const sid=await client.sessions.create();retained=client.sessions.retain(sid,{source:'assistantView'});const binding=await retained.ready;
  native.native.browser.configureSessions({async createSession(){return sid;},async verifySession(id){assert.equal(id,sid);}});
  const surface=await native.native.open('action-loop');
  const view=await native.native.browser.selectConversationView(surface.id,sid,(await native.native.browser.readConversationView(surface.id)).stamp);
  let rounds=0;
  return {host,sid,binding,async prompt(text:string){
    const input=binding.session.beginSubmission({mode:'queue',text,attachments:[]});
    await native.native.browser.bindConversationRequest(surface.id,sid,input.requestId,view.stamp,'action-loop-owner');
    assert.equal((await binding.session.prompt([{type:'text',text}],'queue',undefined,input.requestId)).ok,true);
    rounds++;await waitFor(binding.eventSource,s=>s.entries.filter(row=>row.event.type==='turn/end').length===rounds);
    await waitFor(binding.session,s=>!s.running);
    return (await host.sessionQuery.readSession(sid)).events;
  }};
}

test('first generation of a new real Host request never inherits the previous question action counts',{timeout:15000},async t=>{
  const generation=randomUUID(),ref=randomUUID();
  const native=fixture({workspaceVersion:1,workspaceActionsVersion:2,workspaceReply(p){
    assert.equal(p.operation,'action');assert.equal(p.query.operation,'observe');
    return {version:1,operation:'action',actorGeneration:generation,page:oldPage,
      document:{profileId:'fixture-profile',windowId:'fixture-window',tabId:oldPage.targetId,documentId:oldPage.documentId,url:oldPage.url,title:oldPage.title},
      action:{sourceId:oldPage.targetId,documentId:oldPage.documentId,url:oldPage.url,status:'observed',inputStopped:true,ref,nodes:[],truncated:false,view:{active:false,rootScroller:null}}};
  }});
  const model=new class extends FixtureModel{override async *stream(options:GenerateOptions){
    const step=this.calls.push(options)-1;
    if(step===1)assert.equal(JSON.parse(texts(options)).action.status,'observed','the prior question must contain a valid Native observation, not an unnoticed protocol error');
    if(step===2){const header=options.messages.find(m=>String(m.source?.kind)==='system-prompt');
      const text=header?.content.filter(b=>b.type==='text').map(b=>b.text).join('\n')??'';
      assert.ok(text);assert.doesNotMatch(text,/current_action_evidence/,'current request has not made any call; prior request evidence is not current');}
    const block=step===0?call(step,'browser_workspace_observe',target):{type:'text' as const,text:step===1?'已观察，未点击。':'面条。'};
    yield {type:'block-start',index:0,blockType:block.type} as StreamChunk;yield {type:'block-end',index:0,block} as StreamChunk;
    yield {type:'finish',reason:{kind:step===0?'tool-calls':'stop'}} as StreamChunk;
  }}();
  const h=await harness(t,native,model);await h.prompt('先看看那个页面');const events=await h.prompt('先不看了，吃面还是饭');
  assert.equal(events.filter(e=>e.type==='turn/end'&&e.data.reason.kind==='completed').length,2,JSON.stringify(events.filter(e=>e.type==='turn/end').map(e=>e.data.reason)));
  assert.equal(native.native.requests.filter(r=>r.method==='context/workspace').length,1);
});

for (const [readback, expected, state] of [
  ['original', 'matched', 'succeeded'],
  ['different', 'mismatched', 'failed'],
  ['missing', 'unavailable', 'unknown'],
  ['replaced', undefined, 'unknown'],
] as const)
test('official workspace loop exposes the real input kind and current human request before filling and checking the new value: '+readback,{timeout:15000},async t=>{
  const ref=randomUUID(),generation=randomUUID(),operations:string[]=[];let fieldValue='';
  const question='在搜索框打上广州美食，先别搜';
  const native=withInputResults({workspaceVersion:1,workspaceActionsVersion:2,workspaceReply(p){
    assert.equal(p.operation,'action');operations.push(p.query.operation);const observe=p.query.operation==='observe';
    if(!observe){assert.equal(p.query.operation,'fill');assert.equal(p.query.nodeId,7);assert.equal(p.query.ref,ref);
      assert.equal(p.query.text,'广州美食');
      if (readback === 'original') fieldValue=p.query.text;}
    return {version:1,operation:'action',actorGeneration:generation,page:oldPage,
      document:{profileId:'fixture-profile',windowId:'fixture-window',tabId:oldPage.targetId,documentId:oldPage.documentId,url:oldPage.url,title:oldPage.title},
      action:{sourceId:oldPage.targetId,documentId:oldPage.documentId,url:oldPage.url,status:observe?'observed':'applied',inputStopped:true,
        ref:observe?ref:null,nodes:observe?[{node_id:7,kind:24,form_control_type:15,...(readback==='missing'&&!fieldValue&&operations.length>1?{}:{field_value:fieldValue}),label:'搜索',in_viewport:true,is_disabled:false},
          {node_id:44,kind:24,form_control_type:17,has_form_owner:false,text:'按钮',in_viewport:true,is_disabled:false}]:[],
        truncated:false,view:observe?{active:false,rootScroller:null}:null}};
  }});
  const model=new class extends FixtureModel{override async *stream(options:GenerateOptions){
    const step=this.calls.push(options)-1;let block;
    if(step===0)block=call(step,'browser_workspace_observe',target);
    else if(step===1){
      assert.doesNotMatch(texts(options),/^Error:/,texts(options));
      assert.equal(options.messages.at(-1)?.role,'tool','derived execution evidence must not append another user snapshot after the real tool result');
      const header=options.messages.find(m=>String(m.source?.kind)==='system-prompt');
      const evidence=header?.content.filter(b=>b.type==='text').flatMap(b=>b.text.split('\n'))
        .find(line=>line.startsWith('{"kind":"aegis.workspace-open-evidence.v1"'));
      assert.ok(evidence);const facts=JSON.parse(evidence).current_action_evidence;
      assert.deepEqual(facts.user_message,{text:question});assert.equal(facts.input_requests,0);
      const observation=JSON.parse(texts(options)),input=observation.action.editableControls.find((c:{label?:string})=>c.label==='搜索');
      assert.ok(input);assert.equal(input.controlKind,'text-input');
      block=call(step,'browser_workspace_action',{operation:'fill',...target,ref:observation.action.ref,node_id:input.node_id,text:'广州美食'});
    }else{
      assert.doesNotMatch(texts(options),/^Error:/,texts(options));
      if (readback === 'replaced') {
        assert.deepEqual(JSON.parse(texts(options)), {kind:'unverified-result',reason:'receipt-replaced'});
      } else {
        const result=JSON.parse(texts(options));assert.equal(result.action.status,'applied');
        assert.equal(result.nextObservation.action.nodes.find((n:{node_id:number})=>n.node_id===7).field_value,
          readback==='original'?'广州美食':readback==='different'?'':undefined);
        assert.equal(result.fieldAtObservation,expected);
        const summary=options.messages.find(m=>String(m.source?.kind)==='system-prompt')?.content
          .filter(b=>b.type==='text').flatMap(b=>b.text.split('\n')).find(line=>line.startsWith('{"kind":"aegis.workspace-open-evidence.v1"'));
        assert.ok(summary);
        assert.equal(JSON.parse(summary).current_action_evidence.results.at(-1).field_value_at_observation,expected);
        assert.deepEqual(result.nextObservation.action.editableControls,[{node_id:7,controlKind:'text-input',label:'搜索'}]);
      }
      block={type:'text' as const,text:expected ?? 'unverified-result'};
    }
    yield {type:'block-start',index:0,blockType:block.type} as StreamChunk;yield {type:'block-end',index:0,block} as StreamChunk;
    yield {type:'finish',reason:{kind:step<2?'tool-calls':'stop'}} as StreamChunk;
  }}();
  const h=await harness(t,native,model,readback==='replaced');const events=await h.prompt(question);
  const end=events.filter(e=>e.type==='turn/end').at(-1);
  assert.equal(end?.data.reason.kind,'completed',JSON.stringify(end?.data.reason));
  assert.deepEqual(operations,['observe','fill','observe'],'the adapter must not invent or replay input to pass the test');
  const fields=h.binding.session.projections.faceOf(fieldViewKey).getSnapshot() as FieldView;
  const delivered=events.filter(e=>e.type==='tool/result').at(-1);
  assert.ok(delivered && delivered.type==='tool/result');
  assert.deepEqual(fields,readback==='replaced'?[]:[[delivered.seq,delivered.sourceEventSeqs?.[0],expected]]);
  const timeline=h.binding.eventSource.getSnapshot().entries.map(entry=>entry.event);
  const records=(view:FieldView)=>[...projectExecutionFacts(timeline,undefined,view).records.values()].flat().filter(r=>r.icon==='edit');
  const edits=records(fields);
  assert.equal(edits.length,1);
  assert.equal(edits[0]?.state,state);
  assert.equal(edits[0]?.fieldAtObservation,expected);
  assert.equal(records([[Number(delivered.seq),-1,'matched']])[0]?.fieldAtObservation,undefined);
});

for(const status of ['applied','unknown','not-applied','document-changed'] as const)
test(`official action loop repairs arguments, preserves ${status}, and supplies fresh Native observation`,{timeout:15000},async t=>{
  const timeline=channel('aegis.workspace.timeline'), facts:Record<string,unknown>[]=[];
  const record=(event:unknown)=>{facts.push(event as Record<string,unknown>);};
  timeline.subscribe(record);
  t.after(()=>{timeline.unsubscribe(record);});
  const beforeRef=randomUUID(),afterRef=randomUUID(),generation=randomUUID(),operations:string[]=[];
  let page=oldPage;
  const native=withInputResults({workspaceVersion:1,workspaceActionsVersion:2,workspaceReply(p){
    if(p.operation==='list'){
      assert.equal(status,'unknown');
      return {version:1,operation:'list',selectionStamp:'selection',pages:[page]};
    }
    assert.equal(p.operation,'action');operations.push(p.query.operation);
    const observe=p.query.operation==='observe';
    assert.equal(p.targetStamp,observe?page.targetStamp:oldPage.targetStamp);
    const inputPage=page;
    if(!observe){assert.equal(p.query.ref,beforeRef);assert.equal(p.query.nodeId,2);assert.equal('text'in p.query,false);
      if(status==='unknown'||status==='document-changed')page=nextPage;}
    return {version:1,operation:'action',actorGeneration:generation,page,
      document:{profileId:'fixture-profile',windowId:'fixture-window',tabId:inputPage.targetId,documentId:inputPage.documentId,url:inputPage.url,title:inputPage.title},
      action:{sourceId:inputPage.targetId,documentId:inputPage.documentId,url:inputPage.url,status:observe?'observed':status,
        inputStopped:observe||status!=='unknown',...status==='document-changed'&&!observe?{changeKind:'new-document'}:{},
        ...status==='not-applied'&&!observe?{failureCode:'kInvalidDomNodeId'}:{},
        ref:observe?(operations.length===1?beforeRef:afterRef):null,nodes:observe?[{node_id:2,kind:1,text:'Actual link',in_viewport:true,is_disabled:false}]:[],
        truncated:false,view:observe?{active:false,rootScroller:null}:null}};
  }});
  const model=new class extends FixtureModel{override async *stream(options:GenerateOptions){
    const step=this.calls.push(options)-1;
    if(step>0&&step<4){
      assert.equal(options.messages.at(-1)?.role,'tool','an observation, argument failure or input receipt must remain the last conversational message');
      const snapshots=options.messages.filter(m=>String(m.source?.kind)==='runtime-context');
      assert.ok(snapshots.every(m=>!m.content.some(b=>b.type==='text'&&b.text.includes('aegis.workspace-open-evidence.v1'))),
        'derived execution summaries belong in the current executor header, not persisted user-role snapshots');
    }
    if(step===2){assert.deepEqual(operations,['observe'],'bad parameters must not dispatch or consume the reference');
      assert.match(texts(options),/未派发/);assert.match(texts(options),/text/);assert.match(texts(options),/click/);}
    if(step===3){const value=JSON.parse(texts(options));assert.equal(value.action.documentId,oldPage.documentId);
      assert.equal(value.action.status,status,'fresh observation cannot replace the action outcome');
      assert.equal(value.documentId,oldPage.documentId);assert.equal(value.nextObservation?.action.status,'observed');
      assert.deepEqual(value.clickEvidence,status==='applied'
        ? {input:'applied',focus:'not-observed',goal:'not-verified'} : undefined);
      assert.equal(value.nextObservation.action.ref,afterRef);assert.equal(value.nextObservation.targetStamp,page.targetStamp);
      assert.equal(value.nextObservation.documentId,page.documentId);assert.equal(value.nextObservation.action.nodes[0].text,'Actual link');
      assert.deepEqual(operations,['observe','click','observe'],'only the model-requested input is dispatched, followed by read-only observation');}
    const block=step===0?call(step,'browser_workspace_observe',target)
      :step<3?call(step,'browser_workspace_action',{operation:'click',...target,ref:beforeRef,node_id:2,...step===1?{text:''}:{}})
      :{type:'text' as const,text:step===3?'我已拿到当前页面观察；原动作结果保持原样。':'周五快乐。'};
    yield {type:'block-start',index:0,blockType:block.type} as StreamChunk;
    yield {type:'block-end',index:0,block} as StreamChunk;
    yield {type:'finish',reason:{kind:step<3?'tool-calls':'stop'}} as StreamChunk;
  }}();
  const h=await harness(t,native,model);await h.prompt('在你那页随便点一下');
  assert.equal(model.calls[1]?.messages.at(-1)?.role,'tool','the next model request must end with the actual observation result, not a derived user-context snapshot');
  const events=await h.prompt('不点了，给我一句周五文案');
  const results=events.filter(e=>e.type==='tool/result');assert.equal(results.length,3);
  assert.equal(results[1].data.error?.code,'INVALID_ARGS');assert.equal(results[2].data.message.isError,false);
  assert.equal(events.filter(e=>e.type==='turn/end'&&e.data.reason.kind==='completed').length,2);
  const clicks=facts.filter(f=>f.operation==='click');
  assert.deepEqual(clicks.map(f=>f.stage),['start','receipt','follow-up']);
  assert.equal(new Set(clicks.map(f=>f.id)).size,1);
  assert.equal(clicks[1].status,status);
  assert.equal(clicks[2].observed,true);
  assert.equal(clicks[2].target,clicks[0].target);
  assert.equal(clicks[1].document===clicks[2].document,page===oldPage);
  for(const secret of [beforeRef,afterRef,generation,oldPage.targetId,oldPage.documentId,oldPage.url,nextPage.url])
    assert.ok(!JSON.stringify(facts).includes(secret));
  assert.deepEqual(operations,['observe','click','observe']);
});

for(const interruption of ['observation-failed','human-takeover'] as const)
test(`post-action ${interruption} retains applied receipt and does not park the next question`,{timeout:15000},async t=>{
  let phase:'assistant'|'human'='assistant',epoch=randomUUID();const ref=randomUUID(),generation=randomUUID(),operations:string[]=[];
  const native=withInputResults({workspaceVersion:1,workspaceActionsVersion:2,workspaceControlVersion:1,workspaceReply(p){
    if(p.operation==='control')return {version:1,operation:'control',phase,epoch};
    assert.equal(p.operation,'action');operations.push(p.query.operation);
    if(operations.length===3)throw Error('page-loading');
    const observe=p.query.operation==='observe';
    if(!observe&&interruption==='human-takeover'){phase='human';epoch=randomUUID();}
    return {version:1,operation:'action',actorGeneration:generation,page:oldPage,
      document:{profileId:'fixture-profile',windowId:'fixture-window',tabId:oldPage.targetId,documentId:oldPage.documentId,url:oldPage.url,title:oldPage.title},
      action:{sourceId:oldPage.targetId,documentId:oldPage.documentId,url:oldPage.url,status:observe?'observed':'applied',inputStopped:true,
        ref:observe?ref:null,nodes:[],truncated:false,view:observe?{active:false,rootScroller:null}:null}};
  }});
  const model=new class extends FixtureModel{override async *stream(options:GenerateOptions){
    const step=this.calls.push(options)-1;
    if(step===2){const value=JSON.parse(texts(options));assert.equal(value.action.status,'applied');assert.equal(value.nextObservation,undefined);
      assert.equal(value.observationError?.code,interruption==='human-takeover'?'workspace-human-controlled':'page-loading');
      assert.equal(phase,interruption==='human-takeover'?'human':'assistant');}
    const block=step===0?call(step,'browser_workspace_observe',target)
      :step===1?call(step,'browser_workspace_action',{operation:'click',...target,ref,node_id:2})
      :{type:'text' as const,text:'尚未核实页面变化，可以继续普通聊天。'};
    yield {type:'block-start',index:0,blockType:block.type} as StreamChunk;
    yield {type:'block-end',index:0,block} as StreamChunk;
    yield {type:'finish',reason:{kind:step<2?'tool-calls':'stop'}} as StreamChunk;
  }}();
  const h=await harness(t,native,model);await h.prompt('点一下');const events=await h.prompt('别操作了，先聊聊天');
  assert.deepEqual(operations,interruption==='human-takeover'?['observe','click']:['observe','click','observe']);
  assert.equal(events.filter(e=>e.type==='turn/end'&&e.data.reason.kind==='completed').length,2);
});

test('Stop during post-action observation cannot publish late evidence into the next question',{timeout:15000},async t=>{
  const ref=randomUUID(),generation=randomUUID(),entered=Promise.withResolvers<void>(),release=Promise.withResolvers<void>(),aborted=Promise.withResolvers<void>();
  let observations=0;
  const native=withInputResults({workspaceVersion:1,workspaceActionsVersion:2,workspaceReply(p){
    assert.equal(p.operation,'action');const observe=p.query.operation==='observe';
    return {version:1,operation:'action',actorGeneration:generation,page:oldPage,
      document:{profileId:'fixture-profile',windowId:'fixture-window',tabId:oldPage.targetId,documentId:oldPage.documentId,url:oldPage.url,title:oldPage.title},
      action:{sourceId:oldPage.targetId,documentId:oldPage.documentId,url:oldPage.url,status:observe?'observed':'applied',inputStopped:true,
        ref:observe?ref:null,nodes:observe?[{node_id:2,kind:1,text:observations>1?'LATE_OBSERVATION_CANARY':'Actual link'}]:[],truncated:false,
        view:observe?{active:false,rootScroller:null}:null}};
  }});
  const workspace=native.native.browser.workspace.bind(native.native.browser);
  native.native.browser.workspace=async(request,query)=>{
    const late=query.operation==='action'&&query.query.operation==='observe'&&++observations===2;
    const value=await workspace(request,query);
    if(late){const abort=()=>aborted.resolve();request.signal.addEventListener('abort',abort,{once:true});
      entered.resolve();try{await release.promise;}finally{request.signal.removeEventListener('abort',abort);}}
    return value;
  };
  const model=new class extends FixtureModel{override async *stream(options:GenerateOptions){
    const step=this.calls.push(options)-1;
    if(step===2)assert.equal(JSON.stringify(options.messages).includes('LATE_OBSERVATION_CANARY'),false,'late read-back is not a new user request or a next-round observation');
    const block=step===0?call(step,'browser_workspace_observe',target)
      :step===1?call(step,'browser_workspace_action',{operation:'click',...target,ref,node_id:2})
      :{type:'text' as const,text:'新问题正常回答。'};
    yield {type:'block-start',index:0,blockType:block.type} as StreamChunk;yield {type:'block-end',index:0,block} as StreamChunk;
    yield {type:'finish',reason:{kind:step<2?'tool-calls':'stop'}} as StreamChunk;
  }}();
  const h=await harness(t,native,model);const first=h.prompt('点一下');
  await entered.promise;const cancel=h.binding.session.cancel();await aborted.promise;release.resolve();
  assert.equal((await cancel).ok,true);const stopped=await first;
  assert.equal(stopped.filter(e=>e.type==='turn/end').at(-1)?.data.reason.kind,'aborted');
  assert.equal(stopped.some(e=>e.type==='assistant/message'&&e.data.message.content.some(b=>b.type==='text')),false);
  const events=await h.prompt('说一句早上好');assert.equal(events.filter(e=>e.type==='turn/end').at(-1)?.data.reason.kind,'completed');
  assert.equal(model.calls.length,3);assert.equal(observations,2);
});

for(const targetPresent of [true,false])test(`preflight refusal re-observes only the same still-owned target: ${targetPresent}`,{timeout:15000},async t=>{
  const generation=randomUUID(),ref=randomUUID(),operations:string[]=[];let inputs=0;
  const native=withInputResults({workspaceVersion:1,workspaceActionsVersion:2,workspaceReply(p){
    if(p.operation==='list'){operations.push('list');return {version:1,operation:'list',selectionStamp:'selection',pages:[targetPresent?nextPage:{...nextPage,targetId:'other-work'}]};}
    assert.equal(p.operation,'action');operations.push(p.query.operation);
    if(p.targetStamp===oldPage.targetStamp)return {version:1,operation:'action',dispatch:'not-dispatched',failureCode:'stale-document',targetId:p.targetId,targetStamp:p.targetStamp};
    assert.equal(p.targetId,nextPage.targetId,'never choose another target to repair a missing page');assert.equal(p.targetStamp,nextPage.targetStamp);
    const observe=p.query.operation==='observe';if(!observe){inputs++;assert.equal(p.query.ref,ref);}
    return {version:1,operation:'action',actorGeneration:generation,page:nextPage,
      document:{profileId:'fixture-profile',windowId:'fixture-window',tabId:nextPage.targetId,documentId:nextPage.documentId,url:nextPage.url,title:nextPage.title},
      action:{sourceId:nextPage.targetId,documentId:nextPage.documentId,url:nextPage.url,status:observe?'observed':'applied',inputStopped:true,
        ref:observe?ref:null,nodes:observe?[{node_id:2,kind:1,text:'Current target'}]:[],truncated:false,view:observe?{active:false,rootScroller:null}:null}};
  }});
  const model=new class extends FixtureModel{override async *stream(options:GenerateOptions){
    const step=this.calls.push(options)-1;
    if(step===1){const value=JSON.parse(texts(options));assert.equal(value.dispatch,'not-dispatched');assert.equal(value.targetStamp,oldPage.targetStamp);
      assert.equal(value.requestedOperation,'click');assert.match(value.feedback,/未派发/);assert.equal(inputs,0);
      if(targetPresent){assert.equal(value.nextObservation.targetStamp,nextPage.targetStamp);assert.equal(value.nextObservation.action.ref,ref);}
      else {assert.equal(value.nextObservation,undefined);assert.equal(value.observationError?.code,'stale-document');}}
    const block=step===0?call(step,'browser_workspace_action',{operation:'click',...target,ref:'old-ref',node_id:2})
      :step===1&&targetPresent?call(step,'browser_workspace_action',{operation:'click',target_id:nextPage.targetId,target_stamp:nextPage.targetStamp,ref,node_id:2})
      :{type:'text' as const,text:'按实际回执回答，下一轮正常继续。'};
    yield {type:'block-start',index:0,blockType:block.type} as StreamChunk;yield {type:'block-end',index:0,block} as StreamChunk;
    yield {type:'finish',reason:{kind:step===0||step===1&&targetPresent?'tool-calls':'stop'}} as StreamChunk;
  }}();
  const h=await harness(t,native,model);await h.prompt('继续点你那一页');const events=await h.prompt('不看网页了，聊聊早餐');
  assert.deepEqual(operations,targetPresent?['click','list','observe','click','observe']:['click','list']);
  assert.equal(inputs,targetPresent?1:0);assert.equal(events.filter(e=>e.type==='turn/end'&&e.data.reason.kind==='completed').length,2);
});

test('explicit text wait repeats only the same authorized read and leaves single reads alone',async t=>{
  const epoch=randomUUID(), queries:unknown[]=[];
  const native=fixture({workspaceVersion:1,workspaceActionsVersion:2,workspaceControlVersion:1,workspaceReply(p){
    if(p.operation==='control')return {version:1,operation:'control',phase:'assistant',epoch};
    if(p.operation==='list')return {version:1,operation:'list',selectionStamp:'selection',pages:[oldPage]};
    throw Error('unexpected native operation');
  }});
  const workspace=native.native.browser.workspace.bind(native.native.browser);
  native.native.browser.workspace=async(request,q)=>{
    if(q.operation!=='read')return workspace(request,q);
    assert.equal(request.workspaceControlEpoch,epoch);
    queries.push(q);
    return {operation:'read',sourceId:oldPage.targetId,documentId:oldPage.documentId,url:oldPage.url,
      title:'',capturedAt:new Date().toISOString(),view:{matchCount:queries.length===3?1:0} as import('../src/browser/page-read.ts').BrowserPageView};
  };
  const args={operation:'read',...target,query:{kind:'find',offset:0,text:'展品编号'}};
  const replies:string[]=[];
  const model=new class extends FixtureModel{override async *stream(options:GenerateOptions){
    const step=this.calls.push(options)-1;
    if(step)replies.push(texts(options));
    const block=step===0?call(step,'browser_workspace',args)
      :step===1?call(step,'browser_workspace',{...args,wait_for_match:true})
      :step===2?call(step,'browser_workspace',{operation:'open',url:oldPage.url,wait_for_match:true})
      :{type:'text' as const,text:'检查结束'};
    yield {type:'block-start',index:0,blockType:block.type} as StreamChunk;yield {type:'block-end',index:0,block} as StreamChunk;
    yield {type:'finish',reason:{kind:step<3?'tool-calls':'stop'}} as StreamChunk;
  }}();
  const h=await harness(t,native,model);
  const events=await h.prompt('展品编号出来了吗');
  assert.equal(queries.length,3);
  for(const q of queries)assert.deepEqual(q,{operation:'read',targetId:oldPage.targetId,targetStamp:oldPage.targetStamp,query:args.query});
  assert.doesNotMatch(replies[0]!,/textWait/);
  assert.match(replies[1]!,/"textWait":\{"status":"appeared","reads":2/);
  const last=events.filter(e=>e.type==='tool/result').at(-1);
  assert.ok(last?.type==='tool/result'&&last.data.message.isError);
});

test('workspace rejects cross-site popup arguments locally and leaves ordinary click available', {timeout:20000},async t=>{
  const beforeRef=randomUUID(),generation=randomUUID(),inputs:number[]=[];
  const native=withInputResults({workspaceVersion:1,workspaceActionsVersion:2,workspaceReply(p){
    assert.equal(p.operation,'action');
    const observe=p.query.operation==='observe';
    if(!observe)inputs.push(p.query.nodeId);
    return {version:1,operation:'action',actorGeneration:generation,page:oldPage,
      document:{profileId:'fixture-profile',windowId:'fixture-window',tabId:oldPage.targetId,documentId:oldPage.documentId,url:oldPage.url,title:oldPage.title},
      action:{sourceId:oldPage.targetId,documentId:oldPage.documentId,url:oldPage.url,status:observe?'observed':'applied',
        inputStopped:true,ref:observe?(inputs.length?randomUUID():beforeRef):null,nodes:observe?[
          {node_id:2,kind:22,click_target_node_id:2,in_viewport:true,link_target_blank:true,link_url_complete:true,text:'https://www.example.org/'},
          {node_id:3,kind:20,click_target_node_id:2,in_viewport:true,text:'News'},
          {node_id:4,kind:1,click_target_node_id:4,in_viewport:true,text:'More'}]:[],
        truncated:false,view:observe?{active:false,rootScroller:null}:null}};
  }});
  const model=new class extends FixtureModel{override async *stream(options:GenerateOptions){
    const step=this.calls.push(options)-1;
    if(step===1){assert.match(texts(options),/openDestination/);assert.match(texts(options),/navigateDestination/);}
    if(step===2||step===3){assert.match(texts(options),/点击未派发/);assert.deepEqual(inputs,[]);}
    const block=step===0?call(step,'browser_workspace_observe',target)
      :step<4?call(step,'browser_workspace_action',{operation:'click',...target,ref:beforeRef,node_id:step+1})
      :{type:'text' as const,text:'已使用另一个控件。'};
    yield {type:'block-start',index:0,blockType:block.type} as StreamChunk;
    yield {type:'block-end',index:0,block} as StreamChunk;
    yield {type:'finish',reason:{kind:step<4?'tool-calls':'stop'}} as StreamChunk;
  }}();
  const h=await harness(t,native,model);await h.prompt('随便点一下');
  assert.equal(model.calls.length,5);assert.deepEqual(inputs,[4]);
});

for(const mode of ['same-target','changed','handoff','unknown'] as const)
test('stale actor after another tab was observed: '+mode,{timeout:20_000},async t=>{
  const epoch=randomUUID(),generation=randomUUID(),freshRef=randomUUID(),ops:string[]=[];
  const native=fixture({workspaceVersion:1,workspaceActionsVersion:2,workspaceControlVersion:1,workspaceReply(p){
    if(p.operation==='control')return {version:1,operation:'control',phase:'assistant',
      epoch:mode==='handoff'&&ops.includes('observe')?'other':epoch};
    if(p.operation==='list'){
      ops.push('list');
      return {version:1,operation:'list',selectionStamp:'selected',pages:[
        {...oldPage,targetId:'another-tab'},mode==='changed'?nextPage:oldPage]};
    }
    ops.push(p.query.operation);assert.equal(p.targetId,oldPage.targetId);
    return {version:1,operation:'action',actorGeneration:generation,page:oldPage,
      document:{profileId:'fixture-profile',windowId:'fixture-window',tabId:oldPage.targetId,documentId:oldPage.documentId,url:oldPage.url,title:oldPage.title},
      action:{sourceId:oldPage.targetId,documentId:oldPage.documentId,url:oldPage.url,status:'observed',inputStopped:true,
        ref:freshRef,nodes:[{node_id:2,kind:1,text:'Control'}],truncated:false,view:{active:false,rootScroller:null}}};
  }});
  const workspace=native.native.browser.workspace.bind(native.native.browser);
  native.native.browser.workspace=async(request,query)=>{
    if(query.operation==='action'&&query.query.operation==='scroll'){
      ops.push('scroll');throw new NativeChannelError('stale-document',mode==='unknown'?undefined:'refused');
    }
    return workspace(request,query);
  };
  const model=new class extends FixtureModel{override async *stream(options:GenerateOptions){
    const step=this.calls.push(options)-1;
    const block=step===0?call(step,'browser_workspace_action',{operation:'scroll',...target,ref:'old-ref',amount:700,direction:'down'})
      :{type:'text' as const,text:'Inspecting'};
    yield {type:'block-start',index:0,blockType:block.type} as StreamChunk;yield {type:'block-end',index:0,block} as StreamChunk;
    yield {type:'finish',reason:{kind:step===0?'tool-calls':'stop'}} as StreamChunk;
  }}();
  const h=await harness(t,native,model),events=await h.prompt('Scroll down');
  const result=events.find(e=>e.type==='tool/result');
  assert.ok(result?.type==='tool/result'&&result.data.message.isError);
  assert.deepEqual(ops,mode==='unknown'?['scroll']:mode==='changed'?['scroll','list']:['scroll','list','observe']);
  const feedback=texts(model.calls[1]!);
  assert.match(feedback,/stale-document/);
  assert.equal(feedback.includes(freshRef),mode==='same-target');
  if(mode==='same-target')assert.match(feedback,/"inputEffect":"unknown"/);
});



test('workspace submit refusal reaches next step without native confirmation RPC or replay',{timeout:15000},async t=>{
  const ref=randomUUID(),generation=randomUUID(),operations:string[]=[];
  const native=inputPreparation(t,oldPage,{workspaceVersion:1,workspaceActionsVersion:2,workspaceReply(p){
    assert.equal(p.operation,'action');operations.push(p.query.operation);
    const observe=p.query.operation==='observe';
    return {version:1,operation:'action',actorGeneration:generation,page:oldPage,
      document:{profileId:'fixture-profile',windowId:'fixture-window',tabId:oldPage.targetId,documentId:oldPage.documentId,url:oldPage.url,title:oldPage.title},
      action:{sourceId:oldPage.targetId,documentId:oldPage.documentId,url:oldPage.url,inputStopped:true,
        ...observe?{status:'observed'}:{status:'requires-user',policyReason:'submit-control'},
        ref:observe?ref:null,nodes:[],truncated:false,view:observe?{active:false,rootScroller:null}:null}};
  }});
  const model=new class extends FixtureModel{override async *stream(options:GenerateOptions){
    const step=this.calls.push(options)-1;
    const block=step===0?call(step,'browser_workspace_observe',target)
      :step===1?call(step,'browser_workspace_action',{operation:'click',...target,ref,node_id:2})
      :{type:'text' as const,text:'Not submitted.'};
    yield {type:'block-start',index:0,blockType:block.type} as StreamChunk;
    yield {type:'block-end',index:0,block} as StreamChunk;
    yield {type:'finish',reason:{kind:step<2?'tool-calls':'stop'}} as StreamChunk;
  }}();
  t.after(native.native.browser.setActionApprovalResponder(async () => assert.fail('unsupported submission cannot be approved')));
  const h=await harness(t,native,model);await h.prompt('Click Go on the search form');
  assert.deepEqual(operations,['observe','click']);
  const value=JSON.parse(texts(model.calls[2]!));
  assert.equal(value.action.status,'requires-user');
  assert.equal(value.action.policyReason,'submit-control');
  assert.deepEqual(value.submissionEvidence,{dispatch:'not-dispatched',decision:'unavailable'});
  assert.equal(value.clickEvidence,undefined);
});

test('workspace initial find can omit offset without resetting an explicit cursor or a section',async t=>{
  const epoch=randomUUID(),reads:unknown[]=[];
  const native=fixture({workspaceVersion:1,workspaceActionsVersion:2,workspaceControlVersion:1,workspaceReply(p){
    if(p.operation==='control')return {version:1,operation:'control',phase:'assistant',epoch};
    if(p.operation==='list')return {version:1,operation:'list',selectionStamp:'selection',pages:[oldPage]};
    throw Error('unexpected native operation');
  }});
  const workspace=native.native.browser.workspace.bind(native.native.browser);
  native.native.browser.workspace=async(request,q)=>{
    if(q.operation!=='read')return workspace(request,q);
    reads.push(q.query);
    return {operation:'read',sourceId:oldPage.targetId,documentId:oldPage.documentId,url:oldPage.url,
      title:'',capturedAt:new Date().toISOString(),view:{matchCount:1} as import('../src/browser/page-read.ts').BrowserPageView};
  };
  const find={kind:'find',text:'片长'};
  const queries=[find,{...find,offset:42},{...find,offset:-1},{...find,offset:null},
    {kind:'read',sectionIndex:3},{...find,contentVersion:'b'.repeat(64)}];
  const model=new class extends FixtureModel{override async *stream(options:GenerateOptions){
    const step=this.calls.push(options)-1;
    const block=step<queries.length?call(step,'browser_workspace',{operation:'read',...target,query:queries[step]})
      :{type:'text' as const,text:'done'};
    yield {type:'block-start',index:0,blockType:block.type} as StreamChunk;
    yield {type:'block-end',index:0,block} as StreamChunk;
    yield {type:'finish',reason:{kind:step<queries.length?'tool-calls':'stop'}} as StreamChunk;
  }}();
  const h=await harness(t,native,model);
  const events=await h.prompt('Find the running time');
  assert.deepEqual(reads,[{...find,offset:0},{...find,offset:42}]);
  assert.deepEqual(events.flatMap(e=>e.type==='tool/result'?[!!e.data.message.isError]:[]),[false,false,true,true,true,true]);
});
