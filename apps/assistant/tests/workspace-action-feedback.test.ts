import {NativeChannelError} from '../src/browser/native-channel.ts';
import type {BrowserContextProvider} from '../src/host/browser-context.ts';
import assert from 'node:assert/strict';
import {test} from 'node:test';
import type {SessionId} from '@deepseek-ai/dsh-session/types';
import type {SessionRequestId} from '@deepseek-ai/dsh-api-session-controller/types';
import {parseWorkspaceDialogs,type WorkspaceActionResult} from '../src/browser/workspace.ts';

test('dialog protocol never accepts prompt data, confirm decisions or unbounded text',()=>{
  for(const row of [{type:'confirm',disposition:'dismissed',untrustedPageText:''},
    {type:'prompt',disposition:'requires-user',value:'private'},
    {type:'alert',disposition:'dismissed',untrustedPageText:'x'.repeat(257)}])
    assert.equal(parseWorkspaceDialogs([row]),undefined);
  assert.ok(parseWorkspaceDialogs([{type:'alert',disposition:'dismissed',untrustedPageText:'invalid'}]));
});
test('a blocking page decision preserves unknown delivery and skips renderer observation',async()=>{
  const ops:string[]=[];
  const provider={async prepare(){throw Error();},async workspace(){ops.push('unexpected');return observedControls();}};
  const request={sessionId:'sid' as SessionId,requestId:'rid' as SessionRequestId,signal:new AbortController().signal};
  const native:WorkspaceActionResult={...observedControls(),pageAlerts:[{type:'confirm',disposition:'requires-user'}],
    action:{sourceId:'work',documentId:'doc',url:observedPage.url,status:'unknown',ref:null,inputStopped:false,nodes:[],truncated:false,view:null}};
  const result=await observeAfterWorkspaceAction(provider,request,{operation:'click',nodeId:44,ref:'old-ref'},native,()=>true);
  assert.ok('action' in result);assert.equal(result.action.status,'unknown');
  assert.deepEqual(result.pageAlerts,native.pageAlerts);
  assert.equal(result.observationError?.code,'page-dialog-open');assert.deepEqual(ops,[]);
});
import {observeAfterWorkspaceAction,observeWorkspaceTarget} from '../src/host/workspace-action-feedback.ts';

const observedPage={targetId:'work',targetStamp:'stamp',documentId:'doc',url:'https://example.test/',title:'Example'};
const observedControls=():WorkspaceActionResult=>({operation:'action',...observedPage,actorGeneration:'generation',page:observedPage,
  action:{sourceId:'work',documentId:'doc',url:observedPage.url,status:'observed',inputStopped:true,ref:'fresh-ref',truncated:false,view:null,
    nodes:[{node_id:7,kind:24,form_control_type:15,field_value:'',label:'搜索',in_viewport:true,is_disabled:false},
      {node_id:44,kind:24,form_control_type:17,has_form_owner:false,text:'搜索入口',in_viewport:true,is_disabled:false},
      {node_id:45,kind:24,form_control_type:15,is_sensitive_control:true,label:'Private',in_viewport:true},
      {node_id:46,kind:24,form_control_type:15,is_disabled:true,label:'Disabled',in_viewport:true}]}});
function assertDescribedControls(result:WorkspaceActionResult){
  const action=result.action as unknown as {nodes:{node_id:number;control_kind?:string}[];editableControls?:{node_id:number;controlKind:string;label?:string}[]};
  assert.deepEqual(action.editableControls,[{node_id:7,controlKind:'text-input',label:'搜索'}],
    'workspace observations must distinguish the actual editable input from a button using the existing shared-page projection');
  assert.ok(Object.keys(action).indexOf('editableControls')<Object.keys(action).indexOf('nodes'),
    'the model must receive the small real input summary before the full raw node array');
  assert.equal(action.nodes.find(n=>n.node_id===44)?.control_kind,'button');
  assert.equal(action.nodes.find(n=>n.node_id===45)?.control_kind,undefined,'sensitive controls gain no new description');
}

test('workspace direct observation describes real input controls without changing Native identities or fields',async()=>{
  const native=observedControls(),before=structuredClone(native);
  const result=await observeAfterWorkspaceAction({async prepare(){throw Error('observe must not dispatch again');}},
    {sessionId:'sid' as SessionId,requestId:'rid' as SessionRequestId,signal:new AbortController().signal},
    {operation:'observe'},native,()=>true);
  assert.equal(result.operation,'action');assert.ok('action'in result);assertDescribedControls(result as WorkspaceActionResult);
  assert.deepEqual(native,before,'derived descriptions must not mutate the original Native receipt');
  for(const [index,node]of native.action.nodes.entries())for(const [key,value]of Object.entries(node))
    assert.deepEqual((result as WorkspaceActionResult).action.nodes[index]![key],value);
  assert.equal((result as WorkspaceActionResult).action.ref,native.action.ref);
  assert.equal(result.requestedOperation,'observe');
});

test('recovery and post-action observations use the same control descriptions with only one read-only observation',async()=>{
  const fresh=observedControls(),before=structuredClone(fresh),operations:string[]=[];
  const provider={async prepare(){throw Error('not shared');},async workspace(_request:unknown,query:{operation:string}){
    operations.push(query.operation);assert.equal(query.operation,'action');return fresh;
  }};
  const request={sessionId:'sid' as SessionId,requestId:'rid' as SessionRequestId,signal:new AbortController().signal};
  const recovery=await observeWorkspaceTarget(provider,request,'work',()=>true,observedPage);
  assert.ok(recovery.nextObservation);assertDescribedControls(recovery.nextObservation);assert.deepEqual(operations,['action']);
  assert.equal(fresh.action.status,'observed');
  const native:WorkspaceActionResult={...fresh,action:{sourceId:'work',documentId:'doc',url:observedPage.url,
    status:'unknown',ref:null,inputStopped:true,nodes:[],truncated:false,view:null,failureCode:'kUnknownInput'}};
  const result=await observeAfterWorkspaceAction(provider,request,{operation:'fill',nodeId:44,ref:'old-ref',text:'query'},native,()=>true);
  assert.ok(result.nextObservation);assertDescribedControls(result.nextObservation);
  assert.ok('action'in result);assert.deepEqual(result.action,native.action,'the original input effect remains unknown despite a new observation');
  assert.equal(result.requestedOperation,'fill');assert.deepEqual(operations,['action','action']);assert.deepEqual(fresh,before);
});

test('an observation guard rejection does not prove takeover or change the click receipt',async()=>{
  for(const phase of ['assistant','human','taking'] as const){
    const calls:string[]=[];
    const provider:BrowserContextProvider={async prepare(){throw Error('unexpected');},
      async workspaceControl(){return {operation:'control',version:1,phase,epoch:'same'};},
      async workspace(_request,query){
        calls.push(query.operation==='action'?query.query.operation:query.operation);
        throw new NativeChannelError('control-changed','refused');
      }};
    const native:WorkspaceActionResult={...observedControls(),action:{sourceId:'work',documentId:'doc',url:observedPage.url,truncated:false,view:null,
      status:'unknown',inputStopped:false,ref:null,nodes:[]}};
    const result=await observeAfterWorkspaceAction(provider,
      {sessionId:'sid' as SessionId,requestId:'rid' as SessionRequestId,signal:new AbortController().signal,workspaceControlEpoch:'same'},
      {operation:'click',nodeId:7,ref:'old-ref'},native,()=>true);
    assert.ok('action'in result);assert.deepEqual(result.action,native.action);
    assert.equal(result.nextObservation,undefined);
    assert.equal(result.observationError?.code,phase==='assistant'?'observation-guard-rejected':
      phase==='human'?'workspace-human-controlled':'control-changed');
    assert.deepEqual(calls,phase==='assistant'?['observe']:[]);
  }
});

test('a refused child navigation is explained locally while the original input effect stays unknown',async()=>{
  for(const failureCode of ['kNewTabDeniedByScope','kElementOffscreen']){
    const receipt:WorkspaceActionResult={operation:'action',targetId:'work',targetStamp:'stamp',documentId:'doc',actorGeneration:'generation',
      action:{sourceId:'work',documentId:'doc',url:'https://example.test/',status:'unknown',failureCode,inputStopped:true,ref:null,nodes:[],truncated:false,view:null}};
    const before=JSON.stringify(receipt);
    const result=await observeAfterWorkspaceAction({async prepare(){throw Error('no request is live');}},
      {sessionId:'sid' as SessionId,requestId:'rid' as SessionRequestId,signal:AbortSignal.abort()},
      {operation:'click',ref:'ref',nodeId:2},receipt,()=>false);
    assert.ok('action' in result);assert.deepEqual(result.action,receipt.action);assert.equal(JSON.stringify(receipt),before);
    assert.equal(result.observationError?.code,'request-ended');assert.equal(result.nextObservation,undefined);
    if(failureCode==='kNewTabDeniedByScope'){
      assert.match(result.feedback!,/子标签导航/,'the Native failure concerns child navigation, not every click tool');assert.match(result.feedback!,/拒绝/);
      assert.match(result.feedback!,/不代表.*操作.*关闭/);assert.match(result.feedback!,/未知/);
    }else assert.doesNotMatch(result.feedback!,/子标签/,'do not invent a child-tab diagnosis for other failures');
  }
});

for(const mode of ['direct','upgrade','changed','login','missing','loading','stale','takeover','canceled'] as const){
  test('click reconciles only the exact owned child — '+mode,async()=>{
    const requested=mode==='upgrade'?'http://example.test/news':'https://example.test/news';
    const child={targetId:'child',targetStamp:'child-stamp',documentId:'child-doc',title:'News',
      url:mode==='upgrade'?'https://example.test/news':mode==='changed'?'https://example.test/news/':mode==='login'?'https://accounts.example.test/login':requested};
    const controller=new AbortController();
    const receipt:WorkspaceActionResult={...observedControls(),action:{sourceId:'work',documentId:'doc',url:observedPage.url,inputStopped:true,truncated:false,view:null,
      status:'applied',ref:null,nodes:[],createdTabId:child.targetId,createdTabUrl:requested}};
    const calls:string[]=[];
    const provider:BrowserContextProvider={
      async prepare(){throw Error('unexpected');},
      async workspace(_,q){
        calls.push(q.operation);
        if(q.operation==='list'){
          if(mode==='takeover')controller.abort();
          return {version:1,operation:'list',selectionStamp:'selection',pages:[
            observedPage,{...child,targetId:'same-url-decoy'},
            ...mode==='missing'?[]:[{...child,documentId:mode==='loading'?null:child.documentId}]]};
        }
        assert.equal(q.operation,'action');
        assert.equal(q.targetId,child.targetId);assert.equal(q.targetStamp,child.targetStamp);
        assert.equal(q.query.operation,'observe');
        if(mode==='canceled')controller.abort();
        return {...observedControls(),...child,page:child,action:{...observedControls().action,
          sourceId:child.targetId,documentId:mode==='stale'?'different':child.documentId,url:child.url}};
      }
    };
    const result=await observeAfterWorkspaceAction(provider,
      {sessionId:'sid' as SessionId,requestId:'rid' as SessionRequestId,signal:controller.signal},
      {operation:'click',ref:'old',nodeId:4},receipt,()=>true);
    assert.ok('action'in result);assert.deepEqual(result.action,receipt.action);
    assert.equal(result.childNavigation?.requestedUrl,requested);
    assert.deepEqual(calls,['missing','loading','takeover'].includes(mode)?['list']:['list','action']);
    if(['direct','upgrade','changed','login'].includes(mode)){
      assert.equal(result.childNavigation?.observedUrl,child.url);
      assert.equal(result.childNavigation?.status,'observed');
      assert.equal(result.nextObservation?.targetId,child.targetId);
      assert.equal(result.nextObservation?.action.url,child.url);
      assert.equal(result.observationError,undefined);
      assert.match(result.feedback!,mode==='direct'?/地址一致/:mode==='upgrade'?/HTTPS/:mode==='login'?/站点不同/:/地址不同/);
    }else{
      assert.equal(result.childNavigation?.observedUrl,null);
      assert.equal(result.childNavigation?.status,'unknown');
      assert.equal(result.nextObservation,undefined);
      assert.equal(result.observationError?.code,['canceled','takeover'].includes(mode)?'request-ended':'stale-document');
      assert.match(result.feedback!,/未核实/);
    }
  });
}

test('a window request is not a child grant or a navigation receipt',async()=>{
  const url='https://service.example.org/routes';
  const calls:string[]=[];
  const request={sessionId:'sid' as SessionId,requestId:'rid' as SessionRequestId,
    workspaceControlEpoch:'same',signal:new AbortController().signal};
  let epoch='same',take=false;
  const provider:BrowserContextProvider={async prepare(){throw Error('unexpected');},
    async workspaceControl(){return {operation:'control',version:1,phase:'assistant',epoch};},
    async workspace(_,q){
      calls.push(q.operation==='action'?q.query.operation:q.operation);
      if(take)epoch='returned';
      return observedControls();
    }};
  const run=(windowRequest:string,status:'applied'|'unknown'='applied')=>{
    const fresh=observedControls();
    return observeAfterWorkspaceAction(provider,request,{operation:'click',ref:'old-ref',nodeId:44},
      {...fresh,windowRequest,action:{sourceId:'work',documentId:'doc',url:observedPage.url,inputStopped:true,truncated:false,view:null,ref:null,nodes:[],status}},()=>true);
  };
  const receipt=await run(url);
  assert.equal(receipt.windowOpen?.ownership,'unconfirmed');
  assert.equal(receipt.windowOpen?.navigateDestination.arguments.target_id,'work');
  assert.equal(receipt.nextObservation?.targetId,'work');
  assert.equal(receipt.childNavigation?.observedUrl,null);
  assert.deepEqual(calls,['observe']);
  for(const invalid of ['https://a.example.org/?key=secret','https://user:pwd@example.org/',
      'https://127.0.0.1/x','javascript:alert(1)','https://a.example.org/#private']){
    const rejected=await run(invalid);
    assert.equal(rejected.windowOpen,undefined);
    assert.equal(JSON.stringify(rejected).includes(invalid),false);
  }
  assert.equal((await run(url,'unknown')).windowOpen,undefined);
  take=true;
  const changed=await run(url);
  assert.equal(changed.windowOpen,undefined);
  assert.equal(changed.observationError?.code,'control-changed');
  assert.ok(calls.every(op=>op==='observe'));
});
