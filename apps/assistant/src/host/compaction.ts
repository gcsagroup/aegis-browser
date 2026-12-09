import type { Context } from '@deepseek-ai/cordis';
import { BasicCompactionEngine, type BasicCompactionConfig } from '@deepseek-ai/dsh-compaction-basic';
import { deriveEventMessage, headerEquals, isAppendSurfaceEvent } from '@deepseek-ai/dsh-session';
import type { Agent } from '@deepseek-ai/dsh-agent';
import { LlmError, type Message, type ToolSchema } from '@deepseek-ai/dsh-llm';
import type {} from '@deepseek-ai/dsh-session-query';
import { browserHistory, browserHistoryReceipts } from './browser-history.ts';

/** Official backend/transaction, with one product boundary: active work is
 * never replaced by an auxiliary model's paraphrase. No custom recovery loop.
 */
export default class HistoricalCompaction extends BasicCompactionEngine {
  static override inject = [...BasicCompactionEngine.inject, 'sessionQuery'];

  constructor(ctx: Context, config: BasicCompactionConfig = {}) {
    super(ctx, config);
    if (!this.config.auto) return;
    // Basic registers an outer prepend listener. This inner listener runs before
    // its switch-pressure check, so Basic still owns the final target budget.
    ctx.on('agent/request', async ({ agent, turn, signal }, next) => {
      const proposed = await next(), session = agent.session, previous = session.requestHeader();
      signal.throwIfAborted();
      if (!previous || !proposed.provider || !proposed.model
        || previous.config.provider === proposed.provider && previous.config.model === proposed.model) return proposed;
      const oldWindow = ctx.tokenMeter.contextPressure(session).contextWindow;
      const before = ctx.tokenMeter.measure(session);
      if (oldWindow === undefined || before.baseline.kind !== 'usage') return proposed;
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
        if (window === undefined || oldWindow <= window || before.totalTokens < window) return proposed;
        using observed = await ctx.sessionQuery.observeSession(agent.id, { signal, projectionMode: 'none' });
        assertStable();
        const current = ctx.tokenMeter.measure(session);
        if (current.baseline.kind !== 'usage' || current.totalTokens < window) return proposed;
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
      return proposed;
    });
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
    const receipts = browserHistoryReceipts(browserHistory(observed.events, roots));
    const result = await super.summarize(input, agent, signal);
    signal?.throwIfAborted();
    // Preserve the exact auxiliary rawOutput; native pricing/transaction still
    // owns whether the augmented checkpoint is useful and can be committed.
    return receipts ? { ...result, summary: [...result.summary, { type: 'text', text: receipts }] } : result;
  }
}
