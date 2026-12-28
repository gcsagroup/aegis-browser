# 执行过程 UI 阶段收口（2026-11-27）

本批源码已冻结，两份独立实现审查未发现未结清阻断；受控回归及真实两模型连续链路已完成所列检查。整包交付仍需后续压缩复核、故障显示与便携部署检查；本页不是整体无缺陷保证。

## 为什么修改，谁负责

原界面只有一行进度，用户难以知道正在等模型、搜索、网页操作还是批准，也看不到之前的尝试。保留现有 DSH Host 的执行/终态/停止/历史和 Native 的实际动作/授权，Client 只从正式事件生成短记录，并管理展开状态。没有改模型输入、SDK、工具执行、审批、重试、取消、持久化或权限。

同版官方 ui-tool 已有 call/result、preparing/start/result 和工具投影；ui-chat 负责正常完成后的过程折叠。当前产品是纯 DOM Client，不能直接挂完整 React ui-chat 根。沿用其事实归属和完成折叠规则，增加薄展示层；不照搬会暴露 raw args/result 的 GenericToolCard。

## 本批行为与修复依据

| 问题或边界 | 实现与原因 | 依据 / 风险控制 |
|---|---|---|
| 不知道正在做什么 | 只收正式 tool/call，必要短搜索词/安全站点名配固定动作文字；结果原地更新 | delta 只是模型准备，不能当派发；无思考/填充值/ref/原始工具名/错误正文 |
| RPC 成功冒充业务成功 | 搜索、页面、公开读取、文件各复用现有领域 parser；Native 按自身正式回执窄解释 | createdTabId 只说标签创建，Native receipt.url 是原来源，不能证明目的网页已打开；普通 MCP 返回仍未确认 |
| 勾选 Host 派生回执被错归未知 | browser_set_checked 专属 verified/state-mismatch 按 source/node/desired/before/action/after 一致性解释 | Host 已做回观察核对，派生回执没有 raw inputStopped；不能泛认任意 verified 或只凭一次点击 |
| 开 tab 校验被通用成功兜底绕过 | open-tab 独立返回：创建 ID 缺失/空/等于原标签均未知 | 两项领域新增回归先 0/2 红，修后绿；不会通过“多试一次”制造额外标签 |
| 插话把动作重复或串到下一问 | 操作使用 turn/step/callId，按现有 orderTranscriptRows 的 step 归属拆行 | 纯工具段也保留；重答不复制旧动作；同名/同 URL 不充当身份 |
| 历史缺回执却一直正在运行 | 仅当前官方 binding.running 且已连接、同正式 activeTurn 才保持 live；旧未闭合记录未知 | 状态/连接更新复用现有调度重投影，不增加运行状态库；正式结束后的迟回不改结束事实 |
| 折叠藏掉批准或失败 | 标题保留未成功/未知/未获批准/停止/无内容；live 批准优先显示等待确认 | 原审批控件仍在展开区外，展开/关闭不能重新批准或派发 |
| 插话/重答重复或吞搜索反馈 | 仅选中版本中实际显示的过程摘要完整覆盖对应错误 key，才抑制旧短提示 | evidence 不删除；被隐藏旧版本不能算覆盖；无对应过程的沿用历史仍保留旧反馈 |
| 资料已回来仍说正在操作网页 | 有正式在途 call 才说工具等待；历史 browserTask 不覆盖已进入下一模型步的等待文案 | 不推测远端排队或推理，不读取私有诊断凑理由 |
| 折叠生硬、像独立卡片 | 同正文一列，无卡片底/边/阴影；220ms grid 与箭头过渡，减少动画偏好时关闭 | DOM 按 key 复用；正常完成自动收一次，随后用户展开不被时钟/重渲染强行收回 |

普通聊天没有空过程列表；正文、附件、结束通知与复制导出继续独立。过程只拥有显示，不增加执行按钮。

## 验证层级

| 检查 | 实际结果 | 说明 |
|---|---|---|
| 首轮定向 | 72 项中 71 过、1 失败 | 既有极简回执缺 content 暴露新 reader 崩溃；修成有界读取，缺失未知。保留原红日志 |
| 跨模块回归 | 130/130、0 跳过、exit0 | 10 文件，包括连续交错回放、队列/停止继续、搜索交接、步骤归属及复制导出 |
| 新领域红绿与最后收口 | 新两项 0/2 红；最终定向 88/88、exit0 | 与130项重叠，不能相加充作独立218项；构建 final-build exit0 |
| 真实渲染组件 | layout-1/2 各三组通过 | Aegis renderer 的620/360宽、深色、reduced-motion；高度过渡不反复回跳；不是 Native 侧栏或 LLM 验收 |
| 源码审查 | 方案先审，随后 B/C 独立实现复核 | 确认导航、live、审批、去重和领域回执问题后修，不照抄他人结论直接改 |
| Native / Gemma | ep-g4f2 full 10 步通过自动检查、exit0 | 实际搜索、共享填表、拒绝、普通追问、同轮插话、停止待发、UI继续、撤销共享后聊天 |
| Native / DeepSeek | ep-dsf1 full 10 步通过自动检查、exit0 | 同候选、同脚本串行；实际关键分支均命中；业务答案另经独立审读 |

两模型各组从始至终同 SID；Native 自然退出，无 forcedKill，runtime 前后不变。正式正常终答与实际 DOM 文本完整对照，未用“有气泡”代替回答完整。测试表单是同源受控页，搜索调用真实 Exa；不扩大为任意公网复杂业务成功。

Gemma 原 ep-g4f1 仍保留 exit1：插话后同一 turn 有两个显示段，v1 driver 只 find 第一段，正文比对失败。原快照聚合两段 1842 字与两个正式 message 完全吻合；不足以追认原5秒窗口。v2 只改 driver 的全段聚合，产品未改，重新跑满10步后通过。原日志、截图、driver hash、离线审计均保留。

## 冻结与文件

- HEAD 032a05dd223c74200e94becb8a696bd17ab67436，分支 codex/assistant-foundation，继承 dirty 改动另有前两轮全量审查，本批不重新归功。
- `.artifacts/execution-process-20261127/freeze/manifest.json`：208 源路径，相对 P2 差异10（8生产、2测试）；SHA-256 35a30dfcf5ea0316e1223140de34fc34c6a8a913a5142d46afee5307140451e6；另绑定8份 runtime。
- 本批未改 Host/Native 执行和51个既有 formal 路径，未把既有 TLA+ 结果扩称新 CSS/真实网络证明。后续真实压缩检查另记。
- Native 使用 `.artifacts/build/assistant-dev-20261126T181032321Z/receipt.json`。本批纯 Client UI 由现有 Host 服务，无 Native 源码变化，无需再做无关 Chromium 构建。
- 实际实现与两份独立审查见同目录 tool-execution-records-implementation-review-b/c；运行原件在 `.artifacts/execution-process-20261127/`，Native截图/运行清单复用 `.artifacts/settings-repair-20261126/runs/<tag>/`。

## 继续收口的门槛

1. 同一冻结候选的两模型长多轮/真实压缩，核当前问题、代号、后续CU与普通问答；不能只统计 compaction 事件。
2. 零资料搜索故障的可见过程反馈、下一题恢复和身份扫描。
3. 新便携候选去掉已弃用内网 Gemma 地址，采用真实可配置模型入口；不能把测试 bootstrap 假路由发给同事，也不能为此静默关掉搜索。先审部署配置边界，之后另做窄阶段。
4. 旧跨站/后台页身份、attached文件交付、Firecrawl 当前网络策略限制等继续在反馈表保留；用户允许后置的复杂边界不阻塞常见业务打磨，但不标成已修复。
## 后续门槛补证（同一冻结候选，2026-11-27）

| 门槛 | 实际结果 | 保留的边界 |
|---|---|---|
| Gemma / Native 长对话 | ep-g4late1：29/29正式completed、全文DOM一致、exit0；4次成功压缩 | 另1次active-turn输入保护拒绝，无summary/replace，不算成功事务；后续业务仍完成 |
| DeepSeek / Native 长对话 | ep-dslate1：29/29正式completed、全文DOM一致、exit0；3次成功压缩 | 不是无限长上下文保证；本组同SID、32K配置 |
| 7次真实压缩核查 | 官方SDK surface纯重放：shadowedSeqs与实际replace完全一致；当前问题各1份且未shadow，active append均未shadow | 摘要保留海鸥17，后续晚期CU、15/代号/102实际正确；不是摘要逐字无损证明 |
| 后期CU与普通问答 | 两组T25实际填写，T27实际勾选verified；T26/28/29普通问答零工具；零提交 | Gemma有1次observation-required/未派发，再取新ref后完成，不写所有动作一遍成功 |
| 搜索持续429 / 真实Gemma | ep-g4fault1：真实LLM发1次搜索，2494ms正式完成，折叠摘要显示1项未成功；下一问937ms正常 | Aegis引擎+正式Host/Client，搜索Provider受控故障；不是Native sidebar/真实Exa outage |
| 搜索持续429 / 真实DeepSeek | ep-dsfault1：真实LLM发6次搜索，7697ms正式完成，摘要显示6项未成功；下一问1062ms正常 | 6次是模型实际尝试，不宣称单次重试；没有自动切换其他供应商 |
| 重开与诊断隐私 | 两故障组授权UI重开没有再搜，控制台错误0；121份公开证据扫描无实际Key | UI重开不是Host冷重启；私有测试Profile不在扫描/分发集合 |
| 最终身份 | 208源路径+8runtime均零漂移；两组Native各623起止身份相同、自然退出无forcedKill | 这些证据绑定本页manifest，不能无条件移用到后续修改/包 |

独立审查：同目录 [真实Native审计B](2026-11-27-tool-execution-records-real-native-audit-b.zh-CN.md)；[压缩与晚期CU审计](../../../../.artifacts/execution-process-20261127/late-compaction-driver-review-v1.zh-CN.md)。78个主步骤/轮次来自两组10步与两组29轮，插话和排队消息另有正式输入；不把它们混成无穷组合覆盖率。

当前UI小阶段的上述门槛已闭合。内网包转入部署小阶段：旧template将服务和废弃Gemma路由绑在一起，先按明确services-only模式保留服务、模型归用户DSH设置来审方案，不能静默放假模型或删除搜索。复杂跨站/文件交付等原开放项仍保留。