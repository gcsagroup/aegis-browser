import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM, VirtualConsole, requestInterceptor } from 'jsdom';
import type { Context } from '@deepseek-ai/cordis';
import { bootInjections } from '@deepseek-ai/dsh-client-modules';
import { startAssistantHost } from '../src/host/host.ts';
import { createAssistantHttpBridge } from '../src/server/transport.ts';
import { readDraft } from '../src/client/draft.ts';
import { FixtureModel } from './support/runtime.ts';

test('the built app preserves typing and explicit clears before the real Client loads its initial session', { timeout: 30_000 }, async t => {
  const root = fileURLToPath(new URL('../.artifacts/app-draft-tests/', import.meta.url));
  await mkdir(root, { recursive: true });
  const dataRoot = await mkdtemp(join(root, 'profile-'));
  const fixture = new FixtureModel();
  const host = await startAssistantHost({ dataRoot, model: { provider: 'fixture-only', model: 'fixture' },
    prepare(ctx: Context) { ctx.inject(['llm'], child => { child.llm.registerAdapter(['fixture-only'], fixture); }); },
  });
  t.after(async () => {
    await host.fiber.dispose();
    assert.ok(resolve(dataRoot).startsWith(resolve(root) + sep));
    await rm(dataRoot, { recursive: true, force: true });
  });
  const { sessionId } = await host.sessionController.create({});
  const origin = 'http://127.0.0.1:12345';
  const graph = host.clientModules.graph();
  const scripts = new Map<string, string>();
  const injections = bootInjections(graph).map((row, index) => {
    if (row.kind !== 'script') return row;
    const src = `/boot-scripts/${index}.js`;
    scripts.set(src, row.text);
    return { kind: 'script-src' as const, placement: row.placement, src };
  });
  const bundles = new Set([...graph.batches, ...graph.entries].map(row => {
    const target = new URL(row.url, origin);
    return target.pathname + target.search;
  }));
  const html = await readFile(new URL('../browser/index.html', import.meta.url), 'utf8');
  for (const text of ['在服务连接前输入的新问题', '']) await t.test(text ? 'typing wins over a stored draft' : 'an explicit clear wins over a stored draft', async st => {
    const bridge = createAssistantHttpBridge(host);
    const bootRequested = Promise.withResolvers<void>();
    const releaseBoot = Promise.withResolvers<void>();
    const browserErrors: string[] = [];
    const console = new VirtualConsole();
    console.on('jsdomError', error => browserErrors.push(error.message));
    console.on('error', (...args: unknown[]) => browserErrors.push(args.map(String).join(' ')));
    let dom!: JSDOM;
    // All resource loads stay in-process. Host bundles, official Client services
    // and the HTTP bridge are real; no request can fall through to a socket.
    const serve = async (request: Request): Promise<Response> => {
      const target = new URL(request.url);
      assert.equal(target.origin, origin);
      if (target.pathname === '/boot') {
        bootRequested.resolve();
        await releaseBoot.promise;
        request.signal.throwIfAborted();
        return Response.json({ injections, release: graph.release });
      }
      if (target.pathname.startsWith('/bridge/')) return bridge.handle(request);
      if (target.pathname === '/app.js' || target.pathname === '/app.css') {
        const body = await readFile(new URL(`../browser${target.pathname}`, import.meta.url));
        return new Response(body, { headers: { 'content-type': target.pathname.endsWith('.js') ? 'text/javascript' : 'text/css' } });
      }
      const script = scripts.get(target.pathname);
      if (script !== undefined) return new Response(script, { headers: { 'content-type': 'text/javascript' } });
      if (bundles.has(target.pathname + target.search)) return host.clientModules.fetchBundle(request);
      throw new Error(`Unexpected in-process page resource: ${target.pathname}`);
    };
    dom = new JSDOM(html, {
      url: `${origin}/#${'a'.repeat(64)}`, runScripts: 'dangerously', pretendToBeVisual: true, virtualConsole: console,
      resources: { interceptors: [requestInterceptor(serve)] },
      beforeParse(window) {
        Object.assign(window, { Request, Response, Headers, AbortController, AbortSignal, ReadableStream, TextEncoder, TextDecoder, structuredClone });
        window.localStorage.setItem('aegis.selected', sessionId);
        window.localStorage.setItem(`aegis.draft.${sessionId}`, JSON.stringify({ revision: 'stored', text: '此前保存的旧草稿' }));
        window.fetch = async (input: string | URL | Request, init?: RequestInit) => {
          const response = await serve(new Request(new URL(String(input), origin), init));
          // Just like a browser, JSON is decoded in the receiving page realm.
          return new Proxy(response, { get(target, property) {
            if (property === 'json') return async () => dom.window.JSON.parse(await target.text());
            const value = Reflect.get(target, property, target);
            return typeof value === 'function' ? value.bind(target) : value;
          } });
        };
      },
    });
    st.after(async () => {
      releaseBoot.resolve();
      dom.window.dispatchEvent(new dom.window.Event('pagehide'));
      try { await bridge.dispose(); } finally { dom.window.close(); }
    });
    await Promise.race([bootRequested.promise, new Promise<never>((_, reject) => {
      const timer = setTimeout(() => reject(new Error(`Built app did not request boot: ${browserErrors.join('; ')}`)), 5_000);
      timer.unref();
      void bootRequested.promise.then(() => clearTimeout(timer));
    })]);
    const input = dom.window.document.getElementById('input') as HTMLTextAreaElement;
    input.value = '用户刚输入的内容';
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    input.value = text;
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    const initialized = new Promise<void>((accept, reject) => {
      const timer = setTimeout(() => { observer.disconnect(); reject(new Error(`App did not initialize: ${browserErrors.join('; ')}`)); }, 10_000);
      const check = () => {
        const status = dom.window.document.getElementById('status')!;
        if (status.classList.contains('error')) { clearTimeout(timer); observer.disconnect(); reject(new Error(status.textContent ?? 'Startup failed')); }
        else if (!(dom.window.document.getElementById('new') as HTMLButtonElement).disabled) { clearTimeout(timer); observer.disconnect(); accept(); }
      };
      const observer = new dom.window.MutationObserver(check);
      observer.observe(dom.window.document.body, { subtree: true, childList: true, attributes: true, characterData: true });
      check();
    });
    releaseBoot.resolve();
    await initialized;
    assert.equal(dom.window.document.getElementById('messages')!.dataset.sessionId, sessionId);
    assert.equal(input.value, text);
    assert.equal(readDraft(dom.window.localStorage, sessionId).text, text);
    assert.equal(fixture.calls.length, 0);
    assert.deepEqual(browserErrors, []);
  });
});
