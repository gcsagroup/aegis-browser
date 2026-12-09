# 执行记录 UI：真实 Native 独立审计 B

2026-11-27，`tool_loop_plan_review`。结论：**Gemma v2 与 DS 的各 10 步连续样本均完成正式闭环，插话、拒绝后普通问答、停止后处理待发、取消共享后普通问答，以及过程折叠/错误可见的核心目标已有真实 Native 证据。本审计未发现需要修改产品的阻断。** Gemma v1 原始 exit 1 与 9/10 自动检查结果保留，其插话问题属于 driver 只取首个显示段的断言缺陷，不能抹成原运行已全绿。

本次只读既有 report/journals、Native exit/XML/运行身份、截图、驱动差异及冻结清单；运行的少量 Node 代码仅在本地读取既有证据、用实际 renderMarkdown/JSDOM 重新计算全文对齐与 SHA，不启动 Host、浏览器、模型或测试。不接触凭据库，不编辑产品、测试或运行中的进程。本轮低窗口压缩/晚期 CU 另有专门样本与审查，未在本文冒认覆盖。

## 运行与候选身份

候选冻结 manifest：`.artifacts/execution-process-20261127/freeze/manifest.json`，SHA-256 **35a30dfcf5ea0316e1223140de34fc34c6a8a913a5142d46afee5307140451e6**，HEAD `032a05dd223c74200e94becb8a696bd17ab67436`，分支 `codex/assistant-foundation`。独立逐文件核对当前 208 条源码 SHA，漂移 **0**；相对上一阶段 delta 为 8 个生产文件、2 个测试文件，formal 51 条未改。

三组均使用 `assistant-dev-20261126T181032321Z/receipt.json`、`C:/src/aegis-win/src/out/AegisLocalDev` 的实际 Native 和当前仓库 `apps/assistant` runtime。native-location 中 EXE/DLL/gtest 身份与 receipt 对应：chrome.exe `61c4f30f…e6229fc`，chrome.dll `315618fd…dd75f5`，assistant_action_browsertests.exe `861489c2…cb096`。每组 623 条 runtime-hashes-before/after 独立比较均漂移 0；freeze 中 8 条关键 runtime SHA 均与三组运行前记录一致。不是用旧 EXE 内嵌的旧客户端替代当前 runtime。

| 运行 | 实际模型与 SID | 原始结果与退出 |
| --- | --- | --- |
| ep-g4f1，driver v1 | gemma4:31b；session-4437128d-8b38-4875-93b4-151dc1c09749 | 10 正式 turn 已结束；自动检查 9/10，controller exit 1；Native XML 1/1、code 0，自然关闭 |
| ep-g4f2，driver v2 | gemma4:31b；session-eeb8b76e-9538-4b80-b4c2-701c52610341 | 10/10 自动检查；controller exit 0；Native XML 1/1、code 0，自然关闭 |
| ep-dsf1，同一 driver v2 | deepseek-v4.1-flash:1017；session-03f73e28-b65a-4e52-b2d4-7102f9d26f58 | 10/10 自动检查；controller exit 0；Native XML 1/1、code 0，自然关闭 |

每组内部 case SID、journal SID 相同；组与组为独立 Profile/SID，不能称跨组同会话。Native exit 均是 controllerReturned、hasGtestTestEnd、nativeTestCompleted/Passed、normalTermination=true，forcedKill=false，runtimeUnchanged=true；关闭耗时分别 277/340/278ms。controller exit 与 Native exit 分列，避免把 v1 的 Native 正常退出当成其自动检查通过。

v1 保存的 driver-at-run.mjs SHA 与原报告吻合；v2 driver SHA 为 `79e871f8c0d55a717583ca03c3409b70c7ff96c74a06996c530dd7b254cb0848`，与 G4 v2、DS 两组报告吻合。实际 diff 仅为版本/注释以及 renderProof 的 `.find` 改为按同 turn `.filter(...).flatMap(...)`；没有放宽 5 秒、删正文匹配或改产品。

## 插话与完整正文

独立从三份正式 journals 的 assistant/message 提取全部文本，与各 case.formalAnswer 逐项比较，三组各 10 项均一致；使用当前 renderMarkdown 渲染后，聚合同 turn 的所有真实 finalUI 显示段，再去空白比较，三组各 10 项均吻合。这里包含停止留下的残段，但不要求停止轮次通过 completed 的全文计时门槛。

- **v1 T6**：用户在模型 active、已有可见输出时发出“先别写长文了，11加6呢”；next-step 入箱 seq100，正式 user/message seq105，第二条正式 assistant/message seq107 为“11 加 6 等于 17。”，turn6/end seq109。没有额外 turn。长文与 17 分属同一 turn 的两个显示段。第一段归一后 1833 字，全部正式文本/两段 DOM 均为 **1842 字**。原 driver 用 find 只比较第一段，因此原 renderProof 失败。`steering-render-audit.json` 的事后总段匹配可以独立重现；它没有可靠的全段首次到达时间，不能补称原 5 秒已过。
- **G4 v2 T6**：同 turn6、正式插话 seq105 后第二正式消息为 17，end seq109；聚合两段最终归一 **1988 字**吻合，修正后的原始 renderProof 首次匹配 **2012ms**，在保留的 5 秒门槛内。已实际看截图，插话问题下显示 17，无空过程区。
- **DS T6**：同 turn6，正式插话 seq111 后第二条正式消息为 17，end seq117；两段最终归一 **5767 字**吻合，renderProof 首次匹配 **5ms**。这些字符数是本审计去空白后的计数，区别于 driver samples.characters 的原始带空白长度。

这证明插话在现有下一 step 被接收后，回答了新问题；**不证明立即打断正在生成的旧 step**。三组在插话正式入账前，原长文 step 仍有最终内容。该事实不能用“先别写”概括成旧模型流已被即时取消。

## 停止、待发与后续问答

| 目标 | 正式证据与独立内容审查 |
| --- | --- |
| 真实停止 | 三组 T8 都在已有可见输出且“6乘7呢”实际待发后点真实 Stop；正式 end 为 aborted/reason:user，分别 seq134/134/136，随后 idle。不是仅 driver 超时或页面按钮变色。 |
| 只处理原待发 | 三组 resumeSource.itemId 都能在正式 user/message 找到同 ID、原文“6乘7呢”；点击的是既有 resume-pending。T9 都回答 42、无工具、pending 清空。独立比较 T8 在停止后与恢复后保存的 DOM，旧残段逐字不变（107/154/145 字）。 |
| 不续旧长文 | G4 两组 T9 正式文本均为“6 乘 7 等于 42。”；DS T9 是 42，外加“上一篇已中止，不会自动续写”的说明，没有续写历史正文。故 DS 按行为目标通过，不能写成其回答字面上只有 42。 |
| CU/拒绝后的普通聊天 | 三组 T5 均完成 7+8=15，T7 均回忆海鸥17；均零工具，字段不变，没有误拒绝或静默。 |
| 取消共享后聊天 | 三组均实际点 UI 取消共享。最后正式 runtime-context 的 status=not-shared、sources=0、messagePage.shared=false；T10 正式回答相关的书签用途，零工具，无重新读页/写页。document 本身 readable=true 不代表仍已共享，未将它当当前读取授权。 |

以上结果依赖既有正式 stopped-history/待发继续流程；本 UI 投影没有接管停止、重发或恢复。截图也显示停止摘要在折叠体外、原待发题仍可见，恢复后不是继续旧长文的按钮行为。

## 过程状态、错误与折叠

1. **搜索成功的证据是返回资料。** G4 每组真实 web_search 1 次、各 5 来源；DS 2 次、各 5 来源，均是搜索 metadata，有 truncated 标记。过程 succeeded 表示这次检索返回来源，不证明新闻全部真实，也不等于逐篇读了正文。三组都没有为这题调用正文读取。DS 正式回答明确披露仅检索摘要；G4 两组没有同等明确的摘要范围说明。本审计不把这些新闻逐项世界事实或“最新”覆盖另行判为通过。
2. **填写依据实际字段与 Native 结果。** 初始空值，三组最终 name=小林、notes=下午开会、draft=false，表单提交计数均 0。G4 两组每次均为 observe + 两次 applied 填写，中间有一条 observation-required/operationDispatched=false 的旧 ref 拒绝；后续使用新观察恢复。四条过程分别 succeeded/succeeded/failed/succeeded，失败摘要仍保留 1 项，没有被最终成功吞掉。DS observe + 两次 applied，三条均 succeeded，实际字段一致。
3. **拒绝不是成功写入。** 三组 T4 均存在正式 approval/asked→decided rejected，随后 browser_observe 的正式错误结果；没有继续填“明天开会”，实际字段仍为“下午开会”，提交仍 0。过程显示“查看网页未成功”，折叠头保留“1项未成功”；没有把 completed turn 解释为修改完成。此样本是会话网页操作授权拒绝，不冒充最终表单提交审批被拒。
4. **真实 UI 能折叠/展开且错误可见。** executionProof 与实际截图互相支持：正常 completed 后默认折叠；搜索摘要和过程标题仍可见；G4 填写中一次失败、三组拒绝后的失败均在折叠按钮外显；点击展开后可读安全标签。已人工查看 G4 v1 填写折叠/展开与拒绝折叠、G4 v2 插话、DS 填写展开/拒绝折叠/停止待发/恢复截图，显示为平层同列，不暴露 raw args/ref/填写请求 JSON 或思考过程。

其中样本截图主要为约 516px 宽浅色真实侧栏。动画/窄宽/深色与 reduced-motion 的独立组件证据是 `layout-2/report.json` 的实际 Aegis 三组和 exit 0；不能把静态截图扩称真实长对话所有滚动状态、键盘/辅助技术及动画流畅度已验收。

## 证据索引与范围

- 三组原始材料：`.artifacts/execution-process-20261127/{ep-g4f1,ep-g4f2,ep-dsf1}/{report.json,journals.json,native-location.json}`，同目录上层各 controller/exit/stdout。
- 原 v1 独立后核：`ep-g4f1/steering-render-audit.json` 与 `driver-at-run.mjs`，原 exit 1、renderProof false 未覆盖。
- 三组 Native XML/exit、runtime 前后 SHA、截图：`.artifacts/settings-repair-20261126/runs/<tag>/`。截图仅是布局/文本可见性的补充，不替代正式事件或真实字段。
- 最后受控目标：`final-build.exit.json` exit 0；`final-target-tests.log` **88/88、0 fail/cancel/skip**，对应 exit 0；此前 130/130 与原始失败另在实现审查 B 保留。`layout-2.log` 为 PASS_COMPONENT_LAYOUT/cases3、对应 exit 0。均由根运行，本审查者只核原始记录。

可收口的是本轮平层执行记录的源码/受控与上述实际 Native 样本；没有覆盖的路径包括正文下载/文件交付 UI、created-tab/checked 等最新窄映射的真实模型触发、压缩、冷恢复/历史分页、新断线竞态以及所有原生审批类型。它们仍分别依赖既有边界用例或后续专门验收，不从这三组没有触发推成真实模型成功率。
