import type { Context } from '@deepseek-ai/cordis';
import { isAbsolute } from 'node:path';
import type { AssistantHostOptions } from './host.ts';
import { parseSearchProviderConfig } from '../search/config.ts';
import { createSearchProvider } from '../search/providers.ts';
import type { SearchProviderConfig } from '../search/types.ts';
import type { BudgetObserver } from './token-budget.ts';
import { parseDocumentResearchConfig, type DocumentResearchConfig } from '../documents/config.ts';
import { parseFirecrawlMcpConfig, type FirecrawlMcpConfig } from './firecrawl.ts';

export interface CompanyModelRoute {
  readonly baseURL: string;
  readonly model: string;
  readonly contextWindow: number;
  /** Optional explicit total-output cap. Omit to use the official remaining-context calculation. */
  readonly maxTokens?: number;
  readonly authentication: 'none';
  readonly name?: string;
  readonly inputModalities?: readonly ('text' | 'image')[];
  /** Only deployments verified to support enable_thinking may offer the switch. */
  readonly thinking?: 'chat-template';
}
export interface AssistantServiceConfig {
  readonly search?: SearchProviderConfig;
  readonly firecrawlMcp?: FirecrawlMcpConfig;
  readonly documentResearch?: DocumentResearchConfig;
}
/** Shared service leaves. Callers retain their own strict top-level deployment schema. */
export function parseAssistantServices(value: Record<string, unknown>): AssistantServiceConfig {
  return {
    ...value.search === undefined ? {} : { search: parseSearchProviderConfig(value.search) },
    ...value.firecrawlMcp === undefined ? {} : { firecrawlMcp: parseFirecrawlMcpConfig(value.firecrawlMcp) },
    ...value.documentResearch === undefined ? {} : { documentResearch: parseDocumentResearchConfig(value.documentResearch) },
  };
}
/** No model, credential fallback, permissions or execution state is owned by this composition. */
export function assistantServiceOptions(config: AssistantServiceConfig): Pick<AssistantHostOptions, 'search' | 'firecrawlMcp' | 'documentResearch'> {
  return {
    ...config.search ? { search: createSearchProvider(config.search) } : {},
    ...config.firecrawlMcp ? { firecrawlMcp: config.firecrawlMcp } : {},
    ...config.documentResearch ? { documentResearch: config.documentResearch } : {},
  };
}

export interface CompanyModelConfig extends CompanyModelRoute, AssistantServiceConfig {
  /** Trusted installation path for the isolated official Playwright workspace. */
  readonly playwrightExecutable?: string;
  /** Override the default tool-bearing step ceiling when a Playwright workspace is available. */
  readonly playwrightStepBudget?: number;
  readonly alternatives?: readonly (CompanyModelRoute & { readonly provider: string })[];
}

/** Trusted deployment file, never a model, page or RPC parameter. */
export function parseCompanyModelConfig(input: unknown): CompanyModelConfig {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid company model configuration');
  const value = input as Record<string, unknown>;
  if (Object.keys(value).some(key => !['baseURL', 'model', 'contextWindow', 'maxTokens', 'authentication', 'search', 'firecrawlMcp', 'documentResearch', 'name', 'inputModalities', 'thinking', 'alternatives', 'playwrightExecutable', 'playwrightStepBudget'].includes(key))) {
    throw new Error('Unknown company model configuration field');
  }
  if (value.authentication !== 'none') throw new Error('This developer build requires an explicitly unauthenticated company endpoint');
  if (typeof value.baseURL !== 'string') throw new Error('Missing company model base URL');
  const endpoint = new URL(value.baseURL);
  if (!['http:', 'https:'].includes(endpoint.protocol) || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) {
    throw new Error('Company model URL must be HTTP(S) without credentials, query or fragment');
  }
  if (typeof value.model !== 'string' || !value.model.trim() || value.model.length > 512 || /[\u0000-\u001f]/.test(value.model)) {
    throw new Error('Missing or invalid company model name');
  }
  if (!Number.isSafeInteger(value.contextWindow) || Number(value.contextWindow) < 2
    || value.maxTokens !== undefined && (!Number.isSafeInteger(value.maxTokens) || Number(value.maxTokens) < 1 || Number(value.maxTokens) >= Number(value.contextWindow))) {
    throw new Error('An explicit context window and a valid optional output cap are required');
  }
  if (value.name !== undefined && (typeof value.name !== 'string' || !value.name.trim() || value.name.length > 128 || /[\u0000-\u001f]/.test(value.name))) throw new Error('Invalid model display name');
  if (value.thinking !== undefined && value.thinking !== 'chat-template') throw new Error('Unsupported thinking switch protocol');
  if (value.playwrightExecutable !== undefined && (typeof value.playwrightExecutable !== 'string'
    || !isAbsolute(value.playwrightExecutable) || value.playwrightExecutable.includes('\0'))) throw new Error('Playwright requires an absolute Chromium executable');
  if (value.playwrightStepBudget !== undefined && (!Number.isSafeInteger(value.playwrightStepBudget) || Number(value.playwrightStepBudget) < 1)) throw new Error('Invalid Playwright step budget');
  if (value.inputModalities !== undefined && (!Array.isArray(value.inputModalities) || !value.inputModalities.includes('text')
    || value.inputModalities.length > 2 || new Set(value.inputModalities).size !== value.inputModalities.length
    || value.inputModalities.some(input => !['text', 'image'].includes(input)))) throw new Error('Invalid model input modalities');
  const providers = new Set(['aegis-company']);
  if (value.alternatives !== undefined && (!Array.isArray(value.alternatives) || value.alternatives.length > 8)) throw new Error('Invalid alternative model routes');
  const alternatives = (value.alternatives as unknown[] | undefined)?.map(input => {
    if (input === null || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid alternative model route');
    const { provider, ...route } = input as Record<string, unknown>;
    if (typeof provider !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(provider) || providers.has(provider)) throw new Error('Invalid or duplicate model provider');
    if (Object.hasOwn(route, 'search') || Object.hasOwn(route, 'documentResearch') || Object.hasOwn(route, 'alternatives') || Object.hasOwn(route, 'playwrightExecutable')
      || Object.hasOwn(route, 'playwrightStepBudget')) throw new Error('Alternative routes cannot override product services');
    providers.add(provider);
    return Object.freeze({ ...parseCompanyModelConfig({ inputModalities: ['text'], ...route }), provider });
  });
  return Object.freeze({ baseURL: endpoint.href.replace(/\/$/, ''), model: value.model,
    contextWindow: Number(value.contextWindow), ...value.maxTokens === undefined ? {} : { maxTokens: Number(value.maxTokens) }, authentication: 'none',
    ...typeof value.name === 'string' ? { name: value.name } : {},
    ...value.thinking === undefined ? {} : { thinking: value.thinking },
    ...value.inputModalities === undefined ? {} : { inputModalities: Object.freeze([...(value.inputModalities as ('text' | 'image')[])]) },
    ...alternatives === undefined ? {} : { alternatives: Object.freeze(alternatives) },
    ...typeof value.playwrightExecutable === 'string' ? { playwrightExecutable: value.playwrightExecutable } : {},
    ...typeof value.playwrightStepBudget === 'number' ? { playwrightStepBudget: value.playwrightStepBudget } : {},
    ...parseAssistantServices(value) });
}

export function companyHostOptions(dataRoot: string, config: CompanyModelConfig): AssistantHostOptions {
  const routes = [{ ...config, provider: 'aegis-company' }, ...(config.alternatives ?? [])];
  return {
    dataRoot, model: { provider: 'aegis-company', model: config.model }, contextualTitles: true,
    ...config.playwrightExecutable ? { playwrightExecutable: config.playwrightExecutable } : {},
    playwrightStepBudget: config.playwrightStepBudget,
    compaction: { auto: true, thresholdRatio: 0.7, compactionRetries: 0,
      // Overflow condenses the entire surface, including an already admitted user
      // question. HistoricalCompaction only permits ended-turn history; never
      // replace current work with a model's paraphrase.
      maxOverflowRetries: 0, modelPolicies: routes.map(route => ({ provider: route.provider, model: route.model,
        headroomTokens: Math.floor((route.contextWindow - (route.maxTokens ?? 0)) / 4),
        maxTokens: Math.max(1, Math.floor(route.contextWindow / 16)) })) },
    ...assistantServiceOptions(config),
    async prepare(ctx: Context, onBudgetFact?: BudgetObserver) {
      const {installCompanyProviders} = await import('./company-provider.ts');
      installCompanyProviders(ctx, routes, onBudgetFact, true);
    },
  };
}
