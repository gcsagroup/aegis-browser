# CU 长时间等待与失败交付：官方方案核对

核对日期：2026-11-22。范围：Hot60 自然入口测试期间的调研和源码核对；本文没有增加产品调度器，也不代表以下体验已全部实现。

文中“当前未挂载重试/公司路由不重试”指 Hot60 的冻结基线 `da6b1adb`。其后仅补官方有限重试等接线，另见[缺口修复记录](CU-exception-gap-followup.zh-CN.md)；源码已改不代表活跃冻结构件已切换。

## 结论

应复用 DSH 的会话、终态、工具取消及当前 Playwright 工作区收尾入口。重点不是换一个更短的总超时，而是让用户及时知道实际停在哪、预算结束前拿到已核实成果、恢复时不用从头再来。网站失败仍可能发生，但一次失败不应抹掉整项工作。

## 成熟实现具体负责什么

| 层次 | 输入与责任方 | 实际处理和输出 | 对 Aegis 的意义 |
| --- | --- | --- | --- |
| 单次网页动作 | Playwright 接收点击、填写等请求 | 等待可操作条件；到动作时限返回错误 | 继续用官方等待，避免自己堆固定 sleep；单动作超时不等于整个任务失败 |
| 整项任务预算 | Browser Use 接收时间、步数预算 | 预算末段预留只交付结果的轮次；未完成可以交付 partial | 为收尾留时间，不能等硬取消后再指望模型解释 |
| 运行终态 | Browser Use、DSH 接收真实执行/取消结果 | 区分运行结束、目标成功、用户取消和错误 | 显示“已结束”不能冒充“已完成目标” |
| 资料保留 | 框架会话与检查点 | 保存已取得的状态和显式部分结果 | 证据、文件不能因最后一步失败而消失；依赖存在不等于交付路径已验收 |
| 空转识别 | Gemini CLI 接收调用模式、文本和上下文 | 检查重复，较慢的语义检查区分空转和有效批处理 | 借鉴判别原则，不把重复工具名或固定次数直接当失败 |
| 用户等待 | UI 接收真实事件和已交付成果 | 反馈做完什么、正在等什么；提供中止入口 | 不用笼统“思考中”覆盖网站、模型服务和用户审批三种等待 |

官方依据：[Playwright actionability](https://playwright.dev/docs/actionability)、[Browser Use Agent](https://docs.browser-use.com/open-source/agent#run)、[Browser Use long tasks](https://docs.browser-use.com/open-source/long-tasks)、[DSH agent-loop](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/core/agent-loop/README.md)、[Gemini CLI 重复检测源码](https://github.com/google-gemini/gemini-cli/blob/main/packages/core/src/services/loopDetectionService.ts)。这些是不同框架、不同版本的职责说明，不是可以直接混用的配置项。

Browser Use 当前 1.0 文档把最后一轮用作交付，时间预算的末段提前进入该轮；交付了“尚未完成”的结果时，运行可为 completed 而 success 为 false。没有完成交付时的 `result.partial` 依赖先前显式执行 `checkpoint(..., partial=True)`，不是自动保存全部中间成果。用户取消另走取消路径。其旧版 `max_failures` 等参数在新版可能只警告并忽略，不能把网上旧教程当成当前 DSH 的接口。

## 当前代码已经有什么，尚缺什么证据

`apps/assistant/src/host/playwright-workspace.ts` 已有 `closing` 状态：配置 `playwrightStepBudget` 后，才启用对应的步数/上下文预算收尾；操作策略停止另可触发。进入后不再描述新工具，执行边界拒绝新操作，给模型已有证据收尾的机会，并在真实终态释放资源。这应是后续工作的接入点，而不是另造一套循环；不能据此声称日常任务已有默认的墙钟防卡住功能。

本机安装的 DSH 会话/工具模块已区分 `TOOL_NOT_STARTED`、`TOOL_OUTCOME_UNKNOWN`、`ABORTED_BEFORE_DISPATCH`。它们能支持诚实展示和安全恢复，但本次没有逐一验证日常 UI 的慢服务提示、停止后资料展示、附件留存与恢复体验。

本轮外置测试监督器只负责限时后点击真实侧栏停止。它不等于产品已经具备温和收尾；它把“收到新回执”作为活跃信号，也无法可靠识别持续产生无效回执的空转。测试员审批等待必须单列，不能当模型能力失败，更不能照搬到用户审批时限。

## 建议的边界

1. **进度说事实。** 例如“已找到 3 个候选并核对 2 个价格，第三页尚未打开”；没有总量就不编百分比或剩余分钟。Host 提供实际回执，模型负责解释已有证据。等待模型服务没有新输出时，界面也应能直接说明。
2. **预算到达前交付。** 沿用当前收尾入口，停止新操作，输出已确认结果、未完成部分、具体卡点及现成文件。模型服务本身不可用时，用已有结构化终态给最小说明，不再靠一次新的模型请求来解释为什么模型没回话。
3. **用户停止立即生效。** 不因“帮用户收尾”偷偷再发模型或网页请求。预算收尾、服务故障与用户主动取消要分开；停止后的既有证据可以继续展示。
4. **不盲重试副作用。** 超时可能发生在派发之后；发送、下单等结果不明时，不直接重放。能否只读核对由现有授权决定，撤权后不恢复执行权限。
5. **恢复先重新观察。** 留存已有会话和附件，但重新确认页面、标签、控件和坐标；不沿用旧引用或从第一步盲跑。
6. **长任务应能渐进交付。** 已完成一部分就先保留有用的部分；若确实零进展，应及时明确零进展及原因，不把调用次数包装为成果。

用户体验依据：[NN/g 响应时间原则](https://www.nngroup.com/articles/response-times-3-important-limits/)强调长等待需要反馈；总工作量未知时可以反馈实际完成量。这不是“CU 必须十秒完成”，也不能据此随意设定硬超时。

## 补充：Nanobrowser 与 Gemini in Chrome

Nanobrowser 已拉取只读源码，固定提交 `291d5f3927ee4c4795b0ea4588f2b404838b3ff6`。没有安装或替换 Aegis 依赖，也没有实跑其浏览器验收。

| 具体问题 | Nanobrowser 当前源码 | 可以借鉴的边界 |
| --- | --- | --- |
| 同一错误反复发生 | `guards.ts` 连续错误达到 5 次触发停止；最近 6 次中同调用、参数和效果类别/错误码重复 3 次先提醒，忽略 `intent` | 识别依据包含结果类别，不只是工具名；这些阈值是该项目选择，不是通用验收标准 |
| 点了但没有效果 | 对部分动作记录同目标、无效果且未证明后置条件已满足（包括未设置）；整轮累计第 2 次提醒，第 3 次停止，成功或导航不清计数 | 需要可靠的效果回执，不能把“正文没有变化”直接当无效果，也不能当作连续失败计数照搬 |
| 到停止边界后空手结束 | guard 或轮数上限触发 `salvage`，只开放 `done`，给一次部分/失败总结机会 | 普通用户取消直接返回 `stopped`，不另做总结请求；模型服务失败未必能生成总结 |
| 没看结果就声称完成 | `completion.ts` 对尚可核验、但尚缺动作后证据的结果拒绝 `done(success)` | 这是“看过动作后状态”的门槛，不能代替核对业务目标真的达成；关闭标签的不可核验项会附说明，其检查不能杜绝所有幻觉 |
| 扩展重启后继续 | `restore.ts` 区分没有 intent 的未执行调用，与已有修改 intent、实际是否派发/生效未知的调用；失效引用须重新快照；不自动运行模型/工具 | intent 不证明物理派发。不重放未知动作；只恢复记录和待用户处理的卡片，用户触发后才继续 |
| 模型服务失败 | `llm/stream.ts` 对可重试的网络/限流/服务器错误有限退避；已经开始输出后不盲目重跑整次响应 | 请求重试与网页操作重放是两回事；不要再给 DSH 叠加一份重试器 |

源码：[guards.ts](https://github.com/nanobrowser/nanobrowser/blob/291d5f3927ee4c4795b0ea4588f2b404838b3ff6/src/agent/guards.ts)、[loop.ts](https://github.com/nanobrowser/nanobrowser/blob/291d5f3927ee4c4795b0ea4588f2b404838b3ff6/src/agent/loop.ts)、[completion.ts](https://github.com/nanobrowser/nanobrowser/blob/291d5f3927ee4c4795b0ea4588f2b404838b3ff6/src/agent/completion.ts)、[restore.ts](https://github.com/nanobrowser/nanobrowser/blob/291d5f3927ee4c4795b0ea4588f2b404838b3ff6/src/agent/restore.ts)、[stream.ts](https://github.com/nanobrowser/nanobrowser/blob/291d5f3927ee4c4795b0ea4588f2b404838b3ff6/src/llm/stream.ts)。

Gemini in Chrome 的[官方使用说明](https://support.google.com/chrome/answer/16821166?hl=en)可确认：任务标签有运行标记；需要用户处理时通知；支持接手及 Resume/Give back；浏览器执行与整项任务的停止是不同入口。当前说明还明确，停止浏览器后，Gemini 可能改用远程浏览器或其他工具；彻底取消任务需在任务输入框处停止。**这是其产品合同，不是我们可以偷偷照搬的默认行为**：Aegis 用户点停止仍应遵守现有取消含义，不能趁机换入口继续执行。

Google 没有在这些公开说明中给出内部重复阈值、错误重试上限、最终总结预算或保证保留全部部分成果的合同。不能据此声称 Gemini 已彻底解决模型空转，也不能把页面演示当作内部架构证据。它最值得学的是：让用户知道在等什么，明确接手、交回和彻底取消的区别。

两者补充了相同方向：把“执行终止”“业务成功”“部分成果”和“可恢复状态”分开。优先映射到 DSH 已有事实及产品 UI，不再移植一整套 Agent 循环。检测无进展依赖可靠回执，仍是需要验证的机制，不应凭阈值草率上线。

## 后续最小验收范围

慢网站、模型服务无输出、持续有回执但目标无进展、有进展的合法重复、结果不明且不得重放、主动停止、预算结束后已有文件和部分成果可取回。优先检查现有官方路径；本轮产品运行时冻结，不在评测中途修改。

## DSH 已有的统一异常底座：无需另造 CU 异常系统

以下同时核对了本机安装包及 Aegis 接线。安装版本主要为 `0.2.2-rc.1`，线上 master 说明可能继续变化，不能机械套用其他版本。

| 可直接复用的组件 | 接收什么、负责什么、输出什么 | 已核对的限制 |
| --- | --- | --- |
| `dsh-tools` 与 native executor | 接收工具调用和取消信号，做校验、策略、执行和结果结算；输出统一工具成功/失败及正式历史 | 普通工具失败不必结束整轮；工具内部应响应取消，取消不能撤销已产生的网页效果 |
| `dsh-agent-loop` | 接收工具结果/模型请求终态，继续步骤或结束本轮；保留原错误与取消原因 | 普通工具失败由工具层结算为结果；漏到 Agent 边界的 middleware、结果处理、扩展异常会直接结束当前轮次。异常结束本轮不等于整个 Agent 永久失效；没有自动业务补救保证 |
| `dsh-session-checkpoint-policy` + JSONL persistence | 在模型请求、工具副作用前及下一步前持久化；恢复已有请求、结果和明确缺口 | Aegis `host.ts` 已挂载。记录过 intent/call 不证明网页实际执行成功；未知动作不会自动重放；未完成的流不保证全数落盘 |
| `dsh-llm-retry` | 接收官方 `agent/request-error` 和提供方策略；按有限退避重试失败模型步骤，并写 `llm/retry` / `llm/retry-started` | 是官方现成插件。本机已安装，当前 Host 清单没有显式挂载它，公司路由 `maxRetries:0`。非 Agent 的直接流调用不受它管理；未选定最终适配器的错误会继续交给下游 |
| Playwright MCP Provider + MCP client | 每个会话独立浏览器；调用带取消信号和超时；服务已返回的 `isError` 转为 `MCP_TOOL_ERROR` | 当前 MCP client 默认单次调用时限 60 秒，不是整题期限。可供模型读取错误后作下一步决定，不是自动再点一次 |
| Provider 的浏览器生命周期 | 保留活跃会话跨轮浏览器状态；结束时清理服务 | 当前官方 Provider 文档明确：断线不自动重试；修复原因后新建或卸载再恢复。恢复会话历史不恢复旧浏览器 cookies/标签。通用 MCP 插件的 reconnect 设置不能直接当此 Provider 的恢复合同 |

官方资料：[Agent loop](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/core/agent-loop/README.md)、[工具管线](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/core/tools/README.md)、[模型请求重试](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/llm/llm-retry/README.md)、[检查点](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/session/session-checkpoint-policy/README.md)、[MCP client](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/mcp/mcp-client/README.md)、[官方 Playwright Provider](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/experimental/browser-use-playwright-mcp/README.md)。

`dsh-llm-retry` 的 normal 模式可以配置有限次数和适用错误；always 模式会持续尝试。对“别让用户白等”的目标，应核对有限策略及已有总预算，不建议采用无限重试。重试多次模型请求会增加用量；它不能修正网页选择器、绕过网站限制，或替用户反复提交表单。本轮只记录能力，未更改重试策略。

Aegis 当前 `actionOutcomeUncertain` 已区分已结算的 MCP 错误、派发前取消、结果不明和工作区终止。普通已结算错误可交给模型重新观察和纠偏；不确定副作用及撤权不得假装成功后继续。优先保留这一边界，而不是把所有异常捕获后统一重跑。

### 还需要产品交付什么

底座统一记录事实，模型选择合理替代方法及解释，Client/UI 展示真实状态。它们不能合并成一个“catch 后重试”的函数。

用户目标下可接受的路径是：在权限和预算内尝试有依据的另一种方法；仍无有效进展就停止新动作，交出已核实成果，说明没完成的部分及已知原因，给出明确接手位置。例子应是“已查到两项价格，筛选按钮始终不可点击；还没完成第三项比较，可从当前筛选面板接手”，而不是“网站坏了，自己试试”。底层原因不明时就说明不明，不能把 timeout、审批 unavailable 或错误选择器都叫网络阻塞。

本轮 DS H07 的 `wp-dsh07n2` 真实记录正好说明边界：当日报价已取得，但周序列没核实；最后审批是 `unavailable` 而非用户拒绝。应保留部分成果、单列审批异常，不能谎称整站断网，也不能为了交付强行复活操作授权。根因尚未定位，不在测试中途改产品；不能据此推断同题其他轮也有相同终态。

## Codex CU：已确认的公开合同与不能推断的部分

本机官方 Computer Use 插件 `26.1117.41037` 的使用指引明确要求：从实际返回的窗口里选择唯一目标；基于当前观察做一次输入并立即刷新；输入或刷新失败时视为结果不明，重新观察后才决定是否重试；坐标/元素索引不跨观察复用。它能帮助避免错窗口和盲重放，但不是一个公开的万能异常 Agent。

[官方 Computer Use 说明](https://learn.chatgpt.com/docs/computer-use)允许用户停止或接管，并说明应用不可见/不可控时应核查权限及活动桌面。[ChatGPT Work 官方浏览器说明](https://learn.chatgpt.com/docs/browser)另展示了受阻后接手的产品能力，不能借此证明 Codex 内部实现。它们没有公开 Codex 内部的通用空转阈值、网络故障最终总结预算或完整异常调度实现，不能臆造这些细节。

[OpenAI Computer Use API 指南](https://developers.openai.com/api/docs/guides/tools-computer-use)另强调限制步骤/时间/成本、支持取消、核对真实结果及异常清理；这是供开发者接入的合同，不等于 Codex 桌面实现已经开源可直接缝入 DSH。可复用的仍是我们已经采用的官方运行时和插件；不能因为产品演示看起来优雅，就再造一个声称模仿其内部机制的调度层。
