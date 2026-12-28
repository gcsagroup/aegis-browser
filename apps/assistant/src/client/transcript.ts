import {parseBrowserTabsCloseReceipt} from '../browser/tab-commands.ts';
import {insufficientCredit} from '../model-failure.ts';
import {fieldViewKey, type FieldView} from '../browser/workspace-field.ts';
import {uiText, uiLocale} from '../ui-locale.ts';
import {toolPublicImages, type TurnImage} from '../images/public-images.ts';
import {projectExecutionFacts, isToolCancellation, compactExecutionGroups, executionGroupText, workspaceResultTargets, returnedWorkspaceTargets, type ExecutionRecord} from './execution-records.ts';
import {isWorkspaceOpenCall} from '../browser/workspace-open-result.ts';
import {continuationLabel} from '../continuation.ts';
import type { SessionBinding } from '@deepseek-ai/dsh-api-session-controller/client';
import type {} from '@deepseek-ai/dsh-llm-retry/types';
import { browserContextNotice, isRuntimeContextSource, type BrowserContextNotice } from './browser-context.ts';
import { searchDisplay, type SearchDisplay } from './search-results.ts';
import { quotedQuestion, type BrowserSelection } from '../browser/selection.ts';
import type { ImageAttachmentRef, FileAttachmentRef } from '@deepseek-ai/dsh-attachment/types';
import { toolResultFiles, fileReference, type DeliveredFile } from '../files/references.ts';
import type {} from '@deepseek-ai/dsh-compaction-image-offload/projection';
import { regenerationInputs, regenerationSource } from '../regeneration.ts';
import { editOrigin } from '../edit-question.ts';
import { pageReadingDisplay, type PageReadingDisplay } from './page-reading.ts';
import { assembleAssistantStream } from '@deepseek-ai/dsh-llm/assistant-stream';
import { shortLabel, taskProgress, taskProgressPhase, formatElapsedTime, toolProgressDetails, type ToolProgressDetails, type ModelRetryProgress, type ProgressPhase } from './task-progress.ts';
import { BROWSER_ACTION_TOOLS, BROWSER_FINAL_TOOL_CALL, PLAYWRIGHT_WORKSPACE_TOOL_PREFIX } from '../browser/actions.ts';
import { PUBLIC_RESEARCH_TIMEOUT_REASON } from '../public-research.ts';
import {INTERJECTION_REASON} from '../interruption.ts';
import { orderTranscriptRows } from './transcript-order.ts';
import {publicReadOutcome} from '../public-read.ts';
import {toolBudgetSource} from '../tool-budget.ts';
import {readTaskTabSharingFact} from '../browser/session-contract.ts';
import {stoppedHistoryPublication, publicationMatchesKnownOrigins} from '../stopped-history.ts';
import {validImageReference, sameImageReference} from '../images/references.ts';
import {assistantTextParts, type AssistantText} from './assistant-text.ts';

export interface TurnEvidence {
  browser?: BrowserContextNotice;
  searches: { key: string; display: SearchDisplay }[];
  reads?: PageReadingDisplay[];
  pageReadFailed?: boolean;
  failedReadHosts?: string[];
  pageReadUnknown?: boolean;
  unknownReadHosts?: string[];
}
export type TranscriptRow = { kind: 'user'; key: string; requestId?: string; command?: true; text: string; selections: readonly BrowserSelection[]; images?: readonly ImageAttachmentRef[]; imageMaterialReady?: boolean; files?: readonly FileAttachmentRef[] }
  | { kind: 'turn'; key: string; turn: number; rootTurn?: number; questionId?: string; continued?: true; processScope?: true; endSeq?: number; endKind?: string; elapsedMs?: number; operations?: ExecutionRecord[]; workspaceTargets?: string[]; workspaceCloseRequested?: boolean; workspaceRead?: PageReadingDisplay; workspaceSteps?: {read?: PageReadingDisplay; step: number; part?: number; targetIds: string[]; inventory?: boolean}[]; workspacePreviewStep?: number; workspacePreviewPart?: number; ended: boolean; notice: string; imageNotice?: string; actionNotice?: string; budgetNotice?: string; answers: AssistantText[]; settlingStep?: number; files?: (DeliveredFile & { callId: string; step?: number })[]; images?: TurnImage[]; evidence: TurnEvidence };
const textOf = (blocks: readonly { type: string; text?: string }[]) => blocks.filter(b => b.type === 'text').map(b => b.text ?? '').join('');
const hasAnswerText = (row: Extract<TranscriptRow, { kind: 'turn' }> | undefined) => row?.answers.some(answer => answer.text.trim()) ?? false;
const skillLabel = (name: string) => ({ 'read-evidence': uiText('evidence.web'), 'compare-evidence': uiText('evidence.comparison'), 'browser-use': uiText('browser.actions') } as Record<string, string>)[name] || shortLabel(name);
/** Presentation only. The official tool still validates and executes its arguments. */
function searchLabel(args: unknown): string | undefined {
  if (typeof args !== 'string' || args.length > 4096) return;
  try {
    const value: unknown = JSON.parse(args);
    if (!value || typeof value !== 'object') return;
    if ('query' in value && typeof value.query === 'string') return shortLabel(value.query) || undefined;
    if ('queries' in value && Array.isArray(value.queries) && value.queries.length === 1 && typeof value.queries[0] === 'string') {
      return shortLabel(value.queries[0]) || undefined;
    }
  } catch { return; }
}

/** A disposable view of official events. No runs, messages, or permissions are owned here. */
export type TranscriptEvent = ReturnType<SessionBinding['eventSource']['getSnapshot']>['entries'][number]['event'];
export interface StopPresentation { readonly turn: number | undefined; readonly after: number }
/** Classify formal model failures, never provider prose or business admission errors. */
export function modelFailureNotice(code?: string, message?: unknown): string {
  if (insufficientCredit(code, message)) return uiText('answer.balance');
  switch (code) {
    case 'CONTEXT_WINDOW_EXCEEDED': return uiText('model.contextExceeded');
    case 'TIMEOUT': return uiText('answer.timeout');
    case 'INVALID_CREDENTIAL': return uiText('answer.invalidKey');
    case 'MISSING_CREDENTIAL': return uiText('answer.missingKey');
    case 'AUTH': return uiText('answer.accessDenied');
    case 'RATE_LIMIT': return uiText('answer.rateLimited');
    case 'SERVER': return uiText('answer.serviceUnavailable');
    case 'TRANSPORT':
    case 'STREAM_CLOSED': return uiText('answer.connectionLost');
    case 'EMPTY_RESPONSE': return uiText('answer.emptyResponse');
    case 'PI_AI_ERROR': return uiText('answer.requestFailed');
    default: return uiText('answer.retryFailed');
  }
}
export function latestTurnBoundary(entries: readonly { event: TranscriptEvent }[]) {
  const event = entries.findLast(entry => entry.event.type === 'turn/start' || entry.event.type === 'turn/end')?.event;
  return event?.type === 'turn/start' || event?.type === 'turn/end' ? event : undefined;
}
/** A normal closing answer can complete the turn without completing the task. */
export function continuableTurnBoundary(entries: readonly {event: TranscriptEvent}[]) {
  const boundary = latestTurnBoundary(entries);
  if (boundary?.type !== 'turn/end') return;
  if (boundary.data.reason.kind !== 'completed') return boundary;
  const start = entries.findLast(({event}) => event.type === 'turn/start'
    && event.data.turn === boundary.data.turn && event.seq < boundary.seq)?.event;
  return entries.some(({event}) => {
    if (event.type !== 'user/message' || event.seq >= boundary.seq
      || start && event.seq <= start.seq) return false;
    const budget = toolBudgetSource(event.data.source);
    return budget?.turn === boundary.data.turn;
  }) ? boundary : undefined;
}
/** Render facts from the official event window and status stream, in either delivery order. */
export function presentTurnProgress(entries: readonly { event: TranscriptEvent }[],
  facts: Pick<ReturnType<typeof projectTranscript>, 'activeTurn' | 'progressText' | 'searchInProgress' | 'activeHasText' | 'thinkingInProgress'> & { pageReadingInProgress?: boolean; writingInProgress?: boolean; loadedSkills?: readonly string[]; progressPhase?: ProgressPhase },
  state: { running: boolean; connected: boolean; stop?: StopPresentation; showElapsed?: boolean; keepWhileWriting?: boolean }, now?: number) {
  const boundary = latestTurnBoundary(entries);
  const ended = boundary?.type === 'turn/end';
  const intent = state.stop;
  const settled = boundary && (ended && (boundary.data.turn === intent?.turn || boundary.seq > (intent?.after ?? Infinity))
    || intent?.turn !== undefined && boundary.data.turn !== intent.turn && boundary.seq > intent.after);
  const stopping = intent !== undefined && state.running && !settled;
  const current = boundary?.type === 'turn/start' && boundary.data.turn === facts.activeTurn;
  const skills = current ? facts.loadedSkills?.filter(skill => skill !== uiText('browser.actions')) ?? [] : [];
  const skill = skills.length ? uiLocale() === 'en' ? `${skills.join(', ')}: ` : `${skills.join('、')}：` : '';
  const seconds = current && boundary && now !== undefined ? Math.max(0, Math.floor((now - boundary.time) / 1000)) : 0;
  const elapsed = state.showElapsed !== false && seconds >= 5 ? uiText('stats.totalTime', {0: formatElapsedTime(seconds * 1000)}) : '';
  const writing = current && !!facts.writingInProgress;
  const generating = state.keepWhileWriting && writing && facts.progressPhase === 'model';
  return { stopping, hidden: !state.connected || !state.running || ended || writing && !stopping && !state.keepWhileWriting,
    text: stopping ? uiText('progress.stopping') : skill + (generating ? uiText('progress.generating') : current && facts.progressText || uiText('progress.preparing')) + elapsed };
}
export function observedFields(binding: SessionBinding): FieldView | undefined {
  return binding.session.projections.faceOf(fieldViewKey).getSnapshot() as FieldView | undefined;
}

export function projectTranscript(events: readonly TranscriptEvent[], options: {live?: boolean; includeOperationHistory?: boolean; fields?: FieldView} = {}) {
  const inputs = regenerationInputs(events);
  const durable = events.filter(event => event.type !== 'assistant/live-chunk');
  const publications = new Map(durable.flatMap(event => {
    const value = stoppedHistoryPublication(event);
    return value && publicationMatchesKnownOrigins(value, durable) ? [[Number(event.seq), value] as const] : [];
  }));
  const publishedImages = new Map<string, ImageAttachmentRef[]>();
  for (const event of durable) if (event.type === 'user/message') {
    const history = publications.get(Number(event.seq));
    const content = event.data.source.kind === 'user' ? event.data.content
      : history?.source.originalInput.kind === 'rpc' ? history.content : undefined;
    if (content) publishedImages.set(event.data.id, content.flatMap(part => part.type === 'image' && validImageReference(part.attachment) ? [part.attachment] : []));
  }
  const rows: TranscriptRow[] = [];
  const turnStarts = new Map<number, number>();
  const supersededReplies = new Map<number, Set<number>>();
  const actionNoticeKeys = new Set<string>();
  const turns = new Map<number, Extract<TranscriptRow, { kind: 'turn' }>>();
  const budgetReasons = new Map<number, 'step-budget' | 'context-budget'>();
  const failedTurns = new Set(events.flatMap(event => event.type === 'turn/end' && event.data.reason.kind === 'error' ? [event.data.turn] : []));
  const attempts = new Map(events.flatMap(event => event.type === 'assistant/attempt' ? [[`${event.data.turn}:${event.data.step}`, event] as const] : []));
  const accepted = new Set<string>();
  const settled = new Set(events.filter(e => e.type === 'assistant/message').map(e => `${e.data.turn}:${e.data.step}`));
  const workspaceParts = new Map(events.flatMap(event => event.type === 'assistant/message'
    ? event.data.message.content.flatMap((block, part) => block.type === 'tool-call'
      ? [[`${event.data.turn}:${event.data.step}:${block.id}`, part] as const] : []) : []));
  const liveText = new Map<string, {attempt: string; assembler: ReturnType<typeof assembleAssistantStream>; parts: AssistantText[]}>();
  const finals = new Set<string>();
  const calls = new Set<string>();
  const pageCalls = new Set<string>();
  const previewClosures = new Map<string, 'closed' | 'close-requested'>();
  const fileCalls = new Map<string, {name:string;open:boolean;args:string}>();
  const pending = new Map<string, { turn: number; query?: string; kind?: 'find' | 'read'; sourceId?: string }>();
  let activeTurn: number | undefined;
  let activeStep: number | undefined, thinkingInProgress = false;
  let modelRetry: (ModelRetryProgress & {retryId: string; step: number}) | undefined;
  let writingInProgress = false;
  let compactionId: string | undefined, browserTask: { sourceId?: string } | undefined;
  let navigationCount = 0;
  const currentTools = new Map<string, ToolProgressDetails & { name: string; navigationCount?: number; skill?: string; workspaceApproved?: boolean; approvalNotGranted?: boolean }>();
  // Live arguments are model preparation, not a dispatched tool or a file receipt.
  const preparingTools=new Map<number,string|undefined>();
  let preparingAttempt:string|undefined;
  const retiredPreparingAttempts=new Set<string>();
  const clearToolPreparation=()=>{if(preparingAttempt!==undefined)retiredPreparingAttempts.add(preparingAttempt);preparingAttempt=undefined;preparingTools.clear();};
  const workspaceApprovals = new Map<string, string>(), loadedSkills = new Set<string>();
  let hasCurrentContext = false;
  const editedTurns = new Set<number>();
  const turn = (id: number) => {
    let row = turns.get(id);
    if (!row) { row = { kind: 'turn', key: `turn:${id}`, turn: id, ended: false, notice: '', answers: [], evidence: { searches: [] },
      ...inputs.regenerations.has(id) ? { rootTurn: inputs.regenerations.get(id)!.rootTurn } : {} }; turns.set(id, row); rows.push(row); }
    return row;
  };
  const addQuestion = (id: string, content: readonly { type: string; text?: string; attachment?: unknown }[], requestId?: unknown) => {
    if (accepted.has(id)) return;
    const rawText = textOf(content), command = continuationLabel(rawText);
    const quote = quotedQuestion(rawText);
    const images = content.filter(block => block.type === 'image' && block.attachment !== null && typeof block.attachment === 'object')
      .map(block => block.attachment as ImageAttachmentRef);
    const files = content.flatMap(block => { const file = block.type === 'file' ? fileReference(block.attachment) : undefined; return file ? [file] : []; });
    const ready = publishedImages.get(id) ?? [];
    accepted.add(id); rows.push({ kind: 'user', key: `user:${id}`, text: command ?? quote.question, selections: quote.selections, ...command ? {command: true as const} : {},
      ...typeof requestId === 'string' ? { requestId } : {},
      ...images.length ? { images, imageMaterialReady: images.every(image => validImageReference(image) && ready.some(value => sameImageReference(value, image))) } : {},
      ...files.length ? { files } : {} });
  };
  const question = (message: { id: string; source: { kind: string; rpcId?: unknown }; content: readonly { type: string; text?: string; attachment?: unknown }[] }) => {
    if (message.source.kind === 'user') addQuestion(message.id, message.content, message.source.rpcId);
  };
  for (const event of events) {
    if (event.type === 'tool/call') fileCalls.set(`${event.data.turn}:${event.data.step}:${event.data.callId}`,
      {name:event.data.name,args:event.data.arguments,open:isWorkspaceOpenCall(event.data.name,event.data.arguments)});
    if (event.type === 'tool/result') {
      const call = fileCalls.get(`${event.data.turn}:${event.data.step}:${event.data.message.toolCallId}`),name=call?.name;
      if (name === 'browser_workspace_close' && call && !event.data.message.isError) {
        try {
          const ids = JSON.parse(call.args)?.target_ids;
          if (Array.isArray(ids) && ids.every(id => typeof id === 'string')) {
            const receipt = parseBrowserTabsCloseReceipt(JSON.parse(textOf(event.data.message.content)), ids);
            for (const {sourceId, status} of receipt.results) {
              if (previewClosures.get(sourceId) === 'closed') continue;
              if (status === 'closed' || status === 'close-requested') previewClosures.set(sourceId, status);
              else previewClosures.delete(sourceId);
            }
          }
        } catch { /* An unverified close must not remove a usable preview. */ }
      }
      if (name === 'browser_workspace' || name === 'browser_workspace_action' || name === 'browser_workspace_observe' || name === 'browser_workspace_hover' || name === 'browser_workspace_screenshot') {
        const targets = event.data.message.isError ? returnedWorkspaceTargets(event,call?.args??'') : workspaceResultTargets(event.data.message.content ?? [],event.data.meta,call?.open);
        if (targets.length) {
          let inventory = false, verifiedRead: PageReadingDisplay | undefined;
          if (!event.data.message.isError && name === 'browser_workspace' && call && call.args.length <= 8192) {
            try {
              const args = JSON.parse(call.args);
              inventory = args?.operation === 'list';
              const read = args?.operation === 'read' && pageReadingDisplay(event.data.meta);
              if (read && read.operation === 'read' && read.snippet.trim() && read.sourceId === args.target_id &&
                  targets.length === 1 && targets[0] === read.sourceId) {
                const receipt = JSON.parse(textOf(event.data.message.content));
                if (receipt.operation === 'read' && receipt.documentId === read.documentId && receipt.url === read.url &&
                    typeof receipt.view?.text === 'string' && receipt.view.text.startsWith(read.snippet) &&
                    receipt.view.contentVersion === read.contentVersion) {
                  verifiedRead = read;
                  (turn(event.data.turn).evidence.reads ??= []).push(read);
                }
              }
            } catch { /* No evidence from malformed or legacy calls. */ }
          }
          if (!inventory) for (const id of targets) previewClosures.delete(id);
          (turn(event.data.turn).workspaceSteps ??= []).push({step: event.data.step, inventory, read: verifiedRead,
            part: workspaceParts.get(`${event.data.turn}:${event.data.step}:${event.data.message.toolCallId}`), targetIds: targets});
        }
      }
      const files = name ? toolResultFiles(event.data, name) : [];
      const images = name ? toolPublicImages(event.data, name) : [];
      if (images.length) (turn(event.data.turn).images ??= []).push(...images.map(image => ({...image, callId: event.data.message.toolCallId, step: event.data.step})));
      if (files.length) (turn(event.data.turn).files ??= []).push(...files.map(file => ({ ...file, callId: event.data.message.toolCallId, step: event.data.step })));
    }
    // A view of accepted tool activity, never a task-completion decision.
    if (event.type === 'tool/call' && event.data.turn === activeTurn) {
      clearToolPreparation();
      writingInProgress = false;
      const key = `${event.data.turn}:${event.data.step}:${event.data.callId}`;
      let skill: string | undefined;
      if (event.data.name === 'skill') try {
        const args = JSON.parse(event.data.arguments);
        if (typeof args.name === 'string') skill = skillLabel(args.name);
      } catch { /* The official tool owns invalid arguments. */ }
      const navigation = event.data.name === PLAYWRIGHT_WORKSPACE_TOOL_PREFIX + 'browser_navigate';
      currentTools.set(key, { name: event.data.name, skill, ...toolProgressDetails(event.data.arguments),
        ...navigation ? {navigationCount: ++navigationCount} : {} });
      if (BROWSER_ACTION_TOOLS.has(event.data.name))
        browserTask = toolProgressDetails(event.data.arguments);
    } else if (event.type === 'approval/asked' && event.data.toolName.startsWith(PLAYWRIGHT_WORKSPACE_TOOL_PREFIX)) {
      const key = `${activeTurn}:${activeStep}:${event.data.callId}`;
      if (currentTools.get(key)?.name === event.data.toolName) workspaceApprovals.set(event.data.id, key);
    } else if (event.type === 'approval/decided') {
      const key = workspaceApprovals.get(event.data.id);
      workspaceApprovals.delete(event.data.id);
      const tool = key === undefined ? undefined : currentTools.get(key);
      if (tool) {
        tool.workspaceApproved = event.data.outcome === 'allowed-once';
        tool.approvalNotGranted = event.data.outcome !== 'allowed-once';
      }
    } else if (event.type === 'tool/result' && event.data.turn === activeTurn) {
      const key = `${event.data.turn}:${event.data.step}:${event.data.message.toolCallId}`, tool = currentTools.get(key);
      if (tool?.workspaceApproved && event.data.message.isError && event.data.error?.code === 'TOOL_OUTCOME_UNKNOWN') {
        turn(activeTurn).notice = uiText('browser.approvedUnknown');
        actionNoticeKeys.add(key);
      }
      if (tool?.skill && !event.data.message.isError) loadedSkills.add(tool.skill);
      if (tool?.name === 'mcp__firecrawl-public__firecrawl_scrape' && !isToolCancellation(event.data.error?.code)) {
        const outcome = publicReadOutcome(event.data.message), evidence = turn(activeTurn).evidence;
        if (outcome === 'failed') {
          evidence.pageReadFailed = true;
          if (tool.hostname && !(evidence.failedReadHosts ??= []).includes(tool.hostname)) evidence.failedReadHosts.push(tool.hostname);
        } else if (outcome === 'unknown') {
          evidence.pageReadUnknown = true;
          if (tool.hostname && !(evidence.unknownReadHosts ??= []).includes(tool.hostname)) evidence.unknownReadHosts.push(tool.hostname);
        }
      }
      if (tool && BROWSER_ACTION_TOOLS.has(tool.name) && !event.data.message.isError) try {
        const result = JSON.parse(textOf(event.data.message.content));
        if (result.inputStopped === true) {
          const legacySubmitRefusal = result.status === 'requires-user' && result.policyReason === 'submit-control';
          if (tool.name === 'browser_action' && result.approvalOutcome === 'rejected' && result.submissionDispatch === 'not-sent'
              && (result.status === 'submission-rejected' || legacySubmitRefusal)) {
            turn(activeTurn).actionNotice = uiText('browser.submissionDenied');
            actionNoticeKeys.add(key);
          } else if (legacySubmitRefusal) {
            const row = turn(activeTurn);
            row.actionNotice ??= uiText('browser.manualSubmission');
            actionNoticeKeys.add(key);
          }
        }
      } catch { /* Only an actual structured result supplies operation facts. */ }
      currentTools.delete(key);
    }
    if (event.type === 'turn/start') {
      if (Number.isFinite(event.time) && !turnStarts.has(event.data.turn)) turnStarts.set(event.data.turn, event.time);
      clearToolPreparation();retiredPreparingAttempts.clear();
      activeTurn = event.data.turn; activeStep = undefined; thinkingInProgress = false; hasCurrentContext = false;
      modelRetry = undefined;
      writingInProgress = false; compactionId = undefined; browserTask = undefined; navigationCount = 0; currentTools.clear(); workspaceApprovals.clear(); loadedSkills.clear();
      // A claimed regeneration is already a new answer version before its first token.
      if (inputs.regenerations.has(activeTurn)) turn(activeTurn);
    }
    else if (event.type === 'compaction/start' && activeTurn !== undefined && (event.data.turn === activeTurn || event.data.turn === null)) {
      clearToolPreparation();
      compactionId = event.data.compactionId; writingInProgress = false; thinkingInProgress = false;
    }
    else if (event.type === 'compaction/end' && event.data.compactionId === compactionId) compactionId = undefined;
    else if (event.type === 'step/start' && event.data.turn === activeTurn && (activeStep === undefined || event.data.step >= activeStep)) { activeStep = event.data.step; modelRetry = undefined; thinkingInProgress = false; writingInProgress = false; clearToolPreparation(); }
    else if (event.type === 'llm/retry' && event.data.turn === activeTurn && event.data.step === activeStep) {
      clearToolPreparation();
      modelRetry = {phase: 'waiting', retryId: String(event.data.retryId), step: event.data.step, retry: event.data.retry,
        ...event.data.mode === 'normal' ? {maxRetries: event.data.maxRetries} : {}, code: event.data.failure.code};
      thinkingInProgress = false; writingInProgress = false;
      turn(event.data.turn).settlingStep = undefined;
    }
    else if (event.type === 'llm/retry-started' && event.data.turn === activeTurn && event.data.step === activeStep
      && modelRetry?.retryId === event.data.retryId && modelRetry.retry === event.data.retry) {
      modelRetry = {...modelRetry, phase: 'requesting'};
    }
    else if (event.type === 'agent/inbox/spliced') {
      // Admission to a running step/turn, not mere receipt in the Host Inbox.
      // A claim stays visible if prompt assembly fails before user/message.
      for (const message of inputs.claimEvents.get(event.seq) ?? []) question(message);
    }
    else if (event.type === 'user/message') {
      const historical = publications.get(Number(event.seq));
      if (historical?.source.claimSeq !== undefined && historical.source.originalInput.kind === 'rpc') {
        // Presentation of the original human identity only. Do not turn this
        // publication into a new consumption or reassign the current turn.
        addQuestion(historical.source.originalId, historical.content, historical.source.originalInput.id);
      }
      // This Host message is admitted in the next step only when Done raced
      // final generation. Only its immediately preceding reply is provisional.
      const source = event.data.source;
      if (source.kind === 'aegis-workspace-control-return' && source.turn === activeTurn &&
          activeStep !== undefined && settled.has(`${source.turn}:${activeStep - 1}`)) {
        const steps = supersededReplies.get(source.turn) ?? new Set<number>();
        steps.add(activeStep - 1);
        supersededReplies.set(source.turn, steps);
      }
      const sharing = readTaskTabSharingFact(event.data.source);
      if (sharing && turns.has(sharing.turn)) {
        const notice = uiText(sharing.reason === 'limit' ? 'sharing.limitReached' : 'sharing.autoUnconfirmed'), key = `sharing:${sharing.turn}:${sharing.reason}`;
        if (!actionNoticeKeys.has(key)) {
          const row = turn(sharing.turn);
          row.actionNotice = [row.actionNotice, notice].filter(Boolean).join(' '); actionNoticeKeys.add(key);
        }
      }
      const budget = toolBudgetSource(event.data.source);
      if (budget) { turn(budget.turn); budgetReasons.set(budget.turn, budget.reason); }
      if (activeTurn !== undefined && event.data.source.kind === 'skill-invocation' && event.data.source.form === 'instructions')
        loadedSkills.add(skillLabel(event.data.source.name));
      if (activeTurn !== undefined && editOrigin(event.data.source)) editedTurns.add(activeTurn);
      const regeneration = regenerationSource(event.data.source);
      if (regeneration && activeTurn !== undefined) {
        const row = turn(activeTurn); row.rootTurn = regeneration.rootTurn;
        const previousTurn = turns.get(regeneration.rootTurn);
        row.actionNotice = previousTurn?.actionNotice;
        const previous = previousTurn?.evidence;
        if (previous) row.evidence = { searches: [...previous.searches], ...previous.reads ? { reads: [...previous.reads] } : {},
          ...previous.pageReadFailed ? { pageReadFailed: true } : {}, ...previous.pageReadUnknown ? {pageReadUnknown: true} : {},
          ...previous.unknownReadHosts ? {unknownReadHosts: [...previous.unknownReadHosts]} : {}, ...previous.failedReadHosts ? { failedReadHosts: [...previous.failedReadHosts] } : {}, ...previous.browser ? { browser: { ...previous.browser,
          scopeNote: [uiText('answer.retrySnapshot'), previous.browser.scopeNote].filter(Boolean).join(' ') } } : {} };
      }
      // A server capture receipt can accompany the real user message. Keep its
      // original question row/order; do not turn provenance into another prompt.
      if (!isRuntimeContextSource(event.data.source)) question(event.data);
      {
        const notice = browserContextNotice(event.data.source);
        if (activeTurn !== undefined && notice) {
          hasCurrentContext = true;
          // No empty "not shared" card on every ordinary chat turn.
          if (notice.pages?.length || notice.invalid || notice.unavailable) turn(activeTurn).evidence.browser = editedTurns.has(activeTurn)
            ? { ...notice, scopeNote: [uiText('question.editSnapshot'), notice.scopeNote].filter(Boolean).join(' ') } : notice;
        }
      }
    } else if (event.type === 'image/offload' && activeTurn !== undefined && event.data.targets.length) {
      // The event has no turn field. Group its notice with the active turn in this view;
      // official image refs and the model projection remain owned by DSH.
      turn(activeTurn).imageNotice = uiText('image.historyOnly');
    } else if (event.type === 'assistant/message') {
      if(event.data.turn===activeTurn&&(activeStep===undefined||event.data.step>=activeStep))clearToolPreparation();
      if (event.data.turn === activeTurn && (activeStep === undefined || event.data.step >= activeStep)) { writingInProgress = false; modelRetry = undefined; }
      if (event.data.turn === activeTurn && (activeStep === undefined || event.data.step >= activeStep)) thinkingInProgress = false;
      const key = `assistant:${event.data.turn}:${event.data.step}`;
      turn(event.data.turn).answers.push(...assistantTextParts(event.data.message.content, key, event.data.step));
    } else if (event.type === 'assistant/attempt') {
      if(event.data.turn===activeTurn&&(activeStep===undefined||event.data.step>=activeStep))clearToolPreparation();
      if (event.data.turn === activeTurn && (activeStep === undefined || event.data.step >= activeStep)) thinkingInProgress = false;
      const key = `${event.data.turn}:${event.data.step}` as const;
      if (!settled.has(key) && attempts.get(key) === event) {
        if (failedTurns.has(event.data.turn)) {
          // Recover display-only text from the final failed attempt; never tools or reasoning.
          turn(event.data.turn).answers.push(...assistantTextParts(
            assembleAssistantStream(event.data.stream).interruptedBlocks(), `assistant:${key}`, event.data.step, false));
        } else if (event.data.turn === activeTurn) {
          // The official Client can retire transient chunks before the turn result arrives.
          turn(event.data.turn).settlingStep = event.data.step;
        }
      }
    } else if (event.type === 'assistant/live-chunk' && !settled.has(`${event.data.turn}:${event.data.step}`)
      && !(failedTurns.has(event.data.turn) && attempts.has(`${event.data.turn}:${event.data.step}`))) {
      const chunk = event.data.chunk;
      const liveAttempt=`${event.data.turn}:${event.data.step}:${event.data.attemptId}`;
      if(retiredPreparingAttempts.has(liveAttempt))continue;
      const row = turns.get(event.data.turn);
      if (row?.settlingStep === event.data.step) row.settlingStep = undefined;
      if (event.data.turn === activeTurn && (activeStep === undefined || event.data.step >= activeStep)) {
        if(activeStep!==event.data.step||preparingAttempt!==undefined&&preparingAttempt!==liveAttempt)clearToolPreparation();
        preparingAttempt=liveAttempt;
        activeStep = event.data.step;
        modelRetry = undefined;
        if(chunk.type==='block-start'&&chunk.blockType==='tool-call'){preparingTools.set(chunk.index,undefined);writingInProgress=false;}
        else if(chunk.type==='tool-call-delta'){preparingTools.set(chunk.index,chunk.name??preparingTools.get(chunk.index));writingInProgress=false;}
        else if(chunk.type==='block-end'&&chunk.block.type==='tool-call')preparingTools.delete(chunk.index);
        else if(chunk.type==='finish')clearToolPreparation();
        if (chunk.type === 'reasoning-delta' && chunk.text) thinkingInProgress = true;
        else if (chunk.type === 'text-delta' && chunk.text || chunk.type === 'block-start' && chunk.blockType !== 'reasoning'
          || chunk.type === 'tool-call-delta' || chunk.type === 'finish' || chunk.type === 'block-end' && chunk.block.type === 'reasoning') thinkingInProgress = false;
      }
      if (chunk.type === 'text-delta' && event.data.turn === activeTurn) writingInProgress = true;
      const stepKey = `${event.data.turn}:${event.data.step}`;
      let live = liveText.get(stepKey);
      if (!live || live.attempt !== liveAttempt) {
        live = {attempt: liveAttempt, assembler: assembleAssistantStream([]), parts: []}; liveText.set(stepKey, live);
      }
      live.assembler.push(chunk);
      try {live.parts = assistantTextParts(live.assembler.blocks(), `live:${liveAttempt}`, event.data.step);}
      catch { /* Keep this attempt's last valid projection until the unknown block closes; never renumber filtered blocks. */ }
      const answerRow = turn(event.data.turn);
      // Replace only this step's transient projection, including a retired retry.
      answerRow.answers = answerRow.answers.filter(answer => answer.step !== event.data.step || !answer.key.startsWith('live:'));
      answerRow.answers.push(...live.parts);
    } else if (event.type === 'tool/call' && ['find_in_page', 'read_page'].includes(event.data.name)) {
      if (event.data.turn === activeTurn) thinkingInProgress = false;
      const key = `${event.data.turn}:${event.data.step}:${event.data.callId}`; pageCalls.add(key);
      if (event.data.turn === activeTurn && !turns.get(event.data.turn)?.ended) pending.set(key, { turn: event.data.turn,
        kind: event.data.name === 'find_in_page' ? 'find' : 'read', query: searchLabel(event.data.arguments), ...toolProgressDetails(event.data.arguments) });
    } else if (event.type === 'tool/result' && pageCalls.has(`${event.data.turn}:${event.data.step}:${event.data.message.toolCallId}`)) {
      pending.delete(`${event.data.turn}:${event.data.step}:${event.data.message.toolCallId}`);
      const evidence = turn(event.data.turn).evidence;
      const display = event.data.message.isError ? undefined : pageReadingDisplay(event.data.meta);
      if (display) (evidence.reads ??= []).push(display);
      else if (!isToolCancellation(event.data.error?.code)) {
        if (event.data.message.isError) evidence.pageReadFailed = true;
        else evidence.pageReadUnknown = true;
      }
    } else if (event.type === 'tool/call' && event.data.name === 'web_search') {
      if (event.data.turn === activeTurn) thinkingInProgress = false;
      const key = `${event.data.turn}:${event.data.step}:${event.data.callId}`;
      calls.add(key);
      if (event.data.turn === activeTurn && !turns.get(event.data.turn)?.ended) {
        pending.set(key, { turn: event.data.turn, query: searchLabel(event.data.arguments) });
      }
    } else if (event.type === 'tool/result' && calls.has(`${event.data.turn}:${event.data.step}:${event.data.message.toolCallId}`)) {
      const id = `${event.data.turn}:${event.data.step}:${event.data.message.toolCallId}`; pending.delete(id);
      const display = searchDisplay(event.data.meta, event.time, event.data.message.isError ? event.data.error?.code || 'search-failed' : undefined)
        ?? searchDisplay(undefined, event.time, 'invalid-source-record');
      if (display) turn(event.data.turn).evidence.searches.push({ key: id, display });
    } else if (event.type === 'turn/end') {
      if(event.data.turn===activeTurn){clearToolPreparation();currentTools.clear();workspaceApprovals.clear();}
      if (event.data.turn === activeTurn) {thinkingInProgress = false; modelRetry = undefined;}
      if (event.data.reason.kind === 'completed' && hasAnswerText(turns.get(event.data.turn))) finals.add(`turn:${event.data.turn}`);
      for (const [id, owner] of pending) if (owner.turn === event.data.turn) {
        pending.delete(id);
        if (owner.kind) { turn(event.data.turn).evidence.pageReadUnknown = true; continue; }
        const display = searchDisplay(undefined, event.time, 'search-interrupted');
        if (display) turn(event.data.turn).evidence.searches.push({ key: id, display });
      }
      // End facts belong in their turn, including a failure before any text.
      // Do not replay raw provider details or include this UI note in answer copy.
      const row = turn(event.data.turn);
      const started = turnStarts.get(event.data.turn);
      if (started !== undefined && Number.isFinite(event.time) && event.time >= started) row.elapsedMs = event.time - started;
      row.ended = true; row.endKind = event.data.reason.kind; row.endSeq = Number(event.seq); row.settlingStep = undefined;
      switch (event.data.reason.kind) {
        case 'completed': row.notice ||= !hasAnswerText(row) ? uiText('answer.noText') : ''; break;
        case 'error': {
          const code = event.data.reason.error?.code;
          row.notice = code === BROWSER_FINAL_TOOL_CALL
            ? [row.notice, uiText('answer.finalizationFailed')].filter(Boolean).join(' ')
            : modelFailureNotice(code, event.data.reason.error?.message);
          break;
        }
        case 'aborted': row.notice ||= event.data.reason.reason?.kind === 'hook'
          && event.data.reason.reason.reason === PUBLIC_RESEARCH_TIMEOUT_REASON
          ? uiText('search.timeLimit')
          : event.data.reason.reason?.kind === 'hook' && event.data.reason.reason.reason === INTERJECTION_REASON
          ? ''
          : event.data.reason.reason?.kind === 'hook'
          && event.data.reason.reason.reason === 'aegis-browser-executor-retired'
          ? uiText('browser.incomplete') : uiText('answer.stopped'); break;
        // The official reason covers any capped step, not necessarily the last.
        case 'max-tokens': row.notice = hasAnswerText(row)
          ? uiText('answer.truncated')
          : uiText('answer.emptyAtLimit'); break;
        case 'blocked': row.notice = uiText('answer.cannotContinue'); break;
        case 'interrupted': row.notice ||= uiText('answer.interrupted'); break;
        default: row.notice = uiText('answer.interrupted');
      }
      if (activeTurn === event.data.turn) activeTurn = undefined;
    }
  }
  // Keep the original events. If continuation fails, is cancelled or ends
  // without a replacement, retain the last available explanation.
  for (const [id, steps] of supersededReplies) {
    const row = turns.get(id);
    if (!row) continue;
    const replaced = row.endKind === 'completed' && row.answers.some(a =>
      a.step !== undefined && a.step > Math.max(...steps) && settled.has(`${id}:${a.step}`) && a.text.trim());
    if (!row.ended || replaced) row.answers = row.answers.filter(a => a.step === undefined || !steps.has(a.step));
  }
  for (const [id, reason] of budgetReasons) {
    const row = turn(id);
    if (row.endKind === 'max-tokens' && hasAnswerText(row)) {
      row.notice = uiText('progress.continueInterrupted');
      continue;
    }
    row.budgetNotice = reason === 'context-budget' ? uiText('action.contextExhausted')
      : uiText(row.ended ? 'progress.stepLimit' : 'progress.organizing');
  }
  // The same formal fold owns record state and pending approval identity.
  const execution = projectExecutionFacts(events, options.live ? activeTurn : undefined,options.fields,activeStep);
  const declined = new Set((activeTurn === undefined ? [] : execution.records.get(activeTurn) ?? [])
    .filter(record => record.state === 'not-approved' && !record.settled).map(record => record.key));
  // A rejected Native continuation is still an outstanding tool, not an active
  // search. Exclude only its exact key from progress; retain pending/evidence.
  const activeSearches = [...pending].filter(([key, call]) => call.turn === activeTurn && !call.kind && !declined.has(key)).map(([, call]) => call);
  const activeReads = [...pending.values()].filter(call => call.turn === activeTurn && call.kind);
  const pages = activeTurn === undefined ? undefined : turns.get(activeTurn)?.evidence.browser?.pages;
  const readCount = new Set((activeTurn === undefined ? [] : turns.get(activeTurn)?.evidence.reads ?? [])
    .filter(read => read.operation === 'read' && read.endOffset > read.offset)
    .map(read => `${read.sourceId}:${read.documentId}:${read.contentVersion}:${read.offset}:${read.endOffset}`)).size;
  // A received snapshot proves available material, never an in-flight native read.
  const progressFacts = {pages, searches: activeSearches, reads: activeReads,
    tools: [...currentTools].map(([key, tool]) => declined.has(key) ? {...tool, approvalNotGranted: true} : tool),
    awaitingApproval: [...execution.pendingApprovalKeys].some(key => currentTools.has(key)), readSources: activeTurn === undefined ? undefined : turns.get(activeTurn)?.evidence.reads, readCount,
    modelPending: activeStep !== undefined, modelRetry, preparingTools: [...preparingTools.values()],
    thinking: thinkingInProgress, compacting: compactionId !== undefined, browserTask, hasContext: hasCurrentContext};
  let progressPhase = taskProgressPhase(progressFacts);
  let progressText = activeTurn === undefined ? '' : turns.get(activeTurn)?.budgetNotice && !modelRetry
    ? budgetReasons.get(activeTurn) === 'step-budget' ? uiText('progress.organizing')
      : turns.get(activeTurn)!.budgetNotice + uiText('progress.consolidating') : taskProgress(progressFacts);
  if (progressPhase === 'model' && execution.received && !writingInProgress && activeTurn !== undefined && !turns.get(activeTurn)?.budgetNotice)
    progressText = uiText(execution.received);
  for (const [id, operations] of execution.records) {
    const row = turn(id); row.operations = operations;
    if (id === activeTurn && !row.budgetNotice && ['tool', 'search', 'read'].includes(progressPhase)) {
      const pendingGroups = compactExecutionGroups(operations).filter(group => group.records.every(operation => operation.state === 'running'));
      if (pendingGroups.length === 1 && pendingGroups[0]!.records.length > 1) {
        const group = pendingGroups[0]!, category = group.records[0]!.category;
        if (category) {progressPhase = category; progressText = executionGroupText(group);}
      }
    }
  }
  const ordered = orderTranscriptRows(rows, events, activeTurn, inputs);
  // Retire the card, not just its last ID. Otherwise an unrelated tab takes its place.
  if (previewClosures.size) for (const row of ordered.rows) {
    if (row.kind !== 'turn') continue;
    const id = row.workspaceTargets?.at(-1);
    if (!id) continue;
    const status = previewClosures.get(id);
    if (status === 'close-requested') row.workspaceCloseRequested = true;
    if (status === 'closed') {
      row.workspaceTargets = undefined;
      row.workspacePreviewStep = row.workspacePreviewPart = undefined;
    }
  }
  // Steering splits a formal turn into user-owned segments. Generate operation
  // history only after that split, so an old unresolved action stays with its
  // own question instead of being copied onto a later, recovered segment.
  // This is diagnostic history of individual attempts, not the task outcome.
  // Normal chat keeps the same operation facts and explicit user-action
  // notices, while exports/diagnostics can retain this detailed prose.
  for (const row of ordered.rows) if (options.includeOperationHistory !== false && row.kind === 'turn') {
    const notices = (row.operations ?? []).filter(operation => !actionNoticeKeys.has(operation.key) && !operation.readOnly && !operation.resolved
      && (operation.state === 'not-dispatched' ? row.ended && !operation.resolved
        : ['failed', 'unknown', 'not-approved'].includes(operation.state) && (operation.settled || row.ended))).map(operation => operation.text);
    if (notices.length) row.actionNotice = [row.actionNotice,
      uiText('action.record', {'0': [...new Set(notices)].join(' ')})].filter(Boolean).join(' ');
  }
  return { rows: ordered.rows.filter(row => row.key === ordered.activeRowKey || row.kind === 'user' || row.rootTurn !== undefined && !row.ended || row.notice || row.imageNotice || row.actionNotice || row.budgetNotice || row.files?.length || row.images?.length || row.operations?.length || hasAnswerText(row) || row.settlingStep !== undefined || row.evidence.browser || row.evidence.searches.length || row.evidence.reads?.length || row.evidence.pageReadFailed || row.evidence.pageReadUnknown),
    activeRowKey: ordered.activeRowKey, finals, hasCurrentContext, activeTurn, progressText, progressPhase, searchInProgress: activeSearches.length > 0, thinkingInProgress,
    pageReadingInProgress: activeReads.length > 0 || [...currentTools.values()].some(tool => tool.name === 'mcp__firecrawl-public__firecrawl_scrape'),
    activeHasText: hasAnswerText(ordered.rows.find((row): row is Extract<TranscriptRow, {kind:'turn'}> => row.kind === 'turn' && row.key === ordered.activeRowKey)), writingInProgress,
    loadedSkills: activeTurn === undefined ? [] : [...loadedSkills] };
}

/** Answer versions are a projection of formal regeneration sources, never replacement log entries. */
export function answerVersions(rows: readonly TranscriptRow[], chosen: ReadonlyMap<number, number>) {
  const groups = new Map<number, Extract<TranscriptRow, { kind: 'turn' }>[]>();
  for (const row of rows) if (row.kind === 'turn' && (!row.continued || row.rootTurn !== undefined)) {
    const root = row.rootTurn ?? row.turn; const group = groups.get(root) ?? []; group.push(row); groups.set(root, group);
  }
  const emitted = new Set<number>();
  const output: TranscriptRow[] = [];
  for (const row of rows) {
    if (row.kind !== 'turn' || row.continued && row.rootTurn === undefined) { output.push(row); continue; }
    const root = row.rootTurn ?? row.turn;
    if (emitted.has(root)) continue; emitted.add(root);
    const versions = groups.get(root)!;
    output.push(versions.find(version => version.turn === chosen.get(root)) ?? versions.at(-1)!);
  }
  return { rows: output, groups };
}
