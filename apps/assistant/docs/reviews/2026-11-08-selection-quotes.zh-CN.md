# 选中文字提问：实现、原生验证与待验收边界

本阶段基于 `fa51553`，使用固定 DSH `0.2.2-rc.1`，没有升级依赖。

## 先核对用户刚才的真实会话

只读检查开发 Profile 最近一段正式 JSONL：19:00–19:03 共四轮，均有唯一的 `turn/start` 和 `turn/end(completed)`，持续约 9.8、18.2、25.9、24.0 秒。来源从搜索页更新到百科，再变为两个百科标签；单页读取分别为 3,140、8,222 字符，双页各 6,000 字符并标记截断。没有工具搜索调用，也没有异常终态；这次不能据此验收联网搜索、停止、新对话或视觉模型。

同一轮普通用户消息和 runtime-context 都以 user/message 持久化是官方机制，不是重复发送。最近一次原生启动到主文档加载成功、HTTP 200，未出现新的启动失败记录。完整回答耗时不是首字延迟；没有把持久日志当逐帧流式性能证据。

模型明确没有图片外貌细节，但仍有风格预测和夸张修饰。技术链路正常不等于模型质量已经完全收口。此次不为个别回答堆特殊提示词或关键词补丁。

本机脱敏摘要：`.artifacts/reviews/assistant-selection-2026-11-08/recent-runtime-summary.json`，不复制用户问题、回答或页面正文到版本库。

## 本阶段交互与职责

用户先在普通网页正文选中文字，再在侧栏「＋ → 引用选中文字」添加引用；输入框上方显示引用卡，可展开原文、查看原始出处、移除并补充问题后发送。第一步保留一个选区，再次添加成功才替换已有引用，不覆盖问题草稿。

- Node 在捕获前后校验当前会话的选择令牌；浏览器 Broker 接收窗口上下文、当前会话及原文档身份，只允许该窗口的活动主文档，不接收选择令牌。渲染层同步检查实际 flat-tree 选区，拒绝表单、编辑区、编辑祖先下的只读岛、iframe 与遮掩文字，跳过 `user-select:none`；输出最多 8,000 UTF-16 单元，超限拒绝，不静默截断。
- 提取不调用整页 APC，不返回周边文字。Browser 回调再次核对 WeakDocumentPtr、活动标签与 CID，导航、关闭、超时和取消均撤销待处理请求。
- Node 验证窄返回合同及同一文档。`selectionSupported` 握手缺失时不显示入口，也不向旧 native 发送未知方法；既有版本号和官方 DSH 协议不变。
- 草稿仍由产品编辑状态负责，问题和引用共同参与同一个 revision，按 CID 保存。捕获操作另有 AbortController 和操作身份，移除、切会话和销毁撤销旧操作；旧响应不能复活引用或清除新操作的 pending 状态。
- 引用原文、来源及问题序列化为一个正式 text，`beginSubmission.text` 与实际 `prompt` 完全一致，由官方 Inbox 受理即持久化。不增加私有消息类型、第二份聊天库或伪造附件回执。
- 引用卡只解析用户提供的普通内容，不提升为浏览器已核实的来源卡。runtime-context 仅说明这一轮是 selection-only，不能成为引用唯一存储位置。
- 选区轮次不读取已共享整页，也不修改共享集合。静态引用后续不随导航改写，捕获后的原文档身份、网址与时间保留；下一条普通问题恢复既有共享读取规则。
- 引用草稿卡明确显示“本轮不读取共享网页”，并仅在有引用时将来源与这条说明关联到输入框的无障碍描述。共享名单仍保留；这条说明不声称模型只使用引用，因为历史上下文及按需联网仍可参与。历史引用卡不显示本轮的未来行为说明。此文案及职责经独立复核，不改变底层读取模式。

第一步不接旧 Agent 的右键执行路径，不自动发送，不添加截图或图片假入口；iframe、编辑区和图片由后续独立交付。

## 验证

- 实现提交 `ad5a149` 的标准 `pnpm test`：**199/199**。包含引用预览／正式提交、零整页读取、删除后迟到捕获不复活、切会话／导航保留原出处、旧 native 能力拒绝、导航中的旧选区拒绝，以及草稿旧回执。随后 `fe2d8be` 仅补引用草稿的读取范围说明，标准前端 build 和相关六项引用回归通过；没有将这次定向执行记为重新跑过完整 199 项。
- 受控 Host 测试阻塞 `pre-step`，在模型尚未调用时直接检查官方 JSONL 已包含引用材料，证明引用不只存于临时捕获缓存。它不是实际进程崩溃重启验收。
- 一次导航拒绝用例最初被测试辅助器的“不得出现错误状态”默认断言挡住；产品正确拒绝，改为该用例显式允许并断言预期错误，最终完整回归通过。
- 标准前端 build 通过。最终仅另调引用卡标题省略和短窗展开高度，不改业务逻辑。
- 0351 补丁在独立 Git index 从固定 Chromium 基线及 0343–0350 重放，与九份 canonical native 输入逐一核对，未修改实际 Chromium index。该源码阶段的同步收据为 `.artifacts/build/assistant-dev-20261108T114917051Z/receipt.json`；九份 canonical、补丁 proof、构建树文件 SHA256 全部一致，核对结果见 `.artifacts/reviews/assistant-selection-2026-11-08/final-native-sync-check.json`。此后 0352 兼容修正及最终构建收据见下节。新 Mojo 方法追加在接口末尾，保留原方法排列。
- 上述为源码阶段证据。当时构建版仍运行，已请求用户关闭，没有终止用户浏览器；用户随后确认关闭，原生续验结果见下节。**Aegis 实窗中的选区引用仍待验收**，不以源码同步、测试或新窗口出现代替。

## 独立对抗审查

`/root/foundation_runtime_review` 发现“移除引用后迟到捕获会重新加入”竞态。修复为独立捕获操作身份及撤销，并补 built UI/TCP 回归；复查通过，审查者另独立运行五项引用回归。

`/root/foundation_context_review` 发现公共 surrounding-selection API 会读取普通 contenteditable；改为 renderer 专用的范围检查与有界提取。继续审查发现默认 TextIterator 会带入不可选中间文字，改为 `SetSkipsUnselectableContent(true)` 并补回归。该轮源码复查无新阻断；当时审查者未运行原生测试，后续另核对实际执行证据。

`/root/current_capability_audit` 独立核对实际四轮日志、测试输出和补丁 proof，确认支持本次基础链路结论，不能扩大为全功能验收；另指出同步收据旧版本和 Node/Broker 令牌归属表述，两处均已修正。

## 关闭窗口后的原生续验

接口使用方核对另发现两项编译兼容问题：Geic 的现有测试替身直接实现同一 Mojo 接口，须补新方法的空结果；新增选区回归使用了旧的 `String.Contains`，当前固定 Blink API 是 `String.contains`。0352 补丁只修这两处，独立 index 重放通过；构建入口增加固定 Geic 测试对象的编译选项，仍明确不等于执行测试。独立审查者已核对方法签名、补丁 proof 和固定对象路径。本节续验开始时原生构建已运行，修复仅先写入 canonical，未改变首轮正在编译的冻结输入；首轮完结后才按收据同步和恢复构建。

已通过既有 `apps/browser/scripts/assistant-dev.ps1 -Action build` 执行两次衔接的增量构建，没有清理全树或重下依赖：

- 首轮 `.artifacts/build/assistant-dev-20261108T120835749Z/receipt.json`：GN `gen --check`、浏览器编译与链接、Broker 测试对象编译均通过；新选区代码确实编入 renderer 与 Broker。随后 `blink_unittests` 编译因三处 `String.Contains` 失败，首轮整体收据如实保留为失败，不能称全绿。
- 修正提交 `8a558e4` 同步后，以首轮收据恢复。最终 `.artifacts/build/assistant-dev-20261108T123530275Z/receipt.json` 状态为 `built`，产品版本 `fe2d8be97d13fef5a573718bd6f17a9e8f48103c`。恢复时校验了原 GN 输出、参数及构建图输入哈希后复用生成结果；浏览器无须重复编译，Geic 测试替身对象、Blink 测试对象与测试程序链接通过。
- Broker 与 Geic 仅完成测试对象编译，**没有执行其 C++ 测试**。这与下面实际执行的 Blink 回归分开记录。

随后实际执行七条 Blink 回归，**7/7 通过**：四条新增 `AssistantSelection*` 用例覆盖仅返回选中文字、拒绝编辑／遮掩范围、跳过不可选中间文字、超长拒绝；三条已有只读回归覆盖表单与编辑祖先、flat-tree 编辑边界及主文档 iframe 排除。每条仅一次 `SUCCESS`，重试上限为零，进程退出码 0，没有关闭沙箱或覆盖安全特性。

执行记录：`.artifacts/reviews/assistant-selection-2026-11-08/native-tests-20261108T124006378Z/` 下的 `execution.json`、`blink-results.json`、`stdout.log` 和空 `stderr.log`。执行器先核对完成收据及测试程序哈希，固定单作业运行，不使用用户 Profile。

本次产物 SHA256：

- `chrome.dll`：`9C046050DFADDE84F15118F71E9AF9F9E0896FDE50DC5D74136B8DFA66C207F6`
- `blink_unittests.exe`：`E330EBBF45722E6DD0BA74EA64E32CF7D85934DE52F76B0863C73F07E05A6D72`

`/root/foundation_context_review` 独立读取两轮构建收据、实际测试结果并重算产物哈希，确认新代码已编入 DLL、七条回归确实执行通过，同时明确 Broker／Geic 的执行及侧栏实窗不在这些证据内。

已使用既有 `apps/assistant/scripts/open-preview.ps1` 启动新版，沿用助手开发 Profile。核对进程路径为 `C:\src\aegis-win\src\out\AegisLocalDev\chrome.exe`，PID 3064，具备助手 runtime、Node、模型配置及 `stdio-v2` 原生通道参数；CU 清单观察到对应 Aegis 新标签页窗口。身份记录为 `.artifacts/reviews/assistant-selection-2026-11-08/preview-identity.json`。尚未实际在 Aegis 侧栏添加选区、发送或收到模型回复；Chrome 扩展连接不代表 Aegis 也已接入 CU。

## 剩余窗口验收

用户随后确认“引用和回复都正常”。核对开发 Profile 最新正式 JSONL：21:54:19–21:54:22 一轮 completed，正式用户消息含 24 字符选区、来源与捕获时间；本轮 runtime-context 为 `selection-only`、零整页来源，并有一条正式模型回答。已确认旧版「＋引用→引用卡→补问题发送」的实际使用主流程；没有据此宣称所有边界均已实窗通过。脱敏记录见 `.artifacts/reviews/assistant-selection-2026-11-08/window-acceptance-summary.json`。

仍需窗口检查：删除后不发给模型；A/B 草稿隔离；导航后仍显示原引用；正文跨编辑区／表单／敏感遮掩／iframe 被拒绝；超过限额有明确错误；旧读取范围和共享集合不变。

后续用户明确修正交互：选中文字后从右键“问问助手”打开侧栏，引用作为输入框上方的附件式文本块；可以累计多段，分别预览／删除；有引用而问题留空也能主动发送。＋用于标签、新对话和后续真实框选截图，不再承担文字选区入口。这些是新增待实现需求，不属于本节已经验收的单引用路径。
