import type {Context} from '@deepseek-ai/cordis';
import {LlmRuntime, LlmAdapter, LlmError, ReasoningEffortId, type LlmResolvedModelInfo, type GenerateOptions} from '@deepseek-ai/dsh-llm';
import type {ImageAttachmentRef} from '@deepseek-ai/dsh-attachment';
import type {} from '@deepseek-ai/dsh-settings';

export interface Defaults {baseURL: string; models: Record<string, string>}
interface Profiles {providers: Record<string, {api?: string; baseURL?: string; reasoning?: string | null}>; reasoningDefaults?: Record<string, Defaults>}

/** The public adapter contract can carry per-model defaults that the provider-wide Pi
 * profile cannot declare. Native resolution materializes these defaults and
 * preserves their adapterDefaults origin, rather than inventing a selection. */
export default class AssistantLlm extends LlmRuntime {
  constructor(private readonly modelContext: Context) {super(modelContext);}
  private defaults(provider: string, model: string) {
    const entry = this.modelContext.get('settings')?.describe().find(row => row.ns === 'model-providers');
    const value = entry?.value as Profiles | undefined, profile = value?.providers[provider], saved = value?.reasoningDefaults?.[provider];
    // rc.2 infers "off" when the profile is silent. Only an explicit
    // provider setting takes precedence over a saved service default.
    const effort = profile?.reasoning == null && profile?.api === 'openai-completions' && profile.baseURL === 'https://ollama.com/v1'
      && profile.baseURL === saved?.baseURL ? saved?.models[model] : undefined;
    return {effort, revision: effort === undefined ? undefined : entry?.revision};
  }
  private check(provider: string, model: string, revision: number | undefined) {
    if (revision !== undefined && this.defaults(provider, model).revision !== revision)
      throw LlmError.fromFailure({message: '模型配置已变化，请重新发送。', code: 'MODEL_CONFIGURATION_CHANGED'});
  }
  private info(info: LlmResolvedModelInfo, effort: string | undefined): LlmResolvedModelInfo {
    if (!effort || !info.reasoning || (info.reasoning.defaultEffort !== undefined && info.reasoning.defaultEffort !== 'off')
      || !info.reasoning.efforts.some(level => level.id === effort)) return info;
    return {...info, reasoning: {...info.reasoning, defaultEffort: ReasoningEffortId(effort)}};
  }
  override registerAdapter(providers: string[], adapter: LlmAdapter) {
    const owner = this;
    return super.registerAdapter(providers, new class extends LlmAdapter {
      override providerInfo(provider: string) {return adapter.providerInfo(provider);}
      override providerRetryPolicy(provider: string) {return adapter.providerRetryPolicy(provider);}
      override imageRequestPricing(provider: string, model: string) {return adapter.imageRequestPricing(provider, model);}
      override imageRequestTarget(provider: string, model: string, image: ImageAttachmentRef) {return adapter.imageRequestTarget(provider, model, image);}
      override listModels(provider: string) {return adapter.listModels(provider);}
      override stream(options: GenerateOptions) {return adapter.stream(options);}
      override async resolveModel(provider: string, model: string, signal?: AbortSignal) {
        signal?.throwIfAborted();
        const captured = owner.defaults(provider, model), info = await adapter.resolveModel(provider, model, signal);
        signal?.throwIfAborted();
        owner.check(provider, model, captured.revision); return owner.info(info, captured.effort);
      }
      override async prepareCall(provider: string, model: string, signal?: AbortSignal) {
        signal?.throwIfAborted();
        const captured = owner.defaults(provider, model), call = await adapter.prepareCall(provider, model, signal);
        signal?.throwIfAborted();
        owner.check(provider, model, captured.revision);
        return {model: owner.info(call.model, captured.effort), stream: call.stream.bind(call)};
      }
    }());
  }
}
