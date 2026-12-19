import {uiText} from '../ui-locale.ts';
import { Marked, type MarkedToken, type Token, type Tokens } from 'marked';
import { decodeHTMLStrict } from 'entities';
import { normalizeBrowserLink } from '../browser/links.ts';
import { createCopyControl } from './clipboard.ts';
import remend from 'remend';
import markedCjkFriendly from 'marked-cjk-friendly';
import { mathExtension, renderMath, type MathToken } from './math.ts';

// Lexer only, including the CJK delimiter extension; token output is rendered
// into the allowlisted DOM below, never parsed as plugin-generated HTML.
const markdown = new Marked({ gfm: true, breaks: false, pedantic: false }, mathExtension, markedCjkFriendly());
export const MAX_MARKDOWN = 100_000;
const MAX_NODES = 6000;
const MAX_DEPTH = 48;
interface Block { key: string; node: HTMLElement; cost: number }
interface View { source: string; streaming: boolean; blocks: Block[] }
const views = new WeakMap<HTMLElement, View>();

export interface MarkdownActions {
  /** Called only by link activation. Rendering never navigates or fetches. */
  openLink(url: string, newTab?: boolean): void;
}

function bareUrlBoundary(value: string): number {
  const start = value.match(/^https?:\/\//i)?.[0].length ?? 0;
  const delimiter = value.slice(start).search(/[/?#]/u);
  const authorityEnd = delimiter < 0 ? value.length : start + delimiter;
  const host = value.slice(start, authorityEnd).match(/^[\p{L}\p{N}\p{M}.。．｡-]+/u)?.[0] ?? '';
  const lastHostDot = start + Math.max(host.lastIndexOf('.'), host.lastIndexOf('．'), host.lastIndexOf('｡'));
  const punctuation = /[，。；！？、：（）【】《》「」『』〈〉]/gu;
  for (let match = punctuation.exec(value); match; match = punctuation.exec(value)) {
    const index = match.index;
    if (match[0] === '。' && index < authorityEnd) {
      const remainder = value.slice(index + 1, authorityEnd);
      // U+3002 inside the DNS labels can be a host separator even without
      // a path. Beyond those labels, it can end a URL before Chinese prose.
      if (/^[\p{L}\p{N}]/u.test(remainder) &&
          (index < lastHostDot || delimiter >= 0 || /^[a-z0-9]/iu.test(remainder))) continue;
    }
    return index;
  }
  return -1;
}

/** Presentation cache only. The official journal remains the message owner. */
export function renderMarkdown(target: HTMLElement, source: string, actions: MarkdownActions, streaming = false): void {
  const previous = views.get(target);
  if (previous?.source === source && previous.streaming === streaming) return;
  const document = target.ownerDocument;
  let used = 0;
  const spend = () => { if (++used > MAX_NODES) throw new Error('Markdown node limit'); };
  const text = (value: string) => { spend(); return document.createTextNode(value); };
  const element = <K extends keyof HTMLElementTagNameMap>(tag: K) => { spend(); return document.createElement(tag); };
  const plain = () => {
    target.classList.add('md-plain'); target.textContent = source;
    views.set(target, { source, streaming, blocks: [] });
  };
  if (source.length > MAX_MARKDOWN) { plain(); return; }

  const link = (href: string, children: Node[], title?: string | null) => {
    const url = normalizeBrowserLink(href);
    if (!url) { const span = element('span'); span.append(...children); return span; }
    const anchor = element('a'); anchor.href = url; anchor.target = '_blank'; anchor.rel = 'noopener noreferrer';
    anchor.title = title ? `${title}\n${url}` : url;
    anchor.append(...children);
    const activate = (event: MouseEvent) => {
      // Never navigate this side-panel contents, including unpaired previews.
      event.preventDefault();
      if (anchor.isConnected && (event.type === 'click' && event.button === 0 || event.type === 'auxclick' && event.button === 1)) actions.openLink(url, event.ctrlKey || event.metaKey || event.button === 1);
    };
    anchor.addEventListener('click', activate); anchor.addEventListener('auxclick', activate);
    return anchor;
  };
  const codeBlock = (token: Tokens.Code) => {
    const card = element('div'); card.className = 'code-block';
    const header = element('div'); header.className = 'code-heading';
    const language = element('span'); language.className = 'code-language';
    // Language info is a plain label; never a class name or an interpreter.
    language.textContent = token.lang?.trim().split(/\s/)[0]?.slice(0, 40) || uiText('code.name');
    language.title = language.textContent;
    const pre = element('pre'); pre.tabIndex = 0; pre.setAttribute('aria-label', token.lang?.trim() ? uiText('code.language', {0: language.textContent}) : language.textContent);
    const code = element('code'); code.textContent = token.text; pre.append(code);
    spend(); spend();
    const { button: copy, notice } = createCopyControl(document, { label: uiText('code.copy'), text: () => token.text, success: uiText('code.copied'), selectTarget: pre });
    header.append(language, copy); card.append(header, pre, notice); return card;
  };
  const render = (tokens: readonly Token[], depth = 0): Node[] => {
    if (depth > MAX_DEPTH) throw new Error('Markdown nesting limit');
    const children = (token: { tokens: Token[] }) => render(token.tokens, depth + 1);
    const container = <K extends keyof HTMLElementTagNameMap>(tag: K, token: { tokens: Token[] }) => {
      const node = element(tag); node.append(...children(token)); return node;
    };
    const nodes: Node[] = [];
    for (const value of tokens) {
      if (value.type === 'aegis-math') { nodes.push(renderMath(document, value as MathToken, spend)); continue; }
      // The pinned built-in lexer emits these types. Unknown future tokens are
      // literal source until explicitly supported, never generic tag names.
      const token = value as MarkedToken;
      switch (token.type) {
        case 'space': case 'def': break;
        case 'text':
          if (token.tokens) nodes.push(...children({ tokens: token.tokens }));
          else nodes.push(text(token.escaped ? token.text : decodeHTMLStrict(token.text)));
          break;
        case 'escape': nodes.push(text(token.text)); break;
        case 'html': nodes.push(text(token.raw)); break;
        case 'codespan': { const code = element('code'); code.textContent = token.text; nodes.push(code); break; }
        case 'code': nodes.push(codeBlock(token)); break;
        case 'br': nodes.push(element('br')); break;
        case 'hr': nodes.push(element('hr')); break;
        case 'paragraph': nodes.push(container('p', token)); break;
        case 'heading': nodes.push(container(`h${Math.min(6, token.depth + 1)}` as 'h2', token)); break;
        case 'strong': nodes.push(container('strong', token)); break;
        case 'em': nodes.push(container('em', token)); break;
        case 'del': nodes.push(container('del', token)); break;
        case 'blockquote': nodes.push(container('blockquote', token)); break;
        case 'link': {
          // GFM's bare URL matcher accepts CJK sentence punctuation and can
          // swallow the entire next sentence. Delimited/explicit destinations
          // remain exact, including Unicode punctuation inside real paths.
          if (token.autolink && token.raw === token.text && /^(?:https?:\/\/|www\.)/i.test(token.raw)) {
            const boundary = bareUrlBoundary(token.text);
            if (boundary >= 0) {
              let end = boundary;
              let parentheses = 0, brackets = 0;
              for (const char of token.text.slice(0, end)) {
                if (char === '(') parentheses--;
                else if (char === '[') brackets--;
                else if (char === ')') parentheses++;
                else if (char === ']') brackets++;
              }
              while (end > 0) {
                const last = token.text.charAt(end - 1);
                if (last === ')' && parentheses > 0) parentheses--;
                else if (last === ']' && brackets > 0) brackets--;
                else break;
                end--;
              }
              const suffix = token.text.slice(end);
              nodes.push(link(token.href.slice(0, -suffix.length), [text(decodeHTMLStrict(token.text.slice(0, end)))], token.title), text(decodeHTMLStrict(suffix)));
              break;
            }
          }
          nodes.push(link(token.autolink ? token.href : decodeHTMLStrict(token.href), children(token), token.title)); break;
        }
        case 'image': {
          // No remote-image fetch, beacon or arbitrary src. Explicit activation
          // may open its HTTP(S) source just like any other visible link.
          nodes.push(link(decodeHTMLStrict(token.href), [text(uiText('image.named', {0: decodeHTMLStrict(token.text) || uiText('action.viewImage')}))], token.title));
          break;
        }
        case 'checkbox': {
          const checkbox = element('input'); checkbox.type = 'checkbox'; checkbox.checked = token.checked; checkbox.disabled = true;
          checkbox.setAttribute('aria-label', token.checked ? uiText('common.done') : uiText('common.incomplete')); nodes.push(checkbox, text(' ')); break;
        }
        case 'list': {
          const list = element(token.ordered ? 'ol' : 'ul');
          if (token.ordered && typeof token.start === 'number') (list as HTMLOListElement).start = token.start;
          for (const item of token.items) {
            const row = element('li'); if (item.task) row.className = 'task-item';
            // Tight/loose list classification can change as the last item streams.
            // Use the same paragraph structure for already visible inline items.
            let paragraph: HTMLParagraphElement | undefined;
            for (const child of render(item.tokens, depth + 1)) {
              if (child.nodeType === 3 || child.nodeType === 1 && ['A','STRONG','EM','DEL','CODE','BR','INPUT','SPAN'].includes((child as Element).tagName)) {
                if (!paragraph) { paragraph = element('p'); row.append(paragraph); }
                paragraph.append(child);
              } else { paragraph = undefined; row.append(child); }
            }
            list.append(row);
          }
          nodes.push(list); break;
        }
        case 'table': {
          const wrapper = element('div'); wrapper.className = 'table-scroll'; wrapper.tabIndex = 0;
          wrapper.setAttribute('role', 'region'); wrapper.setAttribute('aria-label', uiText('table.scrollable'));
          const table = element('table'); const head = element('thead'); const body = element('tbody');
          const row = (cells: Tokens.TableCell[], header: boolean) => {
            const tr = element('tr');
            for (const cell of cells) {
              const td = element(header ? 'th' : 'td'); if (header) td.setAttribute('scope', 'col');
              if (cell.align) td.className = `align-${cell.align}`;
              td.append(...children(cell)); tr.append(td);
            }
            return tr;
          };
          head.append(row(token.header, true)); for (const cells of token.rows) body.append(row(cells, false));
          table.append(head, body); wrapper.append(table); nodes.push(wrapper); break;
        }
        default: nodes.push(text(value.raw)); break;
      }
    }
    return nodes;
  };

  try {
    // Display-only completion; journal, copy and regenerated input use raw source.
    // The completed string still goes through the same safe lexer/DOM renderer.
    const visibleSource = streaming ? deferOpenMarkerLine(source) : source;
    const proposed = streaming ? remend(visibleSource, { links: false, images: false, inlineCode: false,
      singleTilde: false, strikethrough: false, katex: false, inlineKatex: false, setextHeadings: false,
      htmlTags: false, comparisonOperators: false }) : source;
    // A helper's proposal is not trusted text. Accept only appended emphasis
    // markers that the lexer actually consumes, never visible fabricated stars.
    const suffix = proposed.slice(visibleSource.length);
    const display = proposed === visibleSource || proposed.startsWith(visibleSource) && suffix.length <= 6
      && [...suffix].every(char => char === '*' || char === '_') && closingEmphasis(markdown.lexer(proposed)).endsWith(suffix) ? proposed : visibleSource;
    const tokens = markdown.lexer(display).filter(token => token.type !== 'space' && token.type !== 'def');
    const blocks: Block[] = [];
    for (const [index, token] of tokens.entries()) {
      // Include resolved reference links, not only raw source, in reuse keys.
      const key = JSON.stringify(token);
      const old = previous?.blocks[index];
      if (old?.key === key) { used += old.cost; if (used > MAX_NODES) throw new Error('Markdown node limit'); blocks.push(old); continue; }
      const before = used;
      const node = element('div'); node.className = 'md-block'; node.append(...render([token]));
      blocks.push({ key, node: old ? reconcile(old.node, node) as HTMLElement : node, cost: used - before });
    }
    target.classList.remove('md-plain');
    let cursor = target.firstChild;
    for (const block of blocks) {
      if (block.node !== cursor) target.insertBefore(block.node, cursor);
      cursor = block.node.nextSibling;
    }
    const wanted = new Set(blocks.map(block => block.node));
    for (const node of [...target.childNodes]) if (!wanted.has(node as HTMLElement)) node.remove();
    views.set(target, { source, streaming, blocks });
  } catch { plain(); }
}

function lastContentToken(tokens: readonly Token[]): MarkedToken | undefined {
  const token=tokens.findLast(token=>token.type!=='space') as MarkedToken | undefined;
  if (token?.type==='list') return lastContentToken(token.items.at(-1)?.tokens??[]) ?? token;
  if (token?.type==='blockquote') return lastContentToken(token.tokens) ?? token;
  return token;
}

/** A marker-only open line can still become a list item instead of a thematic break. */
function deferOpenMarkerLine(source: string): string {
  if (source.endsWith('\n')) return source;
  const context=lastContentToken(markdown.lexer(source));
  if (context?.type==='code' || context?.type==='html') return source;
  const start=source.lastIndexOf('\n')+1, line=source.slice(start);
  // A bare number can still become an ordered marker on the next delta.
  // Showing it first and hiding it after the dot would shrink the open tail.
  if (/^(?:\d{1,9}[.)]?|#{1,6}|[*+_=-]+|(?:>\s*)+)\s*$/.test(line.trimStart())) return source.slice(0,start);
  // The full-document lexer above has already excluded real code. Leading
  // indentation here can belong to a nested list, rather than an indented
  // code block. Classify its unfinished marker without that container indent.
  const tokens=markdown.lexer(line.trimStart()).filter(token=>token.type!=='space');
  if (tokens.length!==1) return source;
  const token=tokens[0]!;
  const markerOnly=(token: Token): boolean => token.type==='space' || token.type==='hr'
    || token.type==='list' && (token as Tokens.List).items.every(item=>item.tokens.every(markerOnly))
    || token.type==='blockquote' && (token as Tokens.Blockquote).tokens.every(markerOnly);
  if (markerOnly(token)) return source.slice(0,start);
  return source;
}

function closingEmphasis(tokens: readonly Token[]): string {
  const token = tokens.findLast(token => token.type !== 'space') as MarkedToken | undefined;
  if (!token) return '';
  if (token.type === 'strong' || token.type === 'em') {
    const closer=token.raw.slice(0,token.type==='strong'?2:1);
    return token.raw.endsWith(closer) ? closingEmphasis(token.tokens)+closer : '';
  }
  if (token.type === 'list') return closingEmphasis(token.items.at(-1)?.tokens ?? []);
  if ((token.type === 'paragraph' || token.type === 'text' || token.type === 'heading' || token.type === 'blockquote') && token.tokens) return closingEmphasis(token.tokens);
  return '';
}

/** Preserve completed text/list nodes while the open tail changes, without stale action closures. */
function reconcile(current: Node, incoming: Node): Node {
  if (current.nodeType !== incoming.nodeType || current.nodeName !== incoming.nodeName) return incoming;
  if (current.nodeType === 3) { if (current.textContent !== incoming.textContent) current.textContent = incoming.textContent; return current; }
  if (current.nodeType !== 1) return incoming;
  const before = current as HTMLElement, after = incoming as HTMLElement;
  if (before.attributes.length !== after.attributes.length || [...after.attributes].some(a => before.getAttribute(a.name) !== a.value)) return incoming;
  // Buttons/code copy and link activation close over their exact rendered value.
  if (['A','BUTTON','INPUT'].includes(before.tagName) || before.classList.contains('code-block')) return before.isEqualNode(after) ? before : after;
  let cursor = before.firstChild;
  for (const child of [...after.childNodes]) {
    if (cursor) { const next = cursor.nextSibling, kept = reconcile(cursor, child); if (kept !== cursor) before.replaceChild(kept, cursor); cursor = next; }
    else before.append(child);
  }
  while (cursor) { const next = cursor.nextSibling; cursor.remove(); cursor = next; }
  return before;
}
