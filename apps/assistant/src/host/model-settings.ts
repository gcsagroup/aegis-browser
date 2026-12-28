import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { Context } from '@deepseek-ai/cordis';
import { credentialRef } from '@deepseek-ai/dsh-credentials';
import type {} from '@deepseek-ai/dsh-settings';
import type {} from '@deepseek-ai/dsh-agent-default-model';
import { supportedProtocols, type PiAiProviderProfile, type PiAiModelProfile } from '@deepseek-ai/dsh-llm-pi-ai';
import type { AssistantDiscoveredModel, AssistantModelSettings, AssistantProviderDraft, AssistantProviderView, ModelSettingsRequest, ModelSettingsResponse } from '../model-settings.ts';
import { ModelProbeError, probeModel } from './model-probe.ts';
import {discoverCloudCapacities} from './model-capacity.ts';
import {uiText} from '../ui-locale.ts';
import {catalogModel, catalogReasoning} from './catalog-reasoning.ts';
import {ollamaReasoning} from './ollama-thinking.ts';
import type {Defaults} from './model-defaults.ts';
import AssistantDefaultModel, { ModelConfigurationBusy } from './model-selection.ts';
import type { ModelSelection } from '@deepseek-ai/dsh-agent';

const ns = 'model-providers', routePattern = /^aegis-user-[a-f0-9-]{36}$/;
// Product admission limits match the existing Native settings carrier.
const MAX_MODELS = 1000, MAX_REQUEST_BYTES = 128 * 1024, MAX_RESPONSE_BYTES = 256 * 1024;
const bytes = (value: object) => Buffer.byteLength(JSON.stringify(value), 'utf8');
const tooLarge = () => new SettingsError('MODEL_LIMIT', '模型目录或配置过大，请减少模型数量或缩短名称；已有配置和草稿仍保留。');
const object = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const text = (x: unknown, max: number): x is string => typeof x === 'string' && !!x.trim() && x.length <= max && !/[\x00-\x1f]/.test(x);
class SettingsError extends Error { constructor(readonly code: string, message: string) { super(message); } }

// Only stable provider facts are localized. Never expose provider messages,
// URLs, bodies, credentials or stacks, or treat English wording as a protocol.
function discoveryError(error: Record<string, unknown>): SettingsError {
  const status = object(error.failure) ? error.failure.status : undefined;
  if (typeof status === 'number' && Number.isInteger(status) && status >= 400 && status <= 599) {
    if (status === 401 || status === 403)
      return new SettingsError('AUTH', '服务拒绝了模型列表请求。请核对 API Key 和模型列表访问权限。');
    if (status === 402) return new SettingsError('PAYMENT_REQUIRED', uiText('answer.balance'));
    if (status === 429)
      return new SettingsError('RATE_LIMIT', '获取模型列表过于频繁，请稍后重试。');
    if (status >= 500)
      return new SettingsError('SERVER', '模型列表服务暂时不可用，请稍后重试。');
    return new SettingsError('DISCOVERY_FAILED', '模型列表接口返回 HTTP ' + status + '。请核对 API 地址和接口设置；也可手动添加模型。');
  }
  // Node fetch normally wraps its stable system/Undici code in TypeError.cause.
  // Bound both depth and identity; unknown or cyclic causes stay unclassified.
  const seen = new Set<object>();
  let current: unknown = error;
  for (let depth = 0; depth < 6 && object(current) && !seen.has(current); depth++) {
    seen.add(current);
    if (current instanceof SyntaxError)
      return new SettingsError('DISCOVERY_INVALID_RESPONSE', '模型列表接口返回的内容不是有效 JSON。请检查 API 地址和接口设置；也可手动添加模型。');
    if (current.code === 'ENOTFOUND' || current.code === 'EAI_AGAIN')
      return new SettingsError('DISCOVERY_DNS', '无法解析模型服务域名。请检查服务地址、网络或 DNS 设置后重试。');
    if (current.code === 'ECONNREFUSED')
      return new SettingsError('DISCOVERY_CONNECTION_REFUSED', '连接被拒绝。请检查模型服务是否已启动、地址和端口是否正确。');
    if (['ERR_TLS_CERT_ALTNAME_INVALID', 'CERT_HAS_EXPIRED', 'CERT_NOT_YET_VALID', 'DEPTH_ZERO_SELF_SIGNED_CERT',
      'SELF_SIGNED_CERT_IN_CHAIN', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'UNABLE_TO_GET_ISSUER_CERT', 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY'].includes(typeof current.code === 'string' ? current.code : ''))
      return new SettingsError('DISCOVERY_TLS', '与模型服务建立安全连接失败。请检查服务证书和系统时间，或联系服务提供方。');
    if (current.code === 'ECONNRESET')
      return new SettingsError('DISCOVERY_CONNECTION_RESET', '获取模型列表时连接中断，请检查网络或稍后重试；已有配置和草稿仍保留。');
    if (current.code === 'UND_ERR_CONNECT_TIMEOUT')
      return new SettingsError('DISCOVERY_CONNECT_TIMEOUT', '与模型服务建立连接超时，请检查服务地址和网络后重试。');
    current = current.cause;
  }
  return new SettingsError('DISCOVERY_FAILED', '服务未能提供模型列表，请核对 API 地址、Key 和模型列表接口；也可手动添加模型。');
}
const invalid = () => new SettingsError('INVALID_CONFIG', '配置无效，请检查服务地址、协议和模型参数。');
const SAVE_NOTICE = '连接已保存，可在助手中选择模型。';
const DEFAULT_UNCONFIRMED_NOTICE = '连接已保存，但默认模型尚未更新。请点击“设为默认”重试。';
const DEFAULT_NOTICE = '默认模型已更新，新对话将使用它。';
function serviceReasoning(thinking: AssistantDiscoveredModel['thinking'], previous: PiAiModelProfile | undefined, priorDefault: string | undefined) {
  return thinking && (previous?.reasoningEfforts === undefined || priorDefault !== undefined) ? ollamaReasoning(thinking) : undefined;
}
function publicProvider(id: string, row: PiAiProviderProfile, keyConfigured: boolean): AssistantProviderView {
  return { id, name: row.displayName ?? id, api: row.api ?? '', baseURL: row.baseURL ?? '', auth: row.apiKeyEnv ? 'key' : 'none', keyConfigured,
    models: (row.models ?? []).map(model => ({ id: model.id, ...model.name ? { name: model.name } : {},
      contextWindow: model.contextWindow ?? row.defaultContextWindow ?? 131072,
      maxTokens: model.maxTokens ?? row.defaultMaxTokens ?? 4096, images: model.input?.includes('image') ?? false })) };
}
function stateResult(state: AssistantModelSettings, notice?: string): ModelSettingsResponse {
  const result = {ok: true as const, state, ...notice === undefined ? {} : {notice}};
  if (bytes(result) > MAX_RESPONSE_BYTES) throw tooLarge();
  return result;
}

/** Revalidate one selected user model, using the same settings/credential owners
 * as the editor. Only the exact official Cloud service supplies an effective
 * window; local/proxy architecture maxima are deliberately not adopted. Network
 * failure keeps the cached declaration. A concurrent edit always wins the CAS. */
export async function refreshSelectedModelMetadata(host: Context, selection: Pick<ModelSelection, 'provider'|'model'>,
  signal?: AbortSignal): Promise<{revision: number | undefined; imageCapabilityConfirmed: boolean}> {
  signal?.throwIfAborted();
  const before = host.settings.describe().find(row => row.ns === ns);
  const snapshot = (imageCapabilityConfirmed: boolean, revision = before?.revision) => ({revision, imageCapabilityConfirmed});
  if (!routePattern.test(selection.provider)) return snapshot(true);
  if (!before || !object(before.value) || !object(before.value.providers)) return snapshot(false);
  const route = before.value.providers[selection.provider] as PiAiProviderProfile | undefined;
  if (!route || route.api !== 'openai-completions' || route.baseURL?.replace(/\/$/, '') !== 'https://ollama.com/v1') return snapshot(true);
  const model = route.models?.find(row => row.id === selection.model);
  if (!model) return snapshot(false);
  const active = AbortSignal.any([AbortSignal.timeout(15_000), ...signal ? [signal] : []]);
  try {
    const apiKey = route.apiKeyEnv ? (await host.credentials.resolve(credentialRef(route.apiKeyEnv)))?.value : undefined;
    active.throwIfAborted();
    const details = await discoverCloudCapacities([{id: model.id,
      ...model.contextWindow !== undefined ? {contextWindow: model.contextWindow} : {},
      ...model.input !== undefined ? {inputModalities: [...model.input]} : {}}], route.baseURL, apiKey, active);
    const [detail] = details.models, imageCapabilityConfirmed = details.imageCapabilitiesConfirmed?.includes(model.id) === true;
    if (!detail) return snapshot(false);
    const contextWindow = detail.contextWindow ?? model.contextWindow;
    const input = detail.inputModalities ?? model.input;
    const maxTokens = contextWindow === undefined || model.maxTokens === undefined ? model.maxTokens : Math.min(model.maxTokens, contextWindow);
    const priorDefaults = (before.value.reasoningDefaults as Record<string, Defaults> | undefined)?.[selection.provider];
    const sameDefaults = priorDefaults?.baseURL === route.baseURL ? priorDefaults : undefined;
    // Lazy admission/catalog repair fills legacy gaps. Existing declarations,
    // including explicit false, change only through an explicit settings save.
    const reasoning = model.reasoningEfforts === undefined ? serviceReasoning(detail.thinking, model, undefined) : undefined;
    const updated: PiAiModelProfile = {...model,
      ...reasoning ? {reasoningEfforts: reasoning.reasoningEfforts, ...reasoning.compat || model.compat ? {compat: {...reasoning.compat, ...model.compat}} : {}} : {},
      ...contextWindow !== undefined ? {contextWindow} : {}, ...maxTokens !== undefined ? {maxTokens} : {},
      ...input !== undefined ? {input: [...input]} : {}};
    const defaults: Defaults | undefined = reasoning?.defaultEffort === undefined ? undefined : {
      baseURL: route.baseURL, models: {...sameDefaults?.models, [model.id]: reasoning.defaultEffort}};
    if (JSON.stringify(updated) === JSON.stringify(model) && (!defaults || JSON.stringify(defaults) === JSON.stringify(priorDefaults))) return snapshot(imageCapabilityConfirmed);
    let committedRevision = before.revision;
    await (host.agentDefaultModel as AssistantDefaultModel).editModels(async () => {
      active.throwIfAborted();
      await host.settings.mutate(ns, [{op: 'set', path: ['providers', selection.provider], value: {...route,
        models: route.models!.map(row => row.id !== model.id ? row : updated)}},
        ...defaults ? [{op: 'set' as const, path: ['reasoningDefaults', selection.provider], value: defaults}] : []], before.revision);
      committedRevision = host.settings.describe().find(row => row.ns === ns)!.revision;
    });
    return snapshot(imageCapabilityConfirmed, committedRevision);
  } catch (error) {
    // Metadata is optional. Never overwrite a concurrent edit, borrow another
    // endpoint's credential, or convert an unavailable lookup to text-only.
    signal?.throwIfAborted();
    if (error instanceof ModelConfigurationBusy || object(error) && error.code === 'SETTINGS_CONFLICT') throw error;
    return snapshot(false);
  }
}
function endpoint(value: unknown): string {
  if (!text(value, 4096)) throw invalid();
  let url: URL; try { url = new URL(value); } catch { throw invalid(); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw invalid();
  return url.href.replace(/\/$/, '');
}
function draftOf(value: unknown, purpose: 'save'|'test'|'discover'): AssistantProviderDraft {
  if (object(value) && Array.isArray(value.models) && value.models.length > MAX_MODELS) throw tooLarge();
  if (!object(value) || typeof value.name !== 'string' || (purpose === 'save' || value.name !== '') && !text(value.name, 80) || !supportedProtocols().includes(String(value.api))
    || !['key', 'none'].includes(String(value.auth)) || value.id !== undefined && !routePattern.test(String(value.id))
    || value.apiKey !== undefined && (typeof value.apiKey !== 'string' || value.apiKey.length > 8192 || value.apiKey !== '' && !value.apiKey.trim() || /[\r\n\x00]/.test(value.apiKey))
    || !Array.isArray(value.models) || purpose !== 'discover' && !value.models.length) throw invalid();
  const baseURL = endpoint(value.baseURL);
  const target = new URL(baseURL);
  if (target.protocol === 'http:' && target.hostname.replace(/\.$/, '') === 'ollama.com')
    throw new SettingsError('HTTPS_REQUIRED', uiText('settings.secureCloud'));
  const seen = new Set<string>();
  const models = value.models.map(model => {
    if (!object(model) || !text(model.id, 512) || seen.has(model.id) || model.name !== undefined && !text(model.name, 128)
      || !Number.isSafeInteger(model.contextWindow) || Number(model.contextWindow) < 256 || Number(model.contextWindow) > 2_000_000
      || !Number.isSafeInteger(model.maxTokens) || Number(model.maxTokens) < 1 || Number(model.maxTokens) > Number(model.contextWindow)
      || typeof model.images !== 'boolean') throw invalid();
    seen.add(model.id);
    return { id: model.id, ...model.name === undefined ? {} : { name: model.name as string },
      contextWindow: Number(model.contextWindow), maxTokens: Number(model.maxTokens), images: model.images };
  });
  return { ...value.id === undefined ? {} : { id: String(value.id) }, name: value.name, api: String(value.api),
    baseURL, auth: value.auth as 'key' | 'none',
    ...value.apiKey ? { apiKey: String(value.apiKey) } : {}, models };
}

/** Configuration facade only: official settings own revisions/writes, credentials
 * own secrets, and llm owns discovery/default selection. It registers no tool. */
export function createModelSettings(host: Context) {
  const descriptor = () => {
    const value = host.settings.describe().find(row => row.ns === ns);
    if (!value || !object(value.value) || !object(value.value.providers)) throw new SettingsError('UNAVAILABLE', '模型设置尚未就绪，请重新打开设置。');
    return { ...value, providers: value.value.providers as Record<string, PiAiProviderProfile>,
      reasoningDefaults: (value.value.reasoningDefaults ?? {}) as Record<string, Defaults> };
  };
  // A deployment adapter must never be claimed by a user edit, even if its ID
  // happens to look like one of ours. PiAi hot conflicts are otherwise log-only.
  const reserved = new Set(host.llm.listProviders().map(row => row.id).filter(id => !Object.hasOwn(descriptor().providers, id)));
  function saved(id: string | undefined) {
    if (id === undefined) return undefined;
    const route = descriptor().providers[id];
    if (!routePattern.test(id) || reserved.has(id) || !Object.hasOwn(descriptor().providers, id) || !route)
      throw new SettingsError('NOT_FOUND', '这个连接已不存在，请重新读取设置。');
    return route;
  }
  async function describe(): Promise<AssistantModelSettings> {
    const current = descriptor();
    const providers = await Promise.all(Object.entries(current.providers).filter(([id]) => routePattern.test(id) && !reserved.has(id)).map(async ([id, row]) =>
      publicProvider(id, row, row.apiKeyEnv ? (await host.credentials.describe(credentialRef(row.apiKeyEnv))).configured : false)));
    return { revision: current.revision, writable: host.settings.writable, protocols: [...supportedProtocols()], providers,
      default: host.agentDefaultModel.currentSelection(),
      deployment: host.llm.listProviders().filter(row => reserved.has(row.id)).map(row => ({ id: row.id, name: row.name })) };
  }
  async function draftKey(draft: AssistantProviderDraft) {
    const previous = saved(draft.id);
    if (draft.auth === 'none') throw new SettingsError('KEY_REQUIRED', '新增连接需要 API Key。对于本地服务，请按它的文档填写可接受的 Key。');
    if (draft.apiKey) return draft.apiKey;
    if (previous && endpoint(previous.baseURL) === draft.baseURL && previous.api === draft.api && previous.apiKeyEnv) {
      const key = (await host.credentials.resolve(credentialRef(previous.apiKeyEnv)))?.value;
      if (key) return key;
    }
    throw new SettingsError('KEY_REQUIRED', '请输入 API Key；更换地址或协议后需要重新输入。');
  }
  async function save(draft: AssistantProviderDraft, revision: number, saveDefault: (next: ModelSelection) => Promise<void>, signal?: AbortSignal, initialModel?: string): Promise<ModelSettingsResponse> {
    if (!Number.isSafeInteger(revision)) throw invalid();
    if (initialModel !== undefined && (!text(initialModel, 512) || !draft.models.some(model => model.id === initialModel))) throw invalid();
    const firstModel = initialModel ?? draft.models[0]?.id;
    if (!firstModel) throw invalid();
    if (bytes({op: 'save', draft, revision, ...initialModel === undefined ? {} : {initialModel}}) > MAX_REQUEST_BYTES) throw tooLarge();
    const before = descriptor(), previous = saved(draft.id);
    if (before.revision !== revision) throw new SettingsError('SETTINGS_CONFLICT', '设置已在其他地方修改。草稿已保留，请重新读取后核对。');
    const id = draft.id ?? `aegis-user-${randomUUID()}`;
    const selection = host.agentDefaultModel.currentSelection();
    if (selection.provider === id && !draft.models.some(model => model.id === selection.model))
      throw new SettingsError('DEFAULT_IN_USE', '请先将另一个模型设为默认，再从连接中移除此模型。');
    if (reserved.has(id) || !draft.id && host.llm.listProviders().some(row => row.id === id)) throw invalid();
    const apiKey = await draftKey(draft); // Authorize reuse at the Host boundary, including saves.
    // Service facts are re-read in the Host, not trusted from a UI draft. The
    // optional lookup is bounded; failure keeps existing declarations unchanged.
    let details: AssistantDiscoveredModel[] = [];
    if (draft.api === 'openai-completions') {
      const active = AbortSignal.any([AbortSignal.timeout(15_000), ...signal ? [signal] : []]);
      try {details = (await discoverCloudCapacities(draft.models.map(model => ({id: model.id,
        contextWindow: model.contextWindow, inputModalities: model.images ? ['text', 'image'] : ['text']})), draft.baseURL, apiKey, active)).models;}
      catch {signal?.throwIfAborted();}
    }
    signal?.throwIfAborted();
    const freshRef = draft.auth === 'key' && draft.apiKey ? credentialRef(`AEGIS_MODEL_${randomUUID().replaceAll('-', '').toUpperCase()}`) : undefined;
    // Changing endpoint/protocol discards Host-only headers/compat rather than
    // forwarding old authentication material to the new destination.
    const sameEndpoint = previous && endpoint(previous.baseURL) === draft.baseURL && previous.api === draft.api;
    const defaults: Defaults = {baseURL: draft.baseURL, models: {}};
    const priorDefaults = sameEndpoint ? before.reasoningDefaults[id] : undefined;
    const route: PiAiProviderProfile = { ...sameEndpoint ? previous : {}, displayName: draft.name, api: draft.api, baseURL: draft.baseURL,
      timeoutMs: sameEndpoint ? previous.timeoutMs ?? 60_000 : 60_000,
      streamIdleTimeoutMs: sameEndpoint ? previous.streamIdleTimeoutMs ?? 30_000 : 30_000,
      models: draft.models.map(model => {
        const old = sameEndpoint ? previous.models?.find(old => old.id === model.id) : undefined;
        const metadata = details.find(detail => detail.id === model.id), thinking = metadata?.thinking;
        const contextWindow = metadata?.contextWindow ?? model.contextWindow;
        // Keep manually declared capabilities. Service-owned entries can refresh
        // in the same atomic settings write as their per-model default.
        const fromService = serviceReasoning(thinking, old, priorDefaults?.models[model.id]);
        const derived = fromService ? {reasoningEfforts: fromService.reasoningEfforts, compat: fromService.compat}
          : catalogReasoning(draft.api, draft.baseURL, model.id);
        const defaultEffort = fromService ? fromService.defaultEffort : priorDefaults?.models[model.id];
        if (defaultEffort !== undefined) defaults.models[model.id] = defaultEffort;
        // Model fields take precedence over route fields in the official SDK.
        // Fill only gaps; inferred model defaults must not override an explicit
        // route switch, nor replace a partially configured model compat block.
        const compat = {...derived.compat};
        if (sameEndpoint) for (const key of Object.keys(previous.compat ?? {}) as (keyof typeof compat)[]) {
          if (previous.compat?.[key] !== undefined) delete compat[key];
        }
        return {...derived, ...old, ...fromService ? {reasoningEfforts: fromService.reasoningEfforts} : {},
        ...derived.compat || old?.compat ? {compat: {...compat, ...old?.compat}} : {},
        id: model.id, name: model.name ?? model.id, contextWindow, maxTokens: Math.min(model.maxTokens, contextWindow),
        // The exact service's validated declaration supersedes a stale editor
        // value. Missing/failed metadata retains the submitted configuration.
        input: [...metadata?.inputModalities ?? (model.images ? ['text', 'image'] : ['text'])] }; }) };
    if (draft.auth === 'key') route.apiKeyEnv = freshRef ?? previous?.apiKeyEnv;
    else { delete route.apiKeyEnv; delete route.headers; }
    const view = await describe(), next = publicProvider(id, route, false);
    // Admit the entire normalized public reply before either store is written.
    // Reserve all safe revision digits; false is the longer credential flag.
    const projected = { ...view, revision: Number.MAX_SAFE_INTEGER,
      providers: view.providers.some(row => row.id === id) ? view.providers.map(row => row.id === id ? next : row) : [...view.providers, next] };
    stateResult(projected, SAVE_NOTICE);
    if (!selection.provider) {
      stateResult({...projected, default: {provider: id, model: firstModel}}, SAVE_NOTICE);
      stateResult(projected, DEFAULT_UNCONFIRMED_NOTICE);
      // The default can commit before its persistence receipt is lost.
      stateResult({...projected, default: {provider: id, model: firstModel}}, DEFAULT_UNCONFIRMED_NOTICE);
    }
    if (freshRef) await host.credentials.set(freshRef, draft.apiKey!);
    try {
      await host.settings.mutate(ns, [{ op: 'set', path: ['providers', id], value: route },
        {op: 'set', path: ['reasoningDefaults', id], value: defaults}], revision);
    } catch (error) {
      // Config and credentials are distinct stores. Only a fresh, confirmed
      // unreferenced key may be removed; in-flight calls may still use old refs.
      if (freshRef) try {
        const persisted = await readFile(host.settings.documentPath, 'utf8');
        if (!persisted.includes(freshRef) && !Object.values(descriptor().providers).some(row => row.apiKeyEnv === freshRef))
          await host.credentials.unset(freshRef);
      } catch { /* Uncertain persistence retains the new key, never strands a committed route. */ }
      throw error;
    }
    let notice = SAVE_NOTICE;
    if (!selection.provider) {
      try { await saveDefault({ provider: id, model: firstModel }); }
      catch { notice = DEFAULT_UNCONFIRMED_NOTICE; }
    }
    return stateResult(await describe(), notice);
  }
  async function perform(input: unknown, signal: AbortSignal | undefined, saveDefault: (next: ModelSelection) => Promise<void>): Promise<ModelSettingsResponse> {
    try {
      signal?.throwIfAborted();
      if (!object(input) || typeof input.op !== 'string') throw invalid();
      const request = input as unknown as ModelSettingsRequest;
      if (request.op === 'state') return stateResult(await describe());
      if (request.op === 'save') return await save(draftOf(request.draft, 'save'), request.revision, saveDefault, signal, request.initialModel);
      if (request.op === 'default' || request.op === 'remove') {
        const route = saved(request.id); if (!route) throw invalid();
        if (request.op === 'default') {
          if (!route.models?.some(model => model.id === request.model)) throw invalid();
          await host.llm.resolveModelInfo(request.id, request.model);
          stateResult({...await describe(), revision: Number.MAX_SAFE_INTEGER, default: {provider: request.id, model: request.model}}, DEFAULT_NOTICE);
          await saveDefault({ provider: request.id, model: request.model });
        } else {
          const before = descriptor();
          if (!Number.isSafeInteger(request.revision)) throw invalid();
          if (before.revision !== request.revision)
            throw new SettingsError('SETTINGS_CONFLICT', '设置已在其他地方修改。请重新读取后核对；草稿已保留。');
          let clearedDefault = false;
          if (host.agentDefaultModel.currentSelection().provider === request.id) {
            try { await saveDefault({provider: '', model: ''}); clearedDefault = true; }
            catch {
              // An uncertain first write must never proceed to route removal.
              throw new SettingsError('REMOVE_UNCONFIRMED', '默认模型清空尚未确认，尚未继续移除连接。请重新读取设置核对；草稿已保留。');
            }
          }
          signal?.throwIfAborted();
          try { await host.settings.mutate(ns, [{ op: 'unset', path: ['providers', request.id] },
            {op: 'unset', path: ['reasoningDefaults', request.id]}], request.revision); }
          catch (error) {
            // These are two official entry writes, not a cross-entry transaction.
            // Empty default is recoverable; rollback could overwrite a newer choice.
            const conflict = object(error) && error.code === 'SETTINGS_CONFLICT';
            throw new SettingsError(conflict ? 'SETTINGS_CONFLICT' : 'REMOVE_UNCONFIRMED',
              `${clearedDefault ? '默认模型已清空。' : ''}${conflict ? '设置已变化，连接移除未确认。' : '连接移除结果尚未确认。'}请重新读取设置核对后重试；草稿已保留。`);
          }
        }
        return stateResult(await describe(), request.op === 'default' ? DEFAULT_NOTICE : '连接已移除。');
      }
      if (request.op !== 'discover' && request.op !== 'test') throw invalid();
      const draft = draftOf(request.draft, request.op), apiKey = await draftKey(draft);
      if (request.op === 'test') {
        const model = draft.models.find(model => model.id === request.model); if (!model) throw invalid();
        const result = await probeModel({ checkTools: true, api: draft.api, baseURL: draft.baseURL, apiKey, model: model.id, contextWindow: model.contextWindow }, signal);
        return { ok: true, ...result };
      }
      const deadline = AbortSignal.timeout(15_000), active = AbortSignal.any([deadline, ...signal ? [signal] : []]);
      try {
        // No provider ID: always interrogate this exact endpoint. No implicit
        // catalog shortcut, saved headers or hidden credential fallback.
        const models = await host.llm.discoverModels(ns, { api: draft.api, baseURL: draft.baseURL, ...apiKey === undefined ? {} : { apiKey } }, active);
        const unique = new Map<string, AssistantDiscoveredModel>();
        for (const listed of models) {
          if (!text(listed.id, 512) || unique.has(listed.id)) continue;
          const builtin = catalogModel(draft.api, draft.baseURL, listed.id);
          // Preserve served limits. Discovery never adds an unlisted model.
          const model = {...listed, contextWindow: listed.contextWindow ?? builtin?.contextWindow,
            maxTokens: listed.maxTokens ?? builtin?.maxTokens, inputModalities: listed.inputModalities ?? builtin?.input};
          unique.set(model.id, { id: model.id,
          ...text(model.name, 128) ? { name: model.name } : {},
          ...Number.isSafeInteger(model.contextWindow) && model.contextWindow! >= 256 && model.contextWindow! <= 2_000_000 ? { contextWindow: model.contextWindow } : {},
          ...Number.isSafeInteger(model.maxTokens) && model.maxTokens! >= 1 && model.maxTokens! <= 2_000_000 ? { maxTokens: model.maxTokens } : {},
          ...Array.isArray(model.inputModalities) && model.inputModalities.includes('text')
            && model.inputModalities.length <= 2 && new Set(model.inputModalities).size === model.inputModalities.length
            && model.inputModalities.every(value => value === 'text' || value === 'image') ? { inputModalities: [...model.inputModalities] } : {},
          });
          if (unique.size > MAX_MODELS) throw tooLarge();
        }
        let candidates = [...unique.values()];
        try {
          const details = await discoverCloudCapacities(candidates, draft.baseURL, apiKey, active);
          candidates = details.models;
        } catch (error) {
          signal?.throwIfAborted();
          // Optional metadata reaching the shared deadline cannot erase the
          // already-confirmed /models directory or authorize a fabricated cap.
          if (!deadline.aborted) throw error;
        }
        // Missing optional modalities do not indicate a disabled vision service.
        const result: ModelSettingsResponse = {ok: true, models: candidates};
        if (bytes(result) > MAX_RESPONSE_BYTES) throw tooLarge();
        return result;
      } catch (error) {
        if (deadline.aborted) throw new SettingsError('TIMEOUT', '获取模型列表超时（15秒）。请稍后重试；已有配置和草稿仍保留。');
        throw error;
      }
    } catch (error) {
      if (signal?.aborted) return { ok: false, code: 'CANCELLED', error: object(input) && input.op === 'discover'
        ? '获取模型列表已取消。已有配置和草稿仍保留。'
        : '操作已取消。若取消的是保存，请重新读取以确认保存结果；草稿仍保留。' };
      if (error instanceof SettingsError || error instanceof ModelProbeError || error instanceof ModelConfigurationBusy) return { ok: false, code: error.code, error: error.message };
      if (object(error) && (error.code === 'INVALID_CREDENTIAL' || error.code === 'MISSING_CREDENTIAL')) {
        const safe = new ModelProbeError(error.code); return {ok: false, code: safe.code, error: safe.message};
      }
      if (object(error) && error.code === 'SETTINGS_CONFLICT') return { ok: false, code: 'SETTINGS_CONFLICT', error: '设置已发生变化。草稿已保留，请重新读取后核对。' };
      if (object(error) && error.code === 'DISCOVERY_UNSUPPORTED') return { ok: false, code: 'DISCOVERY_UNSUPPORTED', error: '此协议暂不支持获取模型列表，请用“＋ 添加模型”填写模型 ID。' };
      if (object(error) && error.code === 'DISCOVERY_FAILED') {
        const safe = discoveryError(error); return {ok: false, code: safe.code, error: safe.message};
      }
      if (object(input) && input.op === 'save') return { ok: false, code: 'SAVE_UNCONFIRMED', error: '保存结果尚未确认，请重新读取设置以核对；草稿已保留。' };
      // Provider bodies, file paths and credentials are never serialized.
      return { ok: false, code: 'FAILED', error: '操作未完成。请核对配置后重试；模型列表不可用时可以手填模型。' };
    }
  }
  return { async handle(input: unknown, signal?: AbortSignal): Promise<ModelSettingsResponse> {
    if (object(input) && ['save', 'default', 'remove'].includes(String(input.op))) {
      try { return await (host.agentDefaultModel as AssistantDefaultModel).editModels(saveDefault => perform(input, signal, saveDefault)); }
      catch (error) { return { ok: false, code: 'SETTINGS_BUSY', error: error instanceof ModelConfigurationBusy ? error.message : '模型设置保存未完成，请重新读取后核对；草稿已保留。' }; }
    }
    return perform(input, signal, next => host.agentDefaultModel.saveSelection(next));
  } };
}
