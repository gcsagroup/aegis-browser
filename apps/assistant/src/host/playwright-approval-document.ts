import { randomUUID } from 'node:crypto';
import type { Agent } from '@deepseek-ai/dsh-agent';
import type { Context } from '@deepseek-ai/cordis';
import { ToolCallId } from '@deepseek-ai/dsh-llm';
import { ToolExecutionPipeline, executeToolBatch } from '@deepseek-ai/dsh-tools/pipeline';
import { defineTool, type ToolExecution } from '@deepseek-ai/dsh-tools';
import { PLAYWRIGHT_WORKSPACE_TOOL_PREFIX as prefix } from '../browser/actions.ts';
import { readPlaywrightResult } from './playwright-checked-read.ts';

export type WorkspaceDocument = { frame: string; loader: string; url: string; targetId?: string; viewport?: number[]; subframes?: boolean };

export function sameWorkspaceDocument(before: WorkspaceDocument, after: WorkspaceDocument | undefined): boolean {
  return !!after && before.frame === after.frame && before.loader === after.loader && before.url === after.url;
}

/** CSS visual viewport: pageX/Y, offsetX/Y, width, height, scale. Never device-pixel metrics. */
export function sameWorkspaceViewport(before: WorkspaceDocument, after: WorkspaceDocument | undefined): boolean {
  return sameWorkspaceDocument(before, after) && !!before.viewport && !!after?.viewport
    && before.viewport.every((value, index) => value === after.viewport![index]);
}

export function workspaceDocumentLabel(document: WorkspaceDocument): string {
  const url = new URL(document.url);
  url.username = url.password = url.search = url.hash = '';
  return url.href.slice(0, 500);
}

/** The probe is admitted by a private DSH tool set, never registered in the model catalog. */
export function createPlaywrightApprovalDocumentProbe(ctx: Context, agent: Agent) {
  const probe = defineTool({
    name: prefix + 'browser_approval_document',
    description: 'Read Chromium identity for the current Playwright approval.',
    parameters: { index: { type: 'number' }, viewport: { type: 'boolean' } },
    output: { schema: { type: 'object', additionalProperties: false, properties: {
      frame: { type: 'string', required: true },
      loader: { type: 'string', required: true },
      url: { type: 'string', required: true },
      targetId: { type: 'string' },
      viewport: { type: 'array', items: { type: 'number' } },
      subframes: { type: 'boolean' },
    } }, render: () => [] },
    async execute({ index, viewport }, exec) {
      const code = `async current => {
        const index = ${JSON.stringify(index ?? null)};
        const page = index === null ? current : current.context().pages()[index];
        if (!page || page.isClosed()) throw new Error('Target tab unavailable');
        const pageUrl = page.url();
        let client;
        try {
          client = await page.context().newCDPSession(page);
        } catch (error) {
          // Aegis intentionally does not expose a second CDP attachment for
          // Playwright's initial about:blank target. The official Page object
          // is already attached, so use its frame identity for this one
          // pre-navigation approval probe and keep the normal CDP identity
          // path for committed documents.
          if (pageUrl !== 'about:blank') throw error;
          const frameId = page.mainFrame()?._guid;
          if (typeof frameId !== 'string' || !frameId) throw error;
          let viewport;
          if (${viewport === true}) {
            viewport = await page.evaluate(() => {
              const v = window.visualViewport;
              return [window.scrollX, window.scrollY, v?.offsetLeft ?? 0, v?.offsetTop ?? 0,
                v?.width ?? window.innerWidth, v?.height ?? window.innerHeight, v?.scale ?? 1];
            });
          }
          return { frame: frameId, loader: 'initial:' + frameId, url: pageUrl,
            ...(viewport ? { viewport, subframes: page.frames().length > 1 } : {}) };
        }
        try {
          const { frameTree: tree } = await client.send('Page.getFrameTree');
          const { frame } = tree;
          const loader = typeof frame.loaderId === 'string' && frame.loaderId ? frame.loaderId
            : frame.url === 'about:blank' && pageUrl === 'about:blank' ? 'initial:' + frame.id : undefined;
          if (!loader) throw new Error('Workspace document loader unavailable');
          const { targetInfo } = await client.send('Target.getTargetInfo');
          const targetId = targetInfo?.targetId;
          if (typeof targetId !== 'string' || !targetId) throw new Error('Workspace target identity unavailable');
          let viewport;
          if (${viewport === true}) {
            const { cssVisualViewport: v } = await client.send('Page.getLayoutMetrics');
            viewport = [v.pageX, v.pageY, v.offsetX, v.offsetY, v.clientWidth, v.clientHeight, v.scale];
            const { frameTree: { frame: after } } = await client.send('Page.getFrameTree');
            if (frame.id !== after.id || frame.loaderId !== after.loaderId) throw new Error('Document changed');
          }
          return { frame: frame.id, loader, url: pageUrl, targetId,
            ...(viewport ? { viewport, subframes: page.frames().length > 1 } : {}) };
        } finally {
          await client.detach();
        }
      }`;
      const document = JSON.parse(await readPlaywrightResult(ctx, agent, exec, code, 5000)) as Partial<WorkspaceDocument> | null;
      if (!document || typeof document.frame !== 'string' || !document.frame || document.frame.length > 128
        || typeof document.loader !== 'string' || !document.loader || document.loader.length > 128
        || typeof document.url !== 'string' || document.url.length > 4096 || !URL.canParse(document.url)
        || document.targetId !== undefined && (typeof document.targetId !== 'string' || !document.targetId || document.targetId.length > 128)
        || viewport && (!Array.isArray(document.viewport) || document.viewport.length !== 7
          || !document.viewport.every(value => typeof value === 'number' && Number.isFinite(value))
          || document.viewport[4]! <= 0 || document.viewport[5]! <= 0 || document.viewport[6]! <= 0 || typeof document.subframes !== 'boolean'))
        throw new Error('Workspace document unavailable');
      return document as WorkspaceDocument;
    },
  });
  const pipeline = new ToolExecutionPipeline(ctx, {
    get: (name, scope) => scope === agent && name === probe.name ? probe : undefined,
  });
  return {
    owns(exec: ToolExecution) {
      return exec.agent === agent && exec.definition === probe && exec.name === probe.name;
    },
    async read(signal: AbortSignal, index?: number, viewport = false): Promise<WorkspaceDocument | undefined> {
      const { results } = await executeToolBatch({ agent, signal, maxParallelToolCalls: 1, calls: [{
        type: 'tool-call', id: ToolCallId(randomUUID()), name: probe.name,
        arguments: JSON.stringify({ index, viewport }),
      }] }, pipeline);
      const result = results[0]?.result;
      return result && !result.isError ? result.value as WorkspaceDocument : undefined;
    },
  };
}
