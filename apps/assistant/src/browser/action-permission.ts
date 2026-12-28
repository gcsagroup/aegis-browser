import type { BrowserActionResult } from './actions.ts';
import {parseBrowserTabsClosePreview, type BrowserTabsClosePreview} from './tab-commands.ts';

/** Permission belongs to Native, not a model message or a replayed approval. */
export type ActionGrantScope = 'task' | 'session';
export interface ActionPermissionState { readonly allowed: boolean; readonly revision: number; readonly scope: ActionGrantScope | 'none' }
/** Display only. The one-shot submission challenge never enters the UI or model. */
export interface SubmissionApprovalPreview {
  readonly destination: string;
  readonly method: 'GET' | 'POST' | 'ENTER';
  readonly trigger?: 'enter';
  readonly submitterLabel: string;
  readonly fields: readonly { readonly label: string; readonly value: string }[];
}
export interface PreparedSubmission { readonly challenge: string; readonly preview: SubmissionApprovalPreview }
export type SubmissionPreparation = PreparedSubmission | Extract<BrowserActionResult, { status: 'requires-user' }>;
export interface TabClosePreview { readonly title: string; readonly origin: string }
export interface PreparedTabClose { readonly challenge: string; readonly preview: TabClosePreview }
export interface ApprovalPage { readonly tabId: string; readonly documentId: string }
export interface WorkspaceActionPreview { readonly operation: string; readonly detail: string }
export interface ActionApprovalQuestion {
  readonly id: string; readonly sessionId: string; readonly requestId: string;
  readonly submissionPreview?: SubmissionApprovalPreview;
  readonly tabClosePreview?: TabClosePreview;
  readonly tabActivationPreview?: TabClosePreview;
  readonly linkedActionPreview?: TabClosePreview;
  readonly workspaceAction?: WorkspaceActionPreview;
  readonly browserTabsClose?: BrowserTabsClosePreview;
  readonly opensTaskTabs?: true;
  /** The Native-confirmed foreground document presenting this task's approval. */
  readonly approvalPage?: ApprovalPage;
}
export interface ActionApprovalSnapshot { readonly version: number; readonly pending: ActionApprovalQuestion | null }
export type ActionApprovalOutcome = 'allowed-once' | 'rejected' | 'cancelled' | 'unavailable';
/** DSH records the outcome; Native receives the selected duration only after that commit. */
export type ActionApprovalDecision = { readonly outcome: 'allowed-once'; readonly grantScope?: ActionGrantScope }
  | { readonly outcome: Exclude<ActionApprovalOutcome, 'allowed-once'> };

export function parseSubmissionPreview(value: unknown): SubmissionApprovalPreview {
  const row = value as Partial<SubmissionApprovalPreview> | null;
  const bytes = (v: string) => new TextEncoder().encode(v).length;
  const text = (v: unknown, max: number) => typeof v === 'string' && v.length <= max && bytes(v) <= max && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(v);
  if (!row || typeof row !== 'object' || Array.isArray(row)
    || !Object.keys(row).every(key => ['destination', 'method', 'submitterLabel', 'fields', 'trigger'].includes(key))
    || Object.hasOwn(row, 'trigger') && row.trigger !== 'enter'
    || row.method === 'ENTER' && row.trigger !== 'enter'
    || !text(row.destination, 2048) || row.method !== 'GET' && row.method !== 'POST' && row.method !== 'ENTER'
    || !text(row.submitterLabel, 512) || !Array.isArray(row.fields) || row.fields.length > 64)
    throw new Error('提交预览无效；本次不会提交。');
  let destination: URL;
  try { destination = new URL(row.destination!); } catch { throw new Error('提交目标无效；本次不会提交。'); }
  if (!['http:', 'https:'].includes(destination.protocol) || destination.username || destination.password)
    throw new Error('提交目标无效；本次不会提交。');
  let size = 0;
  const fields = row.fields.map(field => {
    if (!field || typeof field !== 'object' || Array.isArray(field) || Object.keys(field).length !== 2
      || !Object.keys(field).every(key => key === 'label' || key === 'value')
      || !text(field.label, 512) || !text(field.value, 4096)) throw new Error('提交字段预览无效；本次不会提交。');
    size += bytes(field.label) + bytes(field.value);
    if (size > 32_768) throw new Error('提交预览过长，请直接在网页中检查并提交。');
    return Object.freeze({ label: field.label, value: field.value });
  });
  return Object.freeze({ destination: row.destination!, method: row.method, submitterLabel: row.submitterLabel!,
    fields: Object.freeze(fields), ...row.trigger ? { trigger: row.trigger } : {} });
}

export function parsePreparedSubmission(value: unknown): PreparedSubmission {
  const row = value as Partial<PreparedSubmission> | null;
  if (!row || typeof row !== 'object' || Array.isArray(row) || Object.keys(row).length !== 2
    || !Object.keys(row).every(key => key === 'challenge' || key === 'preview')
    || typeof row.challenge !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(row.challenge)) throw new Error('提交批准请求无效；本次不会提交。');
  return Object.freeze({ challenge: row.challenge, preview: parseSubmissionPreview(row.preview) });
}

export function parseTabClosePreview(value: unknown): TabClosePreview {
  const row = value as Partial<TabClosePreview> | null;
  if (!row || typeof row !== 'object' || Array.isArray(row) || Object.keys(row).length !== 2
    || typeof row.title !== 'string' || row.title.length > 512
    || typeof row.origin !== 'string' || row.origin.length > 4096) throw new Error('关页预览无效。');
  const url = new URL(row.origin);
  if (!['http:', 'https:'].includes(url.protocol) || url.origin !== row.origin) throw new Error('关页预览的站点无效。');
  return Object.freeze({ title: row.title, origin: row.origin });
}

export function parseWorkspaceActionPreview(value: unknown): WorkspaceActionPreview {
  const row = value as Partial<WorkspaceActionPreview> | null;
  if (!row || typeof row !== 'object' || Array.isArray(row) || Object.keys(row).length !== 2
    || typeof row.operation !== 'string' || !row.operation.trim() || row.operation.length > 48
    || typeof row.detail !== 'string' || new TextEncoder().encode(row.detail).length > 8192)
    throw new Error('独立浏览器的操作预览无效。');
  return Object.freeze({ operation: row.operation, detail: row.detail });
}

export function parseActionPermission(value: unknown): ActionPermissionState {
  const row = value as Partial<ActionPermissionState> | null;
  if (!row || typeof row !== 'object' || Array.isArray(row) || Object.keys(row).length !== 3
    || !Object.keys(row).every(key => ['allowed', 'revision', 'scope'].includes(key))
    || typeof row.allowed !== 'boolean' || !Number.isSafeInteger(row.revision) || row.revision! < 0
    || (row.allowed ? row.scope !== 'task' && row.scope !== 'session' : row.scope !== 'none')) throw new Error('网页操作权限状态无效。');
  return row as ActionPermissionState;
}
export function parseActionApproval(value: unknown): ActionApprovalSnapshot {
  const row = value as Partial<ActionApprovalSnapshot> | null, pending = row?.pending;
  const id = (s: unknown) => typeof s === 'string' && /^[A-Za-z0-9_-]{1,160}$/.test(s);
  const page = pending?.approvalPage;
  if (!row || typeof row !== 'object' || Array.isArray(row) || Object.keys(row).length !== 2
    || !Number.isSafeInteger(row.version) || row.version! < 0
    || pending !== null && (!pending || typeof pending !== 'object' || Array.isArray(pending)
      || Object.keys(pending).some(key => !['id', 'sessionId', 'requestId', 'submissionPreview', 'tabClosePreview', 'tabActivationPreview', 'linkedActionPreview', 'workspaceAction', 'browserTabsClose', 'opensTaskTabs', 'approvalPage'].includes(key))
      || ['submissionPreview', 'tabClosePreview', 'tabActivationPreview', 'linkedActionPreview', 'workspaceAction', 'browserTabsClose', 'opensTaskTabs'].filter(key => Object.hasOwn(pending, key)).length > 1
      || Object.hasOwn(pending, 'opensTaskTabs') && pending.opensTaskTabs !== true
      || Object.hasOwn(pending, 'approvalPage') && (!page || typeof page !== 'object' || Array.isArray(page)
        || Object.keys(page).length !== 2 || !id(page.tabId) || !id(page.documentId)
        || !(pending.submissionPreview || pending.tabClosePreview || pending.tabActivationPreview))
      || !id(pending.id) || !id(pending.sessionId) || !id(pending.requestId))) throw new Error('网页操作确认状态无效。');
  return { version: row.version!, pending: pending === null ? null : Object.freeze({ id: pending!.id, sessionId: pending!.sessionId, requestId: pending!.requestId,
    ...page ? { approvalPage: Object.freeze({ tabId: page.tabId, documentId: page.documentId }) } : {},
    ...pending!.submissionPreview !== undefined ? { submissionPreview: parseSubmissionPreview(pending!.submissionPreview) }
      : pending!.tabClosePreview !== undefined ? { tabClosePreview: parseTabClosePreview(pending!.tabClosePreview) }
      : pending!.tabActivationPreview !== undefined ? { tabActivationPreview: parseTabClosePreview(pending!.tabActivationPreview) }
        : pending!.linkedActionPreview !== undefined ? { linkedActionPreview: parseTabClosePreview(pending!.linkedActionPreview) }
        : pending!.workspaceAction !== undefined ? { workspaceAction: parseWorkspaceActionPreview(pending!.workspaceAction) }
        : pending!.browserTabsClose !== undefined ? {browserTabsClose:parseBrowserTabsClosePreview(pending!.browserTabsClose)}
        : pending!.opensTaskTabs ? { opensTaskTabs: true } : {} }) };
}
