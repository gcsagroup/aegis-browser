import { faviconDataUrl } from '../browser/favicon.ts';
import { normalizeBrowserLink } from '../browser/links.ts';
import { icon } from './icons.ts';

/** Reuse browser-owned icons only; a source never triggers a network request. */
export function cachedPageFavicon(cache: ReadonlyMap<string, string>, url: string): string | undefined {
  const exact = cache.get(url); if (exact) return exact;
  try {
    const target = new URL(url);
    if (!['http:', 'https:'].includes(target.protocol) || target.username || target.password) return;
    for (const [known, data] of cache) {
      try { if (new URL(known).origin === target.origin) return data; } catch { /* Ignore unrelated invalid metadata. */ }
    }
  } catch { /* Invalid sources keep the generic icon. */ }
}

export function pageIcon(document: Document, data?: string, sourceUrl?: string): HTMLElement {
  const holder = document.createElement('span'); holder.className = 'page-icon'; holder.setAttribute('aria-hidden', 'true');
  updatePageIcon(holder, data, sourceUrl); return holder;
}
export function updatePageIcon(holder: HTMLElement, data?: string, sourceUrl?: string) {
  const valid = faviconDataUrl(data) ?? '';
  const url = normalizeBrowserLink(sourceUrl);
  const host = url ? new URL(url).hostname.replace(/^www\./, '') : '';
  if (holder.dataset.favicon === valid && holder.dataset.sourceHost === host) return;
  holder.dataset.favicon = valid; holder.dataset.sourceHost = host;
  const fallback = () => {
    const letter = host.charAt(0).toUpperCase();
    if (!/^[A-Z0-9]$/.test(letter)) { holder.replaceChildren(icon(holder.ownerDocument, 'page')); return; }
    let shade = 0;
    for (const character of host) shade = (shade * 31 + character.charCodeAt(0)) >>> 0;
    const mark = holder.ownerDocument.createElement('span');
    mark.className = `source-monogram source-monogram-${shade % 4}`; mark.textContent = letter;
    holder.replaceChildren(mark);
  };
  if (!valid) { fallback(); return; }
  const image = holder.ownerDocument.createElement('img'); image.alt = ''; image.width = image.height = 16;
  image.addEventListener('error', () => { if (holder.firstChild === image) fallback(); }, { once: true });
  image.src = valid; holder.replaceChildren(image);
}
