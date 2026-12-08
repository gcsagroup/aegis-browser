/** Opt-in discovery, not a CI acceptance gate or a real-model benchmark.
 * Official commands/shrinking/replay: fast-check 4.11.0 model-based testing.
 * Real compiled UI + HTTP + Host/Client; controlled model and Native facts.
 */
import assert from 'node:assert/strict';
import fc from 'fast-check';
import {mkdir,mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import type {GenerateOptions,StreamChunk} from '@deepseek-ai/dsh-llm';
import type {SessionId,SessionEvent} from '@deepseek-ai/dsh-session/types';
import {startAssistantHost} from '../../src/host/host.ts';
import {listenAssistantApp} from '../../src/server/app.ts';
import {FixtureModel} from '../support/runtime.ts';
import {createNativeFixture} from '../support/native.ts';
import {openAppTestPage} from '../support/app-page.ts';

type Tab='A'|'B';
type Phase='held'|'paused'|'done';
type Entry={id:string;text:string;rpcId:string;removed:boolean;kind:'next-step'|'next-turn';bodyMarker?:string};
type TabState={draft:string;phase:Phase;entries:Entry[];bodyMarker:string;shared:boolean;editor?:{id:string;text:string}};
type State={active:Tab;tabs:Record<Tab,TabState>;receiptHeld:boolean;receiptOwner?:Tab;serial:number};
const deferred=()=>Promise.withResolvers<void>();
const textOf=(value:{content:readonly {type:string;text?:string}[]})=>value.content.filter(p=>p.type==='text').map(p=>p.text??'').join('');
class HeldModel extends FixtureModel{
  readonly gates=new Map<string,{entered:ReturnType<typeof deferred>;release:ReturnType<typeof deferred>;calls:number}>();
  gate(sid:string){let gate=this.gates.get(sid);if(!gate){gate={entered:deferred(),release:deferred(),calls:0};this.gates.set(sid,gate);}return gate;}
  constructor(readonly ending:'completed'|'error'){super();}
  override async *stream(options:GenerateOptions):AsyncIterable<StreamChunk>{
    this.calls.push(options);const gate=this.gate(String(options.sessionId));gate.calls++;
    if(gate.calls===1){
      yield {type:'block-start',index:0,blockType:'text'};
      yield {type:'text-delta',index:0,text:'CONTROLLED initial partial answer'};
      gate.entered.resolve();const cancelled=Promise.withResolvers<never>(),abort=()=>cancelled.reject(options.signal?.reason);
      options.signal?.addEventListener('abort',abort,{once:true});
      try{options.signal?.throwIfAborted();await Promise.race([gate.release.promise,cancelled.promise]);}
      finally{options.signal?.removeEventListener('abort',abort);}
      if(this.ending==='error'){yield {type:'finish',reason:{kind:'error',failure:{code:'PI_AI_ERROR',message:'CONTROLLED termination'}}};return;}
      yield {type:'block-end',index:0,block:{type:'text',text:'CONTROLLED initial partial answer'}};
    }
    const last=options.messages.findLast(message=>message.source?.kind==='user');
    yield {type:'block-start',index:1,blockType:'text'};
    yield {type:'block-end',index:1,block:{type:'text',text:`CONTROLLED reply: ${last?textOf(last):''}`}};
    yield {type:'finish',reason:{kind:'stop'}};
  }
}

const cli=Object.fromEntries(process.argv.slice(2).map(arg=>{assert.match(arg,/^--[a-z-]+=/);const at=arg.indexOf('=');return[arg.slice(2,at),arg.slice(at+1)];}));
const seed=Number(cli.seed??20261125),runs=Number(cli.runs??20),maxCommands=Number(cli.commands??18);
assert.ok(Number.isSafeInteger(seed)&&Number.isSafeInteger(runs)&&runs>0&&runs<=100&&Number.isSafeInteger(maxCommands)&&maxCommands>0&&maxCommands<=60);
const category=cli.check??'safety';assert.ok(['safety','order'].includes(category));
const base=fileURLToPath(new URL('../../.artifacts/interaction-exploration/',import.meta.resolve('@gcsa-aegis/assistant/package.json')));
await mkdir(base,{recursive:true});const output=await mkdtemp(join(base,'run-'));
const explorer=await readFile(fileURLToPath(import.meta.url));await writeFile(join(output,'explorer.js'),explorer);
let attempt=0;const coverage:Record<string,number>={},transitions:Record<string,number>={},traceIndex:unknown[]=[];
const count=(key:string)=>coverage[key]=(coverage[key]??0)+1;

async function setup(ending:'completed'|'error'){
  const id=++attempt,root=await mkdtemp(join(output,'profile-')),native=createNativeFixture(),model=new HeldModel(ending);
  const host=await startAssistantHost({dataRoot:root,skills:false,contextualTitles:false,browserContext:native.browser,
    model:{provider:'discovery-only',model:'fixture'},prepare(ctx){ctx.inject(['llm'],child=>child.llm.registerAdapter(['discovery-only'],model));}});
  native.browser.configureSessions({async createSession(){return(await host.sessionController.create({})).sessionId;},
    async verifySession(sessionId){await host.sessionController.page({address:{kind:'session',sessionId:sessionId as SessionId},maxMessages:1},AbortSignal.timeout(5000));}});
  const app=await listenAssistantApp(host,'1'.repeat(64),{browser:native.browser}),scope=await native.open('exploration');
  native.navigate(scope.tabId,{text:'PRIVATE-A-BODY-0',title:'A'});
  let held:{received:boolean;release:ReturnType<typeof deferred>}|undefined,armHold=false;
  const queueRpcLog:unknown[]=[],requestPaths=new Set<string>();
  const requests=new WeakMap<Request,NonNullable<typeof held>>();
  const page=await openAppTestPage({origin:app.origin,token:scope.token,
    async beforeRequest(request){const pathname=new URL(request.url).pathname;requestPaths.add(pathname);if(pathname==='/bridge/api/session/updateQueue'){
      const frame=await request.clone().json() as {payload?:{args?:{request?:{sessionId?:string;itemId?:string;action?:{kind?:string}}}}};
      const call=frame.payload?.args?.request;queueRpcLog.push({phase:'request',sessionId:call?.sessionId,itemId:call?.itemId,action:call?.action?.kind,held:armHold});
      if(armHold){armHold=false;held={received:false,release:deferred()};requests.set(request,held);}
    }},
    async afterResponse(request,response){const gate=requests.get(request);if(gate){queueRpcLog.push({phase:'response-held',status:response.status});gate.received=true;await gate.release.promise;queueRpcLog.push({phase:'response-delivered'});}}
  });
  const initialTab=(tab:Tab):TabState=>({draft:'',phase:'held',entries:[],bodyMarker:`PRIVATE-${tab}-BODY-0`,shared:true});
  const m:State={active:'A',tabs:{A:initialTab('A'),B:initialTab('B')},receiptHeld:false,serial:0};
  const sids={} as Record<Tab,SessionId>,tabs={A:scope.tabId,B:'exploration-B'};
  const trace:unknown[]=[];
  const wait=async(predicate:()=>boolean|Promise<boolean>,label:string,ms=3500)=>{
    const start=performance.now();while(!await predicate()){
      assert.deepEqual(page.errors,[],label);
      if(performance.now()-start>ms)throw Error('DISCOVERY_WAIT: '+label);
      await delay(10);
    }
  };
  const events=(tab:Tab)=>host.sessions.get(sids[tab])!.snapshotEvents();
  const users=(tab:Tab)=>events(tab).filter((e):e is Extract<SessionEvent,{type:'user/message'}>=>e.type==='user/message'&&e.data.source.kind==='user');
  // This independent oracle uses durable occurrence/RPC identity, not model wording.
  async function verify(){
    assert.equal(page.sessionId,sids[m.active],'sidebar must stay on the selected tab session');
    assert.equal(page.input.value,m.tabs[m.active].draft,'draft must belong to the selected session');
    const localEditor=m.tabs[m.active].editor;
    if(localEditor&&localEditor.text===m.tabs[m.active].entries.find(entry=>entry.id===localEditor.id)?.text
      &&users(m.active).some(event=>event.data.id===localEditor.id))m.tabs[m.active].editor=undefined;
    if(m.tabs[m.active].editor&&localEditor){await wait(()=>{const editor=page.element('input-delivery').querySelector<HTMLTextAreaElement>(`[data-item-id="${localEditor.id}"] textarea`);return !!editor&&!editor.hidden;},'retained queue editor projection converges');
      const editor=page.element('input-delivery').querySelector<HTMLTextAreaElement>(`[data-item-id="${localEditor.id}"] textarea`);
      assert.ok(editor&&!editor.hidden,'unsent queue edit must remain visible across tab changes');assert.equal(editor.value,localEditor.text,'unsent queue edit must retain its text');}
    assert.deepEqual(page.errors,[],'no uncaught page exception');
    for(const tab of ['A','B'] as const){
      const messages=users(tab),rpcIds=messages.map(e=>{assert.ok('rpcId'in e.data.source&&typeof e.data.source.rpcId==='string');return e.data.source.rpcId;});
      assert.equal(new Set(rpcIds).size,rpcIds.length,'one user RPC must not be consumed twice');
      for(const entry of m.tabs[tab].entries){
        const consumed=messages.filter(e=>e.data.id===entry.id);
        assert.ok(consumed.length<=1,'one Inbox occurrence must not be consumed twice');
        if(entry.removed)assert.equal(consumed.length,0,'removed input must not reach the model');
        if(consumed.length)assert.equal(textOf(consumed[0]!.data),entry.text,'the consumed message must contain its accepted edit');
      }
      for(const call of model.calls.filter(call=>String(call.sessionId)===sids[tab])){
        assert.doesNotMatch(JSON.stringify(call.messages),tab==='A'?/PRIVATE-B-BODY/:/PRIVATE-A-BODY/,'other tab body must not enter this session');
        const context=call.messages.flatMap(message=>{
          const source=message.source as {kind:string;sections?:readonly {name:string;text:string}[]}|undefined;
          return source?.kind==='runtime-context'?(source.sections??[]).filter(section=>section.name==='aegis.browser-turn-context'):[];
        }).at(-1);
        if(context){const snapshot=JSON.parse(context.text) as {requestId?:string;sources?:{text?:string}[]};
          const owner=m.tabs[tab].entries.find(entry=>entry.rpcId===snapshot.requestId);
          if(owner)for(const source of snapshot.sources??[]){
            const markers=source.text?.match(/PRIVATE-[AB]-BODY-\d+/g)??[];
            for(const marker of markers)assert.equal(marker,owner.bodyMarker,'an accepted request must not acquire a later document body');
          }
        }
      }
    }
  }
  const row=(entry:Entry)=>[...page.element('input-delivery').querySelectorAll<HTMLElement>('.input-pending-row')].find(row=>row.dataset.itemId===entry.id);
  const control=(entry:Entry,label:string)=>row(entry)?.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  const send=async(tab:Tab)=>{
    // Normal message submission trims the outer composer whitespace; an
    // unsent draft and a queued-message editor retain their original text.
    const text=m.tabs[tab].draft.trim();await wait(()=>!page.button('send').disabled,'send is enabled');page.button('send').click();
    await wait(()=>page.input.value==='','accepted draft cleared');m.tabs[tab].draft='';
    await wait(()=>events(tab).some(e=>e.type==='agent/inbox/spliced'&&e.data.inserted?.some(item=>item.source.kind==='user'&&textOf(item)===text)),'official input admission');
    const inserted=events(tab).flatMap(e=>e.type==='agent/inbox/spliced'?e.data.inserted??[]:[]).findLast(item=>item.source.kind==='user'&&textOf(item)===text)!;
    const source=inserted.source as {rpcId?:string};m.tabs[tab].entries.push({id:String(inserted.id),text,rpcId:String(source.rpcId),removed:false,kind:'next-turn',
      ...m.tabs[tab].shared?{bodyMarker:m.tabs[tab].bodyMarker}:{}});
    if(m.tabs[tab].phase==='held')await wait(()=>!!row(m.tabs[tab].entries.at(-1)!),'pending row appears');
  };
  const switchTo=async(tab:Tab)=>{
    native.activate(tabs[tab]);m.active=tab;
    await wait(()=>page.sessionId===sids[tab]&&!page.input.disabled&&!page.sharingPending,'tab selection settled',10000);
    await wait(()=>page.input.value===m.tabs[tab].draft,'tab draft restored');
  };
  try{
    await page.wait(()=>!!page.sessionId&&!page.input.disabled&&!page.sharingPending,'exploration A ready');sids.A=page.sessionId as SessionId;
    native.addTab({tabId:tabs.B,title:'B',text:'PRIVATE-B-BODY-0',creation:{kind:'existing',userInitiated:null},activate:true});
    await page.wait(()=>page.sessionId!==sids.A&&!page.input.disabled&&!page.sharingPending,'exploration B ready');sids.B=page.sessionId as SessionId;
    for(const tab of ['B','A'] as const){
      await switchTo(tab);page.edit('INIT-'+tab);await wait(()=>!page.button('send').disabled,'initial request');page.button('send').click();
      await wait(()=>model.gate(sids[tab]).calls===1,'controlled first model request',10000);await wait(()=>page.input.value==='','initial admission');
      m.tabs[tab].shared=page.currentSharing().checked;page.closePicker();
      m.tabs[tab].draft='QUEUE-'+tab+'-initial';page.edit(m.tabs[tab].draft);await send(tab);
    }
  }catch(error){held?.release.resolve();for(const gate of model.gates.values())gate.release.resolve();await page.close();await app.dispose();await host.fiber.dispose();await native.close();throw error;}
  return {m,model,page,native,sids,events,users,wait,verify,row,control,send,switchTo,
    attempting(operation:string){count('attempt:'+operation.split('(')[0]);trace.push({stage:'begin',operation,active:m.active,draft:page.input.value,
      states:{A:m.tabs.A.phase,B:m.tabs.B.phase},pending:page.element('input-delivery').textContent});},
    record(operation:string){const key=`${m.active}:${m.tabs[m.active].phase}:${operation.split('(')[0]}`;transitions[key]=(transitions[key]??0)+1;
      trace.push({stage:'end',operation,active:m.active,draft:page.input.value,states:{A:m.tabs.A.phase,B:m.tabs.B.phase},
        queueControls:[...page.element('input-delivery').querySelectorAll<HTMLButtonElement>('.input-pending-row button')].filter(button=>!button.hidden).map(button=>({label:button.getAttribute('aria-label'),disabled:button.disabled})),
        pending:page.element('input-delivery').textContent,seq:{A:events('A').at(-1)?.seq,B:events('B').at(-1)?.seq}});},
    async holdReceipt(){armHold=true;},
    async receiptEntered(){await wait(()=>held?.received===true,'controlled queue receipt reached the response gate',10000);m.receiptHeld=true;m.receiptOwner=m.active;},
    async deliverReceipt(){held?.release.resolve();held=undefined;armHold=false;m.receiptHeld=false;m.receiptOwner=undefined;await delay(0);},
    async settle(){
      await this.deliverReceipt();
      for(const gate of model.gates.values())gate.release.resolve();
      for(const tab of ['A','B'] as const){
        await switchTo(tab);
        await wait(()=>events(tab).some(e=>e.type==='turn/end'),'initial turn ended',10000);
        if(m.tabs[tab].entries.some(entry=>!entry.removed&&!users(tab).some(e=>e.data.id===entry.id))){
          const saved=m.tabs[tab].draft;page.edit('');m.tabs[tab].draft='';
          const consumed=()=>m.tabs[tab].entries.every(entry=>entry.removed||users(tab).some(e=>e.data.id===entry.id));
          // A successful turn may already be handing off to its queued turn.
          // That normal path needs no recovery button and must not be a failure.
          await wait(()=>consumed()||page.button('send').dataset.action==='resume-pending'&&!page.button('send').disabled,'natural handoff or explicit pending recovery',10000);
          if(!consumed())page.button('send').click();
          await wait(()=>m.tabs[tab].entries.every(entry=>entry.removed||users(tab).some(e=>e.data.id===entry.id)),'pending input consumed',10000);
          m.tabs[tab].draft=saved;page.edit(saved);
        }
        await wait(()=>events(tab).filter(e=>e.type==='turn/start').length===events(tab).filter(e=>e.type==='turn/end').length,'formal turns settled',10000);
        await wait(()=>page.dom.window.document.querySelectorAll('.message.user').length===users(tab).length,'user transcript converges',10000);
        const expectedReplies=events(tab).flatMap(e=>e.type==='assistant/message'?[textOf(e.data.message)]:[]).reduce((n,text)=>n+(text.match(/CONTROLLED reply:/g)?.length??0),0);
        await wait(()=>(page.element('messages').textContent?.match(/CONTROLLED reply:/g)?.length??0)===expectedReplies,'answer transcript converges',10000);
        m.tabs[tab].phase='done';await verify();
        for(const entry of m.tabs[tab].entries)assert.equal(users(tab).filter(e=>e.data.id===entry.id).length,entry.removed?0:1,'accepted input must be removed or consumed exactly once');
        if(category==='order'){
          const blocks=[...page.dom.window.document.querySelectorAll('.message.user,.message.assistant')].map(node=>({role:node.classList.contains('user')?'user':'assistant',text:node.textContent??''}));
          for(const entry of m.tabs[tab].entries.filter(entry=>!entry.removed)){
            const userIndex=blocks.findIndex(block=>block.role==='user'&&block.text===entry.text),answerIndex=blocks.findIndex(block=>block.role==='assistant'&&block.text.includes('CONTROLLED reply: '+entry.text));
            if(answerIndex>=0){count('order:matched-answer');assert.ok(userIndex>=0&&userIndex<answerIndex,'answer must appear after the user message it answers');}
          }
        }
      }
    },
    async close(error?:unknown){
      // Freeze failure facts before cleanup releases any held model/receipt.
      const failureEvents=error?(['A','B'] as const).map(tab=>({tab,sid:sids[tab],events:structuredClone(events(tab))})):undefined;
      const failureUi=error?{sessionId:page.sessionId,draft:page.input.value,queueRpcLog:[...queueRpcLog],requestPaths:[...requestPaths],
        rows:[...page.element('input-delivery').querySelectorAll<HTMLElement>('.input-pending-row')].map(row=>({id:row.dataset.itemId,text:row.textContent,
          editorValue:row.querySelector('textarea')?.value,editorHidden:row.querySelector('textarea')?.hidden,
          buttons:[...row.querySelectorAll('button')].map(button=>({label:button.getAttribute('aria-label'),disabled:button.disabled,hidden:button.hidden}))}))}:undefined;
      held?.release.resolve();for(const gate of model.gates.values())gate.release.resolve();
      const summary={id,ending,trace,failed:!!error,error:error instanceof Error?error.message:undefined};
      await writeFile(join(output,`trace-${id}.json`),JSON.stringify(summary,null,2));traceIndex.push({id,ending,failed:!!error,actions:trace.length});
      if(error)await writeFile(join(output,`events-${id}.json`),JSON.stringify(failureEvents,null,2));
      if(error)await writeFile(join(output,`ui-${id}.json`),JSON.stringify(failureUi,null,2));
      await page.close();await app.dispose();await host.fiber.dispose();await native.close();
      assert.equal(dirname(resolve(root)),resolve(output));await rm(root,{recursive:true,force:true});
    }
  };
}
type Real=Awaited<ReturnType<typeof setup>>;
type Operation='draft'|'send'|'edit'|'begin-edit'|'change-edit'|'save-edit'|'cancel-edit'|'remove'|'steer'|'steer-held'|'edit-held'|'deliver'|'switch'|'share'|'navigate'|'stop'|'release';
class Command implements fc.AsyncCommand<State,Real>{
  constructor(readonly kind:Operation,readonly value:string,readonly index:number){}
  check(m:Readonly<State>){
    const state=m.tabs[m.active],pending=state.entries.some(entry=>!entry.removed);
    if(this.kind==='deliver')return m.receiptHeld;
    if(this.kind==='switch'||this.kind==='draft'||this.kind==='share'||this.kind==='navigate')return true;
    if(this.kind==='release'||this.kind==='stop')return state.phase==='held';
    if(this.kind==='change-edit'||this.kind==='cancel-edit')return !!state.editor;
    if(this.kind==='save-edit')return !!state.editor&&state.phase!=='done'&&!!state.editor.text.trim()
      &&state.entries.find(entry=>entry.id===state.editor!.id)?.text!==state.editor.text;
    if(state.editor)return false;
    if(this.kind==='send')return state.phase==='held'&&!!state.draft.trim()&&state.entries.length<8;
    const canMutate=!m.receiptHeld||m.receiptOwner!==m.active;
    if(this.kind==='edit'||this.kind==='remove'||this.kind==='begin-edit')return state.phase!=='done'&&pending&&canMutate;
    if(this.kind==='edit-held')return state.phase!=='done'&&pending&&!m.receiptHeld;
    const hasTurn=state.entries.some(entry=>!entry.removed&&entry.kind==='next-turn');
    return state.phase==='held'&&hasTurn&&canMutate&&(this.kind!=='steer-held'||!m.receiptHeld);
  }
  async run(m:State,r:Real){
    const tab=m.active,state=m.tabs[tab],before=state.phase;
    r.attempting(this.toString()+` [${tab}:${before}]`);
    const entries=state.entries.filter(entry=>!entry.removed&&(!['steer','steer-held'].includes(this.kind)||entry.kind==='next-turn')),entry=entries[this.index%entries.length];
    const waitControl=async(label:string)=>{assert.ok(entry);await r.wait(()=>!!r.control(entry,label)&&!r.control(entry,label)!.disabled&&!r.control(entry,label)!.hidden,'queue control '+label);return r.control(entry,label)!;};
    switch(this.kind){
      case 'draft':state.draft=`DRAFT-${tab}-${++m.serial}-${this.value}`;r.page.input.focus();r.page.edit(state.draft);break;
      case 'send':await r.send(tab);break;
      case 'switch':await r.switchTo(tab==='A'?'B':'A');break;
      case 'share':r.page.toggleCurrentSharing();await r.wait(()=>!r.page.sharingPending,'sharing receipt');state.shared=r.page.currentSharing().checked;r.page.closePicker();break;
      case 'navigate':state.bodyMarker=`PRIVATE-${tab}-BODY-${++m.serial}`;r.native.navigate(tab==='A'?'tab-exploration':'exploration-B',{text:state.bodyMarker});await r.wait(()=>!r.page.sharingPending&&!r.page.input.disabled,'navigation settled');break;
      case 'deliver':await r.deliverReceipt();break;
      case 'release':r.model.gate(r.sids[tab]).release.resolve();state.phase=r.model.ending==='error'?'paused':'done';await r.wait(()=>r.events(tab).some(e=>e.type==='turn/end'),'model response terminal',10000);break;
      case 'stop':{
        await r.wait(()=>r.page.element('jump-latest').dataset.running==='true'
          &&(r.page.button('stop').hidden?!!state.draft:!r.page.button('stop').disabled),'Stop control is actionable',10000);
        if(r.page.button('stop').hidden){
          r.page.showHistory();
          await r.wait(()=>!r.page.element('history-panel').hidden&&!r.page.button('stop-current-task').hidden
            &&!r.page.button('stop-current-task').disabled,'Visible menu Stop control is actionable',10000);
          r.page.button('stop-current-task').click();
        }
        else r.page.button('stop').click();
        await r.wait(()=>r.events(tab).some(e=>e.type==='turn/end'&&e.data.reason.kind==='aborted'&&e.data.reason.reason.kind==='user'),'User Stop terminal',10000);
        await r.wait(()=>r.page.element('jump-latest').dataset.running==='false','Stop state reaches UI',10000);state.phase='paused';break;
      }
      case 'remove':(await waitControl('移除排队消息')).click();await r.wait(()=>!r.row(entry),'remove projection');entry.removed=true;break;
      case 'begin-edit':(await waitControl('编辑排队消息')).click();state.editor={id:entry.id,text:entry.text};break;
      case 'change-edit':{
        const editorState=state.editor!,item=state.entries.find(entry=>entry.id===editorState.id)!;
        const editor=r.row(item)!.querySelector<HTMLTextAreaElement>('textarea')!;editorState.text=`UNSENT-${tab}-${++m.serial}-${this.value}`;
        editor.value=editorState.text;editor.dispatchEvent(new r.page.dom.window.Event('input',{bubbles:true}));break;
      }
      case 'save-edit':{
        const editorState=state.editor!,item=state.entries.find(entry=>entry.id===editorState.id)!;
        await r.wait(()=>r.control(item,'保存修改')?.disabled===false,'retained queue editor can save');r.control(item,'保存修改')!.click();
        await r.wait(()=>r.row(item)?.querySelector('.input-pending-preview')?.textContent===editorState.text,'retained edit accepted');
        item.text=editorState.text;state.editor=undefined;break;
      }
      case 'cancel-edit':{
        const item=state.entries.find(entry=>entry.id===state.editor!.id)!;r.control(item,'取消编辑')!.click();state.editor=undefined;break;
      }
      case 'steer':(await waitControl('下一步处理这条消息')).click();await r.wait(()=>r.row(entry)?.textContent?.includes('下一步处理')===true,'steer projection');entry.kind='next-step';break;
      case 'steer-held':{
        // Empty composer Ctrl+Enter invokes the official snapshot batch; the
        // first real receipt is delayed while other tab operations continue.
        await waitControl('下一步处理这条消息');state.draft='';r.page.edit('');await r.holdReceipt();
        r.page.input.dispatchEvent(new r.page.dom.window.KeyboardEvent('keydown',{key:'Enter',ctrlKey:true,bubbles:true,cancelable:true}));await r.receiptEntered();
        for(const item of state.entries)if(!item.removed)item.kind='next-step';break;
      }
      case 'edit':case 'edit-held':{
        (await waitControl('编辑排队消息')).click();const editor=r.row(entry)!.querySelector<HTMLTextAreaElement>('textarea')!;
        const text=`EDIT-${tab}-${++m.serial}-${this.value}`;editor.value=text;editor.dispatchEvent(new r.page.dom.window.Event('input',{bubbles:true}));
        if(this.kind==='edit-held')await r.holdReceipt();r.control(entry,'保存修改')!.click();
        if(this.kind==='edit-held')await r.receiptEntered();else await r.wait(()=>r.row(entry)?.querySelector('.input-pending-preview')?.textContent===text,'edit projection');
        entry.text=text;break;
      }
    }
    r.record(this.toString()+` [${tab}:${before}]`);count(this.kind);await r.verify();
  }
  toString(){return `${this.kind}(${JSON.stringify(this.value)},${this.index})`;}
}

const values=fc.constantFrom('简短内容','line1\nline2','<img src=x onerror=alert(1)>','🙂','  whitespace  ');
const operations:Operation[]=['draft','draft','send','edit','begin-edit','change-edit','save-edit','cancel-edit','remove','steer','steer-held','edit-held','deliver','switch','switch','share','navigate','stop','release'];
const commands=fc.commands(operations.map(kind=>fc.tuple(values,fc.nat(5)).map(([value,index])=>new Command(kind,value,index))),
  {maxCommands,...cli['replay-path']?{replayPath:cli['replay-path']}:{}});
const property=fc.asyncProperty(fc.constantFrom('completed' as const,'error' as const),commands,async(ending,cmds)=>{
  const r=await setup(ending);let failure:unknown;
  try{
    if(cli.anchor){
      assert.ok(['queue-controls','editor-binding','editor-claim'].includes(cli.anchor));
      const prefix:Operation[]=cli.anchor==='queue-controls'?['switch','stop','switch','steer-held','switch','edit']
        :['begin-edit','change-edit','switch','switch',cli.anchor==='editor-claim'?'release':'save-edit'];
      for(const kind of prefix){
        const command=new Command(kind,'anchor',0);assert.ok(command.check(r.m),'reachable anchor command '+kind);await command.run(r.m,r);
        if(cli.anchor==='queue-controls'&&kind==='stop')await r.wait(()=>r.control(r.m.tabs.B.entries[0]!,'编辑排队消息')?.disabled===false,'B queue editable before A starts its batch');
      }
    }
    await fc.asyncModelRun(()=>({model:r.m,real:r}),cmds);await r.settle();
  }
  catch(error){failure=error;throw error;}
  finally{await r.close(failure);}
});
const details=await fc.check(property,{seed,numRuns:runs,...cli.path?{path:cli.path}:{},verbose:1,
  interruptAfterTimeLimit:600_000,markInterruptAsFailure:true});
const bundle=await readFile(fileURLToPath(new URL('../../browser/app.js',import.meta.url)));
const result={scope:'controlled Native/model + actual compiled UI/HTTP/official Host/Client; no real LLM or physical browser',
  category,anchor:cli.anchor,seed:details.seed,runs:details.numRuns,shrinks:details.numShrinks,interrupted:details.interrupted,failed:details.failed,
  path:details.counterexamplePath,counterexample:details.counterexample?fc.stringify(details.counterexample):undefined,
  error:details.errorInstance instanceof Error?details.errorInstance.message:undefined,
  generatedMaxCommands:maxCommands,attempts:attempt,coverage,transitions,traceIndex,
  explorerSha256:createHash('sha256').update(explorer).digest('hex'),uiBundleSha256:createHash('sha256').update(bundle).digest('hex')};
await writeFile(join(output,'result.json'),JSON.stringify(result,null,2));
console.log(JSON.stringify({output,category,failed:result.failed,runs:result.runs,shrinks:result.shrinks,path:result.path,counterexample:result.counterexample,error:result.error}));
if(details.failed)process.exitCode=1;
