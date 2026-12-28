import { isReplacementSurfaceEvent, type SessionEvent, type SessionSeq } from '@deepseek-ai/dsh-session';
import { foldSurface } from '@deepseek-ai/dsh-session-store';
import { currentSessionMessageProjections } from '@deepseek-ai/dsh-session-format-catalog/message-projections';
import { isCompactCheckpointSource } from '@deepseek-ai/dsh-compaction/checkpoint';

/** Human history is independent of model retention. Expand only official
 * compaction checkpoints; a semantic replacement remains a replacement.
 * Read-only over one canonical cut, never another history store.
 */
export function conversationSequences(events: readonly SessionEvent[]): ReadonlySet<SessionSeq> {
  const folded = foldSurface(events, currentSessionMessageProjections);
  const replacements = new Map(folded.replacements.map(replacement => [replacement.seq, replacement]));
  const visible = new Set<SessionSeq>(), visited = new Set<SessionSeq>(), pending = [...folded.nodes];
  while (pending.length) {
    const seq = pending.pop()!; if (visited.has(seq)) continue; visited.add(seq);
    const event = events[Number(seq)]!;
    if (event.type === 'user/message' && isCompactCheckpointSource(event.data.source) && isReplacementSurfaceEvent(event)) {
      const replacement = replacements.get(seq), summary = events[Number(seq) - 1];
      if (!replacement || summary?.type !== 'compaction/summary' || summary.data.compactionId !== event.data.source.compactionId
        || summary.data.shadowedRange.start !== replacement.start || summary.data.shadowedRange.end !== replacement.end
        || JSON.stringify(summary.data.shadowedSeqs) !== JSON.stringify(replacement.shadowedSeqs)) {
        throw new Error('Invalid compaction checkpoint provenance');
      }
      pending.push(...replacement.shadowedSeqs);
    } else visible.add(seq);
  }
  return visible;
}
