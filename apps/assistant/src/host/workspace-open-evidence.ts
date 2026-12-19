import {verifyFilledText,type FillVerification} from '../browser/action-feedback.ts';
import type {Agent} from '@deepseek-ai/dsh-agent';
import type {SessionEvent} from '@deepseek-ai/dsh-session';
import {isWorkspaceOpenCall,readWorkspaceOpenResult} from '../browser/workspace-open-result.ts';
import {parseWorkspaceActionRefusal,workspaceInputPrevented} from '../browser/workspace.ts';

export type WorkspaceEvidenceSession=Pick<Agent['session'],'surface'|'eventAt'>;

const object=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value);
// Only compare observations delivered on this request's surface. An observed
// field value says nothing about submission, persistence or search results.
function observation(value:unknown){
  if(!object(value)||value.operation!=='action'||!object(value.action))return;
  const {action,targetId,targetStamp,documentId,actorGeneration}=value;
  if(typeof targetId!=='string'||!targetId||typeof targetStamp!=='string'||!targetStamp||
    typeof actorGeneration!=='string'||!actorGeneration||typeof documentId!=='string'||!documentId||
    action.sourceId!==targetId||action.documentId!==documentId||action.status!=='observed'||action.inputStopped!==true||
    typeof action.url!=='string'||!action.url||typeof action.ref!=='string'||!action.ref||
    !Array.isArray(action.nodes)||!action.nodes.every(object))return;
  return {targetId,targetStamp,actorGeneration,documentId,ref:action.ref,url:action.url,nodes:action.nodes as Record<string,unknown>[]};
}

type Observation=ReturnType<typeof observation>;
// Only a typed Host refusal can carry a fresh observation. It can anchor
// the next call's readback, never establish delivery of the refused input.
function recoveryObservation(text:string,code:string,operation:string,args:Record<string,unknown>):Observation {
  const split=text.indexOf('\n');
  if(split<0)return;
  let body:unknown;
  try{body=JSON.parse(text.slice(split+1));}catch{return;}
  if(!object(body)||body.requestedOperation!==operation||!object(body.nativeError)||
    body.nativeError.code!==code||body.nativeError.delivery!=='refused'||body.observationError!==undefined)return;
  const page=observation(body.nextObservation);
  return page&&page.targetId===args.target_id&&page.targetStamp===args.target_stamp?page:undefined;
}

function fieldReadback(before:Observation,args:Record<string,unknown>,receipt:Record<string,unknown>):FillVerification['status']{
  const after=observation(receipt.nextObservation);
  if(!before||!after||receipt.observationError!==undefined||before.ref!==args.ref||before.targetId!==receipt.targetId||after.targetId!==before.targetId||
    before.targetStamp!==receipt.targetStamp||after.targetStamp!==before.targetStamp||
    before.actorGeneration!==receipt.actorGeneration||after.actorGeneration!==before.actorGeneration||
    before.documentId!==receipt.documentId||!object(receipt.action)||receipt.action.url!==before.url||
    typeof args.node_id!=='number'||!Number.isSafeInteger(args.node_id)||args.node_id<1||typeof args.text!=='string')return 'unavailable';
  const controls=before.nodes.filter(n=>n.node_id===args.node_id);
  const field=controls[0];
  if(controls.length!==1||field.is_sensitive_control===true||typeof field.form_control_type!=='number'||
    (field.control_kind!=='text-input'&&field.control_kind!=='search-input'))return 'unavailable';
  return verifyFilledText({sourceId:before.targetId,documentId:before.documentId,url:before.url,nodeId:args.node_id,
    controlType:field.form_control_type},args.text,{sourceId:after.targetId,documentId:after.documentId,url:after.url,
    nodes:after.nodes,status:'observed',inputStopped:true}).status;
}

type PendingFill = {id:string; args:Record<string,unknown>; receipt:Record<string,unknown>; field:FillVerification['status']};
export function currentFieldReadback(session:WorkspaceEvidenceSession,requestId:string,id:string,
    args:Record<string,unknown>,receipt:Record<string,unknown>):FillVerification['status'] {
  const pending:PendingFill={id,args,receipt,field:'unavailable'};
  actionEvidence(visibleEvents(session),requestId,pending);
  return pending.field;
}

/** Project only the current question's real calls and their paired delivered
 * results. Native's RPC operation "action" is not a claim that input ran. */
function actionEvidence(events:readonly SessionEvent[],requestId:string|undefined,pending?:PendingFill){
  const boundary=events.findLastIndex(event=>event.type==='user/message'&&event.data.source?.kind==='user');
  const human=boundary<0?undefined:events.at(boundary);
  // DSH may render context for the new pending input before that input reaches
  // the durable surface. The last recorded human is not necessarily current.
  if(!requestId||human?.type!=='user/message'||human.data.source?.kind!=='user'
    ||!('rpcId' in human.data.source)||human.data.source.rpcId!==requestId)return;
  // Quote only the exact current plain-text human input. Never synthesize a
  // task from model prose, truncate constraints or reinterpret attachments.
  const content=human.data.content;
  const plain=content.length===1&&content[0]?.type==='text'?content[0].text:undefined;
  const userMessage=plain?.trim()&&Buffer.byteLength(plain)<=2048?{text:plain}:undefined;
  const selected=events.slice(boundary+1);
  const calls=new Map<string,{callId:string;turn:number;step:number;operation:string;args:Record<string,unknown>;status:string;stopped?:boolean;result:boolean;field?:FillVerification['status']}>();
  let previous:Observation;
  for(const event of selected){
    if(event.type==='assistant/message')for(const block of event.data.message.content){
      if(block.type!=='tool-call'||!['browser_workspace_action','browser_workspace_observe','browser_workspace_hover'].includes(block.name)
        ||typeof block.arguments!=='string'||block.arguments.length>8192)continue;
      let args:unknown;try{args=JSON.parse(block.arguments);}catch{continue;}if(!object(args))continue;
      const operation=block.name==='browser_workspace_observe'?'observe':block.name==='browser_workspace_hover'?'hover':args.operation;
      if(typeof operation!=='string'||!['observe','click','fill','scroll','hover'].includes(operation))continue;
      calls.set(`${event.data.turn}:${event.data.step}:${block.id}`,{callId:block.id,turn:event.data.turn,step:event.data.step,operation,args,status:'no-matching-result',result:false});
    }
    if(event.type!=='tool/result')continue;
    const call=calls.get(`${event.data.turn}:${event.data.step}:${event.data.message.toolCallId}`);if(!call||call.result)continue;call.result=true;
    const before=previous;previous=undefined;
    if(event.data.message.isError){
      const error=event.data.error;
      const refused=error?.name==='HarnessError'&&(error.code==='observation-required'||error.code==='invalid-target');
      call.status=workspaceInputPrevented(error)||refused||
        (error?.name==='ToolArgsError'&&error.code==='INVALID_ARGS')?'not-dispatched':'error-effect-unconfirmed';
      const [part]=event.data.message.content;
      if(refused&&error.code&&part?.type==='text'&&event.data.message.content.length===1)
        previous=recoveryObservation(part.text,error.code,call.operation,call.args);
      continue;
    }
    let text='';for(const part of event.data.message.content)if(part.type==='text')text+=part.text;
    let value:unknown;try{value=JSON.parse(text);}catch{call.status='unverified-result';continue;}
    if(!object(value)||value.operation!=='action'||value.targetId!==call.args.target_id||value.targetStamp!==call.args.target_stamp){call.status='unverified-result';continue;}
    const {requestedOperation,feedback:ignoredFeedback,nextObservation:ignoredObservation,observationError:ignoredError,...native}=value;
    if(requestedOperation!==undefined&&requestedOperation!==call.operation){call.status='unverified-result';continue;}
    if(parseWorkspaceActionRefusal(native)){call.status='not-dispatched';continue;}
    const action=value.action;
    if(!object(action)||typeof value.documentId!=='string'||!value.documentId||action.documentId!==value.documentId
      ||action.sourceId!==call.args.target_id||typeof value.actorGeneration!=='string'||!value.actorGeneration
      ||typeof action.inputStopped!=='boolean'||typeof action.status!=='string'
      ||!(call.operation==='observe'?action.status==='observed':['applied','not-applied','document-changed','unknown','requires-user'].includes(action.status))){call.status='unverified-result';continue;}
    call.status=action.status;call.stopped=action.inputStopped;
    if(!pending&&call.operation==='fill'&&call.status==='applied'&&call.stopped){
      const field=value.fieldAtObservation;
      // Existing histories predate the bound result. Only those use the legacy reader.
      call.field=field===undefined?fieldReadback(before,call.args,value)
        :field==='matched'||field==='mismatched'?field:'unavailable';
    }
    previous=observation(call.operation==='observe'?value:value.nextObservation);
  }
  if(pending){
    const candidates=[...calls.values()].filter(c=>!c.result&&c.callId===pending.id&&c.operation==='fill');
    const args=candidates.at(0)?.args;
    if(candidates.length===1&&args&&
        args.target_id===pending.args.target_id
        &&args.target_stamp===pending.args.target_stamp
        &&args.ref===pending.args.ref
        &&args.node_id===pending.args.node_id
        &&args.text===pending.args.text)
      pending.field=fieldReadback(previous,pending.args,pending.receipt);
    return;
  }
  if(!calls.size)return;
  const rows=[...calls.values()];return {request_id:requestId,coverage:'since-latest-human',...userMessage?{user_message:userMessage}:{},
    input_requests:rows.filter(r=>r.operation!=='observe').length,observation_requests:rows.filter(r=>r.operation==='observe').length,
    results:rows.slice(-6).map(r=>({callId:r.callId,turn:r.turn,step:r.step,requested_operation:r.operation,original_status:r.status,
      ...r.operation==='fill'&&typeof r.args.node_id==='number'&&Number.isSafeInteger(r.args.node_id)&&r.args.node_id>0
        ?{requested_node_id:r.args.node_id}:{},
      ...r.field?{field_value_at_observation:r.field}:{},...r.stopped===undefined?{}:{input_stopped:r.stopped}}))};
}

/** A bounded view of existing model-visible receipts, not another outcome
 * store. Historical assistant text and captured-but-undelivered data are not
 * evidence. This projection never grants access or reconciles a live effect. */
export function workspaceOpenEvidence(session:WorkspaceEvidenceSession,currentRequestId?:string):string {
  const events=visibleEvents(session);
  const calls=new Set(events.flatMap(event=>event.type==='assistant/message'?event.data.message.content
    .flatMap(block=>block.type==='tool-call'&&isWorkspaceOpenCall(block.name,block.arguments)?[`${event.data.turn}:${event.data.step}:${block.id}`]:[]):[]));
  const records=[],targets=new Set<string>();
  for(const event of events.toReversed()){
    if(event.type!=='tool/result'||event.data.message.isError
      ||!calls.has(`${event.data.turn}:${event.data.step}:${event.data.message.toolCallId}`))continue;
    const receipt=readWorkspaceOpenResult(event.data.message.content,event.data.meta);
    if(!receipt)continue;
    const target=receipt.targetId??event.data.message.toolCallId;if(targets.has(target))continue;
    targets.add(target);
    records.push({callId:event.data.message.toolCallId,turn:event.data.turn,step:event.data.step,
      original_dispatch:receipt.dispatch,original_navigation_status:receipt.navigation.status,
      ...receipt.targetId?{historical_target_id:receipt.targetId,historical_target_stamp:receipt.targetStamp}:{}});
    if(records.length===4)break;
  }
  const actions=actionEvidence(events,currentRequestId);
  if(!records.length&&!actions)return '';
  return 'Recorded browser execution evidence, not a new task or live permission:\n'
    +JSON.stringify({kind:'aegis.workspace-open-evidence.v1',original_open_results:records,...actions?{current_action_evidence:actions}:{}})
    +'\nThese describe ORIGINAL calls, not current page state. Observation is read-only, never a click or fill. Input requests count attempts, not successful dispatch or goal completion. Keep unknown effects unknown even after a new observation. Current action counts require a matching request_id boundary; an omitted summary does not mean zero historical actions. Optional user_message is a verbatim reference to that same human input, not a new task, permission or completion claim. Prior assistant prose cannot verify a page or determine offered tools. A later actual read/navigation result may independently verify current state. When the current question needs verification, use the offered tools; do not replay unknown input merely to check it. Historical IDs/stamps are not live authorization.';
}

function visibleEvents(session:WorkspaceEvidenceSession){
  return session.surface.nodes.slice(-128).flatMap(seq=>{const event=session.eventAt(seq);return event?[event]:[];});
}
