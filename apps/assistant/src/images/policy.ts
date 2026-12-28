/** Product admission budget shared by UI and Host; normalized image bytes remain DSH-owned. */
export const IMAGE_INPUT_LIMITS = Object.freeze({
  maxImageBytes: 5 * 1024 * 1024,
  maxImagesPerMessage: 32,
  maxImagesPerBatch: 10,
  maxCaptureOperations: 64,
  maxDraftPixels: 64_000_000,
  maxMessageImageBytes: 12 * 1024 * 1024,
  maxImagePixels: 16_000_000,
  maxImageDimension: 8192,
  mediaTypes: ['image/png', 'image/jpeg', 'image/webp'] as const,
});
export type AssistantImageMediaType = typeof IMAGE_INPUT_LIMITS.mediaTypes[number];
export const assistantImageMediaType = (value: unknown): value is AssistantImageMediaType =>
  typeof value === 'string' && (IMAGE_INPUT_LIMITS.mediaTypes as readonly string[]).includes(value);
