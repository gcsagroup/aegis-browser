import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { request as httpRequest, type IncomingMessage } from 'node:http';
import { crc32, deflateSync } from 'node:zlib';
import * as Cordis from '@deepseek-ai/cordis';
import * as Gateway from '@deepseek-ai/dsh-api-gateway/client';
import * as Store from '@deepseek-ai/dsh-client-store';
import type { FileUploadFetch } from '@deepseek-ai/dsh-client-file-upload/types';
import type { SessionId } from '@deepseek-ai/dsh-session/types';
import { startAssistantHost } from '../src/host/host.ts';
import { listenAssistantApp } from '../src/server/app.ts';
import { createAssistantHttpTransport } from '../src/client/http-transport.ts';
import { IMAGE_INPUT_LIMITS } from '../src/images/policy.ts';
import { FixtureModel, waitFor } from './support/runtime.ts';
import { createTestClient, type AssistantClientModules } from './support/client.ts';

// The exact published Client factories, with browser globals and the documented upload hook.
function officialImageModules(fetch: FileUploadFetch): AssistantClientModules {
  const require = createRequire(import.meta.url);
  const externals: Record<string, unknown> = { '@deepseek-ai/cordis': Cordis,
    '@deepseek-ai/dsh-api-gateway/client': Gateway, '@deepseek-ai/dsh-client-store': Store };
  const load = <T>(name: string): T => {
    let result!: T;
    const filename = require.resolve(name + '/client');
    runInNewContext(readFileSync(filename, 'utf8'), {
      window: { __ModuleLoader__: { load(row: { id: string; factory(require: (id: string) => unknown): T }) {
        assert.equal(row.id, name); result = row.factory(id => { assert.ok(id in externals); return externals[id]; });
      } } }, __DSH_FILE_UPLOAD__: { fetch }, console, AbortController, AbortSignal, Blob, ReadableStream,
      URL, URLSearchParams, Request, Response, Headers, atob, btoa, Uint8Array,
      setTimeout, clearTimeout, setInterval, clearInterval, queueMicrotask, crypto, performance, structuredClone,
    }, { filename });
    return result;
  };
  return { fileUpload: load('@deepseek-ai/dsh-client-file-upload'), sessionController: load('@deepseek-ai/dsh-api-session-controller') };
}

function png(width = 2, height = 2, noisy = false): Uint8Array {
  const chunk = (type: string, data: Uint8Array) => {
    const payload = Buffer.concat([Buffer.from(type), data]); const head = Buffer.alloc(4); head.writeUInt32BE(data.length);
    const tail = Buffer.alloc(4); tail.writeUInt32BE(crc32(payload)); return Buffer.concat([head, payload, tail]);
  };
  const header = Buffer.alloc(13); header.writeUInt32BE(width); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 6;
  const scanlines = noisy ? randomBytes((width * 4 + 1) * height) : Buffer.alloc((width * 4 + 1) * height, 0);
  for (let row = 0; row < height; ++row) scanlines[row * (width * 4 + 1)] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(scanlines)), chunk('IEND', Buffer.alloc(0))]);
}

async function start(dataRoot: string) {
  const fixture = new FixtureModel();
  fixture.listModels = async provider => [{ provider, id: 'fixture', name: 'TEST ONLY', inputModalities: ['text', 'image'] }];
  const host = await startAssistantHost({ dataRoot, model: { provider: 'fixture-only', model: 'fixture' },
    prepare(ctx) { ctx.inject(['llm'], child => { child.llm.registerAdapter(['fixture-only'], fixture); }); } });
  const token = randomBytes(32).toString('hex'); const app = await listenAssistantApp(host, token);
  let view = '';
  const authFetch = async (input: string | URL | Request, init?: RequestInit) => {
    const request = new Request(input, init); const headers = new Headers(request.headers);
    headers.set('origin', app.origin); headers.set('authorization', `Bearer ${token}`);
    if (headers.has('x-aegis-view')) view = headers.get('x-aegis-view')!;
    return fetch(request, { headers });
  };
  const carrier = await createAssistantHttpTransport({ baseURL: app.origin, token, fetch: authFetch });
  const uploadFetch: FileUploadFetch = (input, init) => {
    const url = new URL(String(input), app.origin + '/');
    const headers = new Headers(init.headers); headers.set('x-aegis-view', view);
    return authFetch(app.origin + '/bridge' + url.pathname + url.search, { ...init, headers });
  };
  const client = await createTestClient(carrier.transport, officialImageModules(uploadFetch));
  await waitFor(client.connection.generation, value => value !== undefined);
  const call = (path: string, body: unknown, explicitView = view) => authFetch(app.origin + path, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-aegis-view': explicitView }, body: JSON.stringify(body),
  });
  const rpc = (method: string, request: object) => call('/bridge/api/' + method, {
    type: 'client-request', rpcId: randomUUID(), method, payload: { args: { request } },
  });
  const refs: { release(): void }[] = [];
  const retain = async (id: SessionId) => { const ref = client.sessions.retain(id, { source: 'assistantView' }); refs.push(ref); return ref.ready; };
  let closed = false;
  return { host, fixture, client, carrier, app, call, rpc, uploadFetch, retain,
    rawUpload(id: SessionId, data: Uint8Array, end = true) {
      let request!: ReturnType<typeof httpRequest>;
      const response = new Promise<IncomingMessage>((accept, reject) => {
        request = httpRequest(app.origin + `/bridge/api/session/uploadFileBinary?sessionId=${id}&mediaType=image%2Fpng`, {
          method: 'POST', headers: { origin: app.origin, authorization: `Bearer ${token}`, 'x-aegis-view': view, 'content-type': 'application/octet-stream' },
        }, reply => { reply.resume(); accept(reply); });
        request.on('error', reject);
      });
      request.write(data); if (end) request.end(); return { request, response };
    },
    upload: (id: SessionId, data = png(), mediaType: 'image/png' | 'image/jpeg' | 'image/webp' = 'image/png') =>
      client.context.fileUpload.uploadImage(id, new Blob([new Uint8Array(data)]), mediaType, 'capture.png'),
    async close() { if (closed) return; closed = true; for (const ref of refs) ref.release();
      await carrier.dispose(); await client.dispose(); await app.dispose(); await host.fiber.dispose(); },
  };
}
async function directory() {
  const base = fileURLToPath(new URL('../.artifacts/image-http-tests/', import.meta.url)); await mkdir(base, { recursive: true });
  return mkdtemp(join(base, 'profile-'));
}
async function cleanupDirectory(path: string) {
  const base = fileURLToPath(new URL('../.artifacts/image-http-tests/', import.meta.url));
  assert.equal(dirname(resolve(path)), resolve(base)); await rm(path, { recursive: true, force: true });
}

test('official image upload, receipt prompt and attachment history survive a Host restart', { timeout: 40_000 }, async t => {
  const root = await directory(); let h = await start(root);
  const gate = Promise.withResolvers<void>(); const entered = Promise.withResolvers<void>();
  t.after(async () => { gate.resolve(); try { await h.close(); } finally { await cleanupDirectory(root); } });
  h.host.on('agent/created', ({ agent }) => { agent.ctx.on('agent/pre-step', async (_step, next) => { entered.resolve(); await gate.promise; return next(); }); return undefined; });
  const id = await h.client.sessions.create(); const binding = await h.retain(id);
  const uploaded = await h.upload(id); assert.equal(uploaded.ok, true); if (!uploaded.ok) return;
  assert.equal(h.host.attachments.imageLimits.maxImageBytes, IMAGE_INPUT_LIMITS.maxImageBytes);
  assert.equal(h.host.attachments.imageLimits.maxMessageImageBytes, IMAGE_INPUT_LIMITS.maxMessageImageBytes);
  assert.equal(h.host.attachments.imageLimits.maxImagesPerMessage, IMAGE_INPUT_LIMITS.maxImagesPerMessage);
  assert.equal(h.host.attachments.imageLimits.maxImagePixels, 16_000_000);
  const submission = binding.session.beginSubmission({ mode: 'queue', text: '', attachments: [{ type: 'image', value: { previewUrl: 'blob:test-only', width: 2, height: 2 } }] });
  const content = [{ type: 'file' as const, receiptId: uploaded.value.receiptId }];
  assert.equal((await binding.session.prompt(content, 'queue', undefined, submission.requestId)).ok, true);
  await entered.promise; assert.equal(h.fixture.calls.length, 0);
  await h.host.sessionPersistence.flush();
  const files = await readdir(join(root, 'sessions'), { recursive: true });
  const log = (await Promise.all(files.filter(path => path.includes(id) && path.endsWith('session.v4.jsonl')).map(path => readFile(join(root, 'sessions', path), 'utf8')))).join('');
  assert.ok(log.includes(uploaded.value.image.attachmentId), 'the official flush makes the queued image reference durable before model execution');
  assert.equal(log.includes(Buffer.from(png()).toString('base64')), false, 'the journal stores references, not request base64');
  gate.resolve(); await waitFor(binding.session, state => !state.running && h.fixture.calls.length === 1);
  assert.ok(h.fixture.calls[0]!.messages.some(message => message.content.some(block => block.type === 'image' && block.attachment.attachmentId === uploaded.value.image.attachmentId)));
  const read = await binding.session.readAttachment(uploaded.value.image); assert.equal(read.ok, true);
  if (read.ok) assert.deepEqual(Buffer.from(read.value.data), Buffer.from((await h.host.attachments.readImage(uploaded.value.image)).data));
  assert.equal((await binding.session.prompt(content, 'queue', undefined, submission.requestId)).ok, true, 'accepted request IDs do not need an already retired upload receipt again');
  assert.equal(h.fixture.calls.length, 1);
  await h.close(); h = await start(root);
  await h.client.sessions.refresh(); const reopened = await h.retain(id);
  const history = await reopened.session.readAttachment(uploaded.value.image); assert.equal(history.ok, true);
  assert.equal(h.fixture.calls.length, 0, 'history recovery does not re-upload or call a model');
});

test('image carrier rejects foreign receipt/reference scopes, unsupported input and oversized bodies', { timeout: 40_000 }, async t => {
  const root = await directory(); const h = await start(root); t.after(async () => { try { await h.close(); } finally { await cleanupDirectory(root); } });
  const foreignView = await (await h.call('/bridge/view/open', {})).json() as { viewId: string };
  const a = await h.client.sessions.create(); const x = await h.retain(a); const b = await h.client.sessions.create();
  const upload = await h.upload(a); assert.equal(upload.ok, true); if (!upload.ok) return;
  const image = upload.value.image;
  assert.equal((await h.rpc('session/attachment', { sessionId: a, attachment: image })).status, 403, 'a staged draft is not formal history');
  assert.equal((await h.rpc('session/prompt', { sessionId: b, requestId: randomUUID(), mode: 'queue', content: [{ type: 'file', receiptId: upload.value.receiptId }] })).status, 400);
  assert.equal(h.fixture.calls.length, 0);
  const submission = x.session.beginSubmission({ mode: 'queue', text: 'look', attachments: [{ type: 'image', value: { previewUrl: 'blob:test-only' } }] });
  assert.equal((await x.session.prompt([{ type: 'text', text: 'look' }, { type: 'file', receiptId: upload.value.receiptId }], 'queue', undefined, submission.requestId)).ok, true);
  await waitFor(x.session, state => !state.running && h.fixture.calls.length === 1);
  assert.equal((await h.rpc('session/attachment', { sessionId: b, attachment: image })).status, 403, 'authorization to both Sessions does not transfer their image membership');
  assert.equal((await h.rpc('session/attachment', { sessionId: a, attachment: { ...image, name: 'forged.png' } })).status, 403);
  const common = { sessionId: a, requestId: randomUUID(), mode: 'queue' };
  assert.equal((await h.rpc('session/prompt', { ...common, content: [{ type: 'image', mediaType: 'image/png', data: Buffer.from(png()).toString('base64') }] })).status, 400);
  assert.equal((await h.rpc('session/prompt', { ...common, content: Array.from({ length: IMAGE_INPUT_LIMITS.maxImagesPerMessage + 1 }, () => ({ type: 'file', receiptId: upload.value.receiptId })) })).status, 400);
  const unsupported = await h.uploadFetch(`api/session/uploadFileBinary?sessionId=${a}&mediaType=image%2Fgif`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: new Blob([new Uint8Array(png())]) });
  assert.equal(unsupported.status, 400);
  const corrupt = await h.upload(a, new Uint8Array([1, 2, 3])); assert.equal(corrupt.ok, false);
  const mismatch = await h.upload(a, png(), 'image/jpeg'); assert.equal(mismatch.ok, false);
  const largeImage = png(1050, 1050, true); const receipts: { type: 'file'; receiptId: string }[] = [];
  assert.ok(largeImage.length < IMAGE_INPUT_LIMITS.maxImageBytes && largeImage.length * 3 > IMAGE_INPUT_LIMITS.maxMessageImageBytes);
  for (let index = 0; index < 3; ++index) {
    const staged = await h.upload(a, largeImage); assert.equal(staged.ok, true);
    if (staged.ok) receipts.push({ type: 'file', receiptId: staged.value.receiptId });
  }
  assert.equal((await h.rpc('session/prompt', { ...common, content: receipts })).status, 400, 'three individually valid images still obey the aggregate original-byte budget');
  assert.equal(h.fixture.calls.length, 1, 'an over-budget prompt never enters the model');
  const oversized = await h.uploadFetch(`api/session/uploadFileBinary?sessionId=${a}&mediaType=image%2Fpng`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: new Blob([new Uint8Array(IMAGE_INPUT_LIMITS.maxImageBytes + 1)]) });
  assert.equal(oversized.status, 413);
  const chunked = h.rawUpload(a, new Uint8Array(IMAGE_INPUT_LIMITS.maxImageBytes + 1));
  t.after(() => chunked.request.destroy());
  assert.equal((await chunked.response).statusCode, 413, 'the same limit applies without a Content-Length header');
  const denied = await h.call('/bridge/api/session/attachment', { type: 'client-request', rpcId: randomUUID(), method: 'session/attachment', payload: { args: { request: { sessionId: a, attachment: image } } } }, foreignView.viewId);
  assert.equal(denied.status, 400);
  const knownView = await (await h.call('/bridge/view/open', {})).json() as { viewId: string };
  const allowed = await h.call('/bridge/api/session/attachment', { type: 'client-request', rpcId: randomUUID(), method: 'session/attachment', payload: { args: { request: { sessionId: a, attachment: image } } } }, knownView.viewId);
  assert.equal(allowed.status, 200, 'an owner View opened after formal history discovers its Session');
});

test('closing a view wakes a real TCP upload that has not finished its body', { timeout: 20_000 }, async t => {
  const root = await directory(); const h = await start(root);
  t.after(async () => { try { await h.close(); } finally { await cleanupDirectory(root); } });
  const id = await h.client.sessions.create(); await h.retain(id);
  const entered = Promise.withResolvers<void>();
  const original = h.host.fileUploads.uploadImageStream.bind(h.host.fileUploads);
  h.host.fileUploads.uploadImageStream = request => { entered.resolve(); return original(request); };
  let saves = 0; const saveImages = h.host.attachments.saveImages.bind(h.host.attachments);
  h.host.attachments.saveImages = async request => { ++saves; return saveImages(request); };
  const upload = h.rawUpload(id, png().slice(0, 8), false); t.after(() => upload.request.destroy());
  await entered.promise;
  assert.equal((await h.call('/bridge/view/close', {})).status, 200);
  const response = await upload.response;
  assert.ok(response.statusCode && response.statusCode >= 400, 'view revocation ends the upload before the sender closes or supplies more bytes');
  assert.equal(saves, 0); assert.equal(h.fixture.calls.length, 0);
});
