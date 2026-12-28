import assert from 'node:assert/strict';
import {test} from 'node:test';
import {chromium} from 'playwright-core';
import {consume, cuaClick, currentPoint, paired, remember, sampleFrame} from '../src/browser/workpage-cu.ts';

const scope = {session:'session', rid:'request', epoch:'before', target:'tab', stamp:'stamp'};

test('a screenshot cannot authorize another view, request, document or control epoch', () => {
  const view = {origin:1, w:101, h:101, x:0, y:0, step:5, dpr:1};
  const frame = {view, boxes:[{id:7, rect:[10,10,90,90], points:[5100], digest:'button'}]};
  const owner = {};
  const key = remember(owner, scope, frame, 'observation');
  for (const field of Object.keys(scope)) {
    assert.deepEqual(consume(owner, {...scope, [field]:'changed'}, key, 500, 500), {reason:'visual-scope-mismatch'});
  }
  assert.deepEqual(consume({}, scope, key, 500, 500), {reason:'no-visual-binding'});
  const newer = remember(owner, scope, frame, 'fresh');
  assert.deepEqual(consume(owner, scope, key, 500, 500), {reason:'image-ref-mismatch'});
  const accepted=consume(owner, scope, newer, 500, 500);
  assert.ok('click' in accepted);
  assert.equal(accepted.ref, 'fresh');
  assert.deepEqual(consume(owner, scope, newer, 500, 500), {reason:'no-visual-binding'});
});

test('a rejected point consumes its own binding without authorizing a retry', () => {
  const view = {origin:1, w:101, h:101, x:0, y:0, step:5, dpr:1};
  const box = {id:7, rect:[10,10,90,90], points:[5100], digest:'button'};
  const owner = {};
  for (const [boxes,x,reason] of [
    [[box],1000,'invalid-visual-coordinates'],
    [[box],0,'visual-hit-unverified'],
    [[box],300,'visual-hit-unverified'],
    [[box,{...box,id:8}],500,'visual-hit-unverified'],
  ] as const) {
    const key=remember(owner,scope,{view,boxes:[...boxes]},'observation');
    assert.deepEqual(consume(owner,scope,key,x,500),{reason});
    assert.deepEqual(consume(owner,scope,key,500,500),{reason:'no-visual-binding'});
  }
});

const executablePath = process.env.AEGIS_TEST_PLAYWRIGHT_EXECUTABLE;
test('CU and Playwright share one live hit target through scroll, obstruction and replacement',
  {skip:!executablePath}, async t => {
    const browser = await chromium.launch({executablePath, headless:true});
    t.after(() => browser.close());
    const page = await browser.newPage({viewport:{width:600,height:400}});
    await page.setContent('<body style="height:1800px"><button type="button" style="position:absolute;left:225px;top:160px;width:150px;height:80px" onclick="document.title+=1">Open</button></body>');
    const session = await page.context().newCDPSession(page);
    const {root} = await session.send('DOM.getDocument');
    const {nodeId} = await session.send('DOM.querySelector', {nodeId:root.nodeId, selector:'button'});
    const {node} = await session.send('DOM.describeNode', {nodeId});
    await session.detach();
    const source = {ids:[node.backendNodeId], url:page.url(), ref:'node', documentId:'doc'};
    const signal = AbortSignal.timeout(10000);
    const sample = () => sampleFrame(page, source, signal);
    const before = await sample();
    await page.screenshot();
    const frame = paired(before, await sample(), 600, 400);
    assert.ok(frame);
    const owner = {};
    const result = consume(owner, scope, remember(owner, scope, frame, source.ref), 500, 500);
    assert.ok('click' in result);
    const {click} = result;
    assert.ok(await currentPoint(page, click, signal));
    await cuaClick(click, (x,y) => page.mouse.click(x,y));
    assert.equal(await page.title(), '1');
    await page.evaluate(() => window.scrollTo(0, 50));
    assert.equal(paired(before, await sample(), 600, 400), undefined);
    assert.equal(await currentPoint(page, click, signal), false);
    await page.evaluate(() => window.scrollTo(0, 0));
    assert.ok(await currentPoint(page, click, signal));
    await page.evaluate(() => {
      const cover = document.createElement('div');
      cover.style.cssText = 'position:fixed;inset:0;background:white';
      document.body.append(cover);
    });
    assert.equal(await currentPoint(page, click, signal), false);
    await page.evaluate(() => {
      document.body.lastElementChild!.remove();
      const button = document.querySelector('button')!;
      button.replaceWith(button.cloneNode(true));
    });
    assert.equal(await currentPoint(page, click, signal), false);
    assert.equal(await page.title(), '1');
  });
