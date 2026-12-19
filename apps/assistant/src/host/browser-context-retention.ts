import { createHash } from 'node:crypto';
import type { Agent } from '@deepseek-ai/dsh-agent';
import type { SessionEvent, SessionSeq } from '@deepseek-ai/dsh-session';
import { joinContextSections } from '@deepseek-ai/dsh-system-prompt';
import { BROWSER_CAPTURE_RECEIPT, BROWSER_EVIDENCE_PROJECTION, BROWSER_TURN_SCHEMA, BROWSER_TURN_SECTION, type BrowserTurnContext, type BrowserTurnPayload } from '../browser/turn-context.ts';
import {decodeBrowserModelContext,projectBrowserModelContext} from '../browser/model-context.ts';

const HISTORY_SCHEMA = 'aegis.browser-history.v1';
const SOURCE = 'aegis-browser-context-retention';
declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    'aegis-browser-context-retention': { kind: typeof SOURCE; originalSeq: number;
      /** Comparison witnesses only; not pointers requiring future resolution. */
      omitted: { sourceId: string; documentId: string; sha256: string; comparedWithSeq: number }[] };
  }
}
type Source = Record<string, unknown> & { id: string; documentId: string; text?: string; textOmitted?: true };
type Snapshot = { event: SessionEvent<'user/message'>; sections: { name: string; text: string }[];
  payload: Record<string, unknown> & { sources: Source[] } };
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
type BodyWitness = { eventSeq: number; sourceId: string; sha256: string };
export type BrowserEvidencePlan = Map<string, BodyWitness>;
const bodyKey = (source: Source) => JSON.stringify([source.id, source.documentId, source.url, source.title, source.truncated, source.text]);
const digest = (text: string) => createHash('sha256').update(text).digest('hex');
function bodyRef(value: unknown): BodyWitness | undefined {
  if (!object(value) || !Number.isSafeInteger(value.eventSeq) || Number(value.eventSeq) < 0
    || typeof value.sourceId !== 'string' || typeof value.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(value.sha256)) return;
  return value as BodyWitness;
}

/** Only a server-produced official user-source receipt, never pasted JSON.
 * This is capture provenance for UI/edit/retry. It is deliberately not used as
 * a model-body witness and never enables Native reads/actions.
 */
export function capturedBrowserContext(source: unknown, validate: (value: unknown) => BrowserTurnContext): BrowserTurnPayload | undefined {
  if (!object(source) || source.kind !== 'user' || !object(source.aegisBrowserReceipt)
    || source.aegisBrowserReceipt.schema !== BROWSER_CAPTURE_RECEIPT) return;
  const value = source.aegisBrowserReceipt.snapshot;
  if (!object(value) || value.schema !== BROWSER_TURN_SCHEMA || !object(value.capabilities)) return;
  try { return { ...value, ...validate(value) } as unknown as BrowserTurnPayload; } catch { return; }
}

// Persisted rc.1 snapshots used joinContextSections. The rc.2 loop writes
// reminders instead, escaping closing tags inside the untrusted section text.
// Compare complete renderings, never strip wrappers from arbitrary messages.
function matchesSnapshot(text: string, sections: {name: string; text: string}[]): boolean {
  if (text === joinContextSections(sections)) return true;
  const body = sections.map(section => section.text).join('\n\n')
    .replace(/<\/system-reminder\s*>/gi, tag => '<\\' + tag.slice(1));
  const lines = text.split('\n');
  if (lines.shift() !== '<system-reminder>' || lines.pop() !== '</system-reminder>') return false;
  const heading = lines.shift();
  return (heading === 'The following information describes your current session:'
    || heading === 'The following information describes your current session. It replaces earlier versions of this context, including any retained in conversation summaries.')
    && lines.shift() === '' && lines.length > 0 && lines.join('\n') === body;
}

export function decodeBrowserSnapshot(event: SessionEvent, validate: (value: unknown) => BrowserTurnContext): Snapshot | undefined {
  if (event.type !== 'user/message') return;
  // The loop's runtime producer is a structural persisted contract, not part
  // of its public MessageSourceMap exports (same boundary as edit/history).
  const source = event.data.source as { kind: string; form?: string; sections?: { name: string; text: string }[] };
  const retained = source.kind === SOURCE;
  if (!retained && (source.kind !== 'runtime-context' || source.form !== 'snapshot')) return;
  // A product replacement carries its own sections in the model-visible body.
  let sections: { name: string; text: string }[], payload: unknown;
  try {
    if (retained) {
      const body = event.data.content;
      if (body.length !== 1 || body[0]?.type !== 'text') return;
      const parsed: unknown = JSON.parse(body[0].text);
      if (!object(parsed) || parsed.schema !== HISTORY_SCHEMA || !Array.isArray(parsed.sections)) return;
      sections = parsed.sections;
    } else {
      sections = source.sections ?? [];
      if (event.data.content.length !== 1 || event.data.content[0]?.type !== 'text'
        || !matchesSnapshot(event.data.content[0].text, sections)) return;
    }
    if (!sections.every(section => object(section) && typeof section.name === 'string' && typeof section.text === 'string')) return;
    const section = sections.find(section => section.name === BROWSER_TURN_SECTION);
    if (!section || section.text.length > 262_144) return;
    payload = decodeBrowserModelContext(JSON.parse(section.text));
    if (!object(payload) || payload.schema !== BROWSER_TURN_SCHEMA || !Array.isArray(payload.sources)) return;
    const projected = payload.evidenceProjection === BROWSER_EVIDENCE_PROJECTION;
    if (payload.sources.some(item => !object(item) || (item.textOmitted === true
      ? (!retained && !projected) || item.text !== undefined || projected && !bodyRef(item.bodyRef)
      : typeof item.text !== 'string'))) return;
    validate({ ...payload, sources: payload.sources.map(item => ({ ...item, text: item.textOmitted ? '' : item.text })) });
  } catch { return; } // An unfamiliar old record is retained verbatim, never guessed.
  return { event, sections, payload: payload as Snapshot['payload'] };
}

/** Start one immutable-in-direction plan per turn. Only literal bodies in the
 * current model surface count; log-only receipts and summarized ancestry do not.
 */
export function planBrowserEvidence(agent: Pick<Agent, 'session'>, current: BrowserTurnPayload,
  validate: (value: unknown) => BrowserTurnContext): BrowserEvidencePlan {
  const bodies = new Map<string, BodyWitness>();
  for (const seq of agent.session.surface.nodes) {
    const event = agent.session.eventAt(seq), snapshot = event && decodeBrowserSnapshot(event, validate);
    if (!snapshot) continue;
    for (const source of snapshot.payload.sources) if (typeof source.text === 'string' && !source.textOmitted) {
      const key = bodyKey(source);
      if (!bodies.has(key)) bodies.set(key, { eventSeq: Number(seq), sourceId: source.id, sha256: digest(source.text) });
    }
  }
  const plan: BrowserEvidencePlan = new Map();
  for (const source of current.sources) {
    const witness = bodies.get(bodyKey(source as unknown as Source));
    if (witness) plan.set(source.id, witness);
  }
  return plan;
}

/** Evaluated by DSH's required context refresh after request preparation and
 * compaction. A vanished body promotes omit -> full for the rest of this turn;
 * a newly admitted body never changes full -> omit within the same turn.
 */
export function renderBrowserEvidence(agent: Pick<Agent, 'session'>, current: BrowserTurnPayload, plan: BrowserEvidencePlan,
  validate: (value: unknown) => BrowserTurnContext): string {
  if (current.sources.length === 0 && !current.linkedSources?.length) return JSON.stringify(projectBrowserModelContext(current));
  const nodes = new Set(agent.session.surface.nodes.map(Number));
  const sources = current.sources.map(source => {
    const witness = plan.get(source.id), event = witness && nodes.has(witness.eventSeq)
      ? agent.session.eventAt(witness.eventSeq as SessionSeq) : undefined;
    const snapshot = event && decodeBrowserSnapshot(event, validate);
    const original = snapshot?.payload.sources.find(item => item.id === witness?.sourceId && typeof item.text === 'string'
      && !item.textOmitted && bodyKey(item) === bodyKey(source as unknown as Source));
    if (!witness || !original || digest(original.text!) !== witness.sha256) {
      plan.delete(source.id);
      return source;
    }
    const { text: _text, ...metadata } = source;
    return { ...metadata, textOmitted: true as const, bodyRef: witness };
  });
  return JSON.stringify(projectBrowserModelContext({ ...current, evidenceProjection: BROWSER_EVIDENCE_PROJECTION,
    evidenceNote: 'textOmitted仅表示本消息省略相同节选；bodyRef对应本会话此前实际提供的正文，不代表当前读取权限、整页覆盖或已核实。', sources }));
}

/** Recover an omitted projected source from an earlier, directly delivered
 * body in this same official observation. No URL fetch, cross-CID lookup,
 * summary prose or log-only capture receipt can supply its text.
 */
export function resolveBrowserSnapshot(event: SessionEvent, bySeq: ReadonlyMap<number, SessionEvent>,
  validate: (value: unknown) => BrowserTurnContext): Snapshot | undefined {
  const snapshot = decodeBrowserSnapshot(event, validate);
  if (!snapshot) return;
  const sources: Source[] = [];
  for (const source of snapshot.payload.sources) {
    if (!source.textOmitted) { sources.push(source); continue; }
    const ref = bodyRef(source.bodyRef);
    if (!ref || ref.eventSeq >= Number(event.seq)) return;
    const originalEvent = bySeq.get(ref.eventSeq), original = originalEvent && decodeBrowserSnapshot(originalEvent, validate);
    const body = original?.payload.sources.find(item => item.id === ref.sourceId && typeof item.text === 'string' && !item.textOmitted);
    if (!body || digest(body.text!) !== ref.sha256 || bodyKey({ ...source, text: body.text }) !== bodyKey(body)) return;
    const { textOmitted: _omitted, bodyRef: _ref, ...metadata } = source;
    sources.push({ ...metadata, text: body.text } as Source);
  }
  return { ...snapshot, payload: { ...snapshot.payload, sources } };
}
