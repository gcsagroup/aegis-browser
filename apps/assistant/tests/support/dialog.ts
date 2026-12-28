/** JSDOM has no top-layer API. This models open/close only, not native modal focus or layout. */
export function installDialogSupport(window: { HTMLDialogElement: { prototype: HTMLDialogElement }; Event: typeof Event }) {
  const prototype = window.HTMLDialogElement.prototype;
  if (typeof prototype.showModal === 'function') return;
  prototype.showModal = function () { this.open = true; this.querySelector<HTMLButtonElement>('button')?.focus(); };
  prototype.close = function () { this.open = false; this.dispatchEvent(new window.Event('close')); };
}
