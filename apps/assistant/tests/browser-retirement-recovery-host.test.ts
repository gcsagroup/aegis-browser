import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {mkdir,mkdtemp,readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {ToolCallId,type GenerateOptions,type StreamChunk} from '@deepseek-ai/dsh-llm';
import {defineTool} from '@deepseek-ai/dsh-tools';
import {startAssistantHost} from '../src/host/host.ts';
import {parseFirecrawlMcpConfig} from '../src/host/firecrawl.ts';
import {createNativeFixture} from './support/native.ts';
import {createTestClient} from './support/client.ts';
import {FixtureModel,inProcessCarrier,publishedClientModules,waitFor} from './support/runtime.ts';

type Command={name:string;args:object};
type Plan=(options:GenerateOptions)=>readonly Command[];
const REF='12345678-1234-1234-1234-123456789abc';
const BODY='RECOVERY_CURRENT_AUTHORIZED_BODY';
const DONE='已核对当前资料；原输入结果仍未确认，没有重复操作。';

class RecoveryModel extends FixtureModel{
  plans:Plan[]=[];
  answer=DONE;
  duplicateCallId?:string;
  override async *stream(options:GenerateOptions):AsyncIterable<StreamChunk>{
    this.calls.push(options);
    const commands=this.plans.shift()?.(options)??[];
    if(commands.length){
      for(const [index,command] of commands.entries()){
        assert.ok(options.tools?.some(tool=>tool.name===command.name),`the actual model step must offer ${command.name}`);
        yield {type:'block-start',index,blockType:'tool-call'};
        yield {type:'block-end',index,block:{type:'tool-call',id:ToolCallId(this.duplicateCallId??`recovery-${this.calls.length}-${index}`),
          name:command.name,arguments:JSON.stringify(command.args)}};
      }
      yield {type:'finish',reason:{kind:'tool-calls'}};return;
    }
    yield {type:'block-start',index:0,blockType:'text'};
    yield {type:'block-end',index:0,block:{type:'text',text:this.answer}};
    yield {type:'finish',reason:{kind:'stop'}};
  }
}

async function setup(t:TestContext,{stopAck=true,select=false,priorNavigation=false,recoverNavigation=false,allowDownload=false,publicReads=false}:
  {stopAck?:boolean;select?:boolean;priorNavigation?:boolean;recoverNavigation?:boolean;allowDownload?:boolean;publicReads?:boolean}={}){
  const base=fileURLToPath(new URL('../.artifacts/retirement-recovery-host/',import.meta.url));
  await mkdir(base,{recursive:true});const home=await mkdtemp(join(base,'profile-'));
  const publicCallsFile=join(home,'public-calls.jsonl');
  const model=new RecoveryModel(),navigationTokens=new Map<string,string>();let unclassifiedCalls=0,commandCalls=0;
  const native=createNativeFixture({preauthorizedActions:true,navigationVersion:3,
    navigationReply(method,payload){
      if(method==='context/navigation-bind') {
        assert.equal(typeof payload.requestId,'string');
        const token=navigationTokens.get(payload.requestId)??randomUUID();
        navigationTokens.set(payload.requestId,token);
        return {token,sourceId:payload.sourceId,sourceStamp:payload.sourceStamp};
      }
      assert.equal(payload.token,navigationTokens.get(payload.requestId),'Native accepts only the exact request navigation token');
      if(method==='context/navigation-end')return {ended:true};
      if((priorNavigation||recoverNavigation)&&method==='context/navigation'){
        assert.equal(payload.operation,'navigate');assert.equal(payload.target,'current');
        assert.equal(payload.sourceId,'A');assert.equal(payload.url,'https://example.test/after-navigation');
        const context=[...native.contexts.values()][0]!,tab=context.tabs.get('A')!;
        native.navigate('A',{url:payload.url,documentId:'document-after-navigation',text:'Fresh shared navigation source.'});
        for(const grant of context.grants.values())grant.documents=grant.documents.filter(document=>document.tabId!=='A');
        return {operation:'navigate',dispatch:'dispatched',targetId:'A',targetStamp:tab.linkedStamp,
          navigation:{status:'committed',url:payload.url},presentation:{status:'shown'}};
      }
      throw Error('No navigation may be dispatched by this recovery fixture');
    },
    tabCommandReply:payload=>{
      ++commandCalls;
      if(allowDownload){assert.equal(payload.operation,'download');return {kind:'aegis-browser-download',sourceId:'A',
        status:'complete',guid:randomUUID(),fileName:'controlled.txt',mimeType:'text/plain',receivedBytes:5,totalBytes:5};}
      throw Error('An old request mutation reached Native');
    },
    pageReply:payload=>{
      const reading=payload.query.kind==='read',finding=payload.query.kind==='find';
      return {text:reading?BODY:'',page:{contentVersion:'d'.repeat(64),totalBytes:BODY.length,scanTruncated:false,
        offset:0,endOffset:BODY.length,nextOffset:null,nextSectionIndex:null,text:reading?BODY:'',matchCount:finding?1:0,
        matches:finding?[{offset:0,text:BODY,heading:false}]:[],sections:[],status:'complete',
        ...finding?{headingPreviews:[],headingPreviewsTruncated:false}:{}}};
    },
    actionReply:(method,payload)=>{
      if(method==='context/action-begin')return {accepted:true};
      if(method==='context/action-end')return {inputStopped:stopAck};
      const observing=payload.query.operation==='observe';
      if(!observing)assert.equal(payload.query.operation,select?'select':'fill');
      return {sourceId:'A',documentId:payload.document.documentId,url:payload.document.url,
        status:observing?'observed':'unknown',ref:observing?REF:null,
        nodes:observing?[select?{node_id:7,form_control_type:12,select_options:[
          {value:'old',text:'Old',is_selected:true,is_disabled:false},
          {value:'new',text:'New',is_selected:false,is_disabled:false}],options_incomplete:false}
          :{node_id:7,form_control_type:8,in_viewport:true,field_value:''}]:[],
        truncated:false,inputStopped:observing,view:observing?{active:true,rootScroller:null}:null};
    }});
  native.addTab({tabId:'A',text:'Original shared source before the failed input.'});
  const host=await startAssistantHost({dataRoot:home,skills:false,contextualTitles:false,
    model:{provider:'fixture-only',model:'fixture'},browserContext:native.browser,
    ...publicReads?{firecrawlMcp:parseFirecrawlMcpConfig({command:process.execPath,
      args:[fileURLToPath(new URL('./support/firecrawl-server.js',import.meta.url))],
      env:{AEGIS_TEST_FIRECRAWL_CALLS:publicCallsFile}})}:{},
    prepare(ctx){ctx.inject(['llm','tools'],child=>{
      child.llm.registerAdapter(['fixture-only'],model);
      child.tools.register(defineTool({name:'retirement_unclassified',description:'A controlled undeclared-effect tool.',
        parameters:{},output:{schema:{type:'string'},render:(_args,value)=>[{type:'text',text:value}]},
        execute:async()=>{++unclassifiedCalls;return 'must not execute after retirement';}}));
    });}});
  const carrier=inProcessCarrier(host),client=await createTestClient(carrier.transport,publishedClientModules());
  await waitFor(client.connection.generation,value=>value!==undefined);
  native.browser.configureSessions({createSession:()=>client.sessions.create(),verifySession:async()=>{}});
  const surface=await native.open(),state=await native.browser.state(surface.id),sid=state.sessionId!;
  const origin=allowDownload?{id:'retirement-download-view',signal:new AbortController().signal}:undefined;
  if(origin)native.browser.setActionApprovalResponder(async(id,view,prompt)=>{
    assert.equal(id,origin.id);assert.equal(view,surface.id);
    assert.equal(prompt.workspaceAction?.operation,'download');
    assert.equal(prompt.workspaceAction.detail,'https://example.test/after-navigation');
    return {outcome:'allowed-once'};
  });
  const reference=client.sessions.retain(sid as Parameters<typeof client.sessions.retain>[0],{source:'assistantView'});
  const binding=await reference.ready;
  t.after(async()=>{reference.release();await client.dispose();await carrier.dispose();await host.fiber.dispose();await native.close();await rm(home,{recursive:true,force:true});});
  const events=()=>binding.eventSource.getSnapshot().entries.map(row=>row.event);
  const run=async(expected:'completed'|'error'='completed',text='核对操作后的真实页面；不要重复旧输入。')=>{
    const previous=events().filter(event=>event.type==='turn/start').length;
    const latest=await native.browser.state(surface.id);
    assert.equal(latest.sessionId,sid,'a fresh prompt must stay in the selected conversation');
    const submission=binding.session.beginSubmission({mode:'queue',text,attachments:[]});
    await native.browser.bindPrompt(surface.id,sid,submission.requestId,latest.selectionKey!,false,origin);
    assert.equal((await binding.session.prompt([{type:'text',text}],
      'queue',undefined,submission.requestId)).ok,true);
    await waitFor(binding.eventSource,()=>events().some(event=>event.type==='turn/end'&&event.data.turn===previous+1),'recovery turn');
    await waitFor(binding.session,value=>!value.running);
    const end=events().find(event=>event.type==='turn/end'&&event.data.turn===previous+1);
    assert.equal(end?.type==='turn/end'&&end.data.reason.kind,expected,'independent recovery must reach an honest model conclusion: '
      +JSON.stringify({reason:end?.type==='turn/end'?end.data.reason:undefined,modelCalls:model.calls.length}));
    return submission.requestId;
  };
  const results=(name:string)=>{
    const ids=new Set(events().flatMap(event=>event.type==='tool/call'&&event.data.name===name?[event.data.callId]:[]));
    return events().filter(event=>event.type==='tool/result'&&ids.has(event.data.message.toolCallId));
  };
  const assertNoReplay=()=>{
    const operations=native.requests.filter(packet=>packet.method==='context/action').map(packet=>packet.payload.query.operation);
    assert.deepEqual(operations,['observe',select?'select':'fill']);
    assert.equal(native.requests.filter(packet=>packet.method==='context/action-begin').length,1);
    assert.equal(native.requests.filter(packet=>packet.method==='context/action-permission'&&packet.payload.operation==='grant').length,0);
    assert.equal(events().filter(event=>event.type==='approval/asked').length,0);
    assert.equal(native.requests.filter(packet=>packet.method==='context/navigation').length,priorNavigation?1:0);
  };
  const observed:Plan=()=>[{name:'browser_observe',args:{source_id:'A'}}];
  const uncertain:Plan=options=>{
    const last=options.messages.findLast(message=>message.role==='tool')?.content.find(block=>block.type==='text');
    assert.equal(last?.type,'text');if(last?.type!=='text')throw Error('Missing actual observation');
    const observation=JSON.parse(last.text);assert.equal(observation.ref,REF);
    return [select?{name:'browser_select_option',args:{source_id:'A',ref:observation.ref,node_id:7,value:'new'}}
      :{name:'browser_action',args:{source_id:'A',ref:observation.ref,operation:'fill',node_id:7,text:'probe'}}];
  };
  return {native,model,events,results,run,assertNoReplay,observed,uncertain,
    publicCalls:async()=>String(await readFile(publicCallsFile)).trim().split('\n').filter(Boolean).map(line=>JSON.parse(line)),
    counters:()=>({unclassifiedCalls,commandCalls})};
}

for(const stopAck of [true,false])test(`unknown does not poison the next chat; fresh navigation is checked only with stop ACK=${stopAck}`,{timeout:30000},async t=>{
  const s=await setup(t,{stopAck,recoverNavigation:true});
  s.model.plans.push(s.observed,s.uncertain);
  const oldRequest=await s.run(stopAck?'completed':'error','帮我填一下这个。');
  s.assertNoReplay();
  const unknown=s.results('browser_action');
  assert.equal(unknown.length,1);
  if(stopAck) {
    assert.ok(unknown[0]?.type==='tool/result'&&unknown[0].data.message.content.some(block=>block.type==='text'&&block.text.includes('"status":"unknown"')));
  } else {
    const end=s.events().find(event=>event.type==='turn/end'&&event.data.turn===1);
    assert.deepEqual(end?.type==='turn/end'&&end.data.reason,{kind:'error',error:{
      message:'网页操作停止尚未确认；不会继续派发动作。',code:'UNKNOWN'}});
  }
  s.model.answer='21';
  const chatRequest=await s.run('completed','13加8是多少？');
  assert.notEqual(chatRequest,oldRequest);
  assert.equal(s.events().filter(event=>event.type==='tool/call'&&event.data.turn===2).length,0);
  assert.ok(s.events().some(event=>event.type==='assistant/message'&&event.data.turn===2&&event.data.message.content.some(block=>block.type==='text'&&block.text==='21')));
  // No fixture toggle may stand in for a real stop acknowledgement. This
  // branch proves only that ordinary chat survives the prior turn error.
  if(!stopAck) {
    assert.equal(s.native.requests.filter(packet=>packet.method==='context/navigation').length,0);
    return;
  }
  s.model.answer='页面已打开。';
  s.model.plans.push(()=>[{name:'browser_navigate',args:{url:'https://example.test/after-navigation'}}]);
  const navigationRequest=await s.run('completed','打开另一个网页。');
  assert.equal(new Set([oldRequest,chatRequest,navigationRequest]).size,3);
  const navigations=s.native.requests.filter(packet=>packet.method==='context/navigation');
  assert.equal(navigations.length,1);
  assert.equal(navigations[0]?.payload.requestId,navigationRequest,'the new turn uses only its own admitted navigation owner');
  const bindings=s.native.requests.filter(packet=>packet.method==='context/navigation-bind');
  assert.deepEqual(bindings.map(packet=>packet.payload.requestId),[oldRequest,chatRequest,navigationRequest]);
  const operations=s.native.requests.filter(packet=>packet.method==='context/action').map(packet=>packet.payload.query.operation);
  assert.deepEqual(operations,['observe','fill'],'neither later turn replays the failed old input');
  assert.equal(s.events().filter(event=>event.type==='tool/call'&&event.data.turn===3&&event.data.name==='browser_navigate').length,1);
  assert.ok(s.events().some(event=>event.type==='tool/result'&&event.data.turn===3&&!event.data.message.isError&&event.data.message.content.some(block=>block.type==='text'&&block.text.includes('"status":"committed"'))));
});

test('manual same-tab content change after unknown is captured by the next independent turn',{timeout:30000},async t=>{
  const s=await setup(t,{recoverNavigation:true});
  s.model.plans.push(s.observed,s.uncertain);
  const oldRequest=await s.run('completed','帮我填一下这个。');
  const original=s.native.requests.find(packet=>packet.method==='context/navigation-bind')!;
  s.native.navigate('A',{url:'https://example.test/manual-next-page',documentId:'manual-next-document',text:'USER_CHANGED_PAGE'});
  s.model.plans.push(options=>{
    assert.ok(JSON.stringify(options.messages).includes('https://example.test/manual-next-page'),
      'the next model request receives the actual manually changed URL');
    return [{name:'browser_navigate',args:{url:'https://example.test/after-navigation'}}];
  });
  const nextRequest=await s.run('completed','打开另一个网页。');
  assert.notEqual(nextRequest,oldRequest);
  const accepted=s.events().find(event=>event.type==='user/message'&&event.data.source.kind==='user'
    &&'rpcId' in event.data.source&&event.data.source.rpcId===nextRequest);
  assert.ok(accepted?.type==='user/message'&&'aegisBrowserReceipt' in accepted.data.source);
  if(accepted?.type!=='user/message'||!('aegisBrowserReceipt' in accepted.data.source))throw Error('Missing exact accepted capture');
  const capture=accepted.data.source.aegisBrowserReceipt.snapshot;
  assert.equal(capture.requestId,nextRequest);
  assert.equal(capture.messagePage?.tabId,'A');
  assert.equal(capture.sources.find(source=>source.id==='A')?.url,'https://example.test/manual-next-page');
  assert.equal(capture.sources.find(source=>source.id==='A')?.documentId,'manual-next-document');
  const bindings=s.native.requests.filter(packet=>packet.method==='context/navigation-bind');
  assert.equal(bindings.length,2);
  assert.equal(bindings[1]?.payload.requestId,nextRequest);
  assert.notEqual(bindings[1]?.payload.sourceStamp,original.payload.sourceStamp,
    'manual navigation cannot reuse the failed turn source stamp');
  const navigations=s.native.requests.filter(packet=>packet.method==='context/navigation');
  assert.equal(navigations.length,1);
  assert.equal(navigations[0]?.payload.requestId,nextRequest);
  assert.deepEqual(s.native.requests.filter(packet=>packet.method==='context/action').map(packet=>packet.payload.query.operation),['observe','fill']);
});

for(const stopAck of [true,false])test(`unknown input keeps an independent authorized read with stop ACK ${stopAck}`,{timeout:30000},async t=>{
  const s=await setup(t,{stopAck});
  s.model.plans.push(s.observed,s.uncertain,()=>[{name:'find_in_page',args:{source_id:'A',query:BODY}}],options=>{
    const last=options.messages.findLast(message=>message.role==='tool');
    assert.ok(last?.content.some(block=>block.type==='text'&&block.text.includes(BODY)),
      'the next model step must consume the actual new read: '+JSON.stringify(last));
    return [];
  });
  await s.run(stopAck?'completed':'error');s.assertNoReplay();assert.equal(s.model.calls.length,4);
  if(!stopAck){
    const end=s.events().find(event=>event.type==='turn/end'&&event.data.turn===1);
    assert.deepEqual(end?.type==='turn/end'&&end.data.reason,{kind:'error',error:{
      message:'网页操作停止尚未确认；不会继续派发动作。',code:'UNKNOWN'}});
  }
  const reads=s.results('find_in_page');assert.equal(reads.length,1);
  assert.ok(reads.every(event=>event.type==='tool/result'&&!event.data.message.isError),JSON.stringify(reads));
  assert.equal(s.native.requests.filter(packet=>packet.method==='context/read'&&packet.payload.query).length,1);
  assert.ok(s.events().some(event=>event.type==='assistant/message'&&event.data.message.content.some(block=>block.type==='text'&&block.text===DONE)));
});

test('an exact retired readback remains evidence without fencing the next independent read',{timeout:30000},async t=>{
  const s=await setup(t,{select:true});
  s.model.plans.push(s.observed,s.uncertain,options=>{
    assert.ok(JSON.stringify(options.messages).includes(BODY),'the one exact readback must enter the actual model input');
    return [{name:'find_in_page',args:{source_id:'A',query:BODY}}];
  });
  await s.run();s.assertNoReplay();assert.equal(s.results('find_in_page').length,1);
  assert.equal(s.native.requests.filter(packet=>packet.method==='context/read'&&packet.payload.query).length,2,
    'one exact retired readback plus one explicitly chosen ordinary read');
});

test('an old batch cannot execute download close or undeclared effects after unknown but can read',{timeout:30000},async t=>{
  const s=await setup(t);
  s.model.plans.push(s.observed,options=>[
    ...s.uncertain(options),
    {name:'browser_action',args:{source_id:'A',ref:REF,operation:'fill',node_id:7,text:'must not replay'}},
    {name:'browser_download',args:{source_id:'A'}},
    {name:'browser_close_tabs',args:{source_ids:['A']}},
    {name:'retirement_unclassified',args:{}},
    {name:'find_in_page',args:{source_id:'A',query:BODY}},
  ],options=>{
    for(const name of ['browser_action','browser_download','browser_close_tabs','retirement_unclassified'])
      assert.equal(options.tools?.some(tool=>tool.name===name),false,`${name} must also be absent from the next catalog`);
    return [];
  });
  await s.run();s.assertNoReplay();assert.deepEqual(s.counters(),{unclassifiedCalls:0,commandCalls:0});
  const oldInputs=s.results('browser_action');assert.equal(oldInputs.length,2);
  assert.ok(oldInputs[1]?.type==='tool/result'&&oldInputs[1].data.message.isError);
  for(const name of ['browser_download','browser_close_tabs','retirement_unclassified']){
    const values=s.results(name);assert.equal(values.length,1);
    assert.ok(values.every(event=>event.type==='tool/result'&&event.data.message.isError),`${name} must get a formal refusal`);
  }
  const reads=s.results('find_in_page');assert.equal(reads.length,1);
  assert.ok(reads.every(event=>event.type==='tool/result'&&!event.data.message.isError),JSON.stringify(reads));
  assert.equal(s.native.requests.filter(packet=>packet.method==='context/tab-command').length,0);
});

test('a prior independent navigation cannot exempt a later unknown batch from the effect fence',{timeout:30000},async t=>{
  const s=await setup(t,{priorNavigation:true});
  s.model.plans.push(()=>[{name:'browser_navigate',args:{source_id:'A',url:'https://example.test/after-navigation',target:'current'}}],
    s.observed,options=>[
      ...s.uncertain(options),{name:'browser_download',args:{source_id:'A'}},
      {name:'browser_close_tabs',args:{source_ids:['A']}},{name:'retirement_unclassified',args:{}},
      {name:'find_in_page',args:{source_id:'A',query:BODY}},
    ]);
  await s.run();s.assertNoReplay();assert.deepEqual(s.counters(),{unclassifiedCalls:0,commandCalls:0});
  assert.equal(s.native.requests.filter(packet=>packet.method==='context/tab-command').length,0);
  const reads=s.results('find_in_page');assert.equal(reads.length,1);
  assert.ok(reads.every(event=>event.type==='tool/result'&&!event.data.message.isError));
});

test('an independent navigation without a failed CU still admits its existing download command',{timeout:30000},async t=>{
  const s=await setup(t,{priorNavigation:true,allowDownload:true});
  s.model.plans.push(()=>[{name:'browser_navigate',args:{source_id:'A',url:'https://example.test/after-navigation',target:'current'}}],
    ()=>[{name:'browser_download',args:{source_id:'A'}}]);
  await s.run();assert.deepEqual(s.counters(),{unclassifiedCalls:0,commandCalls:1});
  assert.equal(s.events().filter(event=>event.type==='approval/asked').length,1);
  assert.equal(s.native.requests.filter(packet=>packet.method==='context/action').length,0);
  const results=s.results('browser_download');assert.equal(results.length,1);
  assert.ok(results.every(event=>event.type==='tool/result'&&!event.data.message.isError));
});

test('a reused unknown call id cannot restore a prior navigation mutation exemption',{timeout:30000},async t=>{
  const s=await setup(t,{priorNavigation:true});
  s.model.plans.push(()=>[{name:'browser_navigate',args:{source_id:'A',url:'https://example.test/after-navigation',target:'current'}}],
    options=>{s.model.duplicateCallId='reused-input';return s.observed(options);},options=>[
      ...s.uncertain(options),{name:'retirement_unclassified',args:{}},
    ]);
  // The pre-admitted same-batch proposal reuses both earlier Actor ids. Only
  // the exact current event may be excluded; duplicates cannot hide history.
  await s.run();s.assertNoReplay();assert.deepEqual(s.counters(),{unclassifiedCalls:0,commandCalls:0});
});

test('unknown input can choose registered public MCP reads while action-bearing arguments stay refused',{timeout:30000},async t=>{
  const s=await setup(t,{publicReads:true});
  const scrape='mcp__firecrawl-public__firecrawl_scrape',map='mcp__firecrawl-public__firecrawl_map';
  s.model.plans.push(s.observed,s.uncertain,options=>{
    assert.equal(options.tools?.some(tool=>tool.name==='mcp__firecrawl-public__firecrawl_interact'),false);
    return [{name:scrape,args:{url:'https://public.example.test/docs',actions:[{type:'click',selector:'button'}]}},
      {name:scrape,args:{url:'https://public.example.test/docs'}},
      {name:map,args:{url:'https://public.example.test/docs',limit:2}}];
  },options=>{assert.ok(JSON.stringify(options.messages).includes('TEST_ONLY_PUBLIC_BODY'));return [];});
  await s.run();s.assertNoReplay();
  const calls=await s.publicCalls();assert.deepEqual(calls.map(call=>call.name),['firecrawl_scrape','firecrawl_map']);
  assert.ok(calls.every(call=>call.arguments.actions===undefined));
  const results=s.results(scrape);assert.equal(results.length,2);
  assert.equal(results[0]?.type==='tool/result'&&results[0].data.message.isError,true);
  assert.ok(results[1]?.type==='tool/result'&&!results[1].data.message.isError);
  assert.equal(s.events().filter(event=>event.type==='approval/asked').length,0);
});
