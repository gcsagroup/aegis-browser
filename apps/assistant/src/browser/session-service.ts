import { randomUUID } from 'node:crypto';
import { BrowserContextRegistry, MAX_SHARED_TABS, type BrowserDocument, type BrowserScope, type BrowserTabRecord, type BrowserReadBridge } from './context.ts';
import type { BrowserSessionFactory, NativeSurfaceState, NativeTabRecord, NativeConversationChange, TaskTabSharingResult, TaskCreatedPage } from './session-contract.ts';
import { NativeChannelError } from './native-channel.ts';
import { normalizeBrowserLink } from './links.ts';
import {conversationSessionIdentity, type NativeConversationView} from './conversation-view.ts';
import {WindowConversationInitializer, type WindowConversationSurface, type WindowConversationIntent} from './window-conversation.ts';
import {MAX_MANUAL_SHARING_VERSION} from './selection.ts';

export interface InitialObservationScope {
  readonly revision: number;
  readonly tabId: string;
  readonly surfaceId: string;
}
interface PinUpdateOptions {
  readonly expectedRevision?: number;
  readonly observation?: InitialObservationScope;
  readonly expectedNavigation?: {readonly tabId: string; readonly stamp: string};
  readonly sharingIntent?: {readonly kind: 'manual'; readonly version: number} | {
    readonly kind: 'quote'; readonly intentId: string; readonly document: BrowserDocument} | {
    readonly kind: 'created'; readonly tabIds: readonly string[]};
}
export interface PinUpdateResult {
  readonly revision: number | null;
  /** False is an older/repeated manual intent; no grant or denial was written. */
  readonly intentApplied: boolean;
}

export interface BrowserSessionBridge {
  catalog(signal: AbortSignal): Promise<{ conversationSessionId?: string | null; selectionStamp?: string; revision: number; activeTabId: string | null; tabs: readonly NativeTabRecord[]; selectionSupported?: boolean; captureSupported?: boolean; captureMultiSupported?: boolean; pendingSelectionIds?: readonly string[] }>;
  bind(tabId: string, sessionId: string, signal: AbortSignal): Promise<void>;
  rebind(change: NativeConversationChange, signal: AbortSignal): Promise<void>;
  pins(sessionId: string, tabIds: readonly string[], documents: readonly BrowserDocument[], signal: AbortSignal,
    options?: PinUpdateOptions): Promise<PinUpdateResult>;
  openSession(change: NativeConversationChange, signal: AbortSignal): Promise<string>;
  openBranch?(change: NativeConversationChange, signal: AbortSignal): Promise<void>;
  openLink(sessionId: string, sourceTabId: string, url: string, signal: AbortSignal): Promise<string>;
}
interface Selection {
  readonly sourceStamp?: string;
  readonly selectionStamp?: string;
  readonly key: string;
  /** Unlike the legacy tab/chat gesture key, this rotates with its document stamp. */
  readonly currentSourceKey: string;
  readonly tabId: string;
  readonly sessionId: string;
}
export interface TaskTabSharingCommit extends TaskTabSharingResult {
  readonly beforeSourceRevision?: number;
  readonly afterSourceRevision?: number;
}
export type TaskTabSharingRecovery = {
  readonly requestId: string;
  readonly tabIds: readonly string[];
  readonly signal: AbortSignal;
  /** Exact NativeClient binding/slot owner, checked after the shared refresh. */
  readonly isCurrent: () => boolean;
} & ({readonly kind: 'pages'} | {readonly kind: 'navigation'; readonly sourceTabId: string;
  readonly currentCommit?: {readonly url: string; readonly targetStamp: string}});
const sameMetadata = (a: NativeTabRecord, b: NativeTabRecord) => JSON.stringify(a) === JSON.stringify(b);

/** One live native window's product relationships, never its chat journal. */
export class BrowserSessionService {
  readonly registry: BrowserContextRegistry;
  private records = new Map<string, NativeTabRecord>();
  private activeTabId: string | null = null;
  private catalogRevision = 0;
  private selectionSupported = false;
  private captureSupported = false;
  private captureMultiSupported = false;
  private pendingSelectionIds: readonly string[] = [];
  // Consumption of an explicit quote gesture, never a second sharing store.
  private readonly quoteShareGestures = new Map<string, { sessionId: string; document: BrowserDocument; version: number; attempted: boolean; expires: number }>();
  private sharingIntentVersion = 0;
  private pendingRebind: (NativeConversationChange & { history?: boolean; branch?: {owned: readonly string[]; shared: readonly string[]} }) | undefined;
  private readonly newIntents = new Map<string, Promise<NativeSurfaceState>>();
  private version = 0;
  private selection: Selection | undefined;
  private tail: Promise<void> = Promise.resolve();
  private readonly created = new Map<string, { sessionId: string; sharedWith: readonly string[] }>();
  private readonly emptyIndependentChats = new Map<string, string>();
  private readonly hydrated = new Set<string>();
  private readonly unconfirmedPins = new Map<string, number>();
  private readonly listeners = new Set<() => void>();
  private factory: BrowserSessionFactory | undefined;
  private windowConversation: WindowConversationInitializer | undefined;
  constructor(readonly scope: BrowserScope, readonly lifetime: AbortSignal, private readonly bridge: BrowserSessionBridge,
    private readonly linkedReadSupported = false, private readonly conversationLifecycle = false,
    private readonly quoteSharingSupported = false, private readonly createdTabSharingSupported = false,
    readonly sharedDirectoryLimit = MAX_SHARED_TABS) {
    this.registry = new BrowserContextRegistry(scope, sharedDirectoryLimit);
  }
  configure(factory: BrowserSessionFactory): void {
    if (this.factory) throw new NativeChannelError('protocol-error');
    this.factory = factory;
    if (this.conversationLifecycle) this.windowConversation = new WindowConversationInitializer(factory, async signal => {
      const catalog = await this.bridge.catalog(signal);
      const sessionId = catalog.conversationSessionId;
      if (sessionId !== null && !conversationSessionIdentity(sessionId)) throw new NativeChannelError('protocol-error');
      return {...catalog,conversationSessionId:sessionId};
    });
  }
  initializeConversation(surface: WindowConversationSurface, signal: AbortSignal): Promise<NativeConversationView> {
    const owner = this.windowConversation;
    if (!owner) return Promise.reject(new NativeChannelError('unavailable'));
    const active = AbortSignal.any([this.lifetime,signal]);
    return this.serialized(() => owner.ensure(surface, active));
  }
  createConversation(surface: WindowConversationSurface, intent: WindowConversationIntent,
    signal: AbortSignal): Promise<NativeConversationView> {
    const owner = this.windowConversation;
    if (!owner) return Promise.reject(new NativeChannelError('unavailable'));
    const active = AbortSignal.any([this.lifetime,signal]);
    const captured = Object.freeze({expectedStamp:intent.expectedStamp,source:intent.source && Object.freeze({...intent.source})});
    return this.serialized(() => owner.fresh(surface, captured, active));
  }
  changed(): void { ++this.version; for (const listener of this.listeners) listener(); }
  onChanged(listener: () => void): () => void { this.listeners.add(listener); return () => this.listeners.delete(listener); }
  /** Captured at prompt admission, before any Native creation await. */
  get sharingVersion(): number { return this.sharingIntentVersion; }
  /** Revision of the complete catalog which produced the current identities. */
  get nativeCatalogRevision(): number { return this.catalogRevision; }
  private serialized<T>(work: () => Promise<T>): Promise<T> {
    const result = this.tail.then(work); this.tail = result.then(() => {}, () => {}); return result;
  }
  private tab(record: NativeTabRecord): BrowserTabRecord { return Object.freeze({ ...this.scope, tabId: record.tabId,
    documentId: record.documentId, url: record.url, title: record.title }); }
  private offeredConversation(record: NativeTabRecord | undefined, sessionId: string | undefined): string | undefined {
    if (!record || !sessionId || this.emptyIndependentChats.get(record.tabId) !== sessionId
      || record.documentId === null) return;
    const sessions = record.sharedSessionIds.filter(id =>
      id !== sessionId && this.registry.isShared(id, record.tabId) && !this.unconfirmedPins.has(id));
    if (sessions.length === 1) return sessions[0];
  }
  claimConversation(tabId: string, sessionId: string): void {
    if (this.emptyIndependentChats.get(tabId) !== sessionId) return;
    this.emptyIndependentChats.delete(tabId);
    this.changed();
  }
  /** Modern source correlation never chooses or creates a formal chat. */
  private async ensureSource(record: NativeTabRecord, active: boolean,
    conversation: string | null, signal: AbortSignal): Promise<void> {
    if (this.registry.sessionForTab(record.tabId) || record.creation.kind === 'pending') return;
    const task = record.creation.kind === 'assistant-task' && record.creation.userInitiated === false
      ? record.creation.sourceSessionId : undefined;
    const sessionId = record.bindingSessionId ?? task ?? (active ? conversation : undefined);
    if (!sessionId) return;
    if (!this.factory) throw new NativeChannelError('unavailable');
    await this.factory.verifySession(sessionId); signal.throwIfAborted();
    if (!record.bindingSessionId) await this.bridge.bind(record.tabId, sessionId, signal);
    signal.throwIfAborted();
    this.registry.attachTab(this.tab(record), sessionId, false);
    this.hydrated.add(record.tabId); this.changed();
  }
  /** Project complete Native membership groups, independently of source CIDs.
   * A missing source journal cannot hide another verified chat's seed.
   * This passive refresh never writes pins or reauthorizes an old hint. */
  private async syncMaterials(records: readonly NativeTabRecord[], previous: readonly NativeTabRecord[], signal: AbortSignal): Promise<void> {
    const groups = new Map<string, string[]>();
    for (const record of previous) for (const sid of record.sharedSessionIds) groups.set(sid, []);
    for (const record of records) for (const sid of record.sharedSessionIds) {
      const tabs = groups.get(sid) ?? []; tabs.push(record.tabId); groups.set(sid, tabs);
    }
    for (const [sessionId, tabIds] of groups) {
      const current = this.registry.sharedTabs(sessionId);
      if (this.unconfirmedPins.has(sessionId) || current.length === tabIds.length
        && tabIds.every(id => this.registry.isShared(sessionId, id))) continue;
      const retained = current.filter(tab => tabIds.includes(tab.tabId));
      if (retained.length !== current.length) {
        // Denial precedes any asynchronous check for additions. A failed
        // journal lookup cannot keep an already withdrawn page visible.
        this.registry.replaceSharedTabs(sessionId, retained.map(tab => tab.tabId)); this.changed();
      }
      if (retained.length === tabIds.length) continue;
      if (!this.factory) throw new NativeChannelError('unavailable');
      try {
        await this.factory.verifySession(sessionId); signal.throwIfAborted();
        // Registry describes selection only. Native reference-scope/read still
        // proves the actual document/grant; refresh is never fresh user consent.
        this.registry.replaceSharedTabs(sessionId, tabIds); this.changed();
      } catch {
        signal.throwIfAborted(); this.lifetime.throwIfAborted();
        // No unverified SID enters the formal Registry or the UI's Host scope.
        // Keep other verified materials/chat usable; no replacement is minted.
      }
    }
  }
  /** Consume Native creation intent, never infer consent from a new URL or the
   * current chat. The next catalog alone publishes committed membership. */
  private async shareCreatedTabs(records: readonly NativeTabRecord[], signal: AbortSignal): Promise<void> {
    if (!this.createdTabSharingSupported) return;
    const groups = new Map<string, NativeTabRecord[]>();
    for (const record of records) {
      const sid = record.createdSharingSessionId;
      if (!sid || this.unconfirmedPins.has(sid)) continue;
      const group = groups.get(sid) ?? []; group.push(record); groups.set(sid, group);
    }
    for (const [sid, candidates] of groups) {
      if (!this.factory) throw new NativeChannelError('unavailable');
      try { await this.factory.verifySession(sid); }
      catch { signal.throwIfAborted(); this.lifetime.throwIfAborted(); continue; }
      signal.throwIfAborted(); this.lifetime.throwIfAborted();
      const selected = new Set(records.filter(record => record.sharedSessionIds.includes(sid)).map(record => record.tabId));
      const consume: string[] = [];
      for (const record of candidates) {
        if (selected.has(record.tabId) || selected.size < this.sharedDirectoryLimit) {
          selected.add(record.tabId); consume.push(record.tabId);
        }
      }
      if (!consume.length) continue; // Capacity never evicts old material or blocks the chat.
      try {
        await this.pins(sid, [...selected], signal, {sharingIntent:{kind:'created',tabIds:consume}});
      } catch (error) {
        signal.throwIfAborted(); this.lifetime.throwIfAborted();
        // Navigation, a newer manual intent or an unknown ACK is reconciled by
        // the next catalog. Do not replay a stale full set or share optimistically.
        if (!(error instanceof NativeChannelError) ||
            !['stale-document','scope-mismatch','unavailable','timeout','service-lost'].includes(error.code)) throw error;
      }
    }
  }
  private async ensure(record: NativeTabRecord, active: boolean, signal: AbortSignal): Promise<string | undefined> {
    const old = this.registry.sessionForTab(record.tabId);
    if (old) return old;
    if (record.creation.kind === 'pending') return undefined;
    // Native captured this CID from the actual opener at creation. Bind the
    // conversation even in the background so normal tab restore can retain it;
    // task provenance still grants no page sharing or operation permission.
    const inheritedSession = (record.creation.kind === 'user-link' && record.creation.userInitiated === true
      || record.creation.kind === 'assistant-task' && record.creation.userInitiated === false)
      ? record.creation.sourceSessionId : undefined;
    if (!active && !record.bindingSessionId && !inheritedSession) {
      if (this.hydrated.has(record.tabId)) return undefined;
      const missing = record.sharedSessionIds.filter(session => !this.registry.isShared(session, record.tabId));
      if (missing.length && !this.factory) throw new NativeChannelError('unavailable');
      for (const session of missing) {
        await this.factory!.verifySession(session); signal.throwIfAborted();
        const selected = new Set(this.registry.sharedTabs(session).map(tab => tab.tabId)); selected.add(record.tabId);
        if (selected.size > this.sharedDirectoryLimit) throw new NativeChannelError('unavailable');
        await this.pins(session, [...selected], signal); signal.throwIfAborted();
        this.registry.shareTabs(session, [record.tabId]); this.changed();
      }
      this.hydrated.add(record.tabId);
      return undefined;
    }
    if (!this.factory) throw new NativeChannelError('unavailable');
    let plan = this.created.get(record.tabId);
    if (plan && record.bindingSessionId && plan.sessionId !== record.bindingSessionId) {
      this.created.delete(record.tabId);
      plan = undefined;
    }
    if (!plan) {
      let sessionId = record.bindingSessionId ?? inheritedSession;
      if (sessionId) await this.factory.verifySession(sessionId);
      else sessionId = await this.factory.createSession();
      if (typeof sessionId !== 'string' || !/^[A-Za-z0-9_-]{1,160}$/.test(sessionId)) throw new NativeChannelError('protocol-error');
      const restored = this.hydrated.has(record.tabId) ? [] : record.sharedSessionIds;
      for (const shared of restored) await this.factory.verifySession(shared);
      const autoShare = record.bindingSessionId === null
        && ((record.creation.kind === 'existing' && active) || record.creation.kind === 'user-link' && record.creation.userInitiated === true
          || record.creation.kind === 'independent' && record.creation.userInitiated === true);
      const sharedWith = new Set(restored);
      if (autoShare && this.registry.sharedTabs(sessionId).length < this.sharedDirectoryLimit) sharedWith.add(sessionId);
      plan = { sessionId, sharedWith: [...sharedWith] }; this.created.set(record.tabId, plan);
    }
    const { sessionId, sharedWith } = plan;
    signal.throwIfAborted();
    await this.bridge.bind(record.tabId, sessionId, signal);
    signal.throwIfAborted();
    for (const shared of sharedWith) {
      const selected = new Set(this.registry.sharedTabs(shared).map(tab => tab.tabId)); selected.add(record.tabId);
      if (selected.size > this.sharedDirectoryLimit) throw new NativeChannelError('unavailable');
      await this.pins(shared, [...selected], signal);
    }
    signal.throwIfAborted();
    this.registry.attachTab(this.tab(record), sessionId, false);
    for (const shared of sharedWith) this.registry.shareTabs(shared, [record.tabId]);
    if (record.bindingSessionId === null && record.creation.kind === 'independent'
      && record.creation.userInitiated === true) this.emptyIndependentChats.set(record.tabId, sessionId);
    this.created.delete(record.tabId); this.hydrated.add(record.tabId); this.changed(); return sessionId;
  }
  private pins(sessionId: string, tabIds: readonly string[], signal: AbortSignal, options?: PinUpdateOptions): Promise<PinUpdateResult> {
    const pages = new Map(this.registry.liveTabs().map(tab => [tab.tabId, tab]));
    const documents: BrowserDocument[] = [];
    for (const id of tabIds) {
      const tab = pages.get(id);
      if (!tab) throw new NativeChannelError('stale-document');
      // A creation intent adds only its new documents. Native preserves the
      // old grant exactly; reading a navigated old page is a separate handoff.
      if (options?.sharingIntent?.kind === 'created' && this.records.get(id)?.sharedSessionIds.includes(sessionId)) continue;
      if (tab.documentId !== null) {
        const url = new URL(tab.url);
        if (['http:', 'https:'].includes(url.protocol) && !url.username && !url.password) documents.push(tab as BrowserDocument);
      }
    }
    return this.bridge.pins(sessionId, tabIds, documents, signal, options);
  }
  private async reconcilePins(signal: AbortSignal, sessionId: string): Promise<boolean> {
    const version = this.unconfirmedPins.get(sessionId);
    if (version !== undefined) {
      const live = this.registry.sharedTabs(sessionId).map(tab => tab.tabId);
      try {
        const result = await this.pins(sessionId, live, signal,
          this.quoteSharingSupported ? {sharingIntent: {kind: 'manual', version}} : undefined); signal.throwIfAborted();
        if (this.unconfirmedPins.get(sessionId) === version) {
          // A skipped old write confirms no part of its desired set. Withdraw
          // that local projection before retiring pending; a later catalog
          // failure cannot strand it. Verified Native members can be added back.
          if (!result.intentApplied) this.registry.replaceSharedTabs(sessionId, []);
          this.unconfirmedPins.delete(sessionId);
        }
        this.changed();
        return !result.intentApplied;
      } catch (error) {
        signal.throwIfAborted();
        // Unknown transport outcome is not a rollback of the user's denial.
        // A later fresh state/authorization retries the same desired set.
      }
    }
    return false;
  }
  /** Must run before ensure/pins, including after a lost commit acknowledgement. */
  private reconcileRebind(tabs: readonly NativeTabRecord[]): void {
    const intent = this.pendingRebind;
    if (!intent) return;
    const record = tabs.find(tab => tab.tabId === intent.tabId);
    const branchCommitted = intent.branch && tabs.some(tab =>
      intent.branch!.owned.includes(tab.tabId) && tab.bindingSessionId === intent.sessionId
      || intent.branch!.shared.includes(tab.tabId) && tab.sharedSessionIds.includes(intent.sessionId));
    if (record?.bindingSessionId === intent.sessionId || branchCommitted) {
      if (intent.branch) {
        // Verify the complete Native commit before changing any local relationship.
        const live = new Map(tabs.map(tab => [tab.tabId,tab]));
        for (const id of intent.branch.owned) if (live.has(id) && live.get(id)!.bindingSessionId !== intent.sessionId)
          throw new NativeChannelError('stale-document');
        for (const id of intent.branch.shared) if (live.has(id) && !live.get(id)!.sharedSessionIds.includes(intent.sessionId))
          throw new NativeChannelError('stale-document');
        for (const id of intent.branch.owned) {
          if (!live.has(id)) {this.registry.closeTab(id);continue;}
          this.registry.rebindTab(id,intent.expectedSessionId,intent.sessionId,false);
          this.created.delete(id);this.hydrated.add(id);this.claimConversation(id,intent.expectedSessionId);
        }
        for (const id of intent.branch.shared) this.registry.unshareTab(intent.expectedSessionId,id);
        this.registry.shareTabs(intent.sessionId,intent.branch.shared.filter(id=>live.has(id)));
      } else this.registry.rebindTab(intent.tabId, intent.expectedSessionId, intent.sessionId, !intent.history);
      this.claimConversation(intent.tabId, intent.expectedSessionId);
      this.created.delete(intent.tabId); this.hydrated.add(intent.tabId);
      // Native confirms only B's removal from X. Other pending denials in X
      // still require reconciliation against the post-move local set.
      if (!intent.history) this.unconfirmedPins.delete(intent.sessionId);
      this.changed();
    } else if (record && record.bindingSessionId !== intent.expectedSessionId) {
      // No old local authority may overwrite a newer native binding.
      throw new NativeChannelError('stale-document');
    }
    this.pendingRebind = undefined;
  }
  async refresh(signal: AbortSignal, bindActive = false): Promise<void> {
    return this.serialized(async () => {
      signal.throwIfAborted(); this.lifetime.throwIfAborted();
      let catalog = await this.bridge.catalog(signal);
      let stable = false;
      refreshCatalog: for (let pass = 0; pass < 4; pass++) {
      signal.throwIfAborted(); this.lifetime.throwIfAborted();
      let conversation: string | null = null;
      if (this.conversationLifecycle) {
        const selected = catalog.conversationSessionId;
        if (selected !== null && !conversationSessionIdentity(selected))
          throw new NativeChannelError('protocol-error');
        conversation = selected;
        if (conversation) {
          if (!this.factory) throw new NativeChannelError('unavailable');
          await this.factory.verifySession(conversation); signal.throwIfAborted();
        }
      }
      this.reconcileRebind(catalog.tabs);
      const next = new Map(catalog.tabs.map(tab => [tab.tabId, tab]));
      let changed = this.activeTabId !== catalog.activeTabId || next.size !== this.records.size;
      for (const [id, record] of next) if (!this.records.has(id) || !sameMetadata(this.records.get(id)!, record)) changed = true;
      for (const id of this.records.keys()) if (!next.has(id)) { this.registry.closeTab(id); this.created.delete(id); this.hydrated.delete(id); this.emptyIndependentChats.delete(id); }
      for (const record of next.values()) this.registry.trackTab(this.tab(record));
      const previous = [...this.records.values()];
      this.records = next; this.activeTabId = catalog.activeTabId;
      if (changed) this.changed();
      if (this.conversationLifecycle || this.quoteSharingSupported) await this.syncMaterials(catalog.tabs, previous, signal);
      await this.shareCreatedTabs(catalog.tabs, signal);
      for (const record of next.values()) {
        const active = bindActive && record.tabId === this.activeTabId;
        try {
          if (this.conversationLifecycle) await this.ensureSource(record, active, conversation, signal);
          else await this.ensure(record, active, signal);
        }
        catch (error) {
          signal.throwIfAborted(); this.lifetime.throwIfAborted();
          if (this.conversationLifecycle) continue; // Source failure cannot select/mint a different formal chat.
          // An unbound background tab can carry an obsolete restored CID.
          // Its failed initialization cannot disable another tab's valid chat.
          // Keep its native identity and retry when selected; never mint a
          // replacement conversation or pretend the missing one was opened.
          if (!bindActive || record.tabId !== this.activeTabId) continue;
          if (error instanceof NativeChannelError && error.code === 'stale-document') {
            // An initializer can race with a newer browser-owned binding.
            // Read the committed assignment and verify it on the next pass.
            const latest = await this.bridge.catalog(signal);
            const current = latest.tabs.find(tab => tab.tabId === record.tabId);
            if (latest.revision !== catalog.revision && current?.bindingSessionId &&
                current.bindingSessionId !== record.bindingSessionId) {
              catalog = latest;
              continue refreshCatalog;
            }
          }
          throw error;
        }
      }
      const activeSession = this.activeTabId ? this.registry.sessionForTab(this.activeTabId) : undefined;
      let repeatProjection = activeSession ? await this.reconcilePins(signal, activeSession) : false;
      if (this.conversationLifecycle && conversation && conversation !== activeSession) {
        const retired = await this.reconcilePins(signal, conversation);
        repeatProjection = retired || repeatProjection;
      }
      const latest = await this.bridge.catalog(signal);
      signal.throwIfAborted(); this.lifetime.throwIfAborted();
      if (latest.revision === catalog.revision && !repeatProjection) { stable = true; break; }
      catalog = latest;
      }
      if (!stable) throw new NativeChannelError('stale-document');
      this.catalogRevision = catalog.revision;
      this.selectionSupported = catalog.selectionSupported === true;
      this.captureSupported = catalog.captureSupported === true;
      this.captureMultiSupported = catalog.captureMultiSupported === true;
      if (JSON.stringify(this.pendingSelectionIds) !== JSON.stringify(catalog.pendingSelectionIds ?? [])) {
        this.pendingSelectionIds = Object.freeze([...(catalog.pendingSelectionIds ?? [])]); this.changed();
      }
      const sessionId = this.activeTabId ? this.registry.sessionForTab(this.activeTabId) : undefined;
      if (!this.activeTabId || !sessionId) this.selection = undefined;
      else {
        const previous = this.selection;
        const sameSelection = previous?.tabId === this.activeTabId && previous.sessionId === sessionId
          && previous.selectionStamp === catalog.selectionStamp;
        const sourceStamp = this.records.get(this.activeTabId)?.navigationStamp;
        if (!sameSelection || previous.sourceStamp !== sourceStamp) {
          // The selection owns a tab/chat gesture, not a document grant. Source
          // changes still refresh the strict Native navigation anchor; document
          // reads, captures and input keep their independent scope checks.
          this.selection = Object.freeze({ key: sameSelection ? previous.key : randomUUID(), currentSourceKey: randomUUID(), tabId: this.activeTabId, sessionId,
            ...catalog.selectionStamp !== undefined ? {selectionStamp: catalog.selectionStamp} : {},
            ...sourceStamp !== undefined ? {sourceStamp} : {} });
          this.changed();
        }
      }
    });
  }
  private view(record: NativeTabRecord, sessionId: string | undefined) {
    return { tabId: record.tabId, url: record.url, title: record.title,
      ...record.faviconDataUrl ? { faviconDataUrl: record.faviconDataUrl } : {},
      ...record.captureDocument ? { captureDocument: record.captureDocument } : {},
      document: record.documentId === null ? null : this.tab(record) as BrowserDocument,
      shared: sessionId !== undefined && this.registry.isShared(sessionId, record.tabId) };
  }
  /** A click may show a private work tab instead of creating a user-link.
   * Freeze only this chat's existing, unshared documents before the native call. */
  workspaceLinkCandidates(sessionId: string, url: string): Map<string, string> {
    const targets = new Map<string, string>();
    if (!this.createdTabSharingSupported || this.unconfirmedPins.has(sessionId)) return targets;
    for (const tab of this.records.values()) {
      if (tab.creation.sourceKind !== 'browser-workspace' || this.registry.isShared(sessionId, tab.tabId)) continue;
      const document = this.createdDocumentState(sessionId, tab.tabId, url);
      if (document && document !== 'pending') targets.set(tab.tabId, document.documentId);
    }
    return targets;
  }
  createdDocumentState(sessionId: string, tabId: string, url: string): BrowserDocument | 'pending' | undefined {
    const tab = this.records.get(tabId);
    if (tab?.creation.kind !== 'assistant-task' || tab.creation.sourceSessionId !== sessionId) return;
    if (tab.documentId === null) {
      if (tab.url === url || tab.url === 'about:blank' || tab.url === '') return 'pending';
    } else if (tab.url === url) return this.tab(tab) as BrowserDocument;
  }
  isActiveDocument(document: BrowserDocument): boolean {
    const tab = this.records.get(document.tabId);
    return document.profileId === this.scope.profileId && document.windowId === this.scope.windowId
      && this.activeTabId === document.tabId && tab?.documentId === document.documentId && tab.url === document.url;
  }
  async state(signal: AbortSignal, bindActive = true): Promise<NativeSurfaceState> {
    await this.refresh(signal, bindActive);
    const selection = this.selection;
    const tabs = [...this.records.values()].map(record => this.view(record, selection?.sessionId));
    const active = tabs.find(tab => tab.tabId === this.activeTabId);
    const offer = selection ? this.offeredConversation(this.records.get(selection.tabId), selection.sessionId) : undefined;
    return { version: this.version, ...this.sharedDirectoryLimit > MAX_SHARED_TABS
        ? {sharedDirectoryVersion: 1 as const, sharedDirectoryLimit: this.sharedDirectoryLimit as 32} : {},
      ...offer ? { sharedConversationOffer: offer } : {},
      ...this.linkedReadSupported ? { canReadLinkedSources: true } : {},
      pendingSelectionIds: this.pendingSelectionIds, canCaptureSelection: this.selectionSupported,
      canCaptureRegion: this.captureSupported && !!active?.captureDocument, captureDocument: active?.captureDocument ?? null,
      canCaptureMultipleRegions: this.captureMultiSupported && !!active?.captureDocument,
      selectionKey: selection?.key ?? null, currentSourceKey: selection?.currentSourceKey ?? null,
      activeTabId: this.activeTabId, sessionId: selection?.sessionId ?? null,
      status: !active?.document ? 'unsupported' : active.shared ? 'readable' : 'not-shared', enabled: active?.shared ?? false,
      document: active?.document ?? null, tabs, sharedTabs: tabs.filter(tab => tab.shared) };
  }
  async watch(after: number, signal: AbortSignal): Promise<NativeSurfaceState> {
    if (!Number.isSafeInteger(after) || after < 0) throw new NativeChannelError('protocol-error');
    if (this.version <= after) await new Promise<void>((resolve, reject) => {
      const finish = (error?: unknown) => { clearTimeout(timer); this.listeners.delete(changed); signal.removeEventListener('abort', abort);
        if (error) reject(error); else resolve(); };
      const changed = () => finish(); const abort = () => finish(signal.reason);
      const timer = setTimeout(changed, 20_000);
      this.listeners.add(changed); signal.addEventListener('abort', abort, { once: true }); if (signal.aborted) abort();
    });
    return this.state(signal);
  }
  /** Pure projection. Never bind a tab or turn a current-page candidate into a pin. */
  projectMaterials(state: NativeSurfaceState, sessionId: string | null): NativeSurfaceState {
    const tabs = state.tabs.map(tab => ({...tab, shared: sessionId !== null && this.registry.isShared(sessionId, tab.tabId)}));
    const active = tabs.find(tab => tab.tabId === state.activeTabId);
    return {...state, tabs, sharedTabs: tabs.filter(tab => tab.shared), enabled: active?.shared ?? false,
      status: !active?.document ? 'unsupported' : active.shared ? 'readable' : 'not-shared'};
  }
  async selected(sessionId: string, key: string | undefined, signal: AbortSignal): Promise<Selection> {
    await this.refresh(signal, true);
    if (!this.selection || this.selection.sessionId !== sessionId || this.selection.key !== key) throw new NativeChannelError('stale-document');
    return this.selection;
  }
  /** A selector for one cached Native observation, never a read/input grant.
   * Do not refresh into a new active page on behalf of an old send gesture. */
  currentSourceSelector(key: string): import('./workspace.ts').WorkspaceCurrentSourceSelector | undefined {
    const selected = this.selection;
    if (selected?.currentSourceKey !== key || !selected.sourceStamp || !selected.selectionStamp) return;
    return Object.freeze({sourceId:selected.tabId,sourceStamp:selected.sourceStamp,expectedSelectionStamp:selected.selectionStamp});
  }
  async rememberQuoteGesture(sessionId: string, key: string, id: string, document: BrowserDocument, signal: AbortSignal): Promise<void> {
    await this.serialized(async () => {
      signal.throwIfAborted(); this.lifetime.throwIfAborted();
      if (this.selection?.sessionId !== sessionId || this.selection.key !== key || document.tabId !== this.selection.tabId) throw new NativeChannelError('stale-document');
      // Match the native monotonic lifetime; clock correction cannot renew a gesture.
      const now = performance.now();
      for (const [quoteId, gesture] of this.quoteShareGestures) if (now >= gesture.expires) this.quoteShareGestures.delete(quoteId);
      const old = this.quoteShareGestures.get(id);
      if (old) {
        if (old.sessionId !== sessionId || old.document.tabId !== document.tabId || old.document.documentId !== document.documentId || old.document.url !== document.url) throw new NativeChannelError('stale-document');
        return;
      }
      if (this.quoteShareGestures.size >= 256) throw new NativeChannelError('unavailable');
      this.quoteShareGestures.set(id, { sessionId, document: Object.freeze({ ...document }), version: this.sharingIntentVersion, attempted: false, expires: now + 120_000 });
    });
  }
  async share(sessionId: string, tabId: string, enabled: boolean, key: string, signal: AbortSignal,
    sourceSelection?: { readonly id: string; readonly document: BrowserDocument },
    viewOwner?: {readonly sourceSessionId: string; check(signal: AbortSignal): Promise<void>}): Promise<NativeSurfaceState> {
    await this.selected(viewOwner?.sourceSessionId ?? sessionId, key, signal);
    return this.serialized(async () => {
      if (viewOwner) await viewOwner.check(signal);
      if (this.selection?.key !== key || !this.records.has(tabId)) throw new NativeChannelError('stale-document');
      if (sourceSelection) {
        const sourceDocument = sourceSelection.document;
        const gesture = this.quoteShareGestures.get(sourceSelection.id);
        if (!gesture || performance.now() >= gesture.expires || gesture.sessionId !== sessionId
          || gesture.document.tabId !== sourceDocument.tabId || gesture.document.documentId !== sourceDocument.documentId || gesture.document.url !== sourceDocument.url) throw new NativeChannelError('stale-document');
        if (gesture.attempted) return;
        gesture.attempted = true;
        if (gesture.version !== this.sharingIntentVersion) return;
        if (this.unconfirmedPins.has(sessionId)) return;
        const record = this.records.get(tabId)!;
        if (!enabled || sourceDocument.profileId !== this.scope.profileId || sourceDocument.windowId !== this.scope.windowId
          || sourceDocument.tabId !== tabId || sourceDocument.documentId !== record.documentId || sourceDocument.url !== record.url) {
          throw new NativeChannelError('stale-document');
        }
        if (!this.quoteSharingSupported && this.registry.isShared(sessionId, tabId)) return;
      } else {
        if (this.sharingIntentVersion >= MAX_MANUAL_SHARING_VERSION) throw new NativeChannelError('unavailable');
        ++this.sharingIntentVersion; this.changed();
      }
      const selected = new Set(this.registry.sharedTabs(sessionId).map(tab => tab.tabId));
      const sharingVersion = this.sharingIntentVersion;
      if (enabled) selected.add(tabId); else selected.delete(tabId);
      if (selected.size > this.sharedDirectoryLimit) throw new NativeChannelError('unavailable');
      this.registry.cancelPreparation(sessionId, enabled ? [] : [tabId]);
      if (!enabled) { this.registry.replaceSharedTabs(sessionId, [...selected]); this.changed(); }
      try {
        const result = await this.pins(sessionId, [...selected], signal, this.quoteSharingSupported ? {
          sharingIntent: sourceSelection ? {kind: 'quote', intentId: sourceSelection.id,
            document: sourceSelection.document} : {kind: 'manual', version: sharingVersion}} : undefined); signal.throwIfAborted();
        if (enabled && result.intentApplied) this.registry.replaceSharedTabs(sessionId, [...selected]);
        this.unconfirmedPins.delete(sessionId);
      } catch (error) {
        // Only a genuine Native refusal retires the automatic sharing part.
        // Text remains available; refresh Native facts instead of claiming a grant.
        if (sourceSelection && this.quoteSharingSupported && !signal.aborted && !this.lifetime.aborted &&
            error instanceof NativeChannelError && error.delivery === 'refused' && error.code === 'quote-sharing-retired') {
          this.changed(); return;
        }
        if (!enabled) this.unconfirmedPins.set(sessionId, sharingVersion);
        this.changed(); throw error;
      }
      this.changed();
      // Build state after releasing the product mutation queue.
    }).then(() => this.state(signal, false));
  }
  navigationAnchor(sessionId: string, tabId: string) {
    const selected = this.selection;
    if (selected?.sessionId !== sessionId || selected.tabId !== tabId || !selected.sourceStamp || !selected.selectionStamp) return;
    return {sourceId: tabId, sourceStamp: selected.sourceStamp, expectedSelectionStamp: selected.selectionStamp};
  }
  /** Current shared Native metadata, independent of readable page documents. */
  browserCommandTabs(sessionId:string){
    return [...this.records.values()].filter(tab=>this.registry.isShared(sessionId,tab.tabId)
      &&tab.sharedSessionIds.includes(sessionId)&&tab.navigationStamp&&/^https?:$/.test(URL.parse(tab.url)?.protocol??''));
  }
  browserCommandSelectionCurrent(sessionId:string,stamp:string){
    return this.selection?.sessionId===sessionId&&this.selection.selectionStamp===stamp;
  }
  isActiveTab(tabId:string){return this.activeTabId===tabId;}
  navigationTarget(sessionId: string, requestId: string, tabId: string, anchor: string, createdOnly: boolean): string | undefined {
    const record = this.records.get(tabId);
    if (!record?.navigationStamp || record.bindingSessionId !== sessionId || this.registry.sessionForTab(tabId) !== sessionId) return;
    const created = record.creation.kind === 'assistant-task' && record.creation.userInitiated === false
      && record.creation.sourceSessionId === sessionId && record.creation.sourceRequestId === requestId;
    if (created || !createdOnly && (tabId === anchor || this.registry.isShared(sessionId, tabId))) return record.navigationStamp;
  }
  /** Stable catalog facts for an exact Native task; no document authority. */
  taskCreatedPages(sessionId: string, requestId: string): readonly TaskCreatedPage[] {
    const pages: TaskCreatedPage[] = [];
    for (const record of this.records.values()) {
      if (record.creation.kind !== 'assistant-task' || record.creation.userInitiated !== false
        || record.creation.sourceSessionId !== sessionId || record.creation.sourceRequestId !== requestId
        || !record.creation.sourceTabId || record.bindingSessionId !== sessionId
        || this.registry.sessionForTab(record.tabId) !== sessionId) continue;
      const url = URL.parse(record.url);
      if (!url || !['http:', 'https:'].includes(url.protocol)) continue;
      url.username = ''; url.password = ''; url.search = ''; url.hash = '';
      pages.push(Object.freeze({sourceId: record.tabId, title: record.title, displayUrl: url.href}));
      if (pages.length === 10) break;
    }
    return Object.freeze(pages);
  }
  /** Called once for task-created tabs, only after that task's input
   * stop ACK. It deliberately does not participate in ensure/restore. */
  async finishTaskSharing(sessionId: string, tabIds: readonly string[], intentVersion: number,
    signal: AbortSignal, recovered?: TaskTabSharingRecovery): Promise<TaskTabSharingCommit> {
    let unconfirmed = new Set([...tabIds, ...recovered?.tabIds ?? [],
      ...recovered?.kind === 'navigation' && recovered.currentCommit ? [recovered.sourceTabId] : []]).size;
    try {
      await this.refresh(signal);
      return await this.serialized(async (): Promise<TaskTabSharingCommit> => {
        signal.throwIfAborted(); this.lifetime.throwIfAborted();
        if (intentVersion !== this.sharingIntentVersion) return {kind: 'skipped', added: 0, remaining: 0};
        const recoveredIds = new Set(recovered?.tabIds);
        const recoveryCurrent = () => !!recovered && !recovered.signal.aborted && recovered.isCurrent();
        const currentCommit = recovered?.kind === 'navigation' ? recovered.currentCommit : undefined;
        const currentTab = recovered?.kind === 'navigation' && currentCommit && recoveryCurrent()
          ? this.records.get(recovered.sourceTabId) : undefined;
        const currentId = currentTab && currentTab.navigationStamp === currentCommit!.targetStamp && currentTab.url === currentCommit!.url
          && currentTab.bindingSessionId === sessionId && this.registry.sessionForTab(currentTab.tabId) === sessionId
          ? currentTab.tabId : undefined;
        if (recovered?.kind === 'navigation' && recoveryCurrent()) {
          for (const record of this.records.values()) {
            // Metadata, not a tool reply or readable HTML, proves this creator.
            if (record.creation.sourceKind === 'browser-navigation'
              && record.creation.sourceRequestId === recovered.requestId
              && record.creation.sourceTabId === recovered.sourceTabId) recoveredIds.add(record.tabId);
          }
        }
        const eligible = [...new Set([...tabIds, ...recoveredIds])].filter(id => {
          const record = this.records.get(id);
          return record?.creation.kind === 'assistant-task' && record.creation.userInitiated === false
            && record.creation.sourceSessionId === sessionId && !!record.creation.sourceTabId
            && record.bindingSessionId === sessionId && this.registry.sessionForTab(id) === sessionId
            && (!recoveredIds.has(id) || recoveryCurrent()
              && record.creation.sourceRequestId === recovered!.requestId
              && (recovered!.kind !== 'navigation' || record.creation.sourceTabId === recovered!.sourceTabId));
        });
        if (currentId && !eligible.includes(currentId)) eligible.push(currentId);
        const selected = new Set(this.registry.sharedTabs(sessionId).map(tab => tab.tabId));
        const missing = eligible.filter(id => !selected.has(id));
        unconfirmed = missing.length;
        if (!missing.length) return {kind: 'skipped', added: 0, remaining: 0};
        const additions = missing.slice(0, Math.max(0, Math.min(MAX_SHARED_TABS, this.sharedDirectoryLimit - selected.size)));
        const remaining = missing.length - additions.length;
        if (!additions.length) return {kind: 'partial', added: 0, remaining, reason: 'limit'};
        const beforeSourceRevision = this.registry.sourceRevision(sessionId);
        for (const id of additions) selected.add(id);
        await this.pins(sessionId, [...selected], signal,
          currentId && additions.includes(currentId) ? {expectedNavigation: {tabId: currentId, stamp: currentCommit!.targetStamp}} : undefined);
        signal.throwIfAborted(); this.lifetime.throwIfAborted();
        if (additions.some(id => recoveredIds.has(id) || id === currentId) && !recoveryCurrent()) {
          // Native may have committed before withdrawal. Do not claim rollback,
          // rewrite the registry, or issue a second pins request.
          return {kind: 'failed', added: 0, remaining: unconfirmed, reason: 'unconfirmed'};
        }
        this.registry.shareTabs(sessionId, additions);
        this.changed();
        return {kind: remaining ? 'partial' : 'shared', added: additions.length, remaining,
          ...remaining ? {reason: 'limit' as const} : {}, beforeSourceRevision,
          afterSourceRevision: this.registry.sourceRevision(sessionId)};
      });
    } catch {
      // A lost pins receipt does not prove rollback, nor a failed input stop.
      // Consume this automatic attempt; explicit user inspection is the recovery.
      return unconfirmed ? {kind: 'failed', added: 0, remaining: unconfirmed, reason: 'unconfirmed'}
        : {kind: 'skipped', added: 0, remaining: 0};
    }
  }
  newConversation(sessionId: string, key: string, signal: AbortSignal): Promise<NativeSurfaceState> {
    const existing = this.newIntents.get(key);
    if (existing) return existing;
    const work = (async () => {
      await this.selected(sessionId, key, signal);
      await this.serialized(async () => {
        signal.throwIfAborted(); this.lifetime.throwIfAborted();
        const selected = this.selection;
        if (selected?.key !== key || selected.sessionId !== sessionId || !this.factory || this.pendingRebind) {
          throw new NativeChannelError('stale-document');
        }
        const record = this.records.get(selected.tabId);
        if (!record) throw new NativeChannelError('stale-document');
        this.claimConversation(selected.tabId, sessionId);
        // Freeze native facts before awaiting creation: B -> C -> B invalidates this intent too.
        const facts = { tabId: selected.tabId, expectedSessionId: sessionId, catalogRevision: this.catalogRevision,
          document: record.documentId === null ? null : this.tab(record) as BrowserDocument };
        const next = await this.factory.createSession();
        if (!/^[A-Za-z0-9_-]{1,160}$/.test(next) || next === sessionId) throw new NativeChannelError('protocol-error');
        signal.throwIfAborted(); this.lifetime.throwIfAborted();
        this.pendingRebind = { ...facts, sessionId: next };
        try { await this.bridge.rebind(this.pendingRebind, signal); }
        catch (error) {
          // A transport failure cannot tell us whether native committed. Never retry the CAS or mint another CID.
          const catalog = await this.bridge.catalog(signal);
          this.reconcileRebind(catalog.tabs);
          if (this.registry.sessionForTab(facts.tabId) !== next) throw error;
          return;
        }
        const catalog = await this.bridge.catalog(signal);
        this.reconcileRebind(catalog.tabs);
      });
      // Avoid recursively entering the mutation queue; return the actual current tab, not the requested target.
      return this.state(signal, false);
    })();
    this.newIntents.set(key, work);
    void work.finally(() => { if (this.newIntents.get(key) === work) this.newIntents.delete(key); }).catch(() => {});
    return work;
  }
  async authorize(sessionId: string, signal: AbortSignal,
    options?: PinUpdateOptions & { readonly sourceRevision: number }): Promise<number> {
    await this.refresh(signal);
    return this.serialized(async () => {
      if (options && this.registry.sourceRevision(sessionId) !== options.sourceRevision ||
          options?.observation && this.unconfirmedPins.has(sessionId)) throw new NativeChannelError('stale-document');
      const result = await this.pins(sessionId, this.registry.sharedTabs(sessionId).map(tab => tab.tabId), signal, options);
      if (result.revision === null || !result.intentApplied) throw new NativeChannelError('protocol-error');
      // Maintenance/preflight cannot acknowledge the separate manual denial.
      if (!this.quoteSharingSupported) this.unconfirmedPins.delete(sessionId);
      return result.revision;
    });
  }
  /** Verify the original complete grant without refresh/ensure or renewing pins. */
  async verifyReadGrant(sessionId: string, original: {readonly sourceRevision: number; readonly sharingVersion: number;
    readonly tabIds: readonly string[]; readonly documents: readonly BrowserDocument[]; readonly revision: number}, signal: AbortSignal): Promise<void> {
    return this.serialized(async () => {
      const current = () => {
        signal.throwIfAborted(); this.lifetime.throwIfAborted();
        if (this.registry.sourceRevision(sessionId) !== original.sourceRevision || this.sharingVersion !== original.sharingVersion
          || this.unconfirmedPins.has(sessionId) || this.pendingRebind) throw new NativeChannelError('stale-document');
      };
      current();
      const result = await this.bridge.pins(sessionId, original.tabIds, original.documents, signal, {expectedRevision: original.revision});
      const revision = result.revision;
      current();
      if (revision !== original.revision || !result.intentApplied) throw new NativeChannelError('stale-document');
    });
  }
  async openHistory(sessionId: string, key: string, signal: AbortSignal, expected?: { sessionId: string; version: number },
    fromSharedOffer = false): Promise<void> {
    await this.refresh(signal, true);
    const selected = this.selection;
    if (!selected || selected.key !== key || !this.factory) throw new NativeChannelError('stale-document');
    if (selected.sessionId === sessionId) return;
    const record = this.records.get(selected.tabId);
    if (!record) throw new NativeChannelError('stale-document');
    if (expected && (selected.sessionId !== expected.sessionId || this.version !== expected.version)) throw new NativeChannelError('stale-document');
    const checkOffer = () => {
      if (fromSharedOffer && this.offeredConversation(this.records.get(selected.tabId), selected.sessionId) !== sessionId)
        throw new NativeChannelError('stale-document');
    };
    checkOffer();
    // Freeze before lookup, without blocking native state refresh during a cold load.
    const change: NativeConversationChange = { tabId: selected.tabId, expectedSessionId: selected.sessionId,
      sessionId, catalogRevision: this.catalogRevision,
      document: record.documentId === null ? null : this.tab(record) as BrowserDocument };
    await this.factory.verifySession(sessionId); signal.throwIfAborted(); this.lifetime.throwIfAborted();
    await this.refresh(signal, true);
    await this.serialized(async () => {
      if (this.selection?.key !== key || this.catalogRevision !== change.catalogRevision || this.pendingRebind) throw new NativeChannelError('stale-document');
      checkOffer();
      this.pendingRebind = { ...change, history: true };
      try { await this.bridge.openSession(change, signal); }
      catch (error) {
        // A lost receipt must not open another tab or repeat a committed move.
        const catalog = await this.bridge.catalog(signal); this.reconcileRebind(catalog.tabs);
        if (this.registry.sessionForTab(change.tabId) !== sessionId) throw error;
        return;
      }
      this.reconcileRebind((await this.bridge.catalog(signal)).tabs);
      this.changed();
    });
  }
  /** Inline editing continues the user's browser conversation on a DSH fork.
   * Native moves ownership and sharing together; no old operation grant moves. */
  async openBranch(sessionId: string, key: string, signal: AbortSignal, expected: {sessionId: string; version: number}): Promise<NativeSurfaceState> {
    if (!this.bridge.openBranch) throw new NativeChannelError('unavailable');
    await this.refresh(signal,true);
    let anchor: {tabId: string; selectionStamp: string | undefined; navigationStamp: string; documentId: string | null; url: string} | undefined;
    await this.serialized(async()=>{
      const selected=this.selection,record=selected&&this.records.get(selected.tabId);
      if (!selected || !record || !this.factory || selected.key!==key || selected.sessionId!==expected.sessionId
        || this.version!==expected.version || this.pendingRebind || this.unconfirmedPins.has(selected.sessionId)
        || !record.navigationStamp) throw new NativeChannelError('stale-document');
      anchor={tabId:selected.tabId,selectionStamp:selected.selectionStamp,navigationStamp:record.navigationStamp,documentId:record.documentId,url:record.url};
      await this.factory.verifySession(sessionId);signal.throwIfAborted();this.lifetime.throwIfAborted();
      const change:NativeConversationChange={tabId:selected.tabId,expectedSessionId:selected.sessionId,sessionId,catalogRevision:this.catalogRevision,
        document:record.documentId===null?null:this.tab(record) as BrowserDocument};
      const owned=[...this.records.values()].filter(tab=>tab.bindingSessionId===selected.sessionId).map(tab=>tab.tabId);
      const shared=this.registry.sharedTabs(selected.sessionId).map(tab=>tab.tabId);
      this.pendingRebind={...change,history:true,branch:{owned,shared}};
      try {await this.bridge.openBranch!(change,signal);}
      catch(error){this.reconcileRebind((await this.bridge.catalog(signal)).tabs);
        if(this.registry.sessionForTab(change.tabId)!==sessionId)throw error;
        return;}
      this.reconcileRebind((await this.bridge.catalog(signal)).tabs);
    });
    const state=await this.state(signal,true),current=anchor&&this.records.get(anchor.tabId);
    if(!anchor||state.activeTabId!==anchor.tabId||state.sessionId!==sessionId
      ||this.selection?.selectionStamp!==anchor.selectionStamp||current?.navigationStamp!==anchor.navigationStamp
      ||current?.documentId!==anchor.documentId||current.url!==anchor.url)
      throw new NativeChannelError('stale-document');
    return state;
  }
  async openLink(sessionId: string, url: string, key: string, signal: AbortSignal): Promise<void> {
    const target = normalizeBrowserLink(url);
    if (target === undefined) throw new NativeChannelError('protocol-error');
    await this.selected(sessionId, key, signal);
    if (!this.factory) throw new NativeChannelError('unavailable');
    await this.factory.verifySession(sessionId); signal.throwIfAborted();
    const source = await this.selected(sessionId, key, signal);
    signal.throwIfAborted();
    // Native independently checks the actual active tab and its binding. A
    // missing/late acknowledgement is never retried: it may already have opened.
    await this.bridge.openLink(sessionId, source.tabId, target, signal);
    this.changed();
  }
  capture(sessionId: string, bridge: BrowserReadBridge, signal: AbortSignal) { return this.registry.capture(sessionId, bridge, signal); }
  messagePage(tabId: string, sessionId: string) {
    const record = this.records.get(tabId);
    return { tabId, shared: this.registry.isShared(sessionId, tabId), readable: record?.documentId !== null && record !== undefined };
  }
}
