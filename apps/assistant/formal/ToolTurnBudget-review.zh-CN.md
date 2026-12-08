# ToolTurnBudget 有限合同审查（2026-11-26）

结论：当前公共工具预算的有限合同检查通过。主安全遍历 **92,794 生成 / 53,104 不同状态**，两个稳定进展场景通过，八个单门故障均触发指定不变量。它检查的是手工映射的合同，不是 TypeScript 实现的精化证明，更不代表浏览器、真实 LLM 或整体验收通过。

## 事实归属与源码映射

| 谁负责 | 输入、动作、输出 | 模型对应 |
| --- | --- | --- |
| 官方 `dsh-agent-loop` rc.1 | 模型工具消息带官方 `turn/step`，传入 executor；同一 turn 共用 `phase.abort.signal`。无工具回答直接完成，不走工具批次 | `BeginBatch`、`OrdinaryAnswer`；`turn/step` 不由模型新造 |
| `host/tool-turn-finalizer.ts:139-161` | 匹配 Agent、非空 calls、带 log 的 batch 用 `(turn,step)` Set 计数；一次含多个 calls 仍加一；delegate 正常结清且未 concluded/abort 后，到限才 close | `seen/used` 与独立见证 `spent`；`BeginBatch/SettleBatch` |
| `host/tool-turn-finalizer.ts:91-107` | budget 第一次 close 立即 `session.append` 官方 `aegis-tool-budget` 消息，然后保持首次 closing 位置与原因 | `facts/exhausted`、`BudgetFactImmediate`；Native retirement 不删除预算事实 |
| `host/tool-turn-finalizer.ts:39-61,130-147` | 动态 closing context 要求根据已有证据总结；describe 清空工具；执行时再以空 toolSet 调官方 raw executor，结清强造调用后报正式错误；pre-step 只放行指定 closing step | `BeginClosing/ClosingAnswer/ForcedFinalTool`；`OneClosingStep/ClosingNoSideEffects` |
| `host/browser-context.ts:265-270`、`host/playwright-workspace.ts:250-256` | workspace 普通预算绑定当前同 RID lifetime；context 或 stopped 关闭复用 backend 传入信号。计数不以授权或 RID 为键 | `backend="workspace"`、`RevokeClosing`；普通 `OrdinarySteer` 只改 RID |
| `host/browser-context.ts:555-576` | Native 对精确退休目标至多一次 readRetiredAction；检查返回时有效目标、取消与 steering；已有当前 step 成为 closing | `retired`、`NativePrepareReadback`。最后工具批次预算与退休重合时，下一步与 readback 当前 step 是同一位置 |
| `host/tool-turn-finalizer.ts:63-85` 与 browser-context turn-stopping | 正常结束前先释放撤权监听，再做 backend endActions；matching turn/end 清计数与 closing；Agent dispose 也释放 | `TurnStopping → EndActions`、`FreshInputNextTurn` |
| 官方 Session/Persistence 与恢复 | `session.append` 创建正式事件；物理落盘归官方 persistence。冷开读取已写记录、用 `interruptedTurnClosers` 关闭旧 turn，不恢复内存 finalizer | `FlushFacts/Crash/Recover`；只有显式 `FreshInputNextTurn` 才启动新 turn |

源码行号为审查时定位；证据目录另有三份实现参考 SHA256。实现仍可能由根任务后续修改，不能把这些行号或 hash 当作最终候选包身份。

## 有限范围与关键假设

- 每 turn 工具批次上限取 **2**，最多 **2 个 turn**；每 batch 1 或 2 calls；RID 取 1/2，同 turn 最多一次普通 steering。产品实际默认 20 由真实 Host 测试验，不从本模型归纳任意整数。
- `plain/native/workspace` 覆盖无浏览器授权的工具循环、Native 退休 readback 与 workspace lifetime。模型不区分具体工具名；成功、拒绝、未知工具、交替工具都落同一个非空批次计数入口。
- 当前模型只覆盖 **`settled.concluded === false` 的工具合同**。SDK 支持 concluded 与 additionalContexts 等更复杂组合，但当前启用的产品工具未见生产 `concludeTurn` 调用；将来加入 concluding 工具须重新核对，不能借此证明它也受相同上限。
- 工具执行内部、审批、IPC、网络、模型生成和日志 I/O 各自视为最终给出结果的动作；没有展开全部 await。两个 progress 配置明确排除外部 stop/revoke/steer/crash，并对本地 Next 施加弱公平。它们证明稳定指定任务可走完，**不证明网络、LLM 或用户审批必定返回**。
- `stopped`、`retired` 与 `context` 都由 backend 已确认的事实输入。它们不由公共 finalizer 猜网页进度。context 可以在尚未到步骤上限时关闭并留下预算事实。
- Native 内部 retirement 会使浏览器执行 lifetime 结束，但不是外部撤权。模型允许原有一次精确 readback；显式 stop 进入 stopping 后不能再触发 readback。真实目标、SID/document、授权 revision、ref 消耗和 readback await 迟回检查仍由实现及测试负责。
- `facts` 是已经 append 的官方事件，不冒充断电前 fsync。`durableFacts` 只在官方 persistence 成功 flush 后更新；`Crash` **仅在该 turn 预算事实已 flush 后**发生。未 flush 的物理数据丢失窗口、存储错误、断电和系统损坏没有被证明消除。
- 正常 steering 保持原官方 turn，只更换 RID；收尾中的新输入由官方 Inbox handoff 后关闭旧 turn。模型将后者与 stop 合并，未模拟完整 Inbox 队列、去重 ID、用户消息导出或 UI。
- 单 Agent、单 executor 的策略边界；不模拟多个 Agent 同 scope 注册、工具解析、SDK 的有界请求重试或多个 provider 的 token 预检。最多一次指一个官方 closing step，不等于严格一次 HTTP generation。

## 实际运行

Java 17.0.21.1 / TLC 2.19，单 worker、512MB heap，各配置独立 tmp/metadir。最终目录：

`.artifacts/formal-20261126-tool-budget/run-final-2136/`

内含 `run-tool-budget.ps1`、`results.json`、每项原始 `tlc.log/exit.txt`、TLA 源码 hash 与实现参考 hash。TLA SHA256：

`E9E9AAAD94C4C50DDDFF57B86C5975C9E38F26B676A491EAF12828820A9C102D`

| 正向配置 | 检查 | 生成 / 不同状态 | exit |
| --- | --- | ---: | ---: |
| `ToolTurnBudget.cfg` | 计数不被 RID 重置、batch 计数、即时事实、无工具 closing、撤权、正常清理、readback、下一 turn 与已 flush 冷恢复 | 92,794 / 53,104 | 0 |
| `.progress.cfg` | 无浏览器的稳定明确工具任务，到限后一个 closing 并 ended | 19 / 17 | 0 |
| `.native-collision.cfg` | 最后一批同时预算耗尽和 Native 退休，保留预算事实、精确一次 readback、一个 closing 并 ended | 22 / 20 | 0 |

所有负向配置只设置一个命名 Fault。它们是模型内故障控制，不修改产品；检查的是可达命名违例，不是解析或无初态错误。`cold-resume` 单独选 `ColdNoAutoResume`，避免把“非法恢复后内存计数也不一致”的伴随错误抢先当作目标。

| 负向配置 | 单独破坏的规则 | 生成 / 不同状态 | 指定失败 | exit |
| --- | --- | ---: | --- | ---: |
| `.rid-reset.cfg` | 同 turn 换 RID 清空计数 | 22 / 20 | `BatchCounting` | 12 |
| `.per-call.cfg` | 一个 batch 按 calls 个数加额度 | 5 / 5 | `BatchCounting` | 12 |
| `.closing-dispatch.cfg` | closing 工具仍产生副作用 | 286 / 214 | `ClosingNoSideEffects` | 12 |
| `.miss-lifetime.cfg` | 普通步骤耗尽时不绑定 workspace lifetime，保留 stopped/context 原有监听 | 491 / 370 | `RevokeStopsClosing` | 12 |
| `.late-release.cfg` | 正常 turn-stopping 未先释放监听，endActions 自己触发撤权 | 1,036 / 763 | `NormalEndDoesNotRevoke` | 12 |
| `.late-fact.cfg` | 第 N 批结清却延后 append 预算事实 | 57 / 45 | `BudgetFactImmediate` | 12 |
| `.retired-erases-fact.cfg` | Native readback 覆盖掉已有预算事实 | 422 / 316 | `BudgetFactImmediate` | 12 |
| `.cold-resume.cfg` | 冷开时从已结束旧任务恢复 closing | 577 / 438 | `ColdNoAutoResume` | 12 |

例如 `miss-lifetime` 反例：workspace → batch1 → 正常结清 → batch2 → 预算关闭但 listener=false → 外部 revoke；模型仍停在 closing-ready，违反 `RevokeStopsClosing`。stopped/context 分支的监听没有被这个 Fault 一起删掉，故对应本次独立审查发现的准确门。

## 自审及未完成项

- 早期 `run-01` 是 TLC cwd 解析错误，原日志保留，不计有效运行。随后中间 run 为自审稿：收窄 miss-lifetime 为准确步骤预算门、拆开 append/physical flush、加入 context 关闭和 Native 碰撞专用进展条件。只有上述最终 source hash 对应当前结论。
- 主安全配置检查全部不变量，两个 progress 配置还检查明确的可达终点；未用“全部拒绝”取得安全，也未把 fail 配置数量当作覆盖率。
- 本子任务只新增本模型、11 份 cfg 与本审查记录；没有修改产品、旧 formal、README、SDK，也未运行构建、真实浏览器或模型。
- 根任务仍须独立核读实际最终模型、11 份原日志/exit、源码 hash 及映射；继续以真实 Host/Client、Native/MCP、真实模型和实际用户表现验收。
