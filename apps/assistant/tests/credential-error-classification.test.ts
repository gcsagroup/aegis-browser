import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import type {SessionId} from '@deepseek-ai/dsh-session/types';
import {createServer} from 'node:http';
import {mkdir,mkdtemp,rm,readFile} from 'node:fs/promises';
import {resolve,dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {probeModel,ModelProbeError} from '../src/host/model-probe.ts';
import {startAssistantHost} from '../src/host/host.ts';
import {createModelSettings} from '../src/host/model-settings.ts';
import {listenAssistantApp} from '../src/server/app.ts';
import {openAppTestPage} from './support/app-page.ts';
import {diagnosticLog} from '../src/host/diagnostic-export.ts';
import {createModelRequestDiagnosticSink} from '../src/host/model-request-diagnostics.ts';
import {modelFailureNotice} from '../src/client/transcript.ts';
import {taskProgress} from '../src/client/task-progress.ts';

const profileBase=fileURLToPath(new URL('../.artifacts/credential-classification/',import.meta.url));
async function rootFor(){await mkdir(profileBase,{recursive:true});return mkdtemp(join(profileBase,'profile-'));}
async function removeRoot(root:string){assert.equal(dirname(resolve(root)),resolve(profileBase));await rm(root,{recursive:true,force:true});}
async function endpoint(t:TestContext){
 let requests=0;const server=createServer((req,res)=>{requests++;req.resume();res.writeHead(200,{'content-type':'text/event-stream'}).end('data: '+JSON.stringify({id:'credential-fixture',model:'fixture',choices:[{index:0,delta:{role:'assistant',content:'15'},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n');});
 await new Promise<void>(done=>server.listen(0,'127.0.0.1',done));t.after(async()=>{server.closeAllConnections();await new Promise<void>(done=>server.close(()=>done()));});
 const address=server.address();assert.ok(address&&typeof address==='object');return {baseURL:'http://127.0.0.1:'+address.port+'/v1',count:()=>requests};
}

test('official draft adapter identifies malformed credentials before HTTP and caller cancellation keeps priority',{timeout:15000},async t=>{
 const server=await endpoint(t);
 for(const apiKey of ['TEST_ONLY_中文_KEY','TEST_ONLY EMBEDDED SPACE','TEST_ONLY_\u200b_KEY']){
  const draft={api:'openai-completions',baseURL:server.baseURL,model:'fixture',apiKey,contextWindow:32768};
  await assert.rejects(probeModel(draft),(error:unknown)=>error instanceof ModelProbeError&&String(error.code)==='INVALID_CREDENTIAL'&&/格式/.test(error.message)&&!error.message.includes(apiKey));
  assert.equal(server.count(),0);
  const controller=new AbortController();controller.abort();await assert.rejects(probeModel(draft,controller.signal),(error:unknown)=>error instanceof ModelProbeError&&error.code==='CANCELLED');
 }
 assert.equal(server.count(),0);await probeModel({api:'openai-completions',baseURL:server.baseURL,model:'fixture',apiKey:'TEST_ONLY_VALID_KEY',contextWindow:32768});assert.equal(server.count(),1,'format errors neither borrow another key nor retry');
});

test('model discovery and draft testing preserve the same malformed credential code without HTTP',{timeout:20000},async t=>{
 const root=await rootFor(),server=await endpoint(t),host=await startAssistantHost({dataRoot:root,skills:false,contextualTitles:false});t.after(async()=>{await host.fiber.dispose();await removeRoot(root);});const settings=createModelSettings(host);
 const draft={name:'Controlled credential case',api:'openai-completions',baseURL:server.baseURL,auth:'key' as const,apiKey:'TEST_ONLY_中文_KEY',models:[{id:'fixture',contextWindow:32768,maxTokens:128,images:false}]};
 for(const op of ['discover','test']as const){const result=await settings.handle(op==='test'?{op,draft,model:'fixture'}:{op,draft:{...draft,name:'',models:[]}});assert.equal(result.ok,false);assert.equal(result.code,'INVALID_CREDENTIAL');assert.match(result.error??'',/格式/);assert.doesNotMatch(JSON.stringify(result),/TEST_ONLY|127\.0\.0\.1/);assert.equal(server.count(),0);}
});

test('saved malformed credential ends honestly without retry and correcting it restores the same real session',{timeout:30000},async t=>{
 const root=await rootFor(),server=await endpoint(t),host=await startAssistantHost({dataRoot:root,skills:false,contextualTitles:false});let app:Awaited<ReturnType<typeof listenAssistantApp>>|undefined,page:Awaited<ReturnType<typeof openAppTestPage>>|undefined;
 t.after(async()=>{await page?.close();await app?.dispose();await host.fiber.dispose();await removeRoot(root);});
 const settings=createModelSettings(host),initial=await settings.handle({op:'state'});assert.ok(initial.ok&&initial.state);
 const draft={name:'Controlled credential case',api:'openai-completions',baseURL:server.baseURL,auth:'key' as const,apiKey:'TEST_ONLY_中文_KEY',models:[{id:'fixture',contextWindow:32768,maxTokens:128,images:false}]};
 const saved=await settings.handle({op:'save',draft:{...draft,apiKey:'TEST_ONLY_INITIAL_VALID_KEY'},revision:initial.state.revision});assert.ok(saved.ok&&saved.state);const id=saved.state.providers[0]!.id;
 const token='9'.repeat(64);app=await listenAssistantApp(host,token);page=await openAppTestPage({origin:app.origin,token});const ui=page;
 await ui.wait(()=>!!ui.sessionId&&!ui.input.disabled&&!ui.button('model-toggle').disabled,'configured invalid-key session is ready');const sid=ui.sessionId;
 const beforeBad=await settings.handle({op:'state'});assert.ok(beforeBad.ok&&beforeBad.state);const madeBad=await settings.handle({op:'save',draft:{...draft,id},revision:beforeBad.state.revision});assert.ok(madeBad.ok);
 // A focused existing chat can keep its catalog while another settings view changes its credential.
 ui.edit('7加8呢');await ui.wait(()=>!ui.button('send').disabled,'invalid-key question is sendable');ui.button('send').click();const events=()=>host.sessions.get(sid as SessionId)!.snapshotEvents();
 await ui.wait(()=>events().some(e=>e.type==='turn/end')&&ui.element('messages').querySelector<HTMLElement>('.turn-notice')?.hidden===false,'credential failure is formally rendered',true);
 const end=events().find(e=>e.type==='turn/end')!;assert.ok(end.type==='turn/end'&&end.data.reason.kind==='error');assert.equal(end.data.reason.error?.code,'INVALID_CREDENTIAL');
 assert.match(ui.element('messages').querySelector('.turn-notice')!.textContent!,/Key.*格式/);assert.doesNotMatch(ui.element('messages').querySelector('.turn-notice')!.textContent!,/网络|代理|服务.*拒绝|TEST_ONLY/);
 assert.equal(server.count(),0);assert.equal(events().filter(e=>e.type==='llm/retry').length,0);assert.equal(events().filter(e=>e.type==='tool/call').length,0);
 const fresh=await settings.handle({op:'state'});assert.ok(fresh.ok&&fresh.state);const corrected=await settings.handle({op:'save',draft:{...draft,id,apiKey:'TEST_ONLY_VALID_KEY'},revision:fresh.state.revision});assert.ok(corrected.ok);
 ui.edit('7加8呢');await ui.wait(()=>!ui.button('send').disabled,'same SID can retry after explicit credential correction',true);ui.button('send').click();
 await ui.wait(()=>events().filter(e=>e.type==='turn/end').length===2&&ui.rows('assistant').some(text=>text?.includes('15'))&&!ui.element('status').classList.contains('error'),'corrected credential produces an official answer and clears the old failure',true);
 assert.equal(ui.sessionId,sid);assert.equal(server.count(),1);const last=events().filter(e=>e.type==='turn/end').at(-1)!;assert.ok(last.type==='turn/end'&&last.data.reason.kind==='completed');assert.deepEqual(ui.errors,[]);
});


test('a bad default catalog route stays isolated and an explicitly selected healthy route still works',{timeout:30000},async t=>{
 const root=await rootFor(),server=await endpoint(t),host=await startAssistantHost({dataRoot:root,skills:false,contextualTitles:false});let app:Awaited<ReturnType<typeof listenAssistantApp>>|undefined,page:Awaited<ReturnType<typeof openAppTestPage>>|undefined;
 t.after(async()=>{await page?.close();await app?.dispose();await host.fiber.dispose();await removeRoot(root);});const settings=createModelSettings(host),initial=await settings.handle({op:'state'});assert.ok(initial.ok&&initial.state);
 const draft={name:'Bad credential route',api:'openai-completions',baseURL:server.baseURL,auth:'key'as const,apiKey:'TEST_ONLY_中文_KEY',models:[{id:'fixture',contextWindow:32768,maxTokens:128,images:false}]};
 const bad=await settings.handle({op:'save',draft,revision:initial.state.revision});assert.ok(bad.ok&&bad.state);const badId=bad.state.providers[0]!.id;
 const catalog=await host.modelController.catalog();assert.equal(catalog.groups.length,0);assert.equal(catalog.failures.length,1);assert.equal(catalog.failures[0]!.id,badId);assert.equal(server.count(),0);
 const token='7'.repeat(64);app=await listenAssistantApp(host,token);page=await openAppTestPage({origin:app.origin,token});const ui=page;
 await ui.wait(()=>!!ui.sessionId&&!ui.button('model-toggle').disabled,'failed catalog still has a usable picker');const sid=ui.sessionId;ui.edit('7加8呢');assert.equal(ui.button('send').disabled,true,'bad default is not advertised as usable');ui.button('model-toggle').click();
 const hint=ui.element('model-picker').querySelector('.model-picker-hint');assert.ok(hint);assert.equal(hint.textContent,'有模型连接暂不可用，请打开设置检查。');assert.doesNotMatch(ui.element('model-picker').textContent!,/尚未配置模型|TEST_ONLY|AEGIS_MODEL/);
 const fresh=await settings.handle({op:'state'});assert.ok(fresh.ok&&fresh.state);const good=await settings.handle({op:'save',draft:{...draft,name:'Healthy route',apiKey:'TEST_ONLY_VALID_KEY'},revision:fresh.state.revision});assert.ok(good.ok&&good.state);const goodId=good.state.providers.find(p=>p.id!==badId)!.id;
 const mixed=await host.modelController.catalog();assert.deepEqual(mixed.groups.map(g=>g.id),[goodId]);assert.deepEqual(mixed.failures.map(f=>f.id),[badId]);assert.equal(server.count(),0);
 ui.dom.window.dispatchEvent(new ui.dom.window.Event('focus'));await ui.wait(()=>ui.element('model-picker').querySelectorAll('[role="menuitemradio"]').length===1,'healthy route is selectable despite the other failed catalog');
 const beforeChoice=await settings.handle({op:'state'});assert.ok(beforeChoice.ok&&beforeChoice.state);assert.equal(beforeChoice.state.default.provider,badId,'the healthy route must not silently replace the bad default');const healthyChoice=[...ui.element('model-picker').querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')].find(button=>button.dataset.modelKey===goodId+'/fixture');assert.ok(healthyChoice,'select the exact healthy provider, not a same-named model');healthyChoice.click();await ui.wait(()=>!ui.button('send').disabled,'explicit healthy choice is formally confirmed');ui.button('send').click();
 await ui.wait(()=>ui.rows('assistant').some(text=>text?.includes('15'))&&ui.button('stop').hidden,'healthy route completes after explicit choice');assert.equal(ui.sessionId,sid);assert.equal(server.count(),1);assert.deepEqual(ui.errors,[]);
});
for(const [code,expected]of [['INVALID_CREDENTIAL',/Key.*格式/],['MISSING_CREDENTIAL',/Key|凭据/]]as const)test('fixed formal credential presentation and diagnostics: '+code,async t=>{
 assert.match(modelFailureNotice(code),expected);assert.doesNotMatch(modelFailureNotice(code),/网络|代理|服务.*拒绝|稍后.*重试/);
 const canonical=JSON.stringify({type:'session',version:4,id:'session-12345678-1234-4234-8234-123456789abc',createdAt:1,cwd:'PRIVATE_PATH'})+'\n'+JSON.stringify({seq:1,time:2,type:'turn/end',data:{turn:1,reason:{kind:'error',error:{code,message:'PRIVATE_KEY_CANARY',credentialRef:'PRIVATE_REF'}}}})+'\n';
 const projected=diagnosticLog(canonical).trim().split('\n').map(line=>JSON.parse(line));assert.equal(projected[1].data.reason.error.code,code);assert.doesNotMatch(JSON.stringify(projected),/PRIVATE/);
 const root=await rootFor();t.after(()=>removeRoot(root));const sink=createModelRequestDiagnosticSink(root,root)!;await sink({phase:'model-finish',streamId:1,time:2,elapsedMs:1,finishKind:'error',code});await sink.flush();
 const lines=(await readFile(join(root,'runtime/model-request-facts.jsonl'),'utf8')).trim().split('\n').map(line=>JSON.parse(line));assert.equal(lines[0].code,code);
 const progress=taskProgress({searches:[],reads:[],tools:[],readCount:0,thinking:false,compacting:false,hasContext:false,modelRetry:{phase:'waiting',retry:1,maxRetries:1,code}});assert.match(progress,expected);assert.doesNotMatch(progress,/模型服务暂时不可用/);
});
test('billing failures are distinct from rate limits and never echo payloads', () => {
  for (const message of ['402 Payment Required TEST_SECRET','HTTP 402','{"code":"insufficient_balance"}']) {
    assert.match(modelFailureNotice('UNKNOWN',message),/余额不足/);
    assert.doesNotMatch(modelFailureNotice('UNKNOWN',message),/TEST_SECRET/);
  }
  assert.equal(modelFailureNotice('RATE_LIMIT','429 request 402'),modelFailureNotice('RATE_LIMIT'));
  assert.equal(modelFailureNotice('TRANSPORT','port 402'),modelFailureNotice('TRANSPORT'));
});
