import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import { timingSafeEqual } from 'node:crypto';
import type { Context } from '@deepseek-ai/cordis';
import { bootInjections } from '@deepseek-ai/dsh-client-modules';
import { createAssistantHttpBridge } from './transport.ts';
import type { NativeBrowserClient } from '../browser/native-client.ts';
import { IMAGE_UPLOAD_PATH } from './image-attachments.ts';
import { IMAGE_INPUT_LIMITS } from '../images/policy.ts';
import { FILE_LIMITS } from '../files/formats.ts';
import { createModelSettings } from '../host/model-settings.ts';
import {LocalVisionError} from '../host/local-vision.ts';
import {normalizeUiLocale} from '../ui-locale.ts';

const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data: blob:; worker-src 'none'; frame-src 'none'; base-uri 'none'; object-src 'none'; form-action 'none'; frame-ancestors 'none';";
const MAX_BODY = 512 * 1024;
const staticFiles = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/app.css', ['app.css', 'text/css; charset=utf-8']],
]);

export async function listenAssistantApp(host: Context, token: string, options: { browser?: NativeBrowserClient; playwrightWorkspace?: boolean; uiLocale?: string } = {}) {
  if (!/^[a-f0-9]{64}$/.test(token)) throw new Error('A fresh 256-bit application capability is required');
  const locale = normalizeUiLocale(options.uiLocale);
  const bridge = createAssistantHttpBridge(host, { browser: options.browser, locale });
  const modelSettings = createModelSettings(host);
  const graph = host.clientModules.graph();
  const scripts = new Map<string, string>();
  const injections = bootInjections(graph).map((row, index) => {
    if (row.kind !== 'script') return row;
    const path = `/boot-scripts/${index}.js`;
    scripts.set(path, row.text);
    return { kind: 'script-src' as const, placement: row.placement, src: path };
  });
  const resourceKey = (value: string) => { const url = new URL(value, 'http://127.0.0.1/'); return url.pathname + url.search; };
  const bundles = new Set([...graph.batches, ...graph.entries].map(row => resourceKey(row.url)));
  const pin = JSON.parse(await readFile(new URL('../../../runtime-version.json', import.meta.url), 'utf8'));
  if (JSON.stringify(graph.release) !== JSON.stringify(pin.clientRelease)) throw new Error('Assistant Client release differs from the pinned graph');
  let origin = '';
  const server = createServer((request, response) => { void serve(request, response).catch(() => {
    if (response.headersSent) { response.destroy(); return; }
    response.writeHead(500, { 'Content-Type': 'text/plain' });
    response.end('Assistant request failed');
  }); });
  server.requestTimeout = 30_000;
  server.headersTimeout = 10_000;

  function reject(response: ServerResponse, status: number) { response.writeHead(status); response.end('Request refused'); }
  async function serve(incoming: IncomingMessage, outgoing: ServerResponse) {
    outgoing.setHeader('Cache-Control', 'no-store');
    outgoing.setHeader('Content-Security-Policy', CSP);
    outgoing.setHeader('X-Content-Type-Options', 'nosniff');
    outgoing.setHeader('Referrer-Policy', 'no-referrer');
    outgoing.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), clipboard-read=(), clipboard-write=(self), display-capture=(), fullscreen=(), payment=()');
    if (incoming.headers.host !== origin.slice('http://'.length)) return reject(outgoing, 403);
    const url = new URL(incoming.url ?? '/', origin);
    const bundle = bundles.has(url.pathname + url.search);
    if (url.origin !== origin || (url.search && !bundle && url.pathname !== IMAGE_UPLOAD_PATH) || url.pathname.includes('%') || url.pathname.includes('\\')) return reject(outgoing, 400);
    const privateRoute = url.pathname === '/boot' || url.pathname.startsWith('/bridge/');
    const settingsRoute = url.pathname === '/settings/models';
    const requestOrigin = incoming.headers.origin;
    const sameOrigin = requestOrigin === origin || (requestOrigin === undefined && incoming.headers['sec-fetch-site'] === 'same-origin');
    let surfaceId: string | undefined;
    if (settingsRoute) {
      // Native settings proxy alone holds the process bootstrap credential.
      // Sidebar surface credentials and web origins cannot manage secrets.
      const given = incoming.headers.authorization?.replace(/^Bearer /, '') ?? '';
      if (incoming.method !== 'POST' || requestOrigin !== 'chrome://settings'
        || !/^[a-f0-9]{64}$/.test(given) || !timingSafeEqual(Buffer.from(given), Buffer.from(token))) return reject(outgoing, 403);
      const abort = new AbortController();
      incoming.once('aborted', () => abort.abort());
      outgoing.once('close', () => { if (!outgoing.writableFinished) abort.abort(); });
      let size = 0; const chunks: Buffer[] = [];
      for await (const chunk of incoming.iterator({ destroyOnReturn: false })) {
        size += chunk.length;
        if (size > 128 * 1024) { incoming.resume(); return reject(outgoing, 413); }
        chunks.push(chunk);
      }
      let input: unknown; try { input = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { return reject(outgoing, 400); }
      const visionOperation = input !== null && typeof input === 'object' && 'op' in input
        && ['vision-state', 'vision-download', 'vision-cancel', 'vision-enable'].includes(String(input.op));
      const result = visionOperation ? await (async () => {
        try { return {ok: true, vision: await host.localVision.handleSettings(input, abort.signal)}; }
        catch (error) { return error instanceof LocalVisionError
          ? {ok: false, code: error.code, error: error.message}
          : {ok: false, code: 'VISION_UNAVAILABLE', error: '本地视觉辅助暂时不可用，请稍后重试。'}; }
      })() : await modelSettings.handle(input, abort.signal);
      if (!outgoing.destroyed) { outgoing.writeHead(200, { 'Content-Type': 'application/json' }); outgoing.end(JSON.stringify(result)); }
      return;
    }
    if (privateRoute) {
      const header = incoming.headers.authorization;
      const given = typeof header === 'string' && header.startsWith('Bearer ') ? header.slice(7) : '';
      if (!/^[a-f0-9]{64}$/.test(given) || !sameOrigin) return reject(outgoing, 403);
      surfaceId = options.browser?.resolveCapability(given);
      if (surfaceId === undefined && !timingSafeEqual(Buffer.from(given), Buffer.from(token))) return reject(outgoing, 403);
    } else if (url.pathname !== '/' && ((requestOrigin !== undefined && requestOrigin !== origin)
      || ['cross-site', 'same-site'].includes(String(incoming.headers['sec-fetch-site'])))) return reject(outgoing, 403);
    if (!privateRoute && incoming.method !== 'GET') return reject(outgoing, 405);
    if (url.pathname === '/boot') {
      if (incoming.method !== 'GET') return reject(outgoing, 405);
      outgoing.writeHead(200, { 'Content-Type': 'application/json' });
      outgoing.end(JSON.stringify({ injections, release: graph.release, browser: { connected: surfaceId !== undefined,
        ...surfaceId !== undefined && options.playwrightWorkspace ? { workspace: 'playwright' } : {} } }));
      return;
    }
    if (url.pathname.startsWith('/bridge/')) {
      const abort = new AbortController();
      incoming.once('aborted', () => abort.abort());
      outgoing.once('close', () => { if (!outgoing.writableFinished) abort.abort(); });
      const imageUpload = url.pathname === IMAGE_UPLOAD_PATH;
      const limit = imageUpload ? (url.searchParams.has('mediaType') ? IMAGE_INPUT_LIMITS.maxImageBytes : FILE_LIMITS.bytes) : MAX_BODY;
      if (Number(incoming.headers['content-length']) > limit) { incoming.resume(); return reject(outgoing, 413); }
      let bytes = 0; let oversized = false; let requestBody: BodyInit | undefined;
      if (imageUpload && incoming.method === 'POST') {
        // Enter the scoped bridge before waiting for upload bytes. Canceling a
        // view must wake the official upload reader even if the sender stalls.
        const iterator = incoming.iterator({ destroyOnReturn: false });
        let canceled = false;
        const drain = () => { void iterator.return?.().catch(() => {}); incoming.resume(); };
        requestBody = new ReadableStream<Uint8Array>({
          async pull(controller) {
            try {
              const item = await iterator.next();
              if (canceled) return;
              if (item.done) { controller.close(); return; }
              bytes += item.value.length;
              if (bytes > limit) { oversized = true; drain(); controller.error(new Error('Image upload exceeds the byte limit')); return; }
              controller.enqueue(item.value);
            } catch (error) { if (!canceled) controller.error(error); }
          },
          cancel() { canceled = true; drain(); },
        });
      } else {
        const chunks: Buffer[] = [];
        for await (const chunk of incoming.iterator({ destroyOnReturn: false })) {
          bytes += chunk.length;
          if (bytes > limit) { incoming.resume(); return reject(outgoing, 413); }
          chunks.push(chunk);
        }
        if (bytes) requestBody = Buffer.concat(chunks);
      }
      const init: RequestInit & { duplex: 'half' } = { method: incoming.method, headers: incoming.headers as HeadersInit,
        signal: abort.signal, duplex: 'half', ...requestBody ? { body: requestBody } : {} };
      const request = new Request(url, init);
      const result = await bridge.handle(request, surfaceId);
      if (imageUpload) { void request.body?.cancel().catch(() => {}); incoming.resume(); }
      if (oversized) return reject(outgoing, 413);
      outgoing.writeHead(result.status, Object.fromEntries(result.headers));
      if (result.body === null) { outgoing.end(); return; }
      const reader = result.body.getReader();
      const cancel = () => { void reader.cancel().catch(() => undefined); };
      abort.signal.addEventListener('abort', cancel, { once: true });
      await (async () => {
        while (!abort.signal.aborted) {
          const item = await reader.read();
          if (item.done) break;
          if (!outgoing.write(item.value)) await new Promise<void>((accept, reject) => {
            const cleanup = () => { outgoing.off('drain', drained); outgoing.off('close', closed); };
            const drained = () => { cleanup(); accept(); };
            const closed = () => { cleanup(); reject(new Error('Client disconnected')); };
            outgoing.once('drain', drained); outgoing.once('close', closed);
          });
        }
      })().finally(async () => {
        abort.signal.removeEventListener('abort', cancel);
        await reader.cancel().catch(() => undefined);
        reader.releaseLock();
      });
      // A failed source must terminate the transfer, never look like a normal
      // EOF (in particular, attachment digest verification can fail at its tail).
      if (abort.signal.aborted) outgoing.destroy(); else outgoing.end();
      return;
    }
    const staticFile = staticFiles.get(url.pathname);
    if (staticFile !== undefined) {
      const file = url.pathname === '/' && locale !== 'zh-CN' ? `index.${locale}.html` : staticFile[0];
      const bytes = await readFile(new URL(`../../browser/${file}`, import.meta.url));
      outgoing.writeHead(200, { 'Content-Type': staticFile[1] }); outgoing.end(bytes); return;
    }
    const script = scripts.get(url.pathname);
    if (script !== undefined) {
      outgoing.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' }); outgoing.end(script); return;
    }
    // The graph supplies a finite list of actual immutable bundle paths. No arbitrary file serving.
    if (bundle) {
      const result = await host.clientModules.fetchBundle(new Request(url));
      outgoing.writeHead(result.status, Object.fromEntries(result.headers));
      outgoing.end(Buffer.from(await result.arrayBuffer())); return;
    }
    reject(outgoing, 404);
  }
  await new Promise<void>((accept, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => { server.off('error', reject); accept(); });
  });
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('Assistant did not bind a TCP loopback port');
  origin = `http://127.0.0.1:${address.port}`;
  return { origin, port: address.port, async dispose() {
    await bridge.dispose();
    server.closeAllConnections();
    await new Promise<void>((accept, reject) => server.close(error => error ? reject(error) : accept()));
  } };
}
