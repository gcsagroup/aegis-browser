import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {mkdtemp,rm} from 'node:fs/promises';
import {dirname,join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {randomBytes} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import type {SessionId} from '@deepseek-ai/dsh-session/types';
import {startAssistantHost} from '../src/host/host.ts';
import {listenAssistantApp} from '../src/server/app.ts';
import {FixtureModel} from './support/runtime.ts';
import {createNativeFixture} from './support/native.ts';
import {openAppTestPage} from './support/app-page.ts';

const within=async <T>(promise:Promise<T>,label:string)=>Promise.race([promise,
  delay(5000,undefined,{ref:false}).then(()=>{throw Error('controlled gate timed out: '+label);})]);
async function fixture(t:TestContext){
  const base=tmpdir(),home=await mkdtemp(join(base,'aegis-edit-native-')),native=createNativeFixture(),model=new FixtureModel();
  let host:Awaited<ReturnType<typeof startAssistantHost>>|undefined,app:Awaited<ReturnType<typeof listenAssistantApp>>|undefined;
  const pages:Awaited<ReturnType<typeof openAppTestPage>>[]=[],releases:(()=>void)[]=[];
  t.after(async()=>{for(const release of releases)release();
    try{for(const page of pages)await page.close();}finally{try{await app?.dispose();}finally{
      try{await host?.fiber.dispose();}finally{try{await native.close();}finally{
        assert.equal(dirname(resolve(home)),resolve(base));await rm(home,{recursive:true,force:true});}}}}});
  host=await startAssistantHost({dataRoot:home,skills:false,contextualTitles:false,browserContext:native.browser,
    model:{provider:'fixture-only',model:'fixture'},prepare(ctx){ctx.inject(['llm'],child=>child.llm.registerAdapter(['fixture-only'],model));}});
  const owner=host;
  native.browser.configureSessions({
    async createSession(){return(await owner.sessionController.create({})).sessionId;},
    async verifySession(sessionId){await owner.sessionController.page({address:{kind:'session',sessionId:sessionId as SessionId},maxMessages:1},AbortSignal.timeout(5000));},
  });
  app=await listenAssistantApp(owner,randomBytes(32).toString('hex'),{browser:native.browser});
  return{native,model,host:owner,releases,async open(token:string,hooks:Pick<Parameters<typeof openAppTestPage>[0],'beforeRequest'|'afterResponse'>={}){
    const page=await openAppTestPage({origin:app!.origin,token,...hooks});pages.push(page);
    await page.wait(()=>!!page.sessionId&&!page.input.disabled&&!page.sharingPending
      &&!page.button('add-pages').disabled&&page.element('messages').childElementCount>0,'actual Native-framed Client');
    return page;
  }};
}
async function original(page:Awaited<ReturnType<typeof openAppTestPage>>){
  page.edit('ORIGINAL-NATIVE-EDIT');await page.wait(()=>!page.button('send').disabled,'original ready');page.button('send').click();
  await page.wait(()=>page.rows('assistant').includes('fixture-answer-1')&&page.button('stop').hidden,'original completed');
  page.element('messages').querySelector<HTMLButtonElement>('.edit-question')!.click();
  const editor=page.element('messages').querySelector<HTMLTextAreaElement>('.message-editor')!;
  editor.value='UPDATED-NATIVE-EDIT';editor.dispatchEvent(new page.dom.window.Event('input',{bubbles:true}));
  return page.element('messages').querySelector<HTMLButtonElement>('.update-question')!;
}

/** Synthetic Native protocol facts + actual Host/Client/UI. Not a real Aegis window or CU acceptance. */
test('normal Native watch opens the saved child while the edit receipt is held',{timeout:25000},async t=>{
  const h=await fixture(t),scope=await h.native.open('edit-normal-watch');
  const held=Promise.withResolvers<void>(),release=Promise.withResolvers<void>();h.releases.push(()=>release.resolve());
  let childId:string|undefined;
  const page=await h.open(scope.token,{async afterResponse(request,response){
    if(new URL(request.url).pathname!=='/bridge/question/edit')return;
    assert.equal(response.status,200);const value=await response.clone().json() as {sessionId:string;opened:boolean};
    assert.equal(value.opened,true);childId=value.sessionId;held.resolve();await within(release.promise,'normal Native edit receipt');
  }});
  const parent=page.sessionId,update=await original(page),before=await h.native.browser.state(scope.id);
  update.click();await within(held.promise,'Host saved/opened child');
  await page.wait(()=>page.sessionId===childId&&page.rows('user').includes('UPDATED-NATIVE-EDIT')
    &&page.rows('assistant').includes('fixture-answer-2'),'Native watch selected the child before the receipt');
  release.resolve();await page.wait(()=>update.getAttribute('aria-busy')==='false','old inline callback settled',true);
  assert.notEqual(childId,parent);assert.equal(page.sessionId,childId);
  const after=await h.native.browser.state(scope.id);
  assert.equal(after.sessionId,childId);assert.equal(after.activeTabId,before.activeTabId);assert.equal(after.sharedTabs.length,1);
  assert.equal(h.native.requests.filter(packet=>packet.method==='context/open-branch').length,1);
  assert.equal(h.native.requests.filter(packet=>packet.method==='context/read').length,2,'confirmed edit captures fresh browser material as well as retaining history');
  assert.equal(h.model.calls.length,2);assert.deepEqual(page.errors,[]);
});

test('an edited input is not admitted before its exact Native conversation move is confirmed',{timeout:25000},async t=>{
  const h=await fixture(t),scope=await h.native.open('edit-before-admission'),page=await h.open(scope.token);
  const parent=page.sessionId,update=await original(page),gate=h.native.pauseNextRebind();h.releases.push(gate.resume);
  update.click();await within(gate.entered,'Native edit move held');
  const child=(await h.host.sessionQuery.listSessions()).find(row=>row.header.id!==parent);assert.ok(child);
  const material=await h.host.sessionQuery.readSession(child.header.id);
  assert.equal(material.events.flatMap(e=>e.type==='agent/inbox/spliced'?e.data.inserted:[]).filter(message=>message.source.kind==='user'&&'aegisEdit' in message.source).length,0,'a saved branch is not yet permission to admit its edited instruction');
  assert.equal(h.model.calls.length,1);
  gate.resume();await page.wait(()=>page.sessionId===child.header.id&&page.rows('assistant').includes('fixture-answer-2'),'confirmed edit runs once');
  assert.equal(h.model.calls.length,2);
});

test('an old Native selection key refuses the edit before Host branch admission',{timeout:25000},async t=>{
  const h=await fixture(t),scope=await h.native.open('edit-stale-key');
  const entered=Promise.withResolvers<void>(),release=Promise.withResolvers<void>();h.releases.push(()=>release.resolve());
  const page=await h.open(scope.token,{async beforeRequest(request){
    if(new URL(request.url).pathname==='/bridge/question/edit'){entered.resolve();await within(release.promise,'stale Native edit request');}
  }});
  const parent=page.sessionId,update=await original(page);update.click();await within(entered.promise,'edit captured original selection key');
  h.native.addTab({tabId:'new-native-edit-owner',text:'NEW-NATIVE-OWNER',activate:true});
  await page.wait(()=>!!page.sessionId&&page.sessionId!==parent&&!page.sharingPending
    &&!page.button('add-pages').disabled&&page.element('messages').childElementCount>0,'new Native owner');
  const current=await h.native.browser.state(scope.id),before=await h.host.sessionQuery.listSessions();
  release.resolve();await page.wait(()=>update.getAttribute('aria-busy')==='false','stale edit callback settled',true);
  assert.equal(page.sessionId,current.sessionId);assert.equal((await h.native.browser.state(scope.id)).selectionKey,current.selectionKey);
  assert.equal((await h.host.sessionQuery.listSessions()).length,before.length,'stale scope creates no child');
  assert.equal(h.model.calls.length,1);assert.equal(h.native.requests.filter(packet=>packet.method==='context/open-session').length,0);
  assert.deepEqual(page.errors,[]);
});

test('editing moves owned tabs and the selected sharing set together without rebinding a borrowed page',{timeout:30000},async t=>{
  const h=await fixture(t),scope=await h.native.open('edit-group'),page=await h.open(scope.token);
  const parent=page.sessionId!,update=await original(page),other=(await h.host.sessionController.create({})).sessionId;
  h.native.addTab({tabId:'edited-paper',title:'另一篇论文',bindingSessionId:parent,sharedSessionIds:[parent],activate:false});
  h.native.addTab({tabId:'unshared-owned',title:'未共享的同会话页',bindingSessionId:parent,sharedSessionIds:[],activate:false});
  h.native.addTab({tabId:'borrowed-page',title:'从别的会话共享的页',bindingSessionId:other,sharedSessionIds:[parent],activate:false});
  await page.wait(()=>page.element('shared-count').textContent==='正在分享 3 个标签页','initial live sharing set');
  update.click();await page.wait(()=>page.sessionId!==parent&&page.rows('assistant').includes('fixture-answer-2'),'edited branch answered');
  const child=page.sessionId!,state=await h.native.browser.state(scope.id);
  for(const id of [scope.tabId,'edited-paper','unshared-owned'])assert.equal(h.native.contexts.get('fixture-window')?.tabs.get(id)?.record.bindingSessionId,child);
  assert.equal(h.native.contexts.get('fixture-window')?.tabs.get('borrowed-page')?.record.bindingSessionId,other);
  assert.deepEqual(state.sharedTabs.map(tab=>tab.tabId).sort(),[scope.tabId,'edited-paper','borrowed-page'].sort());
  const loading:boolean[]=[],observer=new page.dom.window.MutationObserver(()=>loading.push(!page.element('loading-state').hidden));
  observer.observe(page.element('loading-state'),{attributes:true,attributeFilter:['hidden']});t.after(()=>observer.disconnect());
  for(const id of ['edited-paper','unshared-owned',scope.tabId]){
    h.native.activate(id);await page.wait(()=>page.sessionId===child&&page.currentPage.includes(id==='edited-paper'?'另一篇论文':id==='unshared-owned'?'未共享的同会话页':scope.surface.record.title),'same branch tab selected');
    assert.equal(page.element('loading-state').hidden,true);
  }
  assert.equal(loading.includes(true),false,'same browser conversation never reopens its official Client binding');
  assert.equal(h.model.calls.length,2);assert.deepEqual(page.errors,[]);
});

test('a user switch while the edit move is held leaves no pending edited input to wake later',{timeout:25000},async t=>{
  const h=await fixture(t),scope=await h.native.open('edit-switch-held'),page=await h.open(scope.token);
  const parent=page.sessionId,update=await original(page),gate=h.native.pauseNextRebind();h.releases.push(gate.resume);
  update.click();await within(gate.entered,'edit move held before mutation');
  const branch=(await h.host.sessionQuery.listSessions()).find(row=>row.header.id!==parent);assert.ok(branch);
  h.native.addTab({tabId:'new-user-tab',title:'用户自己切到的页',activate:true});gate.resume();
  await page.wait(()=>!!page.sessionId&&page.sessionId!==parent&&page.sessionId!==branch.header.id&&update.getAttribute('aria-busy')==='false','failed old edit settles on current user page');
  const source=await h.host.sessionQuery.readSession(branch.header.id);
  assert.equal(source.events.flatMap(e=>e.type==='agent/inbox/spliced'?e.data.inserted:[]).filter(message=>message.source.kind==='user'&&'aegisEdit' in message.source).length,0);
  assert.equal(h.model.calls.length,1);assert.equal(h.native.contexts.get('fixture-window')?.tabs.get(scope.tabId)?.record.bindingSessionId,parent);
});

for(const intervention of ['close','switch-and-return','navigate','reload-pdf'] as const)
test('Native branch commit before '+intervention+' reconciles the group without retargeting edited input',{timeout:25000},async t=>{
  const h=await fixture(t),scope=await h.native.open('edit-anchor-closed'),page=await h.open(scope.token);
  const parent=page.sessionId!;
  if(intervention==='reload-pdf'){
    h.native.navigate(scope.tabId,{url:'https://example.test/paper.pdf',documentId:null});
    await page.wait(()=>!page.sharingPending&&!page.button('add-pages').disabled,'PDF catalog settled');
  }
  const update=await original(page);
  h.native.addTab({tabId:'surviving-paper',title:'留下的论文',bindingSessionId:parent,sharedSessionIds:[parent],activate:false});
  await page.wait(()=>page.element('shared-count').textContent==='正在分享 2 个标签页','both original tabs shared');
  const gate=h.native.pauseNextRebindReply();h.releases.push(gate.resume);update.click();await within(gate.entered,'Native committed branch before returning reply');
  const child=(await h.host.sessionQuery.listSessions()).find(row=>row.header.id!==parent);assert.ok(child);
  if(intervention==='close')h.native.closeTab(scope.tabId);
  else if(intervention==='switch-and-return'){h.native.activate('surviving-paper');h.native.activate(scope.tabId);}
  else if(intervention==='reload-pdf')h.native.navigate(scope.tabId,{documentId:null});
  else h.native.navigate(scope.tabId,{url:'https://example.test/user-navigation',documentId:'user-navigation-document'});
  gate.resume();
  await page.wait(()=>update.getAttribute('aria-busy')==='false','old edit callback settled after original tab closed');
  const state=await h.native.browser.state(scope.id);
  assert.equal(state.activeTabId,intervention==='close'?'surviving-paper':scope.tabId);assert.equal(state.sessionId,child.header.id);
  assert.deepEqual(state.sharedTabs.map(tab=>tab.tabId).sort(),(intervention==='close'?['surviving-paper']:[scope.tabId,'surviving-paper']).sort());
  const events=(await h.host.sessionQuery.readSession(child.header.id)).events;
  assert.equal(events.flatMap(e=>e.type==='agent/inbox/spliced'?e.data.inserted:[]).filter(message=>message.source.kind==='user'&&'aegisEdit' in message.source).length,0,'closing the target cannot redirect the edited instruction to its surviving neighbour');
  assert.equal(h.model.calls.length,1);
});
