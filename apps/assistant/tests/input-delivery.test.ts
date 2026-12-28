import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';
import {setImmediate as nextTask} from 'node:timers/promises';
import type { SessionBinding } from '@deepseek-ai/dsh-api-session-controller/client';
import { createInputDelivery } from '../src/client/input-delivery.ts';
import {continuationPrompt,continuationLabel} from '../src/continuation.ts';

test('continuation commands distinguish pending input from resuming an ended task without inventing a user stop',()=>{
  const stopped=continuationPrompt('pending','user-stop');
  assert.equal(continuationLabel(stopped),'继续处理待处理消息');
  assert.equal(continuationLabel('我想引用下面的指令：'+stopped),undefined);
  assert.equal(continuationLabel(stopped+'这也是我自己输入的内容'),undefined);
  assert.match(stopped,/上一轮已由我停止/);assert.match(stopped,/本次只处理这些消息，不自动续做上一轮未完成的任务/);
  assert.match(stopped,/新消息需要的新操作可以正常执行/);assert.match(stopped,/结果未知时先核实/);
  assert.match(continuationPrompt('pending','error'),/上一轮因错误结束/);
  for(const cause of ['error','ended'] as const)assert.doesNotMatch(continuationPrompt('pending',cause),/由我停止|已回滚|未执行/);
  const task=continuationPrompt('task','user-stop'),legacyTask='继续刚才未完成的任务，请先核对当前状态再继续。';
  assert.equal(task,'继续刚才未完成的任务。');
  for(const command of [task,legacyTask]){
    assert.equal(continuationLabel(command),'继续任务');
    assert.equal(continuationLabel('我想引用下面的指令：'+command),undefined);
    assert.equal(continuationLabel(command+'这也是我自己输入的内容'),undefined);
  }
});

function queueBinding(sid:string,initial:unknown,mutate:()=>Promise<unknown>=async()=>({ok:true,value:{accepted:true}})){
  let snapshot=initial,refresh=()=>{};
  const owner={sessionId:sid,session:{getSnapshot:()=>({pendingSubmissions:[]}),
    projections:{faceOf:()=>({getSnapshot:()=>snapshot,subscribe(fn:()=>void){refresh=fn;return()=>{};}})},updateQueue:mutate}} as unknown as SessionBinding;
  return {owner,set(value:unknown){snapshot=value;refresh();}};
}
const inboxRows=(id:string,text:string)=>({'next-step':[],'next-turn':[{id,source:{kind:'user'},content:[{type:'text',text}]}]});

test('only an active accepted local steering occurrence skips the dock, and Stop restores the real Inbox',()=>{
  const dom=new JSDOM();let refresh=()=>{};
  const row=(id:string)=>({id,source:{kind:'user',rpcId:id},content:[{type:'text',text:id}]} );
  let inbox={'next-step':[] as ReturnType<typeof row>[],'next-turn':[] as ReturnType<typeof row>[]};
  let echoes=[{requestId:'guide',placement:'steering'}];
  const owner={sessionId:'guide-owner',session:{getSnapshot:()=>({pendingSubmissions:echoes}),projections:{faceOf:()=>({getSnapshot:()=>inbox,subscribe(fn:()=>void){refresh=fn;return()=>{};}})}}}as unknown as SessionBinding;
  const view=createInputDelivery(dom.window.document,()=>{});view.bind(owner);view.update({running:true,hasDraft:false,enabled:true});
  inbox={'next-step':[row('guide'),row('external')],'next-turn':[row('queued')]};refresh();
  const entry=(id:string)=>view.element.querySelector(`[data-item-id="${id}"]`);
  assert.equal(entry('guide'),null);assert.ok(entry('external'));assert.ok(entry('queued'));
  view.update({running:false,paused:true,hasDraft:false,enabled:true});
  assert.ok(entry('guide'));assert.match(entry('guide')!.textContent!,/等待继续/);
  view.update({running:true,paused:false,hasDraft:false,enabled:true});assert.equal(entry('guide'),null);
  echoes=[];view.update({running:true,hasDraft:false,enabled:true});assert.ok(entry('guide'),'without an accepted local echo the official row remains inspectable');
  assert.equal(inbox['next-step'].length,2,'presentation does not remove or consume accepted input');
  view.dispose();dom.window.close();
});

test('an active editor keeps its real item when its local steering occurrence is hidden for ordinary display',()=>{
  const dom=new JSDOM();let refresh=()=>{},echoes:unknown[]=[];
  const item={id:'guide-edit',source:{kind:'user',rpcId:'guide-rpc'},content:[{type:'text',text:'original guide'}]};
  let inbox={'next-step':[] as typeof item[],'next-turn':[item]};
  const owner={sessionId:'guide-editor',session:{getSnapshot:()=>({pendingSubmissions:echoes}),projections:{faceOf:()=>({getSnapshot:()=>inbox,subscribe(fn:()=>void){refresh=fn;return()=>{};}})}}}as unknown as SessionBinding;
  const view=createInputDelivery(dom.window.document,()=>{});dom.window.document.body.append(view.element);view.bind(owner);view.update({running:true,hasDraft:false,enabled:true});
  view.element.querySelector<HTMLButtonElement>('[aria-label="编辑排队消息"]')!.click();
  const editor=view.element.querySelector<HTMLTextAreaElement>('textarea')!;editor.value='unsent edit';editor.dispatchEvent(new dom.window.Event('input'));editor.setSelectionRange(2,5);
  echoes=[{requestId:'guide-rpc',placement:'steering'}];inbox={'next-step':[item],'next-turn':[]};refresh();
  assert.equal(view.element.querySelector('textarea'),editor);assert.equal(editor.value,'unsent edit');assert.equal(editor.hidden,false);
  assert.equal(editor.selectionStart,2);assert.equal(editor.selectionEnd,5);
  assert.doesNotMatch(view.element.textContent!,/原消息已开始处理/);
  assert.equal(view.element.querySelector<HTMLButtonElement>('[aria-label="保存修改"]')!.disabled,false);
  view.dispose();dom.window.close();
});

test('batch queue locks stay with their session across switches and independent completions',async()=>{
  const dom=new JSDOM(),aReply=Promise.withResolvers<unknown>(),bReply=Promise.withResolvers<unknown>();let aCalls=0,bCalls=0;
  const a=queueBinding('A',inboxRows('a','pending A'),async()=>{aCalls++;return aReply.promise;}),b=queueBinding('B',inboxRows('b','pending B'),async()=>{bCalls++;return bReply.promise;});
  const view=createInputDelivery(dom.window.document,()=>{}),update=()=>view.update({running:true,hasDraft:false,enabled:true});
  view.bind(a.owner);update();const aBatch=view.steerQueued();assert.equal(aCalls,1);
  view.bind(b.owner);update();const edit=()=>view.element.querySelector<HTMLButtonElement>('[aria-label="编辑排队消息"]')!;
  assert.equal(edit().disabled,false,'A cannot block the independent B queue');const bBatch=view.steerQueued();assert.equal(bCalls,1);
  aReply.resolve({ok:true,value:{accepted:true}});await aBatch;assert.equal(edit().disabled,true,'A completion cannot unlock the still-pending B batch');
  bReply.resolve({ok:true,value:{accepted:true}});await bBatch;assert.equal(edit().disabled,false);
  view.dispose();dom.window.close();
});

test('an unsent editor survives a new binding with unknown Inbox followed by a formal claim',()=>{
  const dom=new JSDOM(),a=queueBinding('A',inboxRows('a','original')),b=queueBinding('B',inboxRows('b','other')),a2=queueBinding('A',undefined);
  const view=createInputDelivery(dom.window.document,()=>{});dom.window.document.body.append(view.element);
  const update=()=>view.update({running:true,hasDraft:false,enabled:true});view.bind(a.owner);update();
  view.element.querySelector<HTMLButtonElement>('[aria-label="编辑排队消息"]')!.click();
  const editor=view.element.querySelector<HTMLTextAreaElement>('textarea')!;editor.value='unsent edit';editor.dispatchEvent(new dom.window.Event('input'));
  view.bind(b.owner);update();view.bind(a2.owner);update();
  assert.equal(view.element.querySelector('textarea'),editor);assert.equal(editor.value,'unsent edit');
  assert.equal(view.element.querySelector<HTMLButtonElement>('[aria-label="保存修改"]')!.disabled,true,'unknown Inbox does not authorize editing');
  a2.set(inboxRows('a','original'));assert.equal(view.element.querySelector<HTMLButtonElement>('[aria-label="保存修改"]')!.disabled,false);
  a2.set({'next-step':[],'next-turn':[]});
  assert.equal(view.element.querySelector('textarea'),editor);assert.equal(editor.hidden,false);assert.equal(editor.value,'unsent edit');
  assert.match(view.element.textContent!,/修改未发送/);assert.equal(view.element.querySelector<HTMLButtonElement>('[aria-label="保存修改"]')!.disabled,true);
  view.dispose();dom.window.close();
});

test('same-session rebind keeps an old edit receipt local and uses the current binding for the next mutation',async()=>{
  const dom=new JSDOM(),reply=Promise.withResolvers<unknown>();let oldCalls=0,newCalls=0;
  const a=queueBinding('A',inboxRows('a','original'),async()=>{oldCalls++;return reply.promise;}),b=queueBinding('B',inboxRows('b','other'));
  const a2=queueBinding('A',undefined,async()=>{newCalls++;a2.set(inboxRows('a','second edit'));return {ok:true,value:{accepted:true}};});
  const view=createInputDelivery(dom.window.document,()=>{});dom.window.document.body.append(view.element);
  const update=()=>view.update({running:true,hasDraft:false,enabled:true});
  const edit=(text:string)=>{view.element.querySelector<HTMLButtonElement>('[aria-label="编辑排队消息"]')!.click();const editor=view.element.querySelector<HTMLTextAreaElement>('textarea')!;
    editor.value=text;editor.dispatchEvent(new dom.window.Event('input'));view.element.querySelector<HTMLButtonElement>('[aria-label="保存修改"]')!.click();};
  view.bind(a.owner);update();edit('first edit');assert.equal(oldCalls,1);
  view.bind(b.owner);update();view.bind(a2.owner);update();reply.resolve({ok:true,value:{accepted:true}});await nextTask();
  assert.equal(view.element.querySelector<HTMLTextAreaElement>('textarea')!.value,'first edit');
  assert.equal(view.element.querySelector<HTMLTextAreaElement>('textarea')!.hidden,false,'an unknown new seed cannot settle an acknowledged edit');
  assert.equal(newCalls,0,'rebinding must not replay the in-flight mutation');
  a2.set(inboxRows('a','first edit'));assert.equal(view.element.querySelector<HTMLTextAreaElement>('textarea')!.hidden,true);
  edit('second edit');await nextTask();assert.equal(newCalls,1);assert.equal(oldCalls,1);assert.match(view.element.textContent!,/second edit/);
  view.dispose();dom.window.close();
});

for(const outcome of ['not-found','transport'] as const)test(`old queue ${outcome} receipt cannot overwrite a different session or resend an edit`,async()=>{
  const dom=new JSDOM(),reply=Promise.withResolvers<unknown>();let calls=0;
  const a=queueBinding('A',inboxRows('a','original'),async()=>{calls++;return reply.promise;}),b=queueBinding('B',inboxRows('b','other'));
  const view=createInputDelivery(dom.window.document,()=>{});view.bind(a.owner);view.update({running:true,hasDraft:false,enabled:true});
  view.element.querySelector<HTMLButtonElement>('[aria-label="编辑排队消息"]')!.click();const editor=view.element.querySelector<HTMLTextAreaElement>('textarea')!;
  editor.value='unsent replacement';editor.dispatchEvent(new dom.window.Event('input'));view.element.querySelector<HTMLButtonElement>('[aria-label="保存修改"]')!.click();
  view.bind(b.owner);view.update({running:false,paused:true,hasDraft:false,enabled:true});
  if(outcome==='transport')reply.reject(new Error('controlled carrier loss'));else reply.resolve({ok:false,error:{code:'session/queue-item-not-found'}});
  await nextTask();assert.match(view.element.textContent!,/other/);assert.doesNotMatch(view.element.textContent!,/unsent replacement|未能确认|修改未发送/);assert.equal(calls,1);
  const a2=queueBinding('A',{'next-step':[],'next-turn':[]});view.bind(a2.owner);view.update({running:false,paused:true,hasDraft:false,enabled:true});
  assert.equal(view.element.querySelector<HTMLTextAreaElement>('textarea')!.value,'unsent replacement');assert.equal(calls,1);
  view.dispose();dom.window.close();
});

test('input delivery is idle by default and old Inbox callbacks cannot populate a different conversation', () => {
  const dom = new JSDOM(); let changed = 0;
  const view = createInputDelivery(dom.window.document, () => ++changed);
  const face = (sessionId: string) => {
    let value: unknown = {}, listener = () => {}, removed = 0;
    return { binding: { sessionId, session: { getSnapshot: () => ({ pendingSubmissions: [] }), projections: { faceOf: () => ({ getSnapshot: () => ({'next-step':[],'next-turn':[],...value as Record<string,unknown>}),
      subscribe(next: () => void) { listener = next; return () => ++removed; } }) } } } as unknown as SessionBinding,
      set(next: unknown) { value = next; listener(); }, get removed() { return removed; } };
  };
  const a = face('A'), b = face('B');
  view.bind(a.binding); assert.equal(view.element.hidden, true); assert.equal(view.mode(), 'queue');
  const bound = changed;
  view.update({ running: true, hasDraft: true, enabled: true });
  assert.equal(view.mode(), 'steer');
  view.update({ running: true, hasDraft: true, enabled: true, queueOnly: true }); assert.equal(view.mode(), 'queue');
  view.update({ running: true, hasDraft: true, enabled: true }); assert.equal(view.mode(), 'steer');
  assert.equal(changed, bound);assert.equal(view.element.hidden,true,'drafts do not produce a queue dock');
  const row = (text: string) => ({ source: { kind: 'user' }, content: [{ type: 'text', text }] });
  const beforeInbox = changed;
  a.set({ 'next-step': [row('<img src=x onerror=alert(1)>')], 'next-turn': [] });
  assert.equal(changed, beforeInbox + 1, 'Inbox-only notifications refresh the owning controls');
  assert.equal(view.element.querySelector('img'), null); assert.match(view.element.textContent!, /<img/);
  view.bind(b.binding); assert.equal(a.removed, 1); assert.equal(view.element.hidden, true);
  const switched = changed;
  a.set({ 'next-turn': [row('stale A input')] }); assert.doesNotMatch(view.element.textContent!, /stale A/);
  assert.equal(changed, switched, 'a late old Inbox callback cannot refresh another conversation');
  view.update({ running: true, hasDraft: false, enabled: true });
  assert.equal(view.mode(), 'steer'); assert.equal(view.element.hidden, true);
  b.set({ 'next-turn': [row('B waiting'), { source: { kind: 'system' }, content: [{ type: 'text', text: 'internal material' }] }] });
  assert.equal(view.element.hidden, false); assert.match(view.element.textContent!, /B waiting/);
  assert.doesNotMatch(view.element.textContent!, /internal material/);
  view.dispose(); assert.equal(b.removed, 1); dom.window.close();
});

test('a delayed queue edit receipt stays with its original binding after a tab switch',async()=>{
  const dom=new JSDOM(),response=Promise.withResolvers<{ok:true;value:{accepted:true}}>(),calls:string[]=[];
  const face=(sid:string)=>{let rows:unknown[]=[{id:'row-'+sid,source:{kind:'user'},content:[{type:'text',text:'pending '+sid}]}],listener=()=>{};
    const owner={sessionId:sid,session:{getSnapshot:()=>({pendingSubmissions:[]}),projections:{faceOf:()=>({getSnapshot:()=>({'next-step':[],'next-turn':rows}),subscribe(fn:()=>void){listener=fn;return()=>{};}})},
      updateQueue:async()=>{calls.push(sid);return response.promise;}}} as unknown as SessionBinding;
    return {owner,set(text:string){rows=[{id:'row-'+sid,source:{kind:'user'},content:[{type:'text',text}]}];listener();}};};
  const a=face('A'),b=face('B'),view=createInputDelivery(dom.window.document,()=>{});dom.window.document.body.append(view.element);
  view.bind(a.owner);view.update({running:true,hasDraft:false,enabled:true});
  view.element.querySelector<HTMLButtonElement>('[aria-label="编辑排队消息"]')!.click();
  const editor=view.element.querySelector<HTMLTextAreaElement>('.input-pending-editor')!;editor.value='edited A';editor.dispatchEvent(new dom.window.Event('input'));
  view.element.querySelector<HTMLButtonElement>('[aria-label="保存修改"]')!.click();assert.deepEqual(calls,['A']);
  view.bind(b.owner);view.update({running:true,hasDraft:false,enabled:true});
  a.set('edited A');response.resolve({ok:true,value:{accepted:true}});await nextTask();
  assert.match(view.element.textContent!,/pending B/);assert.doesNotMatch(view.element.textContent!,/edited A|未能确认/);
  view.bind(a.owner);view.update({running:true,hasDraft:false,enabled:true});assert.match(view.element.textContent!,/edited A/);
  assert.equal(view.element.querySelector<HTMLTextAreaElement>('.input-pending-editor')!.hidden,true);
  view.dispose();dom.window.close();
});

test('a successful edit receipt after Host claim cannot leave a permanently syncing queue row',async()=>{
  const dom=new JSDOM(),reply=Promise.withResolvers<{ok:true;value:{accepted:true}}>();let rows:unknown[]=[{id:'edited-row',source:{kind:'user'},content:[{type:'text',text:'original'}]}],refresh=()=>{};
  const owner={sessionId:'race-owner',session:{getSnapshot:()=>({pendingSubmissions:[]}),projections:{faceOf:()=>({getSnapshot:()=>({'next-step':[],'next-turn':rows}),subscribe(fn:()=>void){refresh=fn;return()=>{};}})},updateQueue:()=>reply.promise}} as unknown as SessionBinding;
  const view=createInputDelivery(dom.window.document,()=>{});dom.window.document.body.append(view.element);view.bind(owner);view.update({running:true,hasDraft:false,enabled:true});
  view.element.querySelector<HTMLButtonElement>('[aria-label="编辑排队消息"]')!.click();const editor=view.element.querySelector<HTMLTextAreaElement>('.input-pending-editor')!;
  editor.value='saved replacement';editor.dispatchEvent(new dom.window.Event('input'));view.element.querySelector<HTMLButtonElement>('[aria-label="保存修改"]')!.click();
  rows=[];refresh();reply.resolve({ok:true,value:{accepted:true}});await Promise.resolve();await Promise.resolve();
  assert.equal(view.element.hidden,true);assert.equal(view.element.querySelector('.input-pending-row'),null);
  view.dispose();dom.window.close();
});

test('steering a queued snapshot continues past an occurrence already claimed by the Host',async()=>{
  const dom=new JSDOM(),calls:string[]=[];
  const rows=['first','second'].map(id=>({id,source:{kind:'user'},content:[{type:'text',text:id}]}));
  const owner={sessionId:'fifo-owner',session:{getSnapshot:()=>({pendingSubmissions:[]}),projections:{faceOf:()=>({getSnapshot:()=>({'next-step':[],'next-turn':rows}),subscribe:()=>()=>{}})},
    async updateQueue(id:string){calls.push(id);return id==='first'?{ok:false,error:{code:'session/queue-item-not-found'}}:{ok:true,value:{accepted:true}};}}} as unknown as SessionBinding;
  const view=createInputDelivery(dom.window.document,()=>{});view.bind(owner);view.update({running:true,hasDraft:false,enabled:true});await view.steerQueued();
  assert.deepEqual(calls,['first','second']);view.dispose();dom.window.close();
});

test('claiming an earlier queued item preserves focus and selection in the next item editor',()=>{
  const dom=new JSDOM();let rows=['first','second'].map(id=>({id,source:{kind:'user'},content:[{type:'text',text:id}]})),refresh=()=>{};
  const owner={sessionId:'focus-owner',session:{getSnapshot:()=>({pendingSubmissions:[]}),projections:{faceOf:()=>({getSnapshot:()=>({'next-step':[],'next-turn':rows}),subscribe(fn:()=>void){refresh=fn;return()=>{};}})}}} as unknown as SessionBinding;
  const view=createInputDelivery(dom.window.document,()=>{});dom.window.document.body.append(view.element);view.bind(owner);view.update({running:true,hasDraft:false,enabled:true});
  const second=view.element.querySelector<HTMLElement>('[data-item-id="second"]')!;second.querySelector<HTMLButtonElement>('button[aria-label="编辑排队消息"]')!.click();
  const editor=second.querySelector<HTMLTextAreaElement>('.input-pending-editor')!;editor.value='keep this edit';editor.dispatchEvent(new dom.window.Event('input'));editor.setSelectionRange(2,7);
  assert.equal(dom.window.document.activeElement,editor);rows=rows.slice(1);refresh();
  assert.equal(dom.window.document.activeElement,editor);assert.equal(editor.selectionStart,2);assert.equal(editor.selectionEnd,7);
  view.dispose();dom.window.close();
});
