import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {createServer, type Server, type ServerResponse} from 'node:http';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {LlmError} from '@deepseek-ai/dsh-llm';
import {startAssistantHost} from '../src/host/host.ts';
import {createModelSettings} from '../src/host/model-settings.ts';
import type {AssistantProviderDraft, ModelSettingsResponse} from '../src/model-settings.ts';

const fakeKey = 'TEST_ONLY_DISCOVERY_KEY';
const secretMessage = 'http://private.invalid/SECRET_PATH ' + fakeKey + ' STACK_SENTINEL PAYLOAD_SENTINEL';
const generic = /模型列表接口.*手动添加/;

async function setup(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'aegis-discovery-errors-'));
  const host = await startAssistantHost({dataRoot: root, skills: false, contextualTitles: false});
  const manager = createModelSettings(host), servers: Server[] = [];
  t.after(async () => {
    try {
      for (const server of servers) {
        server.closeAllConnections();
        if (server.listening) await new Promise<void>(done => server.close(() => done()));
      }
    } finally {
      await host.fiber.dispose();
      assert.equal(dirname(resolve(root)), resolve(tmpdir()));
      await rm(root, {recursive: true, force: true});
    }
  });
  const draft = (baseURL: string): AssistantProviderDraft => ({
    name: '', api: 'openai-completions', baseURL, auth: 'key', apiKey: fakeKey, models: [],
  });
  const discover = (baseURL: string, signal?: AbortSignal) => manager.handle({op: 'discover', draft: draft(baseURL)}, signal);
  const serve = async (reply: (response: ServerResponse) => void) => {
    let calls = 0;
    const server = createServer((request, response) => {calls++; request.resume(); reply(response);});
    servers.push(server);
    await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
    const baseURL = 'http://127.0.0.1:' + (server.address() as {port: number}).port + '/v1';
    return {server, baseURL, get calls() {return calls;}};
  };
  const withFailure = async (error: unknown) => {
    const original = host.llm.discoverModels;
    // Public official discovery seam: controlled DNS/TLS/status cases below are
    // not claims that an operating-system resolver or TLS server produced them.
    host.llm.discoverModels = async () => {throw error;};
    try {return await discover('https://private.invalid/SECRET_PATH');}
    finally {host.llm.discoverModels = original;}
  };
  const unchanged = async () => {
    const current = await manager.handle({op: 'state'});
    assert.ok(current.ok && current.state);
    assert.deepEqual(current.state.providers, []);
    assert.deepEqual(current.state.default, {provider: '', model: ''});
  };
  return {host, manager, draft, discover, serve, withFailure, unchanged};
}

function failure(result: ModelSettingsResponse, code: string, message: RegExp) {
  assert.ok(!result.ok);
  assert.equal(result.code, code);
  assert.match(result.error, message);
  assert.match(result.error, /[\u4e00-\u9fff]/);
  assert.doesNotMatch(JSON.stringify(result), /https?:\/\/|TEST_ONLY_DISCOVERY_KEY|SECRET_PATH|STACK_SENTINEL|PAYLOAD_SENTINEL|SyntaxError|TypeError|\bat .*:\d+/);
  assert.deepEqual(Object.keys(result).sort(), ['code', 'error', 'ok']);
}

test('actual official discovery local HTTP non-JSON has a specific safe Chinese format error', {timeout: 30000}, async t => {
  const h = await setup(t), endpoint = await h.serve(response => {response.end('<html>' + secretMessage + '</html>');});
  failure(await h.discover(endpoint.baseURL), 'DISCOVERY_INVALID_RESPONSE', /模型列表接口.*不是有效.*JSON/);
  assert.equal(endpoint.calls, 1, 'classification must not send an extra diagnostic request');
  await h.unchanged();
});

test('actual official discovery reports a refused loopback connection without leaking its URL', {timeout: 30000}, async t => {
  const h = await setup(t), endpoint = await h.serve(response => response.end('{}'));
  await new Promise<void>(done => endpoint.server.close(() => done()));
  failure(await h.discover(endpoint.baseURL), 'DISCOVERY_CONNECTION_REFUSED', /连接被拒绝.*服务.*地址.*端口/);
  assert.equal(endpoint.calls, 0);
  await h.unchanged();
});

for (const status of [401, 429]) test('actual official discovery HTTP ' + status + ' remains honest when rc1 omits structured status', {timeout: 30000}, async t => {
  const h = await setup(t), endpoint = await h.serve(response => {response.statusCode = status; response.end(secretMessage);});
  const result = await h.discover(endpoint.baseURL);
  failure(result, 'DISCOVERY_FAILED', generic);
  assert.doesNotMatch(!result.ok ? result.error : '', /401|403|429|密钥错误|请求过于频繁/);
  assert.equal(endpoint.calls, 1);
  await h.unchanged();
});

test('controlled official discovery seam localizes stable nested DNS, TLS and network causes', {timeout: 30000}, async t => {
  const h = await setup(t);
  const cases: Array<[string, string, RegExp]> = [
    ['ENOTFOUND', 'DISCOVERY_DNS', /解析.*域名/],
    ['EAI_AGAIN', 'DISCOVERY_DNS', /解析.*域名/],
    ['ERR_TLS_CERT_ALTNAME_INVALID', 'DISCOVERY_TLS', /安全连接.*证书/],
    ['CERT_HAS_EXPIRED', 'DISCOVERY_TLS', /安全连接.*证书/],
    ['ECONNRESET', 'DISCOVERY_CONNECTION_RESET', /连接中断/],
    ['UND_ERR_CONNECT_TIMEOUT', 'DISCOVERY_CONNECT_TIMEOUT', /建立连接超时/],
  ];
  for (const [causeCode, expectedCode, message] of cases) {
    const cause = Object.assign(new Error(secretMessage), {code: causeCode});
    const wrapped = new LlmError(secretMessage, 'DISCOVERY_FAILED', {cause: new TypeError(secretMessage, {cause})});
    failure(await h.withFailure(wrapped), expectedCode, message);
  }
  await h.unchanged();
});

test('controlled official failure.status is used without parsing provider English messages', {timeout: 30000}, async t => {
  const h = await setup(t);
  for (const [status, code, message] of [
    [401, 'AUTH', /拒绝.*模型列表.*Key/],
    [429, 'RATE_LIMIT', /获取模型列表.*频繁/],
    [503, 'SERVER', /模型列表服务.*暂时不可用/],
  ] as const) {
    failure(await h.withFailure(new LlmError(secretMessage, 'DISCOVERY_FAILED', {status})), code, message);
  }
});

test('controlled cyclic, unknown and deeper-than-bound causes fall back safely and promptly', {timeout: 30000}, async t => {
  const h = await setup(t), cycle: {cause?: unknown} = {};
  cycle.cause = cycle;
  failure(await h.withFailure(new LlmError(secretMessage, 'DISCOVERY_FAILED', {cause: cycle})), 'DISCOVERY_FAILED', generic);
  let deep: unknown = Object.assign(new Error(secretMessage), {code: 'ECONNREFUSED'});
  for (let i = 0; i < 8; i++) deep = {cause: deep};
  failure(await h.withFailure(new LlmError(secretMessage, 'DISCOVERY_FAILED', {cause: deep})), 'DISCOVERY_FAILED', generic);
  failure(await h.withFailure(new LlmError('https://private.invalid answered 401; check the API key', 'DISCOVERY_FAILED')), 'DISCOVERY_FAILED', generic);
});

test('actual official discovery deadline uses model-list wording and aborts its one hanging request', {timeout: 30000}, async t => {
  const h = await setup(t), endpoint = await h.serve(() => {});
  const result = await h.discover(endpoint.baseURL);
  failure(result, 'TIMEOUT', /获取模型列表超时（15秒）/);
  assert.doesNotMatch(!result.ok ? result.error : '', /连接测试|模型回复/);
  assert.equal(endpoint.calls, 1);
  await h.unchanged();
});

test('caller cancellation before and during actual discovery keeps list-specific wording and never retries', {timeout: 30000}, async t => {
  const h = await setup(t), arrived = Promise.withResolvers<void>(), endpoint = await h.serve(() => arrived.resolve());
  const early = new AbortController(); early.abort();
  failure(await h.discover(endpoint.baseURL, early.signal), 'CANCELLED', /获取模型列表已取消/);
  assert.equal(endpoint.calls, 0);
  const active = new AbortController(), pending = h.discover(endpoint.baseURL, active.signal);
  await arrived.promise; active.abort();
  failure(await pending, 'CANCELLED', /获取模型列表已取消/);
  assert.equal(endpoint.calls, 1);
  await h.unchanged();
});

test('actual valid and empty model directories remain success and do not write settings', {timeout: 30000}, async t => {
  const h = await setup(t);
  let data: Array<{id: string; context_window: number; max_output_tokens: number}> = [{id: 'fixture-model', context_window: 8192, max_output_tokens: 512}];
  const endpoint = await h.serve(response => {response.setHeader('content-type', 'application/json'); response.end(JSON.stringify({data}));});
  const result = await h.discover(endpoint.baseURL);
  assert.ok(result.ok);
  assert.deepEqual(result.models, [{id: 'fixture-model', name: 'fixture-model', contextWindow: 8192, maxTokens: 512}]);
  data = [];
  const empty = await h.discover(endpoint.baseURL);
  assert.ok(empty.ok); assert.deepEqual(empty.models, []);
  assert.equal(endpoint.calls, 2);
  await h.unchanged();
});

test('actual official credential rejection remains local, safe and makes zero HTTP requests', {timeout: 30000}, async t => {
  const h = await setup(t), endpoint = await h.serve(response => response.end('{}'));
  const result = await h.manager.handle({op: 'discover', draft: {...h.draft(endpoint.baseURL), apiKey: '中文_DISCOVERY_TEST_KEY'}});
  failure(result, 'INVALID_CREDENTIAL', /API Key.*格式无效/);
  assert.doesNotMatch(JSON.stringify(result), /中文_DISCOVERY_TEST_KEY/);
  assert.equal(endpoint.calls, 0);
});
