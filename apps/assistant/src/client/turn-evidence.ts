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
export function createTurnEvidence(document: Document, openLink: (url: string) => void, favicon: (url: string) => string | undefined = () => undefined) {
  const element = document.createElement('div'); element.className = 'answer-sources'; element.hidden = true;
  const status = document.createElement('span'); status.className = 'search-status'; status.hidden = true; status.setAttribute('role', 'status');
  const toggle = document.createElement('button'); toggle.type = 'button'; toggle.className = 'source-toggle'; toggle.setAttribute('aria-haspopup', 'dialog');
  const label = document.createElement('span'); label.className = 'source-label'; label.textContent = uiText('来源');
  const icons = document.createElement('span'); icons.className = 'shared-icons'; icons.setAttribute('aria-hidden', 'true');
  const fallback = icon(document, 'sources'); toggle.append(icons, fallback, label);
  const dialog = document.createElement('dialog'); dialog.className = 'sources-dialog'; dialog.setAttribute('aria-label', uiText('来源'));
  const header = document.createElement('div'); header.className = 'sources-toolbar';
  const filter = document.createElement('select'); filter.className = 'source-filter'; filter.setAttribute('aria-label', uiText('筛选资料'));
  const close = document.createElement('button'); close.type = 'button'; close.className = 'icon-button'; close.setAttribute('aria-label', uiText('返回对话')); setCloseIcon(close);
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
    const activate = (event: MouseEvent) => { event.preventDefault(); if (!disposed && link.isConnected && dialog.open && (event.type === 'click' && event.button === 0 || event.type === 'auxclick' && event.button === 1)) openLink(url); };
    link.addEventListener('click', activate); link.addEventListener('auxclick', activate);
    article.append(site, link);
    snippet = snippet ? pageSnippet(snippet) : undefined;
    if (snippet) { const excerpt = document.createElement('p'); excerpt.textContent = snippet; article.append(excerpt); }
    if (timestamp) article.title = timestamp;
    return article;
  };
  return { element, refreshIcons, dispose() { disposed = true; if (dialog.open) dialog.close(); }, update(evidence: TurnEvidence, processScope = false, processSearchKeys?: ReadonlySet<string>) {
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
    const problem = !material && (searchProblem || evidence.pageReadFailed === true);
    const feedback = !problem ? '' : searchProblem ? uiText('搜索遇到问题') : uiText('网页读取遇到问题');
    if (status.textContent !== feedback) status.textContent = feedback;
    status.hidden = !problem; toggle.hidden = !material; element.hidden = !material && !problem;
    if (!material && dialog.open) dialog.close();
    const count = pages.length + extraReads.length + evidence.searches.reduce((n, item) => n + item.display.sources.length, 0);
    const failed = evidence.searches.some(item => item.display.error);
    toggle.setAttribute('aria-label', `${processScope ? '查看本轮过程来源' : uiText('查看来源')}${count ? `，${count}项` : ''}${failed ? '，检索未完成' : ''}${evidence.pageReadFailed ? '，有读取失败记录' : ''}${evidence.browser?.invalid ? '，网页资料记录异常' : ''}${evidence.browser?.unavailable ? '，未取得网页正文' : ''}`);
    toggle.title = uiText('查看来源');
    iconUrls = [...new Set([...pages.map(page => page.url), ...extraReads.map(read => read.url), ...evidence.searches.flatMap(item => item.display.sources.map(source => source.url))])].slice(0,3);
    refreshIcons(); fallback.toggleAttribute('hidden', iconUrls.length > 0);
    const key = JSON.stringify([evidence, processScope]); if (key === currentKey) return;
    // A completed turn's metadata is immutable; repeated UI renders keep the same focused links.
    currentKey = key; list.replaceChildren(); cardIcons.length = 0;
    if (processScope) { const note = document.createElement('p'); note.className = 'source-notice'; note.textContent = '这些资料包括本轮插话前后的过程记录，不表示逐项支持当前这段回答。'; list.append(note); }
    const selected = filter.value;
    filter.replaceChildren(...[['all', uiText('所有资料')], ...(evidence.browser || reads.length || evidence.pageReadFailed ? [['web', uiText('网页资料')]] : []), ...(evidence.searches.length ? [['search', uiText('搜索结果')]] : [])].map(([value, text]) => {
      const option = document.createElement('option'); option.value = value!; option.textContent = text!; return option;
    }));
    filter.value = [...filter.options].some(option => option.value === selected) ? selected : 'all'; filter.disabled = filter.options.length < 3;
    if (evidence.browser) {
      const section = document.createElement('section'); section.className = 'page-sources'; section.dataset.kind = 'web';
      if (evidence.browser.scopeNote) { const scope = document.createElement('p'); scope.className = 'source-notice'; scope.textContent = evidence.browser.scopeNote; section.append(scope); }
      if (evidence.browser.invalid) { const error = document.createElement('p'); error.textContent = '网页资料记录无法识别，请重试。'; section.append(error); }
      for (const page of pages) {
        const excerpts = reads.filter(read => read.sourceId === page.sourceId && read.documentId === page.documentId);
        const latest = excerpts.findLast(read => read.snippet);
        const article = card(page.url, page.title, latest?.snippet || page.snippet,
          page.truncated ? uiText('网页节选') : uiText('共享网页'), `读取于 ${latest?.capturedAt || page.capturedAt}`);
        if (excerpts.length) {
          const details = document.createElement('details'); details.className = 'source-provider-note';
          const summary = document.createElement('summary'); summary.textContent = '页内查找与补读记录'; details.append(summary);
          for (const read of excerpts) { const quote = document.createElement('p'); quote.textContent = read.snippet ||
            (read.operation === 'find' && read.matchCount === 0 ? '本次查找在已扫描范围内未命中。' : '本次读取范围没有正文。');
            if (read.scanTruncated) quote.textContent += '（扫描未覆盖全文）';
            quote.title = `读取于 ${read.capturedAt}${read.scanTruncated ? '；扫描范围有截断' : ''}`; details.append(quote); }
          article.append(details);
        }
        section.append(article);
      }
      list.append(section);
    }
    for (const read of extraReads) { const article = card(read.url, read.title, read.snippet || '本次操作未取得原文片段。',
      read.operation === 'find' ? '页内查找记录' : '网页补读片段', `读取于 ${read.capturedAt}`); article.dataset.kind = 'web'; list.append(article); }
    for (const item of evidence.searches) {
      const section = document.createElement('section'); section.className = 'search-sources'; section.dataset.kind = 'search'; const result = item.display;
      if (result.error || result.sources.length === 0) { const notice = document.createElement('p'); notice.className = 'source-notice'; notice.textContent = result.error ? '本次联网检索未完成，不能据此认定没有相关资料。' : '本次检索没有返回匹配结果。'; section.append(notice); }
      for (const source of result.sources) section.append(card(source.url, source.title || '', source.snippet, uiText('搜索结果'), `检索完成于 ${new Date(result.completedAt).toLocaleString(uiLocale())}${source.publishedAt ? `；来源日期 ${source.publishedAt}` : ''}`, '搜索服务返回的摘要，未读取网页全文。'));
      list.append(section);
    }
    applyFilter();
  } };
}
