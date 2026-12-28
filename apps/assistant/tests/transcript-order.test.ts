import assert from 'node:assert/strict';
import {test} from 'node:test';
import {projectTranscript,answerVersions,type TranscriptEvent,type TranscriptRow} from '../src/client/transcript.ts';
import {conversationText} from '../src/client/conversation-export.ts';
import {regenerationInputs} from '../src/regeneration.ts';
const event=(type:string,data:unknown):TranscriptEvent=>({type,data,seq:0,time:1000} as TranscriptEvent);
const user=(id:string,text:string)=>({id,role:'user',source:{kind:'user',rpcId:'rpc-'+id},content:[{type:'text',text}]});
const start=(turn:number)=>event('turn/start',{turn});
const step=(turn:number,n:number)=>event('step/start',{turn,step:n});
const admit=(message:ReturnType<typeof user>)=>event('user/message',message);
const answer=(turn:number,n:number,text:string)=>event('assistant/message',{turn,step:n,message:{id:`a-${turn}-${n}`,role:'assistant',content:[{type:'text',text}]}});
const end=(turn:number)=>event('turn/end',{turn,reason:{kind:'completed'}});
const seq=(events:TranscriptEvent[])=>events.map((e,i)=>({...e,seq:i+1,time:1000+i} as TranscriptEvent));
const text=(rows:readonly TranscriptRow[])=>rows.flatMap(row=>row.kind==='user'?['U:'+row.text]:row.answers.length?['A:'+row.answers.map(answer=>answer.text).join('/')]:[]);
const base=()=>[start(1),admit(user('q1','FIRST')),step(1,1),answer(1,1,'OLD'),admit(user('q2','SECOND')),step(1,2)];

test('same-turn steering keeps each answer after its own user input without inventing an execution turn',()=>{
  const projected=projectTranscript(seq([...base(),answer(1,2,'NEW'),end(1)]));
  assert.deepEqual(text(projected.rows),['U:FIRST','A:OLD','U:SECOND','A:NEW']);
  const turns=projected.rows.filter(row=>row.kind==='turn');assert.equal(turns.length,2);assert.ok(turns.every(row=>row.turn===1&&row.ended));assert.notEqual(turns[0]!.key,turns[1]!.key);
});

test('equal-text inputs keep distinct identities; same-batch claims do not manufacture an answer per input',()=>{
  const a=user('q-a','SAME'),b=user('q-b','SAME');
  const events=seq([event('agent/inbox/spliced',{target:'next-step',start:0,removedCount:0,inserted:[a,b]}),start(1),event('agent/inbox/spliced',{target:'next-step',start:0,removedCount:2,inserted:[]}),step(1,1),admit(a),admit(b),answer(1,1,'COMBINED'),end(1)]);
  const rows=projectTranscript(events).rows;assert.deepEqual(text(rows),['U:SAME','U:SAME','A:COMBINED']);assert.equal(rows.filter(row=>row.kind==='turn').length,1);assert.equal(new Set(rows.map(row=>row.key)).size,rows.length);
});

test('live settlement retains its display position and does not falsely complete the earlier segment',()=>{
  const live=event('assistant/live-chunk',{turn:1,step:2,attemptId:'attempt-two',chunk:{type:'text-delta',index:0,text:'NEW'}});
  const before=projectTranscript(seq([...base(),live]));assert.deepEqual(text(before.rows),['U:FIRST','A:OLD','U:SECOND','A:NEW']);
  const active=before.rows.filter(row=>row.kind==='turn');assert.ok(active.every(row=>!row.ended));assert.equal((before as unknown as {activeRowKey?:string}).activeRowKey,active.at(-1)!.key);
  const after=projectTranscript(seq([...base(),live,answer(1,2,'NEW'),end(1)]));assert.deepEqual(after.rows.map(row=>row.key),before.rows.map(row=>row.key));assert.deepEqual(text(after.rows),text(before.rows));
});

test('files stay with their real step and whole-turn process evidence appears only once',()=>{
  const file={attachmentId:'sha256:'+'a'.repeat(64),name:'old.txt',bytes:1};
  const events=seq([start(1),admit(user('q1','FIRST')),step(1,1),event('tool/call',{turn:1,step:1,callId:'same-call',name:'create_file',arguments:'{}'}),event('tool/result',{turn:1,step:1,message:{id:'file-result',role:'tool',toolCallId:'same-call',content:[],isError:false},meta:{kind:'aegis-generated-file.v1',file,format:'txt',warnings:[]}}),answer(1,1,'OLD'),admit(user('q2','SECOND')),step(1,2),answer(1,2,'NEW'),end(1)]);
  const rows=projectTranscript(events).rows.filter(row=>row.kind==='turn');assert.equal(rows.length,2);assert.equal(rows[0]!.files?.[0]?.file.name,'old.txt');assert.equal(rows[1]!.files?.length??0,0);assert.ok(rows.every(row=>row.turn===1));
});

const regeneration=(rootTurn:number,originalMessageId:string)=>({id:'regen-input',role:'user',content:[{type:'text',text:'REANSWER'}],source:{kind:'aegis-regeneration',actionId:'regen-action',commandId:'regen-command',rootTurn,parentTurn:rootTurn,parentEndSeq:10,originalMessageId}});
test('versions replace only the corresponding tail question and export never drops the preceding answer',()=>{
  const regen=regeneration(1,'q2');
  const events=seq([...base(),answer(1,2,'NEW'),end(1),start(2),event('user/message',regen),step(2,1),answer(2,1,'REVISED'),end(2)]);
  const rows=projectTranscript(events).rows,latest=answerVersions(rows,new Map()),old=answerVersions(rows,new Map([[1,1]]));
  assert.equal(latest.groups.get(1)?.length,2,'display segments are not extra answer versions');assert.deepEqual(text(latest.rows),['U:FIRST','A:OLD','U:SECOND','A:REVISED']);assert.deepEqual(text(old.rows),['U:FIRST','A:OLD','U:SECOND','A:NEW']);
  const copied=conversationText(events);assert.match(copied,/OLD[\s\S]*SECOND[\s\S]*REVISED/);assert.doesNotMatch(copied,/\nNEW\n/);
});

test('steering during a regeneration keeps its earlier version and gives the new question a separate effective root',()=>{
  const regen=regeneration(1,'q1'),q2=user('q2','SECOND');
  const events=seq([start(1),admit(user('q1','FIRST')),step(1,1),answer(1,1,'BASE'),end(1),start(2),event('user/message',regen),step(2,1),answer(2,1,'REVISED-FIRST'),admit(q2),step(2,2),answer(2,2,'ANSWER-SECOND'),end(2)]);
  const latest=answerVersions(projectTranscript(events).rows,new Map());assert.deepEqual(text(latest.rows),['U:FIRST','A:REVISED-FIRST','U:SECOND','A:ANSWER-SECOND']);assert.equal(latest.groups.get(1)?.length,2);assert.equal(latest.groups.get(2)?.length,1);
  const inputs=regenerationInputs(events) as ReturnType<typeof regenerationInputs>&{questionRoots?:Map<number,number>};assert.equal(inputs.questionRoots?.get(2),2);assert.equal(inputs.regenerations.get(2)?.actionId,'regen-action','the earlier action/version record remains available');
});

test('a truncated claim window binds admission to its pending step before output, without reassigning older material',()=>{
  const events=seq([start(1),step(1,1),admit(user('q1','FIRST')),answer(1,1,'OLD'),step(1,2),admit(user('q2','SECOND')),answer(1,2,'NEW'),end(1)]);
  assert.deepEqual(text(projectTranscript(events).rows),['U:FIRST','A:OLD','U:SECOND','A:NEW']);
});


test('returned and canceled claims cannot replace the effective retry question; durable admissions remain authoritative',()=>{
  const q1=user('q1','FIRST'),q2=user('q2','SECOND');
  const splice=(inserted:ReturnType<typeof user>[],removedCount=0,canceled=false)=>event('agent/inbox/spliced',{
    target:'next-step',start:0,removedCount,inserted,...canceled?{outcome:'canceled'}:{}
  });
  const removed=[splice([q2]),splice([],1),splice([q2]),splice([],1,true)];
  const first=[start(1),admit(q1),step(1,1),answer(1,1,'OLD')];
  const canceled=seq([...first,...removed,event('turn/end',{turn:1,reason:{kind:'error'}})]);
  assert.equal(regenerationInputs(canceled).questions.get(1)?.id,'q1');
  assert.deepEqual(text(projectTranscript(canceled).rows),['U:FIRST','A:OLD']);
  const durable=seq([...first,...removed,admit(q2),step(1,2),answer(1,2,'NEW'),end(1)]);
  assert.equal(regenerationInputs(durable).questions.get(1)?.id,'q2');
  assert.deepEqual(text(projectTranscript(durable).rows),['U:FIRST','A:OLD','U:SECOND','A:NEW']);
  const duringRetry=seq([...first,end(1),start(2),event('user/message',regeneration(1,'q1')),step(2,1),
    answer(2,1,'REVISED'),...removed,event('turn/end',{turn:2,reason:{kind:'error'}})]);
  const inputs=regenerationInputs(duringRetry);
  assert.equal(inputs.questionRoots.get(2),1);
  assert.equal(inputs.questions.has(2),false);
  assert.equal(inputs.regenerations.get(2)?.actionId,'regen-action');
});
