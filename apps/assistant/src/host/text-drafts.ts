import { randomUUID } from 'node:crypto';
import type { Context } from '@deepseek-ai/cordis';
import { defineDomain, domainTable, type Domain, type KvTable } from '@deepseek-ai/dsh-storage-domain';
import { z } from 'zod';
import { TEXT_DRAFT_LIMITS, textDraftFields, textDraftUuid, type TextDraftAccept, type TextDraftErrorCode, type TextDraftSnapshot, type TextDraftWrite } from '../text-drafts.ts';
import { IMAGE_INPUT_LIMITS } from '../images/policy.ts';
import { FILE_LIMITS } from '../files/formats.ts';
import type { SessionId } from '@deepseek-ai/dsh-session/types';

const spec = defineDomain({ name: 'aegis_text_drafts', version: 1, layout: 'per-record', tables: {
  drafts: domainTable(z.object({ version: z.uuid(), revision: z.union([z.literal(''), z.uuid()]), text: z.string().max(TEXT_DRAFT_LIMITS.characters),
    imageIds: z.array(z.uuid()).max(IMAGE_INPUT_LIMITS.maxImagesPerMessage).refine(ids => new Set(ids.map(id => id.toLowerCase())).size === ids.length),
    documentIds: z.array(z.uuid()).max(FILE_LIMITS.count).refine(ids => new Set(ids.map(id => id.toLowerCase())).size === ids.length),
    hasSelections: z.boolean(), updatedAt: z.number().int().nonnegative() }).strict()),
} });
type DraftRecord = z.infer<typeof spec.tables.drafts.valueSchema>;
const messages = { DRAFT_CONFLICT: '草稿已更改，请重新读取后再保存。', DRAFT_LIMIT: '草稿存储已满，请先发送或清空不需要的草稿。',
  DRAFT_STORAGE: '本机草稿暂时无法保存或读取，请稍后重试。' } as const;
export class TextDraftError extends Error {
  readonly status: number;
  constructor(readonly code: TextDraftErrorCode) { super(messages[code]); this.name = 'TextDraftError'; this.status = code === 'DRAFT_CONFLICT' ? 409 : code === 'DRAFT_LIMIT' ? 507 : 500; }
}
const validSession = (id: string) => typeof id === 'string' && /^[A-Za-z0-9_-]{1,160}$/.test(id);
const empty = (row: TextDraftSnapshot) => !row.text.length && !row.imageIds.length && !row.documentIds.length && !row.hasSelections;
const fresh = (): DraftRecord => ({ version: randomUUID(), revision: '', text: '', imageIds: [], documentIds: [], hasSelections: false, updatedAt: Date.now() });
const snapshot = (row: TextDraftSnapshot): TextDraftSnapshot => ({ ...row, imageIds: [...row.imageIds], documentIds: [...row.documentIds] });
const instances = new WeakMap<Context, ReturnType<typeof create>>();
function create(host: Context) {
  let opened: Promise<Domain<typeof spec>> | undefined, tail = Promise.resolve();
  const domain = () => opened ??= host.storageDomain.open(spec).catch(error => { opened = undefined; throw error; });
  // Only atomic editor CAS/quota admission. This never schedules model work,
  // restores a tool or interprets a user's question.
  function queue<T>(signal: AbortSignal | undefined, operation: () => Promise<T>): Promise<T> {
    const next = tail.then(async () => {
      signal?.throwIfAborted();
      try { return await operation(); } catch (error) { throw error instanceof TextDraftError ? error : new TextDraftError('DRAFT_STORAGE'); }
    });
    tail = next.then(() => {}, () => {}); return next;
  }
  const archived = (sessionId: string) => host.workspaceRegistry.archivedSessionIds.includes(sessionId as SessionId);
  const validate = (sessionId: string) => { if (!validSession(sessionId)) throw new TextDraftError('DRAFT_STORAGE'); };
  type Table = KvTable<string, DraftRecord>;
  async function keepEmptyBound(table: Table, target: string) {
    const candidates = [...table.entries()].filter(([id, value]) => id !== target && empty(value))
      .sort((a, b) => a[1].updatedAt - b[1].updatedAt || a[0].localeCompare(b[0]));
    const excess = candidates.length + 1 - TEXT_DRAFT_LIMITS.emptyRecords;
    if (excess > 0) await table.deleteMany(candidates.slice(0, excess).map(([id]) => id));
  }
  async function createEmpty(table: Table, sessionId: string) {
    const next = fresh(); await keepEmptyBound(table, sessionId); await table.put(sessionId, next); return snapshot(next);
  }
  return {
    read(sessionId: string, signal?: AbortSignal): Promise<TextDraftSnapshot> {
      return queue(signal, async () => {
        validate(sessionId);
        if (archived(sessionId)) return fresh();
        const table = (await domain()).table('drafts'), current = table.get(sessionId);
        return current ? snapshot(current) : createEmpty(table, sessionId);
      });
    },
    write(input: TextDraftWrite, signal?: AbortSignal): Promise<TextDraftSnapshot> {
      const { sessionId, version, revision, text, hasSelections } = input;
      const imageIds = Array.isArray(input.imageIds) ? [...input.imageIds] : input.imageIds;
      const documentIds = Array.isArray(input.documentIds) ? [...input.documentIds] : input.documentIds;
      return queue(signal, async () => {
        validate(sessionId);
        if (archived(sessionId)) throw new TextDraftError('DRAFT_CONFLICT');
        const fields = { revision, text, imageIds, documentIds, hasSelections };
        if (typeof text === 'string' && text.length > TEXT_DRAFT_LIMITS.characters) throw new TextDraftError('DRAFT_LIMIT');
        if (!textDraftFields(fields) || !textDraftUuid(revision) || !textDraftUuid(version)) throw new TextDraftError('DRAFT_STORAGE');
        const table = (await domain()).table('drafts'), current = table.get(sessionId);
        if (!current || current.version !== version) throw new TextDraftError('DRAFT_CONFLICT');
        let count = 0, bytes = 0;
        for (const [id, row] of table.entries()) if (id !== sessionId && !empty(row)) { count++; bytes += Buffer.byteLength(row.text, 'utf8'); }
        const next: DraftRecord = { version: randomUUID(), ...fields, imageIds: [...fields.imageIds], documentIds: [...fields.documentIds], updatedAt: Date.now() };
        if (!empty(next)) { count++; bytes += Buffer.byteLength(next.text, 'utf8'); }
        if (count > TEXT_DRAFT_LIMITS.drafts || bytes > TEXT_DRAFT_LIMITS.bytes) throw new TextDraftError('DRAFT_LIMIT');
        if (empty(next)) await keepEmptyBound(table, sessionId);
        await table.put(sessionId, next); return snapshot(next);
      });
    },
    accept(input: TextDraftAccept, signal?: AbortSignal): Promise<TextDraftSnapshot> {
      const { sessionId, version, revision } = input;
      return queue(signal, async () => {
        validate(sessionId);
        if (!textDraftUuid(version) || revision !== '' && !textDraftUuid(revision)) throw new TextDraftError('DRAFT_STORAGE');
        if (archived(sessionId)) return fresh();
        const table = (await domain()).table('drafts'), current = table.get(sessionId);
        if (!current) return createEmpty(table, sessionId);
        if (current.revision !== revision && current.version !== version) return snapshot(current);
        return createEmpty(table, sessionId);
      });
    },
    remove(sessionId: string, signal?: AbortSignal): Promise<void> {
      return queue(signal, async () => { validate(sessionId); await (await domain()).table('drafts').delete(sessionId); });
    },
  };
}
export function textDrafts(host: Context) {
  let store = instances.get(host); if (!store) { store = create(host); instances.set(host, store); } return store;
}
