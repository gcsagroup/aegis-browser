import type { BrowserDocument, BrowserScope } from './context.ts';
import { IMAGE_INPUT_LIMITS } from '../images/policy.ts';

/** Pixel capture identity is independent of permission to extract HTTP page text. */
export interface BrowserCaptureDocument extends BrowserDocument {}
export interface BrowserPixelManifest<Source extends 'browser-region' | 'browser-viewport' | 'workspace-viewport'> {
  readonly captureId: string;
  readonly sessionId: string;
  readonly document: BrowserCaptureDocument;
  readonly capturedAt: string;
  readonly mimeType: 'image/png';
  readonly width: number;
  readonly height: number;
  readonly byteLength: number;
  readonly sha256: string;
  readonly source: Source;
}
export type BrowserCaptureManifest = BrowserPixelManifest<'browser-region'>;
export interface BrowserRegionCapture { readonly manifest: BrowserCaptureManifest; readonly data: Uint8Array }
const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const identity = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{1,256}$/.test(value);
export function parseCaptureDocument(value: unknown, scope?: BrowserScope): BrowserCaptureDocument {
  if (!object(value) || Object.keys(value).length !== 6
    || !['profileId', 'windowId', 'tabId', 'documentId'].every(key => identity(value[key]))
    || typeof value.url !== 'string' || value.url.length > 4096 || typeof value.title !== 'string' || value.title.length > 512
    || scope && (value.profileId !== scope.profileId || value.windowId !== scope.windowId)) throw new Error('截图页面身份无效。');
  const url = new URL(value.url);
  const internal = url.protocol === 'chrome:' && ['newtab', 'new-tab-page'].includes(url.hostname) && url.pathname === '/'
    || url.protocol === 'about:' && url.pathname === 'blank';
  if ((!['http:', 'https:'].includes(url.protocol) && !internal) || url.username || url.password) throw new Error('当前页面不支持框选截图。');
  return Object.freeze({ ...value }) as unknown as BrowserCaptureDocument;
}
/** Validate trusted native output against the document frozen before opening the region selector. */
export function parsePixelManifest<Source extends 'browser-region' | 'browser-viewport' | 'workspace-viewport'>(value: unknown, captureId: string, sessionId: string, expected: BrowserCaptureDocument, source: Source): BrowserPixelManifest<Source> {
  const fail = () => new Error('截图资料不完整，请重新框选。');
  if (!object(value) || Object.keys(value).length !== 10 || value.captureId !== captureId || !identity(value.captureId)
    || value.sessionId !== sessionId || !object(value.document) || Object.keys(value.document).length !== 6
    || !['profileId', 'windowId', 'tabId', 'documentId'].every(key => identity(value.document && (value.document as Record<string, unknown>)[key]))
    || typeof value.document.url !== 'string' || value.document.url.length > 4096
    || typeof value.document.title !== 'string' || value.document.title.length > 512
    || ['profileId', 'windowId', 'tabId', 'documentId', 'url'].some(key => value.document && (value.document as Record<string, unknown>)[key] !== expected[key as keyof BrowserDocument])
    || value.source !== source || value.mimeType !== 'image/png'
    || typeof value.capturedAt !== 'string' || value.capturedAt.length > 64 || !Number.isFinite(Date.parse(value.capturedAt))
    || typeof value.sha256 !== 'string' || !/^[a-fA-F0-9]{64}$/.test(value.sha256)
    || !Number.isSafeInteger(value.width) || Number(value.width) < 1 || Number(value.width) > IMAGE_INPUT_LIMITS.maxImageDimension
    || !Number.isSafeInteger(value.height) || Number(value.height) < 1 || Number(value.height) > IMAGE_INPUT_LIMITS.maxImageDimension
    || Number(value.width) * Number(value.height) > IMAGE_INPUT_LIMITS.maxImagePixels
    || !Number.isSafeInteger(value.byteLength) || Number(value.byteLength) < 24 || Number(value.byteLength) > IMAGE_INPUT_LIMITS.maxImageBytes) throw fail();
  const document = parseCaptureDocument(value.document, expected);
  return Object.freeze({ captureId, sessionId, document,
    capturedAt: value.capturedAt, mimeType: 'image/png', width: Number(value.width), height: Number(value.height),
    byteLength: Number(value.byteLength), sha256: value.sha256.toLowerCase(), source });
}
/** User-driven region captures retain their separate identity and admission. */
export function parseCaptureManifest(value: unknown, captureId: string, sessionId: string, expected: BrowserCaptureDocument): BrowserCaptureManifest {
  return parsePixelManifest(value, captureId, sessionId, expected, 'browser-region');
}
