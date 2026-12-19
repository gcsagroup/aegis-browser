import { isAppendSurfaceEvent, type Session, type SessionEvent, type SessionSeq } from '@deepseek-ai/dsh-session';
import type {} from '@deepseek-ai/dsh-compaction';
import { estimateMessage } from '@deepseek-ai/dsh-token-meter/estimate';
import { BROWSER_ACTION_TOOLS } from '../browser/actions.ts';

// Small observations cost less than rewriting the request prefix is worth.
const MIN_OBSERVATION_BYTES = 2048;
const object = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

function observationFrom(value: unknown, tool: string) {
  if (!object(value)) return;
  const nested = tool !== 'browser_observe';
  const snapshot = nested ? value.nextObservation : value;
  if (!object(snapshot) || snapshot.status !== 'observed' || snapshot.inputStopped !== true
    || typeof snapshot.ref !== 'string' || typeof snapshot.sourceId !== 'string' || typeof snapshot.documentId !== 'string'
    || typeof snapshot.url !== 'string' || !Array.isArray(snapshot.nodes) || !snapshot.view
    || snapshot.observationScope !== 'viewport-with-unknown-geometry-and-ancestors') return;
  const { ref, operationPermission, ...facts } = snapshot;
  const permission = nested && value.operationPermission !== undefined ? value.operationPermission : operationPermission;
  if (permission !== undefined && permission !== 'task' && permission !== 'session') return;
  if (nested && (value.inputStopped !== true || value.status !== 'applied' && value.status !== 'not-applied'
    || value.approvalOutcome !== undefined && value.approvalOutcome !== 'allowed-once'
    || value.submissionDispatch !== undefined && value.submissionDispatch !== 'attempted'
    || permission === undefined || operationPermission !== undefined && operationPermission !== permission
    || value.sourceId !== snapshot.sourceId || value.documentId !== snapshot.documentId || value.url !== snapshot.url)) return;
  // The outer display permission and the explicit observation describe the
  // same scope. Include it in equality, independent of its envelope position.
  const key = JSON.stringify([facts, permission]);
  return { value, nested, ref, sourceId: snapshot.sourceId, key, facts,
    ...operationPermission === undefined ? {} : { operationPermission } };
}

/** Keep equivalent browser observations once in the model surface. The
 * original tool replies remain in the journal. Native still owns live refs.
 */
export function retainDistinctBrowserObservations(session: Session, events: readonly SessionEvent[], turn: number, previousStep: number): void {
  const start = events.findLastIndex(event => event.type === 'turn/start' && event.data.turn === turn);
  if (start < 0) return;
  const current = events.slice(start + 1);
  const observationCalls = new Map<string, { readonly name: string; readonly step: number } | undefined>();
  let observedInPreviousStep = false;
  for (const event of current) {
    if (event.type !== 'tool/call' || event.data.turn !== turn) continue;
    if (event.data.step === previousStep) {
      // Another action or observation in the same batch can replace this ref.
      if (observedInPreviousStep || event.data.name !== 'browser_observe') return;
      observedInPreviousStep = true;
    }
    const id = event.data.callId;
    observationCalls.set(id, observationCalls.has(id) ? undefined : event.data);
  }
  if (!observedInPreviousStep) return;

  const surface = new Set(session.surface.nodes);
  const latest = new Map<string, { seq: SessionSeq; key: string; ref: string } | undefined>();
  for (const event of current.toReversed()) {
    if (event.type !== 'tool/result' || event.data.turn !== turn || !surface.has(event.seq) || !isAppendSurfaceEvent(event)) continue;
    const { message, step } = event.data;
    const call = observationCalls.get(message.toolCallId);
    if (call?.step !== step || !BROWSER_ACTION_TOOLS.has(call.name) || message.isError || message.content.length !== 1) continue;
    const [block] = message.content;
    if (block?.type !== 'text') continue;
    let observation;
    try { observation = observationFrom(JSON.parse(block.text), call.name); } catch { continue; }
    if (!observation) continue;

    const { sourceId, key, ref } = observation;
    const large = Buffer.byteLength(block.text) >= MIN_OBSERVATION_BYTES;
    if (!latest.has(sourceId)) {
      latest.set(sourceId, large && step === previousStep && !observation.nested ? { seq: event.seq, key, ref } : undefined);
      continue;
    }
    const newer = latest.get(sourceId);
    if (!large || !newer || key !== newer.key || ref === newer.ref) continue;
    const { nodes: _nodes, newTabLinks: _links, ...context } = observation.facts;
    const history = { ...context, ...(observation.operationPermission === undefined ? {} : { operationPermission: observation.operationPermission }),
      status: 'historical-duplicate',
      note: '此历史观察已由同一来源较新的完整观察取代。核对节点和执行动作都使用那份较新观察及其 ref。' };
    const content = [{ type: 'text' as const,
      text: JSON.stringify(observation.nested ? { ...observation.value, nextObservation: history } : history) }];
    // The paired DSH prune event accounts for the replaced surface node.
    const range = { start: event.seq, end: event.seq };
    session.append('compaction/prune', { shadowedRange: range, shadowedSeqs: [event.seq],
      shadowedTokenCount: estimateMessage(message) });
    session.append('tool/result', { ...event.data, message: { ...message, content } },
      { surfaceOp: { op: 'replace', startSeq: event.seq, endSeq: event.seq }, sourceEventSeqs: [event.seq, newer.seq] });
  }
}

// Expired hit boxes and anonymous layout nodes are not page evidence. Keep
// ordered text, links, field values, control state and the complete receipt.
export function archiveWorkspaceLayout(text: string, error: boolean): string | undefined {
  const offset = error ? text.indexOf('\n') + 1 : 0;
  let result: unknown;
  try { result = JSON.parse(text.slice(offset)); } catch { return; }
  if (!object(result)) return;
  const observation = result.nextObservation ?? result;
  if (!object(observation) || !object(observation.action)) return;
  const action = observation.action;
  if (action.status !== 'observed' || action.inputStopped !== true || !Array.isArray(action.nodes)
    || typeof action.ref !== 'string' || action.sourceId !== observation.targetId
    || action.documentId !== observation.documentId || action.historicalNodes !== undefined) return;
  const historicalNodes = [];
  for (const node of action.nodes) {
    if (!object(node)) return;
    const { visible_click_bounds_apc, drag_endpoint_candidate, click_target_node_id,
      node_id, in_viewport, kind, is_disabled, ...facts } = node;
    if (Object.keys(facts).length || is_disabled) historicalNodes.push({node_id,kind,is_disabled,...facts});
  }
  delete action.nodes;
  delete action.ref;
  action.historicalNodes = historicalNodes;
  const archived = text.slice(0, offset) + JSON.stringify(result);
  return archived.length < text.length ? archived : undefined;
}

const workspaceObservations = new Set(['browser_workspace_action','browser_workspace_observe','browser_workspace_hover']);
export function archiveWorkspaceHistory(session: Session, events: readonly SessionEvent[], turn: number) {
  const calls = new Map<string, string>();
  const surface = new Set(session.surface.nodes);
  for (const event of events) {
    if (event.type === 'tool/call') calls.set(event.data.callId, event.data.name);
    if (event.type !== 'tool/result' || event.data.turn >= turn - 1 || !surface.has(event.seq)
      || !isAppendSurfaceEvent(event)) continue;
    const {message} = event.data;
    const [block] = message.content;
    if (!workspaceObservations.has(calls.get(message.toolCallId) ?? '') || message.content.length !== 1
      || block?.type !== 'text' || block.text.length < MIN_OBSERVATION_BYTES) continue;
    const text = archiveWorkspaceLayout(block.text, !!message.isError);
    if (!text) continue;
    const range = { start: event.seq, end: event.seq };
    session.append('compaction/prune', { shadowedRange: range, shadowedSeqs: [event.seq],
      shadowedTokenCount: estimateMessage(message) });
    session.append('tool/result', { ...event.data, message: { ...message, content: [{...block, text}] } },
      { surfaceOp: { op: 'replace', startSeq: event.seq, endSeq: event.seq }, sourceEventSeqs: [event.seq] });
  }
}
