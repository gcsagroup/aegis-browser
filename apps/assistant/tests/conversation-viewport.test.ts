import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';
import { createConversationViewport, questionViewportLayout } from '../src/client/conversation-viewport.ts';

test('short answers leave room below the question; long answers follow the tail', () => {
  assert.deepEqual(questionViewportLayout(200, 350, 600), { padding: 426, top: 176 });
  assert.deepEqual(questionViewportLayout(200, 800, 600), { padding: 0, top: 200 });
  assert.deepEqual(questionViewportLayout(200, 800, 600, 24, { ratio: 1.25, viewportHeight: 600.4 }), { padding: 0, top: 200 }, 'precise capacity must not change the long-answer target');
  assert.deepEqual(questionViewportLayout(200, 776, 600, 24, { ratio: 1.25, viewportHeight: 600.4 }), { padding: 0, top: 176 }, 'capacity rounding must not change the pin/follow boundary');
});

test('fractional viewport space remains sufficient at display scale boundaries', t => {
  for (const ratio of [1, 1.1, 1.25, 1.5, 1.75, 2, 2.5]) {
    const dom = new JSDOM('<main><div id="question"></div></main>'); t.after(() => dom.window.close());
    Object.defineProperty(dom.window, 'devicePixelRatio', { value: ratio });
    const view = dom.window.document.querySelector('main')!, q = view.firstElementChild as HTMLElement;
    let natural = 1983.7500305175781, position = 0;
    Object.defineProperties(view, {
      clientHeight: { get: () => 580 }, scrollTop: { get: () => position, set: value => { position = value; } },
      scrollHeight: { get: () => natural + Number.parseFloat(view.querySelector<HTMLElement>('.conversation-tail')?.style.height || '0') },
    });
    view.getBoundingClientRect = () => ({ top: 48, height: 579.6 } as DOMRect);
    q.getBoundingClientRect = () => ({ top: 48 + 1766.8 - position } as DOMRect);
    const controller = createConversationViewport(view); t.after(() => controller.dispose());
    controller.reset('A'); controller.expect('A', 'request'); controller.render('A', [], 0);
    const tail = view.querySelector<HTMLElement>('.conversation-tail')!;
    tail.getBoundingClientRect = () => ({ top: 48 + natural - position } as DOMRect);
    for (const value of [1983.7499694824219, 1983.7500305175781, 2322.799999, 2500]) {
      natural = value; controller.render('A', [{ key: 'q', requestId: 'request', element: q, hasOutput: false }], position);
      const required = Math.max(0, 1766.8 - 24 + 579.6 - natural);
      const actual = Number.parseFloat(tail.style.height);
      assert.ok(actual + 1e-9 >= required, `DPR ${ratio}: minimum space was rounded down`);
      if (required > 0) assert.ok((natural + actual) * ratio + 1e-8 >= Math.ceil((1766.8 - 24) * ratio) + Math.ceil(579.6 * ratio), `DPR ${ratio}: available range cannot contain both pixel bounds`);
      assert.ok(actual - required < 3 / ratio + 1e-9, `DPR ${ratio}: space exceeds rounded bounds`);
      if (natural === 2500) assert.equal(actual, 0, 'long replies do not retain extra space');
    }
  }
});

test('unanswered long questions survive layout growth; only their own visible output releases positioning', t => {
  const dom = new JSDOM('<main><div id="old"></div><div id="question"></div></main>'); t.after(() => dom.window.close());
  const view = dom.window.document.querySelector('main')!, q = dom.window.document.getElementById('question')!;
  let natural = 2400, position = 0;
  Object.defineProperties(view, {
    clientHeight: { get: () => 600 }, scrollHeight: { get: () => natural },
    scrollTop: { get: () => position, set: value => { position = value; } },
  });
  view.getBoundingClientRect = () => ({ top: 0, height: 600 } as DOMRect);
  q.getBoundingClientRect = () => ({ top: 1700 - position } as DOMRect);
  const controller = createConversationViewport(view); t.after(() => controller.dispose());
  controller.reset('A'); controller.render('A', [], 0);
  const tail = view.querySelector<HTMLElement>('.conversation-tail')!;
  tail.getBoundingClientRect = () => ({ top: natural - position } as DOMRect);
  const old = { key: 'old', element: view.firstElementChild as HTMLElement, hasOutput: true };
  const row = { key: 'new', requestId: 'request', element: q, hasOutput: false };
  controller.expect('A', 'request'); controller.render('A', [old, row], position);
  assert.equal(position, 1676);
  for (const height of [2403, 2600]) {
    natural = height; controller.render('A', [old, row], position);
    assert.equal(position, 1676, 'empty answer, sources or activity cannot imitate output');
  }
  row.hasOutput = true; controller.render('A', [old, row], position);
  assert.equal(position, 2000, 'output releases positioning even without another height change');
  controller.render('A', [old, row], position); assert.equal(position, 2000, 'terminal re-render must not repin');
  controller.revisit('A', q); row.hasOutput = false; controller.render('A', [old, row], position);
  natural += 28; controller.render('A', [old, row], position); assert.equal(position, 1676, 'a new empty answer version does not inherit old output');
  view.dispatchEvent(new dom.window.WheelEvent('wheel', { deltaY: -100 })); position = 500;
  row.hasOutput = true; controller.render('A', [old, row], position);
  assert.equal(position, 500, 'first output cannot steal manual reading');
});

test('a question and its first output in one render already follow normally', t => {
  const dom = new JSDOM('<main><div></div></main>'); t.after(() => dom.window.close());
  const view = dom.window.document.querySelector('main')!, q = view.firstElementChild as HTMLElement;
  let position = 0;
  Object.defineProperties(view, { clientHeight: { get: () => 600 }, scrollHeight: { get: () => 2400 }, scrollTop: { get: () => position, set: value => { position = value; } } });
  view.getBoundingClientRect = () => ({ top: 0, height: 600 } as DOMRect); q.getBoundingClientRect = () => ({ top: 1000 - position } as DOMRect);
  const controller = createConversationViewport(view); t.after(() => controller.dispose());
  controller.reset('A'); controller.render('A', [], 0);
  view.querySelector<HTMLElement>('.conversation-tail')!.getBoundingClientRect = () => ({ top: 2400 - position } as DOMRect);
  controller.expect('A', 'fast'); controller.render('A', [{ key: 'q', requestId: 'fast', element: q, hasOutput: true }], 0);
  assert.equal(position, 1800);
});

test('first short send anchors immediately; user reading, resize and CID changes remain independent', t => {
  const dom = new JSDOM('<main><div id="question"></div><div id="answer"></div></main>', { pretendToBeVisual: true });
  t.after(() => dom.window.close());
  const view = dom.window.document.querySelector('main')!, q = dom.window.document.getElementById('question')!;
  let height = 350, position = 0;
  Object.defineProperties(view, {
    clientHeight: { get: () => 600 }, scrollTop: { get: () => position, set: value => { position = Math.max(0, Math.min(Number(value), view.scrollHeight - 600)); } },
    scrollHeight: { get: () => Math.max(600, height + Number.parseFloat((view.lastElementChild as HTMLElement).style.height || '0')) },
  });
  view.getBoundingClientRect = () => ({ top: 0, height: 600 } as DOMRect);
  q.getBoundingClientRect = () => ({ top: 200 - position } as DOMRect);
  const controller = createConversationViewport(view); t.after(() => controller.dispose());
  controller.reset('A'); controller.expect('A', 'request-1');
  controller.render('A', [], position);
  const tail = view.querySelector<HTMLElement>('.conversation-tail')!;
  tail.getBoundingClientRect = () => ({ top: height - position, height: Number.parseFloat(tail.style.height || '0') } as DOMRect);
  controller.render('A', [{ key: 'q', requestId: 'request-1', element: q, hasOutput: false }], position);
  assert.equal(position, 176, 'the initial short send must not wait for a second render');
  assert.equal(view.style.getPropertyValue('--edge-top'), '24px');
  view.dispatchEvent(new dom.window.WheelEvent('wheel')); position = 80;
  height = 900; controller.render('A', [{ key: 'q', element: q, hasOutput: true }], position);
  assert.equal(position, 80, 'streaming must not interrupt manual reading');
  view.dispatchEvent(new dom.window.WheelEvent('wheel', { deltaY: 240 })); position = 300; view.dispatchEvent(new dom.window.Event('scroll'));
  height = 1000; controller.render('A', [], position); assert.equal(position, 400, 'returning to the bottom resumes following');
  controller.reset('B'); height = 200; controller.render('B', [], 0); assert.equal(position, 0);
});

test('content shrinking to the bottom does not unlock manual reading when it grows again', t => {
  const dom=new JSDOM('<main><div></div></main>');t.after(()=>dom.window.close());
  const view=dom.window.document.querySelector('main')!;let height=1000,position=400;
  Object.defineProperties(view,{clientHeight:{get:()=>600},scrollHeight:{get:()=>height},scrollTop:{get:()=>position,set:value=>{position=Math.max(0,Math.min(value,height-600));}}});
  const controller=createConversationViewport(view);t.after(()=>controller.dispose());
  controller.reset('A');controller.render('A',[],position);
  view.dispatchEvent(new dom.window.WheelEvent('wheel',{deltaY:-100}));position=300;
  height=850;position=250;view.dispatchEvent(new dom.window.Event('scroll'));
  height=900;controller.render('A',[],position);
  assert.equal(position,250,'passive bottom clamp must not become permission to follow');
});

test('a downward gesture consumed by a nested reader cannot unlock the outer viewport on a passive clamp', t => {
  const dom=new JSDOM('<main><div><p>Nested reader</p></div></main>');t.after(()=>dom.window.close());
  const view=dom.window.document.querySelector('main')!;let height=1000,position=400;
  const reader=view.querySelector('div')!;reader.style.overflowY='auto';
  Object.defineProperties(reader,{clientHeight:{get:()=>100},scrollHeight:{get:()=>500}});
  Object.defineProperties(view,{clientHeight:{get:()=>600},scrollHeight:{get:()=>height},scrollTop:{get:()=>position,set:value=>{position=Math.max(0,Math.min(value,height-600));}}});
  const controller=createConversationViewport(view);t.after(()=>controller.dispose());
  controller.reset('A');controller.render('A',[],position);
  view.querySelector('p')!.dispatchEvent(new dom.window.WheelEvent('wheel',{deltaY:100,bubbles:true}));
  height=850;position=250;view.dispatchEvent(new dom.window.Event('scroll'));
  height=900;controller.render('A',[],position);
  assert.equal(position,250);
});

test('unrelated messages and user input after a send cannot steal its anchor', t => {
  const dom = new JSDOM('<main><div></div></main>'); t.after(() => dom.window.close());
  const view = dom.window.document.querySelector('main')!;
  const controller = createConversationViewport(view); t.after(() => controller.dispose());
  controller.reset('A'); controller.expect('A', 'official-request');
  controller.render('A', [{ key: 'other', requestId: 'background-request', element: view.firstElementChild as HTMLElement, hasOutput: false }], 0);
  view.dispatchEvent(new dom.window.Event('pointerdown'));
  controller.render('A', [{ key: 'ours', requestId: 'official-request', element: view.firstElementChild as HTMLElement, hasOutput: false }], 0);
  assert.equal(view.querySelectorAll('.conversation-tail').length, 1);
});

test('jumping to latest removes the question spacer and resumes following without accepting a stale send anchor', t => {
  const dom = new JSDOM('<main><div id="question"></div></main>'); t.after(() => dom.window.close());
  const view = dom.window.document.querySelector('main')!, q = dom.window.document.getElementById('question')!;
  let height = 1000, position = 0; const positions: boolean[] = [];
  Object.defineProperties(view, {
    clientHeight: { get: () => 600 },
    scrollHeight: { get: () => height + Number.parseFloat(view.querySelector<HTMLElement>('.conversation-tail')?.style.height || '0') },
    scrollTop: { get: () => position, set: value => { position = Math.max(0, Math.min(value, view.scrollHeight - 600)); } },
  });
  view.getBoundingClientRect = () => ({ top: 0, height: 600 } as DOMRect);
  q.getBoundingClientRect = () => ({ top: 900 - position } as DOMRect);
  const controller = createConversationViewport(view, atLatest => positions.push(atLatest)); t.after(() => controller.dispose());
  controller.reset('A'); controller.render('A', [], 0); assert.equal(positions.at(-1), true);
  view.dispatchEvent(new dom.window.WheelEvent('wheel')); position = 100; view.dispatchEvent(new dom.window.Event('scroll'));
  assert.equal(positions.at(-1), false);
  controller.expect('A', 'late-ack'); controller.followLatest();
  assert.equal(position, 400); assert.equal(positions.at(-1), true);
  view.dispatchEvent(new dom.window.FocusEvent('focusin', { bubbles: true }));
  height = 1200; controller.render('A', [{ key: 'q', requestId: 'late-ack', element: q, hasOutput: false }], position);
  assert.equal(position, 600, 'late receipts must not restore a question anchor after the jump');
  assert.equal(view.querySelector<HTMLElement>('.conversation-tail')!.style.height, '0px');
  view.dispatchEvent(new dom.window.WheelEvent('wheel')); position = 80;
  controller.render('A', [], position); assert.equal(position, 80, 'reading older content still wins after resuming');
  controller.reset('B'); height = 300; controller.render('B', [], 0); assert.equal(positions.at(-1), true);
});

for (const interaction of ['button-pointer','button-focus','bottom-wheel','text-bottom-wheel'] as const) test('non-reading '+interaction+' keeps new streamed text in view', t => {
  const dom=new JSDOM('<main><button>打开标签页</button><p>正在输出的正文</p></main>');t.after(()=>dom.window.close());
  const view=dom.window.document.querySelector('main')!,button=view.querySelector('button')!;
  let height=1000,position=0;
  Object.defineProperties(view,{clientHeight:{get:()=>600},scrollHeight:{get:()=>height},scrollTop:{get:()=>position,set:v=>{position=Math.max(0,Math.min(v,height-600));}}});
  view.getBoundingClientRect=()=>({top:30,bottom:630,height:600} as DOMRect);
  button.getBoundingClientRect=()=>({top:80,bottom:110,height:30} as DOMRect);
  const controller=createConversationViewport(view);t.after(()=>controller.dispose());
  controller.reset('A');controller.render('A',[],position);assert.equal(position,400);
  if(interaction==='button-pointer')button.dispatchEvent(new dom.window.Event('pointerdown',{bubbles:true}));
  if(interaction==='button-focus')button.dispatchEvent(new dom.window.FocusEvent('focusin',{bubbles:true}));
  if(interaction==='bottom-wheel')view.dispatchEvent(new dom.window.WheelEvent('wheel',{deltaY:120,bubbles:true}));
  if(interaction==='text-bottom-wheel')view.querySelector('p')!.dispatchEvent(new dom.window.WheelEvent('wheel',{deltaY:120,bubbles:true}));
  height=1200;controller.render('A',[],position);assert.equal(position,600,'a control interaction without reading movement must not stop following');
  view.dispatchEvent(new dom.window.WheelEvent('wheel',{deltaY:-120}));position=250;
  button.dispatchEvent(new dom.window.Event('pointerdown',{bubbles:true}));
  button.dispatchEvent(new dom.window.FocusEvent('focusin',{bubbles:true}));
  height=1400;controller.render('A',[],position);assert.equal(position,250,'visible controls must not undo an actual manual-reading lock');
});

test('focusing an offscreen control protects its reading position', t=>{
  const dom=new JSDOM('<main><button>Earlier result</button></main>');t.after(()=>dom.window.close());
  const view=dom.window.document.querySelector('main')!,button=view.querySelector('button')!;
  let height=1000,position=0;
  Object.defineProperties(view,{clientHeight:{get:()=>600},scrollHeight:{get:()=>height},scrollTop:{get:()=>position,set:v=>{position=Math.max(0,Math.min(v,height-600));}}});
  view.getBoundingClientRect=()=>({top:30,bottom:630,height:600} as DOMRect);
  button.getBoundingClientRect=()=>({top:-50,bottom:-20,height:30} as DOMRect);
  const controller=createConversationViewport(view);t.after(()=>controller.dispose());controller.reset('A');controller.render('A',[],position);
  button.dispatchEvent(new dom.window.FocusEvent('focusin',{bubbles:true}));position=200;
  height=1200;controller.render('A',[],position);assert.equal(position,200);
});

test('ResizeObserver growth follows after visible button focus and preserves a later manual scroll', t=>{
  const dom=new JSDOM('<main><button>Open preview</button></main>',{pretendToBeVisual:true});t.after(()=>dom.window.close());
  const view=dom.window.document.querySelector('main')!,button=view.querySelector('button')!;
  let height=1000,position=0,resize:()=>void=()=>{};const frames:FrameRequestCallback[]=[];
  Object.defineProperty(dom.window,'ResizeObserver',{value:class{constructor(callback:()=>void){resize=callback;}observe(){}unobserve(){}disconnect(){}}});
  dom.window.requestAnimationFrame=callback=>{frames.push(callback);return frames.length;};
  dom.window.cancelAnimationFrame=()=>{};
  Object.defineProperties(view,{clientHeight:{get:()=>600},scrollHeight:{get:()=>height},scrollTop:{get:()=>position,set:v=>{position=Math.max(0,Math.min(v,height-600));}}});
  view.getBoundingClientRect=()=>({top:30,bottom:630,height:600} as DOMRect);
  button.getBoundingClientRect=()=>({top:80,bottom:110,height:30} as DOMRect);
  const controller=createConversationViewport(view);t.after(()=>controller.dispose());controller.reset('A');controller.render('A',[],position);
  button.dispatchEvent(new dom.window.FocusEvent('focusin',{bubbles:true}));height=1200;resize();resize();
  assert.equal(frames.length,1,'resize work is coalesced');frames.shift()!(0);assert.equal(position,600);
  view.dispatchEvent(new dom.window.WheelEvent('wheel',{deltaY:-100}));position=250;height=1400;resize();
  frames.shift()!(0);assert.equal(position,250);
});
