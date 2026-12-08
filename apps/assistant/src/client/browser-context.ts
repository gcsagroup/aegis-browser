import { BROWSER_CAPTURE_RECEIPT, BROWSER_EVIDENCE_PROJECTION, BROWSER_TURN_SCHEMA, BROWSER_TURN_SECTION } from '../browser/turn-context.ts';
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
    || typeof value.title !== 'string' || value.title.length > 512 || typeof value.url !== 'string' || value.url.length > 4096) throw new Error('网页身份无效。');
  const url = new URL(value.url);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('网页身份无效。');
  return { profileId: value.profileId as string, windowId: value.windowId as string, tabId: value.tabId as string,
    documentId: value.documentId as string, title: value.title, url: value.url };
}

/** This is product selection, not Client projection state or a model claim. */
export function parseBrowserSurfaceState(input: unknown): BrowserSurfaceState {
  if (!object(input)) throw new Error('标签页会话状态无效。');
  const compact = input.browserStateFormat === COMPACT_BROWSER_STATE_FORMAT;
  const directory = input.sharedDirectoryVersion === 1 && input.sharedDirectoryLimit === MAX_SHARED_DIRECTORY_TABS;
  if (input.browserStateFormat !== undefined && !compact
    || (compact ? Object.hasOwn(input, 'sharedTabs') : !Array.isArray(input.sharedTabs)))
    throw new Error('标签页会话状态格式无效。');
  if ((input.sharedDirectoryVersion !== undefined || input.sharedDirectoryLimit !== undefined)
    && (!directory || input.conversationLifecycleVersion !== 1)) throw new Error('共享目录能力无效。');
  const memberLimit = directory ? MAX_SHARED_DIRECTORY_TABS : MAX_SHARED_TABS;
  if (!object(input) || !Number.isSafeInteger(input.version) || Number(input.version) < 0
    || !['readable', 'not-shared', 'unsupported'].includes(String(input.status)) || typeof input.enabled !== 'boolean'
    || !(input.sessionId === null || identity(input.sessionId)) || !(input.activeTabId === null || identity(input.activeTabId))
    || !(input.selectionKey === null || identity(input.selectionKey)) || !Array.isArray(input.tabs)
    || input.tabs.length > 16384 || !compact && (input.sharedTabs as unknown[]).length > memberLimit) throw new Error('标签页会话状态无效。');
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
    || input.canCaptureRegion !== undefined && typeof input.canCaptureRegion !== 'boolean') throw new Error('标签页会话状态无效。');
  if (input.canCaptureMultipleRegions !== undefined && typeof input.canCaptureMultipleRegions !== 'boolean') throw new Error('截图模式状态无效。');
  if (input.pendingSelectionIds !== undefined && (!Array.isArray(input.pendingSelectionIds) || input.pendingSelectionIds.length > 16
    || !input.pendingSelectionIds.every(identity) || new Set(input.pendingSelectionIds).size !== input.pendingSelectionIds.length)) throw new Error('引用请求无效。');
  const tabView = (value: unknown): BrowserSurfaceState['tabs'][number] => {
    if (!object(value) || !identity(value.tabId) || typeof value.title !== 'string' || value.title.length > 512
      || typeof value.url !== 'string' || value.url.length > 4096 || typeof value.shared !== 'boolean') throw new Error('标签页资料状态无效。');
    const document = pageDocument(value.document);
    const captureDocument = value.captureDocument === undefined ? undefined : parseCaptureDocument(value.captureDocument);
    if (document && document.tabId !== value.tabId) throw new Error('标签页文档不匹配。');
    if (captureDocument && captureDocument.tabId !== value.tabId) throw new Error('截图文档不匹配。');
    return { tabId: value.tabId, title: value.title, url: value.url, shared: value.shared, document,
      ...faviconDataUrl(value.faviconDataUrl) ? { faviconDataUrl: value.faviconDataUrl as string } : {}, ...captureDocument ? { captureDocument } : {} };
  };
  const materialView = input.materialView === undefined ? undefined : parseConversationView(input.materialView);
  if (input.materialView !== undefined && !materialView) throw new Error('资料所属对话无效。');
  if (input.conversationLifecycleVersion === 1 && (!materialView || input.canUseWorkspace !== true
    || input.canUseCurrentSource !== true)) throw new Error('窗口对话状态无效。');
  const tabs = input.tabs.map(tabView);
  const sharedTabs = compact ? tabs.filter(tab => tab.shared) : (input.sharedTabs as unknown[]).map(tabView);
  const byId = new Map(tabs.map(tab => [tab.tabId, tab]));
  if (sharedTabs.length > memberLimit || byId.size !== tabs.length || new Set(sharedTabs.map(tab => tab.tabId)).size !== sharedTabs.length
    || sharedTabs.some(tab => !tab.shared || !byId.get(tab.tabId)?.shared)
    || tabs.filter(tab => tab.shared).length !== sharedTabs.length) throw new Error('共享集合无效。');
  const active = input.activeTabId === null ? undefined : byId.get(input.activeTabId);
  if (input.activeTabId !== null && active === undefined) throw new Error('活动标签不在当前窗口。');
  const document = pageDocument(input.document);
  const captureDocument = input.captureDocument == null ? null : parseCaptureDocument(input.captureDocument);
  if (document && document.tabId !== input.activeTabId) throw new Error('活动文档不匹配。');
  if (captureDocument && (captureDocument.tabId !== input.activeTabId || !active?.captureDocument
    || JSON.stringify(captureDocument) !== JSON.stringify(active.captureDocument))) throw new Error('截图页面不匹配。');
  if (input.canCaptureRegion === true && captureDocument === null) throw new Error('截图页面尚未就绪。');
  if (active && active.shared !== input.enabled) throw new Error('活动页共享状态不匹配。');
  if (input.sharedConversationOffer !== undefined && (!document || input.sessionId === null))
    throw new Error('共享对话状态无效。');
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
  const invalid = { label: '网页资料记录无法识别', details: '', invalid: true as const };
  if (!object(section) || typeof section.text !== 'string' || section.text.length > 262_144) return invalid;
  let payload: unknown;
  try { payload = JSON.parse(section.text); } catch { return invalid; }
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
    return {label: '本轮未提供网页正文', details: ''};
  }
  if (payload.status === 'unavailable' && payload.sources.length === 0 && payload.capabilities.webpage === false) {
    if (payload.preparationError === 'scope-changed') return { label: '共享范围或页面已变化', details: '', unavailable: true,
      scopeNote: '发送后共享范围或页面发生变化，本轮未读取新的网页正文。问题仍会处理；需要当前页面时，请确认共享后重新发送。' };
    return payload.preparationError ? { label: '本轮网页资料提取失败', details: '', unavailable: true,
      scopeNote: '本轮未取得网页正文，不能据此判断页面内容。仍可继续普通聊天。' }
      : { label: '网页尚未连接', details: '' };
  }
  if (payload.status === 'not-shared' && payload.sources.length === 0 && payload.capabilities.webpage === true) {
    if (object(payload.messagePage) && payload.messagePage.shared === true && payload.messagePage.readable === false
      && payload.inputScope === undefined) return { label: '未能读取网页', details: '', unavailable: true };
    return { label: '本轮未提供网页正文', details: '' };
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
    details.push(`${page.title || page.url}${page.truncated ? '（节选）' : ''}\n${page.url}`);
    pages.push({ sourceId: page.id, documentId: page.documentId, title: page.title, url: page.url, capturedAt: page.capturedAt, truncated: page.truncated,
      hasText: !!page.text.trim(), snippet: pageSnippet(typeof page.preview === 'string' ? page.preview : page.text) });
  }
  const outsideMessagePage = object(payload.messagePage) && (payload.messagePage.shared === false || payload.messagePage.readable === false);
  const outsideReason = object(payload.messagePage) && payload.messagePage.shared === false ? '未共享' : '本轮未取得可读正文';
  return { label: `已提供 ${payload.sources.length} 个网页${truncated ? '（含节选）' : ''}${outsideMessagePage ? '（不含发问时页面）' : ''}`, pages,
    ...outsideMessagePage ? { scopeNote: `发问时所在页面${outsideReason}，本轮只参考下列其他已共享网页。` } : {},
    details: `${outsideMessagePage ? `发问时所在页面${outsideReason}，本轮只参考下列其他已共享网页。\n\n` : ''}${details.join('\n\n')}` };
}
