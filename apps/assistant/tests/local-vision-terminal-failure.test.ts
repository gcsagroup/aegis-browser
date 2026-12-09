import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp,writeFile,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve,sep} from 'node:path';
import {spawn as spawnNode,type ChildProcess,type spawn,type SpawnOptions} from 'node:child_process';
import {crc32,deflateSync} from 'node:zlib';
import {setTimeout as delay} from 'node:timers/promises';
import type {Context} from '@deepseek-ai/cordis';
import {startAssistantHost} from '../src/host/host.ts';
import {LocalVisionRuntime} from '../src/host/local-vision-runtime.ts';
import {LocalVisionAssets,LocalVisionError} from '../src/host/local-vision-assets.ts';
import {LocalVisionService} from '../src/host/local-vision.ts';

// Real owned Node child and protected loopback handshake; no llama model or
// cloud request. Only the official stream's terminal failure is controlled.
const serverSource=`import {createServer} from 'node:http';import {readFileSync} from 'node:fs';
const [port,keyFile,model]=process.argv.slice(2),key=readFileSync(keyFile,'utf8').trim();
createServer((req,res)=>{res.setHeader('content-type','application/json');
if(req.headers.authorization!=='Bearer '+key){res.writeHead(401).end('{}');return;}
if(req.url==='/v1/models')res.end(JSON.stringify({data:[{id:model}]}));else res.writeHead(500).end('{}');
}).listen(Number(port),'127.0.0.1',()=>process.stderr.write('listening on http://127.0.0.1:'+port));`;
const png=(()=>{
 const chunk=(type:string,data:Buffer)=>{const p=Buffer.concat([Buffer.from(type),data]),h=Buffer.alloc(4),t=Buffer.alloc(4);h.writeUInt32BE(data.length);t.writeUInt32BE(crc32(p));return Buffer.concat([h,p,t]);};
 const h=Buffer.alloc(13);h.writeUInt32BE(1);h.writeUInt32BE(1,4);h[8]=8;h[9]=6;
 return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',h),chunk('IDAT',deflateSync(Buffer.alloc(5))),chunk('IEND',Buffer.alloc(0))]);
})();

for(const mode of ['TIMEOUT','ABORTED','SERVER','CLEANUP'] as const)test(
 'terminal local SDK '+mode+' preserves failure and retires the owned endpoint before rejection',{timeout:30000},async t=>{
 const root=await mkdtemp(join(tmpdir(),'aegis-vision-terminal-'));
 const host=await startAssistantHost({dataRoot:join(root,'profile'),skills:false,contextualTitles:false});
 const script=join(root,'owned-server.mjs');await writeFile(script,serverSource);
 const attachment=await host.attachments.saveImage({data:png,mediaType:'image/png'});
 const children:ChildProcess[]=[],exited=new Set<ChildProcess>(),kills=new Map<ChildProcess,ChildProcess['kill']>();let calls=0;
 const controlledSpawn=(_exe:string,args:readonly string[]=[],options:SpawnOptions={}):ChildProcess=>{
   assert.ok(Array.isArray(args));
   const child=spawnNode(process.execPath,[script,args[args.indexOf('--port')+1]!,args[args.indexOf('--api-key-file')+1]!,'aegis-local-vision-qwen3vl-2b'],options);
   children.push(child);child.once('exit',()=>exited.add(child));
   if(mode==='CLEANUP'){kills.set(child,child.kill.bind(child));child.kill=()=>{throw Error('controlled cleanup failure');};}
   return child;
 };
 const runtime=new LocalVisionRuntime(async()=>({directory:root,executable:join(root,'controlled-server.exe'),model:join(root,'model.gguf'),projector:join(root,'projector.gguf')}),host.attachments,{spawn:controlledSpawn as unknown as typeof spawn});
 t.after(async()=>{
  for(const [child,kill]of kills)child.kill=kill;
  try{await runtime.dispose();}finally{
   for(const child of children)if(child.exitCode===null&&child.signalCode===null)child.kill();
   await host.fiber.dispose();const p=resolve(root);assert.ok(p.startsWith(resolve(tmpdir())+sep));await rm(p,{recursive:true,force:true});
  }
 });
 const subject=runtime as unknown as {mount(endpoint:unknown,signal:AbortSignal):Promise<Context>},mount=subject.mount.bind(runtime);
 t.mock.method(subject,'mount',async(endpoint:unknown,signal:AbortSignal)=>{
  const ctx=await mount(endpoint,signal);
  ctx.on('llm/stream',()=>({async *[Symbol.asyncIterator](){
   calls++;yield {type:'finish' as const,reason:mode==='ABORTED'
    ?{kind:'aborted' as const,failure:{code:'ABORTED',message:'Controlled adapter cancellation without caller Stop'}}
    :{kind:'error' as const,failure:{code:mode==='CLEANUP'?'TIMEOUT':mode,message:'Controlled terminal failure'}}};
  }}));return ctx;
 });
 const signal=AbortSignal.timeout(20000),code=mode==='TIMEOUT'?'TIMEOUT':'RUNTIME_FAILED';
 await assert.rejects(runtime.observe(attachment,'Observe the current page',signal),value=>value instanceof LocalVisionError&&value.code===code);
 assert.equal(signal.aborted,false,'adapter failure must not be reclassified as caller cancellation');assert.equal(calls,1);assert.equal(children.length,1);
 if(mode==='CLEANUP'){
  assert.equal(exited.has(children[0]!),false);
  await assert.rejects(runtime.observe(attachment,'Do not reuse a stopping endpoint',signal),value=>value instanceof LocalVisionError&&value.code==='RUNTIME_FAILED');
  assert.equal(calls,1);assert.equal(children.length,1);
 }else{
  assert.equal(exited.has(children[0]!),true,'the actual owned Child must exit before the failed observation rejects');
  assert.equal((await readdir(root)).filter(name=>name.startsWith('.runtime-')).length,0);
  await assert.rejects(runtime.observe(attachment,'A new explicit observation',signal),value=>value instanceof LocalVisionError&&value.code===code);
  assert.equal(calls,2);assert.equal(children.length,2);assert.notEqual(children[0],children[1]);assert.equal(exited.has(children[1]!),true);
 }
});

for(const mode of ['TIMEOUT','ASSET_TIMEOUT','ASSET_CANCELLED','CANCELLED','CLEANUP'] as const)test(
 'local startup '+mode+' crosses the real Service boundary without losing its cause',{timeout:30000},async t=>{
 const root=await mkdtemp(join(tmpdir(),'aegis-vision-startup-'));
 const host=await startAssistantHost({dataRoot:join(root,'profile'),skills:false,contextualTitles:false});
 const children:ChildProcess[]=[],kills=new Map<ChildProcess,ChildProcess['kill']>();
 const born=Promise.withResolvers<void>(),checking=Promise.withResolvers<void>();
 const assetMode=mode==='ASSET_TIMEOUT'||mode==='ASSET_CANCELLED',cancelled=mode==='CANCELLED'||mode==='ASSET_CANCELLED';
 const assets=new LocalVisionAssets(join(root,'assets'));
 if(assetMode)t.mock.method(assets as unknown as {verifyDirectory(directory:string,signal:AbortSignal):Promise<void>},
  'verifyDirectory',async(_directory:string,signal:AbortSignal)=>{checking.resolve();await delay(3000,undefined,{signal});});
 const controlledSpawn=(_exe:string,_args:readonly string[]=[],options:SpawnOptions={}):ChildProcess=>{
  const child=spawnNode(process.execPath,['-e','setInterval(()=>{},1000)'],options);children.push(child);
  if(mode==='CLEANUP'){kills.set(child,child.kill.bind(child));child.kill=()=>{throw Error('controlled startup cleanup failure');};}
  born.resolve();return child;
 };
 const runtime=new LocalVisionRuntime(async(signal)=>{
  if(assetMode)await assets.verifyInstalled(signal);
  return {directory:root,executable:join(root,'controlled-server.exe'),model:join(root,'unused-model'),projector:join(root,'unused-projector')};
 },host.attachments,{
  startupMs:cancelled?10000:500,spawn:controlledSpawn as unknown as typeof spawn,
 });
 const service=new LocalVisionService(host,{dataRoot:join(root,'subject')},{createRuntime:()=>runtime});
 // Control only installation/readiness. Startup, deadline, cancellation,
 // owned-child cleanup, error translation and state publication stay real.
 t.mock.method(service,'ready',async()=>true);t.mock.method(service,'available',()=>true);
 t.after(async()=>{
  for(const [child,kill]of kills)child.kill=kill;
  try{await service.dispose();await assets.dispose();}finally{
   for(const child of children)if(child.exitCode===null&&child.signalCode===null)child.kill();
   await host.fiber.dispose();const p=resolve(root);assert.ok(p.startsWith(resolve(tmpdir())+sep));await rm(p,{recursive:true,force:true});
  }
 });
 const image=await host.attachments.saveImage({data:png,mediaType:'image/png'}),caller=new AbortController();
 const code=mode==='CLEANUP'?'RUNTIME_FAILED':cancelled?'CANCELLED':'TIMEOUT';
 const rejected=assert.rejects(service.observe({image,goal:'图片里是什么？',signal:caller.signal}),
  value=>value instanceof LocalVisionError&&value.code===code);
 if(cancelled){
  await Promise.race([assetMode?checking.promise:born.promise,rejected.then(()=>assert.fail('startup ended before the controlled stage was reached'))]);caller.abort();
 }
 await rejected;
 assert.equal(caller.signal.aborted,cancelled);assert.equal(children.length,assetMode?0:1);
 if(mode==='CLEANUP'){
  assert.equal(children[0]!.exitCode,null);assert.equal(children[0]!.signalCode,null);
  await assert.rejects(service.observe({image,goal:'重新看一下',signal:new AbortController().signal}),
   value=>value instanceof LocalVisionError&&value.code==='RUNTIME_FAILED');
  assert.equal(children.length,1,'a failed physical cleanup must block endpoint reuse');
 }else if(!assetMode){
  assert.ok(children[0]!.exitCode!==null||children[0]!.signalCode!==null);
  assert.equal((await readdir(root)).filter(name=>name.startsWith('.runtime-')).length,0);
 }
 assert.equal(service.state().error?.code,cancelled?undefined:code);
});
