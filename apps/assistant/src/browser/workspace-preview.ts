import {parseWorkspaceList, type WorkspaceList} from './workspace.ts';

export const NATIVE_WORKSPACE_PREVIEW_VERSION = 1;
export type WorkspacePreviewQuery = {readonly operation: 'list'}
  | {readonly operation: 'capture' | 'show'; readonly targetId: string; readonly targetStamp: string};
export interface WorkspacePreviewImage {
  readonly version: 1; readonly targetId: string; readonly targetStamp: string;
  readonly width: number; readonly height: number; readonly mimeType: 'image/jpeg'; readonly data: string;
}
export interface WorkspacePreviewShown {readonly targetId: string; readonly targetStamp: string}
export type WorkspacePreviewResult = WorkspaceList | WorkspacePreviewImage | WorkspacePreviewShown;
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const identity = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{1,256}$/.test(v);
const exact = (v: Record<string, unknown>, keys: readonly string[]) => Object.keys(v).length === keys.length && keys.every(key => Object.hasOwn(v, key));
export function validWorkspacePreviewQuery(v: unknown): v is WorkspacePreviewQuery {
  return object(v) && (v.operation === 'list' ? exact(v, ['operation'])
    : ['capture', 'show'].includes(String(v.operation)) && exact(v, ['operation', 'targetId', 'targetStamp'])
      && identity(v.targetId) && identity(v.targetStamp));
}
/** UI-only pixels. No attachment, model input, page grant or persisted state. */
export function parseWorkspacePreview(v: unknown, query: WorkspacePreviewQuery): WorkspacePreviewResult | undefined {
  if (query.operation === 'list') return parseWorkspaceList(v);
  if (!object(v) || v.targetId !== query.targetId || v.targetStamp !== query.targetStamp) return;
  if (query.operation === 'show') return exact(v, ['targetId', 'targetStamp']) ? Object.freeze({targetId: query.targetId, targetStamp: query.targetStamp}) : undefined;
  if (!exact(v, ['version', 'targetId', 'targetStamp', 'width', 'height', 'mimeType', 'data'])
    || v.version !== 1 || v.mimeType !== 'image/jpeg' || !Number.isInteger(v.width) || !Number.isInteger(v.height)
    || Number(v.width) < 1 || Number(v.height) < 1 || Number(v.width) > 512 || Number(v.height) > 512
    || typeof v.data !== 'string' || v.data.length < 8 || v.data.length > 349528
    || v.data.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(v.data)) return;
  let bytes: string;
  try {bytes = atob(v.data);} catch {return;}
  if (bytes.length > 256 * 1024 || bytes.charCodeAt(0) !== 0xff || bytes.charCodeAt(1) !== 0xd8
    || bytes.charCodeAt(bytes.length - 2) !== 0xff || bytes.charCodeAt(bytes.length - 1) !== 0xd9) return;
  return Object.freeze({...v}) as unknown as WorkspacePreviewImage;
}
