import {uiText} from '../ui-locale.ts';
import {createImageLightbox} from './image-lightbox.ts';

/** Disposable picture presentation. The loader, not this view, owns attachment authorization. */
export function createImageView(document: Document, name: string, load: () => Promise<Blob>, options: { signal?: AbortSignal; eager?: boolean } = {}) {
  const element = document.createElement('button'); element.type = 'button'; element.className = 'image-thumbnail';
  element.setAttribute('aria-label', uiText('image.view', {'0': name})); element.title = name;
  const picture = document.createElement('img'); picture.alt = name; picture.hidden = true;
  const caption = document.createElement('span'); caption.textContent = uiText('image.loading'); element.append(picture, caption);
  let disposed = false, activated = false; let pending: Promise<void> | undefined; let url: string | undefined;
  let lightbox: ReturnType<typeof createImageLightbox> | undefined;
  async function ensure() {
    if (disposed || url) return;
    activated = true;
    return pending ??= (async () => {
      caption.textContent = uiText('image.loading');
      try {
        const blob = await load();
        if (disposed || options.signal?.aborted) return;
        url = URL.createObjectURL(blob); picture.src = url; picture.hidden = false; caption.hidden = true;
      } catch {
        if (!disposed) { caption.hidden = false; caption.textContent = uiText('image.retry'); }
      }
    })().finally(() => { pending = undefined; });
  }
  element.addEventListener('click', () => {
    if (disposed) return;
    if (!url) { void ensure(); return; }
    lightbox ??= createImageLightbox(document, name, url, element); lightbox.open();
  });
  const dispose = () => {
    if (disposed) return; disposed = true;
    options.signal?.removeEventListener('abort', dispose);
    lightbox?.dispose(); lightbox = undefined;
    picture.removeAttribute('src'); if (url) URL.revokeObjectURL(url); url = undefined;
  };
  options.signal?.addEventListener('abort', dispose, { once: true });
  if (options.signal?.aborted) dispose(); else if (options.eager !== false) void ensure();
  return { element, dispose,
    /** Start the first read once a caller observes material publication. Later
     * renders do not retry failures; the existing click remains an explicit retry. */
    activate() { if (!disposed && !activated) void ensure(); },
  };
}
