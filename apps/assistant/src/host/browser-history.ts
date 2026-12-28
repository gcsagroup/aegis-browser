import { registerConditionalTool } from './tool-step.ts';
import { createHash } from 'node:crypto';
import type { Context } from '@deepseek-ai/cordis';
import type { Agent } from '@deepseek-ai/dsh-agent';
import type { SessionEvent } from '@deepseek-ai/dsh-session';
import { isReplacementSurfaceEvent } from '@deepseek-ai/dsh-session';
import { defineTool } from '@deepseek-ai/dsh-tools';
import { snapshotContext, MAX_BROWSER_SOURCE_TEXT } from './browser-context.ts';
import { decodeBrowserSnapshot, resolveBrowserSnapshot } from './browser-context-retention.ts';

const LIMIT = 4096;
type Excerpt = { ref: string; eventSeq: number; sourceId: string; documentId: string; url: string; title: string;
  capturedAt: string; text: string; truncated: boolean; sha256: string };
export type BrowserHistory = { excerpts: Excerpt[]; scanComplete: boolean };
// Keep one receipt small even when a legal URL contains heavily escaped text.
// Exact title/URL remain available on read, never silently shortened as evidence.
const metadata = ({ text, title, url, ...receipt }: Excerpt) => ({ ...receipt, title: title.slice(0, 160),
  ...(JSON.stringify(url).length <= 4096 ? { url } : { urlAvailableOnRead: true }), deliveredCharacters: text.length });

/** Follow only the current model surface and supported replacement ancestry.
 * An arbitrary shadowed event (e.g. an edited-away branch) grants no access.
 * All input events must come from one official same-session observation.
 */
export function browserHistory(events: readonly SessionEvent[], roots: readonly number[],
  onUserMessage?: (event: Extract<SessionEvent, {type: 'user/message'}>) => void): BrowserHistory {
  const bySeq = new Map(events.map(event => [Number(event.seq), event]));
  const pending = [...roots].sort((a, b) => a - b), visited = new Set<number>(), excerpts: Excerpt[] = [];
  let complete = true;
  while (pending.length && visited.size < LIMIT && excerpts.length < 256) {
    const seq = pending.pop()!;
    if (visited.has(seq)) continue;
    visited.add(seq); const event = bySeq.get(seq);
    if (!event || event.type !== 'user/message') continue;
    onUserMessage?.(event);
    const source = event.data.source;
    if (source.kind === 'compact-checkpoint') {
      const summary = (event.sourceEventSeqs ?? []).map(parent => bySeq.get(Number(parent))).find(parent => parent?.type === 'compaction/summary'
        && parent.data.compactionId === source.compactionId);
      if (!isReplacementSurfaceEvent(event) || summary?.type !== 'compaction/summary'
        || summary.data.shadowedRange.start !== event.surfaceOp.startSeq || summary.data.shadowedRange.end !== event.surfaceOp.endSeq
        || summary.data.shadowedSeqs.some(parent => !event.sourceEventSeqs?.includes(parent))) { complete = false; continue; }
      for (const parent of summary.data.shadowedSeqs) {
        if (parent < event.seq && event.sourceEventSeqs?.includes(parent)) pending.push(Number(parent));
      }
    } else if (source.kind === 'aegis-browser-context-retention') {
      if (!isReplacementSurfaceEvent(event) || !decodeBrowserSnapshot(event, snapshotContext)) { complete = false; continue; }
      for (const parent of event.sourceEventSeqs ?? []) if (parent < event.seq) pending.push(Number(parent));
    } else if ((source as { kind: string; form?: string }).kind === 'runtime-context' && (source as { form?: string }).form === 'snapshot') {
      const snapshot = resolveBrowserSnapshot(event, bySeq, snapshotContext);
      if (!snapshot) { complete = false; continue; }
      // Canonical parser bounds and copies declared fields; no text/metadata
      // from a human's pasted imitation of the runtime JSON is eligible.
      const value = snapshotContext(snapshot.payload);
      for (const item of value.sources) {
        if (excerpts.length === 256) { complete = false; break; }
        excerpts.push({ ref: `${seq}:${item.id}`, eventSeq: seq, sourceId: item.id,
          documentId: item.documentId, title: item.title, url: item.url, capturedAt: item.capturedAt, truncated: item.truncated,
          text: item.text, sha256: createHash('sha256').update(item.text).digest('hex') });
      }
    }
  }
  excerpts.sort((a, b) => b.eventSeq - a.eventSeq || a.sourceId.localeCompare(b.sourceId));
  return { excerpts, scanComplete: complete && pending.length === 0 };
}

/** Program facts about delivered excerpts, never a semantic summary or a claim
 * that a page was complete/understood. The reader can page the wider inventory.
 */
export function browserHistoryReceipts(history: BrowserHistory): string | undefined {
  if (!history.excerpts.length) return;
  const entries: ReturnType<typeof metadata>[] = [];
  for (const excerpt of history.excerpts) {
    const next = metadata(excerpt);
    if (JSON.stringify([...entries, next]).length > 12000) break;
    entries.push(next);
    if (entries.length === 20) break;
  }
  return JSON.stringify({ schema: 'aegis.history-delivery-receipts.v1',
    scope: '历史已提供的网页节选；不是当前页面、核实结果或完整网页。正文可由read_history_source取回。',
    inventoryComplete: history.scanComplete && entries.length === history.excerpts.length, recordedExcerpts: entries });
}

export function historySourceResult(history: BrowserHistory, args: { operation?: string; ref?: string; offset?: number; after?: string; query?: string }) {
  const common = { scope: 'historical-delivered-excerpts', scanComplete: history.scanComplete,
    limitation: '只取回当时已提供的节选，不重新访问网页；节选读完不等于整页读完，也不证明已核实。' };
  if (args.operation === undefined || args.operation === 'list') {
    if (args.ref !== undefined || args.offset !== undefined || args.query !== undefined) throw new Error('历史来源列表参数无效。');
    const start = args.after === undefined ? 0 : history.excerpts.findIndex(item => item.ref === args.after) + 1;
    if (args.after !== undefined && start === 0) throw new Error('历史来源游标已失效，请重新列出。');
    const page: Excerpt[] = [];
    for (const item of history.excerpts.slice(start, start + 10)) {
      if (JSON.stringify([...page, item].map(metadata)).length > 12000) break;
      page.push(item);
    }
    return { ...common, status: 'listed', excerpts: page.map(metadata), next: start + page.length < history.excerpts.length ? page.at(-1)!.ref : null };
  }
  if (args.after !== undefined || !['read', 'find'].includes(args.operation)) throw new Error('历史来源操作无效。');
  const item = history.excerpts.find(item => item.ref === args.ref);
  if (!item) throw new Error('该历史节选不属于本会话当前保留的资料范围。');
  const offset = args.offset ?? 0;
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > item.text.length) throw new Error('历史节选位置无效。');
  if (args.operation === 'find') {
    if (!args.query?.trim() || args.query.length > 200) throw new Error('历史节选搜索词无效。');
    const matches = []; let cursor = offset;
    while (matches.length < 10) {
      const at = item.text.indexOf(args.query, cursor);
      if (at < 0) { cursor = item.text.length; break; }
      matches.push({ offset: at, text: item.text.slice(Math.max(0, at - 80), at + args.query.length + 120) }); cursor = at + args.query.length;
    }
    return { ...common, ...metadata(item), title: item.title, url: item.url, status: 'searched', matches, nextOffset: cursor < item.text.length ? cursor : null };
  }
  if (args.query !== undefined) throw new Error('读取历史节选时不使用query。');
  // Archived sources already obey the ordinary browser excerpt budget. Do not
  // halve a previously delivered excerpt and create an avoidable second read.
  let end = Math.min(item.text.length, offset + MAX_BROWSER_SOURCE_TEXT);
  if (end < item.text.length && /[\ud800-\udbff]/.test(item.text[end - 1]!)) end--;
  return { ...common, ...metadata(item), title: item.title, url: item.url, status: end === item.text.length ? 'excerpt-end' : 'partial', offset, endOffset: end,
    text: item.text.slice(offset, end), nextOffset: end < item.text.length ? end : null };
}

async function observeHistory(ctx: Context, agent: Agent, signal: AbortSignal) {
  using observed = await ctx.sessionQuery.observeSession(agent.id, { signal, projectionMode: 'none' });
  signal.throwIfAborted();
  return browserHistory(observed.events, agent.session.surface.nodes.map(Number));
}

export function installBrowserHistory(ctx: Context): void {
  ctx.inject(['tools', 'sessionQuery'], scoped => {
    registerConditionalTool(scoped, defineTool({ name: 'read_history_source',
      description: '取回本会话以前已提供的网页节选。list列来源及ref；read用ref分段读取；find在指定节选中按query字面查找。after接列表next，offset接nextOffset。不会重新打开网页或跨会话搜索；不是当前页面，也不承诺原网页完整。',
      parameters: { operation: { type: 'string', enum: ['list', 'read', 'find'] }, ref: { type: 'string' }, after: { type: 'string' },
        offset: { type: 'integer' }, query: { type: 'string' } },
      output: { schema: { type: 'object', additionalProperties: false, properties: { result: { type: 'string', required: true } } },
        render: (_args, value) => [{ type: 'text', text: (value as { result: string }).result }] },
      execute: async (args, exec) => {
        if (!exec.agent) throw new Error('缺少当前会话身份。');
        const history = await observeHistory(scoped, exec.agent, exec.signal);
        const result = historySourceResult(history, args); exec.signal.throwIfAborted();
        return { result: JSON.stringify(result) };
      },
    }), { when: async ({ agent, signal }) => (await observeHistory(scoped, agent, signal)).excerpts.length > 0 });
  });
}
