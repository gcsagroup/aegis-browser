# 提交后 TLA+ 全配置复查与漏验审查（2026-11-27）

结论：提交2272e865上的现有8份规格、48个配置已完整重跑，全部符合运行前独立锁定的预期。当前机制44个配置=13正向/31负向；历史AssistantPipeline另4个=1正向/3负向。现存模型没有新反例，不能由此宣布当前产品所有状态已形式化。

此次同时发现跨模块覆盖缺口：完整用户Inbox/停止后仅继续待发、真实压缩事务、Host到Native执行交接、设置dirty刷新/CAS和执行记录投影尚未被完整联合建模。这些缺口不等于已发现产品bug，有的已有实现测试和真实模型证据。

## 实际运行

- 基线commit：2272e865b1434102c469b15eaa2ec284c81ac2d2。模型、cfg、工具均取当前固定版本，不在运行后改期望。
- Java17.0.21.1 / TLC2.19；SANY8/8。TLC两进程并行，各worker1/512MiB，每配置独立tmp/meta/log/exit，实际运行输入有完整副本。
- 正向14项均exit0、非空初态及完整状态图；负向33项exit12且点名预期不变量，1项exit13且为唯一配置活性性质的反例。
- 全部48项无超时。2446份已跟踪应用源码/测试/文档及固定工具、模型副本起止hash无漂移。
- 只进行了形式检查、源码映射与记录审查；没有重新调用模型/网页、构建产品或运行Native。此前真实测试不能冒称本次又跑了一遍。

| 现行模块 | 配置数 | 正向 | 故障负向 | 主配置不同状态 |
| --- | ---: | ---: | ---: | ---: |
| ActionCatalog | 15 | 5 | 10 | 9,085 |
| HttpStreamCarrier | 4 | 1 | 3 | 6,054,007 |
| ModelPickerLifecycle | 4 | 1 | 3 | 28,220 |
| ModelSettings | 5 | 1 | 4 | 41,616 |
| ToolTurnBudget | 11 | 3 | 8 | 53,104 |
| ViewRequests | 3 | 1 | 2 | 9,944 |
| WebUiLifecycle | 2 | 1 | 1 | 25 |

各模块状态数属于各自有限空间，不相加为产品覆盖率。历史AssistantPipeline主配置2657832不同状态，原研究总截止已废弃，仍只算历史回归。

## 核实覆盖了什么

| 范围 | 已检查的有限合同 | 不能扩大成的结论 |
| --- | --- | --- |
| 模型设置/凭据 | Profile归属、整组路由/Key引用、丢回执不误删Key、旧探测拒绝 | 未建模整份编辑草稿revision/CAS和全部真实密钥存储 |
| 消费者与选模 | 代次隔离、旧请求不释放新busy、选模回执/投影乱序、目录过期拒绝、等待提示 | 选模pending不是用户消息pending；不保证网络请求结束 |
| WebUI | 重挂/import迟回、仅一个有效初始化、释放监听器 | 不是整个设置路由、DOM、焦点或视觉证明 |
| 工具目录/准入 | 当步目录冻结、共享/linked观察归属、开页复用await后重核、稳定正路径可执行 | 能力目录不代表已授权；未展开Native完整审批和副作用 |
| 工具预算 | batch计数、同turn换RID不重置、至多一个closing/readback、撤权、已flush冷恢复 | 无法证明任意工具内部等待终止，也未模拟完整Inbox |
| HTTP交付 | 有界收集、保留head、FIFO、取消代次、防饥饿机会 | 小数值抽象不是实际4MiB/4ms或DOM时延证明，若干Server分支靠实现回归 |

## 漏验与下一步优先级

| 优先级 | 形式覆盖缺口 | 已有证据和仍缺什么 |
| --- | --- | --- |
| A | 用户消息从投递、claim、插话、停止到仅继续待发的联合状态 | 有受控及双真实模型顺序样本；尚缺同一规格中消息ID/目标轮次、丢回执、重复投递、停止与消费交错 |
| A | 真实压缩与当前输入/停止历史交接 | 有压缩回归、29轮及最终2/4次事务；尚缺start/summary/replace/end与新输入、取消/重开交错的联合模型 |
| A | Host准入到Native授权/文档/ref/执行结果的交接 | ActionCatalog检查到准入，Native边界由实现测试；尚缺grant revision、审批后换文档、一次性challenge和迟到回执的完整组合 |
| B | 设置dirty刷新与并发保存CAS | 有实际表单/Host九项边界及真实配置主路径；ModelSettings未包含editor baseline/revision和草稿变化 |
| B | 执行记录、来源事实、版本、历史及导出投影 | 有纯投影/UI/冷恢复回归；不在现行TLA状态里，不能用传输模型代替显示正确性 |

A/B是形式覆盖优先级，不是已确认产品故障等级。这轮只查出缺口，未为凑“全链路”临时编造新状态机或改产品。

另外一处说明范围需要收紧：ViewRequests的navigate只是一种标签，实际固定Profile设置导航已与SID权限generation分离；该模型不能被引用为固定Profile导航的完整证明。应按源码对应具体分支，不改变产品正确职责去迎合旧抽象。

所有配置关闭默认deadlock检查；正向检查的是安全性及指定公平假设下的活性，不构成“所有等待必定结束”的保证。安全模型未使用额外CONSTRAINT/SYMMETRY排除风险状态；progress配置仍明确依赖稳定环境和本地调度条件。

模型回答事实性、任意真实网站/iframe/Canvas、UI动效/焦点、网络/模型服务停滞、实际存储与系统环境，需要真实测试和探针；无法靠本次有限模型排除。

## 独立审查与原始记录

- [事前预期](../../../../.artifacts/formal-20261127-full-rerun/expected-review-b.zh-CN.md)：根已逐项独立交叉核对，48项无分歧。
- [源码映射审查A](../../../../.artifacts/formal-20261127-full-rerun/source-mapping-review-a.zh-CN.md)。
- [跨模块覆盖审查C](../../../../.artifacts/formal-20261127-full-rerun/cross-module-coverage-review-c.zh-CN.md)。
- [实际运行汇总](../../../../.artifacts/formal-20261127-full-rerun/summary.json)、[逐项结果](../../../../.artifacts/formal-20261127-full-rerun/results.json)，每项原tlc.log与exit.json均在run-01。
- [原日志独立终审B](../../../../.artifacts/formal-20261127-full-rerun/raw-log-audit-b.json)已逐项核48份tlc.log/exit与8份SANY记录；原始结果、聚合及预期全部一致，0超时。独立重算56份形式输入和两工具hash一致；2446份全源检查由根运行器执行，B核其回执，不冒称又全量重哈。

## 全48配置结果

| 配置 | 用途 | 预期exit | 实际exit | 预期错误性质 | 不同状态 | 判定 |
| --- | --- | ---: | ---: | --- | ---: | --- |
| ActionCatalog.cfg | 现行 | 0 | 0 | 无反例 | 9085 | 符合 |
| ActionCatalog.linked-batch.cfg | 现行 | 12 | 12 | LinkedDispatchAuthorized | 2766 | 符合 |
| ActionCatalog.linked-borrow.cfg | 现行 | 12 | 12 | LinkedDispatchAuthorized | 1769 | 符合 |
| ActionCatalog.open-cancel.cfg | 现行 | 12 | 12 | OpenReuseAuthorized | 6205 | 符合 |
| ActionCatalog.open-capability.cfg | 现行 | 12 | 12 | OpenReuseAuthorized | 6196 | 符合 |
| ActionCatalog.open-pending.cfg | 现行 | 12 | 12 | OpenReuseAuthorized | 6208 | 符合 |
| ActionCatalog.open-rid.cfg | 现行 | 12 | 12 | OpenReuseAuthorized | 6160 | 符合 |
| ActionCatalog.open-scope.cfg | 现行 | 12 | 12 | OpenReuseAuthorized | 6171 | 符合 |
| ActionCatalog.progress-linked.cfg | 现行 | 0 | 0 | 无反例 | 19 | 符合 |
| ActionCatalog.progress-open.cfg | 现行 | 0 | 0 | 无反例 | 11 | 符合 |
| ActionCatalog.progress-shared-refresh.cfg | 现行 | 0 | 0 | 无反例 | 11 | 符合 |
| ActionCatalog.progress-shared.cfg | 现行 | 0 | 0 | 无反例 | 9 | 符合 |
| ActionCatalog.shared-batch.cfg | 现行 | 12 | 12 | SharedDispatchAuthorized | 3937 | 符合 |
| ActionCatalog.shared-rid.cfg | 现行 | 12 | 12 | SharedDispatchAuthorized | 3915 | 符合 |
| ActionCatalog.shared-target.cfg | 现行 | 12 | 12 | SharedDispatchAuthorized | 2314 | 符合 |
| AssistantPipeline.cfg | 历史 | 0 | 0 | 无反例 | 2657832 | 符合 |
| AssistantPipeline.reset.cfg | 历史 | 12 | 12 | ResearchBounded | 1399 | 符合 |
| AssistantPipeline.retarget.cfg | 历史 | 12 | 12 | ModelRequestPinned | 157 | 符合 |
| AssistantPipeline.stale.cfg | 历史 | 12 | 12 | NoLatePublication | 83 | 符合 |
| HttpStreamCarrier.cfg | 现行 | 0 | 0 | 无反例 | 6054007 | 符合 |
| HttpStreamCarrier.drop-head.cfg | 现行 | 12 | 12 | NoLostHead | 754 | 符合 |
| HttpStreamCarrier.no-rotate.cfg | 现行 | 12 | 12 | EligibleHeadGetsTurn | 48744 | 符合 |
| HttpStreamCarrier.old-epoch.cfg | 现行 | 12 | 12 | NoEpochLeak | 2995 | 符合 |
| ModelPickerLifecycle.catalog.cfg | 现行 | 12 | 12 | CatalogIsCurrent | 71 | 符合 |
| ModelPickerLifecycle.cfg | 现行 | 0 | 0 | 无反例 | 28220 | 符合 |
| ModelPickerLifecycle.late-feedback.cfg | 现行 | 13 | 13 | NoSilentActiveWait | 14160 | 符合 |
| ModelPickerLifecycle.receipt.cfg | 现行 | 12 | 12 | SelectionHasAuthority | 27 | 符合 |
| ModelSettings.cfg | 现行 | 0 | 0 | 无反例 | 41616 | 符合 |
| ModelSettings.cross-key.cfg | 现行 | 12 | 12 | ProfileKeyOwned | 3 | 符合 |
| ModelSettings.key-loss.cfg | 现行 | 12 | 12 | CommittedKeyAvailable | 65 | 符合 |
| ModelSettings.split.cfg | 现行 | 12 | 12 | RoutePairAtomic | 12 | 符合 |
| ModelSettings.stale.cfg | 现行 | 12 | 12 | NoStaleProbePublication | 162 | 符合 |
| ToolTurnBudget.cfg | 现行 | 0 | 0 | 无反例 | 53104 | 符合 |
| ToolTurnBudget.closing-dispatch.cfg | 现行 | 12 | 12 | ClosingNoSideEffects | 214 | 符合 |
| ToolTurnBudget.cold-resume.cfg | 现行 | 12 | 12 | ColdNoAutoResume | 438 | 符合 |
| ToolTurnBudget.late-fact.cfg | 现行 | 12 | 12 | BudgetFactImmediate | 45 | 符合 |
| ToolTurnBudget.late-release.cfg | 现行 | 12 | 12 | NormalEndDoesNotRevoke | 763 | 符合 |
| ToolTurnBudget.miss-lifetime.cfg | 现行 | 12 | 12 | RevokeStopsClosing | 370 | 符合 |
| ToolTurnBudget.native-collision.cfg | 现行 | 0 | 0 | 无反例 | 20 | 符合 |
| ToolTurnBudget.per-call.cfg | 现行 | 12 | 12 | BatchCounting | 5 | 符合 |
| ToolTurnBudget.progress.cfg | 现行 | 0 | 0 | 无反例 | 17 | 符合 |
| ToolTurnBudget.retired-erases-fact.cfg | 现行 | 12 | 12 | BudgetFactImmediate | 316 | 符合 |
| ToolTurnBudget.rid-reset.cfg | 现行 | 12 | 12 | BatchCounting | 20 | 符合 |
| ViewRequests.busy.cfg | 现行 | 12 | 12 | CurrentRequestKeepsBusy | 1510 | 符合 |
| ViewRequests.cfg | 现行 | 0 | 0 | 无反例 | 9944 | 符合 |
| ViewRequests.stale.cfg | 现行 | 12 | 12 | NoStalePublication | 336 | 符合 |
| WebUiLifecycle.cfg | 现行 | 0 | 0 | 无反例 | 25 | 符合 |
| WebUiLifecycle.pre-fix.cfg | 现行 | 12 | 12 | OneLiveInitialization | 22 | 符合 |

所有原始证据均新建独立目录；未覆盖历史失败、未推送提交，也未把旧研究截止恢复到当前产品。
