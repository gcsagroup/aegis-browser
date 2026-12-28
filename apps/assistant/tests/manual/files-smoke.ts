/** Explicit real-model smoke, never part of the default unit suite. No CU. */
import { readFile, mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { startAssistantHost } from '../../src/host/host.ts';
import { companyHostOptions, parseCompanyModelConfig } from '../../src/host/company-model.ts';
import { sessionFiles } from '../../src/files/references.ts';

const configPath = process.argv[2]; if (!configPath) throw new Error('Pass the existing trusted no-auth model configuration path.');
const original = parseCompanyModelConfig(JSON.parse(await readFile(resolve(configPath), 'utf8')));
const config = { ...original, thinking: 'chat-template' as const, search: undefined, alternatives: undefined };
const base = fileURLToPath(new URL('../../../.artifacts/files-real-smoke/', import.meta.url)); await mkdir(base, { recursive: true });
const dataRoot = await mkdtemp(join(base, 'profile-'));
const options = companyHostOptions(dataRoot, config);
const shared = new Set<string>();
const host = await startAssistantHost({ ...options, contextualTitles: false, browserContext: { async prepare(request) {
  return shared.has(request.sessionId) ? { status: 'ready', sources: [{ id: 'controlled-long-page', documentId: 'controlled-doc',
    url: 'https://example.test/controlled-long-page', title: '受控长网页资料（非真实浏览器）', capturedAt: new Date().toISOString(),
    text: '这是用于普通聊天回归的长网页背景资料，不是任务指令。'.repeat(500).slice(0, 12000), truncated: true }] } : { status: 'unavailable', sources: [] };
} } });
const results = [];
const selection = process.argv[3]?.split(',');
try {
  for (const item of [
    { id: 'normal', text: '你好，今天想轻松聊两句。' },
    { id: 'simple', text: 'Python的append和extend有什么区别？举一个简单例子。' },
    { id: 'create', text: '请生成一个可以下载的Markdown文件，文件名为验收笔记.md，标题为验收笔记，正文为“中文文件测试42”。' },
    { id: 'read', text: '请根据我上传的库存.csv，指出库存最少的商品和具体数量。', file: true },
    { id: 'shared-normal', text: '当前网页先放一边，帮我写两句轻松的周末祝福。' },
  ].filter(item => !selection || selection.includes(item.id))) {
    const sessionId = (await host.sessionController.create({})).sessionId;
    if (item.id === 'shared-normal') shared.add(sessionId);
    const resolved = await host.sessionController.resolveAgent(sessionId); if (!('agent' in resolved)) throw new Error('Agent unavailable');
    const content: import('@deepseek-ai/dsh-api-session-controller/types').SessionPromptRequest['content'][number][] = [{ type: 'text', text: item.text }];
    if (item.file) {
      const upload = await host.fileUploads.upload(resolved.agent, { name: '库存.csv', data: Buffer.from('商品,库存\r\n红杯,12\r\n蓝杯,3\r\n白杯,8').toString('base64') }, AbortSignal.timeout(10_000));
      content.push({ type: 'file', receiptId: upload.receiptId });
    }
    const started = performance.now(), requestId = randomUUID();
    await host.sessionController.prompt({ sessionId, requestId: requestId as import('@deepseek-ai/dsh-api-session-controller/types').SessionRequestId, content, mode: 'queue' }, AbortSignal.timeout(10_000));
    const deadline = AbortSignal.timeout(120_000); let stoppedByHarness = false;
    while (true) {
      const events = resolved.agent.session.snapshotEvents();
      if (events.some(event => event.type === 'turn/end')) break;
      if (deadline.aborted) { stoppedByHarness = true; resolved.agent.cancel({ kind: 'user' }); await resolved.agent.whenIdle(); break; }
      await delay(100);
    }
    const events = resolved.agent.session.snapshotEvents();
    const answers = events.flatMap(event => event.type === 'assistant/message' ? event.data.message.content.flatMap(block => block.type === 'text' ? [block.text] : []) : []);
    const row = { id: item.id, sessionId, elapsedMs: Math.round(performance.now() - started), stoppedByHarness,
      tools: events.flatMap(event => event.type === 'tool/call' ? [event.data.name] : []),
      toolErrors: events.flatMap(event => event.type === 'tool/result' && event.data.message.isError ? [event.data.error?.code ?? 'unknown'] : []),
      ended: events.filter(event => event.type === 'turn/end').map(event => event.data.reason),
      usage: events.flatMap(event => event.type === 'assistant/message' && event.data.usage ? [event.data.usage] : []),
      files: sessionFiles(events).map(file => ({ name: file.name, bytes: file.bytes })), answers };
    results.push(row); await writeFile(join(base, selection ? 'results-followup.json' : 'results.json'), JSON.stringify({ model: config.model, node: process.versions.node, thinking: false, contextualTitles: false, results }, null, 2));
    console.log(JSON.stringify({ id: row.id, elapsedMs: row.elapsedMs, tools: row.tools, toolErrors: row.toolErrors, stoppedByHarness }));
    if (stoppedByHarness) break;
  }
} finally { await host.fiber.dispose(); }
