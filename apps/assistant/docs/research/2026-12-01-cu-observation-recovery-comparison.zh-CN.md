# CU 观察与遇阻恢复：Codex、Claude Code 与 Aegis 对照

核对日期：2026-12-01。范围是文档、固定源码与现有 Aegis 日志的只读比较；没有接新框架、修改产品、运行下载源码、调用模型或操作用户窗口。

## 1. 结论

用户提出的“我看得到，模型却说找不到”有明确的机制依据：模型看到的是某次工具返回的文字、结构化节点或截图，可能不是用户眼前同一时刻的完整画面。但这只是值得验证的一类原因，不能覆盖全部既有故障。

本次最值得借鉴的做法是：**提供互补且新鲜的观察；将普通操作错误交回模型；停止基于失败前提的同批动作；以真实状态确认效果。** 其中“换办法”由模型选择，驱动负责提供事实并执行仍获授权的动作，Host 负责调度与生命周期。结果未知的提交不能自动重放。

当前 Aegis 另外存在源码确认的边界：部分动作退役后，Host 会取消整轮或封住全部工具，使模型失去继续核实与换办法的机会。这与观察缺项不是同一问题。旧 Enter 最早为什么返回 unknown 仍需 Native 证据，不能单靠修改 Host 停止策略关单。

## 2. 来源分层

| 层次 | 已核材料 | 能证明什么、不能证明什么 |
| --- | --- | --- |
| Codex 产品 | [Browser](https://learn.chatgpt.com/docs/browser)、[Computer Use](https://learn.chatgpt.com/docs/computer-use)、[更新记录](https://learn.chatgpt.com/docs/changelog?type=chatgpt-desktop-app) | 产品有渲染状态、截图及受控 CDP 等能力；没有因此获得完整私有自动切换算法 |
| 本机官方 Windows CU 插件 | `computer-use/26.1120.50957` 的 SKILL、guidance、api，已保存路径与 hash | 该版本对 UI Automation、截图、窗口绑定和恢复的运行约定；不是全部 Codex 内部源码 |
| OpenAI 公开 API 与 SDK | [驱动合同](https://developers.openai.com/api/docs/guides/tools-computer-use-sdk-drivers)；Node v7.33.0、Python v3.31.0 的固定源码 | 可审普通 browser 错误、ledger、取消和派发；不冒充 Codex 桌面内核 |
| Claude Code 产品 | [CLI Computer Use](https://code.claude.com/docs/en/computer-use)、[Chrome 集成](https://code.claude.com/docs/en/chrome) | 产品的屏幕／浏览器接入、权限、会话与用户交接；桌面与 CLI 的平台条件须分别看 |
| Anthropic API | [Browser use](https://platform.claude.com/docs/en/agents-and-tools/tool-use/browser-use-tool)、[Computer use](https://platform.claude.com/docs/en/agents-and-tools/tool-use/computer-use-tool) | 应用驱动如何给模型结构、图像和错误；不是 Claude Code 自带执行器源码 |
| Anthropic 公开代码 | SDK 与 quickstarts 的固定源码；身份及审查见本轮工件 | SDK 合同和演示的实际实现，必须与产品内核分开；演示不能直接当成生产恢复方案 |

完整来源、版本、下载文件 hash 与只读审查位于 `.artifacts/cu-docs-deep-dive-20261201/`。当前 Aegis 对照的是带既有修改的工作区，HEAD `e77937677116a368a53136feef5a4c755283087d`；不把工作区文件描述为这个提交的干净版本。

Anthropic 源码固定身份：`anthropics/claude-code@73c7bd6fae369805f1298a1c590d9ce16a330850`、`claude-quickstarts@4a4224bdf0e9cfb3332167b69c90457403813625`、`anthropic-sdk-python@bb00f6a967197adf3e03bd354e08582e9b180875`。前者公开树包含插件、mods、示例与文档，本次没有取得其内置 CU 引擎的完整实现；后两者也不能补充为那份私有实现。

## 3. “看见”有不同含义

| 观察 | 适合什么 | 可能缺什么 |
| --- | --- | --- |
| 页面结构／DOM／APC | 文字、链接、表单、节点关系 | 自绘元素、投影中没保留的内容、遮挡与时点变化；这些形式也不彼此等同 |
| 系统辅助功能树（Windows UIA 等） | 原生控件语义、状态、焦点 | 应用未暴露的语义；不等于完整屏幕或网页 DOM |
| 截图＋视觉模型 | 实际布局、图标、弹窗、渲染状态 | 屏幕外内容、小字、裁剪／缩放及拍摄后的变化 |
| 独立 HTTP／搜索正文 | 公开资料检索与文字阅读 | 与用户浏览器不同的登录、网络和站点响应 |

UI 指界面本身；视觉、DOM 和辅助功能树是观察界面的不同方式。截图也不天然比结构化结果可靠：它可以补全树的盲区，同样会过期、模糊或覆盖错误窗口。

```mermaid
flowchart LR
  P[真实页面与用户操作] --> O[授权观察：结构、文字或截图]
  O --> M[模型判断现状并选择下一步]
  M --> D[驱动核对目标后执行]
  D --> R[派发、停止、导航、下载等真实回执]
  R --> H[DSH Host 保留结果与执行归属]
  H --> M
  D --> P
```

如果某次观察没有目标，系统应保留“此次观察没提供”的含义，不能偷换成“网页一定没有”。反过来，结构里有一个按钮，也不证明它在屏幕上可见、无遮挡或仍属于当前文档。

## 4. 最有用的机制对比

| 问题 | 已核外部机制 | Aegis 当前事实与借鉴边界 |
| --- | --- | --- |
| 结构里没有、画面里有 | Claude Browser 接口同时提供元素引用和视觉坐标；本机 OpenAI Windows 指南也允许辅助功能树／截图按需选择 | Native APC 当前不是模型截图通道；另有 Playwright 截图能力。先确认实际运行模式，不把“主模型识图”当作已给它看图 |
| 观察陈旧 | 两方都要求目标引用与新观察对应；当前窗口／标签身份仍由驱动负责 | 保留 source/document/ref 与视口约束。用户关弹窗、滚动、改值或换页后，不继续拿旧编号和焦点当现在 |
| 普通动作报错 | 公开 Browser 接口允许把错误作为模型输入；固定 SDK 还区分普通工具错误与状态／合同错误 | 已确认未派发的错误可给新观察。原始 unknown 的效果与停止 ACK 未明确时，不能仅换成普通错误字符串 |
| 一个批次中前面失败 | Claude 普通失败逐项答复；固定 OpenAI SDK 的无 ledger 普通 browser 路线跳过同回复后续 browser 调用。状态／合同错误或 ledger 的不确定效果另有停止核实边界，不能概括为所有异常都补齐余项结果 | 停止继续使用错误前提，之后仍可在有效范围内让模型重规划；不由插件强制某个业务步骤或偷偷重放 |
| 操作结束但结果未知 | 文档要求检查真实状态；OpenAI durable ledger 有先核实再恢复的限制 | 派发、inputStopped、导航提交和业务完成分开。新结果页可帮助确认搜索；订单等未知提交不能直接再按一次 |
| 操作后要不要截图 | Claude Browser 允许批次末尾附新观察，本机 Windows 指南也不要求每次同时读树和截图 | 复用有效 nextObservation；视觉确有帮助时再取图，不每步硬塞截图 |
| 切标签、弹窗与下载 | 两方都把真实标签状态交由驱动；Claude Browser 另有开始／完成／失败的下载事件 | 保留 Native 真实 target、共享归属和下载 GUID。对网页已打开却旧调用报错的情形，不能让模型靠口头回忆确认 |
| 用户介入 | Claude Code CLI 的会话锁与屏幕控制有产品规则；本机 OpenAI Windows 指南要求刷新窗口／焦点 | 不照搬全设备锁或隐藏其他应用。Aegis 要按其 Native／Playwright 模式处理目标变化；用户明确停止或拒绝仍须尊重 |

这些机制的共同点是把“不完整的观察”和“尚不确定的效果”显式交代，而不是保证模型必定找到办法。模型可能仍然理解错、重复尝试或无法完成；需要用实际页面和工具事实辨别，不能从框架名称推断稳定性。

## 5. 错误之后，究竟是谁继续做什么

1. 驱动报告本次已知事实：未派发、已派发、已停止、结果已确认，或仍未知。错误文本不得把未知改成确定失败。
2. Host 结算已有调用，不再派发依赖其成功假设的批次余项；保留真实效果、用户新输入和迟到结果的归属。
3. 若还有有效读取范围，向模型提供或开放新的观察。是否改读局部结构、滚动、取图、查标签或采用另一合法方法，由模型决定。
4. 模型在事实充分时继续目标；无法取得可信状态、权限已撤回或只有用户能处理时，给出具体交接。不能一面结束全部工具，一面用“正在确认”让用户以为仍在执行。

这是供审查的职责方案，尚未实施新的恢复许可。一次动作被拒也不必然撤回整个目标，但不能换工具实施同一被拒效果。

## 6. 不直接照搬的地方

- **公开演示的循环不等于产品完成证明。** 模型不再要工具、没有异常或迭代到上限，都不能代替结果页、文件或控件状态。
- **普通错误转为 `is_error` 不证明零副作用。** Claude Browser 文档甚至规定，失败调用期间发生的下载事件需在后续成功结果中报告。错误与已经发生的效果要同时保留。
- **桌面与网页坐标不能混用。** 两方接口、截图缩放和 Aegis APC 的坐标合同分别校验；放大图片不产生新的点击权限。
- **完整私有内核没有因 SDK 开源而公开。** 不能拿 SDK、样例或仓库名字来证明 Codex／Claude Code 的全部停止与恢复实现。
- **不新增一套执行循环。** Aegis 继续由 DSH 管模型轮次、Native 管浏览器事实；有明确缺口时才在现有边界补齐能力。

### 6.1 固定源码实际做了什么

根线程另行实读了 Anthropic SDK 的关键分支，而非只采用文档描述：

- [`_runnable.py::classify`](https://github.com/anthropics/anthropic-sdk-python/blob/bb00f6a967197adf3e03bd354e08582e9b180875/src/anthropic/lib/tools/_toolsets/_runnable.py#L216-L232) 将普通成员异常转为模型可读错误，`ToolsetUsageError` 则继续抛出；取消不属于这里吞下的普通异常。
- [`_browser.py` 的执行与状态交接](https://github.com/anthropics/anthropic-sdk-python/blob/bb00f6a967197adf3e03bd354e08582e9b180875/src/anthropic/lib/tools/_toolsets/_browser.py#L275-L297) 在普通失败／拒绝后仍调用当前状态 hook；状态 hook 故障会向调用方抛出合同错误。读取状态与把状态随错误结果直接发给模型不是同一件事。
- [`_beta_runner.py`](https://github.com/anthropics/anthropic-sdk-python/blob/bb00f6a967197adf3e03bd354e08582e9b180875/src/anthropic/lib/tools/_beta_runner.py#L798-L815) 按工具集记录本回复失败，跳过该工具集的后续调用；eager 已执行结果按这份回复的调用 ID 复用。这不是全会话或进程重启后的 exactly-once 保证。
- 同文件 `update/append` 的说明还警告缓存失效可能造成已有工具再运行；不能把某个调用 ID 缓存当作永久防重复执行机制。

公开 quickstart 使用截图和 VNC／Linux 等示例驱动；入口把任务交给 SDK runner 并打印模型消息。它适合核接口，不具有 Aegis 的 Native 文档、停止 ACK 与真实浏览器资源归属；不能直接换进产品或以演示循环结束作为业务验收。

例如固定版本 [`vnc_computer.py::screenshot`](https://github.com/anthropics/claude-quickstarts/blob/4a4224bdf0e9cfb3332167b69c90457403813625/computer-toolset/python/vnc_computer.py#L150-L160) 在采图前等待 0.5 秒，注释明确 VNC 没有动作完成信号。这个等待帮助画面刷新，绝不是页面业务完成或停止 ACK。另一个入口 `run.py::ask` 对非截图动作逐次询问，是演示的确认回调选择，不能借此把 Aegis 已有任务／会话许可改成每步弹窗。

### 6.2 观察预算同样不能照搬

图像能补信息，也会增加传输、上下文和视觉误读成本。保留最新可信观察、按需读取局部或放大是有用原则；每步同时送全页结构与高清图并不自动更稳。Claude 文档中的截图清理和思考块保留还带具体模型限制，不能把其固定保留张数或上下文处理方法直接套到 Ollama／DSH。现阶段先用诊断分清等模型、等观察、等工具或等停止确认，不为“显得在自救”制造无效调用。

## 7. 下一步最小验证

| 题型 | 必须收集的对照 | 判断依据 |
| --- | --- | --- |
| 用户看得到，助手找不到 | 同一真实页面的当前截图、模型实际收到的结构／文本及截断状态、目标文档与时间 | 是缺内容、旧观察、选错窗口，还是模型误读 |
| 搜索已跳转，Enter 返回 unknown | Native 派发、文档／导航、停止 ACK、结果页观察、Host 终态 | 分开查首个 unknown 与随后取消整轮的原因 |
| 用户在两次动作间关弹窗、滚轮或改输入 | 干预前后真实焦点、文档、节点及工具输出 | 能否重新观察，是否误用旧目标，是否过早封住全部能力 |
| 动作报错但已打开新页／开始下载 | 真实 target 或下载 GUID 与同一 RID 的工具／事件顺序 | 是否保留实际效果，是否重复操作，是否错误声明完成 |
| 结构失效时换观察方式 | 同一主模型、同一页面状态下，现有结构与图像能力分别可用的结果 | 区分产品能力缺失与模型选择；不在用户问题里教步骤 |

使用用户原话与自然追问，换网站和顺序；不为了过测修改断言，也不把站点登录、验证码或风控当成必须突破的产品缺陷。

本轮只是确定比较依据和后续验证范围，**不构成真实模型、原生 UI 或整体 CU 验收通过**。更细的 Aegis 调用链、旧日志与既有验收边界见 [执行合同研究](2026-12-01-cu-driver-contract-deep-dive.zh-CN.md) 和既有验收记录。
