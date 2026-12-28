// Controlled protocol diagnostic; no remote model inference. Build with node scripts/build.mjs first.
// The tokenizer count is stubbed: this checks request shape and protocol flow, not token accuracy.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'node:http';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { startAssistantHost } from '../../dist/src/host/host.js';
import { companyHostOptions, parseCompanyModelConfig } from '../../dist/src/host/company-model.js';
import { createTestClient } from '../../dist/tests/support/client.js';
import { inProcessCarrier, publishedClientModules, waitFor } from '../../dist/tests/support/runtime.js';
import { createNativeFixture } from '../../dist/tests/support/native.js';
const root = resolve(import.meta.dirname, '../../../..'), out = join(root, '.artifacts/reviews/evidence-wire-replay', new Date().toISOString().replaceAll(':', '-')); await mkdir(out, { recursive: true });
const binary = process.env.AEGIS_PAGE_TEXT_TEST_BINARY ?? 'C:/src/aegis-win/src/out/AegisLocalDev/assistant_page_text_tests.exe';
const { NATIVE_PAGE_READ_VERSION } = await import('../../dist/src/browser/page-read.js');
const BODY = 'WIRE_DEEP_BODY: exception=Wednesday; threshold=47; 中文🧭';
const nodes = [{ text: 'WIRE_PREFIX_ONLY\n' + 'Public overview. '.repeat(6000), heading: false }, { text: 'WIRE_LOOKUP', heading: true, level: 2 }, { text: BODY, heading: false }];
const query = q => { const p = spawnSync(binary, ['--fixture'], { input: JSON.stringify({ nodes, ...q ? { query: q } : {} }), encoding: 'utf8', windowsHide: true, maxBuffer: 2000000 }); assert.equal(p.status, 0);
  const { pageReadVersion, ...reply } = JSON.parse(p.stdout); assert.equal(pageReadVersion, NATIVE_PAGE_READ_VERSION);
  return reply; // CLI provenance is not part of the browser's context/read reply.
};
const observations = [];
for (const mode of ['fragmented-tool-chain', 'ordinary-stop', 'length', 'reasoning-only-stop']) await test(mode, { timeout: 30000 }, async () => {
  const payloads = [], counts = [], io = [];
  const server = createServer(async (req, res) => {
    try {
      let raw = ''; for await (const part of req) raw += part; const body = JSON.parse(raw);
      if (req.url === '/tokenize') { counts.push(body); res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ count: 1024, max_model_len: 65536 })); return; }
      assert.equal(req.url, '/v1/chat/completions'); payloads.push(body);
      const count = counts.at(-1); for (const key of ['messages', 'tools', 'chat_template_kwargs']) assert.deepEqual(body[key], count[key]);
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const emit = (delta, finish_reason = null) => res.write('data: ' + JSON.stringify({ id: 'local-replay', object: 'chat.completion.chunk', model: 'wire-fixture', choices: [{ index: 0, delta, finish_reason }] }) + '\n\n');
      emit({ role: 'assistant' });
      if (mode === 'fragmented-tool-chain' && payloads.length <= 2) {
        const n = payloads.length, name = n === 1 ? 'find_in_page' : 'read_page'; let args;
        if (n === 1) { assert.ok(JSON.stringify(body.messages).includes('WIRE_PREFIX_ONLY')); assert.ok(!JSON.stringify(body.messages).includes(BODY)); assert.ok(body.tools.some(t => t.function.name === 'find_in_page')); args = { source_id: 'source-A', query: 'WIRE_LOOKUP' }; }
        else { const result = JSON.parse(body.messages.findLast(m => m.role === 'tool').content); assert.equal(result.view.matches.some(m => m.heading), true); args = { source_id: 'source-A', ref: result.view.matches.find(m => m.heading).ref }; }
        const text = JSON.stringify(args), middle = Math.floor(text.length / 2);
        emit({ tool_calls: [{ index: 0, id: 'wire-call-' + n, type: 'function', function: { name, arguments: text.slice(0, middle) } }] });
        emit({ tool_calls: [{ index: 0, function: { arguments: text.slice(middle) } }] }); emit({}, 'tool_calls');
      } else if (mode === 'reasoning-only-stop') { emit({ reasoning_content: 'CONTROLLED_TEST_REASONING' }); emit({}, 'stop'); }
      else if (mode === 'length') { emit({ content: 'CONTROLLED_PARTIAL' }); emit({}, 'length'); }
      else { if (mode === 'fragmented-tool-chain') assert.ok(body.messages.findLast(m => m.role === 'tool').content.includes(BODY)); emit({ content: mode === 'fragmented-tool-chain' ? 'VERIFIED ' + BODY : 'CONTROLLED_VISIBLE_ANSWER' }); emit({}, 'stop'); }
      res.end('data: [DONE]\n\n');
    } catch (e) { res.destroy(e); }
  }); await new Promise(r => server.listen(0, '127.0.0.1', r));
  const native = createNativeFixture({ pageReply: p => { if (p.query) io.push(p.query); return query(p.query); } }), prefix = query();
  native.addTab({ tabId: 'source-A', documentId: 'doc-A', url: 'https://example.test/wire-fixture', title: 'Public wire fixture', text: prefix.text, truncated: prefix.truncated });
  const dataRoot = join(out, 'profiles', mode + '-' + Date.now()); await mkdir(dataRoot, { recursive: true });
  const host = await startAssistantHost({ ...companyHostOptions(dataRoot, parseCompanyModelConfig({ baseURL: `http://127.0.0.1:${server.address().port}/v1`, model: 'wire-fixture', authentication: 'none', contextWindow: 65536, inputModalities: ['text'], thinking: 'chat-template' })), contextualTitles: false, browserContext: native.browser });
  native.browser.configureSessions({ async createSession() { return (await host.sessionController.create({})).sessionId; }, async verifySession(id) { await host.sessionController.page({ address: { kind: 'session', sessionId: id }, maxMessages: 1 }, AbortSignal.timeout(5000)); } });
  const carrier = inProcessCarrier(host), client = await createTestClient(carrier.transport, publishedClientModules()); let ref;
  try {
    await waitFor(client.connection.generation, v => v !== undefined); const surface = await native.open('wire'), state = await native.browser.state(surface.id);
    ref = client.sessions.retain(state.sessionId, { source: 'assistantView' }); const binding = await ref.ready;
    const text = mode === 'ordinary-stop' ? '17×8等于多少？' : 'Controlled boundary replay';
    const sub = binding.session.beginSubmission({ mode: 'queue', text, attachments: [] }); await native.browser.bindPrompt(surface.id, state.sessionId, sub.requestId, state.selectionKey);
    assert.equal((await binding.session.prompt([{ type: 'text', text }], 'queue', undefined, sub.requestId)).ok, true);
    const events = () => binding.eventSource.getSnapshot().entries.map(x => x.event); await waitFor(binding.eventSource, () => events().some(e => e.type === 'turn/end')); await waitFor(binding.session, s => !s.running);
    const journal = events(), terminal = journal.findLast(e => e.type === 'turn/end').data.reason;
    const assistants = journal.filter(e => e.type === 'assistant/message'), blocks = assistants.flatMap(e => e.data.message.content), visible = blocks.filter(b => b.type === 'text').map(b => b.text).join('');
    if (mode === 'fragmented-tool-chain') { assert.equal(payloads.length, 3); assert.equal(io.length, 2); assert.equal(JSON.stringify(journal.filter(e => e.type === 'tool/call').map(e => e.data.name)), JSON.stringify(['find_in_page', 'read_page'])); assert.ok(visible.includes(BODY)); assert.equal(terminal.kind, 'completed'); }
    if (mode === 'ordinary-stop') { assert.equal(payloads.length, 1); assert.equal(io.length, 0); assert.ok(visible.includes('CONTROLLED_VISIBLE_ANSWER')); assert.equal(terminal.kind, 'completed'); }
    if (mode === 'length') { assert.equal(payloads.length, 1); assert.notEqual(terminal.kind, 'completed'); assert.ok(visible.includes('CONTROLLED_PARTIAL')); }
    if (mode === 'reasoning-only-stop') { assert.equal(payloads.length, 1); assert.equal(visible, ''); assert.equal(blocks.some(b => b.type === 'reasoning'), true); }
    observations.push({ mode, terminal, generations: payloads.length, queries: io.length, visibleChars: visible.length, blockTypes: blocks.map(b => b.type), scope: 'Controlled local SSE through actual PiAI, Host/Client and Native fixture, not real model quality.' });
    await writeFile(join(out, mode + '-events.json'), JSON.stringify(journal, null, 2)); await writeFile(join(out, mode + '-payloads.json'), JSON.stringify(payloads, null, 2));
  } finally { ref?.release(); await client.dispose(); carrier.dispose(); await host.fiber.dispose(); await native.close(); server.closeAllConnections(); await new Promise(r => server.close(r)); }
});
await writeFile(join(out, 'observations.json'), JSON.stringify(observations, null, 2));
console.log('Controlled replay observations: ' + join(out, 'observations.json'));
