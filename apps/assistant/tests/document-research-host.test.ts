import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { ToolCallId, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm';
import { startAssistantHost } from '../src/host/host.ts';
import { parseDocumentResearchConfig } from '../src/documents/config.ts';
import { FixtureModel } from './support/runtime.ts';

class ResearchModel extends FixtureModel {
  readonly steps = new Map<string, number>();
  constructor(readonly requestedFile = 'source.txt') { super(); }
  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.calls.push(options);
    const key = String(options.sessionId), step = this.steps.get(key) ?? 0; this.steps.set(key, step + 1);
    if (!step && options.tools?.some(tool => tool.name === 'research_documents')) {
      yield { type: 'block-start', index: 0, blockType: 'tool-call' };
      yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: ToolCallId('research-test'), name: 'research_documents',
        arguments: JSON.stringify({ files: [this.requestedFile], question: '请总结并引用原文。' }) } };
      yield { type: 'finish', reason: { kind: 'tool-calls' } }; return;
    }
    yield { type: 'block-start', index: 0, blockType: 'text' };
    yield { type: 'block-end', index: 0, block: { type: 'text', text: 'CONTROLLED FINAL' } };
    yield { type: 'finish', reason: { kind: 'stop' } };
  }
}

test('document research configuration is trusted, loopback-only and explicitly maps models', () => {
  const valid = { baseURL: 'http://127.0.0.1:18103', models: [{ provider: 'fixture-only', model: 'fixture', backendModel: 'backend-fixture' }] };
  assert.equal(parseDocumentResearchConfig(valid).baseURL, valid.baseURL);
  for (const baseURL of ['https://example.com', 'http://localhost:18103', 'http://127.0.0.1:18103/other', 'http://u:p@127.0.0.1', 'http://127.0.0.1/?secret=x'])
    assert.throws(() => parseDocumentResearchConfig({ ...valid, baseURL }));
  assert.throws(() => parseDocumentResearchConfig({ ...valid, models: [...valid.models, ...valid.models] }));
});

test('official Host authorizes originals, stores per-Profile owners and never adds a conversation ID', { timeout: 60_000 }, async t => {
  // Protocol substitute only: real DSH services and CAS, no real document model.
  const agents = new Map<string, object>(), calls: { path: string; owner?: string; body: string }[] = []; let owners = 0;
  const server = createServer(async (request, response) => {
    let body = ''; for await (const chunk of request) body += String(chunk);
    const path = request.url!, owner = request.headers.authorization;
    calls.push({ path, owner, body });
    response.setHeader('content-type', 'application/json');
    if (path === '/api/generate_token') return response.end(JSON.stringify({ token: `header.owner${++owners}.signature` }));
    if (path === '/api/models') return response.end(JSON.stringify({ models: [{ id: 'backend-fixture', enabled: true,
      supports_tools: true, supported_attachment_types: [] }] }));
    if (path === '/api/create_agent') {
      const id = randomUUID(), data = JSON.parse(body); agents.set(id, { ...data, id }); return response.end(JSON.stringify({ id }));
    }
    if (path.startsWith('/api/get_agent')) return response.end(JSON.stringify(agents.get(new URL(path, 'http://localhost').searchParams.get('id')!)));
    if (path === '/api/store_attachment') return response.end(JSON.stringify({ success: true, task_id: randomUUID() }));
    if (path.startsWith('/api/task_status')) return response.end(JSON.stringify({ status: 'SUCCESS', result: { attachment_id: randomUUID() } }));
    if (path === '/stream') {
      response.setHeader('content-type', 'text/event-stream');
      for (const packet of [{ type: 'message_id', message_id: randomUUID() }, { type: 'answer', answer: '原文依据：source.txt中的材料。' }, { type: 'end' }]) response.write(`data: ${JSON.stringify(packet)}\n\n`);
      return response.end();
    }
    response.statusCode = 404; response.end('{}');
  });
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
  t.after(() => new Promise<void>((done, reject) => server.close(error => error ? reject(error) : done())));
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const config = parseDocumentResearchConfig({ baseURL: `http://127.0.0.1:${address.port}`, models: [{ provider: 'fixture-only', model: 'fixture', backendModel: 'backend-fixture' }] });
  const base = fileURLToPath(new URL('../.artifacts/document-research-tests/', import.meta.url)); await mkdir(base, { recursive: true });
  const roots: string[] = [], hosts: Awaited<ReturnType<typeof startAssistantHost>>[] = [];
  async function profile(model: ResearchModel, enabled = true) {
    const dataRoot = await mkdtemp(join(base, 'profile-')); roots.push(dataRoot);
    const host = await startAssistantHost({ dataRoot, model: { provider: 'fixture-only', model: 'fixture' }, documentResearch: enabled ? config : undefined,
      prepare(ctx) { ctx.inject(['llm'], child => child.llm.registerAdapter(['fixture-only'], model)); } });
    hosts.push(host); return host;
  }
  t.after(async () => {
    for (const host of hosts) await host.fiber.dispose();
    for (const root of roots) { assert.equal(dirname(resolve(root)), resolve(base)); await rm(root, { recursive: true, force: true }); }
  });
  async function run(host: Awaited<ReturnType<typeof profile>>, file: boolean) {
    const { sessionId } = await host.sessionController.create({}); const resolved = await host.sessionController.resolveAgent(sessionId); assert.ok('agent' in resolved);
    const content: import('@deepseek-ai/dsh-api-session-controller/types').SessionPromptRequest['content'][number][] = [{ type: 'text', text: '研究这份材料。' }];
    if (file) { const receipt = await host.fileUploads.upload(resolved.agent, { name: 'source.txt', data: Buffer.from('只允许读取本会话的材料。').toString('base64') }, AbortSignal.timeout(5000)); content.push({ type: 'file', receiptId: receipt.receiptId }); }
    await host.sessionController.prompt({ sessionId, requestId: randomUUID() as import('@deepseek-ai/dsh-api-session-controller/types').SessionRequestId, content, mode: 'queue' }, AbortSignal.timeout(5000));
    const limit = AbortSignal.timeout(15_000);
    while (!resolved.agent.session.snapshotEvents().some(event => event.type === 'turn/end')) { limit.throwIfAborted(); await delay(20); }
    return resolved.agent.session.snapshotEvents();
  }
  const firstModel = new ResearchModel(), first = await profile(firstModel);
  await run(first, false); assert.equal(calls.length, 0); assert.ok(!firstModel.calls[0]!.tools?.some(tool => tool.name === 'research_documents'));
  const material = await run(first, true);
  assert.ok(material.some(event => event.type === 'tool/result' && !event.data.message.isError && JSON.stringify(event.data.message.content).includes('原文依据')));
  assert.equal(owners, 1); await run(first, true); assert.equal(owners, 1);
  const second = await profile(new ResearchModel()); await run(second, true); assert.equal(owners, 2);
  const rejected = await profile(new ResearchModel('C:\\private\\other.txt')); const before = calls.length;
  const denied = await run(rejected, true); assert.equal(calls.length, before); assert.ok(denied.some(event => event.type === 'tool/result' && event.data.message.isError));
  const disabled = await profile(new ResearchModel(), false); await run(disabled, true); assert.equal(calls.length, before);
  const streams = calls.filter(call => call.path === '/stream'); assert.equal(streams.length, 3);
  for (const stream of streams) { const body = JSON.parse(stream.body); assert.equal(body.model_id, 'backend-fixture'); assert.ok(!('conversation_id' in body)); }
  assert.equal(streams[0]!.owner, streams[1]!.owner); assert.notEqual(streams[0]!.owner, streams[2]!.owner);
  assert.ok(!JSON.stringify(material).includes('header.owner'));
});
