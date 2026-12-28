import {uiText} from '../ui-locale.ts';
import { BROWSER_CAPTURE_RECEIPT, BROWSER_EVIDENCE_PROJECTION, BROWSER_TURN_SCHEMA, BROWSER_TURN_SECTION } from '../browser/turn-context.ts';
import {decodeBrowserModelContext} from '../browser/model-context.ts';
import type { BrowserDocument } from '../browser/context.ts';
import { parseCaptureDocument } from '../browser/capture.ts';
import { faviconDataUrl } from '../browser/favicon.ts';
import {parseConversationView} from '../browser/conversation-view.ts';
import {parseSourceDirectoryDescriptor} from '../browser/source-directory.ts';
import {MAX_SHARED_DIRECTORY_TABS, MAX_SHARED_TABS} from '../browser/context.ts';
import {COMPACT_BROWSER_STATE_FORMAT} from '../browser/surface-state-wire.ts';

type Dict = Record<string, unknown>;
const object = (value: unknown): value is Dict => value !== null && typeof value === 'object' && !Array.isArray(value);

// The pinned public message-source map omits the loop's runtime-context
// augmentation, so validate its wire producer instead of importing private types.
export const isRuntimeContextSource = (source: unknown): boolean => object(source) && source.kind === 'runtime-context';

export type BrowserSurfaceState = import('../browser/session-contract.ts').NativeSurfaceState;

const identity = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{1,256}$/.test(value);
function pageDocument(value: unknown): BrowserDocument | null {
  if (value === null) return null;
  if (!object(value) || !['profileId', 'windowId', 'tabId', 'documentId'].every(key => identity(value[key]))
    || typeof value.title !== 'string' || value.title.length > 512 || typeof value.url !== 'string' || value.url.length > 4096) throw new Error(uiText('browser.invalidPage'));
  const url = new URL(value.url);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error(uiText('browser.invalidPage'));
  return { profileId: value.profileId as string, windowId: value.windowId as string, tabId: value.tabId as string,
    documentId: value.documentId as string, title: value.title, url: value.url };
}

/** This is product selection, not Client projection state or a model claim. */
export function parseBrowserSurfaceState(input: unknown): BrowserSurfaceState {
  if (!object(input)) throw new Error(uiText('tab.invalidSession'));
  const compact = input.browserStateFormat === COMPACT_BROWSER_STATE_FORMAT;
  const directory = input.sharedDirectoryVersion === 1 && input.sharedDirectoryLimit === MAX_SHARED_DIRECTORY_TABS;
  if (input.browserStateFormat !== undefined && !compact
    || (compact ? Object.hasOwn(input, 'sharedTabs') : !Array.isArray(input.sharedTabs)))
    throw new Error(uiText('tab.sessionFormat'));
  if ((input.sharedDirectoryVersion !== undefined || input.sharedDirectoryLimit !== undefined)
    && (!directory || input.conversationLifecycleVersion !== 1)) throw new Error(uiText('sharing.invalidDirectory'));
  const memberLimit = directory ? MAX_SHARED_DIRECTORY_TABS : MAX_SHARED_TABS;
  if (!object(input) || !Number.isSafeInteger(input.version) || Number(input.version) < 0
    || !['readable', 'not-shared', 'unsupported'].includes(String(input.status)) || typeof input.enabled !== 'boolean'
    || !(input.sessionId === null || identity(input.sessionId)) || !(input.activeTabId === null || identity(input.activeTabId))
    || !(input.selectionKey === null || identity(input.selectionKey)) || !Array.isArray(input.tabs)
    || input.tabs.length > 16384 || !compact && (input.sharedTabs as unknown[]).length > memberLimit) throw new Error(uiText('tab.invalidSession'));
  if ((input.sessionId === null) !== (input.selectionKey === null)
    || input.conversationLifecycleVersion !== undefined && input.conversationLifecycleVersion !== 1
    || input.sharedConversationOffer !== undefined &&
      (!identity(input.sharedConversationOffer) || input.sharedConversationOffer === input.sessionId)
    || input.canCaptureSelection !== undefined && typeof input.canCaptureSelection !== 'boolean'
    || input.canReadLinkedSources !== undefined && typeof input.canReadLinkedSources !== 'boolean'
    || input.canUseWorkspace !== undefined && typeof input.canUseWorkspace !== 'boolean'
    || input.canUseCurrentSource !== undefined && typeof input.canUseCurrentSource !== 'boolean'
    || input.currentSourceKey !== undefined && input.currentSourceKey !== null && !identity(input.currentSourceKey)
    || input.canPreviewWorkspace !== undefined && typeof input.canPreviewWorkspace !== 'boolean'
    || input.canCaptureRegion !== undefined && typeof input.canCaptureRegion !== 'boolean') throw new Error(uiText('tab.invalidSession'));
  if (input.canCaptureMultipleRegions !== undefined && typeof input.canCaptureMultipleRegions !== 'boolean') throw new Error(uiText('capture.invalidMode'));
  if (input.pendingSelectionIds !== undefined && (!Array.isArray(input.pendingSelectionIds) || input.pendingSelectionIds.length > 16
    || !input.pendingSelectionIds.every(identity) || new Set(input.pendingSelectionIds).size !== input.pendingSelectionIds.length)) throw new Error(uiText('quote.invalidRequest'));
  const tabView = (value: unknown): BrowserSurfaceState['tabs'][number] => {
    if (!object(value) || !identity(value.tabId) || typeof value.title !== 'string' || value.title.length > 512
      || typeof value.url !== 'string' || value.url.length > 4096 || typeof value.shared !== 'boolean') throw new Error(uiText('tab.invalidSource'));
    const document = pageDocument(value.document);
    const captureDocument = value.captureDocument === undefined ? undefined : parseCaptureDocument(value.captureDocument);
    if (document && document.tabId !== value.tabId) throw new Error(uiText('tab.documentMismatch'));
    if (captureDocument && captureDocument.tabId !== value.tabId) throw new Error(uiText('capture.documentMismatch'));
    return { tabId: value.tabId, title: value.title, url: value.url, shared: value.shared, document,
      ...faviconDataUrl(value.faviconDataUrl) ? { faviconDataUrl: value.faviconDataUrl as string } : {}, ...captureDocument ? { captureDocument } : {} };
  };
  const materialView = input.materialView === undefined ? undefined : parseConversationView(input.materialView);
  if (input.materialView !== undefined && !materialView) throw new Error(uiText('sources.invalidChat'));
  if (input.conversationLifecycleVersion === 1 && (!materialView || input.canUseWorkspace !== true
    || input.canUseCurrentSource !== true)) throw new Error(uiText('chat.invalidWindow'));
  const tabs = input.tabs.map(tabView);
  const sharedTabs = compact ? tabs.filter(tab => tab.shared) : (input.sharedTabs as unknown[]).map(tabView);
  const byId = new Map(tabs.map(tab => [tab.tabId, tab]));
  if (sharedTabs.length > memberLimit || byId.size !== tabs.length || new Set(sharedTabs.map(tab => tab.tabId)).size !== sharedTabs.length
    || sharedTabs.some(tab => !tab.shared || !byId.get(tab.tabId)?.shared)
    || tabs.filter(tab => tab.shared).length !== sharedTabs.length) throw new Error(uiText('sharing.invalidSet'));
  const active = input.activeTabId === null ? undefined : byId.get(input.activeTabId);
  if (input.activeTabId !== null && active === undefined) throw new Error(uiText('tab.differentWindow'));
  const document = pageDocument(input.document);
  const captureDocument = input.captureDocument == null ? null : parseCaptureDocument(input.captureDocument);
  if (document && document.tabId !== input.activeTabId) throw new Error(uiText('tab.activeDocumentMismatch'));
  if (captureDocument && (captureDocument.tabId !== input.activeTabId || !active?.captureDocument
    || JSON.stringify(captureDocument) !== JSON.stringify(active.captureDocument))) throw new Error(uiText('capture.pageMismatch'));
  if (input.canCaptureRegion === true && captureDocument === null) throw new Error(uiText('capture.pageNotReady'));
  if (active && active.shared !== input.enabled) throw new Error(uiText('sharing.activePageMismatch'));
  if (input.sharedConversationOffer !== undefined && (!document || input.sessionId === null))
    throw new Error(uiText('sharing.invalidChat'));
  return { version: Number(input.version), ...directory ? {sharedDirectoryVersion: 1 as const, sharedDirectoryLimit: MAX_SHARED_DIRECTORY_TABS as 32} : {},
    ...materialView ? {materialView} : {}, ...input.sharedConversationOffer ? { sharedConversationOffer: input.sharedConversationOffer as string } : {},
    ...input.conversationLifecycleVersion === 1 ? {conversationLifecycleVersion:1 as const} : {},
    ...input.canUseWorkspace === true ? {canUseWorkspace: true} : {},
    ...input.canUseCurrentSource === true ? {canUseCurrentSource: true} : {},
    ...input.currentSourceKey !== undefined ? {currentSourceKey: input.currentSourceKey as string | null} : {},
    ...input.canPreviewWorkspace === true ? {canPreviewWorkspace: true} : {},
    ...input.canReadLinkedSources === true ? { canReadLinkedSources: true } : {},
    pendingSelectionIds: (input.pendingSelectionIds ?? []) as readonly string[], canCaptureSelection: input.canCaptureSelection === true,
    canCaptureRegion: input.canCaptureRegion === true, captureDocument, selectionKey: input.selectionKey as string | null, activeTabId: input.activeTabId as string | null,
    canCaptureMultipleRegions: input.canCaptureMultipleRegions === true,
    sessionId: input.sessionId as string | null, status: input.status as BrowserSurfaceState['status'], enabled: input.enabled,
    document, tabs, sharedTabs: tabs.filter(tab => tab.shared) };
}

/** Private-use icon glyphs require the source site's font and carry no readable
 * excerpt in the assistant. The canonical page text and journal stay intact. */
export const pageSnippet = (text: string): string => Array.from(text.replace(/[\p{Co}\uFFFC]/gu, '').trim().replace(/\s+/g, ' ')).slice(0, 240).join('');

/** Presentation of a producer-attributed official event, never of model/user prose. */
export interface BrowserContextNotice {
  label: string;
  details: string;
  invalid?: true;
  unavailable?: true;
  scopeNote?: string;
  pages?: readonly { sourceId?: string; documentId?: string; title: string; url: string; capturedAt: string; truncated: boolean; snippet: string; hasText?: boolean }[];
}
export function browserContextNotice(source: unknown): BrowserContextNotice | undefined {
  if (!object(source)) return;
  const receipt = source.kind === 'user' && object(source.aegisBrowserReceipt)
    && source.aegisBrowserReceipt.schema === BROWSER_CAPTURE_RECEIPT ? source.aegisBrowserReceipt.snapshot : undefined;
  if (receipt === undefined && (!isRuntimeContextSource(source) || source.form !== 'snapshot' || !Array.isArray(source.sections))) return;
  const section = receipt === undefined ? (source.sections as unknown[]).find(value => object(value) && value.name === BROWSER_TURN_SECTION)
    : { text: JSON.stringify(receipt) };
  if (section === undefined) return;
  const invalid = { label: uiText('evidence.invalid'), details: '', invalid: true as const };
  if (!object(section) || typeof section.text !== 'string' || section.text.length > 262_144) return invalid;
  let payload: unknown;
  try { payload = decodeBrowserModelContext(JSON.parse(section.text)); } catch { return invalid; }
  // Model projection may omit duplicated text; the full capture receipt on the
  // same turn's original user source supplies human history, not evidence claims.
  if (receipt === undefined && object(payload) && payload.evidenceProjection === BROWSER_EVIDENCE_PROJECTION) return;
  if (!object(payload) || payload.schema !== BROWSER_TURN_SCHEMA || !Array.isArray(payload.sources)
    || !object(payload.capabilities) || typeof payload.capabilities.webpage !== 'boolean') return invalid;
  if (payload.sourceDirectory !== undefined && !parseSourceDirectoryDescriptor(payload.sourceDirectory)) return invalid;
  if (payload.preparationError !== undefined && (payload.preparationError !== 'unsupported-page' && payload.preparationError !== 'scope-changed' && payload.preparationError !== 'read-interrupted' || payload.status !== 'unavailable'
    || payload.sources.length || payload.messagePage !== undefined || payload.inputScope !== undefined)) return invalid;
  if (payload.preparationError === 'read-interrupted' || payload.observationSources !== undefined) {
    const ids = new Set<string>();
    if (payload.preparationError !== 'read-interrupted' || payload.capabilities.webpage !== false || payload.linkedSources !== undefined
      || !Array.isArray(payload.observationSources) || !payload.observationSources.length || payload.observationSources.length > 10
      || !payload.observationSources.every(reference => {
        if (!object(reference) || Object.keys(reference).length !== 4
          || ![reference.id, reference.documentId].every(value => typeof value === 'string' && value.length > 0 && value.length <= 256 && !/[\u0000-\u001f]/.test(value))
          || typeof reference.title !== 'string' || reference.title.length > 512 || typeof reference.url !== 'string' || reference.url.length > 4096
          || ids.has(reference.id as string)) return false;
        try {const url = new URL(reference.url);if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return false;}
        catch {return false;}
        ids.add(reference.id as string);return true;
      })) return invalid;
    return {label: uiText('evidence.noBody'), details: ''};
  }
  if (payload.status === 'unavailable' && payload.sources.length === 0 && payload.capabilities.webpage === false) {
    if (payload.preparationError === 'scope-changed') return { label: uiText('sharing.changed'), details: '', unavailable: true,
      scopeNote: uiText('sharing.changedAfterSend') };
    return payload.preparationError ? { label: uiText('evidence.extractionFailed'), details: '', unavailable: true,
      scopeNote: uiText('evidence.missingHint') }
      : { label: uiText('sources.disconnected'), details: '' };
  }
  if (payload.status === 'not-shared' && payload.sources.length === 0 && payload.capabilities.webpage === true) {
    if (object(payload.messagePage) && payload.messagePage.shared === true && payload.messagePage.readable === false
      && payload.inputScope === undefined) return { label: uiText('sources.readFailed'), details: '', unavailable: true };
    return { label: uiText('evidence.noBody'), details: '' };
  }
  if (payload.status !== 'ready' || payload.capabilities.webpage !== true
    || payload.sources.length === 0 || payload.sources.length > 10) return invalid;
  const details: string[] = [];
  const pages: NonNullable<BrowserContextNotice['pages']>[number][] = [];
  let truncated = false;
  let characters = 0;
  for (const page of payload.sources) {
    if (!object(page) || typeof page.id !== 'string' || !page.id || page.id.length > 256
      || typeof page.documentId !== 'string' || !page.documentId || page.documentId.length > 256
      || typeof page.title !== 'string' || page.title.length > 4096
      || typeof page.url !== 'string' || page.url.length > 8192
      || typeof page.capturedAt !== 'string' || !Number.isFinite(Date.parse(page.capturedAt))
      || typeof page.text !== 'string' || typeof page.truncated !== 'boolean'
      || page.preview !== undefined && (typeof page.preview !== 'string' || page.preview.length > 1200 || !page.text.includes(page.preview))) return invalid;
    try {
      const url = new URL(page.url);
      if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return invalid;
    } catch { return invalid; }
    characters += page.text.length;
    if (characters > 12_000) return invalid;
    truncated ||= page.truncated;
    details.push(`${page.title || page.url}${page.truncated ? uiText('sources.excerptSuffix') : ''}\n${page.url}`);
    pages.push({ sourceId: page.id, documentId: page.documentId, title: page.title, url: page.url, capturedAt: page.capturedAt, truncated: page.truncated,
      hasText: !!page.text.trim(), snippet: pageSnippet(typeof page.preview === 'string' ? page.preview : page.text) });
  }
  const outsideMessagePage = object(payload.messagePage) && (payload.messagePage.shared === false || payload.messagePage.readable === false);
  const outsideReason = object(payload.messagePage) && payload.messagePage.shared === false ? uiText('page.notShared') : uiText('sources.noText');
  const label = uiText('sources.pageCount', {0: payload.sources.length})
    + (truncated ? uiText('sources.hasExcerpts') : '') + (outsideMessagePage ? uiText('sources.currentExcluded') : '');
  const scopeNote = outsideMessagePage ? uiText('sources.othersOnly', {0: outsideReason}) : '';
  return { label, pages, ...(scopeNote ? {scopeNote} : {}),
    details: [scopeNote, ...details].filter(Boolean).join('\n\n') };
}
