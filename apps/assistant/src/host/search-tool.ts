import { registerConditionalTool } from './tool-step.ts';
import type { Context } from '@deepseek-ai/cordis';
import { ToolArgsError, validateJsonSchemaValue, type ToolDefinition } from '@deepseek-ai/dsh-tools';

// Annotate only the model-facing rendering. Citation cards and replay metadata
// keep the exact sources, including entries with no excerpt.
function searchEvidence(value: Parameters<ToolDefinition['output']['render']>[1]) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || !Array.isArray(value.sources)) return value;
  return { ...value, sources: value.sources.map(source => {
    if (!source || typeof source !== 'object' || Array.isArray(source)) return source;
    const excerpt = source.summary || source.snippet;
    return { ...source, summary: typeof excerpt === 'string' && excerpt.trim()
      ? '【索引摘要】' + excerpt : '【仅索引条目】' };
  }) };
}

/** The product permits one query per call; express that directly in the schema. */
export function singleQuerySearch(official: ToolDefinition): ToolDefinition {
  const parameters = { type: 'object' as const, additionalProperties: false,
    properties: { query: { type: 'string' as const, description: 'A single public web search query.' } }, required: ['query'] };
  const mapped = (args: unknown) => args && typeof args === 'object' && 'query' in args ? { queries: [args.query] } : args;
  return { ...official, parameters,
    description: '检索公开网页并返回候选链接和索引摘要。需要核对正文时，将找到的链接交给可用的公开正文抓取或浏览器工具。',
    async execute(args, exec) {
      const violations = validateJsonSchemaValue(parameters, args);
      if (violations.length) throw new ToolArgsError(violations);
      return official.execute(mapped(args), exec);
    },
    output: { ...official.output,
      render: (args, value) => official.output.render(mapped(args), searchEvidence(value)),
      ...official.output.presentationMeta ? { presentationMeta: (args, value) => official.output.presentationMeta!(mapped(args), value) } : {} },
    ...official.presentCall ? { presentCall: args => official.presentCall!(mapped(args)) } : {},
    ...official.presentResult ? { presentResult: (args, result) => official.presentResult!(mapped(args), result) } : {},
    ...official.isConcurrencySafe ? { isConcurrencySafe: args => official.isConcurrencySafe!(mapped(args)) } : {},
  };
}

export function installSingleQuerySearch(ctx: Context, agentCtx: Context): void {
  const official = ctx.tools.get('web_search');
  if (!official) throw new Error('Official search tool is unavailable');
  const tool = singleQuerySearch(official);
  registerConditionalTool(agentCtx, { ...tool,
    async execute(args, exec) {
      if (ctx.tools.get('web_search') !== official) throw new Error('搜索工具配置已变更，请重试。');
      return tool.execute(args, exec);
    },
  }, {
    when: ({ modelSelection }) => ctx.tools.get('web_search') === official && ctx.web.searchReady(modelSelection.provider),
  });
}
