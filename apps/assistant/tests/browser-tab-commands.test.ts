import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {randomUUID} from 'node:crypto';
import type {SessionId} from '@deepseek-ai/dsh-session/types';
import type {SessionRequestId} from '@deepseek-ai/dsh-api-session-controller/types';
import {createNativeFixture} from './support/native.ts';
import {parseBrowserDownloadReceipt,parseBrowserTabsCloseReceipt} from '../src/browser/tab-commands.ts';
import type {BrowserContextProvider} from '../src/host/browser-context.ts';

import type {BrowserContextPreparation} from '../src/host/browser-context.ts';
async function setup(t:TestContext,reply?:(p:Record<string,any>)=>unknown,sourceOwned=false,sourceReadable=false,navigationVersion=2,
  downloadStatusReply?:(p:Record<string,any>)=>unknown){
  const token=randomUUID(),native=createNativeFixture({navigationVersion,...reply?{tabCommandReply:reply}:{},...downloadStatusReply?{downloadStatusReply}:{},
    ...sourceReadable?{actionReply:(method:string)=>method==='context/action-begin'?{accepted:true}:{inputStopped:true}}:{},navigationReply(method,p){
    if(method==='context/navigation-bind')return {token,sourceId:p.sourceId,sourceStamp:p.sourceStamp};
    if(method==='context/navigation-end')return {ended:true};throw Error('Unexpected navigation');
  }});t.after(()=>native.close());
  const sid='command-current-session' as SessionId,rid='fresh-command-request' as SessionRequestId,origin=new AbortController();
  native.addTab({tabId:'paper',url:sourceReadable?'https://example.test/source':'https://example.test/paper.pdf',documentId:sourceReadable?'source-document':null,bindingSessionId:sid,sharedSessionIds:[sid],creation:sourceOwned
    ?{kind:'assistant-task',userInitiated:false,sourceTabId:'seed',sourceSessionId:'parent-before-edit',sourceRequestId:'older-round'}:{kind:'existing',userInitiated:null}});
  native.addTab({tabId:'older-owned',url:'https://example.test/other.pdf',documentId:null,activate:false,bindingSessionId:sid,sharedSessionIds:[sid],
    creation:{kind:'assistant-task',userInitiated:false,sourceTabId:'paper',sourceSessionId:'parent-before-edit',sourceRequestId:'older-round'}});
  native.browser.configureSessions({async createSession(){return sid;},async verifySession(){}});
  const surface=await native.open('command-view'),state=await native.browser.state(surface.id);assert.equal(state.sessionId,sid);
  await native.browser.bindPrompt(surface.id,sid,rid,state.selectionKey!,false,{id:'command-origin',signal:origin.signal},[]);
  return {native,browser:native.browser,sid,rid,surface,state,origin,request:{sessionId:sid,requestId:rid,signal:origin.signal}};
}
function allowDownload(h:Awaited<ReturnType<typeof setup>>):BrowserContextPreparation{
  h.browser.setActionApprovalResponder(async(_origin,_surface,prompt)=>{
    assert.equal(prompt.workspaceAction?.operation,'download');
    assert.ok(!prompt.workspaceAction.detail.includes('?'));
    return {outcome:'allowed-once'};
  });
  return {...h.request,confirmDownload:(_signal,ask)=>ask()};
}
test('shared tab download cannot use page access as a save decision',async t=>{
  let calls=0;
  const h=await setup(t,()=>{calls++;throw Error('must not save');});
  h.browser.setActionApprovalResponder(async()=>({outcome:'rejected'}));
  await assert.rejects(h.browser.downloadBrowserTab({...h.request,confirmDownload:(_signal,ask)=>ask()},'paper'),
    {code:'download-approval-rejected',delivery:'not-dispatched'});
  assert.equal(calls,0);
});
test('old Native cannot accidentally advertise browser tab commands',async t=>{
  const h=await setup(t);assert.equal(h.browser.browserTabCommandsAvailable(h.sid,h.rid),false);
  await assert.rejects(h.browser.downloadBrowserTab(h.request,'paper'));
  assert.equal(h.native.requests.filter(p=>p.method==='context/tab-command').length,0);
});
test('unreadable shared PDF has browser download metadata and prior-round edited ownership remains a close candidate',async t=>{
  const h=await setup(t,()=>{throw Error('listing needs no mutation RPC');});
  assert.deepEqual((await h.browser.browserTabs(h.request)).map(t=>[t.sourceId,t.closeCandidate]),[['paper',false],['older-owned',true]]);
  assert.equal(h.native.requests.some(p=>p.method.startsWith('context/read')||p.method==='context/action-begin'),false);
});
test('opaque shared metadata is published without claiming PDF body and is withheld during a refresh',async t=>{
  const h=await setup(t,()=>{throw Error('metadata projection performs no mutation');});
  await h.browser.prepare(h.request);
  assert.deepEqual(h.browser.browserTabsSnapshot(h.sid,h.rid)?.map(row=>row.sourceId),['paper','older-owned']);
  assert.deepEqual(h.browser.browserTabsSnapshot(h.sid,h.rid)?.map(row=>row.active),[true,false]);
  const refreshing=h.browser.browserTabs(h.request);
  assert.equal(h.browser.browserTabsSnapshot(h.sid,h.rid),undefined,'an in-progress refresh is not a fresh published snapshot');
  await refreshing;assert.equal(h.browser.browserTabsSnapshot(h.sid,h.rid)?.length,2);
  assert.equal(h.browser.browserTabsSnapshot('other-session',h.rid),undefined);
  assert.equal(h.native.requests.some(p=>p.method==='context/read'),false,'opaque metadata is not evidence that PDF body was read');
});
test('failed catalog refresh withholds metadata until a later successful publication',async t=>{
  const h=await setup(t,()=>{throw Error('not a tab command');});await h.browser.prepare(h.request);
  assert.equal(h.browser.browserTabsSnapshot(h.sid,h.rid)?.length,2);
  h.native.failNextCatalog(10);await assert.rejects(h.browser.browserTabs(h.request));
  assert.equal(h.browser.browserTabsSnapshot(h.sid,h.rid),undefined,'unknown is not an empty or stale shared set');
  h.native.failNextCatalog(0);await h.browser.browserTabs(h.request);
  assert.equal(h.browser.browserTabsSnapshot(h.sid,h.rid)?.length,2);
});

test('ordinary prepare republishes opaque metadata after a failed catalog without a changed event',async t=>{
  const h=await setup(t,()=>{throw Error('prepare must not mutate tabs');});
  await h.browser.browserTabs(h.request);
  h.native.failNextCatalog(10);await assert.rejects(h.browser.browserTabs(h.request));
  assert.equal(h.browser.browserTabsSnapshot(h.sid,h.rid),undefined);
  h.native.failNextCatalog(0);
  const prepared=await h.browser.prepare(h.request);
  assert.deepEqual(prepared.sources,[],'opaque PDFs have no invented body');
  assert.deepEqual(h.browser.browserTabsSnapshot(h.sid,h.rid)?.map(row=>row.sourceId),['paper','older-owned']);
});
test('download uses exact shared ID and Native epoch without PDF DOM or caller-supplied URL',async t=>{
  const guid=randomUUID(),calls:Record<string,any>[]=[];
  const h=await setup(t,p=>{calls.push(p);return {kind:'aegis-browser-download',sourceId:'paper',status:'in-progress',guid,fileName:'paper.pdf',mimeType:'application/pdf',receivedBytes:0,totalBytes:200};});
  const result=await h.browser.downloadBrowserTab(allowDownload(h),'paper');assert.equal(result.status,'in-progress');
  assert.equal(calls.length,1);assert.equal(calls[0]!.sourceId,'paper');assert.ok(calls[0]!.stamp);
  assert.equal('url' in calls[0]!,false);assert.equal('documentId' in calls[0]!,false);
  await assert.rejects(h.browser.downloadBrowserTab(h.request,'unshared-user-tab'));assert.equal(calls.length,1);
});
test('passive PDF download preserves the current valid CU permission and request',async t=>{
  const h=await setup(t,()=>({kind:'aegis-browser-download',sourceId:'older-owned',status:'in-progress',guid:randomUUID(),fileName:'paper.pdf',mimeType:'application/pdf',receivedBytes:0,totalBytes:200}),false,true);
  await h.browser.prepare(h.request);
  const allowed=await h.browser.authorizeActions(h.request,async()=>({outcome:'allowed-once',grantScope:'task'}));
  assert.equal(allowed.allowed,true);assert.equal(h.browser.actionToolsAvailable(h.sid,h.rid),true);
  assert.equal(h.browser.actionExecutionEnded(h.sid,h.rid),false);
  const result=await h.browser.downloadBrowserTab(allowDownload(h),'older-owned');assert.equal(result.status,'in-progress');
  assert.equal(h.browser.actionExecutionEnded(h.sid,h.rid),false,'download IO must not retire this CU request');
  assert.equal(h.browser.actionToolsAvailable(h.sid,h.rid),true);
});

test('v3 explicit file links use Native download callback without navigation, headers or paths',async t=>{
  const calls:Record<string,any>[]=[],url='https://downloads.example.test/project.zip?version=2';
  const h=await setup(t,p=>{calls.push(p);return {kind:'aegis-browser-download',sourceId:'paper',status:'in-progress',guid:randomUUID(),fileName:'project.zip',mimeType:'application/zip',receivedBytes:0,totalBytes:100};},false,false,3);
  assert.equal((await h.browser.downloadBrowserTab(allowDownload(h),'paper',url)).status,'in-progress');
  assert.equal(calls.length,1);assert.equal(calls[0]!.url,url);
  assert.equal('headers' in calls[0]!,false);assert.equal('path' in calls[0]!,false);
  assert.equal(h.native.requests.some(p=>p.method==='context/navigation'),false);
  for(const bad of ['file:///C:/private','https://user:secret@example.test/file','https://example.test/\nfile','x'.repeat(4097)])
    await assert.rejects(h.browser.downloadBrowserTab(h.request,'paper',bad));
  assert.equal(calls.length,1,'invalid targets never dispatch');
  await assert.rejects(h.browser.downloadBrowserTab(h.request,'unshared',url));assert.equal(calls.length,1);
});

test('legacy Native keeps current-resource download and never receives the new URL option',async t=>{
  let calls=0;const h=await setup(t,()=>{calls++;throw Error('new option must not dispatch');});
  await assert.rejects(h.browser.downloadBrowserTab(h.request,'paper','https://example.test/file.zip'),{code:'invalid-target'});
  assert.equal(calls,0);
});
test('withdrawal before download dispatch sends no Native command',async t=>{
  let calls=0;const h=await setup(t,()=>{calls++;throw Error('must not dispatch');});h.origin.abort();
  await assert.rejects(h.browser.downloadBrowserTab(h.request,'paper'));assert.equal(calls,0);
});
test('a mismatched Native prepared target cannot reach closing or approval',async t=>{
  const h=await setup(t,p=>({challenge:randomUUID(),targets:[{sourceId:'other',stamp:p.targets[0].stamp}],preview:{tabs:[{title:'other',origin:'https://example.test'}]}}));
  await assert.rejects(h.browser.prepareBrowserTabsClose(h.request,['older-owned'],'command-call'));
  assert.deepEqual(h.native.requests.filter(p=>p.method==='context/tab-command').map(p=>p.payload.operation),['prepare-close']);
});
test('PDF navigation during a close approval withdraws the current question',async t=>{
  const h=await setup(t,p=>({challenge:randomUUID(),targets:p.targets,preview:{tabs:[{title:'paper',origin:'https://example.test'}]}}));
  const prepared=await h.browser.prepareBrowserTabsClose(h.request,['older-owned'],'command-call'),entered=Promise.withResolvers<void>();
  h.browser.setActionApprovalResponder(async(_origin,_surface,request)=>{entered.resolve();await new Promise<void>(done=>request.signal.addEventListener('abort',()=>done(),{once:true}));return {outcome:'cancelled'};});
  const pending=h.browser.requestActionApproval({...h.request,browserTabsClose:prepared});await entered.promise;
  h.native.navigate('older-owned',{documentId:null});await h.browser.state(h.surface.id);
  assert.deepEqual(await pending,{outcome:'cancelled'});
  assert.equal(h.native.requests.filter(p=>p.method==='context/tab-command'&&p.payload.operation==='close').length,0);
});
test('closing preserves each exact target outcome and never projects a navigation success',()=>{
  assert.deepEqual(parseBrowserTabsCloseReceipt({kind:'aegis-browser-tabs',operation:'close',results:[{sourceId:'a',status:'closed'},{sourceId:'b',status:'unknown'}]},['a','b']).results.map(r=>r.status),['closed','unknown']);
  assert.throws(()=>parseBrowserTabsCloseReceipt({kind:'aegis-browser-tabs',operation:'close',results:[{sourceId:'wrong',status:'closed'}]},['a']));
});
test('a confirmed Native close survives a subsequent catalog failure',async t=>{
  const h=await setup(t,p=>{
    if(p.operation==='prepare-close')return {challenge:randomUUID(),targets:p.targets,preview:{tabs:[{title:'old paper',origin:'https://example.test'}]}};
    assert.equal(p.operation,'close');h.native.closeTab('older-owned');h.native.failNextCatalog(10);
    return {kind:'aegis-browser-tabs',operation:'close',results:[{sourceId:'older-owned',status:'closed'}]};
  });
  const plan=await h.browser.prepareBrowserTabsClose(h.request,['older-owned'],'command-call');
  const result=await h.browser.closeBrowserTabs(h.request,plan,'command-call');
  assert.equal(result.results[0]!.status,'closed');
  assert.equal(h.native.requests.filter(p=>p.method==='context/tab-command'&&p.payload.operation==='close').length,1);
});
test('a confirmed original-source close retires local commands without erasing its receipt',async t=>{
  const h=await setup(t,p=>p.operation==='prepare-close'
    ?{challenge:randomUUID(),targets:p.targets,preview:{tabs:[{title:'source',origin:'https://example.test'}]}}
    :{kind:'aegis-browser-tabs',operation:'close',results:[{sourceId:'paper',status:'closed'}]},true);
  const prepared=await h.browser.prepareBrowserTabsClose(h.request,['paper'],'command-call');
  assert.equal((await h.browser.closeBrowserTabs(h.request,prepared,'command-call')).results[0]!.status,'closed');
  assert.equal(h.browser.browserTabCommandsAvailable(h.sid,h.rid),false);
});
test('download completion, required user action and failed starts stay distinct',()=>{
  const item={kind:'aegis-browser-download',sourceId:'paper',status:'in-progress',guid:randomUUID(),fileName:'a.pdf',mimeType:'application/pdf',receivedBytes:0,totalBytes:200};
  for(const status of ['in-progress','complete','requires-user','interrupted'])assert.equal(parseBrowserDownloadReceipt({...item,status},'paper').status,status);
  assert.equal(parseBrowserDownloadReceipt({kind:item.kind,sourceId:'paper',status:'not-started',interruptCode:20}).status,'not-started');
  assert.throws(()=>parseBrowserDownloadReceipt({...item,sourceId:'other'},'paper'));
  assert.throws(()=>parseBrowserDownloadReceipt({...item,fileName:'C:/private/file.pdf'}));
});

test('source closing retires mutation while the exact live request keeps shared metadata and GUID status',async t=>{
  for(const status of ['closed','close-requested'] as const)await t.test(status,async sub=>{
    const guid=randomUUID(),download={kind:'aegis-browser-download',sourceId:'paper',status:'complete',guid,fileName:'paper.pdf',mimeType:'application/pdf',receivedBytes:200,totalBytes:200};
    const h=await setup(sub,p=>{
      if(p.operation==='prepare-close')return {challenge:randomUUID(),targets:p.targets,preview:{tabs:[{title:'source',origin:'https://example.test'}]}};
      assert.equal(p.operation,'close');
      // Native's approved selection retains the selection epoch. Only its
      // producer catalog changes; the Node binding is never edited by the test.
      const context=[...h.native.contexts.values()][0]!;context.activeTabId='older-owned';
      if(status==='closed')h.native.closeTab('paper');
      return {kind:'aegis-browser-tabs',operation:'close',results:[{sourceId:'paper',status}]};
    },true,false,3,p=>{assert.equal(p.guid,guid);assert.equal('token'in p,false);return download;});
    await h.browser.prepare(h.request);
    const plan=await h.browser.prepareBrowserTabsClose(h.request,['paper'],'closing-source');
    assert.equal((await h.browser.closeBrowserTabs(h.request,plan,'closing-source')).results[0]!.status,status);
    assert.equal(h.browser.browserTabCommandsAvailable(h.sid,h.rid),false);
    const provider:BrowserContextProvider=h.browser;
    assert.equal(provider.browserTabInfoAvailable?.(h.sid,h.rid),true);
    if(status==='close-requested')h.native.closeTab('paper');
    assert.deepEqual((await h.browser.browserTabs(h.request)).map(tab=>tab.sourceId),['older-owned']);
    // Finish the catalog watch's own publication after the explicit read.
    // Its pending snapshot is intentionally withheld while that watch runs.
    await new Promise<void>(resolve=>setImmediate(resolve));
    assert.deepEqual(h.browser.browserTabsSnapshot(h.sid,h.rid)?.map(tab=>tab.sourceId),['older-owned']);
    assert.equal((await h.browser.browserDownloadStatus(h.request,guid)).status,'complete');
    assert.equal(h.native.requests.filter(p=>p.method==='context/download-status').length,1);
    assert.equal(h.native.requests.filter(p=>p.method==='context/tab-command'&&p.payload.operation==='download').length,0);
    await assert.rejects(h.browser.downloadBrowserTab(h.request,'older-owned'));
    await h.browser.endBrowserNavigation(h.sid,h.rid);
    assert.equal(provider.browserTabInfoAvailable?.(h.sid,h.rid),false);
    await assert.rejects(h.browser.browserTabs(h.request));
    await assert.rejects(h.browser.browserDownloadStatus(h.request,guid));
  });
});

test('request end while metadata is held cannot publish a late shared set',async t=>{
  const h=await setup(t,()=>{throw Error('no mutations');});await h.browser.prepare(h.request);
  const gate=h.native.pauseNextCatalog(),pending=h.browser.browserTabs(h.request);
  await gate.entered;await h.browser.endBrowserNavigation(h.sid,h.rid);gate.resume();
  await assert.rejects(pending);assert.equal(h.browser.browserTabsSnapshot(h.sid,h.rid),undefined);
});

test('v3 GUID reads recheck request lifetime after the Native reply and never borrow another GUID',async t=>{
  const entered=Promise.withResolvers<void>(),release=Promise.withResolvers<void>(),guid=randomUUID();
  const h=await setup(t,()=>{throw Error('status is read-only');},false,false,3,async()=>{
    entered.resolve();await release.promise;
    return {kind:'aegis-browser-download',sourceId:'paper',status:'complete',guid,fileName:'paper.pdf',mimeType:'application/pdf',receivedBytes:1,totalBytes:1};
  });t.after(()=>release.resolve());await h.browser.prepare(h.request);
  const pending=h.browser.browserDownloadStatus({...h.request,signal:new AbortController().signal},guid);
  await entered.promise;await h.browser.endBrowserNavigation(h.sid,h.rid);release.resolve();
  await assert.rejects(pending);
  assert.equal(h.native.requests.filter(p=>p.method==='context/tab-command').length,0);
});

test('close-requested is a strict request receipt and never silently becomes closed',()=>{
  const result=parseBrowserTabsCloseReceipt({kind:'aegis-browser-tabs',operation:'close',results:[{sourceId:'a',status:'close-requested'}]},['a']);
  assert.equal(result.results[0]!.status,'close-requested');
  assert.throws(()=>parseBrowserTabsCloseReceipt({kind:'aegis-browser-tabs',operation:'close',results:[{sourceId:'a',status:'closing-complete'}]},['a']));
});

test('legacy GUID status stays on the original leased route and checks the exact returned GUID',async t=>{
  const guid=randomUUID(),h=await setup(t,p=>{
    assert.equal(p.operation,'download-status');assert.equal(p.guid,guid);
    return {kind:'aegis-browser-download',sourceId:'paper',status:'complete',guid,fileName:'paper.pdf',mimeType:'application/pdf',receivedBytes:1,totalBytes:1};
  });
  assert.equal((await h.browser.browserDownloadStatus(h.request,guid)).guid,guid);
  assert.equal(h.native.requests.some(p=>p.method==='context/download-status'),false);
});

test('v3 GUID status cannot return a different download even from the same window',async t=>{
  const h=await setup(t,()=>{throw Error('not a mutation');},false,false,3,()=>({kind:'aegis-browser-download',sourceId:'paper',status:'complete',guid:randomUUID(),fileName:'other.pdf',mimeType:'application/pdf',receivedBytes:1,totalBytes:1}));
  await assert.rejects(h.browser.browserDownloadStatus(h.request,randomUUID()),{code:'protocol-error'});
});

test('metadata held across caller cancellation, origin loss, surface loss, context loss or user selection is not published',async t=>{
  for(const mode of ['caller','origin','surface','context','selection'] as const)await t.test(mode,async sub=>{
    const h=await setup(sub,()=>{throw Error('no mutations');});await h.browser.prepare(h.request);
    const caller=new AbortController(),gate=h.native.pauseNextCatalog();
    const pending=h.browser.browserTabs({...h.request,signal:caller.signal});
    const rejected=assert.rejects(pending);await gate.entered;
    if(mode==='caller')caller.abort();
    else if(mode==='origin')h.origin.abort();
    else if(mode==='surface')h.native.closeSurface(h.surface.id);
    else if(mode==='context')h.native.closeContext();
    else h.native.activate('older-owned');
    gate.resume();await rejected;
    if(mode!=='caller')assert.equal(h.browser.browserTabsSnapshot(h.sid,h.rid),undefined);
  });
});

test('metadata follows actual unsharing and never substitutes another session',async t=>{
  const h=await setup(t,()=>{throw Error('no mutations');});
  const current=await h.browser.state(h.surface.id);
  await h.browser.share(h.surface.id,h.sid,'older-owned',false,current.selectionKey!);
  assert.deepEqual((await h.browser.browserTabs(h.request)).map(tab=>tab.sourceId),['paper']);
  await assert.rejects(h.browser.browserTabs({...h.request,sessionId:'foreign-session' as SessionId}));
});
