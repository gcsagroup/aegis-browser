import assert from 'node:assert/strict';
import {test} from 'node:test';
import {randomBytes} from 'node:crypto';
import {mkdir,mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {ToolCallId,type GenerateOptions,type StreamChunk} from '@deepseek-ai/dsh-llm';
import type {SessionId} from '@deepseek-ai/dsh-session/types';
import {startAssistantHost} from '../src/host/host.ts';
import {listenAssistantApp} from '../src/server/app.ts';
import {conversationNative} from './support/conversation-native.ts';
import {FixtureModel} from './support/runtime.ts';
import {openAppTestPage} from './support/app-page.ts';

// Actual built UI, TCP, official Host/Client; Native facts/model are controlled.
for(const local of [false,true])test(`a real composer reads its ${local?'local shared':'selected other-window'} A article while B is current`, {timeout:35000},async t=>{
  const body=local?'LOCAL-APP-REFERENCE':'REMOTE-APP-REFERENCE',sourceId=local?'local-A':'remote-ref';
  const n=conversationNative({workspaceVersion:1,workspaceActionsVersion:1,workspaceControlVersion:1,workspaceCurrentSourceVersion:1,
    linkedReadSupported:true,linkedViewReadVersion:local?2:1,
    workspaceReply(p){assert.equal(p.operation,'control');return {version:1,operation:'control',phase:'assistant',epoch:'reference-control'};},
    bindReply(reply,p){return p.currentSource?{...reply,currentSource:{status:'ready',page:{targetId:p.currentSource.sourceId,
      targetStamp:p.currentSource.sourceStamp,url:'https://example.test/current',title:'Current B',documentId:'doc-B'}}}:reply;},
    pageReply(){return {text:body,page:{contentVersion:'a'.repeat(64),totalBytes:body.length,scanTruncated:false,offset:0,endOffset:body.length,
      nextOffset:null,text:body,matchCount:0,matches:[],sections:[],nextSectionIndex:null,status:'complete'}};}});
  const model=new class extends FixtureModel{
    override async *stream(options:GenerateOptions):AsyncIterable<StreamChunk>{
      if(!this.calls.length){this.calls.push(options);yield {type:'block-start',index:0,blockType:'tool-call'};
        yield {type:'block-end',index:0,block:{type:'tool-call',id:ToolCallId('read-selected-reference'),name:'read_page',arguments:JSON.stringify({source_id:sourceId})}};
        yield {type:'finish',reason:{kind:'tool-calls'}};return;}
      yield*super.stream(options);
    }
  }();
  const root=fileURLToPath(new URL('../.artifacts/conversation-reference-app/',import.meta.url));await mkdir(root,{recursive:true});
  const dataRoot=await mkdtemp(join(root,'profile-'));
  const host=await startAssistantHost({dataRoot,browserContext:n.native.browser,skills:false,contextualTitles:false,model:{provider:'fixture-only',model:'fixture'},
    prepare(ctx){ctx.inject(['llm'],child=>{child.llm.registerAdapter(['fixture-only'],model);});}});
  n.native.browser.configureSessions({async createSession(){return (await host.sessionController.create({})).sessionId;},
    async verifySession(sid){await host.sessionController.page({address:{kind:'session',sessionId:sid as SessionId},maxMessages:1},AbortSignal.timeout(5000));}});
  const sid=(await host.sessionController.create({})).sessionId;
  n.native.addTab({tabId:'local-A',windowId:'origin',bindingSessionId:sid,sharedSessionIds:[sid],title:'Local A',url:'https://example.test/local',activate:true});
  const surface=await n.native.open('app-origin','origin');
  await n.native.browser.selectConversationView(surface.id,sid,(await n.native.browser.readConversationView(surface.id)).stamp);
  const unrelated=(await host.sessionController.create({})).sessionId;
  // Qualify startup with a persisted A view while the actual current page is
  // already bound to B. The UI must not first select B and CAS it over A.
  n.native.addTab({tabId:'current-B',windowId:'origin',bindingSessionId:unrelated,sharedSessionIds:[],title:'Current B',documentId:'doc-B',url:'https://example.test/current',activate:true});
  const app=await listenAssistantApp(host,randomBytes(32).toString('hex'),{browser:n.native.browser});
  let page:Awaited<ReturnType<typeof openAppTestPage>>|undefined;
  t.after(async()=>{await page?.close();await app.dispose();await host.fiber.dispose();await n.native.close();await rm(dataRoot,{recursive:true,force:true});});
  page=await openAppTestPage({origin:app.origin,token:surface.token,
    async afterResponse(request,response){if(new URL(request.url).pathname.endsWith('/linked-sources'))
      t.diagnostic(`linked-sources HTTP ${response.status}: ${await response.clone().text()}`);}});
  await page.wait(()=>page!.sessionId===sid&&!page!.input.disabled,'persisted A conversation view ready');
  assert.equal(n.native.requests.some(row=>row.method==='context/conversation-view'&&row.payload.operation==='select'&&row.payload.sessionId===unrelated),false,
    'mounting the sidebar must not select the unrelated current page chat');
  if(!local){n.native.addTab({tabId:'remote-ref',windowId:'remote',bindingSessionId:unrelated,sharedSessionIds:[sid],title:'Other window reference',url:'https://example.test/remote'});
    const target=await n.native.open('reference-target','remote');await n.native.browser.state(target.id);}
  await page.wait(()=>page!.element('shared-summary').title?.includes('Current B')===true,'B current, A chat retained');
  assert.equal(page.sessionId,sid,'physical B does not change the selected conversation');
  assert.equal((await n.native.browser.readConversationView(surface.id)).sessionId,sid);
  if(!local){page.button('add-pages').click();assert.equal(page.button('picker-linked').hidden,false,'the real UI offers readonly references');page.button('picker-linked').click();
    await page.wait(()=>!!page!.dom.window.document.querySelector('input[data-tab-id="remote-ref"]'),'A reference offered');
    page.dom.window.document.querySelector<HTMLInputElement>('input[data-tab-id="remote-ref"]')!.click();
    page.button('add-pages').click();assert.equal(page.element('linked-source-preview').hidden,false);}
  page.edit('这页的重点是什么？');await page.wait(()=>!page!.button('send').disabled,'composer is ready to send');page.button('send').click();
  await page.wait(()=>model.calls.length===2&&page!.button('stop').hidden,'reference read and final answer');
  assert.equal(page.sessionId,sid);assert.equal(page.element('status').classList.contains('error'),false);
  assert.equal(n.native.requests.filter(r=>r.method==='context/reference-read').length,1);
  assert.equal(n.native.requests.some(r=>r.method.startsWith('context/action')),false);
  assert.ok(JSON.stringify(model.calls[1]!.messages).includes(body),'only a successful tool read supplies the body');
});
