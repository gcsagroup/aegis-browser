import { SearchProviderError, type SearchProviderConfig } from './types.ts';

/** Only trusted deployment input. No file, environment, other-product or endpoint lookup. */
export function parseSearchProviderConfig(value: unknown): SearchProviderConfig {
  if (value === undefined || value === null) throw new SearchProviderError('unavailable');
  if (typeof value !== 'object' || Array.isArray(value)) throw new SearchProviderError('invalid-request');
  const row = value as Record<string, unknown>;
  if (row.provider === 'exa-mcp') {
    if (Object.hasOwn(row, 'provider') && Object.hasOwn(row, 'recoverPublicResults')
        && typeof row.recoverPublicResults === 'boolean' && Object.keys(row).length === 2)
      return Object.freeze({provider: 'exa-mcp', recoverPublicResults: row.recoverPublicResults});
    if (Object.keys(row).length !== 1 || !Object.hasOwn(row, 'provider')) throw new SearchProviderError('invalid-request');
    return Object.freeze({ provider: 'exa-mcp' });
  }
  if (Object.keys(row).length !== 2 || !Object.hasOwn(row, 'provider') || !Object.hasOwn(row, 'apiKey')
    || typeof row.provider !== 'string' || !['tavily', 'exa'].includes(row.provider) || typeof row.apiKey !== 'string'
    || !/^[\x21-\x7e]{1,4096}$/.test(row.apiKey)) throw new SearchProviderError('invalid-request');
  return Object.freeze({ provider: row.provider as 'tavily' | 'exa', apiKey: row.apiKey });
}
