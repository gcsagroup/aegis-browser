import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startAssistantHost } from '../src/host/host.ts';
import { listenAssistantApp } from '../src/server/app.ts';
import { createAssistantHttpTransport } from '../src/client/http-transport.ts';
import { textDrafts } from '../src/host/text-drafts.ts';
import { textDraftSnapshot, type TextDraftSnapshot } from '../src/text-drafts.ts';
import { createTestClient } from './support/client.ts';
import { FixtureModel, publishedClientModules, waitFor } from './support/runtime.ts';

async function setup(t: TestContext) {
  const base = fileURLToPath(new URL('../../.artifacts/restart-recovery-20261115/text-drafts-http/', import.meta.resolve('@gcsa-aegis/assistant/package.json')));
  await mkdir(base, { recursive: true }); const root = await mkdtemp(join(base, 'profile-')), model = new FixtureModel();
  const host = await startAssistantHost({ dataRoot: root, contextualTitles: false, skills: false, model: { provider: 'fixture-only', model: 'fixture' },
    prepare(ctx) { ctx.inject(['llm'], child => child.llm.registerAdapter(['fixture-only'], model)); } });
  const token = randomBytes(32).toString('hex'), app = await listenAssistantApp(host, token);
  const cleanups: (() => Promise<void>)[] = [];
  t.after(async () => { for (const cleanup of cleanups) await cleanup(); await app.dispose(); await host.fiber.dispose();
    assert.equal(dirname(resolve(root)), resolve(base)); await rm(root, { recursive: true, force: true }); });
  const post = (path: string, value: unknown, view?: string, headers: Record<string, string> = {}) => fetch(app.origin + path, {
    method: 'POST', headers: { 'content-type': 'application/json', origin: app.origin, authorization: `Bearer ${token}`, ...view ? { 'x-aegis-view': view } : {}, ...headers }, body: JSON.stringify(value),
  });
  const open = async () => (await (await post('/bridge/view/open', {})).json()).viewId as string;
  const discover = async (view: string) => {
    const response = await post('/bridge/api/session/list', { type: 'client-request', rpcId: randomUUID(), method: 'session/list', payload: { args: { _request: {} } } }, view);
    assert.equal(response.status, 200); assert.equal((await response.json()).result.ok, true);
  };
  return { root, host, model, app, token, post, open, discover, beforeClose(cleanup: () => Promise<void>) { cleanups.push(cleanup); } };
}
const patch = (sessionId: string, row: TextDraftSnapshot, text: string) => ({ sessionId, version: row.version, revision: randomUUID(), text, imageIds: [randomUUID()], documentIds: [randomUUID()], hasSelections: true });
const read = async (response: Response): Promise<TextDraftSnapshot> => { assert.equal(response.status, 200); const row: unknown = await response.json(); assert.ok(textDraftSnapshot(row)); return row; };

test('real draft HTTP requires capability, Origin, live view, discovered session and exact DTO; archive removes its draft', { timeout: 30000 }, async t => {
  const h = await setup(t), view = await h.open(), otherView = await h.open();
  const sid = (await h.host.sessionController.create({})).sessionId;
  const path = '/bridge/editor/draft/read';
  assert.equal((await h.post(path, { sessionId: sid }, view, { authorization: 'Bearer ' + 'a'.repeat(64) })).status, 403);
  assert.equal((await h.post(path, { sessionId: sid }, view, { origin: 'https://untrusted.invalid' })).status, 403);
  assert.equal((await h.post(path, { sessionId: sid }, 'not-a-live-view')).status, 410);
  assert.equal((await h.post(path, { sessionId: sid }, view)).status, 400);
  const knownView = await h.open();
  assert.equal((await h.post(path, { sessionId: sid }, knownView)).status, 200, 'a new owner View discovers an existing Session');
  await h.discover(view);
  const initial = await read(await h.post(path, { sessionId: sid }, view));
  const content = patch(sid, initial, 'PRIVATE-USER-DRAFT');
  for (const unexpected of [{ ...content, fileName: 'private.docx' }, { ...content, imageBytes: 'secret' }, { ...content, selection: { url: 'https://private.invalid' } },
    { ...content, imageCount: 1 }, { ...content, imageIds: ['not-a-local-draft-UUID'] }, { ...content, imageIds: [content.imageIds[0], content.imageIds[0]] },
    { ...content, imageIds: ['11111111-1111-1111-1111-111111111111'] }, { ...content, imageIds: [content.imageIds[0], content.imageIds[0].toUpperCase()] },
    { ...content, documentIds: [content.documentIds[0], content.documentIds[0]] }]) {
    assert.equal((await h.post('/bridge/editor/draft/write', unexpected, view)).status, 400);
  }
  const saved = await read(await h.post('/bridge/editor/draft/write', content, view));
  const stale = await h.post('/bridge/editor/draft/write', content, view); assert.equal(stale.status, 409); assert.equal((await stale.json()).code, 'DRAFT_CONFLICT');
  const another = (await h.host.sessionController.create({})).sessionId;
  assert.equal((await h.post(path, { sessionId: another }, view)).status, 400);
  assert.equal((await h.post(path, { sessionId: sid }, otherView)).status, 400);
  const archived = await h.post('/bridge/session/archive', { sessionId: sid }, view); assert.equal(archived.status, 200);
  assert.equal((await textDrafts(h.host).read(sid)).text, '');
  assert.equal(h.host.storageDomain.get('aegis_text_drafts')!.table('drafts').get(sid), undefined);
  const lateWrite = await h.post('/bridge/editor/draft/write', patch(sid, saved, 'late archive resurrection'), view);
  assert.equal(lateWrite.status, 409); assert.equal((await lateWrite.json()).code, 'DRAFT_CONFLICT');
  assert.equal(h.model.calls.length, 0, 'editor persistence and archive must not call the model');
  await h.post('/bridge/view/close', {}, view); assert.equal((await h.post(path, { sessionId: sid }, view)).status, 410);
});

test('draft HTTP reports finite quota and storage errors without including private bodies or paths', { timeout: 30000 }, async t => {
  const h = await setup(t), sid = (await h.host.sessionController.create({})).sessionId, view = await h.open(); await h.discover(view);
  const initial = await read(await h.post('/bridge/editor/draft/read', { sessionId: sid }, view));
  const huge = await h.post('/bridge/editor/draft/write', patch(sid, initial, 'x'.repeat(64001)), view);
  assert.equal(huge.status, 507); assert.equal((await huge.json()).code, 'DRAFT_LIMIT');
  await read(await h.post('/bridge/editor/draft/write', patch(sid, initial, 'PRIVATE-STORAGE-CANARY'), view));
  await h.host.storageDomain.get('aegis_text_drafts')!.close();
  const response = await h.post('/bridge/editor/draft/read', { sessionId: sid }, view); assert.equal(response.status, 500);
  const text = await response.text(); assert.equal(JSON.parse(text).code, 'DRAFT_STORAGE');
  assert.doesNotMatch(text, /PRIVATE-STORAGE-CANARY|stack|cause|C:\\|https?:\/\//); assert.equal(text.includes(h.root), false);
});

test('successful-accept cleanup checkpoints the official admitted message; a failed barrier preserves the draft and never replays', { timeout: 30000 }, async t => {
  const h = await setup(t); let view = '';
  const transport = await createAssistantHttpTransport({ token: h.token, baseURL: h.app.origin, fetch: async (input, init) => {
    const incoming = new Request(input, init), headers = new Headers(incoming.headers); headers.set('origin', h.app.origin);
    view = headers.get('x-aegis-view') ?? view; return fetch(incoming, { headers });
  } });
  const client = await createTestClient(transport.transport, publishedClientModules());
  const sid = await client.sessions.create(), reference = client.sessions.retain(sid, { source: 'assistantView' }), binding = await reference.ready;
  h.beforeClose(async () => { reference.release(); await client.dispose(); await transport.dispose(); });
  const initial = await read(await h.post('/bridge/editor/draft/read', { sessionId: sid }, view));
  const writing = patch(sid, initial, 'hold-for-stop'); await read(await h.post('/bridge/editor/draft/write', writing, view));
  const submission = binding.session.beginSubmission({ mode: 'queue', text: 'hold-for-stop', attachments: [] });
  assert.equal((await binding.session.prompt([{ type: 'text', text: 'hold-for-stop' }], 'queue', undefined, submission.requestId)).ok, true);
  await waitFor(binding.eventSource, () => binding.session.getSnapshot().running && h.model.calls.length === 1, 'generation active before draft cleanup');
  const accept = { sessionId: sid, version: initial.version, revision: writing.revision };
  const release = h.host.on('session/flush', () => { throw new Error('PRIVATE-FLUSH-CANARY'); });
  try {
    const response = await h.post('/bridge/editor/draft/accept', accept, view); assert.equal(response.status, 500);
    const error = await response.json(); assert.equal(error.code, 'DRAFT_STORAGE'); assert.equal(JSON.stringify(error).includes('PRIVATE-FLUSH-CANARY'), false);
    assert.equal((await textDrafts(h.host).read(sid)).text, 'hold-for-stop');
  } finally { release(); }
  const cleared = await read(await h.post('/bridge/editor/draft/accept', accept, view)); assert.equal(cleared.text, '');
  assert.equal(h.model.calls.length, 1); assert.equal((await binding.session.cancel()).ok, true);
  await waitFor(binding.session, state => !state.running);
  const events = (await h.host.sessionQuery.readSession(sid)).events;
  assert.equal(events.filter(row => row.type === 'user/message' && row.data.source.kind === 'user').length, 1);
  const user = events.filter(row => row.type === 'user/message').find(row => row.data.source.kind === 'user');
  assert.ok(user && 'rpcId' in user.data.source); assert.equal(user.data.source.rpcId, submission.requestId);
});
