import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createServer} from 'node:http';
import {mkdir, mkdtemp, rm} from 'node:fs/promises';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import type {Context} from '@deepseek-ai/cordis';
import type {SessionBinding} from '@deepseek-ai/dsh-api-session-controller/client';
import type {SessionId} from '@deepseek-ai/dsh-session/types';
import {parseDeploymentConfig, deploymentHostOptions} from '../src/host/deployment-config.ts';
import {parseCompanyModelConfig} from '../src/host/company-model.ts';
import {startAssistantHost} from '../src/host/host.ts';
import {createModelSettings} from '../src/host/model-settings.ts';
import {createTestClient, type TestAssistantClient} from './support/client.ts';
import {inProcessCarrier, publishedClientModules, waitFor} from './support/runtime.ts';

const base = fileURLToPath(new URL('../.artifacts/deployment-config/', import.meta.url));
const userKey = 'TEST_ONLY_DEPLOYMENT_USER_KEY';
const company = {
  baseURL: 'http://127.0.0.1:1/v1', model: 'controlled-company', contextWindow: 32768,
  maxTokens: 128, authentication: 'none', name: 'Controlled legacy route', inputModalities: ['text'],
};

test('explicit service-only configuration starts with no implicit model, service, company policy or executable capability', () => {
  const config = parseDeploymentConfig({mode: 'services-only'});
  assert.deepEqual(config, {mode: 'services-only'});
  const options = deploymentHostOptions(resolve('controlled-profile'), config);
  assert.equal(options.dataRoot, resolve('controlled-profile'));
  for (const key of ['model', 'prepare', 'search', 'firecrawlMcp', 'documentResearch', 'playwrightExecutable', 'playwrightStepBudget'] as const) {
    assert.equal(Object.hasOwn(options, key), false, key + ' must not be synthesized by a bare service-only deployment');
  }
  assert.equal(options.compaction?.modelPolicies, undefined, 'normal user-route policy belongs to Host defaults, not a fabricated company mapping');
});

test('service leaves keep their existing parsers, detached values and actual Host option types', () => {
  const input = {
    mode: 'services-only',
    search: {provider: 'exa-mcp'},
    firecrawlMcp: {command: 'controlled-firecrawl', args: ['mcp', '--public-only'], cwd: resolve('controlled-firecrawl-cwd'),
      env: {FIRECRAWL_CLOUD: 'off'}, tools: ['firecrawl_scrape', 'firecrawl_map'], toolCallTimeoutMs: 60000},
    documentResearch: {baseURL: 'http://127.0.0.1:43123/', timeoutMs: 60000,
      models: [{provider: 'controlled-user', model: 'fixture-model', backendModel: 'controlled-document-model'}]},
  };
  const config = parseDeploymentConfig(input);
  assert.ok('mode' in config && config.mode === 'services-only');
  assert.equal(config.search?.provider, 'exa-mcp');
  assert.deepEqual(config.firecrawlMcp?.tools, ['firecrawl_scrape', 'firecrawl_map']);
  assert.equal(config.documentResearch?.baseURL, 'http://127.0.0.1:43123');
  const options = deploymentHostOptions(resolve('controlled-profile'), config);
  assert.equal(options.search?.id, 'exa-mcp'); assert.equal(typeof options.search?.search, 'function');
  assert.deepEqual(options.firecrawlMcp, config.firecrawlMcp);
  assert.deepEqual(options.documentResearch, config.documentResearch);
  input.firecrawlMcp.args.push('late-mutation'); input.firecrawlMcp.env.FIRECRAWL_CLOUD = 'on';
  input.documentResearch.models[0]!.backendModel = 'late-mutation';
  assert.deepEqual(config.firecrawlMcp?.args, ['mcp', '--public-only']);
  assert.equal(config.firecrawlMcp?.env.FIRECRAWL_CLOUD, 'off');
  assert.equal(config.documentResearch?.models[0]!.backendModel, 'controlled-document-model');
});

test('service-only mode is explicit and strict: mixed company fields, unknown modes and Playwright fields fail closed', () => {
  for (const value of [undefined, null, [], true, 1, 'services-only', {}, {search: {provider: 'exa-mcp'}},
    {mode: undefined}, {mode: null}, {mode: false}, {mode: 'service-only'}, {mode: 'company', ...company}]) {
    assert.throws(() => parseDeploymentConfig(value));
  }
  const mixed: Record<string, unknown> = {
    baseURL: company.baseURL, model: company.model, contextWindow: 32768, maxTokens: 128,
    authentication: 'none', name: 'not a service', inputModalities: ['text'], thinking: 'chat-template', alternatives: [],
    playwrightExecutable: resolve('controlled-chrome.exe'), playwrightStepBudget: 3, unknown: true,
  };
  for (const [key, value] of Object.entries(mixed)) {
    assert.throws(() => parseDeploymentConfig({mode: 'services-only', [key]: value}), key + ' must not broaden the service-only schema');
  }
});

test('null or invalid service leaves are rejected instead of silently disabling configured capabilities', () => {
  for (const key of ['search', 'firecrawlMcp', 'documentResearch']) {
    for (const value of [null, false, {}, []]) {
      assert.throws(() => parseDeploymentConfig({mode: 'services-only', [key]: value}), key + ' cannot disappear on invalid input');
    }
  }
  for (const value of [
    {search: {provider: 'not-a-provider'}},
    {search: {provider: 'exa-mcp', apiKey: 'not-accepted-for-this-provider'}},
    {firecrawlMcp: {command: 'controlled-firecrawl', tools: ['write_file']}},
    {firecrawlMcp: {command: 'controlled-firecrawl', toolCallTimeoutMs: 1}},
    {documentResearch: {baseURL: 'https://remote.example.test/', models: [{provider: 'p', model: 'm', backendModel: 'b'}]}},
  ]) assert.throws(() => parseDeploymentConfig({mode: 'services-only', ...value}));
});

test('untagged company deployment preserves legacy routes, policies and existing Playwright fields', () => {
  const input = {...company, thinking: 'chat-template', search: {provider: 'exa-mcp'},
    playwrightExecutable: resolve('controlled-chrome.exe'), playwrightStepBudget: 3,
    alternatives: [{...company, provider: 'controlled-alternative', model: 'alternative-model'}]};
  const legacy = parseCompanyModelConfig(input), parsed = parseDeploymentConfig(input);
  assert.deepEqual(parsed, legacy, 'the generic entry must preserve the established parser contract');
  assert.equal('mode' in parsed, false);
  const options = deploymentHostOptions(resolve('controlled-profile'), parsed);
  assert.deepEqual(options.model, {provider: 'aegis-company', model: 'controlled-company'});
  assert.equal(typeof options.prepare, 'function');
  assert.deepEqual(options.compaction?.modelPolicies?.map(policy => policy.provider), ['aegis-company', 'controlled-alternative']);
  assert.equal(options.playwrightExecutable, input.playwrightExecutable); assert.equal(options.playwrightStepBudget, 3);
  assert.equal(options.search?.id, 'exa-mcp');
});

test('a malformed legacy file is never downgraded to service-only by the new entry point', () => {
  for (const value of [
    {...company, baseURL: undefined}, {...company, model: ''}, {...company, authentication: 'key'},
    {...company, contextWindow: 1}, {...company, maxTokens: 32768}, {...company, unknown: true},
    {...company, alternatives: [{...company, provider: 'aegis-company'}]},
  ]) {
    assert.throws(() => parseCompanyModelConfig(value));
    assert.throws(() => parseDeploymentConfig(value));
  }
});

async function newRoot() {
  await mkdir(base, {recursive: true});
  return mkdtemp(join(base, 'profile-'));
}
async function removeRoot(root: string) {
  assert.equal(dirname(resolve(root)), resolve(base));
  await rm(root, {recursive: true, force: true});
}

/** Controlled loopback provider only; no real model or public search request. */
async function loopbackProvider() {
  const requests: {authorization?: string; tools: string[]}[] = [];
  const server = createServer(async (request, response) => {
    let raw = ''; for await (const bytes of request) raw += bytes;
    const body = JSON.parse(raw) as {tools?: {function: {name: string}}[]};
    requests.push({authorization: request.headers.authorization, tools: (body.tools ?? []).map(tool => tool.function.name)});
    response.writeHead(200, {'content-type': 'text/event-stream'});
    response.end('data: ' + JSON.stringify({id: 'controlled-user-answer', object: 'chat.completion.chunk', model: 'fixture-model',
      choices: [{index: 0, delta: {role: 'assistant', content: 'CONTROLLED_USER_ANSWER'}, finish_reason: 'stop'}]}) + '\n\ndata: [DONE]\n\n');
  });
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
  const address = server.address(); assert.ok(address && typeof address === 'object');
  return {baseURL: 'http://127.0.0.1:' + address.port + '/v1', requests,
    async close() {server.closeAllConnections(); await new Promise<void>(done => server.close(() => done()));}};
}

const draftFor = (baseURL: string) => ({
  name: 'Controlled user connection', api: 'openai-completions', baseURL, auth: 'key' as const, apiKey: userKey,
  models: [{id: 'fixture-model', contextWindow: 32768, maxTokens: 128, images: false}],
});

test('fresh service-only Host configures a real user route through settings and official Client, then cold reopens without replay', {timeout: 40000}, async t => {
  const root = await newRoot(), provider = await loopbackProvider();
  let host: Context | undefined, client: TestAssistantClient | undefined;
  let carrier: ReturnType<typeof inProcessCarrier> | undefined, reference: {release(): void} | undefined;
  const detach = async () => {
    reference?.release(); reference = undefined;
    const previousClient = client, previousCarrier = carrier; client = undefined; carrier = undefined;
    try {await previousClient?.dispose();} finally {await previousCarrier?.dispose();}
  };
  t.after(async () => {
    try {await detach();} finally {
      try {await host?.fiber.dispose();} finally {await provider.close(); await removeRoot(root);}
    }
  });
  const config = parseDeploymentConfig({mode: 'services-only', search: {provider: 'exa-mcp'}});
  const open = () => startAssistantHost({...deploymentHostOptions(root, config), skills: false, contextualTitles: false});
  const attach = async (active: Context, existing?: SessionId) => {
    carrier = inProcessCarrier(active); client = await createTestClient(carrier.transport, publishedClientModules());
    await waitFor(client.connection.generation, generation => generation !== undefined);
    if (existing !== undefined) {
      // A fresh Client must load the Host-authoritative catalog before retaining a known historical ID.
      await client.sessions.refresh();
      await waitFor(client.sessions.list, state => state.byId[existing] !== undefined, 'cold Host session baseline');
    }
    const sid = existing ?? await client.sessions.create();
    const retained = client.sessions.retain(sid, {source: 'assistantView'}); reference = retained;
    return retained.ready;
  };
  const events = (binding: SessionBinding) => [...binding.eventSource.getSnapshot().entries].map(row => row.event);
  const send = async (binding: SessionBinding, turn: number) => {
    assert.equal((await binding.session.prompt([{type: 'text', text: 'Controlled user question ' + turn}], 'queue')).ok, true);
    await waitFor(binding.eventSource, () => events(binding).some(event => event.type === 'turn/end' && event.data.turn === turn), 'official user-route end', 15000);
    await waitFor(binding.session, state => !state.running, 'official user-route idle');
    const end = events(binding).findLast(event => event.type === 'turn/end');
    assert.ok(end?.type === 'turn/end' && end.data.reason.kind === 'completed');
  };

  host = await open(); let settings = createModelSettings(host);
  const initial = await settings.handle({op: 'state'}); assert.ok(initial.ok && initial.state);
  assert.deepEqual(initial.state.default, {provider: '', model: ''}); assert.deepEqual(initial.state.providers, []); assert.deepEqual(initial.state.deployment, []);
  assert.deepEqual((await host.sessionController.modelCatalog()).groups, []);
  const binding = await attach(host), sid = binding.sessionId;
  assert.equal(binding.session.getSnapshot().running, false); assert.equal(provider.requests.length, 0);
  const saved = await settings.handle({op: 'save', revision: initial.state.revision, draft: draftFor(provider.baseURL)});
  assert.ok(saved.ok && saved.state); const id = saved.state.providers[0]!.id;
  assert.equal(saved.state.providers[0]!.keyConfigured, true); assert.equal(saved.state.default.provider, id);
  assert.doesNotMatch(JSON.stringify(saved.state), /TEST_ONLY_DEPLOYMENT_USER_KEY/);
  assert.equal((await binding.ctx.remote.session.selectModel({sessionId: sid, provider: id, model: 'fixture-model'})).ok, true);
  await send(binding, 1);
  assert.equal(provider.requests.length, 1); assert.equal(provider.requests[0]!.authorization, 'Bearer ' + userKey);
  assert.ok(provider.requests[0]!.tools.includes('web_search'), 'configured search reaches the actual user-model request schema');
  assert.equal(provider.requests[0]!.tools.some(name => name.startsWith('mcp__firecrawl-public__')), false, 'an absent Firecrawl deployment is not invented');
  assert.equal(host.llm.listProviders().some(row => row.id === 'aegis-company'), false);

  await detach(); await host.fiber.dispose(); host = undefined;
  host = await open(); settings = createModelSettings(host);
  const cold = await settings.handle({op: 'state'}); assert.ok(cold.ok && cold.state);
  assert.equal(cold.state.default.provider, id); assert.equal(cold.state.providers[0]!.id, id);
  assert.equal(cold.state.providers[0]!.keyConfigured, true); assert.deepEqual(cold.state.deployment, []);
  const reopened = await attach(host, sid);
  await waitFor(reopened.eventSource, () => events(reopened).some(event => event.type === 'turn/end' && event.data.turn === 1), 'cold durable first turn');
  assert.equal(reopened.session.getSnapshot().running, false); assert.equal(provider.requests.length, 1, 'opening history cannot invoke or repeat the user route');
  await send(reopened, 2);
  assert.equal(reopened.sessionId, sid); assert.equal(provider.requests.length, 2);
  assert.equal(provider.requests[1]!.authorization, 'Bearer ' + userKey, 'the existing credential store owns cold key recovery');
  assert.equal(events(reopened).filter(event => event.type === 'turn/start').length, 2);
});

test('service-only preserves a stale saved company selection until the user explicitly chooses a configured route', {timeout: 30000}, async t => {
  const root = await newRoot(), provider = await loopbackProvider(); let host: Context | undefined;
  t.after(async () => {try {await host?.fiber.dispose();} finally {await provider.close(); await removeRoot(root);}});
  const config = parseDeploymentConfig({mode: 'services-only'});
  const open = () => startAssistantHost({...deploymentHostOptions(root, config), skills: false, contextualTitles: false});
  host = await open();
  // Seed an old preference through official settings, never an installed dummy adapter.
  const descriptor = host.settings.describe().find(row => row.ns === 'agent-default-model'); assert.ok(descriptor);
  await host.settings.mutate('agent-default-model', [{op: 'set', path: ['provider'], value: 'aegis-company'},
    {op: 'set', path: ['model'], value: 'retired-controlled-company'}], descriptor.revision);
  await host.fiber.dispose(); host = undefined; host = await open();
  const settings = createModelSettings(host), initial = await settings.handle({op: 'state'}); assert.ok(initial.ok && initial.state);
  assert.deepEqual(initial.state.default, {provider: 'aegis-company', model: 'retired-controlled-company'});
  assert.deepEqual(initial.state.deployment, []); assert.deepEqual((await host.sessionController.modelCatalog()).groups, []);
  const saved = await settings.handle({op: 'save', revision: initial.state.revision, draft: draftFor(provider.baseURL)});
  assert.ok(saved.ok && saved.state); const id = saved.state.providers[0]!.id;
  assert.equal(saved.state.default.provider, 'aegis-company', 'saving a healthy route must not silently rebase the old nonempty default');
  const catalog = await host.sessionController.modelCatalog();
  assert.equal(catalog.groups.some(group => group.id === id), true);
  assert.equal(host.llm.listProviders().some(row => row.id === 'aegis-company'), false);
  const selected = await settings.handle({op: 'default', id, model: 'fixture-model', revision: saved.state.revision});
  assert.ok(selected.ok && selected.state); assert.equal(selected.state.default.provider, id);
  assert.equal(provider.requests.length, 0, 'configuration repair and catalog reads cannot start a model or a hidden fallback');
});
