import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {Context} from '@deepseek-ai/cordis';
import SessionStore, {Session as StoredSession} from '@deepseek-ai/dsh-session-store';
import PersistedSessionData from '@deepseek-ai/dsh-session-data-persisted';
import {SessionId, type Session, type SessionEvent, type EpochHeader} from '@deepseek-ai/dsh-session';
import SessionProjections from '@deepseek-ai/dsh-session-projection';
import TokenMeter, {type TokenMeasurement} from '@deepseek-ai/dsh-token-meter';
import {estimateMessage} from '@deepseek-ai/dsh-token-meter/estimate';
import LlmRuntime, {LlmAdapter, createUserMessage, createAssistantMessage, AssistantStreamAccumulator,
  type GenerateOptions, type StreamChunk, type ImageBlock, type TokenUsage} from '@deepseek-ai/dsh-llm';
import BasicCompactionEngine from '@deepseek-ai/dsh-compaction-basic';
import {CompactionId, compactCheckpointSource} from '@deepseek-ai/dsh-compaction';
import {imageOffloadProjection} from '@deepseek-ai/dsh-compaction-image-offload/projection';
import {AttachmentId} from '@deepseek-ai/dsh-attachment';
import type {Agent} from '@deepseek-ai/dsh-agent';

// Real SDK services and sessions, entirely in memory. No Host, Profile, HTTP,
// credentials, Native, or model generation is needed for these metering facts.
class PricingAdapter extends LlmAdapter {
  override imageRequestPricing(_provider:string,model:string) {
    if(model!=='visual')return undefined;
    return {priceImages:(images:readonly ImageBlock[])=>images.map(image=>({
      visualTokens:image.offloaded?0:121,text:image.offloaded?'图片已省略':'图片中文描述',
    }))};
  }
  override async *stream(_options:GenerateOptions):AsyncIterable<StreamChunk> {
    throw new Error('This metering fixture must never perform model inference');
  }
}

async function setup(t:TestContext) {
  const ctx=new Context();t.after(()=>ctx.fiber.dispose());
  await ctx.plugin(PersistedSessionData).await();
  await ctx.plugin(SessionStore).await();
  ctx.sessions.registerMessageProjection(imageOffloadProjection);
  await ctx.plugin(SessionProjections).await();
  await ctx.plugin(TokenMeter).await();
  await ctx.plugin(LlmRuntime).await();
  ctx.llm.registerAdapter(['meter-fixture'],new PricingAdapter());
  const recorded=new Map<Session,SessionEvent[]>();
  ctx.on('session/event',(session,event)=>{
    const list=recorded.get(session)??[];list.push(event);recorded.set(session,list);
  });
  let serial=0;
  async function create(){
    const data=await ctx.sessionData.create(SessionId('meter-'+ ++serial));
    t.after(()=>data.close());
    const session=ctx.sessions.prepare(data,{mode:'create'});
    await data.flush();
    const detach=ctx.sessions.enter(session);
    t.after(()=>{detach();});
    ctx.sessions.announce(session);
    return session;
  }
  return {ctx,create,events:(session:Session)=>recorded.get(session)??[],
    assertCold:async (session:Session,expected:TokenMeasurement)=>{
      // Close this controlled prefix explicitly. The constructor then restores
      // these exact events rather than adding an implicit lifecycle marker.
      const marker=session.append('session/end-seed',{});
      assert.equal(marker.seq,expected.logRevision);
      const warm=ctx.tokenMeter.measure(session);
      const {logRevision,...pricing}=warm,{logRevision:before,...expectedPricing}=expected;
      assert.equal(logRevision,before+1);assert.deepEqual(pricing,expectedPricing);
      const data=await ctx.sessionData.create(session.id,undefined,{seed:recorded.get(session)??[]});
      t.after(()=>data.close());
      const restored=StoredSession.fromData(data,{mode:'restore',projections:ctx.sessions.messageProjections});
      assert.deepEqual(ctx.tokenMeter.measure(restored),warm);
    }};
}
const text=(value:string)=>createUserMessage({content:[{type:'text',text:value}],source:{kind:'user'}});
const header=(model='text'):EpochHeader=>({config:{provider:'meter-fixture',model}});
function rawStream(value:string,usage?:TokenUsage) {
  const chunks:StreamChunk[]=[{type:'block-start',index:0,blockType:'text'},
    {type:'text-delta',index:0,text:value},
    {type:'block-end',index:0,block:{type:'text',text:value}},
    ...usage?[{type:'usage' as const,usage}]:[],{type:'finish',reason:{kind:'stop'}}];
  const stream=new AssistantStreamAccumulator();
  chunks.forEach((chunk,time)=>stream.push({time,chunk}));
  return [...stream.snapshot()];
}

test('request pressure improves Unicode text and tool schemas while legacy references stay fixed',async t=>{
  const {ctx,create}=await setup(t);
  for(const [value,request,legacy] of [
    ['A'.repeat(32),16,16],['汉'.repeat(32),32,16],['😀'.repeat(16),24,16],
  ] as const) {
    const session=await create(),message=text(value);
    session.append('user/message',message,{surfaceOp:'append'});
    const measured=ctx.tokenMeter.measure(session);
    assert.equal(measured.totalTokens,request);assert.equal(measured.nodes[0]!.heuristicTokens,legacy);
    assert.equal(ctx.tokenMeter.estimateMessage(message),legacy);assert.equal(estimateMessage(message),legacy);
    assert.equal(ctx.tokenMeter.estimateRequestMessage(message),request);
    assert.equal(ctx.sessionProjections.snapshot(session).values.contextBreakdown?.messageTokens,legacy);
  }
  const session=await create();
  const ascii:EpochHeader={...header(),tools:[{name:'lookup',description:'A'.repeat(40),parameters:{type:'object',properties:{}}}]};
  const chinese:EpochHeader={...header(),tools:[{name:'lookup',description:'汉'.repeat(40),parameters:{type:'object',properties:{}}}]};
  const a=ctx.tokenMeter.measure(session,ascii),b=ctx.tokenMeter.measure(session,chinese);
  assert.ok(b.totalTokens>a.totalTokens,'Unicode tool definitions contribute request pressure');
  const dense=text(JSON.stringify({城市:'广州',项目:Array.from({length:80},(_,i)=>({编号:i,备注:'沿河步行'}))}));
  session.append('user/message',dense,{surfaceOp:'append'});
  assert.ok(ctx.tokenMeter.measure(session).totalTokens>ctx.tokenMeter.estimateMessage(dense));
});

for(const operation of ['summary','prune'] as const)test(`legacy ${operation} shadow prices replay without changing persisted units`,async t=>{
  const {ctx,create,assertCold}=await setup(t),session=await create();
  const original=text('汉'.repeat(100));
  const old=session.append('user/message',original,{surfaceOp:'append'});
  const id=CompactionId('legacy-price-fixture');
  const range={shadowedRange:{start:old.seq,end:old.seq},shadowedSeqs:[old.seq],shadowedTokenCount:33};
  if(operation==='summary')session.append('compaction/summary',{...range,compactionId:id,summary:[{type:'text',text:'x'}],provider:'meter-fixture',model:'text'});
  else session.append('compaction/prune',range);
  session.append('user/message',createUserMessage({content:[{type:'text',text:'x'}],source:compactCheckpointSource(id)}),
    {surfaceOp:{op:'replace',startSeq:old.seq,endSeq:old.seq},sourceEventSeqs:[old.seq]});
  const fresh=ctx.tokenMeter.measure(session);
  assert.equal(fresh.surfaceTokens,9);assert.equal(fresh.nodes[0]!.heuristicTokens,9);
  assert.equal(ctx.sessionProjections.snapshot(session).values.contextBreakdown?.messageTokens,9);
  assert.deepEqual(ctx.tokenMeter.measure(session),fresh,'repeated reads must not accumulate request corrections');
  await assertCold(session,fresh);
});

test('same-route usage anchors use original assistant stream despite a rewritten durable message, including cold replay',async t=>{
  const {ctx,create,assertCold}=await setup(t),session=await create();
  const usage={inputTokens:1000,outputTokens:20};
  session.append('turn/start',{turn:1});session.append('step/start',{turn:1,step:1});
  session.append('user/message',text('A'.repeat(40)),{surfaceOp:'append'});
  session.append('request/header',{header:header(),reason:'initial'});
  session.append('assistant/message',{turn:1,step:1,message:createAssistantMessage({content:[{type:'text',text:'B'.repeat(20)}],source:{provider:'meter-fixture',model:'text'}}),
    stream:rawStream('汉'.repeat(100),usage),usage},{surfaceOp:'append'});
  session.append('step/end',{turn:1,step:1});session.append('turn/end',{turn:1,reason:{kind:'completed'}});
  const measured=ctx.tokenMeter.measure(session);
  assert.equal(measured.baseline.kind,'usage');assert.equal(measured.baseline.tokens,1020);
  assert.equal(measured.surfaceDeltaTokens,-70,'subtract the original 83-token output, then retain the rewritten 13-token output');
  assert.equal(measured.totalTokens,950);
  await assertCold(session,measured);
  const changed=ctx.tokenMeter.measure(session,{...header(),config:{...header().config,model:'other'}});
  assert.equal(changed.baseline.kind,'estimated','another tokenizer cannot inherit exact usage');
  assert.equal(changed.totalTokens,31);
});

test('request pricing projects each image/file once and offload keeps heuristic history unchanged',async t=>{
  const {ctx,create,assertCold}=await setup(t),session=await create();
  session.append('request/header',{header:header('visual'),reason:'initial'});
  const attachment={attachmentId:AttachmentId('a'.repeat(64)),mediaType:'image/png' as const,bytes:80,width:20,height:20,name:'图中文.png'};
  const file={attachmentId:AttachmentId('b'.repeat(64)),bytes:30,name:'记录中文.txt'};
  const message=createUserMessage({content:[{type:'text',text:'汉'.repeat(32)},
    {type:'image',attachment},{type:'file',attachment:file},{type:'image',attachment}],source:{kind:'user'}});
  const event=session.append('user/message',message,{surfaceOp:'append'});
  const equivalent=(offloaded:boolean)=>createUserMessage({content:[{type:'text',text:'汉'.repeat(32)},
    {type:'text',text:offloaded?'图片已省略':'图片中文描述'},
    {type:'text',text:ctx.llm.fileRequestText(file)},{type:'text',text:'图片中文描述'}],source:{kind:'user'}});
  const before=ctx.tokenMeter.measure(session),legacy=estimateMessage(message);
  assert.equal(before.surfaceTokens,ctx.tokenMeter.estimateRequestMessage(equivalent(false))+242);
  assert.equal(before.nodes[0]!.heuristicTokens,legacy);
  session.append('image/offload',{targets:[{seq:event.seq,imageIndexes:[0]}]});
  const after=ctx.tokenMeter.measure(session);
  assert.equal(after.surfaceTokens,ctx.tokenMeter.estimateRequestMessage(equivalent(true))+121);
  assert.equal(after.nodes[0]!.heuristicTokens,legacy);
  assert.equal(ctx.sessionProjections.snapshot(session).values.contextBreakdown?.messageTokens,legacy);
  await assertCold(session,after);
  const unpriced=ctx.tokenMeter.measure(session,header('no-image-pricing'));
  const fallback=createUserMessage({source:{kind:'user'},content:[{type:'text',text:'汉'.repeat(32)},
    {type:'image',attachment,offloaded:true},{type:'text',text:ctx.llm.fileRequestText(file)},{type:'image',attachment}]});
  assert.equal(unpriced.surfaceTokens,ctx.tokenMeter.estimateRequestMessage(fallback));
  assert.equal(unpriced.nodes[0]!.heuristicTokens,legacy);
});

test('empty raw output and no-usage settlements preserve their distinct anchor rules',async t=>{
  const {ctx,create,assertCold}=await setup(t);
  for(const mode of ['empty-raw','no-usage'] as const) {
    const session=await create(),usage={inputTokens:1000,outputTokens:20};
    session.append('turn/start',{turn:1});session.append('step/start',{turn:1,step:1});
    session.append('user/message',text('A'.repeat(40)),{surfaceOp:'append'});
    session.append('request/header',{header:header(),reason:'initial'});
    const empty=new AssistantStreamAccumulator();
    empty.push({time:0,chunk:{type:'usage',usage}});empty.push({time:1,chunk:{type:'finish',reason:{kind:'stop'}}});
    session.append('assistant/message',{turn:1,step:1,
      message:createAssistantMessage({content:[{type:'text',text:'汉'.repeat(100)}],source:{provider:'meter-fixture',model:'text'}}),
      stream:mode==='empty-raw'?[...empty.snapshot()]:rawStream('B'.repeat(20)),
      ...mode==='empty-raw'?{usage}:{}},{surfaceOp:'append'});
    session.append('step/end',{turn:1,step:1});session.append('turn/end',{turn:1,reason:{kind:'completed'}});
    const measured=ctx.tokenMeter.measure(session);
    if(mode==='empty-raw') {
      assert.equal(measured.baseline.kind,'usage');assert.equal(measured.surfaceDeltaTokens,83);
      assert.equal(measured.totalTokens,1103,'empty raw output adds no fictitious role/content to the usage anchor');
    }else {
      assert.equal(measured.baseline.kind,'estimated');assert.equal(measured.surfaceDeltaTokens,0);
      assert.equal(measured.totalTokens,101,'without usage the durable message itself supplies the anchor');
    }
    await assertCold(session,measured);
  }
});

test('official compaction rejects a chars-shorter but request-heavier summary and preserves the original surface',async t=>{
  const {ctx,create,events}=await setup(t),session=await create();
  session.append('turn/start',{turn:1});
  const source=session.append('user/message',text('A'.repeat(3000)),{surfaceOp:'append'});
  let called=0;
  class ControlledSummary extends BasicCompactionEngine {
    protected override async summarize():ReturnType<BasicCompactionEngine['summarize']> {
      called++;return {summary:[{type:'text',text:'汉'.repeat(1500)}],provider:'meter-fixture',model:'text'};
    }
  }
  await ctx.plugin(ControlledSummary,{auto:false}).await();
  const agent={session,options:{provider:'meter-fixture',model:'text'}} as Agent;
  await assert.rejects(ctx.compaction.compactRegion(source.seq,source.seq,agent),/summary is not smaller/);
  assert.equal(called,1);assert.deepEqual(session.surface.nodes,[source.seq]);
  assert.equal(events(session).filter(e=>e.type==='compaction/summary').length,0);
  const ends=events(session).filter(e=>e.type==='compaction/end');assert.equal(ends.length,1);
  assert.ok(ends[0]!.data.error);
});

test('official compaction commits a useful summary with legacy shadow price and UTF8 request price',async t=>{
  const {ctx,create,events,assertCold}=await setup(t),session=await create();
  session.append('turn/start',{turn:1});
  const source=session.append('user/message',text('汉'.repeat(3000)),{surfaceOp:'append'});
  class ControlledSummary extends BasicCompactionEngine {
    protected override async summarize():ReturnType<BasicCompactionEngine['summarize']> {
      return {summary:[{type:'text',text:'桂林，预算1880元。'}],provider:'meter-fixture',model:'text'};
    }
  }
  await ctx.plugin(ControlledSummary,{auto:false}).await();
  const result=await ctx.compaction.compactRegion(source.seq,source.seq,{session,options:{}} as Agent);
  assert.equal(result.shadowedTokenCount,758,'durable shadow remains the old chars/4 price');
  assert.equal(events(session).filter(e=>e.type==='compaction/summary').length,1);
  const checkpoint=events(session).find(e=>e.type==='user/message'&&e.surfaceOp!=='append');assert.ok(checkpoint);
  const current=ctx.tokenMeter.measure(session);
  assert.ok(current.surfaceTokens<2258);assert.ok(current.surfaceTokens>current.nodes[0]!.heuristicTokens);
  await assertCold(session,current);
});
