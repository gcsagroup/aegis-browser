import type {AssistantHostOptions} from './host.ts';
import {parseCompanyModelConfig, companyHostOptions, parseAssistantServices, assistantServiceOptions,
  type CompanyModelConfig, type AssistantServiceConfig} from './company-model.ts';

export interface ServiceOnlyDeploymentConfig extends AssistantServiceConfig {readonly mode: 'services-only'}
export type DeploymentConfig = CompanyModelConfig | ServiceOnlyDeploymentConfig;
/** Trusted installation file. An explicit mode cannot downgrade a malformed legacy model configuration. */
export function parseDeploymentConfig(input: unknown): DeploymentConfig {
  if (!input || typeof input !== 'object' || Array.isArray(input) || !Object.hasOwn(input, 'mode')) return parseCompanyModelConfig(input);
  const value = input as Record<string, unknown>;
  if (value.mode !== 'services-only') throw new Error('Unsupported assistant deployment mode');
  if (Object.keys(value).some(key => !['mode', 'search', 'firecrawlMcp', 'documentResearch'].includes(key)))
    throw new Error('Unknown service-only deployment field');
  const services = parseAssistantServices(value);
  const {search, firecrawlMcp} = services;
  // Only the public Local deployment gets this default. A deployment can
  // explicitly opt out without disabling search or changing the MCP peer.
  if (search?.provider === 'exa-mcp' && search.recoverPublicResults === undefined
      && firecrawlMcp?.args.includes('--public-only')
      && (!firecrawlMcp.tools || firecrawlMcp.tools.includes('firecrawl_scrape'))) {
    return Object.freeze({mode: 'services-only', ...services,
      search: Object.freeze({...search, recoverPublicResults: true})});
  }
  return Object.freeze({mode: 'services-only', ...services});
}
/** Existing DSH settings/credentials own user models. Services do not create a default route. */
export function deploymentHostOptions(dataRoot: string, config: DeploymentConfig): AssistantHostOptions {
  return 'mode' in config ? {dataRoot, contextualTitles: true, ...assistantServiceOptions(config)} : companyHostOptions(dataRoot, config);
}
