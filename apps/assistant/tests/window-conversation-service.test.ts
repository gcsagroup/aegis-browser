import assert from 'node:assert/strict';
import {test} from 'node:test';
import {BrowserSessionService, type BrowserSessionBridge} from '../src/browser/session-service.ts';
import {NativeChannelError} from '../src/browser/native-channel.ts';
import type {NativeTabRecord} from '../src/browser/session-contract.ts';

// Product/window relationships only. This is not Native, Host or sidebar E2E.
function fixture(bindingSessionId: string | null = null, kind: 'independent' | 'script' = 'independent') {
  const lifetime = new AbortController();
  let record: NativeTabRecord = {tabId:'B',documentId:'doc-B',navigationStamp:'source-B',
    url:'https://example.test/article',title:'Article B',creation:{kind,userInitiated:kind==='independent'},
    bindingSessionId,sharedSessionIds:[]};
  let revision=1, view: string|null='chat-A', created=0, pins=0, failPins=false;
  const extra=new Map<string,NativeTabRecord>();
  let verificationGate: {sid:string;entered:ReturnType<typeof Promise.withResolvers<void>>;
    released:ReturnType<typeof Promise.withResolvers<void>>}|undefined;
  const binds: string[] = [], verified: string[]=[];
  const sessions=new Set(['chat-A','page-B','chat-Y']);
  const bridge: BrowserSessionBridge={
    async catalog(){return{revision,activeTabId:'B',selectionStamp:'selected-B',
      conversationSessionId:view,tabs:[record,...extra.values()]};},
    async bind(tab,sid){assert.equal(tab,'B');assert.ok(!record.bindingSessionId||record.bindingSessionId===sid);
      binds.push(sid);record={...record,bindingSessionId:sid};++revision;},
    async pins(sid,ids){++pins;if(failPins)throw new NativeChannelError('service-lost');
      const shared=new Set(record.sharedSessionIds);if(ids.includes('B'))shared.add(sid);else shared.delete(sid);
      if(JSON.stringify([...shared])!==JSON.stringify(record.sharedSessionIds)){record={...record,sharedSessionIds:[...shared]};++revision;}
      for(const [id,tab] of extra){const shares=new Set(tab.sharedSessionIds);
        if(ids.includes(id))shares.add(sid);else shares.delete(sid);
        if(JSON.stringify([...shares])!==JSON.stringify(tab.sharedSessionIds)){
          extra.set(id,{...tab,sharedSessionIds:[...shares]});++revision;}}
      return {revision,intentApplied:true};},
    async rebind(){throw Error('unexpected legacy rebind');},
    async openSession(){throw Error('unexpected legacy history mutation');},
    async openLink(){throw Error('unexpected browser navigation');},
  };
  const service=new BrowserSessionService({profileId:'profile',windowId:'window'},lifetime.signal,bridge,false,true);
  service.configure({async createSession(){const sid=`minted-${++created}`;sessions.add(sid);return sid;},
    async verifySession(sid){verified.push(sid);
      const gate=verificationGate;if(gate?.sid===sid){verificationGate=undefined;gate.entered.resolve();await gate.released.promise;}
      if(!sessions.has(sid))throw Error('controlled missing official SID');}});
  return{service,lifetime,binds,verified,sessions,
    get created(){return created;},get pins(){return pins;},get record(){return record;},
    setView(sid:string|null){view=sid;++revision;},
    setShared(ids:readonly string[]){record={...record,sharedSessionIds:[...ids]};++revision;},
    addTab(id:string,shared:readonly string[]){extra.set(id,{...record,tabId:id,documentId:`doc-${id}`,
      navigationStamp:`source-${id}`,bindingSessionId:null,sharedSessionIds:[...shared]});++revision;},
    gateVerify(sid:string){const entered=Promise.withResolvers<void>(),released=Promise.withResolvers<void>();
      verificationGate={sid,entered,released};return{entered:entered.promise,resume:()=>released.resolve()};},
    failPins(value:boolean){failPins=value;},
  };
}

for(const kind of ['independent','script'] as const)test(`selected window chat correlates an unbound ${kind} page without creating or sharing a chat`,async()=>{
  const h=fixture(null,kind);
  const state=await h.service.state(h.lifetime.signal);
  assert.equal(h.created,0,'a page source must not mint another formal conversation');
  assert.equal(state.sessionId,'chat-A');assert.ok(state.selectionKey&&state.currentSourceKey);
  assert.equal(h.record.bindingSessionId,'chat-A');assert.deepEqual(h.binds,['chat-A']);
  assert.equal(h.pins,0);assert.deepEqual(h.record.sharedSessionIds,[]);assert.equal(state.enabled,false);
  assert.ok(h.verified.includes('chat-A'),'correlation uses an officially verified selected chat');
  await h.service.state(h.lifetime.signal);assert.equal(h.created,0);assert.deepEqual(h.binds,['chat-A']);
});

test('modern empty window waits for the initializer instead of creating a per-page conversation',async()=>{
  const h=fixture();h.setView(null);
  const state=await h.service.state(h.lifetime.signal);
  assert.equal(h.created,0);assert.equal(state.sessionId,null);assert.equal(state.selectionKey,null);
  assert.equal(h.record.bindingSessionId,null);assert.equal(h.pins,0);
});

test('a seed for Y hydrates its own shared materials even when the physical page remains bound to B',async()=>{
  const h=fixture('page-B');h.setShared(['page-B']);
  const before=await h.service.state(h.lifetime.signal);
  assert.equal(before.sessionId,'page-B');
  const beforeBinds=[...h.binds];
  h.setView('chat-Y');h.setShared(['page-B','chat-Y']);
  const state=await h.service.state(h.lifetime.signal);
  const projected=h.service.projectMaterials(state,'chat-Y');
  assert.equal(h.created,0);assert.equal(state.sessionId,'page-B');
  assert.deepEqual(h.binds,beforeBinds,'a seed for Y must not rebind the existing physical source');
  assert.deepEqual(projected.sharedTabs.map(tab=>tab.tabId),['B']);
  assert.equal(h.service.registry.isShared('page-B','B'),true);
  assert.ok(h.verified.includes('chat-Y'));
});

test('a missing physical journal B cannot disable or grant B while the selected formal A still exists',async()=>{
  const h=fixture('missing-B');
  const state=await h.service.state(h.lifetime.signal);
  assert.equal(h.created,0);assert.equal(state.sessionId,null);assert.equal(state.selectionKey,null);
  assert.equal(h.service.registry.sessionForTab('B'),undefined,'unverified B cannot enter the formal registry');
  assert.ok(h.verified.includes('missing-B'));assert.equal(h.record.bindingSessionId,'missing-B');
  assert.deepEqual(h.binds,[]);assert.equal(h.pins,0);
  const next=await h.service.state(h.lifetime.signal);assert.equal(next.sessionId,null);assert.equal(h.created,0);
});

test('hydrating seed metadata cannot undo a locally withdrawn share whose Native ACK is missing',async()=>{
  const h=fixture('page-B');h.setShared(['chat-A']);
  const initial=await h.service.state(h.lifetime.signal);assert.ok(initial.selectionKey);
  h.failPins(true);
  await assert.rejects(h.service.share('chat-A','B',false,initial.selectionKey,h.lifetime.signal,undefined,
    {sourceSessionId:'page-B',async check(){}}),NativeChannelError);
  assert.ok(h.record.sharedSessionIds.includes('chat-A'),'controlled Native still has the old hint');
  const state=await h.service.state(h.lifetime.signal);
  assert.equal(h.service.registry.isShared('chat-A','B'),false);
  assert.deepEqual(h.service.projectMaterials(state,'chat-A').sharedTabs,[]);
  assert.equal(h.created,0);
});

test('a complete Native membership update revokes old A while hydrating Y instead of preserving a stale local share',async()=>{
  const h=fixture('page-B');h.setShared(['chat-A']);
  await h.service.state(h.lifetime.signal);assert.equal(h.service.registry.isShared('chat-A','B'),true);
  h.setView('chat-Y');h.setShared(['chat-Y']);
  const state=await h.service.state(h.lifetime.signal);
  assert.equal(h.service.registry.isShared('chat-A','B'),false);
  assert.deepEqual(h.service.projectMaterials(state,'chat-A').sharedTabs,[]);
  assert.equal(h.service.registry.isShared('chat-Y','B'),true);
  assert.deepEqual(h.record.sharedSessionIds,['chat-Y'],'the stale local A cannot be written back into Native');
  assert.equal(h.created,0);
});

test('a Native withdrawal during official verification is never rewritten as another grant by a passive refresh',async()=>{
  const h=fixture('page-B');h.setShared(['chat-A']);
  const gate=h.gateVerify('chat-A');const state=h.service.state(h.lifetime.signal);
  await gate.entered;h.setShared([]);gate.resume();
  const after=await state;
  assert.deepEqual(h.record.sharedSessionIds,[],'a stale hint must not resurrect Native sharing');
  assert.deepEqual(h.service.projectMaterials(after,'chat-A').sharedTabs,[]);
  assert.equal(h.pins,0,'passive metadata projection is not a user permission write');
});

test('failed additions cannot keep a Native-revoked member in the local material list',async()=>{
  const h=fixture('page-B');h.setView('chat-Y');h.setShared(['chat-A']);h.addTab('C',['chat-A']);
  await h.service.state(h.lifetime.signal);
  assert.deepEqual(h.service.registry.sharedTabs('chat-A').map(tab=>tab.tabId),['B','C']);
  h.setShared([]);h.addTab('D',['chat-A']);h.sessions.delete('chat-A');
  await h.service.state(h.lifetime.signal);
  assert.deepEqual(h.service.registry.sharedTabs('chat-A').map(tab=>tab.tabId),['C']);
  assert.equal(h.service.registry.isShared('chat-A','D'),false);
  assert.equal(h.created,0);
});
