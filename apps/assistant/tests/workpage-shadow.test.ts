import assert from 'node:assert/strict';
import {test} from 'node:test';
import {chromium} from 'playwright-core';
import {performInput} from '../src/browser/workpage-input.ts';
import {consume,remember,paired,sampleFrame,consumeGesture,gestureInput} from '../src/browser/workpage-cu.ts';
const executablePath=process.env.AEGIS_TEST_PLAYWRIGHT_EXECUTABLE;
test('virtual pointer and IME stay in the live nested editor', {skip:!executablePath},async t=>{
  const browser=await chromium.launch({executablePath,headless:true});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:600,height:400}});
  await page.setContent(`<x-host></x-host><script>const root=document.querySelector("x-host").attachShadow({mode:"open"});root.innerHTML="<x-editor></x-editor>";const r=root.firstChild.attachShadow({mode:"open"});r.innerHTML='<div contenteditable="true" style="position:absolute;top:150px;left:100px;width:400px;height:100px"><br></div>';r.addEventListener("click",()=>document.title+="C");r.addEventListener("input",()=>document.title+="I")</script>`);
  const session=await page.context().newCDPSession(page);
  const {result}=await session.send('Runtime.evaluate',{expression:'r.firstChild'});
  const {node:{backendNodeId:id}}=await session.send('DOM.describeNode',{objectId:result.objectId});
  await session.detach();
  const source={ids:[id],ref:'ref',documentId:'doc',url:page.url()};
  const signal=AbortSignal.timeout(15000);
  const scope={target:'tab-1',session:'s',epoch:'e',rid:'q',stamp:'s'};
  const visual=async()=>{
    const frame=paired(await sampleFrame(page,source,signal),await sampleFrame(page,source,signal),600,400);
    assert.ok(frame);
    const result=consume(page,scope,remember(page,scope,frame,source.ref),500,500);
    assert.ok('click'in result);
    return result.click;
  };
  const finish=async()=>({inputStopped:true,acknowledged:true});
  assert.equal((await performInput(page,{operation:'click',nodeId:id},{playwrightNode:id},signal,async()=>true,finish,await visual())).status,'applied');
  await page.waitForFunction(()=>document.title==='C',undefined,{timeout:2000});
  const fill=async()=>performInput(page,{operation:'fill',nodeId:id,text:'阿一古'},{playwrightNode:id,expectedValue:''},signal,async()=>true,finish,await visual());
  assert.equal((await fill()).status,'applied');
  assert.equal(await page.locator('[contenteditable]').textContent(),'阿一古');
  await assert.rejects(fill());
  assert.equal(await page.title(),'CI');
});

test('page-only CU moves over empty space, scrolls, presses and drags without a desktop provider', {skip:!executablePath},async t=>{
  const browser=await chromium.launch({executablePath,headless:true});
  t.after(()=>browser.close());
  const context=await browser.newContext({viewport:{width:600,height:400}});
  const page=await context.newPage();
  await page.setContent(`<body style="height:1800px"><div style="position:fixed;inset:30px auto auto 30px;width:50px;height:40px" id="a"></div>
    <div style="position:fixed;inset:30px auto auto 260px;width:50px;height:40px" id="b"></div>
    <script>for(const event of ['mousedown','mousemove','mouseup','wheel','keydown'])addEventListener(event,e=>{
      if(event==='mousemove'&&!e.buttons) document.body.dataset.point=e.clientX+','+e.clientY;
      else document.title+=event+':'+e.target.id+';';
    });</script>`);
  // Wait for the first rendered frame before testing input on the new headless page.
  await page.screenshot();
  const spectator=await context.newPage();
  await spectator.setContent('<input autofocus>');
  const signal=AbortSignal.timeout(20000);
  const scope={target:'tab-1',session:'s',epoch:'e',rid:'q',stamp:'s'};
  const source={ids:[],ref:'ref',documentId:'doc',url:page.url()};
  async function image(){
    const frame=await sampleFrame(page,source,signal);
    assert.ok(frame);
    return remember(page,scope,frame,source.ref,source);
  }
  for(const op of [{operation:'move',x:500,y:500},{operation:'wheel',x:500,y:500,dy:3},{operation:'key',key:'ArrowDown'}]){
    const args={...op,image_ref:await image()};
    const gesture=consumeGesture(page,scope,args);
    assert.ok(gesture);
    assert.equal(consumeGesture(page,scope,args),undefined);
    await gestureInput(page,scope.target,gesture,signal);
    if(op.operation==='move')await page.waitForFunction(()=>document.body.dataset.point==='300,200',undefined,{timeout:2500,polling:50});
    if(op.operation==='wheel')await page.waitForFunction(()=>scrollY>0,undefined,{timeout:2000,polling:50});
  }
  assert.equal(consumeGesture(page,scope,{image_ref:await image(),operation:'key',key:'Control+L'}),undefined);
  const session=await context.newCDPSession(page);
  const {root}=await session.send('DOM.getDocument');
  const id=async(selector:string)=>{
    const {nodeId}=await session.send('DOM.querySelector',{nodeId:root.nodeId,selector});
    return (await session.send('DOM.describeNode',{nodeId})).node.backendNodeId;
  };
  const from=await id('#a'),to=await id('#b');
  await session.detach();
  const result=await performInput(page,{operation:'drag',nodeId:from,toNodeId:to},
    {playwrightNode:from,playwrightDestination:to},signal,async()=>true,async()=>({acknowledged:true,inputStopped:true}));
  assert.equal(result.status,'applied');
  assert.match(await page.title(),/wheel:.*keydown:.*mousedown:a;mousemove:b;mouseup:b;/);
  assert.equal(await spectator.locator('input').inputValue(),'');
});

test('a button owns its nested decorative icon, not an overlapping sibling', {skip:!executablePath},async t=>{
  const browser=await chromium.launch({executablePath,headless:true});
  t.after(()=>browser.close());
  const page=await browser.newPage();
  await page.setContent(`<button onclick="document.title+='x'"><x-icon></x-icon></button><script>
  document.querySelector('x-icon').attachShadow({mode:'open'}).innerHTML='<svg width="16" height="16" style="display:block"><rect width="16" height="16"/></svg>';</script>`);
  // Wait for the first rendered frame before testing input on the new headless page.
  await page.screenshot();
  const session=await page.context().newCDPSession(page);
  const {root}=await session.send('DOM.getDocument');
  const {nodeId}=await session.send('DOM.querySelector',{nodeId:root.nodeId,selector:'button'});
  const {node:{backendNodeId:id}}=await session.send('DOM.describeNode',{nodeId});
  await session.detach();
  const click=()=>performInput(page,{operation:'click',nodeId:id},{playwrightNode:id},AbortSignal.timeout(5000),
    async()=>true,async()=>({acknowledged:await page.title()==='x'&&await page.locator('div').count()===0,inputStopped:true}));
  await click();
  await page.waitForFunction(()=>document.title==='x',undefined,{timeout:2000});
  assert.equal(await page.title(),'x');
  await page.evaluate(()=>document.body.insertAdjacentHTML('beforeend','<div style="position:fixed;inset:0"></div>'));
  await assert.rejects(click(),{inputReason:'center-obscured'});
  assert.equal(await page.title(),'x');
});

test('a new input lease preserves the hovered row until the menu click', {skip:!executablePath},async t=>{
  const browser=await chromium.launch({executablePath,headless:true});
  t.after(()=>browser.close());
  const page=await browser.newPage();
  await page.setContent(`<section style="position:absolute;left:400px;top:300px;width:200px;height:80px"
    onmouseenter="this.dataset.hovered=1" onmouseleave="this.hidden=true"><button style="margin:20px" onclick="document.title='opened'">Menu</button></section>`);
  const session=await page.context().newCDPSession(page);
  await page.waitForSelector('section');
  // A previous lease moved the real page pointer; the new Playwright client starts at (0,0).
  await page.screenshot();
  await session.send('Input.dispatchMouseEvent',{type:'mouseMoved',x:510,y:330});
  await page.waitForSelector('section[data-hovered]',{timeout:2000});
  const {root}=await session.send('DOM.getDocument');
  const {nodeId}=await session.send('DOM.querySelector',{nodeId:root.nodeId,selector:'button'});
  const {node:{backendNodeId:id}}=await session.send('DOM.describeNode',{nodeId});
  await session.detach();
  await performInput(page,{operation:'click',nodeId:id},{playwrightNode:id},AbortSignal.timeout(5000),
    async()=>true,async()=>({acknowledged:await page.title()==='opened',inputStopped:true}));
  assert.equal(await page.title(),'opened');
});
