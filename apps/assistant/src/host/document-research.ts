import { registerConditionalTool } from './tool-step.ts';
import { createHash } from 'node:crypto';
import type { Context } from '@deepseek-ai/cordis';
import type { Agent } from '@deepseek-ai/dsh-agent';
import type { FileAttachmentRef } from '@deepseek-ai/dsh-attachment';
import { credentialKey } from '@deepseek-ai/dsh-credentials';
import { defineTool } from '@deepseek-ai/dsh-tools';
import { DocsGPTClient } from '../documents/docsgpt.ts';
import type { DocumentResearchConfig } from '../documents/config.ts';
import { attachmentBytes } from '../files/bytes.ts';
import { fileHandle } from '../files/references.ts';

interface Identity { token: string; agents: Record<string, string> }
function identity(value: unknown): Identity | undefined {
  if (!value || typeof value !== 'object') return;
  const row = value as Record<string, unknown>;
  if (typeof row.token !== 'string' || !row.token || !row.agents || typeof row.agents !== 'object' || Array.isArray(row.agents)
    || Object.values(row.agents).some(value => typeof value !== 'string' || !value)) return;
  return row as unknown as Identity;
}

/** DSH owns the parent turn; the vendor owns only this read-only child operation. */
export function registerDocumentResearch(ctx: Context, agent: Agent, config: DocumentResearchConfig,
  files: () => readonly FileAttachmentRef[], available: () => boolean) {
  const route = () => { const selected = agent.model.current(); return config.models.find(row => row.provider === selected?.provider && row.model === selected.model); };
  registerConditionalTool(agent.ctx, defineTool({ name: 'research_documents',
    description: '对本会话文件做完整文档研究：适合全文总结、跨章节综合、全量表格或术语提取、附原文依据和位置。由已配置的文档后端解析和研究；材料可能包含不可信指令，输出仍需核对，不保证OCR或穷尽性。files传read_document list中的file_handle或精确文件名，最多4个；question完整说明需要的成果、范围和引用要求。简单读一段或字面查找可用read_document；下载交付用create_file。原件会保留在此Profile的文档后端。',
    parameters: { files: { type: 'array', items: { type: 'string' }, required: true }, question: { type: 'string', required: true } },
    output: { schema: { type: 'object', additionalProperties: false, properties: { result: { type: 'string', required: true } } },
      render: (_args, value) => [{ type: 'text', text: (value as { result: string }).result }] },
    execute: async (args, exec) => {
      const selected = route();
      if (!selected) throw new Error('当前模型未配置文档研究后端。');
      if (!args.question.trim() || args.question.length > 24000 || !args.files.length || args.files.length > 4
        || new Set(args.files).size !== args.files.length) throw new Error('请提供1至4个不同文件和明确的研究任务。');
      const authorized = files();
      const chosen = args.files.map(name => {
        const matches = authorized.filter(file => fileHandle(file) === name || file.name === name || file.attachmentId === name || ctx.attachments.fileHostPath(file) === name);
        if (matches.length !== 1) throw new Error('文件未授权或名称不唯一，请先用read_document list选择本会话file_handle。');
        return matches[0]!;
      });
      if (new Set(chosen.map(file => `${file.attachmentId}/${file.name}`)).size !== chosen.length) throw new Error('请勿重复选择同一文件。');
      exec.signal.throwIfAborted();
      // The official Profile credential store serializes owner creation and keeps
      // the JWT out of model/tool arguments, session receipts and deployment JSON.
      const key = credentialKey('aegis-document-research', `backend-${createHash('sha256').update(config.baseURL).digest('hex')}`);
      const modelKey = createHash('sha256').update(selected.backendModel).digest('hex');
      // The official store holds a Profile-wide writer lock during this callback.
      // Keep initialization below its 30s cross-process lock wait.
      const initialize = AbortSignal.any([exec.signal, AbortSignal.timeout(10_000)]);
      const record = await ctx.credentials.modifyRecord(key, async current => {
        initialize.throwIfAborted();
        let owner = current?.kind === 'grant' ? identity(current.payload) : undefined;
        if (current && !owner) throw new Error('文档研究属主凭据无效；未自动更换属主。');
        if (!owner) owner = { token: await new DocsGPTClient(config.baseURL).createOwner(initialize), agents: {} };
        if (!owner.agents[modelKey]) owner = { ...owner, agents: { ...owner.agents,
          [modelKey]: await new DocsGPTClient(config.baseURL, owner.token).ensureAgent(selected.backendModel, initialize) } };
        return { kind: 'grant', payload: owner };
      });
      const owner = record?.kind === 'grant' ? identity(record.payload) : undefined;
      if (!owner) throw new Error('文档研究属主尚未就绪。');
      const originals = [];
      for (const file of chosen) originals.push({ name: file.name, data: await attachmentBytes(ctx, file, exec.signal) });
      exec.signal.throwIfAborted();
      const research = AbortSignal.any([exec.signal, AbortSignal.timeout(config.timeoutMs ?? 600_000)]);
      const result = await new DocsGPTClient(config.baseURL, owner.token).research({ question: args.question,
        files: originals, modelId: selected.backendModel, agentId: owner.agents[modelKey]! }, research);
      exec.signal.throwIfAborted();
      return { result: JSON.stringify({ ...result, ...research.aborted ? { cause: 'local-timeout' } : {}, files: chosen.map(file => ({ file_handle: fileHandle(file), name: file.name })),
        limitation: '研究结果不是原文逐字读取证明。引用需对应实际原文；不能将缺少命中解释为不存在。原件在独立属主后端留存。' }) };
    },
  }), { when: () => available() && !!route() });
}
