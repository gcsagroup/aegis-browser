import assert from 'node:assert/strict';
import {test} from 'node:test';
import {randomUUID} from 'node:crypto';
import {projectExecutionRecords} from '../src/client/execution-records.ts';
import {projectTranscript,type TranscriptEvent} from '../src/client/transcript.ts';

const initial = {operation:'fill',target_id:'work',target_stamp:'document-stamp',ref:randomUUID(),node_id:3,text:'PRIVATE_PHONE'};
const applied = {operation:'action',targetId:'work',targetStamp:'document-stamp',documentId:'doc-A',actorGeneration:'generation',
  page:{targetId:'work',targetStamp:'document-stamp',documentId:'doc-A',url:'https://example.test/work',title:'Work'},
  action:{sourceId:'work',documentId:'doc-A',url:'https://example.test/work',status:'applied',inputStopped:true}};
function scenario(typed=true,priorObservation=false) {
  const events:TranscriptEvent[]=[];
  const add=(type:TranscriptEvent['type'],data:unknown)=>events.push({seq:events.length+1,time:1790000000000+events.length,type,data} as TranscriptEvent);
  const call=(id:string,args:unknown)=>add('tool/call',{turn:1,step:1,callId:id,name:'browser_workspace_action',arguments:JSON.stringify(args)});
  const result=(id:string,body:unknown)=>add('tool/result',{turn:1,step:1,message:{toolCallId:id,isError:false,content:[{type:'text',text:JSON.stringify(body)}]}});
  const reject=()=>add('tool/result',{turn:1,step:1,message:{toolCallId:'old',isError:true,content:[{type:'text',text:'Error: observation-required'}]},
    ...typed?{error:{name:'HarnessError',code:'observation-required'}}:{}});
  const end=()=>{add('assistant/message',{turn:1,step:2,message:{role:'assistant',content:[{type:'text',text:'填好了。'}]}});add('turn/end',{turn:1,reason:{kind:'completed'}});};
  add('turn/start',{turn:1});add('user/message',{id:'input',role:'user',source:{kind:'user',rpcId:'request'},content:[{type:'text',text:'填一下电话。'}]});
  if(priorObservation){
    call('before',{operation:'observe',target_id:initial.target_id,target_stamp:initial.target_stamp});
    result('before',{...applied,action:{...applied.action,status:'observed',ref:initial.ref,nodes:[]}});
  }
  call('old',initial);
  return {events,add,call,result,reject,end};
}
const rows=(events:TranscriptEvent[])=>projectExecutionRecords(events).get(1)!;
const notice=(events:TranscriptEvent[])=>projectTranscript(events).rows.find(r=>r.kind==='turn'&&r.turn===1);

test('workspace fill preflight is quiet while live and resolves only after exact fresh-reference fill',()=>{
  const s=scenario();s.reject();
  assert.equal(rows(s.events)[0]!.state,'not-dispatched');
  assert.equal(Reflect.get(notice(s.events)!,'actionNotice'),undefined);
  s.call('new',{...initial,ref:randomUUID()});s.result('new',applied);s.end();
  assert.equal(rows(s.events)[0]!.state,'not-dispatched','old operation never becomes success');
  assert.equal(rows(s.events)[0]!.resolved,true);
  assert.equal(Reflect.get(notice(s.events)!,'actionNotice'),undefined);
  assert.doesNotMatch(JSON.stringify(rows(s.events)),/PRIVATE_PHONE|document-stamp/);
});

for(const [label,args] of [
  ['other target',{...initial,target_id:'other'}],['new document',{...initial,target_stamp:'other-stamp'}],
  ['other node',{...initial,node_id:4}],['other text',{...initial,text:'OTHER_PHONE'}],
  ['extra argument',{...initial,unknown:'extra'}],['oversized command',{...initial,text:'x'.repeat(9000)}],
] as const)test('workspace recovery cannot hide a different command: '+label,()=>{
  const s=scenario();s.reject();s.call('new',{...args,ref:randomUUID()});s.result('new',applied);s.end();
  assert.equal(rows(s.events)[0]!.resolved,undefined);
  assert.match(String(Reflect.get(notice(s.events)!,'actionNotice')),/未执行/);
});

test('ordinary text-only error remains unknown even if a later fill succeeds',()=>{
  const s=scenario(false);s.reject();s.call('new',{...initial,ref:randomUUID()});s.result('new',applied);s.end();
  assert.equal(rows(s.events)[0]!.state,'unknown');assert.equal(rows(s.events)[0]!.resolved,undefined);
  assert.match(String(Reflect.get(notice(s.events)!,'actionNotice')),/结果未确认/);
});

test('workspace human input and unverified results never resolve an earlier preflight',()=>{
  for(const human of [true,false]){
    const s=scenario();s.reject();
    if(human)s.add('user/message',{id:'next',role:'user',source:{kind:'user',rpcId:'next-request'},content:[{type:'text',text:'等等'}]});
    s.call('new',{...initial,ref:randomUUID()});s.result('new',human?applied:{...applied,action:{...applied.action,status:'unknown'}});s.end();
    assert.equal(rows(s.events)[0]!.resolved,undefined);
  }
});

test('a call already in flight before the refusal cannot clear it with a late success',()=>{
  const s=scenario();s.call('new',{...initial,ref:randomUUID()});s.reject();s.result('new',applied);s.end();
  assert.equal(rows(s.events)[0]!.resolved,undefined);
});

test('late old refusal and success after a new human input cannot resolve its notice',()=>{
  const s=scenario();
  s.call('new',{...initial,ref:randomUUID()});
  s.add('user/message',{id:'next',role:'user',source:{kind:'user',rpcId:'next-request'},content:[{type:'text',text:'换一个任务'}]});
  s.reject();s.result('new',applied);s.end();
  assert.equal(rows(s.events)[0]!.resolved,undefined);
});

for(const code of ['workspace-human-controlled','control-changed'])test('Host control denial preserves the exact pre-dispatch fact: '+code,()=>{
  const s=scenario();
  s.add('tool/result',{turn:1,step:1,message:{toolCallId:'old',isError:true,content:[{type:'text',text:'Error: control changed'}]},
    error:{name:'WorkspaceControlDenied',code}});s.end();
  assert.equal(rows(s.events)[0]!.state,'not-dispatched');
  assert.doesNotMatch(String(Reflect.get(notice(s.events)!,'actionNotice')),/结果未确认/);
});

for(const error of [{name:'NativeChannelError',code:'control-changed'},{name:'WorkspaceControlDenied',code:'timeout'}])
test('a code or name alone cannot claim the effect was undispatched: '+JSON.stringify(error),()=>{
  const s=scenario();s.add('tool/result',{turn:1,step:1,message:{toolCallId:'old',isError:true,content:[{type:'text',text:'Error: user took over'}]},error});s.end();
  assert.equal(rows(s.events)[0]!.state,'unknown');
});

const refusal={version:1,operation:'action',dispatch:'not-dispatched',failureCode:'stale-document',
  targetId:initial.target_id,targetStamp:initial.target_stamp};
const refresh={...applied,targetStamp:'fresh-stamp',page:{...applied.page,targetStamp:'fresh-stamp'},action:{...applied.action,status:'observed',ref:'fresh-ref',nodes:[]}};
test('same-document fresh observation resolves only the expired observation warning, never the original action',()=>{
  const s=scenario(true,true);s.result('old',refusal);
  s.call('refresh',{operation:'observe',target_id:initial.target_id,target_stamp:'fresh-stamp'});s.result('refresh',refresh);s.end();
  const original=rows(s.events).find(r=>r.label==='填写网页')!;
  assert.equal(original.state,'not-dispatched');assert.equal(original.resolved,true);
  assert.equal(Reflect.get(notice(s.events)!,'actionNotice'),undefined);
});

test('a Native current-document preflight can repair a missing old observation without inventing prior input',()=>{
  const s=scenario();
  s.result('old',{...refusal,failureCode:'observation-required',documentId:'doc-A'});
  s.call('refresh',{operation:'observe',target_id:initial.target_id,target_stamp:'fresh-stamp'});s.result('refresh',refresh);s.end();
  const original=rows(s.events).find(r=>r.label==='填写网页')!;
  assert.equal(original.state,'not-dispatched');assert.equal(original.resolved,true);
});

test('a complete observation of another document cannot replace the Native preflight document',()=>{
  const s=scenario();s.result('old',{...refusal,failureCode:'observation-required',documentId:'doc-B'});
  s.call('refresh',{operation:'observe',target_id:initial.target_id,target_stamp:'fresh-stamp'});s.result('refresh',refresh);s.end();
  assert.equal(rows(s.events).find(r=>r.label==='填写网页')!.resolved,undefined);
});

for(const mode of ['no-prior-proof','new-document','other-target','old-in-flight','new-input','unknown','malformed'] as const)
test('an observation cannot hide a different or unproven failed action: '+mode,()=>{
  const s=scenario(mode!=='unknown',mode!=='no-prior-proof');
  if(mode==='old-in-flight')s.call('refresh',{operation:'observe',target_id:initial.target_id,target_stamp:'fresh-stamp'});
  if(mode==='unknown')s.reject();else s.result('old',mode==='malformed'?{...refusal,actorGeneration:'forged'}:refusal);
  if(mode==='new-input')s.add('user/message',{id:'next',role:'user',source:{kind:'user',rpcId:'next'},content:[{type:'text',text:'等等'}]});
  const target=mode==='other-target'?'other':initial.target_id;
  if(mode!=='old-in-flight')s.call('refresh',{operation:'observe',target_id:target,target_stamp:'fresh-stamp'});
  s.result('refresh',{...refresh,targetId:target,...mode==='new-document'?{documentId:'doc-B'}:{},
    page:{...refresh.page,targetId:target,...mode==='new-document'?{documentId:'doc-B'}:{}},
    action:{...refresh.action,sourceId:target,...mode==='new-document'?{documentId:'doc-B'}:{}}});s.end();
  const original=rows(s.events).find(r=>r.label==='填写网页')!;
  assert.equal(original.resolved,undefined);
  assert.match(String(Reflect.get(notice(s.events)!,'actionNotice')),/未执行|结果未确认/);
});

for(const value of [{...refresh,page:undefined},{...refresh,page:{...refresh.page,documentId:'doc-B'}},
  {...refresh,page:{...refresh.page,targetStamp:'other'}},{...refresh,action:{...refresh.action,ref:''}},
  {...refresh,actorGeneration:undefined},{...refresh,action:{...refresh.action,url:'https://example.test/other'}}])
test('malformed observation identity cannot repair a Native preflight: '+JSON.stringify(value),()=>{
  const s=scenario(true,true);s.result('old',refusal);
  s.call('refresh',{operation:'observe',target_id:initial.target_id,target_stamp:'fresh-stamp'});s.result('refresh',value);s.end();
  assert.equal(rows(s.events).find(r=>r.label==='填写网页')!.resolved,undefined);
});
