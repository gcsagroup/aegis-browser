import {uiText} from '../ui-locale.ts';
import type { FileAttachmentRef } from '@deepseek-ai/dsh-attachment/types';
import type { createFileDownloads } from './file-downloads.ts';
import { icon } from './icons.ts';

interface FileDownloadOptions {
  read(signal: AbortSignal): Promise<Blob>; downloads: ReturnType<typeof createFileDownloads>;
}
/** Shared download lifetime; opening a preview never starts this operation. */
export function createFileDownloadControl(document: Document, file: FileAttachmentRef, options: FileDownloadOptions) {
  const button = document.createElement('button'); button.type = 'button'; button.append(icon(document, 'download')); button.title = uiText('download.named', {'0': file.name}); button.setAttribute('aria-label', button.title);
  const status = document.createElement('span'); status.className = 'file-download-status'; status.setAttribute('role', 'status');
  const lifetime = new AbortController(); let blob: Blob | undefined, busy = false;
  button.addEventListener('click', async () => {
    if (busy || lifetime.signal.aborted) return;
    busy = true; button.disabled = true;
    try {
      if (!blob) {
        status.textContent = uiText('download.preparing');
        try {
          const value = await options.read(lifetime.signal);
          if (lifetime.signal.aborted) return;
          blob = value;
        } catch {
          if (!lifetime.signal.aborted) status.textContent = uiText('download.readFailed');
          return;
        }
      }
      try { options.downloads.save(blob, file.name); status.textContent = uiText('download.started'); }
      catch { status.textContent = uiText('download.startFailed'); }
    } finally { busy = false; button.disabled = false; }
  });
  return { button, status, dispose() { lifetime.abort(); blob = undefined; } };
}

/** A real attachment reference, never a model-proposed URL or filesystem path. */
export function createFileCard(document: Document, file: FileAttachmentRef, options: FileDownloadOptions & { warnings?: readonly string[] }) {
  const element = document.createElement('div'); element.className = 'file-card';
  const name = document.createElement('strong'); name.textContent = file.name;
  const detail = document.createElement('small'); detail.textContent = `${Math.ceil(file.bytes / 1024)} KB`;
  const download = createFileDownloadControl(document, file, options); element.append(name, detail, download.button, download.status);
  if (options.warnings?.length) { const note = document.createElement('p'); note.textContent = uiText('file.generationLimits', {'0': options.warnings.join('；')}); element.append(note); }
  return { element, dispose: download.dispose };
}
