import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {mkdtemp,rm,unlink,writeFile} from 'node:fs/promises';
import {join,dirname,resolve,sep} from 'node:path';
import {tmpdir} from 'node:os';
import {crc32,deflateSync} from 'node:zlib';
import {ToolCallId,createUserMessage,type GenerateOptions,type StreamChunk,type ContentBlock} from '@deepseek-ai/dsh-llm';
import type {SessionId} from '@deepseek-ai/dsh-session/types';
import {startAssistantHost} from '../src/host/host.ts';
import {editQuestion} from '../src/host/edit-question.ts';
import {editOrigin} from '../src/edit-question.ts';
import {sessionFiles} from '../src/files/references.ts';
import {FILE_LIMITS} from '../src/files/formats.ts';
import {selectionPrompt} from '../src/browser/selection.ts';
import {FixtureModel} from './support/runtime.ts';

const canary='EDIT-FILE-CONTENT-7319';
class FileModel extends FixtureModel {
  file='original.csv';
  readonly steps=new Map<string,number>();
  override async listModels(provider:string){return[{provider,id:'fixture',name:'CONTROLLED ONLY',inputModalities:['text','image'] as const}];}
  override async resolveModel(provider:string,model:string){return{provider,id:model,name:'CONTROLLED ONLY',inputModalities:['text','image'] as const};}
  override async *stream(options:GenerateOptions):AsyncIterable<StreamChunk>{
    this.calls.push(options);
    const sid=String(options.sessionId),step=(this.steps.get(sid)??0)+1;this.steps.set(sid,step);
    if(step%2===1&&options.tools?.some(tool=>tool.name==='read_document')){
      yield{type:'block-start',index:0,blockType:'tool-call'};
      yield{type:'block-end',index:0,block:{type:'tool-call',id:ToolCallId('controlled-read-'+sid+'-'+step),
        name:'read_document',arguments:JSON.stringify({file:this.file,operation:'read'})}};
      yield{type:'finish',reason:{kind:'tool-calls'}};return;
    }
    yield{type:'block-start',index:0,blockType:'text'};
    yield{type:'block-end',index:0,block:{type:'text',text:'CONTROLLED FILE TURN COMPLETE'}};
    yield{type:'finish',reason:{kind:'stop'}};
  }
}
async function fixture(t:TestContext){
  const base=tmpdir(),home=await mkdtemp(join(base,'aegis-edit-files-'));
  let host:Awaited<ReturnType<typeof startAssistantHost>>|undefined;
  const models:FileModel[]=[];
  t.after(async()=>{try{await host?.fiber.dispose();}finally{
    assert.equal(dirname(resolve(home)),resolve(base));await rm(home,{recursive:true,force:true});}});
  const start=async()=>{
    const model=new FileModel();models.push(model);
    const value=await startAssistantHost({dataRoot:home,skills:false,contextualTitles:false,
      model:{provider:'edit-files-controlled',model:'fixture'},
      prepare(ctx){ctx.inject(['llm'],child=>child.llm.registerAdapter(['edit-files-controlled'],model));}});
    return value;
  };
  host=await start();
  const agent=async(sid:SessionId)=>{const result=await host!.sessionController.resolveAgent(sid);assert.ok('agent'in result);return result.agent;};
  return{home,models,get host(){return host!;},get model(){return models.at(-1)!;},agent,
    async create(){return(await host!.sessionController.create({})).sessionId;},
    async send(sid:SessionId,content:ContentBlock[]){
      const value=createUserMessage({source:{kind:'user'},content});const owner=await agent(sid);
      owner.followup(value);await owner.whenIdle();return value;
    },
    async events(sid:SessionId){return(await host!.sessionQuery.readSession(sid)).events;},
    async restart(){await host!.sessionPersistence.flush();await host!.fiber.dispose();host=undefined;host=await start();},
  };
}
function png(){
  const chunk=(name:string,data:Buffer)=>{const bytes=Buffer.concat([Buffer.from(name),data]),head=Buffer.alloc(4),tail=Buffer.alloc(4);
    head.writeUInt32BE(data.length);tail.writeUInt32BE(crc32(bytes));return Buffer.concat([head,bytes,tail]);};
  const header=Buffer.alloc(13);header.writeUInt32BE(2);header.writeUInt32BE(2,4);header[8]=8;header[9]=6;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',deflateSync(Buffer.alloc(18))),chunk('IEND',Buffer.alloc(0))]);
}
for(const position of ['first','later','mixed-empty-text'] as const)
test('edit keeps exact original file and legal child reading: '+position,{timeout:25000},async t=>{
  const h=await fixture(t),sid=await h.create();
  if(position==='later')await h.send(sid,[{type:'text',text:'Earlier context stays on the branch'}]);
  const file=await h.host.attachments.saveFile({name:'original.csv',data:Buffer.from('name,value\nfixture,'+canary+'\n')});
  const image=position==='mixed-empty-text'?await h.host.attachments.saveImage({name:'fixture.png',mediaType:'image/png',data:png()}):undefined;
  const quote={selectionId:'edit-quote',sessionId:sid,document:{profileId:'p',windowId:'w',tabId:'t',documentId:'d',
    url:'https://example.test/quote',title:'CONTROLLED'},capturedAt:new Date().toISOString(),text:'ORIGINAL-QUOTE-RETAINED'};
  const original=await h.send(sid,[{type:'text',text:position==='mixed-empty-text'?selectionPrompt('Original mixed question',[quote]):'Original file question'},
    {type:'file',attachment:file},...image?[{type:'image' as const,attachment:image}]:[]]);
  const before=await h.events(sid),intent={actionId:'file-edit-'+position,messageId:original.id,text:position==='mixed-empty-text'?'':'Edited file question'};
  const childId=await editQuestion(h.host,sid,intent,new AbortController().signal);await(await h.agent(childId)).whenIdle();
  const child=await h.events(childId),own=child.filter(event=>event.type==='user/message'&&editOrigin(event.data.source));
  assert.equal(own.length,1);const message=own[0];assert.ok(message?.type==='user/message');
  assert.deepEqual(message.data.content.filter(block=>block.type==='file').map(block=>block.attachment),[file]);
  assert.deepEqual(sessionFiles(child),[file],'the real child journal, not a pasted descriptor, authorizes reading');
  assert.ok(child.some(event=>event.type==='tool/result'&&!event.data.message.isError
    &&event.data.message.content.some(block=>block.type==='text'&&block.text.includes(canary))),'real read_document must return the original bytes');
  if(image){assert.deepEqual(message.data.content.find(block=>block.type==='image')?.attachment,image);
    assert.match(JSON.stringify(message.data.content),/ORIGINAL-QUOTE-RETAINED/);}
  assert.deepEqual(await h.events(sid),before,'the old branch is unchanged');
  const calls=h.model.calls.length;
  assert.equal(await editQuestion(h.host,sid,intent,new AbortController().signal),childId);assert.equal(h.model.calls.length,calls);
  await h.restart();
  assert.equal(await editQuestion(h.host,sid,intent,new AbortController().signal),childId);
  assert.equal(h.model.calls.length,0,'cold receipt recovery performs no model call');
  assert.deepEqual(sessionFiles(await h.events(childId)),[file]);
  let bytes=0;for await(const chunk of h.host.attachments.readFileStream(file))bytes+=chunk.byteLength;
  assert.equal(bytes,file.bytes);
  if(position==='first'){
    const path=h.host.attachments.fileHostPath(file);assert.ok(path);assert.ok(resolve(path).startsWith(resolve(h.home)+sep));await unlink(path);
    assert.equal(await editQuestion(h.host,sid,intent,new AbortController().signal),childId,
      'an already witnessed action recovers its receipt even if storage later becomes unavailable');
    assert.equal(h.model.calls.length,0,'receipt recovery never resubmits the edited task');
  }
});

test('empty edited text with only an original file is a valid input',{timeout:20000},async t=>{
  const h=await fixture(t),sid=await h.create(),file=await h.host.attachments.saveFile({name:'original.csv',data:Buffer.from(canary)});
  const original=await h.send(sid,[{type:'text',text:'Remove this text, keep the file'},{type:'file',attachment:file}]);
  const childId=await editQuestion(h.host,sid,{actionId:'file-only-empty-text',messageId:original.id,text:''},new AbortController().signal);
  await(await h.agent(childId)).whenIdle();
  const events=await h.events(childId),own=events.find(event=>event.type==='user/message'&&editOrigin(event.data.source));assert.ok(own?.type==='user/message');
  assert.deepEqual(own.data.content.filter(block=>block.type==='file').map(block=>block.attachment),[file]);
  assert.ok(events.some(event=>event.type==='tool/result'&&!event.data.message.isError
    &&event.data.message.content.some(block=>block.type==='text'&&block.text.includes(canary))));
});

for(const failure of ['missing','corrupt','cancelled'] as const)
test('unavailable original file rejects before creating a child: '+failure,{timeout:20000},async t=>{
  const h=await fixture(t),sid=await h.create(),file=await h.host.attachments.saveFile({name:'original.csv',data:Buffer.from(canary)});
  const original=await h.send(sid,[{type:'text',text:'Original file'},{type:'file',attachment:file}]);
  const calls=h.model.calls.length,before=await h.host.sessionQuery.listSessions(),controller=new AbortController();
  const path=h.host.attachments.fileHostPath(file);assert.ok(path);assert.ok(resolve(path).startsWith(resolve(h.home)+sep));
  const entered=Promise.withResolvers<void>(),release=Promise.withResolvers<void>(),read=h.host.attachments.readFileStream.bind(h.host.attachments);
  if(failure==='missing')await unlink(path);
  if(failure==='corrupt'){
    // Published CAS files are readonly. Replace only this private fixture's
    // verified object; never alter the provider or permissions of shared files.
    await unlink(path);await writeFile(path,Buffer.from(canary.replace('7319','7320')));
  }
  if(failure==='cancelled')h.host.attachments.readFileStream=async function*(ref,signal){
    entered.resolve();await release.promise;signal?.throwIfAborted();yield*read(ref,signal);
  };
  try{
    const editing=editQuestion(h.host,sid,{actionId:'reject-'+failure,messageId:original.id,text:'Updated'},controller.signal);
    const outcome=editing.then(id=>({kind:'committed' as const,id}),error=>({kind:'rejected' as const,error}));
    if(failure==='cancelled'){
      const first=await Promise.race([entered.promise.then(()=>({kind:'entered' as const})),outcome]);
      assert.equal(first.kind,'entered','a real file verification must occur before successful branch admission');
      controller.abort(new Error('CONTROLLED file verification cancellation'));release.resolve();
    }
    assert.equal((await outcome).kind,'rejected');
    assert.equal(h.model.calls.length,calls);
    assert.equal((await h.host.sessionQuery.listSessions()).length,before.length,'prevalidation must not fork an empty child');
  }finally{controller.abort();release.resolve();h.host.attachments.readFileStream=read;}
  if(failure==='cancelled'){
    const childId=await editQuestion(h.host,sid,{actionId:'reject-'+failure,messageId:original.id,text:'Updated'},new AbortController().signal);
    await(await h.agent(childId)).whenIdle();
    assert.deepEqual(sessionFiles(await h.events(childId)),[file],'a fresh explicit retry after cancellation can admit the same original file once');
  }
});

test('edit cannot borrow a file message from another session',{timeout:20000},async t=>{
  const h=await fixture(t),a=await h.create(),b=await h.create();
  const file=await h.host.attachments.saveFile({name:'original.csv',data:Buffer.from(canary)});
  const original=await h.send(a,[{type:'text',text:'A owns this file'},{type:'file',attachment:file}]);
  await h.send(b,[{type:'text',text:'B has no file'}]);const before=h.model.calls.length;
  await assert.rejects(editQuestion(h.host,b,{actionId:'wrong-parent-file',messageId:original.id,text:'Changed'},new AbortController().signal));
  assert.deepEqual(sessionFiles(await h.events(b)),[]);assert.equal(h.model.calls.length,before);
});

for(const budget of ['count','bytes'] as const)
test('edit rechecks current file budget before any file read: '+budget,{timeout:20000},async t=>{
  const h=await fixture(t),sid=await h.create(),file=await h.host.attachments.saveFile({name:'original.csv',data:Buffer.from(canary)});
  // Deliberately seed an older/direct-Host input outside today's UI quota.
  const files=budget==='count'?Array.from({length:FILE_LIMITS.count+1},()=>({type:'file' as const,attachment:file}))
    :[{type:'file' as const,attachment:{...file,bytes:FILE_LIMITS.bytes+1}}];
  const original=await h.send(sid,[{type:'text',text:'Legacy quota fixture'},...files]);
  const read=h.host.attachments.readFileStream.bind(h.host.attachments);let reads=0;
  h.host.attachments.readFileStream=async function*(ref,signal){reads++;yield*read(ref,signal);};
  try{await assert.rejects(editQuestion(h.host,sid,{actionId:'quota-'+budget,messageId:original.id,text:'Changed'},new AbortController().signal));
    assert.equal(reads,0,'check the complete metadata budget before starting verification I/O');}
  finally{h.host.attachments.readFileStream=read;}
});
