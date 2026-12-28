import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { companyHostOptions, parseCompanyModelConfig } from '../src/host/company-model.ts';
import { startAssistantHost } from '../src/host/host.ts';
import { listenAssistantApp } from '../src/server/app.ts';
import { openAppTestPage } from './support/app-page.ts';

test('official PiAi switch sends false / true / false with no hard budget and exposes only live thinking status', { timeout: 45_000 }, async t => {
  // Local controlled endpoint only: exercise the locked SDK's real request mapping.
  const payloads: Record<string, unknown>[] = [], release = Promise.withResolvers<void>();
  const server = createServer(async (request, response) => {
    let body = ''; for await (const chunk of request) body += chunk;
    if (request.url === '/tokenize') { response.writeHead(200, { 'content-type': 'application/json' }); response.end(JSON.stringify({ count: 1024, max_model_len: 65536 })); return; }
    const value = JSON.parse(body) as Record<string, unknown>; payloads.push(value);
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    const packet = (delta: object, finish_reason: string | null = null) => response.write(`data: ${JSON.stringify({ id: 'local-test', object: 'chat.completion.chunk', model: 'local-thinking', choices: [{ index: 0, delta, finish_reason }] })}\n\n`);
    packet({ role: 'assistant' });
    if ((value.chat_template_kwargs as { enable_thinking: boolean }).enable_thinking) {
      packet({ reasoning_content: 'PRIVATE REASONING' }); await release.promise;
    }
    packet({ content: value.max_tokens === 64 ? '资料比较测试' : 'Controlled answer.' }); packet({}, 'stop'); response.end('data: [DONE]\n\n');
  });
  server.listen(0, '127.0.0.1'); await new Promise<void>(resolve => server.once('listening', resolve));
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  const address = server.address(); assert.ok(address && typeof address === 'object');
  const base = fileURLToPath(new URL('../.artifacts/thinking-wire/', import.meta.url)); await mkdir(base, { recursive: true });
  const dataRoot = await mkdtemp(join(base, 'profile-'));
  const options = companyHostOptions(dataRoot, parseCompanyModelConfig({ baseURL: `http://127.0.0.1:${address.port}/v1`, model: 'local-thinking',
    authentication: 'none', contextWindow: 65536, inputModalities: ['text'], thinking: 'chat-template' }));
  const token = randomBytes(32).toString('hex');
  const host = await startAssistantHost(options), app = await listenAssistantApp(host, token);
  const page = await openAppTestPage({ origin: app.origin, token });
  t.after(async () => { release.resolve(); await page.close(); await app.dispose(); await host.fiber.dispose(); await rm(dataRoot, { recursive: true, force: true }); });
  await page.wait(() => !!page.sessionId && !page.button('model-toggle').disabled, 'session ready');
  const submit = async (index: number) => {
    page.edit('controlled question ' + index); await page.wait(() => !page.button('send').disabled, 'ready to send'); page.button('send').click();
    await page.wait(() => page.rows('assistant').length === index && page.button('stop').hidden, 'answer complete');
  };
  await submit(1);
  await page.wait(() => payloads.some(p => p.max_tokens === 64), 'first title request captured');
  await page.wait(() => page.element('conversation-title').textContent === '资料比较测试', 'first title accepted');
  page.button('model-toggle').click(); assert.equal(page.element('model-details').querySelector<HTMLInputElement>('input[type=range]')?.value, '0');
  page.element('model-details').querySelector<HTMLButtonElement>('button[data-effort="medium"]')!.click();
  await page.wait(() => !page.button('model-toggle').disabled, 'thinking enabled');
  page.edit('controlled thinking question'); await page.wait(() => !page.button('send').disabled, 'thinking ready'); page.button('send').click();
  await page.wait(() => page.element('messages').textContent?.includes('正在思考…') === true, 'live reasoning caption');
  assert.equal(page.element('messages').textContent?.includes('PRIVATE REASONING'), false);
  assert.equal(page.button('model-toggle').disabled, false, 'preferences remain editable while the current request streams'); release.resolve();
  await page.wait(() => page.rows('assistant').length === 2 && page.button('stop').hidden, 'thinking answer done');
  assert.equal(page.element('messages').textContent?.includes('正在思考…'), false);
  assert.equal(page.element('conversation-title').textContent, '资料比较测试', 'later thinking turns keep the first accepted title');
  page.button('model-toggle').click(); assert.equal(page.element('model-details').querySelector<HTMLInputElement>('input[type=range]')?.value, '1');
  page.element('model-details').querySelector<HTMLButtonElement>('button[data-effort="off"]')!.click();
  await page.wait(() => !page.button('model-toggle').disabled, 'thinking disabled'); await submit(3);
  const main = payloads.filter(p => p.max_tokens !== 64), titles = payloads.filter(p => p.max_tokens === 64);
  assert.deepEqual(main.map(p => p.chat_template_kwargs), [{ enable_thinking: false }, { enable_thinking: true }, { enable_thinking: false }]);
  assert.equal(titles.length, 1); for (const title of titles) assert.deepEqual(title.chat_template_kwargs, { enable_thinking: false });
  for (const payload of payloads) {
    if (payload.max_tokens !== 64) assert.ok(typeof payload.max_tokens === 'number' && payload.max_tokens > 1024 && payload.max_tokens <= 65536,
      'official remaining-context allocation replaces the old 1024 product cap');
    for (const field of ['thinking_token_budget', 'reasoning_effort', 'thinking', 'reasoning']) assert.equal(Object.hasOwn(payload, field), false, field);
  }
});
