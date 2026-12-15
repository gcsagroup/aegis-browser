import {uiText} from '../ui-locale.ts';
import { MAX_SHARED_TABS, MAX_SHARED_DIRECTORY_TABS } from '../browser/context.ts';
import type { LinkedReadChoice, LinkedReadSelection } from '../browser/native-client.ts';
import type { BrowserSurfaceState } from './browser-context.ts';
import { pageIcon } from './page-icon.ts';
import { setCloseIcon } from './icons.ts';

function parseChoices(value: unknown): LinkedReadChoice[] {
  if (!Array.isArray(value) || value.length > 64 * MAX_SHARED_DIRECTORY_TABS) throw new Error();
  const ids = new Set<string>();
  return value.map((row: unknown) => {
    if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error();
    const { windowId, tabId, documentId, url, title, targetStamp, targetRevision } = row as Record<string, unknown>;
    if (typeof windowId !== 'string' || typeof tabId !== 'string' || typeof documentId !== 'string' || typeof targetStamp !== 'string'
      || ![windowId, tabId, documentId, targetStamp].every(id => /^[A-Za-z0-9_-]{1,256}$/.test(id)) || ids.has(tabId)
      || typeof targetRevision !== 'number' || !Number.isSafeInteger(targetRevision) || targetRevision < 0
      || typeof title !== 'string' || title.length > 512 || typeof url !== 'string' || url.length > 4096) throw new Error();
    const address = new URL(url);
    if (!['http:', 'https:'].includes(address.protocol) || address.username || address.password) throw new Error();
    ids.add(tabId);
    return { windowId, tabId, documentId, url, title, targetStamp, targetRevision };
  });
}

/** Transient references in this view's composer. Only Native can grant a read. */
export function createLinkedSourcePicker(options: {
  list: HTMLElement; status: HTMLElement; preview: HTMLElement; focusEditor(): void;
  fetch(sessionId: string, key: string, signal: AbortSignal, viewStamp?:string): Promise<unknown>;
  changed(): void;
}) {
  const { list, status, preview } = options;
  const document = list.ownerDocument;
  let scope: { sessionId: string; key: string; viewStamp?:string } | undefined;
  let request: AbortController | undefined;
  let localCount = 0;
  let directoryLimit = MAX_SHARED_TABS;
  const selected = new Map<string, { choice: LinkedReadChoice; reference: LinkedReadSelection }>();
  const rows = new Map<string, { choice: LinkedReadChoice; checkbox: HTMLInputElement }>();
  const matches = (choice: LinkedReadChoice, ref: LinkedReadSelection | undefined) => ref?.windowId === choice.windowId
    && ref.documentId === choice.documentId && ref.url === choice.url
    && ref.targetStamp === choice.targetStamp && ref.targetRevision === choice.targetRevision;
  const directoryFull = () => localCount + selected.size >= directoryLimit;
  const full = () => selected.size >= MAX_SHARED_TABS || directoryFull();
  function updateRows() {
    for (const [tabId, { choice, checkbox }] of rows) {
      const entry = selected.get(tabId);
      checkbox.checked = matches(choice, entry?.reference);
      checkbox.disabled = !entry && full();
    }
  }
  function renderPreview() {
    const items = [...selected.values()].map(({ choice }) => {
      const chip = document.createElement('div'); chip.className = 'linked-source-chip';
      const label = choice.title || new URL(choice.url).hostname;
      const title = document.createElement('span'); title.textContent = label;
      chip.title = choice.url;
      const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'close-button icon-button';
      remove.setAttribute('aria-label', uiText('sharing.removeSource', {0: label})); setCloseIcon(remove);
      remove.addEventListener('click', () => { if (chip.isConnected) { selected.delete(choice.tabId); options.focusEditor(); changed(); } });
      chip.append(pageIcon(document), title, remove);
      return chip;
    });
    preview.replaceChildren(...items); preview.hidden = items.length === 0;
  }
  function changed() { renderPreview(); updateRows(); options.changed(); }
  function close() { request?.abort(); request = undefined; rows.clear(); list.replaceChildren(); }
  return {
    close,
    update(state: BrowserSurfaceState) {
      const view=state.materialView;
      const next = !state.canReadLinkedSources ? undefined : view?.sessionId
        ? {sessionId:view.sessionId,key:view.stamp,viewStamp:view.stamp}
        : state.sessionId&&state.selectionKey?{sessionId:state.sessionId,key:state.selectionKey}:undefined;
      if (scope?.sessionId !== next?.sessionId || scope?.key !== next?.key) {
        close(); scope = next; selected.clear(); renderPreview();
      }
      localCount = state.sharedTabs.length;
      directoryLimit = state.sharedDirectoryLimit ?? MAX_SHARED_TABS;
      updateRows();
    },
    async open() {
      close();
      if (!scope) return;
      const pending = new AbortController(); request = pending;
      status.textContent = uiText('sharing.loadingOthers'); status.hidden = false;
      try {
        const choices = parseChoices(await options.fetch(scope.sessionId, scope.key, pending.signal,scope.viewStamp));
        if (pending.signal.aborted) return;
        status.hidden = choices.length > 0;
        status.textContent = uiText('sharing.noOthers');
        const windows = new Map<string, number>();
        for (const choice of choices) {
          const { tabId, windowId, documentId, url, targetStamp, targetRevision } = choice;
          const windowNumber = windows.get(windowId) ?? windows.size + 1;
          windows.set(windowId, windowNumber);
          const label = document.createElement('label'); label.className = 'tab-choice'; label.title = url;
          const name = document.createElement('span'); name.textContent = uiText('sharing.otherWindow', {0: choice.title || new URL(url).hostname, 1: windowNumber});
          const checkbox = document.createElement('input'); checkbox.type = 'checkbox'; checkbox.dataset.tabId = tabId;
          checkbox.addEventListener('change', () => {
            if (rows.get(tabId)?.checkbox !== checkbox || checkbox.disabled) return;
            if (checkbox.checked) selected.set(tabId, { choice, reference: Object.freeze({ tabId, windowId, documentId, url, targetStamp, targetRevision }) });
            else selected.delete(tabId);
            changed();
          });
          label.append(pageIcon(document), name, checkbox); rows.set(tabId, { choice, checkbox }); list.append(label);
        }
        updateRows();
      } catch {
        if (!pending.signal.aborted) status.textContent = uiText('sharing.listUnavailable');
      }
    },
    count: () => selected.size,
    directoryFull,
    full,
    overLimit: () => selected.size > MAX_SHARED_TABS || localCount + selected.size > directoryLimit,
    references: () => [...selected.values()].map(entry => entry.reference),
    accept(sent: readonly LinkedReadSelection[]) {
      for (const ref of sent) if (selected.get(ref.tabId)?.reference === ref) selected.delete(ref.tabId);
      renderPreview(); updateRows();
    },
  };
}
