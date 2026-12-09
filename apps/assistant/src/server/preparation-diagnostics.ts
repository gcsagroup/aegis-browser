import {appendFile, mkdir, stat} from 'node:fs/promises';
import {isAbsolute, join, resolve} from 'node:path';
import {BROWSER_PREPARATION_CODES, BROWSER_PREPARATION_STAGES, type BrowserPreparationFact, type BrowserPreparationObserver} from '../browser/preparation-diagnostics.ts';

export const BROWSER_DIAGNOSTICS_ENV = 'AEGIS_ASSISTANT_BROWSER_DIAGNOSTICS_ROOT';
export const BROWSER_DIAGNOSTICS_MAX_BYTES = 128 * 1024;
export interface BrowserPreparationSink extends BrowserPreparationObserver {flush(): Promise<void>; close(): Promise<void>}
const integer = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const uuid = (value: unknown): value is string => typeof value === 'string' && /^(?:session-)?[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);

/** Profile-bound, bounded best-effort diagnostics. Never write to the Native pipe. */
export function createBrowserPreparationSink(dataRoot: string, boundRoot: string | undefined): BrowserPreparationSink | undefined {
  if (!boundRoot || !isAbsolute(dataRoot) || !isAbsolute(boundRoot) || resolve(dataRoot) !== resolve(boundRoot)) return;
  const directory = join(dataRoot, 'runtime'), path = join(directory, 'browser-preparation-facts.jsonl');
  let admitted = 0, accepting = true, dropPending = false, tail = Promise.resolve(), closing: Promise<void> | undefined;
  const sink: BrowserPreparationObserver = (fact: BrowserPreparationFact) => {
    try {
      if (!accepting || !BROWSER_PREPARATION_STAGES.includes(fact.stage) || !['ready', 'not-shared', 'error'].includes(fact.outcome)
        || fact.attempt !== 0 && fact.attempt !== 1) return;
      const line = JSON.stringify({schema: 'aegis.browser-preparation-fact.v1', pid: process.pid,
        ...uuid(fact.sessionId) ? {sessionId: fact.sessionId} : {}, ...uuid(fact.requestId) ? {requestId: fact.requestId} : {},
        stage: fact.stage, outcome: fact.outcome, attempt: fact.attempt,
        time: integer(fact.time) ? fact.time : null, elapsedMs: integer(fact.elapsedMs) ? fact.elapsedMs : null,
        sourceRevision: integer(fact.sourceRevision) ? fact.sourceRevision : null,
        currentSourceRevision: integer(fact.currentSourceRevision) ? fact.currentSourceRevision : null,
        ...integer(fact.grantRevision) ? {grantRevision: fact.grantRevision} : {},
        sharedPages: integer(fact.sharedPages) ? fact.sharedPages : null, initialRecovery: fact.initialRecovery === true,
        ...fact.code && BROWSER_PREPARATION_CODES.includes(fact.code) ? {code: fact.code} : {},
      }) + '\n';
      const bytes = Buffer.byteLength(line);
      if (admitted + bytes > BROWSER_DIAGNOSTICS_MAX_BYTES) return;
      admitted += bytes;
      tail = tail.then(async () => {
        if (dropPending) return;
        await mkdir(directory, {recursive: true});
        if (dropPending) return;
        const size = await stat(path).then(info => info.size, error => {if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 0; throw error;});
        if (!dropPending && size + bytes <= BROWSER_DIAGNOSTICS_MAX_BYTES) await appendFile(path, line);
      }).catch(() => {});
    } catch { /* Diagnostics never reject a page read or echo private errors. */ }
  };
  return Object.assign(sink, {flush: () => tail, close: () => closing ??= (async () => {
    accepting = false;
    let deadline: ReturnType<typeof setTimeout> | undefined;
    // Close rejects new facts and drops queued work at the deadline. An already
    // running filesystem call is best effort, not a hard process-exit bound.
    try {await Promise.race([tail, new Promise<void>(accept => {deadline = setTimeout(() => {dropPending = true; accept();}, 250); deadline.unref();})]);}
    finally {if (deadline) clearTimeout(deadline);}
  })()});
}
