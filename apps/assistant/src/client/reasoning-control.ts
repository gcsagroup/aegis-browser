import type { ModelCatalogModel } from '@deepseek-ai/dsh-api-settings-controller/types';
import type { ModelSelection } from '@deepseek-ai/dsh-api-session-controller/types';
import {uiText} from '../ui-locale.ts';

export function isThinkingToggle(model: ModelCatalogModel | undefined): boolean {
  const levels = model?.reasoning?.efforts;
  return levels?.length === 2 && ['off', 'medium'].every(id => levels.some(level => level.id === id));
}

export function reasoningLabel(model: ModelCatalogModel | undefined, id: string | undefined): string {
  if (isThinkingToggle(model)) {
    if (id === 'off') return 'Off';
    if (id === 'medium') return 'On';
  }
  const names = {off: 'reasoning.off', none: 'reasoning.off', minimal: 'reasoning.minimal', low: 'reasoning.low',
    medium: 'reasoning.medium', high: 'reasoning.high', xhigh: 'reasoning.extraHigh', max: 'reasoning.max'} as const;
  if (!id) return uiText('common.default');
  if (Object.hasOwn(names, id)) return uiText(names[id as keyof typeof names]);
  return model?.reasoning?.efforts.find(level => level.id === id)?.name ?? id;
}

/** Embedded presentation only. The model picker owns the one popup, focus,
 * draft preference and official transaction. Native range owns pointer motion.
 * CodeBuddy interaction: continuous input, nearest tier on release, no close. */
export function createReasoningControl(options: {
  container: HTMLElement; caption: HTMLElement; change(selection: ModelSelection): void;
}) {
  const {container} = options, document = container.ownerDocument;
  let selection: ModelSelection | undefined, model: ModelCatalogModel | undefined;
  let disabled = true, visible = false, disposed = false, committing = false, generation = 0, key = '';
  let range: HTMLInputElement | undefined;
  let gesture: {generation: number; selection: ModelSelection} | undefined;
  const available = () => !!selection && (model?.reasoning?.efforts.length ?? 0) >= 2;
  function close() {visible = false; container.hidden = true; gesture = undefined; ++generation;}
  function mount() {
    ++generation; gesture = undefined;
    const version = generation, levels = model!.reasoning!.efforts;
    const slider = document.createElement('input'); slider.type = 'range'; slider.id = 'reasoning-range';
    slider.min = '0'; slider.max = String(levels.length - 1); slider.step = 'any'; slider.setAttribute('aria-label', uiText('reasoning.strength'));
    const control = document.createElement('div'); control.className = 'reasoning-control';
    const track = document.createElement('div'); track.className = 'reasoning-track'; track.setAttribute('aria-hidden', 'true');
    const ticks = document.createElement('div'); ticks.className = 'reasoning-ticks'; ticks.setAttribute('role', 'group'); ticks.setAttribute('aria-label', uiText('reasoning.level'));
    ticks.style.setProperty('--interval-count', String(levels.length - 1));
    const active = () => !disposed && visible && !disabled && generation === version && range === slider && slider.isConnected;
    const currentIndex = () => levels.findIndex(level => level.id === (selection?.reasoningEffort ?? model?.reasoning?.defaultEffort));
    const position = () => Math.min(levels.length - 1, Math.max(0, slider.valueAsNumber));
    const paint = (raw: number) => {
      const index = raw < 0 ? -1 : Math.round(raw), level = levels[index];
      const text = level ? reasoningLabel(model, level.id) : uiText('common.default');
      control.dataset.reasoningTone = level?.id ?? 'default';
      slider.dataset.unset = String(!level); slider.setAttribute('aria-valuetext', level ? text : uiText('reasoning.unspecified'));
      track.style.setProperty('--reasoning-progress', `${raw < 0 ? 0 : raw / (levels.length - 1) * 100}%`);
      for (const [at, tick] of [...ticks.children].entries()) {
        tick.setAttribute('aria-pressed', String(at === index)); (tick as HTMLElement).dataset.active = String(at === index);
        (track.children[at] as HTMLElement).dataset.filled = String(raw >= 0 && at <= raw);
      }
    };
    const begin = () => {if (active() && !gesture) gesture = {generation, selection: {...selection!}};};
    let pointer: number | undefined, keyboard: string | undefined;
    let pointerOrigin = {x: 0, y: 0}, pointerMoved = false;
    const commit = () => {
      const pending = gesture; gesture = undefined; pointer = undefined; keyboard = undefined; control.dataset.dragging = 'false';
      if (!active() || !pending || pending.generation !== generation) return;
      const index = Math.round(position()), level = levels[index]; if (!level) return;
      slider.value = String(index); paint(index);
      if (level.id === selection?.reasoningEffort) return;
      committing = true;
      try {options.change({...pending.selection, reasoningEffort: level.id});} finally {committing = false;}
    };
    const rollback = () => {
      gesture = undefined; pointer = undefined; keyboard = undefined; control.dataset.dragging = 'false';
      const index = currentIndex(); slider.value = String(Math.max(0, index)); paint(index);
    };
    for (const [index, level] of levels.entries()) {
      const at = `${index / (levels.length - 1) * 100}%`;
      const marker = document.createElement('i'); marker.style.left = at; track.append(marker);
      const tick = document.createElement('button'); tick.type = 'button'; tick.dataset.effort = level.id;
      tick.textContent = tick.title = reasoningLabel(model, level.id); tick.style.left = at; ticks.append(tick);
      tick.addEventListener('click', () => {if (!active()) return; begin(); slider.value = String(index); commit();});
    }
    range = slider; control.append(track, slider); container.replaceChildren(options.caption, control, ticks);
    const index = currentIndex(); slider.value = String(Math.max(0, index)); paint(index);
    slider.addEventListener('pointerdown', event => {
      if (event.button !== 0 || event.isPrimary === false || !active()) return;
      begin(); pointer = event.pointerId; pointerOrigin = {x: event.clientX, y: event.clientY}; pointerMoved = false; control.dataset.dragging = 'true';
    });
    slider.addEventListener('pointermove', event => {
      if (pointer === event.pointerId && Math.hypot(event.clientX - pointerOrigin.x, event.clientY - pointerOrigin.y) > 3) pointerMoved = true;
    });
    slider.addEventListener('input', () => {
      if (!active()) return;
      begin();
      // A track tap into another tier goes straight there. Genuine dragging
      // remains continuous; a same-tier miss keeps its existing return motion.
      if (pointer !== undefined && !pointerMoved && Math.round(position()) !== currentIndex()) slider.value = String(Math.round(position()));
      paint(position());
    });
    slider.addEventListener('pointerup', event => {if (pointer === event.pointerId) commit();});
    slider.addEventListener('pointercancel', () => {if (active()) rollback();});
    slider.addEventListener('change', () => {if (pointer === undefined && keyboard === undefined) commit();});
    slider.addEventListener('keydown', event => {
      if (!active() || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
      const delta = ['ArrowLeft', 'ArrowDown', 'PageDown'].includes(event.key) ? -1 : ['ArrowRight', 'ArrowUp', 'PageUp'].includes(event.key) ? 1 : 0;
      if (!delta && event.key !== 'Home' && event.key !== 'End') return;
      // step=any gives native keys a 1% increment. A key selects one real tier.
      event.preventDefault(); begin(); keyboard = event.key;
      slider.value = String(event.key === 'Home' ? 0 : event.key === 'End' ? levels.length - 1
        : Math.max(0, Math.min(levels.length - 1, Math.round(position()) + delta)));
      paint(position());
    });
    slider.addEventListener('keyup', event => {if (!event.isComposing && event.key === keyboard) commit();});
  }
  return {
    update(next: ModelSelection | undefined, info: ModelCatalogModel | undefined, unavailable: boolean) {
      const nextKey = JSON.stringify([next?.provider, next?.model, info?.reasoning]);
      const changed = key !== nextKey || selection?.reasoningEffort !== next?.reasoningEffort;
      selection = next; model = info; disabled = unavailable; key = nextKey;
      if (!available() || disabled) close();
      else if (visible && changed && !committing) mount();
    },
    open() {if (disposed || disabled || !available() || visible) return; visible = true; container.hidden = false; mount();},
    isOpen: () => visible,
    focus() {range?.focus({preventScroll: true});},
    close,
    dispose() {disposed = true; close(); container.replaceChildren();},
  };
}
