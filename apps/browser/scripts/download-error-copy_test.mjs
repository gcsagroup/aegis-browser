import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import vm from 'node:vm';

// 执行真实错误处理方法；中文普通视图不泄露底层英文，诊断原文仍完整保留。
const ts = createRequire(new URL('../../../packages/core/package.json', import.meta.url))('typescript');
const source = readFileSync(new URL('../overlay/ui/webui/resources/cr_components/aegis_downloads/aegis_download_panel.ts', import.meta.url), 'utf8');
const tree = ts.createSourceFile('downloads.ts', source, ts.ScriptTarget.Latest, true);
const product = tree.statements.find(n => ts.isClassDeclaration(n) && n.name?.text === 'AegisDownloadPanelElement');
const names = ['errorText_', 'formatPreviewError_', 'descriptorPrompt_', 'onInspectClick_', 'setMetalinkPreview_',
  'setTorrentPreview_', 'resetPreview_', 'restoreTask_', 'inDownloads_', 'isMagnetPage_', 'handleSource_',
  'onToggleClick_', 'onMagnetInput_', 'previewRevision_'];
const methods = product.members.filter(n => names.includes(n.name?.getText(tree)));
assert.equal(methods.length, names.length);
const code = ts.transpileModule(`class Panel {${methods.map(n => n.getText(tree)).join('\n')}};globalThis.panel = new Panel();`, {compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
// 从实际解析器提取每个拒绝原因。新增原因必须同时补齐三种语言。
const parser = readFileSync(new URL('../overlay/chrome/browser/aegis/metalink_parser.cc', import.meta.url), 'utf8');
const reasons = [...parser.matchAll(/result\.error = "([^"]+)";/g)].map(match => match[1]);
assert.equal(reasons.length, 8);
for (const lang of ['en-US', 'zh-CN', 'zh-TW']) {
  const context = vm.createContext({document:{documentElement:{lang}}});
  vm.runInContext(code, context);
  for (const error of reasons) {
    context.panel.setMetalinkPreview_({ok: false, error}, lang.startsWith('zh'));
    assert.equal(context.panel.errorDetails_, error);
    const text = context.panel.previewText_;
    assert.notEqual(text, error);
    if (lang === 'en-US') {
      assert.doesNotMatch(text, /[\u3400-\u9fff]|See technical details/);
    } else {
      assert.match(text, lang === 'zh-TW' ? /檔/ : /文件/);
    }
    for (const unit of error.match(/RFC 5854|SHA-256|SHA-512|HTTP\(S\)|2 TiB|1 MiB|XML/g) || []) {
      assert.ok(text.includes(unit), unit);
    }
    if (error.includes('HTTP(S)')) {
      assert.match(text, lang === 'en-US' ? /No public HTTP\(S\) mirror/ :
          lang === 'zh-TW' ? /公開 HTTP\(S\) 鏡像/ : /公开 HTTP\(S\) 镜像/);
    }
  }
  if (lang === 'en-US') {
    assert.doesNotMatch(context.panel.formatPreviewError_(new Error('未识别的诊断')), /[\u3400-\u9fff]/);
    assert.equal(context.panel.errorDetails_, '未识别的诊断');
  }
  for (const error of ['magnet link is invalid or too large', 'network unavailable']) {
    const visible = context.panel.formatPreviewError_(error);
    assert.equal(context.panel.errorDetails_, error);
    if (lang.startsWith('zh')) assert.notEqual(visible, error);
    else assert.equal(visible, error);
  }
  // 运行真实预览入口：空文件和不支持的后缀都应给出本平台可执行的指引。
  for (const torrentSupported of [false, true]) {
    for (const file of [null, {name: 'unsupported.txt'}]) {
      const panel = context.panel;
      panel.profileAvailable_ = true;
      panel.torrentSupported_ = torrentSupported;
      panel.descriptor_ = () => ({files: {item: () => file}});
      panel.shadowRoot = {querySelector: () => null};
      panel.resetPreview_ = () => {};
      panel.request_ = () => { throw Error('无效输入不得调用下载后端'); };
      await panel.onInspectClick_();
      assert.match(panel.previewText_, /\.meta4/);
      assert.match(panel.previewText_, /\.metalink/);
      assert.equal(/\.torrent|Magnet|磁力/.test(panel.previewText_), torrentSupported);
      assert.equal(panel.working_, false, '输入校验后必须恢复可操作状态');
    }
  }
}
console.log('PASS: 三语错误提示、诊断保留和平台一致的下载输入校验');

// 网页发起的预览只能来自本次浏览器导航，地址栏参数不能成为下载输入。
const uri = 'magnet:?xt=urn:btih:1234567890ABCDEF1234567890ABCDEF12345678&dn=Sample';
async function previewFixture(magnetPreview, hash = '#magnet', nextHash) {
  const context = vm.createContext({
    document: {documentElement: {lang: 'zh-CN'}},
    location: {hostname: 'downloads', hash},
  });
  vm.runInContext(code, context);
  const input = {value: '', focus() {}};
  const calls = [];
  const panel = context.panel;
  Object.assign(panel, {
    isConnected: true, updateComplete: Promise.resolve(), requestUpdate() {},
    selectedFiles_: new Set(), descriptor_: () => null,
    shadowRoot: {querySelector: id => id === '#magnet' ? input : null},
    request_: async (method, ...args) => {
      calls.push([method, ...args]);
      if (method === 'getStatus') {
        return {profileAvailable: true, torrentSupported: true, magnetPreview};
      }
      return {ok: true, requestId: 'preview', name: 'Sample', hasV1: true};
    },
  });
  if (nextHash) {
    // 初次状态已返回，面板渲染完成前用户切换到另一种下载来源。
    panel.updateComplete = new Promise(resolve => {
      setImmediate(() => {
        context.location.hash = nextHash;
        resolve();
      });
    });
  }
  await panel.restoreTask_();
  return {panel, input, calls};
}
for (const hash of ['#magnet', '#magnet=' + encodeURIComponent(uri), '#torrent']) {
  const {input, calls} = await previewFixture(undefined, hash);
  assert.deepEqual(calls, [['getStatus']]);
  assert.equal(input.value, '');
}
{
  const {panel, input, calls} = await previewFixture(uri, '#magnet', '#torrent');
  assert.equal(panel.expanded_, true);
  assert.deepEqual(calls, [['getStatus']], '切换来源后不得解析旧链接');
  assert.equal(input.value, '', '切换来源后不得填入旧链接');
}
{
  const {panel, input, calls} = await previewFixture(uri);
  assert.deepEqual(calls, [['getStatus'], ['parseMagnet', uri]]);
  assert.equal(input.value, uri);
  assert.match(panel.previewText_, /Sample/);
  assert.equal(panel.requestId_, 'preview');
  panel.onToggleClick_();
  panel.onToggleClick_();
  assert.equal(panel.requestId_, '', '收起重开不能保留旧的开始下载凭据');
  assert.equal(panel.previewText_, '');
}
{
  const {panel, input} = await previewFixture(uri);
  let respond;
  panel.request_ = () => new Promise(resolve => { respond = resolve; });
  const inflight = panel.onInspectClick_();
  input.value = 'magnet:?xt=bad';
  panel.onMagnetInput_({target: input});
  respond({ok: true, requestId: 'stale', name: 'Stale'});
  await inflight;
  assert.equal(panel.requestId_, '', '改动输入后到达的旧预览不可开始下载');
  assert.equal(panel.previewText_, '');
}
console.log('通过磁力链接预览、深链接隔离、收起重开和输入变更复核');
