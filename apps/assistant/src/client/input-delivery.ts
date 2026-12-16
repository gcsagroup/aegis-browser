import {uiText} from '../ui-locale.ts';
import {continuationLabel} from '../continuation.ts';
import type { SessionBinding } from '@deepseek-ai/dsh-api-session-controller/client';
import { quotedQuestion } from '../browser/selection.ts';
import {createPendingInput,type PendingInput} from './pending-input.ts';
import {regenerationInputs} from '../regeneration.ts';

/** The complete Host Inbox outranks retained history. An absent seed waits. */
export function continuationInbox(owner: SessionBinding): 'blocked' | 'pending' | 'empty' {
  const value = owner.session.projections.faceOf('inbox').getSnapshot();
  if (!value || typeof value !== 'object') return 'blocked';
  const inbox = value as Record<string, unknown>, step = inbox['next-step'], turn = inbox['next-turn'];
  if (!Array.isArray(step) || !Array.isArray(turn)) return 'blocked';
  // DSH retains an accepted steering echo until claim. An exact durable Inbox
  // occurrence already proves acceptance; waiting for claim here would deadlock
  // explicit continuation after Stop. Unmatched echoes still wait for sync.
  const accepted = new Set<string>();
  for (const entries of [step, turn]) for (const item of entries) {
    const requestId = item?.source?.kind === 'user' ? item.source.rpcId : undefined;
    if (typeof requestId === 'string' && requestId.length > 0) accepted.add(requestId);
  }
  if (owner.session.getSnapshot().pendingSubmissions.some(item =>
    typeof item.requestId !== 'string' || !item.requestId || !accepted.has(item.requestId))) return 'blocked';
  return step.length > 0 || turn.length > 0 ? 'pending' : 'empty';
}
export function inboxBlocksContinuation(owner: SessionBinding): boolean {
  return continuationInbox(owner) !== 'empty';
}

export type InputDelivery = 'queue' | 'steer';
/** Presentation of the official Inbox only. Never stores, resubmits or runs input. */
export function createInputDelivery(document: Document, changed: () => void) {
  const element = document.createElement('section'); element.id = 'input-delivery'; element.hidden = true;
  const pending = document.createElement('div'); pending.className = 'input-pending'; pending.setAttribute('aria-label', uiText('queue.pending')); pending.hidden = true;
  const notice=document.createElement('p');notice.className='input-pending-notice';notice.setAttribute('role','status');notice.hidden=true;element.append(pending,notice);
  const views=new Map<string,ReturnType<typeof createPendingInput>>();
  const batches=new Set<SessionBinding['sessionId']>();
  let binding: SessionBinding | undefined, unsubscribe: (() => void) | undefined;
  let running = false, queueOnly = false, paused = false, enabled=false;
  const mode = (): InputDelivery => running&&!queueOnly?'steer':'queue';
  const inbox=()=>binding?.session.projections.faceOf('inbox').getSnapshot() as unknown as Record<string,unknown>|undefined;
  const knownInbox=()=>{const value=inbox();return Array.isArray(value?.['next-step'])&&Array.isArray(value?.['next-turn']);};
  const queued=()=>{const rows=inbox()?.['next-turn'];return Array.isArray(rows)?rows.filter(row=>row?.source?.kind==='user'&&typeof row.id==='string'):[];};
  const visibility = () => {element.hidden=pending.hidden&&notice.hidden;};
  function render(){
    const owner=binding;if(!owner)return;
    const value=inbox(),known=knownInbox(),rows:HTMLElement[]=[],seen=new Set<string>();
    const submissions=owner.session.getSnapshot().pendingSubmissions;
    const transcriptReceipts=new Set(submissions.filter(r=>r.placement==='transcript').map(r=>String(r.requestId)));
    const steeringReceipts=new Set(submissions.filter(r=>r.placement==='steering').map(r=>String(r.requestId)));
    const claimedAhead=new Map<string,string>();
    // The concrete official store exposes a watermark; an older/narrower face
    // without it provides no authority to supersede its current rows.
    const projections=owner.session.projections as typeof owner.session.projections&{seqOf?:(name:'inbox')=>unknown};
    const inboxSeq=known&&typeof projections.seqOf==='function'?projections.seqOf('inbox'):undefined;
    // Session state and Inbox faces publish independently. A formal claim can
    // already own an input while an older Inbox still contains its pending row.
    // Reuse the transcript's claim replay, including returns and cancellations;
    // an unknown or newer Inbox remains authoritative. Ordinary empty Inbox
    // updates never need to replay history here.
    if(typeof inboxSeq==='number'&&Number.isSafeInteger(inboxSeq)&&inboxSeq>=0
      &&['next-step','next-turn'].some(kind=>{const rows=value?.[kind];return Array.isArray(rows)&&rows.length>0;})){
      const snapshot=owner.eventSource.getSnapshot();
      // Splice indices cannot be replayed from an unknown truncated prefix.
      if(snapshot.hasMore===false){
        const inputs=regenerationInputs(snapshot.entries.map(entry=>entry.event));
        for(const[seq,messages]of inputs.claimEvents)if(seq>inboxSeq)for(const message of messages)
          if(message.source.kind==='user'&&'rpcId'in message.source&&typeof message.source.rpcId==='string'&&message.source.rpcId)
            claimedAhead.set(message.id,message.source.rpcId);
      }
    }
    for(const kind of ['next-step','next-turn'] as const){
      const entries=value?.[kind];if(!known||!Array.isArray(entries))continue;
      for(const item of entries){
        if(!item||typeof item!=='object'||item.source?.kind!=='user'||transcriptReceipts.has(item.source.rpcId))continue;
        const content:PendingInput['content']=Array.isArray(item.content)?item.content.filter((p:unknown):p is {type:string;text?:string}=>!!p&&typeof p==='object'&&'type'in p&&typeof p.type==='string'):[];
        if(typeof item.id!=='string'){
          const line = document.createElement('div');
          line.className = 'input-pending-row';
          const text = content.map(part => part.text ?? '').join('\n');
          const command = continuationLabel(text);
          line.textContent = command ?? (quotedQuestion(text).question || uiText('queue.attachment'));
          rows.push(line);
          continue;
        }
        const key=owner.sessionId+':'+item.id;
        let view=views.get(key);
        // Let the existing absent-item path preserve only genuine unsent edits.
        if(claimedAhead.get(item.id)===item.source.rpcId&&typeof item.source.rpcId==='string')continue;
        seen.add(key);
        // A local immediate guide is not a second queue card. Keep actual
        // pending input visible after Stop, and never discard an active edit.
        if(kind==='next-step'&&running&&!paused&&steeringReceipts.has(item.source.rpcId)&&!view?.retained){
          view?.dispose();views.delete(key);continue;
        }
        if(!view){view=createPendingInput(document,owner,{id:item.id,kind,content},()=>{if(binding?.sessionId===owner.sessionId){render();changed();}});views.set(key,view);}
        view.rebind(owner);view.set({id:item.id,kind,content});view.update({enabled:enabled&&!batches.has(owner.sessionId),running,paused});rows.push(view.element);
      }
    }
    for(const[key,view]of views){
      if(view.owner.sessionId!==owner.sessionId||seen.has(key))continue;
      view.rebind(owner);
      // A new binding can be live before its Inbox seed arrives. Unknown is
      // not a claim; keep local edits until a complete projection says absent.
      if(known)view.set(undefined);
      view.update({enabled:false,running,paused});
      if(view.retained)rows.push(view.element);else {view.dispose();views.delete(key);}
    }
    // Keyed rows keep the editor/focus stable while model stream projections arrive.
    for(const child of [...pending.children])if(!rows.includes(child as HTMLElement))child.remove();
    for(let i=0;i<rows.length;i++)if(pending.children[i]!==rows[i])pending.insertBefore(rows[i]!,pending.children[i]??null);
    pending.hidden=rows.length===0;visibility();
  }
  function bind(next?: SessionBinding) {
    unsubscribe?.(); unsubscribe = undefined;
    for(const[key,view]of views){view.suspend();if(!view.retained){view.dispose();views.delete(key);}}
    running = false;enabled=false;notice.hidden=true;notice.textContent='';
    binding = next; pending.replaceChildren(); pending.hidden = true;
    if (next) {
      const inbox = next.session.projections.faceOf('inbox');
      const refresh=()=>{if(binding!==next)return;render();changed();};
      unsubscribe = inbox.subscribe(refresh);refresh();
    }
    visibility();
  }
  return { element, mode, bind,hasQueued:()=>queued().length>0,
    async steerQueued(){
      const owner=binding;if(!owner||!running||!enabled||!knownInbox()||batches.has(owner.sessionId))return;
      const rows=queued();if(!rows.length)return;batches.add(owner.sessionId);notice.hidden=true;render();
      try{for(const row of rows){
        const result=await owner.session.updateQueue(row.id,{kind:'steer'});
        if(!result.ok){if(result.error.code==='session/queue-item-not-found')continue;if(result.error.code==='session/steer-unavailable')return;throw Error('queue mutation failed');}
      }}catch{if(binding?.sessionId===owner.sessionId){notice.textContent=uiText('queue.steerFailed');notice.hidden=false;}}
      finally{batches.delete(owner.sessionId);if(binding?.sessionId===owner.sessionId){render();changed();}}
    },
    update(state: { running: boolean; hasDraft: boolean; enabled: boolean; queueEnabled?:boolean; queueOnly?: boolean; paused?: boolean }) {
      running = state.running; queueOnly = state.queueOnly === true; paused = state.paused === true;enabled=state.queueEnabled??state.enabled;
      render();
    },
    dispose() { unsubscribe?.(); binding = undefined;for(const view of views.values())view.dispose();views.clear();batches.clear();element.remove(); },
  };
}
