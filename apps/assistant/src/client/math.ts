import katex from 'katex';
import type { MarkedExtension } from 'marked';

export interface MathToken { type: 'aegis-math'; raw: string; text: string; display: boolean }

/** Parse delimiters before Markdown consumes backslash escapes. Code stays code. */
function mathToken(source: string, block: boolean): MathToken | undefined {
  const pairs = block ? [['$$', '$$'], ['\\[', '\\]']] : [['$$', '$$'], ['$', '$'], ['\\(', '\\)'], ['\\[', '\\]']];
  for (const [open, close] of pairs) {
    if (!source.startsWith(open!)) continue;
    const end = source.indexOf(close!, open!.length);
    if (end < 0) return;
    const text = source.slice(open!.length, end), raw = source.slice(0, end + close!.length);
    if (!text.trim() || open === '$' && (/^\s|\s$|\n|\$/.test(text) || /\d/.test(source[raw.length] ?? ''))) return;
    return { type: 'aegis-math', raw, text, display: open !== '$' && open !== '\\(' };
  }
}

export const mathExtension: MarkedExtension = { extensions: [
  { name: 'aegis-math', level: 'block', start: source => source.search(/(?:^|\n)(?:\$\$|\\\[)/),
    tokenizer(source) { return mathToken(source, true); } },
  { name: 'aegis-math', level: 'inline', start: source => source.search(/\$|\\[([]/),
    tokenizer(source) { return mathToken(source, false); } },
] };

const MATH_NS = 'http://www.w3.org/1998/Math/MathML';
const elements = new Set(['math','semantics','annotation','mrow','mi','mn','mo','mtext','mspace','msup','msub','msubsup',
  'mover','munder','munderover','mfrac','msqrt','mroot','mtable','mtr','mtd','mpadded','mphantom','menclose','mstyle',
  'mmultiscripts','mprescripts','none']);

/** KaTeX parses TeX; Chromium lays out MathML. No HTML sink, CSS/fonts or network. */
export function renderMath(document: Document, token: MathToken, spend: () => void): Node {
  const fallback = () => { spend(); return document.createTextNode(token.raw); };
  if (token.text.length > 4096 || !document.defaultView) return fallback();
  try {
    const markup = katex.renderToString(token.text, { output: 'mathml', displayMode: token.display,
      trust: false, throwOnError: true, strict: 'error', maxExpand: 100, maxSize: 10, macros: Object.create(null) });
    if (markup.includes('<!')) return fallback();
    const parsed = new document.defaultView.DOMParser().parseFromString(markup, 'application/xml');
    const math = parsed.getElementsByTagNameNS(MATH_NS, 'math')[0];
    if (!math || parsed.getElementsByTagName('parsererror').length) return fallback();
    for (const node of [math, ...math.querySelectorAll('*')]) {
      spend();
      if (node.namespaceURI !== MATH_NS || !elements.has(node.localName)
        || [...node.attributes].some(a => /^on|^(?:xlink:)?href$|^(?:src|style)$/i.test(a.name))) return fallback();
    }
    const wrapper = document.createElement('span'); spend();
    wrapper.className = token.display ? 'math-display' : 'math-inline'; wrapper.append(document.importNode(math, true));
    return wrapper;
  } catch { return fallback(); }
}
