# 右键引用早期撤销方案：独立窄审查

结论：当前方案可进入合格的 Native 红测阶段；没有必要引入通用 ACL、持久 ledger 或第二份会话主库。只实施旧同 SID 链的“捕获后、首次 Node 读取前撤销”，暂不连带 A/B 接收者路由。以下提交顺序和调用者边界是实施约束，不能省略后直接宣称完成。

本次只读审查实际 Native SelectionIntents、pins、TabData 提交通知及 Node Service 调用链，未修改产品、运行构建、启动浏览器或调用真实模型。

## 已确认症结与证据等级

- 受控帧诊断 `quote-before-read-denial.json` 明确 noBrowserOrModel=true：Native 捕获在前，首次 Node read 在取消之后，取消状态曾为未共享，随后旧自动共享使来源复活。它是实际 Node Client / framed 通道与受控 Native 的反例，不是原生 renderer 或真实侧栏验收。
- `session-service.ts:454-468` 的 version 仅在 rememberQuoteGesture 首次 Node 读取时冻结；此前发生的手动取消不会与这份新 version 冲突。因此这是旧 sameSID 链本来存在的漏洞，不是 A/B 路由方案新增。
- Native 原 Intent 已在实际 document/window 上持有有界短命手势；Current/Prune 负责导航、关闭、移窗、超时，不依赖 Node 生命周期。给原手势附 denied/spent 能覆盖 Node 重连或 Host 重启丢失内存 map 的空档，而不另建授权主库。

## 必须保留的窄合同

1. **只封自动补共享，不封文字。** denied/spent 不得加入 Current/Prune 的有效性判定，否则会一并删掉仍可入草稿、可 ACK 的文字。对真实但退休的共享手势返回窄错误；错误身份、不同窗口/SID/document、未完成或 renderer 捕获失败仍沿精确旧错误，不能伪装为“共享意图已退休”。
2. **显式手动与维护分开。** Native 现 expectedRevision 是只读 preflight，observation / expectedNavigation 是既有授权更新用途，均不能因成功而否定未消费手势。`sharingIntent` 与这些用途严格互斥，manual 只由用户实际 UI share/取消产生。`reconcilePins:249-260` 对 unconfirmedPins 的重试是在重放用户未确认的否定，必须继续带 manual，不能降成维护同步；首包未送达的分支否则仍能复活旧引用。
3. **same/no-op 也有用户否定。** 现 pins:5233 的 same 分支提前返回；新的 manual 否定必须在所有参数验证后、该提前返回之前处理。要包括实际尚未绑定的旧空 session Intent，不能等 BindFirstSession 填入 A 后又获得旧许可。此前取消后用户重新实际捕获的新 Intent 是新的用户手势，仍应允许一次补共享；不能用永久“此页已拒绝”封住它。
4. **proof 只新增真实来源。** quote 必须匹配原 Native Intent 的实际 source、window、SID、document，且只能把这一个来源加入当前 Native 集合。不能拿 B 的手势加 C、凭旧全表删除后来 C、替换任一其他文档或借另一会话的手势。当前 pins 事实是基准，Node 传来的列表不是授权事实；容量与原 Profile / window / document 校验不放宽。已有相同成员的 quote 正例仍应消费一次，避免另一时序重放。
5. **失败前不得消费，回调前必须提交。** 现 pins 的 Actor End 位于 permission_revision / 容量拒绝之前，且 SetShared 自身同步通知；不能在这里直接插两处 bool 后就算原子。所有会拒绝的 validation/capacity/revision 检查应先完成，再同步发布 Native intent 退休及授权/metadata事实，之后才 End/通知/Reply。回调后只用弱句柄并重新查真实上下文，不保留可能失效的 Intent/Grant/context 引用。可复用已有 CommitSharedMetadata 返回通知 closure 的模式，不需要新通用事务层。
6. **已退休只抑制补共享。** Node 捕获/正文引用仍保留；仅针对 quote 目的、明确 Native refused 且调用未取消的 `quote-sharing-retired` 作安静降级并读取实际状态。不得吞 stale-document/scope、不因名称相似的本地取消继续工作、不把失败设置成已共享。现 version、attempted、selectionLifetime 和取消围栏继续负责读后时序。
7. **一次性依附 Native 手势。** 成功写入后 ACK 丢失或 Node Host 新建不能重放；ACK / 过期仍按原流程删除 Intent，缺失手势不能由 JS proof 重造。普通 Native Broker 重建若 WebContents 原 Intent 仍存，标记应仍存；整个 WebContents / 浏览器恢复丢失意图时拒绝旧 proof，不添加恢复授权或持久 tombstone。现幂等 ACK 不需要为此改变。

## 最小红绿与交叉验证

先用真实 renderer 文本选择和原 Capture 取得 Native 手势，准确建立“Native 已捕获 → manual 取消成功 → 首次 Node read/quote补共享”的红；不能手写 quote 对象冒充 Native 捕获。保留未绑定来源、same/no-op、取消后重新捕获的正负对照。

成功一次后重放应被拒，错误字段第一次尝试不得耗掉随后正确尝试；Read/ACK 仍成功。另测 expectedRevision 不否定手势、unconfirmed manual 首包 not-dispatched 后真实 retry 仍否定、维护同步不否定。observer 在提交通知中重入，应看到已提交事实，不能同时消费或引用失效对象。

随后才接真 framed Node、挂载菜单引用与手动撤销 UI、最后真实侧栏 Flash low；分别记录，不以 Native 或受控模型代替产品验收。未知 capability/version 维持明确拒绝，新版声明必须由 Native 与 Node 依赖一致性证明；旧版不声称这项新保证。

## A/B 接收者后续可以再缩一阶段

现在仅在 Capture 得到可靠 KnownSelected A 时增加 A/B 路由，是可实施的小阶段。KnownEmpty/Unknown 先保留旧物理同 SID 的 Pending/Read/ACK/BindFirstSession，不把晚到选择 Y 补写成“捕获时冻结的接收者”。若旧物理 B 与随后选择 A 不同，旧未知手势不能借 fallback 投递到 A；需新明确捕获或后续可靠首次初始化方案。

这不是说实际首次使用一定 Unknown。已确认的源码风险是 context menu 在 ShowSidePanel 前 Capture，而 Broker 查询只答 existingContext；空窗口先 ordinary select 恢复 B 与无绑定页先 seed A 的路径也不同，BindFirstSession 并非窗口首次选择的统一写点。应另以首次冷启动正负资格验证，不在本次撤销修复里顺手改变路由或绕过 orphan B 校验。

## 提交原子性应再独立一小阶段

进一步实际核对 pins:5233/5276/5294/5330 后，确认不能仅在旧分支中插入 TakeShare 就声称“消费与共享成功原子”：same 提前返回，End 在 revision/容量拒绝之前，容量 eviction 的 SetShared 在新 grant 发布之前同步通知，而后逐页 SetShared、FinishRead、RetireLinkedActions 也可回调。以上是现源码顺序，不是已证实会在真实 UI 触发的内存安全事故。

建议把它作为 quote 前置的独立小阶段：先以真实 metadata observer 重入建立准确资格，再沿既有 CommitSharedMetadata 模式，在本次调用的局部值中选好 eviction/新 grant/需退休请求，验证所有拒绝条件，提交已有事实后再通知。保持原授权、容量淘汰判据、读 revision、End/导航 handoff 判据不变；不添加新的持久事务状态或通用 ACL。回调后不继续访问旧 context/迭代器。该小阶段经原有正负回归后，quote 只在明确无回调的提交点消费原手势。

另一种可选合同是把 spent 明确改为“有效自动共享申请已入场并消费”，未知结果或失败不自动重试，文字仍可使用。这比“共享成功一次”弱，必须明确披露并测试，不能作为同一合同的便捷替代；而且仍不能在 End/eviction 回调后持有原 Intent 指针。当前方案选择的是成功提交合同，故在前置提交顺序完成前，只允许取得 Native 红资格，不放行直接实现产品 TakeShare。

## 前置完成后的最后计划审查：旧 sameSID 范围

metadata publication 与 pins 主退休顺序前置已分别取得限定终审；后者正式 B5A 源码/标准恢复与90项原生回归见独立记录。因此可以进入本阶段原 sameSID 实现，不再把旧前置待办当阻塞。此处仍只是计划边界复审，Native/Node 正在形成的局部代码不视为完成终审。

重点保留以下容易漏掉的调用链细节：

- 手动否定必须覆盖 Native Capture 已开始、renderer 尚未完成的旧 Intent；不能只遍历 completed。denied/spent 不影响 Read/ACK/Current，新明确 Capture 产生独立意图。
- Check 与 Spend 分别核实真实 Native window/session/document/寿命；Spend 可能在检查间恰好过期，故 revision/容量选定后，仍必须在任何 quiet eviction/metadata 写入之前确认 Spend 成功。只选择 eviction、不先静默删除旧 hint；成功消费后的提交段不再有普通拒绝分支或外调。
- Node v1 不能保留 sourceSelection 分支原 `registry.isShared(... ) return` 早退，否则 Native same/no-op 的一次消费没有产品入口。v1 仍送 exact proof 到 Native，v0 才沿旧合同。相反 manual same/no-op 也必须抵达 Native 否定旧意图。
- 除了 Native 与真实 TS channel 的错误白名单，受控 framed fixture 不得把新增 retired 错误映射为其它错误；测试要证明真实帧是 refused，不能靠直接构造 error code。未知能力/未来版本不得默默回退成无 proof 的自动补共享；同 context 的各 Surface 协商必须一致。
- 仅 quote 目的、NativeChannelError 的真实 refused、未取消时安静处理 retired；scope/stale/错误身份及 lost ACK/本地取消不吞。最终真实 state 读取沿队列释放后的既有 `.then(state)`，不要在 serialized catch 中等待会再入同队列的 state。读回发现之前一次已成功的共享时可以呈现真实状态，不能盲目按“spent”推断成功或未共享。
- Native denied/spent 只能保证 Native 已接受的事实在 Node Host 重连后仍存；首包未送达的用户取消仍是未确认，不可宣称 Native 已经记住它。此阶段不新建跨组件持久事务。

### 待明确的同一 manual 重试与新 Capture

具体时序：M1 取消已在 Native 成功，但 ACK 丢失；用户随后 Capture 新 Q2；unconfirmedPins 再以同一 kind:manual 重试 M1。若 DenySharing 在重试时否定当前全部未纳入手势，Q2 也会退休。同一用户取消的重放被当成一次新的取消；两个 bool 本身不能区分 M1 首包未送达与已成功重放。

这与“任何取消后新捕获都保证自动共享”的强说法冲突。最小范围可以明确采用保守合同：未确认取消尚未收敛时，期间新捕获继续保留文字，但自动补共享可被同一未确认撤销挡下；确认收敛之后的新 Capture 才保证可重新授权。要严格保住上述 Q2，则需有限的原 manual intent 幂等或 Native 截止事实，不能假装只有 kind:manual 已实现；不为它顺手加入通用 ACL/永久 ledger。

应先补这条受控时序并明确合同选择；无论采取哪种，不得丢文字、擅自把来源标已共享，或以隐藏旧取消为代价保住新自动共享。原要求的普通正例应明确为 Native 取消已确认收敛之后，再实际 renderer Capture 新意图。

## 原 manual 重试的强合同：有限高水位方案复审

根代理选择不接受上述保守误拒，保留“Native 已成功取消后重新 Capture 的 Q2 仍可自动共享”的强合同；此前保守合同只是一项候选，未作为产品接受边界。已直接读取 `quote-sharing-ack-loss-red.log` 及对应真实 Client / framed Native 受控用例：六 PASS、一 FAILURE；hook 在 Native 已取消后捕获 Q2，并当场证明 Q2.sharingDenied=false，随后同一未确认 manual 的重试把 Q2 误拒。准确击中问题，不是先手工把 Q2 标坏或旧协议不支持。

候选以 Service 现有 sharingIntentVersion 作显式 manual 序号，unconfirmedPins 由 Set 变成保存原 version 的 Map；Native context 为每 SID 仅保存最高已提交 manual version，不保存 desired set/正文/来源/权限。1024 项且不驱逐；quote/维护不改变高水位。成功或同集合成功与否定在同一无外调提交段推进，<=已提交值不重复写 grant/deny，解决已成功 M1 重放与晚 M1 覆盖更新 M2。

### 生命周期已核实，不需第二个 writer epoch

NativeClient.closeSurface 只关闭 Surface，context.service 与 counter 保留；同 Native Context 的多个 Surface 复用同一 Service。只有 context/closed 删除它，Native 对应实际窗口关闭；Runtime Start/Fail 都关闭旧 channel 并 Broker Reset，新 Context 用新 UUID。NativeChannel fail 也销毁输入/输出流，Runtime OnNativeFailed 进入 Fail。因此现产品中同 Context 对应同一计数 writer，普通关闭重开侧栏不会重置 Node counter 而保留 Native 水位。

该结论基于当前实际调用链；未来若允许同 Native Context 重建多个独立 Service，不能不带新协议就继续沿此假设。当前无需为不存在的并发 writer 再建 epoch/主库。

### 已补上的无 grant 回执边界

水位保留1024 SID，而实际 grant 只有64且会淘汰，故 cursor[S] 存在不代表 grant[S] 仍在。已提交旧包跳过时不能创建空 grant、假造 revision 或把全窗口 permission_revision 冒充 SID 读授权。

根代理已收紧为内部 `PinUpdateResult {revision:number|null,intentApplied:boolean}`：v1 manual 跳过回 `intentApplied:false`，只有真实当前 grant 存在才带其 revision；其余旧 v0 / 非 manual 仍按原 revision-only wire。Service 不把旧 desired 应用为新事实，匹配原 pending 后清除并重新投影 Native 实际记录。即使目录 revision 未变化，也必须额外重新同步此前被 pending 遮住的 metadata；正常读授权/verify 绝不能接受 null revision。

### 实施约束与待验证

- manual version 正整数、两端相同表示上限；不要让 JS_SAFE 序号超过 Native int 解码范围。序号可跨 SID 有空洞，但高水位只比较该 SID。
- 旧/重复版本仍做严格 schema/context/SID/purpose 验证，不能用 intentApplied=false 吞错误身份或坏用途。只有成功提交/同集合成功推进水位；参数、容量和 quote 失败不消耗 manual 序号。
- 1024 满时新 SID 在任何 deny/Spend/grant/metadata/End 前拒绝，已有 SID 可更新，不驱逐高水位以换取旧包重放；界限明确，不冒称无限可用。
- 只有 v1 manual 的无副作用结果可以没有 revision；普通 read grant / preflight / authorize / quote 成功仍需真实非 null。旧回执不兼容或未知字段应精确拒绝，不把缺 applied 当成功。
- 同一待确认取消重试沿原 version；pending 清除应对应原 version。M1 首包未送达时没有高水位，第一次真正到 Native 才线性化，此时 Q2 只保证文字；M1 已提交但丢 ACK 时重试无副作用，Q2 必须保持可授权。两种次序须分别测试，不降低强合同。

至此未发现新的根本生命周期漏洞，可继续窄实施；最终需读实际 Native / Bridge / Service 及真实 Range-Capture 正负资格，不以这份计划审查提前签实现通过。

## 首轮实际实现审查：待决投影的多成员变体

已直接读 Native v1 pins 解析、水位/Check/Spend/Deny/容量选定与提交、Bridge 精确结果解析、Service share/reconcile/refresh/authorize/verify，以及新增八项真实 renderer Range/Capture 用例源码。未改编译输入或运行 Native。已读 built 组合原始日志为89/89，七项受控 quote 资格为7/7；进行中的 Native/UI 结果未提前计入。

当前 Native 核心实现符合已审窄合同：manual 正 int 版本及每 SID 有界高水位、旧版本无写入且不假造 grant revision、quote 仅增真实来源并保留非来源文档、Spend 在 quiet eviction/metadata 前复核、manual same/no-op 同样提交意图、Read/ACK 不受 denied/spent 封锁。两层错误白名单包含 retired；Node 仅真实 refused、未取消 quote 退休安静返回，最终 state 在队列外，旧版 early-return 只留 v0。没有发现本轮 Native 新越权边界。

但 Service 投影仍发现需要受控红资格的具体缝，尚不能签实现终审：

1. 原 S 共享 A/B；M1 取消 A 已在 Native 提交却丢 ACK，本地 Registry 先剩 B、pending[S]=M1。
2. Native 后来有更新的 M2 清空 S（或64 grant淘汰使 S 的全部共享 metadata 消失）。
3. refresh 首轮先把 this.records 更新为已无任何 S 的 catalog；syncMaterials 虽从旧 records 建 S 空组，却因 pending 整组跳过，保留 Registry B。
4. reconcile M1 得 intentApplied=false，清 pending 并要求 repeatProjection。
5. 第二轮 previous 与新的 Native records 均已没有 S；groups 只来自这两份 records，S 不再出现，故 Registry B 可能没被清理。后续 authorize 若按该幽灵资料维护 pins，甚至可能重新授权 B。

现有七项单来源取消，本地 desired 已空，不能覆盖上述残留另一成员的情况；Native 的64淘汰/no-revision测试也没有 Node Registry 投影，因此不能代替它。已请根代理补真实 Client/受控帧 A/B→M1(-A丢ACK)→Native M2空→M1 replay false 的准确源红，期望最终 S sharedTabs=[]，后续 authorize 不写回 B。

最小处理应在 pending 退休后将该 SID 作为明确需要空集合投影的组带入下一次 sync，或先保守清掉该 SID 再按实际 Native 事实验证加回；不能仅依赖目录 revision/previous records，也不能 union 旧 local desired。无需放宽 Native 权限或再建共享主库。该项当前为源码推导待实际红，不把它冒充已跑出的产品失败。

### 多成员空组准确红绿与局部 Set 复审

已亲读新增受控 Client/framed 用例及 `quote-sharing-empty-group-red.log`：7 PASS / 1 FAILURE，真实 M1 只撤 A 后丢回执、本地仍 B，再由受控 Native 权威推进较新 M2 清空 S；最终 current.sharedTabs 准确残留 material-B（预期 []）。不是用 Local Registry 手工造结果。green 实际8/8，同一断言转绿，后续 bindPrompt/prepare 还要求 sources=[]且 Native 不重加 B。

实现仅在 refresh 当前调用里创建 retiredManualSessions Set，把实际 intentApplied=false 的 SID 传下一轮 syncMaterials 作为空组起点；随后按真实 Native records 填成员，不做 pins、union旧集合或新增共享主库。就这个成功完成的同次 refresh 路径，修复符合范围。

但仍有同一修复的中断边界，需要补资格：reconcilePins 收到 false 时已删 pending；若之后第二个 catalog 暂时超时、signal 取消或下一 pass 校验失败，局部 Set 随 refresh 退出丢失，而 this.records 首轮已不含 S。下一次 refresh 既没有 pending，也没有旧 Native S 记录，Registry B 可能再次永久残留。

已请根代理补“false 回执后下一 catalog 失败一次，再下一轮恢复”的准确受控帧反例。最小修法可保留原 pending version 到实际投影完成才匹配删除，失败时下次重复同版本（水位确保无副作用）；或退休时同步保守清除该 SID 本地资料后再删 pending，随后按 Native 核实加回。不要用新的持久共享集合补洞，也不能仅将这次 refresh 超时报告给用户而留下下一轮错误权限投影。当前为源码推导待实际红，未冒充已跑失败。

### Native 八项资格已实际通过，尚非整阶段终签

`quote-sharing-native-summary.json` 八项各一次 SUCCESS，实际日志8/8；包括真实 Range/Capture 后旧否定/新意图、pending unbound、文字/ACK、same/no-op消费、错误proof/较新其他资料、重入消费、Reset不复活、64grant淘汰无虚构revision、1024拒绝边界。没有重试或将旧 protocol-error 算成准确红。

最终条件变异、正式源码/程序恢复、受影响全组和挂载 UI 仍在推进；上述 Node 中断投影边界解决前不签本阶段收口，也不把 Native 八项替代实际消费者/Host/UI。

### 中断边界的更小候选：同步保守清空后退休 pending

根代理已独立复核中断缝，准备准确红。候选仅在收到真实 intentApplied=false 且原 pending version 仍匹配时，先同步 replaceSharedTabs(S,[])，再删除 pending；不依赖局部 Set 存活到下一 pass。之后保留 repeatProjection，继续按实际 Native catalog 与官方 verify 加回有效成员，若临时失败则本地保守为空，下一轮仍能恢复。retiredManualSessions 可全部删除，不另建跨 refresh 账本。

已直接核 Registry:240：清空只改变该 SID 的 sharing/sourceRevision，取消其页面输入准备，不删除物理 tab binding、正式聊天、草稿或原生私有任务，不控制 DSH 轮次。Native 才是授权事实，因此没有必须跳过验证而保留的“有效本地成员”；验证后应能重新呈现 Native 仍有的 B，暂时隐藏不等于 Native 撤销。

清空与 pending 删除之间不得 await；保留现回执后的 signal.throwIfAborted，使已取消时二者都不变、下次同版本可继续。任何保守空状态不能回写成新的 Native manual/维护 pins。应分别验证后续 catalog 失败/取消再下一轮恢复不会复活 B，及 Native 仍有合法 B 时验证后能加回。当前是认可候选，不冒充已执行修复或红绿完成。

### 中断修复已实际完成：Node 消费者限定复审

已重新直接读取最终 `session-service.ts:253-272`、新增受控 Client/framed 用例和原始红绿日志。现在收到真实 `intentApplied:false` 且待确认 version 仍匹配时，同步清空该 SID 本地资料后再删 pending；两步之间无 await，之前保留 signal 取消检查。原 `retiredManualSessions` 局部 Set 已完全删除。后续 refresh 按真实 Native catalog 与官方 verify 重新加回有效成员，不增加共享主库，也不把保守空投影写回 Native。

准确中断红为 `quote-sharing-interrupted-projection-red.log`：hook 必须观察到同 M1 的实际重复 manual 回执之后，才使后续 catalog 抛 timeout，并明确断言该失败确实发生；最终 B 残留、预期 []，一项准确失败。此前 `red-unqualified` 的 Missing expected rejection 是 changed 触发后台 refresh 提前消费测试中断，不算本缺陷准确红；原日志保留，不能混计。

`quote-sharing-interrupted-projection-green.log` 实际10/10：除旧多成员空组外，还包含相同中断下 Native 已撤 B 的负例，以及 Native 仍授权 B、后续验证恢复 B 的正例。两者最后实际 bindPrompt/prepare 并核实来源和 Native grant，避免只把 UI 暂时清空当正确授权。同步清空只影响该 SID 的本地资料/读取准备，不删除聊天、草稿、物理绑定或原生私有任务。本轮未发现新的 Required。

实际 Node 条件变异把 `!result.intentApplied` 反转，定向用例准确因 B 残留失败，非导入错误、崩溃或零匹配。`quote-sharing-node-mutation.json` 证明 source 逐字节恢复到 SHA256 `9D686D69CB77A4247B39D85967F4EB852957D677BD2C8887BA1C810463686F5B`；该 source-only 实验中旧 dist 的 C4A5…D462 未变。随后标准 final-v2 build exit0，重新生成的当前 dist 为 `B07AF301174BEDBB19AF873CF02F75FB1D4372506F5C2EFA100B5CD94781F754`；这是标准编译后的更新，不能误写成最终 dist 仍是变异实验期间的旧 C4A5 值。

已独立核对最终 built 组合92/92、完整挂载 UI72/72，均无 skip/cancel/fail。新增两项 UI 实际使用官方 Host/Client、TCP 服务和挂载输入框/发送按钮，但 Native 与模型仍为显式 fixture：一项捕获后先真实取消共享再交付引用，发送仅含选中文字、不读整页；另一项取消已提交丢回执后捕获新引用，重试收敛且旧红字清除，保留草稿，再显式取消并实际发送。它们证明消费者与官方链路，不冒充真实 Chromium/Flash 验收。

以上只签 Node 中断修复和这些消费者证据。Native 八项虽已实际通过，最终 Native 条件变异、标准程序恢复与旧90+新8的98项回归仍须另核；进行中的临时 Native mutant 未作为产品源码判断。A/B 引用接收者、新标签自动共享、表单能力缺口及最终三遍真实综合不属于本次完成声明。

### 真实 Flash 补验的固定选文入口审查

直接核对 `ScenarioUserInput:293-306`，现成操作仅切页、悬停、滚轮、导航、接管、新建及关闭，无文字 selection。实际 `RenderViewContextMenu::ExecuteAegisAgentContext:2981-2991` 的助手路径为菜单资格检查后，冻结 WeakDocument/选中文字，调用原 Capture，并在其回调 ShowSidePanel。现没有可直接复用的菜单构造 fixture；为此次补验新增完整菜单模拟不是更小方案。

因此可在现有 test-only sidebar 控制器新增无参数、固定 `quote-heading` 手势替身：仅对该真实窗口 active WebContents 的首个实际 h1 选 Range，不改文字、不接收 selector/JS/期望正文；提前冻结 window/tab/primary WeakDocument，renderer 返回后重新核实仍同一 active 文档且满足 CanCapture，非空、长度符合原菜单限制，并排除 editable/form 内容。再调用原 Capture 与真实 Show 回调。复用原 nonce、窗口、次数与 operation 白名单，不加产品 RPC/权限，不直接造 Intent 或补绑定。

此入口只可证明真实 renderer 选文、Native Capture、侧栏、官方 Host/Client 和 Flash 链路；不能声称物理拖选、右键菜单命中或上下文菜单本身已验。inspect 只读 UI 引用数量/摘要即可，不从测试口代写模型上下文。计划边界可实施，具体新增测试代码仍待实施后审查。

## 协议实现阶段限定终审：正式 Native 已恢复，98 项完成

已独立读取 Native 变异脚本、实际错误日志/summary、正式恢复 receipt 与 final proof，并现场重新计算 canonical、同步构建树源码和测试程序的 SHA256。两份 `assistant_selection_intents.cc` 均为 `E9A060A0B066E199587037ED4BB96777DC9A19FB7C7D6CE167F2FA75ECD29409`。现场 `assistant_action_browsertests.exe` 为 `3A2D1FF0463E30E2E18A8A99E0DF269D62A886C76C08698563B470C815E9769A`，与正式恢复 receipt `assistant-dev-20261206T235617039Z` 的 verification artifact 一致；该 receipt.status=built，previousReceipt 指向实际 mutant 构建 `235243091Z`。不是只恢复源码后继续使用 mutant 程序。

Native 实际条件变异只反转 CheckSharing 的 denied 判断；summary 为目标用例一次 FAILURE，非 CRASH、零匹配或重试失败。原始日志准确命中旧引用拒绝错误断言与新引用应取得 revision 的断言；finally 前后源码字节 hash 完全相同。该变异验证旧否定与新 Capture 语义，不冒称逐项变异验证所有容量/游标条件。

正式恢复后的 `quote-sharing-native-final-summary.json` 实际98个 case、98次 SUCCESS、每项一次，未发现失败、skip 或重试；实际日志 exit0、172秒。独立将名称与原 `pins-actor-publication-final-summary.json` 的90项比较，删除集合为空，新增恰为 AssistantQuoteSharingBrowserTest 八项，没有借新用例替换旧导航/接管/共享边界。receipt 仅证明标准构建，测试执行事实另来自此次 summary/log，二者分开核实。

结合前述 Node92/92、完整挂载 UI72/72与实际 Node 条件变异恢复，本阶段“旧 sameSID 引用在读取前已取消共享不会重新授权；已提交 manual 重试不误拒其后新 Capture；未知结果保留文字和后续可用性”的 Native v1 协议及消费者实现可限定收口，未发现尚阻塞这一阶段的 Required。

尚未执行真实 Flash 选文专项，故不把 fixture Host/UI 或 Native Range 测试称为实际侧栏模型验收。A/B 接收者、新标签自动共享、其它已记录表单能力缺口及最终固定版本三遍真实综合仍是分开的后续范围。不能由此次98项推导整个助手已完整验收。

### 实际选文测试入口源码复审

最终入口没有另造 sidebar 权限，而是接入既有 `ScenarioUserInput` 的 `quote-heading` 固定 operation。已直接核对分支327-368、目标 proof 的 SameDocument/Current、controller 的 native_actions/nonce/64次总限、以及 sidebar inspect。固定请求只接受 nonce、operation、observationNonce、targetId；不接受正文、selector 或 JS。目标必须仍是原 window/tab/primary WeakDocument 的可见 active 页面，前后重复 Current 和 CanCapture，再调用原 Capture 与真实 Show 回调，无直接写绑定/Intent/共享。

选文脚本只以 Range 选原 h1，不改原文字；拒 editable/form 祖先、空白及超8000 UTF16文字。回执仅表示捕获发起，settled 保持 false，后续必须实际 quoteCount 到达且与选中串一致，再以官方发送/持久事件确认，不能把 dispatched 当完成。inspect 的引用数量和摘要只读挂载 UI，未代写产品上下文。未发现新增权限或换文档后继续捕获的 Required。

源码资格有一处应精确限定：目前仅 getClientRects 非空并不排除 visibility:hidden/opacity:0。因此不能泛称该固定脚本已拒绝所有隐藏 h1；若本轮仅在整窗截图证实可见的维基标题使用，不影响这次真实链路的资格，但仍不算通用隐藏元素测试。若后续补 checkVisibility，应只加相应正负资格，无需为测试入口再次声称产品协议变化。此次标准构建及九项产品 artifact SHA 等价尚待结果，源码审查不代替该证明。

## 真实补验发现现代窗口入场冲突：须补消费者修复

已亲读 free-b-23/24 官方事件、报告、引用发送脚本和现代窗口准确受控红。free-b-23 引用已实际进侧栏，UI 手动撤销共享仍保留 Tea 文字，但发送后未有官方 user/message；free-b-24 先普通 Flash 问候实际 completed，再引用仍未入库，排除仅冷启动或模型服务不可用。两次真实失败均保留 FAILED_OR_INCOMPLETE，不因原生测试进程 exit0 或98项协议通过而转 PASS。

源码原因明确：app.submit:2212 只要 canUseCurrentSource 且有引用就令 conversationScope=null；deliverSubmission 因而选择旧 source-bound 头。NativeClient.bindPrompt:1132 对 conversationLifecycleSupported 明确拒绝 source-bound。反过来 server/transport:306 又一律禁止 conversation-stamp 带 quote。现代同 SID 已在草稿的静态引用因此没有可用发送入口。这是生命周期消费者组合遗漏，不是此次 denied/spent/manual 水位机制失效；前述协议阶段限定完成不能被扩大成现代引用真实体验已通过。

另已实际查看 `free-b-23/browser-window-5.png` 和 `free-b-24/browser-window-7.png`：两张 exception 整窗都明确出现红字“标签页已切换，请在当前页面重新发送。”，发送箭头可用，草稿和 Tea 引用保留。报告 composerSend 是按钮刚点击的瞬时 ACK，之后没有最后 inspect，不能据此称15秒后仍 pending/无 error。当前没有证据另立 persistence/model 卡住缺陷；截图终态已与受控 scope-mismatch 红吻合。

最小候选可实施：仅 UI 已确认 conversationLifecycleVersion===1 时始终沿冻结 workspaceView；旧版引用/source 路径不变。server 仅对 Native 已协商的真实同 surface lifecycle1、且每个 quote.sessionId 都等于本次 promptSID，允许 conversation-stamp 带静态引用；旧 legacy View 继续拒绝，现代 source-bound 继续拒绝。Native 已冻结 SID/stamp/RID 及所有正常整页读取/文档/权限校验不放宽。引用 document 是静态资料来源描述，不因发送而变成 read/CU grant。

现无可复用 pre-bind lifecycle getter，workspaceAvailable 要求已有 RID；窄只读 usesWindowConversation(surfaceId) 可直接读取现有 surface.context.conversationLifecycleSupported，不取 UI 字段或另外 state/init，不建第二缓存。实施应补现代同 SID 成功、异 SID 拒绝、legacy View 禁 quote、现代 source 拒绝、晚切聊 stale/草稿与下一轮恢复。A/B 引用捕获分发本轮仍不做。此处是方案放行，尚未签现代修复实现/真实补验通过。

### 现代发送实际修复与首组真实绿复审

已直接读取实际 app/NativeClient/server 三处修补和新增正负用例：UI 仅 lifecycle1 始终冻结 workspaceView；getter 只读现有协商 context，不初始化会话；server 保持两种头互斥，仅真实现代 surface 且全部 quoteSID 与 promptSID 一致可走 View。Native source-bound 的现代拒绝与整页授权判据不改。静态引用既不新增 Native grant，也不替代 stamp/RID。此次没有新增 Required。

准确现代 v1 红/绿需与 helper 资格区分：conversationNative 原未转发 quoteSharingVersion 的旧红另存，不当作 v1 补共享资格。现 helper 实际转发，挂载 UI 用例明确检查出现 kind:quote 的 pins 及取消后引用保留，然后实际发送由 conversation-view 入场、模型 fixture 收到一次、无整页 context/read。现代单例绿和 HTTP+window17/17已实读。负例分别验证 foreignSID、legacy View、现代 source-bound、旧 stamp 拒绝，并有下一轮真实官方提交成功，不是仅 assert 一个失败。

server 真正 capability 条件已实际取反，目标挂载用例一次准确 ASSERTFAIL，不是零匹配或导入失败；源码逐字节恢复 SHA256 `10D7BEE2A2FA147491D226D4BA7CDD2910A8E304A2F30570BFF8EEE76AA98407`，标准恢复 build exit0。最终更多文件组合当时仍在运行，未提前算通过。

测试入口标准 receipt000416562Z 与协议最终235617039Z 的九项产品 artifact 名称/hash已逐项独立比较，差集为空；现场实际九项文件再次计算也无 mismatch，只有测试二进制变更。其差异不改变协议产品实现。

真实 free-b-25 已直接核官方事件、报告、源码与整窗5/8：冷侧栏首轮 Tea Capture 后实际 UI checkbox 撤销，引用仍入官方 user/message（RID eeea3e9e-9bcd-4c23-a2ce-d7335e7340cd，seq8），Flash low 请求及 turn/end completed（seq16）；对应 runtime-context sources=[]、webpage/read=false，未调用工具，最终共享0。新 Capture 后再次发送（RID 75538432-1505-49be-9972-ff48c9f3baa6，user22/end28），共享1、引用草稿接受后清零、无红字；两次 request/header 均 DeepSeek Flash low。八张整窗、Native exit0、清理无错、runtime hash不变、凭据移除/扫描0分别保留，不据回答质量替代入场证据。

这组绿证明现代同 SID 实际引用发送链路恢复，并不覆盖物理右键菜单、A/B分发或最终全系统验收。计划中的 warm26 变体及最终受影响组合尚待终审；free23/24仍保留真实失败，不追认成功。

## 现代 sameSID 静态引用发送限定终签

已直接读取最终 `modern-quote-final-combination.log`、final proof 和标准恢复 proof：实际183/183、fail/cancel/skip均0，耗时135546ms；不是把17项早期组合当最终组合。现场重新计算 server source `10D7BEE2A2FA147491D226D4BA7CDD2910A8E304A2F30570BFF8EEE76AA98407`、app bundle `43C76A868EE323AE4F2536826CCD2CD014FE8498FF58007FA8991E7B8821290E`、server dist `82599588F645FD844BA88803B8E9608D8EC2AE340EDA2EB9D4C34FB5297B0687`，均与实际变异后标准恢复记录一致。最终组合包含实际 capability 条件恢复后的消费者行为，不沿用 mutant 输出。

真实 warm free-b-26 换 Coffee 页面，先普通 Flash 问候，再两种引用发送，实际三个正式 turn：官方 user/message 为 seq8/22/33，request/header 均 DeepSeek Flash low，turn/end seq16/28/39均 completed。取消共享后引用仍为真实 Coffee 文字，runtime-context23明确 sources=[]、linkedSources空、read/webpage=false；重新 Capture 后 runtime-context34提供一条已共享只读候选，read=true但没有工具调用，不能声称正文自动读过。两次引用均已实际入官方日志，发送后引用草稿清空且UI无错误，Native共享集合从0到1。

已亲看整窗7/10：Wikipedia donation横幅存在，但 Coffee h1 真实可见并被选中；首个引用正常在用户气泡呈现，正文输出完成、输入清空且未共享，后次自然追问结束显示共享1。没有为该网站加产品特例。报告十张整窗、进程exit0、清理无错、runtime前后hash一致、测试凭据移除及扫描0分别核实。冷free25两轮加热free26三轮，共五个真实正式 Flash low turn；free23/24原始失败及其截图均保留，不重新标绿。

至此可限定收口：前述 quote-sharing v1协议、Node撤销/回执重试投影，以及现代窗口 sameSID 已入草稿的静态引用发送。没有发现尚阻塞这个小阶段的 Required。真实入口是固定文档proof下的h1 Range/Capture手势替身，非物理右键菜单验收；未完成的 A/B引用分发、新标签自动共享、目录/预算其它边界和最终固定版本三遍综合，均不因本记录提前通过。
