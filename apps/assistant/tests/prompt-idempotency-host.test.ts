import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {mkdir,mkdtemp,rm} from 'node:fs/promises';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomBytes} from 'node:crypto';
import type {Agent} from '@deepseek-ai/dsh-agent';
import {brandString} from '@deepseek-ai/dsh-brand';
import type {SessionRequestId} from '@deepseek-ai/dsh-api-session-controller';
import {createUserMessage,type GenerateOptions,type LlmResolvedModelInfo,type StreamChunk} from '@deepseek-ai/dsh-llm';
import {SessionSeq,type SessionEvent,type SessionId} from '@deepseek-ai/dsh-session/types';
import {startAssistantHost} from '../src/host/host.ts';
import {hasAcceptedPrompt} from '../src/host/prompt-idempotency.ts';
import {listenAssistantApp} from '../src/server/app.ts';
import {createAssistantHttpTransport} from '../src/client/http-transport.ts';
import {createTestClient} from './support/client.ts';
import {FixtureModel,publishedClientModules,waitFor} from './support/runtime.ts';

const rpc = brandString<SessionRequestId>('same-admission');
const content = (text = 'original') => [{type:'text' as const,text}];
const matching = (events:readonly SessionEvent[],id=rpc) => events.filter(event => event.type==='user/message'
  && event.data.source.kind==='user' && 'rpcId' in event.data.source && event.data.source.rpcId===id);

test('admission query preserves SDK inherited pending/logged semantics but does not borrow a parent claim tombstone',()=>{
  const message=createUserMessage({source:{kind:'user',rpcId:rpc},content:content()});
  const inserted={type:'agent/inbox/spliced',seq:SessionSeq(0),time:0,data:{target:'next-turn',start:0,inserted:[message]}} as SessionEvent;
  const logged={type:'user/message',seq:SessionSeq(1),time:0,data:message,surfaceOp:'append'} as SessionEvent;
  const agent=(events:readonly SessionEvent[],own:boolean,pending=false)=>({inbox:{nextTurn:pending?[message]:[],nextStep:[]},
    session:{snapshotEvents:()=>events,isOwnSeq:()=>own}} as unknown as Agent);
  assert.equal(hasAcceptedPrompt(agent([inserted],true),rpc),true,'own committed insertion survives claim/removal');
  assert.equal(hasAcceptedPrompt(agent([inserted],false),rpc),false,'a claimed parent insertion alone is not a child admission');
  assert.equal(hasAcceptedPrompt(agent([inserted],false,true),rpc),true,'inherited pending matches the existing SDK');
  assert.equal(hasAcceptedPrompt(agent([logged],false),rpc),true,'inherited ordinary user/message matches the existing SDK');
  assert.equal(hasAcceptedPrompt(agent([inserted],true),'another-rid'),false);
});

test('an admission history read failure propagates instead of admitting as an empty history',()=>{
  const failure=new Error('CONTROLLED history unavailable');
  const agent={inbox:{nextTurn:[],nextStep:[]},session:{snapshotEvents(){throw failure;}}} as unknown as Agent;
  assert.throws(()=>hasAcceptedPrompt(agent,rpc),error=>error===failure);
});

async function setup(t:TestContext,options:{gate?:string;loseFirstReceipt?:boolean;holdLostReceipt?:boolean}={}){
  const base=fileURLToPath(new URL('../.artifacts/prompt-idempotency/',import.meta.url));await mkdir(base,{recursive:true});
  const root=await mkdtemp(join(base,'home-')),entered=Promise.withResolvers<void>(),release=Promise.withResolvers<void>(),aborted=Promise.withResolvers<void>();
  const receiptRelease=Promise.withResolvers<void>();
  let armed=true,lose=options.loseFirstReceipt===true;
  class Model extends FixtureModel{
    override async resolveModel(provider:string,id:string):Promise<LlmResolvedModelInfo>{
      return {...(await this.listModels(provider)).find(row=>row.id===id)!,context:{contextWindow:32768}};
    }
    override async *stream(input:GenerateOptions):AsyncIterable<StreamChunk>{
      this.calls.push(input);
      const last=input.messages.findLast(message=>message.source?.kind==='user');
      if(last?.content.some(block=>block.type==='text'&&block.text==='hold')){
        const canceled=Promise.withResolvers<never>(),abort=()=>canceled.reject(input.signal?.reason);
        input.signal?.addEventListener('abort',abort,{once:true});entered.resolve();
        try{input.signal?.throwIfAborted();await Promise.race([release.promise,canceled.promise]);}
        finally{input.signal?.removeEventListener('abort',abort);}
      }
      yield {type:'block-start',index:0,blockType:'text'};
      yield {type:'block-end',index:0,block:{type:'text',text:'CONTROLLED response'}};
      yield {type:'finish',reason:{kind:'stop'}};
    }
  }
  let model=new Model();
  let host:Awaited<ReturnType<typeof startAssistantHost>>,app:Awaited<ReturnType<typeof listenAssistantApp>>;
  type Connection={http:Awaited<ReturnType<typeof createAssistantHttpTransport>>;client:Awaited<ReturnType<typeof createTestClient>>};
  const connections:Connection[]=[],references:{release():void}[]=[];
  async function boot(){
    model=new Model();
    host=await startAssistantHost({dataRoot:root,skills:false,contextualTitles:false,model:{provider:'idempotency-only',model:'fixture'},
      prepare(ctx){ctx.inject(['llm'],child=>child.llm.registerAdapter(['idempotency-only'],model));
        ctx.on('agent/created',({agent})=>{
          agent.ctx.on('agent/pre-step',async(step,next)=>{
            if(!armed||!options.gate||!step.messages.some(message=>message.source.kind==='user'&&'rpcId'in message.source&&(options.gate==='*'||message.source.rpcId===options.gate)))return next();
            armed=false;const abort=()=>aborted.resolve();step.signal.addEventListener('abort',abort,{once:true});entered.resolve();
            try{await release.promise;step.signal.throwIfAborted();return await next();}
            finally{step.signal.removeEventListener('abort',abort);}
          },{prepend:true});
          return undefined;
        });
      }});
    const token=randomBytes(32).toString('hex');app=await listenAssistantApp(host,token);return token;
  }
  let token=await boot();
  const connect=async()=>{
    const http=await createAssistantHttpTransport({token,baseURL:app.origin,async fetch(input,init){
      const request=new Request(input,init),headers=new Headers(request.headers);headers.set('origin',app.origin);
      const response=await fetch(request,{headers});
      if(lose&&new URL(request.url).pathname.endsWith('/session/prompt')){
        lose=false;await response.text();if(options.holdLostReceipt)await receiptRelease.promise;return Response.json({error:'CONTROLLED lost receipt'},{status:503});
      }
      return response;
    }});
    const client=await createTestClient(http.transport,publishedClientModules());connections.push({http,client});
    await waitFor(client.connection.generation,value=>value!==undefined);return {http,client};
  };
  const open=async(connection:Connection,sid?:SessionId)=>{
    if(sid)await connection.client.sessions.refresh();else sid=await connection.client.sessions.create();
    const reference=connection.client.sessions.retain(sid,{source:'assistantView'});references.push(reference);
    return {sid,binding:await reference.ready};
  };
  const events=(sid:SessionId)=>host.agents.get(sid)!.session.snapshotEvents();
  const idle=async(sid:SessionId)=>{
    const agent=host.agents.get(sid)!;await agent.whenIdle();
    assert.equal(agent.status,'idle');assert.equal(events(sid).findLast(event=>event.type==='turn/end')?.type,'turn/end');
  };
  const shutdown=async()=>{
    for(const reference of references.splice(0))reference.release();
    for(const connection of connections.splice(0)){await connection.client.dispose();await connection.http.dispose();}
    await app.dispose();await host.fiber.dispose();
  };
  t.after(async()=>{release.resolve();receiptRelease.resolve();for(const agent of host.agents.list())agent.cancel({kind:'user'},{keepInbox:true});
    await shutdown();assert.equal(dirname(resolve(root)),resolve(base));await rm(root,{recursive:true,force:true});});
  const first=await connect(),owner=await open(first);
  return {get host(){return host;},get model(){return model;},first,...owner,connect,open,events,idle,entered,release,aborted,receiptRelease,
    async restart(){await host.sessionPersistence.flush();await shutdown();token=await boot();return connect();}};
}

test('two HTTP views replay a lost receipt in the claimed-but-unlogged window without a second admission',{timeout:30000},async t=>{
  const h=await setup(t,{gate:rpc,loseFirstReceipt:true}),other=await h.connect(),peer=await h.open(other,h.sid);
  const original=await h.binding.session.prompt(content(),'queue',undefined,rpc);
  assert.equal(original.ok,false,'only the HTTP acceptance receipt is lost');await h.entered.promise;
  assert.equal(matching(h.events(h.sid)).length,0);assert.equal(h.model.calls.length,0);
  assert.equal((await peer.binding.session.prompt(content(),'queue',undefined,rpc)).ok,true);
  const queued=h.host.agents.get(h.sid)!.inbox;assert.equal(queued.nextTurn.length+queued.nextStep.length,0);
  h.release.resolve();await h.idle(h.sid);
  assert.equal(matching(h.events(h.sid)).length,1);assert.equal(h.model.calls.length,1);
});

test('same-RID changed content or queue/steer mode acknowledges only the first accepted input',{timeout:30000},async t=>{
  const h=await setup(t,{gate:rpc});assert.equal((await h.binding.session.prompt(content(),'queue',undefined,rpc)).ok,true);await h.entered.promise;
  assert.equal((await h.binding.session.prompt(content('changed'),'steer',undefined,rpc)).ok,true);
  const agent=h.host.agents.get(h.sid)!;assert.equal(agent.inbox.nextStep.length+agent.inbox.nextTurn.length,0);
  h.release.resolve();await h.idle(h.sid);
  const inputs=matching(h.events(h.sid));assert.equal(inputs.length,1);
  assert.equal(inputs[0]!.type,'user/message');if(inputs[0]!.type==='user/message')assert.deepEqual(inputs[0]!.data.content,content());
  assert.equal(h.model.calls.length,1);
});

test('Stop after claim keeps acceptance durable and a same-RID replay never wakes the stopped work',{timeout:30000},async t=>{
  const h=await setup(t,{gate:rpc});assert.equal((await h.binding.session.prompt(content(),'queue',undefined,rpc)).ok,true);await h.entered.promise;
  assert.equal((await h.binding.session.cancel()).ok,true);await h.aborted.promise;h.release.resolve();await h.idle(h.sid);
  const before=h.events(h.sid).length;assert.equal(matching(h.events(h.sid)).length,0);assert.equal(h.model.calls.length,0);
  assert.equal((await h.binding.session.prompt(content(),'queue',undefined,rpc)).ok,true);
  assert.equal(h.events(h.sid).length,before);assert.equal(h.model.calls.length,0);assert.equal(h.host.agents.get(h.sid)!.status,'idle');
});

test('an original official submission retires after Stop despite a lost receipt and its same-RID acknowledgement cannot recreate an echo',{timeout:30000},async t=>{
  const h=await setup(t,{gate:'*',loseFirstReceipt:true,holdLostReceipt:true}),accepted=Promise.withResolvers<void>(),retired=Promise.withResolvers<void>();
  let acceptCount=0,retireCount=0;
  const original=h.binding.session.beginSubmission({mode:'queue',text:'original',attachments:[],
    onAccept(){acceptCount++;accepted.resolve();},onRetire(){retireCount++;retired.resolve();}});
  const receipt=h.binding.session.prompt(content(),'queue',undefined,original.requestId);
  await h.entered.promise;await accepted.promise;
  assert.equal(matching(h.events(h.sid),original.requestId).length,0);assert.equal(h.model.calls.length,0);
  assert.equal((await h.binding.session.cancel()).ok,true);await h.aborted.promise;h.release.resolve();await h.idle(h.sid);
  await waitFor(h.binding.eventSource,state=>state.entries.some(entry=>entry.event.type==='turn/end'),'Client observed Stop');
  await retired.promise;await waitFor(h.binding.session,state=>state.pendingSubmissions.length===0,'original accepted echo retired');
  h.receiptRelease.resolve();assert.equal((await receipt).ok,false,'the original HTTP reply is lost after durable acceptance/Stop');
  const before=h.events(h.sid).length;
  assert.equal((await h.binding.session.prompt(content(),'queue',undefined,original.requestId)).ok,true);
  assert.equal(h.events(h.sid).length,before);assert.equal(h.model.calls.length,0);
  assert.equal(h.binding.session.getSnapshot().pendingSubmissions.length,0,'acknowledging an old original instance never creates a new echo');
  assert.equal(acceptCount,1);assert.equal(retireCount,1);
  const next=h.binding.session.beginSubmission({mode:'queue',text:'a new intention',attachments:[]});
  assert.notEqual(next.requestId,original.requestId,'the normal Client call site mints a fresh RID for a new intent');next.abandon();
});

test('explicit queue removal retires work without erasing its accepted RID',{timeout:30000},async t=>{
  const h=await setup(t);assert.equal((await h.binding.session.prompt(content('hold'),'queue',undefined,brandString<SessionRequestId>('active'))).ok,true);await h.entered.promise;
  assert.equal((await h.binding.session.prompt(content(),'queue',undefined,rpc)).ok,true);
  const agent=h.host.agents.get(h.sid)!,pending=agent.inbox.nextTurn.find(message=>message.source.kind==='user'&&'rpcId'in message.source&&message.source.rpcId===rpc);assert.ok(pending);
  assert.equal((await h.binding.session.updateQueue(pending.id,{kind:'remove'})).ok,true);
  const before=h.events(h.sid).length;assert.equal((await h.binding.session.prompt(content(),'steer',undefined,rpc)).ok,true);
  assert.equal(h.events(h.sid).length,before);assert.equal(agent.inbox.nextTurn.length+agent.inbox.nextStep.length,0);
  assert.equal(h.model.calls.length,1);assert.equal((await h.binding.session.cancel()).ok,true);h.release.resolve();await h.idle(h.sid);
});

test('cold restore replays committed claim acceptance without another model request',{timeout:30000},async t=>{
  const h=await setup(t,{gate:rpc});assert.equal((await h.binding.session.prompt(content(),'queue',undefined,rpc)).ok,true);await h.entered.promise;
  assert.equal((await h.binding.session.cancel()).ok,true);await h.aborted.promise;h.release.resolve();await h.idle(h.sid);
  // 冷启动写入的种子结束标记可能晚于持久化读取，逐条核对其余事件。
  const journal=(events:readonly SessionEvent[])=>events.filter(event=>event.type!=='session/end-seed').map(event=>[event.seq,event.type]);
  const connection=await h.restart(),restored=await h.open(connection,h.sid);
  const before=journal((await h.host.sessionQuery.readSession(h.sid)).events);
  assert.equal(h.model.calls.length,0);assert.equal((await restored.binding.session.prompt(content(),'queue',undefined,rpc)).ok,true);
  assert.deepEqual(journal(h.events(h.sid)),before);assert.equal(h.model.calls.length,0);assert.equal(h.host.agents.get(h.sid)!.status,'idle');
});

test('an accepted upload RID replays after its staged receipt expires without resolving it again',{timeout:30000},async t=>{
  const h=await setup(t,{gate:rpc}),agent=h.host.agents.get(h.sid)!;
  const upload=await h.host.fileUploads.upload(agent,{name:'original.csv',data:Buffer.from('name,value\r\nfixture,42').toString('base64')},AbortSignal.timeout(5000));
  const parts=[...content(),{type:'file' as const,receiptId:upload.receiptId}];
  assert.equal((await h.binding.session.prompt(parts,'queue',undefined,rpc)).ok,true);await h.entered.promise;
  h.host.fileUploads.retirePrompt(agent,rpc);assert.equal(h.host.fileUploads.resolve(agent,upload.receiptId),undefined);
  assert.equal((await h.binding.session.prompt(parts,'queue',undefined,rpc)).ok,true);
  h.release.resolve();await h.idle(h.sid);assert.equal(matching(h.events(h.sid)).length,1);assert.equal(h.model.calls.length,1);
});

test('the same RID is independent across unrelated sessions and respects exact fork inheritance',{timeout:30000},async t=>{
  const h=await setup(t,{gate:rpc});assert.equal((await h.binding.session.prompt(content(),'queue',undefined,rpc)).ok,true);await h.entered.promise;
  const parent=h.host.agents.get(h.sid)!,cut=parent.session.snapshotEvents().at(-1)!.seq;
  const fork=await h.host.sessionController.fork({sessionId:h.sid,atSeq:cut,allowMigration:false});
  const child=(await h.host.sessionController.resolveAgent(fork.sessionId));assert.ok('agent'in child);
  assert.equal(hasAcceptedPrompt(parent,rpc),true);assert.equal(hasAcceptedPrompt(child.agent,rpc),false,'claimed inherited insertion alone is not known to the SDK');
  const forkView=await h.open(h.first,fork.sessionId);assert.equal((await forkView.binding.session.prompt(content('child'),'queue',undefined,rpc)).ok,true);await h.idle(fork.sessionId);
  assert.equal(matching(h.events(fork.sessionId)).length,1);
  const unrelated=await h.open(h.first);assert.equal((await unrelated.binding.session.prompt(content('unrelated'),'queue',undefined,rpc)).ok,true);await h.idle(unrelated.sid);
  assert.equal(matching(h.events(unrelated.sid)).length,1);
  assert.equal((await h.binding.session.cancel()).ok,true);await h.aborted.promise;h.release.resolve();await h.idle(h.sid);
  const logged=await h.host.sessionController.fork({sessionId:unrelated.sid,allowMigration:false}),loggedView=await h.open(h.first,logged.sessionId),before=h.model.calls.length;
  assert.equal((await loggedView.binding.session.prompt(content('ignored retry'),'steer',undefined,rpc)).ok,true);
  assert.equal(h.model.calls.length,before,'inherited ordinary user/message retains the SDK original-acceptance behavior');
});

test('accepted replay does not wake an archived session and new RIDs still use the official archived gate',{timeout:30000},async t=>{
  const h=await setup(t);assert.equal((await h.binding.session.prompt(content(),'queue',undefined,rpc)).ok,true);await h.idle(h.sid);
  await h.host.workspaceRegistry.archiveSession(h.sid);const before=h.events(h.sid).length,calls=h.model.calls.length;
  assert.equal((await h.binding.session.prompt(content(),'queue',undefined,rpc)).ok,true);
  assert.equal(h.events(h.sid).length,before);assert.equal(h.model.calls.length,calls);
  assert.equal((await h.binding.session.prompt(content('new while archived'),'queue',undefined,brandString<SessionRequestId>('new-archived'))).ok,true);await h.idle(h.sid);
  const end=h.events(h.sid).findLast(event=>event.type==='turn/end');assert.equal(end?.type,'turn/end');if(end?.type==='turn/end')assert.equal(end.data.reason.kind,'blocked');
  assert.equal(h.model.calls.length,calls);
});
