import assert from 'node:assert/strict';
import {test} from 'node:test';
import {conversationNative} from './support/conversation-native.ts';

async function setup(t: {after(fn: () => Promise<void>): void}) {
  const n=conversationNative({workspaceVersion:1,workspaceActionsVersion:1,workspaceControlVersion:1,workspaceCurrentSourceVersion:1,
    captureReply(method,p){
      if(method==='context/capture-begin') {assert.equal(p.sessionId,'page-B');assert.equal(p.document.tabId,'B');return {captureId:'picker-B'};}
      if(method==='context/capture-status') return {captureId:'picker-B',state:'pending',finished:false,removedRegionIds:[],regions:[]};
      if(method==='context/capture-release') return {released:true,removedRegionIds:[]};
      throw Error('Unexpected '+method);
    }});
  t.after(()=>n.native.close());
  n.native.browser.configureSessions({async createSession(){return 'chat-A';},async verifySession(){}});
  n.native.addTab({tabId:'A',url:'https://example.test/a',documentId:'doc-A',bindingSessionId:'chat-A',sharedSessionIds:['chat-A'],activate:true});
  n.native.addTab({tabId:'B',url:'https://example.test/b',documentId:'doc-B',bindingSessionId:'page-B',sharedSessionIds:[],activate:false});
  const surface=await n.native.open('view');
  await n.native.browser.state(surface.id);
  const view=await n.native.browser.selectConversationView(surface.id,'chat-A',(await n.native.browser.readConversationView(surface.id)).stamp);
  n.native.activate('B');
  const state=await n.native.browser.state(surface.id);
  const gesture={viewStamp:view.stamp,currentSourceKey:state.currentSourceKey!};
  return {...n,browser:n.native.browser,surface,state,view,gesture};
}

test('switching the physical page keeps the selected conversation materials without relabeling its source',async t=>{
  const h=await setup(t);
  assert.equal(h.state.sessionId,'page-B');
  assert.equal(h.state.activeTabId,'B');
  assert.deepEqual(h.state.sharedTabs.map(t=>t.tabId),['A']);
  assert.equal(h.state.enabled,false);
});

test('a screenshot picker uses the current page source and keeps the draft conversation independent',async t=>{
  const h=await setup(t);
  const picker=await h.browser.beginRegions(h.surface.id,'chat-A',h.state.selectionKey!,2,undefined,h.gesture);
  try {assert.equal(picker.sessionId,'chat-A');assert.equal((await picker.status()).state,'pending');}
  finally {await picker.dispose();}
});

test('references can be changed from a different current page without moving its chat or granting CU',async t=>{
  const h=await setup(t), key=h.state.selectionKey!;
  const added=await h.browser.share(h.surface.id,'chat-A','B',true,key,undefined,undefined,h.gesture);
  assert.deepEqual(added.sharedTabs.map(p=>p.tabId),['A','B']);
  assert.equal(added.sessionId,'page-B');
  const removed=await h.browser.share(h.surface.id,'chat-A','A',false,key,undefined,undefined,h.gesture);
  assert.deepEqual(removed.sharedTabs.map(p=>p.tabId),['B']);
  assert.equal((await h.browser.readConversationView(h.surface.id)).sessionId,'chat-A');
  assert.equal(h.native.requests.some(r=>['context/action','context/read','context/navigation-bind'].includes(r.method)),false);
});

for(const invalid of ['missing','view','source','foreign-chat','return-to-chat','same-url-new-document','different-tab','closed-surface'] as const)
  test(`stale or foreign capture/share admission is refused: ${invalid}`,async t=>{
    const h=await setup(t), gesture={...h.gesture};
    let sid='chat-A';
    if(invalid==='view')gesture.viewStamp='00000000-0000-0000-0000-000000000000';
    if(invalid==='source')gesture.currentSourceKey='unrelated-source';
    if(invalid==='foreign-chat')sid='page-B';
    if(invalid==='return-to-chat'){h.replace(h.surface.id,'chat-C');h.replace(h.surface.id,'chat-A');}
    if(invalid==='same-url-new-document')h.native.navigate('B',{documentId:'new-doc',url:'https://example.test/b'});
    if(invalid==='different-tab')h.native.activate('A');
    if(invalid==='closed-surface')h.native.closeSurface(h.surface.id);
    const proof=invalid==='missing'?undefined:gesture;
    await assert.rejects(h.browser.beginRegions(h.surface.id,sid,h.state.selectionKey!,2,undefined,proof));
    await assert.rejects(h.browser.share(h.surface.id,sid,'B',true,h.state.selectionKey!,undefined,undefined,proof));
    assert.equal(h.native.requests.some(r=>r.method==='context/capture-begin'),false);
  });

for(const change of ['view','return-to-view','document','tab','cancel'] as const)
  test(`an existing picker cannot deliver late images after ${change}`,async t=>{
    const h=await setup(t), picker=await h.browser.beginRegions(h.surface.id,'chat-A',h.state.selectionKey!,2,undefined,h.gesture);
    try {
      if(change==='view')h.replace(h.surface.id,'chat-C');
      if(change==='return-to-view'){h.replace(h.surface.id,'chat-C');h.replace(h.surface.id,'chat-A');}
      if(change==='document')h.native.navigate('B',{documentId:'replacement',url:'https://example.test/b'});
      if(change==='tab')h.native.activate('A');
      if(change==='cancel')await picker.dispose();
      await assert.rejects(picker.status());
      await assert.rejects(picker.read('late-region'));
      assert.equal(h.native.requests.some(r=>r.method==='context/capture-read'),false);
    } finally {await picker.dispose();}
    const release=h.native.requests.filter(r=>r.method==='context/capture-release');
    assert.equal(release.length,1);assert.equal(release[0]?.payload.sessionId,'page-B');
  });

test('ten references persist while an eleventh current-page candidate remains separately available',async t=>{
  const h=await setup(t);
  for(let i=1;i<=9;i++)h.native.addTab({tabId:`ref-${i}`,bindingSessionId:'chat-A',sharedSessionIds:['chat-A'],url:`https://example.test/ref-${i}`,activate:false});
  const full=await h.browser.state(h.surface.id);
  assert.equal(full.sharedTabs.length,10);assert.equal(full.activeTabId,'B');assert.equal(full.enabled,false);
  const before=h.native.requests.filter(r=>r.method==='context/pins').length;
  const again=await h.browser.state(h.surface.id);
  assert.equal(again.sharedTabs.length,10);
  assert.equal(h.native.requests.filter(r=>r.method==='context/pins').length,before,'projection adds no permission writes');
  await assert.rejects(h.browser.share(h.surface.id,'chat-A','B',true,full.selectionKey!,undefined,undefined,h.gesture));
  assert.equal((await h.browser.state(h.surface.id)).sharedTabs.length,10);
  const picker=await h.browser.beginRegions(h.surface.id,'chat-A',full.selectionKey!,2,undefined,h.gesture);
  await picker.dispose();
});
