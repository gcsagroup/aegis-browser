import { readFile } from 'node:fs/promises';
import type { Context } from '@deepseek-ai/cordis';
import { bootInjections } from '@deepseek-ai/dsh-client-modules';
import { JSDOM, VirtualConsole } from 'jsdom';
import type { AssistantPage } from '../../src/client/boot.ts';
import type * as BrowserShell from '../../src/client/boot.ts';
import type { ClientTransportHooks } from '@deepseek-ai/dsh-client-connection/client';
import { inProcessCarrier } from './runtime.ts';

export interface BrowserTestClient extends AssistantPage {
  readonly globals: { process: string; require: string; fs: string };
  readonly platformModules: readonly string[];
  readonly loadedBundles: readonly string[];
  readonly browserErrors: readonly string[];
  readonly bootProbe: { duplicateError?: string; calls: { A: number; B: number } };
}

interface BrowserTestOptions { failApplication?: boolean; concurrentBoot?: boolean; forbidCodeGeneration?: boolean }

/** Real DOM realm; official injections, scripts, module system and Loader all run inside it. */
export async function createBrowserTestClient(host: Context, options: BrowserTestOptions = {}): Promise<BrowserTestClient> {
  const browserErrors: string[] = [];
  const console = new VirtualConsole();
  console.on('jsdomError', error => browserErrors.push(error.message));
  console.on('error', (...args: unknown[]) => browserErrors.push(args.map(String).join(' ')));
  const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>', {
    url: 'http://127.0.0.1/', runScripts: 'dangerously', pretendToBeVisual: true, virtualConsole: console,
  });
  // jsdom lacks Fetch/stream APIs. Supply real Node Web APIs, never mock DSH services.
  Object.assign(dom.window, {
    Request, Response, Headers, AbortController, AbortSignal, ReadableStream,
    TextEncoder, TextDecoder, structuredClone,
  });
  if (options.forbidCodeGeneration) {
    const deny = () => { throw new Error('Controlled page forbids dynamic string code generation'); };
    dom.window.Function = new Proxy(dom.window.Function, { apply: deny, construct: deny });
    dom.window.eval = new Proxy(dom.window.eval, { apply: deny });
    // This is an execution probe, not a claim that jsdom enforces Chromium CSP/Trusted Types.
  }
  const carrier = inProcessCarrier(host);
  // Wire JSON must be decoded in its receiving realm, just as a real socket/IPC carrier does.
  const toPage = (value: unknown) => value === undefined ? undefined : dom.window.JSON.parse(JSON.stringify(value));
  const toHost = (value: unknown) => value === undefined ? undefined : JSON.parse(JSON.stringify(value));
  let page: AssistantPage | undefined;
  const loadedBundles: string[] = [];
  const graph = host.clientModules.graph();
  const bootstrap = new Set(graph.batches.filter(batch => batch.phase === 'bootstrap').map(batch => batch.url));
  const executeScript = (code: string) => {
    let failure: unknown;
    const onError = (event: ErrorEvent) => { failure = event.error ?? new Error(event.message); };
    dom.window.addEventListener('error', onError);
    try {
      const script = dom.window.document.createElement('script');
      script.textContent = code;
      dom.window.document.head.append(script);
      script.remove();
      if (failure !== undefined) throw failure;
    } finally { dom.window.removeEventListener('error', onError); }
  };
  const loadScript = async (url: string) => {
    loadedBundles.push(url);
    if (options.failApplication && !bootstrap.has(url)) throw new Error('Controlled application bundle failure');
    const target = new URL(url, 'http://127.0.0.1/');
    if (target.origin !== 'http://127.0.0.1') throw new Error('Unexpected bundle origin');
    const response = await host.clientModules.fetchBundle(new Request(target));
    if (!response.ok) throw new Error(`Host bundle fetch failed: ${response.status} ${target.pathname}`);
    executeScript(await response.text());
  };
  try {
    executeScript(await readFile(new URL('../../browser/shell.js', import.meta.url), 'utf8'));
    const shell = dom.window.AegisAssistantPage as typeof BrowserShell;
    await shell.applyIndexInjections(bootInjections(graph), loadScript);
    const transport: ClientTransportHooks = {
      loadBundle: loadScript,
      async fetch(input, init) {
        const response = await carrier.transport.fetch!(input, init);
        return new Proxy(response, { get(target, property) {
          if (property === 'json') return async () => dom.window.JSON.parse(await target.text());
          const value = Reflect.get(target, property, target);
          return typeof value === 'function' ? value.bind(target) : value;
        } });
      },
      async *openStream(endpoint, payload, signal, uplink) {
        const encoded = async function* () { if (uplink !== undefined) for await (const value of uplink) yield toHost(value); };
        try {
          for await (const value of carrier.transport.openStream!(endpoint, toHost(payload), signal, encoded())) yield toPage(value);
        } catch (error) {
          const failure = host.typertGateway.wireStream.failure(error);
          const decoded = new dom.window.Error(failure.message) as Error & { dshRemoteStreamFailure: object };
          decoded.dshRemoteStreamFailure = toPage({ kind: 'remote', code: failure.code, details: failure.details });
          throw decoded;
        }
      },
    };
    const bootProbe: BrowserTestClient['bootProbe'] = { calls: { A: 0, B: 0 } };
    const track = (route: 'A' | 'B'): ClientTransportHooks => ({
      ...transport,
      fetch(input, init) { bootProbe.calls[route]++; return transport.fetch!(input, init); },
      openStream(endpoint, payload, signal, uplink) {
        bootProbe.calls[route]++;
        return transport.openStream!(endpoint, payload, signal, uplink);
      },
    });
    const first = shell.bootAssistantPage(track('A'));
    if (options.concurrentBoot) {
      const [one, two] = await Promise.allSettled([first, shell.bootAssistantPage(track('B'))]);
      if (two.status === 'fulfilled') { await two.value.dispose(); throw new Error('Duplicate boot unexpectedly succeeded'); }
      bootProbe.duplicateError = String(two.reason);
      if (one.status === 'rejected') throw one.reason;
      page = one.value;
    } else { page = await first; }
    const activePage = page;
    return {
      services: page.services, modules: page.modules,
      globals: { process: typeof dom.window.process, require: typeof dom.window.require, fs: typeof dom.window.fs },
      platformModules: shell.ASSISTANT_PLATFORM_MODULES, loadedBundles, browserErrors, bootProbe,
      async dispose() {
        try { await activePage.dispose(); }
        finally { try { await carrier.dispose(); } finally { dom.window.close(); } }
      },
    };
  } catch (error) {
    await page?.dispose();
    await carrier.dispose();
    dom.window.close();
    if (browserErrors.length > 0) throw new Error(`${String(error)}; DOM errors: ${browserErrors.join('; ')}`, { cause: error });
    throw error;
  }
}
