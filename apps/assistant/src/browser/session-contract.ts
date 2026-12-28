import type { BrowserDocument } from './context.ts';
import type { BrowserCaptureDocument } from './capture.ts';
import type { NativeConversationView } from './conversation-view.ts';

/** Frozen user gesture: selected chat destination and current page observation.
 * Neither field grants page reads or browser input. */
export interface BrowserViewGesture { readonly viewStamp: string; readonly currentSourceKey: string; }

/** Private native transport version. Never an alternate DSH protocol. */
export const NATIVE_SESSION_CHANNEL_VERSION = 2 as const;
export const NATIVE_CREATED_TAB_SHARING_VERSION = 1 as const;
export const NATIVE_SHARED_DIRECTORY_VERSION = 1 as const;

export type TabCreationKind = 'existing' | 'independent' | 'user-link' | 'assistant-task' | 'script' | 'unknown' | 'pending' | 'history';

export interface NativeTabRecord {
  /** Private document/entry epoch, never a reading grant. */
  readonly navigationStamp?: string;
  readonly faviconDataUrl?: string;
  /** Chromium DevTools target identity used to bind the shared Playwright page. */
  readonly targetId?: string;
  readonly tabId: string;
  readonly url: string;
  readonly title: string;
  /** Null for blank, internal, error, PDF or otherwise unsupported documents. */
  readonly documentId: string | null;
  readonly captureDocument?: BrowserCaptureDocument;
  readonly creation: {
    readonly kind: TabCreationKind;
    readonly userInitiated: boolean | null;
    readonly sourceTabId?: string;
    /** Source conversation captured at creation. */
    readonly sourceSessionId?: string;
    /** Immutable Native task attribution, not a page-read or input grant. */
    readonly sourceRequestId?: string;
    /** Exact Native creator; absent for legacy CU and non-navigation tabs. */
    readonly sourceKind?: 'browser-navigation' | 'browser-workspace';
  };
  /** Native storage is a replica of product writes, not permission to read. */
  readonly bindingSessionId: string | null;
  readonly sharedSessionIds: readonly string[];
  /** Unspent Native creation intent for this exact window/context lifetime.
   * Metadata alone is not a grant; only a confirmed pins commit shares it. */
  readonly createdSharingSessionId?: string;
}

export interface SharedPlaywrightTarget {
  readonly tabId: string;
  readonly documentId: string;
  readonly url: string;
  readonly targetId: string;
}

export interface NativeCatalogPage {
  /** Present only with the negotiated window conversation lifecycle. */
  readonly conversationSessionId?: string | null;
  readonly selectionStamp?: string;
  readonly captureMultiSupported?: boolean;
  readonly captureSupported?: boolean;
  readonly pendingSelectionIds?: readonly string[];
  readonly selectionSupported?: boolean;
  readonly revision: number;
  readonly activeTabId: string | null;
  readonly tabs: readonly NativeTabRecord[];
  readonly nextCursor: number | null;
}

export interface BrowserTabView {
  readonly faviconDataUrl?: string;
  readonly captureDocument?: BrowserCaptureDocument;
  readonly tabId: string;
  readonly url: string;
  readonly title: string;
  readonly document: BrowserDocument | null;
  readonly shared: boolean;
}

export interface NativeSurfaceState {
  readonly sharedDirectoryVersion?: 1;
  readonly sharedDirectoryLimit?: 32;
  readonly conversationLifecycleVersion?: 1;
  /** References belong to this Native-selected chat; source identity below is unchanged. */
  readonly materialView?: NativeConversationView;
  /** Frozen-source selection metadata only, not page sharing or CU consent. */
  readonly currentSourceKey?: string | null;
  readonly canUseWorkspace?: boolean;
  readonly canUseCurrentSource?: boolean;
  readonly canPreviewWorkspace?: boolean;
  readonly canReadLinkedSources?: boolean;
  /** The sole other conversation that explicitly shares this unused tab. */
  readonly sharedConversationOffer?: string;
  readonly canCaptureMultipleRegions?: boolean;
  readonly captureDocument?: BrowserCaptureDocument | null;
  readonly canCaptureRegion?: boolean;
  readonly pendingSelectionIds?: readonly string[];
  readonly canCaptureSelection?: boolean;
  readonly version: number;
  readonly selectionKey: string | null;
  readonly activeTabId: string | null;
  readonly sessionId: string | null;
  readonly status: 'readable' | 'not-shared' | 'unsupported';
  /** Sharing of the active tab in this conversation, not a global switch. */
  readonly enabled: boolean;
  readonly document: BrowserDocument | null;
  readonly tabs: readonly BrowserTabView[];
  readonly sharedTabs: readonly BrowserTabView[];
}

export interface BrowserSessionFactory {
  /** Trusted product-generated candidate only; never a general UI override. */
  createSession(candidateId?: string): Promise<string>;
  /** Propagate lookup failures; never disguise missing history as a new chat. */
  verifySession(sessionId: string): Promise<void>;
}

/** Creation metadata only: neither a readable document nor an operation grant. */
export interface TaskCreatedPage {
  readonly sourceId: string;
  readonly title: string;
  /** Credentials, query and fragment are omitted; not a complete navigation URL. */
  readonly displayUrl: string;
}

/** Compare-and-swap against native facts captured before official creation. */
export interface NativeConversationChange {
  readonly tabId: string;
  readonly expectedSessionId: string;
  readonly sessionId: string;
  readonly catalogRevision: number;
  readonly document: BrowserDocument | null;
}

/** Internal product result. Sharing selection never constitutes an input grant. */
export interface TaskTabSharingResult {
  readonly kind: 'shared' | 'skipped' | 'partial' | 'failed';
  readonly added: number;
  readonly remaining: number;
  readonly reason?: 'limit' | 'unconfirmed';
}

/** Trusted Host fact, appended directly to the official session, never its Inbox. */
export interface TaskTabSharingFact {
  readonly kind: 'aegis-browser-task-sharing';
  readonly turn: number;
  readonly requestId: string;
  readonly status: 'partial' | 'failed';
  readonly reason: 'limit' | 'unconfirmed';
  readonly added: number;
  readonly remaining: number;
}

export function readTaskTabSharingFact(value: unknown): TaskTabSharingFact | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const row = value as Record<string, unknown>;
  if (Object.keys(row).length !== 7 || !['kind', 'turn', 'requestId', 'status', 'reason', 'added', 'remaining'].every(key => Object.hasOwn(row, key))
    || row.kind !== 'aegis-browser-task-sharing' || !Number.isSafeInteger(row.turn) || Number(row.turn) < 1
    || typeof row.requestId !== 'string' || !row.requestId.length || row.requestId.length > 256 || /[\u0000-\u001f]/.test(row.requestId)
    || !Number.isSafeInteger(row.added) || Number(row.added) < 0 || Number(row.added) > 10
    || !Number.isSafeInteger(row.remaining) || Number(row.remaining) < 1
    || !(row.status === 'partial' && row.reason === 'limit' || row.status === 'failed' && row.reason === 'unconfirmed' && row.added === 0)) return;
  return row as unknown as TaskTabSharingFact;
}

export function taskTabSharingNotice(fact: TaskTabSharingFact): string {
  return fact.reason === 'limit' ? '已达共享上限，部分新标签页未共享。' : '新标签页自动共享未能确认，可通过＋检查。';
}
