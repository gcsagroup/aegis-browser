import {getBuiltinModels, getBuiltinProviders} from '@earendil-works/pi-ai/providers/all';
import {getSupportedThinkingLevels, type Model, type Api} from '@earendil-works/pi-ai';
import type {PiAiModelProfile} from '@deepseek-ai/dsh-llm-pi-ai';

// DSH keys its catalog by provider. User connections have independent route
// IDs, so recover the original identity only when all three facts agree.
const installed = new Map<string, Model<Api> | null>();
const identity = (api: string, endpoint: string, id: string) =>
  JSON.stringify([api, new URL(endpoint).href.replace(/\/$/, ''), id]);

export function catalogModel(api: string, baseURL: string, model: string): Model<Api> | undefined {
  if (!installed.size) {
    for (const provider of getBuiltinProviders()) for (const entry of getBuiltinModels(provider)) {
      if (!URL.canParse(entry.baseUrl) || /[{}]/.test(entry.baseUrl)) continue;
      const key = identity(entry.api, entry.baseUrl, entry.id);
      installed.set(key, installed.has(key) ? null : entry);
    }
  }
  return installed.get(identity(api, baseURL, model)) ?? undefined;
}

export function catalogReasoning(protocol: string, baseURL: string, model: string): Pick<PiAiModelProfile, 'reasoningEfforts'|'compat'> {
  const entry = catalogModel(protocol, baseURL, model);
  if (!entry?.reasoning) return {};
  const reasoningEfforts: Exclude<PiAiModelProfile['reasoningEfforts'], false|undefined> = {};
  for (const level of getSupportedThinkingLevels(entry)) {
    // pi-ai treats an absent off mapping as 'omit the field'; the DSH profile
    // spells that as null. Other absent supported mappings use their own level.
    reasoningEfforts[level] = entry.thinkingLevelMap?.[level] ?? (level === 'off' ? null : level);
  }
  const compat = entry.compat as PiAiModelProfile['compat'];
  // Only pass protocol-specific switches accepted by the DSH profile.
  if (protocol === 'anthropic-messages' && compat?.forceAdaptiveThinking !== undefined)
    return {reasoningEfforts, compat: {forceAdaptiveThinking: compat.forceAdaptiveThinking}};
  if (protocol !== 'openai-completions') return {reasoningEfforts};
  return {reasoningEfforts, ...compat ? {compat: {
    supportsReasoningEffort: compat.supportsReasoningEffort, thinkingFormat: compat.thinkingFormat,
    requiresReasoningContentOnAssistantMessages: compat.requiresReasoningContentOnAssistantMessages,
    chatTemplateKwargs: compat.chatTemplateKwargs, chatTemplateArgs: compat.chatTemplateArgs,
    supportsThinkingTokenBudget: compat.supportsThinkingTokenBudget, thinkingTokenBudgetField: compat.thinkingTokenBudgetField,
  }} : {}};
}
