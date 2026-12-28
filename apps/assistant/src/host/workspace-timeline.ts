import {channel} from 'node:diagnostics_channel';
import {NativeChannelError} from '../browser/native-channel.ts';
import type {WorkspaceActionResult, WorkspaceQuery, WorkspaceResult} from '../browser/workspace.ts';

const events = channel('aegis.workspace.timeline');
const codes = new Set(['observation-guard-rejected', 'control-changed', 'workspace-human-controlled', 'request-ended', 'requires-user',
  'scope-mismatch', 'stale-document', 'observation-required', 'invalid-target', 'timeout', 'unavailable',
  'canceled', 'service-lost', 'protocol-error', 'page-loading', 'kNewTabDeniedByScope', 'kInvalidDomNodeId',
  'kTargetNodeInteractionPointObscured', 'kObservedTargetElementChanged']);
const code = (value?: string) => value && codes.has(value) ? value : value ? 'other' : undefined;
let serial = 0;

// Passive test subscriber only. Opaque per-process labels link receipts to later reads without logging native IDs.
const labels = new Map<string,number>();
let sequence = 0;
function label(value?: string) {
  if (!value) return;
  if (labels.size >= 2048) labels.clear();
  if (!labels.has(value)) labels.set(value, ++sequence);
  return labels.get(value);
}

export function workspaceTimeline(requestId: string, epoch: string | undefined, query: WorkspaceQuery) {
  if (!events.hasSubscribers) return;
  const id = ++serial, start = performance.now();
  const common = {id, request:label(requestId), epoch:label(epoch),
    operation:query.operation==='action'?query.query.operation:query.operation};
  function emit(stage:string, facts:Record<string,unknown>) {
    events.publish({...common, stage, time:Date.now(), elapsedMs:Math.round(performance.now()-start), ...facts});
  }
  emit('start', {target:'targetId' in query ? label(query.targetId) : undefined});
  return {
    receipt(result:WorkspaceResult) {
      if ('navigation' in result) {
        emit('receipt', {dispatch:result.dispatch, navigation:result.navigation.status,
        presentation:result.presentation.status, target:label(result.targetId), child:label(result.createdTabId)});
        return;
      }
      if (result.operation !== 'action') {
        emit('receipt', {target:result.operation==='read'?label(result.sourceId):undefined});
        return;
      }
      if (!('action' in result)) {
        emit('receipt', {dispatch:result.dispatch, code:code(result.failureCode)});
        return;
      }
      const action=result.action;
      emit('receipt', {status:action.status, code:code(action.failureCode), child:label(action.createdTabId),
        document:label(result.documentId), currentDocument:label(result.page?.documentId??undefined), inputStopped:action.inputStopped});
    },
    recovery(value:{nextObservation?:WorkspaceActionResult; observationError?:{code:string}}) {
      emit('follow-up', {observed:!!value.nextObservation, target:label(value.nextObservation?.targetId),
        document:label(value.nextObservation?.documentId), code:code(value.observationError?.code)});
    },
    error(error:unknown, aborted:boolean) {
      emit('error', {aborted, code:error instanceof NativeChannelError?code(error.code):'other',
        delivery:error instanceof NativeChannelError?error.delivery:undefined});
    },
  };
}
