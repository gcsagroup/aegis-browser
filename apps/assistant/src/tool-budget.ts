export const DEFAULT_TOOL_STEP_BUDGET = 20;

/** Host-owned exhaustion fact; a completed closing answer does not prove task success. */
export interface ToolBudgetSource {
  kind: 'aegis-tool-budget';
  turn: number;
  limit: number;
  used: number;
  reason: 'step-budget' | 'context-budget';
  requestId?: string;
}

declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap { 'aegis-tool-budget': ToolBudgetSource }
}

export function toolBudgetSource(value: unknown): ToolBudgetSource | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const row = value as Record<string, unknown>;
  const positive = (item: unknown) => Number.isSafeInteger(item) && Number(item) > 0;
  if (row.kind !== 'aegis-tool-budget' || !positive(row.turn) || !positive(row.limit)
    || !Number.isSafeInteger(row.used) || Number(row.used) < 0
    || row.reason !== 'step-budget' && row.reason !== 'context-budget'
    || row.requestId !== undefined && (typeof row.requestId !== 'string' || !row.requestId.length)) return;
  return row as unknown as ToolBudgetSource;
}
