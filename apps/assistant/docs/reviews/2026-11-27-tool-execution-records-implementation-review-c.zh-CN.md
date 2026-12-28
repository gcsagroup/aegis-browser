# 平层执行过程 UI：第二独立实现审查 C

结论：正式事件归属、live 证据、可见版本覆盖、平层折叠以及复制/导出接线符合本阶段最小职责边界。本轮发现并交主任务复核的两处 Native 结果分类 P2，现已窄修并再次核源码：勾选只按自身 Host 派生回执分类，开页缺有效新 ID 不再回退成功。修前两项 0/2、修后定向 88/88 均有原日志保留；当前已审源码未发现未结清阻断。

本审查只读产品源码及已结束产物，没有运行测试、构建、服务、浏览器或模型。根据主任务后续明确授权，仅在本人负责的 execution-records.test.ts 追加了两项回归，原 16 项未改；执行由主任务负责。

## 范围与版本

对照 [实施计划](2026-11-27-tool-execution-records-plan.zh-CN.md)，逐个阅读 execution-records.ts、execution-process.ts，以及 transcript、transcript-order、app、app.css、turn-evidence、task-progress 的实际改动；后六份与 [.artifacts/execution-process-20261127/source-before](../../../../.artifacts/execution-process-20261127/source-before) 比较。另沿 action-tools、既有结果解析器、answerVersions、conversation-export 及 session/connection 订阅追链，不以计划或另一位审查者报告替代源码。

最终复核时的源身份（其余七份与发现问题时一致；execution-records.ts 的修前哈希为 9b391dec94efd3a240ad5abb5bb3a297bbf9d5e2772e889e2634c54bd818f7be）：

| 文件（apps/assistant/src/client 下） | SHA-256 |
|---|---|
| execution-records.ts | de042db9ade5da845df870baf3240dd05f5f705ea204aa23ae59743219c4a106 |
| execution-process.ts | 089ebc179f5e242d6b098fedfca164552a0945a537a685c7bc7c819606c41036 |
| transcript.ts | d1e847f0d5bfd02b601b2147d8b89192dce5986a3ea728855aace8efad3ccda5 |
| transcript-order.ts | f401f22c4ba7ec6be25ed723b5ef1dfb6ac593cfa76ab5977a6ea11318a37b75 |
| app.ts | 866b38fd54aa76f664a2cc7ca686b70208c765a3c797d0e0e4afe578689ede8b |
| app.css | 5ab6bb31174786f0f3d631d197532a10897e0dbacbb33de27c6c88a31a6631a7 |
| turn-evidence.ts | 71df167689a6c2d16caab82576f2a4c6b7dff3769089c39ac8897233ac56669c |
| task-progress.ts | 5d7913a962200101b895653943656edbfcddffe9c8792081a9d56db0332fd808 |

这些是本报告最终源码复核身份，不是发布或真实模型业务验收身份。本人新测试文件 SHA-256 为 58c520770e0acfff21ba4a8cc5761420d8eec5a05857de4328b37308691afd67。

## 已确认并修复的问题

### P2 C1：Host 已验证勾选状态没有进入正确结果类

修前位置：execution-records.ts 原 92 行的通用 inputStopped 要求及后续仅识别 applied/observed 的路径；当前窄修见 [92–103 行入口](../../src/client/execution-records.ts:92)。

实际所有者是 [action-tools.ts:720](../../src/host/action-tools.ts:720) 和 [730](../../src/host/action-tools.ts:730)：browser_set_checked 先重新观察，目标原本已符合时输出 verified/action:none；否则最多点击一次，再观察，输出 verified、state-mismatch 或 verification-unavailable。Host 派生 facts 带 sourceId、documentId、node_id、desired_checked、before_checked、after_checked、action，正常结果不带原始 Native inputStopped。

因此修前代码把已验证成功、已知状态不符和真正无法验证全部显示为 unknown。不是请求失败，也不是应放宽所有 Native 成功条件，而是将 Host 派生结果错当原始 Native 回执来读取。

最小可维护位置是此 tool 的现有结果分支：严格匹配 source/node/desired 及布尔状态/action，verified 要求 after 与 desired 一致，state-mismatch 要求相反，verification-unavailable 留 unknown。无操作的 verified 不能宣称发生了点击；不得让任意工具的“verified”正文变成证明。依据是产品既有实际 Host 语义及 action-checked-host 的正式结果断言，无需新增协议、重新观察或补执行。

主任务执行的 [domain-red-tests-v2.log](../../../../.artifacts/execution-process-20261127/domain-red-tests-v2.log) 已确认：前两项应 succeeded、第三项应 failed，修前九个参数全为 unknown。错身份、错 desired、状态与 after 矛盾的反例也保留。

修复复核：仅 browser_set_checked 的三种 Host 状态进入专用分支，精确核 source/node/desired、非空 documentId、before 布尔值、action 及 before/action 一致性；verified 的 after 必须等于 desired，mismatch 必须 clicked-once 且 after 为不符的布尔值，其余 unknown。派生回执不要求不存在的 inputStopped，也不会让原始 applied 冒充勾选验证。成功文字为“勾选状态已核对”，未发明点击。

### P2 C2：开页分支缺少完整退出，通用 applied 回退会伪造创建成功

修前位置：execution-records.ts 原 96 行条件分支与 103–106 行回退；当前独立返回见 [108 行](../../src/client/execution-records.ts:108)。

有效的开页判断必须有非空、区别于发起 source 的 createdTabId。修前条件不满足时继续下落：缺字段或空串最终使用 descriptor.done（“新标签页已创建”）；同 source 的非空 ID 又被通用 createdTabId 分支接受。这三个情况均没有新标签身份，却都给 succeeded。

最小方案是 browser_open_tab 独立返回：现有 source/inputStopped/status 验证后，仅有效不同 ID 才可说“已创建”；其他形状 unknown，不掉入 generic applied。仍不能据此说目的页面已加载或打开成功，不增加回读或执行。

同一修前红日志确认缺失、空串、与 source 相同三项实际均 succeeded，预期均 unknown。已有独立正例仍保留有效新 ID 的创建结果。

修复复核：browser_open_tab 现在无条件结束于自己的返回分支，applied、非空且不同 source 的 createdTabId 缺一即 unknown，不再流入 generic applied。原 Native source/inputStopped 围栏及 isError 优先仍保留，导航缺目的回读仍 unknown。

## 其他机制的核查

1. **运行事实由官方 Host/Client 提供。** 新投影只读 call/result、approval 和 turn/end；按 turn/step/callId 配对，模型 delta、无调用头的结果不补造操作，结果不启动重试。正式结束冻结该 turn；completed 缺结果为 unknown，非正常结束的只读调用 stopped、副作用 unknown。这一精度是主任务明确收紧后的合同，不能以缺结果推断已取消或未执行。

2. **live 证据没有来自静态日志。** projectExecutionRecords 默认为历史；仅 liveTurn 与最后正式 activeTurn 同时匹配才保留 running/approval。app:1275 的依据是当前 binding.session.running 且 connected；静态导出、重答目标查找不传 live。app:1768–1769 的 event/state 订阅以及 2097 的连接订阅都会 scheduleTranscript，因而 running 或连接改变时会重新投影，不只在新 token 到达时更新。没有新运行标志或控制队列。

3. **审批关联不猜 step。** asked 没有 turn/step 时，仅当前 activeTurn 内同 callId+toolName 唯一未结调用可绑定；歧义交给原审批控件。decided 按正式 id，不靠模型文字；旧 turn 结束或结果已经结清后不能复活。新面板没有批准/拒绝执行按钮，原权限所有者不变。折叠标题在真正 active 的 approval 记录存在时优先提示等待确认。

4. **插话与版本不重复动作。** orderTranscriptRows:81 先清 operations，再在 90–92 按实际 step 归属分配，包括没有回答正文的早期 step。聚合来源/通知仍只挂 tail。重答新 turn 不复制旧 operations，answerVersions 仍选择实际版本；不是把旧操作当成新答案重新执行。

5. **来源短提示只在可见覆盖完整时去重。** app:1290–1296 先完成 answerVersions，再从所选、非 waiting 的实际渲染行汇总 failed/unknown keys；这是跨插话段的可见集合，不取所有历史版本。turn-evidence:65–67 要求每个非取消失败 key 都覆盖，才隐藏外部短提示。只覆盖部分、重答继承旧 evidence 却没有对应可见过程时，提示仍在。原 evidence、dialog 来源和错误事实没有删除；不是“某个查询成功就清掉其他查询失败”。

6. **UI 只拥有可见性。** execution-process 的 button handler 只改变展开、aria-expanded、inert/aria-hidden 与文字；没有网络、执行、批准、取消或计时器。DOM 按 key 复用，正式 completed 只自动收起一次，之后重投影不覆盖人的选择；失败/未知等计数及 live 审批标题在折叠外，通知/附件/审批也在折叠外。SID 更换沿原 clearTranscript 清理行，未另存持久展开库。

7. **文字与成功证据分开。** 原始参数最多读 8192 字符；Native JSON 最多 64 块、累计 120000 字符，缺 content 已按 unknown 处理；Firecrawl 复用已有有界 public-read 合同，页面内同名 JSON 不决定状态。search/page/file 复用已有 parser，普通 MCP RPC 返回不说业务成功，ABORTED/TOOL_OUTCOME_UNKNOWN 不说未执行。导航回执 URL 的误判路径已去掉，即使请求 URL 与源 URL 相同也不作目的页成功证明。label/text 使用固定词、必要短 query/hostname，DOM 用 textContent，不回显填写值、ref、原始 tool name 或错误正文。

8. **回答与过程分离。** app 的 view.text 仍只从 answers 合并，复制读取该字段；conversation-export 仍读取正式回答/既有材料而不遍历 operations。过程在同一列正文前，无独立卡片底色/边框/阴影；CSS 采用 grid 行高过渡并尊重 reduced-motion。task-progress 的旧 browserTask 不再在 modelPending 时盖住模型等待。来源和复制的实际边界有受控 Host/UI 例，不以 DOM 字符串单测冒充真实工具执行。

成熟依据是同版官方 call/result/turn 事实与独立 disclosure 职责：本机缓存 rc1 的 ui-tool/src/client/tool/models/tool-call-model.ts:321–333 区分 running/error/stopped/ok，而不是把传输返回映为业务成功；ui-chat 的 turn-process/use-disclosure 只管理可见性。本阶段保留现有纯 DOM Client，不为一个展开区装配第二个 React/Conversation root。具体 Native 结果仍必须以本产品实际 Host 所输出的领域回执为准，C1 正是这一点的反例。

## 验证证据和限制

- 主任务 [tests-2.log](../../../../.artifacts/execution-process-20261127/tests-2.log) 自然结束 130/130、0失败/0跳过、exit0；这是两项新领域回归加入前的集合，不能覆盖 C1/C2。
- 两项领域红例共 0/2，均在尚未修复这些分支时命中真实投影路径；本审查未执行它们，也未放宽断言。
- [final-build.exit.json](../../../../.artifacts/execution-process-20261127/final-build.exit.json) 为 exitCode0；[final-target-tests.log](../../../../.artifacts/execution-process-20261127/final-target-tests.log) 及回执为 88/88、0失败/0跳过、exitCode0。两项新回归在 #39/#40 明确通过；不能将这次定向集合和先前 130 项相加冒充不重叠测试数。
- [layout-1/report.json](../../../../.artifacts/execution-process-20261127/layout-1/report.json) 明确是 Actual Aegis headless renderer/component，没有 Host、Native sidebar 或真实模型。620/light、360/light、360/dark+reduced 三组 errors=0，PASS_COMPONENT_LAYOUT；本次独立核其三项运行输入前后及当前哈希一致。读取 CSS/报告不等于本审查重新做过截图或动画验收。
- C1/C2 源码复核及目标回归现已结清；真实 Native sidebar 连续任务、停止/审批/重答的窗口体验和真实模型业务验收仍不能由上述组件布局或受控提供方测试替代。

维护边界：新增数组是可重建的展示投影，不是运行数据库；结果分类应继续复用领域 parser 和固定回执，避免把新工具的自由文本加入成功判定。全历史重投影会增加一次有界解析与列表归组，本次未做长历史性能测量，不作“没有性能成本”的承诺。无需为已确认两项错误引入执行重放、SDK 修改或通用兼容引擎。
