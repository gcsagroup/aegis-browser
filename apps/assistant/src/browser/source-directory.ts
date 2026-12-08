import type {BrowserLinkedSource} from './turn-context.ts';

export const SOURCE_DIRECTORY_VERSION = 1;
export const SOURCE_DIRECTORY_PREVIEW_ITEMS = 10;
export const SOURCE_DIRECTORY_PAGE_ITEMS = 32;
export const SOURCE_DIRECTORY_PAGE_BYTES = 16 * 1024;
// Technical metadata bound, matching catalog aggregation; not a sharing grant.
export const SOURCE_DIRECTORY_MAX_ENTRIES = 4096;

export interface BrowserSourceDirectoryDescriptor {
  readonly version: typeof SOURCE_DIRECTORY_VERSION;
  readonly total: number;
}
export interface BrowserSourceDirectoryPage extends BrowserSourceDirectoryDescriptor {
  readonly items: readonly BrowserLinkedSource[];
  readonly nextCursor: string | null;
}
export interface FrozenSourceDirectory {
  readonly id: string;
  readonly items: readonly BrowserLinkedSource[];
}
const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const exact = (value: Record<string, unknown>, keys: readonly string[]) => Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const bounded = (value: unknown, max: number, empty = false): value is string => typeof value === 'string' && value.length <= max && (empty || !!value.length);
const identity = (value: unknown): value is string => bounded(value, 256) && !/[\u0000-\u001f]/.test(value);
const directoryId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length;
const invalid = () => new Error('网页来源目录已失效或参数无效。');

export function parseSourceDirectoryDescriptor(value: unknown): BrowserSourceDirectoryDescriptor | undefined {
  if (!object(value) || !exact(value, ['version', 'total']) || value.version !== SOURCE_DIRECTORY_VERSION
    || !Number.isSafeInteger(value.total) || Number(value.total) < 0 || Number(value.total) > SOURCE_DIRECTORY_MAX_ENTRIES) return;
  return Object.freeze({version: SOURCE_DIRECTORY_VERSION, total: value.total as number});
}
export function parseSourceDirectoryItem(value: unknown): BrowserLinkedSource | undefined {
  if (!object(value) || !exact(value, ['id', 'documentId', 'url', 'title']) || !identity(value.id) || !identity(value.documentId)
    || !bounded(value.url, 4096) || !bounded(value.title, 512, true)) return;
  try {const url = new URL(value.url); if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return;}
  catch {return;}
  return Object.freeze({id: value.id, documentId: value.documentId, url: value.url, title: value.title});
}
export function parseSourceDirectoryPage(value: unknown): BrowserSourceDirectoryPage | undefined {
  if (!object(value) || !exact(value, ['version', 'total', 'items', 'nextCursor'])) return;
  const descriptor = parseSourceDirectoryDescriptor({version: value.version, total: value.total});
  if (!descriptor || !Array.isArray(value.items) || value.items.length > SOURCE_DIRECTORY_PAGE_ITEMS || value.items.length > descriptor.total
    || descriptor.total > 0 && !value.items.length || descriptor.total === 0 && value.nextCursor !== null
    || value.items.length === descriptor.total && value.nextCursor !== null
    || value.nextCursor !== null && (!bounded(value.nextCursor, 128) || /[\u0000-\u001f]/.test(value.nextCursor))) return;
  const items: BrowserLinkedSource[] = [], ids = new Set<string>();
  for (const raw of value.items) {
    const item = parseSourceDirectoryItem(raw); if (!item || ids.has(item.id)) return;
    ids.add(item.id); items.push(item);
  }
  const page = Object.freeze({...descriptor, items: Object.freeze(items), nextCursor: value.nextCursor as string | null});
  return bytes(page) <= SOURCE_DIRECTORY_PAGE_BYTES ? page : undefined;
}
export function createSourceDirectory(id: string, sources: readonly BrowserLinkedSource[]): FrozenSourceDirectory {
  if (!directoryId.test(id) || sources.length > SOURCE_DIRECTORY_MAX_ENTRIES) throw invalid();
  const items: BrowserLinkedSource[] = [], ids = new Set<string>();
  for (const source of sources) {
    const item = parseSourceDirectoryItem(source); if (!item || ids.has(item.id)) throw invalid();
    ids.add(item.id); items.push(item);
  }
  return Object.freeze({id, items: Object.freeze(items)});
}
/** A position in one immutable metadata set. It is never a Native grant. */
export function sourceDirectoryPage(directory: FrozenSourceDirectory, cursor?: string): BrowserSourceDirectoryPage {
  let offset = 0;
  if (cursor !== undefined) {
    if (!bounded(cursor, 128)) throw invalid();
    const split = cursor.split('.');
    if (split.length !== 2 || split[0] !== directory.id || !/^(0|[1-9][0-9]{0,3})$/.test(split[1]!)) throw invalid();
    offset = Number(split[1]);
    if (offset >= directory.items.length) throw invalid();
  }
  const result = (end: number): BrowserSourceDirectoryPage => ({version: SOURCE_DIRECTORY_VERSION, total: directory.items.length,
    items: directory.items.slice(offset, end), nextCursor: end < directory.items.length ? `${directory.id}.${end}` : null});
  let end = offset;
  while (end < directory.items.length && end - offset < SOURCE_DIRECTORY_PAGE_ITEMS && bytes(result(end + 1)) <= SOURCE_DIRECTORY_PAGE_BYTES) end++;
  if (end === offset && directory.items.length) throw invalid();
  const page = parseSourceDirectoryPage(result(end)); if (!page) throw invalid();
  return page;
}
