import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {createServer,type ServerResponse} from 'node:http';
import {mkdir,mkdtemp,rm} from 'node:fs/promises';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {startAssistantHost} from '../src/host/host.ts';
import {companyHostOptions,parseCompanyModelConfig} from '../src/host/company-model.ts';
import {createTestClient} from './support/client.ts';
import {inProcessCarrier,publishedClientModules,waitFor} from './support/runtime.ts';
import type {StreamChunk} from '@deepseek-ai/dsh-llm';

type Scenario='server-once'|'server-persistent'|'auth'|'invalid'|'timeout-once'|'transport-once'|'concurrent'|'good';
async function fixture(t:TestContext,initial:Scenario){
  let mode=initial,counts=0,generations=0,closedTimedOutCounter=false;
  const held=new Set<ServerResponse>();
  const server=createServer(async(req,res)=>{
    let text='';for await(const chunk of req)text+=chunk;const body=JSON.parse(text);
    if(req.url==='/tokenize'){
      const index=++counts;
      if(mode==='timeout-once'&&index===1){held.add(res);res.once('close',()=>{held.delete(res);closedTimedOutCounter=true;});return;}
      if(mode==='transport-once'&&index===1){req.socket.destroy();return;}
      if(mode==='server-persistent'||mode==='server-once'&&index===1){res.writeHead(503).end('PRIVATE UPSTREAM BODY');return;}
      if(mode==='auth'||mode==='concurrent'&&JSON.stringify(body.messages).includes('isolated failure')){res.writeHead(401).end('PRIVATE AUTH BODY');return;}
      res.writeHead(200,{'content-type':'application/json'}).end(mode==='invalid'?'PRIVATE INVALID BODY':JSON.stringify({count:1000,max_model_len:65536}));return;
    }
    assert.equal(req.url,'/v1/chat/completions');generations++;
    res.writeHead(200,{'content-type':'text/event-stream'}).end(`data: ${JSON.stringify({id:'controlled',model:'preflight-model',choices:[{index:0,delta:{content:'RECOVERED'},finish_reason:'stop'}]})}\n\ndata: [DONE]\n\n`);
  });
  await new Promise<void>(done=>server.listen(0,'127.0.0.1',done));
  const base=fileURLToPath(new URL('../../.artifacts/token-preflight-recovery/',import.meta.resolve('@gcsa-aegis/assistant/package.json')));
  await mkdir(base,{recursive:true});const root=await mkdtemp(join(base,'profile-'));
  const host=await startAssistantHost({...companyHostOptions(root,parseCompanyModelConfig({baseURL:`http://127.0.0.1:${(server.address() as {port:number}).port}/v1`,model:'preflight-model',contextWindow:65536,authentication:'none'})),skills:false,contextualTitles:false});
  const carrier=inProcessCarrier(host),client=await createTestClient(carrier.transport,publishedClientModules());
  await waitFor(client.connection.generation,v=>v!==undefined);const sid=await client.sessions.create(),ref=client.sessions.retain(sid,{source:'assistantView'}),binding=await ref.ready;
  t.after(async()=>{for(const response of held)response.destroy();ref.release();await client.dispose();await carrier.dispose();await host.fiber.dispose();server.closeAllConnections();await new Promise<void>(done=>server.close(()=>done()));assert.equal(dirname(resolve(root)),resolve(base));await rm(root,{recursive:true,force:true});});
  const events=()=>binding.eventSource.getSnapshot().entries.map(e=>e.event);
  const send=async(text='ordinary question')=>{assert.equal((await binding.session.prompt([{type:'text',text}],'queue')).ok,true);};
  const finish=async(turn=1)=>{await waitFor(binding.eventSource,()=>events().some(e=>e.type==='turn/end'&&e.data.turn===turn),'preflight formal terminal',30_000);return events().findLast(e=>e.type==='turn/end'&&e.data.turn===turn)!;};
  return {host,binding,events,send,finish,counts:()=>counts,generations:()=>generations,timedOutClosed:()=>closedTimedOutCounter,setMode(next:Scenario){mode=next;}};
}
for(const scenario of ['server-once','timeout-once','transport-once'] as const)test(`transient final-payload preflight ${scenario} uses one official retry before generation`,{timeout:40_000},async t=>{
  const f=await fixture(t,scenario);await f.send();const end=await f.finish();assert.equal(end.type==='turn/end'&&end.data.reason.kind,'completed');
  assert.equal(f.counts(),2);assert.equal(f.generations(),1,'a failed count never sends an estimated generation');
  const retries=f.events().filter(e=>e.type==='llm/retry');assert.equal(retries.length,1);assert.equal(retries[0]!.data.failure.code,scenario==='timeout-once'?'TIMEOUT':scenario==='transport-once'?'TRANSPORT':'SERVER');
  assert.equal(f.events().filter(e=>e.type==='turn/start').length,1);assert.doesNotMatch(JSON.stringify(retries),/PRIVATE/);
  if(scenario==='timeout-once')assert.equal(f.timedOutClosed(),true);
});
for(const scenario of ['auth','invalid','server-persistent'] as const)test(`preflight ${scenario} closes with its real category and no generated answer`,{timeout:15_000},async t=>{
  const f=await fixture(t,scenario);await f.send();const end=await f.finish();assert.ok(end.type==='turn/end'&&end.data.reason.kind==='error');
  assert.equal(end.data.reason.error.code,scenario==='auth'?'AUTH':scenario==='invalid'?'TOKEN_COUNT_UNAVAILABLE':'SERVER');
  assert.equal(f.counts(),scenario==='server-persistent'?2:1);assert.equal(f.generations(),0);assert.equal(f.events().filter(e=>e.type==='llm/retry').length,scenario==='server-persistent'?1:0);
  assert.doesNotMatch(JSON.stringify(end),/PRIVATE/);
});
test('Stop during preflight retry backoff prevents a second count and a subsequent question still works',{timeout:15_000},async t=>{
  const f=await fixture(t,'server-once');await f.send();await waitFor(f.binding.eventSource,()=>f.events().some(e=>e.type==='llm/retry'),'official preflight retry');
  const retry=f.events().find(e=>e.type==='llm/retry')!;assert.ok(retry.type==='llm/retry');assert.equal((await f.binding.session.cancel()).ok,true);
  const end=await f.finish();assert.equal(end.type==='turn/end'&&end.data.reason.kind,'aborted');await delay(retry.data.delayMs+100);
  assert.equal(f.counts(),1);assert.equal(f.generations(),0);f.setMode('good');await f.send('new question after Stop');const recovered=await f.finish(2);
  assert.equal(recovered.type==='turn/end'&&recovered.data.reason.kind,'completed');assert.equal(f.generations(),1);
});
test('parallel title-sized and ordinary request preflights keep their own failure identity',{timeout:15_000},async t=>{
  const f=await fixture(t,'concurrent');
  const run=async(text:string,maxTokens:number)=>{const chunks:StreamChunk[]=[];for await(const chunk of f.host.llm.stream({provider:'aegis-company',model:'preflight-model',maxTokens,messages:[{role:'user',content:[{type:'text',text}]}]}))chunks.push(chunk);return chunks;};
  const [bad,good]=await Promise.all([run('isolated failure',32),run('ordinary good',100)]);
  assert.ok(bad.some(c=>c.type==='finish'&&c.reason.kind==='error'&&c.reason.failure.code==='AUTH'));
  assert.ok(good.some(c=>c.type==='text-delta'&&c.text==='RECOVERED'));assert.equal(good.some(c=>c.type==='finish'&&c.reason.kind==='error'),false);
  assert.equal(f.generations(),1);
});
