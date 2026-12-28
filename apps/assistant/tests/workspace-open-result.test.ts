import assert from 'node:assert/strict';
import {test} from 'node:test';
import {projectExecutionRecords} from '../src/client/execution-records.ts';
import {projectTranscript,type TranscriptEvent} from '../src/client/transcript.ts';
import {diagnosticLog} from '../src/host/diagnostic-export.ts';
import {readWorkspaceOpenResult,workspaceOpenMeta,isWorkspaceOpenCall} from '../src/browser/workspace-open-result.ts';

const receipt=(id='work-meta',status='unknown')=>({version:1,operation:'open',selectionStamp:'private-selection',dispatch:'dispatched',
  createdTabId:id,targetId:id,targetStamp:'private-stamp',navigation:status==='committed'?{status,url:'https://example.test/PRIVATE-URL?token=PRIVATE-TOKEN'}:{status},
  presentation:{status:'background'}});
const meta=(value:unknown,version=1)=>({kind:'aegis-workspace-open-result',version,receipt:value});
function replay(options:{body?:unknown;meta?:unknown;error?:boolean;operation?:string;resultStep?:number}={}) {
  const operation=options.operation??'open';
  const rows:[TranscriptEvent['type'],unknown][]=[
    ['turn/start',{turn:1}],
    ['step/start',{turn:1,step:1}],
    ['tool/call',{turn:1,step:1,callId:'open-call',name:'browser_workspace',arguments:JSON.stringify({operation,url:'https://example.test/PRIVATE-REQUEST'})}],
    ['tool/result',{turn:1,step:options.resultStep??1,message:{role:'tool',source:{kind:'tool',callId:'open-call'},toolCallId:'open-call',
      isError:options.error??false,content:[{type:'text',text:options.body===undefined?'MODEL-CONTENT-PRIVATE':JSON.stringify(options.body)}]},
      ...options.meta===undefined?{}:{meta:options.meta},...options.error?{error:{name:'AbortError',code:'ABORTED'}}:{}}],
    ['turn/end',{turn:1,reason:{kind:'completed'}}],
  ];
  return rows.map(([type,data],i)=>({type,data,seq:i+1,time:1796890000000+i})) as TranscriptEvent[];
}
function projected(events:TranscriptEvent[]) {
  const record=projectExecutionRecords(events).get(1)?.[0];
  const turn=projectTranscript(events).rows.find(row=>row.kind==='turn');
  assert.ok(record);assert.ok(turn?.kind==='turn');return {record,turn};
}

test('open metadata owns display and preview facts independently of model content',()=>{
  for(const status of ['unknown','error','committed']){
    const events=replay({meta:meta(receipt('work-meta',status)),body:receipt('work-text','committed')});
    const {record,turn}=projected(events);
    assert.equal(record.state,status==='committed'?'succeeded':status==='error'?'failed':'unknown');
    assert.deepEqual(turn.workspaceTargets,['work-meta']);
    assert.equal(turn.workspacePreviewStep,1);
    assert.deepEqual(projected(JSON.parse(JSON.stringify(events))).turn.workspaceTargets,['work-meta'],'cold replay must use the same receipt');
  }
  assert.equal(projected(replay({meta:meta(receipt('work-meta','error'))})).record.state,'failed','no JSON is required in model content');
});

test('invalid or conflicting open metadata cannot fall back to a successful text receipt',()=>{
  for(const invalid of [meta(receipt(),2),meta(null),meta({...receipt(),operation:'navigate'}),{...meta(receipt()),extra:'PRIVATE-EXTRA'},{}]){
    const {record,turn}=projected(replay({meta:invalid,body:receipt('work-text','committed')}));
    assert.equal(record.state,'unknown');assert.deepEqual(turn.workspaceTargets??[],[]);
  }
  for(const options of [{error:true},{operation:'read'},{resultStep:2}]){
    const {record,turn}=projected(replay({...options,meta:meta(receipt('work-meta','committed'))}));
    assert.notEqual(record.state,'succeeded');assert.deepEqual(turn.workspaceTargets??[],[]);
  }
});

test('legacy open receipts and non-open results retain their original replay paths',()=>{
  for(const oldMeta of [undefined,null]){
    const {record,turn}=projected(replay({meta:oldMeta,body:receipt('work-old','committed')}));
    assert.equal(record.state,'succeeded');assert.deepEqual(turn.workspaceTargets,['work-old']);
  }
  const list={version:1,operation:'list',selectionStamp:'selection',pages:[]};
  assert.equal(projected(replay({operation:'list',body:list,meta:null})).record.state,'succeeded');
});

test('open presentation stores only validated bounded receipts and identifies actual open calls',()=>{
  const value=receipt('work','unknown');const output=workspaceOpenMeta(JSON.stringify(value));
  assert.deepEqual(output,meta(value));
  assert.equal(readWorkspaceOpenResult([],output)?.navigation.status,'unknown');
  for(const raw of ['not JSON',JSON.stringify({...value,nodes:['PRIVATE-NODES']}),JSON.stringify({...value,targetId:'x'.repeat(257)})]){
    assert.deepEqual(workspaceOpenMeta(raw),meta(null));
  }
  assert.equal(readWorkspaceOpenResult([{type:'text',text:'x'.repeat(120001)}]),undefined);
  assert.equal(readWorkspaceOpenResult(Array(65).fill({type:'text',text:''})),undefined);
  for(const [name,args,expected] of [['browser_workspace','{"operation":"open"}',true],['browser_workspace_action','{"operation":"open"}',false],
    ['browser_workspace','{"operation":"read"}',false],['browser_workspace','invalid',false]] as const)assert.equal(isWorkspaceOpenCall(name,args),expected);
});

test('diagnostics retain only correlated open protocol states without copying metadata or model text',()=>{
  const encode=(events:TranscriptEvent[])=>diagnosticLog([JSON.stringify({type:'session',version:4,id:'fixture-session'}),...events.map(e=>JSON.stringify(e))].join('\n'));
  const read=(text:string)=>JSON.parse(text.trim().split('\n').find(line=>JSON.parse(line).type==='tool/result')!).data.message;
  const events=replay({meta:meta(receipt('PRIVATE-TARGET','committed'))});const before=JSON.stringify(events);
  const text=encode(events);const result=read(text);
  assert.deepEqual(result.facts,[{operation:'open',dispatch:'dispatched',navigationStatus:'committed',presentationStatus:'background'}]);
  assert.doesNotMatch(text,/PRIVATE|private-selection|private-stamp|example\.test/);
  assert.equal(JSON.stringify(events),before,'diagnostic export cannot rewrite the official log');
  for(const options of [{meta:meta(null),body:receipt('work-text','committed')},{error:true,meta:meta(receipt())},{meta:meta(receipt()),resultStep:2},{operation:'list',meta:meta(receipt())}]){
    assert.deepEqual(read(encode(replay(options))).facts,[]);
  }
  assert.deepEqual(read(encode(replay({body:receipt('old','unknown')}))).facts,
    [{operation:'open',dispatch:'dispatched',navigationStatus:'unknown',presentationStatus:'background'}]);
});
