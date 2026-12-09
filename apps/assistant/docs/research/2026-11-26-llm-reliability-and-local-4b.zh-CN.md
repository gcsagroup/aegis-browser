# LLM成熟做法与内置4B现状：只读调研

2026-11-26。本轮按用户要求查看其它产品/框架LLM机制，同时核对经理提到的内置4B。只读源码、官方文档及已有实验资产；未修改产品代码/依赖/dist，未启动或下载4B，未变更现有模型选择或系统网络。Gemma服务排查按用户要求停止。

## 结论先行

1. 本机有4B研究资产，不等于当前侧栏已经具备随产品启动、开箱可用的通用4B。当前交付未完成。
2. 已有DSH请求恢复应继续复用；不要再套产品重试器或整任务重放器。需要分别考虑服务选择、持续故障，以及本机推理引擎生命周期。
3. 成熟做法不是统一某个超时秒数。应区分响应头、流中间停顿和整次请求；仅按实际掌握的阶段给用户反馈。
4. 本机4B候选能力、设备资源与安装/启动需要另行验收；旧CUA专项模型不能凭参数大小升级为通用聊天主模型或自动备用。

## 已确认的4B现状

- 实际文件存在：.artifacts/cua-s1-4b-compare-20261116/models/quant-multimodal-q4km/GGUF/cua-s1-4b-0.2-multimodal-Q4_K_M.gguf，2,741,242,176B；同目录mmproj-cua-s1-4b-0.2-multimodal-F16.gguf，672,423,392B。合计3,413,665,568B，约3.41GB；不是运行内存或显存占用。
- 来源记录quant-provenance.json写明cua-ai/cua-s1-4b-0.2 multimodal适配，base为Qwen/Qwen3.5-4B；记录有冻结revision。此次只确认文件存在/大小和历史来源记录，没有重新散列或加载权重。
- 2026-11-17 quant-cpu-stage-review等记录属于受限候选截图选择与私有闭环。该量化CPU轨有慢和重复动作等问题，报告明确无产品接入；不是通用聊天、当前DSH完整Agent或所有4B模型能力结论。不能与另一个4B服务端68项分数混用。
- 当前apps/assistant/src、scripts及package中未发现该CUA/GGUF/llama运行时的自动启动接线。当前Host仍是公司HTTP route与用户配置官方PiAI route；手工接一个localhost API不等于随包交付。
- 指定旧测试Profile还出现Chromium的gemma4_4b solution_config.binarypb（三个小型配置文件）。它们不是权重，也不能证明当前DSH侧栏已接入Chromium端侧AI。
- 经理具体指通用聊天4B、CU专用4B还是Chromium端侧模型，现有信息无法确定；实现前要明确用途。本轮不猜选型。

独立审查复核两文件大小、来源记录、旧CPU报告及当前接线，结论一致。未调用4B推理，也未动用户Profile。

## 其它产品/框架的可借鉴做法

| 对象 | 已核实做法 | 对Aegis的含义 |
|---|---|---|
| OpenCode | 官方文档区分headerTimeout、chunkTimeout、整体timeout；当前固定源码在退避前发布RetryScheduled，带attempt与下次时间 | 学阶段与正式重试事件，不照抄它的默认分钟数。用户应知道正在连接、等待输出或等待重试，而非由前端猜排队 |
| LiteLLM | 官方文档区分retry/fallback/cooldown；Router关闭下层SDK重试，按错误类别及Retry-After处理。配置的备用目标仍检查访问与预算 | 唯一重试负责人；连续失败可评估短暂冷却，但不能在只有一个可用服务时盲目熔断，也不能把任意已配置外部服务当成隐形备用 |
| LiteLLM流恢复 | 默认在尚未向调用者交付内容时才能透明重试；其可选中途续写限制于符合条件的纯文本，含工具调用等不会这样继续 | Agent重试须以正式请求/attempt为边界，不能把部分工具输出或已执行动作当成没发生，更不能重放完整网页任务 |
| Ollama本机调度 | 固定源码有有界待处理队列、busy错误、请求context、模型引用计数及空闲到期卸载 | 本机引擎负责排队/内存/模型进程，不应让侧栏客户端维护另一个Agent循环。忙/加载失败是可解释事实 |
| LM Studio/llmster | 文档将桌面界面、后台推理服务和CLI分开；提供按需加载、空闲TTL、JIT模型驱逐 | 内置4B需要模型资产和生命周期管理，不只是添加模型名字；如果连接用户共享的外部服务，也不能擅自卸载其它程序正在使用的模型 |

这不是建议安装整套LiteLLM、LM Studio或替换DSH；借鉴职责和失败边界。未将任何一个产品的默认值称为行业统一标准。

## 对照当前项目

当前依赖为dsh-llm-pi-ai/dsh-llm-retry 0.2.2-rc.1、PiAI1.5.0。host.ts明确挂官方model-request-retry；company-provider.ts设置单次请求超时、语义流idle与正常模式最多一次重试。正式llm/retry、retry-started、turn/end已有真实链路证据，取消与退避由官方模块收敛；Client只展示事实。

公司路径另有精确token-count前置，失败可以发生在模型生成发出之前。研究时必须把它和生成等待分开；探针目前能区分HTTP头、字节、模型事件和下游消费，但不能证明服务端排队原因。

目前尚未据此验证：跨轮提供方冷却、获授权备用切换、完整本机模型资产管理。不能把‘当前测试没覆盖’写成‘官方框架一定没有’。下一步若优化，先核官方扩展点与配置合同，做窄的失败序列验证，再决定是否实现。

## 建议职责边界（草案，未实现）

```mermaid
flowchart LR
  UI["侧栏：输入、真实进度、停止/重试"] --> Host["官方DSH Host：轮次、attempt、取消、终态"]
  Host --> Adapter["官方模型Adapter：格式、流、凭据引用"]
  Adapter --> Remote["用户配置的远端服务"]
  Adapter -. "本机API（候选能力通过后）" .-> Engine["专用本机推理服务"]
  Manager["本机模型管理：下载/校验/加载/资源/卸载"] -. "仅管理所属资源" .-> Engine
```

- Host继续拥有任务和工具执行；本机模型管理只拥有引擎和资产，不新增聊天历史库、重放队列或取消状态机。
- 提供方故障显示具体可证阶段，保留草稿与正式历史；实际模型变更明确告知。备用只在用户允许的提供方/数据范围内，能力不匹配则优雅结束。
- 本机模式不得自动外发到云端；模型或服务未就绪要显示原因与明确恢复入口。冷加载/设备不足等原因要由管理器或引擎事实提供，不能前端编造。
- 内置4B的最小交付门槛是资产和引擎准备、资源/就绪检查、普通对话与目标工具能力、停止/崩溃/重启、离线与低资源失败、安装升级生命周期。当前这些不能由旧专项试验代替。

这些是研究建议，不是已通过验收或已决定替换的架构。先明确4B用途，再决定具体引擎/模型，保持范围可维护。

## 主来源与固定身份

- [OpenCode Providers/Timeouts](https://opencode.ai/docs/providers/#timeouts)；[实际重试事件源码](https://github.com/anomalyco/opencode/blob/63261c1c5d617002461a06178fdb5b98c26c15b7/packages/core/src/session/runner/retry.ts)。旧packages/opencode路径404后已从同一commit完整树定位新路径，未沿用旧代码。
- [LiteLLM reliability](https://docs.litellm.ai/docs/router/learn/reliability)；[固定冷却实现](https://github.com/BerriAI/litellm/blob/920e7be6f86ef20c474b8b3bc5616ca542ee73bb/litellm/router_utils/cooldown_handlers.py)。官方文档200字范围内作机制摘要，没有引用其全套默认常量作为产品配置。
- [Ollama本机FAQ](https://docs.ollama.com/faq)；[固定调度源码](https://github.com/ollama/ollama/blob/b207a5a319ba8bd21d5ca607cfb460b46ad6f946/server/sched.go)。
- [LM Studio组件职责](https://lmstudio.ai/docs/app/basics/lmstudio-vs-llmster-vs-lms)；[TTL/Auto-Evict](https://lmstudio.ai/docs/developer/core/ttl-and-auto-evict)。未宣称读到闭源引擎内部实现。

公开源码只下载保存供阅读，没有运行。元数据及文件在 .artifacts/llm-mature-patterns-20261126/。当前项目状态来自实际源码/本机文件；旧4B结论明确保留旧日期及范围。

独立审查已复核上述4B资产、项目接线与固定官方来源，未发现本范围事实或表述错误。结论只属于只读研究，不代表实现/产品验收或选型批准。
