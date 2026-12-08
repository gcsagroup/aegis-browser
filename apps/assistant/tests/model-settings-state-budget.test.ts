import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname,resolve,join} from 'node:path';
import {randomBytes} from 'node:crypto';
import {startAssistantHost} from '../src/host/host.ts';
import {createModelSettings} from '../src/host/model-settings.ts';
import {listenAssistantApp} from '../src/server/app.ts';
import type {AssistantProviderDraft,ModelSettingsRequest} from '../src/model-settings.ts';

const RESPONSE_BYTES=256*1024;
const size=(value:object)=>Buffer.byteLength(JSON.stringify(value),'utf8');
const models=(count:number)=>Array.from({length:count},(_,i)=>({id:'model-'+i,name:'M'.repeat(32),contextWindow:32768,maxTokens:4096,images:false}));
const draft=(name:string):AssistantProviderDraft=>({name,api:'openai-completions',baseURL:'https://model.example.test/v1',auth:'key',apiKey:'TEST_ONLY_STATE_BUDGET',models:models(900)});

test('three individually valid bulk saves cannot commit a state the Native settings carrier cannot read', {timeout:25000}, async t=>{
  const home=await mkdtemp(join(tmpdir(),'aegis-state-budget-'));let host:Awaited<ReturnType<typeof startAssistantHost>>|undefined,app:Awaited<ReturnType<typeof listenAssistantApp>>|undefined;
  t.after(async()=>{try{await app?.dispose();}finally{try{await host?.fiber.dispose();}finally{assert.equal(dirname(resolve(home)),resolve(tmpdir()));await rm(home,{recursive:true,force:true});}}});
  host=await startAssistantHost({dataRoot:home,skills:false,contextualTitles:false});const owner=host,token=randomBytes(32).toString('hex');app=await listenAssistantApp(host,token);const origin=app.origin;
  const rpc=async(input:ModelSettingsRequest)=>{
    const body=JSON.stringify(input);assert.ok(Buffer.byteLength(body)<=128*1024,'each attempted request fits the real Native admission limit');
    const response=await fetch(origin+'/settings/models',{method:'POST',headers:{Origin:'chrome://settings',Authorization:'Bearer '+token,'content-type':'application/json'},body,signal:AbortSignal.timeout(10000)});
    assert.equal(response.status,200);const raw=await response.text();assert.ok(Buffer.byteLength(raw)<=RESPONSE_BYTES,'every returned envelope fits the real Native response carrier');
    return JSON.parse(raw) as Awaited<ReturnType<ReturnType<typeof createModelSettings>['handle']>>;
  };
  const initial=await rpc({op:'state'});assert.ok(initial.ok&&initial.state);let state=initial.state;
  for(const name of ['One','Two']){const saved=await rpc({op:'save',revision:state.revision,draft:draft(name)});assert.ok(saved.ok&&saved.state);state=saved.state;}
  assert.equal(state.providers.length,2);const before=await readFile(owner.settings.documentPath,'utf8');
  let credentialWrites=0;const original=owner.credentials.set.bind(owner.credentials);owner.credentials.set=async(...args)=>{credentialWrites++;return original(...args);};
  try {
    const refused=await rpc({op:'save',revision:state.revision,draft:draft('Three')});assert.ok(!refused.ok);assert.equal(refused.code,'MODEL_LIMIT');
    assert.equal(credentialWrites,0,'a prospective oversized public state is rejected before allocating a credential');
    assert.equal(await readFile(owner.settings.documentPath,'utf8'),before,'no provider/default write is allowed before response admission');
    const after=await rpc({op:'state'});assert.ok(after.ok&&after.state);assert.deepEqual(after.state,state);
  } finally {owner.credentials.set=original;}
});

test('an already oversized official configuration returns a bounded MODEL_LIMIT instead of an oversized success', {timeout:20000}, async t=>{
  const home=await mkdtemp(join(tmpdir(),'aegis-old-state-budget-'));let host:Awaited<ReturnType<typeof startAssistantHost>>|undefined;
  t.after(async()=>{try{await host?.fiber.dispose();}finally{assert.equal(dirname(resolve(home)),resolve(tmpdir()));await rm(home,{recursive:true,force:true});}});
  host=await startAssistantHost({dataRoot:home,skills:false,contextualTitles:false});const manager=createModelSettings(host);
  const route=(name:string)=>({displayName:name,api:'openai-completions',baseURL:'https://model.example.test/v1',models:models(900).map(({images:_,...model})=>({...model,input:['text']}))});
  const providers=Object.fromEntries([1,2,3].map(n=>['aegis-user-00000000-0000-4000-8000-'+String(n).padStart(12,'0'),route('Old '+n)]));
  // Existing profiles/other official settings writers can predate this facade guard.
  const descriptor=host.settings.describe().find(row=>row.ns==='model-providers')!;
  await host.settings.mutate('model-providers',[{op:'set',path:['providers'],value:providers}],descriptor.revision);
  const before=await readFile(host.settings.documentPath,'utf8'),state=await manager.handle({op:'state'});
  assert.ok(!state.ok);assert.equal(state.code,'MODEL_LIMIT');assert.ok(size(state)<1024);assert.equal(await readFile(host.settings.documentPath,'utf8'),before);
});

test('changing the default refuses a longer route when its full public state would cross the carrier budget', {timeout:20000}, async t=>{
  const home=await mkdtemp(join(tmpdir(),'aegis-default-state-budget-'));let host:Awaited<ReturnType<typeof startAssistantHost>>|undefined;
  t.after(async()=>{try{await host?.fiber.dispose();}finally{assert.equal(dirname(resolve(home)),resolve(tmpdir()));await rm(home,{recursive:true,force:true});}});
  host=await startAssistantHost({dataRoot:home,skills:false,contextualTitles:false});const manager=createModelSettings(host);
  const a='aegis-user-00000000-0000-4000-8000-000000000001',b='aegis-user-00000000-0000-4000-8000-000000000002',longId='L'.repeat(512);
  const model=(id:string)=>({id,name:id,contextWindow:32768,maxTokens:4096,input:['text']});
  const filler=Array.from({length:600},(_,i)=>model('filler-'+i));
  const providers={[a]:{displayName:'Route',api:'openai-completions',baseURL:'https://model.example.test/v1',models:[model('short'),model(longId)]},
    [b]:{displayName:'Existing filler',api:'openai-completions',baseURL:'https://model.example.test/v1',models:filler}};
  const descriptor=host.settings.describe().find(row=>row.ns==='model-providers')!;
  await host.settings.mutate('model-providers',[{op:'set',path:['providers'],value:providers}],descriptor.revision);
  await host.agentDefaultModel.saveSelection({provider:a,model:'short'});
  let current=await manager.handle({op:'state'});assert.ok(current.ok&&current.state);
  // Keep the existing state readable while making the target default identity too long.
  // Padding changes valid model IDs only, through the official settings writer.
  let remaining=RESPONSE_BYTES-200-size(current);
  assert.ok(remaining>0);
  for(const row of filler){const add=Math.min(512-row.id.length,remaining);row.id+='x'.repeat(add);remaining-=add;if(!remaining)break;}
  assert.equal(remaining,0);
  const revision=host.settings.describe().find(row=>row.ns==='model-providers')!.revision;
  await host.settings.mutate('model-providers',[{op:'set',path:['providers',b,'models'],value:filler}],revision);
  current=await manager.handle({op:'state'});assert.ok(current.ok&&current.state);assert.ok(size(current)<RESPONSE_BYTES);
  const short=await manager.handle({op:'default',id:a,model:'short'});assert.ok(short.ok,'an unchanged short default still fits with its full notice');assert.ok(size(short)<=RESPONSE_BYTES);
  const before=await readFile(host.settings.documentPath,'utf8'),selection=host.agentDefaultModel.currentSelection();
  const result=await manager.handle({op:'default',id:a,model:longId});assert.ok(!result.ok);assert.equal(result.code,'MODEL_LIMIT');
  assert.deepEqual(host.agentDefaultModel.currentSelection(),selection);assert.equal(await readFile(host.settings.documentPath,'utf8'),before);
});

test('save admission counts the Host name=id normalization instead of only the smaller draft', {timeout:20000}, async t=>{
  const home=await mkdtemp(join(tmpdir(),'aegis-normalized-state-budget-'));let host:Awaited<ReturnType<typeof startAssistantHost>>|undefined;
  t.after(async()=>{try{await host?.fiber.dispose();}finally{assert.equal(dirname(resolve(home)),resolve(tmpdir()));await rm(home,{recursive:true,force:true});}});
  host=await startAssistantHost({dataRoot:home,skills:false,contextualTitles:false});const manager=createModelSettings(host);
  const initial=await manager.handle({op:'state'});assert.ok(initial.ok&&initial.state);
  const saved=await manager.handle({op:'save',revision:initial.state.revision,draft:draft('Existing')});assert.ok(saved.ok&&saved.state);
  const noNames:AssistantProviderDraft={...draft('Long IDs without names'),models:models(900).map(({name:_,...model},i)=>({...model,id:'long-'+i+'x'.repeat(60)}))};
  const input={op:'save' as const,revision:saved.state.revision,draft:noNames};assert.ok(size(input)<128*1024);
  const before=await readFile(host.settings.documentPath,'utf8'),result=await manager.handle(input);
  assert.ok(!result.ok);assert.equal(result.code,'MODEL_LIMIT');assert.equal(await readFile(host.settings.documentPath,'utf8'),before);
  const after=await manager.handle({op:'state'});assert.ok(after.ok&&after.state);assert.deepEqual(after.state,saved.state);
});

test('first-default commit with a lost receipt is budgeted with both the new default and the longer notice before any write', {timeout:25000}, async t=>{
  const home=await mkdtemp(join(tmpdir(),'aegis-default-receipt-budget-'));let host:Awaited<ReturnType<typeof startAssistantHost>>|undefined;
  t.after(async()=>{try{await host?.fiber.dispose();}finally{assert.equal(dirname(resolve(home)),resolve(tmpdir()));await rm(home,{recursive:true,force:true});}});
  host=await startAssistantHost({dataRoot:home,skills:false,contextualTitles:false});const owner=host,manager=createModelSettings(owner);
  const read=async()=>{const result=await manager.handle({op:'state'});assert.ok(result.ok&&result.state);return result.state;};
  const small:AssistantProviderDraft={...draft('Small'),models:[{id:'small',contextWindow:32768,maxTokens:4096,images:false}]};
  const normal=await manager.handle({op:'save',revision:(await read()).revision,draft:small});assert.ok(normal.ok&&normal.state&&normal.notice);
  await owner.agentDefaultModel.saveSelection({provider:'',model:''});
  const original=owner.configEditor.edit.bind(owner.configEditor);let defaultWrites=0;
  const loseDefaultReceipt:typeof owner.configEditor.edit=async(entry,change)=>{
    await original(entry,change);
    if(entry.options.id==='agent-default-model'){defaultWrites++;throw Error('TEST_ONLY_DEFAULT_COMMIT_RECEIPT_LOST');}
  };
  owner.configEditor.edit=loseDefaultReceipt;
  const lost=await manager.handle({op:'save',revision:(await read()).revision,draft:{...small,name:'Commit then lose receipt'}});
  owner.configEditor.edit=original;assert.ok(lost.ok&&lost.state&&lost.notice);assert.equal(defaultWrites,1);
  assert.equal(lost.state.default.model,'small','the controlled fault must happen after the real default commit');
  assert.ok(Buffer.byteLength(lost.notice)>Buffer.byteLength(normal.notice));
  await owner.agentDefaultModel.saveSelection({provider:'',model:''});
  const fillerId='aegis-user-00000000-0000-4000-8000-000000000001';
  const filler=Array.from({length:600},(_,i)=>({id:'filler-'+i,name:'Filler '+i,contextWindow:32768,maxTokens:4096,input:['text']}));
  await owner.settings.mutate('model-providers',[{op:'set',path:['providers'],value:{[fillerId]:{displayName:'Existing',api:'openai-completions',baseURL:'https://model.example.test/v1',models:filler}}}],(await read()).revision);
  const current=await read(),newId='aegis-user-00000000-0000-4000-8000-000000000002',longId='L'.repeat(512);
  const next:AssistantProviderDraft={...small,name:'Long default',models:[{id:longId,contextWindow:32768,maxTokens:4096,images:false}]};
  const projected={...current,revision:Number.MAX_SAFE_INTEGER,providers:[...current.providers,{id:newId,name:next.name,api:next.api,baseURL:next.baseURL,auth:'key',keyConfigured:false,
    models:[{id:longId,name:longId,contextWindow:32768,maxTokens:4096,images:false}]}],default:{provider:newId,model:longId}};
  let remaining=RESPONSE_BYTES-10-size({ok:true,state:projected,notice:normal.notice});assert.ok(remaining>0);
  for(const row of filler){const add=Math.min(512-row.id.length,remaining);row.id+='x'.repeat(add);remaining-=add;if(!remaining)break;}assert.equal(remaining,0);
  await owner.settings.mutate('model-providers',[{op:'set',path:['providers',fillerId,'models'],value:filler}],current.revision);
  const ready=await read();assert.deepEqual(ready.default,{provider:'',model:''});const before=await readFile(owner.settings.documentPath,'utf8');
  defaultWrites=0;owner.configEditor.edit=loseDefaultReceipt;
  try{const refused=await manager.handle({op:'save',revision:ready.revision,draft:next});assert.ok(!refused.ok);assert.equal(refused.code,'MODEL_LIMIT');}
  finally{owner.configEditor.edit=original;}
  assert.equal(defaultWrites,0,'admission must refuse before attempting even a commit-then-throw default');
  assert.equal(await readFile(owner.settings.documentPath,'utf8'),before,'an after-write MODEL_LIMIT is too late');assert.deepEqual((await read()).default,{provider:'',model:''});
});
