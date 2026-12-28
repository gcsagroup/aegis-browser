import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {setImmediate as tick} from 'node:timers/promises';
import {build} from 'esbuild';
import {JSDOM} from 'jsdom';
import {installDialogSupport} from './support/dialog.ts';
import type {VisionState} from '../src/host/local-vision.ts';

type Envelope = {id: string; request?: Record<string, unknown>; cancel?: true};
type Response = {ok: boolean; vision?: unknown; code?: string; error?: string};
const PACKAGE = {id: 'qwen3vl-2b-fixture', name: 'Qwen3-VL 2B', downloadBytes: 1_577_682_249};
const initial = (change: Partial<VisionState> = {}): VisionState => ({kind: 'aegis-local-vision-state', revision: 0,
  enabled: false, installed: false, phase: 'not-installed', package: PACKAGE, ...change});
let assets: Promise<{initialize: (root: ShadowRoot, request: (value: Envelope) => Promise<Response>) => () => void; section: string}>|undefined;
async function mount(t: TestContext, respond: (request: Record<string, unknown>) => Promise<Response>) {
  assets ??= (async () => {
    const dir = new URL('../browser/overlay/chrome/browser/resources/settings/aegis_page/', import.meta.resolve('@gcsa-aegis/assistant/package.json'));
    const compiled = await build({entryPoints: [fileURLToPath(new URL('assistant_vision.ts', dir))], bundle: true, write: false, format: 'esm', platform: 'browser'});
    const module = await import('data:text/javascript;base64,' + Buffer.from(compiled.outputFiles[0]!.text).toString('base64'));
    const html = await readFile(new URL('aegis_page.html', dir), 'utf8'), begin = html.indexOf('<section id="assistant-vision-section"');
    assert.ok(begin >= 0);
    return {initialize: module.initializeAssistantVision, section: html.slice(begin, html.indexOf('</section>', begin) + 10)};
  })();
  const actual = await assets, dom = new JSDOM('<body><main></main></body>', {url: 'https://settings.test', pretendToBeVisual: true});
  installDialogSupport(dom.window);
  const root = dom.window.document.querySelector('main')!.attachShadow({mode: 'open'});
  root.innerHTML = '<form id="existing-provider"><input id="provider-draft" value="unsaved provider"></form>' + actual.section;
  // Only the controller's polling timer is controlled; real carrier promises
  // and DOM handlers still execute. No real downloads or model calls occur.
  const timers = new Map<number, {handler: TimerHandler; delay: number}>(); let timerId = 0;
  dom.window.setTimeout = ((handler: TimerHandler, delay = 0) => {timers.set(++timerId, {handler, delay}); return timerId;}) as typeof dom.window.setTimeout;
  dom.window.clearTimeout = ((id?: number) => {if (id !== undefined) timers.delete(id);}) as typeof dom.window.clearTimeout;
  const calls: Envelope[] = [];
  const dispose = actual.initialize(root, async envelope => {
    calls.push(structuredClone(envelope));
    if (envelope.cancel) return {ok: true};
    assert.ok(envelope.request);
    return respond(envelope.request);
  });
  t.after(() => {dispose(); dom.window.close();});
  const element = <T extends HTMLElement>(id: string) => root.querySelector<T>('#assistant-vision-' + id)!;
  const button = (id: string) => element<HTMLButtonElement>(id), toggle = element<HTMLInputElement>('enabled');
  const commands = () => calls.flatMap(call => call.request ? [call.request] : []);
  const flush = async () => {await tick(); await tick();};
  const poll = async () => {
    assert.equal(timers.size, 1, 'exactly one next status poll belongs to this view');
    const [id, timer] = timers.entries().next().value!; timers.delete(id);
    assert.ok(timer.delay === 1000 || timer.delay === 3000);
    assert.equal(typeof timer.handler, 'function'); (timer.handler as () => void)(); await flush();
  };
  await flush();
  return {root, dom, calls, commands, dispose, flush, poll, timers, element, button, toggle,
    status: () => element('status').textContent ?? '', error: () => element('error').textContent ?? '',
    download() {toggle.click(); assert.equal(element<HTMLDialogElement>('dialog').open, true); button('confirm').click();}};
}

test('本地视觉处于就绪状态时显示已开启', async t => {
  const h = await mount(t, async () => ({ok: true, vision: initial({phase: 'ready', installed: true, enabled: true})}));
  assert.equal(h.status(), '已开启。');
  assert.equal(h.toggle.checked, true);
});

test('local vision starts off and needs explicit download consent without touching the provider draft', async t => {
  const h = await mount(t, async () => ({ok: true, vision: initial()}));
  assert.equal(h.toggle.checked, false); assert.equal(h.toggle.disabled, false);
  assert.equal(h.root.querySelector('#assistant-vision-download'), null);
  assert.deepEqual(h.commands(), [{op: 'vision-state'}]);
  const provider = h.root.querySelector('#existing-provider'), draft = h.root.querySelector<HTMLInputElement>('#provider-draft')!;
  h.toggle.click(); assert.equal(h.toggle.checked, false, 'a confirmation dialog cannot pretend installation or opt-in succeeded');
  const dialog = h.element<HTMLDialogElement>('dialog'); assert.equal(dialog.open, true);
  assert.match(dialog.textContent!, /Qwen3-VL 2B/); assert.match(dialog.textContent!, /约 1\.6 GB/);
  assert.match(dialog.textContent!, /本机运行/); assert.match(dialog.textContent!, /分析结果可能发送给当前主模型服务/);
  assert.doesNotMatch(dialog.textContent!, /数十秒|处理速度取决于/); assert.equal(h.button('confirm').textContent, '下载并开启');
  h.button('dismiss').click(); await h.flush();
  assert.equal(dialog.open, false); assert.deepEqual(h.commands(), [{op: 'vision-state'}]);
  h.toggle.click(); assert.equal(dialog.open, true); dialog.close(); await h.flush();
  assert.deepEqual(h.commands(), [{op: 'vision-state'}], 'closing the dialog never starts a download or enables vision');
  await h.poll();
  assert.equal(h.root.querySelector('#existing-provider'), provider); assert.equal(draft.value, 'unsaved provider');
});

test('explicit install opt-in shows download progress and requires verified files before use', async t => {
  let state = initial();
  const h = await mount(t, async request => {
    if (request.op === 'vision-enable') {
      if(request.enabled){
        assert.deepEqual(request, {op: 'vision-enable', enabled: true, revision: 0, downloadIfMissing: true});
        state = initial({phase: 'downloading', enabled: true, revision: 1, jobId: 'job-one', progress: {receivedBytes: 500_000_000, totalBytes: PACKAGE.downloadBytes}});
      }else{
        assert.deepEqual(request, {op: 'vision-enable', enabled: false, revision: 1});
        state = initial({phase: 'installed', installed: true, revision: 2});
      }
    }
    return {ok: true, vision: state};
  });
  h.download(); await h.flush();
  assert.deepEqual(h.commands().at(-1), {op: 'vision-enable', enabled: true, revision: 0, downloadIfMissing: true});
  assert.equal(h.toggle.checked, true); assert.equal(h.toggle.disabled, false, 'explicit off stays available during download');
  const progress = h.element<HTMLProgressElement>('progress');
  assert.equal(progress.hidden, false); assert.equal(progress.value, 500_000_000); assert.equal(progress.max, PACKAGE.downloadBytes);
  assert.match(h.element('received').textContent!, /500\.0 MB \/ 1\.58 GB/);
  state = initial({phase: 'verifying', enabled: true, revision: 1, jobId: 'job-one', progress: {receivedBytes: PACKAGE.downloadBytes, totalBytes: PACKAGE.downloadBytes}});
  await h.poll(); assert.equal(h.toggle.disabled, false); assert.equal(progress.hidden, true); assert.match(h.status(), /校验/);
  state = initial({phase: 'installed', installed: true, enabled: true, revision: 1}); await h.poll();
  assert.equal(h.toggle.checked, true); assert.equal(h.toggle.disabled, false); assert.match(h.status(), /使用时在本机加载/);
  assert.equal(h.commands().filter(command => command.op === 'vision-enable').length, 1, 'status polling never invents a second enabling request');
  h.toggle.click(); await h.flush(); assert.equal(h.toggle.checked, false);
});

test('cancel targets its exact job and ignores a late pre-cancel poll before an explicit retry', async t => {
  let state = initial({phase: 'downloading', jobId: 'old-job', progress: {receivedBytes: 10, totalBytes: PACKAGE.downloadBytes}});
  const late = Promise.withResolvers<Response>(); let reads = 0;
  const h = await mount(t, async request => {
    if (request.op === 'vision-state' && ++reads === 2) return late.promise;
    if (request.op === 'vision-cancel') {
      assert.deepEqual(request, {op: 'vision-cancel', jobId: 'old-job'});
      state = initial({phase: 'error', error: {code: 'CANCELLED', message: 'cancelled'}});
    }
    if (request.op === 'vision-enable') state = initial({phase: 'downloading', enabled: true, jobId: 'new-job', progress: {receivedBytes: 0, totalBytes: PACKAGE.downloadBytes}});
    return {ok: true, vision: state};
  });
  await h.poll(); const pendingRead = h.calls.findLast(call => call.request?.op === 'vision-state')!;
  h.button('cancel-download').click(); await h.flush();
  assert.ok(h.calls.some(call => call.cancel && call.id === pendingRead.id));
  assert.match(h.error(), /下载已取消/); assert.equal(h.toggle.checked, false);
  late.resolve({ok: true, vision: initial({phase: 'downloading', jobId: 'old-job', progress: {receivedBytes: 999, totalBytes: PACKAGE.downloadBytes}})});
  await h.flush(); assert.match(h.error(), /下载已取消/); assert.equal(h.button('cancel-download').hidden, true);
  h.download(); await h.flush(); assert.equal(h.button('cancel-download').hidden, false);
  assert.equal(h.commands().filter(command => command.op === 'vision-enable').length, 1);
  assert.deepEqual(h.commands().at(-1), {op: 'vision-enable', enabled: true, revision: 0, downloadIfMissing: true});
});

test('an enabled busy model can be disabled once with its current revision', async t => {
  const off = Promise.withResolvers<Response>();
  const h = await mount(t, async request => {
    if (request.op === 'vision-enable') {assert.deepEqual(request, {op: 'vision-enable', enabled: false, revision: 9}); return off.promise;}
    return {ok: true, vision: initial({phase: 'busy', enabled: true, installed: true, revision: 9})};
  });
  assert.equal(h.toggle.disabled, false); h.toggle.click(); h.toggle.click(); await h.flush();
  assert.equal(h.toggle.disabled, true); assert.match(h.status(), /正在关闭/);
  assert.equal(h.commands().filter(command => command.op === 'vision-enable').length, 1);
  off.resolve({ok: true, vision: initial({phase: 'installed', installed: true, revision: 10})}); await h.flush();
  assert.equal(h.toggle.checked, false); assert.equal(h.toggle.disabled, false); assert.match(h.status(), /尚未开启/);
});

test('a failed explicit installation keeps a truthful status and retries only after confirmation', async t => {
  const h = await mount(t, async request => {
    if(request.op === 'vision-enable') {
      assert.deepEqual(request, {op:'vision-enable',enabled:true,revision:7,downloadIfMissing:true});
      return {ok:true,vision:initial({enabled:true,revision:8,phase:'downloading',jobId:'retry-job',progress:{receivedBytes:0,totalBytes:PACKAGE.downloadBytes}})};
    }
    return {ok:true,vision:initial({enabled:true,revision:7,phase:'error',error:{code:'DOWNLOAD_FAILED',message:'private'}})};
  });
  assert.equal(h.toggle.checked,true);assert.match(h.status(),/下载未完成/);assert.doesNotMatch(h.status(),/已开启/);
  assert.equal(h.button('retry').hidden,false);assert.equal(h.button('retry').textContent,'重试下载');
  h.button('retry').click();assert.equal(h.element<HTMLDialogElement>('dialog').open,true);
  assert.deepEqual(h.commands(),[{op:'vision-state'}]);
  h.button('dismiss').click();await h.flush();assert.equal(h.commands().length,1);
  h.button('retry').click();h.button('confirm').click();h.button('confirm').click();await h.flush();
  assert.equal(h.commands().filter(c=>c.op==='vision-enable').length,1);
  assert.match(h.status(),/正在下载/);assert.equal(h.button('retry').hidden,true);
});

test('an installed package toggles without reopening the download dialog', async t => {
  const h = await mount(t,async request=>request.op==='vision-enable'
    ?{ok:true,vision:initial({installed:true,enabled:true,phase:'installed',revision:4})}
    :{ok:true,vision:initial({installed:true,phase:'installed',revision:3})});
  h.toggle.click();await h.flush();assert.equal(h.element<HTMLDialogElement>('dialog').open,false);
  assert.deepEqual(h.commands().at(-1),{op:'vision-enable',enabled:true,revision:3});
  assert.equal(h.toggle.checked,true);assert.equal(h.root.querySelector('#assistant-vision-download'),null);
});

test('a restored opt-in with missing files offers explicit retry without automatic download', async t => {
  const h=await mount(t,async request=>request.op==='vision-enable'
    ?{ok:true,vision:initial({enabled:true,revision:4,phase:'downloading',jobId:'restored',progress:{receivedBytes:0,totalBytes:PACKAGE.downloadBytes}})}
    :{ok:true,vision:initial({enabled:true,revision:3})});
  assert.equal(h.toggle.checked,true);assert.match(h.status(),/下载未完成/);assert.equal(h.button('retry').textContent,'重试下载');
  assert.deepEqual(h.commands(),[{op:'vision-state'}]);
  h.button('retry').click();h.button('confirm').click();await h.flush();
  assert.deepEqual(h.commands().at(-1),{op:'vision-enable',enabled:true,revision:3,downloadIfMissing:true});
  const count=h.commands().length;h.dispose();await h.flush();assert.equal(h.commands().length,count,'closing the settings view is not business cancellation');
});

test('short cancel keeps the UI fenced until owned download cleanup actually finishes', async t => {
  let state = initial({phase: 'downloading', jobId: 'cleaning-job', progress: {receivedBytes: 10, totalBytes: PACKAGE.downloadBytes}});
  const h = await mount(t, async request => {
    if (request.op === 'vision-cancel') state = {...state, phase: 'cancelling'};
    return {ok: true, vision: state};
  });
  h.button('cancel-download').click(); await h.flush();
  assert.match(h.status(), /正在取消/); assert.equal(h.button('cancel-download').disabled, true);
  assert.equal(h.root.querySelector('#assistant-vision-download'), null); assert.equal(h.toggle.disabled, true);
  h.button('cancel-download').click(); await h.poll();
  assert.equal(h.commands().filter(command => command.op === 'vision-cancel').length, 1);
  assert.equal(h.toggle.disabled, true, 'short RPC return does not invent download completion');
  state = initial(); await h.poll();
  assert.equal(h.button('cancel-download').hidden, true);
  assert.equal(h.toggle.checked, false); assert.equal(h.toggle.disabled, false);
});

test('errors are localized without raw paths or keys, and runtime errors do not retry inference or enable', async t => {
  let reads = 0;
  const h = await mount(t, async request => {
    assert.equal(request.op, 'vision-state');
    if (++reads === 1) return {ok: false, code: 'STORAGE', error: 'C:\\secret\\model key=do-not-show'};
    return {ok: true, vision: initial({installed: true, enabled: true, phase: 'error', error: {code: 'RUNTIME_FAILED', message: 'C:\\secret key=do-not-show'}})};
  });
  assert.match(h.error(), /磁盘空间/); assert.doesNotMatch(h.root.textContent!, /secret|do-not-show/);
  assert.equal(h.button('retry').hidden, false); assert.equal(h.timers.size, 0, 'a failed carrier read is not an automatic retry loop');
  h.button('retry').click(); await h.flush(); assert.match(h.error(), /上次未能启动/);
  assert.equal(h.status(), '暂不可用。');
  assert.equal(h.toggle.checked, true); assert.equal(h.button('retry').hidden, true);
  await h.poll(); assert.equal(h.commands().every(command => command.op === 'vision-state'), true);
  assert.doesNotMatch(h.root.textContent!, /secret|do-not-show/);
});

test('CAS conflict restores the real switch and requires a fresh revision before another enable', async t => {
  let reads = 0, enables = 0;
  const h = await mount(t, async request => {
    if (request.op === 'vision-enable') {
      if (++enables === 1) {assert.equal(request.revision, 1); return {ok: false, code: 'CONFLICT', error: 'conflict'};}
      assert.equal(request.revision, 2); return {ok: true, vision: initial({installed: true, enabled: true, phase: 'installed', revision: 3})};
    }
    return {ok: true, vision: initial({installed: true, phase: 'installed', revision: ++reads})};
  });
  h.toggle.click(); await h.flush(); assert.equal(h.toggle.checked, false); assert.equal(h.toggle.disabled, true); assert.match(h.error(), /其他页面/);
  h.button('retry').click(); await h.flush(); assert.equal(enables, 1, 're-reading never repeats the failed mutation');
  h.toggle.click(); await h.flush(); assert.equal(enables, 2); assert.equal(h.toggle.checked, true);
});

test('a hidden settings view stops polling and resumes with a fresh status rather than a stale response', async t => {
  const late = Promise.withResolvers<Response>(); let reads = 0;
  const h = await mount(t, async () => {
    ++reads;
    if (reads === 2) return late.promise;
    return {ok: true, vision: initial({installed: true, phase: 'installed', revision: reads})};
  });
  await h.poll(); const oldRead = h.calls.at(-1)!;
  Object.defineProperty(h.dom.window.document, 'visibilityState', {value: 'hidden', configurable: true});
  h.dom.window.document.dispatchEvent(new h.dom.window.Event('visibilitychange')); await h.flush();
  assert.equal(h.timers.size, 0); assert.ok(h.calls.some(call => call.cancel && call.id === oldRead.id));
  Object.defineProperty(h.dom.window.document, 'visibilityState', {value: 'visible', configurable: true});
  h.dom.window.document.dispatchEvent(new h.dom.window.Event('visibilitychange')); await h.flush();
  assert.equal(reads, 3); assert.equal(h.timers.size, 1); assert.equal(h.toggle.checked, false);
  late.resolve({ok: true, vision: initial({installed: true, enabled: true, phase: 'ready', revision: 2})}); await h.flush();
  assert.equal(h.toggle.checked, false, 'retired hidden-view status cannot replace the new visible status');
});

test('a known download completes in the background and marks only its settings tab until viewed', async t => {
  let state = initial();
  const h = await mount(t, async request => {
    if (request.op === 'vision-enable') state = initial({enabled: true, phase: 'downloading', jobId: 'owned-download'});
    return {ok: true, vision: state};
  });
  const doc = h.dom.window.document; doc.title = '设置 - Aegis';
  h.download(); await h.flush();
  Object.defineProperty(doc, 'visibilityState', {value: 'hidden', configurable: true});
  doc.dispatchEvent(new h.dom.window.Event('visibilitychange')); await h.flush();
  state = initial({enabled: true, installed: true, phase: 'installed'});
  await h.poll();
  assert.equal(doc.title, '视觉模型已下载 · 设置 - Aegis');
  assert.equal(h.timers.size, 0, 'background polling stops when the download has settled');
  assert.equal(h.commands().filter(command => command.op === 'vision-enable').length, 1);
  Object.defineProperty(doc, 'visibilityState', {value: 'visible', configurable: true});
  doc.dispatchEvent(new h.dom.window.Event('visibilitychange')); await h.flush();
  assert.equal(doc.title, '设置 - Aegis');
  assert.match(h.status(), /使用时在本机加载/);
  assert.equal(h.root.querySelector<HTMLInputElement>('#provider-draft')!.value, 'unsaved provider');
});

test('background cancellation and failed installation never claim a successful download', async t => {
  let state = initial({enabled: true, phase: 'downloading', jobId: 'cancelled-job'});
  const h = await mount(t, async () => ({ok: true, vision: state}));
  const doc = h.dom.window.document; doc.title = '设置';
  Object.defineProperty(doc, 'visibilityState', {value: 'hidden', configurable: true});
  doc.dispatchEvent(new h.dom.window.Event('visibilitychange')); await h.flush();
  state = initial({phase: 'error', error: {code: 'CANCELLED', message: 'cancelled'}});
  await h.poll();
  assert.equal(doc.title, '设置'); assert.equal(h.timers.size, 0); assert.match(h.error(), /下载已取消/);
});

test('disposing a completed background download restores only the title owned by its notice', async t => {
  let state = initial({enabled: true, phase: 'verifying', jobId: 'verified-job'});
  const h = await mount(t, async () => ({ok: true, vision: state}));
  const doc = h.dom.window.document; doc.title = '设置';
  Object.defineProperty(doc, 'visibilityState', {value: 'hidden', configurable: true});
  doc.dispatchEvent(new h.dom.window.Event('visibilitychange')); await h.flush();
  state = initial({enabled: true, installed: true, phase: 'installed'}); await h.poll();
  assert.equal(doc.title, '视觉模型已下载 · 设置');
  doc.title = '其他设置'; h.dispose();
  assert.equal(doc.title, '其他设置'); assert.equal(h.timers.size, 0);
});

test('detach retires polls and late responses without changing another provider form', async t => {
  const late = Promise.withResolvers<Response>(); let reads = 0;
  const h = await mount(t, async () => ++reads === 1 ? {ok: true, vision: initial({installed: true, phase: 'installed'})} : late.promise);
  const provider = h.root.querySelector('#existing-provider'); await h.poll();
  const before = h.root.innerHTML, count = h.calls.length; h.dispose();
  assert.equal(h.timers.size, 0); assert.equal(h.calls.length, count + 1); assert.equal(h.calls.at(-1)!.cancel, true);
  late.resolve({ok: true, vision: initial({enabled: true, installed: true, phase: 'ready'})}); await h.flush();
  assert.equal(h.root.innerHTML, before, 'disposed callbacks cannot update the old view');
  h.dom.window.document.dispatchEvent(new h.dom.window.Event('visibilitychange')); h.toggle.click(); await h.flush();
  assert.equal(h.calls.length, count + 1); assert.equal(h.root.querySelector('#existing-provider'), provider);
});
