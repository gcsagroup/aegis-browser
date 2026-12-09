import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { startAssistantHost } from '../src/host/host.ts';
import { createAssistantHttpBridge } from '../src/server/transport.ts';
import type { SessionEvent, SessionId } from '@deepseek-ai/dsh-session/types';
import type { SessionRequestId } from '@deepseek-ai/dsh-api-session-controller/types';
import { FixtureModel } from './support/runtime.ts';

test('official chat search authorizes only actual hits and cold reopening finds the durable conversation', { timeout: 40_000 }, async t => {
  const base = fileURLToPath(new URL('../.artifacts/history-search/', import.meta.url)); await mkdir(base, { recursive: true });
  const dataRoot = await mkdtemp(join(base, 'profile-')); const model = new FixtureModel();
  const options = { dataRoot, model: { provider: 'fixture-only', model: 'fixture' },
    prepare(ctx: Parameters<NonNullable<Parameters<typeof startAssistantHost>[0]['prepare']>>[0]) {
      ctx.inject(['llm'], child => { child.llm.registerAdapter(['fixture-only'], model); });
    } };
  let host = await startAssistantHost(options); let bridge = createAssistantHttpBridge(host);
  t.after(async () => { await bridge.dispose(); await host.fiber.dispose();
    assert.equal(dirname(resolve(dataRoot)), resolve(base)); await rm(dataRoot, { recursive: true, force: true }); });
  const call = (path: string, body: object, viewId?: string) => bridge.handle(new Request('http://127.0.0.1' + path,
    { method: 'POST', headers: { 'content-type': 'application/json', ...viewId ? { 'x-aegis-view': viewId } : {} }, body: JSON.stringify(body) }));
  const rpc = (method: string, request: object, viewId: string) => call('/bridge/api/' + method,
    { type: 'client-request', rpcId: randomUUID(), method, payload: { args: { request } } }, viewId);
  // The target must not be in this View's initial official owner catalog.
  const viewId = (await (await call('/bridge/view/open', {})).json()).viewId;
  const id = (await host.sessionController.create({})).sessionId;
  await host.sessionController.prompt({ sessionId: id, requestId: randomUUID() as SessionRequestId, mode: 'queue',
    content: [{ type: 'text', text: '记住历史查找的暗号：海燕9173。 needle_g5_9173' }] }, AbortSignal.timeout(10_000));
  for (let tries = 0; ; tries++) {
    const page = await host.sessionController.page({ address: { kind: 'session', sessionId: id }, maxMessages: 100 }, AbortSignal.timeout(5000));
    const end = page.records.findLast(row => row.type === 'event' && row.event.type === 'turn/end');
    const endEvent = end?.type === 'event' ? end.event as SessionEvent : undefined;
    if (endEvent?.type === 'turn/end') { assert.equal(endEvent.data.reason.kind, 'completed'); break; }
    assert.ok(tries < 500); await delay(10);
  }
  // Deliberately do not refresh this View's catalog before searching.
  const journal = { address: { kind: 'session', sessionId: id } };
  assert.equal((await rpc('session/page', journal, viewId)).status, 400);
  const known = (await (await call('/bridge/view/open', {})).json()).viewId;
  assert.equal((await rpc('session/page', journal, known)).status, 200, 'new owner Views discover existing Sessions');
  for (const query of ['海燕9173', 'needle_g5_9173']) {
    const response = await rpc('session/search', { query }, viewId); assert.equal(response.status, 200);
    const result = (await response.json()).result; assert.equal(result.ok, true);
    assert.ok(result.value.items.some((item: { sessionId: string }) => item.sessionId === id));
  }
  assert.equal((await rpc('session/page', journal, viewId)).status, 200, 'only an authorized official result grants the chat id');
  for (const request of [{ query: '' }, { query: 'x'.repeat(257) }, { query: 'needle', sessionId: id }, { query: 'needle', limit: 999 }]) {
    assert.equal((await rpc('session/search', request, viewId)).status, 400);
  }
  const foreign = { address: { kind: 'session', sessionId: randomUUID() as SessionId } };
  assert.equal((await rpc('session/page', foreign, viewId)).status, 400);
  await bridge.dispose(); await host.fiber.dispose();
  host = await startAssistantHost(options); bridge = createAssistantHttpBridge(host);
  const fresh = (await (await call('/bridge/view/open', {})).json()).viewId;
  const searched = (await (await rpc('session/search', { query: '海燕9173' }, fresh)).json()).result;
  assert.equal(searched.ok, true); assert.ok(searched.value.items.some((item: { sessionId: string }) => item.sessionId === id));
  const restored = (await (await rpc('session/page', journal, fresh)).json()).result;
  assert.equal(restored.ok, true);
  assert.ok(JSON.stringify(restored.value).includes('needle_g5_9173'));
  assert.equal(model.calls.length, 1, 'searching/restoring cold history must not replay a model request');
});
