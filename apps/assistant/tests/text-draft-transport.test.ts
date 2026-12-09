import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { createAssistantHttpTransport, DraftPersistenceError } from '../src/client/http-transport.ts';
import { TEXT_DRAFT_LIMITS, type TextDraftSnapshot } from '../src/text-drafts.ts';

const initial: TextDraftSnapshot = { version: randomUUID(), revision: '', text: '', imageIds: [], documentIds: [], hasSelections: false, updatedAt: 0 };
const options = { baseURL: 'http://127.0.0.1:12345', token: 'a'.repeat(64) };
const path = (input: string | URL | Request) => new URL(input instanceof Request ? input.url : String(input)).pathname;

test('draft HTTP failure codes and malformed replies use fixed errors without raw diagnostics', async () => {
  let reply = Response.json(initial);
  const http = await createAssistantHttpTransport({ ...options, fetch: async input => path(input) === '/bridge/view/open'
    ? Response.json({ viewId: 'test-view' }) : path(input).startsWith('/bridge/editor/') ? reply : Response.json({ ok: true }) });
  try {
    for (const [status, code] of [[409, 'DRAFT_CONFLICT'], [507, 'DRAFT_LIMIT'], [500, 'DRAFT_STORAGE']] as const) {
      reply = Response.json({ code, error: 'Bearer secret C:/private/draft' }, { status });
      await assert.rejects(http.readEditorDraft('A'), error => error instanceof DraftPersistenceError && error.code === code && !/secret|private/.test(error.message));
    }
    reply = Response.json({ ...initial, text: 'x'.repeat(TEXT_DRAFT_LIMITS.characters + 1) });
    await assert.rejects(http.readEditorDraft('A'), error => error instanceof DraftPersistenceError && error.code === 'DRAFT_STORAGE');
  } finally { await http.dispose(); }
});

test('a hung draft request has a five-second bound and no automatic retries', { timeout: 10_000 }, async () => {
  let attempts = 0;
  const http = await createAssistantHttpTransport({ ...options, fetch: async (input, init) => {
    if (path(input) === '/bridge/view/open') return Response.json({ viewId: 'test-view' });
    if (!path(input).startsWith('/bridge/editor/')) return Response.json({ ok: true });
    ++attempts;
    return new Promise<Response>((_resolve, reject) => {
      init!.signal!.addEventListener('abort', () => reject(new Error('Bearer secret C:/private/draft')), { once: true });
    });
  } });
  try {
    const began = performance.now();
    await assert.rejects(http.readEditorDraft('A'), error => error instanceof DraftPersistenceError && error.code === 'DRAFT_STORAGE');
    assert.ok(performance.now() - began < 7_500); assert.equal(attempts, 1);
  } finally { await http.dispose(); }
});

test('closing aborts official RPC immediately while the captured editor save flushes before view close', async () => {
  const saveStarted = Promise.withResolvers<void>(), rpcStarted = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  let draftSignal!: AbortSignal, rpcSignal!: AbortSignal, closed = false;
  const http = await createAssistantHttpTransport({ ...options, fetch: async (input, init) => {
    if (path(input) === '/bridge/view/open') return Response.json({ viewId: 'test-view' });
    if (path(input) === '/bridge/editor/draft/write') {
      draftSignal = init!.signal!; saveStarted.resolve(); await release.promise;
      draftSignal.throwIfAborted(); return Response.json({ ...initial, revision: randomUUID(), version: randomUUID(), text: 'draft' });
    }
    if (path(input) === '/bridge/api/session/page') {
      rpcSignal = init!.signal!; rpcStarted.resolve();
      return new Promise<Response>((_resolve, reject) => { rpcSignal.addEventListener('abort', () => reject(rpcSignal.reason), { once: true }); });
    }
    if (path(input) === '/bridge/view/close') closed = true;
    return Response.json({ ok: true });
  } });
  const saving = http.writeEditorDraft({ sessionId: 'A', version: initial.version, revision: randomUUID(), text: 'draft', imageIds: [], documentIds: [], hasSelections: false });
  const rpc = http.transport.fetch!('/api/session/page', { method: 'POST', body: '{}' }).catch(() => {});
  await Promise.all([saveStarted.promise, rpcStarted.promise]); http.onBeforeClose(() => saving.then(() => {}));
  const closing = http.dispose(); assert.equal(rpcSignal.aborted, true); assert.equal(draftSignal.aborted, false); assert.equal(closed, false);
  release.resolve(); await closing; await rpc; assert.equal(closed, true); assert.equal(draftSignal.aborted, true);
});
