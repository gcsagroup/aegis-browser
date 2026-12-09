/** Product context state only. Chat, runs and journals remain owned by DSH. */
export const BROWSER_BRIDGE_VERSION = 1 as const;
export const MAX_SHARED_TABS = 10;
/** Metadata membership only; Native must explicitly advertise this capacity. */
export const MAX_SHARED_DIRECTORY_TABS = 32;

export interface BrowserScope {
  readonly profileId: string;
  readonly windowId: string;
}

/** Native document identity changes on navigation, even when the URL repeats. */
export interface BrowserDocument extends BrowserScope {
  readonly tabId: string;
  readonly documentId: string;
  readonly url: string;
  readonly title: string;
}

/** A live tab exists before it has a readable HTTP document. */
export interface BrowserTabRecord extends BrowserScope {
  readonly tabId: string;
  readonly documentId: string | null;
  readonly url: string;
  readonly title: string;
}

export interface BrowserReadRequest extends BrowserDocument {
  readonly version: typeof BROWSER_BRIDGE_VERSION;
  readonly sessionId: string;
}

export interface BrowserPageSnapshot extends BrowserReadRequest {
  readonly capturedAt: string;
  readonly text: string;
  /** A paragraph excerpt contained in text; empty means no semantic preview. */
  readonly preview?: string;
  readonly truncated: boolean;
}

/** The native implementation must validate the current document and read grant. */
export interface BrowserReadBridge {
  readPage(request: BrowserReadRequest, signal: AbortSignal): Promise<unknown>;
}

/** Opaque restoration correlation comes from the browser, never a URL lookup. */
export interface TabRestoreBinding extends BrowserScope {
  readonly version: typeof BROWSER_BRIDGE_VERSION;
  readonly sessionId: string;
  readonly sharedSessionIds: readonly string[];
}

export class BrowserContextError extends Error {
  readonly code: 'scope' | 'document' | 'source-changed' | 'limit' | 'bridge-response';

  constructor(code: BrowserContextError['code'], message: string) {
    super(message);
    this.name = 'BrowserContextError';
    this.code = code;
  }
}

function requireId(value: string): void {
  if (typeof value !== 'string' || value.length === 0 || value.length > 256) {
    throw new BrowserContextError('document', 'Invalid browser or session identity');
  }
}

function documentCopy(value: BrowserTabRecord): BrowserTabRecord {
  requireId(value.profileId);
  requireId(value.windowId);
  requireId(value.tabId);
  if (value.documentId !== null) requireId(value.documentId);
  if (typeof value.title !== 'string' || typeof value.url !== 'string') {
    throw new BrowserContextError('document', 'Invalid document metadata');
  }
  // Retain only the declared native fields; input objects cannot smuggle payloads.
  return Object.freeze({
    profileId: value.profileId, windowId: value.windowId, tabId: value.tabId,
    documentId: value.documentId, url: value.url, title: value.title,
  });
}

function isReadable(document: BrowserTabRecord): document is BrowserDocument {
  try { const url = new URL(document.url); return document.documentId !== null && ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password; }
  catch { return false; }
}

function sameDocument(a: BrowserTabRecord, b: BrowserTabRecord): boolean {
  return a.profileId === b.profileId && a.windowId === b.windowId
    && a.tabId === b.tabId && a.documentId === b.documentId && a.url === b.url;
}

/** Stop awaiting a revoked read even if a bridge ignores its cancellation signal. */
function readWithAbort(bridge: BrowserReadBridge, request: BrowserReadRequest, signal: AbortSignal): Promise<unknown> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const finish = (settle: () => void) => {
      signal.removeEventListener('abort', aborted);
      settle();
    };
    const aborted = () => finish(() => reject(signal.reason));
    signal.addEventListener('abort', aborted, { once: true });
    try {
      signal.throwIfAborted();
      bridge.readPage(request, signal).then(
        value => finish(() => resolve(value)),
        error => finish(() => reject(error)),
      );
    } catch (error) {
      finish(() => reject(error));
    }
  });
}

/** One normal browser window. This collection expresses selection, not permission. */
export class BrowserContextRegistry {
  readonly scope: Readonly<BrowserScope>;
  private readonly tabs = new Map<string, BrowserTabRecord>();
  private readonly bindings = new Map<string, string>();
  // The symbol belongs to a current local membership. Removing the member
  // drops it; a later re-add is a different projection even before Native ACK.
  private readonly sharing = new Map<string, Map<string, symbol>>();
  private readonly revisions = new Map<string, number>();
  /** Only page-input preparation, never DSH's model/run cancellation state. */
  private readonly reads = new Map<string, Map<AbortController,
    {readonly document: BrowserDocument; readonly identity: symbol} | undefined>>();

  private changed(sessionId: string): void {
    this.revisions.set(sessionId, (this.revisions.get(sessionId) ?? 0) + 1);
    for (const [read, reference] of this.reads.get(sessionId) ?? []) {
      if (!reference || this.referenceIdentity(sessionId, reference.document) !== reference.identity)
        read.abort(new BrowserContextError('source-changed', 'Shared pages changed while preparing the message; retry'));
    }
  }

  constructor(scope: BrowserScope, readonly maxSharedTabs = MAX_SHARED_TABS) {
    if (maxSharedTabs !== MAX_SHARED_TABS && maxSharedTabs !== MAX_SHARED_DIRECTORY_TABS)
      throw new BrowserContextError('limit', 'Unsupported shared directory capacity');
    requireId(scope.profileId);
    requireId(scope.windowId);
    this.scope = Object.freeze({ profileId: scope.profileId, windowId: scope.windowId });
  }

  private checkedDocument(value: BrowserTabRecord): BrowserTabRecord {
    const document = documentCopy(value);
    if (document.profileId !== this.scope.profileId || document.windowId !== this.scope.windowId) {
      throw new BrowserContextError('scope', 'Document belongs to another browser scope');
    }
    return document;
  }

  private checkLimit(sessionId: string, tabIds: ReadonlySet<string>): void {
    const selected = new Set(this.sharing.get(sessionId)?.keys());
    for (const tabId of tabIds) selected.add(tabId);
    if (selected.size > this.maxSharedTabs) {
      throw new BrowserContextError('limit', `At most ${this.maxSharedTabs} shared tabs`);
    }
  }

  /** sessionId must already exist in official DSH; this service never creates one. */
  attachTab(value: BrowserTabRecord, sessionId: string, shareCurrent = true): void {
    requireId(sessionId);
    const document = this.checkedDocument(value);
    if (this.bindings.has(document.tabId)) {
      throw new BrowserContextError('document', 'Tab already attached; use navigation');
    }
    if (shareCurrent) this.checkLimit(sessionId, new Set([document.tabId]));
    this.tabs.set(document.tabId, document);
    this.bindings.set(document.tabId, sessionId);
    if (shareCurrent) this.shareTabs(sessionId, [document.tabId]);
  }

  /** Native catalog identity exists independently from a lazily created chat. */
  trackTab(value: BrowserTabRecord): void {
    if (this.tabs.has(value.tabId)) this.navigateTab(value);
    else this.tabs.set(value.tabId, this.checkedDocument(value));
  }

  /** Native opener information determines continuity. A top-level + has no opener. */
  linkedSession(openerTabId: string | undefined): string | undefined {
    if (openerTabId === undefined) return undefined;
    const sessionId = this.bindings.get(openerTabId);
    return sessionId;
  }

  sessionForTab(tabId: string): string | undefined {
    return this.bindings.get(tabId);
  }

  /** Commit a confirmed native move; retain other conversations' manual shares. */
  rebindTab(tabId: string, expectedSessionId: string, sessionId: string, shareCurrent = true): void {
    requireId(sessionId);
    if (!this.tabs.has(tabId) || this.bindings.get(tabId) !== expectedSessionId || sessionId === expectedSessionId
      || shareCurrent && ([...this.bindings.values()].includes(sessionId) || this.sharedTabs(sessionId).length)) {
      throw new BrowserContextError('document', 'Conversation move no longer matches');
    }
    this.bindings.set(tabId, sessionId);
    const removed = this.sharing.get(expectedSessionId)?.delete(tabId);
    if (shareCurrent) this.sharing.set(sessionId, new Map([[tabId, Symbol()]]));
    if (removed) this.changed(expectedSessionId);
    this.changed(sessionId);
  }

  /** Manual +/@ adds context without merging or rebinding either conversation. */
  shareTabs(sessionId: string, tabIds: readonly string[]): void {
    requireId(sessionId);
    const selected = new Set(tabIds);
    for (const tabId of selected) {
      if (!this.tabs.has(tabId)) throw new BrowserContextError('document', 'Unknown live tab');
    }
    this.checkLimit(sessionId, selected);
    const result = this.sharing.get(sessionId) ?? new Map<string, symbol>();
    this.sharing.set(sessionId, result);
    for (const tabId of selected) {
      if (!result.has(tabId)) { result.set(tabId, Symbol()); this.changed(sessionId); }
    }
    this.sharing.set(sessionId, result);
  }

  unshareTab(sessionId: string, tabId: string): void {
    if (this.sharing.get(sessionId)?.delete(tabId)) this.changed(sessionId);
  }

  /** Updates future reads. It neither sends a message nor cancels an existing turn. */
  navigateTab(value: BrowserTabRecord): void {
    const document = this.checkedDocument(value);
    if (!this.tabs.has(document.tabId)) throw new BrowserContextError('document', 'Unknown live tab');
    const prior = this.tabs.get(document.tabId)!;
    this.tabs.set(document.tabId, document);
    if (sameDocument(prior, document)) return; // A title update is not a permission change.
    for (const [sessionId, tabs] of this.sharing) {
      if (tabs.has(document.tabId)) this.changed(sessionId);
    }
  }

  sharedPages(sessionId: string): readonly BrowserDocument[] {
    return Object.freeze(this.sharedTabs(sessionId).filter(isReadable));
  }

  liveTabs(): readonly BrowserTabRecord[] { return Object.freeze([...this.tabs.values()]); }
  sharedTabs(sessionId: string): readonly BrowserTabRecord[] {
    return Object.freeze([...this.sharing.get(sessionId)?.keys() ?? []].flatMap(id => this.tabs.get(id) ? [this.tabs.get(id)!] : []));
  }
  isShared(sessionId: string, tabId: string): boolean { return this.sharing.get(sessionId)?.has(tabId) ?? false; }
  /** Read-only identity lookup; never creates a membership or renews a read. */
  referenceIdentity(sessionId: string, document: BrowserDocument): symbol | undefined {
    const current = this.tabs.get(document.tabId);
    return current && sameDocument(current, document) ? this.sharing.get(sessionId)?.get(document.tabId) : undefined;
  }
  cancelPreparation(sessionId: string, changedReferenceTabs?: readonly string[]): void {
    this.changed(sessionId);
    for (const [read, reference] of this.reads.get(sessionId) ?? [])
      if (reference && (changedReferenceTabs === undefined || changedReferenceTabs.includes(reference.document.tabId)))
        read.abort(new BrowserContextError('source-changed', 'Shared pages changed while preparing the message; retry'));
  }
  sourceRevision(sessionId: string): number { return this.revisions.get(sessionId) ?? 0; }
  replaceSharedTabs(sessionId: string, tabIds: readonly string[]): void {
    requireId(sessionId);
    const selected = new Set(tabIds);
    if (selected.size > this.maxSharedTabs) throw new BrowserContextError('limit', 'Shared tab limit exceeded');
    for (const id of selected) if (!this.tabs.has(id)) throw new BrowserContextError('document', 'Unknown live tab');
    const prior = this.sharing.get(sessionId) ?? new Map<string, symbol>();
    if (prior.size === selected.size && [...prior.keys()].every(id => selected.has(id))) return;
    this.sharing.set(sessionId, new Map([...selected].map(id => [id, prior.get(id) ?? Symbol()]))); this.changed(sessionId);
  }

  /** Native restore storage owns this returned metadata; this class keeps no closed-tab list. */
  closeTab(tabId: string): TabRestoreBinding | undefined {
    const sessionId = this.bindings.get(tabId);
    const sharedSessionIds = [...this.sharing].flatMap(([id, tabs]) => tabs.has(tabId) ? [id] : []);
    this.tabs.delete(tabId);
    this.bindings.delete(tabId);
    for (const [id, tabs] of this.sharing) {
      if (tabs.delete(tabId)) this.changed(id);
    }
    if (sessionId === undefined) return undefined;
    return Object.freeze({ ...this.scope, version: BROWSER_BRIDGE_VERSION,
      sessionId, sharedSessionIds: Object.freeze(sharedSessionIds) });
  }

  /** Caller first checks the recorded session still exists in DSH. No URL heuristic. */
  restoreTab(value: BrowserTabRecord, binding: TabRestoreBinding): void {
    this.checkedDocument(value);
    if (binding.version !== BROWSER_BRIDGE_VERSION
      || binding.profileId !== this.scope.profileId || binding.windowId !== this.scope.windowId) {
      throw new BrowserContextError('scope', 'Restore binding belongs to another browser scope');
    }
    requireId(binding.sessionId);
    for (const id of binding.sharedSessionIds) {
      requireId(id);
      this.checkLimit(id, new Set([value.tabId]));
    }
    this.attachTab(value, binding.sessionId, false);
    for (const id of binding.sharedSessionIds) this.shareTabs(id, [value.tabId]);
  }

  /** Capture one immutable turn input. Every asynchronous result is rechecked. */
  async capture(sessionId: string, bridge: BrowserReadBridge, signal: AbortSignal,
    target?: { readonly tabId: string; readonly documentId: string }): Promise<readonly BrowserPageSnapshot[]> {
    return this.captureShared(sessionId, bridge, signal, target);
  }

  /** Explicit v3 reference path. Legacy/scope-wide capture retains its checks. */
  async captureReference(sessionId: string, bridge: BrowserReadBridge, signal: AbortSignal,
    reference: {readonly document: BrowserDocument; readonly identity: symbol}): Promise<readonly BrowserPageSnapshot[]> {
    if (typeof reference.identity !== 'symbol' || this.referenceIdentity(sessionId, reference.document) !== reference.identity)
      throw new BrowserContextError('source-changed', 'The shared reference was withdrawn');
    return this.captureShared(sessionId, bridge, signal, reference.document, reference);
  }

  private async captureShared(sessionId: string, bridge: BrowserReadBridge, signal: AbortSignal,
    target?: { readonly tabId: string; readonly documentId: string },
    reference?: {readonly document: BrowserDocument; readonly identity: symbol}): Promise<readonly BrowserPageSnapshot[]> {
    requireId(sessionId);
    signal.throwIfAborted();
    const allowed = this.sharedPages(sessionId);
    const selected = target ? allowed.filter(page => page.tabId === target.tabId && page.documentId === target.documentId) : allowed;
    if (target && selected.length !== 1) throw new BrowserContextError('document', 'Requested document is not shared');
    const revision = this.revisions.get(sessionId);
    const controller = new AbortController();
    const readSignal = AbortSignal.any([signal, controller.signal]);
    const reads = this.reads.get(sessionId) ?? new Map<AbortController,
      {readonly document: BrowserDocument; readonly identity: symbol} | undefined>();
    reads.set(controller, reference);
    this.reads.set(sessionId, reads);
    const captured: BrowserPageSnapshot[] = [];
    try {
      for (const page of selected) {
        // Selection changes abort this signal before another bridge call can start.
        readSignal.throwIfAborted();
        if (!isReadable(page)) throw new BrowserContextError('document', 'Page is outside HTTP(S) reading scope');
        const request = Object.freeze({ ...page, version: BROWSER_BRIDGE_VERSION, sessionId });
        const response = await readWithAbort(bridge, request, readSignal);
        readSignal.throwIfAborted();
        if (typeof response !== 'object' || response === null) {
          throw new BrowserContextError('bridge-response', 'Invalid page snapshot');
        }
        const result = response as Partial<BrowserPageSnapshot>;
        if (result.version !== BROWSER_BRIDGE_VERSION || result.sessionId !== sessionId
          || result.profileId !== page.profileId || result.windowId !== page.windowId
          || result.tabId !== page.tabId || result.documentId !== page.documentId
          || result.url !== page.url || typeof result.title !== 'string' || result.title.length > 512
          || typeof result.text !== 'string' || result.text.length > 200_000
          || result.preview !== undefined && (typeof result.preview !== 'string' || result.preview.length > 1200 || !result.text.includes(result.preview))
          || typeof result.truncated !== 'boolean'
          || typeof result.capturedAt !== 'string' || !Number.isFinite(Date.parse(result.capturedAt))) {
          throw new BrowserContextError('bridge-response', 'Snapshot identity or content is invalid');
        }
        captured.push(Object.freeze({ ...request, title: result.title, text: result.text, ...result.preview !== undefined ? {preview: result.preview} : {}, capturedAt: result.capturedAt, truncated: result.truncated }));
      }
      // Check the whole set after all reads: an earlier page may change while a later read waits.
      const current = this.sharedPages(sessionId);
      if (reference ? this.referenceIdentity(sessionId, reference.document) !== reference.identity
        : this.revisions.get(sessionId) !== revision || current.length !== allowed.length
          || allowed.some(page => !current.some(now => sameDocument(page, now)))) {
        throw new BrowserContextError('source-changed', 'Shared pages changed while preparing the message; retry');
      }
      return Object.freeze(captured);
    } finally {
      reads.delete(controller);
      if (reads.size === 0) this.reads.delete(sessionId);
    }
  }
}
