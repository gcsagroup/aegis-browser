import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp,rm} from 'node:fs/promises';
import {dirname,join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {randomBytes,randomUUID} from 'node:crypto';
import {ToolCallId,type GenerateOptions,type StreamChunk} from '@deepseek-ai/dsh-llm';
import type {SessionId} from '@deepseek-ai/dsh-session/types';
import {startAssistantHost} from '../src/host/host.ts';
import {listenAssistantApp} from '../src/server/app.ts';
import {createNativeFixture} from './support/native.ts';
import {FixtureModel} from './support/runtime.ts';
import {openAppTestPage} from './support/app-page.ts';
import {createAssistantHttpBridge} from '../src/server/transport.ts';
import {createAssistantHttpTransport} from '../src/client/http-transport.ts';
import {createTestClient,waitForActionApproval} from './support/client.ts';
import {publishedClientModules,waitFor} from './support/runtime.ts';

class ListingModel extends FixtureModel {
  private listing=true;
  private answers=0;
  override async *stream(options:GenerateOptions):AsyncIterable<StreamChunk>{
    this.calls.push(options);
    if(this.listing){
      this.listing=false;
      yield {type:'block-start',index:0,blockType:'tool-call'};
      yield {type:'block-end',index:0,block:{type:'tool-call',id:ToolCallId('tabs-'+this.calls.length),name:'browser_tabs',arguments:'{}'}};
      yield {type:'finish',reason:{kind:'tool-calls'}};return;
    }
    this.listing=true;const text='fixture-answer-'+(++this.answers);
    yield {type:'block-start',index:0,blockType:'text'};
    yield {type:'block-end',index:0,block:{type:'text',text}};
    yield {type:'finish',reason:{kind:'stop'}};
  }
}

test('official Host model request includes live opaque shared tab metadata without inventing body sources',{timeout:30000},async t=>{
  const home=await mkdtemp(join(tmpdir(),'aegis-opaque-meta-')),token=randomUUID(),model=new ListingModel();
  const native=createNativeFixture({navigationVersion:2,tabCommandReply:()=>{throw Error('no mutation expected');},navigationReply(method,p){
    if(method==='context/navigation-bind')return {token,sourceId:p.sourceId,sourceStamp:p.sourceStamp};
    if(method==='context/navigation-end')return {ended:true};throw Error('no navigation expected');
  }});
  let host:Awaited<ReturnType<typeof startAssistantHost>>|undefined,app:Awaited<ReturnType<typeof listenAssistantApp>>|undefined,page:Awaited<ReturnType<typeof openAppTestPage>>|undefined;
  t.after(async()=>{try{await page?.close();}finally{try{await app?.dispose();}finally{try{await host?.fiber.dispose();}finally{await native.close();assert.equal(dirname(resolve(home)),resolve(tmpdir()));await rm(home,{recursive:true,force:true});}}}});
  native.addTab({tabId:'opaque-main',url:'https://example.test/a.pdf',title:'第一篇论文',documentId:null});
  host=await startAssistantHost({dataRoot:home,skills:false,contextualTitles:false,browserContext:native.browser,model:{provider:'fixture-only',model:'fixture'},
    prepare(ctx){ctx.inject(['llm'],child=>child.llm.registerAdapter(['fixture-only'],model));}});
  const owner=host;
  native.browser.configureSessions({async createSession(){return(await owner.sessionController.create({})).sessionId;},async verifySession(id){await owner.sessionController.page({address:{kind:'session',sessionId:id as SessionId},maxMessages:1},AbortSignal.timeout(5000));}});
  app=await listenAssistantApp(host,randomBytes(32).toString('hex'),{browser:native.browser});
  const surface=await native.open('opaque-context');page=await openAppTestPage({origin:app.origin,token:surface.token});
  await page.wait(()=>!!page!.sessionId&&!page!.input.disabled&&!page!.sharingPending&&!page!.button('add-pages').disabled,'Native-framed view');
  const sid=page.sessionId!;
  native.addTab({tabId:'opaque-other',url:'https://example.test/b.pdf',title:'第二篇论文',documentId:null,bindingSessionId:sid,sharedSessionIds:[sid],activate:false});
  await page.wait(()=>page!.element('shared-count').textContent==='正在分享 2 个标签页','two opaque shared tabs');
  page.edit('这两篇论文是什么？');await page.wait(()=>!page!.button('send').disabled,'send ready');page.button('send').click();
  await page.wait(()=>page!.rows('assistant').includes('fixture-answer-1')&&page!.button('stop').hidden,'official model completed');
  assert.equal(model.calls.length,2);
  const serialized=JSON.stringify(model.calls[0]!.messages);
  assert.match(serialized,/当前共享标签元数据/);assert.match(serialized,/第一篇论文/);assert.match(serialized,/第二篇论文/);
  assert.match(serialized,/https:\/\/example.test\/a.pdf/);assert.match(serialized,/https:\/\/example.test\/b.pdf/);
  const material=await host.sessionQuery.readSession(sid as SessionId);
  // The official runtime persists supplied context as a runtime-context user
  // event. request/context contains model/provider configuration, not its text.
  // rc.1 does not export its runtime-context source type; inspect the actual
  // persisted discriminator without adding a private package import.
  const contexts=material.events.filter(e=>e.type==='user/message'&&String(e.data.source.kind)==='runtime-context');assert.ok(contexts.length);
  assert.match(JSON.stringify(contexts),/当前共享标签元数据/,'DSH persists the actual supplied runtime context');
  assert.equal(native.requests.some(p=>p.method==='context/read'),false,'the supplied metadata never claims or fetches PDF body');
  page.edit('这两页还在吗？');await page.wait(()=>!page!.button('send').disabled,'next request ready');page.button('send').click();
  await page.wait(()=>page!.rows('assistant').includes('fixture-answer-2')&&page!.button('stop').hidden,'second request completed');
  assert.equal(model.calls.length,4);
  for(const call of model.calls)for(const name of ['browser_tabs','browser_download','browser_download_status','browser_close_tabs'])
    assert.ok(call.tools?.some(tool=>tool.name===name),`first-step catalog of each real request must contain ${name}`);
  const completed=await host.sessionQuery.readSession(sid as SessionId);
  const results=completed.events.filter(e=>e.type==='tool/result');assert.equal(results.length,2);
  for(const result of results){
    assert.notEqual(result.data.message.isError,true,'both first-step calls must execute through the admitted tool set');
    assert.match(JSON.stringify(result.data.message.content),/第二篇论文/);
  }
});

test('official Host keeps only information tools after the approved source close and executes the next-step reads',{timeout:30000},async t=>{
  const home=await mkdtemp(join(tmpdir(),'aegis-closed-source-')),token=randomUUID(),guid=randomUUID();
  class ClosingModel extends FixtureModel{
    override async *stream(options:GenerateOptions):AsyncIterable<StreamChunk>{
      this.calls.push(options);const phase=this.calls.length;
      const call=(name:string,args:unknown,index:number)=>({type:'block-end' as const,index,block:{type:'tool-call' as const,id:ToolCallId('source-info-'+phase+'-'+index),name,arguments:JSON.stringify(args)}});
      if(phase===1){
        assert.ok(options.tools?.some(tool=>tool.name==='browser_close_tabs'));
        yield {type:'block-start',index:0,blockType:'tool-call'};yield call('browser_close_tabs',{source_ids:['source']},0);
      }else if(phase===2){
        for(const name of ['browser_tabs','browser_download_status'])assert.ok(options.tools?.some(tool=>tool.name===name),name+' remains available');
        for(const name of ['browser_download','browser_close_tabs'])assert.equal(options.tools?.some(tool=>tool.name===name),false,name+' stays retired');
        yield {type:'block-start',index:0,blockType:'tool-call'};yield call('browser_tabs',{},0);
        yield {type:'block-start',index:1,blockType:'tool-call'};yield call('browser_download_status',{guid},1);
      }else{
        assert.equal(phase,3);yield {type:'block-start',index:0,blockType:'text'};
        yield {type:'block-end',index:0,block:{type:'text',text:'source closed, retained page and exact download confirmed'}};
        yield {type:'finish',reason:{kind:'stop'}};return;
      }
      yield {type:'finish',reason:{kind:'tool-calls'}};
    }
  }
  const model=new ClosingModel();
  const native=createNativeFixture({navigationVersion:3,navigationReply(method,p){
    if(method==='context/navigation-bind')return {token,sourceId:p.sourceId,sourceStamp:p.sourceStamp};
    if(method==='context/navigation-end')return {ended:true};throw Error('no navigation expected');
  },tabCommandReply(p){
    if(p.operation==='prepare-close')return {challenge:randomUUID(),targets:p.targets,preview:{tabs:[{title:'source',origin:'https://example.test'}]}};
    assert.equal(p.operation,'close');
    [...native.contexts.values()][0]!.activeTabId='retained';native.closeTab('source');
    return {kind:'aegis-browser-tabs',operation:'close',results:[{sourceId:'source',status:'closed'}]};
  },downloadStatusReply(p){assert.equal(p.guid,guid);return {kind:'aegis-browser-download',sourceId:'source',status:'complete',guid,fileName:'source.pdf',mimeType:'application/pdf',receivedBytes:1,totalBytes:1};}});
  let host:Awaited<ReturnType<typeof startAssistantHost>>|undefined,bridge:ReturnType<typeof createAssistantHttpBridge>|undefined;
  let http:Awaited<ReturnType<typeof createAssistantHttpTransport>>|undefined,client:Awaited<ReturnType<typeof createTestClient>>|undefined;
  let reference:ReturnType<NonNullable<typeof client>['sessions']['retain']>|undefined;
  t.after(async()=>{reference?.release();await client?.dispose();await http?.dispose();await bridge?.dispose();await host?.fiber.dispose();await native.close();assert.equal(dirname(resolve(home)),resolve(tmpdir()));await rm(home,{recursive:true,force:true});});
  host=await startAssistantHost({dataRoot:home,skills:false,contextualTitles:false,browserContext:native.browser,model:{provider:'fixture-only',model:'fixture'},
    prepare(ctx){ctx.inject(['llm'],child=>child.llm.registerAdapter(['fixture-only'],model));}});
  const owner=host;
  const originalSid=(await owner.sessionController.create({})).sessionId;
  native.addTab({tabId:'source',url:'https://example.test/source.pdf',documentId:null,bindingSessionId:originalSid,sharedSessionIds:[originalSid],
    creation:{kind:'assistant-task',userInitiated:false,sourceTabId:'old-parent',sourceSessionId:originalSid,sourceRequestId:'original-round'}});
  native.browser.configureSessions({async createSession(){return(await owner.sessionController.create({})).sessionId;},async verifySession(id){
    await owner.sessionController.page({address:{kind:'session',sessionId:id as SessionId},maxMessages:1},AbortSignal.timeout(5000));}});
  const surface=await native.open('closed-source');bridge=createAssistantHttpBridge(host,{browser:native.browser});const controller=bridge;
  http=await createAssistantHttpTransport({token:surface.token,baseURL:'http://127.0.0.1',fetch:async(input,init)=>controller.handle(new Request(input,init),surface.id)});
  const state=await http.browserState() as {sessionId:string;selectionKey:string},sid=state.sessionId as SessionId;
  native.addTab({tabId:'retained',url:'https://example.test/retained.pdf',title:'保留的论文',documentId:null,bindingSessionId:sid,sharedSessionIds:[sid],activate:false});
  client=await createTestClient(http.transport,publishedClientModules());await waitFor(client.connection.generation,value=>value!==undefined);
  await waitFor(client.sessions.list,state=>state.byId[sid]!==undefined,'the official Client catalog contains the preexisting Native session');
  reference=client.sessions.retain(sid,{source:'assistantView'});const binding=await reference.ready;
  const pendingApproval=waitForActionApproval(http,0,AbortSignal.timeout(20000));
  const submission=binding.session.beginSubmission({mode:'queue',text:'关闭这页，再看看剩余论文和之前的下载进度',attachments:[]});
  http.rememberSubmissionSelection(submission.requestId,state.selectionKey);
  assert.equal((await binding.session.prompt([{type:'text',text:'关闭这页，再看看剩余论文和之前的下载进度'}],'queue',undefined,submission.requestId)).ok,true);
  const approval=await pendingApproval;assert.ok(approval.browserTabsClose);await http.answerActionApproval(approval,'allowed-once');
  await waitFor(binding.eventSource,()=>owner.agents.get(sid)!.session.snapshotEvents().some(event=>event.type==='turn/end'&&event.data.reason.kind==='completed'));
  const events=owner.agents.get(sid)!.session.snapshotEvents(),results=events.filter(event=>event.type==='tool/result');
  assert.equal(model.calls.length,3);assert.equal(results.length,3);
  for(const result of results)assert.notEqual(result.data.message.isError,true);
  assert.match(JSON.stringify(results[1]!.data.message.content),/保留的论文/);
  assert.match(JSON.stringify(results[2]!.data.message.content),new RegExp(guid));
  assert.equal(native.requests.filter(p=>p.method==='context/tab-command'&&p.payload.operation==='close').length,1);
  assert.equal(native.requests.filter(p=>p.method==='context/download-status').length,1);
});
