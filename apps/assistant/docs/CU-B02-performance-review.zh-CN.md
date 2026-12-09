# B02 新窗口任务的性能复核

核对日期为 2026-11-21。用户要求先查清原题表现变差的原因，再决定修法。本轮进行日志分解、同动作浏览器对照和成熟实现核对。产品和候选执行逻辑均保持复核开始时的版本。

后续已完成锁定依赖上的针对性修复与稳定性验收，见 [CU-29 修复与三组对照](CU-29-scroll-frame-fix.zh-CN.md)。本文保留当时的诊断、未验收候选和负例，不把历史探索结果改写成最终验收。

## 原题确实出现了性能差异

比较对象为同一 Gemma 路由的 `wp-gmb02w` 和 `wp-gmb02v`，分别运行前一版与修后隔离候选。问题要求从练习站点击开新页的链接，并读出目标页标题。两轮都满足已有页面目标与标题判据。

| 实测项目 | 前一版候选 w | 修后候选 v | 差值 |
| --- | ---: | ---: | ---: |
| 整题墙钟 | 29.630 秒 | 43.476 秒 | +13.846 秒 |
| 模型步骤 | 9 | 13 | +4 |
| 工具调用 | 8 | 12 | +4 |
| 步骤开始至模型消息提交的累计时间 | 15.344 秒 | 27.844 秒 | +12.500 秒 |
| 工具发送至回执的累计时间，含审批 | 14.090 秒 | 15.364 秒 | +1.274 秒 |
| 审批等待累计 | 1.720 秒 | 1.501 秒 | −0.219 秒 |
| SDK 累计总 Token | 74,599 | 152,658 | +78,059 |
| 其中缓存读取 Token | 67,136 | 137,856 | +70,720 |
| 其中输入 Token | 7,226 | 14,468 | +7,242 |
| 其中输出 Token | 237 | 334 | +97 |

“步骤开始至模型消息提交”包含计数、模型生成及传输，日志无法进一步拆开。各区间之外还有少量步骤交接时间。缓存读取占总 Token 增量的约 90.6%，实际费用需结合该路由的计价。

这些数字只比较本次两条轨迹。模型生成的动作序列与网页状态不同，无法仅凭这个表确定代码改动导致了性能差异。 [修前原题](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-gmb02w.json) · [修后原题](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-gmb02v.json) · [分解原始值](../../../.artifacts/browser-cu-release-bench-20261120/b02-performance-decomposition.json)

## 差异从哪一步开始

两版第一次合法点击的实际代码都为 `getByRole('link', { name: 'Click Here' }).click()`。w 在第 5 步点击后立刻看到第二张标签。v 在第 5 步返回成功时仍只有原页，此后连续列标签、重读正文，再列标签，第 10 步第二次点击才出现新页。

从正式回合开始到第一次合法点击返回，w 为 23.457 秒，v 为 23.565 秒，差 108 毫秒。v 两次合法点击回执间隔 14.512 秒。目标新页出现后，到读取标题的时间，w 为 5.012 秒，v 为 4.229 秒。

v 多出的四次调用为一次 `browser_find` 和三次标签列表。两轮点击都是三次，快照都是三次，实际选择标签都是一次。首次合法点击没看到新页后的反复观察，占据本次主要的额外生成时间。

本次取消补丁只在无目标按键派发前、切标签提交当前目标前检查信号。两条原题都没有调用独立按键工具。第一次选择标签发生在上述差异之后，耗时 w 为 1.436 秒、v 为 1.413 秒。正常切标签仍经过原来的两个异步操作。现有调用链和时序没有显示这两处新增检查导致本次正常流程的等待增加。 [候选差异](../../../.artifacts/browser-cu-release-bench-20261120/upstream-playwright-mcp-key-tab-stop.patch)

## 三类已经定位的问题

| 问题 | 可直接核对的事实 | 当前归因 |
| --- | --- | --- |
| 自动快照只交付文件地址 | 自动导航与点击回执包含 `.playwright-mcp/page-….yml`。这些原文件确实存在，模型工具目录缺少工作区通用文件读取入口 | Aegis 产品组合与上游输出的衔接成本。锁定版历史 B02g 也如此，两个候选共用此行为 |
| 长快照遗漏可执行目标 | w 主动读 `main` 看到 `Click Here`；v 读 `body` 被现有投影截断，省略了链接，只保留附近章节标题。`browser_find` 随后从原快照找回 e97 和目标 URL | 已确认的 Aegis 观察投影缺口。现有标题索引不足以保证动作目标可见 |
| 快照引用被当成选择器 | w 使用 `ref=e50`、快照描述 `link "Click Here"`；v 使用 `[ref=e97]`。真实工具目录与上游错误都要求裸引用 `e97`、合法 CSS 或完整 Locator 表达式 | 模型输入契约使用错误。旧 Native 技能在这两轮被排除，没有实际加载它的证据 |

这三类问题影响取证轮次和上下文开销。回执中的生成代码和工具成功，只能说明工具完成了其执行流程。任务要求的新页面是否出现仍需独立页面效果证据。

## 第一次点击未开新页的定位过程

复核额外使用相同正确 Locator，在同一 Chromium 上交替运行两版，监听原页面点击、`Page.windowOpen`、BrowserContext 新页和 popup 事件。

| 浏览器对照 | 本机固定页 | 公开原站 |
| --- | --- | --- |
| 第一轮，记录页面点击与新页事件 | 两版各 2/2 一次开页 | 前版 2/2，后版 1/2。一次返回成功但原页未记录目标链接 click，也没有 windowOpen/page/popup |
| 第二轮，增加初始化时的指针输入记录 | 两版各 2/2 一次开页 | 两版各 2/2 一次开页 |
| 第三轮，交替执行顺序 | 两版各 2/2 一次开页 | 两版各 6/6 一次开页 |

所有这些对照都使用真实 BrowserBackend 和 Chromium，没有模型或侧栏审批。它们补充页面效果证据，无法替代原题完整验收。第一轮失败没有初始化指针事件记录，因此仍缺少当时鼠标按下与松开的目标。增加记录后的复跑没有再次出现失败，不能由此断言由广告、布局移动或 Provider 某一阶段造成，也不能从未再次复现推断缺陷已经消失。

这些是前期记录，不是最终归因。继续扩大到即时点击实站前后各 20 次，40/40 都开页。改成原题的节奏——导航后读 body、查找文字、错误 ref 尝试，到约 12.2 秒后才合法点击——两版共 16 次有 12 次未开页，拿到了完整 trace。 [第一轮](../../../.artifacts/browser-cu-release-bench-20261120/b02-browser-diagnostic.json) · [即时 40 次](../../../.artifacts/browser-cu-release-bench-20261120/b02-browser-diagnostic-trace20.json) · [按原题节奏 16 次](../../../.artifacts/browser-cu-release-bench-20261120/b02-browser-diagnostic-sequence8.json) · [复查脚本](../../../.artifacts/browser-cu-release-bench-20261120/diagnose-b02-browser.mjs)

### 已证实的原因与尚未证实的下层机制

12 次失败都出现相同证据链。Playwright 定位的是正确的 `a[target=_blank][href=/windows/new]`。前两次预检查报告 Advertisement iframe 遮挡，重试后换了点击坐标。随后真实 trusted pointerdown、pointerup、click 都进入跨源 Google Ads iframe 的 DIV；目标文档没有收到目标点击，没有 windowOpen/page/popup，网络也没有 `/windows/new` 请求。工具却报告 `click action done`。修前候选失败 5/8、修后候选失败 7/8，这个差异不作为补丁影响的统计结论。

上游命中拦截器的 `stop()` 对“目标 frame 完全没有收到输入”默认返回 `done`，源码注释明确包括另一个 frame 的 iframe 覆盖目标。这解释了为什么输入没有抵达目标文档，工具仍可能成功。在本机受控实验中，利用上游测试钩子，在命中检查完成后才让另一源 iframe 覆盖链接，两版都稳定返回成功、仅 iframe 收到真实点击；无遮挡的两版对照都正常开页。这个实验验证成功回执的盲区，没有证明公开站点的 iframe 恰好在哪一时刻移动。 [受控实验](../../../.artifacts/browser-cu-release-bench-20261120/b02-frame-delivery-probe.json) · [实验脚本](../../../.artifacts/browser-cu-release-bench-20261120/probe-b02-frame-delivery.mjs) · [上游命中拦截器](../../../.artifacts/browser-cu-release-bench-20261120/playwright-src-8124fc39/packages/injected/src/injectedScript.ts)

原题 v 的同一次动作产物也有旁证。首次合法点击的 `page-2026-11-21T02-52-32-246Z.yml` 显示 `iframe [active] [ref=e35]`、内部 `generic [active] [ref=f3e1]`，里面是 365VPN。第二次点击成功的产物才显示 `Click Here [active] [ref=e97]`。这些是原题中的真实焦点证据，强支持与上述 12 次复现同源；原题自身没有逐事件 pointer trace，不能补写为曾有。

还未区分的是最后一次 DOM 命中检查之后，究竟是广告布局再次变化，还是 Chromium 的跨 frame 输入路由仍在使用先前的合成命中数据。锁定 Chromium 159.0.8154.6 的 `InputHandler::HandleMouseEvent` 对 wheel 等待 `InsertVisualStateCallback`，普通 mouse 则直接按坐标查询接收 widget。这提供可检验的方向，尚不是本次根因的下层证明。把 Playwright 的 stable 检查移到滚动之后也不能直接宣称解决，因为它只比较目标矩形，并不证明其他 iframe 和输入路由不变。 [锁定版本源码](https://github.com/chromium/chromium/blob/159.0.8154.6/content/browser/devtools/protocol/input_handler.cc) · [本地源码副本](../../../.artifacts/browser-cu-release-bench-20261120/chromium-159-input-handler.cc)

### 输入前几何与最小复现补证

随后给原题节奏新增派发前同坐标记录，6 次实站里抓到 3 次未打开目标页，其中一次还打开了非目标的广告弹窗后关闭。判定必须看目标 URL，不能把任意 popup 算成功。以 before#0 为例，最后一次派发前 `scrollY=279`，点击点为 `(608.08,400.28)`，链接矩形顶边为 `388.28125`，`elementFromPoint` 正是 `Click Here`；原上方广告 iframe 的 DOM 顶边已经是 `-130.5`，不在该点上。实际接收输入的广告 frame 却报告 `(568.08,251.28)`，对应的父坐标偏移仍是 `(40,149)`，吻合滚动前的位置。这将调查进一步缩小到 DOM 已更新而跨 frame 路由几何未一致的窗口，不能再只用“广告在链接上方”解释。 [派发前几何实测](../../../.artifacts/browser-cu-release-bench-20261120/b02-browser-diagnostic-geometry3.json)

另建无第三方广告、无页面布局脚本的最小本机页面，只有上方跨源 iframe 和下面的普通链接。先绘制一次，再把父页滚动 279px，立即读取同一坐标 DOM 命中再派发鼠标。3 组交替实验中，未等待组有 2 次把输入发到仍按旧 `(40,149)` 偏移转换的子 frame，虽然 DOM 中 iframe 顶边是 `-130`、命中是链接；等两帧的 3 次都正确抵达链接。第一组未等待也正常，所以这依然不是“三次都更好”的优化验收，而是把跨 frame 旧坐标路由从复杂网站中剥离出来的原因证据。尚未采到浏览器内部 Viz 命中表更新时间，不能给具体浏览器内部字段作实测断言。 [最小复现脚本](../../../.artifacts/browser-cu-release-bench-20261120/probe-b02-scroll-routing.mjs) · [原始六次记录](../../../.artifacts/browser-cu-release-bench-20261120/b02-scroll-routing-probe.json)

再开启浏览器原生 tracing，仍复现未等待组 2/3 误发。浏览器进程自己的 `RenderWidgetHostImpl::ForwardMouseEvent` 已经记录子坐标 `(568,251)`，排除了“只有页面事件日志错记坐标”的解释。补开 `disabled-by-default-viz.hit_testing_flow` 后还记录到滚动后的 Submit/Receive/Aggregate 流程；例如失败 1-false 的 scroll 时间为 699145539102µs，鼠标转发为 699145540752µs，而该段首个根 Aggregate 为 699145546012µs。命中聚合落在这次鼠标转发之后。trace 没有在每个事件上给出可直接对齐的 root FrameSinkId 和最终 Host 查询表安装回执，因此仍不能把任意一次 Aggregate 等同于目标根表已经更新。 [原生 trace 六次目录索引](../../../.artifacts/browser-cu-release-bench-20261120/b02-scroll-routing-vizflowd.json)

## 观察交付候选的改动与实测

仅修 Aegis 已确认的交付缺口，不修改鼠标派发和自动重放。Host 在官方 MCP 的不可变启动目录中，读取本次动作实际声明的自动 YAML 产物，把同一观察交给下一模型步骤。绑定时保存目录 canonical、dev、ino；读取时再核身份、生成时间、普通文件、大小与取消状态。只有确实生成自动快照的操作入口允许补读，普通 find 等正文回执不能触发。这个窄适配参考 Playwright 自己的 `parseResponse`，没有给模型增加文件工具或另起一个浏览器事实库。

长快照继续限制为 12KB，但省略段落索引现在保留原始标题和可操作节点引用，ref 必须处在节点属性位，页面名字或正文中的伪 ref 不算。投影给后续 Events/Console 预留位置，仍会明确说明内容不完整。没有全量复制页面，也没有把较晚一次读取冒充原动作的快照。

| 原题运行 | 版本与首次合法点击效果 | 墙钟 | 工具 / 模型步骤 | SDK 累计 Token | 结果 |
| --- | --- | ---: | ---: | ---: | --- |
| w | 原候选，一次开页 | 29.630 秒 | 8 / 9 | 74,599 | 原题目标与标题通过 |
| v | 取消候选，首次进广告 | 43.476 秒 | 12 / 13 | 152,658 | 第二次批准点击后通过 |
| x | 自动观察初版，首次仍进广告 | 43.391 秒 | 8 / 9 | 112,589 | 通过，不能证明耗时改善 |
| y | 收紧目录和索引边界，首次仍进广告 | 58.449 秒 | 11 / 12 | 186,481 | 通过，有 list→wait→list 和重复无效目标 |
| z | 审查后版本，首次合法点击开页 | 23.243 秒 | 6 / 7 | 44,146 | 通过，单次更快不能证明稳定改善 |

x/y/z 都是相同 Gemma 路由、同一原题、240 秒上限，没有预先给目标文档链接。它们能证明自动观察交付和原题完成，不能证明优化稳定。输入到达哪个 frame、模型怎样选目标和等待，仍会改变后续步骤。SDK 累计 Token 是多次调用之和，不是某一时刻的上下文长度。 [x](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-gmb02x.json) · [y](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-gmb02y.json) · [z](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-gmb02z.json)

工程验证为标准构建通过，四项专项回归通过，真实侧栏长短快照 2/2、停止与下一轮目标衔接 5/5。后者验证既有动作取消，不是“读盘途中取消”的动态验收。独立审查复核了实际源码、原题回执及固定页结果。本轮没有修改原生代码，没有执行 Chromium 编译。 [快照侧栏](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-obs3.json) · [停止侧栏](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-obsstop.json) · [专项测试](../tests/playwright-observation.test.ts)

## 社区线索怎样使用

已搜索 Stack Overflow、Reddit 与 GitHub issues。Reddit 的“点击无错但按钮没生效”讨论提示 hydration、iframe 定位等不同原因；Stack Overflow 的嵌套 frame 题也强调先确认 frame 归属。本题已经有正确 Locator 和广告收到输入的实证，不能套用成“只需换 FrameLocator”或“JS 未加载”。GitHub 的滚动与布局变化案例进一步提醒核对命中检查与实际输入，具体算法仍以锁定源码和本地实验为准。不采用 force、JavaScript click 或盲目重试来抹掉这个差别。 [Reddit 讨论](https://www.reddit.com/r/Playwright/comments/1cqhhc9/) · [Stack Overflow frame 案例](https://stackoverflow.com/questions/79048512/playwright-click-inside-a-frame-is-not-working) · [Playwright 布局变化 issue](https://github.com/microsoft/playwright/issues/6238) · [滚动行为 issue](https://github.com/microsoft/playwright/issues/42625)

深入检索还找到直接处理同类问题的 FastCDP。已核到固定提交 `a58d559ded13cc1785f7b7b958e36a597f557c30` 的 `scroll_to`：滚动后等待两次动画帧，再读取节点位置；click 的准备可重新定位，实际按下和松开不重试。它的官方说明直接区分 DOM 立即滚动与下一合成帧才更新跨 frame 命中的时序。这是值得复用的具体设计参照，不等于我们已经完成了产品验证，也不能仅凭同一写法就放宽三次对照门槛。 [FastCDP 官方说明](https://answerdotai.github.io/fastcdp/core.html#cdp.scroll_to) · [固定版本源码](https://github.com/AnswerDotAI/fastcdp/blob/a58d559ded13cc1785f7b7b958e36a597f557c30/fastcdp/core.py#L844-L855)

## 成熟实现提供的对照

Playwright 对预期新页的推荐用法是在点击之前订阅 `page` 或 `popup`，随后拿到具体新页再读取。这能把“没有创建目标页”和“创建了但读取交接未完成”分开。在工具层引入这种结果判断时，需要同时处理该动作并不保证开页的情况，不能给所有点击统一增加固定等待。 [Playwright 页面生命周期](https://playwright.dev/docs/pages)

Playwright MCP 的引用与工具参数沿用上游契约。其响应源码会把自动快照写成文件，显式 `browser_snapshot` 可返回内联正文。Aegis 当前产品组合应该完整评估这些输出如何进入模型的一次观察，包含文档身份、可执行目标及同一次动作后的页面状态。只调整截断长度或叠加引用样例，覆盖不了整个交接。 [Playwright MCP 快照指南](https://github.com/microsoft/playwright.dev/blob/main/mcp/snapshots.mdx) · [本次对应的上游响应源码](https://github.com/microsoft/playwright/blob/8124fc39233c4c349b9dbebd4abc4103738eae81/packages/playwright-core/src/tools/backend/response.ts)

本地已核对的 Browser Use 版本会在动作抵达页面后自动打印状态，并输出页面改变、导航或无变化，模型用状态核实结果。它把动作后的观察纳入执行循环。其工具和授权范围与 Aegis 不同，当前可借鉴的是完整的状态交付契约。 [Browser Use 该版本的观察与执行约定](https://github.com/browser-use/browser-use/blob/4b5b1b0aa0ab45a1d6a2a31984d37d3e748c0134/browser_use/ax.py)

## 本轮处置与提交边界

取消路径的固定侧栏结论仍单独保留。首次未开目标页已定位到广告接走真实输入、上游仍可能返回成功；跨 frame 旧几何已剥离复现，并补采浏览器内部转发及命中聚合时序，尚缺目标 root 查询表安装的直接回执。自动观察交付候选已落地并通过功能复测，输入偏移尚未修复，B02 效率改善尚未成立。

用户新增硬门槛是至少三次匹配复测都表现更好，并且有轨迹证明是哪个具体操作带来改善。x/y/z 的波动不满足这个门槛，不能挑 z 当结论。诊断中的两帧等待只进入测试钩子，当前还不能转成产品修复；需要相同 bundle、相同操作顺序的交替对照，并关联输入前同坐标 DOM 命中与真实接收 frame。

已按预定三组做相同 bundle 的交替对照，两组唯一差别是测试钩子在命中检查后、输入前等两帧。它也没有通过上述优化门槛。

| 对照轮次 | 不增加等待 | 只增加两帧 | 结论 |
| --- | --- | --- | --- |
| 1 | 一次开页，click 620ms | 一次开页，click 645ms | 都成功，没有变快 |
| 2，调换执行先后 | 一次开页，click 608ms | 一次开页，click 1266ms | 都成功，等待组更慢 |
| 3 | 实际进广告，click 1181ms，未开页 | 一次开页，click 636ms | 仅这一对支持继续研究，不能证明稳定优化 |

这是无模型的真实站点诊断，不是三次原题模型验收。先前分批“原流程 4/16、两帧组 16/16”的结果只产生假设，不能替代上述交替控制，也不能变成产品里的固定延时。 [三组同 bundle 对照](../../../.artifacts/browser-cu-release-bench-20261120/b02-browser-diagnostic-paired3.json) · [先前两帧试验](../../../.artifacts/browser-cu-release-bench-20261120/b02-browser-diagnostic-settled8.json)

按用户要求，每个问题在复现、修复、相关回归、独立复核与真实产品验收完整落实后，单独提交一笔包含实现、测试和记录的改动。试验中的局部修改继续留在该问题的验证流程内。若原题受不可控外部条件阻塞，提交记录必须写明部分通过的证据与边界。
