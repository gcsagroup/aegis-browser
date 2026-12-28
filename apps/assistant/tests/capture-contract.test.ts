import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { PassThrough } from 'node:stream';
import { createHash } from 'node:crypto';
import { parseCaptureDocument, parseCaptureManifest, type BrowserCaptureManifest } from '../src/browser/capture.ts';
import { NativeBrowserClient } from '../src/browser/native-client.ts';
import { parseBrowserSurfaceState } from '../src/client/browser-context.ts';
import type { BrowserContextPreparation } from '../src/host/browser-context.ts';

const scope = { profileId: 'P', windowId: 'W' };
const source = (url = 'chrome://new-tab-page/') => ({ ...scope, tabId: 'T', documentId: 'D', url, title: '新标签页' });
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lWQAAAAASUVORK5CYII=', 'base64');
const manifest = (): BrowserCaptureManifest => ({ captureId: 'C', sessionId: 'S', document: source(), capturedAt: '2026-11-09T00:00:00Z',
  source: 'browser-region', mimeType: 'image/png', width: 1, height: 1, byteLength: png.length, sha256: createHash('sha256').update(png).digest('hex') });

test('capture identity accepts NTP and blank without enabling DOM documents', () => {
  for (const url of ['chrome://newtab/', 'chrome://new-tab-page/', 'about:blank', 'https://example.test/']) {
    assert.deepEqual(parseCaptureDocument(source(url), scope), source(url));
  }
  for (const url of ['chrome://settings/', 'chrome://password-manager/', 'about:blank/', 'about:blank/#x', 'file:///C:/private.png', 'devtools://devtools/', 'https://u:p@example.test/']) {
    assert.throws(() => parseCaptureDocument(source(url), scope));
  }
  assert.throws(() => parseCaptureDocument({ ...source(), profileId: 'foreign' }, scope));
  const tab = { tabId: 'T', title: source().title, url: source().url, document: null, captureDocument: source(), shared: false };
  const state = { version: 1, status: 'unsupported', enabled: false, sessionId: 'S', selectionKey: 'K', activeTabId: 'T',
    document: null, captureDocument: source(), canCaptureRegion: true, tabs: [tab], sharedTabs: [] };
  assert.equal(parseBrowserSurfaceState(state).document, null);
  assert.equal(parseBrowserSurfaceState(state).canCaptureRegion, true);
  assert.throws(() => parseBrowserSurfaceState({ ...state, document: source() }), /网页身份/);
});

test('capture URL admission matches native root NTP and about-blank query/fragment variants', () => {
  for (const url of ['chrome://newtab/#x', 'chrome://new-tab-page/?foo=1', 'about:blank#x', 'about:blank?foo=1']) {
    assert.equal(parseCaptureDocument(source(url), scope).url, url);
  }
});

test('raw image pixel identity remains available without an HTML reading document', () => {
  const document = source('https://example.test/chart.png');
  const tab = { tabId: 'T', title: document.title, url: document.url, document: null, captureDocument: document, shared: true };
  const state = parseBrowserSurfaceState({ version: 1, status: 'unsupported', enabled: true,
    sessionId: 'S', selectionKey: 'K', activeTabId: 'T', document: null, captureDocument: document,
    canCaptureRegion: true, tabs: [tab], sharedTabs: [tab] });
  assert.equal(state.canCaptureRegion, true);
  assert.equal(state.document, null);
  assert.equal(state.sharedTabs[0]?.document, null);
  assert.deepEqual(state.captureDocument, document);
});

test('manifest rejects another session/document/window, pixels and inconsistent byte budgets', () => {
  assert.deepEqual(parseCaptureManifest(manifest(), 'C', 'S', source()), manifest());
  for (const changed of [{ captureId: 'other' }, { sessionId: 'other' }, { document: { ...source(), windowId: 'other' } },
    { document: { ...source(), documentId: 'other' } }, { document: source('https://other.test/') },
    { width: 8193 }, { width: 5000, height: 5000 }, { width: 1.5 }, { byteLength: 5 * 1024 * 1024 + 1 }, { sha256: 'not-a-hash' }]) {
    assert.throws(() => parseCaptureManifest({ ...manifest(), ...changed }, 'C', 'S', source()));
  }
});

type Packet = { kind: string; id?: string; method?: string; payload?: Record<string, any>; result?: unknown; ok?: boolean };
type FixtureOptions = {
  data?: Buffer;
  supported?: boolean;
  begin?: (packet: Packet) => unknown;
  status?: (packet: Packet) => unknown;
  read?: (packet: Packet) => unknown;
  mutateManifest?: (value: BrowserCaptureManifest) => unknown;
};
/** Real framed NativeChannel/NativeBrowserClient, synthetic native pixels/facts. No browser/model. */
async function framed(t: TestContext, options: FixtureOptions = {}) {
  const input = new PassThrough(), output = new PassThrough();
  const browser = new NativeBrowserClient({ input, output, timeoutMs: 1000 });
  browser.configureSessions({ async createSession() { return 'S'; }, async verifySession(id) { assert.equal(id, 'S'); } });
  t.after(() => browser.close());
  const requests: Packet[] = [], events: Packet[] = [];
  const pixels = options.data ?? png;
  const material = () => ({ ...manifest(), byteLength: pixels.length, sha256: createHash('sha256').update(pixels).digest('hex') });
  const opened = Promise.withResolvers<void>(); let buffered = Buffer.alloc(0);
  const send = (value: unknown) => {
    const json = Buffer.from(JSON.stringify(value)), bytes = Buffer.alloc(json.length + 4);
    bytes.writeUInt32LE(json.length); json.copy(bytes, 4); input.write(bytes);
  };
  const respond = (packet: Packet): unknown => {
    const p = packet.payload!;
    if (packet.method === 'context/catalog') return { revision: 1, activeTabId: 'T', nextCursor: null,
      ...options.supported === false ? {} : { captureSupported: true },
      tabs: [{ tabId: 'T', documentId: null, url: source().url, title: source().title, captureDocument: source(),
        creation: { kind: 'existing', userInitiated: null }, bindingSessionId: 'S', sharedSessionIds: [] }] };
    if (packet.method === 'context/bind') return { sessionId: 'S' };
    if (packet.method === 'context/capture-begin') {
      assert.deepEqual(p, { contextId: 'WCTX', surfaceId: 'V', sessionId: 'S', document: source() });
      return options.begin?.(packet) ?? { captureId: 'C' };
    }
    if (packet.method === 'context/capture-status') return options.status?.(packet) ?? { captureId: 'C', state: 'ready', manifest: options.mutateManifest?.(material()) ?? material() };
    if (packet.method === 'context/capture-read') return options.read?.(packet) ?? { captureId: 'C', offset: p.offset,
      data: pixels.subarray(p.offset, p.offset + 128 * 1024).toString('base64'), done: p.offset + 128 * 1024 >= pixels.length };
    if (packet.method === 'context/capture-release') return { released: true };
    throw new Error(`Unexpected native request ${packet.method}`);
  };
  output.on('data', (bytes: Buffer) => {
    buffered = Buffer.concat([buffered, bytes]);
    while (buffered.length >= 4 && buffered.length >= buffered.readUInt32LE() + 4) {
      const length = buffered.readUInt32LE(), packet = JSON.parse(buffered.subarray(4, 4 + length).toString()) as Packet;
      buffered = buffered.subarray(4 + length);
      if (packet.kind === 'response') { assert.equal(packet.ok, true); opened.resolve(); }
      else if (packet.kind === 'event') events.push(packet);
      else if (packet.kind === 'request') {
        requests.push(packet);
        queueMicrotask(() => {
          try { send({ version: 2, kind: 'response', id: packet.id, ok: true, result: respond(packet) }); }
          catch { send({ version: 2, kind: 'response', id: packet.id, ok: false, error: 'protocol-error' }); }
        });
      }
    }
  });
  send({ version: 2, kind: 'request', id: 'OPEN', method: 'surface/open', payload: { surfaceId: 'V', contextId: 'WCTX', capability: 'a'.repeat(64), scope } });
  await opened.promise;
  const state = await browser.state('V'); assert.equal(state.sessionId, 'S'); assert.ok(state.selectionKey);
  return { browser, requests, events, state,
    capture: (signal?: AbortSignal) => browser.captureRegion('V', 'S', state.selectionKey!, signal) };
}

test('real framed NTP capture returns exact bytes and cannot manufacture readable page context', async t => {
  const h = await framed(t); const result = await h.capture();
  assert.equal(h.state.document, null); assert.equal(h.state.canCaptureRegion, true);
  assert.deepEqual(result.data, png); assert.deepEqual(result.manifest, manifest());
  assert.equal(h.requests.filter(row => row.method === 'context/capture-release').length, 1);
  await h.browser.bindPrompt('V', 'S', 'IMAGE-TURN', h.state.selectionKey!);
  await assert.rejects(h.browser.bindPrompt('V', 'S', 'IMAGE-TURN', h.state.selectionKey!, true), /scope-mismatch/);
  const prepared = await h.browser.prepare({ sessionId: 'S', requestId: 'IMAGE-TURN', signal: new AbortController().signal } as BrowserContextPreparation);
  assert.deepEqual(prepared, { status: 'not-shared', sources: [], messagePage: { tabId: 'T', shared: false, readable: false } });
  assert.equal(h.requests.filter(row => row.method === 'context/read').length, 0);
});

test('old native without capture handshake receives no new capture RPC', async t => {
  const h = await framed(t, { supported: false });
  await assert.rejects(h.capture(), /unsupported-page/);
  assert.equal(h.requests.some(row => row.method?.startsWith('context/capture-')), false);
});

test('framed multi-chunk capture advances exact offsets through a short final chunk', async t => {
  // The fixture is about transport/source integrity; this adds synthetic bytes
  // after a tiny PNG so that the native carrier must use more than one frame.
  const data = Buffer.concat([png, Buffer.alloc(128 * 1024 + 17, 0xa5)]);
  const h = await framed(t, { data }); const result = await h.capture();
  assert.deepEqual(result.data, data);
  assert.deepEqual(h.requests.filter(row => row.method === 'context/capture-read').map(row => row.payload!.offset), [0, 128 * 1024]);
});

for (const fault of ['offset', 'missing', 'done', 'hash', 'png-dimensions', 'scope'] as const) {
  test(`framed capture rejects ${fault} corruption and still releases native bytes`, async t => {
    const h = await framed(t, {
      mutateManifest(value) {
        if (fault === 'hash') return { ...value, sha256: '0'.repeat(64) };
        if (fault === 'png-dimensions') return { ...value, width: 2 };
        if (fault === 'scope') return { ...value, document: { ...value.document, profileId: 'FOREIGN' } };
        return value;
      },
      read(packet) {
        const value = { captureId: 'C', offset: packet.payload!.offset, data: png.toString('base64'), done: true };
        if (fault === 'offset') value.offset += 1;
        if (fault === 'missing') value.data = png.subarray(0, -1).toString('base64');
        if (fault === 'done') value.done = false;
        return value;
      },
    });
    await assert.rejects(h.capture());
    assert.equal(h.requests.filter(row => row.method === 'context/capture-release').length, 1);
  });
}

test('abort during human selection releases an allocated capture and never reads pixels', async t => {
  const abort = new AbortController();
  const h = await framed(t, { status() { abort.abort(new Error('controlled selection canceled')); return { captureId: 'C', state: 'pending' }; } });
  await assert.rejects(h.capture(abort.signal), /controlled selection canceled/);
  assert.equal(h.requests.filter(row => row.method === 'context/capture-read').length, 0);
  assert.equal(h.requests.filter(row => row.method === 'context/capture-release').length, 1);
});

test('abort before begin receipt sends cancellation for the original RPC without inventing a capture handle', async t => {
  const abort = new AbortController();
  const h = await framed(t, { begin() { abort.abort(new Error('controlled lost begin')); return { captureId: 'C' }; } });
  await assert.rejects(h.capture(abort.signal), /controlled lost begin/);
  await new Promise<void>(resolve => setImmediate(resolve));
  const begun = h.requests.find(row => row.method === 'context/capture-begin'); assert.ok(begun);
  assert.equal(h.events.some(row => row.method === 'request/cancel' && row.payload?.id === begun.id), true);
  assert.equal(h.requests.some(row => row.method === 'context/capture-read' || row.method === 'context/capture-release'), false);
});

for (const reason of ['viewport-changed', 'unavailable']) {
  test(`native capture ${reason} retains its actual reason and releases without reading pixels`, async t => {
    const h = await framed(t, { status() { return { captureId: 'C', state: 'canceled', reason }; } });
    await assert.rejects(h.capture(), error => error instanceof Error && 'code' in error && error.code === reason);
    assert.equal(h.requests.some(row => row.method === 'context/capture-read'), false);
    assert.equal(h.requests.filter(row => row.method === 'context/capture-release').length, 1);
  });
}
