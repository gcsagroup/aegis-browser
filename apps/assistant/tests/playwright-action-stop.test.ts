import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createRequire} from 'node:module';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';

const executablePath=process.env.AEGIS_TEST_PLAYWRIGHT_EXECUTABLE;
const configuredCore=process.env.AEGIS_TEST_PLAYWRIGHT_CORE;
const require=createRequire(configuredCore ? configuredCore+'/package.json' : import.meta.url);

test('MCP stop reaches pending controls and the keyboard dispatch boundary',{skip:!executablePath},async t=>{
  const {chromium}=require(configuredCore ?? 'playwright-core');
  const {tools}=require(configuredCore ? configuredCore+'/lib/coreBundle.js' : 'playwright-core/lib/coreBundle');
  const effects:string[]=[];
  const server=createServer((req,res)=>{
    if(req.url?.startsWith('/effect/')) {effects.push(req.url);return res.writeHead(204).end();}
    res.writeHead(200,{'content-type':'text/html'}).end(`<input id="first"><input id="later" disabled><select id="choice"><option value="old">Old</option></select>
      <script>for(const id of ['first','later','choice'])document.getElementById(id).addEventListener(id==='choice'?'change':'input',()=>fetch('/effect/'+id));
      document.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();fetch('/effect/enter')}});</script>`);
  });
  await once(server.listen(0,'127.0.0.1'),'listening');
  const origin='http://127.0.0.1:'+(server.address() as {port:number}).port;
  const browser=await chromium.launch({executablePath,headless:true});
  t.after(async()=>{await browser.close();server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));});
  for(const kind of ['select','type','slow-type','form','enter'] as const) await t.test(kind+' stops before pending input, next explicit call works',async()=>{
    const context=await browser.newContext();const page=await context.newPage();await page.goto(origin);
    const backend=new tools.BrowserBackend({snapshot:{mode:'none'},timeouts:{action:3000}},context,tools.browserTools);
    await backend.initialize({cwd:process.cwd()});
    await backend._context.ensureTab();
    const controller=new AbortController();let release!:()=>void;
    const gate=new Promise<void>(r=>{release=r;});
    let entered!:()=>void;const reached=new Promise<void>(r=>{entered=r;});
    const start=effects.length;
    try {
      if(kind==='enter'||kind==='slow-type') {
        if(kind==='slow-type')await page.locator('#later').evaluate((node:HTMLInputElement)=>{node.disabled=false;});
        const tab=backend._context.currentTabOrDie();const wait=tab.waitForCompletion.bind(tab);
        tab.waitForCompletion=(action:()=>Promise<unknown>)=>wait(async()=>{entered();await gate;return action();});
      }
      const [name,args]=kind==='select' ? ['browser_select_option',{target:'#choice',values:['ready']}] : kind==='form'
        ? ['browser_fill_form',{fields:[{name:'First',target:'#first',type:'textbox',value:'kept'},{name:'Later',target:'#later',type:'textbox',value:'stopped'}]}]
        : kind==='enter' ? ['browser_press_key',{key:'Enter'}] : ['browser_type',{target:'#later',text:'stopped',slowly:kind==='slow-type'}];
      let settled=false;const pending=backend.callTool(name,args,controller.signal).finally(()=>{settled=true;});
      if(kind==='enter'||kind==='slow-type') await Promise.race([reached,delay(5000).then(()=>{throw Error('Keyboard dispatch boundary not reached');})]);
      else {
        if(kind==='form') {
          const deadline=Date.now()+3000;
          while(!effects.slice(start).includes('/effect/first')&&!settled&&Date.now()<deadline)await delay(20);
          assert.ok(effects.slice(start).includes('/effect/first'),'First field did not apply before the bounded wait');
        }
        await delay(150);assert.equal(settled,false);
      }
      controller.abort();release();
      await page.evaluate(()=>{(document.querySelector('#later') as HTMLInputElement).disabled=false;(document.querySelector('#choice') as HTMLSelectElement).add(new Option('Ready','ready'));});
      const result=await pending;assert.equal(result.isError,true);await delay(100);
      assert.deepEqual(effects.slice(start),kind==='form'?['/effect/first']:[]);
      assert.equal(await page.locator('#later').inputValue(),'');
      if(kind==='form')assert.equal(await page.locator('#first').inputValue(),'kept','Stop retains already applied input');
      const next=await backend.callTool('browser_type',{target:'#later',text:'next'},AbortSignal.timeout(5000));
      assert.equal(next.isError??false,false);assert.equal(await page.locator('#later').inputValue(),'next');
    } finally {release();await backend.dispose();await context.close();}
  });
});
