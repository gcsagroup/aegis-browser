import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {createServer,type ServerResponse} from 'node:http';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve,sep} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {credentialRef} from '@deepseek-ai/dsh-credentials';
import {Config as NativeConfig} from '@deepseek-ai/dsh-llm-pi-ai';
import {startAssistantHost} from '../src/host/host.ts';
import {createTestClient} from './support/client.ts';
import {inProcessCarrier,publishedClientModules,waitFor} from './support/runtime.ts';

type Scenario='defaults'|'first-event'|'midstream'|'persistent'|'auth'|'healthy'|'stop';
async function fixture(t:TestContext,scenario:Scenario){
 const root=await mkdtemp(join(tmpdir(),'aegis-product-recovery-')),sockets=new Set<import('node:net').Socket>();
 let requests=0,closed=false;
 const send=(res:ServerResponse,text:string,finish=false)=>{
  res.write('data: '+JSON.stringify({id:'controlled',object:'chat.completion.chunk',model:'fixture',
   choices:[{index:0,delta:{content:text},finish_reason:finish?'stop':null}]})+'\n\n');
  if(finish)res.end('data: [DONE]\n\n');
 };
 const server=createServer(async(req,res)=>{
  req.resume();await new Promise<void>(yes=>req.on('end',yes));requests++;
  assert.equal(req.headers.authorization,'Bearer CONTROLLED_RECOVERY_KEY');
  if(scenario==='auth'){res.writeHead(401,{'content-type':'application/json'}).end('{"error":{"message":"invalid key"}}');return;}
  if(scenario==='persistent'||scenario==='stop'&&requests===1){res.writeHead(503,{'content-type':'application/json'}).end('{"error":{"message":"unavailable"}}');return;}
  res.writeHead(200,{'content-type':'text/event-stream'});res.flushHeaders();
  if(requests===1&&(scenario==='first-event'||scenario==='midstream')){
   res.once('close',()=>{closed=true;});if(scenario==='midstream')send(res,'ABANDONED_PARTIAL');return;
  }
  if(scenario==='healthy')for(let i=0;i<6;i++){send(res,'part ');await delay(80);}
  send(res,'RECOVERED',true);
 });
 server.on('connection',socket=>{sockets.add(socket);socket.on('close',()=>sockets.delete(socket));});
 await new Promise<void>(yes=>server.listen(0,'127.0.0.1',yes));
 const address=server.address();assert.ok(address&&typeof address!=='string');
 let host=await startAssistantHost({dataRoot:root,skills:false,contextualTitles:false});
 t.after(async()=>{await host.fiber.dispose();for(const socket of sockets)socket.destroy();
  await new Promise<void>(yes=>server.close(()=>yes()));const p=resolve(root);assert.ok(p.startsWith(resolve(tmpdir())+sep));await rm(p,{recursive:true,force:true});});
 const key=credentialRef('AEGIS_CONTROLLED_RECOVERY');await host.credentials.set(key,'CONTROLLED_RECOVERY_KEY');
 const profile={api:'openai-completions',baseURL:`http://127.0.0.1:${address.port}/v1`,apiKeyEnv:key,
  timeoutMs:100,streamIdleTimeoutMs:500,models:[{id:'fixture',contextWindow:32768,maxTokens:512}]};
 const put=async(value:object)=>{const row=host.settings.describe().find(row=>row.ns==='model-providers')!;
  await host.settings.mutate('model-providers',[{op:'set',path:['providers','controlled'],value}],row.revision);};
 await put(profile);await host.agentDefaultModel.saveSelection({provider:'controlled',model:'fixture'});
 const connect=async()=>{
  const carrier=inProcessCarrier(host),client=await createTestClient(carrier.transport,publishedClientModules());
  await waitFor(client.connection.generation,value=>value!==undefined);
  const sid=await client.sessions.create(),ref=client.sessions.retain(sid,{source:'assistantView'}),binding=await ref.ready;
  t.after(async()=>{ref.release();await client.dispose();await carrier.dispose();});
  return {binding,events:()=>binding.eventSource.getSnapshot().entries.map(row=>row.event)};
 };
 return {profile,put,connect,host:()=>host,requests:()=>requests,closed:()=>closed,
  async reopen(){await host.fiber.dispose();host=await startAssistantHost({dataRoot:root,skills:false,contextualTitles:false});}};
}

test('product recovery default covers existing missing policies without mutating official schema or saved settings',{timeout:25000},async t=>{
 const f=await fixture(t,'defaults');
 const prepared=()=>f.host().llm.prepareCall({provider:'controlled',model:'fixture'});
 let policy=(await prepared()).retryPolicy;assert.ok(policy?.mode==='normal');assert.equal(policy.maxRetries,1);
 assert.equal(NativeConfig({providers:{controlled:f.profile}}).providers.get().controlled?.retryPolicy,undefined,
  'the product must not mutate the shared native schema');
 const before=await readFile(f.host().settings.documentPath,'utf8');await f.reopen();
 policy=(await prepared()).retryPolicy;assert.ok(policy?.mode==='normal');assert.equal(policy.maxRetries,1);
 assert.equal(await readFile(f.host().settings.documentPath,'utf8'),before,'cold recovery must not rewrite the stored profile');
 for(const retryPolicy of [{mode:'normal',maxRetries:0},{mode:'normal',maxRetries:5},{mode:'always'}]){
  await f.put({...f.profile,retryPolicy});const actual=(await prepared()).retryPolicy;
  assert.equal(actual?.mode,retryPolicy.mode);if(actual?.mode==='normal')assert.equal(actual.maxRetries,retryPolicy.maxRetries);
 }
 await f.put({...f.profile,retryPolicy:{mode:'normal',maxRetries:0}});const captured=await prepared();
 await f.put(f.profile);policy=(await prepared()).retryPolicy;assert.ok(policy?.mode==='normal');assert.equal(policy.maxRetries,1);
 assert.ok(captured.retryPolicy?.mode==='normal');assert.equal(captured.retryPolicy.maxRetries,0,'already-prepared calls keep their captured registration');
 await assert.rejects(f.put({...f.profile,retryPolicy:{mode:'normal',maxRetries:-1}}));
 policy=(await prepared()).retryPolicy;assert.ok(policy?.mode==='normal');assert.equal(policy.maxRetries,1);
 assert.equal(f.requests(),0,'policy/default changes alone do not dispatch inference');
});

for(const scenario of ['first-event','midstream','persistent','auth','healthy','stop'] as const)test(
 'product-owned profile and official recovery: '+scenario,{timeout:30000},async t=>{
 const f=await fixture(t,scenario),client=await f.connect(),events=client.events;
 const end=()=>events().findLast(event=>event.type==='turn/end');
 assert.equal((await client.binding.session.prompt([{type:'text',text:'你好'}],'queue')).ok,true);
 if(scenario==='stop'){
  await waitFor(client.binding.eventSource,()=>events().some(event=>event.type==='llm/retry'),'official scheduled recovery');
  assert.equal((await client.binding.session.cancel()).ok,true);
 }
 await waitFor(client.binding.eventSource,()=>!!end(),'official terminal');
 if(scenario==='stop'){
  assert.equal(end()!.data.reason.kind,'aborted');await delay(650);assert.equal(f.requests(),1);
  assert.equal(events().filter(event=>event.type==='llm/retry-started').length,0);return;
 }
 assert.equal(end()!.data.reason.kind,scenario==='persistent'||scenario==='auth'?'error':'completed');
 const recovered=scenario==='first-event'||scenario==='midstream'||scenario==='persistent';
 assert.equal(f.requests(),recovered?2:1);assert.equal(events().filter(event=>event.type==='llm/retry').length,recovered?1:0);
 if(scenario==='first-event'||scenario==='midstream'){
  assert.equal(events().find(event=>event.type==='llm/retry')!.data.failure.code,'TIMEOUT');
  await waitFor(client.binding.session,()=>f.closed(),'retired HTTP attempt physically closed');
 }
 if(scenario==='midstream'){
  assert.ok(events().some(event=>event.type==='assistant/attempt'&&JSON.stringify(event).includes('ABANDONED_PARTIAL')));
  const answer=events().filter(event=>event.type==='assistant/message').map(event=>JSON.stringify(event)).join('');
  assert.match(answer,/RECOVERED/);assert.doesNotMatch(answer,/ABANDONED_PARTIAL/);
 }
});
