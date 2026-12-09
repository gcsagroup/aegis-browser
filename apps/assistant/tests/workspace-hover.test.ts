import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test, type TestContext} from 'node:test';
import {conversationNative} from './support/conversation-native.ts';
import {validWorkspaceQuery} from '../src/browser/workspace.ts';
import {requiresWorkspaceControl} from '../src/host/workspace-control.ts';
import {BROWSER_ACTION_TOOLS} from '../src/browser/actions.ts';
import {projectExecutionRecords} from '../src/client/execution-records.ts';
import {projectTranscript, type TranscriptEvent} from '../src/client/transcript.ts';
import type {BrowserContextPreparation} from '../src/host/browser-context.ts';

const page = {targetId:'hover-work',targetStamp:'stamp-A',url:'https://example.test/work',title:'Owned',documentId:'doc-A'};
const document = {profileId:'fixture-profile',windowId:'fixture-window',tabId:page.targetId,documentId:page.documentId,url:page.url,title:page.title};
const ref = randomUUID(), generation = randomUUID(), epoch = randomUUID();
const query = () => ({operation:'action',targetId:page.targetId,targetStamp:page.targetStamp,
  query:{operation:'hover',ref,nodeId:3}} as const);
const action = (status = 'applied') => ({sourceId:page.targetId,documentId:page.documentId,url:page.url,status,
  inputStopped:true,ref:null,nodes:[],truncated:false,view:null});
const envelope = () => ({version:1,operation:'action',actorGeneration:generation,document,action:action(),page});

async function setup(t:TestContext, version:number|undefined, reply:(payload:Record<string,any>)=>unknown=()=>envelope(), controlVersion:number|undefined=1) {
  const h=conversationNative({workspaceVersion:1,workspaceActionsVersion:1,workspaceHoverVersion:version,
    workspaceControlVersion:controlVersion,workspaceReply:reply});
  t.after(()=>h.native.close());
  h.native.browser.configureSessions({async createSession(){throw Error('No session creation');},async verifySession(){}});
  h.native.addTab({tabId:'user-page',documentId:'user-document',bindingSessionId:'user-chat',sharedSessionIds:[]});
  const surface=await h.native.open('hover-surface');
  const view=await h.native.browser.selectConversationView(surface.id,'hover-chat',(await h.native.browser.readConversationView(surface.id)).stamp);
  const signal=await h.native.browser.bindConversationRequest(surface.id,'hover-chat','hover-rid',view.stamp,'http-owner');
  const request={sessionId:'hover-chat',requestId:'hover-rid',signal:AbortSignal.timeout(5000),workspaceControlEpoch:epoch} as BrowserContextPreparation;
  return {...h,surface,signal,request,work:h.native.browser.workspace.bind(h.native.browser,request)};
}

test('owned hover has one exact node/ref contract and remains a webpage effect',()=>{
  assert.equal(validWorkspaceQuery(query()),true);
  for(const extra of [{text:'x'},{button:'left'},{direction:'down'},{x:1},{toNodeId:4}])
    assert.equal(validWorkspaceQuery({...query(),query:{...query().query,...extra}}),false);
  for(const patch of [{ref:''},{nodeId:0},{nodeId:1.5},{nodeId:'3'},{ref:undefined}])
    assert.equal(validWorkspaceQuery({...query(),query:{...query().query,...patch}}),false);
  assert.equal(requiresWorkspaceControl('browser_workspace_hover',{}),true);
  assert.equal(BROWSER_ACTION_TOOLS.has('browser_workspace_hover'),false,'owned hover is not a shared Source action tool');
});

for(const version of [undefined,2])test(`hover capability ${version??'absent'} grants neither eligibility nor dispatch`,async t=>{
  const h=await setup(t,version);
  assert.equal(h.native.browser.workspaceActionsAvailable('hover-chat','hover-rid'),true,'existing actions v1 is unchanged');
  assert.equal(h.native.browser.workspaceHoverAvailable('hover-chat','hover-rid'),false);
  await assert.rejects(h.work(query()),{code:'unavailable'});
  assert.equal(h.native.requests.some(r=>r.method==='context/workspace'),false);
});

test('hover v1 requires the existing exact control capability',async t=>{
  const h=await setup(t,1,()=>envelope(),2);
  assert.equal(h.native.browser.workspaceHoverAvailable('hover-chat','hover-rid'),false);
  await assert.rejects(h.work(query()),{code:'unavailable'});
  assert.equal(h.native.requests.some(r=>r.method==='context/workspace'),false);
});

test('hover dispatch preserves exact View owner, target and sampled epoch without Source permission',async t=>{
  const h=await setup(t,1,p=>{
    assert.deepEqual(p.query,query().query);assert.equal(p.controlEpoch,epoch);return envelope();
  });
  assert.equal(h.native.browser.workspaceHoverAvailable('hover-chat','hover-rid'),true);
  assert.equal(h.native.browser.workspaceHoverAvailable('other-chat','hover-rid'),false);
  assert.equal(h.native.browser.workspaceHoverAvailable('hover-chat','other-rid'),false);
  const result=await h.work(query());assert.ok('action'in result);assert.equal(result.action.status,'applied');
  assert.equal(result.action.ref,null);assert.deepEqual(result.action.nodes,[]);
  const wire=h.native.requests.findLast(r=>r.method==='context/workspace')!.payload;
  assert.equal(wire.requestId,'hover-rid');assert.equal(wire.sessionId,'hover-chat');assert.equal(wire.surfaceId,h.surface.id);
  assert.equal(wire.token,h.leases.get('hover-rid')!.token);assert.equal(wire.targetId,page.targetId);assert.equal(wire.targetStamp,page.targetStamp);
  assert.equal(h.native.requests.some(r=>['context/action','context/pins','context/action-begin'].includes(r.method)),false);
  await h.native.browser.endBrowserNavigation('hover-chat','hover-rid');
  assert.equal(h.native.browser.workspaceHoverAvailable('hover-chat','hover-rid'),false);
  await assert.rejects(h.work(query()),{code:'unavailable'});
});

test('hover rejects malformed target results, preserves unknown and accepts a real sensitive refusal',async t=>{
  let value:unknown={...envelope(),document:{...document,tabId:'other-page'}};
  const h=await setup(t,1,()=>value);
  await assert.rejects(h.work(query()),{code:'protocol-error'});
  value={...envelope(),action:action('unknown')};
  const unknown=await h.work(query());assert.ok('action'in unknown);assert.equal(unknown.action.status,'unknown');
  value={...envelope(),action:{...action('requires-user'),policyReason:'sensitive-control'}};
  const refused=await h.work(query());assert.ok('action'in refused);assert.equal(refused.action.status,'requires-user');
  assert.equal(h.signal.aborted,false);
});

test('a Source-bound request cannot borrow the owned hover handshake',async t=>{
  const h=await setup(t,1);
  h.native.addTab({tabId:'source-page',documentId:'source-document',bindingSessionId:'source-chat',sharedSessionIds:[]});
  const state=await h.native.browser.state(h.surface.id);assert.ok(state.sessionId&&state.selectionKey);
  await h.native.browser.bindPrompt(h.surface.id,state.sessionId,'source-rid',state.selectionKey);
  assert.equal(h.leases.get('source-rid')?.purpose,'source-bound');
  assert.equal(h.native.browser.workspaceHoverAvailable(state.sessionId,'source-rid'),false);
  assert.equal(h.native.browser.workspaceHoverAvailable('hover-chat','hover-rid'),true);
  await assert.rejects(h.native.browser.workspace({...h.request,sessionId:state.sessionId,requestId:'source-rid'} as BrowserContextPreparation,query()),{code:'unavailable'});
  assert.equal(h.native.requests.some(r=>r.method==='context/workspace'),false);
});

test('End rejects late hover output instead of letting an old request publish',async t=>{
  const entered=Promise.withResolvers<void>(),release=Promise.withResolvers<void>();
  const h=await setup(t,1,async()=>{entered.resolve();await release.promise;return envelope();});
  t.after(()=>release.resolve());
  const pending=h.work(query()),rejected=assert.rejects(pending);
  await entered.promise;await h.native.browser.endBrowserNavigation('hover-chat','hover-rid');
  release.resolve();await rejected;assert.equal(h.signal.aborted,true);
});

for(const status of ['applied','unknown'])test(`hover receipt presentation is movement only: ${status}`,()=>{
  const add=(seq:number,type:string,data:unknown)=>({seq,type,data,time:seq}) as TranscriptEvent;
  const body={operation:'action',targetId:page.targetId,targetStamp:page.targetStamp,actorGeneration:generation,
    documentId:page.documentId,action:action(status),page};
  const events=[add(1,'turn/start',{turn:1}),add(2,'step/start',{turn:1,step:1}),
    add(3,'tool/call',{turn:1,step:1,callId:'hover-call',name:'browser_workspace_hover',arguments:JSON.stringify({target_id:page.targetId,target_stamp:page.targetStamp,ref,node_id:3})}),
    add(4,'tool/result',{turn:1,step:1,message:{toolCallId:'hover-call',isError:false,content:[{type:'text',text:JSON.stringify(body)}]}}),
    add(5,'turn/end',{turn:1,reason:{kind:'completed'}})];
  const record=projectExecutionRecords(events).get(1)![0]!;
  assert.equal(record.label,'移到网页控件');assert.equal(record.state,status==='applied'?'succeeded':'unknown');
  assert.equal(record.readOnly,false);assert.doesNotMatch(record.text,/菜单|完成任务/);
  const row=projectTranscript(events).rows.find(row=>row.kind==='turn');assert.ok(row?.kind==='turn');
  assert.ok(row.workspaceTargets?.includes(page.targetId),'hover retains its actual work-card target');
});
