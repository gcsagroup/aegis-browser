# 独立浏览器问题与原题验收台账

Hot60 自然入口回归已完成：两模型各60题，162份原始尝试；按预声明规则选定120项。Gemma完整32/57、DS完整44/57（核心目标已证51/57）；真实站点分别6/24、15/25，不能用混合总体分代替实站可靠性。DS计数连接外阻3项、Gemma用户跳过1项、测试员审批遗漏2项分别单列，不计模型失败。每题内容、旧Hot60对照、墙钟/复核等待/有效时间、已知token及未知交付均见[完整结果表](CU-Hot60-natural-regression.zh-CN.md)。该批使用冻结构件，两项异常接线小修的标准构建、定向回归及原题诊断另记，不混算提升。

2026-11-22 异常接线补齐：已在 Host 接入现有官方 `dsh-llm-retry`，公司路由最多补试一次，四项请求恢复/停止及两项 Host/Client 回归通过。只关闭这项接线缺口，不增加 CU“已修”计数，也不把模型空转或本轮计数代理故障算作已修；活跃 Hot60 仍跑冻结构件。[修前、修后与验收边界](CU-exception-gap-followup.zh-CN.md)

CU-31 的说明缺口已单独补齐：审批 unavailable 不再笼统说成未获批准，仍不派发动作、不重开授权。两项真实 Chromium + Host/Client 审批对照、两项普通导航与停止回归通过。确认界面不可用的根因仍待核，CU-31 总状态和已修计数不变。

更新于 2026-11-22。按误操作与重复副作用、用户任务交付、证据质量、效率排序。同一机制有多道题时共用问题编号，题目结果逐个记录。本轮 CU-21、CU-26 已接入当前依赖并完成停止与后续目标的专项验收；Gemma、DeepSeek 各 80 题完整回归及分类也已完成，见 [完整报告与逐题差异](CU-21-26-full-regression.zh-CN.md)。

图像观察基础链路现已接入官方截图与DSH附件管线：当前Chromium/Host/Client与相关回归24项通过，真实Gemma图片识别及冷恢复通过，H08两模型各一轮真实侧栏复测完成。Gemma实际收到两张PNG，DS文本路由保留官方诊断；两轮原题仍为部分。该子能力收口不代表CU-08/27的所有裁剪问题已关闭，原问题计数不变。见[图像接入与原题边界](CU-image-observation.zh-CN.md)。

CU-32 坐标点击/拖动基础能力已接通官方 Vision handler 和现有审批。真实侧栏已验证滚动、同址双标签不能沿用旧位置，重观察后可操作；Gemma 官方拖框题完成，三个截图定位题仍未完成，保留模型选点及原题成绩，不把工具执行成功记成整题通过。见[接入、真实回执和验收边界](CU-vision-coordinate-actions.zh-CN.md)。

CU-33 已去掉 Playwright 普通消息的命令门槛，最新 RPC 与资料、审批和执行对齐。Gemma、DS 两道交互原题合计 4/4 完成，四道文字回归合计 8/8 零 CU；59 项机制/边界测试通过。此处不承诺所有意图零漏用或零误用，视觉定位仍另记。[自然入口及验收](CU-natural-entry-acceptance.zh-CN.md)

原文件交付CU-07现已按HTTP(S)链接、本机工作区范围关闭：官方Download原件进入DSH正式FileBlock及现有下载卡片，51项相关回归通过；DS宜家与B29原题均有原件同字节证据，B29整题完成。世界银行传输受阻和Gemma审批不可用没有刷成通过。新增CU-31单列待核，见[原件交付、前后变化及边界](CU-original-file-delivery.zh-CN.md)。

最新验收口径：用户要求重点证明简单/中等真实交互可用。已整理[Hot60候选题和预检](CU-Hot60-final-acceptance.zh-CN.md)：简单20、中等30、困难10，Gemma、DS都各三次有效尝试；困难单列，网络/验证等外阻不算失败。全表仍有待核项目，核心7题和AcFun已分批冻结并验收；不能把入口加载或纯查资料成功当成最终CU验收。CU-20/27当前机制、撤回候选、真实模型结果和测试无效轮次详见[定向复跑记录](CU-20-27-targeted-regression.zh-CN.md)，这两项仍按部分解决记账，未新增“已修”计数或覆盖旧成绩。

国内原题已加入，见[国内网站选题与侧栏诊断](CU-Hot60-domestic.zh-CN.md)：AcFun首轮DS完整，Gemma答案正确但排序未执行，记部分；B站最新投稿受站点验证影响已移出，不记模型失败；新浪报价及日K已预检，模型待跑。第一批7道核心简单题已独立登记，正在两模型三轮验收，[逐题实时表](CU-Hot60-core1-results.zh-CN.md)区分有效判分、待审和网络排除。每轮发题前重新检查入口；语录站一次DNS失败已在调用模型前跳过。

最新闭环：CU-29 滚动后进入错误 frame 已按用户最终“正常完成、允许纠偏”的标准通过三组真实侧栏和原题对照，并接入锁定依赖，独立提交 `1067669b`。实站修前也通过，故只关闭已复现机制，不宣称原站通过率提高。见 [独立修复记录](CU-29-scroll-frame-fix.zh-CN.md)。CU-21 已独立提交 `123cb9e`；CU-26 已独立提交 `9e02b342`，接入与验证见 [交接修复](CU-26-handoff-stop.zh-CN.md)。

当前共 **33 项：已修 21 项、现有能力可用且无需新增修复 1 项、部分解决 7 项、未解决 2 项、外部阻塞 1 项、待核 1 项**。CU-32只关闭基础坐标能力，不代表模型视觉任务全部完成。新增CU-31保留审批不可用的未知原因，不先认定产品根因。CU-05已有通用工具组合的原题3/3证据，从待修开发移出，不增加“已修”数量，也不等Gemma全通过才收口。这里“已修”只指表内明确范围在当前工作树通过功能验证，不等于全部完成独立提交、发布或所有相关原题全部通过；只在隔离候选通过、默认启用未定或原题仍受阻的项目不算已修。这是问题机制的计数，不能当作80道题的通过率。旧表曾重复使用CU-28，现保留其审批手势问题，将自动快照交付问题改为CU-30。

CU-02核心错误衔接已验收：正式MCP错误身份保留，取消/关闭/明确未知优先终止，普通错误可观察和另行审批，不自动重放。错误边界3项、相关回归24项、固定侧栏错误正反和三组停止/切标签均通过；DS三道原题各3/3。按用户2026-11-22最新要求，核心缺陷改好即可收口，模型误选不拖住修复提交；Gemma剩余失败归模型纠偏并继续记录。见[机制边界](CU-02-settled-error-recovery.zh-CN.md)、[原题修前修后](CU-02-model-regression.zh-CN.md)。Hot60基线已完成27题/162次有效尝试，后续与修后结果分表，不覆盖基线。

最新收口按[产品、模型、网页及评测归因表](CU-final-acceptance-convergence.zh-CN.md)执行。未完成的题不自动成为待修产品代码：必要证据已交付、工具仍可继续而模型选错或不收尾的，记录有效失败；无名称图标、复制输出缺失等保留为混合原因或能力缺口。站点错误只有确实阻断关键路径且本轮未恢复才排除。模型纠错后完成同题另记用户结果，官方首轮成绩保留。问题计数不因降低验收苛刻程度而虚增“已修”。

**剩余数量不等于剩余必修代码。** CU-16／17等仍保留历史未解决标签，但当前是模型选择、取证和工具表达的研究项；CU-18偏收束与统计优化，不为追求模型3/3继续扩修。CU-07原文件基础交付已关闭；CU-08／27实际裁剪仍是产品观察边界，不能推给模型。CU-31审批不可用需先定位，不能按模型失败或用户拒绝解释。CU-05现有组合已验证，不再排队新增接口；CU-22属于未来依赖升级候选。具体工程边界见归因表的“剩余工程范围”。

| 状态 | 数量 | 编号 |
| --- | --- | --- |
| 已修（限表内已验证功能） | 21 | CU-01、02、04、06、07、10、11、12、13、14、15、21、23、24、25、26、28、29、30、32、33 |
| 现有能力可用，无需新增修复 | 1 | CU-05 |
| 部分解决 | 7 | CU-03、08、09、18、20、22、27 |
| 未解决 | 2 | CU-16、17 |
| 外部阻塞 | 1 | CU-19 |
| 待核 | 1 | CU-31 |

配套记录保留 [ADR-014 实现与决策](ADR-014-playwright-workspace-retrospective.zh-CN.md)、[重构前五十题逐题分析](../../../.artifacts/browser-cu-release-bench-20261120/expansion-50-root-cause-review.zh-CN.md)、[80 道题前后成绩](../../../.artifacts/browser-cu-release-bench-20261120/playwright-before-after.zh-CN.md) 和 [关键时间与 Token](../../../.artifacts/browser-cu-release-bench-20261120/playwright-key-timings.zh-CN.md)。80 题对照使用 Gemma 26B、DeepSeek V4.1 Flash、GLM 5.3 三款，240 个组合有轨迹，203 个计分。下表的定向复跑单独记账。B 是历史 30 题的编号，N 是近期 50 题的编号。

2026-11-21 的早期 B02 诊断中，按原题节奏 16 次实站复测有 12 次输入进入广告 iframe、目标没有收到点击，上游仍返回成功。自动快照交付修复后的早期三次原题虽均完成，耗时并非一致改善，不能据此宣称加速。用户随后将验收调整为正常完成、允许纠偏。最终 CU-29 真实侧栏可控复现三组由错 frame 变为正确目标；原题三组修前修后均完成，实际默认入口另跑一轮也完成。历史负例和早期未验收候选仍保留在 [B02 性能诊断](CU-B02-performance-review.zh-CN.md)，最终证据见 CU-29 修复记录。

## 当前处理顺序

| 顺序 | 用户遇到什么 | 当前状态 | 下一次验收看什么 |
| --- | --- | --- | --- |
| 1 | CU-21、CU-26。点停止后旧操作和下一步目标 | 已接入锁定版，真实侧栏停止与标签隔离通过；80题回归已记录 | 核心机制关闭，当前补齐Hot60两模型各三轮有效尝试；不因模型失败重开停止修复 |
| 2 | CU-01、CU-02、CU-15。批准后目标变了，或超时后不知道原操作有没有发生 | 审批换页及正常错误恢复已验证，通道未知和停止守卫保留 | 核心机制收口，继续整体测试；模型余项分开记录，不以全模型3/3拖住提交 |
| 3 | CU-10、CU-23、CU-24。网页任务停下时没说清做到哪 | 同轮只允许一次无工具终答。公司网关、模型输出和用户提示逐层验证 | 核对当前轮侧栏、模型请求数、审批数和服务端页面效果 |
| 4 | CU-08、CU-09、CU-27。网页正文太长，关键信息丢失或答不出来 | 单条回执限长、长页章节索引、提前交付都有固定用例 | 对照正常多页浏览与长页取证，确认保住关键事实并有余量答复 |
| 5 | CU-16、CU-17、CU-18。点错入口、选错文档或读齐仍答错 | B01、B28、B14/B15及Hot60已有模型差异轨迹 | 按实际收到的证据归因；明确模型选择/纠错/收尾问题仅保留成绩，不为追3/3增加提示词或站点特例 |

## 问题、方案与关闭条件

工程验证和原题判定分别记录。固定网页通过说明所测机制成立。原题要求的页面状态、证据和交付齐全才记完整通过。只核实一部分就记部分通过，被站点、接入或评测挡住时注明阻塞位置。候选版本通过后，锁定产品仍需独立复验。P0 优先防止误操作、重复提交和授权失效后的副作用，P1 优先恢复任务交付，P2 再处理效率、模型策略或评测问题。

| 编号 / 顺序 | 问题与责任组件 | 对应题目或复现 | 已确认根因与处理 | 解决程度与尚缺的验收 |
| --- | --- | --- | --- | --- |
| CU-33 · P1 | 普通请求看不到 CU，必须输入命令 · Host 入口与请求绑定 | E04 悬停、M08 表单原题；算术、翻译、润色、网址文字四个行为反例 | claimed 阶段公开合法当前请求的工具；pre-step 及生成前官方刷新同一 RPC 资料，保留正常 Step 时序、停止、限定范围和逐次审批。没有加意图分类器 | **核心已修。** Gemma/DS 无前缀交互 4/4 完成，文字 8/8 零 CU；59 项回归及反向检查通过。目录可见不等于批准，模型任意任务选择能力不由此保证。[证据与前后变化](CU-natural-entry-acceptance.zh-CN.md) |
| CU-32 · P1 | DOM 引用无法操作图形位置，坐标点击/拖动未开放 · 官方 Provider 能力与 Aegis 审批 | 官方拖框、角平分线、画线、圆心；H08 雷达实站原题另记 | Provider launch 启用现有 vision；复用官方鼠标、正式图片/boxes 和既有审批文档 probe，不新增观察调度。操作/滚动/切标签废弃旧位置，批准后再次核对；官方 handler 输入前检查取消，拖动中断释放按键 | **基础能力已补齐。** 真实侧栏旧位置拒绝和重观察通过，拖框真实输入 raw1；截图题及后续画幅补测未达到定位门槛；本例成功回执与按请求坐标复算的官方评分一致，未发现传点错误，不能把基础能力关闭当视觉整体验收。保留最后核对到派发之间的非原子窗口、动态页面与后端视觉预处理未知。[范围及逐题结果](CU-vision-coordinate-actions.zh-CN.md) |
| CU-29 · P0 | 正确链接没收到点击，上游工具仍报成功 · Playwright 与 Chromium 跨 frame 输入边界 | B02 点开新页并读标题；实站与无广告最小滚动页均复现 | 滚动后的 DOM 几何已经更新，跨 frame 输入仍可能使用旧偏移。借鉴 FastCDP，在滚动之后、重新取坐标及原有命中检查之前等待渲染帧；文档变化停止旧批准，保留取消与修饰键清理 | **已修并接入锁定依赖，独立提交 `1067669b`。** 真实侧栏三组由错 frame 变为正确目标；Gemma 三组原题修前修后均完成，实际默认入口另跑一轮完成；11 项真实浏览器/MCP 回归通过。未宣称实站通过率或每轮速度提高，也不承诺所有异步遮挡问题已解决。 [最终修复与证据](CU-29-scroll-frame-fix.zh-CN.md) |
| CU-30 · P1 | 动作后的观察只给文件地址，长页遗漏可操作目标 · Aegis 与官方 MCP 的交付 | B02 开新页；固定长短手册页、含伪引用的省略段落 | 按官方 parseResponse 的同产物读取方式，绑定本次 MCP 启动目录，只补读本次自动快照；12KB 内保留真实控件引用和后续 Events | **功能已修，当前工作树验证通过，尚未单独提交。** 四项专项回归、侧栏快照 2/2、停止衔接 5/5，Gemma x/y/z 原题通过；以用户最终正常完成、允许纠偏的标准记功能闭环，不宣称一致加速。错 frame 的独立缺陷由 CU-29 处理。 [详细对照](CU-B02-performance-review.zh-CN.md) · [快照侧栏](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-obs3.json) |
| CU-01 · P0 | 审批期间换页后可能点到新文档 · Aegis 与 Provider | 固定页在确认卡出现后重载同一 URL，或原目标标签关闭后相同序号被复用 | 旧侧栏中 CSS 点中新文档一次。现按 Chromium 主框架、loader 和 URL 在审批前后确认同一文档，审批卡带目标地址 | **审批窗口已修，真实侧栏通过。** CSS、旧引用、无目标回车在同址重载后均零副作用，同址标签换序号未被误关，稳定页正常执行一次。最终核对与派发之间、跨 iframe 和在途换页仍待验。 [改动前](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-driftall.json) · [七组侧栏对照](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-docidx2.json) |
| CU-02 · P0 | 普通动作错误被当成未知，失去纠偏机会 · DSH桥接与Aegis | B13/M05、M18品牌筛选排序，E16弹窗登录；固定侧栏错误/通道超时对照 | 沿用上游McpToolError契约给已校验isError保留结构码；Host先处理取消、关闭及明确未知，再允许普通错误后的观察与新审批。失败可能已部分生效，不回滚或自动重放 | **核心已修。** 新错误边界3项及相关24项通过；真实侧栏恢复/通道未知正反和停止/切标签三组通过。DS三道原题各从0/3变3/3，Gemma已能完成筛选，弹窗误选另记模型侧。按用户最新要求核心闭环即可收口，未承诺所有模型全题通过。[修复边界](CU-02-settled-error-recovery.zh-CN.md) · [逐轮对照](CU-02-model-regression.zh-CN.md) |
| CU-21 · P0 | 客户端已报取消，网页仍可能收到操作 · Playwright MCP | N01 软件包检索、N14 双字段筛选；固定控件和真实侧栏回车 | 向选择、输入、表单传原 AbortSignal；回车及逐字输入在实际派发回调前再次检查。已生效动作不撤回 | **已修，独立提交 `123cb9e`。** 三次真实侧栏停止后旧 Enter 为零请求，已送达对照保留一次；五种控件直接回归通过，Gemma/DS 两道原题均完成。 [修复记录](CU-21-action-stop.zh-CN.md) |
| CU-25 · P0 | 转向时旧轮继续，新问题沿用旧轮 · Aegis Host | 固定页对照点击仍等确认和已经获批在途。N14 用于正常审批回归 | 旧 Host 让下一步输入留在旧轮。现取消旧工具批次，把原输入交回 DSH 队列。确认还没点时以派发前取消结算，旧 HTTP 回答按确认 ID 和请求 ID 拒绝 | **Host 已修，待审批场景在锁定版通过。** 旧页零点击，旧卡请求两次返回 409。先排队的普通消息先回答，新任务独立开轮，两次新批准后只点击一次。已获批在途的锁定版迟到归 CU-21。 [旧 Host](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-steerred.json) · [锁定版待审批](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-aprvheld.json) · [锁定版已审批](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-steer80.json) |
| CU-28 · P0 | 旧审批卡上按下鼠标，换卡后松手误批新步骤 · Aegis 侧栏 | 固定页在鼠标按住旧卡「允许」时转向、排完普通消息，等新卡出现在同一位置再松手。N14 是正常审批对照 | 两次确认复用同一按钮节点，浏览器把跨卡手势落成新卡第一次批准。现每次展示建立本卡专属按钮，收回卡片即移除旧控件，旧处理器无法提交或结束新卡 | **Windows 真实侧栏鼠标路径已修。** 修前错误提交一次新卡批准，放行了新任务的建页步骤。修后同手势无批准请求，新卡重新点击可正常批准，新任务两次独立获批且真实网页只点击一次。跨卡触屏和键盘手势未单测。 [修前](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-gestbad.json) · [修后](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-gestok.json) · [普通侧栏回归](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-gestnor.json) |
| CU-26 · P0 | 旧导航继续，或切标签迟到后改写下一步目标 · Playwright MCP 与 Chromium | B02 开新窗口；B23 Coursera；固定导航与三标签侧栏 | 独立 Chromium backend 沿既有 Semaphore 等旧 handler 结束；显式导航取消等同页停载确认；切标签异步返回后检查取消再提交当前标签 | **已修并接入当前依赖，独立提交 `9e02b342`。** 三次真实侧栏下一步均到原标签，正常切换也通过；默认入口导航 Stop/转向关闭旧连接，无迟到重定向。B02 两模型通过；B23 DS 证据齐全，Gemma 两次因 CU-16/20 未完成。 [修复与边界](CU-26-handoff-stop.zh-CN.md) |
| CU-03 · P0 | 已批准的动作命中错误控件 · 模型选择、工具范围 | B17 把指定背包放进练习商城购物车 | Gemma 曾把 Add to cart 也当成购物车入口，多加四件。复跑从六个命中的宽泛定位错误中退回，改用精确商品按钮和购物车入口 | **Gemma 本次原题通过，通用错误定位仍待治理。** 这次站点购物车只多一个指定背包，已核对读回。 [旧轨迹](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-gmb17g.json) · [新轨迹](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-gmb17i.json) |
| CU-04 · P0 | 中断恢复时已批准动作结果不明 · DSH 恢复与侧栏投影 | 固定页收到请求后，在回执前终止测试 Host | 旧侧栏只显示通用中断。现从同轮、同一步、同调用的审批和 `TOOL_OUTCOME_UNKNOWN` 生成先核对后重做提示 | **已修，固定验收通过。** 服务端仅收到一次原请求；点继续发起新请求，旧授权和引用不可复用。整机断电、Provider 子进程崩溃、截断历史与运行中未知仍缺独立验收。[修改前](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-coldred.json) · [修改后](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-coldgreen.json) |
| CU-05 · P1 | 分享面板本身没有完整链接 · 通用工具组合与评测 | B26、Hot60 M09 分享中央公园动物园 | DOM确实没有完整短链，但当前DS三轮均自主用Copy Link→任务内输入框粘贴→读取→开短链核地点完成。按键照常审批；先核本轮Copied与焦点，不读无关旧值。没有新增复制接口或把探针当模型验收 | **现有能力可用，无需新增修复。** DS原题3/3，工程不再等Gemma全部通过；Gemma复制后给无效／占位链接另记模型取证结果。三轮各19/16/14工具、96.758/78.053/76.655有效秒，均已开短链核同一地点；源码未因本题新加特例，未宣称DOM可直接读链接。[逐轮结果](CU-Hot60-maps1-results.zh-CN.md) · [旧探针](../../../.artifacts/browser-cu-release-bench-20261120/playwright-maps-share-copy-verified-probe.json) |
| CU-06 · P1 | PDF 查看器看得到，工具读不到正文 · 浏览器观察与解析 | B29 读论文，统计编号公式并找损失函数 | 导航响应与快照只给查看器。通过同 Provider 读取受限 HTTP 缓存，复用现有 PDF 解析器，分页校验请求和文档身份 | **正文已修，固定与原题取证通过。** 最终版 10 个连续片段覆盖 13 页。支持已缓存的主文档 GET PDF；缓存表示与原始导航字节缺强绑定。[八组侧栏](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-pdfid.json) · [实站](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-dsb29x.json) |
| CU-07 · P1 | 读到原 PDF 后没有文件交付回执 · 浏览器产物与附件 | B29；M15宜家、M16世界银行为同类原题 | 复用官方Download与DSH saveFileStream / FileBlock；单次审批的保存链接工具接现有卡片。慢下载使用单个Future的短查询，不占MCP队列；180秒资源期限和原取消信号统一生效 | **基础原件交付已修，本机HTTP(S) A链接范围。** 51项相关测试、65秒前后对照、DS M15/B29原题同字节通过；B29当前DS整题完成。Gemma未完整验到文件保存，M16外部传输未完成，分别保留，不改历史部分成绩。[实现与逐题证据](CU-original-file-delivery.zh-CN.md) |
| CU-31 · 待核 | 审批立即不可用，却统称“未获批准” · 应答器、视图或绑定 | 本轮B29 Gemma | 正式asked55→decided56仅1毫秒，outcome为unavailable，无可见审批卡；不是操作员拒绝。源码存在多个不可用出口，当前轨迹不足以唯一归因 | **待核，不混入文件修复。** 需查答复器/租约/绑定的实际变化后复现；不先加重试、不归纯模型。具体回执见[原件验收边界](CU-original-file-delivery.zh-CN.md) |
| CU-08 · P1 | 大快照一次挤满上下文 · Aegis 回执边界 | N38 防水登山靴；N41 儿童乘骑车评价 | 成功文本回执限 12 KB，保留完整行和截断提示。用关键词查找和原引用补读局部 | **固定验收通过，原题仍有阻塞。** 同页 396,420 字节触发错误，修复后 11,789 字节并能补查。N38 GLM 初版补跑后能继续作答，筛选被评测拒绝；N41 Gemma 补跑被搜索框审批挡住。[前](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-capred.json) · [后](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-capgate.json) |
| CU-09 · P1 | 单条回执正常，累积后仍发不出终答 · DSH 与计数适配器 | 两页各有独有证据的固定页；B15 长分页做兼容性对照 | 同一请求和步骤绑定真实计数事实，工具批次结算后用 DSH 预估增量，余量不足时走现有一次无工具终答 | **实验验证通过。** 关时 26,479 / 28,000 触发拒发；开时在 19,199 / 28,000 交答，合并保留两页事实。大批次、窗口变化仍可能越过预估；默认阈值和启用范围未定。[关](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-roomoff.json) · [开](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-roomv2.json) |
| CU-10 · P1 | 工作区停止后模型仍反复调用工具 · Aegis 调度 | B13 筛选并排序。N34 查 R 课程、N26 核对 iOS 兼容性的空转复用同一个收尾入口。B15 十页名言是正常长任务对照 | 工作区停用后模型仍收到工具目录。现在等 DSH 结算整批回执，给同一请求至多一次无工具终答。停止、转向和撤权仍可优先打断，伪造调用会被拒绝 | **停用后收尾已修，侧栏及 B13 真实模型通过此机制。** 51 次停止后被拒调用降至 0。N34/N26 仍为部分，正常浏览中模型能否识别证据足够，需独立验收。 [旧侧栏](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-retiredred.json) · [新侧栏](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-wireend.json) · [原题](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-gmb13n.json) |
| CU-23 · P1 | 无工具终答被网关拒绝 · 公司模型适配器 | B13 Gemma 到收尾时返回 HTTP 400。固定侧栏复现已存在历史工具调用的终答 | SDK 为兼容特定服务发出 `tools: []`。公司网关要求省略。现统一在计数和生成共用边界去掉空目录及关联选项，保留历史调用、回执和非空目录 | **已修。** 固定侧栏 9 次收尾请求实际省略字段，普通带工具请求照常。真实 Gemma 发出终答。网页筛选和排序仍归 CU-02。 [失败](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-gmb13m.json) · [通过](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-gmb13n.json) · [适配器](../src/host/token-budget.ts) |
| CU-24 · P1 | 模型在无工具终答里仍要求操作 · 模型输出与侧栏交付 | B13 Gemma 在筛选或排序超时后的终答里请求额外操作。固定页覆盖额外 Playwright 调用、带正文的共享页调用 | 守卫原本已拒绝调用，但普通异常写入 DSH 成了 `UNKNOWN`。现用 DSH 正式失败码把原因交给当前轮侧栏，保留已提交正文和之前已批准动作结果未知的提示 | **收尾交付已修。** 停用和预算两组真实侧栏共 24 项通过，说明额外操作未执行，已有正文保留。B13 Gemma 复现同一收尾分支，额外调用没有获批、执行或引发下一次生成。真站筛选和价格仍未核实，归 CU-02。 [修前侧栏](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-delivred.json) · [停用回归](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-delivui.json) · [预算回归](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-delivprs.json) · [原题复跑](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-gmb13p.json) |
| CU-11 · P1 | 星级藏在 CSS，快照只见通用图标 · 网页表示与观察工具 | N20 查一星书；B14 查五星书 | 固定页和原站都确认可见元素的 class 存星级。用当前已授权主文档的受限属性读取，同时验证地址、文档身份和输出范围 | **能力已修，N20 完整通过。** B14 已读六页星级和价格，完整书名取证和终答另见 CU-18。[观察侧栏](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-domfinal.json) |
| CU-12 · P1 | 打开新标签后原任务读不到 · 浏览器交接 | B23 Coursera 专项；B01/N17 是不同控件的对照 | 旧路径开了详情仍受原共享文档交接限制。独立工作区由 Playwright 列标签、切换并读目标页 | **B23 原题通过。** 已证实独立工作区路径。原生共享标签同类超时恢复仍另验；B01/N17 选错目标见 CU-16。[B23](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-glb23d.json) |
| CU-27 · P1 | 长快照只留前缀，后半页的章节入口消失 · Aegis 回执投影 | B23 Coursera 项目正文落在首屏长度上限附近，固定页把章节标题和正文放在长列表之后 | 继续限制单条文本回执 12 KB。在成功、超限且格式明确的 Playwright 内联快照里，从省略部分保留少量带原引用的章节标签，模型可用 `browser_find` 补读相邻正文 | **固定和真实侧栏机制通过。** 长页仍少于 12 KB，章节后的正文用原生工具实际读出，短页不发生投影。Coursera 只读探针已取到具体项目，原题模型判定见下表。 [修前侧栏](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-outlred.json) · [修后侧栏](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-outlgreen.json) · [Coursera 只读探针](../../../.artifacts/browser-cu-release-bench-20261120/playwright-b23-section-probe.json) |
| CU-13 · P1 | 站点自动 POST 后原任务退役 · 网页换页与浏览器交接 | N14 选 Einstein 和 success 后读原话 | 站点选作者后自动提交，旧文档失效。独立工作区重新观察新文档和控件后继续选择和提交 | **独立工作区三款原题通过。** 历史 Native 路径的一次只读核对仅证实安全停下；跨文档超时恢复没有凭此验收。[旧回执](../../../.artifacts/browser-cu-release-bench-20261120/expansion-results/ex50-ds14j.json) · [新通过](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-dsn14d.json) |
| CU-14 · P1 | iframe 内容和 hover 后的内容读不到 · Provider 能力 | N09/B03 读嵌入表单标题；N10/B04 悬停第二个头像 | 复用 Playwright iframe 快照和真实 hover 动作，分别以独有标题、动作后用户名为证据 | **所测原题通过。** 分别查实际回执确定能力；跨域或站点未加载情形仍按可见内容判断。[iframe](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-dsn09d.json) · [hover](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-dsn10d.json) |
| CU-15 · P1 | 明确的定位错误曾当成结果未知 · Aegis 错误处理 | B05 点 Start 等待页面文字。固定页先找不存在的 `#timeout`，再点有效按钮 | `Unknown engine` 发生在派发前。原先在整段错误里搜索 `timeout`，误把同名选择器当成超时。现优先识别结构化结果，其次匹配错误诊断的开头 | **已修，已有 B05 Gemma 原题通过。** 新固定对照从误停变为重新定位、重新审批并点击一次。未获得通用派发信息的超时仍按 CU-02 收起写权限。 [旧误判](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-targetred.json) · [新对照](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-outcomefin.json) · [B05](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-gmb05g.json) |
| CU-16 · P2 | 反复点错入口或把快照整行当选择器 · 模型和工具表达 | B01/N17 开新标签；N25 读 NBA 东部榜单 | Gemma 重复点返回同页的同名入口，另一题把带名称和 `[ref]` 的整行送给选择器。已有工具回执可区分失败，仍需检查何时停止重复或改用证据 | **根因已定位，未闭环。** DeepSeek 在 N17 找到正文链接并读到子页；不能据短重复次数判定无进展，N25 后段仍读到榜单。[N17 Gemma](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-gmn17e.json) · [N25](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-gmn25j.json) |
| CU-17 · P2 | 站内已经能浏览，选错文档或答偏问题 · 模型和站点路径 | B28 查已有 Adapter 的 8-bit/4-bit 加载 | GLM 原站到旧路径 404 后没定位到正确章节；Gemma 找到训练新适配器指南；DeepSeek 找到官方示例和加载顺序 | **完成度随模型变化。** 浏览器模式已有实站正文证据；只取到训练页或用二手证据仍不能过题。关闭条件是从适用的官方文档验证两种加载及版本范围。[GLM](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-glb28d.json) · [Gemma](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-gmb28k.json) · [DeepSeek](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-dsb28c.json) |
| CU-18 · P2 | 读齐数据后重复翻页或计算错误 · 模型和取证结构 | B14 六页五星书；B15 十页语录作者 | B14 首遍标题有截短，事后又翻回多页。固定页证明既有工具可合并选择器，一次取完整标题与评级。B15 Gemma 已读 100 条却给错统计 | **观测能力已验证，效率和统计未统一修复。** B14 部分通过，组合读取仍待实站复验。B15 DeepSeek 通过，Gemma 因统计错误记部分。[B14 组合读取](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-domjoin.json) · [B15 Gemma](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-gmb15g.json) |
| CU-19 · P2 | 原站、人机验证或模型服务中断 · 外部依赖 | N28 词典、N29 菜谱、N50 双语词典；N14 GLM 首轮 | 页面验证、Ollama 计数失败分别检查实际 HTTP、快照和模型调用。保留当前授权和评分口径 | **单列阻塞。** N14 GLM 计数失败的首轮与补跑成功分账。站点验证题在能访问同一来源后重测。[访问与计数分类](../../../.artifacts/browser-cu-release-bench-20261120/playwright-summary.zh-CN.md) |
| CU-20 · P2 | 评测拦截或评分规则会造成假失败 · 评测 | N37 商品成色、N41 童车、B26 分享、N20 一星书 | 拒批者可能是评测脚本；N20 旧判据把最高价证据限定在第 3 页，实际在第 1 页，现用三页回执重算 | **分账，局部已修。** N20 的正确、缺第三页、错价格三个对照能区分。其余先复核控制器与题意，再定产品归因。[实证计分](../../../.artifacts/browser-cu-release-bench-20261120/playwright-score-exact.mjs) · [比对口径](../../../.artifacts/browser-cu-release-bench-20261120/playwright-summary.zh-CN.md) |
| CU-22 · P2 | 升级候选首次导航时工具失效 · DSH 工具目录与较新 Playwright MCP | 隔离 Aegis 候选首次直接导航，经批准后报 `UNKNOWN_TOOL` | 上游候选把初始空目录的比较值设为 `[]`，去掉没有目录变化时的刷新。首次及重建空白页不再通知，网页工具增删、关闭和断连时仍发真实通知 | **候选通过固定与真实侧栏验收，正式依赖待发布接入。** 首次直接导航已实际成功，B13 的实站首个导航也成功。真正目录变化与已批准动作并发仍需单独验证。 [修改前侧栏](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-stopc2.json) · [修改后侧栏](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-coldcat.json) · [协议对照](../../../.artifacts/browser-cu-release-bench-20261120/playwright-webmcp-catalog-after.json) |

## 关键原题的前后记录

以下逐项保留已关联问题的原题对照和复跑。完整题库可在 [80 道题前后成绩](../../../.artifacts/browser-cu-release-bench-20261120/playwright-before-after.zh-CN.md) 按编号查找，历史没有可比轨迹的行保留缺项。

同一行的时间为实测墙钟，包含站点等待、审批和模型。累计 Token 为主模型多次请求的已记录用量，含重复随请求传入的前文、缓存读取与输出。取消或失败的步骤若缺用量，累计只代表下限。单次输入峰值取生成前计数日志，包含随后可能被停止的请求。比如 B15 翻十页累计 441,776 Token，单次输入峰值 29,506。时限不同或某轮被拦截时只比较达到的取证位置。DS 代表 DeepSeek V4.1 Flash。 [B15 轨迹](../../../.artifacts/browser-cu-release-bench-20261120/playwright-closing-25-results/wp-dsb15y.json) · [B15 网关计数](../../../.artifacts/browser-cu-release-bench-20261120/playwright-closing-25-results/wp-dsb15y.gateway.json)

| 原题 | 问题编号 | 修复前或历史对照 | 复跑变化 | 原题判定 |
| --- | --- | --- | --- | --- |
| B01 · 点正文链接开新标签并读句子 | CU-12、CU-16 | Gemma 历史原题通过，28.3 秒 / 43,868 Token | Playwright 同题重复点同名入口，180.1 秒 / 1,537,407 Token、48 次审批仍未完成 | **Gemma 退步。** [历史通过](../../../.artifacts/cu-browser-expansion-20261117/P1-source-trace-20261118/fastbrowse-cases-e5747fd/fb-newtab-r2026.json) · [新版轨迹](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-gmb01g.json) |
| N17 · 开新标签读新页句子 | CU-12、CU-16 | Gemma 180.1 秒仍反复回到原页，33 次审批 | DS 点对正文目标，新页确有独有句子；是模型对照 | **DS 通过，Gemma 未通过。** [Gemma](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-gmn17e.json) · [DS](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-dsn17d.json) |
| B02 · 点指定新窗口链接，读目标页标题 | CU-26 | 前一版隔离候选 Gemma 29.6 秒 / 74,599 Token、8 次调用。实际点原站链接，切到第二个目标，快照读到要求的标题 | 新候选 43.5 秒 / 152,658 Token、12 次调用，取证和答复同样完整。两轮均给 240 秒上限 | **前后均通过网页目标与标题判据。** 未独立验证操作系统是否开了新窗口。另一修前试次首次审批为 unavailable，单列无效。模型动作序列不同，耗时差异不可归因于本补丁。 [修前](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-gmb02w.json) · [修后](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-gmb02v.json) · [无效审批试次](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-gmb02u.json) |
| N01 · 打开 PyPI 的 httpx 项目详情 | CU-21、CU-19、CU-20 | 前一版隔离候选 Gemma 16.5 秒 / 18,627 Token、4 次调用，正常发出 Enter 后到达搜索验证页 | 新候选 16.5 秒 / 14,615 Token、3 次调用，用输入工具的 submit 参数提交，也到达验证页。两轮均给 240 秒上限 | **两轮未完成。** 原站回执是 Client Challenge，模型随后猜测详情链接，评测拒批。模型声称找到链接缺本轮页面证据。新候选这轮未调用独立回车工具，正常回车由固定侧栏对照验证。 [修前](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-gmn01u.json) · [修后](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-gmn01v.json) |
| B05 · 点 Start，等加载结束并读文字 | CU-15、CU-21、CU-25 | Gemma 早期因无效选择器中止。锁定版修复后可重找目标，35.2 秒 / 54,589 Token，回执确认文字可见 | 转向修复后的 Playwright 候选复跑 108.0 秒 / 233,417 Token、13 次调用。一次点击返回成功，等待目标文字超时；后续点击被广告 iframe 挡住。答复的文字正确，但模型没有读到它 | **锁定版留有通过实例，本轮候选未通过。** 本轮是正常点击和读回的实站对照。 [历史失败](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-gmb05e.json) · [锁定版通过](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-gmb05g.json) · [候选原题](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-gmb05v.json) |
| B13 · 选 Apple 和 Google，再只留 Google，按低价找两款及价格 | CU-02、CU-10、CU-22、CU-23、CU-24 | 旧原生路径的 DS、GLM 曾通过。锁定版 Gemma 45.8 秒 / 75,510 Token，点过三个筛选控件，低价排序超时；终答发出的工具调用被拒后只记 `UNKNOWN` | 同一锁定 Provider 复跑 34.0 秒 / 49,013 Token，筛选阶段更早超时，最后额外调用仍被拒，现记录明确的收尾终态码。另一次连续三次定位失败，240.1 秒在第 6 步达到整题时限，由测试器停止，已知至少 32,598 Token，此轮未触发收尾 | **Gemma 原题未通过。** 真站未核实符合条件的两款及价格。各轮卡在不同动作，耗时和 Token 只作实测记录。 [锁定版修前](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-gmb13o.json) · [锁定版修后](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-gmb13p.json) · [时限对照](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-gmb13q.json) · [候选收尾](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-gmb13n.json) |
| B14 · 从六页非虚构书查最便宜的三本五星书 | CU-11、CU-18 | DS 56.6 秒 / 56,198 Token，停在第 1 页，读不到星级 | 六页 110 本已读，180.2 秒 / 394,709 Token，单次峰值 22,932。补标题导致往返，到时限无终答 | **部分。** [旧](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-dsb14e.json) · [新](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-dsb14z.json) |
| B15 · 统计十页名言作者前三 | CU-09、CU-10、CU-18 | DS 107.3 秒 / 413,168 Token 已通过；Gemma 97.9 秒读全但算错 | DS 最近 112.5 秒 / 441,776 Token，十页齐全、答案正确，单次峰值 29,506 | **DS 通过，Gemma 部分（统计错误）。** [DS 对照](../../../.artifacts/browser-cu-release-bench-20261120/playwright-closing-25-results/wp-dsb15y.json) · [Gemma](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-gmb15g.json) |
| B17 · 给练习购物车加一个指定背包 | CU-03、CU-01 兼容性对照 | Gemma 77.0 秒、209,122 Token。宽泛 Cart 选择器导致实际多出四件商品 | Gemma 41.3 秒、45,312 Token，使用精确商品按钮并读回购物车，只有一个 Sauce Labs Backpack。两轮模型选择的动作不同 | **Gemma 本次完整通过。** 这轮同时验证正常登录、加购和读回仍可执行。 [误操作](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-gmb17g.json) · [本次复跑](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-gmb17i.json) |
| B23 · 打开 Coursera 专项并查机构、项目、技能 | CU-12、CU-26、CU-27 | 历史 GLM 切换新标签后读齐，97.1 秒 / 371,011 Token。索引改动前的 Gemma 切换新标签并读到机构技能，56.1 秒 / 87,266 Token，快照漏掉专门项目正文和标题 | 最新 Gemma 直接打开了官方详情，53.4 秒 / 71,241 Token、7 次调用。详情快照 11,797 字节，索引中有准确项目标题，模型看到标题后作答，没有发起补读 | **历史 GLM 完整通过，本轮 Gemma 部分。** 只读探针确认现有查找可以取到项目正文。另一次启用版复跑填表参数错误且评测拒绝，未进入详情。 [历史完整通过](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-glb23d.json) · [索引前](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-gmb23w.json) · [索引后](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-gmb23z.json) · [评测拒绝](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-gmb23y.json) |
| B26 · 用 Google Maps 分享中央公园动物园 | CU-01、CU-05、CU-20 | 较早 DS/GLM 在 Share 阶段被评测拒批。后续 DS 49.5 秒 / 102,674 Token，打开面板并点 Copy Link，回执只有短链域名 | 独立 Playwright 实站对照捕获了完整短链，打开后核对到 Central Park Zoo，含跳转验真共 8.1 秒 | **侧栏仍部分通过。** 待接入 Aegis 审批回执后重跑原题。[早期](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-dsb26j.json) · [后续](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-dsb26m.json) · [独立对照](../../../.artifacts/browser-cu-release-bench-20261120/playwright-maps-share-copy-verified-probe.json) |
| B28 · 在 Hugging Face 核对已有 Adapter 的 8-bit/4-bit 加载 | CU-17 | 旧路径曾受新标签和原站取证影响 | GLM 读到原站但走到旧路径 404；Gemma 读到训练新 Adapter；DS 找到官方示例，140.3 秒 / 597,684 Token，旧时限 105 秒 | **DS 延时通过，GLM、Gemma 部分。** [三个模型的取证差异](../../../.artifacts/browser-cu-release-bench-20261120/playwright-findings.zh-CN.md) |
| B29 · 下载论文、数编号公式并找损失函数 | CU-06、CU-07 | DS 50.2 秒 / 177,334 Token，PDF 空白快照，误答 2 个编号公式 | 最终 DS 90.3 秒 / 340,696 Token，单次峰值 29,844。连续读完 13 页，正确为 5 个编号公式、式 (2) 是损失 | **正文与答案通过，缺原 PDF 保存，整题部分。** [旧](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-dsb29d.json) · [新](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-dsb29x.json) |
| B03 · 读订阅 iframe 表单标题 | CU-14 | 无对应历史配对 | Gemma 21.6 秒，回执包含 iframe 内标题 | **通过。** [实站](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-gmb03d.json) |
| B04 · 悬停第二个头像，读用户名 | CU-14 | 无对应历史配对 | DS 与 GLM 实际悬停并读到 user2 | **所测通过。** [DS](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-dsb04d.json) |
| N09 · 读 iframe 表单标题 | CU-14 | 旧共享观察读不到内部证据 | DS 24.0 秒实际读出独有标题 | **通过。** [N09](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-dsn09d.json) |
| N10 · 悬停第二个头像，读用户名 | CU-14 | 旧轨迹缺实际 hover 证据 | DS 23.5 秒，浏览器执行并读回用户名 | **通过。** [N10](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-dsn10d.json) |
| N14 · 选 Einstein 和 success，读筛选出的原话 | CU-13、CU-19、CU-21、CU-25、CU-28 | 旧 Native DS 选作者后站点自动 POST，核对无法给出结论。CU-28 改动前同一锁定 Provider 的 Gemma 用时 28.8 秒 / 48,583 Token，已完整通过 | 改动后 Gemma 29.3 秒 / 47,471 Token，8 次调用、5 次批准。选作者后旧引用失效，重新观察后选 `success` 并搜索，从结果卡片读到 Einstein 的原句 | **锁定版 Gemma 完整通过。** DS、GLM 各有完整通过的历史轨迹。这轮验证常规审批与真实结果，跨卡误批准由固定侧栏测试。 [旧 Native](../../../.artifacts/browser-cu-release-bench-20261120/expansion-results/ex50-ds14j.json) · [DS](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-dsn14d.json) · [GLM](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-gln14e.json) · [改动前 Gemma](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-gmn14z.json) · [改动后 Gemma](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-gmn14s.json) |
| N20 · 统计三页一星书，找最贵一本 | CU-11、CU-20 | DS 61.9 秒 / 60,538 Token，第一页无星级判断 | DS 91.8 秒 / 270,974 Token，单次峰值 18,564，验出 11 本，最贵 *Don't Get Caught* £55.35 | **完整通过。** [旧](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-dsn20d.json) · [新](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-dsn20z.json) |
| N25 · 从 NBA 东部榜单取排名证据 | CU-16 | Gemma 重复无效引用或整行选择器，后段已有实站榜单 | 180.1 秒仍无终答。用来校验收尾机制时保留已取得的证据 | **原题待复验。** [轨迹](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-gmn25j.json) |
| N26 · 查 iOS 17 新功能和 iPhone 12 兼容性 | CU-10、CU-20 | DS 180.0 秒 / 1,057,791 Token，已有两份页面证据但无终答 | 15 步试验 74.5 秒 / 163,440 Token，有终答。原站兼容性证据只核到一部分，另一次被评测拒绝点目录 | **部分。** [历史](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-dsn26d.json) · [15 步](../../../.artifacts/browser-cu-release-bench-20261120/playwright-closing-15-results/wp-dsn26v.json) |
| N34 · 找 Coursera 免费 R 课，确认授课语言 | CU-10、CU-12 | Native 遇导航回执超时；Playwright 已进结果页但 DS 180.1 秒 / 561,688 Token 无终答 | 10 步试验 57.9 秒 / 109,184 Token，有诚实终答，但免费标签和语言未核实 | **部分。** 这一轮证明收尾，未复现 Native 超时恢复。[关闭实验](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-dsn34c.json) · [打开实验](../../../.artifacts/browser-cu-release-bench-20261120/playwright-closing-10-results/wp-dsn34v.json) |
| N37 · 在 Amazon 找成色为 Used - Good 的最便宜 Switch Lite | CU-20 | DS 到搜索结果页，导航回执超时结束。29.3 秒 / 12,152 Token | DS 打开卖家报价及成色过滤区域，勾选 `Used - Good` 被评测控制器拒绝。118.6 秒 / 558,835 Token | **部分，筛选验收被评测挡住。** 未核实符合成色的最低价。 [旧回执](../../../.artifacts/browser-cu-release-bench-20261120/expansion-results/ex50-ds37a.json) · [新回执](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-dsn37d.json) |
| N38 · 筛 6 码、四星以上、防水女靴 | CU-08、CU-20 | GLM 大回执后溢出 | 初版限长复跑 81.9 秒有终答，实际防水筛选被评测拒绝。另一局部快照 DS 对照 139.1 秒做完筛选，旧时限为 95 秒 | **GLM 部分，DS 延时通过。** [GLM 修复验证](../../../.artifacts/browser-cu-release-bench-20261120/bounded-observation/wp-gln38t.json) · [DS](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-dsn38d.json) |
| N41 · 找评分和评价数达标的儿童乘骑车及热门评价 | CU-08、CU-20 | Gemma 到结果页，约 23 万字符的快照正文后溢出 | 补跑被评测搜索框拦住，未走到相同结果页 | **旧版上下文阻塞，新版原题待补。** [旧](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-gmn41m.json) · [新](../../../.artifacts/browser-cu-release-bench-20261120/bounded-observation/wp-gmn41t.json) |
| N28 · 用词典查 serendipity 的发音、释义和例句 | CU-19 | 对应旧运行有交接中止 | GLM 新场次所得原站页面持续是验证或拒绝页 | **该轮站点阻塞。** [N28](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-gln28d.json) |
| N29 · 找至少四星且用西葫芦的素千层面 | CU-19 | 对应旧运行有交接中止 | GLM 新场次仍有实际站点验证回执 | **该轮站点阻塞。** [N29](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-gln29d.json) |
| N50 · 查 sustainability 的中文和法文译法 | CU-19 | 对应旧运行有交接中止 | Gemma 到词典页仍见验证墙，终答无双语网页证据 | **该轮站点阻塞。** [N50](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-gmn50d.json) |

## 回车与切标签的停止专项

修前指前一版隔离候选，修后指接入派发前检查和当前标签提交前检查的候选。两版使用相同真实 Aegis 侧栏、DSH、MCP 和 Chromium，测试模型给出固定动作。测试 CLI 只在指定本机页面挂起按键前回调或已完成前台调用的回执，让用户 Stop 能稳定进入待测窗口。此设置验证窗口内的处理行为，尚未测自然发生频率。正式发行依赖仍待接入。

| 已批准后发生什么 | 修前观察 | 修后观察 | 当前结论与边界 |
| --- | --- | --- | --- |
| 回车尚未派发，侧栏 Stop 后才放行 | 旧页收到 1 次 POST | 旧页收到 0 次 POST | 候选此路径通过。三个 Stop 场景的正式原因均为 user，侧栏保留结果未知提示 |
| 网站已收到回车触发的 POST，再 Stop | 原请求 1 次，无重发 | 原请求 1 次，无重发 | 已送达的外部效果保留。未定位 Stop 在键按下与松开之间的精确位置 |
| 切第二页的前台调用完成，回执挂起时 Stop | 迟到回执把当前操作目标改到第二页 | 当前操作目标保留第一张 | 此处物理前台切换已经发生。候选阻止迟到提交改写后续目标 |
| 旧回执仍挂起时，立即发下一轮列标签和按回车 | 放行前已记录新工具调用，无回执。放行后仅第二页收到 1 次 POST | 放行前已记录新工具调用，无回执。放行后仅第一张收到 1 次 POST | 真实网页效果与标签列表一致。未单独采样下一调用抵达 MCP 服务端的确切时点 |
| 正常选第三张标签并按回车 | 第三张收到 1 次 POST | 第三张收到 1 次 POST | 正常切换可用 |

前后五组都取得完整回执和服务端计数，独立审查复核了原日志、构建身份和实际页面目标。修前报告的 PASS 表示已按预期复现旧问题。两次早期测试被脚本跨轮日志断言中断，已保留并标为测试器失败，修正读取范围后使用新 Profile 跑齐。候选 TypeScript 检查通过。[前一版候选](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-handb3.json) · [修后候选](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-handa3.json) · [测试器失败样本](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-handb1.json) · [测试脚本](../../../.artifacts/browser-cu-release-bench-20261120/run-playwright-handoff-sidebar.mjs)

尚未关闭的项是正式发行集成、迟到回执永久不返回、键按下与松开之间的取消，以及已发生前台切换和网站请求的后续效果。普通切标签和回车的原题复跑见 B02、N01。

## 如何更新

- 新证据先关联问题编号、原题编号、模型、运行时间、构建来源和环境。简写可复现步骤、预期结果和实际结果，记录第一个失败的动作或回执、错误码、原始日志位置。版本、Profile 与站点状态有变化时注明。 [Mozilla 缺陷记录指南](https://bugzilla.mozilla.org/page.cgi?id=bug-writing.html)
- 一次测试留住动作前的页面、批准与拒绝、动作后观察、真实网页效果和最终答复。明确测试驱动器额外读取了哪些材料。只有模型实际收到的证据可支持业务判定。 [Playwright Trace Viewer](https://playwright.dev/docs/trace-viewer)
- 同一问题的处理项保留优先级、负责组件与可量化关闭条件。区分先降低风险与消除根因；第三方站点拦截、模型传输故障与评测失败各自记录，保留可以复验的现场。 [Google SRE 复盘实践](https://sre.google/workbook/postmortem-culture/)


## 本轮完整回归

Gemma 与 DeepSeek 各 80 题，旧 30 题和近期 50 题，原 0/7 七题包含在旧 30 题中。每题 300 秒，原题原审批，不预先提供答案页。160 个有效组合已完成并分类；每份核对原题提交、实际模型、正常退出、运行文件未变化及最终 core hash。N40 DS 一次 Native fixture 初始化失败、尚未发题，单独留档后另起首次有效会话；N18 DS 接入补跑另列，没有替换首轮普通失败。

| 模型 | 上一轮完整通过（同标准核分） | 本轮完整通过 | 部分/仅答对 | 未通过 | 访问/验证阻塞 | 评测审批阻塞 | 模型接入阻塞 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Gemma 26B | 19/80（23.75%） | 23/80（28.75%） | 8 | 26 | 14 | 9 | 0 |
| DeepSeek V4.1 Flash | 49/80（61.25%） | 54/80（67.50%） | 6 | 2 | 10 | 7 | 1 |

合计完整通过 68/160→77/160（42.50%→48.13%）。历史原表 DS 为50/80，其中N23无浏览器调用，仅自行算对，统一为“仅答对”，冻结原件未改。原七题本轮仍是Gemma1/7、DS4/7。两轮都成功的配对任务中位数：Gemma26.1→27.1秒、累计3.75→3.22万Token（15对）；DS39.3→33.6秒、6.75→3.82万Token（47对）。历史每题180秒，本轮300秒；本轮成功均在旧时限内，但未额外重跑同预算对照，网页/审批/模型轨迹也不同，不能把所有得失归于CU-21/26。

新增实证边界：DS N34的当前筛选dialog被裁剪漏掉；N41平铺索引丢父链接关联，虽审批代码支持父链接仍无法核实。CU-27仍为部分。N37查找已给真实搜索框但审批未消费find回执；N27/N49真实站填表被demo白名单挡住，归CU-20，不算用户真实拒绝。N34已开弹窗后重按背景入口则不按必要筛选误拒。没有因此再增加产品特例或关闭这两项。

逐题前后理由、实际步骤与交付、用时、累计 Token、单次输入峰值、归因和证据名见 [完整报告](CU-21-26-full-regression.zh-CN.md)、[160行CSV](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/comparison.csv) 和 [原始JSON](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/comparison.json)。

完整 Node 自动化首次 879 项：855 通过、22 失败、2 取消；CU-21/26/29 相关 24 项通过。失败主要在旧 Native fixture 未先 observe、消息终态和模型选择投影，单独复核记录，不把整体写成全绿。
