import {BROWSER_ACTION_TOOLS} from './actions.ts';
import type {BrowserActionResult} from './actions.ts';

/** Canonical text shared by tool execution and its display-only evidence reader. */
export function browserFillText(args: Record<string, unknown>): string | undefined {
  if (args.operation !== 'fill' || args.fill !== undefined && (typeof args.fill !== 'string'
    || args.text !== undefined && args.text !== args.fill)) return;
  const text = args.text ?? args.fill;
  if (args.lines !== undefined) {
    if (text !== undefined || !Array.isArray(args.lines) || !args.lines.length || args.lines.length > 4001
      || args.lines.some(line => typeof line !== 'string')) return;
    const joined = args.lines.join('\n');
    return joined.length <= 4000 ? joined : undefined;
  }
  return typeof text === 'string' && text.length <= 4000 ? text : undefined;
}

export type FillVerification = {readonly node_id: number; readonly status: 'unavailable'}
  | {readonly node_id: number; readonly status: 'matched' | 'mismatched'; readonly actualValue: string};

/** A read-back at this instant, never an input retry or proof of saving/submission. */
export function verifyFilledText(before: {sourceId: string; documentId: string; url: string; nodeId: number; controlType?: number},
  expected: string, observed?: Pick<BrowserActionResult, 'sourceId' | 'documentId' | 'url' | 'status' | 'inputStopped' | 'nodes'>): FillVerification {
  const unavailable = {node_id: before.nodeId, status: 'unavailable'} as const;
  if (!observed || observed.status !== 'observed' || !observed.inputStopped
    || observed.sourceId !== before.sourceId || observed.documentId !== before.documentId || observed.url !== before.url) return unavailable;
  const matches = observed.nodes.filter(node => node.node_id === before.nodeId);
  const node = matches.length === 1 ? matches[0] : undefined;
  if (!node || before.controlType === undefined || node.form_control_type !== before.controlType || node.is_sensitive_control === true
    || node.field_value_incomplete === true || typeof node.field_value !== 'string' || node.field_value.length > 4000) return unavailable;
  return {node_id: before.nodeId, status: node.field_value === expected ? 'matched' : 'mismatched', actualValue: node.field_value};
}

/** Only the paired formal tool call's actual requested text can validate success. */
export function readFillVerification(value: Record<string, unknown>, args: Record<string, unknown>): 'matched' | 'mismatched' | undefined {
  const expected = browserFillText(args), proof = value.fillVerification;
  if (expected === undefined || !identity(args.source_id) || value.status !== 'applied' || value.inputStopped !== true || value.sourceId !== args.source_id
    || typeof value.documentId !== 'string' || !value.documentId || typeof value.url !== 'string'
    || !Number.isSafeInteger(args.node_id) || Number(args.node_id) < 1
    || !proof || typeof proof !== 'object' || Array.isArray(proof)) return;
  const p = proof as Record<string, unknown>;
  if (Object.keys(p).length !== 3 || !Object.keys(p).every(key => ['node_id', 'status', 'actualValue'].includes(key))
    || p.node_id !== args.node_id || typeof p.actualValue !== 'string' || p.actualValue.length > 4000) return;
  if (p.status === 'matched' && p.actualValue === expected) return 'matched';
  if (p.status === 'mismatched' && p.actualValue !== expected) return 'mismatched';
}

/** Display-only shape. Host parseActionResult owns the actual request/document anchor. */
function settledDocumentChange(value: Record<string, unknown>, args: Record<string, unknown>): boolean {
  return identity(args.source_id) && value.sourceId === args.source_id && identity(value.documentId) && destination(value.url) !== undefined
    && value.status === 'document-changed' && (value.changeKind === 'same-document' || value.changeKind === 'new-document')
    && value.inputStopped === true && value.truncated === false
    && Array.isArray(value.nodes) && value.nodes.length === 0 && value.view === null
    && (!Object.hasOwn(value, 'ref') || value.ref === null)
    && ['failureCode', 'policyReason', 'operationOutcome', 'submissionDispatch', 'submissionResult',
      'approvalOutcome', 'createdTabId', 'createdTabUrl'].every(key => !Object.hasOwn(value, key));
}

/** A settled ordinary click's page effect, never proof of submission or task completion. */
export function readClickDocumentChange(value: Record<string, unknown>, args: Record<string, unknown>): boolean {
  return args.operation === 'click' && (args.button === undefined || args.button === 'left')
    && Number.isSafeInteger(args.node_id) && Number(args.node_id) > 0 && settledDocumentChange(value, args);
}

/** Old-source URL is not the destination; delta=0 is a no-op, not a page change. */
export function readHistoryDocumentChange(value: Record<string, unknown>, args: Record<string, unknown>, operation: 'reload' | 'traverse-history'): boolean {
  return settledDocumentChange(value, args) && (operation === 'reload' ? value.changeKind === 'new-document'
    : Number.isInteger(args.delta) && Number(args.delta) !== 0 && Number(args.delta) >= -2147483648 && Number(args.delta) <= 2147483647);
}

/** Display association only. These names never grant permission or dispatch work. */
export const NATIVE_ACTION_APPROVAL_POLICY = Object.freeze({
  control: 'aegis.browser-control',
  linkedControl: 'aegis.browser-linked-control',
  closeTab: 'aegis.browser-close-tab',
  closeTabs:'aegis.browser-close-tabs',
  submit: 'aegis.browser-submit',
});
const policies: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  // A Host-owned search continuation may observe/open/read its same-origin page.
  [NATIVE_ACTION_APPROVAL_POLICY.control, new Set([...BROWSER_ACTION_TOOLS, 'web_search'])],
  [NATIVE_ACTION_APPROVAL_POLICY.linkedControl, new Set(['browser_observe', 'browser_action'])],
  [NATIVE_ACTION_APPROVAL_POLICY.closeTab, new Set(['browser_close_tab'])],
  [NATIVE_ACTION_APPROVAL_POLICY.closeTabs,new Set(['browser_close_tabs', 'browser_workspace_close'])],
  [NATIVE_ACTION_APPROVAL_POLICY.submit, new Set(['browser_action', 'browser_press_enter', 'browser_workspace_action'])],
]);
export function toolApprovalMatchesCall(policy: string, tool: string): boolean {
  const known = policies.get(policy);
  return known ? known.has(tool) : !policy.startsWith('aegis.browser-') && policy === tool;
}

export interface TaskTabReuseReceipt {readonly status: 'existing-task-tab'; readonly createdTabId: string; readonly url: string}
const identity = (value: unknown): value is string => typeof value === 'string' && value.length > 0
  && value.length <= 256 && !/[\u0000-\u001f\u007f]/.test(value);
function destination(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 2048) return;
  try {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password
      || new TextEncoder().encode(url.href).byteLength > 2048) return;
    return url.href;
  } catch {return;}
}
function reuseReceipt(value: unknown): TaskTabReuseReceipt | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const row = value as Record<string, unknown>;
  if (Object.keys(row).length !== 3 || !Object.keys(row).every(key => ['status', 'createdTabId', 'url'].includes(key))
    || row.status !== 'existing-task-tab' || !identity(row.createdTabId) || typeof row.url !== 'string' || destination(row.url) !== row.url) return;
  return {status: 'existing-task-tab', createdTabId: row.createdTabId, url: row.url};
}
/** The Host already proved this existing tab belongs to the current task/read. */
export function taskTabReuseReceipt(createdTabId: string, url: string): TaskTabReuseReceipt {
  const receipt = reuseReceipt({status: 'existing-task-tab', createdTabId, url});
  if (!receipt) throw new Error('Invalid task-tab reuse receipt');
  return receipt;
}
/** Known reuse is not a new creation, foreground presentation or input-stop ACK. */
export function readTaskTabReuseReceipt(value: unknown, sourceId: unknown, requestedURL: unknown): TaskTabReuseReceipt | undefined {
  const receipt = reuseReceipt(value);
  return receipt && identity(sourceId) && receipt.createdTabId !== sourceId
    && destination(requestedURL) === receipt.url ? receipt : undefined;
}
