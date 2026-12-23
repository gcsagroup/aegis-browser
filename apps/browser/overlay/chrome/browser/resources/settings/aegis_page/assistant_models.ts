// Copyright 2026 GCSA
// The form holds a Profile-local draft; Host owns revisions and credentials.
interface Model {id: string; name?: string; contextWindow: number; maxTokens: number; images: boolean;}
interface DiscoveredModel {id: string; name?: string; contextWindow?: number; maxTokens?: number; inputModalities?: readonly ('text'|'image')[];}
interface Draft {id?: string; name: string; api: string; baseURL: string; auth: 'key'; apiKey?: string; models: Model[];}
interface Provider extends Omit<Draft, 'auth'> {auth: 'key'|'none'; id: string; keyConfigured: boolean;}
interface State {revision: number; writable: boolean; protocols: string[]; providers: Provider[];
  default: {provider: string; model: string}; deployment?: Array<{id: string; name: string}>;}
interface Response {ok: boolean; state?: State; error?: string; code?: string; notice?: string; elapsedMs?: number; models?: DiscoveredModel[];}
type Envelope = {id: string; request: object}|{id: string; cancel: true};
// Product limits fit the existing Native settings carrier; neither is a provider guarantee.
const MAX_MODELS = 1000, MAX_REQUEST_BYTES = 128 * 1024;
const fitsRequest = (value: object) => new TextEncoder().encode(JSON.stringify(value)).byteLength <= MAX_REQUEST_BYTES;

export function initializeAssistantModels(root: ShadowRoot, request: (value: Envelope) => Promise<Response>, dirty: (value: boolean) => void, ready?: () => void,
    text: (cn: string, tw: string, en: string) => string = cn => cn) {
  const doc = root.ownerDocument;
  if (!doc.defaultView) throw Error('Missing settings window');
  const view = doc.defaultView;
  function element<T extends HTMLElement>(id: string): T {
    const node = root.querySelector<T>('#assistant-' + id); if (!node) throw Error('模型设置控件缺失'); return node;
  }
  const list = element('connections'), form = element<HTMLFormElement>('editor'), editorHome = element('editor-home'), status = element('status');
  const field = (id: string) => element<HTMLInputElement>(id);
  const protocol = element<HTMLSelectElement>('protocol'), addModel = element<HTMLButtonElement>('add-model'), search = element<HTMLInputElement>('model-search');
  const validationModel = element<HTMLSelectElement>('validation-model');
  let validationCatalog = '', validationChanged = false;
  const save = element<HTMLButtonElement>('save');
  const stop = element<HTMLButtonElement>('stop'), summary = element('summary');
  const destination = () => JSON.stringify([field('url').value.trim(), protocol.value]);
  let lastDestination = '', deepLink = doc.location.hash === '#api-key';
  const keepsSavedKey = () => source?.keyConfigured === true &&
      source.baseURL === field('url').value.trim() && source.api === protocol.value;
  function explainCredentials() {
    field('key').placeholder = keepsSavedKey() ? text('已保存，留空沿用', '已儲存，留空沿用', 'Saved, leave blank to keep') : '';
    element('key-hint').textContent = keepsSavedKey() ?
        text('已保存的密钥不会回显。更换地址或接口后需重新输入。', '已儲存的金鑰不會顯示。變更位址或介面後需重新輸入。', 'Saved keys are never shown. Enter a new key after changing the URL or protocol.') :
        text('密钥保存在当前浏览器个人资料中。保存前会向此地址发送一条简短的测试消息。', '金鑰儲存在目前的瀏覽器個人資料中。儲存前會傳送一則簡短的測試訊息。', 'Keys are saved in this profile. A short test message is sent to this address before saving.');
  }
  const newButton = element<HTMLButtonElement>('new'), close = element<HTMLButtonElement>('close-editor'), discover = element<HTMLButtonElement>('discover');
  const retryState = element<HTMLButtonElement>('state-retry'), reloadState = element<HTMLButtonElement>('state-reload');
  const dialog = element<HTMLDialogElement>('discovery-dialog'), candidateSearch = element<HTMLInputElement>('discovery-search'), candidateToggle = element<HTMLButtonElement>('discovery-toggle');
  element('models-title').textContent = text(
      '高级操作的模型服务', '進階操作的模型服務', 'Models for advanced actions');
  newButton.textContent = text('添加模型服务', '新增模型服務', 'Add model service');
  close.textContent = text('取消', '取消', 'Cancel');
  addModel.textContent = text('＋ 添加模型', '＋ 新增模型', '+ Add model');
  retryState.textContent = text('重试', '重試', 'Retry');
  reloadState.textContent = text('重新载入', '重新載入', 'Reload');
  const fieldLabel = (control: HTMLElement, value: string) => {
    const label = control.closest('label');
    if (label?.firstChild?.nodeType === 3) label.firstChild.textContent = value;
  };
  fieldLabel(field('name'), text('连接名称', '連線名稱', 'Connection name'));
  fieldLabel(field('url'), text('服务地址', '服務位址', 'Service URL'));
  fieldLabel(protocol, text('接口协议', '介面協定', 'API protocol'));
  element('catalog-title').textContent = text('模型目录', '模型清單', 'Model list');
  element('model-list').setAttribute('aria-label', text('已添加的模型', '已新增的模型', 'Added models'));
  search.placeholder = text('搜索模型 ID 或名称', '搜尋模型 ID 或名稱', 'Search by ID or name');
  search.setAttribute('aria-label', search.placeholder);
  candidateSearch.placeholder = text('搜索模型 ID 或名称', '搜尋模型 ID 或名稱', 'Search by ID or name');
  candidateSearch.setAttribute('aria-label', text('搜索可用模型', '搜尋可用模型', 'Search available models'));
  element('discovery-title').textContent = text('选择模型', '選擇模型', 'Choose models');
  element('discovery-description').textContent = text(
      '选择要加入目录的模型，已有模型会保留。', '選擇要加入清單的模型，已有模型會保留。',
      'Select models to add. Your existing models will be kept.');
  element('discovery-close').setAttribute('aria-label', text('关闭选择模型', '關閉模型選擇', 'Close model picker'));
  element('discovery-cancel').textContent = text('取消', '取消', 'Cancel');
  element('discovery-apply').textContent = text('更新列表', '更新清單', 'Update list');
  let recovery: 'retry'|'reload'|undefined;
  let chooser: {owner: number; candidates: DiscoveredModel[]; known: Set<string>; picked: Set<string>}|undefined;
  let state: State|undefined, source: Provider|undefined, revision = -1, edited = false, disposed = false, generation = 0;
  let pending: {id: string; op: string}|undefined;
  const draftModels: Model[] = [];
  const fallbackModel = (id: string): Model => ({id, contextWindow: 131072, maxTokens: 4096, images: false});
  const setDirty = (value: boolean) => { edited = value; dirty(value); };
  const say = (message: string, error = false) => { status.textContent = message; status.hidden = !message; status.setAttribute('role', error ? 'alert' : 'status'); };
  const sayDiscovery = (message: string) => {const node = element('discovery-error'); node.textContent = message; node.hidden = !message;};
  function clearKeyError() {
    const error = element('key-error');
    error.hidden = true;
    error.textContent = '';
    field('key').removeAttribute('aria-invalid');
  }
  function showKeyError(code: string, fallback: string) {
    const key = field('key');
    // Explain DSH normalizeApiKey only after the host rejects the credential.
    const value = key.value;
    const invalid = /[^\x21-\x7e]/u.exec(value.trim());
    let kind = 'missing';
    if (code === 'INVALID_CREDENTIAL') {
      kind = !invalid ? 'invalid' : invalid[0] === ' ' ? 'space' :
          /[\s\p{Cc}\p{Cf}]/u.test(invalid[0]) ? 'hidden' : 'unsupported';
    }
    const messages = element('key-messages');
    const copy = messages.querySelector<HTMLElement>('[data-kind="' + kind + '"]')?.dataset;
    const error = element('key-error');
    const index = value.length - value.trimStart().length + (invalid?.index ?? 0) + 1;
    error.textContent = (copy?.['cn'] && copy['tw'] && copy['en'] ?
        text(copy['cn'], copy['tw'], copy['en']) : fallback).replace('{n}', String(index));
    error.hidden = false;
    key.setAttribute('aria-invalid', 'true');
    if (typeof error.scrollIntoView === 'function') error.scrollIntoView({block: 'nearest'});
  }
  function catalogError() {
    const ids = draftModels.map(model => model.id.trim());
    if (!ids.length || ids.some(id => !id)) return text('请填写模型 ID，或删除空行后再保存。', '請填寫模型 ID 或刪除空白列再儲存。', 'Enter a model ID or remove the empty row.');
    return new Set(ids).size !== ids.length ? text('模型 ID 不能重复，请修改或删除重复行。', '模型 ID 不可重複，請修改或刪除重複列。', 'Change or remove duplicate model IDs.') : '';
  }
  let httpsRequired = false;
  function controls() {
    renderValidationModels();
    const address = field('url');
    const urlError = element('url-error');
    const language = doc.documentElement.lang.toLowerCase();
    const locale = /^zh-(tw|hk|hant)/.test(language) ? 'tw' : !language || language.startsWith('zh') ? 'cn' : 'en';
    for (const node of urlError.querySelectorAll<HTMLElement>('[data-locale]')) node.hidden = node.dataset['locale'] !== locale;
    urlError.hidden = form.hidden || !httpsRequired;
    address.setAttribute('aria-invalid', String(httpsRequired));
    const missingName = !field('name').value.trim();
    field('name').setCustomValidity(missingName ? '请输入连接名称。' : '');
    element('name-error').hidden = form.hidden || !missingName;
    const writing = !!pending && ['save', 'default', 'remove'].includes(pending.op);
    let valid = true;
    for (const node of form.querySelectorAll<HTMLInputElement|HTMLSelectElement|HTMLTextAreaElement|HTMLButtonElement>('input,select,textarea,button')) {node.disabled = writing; valid = valid && node.validity.valid;}
    const problem = draftModels.length ? catalogError() : '';
    const feedback = element('catalog-problem');
    feedback.hidden = !problem;
    feedback.textContent = problem;
    save.disabled = !!pending || !state?.writable || !valid || !!catalogError();
    save.textContent = pending?.op === 'test' ? text('正在验证…', '正在驗證…', 'Checking…') : source ? text('保存', '儲存', 'Save') : text('创建提供商', '儲存服務', 'Save service');
    for (const node of root.querySelectorAll<HTMLButtonElement|HTMLSelectElement>('[data-assistant-op]')) {
      node.disabled = !!pending || node.dataset['currentDefault'] === 'true' ||
          (!state?.writable && node.dataset['assistantOp'] !== 'edit');
    }
    stop.hidden = pending?.op !== 'test' && pending?.op !== 'discover';
    stop.textContent = pending?.op === 'discover' ? text('停止获取', '停止取得', 'Stop fetching') : text('停止验证', '停止驗證', 'Stop checking');
    form.setAttribute('aria-busy', String(!!pending));
    discover.disabled = !!pending; discover.textContent = pending?.op === 'discover' ? text('正在获取模型…', '正在取得模型…', 'Fetching…') : text('获取可用模型', '取得可用模型', 'Fetch models');
    addModel.disabled = writing || draftModels.length >= MAX_MODELS;
    newButton.disabled = !!pending || !state?.writable; close.disabled = writing;
    retryState.hidden = recovery !== 'retry'; reloadState.hidden = recovery !== 'reload'; retryState.disabled = reloadState.disabled = !!pending;
  }
  function renderValidationModels() {
    const models = draftModels.filter(model => model.id.trim());
    const signature = JSON.stringify(models.map(model => [model.id.trim(), model.name]));
    element('validation-label').hidden = models.length === 0;
    element('validation-purpose').textContent = state?.default.provider ? text('验证模型', '驗證模型', 'Validation model') : text('验证并设为默认的模型', '驗證並設為預設的模型', 'Model to validate and set as default');
    validationModel.required = models.length > 0;
    if (signature === validationCatalog) return;
    const selected = validationModel.value;
    const preferred = source?.id === state?.default.provider ? state?.default.model : undefined;
    validationModel.replaceChildren(...models.map(model => {
      const option = doc.createElement('option'); option.value = model.id.trim();
      option.textContent = model.name?.trim() && model.name.trim() !== option.value ? `${model.name.trim()} (${option.value})` : option.value;
      return option;
    }));
    validationModel.value = models.some(model => model.id.trim() === selected) ? selected
      : preferred !== undefined && models.some(model => model.id.trim() === preferred) ? preferred : models[0]?.id.trim() ?? '';
    validationCatalog = signature;
  }
  function closeChooser(restoreFocus = false) {
    const ownedFocus = !!root.activeElement && dialog.contains(root.activeElement);
    chooser = undefined; candidateSearch.value = ''; element('discovery-dialog-error').textContent = ''; element('discovery-dialog-error').hidden = true;
    if (dialog.open) dialog.close();
    if (restoreFocus && ownedFocus && !disposed && discover.isConnected) discover.focus({preventScroll: true});
  }
  function invalidate(message?: string) {
    httpsRequired = false;
    clearKeyError();
    ++generation; const old = pending; pending = undefined; closeChooser(); sayDiscovery('');
    if (old) void request({id: old.id, cancel: true}).catch(() => {});
    controls(); if (message) old?.op === 'discover' ? sayDiscovery(message) : say(message);
  }
  // 仅展示本机宿主脱敏后的已知错误。跨语言时使用稳定错误码，不回显供应商响应。
  function responseError(op: string, result: Response): string {
    const reason = result.error;
    if (op === 'state') return text('本机助手服务设置读取失败，请重试。', '無法連線至本機助手服務，請重試。',
        'Could not reach the local assistant service. Retry the connection.');
    const code = result.code || '';
    if (op === 'test' && code === 'AUTH') {
      return text('服务拒绝了访问，请核对 API Key，或改选有权限的验证模型。', '服務拒絕存取，請檢查 API Key 或選取有權限的驗證模型。', 'Access denied. Check your API key or choose a model you can access.');
    }
    if (code === 'AUTH' || code === 'KEY_REQUIRED') {
      return text(reason || '请核对 API Key 和模型权限。', '請核對 API Key 和模型權限。',
          'Check your API key and permission to use this model.');
    }
    if (code === 'DEFAULT_IN_USE') {
      return text(reason || '请先更换默认模型。', '請先更換預設模型。', 'Choose another default model first.');
    }
    if (recovery === 'reload') {
      return text(reason || '请重新载入设置核对。', '請重新載入設定核對，草稿仍保留。',
          'Reload settings to check the latest changes. Your draft is kept.');
    }
    if (op === 'discover') {
      return text(reason || '未能获取模型列表，请核对配置后重试。',
          '無法取得清單，請檢查位址和協定，或手動新增模型。',
          'Check the URL and protocol, or add models manually.');
    }
    return text(reason || '操作未完成，草稿仍保留。', '操作未完成。請核對服務設定，草稿仍保留。',
        'Check the service settings and try again. Your draft is kept.');
  }
  async function run(op: string, body: object, accept: (value: Response) => void, testedModel?: string): Promise<number|undefined> {
    if (disposed || pending) return undefined;
    httpsRequired = false;
    const value = {op, ...body};
    clearKeyError();
    if (!fitsRequest(value)) {const message = text('模型配置过大，请减少模型数量或缩短名称；草稿仍保留。', '設定過大，請減少模型數量或縮短名稱。草稿仍保留。', 'Reduce the model count or shorten names. Your draft is kept.'); if (op === 'discover') sayDiscovery(message); else say(message, true); return undefined;}
    closeChooser();
    const current = ++generation, id = view.crypto.randomUUID(); pending = {id, op};
    const testPrefix = testedModel ? text(`验证模型“${testedModel}”：`,
        `驗證模型「${testedModel}」 · `, `Check model “${testedModel}” · `) : '';
    if (op === 'state' && !state) summary.textContent = '';
    if (op === 'discover') sayDiscovery(''); else {recovery = undefined; say(op === 'state' ? text('正在连接本机助手服务…', '正在連線至本機助手服務…', 'Connecting to the local assistant…') : op === 'test' ? testPrefix + text('正在验证连接…', '正在驗證連線…', 'Checking connection…') : text('正在保存…', '正在儲存…', 'Saving…'));}
    controls();
    let timer: ReturnType<typeof setTimeout>|undefined;
    const timeout = Error('local timeout');
    try {
      const result = await Promise.race([request({id, request: value}), new Promise<Response>((_, reject) => {
        timer = setTimeout(() => {reject(timeout);}, 32_000);
      })]);
      if (disposed || current !== generation) return undefined;
      if (!result.ok) {
        if (result.code && ['discover', 'test', 'save'].includes(op) &&
            ['INVALID_CREDENTIAL', 'KEY_REQUIRED', 'MISSING_CREDENTIAL'].includes(result.code)) {
          say('');
          sayDiscovery('');
          showKeyError(result.code, result.error || 'API Key');
          return undefined;
        }
        if (result.code === 'HTTPS_REQUIRED' && ['discover', 'test', 'save'].includes(op)) {
          httpsRequired = true;
          say('');
          sayDiscovery('');
          controls();
          field('url').focus();
          return undefined;
        }
        if (op === 'state') recovery = 'retry';
        else if (['SETTINGS_CONFLICT', 'SAVE_UNCONFIRMED', 'REMOVE_UNCONFIRMED', 'UNCONFIRMED', 'NOT_FOUND'].includes(result.code ?? '')) recovery = 'reload';
        const message = responseError(op, result);
        if (op === 'discover') sayDiscovery(message);
        else say(testPrefix + message, true);
        return undefined;
      }
      accept(result); return current;
    } catch (error) {
      const timedOut = error === timeout;
      if (!disposed && current === generation) {
        closeChooser();
        void request({id, cancel: true}).catch(() => {});
        if (op === 'discover') sayDiscovery(timedOut ? text('获取模型列表超时，请重试；已有目录未改变。', '取得模型清單逾時，請重試。現有清單未變更。', 'Fetching models timed out. Try again. The existing list is unchanged.') : text('获取模型列表时连接中断，请重试；已有目录未改变。', '取得模型時連線中斷，請重試。現有清單未變更。', 'The connection was interrupted. Try again. The existing list is unchanged.'));
        else if (op === 'test') say(testPrefix + (timedOut ? text('验证连接超时，请重试。', '驗證連線逾時，請重試。', 'Connection check timed out. Try again.') : text('验证连接时连接中断，请重试。', '驗證時連線中斷，請重試。', 'Connection interrupted. Try again.')), true);
        else {say(timedOut ? text('操作超时，请重新载入设置核对；草稿仍保留。', '操作逾時，請重新載入設定核對。草稿仍保留。', 'Operation timed out. Reload settings to check. Your draft is kept.') : text('连接已中断，请重试或重新载入设置核对；草稿仍保留。', '連線中斷，請重試或重新載入設定核對。草稿仍保留。', 'Connection interrupted. Retry or reload settings to check. Your draft is kept.'), true); recovery = op === 'state' ? 'retry' : 'reload';}
      }
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      if (current === generation) {
        pending = undefined;
        controls();
        if (!element('key-error').hidden) field('key').focus({preventScroll: true});
      }
    }
    return undefined;
  }
  function visibleCandidates() {
    const query = candidateSearch.value.trim().toLocaleLowerCase();
    return chooser?.candidates.filter(model => !query || [model.id, model.name ?? ''].some(value => value.toLocaleLowerCase().includes(query))) ?? [];
  }
  function updateCandidateToggle() {
    const current = chooser;
    if (!current) return;
    const addable = visibleCandidates().filter(model => !current.known.has(model.id));
    candidateToggle.disabled = !addable.length; candidateToggle.textContent = addable.length && addable.every(model => current.picked.has(model.id)) ? text('取消全选', '取消全選', 'Deselect all') : text('全选', '全選', 'Select all');
  }
  function renderCandidates() {
    if (!chooser) return;
    const visible = visibleCandidates(); updateCandidateToggle();
    const list = element('discovery-list'); list.replaceChildren();
    if (!visible.length) {const empty = doc.createElement('p'); empty.textContent = text('没有匹配的模型', '找不到符合的模型', 'No matching models'); list.append(empty);}
    for (const candidate of visible) {
      const label = doc.createElement('label'), checkbox = doc.createElement('input'), name = doc.createElement('span');
      label.className = 'assistant-discovery-choice'; checkbox.type = 'checkbox'; checkbox.value = candidate.id;
      checkbox.disabled = chooser.known.has(candidate.id); checkbox.checked = checkbox.disabled || chooser.picked.has(candidate.id);
      checkbox.onchange = () => {if (!chooser || chooser.owner !== generation || disposed || checkbox.disabled) return; if (checkbox.checked) chooser.picked.add(candidate.id); else chooser.picked.delete(candidate.id); updateCandidateToggle();};
      name.className = 'assistant-discovery-id'; name.textContent = candidate.id; name.title = candidate.name ?? candidate.id;
      label.append(checkbox, name);
      if (checkbox.disabled) {
        const added = doc.createElement('small'), existing = draftModels.find(model => model.id.trim() === candidate.id);
        const images = candidate.inputModalities?.includes('image');
        added.textContent = images !== undefined && existing?.images !== images ? text('图片支持将更新', '圖片支援將更新', 'Image support will be updated') : text('已添加', '已新增', 'Already added'); label.append(added);
      }
      list.append(label);
    }
  }
  function openChooser(models: readonly DiscoveredModel[]) {
    const unique = new Map<string, DiscoveredModel>();
    for (const model of models) {const id = model.id.trim(); if (id && !unique.has(id)) unique.set(id, {...model, id});}
    if (!unique.size) {sayDiscovery(text('服务未返回可用模型，可用“＋ 添加模型”手动填写。', '服務未回傳可用模型，可手動新增模型。', 'No models returned. Add a model manually.')); return;}
    const known = new Set(draftModels.map(model => model.id.trim()).filter(Boolean));
    chooser = {owner: generation, candidates: [...unique.values()], known, picked: new Set([...unique.keys()].filter(id => !known.has(id)))};
    candidateSearch.value = ''; renderCandidates();
    dialog.showModal(); candidateSearch.focus({preventScroll: true});
  }
  function applyCandidates() {
    if (!chooser || chooser.owner !== generation || disposed) {closeChooser(); return;}
    const merged = draftModels.map(model => ({...model})), known = new Set(merged.map(model => model.id.trim()).filter(Boolean));
    let changed = false;
    for (const advertised of chooser.candidates) {
      if (known.has(advertised.id)) {
        const existing = merged.find(model => model.id.trim() === advertised.id)!, images = advertised.inputModalities?.includes('image');
        if (images !== undefined && existing.images !== images) {existing.images = images; changed = true;}
        if (advertised.contextWindow !== undefined && existing.contextWindow !== advertised.contextWindow) {
          existing.contextWindow = advertised.contextWindow; existing.maxTokens = Math.min(existing.maxTokens, existing.contextWindow); changed = true;
        }
        continue;
      }
      if (!chooser.picked.has(advertised.id)) continue;
      known.add(advertised.id); const contextWindow = advertised.contextWindow ?? 131072;
      merged.push({id: advertised.id, ...advertised.name ? {name: advertised.name} : {}, contextWindow, maxTokens: Math.min(advertised.maxTokens ?? 4096, contextWindow), images: advertised.inputModalities?.includes('image') ?? false});
      changed = true;
    }
    const failure = merged.length > MAX_MODELS ? text('每个连接最多支持 1000 个模型，请减少勾选；已有目录未改变。', '每個連線最多支援 1000 個模型，請減少勾選。原清單未變更。', 'Select up to 1000 models per connection. The existing list is unchanged.')
      : !fitsRequest({op: 'save', draft: draft(merged), revision}) ? text('模型配置过大，请减少勾选或缩短名称；已有目录未改变。', '設定過大，請減少勾選或縮短名稱。原清單未變更。', 'Select fewer models or shorten names. The existing list is unchanged.') : '';
    if (failure) {const error = element('discovery-dialog-error'); error.textContent = failure; error.hidden = false; return;}
    if (changed) {draftModels.splice(0, draftModels.length, ...merged); setDirty(true); renderModels();}
    sayDiscovery(''); closeChooser(true);
  }
  function renderModels() {
    const catalog = element('model-list'); catalog.replaceChildren(); element('model-count').textContent = `(${draftModels.length})`;
    search.hidden = draftModels.length <= 6; if (search.hidden) search.value = '';
    const query = search.value.trim().toLocaleLowerCase(), visible = draftModels.filter(model => !query || [model.id, model.name ?? ''].some(value => value.toLocaleLowerCase().includes(query)));
    if (!draftModels.length) {
      const hint = doc.createElement('p'); hint.className = 'assistant-model-empty'; hint.textContent = text('获取可用模型，或添加模型。', '取得可用模型，或手動新增模型。', 'Fetch models or add one manually.'); catalog.append(hint);
    }
    if (draftModels.length && !visible.length) {const hint = doc.createElement('p'); hint.className = 'assistant-model-empty'; hint.textContent = text('没有匹配的模型', '找不到符合的模型', 'No matching models'); catalog.append(hint);}
    for (const model of visible) {
      const row = doc.createElement('div'), id = doc.createElement('input'), name = doc.createElement('input'), remove = doc.createElement('button');
      row.className = 'assistant-model-row';
      id.className = 'assistant-model-id'; id.value = model.id; id.placeholder = text('模型 ID', '模型 ID', 'Model ID'); id.maxLength = 512; id.setAttribute('aria-label', text('模型 ID', '模型 ID', 'Model ID')); id.spellcheck = false;
      name.className = 'assistant-model-name'; name.value = model.name?.trim() === model.id.trim() ? '' : model.name ?? ''; name.placeholder = text('显示名称（可选）', '顯示名稱（選填）', 'Display name (optional)'); name.maxLength = 128; name.setAttribute('aria-label', text('显示名称，可选', '顯示名稱，選填', 'Display name, optional'));
      id.oninput = () => {
        if (disposed) return;
        if (model.id !== id.value) Object.assign(model, fallbackModel(id.value), {name: name.value});
        remove.setAttribute('aria-label', model.id ? text('移除模型 ', '移除模型 ', 'Remove model ') + model.id : text('移除未填写的模型', '移除未填寫的模型', 'Remove unnamed model'));
        invalidate(); setDirty(true); say('');
      };
      name.oninput = () => { if (disposed) return; model.name = name.value; invalidate(); setDirty(true); say(''); };
      remove.type = 'button'; remove.className = 'assistant-model-remove'; const icon = doc.createElementNS('http://www.w3.org/2000/svg', 'svg'); icon.setAttribute('viewBox', '0 0 24 24'); icon.setAttribute('width', '14'); icon.setAttribute('height', '14'); icon.setAttribute('aria-hidden', 'true');
      const path = doc.createElementNS(icon.namespaceURI, 'path'); path.setAttribute('d', 'M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7M14 10v7'); path.setAttribute('fill', 'none'); path.setAttribute('stroke', 'currentColor'); path.setAttribute('stroke-width', '1.5'); icon.append(path); remove.append(icon); remove.setAttribute('aria-label', model.id ? text('移除模型 ', '移除模型 ', 'Remove model ') + model.id : text('移除未填写的模型', '移除未填寫的模型', 'Remove unnamed model'));
      remove.onclick = () => {if (disposed) return; const at = visible.indexOf(model), index = draftModels.indexOf(model); if (index < 0) return; draftModels.splice(index, 1); invalidate(text('模型目录已改变。', '模型清單已變更。', 'Model list changed.')); setDirty(true); renderModels(); const rows = catalog.querySelectorAll<HTMLInputElement>('.assistant-model-id'); (rows[Math.min(at, rows.length - 1)] ?? addModel).focus({preventScroll: true});};
      row.append(id, name, remove); catalog.append(row);
    }
    controls();
  }
  function draft(models = draftModels): Draft {
    return { ...(source ? {id: source.id} : {}), name: field('name').value.trim(), api: protocol.value, baseURL: field('url').value.trim(), auth: 'key', apiKey: field('key').value,
      models: models.map(model => {const {name, ...rest} = model; return {...rest, id: model.id.trim(), ...name?.trim() && name.trim() !== model.id.trim() ? {name: name.trim()} : {}};}) };
  }
  function populateEditor(provider?: Provider) {
    if (!state) return;
    source = provider; revision = state.revision; draftModels.splice(0, draftModels.length, ...provider?.models.map(model => ({...model})) ?? []);
    const prefix = text('连接', '連線', 'Connection ');
    const names = new Set([...state.providers, ...(state.deployment ?? [])].map(row => row.name.trim()));
    let suffix = 1; while (names.has(`${prefix}${suffix}`)) suffix++;
    field('name').value = provider?.name ?? `${prefix}${suffix}`; field('url').value = provider?.baseURL ?? ''; protocol.value = provider?.api ?? 'openai-completions'; field('key').value = '';
    validationModel.value = ''; validationCatalog = ''; validationChanged = false;
    lastDestination = destination();
    explainCredentials();
    search.value = '';
    element('editor-title').textContent = provider ? text('编辑连接', '編輯連線', 'Edit connection') : text('添加连接', '新增連線', 'New connection'); form.hidden = false; setDirty(false); renderModels(); renderList(); sayDiscovery(''); say(''); field('name').focus();
  }
  function loadEditor(provider?: Provider) {
    if (edited && !view.confirm(text('放弃尚未保存的修改？', '捨棄尚未儲存的變更？', 'Discard unsaved changes?'))) return;
    invalidate();
    if (provider && !form.hidden && source?.id === provider.id) {clearEditor(); say(''); return;}
    populateEditor(provider);
  }
  function clearEditor() { form.hidden = true; field('key').value = ''; source = undefined; draftModels.length = 0; setDirty(false); editorHome.append(form); editorHome.hidden = true; renderList(); }
  function renderList() {
    const focused = root.activeElement as HTMLElement|null, owner = source?.id;
    const restoreFocus = !form.hidden && !!focused && form.contains(focused);
    const active = state?.providers.find(provider => provider.id === state?.default.provider);
    const deployment = state?.deployment?.find(provider => provider.id === state?.default.provider);
    const selected = active?.models.find(model => model.id === state?.default.model);
    const currentName = active?.name || deployment?.name;
    const currentModel = selected?.name || state?.default.model;
    summary.textContent = currentName && currentModel && (deployment || selected) ?
        text('当前默认模型 · ', '目前預設模型 · ', 'Default model · ') + currentName + ' / ' + currentModel :
        state?.providers.length ? text('请选择默认模型。', '請選擇預設模型。', 'Choose a default model.') : text('尚未配置模型。添加服务后即可选择模型。', '尚未設定模型。新增服務後即可選擇模型。', 'Add a service to choose a model.');
    if (state) summary.textContent = text('本机助手服务已连接。', '本機助手服務已連線。', 'Local assistant connected. ') +
        summary.textContent;
    if (state && !state.writable) summary.textContent += text(' 当前设置为只读。', ' 目前設定為唯讀。', ' Settings are read-only.');
    // Keep the unique editor connected while its previous provider card is replaced.
    editorHome.append(form); list.replaceChildren(); let activeSlot: HTMLElement|undefined;
    for (const provider of state?.providers ?? []) {
      const row = doc.createElement('div'); row.className = 'assistant-connection'; row.dataset['providerId'] = provider.id;
      const header = doc.createElement('div'); header.className = 'assistant-connection-head';
      const actions = doc.createElement('div'); actions.className = 'assistant-connection-actions';
      const slot = doc.createElement('div'); slot.id = `assistant-provider-editor-${provider.id}`; slot.dataset['assistantEditorSlot'] = '';
      const expanded = !form.hidden && source?.id === provider.id; slot.hidden = !expanded; if (expanded) activeSlot = slot;
      const detail = doc.createElement('div'), title = doc.createElement('strong'), subtitle = doc.createElement('small'); title.textContent = provider.name; detail.className = 'assistant-connection-detail';
      let host = provider.baseURL; try { host = new URL(provider.baseURL).host; } catch {}
      const isDefault = state?.default.provider === provider.id && provider.models.some(model => model.id === state?.default.model);
      subtitle.textContent = host + ' · ' + provider.models.length + text(' 个模型', ' 個模型', ' models') +
          (isDefault ? text(' · 默认连接', ' · 預設連線', ' · Default service') : ''); detail.append(title, subtitle);
      const edit = doc.createElement('button'); edit.type = 'button'; edit.textContent = expanded ? text('收起', '收合', 'Collapse') : text('编辑', '編輯', 'Edit'); edit.dataset['assistantOp'] = 'edit'; edit.setAttribute('aria-controls', slot.id); edit.setAttribute('aria-expanded', String(expanded)); edit.onclick = () => { loadEditor(provider); };
      const route = doc.createElement('div');
      route.className = 'assistant-default';
      const models = doc.createElement('select');
      models.className = 'aegis-select';
      models.setAttribute('aria-label', provider.name + text(' · 默认模型', ' · 預設模型', ' · Default model'));
      models.dataset['assistantOp'] = 'model';
      for (const model of provider.models) {
        const option = doc.createElement('option');
        option.value = model.id;
        option.textContent = model.name && model.name !== model.id ?
            model.name + ' · ' + model.id : model.id;
        option.selected = isDefault && model.id === state?.default.model;
        models.append(option);
      }
      const choose = doc.createElement('button');
      choose.type = 'button';
      choose.dataset['assistantOp'] = 'default';
      const syncSelection = () => {
        const current = isDefault && models.value === state?.default.model;
        choose.textContent = current ? text('当前默认', '目前預設', 'Current default') : text('设为默认', '設為預設', 'Set as default');
        choose.dataset['currentDefault'] = String(!models.value || current);
        choose.disabled = !models.value || current || !state?.writable || !!pending;
      };
      models.onchange = syncSelection;
      syncSelection();
      choose.onclick = () => {
        const model = models.value;
        if (!provider.models.some(item => item.id === model)) return;
        void run('default', {id: provider.id, model}, result => {
          if (!result.state || result.state.default.provider !== provider.id ||
              result.state.default.model !== model) {
            recovery = 'reload';
            say(text('默认模型未确认，请重新载入设置核对。', '預設模型尚未確認，請重新載入設定核對。', 'Default model unconfirmed. Reload settings to check.'), true);
            return;
          }
          state = result.state;
          renderList();
          say(text(result.notice || '默认模型已更新。', '新對話將使用此預設模型。', 'New chats will use this model.'));
        });
      };
      route.append(models, choose);
      const remove = doc.createElement('button'); remove.type = 'button'; remove.textContent = text('移除', '移除', 'Remove'); remove.dataset['assistantOp'] = 'remove';
      remove.onclick = () => {
        if (!state || !view.confirm(text(
            `移除“${provider.name}”？已保存的对话仍保留，使用此连接的对话需切换模型。此操作不会擦除本机保存的密钥。`,
            `移除「${provider.name}」？已儲存的對話和本機金鑰會保留，相關對話須改用其他模型。`,
            `Remove “${provider.name}”? Saved chats and local keys are kept. Choose another model for affected chats.`))) return;
        void run('remove', {id: provider.id, revision: state.revision}, result => {if (result.state) {state = result.state; if (source?.id === provider.id) clearEditor(); else renderList();} say(text(result.notice || '连接已移除。', '連線已移除。', 'Connection removed.'));});
      };
      actions.append(edit, remove); header.append(detail, actions); row.append(header, route, slot); list.append(row);
    }
    if (activeSlot) activeSlot.append(form);
    editorHome.hidden = form.hidden || !!activeSlot;
    if (restoreFocus && owner === source?.id && !form.hidden && (activeSlot || !editorHome.hidden) && focused?.isConnected) focused.focus({preventScroll: true});
  }
  const listeners: Array<() => void> = [];
  function on(node: EventTarget, event: string, fn: EventListener) {node.addEventListener(event, fn); listeners.push(() => node.removeEventListener(event, fn));}
  on(newButton, 'click', () => {if (state) loadEditor();});
  on(stop, 'click', () => {
    if (pending?.op === 'test' || pending?.op === 'discover') {
      invalidate();
      say(text('操作已停止，草稿仍保留。', '操作已停止，草稿仍保留。', 'Stopped. Your draft is kept.'));
    }
  });
  on(close, 'click', () => {if (edited && !view.confirm(text('放弃尚未保存的修改？', '捨棄尚未儲存的變更？', 'Discard unsaved changes?'))) return; invalidate(); clearEditor(); say('');});
  on(addModel, 'click', () => {if (draftModels.length >= MAX_MODELS) return; draftModels.push(fallbackModel('')); search.value = ''; invalidate(); setDirty(true); renderModels(); const input = element('model-list').querySelector<HTMLInputElement>('.assistant-model-row:last-child .assistant-model-id'); input?.focus({preventScroll: true}); input?.scrollIntoView?.({block: 'nearest'});});
  const changed = (event: Event) => {
    if (event.target === search || (event.target as HTMLElement).closest('.assistant-model-row')) return;
    // 回包按请求代次丢弃，用户输入的密钥也只属于原地址和接口。
    if (destination() !== lastDestination) {
      lastDestination = destination();
      field('key').value = '';
      explainCredentials();
    }
    if (event.target === validationModel) validationChanged = true;
    invalidate(); if (!recovery) say(''); if (event.target !== validationModel) setDirty(true);
  };
  on(element('use-https'), 'click', () => {
    const address = field('url');
    const parsed = URL.parse(address.value.trim());
    if (!httpsRequired || parsed?.protocol !== 'http:' || destination() !== lastDestination) return;
    if (parsed.username || parsed.password) return;
    parsed.protocol = 'https:';
    address.value = parsed.href;
    lastDestination = destination();
    address.dispatchEvent(new view.Event('input', {bubbles: true}));
    address.focus();
  });
  on(form, 'input', changed); on(form, 'change', changed); on(search, 'input', renderModels);
  on(form, 'submit', async event => {
    event.preventDefault(); if (!form.reportValidity()) return;
    const error = catalogError(); if (error) {say(error, true); return;}
    const value = draft();
    const before = state, savedRevision = revision, sourceId = source?.id;
    const saveBody = {draft: value, revision: savedRevision, ...!before?.default.provider ? {initialModel: validationModel.value} : {}};
    if (!fitsRequest({op: 'save', ...saveBody})) {
      say(text('模型配置过大，请减少模型数量或缩短名称；草稿仍保留。', '設定過大，請減少模型數量或縮短名稱。草稿仍保留。', 'Reduce the model count or shorten names. Your draft is kept.'), true); return;
    }
    if (!source || !before?.default.provider || validationChanged || value.apiKey || source.baseURL !== value.baseURL || source.api !== value.api) {
      const model = value.models.find(model => model.id === validationModel.value);
      if (!model) {say(text('请选择一个验证模型。', '請選擇一個驗證模型。', 'Choose a model for validation.'), true); return;}
      const checked = await run('test', {draft: {...value, models: [model]}, model: model.id}, () => {}, model.id);
      if (checked === undefined || generation !== checked || disposed || form.hidden) return;
    }
    void run('save', saveBody, result => {
      const saved = result.state?.providers.filter(row => sourceId ? row.id === sourceId : !before?.providers.some(old => old.id === row.id));
      if (!result.state || saved?.length !== 1) {
        recovery = 'reload'; say(text('保存结果未确认，请重新载入设置核对；草稿仍保留。', '儲存結果未確認，請重新載入設定核對。草稿仍保留。', 'Save not confirmed. Reload settings to check. Your draft is kept.'), true); return;
      }
      state = result.state; revision = state.revision; clearEditor();
      say(result.notice?.includes('默认模型尚未更新') ?
          text(result.notice, '連線已儲存，請重新選擇預設模型。', 'Connection saved. Choose a default model again.') :
          text(result.notice || '连接已保存。', '連線已儲存。', 'Connection saved.'));
      if (typeof status.scrollIntoView === 'function') status.scrollIntoView({block: 'nearest'});
    });
  });
  on(discover, 'click', () => {
    void run('discover', {draft: draft([])}, result => { openChooser(result.models ?? []); });
  });
  on(candidateSearch, 'input', renderCandidates);
  on(candidateToggle, 'click', () => {
    const current = chooser;
    if (!current || current.owner !== generation || disposed) return;
    const addable = visibleCandidates().filter(model => !current.known.has(model.id));
    const remove = addable.length > 0 && addable.every(model => current.picked.has(model.id));
    for (const model of addable) {
      if (remove) current.picked.delete(model.id);
      else current.picked.add(model.id);
    }
    renderCandidates();
  });
  on(element('discovery-cancel'), 'click', () => closeChooser(true));
  on(element('discovery-close'), 'click', () => closeChooser(true));
  on(element('discovery-apply'), 'click', applyCandidates);
  on(dialog, 'cancel', event => {event.preventDefault(); closeChooser(true);});
  on(dialog, 'close', () => {if (!dialog.open) chooser = undefined;});
  function focusKey() {
    if (disposed) return;
    if (!state) { deepLink = true; return; }
    if (!state.writable) return;
    if (form.hidden) {
      if (pending && pending.op !== 'state') return;
      populateEditor(state.providers.find(item => item.id === state?.default.provider) ?? state.providers[0]);
    }
    // 同一设置页内跳转不能重置已经输入的草稿或临时密钥。
    const key = field('key');
    key.focus({preventScroll: true});
    if (typeof key.scrollIntoView === 'function') key.scrollIntoView({block: 'center'});
  }
  const reload = () => {
    if (disposed || pending) return;
    const editing = !form.hidden, sourceId = source?.id;
    if (editing && edited && !view.confirm(text('放弃尚未保存的修改并重新读取？', '捨棄尚未儲存的變更並重新讀取？', 'Discard unsaved changes and reload?'))) return;
    void run('state', {}, result => {
      if (!result.state) throw Error('未取得模型设置。'); state = result.state;
      const names = new Map([
        ['openai-completions', text('OpenAI 兼容 Chat Completions', 'OpenAI 相容 Chat Completions', 'OpenAI-compatible Chat Completions')],
        ['openai-responses', 'OpenAI Responses'],
        ['anthropic-messages', 'Anthropic Messages'],
        ['google-generative-ai', 'Google Gemini'],
      ]);
      protocol.replaceChildren(...state.protocols.map(api => {
        const option = doc.createElement('option');
        option.value = api;
        option.textContent = names.get(api) ?? api;
        return option;
      }));
      if (editing) {
        const latest = sourceId === undefined ? undefined : state.providers.find(provider => provider.id === sourceId);
        if (sourceId !== undefined && !latest) {clearEditor(); say(text('连接已被移除。', '連線已移除。', 'Connection removed.')); return;}
        populateEditor(latest);
      } else if (deepLink && state.writable) {
        deepLink = false;
        focusKey();
      } else renderList();
      recovery = undefined; say('');
      if (ready) queueMicrotask(() => { if (!disposed) ready(); });
    });
  };
  on(retryState, 'click', reload); on(reloadState, 'click', reload); reload();
  const dispose = () => {disposed = true; invalidate(); draftModels.length = 0; field('key').value = ''; setDirty(false); for (const off of listeners) off(); editorHome.append(form); list.replaceChildren();};
  return Object.assign(dispose, {focusKey});
}
