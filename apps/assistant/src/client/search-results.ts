import {uiText, uiLocale} from '../ui-locale.ts';
import { normalizeBrowserLink } from '../browser/links.ts';

export interface SearchDisplay {
  readonly sources: readonly { url: string; title?: string; snippet?: string; publishedAt?: string }[];
  readonly truncated: boolean;
  readonly completedAt: number;
  readonly notice?: string;
  readonly error?: string;
}
/** Narrow official tool/result.meta, never parse citations out of model prose. */
export function searchDisplay(meta: unknown, completedAt: number, error?: string): SearchDisplay | undefined {
  if (!Number.isFinite(completedAt) || completedAt < 0 || !Number.isFinite(new Date(completedAt).getTime())) return;
  if (error) return { sources: [], truncated: false, completedAt, error };
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return;
  const value = meta as Record<string, unknown>;
  if (!Array.isArray(value.sources) || value.sources.length > 5 || typeof value.truncated !== 'boolean'
    || value.answer !== undefined && (typeof value.answer !== 'string' || value.answer.length > 4000)) return;
  const sources: SearchDisplay['sources'][number][] = [];
  for (const raw of value.sources) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return;
    const source = raw as Record<string, unknown>; const url = normalizeBrowserLink(source.url);
    if (!url || source.title !== undefined && (typeof source.title !== 'string' || source.title.length > 512)
      || source.snippet !== undefined && (typeof source.snippet !== 'string' || source.snippet.length > 800)
      || source.publishedAt !== undefined && (typeof source.publishedAt !== 'string' || source.publishedAt.length > 64 || !Number.isFinite(Date.parse(source.publishedAt)))) return;
    sources.push({ url, ...source.title === undefined ? {} : { title: source.title as string },
      ...source.snippet === undefined ? {} : { snippet: source.snippet as string },
      ...source.publishedAt === undefined ? {} : { publishedAt: source.publishedAt as string } });
  }
  return { sources, truncated: value.truncated, completedAt, ...value.answer ? { notice: value.answer as string } : {} };
}

export function renderSearchDisplay(target: HTMLElement, display: SearchDisplay, openLink: (url: string, newTab?: boolean) => void, embedded = false): void {
  const document = target.ownerDocument;
  const details = document.createElement(embedded ? 'section' : 'details'); details.className = 'search-sources';
  const summary = document.createElement(embedded ? 'h3' : 'summary');
  summary.textContent = display.error ? uiText('search.incomplete') : uiText('search.sourceCount', {0: display.sources.length});
  details.append(summary);
  const notice = document.createElement('p');
  notice.textContent = display.error ? uiText('search.failedHint')
    : uiText('search.summaryAt', {0: new Date(display.completedAt).toLocaleString(uiLocale())});
  details.append(notice);
  if (!display.error && display.sources.length === 0) {
    const empty = document.createElement('p'); empty.textContent = uiText('search.noMatches'); details.append(empty);
  }
  if (display.notice) { const extra = document.createElement('p'); extra.textContent = uiText('search.serviceNote', {0: display.notice}); details.append(extra); }
  const list = document.createElement('ol');
  for (const source of display.sources) {
    const row = document.createElement('li'); const anchor = document.createElement('a');
    anchor.href = source.url; anchor.target = '_blank'; anchor.rel = 'noopener noreferrer'; anchor.title = source.url;
    anchor.textContent = source.title || new URL(source.url).hostname;
    const activate = (event: MouseEvent) => {
      event.preventDefault();
      if (anchor.isConnected && (event.type === 'click' && event.button === 0 || event.type === 'auxclick' && event.button === 1)) openLink(source.url, event.ctrlKey || event.metaKey || event.button === 1);
    };
    anchor.addEventListener('click', activate); anchor.addEventListener('auxclick', activate); row.append(anchor);
    if (source.snippet) { const snippet = document.createElement('p'); snippet.textContent = source.snippet; row.append(snippet); }
    if (source.publishedAt) { const time = document.createElement('small'); time.textContent = uiText('search.sourceDate', {0: source.publishedAt}); row.append(time); }
    list.append(row);
  }
  details.append(list); target.replaceChildren(details);
}
