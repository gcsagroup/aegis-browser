import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { budgetPayload, remainingOutput } from '../src/host/token-budget.ts';
import { startAssistantHost } from '../src/host/host.ts';
import { companyHostOptions, parseCompanyModelConfig } from '../src/host/company-model.ts';
import { createAssistantMessage, createToolResultMessage, ReasoningEffortId, ToolCallId } from '@deepseek-ai/dsh-llm';
import type { GenerateOptions } from '@deepseek-ai/dsh-llm';
import { crc32, deflateSync } from 'node:zlib';
import { createTestClient } from './support/client.ts';
import { inProcessCarrier, publishedClientModules, waitFor } from './support/runtime.ts';
import { projectTranscript } from '../src/client/transcript.ts';

test('counter follows the standard API mount through a reverse-proxy prefix without probing other paths', async t => {
  const paths: string[] = [], counts: Record<string, unknown>[] = [];
  const server = createServer(async (request, response) => {
    paths.push(request.url!); let body = ''; for await (const chunk of request.setEncoding('utf8')) body += chunk;
    counts.push(JSON.parse(body)); response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ count: 12345, max_model_len: 65536 }));
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address(); assert.ok(address && typeof address === 'object');
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  const payload = { model: 'm', messages: [{ role: 'user', content: '完整输入' }], tools: [{ type: 'function', function: { name: 'test', parameters: { type: 'object' } } }] };
  for (const [path, expected] of [['/v1', '/tokenize'], ['/gateway/v1', '/gateway/tokenize'],
    ['/gateway/v1/', '/gateway/tokenize'], ['/gateway/v1///', '/gateway/tokenize'],
    ['/a%20b/nested/v1', '/a%20b/nested/tokenize'], ['/legacy-api', '/tokenize']]) {
    const result = await budgetPayload(payload, { baseURL: `http://127.0.0.1:${address.port}${path}`, model: 'm', contextWindow: 65536 }, 65536) as { max_tokens: number };
    assert.equal(paths.at(-1), expected); assert.equal(result.max_tokens, 49095);
    assert.deepEqual(counts.at(-1)?.messages, payload.messages); assert.deepEqual(counts.at(-1)?.tools, payload.tools);
  }
  assert.equal(paths.length, 6, 'one exact count request per input; no fallback or discovery traffic');
});

function image() {
  const chunk = (type: string, data: Buffer) => {
    const bytes = Buffer.concat([Buffer.from(type), data]), head = Buffer.alloc(4), tail = Buffer.alloc(4);
    head.writeUInt32BE(data.length); tail.writeUInt32BE(crc32(bytes)); return Buffer.concat([head, bytes, tail]);
  };
  const header = Buffer.alloc(13); header.writeUInt32BE(3000); header.writeUInt32BE(3000, 4); header[8] = 8; header[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.alloc((3000 * 4 + 1) * 3000))), chunk('IEND', Buffer.alloc(0))]);
}

test('remaining context uses full counts, respects explicit ceilings, and refuses zero/negative room', () => {
  assert.equal(remainingOutput(65536, 36887, 65536), 24553);
  assert.equal(remainingOutput(65536, 14915, 65536), 46525);
  assert.equal(remainingOutput(65536, 36887, 64), 64);
  for (const [input, room] of [[61438, 2], [61439, 1]] as const) assert.equal(remainingOutput(65536, input, 65536), room);
  for (const input of [61440, 61441, 65536]) assert.throws(() => remainingOutput(65536, input, 65536), /足够/);
  for (const input of [-1, 1.5, NaN, Infinity]) assert.throws(() => remainingOutput(65536, input, 65536));
});

test('official adapter budgets the final system, history, tools and thinking template; preserves caller caps', { timeout: 20_000 }, async t => {
  const counted: Record<string, any>[] = [], sent: Record<string, any>[] = [];
  let input = 36887, upstreamWindow = 65536;
  const server = createServer(async (request, response) => {
    // 汉字的 UTF-8 字节可能分散在多个请求块中，按流连续解码。
    let body = ''; for await (const chunk of request.setEncoding('utf8')) body += chunk;
    const value = JSON.parse(body);
    if (request.url === '/tokenize') { counted.push(value); response.writeHead(200, { 'content-type': 'application/json' }); response.end(JSON.stringify({ count: input, max_model_len: upstreamWindow })); return; }
    assert.equal(request.url, '/v1/chat/completions'); sent.push(value); response.writeHead(200, { 'content-type': 'text/event-stream' });
    response.end(`data: ${JSON.stringify({ id: 'fixture', model: 'fixture-model', choices: [{ index: 0, delta: { content: 'ok' }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`);
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  const address = server.address(); assert.ok(address && typeof address === 'object');
  const root = fileURLToPath(new URL('../.artifacts/token-budget-tests/', import.meta.url)); await mkdir(root, { recursive: true });
  const dataRoot = await mkdtemp(join(root, 'profile-'));
  const host = await startAssistantHost({ ...companyHostOptions(dataRoot, parseCompanyModelConfig({ baseURL: `http://127.0.0.1:${address.port}/v1`, model: 'fixture-model',
    authentication: 'none', contextWindow: 65536, thinking: 'chat-template',
    alternatives: [{ baseURL: `http://127.0.0.1:${address.port}/v1`, model: 'fixture-model', provider: 'capped',
      authentication: 'none', contextWindow: 65536, maxTokens: 256 }] })), contextualTitles: false });
  t.after(async () => { await host.fiber.dispose(); await rm(dataRoot, { recursive: true, force: true }); });
  const messages = [{ role: 'user' as const, content: [{ type: 'text' as const, text: '中文输入，包含上一轮网页和本轮内容。'.repeat(1000) }] }];
  const tools = [{ name: 'read', description: '完整工具定义'.repeat(100), parameters: { type: 'object', properties: { query: { type: 'string' } } } }];
  const run = async (reasoningEffort: 'off' | 'medium', maxTokens?: number) => {
    const chunks = []; for await (const chunk of host.llm.stream({ provider: 'aegis-company', model: 'fixture-model', system: '系统指令'.repeat(100), messages, tools, reasoningEffort: ReasoningEffortId(reasoningEffort),
      ...maxTokens === undefined ? {} : { maxTokens }, signal: AbortSignal.timeout(5000) })) chunks.push(chunk);
    return chunks;
  };
  await run('off'); assert.equal(sent[0]!.max_tokens, 24553);
  assert.deepEqual(counted[0]!.messages, sent[0]!.messages); assert.deepEqual(counted[0]!.tools, sent[0]!.tools);
  assert.deepEqual(counted[0]!.chat_template_kwargs, { enable_thinking: false });
  assert.equal(counted[0]!.messages[0].role, 'system');
  input = 14915; await run('medium'); assert.equal(sent[1]!.max_tokens, 46525);
  assert.deepEqual(counted[1]!.chat_template_kwargs, { enable_thinking: true });
  await run('off', 64); assert.equal(sent[2]!.max_tokens, 64, 'title/caller cap survives final correction');
  upstreamWindow = 20000; await run('off'); assert.equal(sent[3]!.max_tokens, 989, 'smaller actual service window wins');
  input = 61440; upstreamWindow = 65536; const failed = await run('off');
  assert.equal(sent.length, 4, 'no inference when reserve/output room is exhausted');
  assert.ok(failed.some(chunk => chunk.type === 'finish' && chunk.reason.kind === 'error' && chunk.reason.failure.code === 'CONTEXT_WINDOW_EXCEEDED'));
  input = 1000;
  for await (const _ of host.llm.stream({ provider: 'capped', model: 'fixture-model', messages })) { /* official configured default */ }
  assert.equal(sent[4]!.max_tokens, 256);
  const originalImage = image(), ref = await host.attachments.saveImage({ data: originalImage, mediaType: 'image/png' });
  const pictureMessages: GenerateOptions['messages'] = [{ role: 'user', content: [{ type: 'text', text: '图片问题' }, { type: 'image', attachment: ref }] }];
  for await (const _ of host.llm.stream({ provider: 'aegis-company', model: 'fixture-model', messages: pictureMessages })) { /* official image conversion */ }
  assert.deepEqual(counted.at(-1)!.messages, sent.at(-1)!.messages);
  const url = sent.at(-1)!.messages[0].content.find((part: any) => part.type === 'image_url').image_url.url;
  assert.ok(url.startsWith('data:image/'));
  assert.ok(url.split(',')[1] !== originalImage.toString('base64'), 'counter receives the officially normalized image, not original upload bytes');

  const observed = { sourceId: 'tab-1', documentId: '00000000-0000-0000-0000-000000000001',
    url: 'https://example.test/', ref: '00000000-0000-0000-0000-000000000002', status: 'observed',
    inputStopped: true, observationScope: 'viewport-with-unknown-geometry-and-ancestors',
    nodes: Array.from({ length: 40 }, (_, i) => ({ node_id: i + 1, label: `Node ${i}`,
      ...i === 0 ? {} : { in_viewport: i !== 1 }, is_disabled: i === 2, drag_endpoint_candidate: true })) };
  const original = JSON.stringify(observed);
  const callId = ToolCallId('fixture-observation'), toolName = 'browser_observe';
  const observedMessages: GenerateOptions['messages'] = [...messages,
    createAssistantMessage({ source: { provider: 'aegis-company', model: 'fixture-model' },
      content: [{ type: 'tool-call', id: callId, name: toolName, arguments: JSON.stringify({ source_id: observed.sourceId }) }] }),
    createToolResultMessage({ callId, isError: false, content: [{ type: 'text', text: original }] })];
  for await (const _ of host.llm.stream({ provider: 'aegis-company', model: 'fixture-model', messages: observedMessages,
    tools: [{ name: toolName, description: 'observe', parameters: { type: 'object', properties: {} } }] })) { /* fixture response */ }
  assert.deepEqual(counted.at(-1)!.messages, sent.at(-1)!.messages);
  const toolResult = sent.at(-1)!.messages.find((row: { role: string }) => row.role === 'tool');
  assert.ok(toolResult);
  assert.ok(Buffer.byteLength(toolResult.content) < Buffer.byteLength(original), 'official outbound observation should be encoded');
  const { nodeDefaults, nodeDefaultsNote: _note, nodes, ...metadata } = JSON.parse(toolResult.content);
  assert.deepEqual(nodeDefaults, { in_viewport: true, is_disabled: false, drag_endpoint_candidate: true });
  const restored = nodes.map((node: Record<string, unknown>) => {
    const copy = { ...node };
    for (const [key, value] of Object.entries(nodeDefaults)) {
      if (copy[key] === null) delete copy[key];
      else if (!Object.hasOwn(copy, key)) copy[key] = value;
    }
    return copy;
  });
  assert.deepEqual({ ...metadata, nodes: restored }, observed);
  assert.equal((observedMessages.at(-1)!.content[0] as { text: string }).text, original);

  for await (const _ of host.llm.stream({ provider: 'aegis-company', model: 'fixture-model', messages: observedMessages, tools: [] })) { /* tool-free final */ }
  const finalCount = counted.at(-1)!, finalSend = sent.at(-1)!;
  for (const request of [finalCount, finalSend]) {
    assert.equal(Object.hasOwn(request, 'tools'), false);
    assert.equal(Object.hasOwn(request, 'tool_choice'), false);
    assert.equal(Object.hasOwn(request, 'parallel_tool_calls'), false);
    assert.equal(request.messages.find((row: { role: string }) => row.role === 'assistant').tool_calls[0].function.name, toolName);
    assert.equal(request.messages.find((row: { role: string }) => row.role === 'tool').content, toolResult.content);
  }
});

test('official Client stop aborts token counting; count failure sends no generation and a later turn recovers', { timeout: 20_000 }, async t => {
  let mode = 'hold', generated = 0;
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>(), disconnected = Promise.withResolvers<void>();
  const server = createServer(async (request, response) => {
    let body = ''; for await (const chunk of request.setEncoding('utf8')) body += chunk;
    if (request.url === '/tokenize') {
      if (mode === 'hold') { response.once('close', () => disconnected.resolve()); entered.resolve(); await release.promise; }
      if (mode === 'fail') { response.writeHead(500); response.end('PRIVATE ERROR'); return; }
      response.writeHead(200, { 'content-type': 'application/json' }); response.end(JSON.stringify({ count: mode === 'overflow' ? 61440 : 1000, max_model_len: 65536 })); return;
    }
    generated++; response.writeHead(200, { 'content-type': 'text/event-stream' });
    response.end(`data: ${JSON.stringify({ id: 'recovery', model: 'm', choices: [{ index: 0, delta: { content: 'recovered' }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`);
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve)); const address = server.address(); assert.ok(address && typeof address === 'object');
  t.after(async () => { release.resolve(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); });
  const root = fileURLToPath(new URL('../.artifacts/token-budget-tests/', import.meta.url)); await mkdir(root, { recursive: true }); const dataRoot = await mkdtemp(join(root, 'cancel-'));
  const host = await startAssistantHost({ ...companyHostOptions(dataRoot, parseCompanyModelConfig({ baseURL: `http://127.0.0.1:${address.port}/v1`,
    model: 'm', authentication: 'none', contextWindow: 65536 })), contextualTitles: false });
  const carrier = inProcessCarrier(host), client = await createTestClient(carrier.transport, publishedClientModules());
  t.after(async () => { await client.dispose(); carrier.dispose(); await host.fiber.dispose(); await rm(dataRoot, { recursive: true, force: true }); });
  await waitFor(client.connection.generation, value => value !== undefined);
  const id = await client.sessions.create(), reference = client.sessions.retain(id, { source: 'assistantView' }), binding = await reference.ready;
  t.after(() => reference.release());
  const end = (turn: number) => binding.eventSource.getSnapshot().entries.findLast(row => row.event.type === 'turn/end' && row.event.data.turn === turn)?.event;
  const send = async () => { const text = '计数取消测试', submission = binding.session.beginSubmission({ mode: 'queue', text, attachments: [] });
    assert.equal((await binding.session.prompt([{ type: 'text', text }], 'queue', undefined, submission.requestId)).ok, true); };
  const finish = async (turn: number, kind: string) => { await waitFor(binding.eventSource, () => !!end(turn));
    const event = end(turn); assert.equal(event?.type === 'turn/end' ? event.data.reason.kind : undefined, kind); await waitFor(binding.session, state => !state.running); };
  await send(); await entered.promise; assert.equal((await binding.session.cancel()).ok, true); await finish(1, 'aborted');
  await Promise.race([disconnected.promise, delay(3000).then(() => { throw Error('counter HTTP did not abort'); })]);
  release.resolve(); await delay(20); assert.equal(generated, 0, 'late count response cannot start inference');
  mode = 'fail'; await send(); await finish(2, 'error'); assert.equal(generated, 0);
  mode = 'overflow'; await send(); await finish(3, 'error'); assert.equal(generated, 0);
  const overflow = end(3); assert.equal(overflow?.type === 'turn/end' && overflow.data.reason.kind === 'error'
    ? overflow.data.reason.error.code : undefined, 'CONTEXT_WINDOW_EXCEEDED');
  const projected = projectTranscript(binding.eventSource.getSnapshot().entries.map(row => row.event));
  assert.match(projected.rows.filter(row => row.kind === 'turn').find(row => row.turn === 3)!.notice, /上下文空间/);
  mode = 'good'; await send(); await finish(4, 'completed'); assert.equal(generated, 1);
});

test('token count failures, redirects and cancellation never proceed with an estimated budget', { timeout: 15_000 }, async t => {
  let mode = 'bad-json', entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const server = createServer(async (_request, response) => {
    if (mode === 'hold') { entered.resolve(); await release.promise; }
    if (mode === 'redirect') { response.writeHead(302, { location: 'http://example.invalid/collect' }); response.end(); return; }
    if (mode === 'http-error') { response.writeHead(500); response.end('PRIVATE BODY'); return; }
    response.writeHead(200, { 'content-type': 'application/json' }); response.end(mode === 'bad-json' ? 'PRIVATE MALFORMED' : JSON.stringify({ count: -1, max_model_len: 65536 }));
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve)); const address = server.address(); assert.ok(address && typeof address === 'object');
  t.after(async () => { release.resolve(); await new Promise<void>(resolve => server.close(() => resolve())); });
  const route = { baseURL: `http://127.0.0.1:${address.port}/v1`, model: 'm', contextWindow: 65536 }, payload = { model: 'm', messages: [{ role: 'user', content: 'test' }], max_tokens: 60000 };
  for (mode of ['bad-json', 'bad-count', 'http-error', 'redirect']) await assert.rejects(budgetPayload(payload, route, 65536), error => error instanceof Error && !error.message.includes('PRIVATE'));
  mode = 'hold'; const stop = new AbortController(), promise = budgetPayload(payload, route, 65536, stop.signal); await entered.promise; stop.abort(new Error('user-stop'));
  await assert.rejects(promise, /user-stop/); release.resolve(); await delay(10);
  assert.equal(payload.max_tokens, 60000, 'counting never mutates the caller payload');
});
