import assert from 'node:assert/strict';
import {test} from 'node:test';
import {setImmediate} from 'node:timers/promises';
import {WindowConversationInitializer, windowConversationSource, type WindowConversationSurface} from '../src/browser/window-conversation.ts';
import {NativeChannelError} from '../src/browser/native-channel.ts';
import type {NativeConversationView} from '../src/browser/conversation-view.ts';
import type {NativeTabRecord} from '../src/browser/session-contract.ts';

function fixture() {
  let epoch=0, view:NativeConversationView={sessionId:null,stamp:'epoch-0'};
  let tab:NativeTabRecord={tabId:'B',documentId:'doc-B',navigationStamp:'source-B',url:'https://example.test/b',
    title:'B',bindingSessionId:null,sharedSessionIds:[],creation:{kind:'existing',userInitiated:null}};
  const candidates:string[]=[], verified:string[]=[], selected:string[]=[];
  const seeds:{sid:string;source:ReturnType<typeof windowConversationSource>}[]=[];
  const shared=new Set<string>(),sessions=new Set(['page-B','chat-A','history-Z']);
  let failures=0, ack:'ok'|'lost'|'changed'|'not-confirmed'|'busy-refused'|'busy-unknown'='ok';
  let actualOverride:string|undefined;
  let gate:{entered:ReturnType<typeof Promise.withResolvers<void>>;release:ReturnType<typeof Promise.withResolvers<void>>}|undefined;
  let verifying:{sid:string;entered:ReturnType<typeof Promise.withResolvers<void>>;release:ReturnType<typeof Promise.withResolvers<void>>}|undefined;
  const choose=(sid:string)=>{view={sessionId:sid,stamp:`epoch-${++epoch}`};sessions.add(sid);};
  const catalog=async()=>({conversationSessionId:view.sessionId,activeTabId:tab.tabId,selectionStamp:`selection-${tab.tabId}`,tabs:[tab]});
  const surface:WindowConversationSurface={
    async state(){return{...view};},
    async select(sid,stamp){if(stamp!==view.stamp)throw new NativeChannelError('stale-document');
      selected.push(sid);choose(sid);return{...view};},
    async seed(sid,stamp,source){
      seeds.push({sid,source:source&&{...source}});
      if(stamp!==view.stamp)throw new NativeChannelError('stale-document');
      if(ack==='not-confirmed')throw new NativeChannelError('service-lost');
      if(ack==='busy-refused')throw new NativeChannelError('busy','refused');
      if(ack==='busy-unknown')throw new NativeChannelError('busy');
      if(source?.sourceId===tab.tabId&&source.sourceStamp===tab.navigationStamp&&source.expectedSelectionStamp===`selection-${tab.tabId}`)shared.add(tab.tabId);
      choose(sid);
      if(ack!=='ok'){if(ack==='changed')choose('history-Z');throw new NativeChannelError('service-lost');}
      return{...view};
    },
  };
  const initializer=new WindowConversationInitializer({
    async createSession(candidate){assert.ok(candidate);candidates.push(candidate);
      const waiting=gate;if(waiting){gate=undefined;waiting.entered.resolve();await waiting.release.promise;}
      if(failures){--failures;throw Error('controlled official creation failure');}
      const actual=actualOverride??`actual-${candidates.length}`;sessions.add(actual);return actual;
    },
    async verifySession(sid){verified.push(sid);const pending=verifying;
      if(pending?.sid===sid){verifying=undefined;pending.entered.resolve();await pending.release.promise;}
      if(!sessions.has(sid))throw Error('controlled missing journal');},
  },catalog);
  return{initializer,surface,candidates,verified,selected,seeds,shared,sessions,catalog,choose,
    signal:()=>new AbortController().signal,
    get view(){return view;},
    binding(sid:string|null){tab={...tab,bindingSessionId:sid};},
    source(id:string){tab={...tab,tabId:id,documentId:`doc-${id}`,navigationStamp:`source-${id}`,bindingSessionId:null};},
    ack(value:typeof ack){ack=value;},failCreate(){++failures;},
    actual(value:string){actualOverride=value;},
    blockCreate(){const entered=Promise.withResolvers<void>(),release=Promise.withResolvers<void>();
      gate={entered,release};return{entered:entered.promise,resume:()=>release.resolve()};},
    blockVerify(sid:string){const entered=Promise.withResolvers<void>(),release=Promise.withResolvers<void>();
      verifying={sid,entered,release};return{entered:entered.promise,resume:()=>release.resolve()};},
  };
}

test('an existing Native selection is verified without creating, seeding or rebinding another conversation',async()=>{
  const h=fixture();h.choose('chat-A');h.binding('page-B');
  const result=await h.initializer.ensure(h.surface,h.signal());
  assert.equal(result.sessionId,'chat-A');assert.deepEqual(h.verified,['chat-A']);
  assert.deepEqual(h.candidates,[]);assert.deepEqual(h.selected,[]);assert.deepEqual(h.seeds,[]);
});

test('an empty window restores verified physical B without minting or newly sharing it',async()=>{
  const h=fixture();h.binding('page-B');
  const result=await h.initializer.ensure(h.surface,h.signal());
  assert.equal(result.sessionId,'page-B');assert.deepEqual(h.selected,['page-B']);
  assert.deepEqual(h.candidates,[]);assert.equal(h.shared.size,0);assert.deepEqual(h.seeds,[]);
});

test('missing B remains a restore error and an explicit fresh intent can recover without impersonating B',async()=>{
  const h=fixture();h.binding('missing-B');
  await assert.rejects(h.initializer.ensure(h.surface,h.signal()),/controlled missing journal/);
  assert.deepEqual(h.candidates,[]);assert.equal(h.view.sessionId,null);
  const intent={expectedStamp:h.view.stamp,source:windowConversationSource(await h.catalog())};
  const result=await h.initializer.fresh(h.surface,intent,h.signal());
  assert.equal(result.sessionId,'actual-1');assert.equal(h.candidates.length,1);
  assert.equal(h.seeds[0]!.sid,'actual-1');assert.ok(!h.selected.includes('missing-B'));
});

test('creation uses the official returned SID and retains the pre-await source when the user changes pages',async()=>{
  const h=fixture(), gate=h.blockCreate();
  const pending=h.initializer.ensure(h.surface,h.signal());await gate.entered;
  assert.equal(h.candidates.length,1);
  h.source('C');gate.resume();const result=await pending;
  assert.equal(result.sessionId,'actual-1');assert.notEqual(result.sessionId,h.candidates[0]);
  assert.equal(h.seeds[0]!.source?.sourceId,'B');assert.equal(h.shared.has('C'),false);
  await h.initializer.ensure(h.surface,h.signal());assert.equal(h.candidates.length,1);
});

test('a departed waiter cannot commit a late create; the next waiter reuses it without retargeting its source',async()=>{
  const h=fixture(), gate=h.blockCreate(), lifetime=new AbortController();
  const pending=h.initializer.ensure(h.surface,lifetime.signal);await gate.entered;
  const rejected=assert.rejects(pending,/caller left/);lifetime.abort(Error('caller left'));await rejected;
  h.source('C');gate.resume();await setImmediate();
  assert.equal(h.seeds.length,0);assert.equal(h.view.sessionId,null);
  const result=await h.initializer.ensure(h.surface,h.signal());
  assert.equal(result.sessionId,'actual-1');assert.equal(h.candidates.length,1);
  assert.equal(h.seeds[0]!.source?.sourceId,'B');assert.equal(h.shared.size,0);
});

test('a lost seed ACK reads back Native Y and never repeats creation or seed',async()=>{
  const h=fixture();h.ack('lost');
  const result=await h.initializer.ensure(h.surface,h.signal());
  assert.equal(result.sessionId,'actual-1');assert.equal(h.seeds.length,1);
  await h.initializer.ensure(h.surface,h.signal());assert.equal(h.candidates.length,1);assert.equal(h.seeds.length,1);
});

test('a lost ACK followed by Z never restores Y or retries its seed on the next call',async()=>{
  const h=fixture();h.ack('changed');
  await assert.rejects(h.initializer.ensure(h.surface,h.signal()),NativeChannelError);
  assert.equal(h.view.sessionId,'history-Z');
  const next=await h.initializer.ensure(h.surface,h.signal());
  assert.equal(next.sessionId,'history-Z');assert.equal(h.candidates.length,1);assert.equal(h.seeds.length,1);
  assert.deepEqual(h.selected,[]);
});

test('a stale fresh command is rejected before official creation',async()=>{
  const h=fixture(), original=h.view.stamp;h.choose('history-Z');
  await assert.rejects(h.initializer.fresh(h.surface,{expectedStamp:original,source:null},h.signal()),NativeChannelError);
  assert.equal(h.candidates.length,0);assert.equal(h.view.sessionId,'history-Z');
});

test('an official creation failure is not an implicit retry loop and a new explicit intent can proceed',async()=>{
  const h=fixture();h.failCreate();
  await assert.rejects(h.initializer.ensure(h.surface,h.signal()),/controlled official creation failure/);
  await assert.rejects(h.initializer.ensure(h.surface,h.signal()),/controlled official creation failure/);
  assert.equal(h.candidates.length,1);assert.equal(h.seeds.length,0);
  const result=await h.initializer.fresh(h.surface,{expectedStamp:h.view.stamp,source:null},h.signal());
  assert.equal(result.sessionId,'actual-2');assert.equal(h.candidates.length,2);assert.equal(h.shared.size,0);
});

test('fresh cannot silently reuse the previous selected chat returned by a faulty creation adapter',async()=>{
  const h=fixture();h.choose('chat-A');h.actual('chat-A');
  await assert.rejects(h.initializer.fresh(h.surface,{expectedStamp:h.view.stamp,source:null},h.signal()),NativeChannelError);
  assert.equal(h.view.sessionId,'chat-A');assert.equal(h.seeds.length,0);
});

test('a restore lookup failure does not poison a later initial chat on another unbound page',async()=>{
  const h=fixture();h.binding('missing-B');
  await assert.rejects(h.initializer.ensure(h.surface,h.signal()),/controlled missing journal/);
  h.source('C');const recovered=await h.initializer.ensure(h.surface,h.signal());
  assert.equal(recovered.sessionId,'actual-1');assert.equal(h.candidates.length,1);assert.deepEqual([...h.shared],['C']);
});

test('an unconfirmed seed with an empty readback is not automatically repeated by another state request',async()=>{
  const h=fixture();h.ack('not-confirmed');
  await assert.rejects(h.initializer.ensure(h.surface,h.signal()),NativeChannelError);
  assert.equal(h.view.sessionId,null);assert.equal(h.seeds.length,1);
  await assert.rejects(h.initializer.ensure(h.surface,h.signal()),NativeChannelError);
  assert.equal(h.candidates.length,1);assert.equal(h.seeds.length,1,'unknown delivery is not permission to repeat seed');
  h.ack('ok');const next=await h.initializer.fresh(h.surface,{expectedStamp:h.view.stamp,source:null},h.signal());
  assert.equal(next.sessionId,'actual-2');assert.equal(h.seeds.length,2);
});

test('official verification cannot return an obsolete A after the user selected Z',async()=>{
  const h=fixture();h.choose('chat-A');const gate=h.blockVerify('chat-A');
  const pending=h.initializer.ensure(h.surface,h.signal());await gate.entered;
  h.choose('history-Z');gate.resume();
  await assert.rejects(pending,error=>error instanceof NativeChannelError&&error.code==='stale-document');
  assert.equal(h.view.sessionId,'history-Z');assert.equal(h.selected.length,0);
  const next=await h.initializer.ensure(h.surface,h.signal());assert.equal(next.sessionId,'history-Z');
});

test('only the exact Native pre-commit busy refusal permits the same intent to try after the owner finishes',async()=>{
  const h=fixture();h.ack('busy-refused');
  await assert.rejects(h.initializer.ensure(h.surface,h.signal()),NativeChannelError);
  assert.equal(h.view.sessionId,null);h.ack('ok');
  const next=await h.initializer.ensure(h.surface,h.signal());
  assert.equal(next.sessionId,'actual-1');assert.equal(h.candidates.length,1);assert.equal(h.seeds.length,2);
});

test('an error merely named busy cannot reclassify an unknown seed as a safe refusal',async()=>{
  const h=fixture();h.ack('busy-unknown');
  await assert.rejects(h.initializer.ensure(h.surface,h.signal()),NativeChannelError);
  h.ack('ok');await assert.rejects(h.initializer.ensure(h.surface,h.signal()),NativeChannelError);
  assert.equal(h.seeds.length,1);assert.equal(h.view.sessionId,null);
});

test('cancellation shaped like a Native refusal cannot permit an attempted unknown seed to repeat',async()=>{
  const h=fixture(), lifetime=new AbortController(), original=h.surface.seed;
  h.surface.seed=async(...args)=>{
    h.ack('not-confirmed');
    try {return await original(...args);}
    finally {lifetime.abort(new NativeChannelError('busy','refused'));}
  };
  await assert.rejects(h.initializer.ensure(h.surface,lifetime.signal),NativeChannelError);
  assert.equal(h.seeds.length,1);assert.equal(h.view.sessionId,null);
  h.surface.seed=original;h.ack('ok');
  await assert.rejects(h.initializer.ensure(h.surface,h.signal()),NativeChannelError);
  assert.equal(h.seeds.length,1,'caller cancellation is not evidence of a Native pre-commit refusal');
});
