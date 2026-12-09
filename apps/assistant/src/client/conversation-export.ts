import type { SessionBinding } from '@deepseek-ai/dsh-api-session-controller/client';
import { answerVersions, projectTranscript, type TranscriptEvent, type TranscriptRow } from './transcript.ts';
import {assistantText} from './assistant-text.ts';

/** Visible user materials only; no wire envelope, hidden context or image bytes. */
export function userMessageText(row: Extract<TranscriptRow, { kind: 'user' }>): string {
  return [row.text, ...row.selections.map(quote => `> 引用：${quote.document.title || quote.document.url}\n> 来源：${quote.document.url}\n${quote.text.split('\n').map(line => `> ${line}`).join('\n')}`),
    ...(row.images ?? []).map(image => `[图片：${image.name || '图片'}]`), ...(row.files ?? []).map(file => `[附件：${file.name}]`)].filter(Boolean).join('\n\n');
}

export function conversationText(events: readonly TranscriptEvent[], chosen: ReadonlyMap<number, number> = new Map()): string {
  const { rows } = answerVersions(projectTranscript(events).rows, chosen);
  return rows.map(row => {
    if (row.kind === 'user') return `## 用户\n\n${userMessageText(row)}`;
    const links = new Map<string, string>();
    for (const page of row.evidence.browser?.pages ?? []) links.set(page.url, page.title || page.url);
    for (const read of row.evidence.reads ?? []) links.set(read.url, read.title || read.url);
    for (const search of row.evidence.searches) for (const source of search.display.sources) links.set(source.url, source.title || source.url);
    const sources = [...links].map(([url, title]) => `- ${title}：${url}`).join('\n');
    return ['## 助手', assistantText(row.answers), ...(row.files ?? []).map(item => `[生成文件：${item.file.name}]`), row.actionNotice, row.imageNotice, row.budgetNotice, row.notice,
      sources ? `${row.processScope ? '本轮过程资料（包括插话前后，不表示答案逐项引用）' : '本轮资料（不表示答案逐项引用）'}：\n${sources}` : ''].filter(Boolean).join('\n\n');
  }).join('\n\n---\n\n');
}

/** Read the complete official log at one fixed cut; never activate, replay or mutate it. */
export async function readConversationText(binding: SessionBinding, chosen: ReadonlyMap<number, number>, signal: AbortSignal): Promise<string> {
  let cut: number | undefined = binding.eventSource.getSnapshot().entries.findLast(entry => entry.type === 'event')?.event.seq;
  let before: number | undefined;
  const events: TranscriptEvent[] = [];
  while (true) {
    signal.throwIfAborted();
    const result = await binding.ctx.remote.session.page({ address: { kind: 'session', sessionId: binding.sessionId }, maxMessages: 500,
      ...cut !== undefined ? { throughSeq: cut } : {}, ...before !== undefined ? { beforeSeq: before } : {} }, signal);
    if (!result.ok) throw new Error('对话记录未能完整读取，请重试。');
    const page = result.value;
    if (cut !== undefined && page.cursor !== cut) throw new Error('对话记录读取位置已变化，请重试。');
    cut = page.cursor;
    // Official RPC pages carry current Host events; the public wire type also
    // permits future ignorable names, which the transcript projector ignores.
    const chunk = page.records.map(record => record.event as TranscriptEvent);
    events.unshift(...chunk);
    if (!page.hasMore) break;
    const next = chunk[0]?.seq;
    if (next === undefined || before !== undefined && next >= before) throw new Error('对话记录未能完整读取，请重试。');
    before = Number(next);
  }
  return conversationText(events, chosen);
}
