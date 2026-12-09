import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {randomBytes} from 'node:crypto';
import {mkdir,mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import type {SessionId} from '@deepseek-ai/dsh-session/types';
import {startAssistantHost} from '../src/host/host.ts';
import {listenAssistantApp} from '../src/server/app.ts';
import {conversationNative} from './support/conversation-native.ts';
import {FixtureModel} from './support/runtime.ts';
import {openAppTestPage} from './support/app-page.ts';

/** Built product UI + TCP + official Host/Client. Native/model facts are controlled. */
async function setup(t:TestContext, quoteSharing = false) {
  const n=conversationNative({conversationLifecycleVersion:1,workspaceVersion:1,workspaceActionsVersion:1,
    ...quoteSharing ? {quoteSharingVersion:1} : {},
    workspaceControlVersion:1,workspaceCurrentSourceVersion:1,
    workspaceReply(p){assert.equal(p.operation,'control');return{version:1,operation:'control',phase:'assistant',epoch:'window-control'};},
    bindReply(reply,p){return p.currentSource?{...reply,currentSource:{status:'ready',page:{targetId:p.currentSource.sourceId,
      targetStamp:p.currentSource.sourceStamp,url:'https://example.test/current',title:'Current page',documentId:'current-document'}}}:reply;},
  });
  const base=fileURLToPath(new URL('../.artifacts/window-conversation-app/',import.meta.url));await mkdir(base,{recursive:true});
  const dataRoot=await mkdtemp(join(base,'profile-')),model=new FixtureModel();
  const host=await startAssistantHost({dataRoot,browserContext:n.native.browser,skills:false,contextualTitles:false,
    model:{provider:'fixture-only',model:'fixture'},prepare(ctx){ctx.inject(['llm'],child=>child.llm.registerAdapter(['fixture-only'],model));}});
  const candidates:string[]=[],actual:string[]=[];
  let gate:{entered:ReturnType<typeof Promise.withResolvers<void>>;release:ReturnType<typeof Promise.withResolvers<void>>}|undefined;
  n.native.browser.configureSessions({
    async createSession(candidate){assert.ok(candidate);candidates.push(candidate);const waiting=gate;
      if(waiting){gate=undefined;waiting.entered.resolve();await waiting.release.promise;}
      const result=await host.sessionController.create({sessionId:candidate as SessionId});actual.push(result.sessionId);return result.sessionId;},
    async verifySession(sid){await host.sessionController.page({address:{kind:'session',sessionId:sid as SessionId},maxMessages:1},AbortSignal.timeout(5000));},
  });
  const app=await listenAssistantApp(host,randomBytes(32).toString('hex'),{browser:n.native.browser});
  const pages:Awaited<ReturnType<typeof openAppTestPage>>[]=[];
  t.after(async()=>{for(const page of pages)await page.close();await app.dispose();await host.fiber.dispose();await n.native.close();await rm(dataRoot,{recursive:true,force:true});});
  const open=async(token:string,options:Pick<Parameters<typeof openAppTestPage>[0],'afterResponse'>={})=>{const page=await openAppTestPage({origin:app.origin,token,...options});pages.push(page);
    await page.wait(()=>!!page.sessionId&&!page.input.disabled&&!page.button('new').disabled,'window chat ready');return page;};
  return{...n,host,app,model,candidates,actual,open,gate(){const entered=Promise.withResolvers<void>(),release=Promise.withResolvers<void>();
    gate={entered,release};t.after(()=>release.resolve());return{entered:entered.promise,resume:()=>release.resolve()};}};
}

test('real composer keeps one chat across ordinary pages and explicit new chat seeds only its current page',{timeout:35000},async t=>{
  const h=await setup(t),a=await h.native.open('window-ui-first'),page=await h.open(a.token);
  const first=page.sessionId!;assert.equal(h.candidates.length,1);assert.deepEqual(h.actual,[first]);
  page.edit('等会儿再问');
  h.native.addTab({tabId:'user-C',title:'A new ordinary page',activate:true});
  await page.wait(()=>page.element('shared-summary').title?.includes('A new ordinary page')===true,'current source follows C');
  assert.equal(page.sessionId,first);assert.equal(page.input.value,'等会儿再问');assert.equal(h.candidates.length,1);
  const b=await h.native.open('window-ui-second'),second=await h.open(b.token);
  assert.equal(second.sessionId,first);assert.equal(h.candidates.length,1);
  page.button('new').click();await page.wait(()=>page.sessionId!==first&&!page.input.disabled&&!page.button('new').disabled,'explicit new chat ready');
  const next=page.sessionId!;assert.equal(h.candidates.length,2);
  await second.wait(()=>second.sessionId===next&&!second.input.disabled,'other Surface follows the selected window chat');
  const state=await h.native.browser.state(a.id);assert.deepEqual(state.sharedTabs.map(row=>row.tabId),['user-C']);
  assert.equal(state.sessionId,first,'physical source correlation is retained');
  assert.deepEqual([...h.native.contexts.values()][0]!.grants.get(first)!.tabIds,[a.tabId]);
  page.edit('你好呀');await page.wait(()=>!page.button('send').disabled,'new conversation can send');page.button('send').click();
  await page.wait(()=>h.model.calls.length===1&&page.rows('assistant').includes('fixture-answer-1')&&page.button('stop').hidden,'actual official prompt accepted');
  assert.equal(page.element('status').classList.contains('error'),false);
  const bind=h.native.requests.find(row=>row.method==='context/navigation-bind'&&row.payload.sessionId===next);
  assert.equal(bind?.payload.purpose,'conversation-view');
});

test('a modern window sends retained quote text after its page is unshared without falling back to source-bound admission',{timeout:25000},async t=>{
  const h=await setup(t,true),a=await h.native.open('window-quote-send'),page=await h.open(a.token);
  const sid=page.sessionId;
  h.native.selectText(a.tabId,'Tea');h.native.offerSelection(a.tabId);
  await page.wait(()=>page.element('quote-text')?.textContent==='Tea'&&!page.button('send').disabled,'quote reaches the modern window draft');
  assert.ok(h.native.requests.some(row=>row.method==='context/pins'&&row.payload.sharingIntent?.kind==='quote'),
    'the controlled Native must actually negotiate and consume the v1 quote gesture');
  page.toggleCurrentSharing();
  await page.wait(()=>!page.sharingPending&&page.element('shared-summary').textContent?.includes('未共享')===true,'actual UI unshares the quoted page');
  assert.equal(page.element('quote-text').textContent,'Tea');
  page.edit('这个词是什么意思？简单说说。');await page.wait(()=>!page.button('send').disabled,'quoted question can be sent');
  page.button('send').click();
  await page.wait(()=>h.model.calls.length===1&&page.rows('assistant').includes('fixture-answer-1')&&page.button('stop').hidden,'modern quote is actually admitted and answered');
  assert.equal(page.sessionId,sid);assert.equal(page.element('status').classList.contains('error'),false);
  assert.ok(h.native.requests.some(row=>row.method==='context/navigation-bind'&&row.payload.purpose==='conversation-view'&&row.payload.sessionId===sid));
  assert.equal(h.native.requests.filter(row=>row.method==='context/read').length,0,'static quote cannot restore a whole-page read');
});

test('fresh-chat UI freezes its source during official create instead of sharing a late tab',{timeout:35000},async t=>{
  const h=await setup(t),a=await h.native.open('window-ui-source'),page=await h.open(a.token),old=page.sessionId!;
  const gate=h.gate();page.button('new').click();await gate.entered;
  h.native.addTab({tabId:'late-page',activate:true});gate.resume();
  await page.wait(()=>page.sessionId!==old&&!page.button('new').disabled,'new chat committed');
  const state=await h.native.browser.state(a.id);assert.equal(state.activeTabId,'late-page');assert.deepEqual(state.sharedTabs,[]);
  const seeds=h.native.requests.filter(row=>row.method==='context/conversation-view'&&row.payload.operation==='seed');
  assert.equal(seeds.length,2);assert.equal(seeds[1]!.payload.currentSource.sourceId,a.tabId);
  assert.equal(h.candidates.length,2);assert.equal(page.element('status').classList.contains('error'),false);
});

test('a late fresh receipt cannot pull the editor back after a newer Native selection reached the UI',{timeout:35000},async t=>{
  const h=await setup(t),a=await h.native.open('window-ui-late');
  const entered=Promise.withResolvers<void>(),release=Promise.withResolvers<void>();t.after(()=>release.resolve());
  let created:string|undefined;
  const page=await h.open(a.token,{async afterResponse(request,response){
    if(new URL(request.url).pathname==='/bridge/browser/conversation-view'){
      const body=await response.clone().json() as {conversationLifecycleVersion?:number;materialView?:{sessionId:string}};
      if(body.conversationLifecycleVersion===1){assert.equal(response.status,200);created=body.materialView!.sessionId;
        entered.resolve();await release.promise;}
    }
  }});
  let observer:MutationObserver|undefined;
  try {
    page.edit('旧聊天的草稿');page.button('new').click();await entered.promise;
    const z=(await h.host.sessionController.create({})).sessionId;h.replace(a.id,z);
    h.native.addTab({tabId:'after-Z',title:'Newer selection reached this page',activate:true});
    await page.wait(()=>page.element('shared-summary').title?.includes('Newer selection reached this page')===true,'newer Native state delivered while create response waits');
    assert.equal(page.sessionId,z,'the already-delivered current view must own the editor');page.edit('Z 的草稿');
    const transitions:string[]=[];
    observer=new page.dom.window.MutationObserver(()=>transitions.push(page.sessionId));
    observer.observe(page.element('messages'),{attributes:true,attributeFilter:['data-session-id']});
    release.resolve();await page.wait(()=>!page.button('new').disabled,'late create settled');
    assert.equal(page.sessionId,z);assert.equal(page.input.value,'Z 的草稿');assert.equal(transitions.includes(created!),false);
    assert.equal(h.fact(a.id).sessionId,z);assert.equal(h.candidates.length,2);
    await page.wait(()=>!page.button('send').disabled,'Z remains writable');page.button('send').click();
    await page.wait(()=>h.model.calls.length===1&&page.rows('assistant').includes('fixture-answer-1')&&page.button('stop').hidden,'next request finishes in Z');
    assert.ok(h.native.requests.some(row=>row.method==='context/navigation-bind'&&row.payload.purpose==='conversation-view'&&row.payload.sessionId===z));
    assert.equal(page.sessionId,z);assert.equal(transitions.includes(created!),false);
  } finally {observer?.disconnect();release.resolve();}
});

test('a late history selection receipt cannot replace the newer selected chat or its draft',{timeout:35000},async t=>{
  const h=await setup(t),a=await h.native.open('window-ui-history');
  const entered=Promise.withResolvers<void>(),release=Promise.withResolvers<void>();t.after(()=>release.resolve());
  let hold=false,history='';
  const page=await h.open(a.token,{async afterResponse(request,response){
    if(hold&&new URL(request.url).pathname==='/bridge/browser/conversation-view'){
      const body=await response.clone().json() as {sessionId?:string};
      if(body.sessionId===history){hold=false;entered.resolve();await release.promise;}
    }
  }});
  history=page.sessionId;page.edit('早上好');await page.wait(()=>!page.button('send').disabled,'first history turn ready');page.button('send').click();
  await page.wait(()=>page.rows('assistant').includes('fixture-answer-1')&&page.button('stop').hidden,'history has an official turn');
  page.button('new').click();await page.wait(()=>page.sessionId!==history&&!page.button('new').disabled,'newer chat ready');
  await page.wait(()=>page.historyItems.some(button=>button.dataset.sessionId===history),'original chat listed');
  let observer:MutationObserver|undefined;
  try {
    hold=true;page.openHistory(history);await entered.promise;
    const z=(await h.host.sessionController.create({})).sessionId;h.replace(a.id,z);
    h.native.addTab({tabId:'after-history-Z',title:'Latest history selection',activate:true});
    await page.wait(()=>page.element('shared-summary').title?.includes('Latest history selection')===true,'Z state reaches the sidebar');
    assert.equal(page.sessionId,z);page.edit('别切回去');
    const transitions:string[]=[];observer=new page.dom.window.MutationObserver(()=>transitions.push(page.sessionId));
    observer.observe(page.element('messages'),{attributes:true,attributeFilter:['data-session-id']});
    release.resolve();await page.wait(()=>!page.button('new').disabled,'old history command settles');
    assert.equal(page.sessionId,z);assert.equal(page.input.value,'别切回去');assert.equal(transitions.includes(history),false);
  } finally {observer?.disconnect();release.resolve();}
});
