import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {randomBytes} from 'node:crypto';
import {mkdir,mkdtemp,rm} from 'node:fs/promises';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import type {SessionId} from '@deepseek-ai/dsh-session/types';
import type {NativeSurfaceState,BrowserTabView} from '../src/browser/session-contract.ts';
import {startAssistantHost} from '../src/host/host.ts';
import {listenAssistantApp} from '../src/server/app.ts';
import {conversationNative} from './support/conversation-native.ts';
import {FixtureModel} from './support/runtime.ts';
import {openAppTestPage} from './support/app-page.ts';

/** Real built App + TCP + official Host/Client. Only the Surface state/share
 * provider is controlled, to isolate UI feedback from already separate Native
 * capacity tests. Synthetic 32-member rows are not Native capacity evidence. */
async function setup(t:TestContext,{count=32,directory=true,readable=true}:{count?:number;directory?:boolean;readable?:boolean}={}){
  const n=conversationNative({conversationLifecycleVersion:1,quoteSharingVersion:1,
    linkedReadSupported:true,linkedViewReadVersion:3,workspaceVersion:1,workspaceActionsVersion:1,
    workspaceControlVersion:1,workspaceCurrentSourceVersion:1,
    bindReply(reply,payload){return payload.currentSource?{...reply,currentSource:{status:'ready',page:{
      targetId:payload.currentSource.sourceId,targetStamp:payload.currentSource.sourceStamp,
      url:'https://example.test/current',title:'Current not shared',documentId:'document-capacity-current'}}}:reply;},
    workspaceReply(payload){assert.equal(payload.operation,'control');return {version:1,operation:'control',phase:'assistant',epoch:'capacity-control'};}});
  const root=fileURLToPath(new URL('../.artifacts/sharing-capacity-app/',import.meta.url));await mkdir(root,{recursive:true});
  const dataRoot=await mkdtemp(join(root,'profile-')),model=new FixtureModel();
  const host=await startAssistantHost({dataRoot,browserContext:n.native.browser,skills:false,contextualTitles:false,
    model:{provider:'fixture-only',model:'fixture'},prepare(ctx){ctx.inject(['llm'],child=>child.llm.registerAdapter(['fixture-only'],model));}});
  n.native.browser.configureSessions({async createSession(candidate){return (await host.sessionController.create(candidate?{sessionId:candidate as SessionId}:{})).sessionId;},
    async verifySession(sid){await host.sessionController.page({address:{kind:'session',sessionId:sid as SessionId},maxMessages:1},AbortSignal.timeout(5000));}});
  const sid=(await host.sessionController.create({})).sessionId;
  n.native.addTab({tabId:'capacity-current',bindingSessionId:sid,sharedSessionIds:[],title:'Current not shared',url:'https://example.test/current',activate:true});
  const surface=await n.native.open('capacity-feedback');n.replace(surface.id,sid);
  const original=await n.native.browser.state(surface.id);assert.ok(original.document);
  const current:BrowserTabView={...original.tabs.find(row=>row.tabId==='capacity-current')!,shared:false,
    document:readable?original.document:null};
  const members:BrowserTabView[]=Array.from({length:count},(_,i)=>{
    const document={...original.document!,tabId:`capacity-member-${i}`,documentId:`capacity-document-${i}`,
      title:`Shared member ${i}`,url:`https://example.test/member/${i}`};
    return {tabId:document.tabId,title:document.title,url:document.url,document,shared:true};
  });
  let snapshot:NativeSurfaceState={...original,version:original.version+100,
    ...directory?{sharedDirectoryVersion:1 as const,sharedDirectoryLimit:32 as const}:{},
    tabs:[...members,current],sharedTabs:members,activeTabId:current.tabId,enabled:false,
    document:current.document,status:readable?'not-shared':'unsupported',captureDocument:null,canCaptureRegion:false};
  const waiting=new Set<()=>void>();
  const publish=(value:NativeSurfaceState)=>{snapshot={...value,version:snapshot.version+1};for(const wake of [...waiting])wake();};
  const copy=()=>structuredClone(snapshot);
  t.mock.method(n.native.browser,'state',async()=>copy());
  t.mock.method(n.native.browser,'watch',async(_surface:string,after:number,signal:AbortSignal=new AbortController().signal)=>{
    signal.throwIfAborted();if(snapshot.version>after)return copy();
    return new Promise<NativeSurfaceState>((accept,reject)=>{
      const done=()=>{waiting.delete(wake);signal.removeEventListener('abort',abort);};
      const wake=()=>{if(snapshot.version>after){done();accept(copy());}};
      const abort=()=>{done();reject(signal.reason);};
      waiting.add(wake);signal.addEventListener('abort',abort,{once:true});wake();
    });
  });
  const shares:{sessionId:string;tabId:string;enabled:boolean}[]=[];
  t.mock.method(n.native.browser,'share',async(_surface:string,sessionId:string,tabId:string,enabled:boolean)=>{
    const selectedSession=snapshot.materialView?.sessionId;assert.ok(selectedSession);
    assert.equal(sessionId,selectedSession);assert.ok(snapshot.tabs.some(row=>row.tabId===tabId));
    shares.push({sessionId,tabId,enabled});
    const tabs=snapshot.tabs.map(row=>row.tabId===tabId?{...row,shared:enabled}:row);
    const sharedTabs=tabs.filter(row=>row.shared);assert.ok(sharedTabs.length<=(snapshot.sharedDirectoryLimit??10));
    const active=tabs.find(row=>row.tabId===snapshot.activeTabId);
    publish({...snapshot,tabs,sharedTabs,enabled:active?.shared===true,
      status:!active?.document?'unsupported':active.shared?'readable':'not-shared'});
    return copy();
  });
  const choices=Array.from({length:11},(_,i)=>({windowId:'another-window',tabId:`other-${i}`,documentId:`other-doc-${i}`,
    title:`Other ${i}`,url:`https://example.test/other/${i}`,targetStamp:`other-stamp-${i}`,targetRevision:1}));
  t.mock.method(n.native.browser,'linkedReadChoices',async()=>choices);
  const app=await listenAssistantApp(host,randomBytes(32).toString('hex'),{browser:n.native.browser});
  let page:Awaited<ReturnType<typeof openAppTestPage>>|undefined;
  t.after(async()=>{try{await page?.close();}finally{try{await app.dispose();}finally{try{await host.fiber.dispose();}finally{
    await n.native.close();assert.equal(dirname(resolve(dataRoot)),resolve(root));await rm(dataRoot,{recursive:true,force:true});}}}});
  page=await openAppTestPage({origin:app.origin,token:surface.token});
  await page.wait(()=>page!.sessionId===sid&&!page!.input.disabled&&!page!.button('add-pages').disabled,'controlled full Surface reaches real App');
  t.diagnostic(`initial Surface alone is not full App readiness: newDisabled=${page.button('new').disabled}, draftState=${page.element('composer').dataset.textDraftState??'unset'}`);
  await page.wait(()=>!page!.button('new').disabled,'official binding, startup and draft restoration are ready before typing');
  await page.wait(()=>page!.element('shared-count').textContent?.includes(String(count))===true,'all confirmed members reach the rendered composer');
  const checkbox=(tabId:string)=>page!.element('page-options').querySelector<HTMLInputElement>(`input[data-tab-id="${tabId}"]`);
  const hint=()=>page!.dom.window.document.getElementById('shared-capacity');
  return {...n,host,model,page,sid,surface,shares,current,checkbox,hint,get snapshot(){return copy();},publish};
}

for(const directory of [false,true])test(`a full ${directory?32:10}-member directory renders a passive management entry without discarding a draft or granting a source`,{timeout:30000},async t=>{
  const count=directory?32:10,h=await setup(t,{count,directory});h.page.edit('先不要动页面，我再想想');
  await h.page.wait(()=>!h.page.button('send').disabled,'full capacity does not disable a text draft');
  const originalIds=h.snapshot.sharedTabs.map(row=>row.tabId);
  assert.ok(h.page.element('shared-summary').title?.includes('Current not shared'));
  assert.ok(h.hint(),'The actual mounted composer must contain capacity feedback for the unshared current page');
  assert.equal(h.hint()!.hidden,false);assert.equal(h.hint()!.getAttribute('role'),'status');
  assert.ok(h.hint()!.textContent?.includes('共享已满，当前页未共享'));
  h.page.button('manage-sharing').click();
  assert.equal(h.page.element('page-picker').hidden,false);
  assert.equal(h.page.element('page-picker').getAttribute('aria-label'),'所有标签页');
  assert.equal(h.page.element('page-options').querySelectorAll('input').length,count+1);
  assert.equal(h.checkbox(h.current.tabId)!.checked,false);assert.equal(h.checkbox(h.current.tabId)!.disabled,true);
  assert.equal(h.checkbox(originalIds[0]!)!.checked,true);assert.equal(h.checkbox(originalIds[0]!)!.disabled,false);
  assert.deepEqual(h.shares,[],'Opening management never submits a sharing intent');
  assert.deepEqual(h.snapshot.sharedTabs.map(row=>row.tabId),originalIds);assert.equal(h.page.input.value,'先不要动页面，我再想想');
});

test('full capacity does not stop a real composer prompt from reaching the official Host and completing',{timeout:30000},async t=>{
  const h=await setup(t);h.page.edit('先不看网页了，九乘六是多少？');
  await h.page.wait(()=>!h.page.button('send').disabled,'ordinary prompt remains sendable at capacity');h.page.button('send').click();
  await h.page.wait(()=>h.model.calls.length===1&&h.page.rows('assistant').includes('fixture-answer-1')&&h.page.button('stop').hidden,'official controlled turn completes');
  assert.equal(h.page.sessionId,h.sid);assert.equal(h.page.element('status').classList.contains('error'),false);
  assert.equal(h.snapshot.sharedTabs.length,32);assert.equal(h.snapshot.tabs.find(row=>row.tabId===h.current.tabId)!.shared,false);
  assert.deepEqual(h.shares,[],'Text chat cannot auto-share or evict a page');
});

test('management frees a member and requires an explicit current-page checkbox to share it',{timeout:30000},async t=>{
  const h=await setup(t);h.page.edit('保留这句话');
  assert.ok(h.hint(),'Capacity entry must exist before testing its real management button');
  h.page.button('manage-sharing').focus();assert.equal(h.page.dom.window.document.hasFocus(),true);
  h.page.button('manage-sharing').click();
  const removed=h.snapshot.sharedTabs[0]!.tabId;h.checkbox(removed)!.click();
  await h.page.wait(()=>!h.page.sharingPending&&h.snapshot.sharedTabs.length===31&&h.hint()?.hidden===true,'manual removal frees one place');
  assert.deepEqual(h.shares,[{sessionId:h.sid,tabId:removed,enabled:false}]);
  assert.equal(h.snapshot.tabs.find(row=>row.tabId===h.current.tabId)!.shared,false,'Free space is not consent to resume an old creation intent');
  assert.equal(h.checkbox(h.current.tabId)!.disabled,false);assert.equal(h.checkbox(h.current.tabId)!.checked,false);
  t.diagnostic(`before explicit popup focus: active=${h.page.dom.window.document.activeElement?.id||h.page.dom.window.document.activeElement?.tagName}, popupOwns=${h.page.element('page-picker').contains(h.page.dom.window.document.activeElement)}`);
  const popupControl=h.checkbox(h.current.tabId)!;popupControl.focus();
  assert.equal(h.page.dom.window.document.activeElement,popupControl);
  assert.equal(h.page.dom.window.document.hasFocus(),true);
  assert.equal(h.page.element('page-picker').contains(h.page.dom.window.document.activeElement),true,'The popup must own actual DOM focus before Escape can test restoration');
  assert.equal(popupControl.closest('[hidden]'),null);
  popupControl.dispatchEvent(new h.page.dom.window.KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));
  assert.equal(h.page.element('page-picker').hidden,true);
  assert.equal(h.page.dom.window.document.activeElement,h.page.button('add-pages'),'A hidden management opener must not receive restored focus');
  assert.equal(h.page.dom.window.document.activeElement!.closest('[hidden]'),null);
  h.page.button('add-pages').click();
  h.checkbox(h.current.tabId)!.click();
  await h.page.wait(()=>!h.page.sharingPending&&h.snapshot.sharedTabs.length===32&&h.checkbox(h.current.tabId)?.checked===true,'explicit current-page addition succeeds');
  assert.deepEqual(h.shares,[{sessionId:h.sid,tabId:removed,enabled:false},{sessionId:h.sid,tabId:h.current.tabId,enabled:true}]);
  assert.equal(h.snapshot.tabs.find(row=>row.tabId===removed)!.shared,false);assert.equal(h.hint()!.hidden,true);
  assert.equal(h.page.input.value,'保留这句话');
});

for(const directory of [false,true])test(`total-directory picker hint uses the actual ${directory?32:10} member capacity`,{timeout:30000},async t=>{
  const limit=directory?32:10,h=await setup(t,{count:limit,directory});h.page.button('add-pages').click();
  const hint=h.page.element('picker-limit');assert.equal(hint.hidden,false);
  assert.equal(hint.textContent,`本轮最多使用 ${limit} 个网页`);
  assert.equal(h.checkbox(h.current.tabId)!.disabled,true);assert.equal(h.shares.length,0);
});

test('ten remote references show their own limit only on the linked page and leave local additions available',{timeout:30000},async t=>{
  const h=await setup(t,{count:1});h.page.button('add-pages').click();h.page.button('picker-linked').click();
  await h.page.wait(()=>h.page.element('linked-source-options').querySelectorAll('input').length===11,'actual linked options reach the picker');
  const remote=[...h.page.element('linked-source-options').querySelectorAll<HTMLInputElement>('input')];
  for(let i=0;i<10;i++){assert.equal(remote[i]!.disabled,false);remote[i]!.click();}
  assert.equal(remote[10]!.disabled,true);assert.equal(h.page.element('picker-limit').hidden,false);
  assert.equal(h.page.element('picker-limit').textContent,'本轮最多引用 10 个其他窗口网页');
  h.page.button('picker-back').click();
  assert.equal(h.page.element('page-picker').getAttribute('aria-label'),'添加标签页');
  assert.equal(h.page.element('picker-limit').hidden,true,'Remote cap cannot masquerade as a full local directory');
  assert.equal(h.checkbox(h.current.tabId)!.disabled,false);assert.equal(h.shares.length,0);
});

test('an unreadable current page at capacity still gets membership feedback without claiming a read',{timeout:30000},async t=>{
  const h=await setup(t,{readable:false});assert.equal(h.snapshot.document,null);
  assert.ok(h.hint(),'Document readability does not hide the actual unshared membership fact');
  assert.equal(h.hint()!.hidden,false);assert.ok(h.hint()!.textContent?.includes('共享已满，当前页未共享'));
  assert.equal(h.page.element('shared-summary').title?.includes('Current not shared'),true);
  assert.equal(h.native.requests.filter(row=>row.method==='context/read'||row.method==='context/reference-read').length,0);
  assert.equal(h.shares.length,0);
});

test('non-full, shared-current and no-current states hide the capacity message instead of keeping stale feedback',{timeout:30000},async t=>{
  const h=await setup(t,{count:31});assert.ok(h.hint(),'A stable capacity row is needed for later state projection');assert.equal(h.hint()!.hidden,true);
  const tabs=h.snapshot.tabs.map(row=>row.tabId===h.current.tabId?{...row,shared:true}:row);
  h.publish({...h.snapshot,tabs,sharedTabs:tabs.filter(row=>row.shared),enabled:true,status:'readable'});
  await h.page.wait(()=>h.page.currentSharing().checked,'current shared state is actually rendered');h.page.closePicker();
  assert.equal(h.hint()!.hidden,true);
  assert.equal(h.page.element('shared-page').hidden,false);
  h.publish({...h.snapshot,activeTabId:null,document:null,captureDocument:null,enabled:false,status:'unsupported',currentSourceKey:null});
  await h.page.wait(()=>h.page.element('shared-page').hidden,'no-current state hides the actual sharing composer row');
  assert.equal(h.hint()!.hidden,true);assert.equal(h.shares.length,0);
});

test('a selected conversation change does not carry a full-directory warning or its draft into another chat',{timeout:30000},async t=>{
  const h=await setup(t);h.page.edit('A 的草稿');assert.ok(h.hint());assert.equal(h.hint()!.hidden,false);
  const saved=h.snapshot,other=(await h.host.sessionController.create({})).sessionId;
  assert.notEqual(other,h.sid,'The conversation-change fixture must actually select a different official chat');
  h.replace(h.surface.id,other);
  h.publish({...h.snapshot,materialView:h.fact(h.surface.id),tabs:h.snapshot.tabs.map(row=>({...row,shared:false})),sharedTabs:[],enabled:false,status:'not-shared'});
  await h.page.wait(()=>h.page.sessionId===other&&!h.page.input.disabled,'new Native selection owns the editor');
  assert.equal(h.hint()!.hidden,true);assert.equal(h.page.input.value,'');
  h.replace(h.surface.id,h.sid);h.publish({...saved,materialView:h.fact(h.surface.id)});
  await h.page.wait(()=>h.page.sessionId===h.sid&&h.page.input.value==='A 的草稿','returning to A restores only its draft');
  assert.equal(h.hint()!.hidden,false);assert.equal(h.shares.length,0);
});
