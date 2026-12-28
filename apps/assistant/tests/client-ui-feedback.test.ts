import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate as tick } from 'node:timers/promises';
import { JSDOM } from 'jsdom';
import { createUserMessage } from '../src/client/user-message.ts';
import { taskProgress, taskProgressPhase, toolProgressDetails } from '../src/client/task-progress.ts';
import {uiText} from '../src/ui-locale.ts';
import { cachedPageFavicon } from '../src/client/page-icon.ts';
import { createTurnEvidence } from '../src/client/turn-evidence.ts';
import { setCloseIcon } from '../src/client/icons.ts';
import { installDialogSupport } from './support/dialog.ts';

const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==';

test('an unavailable sent-message edit is hidden while copying remains usable and returns when editable', async t => {
  const dom = new JSDOM('<body></body>', { pretendToBeVisual: true }); t.after(() => dom.window.close());
  const document = dom.window.document, copied: string[] = [];
  Object.defineProperty(dom.window.navigator, 'clipboard', { value: { async writeText(text: string) { copied.push(text); } } });
  const ui = createUserMessage(document, { kind: 'user', key: 'question', text: '受控原问题', selections: [] }, {
    quote: () => document.createElement('span'), readImage: async () => { throw new Error('no image'); },
    update: async () => { assert.fail('unavailable editing must not submit'); },
  });
  t.after(ui.dispose); document.body.append(ui.element);
  const edit = ui.element.querySelector<HTMLButtonElement>('.edit-question')!, copy = ui.element.querySelector<HTMLButtonElement>('.copy-question')!;
  ui.available(false); assert.equal(edit.hidden, true); assert.equal(edit.disabled, true);
  assert.equal(copy.hidden, false); assert.equal(copy.disabled, false); copy.click(); await tick();
  assert.deepEqual(copied, ['受控原问题']); edit.click(); assert.equal(ui.element.querySelector('textarea'), null);
  ui.available(true); assert.equal(edit.hidden, false); assert.equal(edit.getAttribute('aria-label'), '编辑问题');
  edit.click(); assert.ok(ui.element.querySelector('textarea'));
  ui.available(false);
  ui.element.querySelector('textarea')!.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(ui.element.querySelector('textarea'), null); assert.equal(copy.hidden, false);
  assert.equal(document.activeElement, copy, 'keyboard return does not target the hidden edit control');
});

test('live native workspace progress distinguishes reading from actions without leaking inputs or claiming completion',()=>{
  const idle={searches:[],reads:[],readCount:0,thinking:false,compacting:false,hasContext:true,modelPending:true};
  for(const [name,operation,key,phase] of [
    ['browser_workspace','open','progress.openPage','tool'],
    ['browser_workspace','read','progress.viewPage','read'],
    ['browser_workspace','list','progress.viewTabs','tool'],
    ['browser_workspace_action','observe','progress.viewPage','read'],
    ['browser_workspace_observe','','progress.viewPage','read'],
    ['browser_workspace_action','fill','progress.fill','tool'],
    ['browser_workspace_action','click','progress.click','tool'],
    ['browser_workspace_action','scroll','progress.scroll','tool'],
    ['browser_workspace_action','bogus','progress.controlPage','tool'],
    ['browser_workspace_hover','','progress.hover','tool'],
    ['browser_download','','progress.downloading','tool'],
    ['browser_workspace_download','download','progress.downloading','tool'],
    ['browser_workspace_download','download_status','progress.checkDownload','tool'],
    ['browser_workspace_download','bogus','progress.execute','tool'],
    ['browser_workspace','download','progress.execute','tool'],
    ['browser_workspace','bogus','progress.execute','tool'],
  ] as const){
    const tool={name,...toolProgressDetails(JSON.stringify({operation,text:'private',target_id:'tab-3'}))};
    const active={...idle,tools:[tool]};
    assert.equal(taskProgress(active),uiText(key));
    assert.equal(taskProgressPhase(active),phase);
    assert.equal(taskProgress({...active,awaitingApproval:true}),uiText(key === 'progress.downloading' ? 'progress.confirmDownload' : 'progress.awaitingApproval'));
    assert.equal(taskProgress({...active,tools:[tool,{name:'browser_action'}],awaitingApproval:true}),uiText('progress.awaitingApproval'));
    assert.equal(taskProgress({...active,tools:[]}),uiText('progress.waitingForModel'));
  }
});

test('short progress captions name only current received facts and abbreviate long or multiple sources', () => {
  const facts = { pages: [{ sourceId: 'A', title: 'Can I use… Support tables for HTML5, CSS3, etc', url: 'https://caniuse.com/' }],
    searches: [], reads: [], tools: [], readCount: 0, thinking: false, compacting: false, hasContext: true };
  assert.equal(taskProgress(facts), '正在等待模型响应…', 'received material is not an in-flight read');
  const reading = taskProgress({ ...facts, reads: [{ sourceId: 'A', kind: 'read' }] });
  assert.match(reading, /^正在查阅《.*…》资料…$/); assert.ok(Array.from(reading).length < 33);
  const operation = taskProgress({ ...facts, browserTask: { sourceId: 'A' } });
  assert.match(operation, /^正在操作《.*…》网页…$/);
  assert.equal(taskProgress({ ...facts, browserTask: { sourceId: 'unknown' } }), '正在操作网页…');
  assert.equal(taskProgress({ ...facts, pages: Array.from({ length: 20 }, (_, index) => ({ ...facts.pages[0]!, sourceId: String(index) })) }), '正在等待模型响应…');
  assert.equal(taskProgress({ ...facts, pages: [] }), '正在等待模型响应…');
  assert.equal(taskProgress({ ...facts, pages: [], hasContext: false }), '正在准备本轮请求…');
  assert.equal(taskProgress({ ...facts, pages: [], thinking: true }), '正在思考…');
  for (const caption of [reading, operation]) assert.doesNotMatch(caption, /已提供|等待模型|准备下一步|分析/);
});

test('search cards keep summary provenance and use cached same-origin favicons with a network-free fallback', t => {
  const dom = new JSDOM('<body></body>'); t.after(() => dom.window.close()); installDialogSupport(dom.window);
  const document = dom.window.document, cache = new Map([['https://docs.example.test/current-tab', png]]);
  assert.equal(cachedPageFavicon(cache, 'https://docs.example.test/search-result'), png);
  for (const url of ['http://docs.example.test/search-result', 'https://docs.example.test.evil.test/', 'https://unopened.test/', 'invalid'])
    assert.equal(cachedPageFavicon(cache, url), undefined);
  const evidence = { searches: [{ key: 'search', display: { sources: [
    { title: 'Known site result', url: 'https://docs.example.test/guide', snippet: 'SEARCH SUMMARY ONLY' },
    { title: 'Unopened site result', url: 'https://unopened.test/guide', snippet: 'SECOND SEARCH SUMMARY' },
  ], truncated: false, completedAt: 1794760000000 } }] };
  const original = structuredClone(evidence);
  const ui = createTurnEvidence(document, () => {}, url => cachedPageFavicon(cache, url));
  t.after(ui.dispose); document.body.append(ui.element); ui.update(evidence);
  const sourceButton = ui.element.querySelector<HTMLButtonElement>('.source-toggle')!;
  assert.equal(sourceButton.querySelector('.source-label')!.textContent, '来源', 'the visible source entry has a name without a count');
  assert.equal(sourceButton.getAttribute('aria-label'), '查看来源，2项', 'assistive detail remains available');
  assert.equal(sourceButton.querySelector('.shared-icons')!.getAttribute('aria-hidden'), 'true');
  const cards = ui.element.querySelectorAll<HTMLElement>('.search-sources .source-card'); assert.equal(cards.length, 2);
  for (const card of cards) {
    assert.equal(card.querySelector('small')!.textContent, '搜索结果'); assert.match(card.querySelector('small')!.title, /摘要.*未读取.*全文/);
  }
  assert.equal(cards[0]!.querySelector('img')!.getAttribute('src'), png);
  assert.equal(cards[1]!.querySelector('.source-monogram')?.textContent, 'U');
  assert.equal(sourceButton.querySelector('.source-monogram')?.textContent, 'U');
  assert.equal(ui.element.querySelector('.search-sources')!.getAttribute('data-kind'), 'search');
  assert.deepEqual(evidence, original, 'display wording does not rewrite official source facts');
  assert.equal(ui.element.querySelector('p')!.textContent, 'SEARCH SUMMARY ONLY');
  cards[0]!.querySelector('img')!.dispatchEvent(new dom.window.Event('error'));
  assert.equal(cards[0]!.querySelector('.source-monogram')?.textContent, 'D');
  for (const image of ui.element.querySelectorAll('img')) assert.match(image.src, /^data:image\/png;base64,/);
  cache.set('https://unopened.test/', png); ui.refreshIcons();
  assert.equal(cards[1]!.querySelector('img')?.src, png, 'real browser metadata replaces the local source fallback');
  assert.equal(sourceButton.querySelector('.source-monogram'), null);
  assert.deepEqual(evidence, original);
});

test('the common close glyph preserves accessible labels and existing click ownership', t => {
  const dom = new JSDOM('<body><button type="button" aria-label="关闭引用预览">×</button></body>'); t.after(() => dom.window.close());
  const button = dom.window.document.querySelector('button')!; let closed = 0;
  button.addEventListener('click', () => { closed++; }); setCloseIcon(button);
  assert.equal(button.classList.contains('close-button'), true); assert.equal(button.getAttribute('aria-label'), '关闭引用预览');
  assert.equal(button.querySelector('svg')!.getAttribute('aria-hidden'), 'true');
  button.querySelector('path')!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })); assert.equal(closed, 1);
});
