/** Explicit real-model + real-public-search check. Never runs in the default suite. */
import assert from 'node:assert/strict';
import { readFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { startAssistantHost } from '../../src/host/host.ts';
import { companyHostOptions, parseCompanyModelConfig } from '../../src/host/company-model.ts';
import { listenAssistantApp } from '../../src/server/app.ts';
import { openAppTestPage } from '../support/app-page.ts';
import { searchDisplay } from '../../src/client/search-results.ts';
import type { SessionEvent, SessionId } from '@deepseek-ai/dsh-session/types';

const [configPath] = process.argv.slice(2).filter(value => value !== '--');
if (!configPath) throw new Error('Usage: check:search -- <trusted-no-auth-config.json>');
const supplied = parseCompanyModelConfig(JSON.parse(await readFile(resolve(configPath), 'utf8')));
assert.equal(supplied.authentication, 'none');
const config = { ...supplied, maxTokens: Math.min(supplied.maxTokens ?? 1536, 1536), search: { provider: 'exa-mcp' as const } };
const base = fileURLToPath(new URL('../../.artifacts/manual-search/', import.meta.url)); await mkdir(base, { recursive: true });
const dataRoot = await mkdtemp(join(base, 'profile-'));
const modelEndpoint = new URL(config.baseURL); const originalFetch = globalThis.fetch;
let modelRequests = 0; const toolNames = new Set<string>();
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.origin === modelEndpoint.origin && url.pathname.endsWith('/chat/completions')) {
    modelRequests++;
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    for (const tool of body?.tools ?? []) if (typeof tool.function?.name === 'string') toolNames.add(tool.function.name);
  }
  return originalFetch(input, init);
};
let host: Awaited<ReturnType<typeof startAssistantHost>> | undefined;
let app: Awaited<ReturnType<typeof listenAssistantApp>> | undefined;
let page: Awaited<ReturnType<typeof openAppTestPage>> | undefined;
const started = Date.now();
try {
  host = await startAssistantHost(companyHostOptions(dataRoot, config));
  const token = randomBytes(32).toString('hex'); app = await listenAssistantApp(host, token);
  page = await openAppTestPage({ origin: app.origin, token });
  await page.wait(() => !!page!.sessionId && !page!.button('new').disabled && page!.element('status').textContent === '', 'real search Client ready');
  page.edit('请联网查找 MDN 关于 HTTP 状态码的官方文档，给出文档标题和原始链接。请依据这次搜索取得的资料回答，不要凭记忆编造出处。');
  page.button('send').click();
  const timeout = AbortSignal.timeout(90_000);
  while (true) {
    assert.deepEqual(page.errors, []);
    const completed = page.element('messages').querySelector('.assistant');
    if (page.button('stop').hidden && completed) break;
    if (page.element('status').classList.contains('error')) throw new Error('Real search turn failed; inspect official journal metadata');
    await delay(100, undefined, { signal: timeout });
  }
  const sessionId = page.sessionId;
  // The main answer and its auxiliary title have separate official lifecycles.
  const titleDeadline = Date.now() + 20_000;
  while (Date.now() < titleDeadline && host.sessionTitle.get(host.sessions.get(sessionId as SessionId)!)?.source.kind !== 'provider') await delay(100);
  const title = host.sessionTitle.get(host.sessions.get(sessionId as SessionId)!);
  const journal = await host.sessionController.page({ address: { kind: 'session', sessionId: sessionId as SessionId }, maxMessages: 300 }, AbortSignal.timeout(10_000));
  const events = journal.records.flatMap(row => row.type === 'event' ? [row.event as SessionEvent] : []);
  const calls = events.flatMap(event => event.type === 'tool/call' && event.data.name === 'web_search' ? [event] : []);
  const ids = new Set(calls.map(event => event.data.callId));
  const results = events.flatMap(event => event.type === 'tool/result' && ids.has(event.data.message.toolCallId) ? [event] : []);
  const sources = results.filter(event => !event.data.message.isError).flatMap(event => searchDisplay(event.data.meta, event.time)?.sources ?? []);
  const answer = events.flatMap(event => event.type === 'assistant/message' ? event.data.message.content.flatMap(block => block.type === 'text' ? [block.text] : []) : []).join('\n');
  const end = events.findLast(event => event.type === 'turn/end');
  const verdict = { scope: 'built JSDOM UI, TCP, official Host/Client, real model and anonymous Exa; not native window/CU acceptance',
    status: 'not_passed', sessionId, terminal: end?.type === 'turn/end' ? end.data.reason.kind : undefined, modelRequests, modelToolNames: [...toolNames], searchCalls: calls.length,
    searchResults: results.length, failedSearchResults: results.filter(event => event.data.message.isError).length,
    sourceURLs: sources.map(source => source.url), sourceCardLinks: page.element('messages').querySelectorAll('.search-sources a').length,
    answerCharacters: answer.length, citesActualSource: sources.some(source => answer.includes(source.url)),
    conversationTitle: title?.title, titleSource: title?.source.kind, elapsedMs: Date.now() - started };
  await writeFile(join(base, 'latest-public-journal.json'), JSON.stringify(journal, null, 2));
  await writeFile(join(base, 'latest-public-answer.md'), answer);
  await writeFile(join(base, 'latest-result.json'), JSON.stringify(verdict, null, 2));
  assert.ok(calls.length >= 1, 'the real model must actually choose search');
  assert.equal(results.length, calls.length); assert.ok(sources.length > 0);
  assert.equal(verdict.terminal, 'completed'); assert.ok(verdict.citesActualSource); assert.ok(verdict.sourceCardLinks > 0);
  assert.deepEqual(verdict.modelToolNames, ['web_search']);
  assert.equal(verdict.titleSource, 'provider', 'the real model must produce a durable contextual title');
  verdict.status = 'passed';
  await writeFile(join(base, 'latest-result.json'), JSON.stringify(verdict, null, 2));
  process.stdout.write(JSON.stringify({ ...verdict, artifact: join(base, 'latest-result.json') }, null, 2));
} catch (error) {
  if (host && page?.sessionId && /^[A-Za-z0-9_-]{1,160}$/.test(page.sessionId)) {
    const journal = await host.sessionController.page({ address: { kind: 'session', sessionId: page.sessionId as SessionId }, maxMessages: 300 }, AbortSignal.timeout(5000)).catch(() => undefined);
    if (journal) await writeFile(join(base, 'failed-public-journal.json'), JSON.stringify(journal, null, 2));
  }
  await writeFile(join(base, 'failure.json'), JSON.stringify({ status: 'failed', modelRequests, toolNames: [...toolNames], message: error instanceof Error ? error.message.slice(0, 200) : 'search check failed' }, null, 2));
  throw error;
} finally {
  globalThis.fetch = originalFetch;
  try { await page?.close(); } finally { try { await app?.dispose(); } finally {
    await host?.fiber.dispose(); assert.equal(dirname(resolve(dataRoot)), resolve(base)); await rm(dataRoot, { recursive: true, force: true });
  } }
}
