# EvidenceProjection 的源码映射与边界

基线：2272e865。此规格检查执行记录的领域结果分类、身份、结束迟回和外层指定版本过滤，不执行工具，也不约束模型自由文本。

| 抽象 | 当前实现依据 | 证明边界 |
| --- | --- | --- |
| turn/step/call 三元身份；首次 result | src/client/execution-records.ts 的 projectExecutionRecords | 输入为已加载正式事件；未建模分页读取、畸形 JSON 或全部审批关联 |
| search returned 为 snippet；read returned 为 material | searchDisplay、pageReadingDisplay、publicReadOutcome | 资料返回不证明整页、逐项核实或答案真实性；未验证真实网络提取 |
| write/dispatched/own | execution-records.ts 的 Native applied 分支 | 该抽象已包含 source 一致、inputStopped=true、非 unknown、非 submission attempted 的全部准入前提；不是裸派发或 RPC 成功 |
| 文件成功需 attachment | toolResultFiles | 引用已合法、已持久化是接口前提；不证明字节、磁盘或附属下载交付 |
| 缺结果的非 completed read/search 为 stopped；effect 为 unknown | turn/end 分支 | nonCompleted 包括 error 等全部非 completed；不是只指主动停止 |
| end 后结果不改执行记录 | projectExecutionRecords 的 ended 门 | **仅执行记录**。Host publicReadReceipts 及 transcript 文件 row 的迟回规则不同，不能扩大到所有资料和导出 |
| 历史未闭合尾无 live binding 为 unknown | 函数末尾 liveTurn/activeTurn 双条件 | 不证明真实 DOM 或连接调度；运行态事实仍归官方 Host |
| 选定版本只显示该 turn 的记录 | transcript.ts 的 answerVersions | 仅指定 selected 的过滤合同；默认最新/fallback、同 turn 插话分段另有实现回归 |

Native 的拒绝、明确未生效、勾选 read-back 等细分在已有 execution-records.test.ts 与 action 类回归中检查，本规格只抽象有效 applied 与不确定子集。导航 dispatch 永远不升级为目标页面已验证。

Host 当前 turn 的公开读取回执（包括新 turn 空列表清旧事实）由 public-read-receipts.ts 与相应实现测试承担；conversation-export 的固定 cut 分页及文件 row 不在此规格。不能把 Visible 集合冒称这些功能已获形式证明。导出也不包含执行过程 record，已有实际 UI 复制/导出回归独立检查。

11 cfg 为 3 正向、8 单门故障：错误 key、裸 RPC 当成功、伪文件、错来源、摘要当全文、结束后改执行记录、历史冒充运行、版本串位。预期先登记，故障配置必须违反指定性质；不能把故障命中当生产缺陷。

独立审查：cu_failure_budget_review；其范围意见已落实到注释与本文件。v1、v2 状态转移相同，v2 仅明确 Native 回执前提、执行投影范围并将 aborted 形参改为 nonCompleted。两组原日志保留，最终以 evidence-preflight2 为准。
