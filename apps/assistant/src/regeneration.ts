export interface RegenerationSource {
  kind: 'aegis-regeneration'; actionId: string; commandId: string;
  rootTurn: number; parentTurn: number; parentEndSeq: number; originalMessageId: string;
}
declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap { 'aegis-regeneration': RegenerationSource }
}
export function regenerationSource(value: unknown): RegenerationSource | undefined {
  if (!value || typeof value !== 'object') return;
  const row = value as Record<string, unknown>;
  const number = (v: unknown) => Number.isSafeInteger(v) && Number(v) >= 0;
  const id = (v: unknown) => typeof v === 'string' && /^[A-Za-z0-9_-]{1,160}$/.test(v);
  if (row.kind !== 'aegis-regeneration' || !number(row.rootTurn) || !number(row.parentTurn) || !number(row.parentEndSeq)
    || !id(row.actionId) || !id(row.commandId) || !id(row.originalMessageId)) return;
  return row as unknown as RegenerationSource;
}
import type { SessionEvent } from '@deepseek-ai/dsh-session/types';
import type { UserMessage } from '@deepseek-ai/dsh-llm';


/** Read official inbox splice/claim facts, including failures before user/message admission. */
export function regenerationInputs(events: readonly (SessionEvent | { type: 'assistant/live-chunk' })[]) {
  const queues = { 'next-turn': [] as UserMessage[], 'next-step': [] as UserMessage[] };
  const messages = new Map<string, UserMessage>(), claimed = new Map<string, number>(), canceled = new Set<string>();
  const questions = new Map<number, UserMessage>(), regenerations = new Map<number, RegenerationSource>();
  // Current tail target is distinct from the archival command/version record.
  const questionRoots = new Map<number, number>();
  const claimEvents = new Map<number, UserMessage[]>();
  const latestClaim = new Map<string, number>();
  let turn: number | undefined;
  const claim = (message: UserMessage) => {
    if (turn === undefined) return;
    claimed.set(message.id, turn);
    const source = regenerationSource(message.source);
    if (source) regenerations.set(turn, source);
  };
  for (const event of events) {
    if (event.type === 'turn/start') turn = event.data.turn;
    if (event.type === 'agent/inbox/spliced') {
      const queue = queues[event.data.target];
      const removed = queue.splice(event.data.start, event.data.removedCount ?? 0, ...event.data.inserted);
      for (const message of event.data.inserted) messages.set(message.id, message);
      for (const message of removed) {
        if (event.data.outcome === 'canceled') canceled.add(message.id);
        else {
          claim(message);
          if (turn !== undefined) {
            latestClaim.set(message.id, Number(event.seq));
            const admitted = claimEvents.get(event.seq) ?? [];
            admitted.push(message); claimEvents.set(event.seq, admitted);
          }
        }
      }
      // Inbox.replace may cancel and insert the same id in one splice. The new
      // queued item is current; cancellation is not a permanent id tombstone.
      for (const message of event.data.inserted) canceled.delete(message.id);
    }
    if (event.type === 'user/message') { messages.set(event.data.id, event.data); claim(event.data); }
    if (event.type === 'turn/end') turn = undefined;
  }
  const pending = [...queues['next-turn'], ...queues['next-step']];
  const queuedIds = new Set(pending.map(message => message.id));
  for (const [seq, values] of claimEvents) {
    // A pre-step failure can return an item to the native Inbox with its original
    // id. Only the latest current claim is a delivered bubble; user/message
    // remains a separate durable history fact in the transcript consumer.
    claimEvents.set(seq, values.filter(message => latestClaim.get(message.id) === Number(seq)
      && !queuedIds.has(message.id) && !canceled.has(message.id)));
  }
  // Effective retry targets use the same current claims as the transcript.
  // A returned then canceled input was never admitted; durable user/message
  // remains authoritative even when a claim is absent from this event window.
  turn = undefined;
  for (const event of events) {
    if (event.type === 'turn/start') turn = event.data.turn;
    const effective = event.type === 'user/message' ? [event.data]
      : event.type === 'agent/inbox/spliced' ? claimEvents.get(event.seq) ?? [] : [];
    for (const message of effective) {
      if (turn === undefined) continue;
      if (message.source.kind === 'user') { questions.set(turn, message); questionRoots.set(turn, turn); }
      const source = regenerationSource(message.source);
      if (source) questionRoots.set(turn, source.rootTurn);
    }
    if (event.type === 'turn/end') turn = undefined;
  }
  return { messages, claimed, canceled, questions, regenerations, questionRoots, claimEvents, pending };
}
