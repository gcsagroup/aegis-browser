import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { PersistentDrafts, type EditorDraftContents } from '../src/client/persistent-drafts.ts';
import type { TextDraftSnapshot, TextDraftWrite, TextDraftAccept } from '../src/text-drafts.ts';

const contents = (text: string, imageCount = 0): EditorDraftContents => ({ text,
  imageIds: Array.from({ length: imageCount }, (_, index) => `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`), documentIds: [], hasSelections: false });
const failure = (code: string) => Object.assign(new Error('Bearer secret; C:/private/draft.json'), { code });
function storage() {
  const records = new Map<string, TextDraftSnapshot>(), writes: TextDraftWrite[] = [], accepts: TextDraftAccept[] = [];
  const readEditorDraft = async (id: string) => {
    if (!records.has(id)) records.set(id, { ...contents(''), revision: '', version: randomUUID(), updatedAt: 0 });
    return records.get(id)!;
  };
  const api = {
    readEditorDraft,
    async writeEditorDraft(request: TextDraftWrite) {
      writes.push(request);
      const previous = await readEditorDraft(request.sessionId);
      if (previous.version !== request.version) throw failure('DRAFT_CONFLICT');
      const { sessionId, version: _version, ...fields } = request;
      const saved = { ...fields, version: randomUUID(), updatedAt: Date.now() }; records.set(sessionId, saved); return saved;
    },
    async acceptEditorDraft(request: TextDraftAccept) {
      accepts.push(request);
      const previous = await readEditorDraft(request.sessionId);
      if (previous.revision !== request.revision && previous.version !== request.version) return previous;
      const saved = { ...contents(''), revision: '', version: randomUUID(), updatedAt: Date.now() }; records.set(request.sessionId, saved); return saved;
    },
  };
  return { api, records, writes, accepts };
}

test('a session has one inflight save and coalesces typing; metadata receives a fresh revision', async () => {
  const h = storage(), started = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  let inflight = 0, maximum = 0;
  const drafts = new PersistentDrafts({ ...h.api, async writeEditorDraft(request) {
    maximum = Math.max(maximum, ++inflight);
    if (!h.writes.length) { started.resolve(); await release.promise; }
    try { return await h.api.writeEditorDraft(request); } finally { --inflight; }
  } }, () => {});
  await drafts.load('A'); drafts.update('A', contents('one')); await started.promise;
  assert.equal(drafts.status('A'), 'saving');
  drafts.update('A', contents('two')); drafts.update('A', contents('three')); release.resolve(); await drafts.flush();
  assert.equal(maximum, 1); assert.deepEqual(h.writes.map(row => row.text), ['one', 'three']);
  assert.equal(drafts.status('A'), 'saved');
  drafts.update('A', contents('three', 1)); await drafts.flush();
  assert.notEqual(h.writes[1]!.revision, h.writes[2]!.revision);
  assert.equal(h.records.get('A')!.imageIds.length, 1);
});

test('a saved draft and its confirmed clearing refresh another clean editor from the Host', async () => {
  const h = storage(), notices: { id: string; version: string }[] = [];
  const a = new PersistentDrafts(h.api, () => {}, (id, version) => notices.push({ id, version }));
  const b = new PersistentDrafts(h.api, () => {});
  await Promise.all([a.load('X'), b.load('X')]);
  a.update('X', contents('shared draft'));
  await a.flush();
  const project = (text: string, previous: string) => { shown.push([text, previous]); return true; };
  const shown: string[][] = [];
  await b.refreshText('X', notices[0]!.version, project);
  await b.refreshText('X', notices[0]!.version, project);
  assert.deepEqual(shown, [['shared draft', '']]);
  const captured = a.capture('X', contents('shared draft'));
  await a.accept('X', await captured.settled);
  assert.deepEqual(notices.map(notice => notice.id), ['X', 'X']);
  await b.refreshText('X', notices[1]!.version, project);
  assert.deepEqual(shown, [['shared draft', ''], ['', 'shared draft']]);
  assert.equal(h.writes.length, 1, 'display refreshes must never save back');
});

test('a local edit during a shared draft refresh keeps its original version check', async () => {
  const h = storage(), reading = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  let hold = false;
  const b = new PersistentDrafts({ ...h.api, async readEditorDraft(id) {
    const snapshot = await h.api.readEditorDraft(id);
    if (hold) { hold = false; reading.resolve(); await release.promise; }
    return snapshot;
  } }, () => {});
  const initial = await b.load('X');
  const remote = await h.api.writeEditorDraft({ sessionId: 'X', version: initial!.version,
    revision: randomUUID(), ...contents('remote draft') });
  hold = true;
  const refresh = b.refreshText('X', remote.version, () => assert.fail('local edit must be preserved'));
  await reading.promise;
  b.update('X', contents('local edit'));
  release.resolve();
  await refresh;
  await b.flush();
  assert.equal(h.writes.at(-1)?.version, initial!.version);
  assert.equal(h.records.get('X')?.text, 'remote draft');
  assert.match(b.error('X')!, /另一侧栏/);
});

test('capture uses A actual base after an older inflight save; failed A save still lets acceptance clear that old record', async () => {
  const h = storage(), started = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const drafts = new PersistentDrafts({ ...h.api, async writeEditorDraft(request) {
    if (request.text === 'older') { started.resolve(); await release.promise; return h.api.writeEditorDraft(request); }
    throw failure('DRAFT_STORAGE');
  } }, () => {});
  await drafts.load('A'); drafts.update('A', contents('older')); await started.promise;
  const captured = drafts.capture('A', contents('send A')); release.resolve();
  const ticket = await captured.settled;
  assert.equal(ticket.version, h.records.get('A')!.version);
  assert.equal(h.records.get('A')!.text, 'older');
  await drafts.accept('A', ticket);
  assert.equal(h.records.get('A')!.text, '');
  assert.equal(h.accepts[0]!.revision, captured.revision);
});

test('late A acceptance preserves B, including identical text retyped with new attachment state', async () => {
  const h = storage(), drafts = new PersistentDrafts(h.api, () => {});
  await drafts.load('A');
  const first = drafts.capture('A', contents('question')); const ticket = await first.settled;
  drafts.update('A', contents('question', 1)); await drafts.flush();
  const newer = h.records.get('A')!;
  await drafts.accept('A', ticket);
  assert.deepEqual(h.records.get('A'), newer);
  assert.notEqual(ticket.version, newer.version);
  assert.notEqual(first.revision, newer.revision);
});

test('a conflict cannot rebase an already queued edit over another view; a later user edit can try a new CAS', async () => {
  const h = storage(), started = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  let hold = true;
  const drafts = new PersistentDrafts({ ...h.api, async writeEditorDraft(request) {
    if (hold) { hold = false; started.resolve(); await release.promise; }
    return h.api.writeEditorDraft(request);
  } }, () => {});
  const initial = await drafts.load('A'); drafts.update('A', contents('A')); await started.promise;
  drafts.update('A', contents('queued B'));
  await h.api.writeEditorDraft({ sessionId: 'A', version: initial!.version, revision: randomUUID(), ...contents('foreign C') });
  release.resolve(); await drafts.flush();
  assert.equal(h.records.get('A')!.text, 'foreign C');
  assert.deepEqual(h.writes.map(row => row.text), ['foreign C', 'A']);
  assert.match(drafts.error('A')!, /另一侧栏/);
  drafts.update('A', contents('automatic cleanup'), false); await drafts.flush();
  assert.equal(h.records.get('A')!.text, 'foreign C', 'automatic editor cleanup must not adopt a new CAS base');
  drafts.update('A', contents('new user edit D')); await drafts.flush();
  assert.equal(h.records.get('A')!.text, 'new user edit D');
});

test('late A acceptance cannot hide newer B conflict after a foreign C draft wins', async () => {
  const h = storage(), started = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const drafts = new PersistentDrafts({ ...h.api, async writeEditorDraft(request) {
    if (request.text === 'B') { started.resolve(); await release.promise; }
    return h.api.writeEditorDraft(request);
  } }, () => {});
  await drafts.load('A'); const a = drafts.capture('A', contents('A')), ticket = await a.settled;
  drafts.update('A', contents('B')); await started.promise;
  await h.api.writeEditorDraft({ sessionId: 'A', version: h.records.get('A')!.version, revision: randomUUID(), ...contents('foreign C') });
  release.resolve(); await drafts.flush(); const conflict = drafts.error('A'); assert.match(conflict!, /另一侧栏/);
  await drafts.accept('A', ticket);
  assert.equal(drafts.error('A'), conflict); assert.equal(drafts.status('A'), 'error'); assert.equal(h.records.get('A')!.text, 'foreign C');
});

test('acceptance that preserves a foreign newer draft cannot claim the cleared local editor was saved', async () => {
  const h = storage(), drafts = new PersistentDrafts(h.api, () => {});
  await drafts.load('A'); const a = drafts.capture('A', contents('A')), ticket = await a.settled;
  await h.api.writeEditorDraft({ sessionId: 'A', version: h.records.get('A')!.version, revision: randomUUID(), ...contents('foreign C') });
  await drafts.accept('A', ticket);
  assert.equal(drafts.status('A'), 'error'); assert.match(drafts.error('A')!, /消息已发送/);
  drafts.update('A', contents(''), false); await drafts.flush(); assert.equal(h.records.get('A')!.text, 'foreign C');
});

test('the cleared editor cannot advertise saved before its acceptance cleanup receives a Host receipt', async () => {
  const h = storage(), started = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const drafts = new PersistentDrafts({ ...h.api, async acceptEditorDraft(request) {
    started.resolve(); await release.promise; return h.api.acceptEditorDraft(request);
  } }, () => {});
  await drafts.load('A'); const a = drafts.capture('A', contents('A')), ticket = await a.settled;
  assert.equal(drafts.status('A'), 'saved');
  const accepting = drafts.accept('A', ticket); assert.equal(drafts.status('A'), 'saving');
  await started.promise; assert.equal(drafts.status('A'), 'saving'); release.resolve(); await accepting;
  assert.equal(drafts.status('A'), 'saved'); assert.equal(h.records.get('A')!.text, '');
});

test('save and acceptance failures settle with fixed distinct notices and cannot leak diagnostics', async () => {
  const h = storage(), drafts = new PersistentDrafts({ ...h.api,
    async writeEditorDraft() { throw failure('DRAFT_STORAGE'); }, async acceptEditorDraft() { throw failure('DRAFT_STORAGE'); },
  }, () => {});
  await drafts.load('A'); const sent = drafts.capture('A', contents('question')); const ticket = await sent.settled;
  assert.match(drafts.error('A')!, /可以继续聊天/);
  await drafts.accept('A', ticket); assert.match(drafts.error('A')!, /消息已发送/);
  assert.doesNotMatch(drafts.error('A')!, /secret|private|当前输入仍保留/);
});

test('one session pending save does not block another session', async () => {
  const h = storage(), started = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const drafts = new PersistentDrafts({ ...h.api, async writeEditorDraft(request) {
    if (request.sessionId === 'A') { started.resolve(); await release.promise; }
    return h.api.writeEditorDraft(request);
  } }, () => {});
  await Promise.all([drafts.load('A'), drafts.load('B')]); drafts.update('A', contents('A')); await started.promise;
  const b = drafts.capture('B', contents('B')); await b.settled;
  assert.equal(h.records.get('B')!.text, 'B'); assert.equal(h.records.get('A')!.text, '');
  release.resolve(); await drafts.flush();
});
