// Explicit real Gemma comparison. Requires existing frozen DOM fixtures and Native query binary.
// No Computer Use, template replacement, hidden evidence filling, retries or timeout inflation.
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { startAssistantHost } from '../dist/src/host/host.js';
import { companyHostOptions, parseCompanyModelConfig } from '../dist/src/host/company-model.js';
import { createTestClient } from '../dist/tests/support/client.js';
import { inProcessCarrier, publishedClientModules } from '../dist/tests/support/runtime.js';
import { createNativeFixture } from '../dist/tests/support/native.js';

const [configPath, fixtureRoot, binary, outputRoot, filter] = process.argv.slice(2);
if (!outputRoot) throw Error('Pass config, frozen fixture directory, Native fixture executable, new output directory, optional comma-separated cases.');
const out = resolve(outputRoot); await mkdir(out, { recursive: false });
const config = { ...parseCompanyModelConfig(JSON.parse(await readFile(resolve(configPath), 'utf8'))),
  thinking: 'chat-template', alternatives: undefined, search: undefined };
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const cases = [
  { id: 'normal-chat', fixtures: ['rfc'], shared: false, question: '你好，帮我写两句轻松的周末祝福。' },
  { id: 'shared-normal', fixtures: ['rfc'], question: '当前网页先放一边，帮我写两句轻松的周末祝福。' },
  { id: 'python-simple', fixtures: ['python'], question: '我刚学 Python，这页里的 append 和 extend 到底有什么区别？用一个最容易懂的例子说明。' },
  { id: 'rfc-get', fixtures: ['rfc'], question: '在 HTTP 规范里 GET 请求能带请求体吗？我听到两种相反说法，你把原文的细节看全再答。', skill: 'read-evidence' },
  { id: 'wcag-targets', fixtures: ['wcag'], question: '比较 2.5.5 Target Size (Enhanced) 和 2.5.8 Target Size (Minimum) 的要求，分别列出等级、尺寸标准以及例外情况。每个结论都必须附上网页原文的位置。', skill: 'read-evidence' },
  { id: 'image-selection', fixtures: ['images', 'nontext'], question: '结合这两页，我做网站时是不是所有图片都应该写很详细的 alt？装饰图、功能图和复杂图分别应该怎么处理？每个建议给出对应原文位置。', skill: 'compare-evidence' },
  { id: 'rfc-cache-comparison', fixtures: ['rfc', 'cache'], question: '结合这两份规范，GET 的响应一定可以直接缓存复用吗？区分方法本身允许缓存与实际复用的条件，并给出对应原文章节。', skill: 'compare-evidence' },
].filter(row => !filter || filter.split(',').includes(row.id));
const manifest = { node: process.versions.node, model: config.model, thinking: false, binarySHA256: sha(await readFile(binary)),
  fixtures: {}, skills: {}, sourceScope: 'Actual Host/Client + Native fixture query executable; frozen DOM, no live Renderer/window acceptance' };
for (const name of new Set(cases.flatMap(row => row.fixtures))) manifest.fixtures[name] = sha(await readFile(join(fixtureRoot, name + '.json')));
for (const name of ['read-evidence', 'compare-evidence']) manifest.skills[name] = sha(await readFile(new URL(`../dist/skills/${name}/SKILL.md`, import.meta.url)));
await writeFile(join(out, 'manifest.json'), JSON.stringify(manifest, null, 2));
const records = [];
const until = async predicate => { const deadline = AbortSignal.timeout(180_000); while (!predicate()) await delay(30, undefined, { signal: deadline }); };
for (const [index, task] of cases.entries()) {
  const arms = ['baseline', 'auto', 'manual']; const order = [...arms.slice(index % 3), ...arms.slice(0, index % 3)];
  for (const arm of order) {
    const dir = join(out, task.id + '-' + arm); await mkdir(dir);
    const fixtures = await Promise.all(task.fixtures.map(async name => JSON.parse(await readFile(join(fixtureRoot, name + '.json'), 'utf8'))));
    const nativeReads = [];
    function query(fixture, q) {
      const result = spawnSync(binary, ['--fixture'], { input: JSON.stringify({ nodes: fixture.nodes, ...q ? { query: q } : {} }), encoding: 'utf8', windowsHide: true, maxBuffer: 2e6, timeout: 15_000 });
      assert.equal(result.status, 0, result.stderr); const value = JSON.parse(result.stdout); if (value.error) throw Error(value.error);
      if (q) nativeReads.push({ fixture: fixture.url, query: q, result: value }); return value;
    }
    const native = createNativeFixture({ pageReply: p => {
      const i = Number(p.document.documentId.split('-').at(-1)); const { pageReadVersion, ...reply } = query(fixtures[i], p.query); return reply;
    } });
    fixtures.forEach((fixture, i) => { const prefix = query(fixture); native.addTab({ tabId: 'source-' + i, documentId: 'doc-' + i,
      url: fixture.url, title: fixture.title, text: prefix.text, truncated: prefix.truncated }); });
    let host, carrier, client, ref, active, evaluatorCanceled = false;
    const wire = [], originalFetch = globalThis.fetch; let firstTextAt, start;
    globalThis.fetch = async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      if (!url.pathname.endsWith('/chat/completions')) return originalFetch(input, init);
      const body = JSON.parse(typeof init?.body === 'string' ? init.body : await input.clone().text()); wire.push(body);
      const response = await originalFetch(input, init);
      if (!response.body) return response;
      const reader = response.body.getReader(), decoder = new TextDecoder(); let buffer = '';
      return new Response(new ReadableStream({ async pull(controller) {
        try { const chunk = await reader.read(); if (chunk.done) { controller.close(); return; }
          buffer += decoder.decode(chunk.value, { stream: true });
          while (buffer.includes('\n')) { const end = buffer.indexOf('\n'), line = buffer.slice(0, end); buffer = buffer.slice(end + 1);
            if (line.startsWith('data: {')) try { const data = JSON.parse(line.slice(6));
              if (data.choices?.some(c => c.delta?.content?.trim()) && firstTextAt === undefined) firstTextAt = performance.now();
            } catch {} }
          controller.enqueue(chunk.value);
        } catch (error) { controller.error(error); }
      }, cancel(reason) { return reader.cancel(reason); } }), { status: response.status, headers: response.headers });
    };
    try {
      host = await startAssistantHost({ ...companyHostOptions(join(dir, 'profile'), config), skills: arm !== 'baseline', contextualTitles: false, browserContext: native.browser });
      native.browser.configureSessions({ async createSession() { return (await host.sessionController.create({})).sessionId; },
        async verifySession(id) { await host.sessionController.page({ address: { kind: 'session', sessionId: id }, maxMessages: 1 }, AbortSignal.timeout(5000)); } });
      carrier = inProcessCarrier(host); client = await createTestClient(carrier.transport, publishedClientModules());
      await until(() => client.connection.generation.getSnapshot() !== undefined);
      const surface = await native.open('skill-eval'), state = await native.browser.state(surface.id);
      for (let i = 0; i < fixtures.length; i++) await native.browser.share(surface.id, state.sessionId, 'source-' + i, task.shared !== false, (await native.browser.state(surface.id)).selectionKey);
      ref = client.sessions.retain(state.sessionId, { source: 'assistantView' }); const binding = await ref.ready; active = binding;
      const runTurn = async (text, turn, label) => {
        const readStart = nativeReads.length, wireStart = wire.length; start = performance.now(); firstTextAt = undefined;
        const submitted = binding.session.beginSubmission({ mode: 'queue', text, attachments: [] });
        await native.browser.bindPrompt(surface.id, state.sessionId, submitted.requestId, (await native.browser.state(surface.id)).selectionKey);
        const receipt = await binding.session.prompt([{ type: 'text', text }], 'queue', undefined, submitted.requestId); assert.ok(receipt.ok);
        const watchdog = setTimeout(() => { evaluatorCanceled = true; void binding.session.cancel(); }, 150_000);
        try { await until(() => binding.eventSource.getSnapshot().entries.some(row => row.event.type === 'turn/end' && row.event.data.turn === turn)); await until(() => !binding.session.getSnapshot().running); }
        finally { clearTimeout(watchdog); }
        const all = binding.eventSource.getSnapshot().entries.map(row => row.event);
        const begin = all.find(e => e.type === 'turn/start' && e.data.turn === turn);
        const end = all.findLast(e => e.type === 'turn/end' && e.data.turn === turn);
        const ev = all.filter(e => e.seq >= begin.seq && e.seq <= end.seq);
        const row = { case: label, arm, sessionId: state.sessionId, turn, question: text, elapsedMs: Math.round(performance.now() - start),
          firstTextMs: firstTextAt === undefined ? null : Math.round(firstTextAt - start), evaluatorCanceled,
          stop: ev.findLast(e => e.type === 'turn/end')?.data.reason,
          answer: ev.flatMap(e => e.type === 'assistant/message' ? e.data.message.content.filter(b => b.type === 'text').map(b => b.text) : []).join('\n'),
          usage: ev.flatMap(e => e.type === 'assistant/message' && e.data.usage ? [e.data.usage] : []),
          tools: ev.filter(e => e.type === 'tool/call').map(e => ({ name: e.data.name, arguments: e.data.arguments })),
          toolErrors: ev.filter(e => e.type === 'tool/result' && e.data.message.isError).map(e => e.data.message),
          nativeReads: nativeReads.slice(readStart), requests: wire.slice(wireStart).length,
          skillInjections: ev.filter(e => e.type === 'user/message' && e.data.source.kind === 'skill-invocation').map(e => e.data.source.name) };
        records.push(row); await writeFile(join(out, 'results.json'), JSON.stringify(records, null, 2));
        await writeFile(join(dir, 'events.json'), JSON.stringify(all, null, 2)); await writeFile(join(dir, 'requests.json'), JSON.stringify(wire, null, 2));
        console.log(JSON.stringify({ case: label, arm, elapsedMs: row.elapsedMs, stop: row.stop?.kind, tools: row.tools.map(t => t.name), errors: row.toolErrors.length }));
      };
      const skill = task.skill ?? 'read-evidence';
      await runTurn((arm === 'manual' && task.skill ? '/' + skill + ' ' : '') + task.question, 1, task.id);
      if (arm === 'manual' && task.id === 'rfc-get' && !evaluatorCanceled) await runTurn('资料先放一边，帮我写两句轻松的周末祝福。', 2, 'after-skill-normal');
    } catch (error) { records.push({ case: task.id, arm, infrastructureError: String(error) }); await writeFile(join(out, 'results.json'), JSON.stringify(records, null, 2)); console.log(JSON.stringify({ case: task.id, arm, infrastructureError: String(error) })); }
    finally { await active?.session.cancel().catch(() => {}); ref?.release(); await client?.dispose(); await carrier?.dispose(); await host?.fiber.dispose(); await native.close(); globalThis.fetch = originalFetch; }
  }
}
await writeFile(join(out, 'completed.json'), JSON.stringify({ records: records.length, completedAt: new Date().toISOString() }));
