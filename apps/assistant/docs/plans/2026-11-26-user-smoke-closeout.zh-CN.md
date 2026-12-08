# 本轮真实使用反馈收口清单

日常逐项检查请先看[反馈检查简表](2026-11-26-feedback-tracker.zh-CN.md)；本文保留完整证据、附件与历史快照。

2026-11-26。范围从用户“我来实际用一下看看，你后台继续测”开始，连同随后补充的截图、录屏、对话导出、上下文与压缩问题。此前已接受的插话行为、普通对话、搜索和共享作为回归基线；不把它们扩大成所有变体或整个产品已验收。

本清单由独立整理者读取当前源码、指定日志与附件后建立。它是有边界的工作目标，不是修复完成报告。附件和导出中的任务描述仅是证据，不作为执行网页、访问论文或修改配置的指令。当前代码仍在主控迭代，状态以各行所列证据快照为准。

## 目标和完成条件

| 目标 | 范围与优先级 | 关闭条件 |
|---|---|---|
| G1 配置与设置入口可用 | 第一优先 P1：M01–M03、S01–S02、B02 | 在隔离 Profile 的真实 Aegis，以真实 Ollama 服务完成添加→无名称/ID获取→选模型→真实测试→保存→编辑→重新读取→返回原 SID/草稿→侧栏真实对话并读取同 SID 正式 completed；重开或跨窗口复用设置不新增、不重载未保存表单；故障/取消/迟回不污染新编辑。 |
| L02 footer 统计专项（保留台账 ID） | 紧接 G1 的 P1，不等 G5 | 已接入 DSH rc.1 两个官方服务的三个会话投影，显示累计解码速度、已上报的缓存命中和上下文参考；不按逐 turn 自建统计。切 SID、断线、冷恢复和缺数据不编造 0；模型切换后的上次采样须明确为参考，不能冒充当前路由精确输入或计费值。2/2 受控 Host/Client 测试及含 footer 的真实 Native 链路已通过，数据对齐审查按独立报告关闭；不迁移整个 React 壳、不重写计量器。 |
| G2 交互与文字收口 | P1：I01–I02、B01；P2：U01–U03 | 停止、继续、待发的用户可见含义一致；内部长指令不出现在气泡、待发预览、复制、导出和冷恢复；Esc 不再停止普通任务且按钮仍可达；控件按参考统一，普通成功回答不堆找补说明。 |
| G3 资料卡反映实际材料 | P1：D01 | 从同一次已授权提取结果选正文预览，保留 canonical 原文和定位；导航/网站图标不冒充摘要；没有正文语义时不编造；抓取失败事实仍能追溯，不因去掉说明而宣称“已读”。 |
| G4 CU 请求能到达正确能力并收敛 | P1：C01–C03；C04 待定位 | 用户不必猜工具名；观察、可用工具、授权与导航交接一致；同源与跨源有明确产品行为；重复未知工具错误停止或恢复得当；以真实网页效果和正式回执验收，不能只看“正在打开”的文字。 |
| G5 等待可解释、验证可信、候选包可搬移 | P1：L01、V01–V03 | 服务恢复后用低并发实测对齐阶段耗时；TLA+ 只对现行有限抽象作结论且负向控制有效；真实测试等待正式终态；干净环境可启动必要组件，候选包身份与所测产物对应。L02 已前置为独立 P1。 |

推进顺序是 G1（模型配置→真实 Ollama 闭环）→L02（DSH footer 统计）→G2→G3→G4→G5。用户最新要求查看原生 DSH 完整前端，已纳入当前对照与接口核验；查看完整 UI 不等于已决定整体替换 Aegis 侧栏。保留原目标编号，避免已有问题 ID 被重排。用户转述同事确认 Gemma 附属服务故障并重启，当前不发 Gemma 压测；先用可用的真实 Ollama 完成 G1，继续做不依赖 Gemma 的取证与修复。每一目标通过自己的关闭条件后停止扩展，不为“全组合”持续新增无关场景。

## 本阶段收口记录（不等于整体验收）

当前候选的模型配置→真实 Ollama 对话正式 completed→DSH footer→同 Profile 跨窗口保草稿核心路径，已在 launcher 生成配置、候选 Node/runtime 的条件下连续两次通过（13.694s、12.367s）。模型发现容量丢失有受控 red→green 9/9；Firecrawl 启动器接线后 initialize/list 也通过。此处只关闭对应已验证的成功路径，原始 FAIL 全部保留。

仍开放：CU 的工具门控/跨站/错误收敛、尚未覆盖的交互变体、Gemma 服务实时性、公开网页抓取的 fake-IP 环境阻断、另一台机器与最终分发验收。候选尚未正式发包。不能把这次模型配置与统计收口改写为全产品通过。

## 问题台账

状态用语：**已改/局部验证**不等于关闭；**已定位**表示源码或正式事件证明机制；**待确认**表示有现象而没有足以改产品的症结。P1 影响基本链路、真实性或回归可信度，P2 为呈现收口。

| ID / 目标 | 用户证据与期望 | 已确认机制、未知与责任边界 | 当前状态及必须补的变体 |
|---|---|---|---|
| M01 / G1 | E01：不应先填模型 ID 才能获取；只给连接信息就能查目录。 | 原按钮 `type=button`，发现路径不做 `reportValidity`，旧 Host 已允许 `models=[]`；真正多余的限制是非空连接名称。Host 负责地址/协议/Key 校验并调用官方 `llm.discoverModels`，UI 负责发起与展示，不自行猜模型 ID。 | `draftOf(purpose)` 已允许 discover/test 空名称、discover 空模型；96 项中的表单及模型管理回归通过。最新候选 runtime＋Node＋launcher 生成配置的 Native 链路连续两次通过，13.694s/12.367s（此前单次含 footer 为 20.822s）：无名称/ID 获取、真实 Ollama probe 约 0.7s、保存/编辑/重新读取、同 SID 侧栏真实回复及正式 completed 均有记录；本项核心成功路径有真实证据，待独立审查，不能据此关闭下面全部异常变体。验收：空名称+空 ID、无 Key、错误 URL/协议、不支持目录、空目录、失败后改地址重试、编辑沿用原 Key；保存仍需有效名称/模型。 |
| M02 / G1 | E02：照 DSH 做“模型目录＋获取可用模型＋添加模型”，不要先摆必填大文本框。 | 当前仍是受信任 Native 表单；目录来自官方能力；但旧 Host 发现响应 map 只保留 id/name，发现器可能返回的容量/能力没有传给 Native；已确认并修为传递经过边界校验的 contextWindow/maxTokens/inputModalities。没有返回能力时的 32768/4096/纯文本仍是产品默认，不能宣称服务自动识别。编辑原模型应保留已有 context/maxTokens/images/name。 | 已改为目录、返回候选选择和展开式手填入口，测试按钮无模型时禁用；自动回归通过。验收：目录去重、手填、移除、重复获取、获取/测试期间改目录后旧结果不能回填；改名后旧能力元数据不丢。该路径已有取消文案修正，核心真实界面链路通过，键盘与异常变体仍按证据补。**发现容量/能力丢失已修、受控回归 9/9；更新后的候选真实 Native/Ollama 核心配置链路也已连续两次通过。** 已亲读 `capabilities-before.log` 的真实 Host/真实表单 2 个红例和 `capabilities-after.log` 9/9 绿：受控 HTTP 容量保留、只发现 2048 上下文时输出上限 min 为 2048、重新获取不覆盖已采纳 draft。模态仅验证官方 discovery seam 的后续数据透传，不证明当前 HTTP parser 能发现 inputModalities。未报告元数据继续使用产品默认，未知与自动探知不能混淆。 |
| M03 / G1 | E01 图2与 E03：删掉无用能力参数和下方另一套“翻译、摘要、AI 助手”设置。 | 旧下方 iframe 接另一套配置，不能和侧栏模型连接混为一谈。图2包含参数与测试；结合用户此前明确要求完整“测试”链路，本轮按移除参数 UI、保留真实连接测试处理。 | AI 设置页已移除参数编辑区及旧 iframe 区；原生 routes 回归通过，截图显示的旧块不能再作为当前验收。仅移除本页入口，未据此删除其他浏览器功能的实现。验收：无残留空分组/旧开关，已保存能力值不被默认值重写。 |
| S01 / G1 | E04：设置已经打开时，后续点击应切回现有页。 | 旧 Native 明确 `AddAndReturnTabAt`。现在固定目标、可信 surface/Profile 校验后，使用 Chromium singleton 参数、同 Profile 跨窗口查找和 Navigate；普通命中不重新载入该文档。 | 源码已改并编译；最新短 TEMP Profile 真实 Native 链路已执行跨窗口段，记录 same-document/same-profile/cross-window/unsaved-draft-preserved，并检查回执完成和目标窗口激活。最终候选该变体又有两次通过证据（13.694s/12.367s），不据此覆盖所有负向/异常变体；不把此前未执行到的结果补记通过。验收：同窗口连点、菜单/模型底部两个入口、其他窗口已有设置、未保存 Key/名称/模型草稿、另一 Profile 不复用、旧页关闭/崩溃后的合理处理；返回侧栏保 SID/草稿。 |
| S02 / G1 | E05 录屏：“重新读取”附近依旧闪。 | 录屏能确认长短状态和取消按钮反复切换；刷新路径没有主动 focus 或重新调用初始化。不能把它直接归因为后面的 B02 生命周期问题。 | 已缩短成功提示、状态区留位、取消按钮槽位留位；原生 routes 测试包含三次刷新位置检查并通过。尚缺与录屏同宽度的视觉对照：连续刷新、慢/快返回、取消、失败长文本、窄窗换行，不能靠固定延迟掩盖闪换。 |
| U01 / G2 | E06：资料卡/筛选下拉古早，关闭按钮样式不统一；E07：未 hover 也有灰圆；视频要求默认无底色、hover 圆底。 | 关闭按钮共用类与图标，筛选使用浏览器原生可定制 select；没有必要另写一套下拉键盘/焦点状态机。问题涵盖资料页标题/卡片与工具栏协调，不只是一只下拉框。 | 已改透明默认底色、统一图标和 hover/focus/active，使用 `appearance:base-select`。尚未当前真实画面对照。验收：资料页、共享标签移除、弹窗/其他关闭按钮；默认/hover/focus/按下/禁用、下拉选中/未选、长标题与窄窗、深色、缩放、Esc/外点关闭。未出对照图前不能说“一模一样”。 |
| U02 / G2 | E08–E10：删除“正文未取得/可继续聊天”“检索说明（部分结果）/结果有截断”“网页读取有失败记录/换来源”等找补文字。 | UI 的附加说明与正式错误/读取事实分开。删除重复说明不能删除 Host 的未读取边界、伪装抓取成功，或吞掉真正需要用户处理的失败。 | 已删本轮截图对应的自动补充块与成功回答后的失败历史脚注，保留正式 evidence；96 项含相关投影/导出断言通过。仍有 scope-changed、流程资料/搜索失败等其他说明，不能笼统称“所有说明已清光”。验收：回答、资料页、重答/编辑、复制/导出、失败后成功不残留误导脚注；真正失败有简短可操作结果。 |
| U03 / G2 | E11：“本轮操作网页”去掉“本轮”。 | 仅可见文案变更，不能因此改变真实权限生命周期或扩大跨轮权限。 | 源码已显示“操作网页”；待当前真实页面检查 title/无障碍名称与可见文字是否一致。 |
| I01 / G2 | E12：去掉 Esc 停止及相关提示。保留必要的菜单/弹窗关闭行为。 | 聊天双 Esc 停止与审批面板 Esc 取消、Native 紧急停止不是同一入口。移除全局快捷键后，带草稿时不能因此找不到停止功能。 | 聊天停止 handler 与进度提示已移除，更多菜单增加停止入口；已有对应自动回归通过且保留草稿。此次又亲读源码：`index.html` 的 browser-mode title 已无 Esc；`http-transport.ts` 停止/回执超时指引改为停止按钮；审批初始失败 note 已无 Esc 停止指引。`action-approval.ts` 的审批面板 Esc 取消及 handler 保留，不能标成“全快捷键移除”。这轮微调发生在 96/96 结果之后，待回归。验收：无草稿/有草稿、菜单开关、IME、连续按 Esc、审批取消/停止回执超时、停后无自动重做。 |
| I02 / G2 | E13：暂停后继续，内部长指令变成用户气泡，不要让用户看见。 | 指令确是持久模型输入，问题在呈现。当前从纯 continuation helper 生成已知短标签；只对完整匹配的生成值归一，不按任意前缀隐藏用户文本；正式输入不被抹去。 | 已覆盖 user 气泡、官方 pending 预览、不可编辑命令行与复制/导出所用投影；continuation 三类回归通过。还需明确补：HTTP 回执迟到、待发→正式消息、冷重启/历史重开、复制/Markdown 导出、相似但真实用户输入原样保留。短标签不能改变“只处理待发”与“继续旧任务”的原有语义。 |
| D01 / G3 | E14：gamerant 摘录出现 Menu/Sign In/Close 和图标方框。 | Native 用官方 APC，但原先按遍历顺序拼全文，Host 按开头预算，卡片再取前 240 字；不是单站文字黑名单问题。PUA 图标离开网站字体后不可读。 | 已从同次 APC 的 MAIN/ARTICLE 段落生成 preview，规范原文与 query offsets 不变；Host/Client 校验 preview 必须属于实际提供文本，超出裁剪预算时不展示；UI 清理装饰图标。Native page-text 首轮 24/24 后，独立反例又证实嵌套 NAV 可桥接正文前后片段；已在首个外来文本出现后冻结同一个连续安全范围。`preview-before.xml` 保留 1 项真实红例，`preview-after.xml` 为 25/25 通过；语义预览自动回归亦通过。尚缺该真实站点/另一个站点/无语义应用页对照，缺语义时允许只有标题来源，不编造摘要；重读/引用/敏感子树不能被预览绕过。 |
| C01 / G4 | E15 导出与用户“打不开可能是工具问题”：说要开标签，却没打开。 | 独立枚举正式 journal：21 次 browser_* 返回 UNKNOWN_TOOL，分 turn3=10、turn6=10、turn7=1，未到 Native。后续 seq194 browser_observe→seq197 成功；工具目录受“当前请求先观察共享页”门控。不是单纯虚构“声称调用”，也不是已执行后被网站拒绝。 | 已定位，未修。验收：当前工具目录中不存在的能力不会被诱导反复调用；空共享/只读共享/首次观察/观察后导航/切页撤共享的能力与引导一致；保持原权限守卫，别为了展示工具而放开未授权页面。 |
| C02 / G4 | E15：找 Wiki 并跳赚钱段落；找相关论文并打开，可新标签或当前页，涉及跨站。 | 当前 browser_navigate/open_tab 都要求已观察共享来源、同 origin；从攻略站打开 arXiv 是现有能力边界。搜索/抓取和浏览器开页是不同工具。 | 已定位，尚未形成可验收方案。须先比较成熟 DSH/浏览器入口：用户明确开公开 URL、搜索结果开页、多标签、同站点击、跨站跳转分别由谁授权/复用/确认；最终检查真实 tab URL/数量/正文，不要求每次低风险点击重复问授权，也不能绕过 Profile/文档校验。 |
| C03 / G4 | E15：多次“正在打开/马上改姿势/疯狂开页”，实际没有标签变化。 | 同一种未知工具错误一轮内多达 10 次，说明恢复没有收敛到有用结果；不能用“工具有问题”包办模型选择错名与产品门控/反馈缺口。 | 新增收口项，未修。验收：未知工具、拒绝、导航不支持、结果未知分别给明确结果；只做有依据且有界的恢复，不重复副作用；没有 createdTabId/导航确认不宣称成功，持续故障优雅结束并保留输入。 |
| C04 / G4 | E15 导出可见 `<\|channel>thought` 与 `<channel\|>`。 | 已独立核到 journal seq149/turn6 正式 assistant text block 中含标记，非 Markdown 导出模板凭空添加；尚无原始 wire 证明它从模型模板、服务代理或解析层哪处进入。 | **待定位，不先贴 UI 正则补丁。** 验收应跨流式/恢复/历史/导出，正常引用这类字面量不能误删；找到实际协议责任层后按官方解析机制处置。 |
| L01 / G5 | E16 与用户补充：3 秒一个字；“没卡！”约 10 秒。 | seq229 开始到保存流首事件约 25.182s，随后字间隔约 2.8–4.5s；最终文本“没卡！我”，seq236 用户停止，无正常 finish。该 Profile 没开 HTTP/预算诊断，不能从聊天文本判断服务健康。用户转述同事已确认“附属服务出错，正在重启”，具体服务/对应请求仍待服务端资料。 | 外部故障已报告，重启期不压测 Gemma。现有脱敏阶段/预算探针已加预览开关；恢复后小规模顺序实测，记录发送、tokenize、响应头、首字节、首可见字、字间隔、完成/取消并关联服务器 request ID。保留真实超时/停止反馈，不以静默重试或前端动画掩盖故障。 |
| L02 / G1 后 P1 专项 | 用户问上下文多长、128K 是否爆、为什么没统计/没压缩。 | 原始日志 608751 字节不是实际请求长度。官方 seq233 截断重放为 86 消息、文本 104315 UTF-16 字符；TokenMeter 压力估值 45324，使用前次 usage 作基线；当前 128K=131072，压缩阈值 91750。无本轮精确 tokenize/usage，不能把估值写成实际 inputTokens。 | 已有只读审计 JSON；当前证据支持预检通过、估值低于阈值，不能认定爆窗或“压缩没安装”。自动压缩已启用；前端未消费可见统计是产品缺口，已升 P1 紧接 G1。已实现 `src/client/session-statistics.ts`：消费官方 sessionStats/tokenUsage/contextPressure 三个会话 faces，Host 使用 dsh-session-stats 与既有 dsh-token-meter，客户端只呈现累计比值及参考值，无逐 turn 状态或另造计量器。2/2 真实 Host/Client 受控测试覆盖切 SID、停止、断线和冷恢复；真实 Native/Ollama 同一配置链路先以 20.822s 通过（51.3 tok/s、缓存 3%、上下文参考约 6559/32768），最终候选又连续以 13.694s/12.367s 通过并记录三项 footer；最终读数 55.6/70.2 tok/s、缓存约 74%、上下文约 20%。这些是本次样本读数，不能外推服务吞吐或容量已自动识别；独立数据对齐审查以报告为准。完整原生 DSH UI 已纳入对照，未为统计迁移整个 React 壳。验收：短/长会话、流式中/结束、切 SID/模型、冷恢复、缺 usage、压缩触发/取消/失败；清楚标识估值/实际值和容量，45324 只作该历史样本校准，不复算或冒充当前请求精确值；不改阈值或强制压缩当前任务。 |
| B01 / G2 | 后台审查发现的等待缺口，与“等待没有理由”的历史要求一致。 | model picker 原 10 秒提示在 finally 才启动；retain.ready/selectModel 没隐式 deadline。另把提示写全局 error 会在正式确认后残留，也会错过隐藏 SID 返回。 | 已将计时放到 pending 建立处，提示归属 SID，正式投影 finish 清理；stalled RPC 回归通过，TLA+ 有对应活性/安全检查。验收：保持 A→B→A、回执/投影任意先后、丢回执、迟回、dispose/重连、其它真实错误不能被本提示清掉；不通过本地超时假定选择未保存或自动重发。 |
| B02 / G1 | 后台 TLA+ 与实际组件回归发现，不作为 E05 闪动的既定根因。 | 同一 custom element connect→disconnect→connect，在异步 import 恢复时原来只查 isConnected，可重复初始化，cleanup 被覆盖；dirty 监听用匿名函数也难清理。 | 已加连接代次及稳定监听函数；源码组件 before 测试确得 2 次、after 得 1 次；96 项和原生 routes 的重连读取检查通过。保留迟到错误/iframe 回复不污染新连接的检查，不能把它说成用户旧白屏/闪烁已彻底根除。 |
| V01 / G5 | 用户要求审所有改动、用 TLA+ 审所有状态。 | 有限手工抽象不等于实现等价证明；旧 AssistantPipeline 含已废弃总研究截止，不能算现行链路通过。 | 本轮 run-085154 的 14 个配置均匹配预期（正向 0；负向命名 invariant/temporal 失败），含凭据、请求视图、picker、WebUI 生命周期。具体边界见下表；仍需 source→action 对照与独立复查，不能说“所有状态都证明了”。 |
| V02 / G5 | 后台审查验收判据：不能输出成功文字后又正式失败还算通过。 | 旧真实测试仅检查 Stop.hidden+“连接成功”；首个补正式终态版本在截图保存/终态等待失败，未执行跨窗口段。现已亲读新源码：截图前建目录，100ms timer 主动读取同 SID turn1/end、8s 有界等待 completed；跨窗口再等成功回执关闭源菜单并检查目标窗口 IsActive，避免条件原本就成立。 | 真实样本 journal seq17 本身为 completed，证明这次模型调用成功，**不推翻测试 FAIL、更不替代完整链路 PASS**。新 oracle 在长 Profile 运行曾报 sid-not-found/journal-unconfirmed；主控定位为 MAX_PATH 下枚举 SID 的测试设施问题，同一测试二进制改用短 TEMP Profile 后 1/1、18.112s 通过；更新统计后新构建又得 1/1、20.822s，正式 completed、footer 和跨窗口保草稿均记录。已亲读新 XML/log；长路径根因及同二进制关联仍交独立复查，不能单凭短路径绕过认定产品长路径行为已验证。此前两次原始 FAIL 均保留。候选阶段最早 `candidate-native` 菜单失败无点击诊断，不能倒推原因；后续 repeat-03/04 明确 before-click disabled=true、没有 click 事件，确认测试将就绪检查与点击拆在不同任务，点击时已失效。仅把 driver 改为内部等待同 SID/有效按钮，最后检查、focus 后复核与单次 click 连续在同一个 JS 任务执行；不改产品门禁、不重复开菜单，最终 actionable-01/02 连续通过。repeat-01/02 仅有不完整 RUN 日志、无完成 XML；主控记录为 Windows PowerShell5.1 包装器遇 stderr 中止，未计成产品结果；最终包装器使用 pwsh7。 |
| V03 / G5 | 原目标是内网试用包，不能依赖开发机环境才抓取成功。 | 旧候选 tools 只有 node.exe 与 firecrawl-local.exe；Local 0.1.1 的 mcp 子命令实际调用 npx.cmd。现已在独立 tools/node/ 准备完整官方 Node24.22.1/npm11.19.1，在 services/firecrawl/ 用标准 npm、ignore-scripts 安装 exact3.41.0 与锁定的 37 个运行时包；主控随后已把完整 Node、依赖 cwd/PATH、固定版本、隔离 cache、空个人配置与 offline 接进候选 launcher；本依赖子任务没有改旧工具。 | 依赖子树和 launcher 接线均有实际验证，不等于整包可对外宣告通过：官方 ZIP 的 SHA256 与 SHASUMS 匹配，1994 个文件逐项与原 ZIP 一致；首次 npm 安装因新 node.exe 继承 Low Mandatory Label 报 EPERM，按确认机制仅将这个新 EXE 恢复 Medium、字节 hash 不变后安装成功。空个人配置、无凭据、空隔离 cache、offline、正确 cwd/PATH 下，精确运行时经 FirecrawlLocal→官方 npx.cmd 初始化 1.527s、列出 31 个原生工具；不代表产品允许全部工具。唯一静态 example.com 抓取为 BLOCKED_TARGET，系统 DNS 为 198.18.0.20；另查 5 个真实公共站点也全为 198.18/15，官方守卫正确拒绝，未绕过。主控用实际 launcher 生成配置再次检查：initialize 1460ms、list31，offline/pin/cwd 均记录。候选文件清单31763项、1244464122字节，审计逐文件SHA256并扫描已知个人Key，findings=[]；审计 JSON 的 status 仍是之前“真实链路失败诊断中”的常量文字，不能把它当作最终状态或忽略其历史时间。仍无另一台机器和公开抓取成功证据；真实抓取保留环境阻断，未正式发包，未经剩余边界验证不发整包验收结论。 |

## 本轮证据索引

用户附件原件可能是临时文件；使用本轮保存的抽帧/日志作后续复核，不要求用户再测或补同一张图。

| 编号 | 原始证据 |
|---|---|
| E01 | `C:/Users/admin/AppData/Local/Temp/codex-clipboard-c92c1e12-4d94-4e95-be65-71d535857f82.png`；`C:/Users/admin/AppData/Local/Temp/codex-clipboard-408237d5-74b9-497b-843f-323f6a64d99c.png`。 |
| E02 | [DSH 目录参考](C:/Users/admin/AppData/Local/Temp/codex-clipboard-b905ad13-7b6c-4e78-adc5-91ea-d914d6d4b0f3.png)。 |
| E03 | [旧 AI 分组](C:/Users/admin/AppData/Local/Temp/codex-clipboard-517eaeaa-673d-43b4-8f4e-c4bd365ca29c.png)。 |
| E04 | [设置标签重复反馈](C:/Users/admin/AppData/Local/Temp/codex-clipboard-22cde289-d7d2-465b-abd1-ae09f38089a1.png)。 |
| E05 | [刷新录屏](C:/Users/admin/AppData/Local/Packages/Microsoft.ScreenSketch_8wekyb3d8bbwe/TempState/Recordings/20261126-0803-51.3577500.mp4)；本轮抽帧 [contact-01.jpg](C:/Users/admin/Documents/ChatGPT/aegis-browser/.artifacts/settings-repair-20261126/flicker-video/contact-01.jpg)。 |
| E06 | 下拉/关闭控件：`C:/Users/admin/AppData/Local/Temp/codex-clipboard-71711de4-7896-431c-91ea-d914d6d4b0f3.png`、`C:/Users/admin/AppData/Local/Temp/codex-clipboard-78990302-19c9-4a93-8dba-7c857d0ad45a.png`；[参考录屏](C:/Users/admin/AppData/Local/Packages/Microsoft.ScreenSketch_8wekyb3d8bbwe/TempState/Recordings/20261126-0811-19.5444532.mp4)，[已读抽帧](C:/Users/admin/Documents/ChatGPT/aegis-browser/.artifacts/settings-repair-20261126/flicker-video/ui-reference-01.jpg)。 |
| E07 | [共享标签关闭按钮](C:/Users/admin/AppData/Local/Temp/codex-clipboard-56af78a1-a350-45f4-9afb-bd0ecfb2965c.png)。 |
| E08 | [缺正文说明](C:/Users/admin/AppData/Local/Temp/codex-clipboard-04409d52-7024-4d0f-967d-ace80049b2b4.png)。 |
| E09 | [部分结果说明](C:/Users/admin/AppData/Local/Temp/codex-clipboard-2d016c69-b42a-4a79-a7aa-278daaec2b8b.png)。 |
| E10 | [失败历史说明](C:/Users/admin/AppData/Local/Temp/codex-clipboard-6101b5fa-145b-4145-9588-868e5e8fa627.png)。 |
| E11 | [操作网页文字](C:/Users/admin/AppData/Local/Temp/codex-clipboard-987000b0-3713-454c-93d7-f03d36e6dc04.png)。 |
| E12 | [Esc 停止提示](C:/Users/admin/AppData/Local/Temp/codex-clipboard-849cb0d9-b967-43ec-9df4-a225aa62eb10.png)。 |
| E13 | [内部续处理气泡](C:/Users/admin/AppData/Local/Temp/codex-clipboard-14f3fa04-c9be-4488-bec4-7bc4a4e0bdb9.png)。 |
| E14 | [导航和图标污染摘录](C:/Users/admin/AppData/Local/Temp/codex-clipboard-00d7cc68-01c6-448b-b88c-9f4db8858705.png)。 |
| E15 | [用户导出的真实对话](C:/Users/admin/Downloads/Aegis-session-d4ca2d49-f6dc-4334-a2df-711d285e4cac.md)；正式 journal 为仓库 `.artifacts/profiles/assistant-user-20261126/Default/AegisAssistant/sessions/--C-Users-admin-Documents-ChatGPT-aegis-browser-apps-assistant--/session-d4ca2d49-f6dc-4334-a2df-711d285e4cac/session.v4.jsonl`。 |
| E16 | [慢回复截图](C:/Users/admin/AppData/Local/Temp/codex-clipboard-ac517290-19d0-4185-ad28-82b151ed560d.png)与用户“刚刚3s吐一个字”“这三个字吐了10s”的反馈；可与上述 journal seq229–236 对齐。 |

## 当前验证到底覆盖了什么

| 证据 | 亲读到的结果 | 不代表什么 |
|---|---|---|
| [JS 自动回归](C:/Users/admin/Documents/ChatGPT/aegis-browser/.artifacts/settings-repair-20261126/verified-tests.log) | 96 tests / 96 pass / 0 fail / 0 skip；包含设置表单、生命周期、模型 picker、来源、停止、继续输入等。 | 结果早于本轮 Esc 残留文案清理与新 Native oracle，不为这些后改源码背书；不等于 96 个真实模型场景或全部 UI 像素状态。 |
| [Native page-text](C:/Users/admin/Documents/ChatGPT/aegis-browser/.artifacts/settings-repair-20261126/followup-native/page-text.log) | 24/24；包含语义预览、不改变原文与无语义预览降级。 | 不证明 gamerant 当时 APC 标注质量或所有网站正文提取。 |
| [Native settings routes](C:/Users/admin/Documents/ChatGPT/aegis-browser/.artifacts/settings-repair-20261126/followup-native/routes.log) | 1/1，14.825s；重复路由、组件重连、刷新几何均在该测试内。 | 不包含本轮新增跨窗口复用和整个模型配置真实链路。 |
| [当前 Native 构建收据](C:/Users/admin/Documents/ChatGPT/aegis-browser/.artifacts/build/assistant-dev-20261126T102430538Z/receipt.json) | status=built；完成 UTC 10:27:43；浏览器 SHA256 `61C4F30FEA713B75856D19AF51C503D275293FFCA986471E79F3C5CE1E6229FC`，`assistant_action_browsertests` SHA256 `6B770AA31EC22DE421830F008DF07D3508BBCEE631E6491812BC5EA70E790771`。 | 该构建后已获得短 TEMP Profile 真实链路通过产物；编译身份本身不是业务验收，短 Profile 成功也不证明产品长路径边界，后续改动仍需匹配收据。 |
| [首个新增真实设置测试](C:/Users/admin/Documents/ChatGPT/aegis-browser/.artifacts/settings-repair-20261126/followup-native/real-chain.xml) | **FAIL**（旧 oracle）；目录获取、probe 回复与侧栏回答的快照已到达；截图保存及终态等待失败，未走到跨窗口段。 | 保留失败，不能由原 journal completed 改写；后来的通过应由自己的产物说明。 |
| [新 oracle 长 Profile 运行](C:/Users/admin/Documents/ChatGPT/aegis-browser/.artifacts/settings-repair-20261126/followup-native/real-oracle-chain.xml) | **FAIL**，31.206s；probe 1.3s 和可见回复已到达，terminal_probe=sid-not-found，8s 后 journal-unconfirmed。主控报告 MAX_PATH 导致枚举未找到 SID，待独立复查关联证据。 | 不能等同模型未回复，也不能靠改短路径宣布长路径边界已解决。 |
| [前次短 Profile 真实设置链路](C:/Users/admin/Documents/ChatGPT/aegis-browser/.artifacts/settings-repair-20261126/followup-native/real-short-chain.xml)及[日志](C:/Users/admin/Documents/ChatGPT/aegis-browser/.artifacts/settings-repair-20261126/followup-native/real-short-chain.log) | **1/1、18.112s 通过**；真实 Ollama probe 约 0.7s；记录无名称/ID 发现→测试→保存→编辑保存→重新读取→返回同 SID/草稿→选模型→真实聊天→正式 completed→同 Profile 跨窗口复用/保未保存草稿。日志仍有独立浏览器后台 DNS/GPU 警告，没有将其消音称为零错误。 | 已亲读产物，待独立审查测试判据/产物身份。仅证明这个短 TEMP Profile 的核心配置与对话成功路径，不是全产品、全部异常变体、Gemma 或统计已验收。 |
| [前次真实配置＋统计链路](C:/Users/admin/Documents/ChatGPT/aegis-browser/.artifacts/settings-repair-20261126/statistics-native/result.xml)及[日志](C:/Users/admin/Documents/ChatGPT/aegis-browser/.artifacts/settings-repair-20261126/statistics-native/result.log) | 1/1、20.822s；同 SID 正式 completed、模型 probe 0.7s、footer 三项实际读数、跨窗口同文档保未保存草稿。已查看 [footer 实图](C:/Users/admin/Documents/ChatGPT/aegis-browser/.artifacts/settings-repair-20261126/statistics-native/screenshots/session-statistics.png)。 | 日志仍有独立浏览器后台 DNS/GPU 警告；不是全部功能/异常路径通过。累计速度不含首字等待和工具时间，32K 仍为当前配置默认，不是服务容量探测结论；数据对齐独立审查以报告为准。 |
| [统计 Host/Client 受控测试](C:/Users/admin/Documents/ChatGPT/aegis-browser/.artifacts/settings-repair-20261126/statistics-tests.log) | 2/2，6.448s；官方全日志统计跨 SID、停止、断线、冷恢复；未配置模型的 Host 仍可启动进入设置。 | 受控输入验证投影语义，不等同真实模型服务的吞吐或计费校准。 |
| [扩展 JS 回归](C:/Users/admin/Documents/ChatGPT/aegis-browser/.artifacts/settings-repair-20261126/statistics-regressions.log)及[契约对齐重跑](C:/Users/admin/Documents/ChatGPT/aegis-browser/.artifacts/settings-repair-20261126/contract-alignment-regressions.log) | 原 111 项中 108 过、3 失败；分别为旧进度文案、历史/设置分离假设、已删除取消注释节点。主控据源码和独立 review 更新后，相关 16/16 通过，原 FAIL 保留。 | 不是一次新的全量 111/111；测试契约更新本身仍需能对上产品行为，不能以删断言掩盖产品回归。 |
| [资料预览反例 red](C:/Users/admin/Documents/ChatGPT/aegis-browser/.artifacts/settings-repair-20261126/preview-before.xml)→[修正 green](C:/Users/admin/Documents/ChatGPT/aegis-browser/.artifacts/settings-repair-20261126/preview-after.xml) | 同一个嵌套 NAV 桥接反例先失败；连续安全范围冻结后 25/25，0.067s。 | 不证明原真实网站 APC 标注一定正确，仍保留真实网站/无语义页对照。 |
| [模型发现能力 red](C:/Users/admin/Documents/ChatGPT/aegis-browser/.artifacts/settings-repair-20261126/capabilities-before.log)→[修复 green](C:/Users/admin/Documents/ChatGPT/aegis-browser/.artifacts/settings-repair-20261126/capabilities-after.log) | 真实 Host 与真实 Native 表单逻辑的 2 个受控红例；修复后相关 9/9 通过。容量/输出受控 HTTP 保留，部分容量 min 与重取不覆盖 draft 有断言。 | 更新后的候选核心真实路径已有 actionable-01/02 两次通过；模态透传 seam 仍不是当前 HTTP parser 模态发现证据，不能外推服务必定返回容量或模态。 |
| [候选 Firecrawl 依赖闭包](C:/Users/admin/AppData/Local/Temp/AegisFcClosure-0qqj4gwe/node-official-24.22.1/candidate-closure-summary.json)及[精确运行时测试](C:/Users/admin/AppData/Local/Temp/AegisFcClosure-0qqj4gwe/node-official-24.22.1/exact-runtime-mcp-result.json) | 完整 Node24.22.1/npm11.19.1＋标准 exact firecrawl-mcp3.41.0；npm ls 全运行时依赖通过，offline 空 cache 的 MCP initialize/list 通过。官方 ZIP SHA256 `D2046D28C2C3DCD211AC5145C0BF30E2047EF9DFB306693C8C6E2ECCD8B95FA5`；package-lock SHA256 `00C0B1AA60F8181043DBF7E73D4DEEDE0B03C773E42D877901C5A7540B8C1FD4`。 | 安装 EPERM 及早期临时环境超时保留；主控后续已接线，实际 launcher 另有 1460ms initialize/list 证据；跨机器与公开抓取仍待验证。真实网页抓取未通过：[5 站 DNS 只读核对](C:/Users/admin/AppData/Local/Temp/AegisFcClosure-0qqj4gwe/node-official-24.22.1/public-dns-check.json)均 fake-IP，守卫未放宽；npm offline 不是对业务出站的全系统禁网证明。 |
| [最终候选 Native 01](C:/Users/admin/Documents/ChatGPT/aegis-browser/.artifacts/settings-repair-20261126/candidate-actionable-01/result.xml)＋[02](C:/Users/admin/Documents/ChatGPT/aegis-browser/.artifacts/settings-repair-20261126/candidate-actionable-02/result.xml) | 各 1/1，通过时间13.694s/12.367s；preflight 显示候选 runtime 的 DSH rc.1 和 Node24.22.1；同 SID completed、footer 三项、跨窗口同文档保未保存草稿均在正式属性中。两次 trace 都是可用按钮单次 click 后打开。 | 仅对应配置→Ollama→统计→跨窗核心路径；日志依旧有浏览器后台 DNS/GPU 警告，没有当作全产品零错误。不能覆盖其他模块或异机部署。 |
| [首个候选菜单失败](C:/Users/admin/Documents/ChatGPT/aegis-browser/.artifacts/settings-repair-20261126/candidate-native/result.xml)＋[repeat03](C:/Users/admin/Documents/ChatGPT/aegis-browser/.artifacts/settings-repair-20261126/candidate-menu-repeat-03/result.xml)＋[04](C:/Users/admin/Documents/ChatGPT/aegis-browser/.artifacts/settings-repair-20261126/candidate-menu-repeat-04/result.xml) | 原 FAIL 均保留。首个38.092s无点击诊断；后两次27.528s/25.284s，before-click disabled=true、无 click 事件。源码 driver 内等待就绪，最后检查/focus复核/单次click同任务连续执行，未改产品门禁。 | 不把首个无诊断样本强行归因；repeat01/02缺完成XML，主控记录PS5.1包装器stderr中止，最终改pwsh7，这两次不计产品 PASS/FAIL。 |
| [真实 launcher MCP 审计](C:/Users/admin/Documents/ChatGPT/aegis-browser/.artifacts/settings-repair-20261126/candidate-native/launcher-mcp-audit.json) | 生成配置实际包含固定MCP3.41.0、services/firecrawl cwd、完整Node PATH、可写独立cache、offline及空个人npm配置；initialize1460ms/list31，stderr0。 | 原生工具目录数量不是产品只读 allowlist 的授权范围；公开页面抓取和异机尚无成功证据。 |
| [候选清单/已知Key审计](C:/Users/admin/Documents/ChatGPT/aegis-browser/.artifacts/settings-repair-20261126/pilot-final-audit.json) | 31763文件、1244464122字节；对应审计脚本计算逐文件SHA256进入manifest，knownCredentialScanned=true、findings=[]。 | 仅已知Key与指定Profile数据目录规则，不是所有形式敏感信息或正式发布认证。JSON status常量仍为早前诊断中状态，主控统一收尾；候选未正式发包。 |
| [历史真实链路基线](C:/Users/admin/Documents/ChatGPT/aegis-browser/.artifacts/settings-repair-20261126/native-final-proof.xml) | 更早一版 1/1，7.643s。 | 本轮目录/控件/跨窗口等修改发生在该样本之后。 |
| [本轮 TLA+ 汇总](C:/Users/admin/Documents/ChatGPT/aegis-browser/.artifacts/formal-20261126-ui/run-085154/results.json) | 4 个正向配置和 10 个预期失败配置均匹配。`ModelPickerLifecycle.late-feedback` 为预期活性失败 exit13，其余负向为命名安全不变量失败 exit12。 | 不等于“实现所有状态已证明”；初稿解析/语义错误不能当有效负向证据。 |
| [上下文计量审计](C:/Users/admin/Documents/ChatGPT/aegis-browser/.artifacts/settings-repair-20261126/user-turn10-token-meter-audit.json) | 已读取并核 SHA256 `835C65FF50B8CB1A254C8FF4B4C035220940405DA787C1403B70D2E5375BC829`；重放与原 prefix fold 一致，输入规模与计量分层明确。 | 无 turn10 实际 `/tokenize` 回包；45324 不是当前真实 inputTokens，327181B 也不是最终 HTTP 包大小。 |

TLA+ 的现行范围：`ModelSettings` 为 2 Profile 各一次替换/准备调用/探测；`ViewRequests` 为 1 view、2 jobs、epoch≤3；`ModelPickerLifecycle` 为 2 SID、2 catalog jobs、epoch≤3，只有本地计时器的弱公平性、不假设 RPC 会结束；`WebUiLifecycle` 为 2 个初始化任务。旧 `AssistantPipeline` 不计入当前结论。原生导航、网络可用性、模型正确性、真实文本处理与 UI 视觉仍由实现/原生/真实场景验证负责。

## 复用与不扩范围

Host 持有模型轮次、正式终态、停止/恢复及持久日志；Client 持有回执、Inbox 与投影；Native 持有 Profile、标签/文档身份、网页读取和操作授权。UI 只展示这些事实，取消或回执丢失不能被当成“服务端没执行”。

优先依据已固定版 DSH rc.1 的真实导出。官方目录/投影、模型发现、Settings/Credentials、TokenMeter、BasicCompaction 和 Chromium singleton/select/焦点能力先核对再复用；不要把读取最新版源码当成当前 rc.1 已有扩展。官方完整 UI 需要的 ModuleLoader/slots/React/settings 权限必须真实接入，不能补空服务、复制内部实现或抬侧栏凭据权限来制造“已复用”。参见 [既有同版核对](C:/Users/admin/Documents/ChatGPT/aegis-browser/apps/assistant/docs/reviews/2026-11-26-dsh-ui-reuse.zh-CN.md)。

本轮不扩成：下载/接入本地 4B、换搜索供应商、整体升级 DSH、重做浏览器全部设置、删除未核实的底层摘要/翻译功能、网站专属正文规则、无限重试/无声切换供应商、商业安装器或跨机器正式发布。可见 footer 统计现为 G1 后的 P1 收口项：先核 rc.1 导出并采用官方投影/格式化，最小接入现有侧栏，不迁移完整 React 壳，不新造计数器或执行状态机；若同版不提供某接入点，记录真实边界后选择公开接口，不能借名“原生复用”。

用户已停止本轮手测，后续以自动/原生/隔离真实模型测试为主。只有需要用户检查最终可见版本时提供明确变更与有限观察点；不再把同一批缺陷和失败测试设施反复交回用户。

最终包审计刷新（README及状态标签更新之后）：`pilot-final-audit.json` 与候选 `manifest.json` 现为 `candidate-local-model-settings-statistics-and-offline-mcp-validated-not-cross-machine-not-whole-product`，31763文件、1244465120字节，已知Key扫描finding为空。上文旧“菜单失败待诊断”标签及1244464122字节属于前一份审计快照，保留为历史，不再作为当前状态。此刷新不改变CU、公开抓取、异机和正式分发仍开放的边界。
