# pins 主 Actor 退休顺序：独立方案窄审

结论：候选可进入准确 Native 红测；默认空 before_stopping OnceClosure 的方案可实施。仅修 pins 已接受共享事实与旧主任务回调的发布顺序，不混入 quote、自动共享、读 revision 或填表。尚未看到本阶段实际 red，不将源码推演当成已复现用户缺陷。

已直接读现 pins、RetireLinkedActions、PageActions Stop/ConsumeNavigationGrant、ContextChanged、计划及新增 pending renderer observe 用例；未改产品/测试、未构建或运行 Native。

## 为什么保留该最小接口

原应 End 的 runner 仅以本次调用局部 shared_ptr 暂存；先完成参数/身份、导航 ACK、revision/容量可拒绝检查，再安静提交既有 grant / metadata / 目录版本并固定旧 read IDs。原是否需要 End 的判据保持，不因为计划提交失败就先把正在执行的任务停掉。

RetireLinkedActions 原本就先匹配/标记全部 pending 与 linked owner，再只用局部 Stop 列表执行 End。给它增加默认空 before_stopping，使本次主 runner 的 End 在全部旧 linked 对象已确定后、任何 Stop 外调前运行，能避免主回调重入建立新 owner 后又被旧 result_revision 广泛匹配。其它调用者默认空保持现行为。

简单地先跑完整 RetireLinkedActions 再单独主 End，反而要额外取得主 runner 旧 RID，防止 linked 回调已替换成同 SID 新 RID 后旧主 End 伤到新任务；现产品没有通用 Request getter。为此新建查询/状态不如局部 OnceClosure 小。它不是持久事务、执行队列或第二授权库。

闭包只能捕获拟停 shared_ptr / 已复制值，不捕获旧 context/grant/iterator；helper 在 before_stopping 后不得访问 this 的集合或重新执行 matches。后面的 Stop 列表继续用原 session/request 的 Owns 精确核对，防重入替换；外层依旧只用局部值、weak owner、旧 read IDs、纯通知 closures。默认空 closure 不能让既有调用者漏掉停止或新增回调。

## ConsumeNavigationGrant 的边界

不能称此 API 无条件纯写入。失败分支 PageActions:2527 会 Stop(false)，Stop:2854 又可同步运行 task_ending、ContextChanged 和待决动作回执；它属于必须显式论证的隐含外调。

当前有效 navigation_grant 路径已同步具备成功前提：NavigationTarget:2491 先证明实际 frame URL 与 navigation_->url 相同且目标/历史身份有效；next.documents 来自同次实际 TabDocument 并通过 SameDocument；NavigationInputStopped 已强制。若这些检查与 Consume 之间仅保留静默 metadata / 局部值 / grant 提交、没有任何回调或 yield，则上述实际 URL 证明不变。成功 ObservePageInput 只是添加 widget observer，前台 observer 设置/清理也没有显式用户回调。暂不需新 URL 主库或 getter。

该结论只约束当前已验证 handoff 路径，不替未来 quote 消费承诺所有潜在分支无回调。应保留实际导航交接正例，以及错误 document/URL 在提交前拒绝、不 Stop/ContextChanged、不耗掉原 handoff 的负例。不能用直接向内部 Consume 填坏对象的白盒实验冒充真实 Broker 可达路径，也不能忽略真实可达的隐藏 Stop。

## 待决动作资格与验证量

新增 MaterialCommitPrecedesPendingActorRetirementReply 有正确结构：真实 View control/open/observe 后原 CanKeep 为真，再发带 exact owner、target、controlEpoch 的第二次 renderer observe；明确确认回调尚未发生才撤销共享，并在旧回调中同步查完整新共享集及目录版本。等待实际红，不能因 callback 协议错误或前置已完成而算资格。

修复后保持相同回调断言转绿；另需明确拒绝的 pins 不结束既有任务、回调较新意图/销毁不覆写、导航 handoff、私有纯增长、SourceBound/借用页以及 linked 生命周期保持。只针对真实受影响合同构建/实跑并做有意义条件变异、精确恢复；不因新小阶段再扩大模型对比或把 completed 当业务成功。

## 准确红与实际窄改复审（green 标准构建中）

已亲读 `pins-actor-publication-red.log/summary`：唯一 Native 用例仅一次 FAILURE，pending renderer observe 与真实 unknown 退休回执前置均通过；回调读取的目录仍含原 kSession，共享撤销尚未提交，目录版本 17==17。堆栈经过真实 PageActions Complete / Stop / End。不是协议错误、未挂起的观察或零匹配，准确命中原提前 End 的回调窗口。

已读实际源码 SHA `B5A763FEC990DC9D5CA08D2B57E62E8281F61F733E345ED43B02732E31EC24AB`，无本窄改新增 Required：

- 原直接 End 改为保存本次局部 stop_actions，不改变是否应停的 navigation / 严格私有增长判据。permission_revision 与容量拒绝仍在停任务闭包被消费前；提交流程无新的 callback/yield。
- 旧 grant、quiet metadata、catalog 版本和旧 read IDs 均已提交/冻结，才构造只捕获 shared_ptr 的 end_old_actions；End 默认参数与原直接调用一致。
- RetireLinkedActions 完成旧 pending/linked 的匹配和标退休后才执行 before_stopping。之后只用 local shared_ptr/session/request Stop 列表与 Owns，没有 this/context/grant 访问或按旧 revision 新匹配。其它调用者默认空，不改变原清理入口。
- 外层随后只用固定旧 read IDs、weak owner 和纯通知 closures，回调中新共享意图或 Broker 销毁不会触发旧 metadata 写回。有效 navigation handoff 的同步前提仍按前节成立，未借本修改泛化 Consume 的失败分支。

等待同一 red 断言 green、primary callback nested pins / destroy Broker 保护、实际条件变异及源码/程序恢复、受影响回归后再签限定完成。新保护不追认为额外已复现旧缺陷。拒绝边界以已有自然入口或已有计数资格优先验证；若 fixture 不能自然建立 max revision / 全部 grant 在用，不为凑覆盖添加产品注入接口，明确记未覆盖并保留源码检查结论。

### 首条 green 与增强保护、无效变异勘误

已读取原准确用例的 `pins-actor-publication-green.log/summary`：唯一 case 一次 SUCCESS，实际日志 1/1。这证明原退休回调的同一红断言已转绿，不能代替之后新增保护/改成公共 helper 的最终执行。

当前测试增强直接复用 VerifyActorRetirementCommit：仍真实 observe 成功、CanKeep/Owns 为真，再建立 pending observe 并保留 unknown/完整新目录/新版本断言；新增 wrong-document/URL 精确 stale-document 后原任务仍可执行的实际负例。它不冒充 MAX revision 或全部64 grants在用的资格。

两个回调保护分别真实嵌套 pins 加回原页、真实 reset Broker；断言较新意图保留或 Broker 已销毁。回执返回前 callback_seen 必须为真；若故意漏 End 导致它为假，仅在已经记录失败后调用 runner End 清理，不能使原断言重新通过。这避免失效变异遗留指向测试栈的异步回调，未给业务断言找补。源码结构有资格，等待最终实际运行。

首次反转可空 before_stopping guard 会对默认空 closure 执行 Run(null)。原始 `mutation-guard-unqualified` summary 唯一 case 一次 CRASH，proof 同样 status=CRASH，故不计“变异准确被杀”；它与新 deferred-stop 条件变异分别保留，不能覆盖或混算。当前根代理正编新变异，未将临时源码或程序当正式产品，不并发运行 Native。

## 最终限定终审：pins 提交与主退休顺序完成

已独立读取最终 raw summary/log、变异原记录和标准恢复 receipt，并现场重新计算当前源码及 Native 测试程序 SHA。未改产品/测试、未启动构建或运行 Native。

- 合格变异为新 deferred-stop assignment 的 navigation_grant 条件反转。实际唯一 case 仅一次 FAILURE，失败点精确为 pins 回执返回前 callback_seen=false（预期 true），不是 crash/零匹配。失败后的测试清理没有抹掉该断言。guard 变异 CRASH 的旧实验仍单独保存，不混计成功。
- canonical broker 现场 SHA 为 `B5A763FEC990DC9D5CA08D2B57E62E8281F61F733E345ED43B02732E31EC24AB`，与变异 before/after 完全相同。标准恢复 receipt `225256837Z` 为 built，previous 精确指向本次合格 mutant receipt `224927691Z`；其中 before 是 mutant `70CA1C...CE44A`、wanted/canonicalWanted 是正式 B5A 源码。不是只恢复文件而继续使用 mutant 程序。
- 现场 Native 测试 exe SHA `3C843F4A18A9A5E36CA22D08CC37E663E5010CF88B6EE8D686CA6C9891B3179A`，精确匹配恢复 receipt verificationArtifact 和 final proof。
- `pins-actor-publication-final-summary.json` 实际 90 个 case、90 个 SUCCESS、总90次执行、零重试；实际日志 SUCCESS / 165秒。对比前阶段82项，原项无删除，恰增加三项主退休回调资格/保护与五项已有导航 handoff。新增三项和五项导航均各一次 SUCCESS，未通过删旧例、放宽错误或重试取绿。

导航覆盖包含实际 guide→back→fill→browser navigation 续用、同 RID script handoff 再导航、后台仅重认原已确认来源、同文档任务权限保持，以及回到原 URL 的 redirect 不得借取 handoff。相关实际源码仍用 RefreshDocumentGrant/ACK、精确旧 ref/目标拒绝和实际页面值核验，不只是名字带“导航”。原私有增长、SourceBound/借用页、用户接管/停止、读引用和生命周期组仍在旧82中保留。

因此本阶段可限定签署完成：已接受的 pins grant / metadata / catalog事实先提交，再向旧主任务/linked/读取和观察者发退休回调；同步重入较新共享意图及销毁 Broker 的保护已通过。未发现本小阶段剩余 Required。

未覆盖的 MAX revision / 全64 grant活跃边界继续明确未覆盖，wrong-document 负例不冒充它们。本结论不包含 quote denied/spent、自动新标签共享、填表能力、整个 pins 的全面事务化，也不包含最终三次真实综合验收。此前真实 free-b-22 的增长补验属于其当时固定版本，不能自动替新 B5A 全部产品流程补验。
