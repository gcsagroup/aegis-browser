import assert from 'node:assert/strict';
import test from 'node:test';
import {waitForText, canWaitForText} from '../src/host/workspace-find.ts';
import type {WorkspaceReadResult, WorkspaceQuery} from '../src/browser/workspace.ts';

const query = {operation:'read',targetId:'one',targetStamp:'abc',query:{kind:'find',offset:0,text:'作品'}} as const;
function page(matchCount:number, changes:Partial<WorkspaceReadResult>={}):WorkspaceReadResult {
  return {operation:'read',url:'https://example.com',documentId:'doc',sourceId:'one',title:'',capturedAt:'',
    view:{matchCount,contentVersion:'v'+matchCount} as WorkspaceReadResult['view'],...changes};
}
test('only an unpinned first find can opt in',()=>{
  assert.ok(canWaitForText(query));
  for(const change of [{offset:4},{contentVersion:'v1'},{sectionIndex:0},{kind:'outline'},{kind:'read'},{text:' '}])
    assert.equal(canWaitForText({...query,query:{...query.query,...change}} as WorkspaceQuery),false);
  assert.equal(canWaitForText({operation:'open',url:'https://example.com'}),false);
});
const signal = new AbortController().signal;
test('a delayed match stays on the same refreshed document and reports its current stamp',async()=>{
  const samples:string[]=[];
  const result=await waitForText(query,signal,()=>true,async(_,target)=>{
    samples.push(target.targetStamp);
    return samples.length===1?page(0,{refreshedTargetStamp:'fresh'}):page(1);
  });
  assert.deepEqual(samples,['abc','fresh']);
  assert.equal(result.refreshedTargetStamp,'fresh');
  assert.equal(result.textWait.status,'appeared');
});
test('repeated rebinding during a bounded text wait stops the lookup',async()=>{
  let n=0;
  await assert.rejects(waitForText(query,signal,()=>true,async()=>page(0,{refreshedTargetStamp:String(++n)})),
    {code:'stale-document'});
  assert.equal(n,2);
});
test('existing matches give no evidence of change and skip waiting',async()=>{
  const result=await waitForText(query,signal,()=>true,async()=>page(1));
  assert.deepEqual(result.textWait,{status:'already-present',reads:1});
});
test('a later match is a text fact only',async()=>{
  let n=0;
  const result=await waitForText(query,signal,()=>true,async()=>page(n++));
  assert.deepEqual(result.textWait,{status:'appeared',reads:2});
  assert.equal(result.view.contentVersion,'v1');
});
test('bounded no match keeps the real last read',async()=>{
  let n=0;
  const result=await waitForText(query,signal,()=>true,async()=>page(0,{title:String(++n)}));
  assert.deepEqual(result.textWait,{status:'not-observed',reads:3});
  assert.equal(result.title,'3');
});
for(const change of [{sourceId:'other'},{documentId:'new'},{url:'https://other.example.com'}])
  test('never attributes text across '+Object.keys(change)[0],async()=>{
    let n=0;
    await assert.rejects(waitForText(query,signal,()=>true,async()=>n++?page(1,change):page(0)),{code:'stale-document'});
  });
test('control change before retry stops it',async()=>{
  let n=0;
  await assert.rejects(waitForText(query,signal,()=>n===0,async()=>{n++;return page(0);}),{code:'control-changed'});
  assert.equal(n,1);
});
test('late result after cancellation is discarded',async()=>{
  const c=new AbortController();
  await assert.rejects(waitForText(query,c.signal,()=>true,async()=>{c.abort();return page(1);}),{name:'AbortError'});
});
test('reader failures propagate without replay',async()=>{
  let n=0;
  await assert.rejects(waitForText(query,signal,()=>true,async()=>{n++;throw Error('closed');}),/closed/);
  assert.equal(n,1);
});
test('control changes during the pause prevent a second request',async()=>{
  let active=true,n=0;
  await assert.rejects(waitForText(query,signal,()=>active,async()=>{
    n++;setTimeout(()=>{active=false;},10);return page(0);
  }),{code:'control-changed'});
  assert.equal(n,1);
});
test('in-flight followup gets a budget signal and cannot return a late match',async()=>{
  let n=0;
  await assert.rejects(waitForText(query,signal,()=>true,async s=>{
    if(++n===1)return page(0);
    await new Promise<void>(resolve=>{
      const timer=setTimeout(resolve,2000);
      s.addEventListener('abort',()=>{clearTimeout(timer);resolve();},{once:true});
    });
    return page(1);
  }),{code:'timeout'});
  assert.equal(n,2);
});
