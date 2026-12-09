import {uiText} from '../ui-locale.ts';
import { icon, setCloseIcon } from './icons.ts';
import type { createFileDownloads } from './file-downloads.ts';
import type { ActionPermissionState } from '../browser/action-permission.ts';
import { archiveFailure, formatUiError } from './error-notice.ts';

function modal(document: Document, title: string) {
  const dialog = document.createElement('dialog'); dialog.className = 'conversation-dialog'; dialog.setAttribute('aria-label', title);
  const header = document.createElement('header'), heading = document.createElement('h2'); heading.textContent = title;
  const close = document.createElement('button'); close.type = 'button'; close.className = 'icon-button'; setCloseIcon(close); close.setAttribute('aria-label', uiText('关闭'));
  close.addEventListener('click', () => dialog.close()); header.append(heading, close);
  const body = document.createElement('div'); body.className = 'conversation-dialog-body'; dialog.append(header, body); document.body.append(dialog);
  return { dialog, body };
}

export function createConversationExport(document: Document, options: {
  downloads: ReturnType<typeof createFileDownloads>;
  log(sessionId: string, signal: AbortSignal): Promise<Blob>;
}) {
  const { dialog, body } = modal(document, uiText('导出会话')); dialog.id = 'conversation-export';
  const label = document.createElement('label'); label.textContent = uiText('文件格式');
  const format = document.createElement('select'); format.id = 'export-format';
  for (const [value, text] of [['md', uiText('Markdown（可见对话）')], ['jsonl', uiText('诊断日志（不含正文）')]]) {
    const option = document.createElement('option'); option.value = value!; option.textContent = text!; format.append(option);
  }
  const formatControl = document.createElement('div'); formatControl.className = 'export-format-control';
  formatControl.append(format, icon(document, 'chevron')); label.append(formatControl);
  const note = document.createElement('p'); note.className = 'export-explanation';
  const status = document.createElement('p'); status.id = 'export-status'; status.setAttribute('role', 'status');
  const save = document.createElement('button'); save.type = 'button'; save.id = 'export-save'; save.className = 'dialog-primary';
  body.append(label, note, status, save);
  let source: { sessionId: string; title?: string; markdown(signal: AbortSignal): Promise<string> } | undefined;
  let lifetime = new AbortController();
  let file: { blob: Blob; name: string } | undefined;
  const reset = () => {
    lifetime.abort(); lifetime = new AbortController(); file = undefined; save.disabled = false; format.disabled = false;
    save.textContent = uiText('下载文件'); status.textContent = '';
    note.textContent = format.value === 'jsonl'
      ? uiText('保留本会话的事件顺序、关联编号、状态、错误码、流时序和用量。不包含对话、网页正文、填写值、凭据、服务地址或本机路径。这是排障副本，不是可恢复的 Session 备份；排查内容问题可另导出 Markdown，自行检查后提供。')
      : uiText('保存所选会话已提交的消息。当前会话采用所选回答版本，其他历史会话采用最新版本；不包含隐藏上下文、思考内容或图片原文件。');
  };
  format.addEventListener('change', reset);
  dialog.addEventListener('close', () => { lifetime.abort(); source = undefined; file = undefined; });
  save.addEventListener('click', () => {
    if (!source || !dialog.open || save.disabled) return;
    const captured = source, kind = format.value, signal = lifetime.signal;
    save.disabled = true; format.disabled = true; status.textContent = uiText('正在准备文件…');
    void (async () => {
      try {
        if (!file) {
          const blob = kind === 'jsonl' ? await options.log(captured.sessionId, signal)
            : new Blob([await captured.markdown(signal)], { type: 'text/markdown;charset=utf-8' });
          signal.throwIfAborted();
          file = { blob, name: `Aegis-${captured.sessionId}.${kind === 'jsonl' ? 'diagnostics.jsonl' : kind}` };
        }
        signal.throwIfAborted();
        try { options.downloads.save(file.blob, file.name); status.textContent = uiText('已发起下载，请在浏览器下载列表中查看。'); }
        catch { status.textContent = uiText('未能发起下载，请重试。'); }
      } catch { if (!signal.aborted) status.textContent = uiText('文件未能完整准备，请重试。'); }
      finally { if (!signal.aborted) { save.disabled = false; format.disabled = false; } }
    })();
  });
  return {
    open(next: NonNullable<typeof source>) { if (dialog.open) return; source = next;
      dialog.querySelector('h2')!.textContent = next.title ? uiText('导出会话：{0}', {'0': next.title}) : uiText('导出会话');
      format.value = 'md'; reset(); dialog.showModal(); },
    dispose() { lifetime.abort(); if (dialog.open) dialog.close(); dialog.remove(); },
  };
}

/** Existing menu actions only. Native owns navigation and permission state. */
export function createSettingsMenu(document: Document, options: {
  panel: HTMLElement; configure: HTMLButtonElement; revoke: HTMLButtonElement; status: HTMLElement;
  openSettings?: () => Promise<void>; close(): void; error(message: string): void;
  actions?: { sessionId(): string | undefined; state(id: string): Promise<ActionPermissionState>; revoke(id: string): Promise<ActionPermissionState> };
}) {
  const {panel, configure, revoke, status} = options;
  let disposed = false, generation = 0, permissionSession: string | undefined;
  let opening: Promise<void> | undefined;
  configure.hidden = !options.openSettings; revoke.hidden = true;
  const current = (version: number, id: string) => !disposed && !panel.hidden && version === generation && options.actions?.sessionId() === id;
  async function openSettings() {
    if (disposed || !options.openSettings) return;
    if (opening) return opening;
    configure.disabled = true;
    opening = (async () => {
      try { await options.openSettings!(); }
      catch { if (!disposed) options.error(uiText('设置页打开结果未能确认，请检查浏览器标签页后重试。')); }
      finally { opening = undefined; if (!disposed) configure.disabled = false; }
    })();
    return opening;
  }
  function refresh() {
    const actions = options.actions, id = actions?.sessionId(), version = ++generation;
    permissionSession = undefined; revoke.hidden = true; revoke.disabled = false; status.textContent = '';
    if (!actions || !id || panel.hidden) return;
    void actions.state(id).then(value => {
      if (!current(version, id)) return;
      permissionSession = value.allowed ? id : undefined; revoke.hidden = !value.allowed;
    }).catch(() => { if (current(version, id)) status.textContent = uiText('网页操作权限暂未能读取，请重新打开菜单。'); });
  }
  const configureClick = () => {
    if (panel.hidden || configure.disabled) return;
    // Consume the originating menu now; a navigation receipt never closes a later menu.
    options.close(); void openSettings();
  };
  const revokeClick = () => {
    const actions = options.actions, id = permissionSession;
    if (!actions || !id || panel.hidden || revoke.hidden || revoke.disabled) return;
    if (actions.sessionId() !== id) { refresh(); return; }
    const version = ++generation; revoke.disabled = true; status.textContent = uiText('正在撤销网页操作权限…');
    void actions.revoke(id).then(value => {
      if (!current(version, id)) return;
      permissionSession = value.allowed ? id : undefined; revoke.hidden = !value.allowed;
      status.textContent = value.allowed ? uiText('权限撤销未能确认，请停止任务并重试。') : uiText('已撤销网页操作权限。');
    }).catch(() => { if (current(version, id)) status.textContent = uiText('权限撤销未能确认，请停止任务并重试。'); })
      .finally(() => { if (current(version, id)) revoke.disabled = false; });
  };
  configure.addEventListener('click', configureClick); revoke.addEventListener('click', revokeClick);
  return {
    openSettings, refresh,
    changed() { if (!panel.hidden) refresh(); else { ++generation; permissionSession = undefined; } },
    closed() { ++generation; permissionSession = undefined; revoke.hidden = true; status.textContent = ''; },
    dispose() { disposed = true; ++generation; configure.removeEventListener('click', configureClick); revoke.removeEventListener('click', revokeClick); },
  };
}

export function createArchiveConfirmation(document: Document, archive: (sessionId: string) => Promise<void>) {
  const { dialog, body } = modal(document, uiText('归档会话')); dialog.id = 'archive-conversation-dialog';
  const explanation = document.createElement('p'); explanation.textContent = uiText('归档后从历史列表移除，本机日志和附件仍会保留。正在运行的会话需要先停止。');
  const status = document.createElement('p'); status.setAttribute('role', 'status');
  const confirm = document.createElement('button'); confirm.type = 'button'; confirm.className = 'dialog-primary'; confirm.textContent = uiText('归档');
  let target: string | undefined, busy = false, disposed = false;
  confirm.addEventListener('click', () => {
    if (!target || busy || !dialog.open) return;
    const id = target; busy = true; confirm.disabled = true; status.textContent = uiText('正在归档…');
    void archive(id).then(() => { if (!disposed && target === id) dialog.close(); })
      .catch(error => { if (!disposed && dialog.open && target === id) status.textContent = formatUiError(archiveFailure(error)); })
      .finally(() => { busy = false; confirm.disabled = false; });
  });
  dialog.addEventListener('close', () => { target = undefined; }); body.append(explanation, status, confirm);
  return { open(id: string, title: string) { if (busy || dialog.open) return; target = id; status.textContent = ''; dialog.querySelector('h2')!.textContent = title ? uiText('归档：{0}', {'0': title}) : uiText('归档会话'); dialog.showModal(); },
    dispose() { disposed = true; target = undefined; if (dialog.open) dialog.close(); dialog.remove(); } };
}

export function conversationMenuButton(document: Document, id: string, text: string, glyph: 'download' | 'settings' | 'archive') {
  const button = document.createElement('button'); button.id = id; button.type = 'button'; button.className = 'menu-row';
  const label = document.createElement('span'); label.textContent = text; button.append(icon(document, glyph), label); return button;
}
