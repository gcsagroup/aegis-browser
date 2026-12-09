# pins 共享元数据发布：独立窄审查

结论：可以先只修本次 pins 的共享元数据整体提交后通知。已有准确 Native 红资格；不需要把 Actor End、revision/capacity 的前后顺序或 quote 消费一起改掉。当前两个测试是一红一绿，不能写成两个已复现缺陷。没有发现必须先建立通用事务层的理由。

审查直接读取计划、当前 Broker/TabData/Workspace 测试源码、原生 red 日志和 per_iteration_data；没有改产品、测试、Native 或并发构建。

## 实际反例与已有对照

- `MaterialMetadataIsCompleteBeforeFirstNotification:2203` 使用两张真实 renderer 文档和 Native catalog / pins 进入；先原页共享、新页未共享，再在原页的真实 Observe 回调里检查两页共享位和 Broker 完整目录。`pins-publication-red.log` 准确出现新页 shared=false、预期 true，以及对应 sharedSessionIds 不符。不是未加载、未匹配、测试超时或手工改 grant。
- `NotificationCannotRestoreAnOlderMaterialSetOverNewerIntent:2235` 在真实通知里嵌套真实 pins(empty)，要求旧外层不得恢复来源，baseline 已 SUCCESS。这是有效的重入对照，不是本轮红缺陷。当前外层 `auto& grant=context.grants[*session]` 引用的是原位 map value；nested pins 替换同一 value 后，外层后续 `grant.pins.contains` 可读取新的空集合，所以“旧集合必然写回”并非当前源码事实。
- 实际汇总为两项各一次，第一项 FAILURE、第二项 SUCCESS。应保留这份原始 red 结果，不为了凑两个 red 改业务断言。

第一例已在本次原生运行命中，资格成立。为避免后续 tab handle 跨位数排序造成偶然，可将“首次通知检查全量事实”的同一个有界回调同时订阅两页，仅首个通知检查；现 context.tabs 以字符串 TabId 排序，而 catalog 按 tabstrip 位置，不能长期假设活动原页必先通知。无需用随机重跑补资格。

## 最小可实施边界

1. 原 pins/window/document 校验、shared 上限、grant/revision 更新和已有容量淘汰判据不改。旧 Actor End 判据与此前严格私有增长例外不改；End 早于 revision/capacity 拒绝仍独立列待查，不宣称此阶段全 pins 原子化。
2. 在本次 pins 自身的 metadata 发布部分，复用已有 `CommitSharedMetadata`：静默修改所有本次受影响共享位，保存其 weak notification closure，再发通知。容量回收的旧 metadata 同样收集，避免在新 grant 发布前由它先同步外调。此 helper 已存在，无需第二份共享集合或新状态库。
3. 所有 metadata 写入结束后，回调只能通知当前事实，不再执行旧布尔写入。nested 更新后的后续通知可以重复通知最新事实；不得带旧集合覆盖它。same / expectedRevision 仍保持旧用途，不添加用户否定或 quote 消费副作用。
4. 在第一处外部回调之前收齐旧 read IDs；linked retirement 也不能在一个旧 read 回调重入后，再用旧 result_revision 广泛挑选新 owner。可先使用现 `RetireLinkedActions`（其内部先匹配/标记、再统一 End），或冻结精确旧身份；之后 FinishRead 固定旧 IDs，再执行纯 metadata 通知。每次外调后核对 weak Broker/context，不能沿用旧引用/迭代器。
5. 外层成功回执仅说明本次已提交的版本，不能在回调较新取消后把旧 revision 当成最新状态再写回。关闭窗口/Broker 后安全退出，不能继续访问已失效上下文；丢 ACK 不等于回滚已发生共享事实。

上述第 4 项是这次改变通知位置后的必要安全边界，不要求改输入 End 的触发判据、读授权 revision 语义或新增任务恢复机制。若旧 End 的早期回调另有准确反例，另开窄阶段，不顺手混入本次。

## 红绿与完成限定

先保持首通知完整性同一业务断言由红转绿，同时保留 nested 取消对照。补真实 observer 中关闭 context / 销毁 Broker 的负例；标准构建、定向原生、实际顺序变异杀死并精确恢复，再跑受影响的既有 Workspace/Conversation 生命周期回归。

这只能说明本次共享元数据发布不会让观察者看到半套集合，及较新通知重入不会被旧写回。它不代表 entire pins 已成为事务，不代表 quote 早期撤销已修，也不代表自动共享或真实侧栏 Actor 增长已验收。free-b-20 的同类真实任务若没有实际 Actor，继续记 notCovered，不继续刷模型调用来替代本原生反例。

## 实现复审（标准 green 构建进行时）

已直接阅读当时 canonical broker SHA `D1183F056AEAF710F09AB9FF45AE16DBF3DBF5DCBC1D4E424089205A9B1781BB` 的实现及三个测试；未运行 Native。此 SHA 是本次源码身份，不将尚未结束的编译或未跑用例计入通过。

- eviction 与本次 SID 的共享 metadata 均用 CommitSharedMetadata 收集 weak closures，进入后续清理前已静默整体提交；此后通知不携带旧布尔写入。
- 清理前固定旧 read IDs，复制 context/session 字符串与 result_revision；先 RetireLinkedActions。该函数先匹配全部 pending/owner 并置退休，再用局部 shared_ptr 列表 End，回调之后不再读 this 的集合；外层之后只使用局部值及 weak guard，没有继续访问原 context/grant/iterator。逐个 FinishRead 和纯 metadata notify 前均检查 weak owner。就此新增回调顺序，未发现新 UAF。
- 原首通知检查现在同时订阅两页，能消除两者通知次序假设。nested 取消仍是 baseline 已绿的保护对照。新增销毁 Broker 例只算安全覆盖；不能追认成已取得旧版本红资格。

### 尚需核实的目录版本发布时间

实际源码出现一个新的版本窗口：所有 metadata 静默改变后，先 RetireLinkedActions / FinishRead 回调，catalog_revision 要等后面的 metadata notification → Changed 才推进。此前清理回调之前已有 SetShared → Changed。因此清理回调可能在重入 catalog 时看见新集合与旧目录 revision；多页目录或缓存可能把不同事实误认同一版本。这不同于未改的旧 End 早于预算，不应以“整个 pins 不原子”为由忽略本次通知延后新增的窗口。

已请根代理独立核实并用真实 read reply 或 linked End 回调建立资格；尚未将源码推演写成实际 Native 失败。最小修复可仅在提交段发布目录版本事实，首个外调前完成，不改 read grant revision、End 判据或权限。若调用 Changed，则必须考虑它自身 CheckCurrent 会重入；不能为升版本又把未冻结清理搬回回调之后。等待此项判断及标准实际回执后再限定签署本阶段完成。

### 版本候选窄审与首次资格勘误

最小候选可实施：仅 metadata_notifications 非空时，在完整静默 metadata / 新 grant 提交、旧清理对象已冻结之后，首个清理外调之前，按 Changed 同一 int-max clamp 同步推进 catalog_revision 一次。不直接调用带 CheckCurrent/End 回调的 Changed。后续真实 metadata 通知仍正常 Changed 增/调度；目录版本不要求每次调用恰加一次。

已核 TabDocument/CaptureDocument 与 context/catalog 字段：文档资格不读 grant，目录可见的是共享 metadata、文档/绑定/创建/窗口选择等事实。纯 grant revision 或授权文档更新，metadata 没变且无其他目录字段变化时，不需为此额外升目录版本；grant 的独立 revision 与读权限校验照旧。eviction 真正移除 hint 时有通知 closure，候选条件已覆盖；没有 hint 的纯 grant 淘汰不进入目录。int-max 沿既有 clamp 的限制独立保留，不混修全局版本溢出。

首次 `pins-publication-version-red.log` 的第四项不是合格版本反例：原 payload 缺 context/read 必需 requestId，Native 同步回 protocol-error，callback_seen 已真，尚未发 pins；此时 15==15 的版本失败仅是错误前置。保留该日志不覆盖，不能将它算为已确认产品红。根代理随后已补 requestId，待真正 pending renderer read、pins 撤销时的回调红资格；此前三项 SUCCESS 也只属于该次实际源码/构建，不提前扩算最终全绿。

### 第四项准确红绿已核实，恢复最终 bits 仍待完成

已直接读取 `pins-publication-version-qualified.log/summary`：四项各一次，三 SUCCESS；第四项补 requestId 后，pending renderer read 前置通过，撤销 read 回执精确 not-shared，目录集合正确，唯一错误是新集合出现时目录 revision 仍为 15（预期 >15）。堆栈经过实际 Native FinishRead→HandleRequest 回调，不是前述同步协议拒绝。旧非资格日志另有 `pins-publication-version-unqualified.json` 明确标注，未混计。

标准 `212940134Z` receipt 实为 built，其 broker wanted/canonicalWanted 均为 `B7DC0D78D0CCB5E76EDA6A50702A9CC3679186325BCB75B6AB3F750F02CFB9C5`。qualified-green summary 四项各一次 SUCCESS，实际日志 4/4；版本断言由同一准确红转绿。新增四行在完整静默提交/旧 read IDs 收集后、RetireLinkedActions 前推进目录版本，符合已审窄合同。

当前读取时根代理正按技能将纯通知循环的 !owner guard 临时反转为 owner 进行真实条件变异；该临时源码/编译产物不能当产品版本。待实际变异命中、精确恢复 canonical 字节、标准恢复 bits 与受影响全组回归后，再签本阶段最终限定完成。这里不把四项定向绿等同于恢复完成或真实侧栏验收。

## 最终限定终审：元数据发布阶段完成

已独立读取最终原始记录并现场重新计算身份，没有启动 Native 或更改构建输入。

- **实际变异准确被杀。** `pins-publication-mutation-summary.json` 唯一 case 仅执行一次 FAILURE；实际日志准确为通知未发生 observed=false、预期 true。不是 crash、零匹配或 teardown 噪声。实验故意将 !owner 反转为 owner，使活 Broker 不发通知；脚本 finally 及 proof 的前后源码 SHA 均为 `B7DC0D78D0CCB5E76EDA6A50702A9CC3679186325BCB75B6AB3F750F02CFB9C5`。
- **源码与程序已分别恢复。** 现场 canonical broker SHA 与上述完全一致，通知 guard 也已恢复 !owner。标准恢复 receipt `213718557Z` 为 built，输入 before 为 mutant `5D4DFD...E1B4D`，wanted/canonicalWanted 为上述正式源码。现场计算 `C:\src\aegis-win\src\out\AegisLocalDev\assistant_action_browsertests.exe` SHA 为 `905DA9367068E4E939881D09565D41EE33815DF0833A3567E354128721358EC3`，精确匹配该 receipt 的 verificationArtifact。mutation proof 中 compiledMutationRequiresRestore=true 是实验当时记录，标准恢复和实算 exe 是之后完成的独立事实，未把源码恢复冒充程序恢复。
- **最终受影响全组通过。** `pins-publication-final-summary.json` 为 82 个 case、82 个 SUCCESS、总 82 次、零重试；实际日志 SUCCESS / 140 秒。对比上一阶段 78 项，原项无删除，恰增加本轮四项。两个准确红问题分别是半套 metadata 可见、静默提交后目录版本迟到；nested 取消和销毁 Broker 是保护覆盖，不追认为额外旧缺陷。

限定结论：本次 pins 的受影响共享 metadata 先整体提交，再安全清理和通知；新目录事实的版本在首个清理外调前发布，较新回调重入不被旧 metadata 写回。已审源码、标准构建、真实 Native 定向及全组回归完成，未发现本小阶段剩余 Required。

本结论**不包含**整个 pins 全面事务化、旧 End 早于预算的时序、quote 早期撤销消费、自动新标签共享或真实侧栏活动 Actor 增长。此前 free-b-19/20 的未覆盖不追认为 CU 通过或模型失败；进行中的 free-b-21 用户预览/新页共享变体须按真实资格单独记录。
