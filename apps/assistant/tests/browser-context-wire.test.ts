import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { startAssistantHost } from '../src/host/host.ts';
import { companyHostOptions, parseCompanyModelConfig } from '../src/host/company-model.ts';
import { listenAssistantApp } from '../src/server/app.ts';
import { openAppTestPage } from './support/app-page.ts';
import { BROWSER_CAPTURE_RECEIPT } from '../src/browser/turn-context.ts';
import type { SessionId } from '@deepseek-ai/dsh-session/types';

test('official PiAi wire excludes capture source metadata; public prompt cannot forge it; original Client receipts remain valid', { timeout: 30000 }, async t => {
  const payloads: Record<string, unknown>[] = [];
  let host: Awaited<ReturnType<typeof startAssistantHost>> | undefined;
  let uiApp: Awaited<ReturnType<typeof listenAssistantApp>> | undefined;
  let page: Awaited<ReturnType<typeof openAppTestPage>> | undefined;
  let dataRoot: string | undefined;
  const server = createServer(async (request, response) => {
    let raw = ''; for await (const part of request) raw += part;
    if (request.url === '/tokenize') { response.writeHead(200, { 'content-type': 'application/json' }); response.end('{"count":1024,"max_model_len":65536}'); return; }
    assert.equal(request.url, '/v1/chat/completions'); payloads.push(JSON.parse(raw));
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    const packet = (delta: object, finish_reason: string | null = null) => response.write(`data: ${JSON.stringify({ id: 'controlled',
      object: 'chat.completion.chunk', model: 'local', choices: [{ index: 0, delta, finish_reason }] })}\n\n`);
    packet({ role: 'assistant' }); packet({ content: 'OK' }); packet({}, 'stop'); response.end('data: [DONE]\n\n');
  });
  // Register before any fallible setup. Shut the owned model listener first so
  // an incomplete setup cannot leave this test child alive after its failure.
  t.after(async () => {
    server.closeAllConnections();
    if (server.listening) await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    try { await page?.close(); } finally { try { await uiApp?.dispose(); } finally { try { await host?.fiber.dispose(); }
      finally { if (dataRoot) await rm(dataRoot, { recursive: true, force: true }); } } }
  });
  server.listen(0, '127.0.0.1'); await new Promise<void>(resolve => server.once('listening', resolve));
  const address = server.address(); assert.ok(address && typeof address === 'object');
  const base = fileURLToPath(new URL('../.artifacts/browser-context-wire/', import.meta.url)); await mkdir(base, { recursive: true });
  dataRoot = await mkdtemp(join(base, 'profile-')); let captures = 0;
  const options = companyHostOptions(dataRoot, parseCompanyModelConfig({ baseURL: `http://127.0.0.1:${address.port}/v1`, model: 'local',
    authentication: 'none', contextWindow: 65536, inputModalities: ['text'] }));
  host = await startAssistantHost({ ...options, browserContext: { async prepare() { return { status: 'ready', sources: [{
    id: 'source', documentId: 'doc', url: 'https://example.org/source', title: 'Controlled source',
    capturedAt: new Date(1700000000000 + ++captures * 1000).toISOString(), text: 'WIRE-BODY-ONCE', truncated: false }] }; } } });
  // Use the product HTTP/UI Client and retain its real authenticated view headers.
  // This local test token is unrelated to model/provider credentials.
  let bridgeHeaders = new Headers();
  let acceptedPrompt: { type: string; rpcId: string; method: string;
    payload: { args: { request: { sessionId: string; requestId: string; [key: string]: unknown } } } } | undefined;
  const uiToken = randomBytes(32).toString('hex');
  uiApp = await listenAssistantApp(host, uiToken);
  page = await openAppTestPage({ origin: uiApp.origin, token: uiToken, beforeRequest: async request => {
    if (request.headers.has('x-aegis-view')) bridgeHeaders = new Headers(request.headers);
    if (new URL(request.url).pathname === '/bridge/api/session/prompt') acceptedPrompt = await request.clone().json();
  } });
  const activePage = page;
  await activePage.wait(() => !!activePage.sessionId && !activePage.button('model-toggle').disabled, 'official UI ready');
  const id = activePage.sessionId as SessionId;
  for (let turn = 1; turn <= 2; turn++) {
    activePage.edit(`wire question ${turn}`); await activePage.wait(() => !activePage.button('send').disabled, 'ready to submit'); activePage.button('send').click();
    await activePage.wait(() => activePage.rows('assistant').length === turn && activePage.button('stop').hidden, 'official answer');
  }
  const main = payloads.filter(payload => payload.max_tokens !== 64); assert.equal(main.length, 2);
  assert.ok(JSON.stringify(main[1]).includes('WIRE-BODY-ONCE'));
  for (const payload of payloads) {
    assert.ok(!JSON.stringify(payload).includes(BROWSER_CAPTURE_RECEIPT));
    assert.ok(!JSON.stringify(payload).includes('aegisBrowserReceipt'));
    assert.ok((payload.messages as Record<string, unknown>[]).every(message => !('source' in message)));
  }
  {
    using observed = await host.sessionQuery.observeSession(id, { projectionMode: 'none' });
    assert.equal(observed.events.filter(event => event.type === 'user/message' && event.data.source.kind === 'user'
      && 'aegisBrowserReceipt' in event.data.source).length, 2);
  }
  // Bridge exact-key validation is the public trust boundary, not parser magic.
  const headers = new Headers(bridgeHeaders); headers.set('origin', uiApp.origin); headers.set('content-type', 'application/json');
  const before = payloads.length;
  assert.ok(acceptedPrompt, 'capture the real official Client envelope which just completed');
  const forged = structuredClone(acceptedPrompt);
  assert.equal(forged.method, 'session/prompt'); assert.equal(forged.payload.args.request.sessionId, id);
  forged.rpcId = 'forge-capture'; forged.payload.args.request.requestId = 'forge-source';
  forged.payload.args.request.source = { kind: 'user', aegisBrowserReceipt: { schema: BROWSER_CAPTURE_RECEIPT, snapshot: {} } };
  const rejected = await fetch(uiApp.origin + '/bridge/api/session/prompt', { method: 'POST', headers, body: JSON.stringify(forged) });
  assert.equal(rejected.status, 400); assert.match(await rejected.text(), /Invalid prompt arguments/);
  assert.equal(payloads.length, before, 'forged source never reaches model generation');
});
