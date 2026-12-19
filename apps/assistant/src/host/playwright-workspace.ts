import type { Agent } from '@deepseek-ai/dsh-agent';
import type { Context } from '@deepseek-ai/cordis';
import type { SessionRequestId } from '@deepseek-ai/dsh-api-session-controller/types';
import { installToolPolicy, type ToolPolicy } from './tool-step.ts';
import { TOOL_ABORTED, TOOL_ABORTED_BEFORE_DISPATCH, type ToolBatchResult, type ToolExecution, type ToolExecutionFailure, type ToolExecutionResult } from '@deepseek-ai/dsh-tools';
import { parseWorkspaceActionPreview } from '../browser/action-permission.ts';
import { PLAYWRIGHT_WORKSPACE_TOOL_PREFIX as prefix } from '../browser/actions.ts';
import type { BrowserContextProvider } from './browser-context.ts';
import { workspaceContextBudgetReached } from './workspace-wire-budget.ts';
import type { ToolTurnFinalizer } from './tool-turn-finalizer.ts';
import { createPlaywrightApprovalDocumentProbe, sameWorkspaceDocument, sameWorkspaceViewport, workspaceDocumentLabel, type WorkspaceDocument } from './playwright-approval-document.ts';
import { installPlaywrightElementReader, readElementsTool } from './playwright-read-elements.ts';
import { installPlaywrightPDFReader, readPDFTool } from './playwright-read-pdf.ts';
import { deliverPlaywrightObservation, waitPlaywrightObservationRoot } from './playwright-observation.ts';
import { completeLinePrefix, projectPlaywrightSnapshot, parsePlaywrightSnapshot } from './playwright-snapshot.ts';
import { installPlaywrightLinkSaver, saveLinkTool } from './playwright-save-link.ts';
import type { SharedPlaywrightTarget } from '../browser/session-contract.ts';

const findTool = 'browser_find';
const snapshotTool = 'browser_snapshot';
const readTools = new Set([findTool, readElementsTool, readPDFTool, snapshotTool, 'browser_wait_for', 'browser_take_screenshot']);
const coordinateTools = new Set(['browser_mouse_click_xy', 'browser_mouse_drag_xy']);
const sharedTabMarker = '【本轮共享】';

/** Parse the official tab-list rows whether or not a row is the current tab. */
export function parseSharedPlaywrightTabList(text: string): readonly { index: number; url: string }[] {
  return [...text.matchAll(/^-\s+(\d+):\s+(?:\(current\)\s+)?\[[^\]\r\n]*\]\((https?:[^)\r\n]+)\)/gm)]
    .map(match => ({ index: Number(match[1]), url: match[2]! }));
}

/** Only formal, delivered node attributes count; page names and titles cannot invent geometry. */
export function hasDeliveredSnapshotBoxes(content: ToolExecutionResult['content']): boolean {
  const text = content.filter(block => block.type === 'text').map(block => block.text).join('\n');
  if ([...text.matchAll(/^### Snapshot\r?$/gm)].length !== 1) return false;
  const section = /^### Snapshot\r?\n```yaml\r?\n([\s\S]*?)^```\r?$/m.exec(text)?.[1];
  return !!section && !!parsePlaywrightSnapshot(section)?.nodes.some(node => node.ref && typeof node.attributes.box === 'string'
    && /^-?\d+(?:\.\d+)?,-?\d+(?:\.\d+)?,\d+(?:\.\d+)?,\d+(?:\.\d+)?$/.test(node.attributes.box));
}

function sharedTargetFor(document: WorkspaceDocument | undefined, targets: readonly SharedPlaywrightTarget[],
  approved?: SharedPlaywrightTarget): SharedPlaywrightTarget | undefined {
  if (!document?.targetId) return;
  return targets.find(target => target.targetId === document.targetId
    && target.documentId.length > 0 && target.url === document.url
    && (!approved || approved.tabId === target.tabId && approved.documentId === target.documentId
      && approved.targetId === target.targetId && approved.url === target.url));
}

export function matchesSharedPlaywrightTarget(document: WorkspaceDocument | undefined,
  targets: readonly SharedPlaywrightTarget[], approved?: SharedPlaywrightTarget): boolean {
  return !!sharedTargetFor(document, targets, approved);
}
const maxBrowserResultBytes = 12_000;
const truncatedNotice = '网页工具回执已截断。可用 browser_find 查找关键词，或用 browser_snapshot 的 target 或 depth 缩小读取范围。';
const terminalWorkspaceFailures = [
  /^(?:TargetClosedError|AbortError):/i,
  /^(?:(?:request|navigation|tool call|tool execution|action|operation) )?aborted\b/i,
  /^net::ERR_(?:[A-Z0-9_]*TIMED_OUT|ABORTED|CONNECTION_(?:CLOSED|RESET|ABORTED))\b/i,
  /^(?:target page, context or browser|target page|target|page|browser|context|connection|transport|socket) (?:has been |has |was |is )?(?:closed|disconnected|crashed)\b/i,
  /^(?:browser )?(?:action|operation|execution|result|outcome)\b.{0,40}\bunknown\b/i,
  /^(?:the )?browser workspace is closed\b/i,
  /^(?:已批准的网页操作结果未知|操作结果未知|(?:操作|浏览器|网页|连接|请求|导航)?断开)/,
];
const transportInterruptions = [
  /^TimeoutError:/i,
  /^(?:(?:request|navigation|tool call|tool execution|action|operation) )?(?:timeout|timed[ _-]out)\b/i,
  /^(?:操作|浏览器|网页|连接|请求|导航)?超时/,
];
const operations = new Map([
  ['browser_navigate', '打开网页'], ['browser_navigate_back', '返回上一页'],
  ['browser_tabs', '管理工作区标签'], ['browser_click', '点击'], ['browser_hover', '悬停'],
  ['browser_type', '输入文字'], ['browser_fill_form', '填写表单'],
  ['browser_press_key', '按键'], ['browser_select_option', '选择选项'],
  [saveLinkTool, '保存链接原文件'],
  ['browser_mouse_click_xy', '按图中坐标点击'], ['browser_mouse_drag_xy', '按图中坐标拖动'],
]);

export function actionOutcomeUncertain(error: ToolExecutionFailure['error']): boolean {
  const code = error.info?.code;
  // DSH distinguishes a missing response from a settled server-side tool error.
  // Never replay an action whose transport failed in flight.
  if (code === 'MCP_TIMEOUT' || code === 'MCP_CONNECTION_CLOSED') return true;
  if (code === 'MCP_SERVER_UNAVAILABLE') return false;
  if (code === TOOL_ABORTED_BEFORE_DISPATCH) return false;
  if (code === TOOL_ABORTED || code === 'TOOL_OUTCOME_UNKNOWN') return true;
  // MCP may flatten the exception into text. Inspect its leading diagnostic,
  // since echoed selectors and call logs can contain words like "timeout".
  const diagnostic = error.message.trimStart().replace(/^(?:Error:\s*)?### Error\s+/, '').split(/\r?\n/, 1)[0] ?? '';
  const summary = diagnostic.replace(/^(?:(?:Error|browserBackend\.callTool|page\.goto|MCP error -?\d+):\s*)+/i, '');
  // A settled MCP tool error allows observation and a separately approved next
  // decision, never automatic replay. Earlier fields or an input may have changed.
  // Explicit unknown outcomes and a closed workspace still end the operation.
  if (terminalWorkspaceFailures.some(pattern => pattern.test(summary))) return true;
  if (code === 'MCP_TOOL_ERROR') return false;
  return transportInterruptions.some(pattern => pattern.test(summary));
}

export function boundedBrowserContent(content: ToolExecutionResult['content'], withOutline: boolean): ToolExecutionResult['content'] | undefined {
  const bytes = content.reduce((size, block) => size + (block.type === 'text' ? Buffer.byteLength(block.text) + 1 : 0), 0);
  if (bytes <= maxBrowserResultBytes) return;

  const bounded: ToolExecutionResult['content'] = [{ type: 'text', text: truncatedNotice }];
  let remaining = maxBrowserResultBytes - Buffer.byteLength(truncatedNotice) - 1;
  for (const block of content) {
    if (block.type !== 'text') { bounded.push(block); continue; }
    if (remaining <= 0) continue;
    const size = Buffer.byteLength(block.text) + 1;
    if (size <= remaining) {
      bounded.push(block);
      remaining -= size;
      continue;
    }
    // Reserve the delimiter between text blocks in the model-facing result.
    const bytes = Math.max(0, remaining - 1);
    const text = (withOutline ? projectPlaywrightSnapshot(block.text, bytes) : undefined) ?? completeLinePrefix(block.text, bytes);
    if (text) bounded.push({ type: 'text', text });
    remaining = 0;
  }
  return bounded;
}

/**
 * The upstream tabs list contains title and URL, but not Chromium target
 * identity.  That is ambiguous when two tabs have the same URL.  Annotate
 * only the entries whose native target identity is in this turn's shared set;
 * the execution gate below still performs the authoritative identity check.
 */
async function annotateSharedTabList(content: ToolExecutionResult['content'],
  signal: AbortSignal, agent: Agent, browser: BrowserContextProvider | undefined,
  documentProbe: ReturnType<typeof createPlaywrightApprovalDocumentProbe>,
  sharedOnly: boolean): Promise<ToolExecutionResult['content']> {
  if (!sharedOnly || !browser?.sharedPlaywrightTargets) return content;
  const textIndex = content.findIndex(block => block.type === 'text');
  if (textIndex < 0) return content;
  const text = content[textIndex]!.type === 'text' ? content[textIndex]!.text : '';
  const entries = parseSharedPlaywrightTabList(text);
  if (!entries.length) return content;
  let sharedTargets: readonly SharedPlaywrightTarget[];
  try {
    sharedTargets = await browser.sharedPlaywrightTargets(agent.id, signal);
  } catch {
    return content;
  }
  if (!sharedTargets.length) return content;
  const sharedIndexes = new Set<number>();
  const unresolved = new Set(sharedTargets.map(target => target.targetId));
  for (const entry of entries) {
    if (signal.aborted) return content;
    if (!sharedTargets.some(target => target.url === entry.url)) continue;
    let document: Awaited<ReturnType<typeof documentProbe.read>>;
    try {
      document = await documentProbe.read(signal, entry.index);
    } catch {
      return content;
    }
    if (!document || !matchesSharedPlaywrightTarget(document, sharedTargets)) continue;
    sharedIndexes.add(entry.index);
    unresolved.delete(document.targetId!);
    if (!unresolved.size) break;
  }
  if (!sharedIndexes.size) return content;
  const lines = text.split(/\r?\n/).map(line => {
    const match = /^-\s+(\d+):/.exec(line);
    return match && sharedIndexes.has(Number(match[1])) && !line.includes(sharedTabMarker)
      ? `${line} ${sharedTabMarker}` : line;
  });
  const next = [...content];
  next[textIndex] = { type: 'text', text: lines.join('\n') };
  return next;
}

/** Keep the official executor/provider. Restrict this product's tool catalog and reuse the existing approval UI. */
export function installPlaywrightWorkspacePolicy(agent: Agent, browser: BrowserContextProvider | undefined,
  requestId: () => SessionRequestId | undefined, offerTools: () => boolean, finalizer: ToolTurnFinalizer,
  sharedOnly = false, sharedUrls: () => readonly string[] = () => [],
  sharedAvailable: () => boolean = () => sharedUrls().length > 0): void {
  agent.ctx.inject(['approval'], ctx => installPolicy(ctx, agent, browser, requestId, offerTools, finalizer, sharedOnly, sharedUrls, sharedAvailable));
}

function installPolicy(ctx: Context, agent: Agent, browser: BrowserContextProvider | undefined,
  requestId: () => SessionRequestId | undefined, offerTools: () => boolean, finalizer: ToolTurnFinalizer,
  sharedOnly: boolean, sharedUrls: () => readonly string[], sharedAvailable: () => boolean): void {
  const documentProbe = createPlaywrightApprovalDocumentProbe(ctx, agent);
  installPlaywrightElementReader(ctx, agent);
  installPlaywrightPDFReader(ctx, agent, requestId);
  // Attached user browsers keep their own download policy; Playwright does not
  // own a usable temporary file there. Do not advertise conversation delivery.
  if (!sharedOnly) ctx.inject(['attachments'], child => installPlaywrightLinkSaver(child, agent));
  const admitted = new Map<ToolExecution['token'], { id: SessionRequestId; signal: AbortSignal; startedAt: number; observation?: WorkspaceDocument }>();
  // Latest positioned evidence, scoped to this turn. Never selects, schedules or retries a tool.
  let visual: { request: SessionRequestId; document: WorkspaceDocument; batch: number } | undefined;
  let modelBatch = 0;
  let refused: SessionRequestId | undefined;
  const available = (name: string) => (!sharedOnly || name !== saveLinkTool) && (readTools.has(name) || operations.has(name));
  // The Playwright Provider owns only its own MCP namespace. Other MCP
  // providers, such as the public Firecrawl reader, must remain visible in a
  // mixed research turn and must not be subject to browser-page admission.
  const isWorkspaceTool = (name: string) => name.startsWith(prefix);
  const isRead = (name: string, args: Record<string, unknown> | undefined) => readTools.has(name) || name === 'browser_tabs' && args?.action === 'list';
  // DSH describes tools before pre-step captures the new page body. Eligibility
  // must use this accepted request's metadata, never the preceding turn's body.
  const canOffer = () => offerTools() && (!sharedOnly || sharedAvailable())
    && (refused === undefined || refused !== requestId());
  const denied = (reason: string) => ({ kind: 'deny' as const, reason });
  const inactive = '本次请求的独立浏览器连接或授权不可用。请根据已有证据说明进度，不要声称已操作。';
  const stopped = '已停止本轮独立浏览器操作。请根据已有证据说明进度。';
  const stopForSteering = (reason: string) => {
    const pending = agent.inbox.nextStep.filter(message => message.source.kind === 'user');
    if (!pending.length) return;
    agent.cancel({ kind: 'hook', reason }, { keepInbox: true });
    const moved = pending.filter(message => agent.inbox.remove(message.id));
    for (const message of moved) agent.send(message, 'next-turn', true);
  };

  const policyExecutor: ToolPolicy = {
    serial: true,
    select(tools) {
      return tools.filter(tool => !isWorkspaceTool(tool.name)
        || canOffer() && tool.name.startsWith(prefix) && available(tool.name.slice(prefix.length)));
    },
    project(schema) {
        if (coordinateTools.has(schema.name.slice(prefix.length))) return {
          ...schema,
          description: schema.description + ' 坐标为当前主视口左上角起的 CSS 像素。先调用 browser_take_screenshot 获取整视口 CSS 图，或 browser_snapshot({boxes:true}) 获取当前主文档位置，收到回执后再操作；滚动、切标签或操作后须重新观察。',
          parameters: { ...schema.parameters,
            properties: { ...Object.fromEntries(Object.entries(schema.parameters.properties ?? {}).filter(([key]) => key !== 'delay')),
              ...schema.name === prefix + 'browser_mouse_click_xy' ? { clickCount: { type: 'integer', enum: [1, 2], description: '单击 1 或双击 2，默认 1' } } : {},
            } },
        };
        if (schema.name === prefix + findTool) return {
          ...schema, description: '在当前页的无障碍快照中按文字查找，返回匹配节点、引用和附近内容。',
          parameters: { type: 'object', properties: { text: { type: 'string', minLength: 1 } },
            required: ['text'], additionalProperties: false },
        };
        // The execution boundary already rejects local output paths. Keep the
        // advertised upstream schemas consistent with that product restriction.
        const properties = schema.parameters.properties;
        if (!schema.name.startsWith(prefix) || !properties || typeof properties !== 'object'
          || !Object.hasOwn(properties, 'filename')) return schema;
        return { ...schema, parameters: { ...schema.parameters,
          properties: Object.fromEntries(Object.entries(properties).filter(([key]) => key !== 'filename')),
          ...Array.isArray(schema.parameters.required)
            ? { required: schema.parameters.required.filter(key => key !== 'filename') } : {} } };
    },
    async execute(input, next) {
      if (input.agent === agent) modelBatch++;
      const position = input.log;
      const id = requestId();
      const policyActive = input.agent === agent && position && id && canOffer();
      const signal = policyActive ? browser?.workspaceActionSignal?.(agent.id, id) : undefined;
      const steerInFlight = () => {
        if (!input.signal.aborted && requestId() === id) stopForSteering('aegis-browser-action-steered');
      };
      // A user steering an active workspace should end the old batch before
      // DSH can claim the message as the next step of that same turn.
      const releaseSteering = signal && input.calls.some(call => call.name.startsWith(prefix) && available(call.name.slice(prefix.length)))
        ? ctx.on('agent/inbox/inserted', ({ message }) => { if (message.source.kind === 'user') steerInFlight(); }) : undefined;
      let settled: ToolBatchResult;
      try {
        if (releaseSteering) steerInFlight();
        settled = await next();
      } finally {
        releaseSteering?.();
      }
      if (!position || !signal || !id || input.signal.aborted || settled.concluded || requestId() !== id) return settled;
      const operationsStopped = id === refused;
      if (!operationsStopped && !workspaceContextBudgetReached(agent, input.signal)) return settled;
      finalizer.close({ requestId: id, turn: position.turn, step: position.step + 1,
        reason: operationsStopped ? 'stopped' : 'budget', cause: 'context', signal });
      return settled;
    },
  };
  ctx.systemPrompt.context({ name: 'aegis.playwright-workspace', order: 212, required: true, interpolate: false,
    text: () => canOffer() ? (sharedOnly ? 'Playwright 工具使用当前 Aegis 共享标签页。只能读取和操作本轮共享的标签；列表中未共享的浏览器标签不能读取或操作。'
        : 'Playwright 工具使用助手的独立浏览器工作区。aegis.browser-turn-context 仅描述用户共享的 Aegis 标签。')
      + '根据用户任务自主选择是否使用工具，无需 /browser-use 前缀。普通聊天、解释、翻译或处理已给文字可直接完成；已有正文或公开搜索足以回答时使用相应能力。需要实际网页交互或界面取证时使用 Playwright。'
      + '用本轮浏览器返回的证据核实网页事实。用户拒绝、取消或操作结果未知时，停止相关操作并说明状态。' : '' });

  ctx.on('tools/pre-execute', async (exec, next) => {
    // DSH runs pre-execute hooks even for a call missing from its tool set.
    if (!isWorkspaceTool(exec.name)) return next();
    if (documentProbe.owns(exec)) return next();
    const name = exec.name.slice(prefix.length), id = requestId();
    if (!exec.name.startsWith(prefix) || !available(name)) return denied('此浏览器工具在独立工作区不可用。');
    if (!id || exec.agent !== agent) return denied(inactive);
    if (id === refused) return denied(stopped);
    const signal = browser?.workspaceActionSignal?.(agent.id, id);
    if (!signal || signal.aborted) return denied(inactive);
    const cancelled = () => signal.aborted || exec.signal.aborted;
    if (sharedOnly && !sharedAvailable()) return denied(inactive);
    const args = exec.arguments as Record<string, unknown> | undefined;
    const listOnly = name === 'browser_tabs' && args?.action === 'list';
    let sharedTarget: SharedPlaywrightTarget | undefined;
    if (sharedOnly && !listOnly) {
      const target = name === 'browser_tabs' && args?.action === 'new' ? undefined
        : await documentProbe.read(AbortSignal.any([exec.signal, signal]),
          name === 'browser_tabs' && typeof args?.index === 'number' ? args.index : undefined);
      if (!target) return denied('当前 Playwright 标签尚未选中本轮共享页面。请先调用 browser_tabs(list) 查看标签，再调用 browser_tabs(select) 选择与共享页面对应的标签。');
      if (browser?.sharedPlaywrightTargets) {
        let sharedTargets;
        try {
          sharedTargets = await browser.sharedPlaywrightTargets(agent.id, AbortSignal.any([exec.signal, signal]));
        } catch (error) {
          if (cancelled()) return { kind: 'cancel' };
          return denied('无法核对当前 Playwright 标签是否属于本轮共享页面，已拒绝这一步操作。');
        }
        sharedTarget = sharedTargetFor(target, sharedTargets);
        if (!sharedTarget)
          return denied('当前 Playwright 标签与本轮共享页面的浏览器身份不一致，已拒绝读取或操作。请先调用 browser_tabs(list) 选择共享标签；同网址的其他标签不能替代它。');
      } else if (!sharedUrls().some(url => url === target.url)) {
        return denied('当前 Playwright 标签尚未选中本轮共享页面。请先调用 browser_tabs(list) 查看标签，再调用 browser_tabs(select) 选择与共享页面网址对应的标签。');
      }
    }
    const coordinate = coordinateTools.has(name);
    const evidence = coordinate ? visual : undefined;
    const staleCoordinates = '缺少当前标签、文档和视口的有效位置观察，此坐标操作未执行。请调用 browser_take_screenshot（不填 target、不设 fullPage，scale=css），或 browser_snapshot({boxes:true})，再按新观察申请操作。';
    if (coordinate) {
      const view = evidence?.document.viewport;
      if (!evidence || evidence.request !== id || evidence.batch === modelBatch || !view || !args) return denied(staleCoordinates);
      const points = name === 'browser_mouse_click_xy' ? [[args.x, args.y]] : [[args.startX, args.startY], [args.endX, args.endY]];
      if (points.some(([x, y]) => typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)
        || x < 0 || y < 0 || x >= view[4]! || y >= view[5]!) || Object.hasOwn(args, 'delay')
        || name === 'browser_mouse_click_xy' && args.clickCount !== undefined && args.clickCount !== 1 && args.clickCount !== 2)
        return denied('请使用截图视口内的 CSS 坐标和单击或双击；不支持延迟按住点击。');
    }
    if (args && Object.hasOwn(args, 'filename')) return denied('截图和快照通过当前会话交付，不接受本地文件路径。');
    // Playwright's RegExp scan is synchronous inside the MCP process and cannot observe cancellation.
    if (name === findTool && (typeof args?.text !== 'string' || !args.text.trim() || Object.keys(args).length !== 1)) {
      return denied('请为 browser_find 提供要查找的普通文本 text。');
    }
    if (name === 'browser_tabs' && (typeof args?.action !== 'string' || !['list', 'new', 'select', 'close'].includes(args.action))) {
      return denied('请指定标签操作：list、new、select 或 close。');
    }
    if (name === 'browser_navigate' || name === 'browser_tabs' && args?.action === 'new' && args.url !== undefined) {
      const url = typeof args?.url === 'string' ? URL.parse(args.url) : null;
      if (!url || !['https:', 'http:'].includes(url.protocol) || url.username || url.password) return denied('请输入不含凭据的 HTTP 或 HTTPS 网址。');
    }
    const viewportShot = name === 'browser_take_screenshot' && !args?.target && !args?.fullPage
      && (args?.scale === undefined || args.scale === 'css');
    const positionedSnapshot = name === snapshotTool && args?.boxes === true;
    const observation = viewportShot || positionedSnapshot ? await documentProbe.read(AbortSignal.any([exec.signal, signal]), undefined, true) : undefined;
    if (!isRead(name, args) || name === 'browser_take_screenshot' || name === snapshotTool) visual = undefined;
    if (!isRead(name, args)) {
      if (!browser?.requestActionApproval) return denied('网页操作确认界面不可用。');
      const pending = AbortSignal.any([exec.signal, signal]);
      const approvalCancelled = () => pending.aborted;
      const createsTab = name === 'browser_tabs' && args?.action === 'new';
      const index = name === 'browser_tabs' && !createsTab ? args?.index : undefined;
      if ((index !== undefined || name === 'browser_tabs' && args?.action === 'select')
        && (typeof index !== 'number' || !Number.isSafeInteger(index) || index < 0))
        return denied('请指定有效的工作区标签序号。');
      const identityUnavailable = '无法核对本次操作的目标文档。请重新观察工作区后再申请操作。';
      const document = createsTab ? undefined : await documentProbe.read(pending, index, coordinate);
      if (approvalCancelled()) return { kind: 'cancel' };
      if (!createsTab && !document) return denied(identityUnavailable);
      if (sharedOnly && (!sharedTarget || !matchesSharedPlaywrightTarget(document, [sharedTarget])))
        return denied(inactive);
      if (coordinate && !sameWorkspaceViewport(evidence!.document, document)) return denied(staleCoordinates);
      const isolatedInteraction = !sharedOnly && name !== saveLinkTool && operations.has(name)
        && browser.isolatedInteractionAllowed?.(agent.id, id) === true;
      if (!isolatedInteraction) {
        const detail = JSON.stringify(exec.arguments, null, 2);
        const preview = parseWorkspaceActionPreview({ operation: operations.get(name),
          detail: document ? `页面 ${workspaceDocumentLabel(document)}\n${detail}` : detail });
        const remove = ctx.on('approval/request', async (prompt, delegate) => {
          if (prompt.agent !== agent || prompt.toolName !== exec.name || prompt.callId !== exec.callId) return delegate();
          return (await browser.requestActionApproval!({ sessionId: agent.id, requestId: id, signal: pending, workspaceAction: preview })).outcome;
        }, { prepend: true });
        try {
          const outcome = await ctx.approval.request({ agent, toolName: exec.name, callId: exec.callId, signal: pending, reason: '确认独立浏览器的单次操作。' });
          if (outcome !== 'allowed-once') {
            refused = id;
            if (outcome === 'cancelled') return { kind: 'cancel' };
            return denied(outcome === 'unavailable'
              ? '网页操作确认界面暂不可用，此操作未执行。已停止本轮独立浏览器操作。'
              : '这一步未获批准，已停止本轮独立浏览器操作。');
          }
        } finally { remove(); }
      }
      if (approvalCancelled()) return { kind: 'cancel' };
      if (document) {
        // Sharing may change during approval without cancelling the request or changing the URL.
        // Refresh native ownership first so the final browser probe follows the asynchronous lookup.
        let latest: readonly SharedPlaywrightTarget[] = [];
        if (sharedOnly) {
          if (!sharedTarget || !browser.sharedPlaywrightTargets || !sharedAvailable()) return denied(inactive);
          try {
            latest = await browser.sharedPlaywrightTargets(agent.id, pending);
          } catch {
            return approvalCancelled() ? { kind: 'cancel' } : denied(inactive);
          }
          if (approvalCancelled()) return { kind: 'cancel' };
        }
        const current = await documentProbe.read(pending, index, coordinate);
        if (approvalCancelled()) return { kind: 'cancel' };
        if (!current) return denied(identityUnavailable);
        if (sharedOnly && (!sharedAvailable() || !matchesSharedPlaywrightTarget(current, latest, sharedTarget)))
          return denied(inactive);
        if (!sameWorkspaceDocument(document, current))
          return denied('批准期间目标文档已变化，此操作未执行。请重新观察并申请新的批准。');
        if (coordinate && !sameWorkspaceViewport(document, current)) return denied(staleCoordinates);
      }
    }
    if (cancelled() || id !== requestId()) return { kind: 'cancel' };
    admitted.set(exec.token, { id, signal, startedAt:Date.now(), observation });
    return next();
  }, { prepend: true });
  ctx.tools.guard(exec => {
    if (!isWorkspaceTool(exec.name)) return;
    if (documentProbe.owns(exec)) return;
    const ticket = admitted.get(exec.token);
    if (!ticket || ticket.id !== requestId() || ticket.signal.aborted || exec.agent !== agent) return inactive;
  });
  ctx.on('tools/execute', async (exec, next) => {
    if (!isWorkspaceTool(exec.name)) return next();
    if (documentProbe.owns(exec)) return next();
    const ticket = admitted.get(exec.token);
    if (!ticket || ticket.id !== requestId()) throw new Error(inactive);
    const prior = exec.signal;
    const executionSignal = AbortSignal.any([prior, ticket.signal]);
    const readOnly = isRead(exec.name.slice(prefix.length), exec.arguments as Record<string, unknown> | undefined);
    exec.signal = executionSignal;
    try {
      executionSignal.throwIfAborted();
      try {
        const result = await next();
        if (!result.isError || readOnly || !executionSignal.aborted
          || result.error?.info?.code === TOOL_ABORTED_BEFORE_DISPATCH) return result;
      } catch (error) {
        if (readOnly || !executionSignal.aborted) throw error;
      }
      // The Provider can throw on cancellation after the client settles. This does not acknowledge an input stop.
      const message = '已批准的网页操作结果未知。请先核对页面状态，再决定是否重新操作。';
      return { isError: true, content: [{ type: 'text', text: message }],
        error: { message, info: { name: 'WorkspaceActionOutcomeUnknown', code: 'TOOL_OUTCOME_UNKNOWN' } } };
    }
    finally { exec.signal = prior; }
  }, { prepend: true });
  // DSH persists this projection and uses it for the next model step.
  // https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/tool-execution-pipeline.md
  ctx.on('tools/post-execute', async (exec, result, next) => {
    const decision = await next();
    if (!exec.name.startsWith(prefix) || result.isError || decision.kind !== 'accept' || decision.value !== undefined) return decision;
    const ticket = admitted.get(exec.token);
    const original = decision.content ?? result.content;
    const name = exec.name.slice(prefix.length);
    const args = exec.arguments as Record<string, unknown> | undefined;
    const listed = name === 'browser_tabs' && args?.action === 'list' && ticket && ticket.id === requestId()
      && !ticket.signal.aborted && !exec.signal.aborted
      ? await annotateSharedTabList(original, AbortSignal.any([exec.signal, ticket.signal]), agent, browser, documentProbe, sharedOnly)
      : original;
    // Only these admitted upstream tools produce an automatic snapshot artifact.
    // browser_find and other text results can echo page/model text; they aren't file declarations.
    const automatic = operations.has(name) && (name !== 'browser_tabs' || args?.action === 'new' && typeof args.url === 'string')
      || name === 'browser_wait_for';
    const observationSignal = AbortSignal.any([exec.signal, ticket?.signal ?? exec.signal]);
    const observationRoot = automatic && ticket && ticket.id === requestId() && !ticket.signal.aborted && !exec.signal.aborted
      ? await waitPlaywrightObservationRoot(agent, observationSignal) : undefined;
    const observation = automatic && ticket && ticket.id === requestId() && !ticket.signal.aborted && !exec.signal.aborted
      ? await deliverPlaywrightObservation(original, observationRoot, ticket.startedAt, observationSignal) : undefined;
    const delivered = ticket && ticket.id === requestId() && !ticket.signal.aborted && !exec.signal.aborted ? observation : undefined;
    const outline = name === snapshotTool || delivered !== undefined;
    let content = boundedBrowserContent(delivered ?? listed, outline) ?? delivered ?? listed;
    const positioned = name === 'browser_take_screenshot' && content.some(block => block.type === 'image')
      || name === snapshotTool && args?.boxes === true && hasDeliveredSnapshotBoxes(content);
    if (positioned && ticket?.observation && ticket.id === requestId() && !ticket.signal.aborted && !exec.signal.aborted) {
      const current = await documentProbe.read(AbortSignal.any([exec.signal, ticket.signal]), undefined, true);
      if (ticket.id !== requestId() || ticket.signal.aborted || exec.signal.aborted)
        return { kind: 'accept', content, additionalContexts: decision.additionalContexts };
      const valid = sameWorkspaceViewport(ticket.observation, current) && current?.viewport?.[6] === 1
        && (name !== snapshotTool || !ticket.observation.subframes && !current.subframes);
      if (valid)
        visual = { request: ticket.id, document: current!, batch: modelBatch };
      if (!valid || name === 'browser_take_screenshot') {
        const message = valid
          ? `当前位置观察有效；主视口 ${current!.viewport![4]}×${current!.viewport![5]} CSS 像素，左上角为 (0,0)。页面操作后重新观察位置。`
          : '位置观察期间页面或视口变化，或存在子框架局部坐标。请待页面稳定后调用 browser_take_screenshot 获取整视口 CSS 图。';
        content = boundedBrowserContent([{ type: 'text', text: message }, ...content], outline) ?? [{ type: 'text', text: message }, ...content];
      }
    }
    return content ? { kind: 'accept', content, additionalContexts: decision.additionalContexts } : decision;
  });
  ctx.on('tools/result', (exec, result) => {
    const ticket = admitted.get(exec.token);
    admitted.delete(exec.token);
    if (!ticket || !result.isError || isRead(exec.name.slice(prefix.length), exec.arguments as Record<string, unknown> | undefined)) return;
    if (ticket.signal.aborted || actionOutcomeUncertain(result.error)) refused = ticket.id;
    return undefined;
  });
  // Register once, after backend hooks, so the common final tool fence runs first.
  installToolPolicy(agent, finalizer.wrap(policyExecutor));
}
