import type { Context } from '@deepseek-ai/cordis';
import type { Agent } from '@deepseek-ai/dsh-agent';
import type { ToolSchema } from '@deepseek-ai/dsh-llm';
import {PUBLIC_MAP, publicMapSchema} from './firecrawl-contract.ts';
import type { ToolBatchInput, ToolBatchResult, ToolDefinition } from '@deepseek-ai/dsh-tools';

interface StepInput {
  readonly agent: Agent;
  readonly signal: AbortSignal;
  readonly modelSelection: { provider: string; model: string };
  readonly definitions: readonly ToolDefinition[];
}

export interface ToolPolicy {
  readonly serial?: boolean;
  select(tools: readonly ToolDefinition[]): readonly ToolDefinition[];
  project?(schema: ToolSchema): ToolSchema;
  execute(input: ToolBatchInput, next: () => Promise<ToolBatchResult>): Promise<ToolBatchResult>;
}

const admission = Symbol.for('aegis.conditional.v1');
const step = Symbol.for('aegis.tool-step.v1');
type Admission = (input: StepInput) => boolean | Promise<boolean>;

export function registerConditionalTool(ctx: Context, tool: ToolDefinition, options: { when: Admission }) {
  Object.defineProperty(tool, admission, { value: options.when });
  return ctx.tools.register(tool);
}

// Run asynchronous product checks outside the synchronous registry. DSH still
// captures the original definitions and checks their identity at dispatch.
export function installToolPolicy(agent: Agent, policy: ToolPolicy) {
  const prepare = async (input: StepInput) => {
    if (input.agent !== agent) throw new Error('Tool policy scope mismatch');
    const visible = await Promise.all(input.definitions.map(async tool => {
      const when = Object.getOwnPropertyDescriptor(tool, admission)?.value as Admission | undefined;
      return when === undefined || await when(input);
    }));
    input.signal.throwIfAborted();
    const allowed = new Set(policy.select(input.definitions.filter((_, index) => visible.at(index))));
    if (![...allowed].some(tool => tool.name === PUBLIC_MAP)) return { ...policy, allowed };
    return { ...policy, allowed, project(schema: ToolSchema) {
      return publicMapSchema(policy.project?.(schema) ?? schema);
    } };
  };
  Object.defineProperty(agent, step, { value: Object.assign(prepare, { settleFailedClaims: true }) });
}
