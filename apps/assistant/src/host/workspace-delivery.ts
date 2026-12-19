import {isDeepStrictEqual} from 'node:util';
import type {ToolExecution, ToolExecutionResult} from '@deepseek-ai/dsh-tools';
import type {ContentBlock} from '@deepseek-ai/dsh-llm';
import {workspaceArgumentFeedback} from './workspace-recovery-feedback.ts';
import {currentFieldReadback} from './workspace-open-evidence.ts';

type RecordValue = Record<string, unknown>;
const object = (v: unknown): v is RecordValue => !!v && typeof v === 'object' && !Array.isArray(v);

// Only the presentation copy of the page may lose attributes. The action,
// binding, observation and every remaining page attribute must be intact.
function compatible(original: unknown, delivered: unknown, nested = false): boolean {
  if (!object(original) || !object(delivered) || original.operation !== 'action' || delivered.operation !== 'action') return false;
  const {page, nextObservation, ...receipt} = original;
  const {page: shown, nextObservation: after, ...rest} = delivered;
  if (!isDeepStrictEqual(receipt, rest)) return false;
  if (shown !== undefined && (!object(page) || !object(shown) ||
      Object.entries(shown).some(([key, value]) => !Object.hasOwn(page, key) || !isDeepStrictEqual(Object.getOwnPropertyDescriptor(page, key)?.value, value)))) return false;
  return isDeepStrictEqual(nextObservation, after) || (!nested && compatible(nextObservation, after, true));
}

/** One execution, including its post-execute policy. Never put masked data
 * back into the model message, or retain a second verdict in display meta. */
export function workspaceDelivery() {
  const originals = new WeakMap<ToolExecution['token'], {body: string; requestId: string}>();
  function capture(exec: ToolExecution, requestId: string, value: unknown) {
    const body = JSON.stringify(value);
    originals.set(exec.token, {body, requestId});
    return body;
  }
  function finalizeContent(exec: Readonly<ToolExecution>, result: Readonly<ToolExecutionResult>): ContentBlock[] | undefined {
    const source = originals.get(exec.token);
    originals.delete(exec.token);
    if (result.isError) return workspaceArgumentFeedback(exec, result);
    const args = exec.arguments;
    if (!object(args) || (args.operation !== 'fill' && args.operation !== 'observe' && exec.name !== 'browser_workspace_observe')) return;
    const rejected = (): ContentBlock[] => [{type:'text', text:JSON.stringify({kind:'unverified-result',reason:'receipt-replaced'})}];
    const [part] = result.content;
    if (part?.type !== 'text' || result.content.length !== 1) return rejected();
    if (source?.body === part.text && args.operation !== 'fill') return;
    let value: unknown;
    try { value = JSON.parse(part.text); } catch { return; } // Non-receipt policy feedback.
    if (!object(value)) return;
    // Only this finalizer can publish the field verdict, even when a policy
    // replaces the receipt with a different JSON document.
    if (Object.hasOwn(value, 'fieldAtObservation')) return rejected();
    if (value.operation !== 'action') return;
    try {
      if (!source || (source.body !== part.text && !compatible(JSON.parse(source.body), value))) return rejected();
      if (args.operation !== 'fill' || !object(value.action) || value.action.status !== 'applied' || !value.action.inputStopped) return;
      const fieldAtObservation = !exec.agent ? 'unavailable' : currentFieldReadback(exec.agent.session, source.requestId, exec.callId, args, value);
      return [{type:'text', text:JSON.stringify({...value, fieldAtObservation})}];
    } catch { return rejected(); }
  }
  return {capture, finalizeContent};
}
