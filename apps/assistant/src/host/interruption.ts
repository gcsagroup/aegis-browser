import type {Agent} from '@deepseek-ai/dsh-agent';
import {INTERJECTION_CANCELLED, INTERJECTION_REASON, INTERJECTION_STALE, INTERJECTION_UNCONFIRMED, type InterruptionTarget} from '../interruption.ts';

export class InterruptionError extends Error {}
/** Short prompt admission only. The official driver still owns abort/settlement.
 * rc.1 Agent.cancel(keepInbox)/whenIdle contract:
 * https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/core/agent/src/runtime-types.ts
 * Existing Inbox order is retained, not replaced with a product priority queue.
 */
export async function stopForInterruption(agent: Agent, target: InterruptionTarget, signal: AbortSignal): Promise<void> {
  const boundary = () => agent.session.snapshotEvents().findLast(e => e.type === 'turn/start' || e.type === 'turn/end');
  const current = boundary(), start = agent.session.snapshotEvents().findLast(e => e.type === 'turn/start');
  if (signal.aborted) throw new InterruptionError(INTERJECTION_CANCELLED);
  if (!start || start.data.turn !== target.turn || Number(start.seq) !== target.startSeq || !current || current.data.turn !== target.turn)
    throw new InterruptionError(INTERJECTION_STALE);
  // A naturally finished target needs no cancellation. An explicit Stop must
  // not be undone by a delayed interrupt request.
  if (current.type === 'turn/end') {
    if (current.data.reason.kind === 'aborted') throw new InterruptionError(INTERJECTION_STALE);
    return;
  }
  agent.cancel({kind: 'hook', reason: INTERJECTION_REASON}, {keepInbox: true});
  const wait = AbortSignal.any([signal, AbortSignal.timeout(5000)]);
  let abort!: () => void;
  try {
    await new Promise<void>((resolve, reject) => {
      abort = () => reject(new InterruptionError(signal.aborted ? INTERJECTION_CANCELLED : INTERJECTION_UNCONFIRMED));
      wait.addEventListener('abort', abort, {once: true});
      if (wait.aborted) abort(); else void agent.whenIdle().then(resolve, reject);
    });
  } finally {wait.removeEventListener('abort', abort);}
  const ended = boundary();
  if (signal.aborted) throw new InterruptionError(INTERJECTION_CANCELLED);
  if (agent.ctx.agents.get(agent.id) !== agent || agent.status !== 'idle' || ended?.type !== 'turn/end' || ended.data.turn !== target.turn)
    throw new InterruptionError(INTERJECTION_STALE);
}
