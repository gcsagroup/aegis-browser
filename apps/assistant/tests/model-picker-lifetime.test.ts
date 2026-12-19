import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';
import type { ISessions, SessionBinding } from '@deepseek-ai/dsh-api-session-controller/client';
import { createModelPicker } from '../src/client/model-picker.ts';

test('disposing after ready is resolved but before its continuation prevents submission and leaked listeners', async () => {
  // Focused scheduling seam, not an official Host/Client or browser acceptance.
  const dom = new JSDOM('<button id="model-toggle"><span></span></button><div id="model-picker" hidden></div><input id="input">');
  const listeners = new Set<() => void>(); let submissions = 0, released = 0;
  const selection = { provider: 'test', model: 'old' };
  const face = { getSnapshot: () => ({ next: selection, lastUsed: selection }), subscribe(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn); }; } };
  const binding = { sessionId: 'A', session: { getSnapshot:()=>({running:false,pendingSubmissions:[]}),projections: { faceOf: (key:string) => key==='inbox'?{getSnapshot:()=>({'next-step':[],'next-turn':[]})}:face } }, ctx: { remote: { models: {
    catalog: async () => ({ ok: true, value: { default: selection, routableProviders: ['test'], failures: [], groups: [{ id: 'test', name: 'test', models: [{ id: 'old', name: '旧模型' }, { id: 'new', name: '新模型' }] }] } }),
  }, session: {
    selectModel: async () => { ++submissions; return { ok: true, value: { selected: { provider: 'test', model: 'new' } } }; },
  } } } } as unknown as SessionBinding;
  const sessions = { retain: () => ({ ready: Promise.resolve(binding), release() { ++released; } }) } as unknown as ISessions;
  const button = dom.window.document.getElementById('model-toggle') as HTMLButtonElement;
  const panel = dom.window.document.getElementById('model-picker')!;
  const picker = createModelPicker({catalog: () => binding.ctx.remote.models.catalog(),  button, panel, sessions, busy: () => false, available: () => true, changed() {}, opened() {} });
  try {
    picker.bind(binding); await Promise.resolve(); await Promise.resolve(); button.click();
    const choice = panel.querySelector<HTMLButtonElement>('[data-model-key="test/new"]'); assert.ok(choice); choice.click();
    assert.equal(submissions,0,'selecting only stages the next request');const pending=picker.applySelection(binding);
    picker.dispose(); await assert.rejects(pending);await Promise.resolve(); await Promise.resolve();
    assert.equal(submissions, 0); assert.equal(released, 1); assert.equal(listeners.size, 0);
  } finally { picker.dispose(); dom.window.close(); }
});

test('空模型名显示明确配置入口，不朗读空的推理档位', async () => {
  const dom = new JSDOM('<button id="model-toggle"><span></span></button><div id="model-picker" hidden></div><input id="input">');
  const button = dom.window.document.getElementById('model-toggle') as HTMLButtonElement;
  const panel = dom.window.document.getElementById('model-picker')!;
  const empty = {provider: '', model: ''};
  let opened = 0;
  const face = {getSnapshot: () => ({next: empty}), subscribe: () => () => {}};
  const binding = {
    sessionId: 'empty',
    session: {getSnapshot: () => ({running: false, pendingSubmissions: []}),
      projections: {faceOf: (key: string) => key === 'inbox' ?
        {getSnapshot: () => ({'next-step': [], 'next-turn': []})} : face}},
    ctx: {remote: {models: {catalog: async () => ({
      ok: true, value: {default: empty, routableProviders: [], failures: [], groups: []},
    })}}},
  } as unknown as SessionBinding;
  const picker = createModelPicker({catalog: () => binding.ctx.remote.models.catalog(),
    button, panel, sessions: {} as ISessions, busy: () => false, available: () => true,
    changed() {}, opened() {}, openSettings: async () => { opened++; },
  });
  try {
    picker.bind(binding);
    await new Promise(resolve => setImmediate(resolve));
    assert.match(button.getAttribute('aria-label') ?? '', /配置模型|Configure model|設定模型/);
    assert.equal(picker.ready(), false);
    assert.equal(opened, 0);
    button.click();
    assert.equal(opened, 1);
    assert.equal(panel.hidden, true);
  } finally {
    picker.dispose();
    dom.window.close();
  }
});

test('a failed refresh of an empty catalog keeps model reload available', async t => {
  const dom = new JSDOM('<button><span></span></button><div hidden></div>', {pretendToBeVisual:true});
  const button = dom.window.document.querySelector('button')!;
  const panel = dom.window.document.querySelector('div')!;
  let reads = 0;
  const binding = {
    sessionId: 'A',
    session: {getSnapshot: () => ({running:false, pendingSubmissions:[]}),
      projections: {faceOf: () => ({getSnapshot: () => ({}), subscribe: () => () => {}})}},
    ctx: {remote: {models: {catalog: async () => ++reads === 1
      ? {ok:true, value:{default:{provider:'', model:''}, groups:[], routableProviders:[], failures:[]}}
      : {ok:false, error:{message:'Fixture unavailable'}}}}},
  } as unknown as SessionBinding;
  const picker = createModelPicker({catalog: () => binding.ctx.remote.models.catalog(), button, panel, sessions:{} as ISessions,
    busy: () => false, available: () => true, changed() {}, opened() {}});
  t.after(() => {picker.dispose(); dom.window.close();});
  picker.bind(binding);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(picker.needsConfiguration(), true);

  button.click();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(picker.needsConfiguration(), false);
  assert.match(panel.textContent ?? '', /重新加载模型/);
});

test('first setup can update a visible side panel without user focus or sending the draft', async () => {
  const dom = new JSDOM('<button id="model-toggle"><span></span></button><div id="model-picker" hidden></div><input id="input" value="你好">',{pretendToBeVisual:true});
  const button = dom.window.document.querySelector('button')!;
  const panel = dom.window.document.getElementById('model-picker')!;
  const face = {getSnapshot:()=>undefined,subscribe:()=>()=>{}};
  let calls=0;
  const binding = {sessionId:'fresh',session:{projections:{faceOf:()=>face}},ctx:{remote: { models: {
    catalog:async()=>({ok:true,value:++calls===1?{failures:[],groups:[],routableProviders:[]}:
      {default:{provider:'test',model:'new'},failures:[],routableProviders:['test'],groups:[{id:'test',name:'Test',models:[{id:'new',name:'新模型'}]}]}})
  }}}} as unknown as SessionBinding;
  const picker=createModelPicker({catalog: () => binding.ctx.remote.models.catalog(), button,panel,sessions:{} as ISessions,busy:()=>false,available:()=>true,changed(){},opened(){}});
  try {
    picker.bind(binding);await new Promise(resolve=>setTimeout(resolve,10));
    assert.equal(picker.needsConfiguration(),true);
    picker.watchFirstSetup();picker.watchFirstSetup();
    await new Promise(resolve=>setTimeout(resolve,2300));
    assert.equal(calls,2);assert.equal(picker.needsConfiguration(),false);
    assert.match(button.textContent!,/新模型/);
    assert.equal(dom.window.document.querySelector<HTMLInputElement>('#input')!.value,'你好');
  } finally { picker.dispose();dom.window.close(); }
});
