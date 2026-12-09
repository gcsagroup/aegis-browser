import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createRequire} from 'node:module';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';

const executablePath=process.env.AEGIS_TEST_PLAYWRIGHT_EXECUTABLE;
const configuredCore=process.env.AEGIS_TEST_PLAYWRIGHT_CORE;
const require=createRequire(configuredCore?configuredCore+'/package.json':import.meta.url);
type Receipt={isError?:boolean};

test('owned Chromium workspace settles canceled handoffs before the next tool',{skip:!executablePath},async t=>{
  const {chromium}=require(configuredCore??'playwright-core');
  const {tools}=require(configuredCore?configuredCore+'/lib/coreBundle.js':'playwright-core/lib/coreBundle');
  const requests:string[]=[],held=new Map<string,import('node:http').ServerResponse>();
  const server=createServer((req,res)=>{
    const path=req.url??'/';requests.push(path);
    if(path.startsWith('/old/')){held.set(path,res);return;}
    res.writeHead(200,{'content-type':'text/html','cache-control':'no-store'}).end(`<title>${path}</title><input autofocus>
      <script>document.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();fetch('/effect'+location.pathname)}});</script>`);
  });
  await once(server.listen(0,'127.0.0.1'),'listening');
  const origin='http://127.0.0.1:'+(server.address() as {port:number}).port;
  const browser=await chromium.launch({executablePath,headless:true});
  t.after(async()=>{await browser.close();server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));});
  const within=<T>(p:Promise<T>)=>Promise.race([p,delay(7000).then(()=>{throw Error('Handoff fixture deadline');})]);
  const workspace=async()=>{
    const context=await browser.newContext(),page=await context.newPage();await page.goto(origin+'/first');
    const backend=new tools.BrowserBackend({browser:{isolated:true},snapshot:{mode:'none'},timeouts:{navigation:10000,action:3000}},context,tools.browserTools);
    await backend.initialize({cwd:process.cwd()});await backend._context.ensureTab();
    return {context,page,backend,close:async()=>{await backend.dispose();await context.close();}};
  };
  for(let round=0;round<3;round++)await t.test('canceled selection round '+(round+1)+' keeps the original target',async()=>{
    const s=await workspace(),target=await s.context.newPage();await target.goto(origin+'/second');
    await s.backend.callTool('browser_tabs',{action:'select',index:0});
    const entered=Promise.withResolvers<void>(),release=Promise.withResolvers<void>();
    const front=target.bringToFront.bind(target);target.bringToFront=async()=>{await front();entered.resolve();await release.promise;};
    const controller=new AbortController();let nextFinished=false;
    const requestOffset=requests.length;
    const old:Promise<Receipt>=s.backend.callTool('browser_tabs',{action:'select',index:1},controller.signal);
    let next:Promise<Receipt>|undefined;
    try{
      await within(entered.promise);controller.abort();
      next=s.backend.callTool('browser_press_key',{key:'Enter'}).finally(()=>{nextFinished=true;});
      await delay(150);assert.equal(nextFinished,false,'The next tool ran before the old selection settled');
      release.resolve();assert.equal((await within(old)).isError,true);assert.equal((await within(next!)).isError??false,false);await delay(100);
      assert.equal(s.backend._context.currentTab().page,s.page);
      assert.deepEqual(requests.slice(requestOffset).filter(path=>path.startsWith('/effect/')),['/effect/first']);
      target.bringToFront=front;
      const normal=await s.backend.callTool('browser_tabs',{action:'select',index:1});assert.equal(normal.isError??false,false);
      assert.equal(s.backend._context.currentTab().page,target,'A new explicit selection still works');
    }finally{release.resolve();await Promise.allSettled([old,...next?[next]:[]]);await s.close();}
  });
  for(const mode of ['confirmed','rejected','timeout'] as const)await t.test('navigation stop '+mode+' controls whether the next action may run',async()=>{
    const s=await workspace(),entered=Promise.withResolvers<void>(),release=Promise.withResolvers<void>();
    const create=s.context.newCDPSession.bind(s.context);let acknowledged=false;
    s.context.newCDPSession=async(page:unknown)=>{
      assert.equal(page,s.page);const session=await create(page);const send=session.send.bind(session);
      session.send=async(name:string,args:unknown)=>{
        assert.equal(name,'Page.stopLoading');entered.resolve();await release.promise;
        if(mode==='rejected')throw Error('Fixture rejected navigation stop');
        const value=await send(name,args);acknowledged=true;return value;
      };return session;
    };
    const controller=new AbortController(),withdrawn=new AbortController();
    const path='/old/'+mode;const old:Promise<Receipt>=s.backend.callTool('browser_navigate',{url:origin+path},controller.signal);
    let next:Promise<Receipt>|undefined,queued:Promise<Receipt>|undefined;
    try{
      const untilHeld=async()=>{const deadline=Date.now()+4000;while(!held.has(path)&&Date.now()<deadline)await delay(20);assert.ok(held.has(path));};
      await untilHeld();controller.abort();await within(entered.promise);
      queued=s.backend.callTool('browser_close',{},withdrawn.signal);withdrawn.abort();
      next=s.backend.callTool('browser_navigate',{url:origin+'/next/'+mode});
      await delay(100);assert.ok(!requests.includes('/next/'+mode));
      if(mode!=='timeout')release.resolve();
      assert.equal((await within(old)).isError,true);assert.equal((await within(queued!)).isError,true);
      const result=await within(next!);assert.equal(result.isError??false,mode!=='confirmed');
      assert.equal(requests.filter(p=>p===path).length,1);assert.equal(s.page.isClosed(),false);
      if(mode==='confirmed'){
        assert.equal(acknowledged,true);assert.equal(s.page.url(),origin+'/next/'+mode);
        held.get(path)!.writeHead(302,{location:origin+'/late/'+mode}).end();await delay(150);
        assert.ok(!requests.includes('/late/'+mode),'Old navigation followed a redirect after stop acknowledgement');
      }else{
        assert.match(JSON.stringify(result),/previous navigation stop was not confirmed/);
        assert.match(JSON.stringify(result),/Action outcome unknown:/,'Existing Host uncertainty handling must recognize the failure');
        assert.ok(!requests.includes('/next/'+mode));
      }
    }finally{release.resolve();await Promise.allSettled([old,...next?[next]:[],...queued?[queued]:[]]);await s.close();}
  });
});
