import type {Message} from '@deepseek-ai/dsh-llm';
import type {SessionEvent, SessionSeq} from '@deepseek-ai/dsh-session/types';
import {Marked} from 'marked';
import {decodeHTMLStrict} from 'entities';
import {normalizeBrowserLink} from '../browser/links.ts';
import {inspectPublicRead} from '../public-read.ts';
import {PUBLIC_IMAGES_LIMIT} from './public-images.ts';

export interface SourceImageSelection {sourceUrl: string; images: {url: string; title: string}[]}
const markdown = new Marked({gfm: true, breaks: false, pedantic: false});
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const clip = (text: string, limit: number) => {
  let end = Math.min(text.length, limit);
  if (end > 0 && end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1]!) && /[\uDC00-\uDFFF]/.test(text[end]!)) end--;
  return text.slice(0, end);
};
const caption = (value: string) => clip(decodeHTMLStrict(value).replace(/[\x00-\x1f\x7f]/g, ' ').trim(), 512);

/** Only complete image tokens actually returned in a successful source document are selectable.
 * This parses source data, not task intent, and does not certify what the pixels depict.
 */
function sourceImages(message: {isError?: boolean; content: readonly unknown[]}, requestUrl: unknown): SourceImageSelection | undefined {
  const requested = normalizeBrowserLink(requestUrl);
  if (!requested) return;
  const inspected = inspectPublicRead(message);
  if (inspected.outcome !== 'returned' || inspected.markdown === undefined || message.content.length !== 1) return;
  const block = message.content[0];
  if (!object(block) || block.type !== 'text' || typeof block.text !== 'string') return;
  let document: unknown;
  try {document = JSON.parse(block.text);} catch {return;}
  if (!object(document) || !object(document.metadata)) return;
  const sourceUrl = normalizeBrowserLink(document.metadata.sourceURL);
  // There is no redirect receipt in this contract. Never infer a final page or base URL.
  if (!sourceUrl || sourceUrl !== requested) return;
  const title = typeof document.metadata.title === 'string' ? caption(document.metadata.title) : '';
  const candidates = new Map<string, string>();
  // An EOF reference definition can be syntactically valid even when its URL was cut.
  // In a reported prefix, only complete lines establish image tokens/definitions.
  const body = inspected.truncated ? inspected.markdown.slice(0, inspected.markdown.lastIndexOf('\n') + 1) : inspected.markdown;
  try {
    markdown.walkTokens(markdown.lexer(body), token => {
      if (token.type !== 'image' || typeof token.href !== 'string' || typeof token.text !== 'string') return;
      const url = normalizeBrowserLink(decodeHTMLStrict(token.href));
      if (url && !candidates.has(url)) candidates.set(url, caption(token.text) || title || '来源网页');
    });
  } catch {return;}
  return {sourceUrl, images: Array.from(candidates, ([url, title]) => ({url, title}))};
}

/** Select only exact normalized URLs from the already verified source's image tokens. */
export function selectSourceImageUrls(source: SourceImageSelection, imageUrls: unknown): SourceImageSelection | undefined {
  if (!Array.isArray(imageUrls) || imageUrls.length < 1 || imageUrls.length > PUBLIC_IMAGES_LIMIT) return;
  const selected = imageUrls.map(normalizeBrowserLink);
  if (selected.some(url => !url) || new Set(selected).size !== selected.length) return;
  const candidates = new Map(source.images.map(image => [image.url, image]));
  const images: SourceImageSelection['images'] = [];
  for (const url of selected) {
    if (!url || !candidates.has(url)) return;
    images.push(candidates.get(url)!);
  }
  return {sourceUrl: source.sourceUrl, images};
}

/** Existing parser/selector entry point retains its exact refusal contract. */
export function selectSourceImages(message: {isError?: boolean; content: readonly unknown[]}, requestUrl: unknown,
  imageUrls: unknown): SourceImageSelection | undefined {
  const source = sourceImages(message, requestUrl);
  return source && selectSourceImageUrls(source, imageUrls);
}

/** Bounded parameter facts, never rewritten URLs or authority independent of source proof. */
export function sourceImageArgumentFeedback(callId: string, source: SourceImageSelection): string {
  const candidates: {url: string; alt: string}[] = [];
  const value = (items: typeof candidates) => ({parameter: 'image_urls', source_call_id: callId,
    reason: 'must-match-source-image-tokens', candidates: items, total: source.images.length, truncated: items.length < source.images.length});
  for (const image of source.images) {
    if (candidates.length >= 6) break;
    const candidate = {url: image.url, alt: clip(image.title, 160)};
    if (new TextEncoder().encode(JSON.stringify(value([...candidates, candidate]))).byteLength <= 6000) candidates.push(candidate);
  }
  return JSON.stringify(value(candidates));
}

/** Rebuild one unambiguous source proof from the owner's official visible cut.
 * Visibility and message projection are supplied by the official Session owner.
 */
export function resolveSourceImageCandidates(events: readonly SessionEvent[], visible: ReadonlySet<SessionSeq>,
  project: (event: SessionEvent<'tool/result'>) => Message | null | undefined,
  callId: string, beforeSeq: SessionSeq) {
  const results = events.filter(event => event.type === 'tool/result' && event.data.message.toolCallId === callId
    && event.seq < beforeSeq && visible.has(event.seq));
  const result = results.length === 1 ? results[0] : undefined;
  if (!result || result.type !== 'tool/result') return;
  const calls = events.filter(event => event.type === 'tool/call' && event.data.callId === callId
    && event.data.turn === result.data.turn && event.data.step === result.data.step && event.seq < result.seq);
  const call = calls.length === 1 ? calls[0] : undefined;
  if (!call || call.type !== 'tool/call' || call.data.name !== 'mcp__firecrawl-public__firecrawl_scrape') return;
  let request: unknown;
  try {request = call.data.arguments.length <= 8192 ? JSON.parse(call.data.arguments) : undefined;} catch {return;}
  if (!object(request)) return;
  const message = project(result);
  if (!message || message.role !== 'tool' || message.toolCallId !== callId || message.source.kind !== 'tool' || message.source.callId !== callId || result.data.message.isError) return;
  const selection = sourceImages(message, request.url);
  if (!selection) return;
  return {selection, resultSeq: result.seq, callSeq: call.seq, material: JSON.stringify({call: call.data, message})};
}

/** Existing proof-and-selection entry point uses the same source verifier. */
export function resolveSourceImages(events: readonly SessionEvent[], visible: ReadonlySet<SessionSeq>,
  project: (event: SessionEvent<'tool/result'>) => Message | null | undefined,
  callId: string, imageUrls: unknown, beforeSeq: SessionSeq) {
  const source = resolveSourceImageCandidates(events, visible, project, callId, beforeSeq);
  const selection = source && selectSourceImageUrls(source.selection, imageUrls);
  return source && selection ? {...source, selection} : undefined;
}
