import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdtemp, rm} from 'node:fs/promises';
import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {test} from 'node:test';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';

const executable = process.env.AEGIS_TEST_PLAYWRIGHT_EXECUTABLE;

// Playwright #43767. Exercise the actual MCP child process used by the DSH plugin.
test('a script-restricted document cannot stall subsequent workspace actions', {skip:!executable}, async t => {
  const server = createServer((req, res) => {
    if (req.url === '/restricted') {
      res.writeHead(200, {'Content-Type':'text/plain', 'Content-Security-Policy':"default-src 'none'; sandbox"});
      return res.end('Restricted document');
    }
    res.writeHead(200, {'Content-Type':'text/html'});
    res.end(`<button onclick="if(confirm('Continue?')) this.textContent='Confirmed'">Next</button>`);
  });
  await once(server.listen(0, '127.0.0.1'), 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  const origin = 'http://127.0.0.1:' + (server.address() as {port:number}).port;
  const cwd = await mkdtemp(join(tmpdir(), 'aegis-settle-'));
  const plugin = createRequire(createRequire(import.meta.url).resolve('@deepseek-ai/dsh-experimental-browser-use-playwright-mcp'));
  const cli = join(dirname(plugin.resolve('@playwright/mcp/package.json')), 'cli.js');
  const client = new Client({name:'settle-test', version:'1'});
  t.after(async () => {
    await client.close();
    await rm(cwd, {recursive:true, force:true});
  });
  await client.connect(new StdioClientTransport({
    command:process.execPath, cwd,
    args:[cli,'--browser','chromium','--isolated','--headless','--executable-path',executable!],
  }));
  async function call(name:string, args:Record<string,unknown> = {}) {
    const response = await client.callTool({name,arguments:args}, undefined, {timeout:10000});
    const text = JSON.stringify(response.content);
    assert.ok(!response.isError, text);
    return text;
  }
  await call('browser_navigate', {url:origin+'/restricted'});
  // The same backend that the host uses for its pre-action identity probe.
  assert.match(await call('browser_run_code_unsafe', {code:'async page => page.url()'}), /\/restricted/);
  assert.match(await call('browser_snapshot'), /Restricted document/);
  await call('browser_navigate', {url:origin});
  const ref = (await call('browser_snapshot')).match(/button .*?Next.*?\[ref=([\w-]+)\]/)?.[1];
  assert.ok(ref);
  assert.match(await call('browser_click', {target:ref}), /Continue\?/);
  await call('browser_handle_dialog', {accept:true});
  assert.match(await call('browser_snapshot'), /Confirmed/);
});
