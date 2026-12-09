import {uiText} from '../ui-locale.ts';
/** A sidebar-wide file input. It owns drag UI only, never uploads or sends.
 * https://developer.mozilla.org/en-US/docs/Web/API/HTML_Drag_and_Drop_API/File_drag_and_drop */
export function createFileDrop(document: Document, options: {
  available(): boolean;
  files(files: readonly File[]): void;
  error(message: string): void;
}) {
  const view = document.defaultView!;
  const hint = document.createElement('div'); hint.className = 'file-drop-overlay'; hint.hidden = true;
  hint.setAttribute('role', 'status'); document.body.append(hint);
  const hasFiles = (event: DragEvent) => Array.from(event.dataTransfer?.types ?? []).includes('Files');
  const reset = () => {
    if (typeof hint.hidePopover === 'function' && hint.matches(':popover-open')) hint.hidePopover();
    hint.hidden = true;
  };
  const refresh = () => {
    if (hint.hidden) return;
    const available = options.available(), text = available ? uiText('松开以添加文件') : uiText('当前暂时无法添加文件');
    hint.dataset.available = String(available);
    if (hint.textContent !== text) hint.textContent = text;
  };
  const over = (event: DragEvent) => {
    if (!hasFiles(event)) return;
    // Cancel both dragover and drop: otherwise Chromium may open the file.
    event.preventDefault(); hint.hidden = false; refresh();
    // Match the existing menus' native top layer, without closing an open
    // image/text dialog or taking keyboard focus from its unsaved editor.
    if (typeof hint.showPopover === 'function' && !hint.matches(':popover-open')) { hint.popover = 'manual'; hint.showPopover(); }
    if (event.dataTransfer) event.dataTransfer.dropEffect = options.available() ? 'copy' : 'none';
  };
  const leave = (event: DragEvent) => {
    if (event.relatedTarget instanceof view.Node && document.documentElement.contains(event.relatedTarget)) return;
    reset();
  };
  const drop = (event: DragEvent) => {
    if (!hasFiles(event)) return;
    event.preventDefault(); reset();
    if (!options.available()) { options.error(uiText('当前暂时无法添加文件，请稍后重试。')); return; }
    let files: File[];
    try {
      // The protected drag data store is readable only during this handler.
      // https://developer.mozilla.org/en-US/docs/Web/API/DataTransfer/files
      const transfer = event.dataTransfer!, items = Array.from(transfer.items ?? []).filter(item => item.kind === 'file');
      if (items.some(item => item.webkitGetAsEntry?.()?.isDirectory)) {
        options.error(uiText('暂不支持拖入文件夹，请选择其中的文件。')); return;
      }
      files = Array.from(transfer.files);
      if (!files.length || items.length > files.length) { options.error(uiText('未能读取拖入的文件，请重新选择文件。')); return; }
    } catch { options.error(uiText('未能读取拖入的文件，请重新选择文件。')); return; }
    options.files(files);
  };
  const key = (event: KeyboardEvent) => { if (event.key === 'Escape') reset(); };
  for (const type of ['dragenter', 'dragover'] as const) view.addEventListener(type, over);
  view.addEventListener('dragleave', leave); view.addEventListener('drop', drop);
  view.addEventListener('dragend', reset); view.addEventListener('blur', reset);
  view.addEventListener('pagehide', reset); view.addEventListener('keydown', key);
  return {refresh, dispose() {
    for (const type of ['dragenter', 'dragover'] as const) view.removeEventListener(type, over);
    view.removeEventListener('dragleave', leave); view.removeEventListener('drop', drop);
    view.removeEventListener('dragend', reset); view.removeEventListener('blur', reset);
    view.removeEventListener('pagehide', reset); view.removeEventListener('keydown', key); hint.remove();
  }};
}
