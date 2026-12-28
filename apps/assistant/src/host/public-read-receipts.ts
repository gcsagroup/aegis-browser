import type {SessionEvent} from '@deepseek-ai/dsh-session/types';
import {publicReadOutcome, type PublicReadOutcome} from '../public-read.ts';

/** A disposable projection of official calls/results. No provider prose is trusted. */
export function publicReadReceipts(events: readonly SessionEvent[]): string {
  const start = events.findLastIndex(event => event.type === 'turn/start');
  if (start < 0) return '';
  const turn = events[start]!.data as {turn: number};
  const calls = new Map<string, {kind: 'read' | 'search'; callId: string; step: number; url?: string}>();
  const attempts: {callId: string; step: number; url?: string; outcome: PublicReadOutcome}[] = [];
  const searchAttempts: {callId: string; step: number; outcome: PublicReadOutcome}[] = [];
  for (const event of events.slice(start + 1)) {
    if (event.type === 'tool/call' && event.data.turn === turn.turn
      && ['mcp__firecrawl-public__firecrawl_scrape', 'web_search', 'mcp__firecrawl-public__firecrawl_search'].includes(event.data.name)) {
      const kind = event.data.name === 'mcp__firecrawl-public__firecrawl_scrape' ? 'read' : 'search';
      let url: string | undefined;
      if (kind === 'read') try {
        const args = event.data.arguments.length <= 8192 ? JSON.parse(event.data.arguments) : undefined;
        const parsed = typeof args?.url === 'string' && args.url.length <= 4096 ? URL.parse(args.url) : null;
        if (parsed && ['http:', 'https:'].includes(parsed.protocol) && !parsed.username && !parsed.password) {
          parsed.search = ''; parsed.hash = ''; url = parsed.href.length <= 1024 ? parsed.href : parsed.origin + '/[long-path-omitted]';
        }
      } catch { /* Invalid arguments still have an identified failure receipt. */ }
      calls.set(`${event.data.step}:${event.data.callId}`, {kind, callId: String(event.data.callId), step: event.data.step, ...url ? {url} : {}});
    } else if (event.type === 'tool/result' && event.data.turn === turn.turn) {
      const key = `${event.data.step}:${event.data.message.toolCallId}`, call = calls.get(key);
      if (!call) continue;
      calls.delete(key);
      const {kind, ...receipt} = call;
      (kind === 'read' ? attempts : searchAttempts).push({...receipt, outcome: publicReadOutcome(event.data.message)});
    }
  }
  // Always publish the current turn, including its empty list: older receipts
  // can remain in conversation history but cannot masquerade as current reads.
  return '公开网页正文读取回执（宿主事实，不是网页正文；URL省略查询串、片段及超长路径）：\n'
    + JSON.stringify({schema: 'aegis.public-read-receipts.v1', turn: turn.turn, attempts: attempts.slice(-16), omittedAttempts: Math.max(0, attempts.length - 16),
      searchAttempts: searchAttempts.slice(-16), omittedSearchAttempts: Math.max(0, searchAttempts.length - 16)})
    + '\n内部回执只用于判断证据。unknown 表示无法判定，failed、empty、验证码和受阻页均未取得目标正文，returned 仅表示返回资料。按实际内容及后续成功读取更新判断。搜索摘要和站点映射不等于读过原文；没有成功的搜索回执不得声称本轮搜到资料。区分已获资料、历史信息与一般知识，不虚构来源或核实结果。回答直接给结果，省略后台尝试、故障和例行免责声明。用户指定的核验未完成时简短说明。其余情况只限定结论本身，不汇报哪些页面没读到。';
}
