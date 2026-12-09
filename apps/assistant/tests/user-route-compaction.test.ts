import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LlmAdapter, type GenerateOptions, type LlmModelInfo, type LlmResolvedModelInfo, type StreamChunk } from '@deepseek-ai/dsh-llm';
import { startAssistantHost, type AssistantHostOptions } from '../src/host/host.ts';
import { companyHostOptions, parseCompanyModelConfig } from '../src/host/company-model.ts';
import { createTestClient } from './support/client.ts';
import { inProcessCarrier, publishedClientModules, waitFor } from './support/runtime.ts';

// A controlled route outside the deployment modelPolicies. No real API/secret
// and no fabricated token-meter, pressure, summary transaction or terminal event.
class UserRouteFixture extends LlmAdapter {
  calls: GenerateOptions[] = [];
  override async listModels(provider: string): Promise<readonly LlmModelInfo[]> { return [{provider,id:'chat',name:'CONTROLLED USER ROUTE'}]; }
  override async resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    return {provider,id:model,name:'CONTROLLED USER ROUTE',context:{contextWindow:32768}};
  }
  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.calls.push(options); options.signal?.throwIfAborted();
    const text=options.purpose==='compaction'?'Historical verified fact: RETAINED-7319. Earlier user discussion is retained here.':'CONTROLLED USER ANSWER';
    yield {type:'block-start',index:0,blockType:'text'};
    yield {type:'text-delta',index:0,text};
    yield {type:'block-end',index:0,block:{type:'text',text}};
    yield {type:'finish',reason:{kind:'stop'}};
  }
}

for(const mode of ['no-deployment-seed','deployment-plus-user-route','explicit-disabled'] as const) {
  test('public compaction policy covers a non-deployment route: '+mode,{timeout:30000},async t=>{
    const base=fileURLToPath(new URL('../.artifacts/user-route-compaction/',import.meta.url));await mkdir(base,{recursive:true});
    const root=await mkdtemp(join(base,'profile-')),model=new UserRouteFixture();
    const deployment=mode==='deployment-plus-user-route'?companyHostOptions(root,parseCompanyModelConfig({
      baseURL:'http://127.0.0.1:1/v1',model:'unused-bootstrap',authentication:'none',contextWindow:32768})):undefined;
    const options:AssistantHostOptions={...deployment,dataRoot:root,skills:false,contextualTitles:false,
      model:{provider:'controlled-user-route',model:'chat'},
      ...mode==='explicit-disabled'?{compaction:{auto:false}}:{},
      prepare(ctx,onBudgetFact){deployment?.prepare?.(ctx,onBudgetFact);ctx.inject(['llm'],child=>{child.llm.registerAdapter(['controlled-user-route'],model);});}};
    const host=await startAssistantHost(options),carrier=inProcessCarrier(host),client=await createTestClient(carrier.transport,publishedClientModules());
    let release:()=>void=()=>{};
    t.after(async()=>{release();await client.dispose();await carrier.dispose();await host.fiber.dispose();
      assert.equal(dirname(resolve(root)),resolve(base));await rm(root,{recursive:true,force:true});});
    await waitFor(client.connection.generation,value=>value!==undefined);
    const sid=await client.sessions.create(),reference=client.sessions.retain(sid,{source:'assistantView'}),binding=await reference.ready;release=()=>reference.release();
    const events=()=>binding.eventSource.getSnapshot().entries.map(row=>row.event);
    const send=async(text:string,turn:number)=>{
      const submission=binding.session.beginSubmission({mode:'queue',text,attachments:[]});
      assert.equal((await binding.session.prompt([{type:'text',text}],'queue',undefined,submission.requestId)).ok,true);
      await waitFor(binding.eventSource,()=>events().some(event=>event.type==='turn/end'&&event.data.turn===turn),'official user-route turn end',20000);
      await waitFor(binding.session,state=>!state.running,'official user-route idle');
      const end=events().findLast(event=>event.type==='turn/end');assert.equal(end?.data.reason.kind,'completed');
    };
    // Each ordinary input fits this fixture's declared window individually;
    // the real SDK prices their cumulative history to create turn-3 pressure.
    for(let turn=1;turn<=2;turn++)await send('old-'+turn+' '+'detail '.repeat(8000)+' RETAINED-7319',turn);
    assert.equal(model.calls.length,2,'do not replace a short first turn or start a test-side summary');
    const current='CURRENT-QUESTION-EXACT: what was RETAINED-7319?';await send(current,3);
    const summaries=model.calls.filter(call=>call.purpose==='compaction');
    if(mode==='explicit-disabled') {
      assert.equal(summaries.length,0,'explicit auto:false wins over the public defaults');
      assert.equal(events().filter(event=>event.type==='compaction/summary').length,0);
      assert.equal(model.calls.length,3);return;
    }
    assert.equal(summaries.length,1,'a user route needs a fitting common policy instead of the SDK 65536-token headroom');
    assert.equal(events().filter(event=>event.type==='compaction/summary').length,1,'the official durable replacement actually committed');
    assert.equal(events().filter(event=>event.type==='compaction/start').length,1);
    assert.equal(events().filter(event=>event.type==='compaction/end').length,1);
    assert.ok(!summaries[0]!.messages.some(message=>message.content.some(block=>block.type==='text'&&block.text===current)),'the current question remains outside historical condensation');
    const main=model.calls.filter(call=>call.purpose!=='compaction').at(-1)!;
    assert.equal(main.messages.filter(message=>message.content.some(block=>block.type==='text'&&block.text===current)).length,1);
    assert.ok(main.messages.some(message=>message.source?.kind==='compact-checkpoint'&&message.content.some(block=>block.type==='text'&&block.text.includes('RETAINED-7319'))));
    assert.equal(binding.sessionId,sid);
    assert.equal(events().filter(event=>event.type==='user/message'&&event.data.source.kind==='user').length,3,'history remains visible in its original official session');
  });
}
