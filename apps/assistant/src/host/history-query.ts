import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { scheduler } from 'node:timers/promises';
import type { Context } from '@deepseek-ai/cordis';
import type { Session, SessionId } from '@deepseek-ai/dsh-session';
import type { SessionSearchValue } from '@deepseek-ai/dsh-api-session-controller/types';
import { conversationSequences } from './conversation-visibility.ts';
import type { SessionPersistenceSnapshot } from '@deepseek-ai/dsh-session-persistence';
import { SqliteSessionQueryEngine, type Config } from '@deepseek-ai/dsh-session-query-sqlite';
import { assertSessionHeadersCompatible, buildSessionEventRecords, compileSessionTextFilter, filterSessionEventDocuments,
  filterSessionResults, materializeSessionEventResultFilters, materializeSessionResultFilters, SessionQueryError, SessionSearchCursor,
  type SessionRecord, type SessionSearchExecContext, type SessionSearchHit, type SessionSearchPage, type SessionSearchRequest } from '@deepseek-ai/dsh-session-query';

export const HISTORY_SEARCH_BUDGET = Object.freeze({ deadlineMs: 8000, maxSessions: 10000, maxSessionEvents: 20000,
  maxSessionBytes: 8 * 1024 * 1024, maxTotalEvents: 100000, maxTextChars: 16 * 1024 * 1024, maxConcurrent: 4 });
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const stale = () => new SessionQueryError('History changed while searching; retry the query', 'SESSION_QUERY_STALE_CURSOR');
const budgetExceeded = () => new SessionQueryError('History search exceeded its read budget; no complete result is available', 'SESSION_QUERY_INVALID_WINDOW');
type Source = { stamp: string; count?: number; bytes?: number; revision?: string; session?: Session };
type Cut = { records: SessionRecord[]; sources: Map<string, Source>; generation: string };

/** Product search semantics over official observations. No new index, chat store or model calls. */
export default class AssistantHistoryQuery extends SqliteSessionQueryEngine {
  static override inject = [...SqliteSessionQueryEngine.inject, 'workspaceRegistry'];
  private readonly lifetime = new AbortController();
  private readonly pending = new Set<Promise<unknown>>();
  private readonly cursorKey = randomBytes(32);
  private readonly liveIds = new WeakMap<Session, string>();
  private persistenceIdentity?: symbol;
  private persistenceId = randomUUID();

  constructor(ctx: Context, config: Config) { super(ctx, config); }

  override async searchSessions(input: SessionSearchRequest, exec?: SessionSearchExecContext): Promise<SessionSearchPage<SessionSearchHit>> {
    return this.search(input, exec, false);
  }

  /** Product conversation search; metadata retains its true model-surface status. */
  async searchConversations(query: string, allowedIds: readonly SessionId[], signal: AbortSignal): Promise<SessionSearchValue> {
    if (!allowedIds.length) return { items: [], hasMore: false };
    const items: { sessionId: SessionId; snippet: string }[] = [];
    const limit = Math.min(21, this.config.maxLimit);
    let cursor: SessionSearchCursor | undefined;
    do {
      const page = await this.search({ query, limit, sessionFilters: [{ kind: 'id', values: allowedIds }], ...cursor ? { cursor } : {} }, { signal }, true);
      for (const hit of page.items) items.push({ sessionId: hit.header.id, snippet: Array.from(hit.bestMatch.snippet).slice(0, 240).join('') });
      cursor = page.nextCursor;
    } while (cursor && items.length <= 20);
    signal.throwIfAborted();
    return { items: items.slice(0, 20), hasMore: items.length > 20 };
  }

  private async search(input: SessionSearchRequest, exec: SessionSearchExecContext | undefined, conversation: boolean): Promise<SessionSearchPage<SessionSearchHit>> {
    if (this.config.openAt === 'never') throw new SessionQueryError('History search is disabled', 'SESSION_QUERY_SEARCH_DISABLED');
    if (this.lifetime.signal.aborted) throw new SessionQueryError('History search is closed', 'SESSION_QUERY_ABORTED');
    if (this.pending.size >= HISTORY_SEARCH_BUDGET.maxConcurrent) throw budgetExceeded();
    // Copy input before any asynchronous boundary. The public controller and Client stay unchanged.
    if (typeof input.query !== 'string' || !input.query.trim() || input.query.length > 500 || input.query.includes('\0')) {
      throw new SessionQueryError('Invalid history query', 'SESSION_QUERY_INVALID_QUERY');
    }
    const terms = [...new Set(input.query.trim().split(/\s+/u))];
    if (terms.length > 16) throw new SessionQueryError('Too many history keywords', 'SESSION_QUERY_INVALID_QUERY');
    const sessionFilters = materializeSessionResultFilters(input.sessionFilters ?? []);
    const eventFilters = materializeSessionEventResultFilters(input.eventFilters ?? []);
    if (eventFilters.some(filter => filter.kind === 'text')) throw new SessionQueryError('Unexpected text metadata filter', 'SESSION_QUERY_INVALID_FILTER');
    const limit = input.limit ?? this.config.defaultLimit;
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > this.config.maxLimit) throw new SessionQueryError('Invalid history page size', 'SESSION_QUERY_INVALID_LIMIT');
    const cursor = input.cursor;
    const fingerprint = hash({ terms, sessionFilters, eventFilters, limit, conversation });
    const signal = AbortSignal.any([this.lifetime.signal, AbortSignal.timeout(HISTORY_SEARCH_BUDGET.deadlineMs), ...exec?.signal ? [exec.signal] : []]);
    const request = { terms, sessionFilters, eventFilters, limit, cursor, fingerprint, conversation };
    const task = this.scan(request, signal).catch(error => {
      // A readonly first page may race a commit; retry one fresh cut, within
      // the same deadline. Continuation recovery remains with the Controller.
      if (cursor === undefined && error instanceof SessionQueryError && error.code === 'SESSION_QUERY_STALE_CURSOR' && !signal.aborted) return this.scan(request, signal);
      throw error;
    });
    this.pending.add(task);
    try { return await task; }
    catch (error) { if (signal.aborted) throw new SessionQueryError('History search was cancelled or reached its deadline', 'SESSION_QUERY_ABORTED', { cause: error }); throw error; }
    finally { this.pending.delete(task); }
  }

  override async close(): Promise<void> {
    this.lifetime.abort();
    await Promise.allSettled([...this.pending]);
    await super.close();
  }

  private async capture(signal: AbortSignal, filters: ReturnType<typeof materializeSessionResultFilters>): Promise<Cut> {
    signal.throwIfAborted();
    const archived = new Set(this.ctx.workspaceRegistry.archivedSessionIds);
    const records = filterSessionResults((await this.listSessions(signal)).filter(row => row.header.cwd !== undefined && !archived.has(row.header.id)), filters);
    if (records.length > HISTORY_SEARCH_BUDGET.maxSessions) throw budgetExceeded();
    const persistence = this.ctx.get('sessionPersistence');
    const stored = persistence ? await persistence.list({ signal }) : [];
    signal.throwIfAborted();
    if (this.persistenceIdentity !== persistence?.identity) { this.persistenceIdentity = persistence?.identity; this.persistenceId = randomUUID(); }
    const durable = new Map<string, SessionPersistenceSnapshot>(stored.map(row => [row.header.id, row]));
    const sources = new Map<string, Source>();
    for (const record of records) {
      const live = this.ctx.sessions.get(record.header.id);
      if (live) {
        assertSessionHeadersCompatible(record.header, live.header);
        let id = this.liveIds.get(live); if (!id) { id = randomUUID(); this.liveIds.set(live, id); }
        sources.set(record.header.id, { stamp: `live:${id}:${live.seq}`, count: Number(live.seq), session: live });
      } else {
        const snapshot = durable.get(record.header.id); if (!snapshot) throw stale();
        assertSessionHeadersCompatible(record.header, snapshot.header);
        sources.set(record.header.id, { stamp: `cold:${this.persistenceId}:${snapshot.revision}`, revision: snapshot.revision,
          count: snapshot.eventCount, bytes: snapshot.sizeBytes });
      }
    }
    return { records, sources, generation: hash(records.map(row => [row.header, sources.get(row.header.id)!.stamp])) };
  }

  private encode(position: number, fingerprint: string, generation: string): SessionSearchCursor {
    const payload = Buffer.from(JSON.stringify({ v: 1, position, fingerprint, generation })).toString('base64url');
    return SessionSearchCursor(`${payload}.${createHmac('sha256', this.cursorKey).update(payload).digest('base64url')}`);
  }
  private decode(cursor: SessionSearchCursor | undefined, fingerprint: string, cut: Cut): number {
    if (cursor === undefined) return 0;
    const invalid = () => new SessionQueryError('Invalid history continuation', 'SESSION_QUERY_INVALID_CURSOR');
    if (typeof cursor !== 'string' || cursor.length > 1024 || !/^[\w-]+\.[\w-]+$/.test(cursor)) throw invalid();
    const [payload, signature] = cursor.split('.');
    const expected = createHmac('sha256', this.cursorKey).update(payload!).digest(); const actual = Buffer.from(signature!, 'base64url');
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) throw invalid();
    let value: { v?: unknown; position?: unknown; fingerprint?: unknown; generation?: unknown };
    try { value = JSON.parse(Buffer.from(payload!, 'base64url').toString('utf8')); } catch { throw invalid(); }
    if (!value || value.v !== 1 || value.fingerprint !== fingerprint || !Number.isSafeInteger(value.position) || Number(value.position) < 1) throw invalid();
    if (value.generation !== cut.generation) throw stale();
    if (Number(value.position) > cut.records.length) throw invalid();
    return Number(value.position);
  }

  private async scan(request: { terms: string[]; sessionFilters: ReturnType<typeof materializeSessionResultFilters>;
    eventFilters: ReturnType<typeof materializeSessionEventResultFilters>; limit: number; cursor: SessionSearchCursor | undefined; fingerprint: string; conversation: boolean }, signal: AbortSignal): Promise<SessionSearchPage<SessionSearchHit>> {
    const cut = await this.capture(signal, request.sessionFilters);
    const patterns = request.terms.map(compileSessionTextFilter);
    let position = this.decode(request.cursor, request.fingerprint, cut); let eventsRead = 0; let textRead = 0;
    const items: SessionSearchHit[] = [];
    while (position < cut.records.length && items.length < request.limit) {
      signal.throwIfAborted();
      const record = cut.records[position++]!; const source = cut.sources.get(record.header.id)!;
      if ((source.bytes ?? 0) > HISTORY_SEARCH_BUDGET.maxSessionBytes || (source.count ?? 0) > HISTORY_SEARCH_BUDGET.maxSessionEvents) throw budgetExceeded();
      const observation = await this.observeSession(record.header.id, { signal, projectionMode: 'none' });
      try {
        signal.throwIfAborted(); assertSessionHeadersCompatible(record.header, observation.header);
        if (source.session ? observation.source !== 'live' || observation.cursor !== Number(source.session.seq) - 1
          || this.ctx.sessions.get(record.header.id) !== source.session || Number(source.session.seq) !== source.count
          : observation.source !== 'prepared' || observation.revision !== source.revision) throw stale();
        const events = observation.events;
        eventsRead += events.length;
        if (events.length > HISTORY_SEARCH_BUDGET.maxSessionEvents || eventsRead > HISTORY_SEARCH_BUDGET.maxTotalEvents) throw budgetExceeded();
        const metadata = buildSessionEventRecords(record.header.id, events);
        const conversation = request.conversation ? conversationSequences(events) : undefined;
        const allowed = new Set(filterSessionEventDocuments(metadata.map(row => ({ ...row, text: '' })), [
          ...request.eventFilters, { kind: 'type', values: ['user/message', 'assistant/message'] },
          ...request.conversation ? [] : [{ kind: 'surface' as const, values: ['current' as const] }],
        ]).filter(row => !conversation || conversation.has(row.seq)).map(row => row.seq));
        for (let i = events.length - 1; i >= 0; i--) {
          if (i % 128 === 0) { await scheduler.yield(); signal.throwIfAborted(); }
          const event = events[i]!; if (!allowed.has(event.seq)) continue;
          const blocks = event.type === 'user/message' && event.data.source.kind === 'user' ? event.data.content
            : event.type === 'assistant/message' ? event.data.message.content : [];
          const parts: string[] = [];
          for (const block of blocks) if (block.type === 'text') {
            textRead += block.text.length; if (textRead > HISTORY_SEARCH_BUDGET.maxTextChars) throw budgetExceeded(); parts.push(block.text);
          }
          const text = parts.join(''); if (!text || !patterns.every(pattern => pattern.test(text))) continue;
          const match = Math.min(...patterns.map(pattern => pattern.exec(text)!.index));
          let start = match; for (let count = 0; start > 0 && count < 60; count++) { start--; if (start > 0 && /[\uDC00-\uDFFF]/u.test(text[start]!)) start--; }
          const snippet = (start ? '…' : '') + Array.from(text.slice(start, start + this.config.snippetChars * 2)).slice(0, this.config.snippetChars - (start ? 1 : 0)).join('').replace(/\s+/gu, ' ');
          const document = metadata[i]!;
          items.push({ ...record, live: observation.source === 'live', bestMatch: { ...document, snippet } }); break;
        }
      } finally { observation[Symbol.dispose](); }
      await scheduler.yield(); signal.throwIfAborted();
    }
    if ((await this.capture(signal, request.sessionFilters)).generation !== cut.generation) throw stale();
    signal.throwIfAborted();
    return { items, ...position < cut.records.length ? { nextCursor: this.encode(position, request.fingerprint, cut.generation) } : {} };
  }
}

/** Same official Profile/resource visibility; no model call or Agent activation. */
export async function searchConversationHistory(host: Context, query: string, signal: AbortSignal): Promise<SessionSearchValue> {
  const engine = host.get('sessionQuery');
  if (!(engine instanceof AssistantHistoryQuery)) throw new Error('Conversation search is unavailable');
  const visible = await host.sessionController.list({}, signal);
  return engine.searchConversations(query, visible.items.map(item => item.sessionId), signal);
}
