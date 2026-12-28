import { TEXT_DRAFT_LIMITS } from '../text-drafts.ts';
import type { Context } from '@deepseek-ai/cordis';
import { createUserMessage, type ContentBlock, type UserMessage } from '@deepseek-ai/dsh-llm';
import type { SessionEvent, SessionId } from '@deepseek-ai/dsh-session/types';
import type { AttachmentAdmissionPart } from '@deepseek-ai/dsh-attachment';
import { editOrigin } from '../edit-question.ts';
import { regenerationInputs } from '../regeneration.ts';
import { quotedQuestion, selectionPrompt } from '../browser/selection.ts';
import { BROWSER_TURN_SCHEMA, BROWSER_TURN_SECTION, type BrowserTurnPayload } from '../browser/turn-context.ts';
import { BROWSER_EVIDENCE_PROJECTION } from '../browser/turn-context.ts';
import {decodeBrowserModelContext} from '../browser/model-context.ts';
import { capturedBrowserContext } from './browser-context-retention.ts';
import { snapshotContext } from './browser-context.ts';
import { fileReference } from '../files/references.ts';
import { FILE_LIMITS, fileFormat } from '../files/formats.ts';
import { prepareImageAdmission } from './image-admission.ts';

export interface EditQuestionIntent { actionId: string; messageId: string; text: string }
export function editQuestionIntent(value: unknown): EditQuestionIntent | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const v = value as Record<string, unknown>;
  if (Object.keys(v).length !== 3 || !['actionId', 'messageId'].every(key => typeof v[key] === 'string' && /^[A-Za-z0-9_-]{1,160}$/.test(v[key] as string))
    || typeof v.text !== 'string' || v.text.length > TEXT_DRAFT_LIMITS.characters) return;
  return v as unknown as EditQuestionIntent;
}

/** The cut precedes admission, not just user/message: otherwise the old inbox item survives the fork. */
export function editedMaterial(events: readonly SessionEvent[], intent: EditQuestionIntent) {
  const original = events.find(event => event.type === 'user/message' && event.data.id === intent.messageId);
  if (original?.type !== 'user/message' || original.data.source.kind !== 'user') throw new Error('原问题尚未完整保存，请稍后重试。');
  const first = events.find(event => event.type === 'agent/inbox/spliced' && event.data.inserted.some(message => message.id === intent.messageId)
    || event.type === 'user/message' && event.data.id === intent.messageId)!;
  const cut = Number(first.seq) - 1;
  if (regenerationInputs(events.filter(event => Number(event.seq) <= cut)).pending.length) throw new Error('原问题之前还有待处理输入，暂时不能从此处分支。');
  const text = original.data.content.filter(block => block.type === 'text').map(block => block.text).join('');
  const quote = quotedQuestion(text);
  const content: ContentBlock[] = [{ type: 'text', text: selectionPrompt(intent.text, quote.selections) },
    ...original.data.content.filter(block => block.type === 'image' || block.type === 'file').map(block => structuredClone(block))];
  if (!intent.text.trim() && !quote.selections.length && content.length === 1) throw new Error('问题不能为空。');
  return { original: original.data, cut, content };
}

/** Historical page material only. A branch origin never grants access to a live page. */
export function originalBrowserSnapshot(events: readonly SessionEvent[], messageId: string): unknown {
  let turn = -1, originalTurn = -2;
  const snapshots = new Map<number, unknown>();
  for (const event of events) {
    if (event.type === 'turn/start') turn = event.data.turn;
    if (event.type !== 'user/message') continue;
    if (event.data.id === messageId) originalTurn = turn;
    const receipt = capturedBrowserContext(event.data.source, snapshotContext);
    if (receipt) snapshots.set(turn, receipt);
    const source = event.data.source as unknown as { kind: string; form?: string; sections?: { name: string; text: string }[] };
    if (source.kind === 'runtime-context' && source.form === 'snapshot') {
      const section = source.sections?.find(section => section.name === BROWSER_TURN_SECTION);
      if (section) try { const parsed = decodeBrowserModelContext(JSON.parse(section.text));
        if (parsed && parsed.evidenceProjection !== BROWSER_EVIDENCE_PROJECTION) snapshots.set(turn, parsed);
      } catch { /* Invalid material is unavailable. */ }
    }
  }
  return snapshots.get(originalTurn);
}

/** Official sessions own the fork, inbox, attachments and run. No branch database or replay queue. */
export async function editQuestion(host: Context, parentId: SessionId, intent: EditQuestionIntent, signal: AbortSignal,
  beforeFollowup?: (childId: SessionId, signal: AbortSignal) => Promise<'current' | undefined>): Promise<SessionId> {
  const resolved = await host.sessionController.resolveAgent(parentId);
  if (!('agent' in resolved)) throw new Error('原对话暂时无法打开。');
  const parent = resolved.agent;
  return parent.runMaintenance(async maintenance => {
    const active = AbortSignal.any([signal, maintenance]);
    // Recover a lost receipt from the real child input, including cold sessions.
    for (const record of await host.sessionQuery.listSessions(active)) {
      using observed = await host.sessionQuery.observeSession(record.header.id, { signal: active, projectionMode: 'none' });
      for (const message of regenerationInputs(observed.events.filter(event => Number(event.seq) >= Number(observed.inheritedEventCount))).messages.values()) {
        const origin = editOrigin(message.source);
        if (!origin || origin.actionId !== intent.actionId || origin.childSessionId !== observed.header.id) continue;
        const text = quotedQuestion(message.content.filter(block => block.type === 'text').map(block => block.text).join('')).question;
        if (origin.parentSessionId !== parentId || origin.parentMessageId !== intent.messageId || text !== intent.text) throw new Error('这次更新的内容已变化，请重新编辑。');
        return observed.header.id;
      }
    }
    using source = await host.sessionQuery.observeSession(parentId, { signal: active, projectionMode: 'none' });
    const material = editedMaterial(source.events, intent);
    const raw = originalBrowserSnapshot(source.events, intent.messageId) as BrowserTurnPayload | undefined;
    const browserContext = raw?.schema === BROWSER_TURN_SCHEMA ? { status: raw.status, sources: raw.sources,
      ...raw.preparationError ? { preparationError: raw.preparationError } : {},
      ...raw.observationSources ? {observationSources: raw.observationSources} : {},
      ...raw.inputScope ? { inputScope: raw.inputScope } : {} } : undefined;
    if (parent.inbox.nextTurn.length || parent.inbox.nextStep.length) throw new Error('还有待处理的问题，请等待或停止后再编辑。');
    const selection = parent.model.current();
    if (!selection) throw new Error('请先选择可用模型。');
    const files = material.content.filter(block => block.type === 'file').map(block => {
      const file = fileReference(block.attachment);
      if (!file || !fileFormat(file.name) || file.bytes > FILE_LIMITS.bytes) throw new Error('原问题的文件无效或超过限制，请重新上传后发送。');
      return file;
    });
    if (files.length > FILE_LIMITS.count) throw new Error('原问题的文件数量超过限制，请重新上传后发送。');
    for (const block of material.content) if (block.type === 'image') {
      await host.attachments.readImage(block.attachment, active);
    }
    // FileBlock admission preserves references; it does not verify availability
    // or integrity. Drain the official verifier before creating a new branch.
    for (const file of files) {
      let bytes = 0;
      for await (const chunk of host.attachments.readFileStream(file, active)) {
        active.throwIfAborted(); bytes += chunk.byteLength;
        if (bytes > file.bytes || bytes > FILE_LIMITS.bytes) throw new Error('原问题的文件大小无效，请重新上传后发送。');
      }
      active.throwIfAborted();
      if (bytes !== file.bytes) throw new Error('原问题的文件大小无效，请重新上传后发送。');
    }
    const admitted = await host.attachments.admitPromptContent(material.content.flatMap<AttachmentAdmissionPart>(block => block.type === 'text' ? [block]
      : block.type === 'image' ? [{ ...block, encodedBytes: block.attachment.bytes }] : block.type === 'file' ? [block] : []));
    const imageAdmission = await prepareImageAdmission(host,{agent:parent,model:selection,content:admitted,signal:active,requestId:intent.actionId});
    active.throwIfAborted();
    const childId = material.cut < 0 ? (await host.sessionController.create({ cwd: source.header.cwd })).sessionId
      : (await host.sessionController.fork({ sessionId: parentId, atSeq: material.cut, allowMigration: false })).sessionId;
    const target = await host.sessionController.resolveAgent(childId);
    if (!('agent' in target)) throw new Error('新分支暂时无法打开。');
    const child = target.agent;
    await child.runMaintenance(async childMaintenance => {
      active.throwIfAborted(); childMaintenance.throwIfAborted();
      if (child.inbox.nextTurn.length || child.inbox.nextStep.length) throw new Error('新分支已有待处理输入。');
      child.model.select(selection);
      // A fork is saved history, not admission of the edited instruction.
      // Browser identity and fresh request binding must commit first.
      const browserMode = await beforeFollowup?.(childId, active);
      active.throwIfAborted(); childMaintenance.throwIfAborted();
      imageAdmission.validate?.();
      if(JSON.stringify(child.model.current())!==JSON.stringify(selection))throw new Error('新分支的模型已变化，请重试。');
      const message: UserMessage = createUserMessage({ content: admitted, source: { kind: 'user', rpcId: intent.actionId,
        ...imageAdmission.sourceMetadata?{imageAdmission:imageAdmission.sourceMetadata}:{},
        aegisEdit: { actionId: intent.actionId, parentSessionId: parentId, parentMessageId: intent.messageId, cut: material.cut, childSessionId: childId,
          ...browserMode ? {browserMode} : {},
          ...browserContext ? { browserContext } : {} } } });
      child.followup(message);
    });
    return childId;
  });
}
