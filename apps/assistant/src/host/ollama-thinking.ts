import type {PiAiModelProfile} from '@deepseek-ai/dsh-llm-pi-ai';

const names = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const;
export type OllamaThinkingValue = boolean | typeof names[number];
export interface OllamaThinking {values: OllamaThinkingValue[]; default: OllamaThinkingValue}
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

/** Exact service declarations only. Unknown/default-less controls remain unknown.
 * https://docs.ollama.com/capabilities/thinking
 * https://docs.ollama.com/api/openai-compatibility */
export function ollamaThinking(value: unknown): OllamaThinking | undefined {
  if (!object(value) || !Array.isArray(value.values) || !value.values.length || value.values.length > 9
    || !value.values.every(item => typeof item === 'boolean' || names.includes(item as typeof names[number]))
    || new Set(value.values).size !== value.values.length || !value.values.includes(value.default)) return;
  return {values: [...value.values] as OllamaThinkingValue[], default: value.default as OllamaThinkingValue};
}

const effort = (value: OllamaThinkingValue) => value === false || value === 'none' ? 'off' : value === true ? 'medium' : value;
export function ollamaReasoning(thinking: OllamaThinking): Pick<PiAiModelProfile, 'reasoningEfforts'|'compat'> & {defaultEffort?: string} {
  // Keep the verified off default privately as service provenance, so a later
  // false -> true capability refresh is not mistaken for a manual override.
  if (thinking.values.every(value => value === false || value === 'none')) return {reasoningEfforts: false, defaultEffort: 'off'};
  return {reasoningEfforts: Object.fromEntries(thinking.values.map(value => [effort(value),
    value === false || value === 'none' ? 'none' : value === true ? 'medium' : value])),
    defaultEffort: effort(thinking.default),
    compat: {thinkingFormat: 'openai', supportsReasoningEffort: true, supportsDeveloperRole: false}};
}
