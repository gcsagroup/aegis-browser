import type {ImageAttachmentRef} from '@deepseek-ai/dsh-attachment/types';
import {normalizeBrowserLink} from '../browser/links.ts';
import {validImageReference} from './references.ts';

export const PUBLIC_IMAGES_KIND = 'aegis-public-images.v1';
export const PUBLIC_IMAGES_LIMIT = 3;
export interface PublicImage {attachment: ImageAttachmentRef; sourceUrl: string; title: string}
export interface PublicImagesReceipt {kind: typeof PUBLIC_IMAGES_KIND; provider: 'exa' | 'exa-mcp' | 'firecrawl'; retrievedAt: string; images: PublicImage[]; skipped: number}
export interface TurnImage extends PublicImage {callId: string; step: number}
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const exact = (value: Record<string, unknown>, keys: readonly string[]) => Object.keys(value).every(key => keys.includes(key));

/** Host-published metadata names verified attachments; no model-authored URL is display authority. */
export function readPublicImages(value: unknown): PublicImagesReceipt | undefined {
  if (!object(value) || !exact(value, ['kind', 'provider', 'retrievedAt', 'images', 'skipped']) || value.kind !== PUBLIC_IMAGES_KIND
    || value.provider !== 'exa' && value.provider !== 'exa-mcp' && value.provider !== 'firecrawl'
    || typeof value.retrievedAt !== 'string' || value.retrievedAt.length > 40 || !Number.isFinite(Date.parse(value.retrievedAt))
    || !Array.isArray(value.images) || value.images.length > PUBLIC_IMAGES_LIMIT
    || !Number.isSafeInteger(value.skipped) || Number(value.skipped) < 0 || Number(value.skipped) > 10) return;
  const images: PublicImage[] = [];
  for (const raw of value.images) {
    if (!object(raw) || !exact(raw, ['attachment', 'sourceUrl', 'title']) || !validImageReference(raw.attachment)
      || typeof raw.title !== 'string' || raw.title.length > 512 || /[\x00-\x1f]/.test(raw.title)) return;
    const sourceUrl = normalizeBrowserLink(raw.sourceUrl); if (!sourceUrl) return;
    images.push({attachment: raw.attachment, sourceUrl, title: raw.title});
  }
  return {kind: PUBLIC_IMAGES_KIND, provider: value.provider, retrievedAt: value.retrievedAt, images, skipped: Number(value.skipped)};
}
export function toolPublicImages(data: unknown, toolName: string): PublicImage[] {
  if (toolName !== 'find_images' || !object(data) || !object(data.message) || data.message.isError
    || !Array.isArray(data.message.content)) return [];
  const receipt = readPublicImages(data.meta); if (!receipt) return [];
  return receipt.images;
}
