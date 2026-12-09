import type {Context} from '@deepseek-ai/cordis';
import type {Agent} from '@deepseek-ai/dsh-agent';
import type {CommandResult} from '@deepseek-ai/dsh-commands';
import {createUserMessage} from '@deepseek-ai/dsh-llm';
import type {SessionEvent, SessionId} from '@deepseek-ai/dsh-session/types';
import {continuationPrompt} from '../continuation.ts';
import {regenerationInputs} from '../regeneration.ts';
import {PENDING_CONTINUATION_CANCELLED, PENDING_CONTINUATION_STOPPED, pendingContinuationIntent, pendingContinuationSource, type PendingContinuationIntent} from '../pending-continuation.ts';

const failure = (text: string): CommandResult => ({kind: 'error', text});
const accepted = (): CommandResult => ({kind: 'success'});

/** The official own-session occurrence/claim is the retry receipt, never command/run alone. */
function repeated(events: readonly SessionEvent[], agent: Agent, intent: PendingContinuationIntent): CommandResult | undefined {
  let inserted: string | undefined;
  for (const event of events) {
    if (!agent.session.isOwnSeq(event.seq)) continue;
    const messages = event.type === 'user/message' ? [event.data] : event.type === 'agent/inbox/spliced' ? event.data.inserted : [];
    for (const message of messages) {
      const source = pendingContinuationSource(message.source);
      if (!source || source.actionId !== intent.actionId) continue;
      if (source.ownerSessionId !== agent.id || source.parentTurn !== intent.endedTurn || source.parentEndSeq !== intent.endSeq) {
        return failure('待处理消息的继续目标已变化，请重新操作。');
      }
      if (event.type === 'user/message') return accepted();
      inserted = message.id;
    }
  }
  if (!inserted) return;
  const inputs = regenerationInputs(events);
  if (inputs.claimed.has(inserted)) return accepted();
  if ([...agent.inbox.nextStep, ...agent.inbox.nextTurn].some(message => message.id === inserted)) {
    return agent.status === 'running' ? accepted() : undefined;
  }
  return failure(PENDING_CONTINUATION_CANCELLED);
}

function boundary(events: readonly SessionEvent[], intent: PendingContinuationIntent) {
  const end = events.findLast(event => event.type === 'turn/end');
  if (end?.type !== 'turn/end' || end.data.turn !== intent.endedTurn || Number(end.seq) !== intent.endSeq
    || end.data.reason.kind === 'completed' || events.some(event => Number(event.seq) > intent.endSeq && event.type === 'turn/start')) return;
  return end;
}

/** Wakes the existing official Inbox; it never moves, duplicates or re-admits its inputs. */
export function installPendingContinuation(host: Context): void {
  host.inject(['commands', 'agents', 'sessionQuery'], child => {
    child.commands.register({name: 'aegis-continue-pending', description: '继续处理待处理消息', recordInput: false,
      async handler({agent, rawInput, signal, commandId}) {
        let intent: PendingContinuationIntent | undefined;
        try { intent = pendingContinuationIntent(JSON.parse(rawInput.trim())); } catch { /* Fixed failure below. */ }
        if (!intent) return failure('继续请求无效。');
        const requested = intent;
        const inspect = async (active: AbortSignal) => {
          active.throwIfAborted();
          using observed = await child.sessionQuery.observeSession(agent.id, {signal: active, projectionMode: 'none'});
          active.throwIfAborted();
          return repeated(observed.events, agent, requested);
        };
        try {
          const prior = await inspect(signal); if (prior) return prior;
          return await agent.runMaintenance(async maintenance => {
            const active = AbortSignal.any([signal, maintenance]);
            using observed = await child.sessionQuery.observeSession(agent.id, {signal: active, projectionMode: 'none'});
            active.throwIfAborted();
            if (child.agents.get(agent.id) !== agent) return failure('对话已变化，请重新操作。');
            const prior = repeated(observed.events, agent, requested); if (prior) return prior;
            const end = boundary(observed.events, requested);
            if (!end) return failure('上一轮状态已变化，请重新操作。');
            // The full official Inbox is authoritative. No Client seed or copied queue is accepted.
            if (![...agent.inbox.nextStep, ...agent.inbox.nextTurn].some(message => message.source.kind === 'user')) {
              return failure('已没有待处理的消息。');
            }
            active.throwIfAborted();
            const parked = [...agent.inbox.nextStep, ...agent.inbox.nextTurn].find(message => {
              const source = pendingContinuationSource(message.source);
              return source?.ownerSessionId === agent.id && source.actionId === requested.actionId
                && source.parentTurn === requested.endedTurn && source.parentEndSeq === requested.endSeq;
            });
            if (parked) {
              const ownInsertion = observed.events.some(event => event.type === 'agent/inbox/spliced' && agent.session.isOwnSeq(event.seq)
                && event.data.inserted.some(message => message.id === parked.id && pendingContinuationSource(message.source)?.ownerSessionId === agent.id));
              if (!ownInsertion || !agent.inbox.remove(parked.id)) return failure('待处理消息的继续目标已变化，请重新操作。');
              active.throwIfAborted();
              // Re-arm only the existing control occurrence through the same
              // public Agent API used by regeneration. Original user input stays put.
              agent.steer(parked);
              return accepted();
            }
            const reason = end.data.reason;
            const cause = reason.kind === 'aborted' && reason.reason.kind === 'user' ? 'user-stop' : reason.kind === 'error' ? 'error' : 'ended';
            // Last checks and the one official enqueue are synchronous. A custom source
            // cannot replace the pending user RID used by browser-context preparation.
            agent.steer(createUserMessage({source: {kind: 'aegis-pending-continuation', ownerSessionId: agent.id,
              actionId: requested.actionId, commandId, parentTurn: requested.endedTurn, parentEndSeq: requested.endSeq},
              content: [{type: 'text', text: continuationPrompt('pending', cause)}]}));
            return accepted();
          });
        } catch {
          if (!signal.aborted) {const prior = await inspect(signal).catch(() => undefined); if (prior) return prior;}
          return failure(signal.aborted ? PENDING_CONTINUATION_STOPPED : '暂时无法继续，请确认上一轮已结束后重试。');
        }
      },
    });
  });
}

export async function executePendingContinuation(host: Context, sessionId: SessionId, intent: PendingContinuationIntent, signal: AbortSignal): Promise<CommandResult> {
  signal.throwIfAborted();
  const resolved = await host.sessionController.resolveAgent(sessionId);
  if (signal.aborted) return failure(PENDING_CONTINUATION_STOPPED);
  if (!('agent' in resolved)) return failure('对话尚未打开，请重试。');
  const execution = await host.commands.execute(resolved.agent, `/aegis-continue-pending ${JSON.stringify(intent)}`, [], signal);
  return execution?.result ?? failure('继续服务尚未就绪。');
}
