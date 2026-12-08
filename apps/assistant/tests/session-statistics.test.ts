import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { JSDOM } from 'jsdom';
import type { Context } from '@deepseek-ai/cordis';
import type { SessionBinding, SessionReference } from '@deepseek-ai/dsh-api-session-controller/client';
import type { SessionStatsProjection } from '@deepseek-ai/dsh-session-stats/client';
import type { TokenUsageProjection, ContextPressureProjection } from '@deepseek-ai/dsh-token-meter/client';
import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm';
import type { TestAssistantClient } from './support/client.ts';
import { startAssistantHost } from '../src/host/host.ts';
import { createSessionStatistics } from '../src/client/session-statistics.ts';
import { createTestClient } from './support/client.ts';
import { FixtureModel, inProcessCarrier, publishedClientModules, waitFor } from './support/runtime.ts';

/** Controlled provider checks transport/projection semantics, not real-model performance. */
class MeteredModel extends FixtureModel {
  override async resolveModel(provider: string, model: string) { return { provider, id: model, name: 'TEST ONLY', context: { contextWindow: 32768 } }; }
  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.calls.push(options);
    yield { type: 'block-start', index: 0, blockType: 'text' };
    yield { type: 'text-delta', index: 0, text: 'metered reply' };
    const hold = options.messages.some(m => m.content.some(b => b.type === 'text' && b.text === 'hold-for-stop'));
    await delay(hold ? 60000 : 40, undefined, { signal: options.signal });
    yield { type: 'block-end', index: 0, block: { type: 'text', text: 'metered reply' } };
    yield { type: 'usage', usage: { inputTokens: 120, outputTokens: 10, cacheReadTokens: 80, cacheWriteTokens: 0 } };
    yield { type: 'finish', reason: { kind: 'stop' } };
  }
}

test('DSH whole-log statistics survive SID changes, interruption, disconnect and cold replay without enabling compaction', { timeout: 45000 }, async t => {
  const base = fileURLToPath(new URL('../.artifacts/statistics/', import.meta.url));
  await mkdir(base, { recursive: true }); const dataRoot = await mkdtemp(join(base, 'profile-'));
  const model = new MeteredModel(), dom = new JSDOM('<div id="stats"></div>');
  let host: Context | undefined, client: TestAssistantClient | undefined;
  let carrier: ReturnType<typeof inProcessCarrier> | undefined;
  let meter: ReturnType<typeof createSessionStatistics> | undefined;
  const references: SessionReference[] = [];
  const open = async () => {
    host = await startAssistantHost({ dataRoot, skills: false, model: { provider: 'fixture-only', model: 'fixture' },
      prepare(ctx) { ctx.inject(['llm'], child => child.llm.registerAdapter(['fixture-only'], model)); } });
    carrier = inProcessCarrier(host); client = await createTestClient(carrier.transport, publishedClientModules());
    await waitFor(client.connection.generation, value => value !== undefined);
    await client.sessions.refresh();
    meter = createSessionStatistics(dom.window.document.getElementById('stats')!, client.connection);
    assert.equal(dom.window.document.querySelectorAll('[data-stat]').length, 3, 'remount owns exactly three reading nodes');
  };
  t.after(async () => {
    meter?.dispose(); for (const ref of references) ref.release();
    await client?.dispose(); await carrier?.dispose(); await host?.fiber.dispose(); dom.window.close();
    assert.equal(dirname(resolve(dataRoot)), resolve(base)); await rm(dataRoot, { recursive: true, force: true });
  });
  const get = (key: string) => dom.window.document.querySelector<HTMLElement>(`[data-stat="${key}"]`)!;
  const hidden = () => ['speed', 'cache', 'context'].every(key => get(key).hidden);
  const retain = async (id: Parameters<TestAssistantClient['sessions']['retain']>[0]) => {
    const ref = client!.sessions.retain(id, { source: 'assistantView' }); references.push(ref); return ref.ready;
  };
  const send = async (binding: SessionBinding, text: string) => {
    const submission = binding.session.beginSubmission({ mode: 'queue', text, attachments: [] });
    assert.equal((await binding.session.prompt([{ type: 'text', text }], 'queue', undefined, submission.requestId)).ok, true);
  };
  await open();
  assert.equal([...host!.loader.entries()].filter(row => row.options.id === 'token-meter').length, 1);
  assert.equal(host!.get('historicalCompaction'), undefined, 'statistics must not enable compaction policy');
  const aId = await client!.sessions.create(), a = await retain(aId);
  meter!.bind(a); assert.equal(hidden(), true, 'no fabricated zero readings on a fresh SID');
  await send(a, 'first measured answer');
  await waitFor(a.eventSource, window => window.entries.some(row => row.event.type === 'turn/end'), 'formal first turn');
  const statsFace = a.session.projections.faceOf('sessionStats');
  const stats = await waitFor(statsFace, value => (value as SessionStatsProjection | undefined)?.decodeTokens === 10, 'whole-log decode usage') as SessionStatsProjection;
  const usage = a.session.projections.faceOf('tokenUsage').getSnapshot() as TokenUsageProjection;
  assert.equal(usage.uncachedInputTokens, 120); assert.equal(usage.cacheReadTokens, 80);
  await waitFor(a.session, () => !get('speed').hidden && !get('cache').hidden && !get('context').hidden, 'statistics rendered');
  assert.equal(get('cache').textContent, '缓存命中 40%');
  assert.equal(get('speed').textContent, `${Math.round(stats.decodeTokens / (stats.decodeMs / 1000))} tok/s`);
  assert.equal(get('speed').title, '输出速度');
  const pressure = a.session.projections.faceOf('contextPressure').getSnapshot() as ContextPressureProjection;
  assert.equal(get('context').textContent, `上下文 ${Math.min(100, Math.round((pressure.projectedTokens ?? pressure.pressureTokens!) / pressure.contextWindow! * 100))}%`);
  assert.equal(get('context').title, `${(pressure.projectedTokens ?? pressure.pressureTokens!).toLocaleString('zh-CN')} / ${pressure.contextWindow!.toLocaleString('zh-CN')} tokens`);
  const b = await retain(await client!.sessions.create());
  meter!.bind(b); assert.equal(hidden(), true, 'SID B does not inherit SID A readings');
  await send(a, 'hold-for-stop');
  await waitFor(a.session, s => s.running, 'background A running');
  assert.equal(hidden(), true, 'background publications do not update the selected SID');
  meter!.bind(a); const beforeStop = get('speed').textContent;
  assert.equal((await a.session.cancel()).ok, true);
  await waitFor(a.session, s => !s.running, 'cancelled model idle');
  assert.equal(get('speed').textContent, beforeStop, 'the reading remains an explicitly cumulative completed-sample reference');
  assert.equal((statsFace.getSnapshot() as SessionStatsProjection).decodeTokens, 10, 'cancelled partial text does not invent usage');
  await client!.dispose();
  assert.equal(hidden(), true, 'connection loss hides old readings');
  meter!.dispose(); meter = undefined;
  await carrier!.dispose(); await host!.fiber.dispose(); host = undefined;
  await open(); const replay = await retain(aId); meter!.bind(replay);
  assert.equal(get('cache').textContent, '缓存命中 40%'); assert.equal(get('cache').hidden, false);
  assert.equal((replay.session.projections.faceOf('sessionStats').getSnapshot() as SessionStatsProjection).decodeTokens, 10);
});

test('an unconfigured official Host exposes empty statistics and remains bootable for model setup', { timeout: 15000 }, async t => {
  const base = fileURLToPath(new URL('../.artifacts/statistics/', import.meta.url));
  await mkdir(base, { recursive: true }); const root = await mkdtemp(join(base, 'cold-'));
  const host = await startAssistantHost({ dataRoot: root, skills: false });
  t.after(async () => { await host.fiber.dispose(); assert.equal(dirname(resolve(root)), resolve(base)); await rm(root, { recursive: true, force: true }); });
  assert.ok(host.get('tokenMeter')); assert.ok(host.get('settings'));
  assert.equal([...host.loader.entries()].filter(row => row.options.id === 'session-stats').length, 1);
  assert.equal(host.llm.listProviders().length, 0);
});
