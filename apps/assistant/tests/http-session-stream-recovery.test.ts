import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdir,mkdtemp,rm} from 'node:fs/promises';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay,setImmediate as tick} from 'node:timers/promises';
import type {GenerateOptions,StreamChunk} from '@deepseek-ai/dsh-llm';
import type {SessionId} from '@deepseek-ai/dsh-session/types';
import {startAssistantHost} from '../src/host/host.ts';
import {listenAssistantApp} from '../src/server/app.ts';
import {createAssistantHttpTransport} from '../src/client/http-transport.ts';
import {createTestClient} from './support/client.ts';
import {FixtureModel,publishedClientModules,waitFor} from './support/runtime.ts';

// Actual TCP bridge and the published official Client, with a controlled model.
// The only injected failure is one already-successful HTTP read's delivery.
// This is not a real-network or real-model acceptance test.
for(const fault of ['fetch','body','invalid-json'] as const)
test(`F1 official session follow ${fault} preserves the right recovery boundary`,{timeout:20000},async t=>{
  const base=fileURLToPath(new URL('../.artifacts/session-stream-recovery/',import.meta.url));
  await mkdir(base,{recursive:true});const home=await mkdtemp(join(base,'profile-'));
  const entered=Promise.withResolvers<void>(),release=Promise.withResolvers<void>(),dropped=Promise.withResolvers<void>();
  const question='CONTROLLED-ONE-INPUT',answer='恢复后只出现一次的正式正文';
  class Model extends FixtureModel{
    override async *stream(options:GenerateOptions):AsyncIterable<StreamChunk>{
      this.calls.push(options);entered.resolve();
      await release.promise;
      options.signal?.throwIfAborted();
      yield {type:'block-start',index:0,blockType:'text'};
      yield {type:'block-end',index:0,block:{type:'text',text:answer}};
      yield {type:'finish',reason:{kind:'stop'}};
    }
  }
  const model=new Model(),host=await startAssistantHost({dataRoot:home,skills:false,contextualTitles:false,
    model:{provider:'session-stream-only',model:'fixture'},
    prepare(ctx){ctx.inject(['llm'],child=>child.llm.registerAdapter(['session-stream-only'],model));}});
  const token='7'.repeat(64),app=await listenAssistantApp(host,token);
  const endpoints=new Map<string,string>();let armed=false,prompts=0,followOpens=0,dropCount=0;
  const fetch:typeof globalThis.fetch=async(input,init)=>{
    const request=new Request(input,init),path=new URL(request.url).pathname;
    const value:unknown=request.method==='POST'?await request.clone().json():undefined;
    if(path==='/bridge/api/session/prompt')prompts++;
    if(path==='/bridge/stream/open'){
      assert.ok(value&&typeof value==='object'&&'id'in value&&typeof value.id==='string'
        &&'endpoint'in value&&typeof value.endpoint==='string');
      endpoints.set(value.id,value.endpoint);if(value.endpoint==='session/follow')followOpens++;
    }
    const headers=new Headers(request.headers);headers.set('origin',app.origin);
    const response=await globalThis.fetch(request,{headers,redirect:'error'});
    if(path==='/bridge/stream/read'&&armed&&value&&typeof value==='object'&&'ids'in value
      &&Array.isArray(value.ids)&&value.ids.some(id=>typeof id==='string'&&endpoints.get(id)==='session/follow')){
      armed=false;dropCount++;assert.equal(response.status,200,'the real Host completed the selected read');
      await response.arrayBuffer();dropped.resolve();
      if(fault==='fetch')throw new TypeError('CONTROLLED physical read delivery failure');
      if(fault==='body')return new Response(new ReadableStream({start(controller){
        controller.error(new TypeError('CONTROLLED physical body failure'));
      }}),{headers:{'content-type':'application/json'}});
      return new Response('{not-json',{headers:{'content-type':'application/json'}});
    }
    return response;
  };
  const carrier=await createAssistantHttpTransport({token,baseURL:app.origin,fetch});
  const client=await createTestClient(carrier.transport,publishedClientModules());
  let reference:ReturnType<typeof client.sessions.retain>|undefined;
  t.after(async()=>{release.resolve();reference?.release();await client.dispose();await carrier.dispose();
    await app.dispose();await host.fiber.dispose();assert.equal(dirname(resolve(home)),resolve(base));
    await rm(home,{recursive:true,force:true});});
  await waitFor(client.connection.generation,generation=>generation!==undefined);
  const sid=await client.sessions.create();reference=client.sessions.retain(sid,{source:'assistantView'});
  const binding=await reference.ready;
  await waitFor(binding.session,state=>state.openState==='open');
  assert.equal(followOpens,1,'one original official history follow');
  const submission=binding.session.beginSubmission({mode:'queue',text:question,attachments:[]});
  assert.equal((await binding.session.prompt([{type:'text',text:question}],'queue',undefined,submission.requestId)).ok,true);
  await entered.promise;armed=true;
  assert.equal(await Promise.race([dropped.promise.then(()=>true),delay(2500,false)]),true,'the actual follow read must reach the fault');
  release.resolve();
  const session=host.sessions.get(sid as SessionId);assert.ok(session);
  const deadline=AbortSignal.timeout(4000);
  while(!session.snapshotEvents().some(event=>event.type==='turn/end'))await delay(10,undefined,{signal:deadline});
  const durable=session.snapshotEvents();
  assert.equal(durable.filter(event=>event.type==='user/message'&&event.data.source.kind==='user'
    &&'rpcId'in event.data.source&&event.data.source.rpcId===submission.requestId).length,1);
  assert.equal(durable.filter(event=>event.type==='assistant/message'
    &&event.data.message.content.some(part=>part.type==='text'&&part.text===answer)).length,1,'Host really completed one answer');
  assert.equal(prompts,1,'recovery must not resend a prompt');assert.equal(model.calls.length,1);
  assert.equal(dropCount,1);assert.equal(binding.sessionId,sid);
  t.diagnostic(JSON.stringify({fault,followOpens,prompts,modelCalls:model.calls.length,
    hostCompleted:true,clientOpenState:binding.session.getSnapshot().openState,
    clientRunning:binding.session.getSnapshot().running}));
  if(fault==='invalid-json'){
    await waitFor(binding.session,state=>state.openState==='error');
    await tick();
    assert.equal(followOpens,1,'invalid protocol is terminal, not a carrier retry');
    assert.ok(binding.session.getSnapshot().openError,'official terminal synchronization error must remain visible to consumers');
    return;
  }
  const visible=()=>binding.eventSource.getSnapshot().entries.filter(entry=>entry.event.type==='assistant/message'
    &&entry.event.data.message.content.some(part=>part.type==='text'&&part.text===answer));
  const reached=await waitFor(binding.eventSource,()=>visible().length===1,'completed answer after carrier recovery',2500)
    .then(()=>true,()=>false);
  assert.equal(reached,true,`official event source lost completed text after ${fault}; openState=${binding.session.getSnapshot().openState}; followOpens=${followOpens}`);
  assert.equal(visible().length,1);assert.ok(followOpens>=2,'official Gateway must reopen session/follow itself');
  assert.equal(binding.session.getSnapshot().openState,'open');
  assert.equal(prompts,1,'a recovered follow cannot replay the accepted input');assert.equal(model.calls.length,1);
  assert.equal(session.snapshotEvents().filter(event=>event.type==='user/message'&&event.data.source.kind==='user'
    &&'rpcId'in event.data.source&&event.data.source.rpcId===submission.requestId).length,1);
});
