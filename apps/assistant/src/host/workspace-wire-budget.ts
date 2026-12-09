import type { Context } from '@deepseek-ai/cordis';
import type { Agent } from '@deepseek-ai/dsh-agent';
import type { GenerateOptions } from '@deepseek-ai/dsh-llm';
import type { Session } from '@deepseek-ai/dsh-session';
import { PLAYWRIGHT_WORKSPACE_TOOL_PREFIX } from '../browser/actions.ts';
import type { BudgetObserver } from './token-budget.ts';

const budgets = new WeakMap<AbortSignal, { session: Session; reached: () => boolean }>();

/** Export only a sizing hint for the official loop request that offered workspace tools. */
export function installWorkspaceWireBudget(ctx: Context, request: GenerateOptions): BudgetObserver | undefined {
  const signal = request.signal;
  if (!signal) return;
  budgets.delete(signal);
  if (!request.tools?.some(tool => tool.name.startsWith(PLAYWRIGHT_WORKSPACE_TOOL_PREFIX))) return;
  const agent = ctx.agents.currentInitiator();
  if (!agent || request.sessionId !== agent.id) return;
  const { session } = agent;
  const { lastStepBoundary } = ctx.agents.turnBoundaryOf(session);
  if (lastStepBoundary?.kind !== 'start') return;
  return ({ outcome, room, reserve }) => {
    if (signal.aborted || outcome !== 'allowed' || room === null) return;
    // The log contains the request's surface, in advance of the assistant message and its tool batch.
    const { surfaceTokens } = ctx.tokenMeter.measure(session);
    budgets.set(signal, { session, reached() {
      const boundary = ctx.agents.turnBoundaryOf(session).lastStepBoundary;
      if (boundary?.kind !== 'start' || boundary.seq !== lastStepBoundary.seq || signal.aborted) return false;
      const added = Math.max(0, ctx.tokenMeter.measure(session).surfaceTokens - surfaceTokens);
      return room <= added + reserve;
    } });
  };
}

/** At settlement, allow a margin for the new evidence before attempting another tool-bearing request. */
export function workspaceContextBudgetReached(agent: Agent, signal: AbortSignal): boolean {
  const anchor = budgets.get(signal);
  if (!anchor || anchor.session !== agent.session) return false;
  budgets.delete(signal);
  try { return anchor.reached(); }
  catch { return false; } // The precise request gate still decides whether generation can proceed.
}
