import {initializeMobileAgentSettings} from './mobile_settings.js';
// Copyright 2026 GCSA

import '/strings.m.js';

import {loadTimeData} from '//resources/js/load_time_data.js';

import type {
  CheckoutSummary,
  ModelPoolEntry,
  MonitorSummary,
  PlanSummary,
  ResearchTab,
  SavedResearch,
  TaskSnapshot,
} from './aegis_agent.mojom-webui.js';
import {
  AgentMode,
  ModelSelectionMode,
  TypeSafeSettingsError,
  Workflow,
} from './aegis_agent.mojom-webui.js';
import {ReadingWorkspace} from './reading_workspace.js';
import {packText} from './language_packs.js';
import {BrowserProxy} from './browser_proxy.js';

let proxy: BrowserProxy;
let snapshot: TaskSnapshot|null = null;
let selectedWorkflow: Workflow|null = null;
let busy = false;
let creatingTask = false;
let creatingTaskPreviousId = '';
let selectedTaskId: string|null = null;
let taskCreationError = '';
let modelBusy = false;
let modelRoutingBusy = false;
let typesafeBusy = false;
let goalUserEdited = false;
let modelFormInitialized = false;
let lastRenderedModelForm = '';
let modelConnectionBaseline = '';
let editingPoolId = '';
let editingPoolRevision = -1;
let poolDraftDirty = false;
let typesafeEnabledDirty = false;
let autoRunTaskId = '';
let autoRunInFlight = false;
let activeView: 'task'|'automation'|'research'|'reading' = 'task';
let researchTabs: ResearchTab[] = [];
const selectedResearchTabs = new Set<number>();
const launchParameters = new URLSearchParams(window.location.search);
const settingsSection = launchParameters.get('settings') === 'experiments' ? 'experiments' :
    launchParameters.get('settings') === 'reading' ? 'reading' :
    launchParameters.get('settings') === '1' ? 'ai' : '';
const settingsMode = settingsSection !== '';
const launchRequest = settingsMode ? {goal: '', autoStart: false} : consumeLaunchRequest();
const launchGoal = launchRequest.goal;
const launchAutoStart = launchRequest.autoStart;

function consumeLaunchRequest(): {goal: string, autoStart: boolean} {
  const url = new URL(window.location.href);
  const goal = (url.searchParams.get('goal') || '').trim().slice(0, 4096);
  const autoStart = url.searchParams.get('autostart') === '1' && goal.length > 0;
  // 原生入口只提交一次请求。先消费历史记录中的参数，再开始异步规划，
  // 使返回、刷新和进程恢复都只能查看已有任务，不能重放启动动作。
  if (url.searchParams.has('autostart') || url.searchParams.has('goal')) {
    url.searchParams.delete('autostart');
    url.searchParams.delete('goal');
    try {
      window.history.replaceState(window.history.state, '', url.href);
    } catch {
      // 无法消费启动参数时仅填入目标，由用户手动开始。
      return {goal, autoStart: false};
    }
  }
  return {goal, autoStart};
}

function element<T extends HTMLElement>(id: string): T {
  const value = document.getElementById(id);
  if (!value) {
    throw new Error(`Missing element: ${id}`);
  }
  return value as T;
}

function text(id: string, key: string) {
  element(id).textContent = loadTimeData.getString(key);
}

function showStartupError() {
  document.body.classList.remove('initializing');
  element('startup-state').hidden = false;
  if (settingsMode && main) main.hidden = true;
  element('startup-status').textContent = packText('配置读取失败。请重试后再修改。', 'Settings could not be loaded. Retry before editing.', '設定讀取失敗。請重試後再修改。');
  element('startup-retry').hidden = false;
  element('status').textContent = loadTimeData.getString('statusFailed');
  element('status').dataset['tone'] = 'danger';
  const error = element('error');
  error.textContent = loadTimeData.getString('startupError');
  error.hidden = false;
  element<HTMLButtonElement>('plan-button').disabled = true;
  element<HTMLButtonElement>('automation-view-button').disabled = true;
}

function option(value: string, label: string): HTMLOptionElement {
  const result = document.createElement('option');
  result.value = value;
  result.textContent = label;
  return result;
}

function inferWorkflow(goal: string): Workflow {
  if (/书签|書籤|收藏夹|收藏|历史记录|歷史記錄|失效链接|失效連結|链接失效|連結失效|bookmark|favorite|history|dead\s*link/iu.test(goal)) {
    return Workflow.kBrowserSteward;
  }
  if (/下载|下載|安装包|安裝包|官方版本|download|installer|release/iu.test(goal)) {
    return Workflow.kSafeDownload;
  }
  if (/购买|購買|帮我买|幫我買|买下|買下|下单|下單|结账|結帳|付款|加入购物车|加入購物車|\bbuy\b|purchase|checkout|add\s+to\s+cart/iu
          .test(goal)) {
    return Workflow.kShopping;
  }
  return Workflow.kResearch;
}

function refersToCurrentPage(goal: string): boolean {
  return /这篇文章|這篇文章|this\s+article|当前页|当前页面|当前网页|目前頁|目前頁面|目前網頁|这个页面|这个网页|這個頁面|這個網頁|本页面|本网页|本頁面|本網頁|页面内容|网页内容|頁面內容|網頁內容|this\s+page|current\s+page|page\s+content/iu
      .test(goal);
}

function inferAutomationSchedule(goal: string): string|null {
  // 这里只引导用户确认，不据此创建监控或授予新的访问范围。
  if (/(?:不要|无需|無需|不必|别|別|停止|取消).{0,8}(?:监控|監控|定时|定時|检查|檢查)|(?:do not|don't|stop|cancel).{0,18}(?:monitor|check|watch|track)|仅一次|僅一次|只检查一次|只檢查一次|only once|one[- ]off/iu.test(goal) ||
      !/检查|檢查|监控|監控|跟踪|追蹤|通知|monitor|check|watch|track/iu.test(goal)) {
    return null;
  }
  if (!/每|定期|定时|定時|持续|持續|hourly|daily|weekly|every\s|periodically|regularly|continuously/iu.test(goal)) {
    return null;
  }
  const schedules: Array<[RegExp, string]> = [
    [/每(?:隔)?\s*15\s*分钟|每(?:隔)?\s*15\s*分鐘|every\s+15\s+minutes?/iu, '15'],
    [/每\s*小时|每\s*小時|每隔\s*小时|每隔\s*小時|每\s*1\s*小时|每\s*1\s*小時|每隔\s*1\s*小时|每隔\s*1\s*小時|每\s*一小时|每\s*一小時|每隔\s*一小时|每隔\s*一小時|hourly|every\s+hour\b|every\s+1\s+hour\b|every\s+one\s+hour\b/iu, '60'],
    [/每(?:隔)?\s*6\s*小时|每(?:隔)?\s*6\s*小時|every\s+6\s+hours?/iu, '360'],
    [/每天|每日|daily|every\s+day/iu, '1440'],
    [/每周|每週|weekly|every\s+week/iu, '10080'],
  ];
  return schedules.find(([pattern]) => pattern.test(goal))?.[1] ?? '';
}

function scheduledTaskStatus(next: TaskSnapshot): string {
  if (next.mode !== 'automate' ||
      !(next.state === 'completed' ||
        (next.state === 'running' && next.resultSummary))) {
    return '';
  }
  const monitors = next.monitors.filter(item => item.taskId === next.taskId);
  if (monitors.length === 0) {
    return '';
  }
  return monitors.every(item => item.paused) ? 'paused' : 'scheduled';
}

function hasPartialResult(next: TaskSnapshot): boolean {
  return next.resultOutcome === 'partial' || next.unfinishedItems.length > 0;
}

function statusTone(next: TaskSnapshot): string {
  if (next.state === 'failed') {
    return 'danger';
  }
  if (hasPartialResult(next) ||
      ['awaiting_action_approval', 'user_takeover', 'expired'].includes(next.state)) {
    return 'warning';
  }
  return next.state === 'completed' && next.resultOutcome === 'completed' ?
      'success' : 'neutral';
}

function humanStatus(next: TaskSnapshot): string {
  const scheduled = scheduledTaskStatus(next);
  if (scheduled) {
    return loadTimeData.getString(
        scheduled === 'paused' ? 'statusPaused' : 'statusScheduled');
  }
  const state = next.state || 'idle';
  if (state === 'idle' || state === 'draft') {
    return loadTimeData.getString('statusIdle');
  }
  if (state === 'planning' || state === 'awaiting_task_consent') {
    return loadTimeData.getString('statusPlanning');
  }
  if (['running', 'reflecting', 'verifying'].includes(state)) {
    return loadTimeData.getString('statusRunning');
  }
  if (state === 'paused_by_user') {
    return loadTimeData.getString('statusPaused');
  }
  if (state === 'recovering') {
    return loadTimeData.getString('statusRecovering');
  }
  if (state === 'cancelled' || state === 'expired') {
    return loadTimeData.getString(
        state === 'cancelled' ? 'statusCancelled' : 'statusExpired');
  }
  if (state === 'awaiting_action_approval') {
    return loadTimeData.getString('statusApproval');
  }
  if (state === 'user_takeover') {
    return loadTimeData.getString('statusTakeover');
  }
  if (state === 'completed') {
    return loadTimeData.getString(hasPartialResult(next) ? 'statusPartial' :
        next.resultOutcome === 'completed' ? 'statusCompleted' : 'statusEnded');
  }
  return loadTimeData.getString('statusFailed');
}

function renderView() {
  const taskView = element('task-view');
  const automationView = element('automation-view');
  const taskButton = element<HTMLButtonElement>('task-view-button');
  const automationButton =
      element<HTMLButtonElement>('automation-view-button');
  element('reading-view').hidden = activeView !== 'reading';
  element('reading-view-button').setAttribute('aria-selected', String(activeView === 'reading'));
  const taskSelected = activeView === 'task';
  taskView.hidden = !taskSelected;
  automationView.hidden = activeView !== 'automation';
  element('research-view').hidden = activeView !== 'research';
  element('research-view-button').setAttribute(
      'aria-selected', String(activeView === 'research'));
  taskButton.setAttribute(
      'aria-selected', String(taskSelected || activeView === 'automation'));
  automationButton.setAttribute(
      'aria-selected', String(activeView === 'automation'));
  taskButton.disabled = busy;
  automationButton.disabled = busy;
  element('target-card').hidden = !taskSelected;
}

function researchMessage(error: string): string {
  return loadTimeData.getString(error === 'capacity_reached' ||
      error === 'storage_write_failed_or_full' ? 'researchStorageFull' : 'researchStorageFailed');
}

function renderSavedResearch(records: SavedResearch[]) {
  const list = element('saved-research-list');
  list.replaceChildren();
  for (const record of records) {
    const details = document.createElement('details');
    details.className = 'saved-research';
    const title = document.createElement('summary');
    title.textContent = record.goal;
    const body = document.createElement('p');
    body.className = 'saved-research-summary';
    body.textContent = record.summary;
    const date = document.createElement('small');
    date.textContent = new Date(Number(record.createdMs)).toLocaleString();
    const notice = document.createElement('p');
    notice.textContent = record.outcome === 'partial' ?
        loadTimeData.getString('resultPartialHelp') : '';
    const unfinished = document.createElement('ul');
    for (const item of record.unfinished) {
      const row = document.createElement('li');
      row.textContent = item;
      unfinished.append(row);
    }
    details.append(title, date, body, notice, unfinished);
    for (const [index, source] of record.sources.entries()) {
      const section = document.createElement('div');
      section.className = 'saved-research-source';
      const heading = document.createElement('strong');
      heading.textContent = source.title || source.url;
      const url = document.createElement('small');
      url.textContent = source.url;
      const excerpt = document.createElement('blockquote');
      excerpt.textContent = source.excerpt;
      const status = document.createElement('p');
      status.setAttribute('role', 'status');
      if (!source.available) {
        status.textContent = loadTimeData.getString('researchSourceUnavailable');
      }
      const open = document.createElement('button');
      open.textContent = loadTimeData.getString('researchOpenSource');
      open.addEventListener('click', () => {
        void (async () => {
          try {
            const result = await proxy.handler.openResearchSource(record.id, index);
            status.textContent = loadTimeData.getString(result.ok ?
              'researchSourceOpened' : 'researchSourceUnavailable');
          } catch {
            status.textContent = loadTimeData.getString('researchSourceUnavailable');
          }
        })();
      });
      const check = document.createElement('button');
      check.textContent = loadTimeData.getString('researchCheckSource');
      check.disabled = !source.available;
      check.addEventListener('click', () => {
        void (async () => {
          check.disabled = true;
          status.textContent = loadTimeData.getString('researchChecking');
          try {
            const result = await proxy.handler.reviewResearchSource(record.id, index);
            const key = result.status === 'matched' ? 'researchSourceMatched' :
              result.status === 'changed' ? 'researchSourceChanged' :
                result.status === 'position_unavailable' ? 'researchPositionUnavailable' :
                  'researchSourceUnavailable';
            status.textContent = loadTimeData.getString(key);
          } catch {
            status.textContent = loadTimeData.getString('researchSourceUnavailable');
          } finally {
            check.disabled = !source.available;
          }
        })();
      });
      const monitor = document.createElement('button');
      monitor.textContent = loadTimeData.getString('researchMonitorSource');
      monitor.addEventListener('click', () => {
        element<HTMLTextAreaElement>('automation-goal').value =
            loadTimeData.getString('researchMonitorGoal').replace('$1', source.url);
        activeView = 'automation';
        renderView();
        if (snapshot) {
          render(snapshot);
        }
        element('automation-goal').focus();
      });
      section.append(heading, url, excerpt, open, check, monitor, status);
      details.append(section);
    }
    const remove = document.createElement('button');
    remove.textContent = loadTimeData.getString('researchDelete');
    remove.addEventListener('click', () => {
      void (async () => {
        remove.disabled = true;
        try {
          const result = await proxy.handler.deleteSavedResearch(record.id);
          if (result.error) {
            element('saved-research-status').textContent = researchMessage(result.error);
          } else {
            await refreshSavedResearch();
          }
        } catch {
          element('saved-research-status').textContent = researchMessage('failed');
        } finally {
          remove.disabled = false;
        }
      })();
    });
    details.append(remove);
    list.append(details);
  }
}

async function refreshSavedResearch() {
  const refresh = element<HTMLButtonElement>('saved-research-refresh');
  if (refresh.disabled) {
    return;
  }
  refresh.disabled = true;
  element('saved-research-list').replaceChildren();
  const status = element('saved-research-status');
  status.textContent = loadTimeData.getString('researchLoading');
  try {
    const result = await proxy.handler.listSavedResearch();
    status.textContent = result.error ? researchMessage(result.error) :
        loadTimeData.getString(result.sessionOnly ? 'researchSessionOnly' : 'researchEncrypted') +
        ` · ${result.records.length} / 20`;
    if (!result.error) {
      renderSavedResearch(result.records);
    }
  } catch {
    status.textContent = researchMessage('failed');
  } finally {
    refresh.disabled = false;
  }
}

function updateResearchSelection() {
  element('research-selection').textContent =
      `${selectedResearchTabs.size} / 10 · ` + loadTimeData.getString('researchSelectRange');
  element<HTMLButtonElement>('research-start').disabled = busy ||
      selectedResearchTabs.size < 3 || selectedResearchTabs.size > 10 ||
      !element<HTMLTextAreaElement>('research-goal').value.trim();
  element<HTMLButtonElement>('research-group').disabled =
      busy || selectedResearchTabs.size < 1 || selectedResearchTabs.size > 10;
}

async function refreshResearchTabs() {
  const error = element('research-error');
  error.hidden = true;
  researchTabs = [];
  selectedResearchTabs.clear();
  element('research-sources').replaceChildren();
  updateResearchSelection();
  try {
    const result = await proxy.handler.listResearchTabs();
    researchTabs = result.tabs;
    selectedResearchTabs.clear();
    const list = element('research-sources');
    list.replaceChildren();
    for (const tab of researchTabs) {
      const label = document.createElement('label');
      label.className = 'research-source';
      const check = document.createElement('input');
      check.type = 'checkbox';
      check.addEventListener('change', () => {
        if (check.checked) {
          selectedResearchTabs.add(tab.tabId);
        } else {
          selectedResearchTabs.delete(tab.tabId);
        }
        updateResearchSelection();
      });
      const description = document.createElement('span');
      const title = document.createElement('strong');
      title.textContent = tab.title || tab.url;
      const url = document.createElement('small');
      url.textContent = tab.url;
      description.append(title, url);
      label.append(check, description);
      list.append(label);
    }
    error.textContent = result.error;
    error.hidden = !result.error;
    updateResearchSelection();
  } catch {
    error.textContent = loadTimeData.getString('researchRefreshFailed');
    error.hidden = false;
  }
}

function addDefinition(
    list: HTMLElement, term: string, value: string, total = false) {
  const dt = document.createElement('dt');
  dt.textContent = term;
  const dd = document.createElement('dd');
  dd.textContent = value;
  if (total) {
    dd.dataset['total'] = 'true';
  }
  list.append(dt, dd);
}

function formatMinorUnits(value: string, currency: string): string {
  const parsed = Number.parseInt(value, 10);
  return Number.isSafeInteger(parsed) && parsed >= 0 ?
      `${currency} ${(parsed / 100).toFixed(2)}` :
      `${currency} ${value}`;
}

function renderCheckoutSummary(checkout: CheckoutSummary|null) {
  const list = element('checkout-summary');
  list.hidden = !checkout;
  list.replaceChildren();
  if (!checkout) {
    return;
  }
  const amount = (value: string) =>
      formatMinorUnits(value, checkout.currency);
  addDefinition(list, loadTimeData.getString('merchant'), checkout.merchant);
  addDefinition(list, loadTimeData.getString('product'), checkout.product);
  addDefinition(
      list, loadTimeData.getString('quantity'), String(checkout.quantity));
  addDefinition(
      list, loadTimeData.getString('unitPrice'),
      amount(checkout.unitPriceMinorUnits));
  addDefinition(
      list, loadTimeData.getString('shipping'),
      amount(checkout.shippingMinorUnits));
  addDefinition(
      list, loadTimeData.getString('tax'), amount(checkout.taxMinorUnits));
  addDefinition(
      list, loadTimeData.getString('discount'),
      amount(checkout.discountMinorUnits));
  addDefinition(
      list, loadTimeData.getString('total'),
      amount(checkout.totalMinorUnits), true);
  addDefinition(
      list, loadTimeData.getString('delivery'), checkout.deliverySummary);
  addDefinition(
      list, loadTimeData.getString('returns'), checkout.returnSummary);
  addDefinition(
      list, loadTimeData.getString('sources'),
      `${checkout.sourceNodeCount} nodes · ` +
          `${checkout.observationFingerprint.slice(0, 16)}…`);
}

// 风险等级来自浏览器；只翻译展示，不改变审批规则。
function humanRisk(value: string): string {
  const level = value.match(/^R([0-3])(?:\b|\s|$)/)?.[1];
  return level ? loadTimeData.getString('riskLevel' + level) : value;
}

function renderPlan(plan: PlanSummary|null, hasTask: boolean, state: string) {
  const card = element('plan-card');
  card.hidden = !hasTask;
  const risk = element('risk-badge');
  const details = element<HTMLDetailsElement>('plan-card')
      .querySelector<HTMLDetailsElement>('.task-details');
  if (!plan) {
    const planning = hasTask && state === 'planning';
    const failed = hasTask && state === 'failed';
    card.hidden = !planning && !failed;
    element('plan-summary').textContent =
        failed ? loadTimeData.getString('planFailed') :
        planning ? loadTimeData.getString('statusPlanning') : '';
    risk.hidden = true;
    element('scope-grid').replaceChildren();
    element('plan-steps').replaceChildren();
    if (details) {
      details.hidden = true;
    }
    return;
  }
  risk.hidden = false;
  risk.textContent = humanRisk(plan.maxRisk);
  element('plan-summary').textContent = plan.summary;
  if (details) {
    details.hidden = false;
  }
  const scope = element('scope-grid');
  scope.replaceChildren();
  addDefinition(
      scope, loadTimeData.getString('provider'),
      `${plan.provider} · ${plan.model} · ${plan.destination}`);
  addDefinition(scope, loadTimeData.getString('generationProfile'),
      `${plan.reasoningEffort || 'default'} · ${plan.maxOutputTokens || 'auto'}`);
  if (plan.fallbackModel) {
    addDefinition(
        scope, loadTimeData.getString('fallbackModel'),
        `${plan.fallbackProvider} · ${plan.fallbackModel} · ` +
            plan.fallbackDestination);
  }
  addDefinition(
      scope, loadTimeData.getString('typesafeObservation'),
      `${plan.typesafeOutcome || 'not_required'} · ` +
          `${plan.typesafeModel || '—'} · ${plan.typesafeLatencyMs} ms · ` +
          `${plan.typesafeInputTokens + plan.typesafeOutputTokens} tokens`);
  addDefinition(
      scope, loadTimeData.getString('modelUsage'),
      `${plan.fallbackUsed ? loadTimeData.getString('fallbackUsed') : ''}` +
          `${plan.fallbackUsed ? ' · ' : ''}` +
          `${Number(plan.modelInputTokens) + Number(plan.modelOutputTokens)} tokens · ` +
          `${plan.modelLatencyMs} ms`);
  addDefinition(
      scope, loadTimeData.getString('estimatedModelCost'),
      plan.estimatedModelCostMicrousd ?
      `${plan.estimatedModelCostMicrousd} µUSD · ` +
          loadTimeData.getString(plan.estimatedCostComplete ? 'costComplete' : 'costPartial') :
      loadTimeData.getString('runtimeCostUnknown'));
  addDefinition(scope, loadTimeData.getString('risk'), humanRisk(plan.maxRisk));
  addDefinition(
      scope, loadTimeData.getString('origins'), plan.origins.join(', '));
  addDefinition(
      scope, loadTimeData.getString('data'), plan.dataClasses.join(', '));
  addDefinition(
      scope, loadTimeData.getString('tools'), plan.tools.join(', '));
  addDefinition(
      scope, loadTimeData.getString('budget'),
      `${plan.maxToolCalls} tools · ${plan.maxModelCalls} model · ` +
          `${plan.maxNetworkRequests} network · ${plan.maxDuration}`);
  const steps = element('plan-steps');
  steps.replaceChildren();
  for (const step of plan.steps) {
    const li = document.createElement('li');
    li.textContent = step.title;
    const detail = document.createElement('small');
    detail.textContent = `${step.toolName} · ${humanRisk(step.risk)}`;
    li.append(detail);
    steps.append(li);
  }
}

function renderResult(next: TaskSnapshot) {
  const partial = hasPartialResult(next);
  const scheduled = scheduledTaskStatus(next);
  const summary = scheduled && !partial ?
      loadTimeData.getString(
          scheduled === 'paused' ? 'automationPausedHelp' :
                                   'automationScheduledHelp') :
      next.resultSummary;
  const card = element('result-card');
  card.hidden = !summary && !partial;
  card.dataset['outcome'] = partial ? 'partial' : next.resultOutcome;
  element('result-title').textContent = loadTimeData.getString(
      partial ? 'resultPartialTitle' : 'resultTitle');
  const note = element('result-partial-note');
  note.hidden = !partial;
  note.textContent = partial ? loadTimeData.getString('resultPartialHelp') : '';
  element('result-summary').textContent = summary;
  const save = element<HTMLButtonElement>('save-research');
  save.hidden = !next.researchSaveAvailable;
  save.disabled = busy;
  save.textContent = loadTimeData.getString(
      next.researchSessionOnly ? 'researchSaveSession' : 'researchSave');
  const renderItems = (groupId: string, listId: string, items: string[]) => {
    const group = element(groupId);
    const list = element(listId);
    group.hidden = items.length === 0;
    list.replaceChildren();
    for (const [index, item] of items.entries()) {
      const li = document.createElement('li');
      if (listId === 'result-sources') {
        const button = document.createElement('button');
        button.className = 'source-link';
        const title = next.resultSourceTitles?.at(index);
        button.textContent = title ? `${title} · ${item}` : item;
        button.addEventListener('click', () => {
          void proxy.handler.openVerifiedSource(next.taskId, index);
        });
        li.append(button);
      } else {
        li.textContent = item;
      }
      list.append(li);
    }
  };
  renderItems(
      'result-sources-group', 'result-sources', next.resultSources);
  renderItems('unfinished-group', 'unfinished-items', next.unfinishedItems);
  element('result-source-help').hidden = next.resultSources.length === 0;
}

function renderDownloadEvidence(next: TaskSnapshot) {
  const evidence = next.downloadEvidence || [];
  const goal = next.goal || '';
  const identityQuestion = /官方|official/i.test(goal) &&
      /是否|属于|屬於|证明.{0,8}官方|證明.{0,8}官方|is this|is it|verify.{0,16}official/i.test(goal) &&
      !evidence.some(field => field.name === 'download_id');
  // 身份问答保留来源证据，不把筛选器的占位地址显示为待下载文件。
  const fields = identityQuestion ?
      evidence.filter(field => field.name !== 'candidate_url') : evidence;
  const list = element('download-evidence');
  list.replaceChildren();
  const labels: {[key: string]: string} = {
    source_url: 'downloadEvidenceSource', candidate_url: 'downloadEvidenceCandidate',
    final_url: 'downloadEvidenceFinal', file_name: 'downloadEvidenceFile',
    received_bytes: 'downloadEvidenceReceived', total_bytes: 'downloadEvidenceTotal',
    sha256: 'downloadEvidenceHash', https: 'downloadEvidenceHttps',
    same_registrable_domain: 'downloadEvidenceSameSite', verified: 'downloadEvidenceVerified',
    safe_and_complete: 'downloadEvidenceComplete', wait_timed_out: 'downloadEvidenceTimeout',
    state: 'downloadEvidenceState', integrity: 'downloadEvidenceIntegrity',
    publisher: 'downloadEvidencePublisher', repository: 'downloadEvidenceRepository',
    version: 'downloadEvidenceVersion', signature: 'downloadEvidenceSignature',
  };
  const values: {[key: string]: string} = {
    yes: 'downloadEvidenceYes', no: 'downloadEvidenceNo', not_verified: 'downloadEvidenceUnknown',
    in_progress: 'downloadEvidenceProgress', complete: 'downloadEvidenceFinished',
    cancelled: 'downloadEvidenceCancelled', interrupted: 'downloadEvidenceInterrupted',
    match: 'downloadEvidenceMatch', not_matched: 'downloadEvidenceMismatch',
    not_provided: 'downloadEvidenceNoExpectedHash',
  };
  for (const field of fields) {
    const key = labels[field.name];
    if (!key) {
      continue;
    }
    const label = document.createElement('dt');
    label.textContent = loadTimeData.getString(key);
    const value = document.createElement('dd');
    const literal = ['source_url', 'candidate_url', 'final_url', 'file_name',
      'received_bytes', 'total_bytes', 'sha256'].includes(field.name);
    const valueKey = literal ? undefined : values[field.value];
    value.textContent = valueKey ? loadTimeData.getString(valueKey) : field.value;
    list.append(label, value);
  }
  element('download-evidence-card').hidden = list.childElementCount === 0;
  const review = element<HTMLButtonElement>('review-download');
  review.hidden = !fields.some(field => field.name === 'download_id');
  review.disabled = busy || next.state !== 'completed';
}

// 仅将已下载文件的状态问答送入原生回读；下载或安装命令仍走正常授权流程。
function isDownloadedFileReviewGoal(goal: string): boolean {
  const text = goal.trim().toLowerCase();
  const reference = /(?:刚|剛|已|这次|這次|刚才|剛才).{0,4}(?:下载|下載)|downloaded|this download/.test(text);
  const question = /核对|核對|检查|檢查|是否|有没有|有沒有|check|verify|is |has |was /.test(text);
  const state = /安装|安裝|摘要|哈希|完整|变更|變更|存在|install|hash|integrity|changed|exist/.test(text);
  // “不要安装”限定副作用，不是否定“核对”；明确否定核对时不劫持入口。
  if (/(?:不要|别|別|do not|don't)\s*(?:核对|核對|检查|檢查|check|verify)/.test(text)) {
    return false;
  }
  const permittedReview = text.replace(
      /(?:不要|别|別)\s*(?:执行|執行|运行|運行|安装|安裝|下载|下載)|(?:do not|don't)\s*(?:run|execute|install|download)/g, '');
  const command = /(?:重新|再|并|並|然后|然後)(?:下载|下載|安装|安裝)|(?:download|install) (?:it|this|the file)/.test(permittedReview);
  return reference && question && state && !command;
}

async function reviewCurrentDownload() {
  const card = element<HTMLDetailsElement>('download-evidence-card');
  card.hidden = false;
  card.open = true;
  if (!snapshot?.taskId || snapshot.state !== 'completed' ||
      !snapshot.downloadEvidence.some(field => field.name === 'download_id')) {
    element('download-evidence-card').hidden = false;
    element('download-review-status').textContent =
        loadTimeData.getString('downloadReviewUnassociated');
    return;
  }
  const taskId = snapshot.taskId;
  const button = element<HTMLButtonElement>('review-download');
  button.disabled = true;
  element('download-review-status').textContent =
      loadTimeData.getString('downloadReviewPending');
  try {
    const result = await proxy.handler.reviewDownload(taskId);
    if (snapshot?.taskId !== taskId) {
      return;
    }
    const keys: {[key: string]: string} = {
      match: 'downloadReviewMatch', changed: 'downloadReviewChanged',
      missing: 'downloadReviewMissing', too_large: 'downloadReviewTooLarge',
    };
    element('download-review-status').textContent =
        loadTimeData.getString(keys[result.status] || 'downloadReviewUnavailable') +
        (result.sha256 ? `\nSHA-256: ${result.sha256}` : '');
  } catch {
    if (snapshot?.taskId === taskId) {
      element('download-review-status').textContent =
          loadTimeData.getString('downloadReviewUnavailable');
    }
  } finally {
    if (snapshot?.taskId === taskId) {
      button.disabled = busy || snapshot.state !== 'completed';
    }
  }
}

function renderTimeline(next: TaskSnapshot) {
  const partial = hasPartialResult(next);
  const finished = next.resultOutcome === 'completed';
  const scheduled = scheduledTaskStatus(next);
  const monitoring = Boolean(scheduled);
  const events = next.timeline;
  element('empty-task').hidden = Boolean(events.length);
  element('empty-task').textContent = loadTimeData.getString(
      scheduled === 'paused' ? 'automationPausedHelp' :
      scheduled ? 'automationScheduledHelp' : 'noTask');
  const list = element('timeline');
  const signature = JSON.stringify([events, partial, finished, scheduled]);
  if (list.dataset['snapshot'] === signature) {
    return;
  }
  list.dataset['snapshot'] = signature;
  list.replaceChildren();
  const friendlyTimelineText = (value: string): string => {
    if (value.includes('原操作已失效')) {
      return loadTimeData.getString('pendingActionPageChanged');
    }
    if (value.startsWith(
            'execution model did not produce required tool ')) {
      const match = value.match(/required tool ([a-z0-9._-]+)/i);
      return loadTimeData.getString('timelineRequiredToolFailed')
          .replace('$1', match?.[1] || 'browser action');
    }
    const keyByValue: {[key: string]: string} = {
      'Actor execution service unavailable': 'timelineDetail1',
      'Actor execution service unavailable after recovery': 'timelineDetail2',
      'action result is uncertain; automatic replay refused': 'timelineDetail3',
      'browser action requires user control': 'timelineDetail4',
      'checkout document disappeared after revalidation': 'timelineDetail5',
      'checkout facts changed; old summary invalidated': 'timelineDetail6',
      'checkout facts could not be re-read before takeover': 'timelineDetail7',
      'checkout revalidation cursor could not be persisted': 'timelineDetail8',
      'checkout summary failed browser source validation': 'timelineDetail9',
      'execution cursor could not be persisted': 'timelineDetail10',
      'execution model budget exhausted': 'timelineDetail11',
      'execution model request could not be started': 'timelineDetail12',
      'failed action cursor could not be persisted': 'timelineDetail13',
      'final action completed under user control': 'timelineDetail14',
      'fresh browser observation was rejected': 'timelineDetail15',
      'fresh observation tab disappeared': 'timelineDetail16',
      'fresh recovery consent granted; observation required': 'timelineDetail17',
      'model requested an action after the plan ended': 'timelineDetail18',
      'no live scoped tab was available for a fresh observation': 'timelineDetail19',
      'overlapping model request rejected': 'timelineDetail20',
      'paused by user': 'timelineDetail21',
      'recovered task expired before consent': 'timelineDetail22',
      'resumed after fresh observation': 'timelineDetail23',
      'tool context changed before execution': 'timelineDetail24',
      'tool context could not be rebound': 'timelineDetail25',
      'unsupported execution model provider': 'timelineDetail26',
      'user interacted with a controlled tab': 'timelineDetail27',
      'user takeover ended; fresh consent required': 'timelineDetail28',
      'user takeover required': 'timelineDetail29',
      'verified action cursor could not be persisted': 'timelineDetail30',
      'browser verified all actions; model summary fallback used':
          'timelineVerifiedFallback',
      'reflecting': 'timelineVerifying',
      'awaiting_action_approval': 'statusApproval',
      'user_takeover': 'statusTakeover',
      'exact action approval required': 'timelineActionApprovalRequired',
      'exact action approval consumed': 'timelineActionApprovalConsumed',
      'cancelled by user': 'timelineCancelledByUser',
      'task cancelled by user': 'timelineCancelledByUser',
      'execution model failed twice': 'timelineExecutionModelFailed',
      'planning': 'timelinePlanning',
      'planning started': 'timelinePlanningDetail',
      'planning repair': 'timelinePlanningRepair',
      'browser requested one bounded plan format repair':
          'timelinePlanningRepairDetail',
      'planning recovery': 'timelinePlanningRecovery',
      ['model plan format failed twice; browser kept only approved ' +
       'read-only steps']:
          'timelinePlanningRecoveryDetail',
      'awaiting_task_consent': 'timelineReady',
      'plan validated': 'timelineReadyDetail',
      'running': 'timelineRunning',
      'task consent granted': 'timelineRunningDetail',
      'verifying': 'timelineVerifying',
      'all planned actions have browser results': 'timelineVerifyingDetail',
      'completed': partial ? 'statusPartial' :
          monitoring ? 'timelineMonitorReady' :
                       finished ? 'timelineCompleted' : 'statusEnded',
      'browser verification passed': partial ? 'timelinePartialDetail' :
          monitoring ? 'timelineMonitorReadyDetail' :
                       finished ? 'timelineCompletedDetail' : 'timelineEndedDetail',
      'failed': 'timelineFailed',
      'recovering': 'statusRecovering',
      'browser restarted; external actions were not replayed':
          'timelineRestartedDetail',
      'paused_by_user': 'statusPaused',
      'cancelled': 'statusCancelled',
      'expired': 'statusExpired',
      'execution schema failed twice': 'timelineExecutionFormatFailed',
      'browser action failed after bounded retries':
          'timelineBrowserActionFailed',
      'browser rejected the action; bounded retry requested':
          'timelineBrowserActionRetry',
      'browser verified the retried action':
          'timelineBrowserActionRetrySucceeded',
      'completion evidence was rejected':
          'timelineCompletionEvidenceRejected',
      'planning stopped safely; edit the goal and retry':
          'timelineFailedDetail',
    };
    const key = keyByValue[value];
    return key ? loadTimeData.getString(key) : value;
  };
  for (const event of events) {
    const li = document.createElement('li');
    li.textContent = friendlyTimelineText(event.title);
    const detail = document.createElement('small');
    const timestamp = Number(event.timestamp);
    const when = Number.isFinite(timestamp) ?
        new Date(timestamp).toLocaleTimeString() :
        '';
    detail.textContent =
        `${friendlyTimelineText(event.detail)}${when ? ` · ${when}` : ''}`;
    li.append(detail);
    list.append(li);
  }
}

function renderMonitors(monitors: MonitorSummary[]) {
  const list = element('monitors');
  list.replaceChildren();
  element('empty-automations').hidden = monitors.length !== 0;
  element('automation-count').textContent = String(monitors.length);
  const kindLabels: {[key: string]: string} = {
    'price': loadTimeData.getString('automationPrice'),
    'inventory': loadTimeData.getString('automationInventory'),
    'page_change': loadTimeData.getString('automationPageChange'),
    'url_status': loadTimeData.getString('automationUrlStatus'),
  };
  for (const monitor of monitors) {
    const li = document.createElement('li');
    const title = document.createElement('strong');
    title.textContent = `${kindLabels[monitor.kind] || monitor.kind} · ${
        monitor.paused ? loadTimeData.getString('automationPaused') :
                         monitor.interval}`;
    const origin = document.createElement('small');
    origin.textContent = monitor.origin;
    const retention = document.createElement('small');
    retention.hidden = !monitor.sessionOnly;
    retention.textContent = `${
        loadTimeData.getString('automationSessionOnly')} · ${
        loadTimeData.getString('automationSessionOnlyHelp')}`;
    const nextRun = document.createElement('small');
    const timestamp = Number(monitor.nextRun);
    const when = Number.isFinite(timestamp) ?
        new Date(timestamp).toLocaleString() :
        '';
    nextRun.textContent = monitor.paused ?
        loadTimeData.getString('automationPausedHelp') :
        loadTimeData.getString('automationNextRun').replace('$1', when);
    const failures = document.createElement('small');
    failures.hidden = monitor.failures === 0;
    failures.textContent = loadTimeData.getString('automationFailures')
        .replace('$1', String(monitor.failures));
    const outcome = document.createElement('small');
    outcome.className = 'monitor-outcome';
    outcome.hidden = monitor.lastCheckStatus === 0;
    const status = monitor.lastCheckStatus >= 1 && monitor.lastCheckStatus <= 14 ?
        monitor.lastCheckStatus : 11;
    outcome.textContent = loadTimeData.getString(`automationCheckStatus${status}`);
    if (monitor.lastHttpStatus >= 100 && monitor.lastHttpStatus <= 599) {
      outcome.textContent += ` · HTTP ${monitor.lastHttpStatus}`;
    }
    const summary = document.createElement('p');
    summary.className = 'monitor-change-summary';
    summary.hidden = !monitor.changeSummary;
    summary.textContent = monitor.changeSummary ?
        `${loadTimeData.getString('automationChangeSummary')}：${monitor.changeSummary}` : '';
    if (monitor.changeSummary && monitor.changeSummaryPartial) {
      summary.textContent += `\n${loadTimeData.getString('automationChangeSummaryPartial')}`;
    }
    const actions = document.createElement('div');
    actions.className = 'monitor-actions';
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.dataset['monitorAction'] = 'toggle';
    toggle.textContent = loadTimeData.getString(
        monitor.paused ? 'resumeMonitor' : 'pauseMonitor');
    toggle.disabled = busy;
    const actionStatus = document.createElement('p');
    const statusId = `monitor-action-${monitor.taskId}-${monitor.monitorId}`;
    actionStatus.id = statusId;
    actionStatus.setAttribute('role', 'status');
    const runMonitorAction = (action: () => Promise<{snapshot: TaskSnapshot}>) => {
      actionStatus.textContent = '';
      void withBusy(action).catch(() => {
        // withBusy 会重绘列表，失败提示必须写入当前可见的状态节点。
        const currentStatus = document.getElementById(statusId);
        if (currentStatus) {
          currentStatus.textContent = loadTimeData.getString('planningGenericError');
        }
      });
    };
    toggle.addEventListener('click', () => {
      runMonitorAction(() => proxy.handler.setMonitorPaused(
          monitor.taskId, monitor.monitorId, !monitor.paused));
    });
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.dataset['monitorAction'] = 'delete';
    remove.textContent = loadTimeData.getString('deleteMonitor');
    remove.disabled = busy;
    remove.addEventListener('click', () => {
      runMonitorAction(() =>
          proxy.handler.deleteMonitor(monitor.taskId, monitor.monitorId));
    });
    const check = document.createElement('button');
    check.type = 'button';
    check.dataset['monitorAction'] = 'check';
    check.textContent = loadTimeData.getString('checkMonitorNow');
    check.disabled = busy || monitor.paused;
    check.addEventListener('click', () => {
      runMonitorAction(() =>
          proxy.handler.checkMonitorNow(monitor.taskId, monitor.monitorId));
    });
    actions.append(check, toggle, remove, actionStatus);
    li.append(title, origin, retention, nextRun, outcome, summary, failures, actions);
    list.append(li);
  }
}

function renderModelPoolDraft(next: TaskSnapshot) {
  const values = {
    'pool-provider': 'openai', 'pool-base-url': 'http://127.0.0.1:8000/v1', 'pool-name': '',
    'model-quality-score': '50', 'model-latency-score': '50', 'model-cost': '',
    'model-efforts': '', 'model-profile-default': '', 'model-profile-basic': '',
    'model-profile-strong': '', 'model-input-price': '', 'model-cache-price': '',
    'model-output-price': '',
  };
  const checks: Record<string, boolean> = {
    'model-supports-tools': true, 'model-supports-long-context': true,
    'model-supports-strong-reasoning': true,
  };
  if (poolDraftDirty) return;
  const entry = next.modelPool.find(candidate => candidate.id === editingPoolId);
  editingPoolRevision = next.modelCatalogRevision;
  if (entry) {
    const profile = (value: {effort: string, maxOutputTokens: number}) =>
        value.maxOutputTokens ? `${value.effort}:${value.maxOutputTokens}` : '';
    Object.assign(values, {
      'pool-provider': entry.provider, 'pool-base-url': entry.baseUrl, 'pool-name': entry.model,
      'model-quality-score': String(entry.qualityScore),
      'model-latency-score': String(entry.latencyScore),
      'model-cost': entry.costMicrousdPerMillionTokens,
      'model-efforts': entry.supportedEfforts.join(','),
      'model-profile-default': profile(entry.defaultProfile),
      'model-profile-basic': profile(entry.basicProfile),
      'model-profile-strong': profile(entry.strongProfile),
      'model-input-price': entry.inputPrice,
      'model-cache-price': entry.cachedInputPrice,
      'model-output-price': entry.outputPrice,
    });
    Object.assign(checks, {
      'model-supports-tools': entry.supportsToolCalls,
      'model-supports-long-context': entry.supportsLongContext,
      'model-supports-strong-reasoning': entry.supportsStrongReasoning,
    });
  }
  for (const [id, value] of Object.entries(values)) element<HTMLInputElement>(id).value = value;
  for (const [id, value] of Object.entries(checks)) element<HTMLInputElement>(id).checked = value;
  for (const key of ['default', 'basic', 'strong'] as const) {
    const profileValue = values[`model-profile-${key}`];
    const [effort = '', tokens = ''] = profileValue.split(':');
    element<HTMLSelectElement>('model-profile-' + key + '-effort').value = effort;
    element<HTMLInputElement>('model-profile-' + key + '-tokens').value = tokens;
  }
}

function renderModel(next: TaskSnapshot) {
  const details = element<HTMLDetailsElement>('model-details');
  const provider = element<HTMLSelectElement>('model-provider');
  const baseUrl = element<HTMLInputElement>('model-base-url');
  const model = element<HTMLInputElement>('model-name');
  const currentForm = JSON.stringify([provider.value, baseUrl.value, model.value]);
  const untouched = currentForm === lastRenderedModelForm &&
      !element<HTMLInputElement>('model-api-key').value;
  // 同步另一处表单保存的共用连接，同时保留用户尚未保存的草稿。
  if (!modelFormInitialized || untouched) {
    provider.value = next.modelConfigured ? next.modelProvider : 'openai';
    baseUrl.value = next.modelConfigured ?
        next.modelBaseUrl :
        'http://127.0.0.1:8000/v1';
    model.value = next.modelConfigured ? next.modelName : '';
    const updatedForm = JSON.stringify([provider.value, baseUrl.value, model.value]);
    if (modelFormInitialized && updatedForm !== lastRenderedModelForm) {
      resetDetectedModels();
    }
    lastRenderedModelForm = updatedForm;
    modelFormInitialized = true;
    modelConnectionBaseline = JSON.stringify([next.modelProvider, next.modelBaseUrl, next.modelName, next.modelConnectionRevision]);
  }
  if (!next.modelConfigured) {
    details.open = true;
  }
  element('aegis-settings-link').textContent = loadTimeData.getString(
      next.modelConfigured ? 'aegisSettingsTitle' : 'aegisSettingsConnectModel');
  element('model-state').textContent = next.modelConfigured ?
      `${loadTimeData.getString('modelReady')} · ${next.modelName}` :
      loadTimeData.getString('modelMissing');
  provider.disabled = modelBusy;
  baseUrl.disabled = modelBusy;
  model.disabled = modelBusy;
  element<HTMLSelectElement>('model-options').disabled = modelBusy;
  element<HTMLInputElement>('model-api-key').disabled = modelBusy;
  element<HTMLButtonElement>('detect-models-button').disabled = modelBusy;
  element<HTMLButtonElement>('save-model-button').disabled = modelBusy;
  element<HTMLButtonElement>('cancel-model-button').disabled = modelBusy;
  element<HTMLButtonElement>('clear-model-key-button').disabled = modelBusy || !next.modelKeyConfigured;
  renderModelKeyState();
  renderModelPoolDraft(next);
  const routingMode = element<HTMLSelectElement>('model-routing-mode');
  routingMode.value = String(next.modelSelectionMode);
  routingMode.disabled = modelRoutingBusy;
  element<HTMLButtonElement>('add-model-pool-button').disabled =
      modelRoutingBusy;
  element<HTMLButtonElement>('add-model-pool-button').textContent = editingPoolId ? packText('保存该模型修改', 'Save model changes', '儲存此模型修改') : packText('添加模型', 'Add model', '新增模型');
  for (const input of element('model-advanced').querySelectorAll<HTMLInputElement|HTMLSelectElement|HTMLButtonElement>('input, select, button')) input.disabled = modelRoutingBusy;
  const candidates = next.modelPool.filter(entry => entry.enabled && entry.supportsToolCalls && (next.modelSelectionMode !== ModelSelectionMode.kLocalOnly || /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])([:/]|$)/i.test(entry.baseUrl)));
  element('model-candidates-status').textContent = next.modelSelectionMode === ModelSelectionMode.kFixed ? packText('使用上方保存的默认连接。', 'Uses the default connection saved above.', '使用上方儲存的預設連線。') : candidates.length ? packText('可用候选：', 'Available candidates: ', '可用候選：') + candidates.length : packText('没有可用候选。请添加并启用支持工具调用的模型；仅本机模式还要求本机地址。', 'No eligible candidates. Add an enabled model with tool support; local-only mode also requires a local endpoint.', '沒有可用候選。請新增並啟用支援工具呼叫的模型；僅本機模式還要求本機位址。');
  const pool = element<HTMLUListElement>('model-pool');
  pool.replaceChildren();
  for (const entry of next.modelPool) {
    const item = document.createElement('li');
    const label = document.createElement('span');
    label.textContent = `${entry.provider} · ${entry.model}`;
    const detail = document.createElement('small');
    const cost = entry.costMicrousdPerMillionTokens ||
        loadTimeData.getString('modelCostUnknown');
    detail.textContent =
        packText('质量评分 ', 'Quality score ', '品質評分 ') + entry.qualityScore + ' · ' + packText('速度评分 ', 'Speed score ', '速度評分 ') + entry.latencyScore + ' · ' + cost + (entry.costMicrousdPerMillionTokens ? ' μUSD / 1M tokens' : '');
    item.classList.toggle('selected', entry.id === editingPoolId);
    const edit = document.createElement('button'); edit.type = 'button'; edit.textContent = packText('编辑', 'Edit', '編輯'); edit.disabled = modelRoutingBusy;
    edit.addEventListener('click', () => { beginPoolEdit(entry.id); });
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = loadTimeData.getString('removeModelPool');
    remove.disabled = modelRoutingBusy;
    remove.addEventListener('click', () => {
      if (!window.confirm(packText('移除模型 ', 'Remove model ', '移除模型 ') + entry.model + packText('？此操作只移出模型池；路由可能失去可用候选。', '? This removes the pool entry; routing may have no eligible candidates.', '？此操作僅移出模型池；路由可能失去可用候選。'))) return;
      void saveModelRouting(
        next.modelPool.filter(candidate => candidate.id !== entry.id));
    });
    const toggle = document.createElement('button'); toggle.type = 'button'; toggle.disabled = modelRoutingBusy;
    toggle.textContent = entry.enabled ? packText('停用', 'Disable', '停用') : packText('启用', 'Enable', '啟用');
    toggle.addEventListener('click', () => { void saveModelRouting(next.modelPool.map(candidate => candidate.id === entry.id ? {...candidate, enabled: !candidate.enabled} : candidate)); });
    const actions = document.createElement('div'); actions.className = 'model-pool-actions';
    actions.append(edit, toggle, remove);
    item.append(label, detail, actions);
    pool.append(item);
  }
}

function renderTypeSafe(next: TaskSnapshot) {
  const enabled = element<HTMLInputElement>('typesafe-enabled');
  if (!typesafeEnabledDirty) {
    enabled.checked = next.typesafeEnabled;
  }
  element('typesafe-state').textContent = next.typesafeEnabled ?
      loadTimeData.getString('typesafeEnabled') :
      next.typesafeKeyConfigured ?
      loadTimeData.getString('typesafeConfigured') :
      loadTimeData.getString('typesafeDisabled');
  enabled.disabled = typesafeBusy ||
      next.modelSelectionMode === ModelSelectionMode.kLocalOnly;
  element<HTMLInputElement>('typesafe-api-key').disabled = typesafeBusy;
  element<HTMLButtonElement>('save-typesafe-button').disabled = typesafeBusy;
  element<HTMLButtonElement>('clear-typesafe-key-button').disabled =
      typesafeBusy || !next.typesafeKeyConfigured;
}

function friendlyError(error: string, hasPlan: boolean): string {
  if (error.includes('browser goal needs an explicit target')) {
    return loadTimeData.getString('browserGoalClarification');
  }
  if (error.includes('原操作已失效')) {
    return loadTimeData.getString('pendingActionPageChanged');
  }
  if (error.includes('monitor immediate check unavailable')) {
    return loadTimeData.getString('checkMonitorNowUnavailable');
  }
  if (!error) {
    return '';
  }
  if (error.includes('Configure a valid Agent model')) {
    return loadTimeData.getString('modelMissing');
  }
  if (error.includes('invalid agent model configuration') ||
      error.includes('model configuration is invalid')) {
    return loadTimeData.getString('modelConfigurationError');
  }
  if (error.includes('related page could not be opened')) {
    return loadTimeData.getString('relatedPageOpenError');
  }
  if (error.includes('execution stopped because browser context changed')) {
    return loadTimeData.getString('pageContextUnavailableError');
  }
  if (error.includes('current public page is unavailable')) {
    return loadTimeData.getString('currentPageUnavailableError');
  }
  if (error.includes('Task input is invalid')) {
    return loadTimeData.getString('taskInputError');
  }
  if (error.includes('URL check requires 1 to 100 bookmark node ids') ||
      error.includes('network budget exhausted during URL check')) {
    return loadTimeData.getString('bookmarkUrlLimitError');
  }
  if (error.includes(
          'bookmark node is invalid, duplicated, or not HTTP')) {
    return loadTimeData.getString('bookmarkUrlSafetyError');
  }
  if (error.includes('scheduled automation plan') ||
      error.includes('monitor.create requires a scheduled automation')) {
    return loadTimeData.getString('automationPlanError');
  }
  if (error.includes('monitor schedule is invalid')) {
    return loadTimeData.getString('taskInputError');
  }
  if (error.includes('monitor target is unavailable') ||
      error.includes('monitor creation requires Automate mode')) {
    return loadTimeData.getString('automationTargetError');
  }
  if (error.includes('monitor could not be scheduled') ||
      error.includes('secure monitor target storage is unavailable')) {
    return loadTimeData.getString('automationRuntimeError');
  }
  if (error.includes('goal route') ||
      error.includes('browser goal') ||
      error.includes('goal is being understood') ||
      error.includes('selected a browser target')) {
    return loadTimeData.getString('goalRoutingError');
  }
  if (error.includes('browser-approved scope') ||
      error.includes('bind the plan to its approved scope')) {
    return loadTimeData.getString('planningScopeError');
  }
  if (error.includes('execution model did not produce required tool ')) {
    const match = error.match(/required tool ([a-z0-9._-]+)/i);
    if (match?.[1] === 'agent.complete') {
      return loadTimeData.getString('executionCompletionError');
    }
    return loadTimeData.getString('executionRequiredToolError')
        .replace('$1', match?.[1] || 'browser action');
  }
  if (hasPlan &&
      (error.includes('structured-tool contract') ||
       error.includes('tool argument') ||
       error.includes('execution schema') ||
       error.includes('model execution response') ||
       error.includes('browser-selected tool') ||
       error.includes('more than one tool call'))) {
    return loadTimeData.getString('executionFormatError');
  }
  if (error.includes('structured-tool contract') ||
      error.includes('native task plan') ||
      error.includes('tool argument') ||
      error.includes('task plan')) {
    return loadTimeData.getString('planningFormatError');
  }
  if (error.includes('execution schema') ||
      error.includes('model execution response') ||
      error.includes('browser-selected tool') ||
      error.includes('more than one tool call')) {
    return loadTimeData.getString('executionFormatError');
  }
  return loadTimeData.getString(
      hasPlan ? 'executionGenericError' : 'planningGenericError');
}

function friendlyModelError(error: string): string {
  if (error.includes('invalid') || error.includes('unsupported')) {
    return loadTimeData.getString('modelConfigurationError');
  }
  return loadTimeData.getString('modelConnectionError');
}

function maybeAutoRun(next: TaskSnapshot) {
  if (autoRunTaskId && next.taskId === autoRunTaskId &&
      next.state === 'awaiting_task_consent' && !autoRunInFlight) {
    autoRunInFlight = true;
    proxy.handler.consentAndRun(next.taskId)
        .then(({snapshot: updated}) => render(updated))
        .finally(() => {
          autoRunInFlight = false;
        });
  }
  if (next.taskId === autoRunTaskId &&
      ['completed', 'failed', 'cancelled', 'expired'].includes(next.state)) {
    autoRunTaskId = '';
  }
}

function renderRoutingObservations(next: TaskSnapshot) {
  const hasTask = Boolean(next.taskId);
  element('routing-observations-details').hidden = !hasTask;
  element<HTMLTextAreaElement>('routing-observations').value =
      hasTask ? next.routingObservationsJson || '{}' : '';
  const routes = next.goalRouteObservationsJson || '[]';
  const hasRoutes = routes !== '[]';
  element('goal-route-observations-details').hidden = !hasRoutes;
  element<HTMLTextAreaElement>('goal-route-observations').value =
      hasRoutes ? routes : '';
}

function reportSettingsDraft() {
  if (!settingsMode) return;
  const form = JSON.stringify([element<HTMLSelectElement>('model-provider').value, element<HTMLInputElement>('model-base-url').value, element<HTMLInputElement>('model-name').value]);
  const dirty = modelBusy || modelRoutingBusy || typesafeBusy || poolDraftDirty || (modelFormInitialized && form !== lastRenderedModelForm) || !!element<HTMLInputElement>('model-api-key').value || typesafeEnabledDirty || !!element<HTMLInputElement>('typesafe-api-key').value;
  parent.postMessage({type: 'aegis-settings-dirty', dirty}, 'chrome://settings');
}
function render(next: TaskSnapshot) {
  if (creatingTask) {
    // 新请求有自己的等待态；旧任务事件不能带回旧结果或时间线。
    next = {...next, taskId: '', state: '', plan: null, resultSummary: '',
      researchSaveAvailable: false, downloadEvidence: [],
      resultOutcome: '', resultSources: [], unfinishedItems: [], timeline: [],
      pendingApproval: null, undoAvailable: false, lastError: ''};
  } else if (selectedTaskId !== null && next.taskId !== selectedTaskId) {
    // 监控列表属于整个工作区；旧任务结果仍隔离，但删除旧监控也必须更新列表。
    renderMonitors(next.monitors);
    if (snapshot) {
      snapshot = {...snapshot, monitors: next.monitors};
    }
    return;
  } else {
    selectedTaskId = next.taskId;
    if (next.taskId && next.state !== 'planning') {
      taskCreationError = '';
    }
  }
  if (snapshot?.taskId !== next.taskId) {
    element('save-research-status').textContent = '';
    element('download-review-status').textContent = '';
  }
  snapshot = next;
  element('status').dataset['tone'] = taskCreationError && !next.taskId ?
      'danger' : statusTone(next);
  const statusText = taskCreationError && !next.taskId ?
      loadTimeData.getString('statusFailed') : busy && !next.taskId ?
      loadTimeData.getString('statusUnderstanding') :
      humanStatus(next);
  // 相同状态不重复修改 live region，也不抢正在编辑的焦点。
  if (element('status').textContent !== statusText) {
    element('status').textContent = statusText;
  }
  const goal = element<HTMLTextAreaElement>('goal');
  element('target-value').textContent =
      refersToCurrentPage(goal.value) && next.activeOrigin ?
      next.activeOrigin :
      loadTimeData.getString('noTarget');
  const invocation = element('invocation-context');
  invocation.hidden = !next.invocationContext;
  invocation.textContent = next.invocationContext;
  if (!next.taskId && next.suggestedGoal && !goalUserEdited) {
    goal.value = next.suggestedGoal;
  }

  const banner = element('disabled-banner');
  banner.hidden = next.agentEnabled;
  banner.textContent = loadTimeData.getString('disabled');

  goal.disabled = busy;
  const automationGoal = element<HTMLTextAreaElement>('automation-goal');
  automationGoal.disabled = busy;
  element<HTMLSelectElement>('automation-schedule').disabled = busy;
  element<HTMLButtonElement>('plan-button').disabled =
      busy || !next.modelConfigured || !goal.value.trim();
  element<HTMLButtonElement>('create-automation-button').disabled =
      busy || !next.modelConfigured || !automationGoal.value.trim() ||
      !element<HTMLSelectElement>('automation-schedule').value;
  element('automation-target').textContent = loadTimeData.getString(
      'automationTargetReview').replace('$1', next.activeOrigin ||
          loadTimeData.getString('noTarget'));
  renderView();
  renderModel(next);
  queueMicrotask(reportSettingsDraft);
  renderTypeSafe(next);
  renderPlan(next.plan || null, Boolean(next.taskId), next.state);
  renderRoutingObservations(next);
  renderResult(next);
  renderDownloadEvidence(next);
  renderTimeline(next);
  renderMonitors(next.monitors);
  const error = element('error');
  error.textContent = taskCreationError ||
      friendlyError(next.lastError, Boolean(next.plan));
  error.hidden = !error.textContent;
  const technicalErrorGroup = element('technical-error-group');
  element('technical-error-label').textContent =
      loadTimeData.getString('technicalErrorLabel');
  element('technical-error').textContent = next.lastError;
  technicalErrorGroup.hidden = !next.lastError || !next.plan;

  const approval = element('approval-card');
  const pendingApproval =
      next.state === 'awaiting_action_approval' ||
          (next.state === 'user_takeover' &&
           next.pendingApproval?.requiresUserTakeover) ?
      next.pendingApproval : null;
  approval.hidden = !pendingApproval;
  const approveButton = element<HTMLButtonElement>('approve-button');
  const takeoverNotice = element('takeover-notice');
  if (pendingApproval) {
    const takeover = pendingApproval.requiresUserTakeover;
    element('approval-title').textContent = loadTimeData.getString(
        takeover ? 'takeoverReady' : 'waitingApproval');
    element('approval-detail').textContent =
        `${pendingApproval.toolName} · ${pendingApproval.origin} · ` +
        humanRisk(pendingApproval.risk);
    const transfer = pendingApproval.isDataTransfer;
    element('approval-data-flow').hidden = !transfer;
    element('approval-data-flow').textContent = transfer ?
        loadTimeData.getString('dataTransferApproval') + ' ' +
        (pendingApproval.dataSourceOrigins || []).join(', ') : '';
    const target = pendingApproval.targetDescription ||
        pendingApproval.targetUrl || '';
    element('approval-target-url').hidden = !transfer || !target;
    element('approval-target-url').textContent = transfer ? target : '';
    element('approval-id').textContent = pendingApproval.actionId;
    element('approval-arguments').textContent =
        pendingApproval.argumentSummary;
    element('approval-fingerprint').textContent =
        pendingApproval.actionFingerprint;
    renderCheckoutSummary(pendingApproval.checkout || null);
    takeoverNotice.hidden = !takeover;
    takeoverNotice.textContent = takeover ?
        loadTimeData.getString('takeoverNotice') :
        '';
    approveButton.hidden = takeover;
  } else {
    renderCheckoutSummary(null);
    takeoverNotice.hidden = true;
    takeoverNotice.textContent = '';
    element('approval-id').textContent = '';
    element('approval-arguments').textContent = '';
    element('approval-fingerprint').textContent = '';
    approveButton.hidden = false;
  }

  const state = next.state;
  element<HTMLButtonElement>('start-button').disabled = true;
  element<HTMLButtonElement>('pause-button').disabled =
      busy || state !== 'running';
  element<HTMLButtonElement>('resume-button').disabled =
      busy || state !== 'paused_by_user';
  element<HTMLButtonElement>('takeover-button').disabled =
      busy || (state !== 'running' &&
               state !== 'awaiting_action_approval');
  element<HTMLButtonElement>('finish-takeover-button').disabled =
      busy || state !== 'user_takeover';
  approveButton.disabled =
      busy || !pendingApproval ||
      pendingApproval.requiresUserTakeover;
  element<HTMLButtonElement>('undo-button').disabled =
      busy || !next.undoAvailable;
  element<HTMLButtonElement>('stop-button').disabled =
      busy || !next.taskId ||
      ['completed', 'failed', 'cancelled', 'expired'].includes(state);
  document.querySelector<HTMLElement>('.controls')!.hidden =
      !next.taskId || Boolean(scheduledTaskStatus(next));
  document.querySelector<HTMLElement>('.activity-card')!.hidden = !next.taskId;
  maybeAutoRun(next);
}

function showCreatedTask(next: TaskSnapshot) {
  if (!next.taskId || next.taskId === creatingTaskPreviousId || next.lastError) {
    taskCreationError = friendlyError(next.lastError, false) ||
        loadTimeData.getString('planningGenericError');
    render(next);
    throw new Error('Task creation did not return a new task');
  }
  creatingTask = false;
  selectedTaskId = next.taskId;
  render(next);
}

async function withBusy(
    action: () => Promise<{snapshot: TaskSnapshot}>, createsTask = false) {
  if (busy) {
    return;
  }
  busy = true;
  if (createsTask) {
    creatingTaskPreviousId = snapshot?.taskId || '';
    creatingTask = true;
    selectedTaskId = '';
    autoRunTaskId = '';
    taskCreationError = '';
  }
  if (snapshot) {
    render(snapshot);
  }
  try {
    const response = await action();
    render(response.snapshot);
  } catch (error) {
    if (!createsTask) {
      throw error;
    }
    taskCreationError ||= loadTimeData.getString('planningGenericError');
  } finally {
    if (createsTask) {
      creatingTask = false;
      creatingTaskPreviousId = '';
    }
    busy = false;
    if (snapshot) {
      render(snapshot);
    }
  }
}

function initializeSettingsPresentation() {
  const desktop = !loadTimeData.getBoolean('isAndroid');
  document.body.classList.toggle('settings-only', settingsMode);
  document.body.dataset['settingsSection'] = settingsSection;
  document.body.classList.toggle('central-settings', desktop && !settingsMode);
  element('aegis-settings-link').textContent = loadTimeData.getString('aegisSettingsTitle');
  element('aegis-settings-link').hidden = !desktop || settingsMode;
  if (!settingsMode) return;
  document.addEventListener('input', () => { queueMicrotask(reportSettingsDraft); });
  document.addEventListener('change', () => { queueMicrotask(reportSettingsDraft); });
  document.addEventListener('click', () => { queueMicrotask(reportSettingsDraft); });
  // 隐藏的任务输入框不能抢走设置页焦点。
  element('goal').removeAttribute('autofocus');
  const sections = settingsSection === 'experiments' ? ['reading-research-settings'] :
      settingsSection === 'reading' ? ['reading-ai-settings'] : ['model-details', 'typesafe-details'];
  for (const id of sections) {
    element<HTMLDetailsElement>(id).open = true;
  }
}

/** 首次快照或错误提示完成后通知设置外壳，后续调整同一个嵌入区域的高度。 */
function observeSettingsHeight() {
  if (!settingsMode) return;
  const surface = main?.hidden ? element('startup-state') : main;
  if (!surface) return;
  const reportHeight = () => { parent.postMessage({type: 'aegis-settings-height',
    height: surface.getBoundingClientRect().height + 24}, 'chrome://settings'); };
  new ResizeObserver(reportHeight).observe(surface);
  reportHeight();
}

function initializeLabels() {
  const language = document.documentElement.lang;
  const traditional = /^zh-(?:TW|HK|Hant)/i.test(language);
  element('enhancement-link').hidden = loadTimeData.getBoolean('isAndroid');
  element('markdown-link').hidden = loadTimeData.getBoolean('isAndroid');
  element('enhancement-link').textContent = language.startsWith('zh') ? (traditional ? '網站增強與腳本' : '网站增强与脚本') : 'Website enhancements and scripts';
  element('markdown-link').textContent = language.startsWith('zh') ? (traditional ? 'Markdown 閱讀' : 'Markdown 阅读') : 'Markdown reader';
  element('platform-note').hidden = !loadTimeData.getBoolean('isAndroid');
  text('title', 'title');
  text('subtitle', 'subtitle');
  text('task-view-button', 'taskCenter');
  text('protection-view-button', 'protectionWorkspace');
  text('research-view-button', 'researchWorkspace');
  text('research-title', 'researchWorkspace');
  text('research-help', 'researchHelp');
  text('research-refresh', 'researchRefresh');
  text('research-goal-label', 'researchGoal');
  text('research-start', 'researchStart');
  text('research-group', 'researchGroup');
  text('saved-research-title', 'researchSavedTitle');
  text('saved-research-help', 'researchSavedHelp');
  text('saved-research-refresh', 'researchLoadSaved');
  element('saved-research-refresh').addEventListener('click', () => {
    void refreshSavedResearch();
  });
  element('save-research').addEventListener('click', () => {
    void (async () => {
      if (!snapshot?.researchSaveAvailable) {
        return;
      }
      const taskId = snapshot.taskId;
      const save = element<HTMLButtonElement>('save-research');
      save.disabled = true;
      try {
        const result = await proxy.handler.saveResearch(taskId);
        if (!result.error) {
          const response = await proxy.handler.getSnapshot();
          if (snapshot?.taskId === taskId) {
            render(response.snapshot);
          }
        }
        if (snapshot?.taskId !== taskId) {
          return;
        }
        element('save-research-status').textContent = result.error ?
          researchMessage(result.error) : loadTimeData.getString('researchSaved');
      } catch {
        element('save-research-status').textContent = researchMessage('failed');
      } finally {
        save.disabled = false;
      }
    })();
  });
  element<HTMLTextAreaElement>('research-goal').value =
      loadTimeData.getString('researchDefaultGoal');
  element('research-goal').addEventListener('input', updateResearchSelection);
  updateResearchSelection();
  text('automation-view-button', 'automationWorkspace');
  text('target-label', 'target');
  text('goal-label', 'goal');
  text('simple-help', 'simpleHelp');
  text('plan-button', 'plan');
  text('automation-title', 'automationTitle');
  text('automation-help', 'automationHelp');
  text('automation-goal-label', 'automationGoal');
  text('schedule-label', 'scheduleLabel');
  text('schedule-help', 'scheduleHelp');
  text('create-automation-button', 'createAutomation');
  text('automations-title', 'automationsTitle');
  text('empty-automations', 'emptyAutomations');
  text('scope-title', 'scope');
  text('details-label', 'details');
  text('result-title', 'resultTitle');
  text('result-sources-label', 'resultSources');
  text('download-evidence-title', 'downloadEvidenceTitle');
  text('download-evidence-help', 'downloadEvidenceHelp');
  text('review-download', 'reviewDownload');
  text('result-source-help', 'resultSourceHelp');
  text('unfinished-label', 'unfinishedItems');
  text('start-button', 'start');
  text('model-settings-label', 'modelSettings');
  text('model-hint', 'modelHint');
  text('provider-label', 'providerLabel');
  text('base-url-label', 'baseUrlLabel');
  text('model-name-label', 'modelNameLabel');
  text('api-key-label', 'apiKeyLabel');
  text('detect-models-button', 'detectModels');
  text('save-model-button', 'saveModel');
  element('save-model-button').textContent = packText('保存默认连接', 'Save default connection', '儲存預設連線');
  element('cancel-model-button').textContent = packText('取消修改', 'Cancel edits', '取消修改');
  element('clear-model-key-button').textContent = packText('清除已保存密钥', 'Clear saved key', '清除已儲存金鑰');
  element('cancel-model-pool-button').textContent = packText('取消本组修改', 'Cancel pool edits', '取消本組修改');
  element('new-model-pool-button').textContent = packText('添加模型', 'Add model', '新增模型');
  element('model-pool-title').textContent = packText('模型池与选择方式', 'Model pool and selection', '模型池與選擇方式');
  element('model-pool-help').textContent = packText('模型池独立保存，不改变上方默认连接。密钥按服务地址保存；请先为需要密钥的地址配置连接。', 'The pool saves separately and does not change the default connection. Keys belong to endpoints; configure credentials for an endpoint before using it in the pool.', '模型池獨立儲存，不改變上方預設連線。金鑰按服務位址儲存；請先為需要金鑰的位址設定連線。');
  element('pool-provider-label').textContent = packText('协议', 'Protocol', '協定');
  element('pool-base-label').textContent = packText('服务地址', 'Endpoint', '服務位址');
  element('pool-name-label').textContent = packText('模型 ID', 'Model ID', '模型 ID');
  element('pool-field-help').textContent = packText('质量与速度为自填的 0–100 分，越高越优先，不是实测结果。费用单位为每百万 token 的微美元（1 美元＝1,000,000 微美元）；留空表示未知。每档分别选择推理强度和最大输出 token 数，留空使用服务默认。', 'Quality and speed are user-assigned scores from 0 to 100; higher is preferred, not measured. Prices use micro-USD per million tokens (1 USD = 1,000,000 micro-USD); blank means unknown. Each profile selects reasoning effort and maximum output tokens; blank uses service defaults.', '品質與速度為自填的 0–100 分，越高越優先，並非實測結果。費用單位為每百萬 token 的微美元（1 美元＝1,000,000 微美元）；留空表示未知。每檔分別選擇推理強度及最大輸出 token 數，留空使用服務預設。');
  for (const key of ['default', 'basic', 'strong']) {
    const select = element<HTMLSelectElement>('model-profile-' + key + '-effort');
    const defaultOption = select.options.item(0);
    if (!defaultOption) throw Error('缺少默认模型强度选项：' + key);
    defaultOption.textContent = packText('服务默认强度', 'Service default effort', '服務預設強度');
    select.setAttribute('aria-label', packText('推理强度', 'Reasoning effort', '推理強度'));
    element('model-profile-' + key + '-tokens').setAttribute('aria-label', packText('最大输出 token 数', 'Maximum output tokens', '最大輸出 token 數'));
  }

  text('model-routing-mode-label', 'modelRoutingMode');
  element('model-quality-label').textContent = packText('质量评分（0–100，越高越优先）', 'Quality score (0–100; higher is preferred)', '品質評分（0–100，越高越優先）');
  element('model-latency-label').textContent = packText('速度评分（0–100，越高越优先）', 'Speed score (0–100; higher is preferred)', '速度評分（0–100，越高越優先）');
  element('model-pool-save-help').textContent = packText('新增或编辑只保存当前模型。评分初始值 50 是路由权重，不是评测结果。', 'Adding or editing saves only this model. The initial score of 50 is a routing weight, not a benchmark result.', '新增或編輯僅儲存目前模型。評分初始值 50 是路由權重，不是評測結果。');
  text('model-cost-label', 'modelCost');
  text('model-supports-tools-label', 'modelSupportsTools');
  text('model-supports-long-context-label', 'modelSupportsLongContext');
  text('model-supports-strong-reasoning-label',
      'modelSupportsStrongReasoning');
  text('add-model-pool-button', 'addModelPool');
  text('typesafe-settings-label', 'typesafeSettings');
  text('typesafe-disclosure', 'typesafeDisclosure');
  text('typesafe-enabled-label', 'typesafeEnable');
  text('typesafe-api-key-label', 'typesafeApiKeyLabel');
  text('clear-typesafe-key-button', 'typesafeClearKey');
  text('save-typesafe-button', 'typesafeSave');
  text('approval-title', 'waitingApproval');
  text('approval-arguments-label', 'exactArguments');
  text('approval-fingerprint-label', 'actionFingerprint');
  text('approve-button', 'approve');
  text('pause-button', 'pause');
  text('resume-button', 'resume');
  text('takeover-button', 'takeover');
  text('finish-takeover-button', 'finishTakeover');
  text('undo-button', 'undo');
  text('stop-button', 'stop');
  text('timeline-title', 'timeline');
  element<HTMLTextAreaElement>('goal').placeholder =
      loadTimeData.getString('goalPlaceholder');
  element<HTMLTextAreaElement>('automation-goal').placeholder =
      loadTimeData.getString('automationGoalPlaceholder');

  const goal = element<HTMLTextAreaElement>('goal');
  if (launchGoal) {
    goal.value = launchGoal;
    goalUserEdited = true;
  }
  if (launchParameters.get('view') === 'automation') {
    activeView = 'automation';
  }
  goal.addEventListener('input', () => {
    selectedWorkflow = null;
    goalUserEdited = true;
    if (snapshot) {
      render(snapshot);
    }
  });

  const quick = element('quick-actions');
  const presets: Array<[Workflow, string, string]> = [
    [Workflow.kResearch, 'quickSummary', 'quickSummaryGoal'],
    [Workflow.kResearch, 'quickResearch', 'quickResearchGoal'],
    [Workflow.kBrowserSteward, 'quickSteward', 'quickStewardGoal'],
    [Workflow.kBrowserSteward, 'quickUrlCheck', 'quickUrlCheckGoal'],
    [Workflow.kSafeDownload, 'quickDownload', 'quickDownloadGoal'],
    [Workflow.kResearch, 'quickGather', 'quickGatherGoal'],
  ];
  for (const [workflow, labelKey, goalKey] of presets) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = loadTimeData.getString(labelKey);
    button.addEventListener('click', () => {
      selectedWorkflow = workflow;
      goal.value = loadTimeData.getString(goalKey);
      goalUserEdited = true;
      if (snapshot) {
        render(snapshot);
      }
    });
    quick.append(button);
  }

  const automationGoal = element<HTMLTextAreaElement>('automation-goal');
  const automationPresets: Array<[string, string]> = [
    ['automationPrice', 'automationPriceGoal'],
    ['automationInventory', 'automationInventoryGoal'],
    ['automationPageChange', 'automationPageChangeGoal'],
    ['automationUrlStatus', 'automationUrlStatusGoal'],
  ];
  for (const [labelKey, goalKey] of automationPresets) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = loadTimeData.getString(labelKey);
    button.addEventListener('click', () => {
      automationGoal.value = loadTimeData.getString(goalKey);
      if (snapshot) {
        render(snapshot);
      }
    });
    element('automation-presets').append(button);
  }
  automationGoal.addEventListener('input', () => {
    if (snapshot) {
      render(snapshot);
    }
  });

  const schedule = element<HTMLSelectElement>('automation-schedule');
  schedule.append(
      option('', loadTimeData.getString('scheduleChoose')),
      option('15', loadTimeData.getString('schedule15Minutes')),
      option('60', loadTimeData.getString('scheduleHourly')),
      option('360', loadTimeData.getString('schedule6Hours')),
      option('1440', loadTimeData.getString('scheduleDaily')),
      option('10080', loadTimeData.getString('scheduleWeekly')));
  schedule.value = '60';
  schedule.addEventListener('change', () => {
    if (snapshot) {
      render(snapshot);
    }
  });

  element('task-view-button').addEventListener('click', () => {
    activeView = 'task';
    renderView();
  });
  element('automation-view-button').addEventListener('click', () => {
    activeView = 'automation';
    renderView();
  });
  renderView();
}

function resetDetectedModels() {
  element<HTMLSelectElement>('model-options').replaceChildren();
  element('model-options').hidden = true;
  element('model-options-label').hidden = true;
  element('model-feedback').textContent = '';
}

function selectDetectedModel() {
  const selected = element<HTMLSelectElement>('model-options').value;
  if (selected) {
    element<HTMLInputElement>('model-name').value = selected;
  }
}

function syncDetectedModel() {
  element<HTMLSelectElement>('model-options').value =
      element<HTMLInputElement>('model-name').value;
}

async function detectModels() {
  if (modelBusy) {
    return;
  }
  modelBusy = true;
  resetDetectedModels();
  if (snapshot) {
    render(snapshot);
  }
  try {
    const response = await proxy.handler.listModels(
        element<HTMLSelectElement>('model-provider').value,
        element<HTMLInputElement>('model-base-url').value.trim(),
        element<HTMLInputElement>('model-api-key').value.trim());
    if (!response.ok) {
      element('model-feedback').textContent =
          friendlyModelError(response.error);
      return;
    }
    // 侧栏中的 datalist 弹窗未能展开；独立选择框也不会按旧模型名过滤候选。
    const options = element<HTMLSelectElement>('model-options');
    if (response.models.length) options.append(option('', packText('请选择模型', 'Choose a model', '請選擇模型')));
    for (const name of response.models) {
      options.append(option(name, name));
    }
    const model = element<HTMLInputElement>('model-name');
    if (response.models.length && !model.value) {
      model.value = response.models[0]!;
    }
    syncDetectedModel();
    options.hidden = !response.models.length;
    const label = element('model-options-label');
    label.hidden = options.hidden;
    label.textContent = loadTimeData.getString('modelDetected');
    element('model-feedback').textContent =
        response.models.length ?
        `${loadTimeData.getString('modelDetected')} (${response.models.length}) · ${new Date().toLocaleTimeString()}` :
        `${loadTimeData.getString('detectModels')}: 0`;
  } catch {
    element('model-feedback').textContent =
        loadTimeData.getString('modelConnectionError');
  } finally {
    modelBusy = false;
    if (snapshot) {
      render(snapshot);
    }
  }
}

function showModelSaveError(error: string) {
  const key = error.includes('invalid') || error.includes('unsupported') ?
      'modelConfigurationError' :
      error.includes('credential') || error.includes('encrypt') ?
      'modelStorageError' : 'modelSaveError';
  element('model-feedback').textContent = loadTimeData.getString(key);
  element<HTMLDetailsElement>('model-details').open = true;
}

function renderModelKeyState() {
  if (!snapshot) return;
  const pending = !!element<HTMLInputElement>('model-api-key').value;
  const same = element<HTMLInputElement>('model-base-url').value.trim() === snapshot.modelBaseUrl && element<HTMLSelectElement>('model-provider').value === snapshot.modelProvider;
  element('model-key-state').textContent = pending ? packText('本次保存将替换此地址的密钥。', 'Saving will replace the key for this endpoint.', '本次儲存將取代此位址的金鑰。') : same && snapshot.modelKeyConfigured ? packText('此地址已保存密钥；留空会保留。', 'A key is saved for this endpoint; leave blank to keep it.', '此位址已儲存金鑰；留空會保留。') : packText('未确认此地址的密钥。留空不会将旧地址密钥发送到新地址。', 'No key is confirmed for this endpoint. A blank field will not transfer an old endpoint’s key.', '未確認此位址的金鑰。留空不會將舊位址金鑰傳送到新位址。');
}
function beginPoolEdit(id: string) {
  if (!snapshot || modelRoutingBusy) return;
  if (poolDraftDirty && !window.confirm(packText('放弃尚未保存的模型池修改？', 'Discard unsaved pool edits?', '放棄尚未儲存的模型池修改？'))) return;
  editingPoolId = id; poolDraftDirty = false;
  renderModelPoolDraft(snapshot); element<HTMLDetailsElement>('model-advanced').open = true;
  element('pool-name').focus();
}
async function saveModel(clearApiKey = false) {
  if (modelBusy || !snapshot) return;
  if (clearApiKey && !window.confirm(packText('清除已保存默认连接的密钥？依赖此地址的调用可能不可用。', 'Clear the saved default endpoint key? Calls using it may become unavailable.', '清除已儲存預設連線的金鑰？依賴此位址的呼叫可能無法使用。'))) return;
  const provider = clearApiKey ? snapshot.modelProvider : element<HTMLSelectElement>('model-provider').value;
  const base = clearApiKey ? snapshot.modelBaseUrl : element<HTMLInputElement>('model-base-url').value.trim();
  const model = clearApiKey ? snapshot.modelName : element<HTMLInputElement>('model-name').value.trim();
  if (!clearApiKey) {
    for (const id of ['model-base-url', 'model-name']) {
      const input = element<HTMLInputElement>(id); input.setCustomValidity('');
      if (!input.value.trim()) input.setCustomValidity(packText('请填写此字段。', 'Complete this field.', '請填寫此欄位。'));
      if (!input.reportValidity()) return;
    }
    try { const url = new URL(base); if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw Error(); }
    catch { const input = element<HTMLInputElement>('model-base-url'); input.setCustomValidity(packText('请输入不含账号密码的 HTTP 或 HTTPS 服务地址。', 'Enter an HTTP or HTTPS endpoint without credentials in the URL.', '請輸入不含帳號密碼的 HTTP 或 HTTPS 服務位址。')); input.reportValidity(); return; }
  }
  const key = clearApiKey ? '' : element<HTMLInputElement>('model-api-key').value.trim();
  modelBusy = true; element('model-feedback').textContent = packText('保存中…', 'Saving…', '儲存中…'); render(snapshot);
  try {
    const response = await proxy.handler.configureModel(provider, base, model, key, clearApiKey, modelConnectionBaseline);
    const saved = !response.snapshot.lastError;
    if (saved && !clearApiKey) modelFormInitialized = false;
    render(response.snapshot);
    if (saved) element('model-feedback').textContent = clearApiKey ? packText('已清除密钥。', 'Key cleared.', '已清除金鑰。') : packText('默认连接已保存，摘要与助手共用。', 'Default connection saved for summaries and the assistant.', '預設連線已儲存，摘要與助手共用。');
    else if (response.snapshot.lastError.includes('settings_changed')) element('model-feedback').textContent = packText('另一页面已修改连接。草稿仍保留；请取消草稿并读取最新配置后重试。', 'The connection changed in another page. Your draft is preserved; cancel it to load the latest settings and retry.', '另一頁面已修改連線。草稿仍保留；請取消草稿並讀取最新設定後重試。');
    else if (response.snapshot.lastError === 'model_settings_busy') element('model-feedback').textContent = packText('另一页面正在保存连接，请稍后重试。当前输入已保留。', 'Another page is saving the connection. Your input is preserved; retry shortly.', '另一頁面正在儲存連線，請稍後重試。目前輸入已保留。');
    else showModelSaveError(response.snapshot.lastError);
  } catch { showModelSaveError(''); }
  finally { element<HTMLInputElement>('model-api-key').value = ''; modelBusy = false; if (snapshot) render(snapshot); }
}

async function saveModelRouting(modelPool: ModelPoolEntry[], savedDraft = false) {
  if (modelRoutingBusy || !snapshot) {
    return;
  }
  // Capture the user's choice before render() reapplies the persisted
  // snapshot while the request is in flight.
  const mode = Number(element<HTMLSelectElement>('model-routing-mode').value) as
      ModelSelectionMode;
  modelRoutingBusy = true;
  element('model-routing-feedback').textContent = '';
  if (snapshot) {
    render(snapshot);
  }
  try {
    const response = await proxy.handler.configureModelRouting(mode, modelPool, savedDraft ? editingPoolRevision : snapshot.modelCatalogRevision);
    if (savedDraft && !response.snapshot.lastError) { poolDraftDirty = false; }
    render(response.snapshot);
    element('model-routing-feedback').textContent =
        response.snapshot.lastError.includes('settings_changed') ? packText('模型池已在另一页面更改。请取消当前草稿、重新读取后重试。', 'The pool changed elsewhere. Cancel this draft, reload, and retry.', '模型池已在另一頁面變更。請取消目前草稿、重新讀取後重試。') : response.snapshot.lastError ?
        loadTimeData.getString('modelRoutingError') :
        loadTimeData.getString('modelRoutingSaved');
  } catch {
    element('model-routing-feedback').textContent =
        loadTimeData.getString('modelRoutingError');
  } finally {
    modelRoutingBusy = false;
    if (snapshot) {
      render(snapshot);
    }
  }
}

function boundedScore(id: string): number {
  const value = Number(element<HTMLInputElement>(id).value);
  return Number.isInteger(value) ? Math.min(100, Math.max(0, value)) : 50;
}

function readGenerationProfile(id: string) {
  const value = element<HTMLInputElement>(id).value.trim();
  if (!value) {
    return {effort: '', maxOutputTokens: 0};
  }
  if (!/^(none|minimal|low|medium|high|xhigh)?:[0-9]+$/.test(value)) {
    return {effort: '', maxOutputTokens: -1};
  }
  const [effort, budget] = value.split(':');
  return {effort: effort || '', maxOutputTokens: Number(budget)};
}

function addCurrentModelToPool() {
  if (!snapshot || modelRoutingBusy) {
    return;
  }
  const provider = element<HTMLSelectElement>('pool-provider').value;
  const baseUrl = element<HTMLInputElement>('pool-base-url').value.trim();
  const model = element<HTMLInputElement>('pool-name').value.trim();
  if (!provider || !baseUrl || !model) {
    element('model-routing-feedback').textContent =
        loadTimeData.getString('modelRoutingError');
    return;
  }
  for (const input of element('model-advanced').querySelectorAll<HTMLInputElement>('input[type=number], input[type=url]')) { if (!input.reportValidity()) return; }
  for (const key of ['default', 'basic', 'strong']) {
    const effort = element<HTMLSelectElement>('model-profile-' + key + '-effort').value;
    const tokens = element<HTMLInputElement>('model-profile-' + key + '-tokens').value;
    element<HTMLInputElement>('model-profile-' + key).value = tokens ? effort + ':' + tokens : '';
  }
  const cost = element<HTMLInputElement>('model-cost').value.trim();
  const previous = snapshot.modelPool.find(
      entry => entry.id === editingPoolId || (entry.provider === provider && entry.baseUrl === baseUrl && entry.model === model));
  const entry: ModelPoolEntry = {
    id: previous?.id || `model-${Date.now()}`,
    provider,
    baseUrl,
    model,
    enabled: previous?.enabled ?? true,
    supportsToolCalls:
        element<HTMLInputElement>('model-supports-tools').checked,
    supportsLongContext:
        element<HTMLInputElement>('model-supports-long-context').checked,
    supportsStrongReasoning:
        element<HTMLInputElement>('model-supports-strong-reasoning').checked,
    qualityScore: boundedScore('model-quality-score'),
    latencyScore: boundedScore('model-latency-score'),
    costMicrousdPerMillionTokens: cost,
    priority: 0,
    supportedEfforts: element<HTMLInputElement>('model-efforts').value
                         .split(',').map(value => value.trim()).filter(Boolean),
    defaultProfile: readGenerationProfile('model-profile-default'),
    basicProfile: readGenerationProfile('model-profile-basic'),
    strongProfile: readGenerationProfile('model-profile-strong'),
    inputPrice: element<HTMLInputElement>('model-input-price').value.trim(),
    cachedInputPrice: element<HTMLInputElement>('model-cache-price').value.trim(),
    outputPrice: element<HTMLInputElement>('model-output-price').value.trim(),
  };
  const pool = snapshot.modelPool.filter(candidate => candidate.id !== entry.id);
  pool.push(entry);
  editingPoolId = entry.id;
  void saveModelRouting(pool, true);
}

async function saveTypeSafe(clearApiKey = false) {
  if (typesafeBusy) {
    return;
  }
  const requestedEnabled = clearApiKey ? false :
      element<HTMLInputElement>('typesafe-enabled').checked;
  typesafeBusy = true;
  element('typesafe-feedback').textContent = '';
  if (snapshot) {
    render(snapshot);
  }
  try {
    const response = await proxy.handler.configureTypeSafe(
        requestedEnabled,
        clearApiKey ? '' :
            element<HTMLInputElement>('typesafe-api-key').value.trim(),
        clearApiKey);
    const saved = !response.snapshot.lastError &&
        response.snapshot.typesafeEnabled === requestedEnabled &&
        (!clearApiKey || !response.snapshot.typesafeKeyConfigured);
    if (saved) {
      typesafeEnabledDirty = false;
    }
    render(response.snapshot);
    if (saved) {
      element('typesafe-feedback').textContent = loadTimeData.getString(
          clearApiKey ? 'typesafeCleared' : 'typesafeSaved');
    } else {
      element('typesafe-feedback').textContent = loadTimeData.getString(
          response.snapshot.typesafeSettingsError ===
                  TypeSafeSettingsError.kStorage ?
              'typesafeStorageError' :
              'typesafeSaveError');
      element<HTMLDetailsElement>('typesafe-details').open = true;
    }
  } catch {
    element('typesafe-feedback').textContent =
        loadTimeData.getString('typesafeSaveError');
    element<HTMLDetailsElement>('typesafe-details').open = true;
  } finally {
    element<HTMLInputElement>('typesafe-api-key').value = '';
    typesafeBusy = false;
    if (snapshot) {
      render(snapshot);
    }
  }
}

function bindActions() {
  element('protection-view-button').addEventListener('click', () => {
    void proxy.handler.showProtection();
  });
  element('research-view-button').addEventListener('click', () => {
    activeView = 'research';
    renderView();
    void refreshResearchTabs();
  });
  element('research-refresh').addEventListener('click', () => {
    void refreshResearchTabs();
  });
  element('research-start').addEventListener('click', () => {
    void withBusy(async () => {
      const goal = element<HTMLTextAreaElement>('research-goal').value.trim();
      const created = await proxy.handler.createResearchTask(
        goal, [...selectedResearchTabs]);
      activeView = 'task';
      showCreatedTask(created.snapshot);
      autoRunTaskId = created.snapshot.taskId;
      return created;
    }, true);
  });
  element('research-group').addEventListener('click', () => {
    void withBusy(async () => {
      const goal = loadTimeData.getStringF(
        'researchGroupGoal', String(selectedResearchTabs.size));
      const created = await proxy.handler.createTabGroupTask(
        goal, [...selectedResearchTabs]);
      activeView = 'task';
      showCreatedTask(created.snapshot);
      autoRunTaskId = created.snapshot.taskId;
      return created;
    }, true);
  });
  element('plan-button').addEventListener('click', () => {
    const goal = element<HTMLTextAreaElement>('goal').value.trim();
    if (isDownloadedFileReviewGoal(goal)) {
      void reviewCurrentDownload();
      return;
    }
    const schedule = inferAutomationSchedule(goal);
    if (schedule !== null) {
      element<HTMLTextAreaElement>('automation-goal').value = goal;
      element<HTMLSelectElement>('automation-schedule').value = schedule;
      activeView = 'automation';
      if (snapshot) {
        render(snapshot);
      }
      element<HTMLSelectElement>('automation-schedule').focus();
      return;
    }
    void withBusy(async () => {
      const workflow = selectedWorkflow ?? inferWorkflow(goal);
      const created = await proxy.handler.createTask(
        goal, AgentMode.kAct, workflow, [], 0);
      showCreatedTask(created.snapshot);
      if (!created.snapshot.taskId) {
        return created;
      }
      autoRunTaskId = created.snapshot.taskId;
      return proxy.handler.requestPlan(created.snapshot.taskId);
    }, true);
  });
  element('review-download').addEventListener('click', () => {
    void reviewCurrentDownload();
  });
  element('create-automation-button').addEventListener(
    'click', () => {
      void withBusy(async () => {
        const goal =
          element<HTMLTextAreaElement>('automation-goal').value.trim();
        const interval =
          Number(element<HTMLSelectElement>('automation-schedule').value);
        // 自动化从读取目标开始；禁止下载、购物等语句不能选择一次性操作模板。
        // 缺少明确来源时仍由模型理解目标，最终权限由原生自动化范围约束。
        const created = await proxy.handler.createTask(
          goal, AgentMode.kAutomate, Workflow.kResearch, [], interval);
        showCreatedTask(created.snapshot);
        if (!created.snapshot.taskId) {
          return created;
        }
        autoRunTaskId = created.snapshot.taskId;
        return proxy.handler.requestPlan(created.snapshot.taskId);
      }, true);
    });
  element('detect-models-button').addEventListener('click', detectModels);
  element('model-options').addEventListener('change', selectDetectedModel);
  element('model-name').addEventListener('input', syncDetectedModel);
  element('model-base-url').addEventListener('input', resetDetectedModels);
  element('model-api-key').addEventListener('input', resetDetectedModels);
  element('save-model-button').addEventListener('click', () => { void saveModel(); });
  element('clear-model-key-button').addEventListener('click', () => { void saveModel(true); });
  element('cancel-model-button').addEventListener('click', () => {
    if (!snapshot || modelBusy) return; modelFormInitialized = false; element<HTMLInputElement>('model-api-key').value = ''; renderModel(snapshot);
    element('model-feedback').textContent = packText('已恢复当前保存的连接。', 'Restored the saved connection.', '已還原目前儲存的連線。');
  });
  element('new-model-pool-button').addEventListener('click', () => { beginPoolEdit(''); });
  element('cancel-model-pool-button').addEventListener('click', () => { poolDraftDirty = false; if (snapshot) renderModelPoolDraft(snapshot); });
  element('model-advanced').addEventListener('input', () => { poolDraftDirty = true; });
  for (const id of ['model-base-url', 'model-name', 'model-api-key']) element(id).addEventListener('input', () => { element<HTMLInputElement>(id).setCustomValidity(''); renderModelKeyState(); });
  element('add-model-pool-button').addEventListener(
      'click', addCurrentModelToPool);
  element('model-routing-mode').addEventListener('change', () => {
    if (snapshot) {
      void saveModelRouting(snapshot.modelPool);
    }
  });
  element('save-typesafe-button').addEventListener(
      'click', () => saveTypeSafe(false));
  element('clear-typesafe-key-button').addEventListener(
      'click', () => saveTypeSafe(true));
  element('typesafe-enabled').addEventListener('change', () => {
    typesafeEnabledDirty = true;
  });
  element('pause-button').addEventListener('click', () => withBusy(() =>
    proxy.handler.pause(snapshot?.taskId || '')));
  element('resume-button').addEventListener('click', () => withBusy(() =>
    proxy.handler.resume(snapshot?.taskId || '')));
  element('takeover-button').addEventListener('click', () => withBusy(() =>
    proxy.handler.takeOver(snapshot?.taskId || '')));
  element('finish-takeover-button').addEventListener('click', () => withBusy(() =>
    proxy.handler.finishTakeOver(snapshot?.taskId || '', true)));
  element('stop-button').addEventListener('click', () => withBusy(() =>
    proxy.handler.stop(snapshot?.taskId || '')));
  element('approve-button').addEventListener('click', () => withBusy(() =>
    proxy.handler.approve(
        snapshot?.taskId || '', snapshot?.pendingApproval?.actionId || '')));
  element('undo-button').addEventListener('click', () => withBusy(() =>
    proxy.handler.undo(snapshot?.taskId || '')));
  element('model-provider').addEventListener('change', () => {
    const provider = element<HTMLSelectElement>('model-provider').value;
    const baseUrl = element<HTMLInputElement>('model-base-url');
    baseUrl.value = provider === 'openai' ?
        'http://127.0.0.1:8000/v1' :
        provider === 'anthropic' ?
        'https://api.anthropic.com/v1' :
        'https://generativelanguage.googleapis.com/v1beta';
    element<HTMLInputElement>('model-name').value = '';
    resetDetectedModels(); renderModelKeyState();
  });
}

initializeLabels();
element('startup-status').textContent = packText('正在读取配置…', 'Loading settings…', '正在讀取設定…');
element('startup-retry').textContent = packText('重试', 'Retry', '重試');
element('startup-retry').onclick = () => { location.reload(); };
const main = document.querySelector('main');
if (!main) throw Error('缺少助手主区域');
main.inert = true;
try {
  initializeSettingsPresentation();
  proxy = BrowserProxy.getInstance();
  bindActions();
  const reading = new ReadingWorkspace(proxy);
  if (loadTimeData.getBoolean('isAndroid')) {
    initializeMobileAgentSettings(() => reading.refresh(), () => {
      activeView = 'reading'; renderView();
    }, () => { void proxy.handler.showProtection(); });
  }
  window.addEventListener('beforeunload', event => {
    const form = JSON.stringify([element<HTMLSelectElement>('model-provider').value, element<HTMLInputElement>('model-base-url').value, element<HTMLInputElement>('model-name').value]);
    if (poolDraftDirty || (modelFormInitialized && form !== lastRenderedModelForm) || element<HTMLInputElement>('model-api-key').value || typesafeEnabledDirty || element<HTMLInputElement>('typesafe-api-key').value) { event.preventDefault(); event.returnValue = ''; }
  });
  document.body.classList.remove('initializing');
  if (!settingsMode && launchParameters.get('view') === 'reading') {
    document.body.classList.add('reading-workspace-only');
    activeView = 'reading'; renderView(); void reading.refresh();
    const reportHeight = () => { parent.postMessage({type: 'aegis-workspace-height', height: main.getBoundingClientRect().height + 32}, 'chrome://aegis'); };
    new ResizeObserver(reportHeight).observe(main); reportHeight();
  }
  element('reading-view-button').addEventListener('click', () => {
    activeView = 'reading';
    renderView();
    void reading.refresh();
  });
  proxy.callbackRouter.onSnapshotChanged.addListener(render);
  proxy.handler.getSnapshot().then(({snapshot: initial}) => {
    main.inert = false; element('startup-state').hidden = true;
    render(initial);
    if (!settingsMode) proxy.handler.showUI();
    // 只有已消费的一次性原生启动请求才创建新任务。
    if (launchAutoStart && initial.modelConfigured) {
      element<HTMLButtonElement>('plan-button').click();
    }
  }).catch(showStartupError).finally(observeSettingsHeight);
} catch {
  showStartupError();
  observeSettingsHeight();
}

// 只接受统一设置父页面的查找请求，不接受网页发送的消息。
function handleSettingsSearchMessage(event: MessageEvent) {
  if (event.source !== parent) { return; }
  if (event.origin !== 'chrome://settings') { return; }
  if (event.data?.type !== 'aegis-settings-search' || typeof event.data.query !== 'string') { return; }
  document.querySelectorAll('[data-search-match]').forEach(node => { node.removeAttribute('data-search-match'); });
  const query = event.data.query.trim().toLocaleLowerCase();
  if (!query) return;
  const target = [...document.querySelectorAll<HTMLElement>('label, summary, h3, p, a, button')].find(node => node.textContent?.toLocaleLowerCase().includes(query));
  if (!target) return;
  let ancestor = target.parentElement;
  while (ancestor) { if (ancestor instanceof HTMLDetailsElement) ancestor.open = true; ancestor = ancestor.parentElement; }
  target.dataset['searchMatch'] = 'true'; target.scrollIntoView({block: 'center'});
}
window.addEventListener('message', handleSettingsSearchMessage);
