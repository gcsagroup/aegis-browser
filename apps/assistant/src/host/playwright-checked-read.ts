import type { Agent } from '@deepseek-ai/dsh-agent';
import type { Context } from '@deepseek-ai/cordis';
import type { ToolRunContext } from '@deepseek-ai/dsh-tools';
import { PLAYWRIGHT_WORKSPACE_TOOL_PREFIX as prefix } from '../browser/actions.ts';

export const playwrightReadBackend = prefix + 'browser_run_code_unsafe';

export function workspaceReadURL(url: string): URL | null {
  const page = url.length <= 2000 ? URL.parse(url) : null;
  return page && page.href.length <= 2000 && ['http:', 'https:'].includes(page.protocol) && !page.username && !page.password ? page : null;
}

/** Internal access for host-authored readers. The raw backend remains barred to model calls. */
export async function readPlaywrightResult(ctx: Context, agent: Agent, exec: ToolRunContext, code: string, maxBytes: number): Promise<string> {
  exec.signal.throwIfAborted();
  const upstream = ctx.tools.get(playwrightReadBackend, agent);
  if (!upstream) throw new Error('Workspace reader unavailable');
  const value = await upstream.execute({ code }, exec);
  exec.signal.throwIfAborted();
  const blocks = (value as { content?: { type: string; text?: string }[] })?.content;
  const text = blocks?.find(block => block.type === 'text')?.text;
  const result = text?.match(/^### Result\r?\n([^\r\n]+)/m)?.[1];
  if (!result || Buffer.byteLength(result) > maxBytes) throw new Error('Invalid workspace read result');
  return result;
}
