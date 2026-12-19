import {uiText} from '../ui-locale.ts';
import type { SessionBinding, ISessions } from '@deepseek-ai/dsh-api-session-controller/client';
import type { ModelCatalog, ModelCatalogModel } from '@deepseek-ai/dsh-api-settings-controller/types';
import type { ModelSelection } from '@deepseek-ai/dsh-api-session-controller/types';
import type {} from '@deepseek-ai/dsh-api-session-controller/remote';
import type {} from '@deepseek-ai/dsh-api-settings-controller/remote';
import { icon } from './icons.ts';
import { AssistantUiError, modelSelectionFailure } from './error-notice.ts';
import {createReasoningControl, isThinkingToggle, reasoningLabel} from './reasoning-control.ts';
import {continuationInbox} from './input-delivery.ts';

// Confirmation includes the Host's optional 15s metadata lookup and delivery
// of its official receipt/projection. Feedback is earlier than send failure.
const SELECTION_NOTICE_MS = 10_000, SELECTION_CONFIRMATION_MS = 30_000;

/** The view stages preferences; only an explicit send may commit them. */
export function createModelPicker(options: {
  catalog: import('./client.ts').AssistantClientServices['catalog'];
  button: HTMLButtonElement; panel: HTMLElement; sessions: ISessions;
  busy(): boolean; available(): boolean; changed(): void; opened(): void;
  openSettings?: () => Promise<void>;
}) {
  const { button, panel } = options; const document = button.ownerDocument; const window = document.defaultView!;
  let binding: SessionBinding | undefined, catalog: ModelCatalog | undefined, loading: Promise<void> | undefined;
  let catalogGeneration = 0;
  let removeProjection: (() => void) | undefined, disposed = false, failure = false;
  const pending = new Map<string, (error?: AssistantUiError) => void>();
  const selectionDrafts = new Map<string, ModelSelection>();
  const waiting = new Set<string>();
  const choices = new Map<string, HTMLButtonElement>();
  const groups = new Map<string, HTMLElement>();
  const search = document.createElement('input'); search.type = 'search'; search.className = 'model-search';
  search.placeholder = uiText('model.searchPlaceholder'); search.setAttribute('aria-label', uiText('model.search')); search.autocomplete = 'off';
  const list = document.createElement('div'); list.className = 'model-list'; list.setAttribute('role', 'menu'); list.setAttribute('aria-label', uiText('model.name'));
  const extras = document.createElement('div'); extras.setAttribute('role', 'menu'); extras.setAttribute('aria-label', uiText('model.options'));
  const configure = document.createElement('button'); configure.type = 'button'; configure.className = 'menu-row model-configure';
  configure.append(icon(document, 'edit'), document.createTextNode(uiText('model.configureCustom'))); configure.hidden = !options.openSettings;
  configure.addEventListener('click', () => {
    if (!options.openSettings || configure.disabled || panel.hidden) return;
    configure.disabled = true; close(true);
    void options.openSettings().finally(() => { if (!disposed) configure.disabled = false; });
  });
  const detail = document.createElement('div'); detail.id = 'model-details'; detail.hidden = true;
  const modelLink = document.createElement('button'); modelLink.id = 'model-select'; modelLink.type = 'button'; modelLink.className = 'model-select';
  const modelLinkName = document.createElement('span');
  modelLink.setAttribute('aria-label', uiText('model.choose')); modelLink.append(modelLinkName, icon(document, 'chevron'));
  const back = document.createElement('button'); back.id = 'model-back'; back.type = 'button'; back.className = 'menu-row model-back'; back.textContent = uiText('common.back'); back.hidden = true;
  const effortLabel = document.createElement('span'); effortLabel.id = 'model-effort'; effortLabel.className = 'model-effort'; effortLabel.hidden = true;
  const buttonName = button.querySelector('span') ?? document.createElement('span');
  if (!buttonName.parentNode) button.prepend(buttonName);
  buttonName.classList.add('model-name'); button.insertBefore(effortLabel, button.querySelector('svg'));
  let mode: 'details'|'models' = 'models';
  panel.setAttribute('aria-label', uiText('model.andReasoning')); panel.append(detail, back, search, list, extras, configure);
  let menuFocusKey: string | undefined;
  panel.tabIndex = -1;
  const sameRoute = (a: ModelSelection | undefined, b: ModelSelection) => a?.provider === b.provider && a.model === b.model;
  const same = (a: ModelSelection | undefined, b: ModelSelection) => sameRoute(a, b) && a?.reasoningEffort === b.reasoningEffort;
  const modelOf = (selection: ModelSelection | undefined) => catalog?.groups.find(group => group.id === selection?.provider)?.models.find(model => model.id === selection?.model);
  const hasRange = (model: ModelCatalogModel | undefined) => (model?.reasoning?.efforts.length ?? 0) >= 2;
  const effortOf = (selection: ModelSelection | undefined) => selection?.reasoningEffort ?? modelOf(selection)?.reasoning?.defaultEffort;
  const reasoning = createReasoningControl({container: detail, caption: modelLink, change: stageEffort});
  modelLink.addEventListener('click', () => {mode = 'models'; reasoning.close(); render(); if (document.hasFocus()) search.focus({preventScroll: true});});
  back.addEventListener('click', () => {mode = 'details'; render(); if (document.hasFocus()) reasoning.focus();});
  function officialSelection(owner: SessionBinding): ModelSelection | undefined {
    const projection = owner.session.projections.faceOf('modelSelection').getSnapshot() as { next?: ModelSelection | null; lastUsed?: ModelSelection | null } | undefined;
    return projection?.next ?? projection?.lastUsed ?? (owner === binding ? catalog?.default : undefined);
  }
  function selected(): ModelSelection | undefined {
    return binding ? officialSelection(binding) : undefined;
  }
  function captureSelection(owner: SessionBinding): ModelSelection | undefined {
    const draft = selectionDrafts.get(owner.sessionId);
    // Inbox acceptance and this projection can arrive in separate frames.
    // A confirmed identical choice is no longer an outstanding preference.
    if (draft && same(officialSelection(owner), draft)) {selectionDrafts.delete(owner.sessionId); return;}
    return draft;
  }
  function staged(): ModelSelection | undefined {
    const current = selected(), draft = binding && captureSelection(binding);
    if (!draft || !current) return current;
    return draft;
  }
  function stageEffort(selection: ModelSelection) {
    if (disposed || !binding || button.disabled || !sameRoute(staged(), selection)
      || !modelOf(selection)?.reasoning?.efforts.some(level => level.id === selection.reasoningEffort)) return;
    if (same(selected(), selection)) selectionDrafts.delete(binding.sessionId);
    else selectionDrafts.set(binding.sessionId, {...selection});
    render(); options.changed();
  }
  function close(restore = false) {
    reasoning.close();
    menuFocusKey = undefined;
    const owned = panel.contains(document.activeElement); panel.hidden = true; button.setAttribute('aria-expanded', 'false');
    if (restore && owned && document.hasFocus()) (!button.disabled ? button : document.getElementById('input'))?.focus({ preventScroll: true });
  }
  function position() {
    const rect = button.getBoundingClientRect();
    const width = Math.min(mode === 'details' ? 264 : 230, window.innerWidth - 24);
    panel.style.width = `${width}px`;
    panel.style.right = `${Math.min(Math.max(12, window.innerWidth - rect.right), Math.max(12, window.innerWidth - width - 12))}px`;
    panel.style.bottom = `${Math.max(12, window.innerHeight - rect.top + 6)}px`;
    panel.style.maxHeight = `${Math.max(100, Math.min(336, rect.top - 20))}px`;
  }
  function reconcile(parent: HTMLElement, children: HTMLElement[]) {
    children.forEach((child, index) => { if (parent.children[index] !== child) parent.insertBefore(child, parent.children[index] ?? null); });
    for (const child of [...parent.children]) if (!children.includes(child as HTMLElement)) child.remove();
  }
  function render() {
    if (disposed) return;
    const selection = staged(), official = selected();
    const model = modelOf(selection);
    const switching = !!binding && pending.has(binding.sessionId);
    button.setAttribute('aria-busy', String(switching));
    const name = (model?.name || selection?.model || '').trim();
    const configureNow = needsConnection();
    const fallback = failure || catalog?.failures.length ? uiText('model.listUnavailable') :
      !catalog ? uiText('model.reading') : configureNow ? uiText('model.configure') :
      catalog.groups.some(group => group.models.length) ? uiText('model.choose') : uiText('model.notConfigured');
    buttonName.textContent = configureNow ? fallback : name || fallback;
    button.classList.toggle('configure-model', configureNow);
    if (configureNow) button.removeAttribute('aria-haspopup');
    else button.setAttribute('aria-haspopup', 'dialog');
    button.disabled = !binding || !catalog && !failure || !options.available() || options.busy() || pending.has(binding.sessionId);
    const nextSelection = staged();
    const effort = effortOf(nextSelection);
    effortLabel.hidden = !model?.reasoning || !effort || isThinkingToggle(model);
    effortLabel.textContent = effortLabel.hidden ? '' : reasoningLabel(model, effort);
    effortLabel.dataset.staged = String(!!nextSelection && !same(official, nextSelection));
    const label = !selection || !name || configureNow ? fallback : effortLabel.hidden ?
      uiText('model.switch', {'0': name}) :
      uiText('model.reasoningDescription', {'0': name, '1': !same(official, selection) ? uiText('model.nextSend') : uiText('common.current'), '2': effortLabel.textContent});
    button.setAttribute('aria-label', label);
    button.title = label;
    modelLinkName.textContent = model?.name ?? selection?.model ?? '';
    modelLink.title = model?.name ?? selection?.model ?? uiText('model.choose');
    reasoning.update(nextSelection, model, button.disabled);
    if (button.disabled && !panel.hidden) close();
    if (button.disabled && document.activeElement === button && document.hasFocus()) document.getElementById('input')?.focus({ preventScroll: true });
    if (panel.hidden) return;
    if (!hasRange(model)) mode = 'models';
    panel.dataset.view = mode;
    const modelsVisible = mode === 'models';
    search.hidden = list.hidden = !modelsVisible;
    configure.hidden = !modelsVisible || !options.openSettings;
    back.hidden = !modelsVisible || !hasRange(model);
    if (!modelsVisible) {
      extras.hidden = true; reasoning.open(); position(); return;
    }
    reasoning.close();
    // Preserve menu keyboard focus through projection and connection updates.
    const ownedFocus = panel.contains(document.activeElement);
    const active = document.activeElement as HTMLElement | null;
    if (ownedFocus && active !== panel) menuFocusKey = active === search ? 'search' : active === back ? 'back' : active === configure ? 'configure'
      : active?.dataset.modelKey;
    const children: HTMLElement[] = [], extraChildren: HTMLElement[] = [];
    if (catalog && selection && !model && binding && selectionDrafts.has(binding.sessionId)) {
      const hint = document.createElement('p'); hint.className = 'model-picker-hint';
      hint.textContent = uiText('model.selectionUnavailable'); children.push(hint);
    }
    const query = search.value.trim().toLocaleLowerCase();
    const wanted = new Set<string>();
    if (!catalog) {
      const hint = document.createElement('p'); hint.className = 'model-picker-hint';
      hint.textContent = failure ? uiText('model.listUnavailable') : uiText('model.loading'); children.push(hint);
    }
    if (catalog?.failures.length) {
      const hint = document.createElement('p'); hint.className = 'model-picker-hint';
      hint.textContent = uiText('model.connectionUnavailable'); children.push(hint);
    }
    if (catalog && !catalog.groups.length && !catalog.failures.length) {
      const hint = document.createElement('p'); hint.className = 'model-picker-hint';
      hint.textContent = uiText('model.setupRequired'); children.push(hint);
    }
    for (const group of catalog?.groups ?? []) {
      const visible = group.models.filter(model => !query || [group.name, model.name, model.id].some(text => text.toLocaleLowerCase().includes(query)));
      if (!visible.length) continue;
      let section = groups.get(group.id);
      if (!section) { section = document.createElement('div'); section.className = 'model-group'; section.setAttribute('role', 'group'); groups.set(group.id, section); }
      section.setAttribute('aria-label', group.name);
      let heading = section.querySelector<HTMLElement>('.model-group-name');
      if (!heading) { heading = document.createElement('p'); heading.className = 'model-group-name'; heading.setAttribute('role', 'presentation'); }
      heading.textContent = group.name; heading.title = group.name;
      const rows: HTMLElement[] = [heading];
      for (const model of visible) {
      const value = { provider: group.id, model: model.id };
      const key = `${group.id}/${model.id}`;
      wanted.add(key);
      let choice = choices.get(key);
      if (!choice) {
        choice = document.createElement('button'); choice.type = 'button'; choice.className = 'model-choice';
        choice.setAttribute('role', 'menuitemradio'); choice.dataset.modelKey = key;
        choice.append(document.createElement('span'), icon(document, 'check'));
        const row = choice;
        choice.addEventListener('click', () => {
          if (!row.isConnected || row.disabled || panel.hidden || mode !== 'models') return;
          if (sameRoute(staged(), value)) { close(true); return; }
          // A different model starts with its own service default. Carrying the
          // previous switch state would turn hy4's default-on into explicit off.
          if (binding) {
            if (sameRoute(selected(), value)) selectionDrafts.delete(binding.sessionId);
            else selectionDrafts.set(binding.sessionId, value);
            close(true); render(); options.changed();
          }
        });
        choices.set(key, choice);
      }
      choice.setAttribute('aria-checked', String(sameRoute(selection, value)));
      choice.disabled = button.disabled;
      const label = choice.querySelector('span')!; label.textContent = model.name; label.title = model.id;
      rows.push(choice);
      }
      reconcile(section, rows); children.push(section);
    }
    if (catalog?.groups.length && !wanted.size) {
      const hint = document.createElement('p'); hint.className = 'model-picker-hint'; hint.textContent = uiText('model.noMatch'); children.push(hint);
    }
    if (failure || catalog?.failures.length) {
      const retry = document.createElement('button'); retry.type = 'button'; retry.className = 'menu-row'; retry.textContent = uiText('model.reload');
      retry.setAttribute('role', 'menuitem'); retry.addEventListener('click', () => { void load(true); }); extraChildren.push(retry);
    }
    // Reconcile existing choices rather than replacing focused model rows.
    reconcile(list, children); reconcile(extras, extraChildren); extras.hidden = !extraChildren.length;
    for (const key of choices.keys()) if (!wanted.has(key)) { choices.get(key)!.remove(); choices.delete(key); }
    position();
    if (ownedFocus && document.hasFocus()) {
      const target = menuFocusKey === 'search' ? search : menuFocusKey === 'back' ? back : menuFocusKey === 'configure' ? configure
        : [...panel.querySelectorAll<HTMLButtonElement>('[data-model-key]')].find(row => row.dataset.modelKey === menuFocusKey);
      (target && !target.disabled ? target : search).focus({ preventScroll: true });
    }
  }
  async function load(force = false) {
    if (loading) return loading;
    if (!binding || disposed || catalog && !force) return;
    const generation = ++catalogGeneration; failure = false;
    loading = (async () => {
      try {
        const result = await options.catalog();
        if (disposed || generation !== catalogGeneration) return;
        if (!result.ok) throw new Error(result.error.message);
        catalog = result.value;
      } catch { if (!disposed && generation === catalogGeneration) failure = true; }
      finally { if (generation === catalogGeneration) { loading = undefined; render(); options.changed(); } }
    })();
    return loading;
  }
  /** Idle send preparation uses the official selection receipt and projection. */
  function saveSelection(source: SessionBinding, selection: ModelSelection): Promise<void> {
    if (disposed || pending.has(source.sessionId)) return Promise.reject(new AssistantUiError('MODEL_SELECTION_UNAVAILABLE'));
    const retained = options.sessions.retain(source.sessionId, { source: 'assistantView' });
    const outcome = Promise.withResolvers<void>();
    let remove = () => {}, acknowledged = false, submitted = false;
    let noticeTimer: number | undefined, confirmationTimer: number | undefined;
    let confirm = () => {};
    const clearFeedback = () => {
      if (pending.get(source.sessionId) === finish) waiting.delete(source.sessionId);
      if (noticeTimer !== undefined) window.clearTimeout(noticeTimer);
      if (confirmationTimer !== undefined) window.clearTimeout(confirmationTimer);
      noticeTimer = confirmationTimer = undefined;
    };
    const finish = (error?: AssistantUiError) => {
      if (pending.get(source.sessionId) !== finish) return;
      clearFeedback(); pending.delete(source.sessionId); remove(); retained.release();
      if (error) outcome.reject(error); else outcome.resolve();
      if (!disposed) { render(); options.changed(); }
    };
    pending.set(source.sessionId, finish); options.changed(); render();
    // Keep the configuration transaction fenced until its official outcome.
    // Abandoning this send wait never grants permission to replay it later.
    noticeTimer = window.setTimeout(() => {
      if (disposed || pending.get(source.sessionId) !== finish) return;
      waiting.add(source.sessionId);
      if (binding?.sessionId === source.sessionId) options.changed();
    }, SELECTION_NOTICE_MS);
    confirmationTimer = window.setTimeout(() => {
      if (disposed || pending.get(source.sessionId) !== finish) return;
      clearFeedback();
      outcome.reject(new AssistantUiError('MODEL_SELECTION_UNCONFIRMED'));
      if (binding?.sessionId === source.sessionId) options.changed();
    }, SELECTION_CONFIRMATION_MS);
    void (async () => { try {
      const owner = await retained.ready;
      if (disposed || pending.get(source.sessionId) !== finish) return;
      const face = owner.session.projections.faceOf('modelSelection');
      confirm = () => {
        const value = face.getSnapshot() as { next?: ModelSelection | null; lastUsed?: ModelSelection | null } | undefined;
        if (acknowledged && same(value?.next ?? value?.lastUsed ?? undefined, selection)) finish();
      };
      remove = face.subscribe(confirm); submitted = true;
      const result = await owner.ctx.remote.session.selectModel({ sessionId: source.sessionId, ...selection });
      if (!result.ok) {
        // These Host refusals precede the write; transport failures may lose a receipt.
        if (['session/agent-busy', 'session/model-unavailable', 'gateway/bad-request', 'gateway/forbidden'].includes(result.error.code)) finish(modelSelectionFailure(result.error, true));
        throw result.error;
      }
      acknowledged = true; confirm();
    } catch (error) {
      const failure = modelSelectionFailure(error, submitted);
      clearFeedback();
      if (!submitted) finish(failure); else { acknowledged = true; confirm(); }
      outcome.reject(failure);
    } finally {
      if (!disposed) { render(); options.changed(); }
    } })();
    return outcome.promise;
  }
  /** Staging never reconfigures queued work; active Send owns its handoff. */
  function selectionReady(owner: SessionBinding) {
    return !selectionDrafts.has(owner.sessionId) || owner.session.getSnapshot().running || continuationInbox(owner) !== 'blocked';
  }
  function confirmedSelection(owner: SessionBinding, draft: ModelSelection) {
    if (disposed || !same(officialSelection(owner), draft)) return;
    if (selectionDrafts.get(owner.sessionId) === draft) selectionDrafts.delete(owner.sessionId);
    if (binding?.sessionId === owner.sessionId) {++catalogGeneration; loading = undefined; void load(true);}
    render(); options.changed();
  }
  async function applySelection(owner: SessionBinding, draft = selectionDrafts.get(owner.sessionId)) {
    if (!draft || owner.session.getSnapshot().running) return;
    const inbox = continuationInbox(owner);
    if (inbox === 'pending') return;
    const current = officialSelection(owner);
    const failure = () => new AssistantUiError(sameRoute(current, draft) ? 'REASONING_NOT_APPLIED' : 'MODEL_SELECTION_UNCONFIRMED');
    if (inbox === 'blocked') throw failure();
    if (!current || !modelOf(draft) || draft.reasoningEffort !== undefined && !modelOf(draft)?.reasoning?.efforts.some(level => level.id === draft.reasoningEffort)) throw failure();
    try { if (!same(current, draft)) await saveSelection(owner, draft); }
    catch (error) { throw sameRoute(current, draft) ? failure() : error instanceof AssistantUiError ? error : modelSelectionFailure(error, true); }
    if (disposed || !same(officialSelection(owner), draft)) throw failure();
    confirmedSelection(owner, draft);
  }
  // 仅成功读取到空列表时直达设置。服务故障仍可从列表重试。
  function needsConnection() {
    return !!options.openSettings && !!catalog && !failure &&
      !catalog.failures.length && !catalog.groups.some(group => group.models.length);
  }
  const toggle = () => {
    if (button.disabled) return;
    if (needsConnection() && options.openSettings && panel.hidden) {
      if (configure.disabled) return;
      configure.disabled = true;
      void options.openSettings().finally(() => { if (!disposed) configure.disabled = false; });
      return;
    }
    if (!panel.hidden) { close(true); return; }
    options.opened(); search.value = ''; mode = hasRange(modelOf(staged())) ? 'details' : 'models';
    panel.hidden = false; button.setAttribute('aria-expanded', 'true'); render(); void load(true);
    if (document.hasFocus()) {if (mode === 'details') reasoning.focus(); else search.focus({preventScroll: true});}
  };
  const outside = (event: Event) => {
    // A projection render may replace the clicked row before this event bubbles.
    // Its original path still proves that the click originated inside the menu.
    const path = event.composedPath();
    if (!panel.hidden && !path.includes(panel) && !path.includes(button)
      && !panel.contains(event.target as Node) && !button.contains(event.target as Node)) close();
  };
  const key = (event: KeyboardEvent) => {
    if (panel.hidden || !panel.contains(event.target as Node) && event.target !== button) return;
    if (event.isComposing) return;
    if (event.key === 'Escape') { event.preventDefault(); close(true); return; }
    if (mode !== 'models' || (event.target as HTMLElement).matches('input[type=range]')) return;
    if (event.target === search && ['Home', 'End', 'ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    const rows = [...(back.hidden ? [] : [back]), search, ...list.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'),
      ...extras.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'), ...(configure.hidden ? [] : [configure])]; if (!rows.length) return;
    const index = rows.indexOf(document.activeElement as HTMLButtonElement);
    event.preventDefault();
    const target = rows[event.key === 'Home' ? 0 : event.key === 'End' ? rows.length - 1 : (index + (event.key === 'ArrowUp' ? -1 : 1) + rows.length) % rows.length]!;
    target.focus({ preventScroll: true });
    if (list.contains(target)) target.scrollIntoView?.({block: 'nearest'});
  };
  search.addEventListener('input', render);
  button.addEventListener('click', toggle); document.addEventListener('click', outside); document.addEventListener('focusin', outside); panel.addEventListener('keydown', key); button.addEventListener('keydown', key); window.addEventListener('resize', position);
  const needsConfiguration = () => !loading && !failure && !!catalog && catalog.failures.length === 0
    && catalog.routableProviders.length === 0 && !catalog.groups.some(group => group.models.length > 0);
  // Settings opens in a separate tab. Its save does not focus this side panel.
  // Only watch first setup, never send a probe or submit the retained draft.
  let setupTimer: number | undefined;
  function stopSetupWatch() {
    window.clearTimeout(setupTimer);
    setupTimer = undefined;
  }
  function watchFirstSetup() {
    if (disposed || !binding || !needsConfiguration()) return;
    stopSetupWatch();
    const owner = binding;
    const until = Date.now() + 120_000;
    const check = async () => {
      if (disposed || owner !== binding || !needsConfiguration()) return;
      if (document.visibilityState !== 'hidden') await load(true);
      if (!disposed && owner === binding && !failure && needsConfiguration() && Date.now() < until && setupTimer === ticket)
        setupTimer = ticket = window.setTimeout(() => { void check(); }, 2000);
    };
    let ticket = window.setTimeout(() => { void check(); }, 2000);
    setupTimer = ticket;
  }
  const refresh = () => { if (document.visibilityState !== 'hidden') void load(true); };
  const blur = () => close();
  window.addEventListener('focus', refresh); window.addEventListener('blur', blur);
  return {
    selection: selected,
    applySelection, selectionReady, confirmedSelection,
    captureSelection,
    needsConfiguration, watchFirstSetup,
    ready(mode: 'next'|'current' = 'next') { const selection = mode === 'current' ? selected() : staged(); return !!selection?.provider && !!modelOf(selection) && !!binding && (mode === 'current' || selectionReady(binding)); },
    pending: (id: string) => pending.has(id),
    pendingNotice: (id: string) => pending.has(id) && waiting.has(id) ? uiText('model.confirming') : undefined,
    update: render, close,
    bind(next: SessionBinding | undefined) {
      stopSetupWatch(); close(); removeProjection?.(); ++catalogGeneration; loading = undefined; catalog = undefined; failure = false; binding = next;
      removeProjection = next?.session.projections.faceOf('modelSelection').subscribe(render); render(); void load(true);
    },
    dispose() { stopSetupWatch(); disposed = true; for (const finish of [...pending.values()]) finish(new AssistantUiError('MODEL_SELECTION_UNAVAILABLE')); selectionDrafts.clear(); close(); reasoning.dispose(); removeProjection?.(); button.removeEventListener('click', toggle); document.removeEventListener('click', outside); document.removeEventListener('focusin', outside); panel.removeEventListener('keydown', key); button.removeEventListener('keydown', key); window.removeEventListener('resize', position); window.removeEventListener('focus', refresh); window.removeEventListener('blur', blur); },
  };
}
