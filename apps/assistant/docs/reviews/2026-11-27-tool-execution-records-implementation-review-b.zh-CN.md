# 平层工具执行记录：实现独立审查 B

> 最新结论见文末：open-tab 兜底已闭合，当前源码未发现遗留阻断；最终定向 88/88、exit 0 已独立核实。真实 Native 样本另见 `2026-11-27-tool-execution-records-real-native-audit-b.zh-CN.md`。本段以下保留首审时发现及验证快照。

2026-11-27，`tool_loop_plan_review`。结论：**纯 Client 投影与展示的职责成立，前四项审查问题已在实际源码修正；最后一次 `browser_open_tab` 非空 ID 收口仍有通用 applied 分支兜底的问题，须收紧后完成对应验证。** 本文没有宣称真实 Native 侧栏或真实模型的新 UI 验收通过。

本次只读了八个生产文件、两个新增测试文件、既有来源/审批/viewport 与 Host Native 回执消费者，并独立核对原始日志。没有修改产品或测试、构建、执行测试、启动模型或浏览器。实施前官方同版合同依据见同目录 `2026-11-27-tool-execution-records-plan-review-b.zh-CN.md`；本轮仍以正式 call/result、approval ID 和当前绑定事实为依据，没有另造执行引擎或恢复队列。

## 审查发现与处置

| 问题 | 实际症结 | 本轮核对 |
| --- | --- | --- |
| P1 导航错误成功 | Native receipt.url 是原来源身份；旧比较可能把同 URL 请求后的文档变化当成目标已打开 | `execution-records.ts` 对 navigate/reload/traverse 统一 unknown。创建标签只陈述标签创建，提交 attempted 保留未知，不把 RPC 成功或页面正文的成功字样当目标成功。已核源码修正及新投影断言。 |
| P2 历史尾部假进行态 | 仅凭已加载的 turn/start，冷恢复未闭合历史或后续新 turn 都可能留下“正在” | 新 `liveTurn` 来自 Client 当前 connected/running，且还须等于事件内 activeTurn；静态历史、旧轮次和断开投影为 unknown。session/connection 原订阅触发重新投影，不增加运行库。已核源码及新旧轮次测试。 |
| P2 折叠审批歧义 | 折叠头被通用活动文案覆盖，等待批准可能仍显示正在操作 | 当前 view 在 live、未终结时优先显示 approval.text；真实 Native approval panel 仍是输入区外独立 answerer，不受折叠控制。已核源码及折叠审批 DOM 断言。 |
| P2 插话后的搜索重复提示 | operations 分步归属在前段，aggregate evidence 在 tail；只查单 row 会同时显示过程错误和独立短提示 | app 按 answerVersions 的当前可见 rows 汇总完整键，排除与 waiting 一致的隐藏过程。来源组件须全部非取消错误均被覆盖才抑制短提示，材料/事实不删；旧版本或重答没有对应过程时仍保留反馈。已核实际接线。 |
| P2 最新 open-tab 校验落空 | 非空且不同源的 createdTabId 检查失败后，仍可落入通用 applied，使用该工具的“新标签页已创建”默认文案 | 在本报告记录的 records SHA 下仍存在。建议 open-tab 独立返回成功或 unknown，其余工具再进入通用 applied。不是已观察到的真实 Native 故障；这是当前投影对缺失/空创建 ID 的保守合同漏洞。已即时告知根。 |

首轮测试另暴露实际回归：既有极简 tool/result fixture 没有 content，新 reader 直接调用 filter 导致投影崩溃。`tests-1.log` 保留 72 项中 71 过、1 失败与 exit 1；当前 reader 使用 `content ?? []`，最多 64 块/120000 字符逐块读取，缺失、超限或非对象 JSON 返回 unknown。新增断言保留“无 content 不崩溃”，没有删除原极简 fixture 来规避问题。

## 当前实现边界

- 正式 `tool/call` 才创建记录，键为该绑定内 turn/step/callId。delta、孤立结果、模型自述不创建动作；重复完整键不重复显示，结果只更新匹配键。正式 end 后不再让迟到结果重写该记录。该函数每次从加载窗口重建，不持有 SID、权限或执行状态。
- `orderTranscriptRows` 清空 spread 继承的 operations，再按 step 所属问题加入，工具独占、没有正文的插话前段也保留。重答只复用既有 evidence，不复制旧 operations。复制按钮继续取回答文本，导出继续读正式会话事件，不从过程 DOM 取文本。
- 成功解释复用 searchDisplay/pageReadingDisplay/publicReadOutcome/toolResultFiles；Firecrawl returned 只写“网页资料已返回”，不是全文保证。无领域 metadata 的 workspace 结果、超预算参数/结果、缺头历史都保守 unknown。Native 名单最新复用 BROWSER_ACTION_TOOLS，不把任意 browser_ 名字解释为 Native。
- approval/asked 按当前打开 turn 中唯一未决 callId/toolName 绑定，decided 按 asked ID 配对。无 callId、跨 step 歧义、历史缺头不猜绑定；allowed-once 只恢复待执行态，不表示动作成功。真实审批控件不迁入 disclosure。
- view 只持有折叠状态、一次终态折叠与 DOM 节点。正常 completed 首次收起，包括整轮正常结束但有单工具错误时；失败/未知/未批准等数量仍在按钮摘要可见。非正常终态初始展开，用户手动收起后不反复打开。普通无工具聊天不显示空容器。
- 标签及内容以 textContent 写入；不展示原始参数、ref、完整 URL 路径、填写值、错误堆栈或 reasoning。搜索 query 是受限的用户可见任务标签，不是原始参数面板。未能解析参数时 browser_action 现在用“操作网页”而非猜 click。
- 折叠使用原生 button、aria-expanded/controls 与 inert/aria-hidden；收起时若焦点在内容内会移回按钮。切版本/会话沿既有节点生命周期；组件没有全局订阅、请求或计时器。CSS 为平层同列，既有 viewport ResizeObserver 观察 assistant-turn 尺寸，未另建滚动控制器。

## 实际验证证据

均为根运行后本审查者读取，不是本审查者重跑：

| 证据 | 独立核到的结果 | 证明范围 |
| --- | --- | --- |
| `.artifacts/execution-process-20261127/build-2.exit.json` | exitCode 0 | 当时 TypeScript/产品构建；不包含最后一次 records 小收口 |
| 同目录 `tests-2.log` 与 `tests-2.exit.json` | 130/130，0 fail/cancel/skip，exitCode 0 | 十文件受控回归，含 16 条投影、5 条 disclosure DOM，以及交错/队列/来源/停止继续等既有路径 |
| `tests/execution-records.test.ts` | 实读正式调用与 delta/孤立结果隔离、完整键、结束后迟回、审批 ID、歧义不猜、领域 metadata、Firecrawl blocked/unknown、真实 FileBlock、Native 派发/创建/导航、插话/重答/回放、搜索全覆盖及部分覆盖、真实 Host 受控模型到 UI 复制断言 | 受控事件与正式 Host/Client 路径；复制 UI 使用现有测试页面，不是真实 Native 侧栏 |
| `tests/execution-process.test.ts` | 实读稳定节点、手动折叠、只折叠一次、错误摘要、非正常终态、空容器、inert/aria-hidden、折叠审批优先 | JSDOM 组件交互，不证明原生审批窗口或辅助技术实际表现 |
| `layout-1/report.json`、`layout-1.log`、`layout-1.exit.json` 及脚本 | PASS_COMPONENT_LAYOUT，3 组，exitCode 0；Actual Aegis renderer 155.0.8059.80，620 浅色/360 浅色/360 深色 reduced-motion | 真实渲染器内的受控组件与实际编译 CSS；无横向溢出、透明无卡片、动画中间帧/单调收拢、减弱动画及重新展开。不是全侧栏 Host/Native/真实模型验收，也不证明长对话滚动组合无跳动 |

最后一次 records 收口后 build-3/target 的结果待根完成并另记，不能把 tests-2 的 130/130 冒称覆盖其后源码。当前仍须保留以下限制：缺 call 的分页窗口不会凭 result 造动作；显示条数只是已加载记录；不支持的业务结果显示 unknown；正式取消副作用操作仍可能已经发生，UI 不写“未执行”；真实新侧栏、多轮长对话动画/滚动与真实 Native 审批尚未在本审查中验收。

## 本次实际核读源码身份

SHA-256（最后一次小收口已核，测试结果以其各自运行时版本为准）：

| 文件（`src/client/`） | SHA-256 |
| --- | --- |
| execution-records.ts | 9B391DEC94EFD3A240AD5ABB5BB3A297BBF9D5E2772E889E2634C54BD818F7BE |
| execution-process.ts | 089EBC179F5E242D6B098FEDFCA164552A0945A537A685C7BC7C819606C41036 |
| transcript.ts | D1E847F0D5BFD02B601B2147D8B89192DCE5986A3EA728855AACE8EFAD3CCDA5 |
| transcript-order.ts | F401F22C4BA7EC6BE25ED723B5EF1DFB6AC593CFA76AB5977A6EA11318A37B75 |
| task-progress.ts | 5D7913A962200101B895653943656EDBFCDDFFE9C8792081A9D56DB0332FD808 |
| app.ts | 866B38FD54AA76F664A2CC7CA686B70208C765A3C797D0E0E4AFE578689EDE8B |
| app.css | 5AB6BB31174786F0F3D631D197532A10897E0DBACBB33DE27C6C88A31A6631A7 |
| turn-evidence.ts | 71DF167689A6C2D16CAAB82576F2A4C6B7DFF3769089C39AC8897233AC56669C |

## 最后两项领域投影的窄复核补记

已重读实际源码：`browser_open_tab` 现在是独立 return，仅 applied、createdTabId 非空且不同于 source_id 时显示“新标签页已创建”；缺失/空/同源 ID 立即 unknown，不能继续落入通用 applied。首审最后一项漏洞在源码层闭合。

也对照了 `host/action-tools.ts` 中真实 `browser_set_checked` 输出：它先 observe，已满足时直接返回 Host 派生的 verified/action:none；否则最多点击一次并再次 observe，返回 verified、state-mismatch 或 verification-unavailable。这个派生结果本身没有 inputStopped，不能套原始 Native 回执的必填字段。当前投影只对该正式工具名解释此形状，核 source/node/desired/documentId/before/action 一致性；verified 还须 after 等于目标，才写“勾选状态已核对”，不谎称执行了点击；state-mismatch 只在 clicked-once 且实际布尔后值不同目标时显示未成功，其余 unknown。该工具的其他 applied 不再用通用成功兜底，没有放宽一般 Native 或 MCP 的回执合同。

新增两条回归已实读：open-tab 覆盖缺失/空/同源 ID；checked 覆盖已符合而未点击、点击后确认、不符、不可核对与身份/目标/后值冲突。独立核 `domain-red-tests-v2.log` 为 2 项全红、无取消/跳过，`domain-red-tests-v2.exit.json` 为 exit 1。首次 pattern 只执行 1 项的原 `domain-red-tests.log`/exit 记录仍保留，不能称为首次已跑两项。

最新 `execution-records.ts` SHA-256 为 **DE042DB9ADE5DA845DF870BAF3240DD05F5F705EA204AA23AE59743219C4A106**；其余七个生产文件重新取 hash 均与上表一致。当前窄源码复核未发现遗留阻断。最后构建及定向绿仍由根执行，本补记没有把旧 130/130 外推为包含上述新映射，也没有启动构建/测试/模型/浏览器；真实 Native 新侧栏与真实模型 UI 的验收边界不变。

## 冻结后验证补记

随后独立核实 `final-build.exit.json` 为 exit 0，`final-target-tests.log` 为 **88/88、0 fail/cancel/skip**，对应 `final-target-tests.exit.json` exit 0；该最后目标集包含新增领域回执映射。`layout-2` 三组 Actual Aegis 组件检查也为 PASS_COMPONENT_LAYOUT/exit 0。冻结 manifest SHA 为 **35a30dfcf5ea0316e1223140de34fc34c6a8a913a5142d46afee5307140451e6**，208 条源码逐项现时核 SHA 漂移 0，delta 为 8 生产+2测试，51 formal 未改。此前首轮 72 项的 1 失败及最后两项领域红例全部保留。

真实 Native/Ollama 的 Gemma v1/v2 与 DS 连续样本已经另行只读核对，结果和限制写入同目录 `2026-11-27-tool-execution-records-real-native-audit-b.zh-CN.md`；v1 原 exit 1 不被后核聚合或 v2 通过覆盖。本补记只核已有产物，没有重跑验证。
