import { randomUUID } from 'node:crypto';
import {parseBrowserTabsClosePreview, type BrowserTabsClosePreview} from '../browser/tab-commands.ts';
import { parseSubmissionPreview, parseTabClosePreview, parseWorkspaceActionPreview, type ActionApprovalDecision, type ActionGrantScope, type ActionApprovalQuestion, type ActionApprovalSnapshot, type SubmissionApprovalPreview, type TabClosePreview, type ApprovalPage, type WorkspaceActionPreview } from '../browser/action-permission.ts';

/** Ephemeral UI answerer only. DSH owns audit; Native owns the actual grant. */
export class ActionApprovalInbox {
  private version = 0;
  private pending?: { question: ActionApprovalQuestion; finish(decision: ActionApprovalDecision): void };
  private readonly listeners = new Set<() => void>();
  private closed = false;
  private lease?: ReturnType<typeof setTimeout>;
  constructor(private readonly limits = { leaseMs: 30_000, pollMs: 20_000 }) {
    if (!(limits.leaseMs > limits.pollMs && limits.leaseMs <= 30_000 && limits.pollMs > 0 && limits.pollMs <= 20_000)) throw new Error('Invalid UI answerer lease');
  }
  snapshot(): ActionApprovalSnapshot { return { version: this.version, pending: this.pending?.question ?? null }; }
  private changed() { this.version++; for (const notify of [...this.listeners]) notify(); }
  ask(sessionId: string, requestId: string, signal: AbortSignal, preview?: SubmissionApprovalPreview, opensTaskTabs?: true, tabClosePreview?: TabClosePreview, tabActivationPreview?: TabClosePreview, approvalPage?: ApprovalPage, linkedActionPreview?: TabClosePreview, workspaceAction?: WorkspaceActionPreview, browserTabsClose?: BrowserTabsClosePreview): Promise<ActionApprovalDecision> {
    if (signal.aborted) return Promise.resolve({ outcome: 'cancelled' });
    if (this.closed || !this.lease) return Promise.resolve({ outcome: 'unavailable' });
    // The official executor serializes page actions. Never replace another ask.
    if (this.pending) return Promise.resolve({ outcome: 'unavailable' });
    return new Promise(resolve => {
      const question = Object.freeze({ id: randomUUID(), sessionId, requestId,
        ...approvalPage ? { approvalPage: Object.freeze({ ...approvalPage }) } : {},
        ...preview !== undefined ? { submissionPreview: parseSubmissionPreview(preview) }
          : tabClosePreview !== undefined ? { tabClosePreview: parseTabClosePreview(tabClosePreview) }
            : tabActivationPreview !== undefined ? { tabActivationPreview: parseTabClosePreview(tabActivationPreview) }
            : linkedActionPreview !== undefined ? { linkedActionPreview: parseTabClosePreview(linkedActionPreview) }
            : workspaceAction !== undefined ? { workspaceAction: parseWorkspaceActionPreview(workspaceAction) }
            : browserTabsClose !== undefined ? {browserTabsClose:parseBrowserTabsClosePreview(browserTabsClose)}
            : opensTaskTabs ? { opensTaskTabs } : {} });
      const abort = () => finish({ outcome: 'cancelled' });
      const finish = (decision: ActionApprovalDecision) => {
        if (this.pending?.question !== question) return;
        this.pending = undefined; signal.removeEventListener('abort', abort); this.changed(); resolve(decision);
      };
      this.pending = { question, finish }; signal.addEventListener('abort', abort, { once: true });
      this.changed(); if (signal.aborted) abort();
    });
  }
  answer(id: string, sessionId: string, requestId: string, outcome: 'allowed-once' | 'rejected' | 'cancelled', grantScope?: ActionGrantScope): boolean {
    const pending = this.pending;
    if (this.closed || !pending || pending.question.id !== id || pending.question.sessionId !== sessionId || pending.question.requestId !== requestId) return false;
    if (outcome === 'allowed-once') {
      if (pending.question.submissionPreview || pending.question.tabClosePreview || pending.question.tabActivationPreview || pending.question.linkedActionPreview || pending.question.workspaceAction || pending.question.browserTabsClose
        ? grantScope !== undefined : grantScope !== 'task' && grantScope !== 'session') return false;
      pending.finish({ outcome, ...grantScope === undefined ? {} : { grantScope } });
    } else {
      if (grantScope !== undefined) return false;
      pending.finish({ outcome });
    }
    return true;
  }
  async watch(afterVersion: number, signal: AbortSignal): Promise<ActionApprovalSnapshot> {
    signal.throwIfAborted();
    if (this.closed) throw new Error('Assistant view is closed');
    // Only a currently connected UI may answer. A failed long-poll cannot leave
    // future model tools waiting on an absent answerer for the view's 5min lease.
    const activating = this.lease === undefined;
    clearTimeout(this.lease); this.lease = setTimeout(() => this.suspend(), this.limits.leaseMs); this.lease.unref();
    if (activating) this.changed();
    if (afterVersion !== this.version) return this.snapshot();
    // One bounded long-poll per view. This holds no Native RPC or model request.
    if (this.listeners.size >= 2) throw new Error('Too many approval watchers');
    await new Promise<void>((resolve, reject) => {
      const finish = () => { cleanup(); resolve(); };
      const abort = () => { cleanup(); reject(signal.reason); };
      const timer = setTimeout(finish, this.limits.pollMs); timer.unref();
      const cleanup = () => { clearTimeout(timer); signal.removeEventListener('abort', abort); this.listeners.delete(finish); };
      this.listeners.add(finish); signal.addEventListener('abort', abort, { once: true });
      if (signal.aborted) abort(); else if (afterVersion !== this.version || this.closed) finish();
    });
    signal.throwIfAborted(); if (this.closed) throw new Error('Assistant view is closed'); return this.snapshot();
  }
  /** Losing the observer expires its current question, not the owning View. */
  suspend() {
    const active = this.lease !== undefined, pending = this.pending;
    clearTimeout(this.lease); this.lease = undefined;
    if (pending) pending.finish({ outcome: 'unavailable' });
    else if (active) this.changed();
  }
  close(outcome: 'cancelled' | 'unavailable' = 'cancelled') { if (this.closed) return; this.closed = true; clearTimeout(this.lease); this.lease = undefined; this.pending?.finish({ outcome }); this.changed(); }
}
