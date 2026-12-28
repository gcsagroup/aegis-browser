import {setTimeout as delay} from 'node:timers/promises';
import type {BrowserContextPreparation, BrowserContextProvider} from './browser-context.ts';
import type {WorkspaceControl} from '../browser/workspace.ts';
import {BROWSER_ACTION_TOOLS} from '../browser/actions.ts';

/** Sample availability without parking model generation or independent tools. */
export async function sampleWorkspaceControl(provider: BrowserContextProvider | undefined,
  request: BrowserContextPreparation): Promise<WorkspaceControl | undefined> {
  if (!provider?.workspaceControl || !provider.workspaceAvailable?.(request.sessionId, request.requestId)) return;
  request.signal.throwIfAborted();
  const state=await provider.workspaceControl(request);
  request.signal.throwIfAborted();
  return state;
}

/** Registered webpage effects only. Native still validates the full operation. */
export function requiresWorkspaceControl(name:string,args:unknown):boolean {
  if(BROWSER_ACTION_TOOLS.has(name)||name==='browser_workspace_action'||name==='browser_workspace_observe'||name==='browser_workspace_hover'||name==='browser_close_tabs'||name==='browser_workspace_close'||name==='browser_download')return true;
  const operation=args&&typeof args==='object'&&'operation'in args?args.operation:undefined;
  if(name==='browser_workspace')return operation!=='list';
  if(name==='browser_workspace_download')return operation!=='download_status';
  return false;
}

/** Only an in-flight takeover waits for Native's stop acknowledgement. A stable
 * human owner is a result the official loop must see, not an implicit pause. */
export async function awaitWorkspaceControl(provider: BrowserContextProvider | undefined,
  request: BrowserContextPreparation): Promise<WorkspaceControl | undefined> {
  if (!provider?.workspaceControl || !provider.workspaceAvailable?.(request.sessionId, request.requestId)) return;
  for (;;) {
    request.signal.throwIfAborted();
    const state = await sampleWorkspaceControl(provider,request);
    request.signal.throwIfAborted();
    if (!state || state.phase !== 'taking') return state;
    await delay(150, undefined, {signal: request.signal});
  }
}

/** Conditional retirement closes the read/takeover/End race. Native remains
 * the sole control owner. Recheck the caller's continuation condition on every
 * CAS retry, so a racing Done cannot be consumed by a newer retirement sample.
 * false means the caller retained this task for an official next step. */
export async function retireWorkspaceControl(provider: BrowserContextProvider | undefined,
  request: BrowserContextPreparation, continueWith?: (state: WorkspaceControl) => boolean): Promise<boolean> {
  for (;;) {
    const state = await sampleWorkspaceControl(provider, request);
    if (!state || !provider?.releaseWorkspaceControl) return true;
    if (continueWith?.(state)) return false;
    if (await provider.releaseWorkspaceControl(request, state.epoch)) return true;
    // Taking or a changed epoch remains Native-owned. Do not spin while its
    // exact stop acknowledgement is pending, and keep official cancellation.
    await delay(150,undefined,{signal:request.signal});
  }
}
