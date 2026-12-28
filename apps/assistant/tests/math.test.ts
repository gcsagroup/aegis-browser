import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';
import { renderMarkdown } from '../src/client/markdown.ts';

function view() {
  const dom = new JSDOM('<!doctype html><body><div id="answer"></div></body>');
  const target = dom.window.document.getElementById('answer')!;
  return { dom, target, render(text: string, streaming = false) { renderMarkdown(target, text, { openLink() {} }, streaming); } };
}
test('the screenshot multiplication and inequality render as native math in paragraphs and tables', t => {
  const h = view(); t.after(() => h.dom.window.close());
  h.render('目标为 44 $\\times$ 44 CSS 像素。\n\n| 最小 | 增强 |\n|---|---|\n| $\\ge$ 24 $\\times$ 24 | $\\ge$ 44 $\\times$ 44 |');
  assert.equal(h.target.querySelectorAll('math').length, 5);
  assert.deepEqual([...h.target.querySelectorAll('mo')].map(node => node.textContent), ['×', '≥', '×', '≥', '×']);
  assert.equal(h.target.querySelectorAll('table').length, 1);
  assert.equal(h.target.querySelector('math')!.namespaceURI, 'http://www.w3.org/1998/Math/MathML');
});
test('standard backslash and display delimiters survive Markdown escaping and support fractions', t => {
  const h = view(); t.after(() => h.dom.window.close());
  h.render('行内 \\(x^2\\) 与 $\\alpha$\n\n$$\\displaystyle\\frac{1}{2}$$\n\n\\[\\sqrt{x}\\]\n');
  assert.equal(h.target.querySelectorAll('math').length, 4);
  assert.equal(h.target.querySelectorAll('mfrac').length, 1); assert.equal(h.target.querySelectorAll('msqrt').length, 1);
  assert.equal(h.target.querySelectorAll('.math-display').length, 2);
});
test('prices, escaped dollars, code and incomplete expressions retain literal meaning', t => {
  const h = view(); t.after(() => h.dom.window.close());
  h.render('价格 $5 到 $10，转义 \\$20。`$\\times$`\n\n```tex\n$\\ge$ 44\n```\n\n未完成 $\\frac{1}{2}');
  assert.equal(h.target.querySelectorAll('math').length, 0); assert.match(h.target.textContent!, /价格 \$5 到 \$10/);
  assert.equal(h.target.querySelector('code')!.textContent, '$\\times$');
});
test('untrusted TeX cannot create links, images, script, style or persistent macros', t => {
  const h = view(); t.after(() => h.dom.window.close());
  for (const expression of ['\\href{javascript:alert(1)}{click}', '\\includegraphics{https://example.test/beacon}', '\\htmlStyle{color:red}{x}', '\\def\\x{\\x}\\x']) {
    h.render(`$${expression}$`); assert.equal(h.target.querySelectorAll('a,img,script,style,[style],[href],[src]').length, 0);
  }
  h.render('$\\gdef\\privateMacro{123}\\privateMacro$'); h.render('$\\privateMacro$');
  assert.equal(h.target.querySelectorAll('math').length, 0); assert.equal(h.target.textContent, '$\\privateMacro$');
});
test('streaming completion preserves a settled paragraph and renders the closed formula', t => {
  const h = view(); t.after(() => h.dom.window.close());
  h.render('已经完成。\n\n44 $\\ti', true); const first = h.target.querySelector('p');
  h.render('已经完成。\n\n44 $\\times$ 44', true); assert.equal(h.target.querySelector('p'), first);
  h.render('已经完成。\n\n44 $\\times$ 44'); assert.equal(h.target.querySelector('mo')?.textContent, '×');
});
