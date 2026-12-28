import type {UserMessage} from '@deepseek-ai/dsh-llm';
import type {} from '@deepseek-ai/dsh-compaction-image-offload/projection';
import type {SessionEvent} from '@deepseek-ai/dsh-session/types';
import {regenerationSource} from './regeneration.ts';
import {INTERJECTION_REASON} from './interruption.ts';

/** Explicit human stop facts only; other hooks cannot acquire history authority. */
export function isUserStoppedTurn(event: SessionEvent<'turn/end'>): boolean {
  const end = event.data.reason;
  return end.kind === 'aborted' && (end.reason.kind === 'user'
    || end.reason.kind === 'hook' && end.reason.reason === INTERJECTION_REASON);
}

export interface StoppedInputIdentity {kind: 'rpc' | 'regeneration-command'; id: string}
export interface StoppedHistorySource {
  kind: 'aegis-stopped-history'; originalSeq: number; originalId: string; originalInput: StoppedInputIdentity;
  stoppedTurn: number; endSeq: number; introducedForTurn: number; triggerInputs: readonly StoppedInputIdentity[];
  /** Present only for a user input claimed before ordinary user/message materialization. */
  claimSeq?: number;
}
declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {'aegis-stopped-history': StoppedHistorySource}
}
export const STOPPED_HISTORY_PREFIX = '以下是已经由用户停止、正式结束的轮次中的历史请求，仅供理解后续新消息；它不是尚待执行的任务。除非新用户消息明确要求继续，不要重做或补完此请求。停止不表示先前已执行的操作回滚。\n<stopped-user-request>';
export const STOPPED_HISTORY_SUFFIX = '</stopped-user-request>';
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const seq = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const id = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 512 && !/[\u0000-\u001f\u007f]/.test(value);
function identity(value: unknown): value is StoppedInputIdentity {
  return object(value) && Object.keys(value).length === 2 && (value.kind === 'rpc' || value.kind === 'regeneration-command') && id(value.id);
}
export function stoppedInputIdentity(source: UserMessage['source']): StoppedInputIdentity | undefined {
  if (source.kind === 'user' && 'rpcId' in source && typeof source.rpcId === 'string') return {kind: 'rpc', id: source.rpcId};
  const regeneration = regenerationSource(source);
  if (regeneration) return {kind: 'regeneration-command', id: regeneration.commandId};
}
export function stoppedHistorySource(value: unknown): StoppedHistorySource | undefined {
  if (!object(value) || value.kind !== 'aegis-stopped-history'
    || !seq(value.originalSeq) || !id(value.originalId) || !identity(value.originalInput)
    || !seq(value.stoppedTurn) || !seq(value.endSeq) || !seq(value.introducedForTurn)
    || value.originalSeq >= value.endSeq || value.stoppedTurn >= value.introducedForTurn
    || !Array.isArray(value.triggerInputs) || !value.triggerInputs.length || value.triggerInputs.some(input => !identity(input))
    || value.claimSeq !== undefined && (!seq(value.claimSeq) || value.originalSeq >= value.claimSeq || value.claimSeq >= value.endSeq)) return;
  const keys = ['kind', 'originalSeq', 'originalId', 'originalInput', 'stoppedTurn', 'endSeq', 'introducedForTurn', 'triggerInputs', 'claimSeq'];
  if (Object.keys(value).some(key => !keys.includes(key))) return;
  return {kind: 'aegis-stopped-history', originalSeq: value.originalSeq, originalId: value.originalId, originalInput: value.originalInput,
    stoppedTurn: value.stoppedTurn, endSeq: value.endSeq, introducedForTurn: value.introducedForTurn,
    triggerInputs: value.triggerInputs, ...value.claimSeq === undefined ? {} : {claimSeq: value.claimSeq}};
}
export interface StoppedHistoryPublication {
  event: SessionEvent<'user/message'>;
  source: StoppedHistorySource;
  /** Original blocks with only the exact protocol wrapper removed; not a new user consumption. */
  content: UserMessage['content'];
}
/** Event-local shape only. A published record may schedule one read; it grants no attachment authority. */
export function stoppedHistoryPublication(event: SessionEvent): StoppedHistoryPublication | undefined {
  if (event.type !== 'user/message') return;
  const source = stoppedHistorySource(event.data.source), content = event.data.content, first = content[0], last = content.at(-1);
  if (!source || event.data.id !== source.originalId || event.seq <= source.endSeq || content.length < 3
    || first?.type !== 'text' || first.text !== STOPPED_HISTORY_PREFIX
    || last?.type !== 'text' || last.text !== STOPPED_HISTORY_SUFFIX) return;
  const expected = [source.originalSeq, ...source.claimSeq === undefined ? [] : [source.claimSeq], source.endSeq];
  // Claimed input is recorded by the official decision.messages writer, which
  // carries message-level Source provenance but no event-level append intent.
  // A provided citation set must still be exact; formal replacements need it.
  if (event.sourceEventSeqs !== undefined || source.claimSeq === undefined) {
    if (!event.sourceEventSeqs || event.sourceEventSeqs.length !== expected.length || expected.some(value => !event.sourceEventSeqs!.some(cite => cite === value))) return;
  }
  if (source.claimSeq === undefined) {
    if (event.surfaceOp === 'append' || event.surfaceOp.op !== 'replace'
      || event.surfaceOp.startSeq !== source.originalSeq || event.surfaceOp.endSeq !== source.originalSeq) return;
  } else if (event.surfaceOp !== 'append' || source.originalInput.kind !== 'rpc') return;
  return {event, source, content: content.slice(1, -1)};
}
const sameIdentity = (left: StoppedInputIdentity | undefined, right: StoppedInputIdentity) => left?.kind === right.kind && left.id === right.id;
function canonicalBlocks(content: UserMessage['content']) {
  return content.map(block => block.type === 'image' ? {...block, offloaded: undefined} : block);
}
/** Missing paginated cites are unknown, not authorization. Explicitly contradictory known cites reject a UI hint. */
export function publicationMatchesKnownOrigins(publication: StoppedHistoryPublication, events: readonly SessionEvent[]): boolean {
  const {source, content} = publication, original = events.find(event => event.seq === source.originalSeq);
  if (original) {
    if (source.claimSeq === undefined) {
      if (original.type !== 'user/message' || original.data.id !== source.originalId
        || !sameIdentity(stoppedInputIdentity(original.data.source), source.originalInput)
        || JSON.stringify(canonicalBlocks(original.data.content)) !== JSON.stringify(canonicalBlocks(content))) return false;
      // The authoritative projection may mark an image offloaded; raw content is not its replacement.
    } else {
      if (original.type !== 'agent/inbox/spliced') return false;
      const input = original.data.inserted.find(message => message.id === source.originalId);
      if (!input || !sameIdentity(stoppedInputIdentity(input.source), source.originalInput) || JSON.stringify(input.content) !== JSON.stringify(content)) return false;
    }
  }
  const claim = source.claimSeq === undefined ? undefined : events.find(event => event.seq === source.claimSeq);
  if (claim && (claim.type !== 'agent/inbox/spliced' || claim.data.outcome === 'canceled' || !claim.data.removedCount)) return false;
  const end = events.find(event => event.seq === source.endSeq);
  if (end && (end.type !== 'turn/end' || end.data.turn !== source.stoppedTurn
    || !isUserStoppedTurn(end))) return false;
  return true;
}
