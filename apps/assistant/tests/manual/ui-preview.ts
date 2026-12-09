/** Isolated, controlled visible-UI preview. No company model, real web search or user's Profile. */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { randomBytes } from 'node:crypto';
import assert from 'node:assert/strict';
import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm';
import type { SessionId } from '@deepseek-ai/dsh-session/types';
import { startAssistantHost } from '../../src/host/host.ts';
import { listenAssistantApp } from '../../src/server/app.ts';
import { createNativeFixture } from '../support/native.ts';
import { openAppTestPage } from '../support/app-page.ts';
import { FixtureModel } from '../support/runtime.ts';

class VisibleUiFixture extends FixtureModel {
  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    const title = options.purpose === 'aegis-session-title';
    const text = title ? '浏览器网页资料整理'
      : '这是一轮**界面验收用回复**，使用受控测试数据。\n\n两个资料页可以这样整理：\n\n- **产品说明**：先确认适用场景与使用方式。\n- **技术参数**：再对照规格、限制和兼容性。\n\n```ts\nconst pages = ["产品说明", "技术参数"];\n```\n\n资料来源会在本轮结束后显示。';
    yield { type: 'block-start', index: 0, blockType: 'text' };
    await delay(title ? 20 : 700, undefined, { signal: options.signal });
    for (let i = 0; i < text.length; i += 14) { options.signal?.throwIfAborted(); yield { type: 'text-delta', index: 0, text: text.slice(i, i + 14) }; await delay(title ? 0 : 50, undefined, { signal: options.signal }); }
    yield { type: 'block-end', index: 0, block: { type: 'text', text } }; yield { type: 'finish', reason: { kind: 'stop' } };
  }
}
const base = fileURLToPath(new URL('../../.artifacts/visible-ui/', import.meta.url)); await mkdir(base, { recursive: true });
const dataRoot = await mkdtemp(join(base, 'profile-')); const native = createNativeFixture(); const model = new VisibleUiFixture();
const host = await startAssistantHost({ dataRoot, contextualTitles: true, browserContext: native.browser, model: { provider: 'fixture-only', model: 'fixture' },
  prepare(ctx) { ctx.inject(['llm'], child => child.llm.registerAdapter(['fixture-only'], model)); } });
native.browser.configureSessions({ async createSession() { return (await host.sessionController.create({})).sessionId; },
  async verifySession(sessionId) { await host.sessionController.page({ address: { kind: 'session', sessionId: sessionId as SessionId }, maxMessages: 1 }, AbortSignal.timeout(5000)); } });
const a = native.addTab({ tabId: 'ui-A', title: '产品说明 — 示例站点', url: 'https://example.test/product', text: '这是受控的产品说明资料。产品用于浏览器网页整理，支持普通聊天与资料对比。', activate: true });
const scope = await native.open('visible-ui-fixture'); await native.browser.state(scope.id);
native.addTab({ tabId: 'ui-B', title: '技术参数 — 示例站点', url: 'https://example.test/specs', text: '这是受控的技术参数资料。数据只用于界面验收，不代表真实产品规格。', creation: { kind: 'user-link', userInitiated: true, sourceTabId: a.tabId } });
for (let i = 0; i < 6; i++) native.addTab({ tabId: `ui-other-${i}`, title: `候选资料 ${i + 1} — 示例站点`, url: `https://example.test/other-${i}`, creation: { kind: 'independent', userInitiated: true } });
const app = await listenAssistantApp(host, randomBytes(32).toString('hex'), { browser: native.browser });
const seed = await openAppTestPage({ origin: app.origin, token: scope.token });
await seed.wait(() => !!seed.sessionId && !seed.input.disabled && seed.element('status').textContent === '', 'controlled visible UI seed'); seed.edit('帮我整理这两个资料页');
await seed.wait(() => !seed.button('send').disabled, 'controlled seed can submit'); seed.button('send').click();
await seed.wait(() => seed.button('stop').hidden && seed.rows('assistant').length > 0, 'seed answer completed'); await host.sessionPersistence.flush(); await seed.close();
const receipt = { scope: 'same built frontend and official Host/Client with explicit controlled model/native facts; not Aegis native acceptance', url: `${app.origin}/#${scope.token}`, dataRoot };
await writeFile(join(base, 'active-preview.json'), JSON.stringify(receipt, null, 2));
process.stdout.write(JSON.stringify({ status: 'ready', receipt: join(base, 'active-preview.json'), scope: receipt.scope }) + '\n');
let closing = false;
async function close() {
  if (closing) return;
  closing = true;
  await app.dispose().finally(async () => {
    await host.fiber.dispose().finally(async () => {
      await native.close();
      assert.equal(dirname(resolve(dataRoot)), resolve(base));
      await rm(dataRoot, { recursive: true, force: true });
    });
  });
  process.exit(0);
}
process.stdin.setEncoding('utf8'); process.stdin.on('data', data => { if (String(data).trim() === 'close') void close(); }); process.stdin.resume();
process.on('SIGINT', () => void close()); process.on('SIGTERM', () => void close());
