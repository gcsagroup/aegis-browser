import { quotedQuestion } from './selection.ts';

export const NATIVE_FORM_ACTION_VERSION = 16;
export const NATIVE_NAVIGATION_ACTION_VERSION = 17;
export const NATIVE_TAB_CREATION_VERSION = 18;
export const NATIVE_TAB_CLOSE_VERSION = 19;
export const NATIVE_TAB_ACTIVATION_VERSION = 20;
export const NATIVE_CREATED_TAB_ACTIVATION_VERSION = 21;
export const NATIVE_CLICK_TAB_CREATION_VERSION = 22;
export const NATIVE_ACTION_HISTORY_VERSION = 23;
export const NATIVE_OFFSCREEN_LINK_HINTS_VERSION = 24;
export const NATIVE_INITIAL_OBSERVATION_RECOVERY_VERSION = 25;
export const NATIVE_ACTION_VERSION = 26;
export const NATIVE_CREATED_TAB_READ_VERSION = 27;
export const NATIVE_CREATED_TAB_READY_READ_VERSION = 28;
export const NATIVE_RETIRED_NAVIGATION_READ_VERSION = 29;
export const NATIVE_UNOCCLUDED_FILL_VERSION = 30;
export const NATIVE_CONTAINER_SCROLL_VERSION = 31;
// CONTENT_ATTRIBUTE_ANCHOR in Chromium's Annotated Page Content protocol.
export const APC_ANCHOR = 22;
/** Classification only; DSH registration and Native still own availability. */
export const BROWSER_ACTION_TOOLS: ReadonlySet<string> = new Set([
  'browser_observe', 'browser_action', 'browser_switch_tab', 'browser_activate_tab', 'browser_select_option', 'browser_set_checked', 'browser_drag_and_drop', 'browser_navigate', 'browser_open_tab', 'browser_close_tab',
  'browser_reload_tab', 'browser_traverse_history', 'browser_press_enter',
]);
export const BROWSER_ACTION_ENDED_REASON = 'aegis-browser-executor-retired';
export const PLAYWRIGHT_WORKSPACE_TOOL_PREFIX = 'mcp__playwright-mcp__';
export const BROWSER_FINAL_TOOL_CALL = 'AEGIS_BROWSER_FINAL_TOOL_CALL';
export interface BrowserActionInterruption { readonly sessionId: string; readonly requestId: string }
/** An explicit product gesture, never inferred from page text or a loaded Skill. */
export const browserActionGesture = (text: string): boolean => /^\s*\/browser-use(?=\s|$)/.test(quotedQuestion(text).question);

export interface BrowserActionQuery {
  readonly operation: 'observe' | 'click' | 'fill' | 'scroll' | 'switch' | 'activate-tab' | 'select' | 'drag' | 'navigate' | 'open-tab' | 'close-tab'
    | 'reload' | 'traverse-history' | 'press-enter';
  readonly url?: string;
  readonly delta?: number;
  readonly ref?: string;
  readonly nodeId?: number;
  readonly toNodeId?: number;
  readonly text?: string;
  readonly value?: string;
  readonly direction?: 'up' | 'down' | 'left' | 'right';
  readonly amount?: number;
  readonly button?: 'left' | 'right';
  /** Host-internal opt-in. Native selects the actual date/range policy. */
  readonly feedback?: 'current-native-value';
}
export interface BrowserActionRequest {
  readonly sessionId: string; readonly requestId: string; readonly sourceId: string;
  readonly documentId: string; readonly query: BrowserActionQuery; readonly signal: AbortSignal;
}
/** Trusted in-process execution controls; never part of a Native request or receipt. */
export interface BrowserExecutionOptions {
  readonly preparationSignal?: AbortSignal;
}
/** Only our exact preparation rejection proves this call never reached dispatch. */
export function browserPreparationCancelled(error: unknown, caller: AbortSignal, options?: BrowserExecutionOptions): boolean {
  return !caller.aborted && options?.preparationSignal?.aborted === true && error === options.preparationSignal.reason;
}
export type BrowserActionPolicyReason = 'submit-control' | 'sensitive-control';
interface BrowserActionResultFields {
  /** Policy selection only, never a current-value or completion proof. */
  readonly feedbackMode?: 'current-native-value';
  readonly sourceId: string; readonly documentId: string; readonly url: string;
  /** Physical creation receipt. Loading and access are checked separately. */
  readonly createdTabId?: string;
  /** Native's requested child URL for an attributed page click. */
  readonly createdTabUrl?: string;
  /** Anchor link_url_complete?: boolean is Native's exact-output URL fact;
   * false/absent is unknown and never grants navigation permission. */
  readonly ref: string | null; readonly nodes: readonly Record<string, unknown>[];
  readonly truncated: boolean; readonly inputStopped: boolean;
  /** APC native coordinates; do not mix with CSS or screenshot pixels. */
  readonly view: { readonly active: boolean;
    readonly offscreenNewTabLinks?: readonly { readonly direction: 'up' | 'down'; readonly text: string }[];
    readonly rootScroller: {
    readonly x: number; readonly y: number; readonly width: number; readonly height: number;
    readonly scrollWidth: number; readonly scrollHeight: number;
  } | null } | null;
}
export type BrowserActionResult = BrowserActionResultFields & (
  | { readonly status: 'observed' | 'applied' | 'not-applied' | 'unknown'; readonly changeKind?: never;
      /** Native enum/structural code only; no page text or raw Actor message. */
      readonly failureCode?: string; readonly policyReason?: never }
  | { readonly status: 'document-changed'; readonly changeKind: 'new-document' | 'same-document';
      readonly failureCode?: never; readonly policyReason?: never; readonly inputStopped: true }
  | { readonly status: 'requires-user'; readonly policyReason: BrowserActionPolicyReason; readonly failureCode?: never; readonly changeKind?: never;
      readonly inputStopped: true; readonly ref: null; readonly nodes: readonly never[]; readonly truncated: false; readonly view: null }
);
const validSelectOptions = (node: Record<string, unknown>): boolean => {
  if (node.select_options === undefined) return node.options_incomplete === undefined;
  if (!Number.isSafeInteger(node.node_id) || Number(node.node_id) <= 0 || ![12, 13].includes(Number(node.form_control_type))
    || typeof node.form_control_type !== 'number' || node.is_sensitive_control === true || !Array.isArray(node.select_options)
    || node.select_options.length > 64 || typeof node.options_incomplete !== 'boolean') return false;
  return node.select_options.every((option: unknown) => {
    if (!option || typeof option !== 'object' || Array.isArray(option)) return false;
    const o = option as Record<string, unknown>;
    return Object.keys(o).every(key => ['value', 'text', 'is_selected', 'is_disabled', 'value_incomplete', 'text_incomplete'].includes(key))
      && ['value', 'text'].every(key => o[key] === undefined || typeof o[key] === 'string' && Buffer.byteLength(o[key]) <= 2048)
      && ['is_selected', 'is_disabled'].every(key => o[key] === undefined || typeof o[key] === 'boolean')
      && ['value', 'text'].every(key => o[`${key}_incomplete`] === undefined || typeof o[`${key}_incomplete`] === 'boolean' && typeof o[key] === 'string');
  });
};
const validRangeConstraints = (node: Record<string, unknown>): boolean => {
  if (node.range_constraints === undefined) return true;
  const range = node.range_constraints as Record<string, unknown> | null;
  return Number.isSafeInteger(node.node_id) && Number(node.node_id) > 0
    && node.form_control_type === 28 && node.is_sensitive_control !== true
    && !!range && typeof range === 'object' && !Array.isArray(range)
    && Object.keys(range).length === 4
    && Object.keys(range).every(key => ['min', 'max', 'step_base', 'step'].includes(key))
    && ['min', 'max', 'step_base'].every(key => typeof range[key] === 'number' && Number.isFinite(range[key]))
    && Number(range.min) <= Number(range.max)
    && (range.step === null || typeof range.step === 'number' && Number.isFinite(range.step) && range.step > 0);
};
const validScrollContainer = (node: Record<string, unknown>, supported: boolean): boolean => {
  if (!Object.hasOwn(node, 'scroll_container')) return true;
  const value = node.scroll_container;
  if (!supported || !Number.isSafeInteger(node.node_id) || Number(node.node_id) <= 0
    || node.in_viewport !== true || node.is_sensitive_control === true || node.is_disabled === true
    || node.form_control_type !== undefined || !value || typeof value !== 'object' || Array.isArray(value)) return false;
  const container = value as Record<string, unknown>;
  return Object.keys(container).length === 8
    && ['x', 'y', 'width', 'height', 'scrollWidth', 'scrollHeight'].every(key => Number.isSafeInteger(container[key]))
    && ['width', 'height', 'scrollWidth', 'scrollHeight'].every(key => Number(container[key]) >= 0)
    && typeof container.userScrollableX === 'boolean' && typeof container.userScrollableY === 'boolean';
};
const validSameOriginUrl = (value: unknown, source: string): boolean => {
  if (typeof value !== 'string' || Buffer.byteLength(value) > 2048) return false;
  const target = URL.parse(value);
  return target !== null && (target.protocol === 'https:' || target.protocol === 'http:')
    && !target.username && !target.password && target.origin === URL.parse(source)?.origin;
};
function isFragmentNavigation(destinationUrl: string | undefined, url: string): boolean {
  if (!destinationUrl || !validSameOriginUrl(destinationUrl, url)) return false;
  const previous = new URL(url);
  const destination = new URL(destinationUrl);
  if (!destination.href.includes('#')) return false;
  previous.hash = '';
  destination.hash = '';
  return previous.href === destination.href;
}
function validCompleteLinkUrl(value: unknown): boolean {
  if (typeof value !== 'string' || !value || value.includes('?') || value.includes('#')) return false;
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password;
  } catch { return false; }
}

export function parseActionResult(value: unknown, request: Omit<BrowserActionRequest, 'query'> & {
  readonly query: BrowserActionQuery | {readonly operation: 'hover'; readonly ref: string; readonly nodeId: number};
}, url: string,
  clickTabCreationSupported = false, offscreenLinkHintsRequested = false, ordinaryClick = false,
  unoccludedFillSupported = false, containerScrollSupported = false): BrowserActionResult {
  const v = value as Partial<BrowserActionResult> | null;
  const view = v?.view, scroller = view?.rootScroller;
  const hasLinkHints = !!view && Object.hasOwn(view, 'offscreenNewTabLinks');
  const hints = view?.offscreenNewTabLinks;
  const validLinkHints = !hasLinkHints || offscreenLinkHintsRequested && request.query.operation === 'observe'
    && v?.status === 'observed' && view?.active === true && !!scroller && Array.isArray(hints)
    && hints.length > 0 && hints.length <= 6 && hints.every(hint => !!hint && typeof hint === 'object'
      && !Array.isArray(hint) && Object.keys(hint).length === 2 && ['up', 'down'].includes(hint.direction)
      && typeof hint.text === 'string' && hint.text.length > 0 && Buffer.byteLength(hint.text) <= 192);
  const validView = view === null || !!view && typeof view === 'object' && !Array.isArray(view)
    && Object.keys(view).length === 2 + Number(hasLinkHints) && typeof view.active === 'boolean' && validLinkHints
    && (scroller === null || !!scroller && typeof scroller === 'object' && !Array.isArray(scroller)
      && Object.keys(scroller).length === 6 && ['x', 'y', 'width', 'height', 'scrollWidth', 'scrollHeight'].every(key =>
        Number.isSafeInteger(scroller[key as keyof typeof scroller]))
      && scroller.width >= 0 && scroller.height >= 0 && scroller.scrollWidth >= 0 && scroller.scrollHeight >= 0);
  const hasFailure = !!v && Object.hasOwn(v, 'failureCode');
  const hasPolicy = !!v && Object.hasOwn(v, 'policyReason');
  const hasChange = !!v && Object.hasOwn(v, 'changeKind');
  const hasFeedback = !!v && Object.hasOwn(v, 'feedbackMode');
  const hasCreatedTab = !!v && Object.hasOwn(v, 'createdTabId');
  const hasCreatedTabUrl = !!v && Object.hasOwn(v, 'createdTabUrl');
  const activates = request.query.operation === 'switch' || request.query.operation === 'activate-tab';
  const createdTabApplied = v?.status === 'applied' && v.inputStopped === true && typeof v.createdTabId === 'string'
    && /^[A-Za-z0-9_-]{1,160}$/.test(v.createdTabId) && v.createdTabId !== request.sourceId;
  const validCreation = request.query.operation === 'open-tab'
    ? !hasCreatedTabUrl && (createdTabApplied || v?.status === 'unknown' && !hasCreatedTab)
    : !hasCreatedTab && !hasCreatedTabUrl || clickTabCreationSupported && request.query.operation === 'click'
      && request.query.button !== 'right' && createdTabApplied && hasCreatedTabUrl && validSameOriginUrl(v?.createdTabUrl, url);
  const validFeedback = !hasFeedback || request.query.operation === 'fill'
    && request.query.feedback === 'current-native-value' && v?.status === 'applied'
    && v.inputStopped === true && v.feedbackMode === 'current-native-value';
  const validChange = v?.status === 'document-changed'
    ? hasChange && ['new-document', 'same-document'].includes(String(v.changeKind)) && v.inputStopped === true
      && !hasFailure && !hasPolicy && !v.truncated
      && (v.changeKind === 'new-document'
        || request.query.operation === 'navigate' && isFragmentNavigation(request.query.url, url)
        || request.query.operation === 'traverse-history' && request.query.delta !== 0
        || ['click', 'fill', 'scroll', 'hover', 'select', 'drag', 'press-enter'].includes(request.query.operation))
    : !hasChange;
  const validPolicy = !hasPolicy || v?.status === 'requires-user'
    && (v.policyReason === 'submit-control' && request.query.operation === 'click'
      || v.policyReason === 'sensitive-control' && ['click', 'fill', 'hover', 'select', 'press-enter'].includes(request.query.operation));
  const validFailure = !hasFailure || typeof v?.failureCode === 'string' && v.failureCode.length <= 96
    && /^(?:k[A-Z][A-Za-z0-9]*|actor-result-count-invalid|actor-result-missing)$/.test(v.failureCode)
    && ['not-applied', 'unknown'].includes(String(v.status));
  const knownNoChange = request.query.operation === 'select'
    ? ['kSelectNoSuchOption', 'kSelectOptionDisabled', 'kObservedTargetElementChanged'].includes(String(v?.failureCode))
    : request.query.operation === 'scroll'
      && ['kScrollOffsetDidNotChange', 'kScrollTargetNotUserScrollable'].includes(String(v?.failureCode)) ||
      ordinaryClick && request.query.operation === 'click' && v?.failureCode === 'kInvalidDomNodeId' ||
      unoccludedFillSupported && request.query.operation === 'fill'
        && ['kTargetNodeInteractionPointObscured', 'kTypeTargetChangedBeforeMouseDown'].includes(String(v?.failureCode));
  if (!v || typeof v !== 'object' || Array.isArray(v) || Object.keys(v).length !== 9 + Number(hasFailure) + Number(hasPolicy) + Number(hasChange) + Number(hasFeedback) + Number(hasCreatedTab) + Number(hasCreatedTabUrl) || !validView || !validFailure || !validPolicy || !validChange || !validFeedback || !validCreation
    || v.sourceId !== request.sourceId || v.documentId !== request.documentId || v.url !== url
    || !['observed', 'applied', 'not-applied', 'unknown', 'document-changed', 'requires-user'].includes(String(v.status))
    || request.query.operation === 'navigate' && v.status !== 'unknown'
       && v.status !== 'document-changed'
    || request.query.operation === 'reload' && v.status !== 'unknown'
       && (v.status !== 'document-changed' || v.changeKind !== 'new-document')
    || request.query.operation === 'traverse-history' && v.status !== 'unknown'
       && (request.query.delta === 0 ? v.status !== 'applied' || !v.inputStopped : v.status !== 'document-changed')
    || request.query.operation === 'close-tab' && v.status !== 'applied' && v.status !== 'unknown'
    || request.query.operation === 'activate-tab' && !['applied', 'document-changed', 'unknown'].includes(String(v.status))
    || !(v.ref === null || typeof v.ref === 'string' && /^[a-f0-9-]{36}$/.test(v.ref))
    || typeof v.truncated !== 'boolean' || typeof v.inputStopped !== 'boolean'
    || !Array.isArray(v.nodes) || v.nodes.length > 512 || Buffer.byteLength(JSON.stringify(v.nodes)) > 150_000
    || v.nodes.some(node => !node || typeof node !== 'object' || Array.isArray(node))
    || v.nodes.some(node => !validSelectOptions(node) || !validRangeConstraints(node))
    || v.nodes.some(node => !validScrollContainer(node, containerScrollSupported && request.query.operation === 'observe' && v.status === 'observed'))
    || v.nodes.some(node => node.link_target_blank !== undefined && (node.link_target_blank !== true
      || node.kind !== APC_ANCHOR || !Number.isSafeInteger(node.node_id) || Number(node.node_id) <= 0
      || node.click_target_node_id !== node.node_id || typeof node.text !== 'string' || !node.text
      || node.is_sensitive_control === true))
    || v.nodes.some(node => node.link_url_complete !== undefined && (typeof node.link_url_complete !== 'boolean'
      || node.kind !== APC_ANCHOR || !Number.isSafeInteger(node.node_id) || Number(node.node_id) <= 0
      || node.click_target_node_id !== node.node_id || typeof node.text !== 'string' || !node.text
      || node.is_sensitive_control === true || node.link_url_complete === true && !validCompleteLinkUrl(node.text)))
    || v.nodes.some(node => node.drag_endpoint_candidate !== undefined && (
      node.drag_endpoint_candidate !== true || !Number.isSafeInteger(node.node_id) || Number(node.node_id) <= 0
      || !Number.isInteger(node.kind) || [0, 1, 3, 20].includes(Number(node.kind))
      || node.in_viewport !== true || node.is_disabled === true || node.is_sensitive_control === true
      || node.form_control_type !== undefined))
    || v.nodes.some(node => ['in_viewport', 'is_checked', 'is_disabled', 'is_sensitive_control', 'has_form_owner'].some(key => node[key] !== undefined && typeof node[key] !== 'boolean'))
    || v.nodes.some(node => node.field_value !== undefined && (typeof node.field_value !== 'string'
      || Buffer.byteLength(node.field_value) > 2048 || !Number.isSafeInteger(node.node_id) || Number(node.node_id) <= 0
      || typeof node.form_control_type !== 'number' || ![1, 3, 5, 8, 9, 10, 11, 15, 23, 28].includes(node.form_control_type) || node.is_sensitive_control === true)
      || node.field_value_incomplete !== undefined && (typeof node.field_value_incomplete !== 'boolean' || node.field_value === undefined))
    || v.status !== 'observed' && (v.ref !== null || v.nodes.length !== 0)
    || v.status === 'requires-user' && (!hasPolicy || hasFailure || !v.inputStopped || v.truncated)
    || v.status === 'not-applied' && (!knownNoChange || !v.inputStopped)
    || activates && v.status === 'applied' && (!view?.active || view.rootScroller !== null || !v.inputStopped)
    || v.status === 'observed' && (request.query.operation !== 'observe' || !v.ref || !v.inputStopped || view === null)
    || view !== null && v.status !== 'observed' && !(activates && v.status === 'applied')) throw new Error('网页操作结果无效。');
  // Drop blank advisory labels without rejecting the otherwise valid viewport.
  if (view && hints?.some(hint => !hint.text.trim())) {
    const { offscreenNewTabLinks, ...viewport } = view;
    const visibleHints = offscreenNewTabLinks!.filter(hint => !!hint.text.trim());
    return { ...v, view: { ...viewport, ...visibleHints.length ? { offscreenNewTabLinks: visibleHints } : {} } } as BrowserActionResult;
  }
  return v as BrowserActionResult;
}
