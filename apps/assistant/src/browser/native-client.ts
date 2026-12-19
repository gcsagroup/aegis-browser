import type { Readable, Writable } from 'node:stream';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { MAX_SHARED_TABS, MAX_SHARED_DIRECTORY_TABS, type BrowserDocument, type BrowserScope, type BrowserPageSnapshot, type BrowserReadRequest } from './context.ts';
import { NATIVE_PAGE_READ_VERSION, parseBrowserPageView, type BrowserPageQuery, type BrowserPageReadRequest, type BrowserPageReadResult, type BrowserPageView } from './page-read.ts';
import type { BrowserTurnContext } from './turn-context.ts';
import {BROWSER_PREPARATION_CODES, type BrowserPreparationFact, type BrowserPreparationObserver} from './preparation-diagnostics.ts';
import { browserPreparationCancelled, type BrowserExecutionOptions } from './actions.ts';
import type { BrowserContextPreparation, BrowserContextProvider, BrowserActionApprovalRequest, RetiredActionTarget } from '../host/browser-context.ts';
import { correctableSubmissionPreparation, DownloadNotApproved, NativeChannel, NativeChannelError } from './native-channel.ts';
import {NATIVE_CONVERSATION_VIEW_VERSION, conversationSessionIdentity, conversationViewStamp,
  parseConversationView, type NativeConversationView} from './conversation-view.ts';
import {BrowserContextError} from './context.ts';
import {NATIVE_WORKSPACE_VERSION, NATIVE_WORKSPACE_ACTIONS_VERSION, NATIVE_WORKSPACE_HOVER_VERSION, NATIVE_WORKSPACE_CLICK_TAB_CREATION_VERSION, NATIVE_WORKSPACE_CONTROL_VERSION, NATIVE_WORKSPACE_DOWNLOADS_VERSION, NATIVE_WORKSPACE_CURRENT_SOURCE_VERSION, validWorkspaceCurrentSourceSelector, parseWorkspaceControl, validWorkspaceQuery, parseWorkspaceList, parseWorkspaceReceipt, parseWorkspacePage, parseWorkspaceDialogs, parseWorkspaceAdoption,
  initialReadAlternative, parseWorkspaceActionRefusal, type WorkspaceQuery, type WorkspaceResult} from './workspace.ts';
import {NATIVE_WORKSPACE_PREVIEW_VERSION, validWorkspacePreviewQuery, parseWorkspacePreview,
  type WorkspacePreviewQuery, type WorkspacePreviewResult} from './workspace-preview.ts';
import { BrowserSessionService, type TaskTabSharingRecovery } from './session-service.ts';
import {NATIVE_CONVERSATION_LIFECYCLE_VERSION, windowConversationSource, type WindowConversationSurface} from './window-conversation.ts';
import type { BrowserViewGesture, BrowserSessionFactory, NativeCatalogPage, NativeSurfaceState, NativeTabRecord, NativeConversationChange, SharedPlaywrightTarget, TaskTabSharingResult } from './session-contract.ts';
import {NATIVE_CREATED_TAB_SHARING_VERSION, NATIVE_SHARED_DIRECTORY_VERSION} from './session-contract.ts';
import { normalizeBrowserLink } from './links.ts';
import {NativeBrowserNavigation, type NativeNavigationResult, type NativeConversationRequestOwner} from './native-navigation.ts';
import {browserNavigationDisplayUrl,type BrowserNavigationReceipt} from './navigation.ts';
import {parsePreparedBrowserTabsClose,parseBrowserTabsCloseReceipt,parseBrowserDownloadReceipt,type PreparedBrowserTabsClose,type BrowserTabCandidate} from './tab-commands.ts';
import { NATIVE_QUOTE_SHARING_VERSION, parseBrowserSelection, type BrowserSelection } from './selection.ts';
import { parseCaptureManifest, parseCaptureDocument, type BrowserRegionCapture, type BrowserCaptureManifest } from './capture.ts';
import { regionPicker, type NativeRegionPicker } from './region-picker.ts';
import {align,candidates,sample} from './visual-map.ts';
import {captureViewport,captureWorkspaceViewport,readCaptureBytes} from './native-screenshot.ts';
import {NATIVE_SCREENSHOT_VERSION,type BrowserScreenshotRequest,type BrowserViewportCapture} from './screenshot.ts';
import {NATIVE_WORKSPACE_SCREENSHOT_VERSION,workspaceScreenshotIdentity,type WorkspaceScreenshotRequest,type WorkspaceViewportCapture} from './workspace-screenshot.ts';
import { faviconDataUrl } from './favicon.ts';
import {createSourceDirectory, sourceDirectoryPage, SOURCE_DIRECTORY_PREVIEW_ITEMS, SOURCE_DIRECTORY_VERSION,
  type FrozenSourceDirectory, type BrowserSourceDirectoryPage} from './source-directory.ts';
import { IMAGE_INPUT_LIMITS } from '../images/policy.ts';
import { NATIVE_ACTION_VERSION, NATIVE_CREATED_TAB_READ_VERSION, NATIVE_CREATED_TAB_READY_READ_VERSION, NATIVE_UNOCCLUDED_FILL_VERSION, NATIVE_CONTAINER_SCROLL_VERSION, NATIVE_INITIAL_OBSERVATION_RECOVERY_VERSION, NATIVE_OFFSCREEN_LINK_HINTS_VERSION, NATIVE_ACTION_HISTORY_VERSION, NATIVE_CLICK_TAB_CREATION_VERSION, NATIVE_FORM_ACTION_VERSION, NATIVE_NAVIGATION_ACTION_VERSION, NATIVE_TAB_CREATION_VERSION, NATIVE_TAB_CLOSE_VERSION, NATIVE_TAB_ACTIVATION_VERSION, NATIVE_CREATED_TAB_ACTIVATION_VERSION, parseActionResult, type BrowserActionRequest, type BrowserActionResult, type BrowserActionInterruption } from './actions.ts';
import { parseActionPermission, parsePreparedSubmission, parseTabClosePreview, type ActionPermissionState, type ActionApprovalDecision, type SubmissionApprovalPreview, type SubmissionPreparation, type PreparedTabClose, type ApprovalPage } from './action-permission.ts';
import { NATIVE_RETIRED_NAVIGATION_READ_VERSION } from './actions.ts';
export type { NativeSurfaceState, BrowserSessionFactory } from './session-contract.ts';

const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const exact = (value: Record<string, unknown>, required: readonly string[], optional: readonly string[] = []) => required.every(key => Object.hasOwn(value, key))
  && Object.keys(value).every(key => required.includes(key) || optional.includes(key));
const identity = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 256 && !/[\u0000-\u001f]/.test(value);
const submissionCallId = (value: unknown): value is string => identity(value) && Buffer.byteLength(value, 'utf8') <= 128;
const validChallenge = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
const counter = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0;
const fail = () => new NativeChannelError('protocol-error');
const closeNeedsBackground = (request: BrowserActionRequest, error: unknown) =>
  request.query.operation === 'close-tab' && error instanceof NativeChannelError &&
  error.code === 'tab-close-requires-background';
interface WindowContext { readonly id: string; readonly scope: BrowserScope; readonly lifetime: AbortController; readonly service: BrowserSessionService;
  readonly sharedDirectoryLimit: number;
  readonly conversationLifecycleSupported: boolean;
  readonly quoteSharingSupported: boolean;
  readonly createdTabSharingSupported: boolean;
  readonly screenshotSupported: boolean;
  readonly pageReadSupported: boolean;
  readonly createdTabReadSupported: boolean;
  readonly createdTabReadyReadSupported: boolean;
  readonly retiredNavigationReadSupported: boolean;
  readonly unoccludedFillSupported: boolean;
  readonly containerScrollSupported: boolean;
  readonly linkedReadSupported: boolean;
  readonly linkedActionSupported: boolean;
  readonly actionsSupported: boolean;
  readonly enterSupported: boolean;
  readonly initialObservationRecoverySupported: boolean;
  readonly offscreenLinkHintsSupported: boolean;
  readonly navigationSupported: boolean;
  readonly browserNavigationVersion: 1 | 2 | 3 | undefined;
  readonly navigationSharingSupported: boolean;
  readonly branchSupported: boolean;
  readonly tabCommandsSupported: boolean;
  readonly historySupported: boolean;
  readonly createdTabClickSupported: boolean;
  readonly tabCreationSupported: boolean;
  readonly tabCloseSupported: boolean;
  readonly tabActivationSupported: boolean;
  readonly createdTabActivationSupported: boolean;
  readonly clickTabCreationSupported: boolean;
  readonly background: { running: boolean; dirty: boolean; ready:boolean } }
interface Surface { readonly id: string; readonly capability: string; readonly context: WindowContext; readonly lifetime: AbortController;
  readonly conversationViewSupported: boolean; readonly requestOwnerSupported: boolean; readonly workspaceSupported: boolean;
  readonly workspacePreviewSupported: boolean; readonly workspaceActionsSupported: boolean; readonly workspaceHoverSupported: boolean; readonly workspaceControlSupported: boolean;
  readonly workspaceClickTabCreationSupported: boolean;
  readonly workspaceCurrentSourceSupported: boolean; readonly workspaceDownloadsSupported: boolean; readonly workspaceScreenshotSupported: boolean;
  readonly referenceReadVersion: 0 | 1 | 2 | 3 }
export interface LinkedReadSelection {
  readonly windowId: string;
  readonly tabId: string;
  readonly documentId: string;
  readonly url: string;
  readonly targetStamp: string;
  readonly targetRevision: number;
}
export interface LinkedReadChoice extends LinkedReadSelection {
  readonly title: string;
}
interface LinkedReadSource {
  readonly catalogRevision?: number;
  readonly context: WindowContext;
  readonly document: BrowserDocument;
  readonly sourceRevision: number;
  readonly referenceIdentity?: symbol;
}
interface LinkedReadProof {
  readonly purpose?: 'conversation-reference';
  readonly originStamp: string;
  readonly requestId: string;
  readonly sessionId: string;
  readonly grants: readonly {
    readonly contextId: string;
    readonly tabId: string;
    readonly documentId: string;
    readonly url: string;
    readonly revision: number;
    readonly targetStamp: string;
  }[];
}
interface ActionNavigation {
  readonly sourceId: string; readonly kind: 'new-document' | 'same-document'; origin: 'action' | 'event' | 'browser';
  documents: readonly BrowserDocument[]; revision: number; phase: 'pending' | 'ready';
  observationTarget?: BrowserDocument;
  /** A browser RPC may continue only while the user's sharing/selection intent is unchanged. */
  browserIntent?: {readonly sharingVersion: number; readonly selectionStamp: string};
  ack: Promise<void>; acknowledge: () => void;
}
interface BrowserContinuationSource {
  readonly document: BrowserDocument; readonly documents: readonly BrowserDocument[];
  readonly permissionRevision: number; readonly sharingVersion: number; readonly selectionStamp: string;
}
type BrowserReadbackSource = Omit<BrowserContinuationSource, 'permissionRevision'> & {readonly grantRevision: number};
interface RetiredReadbackState {
  readonly lifetime: AbortController;
  stopped: boolean;
  used: boolean;
}
interface RetiredDocumentReadback extends RetiredReadbackState {
  readonly kind: 'document';
  readonly target: Exclude<RetiredActionTarget, {kind: 'creation-only'}>;
  readonly document: BrowserDocument;
}
interface RetiredCreationReadback extends RetiredReadbackState {
  readonly kind: 'creation-only';
  target?: Extract<RetiredActionTarget, {kind: 'creation-only'}>;
  ready?: Promise<void>;
}
type RetiredReadback = RetiredDocumentReadback | RetiredCreationReadback;
interface Binding { readonly purpose: 'source-bound'; readonly context: WindowContext | undefined; readonly tabId: string | undefined; readonly sessionId: string;
  readonly surfaceId?: string; readonly origin?: { readonly id: string; readonly signal: AbortSignal };
  readonly linkedReads: readonly LinkedReadSource[];
  readonly linkedProof?: LinkedReadProof;
  linkedReady: boolean;
  browserNavigation?: NativeBrowserNavigation;
  /** Formal request end is distinct from a source tab retiring its mutation lease. */
  browserInfoEnded?: boolean;
  /** This exact unopened navigation owns admission until its fresh pins settle. */
  firstActionNavigation?: symbol;
  readonly selectionOnly: boolean;
  readonly messagePage: BrowserTurnContext['messagePage']; readonly sourceRevision: number; grantRevision?: number; touched: number; active: number;
  readonly sharingVersion: number;
  readonly actionsEligible: boolean; actionAuthorization?: Promise<ActionPermissionState>; actionApprovalDeclined?: boolean;
  actionAuthorized?: boolean; permissionRevision?: number;
  actionOpened?: Promise<void>; actionEnding?: Promise<void>; actionEnded?: boolean; actionListening?: boolean;
  retiredReadback?: RetiredReadback;
  actionGrantAttempted?: boolean;
  /** Pre-approval recoveries may only refresh the exact same physical document. */
  initialObservationSource?: string;
  initialObservationRecoveries?: number;
  linkedAction?: { sourceId: string; ready: Promise<{ revision: number; permissionRevision: number }>; unavailable?: true };
  actionApproval?: AbortController;
  workspaceLifetime?: AbortController;
  approvedForeground?: BrowserDocument;
  documents?: readonly BrowserDocument[];
  createdTabs?: Map<string, string>;
  taskSharing?: Promise<TaskTabSharingResult>;
  verifiedCreatedReadDocuments?: Map<string, string>;
  createdDocumentResolution?: AbortController;
  navigation?: ActionNavigation }
interface ConversationBinding {
  readonly catalogRevisions?: readonly {readonly context: WindowContext; readonly revision: number}[];
  readonly sourceDirectory?: FrozenSourceDirectory;
  readonly purpose: 'conversation-view';
  readonly context: WindowContext;
  readonly surfaceId: string;
  readonly sessionId: string;
  readonly viewStamp: string;
  readonly currentSourceSelector?: import('./workspace.ts').WorkspaceCurrentSourceSelector;
  readonly originId: string;
  readonly linkedReads: readonly LinkedReadSource[];
  readonly linkedSelections: readonly LinkedReadSelection[];
  readonly linkedProof?: LinkedReadProof;
  readonly lease: NativeBrowserNavigation<NativeConversationRequestOwner>;
  /** At least one caller completed Native preparation, not DSH run state. */
  prepared: boolean;
  touched: number;
  active: number;
}
const sameDocument = (a: BrowserDocument, b: BrowserDocument) => a.profileId === b.profileId && a.windowId === b.windowId
  && a.tabId === b.tabId && a.documentId === b.documentId && a.url === b.url;
const sameDocuments = (a: readonly BrowserDocument[], b: readonly BrowserDocument[], except?: string) => a.length === b.length
  && a.every(before => b.some(after => before.tabId === after.tabId && (before.tabId === except || sameDocument(before, after))));
const samePhysicalDocument = (a: BrowserDocument, b: BrowserDocument) => a.profileId === b.profileId && a.windowId === b.windowId
  && a.tabId === b.tabId && a.documentId === b.documentId && new URL(a.url).origin === new URL(b.url).origin;
const MAX_INITIAL_OBSERVATION_RECOVERIES = 2;

function withLinkedReferences(local: BrowserTurnContext, binding: Binding): BrowserTurnContext {
  if (!binding.linkedReady) return local;
  // These are user-selected references, independent of local extraction.
  // Preparing a model must never prefetch remote text into the staged prompt.
  const localIds = new Set(local.sources.map(source => source.id));
  const linkedSources = binding.linkedReads.map(source => source.document)
    .filter(document => !localIds.has(document.tabId))
    .map(document => ({ id: document.tabId, documentId: document.documentId, url: document.url, title: document.title }));
  return linkedSources.length && local.sources.length + linkedSources.length <= MAX_SHARED_TABS ? { ...local, linkedSources } : local;
}

const navigationReady = (navigation: ActionNavigation, signal: AbortSignal): Promise<void> => {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const abort = () => { cleanup(); reject(signal.reason); };
    const cleanup = () => signal.removeEventListener('abort', abort);
    signal.addEventListener('abort', abort, { once: true });
    navigation.ack.then(() => { cleanup(); resolve(); });
  });
};

/** Native facts/capabilities plus the one product session service per window. */
export class NativeBrowserClient implements BrowserContextProvider {
  private readonly observer?: import('./workpage-observer.ts').WorkpageObserver;
  private readonly channel: NativeChannel;
  private readonly surfaces = new Map<string, Surface>();
  private readonly capabilities = new Map<string, string>();
  private readonly contexts = new Map<string, WindowContext>();
  private readonly closedContexts = new Set<string>();
  private readonly closedSurfaces = new Set<string>();
  private readonly bindings = new Map<string, Binding | ConversationBinding>();
  private readonly closedListeners = new Set<(surfaceId: string) => void>();
  private readonly actionInterruptions = new Set<(event: BrowserActionInterruption) => void>();
  private approvalResponder?: (originId: string, surfaceId: string, request: BrowserActionApprovalRequest & { approvalPage?: ApprovalPage }) => Promise<ActionApprovalDecision>;
  private factory: BrowserSessionFactory | undefined;
  private closed = false;
  private readonly onPreparationFact: BrowserPreparationObserver | undefined;
  constructor(options: { readonly input: Readable; readonly output: Writable; readonly onClose?: () => void; readonly timeoutMs?: number;
    readonly observer?: import('./workpage-observer.ts').WorkpageObserver;
    readonly onPreparationFact?: BrowserPreparationObserver }) {
    this.observer=options.observer;
    this.onPreparationFact = options.onPreparationFact;
    this.channel = new NativeChannel({ ...options, onRequest: (method, payload, signal) => this.open(method, payload, signal),
      onEvent: (method, payload) => this.event(method, payload), onClose: () => { this.revokeAll(); options.onClose?.(); } });
  }
  configureSessions(factory: BrowserSessionFactory): void {
    if (this.factory || typeof factory.createSession !== 'function' || typeof factory.verifySession !== 'function') throw fail();
    this.factory = factory;
    for (const context of this.contexts.values()) context.service.configure(factory);
  }
  private open(method: string, payload: unknown, signal: AbortSignal): { accepted: true } {
    signal.throwIfAborted();
    if (this.closed || method !== 'surface/open' || !object(payload) || !exact(payload, ['surfaceId', 'contextId', 'capability', 'scope'], ['pageReadSupported', 'pageReadVersion', 'linkedReadSupported', 'linkedActionSupported', 'actionsVersion', 'navigationVersion', 'branchVersion', 'tabCommandVersion', 'screenshotVersion', 'navigationSharingVersion', 'conversationViewVersion', 'requestOwnerVersion', 'workspaceVersion', 'workspacePreviewVersion', 'workspaceActionsVersion', 'workspaceHoverVersion', 'workspaceClickTabCreationVersion', 'workspaceScreenshotVersion', 'workspaceControlVersion', 'workspaceCurrentSourceVersion', 'workspaceDownloadsVersion', 'linkedViewReadVersion', 'conversationLifecycleVersion', 'quoteSharingVersion', 'createdTabSharingVersion', 'sharedDirectoryVersion', 'sharedDirectoryLimit'])
      || (payload.sharedDirectoryVersion !== undefined || payload.sharedDirectoryLimit !== undefined)
        && (payload.sharedDirectoryVersion !== NATIVE_SHARED_DIRECTORY_VERSION || payload.sharedDirectoryLimit !== MAX_SHARED_DIRECTORY_TABS)
      || payload.createdTabSharingVersion !== undefined && payload.createdTabSharingVersion !== NATIVE_CREATED_TAB_SHARING_VERSION
      || payload.quoteSharingVersion !== undefined && payload.quoteSharingVersion !== NATIVE_QUOTE_SHARING_VERSION
      || payload.conversationLifecycleVersion !== undefined && payload.conversationLifecycleVersion !== NATIVE_CONVERSATION_LIFECYCLE_VERSION
      || payload.workspaceDownloadsVersion !== undefined && (!counter(payload.workspaceDownloadsVersion) || payload.workspaceDownloadsVersion < 1)
      || payload.workspaceCurrentSourceVersion !== undefined && (!counter(payload.workspaceCurrentSourceVersion) || payload.workspaceCurrentSourceVersion < 1)
      || payload.workspaceActionsVersion !== undefined && (!counter(payload.workspaceActionsVersion) || payload.workspaceActionsVersion < 1)
      || payload.workspaceHoverVersion !== undefined && (!counter(payload.workspaceHoverVersion) || payload.workspaceHoverVersion < 1)
      || payload.workspaceClickTabCreationVersion !== undefined && (!counter(payload.workspaceClickTabCreationVersion) || payload.workspaceClickTabCreationVersion < 1)
      || payload.workspaceScreenshotVersion !== undefined && (!counter(payload.workspaceScreenshotVersion) || payload.workspaceScreenshotVersion < 1)
      || payload.workspaceControlVersion !== undefined && (!counter(payload.workspaceControlVersion) || payload.workspaceControlVersion < 1)
      || payload.workspacePreviewVersion !== undefined && (!counter(payload.workspacePreviewVersion) || payload.workspacePreviewVersion < 1)
      || payload.workspaceVersion !== undefined && (!counter(payload.workspaceVersion) || payload.workspaceVersion < 1)
      || payload.requestOwnerVersion !== undefined && (!counter(payload.requestOwnerVersion) || payload.requestOwnerVersion < 1)
      || payload.conversationViewVersion !== undefined && (!counter(payload.conversationViewVersion) || payload.conversationViewVersion < 1)
      || payload.navigationSharingVersion !== undefined && (!counter(payload.navigationSharingVersion) || payload.navigationSharingVersion < 1)
      || payload.screenshotVersion !== undefined && (!counter(payload.screenshotVersion) || payload.screenshotVersion < 1)
      || payload.tabCommandVersion !== undefined && (!counter(payload.tabCommandVersion) || payload.tabCommandVersion < 1)
      || payload.branchVersion !== undefined && (!counter(payload.branchVersion) || payload.branchVersion < 1)
      || payload.navigationVersion !== undefined && (!counter(payload.navigationVersion) || payload.navigationVersion < 1)
      || payload.actionsVersion !== undefined && (!counter(payload.actionsVersion) || payload.actionsVersion < 1)
      || payload.pageReadSupported !== undefined && typeof payload.pageReadSupported !== 'boolean'
      || payload.linkedReadSupported !== undefined && typeof payload.linkedReadSupported !== 'boolean'
      || payload.linkedActionSupported !== undefined && typeof payload.linkedActionSupported !== 'boolean'
      || payload.linkedViewReadVersion !== undefined && (!counter(payload.linkedViewReadVersion) || payload.linkedViewReadVersion < 1)
      || payload.pageReadVersion !== undefined && (!counter(payload.pageReadVersion) || payload.pageReadVersion < 1)
      || !identity(payload.surfaceId) || !identity(payload.contextId) || this.closedContexts.has(payload.contextId)
      || typeof payload.capability !== 'string' || !/^[a-f0-9]{64}$/.test(payload.capability)
      || !object(payload.scope) || !exact(payload.scope, ['profileId', 'windowId']) || !identity(payload.scope.profileId) || !identity(payload.scope.windowId)
      || this.surfaces.has(payload.surfaceId) || this.closedSurfaces.has(payload.surfaceId) || this.capabilities.has(payload.capability) || this.surfaces.size >= 64) throw fail();
    const browserNavigationVersion = payload.navigationVersion===1||payload.navigationVersion===2||payload.navigationVersion===3 ? payload.navigationVersion : undefined;
    const conversationLifecycleSupported = payload.conversationLifecycleVersion === NATIVE_CONVERSATION_LIFECYCLE_VERSION;
    const quoteSharingSupported = payload.quoteSharingVersion === NATIVE_QUOTE_SHARING_VERSION;
    const createdTabSharingSupported = payload.createdTabSharingVersion === NATIVE_CREATED_TAB_SHARING_VERSION;
    const sharedDirectoryLimit = payload.sharedDirectoryVersion === NATIVE_SHARED_DIRECTORY_VERSION ? MAX_SHARED_DIRECTORY_TABS : MAX_SHARED_TABS;
    if (sharedDirectoryLimit > MAX_SHARED_TABS && (!conversationLifecycleSupported || !createdTabSharingSupported
      || payload.linkedViewReadVersion !== 3 || payload.linkedReadSupported !== true || payload.pageReadSupported !== true
      || payload.pageReadVersion !== NATIVE_PAGE_READ_VERSION)) throw fail();
    if (createdTabSharingSupported && (!conversationLifecycleSupported || !quoteSharingSupported)) throw fail();
    if (conversationLifecycleSupported && (payload.conversationViewVersion !== 1 || payload.requestOwnerVersion !== 1
      || payload.workspaceCurrentSourceVersion !== 1 || payload.workspaceVersion !== 1 || browserNavigationVersion !== 3
      || (payload.workspaceActionsVersion !== 1 && payload.workspaceActionsVersion !== NATIVE_WORKSPACE_ACTIONS_VERSION)
      || payload.workspaceControlVersion !== NATIVE_WORKSPACE_CONTROL_VERSION)) throw fail();
    const navigationSharingSupported = payload.navigationSharingVersion === 1 && (browserNavigationVersion ?? 0) >= 2;
    const branchSupported = payload.branchVersion === 1;
    const tabCommandsSupported = payload.tabCommandVersion === 1 && (browserNavigationVersion??0)>=2;
    const pageReadSupported = payload.pageReadSupported === true && payload.pageReadVersion === NATIVE_PAGE_READ_VERSION;
    const screenshotSupported = pageReadSupported && payload.screenshotVersion === NATIVE_SCREENSHOT_VERSION;
    const linkedReadSupported = pageReadSupported && payload.linkedReadSupported === true;
    const containerScrollSupported = payload.actionsVersion === NATIVE_CONTAINER_SCROLL_VERSION;
    const unoccludedFillSupported = containerScrollSupported || payload.actionsVersion === NATIVE_UNOCCLUDED_FILL_VERSION;
    const retiredNavigationReadSupported = unoccludedFillSupported || payload.actionsVersion === NATIVE_RETIRED_NAVIGATION_READ_VERSION;
    const createdTabReadyReadSupported = retiredNavigationReadSupported || payload.actionsVersion === NATIVE_CREATED_TAB_READY_READ_VERSION;
    const createdTabReadSupported = createdTabReadyReadSupported || payload.actionsVersion === NATIVE_CREATED_TAB_READ_VERSION;
    const enterSupported = createdTabReadSupported || payload.actionsVersion === NATIVE_ACTION_VERSION;
    const initialObservationRecoverySupported = enterSupported || payload.actionsVersion === NATIVE_INITIAL_OBSERVATION_RECOVERY_VERSION;
    const offscreenLinkHintsSupported = initialObservationRecoverySupported || payload.actionsVersion === NATIVE_OFFSCREEN_LINK_HINTS_VERSION;
    const historySupported = offscreenLinkHintsSupported || payload.actionsVersion === NATIVE_ACTION_HISTORY_VERSION;
    const createdTabClickSupported = historySupported;
    const clickTabCreationSupported = historySupported || payload.actionsVersion === NATIVE_CLICK_TAB_CREATION_VERSION;
    const createdTabActivationSupported = clickTabCreationSupported || payload.actionsVersion === NATIVE_CREATED_TAB_ACTIVATION_VERSION;
    const tabActivationSupported = createdTabActivationSupported || payload.actionsVersion === NATIVE_TAB_ACTIVATION_VERSION;
    const tabCloseSupported = tabActivationSupported || payload.actionsVersion === NATIVE_TAB_CLOSE_VERSION;
    const tabCreationSupported = tabCloseSupported || payload.actionsVersion === NATIVE_TAB_CREATION_VERSION;
    const navigationSupported = tabCreationSupported || payload.actionsVersion === NATIVE_NAVIGATION_ACTION_VERSION;
    const actionsSupported = navigationSupported || payload.actionsVersion === NATIVE_FORM_ACTION_VERSION;
    const linkedActionSupported = actionsSupported && linkedReadSupported && payload.linkedActionSupported === true;
    let context = this.contexts.get(payload.contextId);
    if (context && (context.scope.profileId !== payload.scope.profileId || context.scope.windowId !== payload.scope.windowId
      || context.conversationLifecycleSupported !== conversationLifecycleSupported
      || context.quoteSharingSupported !== quoteSharingSupported
      || context.createdTabSharingSupported !== createdTabSharingSupported
      || context.sharedDirectoryLimit !== sharedDirectoryLimit
      || context.browserNavigationVersion !== browserNavigationVersion
      || context.navigationSharingSupported !== navigationSharingSupported
      || context.branchSupported !== branchSupported
      || context.tabCommandsSupported !== tabCommandsSupported
      || context.pageReadSupported !== pageReadSupported || context.createdTabReadSupported !== createdTabReadSupported
      || context.screenshotSupported !== screenshotSupported
      || context.createdTabReadyReadSupported !== createdTabReadyReadSupported
      || context.retiredNavigationReadSupported !== retiredNavigationReadSupported
      || context.unoccludedFillSupported !== unoccludedFillSupported
      || context.containerScrollSupported !== containerScrollSupported
      || context.linkedReadSupported !== linkedReadSupported || context.actionsSupported !== actionsSupported
      || context.linkedActionSupported !== linkedActionSupported
      || context.enterSupported !== enterSupported || context.initialObservationRecoverySupported !== initialObservationRecoverySupported
      || context.offscreenLinkHintsSupported !== offscreenLinkHintsSupported
      || context.historySupported !== historySupported
      || context.createdTabClickSupported !== createdTabClickSupported
      || context.navigationSupported !== navigationSupported || context.tabCreationSupported !== tabCreationSupported
      || context.tabCloseSupported !== tabCloseSupported || context.tabActivationSupported !== tabActivationSupported
      || context.createdTabActivationSupported !== createdTabActivationSupported
      || context.clickTabCreationSupported !== clickTabCreationSupported)) throw fail();
    if (!context) {
      if (this.contexts.size >= 64) throw new NativeChannelError('unavailable');
      const id = payload.contextId; const scope = Object.freeze({ profileId: payload.scope.profileId, windowId: payload.scope.windowId });
      const lifetime = new AbortController();
      const service = new BrowserSessionService(scope, lifetime.signal, {
        catalog: signal => this.catalog(id, scope, signal, browserNavigationVersion !== undefined, branchSupported, conversationLifecycleSupported, createdTabSharingSupported),
        bind: async (tabId, sessionId, signal) => {
          const result = await this.channel.request('context/bind', { contextId: id, tabId, sessionId }, signal);
          if (!object(result) || !exact(result, ['sessionId']) || result.sessionId !== sessionId) throw fail();
        },
        rebind: async (change, signal) => {
          const result = await this.channel.request('context/rebind', { contextId: id, ...change }, signal);
          if (!object(result) || !exact(result, ['sessionId']) || result.sessionId !== change.sessionId) throw fail();
        },
        pins: async (sessionId, tabIds, documents, signal, options) => {
          const result = await this.channel.request('context/pins', { contextId: id, sessionId, tabIds, documents,
            ...options?.observation ? { observation: options.observation } : {},
            ...options?.expectedNavigation ? {expectedNavigation: options.expectedNavigation} : {},
            ...options?.sharingIntent ? {sharingIntent: options.sharingIntent} : {},
            ...options?.expectedRevision === undefined ? {} : { expectedRevision: options.expectedRevision } }, signal);
          if (options?.sharingIntent?.kind === 'manual') {
            if (!object(result) || typeof result.intentApplied !== 'boolean' ||
                !exact(result, result.intentApplied ? ['revision', 'intentApplied'] : ['intentApplied'],
                  result.intentApplied ? [] : ['revision']) ||
                result.revision !== undefined && !counter(result.revision)) throw fail();
            return {revision:result.revision === undefined ? null : result.revision as number,
              intentApplied:result.intentApplied};
          }
          if (!object(result) || !exact(result, ['revision']) || !counter(result.revision)) throw fail();
          return {revision:result.revision, intentApplied:true};
        },
        openSession: async (change, signal) => {
          const result = await this.channel.request('context/open-session', { contextId: id, ...change }, signal);
          if (!object(result) || !exact(result, ['tabId']) || result.tabId !== change.tabId) throw fail();
          return result.tabId;
        },
        ...branchSupported ? {openBranch: async (change: NativeConversationChange, signal: AbortSignal) => {
          const result=await this.channel.request('context/open-branch',{contextId:id,...change},signal);
          if(!object(result)||!exact(result,['sessionId'])||result.sessionId!==change.sessionId)throw fail();
        }} : {},
        openLink: async (sessionId, sourceTabId, url, signal) => {
          const result = await this.channel.request('context/open-link', { contextId: id, sessionId, sourceTabId, url }, signal);
          if (!object(result) || !exact(result, ['tabId']) || !identity(result.tabId)) throw fail();
          return result.tabId;
        },
      }, linkedReadSupported, conversationLifecycleSupported, quoteSharingSupported, createdTabSharingSupported, sharedDirectoryLimit);
      if (this.factory) service.configure(this.factory);
      context = Object.freeze({ id, scope, lifetime, service, sharedDirectoryLimit, conversationLifecycleSupported, quoteSharingSupported, createdTabSharingSupported, browserNavigationVersion, navigationSharingSupported, branchSupported, tabCommandsSupported, pageReadSupported, createdTabReadSupported, createdTabReadyReadSupported, retiredNavigationReadSupported, unoccludedFillSupported, containerScrollSupported, linkedReadSupported, linkedActionSupported, actionsSupported, enterSupported, initialObservationRecoverySupported, offscreenLinkHintsSupported, navigationSupported, historySupported, createdTabClickSupported, tabCreationSupported, tabCloseSupported, tabActivationSupported, createdTabActivationSupported, clickTabCreationSupported,
        screenshotSupported, background: { running: false, dirty: false,ready:false } }); this.contexts.set(id, context);
    }
    const surface = Object.freeze({ id: payload.surfaceId, capability: payload.capability, context, lifetime: new AbortController(),
      referenceReadVersion: linkedReadSupported && (payload.linkedViewReadVersion === 1 || payload.linkedViewReadVersion === 2 || payload.linkedViewReadVersion === 3)
        ? payload.linkedViewReadVersion : 0,
      conversationViewSupported: payload.conversationViewVersion === NATIVE_CONVERSATION_VIEW_VERSION,
      workspaceSupported: payload.workspaceVersion === NATIVE_WORKSPACE_VERSION && payload.requestOwnerVersion === 1
        && payload.conversationViewVersion === NATIVE_CONVERSATION_VIEW_VERSION,
      workspacePreviewSupported: payload.workspacePreviewVersion === NATIVE_WORKSPACE_PREVIEW_VERSION
        && payload.workspaceVersion === NATIVE_WORKSPACE_VERSION && payload.conversationViewVersion === NATIVE_CONVERSATION_VIEW_VERSION,
      workspaceControlSupported: payload.workspaceControlVersion === NATIVE_WORKSPACE_CONTROL_VERSION
        && payload.workspaceVersion === NATIVE_WORKSPACE_VERSION && payload.requestOwnerVersion === 1
        && payload.conversationViewVersion === NATIVE_CONVERSATION_VIEW_VERSION,
      workspaceCurrentSourceSupported: payload.workspaceCurrentSourceVersion === NATIVE_WORKSPACE_CURRENT_SOURCE_VERSION
        && payload.workspaceControlVersion === NATIVE_WORKSPACE_CONTROL_VERSION && payload.workspaceActionsVersion === NATIVE_WORKSPACE_ACTIONS_VERSION
        && payload.workspaceVersion === NATIVE_WORKSPACE_VERSION && payload.requestOwnerVersion === 1
        && payload.conversationViewVersion === NATIVE_CONVERSATION_VIEW_VERSION,
      workspaceActionsSupported: payload.workspaceActionsVersion === NATIVE_WORKSPACE_ACTIONS_VERSION
        && payload.workspaceVersion === NATIVE_WORKSPACE_VERSION && payload.requestOwnerVersion === 1
        && payload.conversationViewVersion === NATIVE_CONVERSATION_VIEW_VERSION,
      workspaceHoverSupported: payload.workspaceHoverVersion === NATIVE_WORKSPACE_HOVER_VERSION
        && payload.workspaceActionsVersion === NATIVE_WORKSPACE_ACTIONS_VERSION
        && payload.workspaceControlVersion === NATIVE_WORKSPACE_CONTROL_VERSION
        && payload.workspaceVersion === NATIVE_WORKSPACE_VERSION && payload.requestOwnerVersion === 1
        && payload.conversationViewVersion === NATIVE_CONVERSATION_VIEW_VERSION,
      workspaceClickTabCreationSupported: payload.workspaceClickTabCreationVersion === NATIVE_WORKSPACE_CLICK_TAB_CREATION_VERSION
        && payload.workspaceActionsVersion === NATIVE_WORKSPACE_ACTIONS_VERSION
        && payload.workspaceVersion === NATIVE_WORKSPACE_VERSION && payload.requestOwnerVersion === 1
        && payload.conversationViewVersion === NATIVE_CONVERSATION_VIEW_VERSION,
      workspaceScreenshotSupported: payload.workspaceScreenshotVersion === NATIVE_WORKSPACE_SCREENSHOT_VERSION
        && payload.workspaceVersion === NATIVE_WORKSPACE_VERSION && payload.requestOwnerVersion === 1
        && payload.conversationViewVersion === NATIVE_CONVERSATION_VIEW_VERSION,
      workspaceDownloadsSupported: payload.workspaceDownloadsVersion === NATIVE_WORKSPACE_DOWNLOADS_VERSION
        && payload.workspaceControlVersion === NATIVE_WORKSPACE_CONTROL_VERSION
        && payload.workspaceVersion === NATIVE_WORKSPACE_VERSION && payload.requestOwnerVersion === 1
        && payload.conversationViewVersion === NATIVE_CONVERSATION_VIEW_VERSION,
      requestOwnerSupported: payload.requestOwnerVersion === 1 && payload.conversationViewVersion === NATIVE_CONVERSATION_VIEW_VERSION });
    this.surfaces.set(surface.id, surface); this.capabilities.set(surface.capability, surface.id); return { accepted: true };
  }
  private remember(set: Set<string>, id: string): void { set.add(id); if (set.size > 4096) set.delete(set.values().next().value!); }
  private event(method: string, payload: unknown): void {
    if (!object(payload)) throw fail();
    if (method === 'context/action-context-changed') {
      if (!exact(payload, ['contextId', 'revision', 'sessionId', 'requestId', 'sourceId', 'changeKind', 'permissionRevision', 'oldDocument', 'newDocument', 'phase'])
        || !identity(payload.contextId) || !identity(payload.sessionId) || !identity(payload.requestId) || !identity(payload.sourceId)
        || !counter(payload.revision) || !counter(payload.permissionRevision) || payload.changeKind !== 'same-document'
        || !(payload.phase === 'pending' || payload.phase === 'ready' || payload.phase === 'retired')) throw fail();
      const context = this.contexts.get(payload.contextId), binding = this.sourceBinding(payload.requestId);
      if (!context) return;
      const before = this.document(payload.oldDocument, context.scope);
      const after = payload.newDocument === null && payload.phase === 'retired' ? null : this.document(payload.newDocument, context.scope);
      if (!binding || binding.actionEnded || !context.actionsSupported || context.lifetime.signal.aborted) return;
      const previous = binding.navigation;
      const oldDocument = (previous?.origin === 'event' && previous.browserIntent ? previous.documents : binding.documents)
        ?.find(row => row.tabId === payload.sourceId);
      if (previous?.origin === 'browser') {
        const target = previous.documents.find(row => row.tabId === payload.sourceId);
        if (payload.phase === 'retired' || binding.context !== context || binding.sessionId !== payload.sessionId
          || binding.permissionRevision !== payload.permissionRevision || previous.sourceId !== payload.sourceId
          || !binding.actionOpened || !binding.actionAuthorized || !after || !target) {
          void this.endActions(binding.sessionId, payload.requestId).catch(() => {}); return;
        }
        // A mirrored notification of the RPC's own same-document commit must
        // not downgrade its already-proven ready state or renew old evidence.
        if (previous.kind === 'same-document' && oldDocument && sameDocument(oldDocument, before)
          && sameDocument(target, after)) return;
        // A later Native commit starts at the target the RPC proved, while the
        // model's old read documents deliberately remain immutable until capture.
        if (!sameDocument(target, before) || !sameDocument(target, after)
          || before.tabId !== payload.sourceId || !samePhysicalDocument(before, after)
          || binding.origin?.signal.aborted || !binding.surfaceId || !this.surfaces.has(binding.surfaceId)
          || previous.browserIntent && (context.service.sharingVersion !== previous.browserIntent.sharingVersion
            || context.service.navigationAnchor(binding.sessionId, previous.sourceId)?.expectedSelectionStamp !== previous.browserIntent.selectionStamp)) {
          void this.endActions(binding.sessionId, payload.requestId).catch(() => {}); return;
        }
        if (payload.revision < previous.revision) return;
        binding.actionApproval?.abort(new NativeChannelError('stale-document'));
        const ack = Promise.withResolvers<void>();
        binding.navigation = {sourceId: previous.sourceId, kind: 'same-document', origin: 'event',
          documents: Object.freeze(previous.documents.map(row => row.tabId === payload.sourceId ? after : row)),
          revision: payload.revision, phase: payload.phase, ack: ack.promise, acknowledge: ack.resolve,
          browserIntent: previous.browserIntent};
        context.service.registry.cancelPreparation(binding.sessionId);
        if (payload.phase === 'ready') ack.resolve();
        context.service.changed();
        return;
      }
      if (binding.context !== context || binding.sessionId !== payload.sessionId || !binding.actionOpened || !binding.actionAuthorized
        || binding.permissionRevision !== payload.permissionRevision || !oldDocument || !sameDocument(oldDocument, before)
        || before.tabId !== payload.sourceId || payload.phase !== 'retired' && (!after || !samePhysicalDocument(before, after))
        || previous && (previous.kind !== 'same-document' || previous.sourceId !== payload.sourceId)
        || previous?.browserIntent && payload.phase !== 'retired' && (!after || !sameDocument(before, after))) {
        void this.endActions(binding.sessionId, payload.requestId).catch(() => {}); return;
      }
      if (payload.phase === 'retired') { void this.endActions(binding.sessionId, payload.requestId).catch(() => {}); return; }
      if (previous && payload.revision < previous.revision) return; // An old Native fact cannot acquire the current slot.
      if (previous && payload.revision === previous.revision && previous.phase === 'ready' && payload.phase === 'pending') {
        void this.endActions(binding.sessionId, payload.requestId).catch(() => {}); return;
      }
      binding.actionApproval?.abort(new NativeChannelError('stale-document'));
      const documents = Object.freeze((previous?.browserIntent ? previous.documents : binding.documents!)
        .map(row => row.tabId === payload.sourceId ? after! : row));
      let navigation = previous;
      if (!navigation) {
        const ack = Promise.withResolvers<void>();
        navigation = { sourceId: payload.sourceId, kind: 'same-document', origin: 'event',
          documents, revision: payload.revision, phase: 'pending', ack: ack.promise, acknowledge: ack.resolve };
        binding.navigation = navigation;
      } else if (navigation.phase === 'ready' && payload.phase === 'pending') {
        const ack = Promise.withResolvers<void>(); navigation.ack = ack.promise; navigation.acknowledge = ack.resolve;
      }
      if (!previous || payload.revision > navigation.revision) context.service.registry.cancelPreparation(binding.sessionId);
      navigation.documents = documents; navigation.revision = payload.revision; navigation.phase = payload.phase;
      if (navigation.phase === 'ready') navigation.acknowledge();
      context.service.changed();
      return;
    }
    if (method === 'context/action-interrupted') {
      if (!exact(payload, ['contextId', 'sessionId', 'requestId']) || !identity(payload.contextId) || !identity(payload.sessionId) || !identity(payload.requestId)) throw fail();
      const context = this.contexts.get(payload.contextId), binding = this.sourceBinding(payload.requestId);
      const view = this.bindings.get(payload.requestId);
      if (context && view?.purpose === 'conversation-view' && view.context === context && view.sessionId === payload.sessionId
          && this.workspaceActionsAvailable(view.sessionId, payload.requestId) && !context.lifetime.signal.aborted) {
        for (const listener of this.actionInterruptions) listener({sessionId: payload.sessionId, requestId: payload.requestId});
        return;
      }
      if (context?.actionsSupported && binding?.context === context && binding.sessionId === payload.sessionId
        && binding.actionsEligible && !context.lifetime.signal.aborted) {
        if (binding.linkedAction && !binding.actionOpened) {
          // The browser invalidated the exact pending approval before input was admitted.
          binding.linkedAction.unavailable = true;
          binding.actionApproval?.abort(new NativeChannelError('canceled'));
        } else if (binding.actionOpened || binding.actionGrantAttempted) {
          for (const listener of this.actionInterruptions) listener({ sessionId: payload.sessionId, requestId: payload.requestId });
        }
      }
      return;
    }
    if (method === 'context/changed') {
      if (!exact(payload, ['contextId', 'revision']) || !identity(payload.contextId) || !counter(payload.revision)) throw fail();
      const context = this.contexts.get(payload.contextId);
      if (context) { context.service.changed(); this.scheduleRefresh(context); }
      return;
    }
    if (method === 'context/closed') {
      if (!exact(payload, ['contextId']) || !identity(payload.contextId)) throw fail();
      this.remember(this.closedContexts, payload.contextId);
      const context = this.contexts.get(payload.contextId); if (!context) return;
      context.background.dirty = false; context.lifetime.abort(new NativeChannelError('service-lost')); this.contexts.delete(context.id);
      for (const surface of [...this.surfaces.values()]) if (surface.context === context) this.closeSurface(surface);
      return;
    }
    if (method !== 'surface/closed' || !exact(payload, ['surfaceId']) || !identity(payload.surfaceId)) throw fail();
    this.remember(this.closedSurfaces, payload.surfaceId);
    const surface = this.surfaces.get(payload.surfaceId); if (surface) this.closeSurface(surface);
  }
  private scheduleRefresh(context: WindowContext): void {
    context.background.ready=false;
    context.background.dirty = true;
    if (context.background.running || context.lifetime.signal.aborted) return;
    context.background.running = true;
    void (async () => {
      while (context.background.dirty && !context.lifetime.signal.aborted) {
        context.background.dirty = false;
        try { await context.service.refresh(context.lifetime.signal);
          context.background.ready=this.contexts.get(context.id)===context&&!context.lifetime.signal.aborted; }
        catch { context.background.ready=false; /* No stale metadata projection after an unknown refresh. */ }
      }
    })().finally(() => {
      context.background.running = false;
      if (context.background.dirty && !context.lifetime.signal.aborted) this.scheduleRefresh(context);
    });
  }
  private closeSurface(surface: Surface): void {
    surface.lifetime.abort(new NativeChannelError('service-lost')); this.surfaces.delete(surface.id); this.capabilities.delete(surface.capability);
    this.remember(this.closedSurfaces, surface.id);
    for (const listener of this.closedListeners) { try { listener(surface.id); } catch {} }
  }
  resolveCapability(token: string): string | undefined { return this.closed ? undefined : this.capabilities.get(token); }
  hasSurface(surfaceId: string): boolean { return !this.closed && this.surfaces.has(surfaceId); }
  onSurfaceClosed(listener: (surfaceId: string) => void): () => void { this.closedListeners.add(listener); return () => { this.closedListeners.delete(listener); }; }
  private surface(id: string): Surface { const surface = this.surfaces.get(id); if (this.closed || !surface) throw new NativeChannelError('service-lost'); return surface; }
  private signal(surface: Surface, signal?: AbortSignal) { return AbortSignal.any([surface.lifetime.signal, surface.context.lifetime.signal, ...(signal ? [signal] : [])]); }
  /** Passive routing fact. This does not select the Client or change a tab. */
  /** Negotiated Native capability, not a document grant or a chat initializer. */
  usesWindowConversation(surfaceId: string): boolean {
    return this.surface(surfaceId).context.conversationLifecycleSupported;
  }
  async readConversationView(surfaceId: string, signal?: AbortSignal): Promise<NativeConversationView> {
    const surface = this.surface(surfaceId), active = this.signal(surface, signal);
    active.throwIfAborted();
    if (!surface.conversationViewSupported) throw new NativeChannelError('unavailable');
    const raw = await this.channel.request('context/conversation-view',
      {contextId: surface.context.id, surfaceId, operation: 'state'}, active);
    active.throwIfAborted();
    if (this.surfaces.get(surfaceId) !== surface || this.contexts.get(surface.context.id) !== surface.context)
      throw new NativeChannelError('canceled');
    const result = parseConversationView(raw);
    if (!result) throw fail();
    return result;
  }
  /** Trusted product adapter only; no model tool or UI policy is installed. */
  async selectConversationView(surfaceId: string, sessionId: string, expectedStamp: string,
    signal?: AbortSignal): Promise<NativeConversationView> {
    const surface = this.surface(surfaceId), active = this.signal(surface, signal);
    active.throwIfAborted();
    if (!surface.conversationViewSupported) throw new NativeChannelError('unavailable');
    if (!conversationSessionIdentity(sessionId) || !conversationViewStamp(expectedStamp)) throw fail();
    if (!this.factory) throw new NativeChannelError('unavailable');
    // The factory verifies the official Host's same-Profile directory, without
    // using tab binding, shared pins or page reads as a SID existence proof.
    await this.factory.verifySession(sessionId);
    active.throwIfAborted();
    if (this.surfaces.get(surfaceId) !== surface || this.contexts.get(surface.context.id) !== surface.context)
      throw new NativeChannelError('canceled');
    try {
      const raw = await this.channel.request('context/conversation-view',
        {contextId: surface.context.id, surfaceId, operation: 'select', sessionId, expectedStamp}, active);
      active.throwIfAborted();
      if (this.surfaces.get(surfaceId) !== surface || this.contexts.get(surface.context.id) !== surface.context)
        throw new NativeChannelError('canceled');
      const result = parseConversationView(raw);
      if (!result || result.sessionId !== sessionId) throw fail();
      if (result.stamp !== expectedStamp) await this.retireConversationRequests(surfaceId, expectedStamp);
      return result;
    } catch (error) {
      // This operation's explicit busy refusal occurs before Native changes
      // any SID/stamp. Keep the accepted request, including its input owner.
      // A caller cancellation merely named "busy" is still an unknown ACK.
      const unchanged = !active.aborted && error instanceof NativeChannelError && error.code === 'busy' && error.delivery === 'refused';
      // A missing/invalid ACK is not evidence that Native kept the old view.
      // Retire only that old lease; never retry CAS, roll back, or stop an Agent.
      if (!unchanged) await this.retireConversationRequests(surfaceId, expectedStamp);
      throw error;
    } finally {
      // Wake the existing metadata carrier after CAS or a lost ACK. Consumers
      // must re-read the Native View; no Source assignment, pins or grant moves.
      if (surface.workspaceCurrentSourceSupported && this.surfaces.get(surfaceId) === surface)
        surface.context.service.changed();
    }
  }
  private sourceBinding(requestId: string): Binding | undefined {
    const binding = this.bindings.get(requestId);
    return binding?.purpose === 'source-bound' ? binding : undefined;
  }
  private conversationSurface(surface: Surface): WindowConversationSurface {
    return {
      state: signal => this.readConversationView(surface.id, signal),
      select: (sid, stamp, signal) => this.selectConversationView(surface.id, sid, stamp, signal),
      seed: (sid, stamp, source, signal) => this.seedConversationView(surface, sid, stamp, source, signal),
    };
  }
  private async seedConversationView(surface: Surface, sessionId: string, expectedStamp: string,
    source: ReturnType<typeof windowConversationSource>, signal: AbortSignal): Promise<NativeConversationView> {
    const active = this.signal(surface, signal); active.throwIfAborted();
    if (!surface.context.conversationLifecycleSupported) throw new NativeChannelError('unavailable');
    if (!conversationSessionIdentity(sessionId) || !conversationViewStamp(expectedStamp)
      || source !== null && !validWorkspaceCurrentSourceSelector(source)) throw fail();
    if (!this.factory) throw new NativeChannelError('unavailable');
    await this.factory.verifySession(sessionId); active.throwIfAborted();
    if (this.surfaces.get(surface.id) !== surface) throw new NativeChannelError('canceled');
    try {
      const raw = await this.channel.request('context/conversation-view', {contextId:surface.context.id,
        surfaceId:surface.id,operation:'seed',sessionId,expectedStamp,currentSource:source}, active);
      active.throwIfAborted();
      if (this.surfaces.get(surface.id) !== surface || !object(raw)
        || !exact(raw,['sessionId','stamp','seededTabId'])
        || raw.seededTabId !== null && (!source || raw.seededTabId !== source.sourceId)) throw fail();
      const result = parseConversationView({sessionId:raw.sessionId,stamp:raw.stamp});
      if (!result || result.sessionId !== sessionId || result.stamp === expectedStamp) throw fail();
      await this.retireConversationRequests(surface.id, expectedStamp);
      return result;
    } catch (error) {
      const unchanged = !active.aborted && error instanceof NativeChannelError && error.code === 'busy' && error.delivery === 'refused';
      if (!unchanged) await this.retireConversationRequests(surface.id, expectedStamp);
      throw error;
    } finally {
      if (this.surfaces.get(surface.id) === surface) surface.context.service.changed();
    }
  }
  /** Explicit product intent; the official factory owns creation, Native owns the selection/seed. */
  async createWindowConversation(surfaceId: string, expectedStamp: string, currentSourceKey?: string,
    signal?: AbortSignal): Promise<NativeSurfaceState> {
    const surface = this.surface(surfaceId), active = this.signal(surface, signal);
    active.throwIfAborted();
    if (!surface.context.conversationLifecycleSupported) throw new NativeChannelError('unavailable');
    if (!conversationViewStamp(expectedStamp) || currentSourceKey !== undefined && !identity(currentSourceKey)) throw fail();
    // Missing at the gesture means no seed. Never resolve a later current tab
    // when the UI had no usable source (for example an orphan physical CID).
    const source = currentSourceKey === undefined ? null
      : surface.context.service.currentSourceSelector(currentSourceKey) ?? null;
    active.throwIfAborted();
    await surface.context.service.createConversation(this.conversationSurface(surface), {expectedStamp,source}, active);
    return this.state(surfaceId, active); // Return actual current facts, not a saved old command result.
  }
  workspaceAvailable(sessionId: string, requestId: string): boolean {
    const owner = this.bindings.get(requestId);
    return !this.closed && owner?.purpose === 'conversation-view' && owner.sessionId === sessionId
      && this.surfaces.get(owner.surfaceId)?.workspaceSupported === true && owner.lease.available();
  }
  workspacePreviewAvailable(sessionId:string,requestId:string):boolean {
    const owner=this.bindings.get(requestId);
    return owner?.purpose==='conversation-view'&&this.workspaceAvailable(sessionId,requestId)
      &&this.surfaces.get(owner.surfaceId)?.workspacePreviewSupported===true;
  }
  workspaceActionsAvailable(sessionId: string, requestId: string): boolean {
    const owner = this.bindings.get(requestId);
    return owner?.purpose === 'conversation-view' && this.workspaceAvailable(sessionId, requestId)
      && this.surfaces.get(owner.surfaceId)?.workspaceActionsSupported === true;
  }
  workspaceHoverAvailable(sessionId: string, requestId: string): boolean {
    const owner = this.bindings.get(requestId);
    return owner?.purpose === 'conversation-view' && this.workspaceAvailable(sessionId, requestId)
      && this.surfaces.get(owner.surfaceId)?.workspaceHoverSupported === true;
  }
  workspaceScreenshotAvailable(sessionId:string,requestId:string):boolean {
    const owner=this.bindings.get(requestId);
    return owner?.purpose==='conversation-view'&&this.workspaceAvailable(sessionId,requestId)
      &&this.surfaces.get(owner.surfaceId)?.workspaceScreenshotSupported===true;
  }
  private readonly hintScope=new WeakMap<object,{target:string;stamp:string;epoch:string;requestId:string;action:BrowserActionResult}>();
  async workspaceScreenshot(request:WorkspaceScreenshotRequest):Promise<WorkspaceViewportCapture>{
    if(!workspaceScreenshotIdentity(request.targetId)||!workspaceScreenshotIdentity(request.targetStamp))throw fail();
    const owner=this.bindings.get(request.requestId);
    if(owner?.purpose!=='conversation-view'||!this.workspaceScreenshotAvailable(request.sessionId,request.requestId))throw new NativeChannelError('unavailable');
    const surface=this.surface(owner.surfaceId),context=owner.context;
    const signal=AbortSignal.any([request.signal,surface.lifetime.signal,context.lifetime.signal,owner.lease.lifetime.signal]);
    const checkCurrent=()=>{
      signal.throwIfAborted();
      if(this.bindings.get(request.requestId)!==owner||this.surfaces.get(surface.id)!==surface
        ||!this.workspaceScreenshotAvailable(request.sessionId,request.requestId))throw new NativeChannelError('stale-document');
    };
    owner.active++;let held=false;
    try{
      const hint=this.hintScope.get(owner);
      this.hintScope.delete(owner);
      const valid=async()=>{
        if(!hint||hint.requestId!==request.requestId||hint.epoch!==request.workspaceControlEpoch||
          hint.stamp!==request.targetStamp||hint.action.sourceId!==request.targetId)return false;
        const state=await this.workspaceControl({...request,signal});
        if(state?.phase!=='assistant'||state.epoch!==hint.epoch)return false;
        const tabs=(await this.contextCatalog(context,signal)).tabs;
        return tabs.some(t=>t.tabId===request.targetId&&t.documentId===hint.action.documentId&&t.url===hint.action.url&&
          t.targetId===hint.target&&t.creation.kind==='assistant-task'&&t.creation.sourceSessionId===request.sessionId);
      };
      const rows=hint?candidates(hint.action):[];
      const src=request.cuSource;
      const prepare=async()=>{
        if(!src||!request.workspaceControlEpoch||!this.workspaceActionsAvailable(request.sessionId,request.requestId))return;
        const tab=(await this.contextCatalog(context,signal)).tabs.find(t=>t.tabId===request.targetId&&
          t.documentId===src.documentId&&t.url===src.url);
        if(!tab?.targetId)return;
        const {workpagePipe}=await import('./workpage-pipe.ts');
        const {WorkpageObserver}=await import('./workpage-observer.ts');
        const transport=workpagePipe(owner.lease,request.targetId,request.targetStamp,request.workspaceControlEpoch,signal);
        try{return await new WorkpageObserver('','',transport).input(tab.targetId,src.url,signal);}
        catch{transport.close();return;}
      };
      const page=hint&&rows.length&&await valid().catch(()=>false)
        ?await this.observer?.boundPage(hint.target,hint.action.url,AbortSignal.any([signal,AbortSignal.timeout(600)])).catch(()=>undefined)
        :undefined;
      const before=hint&&page?await sample(page,rows,hint.action.url,signal):null;
      checkCurrent();
      const probe=await prepare().catch(()=>undefined);
      const {sampleFrame,paired}=await import('./workpage-cu.ts');
      const sampleCU=async()=>probe&&src?sampleFrame(probe.page,src,signal).catch(()=>undefined):undefined;
      try{
      const first=await sampleCU();
      checkCurrent();
      const capture = await this.withCaptureSlot(context, signal, () =>
        captureWorkspaceViewport((method, query, active) => owner.lease.workspaceScreenshot(method, query, active),
          {...request, signal}, context.scope, checkCurrent));
      held=true;let releasePromise:Promise<void>|undefined;
      const hints=async()=>{
        if(!page||!hint||!before||capture.manifest.document.documentId!==hint.action.documentId||signal.aborted)return [];
        const after=await sample(page,rows,hint.action.url,signal);
        if(!after||!await valid())return [];
        return align(rows,before,after,capture.manifest);
      };
      const visualHints=await hints().catch(()=>[]);
      const second=await sampleCU();
      const cuFrame=src&&capture.manifest.document.documentId===src.documentId?
        paired(first,second,capture.manifest.width,capture.manifest.height):undefined;
      return {...capture,cuFrame,...visualHints.length?{visualHints}:{},validate:async()=>{checkCurrent();await capture.validate();checkCurrent();},release:async()=>{
        return releasePromise??=(async()=>{try{await capture.release();}finally{owner.active--;}})();
      }};
      }finally{await probe?.dispose();}
    }finally{if(!held)owner.active--;}
  }
  workspaceDownloadsAvailable(sessionId: string, requestId: string): boolean {
    const owner = this.bindings.get(requestId);
    return owner?.purpose === 'conversation-view' && this.workspaceAvailable(sessionId, requestId)
      && this.surfaces.get(owner.surfaceId)?.workspaceDownloadsSupported === true;
  }
  async workspaceControl(request: BrowserContextPreparation): Promise<import('./workspace.ts').WorkspaceControl | undefined> {
    const owner = this.bindings.get(request.requestId);
    if (owner?.purpose !== 'conversation-view' || !this.workspaceAvailable(request.sessionId, request.requestId)
      || !this.surfaces.get(owner.surfaceId)?.workspaceControlSupported) return;
    request.signal.throwIfAborted();
    // A conditional End may have committed while its ACK was lost. Reconfirm
    // that exact End before sampling: closed Native leases reject control reads.
    // A successful ACK aborts the old local lifetime, so recheck availability
    // before composing a signal from it or it would poison the next request.
    await owner.lease.confirmPendingControlEnd();
    request.signal.throwIfAborted();
    if(this.bindings.get(request.requestId)!==owner||!this.workspaceAvailable(request.sessionId,request.requestId))return;
    const signal = AbortSignal.any([request.signal, owner.lease.lifetime.signal]); signal.throwIfAborted();
    owner.active++;
    try {
      const result = parseWorkspaceControl(await owner.lease.workspace({operation: 'control'}, signal));
      signal.throwIfAborted();
      if (this.bindings.get(request.requestId) !== owner || !owner.lease.available()) throw new NativeChannelError('canceled');
      if (!result) throw fail();
      return result;
    } finally {owner.active--; owner.touched = Date.now();}
  }
  workspaceControlActive(sessionId: string): boolean {
    return [...this.bindings].some(([requestId, owner]) => owner.sessionId === sessionId
      && owner.purpose === 'conversation-view' && this.workspaceAvailable(sessionId, requestId)
      && this.surfaces.get(owner.surfaceId)?.workspaceControlSupported === true);
  }
  async releaseWorkspaceControl(request: BrowserContextPreparation, epoch: string): Promise<boolean> {
    const owner = this.bindings.get(request.requestId);
    if (owner?.sessionId !== request.sessionId || owner.purpose !== 'conversation-view') throw fail();
    request.signal.throwIfAborted();
    return owner.lease.endIfControl(epoch);
  }
  workspaceCurrentSource(request: BrowserContextPreparation): import('./workspace.ts').WorkspaceCurrentSource | undefined {
    const owner = this.bindings.get(request.requestId);
    if (owner?.purpose !== 'conversation-view' || owner.sessionId !== request.sessionId
      || !this.workspaceAvailable(request.sessionId, request.requestId)) return;
    return owner.lease.currentSource();
  }
  /** Resolve only the cached selection shown at the send gesture. Native bind
   * subsequently proves the document; this selector never grants page access. */
  currentSourceForGesture(surfaceId: string, key: string): import('./workspace.ts').WorkspaceCurrentSourceSelector | undefined {
    const surface = this.surface(surfaceId);
    if (!surface.workspaceCurrentSourceSupported) return;
    return surface.context.service.currentSourceSelector(key);
  }
  /** A page lease proves which page is in scope. Saving a file outlives that lease. */
  // Only the lifetime of a pending confirmation is sampled. The broker still
  // validates the original control epoch and challenge at dispatch.
  private async whileWorkspaceControlled(request: BrowserContextPreparation,
      ask: (signal: AbortSignal) => Promise<ActionApprovalDecision>): Promise<ActionApprovalDecision | undefined> {
    const stop = new AbortController();
    const signal = AbortSignal.any([request.signal,stop.signal]);
    const current = async () => {
      const state = await this.workspaceControl({...request,signal});
      return state?.phase === 'assistant' && state.epoch === request.workspaceControlEpoch;
    };
    let changed = false;
    const monitor = async () => {
      try {
        while (!signal.aborted) {
          await delay(350, undefined, {signal});
          if (!await current()) break;
        }
      } catch { /* Fail closed on loss of the control channel. */ }
      if (!signal.aborted) {
        changed = true;
        stop.abort();
      }
    };
    const watching = monitor();
    try {
      const decision = await ask(signal);
      request.signal.throwIfAborted();
      if (changed || !await current().catch(()=>false) || changed) return;
      return decision;
    } finally {
      stop.abort();
      await watching;
    }
  }
  private async confirmResourceDownload(owner: Binding | ConversationBinding, request: BrowserContextPreparation,
    signal: AbortSignal, url: string): Promise<void> {
    const origin = owner.purpose === 'conversation-view' ? owner.originId : owner.origin?.id;
    const surface = owner.surfaceId, respond = this.approvalResponder;
    const current = () => !signal.aborted && this.bindings.get(request.requestId) === owner
      && owner.sessionId === request.sessionId && this.approvalResponder === respond;
    if (!origin || !surface || !respond || !request.confirmDownload || !current())
      throw new DownloadNotApproved('unavailable');
    const resource = URL.parse(url);
    if (!resource || !['http:', 'https:'].includes(resource.protocol) || resource.username || resource.password
      || /[\u0000-\u001f\u007f]/.test(url)) throw new NativeChannelError('invalid-target', 'not-dispatched');
    // Signed query strings never belong in approval history or the panel.
    const detail = resource.origin + resource.pathname;
    if (detail.length > 8192) throw new NativeChannelError('invalid-target', 'not-dispatched');
    let asked = false, accepted = false;
    const decision = await request.confirmDownload(signal, async () => {
      if (asked || !current()) return {outcome: 'unavailable'};
      asked = true;
      const answer = await respond(origin, surface, {sessionId: request.sessionId, requestId: request.requestId,
        signal, workspaceAction: {operation: 'download', detail}});
      accepted = answer.outcome === 'allowed-once' && !answer.grantScope;
      return answer.outcome === 'allowed-once' && !accepted ? {outcome: 'unavailable'} : answer;
    });
    signal.throwIfAborted();
    // Escape cancels this request; declining the file only rejects the save.
    // The approval answer and the panel's End travel independently. Retire
    // this exact lease before DSH selects tools for the next step. end()
    // shares the native acknowledgement with a concurrent panel End.
    if (decision.outcome === 'cancelled' && owner.purpose === 'conversation-view') {
      await owner.lease.end();
    }
    if (decision.outcome !== 'allowed-once')
      throw new DownloadNotApproved(decision.outcome);
    if (!accepted || decision.grantScope || !current())
      throw new DownloadNotApproved('unavailable');
  }
  async workspaceGesture(request:BrowserContextPreparation,targetId:string,targetStamp:string,g:import('./workpage-cu.ts').Gesture){
    const owner=this.bindings.get(request.requestId),controlEpoch=request.workspaceControlEpoch;
    if(!owner||owner.purpose!=='conversation-view'||!controlEpoch||!this.workspaceActionsAvailable(request.sessionId,request.requestId))
      throw new NativeChannelError('unavailable','not-dispatched');
    const signal=AbortSignal.any([request.signal,owner.lease.lifetime.signal,AbortSignal.timeout(7000)]);
    owner.active++;
    try{
      const tab=(await this.contextCatalog(owner.context,signal)).tabs.find(t=>t.tabId===targetId&&t.documentId===g.documentId&&
        t.url===g.url&&t.creation.kind==='assistant-task'&&t.creation.sourceSessionId===request.sessionId);
      if(!tab?.targetId)throw new NativeChannelError('stale-document','not-dispatched');
      const {workpagePipe}=await import('./workpage-pipe.ts');
      const {WorkpageObserver}=await import('./workpage-observer.ts');
      const transport=workpagePipe(owner.lease,targetId,targetStamp,controlEpoch,signal);
      const input=await new WorkpageObserver('','',transport).input(tab.targetId,g.url,signal).catch(error=>{transport.close();throw error;});
      try{
        const proof={controlEpoch,playwrightSession:input.sessionId};
        const armed=await owner.lease.workspace({...proof,operation:'workpage-gesture',targetId,targetStamp,
          query:{operation:g.operation,...g.operation==='key'?{key:g.key}:{}}},signal);
        if(!object(armed)||armed.armed!==true)throw new NativeChannelError('unavailable','not-dispatched');
        try{
          await (await import('./workpage-cu.ts')).gestureInput(input.page,targetId,g,signal);
        }finally{
          const ack=await owner.lease.workspace({...proof,operation:'finish-input'},AbortSignal.timeout(1500));
          if(!object(ack)||ack.inputStopped!==true)throw new NativeChannelError('control-changed');
        }
      }finally{await input.dispose();}
    }finally{owner.active--;}
  }
  async workspace(request: BrowserContextPreparation, query: WorkspaceQuery): Promise<WorkspaceResult> {
    let input:Awaited<ReturnType<import('./workpage-observer.ts').WorkpageObserver['input']>>|undefined;
    if (!validWorkspaceQuery(query)) throw fail();
    const owner = this.bindings.get(request.requestId);
    if (owner?.purpose !== 'conversation-view' || !this.workspaceAvailable(request.sessionId, request.requestId))
      throw new NativeChannelError('unavailable');
    if (query.operation === 'action' && !this.workspaceActionsAvailable(request.sessionId, request.requestId))
      throw new NativeChannelError('unavailable');
    if (query.operation === 'action' && query.query.operation === 'hover'
      && !this.workspaceHoverAvailable(request.sessionId, request.requestId)) throw new NativeChannelError('unavailable');
    if ((query.operation === 'download' || query.operation === 'download_status')
      && !this.workspaceDownloadsAvailable(request.sessionId, request.requestId)) throw new NativeChannelError('unavailable');
    if (query.operation === 'adopt_current' && !this.surfaces.get(owner.surfaceId)?.workspaceCurrentSourceSupported)
      throw new NativeChannelError('unavailable');
    const signal = AbortSignal.any([request.signal, owner.lease.lifetime.signal]); signal.throwIfAborted();
    const check = () => {
      signal.throwIfAborted();
      if (this.bindings.get(request.requestId) !== owner || !this.workspaceAvailable(request.sessionId, request.requestId))
        throw new NativeChannelError('canceled');
    };
    owner.active++;
    try {
      let body: Readonly<Record<string, unknown>> = query;
      const controlled = this.surfaces.get(owner.surfaceId)?.workspaceControlSupported === true;
      if (controlled && !request.workspaceControlEpoch) throw new NativeChannelError('control-changed', 'not-dispatched');
      if (query.operation === 'download') {
        const frozen = Object.freeze({...query});
        let url = frozen.url;
        if (url === undefined) {
          const snapshot = parseWorkspaceList(await owner.lease.workspace({operation: 'list'}, signal)); check();
          if (!snapshot) throw fail();
          url = snapshot.pages.find(p => p.targetId === frozen.targetId && p.targetStamp === frozen.targetStamp)?.url;
          if (!url) throw new NativeChannelError('stale-document', 'not-dispatched');
        }
        await this.confirmResourceDownload(owner, request, signal, url);
        check();
        body = frozen;
      }
      if (query.operation === 'show') {
        const snapshot = parseWorkspaceList(await owner.lease.workspace({operation: 'list'}, signal)); check();
        if (!snapshot) throw fail();
        if (!snapshot.pages.some(page => page.targetId === query.targetId && page.targetStamp === query.targetStamp))
          throw new NativeChannelError('stale-document');
        body = {...query, expectedSelectionStamp: snapshot.selectionStamp};
      }
      if(query.operation!=='list'&&query.operation!=='read')this.hintScope.delete(owner);
      const wire = controlled ? {...body, controlEpoch: request.workspaceControlEpoch} : body;
      let windowRequest:string|undefined, seenWindow=false;
      let snapshot:import('./workspace.ts').WorkspacePage|undefined;
      if(query.operation==='action' && (query.query.operation==='click'||query.query.operation==='fill'||query.query.operation==='drag')){
        if(!controlled)throw new NativeChannelError('unavailable','not-dispatched');
        const list=parseWorkspaceList(await owner.lease.workspace({operation:'list'},signal));
        snapshot=list?.pages.find(p=>p.targetId===query.targetId&&p.targetStamp===query.targetStamp);
        if(!snapshot?.documentId)throw new NativeChannelError('stale-document','not-dispatched');
        const tab=(await this.contextCatalog(owner.context,signal)).tabs.find(t=>t.tabId===query.targetId&&
          t.documentId===snapshot?.documentId&&t.url===snapshot?.url);
        if(!tab?.targetId)throw new NativeChannelError('stale-document','not-dispatched');
        const {workpagePipe}=await import('./workpage-pipe.ts');
        const {WorkpageObserver}=await import('./workpage-observer.ts');
        const transport=workpagePipe(owner.lease,query.targetId,query.targetStamp,request.workspaceControlEpoch!,signal,
          query.query.operation==='click' && query.query.button!=='right' && (query.query.clickCount??1)===1 ? url=>{
            windowRequest=seenWindow?undefined:url;
            seenWindow=true;
          }:undefined);
        try{
          input=await new WorkpageObserver('','',transport).input(tab.targetId,snapshot.url,signal);
        }catch(error){transport.close();throw error;}
        check();
      }
      const prepared = input ? {
        ...wire,
        playwrightSession: input.sessionId,
        ...(query.operation === 'action' && query.query.operation === 'click' ? {clickProtocol: 1} : {}),
      } : wire;
      let raw = await owner.lease.workspace(prepared, signal); check();
      if (query.operation === 'download' || query.operation === 'download_status') {
        if (!object(raw) || !exact(raw, ['version', 'operation', 'download']) || raw.version !== 1 || raw.operation !== query.operation) throw fail();
        let download;
        try {download = parseBrowserDownloadReceipt(raw.download, query.operation === 'download' ? query.targetId : undefined);}
        catch {throw fail();}
        if (query.operation === 'download_status' && (!('guid' in download) || download.guid !== query.guid)) throw fail();
        return Object.freeze({operation: query.operation, download});
      }
      if (query.operation === 'action') {
        if (object(raw) && raw.dispatch === 'not-dispatched') {
          const refusal = parseWorkspaceActionRefusal(raw);
          if (!refusal || query.query.operation === 'observe' || refusal.targetId !== query.targetId
            || refusal.targetStamp !== query.targetStamp) throw fail();
          return refusal;
        }
        if (!object(raw) || !exact(raw, ['version', 'operation', 'actorGeneration', 'document', 'action'], ['page','pageAlerts'])
          || raw.version !== 1 || raw.operation !== 'action' || !validChallenge(raw.actorGeneration)) throw fail();
        const document = this.document(raw.document, owner.context.scope);
        if (document.tabId !== query.targetId) throw fail();
        // A private click/fill reply prepares input. Only Playwright and the
        // subsequent browser acknowledgement can report an executed action.
        if (input && !(object(raw.action) && raw.action.status === 'requires-user')) {
          const fill = query.query.operation === 'fill';
          if (!object(raw.action) || !exact(raw.action, fill ? ['playwrightNode','expectedValue'] : query.query.operation==='drag'?['playwrightNode','playwrightDestination']:['playwrightNode'])
            || !Number.isSafeInteger(raw.action.playwrightNode) || Number(raw.action.playwrightNode) <= 0
            || (fill && typeof raw.action.expectedValue !== 'string')) throw fail();
          const page=parseWorkspacePage(raw.page);
          if(!page||!snapshot||page.targetStamp!==query.targetStamp||page.targetId!==query.targetId||
            page.documentId!==snapshot.documentId||page.documentId!==document.documentId||page.url!==document.url||
            snapshot.url!==page.url||input.page.url()!==page.url)throw new NativeChannelError('stale-document','not-dispatched');
          const finish=async()=>{
            const ack=await owner.lease.workspace({operation:'finish-input',controlEpoch:request.workspaceControlEpoch,
              playwrightSession:input!.sessionId},AbortSignal.timeout(1500));
            if(!object(ack)||typeof ack.inputStopped!=='boolean'||typeof ack.acknowledged!=='boolean')throw fail();
            const pageAlerts=parseWorkspaceDialogs(ack.pageAlerts);
            if(ack.pageAlerts!==undefined&&!pageAlerts)throw fail();
            return {inputStopped:ack.inputStopped,acknowledged:ack.acknowledged,...pageAlerts?{pageAlerts}:{}};
          };
          const result=await (await import('./workpage-input.ts')).performInput(input.page,query.query,raw.action,signal,async()=>{
            const state=await this.workspaceControl({...request,signal});
            check();
            return state?.phase==='assistant' && state.epoch===request.workspaceControlEpoch;
          },finish,request.cuClick,query.targetId);
          check();
          return {operation:'action',targetId:query.targetId,targetStamp:query.targetStamp,actorGeneration:raw.actorGeneration,
            documentId:document.documentId,page,
            ...windowRequest && result.status==='applied' ? {windowRequest} : {},
            ...result.pageAlerts?{pageAlerts:result.pageAlerts}:{},action:{status:result.status,inputStopped:result.inputStopped,sourceId:document.tabId,documentId:document.documentId,
            url:document.url,view:null,ref:null,nodes:[],truncated:false}};
        }
        const action = parseActionResult(raw.action, {...request, sourceId: document.tabId,
          documentId: document.documentId, query: query.query}, document.url,
          this.surfaces.get(owner.surfaceId)?.workspaceClickTabCreationSupported === true,
          false, query.query.operation === 'click', false, owner.context.containerScrollSupported);
        const page = raw.page === undefined ? undefined : parseWorkspacePage(raw.page);
        if (raw.page !== undefined && (!page || page.targetId !== query.targetId)) throw fail();
        const pageAlerts = parseWorkspaceDialogs(raw.pageAlerts);
        if (raw.pageAlerts !== undefined) {
          if (!pageAlerts || !controlled || query.query.operation !== 'click' || !page ||
              page.targetStamp !== query.targetStamp || page.documentId !== document.documentId ||
              page.url !== document.url || action.status === 'requires-user' || action.status === 'observed') throw fail();
          const state = await this.workspaceControl({...request,signal});
          check();
          if (state?.phase !== 'assistant' || state.epoch !== request.workspaceControlEpoch)
            throw new NativeChannelError('control-changed');
        }
        // A workspace policy refusal is final for this input. The workspace
        // endpoint does not implement the shared-page submission handshake.
        if (action.status === 'observed' && (!page || page.targetStamp !== query.targetStamp
          || page.documentId !== document.documentId || page.url !== document.url)) throw fail();
        if (this.observer && controlled && action.status==='observed' && page && this.workspacePreviewAvailable(request.sessionId,request.requestId)) {
          const bounded=AbortSignal.any([signal,AbortSignal.timeout(3200)]);
          const identify=async(active:AbortSignal)=> (await this.contextCatalog(owner.context,active)).tabs.find(tab=>
            tab.tabId===document.tabId && tab.documentId===document.documentId && tab.url===document.url
            && tab.creation.kind==='assistant-task' && tab.creation.sourceSessionId===request.sessionId)?.targetId;
          const target=await identify(bounded).catch(()=>undefined);
          check();
          if(target){
            const nodes=await this.observer.measure(target,action,bounded).catch(()=>undefined);
            check();
            if(await identify(signal)!==target)throw new NativeChannelError('stale-document');
            const control=await this.workspaceControl({...request,signal});
            check();
            if(control?.phase!=='assistant'||control.epoch!==request.workspaceControlEpoch)
              throw new NativeChannelError('control-changed');
            if(request.workspaceControlEpoch&&action.ref)this.hintScope.set(owner,{target,stamp:query.targetStamp,
              epoch:request.workspaceControlEpoch,requestId:request.requestId,action});
            if(nodes){
              return {operation:'action',targetId:query.targetId,targetStamp:query.targetStamp,
                actorGeneration:raw.actorGeneration,documentId:document.documentId,action:{...action,nodes},page};
            }
          }
        }
        return {operation: 'action', targetId: query.targetId, targetStamp: query.targetStamp,
          actorGeneration: raw.actorGeneration, documentId: document.documentId, action,
          ...query.query.operation === 'click' && action.status === 'requires-user'
            && action.policyReason === 'submit-control' ? {
              submissionEvidence: {dispatch:'not-dispatched', decision:'unavailable' }
            } : {},
          ...pageAlerts ? {pageAlerts} : {}, ...page ? {page} : {}};
      }
      if (query.operation === 'list') {const result = parseWorkspaceList(raw); if (!result) throw fail(); return result;}
      if (query.operation === 'adopt_current') {
        const adoption = parseWorkspaceAdoption(raw), page = adoption?.page;
        const candidate = owner.lease.currentSource();
        if (!page || candidate?.status !== 'ready' || page.targetId !== candidate.page.targetId) throw fail();
        return adoption!;
      }
      if (query.operation === 'read') {
        const alternative = controlled ? initialReadAlternative(raw, query) : undefined;
        if (alternative) {
          // Never loop. The second RPC uses the original lease, epoch and cancellation signal.
          raw = await owner.lease.workspace({...wire, targetStamp: alternative.targetStamp}, signal); check();
        }
        if (!object(raw) || !exact(raw, ['version', 'sessionId', 'profileId', 'windowId', 'tabId', 'documentId', 'url', 'title', 'capturedAt', 'text', 'truncated'], ['page'])
          || raw.version !== 1 || raw.sessionId !== request.sessionId || raw.tabId !== query.targetId
          || typeof raw.capturedAt !== 'string' || !Number.isFinite(Date.parse(raw.capturedAt))
          || typeof raw.text !== 'string' || Buffer.byteLength(raw.text, 'utf8') > 48_000 || typeof raw.truncated !== 'boolean') throw fail();
        const document = this.document({profileId: raw.profileId, windowId: raw.windowId, tabId: raw.tabId,
          documentId: raw.documentId, url: raw.url, title: raw.title}, owner.context.scope);
        if (alternative && (document.documentId !== alternative.documentId || document.url !== alternative.url))
          throw new NativeChannelError('stale-document');
        const view = parseBrowserPageView(raw.page, query.query);
        if (view.text !== raw.text) throw fail();
        return {operation: 'read', sourceId: document.tabId, documentId: document.documentId, url: document.url,
          ...alternative ? {refreshedTargetStamp: alternative.targetStamp} : {},
          title: document.title, capturedAt: raw.capturedAt, view};
      }
      const result = parseWorkspaceReceipt(raw, query.operation);
      if (!result || query.operation !== 'open' && result.targetId !== undefined && result.targetId !== query.targetId
        || query.operation === 'show' && result.targetStamp !== undefined && result.targetStamp !== query.targetStamp) throw fail();
      return result;
    } finally {void input?.dispose();owner.active--; owner.touched = Date.now();}
  }
  private async retireConversationRequests(surfaceId: string, stamp: string): Promise<void> {
    await Promise.allSettled([...this.bindings.values()].filter((binding): binding is ConversationBinding =>
      binding.purpose === 'conversation-view' && binding.surfaceId === surfaceId && binding.viewStamp === stamp)
      .map(binding => binding.lease.end()));
  }
  /** Official prompt ownership; it grants no current-page material or input. */
  async bindConversationRequest(surfaceId: string, sessionId: string, requestId: string, viewStamp: string,
    originId: string, admissionSignal?: AbortSignal, currentSourceSelector?: import('./workspace.ts').WorkspaceCurrentSourceSelector,
    selectedReferences?: readonly LinkedReadSelection[]): Promise<AbortSignal> {
    if (!conversationSessionIdentity(sessionId) || !conversationSessionIdentity(requestId)
      || !conversationViewStamp(viewStamp) || !identity(originId)
      || currentSourceSelector !== undefined && !validWorkspaceCurrentSourceSelector(currentSourceSelector)) throw fail();
    const surface = this.surface(surfaceId), context = surface.context, signal = this.signal(surface, admissionSignal);
    signal.throwIfAborted();
    if (!surface.requestOwnerSupported || !this.factory) throw new NativeChannelError('unavailable');
    if (currentSourceSelector && !surface.workspaceCurrentSourceSupported) throw new NativeChannelError('unavailable');
    if (selectedReferences?.length && !surface.referenceReadVersion) throw new NativeChannelError('unavailable');
    const check = () => {
      signal.throwIfAborted();
      if (this.closed || this.surfaces.get(surfaceId) !== surface || this.contexts.get(context.id) !== context)
        throw new NativeChannelError('canceled');
    };
    const matching = (binding: Binding | ConversationBinding): binding is ConversationBinding =>
      binding.purpose === 'conversation-view' && binding.context === context && binding.surfaceId === surfaceId
      && binding.sessionId === sessionId && binding.viewStamp === viewStamp && binding.originId === originId
      && (selectedReferences === undefined || JSON.stringify(binding.linkedSelections) === JSON.stringify(selectedReferences))
      && (!currentSourceSelector || binding.currentSourceSelector?.sourceId === currentSourceSelector.sourceId
        && binding.currentSourceSelector.sourceStamp === currentSourceSelector.sourceStamp
        && binding.currentSourceSelector.expectedSelectionStamp === currentSourceSelector.expectedSelectionStamp);
    const previous = this.bindings.get(requestId);
    if (previous && !matching(previous)) throw new NativeChannelError('scope-mismatch');
    await this.factory.verifySession(sessionId); check();
    // SID verification is an await; another purpose may have claimed the RID.
    const existing = this.bindings.get(requestId);
    if (existing && !matching(existing)) throw new NativeChannelError('scope-mismatch');
    let binding: ConversationBinding;
    let createdHere = false;
    if (existing && matching(existing)) binding = existing;
    else {
      this.pruneBindings(); check();
      const linkedSelections = Object.freeze((selectedReferences ?? []).map(source => Object.freeze({...source})));
      // v2/v3: existing local pins become read-only identities, never a
      // prefetch, current-page grant, or browser-input authorization.
      if (surface.referenceReadVersion === 2 || surface.referenceReadVersion === 3) await context.service.refresh(signal);
      const originCatalogRevision = context.service.nativeCatalogRevision;
      const localReads: readonly LinkedReadSource[] = surface.referenceReadVersion === 2 || surface.referenceReadVersion === 3
        ? context.service.registry.sharedPages(sessionId).map(document => ({context, document,
          sourceRevision: context.service.registry.sourceRevision(sessionId),
          ...context.sharedDirectoryLimit > MAX_SHARED_TABS ? {catalogRevision: context.service.nativeCatalogRevision} : {},
          ...surface.referenceReadVersion === 3 ? {referenceIdentity: context.service.registry.referenceIdentity(sessionId, document)} : {}})) : [];
      const remoteReads = linkedSelections.length ? await this.freezeLinkedReads(surface,sessionId,linkedSelections,signal,surface.referenceReadVersion === 3) : [];
      const linkedReads = Object.freeze([...localReads,...remoteReads]);
      if (linkedReads.length > context.sharedDirectoryLimit) throw new NativeChannelError('unavailable');
      const catalogRevisions = context.sharedDirectoryLimit > MAX_SHARED_TABS
        ? this.referenceCatalogBaselines(context, originCatalogRevision, linkedReads) : undefined;
      const linkedProof = linkedReads.length ? await this.referenceProof(surface,sessionId,requestId,linkedReads,signal,viewStamp) : undefined;
      if (linkedProof && linkedSelections.some(source => {
        const grant = linkedProof.grants.find(grant => grant.tabId === source.tabId);
        return !grant || source.targetStamp !== grant.targetStamp || source.targetRevision !== grant.revision;
      })) throw new NativeChannelError('stale-document');
      check();
      // Scope preparation awaits Native. A competing caller may already have
      // accepted this RID; its exact owner and frozen set must win unchanged.
      const winner = this.bindings.get(requestId);
      if (winner) {
        if (!matching(winner)) throw new NativeChannelError('scope-mismatch');
        binding = winner;
      } else {
        const sourceDirectory = surface.referenceReadVersion === 3 ? createSourceDirectory(randomUUID(), linkedReads.map(({document: d}) =>
          ({id: d.tabId, documentId: d.documentId, url: d.url, title: d.title}))) : undefined;
        const lease = new NativeBrowserNavigation<NativeConversationRequestOwner>(this.channel,
          Object.freeze({contextId: context.id, surfaceId, sessionId, requestId, purpose: 'conversation-view', viewStamp,
            ...currentSourceSelector ? {currentSource:Object.freeze({...currentSourceSelector})} : {}}),
          AbortSignal.any([context.lifetime.signal, surface.lifetime.signal]), admissionSignal,
          () => this.bindings.get(requestId) === binding && this.surfaces.get(surfaceId) === surface);
        binding = {purpose: 'conversation-view', context, surfaceId, sessionId, viewStamp, originId, lease,
          linkedReads,linkedSelections,...linkedProof ? {linkedProof} : {}, prepared: false,
          ...catalogRevisions ? {catalogRevisions} : {},
          ...sourceDirectory ? {sourceDirectory} : {},
          ...currentSourceSelector ? {currentSourceSelector:Object.freeze({...currentSourceSelector})} : {}, touched: Date.now(), active: 0};
        this.bindings.set(requestId, binding); createdHere = true;
      }
    }
    binding.active++;
    try {
      await binding.lease.ready; check();
      const actual = await this.readConversationView(surfaceId, signal); check();
      if (actual.sessionId !== sessionId || actual.stamp !== viewStamp) {
        // A verified different Native view retires this entire old epoch.
        // This is not cancellation of one caller awaiting a shared preparation.
        await this.retireConversationRequests(surfaceId, viewStamp);
        throw new NativeChannelError('stale-document');
      }
      if (this.bindings.get(requestId) !== binding || !binding.lease.available()) throw new NativeChannelError('canceled');
      if(binding.linkedReads.length && (!this.referenceV3(binding) || !binding.prepared))
        await this.checkLinkedScope(binding,requestId,signal);
      if (!binding.prepared && binding.catalogRevisions) {
        await this.closeReferenceCatalogs(binding, signal);
        check();
        if (this.bindings.get(requestId) !== binding || !binding.lease.available()) throw new NativeChannelError('canceled');
        this.checkReferenceMembership(binding, binding.linkedReads);
      }
      binding.prepared = true;
      return binding.lease.lifetime.signal;
    } catch (error) {
      if (createdHere && !binding.prepared && this.bindings.get(requestId) === binding)
        await binding.lease.end().catch(() => {});
      throw error;
    }
    finally {binding.active--; binding.touched = Date.now();}
  }
  private pruneBindings(): void {
    const removable = (row: Binding | ConversationBinding) => !row.active
      && (row.purpose === 'source-bound' || row.lease.releaseConfirmed());
    const retire = (id: string, row: Binding | ConversationBinding) => {
      if (row.purpose === 'source-bound') {
        row.workspaceLifetime?.abort(new NativeChannelError('canceled'));
        void row.browserNavigation?.end().catch(() => {});
      } else void row.lease.end().catch(() => {});
      this.bindings.delete(id);
    };
    const expired = Date.now() - 30 * 60_000;
    for (const [id, row] of this.bindings) if (removable(row) && row.touched < expired) retire(id, row);
    while (this.bindings.size >= 4096) {
      const row = [...this.bindings].find(([, value]) => removable(value));
      if (!row) throw new NativeChannelError('unavailable');
      retire(...row);
    }
  }
  async state(surfaceId: string, signal?: AbortSignal): Promise<NativeSurfaceState> {
    const surface = this.surface(surfaceId);
    const active = this.signal(surface, signal);
    if (surface.context.conversationLifecycleSupported)
      await surface.context.service.initializeConversation(this.conversationSurface(surface), active);
    const state = await surface.context.service.state(active);
    return this.surfaceProjection(surface, state, signal);
  }
  async watch(surfaceId: string, afterVersion: number, signal?: AbortSignal): Promise<NativeSurfaceState> {
    const surface = this.surface(surfaceId);
    const active = this.signal(surface, signal);
    if (surface.context.conversationLifecycleSupported)
      await surface.context.service.initializeConversation(this.conversationSurface(surface), active);
    const state = await surface.context.service.watch(afterVersion, active);
    return this.surfaceProjection(surface, state, signal);
  }
  private async surfaceProjection(surface: Surface, state: NativeSurfaceState, signal?: AbortSignal): Promise<NativeSurfaceState> {
    let projected = state;
    if (surface.workspaceCurrentSourceSupported && surface.conversationViewSupported) {
      const view = await this.readConversationView(surface.id, signal);
      projected = {...surface.context.service.projectMaterials(state, view.sessionId), materialView: view,
        canReadLinkedSources: surface.referenceReadVersion > 0};
      const current = await this.readConversationView(surface.id, signal);
      if (current.stamp !== view.stamp || current.sessionId !== view.sessionId) throw new NativeChannelError('stale-document');
    }
    return surface.workspaceSupported ? {...projected, canUseWorkspace: true,
      ...surface.context.conversationLifecycleSupported ? {conversationLifecycleVersion:1 as const} : {},
      ...surface.workspaceCurrentSourceSupported ? {canUseCurrentSource: true} : {}, ...surface.workspacePreviewSupported ? {canPreviewWorkspace: true} : {}} : projected;
  }
  /** Validate destination and source independently; never substitute a supplied SID
   * into a Native source-bound operation. Checks are repeated across awaits. */
  private async viewSource(surface: Surface, sessionId: string, selectionKey: string, gesture: BrowserViewGesture | undefined, signal: AbortSignal) {
    if (!surface.workspaceCurrentSourceSupported || !surface.conversationViewSupported) {
      if (gesture) throw new NativeChannelError('unavailable');
      await surface.context.service.selected(sessionId, selectionKey, signal);
      return {sourceSessionId: sessionId, check: async (active: AbortSignal) => {await surface.context.service.selected(sessionId, selectionKey, active);}, checkPrepared: async (active: AbortSignal) => {active.throwIfAborted();}};
    }
    if (!gesture || !object(gesture) || !exact(gesture, ['viewStamp','currentSourceKey'])
      || !conversationViewStamp(gesture.viewStamp) || !identity(gesture.currentSourceKey)) throw new NativeChannelError('stale-document');
    const checkView = async (active: AbortSignal) => {
      const view = await this.readConversationView(surface.id, active);
      if (view.sessionId !== sessionId || view.stamp !== gesture.viewStamp) throw new NativeChannelError('stale-document');
    };
    await checkView(signal);
    const state = await surface.context.service.state(signal);
    if (!state.sessionId || state.selectionKey !== selectionKey || state.currentSourceKey !== gesture.currentSourceKey) throw new NativeChannelError('stale-document');
    const sourceSessionId = state.sessionId;
    const checkPrepared = async (active: AbortSignal) => {
      await checkView(active);
      if (!surface.context.service.currentSourceSelector(gesture.currentSourceKey)) throw new NativeChannelError('stale-document');
      await checkView(active);
    };
    const check = async (active: AbortSignal) => {
      await surface.context.service.selected(sourceSessionId, selectionKey, active);
      await checkPrepared(active);
    };
    await check(signal);
    return {sourceSessionId, check, checkPrepared};
  }
  async share(surfaceId: string, sessionId: string, tabId: string, enabled: boolean, selectionKey: string, signal?: AbortSignal, sourceSelectionId?: string, gesture?: BrowserViewGesture): Promise<NativeSurfaceState> {
    if (!identity(sessionId) || !identity(tabId) || typeof enabled !== 'boolean' || !identity(selectionKey)
      || sourceSelectionId !== undefined && (!identity(sourceSelectionId) || !enabled)) return Promise.reject(fail());
    const surface = this.surface(surfaceId); signal?.throwIfAborted(); surface.context.lifetime.signal.throwIfAborted();
    const owner = !sourceSelectionId && (gesture || surface.workspaceCurrentSourceSupported && surface.conversationViewSupported)
      ? await this.viewSource(surface, sessionId, selectionKey, gesture, this.signal(surface, signal)) : undefined;
    // Only a still-pending, native-frozen quote can identify the source of an
    // automatic share. UI-supplied page metadata never grants access.
    const source = sourceSelectionId === undefined ? undefined : await this.captureSelection(surfaceId, sessionId, selectionKey, signal, sourceSelectionId);
    if (source && source.document.tabId !== tabId) throw new NativeChannelError('scope-mismatch');
    // A live UI authorizes admission. Its lifetime cannot undo an accepted
    // window mutation after Native has already applied its acknowledgement.
    if (owner && sourceSelectionId) throw new NativeChannelError('scope-mismatch');
    const state = await surface.context.service.share(sessionId, tabId, enabled, selectionKey, surface.context.lifetime.signal,
      source ? { id: source.selectionId, document: source.document } : undefined,
      owner ? {sourceSessionId:owner.sourceSessionId,check:owner.checkPrepared} : undefined);
    return this.surfaceProjection(surface, state, signal);
  }
  async newConversation(surfaceId: string, sessionId: string, selectionKey: string, signal?: AbortSignal): Promise<NativeSurfaceState> {
    if (!identity(sessionId) || !identity(selectionKey)) throw fail();
    const surface = this.surface(surfaceId); signal?.throwIfAborted(); surface.context.lifetime.signal.throwIfAborted();
    if (surface.context.conversationLifecycleSupported) throw new NativeChannelError('unavailable');
    return surface.context.service.newConversation(sessionId, selectionKey, surface.context.lifetime.signal);
  }
  async openHistory(surfaceId: string, sessionId: string, selectionKey: string, signal?: AbortSignal,
    expected?: { sessionId: string; version: number }, fromSharedOffer = false): Promise<void> {
    if (!identity(sessionId) || !identity(selectionKey)) throw fail();
    const surface = this.surface(surfaceId); signal?.throwIfAborted(); surface.context.lifetime.signal.throwIfAborted();
    await surface.context.service.openHistory(sessionId, selectionKey, surface.context.lifetime.signal, expected, fromSharedOffer);
  }
  async openSettings(surfaceId: string, signal?: AbortSignal): Promise<void> {
    const surface = this.surface(surfaceId);
    await this.channel.request('context/open-settings', { contextId: surface.context.id, surfaceId }, this.signal(surface, signal));
  }
  async openBranch(surfaceId: string, sessionId: string, selectionKey: string, signal: AbortSignal,
    expected: {sessionId: string; version: number}): Promise<NativeSurfaceState> {
    if (!identity(sessionId)||!identity(selectionKey))throw fail();
    const surface=this.surface(surfaceId);
    return surface.context.service.openBranch(sessionId,selectionKey,this.signal(surface,signal),expected);
  }
  async openLink(surfaceId: string, sessionId: string, url: string, selectionKey: string, signal?: AbortSignal): Promise<void> {
    const target = normalizeBrowserLink(url);
    if (!identity(sessionId) || !identity(selectionKey) || target === undefined) throw fail();
    const surface = this.surface(surfaceId); signal?.throwIfAborted(); surface.context.lifetime.signal.throwIfAborted();
    await surface.context.service.openLink(sessionId, target, selectionKey, surface.context.lifetime.signal);
  }
  async showWorkspaceLink(surfaceId: string, sessionId: string, stamp: string, url: string, signal?: AbortSignal, newTab = false): Promise<void> {
    const target = normalizeBrowserLink(url), surface = this.surface(surfaceId);
    if (!conversationSessionIdentity(sessionId) || !conversationViewStamp(stamp) || target === undefined || !surface.workspaceSupported)
      throw new NativeChannelError('unavailable');
    const active = this.signal(surface, signal), service = surface.context.service;
    const version = service.sharingVersion;
    const candidates = service.workspaceLinkCandidates(sessionId, target);
    const result = await this.channel.request('context/open-link', {contextId: surface.context.id, surfaceId,
      sessionId, viewStamp: stamp, url: target, ...(newTab ? {newTab: true} : {})}, active);
    if (!object(result) || !exact(result, ['tabId']) || !identity(result.tabId)) throw fail();
    const tabId = result.tabId, documentId = candidates.get(tabId);
    // New user-link tabs already carry their own native creation intent.
    if (!documentId || !surface.workspaceCurrentSourceSupported || !surface.conversationViewSupported) return;
    try {
      const state = await service.state(active);
      if (!state.selectionKey || !state.currentSourceKey || state.activeTabId !== tabId ||
          state.document?.documentId !== documentId || state.document.url !== target ||
          service.registry.sharedTabs(sessionId).length >= service.sharedDirectoryLimit) return;
      const owner = await this.viewSource(surface, sessionId, state.selectionKey,
        {viewStamp: stamp, currentSourceKey: state.currentSourceKey}, active);
      await service.share(sessionId, tabId, true, state.selectionKey, active, undefined, {
        sourceSessionId: owner.sourceSessionId,
        async check(signal) {
          await owner.checkPrepared(signal);
          if (service.sharingVersion !== version || service.workspaceLinkCandidates(sessionId, target).get(tabId) !== documentId)
            throw new NativeChannelError('stale-document');
        },
      });
    } catch (error) {
      // The show already succeeded. A late or refused share cannot replay the
      // click, change the selected chat, or publish speculative membership.
      if (!(error instanceof NativeChannelError) || active.aborted) throw error;
      service.changed();
    }
  }
  // The native broker shares one screenshot slot per window. Revalidate
  // the caller's view inside the slot and release it before user interaction.
  private readonly captures = new WeakMap<WindowContext, Promise<void>>();
  private withCaptureSlot<T>(context: WindowContext, signal: AbortSignal, work: () => Promise<T>): Promise<T> {
    signal.throwIfAborted();
    const previous = this.captures.get(context) ?? Promise.resolve();
    // A canceled waiter can return immediately, but its successor still
    // waits for the current owner. Never abandon a capture already admitted.
    const waiting = Promise.withResolvers<T>();
    const cancel = () => waiting.reject(signal.reason);
    signal.addEventListener('abort', cancel, {once: true});
    const result = previous.then(() => {
      signal.removeEventListener('abort', cancel);
      signal.throwIfAborted();
      return work();
    });
    this.captures.set(context, result.then(() => undefined, () => undefined));
    result.then(waiting.resolve, waiting.reject);
    return waiting.promise;
  }
  async workspacePreview(surfaceId: string, sessionId: string, stamp: string,
    query: WorkspacePreviewQuery, signal?: AbortSignal): Promise<WorkspacePreviewResult> {
    const surface = this.surface(surfaceId);
    if (!conversationSessionIdentity(sessionId) || !conversationViewStamp(stamp)
      || !validWorkspacePreviewQuery(query) || !surface.workspacePreviewSupported) throw new NativeChannelError('unavailable');
    const active = this.signal(surface, signal);
    const check = async () => {
      const view = await this.readConversationView(surfaceId, active);
      if (view.sessionId !== sessionId || view.stamp !== stamp) throw new NativeChannelError('stale-document');
      active.throwIfAborted();
    };
    const request = async () => {
      await check();
      const raw = await this.channel.request('context/workspace-preview', {contextId: surface.context.id,
        surfaceId, sessionId, viewStamp: stamp, ...query}, active);
      const result = parseWorkspacePreview(raw, query);
      if (!result) throw fail();
      await check();
      return result;
    };
    return query.operation === 'capture' ? this.withCaptureSlot(surface.context, active, request) : request();
  }
  async captureSelection(surfaceId: string, sessionId: string, selectionKey: string, signal?: AbortSignal, intentId?: string): Promise<BrowserSelection> {
    if (!identity(sessionId) || !identity(selectionKey) || intentId !== undefined && !identity(intentId)) throw fail();
    const surface = this.surface(surfaceId); const active = this.signal(surface, signal);
    const selected = await surface.context.service.selected(sessionId, selectionKey, active);
    const state = await surface.context.service.state(active);
    if (!state.canCaptureSelection) throw new NativeChannelError('unsupported-page');
    const document = state.document;
    if (state.sessionId !== sessionId || state.selectionKey !== selectionKey || !document || document.tabId !== selected.tabId) throw new NativeChannelError('stale-document');
    if (intentId && !state.pendingSelectionIds?.includes(intentId)) throw new NativeChannelError('stale-document');
    if (intentId) await surface.context.service.rememberQuoteGesture(sessionId, selectionKey, intentId, document, active);
    const raw = await this.channel.request('context/selection', { contextId: surface.context.id, sessionId, document, ...intentId ? { intentId } : {} }, active);
    const quote = parseBrowserSelection(raw, sessionId);
    if (!sameDocument(quote.document, document) || intentId !== undefined && quote.selectionId !== intentId) throw fail();
    await surface.context.service.selected(sessionId, selectionKey, active);
    const current = await surface.context.service.state(active);
    if (!current.document || !sameDocument(current.document, document)) throw new NativeChannelError('stale-document');
    active.throwIfAborted(); return quote;
  }
  async acknowledgeSelection(surfaceId: string, sessionId: string, selectionKey: string, intentId: string, signal?: AbortSignal): Promise<void> {
    if (!identity(sessionId) || !identity(selectionKey) || !identity(intentId)) throw fail();
    const surface = this.surface(surfaceId); const active = this.signal(surface, signal);
    await surface.context.service.selected(sessionId, selectionKey, active);
    const state = await surface.context.service.state(active);
    if (!state.document || state.sessionId !== sessionId || state.selectionKey !== selectionKey) throw new NativeChannelError('stale-document');
    const result = await this.channel.request('context/ack-selection', { contextId: surface.context.id, sessionId, document: state.document, intentId }, active);
    if (!object(result) || !exact(result, ['accepted']) || result.accepted !== true) throw fail();
  }
  /** User-controlled region selector. Each RPC is short; the whole gesture has a bounded lifetime. */
  async captureRegion(surfaceId: string, sessionId: string, selectionKey: string, signal?: AbortSignal, gesture?: BrowserViewGesture): Promise<BrowserRegionCapture> {
    if (!identity(sessionId) || !identity(selectionKey)) throw fail();
    const surface = this.surface(surfaceId);
    const active = AbortSignal.any([this.signal(surface, signal), AbortSignal.timeout(120_000)]);
    const scope = await this.viewSource(surface, sessionId, selectionKey, gesture, active);
    const sourceSessionId = scope.sourceSessionId;
    const state = await surface.context.service.state(active);
    if (!state.canCaptureRegion) throw new NativeChannelError('unsupported-page');
    const document = state.captureDocument;
    if (!document || state.sessionId !== sourceSessionId || state.selectionKey !== selectionKey) throw new NativeChannelError('stale-document');
    const owner = { contextId: surface.context.id, surfaceId, sessionId: sourceSessionId };
    let captureId: string | undefined;
    let result: BrowserRegionCapture;
    try {
      const begun = await this.withCaptureSlot(surface.context, active, async () => {
        await scope.check(active);
        return this.channel.request('context/capture-begin', { ...owner, document }, active);
      });
      if (!object(begun) || !exact(begun, ['captureId']) || !identity(begun.captureId)) throw fail();
      captureId = begun.captureId;
      let manifest: BrowserCaptureManifest | undefined;
      while (!manifest) {
        active.throwIfAborted();
        await scope.check(active);
        const status = await this.channel.request('context/capture-status', { ...owner, captureId }, active);
        if (!object(status) || status.captureId !== captureId) throw fail();
        if (status.state === 'ready' && exact(status, ['captureId', 'state', 'manifest'])) {
          manifest = parseCaptureManifest(status.manifest, captureId, sourceSessionId, document);
        } else if (status.state === 'pending' && exact(status, ['captureId', 'state'])) {
          await delay(250, undefined, { signal: active });
        } else if (status.state === 'canceled' && exact(status, ['captureId', 'state', 'reason'])
          && ['canceled', 'stale-document', 'viewport-changed', 'timeout', 'capture-too-large', 'unavailable'].includes(String(status.reason))) {
          throw new NativeChannelError(String(status.reason));
        } else throw fail();
      }
      const data = await readCaptureBytes(this.channel,'context/capture-read',{...owner,captureId},manifest,active);
      await scope.check(active);
      const current = await surface.context.service.state(active);
      if (!current.captureDocument || !sameDocument(current.captureDocument, document)) throw new NativeChannelError('stale-document');
      active.throwIfAborted();
      result = { manifest, data };
    } finally {
      // Release is cleanup only; it must not reuse an aborted user gesture signal.
      if (captureId && this.channel.available) await this.channel.request('context/capture-release', { ...owner, captureId }, AbortSignal.timeout(2000)).catch(() => {});
    }
    // Cleanup is also an await; an old destination must not receive bytes
    // merely because its page remained unchanged during release.
    await scope.check(active);
    active.throwIfAborted();
    return result;
  }
  async beginRegions(surfaceId: string, sessionId: string, selectionKey: string, maxRegions: number, signal?: AbortSignal, gesture?: BrowserViewGesture): Promise<NativeRegionPicker> {
    if (!identity(sessionId) || !identity(selectionKey) || !Number.isSafeInteger(maxRegions) || maxRegions < 1 || maxRegions > IMAGE_INPUT_LIMITS.maxImagesPerMessage) throw fail();
    const surface = this.surface(surfaceId), lifetime = this.signal(surface), active = this.signal(surface, signal);
    return this.withCaptureSlot(surface.context, active, async () => {
      const scope = await this.viewSource(surface, sessionId, selectionKey, gesture, active), sourceSessionId = scope.sourceSessionId;
      const state = await surface.context.service.state(active), document = state.captureDocument;
      if (!state.canCaptureMultipleRegions || !document || state.sessionId !== sourceSessionId || state.selectionKey !== selectionKey) throw new NativeChannelError('stale-document');
      const current = async (signal: AbortSignal) => {
        await scope.check(signal);
        const now = await surface.context.service.state(signal);
        if (!now.captureDocument || !sameDocument(now.captureDocument, document)) throw new NativeChannelError('stale-document');
        await scope.checkPrepared(signal);
      };
      const owner = { contextId: surface.context.id, surfaceId, sessionId: sourceSessionId };
      const raw = await this.channel.request('context/capture-begin', { ...owner, document, maxRegions }, active);
      if (!object(raw) || !exact(raw, ['captureId']) || !identity(raw.captureId)) throw fail();
      const captureId = raw.captureId;
      return regionPicker({ captureId, sessionId: sourceSessionId, attachmentSessionId: sessionId, document, maxRegions, signal: lifetime, current,
        request: (method, extra, signal) => this.channel.request(method, { ...owner, captureId, ...extra }, signal) });
    });
  }
  async bindPrompt(surfaceId: string | undefined, sessionId: string, requestId: string, selectionKey?: string, selectionOnly = false,
    origin?: { readonly id: string; readonly signal: AbortSignal },
    linkedSources: readonly LinkedReadSelection[] = [], admissionSignal?: AbortSignal): Promise<void> {
    if (!identity(sessionId) || !identity(requestId)) throw fail();
    if (this.bindings.get(requestId)?.purpose === 'conversation-view') throw new NativeChannelError('scope-mismatch');
    const surface = surfaceId === undefined ? undefined : this.surface(surfaceId);
    // Modern windows admit prompts only through their exact Native ViewOwner.
    // Physical source correlation is still used by capture, never as chat admission.
    if (surface?.context.conversationLifecycleSupported) throw new NativeChannelError('scope-mismatch');
    const selection = surface ? await surface.context.service.selected(sessionId, selectionKey, this.signal(surface, admissionSignal)) : undefined;
    const context = surface?.context; const tabId = selection?.tabId;
    let linkedReads: readonly LinkedReadSource[] = [];
    let linkedProof: LinkedReadProof | undefined;
    if (linkedSources.length) {
      if (!origin || !tabId || !surface?.context.linkedReadSupported || selectionOnly) throw new NativeChannelError('scope-mismatch');
      const signal = this.signal(surface, origin.signal);
      linkedReads = await this.freezeLinkedReads(surface, sessionId, linkedSources, signal);
      // Refresh the source selection before the final atomic Native check.
      // That check must also see any target revocation during this await.
      await surface.context.service.selected(sessionId, selectionKey, signal);
      if (linkedReads.length + surface.context.service.registry.sharedTabs(sessionId).length > MAX_SHARED_TABS) throw fail();
      linkedProof = await this.linkedReadScope(surface, tabId, sessionId, requestId, linkedReads, signal);
      const { grants } = linkedProof;
      if (linkedSources.some((source, index) => source.targetStamp !== grants[index]!.targetStamp || source.targetRevision !== grants[index]!.revision)) {
        throw new NativeChannelError('stale-document');
      }
    }
    const installed = this.bindings.get(requestId);
    if (installed?.purpose === 'conversation-view') throw new NativeChannelError('scope-mismatch');
    const old = installed;
    if (old) {
      if (old.context !== context || old.surfaceId !== surfaceId || old.origin?.id !== origin?.id || old.tabId !== tabId || old.sessionId !== sessionId || old.selectionOnly !== selectionOnly) throw new NativeChannelError('scope-mismatch');
      if (JSON.stringify(old.linkedProof) !== JSON.stringify(linkedProof) || old.linkedReads.length !== linkedReads.length || old.linkedReads.some((source, index) => {
        const next = linkedReads[index]!;
        return source.context !== next.context || source.sourceRevision !== next.sourceRevision || !sameDocument(source.document, next.document);
      })) throw new NativeChannelError('stale-document');
      old.touched = Date.now(); this.bindings.delete(requestId); this.bindings.set(requestId, old);
      await old.browserNavigation?.ready; return;
    }
    if (this.closed) throw new NativeChannelError('service-lost');
    this.pruneBindings();
    const messagePage = context && tabId ? Object.freeze(context.service.messagePage(tabId, sessionId)) : undefined;
    if (context && tabId) context.service.claimConversation(tabId, sessionId);
    const binding: Binding = { purpose: 'source-bound', context, surfaceId, origin, tabId, sessionId, messagePage, selectionOnly, linkedReads, linkedProof,
      linkedReady: !!linkedProof,
      actionsEligible: !selectionOnly && context?.actionsSupported === true,
      sharingVersion: context?.service.sharingVersion ?? 0,
      sourceRevision: context?.service.registry.sourceRevision(sessionId) ?? 0, touched: Date.now(), active: 0 };
    this.bindings.set(requestId, binding);
    if (context?.browserNavigationVersion && surface && tabId && !selectionOnly) {
      const anchor = context.service.navigationAnchor(sessionId, tabId); if (!anchor) throw fail();
      const parent = AbortSignal.any([context.lifetime.signal, surface.lifetime.signal, ...origin ? [origin.signal] : []]);
      const navigation: NativeBrowserNavigation = new NativeBrowserNavigation(this.channel, {contextId: context.id, surfaceId: surface.id,
        sessionId, requestId, ...anchor}, parent, admissionSignal,
        () => this.sourceBinding(requestId)?.browserNavigation === navigation && this.sourceBinding(requestId)?.context === context
          && this.sourceBinding(requestId)?.tabId === tabId && this.surfaces.get(surface.id) === surface, context.browserNavigationVersion);
      binding.browserNavigation = navigation; binding.active++;
      try {await navigation.ready;}
      finally {binding.active--; binding.touched = Date.now();}
    }
  }
  browserNavigationAvailable(sessionId: string, requestId: string): boolean {
    const binding = this.sourceBinding(requestId);
    return binding?.sessionId === sessionId && !binding.browserInfoEnded && binding.browserNavigation?.available() === true;
  }
  browserTabCommandsAvailable(sessionId:string,requestId:string):boolean{
    return this.sourceBinding(requestId)?.context?.tabCommandsSupported===true&&this.browserNavigationAvailable(sessionId,requestId);
  }
  browserTabInfoAvailable(sessionId:string,requestId:string):boolean{
    const binding=this.sourceBinding(requestId),context=binding?.context,nav=binding?.browserNavigation;
    const surface=binding?.surfaceId?this.surfaces.get(binding.surfaceId):undefined;
    return !this.closed&&binding?.sessionId===sessionId&&!binding.browserInfoEnded&&!!context&&context.tabCommandsSupported&&!!nav
      &&!!surface&&surface.context===context&&this.contexts.get(context.id)===context
      &&!surface.lifetime.signal.aborted&&!context.lifetime.signal.aborted&&!binding.origin?.signal.aborted
      &&context.service.browserCommandSelectionCurrent(sessionId,nav.owner.expectedSelectionStamp);
  }
  private browserTabMetadata(context:WindowContext,sessionId:string):readonly BrowserTabCandidate[]{
    return Object.freeze(context.service.browserCommandTabs(sessionId).flatMap(tab=>{
      const displayUrl=browserNavigationDisplayUrl(tab.url);if(!displayUrl)return [];
      return [Object.freeze({sourceId:tab.tabId,title:tab.title,displayUrl,active:context.service.isActiveTab(tab.tabId),closeCandidate:tab.bindingSessionId===sessionId
        &&tab.creation.kind==='assistant-task'&&tab.creation.userInitiated===false})];
    }));
  }
  browserTabsSnapshot(sessionId:string,requestId:string):readonly BrowserTabCandidate[]|undefined{
    const binding=this.sourceBinding(requestId),context=binding?.context,nav=binding?.browserNavigation;
    if(!context||!nav||!this.browserTabInfoAvailable(sessionId,requestId)
      ||!context.background.ready||context.background.running||context.background.dirty
      ||!context.service.browserCommandSelectionCurrent(sessionId,nav.owner.expectedSelectionStamp))return;
    return this.browserTabMetadata(context,sessionId);
  }
  private async refreshBrowserMetadata(context:WindowContext,signal:AbortSignal){
    context.background.ready=false;
    try{await context.service.refresh(signal);}catch(error){context.background.ready=false;throw error;}
    if(this.contexts.get(context.id)===context&&!context.lifetime.signal.aborted&&!context.background.running&&!context.background.dirty)
      context.background.ready=true;
  }
  private tabCommandBinding(request:BrowserContextPreparation){
    const binding=this.sourceBinding(request.requestId);
    request.signal.throwIfAborted();
    if(!binding?.context||!binding.browserNavigation||!this.browserTabCommandsAvailable(request.sessionId,request.requestId))throw new NativeChannelError('unavailable');
    return {binding,context:binding.context,navigation:binding.browserNavigation};
  }
  private tabInfoBinding(request:BrowserContextPreparation){
    request.signal.throwIfAborted();
    const binding=this.sourceBinding(request.requestId),context=binding?.context;
    const surface=binding?.surfaceId?this.surfaces.get(binding.surfaceId):undefined;
    if(!binding||!context||!surface||!this.browserTabInfoAvailable(request.sessionId,request.requestId))throw new NativeChannelError('unavailable');
    const signal=AbortSignal.any([request.signal,surface.lifetime.signal,context.lifetime.signal,...binding.origin?[binding.origin.signal]:[]]);
    const check=()=>{
      signal.throwIfAborted();
      if(this.sourceBinding(request.requestId)!==binding||this.surfaces.get(surface.id)!==surface
        ||this.contexts.get(context.id)!==context||!this.browserTabInfoAvailable(request.sessionId,request.requestId))
        throw new NativeChannelError('canceled');
    };
    check();return {binding,context,surface,signal,check};
  }
  async browserTabs(request:BrowserContextPreparation):Promise<readonly BrowserTabCandidate[]>{
    const {context,signal,check}=this.tabInfoBinding(request);await this.refreshBrowserMetadata(context,signal);
    check();
    return this.browserTabMetadata(context,request.sessionId);
  }
  async closeWorkspaceTabs(request: BrowserContextPreparation, ids: readonly string[], callId: string,
      confirm: 'assistant-owned' | ((signal: AbortSignal, answer: () => Promise<ActionApprovalDecision>) => Promise<ActionApprovalDecision>)) {
    if (!ids.length || ids.length > 10 || new Set(ids).size !== ids.length || !ids.every(identity) || !submissionCallId(callId))
      throw fail();
    const owner = this.bindings.get(request.requestId), respond = this.approvalResponder;
    if (owner?.purpose !== 'conversation-view' || !owner.context.tabCommandsSupported || (confirm !== 'assistant-owned' && !respond) ||
        !this.workspaceAvailable(request.sessionId, request.requestId)) throw new NativeChannelError('unavailable');
    const {lease, context, surfaceId, originId} = owner;
    const signal = AbortSignal.any([request.signal, lease.lifetime.signal, context.lifetime.signal]);
    const snapshot = parseWorkspaceList(await lease.workspace({operation: 'list'}, signal));
    const targets = ids.map(sourceId => {
      const page = snapshot?.pages.find(p => p.targetId === sourceId);
      if (!page) throw new NativeChannelError('scope-mismatch');
      return {sourceId, stamp: page.targetStamp};
    });
    signal.throwIfAborted();
    // Keep the non-mutating prepare reply available for ticket cleanup if the turn stops in flight.
    const prepareSignal = AbortSignal.any([lease.lifetime.signal, context.lifetime.signal, AbortSignal.timeout(2000)]);
    const prepared = parsePreparedBrowserTabsClose(await lease.workspace({operation: 'prepare-workspace-close', targets, callId}, prepareSignal));
    const ticket = {challenge: prepared.challenge, callId};
    let dispatched = false;
    try {
      if (prepared.targets.length !== targets.length ||
          prepared.targets.some((row,i) => row.sourceId !== targets[i]!.sourceId || row.stamp !== targets[i]!.stamp)) throw fail();
      // Native validates workspace ownership and stamps at preparation and dispatch.
      if (confirm !== 'assistant-owned') {
        const decision = await confirm(signal, () => respond!(originId, surfaceId, {
          sessionId: request.sessionId, requestId: request.requestId, browserTabsClose: prepared, signal,
        }));
        if (decision.outcome !== 'allowed-once' || decision.grantScope !== undefined)
          return {status: 'not-dispatched' as const, approvalOutcome: decision.outcome};
      }
      signal.throwIfAborted();
      if (this.bindings.get(request.requestId) !== owner) throw new NativeChannelError('scope-mismatch');
      dispatched = true;
      const receipt = parseBrowserTabsCloseReceipt(await lease.workspace({operation: 'workspace-close', ...ticket}, signal), ids);
      this.scheduleRefresh(context);
      return receipt;
    } finally {
      if (!dispatched) await lease.workspace({operation: 'discard-workspace-close', ...ticket}, AbortSignal.timeout(2000)).catch(() => {});
    }
  }
  async prepareBrowserTabsClose(request:BrowserContextPreparation,sourceIds:readonly string[],callId:string):Promise<PreparedBrowserTabsClose>{
    if(!sourceIds.length||sourceIds.length>10||new Set(sourceIds).size!==sourceIds.length||!sourceIds.every(identity)||!submissionCallId(callId))throw fail();
    const {context,navigation}=this.tabCommandBinding(request);await this.refreshBrowserMetadata(context,request.signal);
    const tabs=context.service.browserCommandTabs(request.sessionId),targets=sourceIds.map(sourceId=>{
      const tab=tabs.find(t=>t.tabId===sourceId);
      if(!tab||tab.bindingSessionId!==request.sessionId||tab.creation.kind!=='assistant-task'||tab.creation.userInitiated!==false)throw new NativeChannelError('scope-mismatch');
      return {sourceId,stamp:tab.navigationStamp!};
    });
    this.tabCommandBinding(request);
    const prepared=parsePreparedBrowserTabsClose(await navigation.tabCommand({operation:'prepare-close',targets,callId},request.signal,()=>this.endActions(request.sessionId,request.requestId)));
    if(prepared.targets.length!==targets.length||prepared.targets.some((row,i)=>row.sourceId!==targets[i]!.sourceId||row.stamp!==targets[i]!.stamp))throw fail();
    return prepared;
  }
  async closeBrowserTabs(request:BrowserContextPreparation,prepared:PreparedBrowserTabsClose,callId:string){
    const {navigation,context}=this.tabCommandBinding(request);
    // The regular Native catalog watch reconciles removals. A later refresh
    // failure must not erase an already confirmed close or invite a replay.
    const result=parseBrowserTabsCloseReceipt(await navigation.tabCommand({operation:'close',challenge:prepared.challenge,callId},request.signal),prepared.targets.map(t=>t.sourceId));
    this.scheduleRefresh(context);
    if(result.results.some(row=>row.sourceId===navigation.owner.sourceId&&(row.status==='closed'||row.status==='close-requested')))
      void navigation.end().catch(()=>{});
    return result;
  }
  async discardBrowserTabsClose(request:BrowserContextPreparation,prepared:PreparedBrowserTabsClose,callId:string){
    const {navigation}=this.tabCommandBinding(request);
    const raw=await navigation.tabCommand({operation:'discard-close',challenge:prepared.challenge,callId},request.signal);
    if(!object(raw)||!exact(raw,['discarded'])||raw.discarded!==true)throw fail();
  }
  async downloadBrowserTab(request:BrowserContextPreparation,sourceId:string,url?:string){
    const {binding,navigation,context}=this.tabCommandBinding(request);await this.refreshBrowserMetadata(context,request.signal);
    if(url!==undefined){
      let destination:URL;try{destination=new URL(url);}catch{throw new NativeChannelError('invalid-target');}
      if((context.browserNavigationVersion??0)<3||url.length>4096||/[\u0000-\u001f\u007f]/.test(url)
        ||!['http:','https:'].includes(destination.protocol)||destination.username||destination.password)
        throw new NativeChannelError('invalid-target');
    }
    const tab=context.service.browserCommandTabs(request.sessionId).find(t=>t.tabId===sourceId);if(!tab)throw new NativeChannelError('not-shared');
    const signal = AbortSignal.any([request.signal, navigation.lifetime.signal, ...binding.origin ? [binding.origin.signal] : []]);
    await this.confirmResourceDownload(binding, request, signal, url ?? tab.url);
    if (this.tabCommandBinding(request).navigation !== navigation ||
      !context.service.browserCommandTabs(request.sessionId).some(t => t.tabId === sourceId && t.navigationStamp === tab.navigationStamp))
      throw new NativeChannelError('stale-document', 'not-dispatched');
    // DownloadManager starts independent file IO; it sends no page input and
    // must not permanently retire this request's otherwise valid CU runner.
    return parseBrowserDownloadReceipt(await navigation.tabCommand({operation:'download',sourceId,stamp:tab.navigationStamp!,...url!==undefined?{url}:{}},signal),sourceId);
  }
  async browserDownloadStatus(request:BrowserContextPreparation,guid:string){
    if(!identity(guid))throw fail();
    const scope=this.tabInfoBinding(request);
    const raw=(scope.context.browserNavigationVersion??0)>=3
      ?await this.channel.request('context/download-status',{contextId:scope.context.id,surfaceId:scope.surface.id,
        sessionId:request.sessionId,requestId:request.requestId,guid},scope.signal)
      :await this.tabCommandBinding(request).navigation.tabCommand({operation:'download-status',guid},scope.signal);
    scope.check();
    const result=parseBrowserDownloadReceipt(raw);
    if(!('guid'in result)||result.guid!==guid)throw fail();
    return result;
  }
  browserNavigationVersion(sessionId: string, requestId: string): 1 | 2 | 3 | undefined {
    const binding = this.sourceBinding(requestId);
    return binding?.sessionId === sessionId ? binding.context?.browserNavigationVersion : undefined;
  }
  browserNavigationUsed(sessionId: string, requestId: string): boolean {
    const binding = this.sourceBinding(requestId); return binding?.sessionId === sessionId && binding.browserNavigation?.wasUsed === true;
  }
  browserNavigationActivationAvailable(sessionId: string, requestId: string, sourceId: string): boolean {
    const binding = this.sourceBinding(requestId);
    return !!binding?.context && this.browserNavigationAvailable(sessionId, requestId) && !!binding.tabId
      && !!binding.context.service.navigationTarget(sessionId, requestId, sourceId, binding.tabId, false);
  }
  async navigateBrowser(request: BrowserContextPreparation & {sourceId?: string; url: string; target?: 'current' | 'new'}, options?: BrowserExecutionOptions): Promise<BrowserNavigationReceipt> {
    const original = this.sourceBinding(request.requestId);
    if (original?.sessionId !== request.sessionId || !original.browserNavigation || original.firstActionNavigation)
      throw new NativeChannelError('unavailable');
    const navigation = original.browserNavigation;
    let binding = original;
    let copiedActiveOwner: Binding | undefined;
    let before: BrowserContinuationSource | undefined;
    let readBefore: BrowserReadbackSource | undefined;
    const firstSource = this.firstActionUnopened(binding) && this.actionToolsAvailable(request.sessionId, request.requestId)
      ? this.browserReadbackSource(request, binding) : undefined;
    const firstAction = firstSource ? {token: Symbol('first-action-navigation'), before: firstSource} : undefined;
    // Claim before any await; parallel CU or a second nav cannot enter this handoff.
    if (firstAction) binding.firstActionNavigation = firstAction.token;
    let firstPreflight = false, firstRenewed = false, firstPreparationCancelled = false;
    binding.active++;
    try {
      const result = await navigation.navigate(request, async () => {
        if (firstAction) {
          firstPreflight = true;
          const now = this.browserReadbackSource(request, binding);
          if (this.sourceBinding(request.requestId) !== binding || binding.firstActionNavigation !== firstAction.token
            || !this.firstActionUnopened(binding) || !now || now.grantRevision !== firstAction.before.grantRevision
            || now.sharingVersion !== firstAction.before.sharingVersion || now.selectionStamp !== firstAction.before.selectionStamp
            || !sameDocument(now.document, firstAction.before.document) || !sameDocuments(now.documents, firstAction.before.documents))
            throw new NativeChannelError('stale-document');
          readBefore = firstAction.before;
          return; // There is no old CU owner or permission to stop or continue.
        }
        const pendingNavigation = binding.navigation;
        if (pendingNavigation && (binding.context?.browserNavigationVersion??0) >= 2
          && pendingNavigation.sourceId === binding.tabId && binding.tabId === navigation.owner.sourceId
          && (request.sourceId === undefined || request.sourceId === binding.tabId)
          && binding.actionAuthorized && binding.actionOpened && !binding.actionEnded
          && this.sourceBinding(request.requestId) === binding) {
          request.signal.throwIfAborted(); options?.preparationSignal?.throwIfAborted();
          const prior = binding, context = binding.context;
          const surface = this.surfaces.get(prior.surfaceId ?? '');
          const sameOwner = (candidate: Binding | undefined): candidate is Binding => !!candidate
            && candidate.sessionId === request.sessionId && candidate.context === context
            && candidate.surfaceId === prior.surfaceId && candidate.origin === prior.origin
            && candidate.tabId === prior.tabId && candidate.browserNavigation === navigation;
          const signal = options?.preparationSignal
            ? AbortSignal.any([request.signal, options.preparationSignal]) : request.signal;
          try {
            // A trusted event may arrive after pre-step prepared the model's
            // scope. Consume its existing ACK/read grant before ending old CU.
            await this.refreshActionContext({...request, signal});
          } finally {
            // Refresh copies active into its candidate. Return this operation's
            // count to that same owner's installed binding, including failure.
            const candidate = this.sourceBinding(request.requestId);
            if (sameOwner(candidate)) binding = candidate;
          }
          request.signal.throwIfAborted(); options?.preparationSignal?.throwIfAborted();
          if (binding === prior || this.sourceBinding(request.requestId) !== binding || !sameOwner(binding)
            || binding.navigation || binding.actionEnded || !binding.actionAuthorized || !binding.actionOpened
            || !surface || this.surfaces.get(binding.surfaceId ?? '') !== surface)
            throw new NativeChannelError('stale-document');
        }
        const context = binding.context, documents = binding.documents;
        const document = documents?.find(row => row.tabId === binding.tabId);
        const anchor = context && binding.tabId ? context.service.navigationAnchor(request.sessionId, binding.tabId) : undefined;
        readBefore = this.browserReadbackSource(request, binding);
        if (context && (context.browserNavigationVersion??0) >= 2 && request.target !== 'new' && document && documents && anchor
          && binding.actionOpened && binding.actionAuthorized && binding.permissionRevision !== undefined && !binding.navigation
          && this.actionToolsAvailable(request.sessionId, request.requestId) && this.sourceBinding(request.requestId) === binding
          && context.service.sharingVersion === binding.sharingVersion && sameDocuments(documents, context.service.registry.sharedPages(request.sessionId))) {
          await binding.actionOpened;
          if (binding.actionEnded || this.sourceBinding(request.requestId) !== binding || binding.navigation
            || context.service.sharingVersion !== binding.sharingVersion
            || context.service.navigationAnchor(request.sessionId, document.tabId)?.expectedSelectionStamp !== anchor.expectedSelectionStamp
            || !sameDocuments(documents, context.service.registry.sharedPages(request.sessionId)))
            throw new NativeChannelError('canceled');
          before = {document, documents, permissionRevision: binding.permissionRevision,
            sharingVersion: context.service.sharingVersion, selectionStamp: anchor.expectedSelectionStamp};
          // Native v2 owns the nonterminal physical stop inside this same RPC.
          // action-end here would revoke the original task permission.
        } else await this.retireActions(request.sessionId, request.requestId);
      }, options);
      if (before) {
        const noOp = result.receipt.operation === 'navigate' && result.receipt.sourceId === binding.tabId
          && result.receipt.dispatch === 'not-dispatched' && result.receipt.navigation.status === 'not-requested' && result.receipt.navigation.displayUrl === undefined
          && result.receipt.presentation.status === 'not-shown' && result.receipt.targetId === undefined
          && result.receipt.createdTabId === undefined && result.continuation === undefined && result.readback === undefined;
        if (noOp && readBefore) {
          const prior = binding;
          try {await this.retainScopeAfterNavigationNoOp(request, prior, before, readBefore, options);}
          catch {
            // A late failure belongs only to this captured owner, never the
            // replacement that a separate verified handoff already installed.
            if (this.sourceBinding(request.requestId) === prior)
              await this.retireActions(request.sessionId, request.requestId).catch(() => {});
          } finally {
            const installed = this.sourceBinding(request.requestId);
            if (installed && installed !== prior && installed.sessionId === prior.sessionId
              && installed.context === prior.context && installed.surfaceId === prior.surfaceId
              && installed.origin === prior.origin && installed.tabId === prior.tabId
              && installed.browserNavigation === prior.browserNavigation) {
              // Existing handoff copies inherit active; move only this debt.
              // This is not adoption of the replacement's permission or scope.
              prior.active--; copiedActiveOwner = installed;
            }
          }
        } else {
          try {await this.acceptBrowserContinuation(request, binding, before, result.continuation);}
          catch {await this.retireActions(request.sessionId, request.requestId).catch(() => {});}
        }
      } else if (result.continuation && (!firstAction || this.sourceBinding(request.requestId) === binding
        && binding.firstActionNavigation === firstAction.token))
        await this.retireActions(request.sessionId, request.requestId).catch(() => {});
      if (!before && readBefore && result.readback && (!firstAction || !result.continuation)) {
        try {
          binding = await this.refreshBrowserReadScope(request, binding, readBefore, result.readback, firstAction?.token);
          firstRenewed = firstAction !== undefined;
        }
        catch {request.signal.throwIfAborted();} // A missing read proof cannot erase the actual navigation receipt.
      }
      request.signal.throwIfAborted();
      return result.receipt; // A stale CU witness cannot undo an actual browser commit.
    } catch (error) {
      // Only this exact pre-dispatch cancellation reason proves Native never
      // accepted the proposal. Caller Stop/revoke and unknown failures stay final.
      firstPreparationCancelled = browserPreparationCancelled(error, request.signal, options);
      if ((before && !firstPreparationCancelled
          || firstAction && firstPreflight && !firstPreparationCancelled) && this.sourceBinding(request.requestId) === binding)
        await this.retireActions(request.sessionId, request.requestId).catch(() => {});
      throw error;
    } finally {
      if (firstAction) {
        if (!firstRenewed && firstPreflight && !firstPreparationCancelled && this.sourceBinding(request.requestId) === binding
          && binding.firstActionNavigation === firstAction.token)
          await this.retireActions(request.sessionId, request.requestId).catch(() => {});
        if (original.firstActionNavigation === firstAction.token) original.firstActionNavigation = undefined;
      }
      const activeOwner = copiedActiveOwner ?? binding;
      activeOwner.active--; activeOwner.touched = Date.now();
    }
  }
  private firstActionUnopened(binding: Binding): boolean {
    return binding.actionsEligible && !binding.selectionOnly && !binding.linkedProof && !binding.linkedAction
      && !binding.workspaceLifetime && !binding.navigation && !binding.actionEnded && !binding.actionEnding && !binding.actionAuthorization && !binding.actionAuthorized
      && !binding.actionOpened && !binding.actionGrantAttempted && !binding.actionApprovalDeclined && !binding.actionApproval
      && binding.permissionRevision === undefined;
  }
  private browserReadbackSource(request: BrowserContextPreparation & {target?: 'current' | 'new'}, binding: Binding): BrowserReadbackSource | undefined {
    const context = binding.context, documents = binding.documents;
    const document = documents?.find(row => row.tabId === binding.tabId);
    const anchor = context && binding.tabId ? context.service.navigationAnchor(request.sessionId, binding.tabId) : undefined;
    if (!context || (context.browserNavigationVersion??0) < 2 || request.target === 'new' || !document || !documents || !anchor
      || binding.grantRevision === undefined || binding.linkedProof
      || anchor.expectedSelectionStamp !== binding.browserNavigation?.owner.expectedSelectionStamp
      || context.service.sharingVersion !== binding.sharingVersion
      || context.service.registry.sourceRevision(request.sessionId) !== binding.sourceRevision
      || !sameDocuments(documents, context.service.registry.sharedPages(request.sessionId))) return;
    return {document, documents, grantRevision: binding.grantRevision,
      sharingVersion: context.service.sharingVersion, selectionStamp: anchor.expectedSelectionStamp};
  }
  private async refreshBrowserReadScope(request: BrowserContextPreparation, binding: Binding, before: BrowserReadbackSource,
    proof: NonNullable<NativeNavigationResult['readback']>, firstActionToken?: symbol): Promise<Binding> {
    const context = binding.context!, navigation = binding.browserNavigation!;
    const surface = this.surfaces.get(binding.surfaceId ?? '');
    if (!surface) throw new NativeChannelError('stale-document');
    const signal = AbortSignal.any([this.signal(surface, request.signal), ...binding.origin ? [binding.origin.signal] : []]);
    const current = () => {
      signal.throwIfAborted();
      if (this.sourceBinding(request.requestId) !== binding || binding.navigation
        || (firstActionToken ? binding.firstActionNavigation !== firstActionToken || !this.firstActionUnopened(binding) : !binding.actionEnded)
        || navigation.readbackTarget() !== proof || this.surfaces.get(surface.id) !== surface
        || binding.grantRevision !== before.grantRevision || context.service.sharingVersion !== before.sharingVersion
        || context.service.navigationAnchor(request.sessionId, before.document.tabId)?.expectedSelectionStamp !== before.selectionStamp)
        throw new NativeChannelError('stale-document');
    };
    current(); await context.service.refresh(signal); current();
    const documents = context.service.registry.sharedPages(request.sessionId);
    const target = documents.find(document => document.tabId === before.document.tabId);
    // This exact owned commit may replace the shared anchor's HTML, but cannot cross its final origin.
    if (!target || target.profileId !== before.document.profileId || target.windowId !== before.document.windowId
      || target.tabId !== before.document.tabId || new URL(target.url).origin !== new URL(before.document.url).origin || target.url !== proof.url
      || !sameDocuments(before.documents, documents, target.tabId)
      || context.service.navigationTarget(request.sessionId, request.requestId, target.tabId, target.tabId, false) !== proof.targetStamp)
      throw new NativeChannelError('stale-document');
    const sourceRevision = context.service.registry.sourceRevision(request.sessionId);
    const fresh = () => {
      current();
      if (context.service.registry.sourceRevision(request.sessionId) !== sourceRevision
        || !sameDocuments(documents, context.service.registry.sharedPages(request.sessionId))
        || context.service.navigationTarget(request.sessionId, request.requestId, target.tabId, target.tabId, false) !== proof.targetStamp)
        throw new NativeChannelError('stale-document');
    };
    fresh();
    const grantRevision = await context.service.authorize(request.sessionId, signal, {sourceRevision});
    fresh();
    // Existing terminal CU stays terminal; a never-started entry has no old grant,
    // runner or observation to inherit. Its first approval still occurs separately.
    const candidate: Binding = {...binding, sourceRevision, grantRevision, documents: Object.freeze([...documents]),
      ...firstActionToken ? {firstActionNavigation: undefined} : {}};
    this.bindings.set(request.requestId, candidate); return candidate;
  }
  private async retainScopeAfterNavigationNoOp(request: BrowserContextPreparation, binding: Binding,
    before: BrowserContinuationSource, readBefore: BrowserReadbackSource, options?: BrowserExecutionOptions): Promise<void> {
    const context = binding.context!, surface = this.surfaces.get(binding.surfaceId ?? '');
    if (!surface) throw new NativeChannelError('stale-document');
    const signal = AbortSignal.any([this.signal(surface, request.signal),
      ...binding.origin ? [binding.origin.signal] : [], ...options?.preparationSignal ? [options.preparationSignal] : []]);
    const sourceRevision = binding.sourceRevision, opened = binding.actionOpened;
    const current = () => {
      signal.throwIfAborted();
      if (this.sourceBinding(request.requestId) !== binding || binding.context !== context
        || binding.sessionId !== request.sessionId || binding.actionEnded || binding.actionEnding
        || !binding.actionAuthorized || !opened || binding.actionOpened !== opened || binding.navigation
        || this.surfaces.get(binding.surfaceId ?? '') !== surface || surface.context !== context
        || binding.permissionRevision !== before.permissionRevision || binding.grantRevision !== readBefore.grantRevision
        || context.service.registry.sourceRevision(request.sessionId) !== sourceRevision
        || context.service.sharingVersion !== before.sharingVersion || before.sharingVersion !== readBefore.sharingVersion
        || context.service.sharingVersion !== binding.sharingVersion
        || context.service.navigationAnchor(request.sessionId, before.document.tabId)?.expectedSelectionStamp !== before.selectionStamp
        || before.selectionStamp !== readBefore.selectionStamp || !sameDocument(before.document, readBefore.document)
        || !sameDocuments(before.documents, readBefore.documents) || !binding.documents
        || !sameDocuments(before.documents, binding.documents)
        || !sameDocuments(before.documents, context.service.registry.sharedPages(request.sessionId)))
        throw new NativeChannelError('stale-document');
    };
    current();
    // expectedRevision checks the existing complete grant. Native rejects a
    // changed grant before renewal; this cannot grant, Begin or replay input.
    const revision = await context.service.authorize(request.sessionId, signal,
      {sourceRevision, expectedRevision: readBefore.grantRevision});
    current();
    if (revision !== readBefore.grantRevision) throw new NativeChannelError('stale-document');
    const permission = await this.actionPermission(surface.id, request.sessionId, 'state', signal);
    current();
    if (!permission.allowed || permission.revision !== before.permissionRevision) throw new NativeChannelError('not-shared');
    // Permission state is not Native Owns. Only a later explicit action can
    // check that physical owner; its existing rejection/retirement stays final.
  }
  private async acceptBrowserContinuation(request: BrowserContextPreparation, binding: Binding, before: BrowserContinuationSource,
    proof: NativeNavigationResult['continuation']): Promise<void> {
    const context = binding.context!;
    const surface = this.surfaces.get(binding.surfaceId ?? '');
    if (!surface) throw new NativeChannelError('stale-document');
    const signal = AbortSignal.any([this.signal(surface, request.signal), ...binding.origin ? [binding.origin.signal] : []]);
    const current = (readScope: 'before-refresh' | 'fresh' = 'fresh') => {
      signal.throwIfAborted();
      if (!proof || this.sourceBinding(request.requestId) !== binding || binding.actionEnded || !binding.actionAuthorized
        || binding.permissionRevision !== before.permissionRevision || proof.permissionRevision !== before.permissionRevision
        || proof.oldDocumentId !== before.document.documentId
        || readScope === 'fresh' && !this.actionToolsAvailable(request.sessionId, request.requestId)
        || context.service.sharingVersion !== before.sharingVersion
        || context.service.navigationAnchor(request.sessionId, before.document.tabId)?.expectedSelectionStamp !== before.selectionStamp)
        throw new NativeChannelError('stale-document');
    };
    // A valid commit can precede the cached loading catalog's next refresh.
    // Stable ownership is required now; readable scope is checked after refresh.
    current('before-refresh');
    await context.service.refresh(signal);
    current();
    const documents = context.service.registry.sharedPages(request.sessionId);
    const target = documents.find(row => row.tabId === before.document.tabId);
    if (!proof || !target || target.documentId !== proof.newDocumentId || target.url !== proof.url
      || target.profileId !== before.document.profileId || target.windowId !== before.document.windowId
      || new URL(target.url).origin !== new URL(before.document.url).origin
      || !sameDocuments(before.documents, documents, before.document.tabId)
      || context.service.navigationTarget(request.sessionId, request.requestId, target.tabId, before.document.tabId, false) !== proof.targetStamp)
      throw new NativeChannelError('stale-document');
    const permission = await this.actionPermission(surface.id, request.sessionId, 'state', signal);
    current();
    if (!permission.allowed || permission.revision !== before.permissionRevision) throw new NativeChannelError('not-shared');
    if (!sameDocuments(documents, context.service.registry.sharedPages(request.sessionId))
      || context.service.navigationTarget(request.sessionId, request.requestId, target.tabId, before.document.tabId, false) !== proof.targetStamp)
      throw new NativeChannelError('stale-document');
    const previous = binding.navigation;
    if (previous && (previous.sourceId !== target.tabId || previous.kind !== proof.changeKind
      || !sameDocuments(previous.documents, documents))) throw new NativeChannelError('stale-document');
    previous?.acknowledge();
    binding.navigation = {sourceId: target.tabId, kind: proof.changeKind, origin: 'browser', documents: Object.freeze([...documents]),
      observationTarget: target, revision: 0, phase: 'ready', ack: Promise.resolve(), acknowledge: () => {},
      browserIntent: {sharingVersion: before.sharingVersion, selectionStamp: before.selectionStamp}};
  }
  async activateBrowserTab(request: BrowserContextPreparation & {sourceId: string; createdOnly?: boolean}, options?: BrowserExecutionOptions): Promise<BrowserNavigationReceipt> {
    const binding = this.sourceBinding(request.requestId), recovery = binding?.retiredReadback;
    if (binding?.sessionId !== request.sessionId || !binding.context || !binding.tabId || !binding.browserNavigation)
      throw new NativeChannelError('unavailable');
    if (request.createdOnly && (recovery?.kind !== 'creation-only' || recovery.used || !this.creationCurrent(request.requestId, binding, recovery)
      || !recovery.target?.createdPages.some(page => page.sourceId === request.sourceId))) throw new NativeChannelError('canceled');
    const context = binding.context, navigation = binding.browserNavigation, anchor = binding.tabId;
    const currentStamp = () => {
      request.signal.throwIfAborted();
      options?.preparationSignal?.throwIfAborted();
      if (this.sourceBinding(request.requestId) !== binding || !this.browserNavigationAvailable(request.sessionId, request.requestId))
        throw new NativeChannelError('canceled');
      const stamp = context.service.navigationTarget(request.sessionId, request.requestId, request.sourceId, anchor, request.createdOnly === true);
      if (!stamp) throw new NativeChannelError('scope-mismatch');
      return stamp;
    };
    binding.active++;
    try {
      await context.service.refresh(request.signal);
      const stamp = currentStamp();
      return await navigation.activate(request.signal, request.sourceId, stamp, request.createdOnly === true, async () => {
        await this.retireActions(request.sessionId, request.requestId, request.createdOnly ? recovery : undefined);
        await context.service.refresh(request.signal);
        if (currentStamp() !== stamp) throw new NativeChannelError('stale-document');
        if (request.createdOnly) {
          if (recovery?.kind !== 'creation-only' || !this.creationCurrent(request.requestId, binding, recovery)) throw new NativeChannelError('canceled');
          recovery.used = true;
        }
      }, options);
    } finally {binding.active--; binding.touched = Date.now();}
  }
  async endBrowserNavigation(sessionId: string, requestId: string): Promise<void> {
    const binding = this.bindings.get(requestId);
    if (binding?.sessionId !== sessionId) return;
    if (binding.purpose === 'conversation-view') {await binding.lease.end(); return;}
    binding.browserInfoEnded=true;
    if(!binding.browserNavigation)return;
    const navigation = binding.browserNavigation;
    // Closing this lease also closes its never-started readback entry. An
    // already live CU has independent ownership and is not stopped here.
    if (binding.firstActionNavigation || navigation.wasUsed && this.firstActionUnopened(binding))
      await this.retireActions(sessionId, requestId);
    await navigation.end();
  }
  async linkedReadChoices(surfaceId: string, sessionId: string, selectionKey: string | undefined, signal: AbortSignal, viewStamp?: string): Promise<readonly LinkedReadChoice[]> {
    const surface = this.surface(surfaceId);
    if (!surface.context.linkedReadSupported) return [];
    const active = this.signal(surface, signal);
    const checkView = async () => {
      if (!surface.referenceReadVersion || !conversationViewStamp(viewStamp)) throw new NativeChannelError('unavailable');
      const view=await this.readConversationView(surfaceId,active);
      if(view.sessionId!==sessionId||view.stamp!==viewStamp)throw new NativeChannelError('stale-document');
    };
    if(viewStamp)await checkView();
    const origin = viewStamp ? undefined : await surface.context.service.selected(sessionId, selectionKey, active);
    const candidates = [...this.contexts.values()].filter(context => context !== surface.context && context.linkedReadSupported
      && context.scope.profileId === surface.context.scope.profileId && !context.lifetime.signal.aborted
      && context.service.registry.sharedTabs(sessionId).length > 0);
    const probe = randomUUID();
    const choices: { context: WindowContext; sources: LinkedReadChoice[] }[] = [];
    // Native has a shared in-flight limit. Leave capacity for normal browsing
    // and active tasks even when a conversation spans many windows.
    for (const context of candidates) {
      try {
        const target = AbortSignal.any([active, context.lifetime.signal]);
        const catalog = await this.contextCatalog(context, target);
        const sourceRevision = context.service.registry.sourceRevision(sessionId);
        const sources = catalog.tabs.flatMap(tab => tab.documentId && tab.sharedSessionIds.includes(sessionId)
          && context.service.registry.isShared(sessionId, tab.tabId)
          ? [{ context, sourceRevision, document: { ...context.scope, tabId: tab.tabId,
            documentId: tab.documentId, title: tab.title, url: tab.url } }] : []);
        if (!sources.length) continue;
        // Titles and URLs also depend on live sharing. Reuse the Native proof
        // check without binding a request, pinning a source, or reading a body.
        const { grants } = viewStamp && surface.context.sharedDirectoryLimit > MAX_SHARED_TABS
          ? await this.referenceProof(surface, sessionId, probe, sources, target, viewStamp)
          : await this.linkedReadScope(surface, origin?.tabId, sessionId, probe, sources, target,undefined,viewStamp);
        choices.push({ context, sources: sources.map(({ document }, index) => ({ windowId: document.windowId, tabId: document.tabId,
          documentId: document.documentId, url: document.url, title: document.title,
          targetStamp: grants[index]!.targetStamp, targetRevision: grants[index]!.revision })) });
      } catch (error) {
        active.throwIfAborted();
        if (context.lifetime.signal.aborted || error instanceof NativeChannelError && ['stale-document', 'not-shared', 'scope-mismatch'].includes(error.code)) continue;
        throw error;
      }
    }
    if(viewStamp)await checkView();else await surface.context.service.selected(sessionId, selectionKey, active);
    active.throwIfAborted();
    return choices.flatMap(({ context, sources }) => context.lifetime.signal.aborted ? []
      : sources.filter(source => context.service.registry.isShared(sessionId, source.tabId)));
  }
  private async freezeLinkedReads(surface: Surface, sessionId: string, selected: readonly LinkedReadSelection[],
    signal: AbortSignal, referenceV3 = false): Promise<readonly LinkedReadSource[]> {
    const available = (referenceV3 ? surface.context.sharedDirectoryLimit : MAX_SHARED_TABS) - surface.context.service.registry.sharedTabs(sessionId).length;
    if (selected.length > MAX_SHARED_TABS || selected.length > available || new Set(selected.map(source => source.tabId)).size !== selected.length) throw fail();
    const result: LinkedReadSource[] = [];
    const revisions = new Map<WindowContext, number>();
    for (const { windowId, tabId, documentId, url } of selected) {
      if (!identity(windowId) || !identity(tabId) || !identity(documentId) || typeof url !== 'string' || url.length > 4096) throw fail();
      const context = [...this.contexts.values()].find(candidate => candidate !== surface.context && candidate.linkedReadSupported
        && candidate.scope.profileId === surface.context.scope.profileId && candidate.scope.windowId === windowId);
      if (!context) throw new NativeChannelError('scope-mismatch');
      const active = AbortSignal.any([signal, context.lifetime.signal]);
      let sourceRevision = revisions.get(context);
      if (sourceRevision === undefined) {
        await context.service.refresh(active);
        sourceRevision = context.service.registry.sourceRevision(sessionId);
        revisions.set(context, sourceRevision);
      }
      active.throwIfAborted();
      const registry = context.service.registry;
      const document = registry.sharedPages(sessionId).find(page => page.tabId === tabId && page.documentId === documentId && page.url === url);
      if (!document) throw new NativeChannelError('not-shared');
      if (registry.sourceRevision(sessionId) !== sourceRevision) throw new NativeChannelError('stale-document');
      result.push(Object.freeze({ context, document, sourceRevision,
        ...referenceV3 && surface.context.sharedDirectoryLimit > MAX_SHARED_TABS ? {catalogRevision: context.service.nativeCatalogRevision} : {},
        ...referenceV3 ? {referenceIdentity: registry.referenceIdentity(sessionId, document)} : {} }));
    }
    return Object.freeze(result);
  }
  private contextCatalog(context: WindowContext, signal: AbortSignal): Promise<NativeCatalogPage> {
    return this.catalog(context.id, context.scope, signal, context.browserNavigationVersion !== undefined,
      context.branchSupported, context.conversationLifecycleSupported, context.createdTabSharingSupported);
  }
  private referenceCatalogBaselines(origin: WindowContext, originRevision: number, sources: readonly LinkedReadSource[]) {
    const revisions = new Map<WindowContext, number>([[origin, originRevision]]);
    for (const source of sources) {
      const revision = source.catalogRevision;
      if (typeof revision !== 'number' || !counter(revision) || revision >= 0x7fffffff
        || revisions.has(source.context) && revisions.get(source.context) !== revision) throw new NativeChannelError('stale-document');
      revisions.set(source.context, revision);
    }
    if ([...revisions.values()].some(revision => !counter(revision) || revision >= 0x7fffffff))
      throw new NativeChannelError('stale-document');
    return Object.freeze([...revisions].map(([context, revision]) => Object.freeze({context, revision})));
  }
  /** Metadata only. All baseline catalogs precede all proof batches. */
  private async referenceProof(surface: Surface, sessionId: string, requestId: string, sources: readonly LinkedReadSource[],
    signal: AbortSignal, viewStamp: string): Promise<LinkedReadProof> {
    if (surface.context.sharedDirectoryLimit === MAX_SHARED_TABS)
      return this.linkedReadScope(surface, undefined, sessionId, requestId, sources, signal, undefined, viewStamp);
    if (!sources.length || sources.length > MAX_SHARED_DIRECTORY_TABS) throw fail();
    const grants: LinkedReadProof['grants'][number][] = [];
    for (let offset = 0; offset < sources.length; offset += MAX_SHARED_TABS) {
      const proof = await this.linkedReadScope(surface, undefined, sessionId, requestId,
        sources.slice(offset, offset + MAX_SHARED_TABS), signal, undefined, viewStamp);
      grants.push(...proof.grants);
    }
    return Object.freeze({purpose: 'conversation-reference' as const, originStamp: viewStamp, sessionId, requestId,
      grants: Object.freeze(grants)});
  }
  /** All proof/lease awaits precede every closing catalog. Equal monotonic
   * revisions certify a common cut; later withdrawal still fails exact reads. */
  private async closeReferenceCatalogs(binding: ConversationBinding, signal: AbortSignal): Promise<void> {
    for (const {context, revision} of binding.catalogRevisions ?? []) {
      const check = () => {
        signal.throwIfAborted();
        if (this.contexts.get(context.id) !== context || context.lifetime.signal.aborted
          || this.surfaces.get(binding.surfaceId)?.context !== binding.context) throw new NativeChannelError('canceled');
      };
      check();
      const catalog = await this.contextCatalog(context, AbortSignal.any([signal, context.lifetime.signal]));
      check();
      if (catalog.revision !== revision || catalog.revision >= 0x7fffffff) throw new NativeChannelError('stale-document');
    }
  }
  private async linkedReadScope(surface: Surface, tabId: string | undefined, sessionId: string, requestId: string,
    sources: readonly LinkedReadSource[], signal: AbortSignal, expected?: LinkedReadProof, viewStamp?:string): Promise<LinkedReadProof> {
    const active = AbortSignal.any([signal, ...sources.map(source => source.context.lifetime.signal)]);
    if(viewStamp && !surface.referenceReadVersion)throw new NativeChannelError('unavailable');
    const raw = await this.channel.request(viewStamp ? 'context/reference-scope' : 'context/read-linked-scope', {
      contextId: surface.context.id, originSurfaceId: surface.id, ...viewStamp ? {originViewStamp:viewStamp} : {originTabId:tabId}, sessionId, requestId,
      sources: sources.map(source => ({ contextId: source.context.id, document: source.document })),
      ...expected ? { expected } : {},
    }, active);
    active.throwIfAborted();
    if (!object(raw) || !exact(raw, ['originStamp', 'requestId', 'sessionId', 'grants',...viewStamp?['purpose']:[]])
      || viewStamp && (raw.purpose!=='conversation-reference'||raw.originStamp!==viewStamp)
      || !identity(raw.originStamp) || raw.requestId !== requestId || raw.sessionId !== sessionId
      || !Array.isArray(raw.grants) || raw.grants.length !== sources.length) throw fail();
    const grants = raw.grants.map((value: unknown, index) => {
      const { context, document } = sources[index]!;
      if (!object(value) || !exact(value, ['contextId', 'tabId', 'documentId', 'url', 'revision', 'targetStamp'])
        || value.contextId !== context.id || value.tabId !== document.tabId || value.documentId !== document.documentId
        || value.url !== document.url || !counter(value.revision) || !identity(value.targetStamp)) throw fail();
      return Object.freeze({ contextId: context.id, tabId: document.tabId,
        documentId: document.documentId, url: document.url, revision: value.revision, targetStamp: value.targetStamp });
    });
    const proof = Object.freeze({ originStamp: raw.originStamp, requestId, sessionId, grants: Object.freeze(grants),...viewStamp?{purpose:'conversation-reference' as const}:{} });
    if (expected && JSON.stringify(proof) !== JSON.stringify(expected)) throw new NativeChannelError('stale-document');
    return proof;
  }
  private record(value: unknown, scope: BrowserScope, createdSharingSupported = false): NativeTabRecord {
    if (!object(value) || !exact(value, ['tabId', 'url', 'title', 'documentId', 'creation', 'bindingSessionId', 'sharedSessionIds'], ['captureDocument', 'faviconDataUrl', 'targetId', 'navigationStamp', 'createdSharingSessionId'])
      || !identity(value.tabId) || typeof value.url !== 'string' || value.url.length > 4096 || typeof value.title !== 'string' || value.title.length > 512
      || (value.documentId !== null && !identity(value.documentId)) || (value.bindingSessionId !== null && !identity(value.bindingSessionId))
      || (value.targetId !== undefined && !identity(value.targetId))
      || (value.navigationStamp !== undefined && !identity(value.navigationStamp))
      || (value.createdSharingSessionId !== undefined && (!createdSharingSupported || !conversationSessionIdentity(value.createdSharingSessionId)))
      || !Array.isArray(value.sharedSessionIds) || value.sharedSessionIds.length > 64 || !value.sharedSessionIds.every(identity) || new Set(value.sharedSessionIds).size !== value.sharedSessionIds.length
      || !object(value.creation) || !exact(value.creation, ['kind', 'userInitiated'], ['sourceTabId', 'sourceSessionId', 'sourceRequestId', 'sourceKind'])
      || !['existing', 'independent', 'user-link', 'assistant-task', 'script', 'unknown', 'pending', 'history'].includes(String(value.creation.kind))
      || ![true, false, null].includes(value.creation.userInitiated as boolean | null)
      || (value.createdSharingSessionId !== undefined && (value.creation.userInitiated !== true ||
        !['independent','user-link'].includes(String(value.creation.kind))))
      || (value.creation.sourceTabId !== undefined && !identity(value.creation.sourceTabId))
      || (value.creation.sourceSessionId !== undefined && !identity(value.creation.sourceSessionId))
      || (value.creation.sourceRequestId !== undefined && (!identity(value.creation.sourceRequestId)
        || value.creation.kind !== 'assistant-task' || value.creation.userInitiated !== false))
      || (value.creation.sourceKind !== undefined && (!['browser-navigation', 'browser-workspace'].includes(String(value.creation.sourceKind))
        || value.creation.kind !== 'assistant-task' || value.creation.userInitiated !== false || !identity(value.creation.sourceRequestId)))
      || (value.creation.kind === 'assistant-task' && (value.creation.userInitiated !== false
        || value.creation.sourceKind !== 'browser-workspace' && !identity(value.creation.sourceTabId) || !identity(value.creation.sourceSessionId)))) throw fail();
    if (value.documentId !== null) this.document({ ...scope, tabId: value.tabId, documentId: value.documentId, url: value.url, title: value.title }, scope);
    const captureDocument = value.captureDocument === undefined ? undefined : parseCaptureDocument(value.captureDocument, scope);
    if (captureDocument && captureDocument.tabId !== value.tabId) throw fail();
    return Object.freeze({ tabId: value.tabId, url: value.url, title: value.title, documentId: value.documentId,
      ...value.targetId !== undefined ? { targetId: value.targetId } : {},
      ...value.navigationStamp !== undefined ? {navigationStamp: value.navigationStamp} : {},
      ...faviconDataUrl(value.faviconDataUrl) ? { faviconDataUrl: value.faviconDataUrl as string } : {},
      ...captureDocument ? { captureDocument } : {},
      ...value.createdSharingSessionId !== undefined ? {createdSharingSessionId:value.createdSharingSessionId as string} : {},
      bindingSessionId: value.bindingSessionId, sharedSessionIds: Object.freeze([...value.sharedSessionIds]), creation: Object.freeze({ ...value.creation }) }) as NativeTabRecord;
  }
  private async catalog(contextId: string, scope: BrowserScope, signal: AbortSignal, navigationSupported = false, selectionStampRequired = false,
    conversationLifecycle = false, createdSharingSupported = this.contexts.get(contextId)?.createdTabSharingSupported === true): Promise<NativeCatalogPage> {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const tabs: NativeTabRecord[] = []; const ids = new Set<string>(); let cursor: number | null = null;
        let selectionStamp: string | undefined;
        let conversationSessionId: string | null | undefined;
        let revision: number | undefined; let activeTabId: string | null | undefined; let selectionSupported: boolean | undefined;
        let pendingSelectionIds: readonly string[] | undefined; let captureSupported: boolean | undefined; let captureMultiSupported: boolean | undefined;
        do {
          const raw = await this.channel.request('context/catalog', { contextId, ...(revision === undefined ? {} : { revision, cursor }) }, signal);
          if (!object(raw) || !exact(raw, ['revision', 'activeTabId', 'tabs', 'nextCursor'], ['selectionSupported', 'pendingSelectionIds', 'captureSupported', 'captureMultiSupported', 'selectionStamp',...conversationLifecycle?['conversationSessionId']:[]])
            || conversationLifecycle && raw.conversationSessionId !== null && !conversationSessionIdentity(raw.conversationSessionId)
            || (raw.selectionStamp !== undefined && !identity(raw.selectionStamp)) || ((navigationSupported || selectionStampRequired) && !identity(raw.selectionStamp))
            || !counter(raw.revision)
            || (raw.selectionSupported !== undefined && typeof raw.selectionSupported !== 'boolean')
            || (raw.captureSupported !== undefined && typeof raw.captureSupported !== 'boolean')
            || (raw.captureMultiSupported !== undefined && typeof raw.captureMultiSupported !== 'boolean')
            || raw.pendingSelectionIds !== undefined && (!Array.isArray(raw.pendingSelectionIds) || raw.pendingSelectionIds.length > 16
              || !raw.pendingSelectionIds.every(identity) || new Set(raw.pendingSelectionIds).size !== raw.pendingSelectionIds.length)
            || (raw.activeTabId !== null && !identity(raw.activeTabId)) || !Array.isArray(raw.tabs) || raw.tabs.length > 32
            || (raw.nextCursor !== null && (!counter(raw.nextCursor) || raw.nextCursor <= (cursor ?? -1)))
            || (revision !== undefined && (raw.revision !== revision || raw.conversationSessionId !== conversationSessionId || raw.selectionStamp !== selectionStamp || raw.activeTabId !== activeTabId || (raw.selectionSupported === true) !== selectionSupported || (raw.captureSupported === true) !== captureSupported || (raw.captureMultiSupported === true) !== captureMultiSupported
              || JSON.stringify(raw.pendingSelectionIds ?? []) !== JSON.stringify(pendingSelectionIds)))) throw fail();
          revision = raw.revision; activeTabId = raw.activeTabId; selectionStamp = raw.selectionStamp as string | undefined;
          conversationSessionId = raw.conversationSessionId as string | null | undefined;
          selectionSupported = raw.selectionSupported === true;
          captureSupported = raw.captureSupported === true;
          captureMultiSupported = raw.captureMultiSupported === true;
          pendingSelectionIds = (raw.pendingSelectionIds ?? []) as readonly string[];
          for (const value of raw.tabs) { const record = this.record(value, scope, createdSharingSupported); if ((navigationSupported || selectionStampRequired) && !record.navigationStamp) throw fail(); if (ids.has(record.tabId)) throw fail(); ids.add(record.tabId); tabs.push(record); }
          if (tabs.length > 4096) throw fail(); cursor = raw.nextCursor;
        } while (cursor !== null);
        if (activeTabId !== null && !ids.has(activeTabId!)) throw fail();
        return { ...selectionStamp !== undefined ? {selectionStamp} : {},
          ...conversationLifecycle ? {conversationSessionId} : {}, revision: revision!, activeTabId: activeTabId!, tabs: Object.freeze(tabs), nextCursor: null, selectionSupported, pendingSelectionIds, captureSupported, captureMultiSupported };
      } catch (error) { if (!(error instanceof NativeChannelError) || error.code !== 'stale-document' || attempt === 2) throw error; }
    }
    throw fail();
  }
  private document(value: unknown, scope: BrowserScope): BrowserDocument {
    if (!object(value) || !exact(value, ['profileId', 'windowId', 'tabId', 'documentId', 'url', 'title']) || !identity(value.profileId) || !identity(value.windowId)
      || !identity(value.tabId) || !identity(value.documentId) || value.profileId !== scope.profileId || value.windowId !== scope.windowId
      || typeof value.url !== 'string' || value.url.length > 4096 || typeof value.title !== 'string' || value.title.length > 512) throw fail();
    const url = new URL(value.url); if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw fail();
    return Object.freeze({ profileId: value.profileId, windowId: value.windowId, tabId: value.tabId, documentId: value.documentId, url: value.url, title: value.title });
  }
  private async readDocument(context: WindowContext, sessionId: string, requestId: string, document: BrowserDocument,
    revision: number, signal: AbortSignal, query?: BrowserPageQuery,
    authority?: { originSurfaceId: string; originTabId: string; originStamp: string; targetStamp: string }
      | {originSurfaceId:string;originViewStamp:string;originStamp:string;targetStamp:string}
      | { permissionRevision: number; afterDOMContentLoaded?: true }
      | { retiredReason: RetiredActionTarget['reason']; surfaceId: string; originDocumentId: string },
    preparationStage?: (stage: BrowserPreparationFact['stage']) => void,
    readFailure?: (error: unknown, revision: number) => void): Promise<BrowserPageSnapshot & { page?: BrowserPageView }> {
    const target = { profileId: document.profileId, windowId: document.windowId, tabId: document.tabId,
      documentId: document.documentId, url: document.url, title: document.title };
    const route = authority && ('retiredReason' in authority ? 'context/read-retired-navigation'
      : 'permissionRevision' in authority ? 'context/read-created' : 'originViewStamp' in authority ? 'context/reference-read' : 'context/read-linked');
    preparationStage?.('native-read');
    let raw: unknown;
    try {
      raw = await this.channel.request(route ?? 'context/read', { contextId: context.id, sessionId, requestId,
        document: target, revision, ...query ? { query } : {}, ...authority }, signal);
    } catch (error) {
      if (!route && !query) readFailure?.(error, revision);
      throw error;
    }
    preparationStage?.('read-response-validate');
    if (!object(raw) || !exact(raw, ['version', 'sessionId', 'profileId', 'windowId', 'tabId', 'documentId', 'url', 'title', 'capturedAt', 'text', 'truncated'], query ? ['page'] : ['preview'])
      || raw.version !== 1 || raw.sessionId !== sessionId || !sameDocument(this.document({ profileId: raw.profileId, windowId: raw.windowId,
        tabId: raw.tabId, documentId: raw.documentId, url: raw.url, title: raw.title }, context.scope), document)
      || typeof raw.text !== 'string' || Buffer.byteLength(raw.text, 'utf8') > 48_000 || typeof raw.truncated !== 'boolean'
      || raw.preview !== undefined && (typeof raw.preview !== 'string' || raw.preview.length > 1200 || !raw.text.includes(raw.preview))
      || typeof raw.capturedAt !== 'string' || !Number.isFinite(Date.parse(raw.capturedAt))) throw fail();
    const page = query ? parseBrowserPageView(raw.page, query) : undefined;
    if (page && raw.text !== page.text) throw fail();
    preparationStage?.('post-read-metadata-refresh');
    await context.service.refresh(signal); signal.throwIfAborted();
    return { ...target, title: raw.title as string, version: 1, sessionId, capturedAt: raw.capturedAt, text: raw.text, ...raw.preview !== undefined ? {preview: raw.preview as string} : {}, truncated: raw.truncated, ...page ? { page } : {} };
  }
  pageToolsAvailable(sessionId: string): boolean {
    return [...this.contexts.values()].some(context => context.pageReadSupported && !context.lifetime.signal.aborted
      && context.service.registry.sharedPages(sessionId).length > 0);
  }

  async sharedPlaywrightTargets(sessionId: string, signal: AbortSignal): Promise<readonly SharedPlaywrightTarget[]> {
    if (!identity(sessionId)) throw fail();
    const result: SharedPlaywrightTarget[] = [];
    for (const [contextId, context] of this.contexts) {
      if (context.lifetime.signal.aborted) continue;
      const active = AbortSignal.any([signal, context.lifetime.signal]);
      await context.service.refresh(active);
      const shared = context.service.registry.sharedPages(sessionId);
      if (!shared.length) continue;
      const page = await this.catalog(contextId, context.scope, active);
      for (const document of shared) {
        const record = page.tabs.find(tab => tab.tabId === document.tabId
          && tab.documentId === document.documentId && tab.url === document.url && tab.targetId);
        if (record?.targetId) result.push(Object.freeze({ tabId: document.tabId, documentId: document.documentId,
          url: document.url, targetId: record.targetId }));
      }
    }
    return Object.freeze(result);
  }
  actionToolsAvailable(sessionId: string, requestId: string): boolean {
    const binding = this.sourceBinding(requestId);
    return !!binding && binding.sessionId === sessionId && binding.actionsEligible && !binding.actionEnded && !binding.firstActionNavigation && !!binding.context?.actionsSupported
      && !binding.context.lifetime.signal.aborted && !binding.origin?.signal.aborted && !!binding.surfaceId && this.hasSurface(binding.surfaceId)
      && binding.context.service.registry.sharedPages(sessionId).length > 0 && !binding.selectionOnly && !binding.linkedAction;
  }
  linkedActionsAvailable(sessionId: string, requestId: string): boolean {
    const binding = this.sourceBinding(requestId);
    return !!binding && binding.sessionId === sessionId && !!binding.linkedProof && binding.linkedReady && binding.actionsEligible
      && binding.context?.linkedActionSupported === true && !binding.actionEnded && !binding.actionAuthorization
      && !binding.linkedAction?.unavailable
      && !binding.context.lifetime.signal.aborted && !!binding.origin && !binding.origin.signal.aborted
      && !!binding.surfaceId && this.hasSurface(binding.surfaceId) && binding.linkedReads.some(row => row.context.linkedActionSupported);
  }
  actionNavigationAvailable(sessionId: string, requestId: string): boolean {
    return this.sourceBinding(requestId)?.context?.navigationSupported === true
      && this.actionToolsAvailable(sessionId, requestId);
  }
  actionEnterAvailable(sessionId: string, requestId: string): boolean {
    return this.sourceBinding(requestId)?.context?.enterSupported === true
      && this.actionToolsAvailable(sessionId, requestId);
  }
  actionContainerScrollAvailable(sessionId: string, requestId: string): boolean {
    return this.sourceBinding(requestId)?.context?.containerScrollSupported === true
      && this.actionToolsAvailable(sessionId, requestId);
  }
  actionHistoryAvailable(sessionId: string, requestId: string): boolean {
    return this.sourceBinding(requestId)?.context?.historySupported === true
      && this.actionToolsAvailable(sessionId, requestId);
  }
  actionTabCreationAvailable(sessionId: string, requestId: string): boolean {
    return this.sourceBinding(requestId)?.context?.tabCreationSupported === true
      && this.actionToolsAvailable(sessionId, requestId);
  }
  actionCreatedTabReadAvailable(sessionId: string, requestId: string): boolean {
    return this.sourceBinding(requestId)?.context?.createdTabReadyReadSupported === true
      && this.actionTabCreationAvailable(sessionId, requestId);
  }
  actionTabCloseAvailable(sessionId: string, requestId: string): boolean {
    const binding = this.sourceBinding(requestId);
    return binding?.context?.tabCloseSupported === true && (binding.createdTabs?.size ?? 0) > 0
      && this.actionToolsAvailable(sessionId, requestId);
  }
  actionTabActivationAvailable(sessionId: string, requestId: string): boolean {
    return this.sourceBinding(requestId)?.context?.tabActivationSupported === true
      && this.actionToolsAvailable(sessionId, requestId);
  }
  actionCreatedTabActivationAvailable(sessionId: string, requestId: string): boolean {
    return this.sourceBinding(requestId)?.context?.createdTabActivationSupported === true
      && this.actionToolsAvailable(sessionId, requestId);
  }
  actionCreatedTabClickAvailable(sessionId: string, requestId: string): boolean {
    return this.sourceBinding(requestId)?.context?.createdTabClickSupported === true
      && this.actionToolsAvailable(sessionId, requestId);
  }
  private createdActionDocument(binding: Binding, sourceId: string): BrowserDocument | undefined {
    const url = binding.createdTabs?.get(sourceId);
    if (!url || !binding.context) return;
    const document = binding.context.service.createdDocumentState(binding.sessionId, sourceId, url);
    if (document !== 'pending') return document;
  }
  async findCreatedTab(request: BrowserContextPreparation, url: string): Promise<string | undefined> {
    const { sessionId, requestId } = request;
    const binding = this.sourceBinding(requestId);
    if (!binding?.context || !binding.actionAuthorized || !binding.verifiedCreatedReadDocuments?.size
      || !this.actionTabCreationAvailable(sessionId, requestId)) return;
    const { service } = binding.context;
    await service.refresh(request.signal);
    request.signal.throwIfAborted();
    if (this.sourceBinding(requestId) !== binding || binding.navigation || !this.actionTabCreationAvailable(sessionId, requestId)
      || service.registry.sourceRevision(sessionId) !== binding.sourceRevision) return;
    for (const [id, documentId] of binding.verifiedCreatedReadDocuments) {
      if (binding.createdTabs?.get(id) !== url) continue;
      const document = service.createdDocumentState(sessionId, id, url);
      if (document && document !== 'pending' && document.documentId === documentId) return id;
    }
  }
  private actionDocument(binding: Binding, request: BrowserActionRequest): BrowserDocument | undefined {
    const { operation } = request.query;
    const shared = operation !== 'close-tab' ? binding.context!.service.registry.sharedPages(request.sessionId)
      .find(page => page.tabId === request.sourceId && page.documentId === request.documentId) : undefined;
    const document = shared ?? (operation === 'observe' || operation === 'fill' || operation === 'close-tab'
      || operation === 'activate-tab' && binding.context?.createdTabActivationSupported
      || operation === 'click' && binding.context?.createdTabClickSupported
      ? this.createdActionDocument(binding, request.sourceId) : undefined);
    return document?.documentId === request.documentId ? document : undefined;
  }
  async resolveCreatedReadDocument(request: BrowserContextPreparation, sourceId: string, waitMs?: number): Promise<BrowserDocument | undefined> {
    const binding = this.sourceBinding(request.requestId);
    if (!binding?.context?.createdTabReadSupported || !binding.actionOpened) return;
    return this.resolveCreatedActionDocument(request, sourceId, waitMs);
  }
  async resolveCreatedActionDocument(request: BrowserContextPreparation, sourceId: string, waitMs = 1_000): Promise<BrowserDocument | undefined> {
    const { sessionId, requestId } = request;
    const binding = this.sourceBinding(requestId);
    const url = binding?.createdTabs?.get(sourceId);
    const surface = this.surfaces.get(binding?.surfaceId ?? '');
    if (!binding?.context || !binding.actionAuthorized || !url || !surface
        || !this.actionTabCreationAvailable(sessionId, requestId)) return;
    const { service } = binding.context;
    const resolution = binding.createdDocumentResolution ??= new AbortController();
    const signal = AbortSignal.any([this.signal(surface, request.signal), resolution.signal,
      ...binding.origin ? [binding.origin.signal] : []]);
    const current = () => this.sourceBinding(requestId) === binding && !binding.navigation
      && binding.createdTabs?.get(sourceId) === url && this.actionTabCreationAvailable(sessionId, requestId);
    const documentState = () => service.createdDocumentState(sessionId, sourceId, url);
    await service.refresh(signal);
    signal.throwIfAborted();
    if (!current()) return;
    const document = documentState();
    if (document !== 'pending') return document;

    // The click/open receipt can arrive before the first document commit.
    // A catalog change may make this exact tab usable. It never grants a URL
    // match in another tab, and no action is replayed while we wait.
    const wait = AbortSignal.any([signal, AbortSignal.timeout(waitMs)]);
    const next = await new Promise<ReturnType<typeof documentState>>(resolve => {
      const finish = (state: ReturnType<typeof documentState>) => {
        remove();
        wait.removeEventListener('abort', abort);
        resolve(state);
      };
      const check = () => {
        const state = current() ? documentState() : undefined;
        if (state !== 'pending') finish(state);
      };
      const abort = () => finish('pending');
      const remove = service.onChanged(check);
      wait.addEventListener('abort', abort, { once: true });
      if (wait.aborted) abort(); else check();
    });
    signal.throwIfAborted();
    if (!current()) return;
    if (next === 'pending') throw new Error('新标签页仍没有可读取的文档，本次未执行网页操作。');
    if (!next) return;
    // The notification also fires during catalog reconciliation. Read a
    // stable catalog before returning a document to the action dispatcher.
    await service.refresh(signal);
    signal.throwIfAborted();
    const confirmed = this.createdActionDocument(binding, sourceId);
    if (current() && confirmed && sameDocument(next, confirmed)) return confirmed;
  }
  setActionApprovalResponder(responder: NonNullable<NativeBrowserClient['approvalResponder']>): () => void {
    if (this.approvalResponder) throw new Error('Browser approval answerer is already installed');
    this.approvalResponder = responder; return () => { if (this.approvalResponder === responder) this.approvalResponder = undefined; };
  }
  workspaceActionSignal(sessionId: string, requestId: string): AbortSignal | undefined {
    const binding = this.sourceBinding(requestId);
    if (!binding?.origin || !binding.context || !binding.surfaceId || binding.sessionId !== sessionId
      || binding.selectionOnly || binding.actionEnded || binding.firstActionNavigation) return;
    const surface = this.surfaces.get(binding.surfaceId);
    if (!surface || surface.context !== binding.context) return;
    return AbortSignal.any([(binding.workspaceLifetime ??= new AbortController()).signal,
      binding.origin.signal, binding.context.lifetime.signal, surface.lifetime.signal]);
  }
  workspaceSharedPagesAvailable(sessionId: string, requestId: string): boolean {
    const binding = this.sourceBinding(requestId);
    if (this.closed || !binding?.origin || !binding.context || !binding.surfaceId || binding.sessionId !== sessionId
      || binding.selectionOnly || binding.actionEnded || binding.origin.signal.aborted
      || binding.workspaceLifetime?.signal.aborted || binding.context.lifetime.signal.aborted) return false;
    const surface = this.surfaces.get(binding.surfaceId);
    return !!surface && surface.context === binding.context && !surface.lifetime.signal.aborted
      && binding.context.service.registry.sourceRevision(sessionId) === binding.sourceRevision
      && binding.context.service.registry.sharedPages(sessionId).length > 0;
  }
  async requestActionApproval(request: BrowserActionApprovalRequest): Promise<ActionApprovalDecision> {
    const binding = this.sourceBinding(request.requestId);
    if (!binding?.origin || !binding.context || !binding.surfaceId || binding.sessionId !== request.sessionId || !this.approvalResponder || binding.actionApproval) return { outcome: 'unavailable' };
    const workspace = request.workspaceAction ? this.workspaceActionSignal(request.sessionId, request.requestId) : undefined;
    if (request.workspaceAction && !workspace) return { outcome: 'unavailable' };
    const tabCommand=request.browserTabsClose;
    const commandAvailable=()=>this.browserTabCommandsAvailable(request.sessionId,request.requestId)
      &&!!binding.browserNavigation&&binding.context!.service.browserCommandSelectionCurrent(request.sessionId,binding.browserNavigation.owner.expectedSelectionStamp)
      &&tabCommand!.targets.every(target=>binding.context!.service.browserCommandTabs(request.sessionId).some(tab=>tab.tabId===target.sourceId
        &&tab.navigationStamp===target.stamp&&tab.bindingSessionId===request.sessionId&&tab.creation.kind==='assistant-task'&&tab.creation.userInitiated===false));
    const available = () => tabCommand ? commandAvailable() : workspace ? !workspace.aborted : request.linkedActionPreview ? this.linkedActionsAvailable(request.sessionId, request.requestId)
      : this.actionToolsAvailable(request.sessionId, request.requestId);
    if (binding.origin.signal.aborted || request.signal.aborted || !available()) return { outcome: 'cancelled' };
    // Borrow the existing request/document/grant lifetime while a human reads
    // the preview. This cancels only the live answerer, not a second CU task.
    const pending = new AbortController(); binding.actionApproval = pending; binding.active++;
    const signal = AbortSignal.any([request.signal, binding.origin.signal, binding.context.lifetime.signal,
      this.surface(binding.surfaceId).lifetime.signal, pending.signal, ...workspace ? [workspace] : [],
      ...tabCommand&&binding.browserNavigation?[binding.browserNavigation.lifetime.signal]:[]]);
    const foreground = request.submissionPreview || request.tabActivation || request.tabClose ? binding.approvedForeground : undefined;
    const service = binding.context.service;
    const changed = () => {
      if (!available() || !workspace && !tabCommand && (binding.navigation
        || service.registry.sourceRevision(request.sessionId) !== binding.sourceRevision
        || foreground && !service.isActiveDocument(foreground)
        || request.tabClose && this.createdActionDocument(binding, request.tabClose.sourceId)?.documentId !== request.tabClose.documentId
        || request.tabActivation && !this.actionDocument(binding, { ...request, ...request.tabActivation, query: { operation: 'activate-tab' } })))
        pending.abort(new NativeChannelError('stale-document'));
    };
    const remove = binding.context.service.onChanged(changed);
    try {
      changed(); if (signal.aborted) return { outcome: 'cancelled' };
      return await this.approvalResponder(binding.origin.id, binding.surfaceId, {
        sessionId: request.sessionId, requestId: request.requestId, signal,
        ...foreground ? { approvalPage: { tabId: foreground.tabId, documentId: foreground.documentId } } : {},
        ...tabCommand ? {browserTabsClose:tabCommand} : request.workspaceAction ? { workspaceAction: request.workspaceAction }
          : request.submissionPreview ? { submissionPreview: request.submissionPreview }
          : request.tabClose ? { tabClose: request.tabClose }
            : request.tabActivation ? { tabActivation: request.tabActivation }
            : request.linkedActionPreview ? { linkedActionPreview: request.linkedActionPreview }
            : binding.context.tabCreationSupported ? { opensTaskTabs: true } : {},
      });
    } finally {
      remove(); if (binding.actionApproval === pending) binding.actionApproval = undefined;
      binding.active--; binding.touched = Date.now();
    }
  }
  async actionPermission(surfaceId: string, sessionId: string, operation: 'state' | 'revoke', signal?: AbortSignal): Promise<ActionPermissionState> {
    if (!identity(sessionId)) throw fail();
    const surface = this.surface(surfaceId);
    if (!surface.context.actionsSupported) throw new NativeChannelError('unavailable');
    if (operation === 'revoke') {
      // Retire pending as well as executing requests before yielding. An old
      // allowed-once answer cannot be consumed again after revocation.
      const retiring = [...this.bindings].filter(([, row]) => row.sessionId === sessionId && row.context?.scope.profileId === surface.context.scope.profileId);
      for (const [requestId, row] of retiring) {
        if (row.purpose === 'conversation-view') continue;
        row.actionEnded = true;
        row.browserNavigation?.retireTaskCreation();
        if (row.retiredReadback) {
          row.retiredReadback.lifetime.abort(new NativeChannelError('canceled'));
          row.retiredReadback = undefined;
          for (const listener of this.actionInterruptions) listener({ sessionId, requestId });
        }
      }
      const [state] = await Promise.all([
        this.channel.request('context/action-permission', { contextId: surface.context.id, surfaceId, sessionId, operation }, this.signal(surface, signal)),
        ...retiring.map(([id]) => Promise.all([this.endActions(sessionId, id), this.endBrowserNavigation(sessionId, id)])),
      ]);
      return parseActionPermission(state);
    }
    return parseActionPermission(await this.channel.request('context/action-permission', { contextId: surface.context.id, surfaceId, sessionId, operation }, this.signal(surface, signal)));
  }
  async authorizeActions(request: BrowserContextPreparation, approve: (signal: AbortSignal) => Promise<ActionApprovalDecision>,
    initialObservationSource?: string): Promise<ActionPermissionState> {
    const binding = this.sourceBinding(request.requestId);
    if (!binding || !this.actionsAvailable(request) || !binding.surfaceId) throw new NativeChannelError('not-shared');
    const surface = this.surface(binding.surfaceId), context = binding.context!;
    const signal = AbortSignal.any([request.signal, context.lifetime.signal, surface.lifetime.signal, ...binding.origin ? [binding.origin.signal] : []]);
    const initialObservation = context.initialObservationRecoverySupported && initialObservationSource === binding.tabId &&
      !binding.linkedProof ? initialObservationSource : undefined;
    const current = async (first = false) => {
      signal.throwIfAborted();
      if (binding.actionEnded || !this.actionToolsAvailable(request.sessionId, request.requestId)) throw new NativeChannelError('canceled');
      try {
        // Match the turn's source revision inside the sharing queue before
        // renewing pins. Otherwise the original Native proof can be overwritten.
        const revision = await context.service.authorize(request.sessionId, signal, { sourceRevision: binding.sourceRevision,
          ...first && initialObservation ? { expectedRevision: binding.grantRevision } : {} });
        if (revision !== binding.grantRevision || context.service.registry.sourceRevision(request.sessionId) !== binding.sourceRevision) {
          throw new NativeChannelError('stale-document');
        }
        return revision;
      } catch (error) {
        if (error instanceof NativeChannelError && error.code === 'stale-document' && first && initialObservation &&
            (binding.initialObservationRecoveries ?? 0) < MAX_INITIAL_OBSERVATION_RECOVERIES && !binding.actionEnded && !signal.aborted) {
          binding.initialObservationSource = initialObservation;
        }
        throw error;
      }
    };
    // Cache the attempt, not a reusable grant. Denial or a failed acknowledgement
    // never prompts again in the same request and never replays page input.
    const permission = await (binding.actionAuthorization ??= (async () => {
      try {
        const readRevision = await current(true);
        const state = await this.actionPermission(surface.id, request.sessionId, 'state', signal);
        let permissionRevision = state.revision, accepted = state;
        if (!state.allowed || state.scope !== 'session') {
          const decision = await approve(signal); // DSH commits its audit before returning.
          const outcome = decision.outcome;
          signal.throwIfAborted();
          if (outcome !== 'allowed-once') {
            binding.actionApprovalDeclined = true;
            throw new Error(outcome === 'rejected' ? '用户未允许本会话网页操作；本次没有执行网页动作。'
              : outcome === 'cancelled' ? '网页操作确认已取消；本次没有执行网页动作。' : '网页操作确认界面当前不可用；本次没有执行网页动作，可继续普通问答。');
          }
          if (decision.outcome !== 'allowed-once' || decision.grantScope !== 'task' && decision.grantScope !== 'session') throw fail();
          if (await current() !== readRevision) throw new NativeChannelError('stale-document');
          if (decision.grantScope === 'task') binding.actionGrantAttempted = true;
          const grant = parseActionPermission(await this.channel.request('context/action-permission', {
            contextId: context.id, surfaceId: surface.id, sessionId: request.sessionId, requestId: request.requestId,
            operation: 'grant', revision: state.revision, readRevision, scope: decision.grantScope,
          }, signal));
          if (!grant.allowed || grant.revision <= state.revision || grant.scope !== decision.grantScope) throw fail();
          permissionRevision = grant.revision; accepted = grant;
        }
        await current(); binding.permissionRevision = permissionRevision; binding.actionAuthorized = true;
        return accepted;
      } catch (error) {
        if (typeof binding.initialObservationSource !== 'string' || signal.aborted)
          await this.endActions(request.sessionId, request.requestId).catch(() => {});
        throw error;
      }
    })());
    signal.throwIfAborted(); if (binding.actionEnded) throw new NativeChannelError('canceled');
    return permission;
  }
  onActionInterrupted(listener: (event: BrowserActionInterruption) => void): () => void {
    this.actionInterruptions.add(listener); return () => { this.actionInterruptions.delete(listener); };
  }
  private openActions(binding: Binding, request: { sessionId: string; requestId: string }, revision: number, signal: AbortSignal): Promise<void> {
    return binding.actionOpened ??= this.channel.request('context/action-begin', { contextId: binding.context!.id,
      sessionId: request.sessionId, requestId: request.requestId, revision, permissionRevision: binding.permissionRevision }, signal)
      .then(value => { if (!object(value) || !exact(value, ['accepted']) || value.accepted !== true) throw fail(); });
  }
  actionsAvailable(request: { sessionId: string; requestId: string; signal: AbortSignal }): boolean {
    const binding = this.sourceBinding(request.requestId);
    return !!binding?.actionsEligible && !binding.actionEnded && !binding.firstActionNavigation && !!binding.context?.actionsSupported
      && binding.sessionId === request.sessionId && !binding.selectionOnly && binding.grantRevision !== undefined && !binding.context.lifetime.signal.aborted;
  }
  async action(request: BrowserActionRequest, options?: BrowserExecutionOptions): Promise<BrowserActionResult> {
    if (request.query.operation === 'close-tab' || request.query.operation === 'activate-tab'
        || request.query.operation === 'switch' && this.sourceBinding(request.requestId)?.context?.tabActivationSupported) throw fail();
    return this.dispatchAction(request, request.query, undefined, options);
  }
  async linkedAction(request: BrowserActionRequest,
    approve: (signal: AbortSignal, preview: ReturnType<typeof parseTabClosePreview>) => Promise<ActionApprovalDecision>, options?: BrowserExecutionOptions): Promise<BrowserActionResult> {
    const beforeDispatch = () => options?.preparationSignal?.throwIfAborted();
    beforeDispatch();
    if (!this.linkedActionsAvailable(request.sessionId, request.requestId)) throw new NativeChannelError('not-shared');
    const binding = this.sourceBinding(request.requestId)!;
    const target = binding.linkedReads.find(row => row.document.tabId === request.sourceId && row.document.documentId === request.documentId);
    const proof = binding.linkedProof!;
    const grant = proof.grants.find(row => row.tabId === request.sourceId);
    const operation = request.query.operation;
    if (!target?.context.linkedActionSupported || !grant || binding.linkedAction && binding.linkedAction.sourceId !== request.sourceId
      || operation !== 'observe' && (operation !== 'fill' || !binding.linkedAction)) throw new NativeChannelError('unsupported-page');
    const surface = this.surface(binding.surfaceId!);
    const targetLifetime = new AbortController();
    const targetIsCurrent = () => target.context.service.registry.sourceRevision(request.sessionId) === target.sourceRevision
      && target.context.service.registry.sharedPages(request.sessionId).some(document => sameDocument(document, target.document));
    const documentChanged = () => {
      if (!targetIsCurrent()) targetLifetime.abort(new NativeChannelError('stale-document'));
    };
    const removeTargetObserver = target.context.service.onChanged(documentChanged);
    const signal = AbortSignal.any([request.signal, binding.origin!.signal, surface.lifetime.signal,
      surface.context.lifetime.signal, target.context.lifetime.signal, targetLifetime.signal]);
    const owner = { contextId: surface.context.id, sessionId: request.sessionId, requestId: request.requestId };
    const allowed = async () => {
      const permissionRevision = (await this.actionPermission(surface.id, request.sessionId, 'state', signal)).revision;
      beforeDispatch();
      const prepared = await this.channel.request('context/action-linked-prepare', {
        ...owner, surfaceId: surface.id, originTabId: binding.tabId, originStamp: proof.originStamp,
        targetContextId: grant!.contextId, targetStamp: grant!.targetStamp, document: target!.document,
        revision: grant!.revision, permissionRevision,
      }, signal);
      beforeDispatch();
      // Shared schema: a short, Native-owned challenge and display-only title/site.
      if (!object(prepared) || !exact(prepared, ['challenge', 'preview']) || !validChallenge(prepared.challenge)) throw fail();
      const approval = await approve(signal, parseTabClosePreview(prepared.preview));
      beforeDispatch();
      if (approval.outcome !== 'allowed-once' || approval.grantScope !== undefined)
        throw new Error('本次未授权操作这个标签页。');
      signal.throwIfAborted();
      if (binding.actionEnded || !this.linkedActionsAvailable(request.sessionId, request.requestId)) throw new NativeChannelError('canceled');
      binding.actionOpened = this.channel.request('context/action-linked-begin', { ...owner, challenge: prepared.challenge }, signal)
        .then(value => { if (!object(value) || !exact(value, ['accepted']) || value.accepted !== true) throw fail(); });
      await binding.actionOpened;
      beforeDispatch();
      return { revision: grant!.revision, permissionRevision };
    };
    binding.active++;
    try {
      // Sharing is withdrawn in the Host before the Native pins round trip.
      documentChanged(); signal.throwIfAborted();
      binding.linkedAction ??= { sourceId: request.sourceId, ready: allowed() };
      const scope = await binding.linkedAction.ready;
      documentChanged(); signal.throwIfAborted();
      beforeDispatch();
      if (binding.actionEnded) throw new NativeChannelError('canceled');
      const raw = await this.channel.request('context/action', { ...owner, ...scope, document: target.document, query: request.query }, signal);
      documentChanged(); signal.throwIfAborted();
      if (binding.actionEnded) throw new NativeChannelError('canceled');
      const result = parseActionResult(raw, request, target.document.url);
      if (!result.inputStopped || result.status === 'unknown' || result.status === 'document-changed') await this.endActions(request.sessionId, request.requestId);
      return result;
    } catch (error) {
      if (browserPreparationCancelled(error, request.signal, options)) throw error;
      if (binding.actionOpened) {
        if (!(error instanceof NativeChannelError) || !['observation-required', 'invalid-target'].includes(error.code))
          await this.endActions(request.sessionId, request.requestId).catch(() => {});
      } else {
        if (binding.linkedAction) binding.linkedAction.unavailable = true;
        await this.channel.request('context/action-end', owner).catch(() => {});
      }
      throw error;
    } finally {
      removeTargetObserver();
      binding.active--; binding.touched = Date.now();
    }
  }
  private async dispatchAction(request: BrowserActionRequest, wireQuery: object, approvedGetOrigin?: string, options?: BrowserExecutionOptions): Promise<BrowserActionResult> {
    request.signal.throwIfAborted();
    options?.preparationSignal?.throwIfAborted();
    if (!this.actionsAvailable(request) || !this.sourceBinding(request.requestId)?.actionAuthorized) throw new NativeChannelError('not-shared');
    if (request.query.operation === 'scroll' && request.query.nodeId !== undefined) {
      if (!this.actionContainerScrollAvailable(request.sessionId, request.requestId)) throw new NativeChannelError('unsupported-page');
      if (!Number.isSafeInteger(request.query.nodeId) || request.query.nodeId <= 0) throw new NativeChannelError('invalid-target');
    }
    if (request.query.operation === 'navigate' && !this.actionNavigationAvailable(request.sessionId, request.requestId))
      throw new NativeChannelError('unavailable');
    const history = request.query.operation === 'reload' || request.query.operation === 'traverse-history';
    if (history && !this.actionHistoryAvailable(request.sessionId, request.requestId))
      throw new NativeChannelError('unavailable');
    if (request.query.operation === 'open-tab' && !this.actionTabCreationAvailable(request.sessionId, request.requestId))
      throw new NativeChannelError('unavailable');
    const binding = this.sourceBinding(request.requestId)!, context = binding.context!;
    const offscreenLinkHintsRequested = request.query.operation === 'observe' && context.offscreenLinkHintsSupported;
    if (binding.navigation) {
      // A trusted delayed URL event can arrive after the model started using
      // old facts. Reject that proposal; the existing next-step hook refreshes.
      if (binding.navigation.origin === 'event') throw new NativeChannelError('stale-document');
      await this.endActions(request.sessionId, request.requestId);
      throw new NativeChannelError('stale-document'); // A same-batch old-doc action cannot use the handoff.
    }
    const signal = AbortSignal.any([request.signal, context.lifetime.signal, ...binding.origin ? [binding.origin.signal] : []]); binding.active++;
    let rejectedBeforeDispatch = false;
    let readbackDocument: BrowserDocument | undefined;
    let actionTimedOut = false;
    let requestOwned = false;
    const beforeDispatch = () => {
      if (!requestOwned && options?.preparationSignal?.aborted) {
        rejectedBeforeDispatch = true;
        options.preparationSignal.throwIfAborted();
      }
      if (!binding.navigation) return;
      rejectedBeforeDispatch = binding.navigation.origin === 'event';
      throw new NativeChannelError('stale-document');
    };
    try {
      await context.service.refresh(signal);
      beforeDispatch();
      const revision = await context.service.authorize(request.sessionId, signal);
      beforeDispatch();
      const document = this.actionDocument(binding, request);
      if (!document || revision !== binding.grantRevision
          || context.service.registry.sourceRevision(request.sessionId) !== binding.sourceRevision) throw new NativeChannelError('stale-document');
      const changesForeground = request.query.operation === 'activate-tab' && !context.service.isActiveDocument(document);
      await this.openActions(binding, request, revision, signal); signal.throwIfAborted();
      beforeDispatch();
      if (binding.actionEnded) throw new NativeChannelError('canceled');
      // Only a dispatched select or explicit navigation of a shared document
      // is eligible. Background work tabs and linked actions have other grants.
      if ((request.query.operation === 'select' || request.query.operation === 'navigate') &&
          binding.documents?.some(source => sameDocument(source, document))) readbackDocument = document;
      const observedSourceRevision = binding.sourceRevision;
      beforeDispatch();
      requestOwned = true;
      const raw = await this.channel.request('context/action', { contextId: context.id, sessionId: request.sessionId,
        requestId: request.requestId, document, revision, permissionRevision: binding.permissionRevision,
        query: offscreenLinkHintsRequested ? { ...wireQuery, offscreenLinkHints: true } : wireQuery }, signal).catch(error => {
        const operation = request.query.operation;
        actionTimedOut = error instanceof NativeChannelError && error.code === 'timeout';
        rejectedBeforeDispatch = wireQuery === request.query && error instanceof NativeChannelError &&
          ((history || ['click', 'fill', 'scroll', 'select', 'drag', 'navigate', 'open-tab'].includes(operation))
            && ['observation-required', 'invalid-target'].includes(error.code) ||
           (history || ['click', 'select', 'scroll', 'drag'].includes(operation)) && error.code === 'foreground-required');
        throw error;
      });
      signal.throwIfAborted();
      if (request.query.operation === 'observe') {
        if (binding.actionEnded || this.sourceBinding(request.requestId) !== binding) throw new NativeChannelError('canceled');
        beforeDispatch();
        const currentDocument = this.actionDocument(binding, request);
        if (!currentDocument || !sameDocument(document, currentDocument)
          || context.service.registry.sourceRevision(request.sessionId) !== observedSourceRevision) {
          throw new NativeChannelError('stale-document');
        }
      }
      const result = parseActionResult(raw, request, document.url,
        context.clickTabCreationSupported && wireQuery === request.query, offscreenLinkHintsRequested,
        wireQuery === request.query && request.query.operation === 'click',
        context.unoccludedFillSupported && wireQuery === request.query,
        context.containerScrollSupported && wireQuery === request.query);
      if (request.query.operation === 'activate-tab') {
        binding.approvedForeground = result.status === 'applied' && result.inputStopped && result.view?.active
          && (changesForeground || binding.approvedForeground) ? document : undefined;
      }
      if (request.query.operation === 'close-tab' && result.status === 'applied') {
        binding.createdTabs?.delete(request.sourceId);
        binding.verifiedCreatedReadDocuments?.delete(request.sourceId);
      }
      if (result.createdTabId) {
        if (binding.actionEnded || this.sourceBinding(request.requestId) !== binding) throw new NativeChannelError('canceled');
        const createdUrl = result.createdTabUrl ?? request.query.url;
        if (!createdUrl || binding.createdTabs?.has(result.createdTabId)) throw fail();
        (binding.createdTabs ??= new Map()).set(result.createdTabId, createdUrl);
      }
      if (result.status === 'requires-user') {
        // Native verified the current grant/document/target and refused before
        // dispatch. This preserves the task, never a revoked or ended binding.
        if (binding.actionEnded) throw new NativeChannelError('canceled');
        return result;
      }
      if (result.status === 'document-changed'
          && (history || result.changeKind === 'same-document' || request.query.operation === 'click'
            || request.query.operation === 'press-enter' || request.query.operation === 'navigate')) {
        await context.service.refresh(signal); signal.throwIfAborted();
        const documents = context.service.registry.sharedPages(request.sessionId);
        const target = documents.find(row => row.tabId === request.sourceId);
        const changed = target && (result.changeKind === 'same-document' ? samePhysicalDocument(document, target) : target.documentId !== document.documentId);
        if (binding.actionEnded || !binding.documents || !target || !changed ||
            request.query.operation === 'navigate' && target.url !== request.query.url ||
            request.query.operation === 'reload' && target.url !== document.url ||
            history && URL.parse(target.url)?.origin !== URL.parse(document.url)?.origin ||
            !sameDocuments(binding.documents, documents, request.sourceId)) throw new NativeChannelError('stale-document');
        const previous = this.sourceBinding(request.requestId)?.navigation;
        if (previous && (previous.kind !== result.changeKind || !sameDocuments(previous.documents, documents))) throw new NativeChannelError('stale-document');
        const navigation: ActionNavigation = previous ?? { sourceId: request.sourceId, kind: result.changeKind, origin: 'action',
          documents: Object.freeze([...documents]), revision: 0, phase: 'ready', ack: Promise.resolve(), acknowledge: () => {} };
        navigation.origin = 'action';
        navigation.phase = 'ready';
        navigation.acknowledge();
        binding.navigation = navigation;
        const ordinaryClick = request.query.operation === 'click' && request.query.button !== 'right' && wireQuery === request.query;
        const approvedEnter = request.query.operation === 'press-enter' && wireQuery !== request.query;
        const origin = new URL(document.url).origin;
        if ((ordinaryClick || approvedEnter || approvedGetOrigin === origin)
          && target.profileId === document.profileId && target.windowId === document.windowId
          && new URL(target.url).origin === origin) {
          navigation.observationTarget = target;
        }
      } else if (!result.inputStopped || result.status === 'unknown' || result.status === 'document-changed') {
        const recoverCreation = result.status === 'unknown' && !signal.aborted && wireQuery === request.query
          && (request.query.operation === 'open-tab' || request.query.operation === 'click' && request.query.button !== 'right');
        if (recoverCreation) {
          const candidate: RetiredCreationReadback = {kind: 'creation-only', lifetime: new AbortController(), stopped: false, used: false};
          await (candidate.ready = this.recoverTaskCreation(request, binding, candidate));
        } else await this.retireActions(request.sessionId, request.requestId,
          result.status === 'unknown' && readbackDocument && !signal.aborted ? this.readbackTarget(request, readbackDocument, 'unknown') : undefined);
      }
      return result;
    } catch (error) {
      // Only a typed pre-dispatch rejection proves no input was sent and the
      // grant is current. The model can correct it; no action is retried here.
      // Unknown outcomes and actual authority failures still retire the turn.
      if (!rejectedBeforeDispatch || signal.aborted)
        await this.retireActions(request.sessionId, request.requestId,
          readbackDocument && !signal.aborted && actionTimedOut
            ? this.readbackTarget(request, readbackDocument, 'timeout') : undefined).catch(() => {});
      throw error;
    } finally {
      if (signal.aborted) await this.endActions(request.sessionId, request.requestId).catch(() => {});
      binding.active--; binding.touched = Date.now();
    }
  }
  /** Native prepare consumes the observation and holds only one task-bound challenge. */
  async prepareSubmission(request: BrowserActionRequest, callId: string): Promise<SubmissionPreparation> {
    const enter = request.query.operation === 'press-enter';
    if ((enter ? !this.actionEnterAvailable(request.sessionId, request.requestId)
      : request.query.operation !== 'click' || request.query.button === 'right') || !submissionCallId(callId)) throw fail();
    try {
      const raw = await this.approvalPreparation(request, { operation: enter ? 'prepare-enter' : 'prepare-submit', ref: request.query.ref, nodeId: request.query.nodeId, callId });
      if (object(raw) && raw.status === 'requires-user') {
        const document = this.sourceBinding(request.requestId)?.documents?.find(row => row.tabId === request.sourceId && row.documentId === request.documentId);
        if (!document) throw fail();
        const refusal = parseActionResult(raw, request, document.url);
        if (refusal.status !== 'requires-user') throw fail();
        return refusal;
      }
      const prepared = parsePreparedSubmission(raw);
      if ((prepared.preview.trigger === 'enter') !== enter) throw fail();
      return prepared;
    } catch (error) {
      if (!correctableSubmissionPreparation(error)) {
        await this.endActions(request.sessionId, request.requestId).catch(() => {});
      }
      throw error;
    }
  }
  async submitApproved(request: BrowserActionRequest, challenge: string, callId: string, preview?: SubmissionApprovalPreview, options?: BrowserExecutionOptions): Promise<BrowserActionResult> {
    const enter = request.query.operation === 'press-enter';
    if ((enter ? !this.actionEnterAvailable(request.sessionId, request.requestId)
      : request.query.operation !== 'click' || request.query.button === 'right') || !submissionCallId(callId)
      || !validChallenge(challenge)) throw fail();
    // The Native preview goes through this trusted Host call only to qualify
    // a settled GET navigation for a fresh read. Native still owns the challenge.
    const approvedGetOrigin = !enter && preview?.method === 'GET' ? URL.parse(preview.destination)?.origin : undefined;
    return this.dispatchAction(request, { operation: 'approved-submit', challenge, callId }, approvedGetOrigin, options);
  }
  async discardSubmission(request: BrowserActionRequest, challenge: string, callId: string): Promise<void> {
    return this.discardApproval(request, 'discard-submit', challenge, callId);
  }
  private tabAction(request: BrowserActionRequest): 'close-tab' | 'activate-tab' {
    const operation = request.query.operation;
    if (operation === 'close-tab' && this.actionTabCloseAvailable(request.sessionId, request.requestId)) return operation;
    if (operation === 'activate-tab' && this.actionTabActivationAvailable(request.sessionId, request.requestId)) return operation;
    throw fail();
  }
  async prepareTabAction(request: BrowserActionRequest, callId: string): Promise<PreparedTabClose> {
    const operation = this.tabAction(request);
    if (!submissionCallId(callId)) throw fail();
    try {
      const binding = this.sourceBinding(request.requestId);
      // Native v22 also permits activating a shared page with its own chat,
      // after observing the exact target document.
      if (operation === 'activate-tab' && binding?.context?.clickTabCreationSupported &&
          binding.documents?.some(document => document.tabId === request.sourceId &&
            document.documentId === request.documentId) &&
          binding.context.service.registry.sessionForTab(request.sourceId) !== request.sessionId) {
        const observation = await this.action({ ...request, query: { operation: 'observe' } });
        if (observation.status !== 'observed' || !observation.inputStopped) {
          throw new NativeChannelError('stale-document');
        }
      }
      const raw = await this.approvalPreparation(request, { operation: `prepare-${operation}`, callId });
      if (!object(raw) || !exact(raw, ['challenge', 'preview']) || !validChallenge(raw.challenge)) throw fail();
      const preview = parseTabClosePreview(raw.preview);
      const target = binding && this.actionDocument(binding, request);
      if (!target || new URL(target.url).origin !== preview.origin) throw fail();
      return { challenge: raw.challenge, preview };
    } catch (error) {
      if (request.signal.aborted || !closeNeedsBackground(request, error))
        await this.endActions(request.sessionId, request.requestId).catch(() => {});
      throw error;
    }
  }
  async applyApprovedTabAction(request: BrowserActionRequest, challenge: string, callId: string, options?: BrowserExecutionOptions): Promise<BrowserActionResult> {
    const operation = this.tabAction(request);
    if (!validChallenge(challenge) || !submissionCallId(callId)) throw fail();
    return this.dispatchAction(request, { operation: `approved-${operation}`, challenge, callId }, undefined, options);
  }
  async discardTabAction(request: BrowserActionRequest, challenge: string, callId: string): Promise<void> {
    const operation = request.query.operation;
    if (operation !== 'close-tab' && operation !== 'activate-tab') throw fail();
    return this.discardApproval(request, `discard-${operation}`, challenge, callId);
  }
  private async discardApproval(request: BrowserActionRequest, operation: 'discard-submit' | 'discard-close-tab' | 'discard-activate-tab', challenge: string, callId: string): Promise<void> {
    const binding = this.sourceBinding(request.requestId);
    if (!binding?.context || binding.sessionId !== request.sessionId || !submissionCallId(callId) || !validChallenge(challenge)) return;
    if (binding.actionEnded) {
      await binding.actionEnding?.catch(error => { if (!request.signal.aborted) throw error; });
      return;
    }
    // Cleanup must still run after the original turn signal aborts. End/Stop
    // independently clears the Native challenge and remains the input barrier.
    const document = operation === 'discard-submit' ? binding.documents?.find(row => row.tabId === request.sourceId && row.documentId === request.documentId)
      : this.actionDocument(binding, request);
    if (!document || binding.grantRevision === undefined) return;
    try {
      const raw = await this.channel.request('context/action', { contextId: binding.context.id, sessionId: request.sessionId,
        requestId: request.requestId, document, revision: binding.grantRevision, permissionRevision: binding.permissionRevision,
        query: { operation, challenge, callId } });
      if (!object(raw) || !exact(raw, ['discarded']) || raw.discarded !== true) throw fail();
    } catch (error) {
      await this.endActions(request.sessionId, request.requestId).catch(() => {});
      if (!request.signal.aborted) throw error;
    }
  }
  private async approvalPreparation(request: BrowserActionRequest, query: object): Promise<unknown> {
    request.signal.throwIfAborted();
    const binding = this.sourceBinding(request.requestId);
    if (!binding?.context || binding.sessionId !== request.sessionId || !binding.actionAuthorized || !this.actionsAvailable(request)) throw new NativeChannelError('not-shared');
    const context = binding.context;
    const signal = AbortSignal.any([request.signal, context.lifetime.signal, ...binding.origin ? [binding.origin.signal] : []]);
    binding.active++;
    try {
      if (binding.navigation || binding.actionEnded) throw new NativeChannelError('stale-document');
      await context.service.refresh(signal);
      const revision = await context.service.authorize(request.sessionId, signal);
      const document = this.actionDocument(binding, request);
      if (!document || revision !== binding.grantRevision || context.service.registry.sourceRevision(request.sessionId) !== binding.sourceRevision)
        throw new NativeChannelError('stale-document');
      await this.openActions(binding, request, revision, signal); signal.throwIfAborted();
      if (binding.navigation || binding.actionEnded) throw new NativeChannelError('stale-document');
      const raw = await this.channel.request('context/action', { contextId: context.id, sessionId: request.sessionId,
        requestId: request.requestId, document, revision, permissionRevision: binding.permissionRevision, query }, signal);
      signal.throwIfAborted(); if (binding.navigation || binding.actionEnded) throw new NativeChannelError('stale-document');
      return raw;
    } catch (error) {
      const submission = request.query.operation === 'click' || request.query.operation === 'press-enter';
      const correctable = closeNeedsBackground(request, error) ||
        submission && correctableSubmissionPreparation(error);
      // These refusals precede the approval challenge and any input.
      if (signal.aborted || !correctable)
        await this.endActions(request.sessionId, request.requestId).catch(() => {});
      throw error;
    }
    finally {
      if (signal.aborted) await this.endActions(request.sessionId, request.requestId).catch(() => {});
      binding.active--; binding.touched = Date.now();
    }
  }
  /** UI cancellation retires this view's exact request, never whichever turn now runs in the SID. */
  conversationRequests(originId: string, surfaceId: string | undefined): readonly {sessionId: string; requestId: string}[] {
    return [...this.bindings].filter(([, row]) => row.purpose === 'conversation-view' && row.originId === originId && row.surfaceId === surfaceId)
      .map(([requestId, row]) => ({requestId, sessionId: row.sessionId}));
  }
  async endActionRequest(originId: string, surfaceId: string | undefined, sessionId: string, requestId: string): Promise<void> {
    const binding = this.bindings.get(requestId);
    if (!binding || binding.sessionId !== sessionId || binding.surfaceId !== surfaceId
      || (binding.purpose === 'conversation-view' ? binding.originId : binding.origin?.id) !== originId)
      throw new NativeChannelError('scope-mismatch');
    await Promise.all([this.endActions(sessionId, requestId), this.endBrowserNavigation(sessionId, requestId)]);
  }
  private creationCurrent(requestId: string, binding: Binding, recovery: RetiredCreationReadback): boolean {
    const context = binding.context;
    return !this.closed && this.sourceBinding(requestId) === binding && binding.retiredReadback === recovery
      && !recovery.lifetime.signal.aborted && !!context && !context.lifetime.signal.aborted && !binding.origin?.signal.aborted
      && !!binding.surfaceId && this.surfaces.get(binding.surfaceId)?.context === context
      && context.service.sharingVersion === binding.sharingVersion;
  }
  private async recoverTaskCreation(request: BrowserActionRequest, binding: Binding, recovery: RetiredCreationReadback): Promise<void> {
    // Install before awaiting the exact stop ACK. An ended binding cannot put a
    // cleared slot back, even if an old ACK/catalog response arrives afterward.
    await this.retireActions(request.sessionId, request.requestId, recovery);
    if (!recovery.stopped || !this.creationCurrent(request.requestId, binding, recovery)) return;
    const context = binding.context!, surface = this.surfaces.get(binding.surfaceId!)!;
    const signal = AbortSignal.any([request.signal, recovery.lifetime.signal, context.lifetime.signal, surface.lifetime.signal,
      ...binding.origin ? [binding.origin.signal] : []]);
    try {
      await context.service.refresh(signal);
      if (signal.aborted || !this.creationCurrent(request.requestId, binding, recovery)) return;
      const createdPages = context.service.taskCreatedPages(request.sessionId, request.requestId);
      if (createdPages.length) recovery.target = Object.freeze({kind: 'creation-only', reason: 'unknown', createdPages});
    } catch { /* Optional metadata failure leaves the original unknown unchanged. */ }
  }
  private readbackTarget(request: BrowserActionRequest, document: BrowserDocument, reason: RetiredActionTarget['reason']): RetiredDocumentReadback | undefined {
    const url = request.query.operation === 'navigate' ? request.query.url : document.url;
    if (!url) return;
    return { kind: 'document', document, lifetime: new AbortController(), stopped: false, used: false, target: Object.freeze({ reason,
      sourceId: document.tabId, documentId: document.documentId, url }) };
  }
  endActions(sessionId: string, requestId: string): Promise<void> {
    return this.retireActions(sessionId, requestId);
  }
  /** Task boundary only. Mid-step retirement keeps its original readback grant. */
  finishTaskSharing(sessionId: string, requestId: string): Promise<TaskTabSharingResult> {
    const binding = this.sourceBinding(requestId);
    const skipped = (): TaskTabSharingResult => ({kind: 'skipped', added: 0, remaining: 0});
    if (!binding?.context || binding.sessionId !== sessionId) return Promise.resolve(skipped());
    return binding.taskSharing ??= (async () => {
      // Do not reuse the canceled model/step signal: stop must converge first.
      // Failure here remains an input-stop failure, never an optional share error.
      const recovery = binding.retiredReadback?.kind === 'creation-only' ? binding.retiredReadback : undefined;
      const navigation = binding.browserNavigation, context = binding.context!;
      const owned = () => !this.closed && this.sourceBinding(requestId) === binding
        && !context.lifetime.signal.aborted && !binding.origin?.signal.aborted
        && !!binding.surfaceId && this.surfaces.get(binding.surfaceId)?.context === context;
      await this.retireActions(sessionId, requestId, recovery);
      await recovery?.ready;
      if (navigation?.wasUsed) {
        try {await navigation.end();}
        catch (error) {if (!owned()) return skipped(); throw error;}
      }
      const confirmed = [...binding.createdTabs?.keys() ?? []];
      const recovered = recovery && this.creationCurrent(requestId, binding, recovery)
        ? recovery.target?.createdPages.map(page => page.sourceId).filter(id => !binding.createdTabs?.has(id)) ?? [] : [];
      let proof: TaskTabSharingRecovery | undefined;
      // The old CU slot keeps its own lifetime and exact-page proof. Merely
      // activating that page must not turn it into a new navigation recovery.
      if (recovery) {
        if (recovered.length) proof = {kind: 'pages', requestId, tabIds: recovered, signal: recovery.lifetime.signal,
          isCurrent: () => this.creationCurrent(requestId, binding, recovery)};
      } else if (navigation?.wasUsed && binding.tabId) {
        proof = {kind: 'navigation', requestId, sourceTabId: binding.tabId, tabIds: [...navigation.createdIds], signal: navigation.creationSignal,
          ...context.navigationSharingSupported && navigation.sharingCommit() ? {currentCommit: navigation.sharingCommit()!} : {},
          isCurrent: () => owned() && binding.browserNavigation === navigation && !navigation.creationSignal.aborted
            && context.service.sharingVersion === binding.sharingVersion};
      }
      binding.createdTabs?.clear(); binding.verifiedCreatedReadDocuments?.clear(); navigation?.createdIds.clear();
      if (!owned() || !confirmed.length && (!proof || proof.signal.aborted || !proof.isCurrent())) return skipped();
      const surface = this.surfaces.get(binding.surfaceId!)!;
      const signal = AbortSignal.any([context.lifetime.signal, surface.lifetime.signal,
        ...binding.origin ? [binding.origin.signal] : [], ...proof && !confirmed.length ? [proof.signal] : [],
        AbortSignal.timeout(5_000)]);
      const result = await context.service.finishTaskSharing(sessionId, confirmed, binding.sharingVersion, signal, proof);
      if (!owned()) return skipped();
      const {beforeSourceRevision, afterSourceRevision} = result;
      if (beforeSourceRevision !== undefined && afterSourceRevision !== undefined
        && context.service.sharingVersion === binding.sharingVersion
        && context.service.registry.sourceRevision(sessionId) === afterSourceRevision) {
        for (const [id, queued] of this.bindings) {
          // Only this trusted automatic addition may advance an unused ordinary
          // input. Never renew an already captured, linked, authorized or retired
          // scope, or substitute whichever tab happens to be active now.
          if (queued.purpose !== 'source-bound' || queued.context !== context || queued.sessionId !== sessionId || queued.sourceRevision !== beforeSourceRevision
            || queued.sharingVersion !== binding.sharingVersion || queued.active || queued.documents !== undefined
            || queued.grantRevision !== undefined || queued.actionAuthorization !== undefined || queued.actionOpened !== undefined
            || queued.actionGrantAttempted || queued.actionEnded || queued.selectionOnly || queued.linkedProof || queued.linkedReads.length
            || queued.origin?.signal.aborted || !queued.tabId || context.service.registry.sessionForTab(queued.tabId) !== sessionId
            || !queued.surfaceId || this.surfaces.get(queued.surfaceId)?.context !== context) continue;
          this.bindings.set(id, {...queued, sourceRevision: afterSourceRevision,
            messagePage: Object.freeze(context.service.messagePage(queued.tabId, sessionId))});
        }
      }
      return {kind: result.kind, added: result.added, remaining: result.remaining,
        ...result.reason ? {reason: result.reason} : {}};
    })();
  }
  private async retireActions(sessionId: string, requestId: string, readback?: RetiredReadback): Promise<void> {
    const binding = this.sourceBinding(requestId); if (!binding || binding.sessionId !== sessionId) return;
    if (!readback) {
      binding.retiredReadback?.lifetime.abort(new NativeChannelError('canceled'));
      binding.retiredReadback = undefined;
    } else if (!binding.actionEnded) binding.retiredReadback = readback;
    binding.actionEnded = true;
    binding.workspaceLifetime?.abort(new NativeChannelError('canceled'));
    binding.actionApproval?.abort(new NativeChannelError('canceled'));
    binding.createdDocumentResolution?.abort(new NativeChannelError('canceled'));
    binding.navigation?.acknowledge(); // Wake only to observe the ended gate, never to renew it.
    if (!binding.context || !binding.actionOpened && !binding.actionGrantAttempted) return;
    await (binding.actionEnding ??= (async () => {
      await binding.actionOpened?.catch(() => {});
      const value = await this.channel.request('context/action-end', { contextId: binding.context!.id, sessionId, requestId });
      if (!object(value) || !exact(value, ['inputStopped']) || value.inputStopped !== true) throw new Error('网页操作停止尚未确认；不会继续派发动作。');
    })());
    if (readback && binding.retiredReadback === readback) readback.stopped = true;
  }
  /** This exact request's attempted CU entry was retired, including cancellation before grant/open.
   * This is not evidence that input was sent, succeeded, or physically stopped. */
  actionExecutionEnded(sessionId: string, requestId: string): boolean {
    const binding = this.sourceBinding(requestId);
    return binding?.sessionId === sessionId && binding.actionEnded === true
      && (binding.actionAuthorization !== undefined && !binding.actionApprovalDeclined
        || binding.actionOpened !== undefined || binding.actionGrantAttempted === true);
  }
  retiredActionTarget(sessionId: string, requestId: string): RetiredActionTarget | undefined {
    const binding = this.sourceBinding(requestId);
    const recovery = binding?.retiredReadback;
    if (binding?.sessionId === sessionId && binding.actionEnded && recovery?.stopped && !binding.origin?.signal.aborted
      && (recovery.kind !== 'creation-only' || this.creationCurrent(requestId, binding, recovery))) return recovery.target;
  }
  async readRetiredAction(request: BrowserContextPreparation): Promise<BrowserPageReadResult | undefined> {
    const binding = this.sourceBinding(request.requestId);
    const recovery = binding?.retiredReadback;
    if (!binding?.context || binding.sessionId !== request.sessionId || !binding.actionEnded || !recovery?.stopped || recovery.used
      || recovery.kind === 'creation-only') return;
    recovery.used = true;
    const { document, target } = recovery;
    const context = binding.context;
    const surface = this.surfaces.get(binding.surfaceId ?? '');
    if (!surface || !context.pageReadSupported) return;
    const signal = AbortSignal.any([request.signal, recovery.lifetime.signal, context.lifetime.signal,
      surface.lifetime.signal, ...binding.origin ? [binding.origin.signal] : []]);
    signal.throwIfAborted();
    const query = { kind: 'read', offset: 0 } as const;
    if (target.url === document.url) return this.readPage({ ...request, signal, sourceId: target.sourceId,
      documentId: target.documentId, query }, true);
    if (!context.retiredNavigationReadSupported || binding.grantRevision === undefined) return;
    await context.service.refresh(signal);
    signal.throwIfAborted();
    const registry = context.service.registry;
    const current = registry.sharedPages(request.sessionId).find(row => row.tabId === target.sourceId);
    const sourceRevision = registry.sourceRevision(request.sessionId);
    if (!current || current.url !== target.url || current.documentId === document.documentId) return;
    const result = await this.readDocument(context, request.sessionId, request.requestId, current,
      binding.grantRevision, signal, query, { retiredReason: target.reason, surfaceId: surface.id,
        originDocumentId: document.documentId });
    signal.throwIfAborted();
    if (registry.sourceRevision(request.sessionId) !== sourceRevision || !result.page) return;
    return { sourceId: current.tabId, documentId: current.documentId, url: current.url,
      title: result.title, capturedAt: result.capturedAt, view: result.page };
  }
  actionNavigationPending(sessionId: string, requestId: string): boolean {
    const binding = this.sourceBinding(requestId);
    return binding?.sessionId === sessionId && !binding.actionEnded &&
      (binding.navigation !== undefined || typeof binding.initialObservationSource === 'string');
  }
  actionNavigationObservationTarget(sessionId: string, requestId: string): BrowserDocument | undefined {
    const binding = this.sourceBinding(requestId), navigation = binding?.navigation;
    const target = navigation?.observationTarget;
    if (binding?.actionAuthorized && this.actionToolsAvailable(sessionId, requestId)
      && (navigation?.origin === 'action' || navigation?.origin === 'browser') && navigation.phase === 'ready' && target
      && navigation.documents.some(document => sameDocument(document, target))) return target;
  }
  actionObservationDocumentCurrent(sessionId: string, requestId: string, target: BrowserDocument): boolean {
    const binding = this.sourceBinding(requestId);
    if (!binding?.actionAuthorized || !binding.context || !this.actionToolsAvailable(sessionId, requestId)
      || this.actionNavigationPending(sessionId, requestId)
      || binding.context.background.dirty || binding.context.background.running) return false;
    const registry = binding.context.service.registry;
    return registry.sourceRevision(sessionId) === binding.sourceRevision
      && (binding.documents?.some(document => sameDocument(document, target)) ?? false)
      && registry.sharedPages(sessionId).some(document => sameDocument(document, target));
  }
  async refreshActionContext(request: BrowserContextPreparation): Promise<BrowserTurnContext | undefined> {
    const binding = this.sourceBinding(request.requestId);
    let nextNavigation = binding?.navigation;
    if (binding && typeof binding.initialObservationSource === 'string')
      return this.refreshInitialObservation(request, binding, binding.initialObservationSource);
    if (!binding || !nextNavigation) return;
    const context = binding.context!;
    const surface = this.surfaces.get(binding.surfaceId ?? '');
    if (!surface) {
      await this.endActions(request.sessionId, request.requestId);
      throw new NativeChannelError('stale-document');
    }
    const signal = AbortSignal.any([this.signal(surface, request.signal),
      ...binding.origin ? [binding.origin.signal] : []]);
    const permissionRevision = binding.permissionRevision;
    let retried = false;
    for (;;) {
      const navigation: ActionNavigation = nextNavigation;
      let capturing = false;
      const current = () => {
        signal.throwIfAborted();
        if (this.sourceBinding(request.requestId) !== binding || binding.navigation !== navigation ||
            binding.sessionId !== request.sessionId || binding.actionEnded || !binding.actionAuthorized ||
            !binding.surfaceId || this.surfaces.get(binding.surfaceId) !== surface
            || navigation.browserIntent && (context.service.sharingVersion !== navigation.browserIntent.sharingVersion
              || context.service.navigationAnchor(request.sessionId, navigation.sourceId)?.expectedSelectionStamp !== navigation.browserIntent.selectionStamp))
          throw new NativeChannelError('stale-document');
      };
      try {
        current();
        await navigationReady(navigation, signal);
        current();
        if (navigation.phase !== 'ready') throw new NativeChannelError('stale-document');
        const nativeRevision = navigation.revision;
        await context.service.refresh(signal);
        current();
        const fresh = () => {
          current();
          if (navigation.phase !== 'ready' || navigation.revision !== nativeRevision ||
              !sameDocuments(navigation.documents, context.service.registry.sharedPages(request.sessionId)))
            throw new NativeChannelError('stale-document');
        };
        fresh();
        const permission = await this.actionPermission(binding.surfaceId!, request.sessionId, 'state', signal);
        fresh();
        if (!permission.allowed || permission.revision !== binding.permissionRevision) throw new NativeChannelError('not-shared');
        const candidate: Binding = { ...binding, navigation: undefined, grantRevision: undefined,
          sourceRevision: context.service.registry.sourceRevision(request.sessionId) };
        capturing = true;
        const contextSnapshot = await this.captureContext(candidate, { ...request, signal });
        capturing = false;
        fresh();
        if (contextSnapshot.status !== 'ready' || !candidate.documents ||
            !sameDocuments(navigation.documents, candidate.documents)) throw new NativeChannelError('stale-document');
        // Revalidate the same logical request, not a new hidden request or grant.
        // Native StoppedFor keeps cancellation final even if Capture returned late.
        await this.openActions({ ...candidate, actionOpened: undefined }, request, candidate.grantRevision!, signal);
        const latestPermission = await this.actionPermission(binding.surfaceId!, request.sessionId, 'state', signal);
        fresh();
        if (!latestPermission.allowed || latestPermission.revision !== binding.permissionRevision) throw new NativeChannelError('not-shared');
        const foreground = candidate.approvedForeground;
        if (foreground?.tabId === navigation.sourceId) {
          candidate.approvedForeground = candidate.documents.find(document => document.tabId === navigation.sourceId
            && new URL(document.url).origin === new URL(foreground.url).origin
            && context.service.isActiveDocument(document));
        }
        // A later user input can retire the original read scope while this copy
        // waits on Native navigation. The refresh cannot restore that scope.
        candidate.linkedReady = binding.linkedReady;
        candidate.browserInfoEnded = binding.browserInfoEnded;
        this.bindings.set(request.requestId, candidate);
        return withLinkedReferences(contextSnapshot, candidate);
      } catch (error) {
        const readConflict = error instanceof NativeChannelError && error.code === 'stale-document'
          || error instanceof BrowserContextError && error.code === 'source-changed';
        const intent = navigation.browserIntent;
        const liveOwner = () => !signal.aborted && this.sourceBinding(request.requestId) === binding
          && binding.context === context && binding.sessionId === request.sessionId
          && !binding.actionEnded && !!binding.actionOpened && binding.actionAuthorized
          && binding.permissionRevision === permissionRevision && permissionRevision !== undefined
          && !!binding.surfaceId && this.surfaces.get(binding.surfaceId) === surface
          && !!intent && context.service.sharingVersion === intent.sharingVersion
          && context.service.navigationAnchor(request.sessionId, navigation.sourceId)?.expectedSelectionStamp === intent.selectionStamp;
        const eligibleCapture = !retried && capturing && readConflict && navigation.origin === 'browser' && !!intent;
        let failure = error, barrierFailed = false;
        if (eligibleCapture && liveOwner() && binding.navigation === navigation) {
          // A read error and its following Native fact can arrive in separate
          // frames. The existing catalog roundtrip synchronizes those facts;
          // it does not spend another capture or replay any action.
          try { await context.service.refresh(signal); }
          catch (barrierError) { failure = barrierError; barrierFailed = true; }
        }
        const successor = binding.navigation;
        // Only this direct, still-owned successor can invalidate a capture yet
        // leave the same physical scope usable. Never retry navigation or input.
        if (eligibleCapture && !barrierFailed && liveOwner()
          && successor && successor !== navigation && successor.origin === 'event'
          && successor.browserIntent === intent && successor.sourceId === navigation.sourceId
          && successor.revision >= navigation.revision
          && sameDocuments(navigation.documents, successor.documents)
          && sameDocuments(successor.documents, context.service.registry.sharedPages(request.sessionId))) {
          retried = true;
          nextNavigation = successor;
          continue; // Discard the failed batch and obtain a fresh pins revision.
        }
        await this.endActions(request.sessionId, request.requestId);
        signal.throwIfAborted();
        throw failure;
      }
    }
  }
  private async refreshInitialObservation(request: BrowserContextPreparation, binding: Binding, sourceId: string): Promise<BrowserTurnContext> {
    binding.initialObservationSource = undefined;
    binding.initialObservationRecoveries = (binding.initialObservationRecoveries ?? 0) + 1;
    const context = binding.context, surface = this.surfaces.get(binding.surfaceId ?? '');
    try {
      if (!context || !surface || binding.grantRevision === undefined || !binding.documents ||
          binding.sessionId !== request.sessionId || binding.actionOpened || binding.actionGrantAttempted || binding.actionAuthorized)
        throw new NativeChannelError('stale-document');
      const signal = AbortSignal.any([this.signal(surface, request.signal), ...binding.origin ? [binding.origin.signal] : []]);
      const current = () => {
        signal.throwIfAborted();
        if (binding.actionEnded || this.sourceBinding(request.requestId) !== binding)
          throw new NativeChannelError('stale-document');
      };
      await context.service.refresh(signal);
      current();
      const documents = context.service.registry.sharedPages(request.sessionId);
      const before = binding.documents.find(document => document.tabId === sourceId);
      const after = documents.find(document => document.tabId === sourceId);
      if (!before || !after || !samePhysicalDocument(before, after) ||
          !sameDocuments(binding.documents, documents, sourceId))
        throw new NativeChannelError('stale-document');
      const sourceRevision = context.service.registry.sourceRevision(request.sessionId);
      const grantRevision = await context.service.authorize(request.sessionId, signal, { sourceRevision,
        observation: { revision: binding.grantRevision, tabId: sourceId, surfaceId: surface.id } });
      current();
      const candidate: Binding = { ...binding, sourceRevision, grantRevision, actionAuthorization: undefined };
      const snapshot = await this.captureContext(candidate, { ...request, signal });
      current();
      if (snapshot.status !== 'ready' || !candidate.documents || !sameDocuments(documents, candidate.documents))
        throw new NativeChannelError('stale-document');
      candidate.browserInfoEnded = binding.browserInfoEnded;
      this.bindings.set(request.requestId, candidate);
      return snapshot;
    } catch (error) {
      await this.endActions(request.sessionId, request.requestId);
      throw error;
    }
  }
  readAvailable(request: Pick<BrowserPageReadRequest,'sessionId'|'requestId'|'signal'>): boolean {
    const view=this.bindings.get(request.requestId);
    if(view?.purpose==='conversation-view')return !request.signal.aborted&&view.sessionId===request.sessionId
      &&view.lease.available()&&view.linkedReads.length>0&&!!view.linkedProof&&this.surfaces.has(view.surfaceId)
      &&(!this.referenceV3(view)||view.prepared);
    const binding = this.sourceBinding(request.requestId);
    if (request.signal.aborted || !binding || binding.sessionId !== request.sessionId || !binding.context?.pageReadSupported || binding.selectionOnly
      || binding.context.lifetime.signal.aborted || binding.origin?.signal.aborted) return false;
    const navigation = binding.browserNavigation;
    if (navigation?.wasUsed && binding.actionEnded) {
      const target = navigation.readbackTarget(), context = binding.context;
      if (!target || binding.grantRevision === undefined || !binding.tabId || !binding.documents
        || context.service.sharingVersion !== binding.sharingVersion
        || context.service.registry.sourceRevision(request.sessionId) !== binding.sourceRevision
        || context.service.navigationAnchor(request.sessionId, binding.tabId)?.expectedSelectionStamp !== navigation.owner.expectedSelectionStamp
        || !sameDocuments(binding.documents, context.service.registry.sharedPages(request.sessionId))
        || !binding.documents.some(document => document.tabId === binding.tabId && document.url === target.url)
        || context.service.navigationTarget(request.sessionId, request.requestId, binding.tabId, binding.tabId, false) !== target.targetStamp) return false;
    }
    return binding.grantRevision !== undefined || !!binding.linkedReady;
  }
  sourceDirectoryAvailable(sessionId: string, requestId: string): boolean {
    const owner = this.bindings.get(requestId);
    return owner?.purpose === 'conversation-view' && owner.sessionId === sessionId && owner.prepared
      && owner.lease.available() && !!owner.sourceDirectory
      && this.surfaces.get(owner.surfaceId)?.referenceReadVersion === 3
      && this.contexts.get(owner.context.id) === owner.context;
  }
  private async referenceDirectoryOwner(request: BrowserContextPreparation): Promise<ConversationBinding> {
    const owner = this.bindings.get(request.requestId);
    if (owner?.purpose !== 'conversation-view' || !this.sourceDirectoryAvailable(request.sessionId, request.requestId))
      throw new NativeChannelError('not-shared');
    await this.checkReferenceOwner(owner, request.requestId, request.signal);
    return owner;
  }
  async listSourceDirectory(request: BrowserContextPreparation, cursor?: string): Promise<BrowserSourceDirectoryPage> {
    const owner = await this.referenceDirectoryOwner(request);
    return sourceDirectoryPage(owner.sourceDirectory!, cursor);
  }
  async resolveReferenceReadDocument(request: BrowserContextPreparation, sourceId: string): Promise<import('./turn-context.ts').BrowserLinkedSource | undefined> {
    const owner = await this.referenceDirectoryOwner(request);
    return owner.sourceDirectory!.items.find(source => source.id === sourceId);
  }
  /** Catalog eligibility only. Ordinary read authorization is verified at capture time. */
  screenshotAvailable(request: BrowserContextPreparation): boolean {
    const binding=this.sourceBinding(request.requestId),context=binding?.context;
    const surface=binding?.surfaceId?this.surfaces.get(binding.surfaceId):undefined;
    return !request.signal.aborted&&!!binding&&binding.sessionId===request.sessionId&&!binding.selectionOnly
      &&!binding.browserInfoEnded&&context?.screenshotSupported===true&&!context.lifetime.signal.aborted
      &&!!surface&&!surface.lifetime.signal.aborted&&!binding.origin?.signal.aborted
      &&context.service.registry.sharedPages(request.sessionId).some(document=>context.service.isActiveTab(document.tabId));
  }
  async screenshot(request: BrowserScreenshotRequest): Promise<BrowserViewportCapture> {
    if(!this.screenshotAvailable(request))throw new NativeChannelError('not-shared');
    const binding=this.sourceBinding(request.requestId)!,context=binding.context!,surface=this.surface(binding.surfaceId!);
    const document=binding.documents?.find(document=>document.tabId===request.sourceId&&document.documentId===request.documentId);
    const revision=binding.grantRevision;
    if(!document||revision===undefined||!context.service.isActiveTab(document.tabId))throw new NativeChannelError('stale-document');
    const signal=AbortSignal.any([request.signal,context.lifetime.signal,surface.lifetime.signal,...binding.origin?[binding.origin.signal]:[]]);
    const checkCurrent=async()=>{
      signal.throwIfAborted();
      if(this.sourceBinding(request.requestId)!==binding||!this.screenshotAvailable({...request,signal}))throw new NativeChannelError('stale-document');
      await this.refreshBrowserMetadata(context,signal);
      const grant=await context.service.authorize(request.sessionId,signal,{sourceRevision:binding.sourceRevision,expectedRevision:revision});
      signal.throwIfAborted();
      if(this.sourceBinding(request.requestId)!==binding||grant!==revision||binding.grantRevision!==revision
        ||context.service.registry.sourceRevision(request.sessionId)!==binding.sourceRevision||!context.service.isActiveTab(document.tabId)
        ||!context.service.registry.sharedPages(request.sessionId).some(current=>sameDocument(current,document)))throw new NativeChannelError('stale-document');
    };
    binding.active++;binding.touched=Date.now();let held=false;
    try{
      const capture = await this.withCaptureSlot(context, signal, () =>
        captureViewport(this.channel, {contextId: context.id, surfaceId: surface.id, sessionId: request.sessionId, requestId: request.requestId},
          {...request, signal}, revision, document, checkCurrent));
      held=true;let released=false;
      return {...capture,validate:async()=>{if(released)await checkCurrent();else await capture.validate();},release:async()=>{if(released)return;released=true;
        try{await capture.release();}finally{binding.active--;binding.touched=Date.now();}}};
    }finally{if(!held){binding.active--;binding.touched=Date.now();}}
  }
  private referenceV3(binding: Binding | ConversationBinding): boolean {
    return binding.purpose === 'conversation-view' && this.surface(binding.surfaceId).referenceReadVersion === 3;
  }
  private checkReferenceMembership(binding: Binding | ConversationBinding, sources: readonly LinkedReadSource[]): void {
    if (sources.some(source => source.referenceIdentity === undefined ||
        source.context.service.registry.referenceIdentity(binding.sessionId, source.document) !== source.referenceIdentity))
      throw new NativeChannelError('not-shared');
  }
  /** Frozen metadata is historical; only its original request/view owns delivery. */
  private async checkReferenceOwner(binding: ConversationBinding, requestId: string, signal: AbortSignal): Promise<void> {
    const surface = this.surface(binding.surfaceId);
    const check = () => {
      signal.throwIfAborted();
      if (this.bindings.get(requestId) !== binding || this.surfaces.get(surface.id) !== surface
        || surface.context !== binding.context || this.contexts.get(binding.context.id) !== binding.context
        || !binding.prepared || !binding.lease.available()) throw new NativeChannelError('canceled');
    };
    check(); await binding.lease.ready; check();
    const view = await this.readConversationView(surface.id, signal); check();
    if (view.sessionId !== binding.sessionId || view.stamp !== binding.viewStamp)
      throw new NativeChannelError('stale-document');
  }
  private async checkLinkedScope(binding: Binding | ConversationBinding, requestId: string, signal: AbortSignal,
    target?: LinkedReadSource): Promise<LinkedReadProof> {
    const v3 = this.referenceV3(binding);
    if (v3 && target && !binding.linkedReads.includes(target)) throw new NativeChannelError('not-shared');
    const sources = v3 && target ? [target] : binding.linkedReads;
    const check = () => {
      signal.throwIfAborted();
      if(this.bindings.get(requestId)!==binding || binding.purpose==='conversation-view'&&!binding.lease.available())throw new NativeChannelError('canceled');
      if (v3) this.checkReferenceMembership(binding, sources);
    };
    check();
    const surface = this.surface(binding.surfaceId!);
    const proof = v3 && binding.purpose === 'conversation-view' && !target && surface.context.sharedDirectoryLimit > MAX_SHARED_TABS
      ? await this.referenceProof(surface, binding.sessionId, requestId, sources, signal, binding.viewStamp)
      : await this.linkedReadScope(surface, binding.purpose==='source-bound'?binding.tabId:undefined, binding.sessionId,
        requestId, sources, signal, v3 ? undefined : binding.linkedProof!,binding.purpose==='conversation-view'?binding.viewStamp:undefined);
    signal.throwIfAborted();
    check();
    if (v3) {
      const baseline = binding.linkedProof!;
      // Never replace the frozen proof with a late response or add new targets.
      // Collection revisions may change; the requested original edge/document must not.
      if (binding.linkedReads.length > surface.context.sharedDirectoryLimit || proof.originStamp !== baseline.originStamp ||
          proof.grants.some(grant => !baseline.grants.some(original => original.contextId === grant.contextId
            && original.tabId === grant.tabId && original.documentId === grant.documentId
            && original.url === grant.url && original.targetStamp === grant.targetStamp)))
        throw new NativeChannelError('stale-document');
      return proof;
    }
    const origin = this.surface(binding.surfaceId!).context;
    if (binding.linkedReads.filter(source => source.context !== origin).length
      + origin.service.registry.sharedTabs(binding.sessionId).length > MAX_SHARED_TABS) throw new NativeChannelError('scope-mismatch');
    if (binding.linkedReads.some(source => source.context.service.registry.sourceRevision(binding.sessionId) !== source.sourceRevision)) {
      throw new NativeChannelError('stale-document');
    }
    return proof;
  }
  private async captureLinkedRead(binding: Binding | ConversationBinding, requestId: string, source: LinkedReadSource,
    signal: AbortSignal, query: BrowserPageQuery): Promise<{ snapshot: BrowserPageSnapshot; view?: BrowserPageView }> {
    const { context, document } = source;
    const sessionId = binding.sessionId;
    const surface = this.surface(binding.surfaceId!);
    const active = AbortSignal.any([this.signal(surface, signal), ...binding.purpose==='source-bound'&&binding.origin?[binding.origin.signal]:[], context.lifetime.signal]);
    await context.service.refresh(active);
    const v3 = this.referenceV3(binding);
    const proof = v3 ? await this.checkLinkedScope(binding, requestId, active, source) : binding.linkedProof!;
    if (!v3 && context.service.registry.sourceRevision(sessionId) !== source.sourceRevision) throw new NativeChannelError('stale-document');
    const grant = proof.grants.find(grant => grant.tabId === document.tabId)!;
    let view: BrowserPageView | undefined;
    const bridge = { readPage: async (target: BrowserReadRequest, readSignal: AbortSignal) => {
      if (!sameDocument(target, document)) throw new NativeChannelError('stale-document');
      const result = await this.readDocument(context, sessionId, requestId, document, grant.revision, readSignal, query, {
        originSurfaceId: surface.id, ...binding.purpose==='conversation-view'?{originViewStamp:binding.viewStamp}:{originTabId: binding.tabId!}, originStamp: proof.originStamp, targetStamp: grant.targetStamp,
      });
      view = result.page;
      return result;
    } };
    const snapshots = v3
      ? await context.service.registry.captureReference(sessionId, bridge, active, {document, identity: source.referenceIdentity!})
      : await context.service.registry.capture(sessionId, bridge, active, { tabId: document.tabId, documentId: document.documentId });
    return { snapshot: snapshots[0]!, view };
  }
  private async readCreatedPage(binding: Binding, context: WindowContext, request: BrowserPageReadRequest): Promise<BrowserPageReadResult> {
    const { sessionId, requestId, sourceId, query } = request;
    const surface = this.surfaces.get(binding.surfaceId ?? '');
    const resolution = binding.createdDocumentResolution;
    const revision = binding.grantRevision;
    const permissionRevision = binding.permissionRevision;
    if (!context.createdTabReadSupported || !binding.actionOpened || !binding.actionAuthorized || !surface || !resolution
      || revision === undefined || permissionRevision === undefined) throw new NativeChannelError('not-shared');
    const signal = AbortSignal.any([this.signal(surface, request.signal), resolution.signal,
      ...binding.origin ? [binding.origin.signal] : []]);
    const current = () => this.sourceBinding(requestId) === binding && !binding.navigation
      && this.actionToolsAvailable(sessionId, requestId) && binding.grantRevision === revision
      && binding.permissionRevision === permissionRevision && context.service.registry.sourceRevision(sessionId) === binding.sourceRevision;
    signal.throwIfAborted();
    const document = this.createdActionDocument(binding, sourceId);
    if (!current() || document?.documentId !== request.documentId) throw new NativeChannelError('stale-document');
    if (request.afterDOMContentLoaded && !context.createdTabReadyReadSupported) throw new NativeChannelError('unavailable');
    const result = await this.readDocument(context, sessionId, requestId, document, revision, signal, query, {
      permissionRevision, ...request.afterDOMContentLoaded ? { afterDOMContentLoaded: true as const } : {},
    });
    const after = this.createdActionDocument(binding, sourceId);
    if (!current() || !after || !sameDocument(document, after) || !result.page) throw new NativeChannelError('stale-document');
    if (result.page.text.trim()) (binding.verifiedCreatedReadDocuments ??= new Map()).set(sourceId, document.documentId);
    return { sourceId, documentId: document.documentId, url: document.url, title: result.title, capturedAt: result.capturedAt, view: result.page };
  }
  read(request: BrowserPageReadRequest): Promise<BrowserPageReadResult> {
    const owner=this.bindings.get(request.requestId);
    if(owner?.purpose==='conversation-view')return this.readConversationReference(owner,request);
    return this.readPage(request);
  }
  private async readConversationReference(owner:ConversationBinding,request:BrowserPageReadRequest):Promise<BrowserPageReadResult>{
    if(owner.sessionId!==request.sessionId||!this.readAvailable(request)||request.afterDOMContentLoaded)throw new NativeChannelError('not-shared');
    const source=owner.linkedReads.find(source=>source.document.tabId===request.sourceId&&source.document.documentId===request.documentId);
    if(!source)throw new NativeChannelError('not-shared');
    const signal=this.signal(this.surface(owner.surfaceId),request.signal);owner.active++;owner.touched=Date.now();
    try{
      await this.checkLinkedScope(owner,request.requestId,signal,source);
      const {snapshot,view}=await this.captureLinkedRead(owner,request.requestId,source,signal,request.query);
      await this.checkLinkedScope(owner,request.requestId,signal,source);
      if(!view)throw fail();
      return {sourceId:snapshot.tabId,documentId:snapshot.documentId,title:snapshot.title,url:snapshot.url,capturedAt:snapshot.capturedAt,view};
    }finally{owner.active--;owner.touched=Date.now();}
  }
  private async readPage(request: BrowserPageReadRequest, compareGrant = false): Promise<BrowserPageReadResult> {
    request.signal.throwIfAborted();
    const binding = this.sourceBinding(request.requestId);
    if (!binding || !binding.context?.pageReadSupported || binding.sessionId !== request.sessionId || binding.selectionOnly
      || request.afterDOMContentLoaded && (!binding.createdTabs?.has(request.sourceId) || binding.documents?.some(document => document.tabId === request.sourceId)))
      throw new NativeChannelError('not-shared');
    const context = binding.context, signal = AbortSignal.any([request.signal, context.lifetime.signal]);
    binding.active++; binding.touched = Date.now();
    try {
      const linked = binding.linkedReads.find(source => source.document.tabId === request.sourceId);
      if (linked) {
        if (!binding.linkedReady || linked.document.documentId !== request.documentId) throw new NativeChannelError('not-shared');
        const active = AbortSignal.any([signal, linked.context.lifetime.signal,
          this.surface(binding.surfaceId!).lifetime.signal, binding.origin!.signal]);
        await this.checkLinkedScope(binding, request.requestId, active);
        if (!binding.linkedReady) throw new NativeChannelError('canceled');
        const { snapshot, view } = await this.captureLinkedRead(binding, request.requestId, linked, active, request.query);
        // This Native check admits the read. Results admitted before a later
        // revocation are historical evidence owned by DSH's official tool log.
        await this.checkLinkedScope(binding, request.requestId, active);
        if (!binding.linkedReady) throw new NativeChannelError('canceled');
        if (!view) throw fail();
        return { sourceId: snapshot.tabId, documentId: snapshot.documentId, title: snapshot.title, url: snapshot.url, capturedAt: snapshot.capturedAt, view };
      }
      if (binding.createdTabs?.has(request.sourceId) && !binding.documents?.some(document => document.tabId === request.sourceId))
        return await this.readCreatedPage(binding, context, request);
      if (binding.grantRevision === undefined) throw new NativeChannelError('not-shared');
      await this.refreshBrowserMetadata(context,signal);
      if (context.service.registry.sourceRevision(request.sessionId) !== binding.sourceRevision) throw new NativeChannelError('stale-document');
      const revision = await context.service.authorize(request.sessionId, signal, compareGrant ? {
        sourceRevision: binding.sourceRevision, expectedRevision: binding.grantRevision,
      } : undefined);
      // Native permission epochs catch revoke/regrant even if catalog refresh coalesced the changes.
      if (revision !== binding.grantRevision || context.service.registry.sourceRevision(request.sessionId) !== binding.sourceRevision) throw new NativeChannelError('stale-document');
      let view: BrowserPageView | undefined;
      const snapshots = await context.service.registry.capture(request.sessionId, { readPage: async (document, active) => {
        const raw = await this.readDocument(context, request.sessionId, request.requestId, document, revision, active, request.query);
        view = raw.page; return raw;
      } }, signal, { tabId: request.sourceId, documentId: request.documentId });
      signal.throwIfAborted();
      if (context.service.registry.sourceRevision(request.sessionId) !== binding.sourceRevision || !view || snapshots.length !== 1) throw new NativeChannelError('stale-document');
      const snapshot = snapshots[0]!;
      return { sourceId: snapshot.tabId, documentId: snapshot.documentId, title: snapshot.title, url: snapshot.url, capturedAt: snapshot.capturedAt, view };
    } finally { binding.active--; binding.touched = Date.now(); }
  }
  async prepare(request: BrowserContextPreparation): Promise<BrowserTurnContext> {
    request.signal.throwIfAborted(); const owner = this.bindings.get(request.requestId);
    if (owner?.purpose === 'conversation-view') {
      if(owner.sessionId!==request.sessionId)throw new NativeChannelError('scope-mismatch');
      if(this.referenceV3(owner))await this.checkReferenceOwner(owner,request.requestId,request.signal);
      else if(owner.linkedReads.length)await this.checkLinkedScope(owner,request.requestId,request.signal);
      return {status: owner.linkedReads.length?'not-shared':'unavailable', sources: [],
      ...owner.linkedReads.length?{linkedSources:owner.linkedReads.slice(0, owner.sourceDirectory ? SOURCE_DIRECTORY_PREVIEW_ITEMS : undefined)
        .map(({document:d})=>({id:d.tabId,documentId:d.documentId,url:d.url,title:d.title}))}:{},
      ...owner.sourceDirectory ? {sourceDirectory: {version: SOURCE_DIRECTORY_VERSION, total: owner.sourceDirectory.items.length}} : {},
      ...this.surfaces.get(owner.surfaceId)?.workspaceCurrentSourceSupported ? {workspaceCurrentSource:
        this.workspaceCurrentSource(request) ?? {status: 'unavailable' as const, reason: 'stale-document' as const}} : {}};
    }
    const binding = this.sourceBinding(request.requestId);
    if (!binding || binding.sessionId !== request.sessionId || !binding.context) return { status: 'unavailable', sources: [] };
    const diagnostic = this.onPreparationFact ? {started: performance.now(), attempt: 0 as const} : undefined;
    const canRetainIdentity = () => this.sourceBinding(request.requestId) === binding && !binding.documents && binding.active === 0
      && this.firstActionUnopened(binding) && !binding.firstActionNavigation && !binding.browserInfoEnded
      && !binding.browserNavigation?.wasUsed && !binding.createdTabs?.size && !binding.retiredReadback
      && binding.context!.service.registry.sourceRevision(request.sessionId) === binding.sourceRevision
      && binding.context!.service.sharingVersion === binding.sharingVersion;
    const original = canRetainIdentity() ? {
      sourceRevision: binding.sourceRevision, sharingVersion: binding.sharingVersion,
      tabIds: Object.freeze(binding.context.service.registry.sharedTabs(request.sessionId).map(tab => tab.tabId)),
      documents: binding.context.service.registry.sharedPages(request.sessionId),
    } : undefined;
    let failedRead: {error: unknown; revision: number} | undefined;
    try {
      try {
        return withLinkedReferences(await this.captureContext(binding, request, undefined, diagnostic), binding);
      } catch (error) {
        if (!(error instanceof NativeChannelError) || error.code !== 'stale-document' ||
            !binding.context.initialObservationRecoverySupported || binding.grantRevision === undefined ||
            !binding.surfaceId || binding.linkedProof || binding.actionEnded || this.sourceBinding(request.requestId) !== binding) throw error;
        // Retry a same-document extraction once under the existing grant.
        const signal = AbortSignal.any([this.signal(this.surface(binding.surfaceId), request.signal),
          ...binding.origin ? [binding.origin.signal] : []]);
        return await this.captureContext(binding, { ...request, signal }, binding.grantRevision,
          diagnostic ? {...diagnostic, attempt: 1} : undefined,
          (error, revision) => {failedRead = {error, revision};});
      }
    } catch (error) {
      request.signal.throwIfAborted();
      if (!(error instanceof NativeChannelError && error.code === 'stale-document')
          && !(error instanceof BrowserContextError && error.code === 'source-changed')) throw error;
      if (error instanceof NativeChannelError && error.code === 'stale-document' && failedRead?.error === error
        && original?.documents.length && canRetainIdentity() && failedRead.revision === binding.grantRevision && binding.surfaceId) {
        const signal = AbortSignal.any([this.signal(this.surface(binding.surfaceId), request.signal),
          ...binding.origin ? [binding.origin.signal] : []]);
        try {
          await binding.context.service.verifyReadGrant(request.sessionId, {...original, revision: failedRead.revision}, signal);
          signal.throwIfAborted();
          if (!canRetainIdentity() || binding.grantRevision !== failedRead.revision) throw new NativeChannelError('stale-document');
          binding.documents = original.documents;
          return {status: 'unavailable', sources: [], preparationError: 'read-interrupted',
            observationSources: original.documents.map(document => ({id: document.tabId, documentId: document.documentId,
              url: document.url, title: document.title}))};
        } catch { signal.throwIfAborted(); }
      }
      // A queued question survives a later sharing/navigation change. Its old
      // reading authority does not: admit text with an explicit missing-context
      // fact, never renew the grant or substitute the newly selected webpage.
      return { status: 'unavailable', sources: [], preparationError: 'scope-changed' };
    }
  }
  retireLinkedRead(sessionId: string, requestId: string): void {
    const binding = this.sourceBinding(requestId);
    if (binding?.sessionId === sessionId && binding.linkedProof) binding.linkedReady = false;
    if (binding?.sessionId === sessionId) {
      binding.browserNavigation?.retireTaskCreation();
      void binding.browserNavigation?.end().catch(() => {});
    }
    if (binding?.sessionId === sessionId && binding.retiredReadback?.kind === 'creation-only') {
      binding.retiredReadback.lifetime.abort(new NativeChannelError('canceled'));
      binding.retiredReadback = undefined;
    }
  }
  private async captureContext(binding: Binding, request: BrowserContextPreparation, expectedReadRevision?: number,
    diagnostic?: {readonly started: number; readonly attempt: 0 | 1},
    readFailure?: (error: unknown, revision: number) => void): Promise<BrowserTurnContext> {
    if (binding.selectionOnly) return { status: 'not-shared', sources: [], inputScope: 'selection-only' };
    if (binding.actionsEligible && !binding.actionListening) {
      binding.actionListening = true;
      request.signal.addEventListener('abort', () => { void this.endActions(request.sessionId, request.requestId).catch(() => {}); }, { once: true });
    }
    const context = binding.context!;
    const signal = AbortSignal.any([request.signal, context.lifetime.signal]);
    signal.throwIfAborted();
    binding.active++; binding.touched = Date.now();
    let preparingSources = false;
    let stage: BrowserPreparationFact['stage'] = 'metadata-refresh';
    const observe = (outcome: BrowserPreparationFact['outcome'], error?: unknown) => {
      if (!diagnostic || !this.onPreparationFact) return;
      try {
        const rawCode = signal.aborted ? 'canceled' : error instanceof BrowserContextError ? error.code
          : error instanceof NativeChannelError ? error.code : 'other';
        const code = BROWSER_PREPARATION_CODES.find(value => value === rawCode) ?? 'other';
        const pending = this.onPreparationFact(Object.freeze({sessionId: request.sessionId, requestId: request.requestId,
          time: Date.now(), elapsedMs: Math.max(0, Math.round(performance.now() - diagnostic.started)),
          attempt: diagnostic.attempt, stage, outcome,
          ...outcome === 'error' ? {code} : {}, sourceRevision: binding.sourceRevision,
          currentSourceRevision: context.service.registry.sourceRevision(request.sessionId),
          ...binding.grantRevision !== undefined ? {grantRevision: binding.grantRevision} : {},
          sharedPages: context.service.registry.sharedPages(request.sessionId).length,
          initialRecovery: context.initialObservationRecoverySupported}));
        if (pending) void Promise.resolve(pending).catch(() => {});
      } catch { /* An optional observer cannot affect admission, recovery or cancellation. */ }
    };
    try {
      await this.refreshBrowserMetadata(context,signal);
      stage = 'source-check';
      if (context.service.registry.sourceRevision(request.sessionId) !== binding.sourceRevision) throw new NativeChannelError('stale-document');
      let grant: Promise<number> | undefined;
      const verifyGrant = expectedReadRevision === undefined ? undefined
        : { sourceRevision: binding.sourceRevision, expectedRevision: expectedReadRevision };
      preparingSources = true;
      const snapshots = await context.service.capture(request.sessionId, { readPage: async (document, readSignal) => {
        stage = 'authorize';
        grant ??= context.service.authorize(request.sessionId, readSignal, verifyGrant).then(revision => {
          if (binding.grantRevision !== undefined && binding.grantRevision !== revision) throw new NativeChannelError('stale-document');
          binding.grantRevision = revision;
          // Merely sharing a page or chatting does not arm CU. The first actual
          // operation asks permission through DSH, then lazily opens the runner.
          return revision;
        });
        const revision = await grant; readSignal.throwIfAborted();
        stage = 'read-and-refresh';
        return this.readDocument(context, request.sessionId, request.requestId, document, revision, readSignal, undefined, undefined,
          diagnostic ? next => {stage = next;} : undefined, readFailure);
      } }, signal);
      if (verifyGrant) {
        stage = 'grant-verify';
        const revision = await context.service.authorize(request.sessionId, signal, verifyGrant);
        signal.throwIfAborted();
        if (revision !== expectedReadRevision || binding.actionEnded || this.sourceBinding(request.requestId) !== binding ||
            context.service.registry.sourceRevision(request.sessionId) !== binding.sourceRevision) throw new NativeChannelError('stale-document');
      }
      binding.documents = Object.freeze(snapshots.map(snapshot => Object.freeze({ profileId: snapshot.profileId, windowId: snapshot.windowId,
        tabId: snapshot.tabId, documentId: snapshot.documentId, url: snapshot.url, title: snapshot.title })));
      stage = 'complete';
      observe(snapshots.length ? 'ready' : 'not-shared');
      return { status: snapshots.length ? 'ready' : 'not-shared', messagePage: binding.messagePage,
        sources: snapshots.map(snapshot => ({ id: snapshot.tabId, documentId: snapshot.documentId, url: snapshot.url, title: snapshot.title,
          capturedAt: snapshot.capturedAt, text: snapshot.text, ...snapshot.preview !== undefined ? {preview: snapshot.preview} : {}, truncated: snapshot.truncated })) };
    } catch (error) {
      observe('error', error);
      signal.throwIfAborted();
      if (expectedReadRevision !== undefined || !preparingSources || !(error instanceof NativeChannelError) || error.code !== 'unsupported-page'
        || binding.grantRevision === undefined) throw error;
      // Preserve atomic capture: earlier bodies in this batch were not admitted.
      // Publish a failure fact rather than blocking unrelated ordinary chat.
      await context.service.refresh(signal);
      const revision = await context.service.authorize(request.sessionId, signal);
      signal.throwIfAborted();
      if (revision !== binding.grantRevision || context.service.registry.sourceRevision(request.sessionId) !== binding.sourceRevision) {
        throw new NativeChannelError('stale-document');
      }
      return { status: 'unavailable', sources: [], preparationError: 'unsupported-page' };
    } finally { binding.active--; binding.touched = Date.now(); }
  }
  private revokeAll(): void {
    if (this.closed) return; this.closed = true;
    for (const context of this.contexts.values()) { context.background.dirty = false; context.lifetime.abort(new NativeChannelError('service-lost')); }
    for (const surface of [...this.surfaces.values()]) this.closeSurface(surface);
    this.contexts.clear();
  }
  async close(): Promise<void> { this.revokeAll(); await this.channel.close(); }
}
