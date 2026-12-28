import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {LlmAdapter,type GenerateOptions,type StreamChunk} from '@deepseek-ai/dsh-llm';
import {startAssistantHost} from '../src/host/host.ts';
import {createTestClient} from './support/client.ts';
import {inProcessCarrier,publishedClientModules,waitFor} from './support/runtime.ts';

// Controlled provider reproduces c1's density mismatch: old-route usage is
// above the new window while the changed-header estimate is below pressure.
// All request routing, token measurement and compaction transactions are real.
class DenseHistoryModel extends LlmAdapter {
  calls:GenerateOptions[]=[];
  mode:'good'|'cancel'|'failure'|'length'='good';
  summaryEntered=Promise.withResolvers<void>();
  override async listModels(provider:string){return ['large','small'].map(id=>({provider,id,name:id}));}
  override async resolveModel(provider:string,model:string){return {provider,id:model,name:model,context:{contextWindow:model==='large'?65536:32768}};}
  override async *stream(options:GenerateOptions):AsyncIterable<StreamChunk>{
    this.calls.push(options);options.signal?.throwIfAborted();
    const summary=options.purpose==='compaction';
    if(summary){this.summaryEntered.resolve();if(this.mode==='cancel')await delay(30000,undefined,{signal:options.signal});}
    const checkpoint=options.messages.some(m=>m.source?.kind==='compact-checkpoint');
    if(!summary&&options.model==='small'&&!checkpoint){
      yield {type:'finish',reason:{kind:'error',failure:{code:'CONTEXT_WINDOW_EXCEEDED',message:'CONTROLLED: actual dense prompt exceeds small model capacity'}}};return;
    }
    const text=summary?'历史结论：项目MOON-7319，城市广州，负责人林晓。':'已记录。';
    yield {type:'block-start',index:0,blockType:'text'};
    yield {type:'text-delta',index:0,text};
    yield {type:'block-end',index:0,block:{type:'text',text}};
    if(!summary)yield {type:'usage',usage:{inputTokens:checkpoint?512:this.calls.length===1?17000:35000,outputTokens:8}};
    yield {type:'finish',reason:summary&&this.mode==='failure'?{kind:'error',failure:{code:'CONTROLLED',message:'controlled summary failure'}}
      :summary&&this.mode==='length'?{kind:'max-tokens'}:{kind:'stop'}};
  }
}

for(const mode of ['good','cancel','failure','length','header-change','surface-change'] as const)test('dense model downshift keeps active work: '+mode,{timeout:30000},async t=>{
  const root=await mkdtemp(join(tmpdir(),'aegis-dense-downshift-')),model=new DenseHistoryModel();
  const host=await startAssistantHost({dataRoot:root,skills:false,contextualTitles:false,model:{provider:'dense-only',model:'large'},
    prepare(ctx){ctx.inject(['llm'],child=>{child.llm.registerAdapter(['dense-only'],model);});}});
  const carrier=inProcessCarrier(host),client=await createTestClient(carrier.transport,publishedClientModules());let release=()=>{};
  t.after(async()=>{release();await client.dispose();await carrier.dispose();await host.fiber.dispose();await rm(root,{recursive:true,force:true});});
  await waitFor(client.connection.generation,v=>v!==undefined);
  const sid=await client.sessions.create(),ref=client.sessions.retain(sid,{source:'assistantView'}),binding=await ref.ready;release=()=>ref.release();
  const events=()=>binding.eventSource.getSnapshot().entries.map(row=>row.event);
  const send=async(text:string)=>{const submission=binding.session.beginSubmission({mode:'queue',text,attachments:[]});
    assert.equal((await binding.session.prompt([{type:'text',text}],'queue',undefined,submission.requestId)).ok,true);};
  const end=async(turn:number)=>{await waitFor(binding.eventSource,()=>events().some(e=>e.type==='turn/end'&&e.data.turn===turn));await waitFor(binding.session,s=>!s.running);};
  for(let turn=1;turn<=2;turn++){await send('历史材料'+turn+' '+'9f3a8c05e2b46d71'.repeat(750));await end(turn);}
  const resolved=await host.sessionController.resolveAgent(sid);assert.ok('agent'in resolved);const session=resolved.agent.session;
  const header=session.requestHeader();assert.ok(header);
  const old=host.tokenMeter.measure(session),proposed=host.tokenMeter.measure(session,{...header,config:{...header.config,model:'small'}});
  assert.equal(old.baseline.kind,'usage');assert.ok(old.totalTokens>=32768);
  assert.equal(proposed.baseline.kind,'estimated');assert.ok(proposed.totalTokens<22937,'the ordinary new-route estimate misses the real density');
  const changed=mode==='header-change'||mode==='surface-change';
  model.mode=changed?'good':mode;assert.equal((await client.context.remote.session.selectModel({sessionId:sid,provider:'dense-only',model:'small'})).ok,true);
  const infoEntered=Promise.withResolvers<void>(),infoRelease=Promise.withResolvers<void>();
  const resolveInfo=host.llm.resolveModelInfo.bind(host.llm);let waiting=changed;
  host.llm.resolveModelInfo=async(...args)=>{if(waiting&&args[1]==='small'){waiting=false;infoEntered.resolve();await infoRelease.promise;}return resolveInfo(...args);};
  t.after(()=>infoRelease.resolve());
  const current='CURRENT QUESTION: 项目代号是什么？';await send(current);
  if(changed){
    await infoEntered.promise;
    if(mode==='header-change')session.append('request/header',{header:{...header,config:{...header.config,maxTokens:128}},reason:'change'});
    else{
      const turnStart=events().findLast(e=>e.type==='turn/start');assert.ok(turnStart);
      const nodes=session.surface.nodes.filter(seq=>seq<turnStart.seq&&session.eventAt(seq)?.type!=='system/message');assert.ok(nodes.length);
      await host.compaction.compactRegion(nodes[0]!,nodes.at(-1)!,resolved.agent);
    }
    infoRelease.resolve();
  }
  if(mode==='cancel'){await model.summaryEntered.promise;await binding.session.cancel();}
  await end(3);
  const summaries=model.calls.filter(c=>c.purpose==='compaction');assert.equal(summaries.length,mode==='header-change'?0:1);
  for(const summary of summaries){assert.equal(summary.model,'large','the fitting previous model summarizes its own ended history');
    assert.ok(summary.messages.every(m=>!m.content.some(b=>b.type==='text'&&b.text===current)));}
  const committed=events().filter(e=>e.type==='compaction/summary');assert.equal(committed.length,mode==='good'||mode==='surface-change'?1:0);
  if(mode==='good'){
    assert.equal(events().findLast(e=>e.type==='turn/end')?.data.reason.kind,'completed');
    const main=model.calls.filter(c=>c.purpose!=='compaction').at(-1)!;assert.equal(main.model,'small');
    assert.ok(main.messages.some(m=>m.source?.kind==='compact-checkpoint'));
    assert.equal(main.messages.filter(m=>m.content.some(b=>b.type==='text'&&b.text===current)).length,1);
    await send('下一轮，负责人叫什么？');await end(4);assert.equal(model.calls.filter(c=>c.purpose==='compaction').length,1);
  }else{
    assert.equal(events().findLast(e=>e.type==='turn/end')?.data.reason.kind,mode==='cancel'?'aborted':'error');
    assert.equal(session.requestHeader()?.config.model,'large','no rejected target header is committed');
    assert.equal(model.calls.some(c=>c.purpose!=='compaction'&&c.model==='small'),false,'summary failure must not dispatch the oversized target');
    model.mode='good';assert.equal((await client.context.remote.session.selectModel({sessionId:sid,provider:'dense-only',model:'large'})).ok,true);
    await send('换回大窗口，下一轮继续。');await end(4);assert.equal(events().findLast(e=>e.type==='turn/end')?.data.reason.kind,'completed');
  }
  assert.equal(binding.sessionId,sid);
});
