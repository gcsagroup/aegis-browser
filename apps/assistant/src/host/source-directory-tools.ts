import { registerConditionalTool } from './tool-step.ts';
import type {Context} from '@deepseek-ai/cordis';
import {defineTool} from '@deepseek-ai/dsh-tools';
import type {SessionRequestId} from '@deepseek-ai/dsh-api-session-controller/types';
import type {BrowserContextProvider} from './browser-context.ts';
import type {BrowserTurnPayload} from '../browser/turn-context.ts';
import {parseSourceDirectoryPage} from '../browser/source-directory.ts';
import {waitForAbort} from '../abort.ts';

/** Metadata only, using the official claim/execute/persist pipeline. */
export function installSourceDirectoryTool(ctx: Context, provider: BrowserContextProvider,
  current: () => BrowserTurnPayload, claimed: () => string | undefined): void {
  if (!provider.listSourceDirectory) return;
  const available = (sid: string) => {const rid = claimed(); return !!rid && provider.sourceDirectoryAvailable?.(sid, rid) === true;};
  registerConditionalTool(ctx, defineTool({name: 'list_page_sources',
    description: '列出本轮提交时冻结的可读网页来源，仅含id、标题、网址和文档身份，不读取正文。初次省略cursor；nextCursor非空时原样传回续页。结果不含后来新增的标签，也不保证旧来源仍可读。来源id可交给read_page或find_in_page；此目录不提供网页输入或切换授权。',
    parameters: {cursor: {type: 'string', description: '上次结果的nextCursor，原样回传；不可借用其他请求的游标。'}},
    output: {schema: {type: 'string'}, render: (_args, value) => [{type: 'text', text: value}]},
    execute: async (args, exec) => {
      const rid = claimed(), scope = current(); exec.signal.throwIfAborted();
      if (!exec.agent || !rid || scope.requestId !== rid || !scope.sourceDirectory || !available(exec.agent.id))
        throw Error('本轮网页来源目录已结束。');
      if (args.cursor !== undefined && (typeof args.cursor !== 'string' || !args.cursor.length || args.cursor.length > 128)) throw Error('网页来源目录游标无效。');
      const raw = await waitForAbort(provider.listSourceDirectory!({sessionId: exec.agent.id, requestId: rid as SessionRequestId,
        signal: exec.signal}, args.cursor), exec.signal);
      exec.signal.throwIfAborted();
      if (claimed() !== rid || current() !== scope || !available(exec.agent.id)) throw Error('本轮网页来源目录已结束。');
      const page = parseSourceDirectoryPage(raw);
      if (!page || page.total !== scope.sourceDirectory.total || page.nextCursor !== null && page.nextCursor === args.cursor)
        throw Error('网页来源目录结果无效。');
      return JSON.stringify(page);
    },
  }), {when: ({agent}) => available(agent.id)});
}
