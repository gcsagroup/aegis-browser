import {fieldViewKey} from '../browser/workspace-field.ts';
import {uiText, uiLocale} from '../ui-locale.ts';
import {createExecutionProcess} from './execution-process.ts';
import {createFileDrop} from './file-drop.ts';
import {continuationPrompt, continuationLabel} from '../continuation.ts';
import {pendingContinuationSource} from '../pending-continuation.ts';
import { bootAssistantPage, applyIndexInjections } from './boot.ts';
import { createAssistantHttpTransport, BrowserSelectionError, BrowserCaptureError, type BrowserRegionPicker } from './http-transport.ts';
import { readDraft, writeDraft, acceptDraft, appendDraftSelection, touchDraft } from './draft.ts';
import { PersistentDrafts, type EditorDraftContents } from './persistent-drafts.ts';
import { TEXT_DRAFT_LIMITS, textDraftUuid } from '../text-drafts.ts';
import { createCompactTextInput } from './compact-text.ts';
import { createInputDelivery, continuationInbox } from './input-delivery.ts';
import type {InterruptionTarget} from '../interruption.ts';
import {refusalId, sendRefusals} from '../bridge-notices.ts';
import { renderMarkdown } from './markdown.ts';
import { createCopyControl } from './clipboard.ts';
import { answerVersions, continuableTurnBoundary, latestTurnBoundary, presentTurnProgress, observedFields, projectTranscript, type StopPresentation, type TranscriptRow } from './transcript.ts';
import { createTurnEvidence } from './turn-evidence.ts';
import { createHistoryLabels } from './history-labels.ts';
import { icon, setCloseIcon } from './icons.ts';
import { cachedPageFavicon, pageIcon, updatePageIcon } from './page-icon.ts';
import { finishStartup, startupStep } from './startup.ts';
import { waitForAbort } from '../abort.ts';
import { AssistantUiError, startupFailure, formatUiError, knownSubmissionRefusal, imageInputRefusal } from './error-notice.ts';
import { createConversationViewport, type ViewportUserRow } from './conversation-viewport.ts';
import { createModelPicker } from './model-picker.ts';
import { createSessionStatistics } from './session-statistics.ts';
import { createSkillPicker } from './skill-picker.ts';
import { hideComposerPopover, showComposerPopover } from './composer-popover.ts';
import { createActionApprovalPanel } from './action-approval.ts';
import { browserActionGesture } from '../browser/actions.ts';
import { createUserMessage as createUserMessageView } from './user-message.ts';
import { createFileDownloads } from './file-downloads.ts';
import { createConversationExport, createSettingsMenu, createArchiveConfirmation, conversationMenuButton } from './conversation-settings.ts';
import { createFileCard } from './file-card.ts';
import { createFileAttachment } from './file-attachment.ts';
import { DocumentDrafts, type DocumentDraft } from './document-drafts.ts';
import { FILE_ACCEPT } from '../files/formats.ts';
import { parseBrowserSurfaceState, type BrowserSurfaceState } from './browser-context.ts';
import { createLinkedSourcePicker } from './linked-source-picker.ts';
import {confirmWorkspaceView} from './workspace-view.ts';
import {createWorkspacePreview} from './workspace-preview.ts';
import {assistantText} from './assistant-text.ts';
import type {NativeConversationView} from '../browser/conversation-view.ts';
import type { LinkedReadSelection } from '../browser/native-client.ts';
import { parseBrowserSelection, selectionPrompt, type BrowserSelection } from '../browser/selection.ts';
import type { SessionBinding, SessionReference } from '@deepseek-ai/dsh-api-session-controller/client';
import type { SessionId } from '@deepseek-ai/dsh-session/types';
import type { ModelSelection, SessionPromptRequest } from '@deepseek-ai/dsh-api-session-controller/types';
import { ImageDraftStore, ImageDraftError, prepareDraftImage, type ImageDraft, type ImageDraftSource } from './image-drafts.ts';
import { createImageView } from './image-view.ts';
import { createTurnImages } from './turn-images.ts';
import { IMAGE_INPUT_LIMITS } from '../images/policy.ts';
import { regenerationInputs, regenerationSource } from '../regeneration.ts';

const element = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const sessionReady = (owner: SessionBinding) => owner.session.getSnapshot().openState === 'open';
// 以本地错误对象识别状态，避免用译文判断不同的拒绝原因。
const syncInterrupted = new Error('chat.syncInterrupted');
const sessionArchived = new Error('chat.archived');
function sendFailureNotice(error: unknown): string {
  if (error instanceof AssistantUiError && error.phase === 'send-prepare') return error.localizedMessage;
  if (error instanceof AssistantUiError && error.code === 'REASONING_NOT_APPLIED') return uiText('model.reasoningNotApplied');
  if (error instanceof AssistantUiError && error.phase === 'model-select') return formatUiError(error);
  const known = knownSubmissionRefusal(error); if (known) return known;
  const message = error && typeof error === 'object' && 'message' in error ? error.message : undefined;
  if (error === syncInterrupted) return uiText('chat.syncInterrupted');
  if (error === sessionArchived) return uiText('chat.archived');
  return uiText(refusalId(sendRefusals, message) ?? 'send.unconfirmed');
}
let pageClosed = false;
window.addEventListener('pagehide', () => { pageClosed = true; }, { once: true });
const messages = element<HTMLElement>('messages');
const jumpLatest = element<HTMLButtonElement>('jump-latest');
function setJumpHidden(hidden: boolean) {
  if (pageClosed) return;
  if (hidden && document.activeElement === jumpLatest) {
    const editor = element<HTMLTextAreaElement>('input');
    (editor.disabled ? messages : editor).focus({ preventScroll: true });
  }
  jumpLatest.hidden = hidden;
}
const viewport = createConversationViewport(messages, atLatest => {
  setJumpHidden(atLatest || !element('loading-state').hidden);
});
jumpLatest.addEventListener('click', () => viewport.followLatest());
const input = element<HTMLTextAreaElement>('input');
const form = element<HTMLFormElement>('composer');
const send = element<HTMLButtonElement>('send');
const sendGlyph = send.firstElementChild!;
const playGlyph = icon(document, 'play');
const stop = element<HTMLButtonElement>('stop');
const newChat = element<HTMLButtonElement>('new');
const historySearchStatus = element<HTMLElement>('history-search-status');
const historySearchResults = element<HTMLElement>('history-search-results');
const historyEmpty = element<HTMLElement>('history-empty');
const status = element<HTMLElement>('status');
const sharedPage = element<HTMLElement>('shared-page');
const sharedCapacity = element<HTMLElement>('shared-capacity');
const manageSharing = element<HTMLButtonElement>('manage-sharing');
let continueSharedConversation = element<HTMLButtonElement>('continue-shared-conversation');
const addPages = element<HTMLButtonElement>('add-pages');
const pagePicker = element<HTMLElement>('page-picker');
const pageOptions = element<HTMLElement>('page-options');
const pickerMore = element<HTMLButtonElement>('picker-more');
const pickerLinked = element<HTMLButtonElement>('picker-linked');
const linkedSourceList = element<HTMLElement>('linked-source-options');
const linkedSourceStatus = element<HTMLElement>('linked-source-status');
const pickerBack = element<HTMLButtonElement>('picker-back');
const pickerNavigation = element<HTMLElement>('picker-navigation');
const pickerLimit = element<HTMLElement>('picker-limit');
const announcement = element<HTMLElement>('answer-announcement');
const conversationTitle = element<HTMLElement>('conversation-title');
const more = element<HTMLButtonElement>('more');
const historyPanel = element<HTMLElement>('history-panel');
const historyContext = element<HTMLElement>('history-context');
const sharedSummary = element<HTMLButtonElement>('shared-summary');
const sharedCount = element<HTMLElement>('shared-count');
const sharedDetails = element<HTMLElement>('shared-details');
const browserMode = element<HTMLButtonElement>('browser-mode');
const workspaceMode = element<HTMLButtonElement>('workspace-mode');
const sharedOptions = element<HTMLElement>('shared-options');
const sharedSingle = element<HTMLElement>('shared-single');
const sharedSingleTitle = element<HTMLElement>('shared-single-title');
const removeSingle = element<HTMLButtonElement>('remove-single');
const quotePreview = element<HTMLElement>('quote-preview');
const quoteItems = element<HTMLElement>('quote-items');
const imagePreview = element<HTMLElement>('image-preview');
const imageItems = element<HTMLElement>('image-items');
const attachmentNotice = element<HTMLElement>('attachment-notice');
const attachmentNoticeText = element<HTMLElement>('attachment-notice-text');
element<HTMLButtonElement>('dismiss-attachment-notice').addEventListener('click', () => { attachmentNotice.hidden = true; });
const captureRegion = element<HTMLButtonElement>('capture-region');
const sharedEmpty = element<HTMLElement>('shared-empty');
const loadingState = element<HTMLElement>('loading-state');
const loadingLabel = element<HTMLElement>('loading-label');
const loadingHint = element<HTMLElement>('loading-hint');
const loadingRetry = element<HTMLButtonElement>('loading-retry');
let retryLoading: (() => void) | undefined;
loadingRetry.addEventListener('click', () => retryLoading?.());
function showLoading(text: string, error = false, retry?: () => void) {
  if (pageClosed) return;
  report(text, error); status.hidden = true;
  setJumpHidden(true); conversationTitle.classList.add('pending-title');
  loadingState.hidden = false; loadingState.classList.toggle('failed', error);
  loadingLabel.textContent = text;
  // Retry availability is a fact; never infer UI behavior from translated prose.
  loadingHint.hidden = !error || !retry;
  loadingHint.textContent = retry ? uiText('startup.preserveDrafts') : uiText('startup.reopenSidebar');
  retryLoading = retry; loadingRetry.hidden = !retry;
  messages.setAttribute('aria-busy', String(!error));
}
function hideLoading(startupReady = false) {
  // The first binding alone is not the whole surface: title, browser context
  // and controls must all be projected before exposing the initial frame.
  if (document.body.classList.contains('starting') && !startupReady) return;
  loadingState.hidden = true; status.hidden = false; retryLoading = undefined;
  conversationTitle.classList.remove('pending-title'); messages.removeAttribute('aria-busy');
  if (document.body.classList.contains('starting')) {
    document.body.classList.remove('starting'); document.body.classList.add('ready-reveal');
  }
  viewport.refresh();
}
const progress = document.createElement('div'); progress.className = 'turn-progress'; progress.hidden = true; progress.setAttribute('role', 'status'); progress.setAttribute('aria-live', 'polite');
const wave = document.createElement('span'); wave.className = 'progress-wave'; wave.setAttribute('aria-hidden', 'true');
for (let i = 0; i < 3; i++) wave.append(document.createElement('i'));
const progressSearch = icon(document, 'search'); progressSearch.classList.add('progress-search'); progressSearch.toggleAttribute('hidden', true);
const progressText = document.createElement('span'); progressText.className = 'progress-text'; progress.append(wave, progressSearch, progressText);
const resizeEditor = () => { input.style.height = 'auto'; input.style.height = `${input.scrollHeight}px`; };
const compactInput = createCompactTextInput(input); input.before(compactInput.element);
window.addEventListener('pagehide', () => compactInput.dispose(), { once: true });
// The surface is usable before Client startup. Even an explicit clear must win
// over a stored draft when the first session finishes loading.
let initialInputEdited = false;
input.addEventListener('input', () => { initialInputEdited = true; }, { once: true });
const statusLabel = document.createElement('span');
const visionSettings = document.createElement('a');
visionSettings.href = '#'; visionSettings.className = 'status-settings'; visionSettings.textContent = uiText('settings.go'); visionSettings.hidden = true;
status.replaceChildren(statusLabel, visionSettings);
const report = (text: string, error = false, settingsAction = false) => {
  if (statusLabel.textContent !== text) statusLabel.textContent = text;
  status.hidden = !text;
  visionSettings.hidden = !settingsAction;
  const label = settingsAction ? uiText('settings.go') : '';
  if (visionSettings.textContent !== label) visionSettings.textContent = label;
  status.classList.toggle('error', error);
};
const stored = (key: string) => { try { return localStorage.getItem(key); } catch { return null; } };
const store = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* Storage is optional UI state. */ } };
const draftsInView = new Map<string, string | null>();
let draftChanged = (_id: string) => {};
const draftStorage = {
  getItem(key: string) {
    const current = draftsInView.get(key); if (current !== undefined) return current;
    // An old WebView's quote cannot restore permission to read that page.
    let initial: string | null = null;
    try {
      const value = JSON.parse(stored(key) ?? 'null');
      if (value) initial = JSON.stringify({ revision: value.revision, text: value.text, handledSelections: value.handledSelections });
    } catch { /* The Host restore can still provide the draft. */ }
    // Even a blank editor belongs to this view. Later changes take the
    // versioned Host path rather than silently resetting its edit baseline.
    draftsInView.set(key, initial);
    return initial;
  },
  setItem(key: string, value: string) {
    draftsInView.set(key, value);
    const draft = JSON.parse(value); store(key, JSON.stringify({ revision: draft.revision, text: draft.text, handledSelections: draft.handledSelections }));
    draftChanged(key.slice('aegis.draft.'.length));
  },
};

async function main(signal: AbortSignal) {
  signal.throwIfAborted();
  const token = location.hash.slice(1);
  globalThis.history.replaceState(null, '', '/');
  if (!/^[a-f0-9]{64}$/.test(token)) throw new AssistantUiError('STARTUP_CAPABILITY_REQUIRED');
  showLoading(uiText('assistant.preparing'));
  const payload = await startupStep('STARTUP_BOOT_REQUEST_FAILED', () => fetch('/boot', { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store', signal }));
  signal.throwIfAborted();
  if (!payload.ok) throw new AssistantUiError([401, 403, 410].includes(payload.status) ? 'STARTUP_CONNECTION_EXPIRED' : 'STARTUP_HTTP_FAILED', { httpStatus: payload.status });
  const boot = await startupStep('STARTUP_BOOT_RESPONSE_INVALID', () => payload.json());
  signal.throwIfAborted();
  const loadScript = async (path: string) => {
    const target = new URL(path, location.href);
    if (target.origin !== location.origin) throw new AssistantUiError('STARTUP_RESOURCE_FAILED');
    await new Promise<void>((accept, reject) => {
      signal.throwIfAborted();
      const script = document.createElement('script');
      script.src = target.href;
      const cleanup = () => { signal.removeEventListener('abort', aborted); script.onload = null; script.onerror = null; };
      const aborted = () => { cleanup(); script.remove(); reject(signal.reason); };
      script.onload = () => { cleanup(); accept(); };
      script.onerror = () => { cleanup(); reject(new AssistantUiError('STARTUP_RESOURCE_FAILED')); };
      signal.addEventListener('abort', aborted, { once: true });
      document.head.append(script);
    });
    signal.throwIfAborted();
  };
  showLoading(uiText('assistant.preparing'));
  await startupStep('STARTUP_RESOURCE_FAILED', () => applyIndexInjections(boot.injections, loadScript));
  signal.throwIfAborted();
  let initializing = true;
  const http = await startupStep('STARTUP_VIEW_UNAVAILABLE', () => createAssistantHttpTransport({ token, signal }));
  // The official upload service selects this page-owned physical carrier at boot.
  Object.assign(globalThis, { __DSH_FILE_UPLOAD__: { fetch: http.fileUploadFetch } });
  let disposePage: (() => Promise<void>) | undefined;
  let disposeViewListeners = () => {};
  const abortStartup = () => { disposeViewListeners(); void http.dispose(); void disposePage?.(); };
  signal.addEventListener('abort', abortStartup, { once: true });
  try {
  signal.throwIfAborted();
  const page = await startupStep('STARTUP_CLIENT_UNAVAILABLE', () => bootAssistantPage({ ...http.transport, loadBundle: loadScript }));
  disposePage = page.dispose;
  signal.throwIfAborted();
  const { sessions, connection, fileUpload } = page.services;
  if (connection.generation.getSnapshot() === undefined) {
    // DSH suspends automatic dialing offline. Our transport is the same
    // loopback service that just served /boot. Try it once, never the model.
    if (navigator.onLine === false && !signal.aborted) connection.reconnect();
    await new Promise<void>((accept, reject) => {
      let remove = () => {};
      const abort = () => { remove(); reject(signal.reason); };
      signal.addEventListener('abort', abort, { once: true });
      const check = () => {
        if (connection.generation.getSnapshot() !== undefined) { signal.removeEventListener('abort', abort); remove(); accept(); }
      };
      remove = connection.generation.subscribe(check);
      check();
    });
  }
  signal.throwIfAborted();
  let binding: SessionBinding | undefined;
  const statistics = createSessionStatistics(element('session-statistics'), connection);
  let renderedSharedOfferKey: string | undefined;
  // The editor belongs to the user's selected session even while its official
  // Client binding is loading. Loading must never overwrite new typing.
  let editorSessionId: SessionId | undefined;
  let reference: SessionReference | undefined;
  // Keep only recent official Client scopes, never a second transcript store.
  // Three follows plus the shared control/browser/approval streams fit the
  // existing transport budget; eviction uses the SDK's normal teardown.
  const recentReferences = new Map<SessionId, SessionReference>();
  let removeEvents: (() => void) | undefined;
  let removeState: (() => void) | undefined;
  let selecting = 0;
  let selectionLifetime = new AbortController();
  const firstBinding = Promise.withResolvers<void>();
  void firstBinding.promise.catch(() => {});
  // A create intent may supersede another create without abandoning an
  // existing session load before the new session has actually been created.
  let selectionIntent = 0;
  // Pending UI commands are scoped to their conversation, not model-run state.
  const submissions = new Set<SessionId>();
  // Exact RPC errors already handled by acceptance or a confirmed model change.
  // The official Client remains the owner of its promptError state.
  const handledPromptErrors = new WeakSet<object>();
  const retrying = new Map<SessionId, { actionId: string; preparation: AbortController }>();
  const editingQuestions = new Map<SessionId, AbortController>();
  const editIntents = new Map<string, { actionId: string; text: string }>();
  const retryIntents = new Map<SessionId, { actionId: string; endedTurn: number; endSeq: number; presenting?: boolean }>();
  let retryPlaceholder: HTMLElement | undefined;
  const chosenVersions = new Map<number, number>();
  const stops = new Map<SessionId, StopPresentation>();
  const archiveRefreshFailed = Symbol('archiveRefreshFailed');
  let operationError: string | typeof archiveRefreshFailed | undefined;
  let approvalWatchError: string | undefined;
  const hasNativeBrowser = boot.browser?.connected === true;
  const playwrightWorkspace = boot.browser?.workspace === 'playwright';
  if (playwrightWorkspace) {
    browserMode.title = uiText('browser.controlHint');
    browserMode.lastElementChild!.textContent = uiText('browser.controlMode');
  }
  let liveBrowser: BrowserSurfaceState | undefined;
  // Native-confirmed projection for the explicit background research mode.
  // Page metadata/selection remains separate and is never a workspace stamp.
  let workspaceView: NativeConversationView | undefined;
  const browserViewGesture = () => {
    const view = liveBrowser?.materialView;
    return workspaceView && view?.sessionId === workspaceView.sessionId && view?.stamp === workspaceView.stamp && liveBrowser?.currentSourceKey
      ? {viewStamp:view.stamp,currentSourceKey:liveBrowser.currentSourceKey} : undefined;
  };
  let workspaceChanging = false;
  const exclusiveWorkspace = () => !!workspaceView && !liveBrowser?.canUseCurrentSource;
  let workspaceRefreshRunning = false;
  let workspaceRefreshPending = false;
  // Browser notifications wake a read of the actual Native View. A changed
  // Source CID cannot choose the chat, and a lost command receipt cannot keep
  // the UI (or Stop) attached to the former chat. Coalesce metadata reads only.
  function refreshWorkspaceView() {
    workspaceRefreshPending = true;
    if (workspaceRefreshRunning || workspaceChanging || !workspaceView || !liveBrowser?.canUseCurrentSource || browserDisposed) return;
    workspaceRefreshRunning = true;
    void (async () => {
      while (workspaceRefreshPending && !workspaceChanging && workspaceView && !browserDisposed) {
        workspaceRefreshPending = false;
        const previous: NativeConversationView = workspaceView;
        const confirmed = await http.conversationView(browserSignal);
        if (workspaceView !== previous || workspaceChanging || browserDisposed) break;
        if (confirmed.stamp !== previous.stamp) {
          workspaceView = confirmed;
          // 原生会话切换可能先于共享目录通知。先撤掉旧授权，再用同一轮快照
          // 恢复容量提示与草稿，避免返回会话时短暂显示上一会话的共享状态。
          if (liveBrowser?.materialView?.stamp !== confirmed.stamp || liveBrowser?.materialView?.sessionId !== confirmed.sessionId) {
            renderSharedPage(); renderControls();
            const state = await http.browserState().catch(() => undefined);
            if (workspaceView !== confirmed || workspaceChanging || browserDisposed) break;
            if (state) applyBrowserState(state);
          }
          if (workspaceView === confirmed && confirmed.sessionId && confirmed.sessionId !== editorSessionId)
            await select(confirmed.sessionId as SessionId);
          renderSharedPage(); renderControls();
        }
      }
    })().catch(() => {/* Keep the confirmed selection; the next metadata notification retries the read. */})
      .finally(() => {
        workspaceRefreshRunning = false;
        if (workspaceRefreshPending && !workspaceChanging && workspaceView && !browserDisposed) refreshWorkspaceView();
      });
  }
  const selectedConversation = (id: string) => !hasNativeBrowser || (workspaceView
    ? workspaceView.sessionId === id : liveBrowser?.sessionId === id && !!liveBrowser.selectionKey);
  function workspaceBusy() {
    const id = editorSessionId;
    return workspaceChanging || initializing || !connected || creatingConversation || !!imageOperation || !!regionMode
      || imagesLoading || documentsLoading || !!id && (submissions.has(id) || imageUploads.has(id)
        || editingQuestions.has(id) || retrying.has(id) || capturingSelections.has(id) || sharingMutations.has(id)
        || persistentLoading.has(id)) || !!binding?.session.getSnapshot().running;
  }
  async function openWorkspace(target?: SessionId, fresh = false) {
    if (workspaceBusy() || !liveBrowser?.canUseWorkspace) return;
    if (!liveBrowser.canUseCurrentSource && (linkedSources.count() || editorSessionId && readDraft(draftStorage, editorSessionId).selections.length)) {
      operationError = uiText('workspace.clearQuotes'); renderControls(); return;
    }
    // Freeze the user's visible view/source before any network await. A later
    // history choice must win rather than being overwritten by a fresh chat.
    const intentView = workspaceView ?? liveBrowser.materialView;
    const intentSource = liveBrowser.currentSourceKey ?? undefined;
    const lifecycle = liveBrowser.conversationLifecycleVersion === 1;
    workspaceChanging = true; closeHistoryPanel(); closePicker(); operationError = undefined; renderControls();
    try {
      const previous = intentView ?? await http.conversationView();
      if (fresh && lifecycle) {
        const state = await http.createWindowConversation(previous.stamp, intentSource, browserSignal);
        // The same versioned state path handles both watch and command replies.
        // A delayed Y receipt cannot select Y after a newer Z watch won.
        applyBrowserState(state); return;
      }
      const id = target ?? (!fresh ? previous.sessionId as SessionId | null : null) ?? await sessions.create();
      const confirmed = await confirmWorkspaceView(http, id, previous.stamp);
      if (lifecycle) {applyBrowserState(await http.browserState()); return;}
      await select(id);
      if (!binding || binding.sessionId !== id || !sessionReady(binding) || browserDisposed)
        throw Error(uiText('workspace.notReady'));
      workspaceView = confirmed;
      applyBrowserState(await http.browserState());
      input.placeholder = '';
    } catch {
      operationError = uiText('workspace.unconfirmed');
      if (!workspaceView && liveBrowser) applyBrowserState(liveBrowser);
    } finally {
      workspaceChanging = false; renderSharedPage(); renderControls();
      if (workspaceView && !browserDisposed) renderTranscript(false);
      if (!workspaceView && liveBrowser) applyBrowserState(liveBrowser);
      refreshWorkspaceView();
    }
  }
  async function leaveWorkspace() {
    if (workspaceBusy()) return;
    workspaceChanging = true; closeHistoryPanel(); renderControls();
    try {
      const state = parseBrowserSurfaceState(await http.browserState());
      // A watch notification may have arrived while the command was pending.
      // Apply that newer confirmed snapshot when leaving, rather than dropping
      // the mode and then discarding an older command reply in applyBrowserState.
      const latest = liveBrowser && liveBrowser.version > state.version ? liveBrowser : state;
      workspaceView = undefined;
      input.placeholder = uiText('chat.tabOrSkillHint');
      workspaceChanging = false; applyBrowserState(latest);
    } catch {operationError = uiText('tab.unconfirmed');}
    finally {workspaceChanging = false; renderSharedPage(); renderControls();}
  }
  const faviconCache = new Map<string, string>();
  let highestBrowserVersion = -1;
  let browserDisposed = false;
  let focusSerial = 0;
  const focused = (event: Event) => {
    ++focusSerial;
    if (event.type !== 'focusin') return;
    const target = event.target as Node | null;
    // Non-modal menus must not cover the control reached by keyboard Tab.
    // Keep the user's new focus; late command replies cannot reopen the menu.
    if (target && !pagePicker.hidden && !pagePicker.contains(target) && !addPages.contains(target)) closePicker();
    if (target && !historyPanel.hidden && !historyPanel.contains(target) && !historyContext.contains(target) && !more.contains(target)) closeHistoryPanel();
  };
  document.addEventListener('focusin', focused);
  document.addEventListener('pointerdown', focused);
  let pickerOpener: HTMLElement = addPages;
  let pickerGeneration = 0;
  let pickerPage: 'quick' | 'all' | 'linked' = 'quick';
  const linkedSources = createLinkedSourcePicker({ list: linkedSourceList, status: linkedSourceStatus,
    preview: element('linked-source-preview'), fetch: http.browserLinkedReadChoices,
    focusEditor: () => input.focus({ preventScroll: true }), changed: () => { renderPicker(); renderControls(); } });
  let creatingConversation = false;
  let sharedIconKey = '';
  let firstQuestion = '';
  const historyRows = new Map<string, { row: HTMLElement; button: HTMLButtonElement; title: HTMLElement; detail: HTMLElement }>();
  let historyTarget: { id: SessionId; versions: ReadonlyMap<number, number>; key: number } | undefined;
  let historyContextSerial = 0;
  let archivedSessions = new Set<string>();
  let archiveRefresh = 0;
  let archiveReady = false;
  const canWriteSession = (owner: SessionBinding) => !initializing && !workspaceChanging && archiveReady && !archivedSessions.has(owner.sessionId) && sessionReady(owner);
  async function refreshArchived() {
    const generation = ++archiveRefresh;
    archiveReady = false; renderControls();
    try {
      const ids = await http.archivedSessions();
      if (generation !== archiveRefresh || browserDisposed) return;
      archivedSessions = new Set(ids); archiveReady = true;
      if (operationError === archiveRefreshFailed) operationError = undefined;
      renderHistory(); renderControls();
    } catch (error) {
      if (generation === archiveRefresh && !browserDisposed) {
        operationError = archiveRefreshFailed; renderControls();
      }
      throw error;
    }
  }
  const pickerRows = new Map<string, { label: HTMLLabelElement; checkbox: HTMLInputElement; name: HTMLSpanElement }>();
  const sharedRows = new Map<string, { row: HTMLElement; name: HTMLElement; remove: HTMLButtonElement }>();
  // Visual only. The editor owns the draft until admission.
  // Keep the persisted draft until acceptance. Only its presentation moves to the bubble.
  const pendingEditor = new Map<string, string>();
  const sendingText = new Map<SessionId, Extract<TranscriptRow, {kind: 'user'}>>();
  const messageNodes = new Map<string, HTMLElement>();
  const imageStore = new ImageDraftStore();
  let images: readonly ImageDraft[] = [];
  let imageLoadGeneration = 0;
  let imagesLoading = false;
  let imageOperation: { sessionId: SessionId; lifetime: AbortController } | undefined;
  type RegionMode = { sessionId: SessionId; lifetime: AbortController; picker?: BrowserRegionPicker; drafts: Map<string, string>; removed: Set<string>; done: ReturnType<typeof Promise.withResolvers<void>>; failure?: string };
  let regionMode: RegionMode | undefined;
  http.onBeforeClose(async () => { const mode = regionMode; mode?.lifetime.abort(); await mode?.done.promise; });
  let regionAdding = false;
  let captureNotice: string | undefined;
  let quoteDialog: HTMLDialogElement | undefined;
  const imageUploads = new Map<SessionId, AbortController>();
  const imageErrors = new Map<SessionId, { kind: 'draft' | 'submission'; message: string; cancelled?: true;
    modelRefusal?: { provider: string; model: string; error: object } }>();
  const submittedImages = new Map<SessionId, ReadonlySet<string>>();
  const draftImageViews = new Map<string, { row: HTMLElement; view: ReturnType<typeof createImageView> }>();
  const userViews = new Map<HTMLElement, ReturnType<typeof createUserMessageView>>();
  // Presentation-only snapshots avoid reparsing settled messages on each delta.
  const messageSources = new WeakMap<HTMLElement, string>();
  const turnViews = new WeakMap<HTMLElement, { process: ReturnType<typeof createExecutionProcess>; body: HTMLElement; images: ReturnType<typeof createTurnImages>; workspace: ReturnType<typeof createWorkspacePreview>; notice: HTMLElement; answers: Map<string, HTMLElement>; actions: HTMLElement; copy: HTMLButtonElement; retry: HTMLButtonElement; versions: HTMLElement; previous: HTMLButtonElement; next: HTMLButtonElement; versionLabel: HTMLElement; resetCopy(): void; evidence: ReturnType<typeof createTurnEvidence>; text: string }>();
  let currentProgress = '';
  let currentProgressPhase: ReturnType<typeof projectTranscript>['progressPhase'] | undefined;
  let progressTurn: number | undefined;
  let progressRowKey: string | undefined;
  let progressProcess: ReturnType<typeof createExecutionProcess> | undefined;
  let activeHasText = false;
  let finalKeys = new Set<string>();
  let journalDirty = false;
  // One render frame of official settlement identities, not another history.
  const assistantSettlements = new Map<string, string>();
  let searchInProgress = false;
  let pageReadingInProgress = false;
  let thinkingInProgress = false;
  let writingInProgress = false;
  let loadedSkills: readonly string[] = [];
  let renderFrame: number | undefined;
  const sharingMutations = new Map<SessionId, ReturnType<typeof Promise.withResolvers<void>>>();
  const capturingSelections = new Set<SessionId>();
  let captureOperation: { sessionId: SessionId; lifetime: AbortController } | undefined;
  const quoteAttempts = new Map<string, number>();
  const quoteAckRetries = new Map<string, { attempt: number; timer?: ReturnType<typeof setTimeout> }>();
  const browserLifetime = new AbortController();
  const browserSignal = AbortSignal.any([signal, browserLifetime.signal]);
  const historyLabels = createHistoryLabels(sessions);
  let connected = connection.generation.getSnapshot() !== undefined;
  const exportConversation = createCopyControl(document, { label: uiText('common.copy'), withIcon: true, success: uiText('export.copiedMarkdown'), currentKey: () => historyTarget?.key,
    text: () => { const target = historyTarget; if (!target) return ''; return http.sessionMarkdown(target.id, target.versions, browserSignal); } });
  exportConversation.button.className = 'menu-row'; exportConversation.button.id = 'copy-conversation';
  historyContext.append(exportConversation.button, exportConversation.notice);
  exportConversation.button.setAttribute('role', 'menuitem');
  historyContext.addEventListener('keydown', event => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault(); const buttons = [...historyContext.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const index = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
      : (current + (event.key === 'ArrowDown' ? 1 : buttons.length - 1)) % buttons.length;
    buttons[index]?.focus({ preventScroll: true });
  });
  exportConversation.button.addEventListener('click', () => closeHistoryContext(false));
  const subscriptions: (() => void)[] = [];
  subscriptions.push(linkedSources.close);
  const skills = createSkillPicker(input, element('skill-picker'), () => http.skills(), () => {
    closePicker(); closeHistoryPanel(); models.close();
  }, compactInput);
  subscriptions.push(() => skills.dispose());
  const downloads = createFileDownloads(document);
  const inputDelivery = createInputDelivery(document, renderControls);
  form.before(inputDelivery.element); subscriptions.push(() => inputDelivery.dispose());
  // A display clock only. Official Host events still own work and terminal state.
  const progressClock = setInterval(() => { if (connected && binding?.session.getSnapshot().running) renderControls(); }, 1000);
  subscriptions.push(() => clearInterval(progressClock));
  const documentStore = new DocumentDrafts();
  let documents: DocumentDraft[] = [], documentsLoading = false, documentRead = 0;
  const draftVersionKey = (id: string) => `aegis.draft.saved.${id}`;
  const persistentDrafts = new PersistentDrafts(http, () => { if (!browserDisposed) renderControls(); },
    (id, version) => { if (hasNativeBrowser) store(draftVersionKey(id), version); });
  http.onBeforeClose(() => persistentDrafts.flush());
  const persistentLoading = new Set<string>(), restoredDrafts = new Set<string>();
  const draftEdits = new Map<string, number>();
  const backgroundDrafts = new Map<string, EditorDraftContents>();
  const recoveredAttachments = new Map<string, Omit<EditorDraftContents, 'text'>>();
  const attachmentEdits = new Map<string, number>();
  const acceptedEmptyDrafts = new Map<string, string>();
  let projectingSavedDraft = false;
  let draftComposing = false;
  const recoveryNotice = document.createElement('div'); recoveryNotice.id = 'draft-recovery-notice'; recoveryNotice.hidden = true; recoveryNotice.setAttribute('role', 'status');
  const recoveryText = document.createElement('span');
  const keepText = document.createElement('button'); keepText.type = 'button'; keepText.id = 'draft-keep-text'; keepText.textContent = uiText('text.keepOnly');
  recoveryNotice.append(recoveryText, keepText); element('composer-attachments').append(recoveryNotice);
  function missingDraftAttachments(id: string) {
    if (editorSessionId !== id || persistentLoading.has(id) || imagesLoading || documentsLoading) return false;
    const expected = recoveredAttachments.get(id);
    return !!expected && (expected.imageIds.some(id => !images.some(image => image.id === id)) || expected.documentIds.some(id => !documents.some(file => file.id === id))
      || expected.hasSelections && !readDraft(draftStorage, id).selections.length);
  }
  function editorDraftContents(id: string): EditorDraftContents {
    const draft = readDraft(draftStorage, id), expected = recoveredAttachments.get(id);
    return { text: draft.text, imageIds: [...new Set([...images.map(image => image.id), ...expected?.imageIds ?? []])],
      documentIds: [...new Set([...documents.map(file => file.id), ...expected?.documentIds ?? []])],
      hasSelections: !!draft.selections.length || expected?.hasSelections === true };
  }
  function syncEditorDraft(id = editorSessionId, userEdit = false) {
    if (browserDisposed || !id || editorSessionId !== id || archivedSessions.has(id) || persistentLoading.has(id) || !restoredDrafts.has(id) || imagesLoading || documentsLoading) return;
    if (userEdit) acceptedEmptyDrafts.delete(id);
    if (acceptedEmptyDrafts.get(id) === readDraft(draftStorage, id).revision) return;
    if (!missingDraftAttachments(id)) recoveredAttachments.delete(id);
    persistentDrafts.update(id, editorDraftContents(id), userEdit);
  }
  draftChanged = id => {
    if (projectingSavedDraft) return;
    acceptedEmptyDrafts.delete(id); draftEdits.set(id, (draftEdits.get(id) ?? 0) + 1); syncEditorDraft(id as SessionId, true);
  };
  function refreshSharedDraft(id: SessionId, version: unknown) {
    if (browserDisposed || editorSessionId !== id || !textDraftUuid(version)) return;
    void persistentDrafts.refreshText(id, version, (text, previous) => {
      if (browserDisposed || editorSessionId !== id || compactInput.value !== previous || draftComposing) return false;
      const current = editorDraftContents(id);
      if (current.imageIds.length || current.documentIds.length || current.hasSelections) return false;
      projectingSavedDraft = true;
      try {
        // The shared cache may already contain the new text. Record its new
        // editor revision so an older send receipt cannot clear it.
        if (text === current.text) touchDraft(draftStorage, id);
        else writeDraft(draftStorage, id, text);
      }
      finally { projectingSavedDraft = false; }
      compactInput.value = text;
      resizeEditor();
      return true;
    }).catch(() => { /* A later notification can retry the scoped read. */ });
  }
  if (hasNativeBrowser) {
    // The browser only announces a version. Text and authorization still come
    // from the selected conversation's Host draft store.
    const changed = (event: StorageEvent) => {
      const id = editorSessionId;
      if (id && event.key === draftVersionKey(id)) refreshSharedDraft(id, event.newValue);
    };
    const startComposition = () => { draftComposing = true; };
    const finishComposition = () => {
      draftComposing = false;
      const id = editorSessionId;
      if (id) refreshSharedDraft(id, stored(draftVersionKey(id)));
    };
    window.addEventListener('storage', changed);
    input.addEventListener('compositionstart', startComposition);
    input.addEventListener('compositionend', finishComposition);
    subscriptions.push(() => {
      window.removeEventListener('storage', changed);
      input.removeEventListener('compositionstart', startComposition);
      input.removeEventListener('compositionend', finishComposition);
    });
  }
  async function persistAttachmentEdit(id: string, userEdit = true, accepted?: Pick<EditorDraftContents, 'imageIds' | 'documentIds'>) {
    if (browserDisposed || archivedSessions.has(id)) return;
    const generation = (attachmentEdits.get(id) ?? 0) + 1; attachmentEdits.set(id, generation);
    if (userEdit) {
      // A text-only send hides its pending revision. The first attachment belongs
      // to the empty next editor, even if the user has since switched sessions.
      const pending = pendingEditor.get(id);
      if (pending !== undefined && pending === readDraft(draftStorage, id).revision) {
        pendingEditor.delete(id);
        writeDraft(draftStorage, id, '');
      } else {
        touchDraft(draftStorage, id);
      }
    }
    if (accepted) {
      const expected = recoveredAttachments.get(id);
      if (expected) recoveredAttachments.set(id, { ...expected, imageIds: expected.imageIds.filter(key => !accepted.imageIds.includes(key)),
        documentIds: expected.documentIds.filter(key => !accepted.documentIds.includes(key)) });
    }
    try {
      const [actualImages, actualDocuments] = await Promise.all([imageStore.list(id), documentStore.list(id)]);
      if (browserDisposed || archivedSessions.has(id) || attachmentEdits.get(id) !== generation) return;
      const draft = readDraft(draftStorage, id), expected = recoveredAttachments.get(id);
      const contents: EditorDraftContents = { text: draft.text,
        imageIds: [...new Set([...actualImages.map(image => image.id), ...expected?.imageIds ?? []])],
        documentIds: [...new Set([...actualDocuments.map(file => file.id), ...expected?.documentIds ?? []])],
        hasSelections: !!draft.selections.length || expected?.hasSelections === true };
      backgroundDrafts.set(id, contents); persistentDrafts.update(id, contents, userEdit);
    } catch {
      persistentDrafts.unavailable(id, !userEdit);
      throw new Error(uiText('draft.attachmentSaveFailed'));
    }
  }
  async function restoreEditorDraft(id: string, alreadyEdited: boolean) {
    if (restoredDrafts.has(id)) return;
    restoredDrafts.add(id); persistentLoading.add(id);
    const edits = draftEdits.get(id) ?? 0;
    const snapshot = await persistentDrafts.load(id);
    persistentLoading.delete(id);
    if (browserDisposed) return;
    if (snapshot) recoveredAttachments.set(id, snapshot);
    if (snapshot && !alreadyEdited && (draftEdits.get(id) ?? 0) === edits) {
      writeDraft(draftStorage, id, snapshot.text);
      if (!browserDisposed && editorSessionId === id) { compactInput.value = snapshot.text; resizeEditor(); renderQuoteDraft(); }
    }
    if (!browserDisposed && editorSessionId === id) { syncEditorDraft(id as SessionId, alreadyEdited || (draftEdits.get(id) ?? 0) !== edits); renderControls(); }
    else if (!browserDisposed && (alreadyEdited || (draftEdits.get(id) ?? 0) !== edits)) {
      const previous = backgroundDrafts.get(id);
      persistentDrafts.update(id, { text: readDraft(draftStorage, id).text,
        imageIds: [...new Set([...previous?.imageIds ?? [], ...snapshot?.imageIds ?? []])], documentIds: [...new Set([...previous?.documentIds ?? [], ...snapshot?.documentIds ?? []])],
        hasSelections: previous?.hasSelections === true || snapshot?.hasSelections === true });
    }
  }
  keepText.addEventListener('click', () => {
    const id = editorSessionId; if (!id || keepText.disabled || !missingDraftAttachments(id)) return;
    recoveredAttachments.delete(id); acceptedEmptyDrafts.delete(id); syncEditorDraft(id, true); renderControls();
  });
  let filePickerSession: SessionId | undefined;
  const documentPreview = document.createElement('div'); documentPreview.id = 'document-preview'; element('composer-attachments').append(documentPreview);
  const uploadDocuments = conversationMenuButton(document, 'upload-documents', uiText('file.upload'), 'download');
  element('picker-actions').prepend(uploadDocuments);
  const fileInput = document.createElement('input'); fileInput.type = 'file'; fileInput.multiple = true; fileInput.accept = FILE_ACCEPT + ',.png,.jpg,.jpeg,.webp'; fileInput.hidden = true; fileInput.id = 'document-input'; document.body.append(fileInput);
  const generatedCards = new Map<string, ReturnType<typeof createFileCard>>();
  function renderDocuments() {
    documentPreview.replaceChildren(...documents.map(file => {
      const row = document.createElement('div'); row.className = 'document-draft';
      const name = document.createElement('span'); name.textContent = file.name;
      const remove = document.createElement('button'); remove.type = 'button'; setCloseIcon(remove); remove.title = uiText('common.removeNamed', {'0': file.name}); remove.setAttribute('aria-label', remove.title);
      remove.disabled = !!editorSessionId && submissions.has(editorSessionId);
      remove.addEventListener('click', () => { const id = editorSessionId; if (!id || submissions.has(id)) return;
        acceptedEmptyDrafts.delete(id);
        void documentStore.change(id, rows => rows.filter(item => item.id !== file.id)).then(async () => { await persistAttachmentEdit(id); return refreshDocuments(id, true); }).catch(error => { operationError = String(error); renderControls(); }); });
      row.append(name, remove); return row;
    }));
    documentPreview.hidden = !documents.length;
  }
  async function refreshDocuments(id: string, userEdit = false) {
    if (editorSessionId !== id) return;
    const generation = ++documentRead;
    if (editorSessionId === id) { documentsLoading = true; renderControls(); }
    try { const next = await documentStore.list(id); if (editorSessionId === id && generation === documentRead) { documents = next; renderDocuments(); } }
    catch { if (editorSessionId === id && generation === documentRead) operationError = uiText('file.draftUnavailable'); }
    finally { if (editorSessionId === id && generation === documentRead) { documentsLoading = false; syncEditorDraft(id as SessionId, userEdit); renderControls(); } }
  }
  function attachmentSession(): SessionId | undefined {
    const id = editorSessionId;
    return id && binding?.sessionId === id && archiveReady && connected && !initializing && !creatingConversation && !browserDisposed && !browserSignal.aborted
      && !archivedSessions.has(id) && !persistentLoading.has(id) && !documentsLoading && !imagesLoading
      && !submissions.has(id) && !editingQuestions.has(id) && !imageOperation && !regionMode
      && selectedConversation(id) ? id : undefined;
  }
  function addSelectedFiles(id: SessionId, selected: readonly File[]) {
    if (!selected.length) return;
    if (id !== editorSessionId) { operationError = uiText('file.chatChanged'); renderControls(); return; }
    if (attachmentSession() !== id) return;
    closePicker(); closeHistoryPanel(); closeSharedDetails(); operationError = undefined;
    const pictures = selected.filter(file => /\.(png|jpe?g|webp)$/i.test(file.name)), docs = selected.filter(file => !pictures.includes(file));
    if (pictures.length) void addImages(pictures.map(file => ({ blob: file, name: file.name, source: { kind: 'file', capturedAt: new Date().toISOString() } })), false, id);
    if (!docs.length) return;
    if (editorSessionId === id) documentsLoading = true; renderControls();
    void documentStore.add(id, docs).then(async () => { await persistAttachmentEdit(id); acceptedEmptyDrafts.delete(id); return refreshDocuments(id, true); }).catch(error => {
      if (editorSessionId === id) { operationError = error instanceof Error ? error.message : uiText('file.addFailed'); documentsLoading = false; renderControls(); }
    });
  }
  uploadDocuments.addEventListener('click', () => {
    const id = attachmentSession(); if (!id) return;
    closePicker(); filePickerSession = id; fileInput.click();
  });
  fileInput.addEventListener('change', () => {
    const id = filePickerSession, selected = [...fileInput.files ?? []]; filePickerSession = undefined; fileInput.value = '';
    if (id && !browserSignal.aborted && !browserDisposed) addSelectedFiles(id, selected);
  });
  const fileDrop = createFileDrop(document, {available: () => attachmentSession() !== undefined,
    files: files => { const id = attachmentSession(); if (id) addSelectedFiles(id, files); },
    error: message => { operationError = message; renderControls(); },
  });
  const exportDialog = createConversationExport(document, { downloads, log: (id, signal) => http.sessionLog(id, signal) });
  const settings = createSettingsMenu(document, { panel: historyPanel, configure: element<HTMLButtonElement>('conversation-settings-open'), revoke: element<HTMLButtonElement>('revoke-page-actions'), status: element('settings-menu-status'),
    close: () => { closeHistoryPanel(true); }, error: message => { operationError = message; renderControls(); }, ...hasNativeBrowser ? { openSettings: async () => { await http.openAssistantSettings(); models.watchFirstSetup(); } } : {},
    ...hasNativeBrowser ? { actions: { sessionId: () => workspaceView ? undefined : binding?.sessionId, state: id => http.actionPermission(id, 'state'), revoke: id => http.actionPermission(id, 'revoke') } } : {} });
  const openVisionSettings = (event: Event) => {event.preventDefault(); void settings.openSettings();};
  visionSettings.addEventListener('click', openVisionSettings);
  subscriptions.push(() => visionSettings.removeEventListener('click', openVisionSettings));
  const actionApproval = hasNativeBrowser ? createActionApprovalPanel(document, { http, signal: browserSignal, before: form,
    sessionId: () => {
      const id = editorSessionId;
      return id && !workspaceChanging && !creatingConversation &&
        binding?.sessionId === id && selectedConversation(id) ? id : undefined;
    },
    activePage: () => liveBrowser?.document ?? undefined,
    failed: message => { operationError = message; renderControls(); },
    watchChanged: message => { if (approvalWatchError === message) return; approvalWatchError = message; renderControls(); },
  }) : undefined;
  if (actionApproval) { http.onBeforeClose(() => actionApproval.dispose()); subscriptions.push(() => { void actionApproval.dispose(); }); }
  const downloadConversation = conversationMenuButton(document, 'download-conversation', uiText('export.chatFile'), 'download');
  const archiveConversation = conversationMenuButton(document, 'archive-conversation', uiText('chat.archive'), 'archive');
  const archiveDialog = createArchiveConfirmation(document, async id => {
    await persistentDrafts.flush();
    const ids = await http.archiveSession(id); ++archiveRefresh;
    archivedSessions = new Set(ids); archiveReady = true;
    recoveredAttachments.delete(id);
    writeDraft(draftStorage, id, '', null);
    if (editorSessionId === id) { compactInput.value = ''; resizeEditor(); renderQuoteDraft(); }
    renderHistory(); renderControls();
  });
  historyContext.append(downloadConversation, archiveConversation);
  archiveConversation.setAttribute('role', 'menuitem');
  archiveConversation.addEventListener('click', () => { const target = historyTarget; if (!target || archiveConversation.disabled) return; closeHistoryPanel(); archiveDialog.open(target.id, historyLabels.label(target.id)); });
  downloadConversation.setAttribute('role', 'menuitem');
  downloadConversation.addEventListener('click', () => {
    const target = historyTarget; if (!target || downloadConversation.disabled) return;
    closeHistoryPanel();
    exportDialog.open({ sessionId: target.id, title: historyLabels.label(target.id), markdown: signal => http.sessionMarkdown(target.id, target.versions, signal) });
  });
  subscriptions.push(() => { exportDialog.dispose(); archiveDialog.dispose(); settings.dispose(); downloads.dispose(); documentStore.dispose(); fileInput.remove();
    fileDrop.dispose(); for (const card of generatedCards.values()) card.dispose(); generatedCards.clear(); });
  const models = createModelPicker({ catalog: page.services.catalog, button: element<HTMLButtonElement>('model-toggle'), panel: element('model-picker'), sessions,
    ...hasNativeBrowser ? { openSettings: () => settings.openSettings() } : {},
    busy: () => initializing || creatingConversation || !!binding && !binding.session.getSnapshot().running && (submissions.has(binding.sessionId)
      || imageUploads.has(binding.sessionId) || retrying.has(binding.sessionId) || editingQuestions.has(binding.sessionId) || !!retryPlaceholder || imageOperation?.sessionId === binding.sessionId || !!regionMode),
    available: () => connected && !browserDisposed && !!binding && editorSessionId === binding.sessionId
      && selectedConversation(binding.sessionId),
    changed: () => renderControls(),
    opened: () => { closePicker(); closeHistoryPanel(); closeSharedDetails(); },
  });
  subscriptions.push(() => { models.dispose(); statistics.dispose(); });
  function releaseBinding() {
    binding = undefined;
    removeEvents?.(); removeEvents = undefined; removeState?.(); removeState = undefined;
    statistics.bind();
    models.bind(undefined); inputDelivery.bind();
    if (reference && recentReferences.get(reference.sessionId) !== reference) reference.release();
    reference = undefined;
    actionApproval?.changed(); settings.changed();
  }
  const abortFirstBinding = () => firstBinding.reject(signal.reason);
  signal.addEventListener('abort', abortFirstBinding, { once: true });
  subscriptions.push(() => signal.removeEventListener('abort', abortFirstBinding));
  disposeViewListeners = () => {
    compactInput.closePreview();
    closeQuotePreview();
    viewport.dispose(); retryLoading = undefined;
    imageOperation?.lifetime.abort(); imageOperation = undefined;
    const endingRegion = regionMode; endingRegion?.lifetime.abort();
    for (const controller of imageUploads.values()) controller.abort(); imageUploads.clear();
    for (const controller of editingQuestions.values()) controller.abort(); editingQuestions.clear();
    for (const attempt of retrying.values()) attempt.preparation.abort(); retrying.clear();
    if (endingRegion) void endingRegion.done.promise.finally(() => imageStore.dispose()); else imageStore.dispose();
    ++imageLoadGeneration;
    for (const { view } of draftImageViews.values()) view.dispose(); draftImageViews.clear();
    for (const view of userViews.values()) view.dispose(); userViews.clear();
    for (const node of messageNodes.values()) {turnViews.get(node)?.images.dispose(); turnViews.get(node)?.workspace.dispose();}
    captureOperation?.lifetime.abort(); captureOperation = undefined; capturingSelections.clear();
    for (const retry of quoteAckRetries.values()) clearTimeout(retry.timer);
    quoteAckRetries.clear();
    browserDisposed = true; assistantSettlements.clear(); browserLifetime.abort(); selectionLifetime.abort();
    if (renderFrame !== undefined) cancelAnimationFrame(renderFrame);
    document.removeEventListener('focusin', focused);
    document.removeEventListener('pointerdown', focused);
    releaseBinding();
    for (const held of recentReferences.values()) held.release(); recentReferences.clear();
    for (const remove of subscriptions.splice(0)) remove();
  };

  function renderImages() {
    let added = false;
    imagePreview.hidden = images.length === 0;
    const quoteScope = element<HTMLElement>('quote-scope'); quoteScope.hidden = true;
    if (images.length) input.setAttribute('aria-describedby', 'image-scope');
    else if (editorSessionId && readDraft(draftStorage, editorSessionId).selections.length) input.setAttribute('aria-describedby', 'quote-scope');
    else input.removeAttribute('aria-describedby');
    const wanted = new Set(images.map(image => image.id));
    let removedFocusIndex: number | undefined;
    const previousOrder = [...draftImageViews.keys()];
    for (const [id, item] of draftImageViews) if (!wanted.has(id)) {
      if (document.hasFocus() && item.row.contains(document.activeElement)) removedFocusIndex = previousOrder.indexOf(id);
      item.view.dispose(); item.row.remove(); draftImageViews.delete(id);
    }
    for (const image of images) {
      if (draftImageViews.has(image.id)) continue;
      const row = document.createElement('div'); row.className = 'draft-image'; row.dataset.imageId = image.id;
      const view = createImageView(document, image.name || uiText('image.name'), async () => image.blob, { signal });
      const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'remove-image'; setCloseIcon(remove);
      remove.setAttribute('aria-label', uiText('image.remove', {'0': image.name || uiText('image.name')})); remove.dataset.removeImage = image.id;
      row.append(view.element, remove); imageItems.append(row); draftImageViews.set(image.id, { row, view }); added = true;
    }
    if (added) imageItems.scrollLeft = imageItems.scrollWidth;
    if (removedFocusIndex !== undefined) {
      const neighbor = imageItems.children.item(Math.min(removedFocusIndex, imageItems.childElementCount - 1));
      const target = neighbor?.querySelector<HTMLButtonElement>('.remove-image') ?? input;
      target.focus({ preventScroll: true });
      if (neighbor) {
        const rect = target.getBoundingClientRect(), strip = imageItems.getBoundingClientRect();
        if (rect.left < strip.left) imageItems.scrollLeft += rect.left - strip.left - 2;
        else if (rect.right > strip.right) imageItems.scrollLeft += rect.right - strip.right + 2;
      }
    }
  }
  async function refreshImages(id = editorSessionId, userEdit = false) {
    const generation = ++imageLoadGeneration;
    if (!id || typeof globalThis.indexedDB === 'undefined') { images = []; imagesLoading = false; renderImages(); if (id) syncEditorDraft(id, userEdit); return; }
    imagesLoading = true; renderControls();
    try {
      let rows = await imageStore.list(id);
      const regionIds = rows.flatMap(row => row.source?.regionId ? [row.source.regionId] : []);
      if (hasNativeBrowser && regionIds.length) {
        if (binding?.sessionId !== id) return; // The ready binding grants this view's CID scope.
        const removed = new Set(await http.removedImageDraftRegions(id, regionIds));
        for (const row of rows) if (row.source?.regionId && removed.has(row.source.regionId)) await imageStore.remove(id, row.id);
        rows = rows.filter(row => !row.source?.regionId || !removed.has(row.source.regionId));
      }
      if (signal.aborted || generation !== imageLoadGeneration || editorSessionId !== id) return;
      images = rows; if (imageErrors.get(id)?.kind === 'draft') imageErrors.delete(id); renderImages();
    } catch (error) {
      if (signal.aborted || generation !== imageLoadGeneration || editorSessionId !== id) return;
      if (error instanceof ImageDraftError && error.code === 'stale') { void refreshImages(id); return; }
      images = []; renderImages();
      imageErrors.set(id, { kind: 'draft', message: error instanceof Error ? error.message : uiText('image.loadDraftFailed') });
    } finally {
      if (generation === imageLoadGeneration) { imagesLoading = false; syncEditorDraft(id, userEdit); renderControls(); }
    }
  }
  async function addImages(blobs: readonly { blob: Blob; name?: string; source: ImageDraftSource }[], capture = false, owner = editorSessionId) {
    const id = owner;
    const key = liveBrowser?.selectionKey;
    const gesture = browserViewGesture();
    // A selected CID already owns its local draft while the official binding loads.
    // Admission still waits for that binding; selectionLifetime cancels late additions.
    if (!id || creatingConversation || imageOperation) return;
    const operation = { sessionId: id, lifetime: new AbortController() }; imageOperation = operation;
    const active = AbortSignal.any([signal, selectionLifetime.signal, operation.lifetime.signal]);
    closePicker(); operationError = undefined; attachmentNotice.hidden = true; renderControls();
    try {
      let materials = blobs.slice(0, IMAGE_INPUT_LIMITS.maxImagesPerBatch);
      if (capture) {
        if (!key || !liveBrowser?.canCaptureRegion) throw new Error(uiText('capture.unsupported'));
        const result = await http.captureBrowserRegion(id, key, active, gesture);
        materials = [{ blob: result.blob, name: uiText('capture.fileName'), source: { kind: 'browser-region', title: result.title, capturedAt: result.capturedAt } }];
      }
      for (const material of materials) {
        const prepared = await prepareDraftImage(material.blob, material.name, active, material.source);
        active.throwIfAborted();
        await imageStore.add(id, prepared, active);
        await persistAttachmentEdit(id);
        acceptedEmptyDrafts.delete(id);
      }
      if (editorSessionId === id && !active.aborted) await refreshImages(id, true);
      if (blobs.length > materials.length && editorSessionId === id && !active.aborted) {
        attachmentNoticeText.textContent = uiText('image.keptFirst', {'0': IMAGE_INPUT_LIMITS.maxImagesPerBatch, '1': IMAGE_INPUT_LIMITS.maxImagesPerBatch});
        attachmentNotice.hidden = false;
      }
    } catch (error) {
      if (!active.aborted && editorSessionId === id && !(error instanceof BrowserCaptureError && error.code === 'canceled')) {
        if (error instanceof ImageDraftError && error.code === 'limit') {
          attachmentNoticeText.textContent = error.message; attachmentNotice.hidden = false;
        } else operationError = error instanceof Error ? error.message : uiText('image.addFailed');
        await refreshImages(id);
      }
    } finally {
      if (imageOperation === operation) imageOperation = undefined;
      renderControls();
    }
  }

  async function selectRegions() {
    const id = editorSessionId, key = liveBrowser?.selectionKey;
    const gesture = browserViewGesture();
    if (!id || !key || regionMode || imageOperation || !liveBrowser?.canCaptureMultipleRegions) return;
    const capacity = IMAGE_INPUT_LIMITS.maxImagesPerMessage - images.length;
    if (capacity < 1) { closePicker(); captureNotice = uiText('image.removeToAdd', {'0': IMAGE_INPUT_LIMITS.maxImagesPerMessage}); renderControls(); return; }
    const mode: RegionMode = { sessionId: id, lifetime: new AbortController(), picker: undefined as BrowserRegionPicker | undefined,
      drafts: new Map<string, string>(), removed: new Set<string>(), done: Promise.withResolvers<void>() }; regionMode = mode;
    const active = AbortSignal.any([signal, selectionLifetime.signal, mode.lifetime.signal]);
    closePicker(); operationError = undefined; captureNotice = undefined; attachmentNotice.hidden = true; renderControls();
    const reconcileRemoved = async (ids: readonly string[]) => {
      let changed = false;
      for (const regionId of ids) {
        mode.removed.add(regionId); const draftId = mode.drafts.get(regionId);
        if (draftId) { mode.drafts.delete(regionId); await imageStore.remove(id, draftId); changed = true; }
      }
      if (changed && !browserDisposed) { await persistAttachmentEdit(id); if (editorSessionId === id) await refreshImages(id); }
    };
    const present = async (regionId: string) => {
      const state = await mode.picker!.status();
      return state.state === 'pending' && state.regions.some(row => row.id === regionId && row.state === 'ready') && !mode.removed.has(regionId);
    };
    try {
      mode.picker = await http.beginBrowserRegions(id, key, capacity, active, gesture);
      while (!active.aborted) {
        const state = await mode.picker.status();
        await reconcileRemoved(state.removedRegionIds);
        if (state.state === 'canceled') {
          if (state.reason && !['canceled', 'stale-document', 'timeout'].includes(state.reason)) throw new BrowserCaptureError(uiText('capture.pageChanged'));
          break;
        }
        const current = new Set(state.regions.map(row => row.id));
        for (const [regionId, draftId] of mode.drafts) if (!current.has(regionId)) {
          mode.removed.add(regionId); mode.drafts.delete(regionId); await imageStore.remove(id, draftId);
          await persistAttachmentEdit(id);
          if (editorSessionId === id) await refreshImages(id);
        }
        for (const region of state.regions) {
          if (region.state === 'canceled' && !mode.removed.has(region.id)) {
            mode.removed.add(region.id); await mode.picker.remove(region.id);
            operationError = region.reason === 'capture-too-large' ? uiText('capture.tooLarge') : uiText('capture.failed');
            mode.failure = operationError;
            renderControls(); continue;
          }
          if (region.state !== 'ready' || mode.drafts.has(region.id) || mode.removed.has(region.id)) continue;
          regionAdding = true; renderControls();
          try {
            const result = await mode.picker.read(region.id);
            const prepared = await prepareDraftImage(result.blob, uiText('capture.fileName'), active, { kind: 'browser-region', title: result.title, capturedAt: result.capturedAt, regionId: region.id });
            if (!await present(region.id)) continue;
            active.throwIfAborted();
            const added = await imageStore.add(id, prepared, active);
            await persistAttachmentEdit(id);
            mode.drafts.set(region.id, added.id);
            if (!await present(region.id)) { await imageStore.remove(id, added.id); await persistAttachmentEdit(id); mode.drafts.delete(region.id); mode.removed.add(region.id); }
            if (editorSessionId === id && !active.aborted) await refreshImages(id, true);
          } catch (error) {
            if (active.aborted) throw error;
            if (await present(region.id)) {
              mode.removed.add(region.id); await mode.picker.remove(region.id);
              operationError = error instanceof Error ? error.message : uiText('capture.addFailed');
              mode.failure = operationError;
            }
          } finally { regionAdding = false; renderControls(); }
        }
        if (state.finished && !state.regions.some(region => region.state === 'pending')) break;
        await new Promise<void>((resolve, reject) => {
          const aborted = () => { clearTimeout(timer); reject(active.reason); };
          const timer = setTimeout(() => { active.removeEventListener('abort', aborted); resolve(); }, 250);
          if (active.aborted) { aborted(); return; } active.addEventListener('abort', aborted, { once: true });
        });
      }
    } catch (error) {
      mode.failure = error instanceof Error ? error.message : uiText('capture.ended');
      if (!active.aborted && editorSessionId === id) { operationError = mode.failure; renderControls(); }
    } finally {
      try { const removed = await mode.picker?.dispose(); if (removed) await reconcileRemoved(removed); }
      catch { mode.failure = uiText('capture.endUnconfirmed'); if (!browserDisposed && editorSessionId === id) operationError = mode.failure; }
      if (regionMode === mode) { regionMode = undefined; regionAdding = false; renderControls(); }
      mode.done.resolve();
    }
  }

  function renderSharedPage() {
    const previousCapacity = !sharedCapacity.hidden;
    const current = liveBrowser?.tabs.find(tab => tab.tabId === liveBrowser?.activeTabId);
    sharedPage.hidden = !hasNativeBrowser || exclusiveWorkspace();
    if (!hasNativeBrowser || exclusiveWorkspace()) {sharedCapacity.hidden = true; return;}
    if (workspaceView && !browserViewGesture()) {sharedPage.hidden = true; sharedCapacity.hidden = true; return;}
    const changing = creatingConversation || editorSessionId !== undefined && sharingMutations.has(editorSessionId);
    sharedSummary.title = !liveBrowser ? uiText('tab.loadingCurrent') : !current ? uiText('tab.none')
      : `${liveBrowser.enabled ? uiText('sharing.shared') : uiText('sharing.unshared')}：${current.title || current.url || uiText('tab.new')}`;
    sharedPage.setAttribute('aria-busy', String(changing));
    addPages.disabled = pagePicker.hidden && (!liveBrowser?.selectionKey || changing);
    sharedSummary.disabled = !liveBrowser?.selectionKey;
    const count = liveBrowser?.sharedTabs.length ?? 0;
    sharedCapacity.hidden = !current || current.shared || count < (liveBrowser?.sharedDirectoryLimit ?? 10);
    manageSharing.disabled = changing || !liveBrowser?.selectionKey || addPages.disabled;
    const previousSingle = !sharedSingle.hidden; const previousSummary = !sharedSummary.hidden;
    sharedPage.hidden = count === 0;
    sharedSingle.hidden = count !== 1; sharedSummary.hidden = count <= 1;
    sharedCount.textContent = !liveBrowser ? uiText('tab.loading') : count ? uiText('sharing.tabs', {'0': count}) : uiText('sharing.unsharedTabs');
    sharedEmpty.hidden = count !== 0;
    if (count <= 1) closeSharedDetails(true);
    if (count === 1) {
      const tab = liveBrowser!.sharedTabs[0]!; const title = tab.title || tab.url || uiText('tab.new');
      sharedSingleTitle.textContent = uiText('sharing.oneTab'); sharedSingle.title = title;
      removeSingle.setAttribute('aria-label', uiText('sharing.stopNamed', {'0': title})); removeSingle.disabled = changing || !liveBrowser?.selectionKey;
    }
    const icons = liveBrowser?.sharedTabs.slice(0, 3) ?? [];
    const iconKey = JSON.stringify(icons.map(tab => [tab.tabId, tab.url, tab.faviconDataUrl]));
    if (sharedIconKey !== iconKey) {
      sharedIconKey = iconKey;
      for (const target of sharedPage.querySelectorAll('.shared-icons')) target.replaceChildren(...(icons.length ? icons.map(tab => pageIcon(document, tab.faviconDataUrl)) : [pageIcon(document)]));
    }
    if (document.hasFocus() && (previousCapacity && sharedCapacity.hidden && sharedCapacity.contains(document.activeElement)
      || previousSingle && sharedSingle.hidden && sharedSingle.contains(document.activeElement)
      || previousSummary && sharedSummary.hidden && document.activeElement === sharedSummary)) sharedFocusTarget().focus({ preventScroll: true });
    syncSharedDisclosure(); renderSharedDetails(); renderPicker();
  }

  function renderQuoteDraft() {
    let added = false;
    const quotes = editorSessionId ? readDraft(draftStorage, editorSessionId).selections : [];
    quotePreview.hidden = !quotes.length;
    if (images.length) input.setAttribute('aria-describedby', 'image-scope');
    else if (quotes.length) input.setAttribute('aria-describedby', 'quote-scope');
    else input.removeAttribute('aria-describedby');
    const cards = new Map([...quoteItems.children].map(item => [(item as HTMLElement).dataset.quoteId, item]));
    const wanted = new Set(quotes.map(quote => quote.selectionId));
    for (const [id, card] of cards) if (!id || !wanted.has(id)) card.remove();
    for (const [index, quote] of quotes.entries()) {
      let item = cards.get(quote.selectionId) as HTMLElement | undefined;
      if (!item) {
        item = document.createElement('div'); item.className = 'quote-item'; item.dataset.quoteId = quote.selectionId;
        const card = document.createElement('button'); card.type = 'button'; card.className = 'quote-card';
        card.setAttribute('aria-label', uiText('quote.view', {'0': quote.document.title || uiText('quote.selection')})); card.setAttribute('aria-haspopup', 'dialog');
        card.title = `${quote.document.url}\n${uiText('quote.snapshot', {0: new Date(quote.capturedAt).toLocaleString(uiLocale())})}`;
        const source = document.createElement('span'); source.className = 'quote-source'; source.textContent = quote.document.title || new URL(quote.document.url).hostname;
        const excerpt = document.createElement('span'); excerpt.className = 'quote-excerpt'; excerpt.textContent = quote.text.replace(/\s+/g, ' ').trim();
        const full = document.createElement('span'); full.className = 'quote-fulltext'; full.hidden = true; full.textContent = quote.text;
        card.append(source, excerpt, full); card.addEventListener('click', () => showQuotePreview(quote, card));
        const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'icon-button';
        remove.classList.add('quote-remove');
        remove.dataset.removeQuote = quote.selectionId; setCloseIcon(remove); remove.title = uiText('quote.remove');
        remove.setAttribute('aria-label', uiText('quote.removeNamed', {'0': quote.document.title || uiText('quote.selection')}));
        item.append(card, remove); quoteItems.append(item); added = true;
      }
      item.querySelector('.quote-card')!.id = index ? `quote-title-${index}` : 'quote-title';
      item.querySelector('.quote-fulltext')!.id = index ? `quote-text-${index}` : 'quote-text';
      item.querySelector('.quote-remove')!.id = index ? `remove-quote-${index}` : 'remove-quote';
    }
    if (added) quoteItems.scrollLeft = quoteItems.scrollWidth;
  }
  function closeQuotePreview() { if (quoteDialog?.open) quoteDialog.close(); quoteDialog?.remove(); quoteDialog = undefined; }
  function showQuotePreview(quote: BrowserSelection, source: HTMLElement) {
    closeQuotePreview(); const owner = editorSessionId;
    const dialog = document.createElement('dialog'); dialog.className = 'image-lightbox quote-lightbox'; dialog.setAttribute('aria-label', uiText('quote.full'));
    const header = document.createElement('div'); header.className = 'image-lightbox-header';
    const title = document.createElement('span'); title.textContent = quote.document.title || quote.document.url;
    const close = document.createElement('button'); close.type = 'button'; close.className = 'icon-button'; setCloseIcon(close); close.setAttribute('aria-label', uiText('quote.close'));
    close.addEventListener('click', () => dialog.close()); header.append(title, close);
    const text = document.createElement('p'); text.className = 'quote-full-preview'; text.textContent = quote.text;
    dialog.append(header, text); quoteDialog = dialog; document.body.append(dialog);
    dialog.addEventListener('close', () => {
      dialog.remove(); if (quoteDialog === dialog) quoteDialog = undefined;
      if (document.hasFocus() && source.isConnected && editorSessionId === owner) source.focus({ preventScroll: true });
    }); dialog.showModal();
  }
  function userQuote(quote: BrowserSelection) {
    const card = document.createElement('details'); card.className = 'quoted-selection sent-quote';
    const heading = document.createElement('summary');
    const source = document.createElement('span'); source.className = 'quote-source'; source.textContent = uiText('quote.named', {'0': quote.document.title || new URL(quote.document.url).hostname});
    const excerpt = document.createElement('span'); excerpt.className = 'quote-excerpt'; excerpt.textContent = quote.text.replace(/\s+/g, ' ').trim().slice(0, 100);
    heading.append(source, excerpt);
    heading.title = `${quote.document.url}\n${uiText('quote.snapshot', {0: new Date(quote.capturedAt).toLocaleString(uiLocale())})}`;
    const text = document.createElement('p'); text.textContent = quote.text;
    card.append(heading, text); return card;
  }

  function sharedFocusTarget(): HTMLElement {
    return !sharedSingle.hidden && !removeSingle.disabled ? removeSingle : !sharedSummary.hidden && !sharedSummary.disabled ? sharedSummary : !input.disabled ? input : messages;
  }
  function syncSharedDisclosure() {
    sharedSummary.setAttribute('aria-controls', 'shared-details');
    sharedSummary.setAttribute('aria-expanded', String(!sharedDetails.hidden));
  }
  function closeSharedDetails(restoreFocus = false) {
    const owned = document.hasFocus() && sharedDetails.contains(document.activeElement);
    sharedDetails.hidden = true; syncSharedDisclosure();
    if (restoreFocus && owned) sharedFocusTarget().focus({ preventScroll: true });
  }
  function renderSharedDetails() {
    if (sharedDetails.hidden) return;
    const wanted = new Set<string>(); let cursor = sharedOptions.firstElementChild;
    const changing = !!editorSessionId && sharingMutations.has(editorSessionId);
    for (const tab of liveBrowser?.sharedTabs ?? []) {
      wanted.add(tab.tabId);
      let item = sharedRows.get(tab.tabId);
      if (!item) {
        const row = document.createElement('div'); row.className = 'shared-row'; row.dataset.tabId = tab.tabId;
        const name = document.createElement('span'); const remove = document.createElement('button');
        remove.type = 'button'; setCloseIcon(remove);
        remove.addEventListener('click', () => { if (row.isConnected && !sharedDetails.hidden && liveBrowser?.sharedTabs.some(t => t.tabId === tab.tabId)) void changeSharing(tab.tabId, false); });
        row.append(pageIcon(document, tab.faviconDataUrl), name, remove); item = { row, name, remove }; sharedRows.set(tab.tabId, item);
      }
      const title = tab.title || tab.url || uiText('tab.new');
      updatePageIcon(item.row.querySelector<HTMLElement>('.page-icon')!, tab.faviconDataUrl);
      const text = `${title}${tab.tabId === liveBrowser?.activeTabId ? uiText('tab.currentSuffix') : ''}`;
      if (item.name.textContent !== text) item.name.textContent = text;
      item.row.title = tab.url; item.remove.setAttribute('aria-label', uiText('sharing.stopNamed', {'0': title}));
      if (changing && document.activeElement === item.remove && document.hasFocus()) sharedFocusTarget().focus({ preventScroll: true });
      item.remove.disabled = changing || !liveBrowser?.selectionKey;
      if (item.row !== cursor) sharedOptions.insertBefore(item.row, cursor);
      cursor = item.row.nextElementSibling;
    }
    for (const [id, item] of sharedRows) {
      if (wanted.has(id)) continue;
      if (item.row.contains(document.activeElement) && document.hasFocus()) sharedFocusTarget().focus({ preventScroll: true });
      item.row.remove(); sharedRows.delete(id);
    }
  }
  function closeHistoryPanel(restoreFocus = false) {
    const owned = document.hasFocus() && (historyPanel.contains(document.activeElement) || historyContext.contains(document.activeElement));
    closeHistoryContext();
    const wasOpen = !historyPanel.hidden;
    historyPanel.hidden = true; more.setAttribute('aria-expanded', 'false');
    if (wasOpen) settings.closed();
    if (restoreFocus && owned) more.focus({ preventScroll: true });
  }
  function closeHistoryContext(clear = true) { historyContext.hidden = true; if (clear) historyTarget = undefined; }
  function openHistoryContext(id: SessionId, x: number, y: number) {
    if (historyPanel.hidden || initializing || !historyRows.has(id)) return;
    historyTarget = { id, versions: id === binding?.sessionId ? new Map(chosenVersions) : new Map(), key: ++historyContextSerial };
    exportConversation.reset(); historyContext.hidden = false; renderControls();
    const width = historyContext.offsetWidth || 260, height = historyContext.offsetHeight || 160;
    historyContext.style.left = `${Math.max(8, Math.min(x, innerWidth - width - 8))}px`;
    historyContext.style.top = `${Math.max(8, Math.min(y, innerHeight - height - 8))}px`;
    exportConversation.button.focus({ preventScroll: true });
  }
  function renderHistoryItems(items: readonly { sessionId: SessionId }[]) {
    const state = sessions.list.getSnapshot(); const wanted = new Set<string>(); let cursor = historySearchResults.firstElementChild;
    for (const item of items) {
      if (archivedSessions.has(item.sessionId)) continue;
      const id = item.sessionId; wanted.add(id);
      let entry = historyRows.get(id);
      if (!entry) {
        const row = document.createElement('li'); const button = document.createElement('button'); button.type = 'button'; button.dataset.sessionId = id;
        const title = document.createElement('span'); title.className = 'history-result-title';
        const detail = document.createElement('span'); detail.className = 'history-result-snippet'; button.append(title, detail); row.append(button);
        entry = { row, button, title, detail }; historyRows.set(id, entry);
        button.addEventListener('click', () => {
          const current = historyRows.get(id);
          if (button.isConnected && !historyPanel.hidden && current?.button === button) openHistory(id);
        });
        button.addEventListener('contextmenu', event => {
          event.preventDefault(); event.stopPropagation();
          const rect = button.getBoundingClientRect();
          openHistoryContext(id, event.clientX || rect.left + 12, event.clientY || rect.bottom);
        });
        button.addEventListener('keydown', event => {
          if (event.key !== 'ContextMenu' && !(event.key === 'F10' && event.shiftKey)) return;
          event.preventDefault(); const rect = button.getBoundingClientRect(); openHistoryContext(id, rect.left + 12, rect.bottom);
        });
      }
      const metadata = state.byId[id];
      const title = historyLabels.label(id);
      if (entry.title.textContent !== title) entry.title.textContent = title;
      const detail = (metadata ? new Date(metadata.updatedAt).toLocaleString(uiLocale(), { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
      if (entry.detail.textContent !== detail) entry.detail.textContent = detail;
      entry.button.toggleAttribute('aria-current', id === editorSessionId);
      if (id === editorSessionId) entry.button.setAttribute('aria-current', 'true');
      entry.button.disabled = initializing || !!workspaceView && workspaceBusy();
      if (entry.row !== cursor) historySearchResults.insertBefore(entry.row, cursor); cursor = entry.row.nextElementSibling;
    }
    for (const [id, entry] of historyRows) if (!wanted.has(id)) {
      if (entry.row.contains(document.activeElement) && document.hasFocus() && !historyPanel.hidden) more.focus({ preventScroll: true });
      if (historyTarget?.id === id) closeHistoryContext();
      entry.row.remove(); historyRows.delete(id);
    }
  }
  function renderRecentHistory() {
    const state = sessions.list.getSnapshot();
    const ids = state.ids.filter(id => !archivedSessions.has(id) && !state.byId[id]?.blank);
    historyEmpty.hidden = ids.length > 0;
    renderHistoryItems(ids.map(sessionId => ({ sessionId })));
    historySearchStatus.textContent = '';
  }
  function pickerFocusTarget() { return pickerPage !== 'quick' ? pickerBack : hasNativeBrowser ? pickerMore : uploadDocuments; }
  function renderPicker() {
    if (pagePicker.hidden) return;
    pickerNavigation.hidden = pickerPage === 'quick'; pickerMore.hidden = pickerPage !== 'quick' || !hasNativeBrowser;
    pickerLinked.hidden = exclusiveWorkspace() || pickerPage !== 'quick' || !liveBrowser?.canReadLinkedSources;
    if (exclusiveWorkspace()) pickerMore.hidden = true;
    pickerLinked.disabled = !liveBrowser?.selectionKey;
    linkedSourceList.hidden = pickerPage !== 'linked';
    if (pickerPage !== 'linked') linkedSourceStatus.hidden = true;
    pageOptions.hidden = pickerPage === 'linked';
    element<HTMLElement>('picker-actions').hidden = pickerPage !== 'quick';
    newChat.disabled = initializing || !connected || creatingConversation || workspaceChanging || !!workspaceView && workspaceBusy() || hasNativeBrowser && !workspaceView && (!liveBrowser?.selectionKey || !!editorSessionId && sharingMutations.has(editorSessionId));
    const changing = creatingConversation || editorSessionId !== undefined && sharingMutations.has(editorSessionId);
    const tabs = exclusiveWorkspace() ? [] : liveBrowser?.tabs ?? [];
    const current = tabs.find(tab => tab.tabId === liveBrowser?.activeTabId);
    const visible = pickerPage === 'linked' ? [] : pickerPage === 'all' ? tabs : [...current ? [current] : [], ...tabs.filter(tab => tab !== current)].slice(0, 3);
    const originalFocus = document.hasFocus() && pageOptions.contains(document.activeElement) ? document.activeElement as HTMLElement : undefined;
    const wanted = new Set<string>(); let cursor = pageOptions.firstElementChild;
    for (const tab of visible) {
      wanted.add(tab.tabId); let row = pickerRows.get(tab.tabId);
      if (!row) {
        const label = document.createElement('label'); label.className = 'tab-choice';
        const checkbox = document.createElement('input'); checkbox.type = 'checkbox';
        checkbox.name = 'shared-tabs'; checkbox.autocomplete = 'off'; checkbox.dataset.tabId = tab.tabId;
        const name = document.createElement('span'); label.append(pageIcon(document, tab.faviconDataUrl), name, checkbox);
        checkbox.addEventListener('change', () => {
          if (checkbox.isConnected && !pagePicker.hidden && pickerRows.get(tab.tabId)?.checkbox === checkbox && !checkbox.disabled) void changeSharing(tab.tabId, checkbox.checked);
        });
        row = { label, checkbox, name }; pickerRows.set(tab.tabId, row);
      }
      const disabled = changing || !liveBrowser?.selectionKey || !tab.shared && linkedSources.directoryFull();
      updatePageIcon(row.label.querySelector<HTMLElement>('.page-icon')!, tab.faviconDataUrl);
      if (disabled && document.activeElement === row.checkbox && document.hasFocus()) pickerFocusTarget().focus({ preventScroll: true });
      row.checkbox.checked = tab.shared; row.checkbox.disabled = disabled; row.checkbox.dataset.current = String(tab === current);
      const hint = !tab.document ? uiText('tab.bodyUnsupported') : '';
      row.label.title = `${tab.url}${hint ? `\n${hint}` : ''}`;
      if (hint) row.checkbox.setAttribute('aria-description', hint); else row.checkbox.removeAttribute('aria-description');
      const title = `${tab.title || tab.url || uiText('tab.new')}${tab === current ? uiText('tab.currentSuffix') : ''}${hint ? uiText('tab.bodyUnavailableSuffix') : ''}`;
      if (row.name.textContent !== title) row.name.textContent = title;
      if (row.label !== cursor) pageOptions.insertBefore(row.label, cursor); cursor = row.label.nextElementSibling;
    }
    for (const [id, row] of pickerRows) if (!wanted.has(id)) { row.label.remove(); pickerRows.delete(id); }
    const directoryFull = linkedSources.directoryFull();
    const remoteFull = pickerPage === 'linked' && linkedSources.count() >= 10;
    pickerLimit.textContent = directoryFull
      ? uiText('tab.dynamicLimit', {'0': liveBrowser?.sharedDirectoryLimit ?? 10})
      : remoteFull ? uiText('tab.otherWindowLimit') : '';
    pickerLimit.hidden = !directoryFull && !remoteFull;
    if (originalFocus && document.activeElement !== originalFocus && document.hasFocus() && (document.activeElement === document.body || !document.activeElement?.isConnected)) {
      (originalFocus.isConnected && !('disabled' in originalFocus && originalFocus.disabled) ? originalFocus : pickerFocusTarget()).focus({ preventScroll: true });
    }
  }
  function setPickerPage(next: typeof pickerPage) {
    if (pagePicker.hidden || next === pickerPage) return;
    const previous = pickerPage;
    if (previous === 'linked') linkedSources.close();
    pickerPage = next;
    pagePicker.setAttribute('aria-label', next === 'linked' ? uiText('sharing.otherWindows') : next === 'all' ? uiText('tab.all') : uiText('tab.add'));
    ++pickerGeneration; renderPicker();
    if (next === 'linked') void linkedSources.open();
    if (document.hasFocus()) (next === 'quick' && previous === 'linked' ? pickerLinked : pickerFocusTarget()).focus({ preventScroll: true });
  }
  function closePicker(restoreFocus = false) {
    const ownedFocus = document.hasFocus() && pagePicker.contains(document.activeElement);
    hideComposerPopover(pagePicker); pickerPage = 'quick'; ++pickerGeneration; addPages.setAttribute('aria-expanded', 'false');
    linkedSources.close();
    addPages.setAttribute('aria-label', uiText('sharing.addTab')); addPages.title = uiText('sharing.addTab');
    addPages.disabled = creatingConversation || (hasNativeBrowser ? !liveBrowser?.selectionKey || !!editorSessionId && sharingMutations.has(editorSessionId) : initializing || !connected);
    syncSharedDisclosure();
    if (restoreFocus && ownedFocus) {
      const target = pickerOpener.isConnected && !pickerOpener.closest('[hidden]') && !('disabled' in pickerOpener && pickerOpener.disabled) ? pickerOpener
        : !addPages.disabled ? addPages : !input.disabled ? input : messages;
      target.focus({ preventScroll: true });
    }
  }
  function openPicker(opener: HTMLElement) {
    if (addPages.disabled || browserDisposed) return;
    closeHistoryPanel(); closeSharedDetails();
    pickerOpener = opener; pickerPage = 'quick'; pagePicker.setAttribute('aria-label', uiText('tab.add')); ++pickerGeneration; showComposerPopover(pagePicker, addPages);
    addPages.disabled = false; addPages.setAttribute('aria-label', uiText('tab.closeMenu')); addPages.title = uiText('tab.closeMenu');
    addPages.setAttribute('aria-expanded', 'true');
    syncSharedDisclosure();
    renderPicker();
    pagePicker.scrollTop = 0;
    if (document.hasFocus()) {
      const first = [...pickerRows.values()].find(row => !row.checkbox.disabled)?.checkbox;
      (first ?? pickerFocusTarget()).focus({ preventScroll: true });
    }
  }
  function clearTranscript() {
    retryPlaceholder = undefined;
    chosenVersions.clear(); assistantSettlements.clear();
    for (const view of userViews.values()) view.dispose(); userViews.clear();
    for (const card of generatedCards.values()) card.dispose(); generatedCards.clear();
    if (renderFrame !== undefined) cancelAnimationFrame(renderFrame);
    renderFrame = undefined; journalDirty = false; currentProgress = ''; currentProgressPhase = undefined; progressTurn = undefined; progressRowKey = undefined; searchInProgress = false; pageReadingInProgress = false; thinkingInProgress = false; writingInProgress = false; loadedSkills = []; finalKeys.clear();
    for (const node of messageNodes.values()) {const view = turnViews.get(node); view?.evidence.dispose(); view?.images.dispose(); view?.workspace.dispose();}
    messageNodes.clear(); messages.replaceChildren(); announcement.textContent = ''; firstQuestion = '';
  }

  function applyBrowserState(value: unknown, startup = false) {
    const state = parseBrowserSurfaceState(value);
    if (browserDisposed || state.version < highestBrowserVersion) return;
    if (pickerPage === 'linked' && (state.selectionKey !== liveBrowser?.selectionKey || !state.canReadLinkedSources)) closePicker(true);
    highestBrowserVersion = state.version;
    if (liveBrowser && state.version > liveBrowser.version && workspaceView) {
      const removed = new Set(liveBrowser.tabs.map(tab => tab.tabId));
      for (const tab of state.tabs) removed.delete(tab.tabId);
      if (removed.size) {
        for (const node of messageNodes.values()) turnViews.get(node)?.workspace.tabsRemoved(removed);
      }
    }
    liveBrowser = state;
    if (state.materialView?.sessionId && (state.conversationLifecycleVersion === 1 || startup && !workspaceView)) {
      if (workspaceView?.stamp !== state.materialView.stamp || workspaceView.sessionId !== state.materialView.sessionId)
        workspaceView = state.materialView;
      if (state.materialView.sessionId !== editorSessionId)
        void select(state.materialView.sessionId as SessionId, startup).catch(() => {});
    }
    if (!exclusiveWorkspace() && !workspaceChanging) linkedSources.update(state);
    actionApproval?.changed();
    const iconUrls = new Set(state.tabs.map(tab => tab.url));
    for (const url of iconUrls) faviconCache.delete(url);
    for (const tab of state.tabs) if (tab.faviconDataUrl && !faviconCache.has(tab.url)) faviconCache.set(tab.url, tab.faviconDataUrl);
    while (faviconCache.size > 512) faviconCache.delete(faviconCache.keys().next().value!);
    for (const node of messageNodes.values()) turnViews.get(node)?.evidence.refreshIcons();
    const leavingControl = state.sessionId !== editorSessionId && document.hasFocus()
      ? pagePicker.contains(document.activeElement) ? addPages
        : sharedDetails.contains(document.activeElement) || sharedSingle.contains(document.activeElement) ? input : historyPanel.contains(document.activeElement) ? more : undefined
      : undefined;
    if (!workspaceView && !workspaceChanging && state.sessionId !== editorSessionId) {
      closePicker(); closeSharedDetails(); closeHistoryPanel();
      if (state.sessionId) void select(state.sessionId as SessionId, startup).catch(() => {});
      else {
        imageOperation?.lifetime.abort(); imageOperation = undefined;
        ++imageLoadGeneration; imagesLoading = false; images = []; renderImages();
        if (editorSessionId) { if (!pendingEditor.has(editorSessionId)) writeDraft(draftStorage, editorSessionId, compactInput.value); compactInput.value = ''; }
        ++selecting; selectionLifetime.abort(); editorSessionId = undefined;
        releaseBinding();
        clearTranscript(); input.disabled = true; conversationTitle.textContent = uiText('chat.new');
        send.disabled = true; send.hidden = false; stop.hidden = true;
        delete messages.dataset.sessionId; showLoading(uiText('tab.identifying'));
      }
    }
    input.disabled = workspaceChanging || (workspaceView ? workspaceView.sessionId === null : state.sessionId === null);
    renderSharedPage(); renderControls();
    if (workspaceView) refreshWorkspaceView();
    deliverMenuQuotes();
    if (leavingControl) (leavingControl.disabled ? messages : leavingControl).focus({ preventScroll: true });
  }

  async function changeSharing(tabId: string, enabled: boolean, sourceSelectionId?: string) {
    const id = editorSessionId;
    const key = liveBrowser?.selectionKey;
    const gesture = sourceSelectionId ? undefined : browserViewGesture();
    if (!id || !key || creatingConversation || (workspaceView && !sourceSelectionId ? !gesture || workspaceView.sessionId !== id : liveBrowser?.sessionId !== id) || browserDisposed) return false;
    const earlier = sharingMutations.get(id);
    if (earlier && sourceSelectionId) await earlier.promise;
    if (creatingConversation || browserDisposed || editorSessionId !== id || liveBrowser?.selectionKey !== key || sharingMutations.has(id)) return false;
    const originalFocus = document.activeElement;
    const restore = document.hasFocus() && originalFocus instanceof HTMLElement
      && (pagePicker.contains(originalFocus) || sharedDetails.contains(originalFocus) || originalFocus === addPages || originalFocus === removeSingle) ? originalFocus : undefined;
    const pickerVersion = pickerGeneration;
    const focusAnchor = restore && sharedOptions.contains(restore) ? sharedSummary : pagePicker.hidden ? input : pickerFocusTarget();
    if (restore) focusAnchor.focus({ preventScroll: true });
    const anchorSerial = focusSerial;
    let acknowledged = false;
    operationError = undefined;
    const mutation = Promise.withResolvers<void>(); sharingMutations.set(id, mutation);
    renderSharedPage(); renderControls();
    try { applyBrowserState(await http.setBrowserSharing(id, tabId, enabled, key, sourceSelectionId, gesture)); acknowledged = true; }
    catch { if (editorSessionId === id) operationError = sourceSelectionId
      ? liveBrowser?.sharedTabs.length === (liveBrowser.sharedDirectoryLimit ?? 10) && !liveBrowser.sharedTabs.some(tab => tab.tabId === tabId)
        ? uiText('quote.sharingLimit', {0: liveBrowser.sharedDirectoryLimit ?? 10})
        : uiText('quote.shareOnPage')
      : uiText('sharing.settingsUnconfirmed'); }
    finally {
      sharingMutations.delete(id);
      mutation.resolve();
      if (!browserDisposed) {
        renderSharedPage(); renderControls(); queueMicrotask(deliverMenuQuotes);
        if (acknowledged && restore?.isConnected && document.hasFocus() && document.activeElement === focusAnchor
          && focusSerial === anchorSerial && editorSessionId === id && liveBrowser?.selectionKey === key
          && pickerGeneration === pickerVersion && (!pagePicker.contains(restore) || !pagePicker.hidden)
          && (!sharedDetails.contains(restore) || !sharedDetails.hidden) && (restore !== removeSingle || !sharedSingle.hidden)
          && !('disabled' in restore && restore.disabled)) restore.focus({ preventScroll: true });
      }
    }
    return acknowledged;
  }
  addPages.addEventListener('click', () => { if (pagePicker.hidden) openPicker(addPages); else closePicker(true); });
  pickerMore.addEventListener('click', () => setPickerPage('all'));
  pickerLinked.addEventListener('click', () => setPickerPage('linked'));
  pickerBack.addEventListener('click', () => setPickerPage('quick'));
  manageSharing.addEventListener('click', () => {
    if (sharedCapacity.hidden || manageSharing.disabled) return;
    openPicker(manageSharing); setPickerPage('all');
  });
  removeSingle.addEventListener('click', () => {
    if (!sharedSingle.hidden && !removeSingle.disabled && liveBrowser?.sharedTabs.length === 1) void changeSharing(liveBrowser.sharedTabs[0]!.tabId, false);
  });
  sharedSummary.addEventListener('click', () => {
    if (sharedSummary.hidden || sharedSummary.disabled) return;
    if (!sharedDetails.hidden) { closeSharedDetails(true); return; }
    closePicker(); closeHistoryPanel(); sharedDetails.hidden = false;
    syncSharedDisclosure(); renderSharedDetails();
  });
  more.addEventListener('click', () => {
    if (!historyPanel.hidden) { closeHistoryPanel(true); return; }
    closePicker(); closeSharedDetails(); historyPanel.hidden = false; more.setAttribute('aria-expanded', 'true');
    renderHistory(); settings.refresh();
    void refreshArchived().catch(() => { historySearchStatus.textContent = uiText('chat.archiveFailed'); });
    if (document.hasFocus()) (historySearchResults.querySelector<HTMLButtonElement>('button') ?? historyPanel.querySelector<HTMLButtonElement>('button:not([hidden])') ?? more).focus({ preventScroll: true });
  });
  document.addEventListener('click', event => {
    const target = event.target as Node | null;
    if (target && !historyPanel.contains(target) && !historyContext.contains(target) && !more.contains(target)) closeHistoryPanel();
    else if (target && !historyContext.contains(target)) closeHistoryContext();
    if (target && !pagePicker.contains(target) && !addPages.contains(target) && !manageSharing.contains(target) && !sharedSummary.contains(target)) closePicker();
  });
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented || event.repeat) return;
    // Native modal dialogs own Escape; background menus must not cancel it.
    if (document.querySelector('dialog[open]')) return;
    if (imageOperation) { event.preventDefault(); imageOperation.lifetime.abort(); return; }
    if (!historyContext.hidden) { event.preventDefault(); const owner = historyTarget?.id; closeHistoryContext(); if (owner) historyRows.get(owner)?.button.focus({ preventScroll: true }); }
    else if (!pagePicker.hidden) { event.preventDefault(); closePicker(true); }
    else if (!historyPanel.hidden) { event.preventDefault(); closeHistoryPanel(true); }
    else if (!sharedDetails.hidden) { event.preventDefault(); closeSharedDetails(true); }

  });
  element('stop-current-task').addEventListener('click', () => { closeHistoryPanel(true); stop.click(); });
  newChat.hidden = false;
  addPages.hidden = false;
  input.disabled = hasNativeBrowser;
  input.placeholder = hasNativeBrowser ? uiText('chat.tabOrSkillHint') : uiText('chat.skillHint');
  renderSharedPage();

  async function followBrowser() {
    let version = liveBrowser?.version;
    while (!browserSignal.aborted && !browserDisposed) {
      try {
        if (version === undefined) {
          const value = await http.browserState();
          if (browserDisposed) return;
          applyBrowserState(value, initializing);
          version = liveBrowser!.version;
        }
        for await (const value of http.watchBrowserStates(version, browserSignal)) {
          if (browserDisposed) return;
          applyBrowserState(value, initializing);
          version = liveBrowser!.version;
        }
        throw new Error('Assistant browser state feed ended');
      } catch {
        if (browserSignal.aborted || browserDisposed) return;
        // Retain the draft but revoke the send-time scope until a fresh native
        // selection arrives. The server fences the switch-before-watch race too.
        liveBrowser = undefined; version = undefined; input.disabled = true;
        renderSharedPage(); renderControls();
        sharedCount.textContent = uiText('tab.connecting'); sharedSummary.title = uiText('tab.reconnecting');
        await new Promise<void>(resolve => {
          const done = () => { clearTimeout(timer); browserSignal.removeEventListener('abort', done); resolve(); };
          const timer = setTimeout(done, 500); browserSignal.addEventListener('abort', done, { once: true });
          if (browserSignal.aborted) done();
        });
      }
    }
  }

  function scheduleTranscript() {
    if (browserDisposed) return;
    const snapshot = binding?.eventSource.getSnapshot();
    const change = snapshot?.change;
    if (binding && change?.kind === 'settle-assistant' && (change.entry?.event.type === 'assistant/message'
      || change.entry?.event.type === 'assistant/attempt')) {
      const {turn, step} = change.entry.event.data;
      assistantSettlements.set(`${binding.sessionId}:${turn}:${step}`, String(change.attemptId));
    }
    // DSH also admits a durable message before retiring its transient rows. In
    // that ordering, take the latest live attempt from this exact official
    // snapshot, never from the DOM (which may still show an older retry).
    if (binding && change?.kind === 'append' && snapshot) for (const entry of change.entries) {
      if (entry.event.type !== 'assistant/message') continue;
      const {turn, step} = entry.event.data;
      const live = snapshot.entries.findLast(candidate => candidate.event.type === 'assistant/live-chunk'
        && candidate.event.data.turn === turn && candidate.event.data.step === step)?.event;
      if (live?.type === 'assistant/live-chunk') assistantSettlements.set(`${binding.sessionId}:${turn}:${step}`, String(live.data.attemptId));
    }
    const terminal = change?.kind === 'append' && change.entries.some(entry => entry.event.type === 'turn/end')
      || change?.kind === 'replace' && snapshot && latestTurnBoundary(snapshot.entries)?.type === 'turn/end';
    if (terminal) {
      // Publish the formal ending, evidence and copy controls in the same render.
      if (renderFrame !== undefined) cancelAnimationFrame(renderFrame);
      renderFrame = undefined;
      renderTranscript();
      return;
    }
    if (change && (change.kind === 'replace' || change.kind === 'append'
      && change.entries.some(entry => entry.event.type === 'turn/start'))) renderControls();
    journalDirty = true;
    if (renderFrame !== undefined) return;
    renderFrame = requestAnimationFrame(() => {
      renderFrame = undefined;
      if (!browserDisposed && journalDirty) renderTranscript();
    });
  }

  function renderTranscript(announce = true) {
    if (binding === undefined) return;
    const transcriptSession = binding.sessionId;
    journalDirty = false;
    const previousScroll = messages.scrollTop;
    const fields = observedFields(binding);
    const projected = projectTranscript(binding.eventSource.getSnapshot().entries.map(entry => entry.event), {fields,live: connected && binding.session.getSnapshot().running, includeOperationHistory: false});
    const inputs = regenerationInputs(binding.eventSource.getSnapshot().entries.map(entry => entry.event));
    const intent = retryIntents.get(transcriptSession);
    if (intent && [...inputs.messages.values()].some(message => regenerationSource(message.source)?.actionId === intent.actionId
      && (inputs.claimed.has(message.id) || inputs.pending.some(pending => pending.id === message.id)))) {
      intent.presenting = false;
      if (retrying.get(transcriptSession)?.actionId === intent.actionId) retrying.delete(transcriptSession);
    }
    const pendingRetry = inputs.pending.map(message => regenerationSource(message.source)).find(source => source);
    const retryRoot = pendingRetry?.rootTurn ?? (intent?.presenting
      ? inputs.questionRoots.get(intent.endedTurn) ?? intent.endedTurn : undefined);
    retryPlaceholder = undefined;
    searchInProgress = projected.searchInProgress; thinkingInProgress = projected.thinkingInProgress; currentProgress = projected.progressText; currentProgressPhase = projected.progressPhase; progressTurn = projected.activeTurn; progressRowKey = projected.activeRowKey; activeHasText = projected.activeHasText;
    pageReadingInProgress = projected.pageReadingInProgress;
    writingInProgress = projected.writingInProgress; loadedSkills = projected.loadedSkills;
    const versioned = answerVersions(projected.rows, chosenVersions);
    const rows: (TranscriptRow | { kind: 'welcome'; key: string; text: string })[] = projected.rows.length ? versioned.rows
      : [{ kind: 'welcome', key: 'welcome', text: uiText('chat.welcome') }];
    const sending = sendingText.get(transcriptSession);
    if (sending) {
      const posted = rows.find(row => row.kind === 'user' && row.requestId === sending.requestId);
      if (posted) {
        // Reuse the anchor and the running enter animation on confirmation.
        const node = messageNodes.get(sending.key);
        if (node) {
          messageNodes.delete(sending.key);
          messageNodes.set(posted.key, node);
          messageSources.delete(node);
          node.removeAttribute('aria-busy');
        }
        sendingText.delete(transcriptSession);
      } else if (submissions.has(transcriptSession) ||
          binding.session.getSnapshot().pendingSubmissions.some(item => item.requestId === sending.requestId)) {
        if (rows[0]?.kind === 'welcome') rows.pop();
        rows.push(sending);
      } else sendingText.delete(transcriptSession);
    }
    const currentWorkspaceRow = rows.findLast(row => row.kind === 'turn' && row.workspaceTargets?.length);
    firstQuestion = projected.rows.find(row => row.kind === 'user')?.text ?? '';
    if (firstQuestion) historyLabels.remember(transcriptSession, firstQuestion);
    renderTitle();
    const wanted = new Set<string>();
    const userRows: ViewportUserRow[] = [];
    const outputQuestions = new Set<string>();
    let cursor = messages.firstElementChild;
    for (const row of rows) {
      wanted.add(row.key);
      let paragraph = messageNodes.get(row.key);
      const reveal = row.kind === 'user' && !paragraph && announce;
      if (!paragraph) {
        paragraph = document.createElement(row.kind === 'welcome' ? 'p' : 'div');
        paragraph.className = row.kind === 'welcome' ? 'welcome' : row.kind === 'turn' ? 'assistant-turn' : 'message user';
        if (row.kind === 'user') {
          const owner = binding.session;
          const view = createUserMessageView(document, row, { quote: userQuote,
            file: file => createFileAttachment(document, file, { downloads, read: signal => http.sessionFile(transcriptSession, file, signal),
              openLink: (url, newTab = false) => openLink(url, transcriptSession, newTab),
              preview: signal => http.sessionFilePreview(transcriptSession, file, signal) }),
            async readImage(image) { const result = await owner.readAttachment(image); if (!result.ok) throw result.error;
              return new Blob([Uint8Array.from(result.value.data).buffer], { type: result.value.attachment.mediaType }); },
            update: (question, text) => updateQuestion(transcriptSession, question, text) });
          paragraph = view.element; userViews.set(paragraph, view);
          messageSources.set(paragraph, row.text + JSON.stringify([row.images, row.selections, row.files, row.imageMaterialReady]));
        }
        if (row.kind === 'turn') {
          paragraph.dataset.turn = String(row.turn);
          const process = createExecutionProcess(document);
          const body = document.createElement('div'); body.className = 'turn-answers'; body.tabIndex = -1;
          const owner = paragraph;
          const { button, notice, reset } = createCopyControl(document, { label: uiText('answer.copy'), text: () => turnViews.get(owner)?.text ?? '',
            success: uiText('answer.copied'),
            selectTarget: () => body.querySelector('.workspace-preview:not([hidden])') ? undefined : body, iconOnly: true });
          button.className = 'copy-answer action-icon'; button.title = uiText('answer.copyMarkdown');
          const evidence = createTurnEvidence(document, (url, newTab = false) => openLink(url, transcriptSession, newTab), url => cachedPageFavicon(faviconCache, url));
          const imageOwner = binding.session;
          const pictures = createTurnImages(document, async image => {
            const result = await imageOwner.readAttachment(image); if (!result.ok) throw result.error;
            return new Blob([Uint8Array.from(result.value.data).buffer], {type: result.value.attachment.mediaType});
          }, (url, newTab = false) => openLink(url, transcriptSession, newTab));
          const workspace = createWorkspacePreview(document, {request: (scope, query, signal) =>
            http.workspacePreview(scope.sessionId, scope.stamp, query, signal)});
          const terminalNotice = document.createElement('p'); terminalNotice.className = 'turn-notice'; terminalNotice.hidden = true;
          const actions = document.createElement('div'); actions.className = 'answer-actions'; actions.append(button, evidence.element, notice);
          const retry = document.createElement('button'); retry.type = 'button'; retry.className = 'retry-answer action-icon'; retry.title = uiText('answer.retryHint'); retry.setAttribute('aria-label', uiText('answer.retry')); retry.append(icon(document, 'retry'));
          retry.addEventListener('click', () => { void regenerate(transcriptSession, row.turn); });
          actions.prepend(retry);
          const versions = document.createElement('span'); versions.className = 'answer-versions';
          const previous = document.createElement('button'), next = document.createElement('button'), versionLabel = document.createElement('span');
          for (const [control, text, label] of [[previous,'‹',uiText('answer.previous')],[next,'›',uiText('answer.next')]] as const) { control.type = 'button'; control.textContent = text; control.setAttribute('aria-label', label); }
          const move = (direction: number) => {
            if (binding?.sessionId !== transcriptSession) return;
            const facts = answerVersions(projectTranscript(binding.eventSource.getSnapshot().entries.map(entry => entry.event), {fields:observedFields(binding)}).rows, chosenVersions);
            const root = row.rootTurn ?? row.turn, group = facts.groups.get(root) ?? [], index = group.findIndex(version => version.turn === row.turn);
            const target = group[index + direction]; if (target) { chosenVersions.set(root, target.turn); renderTranscript(false); }
          };
          previous.addEventListener('click', () => move(-1)); next.addEventListener('click', () => move(1)); versions.append(previous, versionLabel, next); actions.append(versions);
          // Waiting, tool activity and completion share one slot before the answer.
          body.append(workspace.element);
          paragraph.append(process.element, body, pictures.element, terminalNotice, actions);
          turnViews.set(paragraph, { process, body, images: pictures, workspace, notice: terminalNotice, answers: new Map(), actions, copy: button, retry, versions, previous, next, versionLabel, resetCopy: reset, evidence, text: '' });
        }
        messageNodes.set(row.key, paragraph);
      }
      if (row.kind === 'turn') {
        paragraph.dataset.questionId = row.questionId ?? '';
        const view = turnViews.get(paragraph)!;
        view.workspace.update(workspaceView?.sessionId === transcriptSession && liveBrowser?.canPreviewWorkspace && row.workspaceTargets?.length
          ? {sessionId: transcriptSession, stamp: workspaceView.stamp, targetIds: row.workspaceTargets,
            closeRequested: row.workspaceCloseRequested} : undefined,
          row === currentWorkspaceRow, !row.ended, row.workspaceRead);
        view.process.update(row.operations ?? [], row.ended, row.endKind, row.elapsedMs);
        let files = paragraph.querySelector<HTMLElement>('.generated-files');
        if (!files) { files = document.createElement('div'); files.className = 'generated-files'; view.actions.before(files); }
        const fileKey = JSON.stringify((row.files ?? []).map(item => [item.callId, item.file.attachmentId, item.file.name]));
        if (files.dataset.key !== fileKey) {
        files.dataset.key = fileKey;
        const cards = [];
        for (const item of row.files ?? []) {
          const key = JSON.stringify([transcriptSession, row.turn, item.step, item.callId, item.file.attachmentId, item.file.name]);
          let card = generatedCards.get(key);
          if (!card) { card = createFileCard(document, item.file, { downloads, warnings: item.warnings, read: signal => http.sessionFile(transcriptSession, item.file, signal) }); generatedCards.set(key, card); }
          cards.push(card.element);
        }
        files.replaceChildren(...cards);
        }
        const versionOwner = !row.continued || row.rootTurn !== undefined;
        const waiting = versionOwner && (row.rootTurn ?? row.turn) === retryRoot;
        // Tool delivery may precede the final text stream. Reveal these footer
        // attachments at the settled turn boundary so they cannot take over
        // the viewport while the answer above is still growing.
        view.images.update(row.ended ? row.images ?? [] : []);
        view.images.element.hidden = waiting || !row.ended || !row.images?.length;
        files.hidden = waiting || !row.ended || !row.files?.length;
        view.body.hidden = waiting;
        view.process.element.hidden ||= waiting;
        if (waiting || row.rootTurn !== undefined && !row.ended && row.key === projected.activeRowKey) retryPlaceholder = paragraph;
        const text = assistantText(row.answers);
        if (view.text !== text) { view.text = text; view.resetCopy(); }
        const answers = new Set<string>(); let next = view.body.firstElementChild;
        if (next === view.workspace.element) next = next.nextElementSibling;
        for (const answer of row.answers) {
          if (!answer.text.trim()) continue;
          answers.add(answer.key); let body = view.answers.get(answer.key);
          if (!body && answer.key.startsWith('assistant:')) {
            // The official Client settlement supplies the exact winning attempt.
            // Without that identity, build a node rather than guess from prose.
            const attempt = assistantSettlements.get(`${transcriptSession}:${row.turn}:${answer.step}`);
            const live = attempt === undefined ? undefined : [...view.answers].findLast(([, node]) =>
              node.dataset.messageKey === `live:${row.turn}:${answer.step}:${attempt}`
              && node.dataset.textIndex === String(answer.textIndex ?? 0));
            if (live) { body = live[1]; view.answers.delete(live[0]); view.answers.set(answer.key, body); }
          }
          if (!body) { body = document.createElement('div'); body.className = 'message assistant'; view.answers.set(answer.key, body); }
          if (answer.step !== undefined) body.dataset.step = String(answer.step);
          body.dataset.textIndex = String(answer.textIndex ?? 0);
          body.dataset.messageKey = answer.messageKey ?? answer.key;
          if (answer.part !== undefined) body.dataset.part = String(answer.part); else delete body.dataset.part;
          const streaming = !row.ended && answer.key.startsWith('live:');
          const renderKey = `${streaming ? 'live' : 'settled'}\0${answer.text}`;
          if (messageSources.get(body) !== renderKey) {
            renderMarkdown(body, answer.text, { openLink: (url, newTab = false) => openLink(url, transcriptSession, newTab) }, streaming); messageSources.set(body, renderKey);
          }
          if (body !== next) view.body.insertBefore(body, next); next = body.nextElementSibling;
          if (next === view.workspace.element) next = next.nextElementSibling;
        }
        const settlingPrefix = row.settlingStep === undefined ? undefined : `live:${row.turn}:${row.settlingStep}:`;
        for (const [key, body] of view.answers) if (!answers.has(key) && !(settlingPrefix && key.startsWith(settlingPrefix))) {
          body.remove(); view.answers.delete(key);
        }
        // Keep the card at its first real tool step. Later target changes and
        // live-to-settled text must not move it underneath the final answer.
        const after = row.workspacePreviewStep === undefined ? null : [...view.body.children].find(node =>
          node !== view.workspace.element && (Number((node as HTMLElement).dataset.step) > row.workspacePreviewStep!
            || Number((node as HTMLElement).dataset.step) === row.workspacePreviewStep && row.workspacePreviewPart !== undefined
              && (node as HTMLElement).dataset.part !== undefined && Number((node as HTMLElement).dataset.part) > row.workspacePreviewPart)) ?? null;
        if (view.workspace.element.nextElementSibling !== after) view.body.insertBefore(view.workspace.element, after);
        const rawNotices = [row.actionNotice, row.imageNotice, row.ended ? row.budgetNotice : undefined, row.notice].filter(Boolean).join(' ');
        const notices = rawNotices && row.processScope ? uiText('progress.processNotice', {notice: rawNotices}) : rawNotices;
        if (view.notice.textContent !== notices) view.notice.textContent = notices;
        view.notice.hidden = waiting || !notices;
        view.evidence.update(row.ended ? row.evidence : { searches: [] }, !!row.processScope, undefined, row.endKind === 'completed' && !!text.trim()); view.copy.hidden = !row.ended || !view.text;
        const group = versioned.groups.get(row.rootTurn ?? row.turn) ?? [], index = group.findIndex(version => version.turn === row.turn);
        view.versions.hidden = !versionOwner || group.length < 2 || !row.ended;
        view.previous.disabled = index <= 0; view.next.disabled = index >= group.length - 1;
        view.versionLabel.textContent = `${index + 1} / ${group.length}`;
        const boundary = latestTurnBoundary(binding.eventSource.getSnapshot().entries);
        view.retry.hidden = exclusiveWorkspace() || !!row.continued || !row.ended || boundary?.type !== 'turn/end' || boundary.data.turn !== row.turn;
        view.actions.hidden = waiting || view.copy.hidden && view.evidence.element.hidden && view.retry.hidden && view.versions.hidden;
        // Only the selected answer version owns progress for its claimed user.
        // Empty source/activity containers must not release initial positioning.
        const questionId = row.questionId ?? inputs.questions.get(row.rootTurn ?? row.turn)?.id;
        if (questionId && !waiting && (text || row.files?.length || row.notice || row.actionNotice || row.budgetNotice || row.operations?.length)) outputQuestions.add(`user:${questionId}`);
      } else {
        const source = row.text + (row.kind === 'user' ? JSON.stringify([row.images, row.selections, row.files, row.imageMaterialReady]) : '');
        if (messageSources.get(paragraph) !== source) {
          if (row.kind === 'user') userViews.get(paragraph)!.setRow(row); else paragraph.textContent = row.text;
          messageSources.set(paragraph, source);
        }
      }
      if (row === sending) paragraph.setAttribute('aria-busy', 'true');
      paragraph.dataset.messageKey = row.key;
      if (paragraph !== cursor) messages.insertBefore(paragraph, cursor);
      if (reveal) userViews.get(paragraph)!.reveal();
      if (row.kind === 'user') userRows.push({ key: row.key, requestId: row.requestId, element: paragraph, hasOutput: false });
      cursor = paragraph.nextElementSibling;
    }
    for (const [key, node] of messageNodes) if (!wanted.has(key)) {
      turnViews.get(node)?.evidence.dispose(); turnViews.get(node)?.images.dispose(); turnViews.get(node)?.workspace.dispose(); userViews.get(node)?.dispose(); userViews.delete(node);
      node.remove(); messageNodes.delete(key);
    }
    if (announce && [...projected.finals].some(key => !finalKeys.has(key))) announcement.textContent = uiText('answer.retryComplete');
    finalKeys = projected.finals;
    // A failed attempt can retire live chunks a frame before turn/end. Keep
    // the official identity for exactly as long as we retain its live DOM.
    for (const key of assistantSettlements.keys()) {
      if (!rows.some(row => row.kind === 'turn' && row.settlingStep !== undefined
        && key === `${transcriptSession}:${row.turn}:${row.settlingStep}`)) assistantSettlements.delete(key);
    }
    for (const row of userRows) row.hasOutput = outputQuestions.has(row.key);
    renderControls();
    viewport.render(transcriptSession, userRows, previousScroll);
  }

  async function updateQuestion(sessionId: SessionId, row: Extract<TranscriptRow, { kind: 'user' }>, text: string) {
    const current = binding, key = liveBrowser?.selectionKey, selectedAt = selectionIntent;
    const conversation = liveBrowser?.canUseCurrentSource ? workspaceView : undefined;
    if (!current || current.sessionId !== sessionId || !canWriteSession(current) || current.session.getSnapshot().running || !connected || editingQuestions.has(sessionId)
      || submissions.has(sessionId) || retrying.has(sessionId) || models.pending(sessionId) || !models.selectionReady(current) || creatingConversation
      || hasNativeBrowser && (liveBrowser?.sessionId !== sessionId || !key)) throw new Error(uiText('question.waitForEdit'));
    const intentKey = `${sessionId}:${row.key}`;
    const previous = editIntents.get(intentKey);
    const intent = previous?.text === text ? previous : { actionId: crypto.randomUUID(), text };
    const preparation = new AbortController();
    editIntents.set(intentKey, intent); editingQuestions.set(sessionId, preparation); renderControls();
    while (editIntents.size > 256) editIntents.delete(editIntents.keys().next().value!);
    const ownsSelection = () => !browserDisposed && selectionIntent === selectedAt && binding?.sessionId === sessionId
      && (!hasNativeBrowser || (conversation ? workspaceView === conversation : liveBrowser?.selectionKey === key));
    try {
      await waitForAbort(models.applySelection(current), preparation.signal);
      preparation.signal.throwIfAborted();
      if (!canWriteSession(current)) throw new Error(uiText('question.waitForEdit'));
      const branch = await http.editQuestion(sessionId, { actionId: intent.actionId, messageId: row.key.slice(5), text }, key ?? undefined, preparation.signal, conversation?.stamp);
      if (branch.opened) editIntents.delete(intentKey);
      await sessions.refresh();
      if (!ownsSelection()) return;
      if (hasNativeBrowser) {
        if (!branch.opened) throw new Error(uiText('question.branchPageChanged'));
        if (conversation) {
          const confirmed = await http.conversationView(preparation.signal);
          if (!ownsSelection()) return;
          if (confirmed.sessionId !== branch.sessionId) throw Error(uiText('question.branchSaved'));
          workspaceView = confirmed;
          await select(branch.sessionId as SessionId);
          applyBrowserState(await http.browserState());
          editIntents.delete(intentKey); return;
        }
        const state = await http.browserState();
        if (!ownsSelection()) return;
        applyBrowserState(state);
      } else await select(branch.sessionId as SessionId);
      editIntents.delete(intentKey);
    } catch (error) {
      if (!preparation.signal.aborted || error !== preparation.signal.reason) throw error;
    } finally {
      if (editingQuestions.get(sessionId) === preparation) editingQuestions.delete(sessionId);
      if (!browserDisposed) renderControls();
    }
  }

  async function regenerate(sessionId: SessionId, turn: number) {
    const current = binding;
    if (!current || current.sessionId !== sessionId || !canWriteSession(current) || retrying.has(sessionId) || editingQuestions.has(sessionId) || submissions.has(sessionId) || models.pending(sessionId) || !models.selectionReady(current) || !connected || current.session.getSnapshot().running) return;
    const boundary = latestTurnBoundary(current.eventSource.getSnapshot().entries);
    if (boundary?.type !== 'turn/end' || boundary.data.turn !== turn) return;
    const old = retryIntents.get(sessionId);
    const inputs = regenerationInputs(current.eventSource.getSnapshot().entries.map(entry => entry.event));
    const pending = inputs.pending.map(message => regenerationSource(message.source)).find(source => source?.parentTurn === turn && source.parentEndSeq === Number(boundary.seq));
    const intent = pending ? { actionId: pending.actionId, endedTurn: turn, endSeq: Number(boundary.seq) }
      : old?.endedTurn === turn && old.endSeq === Number(boundary.seq) ? old : { actionId: crypto.randomUUID(), endedTurn: turn, endSeq: Number(boundary.seq) };
    const preparation = new AbortController();
    const attempt = { actionId: intent.actionId, preparation };
    const presentation = { ...intent, presenting: true };
    retryIntents.set(sessionId, presentation); retrying.set(sessionId, attempt); operationError = undefined;
    const previous = projectTranscript(current.eventSource.getSnapshot().entries.map(entry => entry.event), {fields:observedFields(current)}).rows.findLast(row => row.kind === 'turn' && row.turn === turn);
    chosenVersions.delete(previous?.kind === 'turn' ? previous.rootTurn ?? turn : turn);
    while (retryIntents.size > 256) retryIntents.delete(retryIntents.keys().next().value!);
    renderTranscript(false);
    const questionId = inputs.questions.get(previous?.kind === 'turn' ? previous.rootTurn ?? turn : turn)?.id;
    const question = questionId && messageNodes.get(`user:${questionId}`);
    if (question) viewport.revisit(sessionId, question);
    try {
      await waitForAbort(models.applySelection(current), preparation.signal);
      preparation.signal.throwIfAborted();
      if (!canWriteSession(current)) throw new Error(uiText('answer.retryUnavailable'));
      await http.retryAnswer(sessionId, { actionId: intent.actionId, endedTurn: intent.endedTurn, endSeq: intent.endSeq }, preparation.signal);
    }
    catch (error) {
      if (preparation.signal.aborted && error === preparation.signal.reason) {
        if (retryIntents.get(sessionId) === presentation) presentation.presenting = false;
        return;
      }
      const formal = regenerationInputs(current.eventSource.getSnapshot().entries.map(entry => entry.event));
      if ([...formal.messages.values()].some(message => regenerationSource(message.source)?.actionId === intent.actionId
        && (formal.claimed.has(message.id) || formal.pending.some(pending => pending.id === message.id)))) {
        return;
      }
      if (retryIntents.get(sessionId) !== presentation) return;
      presentation.presenting = false;
      if (error && typeof error === 'object' && 'retryRejected' in error) retryIntents.delete(sessionId);
      if (binding?.sessionId === sessionId && !browserDisposed) {
        operationError = error instanceof Error ? error.message : uiText('answer.retryNotStarted');
      }
    } finally {
      if (retrying.get(sessionId) === attempt) retrying.delete(sessionId);
      if (binding?.sessionId === sessionId && !browserDisposed) renderTranscript(false);
    }
  }

  async function continueInterruptedTask(sessionId: SessionId, turn: number, pending = false) {
    const current = binding, selectionKey = liveBrowser?.selectionKey;
    if (!current || current.sessionId !== sessionId || !canWriteSession(current) || archivedSessions.has(sessionId) || !connected || creatingConversation
      || current.session.getSnapshot().running || submissions.has(sessionId) || continuationInbox(current) !== (pending ? 'pending' : 'empty') || retrying.has(sessionId) || editingQuestions.has(sessionId)
      || models.pending(sessionId) || capturingSelections.has(sessionId) || sharingMutations.has(sessionId)
      || editorSessionId !== sessionId || hasComposerInput(sessionId) || imagesLoading || documentsLoading || persistentLoading.has(sessionId)
      || missingDraftAttachments(sessionId) || imageOperation?.sessionId === sessionId || regionMode?.sessionId === sessionId
      || !selectedConversation(sessionId)) return;
    const boundary = continuableTurnBoundary(current.eventSource.getSnapshot().entries);
    if (!boundary || boundary.data.turn !== turn) return;
    // Task continuation is a fresh request; pending continuation only wakes
    // the existing Inbox and cannot capture the current page as a new question.
    const reason=boundary.data.reason;
    const cause=reason.kind==='aborted'&&reason.reason?.kind==='user'?'user-stop':reason.kind==='error'?'error':'ended';
    const text=continuationPrompt(pending?'pending':'task',cause);
    submissions.add(sessionId); operationError = undefined; renderControls();
    try {
      if (pending) {
        const intent = {actionId: `pending-${turn}-${Number(boundary.seq)}`, endedTurn: turn, endSeq: Number(boundary.seq)};
        const acceptance = Promise.withResolvers<void>();
        let admitted = false;
        const initialSeq = current.eventSource.getSnapshot().entries.reduce((last, {event}) => Math.max(last, Number(event.seq)), -1);
        const observe = () => {
          const events = current.eventSource.getSnapshot().entries.map(entry => entry.event);
          const formal = regenerationInputs(events);
          // A historical insertion may have been canceled. An old parked control
          // needs a new official re-arm before it can settle this wake attempt.
          admitted = [...formal.messages.values()].some(message => {
            const source = pendingContinuationSource(message.source);
            if (source?.ownerSessionId !== sessionId || source.actionId !== intent.actionId
              || source.parentTurn !== turn || source.parentEndSeq !== intent.endSeq || formal.canceled.has(message.id)) return false;
            return formal.claimed.has(message.id) || formal.pending.some(pending => pending.id === message.id)
              && events.some(event => event.type === 'agent/inbox/spliced' && Number(event.seq) > initialSeq
                && event.data.inserted.some(inserted => inserted.id === message.id));
          });
          if (admitted) acceptance.resolve();
        };
        const unsubscribe = current.eventSource.subscribe(observe);
        const abort = () => acceptance.reject(signal.reason);
        signal.addEventListener('abort', abort, {once: true});
        try {
          observe(); signal.throwIfAborted();
          const receipt = http.continuePending(sessionId, intent).catch(error => {observe(); if (!admitted) throw error;});
          await Promise.race([acceptance.promise, receipt]);
        } finally {unsubscribe(); signal.removeEventListener('abort', abort);}
      } else {
        await deliverSubmission(current, {mode: 'queue', text: continuationLabel(text)!, attachments: []}, [{type: 'text', text}], selectionKey ?? undefined);
      }
    } catch (error) {
      if (!browserDisposed && binding?.sessionId === sessionId) {
        operationError = error instanceof AssistantUiError && (error.code === 'PENDING_CONTINUATION_CANCELLED'
          || error.code === 'PENDING_CONTINUATION_STOPPED' || error.code === 'PENDING_CONTINUATION_REJECTED')
          ? new AssistantUiError(error.code).localizedMessage : sendFailureNotice(error);
      }
    } finally {
      submissions.delete(sessionId); if (!browserDisposed) renderControls();
    }
  }

  function hasComposerInput(sessionId: SessionId): boolean {
    return !!compactInput.value.trim() || !!readDraft(draftStorage, sessionId).selections.length || !!images.length || !!documents.length || !!linkedSources.count();
  }

  function renderSendAction(sessionId?: SessionId, turn?: number, pending = false) {
    const continuing = sessionId !== undefined && turn !== undefined;
    send.dataset.action = continuing ? pending ? 'resume-pending' : 'continue' : 'send';
    if (continuing) { send.dataset.ownerSession = sessionId; send.dataset.ownerTurn = String(turn); }
    else { delete send.dataset.ownerSession; delete send.dataset.ownerTurn; }
    const glyph = continuing ? playGlyph : sendGlyph;
    if (send.firstElementChild !== glyph) send.replaceChildren(glyph);
  }

  /** One official request identity and its acceptance proofs, shared by the
   * editor and task continuation. Uploads/draft cleanup remain caller-owned. */
  function beginDelivery(owner: SessionBinding, input: Parameters<SessionBinding['session']['beginSubmission']>[0]) {
    let accepted = false;
    const acceptance = Promise.withResolvers<void>();
    const accept = () => {if (accepted) return; accepted = true; input.onAccept?.(); acceptance.resolve();};
    const submission = owner.session.beginSubmission({...input, onAccept: accept});
    return {submission, acceptance: acceptance.promise, accepted: () => accepted, accept};
  }
  function deliverSubmission(owner: SessionBinding, input: Parameters<SessionBinding['session']['beginSubmission']>[0],
    content: SessionPromptRequest['content'][number][], selectionKey?: string, selectedSources: readonly LinkedReadSelection[] = [], admissionSignal?: AbortSignal,
    handoff?: {target: InterruptionTarget; model: ModelSelection}, conversationScope: NativeConversationView | null | undefined = workspaceView,
    prepared?: ReturnType<typeof beginDelivery>) {
    // The gesture already passed the write gate and captured this owner.
    // A background metadata refresh is not a revocation of that send intent.
    if (!sessionReady(owner)) throw syncInterrupted;
    if (archivedSessions.has(owner.sessionId)) throw sessionArchived;
    const delivery = prepared ?? beginDelivery(owner, input);
    const submission = delivery.submission;
    try {
      if (sendingText.get(owner.sessionId)?.requestId !== submission.requestId)
        viewport.expect(owner.sessionId, submission.requestId);
      if (hasNativeBrowser) {
        if (conversationScope) {
          if (conversationScope.sessionId !== owner.sessionId)
            throw Error(uiText('workspace.scopeChanged'));
          http.rememberSubmissionConversation(submission.requestId, conversationScope.stamp,selectedSources);
        } else http.rememberSubmissionSelection(submission.requestId, selectionKey!, false, selectedSources);
      }
      if (handoff) http.rememberSubmissionInterruption(submission.requestId, handoff.target, handoff.model);
      const receipt = owner.session.prompt(content, input.mode, admissionSignal, submission.requestId).then(result => {
        // Inbox admission may precede a lost/late HTTP receipt, including
        // after this view switched away from the owning Session binding.
        if (result.ok) { delivery.accept(); return; }
        if (delivery.accepted()) { handledPromptErrors.add(result.error); if (!signal.aborted) renderControls(); return; }
        viewport.rejected(owner.sessionId, submission.requestId); throw result.error;
      });
      return Promise.race([delivery.acceptance, receipt]);
    } catch (error) { submission.abandon(); throw error; }
  }

  function openLink(url: string, transcriptSession: SessionId, newTab = false) {
    // A user action, not a model tool. Snapshot selection now; later tab changes
    // must be rejected by the product/native boundary, never retarget the click.
    const id = binding?.sessionId;
    const key = liveBrowser?.selectionKey;
    if (id !== transcriptSession) return;
    if (workspaceView?.sessionId === id) {
      const selected = workspaceView;
      operationError = undefined; renderControls();
      void http.showWorkspaceLink(id, selected.stamp, url, newTab).catch(() => {
        if (workspaceView === selected) {operationError = uiText('link.openUnconfirmed'); renderControls();}
      });
      return;
    }
    if (!hasNativeBrowser) { operationError = uiText('link.openInBrowser'); renderControls(); return; }
    if (!id || !key || liveBrowser?.sessionId !== id || browserDisposed) return;
    operationError = undefined; renderControls();
    void http.openBrowserLink(id, url, key).catch(() => {
      if (!browserDisposed && binding?.sessionId === id && liveBrowser?.selectionKey === key) {
        operationError = uiText('link.openUnconfirmed'); renderControls();
      }
    });
  }

  function renderControls() {
    if (!workspaceView || workspaceChanging) for (const node of messageNodes.values())
      turnViews.get(node)?.workspace.update(undefined, false, false);
    const draftState = editorSessionId && !persistentLoading.has(editorSessionId) ? persistentDrafts.status(editorSessionId) : 'loading';
    form.dataset.textDraftState = draftState; form.setAttribute('aria-busy', String(draftState === 'loading' || draftState === 'saving'));
    models.update();
    newChat.disabled = initializing || !connected || creatingConversation || workspaceChanging || !!workspaceView && workspaceBusy() || hasNativeBrowser && !workspaceView && (!liveBrowser?.selectionKey || !!editorSessionId && sharingMutations.has(editorSessionId));
    for (const row of historyRows.values()) row.button.disabled = initializing || !!workspaceView && workspaceBusy();
    workspaceMode.hidden = !hasNativeBrowser || liveBrowser?.canUseCurrentSource === true || !workspaceView && !liveBrowser?.canUseWorkspace;
    workspaceMode.textContent = uiText(workspaceView ? 'workspace.backToPage' : 'workspace.research');
    workspaceMode.disabled = workspaceBusy();
    const offered = liveBrowser?.sharedConversationOffer as SessionId | undefined;
    const metadata = offered ? sessions.list.getSnapshot().byId[offered] : undefined;
    const canContinueShared = !workspaceView && offered && metadata && editorSessionId && binding?.sessionId === editorSessionId
      && liveBrowser?.sessionId === editorSessionId && !archivedSessions.has(offered)
      && !initializing && connected && !creatingConversation && draftState === 'saved'
      && !compactInput.value && !draftEdits.has(editorSessionId) && !readDraft(draftStorage, editorSessionId).selections.length
      && !imagesLoading && !documentsLoading && !images.length && !documents.length
      && !missingDraftAttachments(editorSessionId) && (messageNodes.size === 0
        || messageNodes.size === 1 && messageNodes.has('welcome'))
      && !binding.session.getSnapshot().running && !submissions.has(editorSessionId);
    const offerKey = canContinueShared ? liveBrowser?.selectionKey : undefined;
    const offerIdentity = offerKey && offered ? `${offerKey}:${offered}` : undefined;
    if (offerIdentity !== renderedSharedOfferKey) {
      const next = continueSharedConversation.cloneNode(false) as HTMLButtonElement;
      next.addEventListener('click', () => {
        if (offered && offerKey && !next.hidden && next.isConnected
          && liveBrowser?.selectionKey === offerKey && liveBrowser.sharedConversationOffer === offered) {
          openHistory(offered, true);
        }
      });
      continueSharedConversation.replaceWith(next);
      continueSharedConversation = next;
      renderedSharedOfferKey = offerIdentity;
    }
    continueSharedConversation.hidden = !offerIdentity;
    if (offerIdentity && metadata) continueSharedConversation.textContent = uiText('chat.continueNamed', {'0': metadata.title || uiText('sharing.chat')});
    exportConversation.button.disabled = !historyTarget || !connected || historyTarget.id === binding?.sessionId && binding.session.getSnapshot().running;
    downloadConversation.disabled = exportConversation.button.disabled;
    archiveConversation.disabled = exportConversation.button.disabled;
    browserMode.hidden = !hasNativeBrowser || !!workspaceView;
    captureRegion.hidden = exclusiveWorkspace() || !hasNativeBrowser;
    browserMode.disabled = !binding || !archiveReady || archivedSessions.has(binding.sessionId) || !connected
      || !playwrightWorkspace && !liveBrowser?.sharedTabs.some(tab => tab.document !== null) || !!binding.session.getSnapshot().running;
    browserMode.setAttribute('aria-pressed', String(browserActionGesture(compactInput.value)));
    uploadDocuments.disabled = attachmentSession() === undefined;
    fileDrop.refresh();
    for (const remove of documentPreview.querySelectorAll<HTMLButtonElement>('button')) remove.disabled = !!binding && submissions.has(binding.sessionId);
    if (binding === undefined) { renderSendAction(); send.title = send.ariaLabel = uiText('chat.send'); return; }
    const state = binding.session.getSnapshot();
    const synchronized = canWriteSession(binding);
    const refusal = imageErrors.get(binding.sessionId)?.modelRefusal;
    const selectedModel = models.captureSelection(binding) ?? models.selection();
    if (refusal && selectedModel && !models.pending(binding.sessionId)
      && (refusal.provider !== selectedModel.provider || refusal.model !== selectedModel.model)) {
      // A's refusal no longer describes the next-send route shown in the UI.
      // This only retires the notice; B is verified on Send and drafts remain.
      handledPromptErrors.add(refusal.error);
      imageErrors.delete(binding.sessionId);
    }
    const canEdit = !exclusiveWorkspace() && synchronized && !archivedSessions.has(binding.sessionId) && connected && !state.running && !creatingConversation && !editingQuestions.has(binding.sessionId)
      && !submissions.has(binding.sessionId) && !retrying.has(binding.sessionId) && !models.pending(binding.sessionId) && models.selectionReady(binding);
    for (const view of userViews.values()) view.available(canEdit);
    jumpLatest.dataset.running = String(state.running);
    const events = binding.eventSource.getSnapshot().entries;
    const intent = stops.get(binding.sessionId);
    const progressOwner = retryPlaceholder ?? (progressRowKey ? messageNodes.get(progressRowKey) : undefined) ?? messages;
    const ownerProcess = turnViews.get(progressOwner)?.process;
    const boundary = latestTurnBoundary(events);
    const settlingTurn = connected && !state.running && boundary?.type === 'turn/start';
    // 会话的运行状态可能先于最后一段回答到达，已有工具进度应保留至本轮正式结束。
    const keepProgress = settlingTurn && ownerProcess === progressProcess && !!ownerProcess?.hasOperations;
    const activity = presentTurnProgress(events, { activeTurn: progressTurn, progressText: currentProgress, progressPhase: currentProgressPhase,
      searchInProgress, pageReadingInProgress, activeHasText, thinkingInProgress, writingInProgress, loadedSkills }, { running: state.running || keepProgress, connected, showElapsed: false,
      keepWhileWriting: ownerProcess?.hasOperations === true, ...intent ? { stop: intent } : {} }, Date.now());
    if (intent && !activity.stopping) stops.delete(binding.sessionId);
    const admitting = submissions.has(binding.sessionId) || editingQuestions.has(binding.sessionId);
    const uploading = imageUploads.has(binding.sessionId);
    const addingImage = imageOperation?.sessionId === binding.sessionId || regionAdding && regionMode?.sessionId === binding.sessionId;
    const retryPending = !!retryPlaceholder && !state.running;
    const inbox = continuationInbox(binding);
    for (const node of messageNodes.values()) { const view = turnViews.get(node); if (view) {
      view.retry.disabled = !synchronized || archivedSessions.has(binding.sessionId) || !connected || state.running || retryPending || retrying.has(binding.sessionId) || submissions.has(binding.sessionId) || models.pending(binding.sessionId) || !models.selectionReady(binding);
    } }
    captureRegion.hidden = !hasNativeBrowser || exclusiveWorkspace();
    captureRegion.disabled = initializing || !connected || !liveBrowser?.canCaptureRegion || addingImage || !!regionMode || creatingConversation;
    captureRegion.title = !connected || !liveBrowser ? uiText('capture.connecting')
      : !liveBrowser.canCaptureRegion ? uiText('capture.notReady')
      : images.length >= IMAGE_INPUT_LIMITS.maxImagesPerMessage ? uiText('image.limitNotice', {'0': IMAGE_INPUT_LIMITS.maxImagesPerMessage}) : uiText('capture.pageHint');
    for (const [id, item] of draftImageViews) {
      const remove = item.row.querySelector<HTMLButtonElement>('button[data-remove-image]');
      if (remove) remove.disabled = admitting && !uploading && submittedImages.get(binding.sessionId)?.has(id) === true;
    }
    const stopping = activity.stopping;
    const selected = selectedConversation(binding.sessionId);
    const focusedControl = document.hasFocus() ? document.activeElement : null;
    input.disabled = initializing || workspaceChanging || archivedSessions.has(binding.sessionId) || !selected;
    const missingAttachments = missingDraftAttachments(binding.sessionId);
    recoveryNotice.hidden = !missingAttachments;
    if (missingAttachments) {
      const hasCurrentAttachments = images.length > 0 || documents.length > 0 || readDraft(draftStorage, binding.sessionId).selections.length > 0;
      keepText.textContent = hasCurrentAttachments ? uiText('file.useCurrent') : uiText('text.keepOnly');
      recoveryText.textContent = hasCurrentAttachments ? uiText('draft.partialRestore')
        : uiText('draft.textOnlyRestore');
    }
    const hasDraft = hasComposerInput(binding.sessionId);
    const continuation = state.running ? undefined : continuableTurnBoundary(events);
    const continueTurn = !state.running && !hasDraft && !imagesLoading && !documentsLoading && !persistentLoading.has(binding.sessionId)
      && !missingAttachments && !addingImage && regionMode?.sessionId !== binding.sessionId && continuation
      ? continuation.data.turn : undefined;
    const resumePending = continueTurn !== undefined && inbox === 'pending';
    renderSendAction(continueTurn === undefined ? undefined : binding.sessionId, continueTurn, resumePending);
    send.disabled = initializing || !compactInput.valid || !synchronized || archivedSessions.has(binding.sessionId) || !connected || !selected || !models.ready(continueTurn === undefined ? 'next' : 'current') || creatingConversation || admitting || models.pending(binding.sessionId) || retrying.has(binding.sessionId) || retryPending || imagesLoading || documentsLoading || persistentLoading.has(binding.sessionId) || missingAttachments || addingImage || capturingSelections.has(binding.sessionId) || sharingMutations.has(binding.sessionId)
      || (continueTurn === undefined ? !hasDraft || linkedSources.overLimit() : inbox === 'blocked' || stopping);
    compactInput.refresh();
    inputDelivery.update({ running: state.running, hasDraft, enabled: !send.disabled, queueOnly: linkedSources.count() > 0,
      queueEnabled: synchronized&&!archivedSessions.has(binding.sessionId)&&connected&&selected&&!creatingConversation&&!stopping&&!admitting&&!retryPending,
      paused: !state.running && continuation !== undefined });
    input.placeholder = workspaceView ? '' :
      state.running&&!hasDraft&&inputDelivery.hasQueued()?uiText('queue.steerHint'):hasNativeBrowser?uiText('chat.tabOrSkillHint'):uiText('chat.skillHint');
    const preparingInput = uploading || editingQuestions.has(binding.sessionId) || retrying.has(binding.sessionId);
    send.hidden = preparingInput || (state.running || settlingTurn) && !hasDraft;
    send.ariaLabel=continueTurn!==undefined?resumePending?uiText('continuation.pending'):uiText('continuation.task'):!state.running?uiText('chat.send'):linkedSources.count()>0?uiText('queue.send'):uiText('queue.guideNow');
    send.title=send.ariaLabel;
    if (resumePending) send.title = uiText('continuation.pendingHint');
    stop.hidden = !preparingInput && (!(state.running || settlingTurn) || hasDraft);
    stop.disabled = stopping || !connected || settlingTurn;
    const menuStop = element<HTMLButtonElement>('stop-current-task');
    menuStop.hidden = !preparingInput && !state.running; menuStop.disabled = stop.disabled;
    if (focusedControl === send && (send.hidden || send.disabled) || focusedControl === stop && (stop.hidden || stop.disabled)) {
      (!stop.hidden && !stop.disabled ? stop : !input.disabled ? input : messages).focus({ preventScroll: true });
    }
    progress.hidden = retryPending ? !connected : activity.hidden;
    progressText.textContent = retryPending ? uiText('answer.preparingRetry') : activity.text;
    progressSearch.toggleAttribute('hidden', activity.stopping || retryPending || currentProgressPhase !== 'search');
    progress.dataset.active = String(!progress.hidden && !activity.stopping);
    const activeProcess = !progress.hidden ? ownerProcess : undefined;
    if (progressProcess !== activeProcess) {progressProcess?.activity(); progressProcess = activeProcess;}
    if (activeProcess) activeProcess.activity(progress);
    else if (!progress.hidden && progress.parentElement !== progressOwner) progressOwner.append(progress);
    if (operationError) report(operationError === archiveRefreshFailed ? uiText('chat.archiveFailed') : operationError, true);
    else if (state.promptError && !handledPromptErrors.has(state.promptError.error)) report(
      state.promptError.op === 'send' ? sendFailureNotice(state.promptError.error) : uiText('answer.stopUnconfirmed'), true,
      hasNativeBrowser && state.promptError.op === 'send' && imageInputRefusal(state.promptError.error)?.settings === true);
    else if (state.openState === 'error') report(uiText('chat.syncInterrupted'), true);
    else if (!connected) report(uiText('chat.reconnecting'), true);
    else if (hasNativeBrowser && !liveBrowser) report(uiText('tab.reconnectingDraft'), true);
    // This live string has neither a machine code nor a turn position. Precise
    // reasons belong to the durable turn notice, not a guessed latest terminal.
    else if (state.lastAgentError && !(boundary?.type === 'turn/end' && boundary.data.reason.kind === 'error' &&
      boundary.data.reason.error?.message === state.lastAgentError)) report(uiText('answer.incomplete'), true);
    else if (approvalWatchError) report(approvalWatchError, true);
    else if (models.pendingNotice(binding.sessionId)) report(models.pendingNotice(binding.sessionId)!);
    else if (archivedSessions.has(binding.sessionId)) report(uiText('chat.archived'));
    else if (imageErrors.has(binding.sessionId)) {
      const failure = imageErrors.get(binding.sessionId)!;
      report(failure.message, !failure.cancelled, hasNativeBrowser && imageInputRefusal(failure.modelRefusal?.error)?.settings === true);
    }
    else if (persistentDrafts.error(binding.sessionId)) report(persistentDrafts.error(binding.sessionId)!, true);
    else if (state.running) report('');
    else if (uploading) report('');
    else if (addingImage) report('');
    else if (regionMode?.sessionId === binding.sessionId) report('');
    else if (captureNotice) report(captureNotice);
    else if (capturingSelections.has(binding.sessionId)) report(uiText('quote.reading'));
    else if (retrying.has(binding.sessionId) || retryPending) report('');
    else if (hasDraft && models.needsConfiguration()) report(uiText('model.setupRequired'), false, hasNativeBrowser);
    else report('');
  }
  function renderTitle() {
    const metadata = editorSessionId ? sessions.list.getSnapshot().byId[editorSessionId] : undefined;
    const title = metadata?.projectionValues?.aegisTitle;
    const text = title ? title.text || uiText('chat.new')
      : metadata?.title || firstQuestion.trim().split('\n')[0]?.slice(0, 100) || uiText('chat.new');
    if (conversationTitle.textContent !== text) conversationTitle.textContent = text;
    conversationTitle.title = text;
  }
  function renderHistory() {
    renderRecentHistory();
    renderTitle();
  }
  async function select(id: SessionId, startup = false) {
    compactInput.closePreview();
    // Clear old-view errors at the new intent, never after unrelated work awaited below.
    operationError = undefined;
    skills.close();
    regionMode?.lifetime.abort();
    imageOperation?.lifetime.abort(); imageOperation = undefined;
    if (captureOperation) { captureOperation.lifetime.abort(); capturingSelections.delete(captureOperation.sessionId); captureOperation = undefined; }
    if (startup) signal.throwIfAborted();
    ++selectionIntent;
    const generation = ++selecting;
    const focusAtStart = document.activeElement;
    const mayFocusInput = document.hasFocus() && (focusAtStart === input || focusAtStart === newChat || historySearchResults.contains(focusAtStart));
    const startFocusSerial = focusSerial;
    selectionLifetime.abort();
    const selectedLifetime = new AbortController(); selectionLifetime = selectedLifetime;
    if (editorSessionId !== undefined) {
      if (!pendingEditor.has(editorSessionId)) writeDraft(draftStorage, editorSessionId, compactInput.value);
      backgroundDrafts.set(editorSessionId, editorDraftContents(editorSessionId));
    }
    editorSessionId = id;
    documents = []; renderDocuments(); void refreshDocuments(id);
    captureNotice = undefined; attachmentNotice.hidden = true; closeQuotePreview();
    images = []; renderImages(); void refreshImages(id);
    firstQuestion = ''; renderTitle();
    if (!hasNativeBrowser) store('aegis.selected', id);
    input.disabled = false;
    if (startup && initialInputEdited) writeDraft(draftStorage, id, compactInput.value);
    else {
      const stored = readDraft(draftStorage, id);
      compactInput.value = pendingEditor.get(id) === stored.revision ? '' : stored.text;
    }
    if (hasNativeBrowser && restoredDrafts.has(id)) refreshSharedDraft(id, stored(draftVersionKey(id)));
    else void restoreEditorDraft(id, startup && initialInputEdited);
    resizeEditor(); renderQuoteDraft();
    releaseBinding();
    closePicker(); closeSharedDetails(); closeHistoryPanel(); clearTranscript();
    viewport.reset(id);
    messages.scrollTop = 0;
    send.disabled = true; send.hidden = false; stop.hidden = true;
    let warm: SessionBinding | undefined;
    const held = recentReferences.get(id);
    if (held) {
      try { if (sessionReady(held.binding)) warm = held.binding; } catch { /* A disposed Client generation is not reusable. */ }
      if (!warm) { recentReferences.delete(id); held.release(); }
    }
    report('');
    if (!warm) showLoading(uiText(startup ? 'assistant.preparing' : 'chat.loading'));
    // Status validation still fences writes, but must not hide ready history.
    if (!startup) void refreshArchived().catch(() => {});
    messages.dataset.sessionId = id;
    // 先同步资料提示和草稿归属，再等待会话历史；仅已确认的会话可显示其共享来源。
    if (workspaceView?.sessionId === id) renderSharedPage();
    const currentSelection = () => generation === selecting && !browserDisposed
      && !browserSignal.aborted && !selectedLifetime.signal.aborted;
    const openingSignal = AbortSignal.any([browserSignal, selectedLifetime.signal, AbortSignal.timeout(30_000)]);
    let next: ReturnType<typeof sessions.retain> | undefined;
    try {
      // Native can create a Session after the Client's initial catalog pull.
      // refresh() may join that older pull; only if still absent, read once
      // more after it settles. Official Client remains the catalog owner.
      for (let pull = 0; !warm && pull < 2 && !sessions.list.getSnapshot().byId[id]; pull++) {
        await waitForAbort(sessions.refresh(), openingSignal);
        if (!currentSelection()) return;
      }
      if (!currentSelection()) return;
      openingSignal.throwIfAborted();
      next = warm ? held! : sessions.retain(id, { source: 'assistantView', signal: openingSignal });
      reference = next;
      const loaded = warm ?? await waitForAbort(next.ready, openingSignal);
      if (startup) signal.throwIfAborted();
      if (!currentSelection()) { next.release(); if (reference === next) reference = undefined; return; }
      binding = loaded;
      if (hasNativeBrowser) {
        recentReferences.delete(id); recentReferences.set(id, next);
        while (recentReferences.size > 3) {
          const oldest = recentReferences.entries().next().value!;
          recentReferences.delete(oldest[0]); oldest[1].release();
        }
      }
      void refreshImages(id);
      models.bind(binding);
      statistics.bind(binding);
      inputDelivery.bind(binding);
      const removeTimeline = binding.eventSource.subscribe(scheduleTranscript);
      const removeFields = binding.session.projections.faceOf(fieldViewKey).subscribe(scheduleTranscript);
      removeEvents = () => { removeTimeline(); removeFields(); };
      removeState = binding.session.subscribe(() => { renderControls(); scheduleTranscript(); });
      renderHistory(); renderTranscript(false); renderControls();
      hideLoading(!initializing);
      firstBinding.resolve();
      deliverMenuQuotes();
      if (mayFocusInput && document.hasFocus() && document.activeElement === focusAtStart && focusSerial === startFocusSerial) input.focus({ preventScroll: true });
      if (hasNativeBrowser) void sessions.refresh().catch(() => {});
    } catch (error) {
      if (next && recentReferences.get(id) === next) recentReferences.delete(id);
      next?.release(); if (reference === next) reference = undefined;
      if (!currentSelection()) return;
      showLoading(uiText('chat.openFailed'), true, initializing ? undefined : () => { void select(id); });
      if (initializing) firstBinding.reject(error);
      if (startup) throw error;
    }
  }
  const submit = () => {
    skills.close();
    const current = binding;
    const question = compactInput.value.trim();
    const selectedSources = linkedSources.references();
    if (current === undefined || !canWriteSession(current) || archivedSessions.has(current.sessionId) || !models.ready() || creatingConversation || editingQuestions.has(current.sessionId) || models.pending(current.sessionId) || !hasComposerInput(current.sessionId) || linkedSources.overLimit()
      || imagesLoading || documentsLoading || persistentLoading.has(current.sessionId) || missingDraftAttachments(current.sessionId) || regionAdding && regionMode?.sessionId === current.sessionId || imageOperation?.sessionId === current.sessionId || submissions.has(current.sessionId) || capturingSelections.has(current.sessionId) || sharingMutations.has(current.sessionId)
      || retrying.has(current.sessionId) || (retryPlaceholder && !current.session.getSnapshot().running) || !connected
      || !selectedConversation(current.sessionId)) return;
    const draft = writeDraft(draftStorage, current.sessionId, compactInput.value);
    // Static quotes keep their material validation, but modern chat admission
    // belongs to the confirmed View just like text/images/files. A quote's
    // source document is never a replacement chat owner or a page grant.
    // A region picker already delivers validated image bytes to this chat.
    // Keeping it open does not turn that attachment into a source-bound send.
    const conversationScope = liveBrowser?.conversationLifecycleVersion === 1 ? workspaceView
      : liveBrowser?.canUseCurrentSource && draft.selections.length ? null : workspaceView;
    if (exclusiveWorkspace() && (draft.selections.length || selectedSources.length)) {
      operationError = uiText('workspace.quotesUnavailable'); renderControls(); return;
    }
    // Capture at the user gesture, before draft persistence, upload or any RPC.
    const requestedModel = models.captureSelection(current);
    const running = current.session.getSnapshot().running;
    const boundary = latestTurnBoundary(current.eventSource.getSnapshot().entries);
    const handoff = running && requestedModel && boundary?.type === 'turn/start'
      ? {target: {turn: boundary.data.turn, startSeq: Number(boundary.seq)}, model: requestedModel} : undefined;
    if (requestedModel && (running && !handoff || continuationInbox(current) === 'pending')) {
      operationError = uiText('send.pendingBeforeSwitch'); renderControls(); return;
    }
    const promptMode = handoff || selectedSources.length ? 'queue' : inputDelivery.mode();
    const independent = !current.session.getSnapshot().running && continuationInbox(current) === 'empty';
    const persistentDraft = persistentDrafts.capture(current.sessionId, editorDraftContents(current.sessionId));
    const sentAttachmentEdit = attachmentEdits.get(current.sessionId) ?? 0;
    let sentImages = [...images];
    const sentDocuments = [...documents];
    const mode = regionMode?.sessionId === current.sessionId ? regionMode : undefined;
    const selectionKey = liveBrowser?.selectionKey;
    const currentSourceKey = liveBrowser?.currentSourceKey ?? null;
    let text: string;
    try { text = selectionPrompt(question || (sentDocuments.length ? uiText('prompt.readFile') : sentImages.length ? draft.selections.length ? uiText('prompt.explainImageQuote') : uiText('prompt.explainImage') : selectedSources.length ? uiText('prompt.summarizePages') : ''), draft.selections); }
    catch (error) { operationError = error instanceof Error ? error.message : uiText('quote.tooLong'); renderControls(); return; }
    submittedImages.set(current.sessionId, new Set(sentImages.map(image => image.id)));
    const upload = new AbortController();
    if (sentImages.length || sentDocuments.length || handoff || conversationScope && liveBrowser?.canUseCurrentSource) imageUploads.set(current.sessionId, upload);
    // A known capability/runtime refusal still describes this unchanged image
    // route while an explicit retry is pending. Transient upload/Stop notices
    // belong to the previous attempt and must not mask the next one.
    if (!imageErrors.get(current.sessionId)?.modelRefusal) imageErrors.delete(current.sessionId);
    submissions.add(current.sessionId); operationError = undefined; captureNotice = undefined; attachmentNotice.hidden = true; renderControls();
    const uploadSignal = AbortSignal.any([signal, upload.signal]);
    let lease: SessionReference | undefined;
    let accepted = false;
    let echoOwnsPreviews = false;
    let refusalRoute: { provider: string; model: string } | undefined;
    let refusalRouteChanged = false;
    let removeRefusalProjection: (() => void) | undefined;
    const previews: string[] = [];
    const releasePreviews = () => {
      for (const url of previews.splice(0)) URL.revokeObjectURL(url);
      signal.removeEventListener('abort', releasePreviews);
    };
    let early: ReturnType<typeof beginDelivery> | undefined;
    let earlyAccept: (() => void) | undefined;
    // Allocate the official correlation identity and freeze the Native source
    // before uploads or remote model preparation can observe a different tab.
    const prepareWorkspace = !!conversationScope && !!liveBrowser?.canUseCurrentSource;
    const showText = independent && question && !sentImages.length && !sentDocuments.length && !mode
      && !draft.selections.length && !selectedSources.length;
    if (prepareWorkspace || showText) {
      const attachments = sentImages.map(image => {
        const previewUrl = URL.createObjectURL(image.blob); previews.push(previewUrl);
        return {type: 'image' as const, value: {previewUrl, name: image.name, width: image.width, height: image.height}};
      });
      early = beginDelivery(current, {mode: promptMode, text, attachments,
        onAccept: () => earlyAccept?.(), onRetire: releasePreviews});
    }
    void (async () => {
      if (early && showText) {
        const requestId = early.submission.requestId;
        pendingEditor.set(current.sessionId, draft.revision);
        compactInput.value = '';
        resizeEditor();
        sendingText.set(current.sessionId, {kind: 'user', key: 'sending:' + requestId, requestId, text: question, selections: []});
        viewport.expect(current.sessionId, requestId);
        renderTranscript();
      }
      if (early && prepareWorkspace) await http.prepareWorkspaceRequest(current.sessionId, early.submission.requestId,
        conversationScope!.stamp, currentSourceKey, uploadSignal,selectedSources);
      if (independent) await models.applySelection(current, requestedModel);
      const capturedPersistentDraft = await persistentDraft.settled;
      uploadSignal.throwIfAborted();
      if (mode) {
        if (!mode.picker) throw new Error(uiText('capture.opening'));
        await mode.picker.seal();
        await mode.done.promise;
        if (mode.failure) throw new Error(uiText('capture.unconfirmed'));
        uploadSignal.throwIfAborted();
      }
      if (sentImages.length || mode) {
        const wanted = new Set([...sentImages.map(image => image.id), ...mode?.drafts.values() ?? []]);
        sentImages = (await imageStore.list(current.sessionId)).filter(image => wanted.has(image.id));
        if (!question && !draft.selections.length && !sentImages.length) throw new Error(uiText('image.removed'));
        submittedImages.set(current.sessionId, new Set(sentImages.map(image => image.id)));
      }
      const selectedRegions = sentImages.flatMap(image => image.source?.regionId ? [image.source.regionId] : []);
      if (hasNativeBrowser && selectedRegions.length) {
        const removed = new Set(await http.removedImageDraftRegions(current.sessionId, selectedRegions));
        for (const image of sentImages) if (image.source?.regionId && removed.has(image.source.regionId)) await imageStore.remove(current.sessionId, image.id);
        sentImages = sentImages.filter(image => !image.source?.regionId || !removed.has(image.source.regionId));
        if (!question && !draft.selections.length && !sentImages.length) throw new Error(uiText('capture.removed'));
        submittedImages.set(current.sessionId, new Set(sentImages.map(image => image.id)));
      }
      const owner = sentImages.length || sentDocuments.length ? await (lease = sessions.retain(current.sessionId, { source: 'assistantView', signal })).ready : current;
      const content: SessionPromptRequest['content'][number][] = [{ type: 'text', text }];
      for (const file of sentDocuments) {
        uploadSignal.throwIfAborted();
        const result = await fileUpload.upload(current.sessionId, file.blob, file.name, uploadSignal);
        if (!result.ok) throw result.error;
        content.push({ type: 'file', receiptId: result.value.receiptId });
      }
      for (const image of sentImages) {
        uploadSignal.throwIfAborted();
        const result = await fileUpload.uploadImage(current.sessionId, image.blob, image.mediaType, image.name, uploadSignal);
        if (!result.ok) throw result.error;
        uploadSignal.throwIfAborted();
        content.push({ type: 'file', receiptId: result.value.receiptId });
      }
      uploadSignal.throwIfAborted();
      const attachments = early ? [] : sentImages.map(image => {
        const previewUrl = URL.createObjectURL(image.blob); previews.push(previewUrl);
        return { type: 'image' as const, value: { previewUrl, name: image.name, width: image.width, height: image.height } };
      });
      let cleanup = Promise.resolve();
      const onAccept = () => {
        if (accepted) return;
        accepted = true;
        imageErrors.delete(current.sessionId);
        if (imageUploads.get(current.sessionId) === upload) imageUploads.delete(current.sessionId);
        if (selectedSources.length) linkedSources.accept(selectedSources);
        // A delayed read from an attachment edit included in this send cannot
        // recreate its IDs after acceptance. Later user attachment edits win.
        const attachmentEdit = attachmentEdits.get(current.sessionId) ?? 0;
        if (attachmentEdit <= sentAttachmentEdit) attachmentEdits.set(current.sessionId, attachmentEdit + 1);
        void persistentDrafts.accept(current.sessionId, capturedPersistentDraft);
        projectingSavedDraft = true;
        const cleared = acceptDraft(draftStorage, current.sessionId, draft);
        projectingSavedDraft = false;
        if (cleared) acceptedEmptyDrafts.set(current.sessionId, readDraft(draftStorage, current.sessionId).revision);
        if (!signal.aborted && editorSessionId === current.sessionId && cleared && compactInput.value === draft.text) {
          compactInput.value = ''; resizeEditor(); renderQuoteDraft();
        }
        // Clear only the accepted revision/IDs. One attachment-store failure
        // must not skip another store or clear a newer question.
        const jobs: Promise<unknown>[] = [];
        if (sentDocuments.length) jobs.push(Promise.resolve().then(() => documentStore.change(current.sessionId,
          rows => rows.filter(row => !sentDocuments.some(file => file.id === row.id))))
          .then(() => { if (!signal.aborted && editorSessionId === current.sessionId) return refreshDocuments(current.sessionId); }));
        if (sentImages.length) jobs.push(Promise.resolve().then(() => imageStore.accept(current.sessionId, sentImages.map(image => image.id)))
          .then(() => { if (!signal.aborted && editorSessionId === current.sessionId) return refreshImages(current.sessionId); }));
        cleanup = Promise.allSettled(jobs).then(async outcomes => {
          if (!signal.aborted && outcomes.some(outcome => outcome.status === 'rejected')) {
            const message = uiText('draft.cleanupIncomplete');
            imageErrors.set(current.sessionId, { kind: 'submission', message });
            renderControls();
          }
          if (jobs.length) await persistAttachmentEdit(current.sessionId, false,
            { imageIds: sentImages.map(image => image.id), documentIds: sentDocuments.map(file => file.id) }).catch(() => {});
        });
      };
      if (previews.length) signal.addEventListener('abort', releasePreviews, { once: true });
      // Attribute only a refusal whose route stayed observable throughout its
      // RPC. A different view can change the same session during upload/wait.
      const selected = binding?.sessionId === current.sessionId ? models.selection() : undefined;
      if (selected) {
        refusalRoute = { provider: selected.provider, model: selected.model };
        const face = owner.session.projections.faceOf('modelSelection');
        removeRefusalProjection = face.subscribe(() => {
          const projection = face.getSnapshot() as { next?: ModelSelection | null; lastUsed?: ModelSelection | null } | undefined;
          const route = projection?.next ?? projection?.lastUsed;
          if (route && (route.provider !== refusalRoute!.provider || route.model !== refusalRoute!.model)) refusalRouteChanged = true;
        });
      }
      earlyAccept = onAccept;
      const admission = deliverSubmission(owner, { mode: promptMode, text, attachments, onAccept, onRetire: releasePreviews }, content, selectionKey ?? undefined, selectedSources, uploadSignal, handoff, conversationScope, early);
      echoOwnsPreviews = true;
      renderControls();
      // The official Inbox and the HTTP receipt are alternative acceptance
      // proofs. A lost/held receipt cannot indefinitely lock an accepted editor.
      await admission;
      if (handoff) models.confirmedSelection(owner, handoff.model);
      await cleanup;
    })().catch(error => {
      if (signal.aborted) return;
      const stoppedWaiting = !accepted && upload.signal.aborted && echoOwnsPreviews;
      // Present this exact official error with the user's Stop intent. Aborting
      // the local RPC does not establish whether the Host accepted the message.
      if (stoppedWaiting && error && typeof error === 'object') handledPromptErrors.add(error);
      const message = accepted ? uiText('image.cleanupIncomplete')
        : upload.signal.aborted ? uiText(stoppedWaiting
          ? 'send.stoppedWaiting'
          : 'send.attachmentCancelled')
        : error instanceof AssistantUiError || error === syncInterrupted || error === sessionArchived || echoOwnsPreviews
          ? sendFailureNotice(error) : uiText('send.attachmentNotReady');
      if (sentImages.length) imageErrors.set(current.sessionId, { kind: 'submission', message,
        ...!accepted && upload.signal.aborted ? { cancelled: true } : {},
        ...!accepted && !upload.signal.aborted && echoOwnsPreviews && refusalRoute && !refusalRouteChanged
          && error && typeof error === 'object' && knownSubmissionRefusal(error)
          ? { modelRefusal: { ...refusalRoute, error } } : {} });
      else if (editorSessionId === current.sessionId) operationError = message;
    }).finally(() => {
      if (early && !echoOwnsPreviews) {
        early.submission.abandon();
      }
      if (early && showText) {
        const untouched = pendingEditor.delete(current.sessionId);
        if (!accepted) {
          if (untouched && !signal.aborted && editorSessionId === current.sessionId && !compactInput.value
              && readDraft(draftStorage, current.sessionId).revision === draft.revision) {
            compactInput.value = draft.text;
            resizeEditor();
          }
          sendingText.delete(current.sessionId);
          viewport.rejected(current.sessionId, early.submission.requestId);
          // Withdraw the optimistic bubble before exposing the refusal and
          // enabling retry. Waiting for the next frame shows both states.
          if (!signal.aborted && binding === current && !browserDisposed) renderTranscript(false);
        } else if (!signal.aborted && binding === current) scheduleTranscript();
      }
      if (early && prepareWorkspace) void http.releaseWorkspacePreparation(current.sessionId, early.submission.requestId).catch(() => {});
      removeRefusalProjection?.(); lease?.release(); if (!echoOwnsPreviews) releasePreviews();
      imageUploads.delete(current.sessionId); submittedImages.delete(current.sessionId); submissions.delete(current.sessionId); renderControls();
    });
  };
  // Sending is an application command, not document navigation. The native
  // contents sandbox deliberately does not grant form submission capability.
  send.addEventListener('click', () => {
    if (send.hidden || send.disabled) return;
    // This shared control belongs to the currently rendered composer. Carry
    // that owner into the continuation guard; never retarget a pending RPC.
    if (send.dataset.action === 'continue' || send.dataset.action === 'resume-pending') {
      const id = send.dataset.ownerSession, turn = Number(send.dataset.ownerTurn);
      if (id && Number.isSafeInteger(turn)) void continueInterruptedTask(id as SessionId, turn, send.dataset.action === 'resume-pending');
    } else submit();
  });
  form.addEventListener('submit', event => { event.preventDefault(); submit(); });
  stop.addEventListener('click', () => {
    const preparing = binding && imageUploads.get(binding.sessionId);
    preparing?.abort();
    if (binding) {
      editingQuestions.get(binding.sessionId)?.abort();
      retrying.get(binding.sessionId)?.preparation.abort();
    }
    if (!binding || stops.has(binding.sessionId) || !preparing && !editingQuestions.has(binding.sessionId)
      && !retrying.has(binding.sessionId) && !binding.session.getSnapshot().running) return;
    const current = binding;
    const events = current.eventSource.getSnapshot().entries;
    const boundary = latestTurnBoundary(events);
    const intent = { turn: boundary?.type === 'turn/start' ? boundary.data.turn : undefined, after: events.at(-1)?.event.seq ?? -1 };
    stops.set(current.sessionId, intent); operationError = undefined; renderControls();
    void current.session.cancel().then(result => { if (!result.ok) throw new Error(result.error.message); })
      .catch(error => {
        if (stops.get(current.sessionId) === intent) {
          stops.delete(current.sessionId);
          if (binding === current) operationError = uiText('answer.stopUnconfirmed');
        }
      }).finally(renderControls);
  });
  // A wider panel can fit the whole draft, temporarily erasing its scroll range.
  // Remember whether the user was following the end before that happened.
  let followDraftEnd = true;
  const rememberDraftScroll = () => {
    const range = input.scrollHeight - input.clientHeight;
    if (range <= 0) return;
    // Chromium can reveal the last glyph without scrolling the bottom padding
    // and the line's lower leading into view (e.g. after Ctrl+End).
    const style = getComputedStyle(input);
    const leading = parseFloat(style.lineHeight) - parseFloat(style.fontSize);
    const inset = parseFloat(style.paddingBottom) + Math.max(0, leading / 2);
    followDraftEnd = range - input.scrollTop <= Math.ceil(inset);
  };
  const onEditorResize = () => {
    const follow = followDraftEnd && document.activeElement === input &&
      input.selectionStart === input.value.length && !input.disabled;
    resizeEditor();
    if (follow) input.scrollTop = input.scrollHeight;
  };
  input.addEventListener('scroll', rememberDraftScroll);
  window.addEventListener('resize', onEditorResize);
  subscriptions.push(() => {
    input.removeEventListener('scroll', rememberDraftScroll);
    window.removeEventListener('resize', onEditorResize);
  });
  input.addEventListener('input', () => {
    followDraftEnd = true;
    // Typing into a temporary focus anchor is a newer user choice too.
    ++focusSerial;
    if (editorSessionId) {
      if (pendingEditor.delete(editorSessionId)) touchDraft(draftStorage, editorSessionId);
      writeDraft(draftStorage, editorSessionId, compactInput.value);
    }
    resizeEditor();
    renderControls();
  });
  browserMode.addEventListener('click', () => {
    if (browserMode.disabled) return;
    const next = browserActionGesture(compactInput.value) ? compactInput.value.replace(/^\s*\/browser-use\s*/, '') : `/browser-use ${compactInput.value}`;
    if (next.length > TEXT_DRAFT_LIMITS.characters) { operationError = uiText('question.actionTooLong'); renderControls(); return; }
    compactInput.value = next;
    closePicker();
    input.dispatchEvent(new Event('input', { bubbles: true })); input.focus({ preventScroll: true });
  });
  quoteItems.addEventListener('click', event => {
    const target = (event.target as HTMLElement).closest<HTMLButtonElement>('button[data-remove-quote]');
    if (!editorSessionId || !target?.dataset.removeQuote) return;
    const draft = readDraft(draftStorage, editorSessionId);
    writeDraft(draftStorage, editorSessionId, compactInput.value, draft.selections.filter(quote => quote.selectionId !== target.dataset.removeQuote));
    renderQuoteDraft(); renderControls(); input.focus({ preventScroll: true });
  });
  input.addEventListener('paste', event => {
    const files = [...event.clipboardData?.items ?? []].filter(item => item.kind === 'file' && item.type.startsWith('image/'))
      .map(item => item.getAsFile()).filter((file): file is File => file !== null);
    if (!files.length) return;
    event.preventDefault();
    void addImages(files.map(file => ({ blob: file, name: file.name || uiText('image.pastedName'), source: { kind: 'clipboard', capturedAt: new Date().toISOString() } })));
  });
  captureRegion.addEventListener('click', () => { if (liveBrowser?.canCaptureMultipleRegions) void selectRegions(); else void addImages([], true); });
  for (const strip of [imageItems, quoteItems]) strip.addEventListener('wheel', event => {
    // Keep native trackpad horizontal movement and Ctrl+wheel zoom. A regular
    // mouse wheel browses this one-row strip only while it can actually move.
    if (event.defaultPrevented || event.ctrlKey || event.deltaX || !event.deltaY || strip.scrollWidth <= strip.clientWidth) return;
    const before = strip.scrollLeft;
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? strip.clientWidth : 1;
    strip.scrollLeft += event.deltaY * unit;
    if (strip.scrollLeft !== before) event.preventDefault();
  }, { passive: false });
  imageItems.addEventListener('click', event => {
    const target = (event.target as HTMLElement).closest<HTMLButtonElement>('button[data-remove-image]');
    const id = editorSessionId; const imageId = target?.dataset.removeImage;
    if (!id || !imageId) return;
    const mode = regionMode;
    const region = mode?.sessionId === id ? [...mode.drafts].find(([, draftId]) => draftId === imageId)?.[0] : undefined;
    if (region && mode) { mode.removed.add(region); mode.drafts.delete(region); void mode.picker?.remove(region).catch(() => { mode.lifetime.abort(); }); }
    imageUploads.get(id)?.abort();
    void imageStore.remove(id, imageId).then(async () => { await persistAttachmentEdit(id); imageErrors.delete(id); if (editorSessionId === id) return refreshImages(id, true); })
      .catch(error => { if (editorSessionId === id && !signal.aborted) { operationError = error instanceof Error ? error.message : uiText('image.removeFailed'); renderControls(); } });
  });
  function deliverMenuQuotes() {
    if (exclusiveWorkspace() || workspaceChanging) return;
    const id = editorSessionId; const key = liveBrowser?.selectionKey;
    if (!id || !key || liveBrowser?.sessionId !== id || !liveBrowser.document || browserDisposed || !connected || !binding || creatingConversation || captureOperation || sharingMutations.has(id)) return;
    const intentId = liveBrowser.pendingSelectionIds?.find(quoteId => quoteAttempts.get(`${id}:${quoteId}`) !== liveBrowser!.version);
    if (!intentId) return;
    quoteAttempts.set(`${id}:${intentId}`, liveBrowser.version);
    while (quoteAttempts.size > 256) quoteAttempts.delete(quoteAttempts.keys().next().value!);
    const operation = { sessionId: id, lifetime: new AbortController() }; captureOperation = operation;
    const lifetime = AbortSignal.any([selectionLifetime.signal, operation.lifetime.signal]);
    capturingSelections.add(id); closePicker(); renderControls();
    const handled = () => readDraft(draftStorage, id).handledSelections.includes(intentId);
    const retire = () => {
      const draft = readDraft(draftStorage, id);
      writeDraft(draftStorage, id, compactInput.value, undefined, [...draft.handledSelections, intentId]);
    };
    void (async () => {
      if (!handled()) {
        const raw = await http.captureBrowserSelection(id, key, lifetime, intentId);
        if (captureOperation !== operation || browserDisposed || lifetime.aborted || editorSessionId !== id || liveBrowser?.selectionKey !== key) return;
        const quote = parseBrowserSelection(raw, id);
        let added = false;
        try { appendDraftSelection(draftStorage, id, compactInput.value, quote); operationError = undefined; added = true; }
        catch (error) { retire(); operationError = error instanceof Error ? error.message : uiText('quote.addFailed'); }
        renderQuoteDraft(); input.focus({ preventScroll: true });
        if (added) {
          const shared = await changeSharing(quote.document.tabId, true, quote.selectionId);
          if (!shared && !browserDisposed && editorSessionId === id && !operationError) operationError = uiText('quote.shareUnconfirmed');
        }
      }
      if (captureOperation === operation) {
        captureOperation = undefined; capturingSelections.delete(id); renderControls(); queueMicrotask(deliverMenuQuotes);
      }
      if (handled()) {
        await http.acknowledgeBrowserSelection(id, key, intentId, lifetime);
        const retry = quoteAckRetries.get(`${id}:${intentId}`); clearTimeout(retry?.timer); quoteAckRetries.delete(`${id}:${intentId}`);
      }
    })().catch(error => {
      if (!browserDisposed && !lifetime.aborted && handled()) {
        const correlation = `${id}:${intentId}`; const attempt = (quoteAckRetries.get(correlation)?.attempt ?? 0) + 1;
        if (attempt <= 3) {
          const timer = setTimeout(() => {
            if (!browserDisposed && editorSessionId === id && liveBrowser?.selectionKey === key) { quoteAttempts.delete(correlation); deliverMenuQuotes(); }
          }, [250, 1000, 3000][attempt - 1]);
          quoteAckRetries.set(correlation, { attempt, timer });
          while (quoteAckRetries.size > 128) {
            const oldest = quoteAckRetries.keys().next().value!;
            clearTimeout(quoteAckRetries.get(oldest)?.timer); quoteAckRetries.delete(oldest);
          }
        }
      }
      if (captureOperation === operation && !browserDisposed && !lifetime.aborted && editorSessionId === id && liveBrowser?.selectionKey === key && !handled()) {
        operationError = error instanceof Error ? error.message : uiText('quote.empty');
        if (error instanceof BrowserSelectionError && error.code) {
          retire(); quoteAttempts.delete(`${id}:${intentId}`);
        }
      }
    }).finally(() => {
      if (captureOperation === operation) { captureOperation = undefined; capturingSelections.delete(id); }
      if (!browserDisposed) { renderControls(); queueMicrotask(deliverMenuQuotes); }
    });
  }
  input.addEventListener('keydown', event => {
    if (event.defaultPrevented) return;
    if (event.key === '@' && hasNativeBrowser && !event.isComposing && !addPages.disabled
      && (compactInput.selectionStart === 0 || /\s/.test(compactInput.value[compactInput.selectionStart - 1]!))) {
      event.preventDefault(); openPicker(input);
    }
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      if (!binding || !sessionReady(binding)) return;
      if((event.ctrlKey||event.metaKey)&&binding&&!hasComposerInput(binding.sessionId)&&inputDelivery.hasQueued())void inputDelivery.steerQueued();
      else submit();
    }
  });
  newChat.addEventListener('click', () => {
    if (newChat.disabled || creatingConversation) return;
    closeHistoryPanel(); closePicker();
    if (workspaceView || liveBrowser?.conversationLifecycleVersion === 1) {void openWorkspace(undefined, true); return;}
    if (hasNativeBrowser) {
      const id = editorSessionId; const key = liveBrowser?.selectionKey;
      if (!id || !key) return;
      creatingConversation = true; operationError = undefined; newChat.disabled = true; addPages.disabled = true; renderSharedPage(); renderControls();
      void http.newBrowserConversation(id, key).then(state => { if (!browserDisposed) applyBrowserState(state); })
        .catch(() => {
          if (!browserDisposed && liveBrowser?.selectionKey === key) operationError = uiText('chat.newUnconfirmed');
        }).finally(() => {
          creatingConversation = false;
          if (!browserDisposed) { closePicker(); renderSharedPage(); renderControls(); deliverMenuQuotes(); }
        });
      return;
    }
    const intent = ++selectionIntent;
    void sessions.create().then(id => { if (intent === selectionIntent) return select(id); })
      .catch(error => { if (intent === selectionIntent) report(String(error), true); });
  });
  function openHistory(target: SessionId, fromSharedOffer = false) {
    closeHistoryPanel(true);
    if (workspaceView) {void openWorkspace(target); return;}
    if (!hasNativeBrowser) { void select(target); return; }
    const id = target; const key = liveBrowser?.selectionKey;
    renderHistory();
    if (!key) return;
    void http.openBrowserHistory(id, key, fromSharedOffer).catch(() => {
      if (!browserDisposed && liveBrowser?.selectionKey === key) report(uiText('chat.reopenFailed'), true);
    });
  }
  workspaceMode.addEventListener('click', () => {
    if (workspaceMode.disabled) return;
    void (workspaceView ? leaveWorkspace() : openWorkspace());
  });
  subscriptions.push(sessions.list.subscribe(() => { renderHistory(); renderControls(); }));
  subscriptions.push(connection.generation.subscribe(() => {
    connected = connection.generation.getSnapshot() !== undefined;
    if (!connected) for (const [id, held] of recentReferences) if (id !== editorSessionId) {
      recentReferences.delete(id); held.release();
    }
    renderControls(); scheduleTranscript();
  }));
  window.addEventListener('pagehide', () => {
    disposeViewListeners();
    void http.dispose(); void page.dispose();
  }, { once: true });
  showLoading(uiText('assistant.preparing'));
  await startupStep('STARTUP_SESSION_UNAVAILABLE', () => sessions.refresh());
  archivedSessions = new Set(await startupStep('STARTUP_SESSION_UNAVAILABLE', () => http.archivedSessions()));
  archiveReady = true;
  signal.throwIfAborted();
  if (hasNativeBrowser) {
    await startupStep('STARTUP_SESSION_UNAVAILABLE', async () => { applyBrowserState(await http.browserState(), true); });
    void followBrowser();
    await startupStep('STARTUP_SESSION_UNAVAILABLE', () => firstBinding.promise);
    if (liveBrowser?.canUseCurrentSource && liveBrowser.conversationLifecycleVersion !== 1 && binding) await startupStep('STARTUP_SESSION_UNAVAILABLE', async () => {
      const id = binding!.sessionId;
      const previous = await http.conversationView(signal);
      const confirmed = await confirmWorkspaceView(http, id, previous.stamp);
      if (binding?.sessionId !== id || !sessionReady(binding)) throw Error(uiText('chat.changed'));
      workspaceView = confirmed;
      applyBrowserState(await http.browserState());
    });
  } else {
    const previous = stored('aegis.selected');
    const rows = sessions.list.getSnapshot();
    const selected = previous && rows.byId[previous as SessionId] ? previous as SessionId : rows.ids[0] ?? await startupStep('STARTUP_SESSION_UNAVAILABLE', () => sessions.create());
    signal.throwIfAborted();
    await startupStep('STARTUP_SESSION_UNAVAILABLE', () => select(selected, true));
  }
  signal.throwIfAborted();
  initializing = false;
  refreshWorkspaceView();
  newChat.disabled = false;
  renderHistory();
  renderControls();
  if (binding && binding.sessionId === editorSessionId && !loadingState.classList.contains('failed')) hideLoading(true);
  } catch (error) {
    disposeViewListeners();
    try { await disposePage?.(); } finally { await http.dispose(); }
    throw startupFailure(error);
  } finally {
    signal.removeEventListener('abort', abortStartup);
  }
}

void finishStartup(main).catch(error => {
  viewport.dispose();
  if (pageClosed) return;
  showLoading(formatUiError(startupFailure(error)), true);
});
