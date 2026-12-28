import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { request as rawRequest } from 'node:http';
import type { Context } from '@deepseek-ai/cordis';
import { startAssistantHost } from '../src/host/host.ts';
import { listenAssistantApp } from '../src/server/app.ts';
import { parseCompanyModelConfig } from '../src/host/company-model.ts';
import { FixtureModel } from './support/runtime.ts';

test('loopback app rejects missing capability, foreign Origin/Host and unlisted resources', { timeout: 30_000 }, async t => {
  const root = fileURLToPath(new URL('../.artifacts/server-tests/', import.meta.url));
  await mkdir(root, { recursive: true });
  const dataRoot = await mkdtemp(join(root, 'profile-'));
  const fixture = new FixtureModel();
  const host = await startAssistantHost({ dataRoot, model: { provider: 'fixture-only', model: 'fixture' },
    prepare(ctx: Context) { ctx.inject(['llm'], child => { child.llm.registerAdapter(['fixture-only'], fixture); }); } });
  const token = randomBytes(32).toString('hex');
  const app = await listenAssistantApp(host, token);
  t.after(async () => { await app.dispose(); await host.fiber.dispose();
    assert.ok(resolve(dataRoot).startsWith(resolve(root) + sep)); await rm(dataRoot, { recursive: true, force: true }); });
  const request = (path: string, headers: Record<string, string> = {}) => fetch(app.origin + path, { headers });
  const authorized = { authorization: `Bearer ${token}`, origin: app.origin };
  assert.equal((await request('/boot')).status, 403);
  assert.equal((await request('/boot', { ...authorized, origin: 'https://example.invalid' })).status, 403);
  const foreignHost = await new Promise<number | undefined>((accept, reject) => {
    const socket = rawRequest(app.origin + '/boot', { headers: { ...authorized, host: 'evil.invalid' } }, response => {
      response.resume(); response.on('end', () => accept(response.statusCode));
    });
    socket.on('error', reject); socket.end();
  });
  assert.equal(foreignHost, 403);
  assert.equal((await request('/boot', { ...authorized, authorization: 'Bearer ' + 'é'.repeat(64) })).status, 403);
  assert.equal((await request('/boot', { authorization: `Bearer ${token}` })).status, 403);
  const bootResponse = await request('/boot', authorized);
  assert.equal(bootResponse.status, 200);
  const boot = await bootResponse.json();
  assert.ok(boot.injections.every((row: { kind: string }) => row.kind !== 'script' && row.kind !== 'html'));
  const script = boot.injections.find((row: { kind: string }) => row.kind === 'script-src');
  assert.ok(script?.src);
  assert.equal((await request(script.src)).status, 200);
  const html = await request('/');
  assert.ok(html.headers.get('content-security-policy')?.includes("frame-ancestors 'none'"));
  assert.ok(html.headers.get('content-security-policy')?.includes("worker-src 'none'"));
  assert.ok(html.headers.get('permissions-policy')?.includes('clipboard-read=()'));
  assert.ok(html.headers.get('permissions-policy')?.includes('clipboard-write=(self)'));
  assert.ok(html.headers.get('permissions-policy')?.includes('display-capture=()'));
  assert.ok(!html.headers.get('content-security-policy')?.includes('unsafe-eval'));
  assert.ok(!(await html.text()).includes(token));
  assert.equal((await request('/app.js', { 'sec-fetch-site': 'cross-site' })).status, 403);
  assert.equal((await request('/unlisted/package.json', authorized)).status, 404);
  assert.equal((await request('/boot?debug=true', authorized)).status, 400);
  assert.equal(fixture.calls.length, 0);
});

test('trusted model configuration rejects implicit credentials and invalid budgets', () => {
  const config = { baseURL: 'http://127.0.0.1:8001/v1', model: 'text-model', contextWindow: 65536, maxTokens: 1024, authentication: 'none' };
  assert.equal(parseCompanyModelConfig(config).model, 'text-model');
  for (const invalid of [{ ...config, authentication: undefined }, { ...config, apiKey: 'must-not-be-accepted' },
    { ...config, baseURL: 'http://user:secret@127.0.0.1/v1' }, { ...config, baseURL: 'file:///private' },
    { ...config, maxTokens: 65536 }, { ...config, contextWindow: 0 }]) {
    assert.throws(() => parseCompanyModelConfig(invalid));
  }
});
