import assert from 'node:assert/strict';
import {test} from 'node:test';
import {randomBytes} from 'node:crypto';
import {mkdir,mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {ToolCallId,type GenerateOptions,type StreamChunk} from '@deepseek-ai/dsh-llm';
import {startAssistantHost} from '../src/host/host.ts';
import {listenAssistantApp} from '../src/server/app.ts';
import {FixtureModel} from './support/runtime.ts';
import {conversationNative} from './support/conversation-native.ts';
import {openAppTestPage} from './support/app-page.ts';
import type {SessionId} from '@deepseek-ai/dsh-session/types';
import {BROWSER_TURN_SECTION} from '../src/browser/turn-context.ts';
import {BROWSER_MODEL_CONTEXT_SCHEMA} from '../src/browser/model-context.ts';

// Actual composer/HTTP/official Host path; Native and model are controlled.
// No mode-button interaction and no instruction about the model's tool order.
for (const scenario of ['normal','background-open','candidate-refused','lost-before-host','late-error-after-accept','edit-branch','edit-held','edit-lost','edit-stop'] as const)
test(`ordinary composer uses one official chat and a frozen source: ${scenario}`, {timeout:30000},async t=>{
  const root=fileURLToPath(new URL('../.artifacts/workspace-default-entry/',import.meta.url));await mkdir(root,{recursive:true});
  const dataRoot=await mkdtemp(join(root,'profile-'));
  const n=conversationNative({workspaceVersion:1,workspaceActionsVersion:2,workspaceControlVersion:1,workspaceCurrentSourceVersion:1,
    ...(scenario==='normal'?{workspaceScreenshotVersion:1}:{}),
    workspaceReply(payload){
      if(payload.operation==='control')return {version:1,operation:'control',epoch:'default-control',phase:'assistant'};
      if(scenario==='candidate-refused'){
        if(payload.operation==='navigate')throw Error('stale-document');
        assert.equal(payload.operation,'list');
        return {version:1,operation:'list',selectionStamp:'selection',pages:[]};
      }
      assert.equal(scenario,'background-open'); assert.equal(payload.operation,'open');
      return {version:1,operation:'open',selectionStamp:'original-selection',dispatch:'dispatched',createdTabId:'background-B',
        targetId:'background-B',targetStamp:'background-stamp',navigation:{status:'committed',url:payload.url},presentation:{status:'background'}};
    },
    bindReply(reply,payload){return payload.currentSource?{...reply,currentSource:{status:'ready',page:{targetId:payload.currentSource.sourceId,
      targetStamp:payload.currentSource.sourceStamp,url:'https://example.test/original',title:'Original page',documentId:'document-A'}}}:reply;}});
  const fixture=scenario==='background-open'||scenario==='candidate-refused'?new class extends FixtureModel {
    override async *stream(options:GenerateOptions):AsyncIterable<StreamChunk>{
      if(!this.calls.length){this.calls.push(options);
        let args:Record<string,string>={operation:'open',url:'https://x.com/thsottiaux'};
        if(scenario==='candidate-refused'){
          const snapshot=options.messages.flatMap(message=>String(message.source?.kind)==='runtime-context'
            ? (message.source as {sections?:readonly {name:string;text:string}[]}).sections??[]:[])
            .find(section=>section.name===BROWSER_TURN_SECTION);
          assert.ok(snapshot);
          const candidate=JSON.parse(snapshot.text).workspaceCurrentSource.page;
          args={operation:'navigate',url:'https://example.test/original#topic',target_id:candidate.targetId,target_stamp:candidate.targetStamp};
        }
        yield {type:'block-start',index:0,blockType:'tool-call'};
        yield {type:'block-end',index:0,block:{type:'tool-call',id:ToolCallId(scenario),name:'browser_workspace',
          arguments:JSON.stringify(args)}};
        yield {type:'finish',reason:{kind:'tool-calls'}};return;
      }
      yield*super.stream(options);
    }
  }():new FixtureModel();
  const host=await startAssistantHost({dataRoot,browserContext:n.native.browser,skills:false,contextualTitles:false,
    model:{provider:'fixture-only',model:'fixture'},prepare(ctx){ctx.inject(['llm'],child=>{child.llm.registerAdapter(['fixture-only'],fixture);});}});
  n.native.browser.configureSessions({async createSession(){return (await host.sessionController.create({})).sessionId;},
    async verifySession(id){await host.sessionController.page({address:{kind:'session',sessionId:id as SessionId},maxMessages:1},AbortSignal.timeout(3000));}});
  const sid=(await host.sessionController.create({})).sessionId;
  const delayedEdit=['edit-held','edit-lost','edit-stop'].includes(scenario);
  const viewEntered=Promise.withResolvers<void>(), viewReturn=Promise.withResolvers<void>();
  const editAnswered=Promise.withResolvers<void>(), editReturn=Promise.withResolvers<void>();
  const selectView=n.native.browser.selectConversationView.bind(n.native.browser);
  n.native.browser.selectConversationView=async(...args)=>{
    if(delayedEdit&&args[1]!==sid){viewEntered.resolve();await viewReturn.promise;}
    return selectView(...args);
  };
  t.after(()=>{viewReturn.resolve();editReturn.resolve();});
  n.native.addTab({tabId:'original-A',bindingSessionId:sid,documentId:'document-A',url:'https://example.test/original',sharedSessionIds:[],activate:true});
  const surface=await n.native.open('workspace-default-entry');
  const app=await listenAssistantApp(host,randomBytes(32).toString('hex'),{browser:n.native.browser});
  let page:Awaited<ReturnType<typeof openAppTestPage>>|undefined;
  t.after(async()=>{try{await page?.close();}finally{try{await app.dispose();}finally{try{await host.fiber.dispose();}
    finally{await n.native.close();await rm(dataRoot,{recursive:true,force:true});}}}});
  const receipt=Promise.withResolvers<void>();let returnedLateError=false;
  t.after(()=>receipt.resolve());
  page=await openAppTestPage({origin:app.origin,token:surface.token,
    async beforeRequest(request){
      if(delayedEdit&&new URL(request.url).pathname==='/bridge/question/edit'){
        const headers=new Headers(request.headers);headers.set('origin',app.origin);
        const response=await fetch(request,{headers});editAnswered.resolve();await editReturn.promise;
        if(scenario==='edit-lost')throw Error('controlled lost edit receipt after Native commit');
        return response;
      }
      if(new URL(request.url).pathname!=='/bridge/api/session/prompt')return;
      if(scenario==='lost-before-host')throw Error('controlled transport failure before admission');
      if(scenario!=='late-error-after-accept')return;
      const headers=new Headers(request.headers);headers.set('origin',app.origin);
      const response=await fetch(request,{headers}), body=await response.json() as {result:unknown};
      await receipt.promise;returnedLateError=true;
      return new Response(JSON.stringify({...body,result:{ok:false,error:{code:'gateway/bad-request',message:'controlled-late-error',details:{}}}}),
        {headers:{'content-type':'application/json'}});
    }});
  await page.wait(()=>page!.sessionId===sid&&!page!.input.disabled,'same original chat ready');
  const beforeSend=n.native.requests.length;
  page.edit('帮我看看tibo最近有没有什么新消息');
  await page.wait(()=>!page!.button('send').disabled,'ordinary send enabled');page.button('send').click();
  if(scenario==='lost-before-host'){
    await page.wait(()=>[...n.leases.values()].length===1&&[...n.leases.values()].every(row=>row.ended),'unsent Native preparation released',true);
    assert.equal(fixture.calls.length,0);assert.equal(page.input.value,'帮我看看tibo最近有没有什么新消息');
    assert.equal((await host.sessionQuery.readSession(sid)).events.some(row=>row.type==='user/message'),false);return;
  }
  await page.wait(()=>fixture.calls.length===(scenario==='background-open'||scenario==='candidate-refused'?2:1)&&page!.button('stop').hidden&&page!.input.value==='','ordinary official acceptance');
  if(scenario==='late-error-after-accept'){
    receipt.resolve();await page.wait(()=>returnedLateError,'late error returned');await delay(100);
    assert.equal(page.element('status').classList.contains('error'),false,'a late bad receipt cannot override official Inbox acceptance');
    assert.equal(page.input.value,'');
  }
  const tools=fixture.calls[0]!.tools?.map(tool=>tool.name)??[];
  assert.ok(tools.includes('browser_workspace'),'the ordinary entry must offer independent work without a mode switch: '+JSON.stringify({tools,
    view:n.fact(surface.id),requests:n.native.requests.filter(row=>row.method==='context/navigation-bind'||row.method==='context/workspace').map(row=>({method:row.method,purpose:row.payload.purpose,operation:row.payload.operation,currentSource:row.payload.currentSource}))}));
  assert.ok(tools.includes('browser_workspace_action'),'ordinary entry must offer the negotiated work-page actor');
  const modelContext=fixture.calls[0]!.messages.flatMap(message=>message.content.filter(block=>block.type==='text').map(block=>block.text)).join('\n');
  const section=fixture.calls[0]!.messages.flatMap(message=>String(message.source?.kind)==='runtime-context'
    ? (message.source as {sections?:readonly {name:string;text:string}[]}).sections??[]:[])
    .find(section=>section.name===BROWSER_TURN_SECTION);
  assert.ok(section,'the actual model input contains the frozen source-scope section');
  const sourceContext=JSON.parse(section.text);
  assert.equal(sourceContext.schema,BROWSER_MODEL_CONTEXT_SCHEMA);
  assert.equal(Object.hasOwn(sourceContext,'status'),false);assert.equal(Object.hasOwn(sourceContext,'capabilities'),false);
  assert.equal(sourceContext.sourceScope.status,'unavailable');
  assert.equal(sourceContext.sourceScope.capabilities.pageRead,false);assert.equal(sourceContext.sourceScope.capabilities.pageActions,false);
  assert.equal(sourceContext.workspaceCurrentSource.status,'ready');
  assert.equal(sourceContext.workspaceCurrentSource.page.targetId,'original-A');
  const controlRow=modelContext.split('\n').findLast(row=>row.startsWith('{"kind":"aegis-workspace-control"'));
  assert.ok(controlRow);
  const route=JSON.parse(controlRow).currentViewport;
  if(scenario==='normal'){
    assert.ok(tools.includes('browser_workspace_screenshot'));
    assert.equal(route?.targetId,'original-A');
    assert.equal(route?.pixels,'not-included');
    assert.deepEqual(route?.entryIfUnbound,{tool:'browser_workspace',arguments:{operation:'adopt_current'}});
    assert.equal(route?.captureAfterBinding,'browser_workspace_screenshot');
  }else assert.equal(route,undefined);
  assert.doesNotMatch(modelContext,/用户接管期间等待明确交还/,'a stable human owner must not instruct the entire answer to wait');
  assert.equal(tools.includes('browser_navigate'),false,'the ordinary background path must not retain the old front-page navigator');
  assert.ok(JSON.stringify(fixture.calls[0]!.tools?.find(tool=>tool.name==='browser_workspace')?.parameters).includes('adopt_current'),
    'the same entry must let the model choose the frozen original page as well as opening independent pages');
  assert.equal(page.sessionId,sid,'enabling both targets cannot create or select another chat');
  const bound=n.native.requests.find(row=>row.method==='context/navigation-bind'&&row.payload.purpose==='conversation-view');
  assert.equal(bound?.payload.sessionId,sid);
  assert.equal(bound?.payload.currentSource?.sourceId,'original-A','the original page selector must be frozen at admission');
  assert.equal(n.native.requests.slice(beforeSend).some(row=>['context/read','context/action','context/pins'].includes(row.method)),false,
    'an identity candidate does not authorize reading or input before adoption');
  if(scenario==='candidate-refused'){
    const tool=fixture.calls[1]!.messages.findLast(m=>m.role==='tool');
    assert.ok(tool?.role==='tool'&&tool.isError);
    const response=tool.content.filter(b=>b.type==='text').map(b=>b.text).join('\n');
    assert.match(response,/stale-document/);
    assert.match(response,/adopt_current/);
    assert.deepEqual(n.native.requests.slice(beforeSend).filter(r=>r.method==='context/workspace'&&r.payload.operation!=='control')
      .map(r=>r.payload.operation),['navigate','list']);
  }
  assert.equal(page.element('messages').querySelector('.resume-workspace,.reopen-workspace'),null);
  if(scenario==='background-open'){
    const retry=page.element('messages').querySelector<HTMLButtonElement>('.retry-answer')!;
    assert.equal(retry.textContent?.trim(),'');
    assert.ok(retry.getAttribute('aria-label'));
    assert.ok(page.element('messages').querySelector('.answer-actions .copy-answer'));
    assert.ok(page.element('messages').querySelector('.workspace-preview-open'));
    page.edit('Continue on the current page');
    assert.ok(!page.button('send').disabled);
    assert.equal(fixture.calls.length,2,'typing cannot dispatch another request');
    page.button('send').click();
    await page.wait(()=>fixture.calls.length===3&&page!.button('stop').hidden,'reviewed follow-up delivered');
    assert.ok(fixture.calls[2]!.tools?.some(tool=>tool.name==='browser_workspace'),'fresh user submission offers workspace tools');
    assert.equal(n.native.requests.filter(row=>row.method==='context/workspace'&&row.payload.operation==='open').length,1);
    assert.equal(n.native.requests.some(row=>row.method==='context/navigation'&&row.payload.operation==='navigate'),false);
    const state=await n.native.browser.state(surface.id);
    assert.equal(state.activeTabId,'original-A');assert.equal(state.tabs.find(row=>row.tabId==='original-A')?.url,'https://example.test/original');
  }
  if(scenario.startsWith('edit-')){
    const edit=page.element('messages').querySelector<HTMLButtonElement>('.edit-question');assert.ok(edit);assert.equal(edit.disabled,false);edit.click();
    const editor=page.element('messages').querySelector<HTMLTextAreaElement>('.message-editor');assert.ok(editor);
    const updated=scenario==='edit-stop'?'hold-for-stop':'换个话题，解释一下彩虹';
    editor.value=updated;editor.dispatchEvent(new page.dom.window.Event('input',{bubbles:true}));
    page.element('messages').querySelector<HTMLButtonElement>('.update-question')!.click();
    if(delayedEdit){
      await viewEntered.promise;
      assert.notEqual((await n.native.browser.state(surface.id)).sessionId,sid,'Source branch has already moved');
      await delay(50);assert.equal(page.sessionId,sid,'Source change alone cannot choose the conversation View');
      viewReturn.resolve();await editAnswered.promise;
    }
    await page.wait(()=>page!.sessionId!==sid&&page!.rows('user').includes(updated)
      &&page!.rows('assistant').includes('fixture-answer-2'),'confirmed edited branch stays visible before any edit receipt');
    if(scenario==='edit-stop'){
      await page.wait(()=>!page!.button('stop').hidden,'child is actually running');page.button('stop').click();
      await page.wait(()=>page!.button('stop').hidden,'stop targets the displayed child');
      assert.equal(fixture.cancellations,1);assert.equal((await host.sessionQuery.readSession(page.sessionId as SessionId)).events.findLast(row=>row.type==='turn/end')?.data.reason.kind,'aborted');
    }
    editReturn.resolve();
    assert.equal(n.fact(surface.id).sessionId,page.sessionId,'the displayed child must also be the Native-confirmed View');
    assert.ok(fixture.calls[1]!.tools?.some(tool=>tool.name==='browser_workspace'),'editing cannot restore the old foreground-only path');
    assert.equal(fixture.calls[1]!.tools?.some(tool=>tool.name==='browser_navigate'),false);
  }
});
