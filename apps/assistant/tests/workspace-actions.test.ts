import {inputPreparation} from './support/input-preparation.ts';
import {parseActionResult} from '../src/browser/actions.ts';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test, type TestContext} from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import {conversationNative} from './support/conversation-native.ts';
import {validWorkspaceQuery} from '../src/browser/workspace.ts';
import type {BrowserContextPreparation} from '../src/host/browser-context.ts';

const page = {targetId:'owned-page',targetStamp:'stamp-A',url:'https://example.test/work',title:'Owned',documentId:'doc-A'};
const document = {profileId:'fixture-profile',windowId:'fixture-window',tabId:page.targetId,documentId:page.documentId,url:page.url,title:page.title};
const generation = randomUUID(), ref = randomUUID();
const action = (status = 'observed') => ({sourceId:page.targetId,documentId:page.documentId,url:page.url,status,inputStopped:true,
  ref:status==='observed'?ref:null,nodes:[],truncated:false,view:status==='observed'?{active:false,rootScroller:null}:null});
const envelope = () => ({version:1,operation:'action',actorGeneration:generation,document:{...document},action:action(),page:{...page}});
const query = () => ({operation:'action',targetId:page.targetId,targetStamp:page.targetStamp,query:{operation:'observe'}} as const);
async function setup(t: TestContext, reply: (payload: Record<string,any>) => unknown, version: number | null = 2,
  endReply?: () => unknown, childVersion?: number, controlled = true) {
  const options={workspaceVersion:1,workspaceActionsVersion:version===null?undefined:version,
    workspaceClickTabCreationVersion:childVersion,workspaceReply:reply,endReply};
  const h=controlled ? inputPreparation(t,page,options) : {...conversationNative(options),epoch:undefined};
  t.after(()=>h.native.close());
  h.native.browser.configureSessions({async createSession(){throw Error('No session creation');},async verifySession(){}});
  const surface=await h.native.open('action-surface');
  const view=await h.native.browser.selectConversationView(surface.id,'work-chat',(await h.native.browser.readConversationView(surface.id)).stamp);
  const signal=await h.native.browser.bindConversationRequest(surface.id,'work-chat','work-rid',view.stamp,'http-owner');
  const request={sessionId:'work-chat',requestId:'work-rid',workspaceControlEpoch:h.epoch,signal:AbortSignal.timeout(10_000)} as BrowserContextPreparation;
  return {...h,surface,signal,request,work:h.native.browser.workspace.bind(h.native.browser,request)};
}

test('workspace action query is a finite exact contract, without Source grants or arbitrary operations',()=>{
  assert.equal(validWorkspaceQuery(query()),true);
  for(const extra of [{sessionId:'other'},{token:'forged'},{document}]) assert.equal(validWorkspaceQuery({...query(),...extra}),false);
  for(const args of [{operation:'press-enter'},{operation:'approved-submit'},{operation:'observe',offscreenLinkHints:true},
    {operation:'scroll',ref,direction:'down',amount:1,nodeId:4},{operation:'fill',ref,nodeId:2,text:'x'.repeat(16_001)}])
    assert.equal(validWorkspaceQuery({...query(),query:args}),false);
});

test('a Native preflight refusal remains a scoped not-dispatched result, without fabricated Actor facts',async t=>{
  const refusal={version:1,operation:'action',dispatch:'not-dispatched',failureCode:'stale-document',
    targetId:page.targetId,targetStamp:page.targetStamp};
  const h=await setup(t,()=>refusal);
  assert.deepEqual(await h.work({...query(),query:{operation:'click',ref,nodeId:3}}),refusal);
});

test('workspace preflight refusal rejects mixed success fields, wrong targets and untrusted reasons',async t=>{
  const refusal={version:1,operation:'action',dispatch:'not-dispatched',failureCode:'stale-document',
    targetId:page.targetId,targetStamp:page.targetStamp};
  for(const value of [{...refusal,failureCode:'timeout'},{...refusal,targetId:'other'},
    {...refusal,targetStamp:'other'},{...refusal,actorGeneration:generation},{...refusal,document},
    {...refusal,action:action()},{...refusal,operation:'read'}]){
    const h=await setup(t,()=>value);await assert.rejects(h.work({...query(),query:{operation:'click',ref,nodeId:3}}),{code:'protocol-error'});
  }
  const h=await setup(t,()=>refusal);await assert.rejects(h.work(query()),{code:'protocol-error'});
});

test('a retired Actor preflight carries only its actual current Native document identity',async t=>{
  const refusal={version:1,operation:'action',dispatch:'not-dispatched',failureCode:'observation-required',
    targetId:page.targetId,targetStamp:page.targetStamp,documentId:page.documentId};
  const h=await setup(t,()=>refusal);
  assert.deepEqual(await h.work({...query(),query:{operation:'click',ref,nodeId:3}}),refusal);
  for(const value of [{...refusal,documentId:undefined},{...refusal,documentId:''},
    {...refusal,failureCode:'stale-document'},{...refusal,failureCode:'canceled'},
    {...refusal,actorGeneration:generation}]){
    const n=await setup(t,()=>value);await assert.rejects(n.work({...query(),query:{operation:'click',ref,nodeId:3}}),{code:'protocol-error'});
  }
});

test('independent Native action capability gates dispatch and unknown versions stay read-only',async t=>{
  for(const version of [null,1,3]) {
    const h=await setup(t,()=>envelope(),version);
    assert.equal(h.native.browser.workspaceActionsAvailable('work-chat','work-rid'),false);
    await assert.rejects(h.work(query()),{code:'unavailable'});
    assert.equal(h.native.requests.some(row=>row.method==='context/workspace'),false);
  }
  const h=await setup(t,()=>envelope());
  assert.equal(h.native.browser.workspaceActionsAvailable('work-chat','work-rid'),true);
  const result=await h.work(query()); assert.equal(result.operation,'action');
  assert.ok('action'in result);assert.equal(result.action.status,'observed');
  assert.equal(h.native.requests.some(row=>['context/action','context/action-begin','context/pins'].includes(row.method)),false);
});

test('Native scope, target and observed document/stamp are checked before exposing nodes',async t=>{
  let response: Record<string,unknown> = envelope();
  const h=await setup(t,()=>response);
  for(const bad of [ {...envelope(),document:{...document,profileId:'foreign'}},
    {...envelope(),document:{...document,tabId:'foreign'}}, {...envelope(),action:{...action(),documentId:'foreign'}},
    {...envelope(),page:{...page,targetStamp:'rotated'}}, {...envelope(),page:{...page,documentId:'doc-B'}},
    {...envelope(),actorGeneration:'forged'}, {...envelope(),extra:true} ]) {
    response=bad; await assert.rejects(h.work(query()));
    assert.equal(h.signal.aborted,false);
  }
  response=envelope(); assert.equal((await h.work(query())).operation,'action');
});

test('without control support no Playwright input is prepared or dispatched',async t=>{
  const h=await setup(t,()=>assert.fail('unexpected dispatch'),2,undefined,undefined,false);
  await assert.rejects(h.work({...query(),query:{operation:'click',ref,nodeId:2}}),
    {code:'unavailable',delivery:'not-dispatched'});
  assert.equal(h.native.requests.some(row=>row.method==='context/workspace'),false);
});

for(const operation of ['click','fill'] as const)
test('private '+operation+' preparation cannot accept an execution result or mixed input ticket',async t=>{
  let response: unknown;
  const h=await setup(t,()=>response,2,undefined,1);
  const q=operation==='click'?{operation,ref,nodeId:2} as const:{operation,ref,nodeId:2,text:'abc'} as const;
  const ticket={playwrightNode:2,...operation==='fill'?{expectedValue:''}:{}};
  for(const value of [
    action('applied'),{...action('unknown'),inputStopped:false},
    {...action('document-changed'),changeKind:'new-document'},
    {...action('applied'),createdTabId:'actual-child',createdTabUrl:'https://example.test/result'},
    {...ticket,status:'applied'}, {...ticket,playwrightNode:0},
    operation==='click'?{...ticket,expectedValue:''}:{playwrightNode:2}
  ]) {
    response={...envelope(),action:value};
    await assert.rejects(h.work({...query(),query:q}),{code:'protocol-error'});
  }
  response=envelope();
  assert.equal((await h.work(query())).operation,'action');
  assert.equal(h.signal.aborted,false);
  assert.equal(h.native.requests.some(row=>row.method==='context/navigation-end'),false);
});

test('completed child receipts require negotiated capability and same-origin click validation',async t=>{
  const child={...action('applied'),createdTabId:'actual-child',createdTabUrl:'https://example.test/result'};
  const click={operation:'click',ref,nodeId:2} as const;
  const parse=(value:unknown,kind:Parameters<typeof parseActionResult>[1]['query']=click,enabled=true)=>
    parseActionResult(value,{sessionId:'work-chat',requestId:'work-rid',signal:AbortSignal.timeout(10000),
      sourceId:page.targetId,documentId:page.documentId,query:kind},page.url,enabled);
  for(const version of [undefined,2,1]) {
    const h=await setup(t,()=>({...envelope(),action:child}),2,undefined,version);
    assert.equal(h.native.browser['surfaces'].get(h.surface.id)?.workspaceClickTabCreationSupported, version===1);
    await assert.rejects(h.work({...query(),query:click}),{code:'protocol-error'});
    assert.equal(h.signal.aborted,false);
    assert.equal(h.native.requests.some(row=>['context/action','context/pins'].includes(row.method)),false);
  }
  const invalid={name:'Error',message:'网页操作结果无效。'};
  assert.throws(()=>parse(child,click,false),invalid);
  const result=parse(child);
  assert.equal(result.createdTabId,'actual-child');
  assert.equal(result.createdTabUrl,'https://example.test/result');
  for(const changes of [
    {createdTabId:page.targetId},{createdTabUrl:'https://foreign.test/result'},
    {createdTabUrl:'https://user:secret@example.test/result'},
    {status:'unknown'},{inputStopped:false},
  ]) assert.throws(()=>parse({...child,...changes}),invalid);
  assert.throws(()=>parse(child,query().query),invalid);
  assert.throws(()=>parse(child,{...click,button:'right'}),invalid);
});

test('only the exact current View interruption reaches the official Host listener',async t=>{
  const h=await setup(t,()=>envelope()); const seen:unknown[]=[];
  const dispose=h.native.browser.onActionInterrupted(event=>seen.push(event));t.after(dispose);
  h.native.interruptActions(h.surface.contextId,'other','work-rid');
  h.native.interruptActions(h.surface.contextId,'work-chat','old-rid');
  await delay(0); assert.equal(seen.length,0);
  h.native.interruptActions(h.surface.contextId,'work-chat','work-rid');
  await delay(0); assert.deepEqual(seen,[{sessionId:'work-chat',requestId:'work-rid'}]);
  await h.native.browser.endBrowserNavigation('work-chat','work-rid');
  h.native.interruptActions(h.surface.contextId,'work-chat','work-rid');
  await delay(0); assert.equal(seen.length,1);
});

test('View End waits beyond the former two-second timeout for its actual Native acknowledgement', {timeout:8000},async t=>{
  const ack=Promise.withResolvers<unknown>();
  const h=await setup(t,()=>envelope(),2,()=>ack.promise);
  let finished=false;
  const ending=h.native.browser.endBrowserNavigation('work-chat','work-rid').then(()=>{finished=true;});
  await delay(2100); assert.equal(finished,false);
  ack.resolve({ended:true}); await ending;
  assert.equal(h.signal.aborted,true);
});
