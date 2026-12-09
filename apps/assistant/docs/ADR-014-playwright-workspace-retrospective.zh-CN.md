# ADR-014 独立浏览器接入复盘与后续边界

2026-11-21。独立工作区和单条成功回执的限制已实现。下面分别记录已实现的行为、真实原题验收及后续待证实的边界。

[问题与原题验收台账](playwright-workspace-issue-register.zh-CN.md) 按影响列出各问题的责任组件、处理方案、前后结果和关闭条件。

## 为什么换执行路径后差距大

旧实现里，一份执行授权同时依赖 Aegis 窗口、共享标签、文档版本和浏览器回执。这样能保护用户正在使用的真实标签。代价是打开新标签或站点自动换页后，动作可能已经产生效果，而旧文档授权和回执无法交接，Host 随即结束整轮。近期题库的三个模型共有 17 个组合被同一个 `aegis-browser-executor-retired` 中止。用成功动作和已回答题目反推，容易把这些中止错估为模型不会用网页。

| 场景 | 旧轨迹 | 新轨迹与机制 |
| --- | --- | --- |
| N14 选作者后再选标签 | DeepSeek 在 6.6 秒收到 `select_option: unknown` 后整轮结束。网站提交表单可以换文档。 | 三款在同一浏览器会话观察新文档，继续选 `success`、提交并核对原句。Playwright 持有当前页与引用，动作授权的状态无需承担文档读取身份。 [旧轨迹](../../../.artifacts/browser-cu-release-bench-20261120/expansion-results/ex50-ds14a.json) · [新轨迹](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-dsn14d.json) |
| B23 上 Coursera 查专项详情 | GLM 开了专项页面，未读到正文。 | 明确列出新标签、切换，再从实际详情取证。GLM 用 97.1 秒完成名称、机构、项目和技能，仍在旧 105 秒以内。 [新轨迹](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-glb23d.json) |
| N09 与 N10 读取 iframe 和悬停 | 原路径在观察范围和实际动作上都有缺口。能答出常见标题或用户名，并不能证明工具看到了那个状态。 | Playwright 快照进入 iframe 内容，悬停由浏览器实际执行。用页面露出的标题与用户名验证，而后才计分。 [iframe](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-dsn09d.json) · [悬停](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-dsn10d.json) |
| N34 查免费 R 课 | DeepSeek 在打开查询页时收到 Native 超时，43.7 秒结束。 | Playwright 版在约 34.5 秒读到查询页，仍因模型没收束而用尽 180 秒。浏览器通了以后，残余失败的位置才看得见。 [旧轨迹](../../../.artifacts/browser-cu-release-bench-20261120/expansion-results/ex50-ds34a.json) · [新轨迹](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-dsn34c.json) |

近期题在各自已有的配对样本中按旧预算计算，DeepSeek 从 11/47 到 26/47，GLM 从 8/41 到 23/41。17 条旧版中止中有 5 条新版完整通过，4 条在旧时限内。Gemma 原 0/7 只有 1 条新确认通过，DeepSeek 原七题按旧预算从 3/7 到 2/7。B13 的原生路径曾能完成筛选，新路径遇到站点遮罩导致的点击超时。这些反例和新旧工作区起点、站点状态、模型接入差异一起限定了结论。收益最明确的是浏览器生命周期和观察执行能力，整题时延、成本与模型能力仍需单独看。 [完整统计](../../../.artifacts/browser-cu-release-bench-20261120/playwright-summary.zh-CN.md)

### 哪些值得保留，哪些做法该淘汰

| 角度 | 旧设计值得保留的部分 | 旧设计中应淘汰的做法 | 新设计的收益和代价 |
| --- | --- | --- | --- |
| 用户权限与数据 | 真实共享标签按 Profile、会话、文档和当前授权绑定。撤权、取消和新的用户输入可以阻止在途结果继续生效。对已登录标签或用户手动选择的网页，这仍是产品能力。 | 把旧写授权失效直接解释成任务结束。退役说明后续写需要停止，无法说明网页有没有变、现有证据还能不能回答。 | 独立浏览器中，Provider 管理自己的页面和引用，Aegis 管工作区范围与审批。独立会话默认缺用户已打开的页、登录态和手动操作历史，这类任务仍要单独判断是否适合该路径。 |
| 页内动作与换页 | 原生路径实际能完成部分复杂控件。B13 的 DeepSeek 与 GLM 曾通过，说明页面表层 DOM 与用户可操作目标之间的映射有价值。 | 在产品层逐个复制控件动作、选择器、等待、新标签交接，把网页语义和权限生命周期写进同一层。每多一种动作就扩大跨组件状态组合。 | Playwright 负责定位、可操作性检查和标签，常规 iframe、hover、自动提交换页可直接取证。控件遮挡和旧引用仍会发生，模型也会选错链接。新路径的 B13 真实变差，不能通过降低操作验证或强制点击把退化藏起来。 |
| 观察与上下文 | 旧共享读页有范围、来源和截断信号，结果能说明读了哪个文档及多少正文。这个信息契约仍可用于设计新能力。 | 把观测工具的成功、页面看起来可读、模型取得题目所需证据混为一谈。按题加提示词无法补充浏览器未返回的字段。 | 上游快照、查找和局部读取降低自建成本。无障碍树可能缺 CSS 星级、PDF 正文或分享结果。单条 12 KB 上限覆盖模型和会话接收的成功文本，原始快照开销与同一轮累计开销仍存在。 |
| 取消、未知与终答 | 现有 Native 控制面已经验证未知结果可核对一次，用户取消时不读，收到新指令时不丢用户输入。保留「结果未知」这一真实状态。 | 用 `unknown`、`timeout` 等字符串推断动作是否已执行，并逐个补例外。把报告卡点、模型发出最后文本和用户业务已完成当成相同状态。 | 工作区在不明结果时保守停止写，能防止重复操作。当前 Playwright 错误文本和本轮停止标记仍可能把定位前失败与派发后未知合并。修到可靠分类需要上游或执行边界能提供结构化证据。 |
| 可维护性与升级 | DSH 已负责队列、流、会话日志和真实终态的部分应继续复用。真实侧栏和原站轨迹的验证资产可以沿用。 | 让不同层重复表述会话、页面和终态，用少数题目能跑过来证明接口普适。 | 生产代码只承担产品策略，依赖也更集中。固定版本的 MCP 工具签名、错误合同、输出及文件目录仍受上游影响。Provider 更新需要跑同一组协议和侧栏回归，避免把浏览器版本差异当作模型波动。 |
| 延迟、成本与用户操作 | 旧同版预算、有难度梯度的原题和关键时间点能帮助定位改动收益。旧结果的耗时和 Token 应带口径保留。 | 全题通过率掩盖偶发连接错误、评测审批误拒和浏览器已做成但没终答。把测试中的自动批准次数忽略掉会低估实际用户负担。 | 在旧新版都按时通过的近期样本里，DeepSeek 整题中位数从 20.8 秒到 26.1 秒（11 个样本），GLM 从 16.7 秒到 30.9 秒（6 个样本）。新路径起点、审批与网络条件有差异，原因须逐段拆。Gemma B01 在自动批准下仍触发 48 次审批而没打开目标页，首优是停止无收益的循环。 |

这次可确认的是同一类交接障碍减少，同时露出了后段的失败。17 个旧版退役组合中，剩余 12 个新版表现为部分完成、站点验证、审批、上下文或接入问题，不能因旧退役标签消失就计为治愈。复测 240 个组合中 203 个核分，另外 37 个有明确未计分原因。新旧数据可以定位故障类别，无法把所有增益归因给单个技术选择。 [逐项与统计](../../../.artifacts/browser-cu-release-bench-20261120/playwright-summary.zh-CN.md)

审批与业务正确性也要分别验证。B17 练习商城题要求把背包放入购物车，Gemma 最终同时放入另外四件商品。批准只对应当次工具调用。操作是否命中用户目标，仍要看页面结果和实际副作用次数，尤其是在停止、回执晚到或冷恢复之后。 [B17 轨迹](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-gmb17g.json)

## 责任边界和这次改动

```mermaid
flowchart LR
  A[DSH 运行模型与任务] --> B[Aegis 工作区范围和单次审批]
  B --> C[官方 Provider 与 Playwright MCP]
  C --> D[本次浏览器结果]
  D --> E[DSH post-execute 中的 Aegis 文本上限]
  E --> F[DSH 会话记录和下一步模型输入]
```

- Playwright MCP `0.0.80` 负责观察与动作，包含 `browser_find` 和 `browser_snapshot` 的 `target`、`depth`。Aegis 暴露关键词查找并保留工作区范围校验。这个版本的正则查找同步扫描快照，不能观察取消，因此发布的接口只提供普通字符串，执行入口也核对相同规则。 [Playwright 快照工具](https://playwright.dev/mcp/snapshots)
- DSH `0.2.2-rc.1` 的 `tools/post-execute` 在下一步模型请求和会话写入前接收浏览器结果。Aegis 对成功文本回执执行每条 12,000 UTF-8 字节上限，保留完整行并明确标记截断。错误和动作状态沿用上游结果。真实侧栏的固定网页用例复现了 `CONTEXT_WINDOW_EXCEEDED`。此上限约束模型和会话记录收到的成功文本，MCP 内部仍会生成原始快照。 [DSH 执行管线](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/tool-execution-pipeline.md)

### 验证结果

- 真实 Aegis 侧栏、实际 DSH Provider 和隔离 Chromium 用同一测试网页。修复前会话记录收到 396,420 字节的快照，下一步报 `CONTEXT_WINDOW_EXCEEDED`。最终构建接收 11,789 字节的回执，模型收到的文字和会话记录逐字相同。测试模型用 `browser_find` 找到原快照节选里没有的目标，用返回引用局部读取，取得 157 字节内容并答题。八个侧栏场景全通过，覆盖单次批准、拒绝、取消、在途停止、共享阅读、会话隔离和拒绝混入的正则字段。另有 29 项浏览器上下文、审批与持久化边界测试通过。 [修复前回执](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-capred.json) · [修复后回执](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-capgate.json)
- GLM 5.3 的实站复跑验证了大回执接入。登山靴原题上一轮因上下文不足终止。在限制回执的构建上，实际读到三份截断结果并继续定位三个筛选，81.9 秒正常交答。测试审批拦下防水筛选点击，整题仍未完成。Gemma 童车原题补测被搜索框评测审批拦住，未走到搜索结果的大快照。实站使用回执限制的初版构建。最终构建收窄了查找模式并验证了真实引用，真实模型未再重复跑一轮。 [GLM 复跑](../../../.artifacts/browser-cu-release-bench-20261120/bounded-observation/wp-gln38t.json) · [Gemma 复跑](../../../.artifacts/browser-cu-release-bench-20261120/bounded-observation/wp-gmn41t.json)

## 开工判断与下一轮范围

**执行注意**。每次回归写清要验证的产品行为、测试环境和通过条件，固定用例优先用本机测试页。每完成一项就保存回执并更新台账。遇到 Codex 安全检查中断时，记录提示、时间和中断位置，恢复后从最近已验证的用例接续。重复疑似误拦按官方渠道反馈。

**可以开始打磨。第一阶段只做独立工作区的无工具终答验收，用来验证任务如何结束。** 先在固定网页做对照，再决定能否接入一个明确的触发条件。这个范围足以覆盖日志里长时间空转和拿到证据却无终答的两种后果。它也能独立测试，暂时无需改变 Provider、复用写授权或判断网页动作已经完成。

先做收尾的理由是本库已有可复验的 DSH 接法，而且问题可以用固定结果复现。B13 虽然影响获批操作，需要 Provider 先给出可信的派发状态。增加工具或换 Provider 也会改变观察范围和评测成本，留到有对应的证据缺口及候选能力时独立对照。

### 先验证可以复用的机制

当前 Native 的受控回归已有一个可核对的做法。DSH 在 `pre-step` 前组装可见工具，所以 Native 在工具描述时撤掉工具，并在实际执行入口限制相同回合。它允许一个普通模型请求读取已保存的核对证据。`pre-step` 的 `reject` 会结束步骤，`concludeTurn()` 会结束回合，两者都不会再发一次终答请求。原生选择控件测试本轮已重跑通过，验证了只能核对一次、终答无工具、主动取消不会核对、用户转向会完整交给新问题。可借用的是 DSH 的现有回合和工具准入方式，Native 的文档续权逻辑仍属于 Native。 [原生回退实现](../src/host/browser-context.ts#L294) · [已有回归](../tests/select-option-host.test.ts#L128) · [DSH 执行管线](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/tool-execution-pipeline.md)

| 第一阶段合同 | 输入、结果与停止条件 |
| --- | --- |
| 触发来源 | 输入是当前已绑定任务的测试预算信号及已持久化的工具事件。先用测试值证明闭环。上线阈值和是否启用反复调用检测由对照数据另定。 |
| 终答机会 | 当前用户请求仍有效时，DSH 至多追加一个正常模型步骤。该步骤获得原问题和已有证据，展示给模型的工具集合为空。模型发出未声明工具时，实际执行入口也拒绝。观察真实 `turn/end`，确认没有隐式再跑一轮。 |
| 用户主动停止或转向 | 如果已有批准或工具调用在途，先等 DSH 和现有取消机制把它结算。停止或授权撤销优先于终答，且不得派发新的浏览器动作。用户发了新问题时沿用 DSH 队列，原轮无权抢占新输入。模型或预算服务失败时保留实际故障，报告现有证据到哪一步。 |
| 业务结果 | 资料查证可报告已核实或仅部分核实。动作题只有收到充分的网页效果证据才能称成功。因预算结束且缺证据要能明确说未核对，不能从收尾原因推导动作成功、失败或网页不存在。 |
| 改动位置 | 沿用 DSH 的工具选择、执行准入和回合承载。在已有的 Playwright 工作区 executor 接入收尾，同一作用域重复注册会被 DSH 拒绝。触发从已结算结果登记，在下一次工具描述前生效，绑定请求 ID、轮次和步骤。若固定版本无法证明终答只发一次，停在可复现的接口缺口，等待可用上游能力。 |

### 用什么证明第一阶段可以进入真实调优

1. **错误重复的反例。** 固定页重现类似 N25 的无效定位。真实 N25 连续对同一定位发起 9 次调用，后来仍在约 143.1 秒读到榜单，说明单凭错误次数提前强制结束也可能切掉后续有效策略。测试要验证预算到边界可控收尾，并允许预算内尝试不同有效路径。 [N25 轨迹](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-gmn25j.json)
2. **充分和不足的证据对照。** 固定页模拟 N26，在终答前保留足够证据。原题 DeepSeek 约 133.0 秒读到 Apple 更新说明、157.7 秒读到兼容机型，之后仍继续跳页。另设 N34 型负例，模型读到了目标查询页，仍缺 `Free` 标签及授课语言，只能报告已查到的部分。两轮从同一个受控路径覆盖无工具终答、故意伪造调用、模型服务失败和主动停止。看终答及可核验来源。 [N26 轨迹](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-dsn26d.json) · [N34 轨迹](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-dsn34c.json)
3. **仍在进展的对照。** B15 用 20 次调用读完十页，光 `snapshot {depth:6}` 就重复了八次，每次目标状态可能不同。选分页、换标签、站点自动提交后的新文档做正对照，证明正常进展能继续。只有输入、目标身份和有效结果都核对后，才有证据谈「无进展」。只共享 URL、相同选择器、字节数或达到固定次数都不够。 [B15 分页](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-dsb15d.json) · [N14 换页](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-dsn14d.json)
4. **可复验的对照口径。** 固定同一版 Provider、相同网页 fixture、同一问题和审批路径，留住首个有效证据、最后一个有效证据、工具轮次、真实页面效果数、终答和终止原因。墙钟与等待批准单列，评测控制器拒绝单列。固定页回归过关后只复测上述最小原题集和代表模型。按原题等预算对照，同时记录较宽时限下能否完成。全量题库留到行为默认启用或需要判断整体回归时使用。

## 逐项修复记录

### 1. 预算用尽后只发一次无工具终答

可信部署配置 `playwrightStepBudget` 可以为独立工作区设置步骤预算。预算按 DSH 步骤编号计算，在该步有工具批次且批次已结算后触发。该批已批准的工具照常结算。配置缺省时保持既有行为。它衡量步骤，允许同一步含多个工具调用。确定对用户默认启用前，还要独立考虑墙钟、Token 余量和长任务进展。

当前请求有效时，下一步用 DSH 原有的模型路径直接作答。工具声明为空，审批前的执行钩子也拒绝模型伪造的调用。用户停止、转向和预算步在途或终答在途的权限撤销，分别沿用 DSH 停止和工作区权限。正常结束先解除撤销监听，再释放该次工作区权限。部署配置、类型构建和 Host 相关回归通过 10 项。真实侧栏用受控模型验证 13 项，包含预算步在途和终答在途的转向，网页没有额外动作。无预算时另有 8 项侧栏回归通过。 [实现](../src/host/playwright-workspace.ts) · [侧栏记录](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-endboth.json) · [无预算对照](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-endcompat.json)

| DeepSeek 原题 | 旧 Playwright 记录 | 本次结果 | 原题判定 |
| --- | --- | --- | --- |
| N34，在 Coursera 找带 Free 标签的 R 课程并核对授课语言 | 180.1 秒、561,688 Token，无终答 | 按 10 步实验预算触发并给出一次终答，57.9 秒、109,184 Token。实际找到查询结果，答复保留了免费标签和授课语言未核实。 | **部分通过**。两次轨迹并非同一页面动作序列，耗时和 Token 差异是观测值。直接核实的改进是预算触发后能作答，保留证据缺口。 [复跑](../../../.artifacts/browser-cu-release-bench-20261120/playwright-closing-10-results/wp-dsn34v.json) |
| N26，从 Apple 支持页核对 iOS 17 新功能和 iPhone 12 | 180.0 秒、1,057,791 Token，无终答 | 25 步预算未触发。96.7 秒、190,612 Token，读到官方机型清单，评测控制器拒绝手册目录点击。另一轮在 15 步触发收尾，74.5 秒、163,440 Token，读到 Apple 的功能更新，机型页面重定向，答复注明兼容性只基于已有知识。 | 两次均为**部分通过**，各自只核实了原题的一半，15 步也可能过早截断。 [25 步](../../../.artifacts/browser-cu-release-bench-20261120/playwright-closing-25-results/wp-dsn26u.json) · [15 步](../../../.artifacts/browser-cu-release-bench-20261120/playwright-closing-15-results/wp-dsn26v.json) |
| B15，统计十页名言的前三位作者 | 107.3 秒、413,168 Token，完整完成 | 25 步预算未触发。91.7 秒、426,509 Token，在第 23 步完成终答；第 10 页正文已读，三位作者和名言数与计分规则一致。首次重跑遇到模型接入超时，单独记账。 | **通过**，证明该测试预算容许正常分页。 [复跑](../../../.artifacts/browser-cu-release-bench-20261120/playwright-closing-25-results/wp-dsb15v.json) |

N34 的 14 步对照在第 13 步因评测控制器拒绝滚动而提前结束，80.7 秒、132,264 Token。N26 的 23 步对照在第 18 步结束，88.9 秒、143,980 Token，同样因目录点击被评测控制器拒绝而没有核实原题要求的两项事实。这两轮均未触发预算。 [N34 对照](../../../.artifacts/browser-cu-release-bench-20261120/playwright-closing-14-results/wp-dsn34u.json) · [N26 对照](../../../.artifacts/browser-cu-release-bench-20261120/playwright-closing-23-results/wp-dsn26w.json)

### 2. 审批期间文档变化

固定页在点击审批卡出现后，于同一个 URL 重载成新文档。批准后 CSS 选择器 `#target` 点击了新文档并造成一次真实效果。旧的 Playwright 引用在同样场景失效，无网页效果。未换页的引用正常执行一次。URL 比较会遗漏这里的同址重载。用新快照在调用前再次核对也存在时间缝，还可能建立一份新的引用映射。 [固定网页记录](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-driftall.json)

Host 现在通过 DSH 私有工具集合向同一个 Provider 查询 Chromium 的主框架 ID、loader ID 和页面地址。审批卡显示目标页面地址，隐藏查询参数、片段和凭据。用户批准后再次查询，身份不一致时旧批准到此结束，页面需重新观察并批准。点击、回车和已有标签管理动作共用这个检查。新建标签按原流程审批。探针不会注册为模型工具，沿用当前任务与执行信号。首次查询可能让 Provider 创建隔离的空白页，崩溃页也可能被 Provider 重建。实际网页导航和输入仍走单次审批。 [实现](../src/host/playwright-approval-document.ts) · [审批入口](../src/host/playwright-workspace.ts#L150)

真实侧栏用固定模型依次验证 CSS 点击、快照引用点击、直接回车三种同址重载，目标页副作用均为零。两个同址标签中，原目标自行关闭后滑入旧序号的第二个标签仍打开。拒批及伪造私有工具零副作用，稳定页只点击一次。标准构建、58 项相关回归和 8 组普通侧栏场景通过。独立复审核对了内部入口、会话信号和上游索引映射。探针校验与 MCP 实际派发仍是两个步骤。在途换页需要 Provider 将身份断言带到动作执行侧。 [七组固定侧栏](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-docidx2.json) · [普通侧栏回归](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-docnorm.json)

B17 的 Gemma 复跑实际加入一个 Sauce Labs Backpack，购物车页的计数与正文一致。旧轨迹多出了四件商品，两次模型选择了不同的控件。这次证明该原题可以正常通过，也验证防护未挡住正常登录、加购和读回；同一文档里的宽泛选择器仍由目标定位和审批证据单独约束。 [旧轨迹](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-gmb17g.json) · [新轨迹](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-gmb17i.json)

**审批按钮身份与手势。** CU-28 在真实侧栏用 Chromium 输入事件复现。先在旧确认卡的「允许」按钮上按下，转向后等新卡出现在同一坐标，再松开。修前按钮节点被复用，浏览器产生新卡的 `click`，侧栏实际提交了新卡 ID，DSH 允许了新任务的建页。旧 ID 在服务端仍被拒绝，故根因在输入绑定到按钮的环节。每次展示新建操作按钮，只接受当前展示实例的事件，收回卡片时同步解除旧按钮。相同卡片正常重绘保留焦点，已有审批处理仍核对卡和请求。修后同坐标复跑只看到旧卡按下和新卡松开，没有误批准。新的完整点击正常批准，旧页没有点击，服务端只有新任务获批后的一次点击。八个普通侧栏场景和独立审查通过。触屏与键盘跨卡激活尚未做同类实测。 [按钮实现](../src/client/action-approval.ts) · [W3C 指针事件](https://www.w3.org/TR/pointerevents3/#event-dispatch) · [修前真实侧栏](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-gestbad.json) · [修后真实侧栏](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-gestok.json) · [普通侧栏](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-gestnor.json)

正式构建通过，审批和授权专项自动测试 30 项全过。99 项扩大回归的首轮暴露了继续任务测试只等待已为空的 `next-turn` 队列。测试改为等待 `next-step`、`next-turn` 都为空再检查继续按钮，复跑该项通过。扩大回归复跑为 98/99，单个失败是共享页断线重连的显示断言，单独重跑通过。N14 正常审批和真实读取在按钮改动后再跑完整通过，29.3 秒、47,471 累计 Token，实际从结果页读回 Einstein 的原句。 [队列等待断言](../tests/task-continuation-app.test.ts) · [N14 修后原题](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-gmn14s.json)

### 3. 动作错误和迟到回执

真实侧栏固定网页覆盖了三条执行路径。目标不存在时，模型拿到明确错误，重新定位并经新审批后成功点击一次。遮挡持续到 5 秒的 Playwright 超时，网页上没有点击效果。服务端已收到导航请求而回执未返回时，MCP 超时，模型伪造重试也被拒，无第二张审批卡或重复请求。这三条通过的是现有保守行为。遮挡日志能说明这次发生了什么，Provider 尚未给通用的「已派发」字段，无法为所有点击超时开放自动重试。 [侧栏记录](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-ackproof.json) · [Playwright 可操作性](https://playwright.dev/docs/actionability)

B13 复跑用时 46.0 秒，31,297 Token。DeepSeek 从未筛选的真实列表找出 Pixel 2 和 Pixel 3，但实际 Apple 点击被页面标签遮挡，超时后第二次点击被 Host 拒绝。原题要求真正在网页完成筛选和排序，本次只记**部分通过**。这里的责任依次是站点的控件结构、模型的首选定位和 Host 缺少可靠派发事实后的保守停止。 [B13 复跑](../../../.artifacts/browser-cu-release-bench-20261120/playwright-closing-25-results/wp-dsb13u.json)

另用锁定 DSH 队列、MCP stdio、官方 Playwright MCP 和真实 Chromium 复现正在等待的点击。Host 发取消后约 1 毫秒即收到客户端拒绝，随后还能成功取快照。测试服务器在这之后才启用按钮，仍于约 0.54 秒后收到旧点击的 POST。锁定版 MCP 已将取消信号传到工具处理入口，点击处理器没有将它交给 Playwright 定位器。同一固定页直接调用 Playwright 1.63 的 Locator 和 ElementHandle，给 click 传入 signal，两条路径取消后的控件计数和服务端 POST 都为零。用执行端停止事实及服务端效果验收，客户端拒绝和快照成功各自只能证明对应请求的结果。 [实测时序](../../../.artifacts/browser-cu-release-bench-20261120/playwright-click-cancel-probe.json) · [复现脚本](../../../.artifacts/browser-cu-release-bench-20261120/probe-playwright-click-cancel.mjs) · [Playwright Locator](https://playwright.dev/docs/api/class-locator#locator-click)

已发布的 Playwright MCP 0.0.86 仍可复现上述旧点击，DSH Provider 0.2.2-rc.5 也仍依赖 MCP 0.0.80。公开 API 可以提供浏览器上下文。点击处理器及其取消链仍由官方 MCP Server 持有。关闭上下文会丢掉工作区，借入的上下文则由原所有者持有。上游候选基于发布包对应的 Playwright 提交 `8124fc39`，只把 MCP 已有信号接到 click 和 dblclick。官方构建通过。在真实 DSH 队列、MCP 和 Chromium 固定页上，稳定单击仍正好一次。取消单击和双击后，明确恢复控件可操作性并等过动作超时，两例的 DOM 点击和服务端 POST 均为零。 [新版对照](../../../.artifacts/browser-cu-release-bench-20261120/playwright-click-cancel-mcp-086-probe.json) · [候选补丁](../../../.artifacts/browser-cu-release-bench-20261120/upstream-playwright-mcp-cancellable-click.patch) · [候选回执](../../../.artifacts/browser-cu-release-bench-20261120/playwright-click-cancel-source-probe.json) · [Playwright MCP API](https://github.com/microsoft/playwright-mcp#programmatic-usage) · [DSH 发行元数据](https://registry.npmjs.org/@deepseek-ai%2fdsh-experimental-browser-use-playwright-mcp/0.2.2-rc.5)

真实侧栏点停止时，原配置仍在按钮随后变可用时发出了旧点击。旧侧栏只显示「本轮已停止」。现有 Host 在已批准并进入执行链的动作因取消丢失确定回执时，持久化同一次调用的 `TOOL_OUTCOME_UNKNOWN`，侧栏在释放按钮前提示先核对网页。未批准、入口已取消以及明确的 `ABORTED_BEFORE_DISPATCH` 仍按原行为处理。若取消发生在 Provider 等待派发期间，而下游未返回派发阶段，旧批准按结果未知处理。真实侧栏和独立复审均验证了结果未知提示，现有产品依赖的旧点击仍收到一次 POST。候选的取消只针对等待中的单击和双击，已派发输入、其他动作、文档原子绑定单独验收。 [旧侧栏](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-stopred.json) · [当前侧栏](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-stopsafe.json) · [Host 回执](../src/host/playwright-workspace.ts#L218) · [侧栏投影](../src/client/transcript.ts#L279)

隔离 Aegis 测试镜像只替换 DSH Provider 启动的 MCP CLI。保留真实 Chromium 侧栏、审批、DSH 会话和产品代码。先读取空白页后，稳定点击一次。点击停止并看到正式中止后才启用按钮，页面确实收到启用信号，等过默认 5 秒点击超时仍为零次 POST。由于取消通知本身没有执行端确认，侧栏仍显示结果未知。首次未预热的候选导航报 `UNKNOWN_TOOL`。0.0.86 单独复现了首次空白页探针会向 DSH 发送工具列表变化通知，真实 Aegis 在同一步原工具失效。升级前需解决启动时列表刷新的兼容性并重测首个动作。 [镜像准备](../../../.artifacts/browser-cu-release-bench-20261120/prepare-playwright-click-candidate-runtime.mjs) · [首个动作失败](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-stopc2.json) · [真实侧栏候选](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-stopc3.json) · [MCP 取消规范](https://modelcontextprotocol.io/specification/2025-11-25/basic/utilities/cancellation)

**首次导航候选修正。** Playwright MCP 的初始列表已是空目录。把创建新 Context 时用于比较的动态工具签名初始化为 `[]`，首次空白页及重建空白页各少一次误发通知。修改前后用同一上游源码和真实 Chromium 对照，验证 WebMCP 工具能注册、调用、离开页面后被移除，再打开可重新注册，浏览器关闭或断开也会清掉旧工具，真正变化的通知次数相同。去掉预热后，隔离 Aegis 的第一步经原审批成功导航，稳定点击一次，等待时点停止后零次 POST。正式依赖仍待接入。Aegis 的工具白名单不开放页内动态工具，DSH 内部仍会同步整个 Session 的目录，真正目录变化和已批准静态工具同时发生的情况需单独验证。 [上游补丁](../../../.artifacts/browser-cu-release-bench-20261120/upstream-playwright-mcp-empty-tool-catalog.patch) · [修改前协议](../../../.artifacts/browser-cu-release-bench-20261120/playwright-webmcp-catalog-before.json) · [修改后协议](../../../.artifacts/browser-cu-release-bench-20261120/playwright-webmcp-catalog-after.json) · [无预热侧栏](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-coldcat.json) · [MCP 工具目录](https://modelcontextprotocol.io/specification/2025-11-25/server/tools)

**点击生命周期候选验收。** 四组真实侧栏的第一步都是未经预热的直接导航。稳定点击产生一次请求。点击仍在等待时触发 Stop，或通过侧栏的撤权接口结束同一个请求，两组随后都让按钮恢复可操作性，5.2 秒内服务器计数均为零。第四组先被服务器收到一次 POST，返回浏览器的响应仍挂起时再点停止。解除挂起后再等 5.2 秒，服务端仍只有那一次请求，侧栏按本轮持久化结果提示先核对网页。隔离候选有 Playwright 的信号补丁和空目录补丁，正式产品保持原依赖。已发送输入的通用派发回执、等待中转向与其他动作单独验收。 [四组真实侧栏](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-catlife3.json)

**取消的覆盖范围。** 同样的真实 DSH 队列、MCP stdio、隔离 Chromium 和本地网页，分别延迟按钮可点、指定选项出现、输入可编辑、表单第二字段可编辑及悬停目标可见。每组先确认工具请求已经发出，取消组确认客户端已停止等待并发出同一调用的 MCP 取消通知，随后才开放控件。在 3 秒动作超时之外统计服务端事件，两种正式 MCP 均为 5/5 动作在取消后生效，仅接点击的候选为 4/5。沿用 Playwright 的 AbortSignal 接入下拉、输入、填表和悬停后，五个正常样本均有预期网页事件，五个取消样本均无待执行事件。回读证实第一字段保留取消前的值，第二字段仍空。上游构建通过，报告记录源码提交和构建产物哈希。 [基线](../../../.artifacts/browser-cu-release-bench-20261120/playwright-action-cancel-locked-initial.json) · [候选源码补丁](../../../.artifacts/browser-cu-release-bench-20261120/upstream-playwright-mcp-cancellable-controls.patch) · [动作矩阵](../../../.artifacts/browser-cu-release-bench-20261120/playwright-action-cancel-source-verified.json)

同一候选镜像用真实 Aegis 侧栏通过六组。正常点击一次。等待中的点击经停止或撤权均为零，等待中的下拉选择经停止为零，等待中的悬停经撤权为零。另一次在停止前 145 毫秒已收到 POST，放行迟到回执后仍只收到这一笔。五组取消均显示本轮批准操作结果未知。Gemma 实站原题 N14 验证正常选择和换页，26.4 秒、49,788 累计 Token、8 次工具调用。选作者自动换页后旧引用失效，重新观察并选中 `success`，提交并从页面读出正确原话。独立复审核对了实际事件顺序和原题证据。 [六组候选侧栏](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-actlife.json) · [Gemma 原题](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-gmn14u.json)

Playwright MCP 最新发行仍是 0.0.86，DSH Provider 的 `next` 版本 0.2.2-rc.5 仍固定 MCP 0.0.80，上游主分支的点击处理仍未把信号交给 locator。DSH 官方关闭会关闭所有相关会话或退役整个 Agent，对单个已批准操作的取消缺少适用入口。MCP 客户端发出通知后在本地停止等待，通知并不证明服务端已完成取消。候选保留结果未知提示，派发与回滚不能由本地错误推断。其他会话并发、导航与无目标按键仍需各自验收。 [Playwright MCP 发行](https://github.com/microsoft/playwright-mcp/releases/tag/v0.0.86) · [DSH Provider 发行](https://registry.npmjs.org/@deepseek-ai%2fdsh-experimental-browser-use-playwright-mcp/0.2.2-rc.5) · [Playwright 上游](https://github.com/microsoft/playwright/blob/99d4c415db3794d1c989be16ac4987f4529e3220/packages/playwright-core/src/tools/backend/snapshot.ts) · [MCP 取消协议](https://modelcontextprotocol.io/specification/2025-11-25/basic/utilities/cancellation)

**等待中的网页动作遇到转向。** 在原按钮不可用时提交新网页任务。旧 Host 收到 DSH 的下一步输入，放行后旧按钮仍点击一次；新任务被同一轮采纳，网页工具因实际授权请求不一致而被拒。新 Host 只在当前请求的 Playwright 工具批次存活期间监听真实用户转向，用 DSH 的 `cancel(keepInbox)` 结束旧轮，把原用户消息移到下一轮队列。明确的转向会结束旧批次，其他已排队输入保留队列顺序。侧栏新任务使用独立请求 ID，重新批准开标签与点击；模型看到的标签清单确认旧页面仍开着。候选在 DSH 收到转向后 8 毫秒结束旧轮、11 毫秒开启新轮，旧网页 0 次请求，新网页 1 次。锁定版同样正确换轮，旧网页却仍收到 1 次迟到点击，新网页也收到 1 次；两者均显示旧批准结果未知。发布验收要分别查 Host 日志、两轮审批和实际两张页面，单看已中止不能判断旧动作是否停住。 [DSH 生命周期](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/agent-lifecycle.md) · [Host](../src/host/playwright-workspace.ts) · [旧 Host](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-steerred.json) · [候选](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-steerg1.json) · [锁定版负例](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-steer80.json)

正式构建和 50 项定向自动测试通过。锁定依赖上复跑 11 项收尾与 13 项低余量侧栏用例，均通过，分别覆盖终答中转向和工具批次中转向。独立复审核对了请求 ID、两轮日志、旧标签仍在以及本地服务端实际请求数。真实 Gemma B05 的正常点击对照耗时 108.0 秒、233,417 累计 Token，13 次调用。目标文字的等待超时，重试被广告 iframe 拦住。虽然最终答案文本正确，原题评分仍因缺少页面文字回执判为未通过。 [收尾侧栏](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-steerend.json) · [低余量侧栏](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-steerprs.json) · [Gemma B05](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-gmb05v.json)

**旧操作仍在等待确认时转向。** 真实侧栏先显示旧点击确认，用户排队一条普通消息，再用下一步补充发起新网页任务。旧按钮事先已可用。DSH 先记录普通消息进本轮结束队列，再记录新网页任务进下一步，随后以同一请求 ID 把它重新排在普通消息之后。原轮终止，旧确认结算为取消，回执为 `ABORTED_BEFORE_DISPATCH`。旧 ID 的批准请求在取消后和新卡显示时重发，均返回 HTTP 409。普通消息先回答，该轮网页工具为零。新任务以自己的请求 ID 开轮，经两次新确认恰好执行一次点击。独立审查核对了原始事件与服务端请求，锁定版未改产品代码。N14 的正常审批流程也用同一构建复跑，Gemma 28.8 秒、48,583 累计 Token、8 次工具调用，结果页同时显示两个选中项和原句，整题通过。 [待审批转向侧栏](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-aprvheld.json) · [N14 原题](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-gmn14z.json)

**导航取消的两个执行阶段。** Playwright 接收取消信号后可以拒绝尚未发送的调用，或停止等待已经派发的 Chromium 导航。固定页保持初始 GET 的响应未发送，等真实侧栏记录中止和结果未知后才放行 302。产品锁定版、控件取消候选和导航信号候选都跟随了一次迟到跳转，目标页又发出一次脚本 POST。直接 Chromium 探针同样验证 `page.goto` 已报取消但浏览器仍提交了目标页。`Page.stopLoading` 及时送达时阻止此跳转，原页仍开着。让同一标签的后续导航先抵达服务器，再送旧停载命令，新导航实际报 `net::ERR_ABORTED`。该 CDP 命令作用于整张页，应用需要能把实际停载结算与同页接续精确排序后才能依靠它。 [官方导航 API](https://playwright.dev/docs/api/class-page#page-goto) · [CDP 停载](https://chromedevtools.github.io/devtools-protocol/tot/Page/#method-stopLoading) · [锁定版侧栏](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-nav80.json) · [直接探针](../../../.artifacts/browser-cu-release-bench-20261120/playwright-navigation-cancel-direct.json)

独立候选沿用 Playwright 的信号接入直接导航、回退、建标签和加载等待。真实 Chromium 加受控 BrowserBackend 固定用例中，0.0.86 在执行前已取消时仍打开目标，取消的回退仍换页。候选两例均保持原状态。另一组在空白页已经建好、工具还没收到创建回执时取消，新请求先把原标签打开到 `/ready`。中间候选已经挡住旧目标 GET，晚到回执仍把当前标签改成空白页。终版在选定活动标签之前检查信号，旧目标 GET 为零、当前标签仍是 `/ready`，已经创建的空白标签仍在。普通导航仍成功。此组的创建回执由测试控制器挂起，具体交错在 BrowserBackend 和真实 Chromium 上验证。正式产品依赖仍是原锁定版。 [候选补丁](../../../.artifacts/browser-cu-release-bench-20261120/upstream-playwright-mcp-cancellable-navigation-wait.patch) · [发行版对照](../../../.artifacts/browser-cu-release-bench-20261120/playwright-navigation-guards-mcp-086.json) · [中间版抢标签](../../../.artifacts/browser-cu-release-bench-20261120/playwright-navigation-guards-candidate-focus-baseline.json) · [终版](../../../.artifacts/browser-cu-release-bench-20261120/playwright-navigation-guards-candidate.json)

终版隔离构建、Playwright TypeScript 检查和独立复审通过。在同候选的真实 Aegis 侧栏，正常导航读到目标页，Stop 对照仍显示结果未知并跟随迟到跳转。正常点击转向的上一组候选回归继续为旧页 0、新页 1。B23 原题按证据单独验收。Gemma 53.4 秒、75,089 累计 Token、8 次工具调用，取得 Coursera 官方详情、机构、技能和专项描述，实际实践项目正文未取得，记部分。GLM 复跑在输入计数时结束，本轮没有 GLM 实站动作。 [终版侧栏](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-navguard.json) · [上一组候选转向回归](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-navsteer.json) · [Gemma B23](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-gmb23v.json) · [GLM B23](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-glb23v.json)

**等待执行端确认后再接续。** 进一步的隔离候选在 Playwright MCP 确认本地自建、非共享的 Chromium 工作区后启用官方 Semaphore。取消只在已经进入 `goto` 或 `goBack` 的调用中针对当时的 Page 发送 `Page.stopLoading`。旧确认返回后释放该工作区的执行许可。排队中已取消的输入获得许可后再次检查信号，不能执行业务操作。CDP 返回失败或 5 秒内未确认时，当前 Backend 拒绝后续工具，其他独立工作区继续运行。初始请求已到站、后续站点脚本或页面已经发生的操作仍可能有外部结果。界面保留同一已批准工具回执的结果未知说明。 [Playwright CDP 会话](https://playwright.dev/docs/api/class-browsercontext#browser-context-new-cdp-session) · [Chromium 停载](https://chromedevtools.github.io/devtools-protocol/tot/Page/#method-stopLoading) · [候选源码](../../../.artifacts/browser-cu-release-bench-20261120/upstream-playwright-mcp-navigation-stop-ack.patch)

真实 Chromium 固定检查四组通过。刻意扣住停载命令时，同一 Backend 的后续 GET 为 0，另一工作区仍能打开页面。实际确认返回后，同页新请求才到站，导航和回退均验证。等待期间取消一个本身没有信号检查的上游关页工具，原页仍可接续。两组分别注入拒绝和超时，后续工具均未访问网页，旧请求仍可能跟随迟到跳转。真实 Aegis 侧栏另有四组，通过正常重定向、停止、转向和同一张标签的新导航。两轮旧导航均只见初始 GET，挂起连接在返回 302 前关闭。新一轮重新审批后访问目标并发出一次 POST，各轮提示按本轮证据核对。同构建又通过六组控件侧栏回归，停用等待点击、选择或悬停时零副作用，站点已收到的点击 POST 保持一次。独立复审、候选构建和类型检查通过。 [执行端固定对照](../../../.artifacts/browser-cu-release-bench-20261120/playwright-navigation-stop-order.json) · [真实侧栏](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-navack2.json) · [控件侧栏](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-ackctrl.json)

B23 用同一候选复测 Gemma，56.1 秒、87,266 累计 Token、9 次调用。站内点击后切至新开标签，再从实际详情页读到机构和技能。页面只给出有实践项目的提示，模型没有取到专门描述该项目的正文，继续记部分。当前证据覆盖本地独立 Chromium 的显式导航链。已提交输入触发的自动跳转、附接浏览器与确认失败的专用侧栏提示另验。 [本轮 B23](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-gmb23w.json)

B13 上次 DeepSeek 在生成前的 Token 计数失败，浏览器调用为零。Gemma 在当前产品上 41.3 秒、58,172 Token，进入商城后定位失败，改用原引用后又被 Apple 装饰标签遮挡。无预热候选的 Gemma 第一项直接导航成功，实际动作仍卡在同一个遮挡。全轮 93.5 秒、486,819 Token，55 次工具请求中有 51 次在停止状态被拒，实际批准共三次。记录这 51 次为被拦截的模型请求。原题两轮均未完成筛选与排序。 [DeepSeek](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-dsb13w.json) · [当前产品](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-gmb13k.json) · [无预热候选原题](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-gmb13l.json)

**已停止操作的工作区收尾。** 守卫把当前工作区停用后，Host 等官方 DSH 执行器结算该批回执，沿用现有的至多一次无工具终答。作用域限定为当前已绑定的请求和模型步骤。用户停止、撤权和转向仍能先结束该请求。旧版从整段错误找 `timeout`，连不存在的 `#timeout` 都会误判，现优先使用结构化返回，文本兼容只识别诊断行。固定页确认无效目标可重新定位再审批，遮挡零副作用，迟到回执只保留一次原请求。 [Host 实现](../src/host/playwright-workspace.ts) · [错误对照](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-outcomefin.json) · [DSH 批次回执](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/tool-execution-pipeline.md)

真实 Gemma 第一次收尾暴露了发送契约。锁定 SDK 在仍有历史工具回执时为部分代理注入 `tools: []`，公司网关返回 HTTP 400。公司模型适配器在计数与生成的共同边界省略空目录和关联选项，保留历史回执与正常工具目录。正式依赖的构建及 64 项定向自动测试通过。固定侧栏的计数服务和生成服务共同拒绝空数组，操作停用的 11 项及低余量的 13 项均通过。操作停用组中 9 次终答请求省略了字段，正常继续与转向后的普通聊天恢复原目录，两组网页副作用均为零。独立审查复核了实际侧栏请求和同一原题的正式事件。 [发送实现](../src/host/token-budget.ts) · [操作停用侧栏](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-wireend.json) · [低余量侧栏](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-wirepress.json)

同一个隔离 Playwright 候选的 Gemma B13 复跑用时 35.2 秒、32,605 主 Agent SDK Token。工作区收到 Apple 遮挡错误后，只生成一条文字终答，没有后续工具请求。锁定版另跑 45.8 秒、75,510 Token。文本定位的三次点击有成功回执，价格排序超时。网关接受收尾请求后，Gemma 仍在这一次模型响应里要求操作，执行守卫在审批前拒绝，侧栏无文字终答。两轮都未验证用户要求的完整筛选、排序和价格。无工具请求、无额外操作和用户是否拿到可理解的答复需要分别验收。 [网关失败](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-gmb13m.json) · [候选 Gemma 终答](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-gmb13n.json) · [锁定版 Gemma](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-gmb13o.json) · [问题与原题台账](playwright-workspace-issue-register.zh-CN.md)

CU-24 修复了已拒绝额外调用后显示的卡点。Host 还是先交给官方执行器以空工具集结算，再用 DSH 可持久化的错误码结束本轮。侧栏从对应轮的终态取原因，保留模型已写的正文和已批准动作结果未知的信息。页脚实时错误缺少轮次，只显示当前出错状态。停止、转向、撤权仍走既有 DSH 路径，独立审查核对了终态来源和取消优先级。构建和 51 项针对性自动测试通过。真实侧栏分别从停用和预算两条入口跑了 11 与 13 项，额外操作被拒绝，网页副作用均为零。 [Host](../src/host/playwright-workspace.ts) · [DSH 会话终态](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/subsystems/session.md) · [修前侧栏](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-delivred.json) · [停用回归](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-delivui.json) · [预算回归](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-delivprs.json)

**回车与切标签的停止验收。** 两个候选执行点补齐信号检查。无目标 Enter 在 `waitForCompletion` 真正调用键盘前检查。切标签在 `bringToFront` 和工具同步返回后、提交 `_currentTab` 前检查。相同 Aegis 真实侧栏和 DSH 构建的前后对照各五组跑齐，测试 CLI 为指定本机页设置可重复的等待窗口。回车获批后 Stop，先确认服务端收到取消信号再放行，前一版候选仍发一次 POST，修后为零。先送达网站再 Stop 的 POST 两版均保留一次且没有重发。切页回执晚到时，下一轮在其放行前已进入 DSH 工具调用，旧操作结算后继续列标签并回车，前版实际命中第二页，修后命中原来的第一张。正常切第三张仍命中第三张。全部 Stop 都由用户触发，侧栏仍明确提示已批准操作的结果未知。物理前台切换此前已发生，此次修复只能守住后续操作目标。独立审查核对了原日志、真实请求和前后构建身份。[独立差异](../../../.artifacts/browser-cu-release-bench-20261120/upstream-playwright-mcp-key-tab-stop.patch) · [直接 Chromium 对照](../../../.artifacts/browser-cu-release-bench-20261120/playwright-action-handoff-after.json) · [真实侧栏修前](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-handb3.json) · [修后](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-handa3.json)

候选 TypeScript 检查通过。真实 Gemma 原题给每轮 240 秒上限。B02 新窗口题两版都点开原站链接、选第二个目标并读出标题，分别 29.6 秒 / 74,599 Token 与 43.5 秒 / 152,658 Token。N01 PyPI 两版都进入搜索验证页，未读到项目详情，猜测的链接被评测拒绝，记未完成。模型操作不同，耗时和 Token 不用于推导本补丁的速度收益。测试脚本首轮跨轮日志断言错误，修正取证范围后另用新 Profile 跑齐。正式锁定依赖、永不返回的回执、键按下与松开之间的取消和自然触发频率仍需各自验证。 [B02 修前](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-gmb02w.json) · [修后](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-gmb02v.json) · [N01 修前](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-gmn01u.json) · [修后](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-gmn01v.json) · [专项验收表](playwright-workspace-issue-register.zh-CN.md#回车与切标签的停止专项)

### 4. 工作区冷恢复

关闭实际测试浏览器，再用同一个隔离 Profile 和新进程打开历史会话。原答复可见，普通问答读取 DSH 已保存的历史，未获得工作区工具。显式新任务中，原网页引用被 Provider 拒绝，重新导航、观察和逐步批准后新动作成功。服务端记录重启前后各一个页面效果。 [正常退出后的侧栏记录](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-coldproof.json)

另在实跑的 Playwright 导航已抵达本地服务端、官方日志已持久记录工具调用、回执仍在等待时终止测试专用 Host 进程。用同一隔离 Profile 重启，DSH 恢复原会话，为同一调用记录 `TOOL_OUTCOME_UNKNOWN`，旧轮标成 `interrupted`。服务端收过且只收过一次原请求。此证据覆盖 Host 进程崩溃，尚未覆盖整机断电或 Provider 子进程退出。 [异常退出后的侧栏记录](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-coldcr1.json)

侧栏原先只显示通用中断说明。补上同一轮、同一步、同一调用的官方批准与结果关联后，已批准的工作区动作在回执未知时会提示先查实际页面，再决定是否重做。真实侧栏修改前后的对照已通过该断言。重启后实际点击「继续任务」会发起新请求，没有工作区工具和新的动作审批。只有显式发起网页任务、重新打开和观察目标，再重新批准，才有新的页面效果。标准构建、侧栏投影和 Host 进程恢复共 36 项测试通过。 [侧栏旧行为](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-coldred.json) · [修复后真实侧栏](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-coldgreen.json)

独立复审确认此提示依据冷恢复的 `interrupted` 终态和审批历史。首个历史窗口缺少该轮的关联事件时，侧栏仍显示通用中断。运行中发出的 `error` 或 `aborted` 未纳入这条提示的验收范围。

### 5. 整轮证据预算

固定侧栏已复现整轮溢出。五条单条已限长的回执累计后，测试计数服务报 26,448 Token，窗口 28,000，保留 4,096 后无法生成，任务停在 `CONTEXT_WINDOW_EXCEEDED`。计数服务返回错误的对照也没有发送生成请求。另跑了 14 项计数、路由和历史压缩回归。当前公司模型在最终请求处有准确计数闸门，届时工具清单已经确定。DSH 的 `TokenMeter` 可较早预测压力，但下一请求的窗口和计数仍由模型适配器核实。阶段修复须在行为允许发出终答时稳定触发，同时保留已读证据和活动轮原文。 [固定侧栏](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-countbase.json) · [适配器计数](../src/host/token-budget.ts) · [DSH 压缩接口](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/subsystems/compaction.md)

开启可信部署实验配置 `playwrightStepBudget` 时，公司适配器把本步真实窗口和余量绑定到 DSH 正式循环请求、当前会话、步骤和取消信号。工具批次结算后，用 DSH `TokenMeter` 估算新增内容。剩余空间不足以覆盖新增内容和额外 4,096 Token 余量时，沿用一次无工具终答。既有工具回执照常保留，终答照旧通过完整请求计数。估算服务故障沿用原流程，计数服务故障仍阻止发送生成请求。普通聊天、非公司适配器、未启用实验的工作区沿用既有预算行为。单次特别大的批次或窗口变化仍可能超过最终容量，不能从预估推断终答一定发得出。 [请求和批次绑定](../src/host/workspace-wire-budget.ts) · [现有收尾入口](../src/host/playwright-workspace.ts)

同一份固定网页和真实侧栏对照，两页各有一个独有事实。实验关闭时，第五条长回执后达到 26,479/28,000 Token，最后的带工具请求未发生成。设 30 步的实验组在四条长回执后提前收尾，唯一无工具终答请求为 19,199/28,000 Token，包含两页的独有事实，且没有在日志中产生裁剪事件。两组浏览器各收到两次明确批准的导航，均无额外网页写入。另一次固定计数服务 503 在两组中都保留错误，未发对应生成。此处 Token 来自受控计数服务，用于验证分支，业务模型表现另记。 [实验组](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-roomv2.json) · [对照组](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-roomoff.json)

构建与 19 项 Host 回归通过。同一套 13 项侧栏用例分别从步数和低余量触发收尾，均通过。覆盖用户停止、撤权、转向、拒绝伪造工具和普通聊天，侧栏与网页均无额外动作。独立复审确认两组固定侧栏的 442 个运行时文件哈希一致，并核对了计数事实隔离和审批。低余量下同一批多个动作、用户拒批及辅助模型与主轮交叠尚无专项侧栏用例。 [步数触发](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-roomlife.json) · [低余量触发](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-presslife.json)

B15 原题用 DeepSeek V4.1 Flash 重跑，逐页读到 100 条，前三位作者和计数符合既有评分，112.5 秒、441,776 Token，10 次导航或点击审批。终答保留了最后一页是否还有后续的疑问。实际请求最大输入 29,506 Token，用的是评测网关配置的 131,072 窗口。触发的是 25 步上限，这轮用于检查长分页仍能完成。上一轮同为 25 步试验，91.7 秒、426,509 Token；本轮实站结果没有显示时延或消耗下降。 [实站复跑](../../../.artifacts/browser-cu-release-bench-20261120/playwright-closing-25-results/wp-dsb15y.json) · [计数轨迹](../../../.artifacts/browser-cu-release-bench-20261120/playwright-closing-25-results/wp-dsb15y.gateway.json)

### 6. 观察缺口的取证对照

**保留被截断快照的章节入口。** B23 的历史完整快照约 26 KB，实践项目小标题从第 11,981 字节附近开始。此前两次 Gemma 收到约 12 KB 的详情前缀，只读到通用项目提示就回答。Playwright 锁定发行包仍能从原站读取完整快照。定向只读探针使用页面原语言的章节标签，`browser_find` 返回约 1.6 KB，覆盖相邻段落里的 ParaView 与动手实验。这个探针直接进已知详情页，只证明字段能读。 [历史完整回执](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-glb23d.json) · [原题部分回执](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-gmb23w.json) · [原站只读探针](../../../.artifacts/browser-cu-release-bench-20261120/playwright-b23-section-probe.json)

Aegis 在官方工具回执结算时增强超限的内联 `browser_snapshot`。在原 12 KB 内保留完整前缀行，再附一小段被省略部分的 H1–H3 和短强调标签。标签与引用沿用同一份 Playwright 快照，模型用现有 `browser_find` 或局部快照补读。只扫描单一、边界明确且没有 WebMCP 描述前置的快照围栏。其他响应继续使用既有裁剪，代码不访问页面或改变工具审批。产品依赖的官方 MCP 仍固定 0.0.80，官方 0.0.86 及 DSH Provider 下一发行的依赖条件复核后，停载候选仍留在隔离构建。 [Host 实现](../src/host/playwright-workspace.ts) · [Playwright 快照和查找](https://playwright.dev/mcp/snapshots) · [MCP 发行](https://github.com/microsoft/playwright-mcp/releases/tag/v0.0.86) · [DSH Provider 发行](https://registry.npmjs.org/@deepseek-ai%2fdsh-experimental-browser-use-playwright-mcp/0.2.2-rc.5)

真实侧栏的修前长页只有 11,951 字节前缀，找不到后段标题。启用版长页投影为 10,667 字节，带真实原引用，正文仍需工具补读。`browser_find` 用索引提供的标签读出相邻正文，模型请求和同轮持久化回执逐字一致。短页 435 字节原样返回。长、短页两项专项和八项普通工作区侧栏回归通过。复审核对了实际输出、字节预算和失败回退。 [修前侧栏](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-outlred.json) · [启用侧栏](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-outlgreen.json) · [普通侧栏](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-outlreg.json)

正式构建和 49 项定向自动测试通过。以同一 Playwright 候选复跑 B23，Gemma 用 53.4 秒、71,241 累计 Token、7 次工具调用。模型收到的 11,797 字节详情快照确实含后续索引里的「应用的学习项目」，之后直接用已读到的专项简介和技能完成回答，没有调用 `browser_find` 或目标局部快照。项目正文的原题验收仍记部分。修复打通了被截断章节入口，下一步应验证模型会不会在尚缺用户要求的证据时实际补读。 [最新 Gemma](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-gmb23z.json)

N20 要数出 Books to Scrape 青少年类目中的一星书，并找出其中最贵的一本。在当天从原站下载的三页 HTML 上，锁定版本的 Playwright `ariaSnapshot` 能读到标题和价格，评级只在 DOM 的 `star-rating` class 中。用同一浏览器的局部 `locator.getAttribute` 读到 54 本、11 本一星，最高价为 *Don't Get Caught*，£55.35。这份独立对照使用下载页面的隔离回放。Nanobrowser 另用分层 AX 与 DOM 布局捕获辅助观察，尚未实测其模型上下文是否会包含这些 class。 [原站](https://books.toscrape.com/catalogue/category/books/young-adult_21/index.html) · [Playwright 属性读取](https://playwright.dev/docs/api/class-locator#locator-get-attribute) · [探针回执](../../../.artifacts/browser-cu-release-bench-20261120/playwright-n20-attribute-probe.json) · [Nanobrowser 捕获](https://github.com/nanobrowser/nanobrowser/blob/291d5f3927ee4c4795b0ea4588f2b404838b3ff6/src/browser-control/core/perception/capture.ts)

在同一 Playwright Provider 增加受限元素读取。模型提供当前页面地址、CSS 选择器和可选分页位置。Host 只把输入作为 JSON 数据交给预置读取过程。它用现有 Playwright 页面建立 Chromium 的独立执行上下文，核对本次读取开始和结束时的主文档地址与 loader。返回通过浏览器可见性检查的行、短文本和五种属性，每次最多 20 条。模型可见工具和执行策略继续拒绝通用脚本入口。读取使用工作区既有授权与终止信号，无额外导航批准。新导航照旧逐次批准。 [实现](../src/host/playwright-read-elements.ts) · [Playwright CDP](https://playwright.dev/docs/api/class-browsercontext#browser-context-new-cdp-session) · [Chromium 执行上下文](https://chromedevtools.github.io/devtools-protocol/tot/Runtime/#method-evaluate)

真实侧栏对照中，无障碍快照能读卡片名，属性工具在同一文档分两次读到全部 25 条可见评级。错误地址、伪造通用脚本、向读取工具塞入脚本字段、普通聊天尝试读取均被拒绝，页面主世界的覆写未被调用，测试服务端副作用为零。普通工作区的 8 个回归场景通过。构建与独立对抗复审通过。读操作的稳定性在单次调用内核对。同址页面在调用前已刷新时，当前新文档可成为读取目标。Chromium 求值设 1.5 秒限时，Provider 整体调用仍由既有生命周期管理。原 Provider 在没有活动标签或标签已崩溃时可能先初始化空白页。跨 iframe、读取期间同址重载和在途撤权未单独验收。 [最终观察侧栏](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-domfinal.json) · [普通工作区](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-domnorm.json)

DeepSeek V4.1 Flash 原题从「只读到第一页，无法判断星级」变为完整通过。实站三页回执含 20、20、14 条星级记录，分别筛得 4、5、2 本一星书，详情页再次确认 *Don't Get Caught* 为一星且 £55.35。评分原先把最高价证据限定在第 3 页，实际该书在第 1 页。现从三页原始评级、筛后的书名与价格重算。新一轮 91.8 秒、270,974 Token、9 次导航审批，旧一轮 61.9 秒、60,538 Token、1 次导航获批和 1 次外部代理被拒。新一轮完成的工作更多，轨迹也重复翻页，当前结果支持观察能力修复。 [旧轨迹](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-dsn20d.json) · [新轨迹](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-dsn20z.json) · [实站证据评分](../../../.artifacts/browser-cu-release-bench-20261120/playwright-score-exact.mjs)

B14 原题加测六页 Nonfiction。DeepSeek 在 128.7 秒前读齐 110 本的评级和价格，事后从原回执可核出 20 本五星书。初次取证里部分书名被网页缩短。模型请求读取已离开的页面时被地址门拒绝，随后重新导航找全标题。180.2 秒被评测时限停止，耗用 394,709 Token、10 次导航审批，仍记部分通过。新增固定侧栏对照，用同一条 CSS 逗号并集读取同一张卡片的完整标题属性和评级，结果按文档顺序返回。它为减少拆分读取提供了现有入口，实站效率尚未复验。 [B14 原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-dsb14z.json) · [六页回执重算](../../../.artifacts/browser-cu-release-bench-20261120/playwright-b14-observation-check.json) · [组合读取侧栏](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-domjoin.json)

**PDF 观察。** 固定 PDF 的 AX 快照未提供正文，Playwright 捕获的导航响应体为 Chromium 查看器 HTML。直接调用 `Page.getResourceContent` 虽能读到 PDF，却在有 Service Worker 的原点多触发了站点处理。绕过开关对该内部命令也无效。改为通过同一 Provider 在主文档独立执行上下文里发起 `only-if-cached` Fetch，限定同源与禁止重定向。先拒绝受 Worker 控制或有注册的页面，再为实际读取短时开启目标会话的 Worker bypass。实测 Worker 没有接到缓存读取，detach 后主动刷新恢复 Worker；未缓存的 PDF 也没有被重取。 [复现脚本](../../../.artifacts/browser-cu-release-bench-20261120/probe-playwright-pdf-resource.mjs) · [Worker 探针](../../../.artifacts/browser-cu-release-bench-20261120/playwright-pdf-resource-probe-sw-bypass-fetch.json) · [未缓存探针](../../../.artifacts/browser-cu-release-bench-20261120/playwright-pdf-resource-probe-nostore-bypass-fetch.json) · [Fetch 规范](https://fetch.spec.whatwg.org/#concept-request-cache-mode)

首次读取核对当前主文档的 URL、MIME、frame 与 loader，并要求找得到同地址的主框架 GET 200 导航。若导航有 ETag 或 Last-Modified，缓存响应对应值必须一致。该校验能拦截常见表示错配，Playwright 的近期请求列表没有提供 loader 绑定的原始响应字节凭据。限制 6 MiB 原始文件，留出 MCP 的编码传输余量，解析继续使用已有 `fileCodec` 工作线程。分段读取只复用这一请求、地址和文档键的解析结果，页面变化时旧偏移失效。用户停止或撤权沿用当前工作区取消信号。 [实现](../src/host/playwright-read-pdf.ts)

标准构建、独立审查及 8 组真实侧栏对照通过。覆盖普通聊天拒绝、空白页、HTML 与错地址拒绝、分段、超限、未缓存、同址新文档、POST 和 Worker。源站计数未增加未获批准的 PDF 请求。共用读取入口的 DOM 侧栏回归通过。文件测试并行执行时一项 XLSX 下载卡片超时，单独复跑通过。DeepSeek 对 B29 的两次复跑均从 0 连续读到 EOF，覆盖 13 页，10 个 PDF 回执均成功，确认 5 个编号展示公式、式 (2) 是损失函数。上一版 61.8 秒，累计 191,541 Token，单次输入峰值 23,265。加严文档检查的最终版 90.3 秒，累计 340,696 Token，单次输入峰值 29,844，这轮有四次导航审批。两轮均按原题严格记部分通过，缺原 PDF 保存交付回执。 [最终侧栏](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-pdfid.json) · [最终实站](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-dsb29x.json) · [上一轮实站](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-dsb29y.json) · [论文原文](https://arxiv.org/pdf/2004.04906v3)

**地图分享观察。** B26 既有侧栏轨迹记录 Google Maps 打开了分享弹窗并点击 Copy Link，前后快照只提供短链域名。用固定版本的 Chromium 和 Playwright 复查同一地点，弹窗 63 个 DOM 元素的文本和属性均未发现完整短链。打开弹窗后，独立探针在真实 Copy Link 点击事件内观察到一次 `Clipboard.write` 写入尝试。在另一个临时页面打开截获的短链，返回 HTTP 200，实际页面标题为 Central Park Zoo。探针在页面启动时已阻止原生剪贴板写入，在内存中接收值，未访问系统剪贴板。 [原轨迹](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-dsb26m.json) · [实站跳转验真](../../../.artifacts/browser-cu-release-bench-20261120/playwright-maps-share-copy-verified-probe.json) · [实站复现脚本](../../../.artifacts/browser-cu-release-bench-20261120/probe-playwright-maps-share-dom.mjs)

独立探针已定位链接来源，侧栏 B26 仍为部分通过。正式验收须将分享链接回执绑定到用户批准的具体点击。固定 Chromium 对照在模拟审批前保存文档身份与元素句柄。原文档的控件点击计数、浏览器请求和服务端副作用均为一次。四个负例三项均为零，覆盖切换目标标签、身份校验前后完成同址重载，以及调用点击前已撤权。Playwright 点击内部还有命中检查与坐标派发两个阶段。页恰在二者之间切换、在途取消、迟到回执和真实 Provider 审批仍须验证。 [文档绑定动作对照](../../../.artifacts/browser-cu-release-bench-20261120/playwright-document-bound-click-probe.json) · [Playwright 元素句柄](https://playwright.dev/docs/api/class-elementhandle)

运行统计口径以模型请求为单位。整题累计 Token 加总每次成功请求，含缓存读取与输出，历史前缀能多次进入累计。单次输入峰值是该题实际计数过的请求中最高的完整输入长度，含本轮历史、工具定义和可读取的缓存前缀。N20 单次从 4,004 增至峰值 18,564，累计 270,974（其中缓存读取 246,898）。B14 单次从 3,995 增至峰值 22,932，累计 394,709。 [N20 计数](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-dsn20z.gateway.json) · [B14 计数](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-dsb14z.gateway.json)

## 备用方案复核

此前隔离评测的 17 道实站任务中，Playwright MCP 完整通过 3 道、部分通过 9 道，Nanobrowser 完整通过 3 道、部分通过 3 道，Browser Use 完整通过 2 道、部分通过 6 道。原七题完整通过分别为 1、0、0。同一页动作和整轮表现分别判断。这份历史对照的启动方式、工具和调度各不一样，适合选复查对象，无法单独决定谁替换现行路径。 [逐题原始记录](../../../.artifacts/standalone-cu-eval-20261120/live-comparison.json)

| 方案 | 这次核对到的具体做法 | 在 Aegis 里的复用范围 |
| --- | --- | --- |
| DSH 官方 Playwright Provider | DSH 管会话、串行 MCP 访问、清理与回执投影。Playwright 用页面引用、定位器等待、局部快照和查找。Provider 冷启动后新建浏览器，旧会话记录仍在。 | 可直接继续使用。选择器允许重新定位，适合等待控件出现。审批后必须继续识别原文档的场景需要 Provider 内部可验的身份，不能只比 URL。 [Provider](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/experimental/browser-use-playwright-mcp/README.md) · [引用和快照](https://github.com/microsoft/playwright.dev/blob/main/mcp/snapshots.mdx) |
| Nanobrowser，`291d5f3` | 用标签、CDP 会话、frame、loader 和节点绑定引用。批准后对原引用再解析，也检查复用列表行是否已经换成另一条记录。回执分别记录是否派发、是否到达目标、效果和后置条件。它的历史裁剪可省略旧页面正文，保留动作回执。 | 优先验证能否复用它的 `browser-control` 层。已有 `TabHost`、`TabAttachment` 和审批接口，但官方运行在扩展的 Chrome Debugger 与 Puppeteer 上，尚无验证过的 DSH Provider。需直接用现有层跑与 Playwright 相同的审批换页用例，再判断接入成本。 [目标核对](https://github.com/nanobrowser/nanobrowser/blob/291d5f3927ee4c4795b0ea4588f2b404838b3ff6/src/browser-control/core/interaction/resolve.ts) · [回执结构](https://github.com/nanobrowser/nanobrowser/blob/291d5f3927ee4c4795b0ea4588f2b404838b3ff6/src/browser-control/protocol/results.ts) · [裁剪](https://github.com/nanobrowser/nanobrowser/blob/291d5f3927ee4c4795b0ea4588f2b404838b3ff6/src/agent/elision.ts) |
| Browser Use，`4b5b1b0` | 根据步数和墙钟提前进入交付阶段。交付阶段真正禁止普通执行工具，过程可独立写入部分结果。源码用最近模型输入 Token 决定何时请求服务端压缩，并把单次模型超时限制在剩余时间内。 | 复用阶段切换、时间余量和部分结果语义。固定版本的 MCP 以 `browser_exec` 运行 Python，旧版逐操作工具已移除。完整 Agent 也自带模型循环。要换执行层，仍需验证 DSH 能否核准每一步实际执行的动作。 [交付与部分结果](https://github.com/browser-use/browser-use/blob/main/MIGRATING.md#agent-methods) · [固定 MCP 源码](https://github.com/browser-use/browser-use/blob/4b5b1b0aa0ab45a1d6a2a31984d37d3e748c0134/browser_use/mcp/cli_mcp.py) |
| Stagehand | `observe` 解析成一个明确动作，`act` 可接收该动作和具体 `Page`，免去实际执行时重新让模型猜动作。 | 适合单测语义定位。固定 `Page` 能明确标签，缓存定位器会重新找节点，跨文档批准仍需比较文档。 [明确页面的 `act`](https://github.com/browserbase/stagehand/blob/main/packages/docs/v3/references/act.mdx) |
| Chromium Actor 和原生交接 | 现有浏览器进程握有共享标签、文档、输入和撤权。先前用 Playwright 直接附着 Aegis 的两道实站探针两边均为 0/2，有一次跨文档时丢失页面连接。 | 现有原生能力继续服务已打开或登录的共享标签。若独立工作区需要新的身份接口，先看能否通过同样可信的浏览器事件获得真实文档身份。 [原接入探针](../../../.artifacts/playwright-cu-isolated-20261119/report.zh-CN.md) |
| Microsoft UFO | Windows AppAgent 按应用收集 UIA 控件和截图，通过 GUI 或应用 API 执行，确认状态与最终结果有独立阶段。 | 可作为日后桌面应用探索的对照。浏览器审批要求当前 Tab 和文档身份，与桌面窗口和控件身份不同。 [AppAgent](https://microsoft.github.io/UFO/ufo2/app_agent/overview/) |
| Microsoft Hybrid Computer Use | 可直接以 MCP 运行。AX 在输入前验证活控件身份，GUI 在输入前验证截图对应的窗口布局。动作回执带差异和失败阶段，分别处理确定没送出和可能已送出。 | 适合作为完整桌面执行层的候选，也提供浏览器和视觉混合时的设计对照。独立浏览器仍需要网页文档身份和 Playwright 的内容读取能力。 [官方实现](https://github.com/microsoft/Hybrid-Computer-Use/blob/main/docs/README.md) · [真实轨迹与失败处理](https://microsoft.github.io/Hybrid-Computer-Use/assets/Hybrid-Computer-Use.pdf) |

整轮上下文复核了三种已有做法。DSH 官方裁剪按文本头尾保留并替换模型看到的正文，耐久日志仍有原事件。Nanobrowser 按标签保留最新正文，旧页变占位符，动作回执留在上下文。Browser Use 用上次实际用量和后续消息估算压力，客户端压缩保留最近两组配对消息，另写脱敏旧材料供 REPL 取回。B15 的十页作者名单需要同标签里多份旧正文。Aegis 的无工具终答没有 Browser Use 的取回入口，因此当前只借鉴提前交付和增量估算，复用 DSH 的计量与原有收尾。Nanobrowser 上游的裁剪、压缩和溢出恢复共 21 项通过。Browser Use 的压缩 17 项、实际浏览器或受控模型的交付测试 4 项通过。测试退出时 Windows daemon 报清理警告，随后查不到该次 daemon 进程。两者验证自己的实现，旧 17 题实站记录不足以将漏证据归因于裁剪。 [DSH 裁剪](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/subsystems/compaction.md#tool-result-pruning-outcomes) · [Nanobrowser 投影](https://github.com/nanobrowser/nanobrowser/blob/291d5f3927ee4c4795b0ea4588f2b404838b3ff6/src/agent/context.ts) · [Browser Use 预算和压缩](https://github.com/browser-use/browser-use/blob/4b5b1b0aa0ab45a1d6a2a31984d37d3e748c0134/browser_use/agent/loop.py)

**Nanobrowser 执行层复测。** 五个相关测试文件共 66 个单测通过。用重新构建的原扩展在真实 Chromium 执行三个上游动作场景，覆盖旧引用、覆盖层拦截和批准前跨站。另把上游的跨站场景改成等待批准时重载同一个 URL，工具返回 `STALE_DOCUMENT` 和 `delivered: false`。四个动作场景均通过。同址场景核对回执，覆盖层场景额外核对原控件、替代控件和 `mousedown` 次数均为零。测试运行在 Nanobrowser 原扩展。独立的 `observe-tools` 整套仍失败，原断言漏了快照边界中的站点标记，修正正则后遇到第二条旧断言。该断言把已注册的 `fill_form` 当成不可用工具，实际调用用的是假引用，因此返回 `REF_UNKNOWN`，后续观察检查未执行。 [原始回执](../../../.artifacts/standalone-cu-eval-20261120/nanobrowser/fixtures/.results/2026-11-20T16-38-51-772Z-observe-tools+scenarios.json) · [同址重载对照](../../../.artifacts/standalone-cu-eval-20261120/nanobrowser/fixtures/.results/2026-11-20T16-40-55-118Z-observe-tools+scenarios.json) · [复跑入口](../../../.artifacts/standalone-cu-eval-20261120/run-nanobrowser-recheck.mjs)

**审批回调加严复测。** 固定页独立计数换页前后均未点击，取消后的迟到批准被拒，文档未变时批准只触发一次。异步取消正确返回 `CANCELLED`，审批回调内同步取消则漏掉后注册的监听，等到配置超时后返回 `CONFIRMATION_TIMEOUT`。同步和异步两种取消都没有触发点击。 [加严场景回执](../../../.artifacts/standalone-cu-eval-20261120/nanobrowser/fixtures/.results/2026-11-20T16-49-13-870Z-scenarios.json) · [上游取消实现](https://github.com/nanobrowser/nanobrowser/blob/291d5f3927ee4c4795b0ea4588f2b404838b3ff6/src/browser-control/core/interaction/gate.ts#L264)

**直接复用的缺口。** Nanobrowser 的现成 Chrome 控制器通过扩展的浏览器 API 工作，提供的是供扩展调用的内部入口。测试用的 `confirm: 'always'` 只影响接入确认门的动作，源码中的导航和悬停仍需由现有产品入口明确审批。锁定的 DSH MCP 客户端没有声明 `elicitation`，不能把执行器内部的确认原样接到 Aegis 侧栏。已直接用锁定版本的工具定义转换器跑行为探针。同一份 `structuredContent` 在成功结果保留，在 MCP `isError` 路径变成普通文本异常，`delivered` 字段丢失。接入前需要证明逐次审批和结构化执行事实都能贯穿原会话。 [MCP 交互能力](https://modelcontextprotocol.io/specification/2025-11-25/client/elicitation) · [DSH 转换器探针](../../../.artifacts/browser-cu-release-bench-20261120/dsh-mcp-action-result-probe.json)

## 后续问题需要什么证据才能开工

| 问题 | 负责组件、输入和输出 | 用什么验证 |
| --- | --- | --- |
| 等待审批期间页面变化 | 等待审批时同址重载的旧批准会被身份检查拒绝。Provider 仍在派发时解析定位器。B17 单独记录为宽泛选择器命中错误商品。 | 真实侧栏已验收批准前后的同址重载、CSS、引用和无目标回车。尚需在 Provider 内验收在途换页、跨 iframe 及动作撤权，并核对原文档稳定时恰好执行一次。 [原侧栏复现](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-driftall.json) · [工作区审批](../src/host/playwright-workspace.ts#L150) |
| 控件遮挡、断连、迟到回执 | Provider 负责报告临界动作是否派发及结果。确认未发出的动作可以重新定位并走审批。已派发但结果不明时，仅在授权仍有效且能把当前文档绑定到该次已批准动作时考虑一次只读核对。当前 MCP 错误经 DSH 变为文本，缺可靠的阶段信息。B13 的日志可解释这一次为何失败，不能当作普适重试许可。 | 固定页分别制造鼠标输入前被遮挡、服务器处理一次但回执晚到、用户主动取消、旧引用失效。以页面实际副作用次数为判据。上游无法提供或者外部无法核定可靠状态时，保持现有保守停止。 [Playwright 可操作性](https://playwright.dev/docs/actionability) · [B13 回执](../../../.artifacts/browser-cu-release-bench-20261120/playwright-results/wp-dsb13d.json) |
| 工作区冷恢复 | DSH 将 Playwright 回执保存在会话里，现有共享页的历史来源提取还没有把这类回执登记成可重查的网页。Provider 负责浏览器实例与页面的真实生命周期。历史引用、旧 Profile 目录和回放过的 URL 都不足以恢复当前文档权限。 | 实际退出和恢复后区分能回看历史、能打开当前工作区、可重新批准动作。冷恢复时旧引用、未完成或结果未知的写操作均不能自动重放。 [历史来源提取](../src/host/browser-history.ts) |
| 整轮上下文与长任务成本 | Playwright 的局部读取和已实现的单条限制继续保留。现有 DSH 历史压缩拒绝改写活动轮，公司模型接入也关闭了溢出重试。真实模型适配器在请求边界才有权威 Token 计数。后续要验证能否在活动轮还有生成余量时完成终答，继续保留历史来源和未完成状态。 | 分别测单条超大回执、很多条合法回执累积、Token 计数失败、正常长任务和最终答复余量。单条限制通过无法证明活动轮能压缩或永远有剩余上下文。 [历史压缩边界](../src/host/compaction.ts) · [计数边界](../src/host/token-budget.ts) |
| CSS 星级、PDF、地图分享 | 它们分别需要 DOM 属性、文档解析、会话内复制或读取。按相应能力接入现有组件，输出注明来源与读到的范围。使用无障碍快照无法核对的值保持未知。 | 用三页书目、确有正文的 PDF 和只能从分享按钮拿到的链接分别验收。先证明能力与权限边界成立，再扩工具。 |
| 网站限制与评测差异 | 站点验证、强制登录、区域分发、评测控制器审批、模型服务失败分别记录。审批等待从工具和模型性能中单列。 | 同一场景保留请求、审批、网页结果和终答四类证据。受外部阻塞的任务显示阻塞位置并保存轨迹，以便下一轮只复测它影响的结论。 |

## 以后在 Aegis 中应保留的做法

1. 新能力开工前盘点上游，先用真实产品入口和几道代表题跑通。先验证页面、引用、结果的归属，再决定是否需要维护自有组件。Native 仍承担用户共享标签，独立浏览器仍走单一 Provider。
2. 设计动作路径时同时验证导航后观察、动作结果未知、主动取消和冷恢复。完成度以可核对的页面效果和终答为准。测试审批误拒、站点验证、接入错误和模型错误各自记录。
3. 用同一个固定回归复现失效和验证恢复。每次调整优先改共同的契约与拥有它的组件。站点、模型或错误文案反复需要特例时，先核对官方接口与所有权。
4. 每个改动只认它直接验证的成效。回执限制算解决一类上下文溢出，换页通过算解决一类交接，模型只读到页面算取证进展。统一通过率需原题的操作、证据及终答同时满足，受阻组合说明原因和未覆盖的范围。
