import { registerConditionalTool } from './tool-step.ts';
import type { Agent } from '@deepseek-ai/dsh-agent';
import type { Context } from '@deepseek-ai/cordis';
import { defineTool } from '@deepseek-ai/dsh-tools';
import { PLAYWRIGHT_WORKSPACE_TOOL_PREFIX as prefix } from '../browser/actions.ts';
import { playwrightReadBackend, readPlaywrightResult, workspaceReadURL } from './playwright-checked-read.ts';

export const readElementsTool = 'browser_read_elements';
const readFailure = '当前网页元素未能核实。请重新观察工作区标签后再读取。';

// Only this source runs in the page, in its own Chromium world. Input is a JSON value.
const capture = String.raw`({ url, selector, offset }) => {
  if (location.href !== url) throw new Error('Document changed');
  const matches = document.querySelectorAll(selector);
  const rows = [];
  const encode = new TextEncoder();
  let index = offset, bytes = 0;
  for (; index < matches.length && index < offset + 200 && rows.length < 20; index++) {
    const node = matches[index];
    if (!node.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
    const attributes = {};
    for (const name of ['class', 'role', 'aria-label', 'title', 'alt']) {
      const value = node.getAttribute(name);
      if (value !== null) attributes[name] = value.slice(0, 160);
    }
    const row = { tag: node.localName.slice(0, 64), text: (node.innerText ?? '').trim().slice(0, 280), attributes };
    bytes += encode.encode(JSON.stringify(row)).byteLength + 1;
    if (bytes > 8000) break;
    rows.push(row);
  }
  return { url, rows, nextOffset: index < matches.length ? index : null };
}`;

function workspaceReadCode(input: { url: string; selector: string; offset: number }): string {
  const expression = '(' + capture + ')(' + JSON.stringify(input) + ')';
  // Playwright owns Page and transport. Never pass model text as server or page code.
  return `async page => {
    const url = ${JSON.stringify(input.url)};
    const client = await page.context().newCDPSession(page);
    try {
      const contexts = new Map();
      client.on('Runtime.executionContextCreated', ({ context }) => contexts.set(context.id, context));
      await client.send('Runtime.enable');
      const { frameTree: { frame: before } } = await client.send('Page.getFrameTree');
      if (page.url() !== url) throw new Error('Document changed');
      const world = 'aegis-read-elements';
      const { executionContextId } = await client.send('Page.createIsolatedWorld', { frameId: before.id, worldName: world });
      const context = contexts.get(executionContextId);
      if (!context?.uniqueId || context.name !== world || context.auxData?.frameId !== before.id || context.auxData.isDefault !== false)
        throw new Error('Document context unavailable');
      const result = await client.send('Runtime.evaluate', {
        uniqueContextId: context.uniqueId, expression: ${JSON.stringify(expression)}, returnByValue: true, timeout: 1500
      });
      const { frameTree: { frame: after } } = await client.send('Page.getFrameTree');
      if (page.url() !== url || before.id !== after.id || before.loaderId !== after.loaderId || result.exceptionDetails)
        throw new Error('Document changed or invalid selector');
      return result.result.value;
    } finally {
      await client.detach();
    }
  }`;
}

export function installPlaywrightElementReader(ctx: Context, agent: Agent): void {
  registerConditionalTool(ctx, defineTool({
    name: prefix + readElementsTool,
    description: '读取当前独立浏览器主文档的可见元素、文本及 class、role、aria-label、title、alt。适合星级、图标状态等快照没有的字段。使用观察所得的页面 URL 与 CSS 选择器。属性只来自匹配元素本身，可用逗号合并多个选择器一次读取相关字段，结果按文档顺序排列。每次最多 20 条，用 nextOffset 继续。',
    parameters: { url: { type: 'string', required: true }, selector: { type: 'string', required: true }, offset: { type: 'number' } },
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
    async execute({ url, selector, offset = 0 }, exec) {
      const page = workspaceReadURL(url);
      if (!page)
        throw new Error('请提供当前观察中的 HTTP 或 HTTPS 页面地址。');
      if (!selector.trim() || selector.length > 180 || /[\u0000-\u001f\u005b\u005c\u005d]/u.test(selector)
        || !Number.isSafeInteger(offset) || offset < 0 || offset > Number.MAX_SAFE_INTEGER - 200)
        throw new Error('请提供普通 CSS 选择器和有效分页位置。支持标签、class 与组合条件。');
      if (Object.keys(exec.arguments as object).some(key => !['url', 'selector', 'offset'].includes(key)))
        throw new Error('元素读取只能接收页面、选择器与分页位置。');
      try {
        const result = await readPlaywrightResult(ctx, agent, exec, workspaceReadCode({ url: page.href, selector, offset }), 11_000);
        const parsed = JSON.parse(result);
        if (parsed?.url !== page.href || !Array.isArray(parsed.rows) || parsed.rows.length > 20
          || !(parsed.nextOffset === null || Number.isSafeInteger(parsed.nextOffset) && parsed.nextOffset > offset))
          throw new Error(readFailure);
        return result;
      } catch {
        exec.signal.throwIfAborted();
        throw new Error(readFailure);
      }
    },
  }), { when: () => ctx.tools.get(playwrightReadBackend, agent) !== undefined });
}
