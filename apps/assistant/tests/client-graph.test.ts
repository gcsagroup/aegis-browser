import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Context } from '@deepseek-ai/cordis';
import { JSDOM } from 'jsdom';
import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm';
import type * as BrowserShell from '../src/client/boot.ts';
import { startAssistantHost } from '../src/host/host.ts';
import { FixtureModel, waitFor } from './support/runtime.ts';
import { createBrowserTestClient } from './support/browser.ts';

async function startGraphHost(fixture = new FixtureModel()) {
  const root = fileURLToPath(new URL('../.artifacts/graph-tests/', import.meta.url));
  await mkdir(root, { recursive: true });
  const dataRoot = await mkdtemp(join(root, 'profile-'));
  const host = await startAssistantHost({
    dataRoot, model: { provider: 'fixture-only', model: 'fixture' },
    prepare(ctx: Context) {
      ctx.inject(['llm'], child => { child.llm.registerAdapter(['fixture-only'], fixture); });
    },
  });
  return { host, fixture, async dispose() {
    await host.fiber.dispose();
    assert.ok(resolve(dataRoot).startsWith(resolve(root) + sep));
    await rm(dataRoot, { recursive: true, force: true });
  } };
}

test('real Host graph loads official Client services without Function/eval code generation', { timeout: 30_000 }, async t => {
  const { host, fixture, dispose } = await startGraphHost();
  let browser: Awaited<ReturnType<typeof createBrowserTestClient>> | undefined;
  t.after(async () => { await browser?.dispose(); await dispose(); });
  const ids = host.clientModules.graph().entries.map(row => row.id);
  for (const id of ['@gcsa-aegis/assistant', '@deepseek-ai/dsh-client-modules', '@deepseek-ai/dsh-client-ui-renderer', '@deepseek-ai/dsh-client-ui-slots']) {
    assert.ok(ids.includes(id), `real Host graph is missing ${id}: ${ids.join(', ')}`);
  }
  browser = await createBrowserTestClient(host, { forbidCodeGeneration: true });
  assert.deepEqual(browser.globals, { process: 'undefined', require: 'undefined', fs: 'undefined' });
  const version = JSON.parse(await readFile(new URL('../../runtime-version.json', import.meta.url), 'utf8'));
  assert.deepEqual(host.clientModules.graph().release, version.clientRelease);
  assert.deepEqual([...browser.platformModules], version.clientPlatformModules);
  assert.equal(browser.modules.entries.state.getSnapshot().failures.length, 0);
  assert.deepEqual(browser.browserErrors, []);
  assert.ok(browser.loadedBundles.length > 0);
  await waitFor(browser.services.connection.generation, value => value !== undefined, 'browser Client connection');
  const sessionId = await browser.services.sessions.create();
  const reference = browser.services.sessions.retain(sessionId, { source: 'assistantView' });
  try {
    const binding = await reference.ready;
    const submission = binding.session.beginSubmission({ mode: 'queue', text: 'real-graph-turn', attachments: [] });
    const result = await binding.session.prompt([{ type: 'text', text: 'real-graph-turn' }], 'queue', undefined, submission.requestId);
    assert.equal(result.ok, true);
    await waitFor(binding.session, state => !state.running && fixture.calls.length === 1, 'real graph model turn');
    await waitFor(binding.eventSource, state => state.entries.some(entry => entry.event.type === 'turn/end'), 'real graph durable turn');
    const events = binding.eventSource.getSnapshot().entries.map(entry => entry.event);
    const terminal = events.findLast(event => event.type === 'turn/end');
    assert.equal(terminal?.type === 'turn/end' ? terminal.data.reason.kind : undefined, 'completed');
    const reply = events.flatMap(event => event.type === 'assistant/message'
      ? event.data.message.content.flatMap(block => block.type === 'text' ? [block.text] : []) : []);
    assert.ok(reply.includes('fixture-answer-1'));
    assert.equal(binding.session.getSnapshot().lastAgentError ?? null, null);
    assert.deepEqual(fixture.calls[0]?.tools?.map(tool => tool.name), ['create_file', 'skill']);
    assert.deepEqual(browser.browserErrors, []);
  } finally { reference.release(); }
});

test('provider failure remains an error through the real browser graph', { timeout: 30_000 }, async t => {
  class FailingProvider extends FixtureModel {
    override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
      this.calls.push(options);
      throw new Error('review-controlled-provider-error');
    }
  }
  const { host, dispose } = await startGraphHost(new FailingProvider());
  let browser: Awaited<ReturnType<typeof createBrowserTestClient>> | undefined;
  t.after(async () => { await browser?.dispose(); await dispose(); });
  browser = await createBrowserTestClient(host);
  await waitFor(browser.services.connection.generation, value => value !== undefined);
  const id = await browser.services.sessions.create();
  const reference = browser.services.sessions.retain(id, { source: 'assistantView' });
  try {
    const binding = await reference.ready;
    const submission = binding.session.beginSubmission({ mode: 'queue', text: 'failure-case', attachments: [] });
    assert.equal((await binding.session.prompt([{ type: 'text', text: 'failure-case' }], 'queue', undefined, submission.requestId)).ok, true);
    await waitFor(binding.eventSource, state => state.entries.some(entry => entry.event.type === 'turn/end'));
    const terminal = binding.eventSource.getSnapshot().entries.findLast(entry => entry.event.type === 'turn/end')?.event;
    assert.equal(terminal?.type === 'turn/end' ? terminal.data.reason.kind : undefined, 'error');
    await waitFor(binding.session, state => state.lastAgentError?.includes('review-controlled-provider-error') === true);
  } finally { reference.release(); }
});

test('missing application scripts fail startup without a replacement service', { timeout: 30_000 }, async t => {
  const { host, fixture, dispose } = await startGraphHost();
  t.after(dispose);
  await assert.rejects(createBrowserTestClient(host, { failApplication: true }), error => {
    const failure = error as { code?: string; cause?: { code?: string } };
    assert.ok(['STARTUP_CLIENT_UNAVAILABLE', 'STARTUP_PLUGIN_UNAVAILABLE'].includes(failure.code ?? failure.cause?.code ?? ''));
    return true;
  });
  assert.equal(fixture.calls.length, 0);
});

test('missing official Host injections refuse page startup before any RPC', async t => {
  const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>', { runScripts: 'dangerously' });
  t.after(() => dom.window.close());
  const script = dom.window.document.createElement('script');
  script.textContent = await readFile(new URL('../browser/shell.js', import.meta.url), 'utf8');
  dom.window.document.head.append(script);
  const shell = dom.window.AegisAssistantPage as typeof BrowserShell;
  assert.equal(typeof dom.window.process, 'undefined');
  assert.equal(typeof dom.window.require, 'undefined');
  let calls = 0;
  await assert.rejects(shell.bootAssistantPage({
    async fetch() { calls++; throw new Error('must not dispatch'); },
  }), error => {
    assert.equal((error as { code: string }).code, 'STARTUP_CLIENT_UNAVAILABLE');
    assert.match(String(error), /助手界面未能准备/); return true;
  });
  assert.equal(calls, 0);
});

test('rejected concurrent boot preserves the first transport binding', { timeout: 30_000 }, async t => {
  const { host, dispose } = await startGraphHost();
  let browser: Awaited<ReturnType<typeof createBrowserTestClient>> | undefined;
  t.after(async () => { await browser?.dispose(); await dispose(); });
  browser = await createBrowserTestClient(host, { concurrentBoot: true });
  assert.match(browser.bootProbe.duplicateError ?? '', /called after module-system boot/);
  await waitFor(browser.services.connection.generation, value => value !== undefined, 'first boot transport');
  await browser.services.sessions.create();
  assert.ok(browser.bootProbe.calls.A > 0);
  assert.equal(browser.bootProbe.calls.B, 0);
});
