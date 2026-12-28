import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import type { Context } from '@deepseek-ai/cordis';
import { startAssistantHost } from '../src/host/host.ts';
import { textDrafts, TextDraftError } from '../src/host/text-drafts.ts';
import { TEXT_DRAFT_LIMITS, type TextDraftSnapshot } from '../src/text-drafts.ts';
import { FixtureModel } from './support/runtime.ts';

async function setup(t: TestContext) {
  const base = fileURLToPath(new URL('../../.artifacts/restart-recovery-20261115/text-drafts-store/', import.meta.resolve('@gcsa-aegis/assistant/package.json')));
  await mkdir(base, { recursive: true }); const root = await mkdtemp(join(base, 'profile-'));
  const hosts = new Set<Context>();
  const open = async (directory = root) => {
    const host = await startAssistantHost({ dataRoot: directory, contextualTitles: false, skills: false, model: { provider: 'fixture-only', model: 'fixture' },
      prepare(ctx) { ctx.inject(['llm'], child => child.llm.registerAdapter(['fixture-only'], new FixtureModel())); } });
    hosts.add(host); return host;
  };
  t.after(async () => { for (const host of hosts) await host.fiber.dispose(); assert.equal(dirname(resolve(root)), resolve(base)); await rm(root, { recursive: true, force: true }); });
  return { root, open, async close(host: Context) { await host.fiber.dispose(); hosts.delete(host); } };
}
const write = (sessionId: string, snapshot: TextDraftSnapshot, text: string, fields: Partial<Pick<TextDraftSnapshot, 'revision' | 'imageIds' | 'documentIds' | 'hasSelections'>> = {}) => ({
  sessionId, version: snapshot.version, revision: randomUUID(), text, imageIds: [], documentIds: [], hasSelections: false, ...fields,
});
const conflict = (error: unknown) => error instanceof TextDraftError && error.code === 'DRAFT_CONFLICT' && error.status === 409;
const limit = (error: unknown) => error instanceof TextDraftError && error.code === 'DRAFT_LIMIT' && error.status === 507;

test('text-only drafts survive cold Host reopening and remain separate across sessions and Profiles', { timeout: 30000 }, async t => {
  const h = await setup(t); let host = await h.open(), store = textDrafts(host);
  const initial = await store.read('A'); const saved = await store.write(write('A', initial, 'PRIVATE-TEXT-ONLY', { imageIds: [randomUUID(), randomUUID()], documentIds: [randomUUID()], hasSelections: true }));
  assert.equal((await store.read('B')).text, '');
  await h.close(host); host = await h.open(); store = textDrafts(host);
  assert.deepEqual(await store.read('A'), saved);
  const returned = await store.read('A'); (returned.imageIds as string[]).push(randomUUID());
  assert.equal((await store.read('A')).imageIds.length, 2, 'callers cannot mutate the authoritative metadata array');
  const other = textDrafts(await h.open(join(h.root, 'different-profile'))), sameId = await other.read('A');
  assert.equal(sameId.text, ''); assert.notEqual(sameId.version, saved.version);
  await other.write(write('A', sameId, 'OTHER-PROFILE'));
  assert.equal((await store.read('A')).text, 'PRIVATE-TEXT-ONLY');
  (saved as { text: string }).text = 'caller mutation';
  assert.equal((await store.read('A')).text, 'PRIVATE-TEXT-ONLY');
});

test('concurrent writes use exact CAS and captured acceptance cannot erase a newer revision or resurrect an old write', { timeout: 30000 }, async t => {
  const h = await setup(t), store = textDrafts(await h.open()), base = await store.read('A');
  const a = write('A', base, 'same words'), b = write('A', base, 'second writer');
  const results = await Promise.allSettled([store.write(a), store.write(b)]);
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
  assert.ok(results.some(result => result.status === 'rejected' && conflict(result.reason)));
  const savedA = await store.read('A'); assert.equal(savedA.revision, a.revision);
  const newer = await store.write(write('A', savedA, 'same words'));
  assert.notEqual(newer.revision, a.revision);
  assert.deepEqual(await store.accept({ sessionId: 'A', version: base.version, revision: a.revision }), newer);
  const clearedByRevision = await store.accept({ sessionId: 'A', version: savedA.version, revision: newer.revision });
  assert.equal(clearedByRevision.text, ''); assert.notEqual(clearedByRevision.version, newer.version);
  const unsaved = write('A', clearedByRevision, 'late autosave must not revive');
  const clearedByBase = await store.accept({ sessionId: 'A', version: clearedByRevision.version, revision: unsaved.revision });
  await assert.rejects(store.write(unsaved), conflict);
  assert.equal((await store.read('A')).version, clearedByBase.version);
  await assert.rejects(store.write({ ...write('B', await store.read('B'), 'foreign base'), version: clearedByBase.version }), conflict);
});

test('active draft quota includes attachment/selection-only markers and rejection keeps every nonempty draft', { timeout: 45000 }, async t => {
  const h = await setup(t), store = textDrafts(await h.open());
  for (let index = 0; index < TEXT_DRAFT_LIMITS.drafts; index++) {
    const id = `active-${index}`; await store.write(write(id, await store.read(id), '', index % 2 ? { hasSelections: true } : { imageIds: [randomUUID()] }));
  }
  const overflow = await store.read('overflow'); await assert.rejects(store.write(write('overflow', overflow, 'too many')), limit);
  for (let index = 0; index < TEXT_DRAFT_LIMITS.drafts; index++) {
    const row = await store.read(`active-${index}`); assert.ok(row.hasSelections || row.imageIds.length === 1);
  }
  const release = await store.read('active-0'); await store.write(write('active-0', release, ''));
  assert.equal((await store.write(write('overflow', overflow, 'one slot now free'))).text, 'one slot now free');
});

test('UTF-8 total and per-draft character limits reject without deleting earlier drafts', { timeout: 45000 }, async t => {
  const h = await setup(t), store = textDrafts(await h.open()), big = '汉'.repeat(TEXT_DRAFT_LIMITS.characters);
  const fits = Math.floor(TEXT_DRAFT_LIMITS.bytes / Buffer.byteLength(big));
  for (let index = 0; index < fits; index++) { const id = `bytes-${index}`; await store.write(write(id, await store.read(id), big)); }
  const overflow = await store.read('overflow'); await assert.rejects(store.write(write('overflow', overflow, big)), limit);
  assert.equal((await store.read('bytes-0')).text, big);
  await assert.rejects(store.write(write('overflow', overflow, 'x'.repeat(TEXT_DRAFT_LIMITS.characters + 1))), limit);
  await store.write(write('overflow', overflow, 'small text still works'));
});

test('bounded empty-record cleanup cannot revive stale CAS and never prunes a nonempty draft', { timeout: 45000 }, async t => {
  const h = await setup(t), host = await h.open(), store = textDrafts(host);
  const old = await store.read('000-old'), valuable = await store.read('valuable');
  await store.write(write('valuable', valuable, 'KEEP ME'));
  for (let index = 0; index < TEXT_DRAFT_LIMITS.emptyRecords; index++) await store.read(`empty-${String(index).padStart(4, '0')}`);
  await assert.rejects(store.write(write('000-old', old, 'stale writer')), conflict);
  const recreated = await store.read('000-old'); assert.notEqual(recreated.version, old.version);
  assert.equal((await store.read('valuable')).text, 'KEEP ME');
  const domain = host.storageDomain.get('aegis_text_drafts')!;
  assert.equal(domain.table('drafts').size, TEXT_DRAFT_LIMITS.emptyRecords + 1);
});

test('queued abort and storage failure are safe, while a rejected CAS does not poison later work', { timeout: 30000 }, async t => {
  const h = await setup(t), host = await h.open(), store = textDrafts(host), known = await store.read('known');
  const abort = new AbortController(), pending = store.read('must-not-exist', abort.signal); abort.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(host.storageDomain.get('aegis_text_drafts')!.table('drafts').get('must-not-exist'), undefined);
  const next = await store.write(write('known', known, 'PRIVATE-STORAGE-CANARY'));
  await assert.rejects(store.write(write('known', known, 'stale')), conflict);
  assert.equal((await store.write(write('known', next, 'still usable'))).text, 'still usable');
  await host.storageDomain.get('aegis_text_drafts')!.close();
  await assert.rejects(store.read('known'), error => error instanceof TextDraftError && error.code === 'DRAFT_STORAGE'
    && !error.message.includes('PRIVATE-STORAGE-CANARY') && !error.message.includes(h.root));
});
