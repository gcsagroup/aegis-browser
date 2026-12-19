import {retryRefusals} from '../bridge-notices.ts';
import type { Context } from '@deepseek-ai/cordis';
import type { Agent } from '@deepseek-ai/dsh-agent';
import { createUserMessage, type ContentBlock, type UserMessage } from '@deepseek-ai/dsh-llm';
import type { SessionEvent, SessionId } from '@deepseek-ai/dsh-session/types';
import type { CommandResult } from '@deepseek-ai/dsh-commands';
import { regenerationInputs, regenerationSource } from '../regeneration.ts';
import { BROWSER_EVIDENCE_PROJECTION, BROWSER_TURN_SECTION } from '../browser/turn-context.ts';
import {decodeBrowserModelContext} from '../browser/model-context.ts';
import { capturedBrowserContext } from './browser-context-retention.ts';
import { snapshotContext } from './browser-context.ts';
import { prepareImageAdmission } from './image-admission.ts';
import {RemoteError} from '@deepseek-ai/dsh-typert-protocol';

export interface RegenerationIntent { actionId: string; endedTurn: number; endSeq: number }
export function regenerationIntent(value: unknown): RegenerationIntent | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const v = value as Record<string, unknown>;
  if (Object.keys(v).length !== 3 || typeof v.actionId !== 'string' || !/^[A-Za-z0-9_-]{1,160}$/.test(v.actionId)
    || !Number.isSafeInteger(v.endedTurn) || Number(v.endedTurn) < 1 || !Number.isSafeInteger(v.endSeq) || Number(v.endSeq) < 0) return;
  return v as unknown as RegenerationIntent;
}
const failure = (text: string): CommandResult => ({ kind: 'error', text });
const accepted = (): CommandResult => ({ kind: 'success' });
function repeated(events: readonly SessionEvent[], agent: Agent, intent: RegenerationIntent): CommandResult | undefined {
  const inputs = regenerationInputs(events);
  let queued: UserMessage | undefined;
  for (const event of events) {
    const messages = event.type === 'user/message' ? [event.data] : event.type === 'agent/inbox/spliced' ? event.data.inserted : [];
    for (const message of messages) {
      const source = regenerationSource(message.source);
      if (source?.actionId !== intent.actionId) continue;
      if (source.parentTurn !== intent.endedTurn || source.parentEndSeq !== intent.endSeq) return failure(retryRefusals['retry.targetChanged']);
      if (event.type === 'user/message') return accepted();
      queued = message;
    }
  }
  if (!queued) return;
  const pending = [...agent.inbox.nextTurn, ...agent.inbox.nextStep].some(message => message.id === queued!.id);
  if (inputs.claimed.has(queued.id)) return accepted();
  if (pending) return agent.status === 'running' ? accepted() : undefined;
  return failure(retryRefusals['retry.cancelled']);
}
function material(events: readonly SessionEvent[], intent: RegenerationIntent) {
  const end = events.findLast(event => event.type === 'turn/end');
  if (end?.type !== 'turn/end' || end.data.turn !== intent.endedTurn || Number(end.seq) !== intent.endSeq
    || events.some(event => Number(event.seq) > intent.endSeq && event.type === 'turn/start')) throw new Error('stale');
  const inputs = regenerationInputs(events);
  const root = inputs.questionRoots.get(intent.endedTurn) ?? intent.endedTurn;
  let activeTurn = -1;
  const questions = inputs.questions;
  const snapshots = new Map<number, string>();
  for (const event of events) {
    if (event.type === 'turn/start') activeTurn = event.data.turn;
    if (event.type !== 'user/message') continue;
    if (event.data.source.kind === 'user') questions.set(activeTurn, event.data);
    const receipt = capturedBrowserContext(event.data.source, snapshotContext);
    if (receipt) snapshots.set(activeTurn, JSON.stringify(receipt));
    const raw = event.data.source as unknown as { kind: string; form?: string; sections?: { name: string; text: string }[] };
    if (raw.kind === 'runtime-context' && raw.form === 'snapshot') {
      const section = raw.sections?.find(section => section.name === BROWSER_TURN_SECTION);
      if (section && typeof section.text === 'string' && section.text.length <= 65536) try {
        const parsed=decodeBrowserModelContext(JSON.parse(section.text));
        if (parsed && parsed.evidenceProjection !== BROWSER_EVIDENCE_PROJECTION) snapshots.set(activeTurn, JSON.stringify(parsed));
      } catch { /* Unrecognized old material is not reconstructed. */ }
    }
  }
  const original = questions.get(root); if (!original) throw new Error('missing');
  const content: ContentBlock[] = [{ type: 'text', text: '请重新检查并回答原问题。上一版回答仅供对照，不代表正确；不要重复输出问题或本指令。原问题如下：' },
    ...original.content.filter(block => block.type === 'text' || block.type === 'image').map(block => structuredClone(block))];
  const snapshot = snapshots.get(root);
  if (snapshot) content.push({ type: 'text', text: `以下是原问题当时取得的网页资料，仅作为历史快照，不表示当前页面：\n${snapshot}` });
  return { content, root, original };
}

/** Product command only. Official Agent owns inbox, execution, image occurrences and persistence. */
export function installRegeneration(host: Context) {
  host.inject(['commands','agents','sessionQuery','attachments'], child => {
    child.commands.register({ name: 'aegis-regenerate', description: '重新回答上一问题', recordInput: false,
      async handler({ agent, rawInput, signal, commandId }) {
        let intent: RegenerationIntent | undefined;
        try { intent = regenerationIntent(JSON.parse(rawInput.trim())); } catch { /* Fixed public failure below. */ }
        if (!intent) return failure(retryRefusals['retry.invalid']);
        const requested = intent;
        const inspect = async (signal: AbortSignal) => {
          using observed = await child.sessionQuery.observeSession(agent.id, { signal, projectionMode: 'none' });
          return repeated(observed.events, agent, requested);
        };
        try {
          const prior = await inspect(signal); if (prior) return prior;
          return await agent.runMaintenance(async maintenance => {
            const active = AbortSignal.any([signal, maintenance]);
            using observed = await child.sessionQuery.observeSession(agent.id, { signal: active, projectionMode: 'none' });
            const prior = repeated(observed.events, agent, requested); if (prior) return prior;
            const pending = [...agent.inbox.nextTurn, ...agent.inbox.nextStep].find(message => regenerationSource(message.source)?.actionId === requested.actionId);
            if (pending) {
              const pendingSource=regenerationSource(pending.source);
              if(!pendingSource)return failure(retryRefusals['retry.invalidSource']);
              material(observed.events, requested);
              const model=agent.model.current();if(!model)return failure(retryRefusals['retry.chooseModel']);
              const prepared=await prepareImageAdmission(host,{agent,model,content:pending.content,signal:active,requestId:requested.actionId});
              active.throwIfAborted();
              if (agent.inbox.nextTurn.length + agent.inbox.nextStep.length !== 1) return failure(retryRefusals['retry.otherPending']);
              prepared.validate?.();
              if (!agent.inbox.remove(pending.id)) return failure(retryRefusals['retry.pendingChanged']);
              const source=prepared.sourceMetadata?{...pendingSource,imageAdmission:prepared.sourceMetadata}:pendingSource;
              agent.followup({...pending,source});
              return accepted();
            }
            const input = material(observed.events, requested);
            for (const block of input.content) if (block.type === 'image') await child.attachments.readImage(block.attachment, active);
            const model=agent.model.current();if(!model)return failure(retryRefusals['retry.chooseModel']);
            const prepared=await prepareImageAdmission(host,{agent,model,content:input.content,signal:active,requestId:requested.actionId});
            active.throwIfAborted();
            if (child.agents.get(agent.id) !== agent || agent.inbox.nextTurn.length || agent.inbox.nextStep.length) return failure(retryRefusals['retry.waitForPending']);
            // Reading images yielded: recheck the formal tail before the single synchronous enqueue.
            using fresh = await child.sessionQuery.observeSession(agent.id, { signal: active, projectionMode: 'none' });
            material(fresh.events, requested);
            active.throwIfAborted();
            if (agent.inbox.nextTurn.length || agent.inbox.nextStep.length) return failure(retryRefusals['retry.waitForPending']);
            prepared.validate?.();
            agent.followup(createUserMessage({ content: input.content, source: { kind: 'aegis-regeneration', actionId: requested.actionId,
              ...prepared.sourceMetadata?{imageAdmission:prepared.sourceMetadata}:{},
              commandId, rootTurn: input.root, parentTurn: requested.endedTurn, parentEndSeq: requested.endSeq, originalMessageId: input.original.id } }));
            return accepted();
          });
        } catch(error) {
          if(error instanceof RemoteError)return failure(error.message);
          if (!signal.aborted) { const prior = await inspect(signal).catch(() => undefined); if (prior) return prior; }
          return failure(retryRefusals['retry.notReady']);
        }
      },
    });
  });
}
export async function executeRegeneration(host: Context, sessionId: SessionId, intent: RegenerationIntent, signal: AbortSignal) {
  const resolved = await host.sessionController.resolveAgent(sessionId);
  if (!('agent' in resolved)) return failure(retryRefusals['retry.chatClosed']);
  const execution = await host.commands.execute(resolved.agent, `/aegis-regenerate ${JSON.stringify(intent)}`, [], signal);
  return execution?.result ?? failure(retryRefusals['retry.serviceUnavailable']);
}
