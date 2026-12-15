import {uiText} from '../ui-locale.ts';
import {icon} from './icons.ts';
import type {WorkspacePage} from '../browser/workspace.ts';
import {parseWorkspaceList} from '../browser/workspace.ts';
import {parseWorkspacePreview, type WorkspacePreviewQuery, type WorkspacePreviewResult} from '../browser/workspace-preview.ts';

interface Scope {sessionId: string; stamp: string; targetIds: readonly string[]}
/** Disposable UI view. The Native endpoint, not this card, owns page access. */
export function createWorkspacePreview(document: Document, port: {
  request(scope: Scope, query: WorkspacePreviewQuery, signal: AbortSignal): Promise<WorkspacePreviewResult>;
}) {
  const element = document.createElement('section'); element.className = 'workspace-preview'; element.hidden = true;
  const header = document.createElement('div'); header.className = 'workspace-preview-header';
  const title = document.createElement('strong'); title.textContent = uiText('browser.name');
  const detail = document.createElement('span'); detail.className = 'workspace-preview-title';
  const heading = document.createElement('div'); heading.append(title, detail); header.append(icon(document, 'page'), heading);
  const refresh = document.createElement('button'); refresh.type = 'button'; refresh.className = 'workspace-preview-refresh action-icon';
  refresh.setAttribute('aria-label', uiText('workspace.refreshPage')); refresh.title = uiText('workspace.refresh'); refresh.append(icon(document, 'retry'));
  header.append(refresh);
  const open = document.createElement('button'); open.type = 'button'; open.className = 'workspace-preview-open'; open.disabled = true;
  open.setAttribute('aria-label', uiText('workspace.openTab'));
  const image = document.createElement('img'); image.alt = uiText('workspace.preview'); image.hidden = true;
  const placeholder = document.createElement('span'); placeholder.className = 'workspace-preview-placeholder'; placeholder.textContent = uiText('workspace.loadingPreview');
  const label = document.createElement('span'); label.className = 'workspace-preview-open-label'; label.textContent = uiText('tab.open');
  open.append(image, placeholder, label); element.append(header, open);
  let scope: Scope | undefined, scopeKey = '', active = false, running = false, disposed = false;
  let controller: AbortController | undefined, timer: ReturnType<typeof setTimeout> | undefined;
  let generation = 0, page: WorkspacePage | undefined, url: string | undefined;
  let remainingRetries = 2;
  const visible = () => document.visibilityState !== 'hidden';
  function clearImage() {
    image.removeAttribute('src'); image.hidden = true;
    placeholder.hidden = false; placeholder.textContent = uiText('workspace.loadingPreview');
    if (url) URL.revokeObjectURL(url); url = undefined;
  }
  function stop() {++generation; controller?.abort(); controller = undefined; if (timer !== undefined) clearTimeout(timer); timer = undefined;}
  function unavailable() {
    clearImage(); placeholder.hidden = false; placeholder.textContent = uiText('workspace.previewUnavailable');
    element.hidden = !scope; open.disabled = !page;
  }
  async function load(show?: WorkspacePage) {
    if (!scope || disposed || !visible() || controller) return;
    const owner = scope, epoch = generation, request = controller = new AbortController();
    const current = () => !disposed && scope === owner && generation === epoch && !request.signal.aborted;
    let succeeded = false, listed = false;
    try {
      let target = show;
      if (!target) {
        const listing = parseWorkspaceList(await port.request(owner, {operation: 'list'}, request.signal));
        if (!current()) return;
        if (!listing) {page = undefined; unavailable(); return;}
        listed = true;
        target = owner.targetIds.toReversed().map(id => listing.pages.find(row => row.targetId === id)).find(row => row);
        if (target?.targetId !== page?.targetId || target?.targetStamp !== page?.targetStamp) clearImage();
        page = target; element.hidden = !target; open.disabled = !target;
        if (!target) {detail.textContent = ''; unavailable(); return;}
        detail.textContent = target.title || uiText('workspace.tab');
      }
      const query = {operation: show ? 'show' : 'capture', targetId: target.targetId, targetStamp: target.targetStamp} as const;
      const result = parseWorkspacePreview(await port.request(owner, query, request.signal), query);
      if (!current()) return;
      if (!result) {unavailable(); return;}
      succeeded = true;
      if (!show && 'data' in result) {
        const bytes = Uint8Array.from(atob(result.data), ch => ch.charCodeAt(0));
        const next = URL.createObjectURL(new Blob([bytes], {type: 'image/jpeg'}));
        clearImage(); url = next; image.src = next; image.hidden = false; placeholder.hidden = true;
      }
    } catch {
      if (current()) {if (!show && !listed) page = undefined; unavailable();}
    } finally {
      if (controller === request) controller = undefined;
      if (current() && active && (running || !show && !succeeded && remainingRetries-- > 0))
        timer = setTimeout(() => {timer = undefined; void load();}, running ? 1000 : 500);
    }
  }
  open.addEventListener('click', () => {
    // Show the page currently represented by this card, never another URL match
    // or a new candidate discovered after the user's click.
    if (!scope || disposed || !page) return;
    const shown = page; stop(); void load(shown);
  });
  image.addEventListener('error', () => {if (!disposed) unavailable();});
  refresh.addEventListener('click', () => {if (!scope || disposed) return; stop(); remainingRetries = 2; void load();});
  const visibility = () => {stop(); remainingRetries = 2; if (visible() && active) void load();};
  document.addEventListener('visibilitychange', visibility);
  return {element,
    update(value: Scope | undefined, refresh: boolean, isRunning: boolean) {
      const key = value ? JSON.stringify([value.sessionId, value.stamp, value.targetIds]) : '';
      if (key === scopeKey && active === refresh && running === isRunning) return;
      const sameTarget = key === scopeKey;
      stop(); remainingRetries = 2; scopeKey = key; scope = value; active = refresh; running = isRunning;
      if (!sameTarget || !value) {clearImage(); page = undefined; open.disabled = true; element.hidden = true;}
      if (value && active && visible()) void load();
    },
    dispose() {if (disposed) return; disposed = true; stop(); clearImage(); document.removeEventListener('visibilitychange', visibility); element.remove();},
  };
}
