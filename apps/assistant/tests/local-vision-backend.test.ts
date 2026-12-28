import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {createHash} from 'node:crypto';
import {mkdtemp,mkdir,writeFile,readFile,rm,lstat,rename,symlink,unlink,readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve,sep,dirname} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {createServer} from 'node:http';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import type {ChildProcess,spawn} from 'node:child_process';
import {crc32,deflateSync} from 'node:zlib';
import {AttachmentId} from '@deepseek-ai/dsh-attachment';
import {LocalVisionAssets,LocalVisionError,type VisionPackage} from '../src/host/local-vision-assets.ts';
import {LocalVisionService} from '../src/host/local-vision.ts';
import {LocalVisionRuntime,type VisionRuntime} from '../src/host/local-vision-runtime.ts';
import {startAssistantHost} from '../src/host/host.ts';
import {FixtureModel} from './support/runtime.ts';

const zip=Buffer.from('UEsDBBQAAAAAACWygV3+WWAlJwAAACcAAAAQAAAAbGxhbWEtc2VydmVyLmV4ZWNvbnRyb2xsZWQgdGVzdCBmaXh0dXJlOyBuZXZlciBleGVjdXRlZFBLAwQUAAAAAAAlsoFdTtBQOh8AAAAfAAAAEQAAAG5lc3RlZC9oZWxwZXIuZGxsY29udHJvbGxlZCBoZWxwZXI7IG5ldmVyIGxvYWRlZFBLAQIUABQAAAAAACWygV3+WWAlJwAAACcAAAAQAAAAAAAAAAAAAACAAQAAAABsbGFtYS1zZXJ2ZXIuZXhlUEsBAhQAFAAAAAAAJbKBXU7QUDofAAAAHwAAABEAAAAAAAAAAAAAAIABVQAAAG5lc3RlZC9oZWxwZXIuZGxsUEsFBgAAAAACAAIAfQAAAKMAAAAAAA==','base64'),model=Buffer.from('test-model'),projector=Buffer.from('test-projector');
const asset=(name:string,data:Buffer)=>({name,url:'https://huggingface.co/test/'+name,bytes:data.length,sha256:createHash('sha256').update(data).digest('hex')});
const pack:VisionPackage={id:'fixture-vision',name:'Controlled local vision',runtime:asset('runtime.zip',zip),model:asset('model.gguf',model),projector:asset('projector.gguf',projector)};
const data=new Map([[pack.runtime.url,zip],[pack.model.url,model],[pack.projector.url,projector]]);
const fetchAssets:typeof fetch=async input=>{const bytes=data.get(String(input));assert.ok(bytes);return new Response(new Uint8Array(bytes),{headers:{'content-length':String(bytes.length)}});};
async function home(t:TestContext){const root=await mkdtemp(join(tmpdir(),'aegis-local-vision-test-'));t.after(async()=>{const p=resolve(root);assert.ok(p.startsWith(resolve(tmpdir())+sep)&&p.includes('aegis-local-vision-test-'));await rm(p,{recursive:true,force:true});});return root;}
async function settled(assets:LocalVisionAssets){for(let i=0;i<800;i++){const state=assets.snapshot();if(!state.jobId)return state;await delay(25);}throw Error('controlled installation did not settle');}
const signal=()=>AbortSignal.timeout(30000);
const error=(code:string)=>(value:unknown)=>value instanceof LocalVisionError&&value.code===code;

for(const code of [-1073741515,3221225781,1])test(`runtime exit ${code} keeps missing-dependency identity and can retry`,async t=>{
 const root=await home(t);let attempts=0;
 const runtime=new LocalVisionRuntime(async()=>({directory:root,executable:join(root,'llama-server.exe'),model:'unused',projector:'unused'}),
  {} as ConstructorParameters<typeof LocalVisionRuntime>[1],{spawn:((_exe,_args,options)=>{
   attempts++;assert.equal(options?.env?.PATH,[root,join(process.env.SystemRoot??'C:\\Windows','System32'),dirname(process.execPath)].join(';'));
   assert.equal(options?.env?.OPENAI_API_KEY,undefined,'the runtime does not inherit remote credentials');
   const child=Object.assign(new EventEmitter(),{stdout:new PassThrough(),stderr:new PassThrough(),pid:12345});
   setImmediate(()=>child.emit('exit',code));return child as unknown as ChildProcess;
  }) as typeof spawn});t.after(()=>runtime.dispose());
 for(let attempt=0;attempt<2;attempt++){
  await assert.rejects(runtime.observe(image,'Observe',signal()),error(code===1?'RUNTIME_FAILED':'DEPENDENCY_MISSING'));
  assert.equal(runtime.busy,false);assert.equal(runtime.phase,'installed');
  assert.deepEqual((await readdir(root)).filter(name=>name.startsWith('.runtime-')),[]);
 }assert.equal(attempts,2);
});

// 安装后要多次启动 Windows 原生 ZIP 校验。总时限覆盖整组操作，每次校验仍单独限时。
test('fixed package download verifies actual bytes, ZIP contents and installed runtime scope',{timeout:180000,skip:process.platform!=='win32'},async t=>{
 const root=await home(t),assets=new LocalVisionAssets(root,{package:pack,fetch:fetchAssets});t.after(()=>assets.dispose());
 assert.equal(assets.snapshot().installed,false);const first=assets.start();assert.equal(first.phase,'downloading');assert.ok(first.jobId);
 assert.throws(()=>assets.start(),error('BUSY'));
 const installed=await settled(assets);assert.equal(installed.installed,true);
 assert.equal(await readFile(assets.paths().model,'utf8'),'test-model');
 await writeFile(join(assets.paths().directory,'runtime','extra.dll'),'unexpected executable');
 assert.equal((await assets.verifyInstalled(signal())).installed,false,'an extra DLL is not the pinned runtime');
 await rm(join(assets.directory,'runtime','extra.dll'));
 assert.equal((await assets.verifyInstalled(signal())).installed,true,'clean original bytes are accepted');
 const elsewhere=join(root,'own-external-runtime');await rename(join(assets.directory,'runtime'),elsewhere);
 await symlink(elsewhere,join(assets.directory,'runtime'),'junction');
 assert.equal((await assets.verifyInstalled(signal())).installed,false,'an identical external runtime junction is not installed authority');
 await unlink(join(assets.directory,'runtime'));await rename(elsewhere,join(assets.directory,'runtime'));
 assert.equal((await assets.verifyInstalled(signal())).installed,true);
 await writeFile(assets.paths().model,'tampered');assert.equal((await assets.verifyInstalled(signal())).installed,false);
});

test('digest failure cannot extract or publish a package',{timeout:15000},async t=>{
 const root=await home(t);let extracted=0;
 const assets=new LocalVisionAssets(root,{package:pack,fetch:async()=>new Response(new Uint8Array(zip.length).fill(7)),extract:async()=>{extracted++;}});
 t.after(()=>assets.dispose());assets.start();const end=await settled(assets);
 assert.equal(end.installed,false);assert.equal(end.error?.code,'INTEGRITY');assert.equal(extracted,0);
 assert.equal(await lstat(assets.directory).catch(()=>undefined),undefined);
});

for(const failure of ['status','length'] as const)test('an early '+failure+' download rejection cancels its response and preserves the original error',{timeout:15000},async t=>{
 const root=await home(t);let cancels=0,extracted=0;
 const assets=new LocalVisionAssets(root,{package:pack,extract:async()=>{extracted++;},fetch:async()=>new Response(new ReadableStream<Uint8Array>({
  start(controller){controller.enqueue(new Uint8Array([1,2,3]));},cancel(){cancels++;throw Error('controlled cleanup rejection');},
 }),{status:failure==='status'?503:200,headers:failure==='length'?{'content-length':'1'}:{}})});
 t.after(()=>assets.dispose());assets.start();const end=await settled(assets);
 assert.equal(end.error?.code,failure==='status'?'DOWNLOAD_FAILED':'INTEGRITY');assert.equal(cancels,1);assert.equal(extracted,0);
 assert.equal(end.installed,false);assert.ok(!end.error?.message.includes('controlled cleanup rejection'));
});

test('cancel during a held extraction rejects its late install and stale cancellation cannot hit a replacement',{timeout:15000},async t=>{
 const root=await home(t),entered=Promise.withResolvers<void>(),release=Promise.withResolvers<void>();
 const assets=new LocalVisionAssets(root,{package:pack,fetch:fetchAssets,extract:async(_a,destination)=>{entered.resolve();await release.promise;await mkdir(destination);await writeFile(join(destination,'llama-server.exe'),'fixture');}});
 t.after(async()=>{release.resolve();await assets.dispose();});
 const first=assets.start();await entered.promise;assert.throws(()=>assets.cancel('other-job'),error('CONFLICT'));
 assets.cancel(first.jobId!);release.resolve();
 for(let i=0;i<200;i++){try{assets.start();break;}catch(e){assert.ok(error('BUSY')(e));await delay(5);}}
 const second=assets.snapshot();if(second.jobId)assert.notEqual(second.jobId,first.jobId);
 if(second.jobId){assert.throws(()=>assets.cancel(first.jobId!),error('CONFLICT'));assets.cancel(second.jobId);}
 await assets.dispose();assert.equal(await lstat(assets.directory).catch(()=>undefined),undefined);
});

const image={attachmentId:AttachmentId('12345678-1234-1234-1234-123456789abc'),mediaType:'image/png' as const,bytes:68,width:1,height:1};
async function serviceHarness(t:TestContext,root:string,observe:VisionRuntime['observe'],fetchOverride?:typeof fetch){
 const host=await startAssistantHost({dataRoot:root,skills:false,contextualTitles:false,model:{provider:'fixture-only',model:'fixture'},
  prepare(ctx){ctx.inject(['llm'],child=>child.llm.registerAdapter(['fixture-only'],new FixtureModel()));}});
 await host.get('localVision')?.dispose();let calls=0,stops=0;const faults={stop:false,dispose:false};
 const service=new LocalVisionService(host,{dataRoot:root},{assets:{package:pack,fetch:fetchOverride??fetchAssets,extract:async(_a,d)=>{await mkdir(d);await writeFile(join(d,'llama-server.exe'),'fixture');}},
  createRuntime:()=>({phase:'installed',busy:false,async observe(...args){calls++;return observe(...args);},async stop(){stops++;if(faults.stop)throw Error('controlled cleanup failure');},async dispose(){stops++;if(faults.dispose)throw Error('controlled runtime dispose failure');}})});
 t.after(async()=>{await service.dispose();await host.fiber.dispose();});
 await service.handleSettings({op:'vision-state'});
 return {host,service,faults,calls:()=>calls,stops:()=>stops,async install(){await service.handleSettings({op:'vision-download'});for(let i=0;i<300;i++){if(service.state().installed)return;await delay(10);}throw Error('fixture install not ready');}};
}

test('opt-in is Profile-local, download does not enable, and official settings survive cold reopen',{timeout:30000},async t=>{
 const root=await home(t),h=await serviceHarness(t,join(root,'one'),async()=> 'controlled observation');
 assert.equal(h.service.state().enabled,false);assert.equal(h.service.available(),false);
 await assert.rejects(h.service.handleSettings({op:'vision-enable',enabled:true,revision:0}),error('NOT_INSTALLED'));
 await h.install();assert.equal(h.service.state().enabled,false);assert.equal(h.calls(),0);
 await h.service.handleSettings({op:'vision-enable',enabled:true,revision:h.service.state().revision});assert.equal(h.service.available(),true);
 await assert.rejects(h.service.handleSettings({op:'vision-enable',enabled:false,revision:0}),error('CONFLICT'));
 const result=await h.service.observe({image,goal:'Describe visible controls',signal:signal()});assert.equal(result.text,'controlled observation');result.validate();
 await h.service.dispose();await h.host.fiber.dispose();
 const reopened=await serviceHarness(t,join(root,'one'),async()=> 'after cold reopen');assert.equal(reopened.service.state().enabled,true);
 const other=await serviceHarness(t,join(root,'two'),async()=> 'other profile');assert.equal(other.service.state().enabled,false);assert.equal(other.calls(),0);
});

test('explicit install opt-in keeps inference unavailable until verification and exact cancellation revokes consent',{timeout:30000},async t=>{
 const root=await home(t),entered=Promise.withResolvers<void>(),release=Promise.withResolvers<void>();
 t.after(()=>release.resolve());
 const h=await serviceHarness(t,root,async()=> 'must not run',async(...args)=>{entered.resolve();await release.promise;return fetchAssets(...args);});
 const started=await h.service.handleSettings({op:'vision-enable',enabled:true,revision:h.service.state().revision,downloadIfMissing:true});
 await entered.promise;
 assert.equal(started.enabled,true);assert.equal(started.installed,false);assert.ok(started.jobId);
 assert.equal(h.service.available(),false);assert.equal(h.calls(),0);
 await assert.rejects(h.service.handleSettings({op:'vision-cancel',jobId:'retired-job'}),error('CONFLICT'));
 assert.equal(h.service.state().enabled,true,'a foreign or old cancellation cannot revoke this opt-in');
 const cancelled=await h.service.handleSettings({op:'vision-cancel',jobId:started.jobId});
 assert.equal(cancelled.enabled,false);assert.equal(h.service.available(),false);
 release.resolve();
 for(let i=0;i<300&&h.service.state().jobId;i++)await delay(5);
 assert.equal(h.service.state().installed,false);assert.equal(h.service.state().enabled,false);assert.equal(h.calls(),0);
});

test('explicit install opt-in reuses completed installation and never downloads or infers again',{timeout:30000},async t=>{
 const root=await home(t);let downloads=0;
 const h=await serviceHarness(t,root,async()=> 'must not run',async(...args)=>{downloads++;return fetchAssets(...args);});
 const enabled=await h.service.handleSettings({op:'vision-enable',enabled:true,revision:h.service.state().revision,downloadIfMissing:true});
 assert.equal(enabled.enabled,true);
 for(let i=0;i<300&&!h.service.state().installed;i++)await delay(10);
 assert.equal(h.service.available(),true);assert.equal(downloads,3);assert.equal(h.calls(),0);
 await h.service.handleSettings({op:'vision-enable',enabled:false,revision:h.service.state().revision});
 await h.service.handleSettings({op:'vision-enable',enabled:true,revision:h.service.state().revision,downloadIfMissing:true});
 assert.equal(downloads,3);assert.equal(h.service.available(),true);assert.equal(h.calls(),0);
 const revision=h.service.state().revision;
 await assert.rejects(h.service.handleSettings({op:'vision-enable',enabled:true,revision:revision-1,downloadIfMissing:true}),error('CONFLICT'));
 await assert.rejects(h.service.handleSettings({op:'vision-enable',enabled:false,revision,downloadIfMissing:true}),error('INVALID_REQUEST'));
 await assert.rejects(h.service.handleSettings({op:'vision-enable',enabled:true,revision,downloadIfMissing:false}),error('INVALID_REQUEST'));
});

test('explicit install opt-in awaits the existing cold verification before deciding to download',{timeout:30000},async t=>{
 const root=await home(t),seed=await serviceHarness(t,root,async()=> 'seed');await seed.install();
 await seed.service.dispose();await seed.host.fiber.dispose();
 const prototype=LocalVisionAssets.prototype as unknown as {verifyDirectory(directory:string,signal:AbortSignal):Promise<void>};
 const original=prototype.verifyDirectory,entered=Promise.withResolvers<void>(),release=Promise.withResolvers<void>();
 t.after(()=>release.resolve());let downloads=0,checks=0;
 t.mock.method(prototype,'verifyDirectory',async function(this:LocalVisionAssets,target:string,signal:AbortSignal){
   if(target===join(root,'local-vision',pack.id)){checks++;entered.resolve();await release.promise;}
   return original.call(this,target,signal);
 });
 const h=await serviceHarness(t,root,async()=> 'must not run',async(...args)=>{downloads++;return fetchAssets(...args);});
 await entered.promise;let finished=false;
 const enabling=h.service.handleSettings({op:'vision-enable',enabled:true,revision:h.service.state().revision,downloadIfMissing:true}).finally(()=>{finished=true;});
 // Attach a rejection handler before the timing checkpoint so the old strict
 // schema produces a normal red assertion rather than an unhandled rejection.
 void enabling.catch(()=>{});
 await delay(20);assert.equal(finished,false);assert.equal(downloads,0);
 release.resolve();const state=await enabling;
 assert.equal(state.enabled,true);assert.equal(state.installed,true);assert.equal(checks,1);assert.equal(downloads,0);assert.equal(h.calls(),0);
});

test('aborting the settings caller after committed opt-in does not cancel the owned installation',{timeout:30000},async t=>{
 const root=await home(t),entered=Promise.withResolvers<void>(),release=Promise.withResolvers<void>(),caller=new AbortController();
 t.after(()=>release.resolve());
 const h=await serviceHarness(t,root,async()=> 'must not run',async(...args)=>{
   assert.notEqual(args[1]?.signal,caller.signal);entered.resolve();await release.promise;return fetchAssets(...args);
 });
 const state=await h.service.handleSettings({op:'vision-enable',enabled:true,revision:h.service.state().revision,downloadIfMissing:true},caller.signal);
 await entered.promise;caller.abort(new DOMException('Settings view closed','AbortError'));release.resolve();
 for(let i=0;i<300&&!h.service.state().installed;i++)await delay(10);
 assert.equal(h.service.state().enabled,true);assert.equal(h.service.state().revision,state.revision);
 assert.equal(h.service.available(),true);assert.equal(h.calls(),0);
});

for(const mode of ['ready','disabled','cancelled'] as const)test('cold observation readiness waits for the existing verification: '+mode,{timeout:30000},async t=>{
 const root=await home(t),seed=await serviceHarness(t,root,async()=> 'seed');await seed.install();
 await seed.service.handleSettings({op:'vision-enable',enabled:true,revision:seed.service.state().revision});
 await seed.service.dispose();await seed.host.fiber.dispose();
 // Hold the real verification boundary after verifyInstalled enters checking,
 // rather than preventing the state machine from entering its startup check.
 const prototype=LocalVisionAssets.prototype as unknown as {verifyDirectory(directory:string,signal:AbortSignal):Promise<void>};
 const original=prototype.verifyDirectory,entered=Promise.withResolvers<void>(),release=Promise.withResolvers<void>();
 const directory=join(root,'local-vision',pack.id);let checks=0;
 t.mock.method(prototype,'verifyDirectory',async function(this:LocalVisionAssets,target:string,signal:AbortSignal){
   if(target===directory){checks++;entered.resolve();await release.promise;}
   return original.call(this,target,signal);
 });
 t.after(()=>release.resolve());
 const reopened=await serviceHarness(t,root,async()=> 'fresh');await entered.promise;
 assert.equal(reopened.service.state().enabled,true);assert.equal(reopened.service.state().phase,'checking');
 assert.equal(reopened.service.available(),false);
 const caller=new AbortController();let returned=false;
 const pending=reopened.service.ready(caller.signal).finally(()=>{returned=true;});
 await delay(20);assert.equal(returned,false,'first use must not mistake the in-flight integrity check for an unavailable package');
 if(mode==='cancelled'){
   caller.abort(new DOMException('Caller stopped','AbortError'));
   await assert.rejects(pending,value=>value instanceof DOMException&&value.name==='AbortError');
 }else{
   if(mode==='disabled')await reopened.service.handleSettings({op:'vision-enable',enabled:false,revision:reopened.service.state().revision});
   release.resolve();assert.equal(await pending,mode==='ready');
 }
 release.resolve();assert.equal(checks,1,'readiness joins the existing integrity check rather than duplicating it');
 assert.equal(reopened.calls(),0,'readiness does not start inference or a replacement workflow');
});

test('disable and re-enable cannot publish a held old observation, while concurrent calls are bounded',{timeout:30000},async t=>{
 const root=await home(t),entered=Promise.withResolvers<void>(),release=Promise.withResolvers<string>();
 const h=await serviceHarness(t,root,async()=>{entered.resolve();return release.promise;});t.after(()=>release.resolve('late old result'));
 await h.install();await h.service.handleSettings({op:'vision-enable',enabled:true,revision:h.service.state().revision});
 const pending=h.service.observe({image,goal:'Observe current state',signal:signal()});await entered.promise;
 await assert.rejects(h.service.observe({image,goal:'Do not queue',signal:signal()}),error('BUSY'));
 await h.service.handleSettings({op:'vision-enable',enabled:false,revision:h.service.state().revision});
 await h.service.handleSettings({op:'vision-enable',enabled:true,revision:h.service.state().revision});release.resolve('late old result');
 await assert.rejects(pending,error('CANCELLED'));assert.equal(h.calls(),1);assert.ok(h.stops()>=1);
 const current=await h.service.observe({image,goal:'A new explicit observation',signal:signal()});current.validate();
 await h.service.handleSettings({op:'vision-enable',enabled:false,revision:h.service.state().revision});assert.throws(current.validate);
});


test('reinstalling a missing previously enabled package stays off until a new explicit opt-in',{timeout:30000},async t=>{
 const root=await home(t),h=await serviceHarness(t,root,async()=> 'must not run during installation');
 await h.install();await h.service.handleSettings({op:'vision-enable',enabled:true,revision:h.service.state().revision});
 await h.service.dispose();await h.host.fiber.dispose();
 await unlink(join(root,'local-vision',pack.id,pack.model.name));
 const reopened=await serviceHarness(t,root,async()=> 'new explicit call only');await reopened.install();
 assert.equal(reopened.service.state().enabled,false);assert.equal(reopened.service.available(),false);assert.equal(reopened.calls(),0);
 await assert.rejects(reopened.service.observe({image,goal:'No implicit opt-in',signal:signal()}),error('CANCELLED'));
 // The installed state precedes backup cleanup. Drain the job before the first home teardown hook.
 await reopened.service.dispose();
});

test('a failed owned-runtime cleanup does not undo the durable user choice to disable',{timeout:30000},async t=>{
 const root=await home(t),h=await serviceHarness(t,root,async()=> 'controlled');await h.install();
 await h.service.handleSettings({op:'vision-enable',enabled:true,revision:h.service.state().revision});h.faults.stop=true;
 await assert.rejects(h.service.handleSettings({op:'vision-enable',enabled:false,revision:h.service.state().revision}),error('RUNTIME_FAILED'));
 assert.equal(h.service.state().enabled,false);assert.equal(h.service.available(),false);
 await h.service.dispose();await h.host.fiber.dispose();
 const reopened=await serviceHarness(t,root,async()=> 'must stay off');assert.equal(reopened.service.state().enabled,false);
 assert.equal(reopened.calls(),0);
});


test('runtime disposal failure still cancels the owned download and closes the official preference domain',{timeout:30000},async t=>{
 const root=await home(t),entered=Promise.withResolvers<void>();let aborted=false;
 const h=await serviceHarness(t,root,async()=> 'never called',async(_input,options)=>{
  entered.resolve();return new Promise<Response>((_resolve,reject)=>{
   const signal=options!.signal!;signal.addEventListener('abort',()=>{aborted=true;reject(signal.reason);},{once:true});
   if(signal.aborted){aborted=true;reject(signal.reason);}
  });
 });
 await h.service.handleSettings({op:'vision-download'});await entered.promise;h.faults.dispose=true;
 await assert.rejects(h.service.dispose(),/controlled runtime dispose failure/);assert.equal(aborted,true);
 const fresh=new LocalVisionService(h.host,{dataRoot:root},{assets:{package:pack,fetch:fetchAssets},createRuntime:()=>({
  phase:'installed',busy:false,async observe(){throw Error('not called');},async stop(){},async dispose(){},
 })});
 try{const state=await fresh.handleSettings({op:'vision-state'});assert.equal(state.error,undefined,'the previous official domain was closed despite runtime failure');}
 finally{await fresh.dispose();}
 assert.equal(h.calls(),0);
});

for(const mode of ['user','timeout','cleanup'] as const)test('observation cancellation preserves '+mode+' state without hiding cleanup failures',{timeout:30000},async t=>{
 const root=await home(t),entered=Promise.withResolvers<void>();
 const h=await serviceHarness(t,root,async(_image,_goal,callSignal)=>{
  entered.resolve();await new Promise<void>(resolve=>callSignal.addEventListener('abort',()=>resolve(),{once:true}));
  throw mode==='cleanup'?new LocalVisionError('RUNTIME_FAILED'):callSignal.reason;
 });
 await h.install();await h.service.handleSettings({op:'vision-enable',enabled:true,revision:h.service.state().revision});
 const caller=new AbortController(),pending=h.service.observe({image,goal:'Controlled cancellation',signal:caller.signal});await entered.promise;
 caller.abort(mode==='timeout'?new DOMException('Controlled outer deadline','TimeoutError'):undefined);
 const code=mode==='cleanup'?'RUNTIME_FAILED':mode==='timeout'?'TIMEOUT':'CANCELLED';await assert.rejects(pending,error(code));
 const state=h.service.state();assert.equal(state.installed,true);assert.equal(state.enabled,true);assert.equal(h.calls(),1);
 assert.equal(state.error?.code,mode==='user'?undefined:code);assert.equal(state.phase,mode==='user'?'installed':'error');
});

test('the official local one-shot encoder keeps its output budget and normalizes owned cleanup failures',{timeout:30000},async t=>{
 const root=await home(t),host=await startAssistantHost({dataRoot:join(root,'profile'),skills:false,contextualTitles:false});
 t.after(()=>host.fiber.dispose());
 const chunk=(type:string,bytes:Buffer)=>{const value=Buffer.concat([Buffer.from(type),bytes]),head=Buffer.alloc(4),tail=Buffer.alloc(4);
  head.writeUInt32BE(bytes.length);tail.writeUInt32BE(crc32(value));return Buffer.concat([head,value,tail]);};
 const header=Buffer.alloc(13);header.writeUInt32BE(1);header.writeUInt32BE(1,4);header[8]=8;header[9]=6;
 const png=Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',deflateSync(Buffer.alloc(5))),chunk('IEND',Buffer.alloc(0))]);
 const attachment=await host.attachments.saveImage({data:png,mediaType:'image/png',name:'controlled.png'});
 const child=Object.assign(new EventEmitter(),{stdout:new PassThrough(),stderr:new PassThrough(),kill():boolean{throw Error('controlled owned cleanup failure');}});
 let contextSize=0,requests=0,outputCap=0,key='',server:ReturnType<typeof createServer>|undefined;
 const runtime=new LocalVisionRuntime(async()=>({directory:root,executable:join(root,'never-executed.exe'),model:join(root,'model.gguf'),projector:join(root,'projector.gguf')}),host.attachments,{
  spawn:((_file,args)=>{assert.ok(Array.isArray(args));contextSize=Number(args[args.indexOf('-c')+1]);
   void (async()=>{key=(await readFile(args[args.indexOf('--api-key-file')+1]!,'utf8')).trim();
    server=createServer(async(request,response)=>{
     assert.equal(request.headers.authorization,'Bearer '+key);
     if(request.url==='/v1/models'){response.setHeader('content-type','application/json');response.end(JSON.stringify({data:[{id:'aegis-local-vision-qwen3vl-2b'}]}));return;}
     assert.equal(request.url,'/v1/chat/completions');requests++;let body='';for await(const text of request.setEncoding('utf8'))body+=text;
     const payload=JSON.parse(body);outputCap=payload.max_tokens;
     assert.match(JSON.stringify(payload.messages[0]), /使用English/);
     assert.ok(!payload.tools||payload.tools.length===0);response.setHeader('content-type','text/event-stream');
     response.end('data: '+JSON.stringify({id:'controlled',object:'chat.completion.chunk',model:payload.model,choices:[{index:0,delta:{role:'assistant',content:requests===3||requests>=5?'INCOMPLETE':'CONTROLLED OBSERVATION'},finish_reason:requests===3||requests>=5?'length':'stop'}]})+'\n\ndata: [DONE]\n\n');
    });server.listen(Number(args[args.indexOf('--port')+1]),'127.0.0.1',()=>child.stderr.write('listening on http://127.0.0.1:'+args[args.indexOf('--port')+1]));
   })().catch(error=>child.emit('error',error));return child as unknown as ChildProcess;
  }) as typeof spawn,
 },undefined,'en');
 t.after(async()=>{child.kill=()=>{server?.close();child.emit('exit',0);return true;};await runtime.dispose();});
 assert.equal(await runtime.observe(attachment,'Describe the visible controls. '.repeat(50),signal()),'CONTROLLED OBSERVATION');
 assert.equal(requests,1);assert.equal(outputCap,256,'SDK safety reserve must not silently clamp the configured output to one token');assert.equal(contextSize,16384);
 assert.deepEqual((await readdir(root)).filter(name=>name.startsWith('.runtime-')),[],
  'an authenticated running server no longer needs its bootstrap credential file');
 assert.equal(await runtime.observe(attachment,'Read the same image again.',signal()),'CONTROLLED OBSERVATION');
 assert.equal(requests,2,'the authenticated endpoint remains reusable after removing its bootstrap file');
 assert.equal(await runtime.observe(attachment,'Read visible controls.',signal()),'CONTROLLED OBSERVATION');
 assert.equal(requests,4,'discard truncated text and retry once on the same endpoint');
 await assert.rejects(runtime.observe(attachment,'Read visible controls.',signal()),error('EMPTY_RESPONSE'));
 assert.equal(requests,6,'two truncated results must not trigger a third request');
 await assert.rejects(runtime.stop(),error('RUNTIME_FAILED'));
 await assert.rejects(runtime.observe(attachment,'Do not reuse the stopping process',signal()),error('RUNTIME_FAILED'));assert.equal(requests,6);
});
