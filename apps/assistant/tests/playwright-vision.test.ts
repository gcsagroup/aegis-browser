import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {mkdir,mkdtemp} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
import {setTimeout as delay} from 'node:timers/promises';
import {ToolCallId,type GenerateOptions,type StreamChunk} from '@deepseek-ai/dsh-llm';
import {startAssistantHost} from '../src/host/host.ts';
import {hasDeliveredSnapshotBoxes} from '../src/host/playwright-workspace.ts';
import {createTestClient} from './support/client.ts';
import {FixtureModel,inProcessCarrier,publishedClientModules,waitFor} from './support/runtime.ts';

const prefix='mcp__playwright-mcp__browser_',executablePath=process.env.AEGIS_TEST_PLAYWRIGHT_EXECUTABLE;
type Action={name:string;args:Record<string,unknown>;batch?:Action[]};
class VisionFixture extends FixtureModel {
  constructor(readonly plan:(url:string)=>Action[],readonly url:string,readonly vision=true){super();}
  override async listModels(provider:string){return [{provider,id:'fixture',name:'TEST ONLY vision transport',inputModalities:this.vision?['text','image'] as const:['text'] as const}];}
  override async resolveModel(provider:string,model:string){return {...(await this.listModels(provider))[0]!,id:model};}
  override async *stream(options:GenerateOptions):AsyncIterable<StreamChunk>{
    this.calls.push(options);
    const action=this.plan(this.url)[this.calls.length-1];
    if(action){
      for(const [index,call]of (action.batch??[action]).entries()){
        yield {type:'block-start',index,blockType:'tool-call'};
        yield {type:'block-end',index,block:{type:'tool-call',id:ToolCallId('vision-'+this.calls.length+'-'+index),name:prefix+call.name,arguments:JSON.stringify(call.args)}};
      }
      yield {type:'finish',reason:{kind:'tool-calls'}};return;
    }
    yield {type:'block-start',index:0,blockType:'text'};
    yield {type:'block-end',index:0,block:{type:'text',text:'Controlled vision check complete.'}};
    yield {type:'finish',reason:{kind:'stop'}};
  }
}
const nav=(url:string):Action=>({name:'navigate',args:{url}}),shot:Action={name:'take_screenshot',args:{}},click:Action={name:'mouse_click_xy',args:{x:100,y:100}};
const plans={
  normal:(url:string)=>[nav(url),shot,click,shot,{name:'mouse_drag_xy',args:{startX:100,startY:100,endX:210,endY:170}}],
  boxes:(url:string)=>[nav(url),{name:'snapshot',args:{boxes:true,target:'#board'}},click,{name:'snapshot',args:{boxes:true}},click],
  noBoxes:(url:string)=>[nav(url),{name:'snapshot',args:{}},click],
  frameBoxes:(url:string)=>[nav(url),{name:'snapshot',args:{boxes:true}},click,shot,click],
  oopifBoxes:(url:string)=>[nav(url),{name:'snapshot',args:{boxes:true}},click,shot,click],
  sameBatch:(url:string)=>[nav(url),{name:'batch',args:{},batch:[{name:'press_key',args:{key:'PageDown'}},{name:'wait_for',args:{time:0.5}},{name:'snapshot',args:{boxes:true}},click]},click],
  invalidCount:(url:string)=>[nav(url),shot,...[0,-1,1e9].map(clickCount=>({name:click.name,args:{...click.args,clickCount}})),click],
  scroll:(url:string)=>[nav(url),shot,{name:'press_key',args:{key:'PageDown'}},click,{name:'wait_for',args:{time:0.5}},shot,click],
  tabs:(url:string)=>[nav(url),shot,{name:'tabs',args:{action:'new',url}},click,shot,click,{name:'tabs',args:{action:'select',index:0}},click,shot,click],
  approvalScroll:(url:string)=>[nav(url),shot,click,shot,click],
  rejected:(url:string)=>[nav(url),shot,click],
  cancelled:(url:string)=>[nav(url),shot,click],
  crop:(url:string)=>[nav(url),shot,{name:'take_screenshot',args:{target:'#board'}},click],
  fullPage:(url:string)=>[nav(url),{name:'take_screenshot',args:{fullPage:true}},click],
  textOnly:(url:string)=>[nav(url),shot,click],
  lateRevocation:(url:string)=>[nav(url),{name:'snapshot',args:{boxes:true}},click],
} satisfies Record<string,(url:string)=>Action[]>;

for(const scenario of Object.keys(plans) as (keyof typeof plans)[])test('official vision workspace: '+scenario,{skip:!executablePath,timeout:60_000},async t=>{
  const effects:{id:string;x:number;y:number}[]=[],authority=new AbortController();let command=false,ack=false,coordinateApprovals=0,viewportProbes=0;
  const server=createServer((req,res)=>{
    const url=new URL(req.url!,'http://fixture');
    if(url.pathname==='/effect'){effects.push({id:url.searchParams.get('id')!,x:Number(url.searchParams.get('x')),y:Number(url.searchParams.get('y'))});res.end('ok');return;}
    if(url.pathname==='/command'){res.setHeader('content-type','application/json');res.end(JSON.stringify(command));return;}
    if(url.pathname==='/ack'){ack=true;res.end('ok');return;}
    if(url.pathname==='/child'){res.writeHead(200,{'content-type':'text/html'}).end('<main>Child document</main>');return;}
    res.writeHead(200,{'content-type':'text/html'}).end(`<title>Vision canvas fixture</title><style>body{margin:0;height:1800px}canvas{position:fixed;left:0;top:0}</style>
      <canvas id="board" role="img" aria-label="Drawing [box=0,0,360,280]" width="360" height="280"></canvas>${scenario==='frameBoxes'?'<iframe src="/child"></iframe>':scenario==='oopifBoxes'?'<iframe src="http://localhost:'+(server.address() as {port:number}).port+'/child"></iframe>':''}<script>
      const id=crypto.randomUUID(),b=document.querySelector('canvas'),c=b.getContext('2d');c.fillStyle='#2563eb';c.fillRect(70,70,60,60);c.fillStyle='#dc2626';c.fillRect(180,140,60,60);
      b.addEventListener('pointerup',e=>fetch('/effect?id='+id+'&x='+e.clientX+'&y='+e.clientY));
      ${scenario==='approvalScroll'?"const timer=setInterval(async()=>{if(await(await fetch('/command')).json()){clearInterval(timer);window.scrollTo(0,350);await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));fetch('/ack');}},80);":''}
      </script>${scenario==='lateRevocation'?Array.from({length:160},(_,i)=>'<p>Visible row '+i+' '+ 'text '.repeat(80)+'</p>').join(''):''}`);
  });
  await once(server.listen(0,'127.0.0.1'),'listening');
  t.after(async()=>{server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));});
  const url='http://127.0.0.1:'+(server.address() as {port:number}).port;
  const base=fileURLToPath(new URL('../.artifacts/vision-tests/',import.meta.url));await mkdir(base,{recursive:true});const root=await mkdtemp(join(base,scenario+'-'));
  const model=new VisionFixture(plans[scenario],url,!['textOnly','boxes'].includes(scenario));
  const host=await startAssistantHost({dataRoot:root,skills:false,model:{provider:'fixture-only',model:'fixture'},playwrightExecutable:executablePath,
    browserContext:{async prepare(){return {status:'not-shared',sources:[]};},workspaceActionSignal(){return authority.signal;},
      async requestActionApproval(question){
        if(question.workspaceAction?.operation.startsWith('按图中坐标')){
          coordinateApprovals++;
          if(scenario==='rejected')return {outcome:'rejected'};
          if(scenario==='cancelled'){authority.abort();return {outcome:'cancelled'};}
          if(scenario==='approvalScroll'&&coordinateApprovals===1){command=true;const until=Date.now()+3000;while(!ack&&Date.now()<until)await delay(20);assert.equal(ack,true);}
        }
        return {outcome:'allowed-once'};
      }},prepare(ctx){
        ctx.inject(['llm'],child=>child.llm.registerAdapter(['fixture-only'],model));
        if(scenario==='lateRevocation')ctx.on('tools/pre-execute',(exec,next)=>{
          if(exec.name===prefix+'approval_document'&&(exec.arguments as {viewport?:boolean}).viewport&&++viewportProbes===2)authority.abort();
          return next();
        },{prepend:true});
      }});
  const carrier=inProcessCarrier(host),client=await createTestClient(carrier.transport,publishedClientModules());let release:(()=>void)|undefined;
  t.after(async()=>{release?.();await client.dispose();await carrier.dispose();await host.fiber.dispose();});
  await waitFor(client.connection.generation,v=>v!==undefined);const id=await client.sessions.create(),ref=client.sessions.retain(id,{source:'assistantView'});release=()=>ref.release();const binding=await ref.ready;
  const sub=binding.session.beginSubmission({mode:'queue',text:'/browser-use Test vision canvas',attachments:[]});
  assert.equal((await binding.session.prompt([{type:'text',text:'/browser-use Test vision canvas'}],'queue',undefined,sub.requestId)).ok,true);
  const deadline=Date.now()+40_000;while(!binding.eventSource.getSnapshot().entries.some(r=>r.event.type==='turn/end')&&Date.now()<deadline)await delay(30);
  assert.ok(binding.eventSource.getSnapshot().entries.some(r=>r.event.type==='turn/end'),'vision turn deadline');
  await delay(100);
  const catalog=model.calls[0]!.tools!;for(const name of ['mouse_click_xy','mouse_drag_xy'])assert.ok(catalog.some(t=>t.name===prefix+name),'official vision tool missing');
  for(const name of ['mouse_down','mouse_up','mouse_move_xy','mouse_wheel'])assert.ok(!catalog.some(t=>t.name===prefix+name),'split mouse input must stay unavailable');
  const events=binding.eventSource.getSnapshot().entries.map(r=>r.event),results=events.filter(e=>e.type==='tool/result');
  const coordinateResults=events.filter(e=>e.type==='tool/call'&&e.data.name.startsWith(prefix+'mouse_')).map(c=>{
    assert.equal(c.type,'tool/call');return results.find(r=>r.type==='tool/result'&&r.data.message.toolCallId===c.data.callId)!;
  });
  const failures=coordinateResults.filter(r=>r.type==='tool/result'&&r.data.message.isError);
  const expected={normal:[2,0],boxes:[2,0],noBoxes:[0,1],frameBoxes:[1,1],oopifBoxes:[1,1],sameBatch:[1,1],invalidCount:[1,3],scroll:[1,1],tabs:[2,2],approvalScroll:[1,1],rejected:[0,1],cancelled:[0,1],crop:[0,1],fullPage:[0,1],textOnly:[0,1],lateRevocation:[0,1]}[scenario]!;
  assert.equal(effects.length,expected[0],JSON.stringify({scenario,effects,results}));assert.equal(failures.length,expected[1],JSON.stringify({scenario,coordinateResults}));
  if(scenario==='tabs')assert.equal(new Set(effects.map(e=>e.id)).size,2,'fresh screenshots must operate on the two distinct tabs');
  if(scenario==='sameBatch')assert.equal(coordinateResults.map(r=>r.type==='tool/result'&&!!r.data.message.isError).join(','),'true,false','only the next model decision may use newly delivered geometry');
  if(scenario==='normal'){assert.deepEqual(effects.map(({x,y})=>[x,y]),[[100,100],[210,170]]);assert.equal(coordinateApprovals,2);}
  if(scenario==='lateRevocation'){
    assert.equal(viewportProbes,2,'revocation must occur inside the post-capture probe');
    for(const r of results)assert.ok(r.type==='tool/result'&&r.data.message.content.reduce((n,b)=>n+(b.type==='text'?Buffer.byteLength(b.text)+1:0),0)<=12000,'late revocation must retain the bounded projection');
  }
  if(['invalidCount','scroll','crop','textOnly','fullPage','boxes','noBoxes','frameBoxes','oopifBoxes','sameBatch'].includes(scenario))assert.equal(coordinateApprovals,expected[0],'invalid coordinates must fail before asking approval');
});

test('only real delivered snapshot attributes provide boxes',()=>{
  const content=(yaml:string)=>[{type:'text' as const,text:'### Snapshot\n```yaml\n'+yaml+'\n```'}];
  assert.equal(hasDeliveredSnapshotBoxes(content('- img "Drawing [box=0,0,360,280]" [ref=e1]')),false);
  assert.equal(hasDeliveredSnapshotBoxes(content('- img "Drawing" [ref=e1] [box=0,0,360,280]')),true);
  assert.equal(hasDeliveredSnapshotBoxes([{type:'text',text:'- Page Title: [box=0,0,360,280]'}]),false);
});

test('official coordinate handlers stop before dispatch and release an interrupted drag',{skip:!executablePath,timeout:30_000},async t=>{
  const require=createRequire(import.meta.url),{chromium}=require('playwright-core'),{tools}=require('playwright-core/lib/coreBundle');
  const browser=await chromium.launch({executablePath,headless:true}),context=await browser.newContext(),page=await context.newPage();
  t.after(async()=>{await browser.close();});
  const server=createServer((_req,res)=>res.writeHead(200,{'Content-Type':'text/html'}).end('<canvas style="width:400px;height:300px"></canvas>'));
  await once(server.listen(0,'127.0.0.1'),'listening');
  t.after(()=>{server.close();});
  await page.goto('http://127.0.0.1:'+(server.address() as {port:number}).port+'/');
  await page.evaluate(()=>{(window as any).input=[];for(const type of ['pointerdown','pointermove','pointerup'])document.addEventListener(type,e=>(window as any).input.push({type,buttons:(e as PointerEvent).buttons}));});
  const backend=new tools.BrowserBackend({snapshot:{mode:'none'}},context,tools.browserTools);await backend.initialize({cwd:process.cwd()});const tab=await backend._context.ensureTab();
  t.after(async()=>{await backend.dispose();});
  for(const name of ['browser_mouse_click_xy','browser_mouse_drag_xy'])await t.test('stop while '+name+' waits',async()=>{
    const entered=Promise.withResolvers<void>(),gate=Promise.withResolvers<void>(),stop=new AbortController(),wait=tab.waitForCompletion;
    tab.waitForCompletion=async(callback:()=>Promise<void>)=>{entered.resolve();await gate.promise;return wait.call(tab,callback);};
    const pending=backend.callTool(name,{x:100,y:100,startX:100,startY:100,endX:200,endY:200},stop.signal);
    await entered.promise;stop.abort();gate.resolve();assert.equal((await pending).isError,true);tab.waitForCompletion=wait;
    assert.equal((await page.evaluate(()=>(window as any).input)).length,0);
  });
  const stop=new AbortController(),down=page.mouse.down.bind(page.mouse);
  page.mouse.down=async(...args:any[])=>{await down(...args);stop.abort();};
  assert.equal((await backend.callTool('browser_mouse_drag_xy',{startX:100,startY:100,endX:200,endY:200},stop.signal)).isError,true);
  page.mouse.down=down;assert.equal((await page.evaluate(()=>(window as any).input)).at(-1).buttons,0);
  await page.mouse.move(220,220);assert.equal((await page.evaluate(()=>(window as any).input)).at(-1).buttons,0);
});
