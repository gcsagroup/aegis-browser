import assert from 'node:assert/strict';
import {test} from 'node:test';
import {JSDOM} from 'jsdom';
import type { ModelCatalogModel } from '@deepseek-ai/dsh-api-settings-controller/types';
import type { ModelSelection } from '@deepseek-ai/dsh-api-session-controller/types';
import {createReasoningControl} from '../src/client/reasoning-control.ts';

const info = (ids = ['low', 'medium', 'high']): ModelCatalogModel => ({id: 'model', name: 'Model', reasoning: {efforts: ids.map(id => ({id, name: id}))}});
const selection: ModelSelection = {provider: 'first', model: 'model', reasoningEffort: 'medium'};
function fixture() {
  const dom = new JSDOM('<div id="control" hidden></div>', {pretendToBeVisual: true}), document = dom.window.document;
  const root = document.getElementById('control')!, caption = document.createElement('button'); caption.textContent = 'Model';
  const changes: ModelSelection[] = []; let model = info();
  const control = createReasoningControl({container: root, caption, change(next) {changes.push(next); control.update(next, model, false);}});
  const update = (next: ModelSelection | undefined, value: ModelCatalogModel | undefined = model, disabled = false) => {
    if (value) model = value; control.update(next, value, disabled);
  };
  const open = () => {control.open(); return root.querySelector<HTMLInputElement>('input[type=range]')!;};
  const input = (range: HTMLInputElement, position: number) => {range.value = String(position); range.dispatchEvent(new dom.window.Event('input', {bubbles: true}));};
  const pointer = (range: HTMLInputElement, type: 'pointerdown'|'pointerup'|'pointercancel', id = 1) => {
    const event = new dom.window.MouseEvent(type, {button: 0, bubbles: true}); Object.defineProperty(event, 'pointerId', {value: id}); range.dispatchEvent(event);
  };
  const key = (range: HTMLInputElement, type: 'keydown'|'keyup', value: string) => {
    const event = new dom.window.KeyboardEvent(type, {key: value, bubbles: true, cancelable: true}); range.dispatchEvent(event); return event;
  };
  return {dom, document, root, changes, control, update, open, input, pointer, key,
    move(range: HTMLInputElement) {const event=new dom.window.MouseEvent('pointermove',{clientX:10,bubbles:true});Object.defineProperty(event,'pointerId',{value:1});range.dispatchEvent(event);},
    change(range: HTMLInputElement) {range.dispatchEvent(new dom.window.Event('change', {bubbles: true}));},
    dispose() {control.dispose(); dom.window.close();}};
}

test('fractional drag follows the pointer, stages only on release and leaves the same focused control open', () => {
  const f = fixture(); try {
    f.update(selection); const range = f.open(); range.focus(); assert.equal(range.step, 'any');
    f.pointer(range, 'pointerdown'); f.move(range); f.input(range, 1.65);
    assert.equal(range.valueAsNumber, 1.65); assert.equal(f.root.querySelector('.reasoning-track')!.getAttribute('style'), '--reasoning-progress: 82.5%;');
    assert.equal(range.getAttribute('aria-valuetext'), '高'); assert.equal(f.changes.length, 0);
    f.update({...selection}, info()); assert.equal(f.root.querySelector('input'), range, 'same-value renders preserve the drag node');
    f.pointer(range, 'pointerup'); f.change(range); f.pointer(range, 'pointerup');
    assert.deepEqual(f.changes, [{...selection, reasoningEffort: 'high'}]); assert.equal(range.value, '2');
    assert.equal(f.root.hidden, false); assert.equal(f.root.querySelector('input'), range); assert.equal(f.document.activeElement, range);
    f.pointer(range, 'pointerdown'); f.input(range, 0.2); f.pointer(range, 'pointerup');
    assert.equal(f.changes.length, 2); assert.equal(f.changes[1]!.reasoningEffort, 'low');
  } finally {f.dispose();}
});

test('a binary reasoning model uses Off and On without changing its actual effort IDs', () => {
  const f = fixture(); try {
    const model: ModelCatalogModel = {id: 'binary-model', name: 'Binary', reasoning: {efforts: [{id: 'off', name: 'Off'}, {id: 'medium', name: 'On'}], defaultEffort: 'off'}};
    f.update({...selection, model: model.id, reasoningEffort: 'off'}, model);
    const range = f.open();
    assert.equal(range.max, '1'); assert.equal(range.getAttribute('aria-valuetext'), 'Off');
    assert.deepEqual([...f.root.querySelectorAll('.reasoning-ticks button')].map(node => node.textContent), ['Off', 'On']);
    f.pointer(range, 'pointerdown'); f.input(range, .8); assert.equal(f.changes.length, 0);
    f.pointer(range, 'pointerup'); assert.equal(f.changes[0]?.reasoningEffort, 'medium');
    assert.equal(range.getAttribute('aria-valuetext'), 'On'); assert.equal(f.root.hidden, false);
    f.pointer(range, 'pointerdown'); f.input(range, .2); f.pointer(range, 'pointerup');
    assert.equal(f.changes[1]?.reasoningEffort, 'off'); assert.equal(range.getAttribute('aria-valuetext'), 'Off');
  } finally {f.dispose();}
});

test('a cross-tier tap does not pause at a fractional value; a same-tier miss still returns on release',()=>{
 const f=fixture();try{
  f.update(selection);const range=f.open();
  f.pointer(range,'pointerdown');f.input(range,.2);assert.equal(range.valueAsNumber,0);assert.equal(f.changes.length,0);
  f.pointer(range,'pointerup');assert.equal(f.changes.at(-1)?.reasoningEffort,'low');
  f.pointer(range,'pointerdown');f.input(range,.3);assert.equal(range.valueAsNumber,.3,'preserve the existing same-tier movement');
  f.pointer(range,'pointerup');assert.equal(range.valueAsNumber,0);assert.equal(f.changes.length,1);
 }finally{f.dispose();}
});

test('native change before or after pointerup cannot stage a gesture twice', () => {
  const f = fixture(); try {
    for (const early of [true, false]) {
      f.control.close(); f.update(selection); const range = f.open(); f.pointer(range, 'pointerdown'); f.input(range, 0.1);
      if (early) {f.change(range); assert.equal(f.changes.length, early ? 0 : 1);}
      f.pointer(range, 'pointerup'); f.change(range);
      assert.equal(f.changes.at(-1)!.reasoningEffort, 'low');
    }
    assert.equal(f.changes.length, 2);
  } finally {f.dispose();}
});

test('keyboard advances one real tier and commits on keyup without closing or replacing the range', () => {
  const f = fixture(); try {
    f.update({...selection, reasoningEffort: 'low'}); const range = f.open(); range.focus();
    assert.equal(f.key(range, 'keydown', 'ArrowRight').defaultPrevented, true); assert.equal(range.value, '1');
    f.key(range, 'keydown', 'ArrowRight'); assert.equal(range.value, '2'); assert.equal(f.changes.length, 0);
    f.key(range, 'keyup', 'ArrowRight'); f.change(range); assert.equal(f.changes.length, 1); assert.equal(f.changes[0]!.reasoningEffort, 'high');
    assert.equal(f.root.querySelector('input'), range); assert.equal(f.root.hidden, false);
    f.key(range, 'keydown', 'Home'); f.key(range, 'keyup', 'Home'); assert.equal(f.changes.at(-1)!.reasoningEffort, 'low');
    f.key(range, 'keydown', 'End'); f.key(range, 'keyup', 'End'); assert.equal(f.changes.at(-1)!.reasoningEffort, 'high');
  } finally {f.dispose();}
});

test('unknown default remains neutral and explicit endpoint release selects the exact catalog ID', () => {
  const f = fixture(); try {
    const model: ModelCatalogModel = {id: 'model', name: 'Model', reasoning: {efforts: [{id: 'vendor-balanced', name: '均衡'}, {id: 'high', name: 'High'}]}};
    const next = {provider: 'first', model: 'model'}; f.update(next, model); const range = f.open();
    assert.equal(range.dataset.unset, 'true'); assert.equal(range.getAttribute('aria-valuetext'), '默认，尚未指定档位');
    assert.equal(f.root.querySelector('[aria-pressed=true]'), null); assert.equal(f.changes.length, 0);
    f.pointer(range, 'pointerup'); assert.equal(f.changes.length, 0);
    f.pointer(range, 'pointerdown'); f.pointer(range, 'pointerup', 2); assert.equal(f.changes.length, 0);
    f.pointer(range, 'pointerup'); assert.deepEqual(f.changes, [{...next, reasoningEffort: 'vendor-balanced'}]);
  } finally {f.dispose();}
});

test('pointer cancellation restores the staged value and late change does not commit', () => {
  const f = fixture(); try {
    f.update(selection); const range = f.open(); f.pointer(range, 'pointerdown'); f.input(range, 0.15); f.pointer(range, 'pointercancel'); f.change(range);
    assert.equal(range.value, '1'); assert.equal(range.getAttribute('aria-valuetext'), '中'); assert.equal(f.changes.length, 0); assert.equal(f.root.hidden, false);
  } finally {f.dispose();}
});

test('changed route, changed catalog, dismissal, disable and disposal invalidate old gestures and tick nodes', () => {
  const f = fixture(); try {
    for (const boundary of ['route', 'catalog', 'close', 'disabled'] as const) {
      f.control.close(); f.update(selection); const old = f.open(), oldTick = f.root.querySelector<HTMLButtonElement>('[data-effort=high]')!;
      f.pointer(old, 'pointerdown'); f.input(old, 1.8);
      if (boundary === 'route') f.update({...selection, provider: 'other'});
      else if (boundary === 'catalog') f.update(selection, info(['low', 'medium']));
      else if (boundary === 'disabled') f.update(selection, info(), true);
      else f.control.close();
      f.update(selection, info()); const current = f.open(); assert.notEqual(old, current);
      f.pointer(old, 'pointerup'); f.input(old, 0); f.change(old); oldTick.click(); assert.equal(f.changes.length, 0, boundary);
    }
    const old = f.open(); f.pointer(old, 'pointerdown'); f.input(old, 0); f.control.dispose(); f.pointer(old, 'pointerup'); assert.equal(f.changes.length, 0);
  } finally {f.dispose();}
});

test('real service default is displayed without a selection and unavailable controls cannot open', () => {
  const f = fixture(); try {
    for (const model of [undefined, {id: 'model', name: 'Model'}, info([]), info(['high'])]) {
      f.control.close(); f.control.update(selection, model, false); assert.equal(f.open(), null); assert.equal(f.root.hidden, true);
    }
    f.update({provider: 'first', model: 'model'}, {...info(), reasoning: {...info().reasoning!, defaultEffort: 'high'}});
    const range = f.open(); assert.equal(range.value, '2'); assert.equal(range.getAttribute('aria-valuetext'), '高');
    assert.equal(f.root.querySelector('[data-effort=high]')!.getAttribute('aria-pressed'), 'true'); assert.equal(f.changes.length, 0);
  } finally {f.dispose();}
});

test('filled rail marks all preceding stops with the light filled-state rather than selected-only dark dots', () => {
  const f = fixture(); try {
    f.update(selection); f.open();
    assert.deepEqual([...f.root.querySelectorAll('.reasoning-track>i')].map(node => (node as HTMLElement).dataset.filled), ['true', 'true', 'false']);
  } finally {f.dispose();}
});

test('explicitly choosing the displayed service default still stages an explicit preference', () => {
  const f = fixture(); try {
    const model = {...info(),reasoning:{...info().reasoning!,defaultEffort:'high'}};
    f.update({provider:'first',model:'model'},model); const range = f.open(); assert.equal(range.value,'2');
    f.root.querySelector<HTMLButtonElement>('[data-effort=high]')!.click();
    assert.deepEqual(f.changes,[{provider:'first',model:'model',reasoningEffort:'high'}]);
    f.root.querySelector<HTMLButtonElement>('[data-effort=high]')!.click(); assert.equal(f.changes.length,1);
    assert.equal(f.root.hidden,false); assert.equal(f.root.querySelector('input'),range);
  } finally {f.dispose();}
});
