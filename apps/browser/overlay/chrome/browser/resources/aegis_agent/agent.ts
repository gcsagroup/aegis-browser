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
let scanVersion = 0;
let scanning = false;
let reviewing = false;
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
let activeView: 'task'|'automation'|'research'|'reading' = 'task';
let researchTabs: ResearchTab[] = [];
const selectedResearchTabs = new Set<number>();
const launchParameters = new URLSearchParams(window.location.search);
const legacyTaskPanel = loadTimeData.getBoolean('legacyTaskPanel');
const questionPanel = !legacyTaskPanel && window === window.top &&
    !loadTimeData.getBoolean('isAndroid') && launchParameters.get('view') === 'questions';
const settingsSection = launchParameters.get('settings') === 'experiments' ? 'experiments' :
    launchParameters.get('settings') === 'reading' ? 'reading' :
    launchParameters.get('settings') === '1' ? 'ai' :
    !legacyTaskPanel && !questionPanel &&
        launchParameters.get('view') !== 'reading' ? 'ai' : '';
const settingsMode = settingsSection !== '';
const launchRequest = settingsMode || !legacyTaskPanel ? {goal: '', autoStart: false} : consumeLaunchRequest();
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
  if (state === 'planning') {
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
  if (state === 'awaiting_action_approval' || state === 'awaiting_task_consent') {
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

// 独立问答不建立任务，不执行工具。页面和模型变更会同时作废预览及其回调。
let questions: ReturnType<typeof initializeQuestions>|null = null;

function initializeQuestions(separate = false) {
  const view = element('question-view');
  const button = (id: string) => element<HTMLButtonElement>('question-' + id);
  const input = element<HTMLTextAreaElement>('question-input');
  const plain = button('plain'), page = button('page'), action = button('action');
  const back = button('back'), advanced = button('advanced');
  const fresh = button('new'), reading = button('reading'), choose = button('choose');
  const asked = element('question-asked'), expand = button('expand');
  const evidence = element<HTMLDetailsElement>('question-evidence');
  const excerpt = element('question-excerpt');
  const source = element('question-source'), notice = element('question-notice');
  const paper = element('question-paper'), heading = element('question-heading');
  const body = element('question-body'), recipient = element('question-recipient');
  const choices = element('question-choices');
  const history = element<HTMLDetailsElement>('question-history');
  const reference = element('question-reference');
  const original = element<HTMLDetailsElement>('question-original');
  const raw = element('question-raw');
  let selected: number|null = null;
  const t = packText;
  element('question-previous').textContent = t('上一条回答 · 仅供对照，不会发送',
      'Previous answer · for reference only, never sent', '上一條回答 · 僅供對照，不會傳送');
  element('question-disclosure').textContent = t('查看模型原答', 'View model response', '查看模型原答');
  let generation = 0, stamp = '', sourceId = '', previewId = '', invocation = '';
  let previousTask = '', taskMode = Boolean(launchGoal), configure = false;
  let stage: 'draft'|'source'|'reading'|'review'|'sending'|'answer' = 'draft';
  const title = t('想了解什么？', 'What would you like to know?', '想瞭解什麼？');
  const changed = t('页面或模型已更改，请重新选择来源并预览。',
      'The page or model changed. Select a source and preview again.',
      '網頁或模型已變更，請重新選擇來源並預覽。');
  const stopped = t('已停止等待，模型服务可能已收到请求。',
      'Stopped waiting. The service may have received your request.',
      '已停止等候，模型服務可能已收到請求。');
  plain.textContent = t('只问问题', 'Question only', '只問問題');
  page.textContent = t('结合此页', 'Use this page', '結合此頁');
  element('question-label').textContent = t('我的问题', 'Your question', '我的問題');
  input.placeholder = t('例如，如何规划半天的行程？', 'How can I plan a half-day trip?', '例如，如何規劃半天的行程？');
  element('question-sources').setAttribute('aria-label', t('来源', 'Source', '來源'));
  fresh.textContent = t('新问题', 'New question', '新問題');
  choose.textContent = t('选择普通网页', 'Choose a web page', '選擇一般網頁');
  element('question-citation').textContent = t('查看引用原文', 'View source text', '查看引用原文');
  const suggestions = element('question-suggestions');
  for (const text of [t('概括重点', 'Summarize', '概括重點'),
                      t('提取时间和费用', 'Find dates and costs', '找出時間和費用'),
                      t('列出注意事项', 'List caveats', '列出注意事項')]) {
    const item = document.createElement('button');
    item.textContent = text;
    item.onclick = () => {
      input.setRangeText(text, input.selectionStart, input.selectionEnd, 'end');
      input.focus();
      paint();
    };
    suggestions.append(item);
  }

  function paint() {
    const draft = stage === 'draft';
    const waiting = stage === 'reading' || stage === 'sending' || stage === 'source';
    const modelName = snapshot?.agentEnabled && snapshot.modelConfigured && !configure ?
        snapshot.modelName : null;
    const ready = modelName !== null;
    element('question-editor').hidden = !draft && stage !== 'source';
    plain.setAttribute('aria-pressed', String(!sourceId && stage !== 'source'));
    page.setAttribute('aria-pressed', String(!!sourceId || stage === 'source'));
    page.disabled = stage === 'source' || !snapshot?.agentEnabled;
    if (!sourceId) source.textContent = stage === 'source' ?
        t('正在核对网页…', 'Checking page…', '正在核對網頁…') : '';
    source.hidden = !source.textContent;
    history.hidden = !draft || !reference.textContent;
    original.hidden = stage !== 'answer' || !raw.textContent;
    fresh.hidden = stage !== 'answer' || !sourceId;
    asked.hidden = stage !== 'answer';
    evidence.hidden = asked.hidden || !excerpt.textContent;
    paper.hidden = draft || stage === 'source' || stage === 'reading';
    suggestions.hidden = !sourceId;
    if (draft) {
      recipient.textContent = !ready ?
          t('可先起草，不会自动发送。', 'Draft now. Nothing sends automatically.', '可先起草，不會自動傳送。') :
          (sourceId ? t('本次问题＋所选网页 · ', 'Question + selected page · ', '本次問題＋所選網頁 · ') :
                      t('仅本次问题 · ', 'Question only · ', '僅本次問題 · ')) + modelName;
    }
    action.disabled = waiting || (draft && ready && !input.value.trim());
    action.textContent = stage === 'review' ? t('确认发送', 'Confirm and send', '確認傳送') :
        stage === 'answer' ? (sourceId ?
            t('继续问此页', 'Ask about this page again', '繼續問此頁') : fresh.textContent) :
        stage === 'sending' ? t('正在回答…', 'Waiting for reply…', '正在回答…') :
        waiting ? t('正在准备…', 'Preparing…', '正在準備…') :
        !snapshot?.agentEnabled ? t('启用助手', 'Enable assistant', '啟用助手') :
        !ready ? t('配置模型', 'Configure model', '設定模型') :
        t('预览发送内容', 'Preview message', '預覽傳送內容');
    back.hidden = draft;
    back.textContent = stage === 'sending' ? t('停止等待', 'Stop waiting', '停止等候') :
        waiting ? t('取消', 'Cancel', '取消') : t('返回编辑', 'Back to edit', '返回編輯');
  }

  function reset(reason = '') {
    ++generation;
    void proxy.handler.readingCommand('question:cancel');
    sourceId = previewId = '';
    stage = 'draft';
    body.textContent = excerpt.textContent = asked.textContent = '';
    selected = null;
    choices.replaceChildren();
    choices.hidden = true;
    reference.textContent = raw.textContent = '';
    history.open = original.open = evidence.open = false;
    choose.hidden = expand.hidden = true;
    body.classList.remove('expanded');
    notice.textContent = reason;
    paint();
  }

  async function request(op: 'source'|'preview'|'send') {
    const ticket = ++generation;
    choices.hidden = choose.hidden = true;
    stage = op === 'source' ? 'source' : op === 'preview' ? 'reading' : 'sending';
    notice.textContent = '';
    paint();
    try {
      const payload = op === 'source' ? {op, tab: snapshot?.activeTabId} :
          op === 'preview' ? {op, source: sourceId, question: input.value.trim()} :
                             {op, id: previewId};
      const reply = await proxy.handler.readingCommand('question:' + JSON.stringify(payload));
      if (generation !== ticket) return;
      if (reply.error) throw Error(reply.error);
      const data = JSON.parse(reply.result) as {
        source: string, title: string, host: string, id: string, question: string,
        text?: string, model: string, destination: string, answer: string,
      };
      if (op === 'source') {
        sourceId = data.source;
        source.textContent = data.title + '\n' + data.host;
        stage = 'draft';
      } else if (op === 'preview') {
        previewId = data.id;
        stage = 'review';
        heading.textContent = t('确认发送内容', 'Review before sending', '確認傳送內容');
        recipient.textContent = data.model + ' · ' + data.destination;
        asked.textContent = body.textContent = data.question;
        excerpt.textContent = data.text || '';
        if (data.text) {
          const count = data.text.split(/\n+/).filter(line => line.trim()).length;
          expand.textContent = t('展开全部 ' + count + ' 段', 'Show all ' + count + ' sections',
                                 '展開全部 ' + count + ' 段');
          body.textContent += '\n\n' + source.textContent + '\n' +
              t('提取的正文 · ' + count + ' 段', 'Extracted text · ' + count + ' sections',
                '擷取的正文 · ' + count + ' 段') + '\n' + data.text;
        }
      } else {
        previewId = '';
        stage = 'answer';
        heading.textContent = t('回答', 'Answer', '回答');
        recipient.textContent = sourceId ? source.textContent : plain.textContent;
        expand.hidden = true;
        body.classList.remove('expanded');
        const warning = checkAdmission(asked.textContent || '', excerpt.textContent || '', data.answer);
        raw.textContent = warning ? data.answer : '';
        body.textContent = warning || data.answer;
      }
      paint();
      if (op !== 'source') {
        body.scrollTop = 0;
        expand.hidden = stage !== 'review' || !sourceId || body.scrollHeight <= body.clientHeight;
        heading.focus();
      }
    } catch (e) {
      if (generation !== ticket) return;
      const error = e instanceof Error ? e.message : '';
      configure = error === 'model_settings';
      reset(configure ? t('请检查 AI 权限和默认模型连接。', 'Check AI permissions and the default model.',
                          '請檢查 AI 權限和預設模型連線。') :
          error === 'tabs_changed' && op !== 'source' ? changed :
          op === 'send' ? t('未收到可用回复。请重新预览后再试。',
              'No answer received. Preview again to retry.', '未收到可用回覆。請重新預覽後再試。') :
          error === 'invalid_question' ? t('请精简问题后重试。', 'Please shorten your question.', '請精簡問題後重試。') :
          t('当前页是内置页或受保护的网页，无法读取。请选择普通网页，或只问问题。',
              'This internal or protected page cannot be read. Choose a web page or ask without it.',
              '目前是內建或受保護的網頁，無法讀取。請選擇一般網頁，或只問問題。'));
      choose.hidden = op !== 'source' || configure;
    }
  }

  choose.onclick = async () => {
    const ticket = ++generation;
    const command = (op: string, tab?: number) =>
        proxy.handler.readingCommand('question:' + JSON.stringify({op, tab}));
    try {
      const reply = await command('choose');
      if (ticket !== generation) return;
      if (reply.error) throw Error(reply.error);
      const {tabs} = JSON.parse(reply.result) as {tabs: Array<{id: number, title: string, host: string}>};
      choices.replaceChildren();
      for (const tab of tabs) {
        const item = document.createElement('button');
        item.textContent = tab.title ? tab.title + ' · ' + tab.host : tab.host;
        item.onclick = async () => {
          if (ticket !== generation || selected !== null) return;
          selected = tab.id;
          choices.hidden = true;
          try {
            const result = await command('select', tab.id);
            if (result.error) throw Error(result.error);
          } catch {
            if (ticket === generation) { reset(changed); choose.hidden = false; }
          }
        };
        choices.append(item);
      }
      const search = document.createElement('button');
      search.textContent = t('搜索所有标签页', 'Search all tabs', '搜尋所有分頁');
      search.onclick = () => { choices.hidden = true; void command('search'); };
      choices.append(search);
      choices.hidden = choose.hidden = false;
      notice.textContent = tabs.length ? '' :
          t('此窗口没有可用网页。', 'No available pages in this window.', '此視窗沒有可用網頁。');
    } catch {
      if (ticket === generation) reset(changed);
    }
  };
  expand.onclick = () => {
    expand.hidden = true;
    body.classList.add('expanded');
    body.focus();
  };
  function nextQuestion(keepPage: boolean) {
    const previous = body.textContent;
    input.value = '';
    reset();
    if (keepPage) {
      reference.textContent = previous;
      void request('source');
    }
    input.focus();
  }
  fresh.onclick = () => { nextQuestion(false); };
  plain.onclick = () => { reset(); };
  page.onclick = () => { reset(); void request('source'); };
  input.oninput = () => { notice.textContent = ''; paint(); };
  back.onclick = () => {
    const reselect = Boolean(sourceId);
    reset(stage === 'sending' ? stopped : '');
    if (reselect && !notice.textContent) void request('source');
    input.focus();
  };
  action.onclick = () => {
    if (stage === 'answer') {
      // 只重新核对来源，不复用上次的正文、回答或发送许可。
      nextQuestion(Boolean(sourceId));
    } else if (stage === 'review') {
      void request('send');
    } else if (stage === 'draft') {
      if (!snapshot?.agentEnabled || !snapshot.modelConfigured || configure) {
        void proxy.handler.readingCommand(JSON.stringify({op: 'open_tool', tool: 'ai'}));
      } else if (input.value.trim()) {
        void request('preview');
      }
    }
  };
  if (separate) {
    // Windows 安装包的任务与工作流由独立助手处理，不复用问答正文或授权。
    element('tool-drawer').hidden = true;
    // 独立问答不会启动任务渲染器，初始模板的控制栏和时间线也不能露出。
    for (const group of document.querySelectorAll<HTMLElement>('.controls, .activity-card')) {
      group.hidden = true;
    }
  }
  reading.textContent = t('阅读库', 'Reading library', '閱讀庫');
  reading.onclick = event => {
    reset();
    void proxy.handler.readingCommand(JSON.stringify({
      op: 'open_tool', tool: 'reading', ...(event.ctrlKey || event.metaKey ? {newTab: true} : {}),
      closeEmpty: !input.value && !snapshot?.taskId,
    }));
  };
  advanced.onclick = () => {
    if (separate) {
      reset();
      void proxy.handler.readingCommand('question:advanced');
      return;
    }
    taskMode = !taskMode;
    renderView();
    (taskMode ? element('goal') : input).focus();
  };
  return {
    askPage(tabId: number) {
      if (snapshot?.activeTabId !== tabId) return;
      activeView = 'task';
      taskMode = false;
      renderView();
      // 直接入口只选来源，不能覆盖现有回答、确认页或进行中的请求。
      if (stage === 'draft') {
        if (snapshot.agentEnabled) { reset(); void request('source'); }
        input.focus();
      }
    },
    suspend() {
      if (stage !== 'draft' || sourceId || selected !== null || !choices.hidden) reset(stage === 'sending' ? stopped : '');
    },
    render() {
      const task = activeView === 'task';
      if (snapshot) {
        if (!separate && snapshot.taskId && snapshot.taskId !== previousTask) taskMode = true;
        previousTask = snapshot.taskId;
        const next = JSON.stringify([snapshot.activeTabId, snapshot.activeOrigin,
          snapshot.modelConnectionRevision, snapshot.agentEnabled, snapshot.modelConfigured]);
        if (stamp && stamp !== next) {
          // 仅主动选择的标签可以带回来源。预览前不读取正文。
          const attach = selected !== null && selected === snapshot.activeTabId && task &&
              !taskMode && snapshot.agentEnabled && stage === 'draft';
          configure = false;
          reset(stage === 'sending' ? stopped : sourceId || previewId ? changed : '');
          if (attach) void request('source');
        }
        stamp = next;
        // 网页主动唤起时只预选来源并展示草稿，正文仍需用户主动预览。
        if (snapshot.invocationContext && invocation !== snapshot.invocationContext &&
            !taskMode && task && !input.value && stage === 'draft') {
          invocation = snapshot.invocationContext;
          input.value = snapshot.suggestedGoal;
          if (snapshot.agentEnabled) void request('source');
        }
      }
      if (!task || taskMode) this.suspend();
      const header = element('title').closest('header');
      if (header) header.hidden = !task;
      view.hidden = !task || taskMode;
      element('question-tools').hidden = !task;
      reading.hidden = taskMode;
      advanced.textContent = taskMode ? t('返回问答', 'Back to questions', '返回問答') :
          t('高级操作', 'Advanced', '進階操作');
      advanced.title = taskMode ? '' : t('任务与工作流', 'Tasks and workflows', '任務與工作流程');
      document.body.classList.toggle('asking', !view.hidden);
      if (!view.hidden) {
        element('title').textContent = title;
        element('tool-label').textContent = t('更多工具', 'More tools', '更多工具');
        paint();
      } else if (task) {
        element('title').textContent = snapshot?.taskId ?
            t('当前任务', 'Current task', '目前任務') : t('新任务', 'New task', '新任務');
      }
    },
  };
}

// 只核对网页明确给出的成人价和免票年龄。缺乏依据时保留可展开的完整模型原答。
function checkAdmission(question: string, source: string, answer: string): string {
  const age = question.match(/\baged?\s+(\d{1,2})\b|\b(\d{1,2})[ -]years?[ -]old\b|(\d{1,2})\s*[岁歲]/i);
  if (!age || !/admission|ticket|entr(?:y|ance)|enter|free|票|入[场場馆館園园]/i.test(question) ||
      /\badults?\b|成人|大人/i.test(question)) return '';
  const boundary = source.match(/(?:children|kids)\s+under\s+(\d{1,2})\s+enter\s+free\b|未[满滿]\s*(\d{1,2})\s*[岁歲](?:的)?(?:儿童|兒童)?(?:免票|免费入场|免費入場)/i);
  if (question.match(/\baged?\s+\d{1,2}\b|\b\d{1,2}[ -]years?[ -]old\b|\d{1,2}\s*[岁歲]/gi)?.length !== 1 ||
      /\b(?:unless|except|discounts?|teenagers?|youth|excluding)\b|(?<!\d)\d+\s*(?:[-–—]|through|to)\s*\d+/i.test(source)) return '';
  const years = Number(age[1] || age[2] || age[3]);
  if (!boundary || years < Number(boundary[1] || boundary[2]) || years >= 18) return '';
  const rate = source.match(/[$£€¥]\s*(\d+[.,]\d+|\d+)\s*(?:per|an?)\s+adult\b|成人票[价價]?[为為]?(?:\s*[¥￥]\s*|\s*)(\d+[.,]\d+|\d+)/i);
  if (!rate) return '';
  const price = rate[1] || rate[2] || '';
  // 有独立票价、明确同价规则或其他例外时不代替原文作判断。
  // 优先匹配完整小数，避免将「￥23.75 元」的小数部分当成第二个票价。
  if (source.match(/[$£€¥￥]\s*(?:\d+[.,]\d+|\d+)|(?<!\d)(?:\d+[.,]\d+|\d+)\s*(?:元|美元)/g)?.length !== 1 ||
      /(?:same|adult|full|standard) (?:price|rate|fare)|pay (?:the )?adult|all visitors|except|同价|同價|全票|按成人/i.test(source) ||
      !answer.includes(price)) return '';
  const unquoted = answer.replace(/“[^”]*”|"[^"]*"|「[^」]*」/g, '');
  const asserted = unquoted.split(/[。！；\n;!?]/).some(line => line.includes(price) &&
      !/\d\s+per\s+adult\b/i.test(line) &&
      /票价|票價|费用|費用|需付|支付|应付|應付|花费|收[费費]|需购|须购|买票|購票|中的|costs?|pays?|charged|price|fare/i.test(line) &&
      !/(?:仅|只|僅)?(?:说明|說明|列出|提到|明确|明確)?(?:了)?成人票(?:价|價)?(?:是|为|為|仅|僅|[，、（(]|[:：]|[ $¥￥\d])|per adult|adult (?:price|ticket|fare)|未说明|未說明|not (?:specified|stated)/i.test(line.split(price)[0] || ''));
  if (!asserted) return '';
  // 分别核对免票与赠图的资格，不将模型的首句直接当作核实结果。
  const map = source.match(/\bvisitors aged (\d{1,2}) and under receive a free (?:pocket )?map\./i);
  const freeMap = /map|地图|地圖/i.test(question) && map && years <= Number(map[1]);
  const lead = packText(years + ' 岁不符合免票条件', 'Age ' + years + ' does not qualify for free entry',
      years + ' 歲不符合免票條件') + (freeMap ?
          packText('，可领取免费地图。', ', but qualifies for a free map.', '，可領取免費地圖。') :
          packText('。', '.', '。'));
  const warning = packText('原文未证实 · 该年龄票价未说明',
      'Not supported by the source · No price is given for this age',
      '原文未證實 · 該年齡票價未說明');
  return lead + '\n\n' + warning;
}

function renderView() {
  const taskView = element('task-view');
  element('tool-label').textContent = activeView === 'task' ?
      packText('全部工具', 'All tools', '全部工具') :
      packText('切换工具', 'Switch tools', '切換工具');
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
  element('target-card').hidden = !taskSelected ||
      !(snapshot?.activeOrigin && refersToCurrentPage(element<HTMLTextAreaElement>('goal').value));
  questions?.render();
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
  const unavailable = !snapshot?.agentEnabled || !snapshot.modelConfigured;
  element<HTMLButtonElement>('research-start').disabled = unavailable || busy ||
      selectedResearchTabs.size < 3 || selectedResearchTabs.size > 10 ||
      !element<HTMLTextAreaElement>('research-goal').value.trim();
  element<HTMLButtonElement>('research-group').disabled =
      unavailable || busy || selectedResearchTabs.size < 1 || selectedResearchTabs.size > 10;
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
    error.textContent = result.error ?
        packText('当前窗口不可用', 'The current window is unavailable.', '目前視窗無法使用') : '';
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

// 只有浏览器内置步骤同时匹配标识、工具和原始标题才会本地化。
function planStepTitle(step: PlanSummary['steps'][number]): string {
  const id = /^selected-page-(\d+)$/.exec(step.stepId)?.[1];
  if (id && step.toolName === 'page.observe' &&
      step.title === '读取所选网页 ' + id) {
    return packText('读取所选网页 ', 'Read selected page ', '讀取所選網頁 ') + id;
  }
  if (step.stepId === 'selected-tab-list' && step.toolName === 'tab.list' &&
      step.title === '核对所选标签') {
    return packText(step.title, 'Check selected tabs', '核對所選分頁');
  }
  if (step.stepId === 'selected-tab-group' && step.toolName === 'tab.group' &&
      step.title === '将所选标签放入一个组') {
    return packText(step.title, 'Group selected tabs', '將所選分頁加入同一群組');
  }
  if (step.stepId === 'verify-source' && step.toolName === 'page.observe' &&
      step.title === '重新读取来源并核对正文') {
    return packText(step.title, 'Read the source again and verify its text',
                    '重新讀取來源並核對內文');
  }
  return step.title;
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
      [plan.maxToolCalls + packText(' 次工具调用', ' tool calls', ' 次工具呼叫'),
       plan.maxModelCalls + packText(' 次模型调用', ' model calls', ' 次模型呼叫'),
       plan.maxNetworkRequests + packText(' 次网络请求', ' network requests', ' 次網路請求'),
       plan.maxDuration].join(' · '));
  const steps = element('plan-steps');
  steps.replaceChildren();
  for (const step of plan.steps) {
    const li = document.createElement('li');
    li.textContent = planStepTitle(step);
    const detail = document.createElement('small');
    detail.textContent = `${step.toolName} · ${humanRisk(step.risk)}`;
    li.append(detail);
    steps.append(li);
  }
}

function renderResult(next: TaskSnapshot) {
  const partial = hasPartialResult(next);
  const scheduled = scheduledTaskStatus(next);
  // 历史回执记录的是创建时的状态。删除监控后，以实时列表为准。
  const ended = !scheduled && !partial && next.mode === 'automate' &&
      next.state === 'completed' &&
      (next.resultOutcome === 'monitoring' ||
       (next.resultOutcome === 'completed' &&
        next.plan?.steps.some(step => step.toolName === 'monitor.create')));
  const summary = scheduled && !partial ?
      loadTimeData.getString(
          scheduled === 'paused' ? 'automationPausedHelp' :
                                   'automationScheduledHelp') :
      ended ? packText('此任务已结束，当前没有运行中的监控。',
          'This task has ended and has no active monitors.',
          '此任務已結束，目前沒有執行中的監控。') :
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
  const finished = next.resultOutcome === 'completed' ||
      (next.mode === 'automate' && next.resultOutcome === 'monitoring');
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
    // 时间线只在展示时翻译内置状态，原始任务记录和诊断保留。
    switch (value) {
      case '当前页面已改变，请从目标页面重新开始任务':
        return packText(value, 'The page changed. Restart the task from the target page.', '目前頁面已變更，請從目標頁面重新開始任務');
      case '当前页面绑定已失效，请重新开始任务':
        return packText(value, 'The page is no longer linked. Restart the task.', '目前頁面繫結已失效，請重新開始任務');
      case '所选网页已改变，请重新选择来源':
        return packText(value, 'The selected page changed. Select the sources again.', '所選網頁已變更，請重新選取來源');
      case '来源绑定或研究证据已失效':
        return packText(value, 'The linked source or research evidence is no longer valid.', '來源繫結或研究證據已失效');
      case '未取得可保存的研究正文':
        return packText(value, 'No research text is available to save.', '未取得可儲存的研究內文');
      case '页面文档已改变，旧结果不能作为当前完成证据':
        return packText(value, 'The page changed. Earlier results cannot verify completion.', '頁面文件已變更，舊結果不能作為目前的完成證據');
      case '重新观察已改变的只读文档':
        return packText(value, 'Reading the changed document again in read-only mode.', '重新觀察已變更的唯讀文件');
      case '研究来源文档已改变':
        return packText(value, 'The research source document changed.', '研究來源文件已變更');
      case '研究观察身份不匹配':
        return packText(value, 'The research observation no longer matches its source.', '研究觀察與來源不符');
      case '无法保存不可读来源的进度':
        return packText(value, 'Could not save progress for an unreadable source.', '無法儲存無法讀取之來源的進度');
      case '已记录不可读来源，继续读取其他已选网页':
        return packText(value, 'Unreadable source recorded. Reading the remaining selected pages.', '已記錄無法讀取的來源，繼續讀取其他所選網頁');
      case '来源回查未取得授权':
        return packText(value, 'Permission to recheck the source was not granted.', '未取得重新查核來源的授權');
      case '未取得可比较的完整正文':
        return packText(value, 'The full text was not available for comparison.', '未取得可比較的完整內文');
      case '已在浏览器内比较来源正文':
        return packText(value, 'Source text compared in the browser.', '已在瀏覽器內比較來源內文');
      case '收藏整理已撤销':
        return packText(value, 'Bookmark changes were undone.', '已復原書籤整理');
      case '原始收藏树已回读核对':
        return packText(value, 'Original bookmarks restored and verified.', '已讀回並核對原始書籤樹狀結構');
      case '未取得完整、可验证的翻译原文，任务已停止；未请求模型猜测内容。':
        return packText(value, 'Task stopped. The full source could not be verified, so the model was not asked to guess.', '未取得完整、可驗證的翻譯原文，任務已停止，未要求模型猜測內容。');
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

function renderMonitors(monitors: MonitorSummary[], task?: TaskSnapshot|null) {
  const list = element('monitors');
  list.replaceChildren();
  // 仅展示当前资料中实际可打开的任务。已保存的监控不重复计数。
  const current = task?.taskId && !monitors.some(m => m.taskId === task.taskId) ? task : null;
  const total = monitors.length + (current ? 1 : 0);
  element('empty-automations').hidden = total !== 0;
  element('automation-count').textContent = String(total);
  const kindLabels: {[key: string]: string} = {
    'price': loadTimeData.getString('automationPrice'),
    'inventory': loadTimeData.getString('automationInventory'),
    'page_change': loadTimeData.getString('automationPageChange'),
    'url_status': loadTimeData.getString('automationUrlStatus'),
  };
  const filter = element<HTMLSelectElement>('monitor-filter');
  filter.hidden = !total;
  const matches = (category: string) => !filter.value || filter.value === category;
  const visible = monitors.filter(item => matches(item.paused ? 'paused' : 'active'));
  let count = visible.length;
  if (current) {
    const state = current.state;
    const category = ['awaiting_task_consent', 'awaiting_action_approval', 'user_takeover', 'recovering'].includes(state) ?
        'pending' : state === 'paused_by_user' ? 'paused' :
        ['completed', 'failed', 'cancelled', 'expired'].includes(state) ? 'done' : 'active';
    if (matches(category)) {
      const item = document.createElement('li');
      const title = document.createElement('strong');
      title.textContent = humanStatus(current);
      const description = document.createElement('small');
      // 只在展示时去掉浏览器附加的定时约束，保留原任务及授权范围。
      description.textContent = current.mode === 'automate' ?
          current.goal.replace(
              /\n\nBrowser-owned schedule: monitor\.create must use interval_minutes=(\d+)\. The user selected this frequency; do not change it\. \[AEGIS_SCHEDULE_INTERVAL_MINUTES=\1\]$/u,
              '') : current.goal;
      const open = document.createElement('button');
      open.type = 'button';
      open.disabled = busy;
      open.textContent = packText('打开任务', 'Open task', '開啟任務');
      open.addEventListener('click', () => {
        if (snapshot?.taskId !== current.taskId) return;
        activeView = 'task';
        renderView();
        const target = ['approval-card', 'result-card', 'plan-card', 'task-view']
            .map(id => document.getElementById(id)).find(node => node && !node.hidden);
        if (target) {
          target.tabIndex = -1;
          target.focus();
          target.scrollIntoView({block: 'nearest'});
        }
      });
      item.append(title, description, open);
      list.append(item);
      count++;
    }
  }
  const match = element('monitor-match');
  match.hidden = !filter.value || !total;
  match.textContent = count + ' / ' + total;
  for (const monitor of visible) {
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
  element<HTMLSelectElement>('model-options').disabled = modelBusy || scanning;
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
  // 推送和请求响应走不同通道。迟到的初始回执不能覆盖计划或单步审批。
  // 独立设置页没有选中的任务。保存连接时附带的任务可能已经切换，
  // 仍须回读当前配置和版本，以免下一次保存误报冲突。
  if (!settingsMode && next.taskId && snapshot?.taskId === next.taskId) {
    if (next.state === 'planning' && snapshot.state !== 'draft' &&
        snapshot.state !== 'planning') {
      return;
    }
    if (next.state === 'running') {
      // 时间线只保留最近 50 条。长度相同时，旧回执的末条事件
      // 已在当前状态之前出现，不能靠长度或系统时钟先后来判断。
      const previous = snapshot.timeline;
      const last = next.timeline.at(-1);
      if (next.timeline.length < previous.length ||
          (last && next.timeline.length === previous.length &&
           snapshot.state !== 'running' &&
           previous.slice(0, -1).some(event =>
               event.timestamp === last.timestamp &&
               event.title === last.title && event.detail === last.detail))) {
        return;
      }
    }
  }
  if (creatingTask) {
    // 新请求有自己的等待态；旧任务事件不能带回旧结果或时间线。
    next = {...next, taskId: '', state: '', plan: null, resultSummary: '',
      researchSaveAvailable: false, downloadEvidence: [],
      resultOutcome: '', resultSources: [], unfinishedItems: [], timeline: [],
      pendingApproval: null, undoAvailable: false, lastError: ''};
  } else if (!settingsMode && selectedTaskId !== null &&
             next.taskId !== selectedTaskId) {
    // 监控列表属于整个工作区；旧任务结果仍隔离，但删除旧监控也必须更新列表。
    renderMonitors(next.monitors, snapshot);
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
  const newAnswer = !!next.resultSummary &&
      (snapshot?.taskId !== next.taskId || !snapshot?.resultSummary);
  snapshot = next;
  element('status').dataset['tone'] = taskCreationError && !next.taskId ?
      'danger' : statusTone(next);
  const statusText = taskCreationError && !next.taskId ?
      loadTimeData.getString('statusFailed') : busy && !next.taskId ?
      loadTimeData.getString('statusUnderstanding') :
      !next.taskId && !next.agentEnabled ?
      packText('已关闭', 'Off', '已關閉') :
      !next.taskId && !next.modelConfigured ?
      packText('未配置模型', 'No model configured', '未設定模型') :
      !next.taskId && next.modelName ? next.modelName : humanStatus(next);
  element('title').textContent = next.taskId ?
      packText('当前任务', 'Current task', '目前任務') :
      packText('新任务', 'New task', '新任務');
  element('status').title = statusText;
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
  const desktop = !loadTimeData.getBoolean('isAndroid');
  const ready = next.agentEnabled && next.modelConfigured;
  const setup = element<HTMLAnchorElement>('setup-action');
  setup.hidden = !desktop || ready;
  setup.textContent = !next.agentEnabled ?
      packText('启用助手', 'Enable assistant', '啟用助手') :
      packText('配置模型', 'Configure model', '設定模型');
  setup.hash = next.agentEnabled ? 'api-key' : 'enable';
  banner.hidden = next.agentEnabled || desktop;
  banner.textContent = loadTimeData.getString('disabled');
  element('plan-button').hidden = !setup.hidden;
  element('simple-help').textContent = ready ?
      packText('将需求发送给模型生成计划。确认计划后再执行，敏感操作另行确认。',
          'Send your request to the model for a plan. Review it before execution. Sensitive actions require separate approval.',
          '將需求傳給模型產生計畫。確認計畫後再執行，敏感操作另行確認。') :
      packText('可先起草，内容暂不会发送。', 'Draft here without sending.', '可先起草，內容暫不會傳送。');

  goal.disabled = busy;
  const automationGoal = element<HTMLTextAreaElement>('automation-goal');
  automationGoal.disabled = busy;
  element<HTMLSelectElement>('automation-schedule').disabled = busy;
  element<HTMLButtonElement>('plan-button').disabled =
      busy || (!next.agentEnabled && desktop) || !next.modelConfigured || !goal.value.trim();
  element<HTMLButtonElement>('create-automation-button').disabled =
      busy || (!next.agentEnabled && desktop) || !next.modelConfigured || !automationGoal.value.trim() ||
      !element<HTMLSelectElement>('automation-schedule').value;
  element('automation-target').textContent = loadTimeData.getString(
      'automationTargetReview').replace('$1', next.activeOrigin ||
          loadTimeData.getString('noTarget'));
  renderView();
  updateResearchSelection();
  renderModel(next);
  queueMicrotask(reportSettingsDraft);
  renderTypeSafe(next);
  renderPlan(next.plan || null, Boolean(next.taskId), next.state);
  renderRoutingObservations(next);
  renderResult(next);
  const jump = element('view-answer');
  if (!next.resultSummary) jump.hidden = true;
  if (newAnswer && !settingsMode && activeView === 'task') {
    jump.hidden = !reviewing;
    if (!reviewing) {
      requestAnimationFrame(() => {
        if (!reviewing && next.taskId === snapshot?.taskId) {
          element('result-title').scrollIntoView({block: 'start'});
        }
      });
    }
  }
  renderDownloadEvidence(next);
  renderTimeline(next);
  renderMonitors(next.monitors, snapshot);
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
    element('approval-detail').textContent = [
      pendingApproval.toolName, pendingApproval.origin,
      humanRisk(pendingApproval.risk),
    ].filter(Boolean).join(' · ');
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
  // 计划到达、恢复或重绘时只展示授权范围。执行必须由用户单独确认。
  const start = element<HTMLButtonElement>('start-button');
  const pendingConsent = state === 'awaiting_task_consent' || state === 'recovering';
  start.hidden = !next.taskId || !next.plan || !pendingConsent;
  start.disabled = start.hidden || busy || !next.agentEnabled;
  if (!start.hidden && next.plan) {
    const count = next.plan.steps.length;
    start.textContent = count ?
        packText('确认执行 ' + count + ' 个步骤', 'Confirm ' + count + ' steps', '確認執行 ' + count + ' 個步驟') :
        packText('确认执行计划', 'Confirm plan', '確認執行計畫');
    const details = element('plan-card').querySelector<HTMLDetailsElement>('.task-details');
    if (details && start.dataset['task'] !== next.taskId) details.open = true;
  }
  start.dataset['task'] = start.hidden ? '' : next.taskId;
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
  const controls = document.querySelector<HTMLElement>('.controls');
  const activity = document.querySelector<HTMLElement>('.activity-card');
  if (!controls || !activity) throw new Error('Missing task controls');
  controls.hidden = !next.taskId || Boolean(scheduledTaskStatus(next));
  activity.hidden = !next.taskId;
  if (desktop && !settingsMode) {
    for (const button of controls.querySelectorAll('button')) {
      button.hidden = button.disabled;
    }
    controls.hidden ||= !controls.querySelector('button:not([hidden])');
    const stop = element<HTMLButtonElement>('stop-button');
    if (!stop.disabled && !controls.hidden) {
      element('plan-button').hidden = true;
      element('task-view').after(controls);
    }
  }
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

// 操作参数只写入问题草稿，沿用原来的计划预览和逐项确认。
function addBrowserDraftActions(container: HTMLElement,
    apply: (text: string, workflow: Workflow) => void) {
  const label = document.createElement('label');
  const value = document.createElement('input');
  value.id = 'browser-action-value';
  label.setAttribute('for', value.id);
  value.autocomplete = 'off';
  const insert = document.createElement('button');
  insert.type = 'button';
  insert.textContent = packText('填入草稿', 'Add to draft', '填入草稿');
  const editor = document.createElement('div');
  editor.hidden = true;
  editor.append(label, value, insert);
  const group = document.createElement('button');
  const open = document.createElement('button');
  group.type = open.type = 'button';
  group.textContent = packText('标签分组', 'Group tabs', '分頁群組');
  open.textContent = packText('打开链接', 'Open link', '開啟連結');
  function choose(isGroup: boolean) {
    value.value = '';
    value.setCustomValidity('');
    value.type = isGroup ? 'text' : 'url';
    value.maxLength = isGroup ? 128 : 2048;
    label.textContent = isGroup ? packText('组名', 'Group name', '群組名稱') :
        packText('要打开的网址', 'URL to open', '要開啟的網址');
    editor.hidden = false;
    value.focus();
  }
  group.onclick = () => { choose(true); };
  open.onclick = () => { choose(false); };
  value.oninput = () => { value.setCustomValidity(''); };
  insert.onclick = () => {
    const text = value.value.trim();
    const isGroup = value.type === 'text';
    if (isGroup && !text) {
      value.setCustomValidity(packText('请填写组名', 'Enter a group name', '請填寫群組名稱'));
    } else if (!isGroup) {
      try {
        const url = new URL(text);
        if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw Error();
      } catch {
        value.setCustomValidity(packText('请输入不含账号或密码的 HTTP 或 HTTPS 网址',
            'Enter an HTTP or HTTPS URL without credentials',
            '請輸入不含帳號或密碼的 HTTP 或 HTTPS 網址'));
      }
    }
    if (!value.reportValidity()) return;
    const prompt = isGroup ?
        packText('预览标签分组，组名为', 'Preview grouping tabs under', '預覽分頁群組，名稱為') :
        packText('预览在新标签页打开链接', 'Preview opening this link in a new tab', '預覽在新分頁開啟連結');
    apply(prompt + ' ' + text, Workflow.kBrowserSteward);
    value.value = '';
    editor.hidden = true;
  };
  container.append(group, open);
  container.after(editor);
}

// 只有显式点击才替换原稿。继续输入、切换任务后不再允许旧操作覆盖新内容。
function promptEditor(field: HTMLTextAreaElement) {
  const actions = document.createElement('div');
  actions.className = 'draft-actions';
  const undo = document.createElement('button');
  const replace = document.createElement('button');
  undo.type = replace.type = 'button';
  undo.textContent = packText('撤销', 'Undo', '復原');
  replace.textContent = packText('替换原稿', 'Replace draft', '取代原稿');
  actions.append(undo, replace);
  actions.hidden = true;
  field.after(actions);
  field.addEventListener('input', () => { actions.hidden = true; });
  return (prompt: string, workflow: Workflow|null = null) => {
    if (field.disabled) return;
    const original = field.value;
    const previous = selectedWorkflow;
    const combined = original ? original + '\n' + prompt : prompt;
    let expected = original;
    function update(value: string, route: Workflow|null) {
      if (field.disabled || field.value !== expected) return;
      field.value = expected = value;
      field.dispatchEvent(new Event('input', {bubbles: true}));
      if (field.id === 'goal') selectedWorkflow = route;
      field.focus();
      field.setSelectionRange(value.length, value.length);
    }
    // 已达字数限制时保留整份原稿，仍可明确选择替换。
    const fits = combined.length <= field.maxLength;
    if (fits) update(combined, original ? null : workflow);
    undo.hidden = !fits;
    replace.hidden = !original;
    undo.onclick = () => { update(original, previous); };
    replace.onclick = () => {
      update(prompt, workflow);
      actions.hidden = undo.hidden = false;
      replace.hidden = true;
    };
    actions.hidden = false;
  };
}

function initializeLabels() {
  const language = document.documentElement.lang;
  const traditional = /^zh-(?:TW|HK|Hant)/i.test(language);
  element('script-draft-link').hidden = loadTimeData.getBoolean('isAndroid');
  element('script-draft-link').textContent = packText('AI 编写脚本', 'Write a script with AI', 'AI 編寫腳本');
  element('enhancement-link').hidden = loadTimeData.getBoolean('isAndroid');
  element('markdown-link').hidden = loadTimeData.getBoolean('isAndroid');
  element('enhancement-link').textContent = language.startsWith('zh') ? (traditional ? '網站增強與腳本' : '网站增强与脚本') : 'Website enhancements and scripts';
  element('markdown-link').textContent = language.startsWith('zh') ? (traditional ? 'Markdown 閱讀' : 'Markdown 阅读') : 'Markdown reader';
  element('platform-note').hidden = !loadTimeData.getBoolean('isAndroid');
  element('title').textContent = packText('新任务', 'New task', '新任務');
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
  element('target-label').textContent = packText('当前页', 'Current page', '目前頁面');
  text('goal-label', 'goal');
  element<HTMLTextAreaElement>('goal').placeholder =
      packText('希望我做什么？', 'What can I help with?', '希望我做什麼？');
  element('more-label').textContent = packText('更多模板', 'More prompts', '更多範本');
  element('view-answer').textContent = packText('查看新回答', 'View new answer', '查看新回答');
  text('simple-help', 'simpleHelp');
  element('plan-button').textContent = packText('生成计划', 'Create plan', '產生計畫');
  text('automation-title', 'automationTitle');
  text('automation-help', 'automationHelp');
  text('automation-goal-label', 'automationGoal');
  text('schedule-label', 'scheduleLabel');
  text('schedule-help', 'scheduleHelp');
  text('create-automation-button', 'createAutomation');
  element('automations-title').textContent = packText('当前任务与监控', 'Current task and monitors', '目前任務與監控');
  text('empty-automations', 'emptyAutomations');
  const filter = element<HTMLSelectElement>('monitor-filter');
  filter.append(
      option('', packText('全部', 'All', '全部')),
      option('pending', packText('待确认', 'Needs review', '待確認')),
      option('active', packText('进行中', 'In progress', '進行中')),
      option('paused', packText('已暂停', 'Paused', '已暫停')),
      option('done', packText('已结束', 'Ended', '已結束')));
  filter.addEventListener('change', () => {
    if (snapshot) renderMonitors(snapshot.monitors, snapshot);
  });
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
  element('cancel-scan').textContent = packText('停止等待', 'Stop waiting', '停止等候');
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
  const applyGoal = promptEditor(goal);
  const summary = document.createElement('button');
  summary.type = 'button';
  summary.textContent = packText('摘要', 'Summarize', '摘要');
  summary.addEventListener('click', () => {
    applyGoal(
      loadTimeData.getString('quickSummaryGoal'), Workflow.kResearch);
  });
  const translate = document.createElement('button');
  translate.type = 'button';
  translate.textContent = packText('翻译', 'Translate', '翻譯');
  translate.addEventListener('click', () => {
    applyGoal(
      packText('请把当前页的主要内容翻译成中文，保留原文结构。',
          'Translate the main content of the current page into English, keeping its structure.',
          '請把目前頁面的主要內容翻譯成繁體中文，保留原文結構。'), Workflow.kResearch);
  });
  quick.append(summary, translate);
  const research = document.createElement('button');
  research.type = 'button';
  research.textContent = packText('研究', 'Research', '研究');
  research.addEventListener('click', () => {
    applyGoal(
      packText('请研究以下问题，注明依据与仍需核实的部分：',
          'Research this question. Cite sources and flag uncertainties.',
          '請研究以下問題，註明依據與仍需核實的部分：'), Workflow.kResearch);
  });
  element('other-actions').append(research);
  const presets: Array<[Workflow, string, string]> = [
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
      applyGoal(loadTimeData.getString(goalKey), workflow);
    });
    element('other-actions').append(button);
  }

  addBrowserDraftActions(element('other-actions'), applyGoal);

  const automationGoal = element<HTMLTextAreaElement>('automation-goal');
  const applyAutomation = promptEditor(automationGoal);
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
      applyAutomation(loadTimeData.getString(goalKey));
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
  // 停止等待旧请求。服务已收到的请求无法撤回，晚到结果不得覆盖当前表单。
  ++scanVersion;
  scanning = false;
  element<HTMLSelectElement>('model-options').disabled = modelBusy;
  element('cancel-scan').hidden = true;
  element('detect-models-button').hidden = false;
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
  if (modelBusy || scanning) {
    return;
  }
  resetDetectedModels();
  const version = scanVersion;
  scanning = true;
  element('cancel-scan').hidden = false;
  element('detect-models-button').hidden = true;
  element('model-feedback').textContent = packText('正在检测…', 'Checking…', '正在偵測…');
  if (snapshot) render(snapshot);
  try {
    const response = await proxy.handler.listModels(
        element<HTMLSelectElement>('model-provider').value,
        element<HTMLInputElement>('model-base-url').value.trim(),
        element<HTMLInputElement>('model-api-key').value.trim());
    if (version !== scanVersion) return;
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
    if (version === scanVersion) {
      element('model-feedback').textContent = loadTimeData.getString('modelConnectionError');
    }
  } finally {
    if (version === scanVersion) {
      scanning = false;
      element('cancel-scan').hidden = true;
      element('detect-models-button').hidden = false;
      if (snapshot) render(snapshot);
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
  if (scanning) resetDetectedModels();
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
  const drawer = element<HTMLDetailsElement>('tool-drawer');
  drawer.addEventListener('click', event => {
    if (event.target instanceof Element && event.target.closest('button, a')) {
      drawer.open = false;
      if (event.target.closest('button')) element('tool-label').focus();
    }
  });
  document.addEventListener('wheel', () => { reviewing = true; }, {passive: true});
  document.addEventListener('keydown', event => {
    if (['PageUp', 'PageDown', 'Home', 'End'].includes(event.key)) reviewing = true;
  });
  element('view-answer').onclick = () => {
    element('result-title').focus();
    element('view-answer').hidden = true;
  };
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
      return created;
    }, true);
  });
  element('plan-button').addEventListener('click', () => {
    reviewing = false;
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
        return proxy.handler.requestPlan(created.snapshot.taskId);
      }, true);
    });
  element('detect-models-button').addEventListener('click', detectModels);
  element('model-options').addEventListener('change', selectDetectedModel);
  element('model-name').addEventListener('input', () => {
    if (scanning) resetDetectedModels();
    syncDetectedModel();
  });
  element('model-base-url').addEventListener('input', () => {
    element<HTMLInputElement>('model-api-key').value = '';
    resetDetectedModels();
  });
  element('cancel-scan').addEventListener('click', () => {
    resetDetectedModels();
    element('detect-models-button').focus();
  });
  element('model-api-key').addEventListener('input', resetDetectedModels);
  element('save-model-button').addEventListener('click', () => { void saveModel(); });
  element('clear-model-key-button').addEventListener('click', () => { void saveModel(true); });
  element('cancel-model-button').addEventListener('click', () => {
    if (!snapshot || modelBusy) return; resetDetectedModels(); modelFormInitialized = false; element<HTMLInputElement>('model-api-key').value = ''; renderModel(snapshot);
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
  element('start-button').addEventListener('click', () => {
    const start = element<HTMLButtonElement>('start-button');
    const task = snapshot;
    if (!task?.taskId || !task.plan || !task.agentEnabled || busy ||
        start.hidden || start.disabled || start.dataset['task'] !== task.taskId ||
        !['awaiting_task_consent', 'recovering'].includes(task.state)) return;
    void withBusy(() => proxy.handler.consentAndRun(task.taskId)).catch(() => {
      if (snapshot?.taskId !== task.taskId) return;
      const error = element('error');
      error.textContent = packText('未能确认执行，请核对任务状态。', 'Unable to confirm. Check task status.', '未能確認執行，請核對任務狀態。');
      error.hidden = false;
    });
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
    element<HTMLInputElement>('model-api-key').value = '';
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
  if (settingsSection === 'reading') void reading.initializePageMethod();
  proxy.callbackRouter.onAskCurrentPage.addListener(
      (tabId: number) => { questions?.askPage(tabId); });
  proxy.callbackRouter.onPageTranslation.addListener(
      (active: boolean) => {
        if (active) questions?.suspend();
        void reading.showPageTranslation(active);
      });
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
  const readingOnly = !settingsMode && launchParameters.get('view') === 'reading';
  const readingPanel = readingOnly && window === window.top && !loadTimeData.getBoolean('isAndroid');
  if (!readingOnly && !settingsMode && !loadTimeData.getBoolean('isAndroid')) {
    questions = initializeQuestions(questionPanel);
  }
  if (readingOnly) {
    document.body.classList.add('reading-workspace-only');
    if (window !== window.top && !loadTimeData.getBoolean('isAndroid')) {
      element('reading-title').textContent =
          packText('阅读来源', 'Reading sources', '閱讀來源');
    }
    activeView = 'reading'; renderView();
    if (readingPanel) {
      // 翻译只依赖当前文档的授权，不等待旧任务面板的快照或初始化。
      main.inert = false;
      element('startup-state').hidden = true;
      proxy.handler.showUI();
    } else {
      const reportHeight = () => { parent.postMessage({type: 'aegis-workspace-height', height: main.getBoundingClientRect().height + 32}, 'chrome://aegis'); };
      new ResizeObserver(reportHeight).observe(main); reportHeight();
    }
    void reading.refresh(Number(launchParameters.get('translate-tab')));
  }
  element('reading-view-button').addEventListener('click', () => {
    activeView = 'reading';
    renderView();
    void reading.refresh();
  });
  if (!readingPanel) {
    const show = (next: TaskSnapshot) => {
      if (!questionPanel) {
        render(next);
        return;
      }
      snapshot = next;
      renderView();
    };
    proxy.callbackRouter.onSnapshotChanged.addListener(show);
    proxy.handler.getSnapshot().then(({snapshot: initial}) => {
      main.inert = false; element('startup-state').hidden = true;
      show(initial);
      if (settingsSection === 'ai' && location.hash === '#api-key') {
        focusDefaultKey();
      }
      if (!settingsMode) {
        proxy.handler.showUI();
        // 设置子页不申请自动焦点，避免与搜索和凭据输入竞争。
        if (window === window.top && activeView === 'task' &&
            document.hasFocus() && document.activeElement === document.body) {
          element(element('question-view').hidden ? 'goal' : 'question-input')
              .focus({preventScroll: true});
        }
      }
      // 只有已消费的一次性原生启动请求才创建新任务。
      if (launchAutoStart && initial.modelConfigured && initial.agentEnabled) {
        element<HTMLButtonElement>('plan-button').click();
      }
    }).catch(showStartupError).finally(observeSettingsHeight);
  }
} catch {
  showStartupError();
  observeSettingsHeight();
}

function focusDefaultKey() {
  element<HTMLDetailsElement>('model-details').open = true;
  requestAnimationFrame(() => {
    const key = element('model-api-key');
    if (!key.checkVisibility()) return;
    key.focus({preventScroll: true});
    key.scrollIntoView({block: 'center'});
  });
}

// 只接受统一设置父页面的定位请求，不接受网页发送的消息。
function handleSettingsSearchMessage(event: MessageEvent) {
  if (event.source !== parent) { return; }
  if (event.origin !== 'chrome://settings') { return; }
  if (event.data?.type === 'aegis-settings-focus') {
    if (settingsSection === 'ai' && event.data.target === 'api-key') {
      focusDefaultKey();
    }
    return;
  }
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
