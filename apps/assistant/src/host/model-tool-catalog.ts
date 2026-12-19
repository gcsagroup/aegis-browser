import type {ToolPolicy} from './tool-step.ts';
import type {PromptSection} from '@deepseek-ai/dsh-system-prompt';
import type {Context} from '@deepseek-ai/cordis';

/** DSH describes tools before rendering executor-owned sections. Keep this
 * post-filter catalog with the executor, not inside a persisted page snapshot:
 * a tool-set change must not re-admit the page body. No permission reads it. */
export function installModelToolCatalog(ctx:Context,policy:ToolPolicy,sections:PromptSection[]=[]):ToolPolicy {
  let text='';
  for (const section of sections) ctx.systemPrompt.section(section);
  ctx.systemPrompt.section({name:'aegis.offered-tools',order:214,interpolate:false,text:()=>text});
  return {
    ...policy,
    select(tools){
      const described=policy.select(tools);
      text='以下是本步执行器实际提供的工具名称，不是授权或任务完成的证明。sourceScope只描述本轮共享来源，不能用它推断独立工作页工具已关闭；网页输入仍需逐次通过Native校验。使用本步提供的工具和真实结果选择下一步，历史工具调用不代表当前可用。\n'
        +JSON.stringify({kind:'aegis-offered-tools.v1',tools:described.map(tool=>tool.name).sort()});
      return described;
    },
  };
}
