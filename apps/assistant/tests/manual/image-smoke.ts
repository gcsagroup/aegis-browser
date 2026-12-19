/** Explicit real-model acceptance. Only the checked-in public synthetic fixture is allowed. */
import assert from 'node:assert/strict';
import { randomBytes, createHash } from 'node:crypto';
import { readFile, mkdir, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Context } from '@deepseek-ai/cordis';
import type { SessionBinding, SessionReference } from '@deepseek-ai/dsh-api-session-controller/client';
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment';
import type { FileUploadFetch } from '@deepseek-ai/dsh-client-file-upload/types';
import type { SessionId } from '@deepseek-ai/dsh-session/types';
import { companyHostOptions, parseCompanyModelConfig } from '../../src/host/company-model.ts';
import { startAssistantHost } from '../../src/host/host.ts';
import { listenAssistantApp } from '../../src/server/app.ts';
import { createAssistantHttpTransport } from '../../src/client/http-transport.ts';
import { createTestClient, type TestAssistantClient } from '../support/client.ts';
import { publishedClientModules, type Observable } from '../support/runtime.ts';

const appRoot = dirname(fileURLToPath(import.meta.resolve('@gcsa-aegis/assistant/package.json')));
const repository = resolve(appRoot, '../..');
const expectedConfig = resolve(repository, '.artifacts/reviews/assistant-search-history-2026-11-08/company-with-search.json');
const imagePath = resolve(repository, '.artifacts/reviews/assistant-vision-feasibility-2026-11-09/a.png');
const artifactRoot = resolve(repository, '.artifacts/reviews/assistant-image-official-real-2026-11-09');
const [configArgument] = process.argv.slice(2).filter(value => value !== '--');
assert.equal(resolve(configArgument ?? ''), expectedConfig, 'Supply the explicitly authorized company model configuration');
const supplied = parseCompanyModelConfig(JSON.parse(await readFile(expectedConfig, 'utf8')));
const config = { ...supplied, search: undefined, maxTokens: Math.min(512, supplied.maxTokens ?? 512) };
const imageBytes = await readFile(imagePath);
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const imageSha256 = sha256(imageBytes);
const question = '请读取图片中央的五位数字，并分别数出红色圆形、蓝色方块的数量。只输出 JSON，字段为 code、red、blue；看不清的值写 unknown。不要联网。';
const expected = { code: '53220', red: 3, blue: 2 };
await mkdir(artifactRoot, { recursive: true });
const dataRoot = await mkdtemp(join(artifactRoot, 'profile-'));
const providerEndpoint = new URL(config.baseURL);
const originalFetch = globalThis.fetch;
const providerRequests: { imageCount: number; tools: number; inlineImages: boolean }[] = [];
let phase = 'boot'; let answer = ''; let terminal: string | undefined; let sessionId: SessionId | undefined;
let imageReference: ImageAttachmentRef | undefined;
const mark = (value: string) => { phase = value; process.stdout.write(JSON.stringify({ phase }) + '\n'); };
let host: Context | undefined;
let app: Awaited<ReturnType<typeof listenAssistantApp>> | undefined;
let carrier: Awaited<ReturnType<typeof createAssistantHttpTransport>> | undefined;
let client: TestAssistantClient | undefined;
let reference: SessionReference | undefined;
const started = performance.now();
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.origin === providerEndpoint.origin && url.pathname === `${providerEndpoint.pathname.replace(/\/$/, '')}/chat/completions`) {
    // Inspect transiently, retaining only counts. Never persist bodies, data URLs or headers.
    const encoded = typeof init?.body === 'string' ? init.body : input instanceof Request ? await input.clone().text() : '';
    const body = JSON.parse(encoded) as { messages?: { content?: unknown }[]; tools?: unknown[] };
    const images = (body.messages ?? []).flatMap(message => Array.isArray(message.content) ? message.content.filter(part => part && typeof part === 'object' && part.type === 'image_url') : []);
    providerRequests.push({ imageCount: images.length, tools: body.tools?.length ?? 0,
      inlineImages: images.every(part => typeof part.image_url?.url === 'string' && part.image_url.url.startsWith('data:image/')) });
    await writeFile(join(artifactRoot, 'provider-request-counts.json'), JSON.stringify(providerRequests));
  }
  return originalFetch(input, init);
};

async function until<T>(source: Observable<T>, predicate: (value: T) => boolean, label: string, timeoutMs = 20_000): Promise<T> {
  if (predicate(source.getSnapshot())) return source.getSnapshot();
  return new Promise((accept, reject) => {
    let remove = () => {};
    const timer = setTimeout(() => { remove(); reject(new Error(`Timed out: ${label}`)); }, timeoutMs);
    const check = () => { const value = source.getSnapshot(); if (predicate(value)) { clearTimeout(timer); remove(); accept(value); } };
    remove = source.subscribe(check); check();
  });
}
async function boot(): Promise<void> {
  mark('host-start');
  const options = companyHostOptions(dataRoot, config);
  host = await startAssistantHost({ ...options, search: undefined, contextualTitles: false });
  mark('tcp-listen');
  const token = randomBytes(32).toString('hex'); app = await listenAssistantApp(host, token);
  const origin = app.origin; let view = '';
  const authFetch: typeof fetch = (input, init) => {
    const request = new Request(input, init); const headers = new Headers(request.headers);
    headers.set('origin', origin); headers.set('authorization', `Bearer ${token}`);
    if (headers.has('x-aegis-view')) view = headers.get('x-aegis-view')!;
    return globalThis.fetch(request, { headers });
  };
  carrier = await createAssistantHttpTransport({ baseURL: origin, token, fetch: authFetch });
  const fileUploadFetch: FileUploadFetch = (input, init) => {
    const url = new URL(String(input), origin + '/');
    assert.equal(url.origin, origin); assert.equal(url.pathname, '/api/session/uploadFileBinary');
    const headers = new Headers(init.headers); headers.set('x-aegis-view', view);
    return authFetch(origin + '/bridge' + url.pathname + url.search, { ...init, headers });
  };
  mark('client-install');
  client = await createTestClient(carrier.transport, publishedClientModules({ fileUploadFetch }));
  await until(client.connection.generation, value => value !== undefined, 'official Client connected');
}
async function close(): Promise<void> {
  reference?.release(); reference = undefined;
  mark('close-client-and-carrier');
  const closingClient = client, closingCarrier = carrier; client = undefined; carrier = undefined;
  // Match the real page's pagehide path: aborting the carrier must not wait for
  // the Client whose open follow streams depend on that physical cancellation.
  return (async () => {
    const results = await Promise.allSettled([closingCarrier?.dispose(), closingClient?.dispose()]);
    const failed = results.find(result => result.status === 'rejected');
    if (failed?.status === 'rejected') throw failed.reason;
  })().finally(async () => {
      mark('close-http');
      try { await app?.dispose(); } finally { app = undefined; mark('close-host'); await host?.fiber.dispose(); host = undefined; }
  });
}
const events = (binding: SessionBinding) => binding.eventSource.getSnapshot().entries.map(row => row.event);
const persistedImages = (binding: SessionBinding) => events(binding).flatMap(event => event.type === 'user/message'
  ? event.data.content.flatMap(part => part.type === 'image' ? [part.attachment] : []) : []);

try {
  await boot();
  sessionId = await client!.sessions.create(); reference = client!.sessions.retain(sessionId, { source: 'assistantView' });
  const binding = await reference.ready;
  mark('upload');
  const uploaded = await client!.fileUpload.uploadImage(sessionId, new Blob([new Uint8Array(imageBytes)], { type: 'image/png' }), 'image/png', 'synthetic-a.png');
  assert.equal(uploaded.ok, true, 'Official image upload must be accepted'); if (!uploaded.ok) throw new Error('Official image upload refused');
  imageReference = uploaded.value.image;
  const submission = binding.session.beginSubmission({ mode: 'queue', text: question,
    attachments: [{ type: 'image', value: { previewUrl: 'blob:manual-synthetic-image', width: imageReference.width, height: imageReference.height } }] });
  mark('prompt');
  const accepted = await binding.session.prompt([{ type: 'text', text: question }, { type: 'file', receiptId: uploaded.value.receiptId }], 'queue', undefined, submission.requestId);
  assert.equal(accepted.ok, true, 'Official Host must admit the receipt prompt');
  mark('generation');
  await until(binding.eventSource, () => events(binding).some(event => event.type === 'turn/end'), 'formal image turn end', 120_000);
  mark('idle');
  await until(binding.session, state => !state.running, 'official idle state');
  const end = events(binding).findLast(event => event.type === 'turn/end'); terminal = end?.type === 'turn/end' ? end.data.reason.kind : undefined;
  answer = events(binding).flatMap(event => event.type === 'assistant/message' ? event.data.message.content.flatMap(part => part.type === 'text' ? [part.text] : []) : []).join('\n');
  assert.equal(terminal, 'completed', 'Formal turn must complete');
  assert.equal(providerRequests.length, 1, 'Exactly one real model request must carry the image');
  assert.equal(providerRequests[0]!.imageCount, 1);
  assert.equal(providerRequests[0]!.inlineImages, true);
  assert.equal(persistedImages(binding).filter(image => image.attachmentId === imageReference!.attachmentId).length, 1);
  mark('history-read');
  const read = await binding.session.readAttachment(imageReference); assert.equal(read.ok, true); if (!read.ok) throw new Error('Official history image read refused');
  const stored = await host!.attachments.readImage(imageReference);
  assert.deepEqual(new Uint8Array(read.value.data), new Uint8Array(stored.data), 'Client history bytes must match the official immutable attachment');
  const storedSha256 = sha256(read.value.data);
  assert.equal(imageReference.attachmentId, `sha256:${storedSha256}`);
  mark('flush'); await host!.sessionPersistence.flush();
  mark('cold-reopen');
  await close(); await boot(); await client!.sessions.refresh();
  reference = client!.sessions.retain(sessionId, { source: 'assistantView' }); const reopened = await reference.ready;
  const recovered = persistedImages(reopened).find(image => image.attachmentId === imageReference!.attachmentId);
  assert.ok(recovered, 'A fresh Host and Client must recover the image reference from formal history');
  const cold = await reopened.session.readAttachment(recovered); assert.equal(cold.ok, true); if (!cold.ok) throw new Error('Cold image read refused');
  assert.equal(sha256(cold.value.data), storedSha256); assert.equal(providerRequests.length, 1, 'Cold history recovery must not regenerate an answer');
  mark('quality-check');
  const candidate = answer.match(/\{[\s\S]*\}/)?.[0];
  let actual: Record<string, unknown> | undefined;
  try { actual = candidate ? JSON.parse(candidate) as Record<string, unknown> : undefined; } catch { /* Retain the real answer when format or recognition fails. */ }
  const qualityMatch = actual !== undefined && String(actual.code) === expected.code && actual.red === expected.red && actual.blue === expected.blue;
  const result = {
    status: qualityMatch ? 'passed' : 'chain-passed-quality-failed',
    scope: 'public synthetic image; real 26B provider; official Node Client factories, TCP, Host attachment and prompt; no native window or screenshot capture',
    model: config.model, runtime: 'DSH ' + JSON.parse(await readFile(resolve(appRoot, 'runtime-version.json'), 'utf8')).release,
    fixture: 'assistant-vision-feasibility-2026-11-09/a.png', fixtureSha256: imageSha256,
    sessionId, terminal, answer, expected, actual, qualityMatch, providerRequests,
    image: { ...imageReference, originalBytesMatchStored: imageSha256 === storedSha256 },
    clientReadMatchesOfficialStore: true, coldReopenHistoryRead: true, coldReopenAddedModelRequests: 0,
    elapsedMs: Math.round(performance.now() - started),
    limits: ['one basic synthetic image only', 'no native screenshot/clipboard/IDB/window acceptance', 'no complex Chinese, small print, multi-image or local fallback evaluation'],
  };
  await writeFile(join(artifactRoot, 'official-chain-result.json'), JSON.stringify(result, null, 2));
  await writeFile(join(artifactRoot, 'official-answer.md'), answer);
  assert.equal(qualityMatch, true, 'The actual model answer must match the undisclosed image truth');
  process.stdout.write(JSON.stringify({ status: result.status, terminal, qualityMatch, providerRequests, coldReopenHistoryRead: true,
    artifact: join(artifactRoot, 'official-chain-result.json') }, null, 2));
} catch (error) {
  await writeFile(join(artifactRoot, 'failure.json'), JSON.stringify({ status: 'failed', phase, terminal, answer, providerRequests,
    errorName: error instanceof Error ? error.name : 'unknown',
    errorSummary: error instanceof Error && providerRequests.length === 0 ? error.message.replaceAll(config.baseURL, '[provider]').replace(/Bearer\s+[^\s"',}]+/gi, '[redacted]').slice(0, 300) : undefined,
    frames: error instanceof Error ? error.stack?.split('\n').filter(line => /^\s+at /.test(line)).slice(0, 4) : undefined,
    elapsedMs: Math.round(performance.now() - started) }, null, 2));
  process.stderr.write(JSON.stringify({ status: 'failed', phase, terminal, providerRequests, artifact: join(artifactRoot, 'failure.json') }));
  process.exitCode = 1;
} finally {
  try { await close(); } finally {
    globalThis.fetch = originalFetch;
    assert.equal(dirname(resolve(dataRoot)), resolve(artifactRoot));
    await rm(dataRoot, { recursive: true, force: true });
  }
}
