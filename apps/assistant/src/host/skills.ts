import type { Context } from '@deepseek-ai/cordis';
import type { Agent } from '@deepseek-ai/dsh-agent';
import type {} from '@deepseek-ai/dsh-working-directory';
import type {} from '@deepseek-ai/dsh-skill';
import type {} from '@deepseek-ai/dsh-tool-skill';

export const inject = ['agents', 'workingDirectory'];
export async function setAssistantWorkingDirectory(ctx: Context, agent: Agent, directory: string, signal?: AbortSignal): Promise<void> {
  if (ctx.workingDirectory.get(agent.session) === directory) return;
  const existing = new Set(agent.inbox.nextStep.map(message => message.id));
  await ctx.workingDirectory.set(agent, directory, signal);
  // Initialization is not a user command. Keep the durable cwd without queueing a model turn.
  for (const message of agent.inbox.nextStep) {
    if (!existing.has(message.id) && message.source.kind === 'working-directory') agent.inbox.remove(message.id);
  }
}

export async function apply(ctx: Context, config: { directory?: string }): Promise<void> {
  // Browser sessions have no code workspace. Use the existing Profile directory,
  // including when a recovered Session's original launch directory disappeared.
  const { directory } = config;
  if (directory) ctx.on('agent/created', async ({ agent, signal }) => {
    await setAssistantWorkingDirectory(ctx, agent, directory, signal);
  });
  const native = await import(new URL('../../vendor/tool-skill.js', import.meta.url).href);
  await ctx.plugin(native).await();
}
