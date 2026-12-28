import type { LlmDiscoveredModel } from '@deepseek-ai/dsh-llm';
/** Public configuration values only. Saved credentials and headers never cross this boundary. */
export interface AssistantModelSpec {
  id: string; name?: string; contextWindow: number; maxTokens: number; images: boolean;
}
export interface AssistantProviderDraft {
  id?: string; name: string; api: string; baseURL: string;
  auth: 'key' | 'none'; apiKey?: string; models: AssistantModelSpec[];
}
export interface AssistantProviderView extends Omit<AssistantProviderDraft, 'apiKey'> { id: string; keyConfigured: boolean }
export interface AssistantModelSettings {
  revision: number; writable: boolean; protocols: string[]; providers: AssistantProviderView[];
  default: { provider: string; model: string };
  deployment: { id: string; name: string }[];
}
export type ModelSettingsRequest = { op: 'state' }
  | { op: 'save'; revision: number; draft: AssistantProviderDraft; initialModel?: string }
  | { op: 'discover'; draft: AssistantProviderDraft }
  | { op: 'test'; draft: AssistantProviderDraft; model: string }
  | { op: 'default'; id: string; model: string }
  | { op: 'remove'; id: string; revision: number };
export type AssistantDiscoveredModel = Pick<LlmDiscoveredModel, 'id' | 'name' | 'contextWindow' | 'maxTokens' | 'inputModalities'>
  & {thinking?: import('./host/ollama-thinking.ts').OllamaThinking};
export type ModelSettingsResponse = { ok: true; state?: AssistantModelSettings; notice?: string;
  models?: AssistantDiscoveredModel[]; elapsedMs?: number; verified?: 'tools'|'text'|'reasoning' }
  | { ok: false; code: string; error: string };
