import { registerConditionalTool } from './tool-step.ts';
import type { Agent } from '@deepseek-ai/dsh-agent';
import type { Context } from '@deepseek-ai/cordis';
import type { SessionRequestId } from '@deepseek-ai/dsh-api-session-controller/types';
import { defineTool } from '@deepseek-ai/dsh-tools';
import { PLAYWRIGHT_WORKSPACE_TOOL_PREFIX as prefix } from '../browser/actions.ts';
import { fileCodec } from '../files/codec.ts';
import type { ExtractedFile } from '../files/formats.ts';
import { playwrightReadBackend, readPlaywrightResult, workspaceReadURL } from './playwright-checked-read.ts';

export const readPDFTool = 'browser_read_pdf';
// Leave room for base64 and JSON framing below the MCP stdio 10 MiB limit.
const maxPDFBytes = 6 * 1024 * 1024;
const maxBase64Length = Math.ceil(maxPDFBytes / 3) * 4;
const readFailure = '当前 PDF 正文未能读取。请核对地址。支持当前已缓存、至多 6 MiB 的 PDF。';
const restart = '当前 PDF 文档已变化或上次读取已结束。请从开头重新读取。';

function pdfResourceCode(url: string, priorKey: string | undefined, identityOnly: boolean): string {
  const resource = new URL(url);
  resource.hash = '';
  const lookup = `(async (expected) => {
    if (location.href !== ${JSON.stringify(url)}) throw new Error('Document changed');
    const response = await fetch(${JSON.stringify(resource.href)}, {
      mode: 'same-origin', cache: 'only-if-cached', redirect: 'error', signal: AbortSignal.timeout(3500)
    });
    if (response.status !== 200 || response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/pdf' || !response.body)
      throw new Error('Cached PDF unavailable');
    for (const [name, value] of Object.entries(expected))
      if (response.headers.get(name) !== value) throw new Error('Cached PDF representation changed');
    const reader = response.body.getReader();
    const data = new Uint8Array(${maxPDFBytes});
    let size = 0;
    try {
      while (true) {
        const part = await reader.read();
        if (part.done) break;
        if (size + part.value.byteLength > data.byteLength) throw new Error('PDF too large');
        data.set(part.value, size); size += part.value.byteLength;
      }
      return data.subarray(0, size).toBase64();
    } finally { await reader.cancel(); }
  })`;
  // Page identity stays with Chromium. Cache-only Fetch plus the target's CDP bypass
  // avoids both origin refetch and Service Worker execution, including controller races.
  return `async page => {
    const url = ${JSON.stringify(url)}, resource = ${JSON.stringify(resource.href)};
    if (page.url() !== url) throw new Error('Document changed');
    const client = await page.context().newCDPSession(page);
    try {
      const contexts = new Map();
      client.on('Runtime.executionContextCreated', ({ context }) => contexts.set(context.id, context));
      await client.send('Page.enable');
      const { frameTree: { frame: before, childFrames = [] } } = await client.send('Page.getFrameTree');
      if (before.url !== resource || before.mimeType !== 'application/pdf' || !before.loaderId ||
        childFrames.length > 1 || childFrames.some(child => child.frame.url !== 'about:blank' || child.childFrames?.length))
        throw new Error('Current main document is not a PDF');
      const key = before.id + '/' + before.loaderId;
      if (page.url() === url && (${identityOnly} || key === ${JSON.stringify(priorKey ?? null)})) return { url, key };
      const request = (await page.requests()).findLast(item =>
        item.isNavigationRequest() && item.url() === resource && item.frame() === page.mainFrame());
      if (request?.method() !== 'GET') throw new Error('Current PDF navigation is not a GET');
      const navigated = await request.response();
      if (!navigated || navigated.status() !== 200) throw new Error('Original navigation unavailable');
      const headers = await navigated.allHeaders();
      const expected = Object.fromEntries(['etag', 'last-modified'].filter(name => headers[name]).map(name => [name, headers[name]]));
      await client.send('Runtime.enable');
      const world = 'aegis-pdf-cache-check';
      const { executionContextId } = await client.send('Page.createIsolatedWorld', { frameId: before.id, worldName: world });
      const context = contexts.get(executionContextId);
      if (!context?.uniqueId || context.name !== world || context.auxData?.frameId !== before.id || context.auxData.isDefault !== false)
        throw new Error('Document context unavailable');
      const workerFree = await client.send('Runtime.evaluate', {
        uniqueContextId: context.uniqueId, awaitPromise: true, returnByValue: true, timeout: 1500,
        expression: 'Promise.race([(async () => { const sw = navigator.serviceWorker; return !sw || (!sw.controller && !(await sw.getRegistrations()).length && !sw.controller); })(), new Promise(resolve => setTimeout(() => resolve(false), 1500))])'
      });
      if (workerFree.exceptionDetails || workerFree.result.value !== true || page.url() !== url)
        throw new Error('PDF cache lookup unavailable');
      await client.send('Network.setBypassServiceWorker', { bypass: true });
      const result = await client.send('Runtime.evaluate', {
        uniqueContextId: context.uniqueId, awaitPromise: true, returnByValue: true, timeout: 1500,
        expression: ${JSON.stringify(lookup)} + '(' + JSON.stringify(expected) + ')'
      });
      const { frameTree: { frame: after } } = await client.send('Page.getFrameTree');
      if (page.url() !== url || before.id !== after.id || before.loaderId !== after.loaderId || after.url !== resource
        || result.exceptionDetails || typeof result.result.value !== 'string' || result.result.value.length > ${maxBase64Length})
        throw new Error('PDF unavailable');
      return { url, key, content: result.result.value };
    } finally { await client.detach(); }
  }`;
}

function pdfTextChunk(url: string, pdf: ExtractedFile, offset: number): string {
  const info = { url, status: pdf.status, pageCount: pdf.sections.length,
    limitation: '仅提取可解析文字，未做 OCR。图片、公式和复杂排版可能不完整。' };
  if (pdf.status === 'no-text') return JSON.stringify({ ...info, text: '', nextOffset: null });
  if (offset > pdf.text.length) throw new Error('PDF 正文读取位置无效。');
  let length = Math.min(7500, pdf.text.length - offset);
  while (true) {
    let end = offset + length;
    if (end < pdf.text.length && /[\ud800-\udbff]/u.test(pdf.text[end - 1]!)) end--;
    const result = JSON.stringify({ ...info, offset, text: pdf.text.slice(offset, end), nextOffset: end < pdf.text.length ? end : null });
    if (Buffer.byteLength(result) <= 10_000) return result;
    if (length <= 1) throw new Error(readFailure);
    length = Math.floor(length / 2);
  }
}

export function installPlaywrightPDFReader(ctx: Context, agent: Agent, requestId: () => SessionRequestId | undefined): void {
  let cached: { owner: SessionRequestId; url: string; key: string; pdf: ExtractedFile } | undefined;
  ctx.on('session/event', (session, event) => {
    if (session === agent.session && event.type === 'turn/end') cached = undefined;
  });
  registerConditionalTool(ctx, defineTool({
    name: prefix + readPDFTool,
    description: '读取当前独立浏览器已打开的 PDF 正文。使用观察得到的 PDF 页面 URL，按 nextOffset 分段读取。返回页标和可提取文字，扫描图及公式排版可能缺失。此工具仅阅读页面中的 PDF。',
    parameters: { url: { type: 'string', required: true }, offset: { type: 'number' } },
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
    async execute({ url, offset = 0 }, exec) {
      const page = workspaceReadURL(url);
      if (!page || !Number.isSafeInteger(offset) || offset < 0
        || Object.keys(exec.arguments as object).some(key => !['url', 'offset'].includes(key)))
        throw new Error('请提供当前 PDF 页面地址与有效的读取位置。');
      const owner = requestId();
      exec.signal.throwIfAborted();
      if (!owner) throw new Error(readFailure);
      const prior = cached?.owner === owner && cached.url === page.href ? cached : undefined;
      if (offset > 0 && !prior) throw new Error(restart);
      let document: { key: string; data: Buffer } | undefined;
      try {
        const code = pdfResourceCode(page.href, prior?.key, offset > 0);
        const result = JSON.parse(await readPlaywrightResult(ctx, agent, exec, code, maxBase64Length + 10_000));
        if (requestId() !== owner || result?.url !== page.href || typeof result.key !== 'string' || !result.key || result.key.length > 200)
          throw new Error(readFailure);
        if (prior && prior.key === result.key && result.content === undefined)
          return pdfTextChunk(page.href, prior.pdf, offset);
        cached = undefined;
        if (offset === 0) {
          if (typeof result.content !== 'string' || result.content.length > maxBase64Length) throw new Error(readFailure);
          const data = Buffer.from(result.content, 'base64');
          if (data.byteLength > maxPDFBytes || data.toString('base64') !== result.content || data.subarray(0, 5).toString('ascii') !== '%PDF-')
            throw new Error(readFailure);
          document = { key: result.key, data };
        }
      } catch {
        exec.signal.throwIfAborted();
        throw new Error(readFailure);
      }
      if (!document) throw new Error(restart);
      const parsed = await fileCodec({ operation: 'parse', name: 'workspace.pdf', data: document.data }, exec.signal);
      exec.signal.throwIfAborted();
      if (requestId() !== owner || !('text' in parsed)) throw new Error(readFailure);
      cached = { owner, url: page.href, key: document.key, pdf: parsed };
      return pdfTextChunk(page.href, parsed, offset);
    },
  }), { when: () => ctx.tools.get(playwrightReadBackend, agent) !== undefined });
}
