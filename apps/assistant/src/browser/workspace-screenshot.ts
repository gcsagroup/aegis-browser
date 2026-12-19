import type {BrowserScope} from './context.ts';
import {parseCaptureDocument,parsePixelManifest,type BrowserPixelManifest} from './capture.ts';
import type {BrowserContextPreparation} from '../host/browser-context.ts';
import {validImageReference} from '../images/references.ts';

export const NATIVE_WORKSPACE_SCREENSHOT_VERSION = 1;
export type WorkspaceScreenshotMethod = 'context/workspace-screenshot-begin' | 'context/workspace-screenshot-status'
  | 'context/workspace-screenshot-read' | 'context/workspace-screenshot-release';
export interface WorkspaceScreenshotRequest extends BrowserContextPreparation {readonly cuSource?:import("./workpage-cu.ts").Source;readonly targetId:string;readonly targetStamp:string}
export interface WorkspaceScreenshotManifest extends BrowserPixelManifest<'workspace-viewport'> {
  readonly requestId:string;readonly targetId:string;readonly targetStamp:string;
  readonly viewport:{readonly widthDip:number;readonly heightDip:number;readonly deviceScaleFactor:number};
}
export interface WorkspaceViewportCapture {
  readonly cuFrame?:import("./workpage-cu.ts").Frame;
  readonly visualHints?:ReturnType<typeof import('./visual-map.ts').align>;
  readonly manifest:WorkspaceScreenshotManifest;readonly data:Uint8Array;
  /** Held captures require ready; released captures require the same Native scope tombstone. */
  validate():Promise<void>;
  release():Promise<void>;
}
export const workspaceScreenshotIdentity=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,256}$/.test(v);
const object=(v:unknown):v is Record<string,unknown>=>v!==null&&typeof v==='object'&&!Array.isArray(v);
export function parseWorkspaceScreenshotManifest(value:unknown,captureId:string,request:WorkspaceScreenshotRequest,scope:BrowserScope):WorkspaceScreenshotManifest {
  const fail=()=>new Error('工作页截图资料无效，请重新核实目标。');
  if(!object(value)||Object.keys(value).length!==14||value.requestId!==request.requestId
    ||value.targetId!==request.targetId||value.targetStamp!==request.targetStamp
    ||!workspaceScreenshotIdentity(value.targetId)||!workspaceScreenshotIdentity(value.targetStamp)
    ||!object(value.viewport)||Object.keys(value.viewport).length!==3)throw fail();
  const document=parseCaptureDocument(value.document,scope);
  if(document.tabId!==request.targetId||!['http:','https:'].includes(new URL(document.url).protocol))throw fail();
  const {requestId,targetId,targetStamp,viewport,...pixels}=value;
  const base=parsePixelManifest(pixels,captureId,request.sessionId,document,'workspace-viewport');
  const {widthDip,heightDip,deviceScaleFactor}=viewport;
  if(!Number.isSafeInteger(widthDip)||Number(widthDip)<1||!Number.isSafeInteger(heightDip)||Number(heightDip)<1
    ||typeof deviceScaleFactor!=='number'||!Number.isFinite(deviceScaleFactor)||deviceScaleFactor<=0||deviceScaleFactor>8)throw fail();
  return Object.freeze({...base,requestId:requestId as string,targetId:targetId as string,targetStamp:targetStamp as string,
    viewport:Object.freeze({widthDip:Number(widthDip),heightDip:Number(heightDip),deviceScaleFactor})});
}

/** Publication metadata is display evidence only; never a page or input grant. */
export function readWorkspaceScreenshotPresentation(value:unknown,content:readonly {type:string;attachment?:unknown}[],meta?:unknown):{targetId:string;targetStamp:string}|undefined {
  if(meta!==undefined&&meta!==null){
    if(!object(meta)||Object.keys(meta).length!==3||meta.kind!=='aegis-workspace-screenshot-result'||meta.version!==1
      ||!object(meta.receipt)||meta.receipt.kind!=='local-observation'||!object(value))return;
    const receipt=meta.receipt,proof=readWorkspaceScreenshotReceipt(receipt,content);
    if(!proof||
      value.operation!==receipt.operation
      ||value.targetId!==receipt.targetId
      ||value.targetStamp!==receipt.targetStamp
      ||value.sourceId!==receipt.sourceId
      ||value.documentId!==receipt.documentId
      ||value.url!==receipt.url
      ||value.capturedAt!==receipt.capturedAt
      ||value.kind!==receipt.kind
      ||!object(value.visualObservation)||Object.keys(value.visualObservation).length!==1
      ||!object(receipt.visualObservation)||value.visualObservation.text!==receipt.visualObservation.text)return;
    return proof;
  }
  return readWorkspaceScreenshotReceipt(value,content);
}

/** Original receipt validation remains strict for metadata and persisted legacy results. */
function readWorkspaceScreenshotReceipt(value:unknown,content:readonly {type:string;attachment?:unknown}[]):{targetId:string;targetStamp:string}|undefined {
  if(!object(value)||value.operation!=='screenshot'||!workspaceScreenshotIdentity(value.targetId)
    ||!workspaceScreenshotIdentity(value.targetStamp)||value.sourceId!==value.targetId||!workspaceScreenshotIdentity(value.documentId)
    ||typeof value.url!=='string'||value.url.length>4096||typeof value.capturedAt!=='string'||!Number.isFinite(Date.parse(value.capturedAt)))return;
  try{const url=new URL(value.url);if(!['http:','https:'].includes(url.protocol)||url.username||url.password)return;}catch{return;}
  if(value.kind==='image'){
    const image=content.find(part=>part.type==='image'&&validImageReference(part.attachment))?.attachment;
    if(!validImageReference(image)||!object(value.image)||value.image.width!==image.width||value.image.height!==image.height)return;
  }else if(value.kind==='local-observation'){
    const v=value.visualObservation;
    if(!object(v)||typeof v.text!=='string'||!v.text.trim()||typeof v.packageId!=='string'||!v.packageId
      ||!Number.isSafeInteger(v.elapsedMs)||Number(v.elapsedMs)<0||typeof v.screenshotAttachmentId!=='string'
      ||!/^sha256:[a-f0-9]{64}$/.test(v.screenshotAttachmentId)||typeof v.captureSha256!=='string'||!/^[a-f0-9]{64}$/.test(v.captureSha256))return;
  }else return;
  return {targetId:value.targetId,targetStamp:value.targetStamp};
}
