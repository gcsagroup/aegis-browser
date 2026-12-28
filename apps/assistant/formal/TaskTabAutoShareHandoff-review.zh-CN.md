# 自动共享交接：有限接口模型

结论：12 个预注册配置匹配预期：3 个正向完整图 exit0，8 个安全故障精确命中指定 invariant/exit12，1 个活性故障命中唯一 property/exit13。最大正向 34654 个不同状态。它检验的是下面的有限接口抽象，不是 TypeScript 源码等价证明，也不是 Native 物理停止或 LLM 语义证明。

模块：[TaskTabAutoShareHandoff.tla](C:/Users/admin/Documents/ChatGPT/aegis-browser/apps/assistant/formal/TaskTabAutoShareHandoff.tla)。TLA SHA256：`5074c81e74613049ead214f9d01243f63c06544ec9dd3360a2ed6910214135be`。

预期：[expected-b.json](C:/Users/admin/Documents/ChatGPT/aegis-browser/.artifacts/task-tab-auto-share-formal-20261127/expected-b.json)；原日志、逐例 exit 和快照：[run-03](C:/Users/admin/Documents/ChatGPT/aegis-browser/.artifacts/task-tab-auto-share-formal-20261127/run-03/summary.json)。A 已另行只读交叉核对模块/cfg/预期/12 份原日志，未重复执行。

## 事实所有者与源码映射

| 接口事实 / 模型动作 | 实际负责人及边界 |
| --- | --- |
| 旧 RID finish / StopReply / ConsumeCreated | [native-client.ts:1408](C:/Users/admin/Documents/ChatGPT/aegis-browser/apps/assistant/src/browser/native-client.ts:1408)：binding.taskSharing 缓存单 Promise；先 await endActions，再取并 clear 该 binding.createdTabs。endActions 的 Native action-end 回执必须精确 inputStopped=true。模型只把该已观察 ACK 当外部事实，不把“发了停止”当 ACK。 |
| ValidateAndPin | [session-service.ts:365](C:/Users/admin/Documents/ChatGPT/aegis-browser/apps/assistant/src/browser/session-service.ts:365)：refresh 后进入原 serialized 队列；核 binding 捕获的 manual sharing version、assistant-task/userInitiated=false/sourceSID/provenance、当前 child binding CID 和 registry CID，按既有 10 页上限选择 additions。模型把已验证 Native context 的同 scope 归属也作为候选事实，不虚构 service 中另一个 profile/window if。 |
| PinsReply / RegistryCommit / RegistryFailure | service 先 await pins，再检查 signal/lifetime，最后 registry.shareTabs。模型允许 Native pins 已变但回执失败，或 pins 后取消导致 Host 未 commit；不假定回滚或失败零副作用。 |
| RefreezeQueued | [native-client.ts:1429](C:/Users/admin/Documents/ChatGPT/aegis-browser/apps/assistant/src/browser/native-client.ts:1429)：服务返回后再次核当前 sharingVersion 和 afterSourceRevision；只克隆同 context/SID、beforeRevision 相同、完全未 prepare/未授权/非 linked/selection/ended 的 pending binding。messagePage 仍按 queued.tabId 构造，不替成当前 active 页。 |
| BeginNextPrepare / FinishNextPrepare | 不更新已封存输入；版本不一致时允许原 scope-changed graceful 路径。稳定成功场景才要求排队输入按新增共享集合正确继续。 |
| Host task boundary | [browser-context.ts:371](C:/Users/admin/Documents/ChatGPT/aegis-browser/apps/assistant/src/host/browser-context.ts:371)：turn-stopping 和旧 RID handoff await release；idle 仅幂等补收尾。partial/failed 的可信通知、不改 turn/end 等 UI/Host反馈合同在本规格范围外。 |

生产映射固定于 C 的独立 [freeze-c-v2.json](C:/Users/admin/Documents/ChatGPT/aegis-browser/.artifacts/task-tab-autoshare-20261127/freeze-c-v2.json)：native-client `de21eac9…311650`、service `26d8ecd8…84a253`、contract `7129d912…3a9fd7`、Host `ebd4344a…7d203a`。本次 TLC 前后均逐字 hash 相同。

## 有限边界与性质

模型只含一个旧请求角色、一个排队新请求角色、1–2 个候选创建页、一次手动共享意图及其排队应用、一次其他 source revision 改变。手动“请求已发”和队列“已应用”分开；服务持队列时阻止实际手动应用，服务 commit 到 pending refreeze 之间允许它插入。

revision 是单调 epoch 抽象，保留 before/after/精确相等关系；实际 shareTabs 可能同步为多个 addition 各增加 revision，模型把这批同步变化压成一个新 epoch。不是各页写入、pins、磁盘或断电恢复的原子性声明。

| 预注册配置 | 预期 / 实际 |
| --- | --- |
| 主配置 all / 2 页；one / 1 页 | exit0；分别 34654 / 17256 个不同状态，非空初态、完整图完成 |
| queued：无手动/源干扰，pins 和 commit 成功 | exit0；13 状态，弱公平下 QueuedOrdinaryContinues 成立 |
| ack-broken | exit12 / InputStoppedBeforeAutoShare |
| manual-broken | exit12 / ManualChoiceWins |
| owner-broken | exit12 / NoForeignCIDShare |
| scope-broken | exit12 / NoCrossScopeShare |
| retired-broken | exit12 / RefreezeOnlyEligible；正是服务返回后手动修改退休 pending 的交错 |
| prepared-broken | exit12 / PreparedInputNotRewritten |
| repeat-broken | exit12 / CreatedBatchConsumedOnce |
| retarget-broken | exit12 / QueuedOriginalTabIdentity |
| refreeze-broken | exit13 / 唯一 QueuedOrdinaryContinues；有 temporal counter-example，不以语法错误或超时冒充 |

安全主配置没有公平或 state constraint；只有 queued 稳定进展场景采用 FairSpec。全程没有要求“所有干扰交错都必须拿到新正文”：manual/其他 revision、已 prepare、其他输入类型可以保留既有 graceful 结果。nextReadSet 是源集合抽象，稳定活性还以页可读/读取成功为环境前提，不证明网页正文内容或网络可用性。

关键限制：重复 finish 显式只建模 done 后重复；ACK 未回时两调用并发由源码单 Promise 及受控测试覆盖。owner/scope/proof 是初始候选事实分类，不验证整个 Native 生命周期。SharingDoesNotAuthorizeCU 的变量没有置 true 的动作，是“共享步骤不写操作授权”的结构抽象，不是 Native 授权系统的完整证明。skip-proof 有故障代码但这 12 cfg 没单独运行它；不能说每个 guard 都逐项变异过。

## 工具和原失败

固定 Java SHA256 `2be49ef2…ba3c96c`、JAR `936a2620…050e88`，各 case 独立 tmp/meta、最多 2 子进程、每例 60 秒 cap；全部自然完成，无超时。模块/cfg、C-v2 对照源码/测试和 Java/JAR 起止零漂移。

run-01 在 Java 启动前被旧 freeze 中的 Host test 类型修正 hash 挡下；确认只改官方 SessionId cast 后采用独立 v2 freeze，不覆盖旧件。run-02 只有 SANY 集合交/差括号语法错误，未开始 TLC；括号修正后 run-03 重新锁源。12 项命名预期及 cfg hash 不变，没有按反例后配期望。两份原红均保留，它们不是产品反例。
