import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import vm from 'node:vm';
import {JSDOM} from 'jsdom';

// 运行真实产品函数与事件绑定；该测试不替代 macOS 侧栏实机验收。
const ts = createRequire(new URL('../../../packages/core/package.json', import.meta.url))('typescript');
const root = new URL('../overlay/chrome/browser/resources/aegis_agent/', import.meta.url);
const source = readFileSync(new URL('agent.ts', root), 'utf8');
// 只加载仓库中的模板，验证选择器的初始状态及旧补全控件的移除。
const dom = await JSDOM.fromFile(fileURLToPath(new URL('agent.html', root)));
try {
  const doc = dom.window.document;
  assert.ok(doc.querySelector('select#model-options[hidden]'));
  assert.equal(doc.querySelector('datalist, [list="model-options"]'), null);
} finally {
  dom.window.close();
}
const tree = ts.createSourceFile('agent.ts', source, ts.ScriptTarget.Latest, true);
const names = ['renderModelKeyState', 'beginPoolEdit', 'option', 'renderModelPoolDraft', 'renderModel', 'resetDetectedModels', 'selectDetectedModel',
  'syncDetectedModel', 'detectModels', 'friendlyModelError', 'bindActions',
  'saveModel', 'saveModelRouting', 'showModelSaveError', 'readGenerationProfile',
  'reviewCurrentDownload'];
const functions = tree.statements.filter(node => ts.isFunctionDeclaration(node) && names.includes(node.name?.text));
assert.equal(functions.length, names.length);
const code = ts.transpileModule(functions.map(node => node.getText(tree)).join('\n'), {
  compilerOptions: {target: ts.ScriptTarget.ES2022},
}).outputText;
const models = ['Huihui-Qwen3.5-9B-abliterated-mlx-4bit',
  'Qwen3.6-35B-A3B-Uncensored-Heretic-MLX-4bit',
  'Qwen3.8-27B-direct-A-best15-MLX-4bit', 'Qwen3.8-27B-heretic-dflash', 'MarkItDown'];
function harness(name = models[1]) {
  const fields = new Map();
  const field = id => {
    if (!fields.has(id)) fields.set(id, {
      children: [], listeners: new Map(), _value: '', hidden: true,
      get value() { return this._value; },
      set value(value) {
        this._value = id === 'model-options' && !this.children.some(o => o.value === value) ? '' : value;
      },
      append(...options) { this.children.push(...options); },
      replaceChildren(...options) { this.children = options; this._value = ''; },
      addEventListener(event, callback) { const previous = this.listeners.get(event); this.listeners.set(event, (...args) => { previous?.(...args); return callback(...args); }); },
      querySelectorAll() { return []; }, setCustomValidity() {}, reportValidity() { return true; }, focus() {},
    });
    return fields.get(id);
  };
  let response = {ok: true, models};
  let modelRequests = 0;
  const saved = [];
  const savedRouting = [];
  const snapshot = {modelConfigured: true, modelProvider: 'openai',
    modelBaseUrl: 'http://127.0.0.1:8000/v1', modelName: name, lastError: '',
    modelSelectionMode: 0, modelPool: [], modelCatalogRevision: 1, modelKeyConfigured: false};
  const context = vm.createContext({element: field, snapshot, modelBusy: false, scanVersion: 0, scanning: false,
    modelRoutingBusy: false, modelFormInitialized: false, lastRenderedModelForm: '', lastRenderedModelPoolDraft: '',
    addCurrentModelToPool: () => {}, modelConnectionBaseline: '', editingPoolId: '', editingPoolRevision: -1, poolDraftDirty: false,
    ModelSelectionMode: {kFixed: 0, kLocalOnly: 4}, packText: zh => zh, URL, window: {confirm: () => true},
    loadTimeData: {getString: key => key},
    document: {addEventListener() {}, createElement: () => ({children: [], classList: {toggle() {}}, append(...items) {this.children.push(...items);}, addEventListener() {}})}, proxy: {handler: {
      listModels: async () => {
        modelRequests++;
        if (response instanceof Error) throw response;
        return typeof response === 'function' ? response() : response;
      },
      configureModel: async (...args) => {
        saved.push(args);
        return {snapshot: {...snapshot, modelName: args[2]}};
      },
      configureModelRouting: async (...args) => {
        savedRouting.push(args);
        return {snapshot: {...snapshot, modelSelectionMode: args[0], modelPool: args[1]}};
      },
    }},
  });
  vm.runInContext(code, context);
  context.render = next => {
    context.snapshot = next;
    field('model-routing-mode').value = String(next.modelSelectionMode);
    context.renderModel(next);
  };
  context.render(snapshot);
  context.bindActions();
  const fire = async (id, event) => {
    await field(id).listeners.get(event)();
    // DOM 事件不等待异步返回值；让显式 void 启动的保存也完成本轮任务。
    await new Promise(resolve => setImmediate(resolve));
  };
  return {field, context, saved, savedRouting, fire,
    respond: value => { response = value; }, requests: () => modelRequests};
}
let passed = 0;
async function check(label, fn) { await fn(); passed++; console.log('PASS: ' + label); }
await check('显示已保存配置不主动请求模型服务，也不生成检测成功提示', async () => {
  const h = harness();
  h.context.render({...h.context.snapshot, modelBaseUrl: 'http://127.0.0.1:1/v1'});
  assert.equal(h.requests(), 0);
  assert.equal(h.field('model-state').textContent, `modelReady · ${models[1]}`);
  assert(!h.field('model-feedback').textContent);
  h.respond({ok: false, error: 'connection failed', models: []});
  await h.fire('detect-models-button', 'click');
  assert.equal(h.requests(), 1);
  assert(!h.field('model-feedback').textContent.includes('modelDetected'));
});
await check('共用连接从另一处保存后同步未编辑表单，保留已有草稿', async () => {
  const h = harness();
  const updated = {...h.context.snapshot, modelName: 'saved-from-summary'};
  h.context.render(updated);
  assert.equal(h.field('model-name').value, 'saved-from-summary');
  h.field('model-name').value = 'unsaved-draft';
  h.context.render({...updated, modelName: 'another-save'});
  assert.equal(h.field('model-name').value, 'unsaved-draft');
  assert.equal(h.requests(), 0);
});
await check('已保存的长模型名不筛掉其他候选，完整展示服务返回的五项', async () => {
  const h = harness();
  await h.fire('detect-models-button', 'click');
  assert.deepEqual(h.field('model-options').children.map(o => o.value), ['', ...models]);
  assert.equal(h.field('model-options').value, models[1]);
  assert.equal(h.field('model-options').hidden, false);
  assert.equal(h.field('model-options-label').hidden, false);
});
await check('真实选择事件写入模型名，保存调用使用所选项', async () => {
  const h = harness();
  await h.fire('detect-models-button', 'click');
  h.field('model-options').value = models[3];
  h.fire('model-options', 'change');
  assert.equal(h.field('model-name').value, models[3]);
  h.context.render(h.context.snapshot);
  assert.equal(h.field('model-name').value, models[3]);
  await h.fire('save-model-button', 'click');
  assert.equal(h.saved[0][2], models[3]);
  assert.equal(h.field('model-feedback').textContent, '默认连接已保存，摘要与助手共用。');
});
for (const id of ['save-model-button', 'clear-model-key-button']) {
  await check(id + '异步拒绝仍显示错误、清空临时密钥并恢复操作', async () => {
    const h = harness();
    let rejectSave;
    h.context.proxy.handler.configureModel = () => new Promise((resolve, reject) => { rejectSave = reject; });
    h.field('model-api-key').value = 'test-only-key';
    await h.fire(id, 'click');
    assert.equal(h.context.modelBusy, true);
    assert.equal(h.field('model-feedback').textContent, '保存中…');
    rejectSave(Error('disconnected'));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(h.field('model-feedback').textContent, 'modelSaveError');
    assert.equal(h.field('model-api-key').value, '');
    assert.equal(h.context.modelBusy, false);
    assert.equal(h.field('save-model-button').disabled, false);
  });
}
await check('手动输入不被检测覆盖，匹配项同步、非列表名称允许保存', async () => {
  const h = harness('custom/model');
  await h.fire('detect-models-button', 'click');
  assert.equal(h.field('model-name').value, 'custom/model');
  assert.equal(h.field('model-options').value, '');
  h.field('model-name').value = models[4];
  h.fire('model-name', 'input');
  assert.equal(h.field('model-options').value, models[4]);
  h.field('model-name').value = 'custom/model';
  h.fire('model-name', 'input');
  await h.fire('save-model-button', 'click');
  assert.equal(h.saved[0][2], 'custom/model');
});
await check('首次无模型名时预选第一项', async () => {
  const h = harness('');
  await h.fire('detect-models-button', 'click');
  assert.equal(h.field('model-name').value, models[0]);
  assert.equal(h.field('model-options').value, models[0]);
});
for (const [id, event] of [['model-provider', 'change'], ['model-base-url', 'input'], ['model-api-key', 'input']]) {
  await check('连接变更清除旧候选：' + id, async () => {
    const h = harness();
    await h.fire('detect-models-button', 'click');
    h.fire(id, event);
    assert.equal(h.field('model-options').children.length, 0);
    assert.equal(h.field('model-options').hidden, true);
    assert.equal(h.field('model-options-label').hidden, true);
  });
}
for (const [label, response, expected] of [
  ['空列表', {ok: true, models: []}, 'detectModels: 0'],
  ['服务失败', {ok: false, error: 'failed'}, 'modelConnectionError'],
  ['传输异常', new Error('disconnected'), 'modelConnectionError'],
]) {
  await check(label + '不保留旧候选或卡住按钮', async () => {
    const h = harness();
    await h.fire('detect-models-button', 'click');
    h.respond(response);
    await h.fire('detect-models-button', 'click');
    assert.equal(h.field('model-options').hidden, true);
    assert.equal(h.field('model-name').value, models[1]);
    assert.equal(h.field('model-feedback').textContent, expected);
    assert.equal(h.field('detect-models-button').disabled, false);
    assert.equal(h.field('model-options').disabled, false);
  });
}
await check('检测期间禁用选择，响应完成后恢复', async () => {
  const h = harness();
  let done;
  h.respond(() => new Promise(resolve => { done = resolve; }));
  const pending = h.fire('detect-models-button', 'click');
  assert.equal(h.field('model-options').disabled, true);
  done({ok: true, models});
  await pending;
  assert.equal(h.field('model-options').disabled, false);
});
await check('切换地址清除待提交密钥，过期结果不能覆盖新服务', async () => {
  const h = harness('');
  let complete;
  h.respond(() => new Promise(resolve => { complete = resolve; }));
  h.field('model-api-key').value = 'synthetic-old';
  const first = h.fire('detect-models-button', 'click');
  h.field('model-base-url').value = 'https://new.example.test/v1';
  await h.fire('model-base-url', 'input');
  assert.equal(h.field('model-api-key').value, '');
  h.respond({ok: true, models: ['second']});
  await h.fire('detect-models-button', 'click');
  complete({ok: true, models: ['first']});
  await first;
  assert.equal(h.field('model-name').value, 'second');
  assert.equal(h.field('model-options').value, 'second');
});
await check('停止等待后不应用晚到结果，不清空原稿', async () => {
  const h = harness();
  let complete;
  h.respond(() => new Promise(resolve => { complete = resolve; }));
  const pending = h.fire('detect-models-button', 'click');
  await h.fire('cancel-scan', 'click');
  complete({ok: true, models: ['stale']});
  await pending;
  assert.equal(h.field('model-name').value, models[1]);
  assert.equal(h.field('model-options').hidden, true);
  assert.equal(h.field('model-feedback').textContent, '');
});
await check('路由模式在忙碌渲染前冻结并按用户选择提交', async () => {
  const h = harness();
  h.field('model-routing-mode').value = '3';
  await h.context.saveModelRouting([]);
  assert.equal(h.savedRouting.length, 1);
  assert.equal(h.savedRouting[0][0], 3);
});
await check('推理 profile 保留默认、解析配置并拒绝错误预算格式', async () => {
  const h = harness();
  const read = value => {
    h.field('profile').value = value;
    return JSON.parse(JSON.stringify(h.context.readGenerationProfile('profile')));
  };
  assert.deepEqual(read(''), {effort: '', maxOutputTokens: 0});
  assert.deepEqual(read('high:16384'), {effort: 'high', maxOutputTokens: 16384});
  assert.deepEqual(read(':4096'), {effort: '', maxOutputTokens: 4096});
  assert.equal(read('high:invalid').maxOutputTokens, -1);
  assert.equal(read('ultra:4096').maxOutputTokens, -1);
});
await check('模型池高级参数重新读取并保留未保存草稿，确认保存后更新回读基线', async () => {
  const h = harness();
  const entry = {id: 'saved', provider: 'openai', baseUrl: h.context.snapshot.modelBaseUrl,
    model: h.context.snapshot.modelName, enabled: true, qualityScore: 73, latencyScore: 21,
    costMicrousdPerMillionTokens: '1200', supportedEfforts: ['low','medium','high'],
    defaultProfile: {effort: 'medium', maxOutputTokens: 8192},
    basicProfile: {effort: 'low', maxOutputTokens: 2048},
    strongProfile: {effort: 'high', maxOutputTokens: 16384},
    inputPrice: '400', cachedInputPrice: '100', outputPrice: '800',
    supportsToolCalls: true, supportsLongContext: false, supportsStrongReasoning: true};
  h.context.render({...h.context.snapshot, modelPool: [entry]});
  h.context.beginPoolEdit(entry.id);
  for (const [id,value] of Object.entries({'model-quality-score':'73','model-latency-score':'21',
    'model-cost':'1200','model-efforts':'low,medium,high','model-profile-default':'medium:8192',
    'model-profile-basic':'low:2048','model-profile-strong':'high:16384',
    'model-input-price':'400','model-cache-price':'100','model-output-price':'800'})) {
    assert.equal(h.field(id).value, value);
  }
  assert.equal(h.field('model-supports-long-context').checked, false);
  h.field('model-quality-score').value = '88';
  h.context.poolDraftDirty = true;
  h.context.render({...h.context.snapshot, modelPool: [{...entry, qualityScore: 60}]});
  assert.equal(h.field('model-quality-score').value, '88');
  await h.context.saveModelRouting(h.context.snapshot.modelPool, true);
  assert.equal(h.field('model-quality-score').value, '60');
});
console.log(`模型选择回归 ${passed}/${passed}，另含 HTML 结构检查；非实机验收。`);
