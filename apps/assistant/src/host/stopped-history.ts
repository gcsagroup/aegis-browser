import type {Context} from '@deepseek-ai/cordis';
import type {} from '@deepseek-ai/dsh-agent';
import type {} from '@deepseek-ai/dsh-session-query';
import type {UserMessage} from '@deepseek-ai/dsh-llm';
import {deriveEventMessage, type SessionEvent} from '@deepseek-ai/dsh-session';
import { foldSurface } from '@deepseek-ai/dsh-session-store';
import {currentSessionMessageProjections} from '@deepseek-ai/dsh-session-format-catalog/message-projections';
import type {FileAttachmentRef} from '@deepseek-ai/dsh-attachment/types';
import {regenerationInputs} from '../regeneration.ts';
import {sessionFiles} from '../files/references.ts';
import {conversationSequences} from './conversation-visibility.ts';
import {STOPPED_HISTORY_PREFIX, STOPPED_HISTORY_SUFFIX, stoppedInputIdentity, stoppedHistorySource,
  stoppedHistoryPublication, publicationMatchesKnownOrigins, isUserStoppedTurn, type StoppedInputIdentity} from '../stopped-history.ts';

const sameIdentity = (left: StoppedInputIdentity | undefined, right: StoppedInputIdentity) => left?.kind === right.kind && left.id === right.id;
type ClaimedStoppedInput = {message: UserMessage; insert: SessionEvent<'agent/inbox/spliced'>;
  claim: SessionEvent<'agent/inbox/spliced'>; end: SessionEvent<'turn/end'>};
/** One read-only replay of official claims; no alternative Inbox or durable state. */
function claimedStoppedInputs(events: readonly SessionEvent[]): ClaimedStoppedInput[] {
  const replay = regenerationInputs(events), boundaries = new Map<number, SessionEvent<'turn/end'>>();
  const claimTurns = new Map<number, number>(), formal = new Set<string>(), decisions = new Set<string>();
  let turn: number | undefined;
  for (const event of events) {
    if (event.type === 'turn/start') turn = event.data.turn;
    if (event.type === 'agent/inbox/spliced' && turn !== undefined) claimTurns.set(Number(event.seq), turn);
    if (event.type === 'turn/end') {boundaries.set(event.data.turn, event); turn = undefined;}
    if (event.type === 'user/message') {
      if (stoppedInputIdentity(event.data.source)) formal.add(event.data.id);
      const previous = stoppedHistorySource(event.data.source);
      if (previous) decisions.add(previous.originalId);
    }
  }
  const result: ClaimedStoppedInput[] = [];
  for (const [claimSeq, messages] of replay.claimEvents) {
    const claim = events.find(event => event.seq === claimSeq);
    if (claim?.type !== 'agent/inbox/spliced') continue;
    const oldTurn = claimTurns.get(claimSeq), end = oldTurn === undefined ? undefined : boundaries.get(oldTurn);
    if (!end || end.seq <= claim.seq || !isUserStoppedTurn(end)) continue;
    for (const message of messages) {
      const identity = stoppedInputIdentity(message.source);
      if (identity?.kind !== 'rpc' || formal.has(message.id) || decisions.has(message.id) || replay.canceled.has(message.id)
        || replay.pending.some(value => value.id === message.id)) continue;
      const insert = events.findLast(event => event.seq < claim.seq && event.type === 'agent/inbox/spliced'
        && event.data.inserted.some(value => value.id === message.id && sameIdentity(stoppedInputIdentity(value.source), identity)
          && JSON.stringify(value.content) === JSON.stringify(message.content)));
      if (insert?.type === 'agent/inbox/spliced') result.push({message, insert, claim, end});
    }
  }
  return result;
}
function introducedByCurrentInput(events: readonly SessionEvent[], turn: number, inputs: readonly StoppedInputIdentity[]): boolean {
  const boundary = events.findLast(event => event.type === 'turn/start' || event.type === 'turn/end');
  if (boundary?.type !== 'turn/start' || boundary.data.turn !== turn) return false;
  const replay = regenerationInputs(events);
  return inputs.every(input => [...replay.claimEvents.values()].some(messages => messages.some(message =>
    replay.claimed.get(message.id) === turn && sameIdentity(stoppedInputIdentity(message.source), input))));
}
/** Full raw prefix and present human visibility authorize original material.
 * A typed publication alone, an Inbox claim alone, and a later repaired origin do not.
 */
export function verifiedStoppedHistoryInputs(events: readonly SessionEvent[], humanVisible = conversationSequences(events)): readonly UserMessage[] {
  const result: UserMessage[] = [], decided = new Set<string>();
  for (let index = 0; index < events.length; index++) {
    const event = events[index]!, publication = stoppedHistoryPublication(event);
    if (!publication || !humanVisible.has(event.seq) || decided.has(publication.source.originalId)) continue;
    const {source, content} = publication, prefix = events.slice(0, index);
    if (!publicationMatchesKnownOrigins(publication, prefix)
      || !introducedByCurrentInput(prefix, source.introducedForTurn, source.triggerInputs)) continue;
    const end = prefix.find(value => value.seq === source.endSeq);
    if (end?.type !== 'turn/end' || end.data.turn !== source.stoppedTurn
      || !isUserStoppedTurn(end)) continue;
    if (prefix.some(value => value.type === 'user/message' && stoppedHistorySource(value.data.source)?.originalId === source.originalId)) continue;
    let original: UserMessage | undefined;
    if (source.claimSeq !== undefined) {
      const claimed = claimedStoppedInputs(prefix).find(value => value.message.id === source.originalId && value.insert.seq === source.originalSeq
        && value.claim.seq === source.claimSeq && value.end.seq === source.endSeq
        && sameIdentity(stoppedInputIdentity(value.message.source), source.originalInput));
      if (claimed) original = claimed.message;
    } else {
      const origin = prefix.find(value => value.seq === source.originalSeq);
      if (origin?.type !== 'user/message' || origin.data.id !== source.originalId
        || !sameIdentity(stoppedInputIdentity(origin.data.source), source.originalInput)) continue;
      const start = prefix.findLast(value => value.seq < origin.seq && value.type === 'turn/start');
      if (start?.type !== 'turn/start' || start.data.turn !== source.stoppedTurn || origin.seq >= end.seq) continue;
      // Use the exact prefix's official projection; raw images could revive offloaded content.
      const folded = foldSurface(prefix, currentSessionMessageProjections);
      if (!folded.nodes.includes(origin.seq)) continue;
      const projected = deriveEventMessage(origin, folded.projectedMessages);
      if (projected?.role === 'user') original = projected;
    }
    if (!original || JSON.stringify(original.content) !== JSON.stringify(content)) continue;
    decided.add(original.id); result.push(original);
  }
  return result;
}
/** File tools and downloads share the same authorizer; shared files/references stays Host-free. */
export function sessionFilesWithStoppedHistory(events: readonly SessionEvent[]): FileAttachmentRef[] {
  const files = new Map(sessionFiles(events).map(file => [file.attachmentId + '/' + file.name, file]));
  for (const original of verifiedStoppedHistoryInputs(events)) {
    if (original.source.kind !== 'user') continue;
    for (const block of original.content) if (block.type === 'file') files.set(block.attachment.attachmentId + '/' + block.attachment.name, block.attachment);
  }
  return [...files.values()];
}
/** An advertisement hint before pre-step publication; execution still requires full published proof. */
export function stoppedClaimedFileAvailable(events: readonly SessionEvent[]): boolean {
  return claimedStoppedInputs(events).some(input => input.message.content.some(block => block.type === 'file'));
}

/** Official surface decisions preserve identity and the original durable input.
 * Formal legacy history stays a replacement; unmaterialized claimed RPC input
 * becomes an explicitly stopped custom history append, never ordinary consumption.
 */
export function installStoppedHistory(host: Context): void {
  host.inject(['agents', 'sessionQuery'], child => {
    child.on('agent/created', ({agent}) => {
      agent.ctx.on('agent/pre-step', async (step, next) => {
        if (step.step !== 1) return next();
        const inputs = new Map<string, StoppedInputIdentity>();
        for (const message of step.messages) {
          const identity = stoppedInputIdentity(message.source);
          if (identity) inputs.set(identity.kind + ':' + identity.id, identity);
        }
        if (!inputs.size) return next();
        using observed = await child.sessionQuery.observeSession(agent.id, {signal: step.signal, projectionMode: 'none'});
        step.signal.throwIfAborted();
        if (child.agents.get(agent.id) !== agent) return next();
        const events = observed.events, current = events.findLast(event => event.type === 'turn/start');
        if (current?.type !== 'turn/start' || current.data.turn !== step.turn) return next();
        const live = new Set(agent.session.surface.nodes);
        let stoppedTurn: number | undefined, candidates: SessionEvent<'user/message'>[] = [];
        for (const boundary of events) {
          if (boundary.type === 'turn/start') {stoppedTurn = boundary.data.turn < step.turn ? boundary.data.turn : undefined; candidates = []; continue;}
          if (boundary.type === 'user/message' && stoppedTurn !== undefined && live.has(boundary.seq)
            && stoppedInputIdentity(boundary.data.source)) candidates.push(boundary);
          if (boundary.type !== 'turn/end' || boundary.data.turn !== stoppedTurn) continue;
          const end = boundary; stoppedTurn = undefined;
          if (!isUserStoppedTurn(end)) continue;
          for (const event of candidates) {
            const identity = stoppedInputIdentity(event.data.source);
            if (!identity) continue;
            const original = agent.session.deriveEventMessage(event);
            if (original?.role !== 'user') continue;
            agent.session.append('user/message', {...original,
              source: {kind: 'aegis-stopped-history', originalSeq: Number(event.seq), originalId: original.id, originalInput: identity,
                stoppedTurn: end.data.turn, endSeq: Number(end.seq), introducedForTurn: step.turn, triggerInputs: [...inputs.values()]},
              content: [{type: 'text', text: STOPPED_HISTORY_PREFIX}, ...original.content, {type: 'text', text: STOPPED_HISTORY_SUFFIX}],
            }, {surfaceOp: {op: 'replace', startSeq: event.seq, endSeq: event.seq}, sourceEventSeqs: [event.seq, end.seq]});
          }
        }
        const claimedHistory: UserMessage[] = [];
        for (const {message, insert, claim, end} of claimedStoppedInputs(events)) {
          if (end.data.turn >= step.turn) continue;
          const identity = stoppedInputIdentity(message.source);
          if (identity?.kind !== 'rpc') continue;
          claimedHistory.push({...message,
            source: {kind: 'aegis-stopped-history', originalSeq: Number(insert.seq), claimSeq: Number(claim.seq),
              originalId: message.id, originalInput: identity, stoppedTurn: end.data.turn, endSeq: Number(end.seq),
              introducedForTurn: step.turn, triggerInputs: [...inputs.values()]},
            content: [{type: 'text', text: STOPPED_HISTORY_PREFIX}, ...message.content, {type: 'text', text: STOPPED_HISTORY_SUFFIX}],
          });
        }
        const decision = await next();
        step.signal.throwIfAborted();
        // Only the official writer can place a missing user input after the
        // protected first system head. Reject/abort cannot publish this batch.
        return decision.kind === 'enter' && claimedHistory.length
          ? {...decision, messages: [...claimedHistory, ...decision.messages]} : decision;
      });
      return undefined;
    });
  });
}
