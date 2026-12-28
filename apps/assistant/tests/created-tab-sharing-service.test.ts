import assert from 'node:assert/strict';
import {test} from 'node:test';
import {BrowserSessionService, type BrowserSessionBridge} from '../src/browser/session-service.ts';
import {NativeChannelError} from '../src/browser/native-channel.ts';
import type {NativeTabRecord} from '../src/browser/session-contract.ts';

// Service contract only. Native provenance, one-use commits, browser gestures
// and actual Host/sidebar behavior require their separate integration evidence.
function fixture(enabled = true) {
  const lifetime = new AbortController();
  const records = new Map<string, NativeTabRecord>();
  const known = new Set(['chat-A','chat-Y','page-B']);
  let revision = 1, selected = 'chat-A', created = 0, lostAck = false;
  let verification: {sid:string; entered:ReturnType<typeof Promise.withResolvers<void>>;
    resume:ReturnType<typeof Promise.withResolvers<void>>}|undefined;
  const writes: {sid:string; ids:readonly string[]; intent:unknown}[] = [];
  const add = (id: string, shares: readonly string[] = [], intent?: string) => {
    records.set(id, {tabId:id, documentId:'doc-'+id, navigationStamp:'source-'+id,
      url:'https://example.test/'+id, title:id, bindingSessionId:id==='B'?'page-B':null,
      creation:{kind:id==='B'?'existing':'independent',userInitiated:id==='B'?null:true},
      sharedSessionIds:[...shares], ...intent?{createdSharingSessionId:intent}:{}});
    ++revision;
  };
  add('B',['chat-A']);
  const bridge: BrowserSessionBridge = {
    async catalog() {return {revision,conversationSessionId:selected,selectionStamp:'selected-B',activeTabId:'B',tabs:[...records.values()]};},
    async bind(tabId,sid) {const tab=records.get(tabId)!;records.set(tabId,{...tab,bindingSessionId:sid});++revision;},
    async pins(sid,ids,_docs,_signal,options) {
      writes.push({sid,ids:[...ids],intent:options?.sharingIntent});
      assert.equal(options?.sharingIntent?.kind,'created');
      if(options?.sharingIntent?.kind!=='created')throw Error('unexpected sharing purpose');
      const consumed=new Set(options.sharingIntent.tabIds);
      assert.deepEqual(_docs.map(doc=>doc.tabId),ids.filter(id=>
        !records.get(id)!.sharedSessionIds.includes(sid) && records.get(id)!.documentId!==null),
        'creation cannot renew an old document as a side effect');
      for(const id of consumed)assert.equal(records.get(id)?.createdSharingSessionId,sid);
      for(const [id,tab] of records){
        const shared=new Set(tab.sharedSessionIds);if(ids.includes(id))shared.add(sid);else shared.delete(sid);
        const {createdSharingSessionId,...rest}=tab;
        records.set(id,{...rest,...createdSharingSessionId&&!consumed.has(id)?{createdSharingSessionId}:{},sharedSessionIds:[...shared]});
      }
      ++revision;
      if(lostAck){lostAck=false;throw new NativeChannelError('timeout');}
      return {revision,intentApplied:true};
    },
    async rebind(){throw Error('created page must not rebind a conversation');},
    async openSession(){throw Error('created page must not select a conversation');},
    async openLink(){throw Error('refresh must not navigate');},
  };
  const service=new BrowserSessionService({profileId:'profile',windowId:'window'},lifetime.signal,bridge,false,true,true,enabled);
  service.configure({async createSession(){++created;throw Error('ordinary tabs must not mint chats');},
    async verifySession(sid){const gate=verification;if(gate?.sid===sid){verification=undefined;gate.entered.resolve();await gate.resume.promise;}
      if(!known.has(sid))throw Error('missing official journal');}});
  const state=()=>service.state(lifetime.signal);
  return {service,lifetime,records,writes,add,state,get created(){return created;},
    select(sid:string){selected=sid;++revision;},loseAck(){lostAck=true;},
    withdraw(id:string,sid:string){const tab=records.get(id)!;records.set(id,{...tab,sharedSessionIds:tab.sharedSessionIds.filter(x=>x!==sid)});++revision;},
    close(id:string){records.delete(id);++revision;},
    gate(sid:string){const entered=Promise.withResolvers<void>(),resume=Promise.withResolvers<void>();verification={sid,entered,resume};return {entered:entered.promise,resume:()=>resume.resolve()};},
  };
}

test('created pages are batched into the frozen official chat, without minting chats or using opener bindings',async()=>{
  const h=fixture();h.add('C',[],'chat-A');h.add('D',[],'chat-A');
  const state=await h.state();
  assert.deepEqual(h.service.projectMaterials(state,'chat-A').sharedTabs.map(t=>t.tabId),['B','C','D']);
  assert.equal(state.sessionId,'page-B');assert.equal(h.created,0);assert.equal(h.writes.length,1);
  assert.deepEqual(h.writes[0],{sid:'chat-A',ids:['B','C','D'],intent:{kind:'created',tabIds:['C','D']}});
  assert.equal(h.records.get('C')!.bindingSessionId,null,'materials do not require a legacy source binding');
  await h.state();assert.equal(h.writes.length,1);
});

test('a later window selection cannot retarget an earlier creation intent',async()=>{
  const h=fixture();h.add('C',[],'chat-A');const gate=h.gate('chat-A');
  const pending=h.state();await gate.entered;h.select('chat-Y');gate.resume();const state=await pending;
  assert.deepEqual(h.records.get('C')!.sharedSessionIds,['chat-A']);
  assert.equal(h.service.projectMaterials(state,'chat-Y').sharedTabs.length,0);
  assert.equal(h.writes.every(w=>w.sid==='chat-A'),true);assert.equal(h.created,0);
});

test('a lost commit ACK is reconciled from Native membership without repeating or optimistic sharing',async()=>{
  const h=fixture();h.add('C',[],'chat-A');h.loseAck();
  const state=await h.state();assert.equal(h.writes.length,1);
  assert.deepEqual(h.service.projectMaterials(state,'chat-A').sharedTabs.map(t=>t.tabId),['B','C']);
  h.withdraw('C','chat-A');const after=await h.state();
  assert.deepEqual(h.service.projectMaterials(after,'chat-A').sharedTabs.map(t=>t.tabId),['B']);
  assert.equal(h.writes.length,1,'a canceled committed intent must not restore sharing');
});

test('a full catalog does not block the chat, evict members or spend deferred intent',async()=>{
  const h=fixture();for(let i=1;i<=9;i++)h.add('old-'+i,['chat-A']);h.add('C',[],'chat-A');
  const state=await h.state();assert.equal(h.service.projectMaterials(state,'chat-A').sharedTabs.length,10);
  assert.equal(h.writes.length,0);assert.equal(h.records.get('C')!.createdSharingSessionId,'chat-A');assert.equal(h.created,0);
  h.close('old-9');const next=await h.state();
  assert.equal(h.service.projectMaterials(next,'chat-A').sharedTabs.length,10);
  assert.equal(h.records.get('C')!.sharedSessionIds.includes('chat-A'),true);assert.equal(h.writes.length,1);
});

test('missing official receivers, unknown pages and unsupported Native versions cannot manufacture sharing',async()=>{
  const h=fixture();h.add('C',[],'missing-chat');h.add('unknown');
  const state=await h.state();assert.deepEqual(h.service.projectMaterials(state,'chat-A').sharedTabs.map(t=>t.tabId),['B']);
  assert.equal(h.writes.length,0);assert.equal(h.created,0);
  const old=fixture(false);old.add('C',[],'chat-A');await old.state();assert.equal(old.writes.length,0);
});

test('an already shared creation consumes its exact intent without removing or readding another member',async()=>{
  const h=fixture();h.add('C',['chat-A'],'chat-A');await h.state();
  assert.deepEqual(h.writes,[{sid:'chat-A',ids:['B','C'],intent:{kind:'created',tabIds:['C']}}]);
  assert.equal(h.records.get('C')!.createdSharingSessionId,undefined);await h.state();assert.equal(h.writes.length,1);
});
