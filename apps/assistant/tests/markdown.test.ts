import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';
import { renderMarkdown } from '../src/client/markdown.ts';

function view() {
  const dom = new JSDOM('<!doctype html><body><div class="assistant"></div></body>', { url: 'http://127.0.0.1:1234' });
  const target = dom.window.document.querySelector<HTMLElement>('.assistant')!;
  const links: string[] = [];
  return { dom, target, links, render(source: string) { renderMarkdown(target, source, { openLink: url => links.push(url) }); } };
}

test('bare URL boundaries leave Chinese punctuation and following sentences outside the link',t=>{
 const h=view();t.after(()=>h.dom.window.close());
 const sources=[
  ['https://xkcd.com/1054/（标题来自归档）','https://xkcd.com/1054/'],
  ['https://example.org/a_(b)（附注还没写完','https://example.org/a_(b)'],
  ['https://example.org/中文【出处】','https://example.org/%E4%B8%AD%E6%96%87'],
  ['www.example.org/search?q=1&v=2（索引）','http://www.example.org/search?q=1&v=2'],
  ['已在后台打开百度首页（https://www.baidu.com/）。如果需要把页面切到前台，请告诉我。','https://www.baidu.com/'],
  ['页面仍停留在原来的 https://www.baidu.com/，未发生导航。','https://www.baidu.com/'],
  ['看 https://example.org/a)。后面是说明。','https://example.org/a'],
  ['看 www.example.org/a；下一句。','http://www.example.org/a'],
  ['看 https://docs。example.org/guide。下一句。','https://docs.example.org/guide'],
  ['看 https://docs。例子.example.org。下一句。','https://docs.xn--fsqu00a.example.org/'],
  ['看 https://docs。例子。example.org。下一句。','https://docs.xn--fsqu00a.example.org/'],
  ['看 https://example.org。后面是说明。','https://example.org/'],
 ];
 for(const [source,expected] of sources){
  for(const streaming of [true,false]){
   renderMarkdown(h.target,source!,{openLink:url=>h.links.push(url)},streaming);
   const a=h.target.querySelector('a')!;assert.equal(a?.href,expected);assert.equal(h.target.textContent,source);
   a.dispatchEvent(new h.dom.window.MouseEvent('click',{bubbles:true,cancelable:true}));assert.equal(h.links.at(-1),expected);
  }
 }
});

test('explicit URLs and unambiguous Unicode paths retain their destinations',t=>{
 const h=view();t.after(()=>h.dom.window.close());
 h.render('[明确地址](https://example.org/中文，路径) <https://example.org/中文，路径> https://example.org/中文路径?词=你好&v=1 https://example.org/a_(b)。说明 https://example.org/%E3%80%82');
 assert.deepEqual([...h.target.querySelectorAll('a')].map(a=>a.href),[
  'https://example.org/%E4%B8%AD%E6%96%87%EF%BC%8C%E8%B7%AF%E5%BE%84',
  'https://example.org/%E4%B8%AD%E6%96%87%EF%BC%8C%E8%B7%AF%E5%BE%84',
  'https://example.org/%E4%B8%AD%E6%96%87%E8%B7%AF%E5%BE%84?%E8%AF%8D=%E4%BD%A0%E5%A5%BD&v=1',
  'https://example.org/a_(b)','https://example.org/%E3%80%82']);
});

test('open nested emphasis and numbered markers wait for content without replacing completed list text', t => {
  const h = view(); t.after(() => h.dom.window.close());
  const prefix = '1. 第一项\n    - 第二层\n        - 第三层\n\n            已完成的段落。\n\n';
  renderMarkdown(h.target, prefix, { openLink() {} }, true);
  const paragraph = [...h.target.querySelectorAll('p')].find(node => node.textContent === '已完成的段落。');
  for (const tail of ['            *', '            **', '            5', '            5.', '            5.  ']) {
    renderMarkdown(h.target, prefix + tail, { openLink() {} }, true);
    assert.equal(h.target.querySelectorAll('li').length, 3, tail);
    assert.equal([...h.target.querySelectorAll('p')].find(node => node.textContent === '已完成的段落。'), paragraph);
  }
  renderMarkdown(h.target, prefix + '            **新增内容', { openLink() {} }, true);
  assert.match(h.target.textContent ?? '', /新增内容/);
});

test('Markdown renders paragraphs, nested lists, tasks, quotes, tables and inline formatting', t => {
  const h = view(); t.after(() => h.dom.window.close());
  h.render('# 标题\n\n第一段 **重点**、*强调*、~~删除~~ 和 `x < y`。\n换行并入段落。\n\n第二段。  \n硬换行。\n\n3. 第三项\n   - 子项\n4. 第四项\n\n- [x] 完成\n- [ ] 待办\n\n> 引用 **内容**\n\n---\n\n| 名称 | 数量 |\n| :--- | ---: |\n| 苹果 | 2 |');
  assert.equal(h.target.querySelector('h2')?.textContent, '标题');
  assert.equal(h.target.querySelector('strong')?.textContent, '重点');
  assert.equal(h.target.querySelector('em')?.textContent, '强调');
  assert.equal(h.target.querySelector('del')?.textContent, '删除');
  assert.equal(h.target.querySelector('code')?.textContent, 'x < y');
  assert.equal(h.target.querySelector('ol')?.start, 3);
  assert.equal(h.target.querySelector('ol > li > ul > li')?.textContent, '子项');
  assert.equal(h.target.querySelectorAll('input[type=checkbox]:disabled').length, 2);
  assert.equal(h.target.querySelectorAll('input:checked').length, 1);
  assert.equal(h.target.querySelector('blockquote strong')?.textContent, '内容');
  assert.equal(h.target.querySelectorAll('br').length, 1);
  assert.equal(h.target.querySelectorAll('hr').length, 1);
  assert.equal(h.target.querySelector('th[scope=col]')?.textContent, '名称');
  assert.equal(h.target.querySelector('tbody td.align-right')?.textContent, '2');
  assert.equal(h.target.querySelector('.table-scroll')?.getAttribute('tabindex'), '0');
});

test('entities decode as text once; fenced/inline code remain verbatim', t => {
  const h = view(); t.after(() => h.dom.window.close());
  const code = 'const html = "<img src=x onerror=alert(1)> &amp;";\n\treturn 1 < 2;';
  h.render('Tom &amp; Jerry &copy; &lt;img&gt; &amp;lt; \\<b> `&amp; <x>`\n\n```html\n' + code + '\n```');
  assert.ok(h.target.textContent?.includes('Tom & Jerry © <img> &lt; <b> &amp; <x>'));
  assert.equal(h.target.querySelector('pre code')?.textContent, code);
  assert.equal(h.target.querySelectorAll('img,b,script').length, 0);
  assert.equal(h.target.querySelector('.code-heading span')?.textContent, 'html');
});

test('raw HTML and dangerous Markdown destinations never create executable/fetching DOM', t => {
  const h = view(); t.after(() => h.dom.window.close());
  h.render('<script>window.hacked = true</script>\n\n<iframe src="https://evil.invalid"></iframe>\n\n<img src=x onerror="alert(1)">\n\n[x](javascript:alert%281%29) [y](data:text/html,hi) [f](file:///C:/test) [c](chrome://settings) [u](https://user:pass@example.com) [r](/bridge/view/close)\n\n![远程图片](https://images.invalid/pixel)');
  assert.equal(h.target.querySelectorAll('script,iframe,img,svg,style,object,form,video,audio').length, 0);
  assert.equal(h.target.querySelectorAll('[onclick],[onerror],[src]').length, 0);
  const anchors = [...h.target.querySelectorAll('a')];
  assert.equal(anchors.length, 1, 'only the explicit safe image-source link is navigable');
  assert.equal(anchors[0]!.textContent, '图片：远程图片');
  assert.deepEqual(h.links, [], 'rendering must not navigate');
  assert.ok(h.target.textContent?.includes('<script>'));
});

test('absolute links, reference links and autolinks activate the action and cancel side-panel navigation', t => {
  const h = view(); t.after(() => h.dom.window.close());
  h.render('[官方 **网站**](https://example.com/?a=1&amp;b=2 "说明")、[引用][ref]，https://example.org/path\n\n[ref]: https://example.net/');
  const anchors = [...h.target.querySelectorAll('a')];
  assert.equal(anchors.length, 3);
  assert.equal(anchors[0]!.href, 'https://example.com/?a=1&b=2');
  assert.equal(anchors[0]!.querySelector('strong')?.textContent, '网站');
  assert.equal(anchors[0]!.rel, 'noopener noreferrer');
  const click = new h.dom.window.MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
  anchors[0]!.dispatchEvent(click); assert.equal(click.defaultPrevented, true);
  const middle = new h.dom.window.MouseEvent('auxclick', { bubbles: true, cancelable: true, button: 1 });
  anchors[1]!.dispatchEvent(middle); assert.equal(middle.defaultPrevented, true);
  assert.deepEqual(h.links, ['https://example.com/?a=1&b=2', 'https://example.net/']);
});

test('streamed incomplete fences settle correctly and unchanged earlier blocks retain DOM/selection', t => {
  const h = view(); t.after(() => h.dom.window.close());
  h.render('稳定的 **首段**。\n\n```ts\nconst');
  const stable = h.target.firstElementChild!;
  const range = h.dom.window.document.createRange(); range.selectNodeContents(stable);
  h.dom.window.getSelection()!.addRange(range);
  const selected = h.dom.window.getSelection()!.toString();
  h.render('稳定的 **首段**。\n\n```ts\nconst value = 1;\n```\n\n- 完成');
  assert.equal(h.target.firstElementChild, stable);
  assert.equal(h.dom.window.getSelection()!.toString(), selected);
  assert.equal(h.target.querySelector('pre code')?.textContent, 'const value = 1;');
  assert.equal(h.target.querySelector('li')?.textContent, '完成');
  const settled = h.target.lastElementChild;
  h.render('稳定的 **首段**。\n\n```ts\nconst value = 1;\n```\n\n- 完成');
  assert.equal(h.target.lastElementChild, settled);
});

test('late reference definitions update resolved links in otherwise unchanged blocks', t => {
  const h = view(); t.after(() => h.dom.window.close());
  h.render('[来源][ref]'); assert.equal(h.target.querySelector('a'), null);
  h.render('[来源][ref]\n\n[ref]: https://example.com/');
  assert.equal(h.target.querySelector('a')?.href, 'https://example.com/');
});

test('copy writes only the clicked code, reports rejection honestly and never reads the clipboard', async t => {
  const h = view(); t.after(() => h.dom.window.close());
  const writes: string[] = [];
  let denied = false;
  Object.defineProperty(h.dom.window.navigator, 'clipboard', { value: {
    async writeText(value: string) { if (denied) throw new Error('denied'); writes.push(value); },
    readText() { assert.fail('clipboard read is forbidden'); },
  } });
  h.render('```ts\nconst answer = 42;\n```');
  const copy = h.target.querySelector('button')!;
  assert.deepEqual(writes, []);
  copy.click(); copy.click(); await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(writes, ['const answer = 42;']); assert.equal(copy.textContent, '已复制');
  denied = true; copy.click(); await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(writes, ['const answer = 42;']); assert.equal(copy.disabled, false);
  assert.ok(h.target.querySelector('[role=status]')?.textContent?.includes('复制失败'));
  assert.equal(h.target.querySelector('[role=status]')?.className, 'copy-notice', 'failure instructions must be visible');
  assert.notEqual(copy.textContent, '已复制');
});

test('very large or deeply nested Markdown falls back to complete literal text', t => {
  const h = view(); t.after(() => h.dom.window.close());
  for (const source of ['**long**\n'.repeat(13_000), '> '.repeat(70) + 'deep', '*x* '.repeat(3100)]) {
    h.render(source);
    assert.equal(h.target.textContent, source);
    assert.equal(h.target.childElementCount, 0);
  }
  h.render('**恢复正常**'); assert.equal(h.target.querySelector('strong')?.textContent, '恢复正常');
});

test('streaming bold does not pass through italic, and the same raw text settles with standard parsing', t => {
  const h=view();t.after(()=>h.dom.window.close());
  for(const source of ['- **Opening times','- **Opening times*','- **Opening times**']) {
    renderMarkdown(h.target,source,{openLink:()=>{}},true);
    assert.equal(h.target.querySelector('strong')?.textContent,'Opening times');assert.equal(h.target.querySelector('em'),null);
  }
  renderMarkdown(h.target,'**未完成',{openLink:()=>{}},true);assert.equal(h.target.querySelector('strong')?.textContent,'未完成');
  renderMarkdown(h.target,'**未完成',{openLink:()=>{}},false);
  assert.equal(h.target.querySelector('strong'),null);assert.equal(h.target.textContent,'**未完成');
});

test('CJK emphasis adjacent to punctuation renders in final and streamed answers without changing literal code or escapes', t => {
  const h = view(); t.after(() => h.dom.window.close());
  for (const [source, expected] of [
    ['为了让你秒懂，用**“给书包加东西”**来做例子。', '“给书包加东西”'],
    ['如果你手里有一个**“文具盒”**。', '“文具盒”'],
    ['这是**中文。**示例', '中文。'],
    ['我可以强调**这个`code`**吗？', '这个code'],
    ['这是**[来源](https://example.test/section#part)**的证据', '来源'],
  ]) {
    h.render(source); assert.equal(h.target.querySelector('strong')?.textContent, expected, source);
    for (let end = 1; end <= source.length; end++) renderMarkdown(h.target, source.slice(0, end), { openLink: () => {} }, true);
    renderMarkdown(h.target, source, { openLink: () => {} }, false);
    assert.equal(h.target.querySelector('strong')?.textContent, expected, `settled ${source}`);
    assert.doesNotMatch(h.target.textContent!, /\*\*/);
  }
  for (const source of ['`**“原样”**`', '```txt\n**“原样”**\n```', '\\*\\*“原样”\\*\\*', '英文a**()**b']) {
    h.render(source); assert.equal(h.target.querySelector('strong'), null, source);
    assert.match(h.target.textContent!, /\*\*/);
  }
});

test('growing a list preserves completed nodes and selection, including tight-to-loose transitions', t=>{
  const h=view();t.after(()=>h.dom.window.close());h.render('- **第一项**：已完成\n- 第二项');
  const item=h.target.querySelector('li')!,text=item.querySelector('strong')!.firstChild!;
  const range=h.dom.window.document.createRange();range.selectNodeContents(text);h.dom.window.getSelection()!.addRange(range);
  for(const source of ['- **第一项**：已完成\n- 第二项增长','- **第一项**：已完成\n- 第二项增长\n\n- 第三项']){
    h.render(source);assert.equal(h.target.querySelector('li'),item);assert.equal(item.querySelector('strong')!.firstChild,text);
    assert.equal(h.dom.window.getSelection()!.toString(),'第一项');
  }
});

test('streaming completion stays out of code and final output, and never bypasses safe destinations', t=>{
  const h=view();t.after(()=>h.dom.window.close());
  for(const source of ['`**原样`','```txt\n**原样\n```','\\*原样\\*']){
    renderMarkdown(h.target,source,{openLink:()=>{}},true);assert.equal(h.target.querySelector('strong'),null);
    const shown=h.target.textContent;renderMarkdown(h.target,source,{openLink:()=>{}},false);assert.equal(h.target.textContent,shown);
  }
  renderMarkdown(h.target,'**重点 [x](javascript:alert%281%29) <img src=x onerror=alert(1)>',{openLink:()=>{}},true);
  assert.equal(h.target.querySelectorAll('a,img,script,[onerror],[src]').length,0);
});

test('a completion proposal cannot display fabricated stars in operators, escaped text or URLs', t=>{
  const h=view();t.after(()=>h.dom.window.close());
  for(const source of ['10 ** 3','a_ b','\\**raw','[x](https://example.com/**raw)','**a\\','__a\\','_** a','**_ a']){
    h.render(source);const text=h.target.textContent;
    renderMarkdown(h.target,source,{openLink:()=>{}},true);assert.equal(h.target.textContent,text,source);
  }
});

test('an open list marker cannot flash a thematic break, while final breaks and code stay exact', t=>{
  const h=view();t.after(()=>h.dom.window.close());const base='* **已完成**：保留这一项\n';
  renderMarkdown(h.target,base,{openLink:()=>{}},true);const first=h.target.querySelector('li');
  for(const suffix of ['*','* ','* *','* **']){
    renderMarkdown(h.target,base+suffix,{openLink:()=>{}},true);assert.equal(h.target.querySelector('hr'),null,suffix);
    assert.equal(h.target.querySelectorAll('li').length,1);assert.equal(h.target.querySelector('li'),first);
  }
  renderMarkdown(h.target,base+'* **下一项',{openLink:()=>{}},true);
  assert.equal(h.target.querySelectorAll('li').length,2);assert.equal(h.target.querySelector('li'),first);
  renderMarkdown(h.target,base+'* **',{openLink:()=>{}},false);assert.ok(h.target.querySelector('hr'));
  renderMarkdown(h.target,'```txt\n* **',{openLink:()=>{}},true);assert.equal(h.target.querySelector('pre code')?.textContent,'* **');
  for(const source of ['> * **已完成**\n> * **','- item\n  > * **已完成**\n  > * **']){
    renderMarkdown(h.target,source,{openLink:()=>{}},true);assert.equal(h.target.querySelector('hr'),null);
    renderMarkdown(h.target,source,{openLink:()=>{}},false);assert.ok(h.target.querySelector('hr'));
  }
});

test('conversation links distinguish plain activation from explicit new tabs', t => {
  const h = view(); t.after(() => h.dom.window.close());
  const requested: boolean[] = [];
  renderMarkdown(h.target, 'https://melvor2wiki.github.io/skill-cooking/', {
    openLink: (_, newTab) => requested.push(!!newTab),
  });
  const link = h.target.querySelector('a')!;
  for (const init of [{button: 0}, {button: 0, ctrlKey: true}, {button: 0, metaKey: true}, {button: 1}]) {
    link.dispatchEvent(new h.dom.window.MouseEvent(init.button ? 'auxclick' : 'click', init));
  }
  assert.deepEqual(requested, [false, true, true, true]);
});
