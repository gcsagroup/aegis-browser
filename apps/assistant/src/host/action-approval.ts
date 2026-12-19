import type {Context} from '@deepseek-ai/cordis';
import type {ToolExecution} from '@deepseek-ai/dsh-tools';
import type {} from '@deepseek-ai/dsh-user-approval';
import type {ActionApprovalDecision} from '../browser/action-permission.ts';
import type {BrowserContextPreparation} from './browser-context.ts';
import {DownloadNotApproved} from '../browser/native-channel.ts';

/** Publish the same pre-dispatch fact to DSH and transcript replay. A transport
 * error after sending is deliberately not converted into a refusal. */
export async function downloadResult(result: Promise<unknown>): Promise<string> {
  try {
    return JSON.stringify(await result);
  } catch (error) {
    if (!(error instanceof DownloadNotApproved)) throw error;
    return JSON.stringify({status: 'not-dispatched', approvalOutcome: error.approvalOutcome});
  }
}

/** Bind the panel answer and the DSH audit event to the same tool call. */
export async function requestAuditedApproval(ctx: Context, exec: ToolExecution, toolName: string,
  reason: string, preparing: AbortSignal, answer: () => Promise<ActionApprovalDecision>,
  requireChoice: boolean): Promise<ActionApprovalDecision> {
  const {agent} = exec;
  if (!agent) return {outcome: 'unavailable'};
  const cancelled = () => preparing.aborted;
  if (cancelled()) return {outcome: 'cancelled'};
  let choice: ActionApprovalDecision | undefined;
  const remove = ctx.on('approval/request', async (req, next) => {
    if (req.agent !== agent || req.toolName !== toolName || req.callId !== exec.callId) return next();
    choice = await answer();
    if (cancelled()) return 'cancelled';
    return choice.outcome;
  }, { prepend: true });
  try {
    const outcome = await ctx.approval.request({ agent, toolName, callId: exec.callId, signal: preparing, reason });
    if (cancelled()) return { outcome: 'cancelled' };
    if (outcome !== 'allowed-once') return { outcome };
    if (requireChoice && choice?.outcome !== 'allowed-once') return { outcome: 'unavailable' };
    return { outcome, ...choice?.outcome === 'allowed-once' && choice.grantScope ? { grantScope: choice.grantScope } : {} };
  } catch (error) {
    if (!exec.signal.aborted && cancelled()) return { outcome: 'cancelled' };
    throw error;
  }
  finally { remove(); }
}

export function downloadConfirmation(ctx: Context, exec: ToolExecution): NonNullable<BrowserContextPreparation['confirmDownload']> {
  return (signal, answer) => requestAuditedApproval(ctx, exec, exec.name, 'browser.download', signal, answer, true);
}
