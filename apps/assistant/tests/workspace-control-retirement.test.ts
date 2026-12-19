import assert from 'node:assert/strict';
import {test} from 'node:test';
import {awaitWorkspaceControl,retireWorkspaceControl,requiresWorkspaceControl} from '../src/host/workspace-control.ts';
import type {BrowserContextPreparation,BrowserContextProvider} from '../src/host/browser-context.ts';

function fixture(phase:'assistant'|'taking'|'human',signal:AbortSignal){
  const reads:string[]=[],ends:string[]=[];
  const request={sessionId:'control-session',requestId:'control-request',signal} as BrowserContextPreparation;
  const provider={workspaceAvailable:()=>true,
    async workspaceControl(){reads.push(phase);return {version:1 as const,operation:'control' as const,phase,epoch:'exact-epoch'};},
    async releaseWorkspaceControl(_request:BrowserContextPreparation,epoch:string){ends.push(epoch);return true;},
  } as unknown as BrowserContextProvider;
  return {provider,request,reads,ends};
}

test('natural completion asks Native to retire the exact human epoch without waiting for Done',{timeout:2000},async()=>{
  const f=fixture('human',AbortSignal.timeout(250));
  await retireWorkspaceControl(f.provider,f.request);
  assert.deepEqual(f.reads,['human']);assert.deepEqual(f.ends,['exact-epoch']);
});

test('a stable human owner returns to the official loop without waiting for Done',{timeout:2000},async()=>{
  const f=fixture('human',AbortSignal.timeout(250));
  assert.equal((await awaitWorkspaceControl(f.provider,f.request))?.phase,'human');
  assert.deepEqual(f.reads,['human']);assert.deepEqual(f.ends,[]);
});

test('Done winning a conditional End race is offered to the same task before another retirement',{timeout:2000},async()=>{
  const f=fixture('human',AbortSignal.timeout(1000));let returned=false;const attempts:string[]=[];
  f.provider.workspaceControl=async()=>({version:1,operation:'control',phase:returned?'assistant':'human',epoch:returned?'done-epoch':'human-epoch'});
  f.provider.releaseWorkspaceControl=async(_request,epoch)=>{attempts.push(epoch);returned=true;return false;};
  const retired=await retireWorkspaceControl(f.provider,f.request,state=>state.phase==='assistant'&&state.epoch==='done-epoch');
  assert.equal(retired,false,'a real return keeps the existing request live for DSH continuation');
  assert.deepEqual(attempts,['human-epoch'],'the new assistant epoch must not be retired before it can be observed by the model');
});

test('an in-flight takeover still waits for Native stop acknowledgement and is cancellable',{timeout:2000},async()=>{
  const f=fixture('taking',AbortSignal.timeout(50));
  await assert.rejects(awaitWorkspaceControl(f.provider,f.request),{name:'AbortError'});
  assert.ok(f.reads.length>=1);assert.deepEqual(f.ends,[]);
});

test('retirement never converts a lost conditional End ACK into unconditional cleanup',{timeout:2000},async()=>{
  const f=fixture('human',AbortSignal.timeout(1000));
  f.provider.releaseWorkspaceControl=async()=>{throw Error('lost-stop-ack');};
  await assert.rejects(retireWorkspaceControl(f.provider,f.request),/lost-stop-ack/);
  assert.deepEqual(f.reads,['human']);assert.deepEqual(f.ends,[]);
});

test('only registered webpage effects wait for browser control; independent work keeps running',()=>{
  for(const name of ['web_search','read_document','read_image','read_page','list_page_sources','browser_screenshot'])
    assert.equal(requiresWorkspaceControl(name,{}),false,name);
  for(const name of ['browser_action','browser_observe','browser_navigate','browser_close_tab','browser_close_tabs','browser_download','browser_workspace_action'])
    assert.equal(requiresWorkspaceControl(name,{}),true,name);
  assert.equal(requiresWorkspaceControl('browser_workspace',{operation:'list'}),false);
  for(const operation of ['read','open','navigate','show','adopt_current','invalid'])
    assert.equal(requiresWorkspaceControl('browser_workspace',{operation}),true,operation);
  assert.equal(requiresWorkspaceControl('browser_workspace_download',{operation:'download_status'}),false);
  assert.equal(requiresWorkspaceControl('browser_workspace_download',{operation:'download'}),true);
});
