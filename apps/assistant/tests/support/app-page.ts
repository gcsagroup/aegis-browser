import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { JSDOM, VirtualConsole, requestInterceptor } from 'jsdom';
import { installDialogSupport } from './dialog.ts';

/** Actual built UI and TCP HTTP, with a controlled provider. This is not Chromium/CU. */
export async function openAppTestPage(options: {
  origin: string;
  token: string;
  storage?: Readonly<Record<string, string>>;
  denyStorageWrites?: boolean;
  beforeRequest?: (request: Request) => Promise<void | Response>;
  /** Test-only response gate: the real Host has replied, but the UI has not received the receipt yet. */
  afterResponse?: (request: Request, response: Response) => Promise<void>;
  /** Controlled browser facilities for focused UI tests; this is not a real browser API check. */
  initializeWindow?: (window: JSDOM['window']) => void;
  /** Native-owned surface teardown can revoke HTTP before pagehide arrives. */
  expectedCloseStatus?: 200 | 403 | (() => 200 | 403);
}) {
  const errors: string[] = [];
  const console = new VirtualConsole();
  console.on('jsdomError', error => errors.push(error.message));
  console.on('error', (...args: unknown[]) => errors.push(args.map(String).join(' ')));
  const closedResponse = Promise.withResolvers<void>();
  let dom!: JSDOM;
  let closed = false;
  const request = async (input: string | URL | Request, init?: RequestInit) => {
    const target = new URL(input instanceof Request ? input.url : String(input), options.origin);
    assert.equal(target.origin, options.origin, 'test page must not load an external resource');
    const incoming = new Request(input instanceof Request ? input : target, init);
    const failure = await options.beforeRequest?.(incoming);
    if (failure) return failure;
    incoming.signal.throwIfAborted();
    const headers = new Headers(incoming.headers);
    // Node fetch does not add the browser's Origin/Sec-Fetch metadata. This
    // explicit same-origin header does not claim to test Chromium's metadata.
    headers.set('origin', options.origin);
    const response = await fetch(incoming, { headers, redirect: 'error', credentials: 'omit' });
    if(options.afterResponse)await options.afterResponse(incoming, response);
    if (target.pathname === '/bridge/view/close') {
      const expected = typeof options.expectedCloseStatus === 'function' ? options.expectedCloseStatus() : options.expectedCloseStatus ?? 200;
      assert.equal(response.status, expected, 'the close response must match its explicit lifecycle expectation');
      if (response.status === 200) assert.deepEqual(await response.clone().json(), { ok: true });
      closedResponse.resolve();
    }
    return response;
  };
  const html = await (await request('/')).text();
  dom = new JSDOM(html, {
    url: `${options.origin}/#${options.token}`, runScripts: 'dangerously', pretendToBeVisual: true,
    virtualConsole: console,
    resources: { interceptors: [requestInterceptor(incoming => request(incoming))] },
    beforeParse(window) {
      installDialogSupport(window);
      Object.assign(window, { Request, Response, Headers, AbortController, AbortSignal,
        ReadableStream, TextEncoder, TextDecoder, structuredClone });
      options.initializeWindow?.(window);
      for (const [key, value] of Object.entries(options.storage ?? {})) window.localStorage.setItem(key, value);
      if (options.denyStorageWrites) Object.defineProperty(window.Storage.prototype, 'setItem', {
        value() { throw new window.DOMException('controlled quota limit', 'QuotaExceededError'); }, configurable: true,
      });
      window.fetch = async (input: string | URL | Request, init?: RequestInit) => {
        const response = await request(input, init);
        return new Proxy(response, { get(target, property) {
          if (property === 'json') return async () => window.JSON.parse(await target.text());
          const value = Reflect.get(target, property, target);
          return typeof value === 'function' ? value.bind(target) : value;
        } });
      };
    },
  });
  const element = <T extends HTMLElement>(id: string) => dom.window.document.getElementById(id) as T;
  const wait = async (predicate: () => boolean | Promise<boolean>, label: string, allowStatusError = false) => {
    const timeout = AbortSignal.timeout(10_000);
    while (true) {
      assert.deepEqual(errors, [], `page error while waiting for ${label}`);
      if (!allowStatusError) assert.equal(element('status').classList.contains('error'), false,
        `application error while waiting for ${label}: ${element('status').textContent}`);
      if (await predicate()) return;
      try { await delay(10, undefined, { signal: timeout }); }
      catch (error) { throw new Error(`Timed out waiting for ${label}; status=${element('status').textContent}; history=${element('history-search-status').textContent}; results=${element('history-search-results').textContent?.slice(0, 250)}`, { cause: error }); }
    }
  };
  return {
    dom, errors, wait, element,
    input: element<HTMLTextAreaElement>('input'),
    get sessionId() { return element('messages').dataset.sessionId ?? ''; },
    get historyItems() { return [...element('history-search-results').querySelectorAll<HTMLButtonElement>('button')]; },
    get currentPage() { return element('shared-summary').title; },
    get sharingPending() { return element('shared-page').getAttribute('aria-busy') === 'true'; },
    closePicker() { if (!element('page-picker').hidden) element<HTMLButtonElement>('add-pages').click(); },
    showHistory() {
      if (element('history-panel').hidden) element<HTMLButtonElement>('more').click();
    },
    showHistoryContext(id = element('messages').dataset.sessionId) {
      if (element('history-panel').hidden) element<HTMLButtonElement>('more').click();
      const row = [...element('history-search-results').querySelectorAll<HTMLButtonElement>('button')].find(button => button.dataset.sessionId === id);
      assert.ok(row, 'context target must exist in the real history list');
      row.dispatchEvent(new dom.window.MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: 30, clientY: 60 }));
    },
    currentSharing() {
      if (element('page-picker').hidden) element<HTMLButtonElement>('add-pages').click();
      const checkbox = element('page-options').querySelector<HTMLInputElement>('input[data-current="true"]');
      assert.ok(checkbox, 'the real picker must contain the current page'); return checkbox;
    },
    toggleCurrentSharing() { this.currentSharing().click(); },
    openHistory(id: string) {
      this.showHistory();
      const button = [...element('history-search-results').querySelectorAll<HTMLButtonElement>('button')].find(row => row.dataset.sessionId === id);
      assert.ok(button, 'the real history list must contain the requested chat'); button.click();
    },
    button: (id: string) => element<HTMLButtonElement>(id),
    rows: (role: 'user' | 'assistant') => [...dom.window.document.querySelectorAll(`.message.${role}`)].map(row => row.textContent),
    edit(text: string) {
      const input = element<HTMLTextAreaElement>('input');
      input.value = text;
      input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    },
    // Carry UI storage between page realms, like a surviving application
    // partition. The native partition identity is a separate browser check.
    storage() {
      const storage: Record<string, string> = {};
      for (let i = 0; i < dom.window.localStorage.length; i++) {
        const key = dom.window.localStorage.key(i)!;
        storage[key] = dom.window.localStorage.getItem(key)!;
      }
      return storage;
    },
    async close() {
      if (closed) return;
      closed = true;
      dom.window.dispatchEvent(new dom.window.Event('pagehide'));
      try {
        await Promise.race([closedResponse.promise, delay(5_000, undefined, { ref: false }).then(() => { throw new Error('view close did not reach HTTP server'); })]);
      } finally { dom.window.close(); }
    },
  };
}
