import {getBuiltinModels, getBuiltinProviders} from '@earendil-works/pi-ai/providers/all';
import {getSupportedThinkingLevels, type Model, type Api} from '@earendil-works/pi-ai';
import type {PiAiModelProfile} from '@deepseek-ai/dsh-llm-pi-ai';

let installed: readonly Model<Api>[] | undefined;

/** A user-named route has no catalog provider ID. Reuse reasoning metadata only
 * for one exact installed endpoint/protocol/model, never for a name or URL prefix.
 * Other protocols keep their adapter defaults; their model-specific reasoning
 * contracts are not all representable by a declared Completions profile. */
export function catalogReasoning(api: string, baseURL: string, model: string): Pick<PiAiModelProfile, 'reasoningEfforts'|'compat'> {
  if (api !== 'openai-completions') return {};
  const endpoint = new URL(baseURL).href.replace(/\/$/, '');
  const matches = (installed ??= getBuiltinProviders().flatMap(provider => getBuiltinModels(provider))).filter(entry =>
    entry.api === api && entry.id === model && new URL(entry.baseUrl).href.replace(/\/$/, '') === endpoint);
  if (matches.length !== 1 || !matches[0]!.reasoning) return {};
  const entry = matches[0]!, reasoningEfforts: Exclude<PiAiModelProfile['reasoningEfforts'], false|undefined> = {};
  for (const level of getSupportedThinkingLevels(entry)) {
    // pi-ai treats an absent off mapping as 'omit the field'; the DSH profile
    // spells that as null. Other absent supported mappings use their own level.
    reasoningEfforts[level] = entry.thinkingLevelMap?.[level] ?? (level === 'off' ? null : level);
  }
  const compat = entry.compat as PiAiModelProfile['compat'];
  return {reasoningEfforts, ...compat ? {compat: {
    supportsReasoningEffort: compat.supportsReasoningEffort, thinkingFormat: compat.thinkingFormat,
    requiresReasoningContentOnAssistantMessages: compat.requiresReasoningContentOnAssistantMessages,
    chatTemplateKwargs: compat.chatTemplateKwargs, chatTemplateArgs: compat.chatTemplateArgs,
    supportsThinkingTokenBudget: compat.supportsThinkingTokenBudget, thinkingTokenBudgetField: compat.thinkingTokenBudgetField,
  }} : {}};
}
