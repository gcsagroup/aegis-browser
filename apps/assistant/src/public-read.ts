/** Product parsing budget, independent of an MCP peer's configurable frame limit. */
export const PUBLIC_READ_PARSE_BYTES = 1_048_576;
export const PUBLIC_READ_BLOCKS = 64;
export type PublicReadOutcome = 'failed' | 'returned' | 'empty' | 'unknown';
interface PublicReadMessage {isError?: boolean; content: readonly unknown[]}
interface PublicReadInspection {outcome: PublicReadOutcome; markdown?: string; truncated?: true}
const utf8 = new TextEncoder();
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

/** Inspect only document-level metadata. Page prose is never parsed recursively.
 * Unknown means inspection was incomplete, not that the target blocked access.
 * The character lower-bound check precedes encoding; temporary UTF-8 allocation
 * is bounded by three times the remaining byte budget, even for malformed UTF-16. */
export function inspectPublicRead(message: PublicReadMessage): PublicReadInspection {
  if (message.isError) return {outcome: 'failed'};
  let remaining = PUBLIC_READ_PARSE_BYTES, returned = false, failed = false, truncated = false;
  let unknown = message.content.length > PUBLIC_READ_BLOCKS;
  let markdown: string | undefined;
  for (let index = 0; index < Math.min(message.content.length, PUBLIC_READ_BLOCKS); index++) {
    const block = message.content[index];
    if (!object(block) || block.type !== 'text' || typeof block.text !== 'string') continue;
    if (block.text.length > remaining) {unknown = true; break;}
    const bytes = utf8.encode(block.text).byteLength;
    if (bytes > remaining) {unknown = true; break;}
    remaining -= bytes;
    const text = block.text.trim();
    if (!text) continue;
    returned = true;
    try {
      const document: unknown = JSON.parse(text);
      if (object(document)) {
        if (message.content.length === 1 && typeof document.markdown === 'string') markdown = document.markdown;
        if (document.truncated === true) truncated = true;
        if (document.blocked === true) failed = true;
        else if (Object.hasOwn(document, 'blocked') && document.blocked !== false) unknown = true;
      }
    } catch {
      // Old cut JSON cannot provide a reliable document status. Ordinary text
      // still counts as returned material; neither branch proves completeness.
      if (text.startsWith('{') || text.startsWith('[')) unknown = true;
    }
  }
  // Only a fully inspected single document provides its body here. A nonempty
  // JSON envelope (metadata or warnings) does not make an empty body usable.
  const emptyBody = markdown !== undefined && !markdown.trim();
  return {outcome: failed ? 'failed' : unknown ? 'unknown' : returned && !emptyBody ? 'returned' : 'empty',
    ...markdown === undefined ? {} : {markdown}, ...truncated ? {truncated: true} : {}};
}

/** Transport success is not proof that the requested public page was read. */
export function publicReadOutcome(message: PublicReadMessage): PublicReadOutcome {
  return inspectPublicRead(message).outcome;
}
