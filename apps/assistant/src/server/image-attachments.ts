import {validImageReference, sameImageReference} from '../images/references.ts';
export {validImageReference} from '../images/references.ts';
import {toolPublicImages} from '../images/public-images.ts';
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment';
import { IMAGE_INPUT_LIMITS, assistantImageMediaType, type AssistantImageMediaType } from '../images/policy.ts';
import { fileFormat, FILE_LIMITS } from '../files/formats.ts';

export const IMAGE_UPLOAD_PATH = '/bridge/api/session/uploadFileBinary';

/** A view revocation must also wake an upload stalled on its next byte chunk. */
export function imageUploadBody(body: ReadableStream<Uint8Array> | null, signal: AbortSignal, limit = IMAGE_INPUT_LIMITS.maxImageBytes): ReadableStream<Uint8Array> | null {
  if (!body) return null;
  const reader = body.getReader();
  let bytes = 0;
  const abort = () => { void reader.cancel(signal.reason).catch(() => {}); };
  const cleanup = () => signal.removeEventListener('abort', abort);
  signal.addEventListener('abort', abort, { once: true }); if (signal.aborted) abort();
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        signal.throwIfAborted(); const item = await reader.read(); signal.throwIfAborted();
        if (item.done) { cleanup(); controller.close(); } else {
          bytes += item.value.byteLength; if (bytes > limit) throw new Error('Upload exceeds the byte limit');
          controller.enqueue(item.value);
        }
      } catch (error) { cleanup(); controller.error(error); void reader.cancel(error).catch(() => {}); }
    },
    cancel(reason) { cleanup(); return reader.cancel(reason); },
  });
}
const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const exact = (value: unknown, keys: readonly string[], required = keys): value is Record<string, unknown> => object(value)
  && Object.keys(value).every(key => keys.includes(key)) && required.every(key => Object.hasOwn(value, key));
const identifier = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{1,160}$/.test(value);
const positive = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) > 0;

export function imageUploadQuery(url: URL, contentType: string | null): { sessionId: string; mediaType: AssistantImageMediaType } | undefined {
  const keys = [...url.searchParams.keys()];
  const sessionId = url.searchParams.get('sessionId');
  const mediaType = url.searchParams.get('mediaType');
  const name = url.searchParams.get('name');
  if (contentType?.split(';')[0]?.trim().toLowerCase() !== 'application/octet-stream' || !identifier(sessionId) || !assistantImageMediaType(mediaType)
    || new Set(keys).size !== keys.length || keys.some(key => !['sessionId', 'mediaType', 'name'].includes(key))
    || name !== null && (name.length > 160 || /[\u0000-\u001f]/.test(name))) return undefined;
  return { sessionId, mediaType };
}

export function documentUploadQuery(url: URL, contentType: string | null): { sessionId: string } | undefined {
  const keys = [...url.searchParams.keys()], sessionId = url.searchParams.get('sessionId'), name = url.searchParams.get('name');
  if (contentType?.split(';')[0]?.trim().toLowerCase() !== 'application/octet-stream' || !identifier(sessionId)
    || !name || name.length > 160 || /[\\/\u0000-\u001f]/.test(name) || !fileFormat(name)
    || keys.length !== 2 || new Set(keys).size !== 2 || keys.some(key => !['sessionId', 'name'].includes(key))) return;
  return { sessionId };
}

/** Only staged receipts cross the product prompt boundary; never inline bytes or file paths. */
export function assistantPromptContent(value: unknown): { text: string; attachmentCount: number } | undefined {
  if (!Array.isArray(value) || value.length > IMAGE_INPUT_LIMITS.maxImagesPerMessage + FILE_LIMITS.count + 1) return undefined;
  let text = ''; let textCount = 0; let attachmentCount = 0;
  for (const part of value) {
    if (exact(part, ['type', 'text']) && part.type === 'text' && typeof part.text === 'string' && part.text.length <= 64_000) {
      if (++textCount > 1) return undefined;
      text = part.text;
    } else if (exact(part, ['type', 'receiptId']) && part.type === 'file' && identifier(part.receiptId)) {
      if (++attachmentCount > IMAGE_INPUT_LIMITS.maxImagesPerMessage + FILE_LIMITS.count) return undefined;
    } else return undefined;
  }
  return attachmentCount || text.trim() ? { text, attachmentCount } : undefined;
}

/** Only typed image blocks in the exact Session's formal user material establish membership. */
export function imageBelongsToSession(events: readonly unknown[], reference: ImageAttachmentRef): boolean {
  const messageHasImage = (message: unknown) => object(message) && object(message.source) && message.source.kind === 'user'
    && Array.isArray(message.content) && message.content.some(part => object(part) && part.type === 'image'
      && validImageReference(part.attachment) && sameImageReference(part.attachment, reference));
  const calls = new Map<string, string>();
  return events.some(event => {
    if (!object(event) || !object(event.data)) return false;
    if (event.type === 'tool/call' && typeof event.data.name === 'string' && typeof event.data.callId === 'string')
      calls.set(event.data.turn + ':' + event.data.step + ':' + event.data.callId, event.data.name);
    if (event.type === 'tool/result' && object(event.data.message)) {
      const name = calls.get(event.data.turn + ':' + event.data.step + ':' + event.data.message.toolCallId);
      if (name && toolPublicImages(event.data, name).some(image => sameImageReference(image.attachment, reference))) return true;
    }
    if (event.type === 'user/message') return messageHasImage(event.data);
    return event.type === 'agent/inbox/spliced' && Array.isArray(event.data.inserted) && event.data.inserted.some(messageHasImage);
  });
}
