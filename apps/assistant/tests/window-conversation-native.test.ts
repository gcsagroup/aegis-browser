import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {setImmediate} from 'node:timers/promises';
import {conversationNative} from './support/conversation-native.ts';
import {parseBrowserSurfaceState} from '../src/client/browser-context.ts';

function fixture(t:TestContext, catalogReply?:NonNullable<Parameters<typeof conversationNative>[0]>['catalogReply']) {
  const h=conversationNative({conversationLifecycleVersion:1,workspaceVersion:1,workspaceCurrentSourceVersion:1,
    workspaceActionsVersion:1,workspaceControlVersion:1,catalogReply});
  t.after(()=>h.native.close());
  const candidates:(string|undefined)[]=[],sessions=new Set(['page-B','chat-Z']);
  let gate:{entered:ReturnType<typeof Promise.withResolvers<void>>;release:ReturnType<typeof Promise.withResolvers<void>>}|undefined;
  h.native.browser.configureSessions({
    async createSession(candidate){candidates.push(candidate);const waiting=gate;
      if(waiting){gate=undefined;waiting.entered.resolve();await waiting.release.promise;}
      const sid=`actual-${candidates.length}`;sessions.add(sid);return sid;},
    async verifySession(sid){if(!sessions.has(sid))throw Error('controlled missing session');},
  });
  return{...h,candidates,sessions,gate(){const entered=Promise.withResolvers<void>(),release=Promise.withResolvers<void>();
    gate={entered,release};t.after(()=>release.resolve());return{entered:entered.promise,resume:()=>release.resolve()};},
    seeds:()=>h.native.requests.filter(row=>row.method==='context/conversation-view'&&row.payload.operation==='seed')};
}

test('two actual framed Surfaces initialize one official chat and ordinary tabs never mint another',async t=>{
  const h=fixture(t), a=await h.native.open('window-first'), b=await h.native.open('window-second'), gate=h.gate();
  const first=h.native.browser.state(a.id);await gate.entered;
  const second=h.native.browser.state(b.id);h.native.addTab({tabId:'user-C',activate:true});gate.resume();
  const [one,two]=await Promise.all([first,second]);
  assert.equal(one.materialView?.sessionId,'actual-1');assert.equal(two.materialView?.sessionId,'actual-1');
  assert.notEqual(one.materialView!.stamp,two.materialView!.stamp,'stamps belong to Surfaces');
  assert.equal(h.candidates.length,1);assert.equal(h.seeds().length,1);
  assert.match(h.candidates[0]!,/^session-/);
  assert.equal(h.seeds()[0]!.payload.currentSource.sourceId,a.tabId,'the source is frozen before create');
  assert.deepEqual(two.sharedTabs,[],'late C must not replace the original seed');
  h.native.activate(a.tabId);await h.native.browser.state(b.id);
  h.native.activate('user-C');await h.native.browser.state(a.id);
  assert.equal(h.candidates.length,1);assert.equal(h.seeds().length,1);
});

test('a new chat seeds only the captured current page while old chat membership and physical binding survive',async t=>{
  const h=fixture(t), a=await h.native.open('new-chat');
  const old=await h.native.browser.state(a.id);assert.equal(old.sessionId,'actual-1');
  assert.deepEqual(old.sharedTabs.map(tab=>tab.tabId),[a.tabId]);
  h.native.addTab({tabId:'other-C',activate:true,bindingSessionId:'page-B'});
  const before=await h.native.browser.state(a.id), oldGrant=structuredClone([...h.native.contexts.values()][0]!.grants.get('actual-1'));
  const next=await h.native.browser.createWindowConversation(a.id,before.materialView!.stamp,before.currentSourceKey!);
  assert.equal(next.materialView?.sessionId,'actual-2');assert.equal(next.sessionId,'page-B');
  assert.deepEqual(next.sharedTabs.map(tab=>tab.tabId),['other-C']);
  assert.deepEqual([...h.native.contexts.values()][0]!.grants.get('actual-1'),oldGrant);
  assert.equal(h.candidates.length,2);assert.equal(h.seeds().length,2);
  await h.native.browser.selectConversationView(a.id,'actual-1',next.materialView!.stamp);
  const history=await h.native.browser.state(a.id);
  assert.deepEqual(history.sharedTabs.map(tab=>tab.tabId),[a.tabId]);
  assert.equal(history.sessionId,'page-B');
  await assert.rejects(h.native.browser.bindPrompt(a.id,'page-B','source-prompt',history.selectionKey!),{code:'scope-mismatch'});
  assert.equal(h.native.requests.some(row=>row.method==='context/navigation-bind'),false,'source CID cannot admit modern prompts');
});

test('empty-window restore and an orphan source keep distinct official scopes',async t=>{
  const h=fixture(t);h.native.addTab({tabId:'restore',bindingSessionId:'page-B',creation:{kind:'existing',userInitiated:null}});
  const a=await h.native.open('restore-window');const restored=await h.native.browser.state(a.id);
  assert.equal(restored.materialView?.sessionId,'page-B');assert.equal(h.candidates.length,0);assert.equal(h.seeds().length,0);
  h.native.addTab({tabId:'orphan',bindingSessionId:'missing-journal',activate:true});
  const usable=await h.native.browser.state(a.id);
  assert.equal(usable.materialView?.sessionId,'page-B');assert.equal(usable.sessionId,null);
  assert.equal(usable.currentSourceKey,null);assert.equal(h.candidates.length,0);
  assert.equal(parseBrowserSurfaceState(usable).conversationLifecycleVersion,1);
  assert.throws(()=>parseBrowserSurfaceState({...usable,conversationLifecycleVersion:2}));
  assert.throws(()=>parseBrowserSurfaceState({...usable,materialView:undefined}));
});

test('a detached Surface waiter has no late seed and its replacement reuses the official result',async t=>{
  const h=fixture(t), a=await h.native.open('departing'), gate=h.gate(), caller=new AbortController();
  const pending=h.native.browser.state(a.id,caller.signal), rejected=assert.rejects(pending,/caller left/);
  await gate.entered;caller.abort(Error('caller left'));await rejected;h.native.closeSurface(a.id);
  h.native.addTab({tabId:'late-C',activate:true});gate.resume();await setImmediate();assert.equal(h.seeds().length,0);
  const b=await h.native.open('replacement');const state=await h.native.browser.state(b.id);
  assert.equal(state.materialView?.sessionId,'actual-1');assert.equal(h.candidates.length,1);
  assert.equal(h.seeds()[0]!.payload.currentSource.sourceId,a.tabId);assert.deepEqual(state.sharedTabs,[]);
});

test('a stale explicit new-chat intent cannot create or retarget after another selection',async t=>{
  const h=fixture(t), a=await h.native.open('stale-fresh');const state=await h.native.browser.state(a.id);
  h.replace(a.id,'chat-Z');
  await assert.rejects(h.native.browser.createWindowConversation(a.id,state.materialView!.stamp,state.currentSourceKey!),{code:'stale-document'});
  assert.equal(h.candidates.length,1);assert.equal(h.seeds().length,1);assert.equal(h.fact(a.id).sessionId,'chat-Z');
});

test('cancel after a committed seed ACK cannot replay or unshare it on the next state',async t=>{
  const h=fixture(t), a=await h.native.open('late-seed-reply'), gate=h.native.pauseNextConversationViewReply();
  t.after(()=>gate.resume());const caller=new AbortController();
  const pending=h.native.browser.state(a.id,caller.signal), rejected=assert.rejects(pending,/left after commit/);
  await gate.entered;caller.abort(Error('left after commit'));await rejected;
  assert.equal(h.fact(a.id).sessionId,'actual-1');gate.resume();
  const state=await h.native.browser.state(a.id);
  assert.equal(state.materialView?.sessionId,'actual-1');assert.deepEqual(state.sharedTabs.map(row=>row.tabId),[a.tabId]);
  assert.equal(h.candidates.length,1);assert.equal(h.seeds().length,1);
});

test('a fresh gesture without a source key cannot acquire a later current page',async t=>{
  const h=fixture(t),a=await h.native.open('source-less-fresh');await h.native.browser.state(a.id);
  h.native.addTab({tabId:'orphan',bindingSessionId:'missing-journal',activate:true});
  const clicked=await h.native.browser.state(a.id);assert.equal(clicked.currentSourceKey,null);
  h.native.addTab({tabId:'late-C',activate:true});
  const next=await h.native.browser.createWindowConversation(a.id,clicked.materialView!.stamp);
  assert.equal(next.materialView?.sessionId,'actual-2');assert.equal(next.activeTabId,'late-C');
  assert.deepEqual(next.sharedTabs,[]);assert.equal(h.seeds()[1]!.payload.currentSource,null);
});

test('the legacy per-tab new-chat entry is unavailable in a modern window',async t=>{
  const h=fixture(t),a=await h.native.open('legacy-new-refusal'),before=await h.native.browser.state(a.id);
  const requests=h.native.requests.length;
  await assert.rejects(h.native.browser.newConversation(a.id,before.sessionId!,before.selectionKey!),{code:'unavailable'});
  assert.equal(h.candidates.length,1);assert.equal(h.fact(a.id).sessionId,before.materialView!.sessionId);
  assert.equal(h.native.requests.slice(requests).some(row=>['context/rebind','context/pins'].includes(row.method)),false);
});

test('modern catalog requires the selected SID and refuses mixed-SID pages at an unchanged revision',async t=>{
  for(const fault of ['missing','mixed'] as const)await t.test(fault,async t=>{
    let corrupt=false;
    const h=fixture(t,(request,fact)=>!corrupt?fact:fault==='missing'?{...fact,conversationSessionId:undefined}
      :request.cursor?{...fact,conversationSessionId:'chat-Z'}:fact);
    for(let index=0;index<33;index++)h.native.addTab({tabId:`tab-${index}`});
    const a=await h.native.open(`catalog-${fault}`);const initial=await h.native.browser.state(a.id);
    assert.equal(initial.materialView?.sessionId,'actual-1');corrupt=true;
    await assert.rejects(h.native.browser.state(a.id),{code:'protocol-error'});
    assert.equal(h.candidates.length,1);assert.equal(h.seeds().length,1);
    corrupt=false;assert.equal((await h.native.browser.state(a.id)).materialView?.sessionId,'actual-1');
  });
});
