import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {createServer} from 'node:http';
import {ReasoningEffortId} from '@deepseek-ai/dsh-llm';
import {mkdir,mkdtemp,rm} from 'node:fs/promises';
import {join,resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {startAssistantHost} from '../src/host/host.ts';
import {createModelSettings} from '../src/host/model-settings.ts';
import {listenAssistantApp} from '../src/server/app.ts';
import {openAppTestPage} from './support/app-page.ts';
import type {AssistantProviderDraft,AssistantModelSettings} from '../src/model-settings.ts';

async function setup(t:TestContext){
  const base=fileURLToPath(new URL('../.artifacts/model-removal/',import.meta.url));await mkdir(base,{recursive:true});
  const root=await mkdtemp(join(base,'home-')),pages:Awaited<ReturnType<typeof openAppTestPage>>[]=[],apps:Awaited<ReturnType<typeof listenAssistantApp>>[]=[];
  let generations=0;
  const server=createServer((req,res)=>{req.resume();
    if(req.url==='/v1/models'){res.setHeader('content-type','application/json');res.end(JSON.stringify({data:[{id:'fixture-model'}]}));return;}
    generations++;res.setHeader('content-type','text/event-stream');res.end('data: '+JSON.stringify({id:'controlled',model:'fixture-model',
      choices:[{index:0,delta:{role:'assistant',content:'15'},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n');
  });
  await new Promise<void>(done=>server.listen(0,'127.0.0.1',done));
  const boot=()=>startAssistantHost({dataRoot:root,skills:false,contextualTitles:false});
  let host=await boot(),manager=createModelSettings(host);
  const closeUi=async()=>{for(const page of pages.splice(0))await page.close();for(const app of apps.splice(0))await app.dispose();};
  t.after(async()=>{await closeUi();server.closeAllConnections();await new Promise<void>(done=>server.close(()=>done()));
    await host.fiber.dispose();assert.equal(dirname(resolve(root)),resolve(base));await rm(root,{recursive:true,force:true});});
  const state=async():Promise<AssistantModelSettings>=>{const result=await manager.handle({op:'state'});assert.ok(result.ok&&result.state);return result.state;};
  const draft:AssistantProviderDraft={name:'CONTROLLED model',api:'openai-completions',baseURL:`http://127.0.0.1:${(server.address() as {port:number}).port}/v1`,auth:'key',apiKey:'TEST_ONLY_REMOVAL_KEY',
    models:[{id:'fixture-model',contextWindow:32768,maxTokens:512,images:false}]};
  const add=async(name='CONTROLLED model')=>{const before=await state(),result=await manager.handle({op:'save',draft:{...draft,name},revision:before.revision});
    assert.ok(result.ok&&result.state);const provider=result.state.providers.find(row=>!before.providers.some(old=>old.id===row.id));assert.ok(provider);return provider.id;};
  const remove=async(id:string,revision?:number,signal?:AbortSignal)=>manager.handle({op:'remove',id,revision:revision??(await state()).revision},signal);
  return {get host(){return host;},get manager(){return manager;},get generations(){return generations;},state,add,remove,
    async page(){const app=await listenAssistantApp(host,'d'.repeat(64));apps.push(app);const page=await openAppTestPage({origin:app.origin,token:'d'.repeat(64)});pages.push(page);await page.wait(()=>!!page.sessionId,'official chat ready');return page;},
    async restart(){await closeUi();await host.sessionPersistence.flush();await host.fiber.dispose();host=await boot();manager=createModelSettings(host);return state();}};
}
const empty={provider:'',model:''};

test('removes sole default to an unconfigured sidebar and permits a fresh setup again',{timeout:30000},async t=>{
  const h=await setup(t),id=await h.add(),page=await h.page();page.edit('7加8呢');
  await page.wait(()=>!page.button('send').disabled,'configured sidebar can send');
  const removed=await h.remove(id);assert.ok(removed.ok&&removed.state,JSON.stringify(removed));assert.deepEqual(removed.state.default,empty);assert.deepEqual(removed.state.providers,[]);
  page.dom.window.dispatchEvent(new page.dom.window.Event('focus'));
  await page.wait(()=>page.button('send').disabled,'unconfigured sidebar disables sending');
  assert.equal(h.generations,0);const cold=await h.restart();assert.deepEqual(cold.default,empty);assert.deepEqual(cold.providers,[]);
  const replacement=await h.add('Replacement');assert.equal((await h.state()).default.provider,replacement);
  const fresh=await h.page();fresh.edit('7加8呢');await fresh.wait(()=>!fresh.button('send').disabled,'fresh configured chat can send');fresh.button('send').click();
  await fresh.wait(()=>fresh.rows('assistant').some(row=>row?.includes('15')),'controlled official model call responds');assert.equal(h.generations,1);
});

test('nondefault removal leaves default intact and removing a default never silently reroutes an old session',{timeout:30000},async t=>{
  const h=await setup(t),a=await h.add('First'),b=await h.add('Other');
  const {sessionId}=await h.host.sessionController.create({}),agent=h.host.agents.get(sessionId)!;agent.model.select({provider:a,model:'fixture-model'});
  assert.equal((await h.remove(b)).ok,true);assert.deepEqual((await h.state()).default,{provider:a,model:'fixture-model'});
  const c=await h.add('Remaining');assert.equal((await h.remove(a)).ok,true);const state=await h.state();assert.deepEqual(state.default,empty);assert.equal(state.providers[0]!.id,c);
  assert.deepEqual(agent.model.current(),{provider:a,model:'fixture-model'});await h.restart();
  const restored=await h.host.sessionController.resolveAgent(sessionId);assert.ok('agent'in restored);
  assert.deepEqual(restored.agent.model.current(),{provider:a,model:'fixture-model'});assert.deepEqual((await h.state()).default,empty);
});

test('stale provider revision is refused before any default clearing write',{timeout:30000},async t=>{
  const h=await setup(t),a=await h.add(),stale=(await h.state()).revision;await h.add('Concurrent provider');
  const edit=h.host.configEditor.edit.bind(h.host.configEditor);let clears=0;
  h.host.configEditor.edit=async(entry,change)=>{if(entry.options.id==='agent-default-model')clears++;return edit(entry,change);};
  try{const refused=await h.remove(a,stale);assert.ok(!refused.ok&&refused.code==='SETTINGS_CONFLICT');assert.equal(clears,0);assert.equal((await h.state()).default.provider,a);}
  finally{h.host.configEditor.edit=edit;}
});

for(const committed of [false,true])test('default clear '+(committed?'committed with lost receipt':'refused before commit')+' never proceeds to provider removal',{timeout:30000},async t=>{
  const h=await setup(t),a=await h.add(),edit=h.host.configEditor.edit.bind(h.host.configEditor);let removals=0,once=true;
  h.host.configEditor.edit=async(entry,change)=>{if(entry.options.id==='model-providers')removals++;
    if(entry.options.id==='agent-default-model'&&once){once=false;if(committed)await edit(entry,change);throw new Error('CONTROLLED default clear receipt failure');}
    return edit(entry,change);};
  try{const result=await h.remove(a);assert.ok(!result.ok);assert.match(result.error,/重新读取/);assert.equal(once,false,'actual clear write was attempted');assert.equal(removals,0);}
  finally{h.host.configEditor.edit=edit;}
  const state=await h.restart();assert.equal(state.providers[0]!.id,a);assert.deepEqual(state.default,committed?empty:{provider:a,model:'fixture-model'});
  assert.equal((await h.remove(a,state.revision)).ok,true);assert.deepEqual((await h.state()).providers,[]);
});

for(const committed of [false,true])test('provider removal '+(committed?'committed with lost receipt':'refused before commit')+' keeps a safe default and is resolved by cold reread',{timeout:30000},async t=>{
  const h=await setup(t),a=await h.add(),edit=h.host.configEditor.edit.bind(h.host.configEditor);let once=true;
  h.host.configEditor.edit=async(entry,change)=>{if(entry.options.id==='model-providers'&&once){once=false;if(committed)await edit(entry,change);throw new Error('CONTROLLED removal receipt failure');}return edit(entry,change);};
  try{const result=await h.remove(a);assert.ok(!result.ok);assert.match(result.error,/重新读取/);assert.equal(once,false,'actual removal write was attempted');assert.deepEqual((await h.state()).default,empty);}
  finally{h.host.configEditor.edit=edit;}
  const state=await h.restart();assert.deepEqual(state.default,empty);assert.equal(state.providers.some(row=>row.id===a),!committed);
  if(!committed){assert.equal((await h.remove(a,state.revision)).ok,true);assert.deepEqual((await h.state()).providers,[]);}
});

test('default clear and provider remove hold the existing shared Host configuration fence',{timeout:30000},async t=>{
  const h=await setup(t),a=await h.add(),b=await h.add('Second'),edit=h.host.configEditor.edit.bind(h.host.configEditor),entered=Promise.withResolvers<void>(),release=Promise.withResolvers<void>();
  h.host.configEditor.edit=async(entry,change)=>{if(entry.options.id==='agent-default-model'){entered.resolve();await release.promise;}return edit(entry,change);};
  const removal=h.remove(a);try{await entered.promise;const other=createModelSettings(h.host),result=await other.handle({op:'default',id:b,model:'fixture-model'});
    assert.ok(!result.ok&&result.code==='SETTINGS_BUSY');assert.equal((await h.state()).default.provider,a);
  }finally{release.resolve();h.host.configEditor.edit=edit;}
  assert.equal((await removal).ok,true);assert.deepEqual((await h.state()).default,empty);assert.deepEqual((await h.state()).providers.map(row=>row.id),[b]);
});

test('cancel observed after the default commit preserves the provider for an explicit retry',{timeout:30000},async t=>{
  const h=await setup(t),a=await h.add(),edit=h.host.configEditor.edit.bind(h.host.configEditor),canceled=new AbortController();let removals=0;
  h.host.configEditor.edit=async(entry,change)=>{if(entry.options.id==='model-providers')removals++;await edit(entry,change);if(entry.options.id==='agent-default-model')canceled.abort();};
  try{const result=await h.remove(a,undefined,canceled.signal);assert.ok(!result.ok&&result.code==='CANCELLED');assert.equal(removals,0);}
  finally{h.host.configEditor.edit=edit;}
  assert.deepEqual((await h.state()).default,empty);assert.equal((await h.state()).providers[0]!.id,a);
});

test('only a complete empty default pair bypasses route resolution and stale reasoning is cleared',{timeout:30000},async t=>{
  const h=await setup(t),a=await h.add();
  await assert.rejects(h.host.agentDefaultModel.saveSelection({provider:a,model:''}));
  await assert.rejects(h.host.agentDefaultModel.saveSelection({provider:'',model:'fixture-model'}));
  assert.equal((await h.state()).default.provider,a);
  await h.host.agentDefaultModel.saveSelection({...empty,reasoningEffort:ReasoningEffortId('medium')});assert.deepEqual((await h.state()).default,empty);
  assert.deepEqual((await h.restart()).default,empty);
});
