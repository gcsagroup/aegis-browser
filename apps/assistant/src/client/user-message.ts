import {uiText} from '../ui-locale.ts';
import { createCompactTextInput, createTextBlock, isLargeText } from './compact-text.ts';
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment/types';
import type { BrowserSelection } from '../browser/selection.ts';
import type { TranscriptRow } from './transcript.ts';
import { createCopyControl } from './clipboard.ts';
import { userMessageText } from './conversation-export.ts';
import { createImageView } from './image-view.ts';
import { icon } from './icons.ts';
import type { FileAttachmentRef } from '@deepseek-ai/dsh-attachment/types';
import {sameImageReference} from '../images/references.ts';

type UserRow = Extract<TranscriptRow, { kind: 'user' }>;

/** Message presentation only. Updating delegates to the product's official branch workflow. */
export function createUserMessage(document: Document, initial: UserRow, options: {
  quote(value: BrowserSelection): HTMLElement;
  readImage(value: ImageAttachmentRef): Promise<Blob>;
  file?(value: FileAttachmentRef): { element: HTMLElement; dispose(): void };
  update(row: UserRow, text: string): Promise<void>;
}) {
  const element = document.createElement('div'); element.className = 'user-message';
  const bubble = document.createElement('div'); bubble.className = 'message user';
  const materials = document.createElement('div'), question = document.createElement('div'); question.className = 'user-question';
  const pictures = document.createElement('div'); pictures.className = 'message-images';
  const actions = document.createElement('div'); actions.className = 'user-message-actions';
  let row = initial, editable = true, editing = false, pending = false;
  let images: {reference: ImageAttachmentRef; view: ReturnType<typeof createImageView>}[] = [];
  let files: { element: HTMLElement; dispose(): void }[] = [];
  let questionText: string | undefined, questionBlock: ReturnType<typeof createTextBlock> | undefined;
  const lifetime = new AbortController();
  const copy = createCopyControl(document, { label: uiText('question.copy'), text: () => userMessageText(row), success: uiText('question.copied'), selectTarget: bubble, iconOnly: true });
  copy.button.className = 'copy-question action-icon';
  const edit = document.createElement('button'); edit.type = 'button'; edit.className = 'edit-question action-icon';
  edit.title = uiText('question.edit'); edit.setAttribute('aria-label', uiText('question.edit')); edit.append(icon(document, 'edit'));
  const editor = document.createElement('textarea'); editor.className = 'message-editor';  editor.setAttribute('aria-label', uiText('question.editSent'));
  const compactEditor = createCompactTextInput(editor);
  const controls = document.createElement('div'); controls.className = 'message-editor-actions'; controls.hidden = true;
  const cancel = document.createElement('button'), update = document.createElement('button');
  cancel.type = update.type = 'button'; cancel.textContent = uiText('common.cancel'); update.textContent = uiText('common.update'); update.className = 'update-question';
  const notice = document.createElement('p'); notice.className = 'message-editor-notice'; notice.setAttribute('role', 'status'); notice.hidden = true;
  controls.append(cancel, update); actions.append(copy.button, edit, copy.notice); bubble.append(materials, question); element.append(bubble, controls, notice, actions);
  const renderControls = () => {
    edit.hidden = !editable || !!row.command; edit.disabled = !editable || !!row.command;
    update.disabled = !compactEditor.valid || pending || !editable || compactEditor.value === row.text || !compactEditor.value.trim() && !row.selections.length && !row.images?.length && !row.files?.length;
    cancel.disabled = pending; editor.disabled = pending; compactEditor.refresh(); update.setAttribute('aria-busy', String(pending));
  };
  const resize = () => { editor.style.height = 'auto'; editor.style.height = `${Math.min(360, Math.max(56, editor.scrollHeight))}px`; };
  const close = () => {
    editing = false; element.classList.remove('editing'); editor.remove(); compactEditor.element.remove(); question.hidden = false; controls.hidden = true; actions.hidden = false; notice.hidden = true;
    const target = editable ? edit : copy.button;
    if (target.isConnected && document.hasFocus()) target.focus({ preventScroll: true });
  };
  edit.addEventListener('click', () => {
    if (!editable || editing || !element.isConnected) return;
    editing = true; element.classList.add('editing'); compactEditor.value = row.text; question.hidden = true; controls.hidden = false; actions.hidden = true; question.after(compactEditor.element, editor);
    renderControls(); resize(); editor.focus({ preventScroll: true }); compactEditor.setSelectionRange(compactEditor.value.length, compactEditor.value.length);
  });
  cancel.addEventListener('click', close); editor.addEventListener('input', () => { resize(); renderControls(); });
  const submit = async () => {
    if (!editing || update.disabled || pending) return;
    pending = true; notice.hidden = true; renderControls();
    try { await options.update(row, compactEditor.value); }
    catch (error) { if (element.isConnected) { notice.textContent = error instanceof Error ? error.message : uiText('question.updateFailed'); notice.hidden = false; } }
    finally { pending = false; renderControls(); }
  };
  update.addEventListener('click', () => { void submit(); });
  editor.addEventListener('keydown', event => {
    if (event.isComposing) return;
    if (event.key === 'Escape' && !pending) { event.preventDefault(); event.stopPropagation(); close(); }
    else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); void submit(); }
  });
  const setRow = (next: UserRow) => {
    const reusable = row.key === next.key ? [...images] : [];
    row = next;
    if (questionText !== row.text) { questionBlock?.dispose(); questionText = row.text;
      if (isLargeText(row.text)) { questionBlock = createTextBlock(document, row.text); question.replaceChildren(questionBlock.element); }
      else { questionBlock = undefined; question.textContent = row.text; }
    }
    copy.reset();
    for (const file of files) file.dispose();
    files = (row.files ?? []).flatMap(file => options.file ? [options.file(file)] : []);
    const nextImages = (row.images ?? []).map(image => {
      const index = reusable.findIndex(item => sameImageReference(item.reference, image));
      let item = index < 0 ? undefined : reusable.splice(index, 1)[0];
      if (!item) {
        const view = createImageView(document, image.name || uiText('image.name'), () => options.readImage(image), {signal: lifetime.signal, eager: false});
        view.element.disabled = true; item = {reference: image, view};
      }
      // A hint starts a read, not a permission lease. Losing an older window's
      // evidence must not destroy an already loaded same-owner/ref picture.
      if (row.imageMaterialReady === true) {item.view.element.disabled = false; item.view.activate();}
      return item;
    });
    for (const item of images) if (!nextImages.includes(item)) {item.view.dispose(); item.view.element.remove();}
    images = nextImages;
    let cursor = pictures.firstChild;
    for (const item of images) {
      if (item.view.element !== cursor) pictures.insertBefore(item.view.element, cursor);
      cursor = item.view.element.nextSibling;
    }
    materials.replaceChildren(...images.length ? [pictures] : [], ...files.map(file => file.element), ...row.selections.map(options.quote));
    renderControls();
  };
  setRow(initial);
  return { element, setRow, available(value: boolean) { editable = value; renderControls(); },
    reveal() {
      if (typeof bubble.animate !== 'function' || document.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
      // Animate the inner bubble; the viewport's outer anchor keeps its geometry.
      bubble.animate([{ opacity: .45, transform: 'translateY(14px)' }, { opacity: 1, transform: 'translateY(0)' }],
        { duration: 210, easing: 'cubic-bezier(.2,.8,.2,1)' });
    },
    dispose() { lifetime.abort(); compactEditor.dispose(); questionBlock?.dispose(); for (const image of images) image.view.dispose(); for (const file of files) file.dispose(); } };
}
