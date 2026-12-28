import AgentDefaultModel, { type Config } from '@deepseek-ai/dsh-agent-default-model';
import type { Context } from '@deepseek-ai/cordis';
import type { ModelSelection } from '@deepseek-ai/dsh-agent';

/** Ingress must be closed before calling this; keep the editor active until
 * official fire-and-forget default saves have finished or failed. */
export async function settleModelWrites(host: Context): Promise<void> {
  const owner = host.get('agentDefaultModel');
  if (owner instanceof AssistantDefaultModel) await owner.whenSettled();
}

export class ModelConfigurationBusy extends Error {
  readonly code = 'SETTINGS_BUSY';
  constructor() { super('另一个模型设置正在保存，请稍后重试；草稿已保留。'); }
}

/** Preserve the official default service/config/editor. Its public Promise is
 * the real persistence boundary, including controller fire-and-forget saves.
 * The short configuration fence is unrelated to Agent execution/turn state. */
export default class AssistantDefaultModel extends AgentDefaultModel {
  static inject = ['llm'];
  constructor(private readonly modelContext: Context, config: Config) { super(modelContext, config); }
  private editing = false;
  private settled: Promise<void> = Promise.resolve();
  /** Called after ingress closes, while ConfigEditor and its dependencies live. */
  whenSettled(): Promise<void> { return this.settled; }
  async editModels<T>(edit: (save: (next: ModelSelection) => Promise<void>) => Promise<T>): Promise<T> {
    if (this.editing) throw new ModelConfigurationBusy();
    const completion = Promise.withResolvers<void>(); this.settled = completion.promise;
    this.editing = true;
    try { return await edit(async next => {
      if (next.provider === '' || next.model === '') {
        if (next.provider !== '' || next.model !== '') throw new Error('Default model must specify both provider and model');
        await super.saveSelection({provider: '', model: ''});
      } else {
        await this.modelContext.llm.resolveModelInfo(next.provider, next.model);
        await super.saveSelection(next);
      }
    }); } finally { this.editing = false; completion.resolve(); }
  }
  override async saveSelection(next: ModelSelection): Promise<void> {
    await this.editModels(save => save(next));
  }
}
