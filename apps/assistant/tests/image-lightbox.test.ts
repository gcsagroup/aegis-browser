import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {JSDOM} from 'jsdom';
import {createImageView} from '../src/client/image-view.ts';
import {installDialogSupport} from './support/dialog.ts';

async function setup(t: TestContext, width: number, height: number) {
  const dom = new JSDOM('<body></body>'); installDialogSupport(dom.window); t.after(() => dom.window.close());
  t.mock.method(URL, 'createObjectURL', () => 'blob:lightbox-fixture'); t.mock.method(URL, 'revokeObjectURL', () => {});
  let changed = () => {}, disconnected = 0;
  Object.defineProperty(dom.window, 'ResizeObserver', {value: class {
    constructor(next: () => void) {changed = next;}
    observe() {}
    disconnect() {disconnected++;}
  }});
  const view = createImageView(dom.window.document, '长方形图片', async () => new Blob(['test'], {type:'image/png'}));
  dom.window.document.body.append(view.element); await new Promise(resolve => setImmediate(resolve)); view.element.click();
  const dialog = dom.window.document.querySelector<HTMLDialogElement>('dialog')!;
  const surface = dialog.querySelector<HTMLElement>('.image-lightbox-surface'); assert.ok(surface, 'a separate bounded viewport owns pan and zoom');
  let viewport = {width:480, height:600};
  Object.defineProperties(surface, {clientWidth:{get:()=>viewport.width}, clientHeight:{get:()=>viewport.height}});
  const image = surface.querySelector('img')!;
  Object.defineProperties(image, {naturalWidth:{value:width}, naturalHeight:{value:height}});
  image.dispatchEvent(new dom.window.Event('load'));
  return {dom, view, dialog, surface, image, resize(w:number,h:number) {viewport={width:w,height:h};changed();}, get disconnected(){return disconnected;}};
}

for (const [width,height,wantedWidth,wantedHeight] of [[1600,400,480,120],[400,2400,100,600],[100,80,100,80]]) {
  test(`lightbox initially fits the full ${width}x${height} image without upscaling`, async t => {
    const h = await setup(t,width!,height!); t.after(() => h.view.dispose());
    assert.equal(Number.parseFloat(h.image.style.width),wantedWidth);
    assert.equal(Number.parseFloat(h.image.style.height),wantedHeight);
    assert.equal(h.dialog.querySelector('output')?.textContent,`${Math.round(wantedWidth!/width!*100)}%`);
  });
}

test('wheel zoom is bounded, keeps the image centered, and fit/reopen resets it', async t => {
  const h = await setup(t,1600,400);t.after(() => h.view.dispose());
  const wheel = (deltaY:number) => {const event=new h.dom.window.WheelEvent('wheel',{deltaY,bubbles:true,cancelable:true});h.surface.dispatchEvent(event);return event;};
  assert.equal(wheel(-200).defaultPrevented,true); assert.ok(Number.parseFloat(h.image.style.width)>480);
  h.resize(320,400);assert.ok(Number.parseFloat(h.image.style.width)>480,'an explicit zoom remains stable on resize');
  for(let n=0;n<20;n++)wheel(-1000);
  assert.equal(Number.parseFloat(h.image.style.width),6400,'400% maximum');
  for(let n=0;n<20;n++)wheel(1000);
  assert.equal(Number.parseFloat(h.image.style.width),160,'10% minimum for an ordinary image');
  h.dialog.querySelector<HTMLButtonElement>('[aria-label="适应窗口"]')!.click();
  assert.equal(Number.parseFloat(h.image.style.width),320);assert.equal(Number.parseFloat(h.image.style.height),80);
  h.dialog.close();assert.ok(h.disconnected>0);h.view.element.click();
  assert.equal(Number.parseFloat(h.image.style.width),320);
  assert.equal(h.dom.window.document.querySelectorAll('dialog').length,1);
});

test('an exceptionally tall image can still zoom out to its complete fit and disposal closes it',async t=>{
  const h=await setup(t,400,12000);
  assert.equal(Number.parseFloat(h.image.style.height),600);
  h.surface.dispatchEvent(new h.dom.window.WheelEvent('wheel',{deltaY:1000,bubbles:true,cancelable:true}));
  assert.equal(Number.parseFloat(h.image.style.height),600,'minimum never forces a very long picture larger than its fit');
  h.view.dispose();assert.equal(h.dom.window.document.querySelector('dialog'),null);
});
