// Copyright 2026 GCSA
// The form holds a Profile-local draft; Host owns revisions and credentials.
interface Model {id: string; name?: string; contextWindow: number; maxTokens: number; images: boolean;}
interface DiscoveredModel {id: string; name?: string; contextWindow?: number; maxTokens?: number; inputModalities?: readonly ('text'|'image')[];}
interface Draft {id?: string; name: string; api: string; baseURL: string; auth: 'key'; apiKey?: string; models: Model[];}
interface Provider extends Omit<Draft, 'auth'> {auth: 'key'|'none'; id: string; keyConfigured: boolean;}
interface State {revision: number; writable: boolean; protocols: string[]; providers: Provider[];
  default: {provider: string; model: string}; deployment: Array<{id: string; name: string}>;}
interface Response {ok: boolean; state?: State; error?: string; code?: string; notice?: string; elapsedMs?: number; models?: DiscoveredModel[];}
type Envelope = {id: string; request: object}|{id: string; cancel: true};
// Product limits fit the existing Native settings carrier; neither is a provider guarantee.
const MAX_MODELS = 1000, MAX_REQUEST_BYTES = 128 * 1024;
const fitsRequest = (value: object) => new TextEncoder().encode(JSON.stringify(value)).byteLength <= MAX_REQUEST_BYTES;

export function initializeAssistantModels(root: ShadowRoot, request: (value: Envelope) => Promise<Response>,
    dirty: (value: boolean) => void, translate: (value: string) => string = value => value) {
  const doc = root.ownerDocument;
  function element<T extends HTMLElement>(id: string): T {
    const node = root.querySelector<T>('#assistant-' + id); if (!node) throw Error('模型设置控件缺失'); return node;
  }
  const list = element('connections'), form = element<HTMLFormElement>('editor'), editorHome = element('editor-home'), status = element('status');
  const field = (id: string) => element<HTMLInputElement>(id);
  const protocol = element<HTMLSelectElement>('protocol'), addModel = element<HTMLButtonElement>('add-model'), search = element<HTMLInputElement>('model-search');
  const validationModel = element<HTMLSelectElement>('validation-model');
  let validationCatalog = '', validationChanged = false;
  const save = element<HTMLButtonElement>('save');
  const newButton = element<HTMLButtonElement>('new'), close = element<HTMLButtonElement>('close-editor'), discover = element<HTMLButtonElement>('discover');
  const retryState = element<HTMLButtonElement>('state-retry'), reloadState = element<HTMLButtonElement>('state-reload');
  const dialog = element<HTMLDialogElement>('discovery-dialog'), candidateSearch = element<HTMLInputElement>('discovery-search'), candidateToggle = element<HTMLButtonElement>('discovery-toggle');
  let recovery: 'retry'|'reload'|undefined;
  let chooser: {owner: number; candidates: DiscoveredModel[]; known: Set<string>; picked: Set<string>}|undefined;
  let state: State|undefined, source: Provider|undefined, revision = -1, edited = false, disposed = false, generation = 0;
  let pending: {id: string; op: string}|undefined;
  const draftModels: Model[] = [];
  const fallbackModel = (id: string): Model => ({id, contextWindow: 32768, maxTokens: 4096, images: false});
  const setDirty = (value: boolean) => { edited = value; dirty(value); };
  const say = (message: string, error = false) => { status.textContent = message; status.hidden = !message; status.setAttribute('role', error ? 'alert' : 'status'); };
  const sayDiscovery = (message: string) => {const node = element('discovery-error'); node.textContent = message; node.hidden = !message;};
  function catalogError() {
    const ids = draftModels.map(model => model.id.trim());
    if (!ids.length || ids.some(id => !id)) return '请填写模型 ID，或删除空行后再保存。';
    return new Set(ids).size !== ids.length ? '模型 ID 不能重复，请修改或删除重复行。' : '';
  }
  function controls() {
    renderValidationModels();
    const missingName = !field('name').value.trim();
    field('name').setCustomValidity(missingName ? '请输入连接名称。' : '');
    element('name-error').hidden = form.hidden || !missingName;
    const writing = !!pending && ['save', 'default', 'remove'].includes(pending.op);
    let valid = true;
    for (const node of form.querySelectorAll<HTMLInputElement|HTMLSelectElement|HTMLTextAreaElement|HTMLButtonElement>('input,select,textarea,button')) {node.disabled = writing; valid = valid && node.validity.valid;}
    save.disabled = !!pending || !state?.writable || !valid || !!catalogError();
    save.textContent = pending?.op === 'test' ? '正在验证…' : source ? '保存' : '创建提供商';
    for (const node of root.querySelectorAll<HTMLButtonElement>('[data-assistant-op]')) node.disabled = !!pending || node.dataset['currentDefault'] === 'true';
    form.setAttribute('aria-busy', String(!!pending));
    discover.disabled = !!pending; discover.textContent = pending?.op === 'discover' ? '正在获取模型…' : '获取模型列表';
    addModel.disabled = writing || draftModels.length >= MAX_MODELS;
    newButton.disabled = !!pending || !state; close.disabled = writing;
    retryState.hidden = recovery !== 'retry'; reloadState.hidden = recovery !== 'reload'; retryState.disabled = reloadState.disabled = !!pending;
  }
  function renderValidationModels() {
    const models = draftModels.filter(model => model.id.trim());
    const signature = JSON.stringify(models.map(model => [model.id.trim(), model.name]));
    element('validation-label').hidden = models.length === 0;
    element('validation-purpose').textContent = translate(state?.default.provider ? '验证模型' : '验证并设为默认的模型');
    validationModel.required = models.length > 0;
    if (signature === validationCatalog) return;
    const selected = validationModel.value;
    const preferred = source?.id === state?.default.provider ? state?.default.model : undefined;
    validationModel.replaceChildren(...models.map(model => {
      const option = doc.createElement('option'); option.value = model.id.trim();
      option.textContent = model.name?.trim() ? `${model.name.trim()} (${option.value})` : option.value;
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
    ++generation; const old = pending; pending = undefined; closeChooser(); sayDiscovery('');
    if (old) void request({id: old.id, cancel: true}).catch(() => {});
    controls(); if (message) old?.op === 'discover' ? sayDiscovery(message) : say(message);
  }
  async function run(op: string, body: object, accept: (value: Response) => void, testedModel?: string): Promise<number|undefined> {
    if (disposed || pending) return undefined;
    const value = {op, ...body};
    if (!fitsRequest(value)) {const message = '模型配置过大，请减少模型数量或缩短名称；草稿仍保留。'; if (op === 'discover') sayDiscovery(message); else say(message, true); return undefined;}
    closeChooser();
    const current = ++generation, id = doc.defaultView!.crypto.randomUUID(); pending = {id, op};
    const testPrefix = testedModel ? `验证模型“${testedModel}”：` : '';
    if (op === 'discover') sayDiscovery(''); else {recovery = undefined; say(op === 'state' ? '正在读取模型设置…' : op === 'test' ? `${testPrefix}正在验证连接…` : '正在保存…');}
    controls();
    let timer: ReturnType<typeof setTimeout>|undefined, timedOut = false;
    try {
      const result = await Promise.race([request({id, request: value}), new Promise<Response>((_, reject) => {
        timer = setTimeout(() => {timedOut = true; reject(Error('local timeout'));}, 32_000);
      })]);
      if (disposed || current !== generation) return undefined;
      if (!result.ok) {
        if (op === 'state') recovery = 'retry';
        else if (['SETTINGS_CONFLICT', 'SAVE_UNCONFIRMED', 'REMOVE_UNCONFIRMED', 'UNCONFIRMED', 'NOT_FOUND'].includes(result.code ?? '')) recovery = 'reload';
        // The authorized Host owns localized, redacted response errors. A local
        // transport rejection below is never shown as its raw Error.message.
        if (op === 'discover') sayDiscovery(result.error || '未能获取模型列表，请核对配置后重试。');
        else {
          say(testPrefix + (op === 'test' && result.code === 'AUTH'
            ? '服务拒绝了访问，请核对 API Key，或改选有权限的验证模型。'
            : result.error || '操作未完成，草稿仍保留。'), true);
        }
        return undefined;
      }
      accept(result); return current;
    } catch {
      if (!disposed && current === generation) {
        closeChooser();
        void request({id, cancel: true}).catch(() => {});
        if (op === 'discover') sayDiscovery(timedOut ? '获取模型列表超时，请重试；已有目录未改变。' : '获取模型列表时连接中断，请重试；已有目录未改变。');
        else if (op === 'test') say(testPrefix + (timedOut ? '验证连接超时，请重试。' : '验证连接时连接中断，请重试。'), true);
        else {say(timedOut ? '操作超时，请重新载入设置核对；草稿仍保留。' : '连接已中断，请重试或重新载入设置核对；草稿仍保留。', true); recovery = op === 'state' ? 'retry' : 'reload';}
      }
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      if (current === generation) { pending = undefined; controls(); }
    }
    return undefined;
  }
  function visibleCandidates() {
    const query = candidateSearch.value.trim().toLocaleLowerCase();
    return chooser?.candidates.filter(model => !query || [model.id, model.name ?? ''].some(value => value.toLocaleLowerCase().includes(query))) ?? [];
  }
  function updateCandidateToggle() {
    const addable = visibleCandidates().filter(model => !chooser!.known.has(model.id));
    candidateToggle.disabled = !addable.length; candidateToggle.textContent = addable.length && addable.every(model => chooser!.picked.has(model.id)) ? '取消全选' : '全选';
  }
  function renderCandidates() {
    if (!chooser) return;
    const visible = visibleCandidates(); updateCandidateToggle();
    const list = element('discovery-list'); list.replaceChildren();
    if (!visible.length) {const empty = doc.createElement('p'); empty.textContent = '没有匹配的模型'; list.append(empty);}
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
        added.textContent = images !== undefined && existing?.images !== images ? '图片支持将更新' : '已添加'; label.append(added);
      }
      list.append(label);
    }
  }
  function openChooser(models: readonly DiscoveredModel[], notice = '') {
    const unique = new Map<string, DiscoveredModel>();
    for (const model of models) {const id = model.id.trim(); if (id && !unique.has(id)) unique.set(id, {...model, id});}
    if (!unique.size) {sayDiscovery('服务未返回可用模型，可用“＋ 添加模型”手动填写。'); return;}
    const known = new Set(draftModels.map(model => model.id.trim()).filter(Boolean));
    chooser = {owner: generation, candidates: [...unique.values()], known, picked: new Set([...unique.keys()].filter(id => !known.has(id)))};
    candidateSearch.value = ''; renderCandidates();
    const note = element('discovery-dialog-error'); note.textContent = notice; note.hidden = !notice;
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
      known.add(advertised.id); const contextWindow = advertised.contextWindow ?? 32768;
      merged.push({id: advertised.id, ...advertised.name ? {name: advertised.name} : {}, contextWindow, maxTokens: Math.min(advertised.maxTokens ?? 4096, contextWindow), images: advertised.inputModalities?.includes('image') ?? false});
      changed = true;
    }
    const failure = merged.length > MAX_MODELS ? '每个连接最多支持 1000 个模型，请减少勾选；已有目录未改变。'
      : !fitsRequest({op: 'save', draft: draft(merged), revision}) ? '模型配置过大，请减少勾选或缩短名称；已有目录未改变。' : '';
    if (failure) {const error = element('discovery-dialog-error'); error.textContent = failure; error.hidden = false; return;}
    if (changed) {draftModels.splice(0, draftModels.length, ...merged); setDirty(true); renderModels();}
    sayDiscovery(''); closeChooser(true);
  }
  function renderModels() {
    const catalog = element('model-list'); catalog.replaceChildren(); element('model-count').textContent = `(${draftModels.length})`;
    search.hidden = draftModels.length <= 6; if (search.hidden) search.value = '';
    const query = search.value.trim().toLocaleLowerCase(), visible = draftModels.filter(model => !query || [model.id, model.name ?? ''].some(value => value.toLocaleLowerCase().includes(query)));
    if (!draftModels.length) {
      const hint = doc.createElement('p'); hint.className = 'assistant-model-empty'; hint.textContent = '获取模型列表，或添加模型。'; catalog.append(hint);
    }
    if (draftModels.length && !visible.length) {const hint = doc.createElement('p'); hint.className = 'assistant-model-empty'; hint.textContent = '没有匹配的模型'; catalog.append(hint);}
    for (const model of visible) {
      const row = doc.createElement('div'), id = doc.createElement('input'), name = doc.createElement('input'), remove = doc.createElement('button');
      row.className = 'assistant-model-row';
      id.className = 'assistant-model-id'; id.value = model.id; id.placeholder = '模型 ID'; id.maxLength = 512; id.setAttribute('aria-label', '模型 ID'); id.spellcheck = false;
      name.className = 'assistant-model-name'; name.value = model.name ?? ''; name.placeholder = '显示名称（可选）'; name.maxLength = 128; name.setAttribute('aria-label', '显示名称，可选');
      id.oninput = () => {
        if (disposed) return;
        if (model.id !== id.value) Object.assign(model, fallbackModel(id.value));
        remove.setAttribute('aria-label', model.id ? `移除模型 ${model.id}` : '移除未填写的模型');
        invalidate(); setDirty(true); say('');
      };
      name.oninput = () => { if (disposed) return; model.name = name.value; invalidate(); setDirty(true); say(''); };
      remove.type = 'button'; remove.className = 'assistant-model-remove'; const icon = doc.createElementNS('http://www.w3.org/2000/svg', 'svg'); icon.setAttribute('viewBox', '0 0 24 24'); icon.setAttribute('width', '14'); icon.setAttribute('height', '14'); icon.setAttribute('aria-hidden', 'true');
      const path = doc.createElementNS(icon.namespaceURI, 'path'); path.setAttribute('d', 'M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7M14 10v7'); path.setAttribute('fill', 'none'); path.setAttribute('stroke', 'currentColor'); path.setAttribute('stroke-width', '1.5'); icon.append(path); remove.append(icon); remove.setAttribute('aria-label', model.id ? `移除模型 ${model.id}` : '移除未填写的模型');
      remove.onclick = () => {if (disposed) return; const at = visible.indexOf(model), index = draftModels.indexOf(model); if (index < 0) return; draftModels.splice(index, 1); invalidate('模型目录已改变。'); setDirty(true); renderModels(); const rows = catalog.querySelectorAll<HTMLInputElement>('.assistant-model-id'); (rows[Math.min(at, rows.length - 1)] ?? addModel).focus({preventScroll: true});};
      row.append(id, name, remove); catalog.append(row);
    }
    controls();
  }
  function draft(models = draftModels): Draft {
    return { ...(source ? {id: source.id} : {}), name: field('name').value.trim(), api: protocol.value, baseURL: field('url').value.trim(), auth: 'key', apiKey: field('key').value,
      models: models.map(model => {const {name, ...rest} = model; return {...rest, id: model.id.trim(), ...name?.trim() ? {name: name.trim()} : {}};}) };
  }
  function populateEditor(provider?: Provider) {
    source = provider; revision = state!.revision; draftModels.splice(0, draftModels.length, ...provider?.models.map(model => ({...model})) ?? []);
    const names = new Set([...(state?.providers ?? []), ...(state?.deployment ?? [])].map(row => row.name.trim()));
    let suffix = 1; while (names.has(`连接${suffix}`)) suffix++;
    field('name').value = provider?.name ?? `连接${suffix}`; field('url').value = provider?.baseURL ?? ''; protocol.value = provider?.api ?? 'openai-completions'; field('key').value = '';
    validationModel.value = ''; validationCatalog = ''; validationChanged = false;
    field('key').placeholder = provider?.keyConfigured ? '已保存；留空沿用原 Key' : '输入此服务的 API Key';
    element('key-hint').textContent = (provider?.keyConfigured ? '更换地址或协议后需重新输入 Key。已保存的 Key 不会回显。' : 'Key 只用于这个连接，保存在当前浏览器个人资料中。') + '获取列表不验证 Key；保存时会向所选验证模型发送一条简短测试消息。';
    element('editor-title').textContent = provider ? '编辑连接' : '添加连接'; form.hidden = false; setDirty(false); renderModels(); renderList(); sayDiscovery(''); say(''); field('name').focus();
  }
  function loadEditor(provider?: Provider) {
    if (edited && !doc.defaultView!.confirm('放弃尚未保存的修改？')) return;
    invalidate();
    if (provider && !form.hidden && source?.id === provider.id) {clearEditor(); say(''); return;}
    populateEditor(provider);
  }
  function clearEditor() { form.hidden = true; field('key').value = ''; source = undefined; draftModels.length = 0; setDirty(false); editorHome.append(form); editorHome.hidden = true; renderList(); }
  function renderList() {
    const focused = root.activeElement as HTMLElement|null, owner = source?.id;
    const restoreFocus = !form.hidden && !!focused && form.contains(focused);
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
      subtitle.textContent = `${host} · ${provider.models.length} 个模型${isDefault ? ' · 默认连接' : ''}`; detail.append(title, subtitle);
      const edit = doc.createElement('button'); edit.type = 'button'; edit.textContent = expanded ? '收起' : '编辑'; edit.dataset['assistantOp'] = 'edit'; edit.setAttribute('aria-controls', slot.id); edit.setAttribute('aria-expanded', String(expanded)); edit.onclick = () => loadEditor(provider);
      const choose = doc.createElement('button'); choose.type = 'button'; choose.textContent = '设为默认'; choose.dataset['assistantOp'] = 'default'; choose.disabled = isDefault; choose.dataset['currentDefault'] = String(isDefault);
      choose.onclick = () => { if (!provider.models[0]) return; void run('default', {id: provider.id, model: provider.models[0].id}, result => {if (result.state) {state = result.state; renderList();} say(result.notice || '默认模型已更新。');}); };
      const remove = doc.createElement('button'); remove.type = 'button'; remove.textContent = '移除'; remove.dataset['assistantOp'] = 'remove';
      remove.onclick = () => {
        if (!doc.defaultView!.confirm(`移除“${provider.name}”？已保存的对话仍保留，使用此连接的对话需切换模型。此操作不会擦除本机保存的密钥。`)) return;
        void run('remove', {id: provider.id, revision: state!.revision}, result => {if (result.state) {state = result.state; if (source?.id === provider.id) clearEditor(); else renderList();} say(result.notice || '连接已移除。');});
      };
      actions.append(choose, edit, remove); header.append(detail, actions); row.append(header, slot); list.append(row);
    }
    if (!state?.providers.length) {const empty = doc.createElement('p'); empty.textContent = '还没有添加模型服务。'; list.append(empty);}
    if (activeSlot) activeSlot.append(form);
    editorHome.hidden = form.hidden || !!activeSlot;
    if (restoreFocus && owner === source?.id && !form.hidden && (activeSlot || !editorHome.hidden) && focused?.isConnected) focused.focus({preventScroll: true});
  }
  const listeners: Array<() => void> = [];
  function on(node: EventTarget, event: string, fn: EventListener) {node.addEventListener(event, fn); listeners.push(() => node.removeEventListener(event, fn));}
  on(newButton, 'click', () => {if (state) loadEditor();});
  on(close, 'click', () => {if (edited && !doc.defaultView!.confirm('放弃尚未保存的修改？')) return; invalidate(); clearEditor(); say('');});
  on(addModel, 'click', () => {if (draftModels.length >= MAX_MODELS) return; draftModels.push(fallbackModel('')); search.value = ''; invalidate(); setDirty(true); renderModels(); const input = element('model-list').querySelector<HTMLInputElement>('.assistant-model-row:last-child .assistant-model-id'); input?.focus({preventScroll: true}); input?.scrollIntoView?.({block: 'nearest'});});
  const changed = (event: Event) => {
    if (event.target === search || (event.target as HTMLElement).closest('.assistant-model-row')) return;
    if (event.target === validationModel) validationChanged = true;
    invalidate(); if (!recovery) say(''); if (event.target !== validationModel) setDirty(true);
  };
  on(form, 'input', changed); on(form, 'change', changed); on(search, 'input', renderModels);
  on(form, 'submit', async event => {
    event.preventDefault(); if (!form.reportValidity()) return;
    const error = catalogError(); if (error) {say(error, true); return;}
    const value = draft();
    const before = state, savedRevision = revision, sourceId = source?.id;
    const saveBody = {draft: value, revision: savedRevision, ...!before?.default.provider ? {initialModel: validationModel.value} : {}};
    if (!fitsRequest({op: 'save', ...saveBody})) {
      say('模型配置过大，请减少模型数量或缩短名称；草稿仍保留。', true); return;
    }
    if (!source || !before?.default.provider || validationChanged || value.apiKey || source.baseURL !== value.baseURL || source.api !== value.api) {
      const model = value.models.find(model => model.id === validationModel.value);
      if (!model) {say('请选择一个验证模型。', true); return;}
      const checked = await run('test', {draft: {...value, models: [model]}, model: model.id}, () => {}, model.id);
      if (checked === undefined || generation !== checked || disposed || form.hidden) return;
    }
    void run('save', saveBody, result => {
      const saved = result.state?.providers.filter(row => sourceId ? row.id === sourceId : !before?.providers.some(old => old.id === row.id));
      if (!result.state || saved?.length !== 1) {
        recovery = 'reload'; say('保存结果未确认，请重新载入设置核对；草稿仍保留。', true); return;
      }
      state = result.state; revision = state.revision; clearEditor();
      say(result.notice || '连接已保存。'); status.scrollIntoView?.({block: 'nearest'});
    });
  });
  on(discover, 'click', () => void run('discover', {draft: draft([])}, result => openChooser(result.models ?? [], result.notice)));
  on(candidateSearch, 'input', renderCandidates);
  on(candidateToggle, 'click', () => {
    if (!chooser || chooser.owner !== generation || disposed) return;
    const addable = visibleCandidates().filter(model => !chooser!.known.has(model.id)), remove = addable.length > 0 && addable.every(model => chooser!.picked.has(model.id));
    for (const model of addable) {if (remove) chooser.picked.delete(model.id); else chooser.picked.add(model.id);} renderCandidates();
  });
  on(element('discovery-cancel'), 'click', () => closeChooser(true));
  on(element('discovery-close'), 'click', () => closeChooser(true));
  on(element('discovery-apply'), 'click', applyCandidates);
  on(dialog, 'cancel', event => {event.preventDefault(); closeChooser(true);});
  on(dialog, 'close', () => {if (!dialog.open) chooser = undefined;});
  const reload = () => {
    if (disposed || pending) return;
    const editing = !form.hidden, sourceId = source?.id;
    if (editing && edited && !doc.defaultView!.confirm('放弃尚未保存的修改并重新读取？')) return;
    void run('state', {}, result => {
      if (!result.state) throw Error('未取得模型设置。'); state = result.state;
      protocol.replaceChildren(...state.protocols.map(api => {const option = doc.createElement('option'); option.value = api; option.textContent = ({'openai-completions': 'OpenAI 兼容 Chat Completions', 'openai-responses': 'OpenAI Responses', 'anthropic-messages': 'Anthropic Messages', 'google-generative-ai': 'Google Gemini'} as Record<string, string>)[api] || api; return option;}));
      if (editing) {
        const latest = sourceId === undefined ? undefined : state.providers.find(provider => provider.id === sourceId);
        if (sourceId !== undefined && !latest) {clearEditor(); say('连接已被移除。'); return;}
        populateEditor(latest);
      } else renderList();
      recovery = undefined; say('');
    });
  };
  on(retryState, 'click', reload); on(reloadState, 'click', reload); reload();
  return () => {disposed = true; invalidate(); draftModels.length = 0; field('key').value = ''; setDirty(false); for (const off of listeners) off(); editorHome.append(form); list.replaceChildren();};
}
