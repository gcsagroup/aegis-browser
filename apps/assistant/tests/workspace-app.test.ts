import assert from 'node:assert/strict';
import {test} from 'node:test';
import {randomBytes} from 'node:crypto';
import {mkdir,mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {startAssistantHost} from '../src/host/host.ts';
import {listenAssistantApp} from '../src/server/app.ts';
import {FixtureModel} from './support/runtime.ts';
import {inProcessCarrier,publishedClientModules,waitFor} from './support/runtime.ts';
import {createTestClient} from './support/client.ts';
import {ToolCallId,type GenerateOptions,type StreamChunk} from '@deepseek-ai/dsh-llm';
import {conversationNative} from './support/conversation-native.ts';
import {openAppTestPage} from './support/app-page.ts';
import type {SessionId} from '@deepseek-ai/dsh-session/types';

// Built product UI + real HTTP/official Host and Client. Native and model are controlled.
test('background UI preserves its chat through browsing and returns to the newest Source snapshot despite a late command reply', {timeout:30000},async t=>{
  const root=fileURLToPath(new URL('../.artifacts/workspace-app/',import.meta.url));await mkdir(root,{recursive:true});
  const dataRoot=await mkdtemp(join(root,'profile-')),n=conversationNative({workspaceVersion:1}),fixture=new FixtureModel();
  const host=await startAssistantHost({dataRoot,browserContext:n.native.browser,skills:false,contextualTitles:false,
    model:{provider:'fixture-only',model:'fixture'},prepare(ctx){ctx.inject(['llm'],child=>{child.llm.registerAdapter(['fixture-only'],fixture);});}});
  n.native.browser.configureSessions({async createSession(){return (await host.sessionController.create({})).sessionId;},
    async verifySession(id){await host.sessionController.page({address:{kind:'session',sessionId:id as SessionId},maxMessages:1},AbortSignal.timeout(3000));}});
  const a=(await host.sessionController.create({})).sessionId,b=(await host.sessionController.create({})).sessionId;
  n.native.addTab({tabId:'user-A',bindingSessionId:a,sharedSessionIds:[],activate:true});
  n.native.addTab({tabId:'user-B',bindingSessionId:b,sharedSessionIds:[],activate:false});
  const surface=await n.native.open('workspace-app');
  const app=await listenAssistantApp(host,randomBytes(32).toString('hex'),{browser:n.native.browser});
  const entered=Promise.withResolvers<void>(),release=Promise.withResolvers<void>();let hold=false;
  let page:Awaited<ReturnType<typeof openAppTestPage>>|undefined;
  t.after(async()=>{release.resolve();try{await page?.close();}finally{try{await app.dispose();}finally{try{await host.fiber.dispose();}finally{await n.native.close();await rm(dataRoot,{recursive:true,force:true});}}}});
  page=await openAppTestPage({origin:app.origin,token:surface.token,async afterResponse(request){
    if(hold&&new URL(request.url).pathname==='/bridge/browser/state'){hold=false;entered.resolve();await release.promise;}
  }});
  const p=page;
  await p.wait(()=>p.sessionId===a&&!p.input.disabled,'initial source chat');
  p.showHistory();await p.wait(()=>!p.button('workspace-mode').hidden&&!p.button('workspace-mode').disabled,'background menu enabled');p.button('workspace-mode').click();
  await p.wait(()=>p.sessionId!==a&&!p.input.disabled&&!p.button('workspace-mode').disabled
    &&p.button('workspace-mode').textContent==='返回当前页聊天','confirmed background entry');
  assert.equal(p.element('workspace-summary').hidden,true);
  assert.equal(p.input.placeholder,'');
  const workspace=p.sessionId;
  p.edit('讲讲彩虹');await p.wait(()=>!p.button('send').disabled,'workspace send enabled');p.button('send').click();
  await p.wait(()=>fixture.calls.length===1&&p.button('stop').hidden,'workspace formal response');
  assert.equal(n.native.requests.some(row=>row.method==='context/navigation-bind'&&row.payload.purpose==='conversation-view'&&row.payload.sessionId===workspace),true);
  assert.equal(p.button('browser-mode').hidden,true);assert.equal(p.element('shared-page').hidden,true);
  p.edit('hold-for-stop');await p.wait(()=>!p.button('send').disabled,'second input ready');p.button('send').click();
  await p.wait(()=>fixture.calls.length===2&&!p.button('stop').hidden,'controlled task running');
  p.showHistory();assert.equal(p.button('workspace-mode').disabled,true);
  assert.ok(p.historyItems.length>0);assert.ok(p.historyItems.every(button=>button.disabled),'history must not advertise a workspace selection that cannot run yet');
  p.button('add-pages').click();assert.equal(p.button('new').disabled,true,'new workspace must visibly wait for the current task');
  p.button('stop').click();await p.wait(()=>p.button('stop').hidden&&!p.button('new').disabled,'formal stop releases workspace controls');p.closePicker();
  n.native.activate('user-B');await delay(50);
  assert.equal(p.sessionId,workspace);assert.equal(p.input.disabled,false,'ordinary browsing must not retarget the selected workspace chat');
  // The state RPC freezes B, then the actual watch delivers A before that RPC is released.
  hold=true;p.showHistory();p.button('workspace-mode').click();await entered.promise;
  n.native.activate('user-A');await delay(100);
  release.resolve();
  await p.wait(()=>p.sessionId===a&&!p.input.disabled&&p.element('workspace-summary').hidden,'return applies newer watch, never stale B');
  p.edit('回到当前页后继续聊天');await p.wait(()=>!p.button('send').disabled,'source send enabled');p.button('send').click();
  await p.wait(()=>fixture.calls.length===3&&p.button('stop').hidden,'source response after return');
  assert.equal(p.sessionId,a);assert.equal((await host.sessionQuery.readSession(workspace as typeof a)).events.filter(e=>e.type==='user/message'&&e.data.source.kind==='user').length,2);
});

test('existing workspace history starts its preview without another model event and leaving cancels it', {timeout:30000}, async t=>{
  const root=fileURLToPath(new URL('../.artifacts/workspace-preview-app/',import.meta.url));await mkdir(root,{recursive:true});
  const dataRoot=await mkdtemp(join(root,'profile-'));
  const work={targetId:'work-preview',targetStamp:'work-stamp',url:'https://example.test/work',title:'Existing work page',documentId:'work-doc'};
  let captures=0,opened=false,copied='';
  const n=conversationNative({workspaceVersion:1,workspacePreviewVersion:1,
    workspaceReply(p){
      if(p.operation==='list')return {version:1,operation:'list',selectionStamp:'user-selection',pages:opened?[work]:[]};
      assert.equal(p.operation,'open');opened=true;
      return {version:1,operation:'open',selectionStamp:'user-selection',dispatch:'dispatched',createdTabId:work.targetId,
        targetId:work.targetId,targetStamp:work.targetStamp,navigation:{status:'committed',url:work.url},presentation:{status:'background'}};
    },
    workspacePreviewReply(p){
      if(p.operation==='list')return {version:1,operation:'list',selectionStamp:'user-selection',pages:[work]};
      if(p.operation==='show')return {targetId:p.targetId,targetStamp:p.targetStamp};
      captures++;return {version:1,targetId:work.targetId,targetStamp:work.targetStamp,width:200,height:100,mimeType:'image/jpeg',data:'/9j/2Q=='};
    }});
  const model=new class extends FixtureModel{override async *stream(options:GenerateOptions){
    const step=this.calls.push(options)-1;
    if(step===0){yield {type:'block-start',index:0,blockType:'text'} as StreamChunk;
      yield {type:'block-end',index:0,block:{type:'text',text:'我去打开工作页。'}} as StreamChunk;
      yield {type:'block-start',index:1,blockType:'tool-call'} as StreamChunk;
      yield {type:'block-end',index:1,block:{type:'tool-call',id:ToolCallId('open-work'),name:'browser_workspace',arguments:JSON.stringify({operation:'open',url:work.url})}} as StreamChunk;
      yield {type:'finish',reason:{kind:'tool-calls'}} as StreamChunk;return;}
    yield {type:'block-start',index:0,blockType:'text'} as StreamChunk;
    yield {type:'block-end',index:0,block:{type:'text',text:'工作页已打开。'}} as StreamChunk;
    yield {type:'finish',reason:{kind:'stop'}} as StreamChunk;
  }}();
  const host=await startAssistantHost({dataRoot,browserContext:n.native.browser,skills:false,contextualTitles:false,
    model:{provider:'fixture-only',model:'fixture'},prepare(ctx){ctx.inject(['llm'],child=>{child.llm.registerAdapter(['fixture-only'],model);});}});
  const carrier=inProcessCarrier(host),client=await createTestClient(carrier.transport,publishedClientModules());
  let app:Awaited<ReturnType<typeof listenAssistantApp>>|undefined,page:Awaited<ReturnType<typeof openAppTestPage>>|undefined;
  let reference:ReturnType<typeof client.sessions.retain>|undefined;
  t.after(async()=>{try{await page?.close();await app?.dispose();}finally{reference?.release();await client.dispose();await carrier.dispose();await host.fiber.dispose();await n.native.close();await rm(dataRoot,{recursive:true,force:true});}});
  await waitFor(client.connection.generation,v=>v!==undefined);
  const sid=await client.sessions.create(),user=(await host.sessionController.create({})).sessionId;
  reference=client.sessions.retain(sid,{source:'assistantView'});const binding=await reference.ready;
  n.native.browser.configureSessions({async createSession(){return (await host.sessionController.create({})).sessionId;},
    async verifySession(id){await host.sessionController.page({address:{kind:'session',sessionId:id as SessionId},maxMessages:1},AbortSignal.timeout(3000));}});
  n.native.addTab({tabId:'user-tab',bindingSessionId:user,sharedSessionIds:[],activate:true});
  const surface=await n.native.open('preview-app');
  const view=await n.native.browser.selectConversationView(surface.id,sid,(await n.native.browser.readConversationView(surface.id)).stamp);
  const submission=binding.session.beginSubmission({mode:'queue',text:'帮我打开这个网页',attachments:[]});
  await n.native.browser.bindConversationRequest(surface.id,sid,submission.requestId,view.stamp,'seed-http');
  assert.equal((await binding.session.prompt([{type:'text',text:'帮我打开这个网页'}],'queue',undefined,submission.requestId)).ok,true);
  await waitFor(binding.eventSource,s=>s.entries.some(row=>row.event.type==='turn/end'));
  await waitFor(binding.session,s=>!s.running);
  assert.equal(n.leases.get(submission.requestId)?.ended,true);
  app=await listenAssistantApp(host,randomBytes(32).toString('hex'),{browser:n.native.browser});
  const revoked:string[]=[];
  page=await openAppTestPage({origin:app.origin,token:surface.token,initializeWindow(window){
    window.URL.createObjectURL=()=>`blob:controlled-preview-${captures}`;window.URL.revokeObjectURL=url=>revoked.push(url);
    Object.defineProperty(window.navigator,'clipboard',{value:{async writeText(value:string){copied=value;}}});
  }});
  const p=page;
  await p.wait(()=>p.sessionId===user&&!p.input.disabled,'initial user chat');
  p.showHistory();await p.wait(()=>!p.button('workspace-mode').disabled,'background control ready');p.button('workspace-mode').click();
  await p.wait(()=>p.sessionId===sid&&!p.input.disabled&&!p.button('workspace-mode').disabled
    &&p.button('workspace-mode').textContent==='返回当前页聊天','existing work chat selected');
  assert.equal(p.element('workspace-summary').hidden,true); assert.equal(p.input.placeholder,'');
  await p.wait(()=>p.dom.window.document.querySelector<HTMLImageElement>('.workspace-preview img')?.getAttribute('src')?.startsWith('blob:controlled-preview')===true,'existing history preview loaded');
  assert.equal(model.calls.length,2,'opening history must not call the model');assert.equal(captures,1);
  const card=p.dom.window.document.querySelector('.workspace-preview')!;
  assert.equal(card.previousElementSibling?.textContent,'我去打开工作页。');
  assert.equal(card.nextElementSibling?.textContent,'工作页已打开。','final prose belongs below its browser preview');
  p.dom.window.document.querySelector<HTMLButtonElement>('.copy-answer')!.click();
  await p.wait(()=>copied==='我去打开工作页。\n\n工作页已打开。','copy all prose without the preview title or button');
  const open = card.querySelector<HTMLButtonElement>('button.workspace-preview-open');
  assert.ok(open); assert.equal(open.disabled, false); open.click();
  await p.wait(()=>n.native.requests.some(row=>row.method==='context/workspace-preview'&&row.payload.operation==='show'),'exact preview click');
  const shown=n.native.requests.findLast(row=>row.method==='context/workspace-preview'&&row.payload.operation==='show')!;
  assert.equal(shown.payload.targetId,work.targetId);assert.equal(shown.payload.targetStamp,work.targetStamp);
  p.showHistory();p.button('workspace-mode').click();
  await p.wait(()=>p.sessionId===user&&p.element('workspace-summary').hidden,'return to user chat');
  assert.ok(revoked.length>=1);assert.equal(p.errors.length,0);
});
