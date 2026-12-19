import { registerConditionalTool } from './tool-step.ts';
import type { Context } from '@deepseek-ai/cordis';
import type { Agent } from '@deepseek-ai/dsh-agent';
import type { FileAttachmentRef } from '@deepseek-ai/dsh-attachment';
import { defineTool } from '@deepseek-ai/dsh-tools';
import { fileCodec } from '../files/codec.ts';
import { CODE_TEXT_FORMATS, FILE_FORMATS, FILE_LIMITS, fileFormat, safeFileName, type ExtractedFile } from '../files/formats.ts';
import { fileHandle } from '../files/references.ts';
import { sessionFilesWithStoppedHistory, stoppedClaimedFileAvailable } from './stopped-history.ts';
import { attachmentBytes } from '../files/bytes.ts';
import type { DocumentResearchConfig } from '../documents/config.ts';
import { registerDocumentResearch } from './document-research.ts';

const result = { type: 'string', required: true } as const;

/** Official events/attachments remain authoritative; no workspace or shell tools. */
export function installFileTools(ctx: Context, research?: DocumentResearchConfig) {
  ctx.on('agent/created', ({ agent }) => {
    const files = () => sessionFilesWithStoppedHistory(agent.session.snapshotEvents()).filter(file => fileFormat(file.name));
    // DSH resolves conditional tools after Inbox.claim but before committing
    // user/message. This official signal exposes the reader on the first step;
    // execution still authorizes against the subsequently committed material.
    let proposed: { turn: number; hasFiles: boolean } | undefined;
    agent.ctx.on('agent/inbox/claimed', ({ message, turn }) => {
      if (proposed?.turn !== turn) proposed = { turn, hasFiles: false };
      proposed.hasFiles ||= message.source.kind === 'user' && message.content.some(block => block.type === 'file');
    });
    const cache = new Map<string, ExtractedFile>();
    const available = () => {
      if (files().length || stoppedClaimedFileAvailable(agent.session.snapshotEvents())) return true;
      const boundary = agent.session.snapshotEvents().findLast(event => event.type === 'turn/start' || event.type === 'turn/end');
      return proposed?.hasFiles === true && boundary?.type === 'turn/start' && boundary.data.turn === proposed.turn;
    };
    if (research) registerDocumentResearch(ctx, agent, research, files, available);
    registerConditionalTool(agent.ctx, defineTool({ name: 'read_document',
      description: `读取本会话用户上传或已生成的文件，支持PDF/DOCX/PPTX/XLSX/CSV/TXT/MD/JSON/HTML/RTF/ODF及${CODE_TEXT_FORMATS.join('/')}代码文本。list列出本会话文件和file_handle；file用于其他操作，可传file_handle、精确文件名或原生上传提示中的只读路径；不接受其他本地路径。同名文件会列候选句柄。read返回最多12000字符与next_offset；find字面定位query；outline列页/幻灯片/工作表/段落位置。list/outline的offset是条目序号，read/find是字符位置。按实际范围引用，不能把解析成功当作模型已读完整文件。扫描图、图表、动画与复杂排版可能未提取；不会执行代码、宏、公式、HTML脚本或OCR。`,
      parameters: { file: { type: 'string' }, operation: { type: 'string', enum: ['list', 'read', 'find', 'outline'] },
        query: { type: 'string' }, offset: { type: 'integer' } },
      output: { schema: { type: 'object', additionalProperties: false, properties: { result } }, render: (_args, value) => [{ type: 'text', text: (value as { result: string }).result }] },
      execute: async (args, exec) => {
        if (args.operation === 'list') {
          const all = files(), offset = args.offset ?? 0;
          if (args.file !== undefined || args.query !== undefined || !Number.isSafeInteger(offset) || offset < 0 || offset > all.length) throw new Error('文件列表参数无效。');
          return { result: JSON.stringify({ status: 'listed', text: '这里只列出文件，尚未读取正文。', files: all.slice(offset, offset + 20).map(file => ({ file_handle: fileHandle(file), name: file.name, bytes: file.bytes })),
            next_offset: offset + 20 < all.length ? offset + 20 : null }) };
        }
        if (!args.file?.trim()) throw new Error('请指定文件，或用list列出本会话可读文件。');
        const candidates = files().filter(file => file.name === args.file || fileHandle(file) === args.file || file.attachmentId === args.file || ctx.attachments.fileHostPath(file) === args.file);
        if (!candidates.length) throw new Error('此文件不属于当前会话已提供的材料。');
        if (candidates.length > 1) return { result: JSON.stringify({ status: 'ambiguous', text: '存在多个匹配文件，尚未读取正文。请用对应file_handle选择。',
          candidates: candidates.map(file => ({ file_handle: fileHandle(file), name: file.name, bytes: file.bytes })) }) };
        const file = candidates[0]!, key = `${file.attachmentId}/${file.name}`;
        let parsed = cache.get(key);
        if (!parsed) {
          const value = await fileCodec({ operation: 'parse', name: file.name, data: await attachmentBytes(ctx, file, exec.signal) }, exec.signal);
          if (!('text' in value)) throw new Error('文件提取结果无效。'); parsed = value;
          if (cache.size >= 2) cache.delete(cache.keys().next().value!); cache.set(key, parsed);
        }
        const offset = args.offset ?? 0;
        if (!Number.isSafeInteger(offset) || offset < 0) throw new Error('读取位置无效。');
        const common = { name: file.name, attachmentId: file.attachmentId, extractionStatus: parsed.status, warnings: parsed.warnings,
          limitation: '仅提取可解析文字与表格，未做OCR，不保证图片、图表、动画、公式计算结果或复杂排版完整。', total_characters: parsed.text.length };
        if (args.operation === 'outline') return { result: JSON.stringify({ ...common, sections: parsed.sections.slice(offset, offset + 100), next_offset: offset + 100 < parsed.sections.length ? offset + 100 : null }) };
        if (args.operation === 'find') {
          if (!args.query?.trim() || args.query.length > 200 || offset > parsed.text.length) throw new Error('搜索词或位置无效。');
          const matches = []; let cursor = offset;
          while (matches.length < 20) { const at = parsed.text.indexOf(args.query, cursor); if (at < 0) { cursor = parsed.text.length; break; }
            matches.push({ offset: at, text: parsed.text.slice(Math.max(0, at - 60), at + args.query.length + 100) }); cursor = at + args.query.length; }
          return { result: JSON.stringify({ ...common, matches, next_offset: cursor < parsed.text.length ? cursor : null }) };
        }
        if (offset > parsed.text.length || args.query !== undefined) throw new Error('读取参数无效。');
        let end = Math.min(parsed.text.length, offset + FILE_LIMITS.readCharacters);
        if (end < parsed.text.length && /[\ud800-\udbff]/.test(parsed.text[end - 1]!)) end--;
        return { result: JSON.stringify({ ...common, offset, end_offset: end, text: parsed.text.slice(offset, end), next_offset: end < parsed.text.length ? end : null,
          sections: parsed.sections.filter(section => section.end > offset && section.start < end).slice(0, 100) }) };
      },
    }), { when: available });
    agent.ctx.tools.register(defineTool({ name: 'create_file',
      description: `为用户生成可下载文件。仅生成用户要求的材料；不写任意本机路径。format支持${FILE_FORMATS.join('/')}。content：文档和幻灯片使用Markdown（用标题划分段落/页），csv/xlsx/ods使用带表头的规范CSV，json使用合法JSON；代码文件使用完整源码，不加Markdown代码围栏，保留缩进和换行，只生成不执行。format=html时默认将Markdown转为网页；若content是完整HTML源码，须设置input_format=html原样生成。input_format仅适用于html输出。最多120000字符。内容应保留必要出处与未确认项，工具不替你验证资料。生成成功后界面自动提供真实下载入口，不要编造下载URL。`,
      parameters: { name: { type: 'string', required: true }, format: { type: 'string', enum: FILE_FORMATS, required: true }, content: { type: 'string', required: true },
        input_format: {type: 'string', enum: ['markdown','html']} },
      output: { schema: { type: 'object', additionalProperties: false, properties: {
        file: { type: 'object', required: true, additionalProperties: false, properties: { attachmentId: result, name: result, bytes: { type: 'integer', required: true } } },
        format: result, warnings: { type: 'array', required: true, items: { type: 'string' } } } },
        render: (_args, value) => {
          const created = value as { file: FileAttachmentRef; format: string; warnings: string[] };
          // The UI owns downloads. A CAS digest is an identity, not a URL for
          // the model to turn into a link. Keep the full reference in meta.
          return [{ type: 'text', text: JSON.stringify({ file_handle: fileHandle(created.file), name: created.file.name, bytes: created.file.bytes, format: created.format,
            warnings: created.warnings, download: '界面已提供此文件的下载卡片，无需构造链接。' }) }];
        },
        presentationMeta: (_args, value) => ({ kind: 'aegis-generated-file.v1', ...value as object }),
      },
      execute: async (args, exec) => {
        const value = await fileCodec({ operation: 'generate', format: args.format, content: args.content,
          ...args.input_format !== undefined ? {inputFormat: args.input_format} : {} }, exec.signal);
        if (!('data' in value)) throw new Error('文件生成结果无效。');
        exec.signal.throwIfAborted();
        const stem = safeFileName(args.name).replace(/\.[^.]+$/, '') || 'document';
        const file = await ctx.attachments.saveFile({ data: value.data, name: `${stem}.${args.format}` });
        exec.signal.throwIfAborted(); return { file, format: args.format, warnings: value.warnings };
      },
    }));
    return undefined;
  });
}
