import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { parseCompanyModelConfig, companyHostOptions } from '../src/host/company-model.ts';
import { isPublicFirecrawlUrl } from '../src/host/firecrawl.ts';
import { assistantHostEntries } from '../src/host/host.ts';

const route = { baseURL: 'http://127.0.0.1:8001/v1', model: 'primary', authentication: 'none', contextWindow: 65536, maxTokens: 4096 };
test('deployment config preserves the original route and independently validates model alternatives', () => {
  const old = parseCompanyModelConfig(route); assert.equal(old.model, 'primary'); assert.equal(old.alternatives, undefined);
  const input = { ...route, name: 'Main', alternatives: [{ ...route, provider: 'alternative', model: 'other', inputModalities: ['text', 'image'] }] };
  const config = parseCompanyModelConfig(input);
  assert.equal(config.model, 'primary'); assert.equal(config.alternatives?.[0]?.model, 'other');
  assert.deepEqual(config.alternatives?.[0]?.inputModalities, ['text', 'image']);
  input.alternatives[0]!.inputModalities.pop();
  assert.deepEqual(config.alternatives?.[0]?.inputModalities, ['text', 'image'], 'caller mutation cannot change advertised capabilities');
  assert.deepEqual(parseCompanyModelConfig({ ...route, alternatives: [{ ...route, provider: 'text-only' }] }).alternatives?.[0]?.inputModalities, ['text']);
});
test('model alternatives cannot overwrite reserved routes, credentials or product services', () => {
  for (const alternative of [{ ...route, provider: 'aegis-company' }, { ...route, provider: '../route' },
    { ...route, provider: 'other', baseURL: 'file:///private' }, { ...route, provider: 'other', baseURL: 'http://user:pass@example.test/v1' },
    { ...route, provider: 'other', maxTokens: 65536 }, { ...route, provider: 'other', inputModalities: ['video'] },
    { ...route, provider: 'other', alternatives: [] }, { ...route, provider: 'other', search: {} },
    { ...route, provider: 'other', authentication: 'borrow-other-product' }, { ...route, provider: 'other', unknown: true }]) {
    assert.throws(() => parseCompanyModelConfig({ ...route, alternatives: [alternative] }));
  }
  assert.throws(() => parseCompanyModelConfig({ ...route, alternatives: [{ ...route, provider: 'duplicate' }, { ...route, provider: 'duplicate' }] }));
});

test('thinking is an explicit trusted capability, not an inferred model-name setting', () => {
  assert.equal(parseCompanyModelConfig(route).thinking, undefined);
  const config = parseCompanyModelConfig({ ...route, thinking: 'chat-template', alternatives: [{ ...route, provider: 'other', thinking: 'chat-template' }] });
  assert.equal(config.thinking, 'chat-template'); assert.equal(config.alternatives?.[0]?.thinking, 'chat-template');
  for (const thinking of [true, false, 'on', 'low', 64, {}, null]) assert.throws(() => parseCompanyModelConfig({ ...route, thinking }));
});

test('omitting a product output cap is distinct from an invalid explicit cap', () => {
  const { maxTokens: _, ...uncapped } = route;
  assert.equal(parseCompanyModelConfig(uncapped).maxTokens, undefined);
  for (const maxTokens of [null, 0, -1, 65536, 1.5, '1024']) assert.throws(() => parseCompanyModelConfig({ ...uncapped, maxTokens }));
});

test('the deployment budget can await a Native endpoint without requiring an executable', () => {
  const workspace = { ...route, playwrightExecutable: resolve('chrome.exe') };
  assert.equal(parseCompanyModelConfig(workspace).playwrightStepBudget, undefined);
  assert.equal(parseCompanyModelConfig({ ...workspace, playwrightStepBudget: 3 }).playwrightStepBudget, 3);
  for (const playwrightStepBudget of [0, -1, 1.5, '3', null, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => parseCompanyModelConfig({ ...workspace, playwrightStepBudget }));
  }
  const native = parseCompanyModelConfig({ ...route, playwrightStepBudget: 3 });
  assert.equal(native.playwrightExecutable, undefined);
  assert.equal(companyHostOptions(resolve('isolated-profile'), native).playwrightStepBudget, 3,
    'Native runtime adds its trusted endpoint later; the config parser must preserve the override');
  assert.throws(() => parseCompanyModelConfig({ ...workspace, alternatives: [{ ...route, provider: 'other', playwrightStepBudget: 3 }] }));
});

test('public research accepts the official Firecrawl MCP and validates deployment capabilities', () => {
  const config = parseCompanyModelConfig({ ...route, firecrawlMcp: {
    command: 'firecrawl-local', args: ['--stdio'], env: { FIRECRAWL_CLOUD: 'off' }, toolCallTimeoutMs: 60_000,
  } });
  assert.equal(config.firecrawlMcp?.command, 'firecrawl-local');
  assert.deepEqual(config.firecrawlMcp?.args, ['--stdio']);
  for (const tools of [[], ['firecrawl_interact'], ['firecrawl_scrape', 'firecrawl_scrape'], 'firecrawl_scrape']) {
    assert.throws(() => parseCompanyModelConfig({ ...route, firecrawlMcp: { command: 'firecrawl-local', tools } }));
  }
  for (const url of ['http://localhost/a', 'http://127.0.0.1/a', 'http://2130706433/a',
    'http://0x7f000001/a', 'http://[::ffff:127.0.0.1]/a', 'http://service.internal/a']) {
    assert.equal(isPublicFirecrawlUrl(url), false, url);
  }
  assert.equal(isPublicFirecrawlUrl('https://example.com/docs'), true);
  assert.equal(isPublicFirecrawlUrl('https://user:pass@example.com/docs'), false);
});

test('shared Playwright uses the official attach provider with a trusted loopback endpoint', () => {
  const entries = assistantHostEntries({ dataRoot: resolve('profile-data'), model: { provider: 'aegis-company', model: 'primary' },
    playwrightEndpoint: 'http://127.0.0.1:9222' });
  const provider = entries.find(entry => entry.id === 'playwright-workspace');
  assert.deepEqual(provider?.config, { mode: 'attach', endpoint: 'http://127.0.0.1:9222' });
  assert.equal(entries.some(entry => entry.id === 'browser-use'), true);
});
