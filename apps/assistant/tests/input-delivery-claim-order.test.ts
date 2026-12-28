import assert from 'node:assert/strict';
import {test} from 'node:test';
import {JSDOM} from 'jsdom';
import type {SessionBinding} from '@deepseek-ai/dsh-api-session-controller/client';
import type {SessionEvent} from '@deepseek-ai/dsh-session/types';
import {createInputDelivery} from '../src/client/input-delivery.ts';

const message={id:'guide',role:'user',source:{kind:'user',rpcId:'guide-rpc'},content:[{type:'text',text:'改成一句话'}]};
const event=(seq:number,type:string,data:unknown)=>({seq,type,data,time:1})as SessionEvent;
const start=event(1,'turn/start',{turn:1});
const insert=event(9,'agent/inbox/spliced',{target:'next-step',start:0,inserted:[message]});
const claim=event(12,'agent/inbox/spliced',{target:'next-step',start:0,removedCount:1,inserted:[]});

function fixture(options:{seq?:number;hasMore?:boolean;events?:readonly SessionEvent[];rpcId?:string;id?:string}={}){
  const dom=new JSDOM();let refresh=()=>{};
  let events=options.events??[start,insert,claim];
  const item={...message,id:options.id??message.id,source:{...message.source,rpcId:options.rpcId??message.source.rpcId}};
  const inbox={'next-step':[item],'next-turn':[]};
  const owner={sessionId:'claim-order',eventSource:{getSnapshot:()=>({hasMore:options.hasMore??false,entries:events.map(event=>({event}))})},
    session:{getSnapshot:()=>({pendingSubmissions:[{requestId:message.source.rpcId,placement:'steering'}]}),
      projections:{seqOf:()=>options.seq,faceOf:()=>({getSnapshot:()=>inbox,subscribe(fn:()=>void){refresh=fn;return()=>{};}})}}}as unknown as SessionBinding;
  const view=createInputDelivery(dom.window.document,()=>{});view.bind(owner);
  view.update({running:false,paused:false,hasDraft:false,enabled:true});
  return {dom,view,inbox,owner,setEvents(next:readonly SessionEvent[]){events=next;refresh();},dispose(){view.dispose();dom.window.close();}};
}

for(const[name,options,hidden]of [
  ['formal claim leads stale Inbox while running has changed to false',{seq:9},true],
  ['equal Inbox watermark is authoritative',{seq:12},false],
  ['newer Inbox watermark is authoritative',{seq:14},false],
  ['unknown Inbox watermark cannot prove staleness',{},false],
  ['truncated event prefix cannot safely replay splice indices',{seq:9,hasMore:true},false],
  ['missing insertion cannot prove which item was claimed',{seq:9,events:[start,claim]},false],
  ['different request identity remains visible',{seq:9,rpcId:'other-rpc'},false],
  ['different item identity remains visible',{seq:9,id:'other-item'},false],
  ['same item returned to Inbox is not a claim tombstone',{seq:9,events:[start,insert,claim,event(14,'agent/inbox/spliced',{target:'next-step',start:0,inserted:[message]})]},false],
  ['canceled input is not a delivered claim',{seq:9,events:[start,insert,event(12,'agent/inbox/spliced',{target:'next-step',start:0,removedCount:1,inserted:[],outcome:'canceled'})]},false],
]as const)test(`pending input presentation: ${name}`,t=>{
  const f=fixture(options);t.after(()=>f.dispose());
  assert.equal(f.view.element.hidden,hidden);
  assert.equal(f.inbox['next-step'].length,1,'presentation must not mutate the official pending input');
});

test('Stop still exposes a genuinely pending guide, with no matching formal claim',t=>{
  const f=fixture({seq:9,events:[start,insert]});t.after(()=>f.dispose());
  f.view.update({running:false,paused:true,hasDraft:false,enabled:true});
  assert.equal(f.view.element.hidden,false);assert.match(f.view.element.textContent!,/等待继续/);
});

test('a formally claimed row preserves an unsent edit but disables queue mutations',t=>{
  const f=fixture({seq:9,events:[start,insert]});t.after(()=>f.dispose());
  f.view.element.querySelector<HTMLButtonElement>('[aria-label="编辑排队消息"]')!.click();
  const editor=f.view.element.querySelector<HTMLTextAreaElement>('textarea')!;
  editor.value='未发送的修改';editor.dispatchEvent(new f.dom.window.Event('input'));editor.setSelectionRange(2,4);
  f.setEvents([start,insert,claim]);
  assert.equal(f.view.element.querySelector('textarea'),editor);assert.equal(editor.value,'未发送的修改');
  assert.equal(editor.selectionStart,2);assert.equal(editor.selectionEnd,4);
  assert.match(f.view.element.textContent!,/原消息已开始处理/);
  assert.equal(f.view.element.querySelector<HTMLButtonElement>('[aria-label="保存修改"]')!.disabled,true);
});
