// 执行实际截图与 OCR 页面逻辑；这些边界测试不能替代候选 App 的实机验收。
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import {JSDOM} from 'jsdom';

const resources = new URL('../overlay/chrome/browser/resources/aegis/', import.meta.url);
const captureSource = readFileSync(new URL('capture.js', resources), 'utf8')
  .replace(/^import .*;\n/m, '')
  .replace("startPreview().catch(() => status('unavailable'));", '');

function capture() {
  const dom = new JSDOM(readFileSync(new URL('capture.html', resources), 'utf8'));
  const {document} = dom.window;
  const source = document.getElementById('source');
  Object.defineProperties(source, {naturalWidth: {value: 100, configurable: true},
    naturalHeight: {value: 80, configurable: true}});
  source.getBoundingClientRect = () => ({left: 10, top: 20, width: 50, height: 40});
  const draws = [], requests = [], redactions = [], fills = [];
  dom.window.HTMLCanvasElement.prototype.getContext = () => ({getImageData: () => ({data: [245, 245, 245, 255]}), drawImage: (...args) => draws.push(args.slice(1)), fillRect(...args) { redactions.push(args); fills.push(this.fillStyle); }});
  dom.window.HTMLCanvasElement.prototype.toBlob = function(callback) {
    callback(new Blob(['pixels'], {type: 'image/png'}));
  };
  const dialog = document.getElementById('confirmation');
  dialog.showModal = () => { dialog.open = true; };
  dialog.close = () => { dialog.open = false; dialog.onclose?.(); };
  const context = vm.createContext({document, window: dom.window, navigator: {language: 'zh-CN'},
    Blob, URL, ResizeObserver: class { observe() {} },
    sendWithPromise: async (...args) => { requests.push(args); return {ok: true, text: '确认后的结果'}; }});
  vm.runInContext(captureSource, context);
  return {context, document, source, draws, requests, redactions, fills};
}

test('裁剪使用原图坐标，缩放和反向拖动不改变像素范围', async () => {
  const page = capture();
  vm.runInContext('selection = {left: .25, top: .25, right: .75, bottom: .75}', page.context);
  assert.equal((await page.context.capturePNG()).type, 'image/png');
  assert.deepEqual(page.draws, [[25, 20, 50, 40, 0, 0, 50, 40]]);
  assert.deepEqual(Array.from(page.context.position({clientX: -10, clientY: 100})), [0, 1]);
});

test('空选区和过大 OCR 输入不创建像素副本', async () => {
  const page = capture();
  vm.runInContext('selection = {left: 0, top: 0, right: 0, bottom: 1}', page.context);
  assert.equal(await page.context.capturePNG(true), null);
  vm.runInContext('selection = undefined', page.context);
  Object.defineProperty(page.source, 'naturalWidth', {value: 8193});
  assert.equal(await page.context.capturePNG(true), null);
  Object.defineProperties(page.source, {naturalWidth: {value: 4000}, naturalHeight: {value: 4000}});
  assert.equal(await page.context.capturePNG(true), null);
  assert.equal(page.draws.length, 0);
});

test('服务器识别拒绝合成点击和取消后的旧图片', async () => {
  const page = capture();
  page.context.addEvents();
  vm.runInContext('requestImage = "fixture-pixels"', page.context);
  const send = page.document.getElementById('send');
  await send.onclick({preventDefault() {}, isTrusted: false});
  assert.deepEqual(page.requests, []);
  page.document.getElementById('confirmation').close();
  await send.onclick({preventDefault() {}, isTrusted: true});
  assert.deepEqual(page.requests, []);
});

test('已确认上传只发本次图片，异步完成后恢复控件', async () => {
  const page = capture();
  page.context.addEvents();
  vm.runInContext('requestImage = "fixture-pixels"', page.context);
  await page.document.getElementById('send').onclick({preventDefault() {}, isTrusted: true});
  assert.deepEqual(page.requests, [['aegisCaptureRemoteOCRRequiringGesture', 'fixture-pixels']]);
  assert.equal(page.document.getElementById('text').value, '确认后的结果');
  assert.equal(page.document.getElementById('server').disabled, false);
  await page.document.getElementById('send').onclick({preventDefault() {}, isTrusted: true});
  assert.equal(page.requests.length, 1);
});

test('识别中切换简繁后清除旧文本，只展示最后选定字库的结果', async () => {
  const {context, document, draws, requests} = capture();
  const picker = document.getElementById('ocr-script');
  const text = document.getElementById('text');
  const {window} = context;
  const timers = new Map();
  Object.assign(context, {setTimeout: (fn, ms) => { timers.set(fn, ms); return fn; },
    clearTimeout: fn => timers.delete(fn), base64Image: async () => 'fixture'});
  const settle = () => {
    assert.equal(timers.size, 1);
    const [[fn, ms]] = timers;
    assert.ok(ms > 0 && ms < 200);
    timers.delete(fn);
    fn();
  };
  context.addEvents();
  assert.equal(picker.hidden, true);
  const origin = 'chrome-untrusted://aegis-ocr';
  async function ready(script) {
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(document.querySelectorAll('iframe').length, 1);
    const frame = document.querySelector('iframe');
    const source = frame.contentWindow;
    const emit = data => window.dispatchEvent(new window.MessageEvent('message', {source, origin, data}));
    let sent;
    source.postMessage = (payload, target) => { sent = [payload.script, target]; };
    emit({type: 'ready'});
    assert.deepEqual(sent, [script, origin]);
    return value => emit({type: 'result', text: value});
  }
  const first = context.localRecognition();
  const finishFirst = await ready('simplified');
  assert.equal(picker.hidden, false);
  context.setText('旧结果');
  const pending = [finishFirst];
  for (const script of ['traditional', 'mixed', 'simplified', 'mixed', 'traditional']) {
    picker.value = script;
    picker.dispatchEvent(new window.Event('change'));
    assert.equal(text.value, '');
    assert.equal(document.querySelector('iframe'), null);
    settle();
    pending.push(await ready(script));
  }
  // 快速连按时，各次选择均即时清空，只为最终选项启动一次工作线程。
  for (const script of ['mixed', 'simplified', 'traditional']) {
    picker.value = script;
    context.setText('旧结果');
    picker.dispatchEvent(new window.Event('input'));
    assert.equal(text.value, '');
    assert.equal(document.getElementById('copy-text').disabled, true);
    picker.dispatchEvent(new window.Event('change'));
    assert.equal(document.querySelector('iframe'), null);
    assert.equal(timers.size, 1);
  }
  settle();
  const finishLast = await ready('traditional');
  assert.equal(draws.length, 1);
  assert.equal(requests.length, 1);
  pending.pop()('旧字库结果');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(text.value, '');
  assert.equal(document.querySelectorAll('iframe').length, 1);
  finishLast('繁 體');
  await new Promise(resolve => setImmediate(resolve));
  for (const finish of pending) finish('简 体');
  await first;
  assert.equal(text.value, '繁體');
  assert.equal(timers.size, 0);
  for (const event of ['edit', 'pagehide']) {
    picker.dispatchEvent(new window.Event('input'));
    assert.equal(timers.size, 1);
    if (event === 'edit') context.invalidateResults();
    else window.dispatchEvent(new window.Event('pagehide'));
    assert.equal(timers.size, 0);
    assert.equal(vm.runInContext('offlineImage', context), undefined);
  }
  assert.equal(document.querySelectorAll('iframe').length, 0);
});

test('裁剪立即移除正在识别的离线页面，取消定时器并忽略迟到结果', async () => {
  const {context, document, source} = capture();
  const timers = new Set();
  Object.assign(context, {base64Image: async () => 'fixture',
    setTimeout: fn => { timers.add(fn); return fn; }, clearTimeout: fn => timers.delete(fn)});
  context.addEvents();
  const task = context.localRecognition();
  await new Promise(resolve => setImmediate(resolve));
  const old = document.querySelector('iframe').contentWindow;
  assert.equal(timers.size, 1);
  document.getElementById('crop').click();
  source.setPointerCapture = () => {};
  source.onpointerdown({pointerId: 1, clientX: 20, clientY: 30});
  source.onpointerup({pointerId: 1, clientX: 40, clientY: 40});
  assert.equal(document.querySelector('iframe'), null);
  assert.equal(timers.size, 0);
  context.window.dispatchEvent(new context.window.MessageEvent('message', {
    source: old, origin: 'chrome-untrusted://aegis-ocr', data: {type: 'result', text: '旧整图'},
  }));
  await task;
  assert.equal(document.getElementById('text').value, '');
  assert.equal(document.getElementById('status').textContent, '拖动选取要保留的区域。');
});

test('旧系统识别迟到时不再启动离线识别', async () => {
  const {context, document} = capture();
  let finishOld;
  const old = new Promise(resolve => { finishOld = resolve; });
  Object.assign(context, {base64Image: async () => 'fixture', sendWithPromise: () => old});
  const task = context.localRecognition();
  await new Promise(resolve => setImmediate(resolve));
  context.sendWithPromise = async () => ({available: true, text: '新结果'});
  await context.localRecognition();
  finishOld({available: false});
  await task;
  assert.equal(document.getElementById('ocr-script').hidden, true);
  assert.equal(document.getElementById('text').value, '新结果');
});

function offline({fail = false} = {}) {
  const messages = [], workers = [], events = new Map();
  let terminated = 0;
  const parent = {postMessage: (...args) => messages.push(args)};
  const window = {addEventListener: (name, fn) => events.set(name, fn), removeEventListener: name => events.delete(name)};
  const context = vm.createContext({parent, window, Blob, URL,
    location: {href: 'chrome-untrusted://aegis-ocr/'},
    Tesseract: {createWorker: async (...args) => {
      workers.push(args);
      return {recognize: async () => { if (fail) throw new Error('fixture'); return {data: {text: ' 中文\nEnglish '}}; },
        terminate: async () => { terminated++; }};
    }}});
  vm.runInContext(readFileSync(new URL('offline_ocr.js', resources), 'utf8'), context);
  return {context, parent, messages, workers, events, terminated: () => terminated};
}

test('离线 OCR 拒绝错误来源、窗口、格式和超大输入', async () => {
  const page = offline();
  const image = new Blob(['pixels'], {type: 'image/png'});
  const valid = {origin: 'chrome://aegis-capture', source: page.parent, data: {image}};
  for (const event of [{...valid, origin: 'https://attacker.invalid'}, {...valid, source: {}},
    {...valid, data: {image: new Blob(['x'], {type: 'image/jpeg'})}},
    {...valid, data: {image: new Blob([], {type: 'image/png'})}},
    {...valid, data: {image: new Blob([new Uint8Array(8 * 1024 * 1024 + 1)], {type: 'image/png'})}}]) {
    await page.context.recognize(event);
  }
  assert.equal(page.workers.length, 0);
  assert.equal(page.messages.length, 1); // 只有初始化 ready，无识别结果。
});

test('离线 OCR 只载入随包资源，完成后释放 worker', async () => {
  const page = offline();
  await page.context.recognize({origin: 'chrome://aegis-capture', source: page.parent,
    data: {image: new Blob(['pixels'], {type: 'image/png'}), script: 'traditional'}});
  assert.deepEqual(Array.from(page.workers[0][0]), ['chi_tra', 'eng']);
  const options = page.workers[0][2];
  for (const name of ['workerPath', 'corePath', 'langPath']) assert.ok(options[name].startsWith('chrome-untrusted://aegis-ocr/ocr_assets/'));
  assert.equal(options.workerBlobURL, false);
  assert.equal(page.messages.at(-1)[0].text, '中文\nEnglish');
  assert.equal(page.messages.at(-1)[1], 'chrome://aegis-capture');
  assert.equal(page.terminated(), 1);
  assert.equal(page.events.has('message'), false);
});

test('简体和繁体采用独立字库，混合模式只允许三个随包字库', async () => {
  for (const [script, expected] of [
    ['simplified', ['chi_sim', 'eng']],
    ['traditional', ['chi_tra', 'eng']],
    ['mixed', ['chi_sim', 'eng', 'chi_tra']],
    ['../other', ['chi_sim', 'eng', 'chi_tra']],
  ]) {
    const page = offline();
    await page.context.recognize({origin: 'chrome://aegis-capture', source: page.parent,
      data: {image: new Blob(['pixels'], {type: 'image/png'}), script}});
    assert.deepEqual(Array.from(page.workers[0][0]), expected);
  }
});

test('离线识别失败返回明确空结果并释放 worker', async () => {
  const page = offline({fail: true});
  await page.context.recognize({origin: 'chrome://aegis-capture', source: page.parent,
    data: {image: new Blob(['pixels'], {type: 'image/png'})}});
  assert.equal(page.messages.at(-1)[0].text, null);
  assert.equal(page.terminated(), 1);
});

test('混合识字在原图或缩图复核失败后保留首轮文字并释放位图', async () => {
  for (const height of [20, 32]) {
    const {context} = offline();
    let draws = 0, closed = 0;
    context.createImageBitmap = async () => ({width: 64, height, close() { closed++; }});
    context.document = {createElement: () => ({
      getContext: () => ({drawImage() { draws++; throw new Error('绘图失败'); }}),
    })};
    const worker = {
      reinitialize: async () => {},
      recognize: async () => ({data: {text: '复核'}}),
    };
    const data = {text: '原文', tsv: '4\t1\t1\t1\t1\t0\t0\t0\t64\t' + height};
    assert.equal(await context.checkMixed(worker, new Blob(), data), '原文');
    assert.equal(draws, 1);
    assert.equal(closed, 1);
  }
});

{
  const page = capture();
  vm.runInContext(`addEvents();
    selection = {left: .25, top: .25, right: .75, bottom: .75};
    masks.push({left: .306, top: .302, right: .495, bottom: .517});
    setText('旧识别结果'); renderMasks();`, page.context);
  await page.context.capturePNG(true);
  await page.context.capturePNG(false);
  assert.deepEqual(page.redactions, [[5, 4, 20, 18], [5, 4, 20, 18]]);
  page.document.getElementById('undo-mask').click();
  assert.equal(page.document.getElementById('text').value, '');
  assert.equal(page.document.getElementById('masks').childElementCount, 0);
  assert.deepEqual(page.requests, []);
}

test('第一次遮盖和裁剪前预留撤销位置，拖动期间工具栏不换行', async () => {
  const page = capture();
  const item = id => page.document.getElementById(id);
  vm.runInContext('addEvents()', page.context);
  const source = page.source;
  source.setPointerCapture = () => {};
  source.hasPointerCapture = () => true;
  for (const [action, undo] of [['mask', 'undo-mask'], ['crop', 'reset']]) {
    item(action).click();
    assert.equal(item(undo).hidden, false);
    assert.equal(item(undo).disabled, true);
    const visible = () => [...page.document.querySelectorAll('#actions button:not([hidden])')].map(node => node.id);
    const before = visible();
    source.onpointerdown({pointerId: 1, clientX: 20, clientY: 30});
    source.onpointermove({pointerId: 1, clientX: 40, clientY: 40});
    assert.deepEqual(visible(), before);
    source.onpointerup({pointerId: 1, clientX: 40, clientY: 40});
    source.onlostpointercapture();
    assert.deepEqual(visible(), before);
    assert.equal(item(undo).disabled, false);
    if (action === 'mask') {
      await page.context.capturePNG();
      assert.deepEqual(page.redactions, [[20, 20, 40, 20]]);
    }
    item(undo).click();
    assert.equal(item(undo).disabled, true);
    assert.deepEqual(visible(), before);
    item(action).click();
    assert.deepEqual(visible(), before);
    assert.equal(item(undo).disabled, true);
  }
});

test('鼠标捕获提早丢失或未生效时，仍按同一指针的松开坐标完成裁剪并允许重画', async () => {
  const {document, source, context, draws} = capture();
  vm.runInContext('addEvents()', context);
  document.getElementById('crop').click();
  source.setPointerCapture = () => {};
  source.hasPointerCapture = () => false;
  const down = {pointerId: 1, pointerType: 'mouse', button: 0, clientX: 20, clientY: 30};
  const up = {...down, clientX: 40, clientY: 40};
  for (const interrupted of [false, true]) {
    source.onpointerdown(down);
    if (interrupted) source.onlostpointercapture(down);
    source.onpointerup({...up, pointerId: 2});
    assert.equal(document.getElementById('reset').disabled, true);
    source.onpointerup(up);
    assert.equal(document.getElementById('reset').disabled, false);
    await context.capturePNG();
    assert.deepEqual(draws.at(-1), [20, 20, 40, 20, 0, 0, 40, 20]);
    document.getElementById('reset').click();
  }
});

test('取消、失焦和切换模式时清除未完成的遮盖，捕获失败后可重新拖动', async () => {
  const {document, source, context, redactions} = capture();
  vm.runInContext('addEvents()', context);
  document.getElementById('mask').click();
  const down = {pointerId: 1, clientX: 20, clientY: 30};
  const up = {...down, clientX: 40, clientY: 40};
  source.setPointerCapture = () => { throw new Error('失效的指针'); };
  source.onpointerdown(down);
  source.setPointerCapture = () => {};
  source.hasPointerCapture = () => true;
  for (const stop of ['pointercancel', 'blur', 'resize', 'pointerup', 'mode']) {
    source.onpointerdown(down);
    if (stop === 'mode') {
      document.getElementById('crop').click();
      document.getElementById('mask').click();
    } else {
      const event = new context.window.Event(stop);
      if (stop.startsWith('pointer')) Object.assign(event, up);
      context.window.dispatchEvent(event);
    }
    source.onpointerup(up);
    assert.equal(document.getElementById('undo-mask').disabled, true);
  }
  source.onpointerdown(down);
  source.onpointerup(up);
  await context.capturePNG();
  assert.deepEqual(redactions, [[20, 20, 40, 20]]);
});

test('拖动时撤销只移除当前遮盖，恢复整张后迟到的松手不能重建选区', async () => {
  const {document, source, context, redactions, draws} = capture();
  const click = id => document.getElementById(id).click();
  vm.runInContext('addEvents()', context);
  source.setPointerCapture = () => {};
  source.hasPointerCapture = () => true;
  const down = {pointerId: 1, clientX: 20, clientY: 30};
  const up = {...down, clientX: 40, clientY: 40};
  click('mask');
  source.onpointerdown(down);
  source.onpointerup(up);
  for (const moved of [false, true]) {
    source.onpointerdown({...down, clientX: 15});
    if (moved) source.onpointermove(up);
    click('undo-mask');
    source.onpointerup(up);
  }
  click('crop');
  source.onpointerdown(down);
  source.onpointerup(up);
  source.onpointerdown(down);
  source.onpointermove({...up, clientY: 45});
  click('reset');
  source.onpointerup(up);
  await context.capturePNG();
  assert.deepEqual(draws, [[0, 0, 100, 80, 0, 0, 100, 80]]);
  assert.deepEqual(redactions, [[20, 20, 40, 20]]);
});

test('识字只拼合汉字间的水平空格，保留换行、缩进和混排边界', () => {
  const {context, document} = capture();
  context.setText('  台 北\u00a0市\u3000中  山\n繁 體 Test OCR 5729 与 E1024\n中\t文  12 345，下一 行');
  assert.equal(document.getElementById('text').value,
      '  台北市中山\n繁體 Test OCR 5729 与 E1024\n中\t文  12 345，下一行');
  assert.equal(document.getElementById('copy-text').hidden, false);
  assert.equal(document.getElementById('copy-text').disabled, false);
  context.setText('');
  assert.equal(document.getElementById('copy-text').hidden, false);
  assert.equal(document.getElementById('copy-text').disabled, true);
});

test('整图仅本机识字复用原始 PNG，遮盖、选区、保存和发送都重新合成', async () => {
  const {context, draws, source, redactions} = capture();
  const bytes = Buffer.from('样图');
  source.src = 'data:image/png;base64,' + bytes.toString('base64');
  // 测试用 Node 版本尚未实现浏览器的 Uint8Array.fromBase64。
  context.decode = value => Buffer.from(value, 'base64');
  vm.runInContext('Uint8Array.fromBase64 ??= decode', context);
  const image = await context.capturePNG(true, true);
  assert.equal(image.type, 'image/png');
  assert.deepEqual(Buffer.from(await image.arrayBuffer()), bytes);
  assert.equal(draws.length, 0);
  await context.capturePNG();
  await context.capturePNG(true);
  assert.equal(draws.length, 2);
  vm.runInContext('masks.push({left: 0, top: 0, right: .25, bottom: .25})', context);
  await context.capturePNG(true, true);
  assert.equal(draws.length, 3);
  assert.deepEqual(redactions, [[0, 0, 25, 20]]);
  vm.runInContext('masks.length = 0; selection = {left: 0, top: 0, right: .25, bottom: .25}', context);
  await context.capturePNG(true, true);
  assert.deepEqual(draws[3], [0, 0, 25, 20, 0, 0, 25, 20]);
});

test('仅本机识字用白底遮盖，保存和发送仍为黑色且覆盖范围不缩小', async () => {
  const {context, fills, redactions} = capture();
  vm.runInContext('masks.push({left: .306, top: .302, right: .495, bottom: .517})', context);
  await context.capturePNG(true, true);
  await context.capturePNG(false);
  await context.capturePNG(true);
  assert.deepEqual(fills, ['#fff', '#000', '#000']);
  assert.deepEqual(redactions, Array(3).fill([30, 24, 20, 18]));
});

test('仅为本机裁图识字补边，原图裁剪范围、遮盖和发送像素不变', async () => {
  const {context, draws, redactions, fills} = capture();
  vm.runInContext('selection = {left: .25, top: .25, right: .75, bottom: .75}; masks.push({left: .25, top: .25, right: .5, bottom: .5})', context);
  const region = [25, 20, 50, 40, 0, 0, 50, 40];
  await context.capturePNG(true, true);
  assert.deepEqual(draws, [region, [16, 16]]);
  assert.equal(fills[0], '#fff');
  assert.deepEqual(redactions, [[0, 0, 25, 20], [0, 0, 82, 72]]);
  for (const server of [true, false]) {
    draws.length = redactions.length = 0;
    await context.capturePNG(server);
    assert.deepEqual(draws, [region]);
    assert.deepEqual(redactions, [[0, 0, 25, 20]]);
  }
});

test('混合模式按原图笔画逐字选取，无法对齐时不改原文或数字', async () => {
  const {context} = offline();
  // 两个尺寸相同、横竖笔画不同的图案。用固定像素测试字形选择，不依赖主机中文字体。
  let drawn, closed = 0, width = 42, side = 20, punctuation = 255, original = '识識';
  context.createImageBitmap = async () => ({width, height: side, close: () => closed++});
  const canvas = {
    getContext: () => ({
      fillRect() {},
      fillText(c) { drawn = c; },
      drawImage() { drawn = original; },
      getImageData(_x, _y, w, h) {
        const data = new Uint8Array(w * h * 4).fill(255);
        Array.from(drawn).forEach((c, i) => {
          for (let y = 0; y < side; ++y) {
            for (let x = 0; x < side; ++x) {
              if (y === 1 || y === side - 2 || x === 0 || x === side - 1 || (c === '识' ? x : y) % 5 === 2)
                data[4 * (y * w + x + (width - side) * i / (original.length - 1)) + 1] = 0;
            }
          }
        });
        if (w === 62) data[4 * (2 * w + 30) + 1] = punctuation;
        return {data};
      },
    }),
  };
  context.document = {createElement: () => canvas};
  const data = {text: '識 识', tsv: '4\t1\t1\t1\t1\t0\t0\t0\t42\t20\t-1\t'};
  const check = (text, a, b) => context.compareScripts({}, {...data, text}, a, b);
  assert.equal(await check(data.text, '识识', '識識'), '识 識');
  assert.equal(await check('识 9', '识9', '識8'), '识 9');
  assert.equal(await check(data.text, '识识', '識'), data.text);
  assert.equal(closed, 3);
  assert.equal(await check(data.text, '识\n识', '識識'), data.text);
  assert.equal(closed, 3);
  // 两字间空出整字宽。只有确认中间没有笔画才可略去误读的引号。
  width = 62;
  data.tsv = data.tsv.replace('42', '62');
  assert.equal(await check('識 ”识', '识”识', '識”識'), '识 識');
  assert.equal(await check('識 ”识', '识”识', '識識'), '识 識');
  assert.equal(await check('識 ”识', '识识', '識”識'), '识 識');
  // 画布保存及取样可令纯色背景偏移。空白处的扰动不应被当成引号。
  for (punctuation of [248, 243]) {
    assert.equal(await check('識 ”识', '识”识', '識識'), '识 識');
  }
  punctuation = 242;
  assert.equal(await check('識 ”识', '识”识', '識識'), '識 ”识');
  punctuation = 0;
  assert.equal(await check('識 ”识', '识”识', '識”識'), '识 ”識');
  assert.equal(await check('識 ”识', '识识', '識”識'), '識 ”识');
  // 浅灰色标点在黑白分割时消失，仍应根据原始像素保留。
  punctuation = 160;
  assert.equal(await check('识 ”識', '识”识', '識”識'), '识 ”識');
  // 三个字连续交替时，两旁的字不应覆盖中间清晰匹配的笔画。
  width = 64;
  data.tsv = data.tsv.replace('62', '64');
  for (original of ['识識识', '識识識']) {
    assert.equal(await check(original, '识识识', '識識識'), original);
  }
  assert.equal(closed, 14);
  // 大字号等宽字按各自笔画复核，包括主字库都漏掉、缩小后才识别的候选。
  side = 30;
  width = 94;
  data.tsv = data.tsv.replace('64\t20', '94\t30');
  for (original of ['识識识', '識识識']) {
    const other = original[1].repeat(3);
    assert.equal(await check(other, '识识识', '識識識'), original);
    assert.equal(await context.compareScripts({}, {...data, text: other}, other, other, original), original);
    assert.equal(await context.compareScripts({}, {...data, text: other}, other, other, '识\n識'), other);
  }
  assert.equal(closed, 20);
});

test('混合模式复用一个工作线程，复核失败仍返回首轮文字', async () => {
  const page = offline();
  const calls = [];
  page.context.setTimeout = setTimeout;
  page.context.clearTimeout = clearTimeout;
  page.context.Tesseract.createWorker = async () => ({
    recognize: async () => ({data: {text: '中文 24', tsv: '4\t1'}}),
    reinitialize: async langs => {
      calls.push(Array.from(langs));
      if (calls.length === 2) throw Error('字库不可用');
    },
    terminate: async () => calls.push('释放'),
  });
  await page.context.recognize({origin: 'chrome://aegis-capture', source: page.parent,
    data: {image: new Blob(['pixels'], {type: 'image/png'}), script: 'mixed'}});
  assert.deepEqual(calls, [['chi_sim'], ['chi_tra'], '释放']);
  assert.equal(page.messages.at(-1)[0].text, '中文 24');
});

test('末尾相邻数字保留各自的列，不占用前面汉字的左右偏旁', () => {
  const {context} = offline();
  // 前两段是同一个汉字的两部分，最后两个数字笔画窄且更近。
  const row = Uint8Array.from('11111100111110001110111', Number);
  const boxes = Array.from(context.spans(row, row.length, 3, 2), pair => Array.from(pair));
  assert.deepEqual(boxes, [[0, 13], [16, 19], [20, 23]]);
});
