import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname,join,resolve} from 'node:path';
import {randomBytes} from 'node:crypto';
import type {SessionId} from '@deepseek-ai/dsh-session';
import {startAssistantHost} from '../src/host/host.ts';
import {createModelSettings} from '../src/host/model-settings.ts';
import {listenAssistantApp} from '../src/server/app.ts';
import {openAppTestPage} from './support/app-page.ts';

interface WireMessage {role:string;content:unknown}
interface WireCall {model:string;messages:WireMessage[];summary:boolean;promptTokens:number}
const wireText=(message:WireMessage)=>typeof message.content==='string'?message.content:Array.isArray(message.content)
  ?message.content.flatMap((part:unknown)=>part&&typeof part==='object'&&'text'in part&&typeof part.text==='string'?[part.text]:[]).join('\n'):'';
const oldModel='controlled-old-large',newModel='controlled-selected';
const oldWindow=1048576,staleWindow=32768;
const currentQuestion='CURRENT-SWITCH-QUESTION-EXACT: retain OLD-HISTORY-ANCHOR and answer this new question.';

// Actual product HTTP sidebar, Host, settings, Pi adapter and compaction engine.
// Only the two exact cloud HTTP endpoints are controlled fixtures. The SSE
// text/usage are synthetic; this is neither a real LLM nor Chromium acceptance.
for(const freshWindow of [262144,32768])test('sidebar model switch refreshes its actual capacity before generation: '+freshWindow,{timeout:45000},async t=>{
  const base=tmpdir(),root=await mkdtemp(join(base,'aegis-capacity-switch-'));
  let host:Awaited<ReturnType<typeof startAssistantHost>>|undefined;
  let app:Awaited<ReturnType<typeof listenAssistantApp>>|undefined;
  let page:Awaited<ReturnType<typeof openAppTestPage>>|undefined;
  t.after(async()=>{try{await page?.close();}finally{try{await app?.dispose();}finally{try{await host?.fiber.dispose();}finally{
    assert.equal(dirname(resolve(root)),resolve(base));await rm(root,{recursive:true,force:true});}}}});
  let advertisedWindow=staleWindow,selectionRequests=0;
  const showModels:string[]=[],calls:WireCall[]=[],originalFetch=globalThis.fetch.bind(globalThis);
  t.mock.method(globalThis,'fetch',async(input:string|URL|Request,init?:RequestInit)=>{
    const target=input instanceof Request?input.url:String(input);
    if(target!=='https://ollama.com/api/show'&&target!=='https://ollama.com/v1/chat/completions'){
      assert.ok(target.startsWith('http://127.0.0.1:'),'only the product loopback HTTP may use the original fetch');
      return originalFetch(input,init);
    }
    const raw=typeof init?.body==='string'?init.body:input instanceof Request?await input.clone().text():undefined;
    assert.ok(raw,'the controlled cloud request has an actual HTTP JSON body');
    const body=JSON.parse(raw) as {model:string;messages?:WireMessage[]};
    assert.ok([oldModel,newModel].includes(body.model));
    if(target==='https://ollama.com/api/show'){
      showModels.push(body.model);
      return Response.json({capabilities:['completion','tools'],model_info:{'general.architecture':'controlled-capacity',
        'controlled-capacity.context_length':body.model===oldModel?oldWindow:advertisedWindow}});
    }
    assert.ok(Array.isArray(body.messages));
    const summary=body.messages.some(message=>wireText(message).includes('Condense the conversation ABOVE into a structured checkpoint'));
    const promptTokens=summary?20000:body.model===oldModel?96000:freshWindow===262144?40960:12000;
    const call:WireCall={model:body.model,messages:body.messages,summary,promptTokens};calls.push(call);
    const text=summary?'Controlled checkpoint: OLD-HISTORY-ANCHOR remains verified historical material.':`CONTROLLED ANSWER ${calls.filter(row=>!row.summary).length}`;
    const frame=(delta:object,finish:string|null,usage?:object)=>'data: '+JSON.stringify({id:'controlled-capacity-'+calls.length,
      object:'chat.completion.chunk',created:1,model:body.model,choices:[{index:0,delta,finish_reason:finish}],...usage?{usage}:{}})+'\n\n';
    return new Response(frame({role:'assistant',content:text},null)+frame({},'stop',{
      prompt_tokens:promptTokens,completion_tokens:24,total_tokens:promptTokens+24,prompt_tokens_details:{cached_tokens:0}})+'data: [DONE]\n\n',
    {headers:{'content-type':'text/event-stream'}});
  });
  host=await startAssistantHost({dataRoot:root,skills:false,contextualTitles:false});const owner=host,manager=createModelSettings(owner);
  const before=await manager.handle({op:'state'});assert.ok(before.ok&&before.state);
  const saved=await manager.handle({op:'save',revision:before.state.revision,draft:{name:'Controlled capacity provider',api:'openai-completions',
    baseURL:'https://ollama.com/v1',auth:'key',apiKey:'TEST_ONLY_CAPACITY_SWITCH',models:[
      {id:oldModel,name:'旧大窗口模型',contextWindow:oldWindow,maxTokens:4096,images:false},
      {id:newModel,name:'待刷新模型',contextWindow:staleWindow,maxTokens:4096,images:false},
    ]}});
  assert.ok(saved.ok&&saved.state);const provider=saved.state.providers[0]!.id;
  assert.equal((await owner.llm.resolveModelInfo(provider,newModel)).context?.contextWindow,staleWindow);
  showModels.length=0;
  const token=randomBytes(32).toString('hex');app=await listenAssistantApp(owner,token);
  page=await openAppTestPage({origin:app.origin,token,beforeRequest:async request=>{
    if(new URL(request.url).pathname!=='/bridge/api/session/selectModel')return;
    const frame=await request.clone().json() as {payload?:{args?:{request?:{model?:string}}}};
    if(frame.payload?.args?.request?.model===newModel)selectionRequests++;
  }});
  const sidebar=page;
  await sidebar.wait(()=>!!sidebar.sessionId&&!sidebar.button('model-toggle').disabled
    &&sidebar.element('model-toggle').textContent?.includes('旧大窗口模型')===true,'real configured sidebar is ready');
  const id=sidebar.sessionId as SessionId,resolved=await owner.sessionController.resolveAgent(id);assert.ok('agent'in resolved);
  const events=async()=>{using observed=await owner.sessionQuery.observeSession(id,{projectionMode:'none'});return [...observed.events];};
  const send=async(text:string,turn:number)=>{
    sidebar.edit(text);await sidebar.wait(()=>!sidebar.button('send').disabled,'controlled input is sendable');sidebar.button('send').click();
    await sidebar.wait(async()=>sidebar.button('stop').hidden&&(await events()).some(event=>event.type==='turn/end'&&event.data.turn===turn),
      'official turn '+turn+' completed');
    await resolved.agent.whenIdle();const all=await events(),end=all.findLast(event=>event.type==='turn/end');
    assert.ok(end?.type==='turn/end');assert.equal(end.data.reason.kind,'completed');return all;
  };
  for(let turn=1;turn<=2;turn++)await send(`OLD-HISTORY-ANCHOR-${turn} `+'detail '.repeat(8500),turn);
  assert.equal(calls.length,2);assert.equal(calls.filter(call=>call.summary).length,0);
  // The directory may read /show to present missing thinking controls. That
  // read must not change another route's actual capacity or formal selection.
  assert.equal(selectionRequests,0);
  const directoryReads=[...showModels];
  assert.ok(directoryReads.every(model=>[oldModel,newModel].includes(model)));
  advertisedWindow=freshWindow;
  assert.equal((await owner.llm.resolveModelInfo(provider,newModel)).context?.contextWindow,staleWindow,'service changes alone cannot fabricate a refreshed local route');
  sidebar.button('model-toggle').click();
  if(!sidebar.element('model-details').hidden)sidebar.button('model-select').click();
  const option=[...sidebar.element('model-picker').querySelectorAll<HTMLButtonElement>('[role=menuitemradio]')]
    .find(row=>row.dataset.modelKey===provider+'/'+newModel);assert.ok(option);option.click();
  await sidebar.wait(()=>!sidebar.button('model-toggle').disabled&&sidebar.element('model-toggle').textContent?.includes('待刷新模型')===true,
    'the next-send model is staged locally');
  assert.equal(selectionRequests,0,'choosing the next model does not make a settings request');
  assert.deepEqual(showModels,directoryReads,'cached directory reads do not repeat or apply capacity at a preference edit');
  assert.equal(calls.length,2,'changing the selection alone does not generate or summarize');
  assert.equal((await owner.llm.resolveModelInfo(provider,newModel)).context?.contextWindow,staleWindow);
  const previousHeader=resolved.agent.session.requestHeader();assert.ok(previousHeader);
  const proposedPressure=owner.tokenMeter.measure(resolved.agent.session,{...previousHeader,config:{...previousHeader.config,model:newModel}}).totalTokens;
  t.diagnostic(JSON.stringify({scope:'controlled proposed-header pressure',freshWindow,proposedPressure}));
  if(freshWindow===262144)assert.ok(proposedPressure<183500,'the retained fixture history is below the fresh 262K threshold');
  else assert.ok(proposedPressure>=22937,'the retained fixture history really exceeds the official 32K threshold');
  let all=await send(currentQuestion,3);
  assert.equal(selectionRequests,1,'the explicit send crosses the official model selection boundary once');
  assert.deepEqual(showModels.slice(directoryReads.length),[newModel],'only this exact selected cloud model is refreshed for admission');
  assert.equal((await owner.llm.resolveModelInfo(provider,newModel)).context?.contextWindow,freshWindow);
  const context=all.findLast(event=>event.type==='request/context'&&event.data.model===newModel);
  assert.ok(context?.type==='request/context');assert.equal(context.data.contextWindow,freshWindow,'the real request uses fresh adapter capacity');
  const summaries=calls.filter(call=>call.summary),main=calls.filter(call=>!call.summary);
  if(freshWindow===262144){
    assert.equal(main[2]!.promptTokens,40960);assert.ok(main[2]!.promptTokens>staleWindow,'the old 32K local check would reject this stop usage');
    assert.equal(summaries.length,0,'retained history below the fresh window threshold needs no summary');
    for(let turn=4;turn<=5;turn++)all=await send('CONTINUE-SWITCH-QUESTION-'+turn,turn);
    assert.equal(calls.filter(call=>!call.summary).length,5);assert.equal(calls.filter(call=>call.summary).length,0);
    assert.equal(all.filter(event=>event.type==='compaction/start').length,0,'multiple later turns must not repeatedly compact against stale 32K');
    assert.ok(all.filter(event=>event.type==='assistant/message'&&event.data.turn>=3).every(event=>event.type==='assistant/message'
      &&event.data.usage?.inputTokens===40960));
  }else{
    assert.equal(summaries.length,1,'a genuinely smaller target still compacts historical pressure once');
    assert.ok(summaries[0]!.messages.every(message=>!wireText(message).includes(currentQuestion)),'the active question is outside the summary input');
    const summary=all.find(event=>event.type==='compaction/summary');assert.ok(summary?.type==='compaction/summary');
    assert.ok(all.some(event=>event.type==='user/message'&&typeof event.surfaceOp==='object'&&event.surfaceOp.op==='replace'
      &&event.sourceEventSeqs?.includes(summary.seq)),'the official checkpoint replacement actually commits');
    assert.equal(all.filter(event=>event.type==='compaction/start').length,1);assert.equal(all.filter(event=>event.type==='compaction/end').length,1);
    assert.equal(main[2]!.messages.reduce((count,message)=>count+wireText(message).split(currentQuestion).length-1,0),1);
    assert.ok(main[2]!.messages.some(message=>wireText(message).includes('Controlled checkpoint: OLD-HISTORY-ANCHOR')));
    assert.equal(all.filter(event=>event.type==='user/message'&&event.data.source.kind==='user').length,3);
  }
  assert.equal(sidebar.sessionId,id,'model switching and compaction preserve the actual conversation');
});
