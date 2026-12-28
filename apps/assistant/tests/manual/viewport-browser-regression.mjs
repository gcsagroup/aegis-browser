/** Explicit headless Chromium check, with the real Host/Client and controlled streaming model.
 * Build first. Usage: node tests/manual/viewport-browser-regression.mjs <chrome.exe> <output-directory> [case-index]
 * No personal browser, external model, or real Native page is used.
 */
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { startAssistantHost } from '../../dist/src/host/host.js';
import { listenAssistantApp } from '../../dist/src/server/app.js';
import { createNativeFixture } from '../../dist/tests/support/native.js';
import { FixtureModel } from '../../dist/tests/support/runtime.js';

const executable = resolve(process.argv[2] ?? '');
assert.ok(process.argv[2] && process.argv[3], 'Specify Chromium executable and a new artifact directory');
const output = resolve(process.argv[3]); await mkdir(output, { recursive: true });
const appRoot = new URL('../../', import.meta.url);
const text = '经过重新检查，由于您在本次提问中提供的历史快照（`requestId: 087b2041...`）仅包含了当前的系统状态（`status: "not-shared"`），**并没有包含柱状图的实际图片内容或正文数据**。\n\n您之前提供的唯一一张图片是关于“全球童工发生率”的折线图，而您当前问题描述的是一个包含“中国”、“最左边柱子”和“绿色柱子”的柱状图。\n\n**目前的困境是：** 在您给出的这段“历史快照”中，虽然它标记了这是“当时取得的网页资料”，但其实带上的是 `not-shared` 状态，且没有抓取到新图表的像素或数值。';
const history = Array.from({ length: 24 }, (_, i) => `**核对 ${i % 12 + 1}**：应保留原文的适用条件、版本和例外，不能把操作已派发说成任务已经完成。\n\n`).join('');
const question = '中国这一组最左边柱子的数值是多少？所有绿色柱子的平均值是多少？平均值保留一位小数，并列出参与计算的读数。';
const cases = [[1.25, 531, 733], [1, 360, 640], [1.25, 360, 480], [1.5, 480, 733], [1.75, 531, 600], [2, 768, 900], [2, 320, 480], [1.1, 420, 579], [4 / 3, 531, 733]];
const receipt = { controlledModel: true, nativeFacts: 'synthetic', executable,
  frontendSha256: createHash('sha256').update(await readFile(new URL('dist/browser/app.js', appRoot))).digest('hex'), cases: [] };

async function until(predicate, label) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) { if (await predicate()) return; await delay(20); }
  throw Error('Did not settle: ' + label);
}

async function check([dpr, width, height], index) {
  const dir = join(output, `${index}-${dpr}-${width}x${height}-${randomBytes(3).toString('hex')}`); await mkdir(dir);
  const native = createNativeFixture({ captureReply: () => { throw Error('Layout test must not request a capture'); } });
  native.addTab({ tabId: 'A', text: '共享网页正文。'.repeat(1000) });
  native.addTab({ tabId: 'B' }); native.addTab({ tabId: 'C' });
  const answerGates = new Map([4, 6, 7].map(n => [n, Promise.withResolvers()]));
  let pendingRead;
  class Stream extends FixtureModel {
    async *stream(options) {
      this.calls.push(options); const content = this.calls.length === 1 ? history : this.calls.length === 2 ? text : history;
      yield { type: 'block-start', index: 0, blockType: 'text' };
      const gate = answerGates.get(this.calls.length);
      if (gate) {
        options.signal.throwIfAborted();
        await new Promise((resolve, reject) => {
          const abort = () => reject(options.signal.reason);
          options.signal.addEventListener('abort', abort, { once: true });
          gate.promise.then(() => { options.signal.removeEventListener('abort', abort); resolve(); });
        });
        options.signal.throwIfAborted();
      }
      for (let i = 0; i < content.length; i += this.calls.length === 1 ? content.length : 2) {
        await delay(this.calls.length === 1 ? 0 : 3, undefined, { signal: options.signal });
        yield { type: 'text-delta', index: 0, text: content.slice(i, i + (this.calls.length === 1 ? content.length : 2)) };
      }
      yield { type: 'block-end', index: 0, block: { type: 'text', text: content } };
      yield { type: 'finish', reason: { kind: 'stop' } };
    }
  }
  const model = new Stream();
  const host = await startAssistantHost({ dataRoot: join(dir, 'host'), contextualTitles: false, browserContext: native.browser,
    model: { provider: 'fixture-only', model: 'fixture' }, prepare(ctx) { ctx.inject(['llm'], child => child.llm.registerAdapter(['fixture-only'], model)); } });
  native.browser.configureSessions({ createSession: async () => (await host.sessionController.create({})).sessionId,
    verifySession: async sessionId => { await host.sessionController.page({ address: { kind: 'session', sessionId }, maxMessages: 1 }, AbortSignal.timeout(5000)); } });
  const surface = await native.open(), app = await listenAssistantApp(host, randomBytes(32).toString('hex'), { browser: native.browser });
  const profile = join(dir, 'chrome');
  const chrome = spawn(executable, ['--headless', '--no-first-run', '--disable-background-networking', '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding', '--remote-debugging-port=0', `--force-device-scale-factor=${dpr}`, `--user-data-dir=${profile}`, `${app.origin}/#${surface.token}`],
  { windowsHide: true, stdio: 'ignore' });
  let socket, call;
  return (async () => {
    let port;
    await until(async () => { try { port = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0]; return true; } catch { return false; } }, 'owned browser port');
    assert.match(port, /^\d{1,5}$/);
    let target;
    await until(async () => { target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(p => p.type === 'page' && p.url.startsWith(app.origin + '/')); return !!target; }, 'owned test page');
    const endpoint = new URL(target.webSocketDebuggerUrl); assert.equal(endpoint.hostname, '127.0.0.1'); assert.equal(endpoint.port, port);
    socket = new WebSocket(endpoint); await new Promise((r, j) => { socket.onopen = r; socket.onerror = j; });
    let id = 0; const pending = new Map(); const errors = [];
    socket.onmessage = event => {
      const m = JSON.parse(event.data), p = pending.get(m.id);
      if (p) { pending.delete(m.id); clearTimeout(p.timer); m.error ? p.reject(Error(m.error.message)) : p.resolve(m.result); }
      if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails);
    };
    socket.onclose = () => { for (const p of pending.values()) { clearTimeout(p.timer); p.reject(Error('Owned browser closed')); } pending.clear(); };
    call = (method, params = {}) => new Promise((resolve, reject) => {
      const commandId = ++id;
      const timer = setTimeout(() => { pending.delete(commandId); reject(Error('Test browser command did not answer: ' + method)); }, 5000);
      pending.set(commandId, { resolve, reject, timer }); socket.send(JSON.stringify({ id: commandId, method, params }));
    });
    const evaluate = async expression => { const result = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); assert.ok(!result.exceptionDetails, JSON.stringify(result.exceptionDetails)); return result.result.value; };
    await call('Runtime.enable'); await call('Page.enable');
    await call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: dpr, mobile: false });
    await until(() => evaluate("!!document.querySelector('#messages')?.dataset.sessionId&&!document.querySelector('textarea').disabled&&!document.querySelector('#model-toggle').disabled"), 'official Client ready');
    const compact = await evaluate("(()=>{const r=s=>document.querySelector(s).getBoundingClientRect().toJSON();return{input:r('#input'),composer:r('#composer'),toolbar:r('.composer-row'),footer:r('#chat-footer')};})()");
    // The accepted compact composer uses a 24px line and 4px padding on
    // each side. Keep an exact geometry oracle rather than widening it.
    assert.equal(Math.round(compact.input.height), 32, 'Empty input keeps one readable line: ' + JSON.stringify(compact.input));
    assert.equal(await evaluate("(()=>{const n=document.querySelector('#new'),r=n.getBoundingClientRect(),h=document.querySelector('header').getBoundingClientRect();return document.querySelectorAll('#new').length===1&&!!n.closest('header')&&!n.closest('[hidden]')&&r.height===32&&r.top>=h.top&&r.bottom<=h.bottom;})()"),true,'New conversation remains visible in the header outside the attachment menu');
    assert.ok(compact.composer.height <= 135, 'Empty composer is compact while retaining shared row and toolbar');
    assert.ok(compact.input.bottom <= compact.toolbar.top + 1, 'Empty input stays above toolbar');
    assert.equal(await evaluate("document.querySelectorAll('#browser-mode').length===1&&!document.querySelector('.composer-row #browser-mode')"), true);
    for (const scheme of ['light', 'dark']) {
      await call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }, { name: 'prefers-reduced-motion', value: 'reduce' }] });
      const shot = await call('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
      await writeFile(join(dir, `empty-${scheme}.png`), Buffer.from(shot.data, 'base64'));
    }
    await call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
    await evaluate("document.querySelector('#add-pages').click()");
    const picker = await evaluate("(()=>{const p=document.querySelector('#page-picker'),o=document.querySelector('#page-options'),r=p.getBoundingClientRect();return{height:p.clientHeight,scrollHeight:p.scrollHeight,optionsHeight:o.clientHeight,optionsScrollHeight:o.scrollHeight,top:r.top,bottom:r.bottom};})()");
    await writeFile(join(dir, 'picker.json'), JSON.stringify(picker, null, 2));
    const menuShot = await call('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false }); await writeFile(join(dir, 'picker.png'), Buffer.from(menuShot.data, 'base64'));
    assert.ok(picker.optionsHeight >= 35, 'Quick picker must retain a visible tab choice: ' + JSON.stringify(picker));
    assert.ok(picker.top >= 0 && picker.bottom <= height + 1, 'Quick picker stays inside the viewport');
    await evaluate("document.querySelector('#browser-mode').scrollIntoView({block:'nearest'});document.querySelector('#browser-mode').click()");
    assert.equal(await evaluate("document.querySelector('#input').value==='/browser-use '&&document.querySelector('#page-picker').hidden&&document.activeElement===document.querySelector('#input')"), true);
    assert.equal(model.calls.length, 0, 'Choosing browser operation does not send');
    await evaluate("document.querySelector('#add-pages').click()");
    const reopened = await evaluate("(()=>{const p=document.querySelector('#page-picker'),r=p.getBoundingClientRect(),f=document.activeElement?.getBoundingClientRect();return{top:r.top,bottom:r.bottom,focusTop:f?.top,focusBottom:f?.bottom,scroll:p.scrollTop};})()");
    await writeFile(join(dir, 'picker-reopened.json'), JSON.stringify(reopened, null, 2));
    assert.ok(reopened.focusTop >= reopened.top && reopened.focusBottom <= reopened.bottom, 'Reopened quick picker must show its focused tab: ' + JSON.stringify(reopened));
    await evaluate("document.querySelector('#browser-mode').click()");
    assert.equal(await evaluate("document.querySelector('#input').value"), '');
    await evaluate("document.querySelector('#add-pages').click();(()=>{const p=document.querySelector('#page-picker');p.scrollTop=p.scrollHeight;})()");
    await call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    assert.equal(await evaluate("document.querySelector('#page-picker').hidden"), true);
    await evaluate("document.querySelector('#add-pages').click()");
    const restored = await evaluate("(()=>{const p=document.querySelector('#page-picker'),r=p.getBoundingClientRect(),f=document.activeElement?.getBoundingClientRect();return{top:r.top,bottom:r.bottom,focusTop:f?.top,focusBottom:f?.bottom,scroll:p.scrollTop};})()");
    await writeFile(join(dir, 'picker-focus.json'), JSON.stringify(restored, null, 2));
    assert.ok(restored.focusTop >= restored.top && restored.focusBottom <= restored.bottom, 'Reopening a previously scrolled menu must expose keyboard focus: ' + JSON.stringify(restored));
    await evaluate("document.querySelector('#add-pages').click()");
    const submit = async value => {
      await evaluate(`(()=>{const t=document.querySelector('textarea');t.value=${JSON.stringify(value)};t.dispatchEvent(new Event('input',{bubbles:true}));})()`);
      await until(() => evaluate("!document.querySelector('#send').disabled"), 'send ready');
      await evaluate("document.querySelector('#send').click()");
    };
    const finished = n => until(async () => model.calls.length === n && await evaluate(`document.querySelector('#stop').hidden&&[...document.querySelectorAll('.assistant-turn')].at(-1)?.dataset.turn==='${n}'`), `turn ${n} finished`);
    await submit('准备历史资料'); await finished(1);
    // Fixed historical geometry reproduces the fractional pixel boundary. The active question and scrolling are unmodified.
    await evaluate("document.querySelector('.assistant-turn').style.paddingBottom='0.1px';window.framesSeen=[];window.watchViewport=true;requestAnimationFrame(function sample(){const v=document.querySelector('#messages'),q=[...v.querySelectorAll('.user-message')].at(-1),tail=v.querySelector('.conversation-tail');if(q&&tail)framesSeen.push({at:performance.now(),turn:document.querySelectorAll('.user-message').length,qTop:q.getBoundingClientRect().top,tail:tail.getBoundingClientRect().height,top:v.scrollTop});if(watchViewport)requestAnimationFrame(sample);})");
    await submit(question); await finished(2); await delay(120);
    const trace = await evaluate('window.watchViewport=false;window.framesSeen');
    await writeFile(join(dir, 'trace.json'), JSON.stringify(trace));
    const anchored = trace.filter(r => r.turn === 2 && r.tail > 2).slice(3);
    assert.ok(trace.filter(r => r.turn === 2).length > 10, 'Need actual streamed animation frames');
    if (index === 0) assert.ok(anchored.length > 10, 'Original short-answer reproduction must exercise pinning');
    const spread = anchored.length ? Math.max(...anchored.map(r => r.qTop)) - Math.min(...anchored.map(r => r.qTop)) : 0;
    assert.ok(spread < .1, `Pinned question moved ${spread} CSS pixels at DPR ${dpr}`);
    const bounds = await evaluate(`(()=>{const rect=s=>document.querySelector(s).getBoundingClientRect().toJSON();return{body:document.body.scrollWidth,inner:innerWidth,composer:rect('#chat-footer'),input:rect('textarea'),send:rect('#send'),messages:rect('#messages')};})()`);
    assert.ok(bounds.body <= width + 1, 'Page must not overflow horizontally');
    for (const name of ['composer', 'input', 'send', 'messages']) {
      const r = bounds[name]; assert.ok(r.width > 0 && r.height > 0 && r.x >= -1 && r.right <= width + 1 && r.y >= -1 && r.bottom <= height + 1, `${name} outside ${width}x${height}`);
    }
    const shot = await call('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false }); await writeFile(join(dir, 'layout.png'), Buffer.from(shot.data, 'base64'));
    let manual, longQuestions;
    if (index === 0) {
      await submit('普通解释，继续整理资料。');
      await until(() => evaluate("(()=>{const a=[...document.querySelectorAll('.assistant-turn')].at(-1);return a?.dataset.turn==='3'&&a.textContent.length>300&&!document.querySelector('#stop').hidden})()"), 'third turn streaming');
      const before = await evaluate("document.querySelector('#messages').scrollTop");
      await call('Input.dispatchMouseEvent', { type: 'mouseWheel', x: bounds.messages.x + 100, y: bounds.messages.y + 100, deltaX: 0, deltaY: -160 });
      await until(() => evaluate(`document.querySelector('#messages').scrollTop<${before - 80}`), 'manual wheel moved');
      const start = await evaluate("({turn:[...document.querySelectorAll('.assistant-turn')].at(-1).dataset.turn,top:document.querySelector('#messages').scrollTop,length:[...document.querySelectorAll('.assistant-turn')].at(-1).textContent.length})");
      await delay(350);
      const end = await evaluate("({turn:[...document.querySelectorAll('.assistant-turn')].at(-1).dataset.turn,top:document.querySelector('#messages').scrollTop,length:[...document.querySelectorAll('.assistant-turn')].at(-1).textContent.length})");
      assert.ok(start.turn === '3' && end.turn === '3' && end.length > start.length && Math.abs(end.top - start.top) < .1, 'Streaming interrupted manual reading');
      await evaluate("document.querySelector('#jump-latest').click()"); await delay(120);
      assert.ok(await evaluate("document.querySelector('#messages').scrollHeight-document.querySelector('#messages').clientHeight-document.querySelector('#messages').scrollTop<2"), 'Jump did not resume following');
      const keyBefore = await evaluate("document.querySelector('#messages').scrollTop");
      await evaluate("document.querySelector('#messages').focus({preventScroll:true})");
      await call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'PageUp', code: 'PageUp', windowsVirtualKeyCode: 33 });
      await call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'PageUp', code: 'PageUp', windowsVirtualKeyCode: 33 });
      await until(() => evaluate(`document.querySelector('#messages').scrollTop<${keyBefore - 80}`), 'keyboard reading moved');
      await delay(200);
      const keyState = "(()=>{const a=[...document.querySelectorAll('.assistant-turn')].at(-1);return{turn:a.dataset.turn,top:document.querySelector('#messages').scrollTop,length:a.textContent.length,running:!document.querySelector('#stop').hidden}})()";
      const keyStart = await evaluate(keyState); await delay(200);
      const keyEnd = await evaluate(keyState);
      assert.ok(keyStart.turn === '3' && keyEnd.turn === '3' && keyStart.running && keyEnd.running && keyEnd.length > keyStart.length && Math.abs(keyEnd.top - keyStart.top) < .1, 'Streaming interrupted keyboard reading');
      await evaluate("document.querySelector('#jump-latest').click()"); await finished(3);
      longQuestions = [];
      for (const n of [4, 6]) {
        pendingRead = native.pauseNextRead(); let entered = false; pendingRead.entered.then(() => { entered = true; });
        await submit(question.repeat(20));
        await until(() => entered, `turn ${n} Native snapshot waiting`);
        await until(() => evaluate(`document.querySelectorAll('.user-message').length===${n}`), 'long question mounted');
        const state = `(()=>{const v=document.querySelector('#messages'),r=v.getBoundingClientRect(),q=[...v.querySelectorAll('.user-message')].at(-1).getBoundingClientRect(),a=v.querySelector('.assistant-turn[data-turn="${n}"] .turn-answers');return{inset:q.top-r.top,questionHeight:q.height,viewportHeight:r.height,top:v.scrollTop,answerPresent:!!a,body:a?[...a.querySelectorAll('.md-block')].map(node=>node.textContent).join('').length:0};})()`;
        await delay(60); const beforeContext = await evaluate(state);
        assert.ok(beforeContext.questionHeight > beforeContext.viewportHeight && Math.abs(beforeContext.inset - 24) < 1, 'Long question must pin before the snapshot');
        pendingRead.resume(); pendingRead = undefined;
        await until(async () => model.calls.length === n && await evaluate(`!!document.querySelector('.assistant-turn[data-turn="${n}"]')`), 'empty current answer container');
        await delay(100); const afterContext = await evaluate(state);
        await writeFile(join(dir, `long-question-${n}.json`), JSON.stringify({ beforeContext, afterContext }, null, 2));
        assert.equal(afterContext.body, 0, 'The answer gate must still hold real output');
        assert.ok(Math.abs(afterContext.inset - 24) < 1, 'Snapshot/empty answer container displaced the unanswered question: ' + JSON.stringify(afterContext));
        if (n === 6) {
          await call('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 100, y: 130, deltaX: 0, deltaY: -160 });
          await until(() => evaluate(`document.querySelector('#messages').scrollTop<${afterContext.top - 80}`), 'manual reading before first output');
        }
        const beforeAnswer = await evaluate(state); answerGates.get(n).resolve();
        await until(() => evaluate(`document.querySelector('.assistant-turn[data-turn="${n}"] .turn-answers').textContent.length>100`), 'real answer arrived');
        const afterAnswer = await evaluate(state);
        if (n === 6) assert.ok(Math.abs(afterAnswer.top - beforeAnswer.top) < .1, 'First output stole manual reading');
        else assert.ok(afterAnswer.top > beforeAnswer.top + 100, 'Real output did not release initial question positioning');
        await evaluate("document.querySelector('#jump-latest').click()"); await finished(n);
        longQuestions.push({ turn: n, beforeContext, afterContext, beforeAnswer, afterAnswer });
        if (n === 4) { await submit('普通聊天：3加4是多少？'); await finished(5); }
      }
      await evaluate("[...document.querySelectorAll('.retry-answer')].at(-1).click()");
      await until(async () => model.calls.length === 7 && await evaluate("!!document.querySelector('.assistant-turn[data-turn=\"7\"]')"), 'new answer version waiting');
      const retryState = "(()=>{const v=document.querySelector('#messages'),q=[...v.querySelectorAll('.user-message')].at(-1).getBoundingClientRect();return{count:v.querySelectorAll('.user-message').length,inset:q.top-v.getBoundingClientRect().top,top:v.scrollTop}})()";
      await delay(100); const retryBefore = await evaluate(retryState);
      assert.equal(retryBefore.count, 6); assert.ok(Math.abs(retryBefore.inset - 24) < 1, 'Old answer released positioning while retry was empty');
      answerGates.get(7).resolve();
      await until(() => evaluate("document.querySelector('.assistant-turn[data-turn=\"7\"] .turn-answers').textContent.length>100"), 'new answer text');
      const retryAfter = await evaluate(retryState); assert.ok(retryAfter.top > retryBefore.top + 100, 'New answer version failed to resume following');
      await finished(7); longQuestions.push({ retryBefore, retryAfter });
      // Same DOM and official session, now with a different display scale.
      await call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1.5, mobile: false });
      await delay(120);
      const scaled = await evaluate("new Promise(resolve=>{const positions=[];let n=0;requestAnimationFrame(function sample(){positions.push(document.querySelector('#messages').scrollTop);if(++n<15)requestAnimationFrame(sample);else resolve({ratio:devicePixelRatio,spread:Math.max(...positions)-Math.min(...positions)})})})");
      assert.ok(Math.abs(scaled.ratio - 1.5) < 1e-6); assert.ok(scaled.spread < .1, 'Idle same-session zoom did not settle');
      manual = { start, end, keyStart, keyEnd, resumed: true, scaled };
    }
    assert.deepEqual(errors, [], 'Renderer exception');
    await until(() => evaluate("document.querySelector('#stop').hidden"), 'idle before UI checks');
    await evaluate("(()=>{const e=document.querySelector('#input');e.value='检查长草稿全宽输入与工具栏分行。'.repeat(18);e.dispatchEvent(new Event('input',{bubbles:true}));})()");
    const draftLayout = await evaluate("(()=>{const r=s=>document.querySelector(s).getBoundingClientRect().toJSON();return{input:r('#input'),toolbar:r('.composer-row'),body:document.body.scrollWidth};})()");
    assert.ok(draftLayout.input.bottom <= draftLayout.toolbar.top + 1, 'Typing area must be above toolbar');
    assert.ok(draftLayout.input.width >= draftLayout.toolbar.width - 2, 'Typing area must use the whole composer width');
    assert.ok(draftLayout.body <= width + 1, 'Long draft must not widen the page');
    // Native settings now open a browser WebUI, outside this controlled page.
    // Exercise the real in-page model/sharing entries here; Native settings
    // execution belongs to the separate actual-browser acceptance.
    assert.equal(await evaluate("document.querySelector('#conversation-settings-open').textContent.includes('打开 Aegis 设置')"),true);
    await evaluate("document.querySelector('#model-toggle').click()");
    await until(() => evaluate("!document.querySelector('#model-picker').hidden"), 'model picker stays open');
    await evaluate("document.querySelector('#model-toggle').click();document.querySelector('#add-pages').click()");
    await until(() => evaluate("!document.querySelector('#page-picker').hidden"), 'sharing picker opens');
    await evaluate("document.querySelector('#add-pages').click();document.querySelector('#more').click();(()=>{const row=document.querySelector('#history-search-results button');row.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:20,clientY:80}));})()");
    assert.deepEqual(await evaluate("[...document.querySelectorAll('#history-context button')].map(b=>b.textContent)"), ['复制','导出会话文件','归档']);
    await evaluate("document.querySelector('#input').focus()");
    const uiShot = await call('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false }); await writeFile(join(dir, 'composer.png'), Buffer.from(uiShot.data, 'base64'));
    await evaluate("(()=>{const e=document.querySelector('#input');e.value='';e.dispatchEvent(new Event('input',{bubbles:true}));})()");
    const result = { dpr, width, height, compact, picker, frames: anchored.length, questionSpread: spread, bounds, manual, longQuestions, errors };
    await writeFile(join(dir, 'result.json'), JSON.stringify(result, null, 2)); return result;
  })().finally(async () => {
    pendingRead?.resume(); for (const gate of answerGates.values()) gate.resolve();
    try { if (call && socket.readyState === WebSocket.OPEN) await call('Browser.close'); } catch { /* Only this owned child may be terminated. */ }
    socket?.close(); if (chrome.exitCode === null) chrome.kill();
    try { await app.dispose(); } finally { try { await host.fiber.dispose(); } finally { await native.close(); } }
  });
}

for (const [i, item] of cases.entries()) {
  if (process.argv[4] !== undefined && i !== Number(process.argv[4])) continue;
  try { const result = await check(item, i); receipt.cases.push({ ...result, status: 'PASS' }); console.log(JSON.stringify({ case: item, status: 'PASS', frames: result.frames })); }
  catch (error) { receipt.cases.push({ case: item, status: 'FAIL', error: String(error) }); console.error(error); process.exitCode = 1; }
  await writeFile(join(output, 'receipt.json'), JSON.stringify(receipt, null, 2));
}
