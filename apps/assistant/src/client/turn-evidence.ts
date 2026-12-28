import {uiText, uiLocale} from '../ui-locale.ts';
import {pageSnippet} from './browser-context.ts';
import { icon, setCloseIcon } from './icons.ts';
import { type TurnEvidence } from './transcript.ts';
import { pageIcon, updatePageIcon } from './page-icon.ts';

// Stable product/DSH cancellation markers are not search service failures.
const canceledSearch = new Set(['search-interrupted', 'AEGIS_SEARCH_CANCELED', 'ABORTED', 'ABORTED_BEFORE_DISPATCH']);

/** A missing source is a boundary, never invented viewable material. */
export function hasViewableEvidence(evidence: TurnEvidence): boolean {
  return (evidence.browser?.pages ?? []).some(page => page.hasText || !!page.snippet.trim())
    || (evidence.reads ?? []).some(read => !!read.snippet?.trim())
    || evidence.searches.some(item => item.display.sources.length > 0);
}

/** Source metadata stays with its official turn; the native dialog supplies modal focus handling. */
export function createTurnEvidence(document: Document, openLink: (url: string, newTab?: boolean) => void, favicon: (url: string) => string | undefined = () => undefined) {
  const element = document.createElement('div'); element.className = 'answer-sources'; element.hidden = true;
  const status = document.createElement('span'); status.className = 'search-status'; status.hidden = true; status.setAttribute('role', 'status');
  const toggle = document.createElement('button'); toggle.type = 'button'; toggle.className = 'source-toggle'; toggle.setAttribute('aria-haspopup', 'dialog');
  const label = document.createElement('span'); label.className = 'source-label'; label.textContent = uiText('sources.title');
  const icons = document.createElement('span'); icons.className = 'shared-icons'; icons.setAttribute('aria-hidden', 'true');
  const fallback = icon(document, 'sources'); toggle.append(icons, fallback, label);
  const dialog = document.createElement('dialog'); dialog.className = 'sources-dialog'; dialog.setAttribute('aria-label', uiText('sources.title'));
  const header = document.createElement('div'); header.className = 'sources-toolbar';
  const filter = document.createElement('select'); filter.className = 'source-filter'; filter.setAttribute('aria-label', uiText('sources.filter'));
  const close = document.createElement('button'); close.type = 'button'; close.className = 'icon-button'; close.setAttribute('aria-label', uiText('chat.back')); setCloseIcon(close);
  header.append(filter, close); const list = document.createElement('div'); list.className = 'source-list'; dialog.append(header, list); element.append(status, toggle, dialog);
  const applyFilter = () => { for (const row of [...list.children] as HTMLElement[]) row.hidden = filter.value !== 'all' && row.dataset.kind !== filter.value; };
  filter.addEventListener('change', applyFilter);
  let disposed = false; let currentKey = '';
  let iconUrls: string[] = []; let badgeKey = '';
  const cardIcons: { url: string; holder: HTMLElement }[] = [];
  const refreshIcons = () => {
    for (const item of cardIcons) updatePageIcon(item.holder, favicon(item.url), item.url);
    const next = JSON.stringify(iconUrls.map(url => [url, favicon(url)]));
    if (badgeKey !== next) { badgeKey = next; icons.replaceChildren(...iconUrls.map(url => pageIcon(document, favicon(url), url))); }
  };
  toggle.addEventListener('click', () => { if (!disposed && toggle.isConnected && !element.hidden && !toggle.hidden && !dialog.open) dialog.showModal(); });
  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => { if (!disposed && toggle.isConnected && !element.hidden && !toggle.hidden && document.hasFocus()) toggle.focus({ preventScroll: true }); });
  const card = (url: string, title: string, snippet: string | undefined, kind: string, timestamp?: string, kindDescription?: string) => {
    const article = document.createElement('article'); article.className = 'source-card';
    const site = document.createElement('div'); site.className = 'source-site'; const holder = pageIcon(document, favicon(url), url); site.append(holder); cardIcons.push({ url, holder });
    const hostname = document.createElement('span'); hostname.textContent = new URL(url).hostname.replace(/^www\./, '');
    const tag = document.createElement('small'); tag.textContent = kind; site.append(hostname, tag);
    if (kindDescription) tag.title = kindDescription;
    const link = document.createElement('a'); link.href = url; link.target = '_blank'; link.rel = 'noopener noreferrer'; link.title = url; link.textContent = title || hostname.textContent;
    const activate = (event: MouseEvent) => { event.preventDefault(); if (!disposed && link.isConnected && dialog.open && (event.type === 'click' && event.button === 0 || event.type === 'auxclick' && event.button === 1)) openLink(url, event.ctrlKey || event.metaKey || event.button === 1); };
    link.addEventListener('click', activate); link.addEventListener('auxclick', activate);
    article.append(site, link);
    snippet = snippet ? pageSnippet(snippet) : undefined;
    if (snippet) { const excerpt = document.createElement('p'); excerpt.textContent = snippet; article.append(excerpt); }
    if (timestamp) article.title = timestamp;
    return article;
  };
  return { element, refreshIcons, dispose() { disposed = true; if (dialog.open) dialog.close(); }, update(evidence: TurnEvidence, processScope = false, processSearchKeys?: ReadonlySet<string>, answered = false) {
    const pages = evidence.browser?.pages ?? [];
    const reads = evidence.reads ?? [];
    const extraReads = reads.filter(read => !pages.some(page => page.sourceId === read.sourceId && page.documentId === read.documentId))
      .filter((read, index, all) => all.findIndex(other => other.sourceId === read.sourceId && other.documentId === read.documentId) === index);
    // The wrapper can report a problem without inventing viewable material.
    // With actual material, the existing dialog retains each attempt's facts.
    const material = hasViewableEvidence(evidence);
    const failures = evidence.searches.filter(item => item.display.error && !canceledSearch.has(item.display.error));
    const covered = failures.length > 0 && failures.every(item => processSearchKeys?.has(item.key));
    const searchProblem = failures.length > 0 && !covered;
    const problem = !answered && !material && (searchProblem || evidence.pageReadFailed === true);
    const feedback = !problem ? '' : searchProblem ? uiText('search.error') : uiText('sources.readError');
    if (status.textContent !== feedback) status.textContent = feedback;
    status.hidden = !problem; toggle.hidden = !material; element.hidden = !material && !problem;
    if (!material && dialog.open) dialog.close();
    const count = pages.length + extraReads.length + evidence.searches.reduce((n, item) => n + item.display.sources.length, 0);
    const failed = evidence.searches.some(item => item.display.error);
    toggle.setAttribute('aria-label', `${processScope ? uiText('evidence.view') : uiText('sources.view')}${count ? uiText('evidence.countSuffix', {0: count}) : ''}${failed ? uiText('evidence.searchIncomplete') : ''}${evidence.pageReadFailed ? uiText('evidence.readFailed') : ''}${evidence.browser?.invalid ? uiText('evidence.invalidSuffix') : ''}${evidence.browser?.unavailable ? uiText('evidence.noBodySuffix') : ''}`);
    toggle.title = uiText('sources.view');
    iconUrls = [...new Set([...pages.map(page => page.url), ...extraReads.map(read => read.url), ...evidence.searches.flatMap(item => item.display.sources.map(source => source.url))])].slice(0,3);
    refreshIcons(); fallback.toggleAttribute('hidden', iconUrls.length > 0);
    const key = JSON.stringify([evidence, processScope]); if (key === currentKey) return;
    // A completed turn's metadata is immutable; repeated UI renders keep the same focused links.
    currentKey = key; list.replaceChildren(); cardIcons.length = 0;
    if (processScope) { const note = document.createElement('p'); note.className = 'source-notice'; note.textContent = uiText('evidence.interruptionHint'); list.append(note); }
    const selected = filter.value;
    filter.replaceChildren(...[['all', uiText('sources.all')], ...(evidence.browser || reads.length || evidence.pageReadFailed ? [['web', uiText('sources.web')]] : []), ...(evidence.searches.length ? [['search', uiText('search.results')]] : [])].map(([value, text]) => {
      const option = document.createElement('option'); option.value = value!; option.textContent = text!; return option;
    }));
    filter.value = [...filter.options].some(option => option.value === selected) ? selected : 'all'; filter.disabled = filter.options.length < 3;
    if (evidence.browser) {
      const section = document.createElement('section'); section.className = 'page-sources'; section.dataset.kind = 'web';
      if (evidence.browser.scopeNote) { const scope = document.createElement('p'); scope.className = 'source-notice'; scope.textContent = evidence.browser.scopeNote; section.append(scope); }
      if (evidence.browser.invalid) { const error = document.createElement('p'); error.textContent = uiText('evidence.invalidRetry'); section.append(error); }
      for (const page of pages) {
        const excerpts = reads.filter(read => read.sourceId === page.sourceId && read.documentId === page.documentId);
        const latest = excerpts.findLast(read => read.snippet);
        const article = card(page.url, page.title, latest?.snippet || page.snippet,
          page.truncated ? uiText('sources.excerpt') : uiText('sharing.web'), uiText('evidence.readAt', {0: latest?.capturedAt || page.capturedAt}));
        if (excerpts.length) {
          const details = document.createElement('details'); details.className = 'source-provider-note';
          const summary = document.createElement('summary'); summary.textContent = uiText('evidence.findAndRead'); details.append(summary);
          for (const read of excerpts) { const quote = document.createElement('p'); quote.textContent = read.snippet ||
            (read.operation === 'find' && read.matchCount === 0 ? uiText('evidence.noMatch') : uiText('evidence.rangeEmpty'));
            if (read.scanTruncated) quote.textContent += uiText('evidence.partial');
            quote.title = uiText('evidence.readAt', {0: read.capturedAt}) + (read.scanTruncated ? uiText('evidence.truncated') : ''); details.append(quote); }
          article.append(details);
        }
        section.append(article);
      }
      list.append(section);
    }
    for (const read of extraReads) { const article = card(read.url, read.title, read.snippet || uiText('evidence.noExcerpt'),
      read.operation === 'find' ? uiText('evidence.find') : uiText('evidence.additionalRead'), uiText('evidence.readAt', {0: read.capturedAt})); article.dataset.kind = 'web'; list.append(article); }
    for (const item of evidence.searches) {
      const section = document.createElement('section'); section.className = 'search-sources'; section.dataset.kind = 'search'; const result = item.display;
      if (result.error || result.sources.length === 0) { const notice = document.createElement('p'); notice.className = 'source-notice'; notice.textContent = result.error ? uiText('evidence.searchIncompleteHint') : uiText('evidence.searchNoMatch'); section.append(notice); }
      for (const source of result.sources) section.append(card(source.url, source.title || '', source.snippet, uiText('search.results'), uiText('evidence.searchCompletedAt', {0: new Date(result.completedAt).toLocaleString(uiLocale())}) + (source.publishedAt ? uiText('evidence.sourceDate', {0: source.publishedAt}) : ''), uiText('evidence.summaryOnly')));
      list.append(section);
    }
    applyFilter();
  } };
}
