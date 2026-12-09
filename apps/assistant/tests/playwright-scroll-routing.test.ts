import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import type { BrowserContext, Page } from 'playwright-core';

const require = createRequire(import.meta.url);
const executablePath = process.env.AEGIS_TEST_PLAYWRIGHT_EXECUTABLE;
const configuredCore = process.env.AEGIS_TEST_PLAYWRIGHT_CORE;
const core = configuredCore ? createRequire(configuredCore + '/package.json') : require;

// This opt-in integration uses real Chromium and the exact MCP backend patched by pnpm.
// A Node-only assertion cannot detect cross-process input routing to an iframe.
test('Chromium scroll preparation routes one click to the intended document', { skip:!executablePath }, async t => {
  const { chromium } = core(configuredCore ?? 'playwright-core');
  const { tools } = core(configuredCore ? configuredCore + '/lib/coreBundle.js' : 'playwright-core/lib/coreBundle');
  const effects: string[] = [];
  const server = createServer((req,res) => {
    const path = req.url ?? '';
    if (path === '/source') return res.writeHead(200, { 'content-type':'text/html' }).end(`
      <style>body{margin:0;height:2000px}iframe{position:absolute;left:40px;top:149px;width:1200px;height:280px;border:0}
      a{position:absolute;left:197px;top:667px;width:821px;height:24px;display:block}
      footer{position:fixed;bottom:0;left:137px;width:1005px;height:216px;background:#ddd}</style>
      <iframe name="routing-frame" src="http://localhost:${(server.address() as {port:number}).port}/frame"></iframe>
      <a href="/target" target="_blank">Click Here</a><footer>Fixed footer</footer>`);
    if (path === '/frame') return res.writeHead(200, { 'content-type':'text/html' }).end('<style>body{margin:0}div{height:280px}</style><div>Other document</div>');
    if (['/target','/child-effect','/hover-effect'].includes(path)) effects.push(path);
    res.writeHead(200, { 'content-type':'text/html' }).end('<h1>Verified target</h1>');
  });
  await once(server.listen(0,'127.0.0.1'),'listening');
  const origin = 'http://127.0.0.1:' + (server.address() as {port:number}).port;
  const browser = await chromium.launch({ executablePath, headless:true });
  t.after(async () => { await browser.close(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); });
  const setup = async () => {
    const context: BrowserContext = await browser.newContext();
    const input: {host:string; text:string | null}[] = [];
    await context.exposeBinding('recordInput', (source, text:string | null) => input.push({host:new URL(source.frame.url()).hostname, text}));
    await context.addInitScript(() => window.addEventListener('pointerdown', event => {
      if (event.isTrusted) (window as unknown as {recordInput:(text:string | null)=>void}).recordInput((event.target as HTMLElement).textContent);
    }, true));
    const page = await context.newPage(); await page.goto(origin + '/source'); await page.screenshot();
    const backend = new tools.BrowserBackend({ snapshot:{mode:'none'}, timeouts:{action:5000} }, context,
      tools.browserTools.filter((tool: {schema:{name:string}}) => ['browser_click','browser_hover'].includes(tool.schema.name)));
    await backend.initialize({cwd:process.cwd()});
    return {context,page,input,backend};
  };
  for (let round=0;round<3;round++) await t.test('automatic scroll round ' + (round+1), async () => {
    const s = await setup(); const prior = effects.length;
    try {
      const result = await s.backend.callTool('browser_click', {target:"getByRole('link',{name:'Click Here',exact:true})"}, AbortSignal.timeout(10000));
      assert.equal(result.isError ?? false, false);
      assert.deepEqual(s.input, [{host:'127.0.0.1',text:'Click Here'}]);
      assert.ok(s.context.pages().some(page => page.url() === origin + '/target'));
      assert.equal(effects.length - prior,1);
    } finally { await s.backend.dispose(); await s.context.close(); }
  });
  for (const operation of ['stop','hover-stop','same-url-reload','stop-and-reload'] as const) await t.test(operation + ' during preparation cannot send the old input', async () => {
    const s = await setup(); const prior = effects.length;
    let acknowledge!:()=>void, release!:()=>void;
    const entered = new Promise<void>(resolve => { acknowledge=resolve; });
    const gate = new Promise<void>(resolve => { release=resolve; });
    // Test-only pin to the actual frame preparation wait, after the normal checks.
    const frame = (s.page as any)._connection.toImpl(s.page.mainFrame());
    const context = await frame.utilityContext(), injected = await context.injectedScript();
    const evaluate = injected.evaluate; let onceOnly = true;
    injected.evaluate = async function(fn:Function,...args:unknown[]) {
      if (onceOnly && String(fn).includes('injected2.utils.builtins.requestAnimationFrame')) {
        onceOnly=false; acknowledge(); await gate;
      }
      return evaluate.call(this,fn,...args);
    };
    if (operation === 'hover-stop') await s.page.evaluate(() => document.querySelector('a')!.setAttribute('onmouseenter', "fetch('/hover-effect')"));
    const controller = new AbortController();
    const pending = s.backend.callTool(operation === 'hover-stop' ? 'browser_hover' : 'browser_click', {target:"getByRole('link',{name:'Click Here',exact:true})"}, controller.signal);
    try {
      await Promise.race([entered, delay(5000).then(() => { throw new Error('Preparation seam not reached'); })]);
      if (operation !== 'same-url-reload') controller.abort(); else await s.page.reload();
      if (operation === 'stop-and-reload') await s.page.reload();
      release();
      const result = await pending;
      assert.equal(result.isError,true);
      if (operation === 'same-url-reload') assert.match(JSON.stringify(result),/document changed during scroll preparation/);
      if (operation === 'stop-and-reload') {assert.match(JSON.stringify(result),/abort/i);assert.doesNotMatch(JSON.stringify(result),/document changed during scroll preparation/);}
      await delay(100);
      assert.equal(s.input.length,0); assert.equal(effects.length,prior);
      if (operation === 'hover-stop') await s.page.evaluate(() => document.querySelector('a')!.removeAttribute('onmouseenter'));
      const next = await s.backend.callTool('browser_click',{target:"getByRole('link',{name:'Click Here',exact:true})"},AbortSignal.timeout(10000));
      assert.equal(next.isError ?? false,false); assert.equal(effects.length-prior,1);
    } finally { release(); await pending.catch(() => {}); await s.backend.dispose(); await s.context.close(); }
  });
  await t.test('ordinary same-page navigation still succeeds', async () => {
    const s = await setup(); const prior=effects.length;
    try {
      await s.page.evaluate(() => {document.querySelector('footer')!.remove();const a=document.querySelector('a')!;a.style.top='80px';a.removeAttribute('target');});
      const result=await s.backend.callTool('browser_click',{target:"getByRole('link',{name:'Click Here',exact:true})"},AbortSignal.timeout(10000));
      assert.equal(result.isError ?? false,false);assert.equal(s.page.url(),origin+'/target');assert.equal(effects.length-prior,1);
    } finally {await s.backend.dispose();await s.context.close();}
  });
  await t.test('another open page does not block a control inside the source child frame',async () => {
    const s=await setup();const prior=effects.length;
    try {
      const child=s.page.frames().find(frame=>frame.name()==='routing-frame')!;
      await child.evaluate(()=>{document.body.innerHTML='<button onclick="fetch(\'/child-effect\')">Child control</button>';});
      const foreground=await s.context.newPage();await foreground.goto(origin+'/target');await foreground.bringToFront();const beforeClick=effects.length;
      await s.page.frameLocator('iframe[name="routing-frame"]').getByRole('button',{name:'Child control'}).click();
      await delay(100);assert.equal(effects.length-beforeClick,1);assert.equal(effects.at(-1),'/child-effect');
      assert.equal(s.input.length,1);assert.equal(s.input[0]!.host,'localhost');assert.equal(effects.length-prior,2);
    } finally {await s.backend.dispose();await s.context.close();}
  });
  await t.test('document failure after modifiers restores them before the next click',async () => {
    const s=await setup();const prior=effects.length;const modifiers:boolean[]=[];
    await s.context.exposeBinding('recordModifiers',(_source,ctrl:boolean)=>modifiers.push(ctrl));
    await s.context.addInitScript(()=>window.addEventListener('pointerdown',e=>(window as any).recordModifiers(e.ctrlKey),true));
    const frame=(s.page as any)._connection.toImpl(s.page.mainFrame()), keyboard=frame._page.keyboard;
    const ensure=keyboard.ensureModifiers;let reloaded=false;
    keyboard.ensureModifiers=async function(progress:unknown,keys:string[]){const old=await ensure.call(this,progress,keys);if(!reloaded&&keys.includes('Control')){reloaded=true;await s.page.reload();}return old;};
    try {
      const result=await s.backend.callTool('browser_click',{target:"getByRole('link',{name:'Click Here',exact:true})",modifiers:['Control']},AbortSignal.timeout(10000));
      assert.equal(result.isError,true);assert.match(JSON.stringify(result),/document changed during scroll preparation/);
      assert.equal(s.input.length,0);assert.equal(effects.length,prior);assert.equal(keyboard._modifiers().size,0);
      const next=await s.backend.callTool('browser_click',{target:"getByRole('link',{name:'Click Here',exact:true})"},AbortSignal.timeout(10000));
      assert.equal(next.isError??false,false);assert.deepEqual(modifiers,[false]);assert.equal(effects.length-prior,1);
    } finally {await s.backend.dispose();await s.context.close();}
  });
});
