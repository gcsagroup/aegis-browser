import {uiText} from '../ui-locale.ts';
import { icon } from './icons.ts';
/** User-initiated, plain-text clipboard writes. No clipboard reads or hidden HTML. */
export function createCopyControl(document: Document, options: {
  label: string;
  text(): string | Promise<string>;
  /** Async loaders capture their source at the click; this checks only view identity afterward. */
  currentKey?(): unknown;
  success: string;
  selectTarget?: HTMLElement | (() => HTMLElement | undefined);
  iconOnly?: boolean;
  withIcon?: boolean;
}) {
  const button = document.createElement('button'); button.type = 'button';
  const show = (label: string, glyph: 'copy' | 'check' | 'error') => {
    button.setAttribute('aria-label', label); button.title = label;
    if (options.iconOnly) button.replaceChildren(icon(document, glyph));
    else if (options.withIcon) { const text = document.createElement('span'); text.textContent = label; button.replaceChildren(icon(document, glyph), text); }
    else button.textContent = label;
  };
  show(options.label, 'copy');
  const notice = document.createElement('span'); notice.className = 'sr-only'; notice.setAttribute('role', 'status');
  let feedbackTimer: number | undefined;
  const reset = () => {
    if (feedbackTimer !== undefined) document.defaultView?.clearTimeout(feedbackTimer);
    feedbackTimer = undefined;
    show(options.label, 'copy'); notice.className = 'sr-only'; notice.textContent = '';
  };
  let busy = false;
  button.addEventListener('click', () => {
    if (busy || !button.isConnected) return;
    reset();
    busy = true; button.setAttribute('aria-busy', 'true');
    const clipboard = document.defaultView?.navigator.clipboard;
    // Capture exactly the visible message version at the click, not a later
    // stream update or whichever conversation is selected after permission UI.
    const key = options.currentKey?.();
    let captured: string | Promise<string>;
    try { captured = options.text(); } catch { captured = ''; }
    void Promise.resolve().then(async () => {
      const content = await captured;
      if (!clipboard?.writeText || !content) throw new Error('Clipboard unavailable');
      await clipboard.writeText(content);
      if (button.isConnected) {
        let unchanged = false; try { unchanged = options.currentKey ? options.currentKey() === key : options.text() === content; } catch { /* The captured write succeeded even if the current view is gone. */ }
        if (options.currentKey && !unchanged) return;
        show(unchanged ? uiText('common.copied') : options.label, unchanged ? 'check' : 'copy'); notice.className = 'sr-only'; notice.textContent = options.success;
        if (unchanged) feedbackTimer = document.defaultView?.setTimeout(reset, 1500);
      }
    }).catch(() => {
      if (!button.isConnected) return;
      if (options.currentKey && options.currentKey() !== key) return;
      show(uiText('common.copyFailed'), 'error'); notice.className = 'copy-notice'; notice.textContent = uiText('common.copyManually');
      const target = typeof options.selectTarget === 'function' ? options.selectTarget() : options.selectTarget;
      if (target?.isConnected && document.hasFocus() && document.activeElement === button) {
        target.focus({ preventScroll: true }); const range = document.createRange(); range.selectNodeContents(target);
        const selection = document.getSelection(); selection?.removeAllRanges(); selection?.addRange(range);
      }
    }).finally(() => { busy = false; button.removeAttribute('aria-busy'); });
  });
  return { button, notice, reset };
}
