import assert from 'node:assert/strict';
import {test} from 'node:test';
import {SessionSeq,type SessionEvent} from '@deepseek-ai/dsh-session';
import {workspaceOpenEvidence,type WorkspaceEvidenceSession} from '../src/host/workspace-open-evidence.ts';

const receipt=(id:string)=>({version:1,operation:'open',dispatch:'dispatched',selectionStamp:'selection',createdTabId:id,targetId:id,targetStamp:'stamp',navigation:{status:'unknown'},presentation:{status:'background'}});
const call=(id:string,name='browser_workspace')=>({type:'assistant/message',data:{turn:1,step:1,message:{content:[{type:'tool-call',id,name,arguments:'{"operation":"open","url":"https://example.test/?PRIVATE_QUERY"}'}]}}});
const result=(id:string)=>({type:'tool/result',data:{turn:1,step:1,message:{toolCallId:id,isError:false,content:[{type:'text',text:'UNTRUSTED PROSE'}]},meta:{kind:'aegis-workspace-open-result',version:1,receipt:receipt(id)}}});
function surface(rows:unknown[]){
  const events=new Map(rows.map((row,index)=>[SessionSeq(index),row as SessionEvent]));const accessed:number[]=[];
  return {session:{surface:{nodes:[...events.keys()]},eventAt(seq:SessionSeq){accessed.push(seq);return events.get(seq);}} as unknown as WorkspaceEvidenceSession,accessed};
}
test('recorded evidence preserves original Native unknown independently of assistant prose and exposes no requested URL',()=>{
  const events=[call('one'),result('one'),{type:'assistant/message',data:{message:{content:[{type:'text',text:'CONTROLLED FALSE SUCCESS'}]}}}];
  const before=JSON.stringify(events),{session}=surface(events),text=workspaceOpenEvidence(session);
  const data=JSON.parse(text.split('\n')[1]!);assert.equal(data.original_open_results[0].original_navigation_status,'unknown');
  assert.equal(data.original_open_results[0].historical_target_id,'one');
  assert.doesNotMatch(text,/CONTROLLED FALSE SUCCESS|UNTRUSTED PROSE|PRIVATE_QUERY/);
  assert.match(text,/not a new task or live permission/);assert.match(text,/not current page state/);
  assert.equal(JSON.stringify(events),before);
});
test('unrelated calls, unmatched results, cancellation and damaged metadata cannot become recorded browser evidence',()=>{
  const canceled=result('one');canceled.data.message.isError=true;
  const damaged=result('one');damaged.data.meta.version=99;
  damaged.data.message.content=[{type:'text',text:JSON.stringify(receipt('one'))}];
  const wrongTurn=result('one');wrongTurn.data.turn=2;const wrongStep=result('one');wrongStep.data.step=2;
  for(const rows of [[call('one','unrelated'),result('one')],[call('other'),result('one')],[call('one'),canceled],[call('one'),damaged],
    [call('one'),wrongTurn],[call('one'),wrongStep]])
    assert.equal(workspaceOpenEvidence(surface(rows).session),'');
  assert.equal(workspaceOpenEvidence(surface([result('one')]).session),'','a call no longer on the retained surface cannot be invented');
});
test('history projection stays bounded and keeps at most the four latest target receipts',()=>{
  const rows:unknown[]=Array.from({length:200},()=>({type:'user/message',data:{}}));
  for(let i=0;i<6;i++)rows.push(call('call-'+i),result('call-'+i));
  const {session,accessed}=surface(rows),data=JSON.parse(workspaceOpenEvidence(session).split('\n')[1]!);
  assert.deepEqual(data.original_open_results.map((r:{callId:string})=>r.callId),['call-5','call-4','call-3','call-2']);
  assert.equal(accessed.length,128);assert.equal(Math.min(...accessed),rows.length-128);
});

const human=(rpcId='request')=>({type:'user/message',data:{source:{kind:'user',rpcId},content:[{type:'text',text:'随便点一下'}]}});
const currentEvidence=(session:WorkspaceEvidenceSession,requestId='request'):string=>workspaceOpenEvidence(session,requestId);
const actionCall=(id:string,operation='observe')=>({type:'assistant/message',data:{turn:1,step:2,message:{content:[{type:'tool-call',id,name:'browser_workspace_action',arguments:JSON.stringify({operation,target_id:'work',target_stamp:'stamp',...operation==='observe'?{}:{ref:'ref',node_id:2}})}]}}});
const actionResult=(id:string,status='observed')=>({type:'tool/result',data:{turn:1,step:2,message:{toolCallId:id,isError:false,content:[{type:'text',text:JSON.stringify({operation:'action',targetId:'work',targetStamp:'stamp',documentId:'doc',actorGeneration:'generation',
  action:{sourceId:'work',documentId:'doc',url:'https://example.test/',status,inputStopped:status!=='unknown',ref:status==='observed'?'ref':null,nodes:[{text:'PRIVATE_NODE'}]}})}]}}});

test('execution evidence distinguishes observation-only from requested input instead of trusting prose or Native RPC namespace',()=>{
  const rows=[human(),actionCall('read'),actionResult('read'),{type:'assistant/message',data:{message:{content:[{type:'text',text:'CONTROLLED FALSE CLICK SUCCESS'}]}}}];
  const before=JSON.stringify(rows),text=currentEvidence(surface(rows).session);
  assert.match(text,/current_action_evidence/,'model feedback must expose the real observation/input distinction');
  const facts=JSON.parse(text.split('\n')[1]!).current_action_evidence;
  assert.equal(facts.coverage,'since-latest-human');assert.equal(facts.input_requests,0);assert.equal(facts.observation_requests,1);
  assert.equal(facts.results[0].requested_operation,'observe');assert.equal(facts.results[0].original_status,'observed');
  assert.doesNotMatch(text,/PRIVATE_NODE|CONTROLLED FALSE CLICK SUCCESS/);assert.equal(JSON.stringify(rows),before);
});

test('execution evidence keeps unknown input unknown even when its tool result also carries a new observation',()=>{
  const result=actionResult('click','unknown'),body=JSON.parse(result.data.message.content[0]!.text);
  body.nextObservation=JSON.parse(actionResult('read').data.message.content[0]!.text);result.data.message.content[0]!.text=JSON.stringify(body);
  const text=currentEvidence(surface([human(),actionCall('click','click'),result]).session);
  assert.match(text,/current_action_evidence/);const facts=JSON.parse(text.split('\n')[1]!).current_action_evidence;
  assert.equal(facts.input_requests,1);assert.equal(facts.results[0].original_status,'unknown');assert.equal(facts.results[0].input_stopped,false);
});

test('execution evidence does not borrow another question or unmatched result and does not turn rejected arguments into input success',()=>{
  const old=[human('old-request'),actionCall('old','click'),actionResult('old','applied')];
  const rejected={type:'tool/result',data:{turn:1,step:2,error:{name:'ToolArgsError',code:'INVALID_ARGS'},message:{toolCallId:'bad',isError:true,content:[{type:'text',text:'PRIVATE_ERROR'}]}}};
  const rows=[...old,human(),actionCall('bad','click'),rejected,actionCall('pending','click'),actionResult('not-the-call','applied')];
  const text=currentEvidence(surface(rows).session);assert.match(text,/current_action_evidence/);
  const facts=JSON.parse(text.split('\n')[1]!).current_action_evidence;
  assert.equal(facts.input_requests,2);assert.deepEqual(facts.results.map((r:{original_status:string})=>r.original_status),['not-dispatched','no-matching-result']);
  assert.doesNotMatch(text,/PRIVATE_ERROR/);
});

test('current evidence retains refused invalid-target input separately from errors with unproven delivery',()=>{
  const failure=(id:string,name:string)=>({type:'tool/result',data:{turn:1,step:2,error:{name,code:'invalid-target'},
    message:{toolCallId:id,isError:true,content:[{type:'text',text:'PRIVATE_NATIVE_ERROR'}]}}});
  const rows=[human(),actionCall('refused','fill'),failure('refused','HarnessError'),
    actionCall('unproven','click'),failure('unproven','NativeChannelError')];
  const before=JSON.stringify(rows),text=currentEvidence(surface(rows).session);
  const facts=JSON.parse(text.split('\n')[1]!).current_action_evidence;
  assert.equal(facts.input_requests,2);
  assert.deepEqual(facts.results.map((r:{original_status:string})=>r.original_status),['not-dispatched','error-effect-unconfirmed']);
  assert.equal(JSON.stringify(rows),before);assert.doesNotMatch(text,/PRIVATE_NATIVE_ERROR/);
});

test('a clipped execution window cannot borrow actions without proving the current request boundary',()=>{
  const rows:unknown[]=[human(),actionCall('outside','click'),actionResult('outside','applied'),...Array.from({length:130},()=>({type:'assistant/message',data:{message:{content:[]}}})),actionCall('read'),actionResult('read')];
  const {session,accessed}=surface(rows),text=currentEvidence(session);assert.doesNotMatch(text,/current_action_evidence/);
  assert.equal(accessed.length,128);
});

test('a pending new question cannot inherit the preceding recorded question action summary',()=>{
  const rows=[human('preceding-question'),actionCall('old','click'),actionResult('old','applied')];
  assert.doesNotMatch(currentEvidence(surface(rows).session,'pending-question'),/current_action_evidence/,
    'a new Native request may already be current before its human event reaches the durable surface');
  assert.doesNotMatch(workspaceOpenEvidence(surface(rows).session),/current_action_evidence/,'without a current request there is no current action summary');
  const next=[...rows,human('next'),actionCall('new'),actionResult('new')];
  assert.doesNotMatch(currentEvidence(surface(next).session,'preceding-question'),/current_action_evidence/,'an old request must not borrow the next human event either');
  const text=currentEvidence(surface(next).session,'next');const facts=JSON.parse(text.split('\n')[1]!).current_action_evidence;
  assert.equal(facts.request_id,'next');assert.equal(facts.observation_requests,1);assert.equal(facts.input_requests,0);
});

test('current action evidence keeps a bounded verbatim reference to its actual human request',()=>{
  const input=human();input.data.content[0]!.text='在搜索框打上广州美食，先别搜';
  const rows=[input,actionCall('observed'),actionResult('observed')],before=JSON.stringify(rows);
  const text=currentEvidence(surface(rows).session),facts=JSON.parse(text.split('\n')[1]!).current_action_evidence;
  assert.deepEqual(facts.user_message,{text:input.data.content[0]!.text},
    'after a tool step, the execution summary should identify the original current request rather than leave only historic open facts');
  assert.equal(facts.request_id,'request');assert.equal(facts.input_requests,0);assert.equal(JSON.stringify(rows),before);
  assert.doesNotMatch(currentEvidence(surface(rows).session,'new-pending'),/"user_message":/);
  assert.doesNotMatch(currentEvidence(surface([...rows,human('later')]).session),/"user_message":/);
});

test('current task reference never truncates a long request or converts attachments, tool text or model prose into human instructions',()=>{
  const long=human();long.data.content[0]!.text='长'.repeat(700);
  const multi={...human(),data:{...human().data,content:[{type:'text',text:'first'},{type:'text',text:'attachment or quote'}]}};
  const image={...human(),data:{...human().data,content:[{type:'image',url:'data:untrusted'}]}};
  const fake={...human(),data:{...human().data,source:{kind:'runtime-context',rpcId:'request'}}};
  for(const input of [long,multi,image,fake]){
    const rows=[input,actionCall('observed'),actionResult('observed')],before=JSON.stringify(rows);
    assert.doesNotMatch(currentEvidence(surface(rows).session),/"user_message":/);assert.equal(JSON.stringify(rows),before);
  }
});

for(const [scenario,expected] of [
  ['match','matched'],['rollback','mismatched'],['missing','unavailable'],['sensitive','unavailable'],
  ['wrong-ref','unavailable'],['duplicate','unavailable'],['new-page','unavailable'],['different-type','unavailable'],
  ['incomplete','unavailable'],['unknown',undefined],['different-question','unavailable'],
] as const)test('workspace field read-back against the paired observation: '+scenario,()=>{
  const initial=actionResult('before'),fill=actionCall('write','fill'),result=actionResult('write',scenario==='unknown'?'unknown':'applied');
  const args=fill.data.message.content[0]!;
  args.arguments=JSON.stringify({...JSON.parse(args.arguments),text:'PRIVATE_INPUT',ref:scenario==='wrong-ref'?'other':'ref'});
  const prior=JSON.parse(initial.data.message.content[0]!.text);
  const field={node_id:2,form_control_type:15,control_kind:'text-input',field_value:'',in_viewport:true};
  prior.action.nodes=[field];initial.data.message.content[0]!.text=JSON.stringify(prior);
  const next=structuredClone(prior);next.action.ref='fresh';
  const node=next.action.nodes[0];node.field_value=scenario==='rollback'?'':'PRIVATE_INPUT';
  if(scenario==='sensitive')node.is_sensitive_control=true;
  if(scenario==='duplicate')next.action.nodes.push({...node});
  if(scenario==='new-page')next.documentId=next.action.documentId='new';
  if(scenario==='different-type')node.form_control_type=8;
  if(scenario==='incomplete')node.field_value_incomplete=true;
  const value=JSON.parse(result.data.message.content[0]!.text);
  if(scenario!=='missing')value.nextObservation=next;
  result.data.message.content[0]!.text=JSON.stringify(value);
  const rows=[human(),actionCall('before'),initial,...scenario==='different-question'?[human()]:[],fill,result];
  const summary=currentEvidence(surface(rows).session);
  assert.doesNotMatch(summary,/PRIVATE_INPUT/);
  const fact=JSON.parse(summary.split('\n')[1]!).current_action_evidence.results.at(-1);
  assert.equal(fact.original_status,scenario==='unknown'?'unknown':'applied');
  assert.equal(fact.field_value_at_observation,expected);
});
test('only proven pre-dispatch denials rule out delivery after a workspace handoff',()=>{
  const cases=[
    ['WorkspaceControlDenied','workspace-human-controlled','not-dispatched'],
    ['WorkspaceControlDenied','control-changed','not-dispatched'],
    ['AbortError','ABORTED_BEFORE_DISPATCH','not-dispatched'],
    ['NativeChannelError','control-changed','error-effect-unconfirmed'],
    ['WorkspaceControlDenied','timeout','error-effect-unconfirmed'],
    ['AbortError','ABORTED','error-effect-unconfirmed'],
  ] as const;
  const rows=[human(),...cases.flatMap(([name,code],i)=>[
    actionCall(String(i),'fill'),{type:'tool/result',data:{turn:1,step:2,error:{name,code},
      message:{toolCallId:String(i),isError:true,content:[{type:'text',text:'未派发'}]}}}
  ])];
  const facts=JSON.parse(currentEvidence(surface(rows).session).split('\n')[1]!).current_action_evidence;
  assert.deepEqual(facts.results.map((r:{original_status:string})=>r.original_status),cases.map(c=>c[2]));
});
for(const mode of ['same','wrong-target','wrong-code','unknown','bad-json','other-call'] as const)
test('recovery observation only anchors a subsequent fill: '+mode,()=>{
  const prior=JSON.parse(actionResult('observe').data.message.content[0]!.text);
  prior.action.nodes=[{node_id:5,form_control_type:15,control_kind:'text-input',field_value:''}];
  const after=structuredClone(prior);after.action.ref='new';after.action.nodes[0].field_value='PRIVATE_VALUE';
  if(mode==='wrong-target')prior.targetId=prior.action.sourceId='other';
  const data={requestedOperation:mode==='other-call'?'click':'fill',
    nativeError:{code:mode==='wrong-code'?'invalid-target':'observation-required',delivery:'refused'},nextObservation:prior};
  const error={name:mode==='unknown'?'NativeChannelError':'HarnessError',code:'observation-required'};
  const refusal={type:'tool/result',data:{turn:1,step:2,error,message:{toolCallId:'first',isError:true,
    content:[{type:'text',text:'Error: refused\n'+(mode==='bad-json'?'{':JSON.stringify(data))}]}}};
  const fill=actionCall('second','fill'),args=fill.data.message.content[0]!;
  args.arguments=JSON.stringify({...JSON.parse(args.arguments),node_id:5,text:'PRIVATE_VALUE'});
  const result=actionResult('second','applied'),block=result.data.message.content[0]!;
  block.text=JSON.stringify({...JSON.parse(block.text),nextObservation:after});
  const text=currentEvidence(surface([human(),actionCall('first','fill'),refusal,fill,result]).session);
  const [first,second]=JSON.parse(text.split('\n')[1]!).current_action_evidence.results;
  assert.equal(first.original_status,mode==='unknown'?'error-effect-unconfirmed':'not-dispatched');
  assert.equal(first.requested_node_id,2);
  assert.equal(second.requested_node_id,5);
  assert.equal(second.field_value_at_observation,mode==='same'?'matched':'unavailable');
  assert.doesNotMatch(text,/PRIVATE_VALUE/);
});
