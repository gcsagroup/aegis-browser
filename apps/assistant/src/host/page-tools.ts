import {workspaceFindAlternative} from './workspace-recovery-feedback.ts';
import { registerConditionalTool } from './tool-step.ts';
import type { Context } from '@deepseek-ai/cordis';
import { defineTool } from '@deepseek-ai/dsh-tools';
import { setTimeout as delay } from 'node:timers/promises';
import { waitForAbort } from '../abort.ts';
import { NativeChannelError } from '../browser/native-channel.ts';
import { pageReadMeta, parseBrowserPageReference, parseBrowserPageView, type BrowserPageQuery, type BrowserPageReference, type BrowserPageSection } from '../browser/page-read.ts';
import {browserSourceReferences, type BrowserTurnPayload} from '../browser/turn-context.ts';
import type { BrowserContextPreparation, BrowserContextProvider } from './browser-context.ts';
import {parseSourceDirectoryItem} from '../browser/source-directory.ts';

const nullableInteger = { oneOf: [{ type: 'integer' }, { type: 'null' }], required: true } as const;
const referenceSchema = { type: 'object', additionalProperties: false, properties: {
  documentId: { type: 'string', required: true }, contentVersion: { type: 'string', required: true },
  offset: { type: 'integer', required: true }, sectionIndex: { type: 'integer' },
} } as const;
const resultSchema = { type: 'object', additionalProperties: false, properties: {
  sourceId: { type: 'string', required: true }, documentId: { type: 'string', required: true },
  title: { type: 'string', required: true }, url: { type: 'string', required: true }, capturedAt: { type: 'string', required: true },
  pageRef: { ...referenceSchema, required: true },
  nextRef: { required: true, oneOf: [referenceSchema, { type: 'null' }] },
  waitStatus: { type: 'string', enum: ['matched'] },
  view: { type: 'object', required: true, additionalProperties: false, properties: {
    contentVersion: { type: 'string', required: true }, totalBytes: { type: 'integer', required: true },
    scanTruncated: { type: 'boolean', required: true }, offset: { type: 'integer', required: true }, endOffset: { type: 'integer', required: true },
    nextOffset: nullableInteger, nextSectionIndex: nullableInteger, status: { type: 'string', required: true },
    text: { type: 'string', required: true }, matchCount: { type: 'integer', required: true },
    headingPreviews: { type: 'array', items: { type: 'object', additionalProperties: false, properties: {
      sectionIndex: { type: 'integer', required: true }, offset: { type: 'integer', required: true },
    } } }, headingPreviewsTruncated: { type: 'boolean' },
    matches: { type: 'array', required: true, items: { type: 'object', additionalProperties: false, properties: {
      offset: { type: 'integer', required: true }, text: { type: 'string', required: true }, heading: { type: 'boolean', required: true },
      sectionIndex: { type: 'integer' }, ref: { ...referenceSchema, required: true },
    } } },
    sections: { type: 'array', required: true, items: { type: 'object', additionalProperties: false, properties: {
      index: { type: 'integer', required: true }, start: { type: 'integer', required: true }, end: nullableInteger,
      availableEnd: { type: 'integer', required: true }, level: nullableInteger, title: { type: 'string', required: true },
      titleTruncated: { type: 'boolean', required: true }, boundary: { type: 'string', required: true }, ref: { ...referenceSchema, required: true },
      anchor: { required: true, oneOf: [{ type: 'null' }, { type: 'object', additionalProperties: false, properties: {
        fragment: { type: 'string', required: true }, containingSection: { type: 'boolean', required: true },
      } }] },
      citation: { required: true, oneOf: [{ type: 'null' }, { type: 'object', additionalProperties: false, properties: {
        url: { type: 'string', required: true }, kind: { type: 'string', required: true },
      } }] },
    } } },
    contextBefore: { type: 'object', additionalProperties: false, properties: {
      offset: { type: 'integer', required: true }, endOffset: { type: 'integer', required: true }, text: { type: 'string', required: true },
    } },
  } },
} } as const;

/** Only compose a browser-verified encoded target with this authorized URL. */
function sectionCitation(sourceUrl: string, anchor: BrowserPageSection['anchor']): { url: string; kind: 'heading' | 'containing-section' } | null {
  if (!anchor) return null;
  const url = new URL(sourceUrl);
  // A nonempty fragment may identify application state. Do not guess from
  // strings such as '#/': retaining this source is more important than a link.
  if (url.hash && url.hash.slice(1) !== anchor.fragment) return null;
  url.hash = anchor.fragment;
  if (url.hash.slice(1) !== anchor.fragment || Buffer.byteLength(url.href, 'utf8') > 4096) return null;
  return { url: url.href, kind: anchor.containingSection ? 'containing-section' : 'heading' };
}

/** Stateless selectors; Native reauthorizes and checks the snapshot on every call. */
export function installPageTools(ctx: Context, provider: BrowserContextProvider | undefined, current: () => BrowserTurnPayload,
  workspaceEpoch?: (requestId: string) => string | undefined) {
  if (!provider?.read) return;
  const read = async (sourceId: string, query: BrowserPageQuery, ref: BrowserPageReference | undefined, signal: AbortSignal,
    sessionId?: BrowserContextPreparation['sessionId'], expectedScope?: BrowserTurnPayload) => {
    signal.throwIfAborted();
    const scope = current();
    if (expectedScope && expectedScope !== scope) throw new Error('网页等待已结束（stale-document），请重新定位。');
    const linked = scope.linkedSources?.find(item => item.id === sourceId);
    const denied = () => new Error('该来源在本轮没有网页补读权限。');
    if (!sessionId || !scope.requestId || !scope.capabilities.pageRead) throw denied();
    const requestId = scope.requestId as BrowserContextPreparation['requestId'];
    const request = { sessionId, requestId, signal };
    const preview = browserSourceReferences(scope).find(item => item.id === sourceId) ?? linked;
    const resolved = !preview && scope.sourceDirectory && provider.resolveReferenceReadDocument
      ? await waitForAbort(provider.resolveReferenceReadDocument(request, sourceId), signal) : undefined;
    const directorySource = resolved === undefined ? undefined : parseSourceDirectoryItem(resolved);
    if (resolved !== undefined && (!directorySource || directorySource.id !== sourceId)) throw denied();
    const source = preview ?? directorySource ?? await provider.resolveCreatedReadDocument?.(request, sourceId);
    signal.throwIfAborted();
    if (current() !== scope) throw denied();
    if (!source) {
      const error = denied();
      const epoch = workspaceEpoch?.(requestId);
      if (epoch && !ref && !expectedScope && query.kind === 'find') {
        const recovery = await workspaceFindAlternative(provider, {...request, workspaceControlEpoch: epoch}, sourceId, query,
          () => current() === scope && workspaceEpoch?.(requestId) === epoch);
        signal.throwIfAborted();
        if (recovery && current() === scope && workspaceEpoch?.(requestId) === epoch)
          error.message += '\n' + JSON.stringify(recovery);
      }
      throw error;
    }
    if (query.kind === 'read' && !ref && !linked && !directorySource) throw new Error('请使用定位工具实际返回的网页引用。');
    if (ref && ref.documentId !== source.documentId) throw new Error('引用属于其他文档，请对当前来源重新定位。');
    if (query.kind === 'find' && (!query.text?.trim() || Buffer.byteLength(query.text, 'utf8') > 200)
      || query.kind === 'find' && ref?.sectionIndex !== undefined
      || query.kind === 'outline' && ref !== undefined && (ref.sectionIndex === undefined || ref.offset !== 0)) {
      throw new Error('定位参数无效，请使用同一操作返回的续查引用。');
    }
    const bound = { ...query, ...ref ? { contentVersion: ref.contentVersion } : {} };
    let stage: 'read' | 'validate' = 'read';
    try {
      const result = await provider.read!({ sessionId, requestId: scope.requestId, sourceId, documentId: source.documentId,
        query: bound, signal });
      signal.throwIfAborted();
      stage = 'validate';
      if (current() !== scope || result.sourceId !== sourceId || result.documentId !== source.documentId || result.url !== source.url
        || typeof result.title !== 'string' || result.title.length > 512 || typeof result.capturedAt !== 'string'
        || !Number.isFinite(Date.parse(result.capturedAt))) throw new Error();
      const view = parseBrowserPageView(result.view, bound);
      const reference = (offset: number, sectionIndex?: number): BrowserPageReference => ({ documentId: source.documentId,
        contentVersion: view.contentVersion, offset, ...sectionIndex !== undefined ? { sectionIndex } : {} });
      const sections = view.sections.map(section => ({ ...section, ref: reference(section.start, section.index),
        citation: sectionCitation(source.url, section.anchor) }));
      const { headingPreviews, ...page } = view;
      return { sourceId, documentId: source.documentId, title: result.title, url: source.url, capturedAt: result.capturedAt,
        pageRef: reference(0), nextRef: query.kind === 'outline'
          ? view.nextSectionIndex === null ? null : reference(0, view.nextSectionIndex)
          : view.nextOffset === null ? null : reference(view.nextOffset, query.sectionIndex),
        view: { ...page, ...headingPreviews !== undefined ? { headingPreviews: headingPreviews.map(preview => ({ ...preview })) } : {},
          sections, matches: view.matches.map(match => ({ ...match,
          ref: match.sectionIndex === undefined ? reference(match.offset) : sections.find(s => s.index === match.sectionIndex)!.ref })) } };
    } catch (error) {
      signal.throwIfAborted();
      const code = error instanceof NativeChannelError ? error.code : stage === 'read' ? 'read-failed' : 'invalid-result';
      if (code === 'range-exhausted') throw new Error('读取范围已到末尾（range-exhausted），本次没有新正文。该引用没有后续内容，不要重复读取或自行修改偏移量；这不表示此前已读完整。需要其他内容时，请使用实际返回的其他章节引用，或重新定位。');
      throw new Error(`网页读取失败（${code}）。未获得本次证据；页面或权限变化后须重新定位，旧引用不能代表当前内容。`, { cause: code });
    }
  };
  const waitForText = async (sourceId: string, query: BrowserPageQuery, timeoutMs: number, signal: AbortSignal,
    sessionId?: BrowserContextPreparation['sessionId']) => {
    const scope = current();
    if (!browserSourceReferences(scope).some(source => source.id === sourceId)) throw new Error('只可等待本轮已共享的主页面。');
    const deadline = AbortSignal.timeout(timeoutMs);
    const active = AbortSignal.any([signal, deadline]);
    try {
      for (;;) {
        const result = await waitForAbort(read(sourceId, query, undefined, active, sessionId, scope), active);
        active.throwIfAborted();
        if (result.view.matchCount > 0) return { ...result, waitStatus: 'matched' as const };
        await delay(350, undefined, { signal: active });
      }
    } catch (error) {
      signal.throwIfAborted();
      if (current() !== scope) throw new Error('网页等待已结束（stale-document），请重新定位。');
      if (deadline.aborted && (error === deadline.reason || error instanceof Error && error.cause === deadline.reason))
        throw new Error('网页等待已超时（timeout），本次未确认文字出现。请按需重新观察页面。');
      throw error;
    }
  };
  const output = (operation: 'find' | 'read') => ({ schema: resultSchema,
    render: (_args: unknown, value: unknown) => [{ type: 'text' as const, text: JSON.stringify(value) }],
    presentationMeta: (_args: unknown, value: Awaited<ReturnType<typeof read>>) => pageReadMeta(value, operation),
  });
  const admission = { when: ({ agent }: { agent: { id: string } }) => provider.pageToolsAvailable?.(agent.id) ?? true };
  registerConditionalTool(ctx, defineTool({ name: 'find_in_page',
    description: '定位本轮可读来源的已加载 HTML，包括支持正文读取的本轮新建标签，不搜索外网。传query做字面搜索（英文大小写、连续Unicode空白等价）；省略query列出真实标题结构。headings_only只搜真实标题。返回可直接交给read_page的ref；nextRef用于相同查询续查。空结果仍提供pageRef从正文起点读取。headingPreviews独立列出最多20个真实匹配标题，以sectionIndex关联sections的ref；headingPreviewsTruncated表示还有标题被额度省略，不代表正文已读。sections报告标题层级、范围及未知边界；scanTruncated表示扫描不完整。已共享页预计出现指定内容时可传wait_ms，在同一文档等待文字。waitStatus=matched表示找到文字，超时报告timeout；操作控件请另行观察。',
    parameters: { source_id: { type: 'string', required: true, description: '本轮来源 id，或本轮开页回执中的 createdTabId。' },
      query: { type: 'string', description: '单个字面字符串，最多200 UTF-8字节；省略则列标题。' },
      ref: { ...referenceSchema, description: '同一查询返回的nextRef；初次省略。' }, headings_only: { type: 'boolean' },
      wait_ms: { type: 'integer', description: '可选等待上限（250至5000毫秒）。仅用于已共享页的首次字面搜索，不能与ref一起使用。' },
    }, output: output('find'),
    execute: (args, exec) => {
      const ref = args.ref === undefined ? undefined : parseBrowserPageReference(args.ref);
      if (args.query === undefined && args.headings_only !== undefined) throw new Error('列标题时不使用headings_only。');
      const query: BrowserPageQuery = args.query === undefined ? { kind: 'outline', offset: 0, sectionIndex: ref?.sectionIndex }
        : { kind: 'find', offset: ref?.offset ?? 0, text: args.query, headingsOnly: args.headings_only ?? false };
      if (args.wait_ms !== undefined) {
        if (query.kind !== 'find' || ref || !Number.isSafeInteger(args.wait_ms) || args.wait_ms < 250 || args.wait_ms > 5000)
          throw new Error('等待仅支持首次字面搜索，wait_ms 须在 250 至 5000 毫秒之间。');
        return waitForText(args.source_id, query, args.wait_ms, exec.signal, exec.agent?.id);
      }
      return read(args.source_id, query, ref, exec.signal, exec.agent?.id);
    },
  }), admission);
  registerConditionalTool(ctx, defineTool({ name: 'read_page',
    description: '读取定位结果中的ref或pageRef，单次最多12000 UTF-8字节。标题ref读取该真实章节（含下级标题），nextRef非空则继续分段读取。引用绑定文档和内容快照；旧裸offset不可用。status只描述本次范围：complete不代表整网站或累计阅读完成；partial/未知边界不能声称读全，truncated需继续或报告限制。contextBefore可能在所选章节之外，不计正文覆盖。sections.citation可提供原文跳转URL：heading指向标题，containing-section只指向较粗的上级章节；null表示未确认深链接，可用来源url配章节名。链接不证明已读或答案正确。PDF、跨域iframe和未加载内容不在完整性承诺内。',
    parameters: { source_id: { type: 'string', required: true, description: '定位工具返回的来源 id。' },
      ref: { ...referenceSchema, description: '工具实际返回的引用，原样传回。仅本轮冻结来源目录或linkedSources的首次读取可省略，从正文开头开始。' } }, output: output('read'),
    execute: (args, exec) => {
      const ref = args.ref === undefined ? undefined : parseBrowserPageReference(args.ref);
      return read(args.source_id, { kind: 'read', offset: ref?.offset ?? 0, sectionIndex: ref?.sectionIndex }, ref, exec.signal, exec.agent?.id);
    },
  }), admission);
}
