import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'node:http';
import { probeModel, ModelProbeError } from '../src/host/model-probe.ts';

test('draft connection test calls the real HTTP adapter, reports safe errors and cancels its own request', { timeout: 15_000 }, async t => {
  let mode: 'ok' | 'auth' | 'empty' | 'hold' = 'ok';
  const received = Promise.withResolvers<void>(), closed = Promise.withResolvers<void>();
  const requests: { authorization?: string; messages: unknown[] }[] = [];
  const server = createServer(async (request, response) => {
    let body = ''; for await (const chunk of request) body += chunk;
    const parsed = JSON.parse(body); requests.push({ authorization: request.headers.authorization, messages: parsed.messages });
    if (mode === 'auth') { response.writeHead(401, { 'content-type': 'application/json' }); response.end('{"error":{"message":"TEST_ONLY_PRIVATE_PROVIDER_BODY"}}'); return; }
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    if (mode === 'hold') { response.flushHeaders(); response.on('close', () => closed.resolve()); received.resolve(); return; }
    response.end('data: ' + JSON.stringify({ id: 'probe', object: 'chat.completion.chunk', model: 'fixture',
      choices: [{ index: 0, delta: { role: 'assistant', content: mode === 'empty' ? '' : 'OK' }, finish_reason: 'stop' }] }) + '\n\ndata: [DONE]\n\n');
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const port = (server.address() as { port: number }).port;
  const draft = { api: 'openai-completions', baseURL: `http://127.0.0.1:${port}/v1`, model: 'fixture', apiKey: 'TEST_ONLY_DRAFT_KEY', contextWindow: 4096 };
  await assert.rejects(probeModel(draft, AbortSignal.abort('TEST_ONLY_PRIVATE_CANCEL_REASON')),
    (error: unknown) => error instanceof ModelProbeError && error.code === 'CANCELLED' && !error.message.includes('TEST_ONLY_PRIVATE'));
  assert.equal(requests.length, 0);
  await assert.rejects(probeModel({ ...draft, api: 'not-an-api' }),
    (error: unknown) => error instanceof ModelProbeError && error.code === 'INVALID_CONFIG');
  assert.equal(requests.length, 0);
  const result = await probeModel(draft);
  assert.ok(result.elapsedMs >= 0); assert.deepEqual(Object.keys(result), ['elapsedMs']);
  assert.equal(requests[0]?.authorization, 'Bearer TEST_ONLY_DRAFT_KEY');
  assert.equal(requests[0]?.messages.length, 1, 'the probe must contain only its fixed test text');
  assert.match(JSON.stringify(requests[0]?.messages), /Reply with OK/);
  await assert.rejects(probeModel({ ...draft, apiKey: '' }),
    (error: unknown) => error instanceof ModelProbeError && error.code === 'INVALID_CONFIG');
  assert.equal(requests.length, 1, 'missing keys must not borrow an ambient credential');
  mode = 'auth';
  await assert.rejects(probeModel(draft), (error: unknown) => error instanceof ModelProbeError
    && error.code === 'AUTH' && !error.message.includes('TEST_ONLY_PRIVATE_PROVIDER_BODY') && !error.message.includes(draft.apiKey));
  mode = 'empty';
  await assert.rejects(probeModel(draft), (error: unknown) => error instanceof ModelProbeError && error.code === 'EMPTY_RESPONSE');
  mode = 'hold'; const cancel = new AbortController();
  const pending = probeModel(draft, cancel.signal);
  const rejected = assert.rejects(pending, (error: unknown) => error instanceof ModelProbeError && error.code === 'CANCELLED');
  await received.promise; cancel.abort(); await rejected; await closed.promise;
  assert.equal(requests.length, 4, 'testing and cancellation must never retry a model request');
});

test('connection confirmation accepts normal reasoning-only output, but never an empty, failed or cancelled stream', { timeout: 15_000 }, async t => {
  let mode = 'reason-stop', count = 0;
  const received = Promise.withResolvers<void>();
  const server = createServer(async (request, response) => {
    let body = ''; for await (const chunk of request) body += chunk;
    ++count;
    const parsed = JSON.parse(body);
    assert.equal(parsed.max_tokens ?? parsed.max_completion_tokens, 64, JSON.stringify(parsed));
    if (mode === 'json' || mode === 'interrupted') {
      assert.equal(parsed.stream, true);
      response.writeHead(200, {'content-type': mode === 'json' ? 'application/json' : 'text/event-stream'});
      response.end(mode === 'json' ? JSON.stringify({choices:[{message:{role:'assistant',content:'TEST_ONLY_PRIVATE'},finish_reason:'stop'}]})
        : 'data: {"choices":[{"index":0,"delta":{"content":"TEST_ONLY_PRIVATE"}}]}\n\n');
      return;
    }
    if (mode === '401' || mode === '403' || mode === '400') {
      response.writeHead(Number(mode), {'content-type': 'application/json'});
      response.end(JSON.stringify({error: {message: 'TEST_ONLY_PRIVATE_RESPONSE'}})); return;
    }
    response.writeHead(200, {'content-type': 'text/event-stream'});
    const event = (delta: object, finish_reason: string|null = null) => 'data: ' + JSON.stringify({
      id: 'controlled', object: 'chat.completion.chunk', model: 'fixture',
      choices: [{index: 0, delta, finish_reason}],
    }) + '\n\n';
    response.write(event({role: 'assistant', reasoning_content: mode === 'blank' ? '  \n ' : mode === 'empty' ? '' : 'TEST_ONLY_PRIVATE_REASONING'}));
    if (mode === 'cancel') {response.flushHeaders(); received.resolve(); return;}
    if (mode === 'error') {
      response.end('data: ' + JSON.stringify({error: {message: 'TEST_ONLY_PRIVATE_LATE_ERROR'}}) + '\n\n'); return;
    }
    response.end(event({}, mode === 'reason-stop' ? 'stop' : 'length') + 'data: [DONE]\n\n');
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {server.closeAllConnections(); server.close();});
  // The official adapter reserves 4096 context tokens; use the settings form's
  // fallback capacity so that the actual wire probe retains its 64-token cap.
  const draft = {api: 'openai-completions', baseURL: `http://127.0.0.1:${(server.address() as {port: number}).port}/v1`, model: 'fixture', apiKey: 'TEST_ONLY_DRAFT_KEY', contextWindow: 32768};
  for (mode of ['reason-stop', 'reason-length']) {
    const result = await probeModel(draft);
    assert.deepEqual(Object.keys(result), ['elapsedMs'], 'connection confirmation must not expose reasoning');
    assert.ok(result.elapsedMs >= 0);
  }
  for (mode of ['json', 'interrupted']) {
    await assert.rejects(probeModel(draft), (error: unknown) => error instanceof ModelProbeError
      && error.code === 'INCOMPLETE_STREAM' && error.message.includes('流式')
      && !/TEST_ONLY_PRIVATE|地址或网络/.test(error.message));
  }
  for (mode of ['blank', 'empty', 'error', '401', '403', '400']) {
    await assert.rejects(probeModel(draft), (error: unknown) => error instanceof ModelProbeError
      && !error.message.includes('TEST_ONLY_PRIVATE')
      && (['401', '403'].includes(mode) ? error.code === 'AUTH'
        : mode === '400' ? String(error.code) === 'REQUEST_REJECTED'
          : ['blank', 'empty'].includes(mode) ? error.code === 'EMPTY_RESPONSE' : error.code === 'TRANSPORT'));
  }
  mode = 'cancel'; const cancel = new AbortController();
  const pending = probeModel(draft, cancel.signal);
  const rejected = assert.rejects(pending, (error: unknown) => error instanceof ModelProbeError && error.code === 'CANCELLED');
  await received.promise; cancel.abort(); await rejected;
  assert.equal(count, 11, 'a failed probe must not automatically try another model or retry');
});
