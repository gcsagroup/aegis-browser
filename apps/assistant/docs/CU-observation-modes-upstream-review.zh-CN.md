# CU 多种观察方式：成熟实现、当前能力与边界核对

2026-11-22。本轮只做源码调研和受控验证，不修改产品实现、不升级依赖、不新增观察调度机制。结论针对当前安装版本，不用上游新版本的能力冒充当前能力。

本文保留 `d734fbd9` 接入前的调研基线；后续坐标点击和拖动的实际接入、审批边界及验收见 [官方 Vision 接入记录](CU-vision-coordinate-actions.zh-CN.md)。下文“当前未开放”均指调研时点。

## 结论

DOM、无障碍语义、截图、控件状态、网络响应和文档原件可以共存，它们提供的证据不同。当前产品已能将文字观察和真实图片同时交给支持视觉的模型，截图不会覆盖原来的文字管线。

但需要分清三件事：**工具能共用、模型可以自行换工具、框架保证自动切换**。前两项当前成立；第三项当前没有保证。核到的 Playwright MCP 和 Browser Use 执行循环也主要由模型选择所需观察，没有发现可靠的“DOM 质量不足检测器”。Browser Use 另外有终局自动截图评审，见下文；这与执行中自动切换、自动修复不同。不能把开启 vision 或旧教程里的 `use_vision='auto'` 理解成自动兜底已实现。

当前方向符合成熟实现。比较明确的能力上限是：**已能看图，但还没有开放只靠像素定位目标的坐标操作**；因此能读 Canvas 图表，不等于能在没有语义节点的 Canvas 上点选或拖动。是否需要补这项，取决于真实任务，不能从“加入截图”直接推导出再做一轮重构。

## 核对范围与版本

| 对象 | 实际核对版本 | 证据用途 |
| --- | --- | --- |
| 调研时产品 | `d734fbd9`，图像能力已在 `982c5b70`；调研时助手源码无未提交改动 | 判断当时实际暴露的工具与输入链路 |
| 当前 DSH Provider / MCP Client | `0.2.2-rc.1` | 检查启动参数、工具目录、图片准入和持久化 |
| Provider 实际调用的 MCP / Playwright Core | `0.0.80` / `1.63.0-alpha-2026-08-31`，含仓库锁定的既有 patch | 判断当前可用参数；没有把它写成未经修改的最新官方包 |
| Browser Use 当前源码 | `1.0.8`，`753d629d76eb2b670f4cf467f3355bbe750f6845` | 检查真实循环、截图注入和旧参数兼容行为 |
| Browser Use 上轮比较缓存 | `1.0.6`，`4b5b1b0aa0ab45a1d6a2a31984d37d3e748c0134` | 确认此前测试对象也已是 1.x REPL，不误写成旧 0.x |
| Browser Harness | 核对 `v0.1.13`，`c24e5072ee66f8499bacd663f4f4bcb089bc4492` | 与 Browser Use 1.0.8 声明的依赖匹配；另外拉取的 main 为 0.1.14，未混用 |
| Stagehand | TypeScript SDK `4.4.0`，monorepo 根 `4.0.0`，同一提交 `3bedd822f2e31c6716added7743179405985a439`；另查 v3 官方文档 | v3 Hybrid 仅作版本明确的组合参考，不能照抄成 v4 当前 API |

源码检出和受控验证都在 `.artifacts/cu-observation-research-20261122/`。本轮没有运行这些框架各自的全套测试，也没有重跑 Hot60 或进行真实模型效果排名。

## 现在的观察是谁做的

| 负责方 | 接收什么 | 做什么、输出什么 |
| --- | --- | --- |
| 模型 | 用户任务、已有工具回执和工具目录 | 决定还缺什么证据，选择 snapshot、find、元素读取或截图；解释结果并决定下一步 |
| 产品 Host / 工作区策略 | 当前任务、工具请求、授权与停止状态 | 限定工具及工作区范围；写动作走现有审批；交付观察并限制文字长度，不自行识别“DOM 是否够用” |
| 官方 Playwright MCP | 当前 Page、目标 ref、截图或操作参数 | 生成语义快照和元素引用，执行定位/等待；多数页面操作后返回新快照；按请求生成图片 |
| 官方 DSH MCP / 附件 / 模型适配链 | MCP text/image 内容块、当前模型能力 | 核对图像支持，保存图片附件，组成模型输入；不支持视觉时给出明确诊断 |
| 模型再次接收结果 | 同一请求中可以同时包含文字与图片 | 对照证据判断实际结果；工具成功不自动等于用户任务完成 |

我们常说的“DOM 观察”需要更精确：当前主要是 **Playwright 从页面 DOM 和可访问性语义生成的 ARIA 快照**，不是原始 HTML，也不是直接把 Chromium 的 CDP AX 树完整传给模型。Browser Use 1.x 默认流程推荐模型读取的 `Accessibility.getFullAXTree` 才是 CDP AX 树。二者都提供语义，但不能假定细节完全相同。

当前安装包的 `coreBundle.js` 中，MCP snapshot 调用 `page.ariaSnapshot({mode:'ai', depth, boxes})`；当前受控探针也实际读到了角色、名称、ref、`[checked]` 和 boxes。

DSH 这一段复用其[官方 Provider 的图片结果合同](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/experimental/browser-use-playwright-mcp/README.md#browser-tools-and-screenshots)：浏览器工具结果进入正常 Session 日志，图片需要附件存储及支持图像的模型路由。当前安装包的 `dsh-mcp-client/lib/index.js` 又核对了实际模型能力检查和诊断分支，未仅凭 master 文档推断已安装版本。

## 成熟框架怎样选择

### Playwright MCP：语义为主，视觉工具补缺，选择主要交给模型

- 页面操作通常附带新语义快照，模型优先沿 ref 操作；显式 snapshot 可缩小目标和深度。
- 截图是现有工具；`--caps=vision` 额外开放坐标鼠标操作，不能把它理解为“自动给每步截图”。
- `boxes:true` 可让语义节点带 CSS 像素位置；元素截图可按同一个目标 ref 裁剪。当前安装版已经具备，不必新写节点与图片映射器。
- ref 失效时要求重新观察；坐标则依赖当时视口。滚动、切标签、页面更新后，旧位置不再可靠。
- `imageResponses` 控制图片结果是否交付，不负责判定何时应该截图。

依据：[官方 snapshot 说明](https://playwright.dev/mcp/snapshots)、[官方 vision 工作流](https://playwright.dev/mcp/vision-mode)，并核对实际安装包，而非只读 latest 文档。

### Browser Use 1.x：区分执行中的按需观察与结束后的自动评审

核对 `1.0.8` 的 [prompt.py](https://github.com/browser-use/browser-use/blob/753d629d76eb2b670f4cf467f3355bbe750f6845/browser_use/agent/prompt.py)、[service.py](https://github.com/browser-use/browser-use/blob/753d629d76eb2b670f4cf467f3355bbe750f6845/browser_use/agent/service.py)、[worker.py](https://github.com/browser-use/browser-use/blob/753d629d76eb2b670f4cf467f3355bbe750f6845/browser_use/repl/worker.py)：

- 在 `mode='default'` 路径，模型在 Python REPL 中按需调用 AX、DOM 提取和截图；视觉问题、Canvas、几何关系使用 screenshot。不默认每轮把完整 DOM 和截图都塞入上下文。未指定 mode 时，`bu-fast` / `bu-ultrafast` 别名会自动选择 ultrafast，其余才选择 default，不能把 default 模式当成所有默认构造的唯一行为。
- 同一次 REPL 可以读状态、做提取并返回图片，降低“一次只看一点”的轮次开销；这不保证动态页面的多个读取在同一渲染瞬间完成。
- 截图被包装为模型可见的原生图片；只返回图片文件名不能算模型已经看图。
- `use_vision=False` 仍用于禁止图片。旧 `True` / `'auto'` 等参数不会启动旧版自动策略；当前源码对被移除选项有明确处理。[当前参数文档](https://docs.browser-use.com/open-source/all-parameters)
- Ultrafast 是另一路径，其 `bu.state()` 合并语义、可见文本、控件状态和 frame 信息；树为空时输出“可截图查看”的提示。源码没有在这个分支直接替模型执行 screenshot，不能称为强制自动切换。[ax.py](https://github.com/browser-use/browser-use/blob/753d629d76eb2b670f4cf467f3355bbe750f6845/browser_use/ax.py)
- 图片历史采用分批裁剪：携带图片的工具结果超过 20 个后，保留最近 2 个结果中的图片，较早图片换为占位。不是每轮都只留 2 张；这是上下文管理，不是观察质量检测。[loop.py](https://github.com/browser-use/browser-use/blob/753d629d76eb2b670f4cf467f3355bbe750f6845/browser_use/agent/loop.py)
- **有一个明确的自动观察点：终局评审。** `judge=True` 是默认值，有运行步骤且视觉启用时，会在浏览器关闭前尝试截取最终页面，再结合轨迹交给评审请求，结果放入独立的 `result.judgement`。截图有 10 秒边界，拿不到时允许缺图评审；评审请求会增加 usage/cost。它没有把失败结论自动变成新一轮修复，也不保证评审一定正确。[service.py](https://github.com/browser-use/browser-use/blob/753d629d76eb2b670f4cf467f3355bbe750f6845/browser_use/agent/service.py)、[judge.py](https://github.com/browser-use/browser-use/blob/753d629d76eb2b670f4cf467f3355bbe750f6845/browser_use/agent/judge.py)

当前产品已经挂载官方 `dsh-compaction-image-offload`。它在适配器报告图片超限时记录卸载决定并重试，保留事件历史；与 Browser Use 的触发方式不同。没有理由再并行造一套图片历史管理。

### 补充参考：明确不同项目所谓 fallback 的含义

- Stagehand **v3** Hybrid 同时提供 DOM 和坐标工具，且要求适合坐标操作的视觉模型，文档标记 experimental。这是组合能力的范例，不是自动质量仲裁已经可靠的证据。当前核到的 TypeScript SDK 已是 **4.4.0**，接口发生变化，根 package 的 4.0.0 不能代替 SDK 版本。[v3 模式说明](https://docs.stagehand.dev/v3/basics/agent)
- Stagehand v3 的 **Agent Fallbacks** 文档实际示例是调用方捕获单步 `act` 失败后启动多步 agent。它解决“单步变多步”，不是“DOM 自动改为截图”，不能因为名字有 fallback 就照搬。[官方示例](https://docs.stagehand.dev/v3/best-practices/agent-fallbacks)
- agent-browser 提供带编号标注的截图和截图差异检查，是将视觉位置与元素引用关联的现成例子；当前 DSH Provider 没有直接提供这套接口。Playwright 的 `browser_annotate` 也不能直接等同于这种自动编号截图。[官方命令](https://agent-browser.dev/commands)

## 除了 DOM 和截图，还有什么

| 证据方式 | 适合回答 | 不能据此认定 | 我们目前的实际情况 |
| --- | --- | --- | --- |
| ARIA / AX 语义 | 有哪些按钮、表单、名称、角色和部分状态 | 用户一定能在当前视口看见；页面所有内容都已覆盖 | 主要观察方式；已有 checkbox 选中态等，不是只有正文 |
| 可见 DOM 文本、属性和控件属性 | 星级 class、输入值、checked、selected、disabled 等精确信息 | 属性存在就代表操作效果已成功；主文档读取覆盖所有 iframe | 现有 read_elements 仅主文档，可见文本及固定 5 类属性；没有通用控件 property 读取接口；部分状态已能从语义快照取得 |
| 带位置的语义节点 / 标注图 | 连接“这个名称”与“图中这个位置” | 滚动后坐标仍然有效；无语义节点的 Canvas 内部也有 ref | `snapshot boxes:true` 已可用；自动编号图未接入 |
| 截图与视觉模型 | 图表、颜色、布局、Canvas、图片文字 | 看图正确就能准确点坐标；能覆盖系统弹窗；能替代精确文档提取 | viewport/fullPage/目标裁剪可用；当前 Gemma 路由已验证可收图；DS 测试路由仍为文本输入 |
| OCR / 图标检测 | 从像素抽文字或给无语义控件候选框 | 能直接提供浏览器元素身份、正确操作结果或可靠业务判断 | 没有独立 OCR / 检测服务；视觉模型读字不等于接入了独立 OCR 引擎 |
| 网络响应、状态码和控制台 | 数据是否返回、站点加载失败原因、接口报错 | 这些数据已显示给用户；已提交成功；可以绕开任务授权 | 上游 MCP 有网络观察工具，当前产品工具白名单未开放；诊断与用户可见证据应分开 |
| PDF / 原文件解析 | PDF 正文、表格、原件内容 | 扫描 PDF 一定有文字层；导出网页 PDF 等于读取原 PDF | 已有 PDF 文字读取与原文件交付；扫描件没有 OCR 保证；上游 `browser_pdf_save` 是网页导出，不是扫描 PDF 阅读器 |

Browser Use 允许模型直接写 JS / CDP 取证，但这些接口也能修改页面。它与我们逐项审批的产品边界不同，不能把通用 evaluate 直接当成只读兜底放开。网络读取和文档解析可以是有价值的补充，不需要为了凑观察方式而全部开放。

## 当前产品受控验证：不是只看文档

用当前已构建 Host、官方 Client、Provider 实际调用的 Chromium、新的临时 Profile 和固定测试模型运行。具体是 **真实 Chromium 经官方 Provider 向已构建 Host 返回结果，Host 将文字与图片交给固定模型适配器；官方 Client 经内存载体发起任务并读取持久事件和附件**。模型输入不经过 Client；审批使用允许一次的测试实现。本次不含 Native 侧栏、HTTP/gateway wire 或真实模型接口。固定模型只用于检查工具结果和适配器收到的输入；没有消费真实模型额度。正式 Gemma 图片接口与 Native 原题的既有验证另见 [图像基础能力验收](CU-image-observation.zh-CN.md)，不合并记成此次实测。

轨迹顺序为：导航 → 带 boxes 的快照 → 读取 checkbox 元素 → 按真实 ref 裁剪 Canvas → 按真实 ref 截取屏外按钮 → 再取带 boxes 的快照。6 个工具回执均成功。

| 验证点 | 实测结果 | 证明的边界 |
| --- | --- | --- |
| 文字与图片共存 | 下一次模型请求同时含页面文字和 image 内容块 | 不会因为加图就覆盖 DOM；不代表模型理解正确 |
| Canvas 视觉内容 | 图片中有 `VISUAL-ONLY-73912`，语义快照没有这串字 | 反复 snapshot/find 不能恢复根本没进入语义树的像素信息 |
| 隐形文字 | `opacity:0` 的状态文字仍在语义快照中 | “读到成功文字”不等于“用户看到了成功提示”；这是观察语义差异，不自动等于上游 bug |
| 控件状态 | 快照明确含 checkbox `[checked]` | 不能笼统说当前产品完全读不到选中态 |
| 专项元素读取 | 输出 `tag`、`text`、`attributes.class` | 此工具没有返回 checkbox 的 checked property；不应误用它的空文字否定选中态 |
| boxes 与目标裁剪 | Canvas box 为 288×120 CSS 像素，图片 288×121 像素 | 当前能力可直接使用；探针允许裁剪取整的一像素差异，没有仅凭这个差异判定管线错误 |
| 截图改变视口 | 屏外按钮 box 的 y 从 1481 变为 691 | 目标元素截图会按 Playwright 行为滚动到目标；截完后不能继续相信截图前的坐标 |

最后一项也有[官方 Locator 截图契约](https://playwright.dev/docs/api/class-locator#locator-screenshot)支持：元素截图会先等待并将元素滚入视口。观察工具可以不点击或提交，但仍可能改变滚动位置；不能用“是读取工具”推导出“视口永不变化”。

证据：[完整回执与结果](../../../.artifacts/cu-observation-research-20261122/observation-probe.json)、[可复跑探针](../../../.artifacts/cu-observation-research-20261122/probe-observation-modes.mjs)、[实际裁剪图片](../../../.artifacts/cu-observation-research-20261122/canvas-crop.png)。

本探针**没有证明**真实模型会主动选择最合适观察、会自动兜底、会准确理解图表，也不证明全站点、复杂 iframe、Native 侧栏、真实模型 HTTP 传输和切标签后的组合路径已经通过。它证明当前工具契约和交付到固定适配器的数据，而非业务成功率。

## 什么叫“冲突”，什么情况下该换观察

| 现象 | 根本区别 | 已有手段与边界 |
| --- | --- | --- |
| DOM 有按钮，截图没有 | 元素可能在屏外；语义覆盖范围比视口大 | 先核范围，按 ref 操作或目标裁剪；不是必须二选一 |
| DOM 有成功文案，图上没有 | 可能透明、旧状态、模板或辅助阅读内容 | 检查相关控件/可见状态；视觉可见性与语义存在分别陈述 |
| 截图有曲线、快照没有数值 | Canvas / WebGL 像素没有对应语义节点 | 用截图读；若还需点击无 ref 的图中目标，当前坐标操作缺口仍在 |
| 截图不清晰 | 全页过长、缩放或图中小字，未必是没有数据 | 已有目标裁剪、viewport 和 CSS scale；小区域截图通常比重复全页更有用 |
| 已经滚动，图和 box 对不上 | 观察时刻或视口不同 | 用新观察；旧坐标不能靠改用另一张旧图变新 |
| 长回执里没找到内容 | 本次投影被裁剪，不代表原页没有 | 已有 find、snapshot target/depth；它们能补范围，不能补语义源本身没有的像素 |
| 动作报错但页面可能改变 | 工具失败不代表网站未执行 | 普通已确定工具错误后允许重新观察；不确定动作不自动重放；换观察方式不能恢复已撤销授权 |
| 模型不支持图像 | 模型接口能力不足 | 当前 DSH 明确返回诊断；找等价文字证据或说明无法判断，不能声称已经看图 |

当前图片引用含附件身份、尺寸和媒体类型，但不包含统一的 tabId / 文档版本。页面文字与图片靠工具事件顺序和工作区上下文关联；分别发起的读取不是同一渲染瞬间的原子采样。这是需要在复杂流程复测的边界，**本轮没有复现新的串标签故障，也不据此创建第二套文档状态机**。

## 查到的具体上游问题

Playwright MCP [issue #1816](https://github.com/microsoft/playwright-mcp/issues/1816)记录：启用 vision 的 Canvas/WebGL 场景中，旧截图工具说明被理解为禁止基于截图行动。官方 [PR #43857](https://github.com/microsoft/playwright/pull/43857)于 2026-11-03 合并说明修正，并增加 capabilities 回归。

当前实测工具目录仍有同样旧说明。这个发现有两层限制：我们目前未开放坐标动作，不能照抄新文案承诺当前不存在的能力；H08 的既有失败也不能直接归因到这句话。本轮没有证明更换文字就会改善原题。

另核对到的版本/接口风险包括：截图目标参数应以实际工具 schema 的 `target` 为准，不能照抄旧例子的 `ref`；缩图后坐标需区分图片像素与 CSS 像素。参考 [Playwright #42517](https://github.com/microsoft/playwright/issues/42517)、[Playwright #42362](https://github.com/microsoft/playwright/issues/42362)。这些是采用上游能力时的核对项，不算当前产品已经复现的 bug。

## 处置建议：哪些直接用，哪些暂不立项

| 项目 | 判定 | 本轮后的边界 |
| --- | --- | --- |
| DOM / 语义与图片同时进入模型 | 已有且真实链路验证 | 保留官方实现，无需再造合并层 |
| find、target/depth、boxes、元素裁剪 | 当前可直接复用 | 先在需要的任务使用现有工具；不新增站点解析或规则 |
| 截图/语义工具的旧说明 | 确认存在上游已修问题，但当前动作能力更窄 | 后续接入对应上游修正时与真实能力一起核对，不单独堆总提示词 |
| 坐标视觉操作 | 明确能力未开放 | 若真实任务需要，优先官方 vision 工具；当前 Provider 启动配置未透传 caps，并非只改一条产品白名单就接好；继续沿用审批 |
| 文字模型仍可看到截图工具 | 当前给出诚实诊断，可能多花一次无用调用 | 属目录与模型能力匹配的优化；不伪改模型能力，不优先于明显功能缺陷 |
| 专项读取缺部分控件属性/子 frame | 有明确范围限制，但语义快照已覆盖部分状态 | 遇到真实状态判断缺口再补对应官方读取能力，不扩大为任意页面脚本执行 |
| 自动判断 DOM 不足并强制截图 | 未发现可直接接入当前 Provider 的成熟通用仲裁器 | 暂不自创；没有证据证明“每步双观察”更好，也不把无限截图当恢复机制 |
| 新鲜度、切标签和视口一致性 | 必须遵守，当前未复现新组合故障 | 延续现有文档/审批边界，按实际轨迹验证，不为风险假设增加第二套状态源 |

下一阶段如果需要实现，范围应由能复现的实际任务决定。验收至少区分：工具是否真实返回、图片是否进入当前模型输入、模型是否理解、用户任务是否完成。核心交付已通的地方收口；模型选择不佳和缺少某类操作能力分别记录，不把两者都改造成 Host 的新调度策略。

## 独立复核

已由独立审查者读取实际安装依赖、Browser Use 源码及探针；Root 又逐项复核并落实：区分 fast 模型隐式选择 ultrafast、补充终局自动截图评审、区分 Stagehand 根版本与 SDK 版本、收窄固定模型探针的证据范围，并明确 Client 与模型输入的不同路径。最终未提出其他阻断项。此次审查未运行付费模型或产品侧栏，不增加验收覆盖声明。
