import type { Context } from '@deepseek-ai/cordis';
import type { FileAttachmentRef } from '@deepseek-ai/dsh-attachment';
import { FILE_LIMITS } from './formats.ts';

/** Read only a previously authorized CAS reference; never accepts a host path. */
export async function attachmentBytes(ctx: Context, file: FileAttachmentRef, signal: AbortSignal): Promise<Uint8Array> {
  if (file.bytes > FILE_LIMITS.bytes) throw new Error('文件超过20 MiB，请拆分后上传。');
  const chunks: Uint8Array[] = []; let length = 0;
  for await (const chunk of ctx.attachments.readFileStream(file, signal)) {
    length += chunk.byteLength;
    if (length > FILE_LIMITS.bytes) throw new Error('文件过大。');
    chunks.push(chunk);
  }
  signal.throwIfAborted();
  return Buffer.concat(chunks);
}
