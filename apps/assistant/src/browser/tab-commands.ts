import {browserNavigationIdentity as identity} from './navigation.ts';

/** Metadata is not a page-read or CU grant. Native rechecks each target. */
export interface BrowserTabCandidate {
  readonly sourceId: string; readonly title: string; readonly displayUrl: string;
  readonly active:boolean;
  readonly closeCandidate: boolean;
}
export interface BrowserTabsClosePreview { readonly tabs: readonly {readonly title: string; readonly origin: string}[] }
export interface PreparedBrowserTabsClose {
  readonly challenge: string;
  readonly targets: readonly {readonly sourceId: string; readonly stamp: string}[];
  readonly preview: BrowserTabsClosePreview;
}
export interface BrowserTabsCloseReceipt {
  readonly kind: 'aegis-browser-tabs'; readonly operation: 'close';
  readonly results: readonly {readonly sourceId: string; readonly status: 'closed' | 'close-requested' | 'not-closed' | 'unknown'}[];
}
export interface BrowserDownloadStarted {
  readonly kind: 'aegis-browser-download'; readonly sourceId: string;
  readonly status: 'in-progress' | 'complete' | 'cancelled' | 'interrupted' | 'requires-user';
  readonly guid: string; readonly fileName: string; readonly mimeType: string;
  readonly receivedBytes: number; readonly totalBytes: number;
}
export type BrowserDownloadReceipt=BrowserDownloadStarted|{readonly kind:'aegis-browser-download';readonly sourceId:string;readonly status:'not-started';readonly interruptCode:number};
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const exact = (v: Record<string,unknown>, keys: string[]) => Object.keys(v).length === keys.length && keys.every(k=>Object.hasOwn(v,k));
const text = (v: unknown, max: number): v is string => typeof v === 'string' && v.length<=max && !/[\u0000-\u001f\u007f]/.test(v);
export function parseBrowserTabsClosePreview(value: unknown): BrowserTabsClosePreview {
  if(!object(value)||!exact(value,['tabs'])||!Array.isArray(value.tabs)||!value.tabs.length||value.tabs.length>10)throw Error('关页列表无效。');
  const tabs=value.tabs.map(row=>{
    if(!object(row)||!exact(row,['title','origin'])||!text(row.title,512)||!text(row.origin,4096))throw Error('关页目标无效。');
    const url=new URL(row.origin);if(!['http:','https:'].includes(url.protocol)||url.origin!==row.origin)throw Error('关页站点无效。');
    return Object.freeze({title:row.title,origin:row.origin});
  });
  return Object.freeze({tabs:Object.freeze(tabs)});
}
export function parsePreparedBrowserTabsClose(value: unknown): PreparedBrowserTabsClose {
  if(!object(value)||!exact(value,['challenge','targets','preview'])||typeof value.challenge!=='string'
    ||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value.challenge)||!Array.isArray(value.targets)
    ||!value.targets.length||value.targets.length>10)throw Error('关页准备回执无效。');
  const ids=new Set<string>(),targets=value.targets.map(row=>{
    if(!object(row)||!exact(row,['sourceId','stamp'])||!identity(row.sourceId)||!identity(row.stamp)||ids.has(row.sourceId))throw Error('关页目标无效。');
    ids.add(row.sourceId);return Object.freeze({sourceId:row.sourceId,stamp:row.stamp});
  });
  const preview=parseBrowserTabsClosePreview(value.preview);if(preview.tabs.length!==targets.length)throw Error('关页列表不一致。');
  return Object.freeze({challenge:value.challenge,targets:Object.freeze(targets),preview});
}
export function parseBrowserTabsCloseReceipt(value: unknown, expected: readonly string[]): BrowserTabsCloseReceipt {
  if(!object(value)||!exact(value,['kind','operation','results'])||value.kind!=='aegis-browser-tabs'||value.operation!=='close'
    ||!Array.isArray(value.results)||value.results.length!==expected.length)throw Error('关页执行回执无效。');
  const results=value.results.map((row,i)=>{
    if(!object(row)||!exact(row,['sourceId','status'])||row.sourceId!==expected[i]
      ||!['closed','close-requested','not-closed','unknown'].includes(String(row.status)))throw Error('关页结果无效。');
    return Object.freeze({sourceId:expected[i]!,status:row.status as BrowserTabsCloseReceipt['results'][number]['status']});
  });
  return Object.freeze({kind:'aegis-browser-tabs',operation:'close',results:Object.freeze(results)});
}
export function parseBrowserDownloadReceipt(value: unknown, sourceId?: string): BrowserDownloadReceipt {
  if(object(value)&&exact(value,['kind','sourceId','status','interruptCode'])&&value.kind==='aegis-browser-download'
    &&identity(value.sourceId)&&(sourceId===undefined||value.sourceId===sourceId)&&value.status==='not-started'&&Number.isSafeInteger(value.interruptCode))
    return Object.freeze({kind:'aegis-browser-download',sourceId:value.sourceId,status:'not-started',interruptCode:Number(value.interruptCode)});
  if(!object(value)||!exact(value,['kind','sourceId','status','guid','fileName','mimeType','receivedBytes','totalBytes'])
    ||value.kind!=='aegis-browser-download'||!identity(value.sourceId)||sourceId!==undefined&&value.sourceId!==sourceId
    ||!['in-progress','complete','cancelled','interrupted','requires-user'].includes(String(value.status))||!identity(value.guid)
    ||!text(value.fileName,512)||/[\\/]/.test(value.fileName)||!text(value.mimeType,256)
    ||!Number.isSafeInteger(value.receivedBytes)||Number(value.receivedBytes)<0||!Number.isSafeInteger(value.totalBytes)||Number(value.totalBytes)<0)
    throw Error('下载回执无效。');
  return Object.freeze(value) as unknown as BrowserDownloadReceipt;
}
