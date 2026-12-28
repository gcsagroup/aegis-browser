// 直接执行产品状态与按钮函数，验证任务切换及异步失败；DOM桩不代表App验收。
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import vm from 'node:vm';
const flushEvents = () => new Promise(resolve => setImmediate(resolve));
const repo = fileURLToPath(new URL('../../../', import.meta.url)).replace(/\/$/, '');
const file = process.argv[2] || repo + '/apps/browser/overlay/chrome/browser/resources/aegis_agent/agent.ts';
const ts = createRequire(repo + '/packages/core/package.json')('typescript');
const source = readFileSync(file, 'utf8');
const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
const names = ['consumeLaunchRequest', 'humanRisk', 'render', 'withBusy', 'bindActions', 'humanStatus', 'statusTone',
  'showCreatedTask', 'scheduledTaskStatus', 'hasPartialResult', 'friendlyError', 'inferWorkflow', 'refersToCurrentPage', 'inferAutomationSchedule', 'isDownloadedFileReviewGoal', 'reviewCurrentDownload'];
const selected = tree.statements.filter(n => ts.isFunctionDeclaration(n) && names.includes(n.name?.text));
assert.equal(selected.length, names.length);
const compiled = ts.transpileModule(selected.map(n => n.getText(tree)).join('\n'),
  {compilerOptions: {target: ts.ScriptTarget.ES2022}}).outputText;
const elements = new Map();
const element = id => {
  if (!elements.has(id)) elements.set(id, {value: '总结新页面', dataset: {}, textContent: '',
    events: {}, querySelectorAll() {return [];}, querySelector() {return null;}, scrollIntoView() {}, after() {}, addEventListener(name, callback) {this.events[name] = callback;}});
  return elements.get(id);
};
let resolveCreate, rejectCreate, resolvePlan;
const context = vm.createContext({queueMicrotask: globalThis.queueMicrotask, reportSettingsDraft: () => {}, element, document: {querySelector: element, addEventListener() {}},
  packText: zh => zh, reviewing: false, settingsMode: false, activeView: 'task',
  updateResearchSelection() {}, requestAnimationFrame: callback => callback(),
  loadTimeData: {getString: key => key, getBoolean: () => false}, busy: false, snapshot: null, selectedWorkflow: null,
  goalUserEdited: true, creatingTask: false, creatingTaskPreviousId: '', selectedTaskId: null, taskCreationError: '', AgentMode: {kAct: 1}, Workflow: {kResearch: 1},
  proxy: {handler: {
    createTask: () => new Promise((resolve, reject) => {resolveCreate = resolve; rejectCreate = reject;}),
    requestPlan: () => new Promise(resolve => {resolvePlan = resolve;}),
  }},
});
for (const name of ['renderView','renderModel','renderTypeSafe','renderRoutingObservations','renderPlan','renderResult','renderTimeline','renderDownloadEvidence',
  'renderMonitors','renderCheckoutSummary','detectModels','selectDetectedModel',
  'syncDetectedModel','resetDetectedModels','saveModel','saveModelRouting','saveTypeSafe','addCurrentModelToPool']) context[name] = () => {};
vm.runInContext(compiled, context);
context.bindActions();
const a = {taskId: 'A', state: 'completed', resultOutcome: 'completed', mode: 'act',
  monitors: [], unfinishedItems: [], lastError: '', modelConfigured: true, agentEnabled: true,
  resultSummary: '旧任务结果', timeline: []};
const b = {...a, taskId: 'B', state: 'planning', resultOutcome: '', resultSummary: ''};
const observations = [];
const capture = (label, expected) => observations.push({label, expected,
  actual: {taskId: context.snapshot.taskId, status: element('status').textContent,
    error: element('error').textContent},
  passed: expected(context, element)});
// 报告只保留中文预期，不序列化断言函数。
context.render(a);
element('plan-button').events.click();
capture('新任务创建等待时清除旧完成状态', (c,e) => e('status').textContent === 'statusUnderstanding' && c.snapshot.resultSummary === '' && c.snapshot.timeline.length === 0);
resolveCreate({snapshot: b});
await new Promise(resolve => setImmediate(resolve));
assert.equal(typeof resolvePlan, 'function', '必须已进入真实规划调用');
capture('创建成功后立即显示新任务', c => c.snapshot.taskId === 'B' && c.snapshot.resultSummary === '');
// 快速模型的计划推送可能先于 requestPlan 的初始响应到达。
context.render({...b, state: 'awaiting_task_consent', plan: {steps: [{title: '读取标题'}]}});
resolvePlan({snapshot: b}); await flushEvents();
assert.equal(context.snapshot.state, 'awaiting_task_consent', '迟到的规划响应不能覆盖已生成的计划');
assert.equal(element('start-button').hidden, false);
assert.equal(element('start-button').disabled, false);
assert.equal(element('start-button').textContent, '确认执行 1 个步骤');
context.render(a);
capture('迟到旧任务快照不覆盖新任务', c => c.snapshot.taskId === 'B');
// 对照：已有任务暂停期间仍保留任务，不应由未来修复一律清空。
context.render({...b, state: 'running'});
let finishPause;
const pause = context.withBusy(() => new Promise(resolve => {finishPause = resolve;}));
capture('普通暂停操作保留当前任务', c => c.snapshot.taskId === 'B');
finishPause({snapshot: {...b, state: 'paused_by_user'}}); await pause;
let rejected = false;
const recordUnhandled = () => { rejected = true; };
process.once('unhandledRejection', recordUnhandled);
assert.equal(element('plan-button').events.click(), undefined, 'DOM 回调同步返回');
rejectCreate(new Error('synthetic-create-disconnect'));
await flushEvents();
process.removeListener('unhandledRejection', recordUnhandled);
capture('创建失败显示可读错误', (c,e) => e('error').textContent === 'planningGenericError');
const receipt = {observedAt: new Date().toISOString(), source: file,
  sourceSha256: createHash('sha256').update(source).digest('hex'),
  qualification: '真实产品按钮和渲染函数的DOM回归，非App实机验收',
  createFailurePromiseRejected: rejected,
  cases: observations.map(({expected: _expected, ...rest}) => rest)};

console.log(JSON.stringify(receipt,null,2));
assert.equal(receipt.cases.length, 5);
assert(receipt.cases.every(item => item.passed), '新旧任务、创建失败与普通操作回归必须全部通过');
assert.equal(rejected, false, '创建失败不应产生未处理的Promise拒绝');

// 全局监控变化不能被任务隔离丢弃，尤其是最后一条删除后变为空数组。
context.selectedTaskId = null;
context.render({...b, state: 'completed', resultSummary: '当前研究结果'});
let visibleMonitors = [];
context.renderMonitors = monitors => { visibleMonitors = monitors; };
for (const count of [3, 2, 1, 0]) {
  const monitors = Array.from({length: count}, (_, i) => ({
    taskId: `monitor-task-${i}`, monitorId: `monitor-${i}`, paused: true,
  }));
  context.render({...a, taskId: 'monitor-task', monitors});
  assert.equal(visibleMonitors.length, count, '列表更新不能因任务不同被丢弃');
  assert.equal(context.snapshot.monitors.length, count, '忙碌态重绘不能恢复旧列表');
  assert.equal(context.snapshot.taskId, 'B', '仍保持当前研究任务');
  assert.equal(context.snapshot.resultSummary, '当前研究结果', '旧结果不能串入');
}
console.log('PASS: 跨任务监控删除与当前结果隔离 4/4');

for (const button of ['plan-button', 'create-automation-button']) {
  for (const refused of [{...a, lastError: 'Task input is invalid'}, {...a},
      {...a, taskId: '', lastError: 'Task input is invalid'},
      {...b, lastError: 'Task scope could not be created'},
      {...a, modelConfigured: false, lastError: 'Configure a valid Agent model provider before planning'}]) {
    context.selectedTaskId = null;
    context.render(a);
    let planCalls = 0;
    context.proxy.handler.requestPlan = async () => {++planCalls; return {snapshot: b};};
    element(button).events.click();
    resolveCreate({snapshot: refused});
    await flushEvents();
    assert.equal(context.snapshot.taskId, '');
    assert.equal(element('status').textContent, 'statusFailed');
    assert.equal(element('status').dataset.tone, 'danger');
    assert.equal(context.snapshot.modelConfigured, refused.modelConfigured);
    assert.ok(element('error').textContent);
    assert.equal(planCalls, 0, '拒绝结果不能启动旧任务或错误新任务');
  }
}
console.log('PASS: 普通与自动化原生创建拒绝及配置刷新 10/10');

// 审批展示必须使用实际风险、完整地址和来源，不能回退成工具的静态R1。
context.selectedTaskId = null;
const transferTask = {...b, taskId: 'url-approval', state: 'awaiting_action_approval',
  pendingApproval: {toolName: 'page.navigate', origin: 'https://receiver.example',
    risk: 'R2 · approval required', actionId: 'url-call', actionFingerprint: 'exact-hash',
    argumentSummary: '{"url":"https://receiver.example/path?payload=synthetic"}',
    targetUrl: 'https://receiver.example/path?payload=synthetic#section',
    isDataTransfer: true, dataSourceOrigins: ['https://source.example'],
    requiresUserTakeover: false}};
context.render(transferTask);
assert.equal(element('approval-card').hidden, false);
assert.match(element('approval-detail').textContent, /riskLevel2/);
assert.match(element('approval-data-flow').textContent, /https:\/\/source.example/);
assert.equal(element('approval-target-url').textContent, transferTask.pendingApproval.targetUrl);
assert.equal(element('approval-target-url').hidden, false);
// 执行回执可能晚于单步审批。旧的执行状态不能让待批准的按钮消失。
// 原生快照仅返回最近 50 条。批准后的新回执即使长度相同也要正常渲染。
for (const count of [1, 49, 50, 51, 100]) {
  const task = {...transferTask, taskId: 'approval-' + count};
  context.selectedTaskId = null;
  const events = Array.from({length: count}, (_, i) =>
    ({title: 'running', timestamp: String(i + 1)}));
  const executing = {...task, state: 'running', pendingApproval: null,
    timeline: events.slice(-50)};
  events.push({title: 'awaiting_action_approval', timestamp: String(count + 1)});
  const awaiting = {...task, timeline: events.slice(-50)};
  context.render(executing);
  await context.withBusy(async () => {
    context.render(awaiting);
    return {snapshot: structuredClone(executing)};
  });
  assert.equal(context.snapshot.state, 'awaiting_action_approval', '审批前事件数 ' + count);
  assert.equal(element('approval-card').hidden, false);
  assert.equal(element('approve-button').disabled, false);
  events.push({title: 'running', timestamp: String(count + 2)});
  context.render({...executing, timeline: events.slice(-50)});
  assert.equal(element('approval-card').hidden, true);
  assert.equal(context.snapshot.state, 'running');
}
context.selectedTaskId = null;
context.render({...transferTask, pendingApproval: {...transferTask.pendingApproval,
  toolName: 'window.close', origin: '', isDataTransfer: false}});
assert.doesNotMatch(element('approval-detail').textContent, /·\s*·/);
context.render({...transferTask, pendingApproval: {...transferTask.pendingApproval,
  toolName: 'page.click', targetUrl: '', targetDescription: '执行操作 <示例>'}});
assert.equal(element('approval-target-url').textContent, '执行操作 <示例>');
assert.equal(element('approval-target-url').hidden, false);
context.render({...transferTask, pendingApproval: {...transferTask.pendingApproval,
  toolName: 'bookmark.apply', isDataTransfer: false, targetUrl: '', dataSourceOrigins: []}});
assert.equal(element('approval-data-flow').hidden, true);
assert.equal(element('approval-data-flow').textContent, '');
assert.equal(element('approval-target-url').textContent, '');
assert.equal(element('approval-target-url').hidden, true);
console.log('PASS: 出站审批显示实际风险、完整地址和来源；本地操作清除旧传输提示');

// 接管或结束后，即使快照残留旧批准也不能继续提供可操作入口。
for (const state of ['user_takeover', 'paused_by_user', 'recovering', 'cancelled', 'failed', 'completed']) {
  context.render({...transferTask, state});
  assert.equal(element('approval-card').hidden, true, `${state} 隐藏旧批准`);
  assert.equal(element('approve-button').disabled, true, `${state} 禁用旧批准`);
  assert.equal(element('approval-id').textContent, '');
}
// 真正的最终接管信息仍可查看，但不能由代理代为批准。
context.render({...transferTask, state: 'user_takeover', pendingApproval: {
  ...transferTask.pendingApproval, requiresUserTakeover: true}});
assert.equal(element('approval-card').hidden, false);
assert.equal(element('approve-button').hidden, true);
assert.equal(element('approve-button').disabled, true);
console.log('PASS: 接管与终态撤销旧批准入口，最终接管信息保留');

// 执行真实启动函数：返回/刷新复用已消费的地址，新原生请求仍可启动。
context.URL = URL;
let address = 'chrome-untrusted://aegis-agent/?view=task&autostart=1&goal=' + encodeURIComponent('只汇总收藏夹');
context.window = {location: {get href() {return address;}}, history: {
  state: {navigation: 7}, replaceState(state, unused, next) {
    assert.equal(state.navigation, 7); address = next;
  },
}};
assert.equal(context.consumeLaunchRequest().autoStart, true);
assert.equal(new URL(address).searchParams.has('goal'), false);
assert.equal(new URL(address).searchParams.get('view'), 'task');
for (const action of ['返回', '刷新', '进程恢复']) {
  assert.equal(context.consumeLaunchRequest().autoStart, false, action + '不能重放');
}
address += '&autostart=1&goal=another';
assert.equal(context.consumeLaunchRequest().autoStart, true, '新原生请求仍可启动');
address += '&autostart=1&goal=manual';
context.window.history.replaceState = () => {throw new Error('history unavailable');};
assert.equal(context.consumeLaunchRequest().autoStart, false, '消费失败必须手动启动');
assert.equal(context.consumeLaunchRequest().goal, 'manual');
console.log('PASS: 原生启动一次性消费、刷新返回恢复、新请求和消费失败');

// 收到计划只能更新界面。反复推送、禁用、旧按钮或连击不得代替一次有效授权。
{
  const plan = {...b, taskId: '用户复核', state: 'awaiting_task_consent',
    plan: {steps: [{title: '读取标题'}, {title: '整理摘要'}]}};
  const calls = [];
  context.proxy.handler.consentAndRun = async taskId => {
    calls.push(taskId);
    return {snapshot: {...plan, state: 'running'}};
  };
  context.creatingTask = false;
  context.selectedTaskId = null;
  context.busy = false;
  const start = element('start-button');
  context.render({...plan, agentEnabled: false});
  start.events.click();
  context.render(plan);
  context.render(plan);
  assert.equal(element('status').textContent, 'statusApproval');
  assert.equal(start.textContent, '确认执行 2 个步骤');
  assert.equal(start.hidden, false);
  assert.equal(start.disabled, false);
  start.dataset.task = '上一任务';
  start.events.click();
  assert.deepEqual(calls, []);
  context.render(plan);
  start.events.click();
  start.events.click();
  await flushEvents();
  assert.deepEqual(calls, [plan.taskId]);
  assert.equal(start.hidden, true);
  assert.equal(start.disabled, true);
  console.log('PASS: 展示计划后等待确认，旧任务、禁用与重复点击不授权');
}

// 先开设置页，再从侧栏发起任务。保存连接的回执会带回新的任务编号。
{
  context.settingsMode = true;
  context.selectedTaskId = null;
  context.render({...a, taskId: '', modelName: '旧模型'});
  context.render({...b, modelName: '新模型', modelConnectionRevision: '2'});
  assert.equal(context.snapshot.modelName, '新模型', '任务变化不能吞掉设置页的保存回执');
  assert.equal(context.snapshot.modelConnectionRevision, '2');
  context.render({...b, state: 'completed', modelName: '新模型', modelConnectionRevision: '2'});
  context.render({...b, modelName: '修改后的模型', modelConnectionRevision: '3'});
  assert.equal(context.snapshot.modelName, '修改后的模型');
  assert.equal(context.snapshot.modelConnectionRevision, '3');
  console.log('PASS: 独立设置页在助手任务切换后仍能回读新连接及其版本');
}
