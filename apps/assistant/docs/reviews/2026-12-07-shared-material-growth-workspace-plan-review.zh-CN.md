# 新增共享资料与私有工作页：机制及窄方案审查

结论：可以先建立真正 Native 反例，单独验证“保留原共享文档、仅新增共享页，不应结束仍有效的 ViewOwner 私有工作页任务”。这一控制权分离已有实际代码基础，不需要新权限框架；但**它只可能保护私有 CU 连续性，不能据此宣称运行中自动共享的读取链也稳定**。本阶段不改变 grant/source revision 语义，旧读取仍按现有版本失效。

本次只读实际 broker/runner、Registry、Node 读取校验、Creation 与 ADR；未改产品、构建或运行 Native。free-b-18 的真实报告由根代理记录，本审查没有读取该报告或把其结果作为本阶段资格。

## 已核实的真实调用链

1. `PrepareActionRunner:819` 将 `context.actions` 指向按实际 window 存放的 `actions_[window].runner`；Workspace action 在 `3833` 将同一 runner 存入 binding.workspace_actions。并非共享资料自己的独立操作器。
2. `context/pins:5237-5257` 对同 session 且非已确认 navigation_grant 的变化直接 `context.actions->End()`。End 最终清除 runner request（actions.cc:2951-2960），而 `WorkspaceActorCurrent:3356-3364` 必须满足同物理 runner、Owns(session,RID)、活 ViewOwner 和真实控制目标，故添加不相关资料也会失去控制任务的连续性。
3. ViewOwner 的 `RequestOwnerCurrent:2230-2242` 依赖实际 Surface/窗口/SID/stamp，不依赖该会话的 read grant revision；`WorkspaceControlTargetCurrent:3565-3574` 对 Native 自建私有页依赖 OwnedWorkspacePage，对借用用户页则还依赖本 RID 的 association token。这是已有的权限分工，不能把所有关联页一律视作私有页。
4. 私有页严格要求同 Profile/Window、workspace_owner/binding=session、assistant-task 非用户创建、source_kind=browser-workspace（3542-3549）。一般 shared 页没有这些输入授权，添加资料不能令它可被 Act。

## 可实施的第一窄合同

先只对原生已验证的纯增量与现有私有 ViewOwner 作例外，其它路径不变：

- 原 pins 保留，所有旧 document 身份完全相同，确实新增至少一个真实标签；不能按 URL、标题、数量或“旧文档仍在列表”粗略判断。旧 unreadable pin 新出现文档也不是单纯新增标签，不能借此绕过原 document handoff。
- 必须是实际当前的 ViewOwner，binding/RID 与现物理 runner 精确对应、Owns 仍成立、控制目标是严格 OwnedWorkspacePage；不能只搜到同 SID 的某个 View lease 就保住另一个请求。SourceBound、LinkedAction、borrowed/adopted 用户页先维持原严格路径，不泛化。
- 不制造/转移 action permission，不扩大目标集合，不恢复用户已接管/暂停/停止的任务；旧 epoch、关闭 Surface、跨窗或失效目标仍由现门禁拒绝。保留已有 takeover/control/ACK 语义，不为共享新增顺手恢复控制。
- 非纯增量和尚未有资格的场景保持原行为；读取撤销与旧文档不可继续使用必须有负例。即使 ViewOwner 仍存在，也不等于旧输入文档、旧 read proof 重新有效。是否结束整个私有任务与是否撤销一个只读文档，是两种事实；本次不扩大处理所有撤销策略。

若第一例只覆盖已有原 grant，不要凭空把首次无 grant、恢复 hint 与真实授权同步都算作已通过。它们可在后续确实需要时补资格，不引入通用任务恢复层。

## 反例与正负断言资格

当前新增的 `AddingUnrelatedSharedPageDoesNotStopPrivateWorkspaceActor:2055` 有合格源码结构：先实际 pin 原页，View bind/control/open 私有 HTML/observe，断言 runner Owns；再 pin 增量后先 ASSERT Owns，再观察。这样不会被已有“停止后重新 observe 可替换 runner”的恢复分支找补成假绿。extra 新资料 Act 要求 scope-mismatch，原 Owns 仍在，能防止保任务顺手变成新 CU 权限。

首轮 red 应准确发生在增量后可执行性失效，而不是 HTML 加载、句柄或测试未匹配；End 为异步清理，不能假设 Owns 立刻为 false。修复后同一实际 RID/runner/私有目标可继续，不能换新 RID/runner 伪装延续。保留 SourceBound 同 session 纯增量仍按旧合同结束的对照，以及撤销/换 document 后旧读取或旧目标证明被拒的负例。普通手工共享与创建自动共享尚未接通，此 Native 例不冒充完整侧栏自动化。

## 读取链仍有明确限制，不能用 CU 正例代替

- Registry.changed:124-128 对同会话任意共享变更递增 sourceRevision，并取消在途 capture。
- Native pins 每次新 scope 递增整 grant.revision；linked/reference 在途 read 在 5319-5321 因 revision 变化被结束，后续 reference-read 也要求原 grant revision。
- Node checkLinkedScope:2948 与 captureLinkedRead:2960 仍比较整会话 sourceRevision；因此即使新增页不改旧文档，原只读 proof 仍不能继续使用。单独跳过 Actor End 不会改变这个结果。

本阶段不改这些 revision 合同，可以先保住私有 CU，但应以真实“读取与 CU 交错”补验 Host 的行为：一次旧读失败是否只成为工具错误、能否重新观察再继续，还是间接结束整个 lease。没有这份证据，不把 Native Actor 例通过写成“自动共享不会干扰当前轮次”。如需让旧读取也不受纯新增影响，应另定冻结输入/延后更新等规则并窄审，不能为过测放宽现有 revision 断言。

## 创建快照的一次性消费：拖窗与重启必须先定边界

实际 Creation.conversation_snapshot 目前只保存 optional SID；Capture:191-193 虽查询真实 BWI，结果没有创建窗口/消费事实。CopyForDiscard:334 保留整 Creation；Restore/History:150-180/235-239 仅恢复 binding 并重置创建事实，不能由此复活新页意图。

- **拖窗不是再次创建。** W1 创建且冻结 A 的 B，移到 W2 时不能当作 W2 新用户页，也不能改投 W2 当前 Y；ADR:54 要求旧窗口授权退休，不能核实时未共享。SID 一致也不能代替原实际窗口身份。W1→W2→W1 的 ABA 还需要“原意图已失效/消费”的事实，不能只看最终窗口又相同。
- **Host 重启不能重放不可变快照。** 成功、明确跳过或用户撤销过的自动意图，不能因 JS map/new Service 清空又执行。最小 once 事实应依附已有 Native TabData 创建意图，结合实际 origin window/身份校验；不是另建 currentSID 主库。metadata 提交与该意图变为 spent 必须在外部回调前同步发布，避免已补共享但 Host 丢 ACK 后重放。
- **取消也要能封住尚未消费的意图。** 用户明确不共享 A/B，即使当时还未共享，也不能让排队中的旧创建回执稍后重新加入；不能只依赖一次 Native SetShared(false) 的 no-op、或会在 Host 重启后丢失的 sharingVersion。Native 应能据同一真实 tab/创建意图识别这次否定。具体写入口须在实施前窄审，不能把普通读权核验误当用户新许可/新撤销。
- **分别界定重启。** Node/官方 Host 重启、Native Broker 重建、整个浏览器 restore 不是同一事件。仅有旧 SID、未知 origin 或丢失消费事实时不自动补权；可保留历史/关联 hint，交用户明确加入。KnownEmpty/Unknown 快照不借晚期 A 补成新用户授权。
- **discard 与 duplicate 不混淆。** 同 Native tab 的 discard 替换应保留已消费/待处理事实，避免重放；真正用户 duplicate 是新创建身份，按新窗口快照生成新意图。关闭后历史重开/restore 不复制旧意图。

允许继续这一小步的 Native red 资格；自动共享写入口及 once 消费仍需依据反例后的窄方案再审，不在这里先实现或要求模型固定流程。

## 纯增量 Native 实现复审（green 构建进行时）

已直接阅读最终 pins:5258-5276 的新增条件、三个 Native 用例源码与 `sharing-addition-native-two-case-red.log`，未改 Native、构建或运行测试。源码窄审通过，暂未把进行中的 `203040655Z` 算为 green。

- **资格按实际停止时点修正。** 初次增量后 Owns 暂时仍真，随后观察 control-changed，是 End 已进入异步停止；不能把它描述成 Owns 先 false。加强后的 baseline CanKeepObservedTab=true，增量后准确 false，Native red 命中该断言；SourceBound/no-ViewOwner 对照独立通过。CanKeepObservedTab 包括 !stopping 等现有执行门禁，更准确地证明开始停止。
- **纯增量谓词够窄。** 必须已有 grant、旧 pins 是新 pins 严格子集；对每个旧 pin，document 是否存在相同，有文档则 SameDocument 相同。旧 unreadable pin 获得新文档不冒充新增页，旧文档变化/移除也不走例外。不是只比数量或 URL。
- **owner 资格没有放宽。** 同 SID、同 context.actions 指针后仍要求 WorkspaceActorCurrent：实际注册对象、当前 Surface/epoch/SID、物理 runner、exact RID 的 Owns 等均由既有函数核对；最后严格 OwnedWorkspacePage。失效或不同 RID 的 View lease 不能替旧 SourceBound 任务通过。已有 Owned/Associated 区分仍在，不把借用用户页自动纳入私有例外。
- **只省略 End，没有复活操作。** End 异步时 Owns 也可能暂真，因此新条件本身不等于 runner 尚可执行；但该分支没有 Begin、没有清空 stopping/暂停/用户停止状态、没有新输入授权或扩大可控目标。跳过重复 End 不会让已停止中的命令重新开始。正常 stop/takeover/旧 epoch 回归仍应保留，不宣称增加了暂停恢复能力。
- **校验与负例保持。** grant.revision 更新、读取校验与 SourceBound navigation handoff 均未改。正例末尾移除 extra 后要求 idle 且 Owns=false；另一例先真实导航旧来源，再连同新增页更新文档，要求原私有控制仍按既有边界停止。新增只读 extra 的操作拒绝为 HandleWorkspace 对未关联 target 的实际 stale-document；从误写 scope-mismatch 修正为这一精确错误，不是放宽成任选错误。

准备中的 borrowed 用户页负例应定向确认严格 Owned 条件：先证明现有 association/token 的 ViewOwner确实可操作该用户页，再纯新增共享页，原行为仍结束；不能只传一个未获控制的 borrowed target 就算边界通过。该用例与 pending green 分开记录；后续不因此拓展读取版本或整个自动共享实现。

## 最终源码、四项用例与实际 Owned 变异复核

只读终审通过，未发现该 Native 窄修的新 Required。已现场实算 canonical broker SHA 为 `7425C6EDF94FCF0006CF2D0D7739104A84E6E9CC1039AB2360799C37BCA0094C`，与 `sharing-addition-mutation.json` 的 before/after 一致；新增条件仍为正向 OwnedWorkspacePage，没有把临时 mutant 当最终源码。

已读四项定向 green 日志的实际 4/4，以及反转 Owned 为 !Owned 的真实编译/运行日志：私有正例准确出现 CanKeepObservedTab=false（预期 true），借用页反例准确出现 true（预期 false），两项均红。不是只看 mutation 脚本写了什么，也不是因未匹配测试、编译失败或 teardown 噪声判定变异被杀。

借用页测试确有资格：BindCurrent→control→adopt_current 成功，assert workspace_owner 为空但 source_session/token 有效，真实 observe 后 Owns/CanKeep 均真，再增长资料要求进入停止及最终 idle。四例还包括私有增长持续执行、原资料撤销结束、SourceBound/no-ViewOwner 增量仍结束、旧文档导航更新且新增不获纯增长例外。不得把“borrowed 拒绝”误写成“borrowed 本来不可操作”。

mutation receipt `203947546Z` 是故意错误的编译产物，不得用于真实任务。JSON 仍明确 compiledMutationRequiresRestore=true；源码已恢复不等于二进制已恢复。本次读取时标准恢复构建仍在进行，等待恢复 receipt 与以下实跑后才可限定该 Native 小阶段完成。

### 恢复后大回归所需的既有真实边界

- `AssistantWorkspaceBrowserTest.*`：四个增量正负例、实际 hidden input 与 end ACK、同窗普通 tab churn、私有与外来页/未经确认提交隔离、接管与 Done 后新观察、用户导航与旧输入退休、Stop 封死及在途读取消、源页关闭/恢复、预览/原生链接精确目标。
- 不漏派生 fixture：`AssistantWorkspaceUiLifecycleBrowserTest.*` 的排队 Start/Move/Click 不复活；`AssistantWorkspaceSynchronousPauseBrowserTest.*` 的模型 pause 与用户终止区别；`AssistantWorkspaceDownloadBrowserTest.*` 的 owner/human-control/结束后的下载事实。只跑主 Workspace 类会漏掉这些生命周期边界。
- 原 Conversation 全组：当前 View/Surface epoch、多 Surface busy/exact end、只读 reference 的 scope/doc/revoke、历史旧 proof 不复活、seed 的纯种子/空源/迟到与原资料保留、创建快照/恢复不扩权。保留原 SourceBound navigation/grant handoff 的现有资格，不改其断言来配合本例外。

这些是既有套件的必要覆盖，不要求扩成新功能或再次比较模型。即使恢复后全部通过，仍只证明“严格私有 CU 在纯资料增长时不被错误停止”；普通新页自动共享、Native once 消费、整轮 read scope/sourceRevision 失效及真实侧栏混合读/CU仍未因此完成。

## 标准恢复后的最终原生回归核验

已直接核对 `assistant-dev-20261206T205718091Z/receipt.json` 为 built；最终 canonical broker SHA 仍为 `7425C6EDF94FCF0006CF2D0D7739104A84E6E9CC1039AB2360799C37BCA0094C`。本次没有启动原生测试或构建，复核的是已有实际日志、汇总及当前源码。

`sharing-addition-final-summary.json` 的实际 per_iteration_data 为 78 个 case、78 个 SUCCESS、总 78 次执行、0 重试；`sharing-addition-final-native.log` 末尾为 SUCCESS / 139 秒。保留前次 77 SUCCESS + 1 CRASH 的原记录，不以重跑后的绿覆盖其原因。

该 CRASH 的测试合同修补合格：`DifferentConversationsDoNotAdoptEachOthersGroup:1831` 先验证活 `first-group-turn` ViewOwner 时切 SID 返回精确 busy，原 view state 完全不变；随后用原 owner/token 请求 navigation-end 并检查 ended，再选择另一 SID、建立新绑定、打开新工作页。原两个会话分组必须不同、用户活动页不被抢走的断言仍在。新增 stamp/token/navigation 对象断言防止失败后解引用空值。没有改产品 busy、跳过用例或放宽到任意错误。

因此可限定此 Native 窄修阶段通过：严格私有活动 Actor 在保持全部旧材料文档不变的纯增量中不被误 End；已审的 SourceBound、借用页、撤销及旧文档变化仍严格失效。上述读取 revision/sourceRevision 限制、自动新页共享、once 消费不在本次完成范围。

### 真实侧栏资格仍单列

直接读取 free-b-19/report.json：三个不同领域实际 Flash low 请求均 completed，末尾编辑器 error=false；增长覆盖三项全部 preserved=false / notCovered。日志为自然 exit 0、runtimeUnchanged=true、credentialMatches=0。这些证明三轮正式请求完成，不证明活动私有 Actor 中途增长已通过。

旧通用 handoff 的 matchedPage(true) 先要求非 observe 输入 applied；这不是“已存在私有 Actor 的资料增长”的必要资格。允许仅在新的增长专用分支先用 matchedPage(false) 找本 RID 实际 open/navigate/read 的目标，之后仍必须现场取得同目标、同 RID 的真实 actor.present、actorControlled、!completed、formal running，并在实际用户分享前后比较同 actor.id/epoch/target/document。只 open/read 而无 Actor 仍记 notCovered。调整的是场景触发前置，不得删除产品持续可执行性断言或让测试驱动代替模型创建 Actor。

### free-b-20 的未覆盖来自观察入口，不等于模型未 CU

已直接核对实际 official-client-events：第一轮四次 browser_workspace_action 分别为三 observe、一 click，目标为后台 tab-2；不能将 notCovered 解释为“模型只读网页、根本没有 CU”。实际 Native controller.workspace-control 只从 browser()->GetActiveTabInterface 获取控制状态，而该次增长 fork 故意不 show，用户活动页仍是原页，所以从前台查到 actor.present=false 不能否定后台有 Actor。原 free-b-20 的三项仍保留 notCovered，不凭日志追认增长成功。

允许下一变体沿现有预览入口模拟用户主动看 B：先保存并断言首次用户 show 前仍在原用户页，随后 Native preview show 到原 B，取得真实 Actor；用户新建 C 并从侧栏共享；再按实际当前 list/stamp 对同 B 预览 show，查询原 RID / actor.id / epoch 的持续执行状态。HandleWorkspacePreview 的 show 只核验原 view/真实关联文档并 ActivateTabAt，没有 Begin 或恢复 Actor，因此这一用户查看本身不会伪造 Actor 持续性。

必须分别归因：首次 show 前若已被模型拉走，或 C 共享后、用户显式 show 回 B 前已被模型拉走，应保存整窗和日志并报告，不能让测试动作掩盖助手抢前台。fresh list 只能找原同 target B，不能换页/换 RID/换 Actor；无实际 Actor、正常轮次已结束或原目标不再可核实仍记未覆盖。记录为产品 Native 预览入口的用户动作替身，不冒称实际物理鼠标已点击预览卡。
