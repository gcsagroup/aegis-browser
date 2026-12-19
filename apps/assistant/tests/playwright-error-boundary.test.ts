import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { createServer, type ServerResponse } from 'node:http';
import { once } from 'node:events';
import { ToolCallId } from '@deepseek-ai/dsh-llm';
import { createMcpToolDefinition, McpToolError } from '@deepseek-ai/dsh-mcp-client';
import { TOOL_ABORTED, TOOL_ABORTED_BEFORE_DISPATCH, type ToolExecutionFailure } from '@deepseek-ai/dsh-tools';
import { startAssistantHost } from '../src/host/host.ts';
import { actionOutcomeUncertain } from '../src/host/playwright-workspace.ts';
import { FixtureModel } from './support/runtime.ts';

test('MCP error identity survives the actual DSH tool pipeline, including a partially changed action', { timeout: 30_000 }, async t => {
  const base=fileURLToPath(new URL('../.artifacts/playwright-error-boundary/',import.meta.url));
  await mkdir(base,{recursive:true});const root=await mkdtemp(join(base,'profile-'));
  const host=await startAssistantHost({dataRoot:root,model:{provider:'fixture-only',model:'fixture'},skills:false,
    prepare(ctx){ctx.inject(['llm'],child=>{child.llm.registerAdapter(['fixture-only'],new FixtureModel());});}});
  t.after(async()=>{await host.fiber.dispose();assert.ok(resolve(root).startsWith(resolve(base)+sep));await rm(root,{recursive:true,force:true});});
  let writes=0;
  const add=(name:string,call:()=>Promise<unknown>)=>host.tools.register(createMcpToolDefinition(host,{
    name,rawName:name,description:'Controlled MCP boundary, not a real browser or model',
    inputSchema:{type:'object',properties:{}},call,
  }));
  const invoke=async(name:string)=>{
    const batch=await host.tools.execute({signal:new AbortController().signal,calls:[{
      type:'tool-call',id:ToolCallId(name),name,arguments:'{}',
    }]});
    assert.equal(batch.results.length,1);return batch.results[0]!.result;
  };
  add('partial_action',async()=>{writes++;return {isError:true,content:[{type:'text',text:'### Error\nTimeoutError: browserBackend.callTool: Timeout 5000ms exceeded.'}]};});
  const partial=await invoke('partial_action');assert.equal(partial.isError,true);
  if(!partial.isError)throw Error('Expected tool failure');
  assert.deepEqual(partial.error.info,{name:'McpToolError',code:'MCP_TOOL_ERROR'});
  assert.equal(actionOutcomeUncertain(partial.error),false);
  assert.equal(writes,1,'A failure is not proof the earlier input was untouched');
  add('observe_action',async()=>({content:[{type:'text',text:`Earlier field changed ${writes} time`}] }));
  const observed=await invoke('observe_action');assert.equal(observed.isError,false);
  assert.match(JSON.stringify(observed.content),/changed 1 time/);
  assert.equal(writes,1,'Observation never replays the failed action');
  for (const code of ['MCP_TIMEOUT', 'MCP_CONNECTION_CLOSED', 'MCP_SERVER_UNAVAILABLE'] as const) {
    const name = code.toLowerCase();
    add(name, async () => { throw new McpToolError('MCP tool "browser_press_key" failed: REQUEST_TIMEOUT: Request timed out', code); });
    const result = await invoke(name);
    if (!result.isError) throw Error('Expected transport failure');
    assert.equal(result.error.info?.code, code);
    assert.equal(actionOutcomeUncertain(result.error), code !== 'MCP_SERVER_UNAVAILABLE', code);
  }
  add('missing_reply',async()=>{throw Error('Request timed out');});
  const missing=await invoke('missing_reply');assert.equal(missing.isError,true);
  if(!missing.isError)throw Error('Expected transport failure');
  assert.equal(missing.error.info,undefined);
  assert.equal(actionOutcomeUncertain(missing.error),true,'No server acknowledgement retains conservative handling');
});

test('cancel, explicit unknown and closed workspace take precedence over a settled MCP error',()=>{
  const error=(message:string,code='MCP_TOOL_ERROR'):ToolExecutionFailure['error']=>({message,info:{name:'McpToolError',code}});
  for(const message of [
    '### Error\nTargetClosedError: Target page, context or browser has been closed',
    '### Error\nError: Action outcome unknown: navigation stop was not acknowledged',
    '### Error\nError: The browser workspace is closed.',
    '### Error\nAbortError: aborted',
    '### Error\naborted',
    '### Error\nRequest aborted',
    '### Error\nNavigation aborted',
  ])assert.equal(actionOutcomeUncertain(error(message)),true,message);
  assert.equal(actionOutcomeUncertain(error('ordinary timeout',TOOL_ABORTED)),true);
  assert.equal(actionOutcomeUncertain(error('ordinary timeout','TOOL_OUTCOME_UNKNOWN')),true);
  assert.equal(actionOutcomeUncertain(error('TimeoutError: canceled before dispatch',TOOL_ABORTED_BEFORE_DISPATCH)),false);
  assert.equal(actionOutcomeUncertain({message:'### Error\nTimeoutError: missing acknowledgement'}),true);
  assert.equal(actionOutcomeUncertain(error('### Error\nError: strict mode violation: selector matches 2 elements')),false);
});

test('real Chromium can return an action timeout after dispatch; reading does not replay the click',
  {skip:!process.env.AEGIS_TEST_PLAYWRIGHT_EXECUTABLE,timeout:20_000},async t=>{
    const require=createRequire(import.meta.url),{chromium}=require('playwright-core');
    const {tools}=require('playwright-core/lib/coreBundle');
    let held:ServerResponse|undefined,requests=0;
    const server=createServer((req,res)=>{
      if(req.url==='/committed'){requests++;held=res;return;}
      res.writeHead(200,{'content-type':'text/html'}).end('<a id="go" href="/committed">Continue</a>');
    });
    await once(server.listen(0,'127.0.0.1'),'listening');
    t.after(async()=>{server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));});
    const origin='http://127.0.0.1:'+(server.address() as {port:number}).port;
    const browser=await chromium.launch({executablePath:process.env.AEGIS_TEST_PLAYWRIGHT_EXECUTABLE,headless:true});
    t.after(()=>browser.close());
    const context=await browser.newContext(),page=await context.newPage();await page.goto(origin);
    const backend=new tools.BrowserBackend({snapshot:{mode:'none'},timeouts:{action:1000,navigation:1000}},context,tools.browserTools);
    await backend.initialize({cwd:process.cwd()});
    t.after(()=>backend.dispose());
    const failed=await backend.callTool('browser_click',{target:'#go'},AbortSignal.timeout(8000));
    assert.equal(failed.isError,true);assert.match(JSON.stringify(failed),/TimeoutError/);
    assert.equal(requests,1,'The approved navigation already reached the server');
    assert.ok(held);held.writeHead(200,{'content-type':'text/html'}).end('<main>Already applied once</main>');
    await page.waitForURL(origin+'/committed');await page.locator('main').waitFor({state:'visible'});
    const observed=await backend.callTool('browser_snapshot',{},AbortSignal.timeout(5000));
    assert.equal(observed.isError??false,false);assert.match(JSON.stringify(observed),/Already applied once/);
    assert.equal(requests,1,'A subsequent read must not replay the navigation');
  });
