import type {BrowserPageQuery} from './page-read.ts';
import type {BrowserActionQuery, BrowserActionResult} from './actions.ts';

export const NATIVE_WORKSPACE_VERSION = 1;
export const NATIVE_WORKSPACE_ACTIONS_VERSION = 1;
export const NATIVE_WORKSPACE_HOVER_VERSION = 1;
export const NATIVE_WORKSPACE_CLICK_TAB_CREATION_VERSION = 1;
export const NATIVE_WORKSPACE_CONTROL_VERSION = 1;
export const NATIVE_WORKSPACE_DOWNLOADS_VERSION = 1;
export interface WorkspaceControl {readonly version: 1; readonly operation: 'control'; readonly epoch: string; readonly phase: 'assistant' | 'taking' | 'human'}
export function parseWorkspaceControl(value: unknown): WorkspaceControl | undefined {
  if (!object(value) || !exact(value, ['version', 'operation', 'epoch', 'phase']) || value.version !== 1
    || value.operation !== 'control' || !identity(value.epoch) || !['assistant', 'taking', 'human'].includes(String(value.phase))) return;
  return Object.freeze({...value}) as unknown as WorkspaceControl;
}
export type WorkspaceActionQuery = (BrowserActionQuery & {readonly operation: 'observe' | 'click' | 'fill' | 'scroll'})
  | {readonly operation: 'hover'; readonly ref: string; readonly nodeId: number};
export interface WorkspacePage {
  readonly targetId: string;
  readonly targetStamp: string;
  readonly url: string;
  readonly title: string;
  readonly documentId: string | null;
}
/** Frozen Native identity metadata only; it grants no page material or input. */
export type WorkspaceCurrentSource = {readonly status: 'ready'; readonly page: WorkspacePage}
  | {readonly status: 'unavailable'; readonly reason: 'stale-document' | 'scope-mismatch' | 'unsupported-page' | 'page-loading'};
export const NATIVE_WORKSPACE_CURRENT_SOURCE_VERSION = 1 as const;
export interface WorkspaceCurrentSourceSelector {
  readonly sourceId: string;
  readonly sourceStamp: string;
  readonly expectedSelectionStamp: string;
}
export type WorkspaceQuery = {readonly operation: 'list'} | {readonly operation: 'adopt_current'} | {readonly operation: 'open'; readonly url: string}
  | {readonly operation: 'download'; readonly targetId: string; readonly targetStamp: string; readonly url?: string}
  | {readonly operation: 'download_status'; readonly guid: string}
  | {readonly operation: 'navigate'; readonly targetId: string; readonly targetStamp: string; readonly url: string}
  | {readonly operation: 'show'; readonly targetId: string; readonly targetStamp: string}
  | {readonly operation: 'action'; readonly targetId: string; readonly targetStamp: string; readonly query: WorkspaceActionQuery}
  | {readonly operation: 'read'; readonly targetId: string; readonly targetStamp: string; readonly query: BrowserPageQuery};
export interface WorkspaceList {readonly version: 1; readonly operation: 'list'; readonly selectionStamp: string; readonly pages: readonly WorkspacePage[]}
export interface WorkspaceReceipt {
  readonly version: 1;
  readonly operation: 'open' | 'navigate' | 'show';
  readonly selectionStamp: string;
  readonly dispatch: 'dispatched' | 'not-dispatched';
  readonly navigation: {readonly status: 'committed' | 'download' | 'error' | 'unknown' | 'not-requested'; readonly url?: string};
  readonly presentation: {readonly status: 'background' | 'shown' | 'not-shown' | 'unknown'};
  readonly targetId?: string;
  readonly targetStamp?: string;
  readonly createdTabId?: string;
}
export interface WorkspaceReadResult {
  readonly operation: 'read'; readonly sourceId: string; readonly documentId: string;
  readonly url: string; readonly title: string; readonly capturedAt: string;
  readonly view: import('./page-read.ts').BrowserPageView;
}
export interface WorkspaceActionResult {
  readonly operation: 'action'; readonly targetId: string; readonly targetStamp: string;
  readonly actorGeneration: string; readonly documentId: string; readonly action: BrowserActionResult;
  /** Separate current-page fact; a navigation result still describes its old input document. */
  readonly page?: WorkspacePage;
}
export interface WorkspaceAdoption {readonly version: 1; readonly operation: 'adopt_current'; readonly page: WorkspacePage}
/** Native rejected preparation before the Actor; no document/generation is invented. */
export type WorkspaceActionRefusal = {
  readonly version: 1; readonly operation: 'action'; readonly dispatch: 'not-dispatched';
  readonly targetId: string; readonly targetStamp: string;
} & ({readonly failureCode:'stale-document'}
  | {readonly failureCode:'observation-required';readonly documentId:string});
export interface WorkspaceDownloadResult {readonly operation: 'download' | 'download_status'; readonly download: import('./tab-commands.ts').BrowserDownloadReceipt}
export type WorkspaceResult = WorkspaceList | WorkspaceReceipt | WorkspaceReadResult | WorkspaceActionResult | WorkspaceActionRefusal | WorkspaceAdoption | WorkspaceDownloadResult;
const identity = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{1,256}$/.test(value);
const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const exact = (value: Record<string, unknown>, required: readonly string[], optional: readonly string[] = []) =>
  required.every(key => Object.hasOwn(value, key)) && Object.keys(value).every(key => required.includes(key) || optional.includes(key));
export function validWorkspaceCurrentSourceSelector(value: unknown): value is WorkspaceCurrentSourceSelector {
  return object(value) && exact(value, ['sourceId','sourceStamp','expectedSelectionStamp'])
    && identity(value.sourceId) && identity(value.sourceStamp) && identity(value.expectedSelectionStamp);
}
export function parseWorkspaceActionRefusal(value: unknown): WorkspaceActionRefusal | undefined {
  if (!object(value)) return;
  const needsDocument=value.failureCode==='observation-required';
  if (!exact(value, ['version','operation','dispatch','failureCode','targetId','targetStamp',...needsDocument?['documentId']:[]])
    || value.version !== 1 || value.operation !== 'action' || value.dispatch !== 'not-dispatched'
    || !needsDocument&&value.failureCode!=='stale-document' || needsDocument&&!identity(value.documentId)
    || !identity(value.targetId) || !identity(value.targetStamp)) return;
  return Object.freeze({...value}) as unknown as WorkspaceActionRefusal;
}
export function workspaceUrl(value: unknown): value is string {
  if (typeof value !== 'string' || !value || value.length > 4096 || /[\u0000-\u001f\u007f]/.test(value)) return false;
  try {const url = new URL(value); return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password;} catch {return false;}
}
export function validWorkspaceQuery(value: unknown): value is WorkspaceQuery {
  if (!object(value)) return false;
  if (value.operation === 'list' || value.operation === 'adopt_current') return exact(value, ['operation']);
  if (value.operation === 'open') return exact(value, ['operation', 'url']) && workspaceUrl(value.url);
  if (value.operation === 'download_status') return exact(value, ['operation', 'guid']) && identity(value.guid);
  if (!identity(value.targetId) || !identity(value.targetStamp)) return false;
  if (value.operation === 'download') return exact(value, ['operation', 'targetId', 'targetStamp'], ['url'])
    && (value.url === undefined || workspaceUrl(value.url));
  if (value.operation === 'navigate') return exact(value, ['operation', 'targetId', 'targetStamp', 'url']) && workspaceUrl(value.url);
  if (value.operation === 'show') return exact(value, ['operation', 'targetId', 'targetStamp']);
  if (value.operation === 'action') return exact(value, ['operation', 'targetId', 'targetStamp', 'query']) && validWorkspaceActionQuery(value.query);
  if (value.operation !== 'read' || !exact(value, ['operation', 'targetId', 'targetStamp', 'query']) || !object(value.query)) return false;
  const query = value.query;
  return exact(query, ['kind', 'offset'], ['text', 'headingsOnly', 'contentVersion', 'sectionIndex'])
    && ['read', 'find', 'outline'].includes(String(query.kind)) && Number.isSafeInteger(query.offset) && Number(query.offset) >= 0
    && Number(query.offset) <= 4 * 1024 * 1024 && (query.text === undefined || typeof query.text === 'string' && query.text.trim().length > 0 && new TextEncoder().encode(query.text).length <= 200)
    && (query.kind !== 'find' || query.text !== undefined) && (query.headingsOnly === undefined || typeof query.headingsOnly === 'boolean')
    && (query.contentVersion === undefined || identity(query.contentVersion))
    && (query.sectionIndex === undefined || Number.isSafeInteger(query.sectionIndex) && Number(query.sectionIndex) >= 0);
}
export function validWorkspaceActionQuery(value: unknown): value is WorkspaceActionQuery {
  if (!object(value)) return false;
  if (value.operation === 'observe') return exact(value, ['operation']);
  if (typeof value.ref !== 'string' || !value.ref || value.ref.length > 256) return false;
  const node = Number.isSafeInteger(value.nodeId) && Number(value.nodeId) > 0;
  if (value.operation === 'hover') return exact(value, ['operation', 'ref', 'nodeId']) && node;
  if (value.operation === 'click') return exact(value, ['operation', 'ref', 'nodeId'], ['button']) && node
    && (value.button === undefined || value.button === 'left' || value.button === 'right');
  if (value.operation === 'fill') return exact(value, ['operation', 'ref', 'nodeId', 'text']) && node
    && typeof value.text === 'string' && new TextEncoder().encode(value.text).length <= 16_000;
  return value.operation === 'scroll' && exact(value, ['operation', 'ref', 'direction', 'amount'])
    && ['up', 'down', 'left', 'right'].includes(String(value.direction))
    && Number.isSafeInteger(value.amount) && Number(value.amount) > 0 && Number(value.amount) <= 2000;
}
export function parseWorkspacePage(value: unknown): WorkspacePage | undefined {
  if (!object(value) || !exact(value, ['targetId', 'targetStamp', 'url', 'title', 'documentId'])
    || !identity(value.targetId) || !identity(value.targetStamp) || typeof value.url !== 'string' || value.url.length > 4096
    || typeof value.title !== 'string' || value.title.length > 512 || value.documentId !== null && !identity(value.documentId)) return;
  return Object.freeze({targetId: value.targetId, targetStamp: value.targetStamp, url: value.url, title: value.title, documentId: value.documentId});
}
export function parseWorkspaceCurrentSource(value: unknown): WorkspaceCurrentSource | undefined {
  if (!object(value)) return;
  if (value.status === 'ready' && exact(value, ['status', 'page'])) {
    const page = parseWorkspacePage(value.page);
    if (page && page.documentId !== null && workspaceUrl(page.url)) return Object.freeze({status: 'ready', page});
  }
  if (value.status === 'unavailable' && exact(value, ['status', 'reason'])
    && ['stale-document', 'scope-mismatch', 'unsupported-page', 'page-loading'].includes(String(value.reason)))
    return Object.freeze({status: 'unavailable', reason: value.reason as Extract<WorkspaceCurrentSource, {status:'unavailable'}>['reason']});
  return;
}
export function parseWorkspaceAdoption(value: unknown): WorkspaceAdoption | undefined {
  if (!object(value) || !exact(value, ['version','operation','page']) || value.version !== 1 || value.operation !== 'adopt_current') return;
  const page = parseWorkspacePage(value.page);
  return page && workspaceUrl(page.url) ? Object.freeze({version:1,operation:'adopt_current',page}) : undefined;
}
export function parseWorkspaceList(value: unknown): WorkspaceList | undefined {
  if (!object(value) || !exact(value, ['version', 'operation', 'selectionStamp', 'pages']) || value.version !== 1
    || value.operation !== 'list' || !identity(value.selectionStamp) || !Array.isArray(value.pages) || value.pages.length > 10) return;
  const pages: WorkspacePage[] = [], ids = new Set<string>();
  for (const candidate of value.pages) {
    const page = parseWorkspacePage(candidate);
    if (!page || ids.has(page.targetId)) return;
    ids.add(page.targetId); pages.push(page);
  }
  return Object.freeze({version: 1, operation: 'list', selectionStamp: value.selectionStamp, pages: Object.freeze(pages)});
}
export function parseWorkspaceReceipt(value: unknown, operation: WorkspaceReceipt['operation']): WorkspaceReceipt | undefined {
  if (!object(value) || !exact(value, ['version', 'operation', 'selectionStamp', 'dispatch', 'navigation', 'presentation'], ['targetId', 'targetStamp', 'createdTabId'])
    || value.version !== 1 || value.operation !== operation || !identity(value.selectionStamp)
    || !['dispatched', 'not-dispatched'].includes(String(value.dispatch))
    || !object(value.navigation) || !exact(value.navigation, ['status'], ['url'])
    || !['committed', 'download', 'error', 'unknown', 'not-requested'].includes(String(value.navigation.status))
    || value.navigation.url !== undefined && !workspaceUrl(value.navigation.url)
    || ['committed', 'download'].includes(String(value.navigation.status)) !== (value.navigation.url !== undefined)
    || !object(value.presentation) || !exact(value.presentation, ['status'])
    || !['background', 'shown', 'not-shown', 'unknown'].includes(String(value.presentation.status))
    || (value.targetId === undefined) !== (value.targetStamp === undefined)
    || value.targetId !== undefined && (!identity(value.targetId) || !identity(value.targetStamp))
    || value.createdTabId !== undefined && (!identity(value.createdTabId) || value.createdTabId !== value.targetId || operation !== 'open')
    || value.dispatch === 'not-dispatched' && (value.targetId !== undefined || value.createdTabId !== undefined || value.navigation.status !== 'not-requested' || value.presentation.status !== 'not-shown')
    || operation === 'show' && value.navigation.status !== 'not-requested'
    || (['shown', 'background'].includes(String(value.presentation.status)) || ['committed', 'download'].includes(String(value.navigation.status))) && !value.targetId
    || operation === 'open' && (['shown', 'background'].includes(String(value.presentation.status)) || ['committed', 'download'].includes(String(value.navigation.status))) && !value.createdTabId
    || value.navigation.status === 'committed' && (!value.targetId || operation === 'open' && !value.createdTabId)) return;
  return Object.freeze({...value, navigation: Object.freeze({...value.navigation}), presentation: Object.freeze({...value.presentation})}) as unknown as WorkspaceReceipt;
}
