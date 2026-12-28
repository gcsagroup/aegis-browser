import type { Agent } from '@deepseek-ai/dsh-agent';
import type { UserMessage } from '@deepseek-ai/dsh-llm';

/** Read the official admission facts; this owns no queue, retry or accepted-ID cache.
 * Reusing an accepted RID acknowledges its original input, including after Stop
 * or explicit queue removal. Changing its content/mode requires a fresh RID (or
 * the official queue mutation API); an acknowledgement never resumes that work.
 */
export function hasAcceptedPrompt(agent: Agent, requestId: string): boolean {
  const matches = (message: UserMessage) => message.source.kind === 'user'
    && 'rpcId' in message.source && message.source.rpcId === requestId;
  // Keep the SDK's existing semantics for inherited pending/logged input.
  if (agent.inbox.nextTurn.some(matches) || agent.inbox.nextStep.some(matches)) return true;
  for (const event of agent.session.snapshotEvents()) {
    if (event.type === 'user/message' && matches(event.data)) return true;
    // Claim removes pending input before user/message is appended. Its original
    // committed insertion remains authoritative, including after cold restore.
    // A fork's inherited, already-claimed parent insertion is not a child admission.
    if (event.type === 'agent/inbox/spliced' && agent.session.isOwnSeq(event.seq)
      && event.data.inserted.some(matches)) return true;
  }
  return false;
}
