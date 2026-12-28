import assert from 'node:assert/strict';
import {test} from 'node:test';
import {JSDOM} from 'jsdom';
import {createExecutionProcess} from '../src/client/execution-process.ts';
import type {ExecutionRecord} from '../src/client/execution-records.ts';

const operation: ExecutionRecord = {key:'search',turn:1,step:1,label:'搜索资料',state:'running',text:'正在搜索资料',category:'search'};
function setup() {
  const dom=new JSDOM('<body><article><div class="answer">回答</div></article></body>');
  const document=dom.window.document, view=createExecutionProcess(document), answer=document.querySelector('.answer')!;
  answer.before(view.element);
  const progress=document.createElement('p');progress.className='turn-progress';progress.setAttribute('role','status');progress.textContent='正在搜索资料…';
  return {dom,document,view,answer,progress};
}

test('the process is one noninteractive line above the answer, with no hidden record list',t=>{
  const {dom,view,answer,progress}=setup();t.after(()=>dom.window.close());
  view.update([operation],false);view.activity(progress);
  assert.equal(view.element.matches('.execution-header'),true);
  assert.equal(view.element.nextElementSibling,answer);
  assert.equal(view.element.hidden,false);
  assert.equal(view.element.querySelector('.turn-progress'),progress);
  assert.equal(view.element.querySelector('button,[aria-expanded],.execution-viewport,.execution-list,.execution-item'),null);
});

test('waiting before a tool has the same slot, and plain writing can retire it without moving text',t=>{
  const {dom,view,answer,progress}=setup();t.after(()=>dom.window.close());
  view.update([],false);view.activity(progress);
  assert.equal(view.element.hidden,false,'an active wait does not depend on a tool record arriving first');
  assert.equal(view.element.nextElementSibling,answer);
  view.activity();assert.equal(view.element.hidden,true);
  assert.equal(answer.textContent,'回答');
  view.update([],true,'completed',34000);assert.equal(view.element.hidden,true,'plain chat has no permanent execution heading');
});

test('every terminal hides the live line without a permanent duration or disclosure controls',t=>{
  const {dom,document,view,progress}=setup();t.after(()=>dom.window.close());
  for(const kind of ['completed','aborted','error']){
    view.update([operation],false);view.activity(progress);
    view.update([{...operation,state:'succeeded'}],true,kind,33957);
    assert.equal(view.element.hidden,true);
    assert.equal(view.element.querySelector('.execution-title'),null);
    assert.equal(view.element.querySelector('.execution-activity')?.hasAttribute('hidden'),true);
    assert.equal(document.querySelectorAll('[role=status]').length,1);
    assert.equal(view.element.querySelector('button,[aria-expanded],.execution-viewport'),null);
  }
});

test('updates keep the original activity node and never add a second live region',t=>{
  const {dom,document,view,progress}=setup();t.after(()=>dom.window.close());
  view.update([operation],false);view.activity(progress);
  for(const state of ['approval','running','succeeded'] as const){
    view.update([{...operation,state}],false);view.activity(progress);
    assert.equal(view.element.querySelector('[role=status]'),progress);
    assert.equal(document.querySelectorAll('[role=status]').length,1);
    assert.equal(view.element.childElementCount,1);
  }
});

test('an explicit new preparation can use a settled slot without changing its terminal duration',t=>{
  const {dom,view,progress}=setup();t.after(()=>dom.window.close());
  view.update([{...operation,state:'succeeded'}],true,'completed',33000);
  progress.textContent='正在准备重新回答…';view.activity(progress);
  assert.equal(view.element.hidden,false);
  assert.equal(view.element.querySelector('.execution-activity')?.hasAttribute('hidden'),false);
  assert.equal(view.element.querySelector('.execution-title'),null);
  view.activity();
  assert.equal(view.element.querySelector('.execution-title'),null);
  assert.equal(view.element.hidden,true);
});
