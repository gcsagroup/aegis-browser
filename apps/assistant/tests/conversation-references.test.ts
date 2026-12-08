import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {conversationNative} from './support/conversation-native.ts';
import type {BrowserContextPreparation} from '../src/host/browser-context.ts';

async function setup(t:TestContext){
  const n=conversationNative({workspaceVersion:1,workspaceActionsVersion:1,workspaceControlVersion:1,workspaceCurrentSourceVersion:1,
    linkedReadSupported:true,linkedViewReadVersion:1,pageReply(){const text='REMOTE-REFERENCE-EVIDENCE';return {text,page:{contentVersion:'a'.repeat(64),
      totalBytes:text.length,scanTruncated:false,offset:0,endOffset:text.length,nextOffset:null,text,matchCount:0,matches:[],sections:[],nextSectionIndex:null,status:'complete'}};}});
  t.after(()=>n.native.close());
  const browser=n.native.browser;browser.configureSessions({async createSession(){throw Error('No implicit chat');},async verifySession(){}});
  n.native.addTab({tabId:'local-A',windowId:'origin',bindingSessionId:'chat-A',sharedSessionIds:['chat-A'],url:'https://example.test/local'});
  n.native.addTab({tabId:'current-B',windowId:'origin',bindingSessionId:'page-B',sharedSessionIds:[],url:'https://example.test/b',activate:true});
  n.native.addTab({tabId:'remote-A',windowId:'target',bindingSessionId:'page-C',sharedSessionIds:['chat-A'],url:'https://example.test/ref'});
  n.native.addTab({tabId:'remote-B',windowId:'target',bindingSessionId:'page-C',sharedSessionIds:['page-B'],url:'https://example.test/wrong'});
  const origin=await n.native.open('origin-view','origin'),target=await n.native.open('target-view','target');
  await browser.state(origin.id);await browser.state(target.id);
  const selected=await browser.selectConversationView(origin.id,'chat-A',(await browser.readConversationView(origin.id)).stamp);
  const choices=await browser.linkedReadChoices(origin.id,'chat-A',undefined,AbortSignal.timeout(5000),selected.stamp);
  assert.deepEqual(choices.map(x=>x.tabId),['remote-A']);
  const {title:_title,...reference}=choices[0]!;
  const request={sessionId:'chat-A',requestId:'reference-request',signal:AbortSignal.timeout(5000)} as BrowserContextPreparation;
  const bind=(references=[reference])=>browser.bindConversationRequest(origin.id,request.sessionId,request.requestId,selected.stamp,'http-view',request.signal,undefined,references);
  const read=()=>browser.read({...request,sourceId:reference.tabId,documentId:reference.documentId,query:{kind:'read',offset:0}});
  return {...n,browser,origin,target,selected,reference,request,bind,read};
}
test('A view can read its selected cross-window reference while B remains the unrelated current page',async t=>{
  const h=await setup(t);await h.bind();
  const prepared=await h.browser.prepare(h.request);
  assert.deepEqual(prepared.sources,[]);assert.equal(prepared.linkedSources?.[0]?.id,'remote-A');
  assert.equal(h.native.requests.some(r=>r.method==='context/reference-read'),false,'preparation carries identity only');
  const result=await h.read();assert.equal(result.view.text,'REMOTE-REFERENCE-EVIDENCE');
  assert.equal(h.browser.actionsAvailable(h.request),false,'reference read does not grant old browser input');
  assert.equal(h.native.requests.some(r=>r.method.startsWith('context/action')),false);
  assert.equal((await h.browser.state(h.origin.id)).sessionId,'page-B');
});
for(const change of ['view','view-ABA','document','withdraw','withdraw-regrant','close-window','close-origin','lease-end'] as const)
test(`reference read rejects invalid scope: ${change}`,async t=>{
  const h=await setup(t);await h.bind();
  if(change==='view')h.replace(h.origin.id,'chat-D');
  if(change==='view-ABA'){h.replace(h.origin.id,'chat-D');h.replace(h.origin.id,'chat-A');}
  if(change==='document')h.native.navigate('remote-A',{documentId:'replacement',url:'https://example.test/ref'},'target');
  if(change==='withdraw'||change==='withdraw-regrant'){
    const view=await h.browser.selectConversationView(h.target.id,'chat-A',(await h.browser.readConversationView(h.target.id)).stamp);
    const s=await h.browser.state(h.target.id),gesture={viewStamp:view.stamp,currentSourceKey:s.currentSourceKey!};
    await h.browser.share(h.target.id,'chat-A','remote-A',false,s.selectionKey!,undefined,undefined,gesture);
    if(change==='withdraw-regrant')await h.browser.share(h.target.id,'chat-A','remote-A',true,s.selectionKey!,undefined,undefined,gesture);
  }
  if(change==='close-window')h.native.closeContext('target');
  if(change==='close-origin')h.native.closeSurface(h.origin.id);
  if(change==='lease-end')await h.browser.endBrowserNavigation(h.request.sessionId,h.request.requestId);
  await assert.rejects(h.read());
});
test('a late body after a view ABA is not returned',async t=>{
  const h=await setup(t);await h.bind();const gate=h.native.pauseNextLinkedReadReply();t.after(gate.resume);
  const reading=h.read();const rejection=assert.rejects(reading);await gate.entered;
  h.replace(h.origin.id,'chat-D');h.replace(h.origin.id,'chat-A');gate.resume();await rejection;
});
test('cross-window references cannot exceed ten including unreadable local materials',async t=>{
  const h=await setup(t);
  for(let i=0;i<9;i++)h.native.addTab({tabId:'local-'+i,windowId:'origin',bindingSessionId:'chat-A',sharedSessionIds:['chat-A'],documentId:null,url:'about:blank'});
  await h.browser.state(h.origin.id);await assert.rejects(h.bind());
});
test('a forged B reference is never accepted for A',async t=>{
  const h=await setup(t);await assert.rejects(h.bind([{...h.reference,tabId:'remote-B'}]));
});
