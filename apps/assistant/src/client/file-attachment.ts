import {uiText} from '../ui-locale.ts';
import type {FileAttachmentRef} from '@deepseek-ai/dsh-attachment/types';
import {FILE_LIMITS, fileFormat, supportsTextPreview, type FileTextPreview} from '../files/formats.ts';
import {renderMarkdown, MAX_MARKDOWN, type MarkdownActions} from './markdown.ts';
import {createFileDownloadControl} from './file-card.ts';
import type {createFileDownloads} from './file-downloads.ts';
import {icon, setCloseIcon} from './icons.ts';

/** Sent-message presentation. The caller owns the SID and authorized reference. */
export function createFileAttachment(document: Document, file: FileAttachmentRef, options: {
  preview(signal: AbortSignal): Promise<FileTextPreview>;
  read(signal: AbortSignal): Promise<Blob>; downloads: ReturnType<typeof createFileDownloads>;
} & MarkdownActions) {
  const element = document.createElement('div'); element.className = 'file-card file-attachment';
  const open = document.createElement('button'); open.type = 'button'; open.className = 'file-attachment-open';
  const name = document.createElement('span'); name.textContent = file.name;
  open.append(icon(document, 'text'), name); open.title = file.name; open.setAttribute('aria-label', uiText('file.view', {'0': file.name})); element.append(open);
  let disposed = false, cached: FileTextPreview | undefined;
  let active: {dialog: HTMLDialogElement; cleanup(): void} | undefined;
  open.addEventListener('click', () => {
    if (disposed || active?.dialog.open) return;
    const dialog = document.createElement('dialog'); dialog.className = 'text-block-dialog file-preview-dialog'; dialog.setAttribute('aria-label', uiText('file.preview', {'0': file.name}));
    const heading = document.createElement('header'), title = document.createElement('strong'), close = document.createElement('button');
    title.textContent = file.name; close.type = 'button'; setCloseIcon(close); close.setAttribute('aria-label', uiText('file.close')); close.onclick = () => dialog.close(); heading.append(title, close);
    const markdown = fileFormat(file.name) === 'md', supported = supportsTextPreview(file.name);
    const label = document.createElement('p'); label.className = 'file-preview-label'; label.textContent = markdown ? uiText('file.markdownPreview') : supported ? uiText('file.textPreview') : uiText('file.name');
    const modes = document.createElement('div'); modes.className = 'file-preview-modes'; modes.setAttribute('role', 'group'); modes.setAttribute('aria-label', uiText('file.markdownMode')); modes.hidden = true;
    const renderedButton = document.createElement('button'), sourceButton = document.createElement('button');
    renderedButton.type = sourceButton.type = 'button'; renderedButton.textContent = uiText('file.previewMode'); sourceButton.textContent = uiText('file.sourceMode'); modes.append(renderedButton, sourceButton);
    const status = document.createElement('p'); status.className = 'file-preview-status'; status.setAttribute('role', 'status');
    const body = document.createElement('pre'); body.tabIndex = 0;
    const formatted = document.createElement('article'); formatted.className = 'file-preview-markdown assistant'; formatted.hidden = true; formatted.tabIndex = 0;
    const pagination = document.createElement('nav'); pagination.setAttribute('aria-label', uiText('file.pagination')); pagination.hidden = true;
    const previous = document.createElement('button'), next = document.createElement('button'), page = document.createElement('span');
    previous.type = next.type = 'button'; previous.textContent = uiText('file.previousSection'); next.textContent = uiText('file.nextSection'); pagination.append(previous, page, next);
    const retry = document.createElement('button'); retry.type = 'button'; retry.textContent = uiText('common.retry'); retry.hidden = true;
    const download = createFileDownloadControl(document, file, options); download.button.append(uiText('file.saveOriginal'));
    const footer = document.createElement('footer'); footer.append(retry, download.button, download.status);
    dialog.append(heading, label, modes, status, formatted, body, pagination, footer);
    const controller = new AbortController(); let closed = false, busy = false;
    const current = {dialog, cleanup() {
      if (closed) return; closed = true; controller.abort(); download.dispose(); dialog.remove();
      if (active === current) active = undefined;
      if (!disposed && open.isConnected && document.hasFocus()) open.focus({preventScroll: true});
    }}; active = current;
    dialog.addEventListener('close', current.cleanup);
    const owns = () => !disposed && !closed && active === current && dialog.open && !controller.signal.aborted;
    let selected = 0, ranges: {start: number; end: number}[] = [];
    function render(value: FileTextPreview) {
      ranges = []; let start = 0;
      while (start < value.text.length) {
        let end = Math.min(value.text.length, start + FILE_LIMITS.readCharacters);
        // Avoid splitting one displayed Unicode character across two pages.
        if (end < value.text.length && /[\uD800-\uDBFF]/.test(value.text[end - 1]!) && /[\uDC00-\uDFFF]/.test(value.text[end]!)) end--;
        ranges.push({start, end}); start = end;
      }
      selected = 0;
      let markdownAvailable = markdown && value.status !== 'no-text' && value.text.length <= MAX_MARKDOWN;
      if (markdownAvailable) {
        renderMarkdown(formatted, value.text, options);
        markdownAvailable = !formatted.classList.contains('md-plain');
        if (!markdownAvailable) formatted.replaceChildren();
      }
      let sourceMode = !markdownAvailable;
      const show = () => {
        const range = ranges[selected]; body.textContent = value.status === 'no-text' || !range ? '' : value.text.slice(range.start, range.end);
        body.scrollTop = 0; page.textContent = `${selected + 1} / ${Math.max(1, ranges.length)}`;
        previous.disabled = selected === 0; next.disabled = selected >= ranges.length - 1;
        body.hidden = !sourceMode; formatted.hidden = sourceMode;
        pagination.hidden = !sourceMode || value.status === 'no-text' || ranges.length <= 1;
        renderedButton.setAttribute('aria-pressed', String(!sourceMode)); sourceButton.setAttribute('aria-pressed', String(sourceMode));
      };
      previous.onclick = () => { if (selected > 0) { selected--; show(); } };
      next.onclick = () => { if (selected < ranges.length - 1) { selected++; show(); } };
      modes.hidden = !markdown; renderedButton.disabled = !markdownAvailable;
      renderedButton.onclick = () => {if (markdownAvailable) {sourceMode = false; show();}};
      sourceButton.onclick = () => {sourceMode = true; show();};
      status.textContent = value.status === 'no-text' || !value.text.trim() ? uiText('file.noPreviewText') : value.status === 'partial' ? uiText('file.incompleteText') : '';
      if (markdown && !markdownAvailable && value.status !== 'no-text') status.textContent = uiText('file.largeSource');
      show();
    }
    async function load() {
      if (busy || !owns()) return; busy = true; retry.hidden = true; status.textContent = uiText('file.opening');
      if (!supported) {status.textContent = uiText('file.unsupportedPreview'); busy = false; return;}
      try { const value = cached ?? await options.preview(controller.signal); if (!owns()) return; cached = value; render(value); }
      catch { if (owns()) { status.textContent = uiText('file.previewUnavailable'); retry.hidden = false; } }
      finally { busy = false; }
    }
    retry.onclick = () => { void load(); };
    document.body.append(dialog); dialog.showModal(); void load();
  });
  return {element, dispose() {disposed = true; cached = undefined; if (active) {active.dialog.close(); active?.cleanup();}}};
}
