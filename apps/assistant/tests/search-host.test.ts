import assert from 'node:assert/strict';
import {decodeBrowserModelContext} from '../src/browser/model-context.ts';
import { test, type TestContext } from 'node:test';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { ToolCallId, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm';
import type { SessionEvent, SessionId } from '@deepseek-ai/dsh-session/types';
import { startAssistantHost } from '../src/host/host.ts';
import { listenAssistantApp } from '../src/server/app.ts';
import type { SearchProvider } from '../src/search/types.ts';
import { SearchProviderError } from '../src/search/types.ts';
import { FixtureModel } from './support/runtime.ts';
import { openAppTestPage } from './support/app-page.ts';
import { validateJsonSchemaValue, type ToolRunContext } from '@deepseek-ai/dsh-tools';
import { singleQuerySearch } from '../src/host/search-tool.ts';

const ANSWER = '# 检索结果\n\n请参考[来源文章](https://source.example.test/verified)。\n\n- **要点**：仅依据搜索摘要。';
/** Controlled model requests the real official tool. No mock tool loop. */
class SearchModel extends FixtureModel {
  beforeTool?: () => Promise<void>;
  constructor(private readonly narrateSearch = false) { super(); }
  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.calls.push(options);
    if (this.calls.length === 1) {
      await this.beforeTool?.();
      if (this.narrateSearch) {
        yield { type: 'block-start', index: 0, blockType: 'text' };
        yield { type: 'text-delta', index: 0, text: '我先查一下资料。' };
        yield { type: 'block-end', index: 0, block: { type: 'text', text: '我先查一下资料。' } };
      }
      const index = this.narrateSearch ? 1 : 0;
      yield { type: 'block-start', index, blockType: 'tool-call' };
      yield { type: 'block-end', index, block: { type: 'tool-call', id: ToolCallId('search-controlled-1'), name: 'web_search', arguments: JSON.stringify({ query: 'controlled public query' }) } };
      yield { type: 'finish', reason: { kind: 'tool-calls' } }; return;
    }
    yield { type: 'block-start', index: 0, blockType: 'text' };
    yield { type: 'text-delta', index: 0, text: ANSWER };
    yield { type: 'block-end', index: 0, block: { type: 'text', text: ANSWER } };
    yield { type: 'finish', reason: { kind: 'stop' } };
  }
}

async function setup(t: TestContext, provider: SearchProvider, narrateSearch = false) {
  const base = fileURLToPath(new URL('../.artifacts/search-host/', import.meta.url)); await mkdir(base, { recursive: true });
  const dataRoot = await mkdtemp(join(base, 'profile-')); const model = new SearchModel(narrateSearch);
  const host = await startAssistantHost({ dataRoot, search: provider, model: { provider: 'fixture-only', model: 'fixture' },
    prepare(ctx) { ctx.inject(['llm'], child => { child.llm.registerAdapter(['fixture-only'], model); }); } });
  const token = randomBytes(32).toString('hex'); const app = await listenAssistantApp(host, token);
  const pages: Awaited<ReturnType<typeof openAppTestPage>>[] = [];
  t.after(async () => { try { for (const page of pages) await page.close(); } finally {
    try { await app.dispose(); } finally { await host.fiber.dispose();
      assert.equal(dirname(resolve(dataRoot)), resolve(base)); await rm(dataRoot, { recursive: true, force: true }); }
  } });
  const open = async (storage?: Record<string, string>) => {
    const page = await openAppTestPage({ origin: app.origin, token, storage }); pages.push(page);
    await page.wait(() => !!page.sessionId && !page.button('new').disabled && page.element('status').textContent === '', 'search Client ready'); return page;
  };
  const events = async (id: string) => (await host.sessionController.page({ address: { kind: 'session', sessionId: id as SessionId }, maxMessages: 200 }, AbortSignal.timeout(5000)))
    .records.flatMap(row => row.type === 'event' ? [row.event as SessionEvent] : []);
  return { host, model, open, events };
}

test('official search loop persists actual sources, renders them independently of prose, and reopens without searching twice', { timeout: 35_000 }, async t => {
  let calls = 0;
  const h = await setup(t, { id: 'exa-mcp', async search(request, signal) {
    signal?.throwIfAborted(); calls++; assert.deepEqual(request, { query: 'controlled public query', maxResults: 5 });
    return { provider: 'exa-mcp', query: request.query, retrievedAt: new Date().toISOString(), truncated: false,
      notices: ['检索范围说明', ...Array.from({ length: 8 }, () => '🧭'.repeat(400))], sources: [{ url: 'https://source.example.test/verified', title: '<img src=x onerror=bad()>真实来源', snippet: 'controlled-search-snippet', publishedAt: '2026-11-01T00:00:00Z' }] };
  } });
  let page = await h.open(); const id = page.sessionId; page.edit('查询最新资料'); await page.wait(() => !page.button('send').disabled, 'search input ready'); page.button('send').click();
  await page.wait(async () => {
    const records = await h.events(id); return records.some(event => event.type === 'turn/end' && event.data.reason.kind === 'completed')
      && page.button('stop').hidden && !!page.element('messages').querySelector('.search-sources a');
  }, 'official search and final response');
  assert.equal(calls, 1); assert.equal(h.model.calls.length, 2);
  assert.deepEqual(h.model.calls[0]!.tools?.map(tool => tool.name), ['create_file', 'skill', 'web_search']);
  const schema = h.model.calls[0]!.tools!.find(tool => tool.name === 'web_search')!.parameters;
  assert.deepEqual(validateJsonSchemaValue(schema, { query: 'short public query' }), []);
  assert.ok(validateJsonSchemaValue(schema, { queries: ['a', 'b'] }).length > 0, 'invalid batch is rejected by the actual model schema');
  assert.ok(h.model.calls[1]!.messages.some(message => message.role === 'tool' && JSON.stringify(message).includes('controlled-search-snippet')));
  const records = await h.events(id);
  const results = records.filter(event => event.type === 'tool/result'); assert.equal(results.length, 1);
  assert.ok(JSON.stringify(results[0]).includes('https://source.example.test/verified'));
  assert.ok(JSON.stringify(results[0]).includes('检索范围说明'));
  const result = results[0]!;
  assert.ok(result.type === 'tool/result' && typeof result.data.meta === 'object' && result.data.meta !== null && !Array.isArray(result.data.meta));
  if (result.type === 'tool/result') {
    const meta = result.data.meta as { answer: string; truncated: boolean }; assert.ok(meta.answer.length <= 3200); assert.equal(meta.truncated, true);
  }
  assert.ok(records.some(event => {
    if (event.type !== 'user/message') return false;
    const source = event.data.source as { kind: string; sections?: readonly { name: string; text: string }[] };
    return source.kind === 'runtime-context' && source.sections?.some(section => section.name === 'aegis.browser-turn-context'
      && (decodeBrowserModelContext(JSON.parse(section.text))?.capabilities as {webSearch?:boolean}|undefined)?.webSearch === true);
  }));
  const card = page.element('messages').querySelector('.search-sources')!;
  assert.equal(card.querySelector('a')?.getAttribute('href'), 'https://source.example.test/verified');
  assert.equal(card.querySelector('img'), null); assert.ok(card.textContent?.includes('搜索结果'));
  assert.match(card.querySelector('small')?.getAttribute('title') ?? '', /摘要.*未读取网页全文/);
  const writes: string[] = [];
  Object.defineProperty(page.dom.window.navigator, 'clipboard', { value: { async writeText(text: string) { writes.push(text); } } });
  (page.element('messages').querySelector('.copy-answer') as HTMLButtonElement).click(); await delay(0);
  assert.deepEqual(writes, [ANSWER], 'whole-answer copy excludes action labels, tool metadata and snippets');
  const stored = page.storage(); await page.close(); page = await h.open(stored);
  await page.wait(() => !!page.element('messages').querySelector('.search-sources a'), 'durable sources on reopen');
  assert.equal(calls, 1); assert.equal(h.model.calls.length, 2);
});

test('single query contract delegates to the official search and rejects batches before provider I/O', { timeout: 15_000 }, async t => {
  const queries: string[] = [];
  const h = await setup(t, { id: 'exa-mcp', async search(request) {
    queries.push(request.query); return { provider: 'exa-mcp', query: request.query, retrievedAt: new Date().toISOString(), sources: [], truncated: false };
  } });
  const official = h.host.tools.get('web_search')!; const tool = singleQuerySearch(official);
  const agent = h.host.agents.get((await h.open()).sessionId as SessionId);
  assert.ok(agent);
  const exec = { agent, signal: AbortSignal.timeout(5000) } as ToolRunContext;
  for (const args of [{ queries: ['a', 'b'] }, { query: ['a'] }, { query: 'a', queries: ['b'] }, null, {}]) {
    await assert.rejects(tool.execute(args, exec));
  }
  assert.deepEqual(queries, []);
  const value = await tool.execute({ query: 'a simple query' }, exec);
  assert.deepEqual(queries, ['a simple query']);
  assert.deepEqual(tool.output.render({ query: 'a simple query' }, value as never), official.output.render({ queries: ['a simple query'] }, value as never));
  assert.equal(tool.presentCall?.(null), undefined, 'malformed history is a soft presentation failure');
});

test('unloading the official search after admission cannot leave an executable scoped copy', { timeout: 20_000 }, async t => {
  let calls = 0;
  const h = await setup(t, { id: 'exa-mcp', async search(request) { calls++; return { provider: 'exa-mcp', query: request.query,
    retrievedAt: new Date().toISOString(), sources: [], truncated: false }; } });
  const page = await h.open();
  h.model.beforeTool = async () => {
    const entry = [...h.host.loader.entries()].find(row => row.options.id === 'web-search-tool'); assert.ok(entry?.fiber);
    await entry.fiber.dispose();
  };
  page.edit('controlled lookup'); await page.wait(() => !page.button('send').disabled, 'lookup input ready'); page.button('send').click();
  await page.wait(async () => (await h.events(page.sessionId)).some(e => e.type === 'turn/end'), 'retired tool settles');
  assert.equal(calls, 0); assert.equal(h.host.tools.get('web_search'), undefined);
  assert.ok((await h.events(page.sessionId)).some(e => e.type === 'tool/result' && e.data.message.isError));
});

test('a failed search stays in the event log without a footer on completed replies, cold replay or later chat', { timeout: 30_000 }, async t => {
  let searches=0;
  const h=await setup(t,{id:'exa-mcp',async search(){searches++;throw new SearchProviderError('rate-limit',429);}});
  let page=await h.open();const id=page.sessionId;page.edit('查询');await page.wait(()=>!page.button('send').disabled,'failed search input ready');page.button('send').click();
  await page.wait(()=>page.button('stop').hidden&&page.rows('assistant').join('').includes('检索结果')&&page.element('messages').querySelector<HTMLButtonElement>('.copy-answer')?.hidden===false,'failed search settled UI');
  const results=(await h.events(id)).filter(event=>event.type==='tool/result');assert.equal(results.length,1);
  const result=results[0]!;assert.ok(result.type==='tool/result'&&result.data.message.isError);assert.equal(result.data.error?.code,'AEGIS_SEARCH_RATE_LIMIT');
  const assertFeedback=()=>{
    const row=page.element('messages').querySelector<HTMLElement>('.assistant-turn')!,sources=row.querySelector<HTMLElement>('.answer-sources')!,status=row.querySelector<HTMLElement>('.search-status');
    assert.equal(sources.hidden,true);assert.ok(status);assert.equal(status.hidden,true);assert.equal(status.textContent,'');
    const button=sources.querySelector<HTMLButtonElement>('.source-toggle')!;assert.equal(button.hidden,true);button.click();assert.equal(sources.querySelector('dialog')!.open,false);
    assert.equal(sources.querySelectorAll('a').length,0);assert.equal(row.querySelector<HTMLElement>('.turn-notice')!.hidden,true,'the short status is not a model/turn failure');
  };assertFeedback();
  const writes:string[]=[];Object.defineProperty(page.dom.window.navigator,'clipboard',{value:{async writeText(text:string){writes.push(text);}}});
  (page.element('messages').querySelector('.copy-answer') as HTMLButtonElement).click();await delay(0);assert.deepEqual(writes,[ANSWER]);
  const stored=page.storage();await page.close();page=await h.open(stored);
  await page.wait(()=>page.element('messages').querySelector<HTMLButtonElement>('.copy-answer')?.hidden===false,'cold retained answer');assert.equal(page.sessionId,id);assertFeedback();assert.equal(searches,1);assert.equal(h.model.calls.length,2);
  page.edit('7加8呢');await page.wait(()=>!page.button('send').disabled,'same SID next chat ready');page.button('send').click();
  await page.wait(()=>page.element('messages').querySelectorAll<HTMLButtonElement>('.copy-answer:not([hidden])').length===2,'next ordinary chat ended');
  const next=page.element('messages').querySelectorAll('.assistant-turn')[1]!;assert.equal(next.querySelector<HTMLElement>('.search-status')?.hidden??true,true);assert.equal(searches,1);assert.equal(page.sessionId,id);
});
test('narrated search stays visibly busy and UI stop aborts the real pending search', { timeout: 30_000 }, async t => {
  const entered = Promise.withResolvers<AbortSignal>(); let canceled = false;
  const h = await setup(t, { id: 'exa-mcp', async search(_request, signal) {
    assert.ok(signal); entered.resolve(signal);
    try { await delay(60_000, undefined, { signal }); } catch (error) { canceled = signal.aborted; throw error; }
    assert.fail('a stopped controlled search must not finish normally');
  } }, true);
  const page = await h.open(); const id = page.sessionId; page.edit('查询并准备停止'); await page.wait(() => !page.button('send').disabled, 'stoppable search input ready'); page.button('send').click();
  const signal = await entered.promise;
  await page.wait(() => {
    const progress = page.element('messages').querySelector<HTMLElement>('.turn-progress');
    return progress?.textContent === '正在搜索「controlled public query」…' && !progress.hidden && !page.button('stop').hidden
      && page.rows('assistant').includes('我先查一下资料。');
  }, 'visible search pending status after narration');
  page.button('stop').click();
  await page.wait(async () => canceled && signal.aborted && page.button('stop').hidden
    && (await h.events(id)).some(event => event.type === 'turn/end' && event.data.reason.kind === 'aborted'), 'official search cancellation');
  assert.equal(h.model.calls.length, 1, 'a canceled tool must not resume generation');
});
test('model can distinguish indexed excerpts from bare links without changing UI source data', {timeout: 15_000}, async t => {
  const sources = [{url: 'https://example.org/a', title: 'Guide', snippet: 'Sell duplicates.'},
    {url: 'https://example.org/b', title: 'Gallery'}];
  const h = await setup(t, {id: 'exa-mcp', async search(request) {
    return {provider: 'exa-mcp', query: request.query, retrievedAt: new Date().toISOString(), sources, truncated: false};
  }});
  const tool = singleQuerySearch(h.host.tools.get('web_search')!);
  const args = {query: 'show my collection'};
  const agent = h.host.agents.get((await h.open()).sessionId as SessionId);
  assert.ok(agent);
  const result = await tool.execute(args, {agent, signal: AbortSignal.timeout(5000)} as ToolRunContext);
  const rendered = JSON.stringify(tool.output.render(args, result as never));
  assert.match(rendered, /索引摘要】Sell duplicates\./);
  assert.match(rendered, /example\.org\/b\).*【仅索引条目】/);
  assert.deepEqual((result as {sources: unknown}).sources, sources);
  assert.doesNotMatch(JSON.stringify(tool.output.presentationMeta?.(args, result as never)), /【索引|【仅索引/);
});
