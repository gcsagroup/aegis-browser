import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Context } from '@deepseek-ai/cordis';
import type {} from '@deepseek-ai/dsh-settings';
import { credentialRef } from '@deepseek-ai/dsh-credentials';
import { startAssistantHost } from '../src/host/host.ts';
import { FixtureModel } from './support/runtime.ts';

test('official model settings persist separately from product defaults, reject stale edits and remain Profile scoped', { timeout: 30_000 }, async t => {
  const base = fileURLToPath(new URL('../.artifacts/model-settings/', import.meta.url));
  await mkdir(base, { recursive: true }); const root = await mkdtemp(join(base, 'profile-'));
  let host: Context | undefined;
  const open = (dataRoot: string) => startAssistantHost({ dataRoot, contextualTitles: false, skills: false,
    model: { provider: 'fixture-only', model: 'fixture' },
    prepare(ctx) { ctx.inject(['llm'], child => child.llm.registerAdapter(['fixture-only'], new FixtureModel())); } });
  t.after(async () => { await host?.fiber.dispose(); assert.equal(dirname(resolve(root)), resolve(base)); await rm(root, { recursive: true, force: true }); });
  host = await open(root);
  const initial = host.settings.describe({ redactSecrets: true }).find(row => row.ns === 'model-providers');
  assert.ok(initial); assert.equal(host.settings.writable, true);
  const ref = credentialRef('AEGIS_TEST_MODEL_SETTINGS_KEY');
  await host.credentials.set(ref, 'TEST_ONLY_SECRET_NEVER_RETURN');
  const route = { displayName: 'Isolated fixture', api: 'openai-completions', baseURL: 'http://127.0.0.1:9000/v1',
    apiKeyEnv: ref, timeoutMs: 30_000, streamIdleTimeoutMs: 15_000,
    models: [{ id: 'test-model', name: 'Test model', contextWindow: 16384, maxTokens: 1024, input: ['text'] }] };
  await host.settings.mutate('model-providers', [{ op: 'set', path: ['providers', 'aegis-test-models'], value: route }], initial.revision);
  assert.equal((await host.llm.listModels('aegis-test-models'))[0]?.id, 'test-model');
  await assert.rejects(host.settings.mutate('model-providers', [{ op: 'unset', path: ['providers', 'aegis-test-models'] }], initial.revision),
    (error: unknown) => !!error && typeof error === 'object' && 'code' in error && error.code === 'SETTINGS_CONFLICT');
  assert.doesNotMatch(JSON.stringify(host.settings.describe({ redactSecrets: true })), /TEST_ONLY_SECRET_NEVER_RETURN/);
  const patchPath = host.settings.documentPath, saved = await readFile(patchPath, 'utf8');
  assert.doesNotMatch(saved, /TEST_ONLY_SECRET_NEVER_RETURN/);
  await host.fiber.dispose(); host = undefined;
  host = await open(root);
  assert.equal(await readFile(patchPath, 'utf8'), saved, 'boot must not regenerate the user layer');
  assert.equal((await host.llm.listModels('aegis-test-models'))[0]?.id, 'test-model');
  assert.equal((await host.credentials.describe(ref)).configured, true);
  await host.fiber.dispose(); host = undefined;
  host = await open(join(root, 'another-profile'));
  assert.equal((await host.credentials.describe(ref)).configured, false);
  assert.ok(!host.llm.listProviders().some(provider => provider.id === 'aegis-test-models'));
});
