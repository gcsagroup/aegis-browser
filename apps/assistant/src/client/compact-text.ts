import {uiText, uiLocale} from '../ui-locale.ts';
import { TEXT_DRAFT_LIMITS } from '../text-drafts.ts';
import { createCopyControl } from './clipboard.ts';
import { icon, setCloseIcon } from './icons.ts';

export const isLargeText = (text: string) => text.length >= 4000 || text.split('\n', 81).length > 80;
const limitNotice = () => uiText('text.tooLong', {'0': TEXT_DRAFT_LIMITS.characters.toLocaleString(uiLocale())});
export interface TextInputValue {
  value: string;
  readonly selectionStart: number;
  readonly selectionEnd: number;
  setSelectionRange(start: number, end: number): void;
}

/** A bounded presentation of ordinary user text. It is not an attachment. */
export function createTextBlock(document: Document, text: string, options: {
  remove?: () => void; replace?: (text: string) => boolean; disabled?: () => boolean;
} = {}) {
  const element = document.createElement('div'); element.className = 'text-block';
  const open = document.createElement('button'); open.type = 'button'; open.className = 'text-block-open';
  const labels = document.createElement('span'), preview = document.createElement('span'), count = document.createElement('small');
  preview.textContent = text.slice(0, 80).replace(/\s+/g, ' ').trim();
  count.textContent = uiText('text.pasted', {'0': text.length.toLocaleString(uiLocale())});
  labels.append(preview, count); open.append(icon(document, 'text'), labels); open.setAttribute('aria-label', uiText('text.viewAll'));
  element.append(open); let disposed = false, dialog: HTMLDialogElement | undefined;
  const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'text-block-remove';
  setCloseIcon(remove); remove.title = uiText('text.remove'); remove.setAttribute('aria-label', remove.title);
  if (options.remove) { element.append(remove); remove.onclick = () => { if (!options.disabled?.()) options.remove?.(); }; }
  let copy: ReturnType<typeof createCopyControl> | undefined;
  open.onclick = () => {
    if (disposed) return;
    if (dialog?.open) return;
    dialog?.remove();
    dialog = document.createElement('dialog'); dialog.className = 'text-block-dialog'; dialog.setAttribute('aria-label', uiText('text.full'));
    const currentDialog = dialog;
    const heading = document.createElement('header'), title = document.createElement('strong'), close = document.createElement('button');
    title.textContent = uiText('text.full'); close.type = 'button'; setCloseIcon(close); close.setAttribute('aria-label', uiText('text.close'));
    close.onclick = () => dialog?.close(); heading.append(title, close);
    const body = document.createElement('pre'); body.textContent = text; body.tabIndex = 0;
    const actions = document.createElement('footer');
    copy = createCopyControl(document, { label: uiText('text.copyAll'), text: () => text, success: uiText('common.copied'), selectTarget: body });
    actions.append(copy.button, copy.notice);
    if (options.replace && !options.disabled?.()) {
      const editor = document.createElement('textarea'); editor.setAttribute('aria-label', uiText('text.editAll'));
      editor.value = text; editor.maxLength = TEXT_DRAFT_LIMITS.characters; editor.hidden = true;
      const notice = document.createElement('p'); notice.className = 'text-block-notice'; notice.setAttribute('role', 'status'); notice.hidden = true;
      const edit = document.createElement('button'), save = document.createElement('button'); edit.type = save.type = 'button';
      edit.textContent = uiText('text.edit'); save.textContent = uiText('common.save'); save.hidden = true; save.disabled = true;
      edit.onclick = () => { body.hidden = true; editor.hidden = false; edit.hidden = true; save.hidden = false; editor.focus(); };
      editor.oninput = () => { save.disabled = false; notice.hidden = true; };
      editor.onpaste = event => {
        const value = event.clipboardData?.getData('text/plain');
        if (value && editor.value.length - (editor.selectionEnd - editor.selectionStart) + value.length > TEXT_DRAFT_LIMITS.characters) {
          event.preventDefault(); notice.textContent = limitNotice(); notice.hidden = false;
        }
      };
      save.onclick = () => {
        if (disposed || !currentDialog.open) return;
        if (options.disabled?.() || !options.replace?.(editor.value)) { notice.textContent = limitNotice(); notice.hidden = false; return; }
        if (dialog?.open) dialog.close();
      };
      actions.append(edit, save); dialog.append(heading, body, editor, notice, actions);
    } else dialog.append(heading, body, actions);
    dialog.addEventListener('close', () => {
      currentDialog.remove(); if (dialog === currentDialog) dialog = undefined;
      if (!disposed && open.isConnected) open.focus({ preventScroll: true });
    });
    document.body.append(dialog); dialog.showModal();
  };
  return { element, refresh() { remove.disabled = options.disabled?.() ?? false; }, close() { if (dialog?.open) dialog.close(); },
    dispose() { disposed = true; if (dialog?.open) dialog.close(); dialog?.remove(); copy?.reset(); } };
}

/** Like CodeBuddy, the complete string is canonical; the textarea renders only its tail. */
export function createCompactTextInput(input: HTMLTextAreaElement) {
  const document = input.ownerDocument, element = document.createElement('div'); element.className = 'compact-text-input';
  const list = document.createElement('div'), notice = document.createElement('p'); list.className = 'text-block-list';
  notice.className = 'text-block-notice'; notice.setAttribute('role', 'status'); notice.hidden = true; element.append(list, notice);
  let prefix = '', blocks: { id: number; text: string }[] = [], serial = 0, composing = false;
  let views: ReturnType<typeof createTextBlock>[] = [];
  const value = () => prefix + input.value;
  const emit = () => input.dispatchEvent(new document.defaultView!.Event('input', { bubbles: true }));
  const fail = () => { notice.textContent = limitNotice(); notice.hidden = false; element.hidden = false; };
  const render = () => {
    for (const view of views) view.dispose();
    views = blocks.map(block => createTextBlock(document, block.text, {
      disabled: () => input.disabled,
      remove: () => { blocks = blocks.filter(item => item.id !== block.id); prefix = blocks.map(item => item.text).join(''); render(); emit(); },
      replace: text => {
        if (value().length - block.text.length + text.length > TEXT_DRAFT_LIMITS.characters) return false;
        block.text = text; prefix = blocks.map(item => item.text).join(''); render(); emit(); return true;
      },
    }));
    list.replaceChildren(...views.map(view => view.element));
    input.maxLength = Math.max(0, TEXT_DRAFT_LIMITS.characters - prefix.length);
    element.hidden = !blocks.length && notice.hidden;
    for (const view of views) view.refresh();
  };
  const collapse = (text: string, append = false) => {
    const keep = append && text.startsWith(prefix) ? blocks : [];
    const addition = keep.length ? text.slice(prefix.length) : text;
    blocks = [...keep, ...addition ? [{ id: ++serial, text: addition }] : []]; prefix = text; input.value = ''; render();
  };
  const normalize = () => {
    notice.hidden = true;
    if (!composing && isLargeText(input.value)) collapse(value(), true);
    if (value().length > TEXT_DRAFT_LIMITS.characters) fail(); else element.hidden = !blocks.length;
  };
  const paste = (event: ClipboardEvent) => {
    if (event.defaultPrevented || input.disabled || [...event.clipboardData?.items ?? []].some(item => item.kind === 'file' && item.type.startsWith('image/'))) return;
    const text = event.clipboardData?.getData('text/plain'); if (!text) return;
    const start = input.selectionStart, end = input.selectionEnd;
    if (prefix.length + input.value.length - (end - start) + text.length > TEXT_DRAFT_LIMITS.characters) { event.preventDefault(); fail(); return; }
    if (!isLargeText(text) && !isLargeText(input.value.slice(0, start) + text + input.value.slice(end))) return;
    event.preventDefault(); notice.hidden = true;
    collapse(prefix + input.value.slice(0, start) + text + input.value.slice(end), true); emit(); input.focus();
  };
  const compositionStart = () => { composing = true; }, compositionEnd = () => { composing = false; normalize(); emit(); };
  input.addEventListener('input', normalize); input.addEventListener('paste', paste);
  input.addEventListener('compositionstart', compositionStart); input.addEventListener('compositionend', compositionEnd);
  render();
  return { element,
    get value() { return value(); },
    set value(text: string) {
      notice.hidden = true;
      if (text === value()) { element.hidden = !blocks.length; return; }
      if (isLargeText(text)) collapse(text); else { prefix = ''; blocks = []; input.value = text; render(); }
      if (text.length > TEXT_DRAFT_LIMITS.characters) fail();
    },
    get valid() { return value().length <= TEXT_DRAFT_LIMITS.characters; },
    get selectionStart() { return prefix.length + input.selectionStart; },
    get selectionEnd() { return prefix.length + input.selectionEnd; },
    setSelectionRange(start: number, end: number) { input.setSelectionRange(Math.max(0, start - prefix.length), Math.max(0, end - prefix.length)); },
    refresh() { for (const view of views) view.refresh(); },
    closePreview() { for (const view of views) view.close(); },
    dispose() { for (const view of views) view.dispose(); input.removeEventListener('input', normalize); input.removeEventListener('paste', paste);
      input.removeEventListener('compositionstart', compositionStart); input.removeEventListener('compositionend', compositionEnd); element.remove(); },
  };
}
