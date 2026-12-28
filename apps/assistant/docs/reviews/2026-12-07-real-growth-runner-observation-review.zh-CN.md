# 真实共享增长测试：Actor 观察资格核查

结论：free-b-21 的 notCovered 仍不能证明 Aegis 未执行 CU；当前测试把 Chromium 的按标签映射当作 Aegis 私有 runner 的存在资格，观察入口不适配。应补一个测试专用的只读 runner snapshot，不能改产品、强制模型执行工具或把资格放宽为 phase=assistant。原始 free-b-19/20/21 结果仍保留未覆盖，不追认通过。

本次只读检查实际源码、free-b-21 report/controls 和已有官方事件，未新增模型调用、未启动 Native 或更改产品/测试/构建。

## 各事实分别由谁负责

- `ScenarioActorState`（assistant_scenario_user_input_browsertest.inc:100）只调用 ActorKeyedService::GetTaskFromTab。后者 actor_keyed_service.cc:895 遍历 active_tasks_，仅返回 HasTab 匹配的任务。其 present=false 是“按标签未找到关联”，不是“物理 runner 没有任务”。
- Aegis `AssistantPageActions` 自己持有 service_ / task_、SID/RID、目标 document 和实际停止/执行状态。CanKeepObservedTab（assistant_page_actions.cc:311）检查实际 request、!stopping、!busy、!navigation、!pending_submission、原 document/target、service_->GetTask(*task_) 为 ActiveTask，不要求 GetTaskFromTab。ActiveTask:63 还明确检查任务非用户控制且在 Created/Acting/Reflecting。
- WorkspaceActorCurrent（assistant_browser_broker.cc:3356）核对当前 ViewOwner、实际注册请求、同窗口同物理 runner、Owns、非用户停止及控制目标，不查询 GetTaskFromTab。Owns:304 只证明当前 SID/RID 对应，因此必须和实际任务/文档/停止状态一起用，不能单独作为可执行证据。
- Aegis TakeAegisWorkspaceControl（actor_ui_tab_controller.cc:115）通过已有 workspace control 的 change 委托进入 Broker；SetActorTaskPaused/Resume:275/290 优先 Aegis 分支，只有无 Aegis control 才退到 GetTaskFromTab 的普通 Actor 路径。Broker ChangeWorkspaceControl:3264 继续核实实际 lease/epoch/selected target，再用 runner Owns / PauseWorkspace / ResumeWorkspace，不依赖按标签映射。
- UI phase/epoch 属于逻辑控制投影。UpdateWorkspaceControl:3215 可以为当前合法工作目标呈现它，不能据此单独认定物理 Actor 已观察、仍可执行或 renderer 输入已经停止。

RequestTabObservation 以具体 task_id 请求页面观察，且 Aegis CreateTask 使用 preserve_page_visibility；它没有将 GetTaskFromTab 作为观察/保持任务的必要资格。现 Native 用例还显式记录 after_fill 的 tab mapping 可以为 lazy（assistant_page_actions_browsertest.cc:18477）。这些源码事实足以否定当前测试的必要条件，但不能凭它们追认某个真实增长瞬间已成功。

## 已有真实记录的限定

free-b-21 controls 确实读到 private tab-2 / tab-3，phase=assistant 且有 epoch，但 tab-mapping actor.present=false；两轮正式请求 completed / exit 0，增长仍 notCovered。free-b-20 第一轮官方事件确有三次 observe 和一次 click，不能归因为“模型没 CU”。本次没有读取到 runner 具体 task_id / CanKeep 的旧实时快照，因此不能事后把增长通过补出来。

## 最小只读观察方案

现文件的 `AssistantReloadTestAccess` 已同时是 Runtime、Broker 和 PageActions 的 friend；Runner(runtime,browser):205 按真实 browser window-ID 读现物理 runner，Request:212 已读取现 SID/RID。无需增加产品接口、friend、任意目标查询或新的状态存储。

仅在现 test-only controller.workspace-control 的 state ACK 中追加 `runner` 诊断字段；仍使用该驱动已固定的真实窗口，不接收 URL、JS、任意目标或写入指令：

- 从已有 physical entry 复制 generation；核对它的实际 weak window 与驱动窗口相同。不调用 PrepareActionRunner、Begin、Observe、Resume 或任何可能创建/续命的入口。
- 从现 runner 复制 SID/RID、真实 target tab/document 身份、Owns、CanKeepObservedTab、idle / stopping / busy / navigation / pending submission、UserStopRequested / ControlPauseRequested。没有对象就返回不满足，不创建替身。
- **实际任务必须从 runner.service_->GetTask(*runner.task_) 取得**，复制 id/state/IsUnderActorControl/IsCompleted；保留原 GetTaskFromTab 的 `actor` 字段为独立诊断，不能静默把“标签映射”和“runner 任务”混成一个 present。
- 只返回值快照，不返回指针或可操作 capability；不设置任何任务/许可/会话状态。沿已有受限文件命令、serial/额度/真实 Profile-window 检查即可，不新增 Native 产品 RPC。

本质上是把 Native 正例原本直接读的 Owns/CanKeep 和真实 task 身份输出到隔离测试记录。它不会扩输入授权，也不是为让模型成功而增加能力。

## 资格应如何保持严格

1. baseline 必须是同一正式 running RID、同窗口物理 generation、相同 SID/实际私有目标 document、实际 task 存在且非 completed/用户控制，并证明 settled CanKeepObservedTab=true；配合原 Native UI epoch 和严格私有 creation/owner 事实，不能只凭蓝框。
2. 真实用户新页及 UI checkbox 共享后，必须比较同 generation / RID / task.id / target/document，Owns 保持、没有停止/用户暂停。要证明与原 Native 纯增长例相同的“已观察稳定任务持续可执行”，需再次看到同一任务的 CanKeepObservedTab=true，不能把 Owns 暂时为真当作 End 尚未完成的假绿。
3. CanKeep 在真实 busy 或导航时也会为假，并不只代表停止。记录这些字段后，只能在原有限时间、同身份、正式轮次仍 running 内被动等待同任务 settled；不得由测试发 observe/Begin 或换 RID 来恢复。模型正常转移目标/换文档/完成后原同任务场景失去资格，保留未覆盖/单独分析，不能无解释算产品失败或改成 phase-only 通过。
4. 首次预览前及用户 C 共享后仍检查实际 active 页归因，保留此前对模型抢前台的断言。获得物理 runner 快照以后可以在 C 活动时读固定窗口的实际 runner，不必为了读取状态主动切回 B；若仍测试用户点预览，其动作与模型前台变化分别记录。
5. 先用实际 Native Begin→真实 renderer observe 证明：GetTaskFromTab 可为空而 snapshot 的具体 task/Owns/CanKeep 均为真；实际 End 后快照不得继续合格，换 RID 或目标必须反映真实变化。只读 helper 本身先有正负资格，再决定是否需要再做一次限定真实补验；本轮不继续刷模型碰运气。

`ScenarioClickTakeover` 目前也以 GetTaskFromTab 作前置，这是同类测试资格线索，不代表产品接管依赖它。此次只建议只读观察，不顺手改输入驱动或放宽接管授权；需要修改该手势资格时另核真实 overlay/Native 委托的正负例。

## 测试观察口与生成 harness 实现复审

已直接读取 `AssistantReloadTestAccess.WorkspaceRunnerState` 两个 overload、controller ACK 追加字段、新 Native 正负例和生成后的 physicalRunnerReady / samePhysicalTask，未运行 Native 或修改测试。当前 canonical broker SHA 仍为正式 `B7DC0D78D0CCB5E76EDA6A50702A9CC3679186325BCB75B6AB3F750F02CFB9C5`。

实现只查已有实际 window-ID 对应 actions_，读取现 runner 和 service_->GetTask(*task_)，返回值快照；原按标签 `actor` 字段单独保留。没有新增产品 RPC、friend、输入指令、Prepare/Begin/Observe/Resume、当前 SID 状态或 cache。当前实际调用者都是既有隔离驱动的真实固定窗口；未发现新增产品权限或生命周期副作用。

新增 `ReadOnlyRunnerObservationTracksExactTaskAndRetirement` 从空状态开始，经过实际 Native permission / Begin / renderer observe，核对真任务及 document / SID / RID / Owns / CanKeep；连续 query 全值不变，再 exact End 后要求 Owns、CanKeep、task present 均为 false。GetTaskFromTab 仅记录 present/lazy，不强行设定 Chromium 内部懒映射。这是比直接给 snapshot 填常量更有意义的正负资格，待标准实际回执后才计通过。

physicalRunnerReady 继续核实际目标、UI phase/epoch、同 SID/RID/generation、target/doc、CanKeep、非 stopping/user-stop/pause、具体 task 的 actor-control/非 completed；samePhysicalTask 比较实际 generation / SID / RID / task.id。它没有退化为 phase-only。busy 只在原时间内被动等待原任务 settled；测试不会发 observe 或替换任务恢复。

一个小的断言收紧建议：samePhysicalTask 自身没有比较 document，现 beforeReturn 仅核 documentId。最终成功前再直接比较 after runner.document 与 actorDocumentBefore 的 profile/window/tab/documentId/url 五字段；不要把当前产品“同 task 通常不换文档”的实现当作隐含测试断言。若模型正常导航/换目标导致资格丢失，记录该事实，不能测试补造同任务。

### 验证量与变异边界

这是测试专用观察口，产品行为和二进制内容若九项 SHA 比较均不变，无需因此重复跑原 82 项产品回归。标准构建、新 Native 实际正负资格、受影响真实变体足够；不能把新 observer case 的通过追认到旧19/20/21轮。

code-review-and-quality 技能的测试审查要求实际反转一个新增条件证明测试能抓回归，不能完全用阅读替代。最轻方式可对纯 JS physicalRunnerReady / samePhysicalTask 建受控正负资格，再反转条件实跑并精确恢复；明确这只证明 harness predicate 资格，不冒充产品验收，也无需为它重编 Native 产品或跑82。如果需要证明 Native snapshot 字段反转被新 Native 用例捕获，可仅对 test-only observer 定向变异/恢复测试对象，产品内容仍不动。

## 观察口资格与 free-b-22 限定终审

只读终审通过。已直接核定向 Native summary 两项各一次 SUCCESS（只读实际任务观察/退休、既有下载中保留任务），实际日志 2/2；JS predicate 的 29 项资格和 requestId 条件反转确实执行。脚本从生成 harness 提取实际函数后在 VM 中加载变异，不改产品文件；正式脚本 SHA `1624DCDBC74735D040C64F5DFAC91E08B3FF883C6608B84E2616F7C049F72EA6` 与 proof 相同。此证据仅证明观察和判定，不替代真实产品。

标准 test-only receipt `221010514Z` 为 built。独立比较该 receipt 与正式产品 `213718557Z` 的九项 product artifact SHA，全部相同，并现场重算九项实际文件全部匹配；Native 测试 exe 现场 SHA `B85AD57A3C8D7914FAA41FECB5ADFB56F61C6011866D7B5B2A559F99266A49EC` 精确匹配新 receipt。未仅采信 products.json 的 same=true，且没有为观察口改产品行为。

free-b-22 两轮真实 Flash low 正式终态 completed，process exit 0、runtimeUnchanged=true、凭据扫描为空、测试凭据已移除、Client cleanup errors=[]。第一轮仍未覆盖增长；第二轮取得了完整资格，不能把“两轮完成”写成“两轮增长通过”。

已直接查看整窗32/35/37/68及其记录：用户新建 Coffee 并留在 C，打开真实侧栏共享列表并勾选 Coffee；提交后仍在 C，直到显式 Native 预览入口用户动作替身才回 httpbin 私有页 B。增长前后正式 RID `ddd9ba01-f112-4b2f-86d3-3c6e6825966f`、SID、physical generation `3f65e340-eda5-40c1-a607-24041ec7f247`、task 1、control epoch 以及五项 document 身份完全相同，均 CanKeep=true / Owns=true / 非停止或用户控制，正式请求仍 running。原 Tea 资料的完整 document 保留，新增 Coffee 有自己的真实 document；没有替换任务、测试发 observe 恢复或把模型抢前台归为用户动作。

因此可限定“真实用户新增并共享一个资料页不会错误结束既有严格私有、已观察且稳定的 CU 任务”这一补验完成。旧19/20/21仍未覆盖；不签所有并发形态、自动新页共享、quote 或整个表单需求完成。

### 同轮表单仅部分完成，另列已确认缺口

报告明确 businessAcceptance=false，整窗68也只见姓名与 Large，电话、邮箱、备注为空，芝士/蘑菇与时间未完成。助手最终如实列出未完成项；completed 是轮次正常结束，不是用户需求全部达成。

这是有证据的工具能力/反馈缺口，不是电话/邮箱/备注选错 node：seq91 fresh observe 给出电话 node3/type9、邮箱4/type3、备注5/type15；seq95 用新 ref 与电话3，seq96精确 invalid-target。seq136 再次 fresh ref 后140/145/150分别选对应3/4/5，均 invalid-target；seq156 fresh 后160选备注5仍同错。

实际调用链中，Broker WorkspaceAction 对 operation==fill 固定传 background_value_control=true（assistant_browser_broker.cc:3887）；PageActions 虽一般 fill 类型列表含电话/邮箱/textarea，随后 :1669-1675 的后台值控制只准 INPUT_TEXT / INPUT_SEARCH，其余固定 invalid-target。即使用户此时显式查看 B，也不会切换该策略。因此不能归因网站反爬、无效观测或模型幻觉；这一路当前不支持那些字段，却把能力限制反馈成无效目标，促成了无效重新观察。

seq85 首次沿用已消耗 ref 被 observation-required 是另一条正常旧观察拒绝，不与后续 fresh invalid-target 混算。配料/时间本轮没有对应实际写入尝试，不能只凭未完成就认定它们也是同一工具缺陷。用户“先别提交”已遵守。此处只记录、不实现，不为本轮增长收口顺手扩大填表能力。
