export interface DocumentResearchConfig {
  readonly baseURL: string;
  readonly timeoutMs?: number;
  /** Explicit correspondence to the backend's installed model registry. */
  readonly models: readonly { readonly provider: string; readonly model: string; readonly backendModel: string }[];
}

/** Trusted deployment configuration; never supplied by a page or tool call. */
export function parseDocumentResearchConfig(input: unknown): DocumentResearchConfig {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid document research configuration');
  const row = input as Record<string, unknown>;
  if (Object.keys(row).some(key => !['baseURL', 'models', 'timeoutMs'].includes(key)) || typeof row.baseURL !== 'string')
    throw new Error('Invalid document research configuration');
  const endpoint = new URL(row.baseURL);
  if (endpoint.protocol !== 'http:' || !['127.0.0.1', '[::1]'].includes(endpoint.hostname)
    || endpoint.username || endpoint.password || endpoint.search || endpoint.hash || endpoint.pathname !== '/')
    throw new Error('Document research requires a dedicated loopback backend');
  if (!Array.isArray(row.models) || !row.models.length || row.models.length > 20) throw new Error('Missing document research model mappings');
  if (row.timeoutMs !== undefined && (!Number.isSafeInteger(row.timeoutMs) || Number(row.timeoutMs) < 60_000 || Number(row.timeoutMs) > 1_800_000))
    throw new Error('Document research timeout must be between one and thirty minutes');
  const seen = new Set<string>();
  const models = row.models.map(value => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid document research model mapping');
    const mapping = value as Record<string, unknown>;
    if (Object.keys(mapping).some(key => !['provider', 'model', 'backendModel'].includes(key))
      || !['provider', 'model', 'backendModel'].every(key => typeof mapping[key] === 'string' && (mapping[key] as string).trim().length > 0
        && (mapping[key] as string).length <= 200)) throw new Error('Invalid document research model mapping');
    const { provider, model, backendModel } = mapping as unknown as DocumentResearchConfig['models'][number];
    const key = JSON.stringify([provider, model]);
    if (seen.has(key)) throw new Error('Duplicate document research model mapping');
    seen.add(key); return Object.freeze({ provider, model, backendModel });
  });
  return Object.freeze({ baseURL: endpoint.origin, models: Object.freeze(models),
    ...row.timeoutMs === undefined ? {} : { timeoutMs: Number(row.timeoutMs) } });
}
