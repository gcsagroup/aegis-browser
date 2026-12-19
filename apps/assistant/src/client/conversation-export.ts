import {uiText} from '../ui-locale.ts';
import type { SessionBinding } from '@deepseek-ai/dsh-api-session-controller/client';
import { answerVersions, observedFields, projectTranscript, type TranscriptEvent, type TranscriptRow } from './transcript.ts';
import {assistantText} from './assistant-text.ts';

/** Visible user materials only; no wire envelope, hidden context or image bytes. */
export function userMessageText(row: Extract<TranscriptRow, { kind: 'user' }>): string {
  return [row.text, ...row.selections.map(quote => `> ${uiText('quote.named', {0: quote.document.title || quote.document.url})}\n> ${uiText('export.source', {0: quote.document.url})}\n${quote.text.split('\n').map(line => `> ${line}`).join('\n')}`),
    ...(row.images ?? []).map(image => uiText('export.image', {0: image.name || uiText('image.name')})), ...(row.files ?? []).map(file => uiText('export.attachment', {0: file.name}))].filter(Boolean).join('\n\n');
}

export function conversationText(events: readonly TranscriptEvent[], chosen: ReadonlyMap<number, number> = new Map(), fields?: ReturnType<typeof observedFields>): string {
  const { rows } = answerVersions(projectTranscript(events, {fields}).rows, chosen);
  return rows.map(row => {
    if (row.kind === 'user') return `## ${uiText('export.user')}\n\n${userMessageText(row)}`;
    const links = new Map<string, string>();
    for (const page of row.evidence.browser?.pages ?? []) links.set(page.url, page.title || page.url);
    for (const read of row.evidence.reads ?? []) links.set(read.url, read.title || read.url);
    for (const search of row.evidence.searches) for (const source of search.display.sources) links.set(source.url, source.title || source.url);
    const sources = [...links].map(([url, title]) => `- ${title}：${url}`).join('\n');
    return [`## ${uiText('export.assistant')}`, assistantText(row.answers), ...(row.files ?? []).map(item => uiText('export.generatedFile', {0: item.file.name})), row.actionNotice, row.imageNotice, row.budgetNotice, row.notice,
      sources ? `${row.processScope ? uiText('export.turnProcess') : uiText('export.turnSources')}\n${sources}` : ''].filter(Boolean).join('\n\n');
  }).join('\n\n---\n\n');
}

/** Read the complete official log at one fixed cut; never activate, replay or mutate it. */
export async function readConversationText(binding: SessionBinding, chosen: ReadonlyMap<number, number>, signal: AbortSignal): Promise<string> {
  let cut: number | undefined = binding.eventSource.getSnapshot().entries.findLast(entry => entry.type === 'event')?.event.seq;
  const fields = observedFields(binding);
  let before: number | undefined;
  const events: TranscriptEvent[] = [];
  while (true) {
    signal.throwIfAborted();
    const result = await binding.ctx.remote.session.page({ address: { kind: 'session', sessionId: binding.sessionId }, maxMessages: 500,
      ...cut !== undefined ? { throughSeq: cut } : {}, ...before !== undefined ? { beforeSeq: before } : {} }, signal);
    if (!result.ok) throw new Error(uiText('chat.incompleteHistory'));
    const page = result.value;
    if (cut !== undefined && page.cursor !== cut) throw new Error(uiText('chat.historyMoved'));
    cut = page.cursor;
    // Official RPC pages carry current Host events; the public wire type also
    // permits future ignorable names, which the transcript projector ignores.
    const chunk = page.records.map(record => record.event as TranscriptEvent);
    events.unshift(...chunk);
    if (!page.hasMore) break;
    const next = chunk[0]?.seq;
    if (next === undefined || before !== undefined && next >= before) throw new Error(uiText('chat.incompleteHistory'));
    before = Number(next);
  }
  return conversationText(events, chosen, fields);
}
