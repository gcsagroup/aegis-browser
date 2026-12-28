import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdir,mkdtemp,rm} from 'node:fs/promises';
import {join,dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {startAssistantHost} from '../src/host/host.ts';
import {createModelSettings,refreshSelectedModelMetadata} from '../src/host/model-settings.ts';
import type {AssistantProviderDraft,AssistantModelSettings} from '../src/model-settings.ts';

test('selected cloud metadata restores reasoning tiers and their real default without overriding manual declarations',{timeout:30000},async t=>{
  const base=fileURLToPath(new URL('../.artifacts/model-management/',import.meta.url));await mkdir(base,{recursive:true});const root=await mkdtemp(join(base,'selected-reasoning-'));
  const host=await startAssistantHost({dataRoot:root,skills:false,contextualTitles:false});
  t.after(async()=>{await host.fiber.dispose();assert.equal(dirname(resolve(root)),resolve(base));await rm(root,{recursive:true,force:true});});
  let thinking:unknown;
  t.mock.method(globalThis,'fetch',async(input:string|URL|Request)=>{
    assert.equal(String(input),'https://ollama.com/api/show','refresh must never invoke inference');
    return Response.json({capabilities:['completion','thinking'],...thinking?{thinking}:{}});
  });
  const manager=createModelSettings(host),initial=await manager.handle({op:'state'});assert.ok(initial.ok&&initial.state);
  const saved=await manager.handle({op:'save',revision:initial.state.revision,draft:{name:'Old cloud profile',api:'openai-completions',baseURL:'https://ollama.com/v1',auth:'key',apiKey:'CONTROLLED_METADATA_ONLY',models:[{id:'opaque-reasoning-model',contextWindow:65536,maxTokens:4096,images:false}]}});assert.ok(saved.ok&&saved.state);
  const provider=saved.state.providers[0]!.id,selection={provider,model:'opaque-reasoning-model'},info=()=>host.llm.resolveModelInfo(provider,selection.model);
  const descriptor=()=>host.settings.describe().find(row=>row.ns==='model-providers')!;
  assert.equal((await info()).reasoning,undefined,'the saved legacy model starts without reasoning metadata');
  for(const [declaration,levels,defaultEffort] of [
    [{values:[false,'low','high','max'],default:'high'},['off','low','high','max'],'high'],
    [{values:['low','medium','high'],default:'medium'},['low','medium','high'],'medium'],
    [{values:[false,true],default:true},['off','medium'],'medium'],
    [{values:[false],default:false},undefined,undefined],
    [{values:[false,true],default:true},['off','medium'],'medium'],
  ] as const){
    await host.settings.mutate('model-providers',[{op:'unset',path:['providers',provider,'models','0','reasoningEfforts']}],descriptor().revision);
    thinking=declaration;await refreshSelectedModelMetadata(host,selection);const resolved=await info();
    assert.deepEqual(resolved.reasoning?.efforts.map(level=>level.id),levels);assert.equal(resolved.reasoning?.defaultEffort,defaultEffort,'service default is not silently converted to off');
    assert.equal(resolved.context?.contextWindow,65536);assert.deepEqual(resolved.inputModalities,['text']);
    const before=descriptor().revision;await refreshSelectedModelMetadata(host,selection);assert.equal(descriptor().revision,before,'unchanged metadata does not rewrite settings');
  }
  const profiles=descriptor().value as {providers:Record<string,{models:object[]}>};
  await host.settings.mutate('model-providers',[{op:'set',path:['providers',provider,'models','0'],value:{...profiles.providers[provider]!.models[0],reasoningEfforts:{off:null,high:'high'},compat:{supportsDeveloperRole:true}}}],descriptor().revision);
  await refreshSelectedModelMetadata(host,selection);const manual=await info();assert.deepEqual(manual.reasoning?.efforts.map(level=>level.id),['off','high']);
  const retained=descriptor().value as {providers:Record<string,{models:{compat:{supportsDeveloperRole:boolean}}[]}>};assert.equal(retained.providers[provider]!.models[0]!.compat.supportsDeveloperRole,true);
  await host.settings.mutate('model-providers',[{op:'set',path:['providers',provider,'models','0','reasoningEfforts'],value:false}],descriptor().revision);
  await refreshSelectedModelMetadata(host,selection);assert.equal((await info()).reasoning,undefined,'explicit false is retained even with an earlier service-default marker');
  const revision=descriptor().revision;thinking={values:['invented'],default:'invented'};await refreshSelectedModelMetadata(host,selection);assert.equal(descriptor().revision,revision,'invalid service declarations retain current settings');
});

test('saving refreshed service metadata replaces stale image admission in warm and reopened official adapters', {timeout:40000}, async t=>{
  const base=fileURLToPath(new URL('../.artifacts/model-management/',import.meta.url));await mkdir(base,{recursive:true});
  const root=await mkdtemp(join(base,'image-metadata-'));
  let host=await startAssistantHost({dataRoot:root,skills:false,contextualTitles:false});
  t.after(async()=>{await host.fiber.dispose();assert.equal(dirname(resolve(root)),resolve(base));await rm(root,{recursive:true,force:true});});
  let manager=createModelSettings(host),mode:'text'|'vision'|'missing'|'hold'='text';
  let entered=Promise.withResolvers<void>();
  t.mock.method(globalThis,'fetch',async(input:string|URL|Request,init?:RequestInit)=>{
    assert.equal(String(input),'https://ollama.com/api/show','this regression sends metadata only, never inference');
    assert.equal(JSON.parse(init!.body as string).model,'opaque-image-model');
    if(mode==='hold'){
      entered.resolve();
      return new Promise<Response>((_resolve,reject)=>init!.signal!.addEventListener('abort',()=>reject(init!.signal!.reason),{once:true}));
    }
    return Response.json(mode==='missing'?{}:{capabilities:mode==='vision'?['completion','vision']:['completion'],
      model_info:{'general.architecture':'opaque','opaque.context_length':mode==='vision'?65536:8192}});
  });
  const state=async()=>{const result=await manager.handle({op:'state'});assert.ok(result.ok&&result.state);return result.state;};
  let current=await state();
  const original:AssistantProviderDraft={name:'Controlled metadata route',api:'openai-completions',baseURL:'https://ollama.com/v1',auth:'key',apiKey:'TEST_ONLY_IMAGE_METADATA_KEY',models:[{id:'opaque-image-model',contextWindow:8192,maxTokens:512,images:false}]};
  const save=async(draft:AssistantProviderDraft)=>{const result=await manager.handle({op:'save',draft,revision:current.revision});assert.ok(result.ok&&result.state,JSON.stringify(result));current=result.state;return current;};
  await save(original);const provider=current.providers[0]!.id;
  const resolved=()=>host.llm.resolveModelInfo(provider,'opaque-image-model');
  const prepared=()=>host.llm.prepareCall({provider,model:'opaque-image-model',maxTokens:128},new AbortController().signal);
  assert.deepEqual((await resolved()).inputModalities,['text']);assert.deepEqual((await prepared()).inputModalities,['text']);
  const edit=(s:AssistantModelSettings,images:boolean):AssistantProviderDraft=>({...original,id:provider,apiKey:'',models:s.providers[0]!.models.map(model=>({...model,images}))});
  // The draft intentionally still contains the old false value: save must not
  // discard the exact service's newly received vision declaration.
  mode='vision';await save(edit(current,false));
  assert.equal(current.providers[0]!.models[0]!.images,true);
  assert.equal(current.providers[0]!.models[0]!.contextWindow,65536,'service capacity replaces the old editor default');
  assert.equal(current.providers[0]!.models[0]!.maxTokens,512,'a larger context does not increase the output budget');
  assert.deepEqual((await resolved()).inputModalities,['text','image']);
  assert.equal((await resolved()).context?.contextWindow,65536);
  assert.deepEqual((await prepared()).inputModalities,['text','image']);
  assert.equal(current.providers[0]!.keyConfigured,true);
  assert.doesNotMatch(JSON.stringify(current),/TEST_ONLY_IMAGE_METADATA_KEY/);
  mode='missing';await save(edit(current,true));
  assert.equal(current.providers[0]!.models[0]!.images,true,'missing metadata cannot erase the current capability');
  assert.equal(current.providers[0]!.models[0]!.contextWindow,65536,'missing capacity cannot erase the current service capacity');
  const revision=current.revision;mode='hold';entered=Promise.withResolvers<void>();const controller=new AbortController();
  const pending=manager.handle({op:'save',draft:edit(current,true),revision},controller.signal);
  await entered.promise;controller.abort();const cancelled=await pending;assert.ok(!cancelled.ok&&cancelled.code==='CANCELLED');
  assert.equal((await state()).revision,revision,'cancelled metadata lookup cannot commit settings');
  mode='text';const smaller=edit(current,true);smaller.models[0]!.maxTokens=20000;await save(smaller);
  assert.equal(current.providers[0]!.models[0]!.images,false,'valid text-only service metadata must still disable images');
  assert.equal(current.providers[0]!.models[0]!.contextWindow,8192,'a valid smaller capacity refreshes in the reverse direction');
  assert.equal(current.providers[0]!.models[0]!.maxTokens,8192,'an output budget larger than the refreshed window is clamped');
  assert.deepEqual((await resolved()).inputModalities,['text']);assert.deepEqual((await prepared()).inputModalities,['text']);
  mode='vision';await save(edit(current,false));await host.fiber.dispose();
  host=await startAssistantHost({dataRoot:root,skills:false,contextualTitles:false});manager=createModelSettings(host);
  assert.equal((await state()).providers[0]!.models[0]!.images,true);
  assert.deepEqual((await resolved()).inputModalities,['text','image']);assert.deepEqual((await prepared()).inputModalities,['text','image']);
});

test('selected official metadata refresh repairs a warm stale route without replacing a concurrent edit or committing after cancellation', {timeout:40000}, async t=>{
  const base=fileURLToPath(new URL('../.artifacts/model-management/',import.meta.url));await mkdir(base,{recursive:true});
  const root=await mkdtemp(join(base,'selected-metadata-'));
  const host=await startAssistantHost({dataRoot:root,skills:false,contextualTitles:false});
  t.after(async()=>{await host.fiber.dispose();assert.equal(dirname(resolve(root)),resolve(base));await rm(root,{recursive:true,force:true});});
  let metadata:object={},status=200,calls=0,pause:ReturnType<typeof Promise.withResolvers<void>>|undefined;
  let entered=Promise.withResolvers<void>();
  t.mock.method(globalThis,'fetch',async(input:string|URL|Request,init?:RequestInit)=>{
    assert.equal(String(input),'https://ollama.com/api/show');calls++;
    if(pause){entered.resolve();await pause.promise;init!.signal!.throwIfAborted();}
    return Response.json(metadata,{status});
  });
  const manager=createModelSettings(host),initial=await manager.handle({op:'state'});assert.ok(initial.ok&&initial.state);
  const save=await manager.handle({op:'save',revision:initial.state.revision,draft:{name:'Stale capability',api:'openai-completions',baseURL:'https://ollama.com/v1',auth:'key',apiKey:'TEST_ONLY_METADATA_KEY',models:[{id:'opaque',contextWindow:32768,maxTokens:4096,images:false}]}});
  assert.ok(save.ok&&save.state);const provider=save.state.providers[0]!.id,selection={provider,model:'opaque'};
  assert.deepEqual((await host.llm.resolveModelInfo(provider,'opaque')).inputModalities,['text']);
  metadata={capabilities:['completion','vision'],model_info:{'general.architecture':'opaque','opaque.context_length':262144}};calls=0;
  await refreshSelectedModelMetadata(host,selection);
  assert.equal(calls,1,'only the selected model is queried, not the directory');
  const fresh=await host.llm.resolveModelInfo(provider,'opaque');assert.deepEqual(fresh.inputModalities,['text','image']);assert.equal(fresh.context?.contextWindow,262144);
  const descriptor=()=>host.settings.describe().find(row=>row.ns==='model-providers')!;
  const before=descriptor();metadata={capabilities:['completion'],model_info:{'general.architecture':'opaque','opaque.context_length':8192}};
  pause=Promise.withResolvers<void>();entered=Promise.withResolvers<void>();
  const cancelled=new AbortController(),pending=refreshSelectedModelMetadata(host,selection,cancelled.signal);
  await entered.promise;cancelled.abort();pause.resolve();await assert.rejects(pending);
  assert.equal(descriptor().revision,before.revision);
  pause=Promise.withResolvers<void>();entered=Promise.withResolvers<void>();
  const competing=refreshSelectedModelMetadata(host,selection);await entered.promise;
  await host.settings.mutate('model-providers',[{op:'set',path:['providers',provider,'displayName'],value:'Newer user edit'}],descriptor().revision);
  const editRevision=descriptor().revision;pause.resolve();await assert.rejects(competing);
  assert.equal(descriptor().revision,editRevision,'the old lookup cannot overwrite a concurrent user edit');
  assert.equal((await host.llm.resolveModelInfo(provider,'opaque')).context?.contextWindow,262144);
  pause=undefined;await refreshSelectedModelMetadata(host,selection);
  assert.equal((await host.llm.resolveModelInfo(provider,'opaque')).context?.contextWindow,8192);
  const previousCalls=calls;await refreshSelectedModelMetadata(host,{provider:'deployment',model:'opaque'});
  assert.equal(calls,previousCalls,'deployment/private endpoints are not searched or assigned another service credential');
  const {sessionId}=await host.sessionController.create({});let auxiliaryCalls=0;
  host.localVision.ready=async()=>{auxiliaryCalls++;return true;};
  host.localVision.observe=async()=>{auxiliaryCalls++;throw Error('a metadata failure must never trigger local fallback');};
  const revision=descriptor().revision;
  for(const failureStatus of [200,401,503]){
    metadata={};status=failureStatus;
    const confirmation=await refreshSelectedModelMetadata(host,selection);
    assert.equal(confirmation.imageCapabilityConfirmed,false);
    await assert.rejects(host.sessionController.prompt({sessionId,requestId:('unknown-image-cap-'+failureStatus) as import('@deepseek-ai/dsh-api-session-controller/types').SessionRequestId,
      mode:'queue',content:[{type:'image',mediaType:'image/png',data:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg=='}]},AbortSignal.timeout(5000)),
      (e:unknown)=>!!e&&typeof e==='object'&&'details'in e&&(e.details as {reason?:string}).reason==='IMAGE_CAPABILITY_UNCONFIRMED');
  }
  assert.equal(auxiliaryCalls,0);assert.equal(descriptor().revision,revision);
});
