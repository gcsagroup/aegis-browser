import {setTimeout as pause} from 'node:timers/promises';
import {NativeChannelError} from '../browser/native-channel.ts';
import type {WorkspaceQuery, WorkspaceResult} from '../browser/workspace.ts';

type Read = Extract<WorkspaceQuery,{operation:'read'}>;
export function canWaitForText(q:WorkspaceQuery):q is Read {
  return q.operation==='read' && q.query.kind==='find' && !!q.query.text?.trim()
    && q.query.offset===0 && q.query.contentVersion===undefined && q.query.sectionIndex===undefined;
}

// Called only for an explicit find. A matching snippet does not prove a click or a submission.
export async function waitForText(query:Read, signal:AbortSignal, active:()=>boolean,
    read:(signal:AbortSignal, sample:Read)=>Promise<WorkspaceResult>) {
  const check=()=>{
    signal.throwIfAborted();
    if(!active()) throw new NativeChannelError('control-changed');
  };
  const sample=async(s:AbortSignal, target:Read)=>{
    check();
    const page=await read(s,target);
    check();
    if(page.operation!=='read'||page.sourceId!==query.targetId) throw new NativeChannelError('stale-document');
    return page;
  };
  const first=await sample(signal,query);
  const next=first.refreshedTargetStamp ? {...query,targetStamp:first.refreshedTargetStamp} : query;
  if(first.view.matchCount>0) return {...first,textWait:{status:'already-present',reads:1}};
  const budget=AbortSignal.timeout(1000);
  const bounded=AbortSignal.any([signal,budget]);
  let last=first, reads=1;
  try {
    for(const delay of [180,450]){
      await pause(delay,undefined,{signal:bounded});
      bounded.throwIfAborted();
      last=await sample(bounded,next);
      bounded.throwIfAborted();
      if(last.documentId!==first.documentId||last.url!==first.url||last.refreshedTargetStamp)
        throw new NativeChannelError('stale-document');
      reads++;
      if(last.view.matchCount>0) break;
    }
  }catch(error){
    check();
    if(budget.aborted) throw new NativeChannelError('timeout');
    throw error;
  }
  return {...last,...first.refreshedTargetStamp ? {refreshedTargetStamp:first.refreshedTargetStamp} : {},
    textWait:{status:last.view.matchCount>0?'appeared':'not-observed',reads}};
}
