# AgentInbox：停止后 accepted echo 的有限验证

2026-11-28。结论：旧“本地 echo 必须完全消失才可继续”的条件会阻断已经接收的待发消息。按官方 Client 的真实退休语义表达后，本次有限配置通过；恢复旧条件的负控出现了预登记反例。它证明的是本地可继续性，不是全部 agent 状态或端到端最终完成。

## 实现与抽象如何对应

官方 DSH rc.1 Client 负责提交、正式插入、Inbox 与接收回执的同步。收到成功回执/正式插入可以把 echo 标成 accepted，但并不一定立即退休：queued 可由完整 Inbox 观察退休；steering/transcript 要观察对应普通 user/message 及正式水位，单独 claim 不等于成功 echo 退休。因此 UI 不能等待所有 accepted echo 都消失：停止后的普通消息观察尚未发生，恰好需要用户先继续。

产品 `client/input-delivery.ts` 只在完整当前 Inbox 内，以相同 RPC 的真实待发记录证明接收；未知、残缺或不匹配 echo 仍阻止继续。它不复制 Inbox，不伪造 claim。

模型新增 `acceptedEcho` 和 placement 两个有限事实，回执只接纳，不立即退休；`ReadInbox`/`ObserveAdmission` 合并抽象了正式水位与界面同步。`ContinuePending` 仅接纳完整当前 Inbox 能逐项匹配的 accepted echo。`ResumeReady` 不依赖故障开关或 `ENABLED`，防止把要证明的性质写进前提。

## 实际运行

沿用项目既有 `run-module.mjs`、固定 Java17 与 TLC jar。每项先登记预期，再运行；模型、配置、runner、工具哈希随运行留档。没有修改原15份配置，也没有用语法错误、超时或无初态充当负例。

| 配置 | 实际退出码 | 不同状态 | 含义 |
| --- | ---: | ---: | --- |
| `AgentInbox.resume-echo.cfg` | 0 | 829 | 非空 accepted steer 停止场景；`ResumeReady => ENABLED ContinuePending` 通过 |
| `AgentInbox.require-empty-accepted-echo.cfg` | 12 | 323 | 只恢复旧空echo条件；命中 `ResumeReadyEnabled`，13态反例 |
| `AgentInbox.cfg` | 0 | 146,776 | 现行投递安全性回归 |
| `AgentInbox.claim-gap.cfg` | 0 | 1,708 | 现行 durable admission 在领取空隙仍防重准入 |
| `AgentInbox.progress.cfg` | 0 | 1,460 | 原场景的活性检查；该场景不含Stop，不能替代上方新检查 |
| `AgentInbox.forget-admission.cfg` | 12 | 43 | 去掉 durable admission 后命中 `NoRequestReadmission`，7态反例 |

第二项反例确实到达以下准备状态：msgB 留在 stepQ；echo 与 acceptedEcho 都含 msgB，placement=steering；正式用户停止与 UI 结束水位都是1；idle、admission=0、knownInbox=true、尚未 resumed，且剩余轮次允许继续。此时 `ResumeReady` 与非空 witness 为真，只有旧空echo门使 ContinuePending 不可执行。13态此前没有 ContinuePending，因此同一准备前缀在正例中也可达，不是空前提追绿。

旧登记文件对 claim-gap 还保留过往故障期望。本次四项回归在执行前另行登记当前 guard 的正向预期，并保留去掉 guard 的负控；没有事后修改旧结果或测试期望。

## 明确范围

- 1个Session、2条消息、最多2轮、每轮最多2步；检查有限组合。
- 新场景无额外公平性假设。可用不等于用户必点、请求必达或任务最终完成。
- 控制 cue 仍用布尔抽象，不覆盖 custom source 身份、same-ID rearm、维护互斥、resolve/inspect 取消和 UI 拒绝分类；这些由实际 Host/Client 回归与 Native 场景另验。
- TypeScript/C++、真实HTTP、DOM和模型内容不是由本模型自动导出或证明。

原日志：`.artifacts/formal-agent-coverage-20261127/accepted-echo-01/` 与 `accepted-echo-existing01/`。独立原日志审查：`.artifacts/immediate-steering-20261128/agent-inbox-echo-raw-audit-b-v1.{json,zh-CN.md}`。产品范围见 [本阶段收口](../docs/reviews/2026-11-28-pending-recovery-closeout.zh-CN.md)。
