// Copyright 2026 GCSA
// 内置设置与工作区共用浏览器提供的状态，页面负责展示和用户操作。

import '/strings.m.js';
import {loadTimeData} from 'chrome://resources/js/load_time_data.js';
import {isMac} from 'chrome://resources/js/platform.js';
import './policy_worker.js';
import {initializeMobileSettings} from './mobile_settings.js';
import 'chrome://resources/cr_components/aegis_downloads/aegis_download_panel.js';

import type {AegisDownloadPanelElement} from 'chrome://resources/cr_components/aegis_downloads/aegis_download_panel.js';

import {addWebUiListener, sendWithPromise} from 'chrome://resources/js/cr.js';
import {getRequiredElement} from 'chrome://resources/js/util.js';

interface PrivacyEvent {
  kind: string;
  reason?: string;
  site?: string;
  domain?: string;
  count: number;
  firstTime: number;
  lastTime: number;
  // 旧记录可能只含原因和次数。
  details?: string[];
}

type ModelApiFormat = 'openai'|'anthropic'|'gemini';
type ModelListState = 'idle'|'loading'|'loaded'|'empty'|'error';

interface ModelDraft {
  modelName: string;
}

interface AegisStatus {
  profileAvailable?: boolean;
  enabled: boolean;
  trackerBlocking: boolean;
  phishInterstitial: boolean;
  fingerprintGuard: boolean;
  minerGuard: boolean;
  filterListAutoUpdate: boolean;
  filterListUpdating: boolean;
  filterListHostCount: number;
  filterListLastUpdated: number;
  filterListLastError: string;
  linkSanitize: boolean;
  cookieJanitor: boolean;
  cnameUncloak: boolean;
  cnameUncloakConfigured?: boolean;
  bounceTracking: boolean;
  policyWorker: boolean;
  policyWorkerReady: boolean;
  policyWorkerError: string;
  privacyAi: boolean;
  aiControl?: boolean;
  aiControlAvailable?: boolean;
  aiControlRunning?: boolean;
  aiControlPort?: number;
  aiControlAddress?: string;
  aiControlLoopbackOnly?: boolean;
  aiControlClients?: number;
  browserAgentAvailable?: boolean;
  browserAgentEnabled?: boolean;
  modelProvider?: string;
  modelBaseUrl?: string;
  modelName?: string;
  modelApiKeyConfigured?: boolean;
  modelCredentialState?: string;
  isAndroid?: boolean;
  torrentSupported?: boolean;
  torrentDisclosureAcknowledged?: boolean;
  torrentTaskId?: string;
  recentEvents?: PrivacyEvent[];
  ok?: boolean;
  error?: string;
}

interface PageSnapshot {
  url: string;
  title: string;
  textSample: string;
  passwordFields: number;
  forms: number;
}

interface CapturedSummary {
  ok: boolean;
  error?: string;
  requestId?: string;
  snapshot?: PageSnapshot;
  modelProvider?: string;
  modelBaseUrl?: string;
  modelName?: string;
}

interface PreparedSummary {
  schemaVersion: 1;
  sanitizedSnapshot: PageSnapshot;
  heuristic: {summary: string; bullets: string[]; risks: string[];};
}

declare global {
  interface Window {
    aegisEvaluate?: (requestJson: string) => string;
  }
}

interface SummarizeResult {
  ok: boolean;
  error?: string;
  url?: string;
  summary?: string;
  bullets?: string[];
  risks?: string[];
  backend?: string;
  modelReady?: boolean;
  workerReady?: boolean;
  charsIn?: number;
  charsSent?: number;
  stayedOnDevice?: boolean;
  destination?: string;
}

interface ModelListResult {
  ok: boolean;
  error?: string;
  modelProvider?: string;
  modelBaseUrl?: string;
  modelName?: string;
  modelApiKeyConfigured?: boolean;
  modelCredentialState?: string;
  models?: string[];
}

type ModuleName =
    'trackerBlocking'|'phishInterstitial'|'fingerprintGuard'|'minerGuard'|
    'filterListAutoUpdate'|'linkSanitize'|'cookieJanitor'|'cnameUncloak'|
    'bounceTracking'|'policyWorker'|'privacyAi'|'aiControl'|'browserAgent';

const CUSTOM_MODEL_VALUE = '__custom_model__';
const MODEL_ENDPOINTS: Record<ModelApiFormat, string> = {
  openai: 'https://api.openai.com/v1',
  anthropic: 'https://api.anthropic.com/v1',
  gemini: 'https://generativelanguage.googleapis.com/v1beta',
};
const SENSITIVE_HOST_LABEL_MARKERS = [
  'bank',
  'paypal',
  'alipay',
  'gov',
  'irs',
  'healthcare',
  'hospital',
  'clinic',
];
const modelDrafts = new Map<string, ModelDraft>();
const lastModelEndpoints = new Map<ModelApiFormat, string>();
const configuredCredentials = new Map<string, boolean>();
const credentialStates = new Map<string, string>();
let activeModelFormat: ModelApiFormat = 'openai';
let activeModelBaseUrl = MODEL_ENDPOINTS.openai;
let activeModelContextKey = '';
let modelFormInitialized = false;
let modelFormDirty = false;
let modelFormRevision = 0;
let modelListRequestSerial = 0;
let modelSettingsRequestSerial = 0;
let lastModelStatusSignature = '';
let modelControlsEnabled = false;
let summaryRequestRunning = false;

function checkbox(id: string): HTMLInputElement {
  const el = getRequiredElement(id);
  if (!(el instanceof HTMLInputElement)) {
    throw new Error(`Missing checkbox #${id}`);
  }
  return el;
}

function textField(id: string): HTMLInputElement {
  const el = getRequiredElement(id);
  if (!(el instanceof HTMLInputElement)) {
    throw new Error(`Missing input #${id}`);
  }
  return el;
}

function selectField(id: string): HTMLSelectElement {
  const el = getRequiredElement(id);
  if (!(el instanceof HTMLSelectElement)) {
    throw new Error(`Missing select #${id}`);
  }
  return el;
}

function actionButton(id: string): HTMLButtonElement {
  const el = getRequiredElement(id);
  if (!(el instanceof HTMLButtonElement)) {
    throw new Error(`Missing button #${id}`);
  }
  return el;
}

function workerEvaluate(
    op: 'ping'|'prepareSummary',
    payload: Record<string, unknown> = {}): Record<string, unknown>|null {
  const evaluate = window.aegisEvaluate;
  if (!evaluate) {
    return null;
  }
  try {
    const value =
        JSON.parse(evaluate(JSON.stringify({op, ...payload}))) as unknown;
    return typeof value === 'object' && value !== null ?
        value as Record<string, unknown>:
        null;
  } catch {
    return null;
  }
}

function withRendererPolicyWorkerStatus(status: AegisStatus): AegisStatus {
  if (!status.policyWorker) {
    return {...status, policyWorkerReady: false, policyWorkerError: ''};
  }
  const ping = workerEvaluate('ping');
  const ready = ping?.['ok'] === true && ping?.['worker'] === 'aegis-policy';
  return {
    ...status,
    policyWorkerReady: ready,
    policyWorkerError: ready ? '' : 'renderer policy worker ping failed',
  };
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) &&
      value.every((item) => typeof item === 'string');
}

function hasExactKeys(value: Record<string, unknown>, keys: string[]): boolean {
  const actual = Object.keys(value).sort();
  return actual.length === keys.length &&
      actual.every((key, index) => key === keys[index]);
}

function parsePreparedSummary(value: Record<string, unknown>|null):
    PreparedSummary|null {
  if (!value || value['schemaVersion'] !== 1 ||
      !hasExactKeys(
          value, ['heuristic', 'sanitizedSnapshot', 'schemaVersion'])) {
    return null;
  }
  const snapshot = value['sanitizedSnapshot'];
  const heuristic = value['heuristic'];
  if (typeof snapshot !== 'object' || snapshot === null ||
      typeof heuristic !== 'object' || heuristic === null) {
    return null;
  }
  const safe = snapshot as Record<string, unknown>;
  const local = heuristic as Record<string, unknown>;
  if (!hasExactKeys(
          safe, ['forms', 'passwordFields', 'textSample', 'title', 'url']) ||
      !hasExactKeys(local, ['bullets', 'risks', 'summary']) ||
      typeof safe['url'] !== 'string' || typeof safe['title'] !== 'string' ||
      typeof safe['textSample'] !== 'string' ||
      typeof safe['passwordFields'] !== 'number' ||
      typeof safe['forms'] !== 'number' ||
      typeof local['summary'] !== 'string' ||
      !isStringArray(local['bullets']) || !isStringArray(local['risks'])) {
    return null;
  }
  return value as unknown as PreparedSummary;
}

function localeCode(): 'zh-CN'|'zh-TW'|'en' {
  const lang = document.documentElement.lang || 'zh-CN';
  if (/^zh[-_](?:TW|HK|MO|Hant)/i.test(lang)) {
    return 'zh-TW';
  }
  return lang.startsWith('zh') ? 'zh-CN' : 'en';
}

function formatMeta(status: AegisStatus): string {
  const lang = document.documentElement.lang || 'zh-CN';
  const count = status.filterListHostCount || 0;
  const zh = lang.startsWith('zh');
  if (!status.filterListLastUpdated) {
    if (count) {
      return settingsText('内置过滤规则可用，尚无在线更新记录。', 'Built-in rules are available; no online update recorded yet.', '內建過濾規則可用，尚無線上更新記錄。');
    }
    return zh ? (/^zh[-_](?:TW|HK|MO|Hant)/i.test(document.documentElement.lang) ? '尚未下載過濾列表。' : '尚未下载过滤列表。') : 'No compiled filter list yet.';
  }
  const when = new Date(status.filterListLastUpdated * 1000).toLocaleString();
  const err = status.filterListLastError ?
      (zh ? (/^zh[-_](?:TW|HK|MO|Hant)/i.test(document.documentElement.lang) ? ` 上次錯誤：${status.filterListLastError}` : ` 上次错误：${status.filterListLastError}`) :
            ` Last error: ${status.filterListLastError}`) :
      '';
  return settingsText('最后成功更新：', 'Last successful update: ', '最後成功更新：') + when + err;
}

function formatPrivacyMeta(status: AegisStatus): string {
  const lang = document.documentElement.lang || 'zh-CN';
  const zh = lang.startsWith('zh');
  if (!status.privacyAi) {
    return zh ? (/^zh[-_](?:TW|HK|MO|Hant)/i.test(document.documentElement.lang) ? '隱私摘要已關閉。' : '隐私摘要已关闭。') : 'Privacy summary is off.';
  }
  if (status.policyWorkerReady) {
    const format = normalizeModelApiFormat(status.modelProvider);
    const endpoint = status.modelBaseUrl || MODEL_ENDPOINTS[format];
    const model = status.modelName ? ` · ${status.modelName}` : '';
    const name = modelApiFormatLabel(format);
    if (isLocalModelEndpoint(endpoint)) {
      return zh ? (/^zh[-_](?:TW|HK|MO|Hant)/i.test(document.documentElement.lang) ? `本機服務：${name}${model}` : `本机服务：${name}${model}`) :
                  `Local service: ${name}${model}`;
    }
    return zh ? (/^zh[-_](?:TW|HK|MO|Hant)/i.test(document.documentElement.lang) ? `遠端 API 格式：${name}${model}` : `远程 API 格式：${name}${model}`) :
                `Remote API format: ${name}${model}`;
  }
  const err = status.policyWorkerError ? ` (${status.policyWorkerError})` : '';
  return zh ? (/^zh[-_](?:TW|HK|MO|Hant)/i.test(document.documentElement.lang) ? `本地隱私處理暫不可用，無法生成摘要。${err}` : `本地隐私处理暂不可用，无法生成摘要。${err}`) :
              `Local privacy processing is unavailable; summaries cannot be generated.${err}`;
}

function fillOverview(status: AegisStatus) {
  const zh = (document.documentElement.lang || 'zh-CN').startsWith('zh');
  const events = status.recentEvents || [];
  let blocked = 0;
  let links = 0;
  let storage = 0;
  for (const event of events) {
    const count = Number.isFinite(event.count) ? Math.max(0, event.count) : 0;
    if (event.kind === 'block' || event.kind === 'phish') {
      blocked += count;
    } else if (event.kind === 'param') {
      links += count;
    } else if (event.kind === 'cookie' || event.kind === 'bounce') {
      storage += count;
    }
  }
  getRequiredElement('overview-blocked').textContent = String(blocked);
  getRequiredElement('overview-links').textContent = String(links);
  getRequiredElement('overview-storage').textContent = String(storage);

  const dot = getRequiredElement('health-dot');
  const state = getRequiredElement('health-state');
  if (!status.enabled) {
    dot.dataset['state'] = 'off';
    state.textContent = zh ? (/^zh[-_](?:TW|HK|MO|Hant)/i.test(document.documentElement.lang) ? 'Aegis 總體防護已關閉' : 'Aegis 总体防护已关闭') : 'Aegis protection is off';
    return;
  }
  const policyUnavailable = status.policyWorker && !status.policyWorkerReady;
  const minerObserved = events.some((event) => event.kind === 'miner');
  if (status.minerGuard && minerObserved) {
    dot.dataset['state'] = 'warning';
    state.textContent = zh ?
        (/^zh[-_](?:TW|HK|MO|Hant)/i.test(document.documentElement.lang) ? '本次會話曾有頁面符合挖礦風險組合規則（歷史提醒，未阻斷）' : '本次会话曾有页面符合挖矿风险组合规则（历史提醒，未阻断）') :
        'A page in this session matched the mining-risk rule (prior observe-only alert)';
    return;
  }
  if (status.filterListLastError || policyUnavailable) {
    dot.dataset['state'] = 'warning';
    state.textContent = zh ?
        (/^zh[-_](?:TW|HK|MO|Hant)/i.test(document.documentElement.lang) ? '核心防護執行中，部分能力需注意' : '核心防护运行中，部分能力需注意') :
        'Core protection active; some features need attention';
    return;
  }
  dot.dataset['state'] = 'ok';
  state.textContent = zh ? (/^zh[-_](?:TW|HK|MO|Hant)/i.test(document.documentElement.lang) ? 'Aegis 防護正在執行' : 'Aegis 防护正在运行') : 'Aegis protection is active';
}

function normalizeModelApiFormat(value?: string): ModelApiFormat {
  if (value === 'anthropic' || value === 'gemini') {
    return value;
  }
  return 'openai';
}

function modelApiFormatLabel(format: ModelApiFormat): string {
  const lang = document.documentElement.lang || 'zh-CN';
  const suffix = /^zh[-_](?:TW|HK|MO|Hant)/i.test(lang) ? '相容' :
      lang.startsWith('zh')                                           ? '兼容' :
                              'compatible';
  if (format === 'openai') {
    return `OpenAI ${suffix}`;
  }
  if (format === 'anthropic') {
    return lang.startsWith('zh') ? `Claude（Anthropic）${suffix}` :
                                   'Anthropic (Claude) compatible';
  }
  return `Gemini ${suffix}`;
}

function normalizeModelEndpoint(endpoint: string): string {
  const trimmed = endpoint.trim();
  try {
    const url = new URL(trimmed);
    url.hash = '';
    return url.toString().replace(/\/+$/, '');
  } catch {
    return trimmed.replace(/\/+$/, '');
  }
}

function modelContextKey(format: ModelApiFormat, endpoint: string): string {
  return `${format}\n${normalizeModelEndpoint(endpoint)}`;
}

function isLocalModelEndpoint(endpoint: string): boolean {
  try {
    const url = new URL(endpoint);
    if ((url.protocol !== 'http:' && url.protocol !== 'https:') ||
        url.username || url.password || url.search || url.hash ||
        url.port === '0') {
      return false;
    }
    const host = url.hostname.replace(/^\[|\]$/g, '');
    if (host === '::1') {
      return true;
    }
    const octets = host.split('.');
    return octets.length === 4 && octets[0] === '127' &&
        octets.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255);
  } catch {
    return false;
  }
}

function modelListPlaceholder(state: ModelListState): string {
  const lang = document.documentElement.lang || 'zh-CN';
  const zh = lang.startsWith('zh');
  if (state === 'loading') {
    return zh ? (/^zh[-_](?:TW|HK|MO|Hant)/i.test(document.documentElement.lang) ? '正在載入模型…' : '正在加载模型…') : 'Loading models…';
  }
  if (state === 'loaded') {
    return zh ? (/^zh[-_](?:TW|HK|MO|Hant)/i.test(document.documentElement.lang) ? '請選擇模型' : '请选择模型') : 'Select a model';
  }
  if (state === 'empty') {
    return zh ? (/^zh[-_](?:TW|HK|MO|Hant)/i.test(document.documentElement.lang) ? '未返回可用模型' : '未返回可用模型') : 'No models returned';
  }
  if (state === 'error') {
    return zh ? (/^zh[-_](?:TW|HK|MO|Hant)/i.test(document.documentElement.lang) ? '模型載入失敗' : '模型加载失败') : 'Model loading failed';
  }
  return zh ? (/^zh[-_](?:TW|HK|MO|Hant)/i.test(document.documentElement.lang) ? '尚未載入模型' : '尚未加载模型') : 'Models not loaded';
}

function updateCustomModelVisibility() {
  const custom = selectField('model-select').value === CUSTOM_MODEL_VALUE;
  getRequiredElement('model-custom-field').hidden = !custom;
}

function fillModelList(
    models: string[], selectedModel: string, state: ModelListState = 'idle') {
  const select = selectField('model-select');
  const uniqueModels = Array.from(new Set(
      models.map((name) => name.trim()).filter((name) => name.length > 0)));
  uniqueModels.sort((left, right) => left.localeCompare(right));
  const selectedModelIsListed = uniqueModels.includes(selectedModel);

  const placeholder = document.createElement('option');
  placeholder.value = '';
  placeholder.disabled = true;
  placeholder.textContent = modelListPlaceholder(state);
  select.replaceChildren(placeholder);
  for (const name of uniqueModels) {
    const option = document.createElement('option');
    option.value = name;
    option.textContent = name;
    select.appendChild(option);
  }
  const custom = document.createElement('option');
  custom.value = CUSTOM_MODEL_VALUE;
  custom.textContent =
      (document.documentElement.lang || 'zh-CN').startsWith('zh') ?
      (localeCode() === 'zh-TW' ? '自訂模型…' : '自定义模型…') :
      'Custom model…';
  select.appendChild(custom);
  select.value = selectedModelIsListed ? selectedModel : '';
  if (selectedModel && !selectedModelIsListed) {
    select.value = CUSTOM_MODEL_VALUE;
    textField('model-custom').value = selectedModel;
  }
  updateCustomModelVisibility();
}

function selectedModelName(): string {
  const selected = selectField('model-select').value;
  return selected === CUSTOM_MODEL_VALUE ?
      textField('model-custom').value.trim() :
      selected.trim();
}

function rememberModelDraft() {
  if (!modelFormInitialized || !activeModelContextKey) {
    return;
  }
  modelDrafts.set(activeModelContextKey, {modelName: selectedModelName()});
  lastModelEndpoints.set(activeModelFormat, activeModelBaseUrl);
}

function activateModelContext(
    format: ModelApiFormat, baseUrl: string, modelName?: string) {
  activeModelFormat = format;
  activeModelBaseUrl = baseUrl.trim();
  activeModelContextKey = modelContextKey(format, activeModelBaseUrl);
  lastModelEndpoints.set(format, activeModelBaseUrl);
  if (modelName !== undefined) {
    modelDrafts.set(activeModelContextKey, {modelName});
  }
  selectField('model-provider').value = format;
  textField('model-endpoint').value = activeModelBaseUrl;
  textField('model-api-key').value = '';
  textField('model-custom').value = '';
  const draft = modelDrafts.get(activeModelContextKey);
  fillModelList([], draft?.modelName || '', 'idle');
}

function markModelFormChanged() {
  modelFormDirty = true;
  modelFormRevision += 1;
}

function renderCredentialState() {
  const state = getRequiredElement('model-api-key-state');
  const zh = (document.documentElement.lang || 'zh-CN').startsWith('zh');
  const typed = textField('model-api-key').value.length > 0;
  const contextKey =
      modelContextKey(activeModelFormat, textField('model-endpoint').value);
  const configured = configuredCredentials.get(contextKey) === true;
  const detail = credentialStates.get(contextKey)?.trim();
  if (typed) {
    state.textContent = zh ?
        (/^zh[-_](?:TW|HK|MO|Hant)/i.test(document.documentElement.lang) ? '將使用新輸入的 API 金鑰；儲存成功後不會回顯。' : '将使用新输入的 API 密钥；保存成功后不会回显。') :
        'The new API key will be used and will not be shown after saving.';
    return;
  }
  if (configured) {
    state.textContent = zh ?
        (/^zh[-_](?:TW|HK|MO|Hant)/i.test(document.documentElement.lang) ? `當前 API 格式與地址已配置金鑰且不會回顯${
            detail ? ` · ${detail}` : ''}` : `当前 API 格式与地址已配置密钥且不会回显${
            detail ? ` · ${detail}` : ''}`) :
        `A key is configured for this API format and endpoint and is hidden${
            detail ? ` · ${detail}` : ''}`;
    return;
  }
  state.textContent = zh ?
      (/^zh[-_](?:TW|HK|MO|Hant)/i.test(document.documentElement.lang) ? '尚未配置 API 金鑰；是否需要金鑰取決於所選服務。' : '尚未配置 API 密钥；是否需要密钥取决于所选服务。') :
      'No API key is configured. Key requirements depend on the selected service.';
}

function updateModelFormatPresentation() {
  const endpoint = textField('model-endpoint');
  const local = isLocalModelEndpoint(endpoint.value);
  const formatName = modelApiFormatLabel(activeModelFormat);
  endpoint.readOnly = false;
  endpoint.placeholder = MODEL_ENDPOINTS[activeModelFormat];
  getRequiredElement('model-api-key-field').hidden = false;
  actionButton('model-key-clear').hidden = false;
  const note = getRequiredElement('model-data-note');
  const zh = (document.documentElement.lang || 'zh-CN').startsWith('zh');
  note.textContent = local ?
      (zh ? (/^zh[-_](?:TW|HK|MO|Hant)/i.test(document.documentElement.lang) ? `在本機處理，使用 ${formatName}；` +
               '是否需要 API 金鑰取決於服務，儲存後不回顯。' : `在本机处理，使用 ${formatName}；` +
               '是否需要 API 密钥取决于服务，保存后不回显。') :
            `Processing on this device using ${formatName}; ` +
               'key requirements depend on the service. Saved keys are hidden.') :
      (zh ? (/^zh[-_](?:TW|HK|MO|Hant)/i.test(document.documentElement.lang) ? `脫敏後的頁面文字會發往當前地址，使用 ${formatName}；` +
               '是否需要 API 金鑰取決於服務，儲存後不回顯。' : `脱敏后的页面文本会发往当前地址，使用 ${formatName}；` +
               '是否需要 API 密钥取决于服务，保存后不回显。') :
            `Redacted page text is sent to the current endpoint using ${
                formatName}; key requirements depend on the service. Saved keys are hidden.`);
  renderCredentialState();
  updateCustomModelVisibility();
}

function updateModelControlAvailability() {
  const available = modelControlsEnabled;
  selectField('model-provider').disabled = !available;
  textField('model-endpoint').disabled = !available;
  textField('model-api-key').disabled = !available;
  selectField('model-select').disabled = !available;
  textField('model-custom').disabled = !available;
  actionButton('model-load').disabled = !available;
  actionButton('model-save').disabled = !available;
  actionButton('model-key-clear').disabled = !available;
}

function modelStatusSignature(status: AegisStatus): string {
  const format = normalizeModelApiFormat(status.modelProvider);
  return [
    format,
    normalizeModelEndpoint(status.modelBaseUrl || MODEL_ENDPOINTS[format]),
    status.modelName || '',
    status.modelApiKeyConfigured ? '1' : '0',
    status.modelCredentialState || '',
  ].join('\n');
}

function applyModelStatus(status: AegisStatus, force = false) {
  const format = normalizeModelApiFormat(status.modelProvider);
  const baseUrl = (status.modelBaseUrl || MODEL_ENDPOINTS[format]).trim();
  const modelName = (status.modelName || '').trim();
  const contextKey = modelContextKey(format, baseUrl);
  configuredCredentials.set(contextKey, !!status.modelApiKeyConfigured);
  credentialStates.set(contextKey, status.modelCredentialState || '');
  const signature = modelStatusSignature(status);
  if (modelFormInitialized && !force && modelFormDirty) {
    if (contextKey === activeModelContextKey) {
      renderCredentialState();
    }
    return;
  }
  if (modelFormInitialized && !force &&
      signature === lastModelStatusSignature) {
    return;
  }

  activateModelContext(format, baseUrl, modelName);
  modelFormInitialized = true;
  modelFormDirty = false;
  modelFormRevision += 1;
  lastModelStatusSignature = signature;
  updateModelFormatPresentation();
}

function formatModelStatus(result: ModelListResult): string {
  const zh = (document.documentElement.lang || 'zh-CN').startsWith('zh');
  const format =
      normalizeModelApiFormat(result.modelProvider || activeModelFormat);
  const name = modelApiFormatLabel(format);
  if (!result.ok) {
    const error = result.error ? ` (${result.error})` : '';
    return zh ? (/^zh[-_](?:TW|HK|MO|Hant)/i.test(document.documentElement.lang) ? `${name} 模型載入失敗${error}` : `${name} 模型加载失败${error}`) :
                `Failed to load ${name} models${error}`;
  }
  const count = result.models?.length || 0;
  if (count === 0) {
    return zh ?
        (/^zh[-_](?:TW|HK|MO|Hant)/i.test(document.documentElement.lang) ? `當前地址已按 ${name} 連線，但未返回可用模型。` : `当前地址已按 ${name} 连接，但未返回可用模型。`) :
        `The current endpoint connected as ${name}, but returned no models.`;
  }
  return zh ? (/^zh[-_](?:TW|HK|MO|Hant)/i.test(document.documentElement.lang) ? `已從當前地址按 ${name} 載入 ${count} 個模型。` : `已从当前地址按 ${name} 加载 ${count} 个模型。`) :
              `Loaded ${count} models from the current endpoint as ${name}.`;
}

interface ModelFormSnapshot {
  format: ModelApiFormat;
  baseUrl: string;
  contextKey: string;
  modelName: string;
  revision: number;
}

function captureModelFormSnapshot(): ModelFormSnapshot {
  const baseUrl = textField('model-endpoint').value.trim();
  return {
    format: activeModelFormat,
    baseUrl,
    contextKey: modelContextKey(activeModelFormat, baseUrl),
    modelName: selectedModelName(),
    revision: modelFormRevision,
  };
}

function isCurrentModelSnapshot(snapshot: ModelFormSnapshot): boolean {
  const current = captureModelFormSnapshot();
  return current.format === snapshot.format &&
      current.baseUrl === snapshot.baseUrl &&
      current.contextKey === snapshot.contextKey &&
      current.modelName === snapshot.modelName &&
      current.revision === snapshot.revision;
}

function settingsText(zh: string, en: string, tw: string) {
  return localeCode() === 'en' ? en : localeCode() === 'zh-TW' ? tw : zh;
}
// macOS 已验证按顶层站点隔离。两档策略沿用原有布尔设置。
function initializeFingerprintMode() {
  if (!isMac) return;
  const selector = document.createElement('select');
  selector.id = 'fingerprint';
  selector.setAttribute('aria-labelledby', 'fingerprint-label');
  selector.setAttribute('aria-describedby', 'fingerprint-hint');
  selector.add(new Option(settingsText('按站点隔离（推荐）', 'Isolate by site (recommended)', '按網站隔離（建議）'), 'site'));
  selector.add(new Option(settingsText('关闭', 'Off', '關閉'), 'off'));
  getRequiredElement('fingerprint-hint').textContent = settingsText(
      '按站点分别保护画布和音频等部分设备特征。重新加载网页后生效。',
      'Protects selected device characteristics, including canvas and audio, separately for each site. Reload pages to apply.',
      '按網站分別保護畫布和音訊等部分裝置特徵。重新載入網頁後生效。');
  checkbox('fingerprint').replaceWith(selector);
}

type ToggleControl = HTMLInputElement|HTMLSelectElement;

function toggleValue(el: ToggleControl): boolean {
  return el instanceof HTMLSelectElement ? el.value === 'site' : el.checked;
}

function setToggleValue(id: string, enabled: boolean) {
  const el = getRequiredElement<ToggleControl>(id);
  if (el instanceof HTMLSelectElement) {
    el.value = enabled ? 'site' : 'off';
  } else {
    el.checked = enabled;
  }
}

const pendingToggles = new Map<string, boolean>();
let latestStatus: AegisStatus|undefined;
let toolsStartingAt = 0;
let toolsPoll = 0;
function toggleStatus(id: string): HTMLElement {
  let status = document.getElementById(id + '-feedback');
  if (!status) {
    status = document.createElement('p'); status.id = id + '-feedback'; status.className = 'setting-feedback';
    status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite');
    const label = getRequiredElement(id).closest('label');
    if (!label) throw Error('缺少设置标签：' + id);
    label.after(status);
  }
  return status;
}
function showDependencies(status: AegisStatus) {
  const warning = toggleStatus('cname-uncloak');
  if ((status.cnameUncloakConfigured ?? status.cnameUncloak) && !status.trackerBlocking) {
    warning.textContent = settingsText('已保存，当前未生效：需要开启跟踪器拦截。', 'Saved, but inactive: tracker blocking is required.', '已儲存，目前未生效：需要開啟追蹤器攔截。');
    const link = document.createElement('button'); link.type = 'button';
    link.textContent = settingsText('查看跟踪器拦截', 'Go to tracker blocking', '查看追蹤器攔截');
    link.addEventListener('click', () => { checkbox('tracker').scrollIntoView({block: 'center'}); checkbox('tracker').focus(); }); warning.append(link);
    warning.dataset['dependency'] = 'true';
  } else if (warning.dataset['dependency']) { warning.textContent = ''; delete warning.dataset['dependency']; }
}
function applyStatus(status: AegisStatus) {
  status = withRendererPolicyWorkerStatus(status);
  latestStatus = status;
  checkbox('tracker').checked = status.trackerBlocking;
  checkbox('phish').checked = status.phishInterstitial;
  setToggleValue('fingerprint', status.fingerprintGuard);
  checkbox('miner-guard').checked = status.minerGuard;
  checkbox('link-sanitize').checked = status.linkSanitize;
  checkbox('cookie-janitor').checked = status.cookieJanitor;
  checkbox('cname-uncloak').checked =
      status.cnameUncloakConfigured ?? status.cnameUncloak;
  checkbox('bounce-tracking').checked = status.bounceTracking;
  checkbox('policy-worker').checked = status.policyWorker;
  checkbox('privacy-ai').checked = status.privacyAi;
  const android = !!status.isAndroid;
  getRequiredElement('enhancement-navigation').hidden = android;
  getRequiredElement('enhancement-link').textContent = localeCode() === 'en' ? 'Website enhancements and scripts' : localeCode() === 'zh-TW' ? '網站增強與腳本' : '网站增强与用户脚本';
  getRequiredElement('markdown-link').textContent = localeCode() === 'en' ? 'Markdown reader' : localeCode() === 'zh-TW' ? 'Markdown 閱讀' : 'Markdown 阅读';
  modelControlsEnabled = status.privacyAi;
  const modelFields = document.getElementById('model-fields');
  if (modelFields instanceof HTMLElement) {
    modelFields.hidden = false;
  }
  const aiSection = document.getElementById('ai-control-section');
  if (aiSection instanceof HTMLElement) {
    aiSection.hidden = android;
  }
  actionButton('model-load').hidden = false;
  actionButton('model-save').hidden = false;
  actionButton('model-key-clear').hidden = false;
  applyModelStatus(status);
  updateModelFormatPresentation();
  updateModelControlAvailability();
  if (!android) {
    fillAiControl(status);
  }
  fillBrowserAgent(status);
  checkbox('filter-auto').checked = status.filterListAutoUpdate;
  for (const [id, value] of pendingToggles) setToggleValue(id, value);
  showDependencies(status);
  getRequiredElement('filter-meta').textContent = formatMeta(status);
  getRequiredElement('filter-details-label').textContent = settingsText('规则详情', 'Rule details', '規則詳情');
  getRequiredElement('filter-count-detail').textContent = settingsText('已载入的主机规则：', 'Loaded host rules: ', '已載入的主機規則：') + (status.filterListHostCount || 0);
  getRequiredElement('privacy-meta').textContent = formatPrivacyMeta(status);
  fillOverview(status);
  fillActivityLog(status.recentEvents || []);
  actionButton('filter-update').disabled = status.filterListUpdating;
  actionButton('summarize').disabled =
      summaryRequestRunning || !status.privacyAi || !status.policyWorkerReady;
  if (status.profileAvailable === false) {
    document
        .querySelectorAll<HTMLInputElement|HTMLButtonElement|
                          HTMLSelectElement|HTMLTextAreaElement>(
            'input, button, select, textarea')
        .forEach(control => control.disabled = true);
    showResult(status.error ||
               (document.documentElement.lang.startsWith('zh') ?
                    (localeCode() === 'zh-TW' ? '目前瀏覽器設定不支援 Aegis。' : '当前浏览器配置不支持 Aegis。') :
                    'Aegis is unavailable for this browser profile.'));
  }
}

async function setModule(module: ModuleName, enabled: boolean) {
  const status: AegisStatus =
      await requestSettings('setModuleEnabled', module, enabled);
  applyStatus(status);
  if (status.ok === false) throw new Error(status.error || '设置未保存');
}

function bindToggle(id: string, module: ModuleName) {
  const el = getRequiredElement<ToggleControl>(id);
  el.addEventListener('change', () => {
    const requested = toggleValue(el);
    el.disabled = true; pendingToggles.set(id, requested);
    toggleStatus(id).textContent = settingsText('保存中…', 'Saving…', '儲存中…');
    void setModule(module, requested).then(() => {
      toggleStatus(id).textContent = settingsText('已保存。', 'Saved.', '已儲存。') + (['fingerprint', 'cookie-janitor'].includes(id) ? settingsText('对重新加载的网页生效。', 'Applies when a page is reloaded.', '對重新載入的網頁生效。') : '');
    }).catch(() => {
      setToggleValue(id, !requested);
      toggleStatus(id).textContent = settingsText('保存失败，已恢复原值，请重试。', 'Save failed; the previous value is restored. Retry.', '儲存失敗，已還原原值，請重試。');
    }).finally(() => {
      pendingToggles.delete(id); el.disabled = latestStatus?.profileAvailable === false || (id === 'ai-control' && latestStatus?.aiControlAvailable === false);
      if (latestStatus) showDependencies(latestStatus);
    });
  });
}

function showResult(text: string) {
  const section = document.body.dataset['settings'];
  const el = getRequiredElement(section && section !== 'ai' ?
      'settings-result' : 'privacy-result');
  el.hidden = false;
  el.textContent = text;
}

function siteFromUrl(value: string): string {
  try {
    const url = new URL(value);
    return url.hostname || url.origin;
  } catch {
    return document.documentElement.lang.startsWith('zh') ? (localeCode() === 'zh-TW' ? '目前頁面' : '当前页面') :
                                                            'current page';
  }
}

function apiFormatFromBackend(value?: string): ModelApiFormat|null {
  if (value === 'openai' || value === 'anthropic' || value === 'gemini') {
    return value;
  }
  return null;
}

function summaryBackendLabel(value: string|undefined, zh: boolean): string {
  const format = apiFormatFromBackend(value);
  if (format) {
    return modelApiFormatLabel(format);
  }
  if (value === 'heuristic') {
    return zh ? (/^zh[-_](?:TW|HK|MO|Hant)/i.test(document.documentElement.lang) ? '本地文字摘要' : '本地文字摘要') : 'Local text summary';
  }
  return value ? (zh ? (/^zh[-_](?:TW|HK|MO|Hant)/i.test(document.documentElement.lang) ? '相容 API' : '兼容 API') : 'Compatible API') :
                 (zh ? (/^zh[-_](?:TW|HK|MO|Hant)/i.test(document.documentElement.lang) ? '未知' : '未知') : 'Unknown');
}

function summaryErrorLabel(value: string, zh: boolean): string {
  if (!zh) {
    return value;
  }
  if (value === 'model request timed out') {
    return localeCode() === 'zh-TW' ? '模型請求逾時' : '模型请求超时';
  }
  if (value === 'model request already in progress') {
    return localeCode() === 'zh-TW' ? '已有模型請求正在進行' : '已有模型请求正在进行';
  }
  if (value.startsWith('model network request failed')) {
    return value.replace('model network request failed', localeCode() === 'zh-TW' ? '模型網路請求失敗' : '模型网络请求失败');
  }
  if (value === 'model summary blocked: sensitive host label') {
    return localeCode() === 'zh-TW' ? '偵測到敏感網站，已略過模型呼叫' : '检测到敏感站点，已跳过模型调用';
  }
  if (value === 'model summary blocked: password field detected') {
    return localeCode() === 'zh-TW' ? '偵測到密碼欄位，已略過模型呼叫' : '检测到密码字段，已跳过模型调用';
  }
  return value;
}

function formatSummary(result: SummarizeResult, status: AegisStatus): string {
  const lang = document.documentElement.lang || 'zh-CN';
  const zh = lang.startsWith('zh');
  if (!result.ok) {
    return result.error || 'error';
  }
  const configuredFormat = normalizeModelApiFormat(status.modelProvider);
  const backendFormat = apiFormatFromBackend(result.backend);
  const remoteAttempted = result.stayedOnDevice === false;
  const modelAttempted =
      (result.charsSent || 0) > 0 && result.destination !== 'local';
  const usedFormat =
      backendFormat || (modelAttempted ? configuredFormat : null);
  const location = result.stayedOnDevice === true ?
      (zh ? (/^zh[-_](?:TW|HK|MO|Hant)/i.test(document.documentElement.lang) ? '本機處理 · 未出網' : '本机处理 · 未出网') : 'On-device · did not leave this computer') :
      result.stayedOnDevice === false ?
      (zh ? (/^zh[-_](?:TW|HK|MO|Hant)/i.test(document.documentElement.lang) ? '遠端處理 · 脫敏文字已出網' : '远程处理 · 脱敏文本已出网') :
            'Remote processing · redacted text left this device') :
      (zh ? (/^zh[-_](?:TW|HK|MO|Hant)/i.test(document.documentElement.lang) ? '處理位置未知' : '处理位置未知') : 'Processing location unknown');
  const format = usedFormat ? modelApiFormatLabel(usedFormat) :
                              (zh ? (/^zh[-_](?:TW|HK|MO|Hant)/i.test(document.documentElement.lang) ? '本地文書處理' : '本地文字处理') : 'On-device heuristic');
  const lines = [
    location,
    (zh ? (/^zh[-_](?:TW|HK|MO|Hant)/i.test(document.documentElement.lang) ? 'API 格式：' : 'API 格式：') : 'API format: ') + format,
    (zh ? (/^zh[-_](?:TW|HK|MO|Hant)/i.test(document.documentElement.lang) ? '後端：' : '后端：') : 'Backend: ') +
        (result.backend === 'heuristic' && modelAttempted ?
             (zh ? (/^zh[-_](?:TW|HK|MO|Hant)/i.test(document.documentElement.lang) ? '本地文字摘要（模型呼叫失敗後降級）' : '本地文字摘要（模型调用失败后降级）') :
                   'Heuristic summary (fallback after model failure)') :
             summaryBackendLabel(result.backend, zh)),
  ];
  if (usedFormat && status.modelName) {
    lines.push((zh ? (/^zh[-_](?:TW|HK|MO|Hant)/i.test(document.documentElement.lang) ? '模型：' : '模型：') : 'Model: ') + status.modelName);
  }
  const destination =
      result.destination || (remoteAttempted ? status.modelBaseUrl : 'local');
  lines.push(
      (zh ? (/^zh[-_](?:TW|HK|MO|Hant)/i.test(document.documentElement.lang) ? '目標：' : '目标：') : 'Destination: ') +
      (destination === 'local' ? (zh ? (/^zh[-_](?:TW|HK|MO|Hant)/i.test(document.documentElement.lang) ? '本機' : '本机') : 'On-device') :
                                 (destination || '—')));
  if (result.charsIn) {
    lines.push(
        (zh ? (/^zh[-_](?:TW|HK|MO|Hant)/i.test(document.documentElement.lang) ? '處理字數：' : '处理字数：') : 'Characters read: ') + String(result.charsIn));
  }
  if (result.charsSent) {
    lines.push(
        (zh ? (/^zh[-_](?:TW|HK|MO|Hant)/i.test(document.documentElement.lang) ? '發給模型：' : '发给模型：') : 'Sent to model: ') + String(result.charsSent));
  }
  lines.push('');
  if (result.url) {
    lines.push((zh ? (/^zh[-_](?:TW|HK|MO|Hant)/i.test(document.documentElement.lang) ? '來源站點：' : '来源站点：') : 'Source site: ') + siteFromUrl(result.url));
  }
  if (result.summary) {
    lines.push(result.summary);
  }
  for (const b of result.bullets || []) {
    lines.push(`• ${b}`);
  }
  for (const r of result.risks || []) {
    lines.push(`! ${r}`);
  }
  if (result.error) {
    lines.push(
        (zh ? (/^zh[-_](?:TW|HK|MO|Hant)/i.test(document.documentElement.lang) ? '降級原因：' : '降级原因：') : 'Fallback reason: ') +
        summaryErrorLabel(result.error, zh));
  }
  return lines.filter((line, i, arr) => line !== '' || arr[i - 1] !== '')
      .join('\n');
}

function isSensitiveSummarySource(snapshot: PageSnapshot): boolean {
  if (snapshot.passwordFields > 0) {
    return true;
  }
  try {
    const url = new URL(snapshot.url);
    if ((url.protocol !== 'http:' && url.protocol !== 'https:') ||
        !url.hostname) {
      return true;
    }
    return url.hostname.toLowerCase().split('.').some(
        (label) => SENSITIVE_HOST_LABEL_MARKERS.some(
            (marker) => label.includes(marker)));
  } catch {
    return true;
  }
}

async function confirmSummaryPreview(
    captured: CapturedSummary, prepared: PreparedSummary,
    status: AegisStatus): Promise<boolean> {
  if (!captured.snapshot) {
    return false;
  }
  const dialog = getRequiredElement('summary-preview');
  if (!(dialog instanceof HTMLDialogElement)) {
    return false;
  }
  const zh = (document.documentElement.lang || 'zh-CN').startsWith('zh');
  const format = normalizeModelApiFormat(status.modelProvider);
  const endpoint = status.modelBaseUrl || MODEL_ENDPOINTS[format];
  const model = status.modelName || (zh ? (/^zh[-_](?:TW|HK|MO|Hant)/i.test(document.documentElement.lang) ? '未選擇模型' : '未选择模型') : 'No model selected');
  const local = isLocalModelEndpoint(endpoint);
  const formatName = modelApiFormatLabel(format);
  let destination: string;
  if (isSensitiveSummarySource(captured.snapshot)) {
    destination = zh ?
        (/^zh[-_](?:TW|HK|MO|Hant)/i.test(document.documentElement.lang) ? `敏感頁面：強制本機處理 · API 格式：本地文書處理 · 模型：不呼叫` +
            `（已配置 ${formatName} · ${model}）· 目標：本機；不傳送到外網。` : `敏感页面：强制本机处理 · API 格式：本地文字处理 · 模型：不调用` +
            `（已配置 ${formatName} · ${model}）· 目标：本机；不发送到外网。`) :
        `Sensitive page: forced on-device · API format: on-device heuristic · ` +
            `Model: not used (configured ${formatName} · ${model}) · ` +
            'Destination: on-device; nothing is sent remotely.';
  } else if (local) {
    destination = zh ?
        (/^zh[-_](?:TW|HK|MO|Hant)/i.test(document.documentElement.lang) ? `本機處理 · API 格式：${formatName} · 模型：${model} · ` +
            `目標：${endpoint}` : `本机处理 · API 格式：${formatName} · 模型：${model} · ` +
            `目标：${endpoint}`) :
        `On-device · API format: ${formatName} · Model: ${model} · ` +
            `Destination: ${endpoint}`;
  } else {
    destination = zh ?
        (/^zh[-_](?:TW|HK|MO|Hant)/i.test(document.documentElement.lang) ? `遠端處理 · API 格式：${formatName} · 模型：${model} · ` +
            `目標：${endpoint}；僅傳送脫敏文字。` : `远程处理 · API 格式：${formatName} · 模型：${model} · ` +
            `目标：${endpoint}；仅发送脱敏文本。`) :
        `Remote · API format: ${formatName} · Model: ${model} · ` +
            `Destination: ${endpoint}; only redacted text is sent.`;
  }
  getRequiredElement('summary-preview-site').textContent =
      (zh ? (/^zh[-_](?:TW|HK|MO|Hant)/i.test(document.documentElement.lang) ? '來源站點：' : '来源站点：') : 'Source site: ') +
      siteFromUrl(captured.snapshot.url);
  getRequiredElement('summary-preview-read').textContent =
      String(captured.snapshot.textSample.length);
  getRequiredElement('summary-preview-redacted').textContent =
      String(prepared.sanitizedSnapshot.textSample.length);
  getRequiredElement('summary-preview-destination').textContent = destination;

  return await new Promise<boolean>((resolve) => {
    dialog.addEventListener('close', () => {
      resolve(dialog.returnValue === 'confirm');
    }, {once: true});
    dialog.returnValue = 'cancel';
    dialog.showModal();
  });
}

function kindLabel(kind: string, zh: boolean): string {
  if (kind === 'cookie') {
    return 'Cookie';
  }
  if (kind === 'bounce') {
    return zh ? (/^zh[-_](?:TW|HK|MO|Hant)/i.test(document.documentElement.lang) ? '跳轉' : '跳转') : 'Bounce';
  }
  if (kind === 'block') {
    return zh ? (/^zh[-_](?:TW|HK|MO|Hant)/i.test(document.documentElement.lang) ? '攔截' : '拦截') : 'Block';
  }
  if (kind === 'phish') {
    return zh ? (/^zh[-_](?:TW|HK|MO|Hant)/i.test(document.documentElement.lang) ? '釣魚' : '钓鱼') : 'Phish';
  }
  if (kind === 'miner') {
    return zh ? (/^zh[-_](?:TW|HK|MO|Hant)/i.test(document.documentElement.lang) ? '挖礦風險' : '挖矿风险') : 'Mining risk';
  }
  if (kind === 'cdp') {
    return zh ? (/^zh[-_](?:TW|HK|MO|Hant)/i.test(document.documentElement.lang) ? '控制' : '控制') : 'CDP';
  }
  return zh ? (/^zh[-_](?:TW|HK|MO|Hant)/i.test(document.documentElement.lang) ? '引數' : '参数') : 'Param';
}

function fillAiControl(status: AegisStatus) {
  const toggle = checkbox('ai-control'); toggle.checked = pendingToggles.get('ai-control') ?? !!status.aiControl;
  toggle.disabled = pendingToggles.has('ai-control') || status.aiControlAvailable === false;
  const statusEl = getRequiredElement('ai-control-status'), connect = getRequiredElement('ai-control-connect');
  const addressRow = getRequiredElement('ai-control-address-row'), retry = actionButton('ai-control-retry');
  addressRow.hidden = true; connect.hidden = true; retry.hidden = true;
  window.clearTimeout(toolsPoll);
  if (status.aiControlAvailable === false) {
    toolsStartingAt = 0; statusEl.textContent = settingsText('无痕窗口打开期间暂停本机工具连接；内置助手仍可使用。', 'Local tool connections pause while an Incognito window is open; the built-in assistant remains available.', '無痕視窗開啟期間暫停本機工具連線；內建助手仍可使用。'); return;
  }
  if (!status.aiControl) { toolsStartingAt = 0; statusEl.textContent = settingsText('已关闭。', 'Off.', '已關閉。'); return; }
  const valid = status.aiControlRunning && status.aiControlLoopbackOnly && typeof status.aiControlPort === 'number' && Number.isInteger(status.aiControlPort) && status.aiControlPort > 0;
  if (!valid) {
    toolsStartingAt ||= Date.now();
    const failed = Date.now() - toolsStartingAt > 15000;
    statusEl.textContent = failed ? settingsText('已允许连接，但端点未能启动。请重试或查看诊断。', 'Connections are allowed, but the endpoint failed to start. Retry or inspect diagnostics.', '已允許連線，但端點未能啟動。請重試或查看診斷。') : settingsText('启动中，连接地址尚不可用…', 'Starting; the connection address is not available yet…', '啟動中，連線位址尚不可用…');
    retry.hidden = !failed;
    if (!failed) toolsPoll = window.setTimeout(() => { void requestSettings<AegisStatus>('getStatus').then(fillAiControl).catch(() => { toolsStartingAt = Date.now() - 16000; fillAiControl(status); }); }, 1000);
    return;
  }
  toolsStartingAt = 0;
  const clients = status.aiControlClients || 0;
  statusEl.textContent = clients ? settingsText('已连接的本机客户端：', 'Connected local clients: ', '已連線的本機用戶端：') + clients : settingsText('等待本机工具连接。', 'Waiting for a local tool to connect.', '等待本機工具連線。');
  const endpoint = 'http://127.0.0.1:' + status.aiControlPort;
  getRequiredElement('ai-control-address').textContent = endpoint;
  addressRow.hidden = false; connect.hidden = false;
  connect.textContent = "await chromium.connectOverCDP('" + endpoint + "')";
}

function fillBrowserAgent(status: AegisStatus) {
  const section = getRequiredElement('browser-agent-section');
  const toggle = checkbox('browser-agent');
  const open = actionButton('browser-agent-open');
  const statusEl = getRequiredElement('browser-agent-status');
  const zh = (document.documentElement.lang || 'zh-CN').startsWith('zh');
  section.hidden = false;
  toggle.checked = !!status.browserAgentEnabled;
  toggle.disabled = !status.browserAgentAvailable;
  open.hidden = !status.browserAgentAvailable;
  open.disabled = !status.browserAgentAvailable || !status.browserAgentEnabled;
  if (!status.browserAgentAvailable) {
    statusEl.textContent = zh ?
        (/^zh[-_](?:TW|HK|MO|Hant)/i.test(document.documentElement.lang) ? '此版本暫無法使用 AI 助手。' : '此版本暂不可使用 AI 助手。') :
        'The AI assistant is unavailable in this build.';
  } else if (status.browserAgentEnabled) {
    statusEl.textContent = zh ?
        (/^zh[-_](?:TW|HK|MO|Hant)/i.test(document.documentElement.lang) ? '已啟用。高風險操作仍需逐項批准，付款必須手動接管。' : '已启用。高风险操作仍需逐项批准，付款必须手动接管。') :
        'Enabled. High-risk actions still require approval and payment requires takeover.';
  } else {
    statusEl.textContent = zh ?
        (/^zh[-_](?:TW|HK|MO|Hant)/i.test(document.documentElement.lang) ? '預設關閉；啟用後可從瀏覽器選單、工具欄或此處開啟。' : '默认关闭；启用后可从浏览器菜单、工具栏或此处打开。') :
        'Off by default. Enable it to open from the browser menu, toolbar, or here.';
  }
}

// 按浏览器提供的顺序展示聚合记录。站点与规则描述可能来自网页，只写入文本节点。
// 合并同站点、同原因且详细信息一致的记录。观察事件和拦截事件分开计数。
function groupPrivacyEvents(events: PrivacyEvent[]): PrivacyEvent[] {
  const grouped = new Map<string, PrivacyEvent>();
  for (const event of events) {
    const key = JSON.stringify([event.kind, event.site, event.domain, event.reason, event.details]);
    const existing = grouped.get(key);
    if (!existing) {
      grouped.set(key, {...event});
      continue;
    }
    existing.count += event.count;
    existing.firstTime = Math.min(existing.firstTime, event.firstTime);
    existing.lastTime = Math.max(existing.lastTime, event.lastTime);
  }
  return [...grouped.values()];
}

function fillActivityLog(events: PrivacyEvent[]) {
  const list = getRequiredElement('activity-log');
  const empty = getRequiredElement('activity-empty');
  const zh = (document.documentElement.lang || 'zh-CN').startsWith('zh');
  list.replaceChildren();
  const filter = getRequiredElement('activity-filter');
  const search = getRequiredElement<HTMLInputElement>('activity-query');
  const match = getRequiredElement('activity-match');
  filter.hidden = events.length === 0;
  empty.hidden = events.length !== 0;
  if (!events.length) {
    search.value = '';
    search.oninput = null;
    match.textContent = '';
    return;
  }
  search.placeholder = settingsText('搜索网站、域名或原因', 'Search sites, domains or reasons', '搜尋網站、網域或原因');
  search.setAttribute('aria-label', search.placeholder);
  // 搜索仅作用于当前资料返回的记录，不写网址、搜索历史或其他资料。
  const grouped = groupPrivacyEvents(events);
  search.oninput = () => { fillActivityLog(events); };
  const query = search.value.trim().toLowerCase();
  for (const event of grouped) {
    if (query && ![event.domain, event.site, event.reason, kindLabel(event.kind, zh),
        ...(event.details ?? [])].some(value => value?.toLowerCase().includes(query))) continue;
    const li = document.createElement('li');
    const kind = document.createElement('span');
    kind.className = 'kind';
    kind.textContent = event.kind === 'miner' ?
        settingsText('挖矿风险 · 仅观察', 'Mining risk · observed', '挖礦風險 · 僅觀察') :
        kindLabel(event.kind, zh);
    kind.dataset['kind'] = event.kind;
    const target = document.createElement('bdi');
    target.className = 'event-target';
    target.textContent = event.domain || event.site ||
        settingsText('当前页面', 'this page', '當前頁面');
    if (event.site && event.domain && event.site !== event.domain) {
      const site = document.createElement('small');
      site.textContent = event.site;
      target.append(site);
    }
    if (event.lastTime > 0) {
      const when = document.createElement('time');
      const last = new Date(event.lastTime * 1000);
      when.dateTime = last.toISOString();
      when.textContent = last.toLocaleString();
      if (event.firstTime > 0 && event.firstTime < event.lastTime) {
        when.title = new Date(event.firstTime * 1000).toLocaleString() + ' – ' + when.textContent;
      }
      target.append(when);
    }
    li.append(kind, ' ', target);

    let description = [event.reason, event.details?.join(', ')].filter(Boolean).join(' · ');
    if (event.kind === 'bounce') {
      // 仅显示同一条完整链的站点。旧记录或私密资料不推断来源和去向。
      const chain = event.details;
      description = settingsText('请求清理跳转站点的 Cookie',
          'Requested cookie cleanup for the redirect site', '已要求清除跳轉網站的 Cookie');
      if (chain?.length === 2 && [chain[0], event.domain, chain[1]].every(
          site => site && /^[a-z0-9.-]+$/i.test(site))) {
        description += ' · ' + settingsText('来源', 'From', '來源') + ' ' + chain[0] +
            ' → ' + settingsText('跳转', 'Redirect', '跳轉') + ' ' + event.domain +
            ' → ' + settingsText('最终站点', 'Destination', '最終網站') + ' ' + chain[1];
      }
    }
    if (description) {
      const reason = document.createElement('span');
      reason.className = 'event-reason';
      reason.textContent = description;
      li.append(' ', reason);
    }
    if (event.count > 1) {
      const repeat = document.createElement('span');
      repeat.className = 'event-repeat';
      repeat.textContent = `×${event.count}`;
      li.append(' ', repeat);
    }
    list.appendChild(li);
  }
  match.textContent = list.childElementCount ?
      list.childElementCount + ' / ' + grouped.length :
      settingsText('没有匹配的记录', 'No matching activity', '沒有符合的記錄');
}

function hashText(text: string): string {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

function probeCanvas(): string {
  const canvasEl = getRequiredElement('fp-canvas');
  if (!(canvasEl instanceof HTMLCanvasElement)) {
    return '';
  }
  const canvas = canvasEl;
  canvas.hidden = false;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return '';
  }
  ctx.fillStyle = '#0b6e4f';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#e8eef3';
  ctx.font = '16px sans-serif';
  ctx.fillText('Aegis Browser ' + window.location.host, 10, 30);
  return hashText(canvas.toDataURL());
}

function asText(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function probeWebGL(): {line: string, marked: boolean} {
  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl');
  if (!gl) {
    return {line: '', marked: false};
  }
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  if (!ext) {
    return {line: 'WebGL —', marked: false};
  }
  const vendor = asText(gl.getParameter(ext.UNMASKED_VENDOR_WEBGL));
  const renderer = asText(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL));
  const blob = `${vendor} ${renderer}`;
  return {
    line: `WebGL ${vendor} / ${renderer}`,
    marked: blob.toLowerCase().includes('aegis'),
  };
}

let lastAudioHash = '';

function hashAudioSamples(data: Float32Array): string {
  let raw = '';
  const n = Math.min(data.length, 512);
  for (let i = 0; i < n; i++) {
    const sample = data[i];
    if (sample === undefined) {
      continue;
    }
    raw += sample.toFixed(6);
  }
  return hashText(raw);
}

async function probeAudio(): Promise<{hash: string, sameRead: boolean}> {
  const Offline = window.OfflineAudioContext;
  if (!Offline) {
    return {hash: '', sameRead: true};
  }
  const ctx = new Offline(1, 44100, 44100);
  const osc = ctx.createOscillator();
  osc.type = 'triangle';
  osc.frequency.value = 10000;
  osc.connect(ctx.destination);
  osc.start(0);
  const buf = await ctx.startRendering();
  const first = buf.getChannelData(0);
  const hash = hashAudioSamples(first);
  const second = buf.getChannelData(0);
  return {hash, sameRead: hash === hashAudioSamples(second)};
}

async function probeWebGPU(): Promise<{line: string, marked: boolean}> {
  const gpu = Reflect.get(navigator, 'gpu');
  if (!gpu || typeof gpu !== 'object') {
    return {line: '', marked: false};
  }
  const requestAdapter = Reflect.get(gpu, 'requestAdapter');
  if (typeof requestAdapter !== 'function') {
    return {line: '', marked: false};
  }
  const adapter = await requestAdapter.call(gpu);
  if (!adapter || typeof adapter !== 'object') {
    return {line: 'WebGPU —', marked: false};
  }
  const info = Reflect.get(adapter, 'info');
  if (!info || typeof info !== 'object') {
    return {line: 'WebGPU —', marked: false};
  }
  const vendor = asText(Reflect.get(info, 'vendor'));
  const architecture = asText(Reflect.get(info, 'architecture'));
  const subgroupMax = Reflect.get(info, 'subgroupMaxSize');
  const limitsObj = Reflect.get(adapter, 'limits');
  let maxBuffer = '';
  if (limitsObj && typeof limitsObj === 'object') {
    const value = Reflect.get(limitsObj, 'maxBufferSize');
    if (typeof value === 'number' || typeof value === 'bigint') {
      maxBuffer = String(value);
    }
  }
  const blob = `${vendor} ${architecture}`;
  const extras: string[] = [];
  if (maxBuffer) {
    extras.push(`maxBufferSize=${maxBuffer}`);
  }
  if (typeof subgroupMax === 'number') {
    extras.push(`subgroupMax=${subgroupMax}`);
  }
  return {
    line: `WebGPU vendor=${vendor} arch=${architecture}${
        extras.length ? ' ' + extras.join(' ') : ''}`,
    marked: blob.toLowerCase().includes('aegis'),
  };
}

async function probeFingerprint() {
  const result = getRequiredElement('fp-result');
  const zh = (document.documentElement.lang || 'zh-CN').startsWith('zh');
  const on = toggleValue(getRequiredElement<ToggleControl>('fingerprint'));
  actionButton('fp-probe').disabled = true;
  result.textContent = zh ? (/^zh[-_](?:TW|HK|MO|Hant)/i.test(document.documentElement.lang) ? '正在讀取本頁指紋…' : '正在读取本页指纹…') : 'Reading this page…';
  try {
    const canvas = probeCanvas();
    const webgl = probeWebGL();
    const audio = await probeAudio();
    const webgpu = await probeWebGPU();
    const lines: string[] = [];
    if (on) {
      lines.push(
          zh ?
              (/^zh[-_](?:TW|HK|MO|Hant)/i.test(document.documentElement.lang) ? '指紋防護設定已開啟。以下是目前頁面的 API 讀數，不能單獨證明跨站隔離。' : '指纹防护配置已开启。以下是当前页面的 API 读数，不能单独证明跨站隔离。') :
              'Fingerprint protection is configured on. These page API readings alone do not prove cross-site isolation.');
    } else {
      lines.push(
          zh ?
              (/^zh[-_](?:TW|HK|MO|Hant)/i.test(document.documentElement.lang) ? 'Fingerprint Guard 關著：這是瀏覽器原始讀數。關開後請重新整理本頁再測。' : 'Fingerprint Guard 关着：这是浏览器原始读数。关开后请刷新本页再测。') :
              'Fingerprint Guard is off: this is the raw browser reading. Toggle, reload, then probe again.');
    }
    if (canvas) {
      lines.push(zh ? (/^zh[-_](?:TW|HK|MO|Hant)/i.test(document.documentElement.lang) ? `Canvas 讀數 ${canvas}` : `Canvas 读数 ${canvas}`) : `Canvas ${canvas}`);
    }
    if (webgl.line) {
      lines.push(webgl.line);
    }
    if (audio.hash) {
      let note = '';
      if (!audio.sameRead) {
        note = zh ? (/^zh[-_](?:TW|HK|MO|Hant)/i.test(document.documentElement.lang) ? '（同一緩衝讀兩次不一致）' : '（同一缓冲读两次不一致）') :
                    ' (same buffer changed on second read)';
      } else if (lastAudioHash && lastAudioHash === audio.hash) {
        note = zh ? (/^zh[-_](?:TW|HK|MO|Hant)/i.test(document.documentElement.lang) ? '（與本頁上次測量相同）' : '（与本页上次测量相同）') :
                    ' (same as the previous probe on this page)';
      }
      lastAudioHash = audio.hash;
      lines.push(
          (zh ? (/^zh[-_](?:TW|HK|MO|Hant)/i.test(document.documentElement.lang) ? `Audio 讀數 ${audio.hash}` : `Audio 读数 ${audio.hash}`) : `Audio ${audio.hash}`) + note);
    }
    if (webgpu.line) {
      lines.push(webgpu.line);
    }
    if (on && (webgl.line || webgpu.line)) {
      lines.push(zh ?
          (/^zh[-_](?:TW|HK|MO|Hant)/i.test(document.documentElement.lang) ?
              '硬體識別欄位可能為空；是否含有品牌字串不能用來判斷防護效果。' :
              '硬件识别字段可能为空；是否包含品牌字符串不能用来判断防护效果。') :
          'Hardware identity fields may be empty. Brand strings do not establish protection effectiveness.');
    }
    result.textContent = lines.filter(Boolean).join('\n');
  } catch (err) {
    result.textContent =
        zh ? (/^zh[-_](?:TW|HK|MO|Hant)/i.test(document.documentElement.lang) ? `讀取失敗：${String(err)}` : `读取失败：${String(err)}`) : `Probe failed: ${String(err)}`;
  } finally {
    actionButton('fp-probe').disabled = false;
  }
}

async function summarizeActiveTab() {
  const captured: CapturedSummary = await requestSettings('summarizeActiveTab');
  if (!captured.ok || !captured.requestId || !captured.snapshot) {
    showResult(captured.error || 'summary capture failed');
    return;
  }
  const prepared = parsePreparedSummary(workerEvaluate('prepareSummary', {
    locale: localeCode(),
    snapshot: captured.snapshot,
  }));
  if (!prepared) {
    // Consume the prepared browser request even when the renderer rejects its
    // own output; it must never remain reusable until TTL expiry.
    await requestSettings('completePreparedSummary', captured.requestId, {});
    showResult('renderer policy worker rejected the page snapshot');
    return;
  }
  const liveStatus: AegisStatus =
      withRendererPolicyWorkerStatus(await requestSettings('getStatus'));
  const status: AegisStatus = {
    ...liveStatus,
    modelProvider: captured.modelProvider || liveStatus.modelProvider,
    modelBaseUrl: captured.modelBaseUrl || liveStatus.modelBaseUrl,
    modelName: captured.modelName || liveStatus.modelName,
  };
  if (!await confirmSummaryPreview(captured, prepared, status)) {
    await requestSettings('cancelPreparedSummary', captured.requestId);
    return;
  }
  const zh = (document.documentElement.lang || 'zh-CN').startsWith('zh');
  showResult(
      isSensitiveSummarySource(captured.snapshot) ?
          (zh ?
               (/^zh[-_](?:TW|HK|MO|Hant)/i.test(document.documentElement.lang) ? '正在生成本機本地文字摘要，不呼叫模型…' : '正在生成本机本地文字摘要，不调用模型…') :
               'Generating an on-device heuristic summary without calling a model…') :
          isLocalModelEndpoint(status.modelBaseUrl || '') ?
          (zh ? (/^zh[-_](?:TW|HK|MO|Hant)/i.test(document.documentElement.lang) ? '本機模型正在生成，最長等待 3 分鐘…' : '本机模型正在生成，最长等待 3 分钟…') :
                'The local model is generating; allow up to 3 minutes…') :
          (zh ?
               (/^zh[-_](?:TW|HK|MO|Hant)/i.test(document.documentElement.lang) ? '相容模型服務正在生成，最長等待 45 秒…' : '兼容模型服务正在生成，最长等待 45 秒…') :
               'The compatible model service is generating; allow up to 45 seconds…'));
  const result: SummarizeResult = await requestSettings(
      'completePreparedSummary', captured.requestId, prepared);
  showResult(formatSummary(result, status));
}

async function runSummaryAction() {
  summaryRequestRunning = true;
  actionButton('summarize').disabled = true;
  try {
    await summarizeActiveTab();
  } catch (err) {
    showResult(String(err));
  } finally {
    summaryRequestRunning = false;
    try {
      const next: AegisStatus = await requestSettings('getStatus');
      applyStatus(next);
    } catch (err) {
      actionButton('summarize').disabled = false;
      showResult(String(err));
    }
  }
}

function bindModelControls() {
  selectField('model-provider').addEventListener('change', () => {
    rememberModelDraft();
    const format = normalizeModelApiFormat(selectField('model-provider').value);
    const baseUrl = lastModelEndpoints.get(format) || MODEL_ENDPOINTS[format];
    activateModelContext(format, baseUrl);
    markModelFormChanged();
    updateModelFormatPresentation();
    updateModelControlAvailability();
    const zh = (document.documentElement.lang || 'zh-CN').startsWith('zh');
    getRequiredElement('model-status').textContent = zh ?
        (/^zh[-_](?:TW|HK|MO|Hant)/i.test(document.documentElement.lang) ? `已切換到 ${modelApiFormatLabel(activeModelFormat)}，請載入模型。` : `已切换到 ${modelApiFormatLabel(activeModelFormat)}，请加载模型。`) :
        `Switched to ${
            modelApiFormatLabel(activeModelFormat)}. Load models to continue.`;
  });
  textField('model-endpoint').addEventListener('input', () => {
    rememberModelDraft();
    const baseUrl = textField('model-endpoint').value.trim();
    const contextKey = modelContextKey(activeModelFormat, baseUrl);
    const contextChanged = contextKey !== activeModelContextKey;
    activeModelBaseUrl = baseUrl;
    activeModelContextKey = contextKey;
    lastModelEndpoints.set(activeModelFormat, baseUrl);
    if (contextChanged) {
      textField('model-api-key').value = '';
      textField('model-custom').value = '';
      const draft = modelDrafts.get(contextKey);
      fillModelList([], draft?.modelName || '', 'idle');
      const zh = (document.documentElement.lang || 'zh-CN').startsWith('zh');
      getRequiredElement('model-status').textContent = zh ?
          (/^zh[-_](?:TW|HK|MO|Hant)/i.test(document.documentElement.lang) ? '服務地址已更改，請從當前地址重新載入模型。' : '服务地址已更改，请从当前地址重新加载模型。') :
          'The endpoint changed. Reload models from the current endpoint.';
    }
    markModelFormChanged();
    updateModelFormatPresentation();
    updateModelControlAvailability();
  });
  textField('model-api-key').addEventListener('input', () => {
    markModelFormChanged();
    renderCredentialState();
  });
  selectField('model-select').addEventListener('change', () => {
    updateCustomModelVisibility();
    markModelFormChanged();
  });
  textField('model-custom').addEventListener('input', () => {
    markModelFormChanged();
  });
  actionButton('model-load').addEventListener('click', () => {
    void loadModels();
  });
  actionButton('model-save').addEventListener('click', () => {
    void saveModelSettings(false);
  });
  actionButton('model-key-clear').addEventListener('click', () => {
    if (!window.confirm(settingsText(
        '清除此服务地址保存的密钥？依赖该密钥的模型将无法使用。',
        'Clear the saved key for this endpoint? Models requiring it will be unavailable.',
        '清除此服務位址儲存的金鑰？依賴此金鑰的模型將無法使用。'))) return;
    void saveModelSettings(true);
  });
}

async function loadModels() {
  const snapshot = captureModelFormSnapshot();
  const apiKey = textField('model-api-key').value.trim();
  const serial = ++modelListRequestSerial;
  actionButton('model-load').disabled = true;
  fillModelList([], snapshot.modelName, 'loading');
  try {
    const result: ModelListResult = await requestSettings(
        'listModels', snapshot.format, snapshot.baseUrl, apiKey);
    if (serial !== modelListRequestSerial ||
        !isCurrentModelSnapshot(snapshot)) {
      return;
    }
    if (apiFormatFromBackend(result.modelProvider) !== snapshot.format ||
        !result.modelBaseUrl ||
        modelContextKey(snapshot.format, result.modelBaseUrl) !==
            snapshot.contextKey) {
      return;
    }
    if (typeof result.modelApiKeyConfigured === 'boolean') {
      configuredCredentials.set(
          snapshot.contextKey, result.modelApiKeyConfigured);
    }
    if (typeof result.modelCredentialState === 'string') {
      credentialStates.set(snapshot.contextKey, result.modelCredentialState);
    }
    const models = result.models || [];
    const state: ModelListState = !result.ok ? 'error' :
        models.length > 0                    ? 'loaded' :
                                               'empty';
    fillModelList(models, snapshot.modelName, state);
    getRequiredElement('model-status').textContent = formatModelStatus(result);
    renderCredentialState();
  } catch (error) {
    if (serial === modelListRequestSerial && isCurrentModelSnapshot(snapshot)) {
      fillModelList([], snapshot.modelName, 'error');
      getRequiredElement('model-status').textContent = String(error);
    }
  } finally {
    if (serial === modelListRequestSerial) {
      updateModelControlAvailability();
    }
  }
}

async function saveModelSettings(clearKey: boolean) {
  const snapshot = captureModelFormSnapshot();
  const apiKey = clearKey ? '' : textField('model-api-key').value.trim();
  const serial = ++modelSettingsRequestSerial;
  actionButton('model-save').disabled = true;
  actionButton('model-key-clear').disabled = true;
  try {
    const next: AegisStatus = await requestSettings(
        'setModelSettings', snapshot.format, snapshot.baseUrl,
        snapshot.modelName, apiKey, clearKey);
    if (serial !== modelSettingsRequestSerial ||
        !isCurrentModelSnapshot(snapshot)) {
      return;
    }
    if (next.ok === false) {
      getRequiredElement('model-status').textContent =
          next.error || 'model settings rejected';
      return;
    }
    if (apiFormatFromBackend(next.modelProvider) !== snapshot.format ||
        !next.modelBaseUrl ||
        modelContextKey(snapshot.format, next.modelBaseUrl) !==
            snapshot.contextKey) {
      return;
    }
    const loadedModels =
        Array.from(selectField('model-select').options)
            .map((option) => option.value)
            .filter((value) => value && value !== CUSTOM_MODEL_VALUE);
    textField('model-api-key').value = '';
    modelFormDirty = false;
    applyModelStatus(next, true);
    fillModelList(
        loadedModels, next.modelName || snapshot.modelName,
        loadedModels.length > 0 ? 'loaded' : 'idle');
    const zh = (document.documentElement.lang || 'zh-CN').startsWith('zh');
    getRequiredElement('model-status').textContent = clearKey ?
        (zh ? (/^zh[-_](?:TW|HK|MO|Hant)/i.test(document.documentElement.lang) ? 'API 金鑰已清除。' : 'API 密钥已清除。') : 'API key cleared.') :
        (zh ? (/^zh[-_](?:TW|HK|MO|Hant)/i.test(document.documentElement.lang) ? '模型設定已儲存。' : '模型设置已保存。') : 'Model settings saved.');
  } catch (error) {
    if (serial === modelSettingsRequestSerial &&
        isCurrentModelSnapshot(snapshot)) {
      getRequiredElement('model-status').textContent = String(error);
    }
  } finally {
    if (serial === modelSettingsRequestSerial) {
      updateModelControlAvailability();
    }
  }
}

type ImageOcrSettings = {mode: string, endpoint?: string, officialDestination: string};

async function initializeImageOcrSettings() {
  const fields = getRequiredElement<HTMLFieldSetElement>('image-ocr-fields');
  const mode = getRequiredElement<HTMLSelectElement>('image-ocr-mode');
  const endpoint = getRequiredElement<HTMLInputElement>('image-ocr-endpoint');
  const destination = getRequiredElement('image-ocr-official-status');
  const status = getRequiredElement('image-ocr-status');
  const labels = {
    'image-ocr-title': settingsText('识别服务', 'Recognition service', '辨識服務'),
    'image-ocr-hint': settingsText(
        '优先在本机识别。使用服务器时，每次发送前都需要确认。',
        'Recognition runs on this device first. Every server upload requires confirmation.',
        '優先在本機辨識。使用伺服器時，每次傳送前都需要確認。'),
    'image-ocr-mode-label': settingsText('服务器兜底', 'Server fallback', '伺服器備援'),
    'image-ocr-official': settingsText('使用 Aegis 服务', 'Use Aegis service', '使用 Aegis 服務'),
    'image-ocr-custom': settingsText('自定义服务器', 'Custom server', '自訂伺服器'),
    'image-ocr-local': settingsText('仅本机识别', 'On-device only', '僅本機辨識'),
    'image-ocr-endpoint-label': settingsText('HTTPS 接口地址', 'HTTPS endpoint', 'HTTPS 端點位址'),
    'image-ocr-save': settingsText('保存', 'Save', '儲存'),
  };
  for (const [id, label] of Object.entries(labels)) getRequiredElement(id).textContent = label;

  const renderMode = () => {
    const custom = mode.value === 'custom';
    getRequiredElement('image-ocr-endpoint-row').hidden = !custom;
    endpoint.disabled = !custom;
    endpoint.required = custom;
    destination.hidden = mode.value !== 'official';
  };
  const renderSaved = (saved: ImageOcrSettings) => {
    mode.value = saved.mode;
    endpoint.value = saved.endpoint ?? '';
    destination.textContent = saved.officialDestination || settingsText(
        '此版本尚未配置 Aegis 服务器。', 'This build has no Aegis server configured.', '此版本尚未設定 Aegis 伺服器。');
    renderMode();
  };
  mode.onchange = renderMode;
  getRequiredElement<HTMLFormElement>('image-ocr-form').onsubmit = async event => {
    event.preventDefault();
    fields.disabled = true;
    try {
      renderSaved(await requestSettings<ImageOcrSettings>(
          'saveImageOcrSettings', mode.value, endpoint.value));
      status.textContent = settingsText('设置已保存。', 'Settings saved.', '設定已儲存。');
    } catch (error) {
      const invalid = error === 'invalidEndpoint' ||
          (error instanceof Error && error.message === 'invalidEndpoint');
      status.textContent = invalid ? settingsText(
          '请输入以 /v1/ocr 结尾的 HTTPS 接口地址。', 'Enter an HTTPS endpoint ending in /v1/ocr.', '請輸入以 /v1/ocr 結尾的 HTTPS 端點位址。') :
          settingsText('保存失败，请重试。', 'Could not save. Try again.', '儲存失敗，請重試。');
    } finally {
      fields.disabled = false;
    }
  };
  try {
    renderSaved(await requestSettings<ImageOcrSettings>('getImageOcrSettings'));
    fields.disabled = false;
  } catch (error) {
    status.textContent = settingsText('无法读取设置，请重新打开此页。', 'Could not load settings. Reopen this page.', '無法讀取設定，請重新開啟此頁。');
  }
}

async function init() {
  if (embeddedSettings && settingsSection === 'ocr') {
    await initializeImageOcrSettings();
    return;
  }
  initializeFingerprintMode();
  if (embeddedSettings && settingsSection === 'privacy') {
    getRequiredElement('fingerprint-hint').append(' ', settingsText(
        '网页读取电池信息也受顶层网站的指纹防护控制。要撤销本站例外，请在盾牌里选择“跟随全局”并重新加载。',
        'Battery access follows the top-level site’s fingerprint protection. To remove an exception, choose “Use global setting” in the shield and reload.',
        '網頁讀取電池資訊也受頂層網站的指紋防護控制。要撤銷本站例外，請在盾牌中選擇「跟隨全域」並重新載入。'));
  }
  const status: AegisStatus =
      withRendererPolicyWorkerStatus(await requestSettings('getStatus'));
  applyStatus(status);
  if (status.isAndroid) {
    initializeMobileSettings(async section => {
      const result: AegisStatus = await sendWithPromise('openBrowserAgent', section);
      if (result.ok === false) throw new Error(result.error || 'unavailable');
    });
    void initializeImageOcrSettings().catch((error) => { console.error(error); });
  }
  bindToggle('tracker', 'trackerBlocking');
  bindToggle('phish', 'phishInterstitial');
  bindToggle('fingerprint', 'fingerprintGuard');
  bindToggle('miner-guard', 'minerGuard');
  bindToggle('link-sanitize', 'linkSanitize');
  bindToggle('cookie-janitor', 'cookieJanitor');
  bindToggle('cname-uncloak', 'cnameUncloak');
  bindToggle('bounce-tracking', 'bounceTracking');
  bindToggle('policy-worker', 'policyWorker');
  bindToggle('privacy-ai', 'privacyAi');
  bindToggle('browser-agent', 'browserAgent');
  bindToggle('ai-control', 'aiControl');
  bindToggle('filter-auto', 'filterListAutoUpdate');
  bindModelControls();
  actionButton('filter-update').addEventListener('click', () => {
    actionButton('filter-update').disabled = true;
    getRequiredElement('filter-update-status').textContent = settingsText('正在检查更新…', 'Checking for updates…', '正在檢查更新…');
    void requestSettings<AegisStatus>('updateFilterLists').then(next => {
      applyStatus(next);
      getRequiredElement('filter-update-status').textContent = next.filterListLastError ? settingsText('更新失败，继续使用现有规则。', 'Update failed; existing rules remain active.', '更新失敗，繼續使用現有規則。') : next.filterListUpdating ? settingsText('正在下载并验证规则…', 'Downloading and verifying rules…', '正在下載並驗證規則…') : settingsText('检查完成。', 'Check complete.', '檢查完成。');
    }).catch(() => {
      actionButton('filter-update').disabled = false;
      getRequiredElement('filter-update-status').textContent = settingsText('检查失败，请连接网络后重试。现有规则保留。', 'Check failed. Reconnect and retry; existing rules are preserved.', '檢查失敗，請連線網路後重試。現有規則保留。');
    });
  });
  actionButton('ai-control-copy').textContent = settingsText('复制地址', 'Copy address', '複製位址');
  actionButton('ai-control-retry').textContent = settingsText('重试启动', 'Retry startup', '重試啟動');
  actionButton('ai-control-copy').addEventListener('click', () => {
    if (getRequiredElement('ai-control-address-row').hidden) return;
    void navigator.clipboard.writeText(getRequiredElement('ai-control-address').textContent || '').then(() => {
      getRequiredElement('ai-control-status').textContent = settingsText('连接地址已复制。', 'Connection address copied.', '連線位址已複製。');
    }).catch(() => { getRequiredElement('ai-control-status').textContent = settingsText('复制失败，请手动选择地址复制。', 'Copy failed; select and copy the address manually.', '複製失敗，請手動選擇位址複製。'); });
  });
  actionButton('ai-control-retry').addEventListener('click', () => {
    actionButton('ai-control-retry').disabled = true;
    void setModule('aiControl', false).then(() => { toolsStartingAt = 0; return setModule('aiControl', true); })
      .catch(() => { getRequiredElement('ai-control-status').textContent = settingsText('启动失败，请再次重试。', 'Startup failed. Retry.', '啟動失敗，請再次重試。'); })
      .finally(() => { actionButton('ai-control-retry').disabled = false; });
  });
  actionButton('summarize').addEventListener('click', () => {
    void runSummaryAction();
  });
  actionButton('fp-probe').addEventListener('click', () => {
    void probeFingerprint();
  });
  actionButton('browser-agent-open').addEventListener('click', () => {
    void (async () => {
      const next: AegisStatus = await requestSettings('openBrowserAgent');
      fillBrowserAgent(next);
      if (next.ok === false && next.error) {
        getRequiredElement('browser-agent-status').textContent = next.error;
      }
    })();
  });
  listenSettingsStatus( (next: AegisStatus) => {
    next = withRendererPolicyWorkerStatus(next);
    applyModelStatus(next);
    fillOverview(next);
    fillActivityLog(next.recentEvents || []);
    fillBrowserAgent(next);
    fillAiControl(next);
    getRequiredElement('filter-meta').textContent = formatMeta(next);
    getRequiredElement('filter-count-detail').textContent = settingsText('已载入的主机规则：', 'Loaded host rules: ', '已載入的主機規則：') + (next.filterListHostCount || 0);
    actionButton('filter-update').disabled = next.filterListUpdating;
    showDependencies(next);
    if (!next.filterListUpdating && getRequiredElement('filter-update-status').textContent) getRequiredElement('filter-update-status').textContent = next.filterListLastError ? settingsText('更新失败，现有规则仍在使用；请重试。', 'Update failed; existing rules remain active. Retry.', '更新失敗，現有規則仍在使用；請重試。') : settingsText('规则更新完成。', 'Rules updated.', '規則更新完成。');
    getRequiredElement('privacy-meta').textContent = formatPrivacyMeta(next);
    actionButton('summarize').disabled =
        summaryRequestRunning || !next.privacyAi || !next.policyWorkerReady;
  });
}

// 独立页面继续使用原接口，嵌入设置页通过经过来源校验的父框架转发。
function requestSettings<T>(method: string, ...args: unknown[]): Promise<T> {
  if (!embeddedSettings) return sendWithPromise<T>(method, ...args);
  return new Promise<T>((resolve, reject) => {
    const id = 'settings-' + (++settingsRequestId);
    const timer = window.setTimeout(() => {
      settingsRequests.delete(id);
      reject(new Error(document.documentElement.lang.startsWith('zh') ?
          '设置请求超时，请重新打开此页重试。' : 'Settings request timed out. Reopen this page to retry.'));
    }, 180000);
    settingsRequests.set(id, {resolve: value => { resolve(value as T); }, reject, timer});
    parent.postMessage({type: 'aegis-settings-request', id, method, args}, 'chrome://settings');
  });
}
function listenSettingsStatus(callback: (status: AegisStatus) => void) {
  if (embeddedSettings) settingsStatusListener = callback;
  else addWebUiListener('aegis-status-changed', callback);
}

// 复用完整设置控件；只改变展示分组，不迁移或重写已保存的配置。
const settingsSection = new URLSearchParams(location.search).get('settings') || '';
const embeddedSettings = window.parent !== window &&
    ['privacy', 'ai', 'downloads', 'tools', 'ocr'].includes(settingsSection);
let settingsRequestId = 0;
const settingsRequests = new Map<string, {resolve: (value: unknown) => void, reject: (reason: Error) => void, timer: number}>();
let settingsStatusListener: ((status: AegisStatus) => void)|undefined;
function focusSettingsControl(target: unknown) {
  if (!embeddedSettings) return;
  const id = settingsSection === 'privacy' && target === 'fingerprint' ?
      'fingerprint' : settingsSection === 'ai' && target === 'enable' ?
      'browser-agent' : '';
  if (id) requestAnimationFrame(() => {
    const control = getRequiredElement(id);
    if (!control.checkVisibility()) return;
    control.focus({preventScroll: true});
    control.scrollIntoView({block: 'center'});
  });
}

if (embeddedSettings) {
  document.body.dataset['settings'] = settingsSection;
  // 独立助手运行时只管理高级操作。日常问答沿用网页翻译与摘要的模型和密钥。
  if (settingsSection === 'ai' &&
      new URLSearchParams(location.search).get('service') === 'questions') {
    document.body.dataset['questionModel'] = '';
    getRequiredElement('privacy-ai-title').textContent = settingsText(
        '问答、网页翻译与摘要', 'Questions, page translation and summaries',
        '問答、網頁翻譯與摘要');
    getRequiredElement('privacy-ai-label').textContent = settingsText(
        '允许使用 AI 模型', 'Allow AI models', '允許使用 AI 模型');
    getRequiredElement('privacy-ai-hint').textContent = settingsText(
        '这三项共用以下模型。高级操作使用单独的模型服务。',
        'These features share the model below. Advanced actions use a separate service.',
        '這三項共用以下模型。進階操作使用單獨的模型服務。');
  }
  window.addEventListener('message', event => {
    if (event.source !== parent || event.origin !== 'chrome://settings') return;
    if (event.data?.type === 'aegis-settings-focus') {
      focusSettingsControl(event.data.target);
      return;
    }
    if (event.data?.type === 'aegis-settings-status') {
      settingsStatusListener?.(event.data.status);
      return;
    }
    if (event.data?.type !== 'aegis-settings-response') return;
    const pending = settingsRequests.get(event.data.id);
    if (!pending) return;
    clearTimeout(pending.timer);
    settingsRequests.delete(event.data.id);
    if (event.data.error) pending.reject(new Error(String(event.data.error)));
    else pending.resolve(event.data.result);
  });
}

document.addEventListener('DOMContentLoaded', () => {
  const workspace = new URLSearchParams(location.search).get('workspace');
  if (!loadTimeData.getBoolean('isAndroid') && !embeddedSettings &&
      !['protection', 'downloads', 'summary', 'reading'].includes(workspace || '')) {
    const legacyWorkspaces: Record<string, string> = {downloads: 'downloads', 'overview-title': 'protection', 'activity-log': 'protection', 'fp-probe': 'protection', 'reading': 'reading', 'privacy-result': 'summary'};
    const legacy = legacyWorkspaces[location.hash.slice(1)];
    if (legacy) { location.replace('chrome://aegis/?workspace=' + legacy); return; }
    const sections: Record<string, string> = {
      privacy: 'Privacy', modules: 'Privacy', filters: 'Privacy',
      'overview-title': 'Privacy', 'model-fields': 'Ai', 'privacy-ai': 'Ai',
      'browser-agent-section': 'Ai', 'ai-control-section': 'Tools'};
    const section = sections[location.hash.slice(1)] || '';
    location.replace('chrome://settings/aegis' + section);
    return;
  }
  if (workspace && ['protection', 'downloads', 'summary', 'reading'].includes(workspace)) {
    document.body.dataset['workspace'] = workspace;
    const zh = document.documentElement.lang.startsWith('zh');
    const names: Record<string, string> = localeCode() === 'zh-TW' ? {protection: '防護詳情', downloads: '下載中心', summary: '網頁摘要', reading: '閱讀工作區'} : zh ? {protection: '防护详情', downloads: '下载中心', summary: '网页摘要', reading: '阅读工作区'} :
        {protection: 'Protection details', downloads: 'Downloads', summary: 'Page summary', reading: 'Reading workspace'};
    const title = names[workspace];
    if (!title) throw Error('缺少工作区标题：' + workspace);
    getRequiredElement('workspace-title').textContent = title;
    const back = getRequiredElement('workspace-settings-link');
    back.title = settingsText('Aegis 功能设置', 'Aegis settings', 'Aegis 功能設定');
    back.setAttribute('aria-label', back.title);
    document.title = title;
    getRequiredElement('workspace-navigation').hidden = false;
    if (workspace === 'reading') {
      const frame = getRequiredElement<HTMLIFrameElement>('reading-workspace-frame');
      const container = frame.parentElement;
      if (!container) throw Error('缺少阅读工作区容器');
      container.hidden = false;
      frame.title = title;
      const readingUrl = new URL('chrome-untrusted://aegis-agent/?view=reading');
      const tab = new URLSearchParams(location.hash.slice(1)).get('translate-tab');
      if (tab && /^[1-9]\d{0,9}$/.test(tab)) {
        readingUrl.searchParams.set('translate-tab', tab);
        history.replaceState(null, '', location.pathname + location.search);
      }
      frame.src = readingUrl.href;
      window.addEventListener('message', event => {
        if (event.source !== frame.contentWindow || event.origin !== 'chrome-untrusted://aegis-agent' ||
            event.data?.type !== 'aegis-workspace-height') return;
        const height = event.data.height;
        if (typeof height === 'number' && Number.isFinite(height)) frame.style.height = Math.max(400, Math.min(24000, height)) + 'px';
      });
    }
  }
  document.querySelector<AegisDownloadPanelElement>('aegis-download-panel')
      ?.setRequestHandler(requestSettings);
  const main = document.querySelector('main');
  if (!main) throw Error('缺少设置主区域');
  main.inert = true;
  const loading = document.createElement('section'); loading.setAttribute('role', 'status');
  loading.textContent = settingsText('正在读取配置…', 'Loading settings…', '正在讀取設定…');
  main.before(loading);
  void init().then(() => {
    main.inert = false;
    loading.remove();
    focusSettingsControl(location.hash.slice(1));
  }).catch(() => {
    loading.textContent = settingsText('配置读取失败。请重试后再修改。', 'Settings could not be loaded. Retry before editing.', '設定讀取失敗。請重試後再修改。');
    const retry = document.createElement('button'); retry.type = 'button';
    retry.textContent = settingsText('重试', 'Retry', '重試'); retry.onclick = () => { location.reload(); }; loading.append(retry);
    if (embeddedSettings) main.remove();
  }).finally(() => {
    if (!embeddedSettings) return;
    // 首次回报包含已保存的控件状态或错误提示；后续只同步正文尺寸。
    const surface = main.isConnected ? main : loading;
    const reportHeight = () => parent.postMessage({type: 'aegis-settings-height',
      height: surface.getBoundingClientRect().height + 24}, 'chrome://settings');
    new ResizeObserver(reportHeight).observe(surface);
    reportHeight();
  });
});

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
