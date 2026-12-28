import assert from 'node:assert/strict';
import {test} from 'node:test';
import type {SessionId} from '@deepseek-ai/dsh-session/types';
import type {SessionRequestId} from '@deepseek-ai/dsh-api-session-controller/types';
import type {BrowserContextProvider} from '../src/host/browser-context.ts';
import {observeAfterWorkspaceAction} from '../src/host/workspace-action-feedback.ts';
import {projectTranscript, type TranscriptEvent} from '../src/client/transcript.ts';
import {hasViewableEvidence} from '../src/client/turn-evidence.ts';
import {workspaceResultTargets} from '../src/client/execution-records.ts';

const parent={targetId:'src',targetStamp:'s1',documentId:'d1',url:'https://example.org/search',title:'Search'};
const child={targetId:'detail',targetStamp:'s2',documentId:'d2',url:'https://example.org/book',title:'Book'};
const listing={version:1,operation:'list',selectionStamp:'sel',pages:[parent,child]} as const;
const source={operation:'action',...parent,page:parent,actorGeneration:'g',action:{
  sourceId:'src',documentId:'d1',url:parent.url,status:'unknown',ref:null,inputStopped:false,truncated:false,view:null,nodes:[]}} as const;
const observed={...source,...child,page:child,action:{...source.action,status:'observed',sourceId:'detail',documentId:'d2',url:child.url,inputStopped:true,ref:'fresh'}} as const;
const text=(x:unknown)=>[{type:'text',text:JSON.stringify(x)}];
function replay(args:object,value:object,meta?:object,inventory=false){
 const events:TranscriptEvent[]=[];
 const event=(type:string,data:unknown)=>events.push({type,data,seq:events.length+1,time:1} as TranscriptEvent);
 event('turn/start',{turn:1});
 function tool(step:number,query:object,result:object,info?:object){
  event('tool/call',{turn:1,step,callId:String(step),name:'browser_workspace',arguments:JSON.stringify(query)});
  event('tool/result',{turn:1,step,meta:info,message:{toolCallId:String(step),content:text(result)}});
 }
 tool(1,args,value,meta);
 if(inventory)tool(2,{operation:'list'},listing);
 const row=projectTranscript(events).rows.find(r=>r.kind==='turn');
 assert.ok(row?.kind==='turn');
 return row;
}
test('only a matching workspace read with host presentation supplies a source',()=>{
 const meta={kind:'aegis-page-read.v1',sourceId:'src',documentId:'d1',url:parent.url,title:'Book',capturedAt:new Date().toISOString(),
   operation:'read',matchCount:0,contentVersion:'a'.repeat(64),offset:0,endOffset:5,scanTruncated:false,snippet:'Price'};
 const args={operation:'read',target_id:'src',target_stamp:'s1'};
 const result={operation:'read',sourceId:'src',documentId:'d1',url:parent.url,view:{text:'Price',contentVersion:meta.contentVersion}};
 assert.ok(hasViewableEvidence(replay(args,result,meta).evidence));
 assert.equal(replay(args,result,meta).workspaceRead?.snippet,'Price');
 assert.equal(replay(args,result,{...meta,documentId:'wrong'}).workspaceRead,undefined);
 for(const row of [replay(args,result),replay({...args,target_id:'other'},result,meta),
   replay(args,result,{...meta,documentId:'other'}),replay({operation:'list'},listing,meta),
   replay(args,result,{...meta,snippet:'wrong'}),replay(args,result,{...meta,url:child.url}),
   replay(args,result,{...meta,contentVersion:'b'.repeat(64)}),replay(args,result,{...meta,snippet:''}),replay(args,result,{...meta,url:'javascript:void(0)'})])
  assert.equal(hasViewableEvidence(row.evidence),false);
});
test('a later inventory does not move a result card to an unrelated page',()=>{
 const row=replay({operation:'read',target_id:'src',target_stamp:'s1'},{operation:'read',sourceId:'src',documentId:'d1',view:{}},undefined,true);
 assert.equal(row.workspaceTargets?.at(-1),'src');
});
test('a verified click child becomes the result target, never an unrelated observation',()=>{
 const value={...source,requestedOperation:'click',action:{...source.action,status:'applied',inputStopped:true,createdTabId:'detail',createdTabUrl:child.url},
  childNavigation:{status:'observed',requestedUrl:child.url,observedUrl:child.url},nextObservation:observed};
 assert.equal(workspaceResultTargets(text(value)).at(-1),'detail');
 for(const bad of [{...value,nextObservation:undefined},{...value,nextObservation:{...observed,targetId:'other'}},
   {...value,action:{...value.action,status:'unknown'}},{...value,nextObservation:{...observed,documentId:'stale'}}])
  assert.equal(workspaceResultTargets(text(bad)).at(-1),'src');
});
test('uncertain click reconciles other owned pages without claiming them, retrying input or crossing takeover',async()=>{
 for(const mode of ['normal','abort','takeover','error','stale']){
  const c=new AbortController(),calls:string[]=[];
  let phase:'assistant'|'human'='assistant';
  const provider:BrowserContextProvider={async prepare(){throw Error('unexpected');},
   async workspaceControl(){return {version:1,operation:'control',phase,epoch:'e'};},
   async workspace(_,q){
    calls.push(q.operation==='action'?q.query.operation:q.operation);
    if(q.operation==='list'){
      if(mode==='abort')c.abort();
      if(mode==='takeover')phase='human';
      if(mode==='error')throw Error('offline');
      if(mode==='stale')return {...listing,pages:[{...parent,targetStamp:'changed'},child]};
      return listing;
    }
    return {...source,action:{...source.action,status:'observed',ref:'new',inputStopped:true}};
   }};
  const result=await observeAfterWorkspaceAction(provider,{sessionId:'sid' as SessionId,requestId:'rid' as SessionRequestId,
    workspaceControlEpoch:'e',signal:c.signal},{operation:'click',nodeId:12,ref:'ref'},source,()=>true);
  assert.ok('action'in result);assert.equal(result.action.status,'unknown');
  assert.equal(result.childNavigation,undefined);
  assert.deepEqual(calls,['observe','list']);
  assert.deepEqual(result.otherWorkspacePages,mode==='normal'?[child]:undefined);
  if (mode==='takeover' || mode==='abort' || mode==='stale') assert.equal(result.nextObservation,undefined);
 }
});
