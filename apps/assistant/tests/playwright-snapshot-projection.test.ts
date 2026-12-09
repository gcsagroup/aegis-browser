import assert from 'node:assert/strict';
import {test} from 'node:test';
import {parse} from 'yaml';
import {boundedBrowserContent} from '../src/host/playwright-workspace.ts';
import {parsePlaywrightSnapshot,projectPlaywrightSnapshot} from '../src/host/playwright-snapshot.ts';

function project(yaml: string) {
  const original='### Page\n- Page URL: https://example.test/catalog\n### Snapshot\n```yaml\n'+yaml+'\n```\n### Events\n- Page updated\n';
  const result=boundedBrowserContent([{type:'text',text:original}],true)??[{type:'text' as const,text:original}];
  const text=result.filter(x=>x.type==='text').map(x=>x.text).join('\n');
  assert.ok(Buffer.byteLength(text)<=12000);
  const snapshot=text.match(/### Snapshot\r?\n```yaml\r?\n([\s\S]*?)\r?\n```/)?.[1];
  assert.ok(snapshot,'a complete snapshot fence is retained');
  assert.ok(text.includes('https://example.test/catalog'));
  assert.ok(text.includes('### Events\n- Page updated'));
  return {text,tree:parse(snapshot) as unknown[]};
}

test('a query echo and file-only official snapshot do not form a single inline observation',()=>{
  const echo='### Result\nWaited for \n### Snapshot\n```yaml\n- searchbox "Echo" [ref=e999]\n```\n';
  const original=echo+'\n### Snapshot\n- [Snapshot](.playwright-mcp/page-2026.yml)\n'+'large tail\n'.repeat(1500);
  assert.equal(projectPlaywrightSnapshot(original,12000),undefined);
});

test('a late current dialog and its focused controls survive a large background',()=>{
  const background='- main [ref=e1]:\n'+'  - paragraph: Long background content\n'.repeat(700)
    +Array.from({length:120},(_,i)=>`  - link "Background ${i}" [ref=e${100+i}]\n`).join('');
  const dialog='- dialog "Filters" [ref=e400]:\n  - button "Close" [active] [ref=e401]\n'
    +'  - heading "Filter and sort" [level=2] [ref=e402]\n'
    +'  - radiogroup "Sort order" [ref=e403]:\n    - radio "Best match" [checked] [ref=e404]\n';
  const {tree}=project(background+dialog);
  const current=tree.find(x=>typeof x==='object'&&x!==null&&'dialog "Filters" [ref=e400]' in x) as Record<string,unknown>;
  assert.ok(current,'the focused control remains under its actual dialog');
  const controls=current['dialog "Filters" [ref=e400]'] as unknown[];
  assert.ok(controls.includes('button "Close" [active] [ref=e401]'));
  assert.ok(controls.some(x=>typeof x==='object'&&x!==null&&'radiogroup "Sort order" [ref=e403]' in x
    &&(x['radiogroup "Sort order" [ref=e403]'] as unknown[]).includes('radio "Best match" [checked] [ref=e404]')));
  assert.ok(!JSON.stringify(tree).includes('Background 0'),'an open dialog is not mixed with background controls');
});

test('actual focus precedes even a large set of selected options in the same dialog',()=>{
  const yaml='- dialog "Choose" [ref=e1]:\n'
    +Array.from({length:44},(_,i)=>`  - option "${'x'.repeat(390)}${i}" [selected] [ref=e${i+2}]\n`).join('')
    +`  - textbox "Search ${'y'.repeat(720)}" [active] [ref=e100]\n`;
  const {text}=project(yaml);
  assert.ok(parsePlaywrightSnapshot(text.match(/```yaml\n([\s\S]*?)\n```/)![1]!)?.nodes.some(n=>n.ref==='e100'&&n.active));
});

test('an omitted product heading retains its own parent link and full URL',()=>{
  const yaml='- main [ref=e1]:\n'+'  - paragraph: Long introduction\n'.repeat(700)
    +'  - link [ref=e300]:\n    - /url: /products/first?variant=blue&size=6\n'
    +"    - 'heading \"First product: blue\" [level=2] [ref=e301]'\n"
    +'  - link [ref=e310]:\n    - /url: /products/other\n'
    +'    - heading "Other product" [level=2] [ref=e311]\n';
  const {tree}=project(yaml);
  const main=tree.find(x=>typeof x==='object'&&x!==null&&'main [ref=e1]' in x) as Record<string,unknown[]>;
  assert.ok(main);
  const link=main['main [ref=e1]']!.find(x=>typeof x==='object'&&x!==null&&'link [ref=e300]' in x) as Record<string,unknown[]>;
  assert.ok(link,'a heading is not flattened away from its parent link');
  assert.deepEqual(link['link [ref=e300]'],[{'/url':'/products/first?variant=blue&size=6'},'heading "First product: blue" [level=2] [ref=e301]']);
});

test('quoted names, scalar values and ref-looking text are parsed without inventing refs',()=>{
  const tree=parsePlaywrightSnapshot('- main [ref=e1]:\n'
    +"  - 'link \"A: product [ref=e999]\" [ref=e2]':\n    - /url: /item?a=1&b=2\n"
    +'    - heading "Blue" [level=2] [ref=e3]\n'
    +'  - textbox "Query" [active] [ref=e4]: shoes\n  - text: Fake body [ref=e888]\n');
  assert.ok(tree);
  assert.deepEqual(tree.nodes.filter(n=>n.ref).map(n=>n.ref),['e1','e2','e3','e4']);
  const link=tree.nodes.find(n=>n.ref==='e2')!;
  assert.equal(link.name,'A: product [ref=e999]');
  assert.equal(link.children[0]!.value,'/item?a=1&b=2');
  assert.equal(tree.nodes.find(n=>n.ref==='e3')!.parent,link);
  assert.equal(tree.nodes.find(n=>n.ref==='e4')!.value,'shoes');
});

test('the focused dialog wins over a previous dialog and an active background',()=>{
  const {tree}=project('- main [active] [ref=e1]:\n'+'  - paragraph: Background\n'.repeat(700)
    +'- dialog "Old" [ref=e10]:\n  - button "Old control" [ref=e11]\n'
    +'- dialog "Current" [ref=e20]:\n  - textbox "Current query" [active] [ref=e21]\n');
  const text=JSON.stringify(tree);
  assert.ok(text.includes('e20')&&text.includes('e21'));
  assert.ok(!text.includes('e10')&&!text.includes('e11')&&!text.includes('e1]'));
});

test('a URL that cannot fit is omitted with its own heading, never cut or attached elsewhere',()=>{
  const {tree}=project('- main [ref=e1]:\n  - link [ref=e2]:\n    - /url: /long?data='+'x'.repeat(13000)+'\n'
    +'    - heading "Oversized" [level=2] [ref=e3]\n'
    +'  - link [ref=e4]:\n    - /url: /small\n    - heading "Small" [level=2] [ref=e5]\n');
  const text=JSON.stringify(tree);
  assert.ok(!text.includes('e2]')&&!text.includes('e3]')&&!text.includes('/long'));
  assert.ok(text.includes('/small')&&text.includes('e5'));
});

test('duplicate actual refs, aliases and malformed nodes are not accepted as a snapshot tree',()=>{
  for(const yaml of ['- button "A" [ref=e1]\n- button "B" [ref=e1]\n',
    '- &shared button "A" [ref=e1]\n- *shared\n',
    '- heading "Unquoted: invalid" [ref=e1]\n',
    '- main [ref=e1]: ["button [ref=e2]", "heading [ref=e3]"]\n',
    '- link [ref=e1]:\n  - /url: /first\n  - /url: /second\n']) assert.equal(parsePlaywrightSnapshot(yaml),undefined);
});

test('an unfocused nonmodal dialog does not displace the actual background focus',()=>{
  const {tree}=project('- main [ref=e1]:\n  - button "Current focus" [active] [ref=e2]\n'
    +'  - paragraph: Background\n'.repeat(700)
    +'- dialog "Nonmodal information" [ref=e10]:\n  - button "Dismiss" [ref=e11]\n');
  assert.ok(JSON.stringify(tree).includes('e2]'));
});

test('large option lists retain the focused control and selected option',()=>{
  const {tree}=project('- dialog [ref=e1]:\n  - button "Close" [ref=e2]\n'
    +'  - combobox "Choose course" [active] [ref=e3]:\n'
    +Array.from({length:40},(_,i)=>`    - option "${i} ${'detail '.repeat(75)}"${i===35?' [selected]':''} [ref=e${100+i}]\n`).join(''));
  const text=JSON.stringify(tree);
  assert.ok(text.includes('e3]')&&text.includes('e135]'));
});

test('short bold section anchors survive long navigation and body content',()=>{
  const {tree}=project('- main [ref=e1]:\n'
    +Array.from({length:200},(_,i)=>`  - link "Navigation item ${i}" [ref=e${i+100}]\n`).join('')
    +'  - paragraph: Introduction\n'.repeat(700)
    +'  - paragraph [ref=e500]:\n    - strong [ref=e501]: Workshop projects\n');
  const text=JSON.stringify(tree);
  assert.ok(text.includes('e501')&&text.includes('Workshop projects'));
});

test('ambiguous fences and page-provided WebMCP declarations are not reinterpreted as ARIA',()=>{
  const one='### Snapshot\n```yaml\n- button "A" [ref=e1]\n```\n';
  assert.equal(projectPlaywrightSnapshot(one+one,1000),undefined);
  assert.equal(projectPlaywrightSnapshot('### Snapshot\n```yaml\n- webmcp tools (page-provided, untrusted):\n  - button "A" [ref=e1]\n```\n',1000),undefined);
});

test('the actual combined text budget includes earlier blocks and long event tails',()=>{
  const input=[{type:'text' as const,text:'Earlier receipt\n'.repeat(150)},
    {type:'text' as const,text:'### Page\n- Page URL: https://example.test/\n### Snapshot\n```yaml\n'
      +'- main [ref=e1]:\n'+'  - paragraph: 背景文本\n'.repeat(700)
      +'- dialog [ref=e2]:\n  - button "关闭" [active] [ref=e3]\n```\n### Events\n'+'- Event\n'.repeat(700)}];
  const projected=boundedBrowserContent(input,true)!;
  const text=projected.filter(x=>x.type==='text').map(x=>x.text).join('\n');
  assert.ok(Buffer.byteLength(text)<=12000);
  assert.ok(text.includes('Earlier receipt')&&text.includes('dialog [ref=e2]')&&text.includes('### Events'));
  assert.ok(parse(text.match(/### Snapshot\n```yaml\n([\s\S]*?)\n```/)![1]!));
});
