# CU 观察冗余与上下文管理取证

结论：本轮问卷和报名表的重复页面信息占比很高，存在工程优化空间。不能把频繁压缩全部归给模型，也不能把“82% 节点重复”当成能省 82% 总 tokens。当前尚未改动模型输入、返回格式或压缩策略，以下为取证及候选方案。

## 实际日志

只读用户本轮已授权的两份正式会话日志，对每个同 sourceId / documentId 的非空页面观察，逐节点比较完整 JSON（包括 node_id、字段值和状态），不按模型解释判断重复。只保存大小、散列、结构及计数，不在报告披露网页正文、填写值或完整 URL。零节点动作回执不算页面快照，也不重置上一次快照。

| 会话／轮次 | 完整观察 | 返回正文总大小 | 与此前同页观察逐项完全相同的节点 | 边界 |
| --- | ---: | ---: | ---: | --- |
| 40e6／满意度问卷 | 8 | 112,441 bytes | 后续 1,092 个节点中 897 个，82.1% | 初次观察不进入重复率分母；节点重复率不是 tokens 节省率 |
| b5e／首轮报名表 | 5 | 31,570 bytes | 后续 272 个节点全部相同 | 反复观察没有返回新的节点状态，不等于页面所有隐藏状态都未变 |
| b5e／再次报名表 | 4 | 43,237 bytes | 464 个节点中 396 个，85.3% | 包含同文档上一轮观察作为比较基线 |
| b5e／申请表 | 5 | 59,985 bytes | 后续 502 个节点中 488 个，97.2% | 有字段变化，但大量说明和控件信息重复 |

这些观察最初均作为 `surfaceOp: append` 的正式工具结果追加。现有 DSH 通用摘要会在之后替换部分旧观察：官方 surface 回放确认，40e6 的两个摘要分别移出了 5 和 7 份旧观察，b5e 分别移出了 7 和 6 份。缺口是**通用摘要之前缺少 CU 专项的旧观察精简**，并非系统完全没有历史替换。已有网页节选去重处理 runtime-context，不等于 CU 工具观察去重。工具回执中的状态字段本身远小于 nodes。

满意度问卷的主模型请求输入（含缓存读取）由 4,452 增至 48,521 tokens；24 个实际用量样本累计输入 634,416，其中日志报告缓存读取 587,040。累计输入不是同时占用窗口的大小，也不代表这么多 tokens 全部重新计算或计费；服务实际调度和收费未测。缓存命中不移除上下文内的旧内容。

两会话成功摘要共 4 次、约 83.227 秒，另 7 次在 1–3ms 因当前任务保护而拒绝，未调用摘要模型。当前任务保护避免正在执行的原文和状态被摘要替换，应继续保留。触发频繁与结果累积已确认，尚不以此认定阈值错误。

可复跑的私有取证：`.artifacts/cu-click-repair-20261116/context-cost.mjs`，输出 `context-cost.json` 含读取时正式日志 SHA256、长度和截止 seq；压缩及逐轮记录见同目录 `manual-compactions.json`。未访问生产账号或执行网页操作。

## 参考实现

| 来源 | 核对到的机制 | 对 Aegis 的意义与限制 |
| --- | --- | --- |
| [Browser Use 0.13.10 源码](https://github.com/browser-use/browser-use/blob/0.13.10/browser_use/agent/message_manager/service.py) | `prepare_step_state` 清除单步 context；`_set_message_with_type` 替换当前 state slot；另用 agent_history_items 记录历史结果 | 当前页面与历史进展分开，避免整页逐步叠加。此处核对固定版本，不冒称最新主线；其 memory 并非全部为浏览器独立验证的事实，不能照搬为成功凭据 |
| [agent-browser 精简快照](https://agent-browser.dev/snapshots)与[差异比较](https://agent-browser.dev/diffing) | 可按可交互项、结构、深度、区域精简；支持 snapshot diff | 可减少无关内容，但仅交互项可能丢失表单校验、价格、说明和结果证据；差异需要可靠基线，导航或基线丢失时应重新提供完整观察 |
| [Anthropic context editing](https://platform.claude.com/docs/en/build-with-claude/context-editing) | 清理旧工具结果、保留最近结果与完整客户端历史；提醒清理会影响缓存前缀 | 学习保留策略和缓存权衡，不把 Claude 专用 API 配置直接发给 Gemma |
| [DSH 官方结果裁剪](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/compaction/compaction-tool-result-pruner/README.md)及[源码](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/compaction/compaction-tool-result-pruner/src/index.ts) | 压力满足后，无模型地裁剪超长结果，完整原事件留在日志，使用官方 surface replace 与 shadow-price 协议 | 当前 Host 未挂载该可选插件。默认头尾截断没有识别页面 JSON、最新观察或任务证据，不能直接全局启用；落地前要核对当前固定发行版的合同 |

## 建议的最小隔离对照

先测“最新完整观察＋精简旧观察”，与现版本同任务三轮对照。完整原始日志保留，模型输入的缩减复用 DSH 持久替换协议，不在 provider 请求末端偷偷删消息、不新增会话主库。不同时更换原生执行器、模型或压缩阈值。

保留用户要求、最新真实控件状态和可操作 ref、动作结果、错误／取消／提交拒绝事实、必要变化及读取证据；只对已被同页后续观察取代的整页信息做确定性精简。不同文档、滚动后新增信息、截断／不完整结果及引用证据不因“看起来相似”自动丢弃。普通网页阅读结果不是 CU 快照，不纳入该实验。

先在固定日志离线回放核对节省量、有效 JSON 和事实不丢；再用真实 Gemma 检验完成情况、错误、输入峰值／累计量、缓存读取、总耗时及摘要次数。每一步修改历史可能破坏缓存，因此对照中同时衡量分批清理与逐步清理，不能仅按文本最短选择。此方案尚未接入，不宣称已改善耗时或完成率。
