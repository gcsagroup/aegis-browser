import { appendFile, mkdir, stat } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import { BUDGET_OUTCOMES, BUDGET_STAGES, type BudgetFact, type BudgetObserver } from './token-budget.ts';

export const BUDGET_DIAGNOSTICS_ENV = 'AEGIS_ASSISTANT_BUDGET_DIAGNOSTICS_ROOT';
export const BUDGET_DIAGNOSTICS_MAX_BYTES = 256 * 1024;
const numeric = (value: unknown): number | null => typeof value === 'number' && Number.isSafeInteger(value) ? value : null;

/** Profile-bound best-effort file logging only; never a model/request controller. */
export function createBudgetDiagnosticSink(dataRoot: string, boundRoot: string | undefined): BudgetObserver | undefined {
  if (!boundRoot || !isAbsolute(dataRoot) || !isAbsolute(boundRoot) || resolve(boundRoot) !== resolve(dataRoot)) return;
  const directory = join(dataRoot, 'runtime'), path = join(directory, 'budget-facts.jsonl');
  let admittedBytes = 0, tail = Promise.resolve();
  return (fact: BudgetFact) => {
    try {
      // Explicit fields: no payload, URL, headers, error text or caller extras.
      const line = JSON.stringify({ schema: 'aegis.budget-fact.v1', pid: process.pid,
        outcome: BUDGET_OUTCOMES.includes(fact.outcome) ? fact.outcome : 'unknown',
        stage: BUDGET_STAGES.includes(fact.stage) ? fact.stage : 'unknown',
        time: numeric(fact.time), elapsedMs: numeric(fact.elapsedMs), counterMs: numeric(fact.counterMs),
        count: numeric(fact.count), serverMax: numeric(fact.serverMax), routeWindow: numeric(fact.routeWindow),
        effectiveWindow: numeric(fact.effectiveWindow), ceiling: numeric(fact.ceiling), reserve: numeric(fact.reserve), room: numeric(fact.room),
        requestedMaxTokens: numeric(fact.requestedMaxTokens), allowedMaxTokens: numeric(fact.allowedMaxTokens), httpStatus: numeric(fact.httpStatus),
        externalAborted: fact.externalAborted === true, counterAborted: fact.counterAborted === true }) + '\n';
      const bytes = Buffer.byteLength(line);
      if (admittedBytes + bytes > BUDGET_DIAGNOSTICS_MAX_BYTES) return tail;
      admittedBytes += bytes;
      // This chain only orders bounded file I/O. The budget never awaits it.
      tail = tail.then(async () => {
        await mkdir(directory, { recursive: true });
        const size = await stat(path).then(info => info.size, error => {
          if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 0;
          throw error;
        });
        if (size + bytes <= BUDGET_DIAGNOSTICS_MAX_BYTES) await appendFile(path, line);
      }).catch(() => {});
      return tail;
    } catch { /* Diagnostics cannot fail the caller or echo untrusted errors. */ }
  };
}
