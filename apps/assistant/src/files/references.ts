import type { FileAttachmentRef } from '@deepseek-ai/dsh-attachment/types';
import type { SessionEvent } from '@deepseek-ai/dsh-session/types';
import { fileFormat, type FileFormat } from './formats.ts';

export interface DeliveredFile { file: FileAttachmentRef; warnings: string[] }
export interface GeneratedFile extends DeliveredFile { format: FileFormat }
/** An immutable reading identity, deliberately not a URI or host path. */
export const fileHandle = (file: FileAttachmentRef) => `attachment_${file.attachmentId.slice(7)}_${encodeURIComponent(file.name)}`;
export function fileReference(value: unknown): FileAttachmentRef | undefined {
  if (!value || typeof value !== 'object') return;
  const v = value as Record<string, unknown>;
  if (typeof v.attachmentId !== 'string' || !/^sha256:[a-f0-9]{64}$/.test(v.attachmentId) || typeof v.name !== 'string'
    || v.name !== v.name.toWellFormed() || v.name.length > 512 || /[\\/\u0000-\u001f]/.test(v.name) || !Number.isSafeInteger(v.bytes) || Number(v.bytes) < 0) return;
  return { attachmentId: v.attachmentId as FileAttachmentRef['attachmentId'], name: v.name, bytes: Number(v.bytes) };
}
export function generatedFile(value: unknown): GeneratedFile | undefined {
  if (!value || typeof value !== 'object') return;
  const v = value as Record<string, unknown>, file = fileReference(v.file);
  if (v.kind !== 'aegis-generated-file.v1' || !file || v.format !== fileFormat(file.name) || !Array.isArray(v.warnings)
    || v.warnings.some(item => typeof item !== 'string' || item.length > 240)) return;
  return { file, format: v.format as FileFormat, warnings: v.warnings as string[] };
}
/** Rich FileBlocks are official durable material; text resembling a file is not. */
export function toolResultFiles(data: Extract<SessionEvent, { type: 'tool/result' }>['data'], toolName: string): DeliveredFile[] {
  if (data.message.isError) return [];
  const files = new Map<string, DeliveredFile>();
  const generated = toolName === 'create_file' ? generatedFile(data.meta) : undefined;
  if (generated) files.set(`${generated.file.attachmentId}/${generated.file.name}`, generated);
  for (const part of data.message.content ?? []) {
    const file = part.type === 'file' ? fileReference(part.attachment) : undefined;
    if (file && !files.has(`${file.attachmentId}/${file.name}`)) files.set(`${file.attachmentId}/${file.name}`, { file, warnings: [] });
  }
  return [...files.values()];
}
/** Authorization derives from formal user material / successful tool results. */
export function sessionFiles(events: readonly SessionEvent[]): FileAttachmentRef[] {
  const files = new Map<string, FileAttachmentRef>();
  const message = (value: { source: { kind: string }; content: readonly { type: string; attachment?: unknown }[] }) => {
    if (value.source.kind !== 'user') return;
    for (const part of value.content) { const file = part.type === 'file' ? fileReference(part.attachment) : undefined; if (file) files.set(`${file.attachmentId}/${file.name}`, file); }
  };
  const calls = new Map<string, string>();
  for (const event of events) {
    if (event.type === 'user/message') message(event.data);
    else if (event.type === 'tool/call') calls.set(`${event.data.turn}:${event.data.step}:${event.data.callId}`, event.data.name);
    else if (event.type === 'tool/result') {
      const tool = calls.get(`${event.data.turn}:${event.data.step}:${event.data.message.toolCallId}`);
      if (tool) for (const { file } of toolResultFiles(event.data, tool)) files.set(`${file.attachmentId}/${file.name}`, file);
    }
  }
  return [...files.values()];
}
