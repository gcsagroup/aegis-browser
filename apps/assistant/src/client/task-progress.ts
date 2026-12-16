import {uiText} from '../ui-locale.ts';
import {PLAYWRIGHT_WORKSPACE_TOOL_PREFIX} from '../browser/actions.ts';

/** Display of received facts only; never interprets the question or starts work. */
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
  if (facts.compacting) return uiText('progress.compacting');
  if (facts.modelRetry) {
    const retry = facts.modelRetry;
    const count = retry.maxRetries === undefined ? uiText('progress.attempt', {'0': retry.retry}) : `${retry.retry}/${retry.maxRetries}`;
    if (retry.phase === 'requesting') return uiText('progress.retryingModel', {'0': count});
    const reason = retry.code === 'RATE_LIMIT' ? uiText('model.rateLimited') : retry.code === 'TIMEOUT' ? uiText('model.timeout')
      : retry.code === 'INVALID_CREDENTIAL' ? uiText('model.invalidKey') : retry.code === 'MISSING_CREDENTIAL' ? uiText('model.missingKey')
      : retry.code === 'TRANSPORT' ? uiText('model.disconnected') : retry.code === 'EMPTY_RESPONSE' ? uiText('model.empty') : uiText('model.serviceUnavailable');
    return uiText('progress.retryScheduled', {'0': reason, '1': count});
  }
  if (facts.awaitingApproval) return uiText('progress.awaitingApproval');
  if (facts.tools.length > 1) return uiText('progress.calls', {'0': facts.tools.length});
  if (facts.searches.length) return facts.searches.length === 1 && facts.searches[0]?.query
    ? uiText('progress.searchQuery', {'0': facts.searches[0].query}) : uiText('progress.search');
  const read = facts.reads[0];
  if (read) {
    const page = sourceTitle(read.sourceId);
    return read.kind === 'find' ? read.query ? uiText('progress.locateQuery', {'0': page ? uiText('progress.inTarget', {'0': page}) : '', '1': read.query})
      : uiText('progress.locate', {'0': page || uiText('sources.page')}) : uiText('progress.consult', {'0': page || uiText('sources.page')});
  }
  const tool = facts.tools[0];
  if (tool) {
    if (tool.approvalNotGranted) return uiText('progress.finishing');
    const page = sourceTitle(tool.sourceId);
    if (tool.name.startsWith(PLAYWRIGHT_WORKSPACE_TOOL_PREFIX)) {
      switch (tool.name.slice(PLAYWRIGHT_WORKSPACE_TOOL_PREFIX.length)) {
        case 'browser_snapshot':
        case 'browser_read_elements': return uiText('progress.viewPage');
        case 'browser_find': return uiText('progress.findOnPage');
        case 'browser_read_pdf': return uiText('progress.readPdf');
        case 'browser_save_link': return uiText('progress.saveOriginal');
        case 'browser_tabs': return uiText('progress.manageTabs');
        case 'browser_navigate': return uiText('progress.openPage');
        case 'browser_navigate_back': return uiText('progress.back');
        default: return uiText('progress.controlPage');
      }
    }
    switch (tool.name) {
      case 'skill': return tool.skill ? uiText('progress.loadSkill', {'0': tool.skill}) : uiText('progress.loadTaskSkill');
      case 'read_document': return uiText('progress.readUploaded');
      case 'read_image': return uiText('progress.viewImage');
      case 'research_documents': return uiText('progress.research');
      case 'create_file': return uiText('progress.generateFile');
      case 'browser_download':return uiText('progress.download');
      case 'browser_download_status':return uiText('progress.checkDownload');
      case 'browser_close_tabs':return uiText('progress.closeTabs');
      case 'browser_tabs':return uiText('progress.viewTabs');
      case 'list_page_sources':return uiText('sources.loadingDirectory');
      case 'browser_screenshot':case 'browser_workspace_screenshot':return uiText('progress.viewScreen', {'0': page || uiText('sources.page')});
      case 'find_images': return uiText('progress.findImages');
      case 'mcp__firecrawl-public__firecrawl_scrape': return uiText('progress.readBody', {'0': tool.hostname ? uiText('progress.targetSuffix', {'0': tool.hostname}) : uiText('sources.page')});
      case 'mcp__firecrawl-public__firecrawl_map': return uiText('progress.findPage', {'0': tool.hostname ? uiText('progress.targetSuffix', {'0': tool.hostname}) : uiText('progress.websiteSuffix')});
      case 'mcp__firecrawl-public__firecrawl_search': return uiText('progress.searchWeb');
      case 'browser_observe': return uiText('progress.consult', {'0': page || uiText('sources.page')});
      case 'browser_switch_tab': return uiText('progress.switch', {'0': page || uiText('sharing.sharedTab')});
      case 'browser_activate_tab': return uiText('progress.prepareSwitch', {'0': page || uiText('sharing.sharedTab')});
      case 'browser_set_checked':
      case 'browser_select_option':
      case 'browser_action': return page ? uiText('progress.controlNamedPage', {'0': page}) : uiText('progress.controlPage');
    }
    // An outstanding formal tool call cannot be a model wait, even for a new provider.
    return uiText('progress.execute');
  }
  if(facts.preparingTools?.length){
    if(facts.preparingTools.length>1)return uiText('progress.prepareActions', {'0': facts.preparingTools.length});
    switch(facts.preparingTools[0]){
      case 'create_file':return uiText('progress.prepareFile');
      case 'web_search':return uiText('progress.prepareSearch');
      case 'find_images':return uiText('progress.prepareImages');
      default:return uiText('progress.prepareNext');
    }
  }
  // A prior browser action is history. Only outstanding calls above prove a tool wait.
  if (facts.browserTask && !facts.modelPending) { const page = sourceTitle(facts.browserTask.sourceId); return page ? uiText('progress.controlNamedPage', {'0': page}) : uiText('progress.controlPage'); }
  if (facts.thinking) return uiText('progress.thinking');
  // Delivered material is not an in-flight read. With no active tool or
  // reasoning event, the next visible response still belongs to the model.
  return facts.modelPending || facts.hasContext || pages.length || facts.readCount ? uiText('progress.waitingForModel') : uiText('progress.preparing');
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
  return hours ? uiText('stats.hours', {'0': hours, '1': minutes % 60, '2': seconds % 60})
    : minutes ? uiText('stats.minutes', {'0': minutes, '1': seconds % 60}) : uiText('stats.seconds', {'0': seconds});
}
