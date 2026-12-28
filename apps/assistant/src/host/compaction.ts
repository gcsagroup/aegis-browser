import type { Context } from '@deepseek-ai/cordis';
import { BasicCompactionEngine, type BasicCompactionConfig } from '@deepseek-ai/dsh-compaction-basic';
import { deriveEventMessage, isAppendSurfaceEvent } from '@deepseek-ai/dsh-session';
import { headerEquals } from '@deepseek-ai/dsh-session-store';
import type { Agent } from '@deepseek-ai/dsh-agent';
import { LlmError, type Message, type ToolSchema } from '@deepseek-ai/dsh-llm';
import type {} from '@deepseek-ai/dsh-session-query';
import { publicationMatchesKnownOrigins, stoppedHistoryPublication } from '../stopped-history.ts';
import { archiveWorkspaceHistory } from './browser-observation-retention.ts';
import { browserHistory, browserHistoryReceipts } from './browser-history.ts';

/** Official backend/transaction, with one product boundary: active work is
 * never replaced by an auxiliary model's paraphrase. No custom recovery loop.
 */
export default class HistoricalCompaction extends BasicCompactionEngine {
  static override inject = [...BasicCompactionEngine.inject, 'sessionQuery'];

  private readonly failedPressure = new WeakSet<Agent>();

  override async compactIfNeeded(agent: Agent, trigger: 'pressure' | 'context-overflow', signal: AbortSignal) {
    if (trigger === 'pressure' && this.failedPressure.has(agent)) return null;
    try { return await super.compactIfNeeded(agent, trigger, signal); }
    catch (error) {
      if (trigger === 'pressure' && !signal.aborted) this.failedPressure.add(agent);
      throw error;
    }
  }

  constructor(ctx: Context, config: BasicCompactionConfig = {}) {
    super(ctx, config);
    if (!this.config.auto) return;
    // Protect the old usage baseline before Basic prices the selected route
    // at pre-step. Basic still owns the final pressure check.
    ctx.on('agent/pre-step', async ({ agent, turn, step, signal, modelSelection: proposed }, next) => {
      const session = agent.session, previous = session.requestHeader();
      signal.throwIfAborted();
      if (step === 1) this.failedPressure.delete(agent);
      // Never invalidate the old usage baseline ahead of a model switch.
      if (step === 1 && previous && previous.config.provider === proposed.provider
        && previous.config.model === proposed.model && ctx.tokenMeter.measure(session).totalTokens >= 131072) {
        using snapshot = await ctx.sessionQuery.observeSession(agent.id, { signal, projectionMode: 'none' });
        signal.throwIfAborted();
        if (snapshot.source === 'live' && snapshot.cursor === Number(session.seq) - 1)
          archiveWorkspaceHistory(session, snapshot.events, turn);
      }
      if (!previous || !proposed.provider || !proposed.model
        || previous.config.provider === proposed.provider && previous.config.model === proposed.model) return next();
      const oldWindow = ctx.tokenMeter.contextPressure(session).contextWindow;
      const before = ctx.tokenMeter.measure(session);
      if (oldWindow === undefined || before.baseline.kind !== 'usage') return next();
      const generation = session.surface.replaceGeneration;
      const assertStable = () => {
        signal.throwIfAborted();
        const header = session.requestHeader();
        if (!header || !headerEquals(previous, header) || session.surface.replaceGeneration !== generation) {
          throw new Error('Conversation changed while preparing the model switch.');
        }
      };
      try {
        const target = await ctx.llm.resolveModelInfo(proposed.provider, proposed.model, signal);
        assertStable();
        const window = target.context?.contextWindow;
        if (window === undefined || oldWindow <= window || before.totalTokens < window) return next();
        using observed = await ctx.sessionQuery.observeSession(agent.id, { signal, projectionMode: 'none' });
        assertStable();
        const current = ctx.tokenMeter.measure(session);
        if (current.baseline.kind !== 'usage' || current.totalTokens < window) return next();
        const start = observed.events.findLast(event => event.type === 'turn/start' && event.data.turn === turn);
        if (!start || observed.events.some(event => event.seq > start.seq && event.type === 'turn/end')) {
          throw new Error('The model-switch turn is no longer active.');
        }
        const history = session.surface.nodes.filter(seq => seq < start.seq);
        const first = history.find(seq => {
          const event = session.eventAt(seq);
          if (!event) throw new Error('Historical surface event is unavailable.');
          return event.type !== 'system/message';
        });
        const last = history.at(-1);
        if (first === undefined || last === undefined) throw new Error('No ended-turn history can be compacted.');
        // Old provider usage is a conservative downshift risk signal, not the
        // exact token count of another tokenizer. Summarize with the still
        // committed old route; the official transaction validates this range.
        await this.compactRegion(first, last, agent, signal);
        signal.throwIfAborted();
      } catch (error) {
        signal.throwIfAborted();
        throw new LlmError(`Cannot switch to ${proposed.provider}/${proposed.model}: context compaction failed: ${error instanceof Error ? error.message : String(error)}. The previous request model is preserved; retry or select a model with a larger context window.`,
          'MODEL_SWITCH_COMPACTION_FAILED', { cause: error });
      }
      return next();
    }, { prepend: true });
  }

  protected override async summarize(input: { readonly messages: readonly Message[]; readonly tools?: readonly ToolSchema[] },
    agent: Agent, signal?: AbortSignal): ReturnType<BasicCompactionEngine['summarize']> {
    using observed = await this.ctx.sessionQuery.observeSession(agent.id, { signal, projectionMode: 'none' });
    signal?.throwIfAborted();
    const start = observed.events.findLast(event => event.type === 'turn/start');
    if (start && !observed.events.some(event => event.seq > start.seq && event.type === 'turn/end')) {
      const active = new Set(observed.events.filter(event => event.seq > start.seq && event.type !== 'system/message'
        && isAppendSurfaceEvent(event)).map(event => deriveEventMessage(event)?.id).filter(id => id !== undefined));
      if (input.messages.some(message => message.id !== undefined && active.has(message.id))) {
        throw new Error('Cannot summarize active-turn inputs; current work remains verbatim.');
      }
    }
    const ids = new Set(input.messages.map(message => message.id).filter(id => id !== undefined));
    const roots = observed.events.filter(event => { const id = deriveEventMessage(event)?.id; return id !== undefined && ids.has(id); }).map(event => Number(event.seq));
    // Walk the same validated ancestry as browser receipts. Only verbatim
    // user text qualifies, never tool output, model prose or runtime context.
    const quotes = new Map<string, {seq: number; text: string; stopped: boolean}>();
    const surface = new Set<number>(agent.session.surface.nodes);
    const receipts = browserHistoryReceipts(browserHistory(observed.events, roots.filter(seq => surface.has(seq)), event => {
      const stopped = stoppedHistoryPublication(event);
      const blocks = event.data.source.kind === 'user' ? event.data.content :
        stopped?.source.originalInput.kind === 'rpc' && publicationMatchesKnownOrigins(stopped, observed.events)
          ? stopped.content : undefined;
      const text = blocks?.flatMap(b => b.type === 'text' ? [b.text] : []).join('\n');
      if (text && text.length <= 4096) quotes.set(event.data.id, {seq: Number(event.seq), text, stopped: !!stopped});
    }));
    const recent: string[] = [];
    let room = 4096;
    for (const {text, stopped} of [...quotes.values()].sort((a,b) => b.seq - a.seq)) {
      const line = JSON.stringify({text, stopped}).replaceAll('<', '\\u003c');
      if (line.length + 1 > room) break;
      recent.unshift(line);
      room -= line.length + 1;
    }
    const result = await super.summarize(input, agent, signal);
    signal?.throwIfAborted();
    // Preserve the exact auxiliary rawOutput; native pricing/transaction still
    // owns whether the augmented checkpoint is useful and can be committed.
    const summary = [...result.summary];
    if (receipts) summary.push({type: 'text', text: receipts});
    if (recent.length) summary.push({type: 'text', text: '{"historicalUserQuotes":[' + recent.join(',') + ']}'});
    return { ...result, summary };
  }
}
