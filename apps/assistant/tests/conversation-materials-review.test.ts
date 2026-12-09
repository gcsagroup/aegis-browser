import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash, randomUUID } from 'node:crypto';
import type { NativeConversationView } from '../src/browser/conversation-view.ts';
import { createNativeFixture } from './support/native.ts';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lWQAAAAASUVORK5CYII=', 'base64');

for (const mode of ['single', 'multiple'] as const) test(`a conversation change during the final source refresh cannot release ${mode} capture bytes`, { timeout: 10_000 }, async t => {
  let view: NativeConversationView = { sessionId: null, stamp: randomUUID() };
  let pixelsRead = false, catalogsAfterPixels = 0, baselineCatalogs = 0, attack = false;
  let captureDocument: Record<string, unknown>;
  const finalRefresh = Promise.withResolvers<ReturnType<ReturnType<typeof createNativeFixture>['pauseNextCatalog']>>();
  const native = createNativeFixture({ conversationViewVersion: 1, requestOwnerVersion: 1, workspaceVersion: 1,
    workspaceActionsVersion: 1, workspaceControlVersion: 1, workspaceCurrentSourceVersion: 1,
    conversationViewReply(payload) {
      if (payload.operation === 'select') {
        assert.equal(payload.expectedStamp, view.stamp);
        view = { sessionId: payload.sessionId, stamp: randomUUID() };
      } else assert.equal(payload.operation, 'state');
      return view;
    },
    captureReply(method, payload) {
      assert.equal(payload.sessionId, 'page-B');
      if (method === 'context/capture-begin') {
        captureDocument = payload.document;
        return { captureId: 'capture-B' };
      }
      if (method === 'context/capture-status') {
        const manifest = { captureId: mode === 'single' ? 'capture-B' : 'region-B', sessionId: 'page-B',
          document: captureDocument, capturedAt: '2026-12-06T00:00:00Z', source: 'browser-region',
          mimeType: 'image/png', width: 1, height: 1, byteLength: png.length,
          sha256: createHash('sha256').update(png).digest('hex') };
        return mode === 'single' ? { captureId: 'capture-B', state: 'ready', manifest }
          : { captureId: 'capture-B', state: 'pending', finished: false, removedRegionIds: [],
            regions: [{ captureId: 'region-B', state: 'ready', manifest }] };
      }
      if (method === 'context/capture-read') {
        pixelsRead = true;
        return { captureId: payload.regionId ?? 'capture-B', offset: payload.offset,
          data: png.toString('base64'), done: true };
      }
      if (method === 'context/capture-release') return { released: true, removedRegionIds: [] };
      throw new Error(`Unexpected Native method ${method}`);
    },
  });
  // Observe the real outgoing frames. A clean control capture discovers the
  // final source-query boundary, so this test does not require any particular
  // ordering or number of product view checks.
  let buffered = Buffer.alloc(0);
  let activeGate: ReturnType<typeof native.pauseNextCatalog> | undefined;
  const observe = (bytes: Buffer) => {
    buffered = Buffer.concat([buffered, bytes]);
    while (buffered.length >= 4 && buffered.length >= buffered.readUInt32LE() + 4) {
      const length = buffered.readUInt32LE();
      const packet = JSON.parse(buffered.subarray(4, length + 4).toString()) as { kind: string; method?: string };
      buffered = buffered.subarray(length + 4);
      if (pixelsRead && packet.kind === 'request' && packet.method === 'context/catalog') {
        ++catalogsAfterPixels;
        if (attack && catalogsAfterPixels === baselineCatalogs) {
          activeGate = native.pauseNextCatalog(); finalRefresh.resolve(activeGate);
        }
      }
    }
  };
  native.output.on('data', observe);
  t.after(async () => { activeGate?.resume(); native.output.off('data', observe); await native.close(); });
  native.browser.configureSessions({ async createSession() { throw new Error('No new conversation is needed'); }, async verifySession() {} });
  native.addTab({ tabId: 'B', url: 'https://example.test/b', documentId: 'document-B',
    bindingSessionId: 'page-B', sharedSessionIds: [], activate: true });
  const surface = await native.open('view');
  const selected = await native.browser.selectConversationView(surface.id, 'chat-A', view.stamp);
  const state = await native.browser.state(surface.id);
  assert.equal(state.canUseCurrentSource, true, 'qualify the real view/source boundary');
  const gesture = { viewStamp: selected.stamp, currentSourceKey: state.currentSourceKey! };
  const capture = async () => {
    if (mode === 'single') return native.browser.captureRegion(surface.id, 'chat-A', state.selectionKey!, undefined, gesture);
    const picker = await native.browser.beginRegions(surface.id, 'chat-A', state.selectionKey!, 2, undefined, gesture);
    try { return await picker.read('region-B'); } finally { await picker.dispose(); }
  };
  assert.deepEqual((await capture()).data, png, 'same-source control delivers genuine fixture pixels');
  baselineCatalogs = catalogsAfterPixels;
  assert.ok(baselineCatalogs > 0, 'the control really performs source queries after reading pixels');
  pixelsRead = false; catalogsAfterPixels = 0; attack = true;
  const rejected = assert.rejects(capture(), /stale-document/, 'an expired destination proof cannot deliver captured pixels');
  const gate = await finalRefresh.promise;
  await gate.entered;
  // Only the selected conversation changes. B remains active, bound to
  // page-B, and at the same URL/document throughout the final source read.
  view = { sessionId: 'chat-C', stamp: randomUUID() };
  gate.resume();
  await rejected;
});
