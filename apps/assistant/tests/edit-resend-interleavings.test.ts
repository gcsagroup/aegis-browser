import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp,rm} from 'node:fs/promises';
import {dirname,join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {randomBytes} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import type {SessionId} from '@deepseek-ai/dsh-session/types';
import {startAssistantHost} from '../src/host/host.ts';
import {listenAssistantApp} from '../src/server/app.ts';
import {editOrigin} from '../src/edit-question.ts';
import {FixtureModel} from './support/runtime.ts';
import {openAppTestPage} from './support/app-page.ts';

for(const navigation of ['A-B-A','leave-B','new-intent','close'] as const)
test('late edit receipt respects newer view ownership: '+navigation,{timeout:20000},async t=>{
  const base=tmpdir(),home=await mkdtemp(join(base,'aegis-edit-resend-')),model=new FixtureModel();
  const release=Promise.withResolvers<void>(),held=Promise.withResolvers<void>(),returned=Promise.withResolvers<void>();
  const newEntered=Promise.withResolvers<void>(),releaseNew=Promise.withResolvers<void>();
  const within=async <T>(promise:Promise<T>,label:string)=>Promise.race([promise,
    delay(5000,undefined,{ref:false}).then(()=>{throw Error('controlled gate timed out: '+label);})]);
  let host:Awaited<ReturnType<typeof startAssistantHost>>|undefined;
  let app:Awaited<ReturnType<typeof listenAssistantApp>>|undefined;
  let page:Awaited<ReturnType<typeof openAppTestPage>>|undefined;
  let childId:SessionId|undefined,requests=0,gateNew=false,childFollows=0,observedFollows=0;
  const timeline:{stage:string;at:number;sessionId?:string}[]=[];
  const shutdownDiagnostics:string[]=[];
  // Register before startup; every later cleanup still runs when an earlier one fails.
  t.after(async()=>{
    release.resolve();releaseNew.resolve();
    try{await page?.close();}finally{try{await app?.dispose();}finally{try{await host?.fiber.dispose();}finally{
      assert.equal(dirname(resolve(home)),resolve(base));await rm(home,{recursive:true,force:true});}}}
  });
  host=await startAssistantHost({dataRoot:home,skills:false,contextualTitles:false,
    model:{provider:'edit-interleaving-controlled',model:'fixture'},
    prepare(ctx){ctx.inject(['llm'],child=>child.llm.registerAdapter(['edit-interleaving-controlled'],model));}});
  const owner=host,token=randomBytes(32).toString('hex');app=await listenAssistantApp(owner,token);
  page=await openAppTestPage({origin:app.origin,token,async beforeRequest(request){
    const path=new URL(request.url).pathname;
    if(gateNew&&path==='/bridge/api/session/create'){gateNew=false;newEntered.resolve();await within(releaseNew.promise,'release new-chat admission');}
    if(path==='/bridge/stream/open'){
      const body=await request.clone().json() as {endpoint?:string;payload?:{args?:{request?:{address?:{sessionId?:string}}}}};
      if(body.endpoint==='session/follow'){
        observedFollows++;
        if(childId&&body.payload?.args?.request?.address?.sessionId===childId)childFollows++;
      }
    }
  },async afterResponse(request,response){
    if(new URL(request.url).pathname!=='/bridge/question/edit')return;
    requests++;assert.equal(requests,1);assert.equal(response.status,200);
    const body=await response.clone().json() as {sessionId:SessionId;opened:boolean};
    childId=body.sessionId;assert.equal(typeof childId,'string');
    timeline.push({stage:'host-created-child-receipt-held',at:Date.now(),sessionId:childId});
    held.resolve();await within(release.promise,'release old edit receipt');
    timeline.push({stage:'receipt-released',at:Date.now()});returned.resolve();
  }});
  const ui=page;
  await ui.wait(()=>!!ui.sessionId&&!ui.button('new').disabled,'startup');
  const send=async(text:string)=>{
    const before=model.calls.length;ui.edit(text);
    await ui.wait(()=>!ui.button('send').disabled,'seed input ready');ui.button('send').click();
    await ui.wait(()=>model.calls.length===before+1&&ui.rows('assistant').includes('fixture-answer-'+(before+1))
      &&ui.button('stop').hidden,'seed complete');
  };
  const a=ui.sessionId as SessionId;await send('ORIGINAL-A-QUESTION');
  ui.button('new').click();await ui.wait(()=>ui.sessionId!==a&&!ui.button('new').disabled,'new B');
  const b=ui.sessionId as SessionId;await send('ORIGINAL-B-QUESTION');
  ui.openHistory(a);await ui.wait(()=>ui.sessionId===a&&ui.rows('user').includes('ORIGINAL-A-QUESTION')
    &&ui.element('messages').querySelector<HTMLButtonElement>('.edit-question')?.disabled===false,'A is editable');
  const parentBefore=(await owner.sessionQuery.readSession(a)).events;
  ui.edit('KEEP-A-BOTTOM-DRAFT');
  ui.element('messages').querySelector<HTMLButtonElement>('.edit-question')!.click();
  const editor=ui.element('messages').querySelector<HTMLTextAreaElement>('.message-editor')!;
  editor.value='EDITED-A-QUESTION';editor.dispatchEvent(new ui.dom.window.Event('input',{bubbles:true}));
  const update=ui.element('messages').querySelector<HTMLButtonElement>('.update-question')!;
  assert.equal(update.disabled,false);update.click();await within(held.promise,'Host edit response');
  assert.ok(childId);assert.notEqual(childId,a);assert.notEqual(childId,b);
  if(navigation==='A-B-A'||navigation==='leave-B'){
    ui.openHistory(b);await ui.wait(()=>ui.sessionId===b&&ui.rows('user').includes('ORIGINAL-B-QUESTION'),'B binding loaded');
    timeline.push({stage:'explicit-B-loaded',at:Date.now(),sessionId:ui.sessionId});
  }
  if(navigation==='A-B-A'){
    ui.openHistory(a);
    await ui.wait(()=>ui.sessionId===a&&ui.rows('user').includes('ORIGINAL-A-QUESTION'),'A binding loaded again');
    assert.equal(ui.input.value,'KEEP-A-BOTTOM-DRAFT');
    timeline.push({stage:'explicit-A-loaded-again',at:Date.now(),sessionId:ui.sessionId});
  }else if(navigation==='new-intent'){
    gateNew=true;ui.button('new').click();await within(newEntered.promise,'new-chat request is pending');
    assert.equal(ui.sessionId,a,'new selection intent precedes its eventual SID');
  }else if(navigation==='close'){
    assert.ok(observedFollows>0,'the real session/follow observation must be active before close');
    assert.deepEqual(ui.errors,[],'a live page must have no errors before its intentional close');
    timeline.push({stage:'pagehide-close-started',at:Date.now()});await ui.close();
  }
  release.resolve();await within(returned.promise,'old receipt returned');
  // The actual old inline component settles its update promise even after
  // navigation detached it. This is a lifecycle witness, not a simulated flag.
  if(navigation==='close'){
    await within((async()=>{while(update.getAttribute('aria-busy')!=='false')await delay(10,undefined,{ref:false});})(),
      'closed inline callback settled');
    const expected='[session-controller] control stream failed: RemoteError: AbortError: This operation was aborted';
    assert.deepEqual(ui.errors.filter(error=>error!==expected),[],'unexpected post-close diagnostics remain failures');
    assert.ok(ui.errors.length<=1,'one closing control stream cannot repeatedly report errors');
    shutdownDiagnostics.push(...ui.errors);
  }else await ui.wait(()=>update.getAttribute('aria-busy')==='false','captured edit callback settled',true);
  if(navigation==='A-B-A'||navigation==='new-intent')
    assert.equal(ui.sessionId,a,'late edit receipt must not replace the newer selection intent');
  else if(navigation==='leave-B')assert.equal(ui.sessionId,b);
  else assert.equal(childFollows,0,'closed view must not retain the child after its delayed receipt');
  if(navigation==='new-intent'){
    releaseNew.resolve();
    await ui.wait(()=>!!ui.sessionId&&![a,b,childId].includes(ui.sessionId as SessionId)
      &&!ui.button('new').disabled,'new chat eventually owns the view');
  }
  const childAgent=await owner.sessionController.resolveAgent(childId);assert.ok('agent'in childAgent);await childAgent.agent.whenIdle();
  const parentAfter=(await owner.sessionQuery.readSession(a)).events;
  const child=(await owner.sessionQuery.readSession(childId)).events;
  const inputs=child.filter(event=>event.type==='user/message'&&editOrigin(event.data.source)?.childSessionId===childId);
  assert.deepEqual(parentAfter,parentBefore);assert.equal(inputs.length,1);
  assert.equal(child.findLast(event=>event.type==='turn/end')?.data.reason.kind,'completed');
  assert.equal(model.calls.length,3);if(navigation!=='close')assert.deepEqual(ui.errors,[]);
  t.diagnostic(JSON.stringify({navigation,timeline,parent:a,other:b,childId,selected:navigation==='close'?'closed':ui.sessionId,
    formalChild:child,childFollows,observedFollows,shutdownDiagnostics}));
});
