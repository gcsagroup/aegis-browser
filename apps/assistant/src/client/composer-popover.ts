/** Use the browser's top layer; existing controllers still own focus and dismissal.
 * https://developer.mozilla.org/en-US/docs/Web/API/HTMLElement/showPopover
 */
export function showComposerPopover(panel: HTMLElement, source: HTMLElement): void {
  panel.hidden = false;
  const css = panel.ownerDocument.defaultView?.CSS;
  if (typeof panel.showPopover !== 'function' || !css?.supports('position-area', 'top span-right')) return;
  panel.popover = 'manual';
  // The pinned TypeScript DOM library predates the standard source option.
  const show: (options: { source: HTMLElement }) => void = panel.showPopover;
  show.call(panel, { source });
}

export function hideComposerPopover(panel: HTMLElement): void {
  if (typeof panel.hidePopover === 'function' && panel.hasAttribute('popover') && panel.matches(':popover-open')) panel.hidePopover();
  panel.hidden = true;
}
