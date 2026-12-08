import { IMAGE_INPUT_LIMITS } from './images/policy.ts';
import { FILE_LIMITS } from './files/formats.ts';

/** Local editor state only. No attachment bytes, paths, page data or authority. */
export interface TextDraftFields {
  readonly revision: string;
  readonly text: string;
  readonly imageIds: readonly string[];
  readonly documentIds: readonly string[];
  readonly hasSelections: boolean;
}
export interface TextDraftSnapshot extends TextDraftFields {
  readonly version: string;
  readonly updatedAt: number;
}
export interface TextDraftWrite extends TextDraftFields {
  readonly sessionId: string;
  readonly version: string;
}
export interface TextDraftAccept {
  readonly sessionId: string;
  readonly version: string;
  readonly revision: string;
}
export type TextDraftErrorCode = 'DRAFT_CONFLICT' | 'DRAFT_LIMIT' | 'DRAFT_STORAGE';
export const TEXT_DRAFT_LIMITS = Object.freeze({ characters: 64000, drafts: 128, bytes: 2 * 1024 * 1024, emptyRecords: 512 });
export const textDraftUuid = (value: unknown): value is string => typeof value === 'string'
  && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
const ids = (value: unknown, maximum: number): value is readonly string[] => Array.isArray(value) && value.length <= maximum
  && value.every(textDraftUuid) && new Set(value.map(id => id.toLowerCase())).size === value.length;
export function textDraftFields(value: unknown): value is TextDraftFields {
  if (!value || typeof value !== 'object') return false;
  const row = value as Partial<TextDraftFields>;
  return (row.revision === '' || textDraftUuid(row.revision)) && typeof row.text === 'string' && row.text.length <= TEXT_DRAFT_LIMITS.characters
    && ids(row.imageIds, IMAGE_INPUT_LIMITS.maxImagesPerMessage) && ids(row.documentIds, FILE_LIMITS.count)
    && typeof row.hasSelections === 'boolean';
}
export function textDraftSnapshot(value: unknown): value is TextDraftSnapshot {
  if (!textDraftFields(value)) return false;
  const row = value as TextDraftSnapshot;
  return textDraftUuid(row.version) && Number.isSafeInteger(row.updatedAt) && row.updatedAt >= 0;
}
