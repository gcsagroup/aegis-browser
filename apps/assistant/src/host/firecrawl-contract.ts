import type {ToolSchema} from '@deepseek-ai/dsh-llm';

export const FIRECRAWL_PREFIX = 'mcp__firecrawl-public__';
export const PUBLIC_MAP = FIRECRAWL_PREFIX + 'firecrawl_map';
export const MAP_LIMIT = 100;
export const MAX_URL_CHARS = 4096;
export const PRIVATE_OPTIONS = ['actions', 'profile', 'alexandria', 'headers'] as const;

/** Project only fields provided by the peer. The original MCP definition and
 * the pre-execute checks remain authoritative, including after a list change. */
export function publicMapSchema(schema: ToolSchema): ToolSchema {
  if (schema.name !== PUBLIC_MAP) return schema;
  const {properties, required} = schema.parameters;
  if (!properties || typeof properties !== 'object' || Array.isArray(properties)) return schema;
  const fields = Object.fromEntries(Object.entries(properties).filter(
    ([key]) => !PRIVATE_OPTIONS.some(option => option === key))) as Record<string, unknown>;
  const url = fields.url;
  if (!url || typeof url !== 'object' || Array.isArray(url)) return schema;
  fields.url = {pattern:'^[Hh][Tt][Tt][Pp][Ss]?://', ...url,
    maxLength:'maxLength' in url && typeof url.maxLength === 'number' ? Math.min(url.maxLength, MAX_URL_CHARS) : MAX_URL_CHARS};
  const limit = fields.limit;
  if (limit && typeof limit === 'object' && !Array.isArray(limit)) {
    fields.limit = {...limit, type:'integer',
      minimum:'minimum' in limit && typeof limit.minimum === 'number' ? Math.max(limit.minimum, 1) : 1,
      maximum:'maximum' in limit && typeof limit.maximum === 'number' ? Math.min(limit.maximum, MAP_LIMIT) : MAP_LIMIT};
  }
  return {...schema,
    description:'Find indexed URLs within a public website. Supply a full http:// or https:// URL without credentials. Returns links, not page contents.',
    parameters:{...schema.parameters, properties:fields,
      required:[...new Set([...(Array.isArray(required) ? required : []), 'url'])]}};
}
