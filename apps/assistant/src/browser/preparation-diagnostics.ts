/** Metadata about an existing read preflight, never another permission owner. */
export const BROWSER_PREPARATION_STAGES = ['metadata-refresh', 'source-check', 'authorize', 'read-and-refresh',
  'native-read', 'read-response-validate', 'post-read-metadata-refresh', 'grant-verify', 'complete'] as const;
export const BROWSER_PREPARATION_CODES = ['stale-document', 'source-changed', 'unsupported-page', 'not-shared', 'scope-mismatch',
  'protocol-error', 'service-lost', 'timeout', 'canceled', 'unavailable', 'page-loading', 'other'] as const;
export interface BrowserPreparationFact {
  readonly sessionId: string;
  readonly requestId: string;
  readonly time: number;
  readonly elapsedMs: number;
  readonly attempt: 0 | 1;
  readonly stage: typeof BROWSER_PREPARATION_STAGES[number];
  readonly outcome: 'ready' | 'not-shared' | 'error';
  readonly code?: typeof BROWSER_PREPARATION_CODES[number];
  readonly sourceRevision: number;
  readonly currentSourceRevision: number;
  readonly grantRevision?: number;
  readonly sharedPages: number;
  readonly initialRecovery: boolean;
}
export type BrowserPreparationObserver = (fact: Readonly<BrowserPreparationFact>) => void | Promise<void>;
