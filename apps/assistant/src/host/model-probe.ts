import {insufficientCredit} from '../model-failure.ts';
import {uiText} from '../ui-locale.ts';
import {catalogModel} from './catalog-reasoning.ts';
import { Context } from '@deepseek-ai/cordis';
import { CredentialProvider, credentialRef, type CredentialRef, type CredentialKey, type CredentialRecord, type CredentialInfo, type CredentialRecordInfo } from '@deepseek-ai/dsh-credentials';
import LlmRuntime, { createUserMessage } from '@deepseek-ai/dsh-llm';
import * as PiAi from '@deepseek-ai/dsh-llm-pi-ai';
import { DSH_LAUNCH_ENVIRONMENT_KEY, createLaunchEnvironmentSnapshot } from '@deepseek-ai/dsh-launch-environment';

export interface ModelProbeDraft {
  readonly api: string; readonly baseURL: string; readonly model: string; readonly apiKey: string;
  readonly contextWindow: number; readonly checkTools?: boolean;
}
export type ModelProbeCode = 'PAYMENT_REQUIRED' | 'INVALID_CONFIG' | 'REQUEST_REJECTED' | 'INVALID_CREDENTIAL' | 'MISSING_CREDENTIAL' | 'AUTH' | 'RATE_LIMIT' | 'TIMEOUT' | 'CANCELLED' | 'SERVER' | 'TRANSPORT' | 'INCOMPLETE_STREAM' | 'EMPTY_RESPONSE';
const messages: Record<ModelProbeCode, string> = {
  PAYMENT_REQUIRED: uiText('answer.balance'),
  INVALID_CONFIG: '模型配置无效，请核对协议、地址和模型。',
  REQUEST_REJECTED: '服务未接受本次验证请求，请核对协议、模型及请求选项。',
  INVALID_CREDENTIAL: 'API Key 格式无效，请检查连接配置并重新填写。', MISSING_CREDENTIAL: '未找到模型 API Key，请在连接设置中填写。', AUTH: '服务拒绝了访问，请核对 API Key 和模型权限。',
  RATE_LIMIT: '服务请求过于频繁，请稍后测试。', TIMEOUT: '连接测试超时，尚未确认模型可用。',
  CANCELLED: '连接测试已取消。', SERVER: '模型服务暂时不可用，请稍后测试。',
  INCOMPLETE_STREAM: '未收到完整的流式回复。请确认接口支持流式输出，或稍后重试。',
  TRANSPORT: '未能取得模型回复，请检查服务地址或网络。', EMPTY_RESPONSE: '服务未返回有效内容，尚未确认连接可用。',
};
export class ModelProbeError extends Error {
  constructor(readonly code: ModelProbeCode) { super(messages[code]); }
}
// The adapter classifies a missing stream terminator and socket failures
// alike. Never expose raw provider messages or infer a particular HTTP body.
const probeFailure = (code: unknown, message?: unknown) => new ModelProbeError(
  insufficientCredit(code, message) ? 'PAYMENT_REQUIRED' :
  code === 'TRANSPORT' && typeof message === 'string' && /^Stream ended (?:before|without)\b/i.test(message)
    ? 'INCOMPLETE_STREAM'
    : code === 'INVALID_CREDENTIAL' || code === 'MISSING_CREDENTIAL' ? code : code === 'AUTH' ? 'AUTH'
  : code === 'RATE_LIMIT' ? 'RATE_LIMIT' : code === 'TIMEOUT' ? 'TIMEOUT'
    : code === 'SERVER' ? 'SERVER' : code === 'EMPTY_RESPONSE' ? 'EMPTY_RESPONSE'
      : ['UNKNOWN_MODEL', 'INVALID_REQUEST', 'UNSUPPORTED_OPTION', 'UNSUPPORTED_REASONING_EFFORT', 'CONTEXT_WINDOW_EXCEEDED'].includes(String(code)) ? 'REQUEST_REJECTED'
          : code === 'INVALID_CONFIG' ? 'INVALID_CONFIG' : 'TRANSPORT');

/** One official LLM call with a draft-only credential. No Session, saved route,
 * ambient auth, files or user history are mounted in this isolated context. */
export async function probeModel(draft: ModelProbeDraft, signal?: AbortSignal): Promise<{ elapsedMs: number; verified?: 'tools'|'text'|'reasoning' }> {
  let endpoint: URL;
  try { endpoint = new URL(draft.baseURL); } catch { throw new ModelProbeError('INVALID_CONFIG'); }
  if (!['http:', 'https:'].includes(endpoint.protocol) || endpoint.username || endpoint.password || endpoint.search || endpoint.hash
    || draft.baseURL.length > 4096 || !PiAi.supportedProtocols().includes(draft.api)
    || !draft.model.trim() || draft.model.length > 512 || !draft.apiKey?.trim() || draft.apiKey.length > 8192
    || !Number.isSafeInteger(draft.contextWindow) || draft.contextWindow < 256) throw new ModelProbeError('INVALID_CONFIG');
  if (signal?.aborted) throw new ModelProbeError('CANCELLED');
  const deadline = AbortSignal.timeout(20_000), active = AbortSignal.any([deadline, ...signal ? [signal] : []]);
  const ctx = new Context(), ref = credentialRef('AEGIS_DRAFT_PROBE_KEY'); let key: string | undefined = draft.apiKey;
  class DraftCredentials extends CredentialProvider {
    constructor(owner: Context) { super(owner); owner.effect(() => () => { key = undefined; }); }
    async resolve(value: CredentialRef) { return value === ref && key ? { value: key, source: 'draft' } : undefined; }
    async describe(value: CredentialRef): Promise<CredentialInfo> { return { configured: value === ref && !!key, writable: false }; }
    async set(): Promise<void> { throw new Error('Probe credentials are read-only'); }
    async unset(): Promise<void> { throw new Error('Probe credentials are read-only'); }
    async readRecord(_key: CredentialKey): Promise<CredentialRecord | undefined> { return undefined; }
    async describeRecord(): Promise<CredentialRecordInfo> { return { configured: false, writable: false }; }
    async listRecords() { return []; }
    async modifyRecord(): Promise<CredentialRecord | undefined> { throw new Error('Probe credentials are read-only'); }
    async deleteRecord(): Promise<void> { throw new Error('Probe credentials are read-only'); }
  }
  const started = performance.now();
  try {
    ctx.provide(DSH_LAUNCH_ENVIRONMENT_KEY, createLaunchEnvironmentSnapshot([]));
    await ctx.plugin(DraftCredentials);
    await ctx.plugin(LlmRuntime);
    const adapter = await ctx.plugin(PiAi, { providers: {} });
    // Reuse only the installed adapter's exact endpoint identity. A gateway or
    // a different API path is not evidence of an installed provider's behavior.
    const baseURL = endpoint.href.replace(/\/$/, '');
    const provider = catalogModel(draft.api, baseURL, draft.model)?.provider ?? 'aegis-draft-probe';
    active.throwIfAborted();
    await adapter.update({ providers: { [provider]: { api: draft.api, baseURL, apiKeyEnv: ref,
      timeoutMs: 20_000, streamIdleTimeoutMs: 15_000, retryPolicy: { mode: 'normal', maxRetries: 0 },
      models: [{ id: draft.model, contextWindow: draft.contextWindow, input: ['text'] }] } } }, true);
    active.throwIfAborted();
    const info = await ctx.llm.resolveModelInfo(provider, draft.model, active);
    const effort = info.reasoning?.efforts.find(effort => effort.id === 'low')
      ?? info.reasoning?.efforts.find(effort => effort.id === 'off');
    active.throwIfAborted();
    const call = await ctx.llm.prepareCall({ provider, model: draft.model, maxTokens: 64,
      ...effort ? { reasoningEffort: effort.id } : {} }, active);
    // A declaration-only probe never mounts or invokes real tools.
    const check = async (tools: boolean) => {
      let text = false, reasoning = false, tool = false, finished = false;
      const prompt = tools ? 'Call connection_check with code 37.' : 'Reply with OK.';
      for await (const chunk of call.stream({ ...call.config, signal: active,
        ...tools ? {tools: [{name: 'connection_check', description: 'Check a connection without side effects.',
          parameters: {type: 'object', properties: {code: {type: 'integer'}}, required: ['code'], additionalProperties: false}}]} : {},
        messages: [createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: prompt }] })] })) {
        if (chunk.type === 'block-end') {
          const block = chunk.block;
          if (block.type === 'text' && block.text.trim()) text = true;
          if (block.type === 'reasoning' && block.text.trim()) reasoning = true;
          if (tools && block.type === 'tool-call' && block.name === 'connection_check') {
            try {
              const args = JSON.parse(block.arguments);
              tool = args?.code === 37 && Object.keys(args).length === 1;
            } catch { tool = false; }
          }
        }
        if (chunk.type !== 'finish') continue;
        if (chunk.reason.kind === 'error' || chunk.reason.kind === 'aborted') {
          const {code,message} = chunk.reason.failure;
          if (tools && chunk.reason.kind === 'error' && /^(INVALID_REQUEST|UNSUPPORTED_OPTION)$/.test(code)
              && /\btools?\b/i.test(message ?? '')) return undefined;
          throw probeFailure(code,message);
        }
        finished = chunk.reason.kind === 'stop' || chunk.reason.kind === 'max-tokens' || (chunk.reason.kind === 'tool-calls' && tool);
        tool = tool && chunk.reason.kind === 'tool-calls';
      }
      active.throwIfAborted();
      if (!finished || !(tool || text || reasoning)) throw new ModelProbeError('EMPTY_RESPONSE');
      return tool ? 'tools' as const : text ? 'text' as const : 'reasoning' as const;
    };
    const verified = await check(!!draft.checkTools) ?? await check(false);
    return { elapsedMs: Math.round(performance.now() - started), ...draft.checkTools && verified ? {verified} : {} };
  } catch (error) {
    if (signal?.aborted) throw new ModelProbeError('CANCELLED');
    if (deadline.aborted) throw new ModelProbeError('TIMEOUT');
    if (error instanceof ModelProbeError) throw error;
    const failure = error && typeof error === 'object' && 'failure' in error
      ? error.failure as { code?: unknown; message?: unknown } : undefined;
    throw probeFailure(failure?.code, failure?.message);
  } finally { await ctx.fiber.dispose(); key = undefined; }
}
