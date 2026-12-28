import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {startAssistantHost} from '../src/host/host.ts';
import {parseFirecrawlMcpConfig} from '../src/host/firecrawl.ts';
import * as Mcp from '@deepseek-ai/dsh-mcp-client';

test('MCP negotiation preserves automatic defaults and rejects an invalid mode for both transports', async () => {
  for (const config of [{transport: 'stdio', serverName: 'test', command: process.execPath},
    {transport: 'streamable-http', serverName: 'test', url: 'http://127.0.0.1:9/mcp'}]) {
    for (const versionNegotiation of [undefined, 'auto', 'legacy']) {
      const result = await Mcp.Config['~standard'].validate({...config, ...versionNegotiation === undefined ? {} : {versionNegotiation}});
      assert.equal(result.issues, undefined);
      const value = result.value;
      assert.ok(value && typeof value === 'object' && 'versionNegotiation' in value);
      assert.equal(value.versionNegotiation, versionNegotiation ?? 'auto');
    }
    const invalid = await Mcp.Config['~standard'].validate({...config, versionNegotiation: 'invented-mode'});
    assert.ok(invalid.issues?.length, 'unknown modes cannot silently become automatic negotiation');
  }
});

test('built-in Firecrawl starts one legacy server, publishes its tools before ready, and releases it on shutdown', {timeout: 30_000}, async t => {
  const root = await mkdtemp(join(tmpdir(), 'aegis-firecrawl-startup-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  const starts = join(root, 'starts.txt');
  const host = await startAssistantHost({dataRoot: root,
    firecrawlMcp: parseFirecrawlMcpConfig({command: process.execPath,
      args: [fileURLToPath(new URL('./support/firecrawl-server.js', import.meta.url))],
      env: {AEGIS_TEST_FIRECRAWL_STARTS: starts}, tools: ['firecrawl_scrape', 'firecrawl_map']})});
  t.after(() => host.fiber.dispose());
  assert.ok(host.tools.get('mcp__firecrawl-public__firecrawl_scrape'), 'ready must include actual discovered tools');
  assert.ok(host.tools.get('mcp__firecrawl-public__firecrawl_map'));
  const pids = (await readFile(starts, 'utf8')).trim().split('\n').map(Number);
  assert.equal(pids.length, 1, 'known legacy service must not start a disposable discovery process before its real server');
  assert.ok(Number.isSafeInteger(pids[0]) && pids[0]! > 0);
  await host.fiber.dispose();
  assert.throws(() => process.kill(pids[0]!, 0), {code: 'ESRCH'}, 'the one server must exit after Host disposal');
});

test('a generic MCP stdio connection still uses automatic discovery unless explicitly configured', {timeout: 30_000}, async t => {
  const root = await mkdtemp(join(tmpdir(), 'aegis-generic-mcp-startup-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  const starts = join(root, 'starts.txt'), host = await startAssistantHost({dataRoot: root, skills: false});
  t.after(() => host.fiber.dispose());
  await host.plugin(Mcp, {transport: 'stdio', serverName: 'generic', command: process.execPath,
    args: [fileURLToPath(new URL('./support/firecrawl-server.js', import.meta.url))],
    env: {AEGIS_TEST_FIRECRAWL_STARTS: starts}, failOnStartupError: true});
  assert.ok(host.tools.get('mcp__generic__firecrawl_scrape'));
  const pids = (await readFile(starts, 'utf8')).trim().split('\n').map(Number);
  assert.equal(new Set(pids).size, 2, 'the unrelated server retains its disposable probe and real process');
  await host.fiber.dispose();
  for (const pid of pids) assert.throws(() => process.kill(pid, 0), {code: 'ESRCH'});
});
