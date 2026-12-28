import assert from 'node:assert/strict';
import {test} from 'node:test';
import {chromium} from 'playwright-core';
import {performInput} from '../src/browser/workpage-input.ts';

const executablePath = process.env.AEGIS_TEST_PLAYWRIGHT_EXECUTABLE;
test('clear stays inside the text grant without Delete or a submit', {skip:!executablePath}, async t => {
  const browser = await chromium.launch({executablePath, headless:true});
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.setContent('<form onsubmit="event.preventDefault();document.title+=1"><input type="search" value="old" onkeydown="event.preventDefault();document.title+=2"></form>');
  const session = await page.context().newCDPSession(page);
  const {root} = await session.send('DOM.getDocument');
  const {nodeId} = await session.send('DOM.querySelector', {nodeId:root.nodeId,selector:'input'});
  const {node} = await session.send('DOM.describeNode', {nodeId});
  await session.detach();
  const clear = (live:()=>Promise<boolean>) => performInput(page,
    {operation:'fill', nodeId:node.backendNodeId, text:''},
    {playwrightNode:node.backendNodeId, expectedValue:'old'}, AbortSignal.timeout(10000), live,
    async()=>({inputStopped:true,acknowledged:true}));
  const input = page.locator('input');
  assert.equal((await clear(async()=>true)).status, 'applied');
  assert.equal(await input.inputValue(), '');
  assert.equal(await page.title(), '');
  await input.fill('old');
  await input.blur();
  await assert.rejects(clear(async()=>!await input.evaluate(el=>el===document.activeElement)), {code:'control-changed'});
  assert.equal(await input.inputValue(), 'old');
});
