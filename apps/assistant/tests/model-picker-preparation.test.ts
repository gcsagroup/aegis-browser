import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {setImmediate as tick} from 'node:timers/promises';
import {JSDOM} from 'jsdom';
import type {ISessions, SessionBinding} from '@deepseek-ai/dsh-api-session-controller/client';
import {createModelPicker} from '../src/client/model-picker.ts';

// Controlled public Client faces only; real Host/Client scenarios are separate.
async function setup(t: TestContext) {
  const dom = new JSDOM('<button id="model"><span></span></button><div id="panel" hidden></div>');
  const current = {provider:'p',model:'m',reasoningEffort:'low'};
  let selection = current, running = false, echoes: unknown[] = [], alternative = true;
  let inbox: unknown = {'next-step':[],'next-turn':[]};
  let saves = 0;
  const listeners = new Set<() => void>();
  const face = (getSnapshot: () => unknown) => ({getSnapshot,subscribe(callback: () => void) {listeners.add(callback);return () => listeners.delete(callback);}});
  const faces = {modelSelection:face(() => ({next:selection})),inbox:face(() => inbox)};
  const owner = {sessionId:'session-controlled',session:{getSnapshot:() => ({running,pendingSubmissions:echoes}),projections:{faceOf:(key: keyof typeof faces) => faces[key]}},ctx:{remote: { models: {
    catalog:async () => ({ok:true,value:{groups:[{id:'p',name:'Provider',models:[{id:'m',name:'Model',reasoning:{efforts:['low','high'].map(id => ({id,name:id}))}},...alternative?[{id:'n',name:'Alternative'}]:[]]}],default:current,failures:[]}}),
  }, session: {
    selectModel:async (request: typeof current) => {++saves;selection={provider:request.provider,model:request.model,reasoningEffort:request.reasoningEffort};for(const listener of [...listeners])listener();return {ok:true,value:{selected:selection}};},
  }}}} as unknown as SessionBinding;
  const sessions = {retain:() => ({ready:Promise.resolve(owner),release(){}})} as unknown as ISessions;
  const picker = createModelPicker({catalog: () => owner.ctx.remote.models.catalog(), button:dom.window.document.getElementById('model') as HTMLButtonElement,panel:dom.window.document.getElementById('panel')!,sessions,busy:() => false,available:() => true,changed(){},opened(){}});
  picker.bind(owner);await tick();
  const stage = () => {dom.window.document.getElementById('model')!.click();dom.window.document.querySelector<HTMLButtonElement>('[data-effort="high"]')!.click();};
  t.after(() => {picker.dispose();dom.window.close();});
  return {dom,picker,owner,stage,saves:() => saves,current:() => selection,removeAlternative(){alternative=false;dom.window.document.getElementById('model')!.click();},blocked() {echoes=[{requestId:'unretired-echo'}];},empty() {echoes=[];inbox={'next-step':[],'next-turn':[]};},pending() {echoes=[];inbox={'next-step':[],'next-turn':[{id:'accepted',source:{kind:'user',rpcId:'queued'}}]};},run() {running=true;},idle() {running=false;}};
}

test('a removed next-send model blocks a new send but not explicit continuation of the valid current task',async t=>{
  const f=await setup(t),document=f.dom.window.document;f.run();document.getElementById('model')!.click();document.getElementById('model-select')!.click();
  document.querySelector<HTMLButtonElement>('[data-model-key="p/n"]')!.click();assert.match(document.getElementById('model')!.textContent!,/Alternative/);
  await tick(); // Finish the directory read started by opening the old menu.
  f.removeAlternative();await tick();assert.equal(document.querySelector('[data-model-key="p/n"]'),null,'the reopened directory has actually removed the alternative');assert.equal(f.picker.ready(),false,'a new send cannot silently ignore the selected next model');assert.equal(f.picker.ready('current'),true);assert.equal(f.saves(),0);
  f.idle();f.picker.update();assert.equal(f.picker.ready(),false,'independent send cannot silently fall back from the removed choice');assert.equal(f.picker.selection()?.model,'m');
  assert.equal(f.picker.ready('current'),true,'continuing the stopped existing task does not consume or validate a next-task choice');
});

test('an unretired echo blocks effort preparation instead of silently selecting the old tier', async t => {
  const f = await setup(t);f.stage();f.blocked();
  assert.equal(f.picker.selectionReady(f.owner),false);assert.equal(f.picker.ready(),false);
  await assert.rejects(f.picker.applySelection(f.owner),{code:'REASONING_NOT_APPLIED'});
  assert.equal(f.saves(),0);assert.equal(f.current().reasoningEffort,'low');
  f.empty();assert.equal(f.picker.selectionReady(f.owner),true);
  await f.picker.applySelection(f.owner);assert.equal(f.saves(),1);assert.equal(f.current().reasoningEffort,'high');
});

test('a handoff acknowledged before its model projection retires only when the matching formal choice arrives',async t=>{
  const f=await setup(t);f.stage();const captured=f.picker.captureSelection(f.owner)!;assert.equal(captured.reasoningEffort,'high');
  f.picker.confirmedSelection(f.owner,captured);assert.equal(f.picker.captureSelection(f.owner),captured,'an Inbox receipt alone is not model confirmation');
  const result=await f.owner.ctx.remote.session.selectModel({sessionId:f.owner.sessionId,...captured});assert.equal(result.ok,true);
  assert.equal(f.picker.captureSelection(f.owner),undefined,'the later official projection retires the identical pending preference');
});

test('preparing a captured choice cannot apply a later slider edit to the same message',async t=>{
  const f=await setup(t);f.stage();const captured=f.picker.captureSelection(f.owner)!;
  f.dom.window.document.querySelector<HTMLButtonElement>('[data-effort=low]')!.click();
  await f.picker.applySelection(f.owner,captured);assert.equal(f.current().reasoningEffort,'high');assert.equal(f.saves(),1);
});

test('known pending work and an active turn preserve the draft for a later idle task', async t => {
  const f = await setup(t);f.stage();f.pending();
  assert.equal(f.picker.selectionReady(f.owner),true);await f.picker.applySelection(f.owner);assert.equal(f.saves(),0);
  f.empty();f.run();await f.picker.applySelection(f.owner);assert.equal(f.saves(),0);
  f.idle();await f.picker.applySelection(f.owner);assert.equal(f.saves(),1);assert.equal(f.current().reasoningEffort,'high');
});

test('window blur cancels an unfinished range gesture and late events cannot stage it after reopening', async t => {
  const f = await setup(t), document = f.dom.window.document;
  document.getElementById('model')!.click();
  const old = document.querySelector<HTMLInputElement>('#reasoning-range')!, oldTick = document.querySelector<HTMLButtonElement>('[data-effort=high]')!;
  const pointer = (type: string) => {const event = new f.dom.window.MouseEvent(type,{bubbles:true});Object.defineProperty(event,'pointerId',{value:1});old.dispatchEvent(event);};
  pointer('pointerdown'); old.value = '0.9'; old.dispatchEvent(new f.dom.window.Event('input',{bubbles:true}));
  f.dom.window.dispatchEvent(new f.dom.window.Event('blur')); assert.equal(document.getElementById('panel')!.hidden,true);
  pointer('pointerup'); old.dispatchEvent(new f.dom.window.Event('change',{bubbles:true})); oldTick.click();
  await f.picker.applySelection(f.owner); assert.equal(f.saves(),0); assert.equal(f.current().reasoningEffort,'low');
  document.getElementById('model')!.click();
  assert.notEqual(document.querySelector('#reasoning-range'),old); pointer('pointerup'); oldTick.click();
  await f.picker.applySelection(f.owner); assert.equal(f.saves(),0);
  document.querySelector<HTMLButtonElement>('[data-effort=high]')!.click(); await f.picker.applySelection(f.owner);
  assert.equal(f.saves(),1); assert.equal(f.current().reasoningEffort,'high');
});

test('the model-list back button retains keyboard focus through ordinary renders', async t => {
  const f = await setup(t), document = f.dom.window.document;
  Object.defineProperty(document,'hasFocus',{value:() => true});
  document.getElementById('model')!.click(); document.getElementById('model-select')!.click();
  const back = document.getElementById('model-back')!; assert.equal(back.hidden,false); back.focus();
  f.picker.update(); assert.equal(document.activeElement,back); assert.equal(f.saves(),0);
  back.click(); assert.equal(document.activeElement?.id,'reasoning-range');
});
