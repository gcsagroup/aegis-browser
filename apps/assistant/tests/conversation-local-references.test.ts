import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {randomUUID} from 'node:crypto';
import {conversationNative} from './support/conversation-native.ts';
import type {BrowserContextPreparation} from '../src/host/browser-context.ts';
import {BrowserContextError,type BrowserContextRegistry} from '../src/browser/context.ts';

// Real adapter and framed transport; Native facts are controlled, not Chromium.
async function setup(t:TestContext,version=2,extra?:Parameters<typeof conversationNative>[0]){
  const text='LOCAL-SHARED-ARTICLE';
  const n=conversationNative({...extra,workspaceVersion:1,workspaceActionsVersion:1,workspaceControlVersion:1,workspaceCurrentSourceVersion:1,
    linkedReadSupported:true,linkedViewReadVersion:version,
    pageReply(){return {text,page:{contentVersion:'b'.repeat(64),totalBytes:text.length,scanTruncated:false,offset:0,endOffset:text.length,
      nextOffset:null,text,matchCount:0,matches:[],sections:[],nextSectionIndex:null,status:'complete'}};}});
  t.after(()=>n.native.close());
  const browser=n.native.browser;
  browser.configureSessions({async createSession(){throw Error('A tab must not create a chat in this test');},async verifySession(){}});
  n.native.addTab({tabId:'article-A',windowId:'origin',bindingSessionId:'chat-A',sharedSessionIds:['chat-A'],url:'https://example.test/article'});
  n.native.addTab({tabId:'current-B',windowId:'origin',bindingSessionId:'page-B',sharedSessionIds:[],activate:true,url:'https://example.test/current'});
  const surface=await n.native.open('local-reference-view','origin');await browser.state(surface.id);
  const view=await browser.selectConversationView(surface.id,'chat-A',(await browser.readConversationView(surface.id)).stamp);
  const request={sessionId:'chat-A',requestId:'local-reference-rid',signal:AbortSignal.timeout(5000)} as BrowserContextPreparation;
  const bind=()=>browser.bindConversationRequest(surface.id,request.sessionId,request.requestId,view.stamp,'local-reference-http',request.signal);
  const read=(sourceId='article-A',documentId='document-article-A')=>browser.read({...request,sourceId,documentId,query:{kind:'read',offset:0}});
  return {...n,browser,surface,view,request,bind,read,text};
}

test('a shared local article is discoverable and readable in A while the current B is unshared, without CU or prefetch',async t=>{
  const h=await setup(t);await h.bind();
  const prepared=await h.browser.prepare(h.request);
  assert.deepEqual(prepared.sources,[],'preparation must not prefetch a body');
  assert.deepEqual(prepared.linkedSources?.map(s=>s.id),['article-A'],'shared local metadata must reach the official reading scope');
  assert.equal(h.native.requests.some(r=>r.method==='context/reference-read'),false);
  assert.equal(h.browser.readAvailable(h.request),true);
  assert.equal((await h.read()).view.text,h.text);
  await assert.rejects(h.read('current-B','document-current-B'),'being the current tab is not a read permission');
  assert.equal(h.native.requests.filter(r=>r.method==='context/reference-read').length,1);
  assert.equal(h.browser.actionsAvailable(h.request),false);
  assert.equal(h.native.requests.some(r=>r.method.startsWith('context/action')),false);
  assert.equal((await h.browser.state(h.surface.id)).activeTabId,'current-B');
});

for(const change of ['withdraw','withdraw-regrant','document','close','view-ABA','end'] as const)
test(`local read verifies permission again after ${change}`,async t=>{
  const h=await setup(t);await h.bind();
  assert.equal((await h.read()).view.text,h.text,'the positive precondition must succeed before revocation');
  if(change==='withdraw'||change==='withdraw-regrant'){
    const state=await h.browser.state(h.surface.id),gesture={viewStamp:h.view.stamp,currentSourceKey:state.currentSourceKey!};
    await h.browser.share(h.surface.id,'chat-A','article-A',false,state.selectionKey!,undefined,undefined,gesture);
    if(change==='withdraw-regrant')await h.browser.share(h.surface.id,'chat-A','article-A',true,state.selectionKey!,undefined,undefined,gesture);
  }
  if(change==='document')h.native.navigate('article-A',{documentId:'new-document',url:'https://example.test/article'},'origin');
  if(change==='close')h.native.closeTab('article-A','origin');
  if(change==='view-ABA'){h.replace(h.surface.id,'chat-C');h.replace(h.surface.id,'chat-A');}
  if(change==='end')await h.browser.endBrowserNavigation(h.request.sessionId,h.request.requestId);
  await assert.rejects(h.read());
});

test('a late local body is refused after the selected conversation changes',async t=>{
  const h=await setup(t);await h.bind();assert.equal((await h.browser.prepare(h.request)).linkedSources?.length,1);
  const gate=h.native.pauseNextLinkedReadReply();t.after(gate.resume);
  const reading=h.read(),rejected=assert.rejects(reading);await gate.entered;
  h.replace(h.surface.id,'chat-C');gate.resume();await rejected;
});

for(const version of [1,4])test(`local reading is not inferred from reference protocol version ${version}`,async t=>{
  const h=await setup(t,version);await h.bind();
  assert.equal((await h.browser.prepare(h.request)).linkedSources,undefined);
  assert.equal(h.browser.readAvailable(h.request),false);await assert.rejects(h.read());
});

test('v3 keeps the original read after adding material without giving that RID the new page',async t=>{
  const h=await setup(t,3);await h.bind();
  await assert.doesNotReject(async()=>assert.equal((await h.read()).view.text,h.text),'the original A must really be readable');
  h.native.addTab({tabId:'late-A',windowId:'origin',bindingSessionId:'page-C',sharedSessionIds:[],url:'https://example.test/late'});
  const state=await h.browser.state(h.surface.id);
  await h.browser.share(h.surface.id,'chat-A','late-A',true,state.selectionKey!,undefined,undefined,
    {viewStamp:h.view.stamp,currentSourceKey:state.currentSourceKey!});
  await assert.doesNotReject(async()=>assert.equal((await h.read()).view.text,h.text),'unrelated addition must preserve A');
  await h.bind();
  assert.deepEqual((await h.browser.prepare(h.request)).linkedSources?.map(s=>s.id),['article-A']);
  await assert.rejects(h.read('late-A','document-late-A'));
  await h.browser.endBrowserNavigation('chat-A',h.request.requestId);
  const next={...h.request,requestId:'next-v3-reference-rid'} as BrowserContextPreparation;
  await h.browser.bindConversationRequest(h.surface.id,'chat-A',next.requestId,h.view.stamp,'next-v3-http',next.signal);
  assert.equal((await h.browser.prepare(next)).linkedSources?.length,2);
  assert.equal((await h.browser.read({...next,sourceId:'late-A',documentId:'document-late-A',query:{kind:'read',offset:0}})).view.text,h.text);
});

test('v2 combines local pins and a selected remote identity without shifting its proof',async t=>{
  const h=await setup(t);
  h.native.addTab({tabId:'remote-A',windowId:'remote',bindingSessionId:'page-C',sharedSessionIds:['chat-A'],url:'https://example.test/remote'});
  const target=await h.native.open('remote-reference-view','remote');await h.browser.state(target.id);
  const [choice]=await h.browser.linkedReadChoices(h.surface.id,'chat-A',undefined,h.request.signal,h.view.stamp);
  assert.ok(choice);const {title:_title,...selection}=choice;
  await h.browser.bindConversationRequest(h.surface.id,'chat-A',h.request.requestId,h.view.stamp,'local-reference-http',h.request.signal,undefined,[selection]);
  assert.deepEqual((await h.browser.prepare(h.request)).linkedSources?.map(s=>s.id),['article-A','remote-A']);
  assert.equal((await h.read('remote-A','document-remote-A')).view.text,h.text);
});

test('ten local pins including an unreadable page do not double-count readable references',async t=>{
  const h=await setup(t);
  for(let i=0;i<9;i++)h.native.addTab({tabId:'additional-'+i,windowId:'origin',bindingSessionId:'chat-A',sharedSessionIds:['chat-A'],
    documentId:i===8?null:'extra-doc-'+i,url:i===8?'about:blank':'https://example.test/'+i});
  await h.browser.state(h.surface.id);await h.bind();
  assert.equal((await h.browser.prepare(h.request)).linkedSources?.length,9);
  assert.equal((await h.read()).view.text,h.text);
});

test('reusing a RID cannot expand its frozen local set; the next request can read newly shared material',async t=>{
  const h=await setup(t);await h.bind();
  assert.equal((await h.browser.prepare(h.request)).linkedSources?.length,1);
  h.native.addTab({tabId:'late-A',windowId:'origin',bindingSessionId:'chat-A',sharedSessionIds:['chat-A'],url:'https://example.test/late'});
  await h.browser.state(h.surface.id);
  await assert.rejects(h.bind(),'the earlier proof cannot become a broader one');
  await assert.rejects(h.read('late-A','document-late-A'));
  await h.browser.endBrowserNavigation('chat-A',h.request.requestId);
  const next={...h.request,requestId:'next-local-reference-rid'} as BrowserContextPreparation;
  await h.browser.bindConversationRequest(h.surface.id,'chat-A',next.requestId,h.view.stamp,'next-http-view',next.signal);
  assert.equal((await h.browser.prepare(next)).linkedSources?.length,2);
  assert.equal((await h.browser.read({...next,sourceId:'late-A',documentId:'document-late-A',query:{kind:'read',offset:0}})).view.text,h.text);
});

for(const change of ['withdraw','withdraw-regrant','document','close','view-ABA','end'] as const)
test(`v3 refuses original reference after ${change} and the next request remains usable`,async t=>{
  const h=await setup(t,3);await h.bind();assert.equal((await h.read()).view.text,h.text);
  if(change==='withdraw'||change==='withdraw-regrant'){
    const state=await h.browser.state(h.surface.id),gesture={viewStamp:h.view.stamp,currentSourceKey:state.currentSourceKey!};
    await h.browser.share(h.surface.id,'chat-A','article-A',false,state.selectionKey!,undefined,undefined,gesture);
    if(change==='withdraw-regrant')await h.browser.share(h.surface.id,'chat-A','article-A',true,state.selectionKey!,undefined,undefined,gesture);
  }
  if(change==='document')h.native.navigate('article-A',{documentId:'new-document',url:'https://example.test/article'},'origin');
  if(change==='close')h.native.closeTab('article-A','origin');
  if(change==='view-ABA'){h.replace(h.surface.id,'chat-C');h.replace(h.surface.id,'chat-A');}
  if(change==='end')await h.browser.endBrowserNavigation('chat-A',h.request.requestId);
  await assert.rejects(h.read());
  const state=await h.browser.state(h.surface.id);
  if(change==='close')h.native.addTab({tabId:'replacement-A',windowId:'origin',bindingSessionId:'page-C',sharedSessionIds:['chat-A'],url:'https://example.test/replacement'});
  if(change==='withdraw')await h.browser.share(h.surface.id,'chat-A','article-A',true,state.selectionKey!,undefined,undefined,
    {viewStamp:(await h.browser.readConversationView(h.surface.id)).stamp,currentSourceKey:state.currentSourceKey!});
  await h.browser.state(h.surface.id);
  const next={...h.request,requestId:'recovery-'+change};
  const view=await h.browser.readConversationView(h.surface.id);
  await h.browser.bindConversationRequest(h.surface.id,'chat-A',next.requestId,view.stamp,'recovery-http-'+change,next.signal);
  const id=change==='close'?'replacement-A':'article-A',doc=change==='document'?'new-document':'document-'+id;
  assert.equal((await h.browser.read({...next,sourceId:id,documentId:doc,query:{kind:'read',offset:0}})).view.text,h.text);
});

for(const version of [2,3])test(`pending local read during an unrelated manual addition uses exactly v${version} semantics`,async t=>{
  const h=await setup(t,version);await h.bind();
  const gate=h.native.pauseNextLinkedReadReply();t.after(gate.resume);
  const reading=h.read();const outcome=reading.then(value=>({value}),error=>({error}));await gate.entered;
  h.native.addTab({tabId:'late-B',windowId:'origin',bindingSessionId:'page-C',sharedSessionIds:[],url:'https://example.test/late-b'});
  const state=await h.browser.state(h.surface.id);
  await h.browser.share(h.surface.id,'chat-A','late-B',true,state.selectionKey!,undefined,undefined,
    {viewStamp:h.view.stamp,currentSourceKey:state.currentSourceKey!});
  gate.resume();const result=await outcome;
  if(version===3){assert.ok('value' in result);assert.equal(result.value.view.text,h.text);}
  else assert.ok('error' in result,'v2 still fails closed when its collection changes');
});

test('v3 local withdrawal cancels an admitted body before the Native pins ACK arrives',async t=>{
  const h=await setup(t,3);await h.bind();
  const body=h.native.pauseNextLinkedReadReply();t.after(body.resume);
  const reading=h.read(),rejected=assert.rejects(reading,error=>error instanceof BrowserContextError&&error.code==='source-changed');
  await body.entered;
  const state=await h.browser.state(h.surface.id),pin=h.native.pauseNextShare();t.after(pin.resume);
  const sharing=h.browser.share(h.surface.id,'chat-A','article-A',false,state.selectionKey!,undefined,undefined,
    {viewStamp:h.view.stamp,currentSourceKey:state.currentSourceKey!});
  await pin.entered;
  // Both Native gates remain held. Timeout/late body cannot satisfy this check.
  await rejected;
  pin.resume();await sharing;body.resume();
  await assert.rejects(h.read());
});

test('v3 parallel scope replies cannot overwrite the frozen proof or broaden the RID',async t=>{
  const h=await setup(t,3);await h.bind();
  const bindings=Reflect.get(h.browser,'bindings') as Map<string,{linkedProof:unknown}>;
  const binding=bindings.get(h.request.requestId)!,baseline=JSON.stringify(binding.linkedProof);
  const gate=h.native.pauseNextReferenceScopeReply();t.after(gate.resume);
  const first=h.read();await gate.entered;
  h.native.addTab({tabId:'late-B',windowId:'origin',bindingSessionId:'chat-A',sharedSessionIds:['chat-A'],url:'https://example.test/late-b'});
  await h.browser.state(h.surface.id);
  assert.equal((await h.read()).view.text,h.text);
  gate.resume();assert.equal((await first).view.text,h.text);
  assert.equal(bindings.get(h.request.requestId),binding);
  assert.equal(JSON.stringify(binding.linkedProof),baseline);
  await assert.rejects(h.read('late-B','document-late-B'));
});

test('v3 original mixed ten-source budget survives unrelated local growth without admitting an eleventh source',async t=>{
  const h=await setup(t,3);
  for(let i=0;i<7;i++)h.native.addTab({tabId:'local-'+i,windowId:'origin',bindingSessionId:'chat-A',sharedSessionIds:['chat-A'],url:'https://example.test/local-'+i});
  for(let i=0;i<2;i++)h.native.addTab({tabId:'remote-'+i,windowId:'remote',bindingSessionId:'page-C',sharedSessionIds:['chat-A'],url:'https://example.test/remote-'+i});
  const remote=await h.native.open('mixed-remote','remote');await h.browser.state(remote.id);
  const choices=await h.browser.linkedReadChoices(h.surface.id,'chat-A',undefined,h.request.signal,h.view.stamp);
  assert.equal(choices.length,2);
  const selected=choices.map(({title:_title,...choice})=>choice);
  await h.browser.bindConversationRequest(h.surface.id,'chat-A',h.request.requestId,h.view.stamp,'mixed-http',h.request.signal,undefined,selected);
  assert.equal((await h.browser.prepare(h.request)).linkedSources?.length,10);
  h.native.addTab({tabId:'eleventh',windowId:'origin',bindingSessionId:'chat-A',sharedSessionIds:['chat-A'],url:'https://example.test/eleventh'});
  await h.browser.state(h.surface.id);
  assert.equal((await h.read()).view.text,h.text);
  assert.equal((await h.read('remote-1','document-remote-1')).view.text,h.text);
  await assert.rejects(h.read('eleventh','document-eleventh'));
  assert.equal((await h.browser.prepare(h.request)).linkedSources?.length,10);
});

test('v3 projection loss remains fail-closed for the old RID and recovers on the next request',async t=>{
  let native:ReturnType<typeof conversationNative>['native']|undefined,retiredVersion:number|undefined,failed=false;
  const h=await setup(t,3,{quoteSharingVersion:1,catalogReply(_payload,fact){
    if(!failed&&native&&retiredVersion!==undefined&&native.requests.filter(row=>row.method==='context/pins'
      &&row.payload.sharingIntent?.kind==='manual'&&row.payload.sharingIntent.version===retiredVersion).length>=2){
      failed=true;throw Error('timeout');
    }
    return fact;
  }});native=h.native;await h.bind();assert.equal((await h.read()).view.text,h.text);
  native.addTab({tabId:'unrelated-C',windowId:'origin',bindingSessionId:'chat-A',sharedSessionIds:['chat-A'],url:'https://example.test/c'});
  const state=await h.browser.state(h.surface.id);
  assert.equal((await h.read()).view.text,h.text);
  native.failNextPinsAck(()=>{
    const context=native!.contexts.get('origin')!;
    assert.deepEqual(context.grants.get('chat-A')!.tabIds,['article-A']);
    retiredVersion=context.manualVersions.get('chat-A')!;
    context.manualVersions.set('chat-A',retiredVersion+1);
  });
  await assert.rejects(h.browser.share(h.surface.id,'chat-A','unrelated-C',false,state.selectionKey!,undefined,undefined,
    {viewStamp:h.view.stamp,currentSourceKey:state.currentSourceKey!}),/timeout/);
  // Enter A so the source maintenance path actually reconciles its pending
  // manual write; just refreshing unrelated current B does not do so.
  native.activate('article-A','origin');
  await h.browser.state(h.surface.id);assert.equal(failed,true,'a real post-retirement catalog interruption must occur: '+JSON.stringify({retiredVersion,
    requests:native.requests.filter(row=>['context/catalog','context/pins'].includes(row.method)).map(row=>({method:row.method,intent:row.payload.sharingIntent}))}));
  await assert.rejects(h.read(),'temporary loss of the local authorization projection cannot revive an old identity');
  const next={...h.request,requestId:'after-projection-recovery'};
  await h.browser.bindConversationRequest(h.surface.id,'chat-A',next.requestId,h.view.stamp,'after-projection-http',next.signal);
  assert.equal((await h.browser.read({...next,sourceId:'article-A',documentId:'document-article-A',query:{kind:'read',offset:0}})).view.text,h.text);
  await assert.rejects(h.browser.read({...next,sourceId:'unrelated-C',documentId:'document-unrelated-C',query:{kind:'read',offset:0}}));
});

for(const owner of ['native-coalesced','local-unacknowledged'] as const)
test(`v3 separately detects ${owner} withdrawal and regrant without the other layer hiding it`,async t=>{
  const h=await setup(t,3);await h.bind();assert.equal((await h.read()).view.text,h.text);
  const binding=(Reflect.get(h.browser,'bindings') as Map<string,{context:{service:{registry:BrowserContextRegistry}}}>).get(h.request.requestId)!;
  const registry=binding.context.service.registry,document=registry.sharedPages('chat-A')[0]!;
  const local=registry.referenceIdentity('chat-A',document);assert.ok(local);
  const grant=h.native.contexts.get('origin')!.grants.get('chat-A')!;
  const generation=grant.referenceStamps.get('article-A'),revision=grant.revision;assert.ok(generation);
  if(owner==='native-coalesced'){
    // Controlled Native authority performs both writes before delivering one
    // final catalog notice. Actual Native edge rotation has separate tests.
    grant.tabIds=[];grant.referenceStamps.delete('article-A');++grant.revision;
    grant.tabIds=['article-A'];grant.referenceStamps.set('article-A',randomUUID());++grant.revision;
    h.native.emitChanged();await h.browser.state(h.surface.id);
    assert.equal(registry.referenceIdentity('chat-A',document),local,'Node never observed the intermediate removal');
  }else{
    registry.unshareTab('chat-A','article-A');registry.shareTabs('chat-A',['article-A']);
    assert.notEqual(registry.referenceIdentity('chat-A',document),local);
    assert.equal(grant.referenceStamps.get('article-A'),generation,'Native has not applied the withdrawal');
    assert.equal(grant.revision,revision);
  }
  await assert.rejects(h.read(),error=>!!error&&typeof error==='object'&&'code' in error&&
    error.code===(owner==='native-coalesced'?'stale-document':'not-shared'));
  const next={...h.request,requestId:'independent-recovery-'+owner};
  await h.browser.bindConversationRequest(h.surface.id,'chat-A',next.requestId,h.view.stamp,'independent-http-'+owner,next.signal);
  assert.equal((await h.browser.read({...next,sourceId:'article-A',documentId:'document-article-A',query:{kind:'read',offset:0}})).view.text,h.text);
});

for(const version of [2,3])for(const change of ['withdraw','withdraw-regrant','document','close'] as const)
test(`v${version} reading A after unrelated frozen B ${change} keeps its negotiated boundary`,async t=>{
  const h=await setup(t,version);
  h.native.addTab({tabId:'article-B',windowId:'origin',bindingSessionId:'chat-A',sharedSessionIds:['chat-A'],url:'https://example.test/b'});
  await h.browser.state(h.surface.id);await h.bind();
  assert.equal((await h.read()).view.text,h.text);
  assert.equal((await h.read('article-B','document-article-B')).view.text,h.text);
  const binding=(Reflect.get(h.browser,'bindings') as Map<string,{linkedProof:unknown}>).get(h.request.requestId)!;
  const baseline=JSON.stringify(binding.linkedProof);
  if(change==='withdraw'||change==='withdraw-regrant'){
    const state=await h.browser.state(h.surface.id),gesture={viewStamp:h.view.stamp,currentSourceKey:state.currentSourceKey!};
    await h.browser.share(h.surface.id,'chat-A','article-B',false,state.selectionKey!,undefined,undefined,gesture);
    if(change==='withdraw-regrant')await h.browser.share(h.surface.id,'chat-A','article-B',true,state.selectionKey!,undefined,undefined,gesture);
  }
  if(change==='document')h.native.navigate('article-B',{documentId:'replacement-B',url:'https://example.test/b'},'origin');
  if(change==='close')h.native.closeTab('article-B','origin');
  if(version===2){await assert.rejects(h.read(),'legacy collection semantics must remain strict');return;}
  assert.equal((await h.read()).view.text,h.text,'unrelated B must not poison an actual A body read');
  await assert.rejects(h.read('article-B','document-article-B'),'old B cannot be renewed by a fresh proof');
  assert.equal((await h.read()).view.text,h.text,'a rejected target must not poison the same request');
  await h.bind();
  const before=h.native.requests.filter(r=>r.method==='context/reference-read').length;
  assert.deepEqual((await h.browser.prepare(h.request)).linkedSources?.map(s=>s.id),['article-A','article-B'],
    'preparation retains historical frozen metadata rather than refreshing membership');
  assert.equal(h.native.requests.filter(r=>r.method==='context/reference-read').length,before,'metadata is not a body prefetch');
  assert.equal(JSON.stringify(binding.linkedProof),baseline,'fresh target proofs never replace the original baseline');
});

test('v3 pending A body survives withdrawal of unrelated frozen B',async t=>{
  const h=await setup(t,3);
  h.native.addTab({tabId:'article-B',windowId:'origin',bindingSessionId:'chat-A',sharedSessionIds:['chat-A'],url:'https://example.test/b'});
  await h.browser.state(h.surface.id);await h.bind();
  const gate=h.native.pauseNextLinkedReadReply();t.after(gate.resume);
  const reading=h.read().then(value=>({value}),error=>({error}));await gate.entered;
  const state=await h.browser.state(h.surface.id);
  await h.browser.share(h.surface.id,'chat-A','article-B',false,state.selectionKey!,undefined,undefined,
    {viewStamp:h.view.stamp,currentSourceKey:state.currentSourceKey!});
  gate.resume();const result=await reading;
  assert.ok('value' in result,'unrelated revocation cannot discard an admitted A body');
  assert.equal(result.value.view.text,h.text);
  await assert.rejects(h.read('article-B','document-article-B'));
});

test('v3 closing an unrelated frozen remote window does not poison a local source',async t=>{
  const h=await setup(t,3);
  h.native.addTab({tabId:'remote-B',windowId:'remote',bindingSessionId:'page-C',sharedSessionIds:['chat-A'],url:'https://example.test/remote'});
  const remote=await h.native.open('isolated-remote-view','remote');await h.browser.state(remote.id);
  const [choice]=await h.browser.linkedReadChoices(h.surface.id,'chat-A',undefined,h.request.signal,h.view.stamp);
  assert.ok(choice);const {title:_title,...selected}=choice;
  await h.browser.bindConversationRequest(h.surface.id,'chat-A',h.request.requestId,h.view.stamp,'local-reference-http',h.request.signal,undefined,[selected]);
  assert.equal((await h.read('remote-B','document-remote-B')).view.text,h.text);
  h.native.closeContext('remote');
  assert.equal((await h.read()).view.text,h.text);
  await assert.rejects(h.read('remote-B','document-remote-B'));
  assert.equal((await h.browser.prepare(h.request)).linkedSources?.length,2);
});

for(const change of ['view-ABA','surface','end'] as const)
test(`v3 frozen metadata is not available after owner ${change}`,async t=>{
  const h=await setup(t,3);await h.bind();assert.equal((await h.browser.prepare(h.request)).linkedSources?.length,1);
  if(change==='view-ABA'){h.replace(h.surface.id,'chat-C');h.replace(h.surface.id,'chat-A');}
  if(change==='surface')h.native.closeSurface(h.surface.id);
  if(change==='end')await h.browser.endBrowserNavigation('chat-A',h.request.requestId);
  if(change!=='view-ABA')assert.equal(h.browser.readAvailable(h.request),false,'availability is a boolean after owner loss');
  await assert.rejects(h.browser.prepare(h.request));
  await assert.rejects(h.read());
});

test('v3 cannot expose metadata or a body before the original full admission finishes',async t=>{
  let native:ReturnType<typeof conversationNative>['native'];
  let gate:ReturnType<typeof native.pauseNextReferenceScopeReply>;
  const armed=Promise.withResolvers<void>();
  const h=await setup(t,3,{bindReply(reply){if(!gate){gate=native.pauseNextReferenceScopeReply();armed.resolve();}return reply;}});
  native=h.native;
  native.addTab({tabId:'article-B',windowId:'origin',bindingSessionId:'chat-A',sharedSessionIds:['chat-A'],url:'https://example.test/b'});
  await h.browser.state(h.surface.id);
  const admitting=h.bind().then(()=>({ok:true}),()=>({ok:false}));
  await armed.promise;await gate!.entered;t.after(gate!.resume);
  const owner=(Reflect.get(h.browser,'bindings') as Map<string,{prepared:boolean}>).get(h.request.requestId);
  assert.ok(owner);assert.equal(owner.prepared,false,'gate must be after publication but before successful admission');
  const state=await h.browser.state(h.surface.id);
  await h.browser.share(h.surface.id,'chat-A','article-B',false,state.selectionKey!,undefined,undefined,
    {viewStamp:h.view.stamp,currentSourceKey:state.currentSourceKey!});
  const available=h.browser.readAvailable(h.request);
  const metadataDelivered=await h.browser.prepare(h.request).then(()=>true,()=>false);
  const bodyDelivered=await h.read().then(()=>true,()=>false);
  assert.deepEqual({available,metadataDelivered,bodyDelivered},{available:false,metadataDelivered:false,bodyDelivered:false},
    'metadata and actual A body must not bypass initial full admission');
  assert.equal(h.native.requests.filter(r=>r.method==='context/reference-read').length,0);
  gate!.resume();assert.deepEqual(await admitting,{ok:false},'the changed initial full proof must fail');
  const next={...h.request,requestId:'after-initial-admission-rejection'};
  await h.browser.bindConversationRequest(h.surface.id,'chat-A',next.requestId,h.view.stamp,'after-initial-admission-http',next.signal);
  assert.equal((await h.browser.read({...next,sourceId:'article-A',documentId:'document-article-A',query:{kind:'read',offset:0}})).view.text,h.text);
});
