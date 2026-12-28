import type { Context } from '@deepseek-ai/cordis';
import type { Config } from '@deepseek-ai/dsh-session-query-sqlite';
import AssistantHistoryQuery from './history-query.ts';
import HistoricalCompaction from './compaction.ts';
import type { BasicCompactionConfig } from '@deepseek-ai/dsh-compaction-basic';
import * as Skills from './skills.ts';
import { installBrowserHistory } from './browser-history.ts';

// Loader must wait for the query dependencies before the session controller starts.
export const inject = AssistantHistoryQuery.inject;

/** One package/Loader identity for the Host composition and its official Client face. */
export async function apply(ctx: Context, config: { historyQuery: Config; compaction?: BasicCompactionConfig; skills?: { directory?: string } }): Promise<void> {
  await ctx.plugin(AssistantHistoryQuery, config.historyQuery).await();
  if (config.compaction) {
    installBrowserHistory(ctx);
    await ctx.plugin(HistoricalCompaction, config.compaction).await();
  }
  if (config.skills) await ctx.plugin(Skills, config.skills).await();
}
