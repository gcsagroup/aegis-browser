/** Public browser-operation evidence. No Native token, document/read grant or CU result. */
export interface BrowserNavigationReceipt {
  readonly kind: 'aegis-browser-navigation';
  readonly operation: 'navigate' | 'activate';
  /** The tab frozen when this user request was admitted. */
  readonly sourceId: string;
  /** The actual Native target, if one was known. */
  readonly targetId?: string;
  readonly createdTabId?: string;
  readonly dispatch: 'not-dispatched' | 'dispatched' | 'unknown';
  readonly navigation: {
    /** download means navigation was handed to DownloadManager, not completed. */
    readonly status: 'committed' | 'download' | 'error' | 'unknown' | 'not-requested';
    /** Safe display only; query, fragment and URL credentials are omitted. */
    readonly displayUrl?: string;
  };
  readonly presentation: {readonly status: 'shown' | 'not-shown' | 'unknown'};
}

const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const exact = (value: Record<string, unknown>, required: readonly string[], optional: readonly string[] = []) =>
  required.every(key => Object.hasOwn(value, key)) && Object.keys(value).every(key => required.includes(key) || optional.includes(key));
export const browserNavigationIdentity = (value: unknown): value is string => typeof value === 'string'
  && value.length > 0 && value.length <= 256 && !/[\u0000-\u001f\u007f]/.test(value);

/** Strip private navigation parameters without creating a usable navigation URL. */
export function browserNavigationDisplayUrl(value: string): string | undefined {
  if (value.length > 4096) return;
  try {
    const url = new URL(value); if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
    url.username = ''; url.password = ''; url.search = ''; url.hash = ''; return url.href;
  } catch { return; }
}

/** Strict browser-safe reader shared by Host result projection and Client evidence. */
export function readBrowserNavigationReceipt(value: unknown): BrowserNavigationReceipt | undefined {
  if (!object(value) || !exact(value, ['kind', 'operation', 'sourceId', 'dispatch', 'navigation', 'presentation'], ['targetId', 'createdTabId'])
    || value.kind !== 'aegis-browser-navigation' || !['navigate', 'activate'].includes(String(value.operation))
    || !browserNavigationIdentity(value.sourceId) || value.targetId !== undefined && !browserNavigationIdentity(value.targetId)
    || value.createdTabId !== undefined && !browserNavigationIdentity(value.createdTabId)
    || !['not-dispatched', 'dispatched', 'unknown'].includes(String(value.dispatch))
    || !object(value.navigation) || !exact(value.navigation, ['status'], ['displayUrl'])
    || !['committed', 'download', 'error', 'unknown', 'not-requested'].includes(String(value.navigation.status))
    || !object(value.presentation) || !exact(value.presentation, ['status'])
    || !['shown', 'not-shown', 'unknown'].includes(String(value.presentation.status))) return;
  const display = value.navigation.displayUrl;
  if (display !== undefined) {
    if (typeof display !== 'string' || display.length > 4096) return;
    try {const url = new URL(display); if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) return;}
    catch { return; }
  }
  if (value.operation === 'activate' && (value.navigation.status !== 'not-requested' || display !== undefined)
    || value.navigation.status === 'download' && (value.operation !== 'navigate' || value.dispatch !== 'dispatched' || !value.targetId)
    || value.navigation.status === 'committed' && (value.operation !== 'navigate' || value.dispatch !== 'dispatched' || !value.targetId || display === undefined)
    || value.presentation.status === 'shown' && (value.dispatch !== 'dispatched' || !value.targetId)
    || value.createdTabId !== undefined && (value.operation !== 'navigate' || value.dispatch !== 'dispatched'
      || value.createdTabId !== value.targetId || value.createdTabId === value.sourceId)) return;
  return Object.freeze({kind: 'aegis-browser-navigation', operation: value.operation as BrowserNavigationReceipt['operation'],
    sourceId: value.sourceId, ...value.targetId !== undefined ? {targetId: value.targetId as string} : {},
    ...value.createdTabId !== undefined ? {createdTabId: value.createdTabId as string} : {},
    dispatch: value.dispatch as BrowserNavigationReceipt['dispatch'],
    navigation: Object.freeze({status: value.navigation.status as BrowserNavigationReceipt['navigation']['status'],
      ...display !== undefined ? {displayUrl: display as string} : {}}),
    presentation: Object.freeze({status: value.presentation.status as BrowserNavigationReceipt['presentation']['status']})});
}
