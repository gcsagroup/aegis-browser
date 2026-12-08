import type {ImageAttachmentRef} from '@deepseek-ai/dsh-attachment/types';
import {IMAGE_INPUT_LIMITS, assistantImageMediaType} from './policy.ts';

const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const exact = (value: unknown, keys: readonly string[], required = keys): value is Record<string, unknown> => object(value)
  && Object.keys(value).every(key => keys.includes(key)) && required.every(key => Object.hasOwn(value, key));
const positive = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) > 0;

/** A reference is data, never a path or an authorization by itself. */
export function validImageReference(value: unknown): value is ImageAttachmentRef {
  if (!exact(value, ['attachmentId', 'mediaType', 'bytes', 'width', 'height', 'name', 'originalDimensions'], ['attachmentId', 'mediaType', 'bytes', 'width', 'height'])
    || typeof value.attachmentId !== 'string' || !/^sha256:[a-f0-9]{64}$/.test(value.attachmentId) || !assistantImageMediaType(value.mediaType)
    || !positive(value.bytes) || !positive(value.width) || !positive(value.height) || value.width * value.height > IMAGE_INPUT_LIMITS.maxImagePixels
    || value.width > IMAGE_INPUT_LIMITS.maxImageDimension || value.height > IMAGE_INPUT_LIMITS.maxImageDimension
    || value.name !== undefined && (typeof value.name !== 'string' || value.name.length > 512)) return false;
  const original = value.originalDimensions;
  return original === undefined || exact(original, ['width', 'height']) && positive(original.width) && positive(original.height)
    && original.width * original.height <= IMAGE_INPUT_LIMITS.maxImagePixels;
}
export function sameImageReference(a: ImageAttachmentRef, b: ImageAttachmentRef): boolean {
  return a.attachmentId === b.attachmentId && a.mediaType === b.mediaType && a.bytes === b.bytes && a.width === b.width && a.height === b.height
    && a.name === b.name && a.originalDimensions?.width === b.originalDimensions?.width && a.originalDimensions?.height === b.originalDimensions?.height;
}
