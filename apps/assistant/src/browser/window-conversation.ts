import {randomUUID} from 'node:crypto';
import {NativeChannelError} from './native-channel.ts';
import {conversationSessionIdentity, type NativeConversationView} from './conversation-view.ts';
import type {BrowserSessionFactory, NativeCatalogPage} from './session-contract.ts';
import type {WorkspaceCurrentSourceSelector} from './workspace.ts';

export const NATIVE_CONVERSATION_LIFECYCLE_VERSION = 1;

type Catalog = Pick<NativeCatalogPage, 'activeTabId' | 'tabs' | 'selectionStamp'> & {
  readonly conversationSessionId: string | null;
};
export interface WindowConversationSurface {
  state(signal: AbortSignal): Promise<NativeConversationView>;
  select(sessionId: string, expectedStamp: string, signal: AbortSignal): Promise<NativeConversationView>;
  seed(sessionId: string, expectedStamp: string, source: WorkspaceCurrentSourceSelector | null,
    signal: AbortSignal): Promise<NativeConversationView>;
}
export interface WindowConversationIntent {
  readonly expectedStamp: string;
  readonly source: WorkspaceCurrentSourceSelector | null;
}
interface Creation {
  readonly source: WorkspaceCurrentSourceSelector | null;
  readonly result: Promise<string>;
  seedFailure?: {readonly error: unknown};
}
export function windowConversationSource(catalog: Pick<Catalog, 'activeTabId' | 'tabs' | 'selectionStamp'>): WorkspaceCurrentSourceSelector | null {
  const active = catalog.tabs.find(tab => tab.tabId === catalog.activeTabId);
  return active?.navigationStamp && catalog.selectionStamp
    ? Object.freeze({sourceId:active.tabId,sourceStamp:active.navigationStamp,expectedSelectionStamp:catalog.selectionStamp}) : null;
}

/** Stop awaiting without discarding the one official create promise.
 * Its late completion records an SID only; it never sends or commits a view. */
function awaiting<T>(result: Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, {once:true});
    void result.then(value => {signal.removeEventListener('abort', abort);resolve(value);},
      error => {signal.removeEventListener('abort', abort);reject(error);});
  });
}

/** One window's short initialization intent, not its selected SID or journal.
 * The caller runs each operation on the existing Window Service queue. */
export class WindowConversationInitializer {
  private creation: Creation | undefined;
  constructor(private readonly factory: BrowserSessionFactory,
    private readonly catalog: (signal: AbortSignal) => Promise<Catalog>) {}

  private create(source: WorkspaceCurrentSourceSelector | null): Creation {
    const candidate = `session-${randomUUID()}`;
    const creation: Creation = {source:source && Object.freeze({...source}),
      result:Promise.resolve().then(() => this.factory.createSession(candidate)).then(actual => {
        if (!conversationSessionIdentity(actual)) throw new NativeChannelError('protocol-error');
        return actual; // The official response may differ from candidate.
      })};
    void creation.result.catch(() => {}); // Observe it even when every Surface waiter has left.
    return creation;
  }
  private async commit(surface: WindowConversationSurface, sessionId: string, signal: AbortSignal,
    work: () => Promise<NativeConversationView>): Promise<NativeConversationView> {
    signal.throwIfAborted();
    try {
      const result = await work(); signal.throwIfAborted();
      if (result.sessionId !== sessionId) throw new NativeChannelError('protocol-error');
      return result;
    } catch (error) {
      signal.throwIfAborted();
      // Read actual Native facts after an unknown ACK. Never repeat seed,
      // restore a former view, or infer that Y never committed when now at Z.
      const current = await surface.state(signal); signal.throwIfAborted();
      if (current.sessionId !== sessionId) throw error;
      return current;
    }
  }
  private async existing(surface: WindowConversationSurface, observed: NativeConversationView,
    signal: AbortSignal): Promise<NativeConversationView> {
    if (!observed.sessionId) throw new NativeChannelError('stale-document');
    await this.factory.verifySession(observed.sessionId); signal.throwIfAborted();
    const current = await surface.state(signal); signal.throwIfAborted();
    if (current.sessionId !== observed.sessionId || current.stamp !== observed.stamp)
      throw new NativeChannelError('stale-document');
    this.creation = undefined; return current;
  }
  private async seed(surface: WindowConversationSurface, creation: Creation, actual: string,
    expectedStamp: string, signal: AbortSignal): Promise<NativeConversationView> {
    if (creation.seedFailure) throw creation.seedFailure.error;
    let attempted = false;
    try {
      return await this.commit(surface, actual, signal, () => {
        attempted = true; return surface.seed(actual, expectedStamp, creation.source, signal);
      });
    } catch (error) {
      // Only Native's exact busy refusal proves this operation changed nothing.
      // All unknown outcomes remain fenced until an actual view or new intent.
      const refused = !signal.aborted && error instanceof NativeChannelError && error.code === 'busy' && error.delivery === 'refused';
      if (attempted && !refused) creation.seedFailure = {error};
      throw error;
    }
  }
  async ensure(surface: WindowConversationSurface, signal: AbortSignal): Promise<NativeConversationView> {
    signal.throwIfAborted();
    const before = await surface.state(signal); signal.throwIfAborted();
    if (before.sessionId) return this.existing(surface, before, signal);
    if (this.creation?.seedFailure) throw this.creation.seedFailure.error;
    const catalog = await this.catalog(signal); signal.throwIfAborted();
    if (catalog.conversationSessionId !== null) {
      // A history selection may have won while catalog was in flight.
      const current = await surface.state(signal); signal.throwIfAborted();
      if (!current.sessionId) throw new NativeChannelError('stale-document');
      return this.existing(surface, current, signal);
    }
    const active = catalog.tabs.find(tab => tab.tabId === catalog.activeTabId);
    const restored = active?.bindingSessionId;
    if (restored && !this.creation) {
      // Existing B is a restore candidate, not a new-user page. Missing B must
      // remain an error, never silently become a newly minted replacement.
      await this.factory.verifySession(restored); signal.throwIfAborted();
      return this.commit(surface, restored, signal,
        () => surface.select(restored, before.stamp, signal));
    }
    const source = windowConversationSource(catalog);
    const creation = this.creation ??= this.create(source);
    const actual = await awaiting(creation.result, signal); signal.throwIfAborted();
    const result = await this.seed(surface, creation, actual, before.stamp, signal);
    if (this.creation === creation) this.creation = undefined;
    return result;
  }
  async fresh(surface: WindowConversationSurface, intent: WindowConversationIntent,
    signal: AbortSignal): Promise<NativeConversationView> {
    signal.throwIfAborted();
    const before = await surface.state(signal); signal.throwIfAborted();
    if (before.stamp !== intent.expectedStamp) throw new NativeChannelError('stale-document');
    const creation = this.creation = this.create(intent.source);
    const actual = await awaiting(creation.result, signal); signal.throwIfAborted();
    if (actual === before.sessionId) {
      if (this.creation === creation) this.creation = undefined;
      throw new NativeChannelError('protocol-error');
    }
    const result = await this.seed(surface, creation, actual, intent.expectedStamp, signal);
    if (this.creation === creation) this.creation = undefined;
    return result;
  }
}
