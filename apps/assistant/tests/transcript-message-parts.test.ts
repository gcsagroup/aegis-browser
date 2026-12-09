import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,dirname,resolve,basename} from 'node:path';
import {randomBytes} from 'node:crypto';
import {ToolCallId,resolveRetryPolicy,type GenerateOptions,type StreamChunk} from '@deepseek-ai/dsh-llm';
import {projectTranscript,type TranscriptEvent} from '../src/client/transcript.ts';
import {assistantText} from '../src/client/assistant-text.ts';
import {conversationText} from '../src/client/conversation-export.ts';
import {startAssistantHost} from '../src/host/host.ts';
import {listenAssistantApp} from '../src/server/app.ts';
import {FixtureModel} from './support/runtime.ts';
import {openAppTestPage} from './support/app-page.ts';
import {conversationNative} from './support/conversation-native.ts';
import type {SessionId} from '@deepseek-ai/dsh-session/types';

const tool={type:'tool-call' as const,id:ToolCallId('ordered-open'),name:'browser_workspace',arguments:'{"operation":"open","url":"https://example.org/"}'};
const before='工具之前的说明。',after='工具之后的说明。';
const parts=[{type:'text' as const,text:before},tool,{type:'text' as const,text:after}];
function chunks():StreamChunk[]{return [
  {type:'block-start',index:4,blockType:'text'},{type:'text-delta',index:4,text:before},{type:'block-end',index:4,block:parts[0]!},
  {type:'block-start',index:1,blockType:'tool-call'},{type:'block-end',index:1,block:tool},
  {type:'block-start',index:7,blockType:'text'},{type:'text-delta',index:7,text:after},
];}
test('official block order survives live, settled and interrupted projection without merging text across a tool',()=>{
  let seq=0;const events:TranscriptEvent[]=[];
  const add=(type:string,data:unknown)=>events.push({type,data,seq:++seq,time:seq} as TranscriptEvent);
  add('turn/start',{turn:1});add('step/start',{turn:1,step:1});
  for(const chunk of chunks())add('assistant/live-chunk',{turn:1,step:1,attemptId:'ordered',chunk});
  const texts=()=>projectTranscript(events).rows.flatMap(row=>row.kind==='turn'?row.answers.map(answer=>answer.text):[]);
  assert.deepEqual(texts(),[before,after]);
  add('assistant/message',{turn:1,step:1,message:{role:'assistant',content:parts}});
  assert.deepEqual(texts(),[before,after]);
  add('turn/end',{turn:1,reason:{kind:'aborted',reason:{kind:'user'}}});
  assert.deepEqual(texts(),[before,after]);
});

test('a retry settled before the next animation frame cannot reuse the discarded attempt node', {timeout:30_000},async t=>{
  const root=await mkdtemp(join(tmpdir(),'aegis-attempt-node-')),fail=Promise.withResolvers<void>();
  let host:Awaited<ReturnType<typeof startAssistantHost>>|undefined,app:Awaited<ReturnType<typeof listenAssistantApp>>|undefined;
  let ui:Awaited<ReturnType<typeof openAppTestPage>>|undefined;
  t.after(async()=>{fail.resolve();await ui?.close();await app?.dispose();await host?.fiber.dispose();
    assert.equal(dirname(resolve(root)),resolve(tmpdir()));assert.match(basename(root),/^aegis-attempt-node-/);await rm(root,{recursive:true,force:true});});
  const model=new class extends FixtureModel {
    override providerRetryPolicy(){return resolveRetryPolicy({mode:'normal',maxRetries:1,
      backoff:{initialDelayMs:1,maxDelayMs:1,jitterRatio:0}},'part-identity-test');}
    override async *stream(options:GenerateOptions):AsyncIterable<StreamChunk>{
      this.calls.push(options);
      if(this.calls.length===1){yield {type:'text-delta',index:0,text:before};await fail.promise;
        yield {type:'finish',reason:{kind:'error',failure:{code:'SERVER',message:'controlled retry'}}};return;}
      yield {type:'reasoning-delta',index:6,text:'private'};
      yield {type:'text-delta',index:2,text:before+'新尝试'};yield {type:'finish',reason:{kind:'stop'}};
    }
  }();
  host=await startAssistantHost({dataRoot:root,skills:false,contextualTitles:false,model:{provider:'fixture-only',model:'fixture'},
    prepare(ctx){ctx.inject(['llm'],child=>child.llm.registerAdapter(['fixture-only'],model));}});
  const token=randomBytes(32).toString('hex');app=await listenAssistantApp(host,token);ui=await openAppTestPage({origin:app.origin,token});
  await ui.wait(()=>!!ui!.sessionId&&!ui!.button('send').disabled||!!ui!.sessionId&&!ui!.input.disabled,'ready');
  ui.edit('说说情况');await ui.wait(()=>!ui!.button('send').disabled,'send');ui.button('send').click();
  await ui.wait(()=>ui!.rows('assistant').includes(before),'attempt A visible');
  const old=ui.element('messages').querySelector('.message.assistant')!;
  // Hold the UI's future frames; official terminal rendering remains synchronous.
  ui.dom.window.requestAnimationFrame=()=>99999;
  fail.resolve();await ui.wait(()=>ui!.rows('assistant').includes(before+'新尝试')&&ui!.button('stop').hidden,'attempt B settled');
  assert.equal(model.calls.length,2);assert.notEqual(ui.element('messages').querySelector('.message.assistant'),old);
  assert.deepEqual(ui.errors,[]);
});

test('empty blocks keep part identity, retries replace stale text and terminal facts see the live answer',()=>{
  let seq=0;const events:TranscriptEvent[]=[];
  const add=(type:string,data:unknown)=>events.push({type,data,seq:++seq,time:seq} as TranscriptEvent);
  add('turn/start',{turn:1});add('step/start',{turn:1,step:1});
  const live=(attemptId:string,chunk:StreamChunk)=>add('assistant/live-chunk',{turn:1,step:1,attemptId,chunk});
  live('old',{type:'text-delta',index:42,text:'旧尝试'});
  add('llm/retry',{turn:1,step:1,retryId:'retry',retry:1,mode:'normal',maxRetries:1,failure:{code:'SERVER'}});
  live('new',{type:'block-end',index:8,block:{type:'text',text:''}});
  live('new',{type:'text-delta',index:3,text:after});
  let row=projectTranscript(events).rows.find(row=>row.kind==='turn')!;
  assert.deepEqual(row.answers.map(answer=>[answer.text,answer.textIndex,answer.part]),[[after,1,1]]);
  add('turn/end',{turn:1,reason:{kind:'completed'}});
  const projected=projectTranscript(events);row=projected.rows.find(row=>row.kind==='turn')!;
  assert.equal(row.notice,'');assert.deepEqual([...projected.finals],['turn:1']);
  assert.equal(assistantText(row.answers),after);
  assert.doesNotMatch(conversationText(events),/旧尝试|未返回文字/);
  assert.equal(assistantText([{key:'a',messageKey:'a',text:before},{key:'a:text:1',messageKey:'a',text:after},
    {key:'b',messageKey:'b',text:'下一步'}]),`${before}${after}\n\n下一步`);
  const capped=projectTranscript([...events.slice(0,-1),{type:'turn/end',data:{turn:1,reason:{kind:'max-tokens'}},seq:++seq,time:seq} as TranscriptEvent]);
  assert.match(capped.rows.find(row=>row.kind==='turn')!.notice,/已有内容可能不完整/);
});

test('an open unknown block cannot renumber earlier whitespace and text parts',()=>{
  const events:TranscriptEvent[]=[{type:'turn/start',seq:1,time:1,data:{turn:1}} as TranscriptEvent];
  const add=(chunk:unknown)=>events.push({type:'assistant/live-chunk',seq:events.length+1,time:1,data:{turn:1,step:1,attemptId:'unknown',chunk}} as TranscriptEvent);
  for(const [index,text] of ['A',' ','B','C'].entries())add({type:'block-end',index,block:{type:'text',text}});
  const answers=()=>projectTranscript(events).rows.flatMap(row=>row.kind==='turn'?row.answers:[]);
  const prior=answers();add({type:'block-start',index:9,blockType:'image'});
  assert.deepEqual(answers(),prior,'unknown open blocks keep the official last valid part identities');
  assert.equal(answers().find(answer=>answer.text==='B')!.textIndex,2);
});

// Real product DOM/Host/Client; Native and model below are controlled, not live CU acceptance.
test('workspace card stays between its surrounding text parts and live DOM nodes survive settlement', {timeout:30_000},async t=>{
  const root=await mkdtemp(join(tmpdir(),'aegis-ordered-parts-'));
  const settle=Promise.withResolvers<void>(),finish=Promise.withResolvers<void>();
  const pageFact={targetId:'ordered-page',targetStamp:'ordered-stamp',documentId:'ordered-document',url:'https://example.org/',title:'Ordered page'};
  const receipt={version:1,operation:'open',selectionStamp:'selection',dispatch:'dispatched',createdTabId:pageFact.targetId,
    targetId:pageFact.targetId,targetStamp:pageFact.targetStamp,navigation:{status:'committed',url:pageFact.url},presentation:{status:'background'}};
  const listing={version:1,operation:'list',selectionStamp:'selection',pages:[pageFact]};
  const n=conversationNative({workspaceVersion:1,workspacePreviewVersion:1,
    workspaceReply(payload){assert.equal(payload.operation,'open');return receipt;},
    workspacePreviewReply(payload){return payload.operation==='list'?listing:{version:1,targetId:pageFact.targetId,targetStamp:pageFact.targetStamp,
      width:100,height:60,mimeType:'image/jpeg',data:Buffer.from([255,216,255,217]).toString('base64')};}});
  let host:Awaited<ReturnType<typeof startAssistantHost>>|undefined,app:Awaited<ReturnType<typeof listenAssistantApp>>|undefined;
  let ui:Awaited<ReturnType<typeof openAppTestPage>>|undefined;
  t.after(async()=>{settle.resolve();finish.resolve();try{await ui?.close();}finally{try{await app?.dispose();}finally{try{await host?.fiber.dispose();}finally{
    await n.native.close();assert.equal(dirname(resolve(root)),resolve(tmpdir()));assert.match(basename(root),/^aegis-ordered-parts-/);await rm(root,{recursive:true,force:true});}}}});
  const model=new class extends FixtureModel {override async *stream(options:GenerateOptions):AsyncIterable<StreamChunk>{
    this.calls.push(options);
    if(this.calls.length===1){for(const chunk of chunks())yield chunk;await settle.promise;
      yield {type:'block-end',index:7,block:parts[2]!};yield {type:'finish',reason:{kind:'tool-calls'}};
    }else{await finish.promise;yield {type:'text-delta',index:0,text:'后续回答。'};yield {type:'finish',reason:{kind:'stop'}};}
  }}();
  host=await startAssistantHost({dataRoot:root,browserContext:n.native.browser,skills:false,contextualTitles:false,
    model:{provider:'fixture-only',model:'fixture'},prepare(ctx){ctx.inject(['llm'],child=>child.llm.registerAdapter(['fixture-only'],model));}});
  n.native.browser.configureSessions({async createSession(){return (await host!.sessionController.create({})).sessionId;},
    async verifySession(id){await host!.sessionController.page({address:{kind:'session',sessionId:id as SessionId},maxMessages:1},AbortSignal.timeout(3000));}});
  const initial=(await host.sessionController.create({})).sessionId;n.native.addTab({tabId:'user-page',bindingSessionId:initial,sharedSessionIds:[],activate:true});
  const surface=await n.native.open('ordered-parts');app=await listenAssistantApp(host,randomBytes(32).toString('hex'),{browser:n.native.browser});
  ui=await openAppTestPage({origin:app.origin,token:surface.token});const p=ui;
  await p.wait(()=>p.sessionId===initial&&!p.input.disabled,'source ready');p.showHistory();
  await p.wait(()=>!p.button('workspace-mode').disabled,'workspace entry');p.button('workspace-mode').click();
  await p.wait(()=>p.sessionId!==initial&&!p.input.disabled,'workspace selected');
  p.edit('打开网页，告诉我情况');await p.wait(()=>!p.button('send').disabled,'send ready');p.button('send').click();
  await p.wait(()=>p.rows('assistant').join('').includes(after),'both live text parts');
  const body=p.element('messages').querySelector<HTMLElement>('.turn-answers')!;
  const textNodes=()=>[...body.querySelectorAll<HTMLElement>(':scope > .message.assistant')];
  const live=textNodes();assert.deepEqual(live.map(node=>node.textContent),[before,after]);
  settle.resolve();await p.wait(()=>model.calls.length===2&&!body.querySelector<HTMLElement>('.workspace-preview')!.hidden,'workspace result visible');
  assert.deepEqual(textNodes(),live,'each settled text part reuses its own live node');
  assert.deepEqual([...body.children].map(node=>node.classList.contains('workspace-preview')?'browser':node.textContent),[before,'browser',after]);
  finish.resolve();await p.wait(()=>p.button('stop').hidden&&p.rows('assistant').join('').includes('后续回答。'),'formal completion');
  assert.equal(textNodes()[0],live[0]);assert.equal(textNodes()[1],live[1]);assert.deepEqual(p.errors,[]);
});
