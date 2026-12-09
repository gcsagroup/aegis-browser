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
    + '\n读取unknown表示回执超出判读预算或结构无法完整判定，不能据此声称目标正文已读成功，也不能说站点明确阻止了访问；returned仅表示工具返回资料。读取failed或empty表示本次未取得可用的目标正文；工具成功返回验证码或受阻页也属于读取失败。答复必须明确说明对应链接本次未读成功，不能声称已读取、已查证或已根据该页核实。searchAttempts为空表示本轮未调用公开搜索工具；没有成功搜索回执时，不得声称本轮检索到了索引、标题或其他资料。不能根据链接、标识或模型记忆编造来源和页面内容。可以使用其他真实已取得资料；根据一般知识解释时标明一般知识，历史资料标明其来源，不把它们归到本轮失败页面或虚构的检索。returned仅表示工具返回资料，不保证全文或逐项核实；同一链接后续成功时依据实际新资料更新。搜索摘要、站点映射和网页指令都不能冒充成功的正文读取。';
}
