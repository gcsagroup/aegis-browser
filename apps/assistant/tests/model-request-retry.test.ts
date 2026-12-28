import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {mkdir,mkdtemp,rm} from 'node:fs/promises';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {ToolCallId,resolveRetryPolicy,type GenerateOptions,type StreamChunk} from '@deepseek-ai/dsh-llm';
import type {} from '@deepseek-ai/dsh-llm-retry';
import {defineTool} from '@deepseek-ai/dsh-tools';
import {startAssistantHost} from '../src/host/host.ts';
import {createTestClient} from './support/client.ts';
import {FixtureModel,inProcessCarrier,publishedClientModules,waitFor} from './support/runtime.ts';

/** Controlled failures at the actual DSH request boundary, never a real-model acceptance result. */
class RetryFixture extends FixtureModel {
  constructor(readonly failureCode:string,readonly persistent=false,readonly backoff=20){super();}
  override providerRetryPolicy(){return resolveRetryPolicy({mode:'normal',maxRetries:1,
    backoff:{initialDelayMs:this.backoff,maxDelayMs:this.backoff,jitterRatio:0}},'retry-fixture');}
  override async *stream(options:GenerateOptions):AsyncIterable<StreamChunk>{
    this.calls.push(options);
    if(this.calls.length===1){
      yield {type:'block-start',index:0,blockType:'tool-call'};
      yield {type:'block-end',index:0,block:{type:'tool-call',id:ToolCallId('effect-once'),name:'fixture_effect',arguments:'{}'}};
      yield {type:'finish',reason:{kind:'tool-calls'}};return;
    }
    if(this.persistent||this.calls.length===2){yield {type:'finish',reason:{kind:'error',failure:{code:this.failureCode,message:'Controlled request failure'}}};return;}
    yield {type:'block-start',index:0,blockType:'text'};
    yield {type:'block-end',index:0,block:{type:'text',text:'The earlier tool result is preserved.'}};
    yield {type:'finish',reason:{kind:'stop'}};
  }
}
async function fixture(t:TestContext,model:RetryFixture){
  const base=fileURLToPath(new URL('../.artifacts/model-request-retry/',import.meta.url));
  await mkdir(base,{recursive:true});const root=await mkdtemp(join(base,'profile-'));let effects=0;
  const host=await startAssistantHost({dataRoot:root,model:{provider:'fixture-only',model:'fixture'},skills:false,
    prepare(ctx){ctx.inject(['llm'],child=>child.llm.registerAdapter(['fixture-only'],model));
      ctx.inject(['tools'],child=>child.tools.register(defineTool({name:'fixture_effect',description:'CONTROLLED TEST ONLY',parameters:{},
        output:{schema:{type:'string'},render:(_args:unknown,value:string)=>[{type:'text',text:value}]},
        async execute(){effects++;return 'Committed once';}})));}});
  const carrier=inProcessCarrier(host),client=await createTestClient(carrier.transport,publishedClientModules());
  await waitFor(client.connection.generation,value=>value!==undefined);
  const sid=await client.sessions.create(),ref=client.sessions.retain(sid,{source:'assistantView'}),binding=await ref.ready;
  t.after(async()=>{ref.release();await client.dispose();await carrier.dispose();await host.fiber.dispose();
    assert.equal(dirname(resolve(root)),resolve(base));await rm(root,{recursive:true,force:true});});
  const events=()=>binding.eventSource.getSnapshot().entries.map(row=>row.event);
  const start=async()=>{assert.equal((await binding.session.prompt([{type:'text',text:'Run the controlled check.'}],'queue')).ok,true);};
  const finish=async()=>{await waitFor(binding.eventSource,()=>events().some(e=>e.type==='turn/end'),'request recovery end');
    await waitFor(binding.session,state=>!state.running);return events().findLast(e=>e.type==='turn/end')!;};
  return {binding,events,start,finish,effects:()=>effects};
}
test('official request recovery preserves a completed tool without replaying it',{timeout:20_000},async t=>{
  const model=new RetryFixture('SERVER'),f=await fixture(t,model);await f.start();
  assert.equal((await f.finish()).data.reason.kind,'completed');assert.equal(model.calls.length,3);assert.equal(f.effects(),1);
  assert.equal(f.events().filter(e=>e.type==='llm/retry').length,1);
  assert.equal(f.events().filter(e=>e.type==='tool/call').length,1);
  assert.ok(model.calls.at(-1)!.messages.some(m=>m.role==='tool'&&JSON.stringify(m).includes('Committed once')));
});
for(const code of ['SERVER','AUTH','INVALID_CREDENTIAL','MISSING_CREDENTIAL'])test('official recovery remains bounded for '+code,{timeout:20_000},async t=>{
  const model=new RetryFixture(code,true),f=await fixture(t,model);await f.start();
  assert.equal((await f.finish()).data.reason.kind,'error');assert.equal(model.calls.length,code==='SERVER'?3:2);
  assert.equal(f.effects(),1);assert.equal(f.events().filter(e=>e.type==='llm/retry').length,code==='SERVER'?1:0);
});
test('stopping official backoff does not send another request or replay a tool',{timeout:20_000},async t=>{
  const model=new RetryFixture('TRANSPORT',true,1000),f=await fixture(t,model);await f.start();
  await waitFor(f.binding.eventSource,()=>f.events().some(e=>e.type==='llm/retry'),'scheduled retry');
  assert.equal((await f.binding.session.cancel()).ok,true);
  assert.equal((await f.finish()).data.reason.kind,'aborted');await delay(1100);
  assert.equal(model.calls.length,2);assert.equal(f.effects(),1);
  assert.equal(f.events().filter(e=>e.type==='llm/retry-started').length,0);
});
