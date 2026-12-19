import type {FieldView,FieldStatus} from '../browser/workspace-field.ts';
import {uiText, uiLocale} from '../ui-locale.ts';
import type {TranscriptEvent} from './transcript.ts';
import {isDownloadRequest, shortLabel, toolProgressDetails, toolProgressCategory} from './task-progress.ts';
import {searchDisplay} from './search-results.ts';
import {pageReadingDisplay} from './page-reading.ts';
import {publicReadOutcome} from '../public-read.ts';
import {toolResultFiles} from '../files/references.ts';
import {BROWSER_ACTION_TOOLS, PLAYWRIGHT_WORKSPACE_TOOL_PREFIX} from '../browser/actions.ts';
import {readBrowserNavigationReceipt} from '../browser/navigation.ts';
import {readTaskTabReuseReceipt, toolApprovalMatchesCall, readFillVerification, readClickDocumentChange, readHistoryDocumentChange} from '../browser/action-feedback.ts';
import {readPublicImages} from '../images/public-images.ts';
import {parseBrowserDownloadReceipt,parseBrowserTabsCloseReceipt} from '../browser/tab-commands.ts';
import {workspaceInputPrevented,parseWorkspaceList,parseWorkspaceReceipt,parseWorkspacePage,parseWorkspaceAdoption,parseWorkspaceActionRefusal,validWorkspaceQuery,workspaceReadQuery} from '../browser/workspace.ts';
import {parseBrowserPageView} from '../browser/page-read.ts';
import {parseSourceDirectoryPage} from '../browser/source-directory.ts';
import {readWorkspaceScreenshotPresentation} from '../browser/workspace-screenshot.ts';
import {readWorkspaceOpenResult,isWorkspaceOpenMeta} from '../browser/workspace-open-result.ts';

export type ExecutionIcon = 'search' | 'page' | 'edit' | 'click' | 'check' | 'download' | 'settings' | 'close' | 'retry';
export type ExecutionState = 'running' | 'approval' | 'succeeded' | 'failed' | 'unknown' | 'stopped' | 'not-approved' | 'not-dispatched' | 'empty';
/** Safe display data only. Arguments, results, reasoning and execution never live here. */
export interface ExecutionRecord {fieldAtObservation?:FieldStatus; key: string; turn: number; step: number; icon?: ExecutionIcon; label: string; state: ExecutionState; text: string; category?: 'search' | 'read'; subject?: string; readOnly?: boolean; settled?: boolean; resolved?: boolean}
type ObjectValue = Record<string, unknown>;
export function workspaceResultTargets(content: readonly {type: string; text?: string; attachment?:unknown}[],meta?:unknown,open=false): string[] {
  if(open){const receipt=readWorkspaceOpenResult(content,meta);return receipt?.targetId?[receipt.targetId]:[];}
  if(isWorkspaceOpenMeta(meta))return [];
  const text = content.filter(block => block.type === 'text').map(block => block.text ?? '').join('');
  if (text.length > 120_000) return [];
  try {
    const value: unknown = JSON.parse(text), list = parseWorkspaceList(value);
    const screenshot=readWorkspaceScreenshotPresentation(value,content,meta);
    if(screenshot)return [screenshot.targetId];
    if (list) return list.pages.map(page => page.targetId);
    const adopted = parseWorkspaceAdoption(value);
    if (adopted) return [adopted.page.targetId];
    if (object(value) && value.operation === 'action') {
      const page = parseWorkspacePage(value.page);
      if (page && value.targetId === page.targetId && object(value.action) && value.action.sourceId === page.targetId
          && value.action.documentId === value.documentId) {
        const child = value.action.createdTabId, next = value.nextObservation;
        if (value.requestedOperation === 'click' && value.action.status === 'applied' && value.action.inputStopped === true
          && typeof child === 'string' && child !== page.targetId && object(next) && next.targetId === child
          && workspaceObservationProof({operation:'observe',target_id:child,target_stamp:next.targetStamp},next))
          return [child];
        return [page.targetId];
      }
    }
    if (value && typeof value === 'object' && 'operation' in value && value.operation === 'read'
      && 'sourceId' in value && typeof value.sourceId === 'string' && /^[A-Za-z0-9_-]{1,256}$/.test(value.sourceId)
      && 'documentId' in value && typeof value.documentId === 'string' && 'view' in value && value.view !== null && typeof value.view === 'object')
      return [value.sourceId];
    for (const operation of ['open', 'navigate', 'show'] as const) {
      const receipt = parseWorkspaceReceipt(value, operation);
      if (receipt?.targetId) return [receipt.targetId];
    }
  } catch { /* Only structured tool results supply card candidates. */ }
  return [];
}
const object = (value: unknown): value is ObjectValue => !!value && typeof value === 'object' && !Array.isArray(value);
function argumentObject(raw: unknown): ObjectValue | undefined {
  if (typeof raw !== 'string' || raw.length > 8192) return;
  try {const value: unknown = JSON.parse(raw); return object(value) ? value : undefined;} catch {return;}
}
/** Only the current flat Native schema and its one lines:string[] field can match.
 * The key stays inside TrackedCall; it is never projected, persisted or rendered. */
function canonicalCommand(name: string, args: ObjectValue | undefined, argumentRejected = false): string | undefined {
  if (name === 'browser_workspace_action' || name === 'browser_workspace_hover') {
    if (!args) return;
    const operation=name==='browser_workspace_hover'?'hover':args.operation;
    const fields=operation==='click'?['node_id','button']:operation==='fill'?['node_id','text']
      :operation==='scroll'?['direction','amount']:['node_id'];
    const allowed=['target_id','target_stamp','ref',...name==='browser_workspace_hover'?[]:['operation'],...fields];
    // Projection only, after the SDK proved rejection before dispatch. Keep
    // every required Native input; remove only fields that this operation
    // cannot accept. Never repair arguments used by execution or history.
    if(argumentRejected)args=Object.fromEntries(Object.entries(args).filter(([key])=>allowed.includes(key)));
    if (!(name==='browser_workspace_hover'?operation==='hover':['click','fill','scroll'].includes(String(operation)))
      ||Object.keys(args).some(key=>!allowed.includes(key))
      ||!validWorkspaceQuery({operation:'action',targetId:args.target_id,targetStamp:args.target_stamp,query:{operation,
        ...args.ref===undefined?{}:{ref:args.ref},...args.node_id===undefined?{}:{nodeId:args.node_id},
        ...args.text===undefined?{}:{text:args.text},...args.direction===undefined?{}:{direction:args.direction},
        ...args.amount===undefined?{}:{amount:args.amount},...args.button===undefined?{}:{button:args.button}}})) return;
    // A new observation can replace ref; it cannot replace the document,
    // field, button or requested value of this exact, undispatched input.
    const intent = Object.fromEntries(Object.entries(args).filter(([key]) => key !== 'ref'));
    const command = JSON.stringify(intent, Object.keys(intent).sort());
    return command.length <= 8192 ? command : undefined;
  }
  if (!args || typeof args.source_id !== 'string' || !args.source_id || args.source_id.length > 160) return;
  for (const [key, value] of Object.entries(args)) {
    if (value === null || typeof value === 'string' || typeof value === 'boolean' || typeof value === 'number' && Number.isFinite(value)) continue;
    if (name === 'browser_action' && key === 'lines' && Array.isArray(value) && value.every(line => typeof line === 'string')) continue;
    return;
  }
  const command = JSON.stringify(args, Object.keys(args).sort());
  return command.length <= 8192 ? command : undefined;
}
function resultValue(event: Extract<TranscriptEvent, {type: 'tool/result'}>): unknown {
  let text = '';
  const blocks = event.data.message.content ?? [];
  if (blocks.length > 64) return;
  for (const block of blocks) if (block.type === 'text') {
    if (typeof block.text !== 'string' || block.text.length > 120_000 - text.length) return;
    text += block.text;
  }
  if (!text) return;
  try {return JSON.parse(text) as unknown;} catch {return;}
}
function resultObject(event: Extract<TranscriptEvent, {type: 'tool/result'}>): ObjectValue | undefined {
  const value = resultValue(event);
  return object(value) ? value : undefined;
}
/** The narrower fact used to repair an expired observation, never input success. */
function workspaceObservationProof(args:ObjectValue,value:ObjectValue|undefined):{documentId:string;ref:string}|undefined {
  if (!value || args.operation!=='observe' || value.operation!=='action' || !object(value.action)) return;
  const page=parseWorkspacePage(value.page),action=value.action;
  if (!page || page.targetId!==args.target_id || page.targetStamp!==args.target_stamp
    || value.targetId!==page.targetId || value.targetStamp!==page.targetStamp
    || typeof value.documentId!=='string' || value.documentId!==page.documentId
    || action.sourceId!==page.targetId || action.documentId!==page.documentId || action.url!==page.url
    || action.status!=='observed' || action.inputStopped!==true || !Array.isArray(action.nodes)
    || typeof action.ref!=='string' || !action.ref || action.ref.length>256
    || typeof value.actorGeneration!=='string' || !value.actorGeneration) return;
  return {documentId:value.documentId,ref:action.ref};
}
// A rejected action can still carry an independently observed page. This
// only chooses a card. Native re-lists and validates the target before capture.
export function returnedWorkspaceTargets(event:Extract<TranscriptEvent,{type:'tool/result'}>,rawArgs:string):string[]{
  const {message,error}=event.data;
  if(!message.isError||error?.code!=='control-changed'||error.name!=='WorkspaceControlDenied')return [];
  const args=argumentObject(rawArgs);
  const blocks=message.content;
  if(!args||typeof args.target_id!=='string'||blocks?.length!==1||blocks[0]?.type!=='text')return [];
  const text=blocks[0].text;
  if(typeof text!=='string'||text.length>120000)return [];
  try{
    const result:unknown=JSON.parse(text.replace(/^Error: /,''));
    if(!object(result)||result.dispatch!=='not-dispatched'||result.control!=='returned'||result.phase!=='assistant'
      ||!object(result.nextObservation))return [];
    const next=result.nextObservation;
    return workspaceObservationProof({operation:'observe',target_id:args.target_id,target_stamp:next.targetStamp},next)
      ?[args.target_id]:[];
  }catch{return [];}
}
interface Descriptor {icon: ExecutionIcon; label: string; pending: string; done: string; readOnly: boolean; native: boolean; category?: 'search' | 'read'; subject?: string}
/** Host feedback is separate from the unchanged, strict Native receipt. These
 * display-only fields cannot remove an action/effect or manufacture dispatch. */
function workspacePreflightReceipt(value:unknown,operation:unknown){
  if(!object(value))return;
  const {requestedOperation,feedback,nextObservation,observationError,...native}=value;
  if(requestedOperation!==undefined&&requestedOperation!==operation
    ||feedback!==undefined&&(typeof feedback!=='string'||feedback.length>2048)
    ||nextObservation!==undefined&&!object(nextObservation)
    ||observationError!==undefined&&(!object(observationError)||typeof observationError.code!=='string'))return;
  return parseWorkspaceActionRefusal(native);
}
interface TrackedCall {record: ExecutionRecord; callId: string; name: string; args: ObjectValue; command?: string; inputEpoch: number; callSeq: number; resultSeq?: number; descriptor: Descriptor; result: boolean; approval?: string; observedDocument?: string; observationPreflight?: boolean; argumentPreflight?: boolean}
/** Logical open address only, never a guess at missing or rejected targets. */
function workspaceOpenAddress(args: ObjectValue): string|undefined {
  if (args.operation !== 'open' || !validWorkspaceQuery({operation:'open',url:args.url})) return;
  try {return new URL(args.url as string).href;} catch {return;}
}
const observationKey=(target:unknown,stamp:unknown,ref:unknown):string|undefined=>
  typeof target==='string'&&typeof stamp==='string'&&typeof ref==='string'?JSON.stringify([target,stamp,ref]):undefined;
/** Fixed glyphs follow tool identity, never labels, page text or result payloads. */
function toolIcon(tool: string, args: ObjectValue): ExecutionIcon {
  if (tool === 'browser_action' || tool === 'browser_workspace_action') return args.operation === 'fill' ? 'edit' : args.operation === 'click' ? 'click' : 'page';
  const glyphs = {web_search: 'search', firecrawl_search: 'search', find_images: 'search',
    read_page: 'page', find_in_page: 'page', list_page_sources: 'page', read_document: 'page', read_image: 'page', research_documents: 'page',
    browser_observe: 'page', browser_screenshot: 'page', browser_workspace_screenshot:'page', browser_snapshot: 'page', browser_read_elements: 'page', browser_find: 'search', browser_read_pdf: 'page',
    browser_workspace: 'page', browser_workspace_hover: 'page', browser_open_tab: 'page', browser_navigate: 'page', browser_close_tab: 'close', browser_reload_tab: 'retry',
    browser_navigate_back: 'page', browser_traverse_history: 'page', browser_activate_tab: 'page', browser_switch_tab: 'page', browser_tabs: 'page',
    browser_click: 'click', browser_drag_and_drop: 'click', browser_press_enter: 'click', browser_type: 'edit', browser_select_option: 'edit', browser_set_checked: 'check',
    browser_save_link: 'download', create_file: 'download', browser_download:'download',browser_download_status:'download',browser_workspace_download:'download',browser_close_tabs:'close',
    'mcp__firecrawl-public__firecrawl_scrape': 'page', 'mcp__firecrawl-public__firecrawl_map': 'search', 'mcp__firecrawl-public__firecrawl_search': 'search',
  } satisfies Record<string, ExecutionIcon>;
  return Object.hasOwn(glyphs, tool) ? glyphs[tool as keyof typeof glyphs] : 'settings';
}
function describe(name: string, args: ObjectValue): Descriptor {
  const workspace = name.startsWith(PLAYWRIGHT_WORKSPACE_TOOL_PREFIX);
  const tool = workspace ? name.slice(PLAYWRIGHT_WORKSPACE_TOOL_PREFIX.length) : name;
  const host = toolProgressDetails(JSON.stringify({url: args.url})).hostname;
  const category = toolProgressCategory(name);
  const subject = category === 'search' && typeof args.query === 'string' ? shortLabel(args.query, 80) || undefined : category === 'read' ? host : undefined;
  const page = host ? uiText('action.targetPage', {'0': host}) : uiText('sources.page');
  let action = uiText('action.run'), done: string | undefined, readOnly = false;
  switch (tool) {
    case 'browser_workspace':
      readOnly = args.operation === 'list' || args.operation === 'read';
      action = args.operation === 'list' ? uiText('action.viewTabs') : args.operation === 'read' ? uiText('action.readPage')
        : args.operation === 'adopt_current' ? uiText('workspace.attachPage') : args.operation === 'show' ? uiText('action.switchTab') : uiText('action.openNamed', {'0': page}); break;
    case 'web_search': case 'firecrawl_search': case 'find_images': {
      const query = typeof args.query === 'string' ? shortLabel(args.query, 80) : undefined;
      action = tool === 'find_images' ? query ? uiText('action.findImagesFor', {'0': query}) : uiText('action.findImages') : query ? uiText('action.searchFor', {'0': query}) : uiText('action.search'); readOnly = true; break;
    }
    case 'read_page': case 'browser_read_pdf': case 'read_document': action = tool === 'browser_read_pdf' ? uiText('action.readPdf') : tool === 'read_document' ? uiText('action.readDocument') : uiText('action.readPage'); readOnly = true; break;
    case 'read_image': action = uiText('action.viewImage'); readOnly = true; break;
    case 'list_page_sources': action = uiText('sources.openDirectory'); done = uiText('sources.directoryReady'); readOnly = true; break;
    case 'find_in_page': case 'browser_find': action = uiText('action.findOnPage'); readOnly = true; break;
    case 'browser_observe': case 'browser_snapshot': case 'browser_read_elements': action = uiText('action.viewPage'); readOnly = true; break;
    case 'browser_screenshot': case 'browser_workspace_screenshot': action = uiText('action.viewScreen'); readOnly = true; break;
    case 'browser_open_tab': action = uiText('action.openNamed', {'0': page}); done = uiText('action.tabCreated'); break;
    case 'browser_navigate': action = uiText('action.openNamed', {'0': page}); break;
    case 'browser_close_tab': action = uiText('action.closeTab'); break;
    case 'browser_close_tabs': action=uiText('action.closeTab');break;
    case 'browser_download': action=uiText('download.file');done=uiText('action.downloadStarted');break;
    case 'browser_download_status': action=uiText('action.checkDownload');done=uiText('action.downloadStatus');readOnly=true;break;
    case 'browser_workspace_download':
      readOnly=args.operation==='download_status';action=uiText(readOnly?'action.checkDownload':'download.file');break;
    case 'browser_drag_and_drop': action = uiText('action.drag'); done = uiText('action.dragged'); break;
    case 'browser_press_enter': action = uiText('action.enter'); done = uiText('action.entered'); break;
    case 'browser_reload_tab': action = uiText('action.reload'); break;
    case 'browser_navigate_back': case 'browser_traverse_history': action = uiText('action.history'); break;
    case 'browser_activate_tab': case 'browser_switch_tab': action = uiText('action.switchTab'); break;
    case 'browser_tabs':
      // Native exposes a parameterless catalog; workspace tabs also mutate.
      action = workspace && args.action === 'new' ? uiText('action.newTab') : workspace && args.action === 'close' ? uiText('action.closeTab') : uiText('action.viewTabs');
      readOnly = !workspace || args.action === 'list'; break;
    case 'browser_click': action = uiText('action.click'); break;
    case 'browser_type': action = uiText('action.fill'); break;
    case 'browser_select_option': action = uiText('action.select'); break;
    case 'browser_set_checked': action = uiText('action.toggle'); break;
    case 'browser_workspace_hover': action = uiText('action.hover'); break;
    case 'browser_action': case 'browser_workspace_action':
      readOnly = tool === 'browser_workspace_action' && args.operation === 'observe';
      action = args.operation === 'observe' ? uiText('action.viewPage') : args.operation === 'fill' ? uiText('action.fill') : args.operation === 'scroll' ? uiText('action.scroll') : args.operation === 'click' ? uiText('action.click') : uiText('browser.control'); break;
    case 'browser_save_link': action = uiText('file.saveOriginal'); done = uiText('action.originalReady'); break;
    case 'create_file': action = uiText('action.generateFile'); done = uiText('action.fileReady'); break;
    case 'research_documents': action = uiText('action.researchDocument'); readOnly = true; break;
  }
  if (name === 'mcp__firecrawl-public__firecrawl_scrape') {action = uiText('action.readNamed', {'0': page}); done = uiText('action.sourcesReady'); readOnly = true;}
  else if (name === 'mcp__firecrawl-public__firecrawl_map') {action = host ? uiText('action.findPagesFor', {'0': host}) : uiText('action.findPages'); readOnly = true;}
  else if (name === 'mcp__firecrawl-public__firecrawl_search') {action = uiText('action.searchWeb'); readOnly = true;}
  return {icon: toolIcon(tool, args), category, subject, label: action, pending: uiText('action.busy', {'0': action}), done: done ?? uiText('action.success', {'0': action}), readOnly, native: !workspace && (BROWSER_ACTION_TOOLS.has(name)||['browser_workspace_action','browser_workspace_hover','browser_download','browser_download_status','browser_workspace_download','browser_close_tabs'].includes(name))};
}
const cancellationCodes = new Set(['ABORTED', 'ABORTED_BEFORE_DISPATCH', 'AEGIS_SEARCH_CANCELED']);
export const isToolCancellation = (code?: string): boolean => code !== undefined && cancellationCodes.has(code);
/** Only domain receipts supply success. A completed RPC and a created tab do not prove a loaded destination. */
function outcome(name: string, args: ObjectValue, descriptor: Descriptor, event: Extract<TranscriptEvent, {type: 'tool/result'}>, field?:FieldStatus): {state: ExecutionState; committedOpen?:true; fieldAtObservation?:FieldStatus; text?: string; confirmed?: true; workspaceInput?:true; observationPreflight?: true; preflightDocument?:string; argumentPreflight?:true} {
  const {message, error, meta} = event.data;
  if (message.isError) {
    // These owned tool entry points validate arguments before Native dispatch.
    if (['browser_workspace','browser_workspace_action','browser_workspace_hover','browser_workspace_download'].includes(name)
      && error?.name === 'ToolArgsError' && error.code === 'INVALID_ARGS') return {state:'not-dispatched',argumentPreflight:true};
    if (workspaceInputPrevented(error)) return {state:'not-dispatched'};
    if (descriptor.native && error?.name === 'HarnessError' && error.code === 'observation-required') return {state: 'not-dispatched'};
    if (['browser_workspace_action','browser_workspace_hover'].includes(name)
      && error?.name === 'HarnessError' && error.code === 'invalid-target') return {state:'not-dispatched'};
    return {state: descriptor.readOnly ? cancellationCodes.has(String(error?.code)) ? 'stopped' : 'failed' : 'unknown'};
  }
  if (name === 'browser_workspace') {
    if(args.operation!=='open'&&isWorkspaceOpenMeta(event.data.meta))return {state:'unknown'};
    const value = args.operation==='open'?readWorkspaceOpenResult(message.content,event.data.meta):resultValue(event);
    if (args.operation === 'list') return {state: parseWorkspaceList(value) ? 'succeeded' : 'unknown'};
    if (args.operation === 'adopt_current') return {state: parseWorkspaceAdoption(value) ? 'succeeded' : 'unknown'};
    if (args.operation === 'read') {
      if (!object(value) || value.operation !== 'read' || value.sourceId !== args.target_id
        || typeof value.documentId !== 'string' || !value.documentId || typeof value.url !== 'string'
        || typeof value.capturedAt !== 'string' || !Number.isFinite(Date.parse(value.capturedAt))) return {state:'unknown'};
      try {
        const request = {operation:'read' as const, targetId:args.target_id, targetStamp:args.target_stamp,
          query:workspaceReadQuery(args.query)};
        if (!validWorkspaceQuery(request)) return {state:'unknown'};
        const view = parseBrowserPageView(value.view, request.query);
        // A search can scan the entire page without returning any matches.
        const empty = request.query.kind === 'read' ? view.endOffset === view.offset : view.matchCount === 0;
        return {state: empty ? 'empty' : 'succeeded'};
      } catch {return {state:'unknown'};}
    }
    if (args.operation !== 'open' && args.operation !== 'navigate' && args.operation !== 'show') return {state:'unknown'};
    const receipt = parseWorkspaceReceipt(value, args.operation);
    if (!receipt || args.operation !== 'open' && (receipt.targetId !== args.target_id
      || receipt.targetStamp !== args.target_stamp && args.operation === 'show')) return {state:'unknown'};
    if (receipt.dispatch === 'not-dispatched') return {state:'not-dispatched'};
    if (receipt.navigation.status === 'download') return {state:'succeeded',text:uiText('action.downloadHandoff')};
    if (receipt.navigation.status === 'error' || receipt.presentation.status === 'not-shown') return {state:'failed'};
    if (args.operation === 'show') return {state: receipt.presentation.status === 'shown' ? 'succeeded' : 'unknown'};
    if (receipt.navigation.status !== 'committed' || !['background','shown'].includes(receipt.presentation.status)) return {state:'unknown'};
    return args.operation === 'open' ? {state:'succeeded', committedOpen:true} : {state:'succeeded'};
  }
  if(name==='browser_workspace_screenshot'){
    const scope=readWorkspaceScreenshotPresentation(resultValue(event),message.content??[],event.data.meta);
    return {state:scope&&scope.targetId===args.target_id&&scope.targetStamp===args.target_stamp?'succeeded':'failed'};
  }
  if (name === 'browser_workspace_action' || name === 'browser_workspace_hover') {
    const operation = name === 'browser_workspace_hover' ? 'hover' : args.operation;
    if (operation === 'fill' && field) {
      if(field==='matched')return {fieldAtObservation:field,state:'succeeded',text:uiText('action.fillVerified'),confirmed:true,workspaceInput:true};
      if(field==='mismatched')return {fieldAtObservation:field,state:'failed',text:uiText('action.fillMismatch'),workspaceInput:true};
      return {fieldAtObservation:field,state:'unknown',workspaceInput:true};
    }
    if (operation === 'hover' && (Object.keys(args).some(key=>!['target_id','target_stamp','ref','node_id'].includes(key))
      || !validWorkspaceQuery({operation:'action',targetId:args.target_id,targetStamp:args.target_stamp,
        query:{operation:'hover',ref:args.ref,nodeId:args.node_id}}))) return {state:'unknown'};
    const value = resultValue(event);
    const refusal = workspacePreflightReceipt(value,operation);
    if (refusal && ['click','fill','scroll','hover'].includes(String(operation)) && refusal.targetId === args.target_id && refusal.targetStamp === args.target_stamp)
      return {state:'not-dispatched',observationPreflight:true,...'documentId'in refusal?{preflightDocument:refusal.documentId}:{}};
    if (!object(value) || value.operation !== 'action' || value.targetId !== args.target_id
      || value.targetStamp !== args.target_stamp || !object(value.action) || value.action.sourceId !== args.target_id
      || typeof value.documentId !== 'string' || !value.documentId || value.action.documentId !== value.documentId
      || typeof value.action.inputStopped !== 'boolean') return {state:'unknown'};
    const action = value.action;
    // Navigation failure is known even while cancellation awaits its input ACK.
    // This describes only the navigation; the click's other effects stay unknown.
    if (action.status === 'unknown' && operation === 'click') {
      if (action.failureCode === 'kNavigationNotCommitted' || action.failureCode === 'kServerRedirectNotCommitted') return {state:'unknown',text:uiText('action.navigationIncomplete')};
      if (action.failureCode === 'kNavigationErrorPage') return {state:'unknown',text:uiText('action.loadFailed')};
    }
    if (action.inputStopped !== true) return {state:'unknown'};
    if (action.status === 'observed' && args.operation === 'observe' && typeof action.ref === 'string' && Array.isArray(action.nodes)
      && typeof value.actorGeneration === 'string' && value.actorGeneration)
      return {state:'succeeded', confirmed:true};
    if (action.status === 'document-changed' && args.operation === 'click'
      && ['same-document','new-document'].includes(String(action.changeKind))) return {state:'succeeded',text:uiText('action.pageChanged'),
        ...typeof value.actorGeneration==='string'&&value.actorGeneration?{workspaceInput:true as const}:{}};
    if(operation==='fill' && value.fieldAtObservation!==undefined) return {state:'unknown'};
    if (action.status === 'applied' && ['click','fill','scroll','hover'].includes(String(operation)))
      return operation === 'fill' || operation === 'hover'
        ? typeof value.actorGeneration === 'string' && value.actorGeneration ? {state:'succeeded',confirmed:true,workspaceInput:true} : {state:'unknown'}
        : {state:'succeeded',...typeof value.actorGeneration==='string'&&value.actorGeneration?{workspaceInput:true as const}:{}};
    if (action.status === 'not-applied') return {state:'failed'};
    if (action.status === 'requires-user') return {state:'not-approved',text:uiText('action.userRequired')};
    if (action.status === 'unknown' && operation === 'click' && action.failureCode === 'kNewTabDeniedByScope')
      return {state:'unknown',text:uiText('action.tabNotOpened')};
    return {state:'unknown'};
  }
  if (name === 'browser_tabs') {
    const value = resultValue(event);
    // A catalog receipt proves a completed query, not a navigation or grant.
    return {state: Array.isArray(value) && value.every(row => object(row) && Object.keys(row).length === 5
      && typeof row.sourceId === 'string' && typeof row.title === 'string' && typeof row.displayUrl === 'string'
      && typeof row.active === 'boolean' && typeof row.closeCandidate === 'boolean') ? 'succeeded' : 'unknown'};
  }
  if (name === 'list_page_sources') {
    const page = parseSourceDirectoryPage(resultValue(event));
    return {state: !page ? 'failed' : page.total ? 'succeeded' : 'empty'};
  }
  if (name === 'web_search') {
    const display = searchDisplay(meta, event.time);
    return {state: !display ? 'unknown' : display.sources.length ? 'succeeded' : 'empty'};
  }
  if (name === 'find_images') {
    const receipt = readPublicImages(meta);
    return {state: !receipt ? 'unknown' : receipt.images.length ? 'succeeded' : 'empty'};
  }
  if (name === 'read_page' || name === 'find_in_page') {
    const display = pageReadingDisplay(meta);
    return {state: !display ? 'unknown' : display.operation === 'find' && display.matchCount === 0 || display.endOffset === display.offset ? 'empty' : 'succeeded'};
  }
  if (name === 'mcp__firecrawl-public__firecrawl_scrape') {
    const state = publicReadOutcome(message);
    return {state: state === 'returned' ? 'succeeded' : state === 'empty' ? 'empty' : state === 'failed' ? 'failed' : 'unknown', text: state === 'returned' ? uiText('action.sourcesReady') : undefined};
  }
  if (name === 'create_file' || name === `${PLAYWRIGHT_WORKSPACE_TOOL_PREFIX}browser_save_link`) return {state: toolResultFiles(event.data, name).length ? 'succeeded' : 'unknown'};
  if (descriptor.native) {
    const value = resultObject(event);
    if (name === 'browser_open_tab' && readTaskTabReuseReceipt(value, args.source_id, args.url))
      return {state: 'succeeded', text: uiText('action.tabReused')};
    if (value?.kind === 'aegis-browser-navigation' && (name === 'browser_navigate' || name === 'browser_activate_tab')) {
      const receipt = readBrowserNavigationReceipt(value);
      if (!receipt || receipt.operation !== (name === 'browser_navigate' ? 'navigate' : 'activate')) return {state: 'unknown'};
      if (name === 'browser_navigate') {
        if (Object.hasOwn(args, 'source_id') && args.source_id !== receipt.sourceId
          || typeof args.url !== 'string' || !['current', 'new', undefined].includes(args.target as string | undefined)) return {state: 'unknown'};
      } else if (typeof args.source_id !== 'string' || !args.source_id
        || receipt.targetId !== undefined && args.source_id !== receipt.targetId) return {state: 'unknown'};
      if (receipt.dispatch === 'not-dispatched') return {state: 'not-dispatched'};
      if (receipt.dispatch !== 'dispatched') return {state: 'unknown'};
      if (name === 'browser_navigate' && (args.target === 'new'
        ? receipt.createdTabId !== receipt.targetId || !receipt.createdTabId
        : receipt.targetId !== receipt.sourceId || receipt.createdTabId !== undefined)) return {state: 'unknown'};
      if (receipt.navigation.status === 'download') return {state:'succeeded',text:uiText('action.downloadHandoff')};
      if (receipt.navigation.status === 'error' || receipt.presentation.status === 'not-shown') return {state: 'failed'};
      return receipt.presentation.status === 'shown' && receipt.navigation.status === (name === 'browser_navigate' ? 'committed' : 'not-requested')
        ? {state: 'succeeded', confirmed: true} : {state: 'unknown'};
    }
    if(name==='browser_download'||name==='browser_download_status'||name==='browser_workspace_download'){
      try{
        const scoped=name==='browser_workspace_download',status=scoped?args.operation==='download_status':name==='browser_download_status';
        if ((!scoped ? !status : args.operation === 'download') && value?.status === 'not-dispatched'
          && Object.keys(value).length === 2 && typeof value.approvalOutcome === 'string'
          && ['rejected','cancelled','unavailable'].includes(value.approvalOutcome))
          return {state: value.approvalOutcome === 'rejected' ? 'not-approved' : 'not-dispatched'};
        if(scoped&&(!value||Object.keys(value).length!==2||value.operation!==args.operation||!['download','download_status'].includes(String(args.operation))))return {state:'unknown'};
        const download=parseBrowserDownloadReceipt(scoped?value!.download:value,status?undefined:scoped?args.target_id as string:args.source_id as string);
        if(status&&('guid' in download?download.guid!==args.guid:true))return {state:'unknown'};
        return download.status==='complete'?{state:'succeeded',text:uiText('action.downloadComplete'),confirmed:true}
          :download.status==='in-progress'?{state:'succeeded',text:uiText('action.downloadStarted')}
          :download.status==='requires-user'?{state:'not-approved',text:uiText('action.downloadPrompt')}:{state:'failed',text:uiText('action.downloadIncomplete')};
      }catch{return {state:'unknown'};}
    }
    if(name==='browser_close_tabs'){
      if(value?.status==='not-dispatched'&&['rejected','cancelled','unavailable'].includes(String(value.approvalOutcome)))
        return {state:value.approvalOutcome==='rejected'?'not-approved':'not-dispatched',text:uiText('action.tabKept')};
      if(!Array.isArray(args.source_ids)||!args.source_ids.every(id=>typeof id==='string'))return {state:'unknown'};
      try{const receipt=parseBrowserTabsCloseReceipt(value,args.source_ids as string[]);
        return receipt.results.every(row=>row.status==='closed')?{state:'succeeded',text:uiText('action.tabClosed'),confirmed:true}
          :receipt.results.some(row=>row.status==='unknown')?{state:'unknown'}
          :receipt.results.every(row=>row.status==='closed'||row.status==='close-requested')?{state:'succeeded',text:uiText('action.closeRequested')}
          :receipt.results.some(row=>row.status==='close-requested')?{state:'unknown',text:uiText('action.closePartialRequest')}
          :{state:'failed',text:uiText('action.closePartial')};
      }catch{return {state:'unknown'};}
    }
    if (!value || value.operationOutcome === 'unknown') return {state: 'unknown'};
    if (value.sourceId !== undefined && value.sourceId !== args.source_id) return {state: 'unknown'};
    if (value.status === 'enter-not-sent' && value.operationDispatched === false && value.approvalOutcome === 'rejected') return {state: 'not-approved'};
    if (['observation-required', 'invalid-target', 'foreground-required'].includes(String(value.status)) && value.operationDispatched === false)
      return {state:'not-dispatched',...value.status==='foreground-required'?{text:uiText('action.returnToTarget')}:{}};
    if (name === 'browser_set_checked' && ['verified', 'state-mismatch', 'verification-unavailable'].includes(String(value.status))) {
      // This is the Host's state-oriented read-back receipt, not a raw Native action receipt.
      if (value.sourceId !== args.source_id || value.node_id !== args.node_id || value.desired_checked !== args.checked
        || typeof args.checked !== 'boolean' || !Number.isSafeInteger(args.node_id) || Number(args.node_id) < 1
        || typeof value.documentId !== 'string' || !value.documentId || typeof value.before_checked !== 'boolean'
        || !['none', 'clicked-once'].includes(String(value.action))
        || (value.action === 'none' ? value.before_checked !== args.checked : value.before_checked === args.checked)) return {state: 'unknown'};
      if (value.status === 'verified' && value.after_checked === args.checked) return {state: 'succeeded', text: uiText('action.toggleVerified'), confirmed: true};
      if (value.status === 'state-mismatch' && value.action === 'clicked-once' && typeof value.after_checked === 'boolean'
        && value.after_checked !== args.checked) return {state: 'failed', text: uiText('action.toggleMismatch')};
      return {state: 'unknown'};
    }
    if (value.sourceId !== args.source_id || value.inputStopped !== true) return {state: 'unknown'};
    // The paired click and document change settled; this does not verify the
    // user's destination/submission or resolve another call's precondition.
    if (name === 'browser_action' && readClickDocumentChange(value, args)) return {state: 'succeeded', text: uiText('action.pageChanged')};
    if (name === 'browser_reload_tab' && readHistoryDocumentChange(value, args, 'reload')) return {state:'succeeded',text:uiText('action.reloaded')};
    if (name === 'browser_traverse_history' && readHistoryDocumentChange(value, args, 'traverse-history')) return {state:'succeeded',text:uiText('action.pageChanged')};
    if (value.status === 'submission-rejected' && value.submissionDispatch === 'not-sent' && value.approvalOutcome === 'rejected') return {state: 'not-approved'};
    if (value.status === 'not-applied') return {state: 'failed'};
    if (value.status === 'requires-user') return {state: 'not-approved', text: uiText('action.userRequired')};
    if (name === 'browser_open_tab') return value.status === 'applied' && typeof value.createdTabId === 'string'
      && value.createdTabId.length > 0 && value.createdTabId !== args.source_id
      ? {state: 'succeeded', text: uiText('action.tabCreated'), confirmed: true} : {state: 'unknown'};
    // Navigation/click dispatch is distinct from verifying the user's destination or submission.
    if (['browser_navigate', 'browser_reload_tab', 'browser_traverse_history'].includes(name)) {
      // Native receipt.url is the original source identity, never proof of the destination document.
      return {state: 'unknown'};
    }
    if (name === 'browser_activate_tab') return value.status === 'applied' && typeof args.source_id === 'string' && args.source_id.length > 0
      && object(value.view) && value.view.active === true ? {state: 'succeeded', confirmed: true} : {state: 'unknown'};
    if (value.status === 'observed' && name === 'browser_observe') return {state: 'succeeded', confirmed: true};
    if (name === 'browser_set_checked') return {state: 'unknown'};
    if (value.status === 'applied') {
      if (name === 'browser_action' && args.operation === 'fill') {
        const verified = readFillVerification(value, args);
        return verified === 'matched' ? {state: 'succeeded', text: uiText('action.fillVerified'), confirmed: true}
          : verified === 'mismatched' ? {state: 'failed', text: uiText('action.fillMismatch')} : {state: 'unknown'};
      }
      if (value.submissionDispatch === 'attempted') return {state: 'unknown', text: uiText('action.submitUnknown')};
      if (typeof value.createdTabId === 'string' && value.createdTabId.length > 0) return {state: 'succeeded', text: uiText('action.tabCreated'), confirmed: true};
      const clicked = name === 'browser_click' || name === 'browser_action' && args.operation === 'click';
      return {state: 'succeeded', text: clicked ? uiText('action.clicked') : undefined, confirmed: true};
    }
  }
  return {state: 'unknown'};
}
function stateText(descriptor: Descriptor, state: ExecutionState): string {
  switch (state) {
    case 'running': return descriptor.pending;
    case 'approval': return uiText('action.waiting', {'0': descriptor.label});
    case 'succeeded': return descriptor.done;
    case 'not-dispatched': return uiText('action.notExecuted', {'0': descriptor.label});
    case 'failed': return uiText('action.failed', {'0': descriptor.label});
    case 'stopped': return uiText('action.stopped', {'0': descriptor.label});
    case 'not-approved': return uiText('action.denied', {'0': descriptor.label});
    case 'empty': return uiText('action.noMatch', {'0': descriptor.label});
    case 'unknown': return uiText('action.unconfirmed', {'0': descriptor.label});
  }
}
// These labels describe only material actually returned. Neither a click nor a
// navigation commit proves that the requested content arrived.
function returnedMaterial(call: TrackedCall) {
  if (!call.result || call.record.state !== 'succeeded') return;
  switch (call.name) {
    case 'web_search': return 'progress.receivedSearch' as const;
    case 'browser_workspace_screenshot': return 'progress.receivedScreen' as const;
    case 'browser_workspace': return call.args.operation === 'read' ? 'progress.receivedPage' as const : undefined;
    case 'read_page': return 'progress.receivedPage' as const;
    case 'browser_workspace_action': return call.args.operation === 'observe' ? 'progress.receivedView' as const : undefined;
    default: return undefined;
  }
}

/** Rebuilt from the loaded formal window. Never starts, retries, replays or infers thoughts. */
export function projectExecutionFacts(events: readonly TranscriptEvent[], liveTurn?: number, fields?:FieldView, liveStep?:number): {
  records: Map<number, ExecutionRecord[]>; pendingApprovalKeys: ReadonlySet<string>; received?: ReturnType<typeof returnedMaterial>
} {
  const turns = new Map<number, ExecutionRecord[]>();
  const calls = new Map<string, TrackedCall>();
  const preconditions = new Map<number, TrackedCall[]>();
  const observations = new Map<string,{documentId:string;turn:number;inputEpoch:number}>();
  const ended = new Set<number>(), approvals = new Map<string, string>();
  let activeTurn: number | undefined;
  const published=fields?.length ? new Map(fields.map(row=>[row[0],row])) : undefined;
  let inputEpoch = 0;
  const set = (call: TrackedCall, state: ExecutionState, text?: string) => {call.record.state = state; call.record.text = text ?? stateText(call.descriptor, state);};
  for (const event of events) {
    // A newly admitted human input fences earlier corrections, including steering in the same turn.
    // Runtime-context messages are material, not a new human intent.
    if (event.type === 'user/message' && event.data.source?.kind === 'user') {inputEpoch++; preconditions.clear(); observations.clear();}
    if (event.type === 'turn/start') {activeTurn = event.data.turn;}
    else if (event.type === 'tool/call' && !ended.has(event.data.turn)) {
      const {turn, step: callStep, callId} = event.data;
      if (event.data.name === 'skill') continue;
      const key = `${turn}:${callStep}:${callId}`;
      if (calls.has(key)) continue;
      const parsed = argumentObject(event.data.arguments);
      // A dedicated read-only entry uses the same Native action/observe result.
      // Normalize only this private projection, never the durable source event.
      const observation=event.data.name==='browser_workspace_observe'&&!!parsed
        &&Object.keys(parsed).every(key=>key==='target_id'||key==='target_stamp')
        &&validWorkspaceQuery({operation:'action',targetId:parsed.target_id,targetStamp:parsed.target_stamp,query:{operation:'observe'}});
      const name=observation?'browser_workspace_action':event.data.name;
      const args=observation?{...parsed,operation:'observe'}:parsed??{},descriptor=describe(name,args);
      const proofKey = name==='browser_workspace_action'?observationKey(args.target_id,args.target_stamp,args.ref):undefined;
      const proof = proofKey ? observations.get(proofKey) : undefined;
      const state = activeTurn === turn ? 'running' : 'unknown';
      const record: ExecutionRecord = {key, turn, step: callStep, icon: descriptor.icon, label: descriptor.label, state, text: stateText(descriptor, state), category: descriptor.category, subject: descriptor.subject, readOnly: descriptor.readOnly, settled: false};
      const list = turns.get(turn) ?? []; list.push(record); turns.set(turn, list);
      calls.set(key, {record, callId, name, args, command: descriptor.native ? canonicalCommand(name, parsed) : undefined, inputEpoch, callSeq: Number(event.seq), descriptor, result: false,
        ...proof?.turn===turn&&proof.inputEpoch===inputEpoch?{observedDocument:proof.documentId}:{}});
    } else if (event.type === 'tool/result' && !ended.has(event.data.turn)) {
      const call = calls.get(`${event.data.turn}:${event.data.step}:${event.data.message.toolCallId}`);
      if (!call || call.result) continue;
      call.result = true; call.resultSeq = Number(event.seq); call.record.settled = true; call.approval = undefined;
      if (call.name === 'browser_navigate' && !Object.hasOwn(call.args, 'source_id')) {
        const receipt = readBrowserNavigationReceipt(resultObject(event));
        if (receipt?.operation === 'navigate') call.command = canonicalCommand(call.name, {...call.args, source_id: receipt.sourceId});
      }
      const row=published?.get(Number(event.seq));
      const field=row && row[1]===call.callSeq && call.inputEpoch===inputEpoch ? row[2] : undefined;
      const result = outcome(call.name, call.args, call.descriptor, event,field);
      // Download approval precedes dispatch. A generic abort adds no evidence about that decision.
      if (call.record.state === 'not-approved' && event.data.message.isError && result.state === 'unknown'
        && isDownloadRequest(call.name, call.args.operation)) continue;
      set(call, result.state, result.text);
      if(result.fieldAtObservation)call.record.fieldAtObservation=result.fieldAtObservation;
      call.argumentPreflight = result.argumentPreflight;
      if(result.argumentPreflight&&['browser_workspace_action','browser_workspace_hover'].includes(call.name))
        call.command??=canonicalCommand(call.name,call.args,true);
      call.observationPreflight = result.observationPreflight;
      if (result.preflightDocument) call.observedDocument = call.observedDocument && call.observedDocument!==result.preflightDocument
        ? undefined : result.preflightDocument;
      const observed = result.confirmed&&call.name==='browser_workspace_action'?workspaceObservationProof(call.args,resultObject(event)):undefined;
      if (observed) {
        const proofKey=observationKey(call.args.target_id,call.args.target_stamp,observed.ref);
        if (proofKey) observations.set(proofKey,{documentId:observed.documentId,turn:call.record.turn,inputEpoch:call.inputEpoch});
      }
      if (call.name === 'browser_workspace' && call.args.operation === 'show'
        && result.state === 'succeeded' && call.inputEpoch === inputEpoch) {
        // A fresh confirmed presentation makes an older display warning moot;
        // it does not prove that old invocation succeeded. Never apply this to
        // navigation/input effects or a concurrent invocation's late result.
        for (const earlier of calls.values()) if (earlier !== call && earlier.result
          && earlier.resultSeq !== undefined && earlier.resultSeq < call.callSeq
          && earlier.record.turn === call.record.turn && earlier.inputEpoch === call.inputEpoch
          && earlier.name === call.name && earlier.args.operation === 'show'
          && earlier.args.target_id === call.args.target_id && earlier.record.state === 'unknown')
          earlier.record.resolved = true;
      }
      if (result.committedOpen && call.inputEpoch === inputEpoch) {
        const address = workspaceOpenAddress(call.args);
        // A successful corrected open repairs only a known no-dispatch argument
        // rejection, not an unknown earlier effect or a different human request.
        if (address) for (const earlier of calls.values()) if (earlier !== call && earlier.result
          && earlier.argumentPreflight && earlier.record.state === 'not-dispatched'
          && earlier.resultSeq !== undefined && earlier.resultSeq < call.callSeq
          && earlier.record.turn === call.record.turn && earlier.inputEpoch === call.inputEpoch
          && earlier.name === call.name && workspaceOpenAddress(earlier.args) === address) earlier.record.resolved = true;
      }
      if (result.state === 'not-dispatched' && (call.command !== undefined || call.observationPreflight)) {
        const waiting = preconditions.get(call.record.turn) ?? []; waiting.push(call); preconditions.set(call.record.turn, waiting);
      } else if ((result.confirmed || result.workspaceInput) && call.inputEpoch === inputEpoch) {
        // A fresh same-document observation repairs the expired precondition,
        // not the original input. A later real input can resolve a known
        // no-dispatch refusal only for its complete same-target command.
        const waiting = preconditions.get(call.record.turn);
        for (const earlier of waiting ?? []) if (earlier.inputEpoch === call.inputEpoch
          && earlier.resultSeq !== undefined && earlier.resultSeq < call.callSeq
          && earlier.name === call.name && (earlier.observationPreflight
            ? observed && earlier.observedDocument && earlier.observedDocument===observed.documentId
              && earlier.args.target_id===call.args.target_id
            : call.command!==undefined && earlier.command===call.command)) earlier.record.resolved = true;
        if (waiting) preconditions.set(call.record.turn, waiting.filter(earlier => !earlier.record.resolved));
      }
    } else if (event.type === 'approval/asked') {
      const matches = [...calls.entries()].filter(([, call]) => call.record.turn === activeTurn && !call.result && call.callId === event.data.callId && toolApprovalMatchesCall(event.data.toolName, call.name));
      const [key, call] = matches.length === 1 ? matches[0]! : [undefined, undefined];
      if (key !== undefined && call && !call.result) {approvals.set(event.data.id, key); call.approval = event.data.id; set(call, 'approval');}
    } else if (event.type === 'approval/decided') {
      const key = approvals.get(event.data.id), call = key === undefined ? undefined : calls.get(key);
      approvals.delete(event.data.id);
      if (call && !call.result && call.approval === event.data.id && !ended.has(call.record.turn)) {
        call.approval = undefined; set(call, event.data.outcome === 'allowed-once' ? 'running' : 'not-approved');
      }
    } else if (event.type === 'turn/end') {
      ended.add(event.data.turn); preconditions.delete(event.data.turn);
      for (const call of calls.values()) if (call.record.turn === event.data.turn && !call.result) {
        if (call.record.state !== 'not-approved') set(call, call.descriptor.readOnly && event.data.reason.kind !== 'completed' ? 'stopped' : 'unknown');
      }
      if (activeTurn === event.data.turn) {activeTurn = undefined;}
    }
  }
  // A loaded, unclosed tail is not proof of a running Host. Only the current binding can vouch for live ownership.
  const pendingApprovalKeys = new Set<string>();
  const previous = new Set<ReturnType<typeof returnedMaterial>>();
  for (const [key, call] of calls) {
    if (liveTurn !== undefined && liveTurn === activeTurn && call.record.turn === liveTurn && liveStep !== undefined) {
      if (liveStep === call.record.step + 1) previous.add(call.inputEpoch === inputEpoch ? returnedMaterial(call) : undefined);
      if (call.record.step >= liveStep) previous.add(undefined);
    }
    if (call.approval && !call.result && call.record.turn === activeTurn && !ended.has(call.record.turn)) pendingApprovalKeys.add(key);
    if ((call.record.state === 'running' || call.record.state === 'approval')
      && (call.record.turn !== liveTurn || call.record.turn !== activeTurn)) set(call, 'unknown');
  }
  // A mixed batch cannot be summarized by whichever response arrived last.
  const received = previous.size === 1 ? previous.values().next().value : undefined;
  return {records: turns, pendingApprovalKeys, received};
}
/** Existing callers retain the same disposable Map projection API. */
export function projectExecutionRecords(events: readonly TranscriptEvent[], liveTurn?: number): Map<number, ExecutionRecord[]> {
  return projectExecutionFacts(events, liveTurn).records;
}
export interface ExecutionGroup { key: string; records: ExecutionRecord[]; label: string }
/** Only adjacent named actions from one formal step can share a compact row. */
export function compactExecutionGroups(records: readonly ExecutionRecord[]): ExecutionGroup[] {
  const groups: ExecutionGroup[] = [];
  const mergeable = (record: ExecutionRecord) => !!record.category && !!record.subject && record.state !== 'approval'
    && !(record.state === 'unknown' && !record.readOnly);
  for (const record of records) {
    const group = groups.at(-1), previous = group?.records.at(-1);
    if (group && previous && mergeable(previous) && mergeable(record) && previous.category === record.category
      && previous.turn === record.turn && previous.step === record.step) group.records.push(record);
    else groups.push({key: record.key, records: [record], label: record.label});
  }
  for (const group of groups) if (group.records.length > 1) {
    const subjects = [...new Set(group.records.map(record => record.subject!))];
    group.label = uiText(group.records[0]!.category === 'search' ? 'action.searchGroup' : 'action.readGroup',
      {'0': subjects.slice(0, 3).join(uiLocale() === 'en' ? ', ' : '、'), '1': subjects.length > 3 ? uiText('action.others') : ''});
  }
  return groups;
}
/** “Completed” describes a received tool receipt, never achievement of the user's goal. */
export function executionGroupText(group: ExecutionGroup): string {
  const record = group.records[0]!;
  if (record.state === 'not-dispatched') return uiText('action.notExecuted', {'0': group.label});
  if (record.state === 'approval') return uiText('action.waiting', {'0': group.label});
  if (record.state === 'unknown' && !record.readOnly) return uiText('action.groupUnconfirmed', {'0': group.label});
  if (group.records.some(record => record.state === 'running')) return uiText('action.busy', {'0': group.label});
  if (group.records.every(record => record.settled)) return uiText('action.complete', {'0': group.label});
  return group.label;
}
