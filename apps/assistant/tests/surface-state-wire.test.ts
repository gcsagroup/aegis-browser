import assert from 'node:assert/strict';
import {test} from 'node:test';
import {browserSurfaceWire, COMPACT_BROWSER_STATE_FORMAT, BROWSER_STATE_FORMAT_HEADER} from '../src/browser/surface-state-wire.ts';
import type {NativeSurfaceState} from '../src/browser/session-contract.ts';
import {parseBrowserSurfaceState} from '../src/client/browser-context.ts';
import {createAssistantHttpTransport} from '../src/client/http-transport.ts';

const stamp = '10000000-0000-4000-8000-000000000001';
function state(count: number, directory = true): NativeSurfaceState {
  const tabs = Array.from({length: count}, (_, i) => {
    const document = {profileId: 'P', windowId: 'W', tabId: `T${i}`, documentId: `D${i}`,
      url: `https://example.test/${i}`, title: `Page ${i}`};
    return {tabId: document.tabId, url: document.url, title: document.title, shared: true, document, captureDocument: document};
  });
  return {version: 1, sessionId: 'S', materialView: {sessionId: 'S', stamp}, selectionKey: 'K',
    conversationLifecycleVersion: 1, canUseWorkspace: true, canUseCurrentSource: true,
    ...directory ? {sharedDirectoryVersion: 1 as const, sharedDirectoryLimit: 32 as const} : {},
    activeTabId: tabs[0]?.tabId ?? null, status: count ? 'readable' : 'unsupported', enabled: count > 0,
    document: tabs[0]?.document ?? null, captureDocument: tabs[0]?.captureDocument ?? null,
    tabs, sharedTabs: tabs};
}

test('compact wire preserves all 32 identities and supports modern-create second parsing without mutating Native state', () => {
  const original = state(32), saved = JSON.stringify(original), compact = browserSurfaceWire(original, true);
  assert.equal(Object.hasOwn(compact as object, 'sharedTabs'), false);
  assert.equal(JSON.stringify(original), saved);
  const full = parseBrowserSurfaceState(original), parsed = parseBrowserSurfaceState(compact);
  assert.deepEqual(parsed, full);
  assert.deepEqual(parseBrowserSurfaceState(parsed), full);
  assert.equal(parsed.sharedTabs[31]!.document!.documentId, 'D31');
});

test('legacy, compact, capacity and capture guards remain separate and fail closed', () => {
  const legacy = state(10, false);
  assert.deepEqual(parseBrowserSurfaceState(browserSurfaceWire(legacy, true)), parseBrowserSurfaceState(legacy));
  assert.throws(() => parseBrowserSurfaceState(state(11, false)));
  assert.throws(() => parseBrowserSurfaceState(browserSurfaceWire(state(11, false), true)));
  assert.throws(() => parseBrowserSurfaceState(browserSurfaceWire(state(33), true)));
  const input = browserSurfaceWire(state(32), true) as Record<string, unknown>;
  for (const bad of [{...input, browserStateFormat: 'compact-v2'}, {...input, browserStateFormat: undefined},
    {...input, sharedTabs: []}, {...input, sharedDirectoryLimit: 64}, {...input, sharedDirectoryVersion: undefined},
    {...input, enabled: false}, {...input, activeTabId: 'missing'}, {...input, tabs: [state(1).tabs[0], state(1).tabs[0]]},
    {...input, captureDocument: {...state(1).captureDocument!, documentId: 'wrong'}}])
    assert.throws(() => parseBrowserSurfaceState(bad));
  const original = state(1); const image = {...original.tabs[0]!, document: null};
  const imageState = {...original, status: 'unsupported', document: null, tabs: [image], sharedTabs: [image], canCaptureRegion: true};
  assert.equal(parseBrowserSurfaceState(browserSurfaceWire(imageState as NativeSurfaceState, true)).document, null);
  assert.equal(parseBrowserSurfaceState(browserSurfaceWire(imageState as NativeSurfaceState, true)).canCaptureRegion, true);
});

test('actual compact JSON removes precisely the redundant member array, without cutting long metadata', () => {
  const original = state(32);
  for (const row of original.tabs) {
    const fields = {title: '中'.repeat(512), url: 'https://example.test/' + 'x'.repeat(4075)};
    Object.assign(row, fields); Object.assign(row.document!, fields); Object.assign(row.captureDocument!, fields);
  }
  const compact = browserSurfaceWire(original, true);
  const fullBytes = Buffer.byteLength(JSON.stringify(original)), compactBytes = Buffer.byteLength(JSON.stringify(compact));
  assert.ok(compactBytes < fullBytes * 0.6, `${compactBytes}/${fullBytes}`);
  assert.ok(compactBytes < 4 * 1024 * 1024);
  assert.deepEqual(parseBrowserSurfaceState(compact).tabs, parseBrowserSurfaceState(original).tabs);
});

test('new HTTP view opts in but still accepts an unchanged legacy server response', async t => {
  let header: string | null = null;
  const carrier = await createAssistantHttpTransport({token: 'controlled-wire-token-not-a-production-secret', baseURL: 'http://127.0.0.1', fetch: async (input, init) => {
    const request = new Request(input, init);
    if (new URL(request.url).pathname === '/bridge/view/open') {
      header = request.headers.get(BROWSER_STATE_FORMAT_HEADER); return Response.json({viewId: 'legacy-server'});
    }
    if (new URL(request.url).pathname === '/bridge/browser/state') return Response.json(state(2, false));
    return Response.json({ok: true});
  }});
  t.after(() => carrier.dispose());
  assert.equal(parseBrowserSurfaceState(await carrier.browserState()).sharedTabs.length, 2);
  assert.equal(header, COMPACT_BROWSER_STATE_FORMAT);
});
