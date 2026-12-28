import assert from 'node:assert/strict';
import {test} from 'node:test';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {createServer} from 'node:http';
import type {ChildProcess,spawn} from 'node:child_process';
import {mkdtemp,mkdir,readFile,rm,readdir} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {resolve,join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {crc32,deflateSync} from 'node:zlib';
import {LocalVisionRuntime} from '../src/host/local-vision-runtime.ts';
import {LocalVisionError} from '../src/host/local-vision-assets.ts';
import {startAssistantHost} from '../src/host/host.ts';
import type {ModelRequestFact,ModelRequestObserver} from '../src/host/model-request-diagnostics.ts';

const base=fileURLToPath(new URL('../.artifacts/local-vision-diagnostics/',import.meta.url));
function png(){
  const chunk=(type:string,data:Buffer)=>{const raw=Buffer.concat([Buffer.from(type),data]),head=Buffer.alloc(4),tail=Buffer.alloc(4);head.writeUInt32BE(data.length);tail.writeUInt32BE(crc32(raw));return Buffer.concat([head,raw,tail]);};
  const header=Buffer.alloc(13);header.writeUInt32BE(1);header.writeUInt32BE(1,4);header[8]=8;header[9]=6;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',deflateSync(Buffer.alloc(5))),chunk('IEND',Buffer.alloc(0))]);
}

test('optional diagnostic formatting cannot replace opaque execution errors or inspect them while off',{timeout:15000},async t=>{
  await mkdir(base,{recursive:true});const root=await mkdtemp(join(base,'opaque-error-')),host=await startAssistantHost({dataRoot:join(root,'attachments'),skills:false,contextualTitles:false});
  const image=await host.attachments.saveImage({data:png(),mediaType:'image/png',name:'fixture.png'});
  t.after(async()=>{await host.fiber.dispose();assert.equal(dirname(resolve(root)),resolve(base));await rm(root,{recursive:true,force:true});});
  for(const enabled of [false,true]){
    let reads=0;const original=Object.defineProperty(Object.assign(new Error('PRIVATE_ORIGINAL_ERROR'),{name:'AbortError'}),'cause',{get(){reads++;throw Error('PRIVATE_FORMAT_GETTER');}});
    const runtime=new LocalVisionRuntime(async()=>{throw original;},host.attachments,{},enabled?()=>{}:undefined);
    try{await assert.rejects(runtime.observe(image,'PRIVATE_GOAL',new AbortController().signal),error=>error===original);if(!enabled)assert.equal(reads,0);}
    finally{await runtime.dispose();}
  }
});

test('private diagnostics preserve actual official SDK requests across reuse, restart, opt-out and failing observers',{timeout:45000},async()=>{
  await mkdir(base,{recursive:true});const bodies:Buffer[]=[];
  for(const mode of ['off','on','throw','reject'] as const){
    const root=await mkdtemp(join(base,mode+'-')),host=await startAssistantHost({dataRoot:join(root,'attachments'),skills:false,contextualTitles:false});
    const image=await host.attachments.saveImage({data:png(),mediaType:'image/png',name:'private-fixture.png'}),facts:ModelRequestFact[]=[],keys:string[]=[];
    let starts=0;const servers:ReturnType<typeof createServer>[]=[];
    const observer:ModelRequestObserver|undefined=mode==='off'?undefined:fact=>{facts.push(fact);if(mode==='throw')throw Error('PRIVATE_OBSERVER_FAILURE');if(mode==='reject')return Promise.reject(Error('PRIVATE_OBSERVER_REJECTION'));};
    const runtime=new LocalVisionRuntime(async()=>({directory:root,executable:join(root,'controlled-not-executed.exe'),model:join(root,'model.gguf'),projector:join(root,'projector.gguf')}),host.attachments,{
      spawn:((_file,args)=>{
        assert.ok(Array.isArray(args));const pid=51000+(++starts);
        const child=Object.assign(new EventEmitter(),{pid,stdout:new PassThrough(),stderr:new PassThrough(),kill(){server.closeAllConnections();server.close();child.emit('exit',0,null);return true;}});
        const server=createServer(async(request,response)=>{
          assert.equal(request.headers.authorization,'Bearer '+keys.at(-1));
          if(request.url==='/v1/models'){response.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify({data:[{id:'aegis-local-vision-qwen3vl-2b'}]}));return;}
          assert.equal(request.url,'/v1/chat/completions');const chunks:Buffer[]=[];for await(const bytes of request)chunks.push(Buffer.from(bytes));bodies.push(Buffer.concat(chunks));
          const body=JSON.parse(bodies.at(-1)!.toString());assert.equal(body.max_tokens,256);assert.equal(body.tools?.length??0,0);
          response.writeHead(200,{'content-type':'text/event-stream'}).end('data: '+JSON.stringify({id:'controlled-local',object:'chat.completion.chunk',model:body.model,choices:[{index:0,delta:{role:'assistant',content:'CONTROLLED LOCAL RESULT'},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n');
        });servers.push(server);
        void (async()=>{keys.push((await readFile(args[args.indexOf('--api-key-file')+1]!,'utf8')).trim());
          if(mode==='off'){assert.equal(child.listenerCount('spawn'),0);assert.equal(child.listenerCount('exit'),1);assert.equal(child.listenerCount('error'),1);}
          child.emit('spawn');server.listen(Number(args[args.indexOf('--port')+1]),'127.0.0.1',()=>child.stderr.write('listening on http://127.0.0.1:'+args[args.indexOf('--port')+1]));})().catch(error=>child.emit('error',error));
        return child as unknown as ChildProcess;
      }) as typeof spawn,
    },observer);
    try{
      for(let index=0;index<3;index++){
        if(index===2)await runtime.stop();
        assert.equal(await runtime.observe(image,'PRIVATE_LOCAL_GOAL',AbortSignal.timeout(10000)),'CONTROLLED LOCAL RESULT');
      }
      assert.equal(starts,2);await runtime.stop();
      if(mode==='off')assert.equal(facts.length,0);
      else{
        const streams=facts.filter(f=>f.phase==='stream-start');
        assert.deepEqual(streams.map(f=>f.streamId),[1,2,1],'stream IDs belong to their actual private registry');
        assert.deepEqual(streams.map(f=>[f.operationId,f.childPid]),[[1,51001],[2,51001],[3,51002]]);
        for(const id of [1,2,3]){
          assert.ok(facts.some(f=>f.phase==='model-finish'&&f.operationId===id&&f.finishKind==='stop'));
          assert.ok(facts.some(f=>f.phase==='response-first-bytes'&&f.operationId===id&&f.receivedBodyBytes!>0));
          assert.ok(facts.some(f=>f.phase==='local-observe-end'&&f.operationId===id&&f.callerAborted===false));
        }
        assert.equal(facts.filter(f=>f.phase==='local-child-spawn').length,2);assert.equal(facts.filter(f=>f.phase==='local-child-exit').length,2);
        assert.ok(facts.filter(f=>f.phase.startsWith('local-')).every(f=>f.streamId===undefined));
        const serialized=JSON.stringify(facts);assert.doesNotMatch(serialized,/PRIVATE_LOCAL_GOAL|PRIVATE_OBSERVER|Bearer|data:image/);
        for(const key of keys)assert.equal(serialized.includes(key),false);
      }
      assert.deepEqual((await readdir(root)).filter(name=>name.startsWith('.runtime-')),[]);
    }finally{await runtime.dispose();for(const server of servers){server.closeAllConnections();server.close();}await host.fiber.dispose();assert.equal(dirname(resolve(root)),resolve(base));await rm(root,{recursive:true,force:true});}
  }
  assert.equal(bodies.length,12);for(const body of bodies)assert.ok(body.equals(bodies[0]!),'diagnostic attribution cannot alter actual one-shot provider bytes');
});

test('startup deadline returns TIMEOUT and diagnostics retain its actual abort reason',{timeout:15000},async t=>{
  await mkdir(base,{recursive:true});const root=await mkdtemp(join(base,'startup-deadline-')),host=await startAssistantHost({dataRoot:join(root,'attachments'),skills:false,contextualTitles:false}),facts:ModelRequestFact[]=[];
  const image=await host.attachments.saveImage({data:png(),mediaType:'image/png',name:'fixture.png'}),caller=new AbortController();
  const runtime=new LocalVisionRuntime(async signal=>{await delay(1000,undefined,{signal});throw Error('unreachable');},host.attachments,{startupMs:20},fact=>{facts.push(fact);});
  t.after(async()=>{await runtime.dispose();await host.fiber.dispose();assert.equal(dirname(resolve(root)),resolve(base));await rm(root,{recursive:true,force:true});});
  await assert.rejects(runtime.observe(image,'PRIVATE_GOAL',caller.signal),error=>error instanceof LocalVisionError&&error.code==='TIMEOUT');
  assert.equal(caller.signal.aborted,false);assert.ok(facts.some(f=>f.phase==='local-start-error'&&f.operationId===1&&f.code==='TIMEOUT'&&f.callerAborted===false&&f.abortReason==='timeout'));
  assert.equal(facts.some(f=>f.phase==='local-child-spawn'||f.phase==='stream-start'),false);
});

test('startup deadline stays TIMEOUT when a path verifier translates its abort to CANCELLED',{timeout:15000},async t=>{
  await mkdir(base,{recursive:true});const root=await mkdtemp(join(base,'startup-mapped-')),host=await startAssistantHost({dataRoot:join(root,'attachments'),skills:false,contextualTitles:false}),facts:ModelRequestFact[]=[];
  const image=await host.attachments.saveImage({data:png(),mediaType:'image/png',name:'fixture.png'}),caller=new AbortController();
  const runtime=new LocalVisionRuntime(async signal=>{try{await delay(1000,undefined,{signal});}catch{throw new LocalVisionError('CANCELLED');}throw Error('unreachable');},host.attachments,{startupMs:20},fact=>{facts.push(fact);});
  t.after(async()=>{await runtime.dispose();await host.fiber.dispose();assert.equal(dirname(resolve(root)),resolve(base));await rm(root,{recursive:true,force:true});});
  await assert.rejects(runtime.observe(image,'PRIVATE_GOAL',caller.signal),error=>error instanceof LocalVisionError&&error.code==='TIMEOUT');
  assert.equal(caller.signal.aborted,false);assert.ok(facts.some(f=>f.phase==='local-start-error'&&f.code==='TIMEOUT'&&f.abortReason==='timeout'&&f.callerAborted===false));
  assert.equal(facts.some(f=>f.phase==='local-child-spawn'||f.phase==='stream-start'),false);
});

test('startup failure reports its raw stage without claiming a child error was a physical exit',{timeout:15000},async t=>{
  await mkdir(base,{recursive:true});const root=await mkdtemp(join(base,'spawn-error-')),host=await startAssistantHost({dataRoot:join(root,'attachments'),skills:false,contextualTitles:false}),facts:ModelRequestFact[]=[];
  const image=await host.attachments.saveImage({data:png(),mediaType:'image/png',name:'fixture.png'});
  const runtime=new LocalVisionRuntime(async()=>({directory:root,executable:join(root,'not-started.exe'),model:'controlled',projector:'controlled'}),host.attachments,{
    spawn:(()=>{const child=Object.assign(new EventEmitter(),{stdout:new PassThrough(),stderr:new PassThrough(),kill(){throw Error('spawn never created a process');}});queueMicrotask(()=>child.emit('error',Object.assign(Error('PRIVATE_SPAWN_FAILURE'),{code:'ENOENT'})));return child as unknown as ChildProcess;}) as typeof spawn,
  },fact=>{facts.push(fact);});
  t.after(async()=>{await runtime.dispose();await host.fiber.dispose();assert.equal(dirname(resolve(root)),resolve(base));await rm(root,{recursive:true,force:true});});
  await assert.rejects(runtime.observe(image,'PRIVATE_GOAL',AbortSignal.timeout(10000)),error=>error instanceof LocalVisionError&&error.code==='RUNTIME_FAILED');
  assert.ok(facts.some(f=>f.phase==='local-child-error'&&f.operationId===1));assert.equal(facts.some(f=>f.phase==='local-child-exit'),false);
  assert.ok(facts.some(f=>f.phase==='local-start-error'&&f.code==='RUNTIME_FAILED'&&f.callerAborted===false));
  assert.equal(facts.some(f=>f.phase==='stream-start'),false);assert.equal(JSON.stringify(facts).includes('PRIVATE'),false);
});
