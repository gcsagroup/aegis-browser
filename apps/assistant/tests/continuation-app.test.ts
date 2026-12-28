import assert from 'node:assert/strict';
import {test} from 'node:test';
import {randomUUID} from 'node:crypto';
import type {SessionRequestId} from '@deepseek-ai/dsh-api-session-controller/types';
import {mkdir,mkdtemp,readFile,rm} from 'node:fs/promises';
import {dirname,join,resolve,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {ToolCallId,type GenerateOptions,type StreamChunk} from '@deepseek-ai/dsh-llm';
import {startAssistantHost} from '../src/host/host.ts';
import {listenAssistantApp} from '../src/server/app.ts';
import {sessionFiles} from '../src/files/references.ts';
import {FixtureModel} from './support/runtime.ts';
import {openAppTestPage} from './support/app-page.ts';
import {pendingContinuationSource} from '../src/pending-continuation.ts';

for(const scenario of ['pending-stop','pending-error','task-stop'] as const)
test(`continuation ${scenario} conveys its real scope and permits an explicitly requested file`,{timeout:25000},async t=>{
  const pending=scenario!=='task-stop',failed=scenario==='pending-error',entered=Promise.withResolvers<void>(),release=Promise.withResolvers<void>();
  class Model extends FixtureModel{
    override async *stream(options:GenerateOptions):AsyncIterable<StreamChunk>{
      this.calls.push(options);
      if(this.calls.length===1){
        yield {type:'block-start',index:0,blockType:'tool-call'};
        yield {type:'tool-call-delta',index:0,id:ToolCallId('unfinished-original'),name:'create_file',argumentsDelta:'{"content":"ORIGINAL-UNFINISHED'};
        const cancelled=Promise.withResolvers<never>(),abort=()=>cancelled.reject(options.signal?.reason);
        options.signal?.addEventListener('abort',abort,{once:true});entered.resolve();
        try{options.signal?.throwIfAborted();await Promise.race([release.promise,cancelled.promise]);}
        finally{options.signal?.removeEventListener('abort',abort);}
        yield {type:'finish',reason:{kind:'error',failure:{code:'AUTH',message:'CONTROLLED unavailable'}}};return;
      }
      if(this.calls.length===2){
        const input=options.messages.filter(message=>message.source?.kind==='user').map(message=>message.content.flatMap(part=>part.type==='text'?[part.text]:[]).join(''));
        if(pending){
          const controls=options.messages.filter(message=>pendingContinuationSource(message.source));assert.equal(controls.length,1);
          const source=pendingContinuationSource(controls[0]!.source)!;assert.equal(source.ownerSessionId,page.sessionId);assert.equal(source.parentTurn,1);
          const cue=controls[0]!.content.flatMap(part=>part.type==='text'?[part.text]:[]).join('');assert.match(cue,/^继续处理已接收的待处理消息。/);
          assert.match(cue,failed?/上一轮因错误结束/:/上一轮已由我停止/);
          assert.match(cue,/本次只处理这些消息，不自动续做上一轮未完成的任务/);assert.match(cue,/新消息需要的新操作可以正常执行/);
        }else assert.equal(input.at(-1),'继续刚才未完成的任务。');
        yield {type:'block-start',index:0,blockType:'tool-call'};
        yield {type:'block-end',index:0,block:{type:'tool-call',id:ToolCallId('requested-continuation-file'),name:'create_file',
          arguments:JSON.stringify({name:pending?'new-task.txt':'original-task.txt',format:'txt',content:'CONTINUATION-FILE-OK'})}};
        yield {type:'finish',reason:{kind:'tool-calls'}};return;
      }
      yield {type:'block-start',index:0,blockType:'text'};
      yield {type:'block-end',index:0,block:{type:'text',text:'CONTROLLED continuation completed'}};
      yield {type:'finish',reason:{kind:'stop'}};
    }
  }
  const base=fileURLToPath(new URL('../.artifacts/continuation-contract/',import.meta.url));await mkdir(base,{recursive:true});
  const root=await mkdtemp(join(base,'profile-')),model=new Model();
  const host=await startAssistantHost({dataRoot:root,skills:false,contextualTitles:false,model:{provider:'continuation-only',model:'fixture'},
    prepare(ctx){ctx.inject(['llm'],child=>child.llm.registerAdapter(['continuation-only'],model));}});
  const token='2'.repeat(64),app=await listenAssistantApp(host,token),page=await openAppTestPage({origin:app.origin,token});
  t.after(async()=>{release.resolve();await page.close();await app.dispose();await host.fiber.dispose();assert.equal(dirname(resolve(root)),resolve(base));await rm(root,{recursive:true,force:true});});
  await page.wait(()=>!!page.sessionId&&!page.input.disabled,'continuation ready');
  const session=host.sessions.list().find(session=>session.id===page.sessionId);assert.ok(session);const events=()=>session.snapshotEvents();
  const send=async(text:string)=>{page.edit(text);await page.wait(()=>!page.button('send').disabled,'continuation send',true);page.button('send').click();await page.wait(()=>page.input.value==='','continuation admitted',true);};
  await send('请创建原来的文件');await entered.promise;
  if(pending){
    // Busy Send now guides immediately. Explicit queueing is an official API
    // fixture for this test's unclaimed next-turn continuation contract.
    const requestId=randomUUID() as SessionRequestId;
    const receipt=await host.sessionController.prompt({sessionId:session.id,requestId,mode:'queue',
      content:[{type:'text',text:'请另外创建一个新的 txt 文件，内容为 CONTINUATION-FILE-OK'}]},AbortSignal.timeout(5000));
    assert.equal(receipt.accepted,true);
    assert.ok(events().some(event=>event.type==='agent/inbox/spliced'&&event.data.target==='next-turn'
      &&event.data.inserted.some(message=>message.source.kind==='user'&&'rpcId'in message.source&&message.source.rpcId===requestId)));
  }
  if(failed)release.resolve();else{await page.wait(()=>!page.button('stop').hidden&&!page.button('stop').disabled,'continuation Stop available');page.button('stop').click();}
  await page.wait(()=>events().some(event=>event.type==='turn/end')&&page.button('stop').hidden,'continuation formal end',true);
  assert.equal(events().some(event=>event.type==='tool/call'),false,'unfinished old arguments were not dispatched');
  await page.wait(()=>page.button('send').dataset.action===(pending?'resume-pending':'continue')&&!page.button('send').disabled,'correct continuation action',true);
  page.button('send').click();page.button('send').click();
  await page.wait(()=>page.rows('assistant').includes('CONTROLLED continuation completed')&&page.button('stop').hidden,'continuation final',true);
  const calls=events().filter(event=>event.type==='tool/call');assert.equal(calls.length,1);assert.equal(calls[0]!.data.turn,2);assert.equal(calls[0]!.data.name,'create_file');
  const files=sessionFiles(events());assert.equal(files.length,1);assert.equal(files[0]!.name,pending?'new-task.txt':'original-task.txt');
  const path=host.attachments.fileHostPath(files[0]!);assert.ok(path&&resolve(path).startsWith(resolve(root)+sep));assert.match(await readFile(path,'utf8'),/CONTINUATION-FILE-OK/);
  if(pending){
    assert.equal(page.rows('user').includes('继续处理待处理消息'),false,'custom control does not invent a new user question');
    const question=events().find(event=>event.type==='user/message'&&event.data.source.kind==='user'
      &&event.data.content.some(part=>part.type==='text'&&part.text==='请另外创建一个新的 txt 文件，内容为 CONTINUATION-FILE-OK'));
    assert.ok(question?.type==='user/message');
    assert.equal([...page.element('messages').querySelectorAll<HTMLElement>('.assistant-turn')]
      .find(row=>row.dataset.questionId===question.data.id)?.querySelector<HTMLButtonElement>('.copy-answer')?.hidden,false,'answer stays owned by the original pending question');
  }else assert.ok(page.rows('user').includes('继续任务'));
  assert.doesNotMatch(page.element('messages').textContent!, /本次只处理这些消息|结果未知时先核实/);
  assert.equal(model.calls.length,3,'one explicit continuation, one tool result, no duplicate command');assert.deepEqual(page.errors,[]);
});
