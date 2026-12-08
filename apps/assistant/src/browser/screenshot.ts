import type {BrowserDocument} from './context.ts';
import {parsePixelManifest,type BrowserPixelManifest} from './capture.ts';
import type {BrowserContextPreparation} from '../host/browser-context.ts';

export const NATIVE_SCREENSHOT_VERSION = 1;
export interface BrowserScreenshotRequest extends BrowserContextPreparation {
  readonly sourceId: string;
  readonly documentId: string;
}
export interface BrowserScreenshotManifest extends BrowserPixelManifest<'browser-viewport'> {
  readonly requestId: string;
  readonly revision: number;
  readonly viewport: {readonly widthDip: number;readonly heightDip: number;readonly deviceScaleFactor: number};
}
/** Owns one short-lived Native read lease, until the official tool result is admitted. */
export interface BrowserViewportCapture {
  readonly manifest: BrowserScreenshotManifest;
  readonly data: Uint8Array;
  /** While held, verifies Native pixels and scope; after release, verifies the
   * same document's publication scope without reading the released handle. */
  validate(): Promise<void>;
  release(): Promise<void>;
}
const object=(value:unknown):value is Record<string,unknown>=>value!==null&&typeof value==='object'&&!Array.isArray(value);
export function parseScreenshotManifest(value:unknown,captureId:string,request:BrowserScreenshotRequest,revision:number,document:BrowserDocument):BrowserScreenshotManifest {
  const fail=()=>new Error('网页截图资料无效，请重新观察当前页面。');
  if(!object(value)||Object.keys(value).length!==13||value.requestId!==request.requestId||value.revision!==revision
    ||!object(value.viewport)||Object.keys(value.viewport).length!==3)throw fail();
  const {requestId,revision:grant,viewport,...pixels}=value;
  const base=parsePixelManifest(pixels,captureId,request.sessionId,document,'browser-viewport');
  const {widthDip,heightDip,deviceScaleFactor}=viewport;
  if(!Number.isSafeInteger(widthDip)||Number(widthDip)<1||!Number.isSafeInteger(heightDip)||Number(heightDip)<1
    ||typeof deviceScaleFactor!=='number'||!Number.isFinite(deviceScaleFactor)||deviceScaleFactor<=0||deviceScaleFactor>8
    ||!['http:','https:'].includes(new URL(base.document.url).protocol))throw fail();
  return Object.freeze({...base,requestId:requestId as string,revision:grant as number,
    viewport:Object.freeze({widthDip:Number(widthDip),heightDip:Number(heightDip),deviceScaleFactor})});
}
