import {uiText} from '../ui-locale.ts';
import {PLAYWRIGHT_WORKSPACE_TOOL_PREFIX} from '../browser/actions.ts';

/** Display of received facts only; never interprets the question or starts work. */
export const PREPARING_REQUEST = uiText('正在准备本轮请求…');
export const shortLabel = (value: string, limit = 40) => Array.from(value.replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim()).slice(0, limit).join('');
export interface ToolProgressDetails { sourceId?: string; operation?: 'click' | 'fill' | 'scroll'; hostname?: string }
export function toolProgressDetails(args: unknown): ToolProgressDetails {
  if (typeof args !== 'string' || args.length > 8192) return {};
  try {
    const value = JSON.parse(args);
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    let hostname: string | undefined;
    if (typeof value.url === 'string' && value.url.length <= 4096) {
      try { const url = new URL(value.url); if (['http:', 'https:'].includes(url.protocol) && !url.username && !url.password) hostname = shortLabel(url.hostname, 80); } catch { /* Untrusted tool arguments are display data only. */ }
    }
    return { ...hostname ? { hostname } : {}, ...typeof value.source_id === 'string' && value.source_id.length > 0 && value.source_id.length <= 256 ? { sourceId: value.source_id } : {},
      ...['click', 'fill', 'scroll'].includes(value.operation) ? { operation: value.operation } : {} };
  } catch { return {}; }
}
interface Source { sourceId?: string; title: string; url: string }
interface PendingTool extends ToolProgressDetails { name: string; skill?: string; approvalNotGranted?: boolean }
export interface ModelRetryProgress { phase: 'waiting' | 'requesting'; retry: number; maxRetries?: number; code?: string }
interface ProgressFacts {
  pages?: readonly Source[];
  readSources?: readonly Source[];
  searches: readonly { query?: string }[];
  reads: readonly { kind?: 'read' | 'find'; query?: string; sourceId?: string }[];
  tools: readonly PendingTool[];
  awaitingApproval?: boolean;
  readCount: number;
  thinking: boolean;
  compacting: boolean;
  browserTask?: { sourceId?: string };
  hasContext: boolean;
  modelPending?: boolean;
  modelRetry?: ModelRetryProgress;
  preparingTools?: readonly (string | undefined)[];
}
function shortTitle(value: string): string {
  const text = Array.from(shortLabel(value, 512));
  return text.length > 18 ? `${text.slice(0, 17).join('')}…` : text.join('');
}
function title(source?: Source): string {
  if (!source) return '';
  const text = shortTitle(source.title);
  if (text) return `《${text}》`;
  try {
    const url = new URL(source.url);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? `《${shortTitle(url.hostname)}》` : '';
  } catch { return ''; }
}
export function taskProgress(facts: ProgressFacts): string {
  const pages = facts.pages ?? [];
  const sourceTitle = (id?: string) => id ? title(pages.find(page => page.sourceId === id) ?? facts.readSources?.find(page => page.sourceId === id)) : '';
  if (facts.compacting) return uiText('正在整理较早的对话，随后继续当前任务…');
  if (facts.modelRetry) {
    const retry = facts.modelRetry;
    const count = retry.maxRetries === undefined ? uiText('第 {0} 次', {'0': retry.retry}) : `${retry.retry}/${retry.maxRetries}`;
    if (retry.phase === 'requesting') return uiText('正在重新请求模型（{0}）…', {'0': count});
    const reason = retry.code === 'RATE_LIMIT' ? uiText('模型服务暂时限流') : retry.code === 'TIMEOUT' ? uiText('模型响应超时')
      : retry.code === 'INVALID_CREDENTIAL' ? uiText('API Key 格式无效') : retry.code === 'MISSING_CREDENTIAL' ? uiText('缺少模型 API Key')
      : retry.code === 'TRANSPORT' ? uiText('模型连接中断') : retry.code === 'EMPTY_RESPONSE' ? uiText('模型未返回内容') : uiText('模型服务暂时不可用');
    return uiText('{0}，正在等待自动重试（{1}）…', {'0': reason, '1': count});
  }
  if (facts.awaitingApproval) return uiText('等待你确认网页操作…');
  if (facts.tools.length > 1) return uiText('正在执行 {0} 项工具调用…', {'0': facts.tools.length});
  if (facts.searches.length) return facts.searches.length === 1 && facts.searches[0]?.query
    ? uiText('正在搜索「{0}」…', {'0': facts.searches[0].query}) : uiText('正在搜索信息…');
  const read = facts.reads[0];
  if (read) {
    const page = sourceTitle(read.sourceId);
    return read.kind === 'find' ? read.query ? uiText('正在{0}查找「{1}」…', {'0': page ? uiText('{0}中', {'0': page}) : '', '1': read.query})
      : uiText('正在定位{0}内容…', {'0': page || uiText('网页')}) : uiText('正在查阅{0}资料…', {'0': page || uiText('网页')});
  }
  const tool = facts.tools[0];
  if (tool) {
    if (tool.approvalNotGranted) return uiText('正在结束本次操作…');
    const page = sourceTitle(tool.sourceId);
    if (tool.name.startsWith(PLAYWRIGHT_WORKSPACE_TOOL_PREFIX)) {
      switch (tool.name.slice(PLAYWRIGHT_WORKSPACE_TOOL_PREFIX.length)) {
        case 'browser_snapshot':
        case 'browser_read_elements': return uiText('正在查看网页…');
        case 'browser_find': return uiText('正在查找网页内容…');
        case 'browser_read_pdf': return uiText('正在读取 PDF…');
        case 'browser_save_link': return uiText('正在保存原文件…');
        case 'browser_tabs': return uiText('正在管理标签页…');
        case 'browser_navigate': return uiText('正在打开网页…');
        case 'browser_navigate_back': return uiText('正在返回上一页…');
        default: return uiText('正在操作网页…');
      }
    }
    switch (tool.name) {
      case 'skill': return tool.skill ? uiText('正在加载{0}技能…', {'0': tool.skill}) : uiText('正在加载任务技能…');
      case 'read_document': return uiText('正在读取已上传的文档…');
      case 'read_image': return uiText('正在查看图片…');
      case 'research_documents': return uiText('正在研究文档并整理原文依据…');
      case 'create_file': return uiText('正在生成可下载的文件…');
      case 'browser_download':return uiText('正在下载文件…');
      case 'browser_download_status':return uiText('正在查看下载进度…');
      case 'browser_close_tabs':return uiText('正在关闭标签页…');
      case 'browser_tabs':return uiText('正在查看标签页…');
      case 'list_page_sources':return uiText('正在查看来源目录…');
      case 'browser_screenshot':case 'browser_workspace_screenshot':return uiText('正在查看{0}画面…', {'0': page || uiText('网页')});
      case 'find_images': return uiText('正在查找图片…');
      case 'mcp__firecrawl-public__firecrawl_scrape': return uiText('正在读取{0}正文…', {'0': tool.hostname ? uiText(' {0} 的', {'0': tool.hostname}) : uiText('网页')});
      case 'mcp__firecrawl-public__firecrawl_map': return uiText('正在查找{0}页面…', {'0': tool.hostname ? uiText(' {0} 的', {'0': tool.hostname}) : uiText('网站的')});
      case 'mcp__firecrawl-public__firecrawl_search': return uiText('正在搜索公开网页…');
      case 'browser_observe': return uiText('正在查阅{0}资料…', {'0': page || uiText('网页')});
      case 'browser_switch_tab': return uiText('正在切换{0}…', {'0': page || uiText('共享标签页')});
      case 'browser_activate_tab': return uiText('准备切到{0}…', {'0': page || uiText('共享标签页')});
      case 'browser_set_checked':
      case 'browser_select_option':
      case 'browser_action': return page ? uiText('正在操作{0}网页…', {'0': page}) : uiText('正在操作网页…');
    }
    // An outstanding formal tool call cannot be a model wait, even for a new provider.
    return uiText('正在执行操作…');
  }
  if(facts.preparingTools?.length){
    if(facts.preparingTools.length>1)return uiText('正在准备 {0} 项操作…', {'0': facts.preparingTools.length});
    switch(facts.preparingTools[0]){
      case 'create_file':return uiText('正在准备文件内容…');
      case 'web_search':return uiText('正在准备搜索请求…');
      case 'find_images':return uiText('正在准备查找图片…');
      default:return uiText('正在准备下一步操作…');
    }
  }
  // A prior browser action is history. Only outstanding calls above prove a tool wait.
  if (facts.browserTask && !facts.modelPending) { const page = sourceTitle(facts.browserTask.sourceId); return page ? uiText('正在操作{0}网页…', {'0': page}) : uiText('正在操作网页…'); }
  if (facts.thinking) return uiText('正在思考…');
  // Delivered material is not an in-flight read. With no active tool or
  // reasoning event, the next visible response still belongs to the model.
  return facts.modelPending || facts.hasContext || pages.length || facts.readCount ? uiText('正在等待模型响应…') : PREPARING_REQUEST;
}

/** Display metadata from the same received facts; never a second execution state. */
export type ProgressPhase = 'search' | 'read' | 'thinking' | 'model' | 'tool' | 'approval' | 'retry' | 'compacting' | 'preparing';
export function toolProgressCategory(name: string): 'search' | 'read' | undefined {
  const tool = name.startsWith(PLAYWRIGHT_WORKSPACE_TOOL_PREFIX) ? name.slice(PLAYWRIGHT_WORKSPACE_TOOL_PREFIX.length) : name;
  if (['web_search', 'find_images', 'mcp__firecrawl-public__firecrawl_search'].includes(tool)) return 'search';
  if (['read_page', 'find_in_page', 'list_page_sources', 'read_document', 'read_image', 'research_documents', 'browser_observe', 'browser_screenshot', 'browser_workspace_screenshot', 'browser_snapshot', 'browser_read_elements', 'browser_read_pdf', 'browser_find', 'mcp__firecrawl-public__firecrawl_scrape', 'mcp__firecrawl-public__firecrawl_map'].includes(tool)) return 'read';
}
export function taskProgressPhase(facts: ProgressFacts): ProgressPhase {
  if (facts.compacting) return 'compacting';
  if (facts.modelRetry) return 'retry';
  if (facts.awaitingApproval) return 'approval';
  if (facts.tools.length > 1) return 'tool';
  if (facts.searches.length) return 'search';
  if (facts.reads.length) return 'read';
  if (facts.tools[0]?.approvalNotGranted) return 'tool';
  if (facts.tools[0]) return toolProgressCategory(facts.tools[0].name) ?? 'tool';
  if (facts.preparingTools?.length) return 'preparing';
  if (facts.browserTask && !facts.modelPending) return 'tool';
  return facts.thinking ? 'thinking' : 'model';
}
/** Same units for a live elapsed reading and a durable completed-turn reading. */
export function formatElapsedTime(milliseconds: number): string {
  if (!Number.isFinite(milliseconds) || milliseconds < 0) return '';
  const seconds = Math.floor(milliseconds / 1000), minutes = Math.floor(seconds / 60), hours = Math.floor(minutes / 60);
  return hours ? uiText('{0}小时{1}分{2}秒', {'0': hours, '1': minutes % 60, '2': seconds % 60})
    : minutes ? uiText('{0}分{1}秒', {'0': minutes, '1': seconds % 60}) : uiText('{0}秒', {'0': seconds});
}
