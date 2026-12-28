import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {ToolCallId,type GenerateOptions,type StreamChunk,type UserMessage} from '@deepseek-ai/dsh-llm';
import type {SessionId} from '@deepseek-ai/dsh-session/types';
import {startAssistantHost} from '../src/host/host.ts';
import {listenAssistantApp} from '../src/server/app.ts';
import {SearchProviderError} from '../src/search/types.ts';
import {FixtureModel} from './support/runtime.ts';
import {createNativeFixture} from './support/native.ts';
import {openAppTestPage} from './support/app-page.ts';
import type {DshWindow} from '@deepseek-ai/dsh-client-modules/client';
import type {ISessions} from '@deepseek-ai/dsh-api-session-controller/client';

// Observe the page's real Client service, as in native-session-initialization.
// No separate Client, view, binding or transport is constructed for queueing.
function observeSessions(window: Awaited<ReturnType<typeof openAppTestPage>>['dom']['window'], observe: (sessions: ISessions)=>void) {
  type Facade=NonNullable<DshWindow['__ModuleLoader__']>;
  let facade:Facade|undefined;
  Object.defineProperty(window,'__ModuleLoader__',{configurable:true,get:()=>facade,set(value:Facade){
    facade=new Proxy(value,{get(target,property){
      if(property!=='create'){
        const member:unknown=Reflect.get(target,property,target);
        return typeof member==='function'?member.bind(target):member;
      }
      const create=target.create;
      return(...args:Parameters<typeof create>)=>{
        const modules=create.apply(target,args),entries=modules.entries,start=entries.start;
        entries.start=(...startArgs:Parameters<typeof start>)=>{
          startArgs[0].ctx.inject(['sessions'],context=>{
            const sessions=context.get('sessions') as ISessions|undefined;
            if(sessions)observe(sessions);
          });
          return start.apply(entries,startArgs);
        };
        return modules;
      };
    }});
  }});
}

// Full factorial at one cross-module boundary, not a claim of whole-product coverage.
// Real compiled UI + official Host/Client + Native transport; controlled model/upstream.
for(const outcome of ['success','empty','error'] as const)
for(const flow of ['queue','steer','stop-resume'] as const)
for(const scopeChange of ['unchanged','unshare','navigate'] as const)
test(`search interleavings: ${outcome} / ${flow} / ${scopeChange}`,{timeout:30000},async t=>{
  const base=fileURLToPath(new URL('../../.artifacts/search-interleavings/',import.meta.resolve('@gcsa-aegis/assistant/package.json')));
  await mkdir(base,{recursive:true});const evidence=await mkdtemp(join(base,`${outcome}-${flow}-${scopeChange}-`)),root=join(evidence,'home');
  const entered=Promise.withResolvers<void>(),release=Promise.withResolvers<void>(),aborted=Promise.withResolvers<void>();
  let searches=0,signalAborted=false;
  class Model extends FixtureModel{
    override async *stream(options:GenerateOptions):AsyncIterable<StreamChunk>{
      this.calls.push(options);
      if(this.calls.length===1){
        yield {type:'block-start',index:0,blockType:'tool-call'};
        yield {type:'block-end',index:0,block:{type:'tool-call',id:ToolCallId('matrix-search'),name:'web_search',arguments:JSON.stringify({query:'MDN 429 public status'})}};
        yield {type:'finish',reason:{kind:'tool-calls'}};return;
      }
      yield {type:'block-start',index:0,blockType:'text'};
      yield {type:'block-end',index:0,block:{type:'text',text:`MATRIX-ANSWER-${this.calls.length}`}};
      yield {type:'finish',reason:{kind:'stop'}};
    }
  }
  const model=new Model(),native=createNativeFixture();
  let host:Awaited<ReturnType<typeof startAssistantHost>>|undefined,app:Awaited<ReturnType<typeof listenAssistantApp>>|undefined,page:Awaited<ReturnType<typeof openAppTestPage>>|undefined;
  let pageSessions:ISessions|undefined,queuedReference:ReturnType<ISessions['retain']>|undefined;
  let queuedSelection:{sessionId:string;requestId:string;selectionKey:string}|undefined,queuedHttpRequests=0;
  t.after(async()=>{
    // Preserve failure evidence before releasing a blocked upstream during cleanup.
    await writeFile(join(evidence,'evidence.json'),JSON.stringify({outcome,flow,scopeChange,searches,signalAborted,
      modelInputs:model.calls.map(call=>call.messages),sessions:host?.sessions.list().map(session=>({id:session.id,events:session.snapshotEvents()})),
      ui:page&&{sid:page.sessionId,input:page.input.value,pending:page.element('input-delivery').textContent,answers:page.rows('assistant'),errors:page.errors}},null,2));
    release.resolve();queuedReference?.release();await page?.close();await app?.dispose();await host?.fiber.dispose();await native.close();
    assert.equal(dirname(resolve(root)),resolve(evidence));await rm(root,{recursive:true,force:true});
  });
  host=await startAssistantHost({dataRoot:root,skills:false,contextualTitles:false,browserContext:native.browser,
    model:{provider:'matrix-only',model:'fixture'},search:{id:'exa-mcp',async search(request,signal){
      searches++;const onAbort=()=>{signalAborted=true;aborted.resolve();};signal?.addEventListener('abort',onAbort,{once:true});
      if(signal?.aborted)onAbort();entered.resolve();
      try{
        await Promise.race([release.promise,delay(15000,undefined,{ref:false}).then(()=>{throw Error('TEST_UPSTREAM_GATE_EXPIRED');})]);
        // Deliberately returns after cancellation, testing late-response containment.
        if(outcome==='error')throw new SearchProviderError('rate-limit',429);
        return {provider:'exa-mcp',query:request.query,retrievedAt:new Date().toISOString(),truncated:false,
          sources:outcome==='empty'?[]:[{url:'https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/429',title:'MATRIX MDN 429',snippet:'Too Many Requests'}]};
      }finally{signal?.removeEventListener('abort',onAbort);}
    }},prepare(ctx){ctx.inject(['llm'],child=>child.llm.registerAdapter(['matrix-only'],model));}});
  const activeHost=host;
  native.browser.configureSessions({async createSession(){return(await activeHost.sessionController.create({})).sessionId;},
    async verifySession(sessionId){await activeHost.sessionController.page({address:{kind:'session',sessionId:sessionId as SessionId},maxMessages:1},AbortSignal.timeout(5000));}});
  app=await listenAssistantApp(host,'8'.repeat(64),{browser:native.browser});const scope=await native.open('search-matrix');
  native.navigate(scope.tabId,{url:'https://example.test/first',title:'Original page',text:'ORIGINAL-ACCEPTED-BODY'});
  page=await openAppTestPage({origin:app.origin,token:scope.token,
    initializeWindow:flow==='queue'?window=>observeSessions(window,sessions=>{pageSessions=sessions;}):undefined,
    async beforeRequest(request){
      if(!queuedSelection||new URL(request.url).pathname!=='/bridge/api/session/prompt')return;
      const frame:unknown=await request.clone().json();
      assert.ok(frame&&typeof frame==='object'&&'payload'in frame);
      const payload=frame.payload;assert.ok(payload&&typeof payload==='object'&&'args'in payload);
      const args=payload.args;assert.ok(args&&typeof args==='object'&&'request'in args);
      const prompt=args.request;assert.ok(prompt&&typeof prompt==='object'&&'requestId'in prompt);
      if(prompt.requestId!==queuedSelection.requestId)return;
      assert.ok('sessionId'in prompt&&'mode'in prompt);
      assert.equal(prompt.sessionId,queuedSelection.sessionId);assert.equal(prompt.mode,'queue');
      // The real transport still owns authentication/body. Supply only the
      // selection normally remembered by app delivery, for this exact RID.
      assert.equal(request.headers.get('x-aegis-selection'),null);
      request.headers.set('x-aegis-selection',queuedSelection.selectionKey);queuedHttpRequests++;
    }});const ui=page;
  await ui.wait(()=>!!ui.sessionId&&!ui.input.disabled&&!ui.sharingPending,'matrix ready');
  const sid=ui.sessionId as SessionId,session=host.sessions.get(sid);assert.ok(session);
  const events=()=>session.snapshotEvents(),ends=()=>events().filter(event=>event.type==='turn/end');
  const send=async(text:string,steer=false)=>{
    ui.edit(text);await ui.wait(()=>!ui.button('send').disabled,'matrix send ready',true);
    if(steer)ui.input.dispatchEvent(new ui.dom.window.KeyboardEvent('keydown',{key:'Enter',ctrlKey:true,bubbles:true,cancelable:true}));else ui.button('send').click();
    await ui.wait(()=>ui.input.value==='','matrix input accepted',true);
  };
  await send('搜索 MDN 429');await Promise.race([entered.promise,delay(8000,undefined,{ref:false}).then(()=>{throw Error('search was not reached');})]);
  const pending='收到结果后，只用一句话概括';
  if(flow==='queue'){
    // Busy Send now guides immediately. Exercise explicit queue delivery via
    // this page's official Client and HTTP carrier, including real bindPrompt.
    assert.ok(pageSessions);queuedReference=pageSessions.retain(sid,{source:'assistantView'});
    const binding=await queuedReference.ready;assert.equal(binding.session.sessionId,sid);
    const state=await native.browser.state(scope.id);
    assert.equal(state.sessionId,sid);assert.ok(state.selectionKey);assert.equal(state.activeTabId,scope.tabId);
    const submission=binding.session.beginSubmission({mode:'queue',text:pending,attachments:[]});
    queuedSelection={sessionId:sid,requestId:submission.requestId,selectionKey:state.selectionKey};
    assert.equal((await binding.session.prompt([{type:'text',text:pending}],'queue',undefined,submission.requestId)).ok,true);
    assert.equal(queuedHttpRequests,1,'the exact queue RID used the same authenticated HTTP carrier');
  }else await send(pending,flow==='steer');
  const accepted=events().flatMap(event=>event.type==='agent/inbox/spliced'?event.data.inserted.filter(message=>message.source.kind==='user'):[])
    .find((message:UserMessage)=>message.content.some(block=>block.type==='text'&&block.text===pending));assert.ok(accepted,'an exact pending occurrence must be accepted while search is held');
  if(flow==='queue'){
    assert.ok(accepted.source.kind==='user'&&'rpcId'in accepted.source);
    assert.equal(accepted.source.rpcId,queuedSelection?.requestId);
    assert.equal(events().filter(event=>event.type==='agent/inbox/spliced'&&event.data.target==='next-turn'
      &&event.data.inserted.some(message=>message.id===accepted.id)).length,1,'one exact next-turn admission while search remains held');
    assert.equal(events().some(event=>event.type==='user/message'&&event.data.id===accepted.id),false,'queue occurrence is not claimed before the held search settles');
  }
  ui.edit('UNSENT-MATRIX-DRAFT');
  if(scopeChange==='unshare'){ui.toggleCurrentSharing();await ui.wait(()=>!ui.sharingPending,'matrix sharing revoked',true);ui.closePicker();}
  if(scopeChange==='navigate'){native.navigate(scope.tabId,{url:'https://example.test/later',title:'Later document',text:'LATER-DOCUMENT-MUST-NOT-ENTER-ACCEPTED-QUESTION'});await ui.wait(()=>!ui.sharingPending,'matrix navigation settled',true);}
  assert.equal(ui.sessionId,sid);assert.equal(ui.input.value,'UNSENT-MATRIX-DRAFT');
  if(flow==='stop-resume'){
    ui.edit('');await ui.wait(()=>!ui.button('stop').hidden&&!ui.button('stop').disabled,'matrix Stop available',true);ui.button('stop').click();
    await Promise.race([aborted.promise,delay(5000,undefined,{ref:false}).then(()=>{throw Error('search did not receive Stop');})]);release.resolve();
    await ui.wait(()=>ends().length===1&&ends()[0]!.data.reason.kind==='aborted'&&ui.button('stop').hidden,'matrix formal Stop',true);
    await ui.wait(()=>ui.button('send').dataset.action==='resume-pending'&&!ui.button('send').disabled,'matrix explicit pending recovery',true);
    ui.button('send').click();ui.button('send').click();
  }else release.resolve();
  const expectedTurns=flow==='steer'?1:2;
  await ui.wait(()=>ends().length===expectedTurns&&ui.element('jump-latest').dataset.running!=='true'&&ui.rows('assistant').includes(`MATRIX-ANSWER-${model.calls.length}`),'matrix chain settled',true);
  assert.equal(ends().at(-1)!.data.reason.kind,'completed');
  const finalCopy = () => [...ui.element('messages').querySelectorAll<HTMLElement>('.assistant-turn')]
    .find(row=>row.dataset.questionId===accepted.id)?.querySelector<HTMLButtonElement>('.copy-answer');
  if(finalCopy()?.hidden!==false)t.diagnostic('Host end/status preceded the UI terminal render; waiting for its own receipt');
  await ui.wait(()=>finalCopy()?.hidden===false,'matrix UI formal terminal render',true);
  assert.equal(searches,1,'no replay of old search after Stop, scope change or pending delivery');
  assert.equal(model.calls.at(-1)!.messages.findLast(message=>message.source?.kind==='user')?.id,accepted.id,'the rendered final answer belongs to the claimed pending occurrence');
  const result=events().find(event=>event.type==='tool/result'&&event.data.message.toolCallId==='matrix-search');
  if(flow!=='stop-resume'){
    assert.ok(result?.type==='tool/result');
    assert.equal(!!result.data.message.isError,outcome==='error','an upstream error is not a successful empty result');
    if(outcome==='error')assert.equal(result.data.error?.code,'AEGIS_SEARCH_RATE_LIMIT');
    else {const meta=result.data.meta as {sources?:unknown[]}|undefined;assert.ok(Array.isArray(meta?.sources));assert.equal(meta.sources.length,outcome==='success'?1:0);}
  }else if(result?.type==='tool/result'&&!result.data.message.isError){
    const meta=result.data.meta as {sources?:unknown[]}|undefined;assert.equal(meta?.sources?.length??0,0,'canceled late response has no accepted sources');
  }
  assert.equal(events().filter(event=>event.type==='tool/call'&&event.data.name==='web_search').length,1);
  assert.equal(events().filter(event=>event.type==='user/message'&&event.data.id===accepted.id).length,1,'one claim of the exact pending occurrence');
  assert.equal(events().some(event=>event.type==='user/message'&&event.data.source.kind==='user'&&event.data.content.some(block=>block.type==='text'&&block.text==='UNSENT-MATRIX-DRAFT')),false);
  assert.equal(JSON.stringify(model.calls.slice(1).map(call=>call.messages)).includes('LATER-DOCUMENT-MUST-NOT-ENTER-ACCEPTED-QUESTION'),false,'accepted question keeps its captured document scope');
  const expectedLinks=outcome==='success'&&flow!=='stop-resume'?1:0;
  await ui.wait(()=>ui.element('messages').querySelectorAll('.search-sources a').length===expectedLinks,'matrix accepted search sources',true);
  assert.equal(ui.element('messages').querySelectorAll('.search-sources a').length,expectedLinks,'late canceled results cannot become visible sources');
  if(flow!=='stop-resume'){
    assert.equal(ui.input.value,'UNSENT-MATRIX-DRAFT');
    if(outcome!=='success')assert.match(ui.element('messages').querySelector('.search-sources .source-notice')?.textContent??'',outcome==='error'?/未完成/:/没有返回匹配结果/);
  }
  await send('下一条普通问题');
  await ui.wait(()=>ends().length===expectedTurns+1&&ui.element('jump-latest').dataset.running!=='true'&&ui.rows('assistant').includes(`MATRIX-ANSWER-${model.calls.length}`),'matrix next turn recovers',true);
  assert.equal(ends().at(-1)!.data.reason.kind,'completed');assert.deepEqual(ui.errors,[]);
  t.diagnostic(`coverage ${outcome}/${flow}/${scopeChange}; evidence=${evidence}`);
});
