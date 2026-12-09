import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { test, type TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { DocsGPTClient } from '../src/documents/docsgpt.ts';

const agentId = '05bf029e-32fc-4d82-abd6-f5eac693a9e1';
const taskId = '1728f160-672b-4cae-a2a7-5cef06cedb42';
const attachmentId = 'de7bbfa1-92fc-438d-ac45-031d53d8342b';
const messageId = 'd4ff82ad-8e55-423a-a4b9-aa3d78c6c9a2';
const conversationIds = ['f71263bb-04d6-4515-8e5b-3ecbdfd3cb5f', '8b5184c7-8a45-4ccb-89d1-e3c06473459e'];
const token = 'fixture-header.fixture-payload.fixture-signature';
const modelId = 'fixture-model:1';
const textModel = { id: modelId, enabled: true, supports_tools: true, supported_attachment_types: [] };
const draftAgent = {
  id: agentId, agent_type: 'classic', status: 'draft', tools: [], sources: [],
  models: [modelId], default_model_id: modelId,
};
const input = {
  agentId,
  modelId,
  question: 'Read the original document.',
  files: [{ name: 'original.txt', data: new TextEncoder().encode('Original document bytes.') }],
};

type Handler = (request: IncomingMessage, response: ServerResponse) => unknown;

async function serve(t: TestContext, handle: Handler): Promise<string> {
  const errors: unknown[] = [];
  const server = createServer((request, response) => {
    void Promise.resolve().then(() => handle(request, response)).catch(error => {
      errors.push(error);
      if (!response.headersSent) response.writeHead(500);
      response.end();
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve());
      server.closeAllConnections();
    });
    assert.deepEqual(errors, []);
  });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  return `http://127.0.0.1:${address.port}`;
}

function json(response: ServerResponse, body: unknown, status = 200): void {
  response.writeHead(status, { 'content-type': 'application/json' });
  response.end(JSON.stringify(body));
}

async function body(request: IncomingMessage): Promise<string> {
  const parts: Uint8Array[] = [];
  for await (const part of request) parts.push(part);
  return Buffer.concat(parts).toString('utf8');
}

function sse(response: ServerResponse): void {
  response.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8' });
  response.flushHeaders();
}

function packet(response: ServerResponse, value: unknown): void {
  response.write(`data: ${JSON.stringify(value)}\r\n\r\n`);
}

interface FixtureOptions {
  agent?: typeof draftAgent;
  models?: (response: ServerResponse) => void;
  status?: (poll: number) => unknown;
  stream?: (response: ServerResponse, run: number) => void | Promise<void>;
  onCancel?: (response: ServerResponse) => void;
}

async function fixture(t: TestContext, options: FixtureOptions = {}) {
  const streams: unknown[] = [];
  let polls = 0;
  let uploads = 0;
  let modelChecks = 0;
  let cancelRequests = 0;
  const origin = await serve(t, async (request, response) => {
    if (request.url === '/api/generate_token') {
      assert.equal(request.method, 'GET');
      assert.equal(request.headers.authorization, undefined);
      return json(response, { token });
    }
    assert.equal(request.headers.authorization, `Bearer ${token}`);
    switch (request.url) {
      case '/api/models':
        assert.equal(request.method, 'GET');
        modelChecks++;
        if (options.models) return options.models(response);
        return json(response, { models: [textModel] });
      case '/api/create_agent': {
        assert.equal(request.method, 'POST');
        const posted = JSON.parse(await body(request));
        assert.equal(posted.agent_type, 'classic');
        assert.equal(posted.status, 'draft');
        assert.deepEqual(posted.tools, []);
        assert.deepEqual(posted.sources, []);
        assert.deepEqual(posted.models, [modelId]);
        assert.equal(posted.default_model_id, modelId);
        return json(response, { id: agentId }, 201);
      }
      case `/api/get_agent?id=${agentId}`:
        return json(response, options.agent ?? draftAgent);
      case '/api/store_attachment': {
        uploads++;
        assert.equal(request.method, 'POST');
        assert.match(request.headers['content-type'] ?? '', /^multipart\/form-data/);
        const uploaded = await body(request);
        assert.match(uploaded, /name="file"; filename="original\.txt"/);
        assert.match(uploaded, /Original document bytes\./);
        return json(response, { success: true, task_id: taskId, attachment_id: attachmentId });
      }
      case `/api/task_status?task_id=${taskId}`:
        polls++;
        return json(response, options.status?.(polls) ?? { status: 'SUCCESS', result: { attachment_id: attachmentId } });
      case '/stream': {
        assert.equal(request.method, 'POST');
        const posted = JSON.parse(await body(request));
        assert.deepEqual(posted, {
          agent_id: agentId, model_id: modelId, question: input.question, attachments: [attachmentId],
        });
        streams.push(posted);
        sse(response);
        if (options.stream) return options.stream(response, streams.length);
        packet(response, { type: 'message_id', message_id: messageId, conversation_id: conversationIds[streams.length - 1] });
        const unicode = Buffer.from('data: {"type":"answer","answer":"中文"}\r\n\r\n');
        const split = unicode.indexOf(Buffer.from('中')) + 1;
        response.write(unicode.subarray(0, split));
        response.write(unicode.subarray(split));
        packet(response, { type: 'source', source: [{ title: 'original.txt', page: 1 }] });
        packet(response, { type: 'end', attachments: [{ ref: 'F1', status: 'ready' }] });
        return response.end();
      }
      case `/api/messages/${messageId}/cancel`:
        assert.equal(request.method, 'POST');
        cancelRequests++;
        if (options.onCancel) return options.onCancel(response);
        return json(response, { success: true }, 202);
      default:
        assert.fail(`unexpected native endpoint ${request.url}`);
    }
  });
  return {
    origin, client: new DocsGPTClient(origin, token), streams,
    polls: () => polls, uploads: () => uploads, modelChecks: () => modelChecks, cancelRequests: () => cancelRequests,
  };
}

test('DocsGPT HTTP fixture provisions a scoped draft and requires a new stream for each research', async t => {
  const app = await fixture(t);
  const owner = await new DocsGPTClient(app.origin).createOwner();
  assert.equal(owner, token);
  assert.equal(await app.client.ensureAgent(modelId), agentId);

  for (const conversationId of conversationIds) {
    const result = await app.client.research(input);
    assert.equal(result.status, 'completed');
    assert.deepEqual(result, {
      status: 'completed', answer: '中文', sources: [{ title: 'original.txt', page: 1 }],
      messageId, conversationId, cancellation: 'not-attempted',
      attachments: [{ name: 'original.txt', status: 'ready', taskId, attachmentId }],
      attachmentManifest: [{ ref: 'F1', status: 'ready' }],
    });
  }
  assert.equal(app.streams.length, 2);
  assert.equal(app.modelChecks(), 2);
});

for (const { name, binding } of [
  { name: 'unbound draft', binding: { default_model_id: '', models: [] } },
  { name: 'wrong default', binding: { default_model_id: 'other-model', models: [modelId] } },
  { name: 'wrong allowed model', binding: { default_model_id: modelId, models: ['other-model'] } },
  { name: 'multiple allowed models', binding: { default_model_id: modelId, models: [modelId, 'other-model'] } },
]) {
  test(`DocsGPT HTTP fixture rejects a stored agent with ${name} before uploading originals`, async t => {
    const app = await fixture(t, { agent: { ...draftAgent, ...binding } });
    const result = await app.client.research(input);
    assert.equal(result.status, 'failed');
    assert.match(result.reason, /stored DocsGPT agent does not match/);
    assert.equal(app.uploads(), 0);
    assert.equal(app.streams.length, 0);
  });
}

for (const [name, models] of [
  ['vision', [{ ...textModel, supported_attachment_types: ['image/png'] }]],
  ['missing attachment capabilities', [{ ...textModel, supported_attachment_types: undefined }]],
  ['missing tool support', [{ ...textModel, supports_tools: undefined }]],
  ['disabled', [{ ...textModel, enabled: false }]],
  ['duplicate', [textModel, textModel]],
  ['missing', []],
] as const) {
  test(`DocsGPT HTTP fixture rejects a ${name} route before uploading originals`, async t => {
    const app = await fixture(t, { models: response => json(response, { models }) });
    const result = await app.client.research(input);
    assert.equal(result.status, 'failed');
    if (result.status !== 'failed') assert.fail('Expected model capability validation failure');
    assert.match(result.reason, /enabled text-only model with tool support/);
    assert.equal(app.uploads(), 0);
    assert.equal(app.streams.length, 0);
  });
}

test('DocsGPT HTTP fixture applies the 30-second JSON deadline to a stalled body', { timeout: 3000 }, async t => {
  const originalTimeout = AbortSignal.timeout;
  t.mock.method(AbortSignal, 'timeout', (milliseconds: number) => originalTimeout(milliseconds === 30_000 ? 150 : milliseconds));
  let bodyStarted = false;
  const app = await fixture(t, { models: response => {
    response.writeHead(200, { 'content-type': 'application/json' });
    response.write('{"models":');
    bodyStarted = true;
  } });
  const result = await app.client.research(input);
  assert.equal(bodyStarted, true);
  assert.equal(result.status, 'failed');
  if (result.status !== 'failed') assert.fail('Expected the JSON request to fail on deadline');
  assert.equal(result.reason, 'DocsGPT JSON request timed out.');
  assert.equal(app.uploads(), 0);
});

test('DocsGPT HTTP fixture polls through transient SUCCESS with null attachment result', async t => {
  const app = await fixture(t, {
    status: count => count === 1 ? { status: 'SUCCESS', result: null }
      : { status: 'SUCCESS', result: { attachment_id: attachmentId } },
    stream: response => {
      assert.equal(app.polls(), 2);
      packet(response, { type: 'answer', answer: 'Verified only after the attachment is ready.' });
      packet(response, { type: 'end' });
      response.end();
    },
  });
  assert.equal((await app.client.research(input)).status, 'completed');
});

test('DocsGPT HTTP fixture rejects SUCCESS without a processed attachment ID', async t => {
  const app = await fixture(t, { status: () => ({ status: 'SUCCESS', result: { content: 'not a receipt' } }) });
  const result = await app.client.research(input);
  assert.equal(result.status, 'failed');
  assert.equal(result.attachments[0]?.status, 'failed');
  assert.equal(app.streams.length, 0);
});

for (const scenario of [
  { name: 'EOF without end', events: [], state: 'failed' },
  { name: 'pending approvals followed by end', events: [{ type: 'tool_calls_pending' }, { type: 'end' }], state: 'pending' },
  { name: 'unsettled tool followed by end', events: [
    { type: 'tool_call', data: { call_id: 'call-1', status: 'pending' } }, { type: 'end' },
  ], state: 'pending' },
  { name: 'error followed by end', events: [{ type: 'error', error: 'Private backend detail.' }, { type: 'end' }], state: 'failed' },
] as const) {
  test(`DocsGPT HTTP fixture treats ${scenario.name} as ${scenario.state}`, async t => {
    const app = await fixture(t, { stream: response => {
      packet(response, { type: 'answer', answer: 'Unconfirmed partial answer.' });
      for (const event of scenario.events) packet(response, event);
      response.end();
    } });
    const result = await app.client.research(input);
    assert.equal(result.status, scenario.state);
    assert.equal('answer' in result, false);
    assert.doesNotMatch(JSON.stringify(result), /Private backend detail|Unconfirmed partial answer/);
  });
}

for (const [name, disconnect, cancellation] of [
  ['EOF after message identity', (response: ServerResponse) => { response.end(); }, 'requested'],
  ['malformed event after message identity', (response: ServerResponse) => { response.end('data: invalid\n\n'); }, 'unknown'],
  ['transport error after message identity', async (response: ServerResponse) => { await delay(30); response.destroy(); }, 'requested'],
] as const) {
  test(`DocsGPT HTTP fixture cleans up a failed stream on ${name}`, { timeout: 3000 }, async t => {
    const app = await fixture(t, {
      stream: async response => {
        packet(response, { type: 'message_id', message_id: messageId });
        packet(response, { type: 'answer', answer: 'Unconfirmed partial answer.' });
        await disconnect(response);
      },
      onCancel: response => json(response, { success: cancellation === 'requested' }, cancellation === 'requested' ? 202 : 409),
    });
    const result = await app.client.research(input);
    assert.equal(result.status, 'failed');
    assert.equal(result.messageId, messageId);
    assert.equal(result.cancellation, cancellation);
    assert.equal(app.cancelRequests(), 1);
    assert.equal('answer' in result, false);
  });
}

test('DocsGPT HTTP fixture stops before message identity with no native cancellation claim', { timeout: 3000 }, async t => {
  const opened = Promise.withResolvers<void>();
  const app = await fixture(t, { stream: () => opened.resolve() });
  const controller = new AbortController();
  const pending = app.client.research(input, controller.signal);
  await opened.promise;
  controller.abort();
  const result = await pending;
  assert.equal(result.status, 'stopped');
  assert.equal(result.cancellation, 'unknown');
  assert.equal(result.messageId, undefined);
  assert.equal('answer' in result, false);
  assert.equal(app.cancelRequests(), 0);
});

test('DocsGPT HTTP fixture forwards stop after message identity and discards late output', { timeout: 3000 }, async t => {
  const sent = Promise.withResolvers<void>();
  let stream: ServerResponse;
  const app = await fixture(t, {
    stream: response => {
      stream = response;
      packet(response, { type: 'message_id', message_id: messageId });
      sent.resolve();
    },
    onCancel: response => {
      packet(stream, { type: 'answer', answer: 'Late server output must be discarded.' });
      packet(stream, { type: 'end' });
      stream.end();
      json(response, { success: true }, 202);
    },
  });
  const controller = new AbortController();
  const pending = app.client.research(input, controller.signal);
  await sent.promise;
  await delay(30);
  controller.abort();
  const result = await pending;
  assert.equal(result.status, 'stopped');
  assert.equal(result.cancellation, 'requested');
  assert.equal(result.messageId, messageId);
  assert.equal('answer' in result, false);
  assert.equal(app.cancelRequests(), 1);
});

test('DocsGPT HTTP fixture does not claim a native stop from an invalid 202 body', { timeout: 3000 }, async t => {
  const sent = Promise.withResolvers<void>();
  const app = await fixture(t, {
    stream: response => {
      packet(response, { type: 'message_id', message_id: messageId });
      sent.resolve();
    },
    onCancel: response => json(response, { success: false }, 202),
  });
  const controller = new AbortController();
  const pending = app.client.research(input, controller.signal);
  await sent.promise;
  await delay(30);
  controller.abort();
  const result = await pending;
  assert.equal(result.status, 'stopped');
  assert.equal(result.cancellation, 'unknown');
  assert.equal(app.cancelRequests(), 1);
});

test('DocsGPT HTTP fixture blocks origin redirection without following it', async t => {
  let redirectsFollowed = 0;
  const otherOrigin = await serve(t, (_request, response) => {
    redirectsFollowed++;
    json(response, { token });
  });
  const origin = await serve(t, (_request, response) => {
    response.writeHead(307, { location: `${otherOrigin}/receive` });
    response.end();
  });
  assert.throws(() => new DocsGPTClient('https://example.invalid', token), /loopback/);
  assert.throws(() => new DocsGPTClient(`${origin}/unrelated-service`, token), /loopback/);
  await assert.rejects(new DocsGPTClient(origin).createOwner(), /Could not reach/);
  assert.equal(redirectsFollowed, 0);
});
