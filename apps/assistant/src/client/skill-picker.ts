import type { TextInputValue } from './compact-text.ts';
import type { SkillChoice } from '../skills/catalog.ts';
import { hideComposerPopover, showComposerPopover } from './composer-popover.ts';

/** Presentation only: selecting inserts an explicit command into the normal draft. */
export function createSkillPicker(input: HTMLTextAreaElement, menu: HTMLElement,
  load: () => Promise<readonly SkillChoice[]>, beforeOpen: () => void, value: TextInputValue = input) {
  let disposed = false;
  const listeners: (() => void)[] = [];
  const doc = input.ownerDocument;
  let choices: readonly SkillChoice[] = [], selected = 0, composing = false;
  let visible: readonly SkillChoice[] = [];
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-haspopup', 'listbox');
  const query = () => /^\/([a-z0-9-]*)$/i.exec(value.value.slice(0, value.selectionStart));
  function close() {
    hideComposerPopover(menu); input.removeAttribute('aria-activedescendant'); input.setAttribute('aria-expanded', 'false');
  }
  function choose(row: SkillChoice) {
    if (input.disabled || !query()) return close();
    const rest = value.value.slice(value.selectionStart).replace(/^\s+/, '');
    value.value = `/${row.name} ${rest}`; const caret = row.name.length + 2;
    close(); input.focus(); value.setSelectionRange(caret, caret);
    input.dispatchEvent(new doc.defaultView!.Event('input', { bubbles: true }));
  }
  function render() {
    const match = query();
    if (!match || composing || input.disabled || value.selectionStart !== value.selectionEnd || doc.activeElement !== input) return close();
    visible = choices.filter(row => row.name.startsWith(match[1]!.toLowerCase()));
    if (!visible.length) return close();
    beforeOpen(); selected = Math.min(selected, visible.length - 1); menu.replaceChildren();
    visible.forEach((row, index) => {
      const button = doc.createElement('button'); button.type = 'button'; button.className = 'skill-option';
      button.id = `skill-choice-${index}`; button.setAttribute('role', 'option'); button.setAttribute('aria-selected', String(index === selected));
      const name = doc.createElement('strong'); name.textContent = `/${row.name}`;
      const description = doc.createElement('span'); description.textContent = row.description;
      button.title = row.description;
      button.append(name, description);
      button.addEventListener('pointerdown', event => event.preventDefault());
      button.addEventListener('click', () => choose(row)); menu.append(button);
    });
    showComposerPopover(menu, input); input.setAttribute('aria-controls', menu.id); input.setAttribute('aria-expanded', 'true');
    input.setAttribute('aria-activedescendant', `skill-choice-${selected}`);
    menu.querySelector<HTMLElement>(`#skill-choice-${selected}`)?.scrollIntoView?.({ block: 'nearest' });
  }
  const listen = (target: EventTarget, event: string, handler: EventListener) => {
    target.addEventListener(event, handler); listeners.push(() => target.removeEventListener(event, handler));
  };
  listen(input, 'input', () => { selected = 0; render(); });
  listen(input, 'click', render);
  listen(input, 'compositionstart', () => { composing = true; close(); });
  listen(input, 'compositionend', () => { composing = false; render(); });
  listen(input, 'keydown', raw => {
    const event = raw as KeyboardEvent;
    if (menu.hidden || event.isComposing || composing) return;
    if (event.key === 'Escape') { event.preventDefault(); close(); }
    else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault(); selected = (selected + (event.key === 'ArrowDown' ? 1 : visible.length - 1)) % visible.length; render();
    } else if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); choose(visible[selected]!); }
    else if (event.key === 'Tab') close();
  });
  listen(doc, 'pointerdown', event => { if (!menu.contains(event.target as Node) && event.target !== input) close(); });
  listen(doc, 'focusin', event => { if (!menu.contains(event.target as Node) && event.target !== input) close(); });
  // Failure of an optional catalog must never block opening a chat or sending it.
  void load().then(rows => { if (!disposed) { choices = rows; render(); } }).catch(() => { if (!disposed) close(); });
  return { close, dispose() { disposed = true; for (const remove of listeners) remove(); close(); menu.replaceChildren(); } };
}
