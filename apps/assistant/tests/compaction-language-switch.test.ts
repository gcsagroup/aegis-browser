import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp,rm} from 'node:fs/promises';
import {join,dirname,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {LlmAdapter,type GenerateOptions,type StreamChunk} from '@deepseek-ai/dsh-llm';
import {startAssistantHost} from '../src/host/host.ts';
import {createTestClient} from './support/client.ts';
import {inProcessCarrier,publishedClientModules,waitFor} from './support/runtime.ts';

// Regression for the real Native/Ollama counterexample: Chinese history was
// below chars/4 pressure after an envelope change, but its provider usage was
// already above the selected small window. These are controlled LLM replies;
// the Host, canonical-envelope gate, meter and checkpoint transaction are real.
class LanguageModel extends LlmAdapter {
  calls:GenerateOptions[]=[];
  override async listModels(provider:string){return ['large','small'].map(id=>({provider,id,name:id}));}
  override async resolveModel(provider:string,model:string){return {provider,id:model,name:model,context:{contextWindow:model==='large'?65536:32768}};}
  override async *stream(options:GenerateOptions):AsyncIterable<StreamChunk>{
    this.calls.push(options);
    const summary=options.purpose==='compaction';
    const text=summary?'旅行记录摘要：总预算1880元，目的地桂林。':'已记下。';
    yield {type:'block-start',index:0,blockType:'text'};
    yield {type:'text-delta',index:0,text};
    yield {type:'block-end',index:0,block:{type:'text',text}};
    // A fixed sample, based on the order of real source inputs, not the meter
    // implementation under test. A summary contains no fabricated usage.
    if(!summary)yield {type:'usage',usage:{inputTokens:options.messages.some(message=>message.source?.kind==='compact-checkpoint')?1024
      :this.calls.filter(c=>c.purpose!=='compaction').length===1?16200:32400,outputTokens:8}};
    yield {type:'finish',reason:{kind:'stop'}};
  }
}

test('Chinese historical pressure survives changing model without reusing another tokenizer usage',{timeout:30000},async t=>{
  const base=tmpdir(),root=await mkdtemp(join(base,'aegis-language-pressure-')),model=new LanguageModel();
  const host=await startAssistantHost({dataRoot:root,skills:false,contextualTitles:false,model:{provider:'language-only',model:'large'},
    prepare(ctx){ctx.inject(['llm'],child=>child.llm.registerAdapter(['language-only'],model));}});
  const carrier=inProcessCarrier(host),client=await createTestClient(carrier.transport,publishedClientModules());
  let release=()=>{};
  t.after(async()=>{release();await client.dispose();await carrier.dispose();await host.fiber.dispose();assert.equal(dirname(resolve(root)),resolve(base));await rm(root,{recursive:true,force:true});});
  await waitFor(client.connection.generation,value=>value!==undefined);
  const sid=await client.sessions.create(),reference=client.sessions.retain(sid,{source:'assistantView'}),binding=await reference.ready;release=()=>reference.release();
  const events=()=>binding.eventSource.getSnapshot().entries.map(row=>row.event);
  const send=async(text:string,turn:number)=>{
    const submission=binding.session.beginSubmission({mode:'queue',text,attachments:[]});
    assert.equal((await binding.session.prompt([{type:'text',text}],'queue',undefined,submission.requestId)).ok,true);
    await waitFor(binding.eventSource,()=>events().some(event=>event.type==='turn/end'&&event.data.turn===turn),'formal turn end');
    await waitFor(binding.session,state=>!state.running);
    assert.equal(events().findLast(event=>event.type==='turn/end')?.data.reason.kind,'completed');
  };
  for(let turn=1;turn<=2;turn++)await send('旅行总预算1880元，目的地桂林。'+('广州桂林南宁柳州梧州佛山肇庆清远。').repeat(880),turn);
  assert.equal(model.calls.length,2,'large route has no pressure-driven summary');
  const resolved=await host.sessionController.resolveAgent(sid);assert.ok('agent'in resolved);const session=resolved.agent.session;
  const header=session.requestHeader();assert.ok(header);
  const proposed=host.tokenMeter.measure(session,{...header,config:{...header.config,model:'small'}});
  assert.notEqual(proposed.baseline.kind,'usage','other model usage must not become an exact new-route baseline');
  assert.ok(proposed.totalTokens>=22937,'Chinese history must trigger the target 32K pressure check');
  const selected=await client.context.remote.session.selectModel({sessionId:sid,provider:'language-only',model:'small'});assert.equal(selected.ok,true);
  const question='前面说的旅行总预算上限是多少？';await send(question,3);
  const summaries=model.calls.filter(call=>call.purpose==='compaction');assert.equal(summaries.length,1);
  assert.ok(summaries[0]!.messages.every(message=>!message.content.some(block=>block.type==='text'&&block.text===question)));
  assert.equal(events().filter(event=>event.type==='compaction/summary').length,1);
  assert.ok(model.calls.at(-1)!.messages.some(message=>message.source?.kind==='compact-checkpoint'));
  assert.equal(binding.sessionId,sid);
});
