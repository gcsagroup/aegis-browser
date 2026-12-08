import type { TextDraftSnapshot, TextDraftWrite } from '../text-drafts.ts';

export type EditorDraftContents = Pick<TextDraftSnapshot, 'text' | 'imageIds' | 'documentIds' | 'hasSelections'>;
interface DraftApi {
  readEditorDraft(sessionId: string): Promise<TextDraftSnapshot>;
  writeEditorDraft(request: TextDraftWrite): Promise<TextDraftSnapshot>;
  acceptEditorDraft(request: { sessionId: string; version: string; revision: string }): Promise<TextDraftSnapshot>;
}
export interface CapturedEditorDraft { readonly revision: string; readonly settled: Promise<{ revision: string; version?: string }> }
interface Save { value: EditorDraftContents & { revision: string }; edit: number; baseVersion?: string; done: Promise<void> }
interface SessionDraft {
  version?: string;
  value?: EditorDraftContents & { revision: string };
  initial?: Promise<TextDraftSnapshot | undefined>;
  tail: Promise<void>;
  pending?: Save;
  latest?: Save;
  error?: string;
  errorRevision?: string;
  confirmedRevision?: string;
  loaded?: boolean;
  edits: number;
  conflictedThrough?: number;
  conflictActive?: boolean;
  pendingAccepts?: number;
}
const sameIds = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every(id => b.includes(id));
const same = (a: EditorDraftContents, b: EditorDraftContents) => a.text === b.text && sameIds(a.imageIds, b.imageIds)
  && sameIds(a.documentIds, b.documentIds) && a.hasSelections === b.hasSelections;
const plainText = (draft: EditorDraftContents) => !draft.imageIds.length && !draft.documentIds.length && !draft.hasSelections;
const saveFailure = '文字草稿未能保存到本机，当前输入仍保留；你可以继续聊天。';

/** Editor persistence only. The official Client remains the sole owner of submissions. */
export class PersistentDrafts {
  private readonly sessions = new Map<string, SessionDraft>();
  constructor(private readonly api: DraftApi, private readonly changed: () => void,
    private readonly saved?: (id: string, version: string) => void) {}
  private state(id: string) {
    let state = this.sessions.get(id);
    if (!state) { state = { tail: Promise.resolve(), edits: 0 }; this.sessions.set(id, state); }
    return state;
  }
  private failed(state: SessionDraft, error: unknown, accepted = false, revision = state.value?.revision) {
    if (accepted && state.error && state.errorRevision !== revision) return;
    state.error = accepted ? '消息已发送，但本机草稿清理尚未确认；请先核对聊天记录，避免重复发送。'
      : error instanceof Error && 'code' in error && error.code === 'DRAFT_CONFLICT'
      ? '文字草稿已在另一侧栏更新，当前输入仍保留；请核对后继续编辑。'
      : error instanceof Error && 'code' in error && error.code === 'DRAFT_LIMIT'
        ? '本机文字草稿已达保存上限，当前输入仍保留；请清空不用的草稿后继续。' : saveFailure;
    state.errorRevision = revision;
    this.changed();
  }
  private async read(id: string, state: SessionDraft) {
    const snapshot = await this.api.readEditorDraft(id);
    state.version = snapshot.version;
    return snapshot;
  }
  load(id: string): Promise<TextDraftSnapshot | undefined> {
    const state = this.state(id);
    if (!state.initial) {
      state.initial = state.tail.then(() => this.read(id, state)).then(snapshot => {
        state.value ??= snapshot;
        state.confirmedRevision = snapshot.revision;
        return snapshot;
      }, error => { this.failed(state, error); return undefined; }).finally(() => { state.loaded = true; this.changed(); });
      state.tail = state.initial.then(() => {});
    }
    return state.initial;
  }
  refreshText(id: string, version: string, apply: (text: string, previous: string) => boolean): Promise<void> {
    const state = this.sessions.get(id);
    if (!state || state.version === version) return Promise.resolve();
    const work = state.tail.then(async () => {
      const previous = state.value;
      if (!previous || !plainText(previous) || this.status(id) !== 'saved' || state.version === version) return;
      const snapshot = await this.api.readEditorDraft(id);
      // An edit can begin while the read is in flight. Preserve its original
      // CAS base, so it cannot silently replace the other view's newer draft.
      if (state.value !== previous || this.status(id) !== 'saved' || state.version === snapshot.version || !plainText(snapshot)) return;
      if (!apply(snapshot.text, previous.text)) return;
      state.version = snapshot.version;
      state.value = snapshot;
      state.confirmedRevision = snapshot.revision;
      this.changed();
    });
    state.tail = work.catch(() => {});
    return work;
  }
  error(id: string) { return this.state(id).error; }
  unavailable(id: string, accepted = false) { const state = this.state(id); if (!state.error) this.failed(state, undefined, accepted); }
  status(id: string): 'loading' | 'saving' | 'saved' | 'error' {
    const state = this.state(id);
    if (!state.loaded) return 'loading';
    if (state.error) return 'error';
    if (state.pendingAccepts) return 'saving';
    return state.value?.revision === state.confirmedRevision ? 'saved' : 'saving';
  }
  update(id: string, contents: EditorDraftContents, userEdit = true) {
    const state = this.state(id);
    void this.load(id);
    if (state.value && same(state.value, contents)) return;
    if (state.conflictActive && !userEdit) return;
    if (userEdit) state.conflictActive = false;
    const value = { ...contents, revision: crypto.randomUUID() };
    state.value = value;
    const edit = ++state.edits;
    if (state.pending) { state.pending.value = value; state.pending.edit = edit; return; }
    const save: Save = { value, edit, done: Promise.resolve() };
    state.pending = state.latest = save;
    save.done = state.tail.then(async () => {
      if (state.pending === save) state.pending = undefined;
      if (save.edit <= (state.conflictedThrough ?? -1)) return;
      try {
        if (!state.version) await this.read(id, state);
        save.baseVersion = state.version;
        const snapshot = await this.api.writeEditorDraft({ sessionId: id, version: state.version!, ...save.value });
        state.version = snapshot.version;
        state.confirmedRevision = snapshot.revision;
        state.error = undefined; state.errorRevision = undefined; this.changed();
        this.saved?.(id, snapshot.version);
      } catch (error) {
        // A later user edit may obtain a fresh CAS base; this attempt never retries.
        if (error instanceof Error && 'code' in error && error.code === 'DRAFT_CONFLICT') { state.conflictedThrough = state.edits; state.conflictActive = true; }
        state.version = undefined;
        this.failed(state, error, false, save.value.revision);
      }
    });
    state.tail = save.done;
    this.changed();
  }
  capture(id: string, contents: EditorDraftContents): CapturedEditorDraft {
    this.update(id, contents, false);
    const state = this.state(id), revision = state.value!.revision, save = state.latest;
    // Freeze this save slot. Subsequent typing belongs to a later revision,
    // even while this send is waiting for its own persistence attempt.
    state.pending = undefined;
    const version = state.version;
    const settled = state.tail.then(() => ({ revision, version: save?.value.revision === revision ? save.baseVersion : version }));
    state.tail = settled.then(() => {});
    return { revision, settled };
  }
  accept(id: string, captured: Awaited<CapturedEditorDraft['settled']>) {
    const state = this.state(id);
    state.pending = undefined;
    state.pendingAccepts = (state.pendingAccepts ?? 0) + 1;
    const done = state.tail.then(async () => {
      if (!captured.version) { this.failed(state, undefined, true, captured.revision); return; }
      try {
        const previousVersion = state.version;
        const snapshot = await this.api.acceptEditorDraft({ sessionId: id, version: captured.version, revision: captured.revision });
        state.version = snapshot.version;
        state.confirmedRevision = snapshot.revision;
        if (state.value?.revision === captured.revision) {
          if (snapshot.text || snapshot.imageIds.length || snapshot.documentIds.length || snapshot.hasSelections) {
            state.conflictActive = true; this.failed(state, undefined, true, captured.revision); return;
          }
          state.value = snapshot;
        }
        if (state.errorRevision === captured.revision) { state.error = undefined; state.errorRevision = undefined; }
        this.changed();
        if (snapshot.revision === '' && snapshot.version !== previousVersion) this.saved?.(id, snapshot.version);
      } catch (error) { this.failed(state, error, true, captured.revision); }
    }).finally(() => { --state.pendingAccepts!; this.changed(); });
    state.tail = done;
    this.changed();
    return done;
  }
  async flush() { await Promise.all([...this.sessions.values()].map(state => state.tail)); }
}
