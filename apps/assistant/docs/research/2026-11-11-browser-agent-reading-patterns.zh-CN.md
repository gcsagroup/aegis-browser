# 浏览器 Agent 长页面与取证决策调研

结论：相似问题确实存在，但应分开处理页面输出过大、证据过期、模型过早停止和原文理解错误。公开项目提供了可借鉴的工具合同与证据生命周期设计，尚未找到可以据此宣称 Gemma 当前部署会稳定主动补读的现成插件或方案。本次是公开资料与源码核对，没有运行其他项目，也没有安装或切换产品运行时。

调研日期：2026-11-11。原始下载、SHA256、仓库提交和完整文件清单保存在 `.artifacts/reviews/browser-agent-patterns-20261111/`。文件树 API 均报告未截断。Issue 作者报告、已合并实现、尚未合并提案分别列明；不把作者测分当成本项目复测。

## 1. Playwright MCP：大快照改为按需观察

[Issue #1329](https://github.com/microsoft/playwright-mcp/issues/1329) 报告大型页面的快照超过上下文。作者采用 `--snapshot-mode=none`，显式保存快照到文件再局部读取，并报告代价是变慢。这是使用者的解决方法，不等于维护者自动补读保证。

[当前官方快照文档](https://playwright.dev/mcp/snapshots) 提供两组相互配合的能力：

- `browser_find` 搜索当前快照，返回命中节点、祖先路径和周边片段。
- `browser_snapshot(target, depth, filename)` 可限定子树、深度，或把输出保存到文件；全局可关闭自动附带快照。

工具接收模型明确指定的文本或目标，执行确定性定位/子树观察，输出可继续操作的引用；它不会因此证明用户问题已获得充分证据。文档还限定引用在页面变化前有效。

本次固定 `microsoft/playwright-mcp` 提交 `e436f64eb7e1904b6c302da0997a2243496d191e`；其包为 0.0.85，实际实现依赖 Playwright 1.66.0-alpha-2026-11-09。尝试读取 `microsoft/playwright/main/packages/playwright/src/mcp/browser/tools/{snapshot,find}.ts` 返回 404，未将该失败写成已核对实现；以上工具行为依据当前官方快照文档。

对 Aegis 的启发：保持“定位返回预览与引用、读取返回原文”的职责，允许模型有目的地缩小读取范围。不能直接照搬任意文件写入、Shell 或页面脚本执行；默认助手没有这些授权面。截断或深度限制须准确标注，不能用更短的快照冒充完整正文。

## 2. Chrome DevTools MCP：区分操作回执和自动整页快照

[Issue #726](https://github.com/ChromeDevTools/chrome-devtools-mcp/issues/726) 的作者报告 Jupyter 页面在一次点击后增加约 211K tokens。维护者确认自动附带快照的开销，已通过 [PR #821](https://github.com/ChromeDevTools/chrome-devtools-mcp/pull/821) 增加输入工具是否返回快照的配置。讨论中的差异快照另立需求，不能把这段讨论当作差异快照已全部实现。

本次核对提交 `1d692d31ae370105afcf4d826dc36f1c4c22e21a`：

- [`src/tools/snapshot.ts`](https://github.com/ChromeDevTools/chrome-devtools-mcp/blob/1d692d31ae370105afcf4d826dc36f1c4c22e21a/src/tools/snapshot.ts) 有 `filePath`，可保存快照而不附带全文；默认 `verbose=false`。
- [`src/TextSnapshot.ts`](https://github.com/ChromeDevTools/chrome-devtools-mcp/blob/1d692d31ae370105afcf4d826dc36f1c4c22e21a/src/TextSnapshot.ts) 在非 verbose 下请求 interesting-only 树，过滤重复的 InlineTextBox，并用后端节点身份维护引用。

对 Aegis 的启发：每轮或每个动作重发正文有真实成本，应该独立评估来源/快照/原文在正式上下文中的生命周期。引用稳定性与证据新鲜度是不同责任，不能只保持旧引用而继续声称旧正文覆盖当前页面。本项目使用 DSH 正式历史；不据此另造历史库或修改已持久化事件。

## 3. Browser Use：定位、结构分块、语义提取并非一种工具

为避免版本混淆，分别核对 0.13.14 标签与当前 1.0 主线。

### 0.13.14

[`browser_use/tools/service.py`](https://github.com/browser-use/browser-use/blob/0.13.14/browser_use/tools/service.py) 提供两种不同操作：

- `search_page` 在页面上做文字/正则检索，支持上下文、范围和结果数；不额外调用提取模型。
- `extract` 接收提取问题、可选结构化 schema、`start_from_char` 等参数，先得到 Markdown，再调用 `page_extraction_llm` 进行语义提取。不是单纯“返回原文”。

[`dom/markdown_extractor.py`](https://github.com/browser-use/browser-use/blob/0.13.14/browser_use/dom/markdown_extractor.py) 按 Markdown 块分段，尽量在标题处切开，携带重叠上下文；`extract` 一次选取一块，报告 `next_start_char`。结构化路径提供 `is_partial`。当前步收到完整的语义提取结果；大结果保存到文件，长期记忆保留路径引用，并非保留了完整原文。

限制同样明显：100,000 字符是软分块目标，单块可以超限；Markdown 坐标不等于原 DOM 字节位置；语义提取增加一次模型调用，可能再次遗漏例外。不能把它的结果当作可核验原文，也不能推断有分页参数就能保证模型续读。

### 当前 1.0 主线

固定提交 `7fdd63c03fd342aab4fe44507c77c3221ffd43c6`。[`agent/loop.py`](https://github.com/browser-use/browser-use/blob/7fdd63c03fd342aab4fe44507c77c3221ffd43c6/browser_use/agent/loop.py) 采用 Pydantic AI 循环和持久 Python REPL；[`agent/prompt.py`](https://github.com/browser-use/browser-use/blob/7fdd63c03fd342aab4fe44507c77c3221ffd43c6/browser_use/agent/prompt.py) 引导模型在打印前过滤 AX 树，用页面代码提取，超大输出保存到文件后读取。不能再把 0.x 的 `extract` 直接描述为当前 1.0 主线接口。

对 Aegis 的启发：可借鉴明确委托、结构边界、下一页位置及大证据的引用管理。没有理由为此替换固定 DSH、加入 Python/Shell 或默认引入第二个提取模型。语义提取如需试验，应单列成本与原文忠实性，不能暗中纳入“确定性读取”。

## 4. OpenHands：读取成功也可能读的是旧页面

[Issue #6340](https://github.com/OpenHands/software-agent-sdk/issues/6340) 报告 `browser_get_content` 复用上次状态观察的 DOM 缓存；点击、页面脚本或后退后，读取结果可能仍是旧正文，甚至 URL 与正文不一致。

已合并的 [PR #6329](https://github.com/OpenHands/software-agent-sdk/pull/6329) 为内容读取单独构建当前页面的 DOM，不破坏交互工具的 selector map；保持已有分页和链接提取合同。新增真实浏览器回归覆盖点击、脚本更新、后退、切页和索引稳定性。PR 报告了刷新开销，但这些数字是该项目实验，不外推成本项目性能。

对 Aegis 的启发：每次读取要绑定真实来源、文档、内容版本和本轮授权；页面变化必须使旧读取失效或明确成为历史证据。不要让模型多调用一次“刷新”来掩盖工具层缓存错误。现有内容版本与授权复核属于必要基础，但仍需实际 Renderer/APC 验收。

## 5. 接近“还可继续却提前停止”的实验案例

Browser Use 组织下 `jev-ultrafast` 的 [PR #212](https://github.com/browser-use/jev-ultrafast/pull/212) 描述：模型成功滚动一次后选择 BLOCKED，当时仍能继续向下。提案补充滚动位置、可用方向、执行前后变化，并在部分情况下从动作空间移除 BLOCKED。

该 PR 本次查阅时仍为 Open；作者报告的 0/5 → 5/5 不代表维护者已确认的成熟方案，也不是 Aegis 的证据。审查还指出无进展滚动、恢复观察失败和中间动作等边界。

可借鉴的是让下一步决策接收到实际进展事实，而不是只看到“动作已完成”。不照搬强制继续或屏蔽结束：可滚动不等于当前任务需要滚动，更不适合共享长网页时的普通聊天。

## 对当前项目的最小实验建议

当前新章节工具的 30 题对照尚未显示必要补读改善，范围限于真实 Gemma、实际 Host/Client 和冻结静态 HTML/合成节点，非实时 APC。证据是 `.artifacts/reviews/assistant-section-reading-20261111/` 中基线 `baseline-2026-11-11T03-55-50.121Z`、`baseline-2026-11-11T04-03-16.886Z`、`baseline-2026-11-11T04-03-38.056Z` 与候选 `candidate-2026-11-11T04-49-12.728Z`、`candidate-2026-11-11T05-00-30.626Z`、`candidate-2026-11-11T05-00-49.798Z`。RFC 比较、WCAG 键盘、Python 长章节与活动手册仍未发起必要读取；WCAG 尺寸取得章节引用后仍仅凭预览作答。不能以 Native 能读到或工具次数增加作为 Agent 验收。

独立只读审查已复核外部版本、已合并/提案区别和建议授权边界；本段措辞按审查意见区分提取结果与原文、修正失败下载路径并补充本项目对照指针。未运行其他浏览器 Agent。

1. **先做评测中的证据干预。** 同题比较原始前缀与完整必要原文已交付的输入，区分“没决定读取”和“原文给够仍答错”。完整原文组仅是诊断对照，不统计为主动补读，也不进入生产语义兜底。
2. **单独比较更明确的工具结果。** 工具报告本次是搜索预览、标题枚举还是正文读取，以及实际交付的范围、已知终点和续读引用。特别检查搜索扫描结束是否被误解为正文已读完整。模型仍负责判断任务证据是否充分；工具不返回 answerReady。
3. **另开上下文生命周期对照。** 不按问题关键词选材料，比较机械去重/来源版本事实与重复共享正文的成本；保留历史可追踪性，并覆盖普通聊天、短页、长页简单题、已读章节跨轮复用和页面变化。不能把丢掉原文后的状态写成模型仍持有原文。

以上分别改变一个因素；不一并扩大初始正文、变更工具、增加反思轮次或安装新插件。只有真实收益与普通场景回归均有证据，才考虑默认接入。全文范围穷举与动态/iframe 支持继续单列，不能用这些项目的宣传描述扩张第一阶段承诺。

## 补充核验：Chrome 上下文提取不等于自动读全

用户补充了 [DEJAN 的 Chrome/Gemini 分析](https://dejan.ai/blog/chrome-context-gemini/)。文章后半的 LongFormContextResult 和后端 schema 明确来自询问 Gemini 的自述，并非正式协议或网络采样；不能据此证明后端始终执行“大纲→补读→滚动/展开/分页”。Google 的 [Auto Browse 官方说明](https://support.google.com/chrome/answer/16821166?hl=en-GB_ALL)可以确认另有多步浏览任务能力，但没有无遗漏承诺。

独立审查后，主代理直接核对本机固定源码的关键实现：

- APC ContentBuilder::Build 临时 force activatable display locks 再遍历布局；不是只读当前视口。屏外已加载内容和部分 find-in-page 可激活内容可以取得，不能将所有折叠都判定为需要点击。普通 hidden、未挂载的虚拟内容及下一页不因此齐全。公开[上游 APC 实现](https://chromium.googlesource.com/chromium/src/+/HEAD/third_party/blink/renderer/modules/content_extraction/ai_page_content_agent.cc)也可查阅，但与本机版本分开。
- DocumentChunker::Chunk 接收 DOM Node；InnerTextPassagesBuilder 直接传 Document，不是将 APC 树交给它。固定版本会按 max_passages 截断、按深度限制停止，并将最终每段 substr(0,1024)。它不是无损章节读取，也没有续读引用或覆盖证明，不直接替换本项目管线。
- Glic GetContextFromTab 接收 tab/options 并返回上下文；PerformActions 是另一接口。重新提取当前内容、决定需要更多证据、点击/滚动改变页面，分别有不同责任。公开接口不能证明 Gemini 服务端采用哪套固定决策策略。

因此保持当前边界：先验证用户共享主页面已加载可访问 HTML 的结构定位、分段交付、版本和出处，不顺手加入滚动/展开/跨页。动态交互是将来单列的能力，不能用它掩盖当前已加载原文尚未被模型主动读取的问题。本次源码核对不是 Gemini 实机测试；固定提交的 chunker/Glic 在线页面访问失败也没有当作已验证在线源码，结论以实际本机文件为依据。
