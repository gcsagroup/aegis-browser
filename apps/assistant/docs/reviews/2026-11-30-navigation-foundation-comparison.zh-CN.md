# 小红书切换B站：导航机制与成熟实现对照

状态：本次受控导航缺陷已闭环；第二版标准 Native 构建及 85 项实际回归通过，三组真实 Aegis／Flash low 多轮已完成，范围与未覆盖项见下表。原四个受控缺陷转绿，终态边界没有放宽。第一版失败已保留并否决。不能据此宣布整个助手或原网站全部变体通过。模型配置已先独立收口并提交 `3ff34515`；未操作用户预览。

结论：原会话证明模型实际调用了工具，失败发生在派发之后。新受控对照进一步证明：旧页无手势、同物理文档、同完整 URL 的脚本更新会使助手提前结束另一条在途导航；同二进制直接 Controller 对照能够完成 B。原事故未留下该逐事件日志，因此不能把这个已复现缺陷说成原站事故的唯一原因。成功与未知仍需区分，不以放宽权限或增加重试掩盖错误。

## 真实侧栏多轮：最终结果

三组均为独立临时 Profile 内的真实 Aegis Native 侧栏、官方 Host/Client、公开网站；每组同一 SID 连续发送自然短句，不加 URL、工具名或步骤教学。控制器只在已结束轮次之间模拟用户 Input，不在模型任务内导航／填写救题。使用固定 snapshot125＋最终 Native 构建；完整身份检查运行前后通过，三次 Native 正常退出，未改用户 Profile／系统网络。

| 场景顺序 | 正式受理且 completed／发送尝试 | 实际结果与限制 |
|---|---:|---|
| 小红书 → B站 → GitHub | 2／3 | 首问实际打开探索页；随后小红书跳风险页，新文档导致 B站消息在受理前明确拒收，草稿保留；后续 GitHub 正常打开。同 SID 未崩溃，B站这次不能算成功 |
| B站 → GitHub → 小红书 | 3／3 | 三次均当前标签、共享保持、真实目标 HTML 已见证；B站和 GitHub 的真实滚动均生效，滚动后继续换站成功。公开搜索框草稿前置未满足，不计覆盖 |
| GitHub → 小红书 → B站 → 再发同一句 B站需求 | 4／4 | GitHub 滚动后继续换站成功，小红书后真正切到 B站；再次收到原话时，模型识别已在 B站，零新工具调用，没有重复打开。真实关闭小红书登录框仍因风险页未覆盖 |

共 10 次发送尝试、9 次正式受理并 completed；九次 UI 正文与正式消息完全一致。8 次 `browser_navigate` 回执均 committed/shown，前台实际为同一 `tab-1`、共享正确；另一次重复请求由模型自主判断不再导航，截图中的推荐内容与其回答一致。额外一次 Firecrawl README 读取是模型自行选择，未强制工具顺序。

业务 25 次真实上游调用均 HTTP200，透明观察器逐次验证 `deepseek-flash`／thinking enabled／low，直接转发原请求字节，不修补请求体。流级记录为 15 次 response-ended、10 次 aborted；HTTP200 不证明整个流完成，流级中止原因未逐项认定，本次只以九个正式 completed 轮次及完整正文校验判业务。已受理轮次观测用时约 3.4–14.9 秒（包含页面／界面取证，不能当纯模型推理时延）。Root 目视核过 B站、GitHub 与 Aegis 最终截图；这些 headless／控制器输入证据不冒充真人窗口验收。

第一组的 B站拒收单独保留：约 187ms 内即显示“标签页已切换，请在当前页面重新发送。”，running=false、同原文草稿仍在、发送按钮恢复；该原话没有正式 user/message／turn／tool。原控制器却继续等 180 秒再按 inputs=1 断言，属于测试分类缺口，不是模型静默 180 秒，也不是 Native unknown。之后追加的独立重复原话行没有覆盖或隐藏首组失败；第三组原 B站请求直接成功，故该重复行验证的是当前状态识别，不冒充“明确拒收后重发成功”。站点风险页的诱因可能涉及站点与本测试环境，未独立证明。

全部原控制器非零退出保留：首组含确定拒收及未覆盖；另两组因真实用户动作 NOT_COVERED 而置非零，不能写成三个完整脚本 PASS。未覆盖真实登录框关闭与公开站点草稿；其对应真实点击／15 字符零提交机制已在 Native 受控测试通过，但不能互相替代。

证据聚合为 `.artifacts/navigation-closure-20261130/real-sites-summary-v1.json`；原件分别在 visualization 的 `native-real-site-switch-root-v4/sites-{xbg,bgx}-low-02/` 与 `native-real-site-switch-root-v5/sites-gxb-low-03/`，含 report、正式日志、被动网络信息和实际页面截图；Aegis 侧栏截图位于 `.artifacts/settings-repair-20261126/runs/` 对应 tag。业务前的测试校验误判、脱敏修正及失败原件均保留，未计为产品缺陷或业务通过。

## 新增：固定 Native 受控对照

已运行标准 Native build `assistant-dev-20261130T045527762Z` 的六叶，测试 EXE 运行前后哈希不变；该构建仅加测试，产品代码均保持原件。使用同一源码／二进制、跨端口 origin、真实鼠标和键盘输入、预注册 fetch 后释放服务端响应；不运行模型，不在 B 挂起时注入 JS。

| 场景 | 实际触发 | 修复前结果 |
|---|---|---|
| 结束旧 RID、关遮罩、新 RID 打开 B，无源脚本更新 | 真实 pending B、同当前标签、无 CU 授权 | committed / shown，实际 B 正文正确 |
| 同样步骤，加旧页同 URL 脚本更新 | renderer=1、gesture=0、history=0、同 WeakDocumentPtr | B 未提交，net error -3；Native unknown / unknown |
| 关闭后先真实滚动，再新请求打开 B | 可信 wheel、scrollY>0；后续同上源脚本前件 | 同一失败 |
| 关闭后输入草稿、不提交，再打开 B | 15 次可信输入、实际值正确、submit=0；后续同上 | 同一失败 |
| 关闭后点击页内锚点，再打开 B | 可信点击、#guide、实际视口移动；从当前完整 URL fresh bind | 同一失败 |
| 同二进制纯 Controller 对照，不经过 Broker | 同 transition/user gesture；同样源脚本前件 | B committed=1、net error=0 |

所有变体在 B 开始前用无用户手势的观察等待激活自然失效；没有清空激活或硬 sleep。原脚本通过 release 前已实际挂起的 fetch 回调执行。四个失败均有相同顺序：B start → 释放 mutation（B 真实 pending）→ 旧源 script start → 同物理源 script commit → B aborted → Native unknown。它们均满足触发前件，不是 NOT_COVERED。观察者记录的先后不冒充 Chrome 内部所有回调的全序。

证据：`.artifacts/navigation-closure-20261130/cases-baseline-v1/{summary.json,native.log,full-log-analysis.json}`。初版 `run.json` 保守读取了 launcher 截断的 output_snippet，把四叶标为待定；完整原日志留有全部安全事件，另行分析为四个产品重现，不覆盖或修改原测试结果。

实际源码解释：`NavigationStarted` 对新 source 事件使用 owned B 的导航 ID 作退休判断；现有 `CanRetainOwnedSourceScript` 仅允许 RPC 已结束的 settled 状态，不能保留 fresh RID 的在途 B。`EndNavigation` 同步封存 lease／移除观察者，再排队取消该精确未提交 load，故及时返回 unknown 并随后 aborted。这里的 Stop 是 `PostNonNestableTask`，不能写成在 DidStart 内同步 Stop。

另一个必须同时保留的合同：B pending 时公开 `TabDocument` 正确拒绝旧页读取；Chromium 对此类 replaceState 会保留原 pending entry。修复不得为了续导航 stamp 而放宽公开读取。

## 当前修复与验证边界

第二版 `assistant-dev-20261130T053329712Z` 实跑 12/12 SUCCESS：原六叶（包括纯 Chromium 对照）及新六叶全部触发前置，完整日志 12/12 精确匹配，运行前后测试 EXE 哈希一致。滚动、15 字符草稿／零提交、锚点的真实用户动作均已见证。same RID A→B 和两次同 URL 脚本提交仍提交／显示真实 B；结束、撤权、隐藏、完整 URL 改变四个负例仍不提交／不显示 B，fresh catalog 也不能复活旧 RID，零额外目标导航。证据：`.artifacts/navigation-closure-20261130/cases-fixed-v2/`。这是 Native 浏览器机制验证，无真实模型调用，不冒充原网站完整验收。

既有 Native 回归实际 73/73 SUCCESS，XML 73 项、0 failure/error/skipped，执行退出 0，测试 EXE 未变。原包装脚本预期 72，故其统计门报错，原异常保留；未改为“整个旧包装流程通过”。严格集合对账证明旧 67 项零缺失，新增恰为已存在的五个 SPA 边界与 `5bd8240a` 已提交的默认锚点测试，无未知新增。证据：`.artifacts/core-repair-20261129/nav-closure-regressions-v2/` 与 `.artifacts/navigation-closure-20261130/native-regressions-v2-coverage-reconciliation.json`。独立审查者实际核过名称与原件，不为计数重复跑 208 秒，也不放宽业务断言。

用户于本轮允许切回 Ollama，并要求 DS Flash 与 hy4 双向模型切换取证。实时 `/v1/models` 200／25 个模型，两目标 ID 均存在；`/api/show` 均 200，DS 支持 low，hy4 为布尔思考。真实生成各一次均 429／无输出；另一次明确错误内容为当前账号 session usage limit，环境 Process/User Key 相同。因此目录可取不等于恢复生成：正向跨模型实测暂为 NOT_EXECUTABLE，不伪称切换通过。`.artifacts/navigation-closure-20261130/ollama-{catalog-check-v1.result,availability-v1.result,error-detail-v1}.json` 保留原始诊断，正文不记录 Key／账号信息。其余真实换站继续用已授权官方 Flash，不因此停工。

模型切换待测内容已固定：DS Flash→hy4 及反向，在两轮间切换、运行中通过真实模型选择器尝试切换；核当前请求的实际 provider/model、下一轮选择、同 SID、共享集合、输出顺序与错误后的恢复。若当前 UI 禁止运行中选择，记录“未施加切换”，不直接调用 Host 或强改 DOM 来冒充用户操作。Hy4 不伪设 low；只有 `/api/show` 明确支持的 DS low 才按 low 记账。目录与布尔思考控制语义参照 [Ollama 官方 OpenAI 兼容文档](https://docs.ollama.com/api/openai-compatibility)。额度恢复后再做正向实测，不以其他模型或受控提供方替代这两款的真实通过。

用户随后明确“那先别管 ollama”：本阶段不再探测、重试或实现其切换测试；上述内容仅保留为以后恢复时的计划，不列为本阶段承诺完成项。当前继续官方 Flash 的真实换站与已确认导航缺陷收口。

随后用户仅要求顺便查不可用原因。14:16（北京时间）按[官方余额接口](https://docs.ollama.com/api/balance)做只读查询，HTTP200，当前 Key 对应账号的 session 剩余 **0%**，`resets_at=2026-11-30T07:00:00Z`，即今天 **15:00 北京时间**；weekly 仍剩 **79.49%**，下次重置为 12 月 7 日 08:00；purchased balance 为 0。确认受限的是当前 5 小时会话窗口，不是周额度耗尽；不靠猜测“再过五小时”计算。原件 `.artifacts/navigation-closure-20261130/ollama-balance-check-v1.json`。这次余额查询不代表恢复模型切换测试，也未更改套餐／付费设置。

第一版 `assistant-dev-20261130T052240336Z` 实际运行 12 叶：6 通过；sameURL、锚点、同 RID 连续导航、两次脚本更新四叶触发真实源提交后仍取消 B；滚动与草稿两叶卡在可信输入前置，不计为产品红。`.artifacts/navigation-closure-20261130/cases-fixed-v1/` 保留全部失败，`v1-rejected-source/` 保留对应源码，断言没有放宽。

遗漏的完整调用链：B 自己的跨文档 DidStart → `InvalidateTab` 轮转源读 stamp → Navigate 返回后只做已有 owner(false)／精确 handle 配对 → 第一版新 helper 用完整 owner(true) 比较旧 stamp，天然不能保留 B。第二版在原配对检查之后，只针对 plain/current、同源物理文档与 URL、原 handle 对应当前 pending entry、非 CU 的在途导航衔接这次 own-start stamp；随后脚本检查仍要求完整 owner，不普遍忽略 stamp，也不授予旧页读取权。

测试前置另行修正：关闭遮罩后等待 Chromium 实际 frame 同步；点击草稿框后等待真实焦点，再发原 15 个字符；滚轮先确认真实滚动再结束手势。保留原值、trusted、零提交、源物理文档及 20 秒期限断言，不用 JS 填值或代滚动。

原 settled／CU 保留逻辑不改。新增严格的 plain-current 在途分支：完整 owner、原 handle／navigation ID／pending entry、期限、当前物理源文档、同完整 URL、无用户手势及无 CU／物理输入执行者。源 WeakDocumentPtr 与 URL 逐次操作捕获，覆盖同 RID 完成 A 后再开 B；不从失败回执或脚本任意刷新。

真实同文档提交通过私有瞬时事件，只在失效回调前给核准 lease 转移本次 source stamp；不进入 read_route，旧读权限和在途读取照常失效。停止、撤权、选择与 surface 失效等终态门保持。没有域名／关键词／模型特判、额外重试或新模型循环。

原六叶、新边界正反例与现有导航回归已完成，真实 Flash low 多轮按首节有限结果收口。真实关闭登录、公开草稿输入、前进后退和切换标签不能列为本次真站全覆盖；本地遮罩不能冒称真实小红书登录弹层。下面保留修复前的原件核对与成熟实现对照。

## 用户原会话事实

原件为用户导出 `C:/Users/admin/Downloads/Aegis-session-fc12e852-bd71-45ac-b8ba-ee1a0db21de7.md`，及预览 Profile 中对应 `session.v4.jsonl`。只读核对了正式事件与 snapshot120 投影代码。

用户随后补充：实际顺序是助手打开小红书，用户**手动关闭自动弹出的登录框**，再发“改成打开bilibili”。没有要求助手关闭登录框，也不能把此动作擅自等同为用户导航到别处。该人机交替顺序是后续复现的主场景。

| 事件 | 已确认的事实 |
|---|---|
| “帮我打开小红书”，34→35 | 490ms；current tab-1、dispatched、committed、shown，实际落地 `/explore` |
| “改成打开bilibili”，51→52 | 57ms；同 tab-1、dispatched，navigation/presentation 均 unknown |
| 同轮59→60 | 13ms 返回 UNKNOWN_TOOL；不是再次 Native 导航，也不是B站HTTP错误 |
| 追问原因后75→76 | 再次真正 Native 导航，51ms，仍 unknown/unknown |

没有 CU 批准、observe 或控件操作前件。两次快返回不是本次新设的8秒截止耗尽。日志没有B站HTTP状态、网络错误或 Native 最初取消原因，不能断言网站拒绝、网站没问题、加载慢、代理问题或通道断开。

那行“打开 www.bilibili.com 网页结果未确认”来自已经收到的正式工具回执，经 `execution-records.ts` 和 `transcript.ts` 投影；第一轮B站回执比最终正文开始早5.782秒。它不是界面在正文前猜测失败。导出文件把提示附在正文之后，不能用导出顺序推断现场绘制顺序。

Node 收到 unknown 后主动结束当轮独立导航权限，工具目录随后不可用，解释了下一次 UNKNOWN_TOOL。下一用户请求重新捕获时又 ready，但仍是原小红书文档。这些是后果，不是最初 unknown 的原因。

已核新请求边界：`NativeClient.bindPrompt` 只对同一个 requestId 幂等复用；新 requestId 创建新的 `NativeBrowserNavigation` 并等待新的 `context/navigation-bind`。Native 也按 requestId 新建随机 token，并核当前 active tab/sourceStamp/selection/surface。原会话三轮确实是不同 requestId，故不能将本次故障直接解释为“沿用上轮小红书的旧导航权限”。仍需核新请求自己的在途事件。

DeepSeek 对“未确认”的理解有依据；将其解释为“主机未回传结果”“不是B站问题”或“页面加载慢超时”超出了证据范围。实际有及时且合法的回执，缺的是终止原因和完成事实。

## 正确的职责边界

```mermaid
flowchart LR
  M[模型：选择目标和工具] --> H[DSH Host：执行与持久事件]
  H --> N[浏览器导航：真实导航身份与结束原因]
  N --> T[标签状态：实际URL、文档、前台]
  T --> R[共享读取：针对当前文档另行授权]
  N --> H
  H --> U[界面：展示正式事实]
```

| 谁负责 | 接收什么 | 做什么、输出什么 |
|---|---|---|
| 模型 | 用户需求与真实工具结果 | 决定目标与下一步；不能用口头解释代替浏览器事实 |
| 导航执行层 | 确切目标、标签身份、有效请求 | 派发一次；按导航身份等待提交或实际取消/错误，分别输出结果 |
| 会话及共享层 | 实际标签/文档变化与用户选择 | 维持会话归属、撤销旧文档读取权；不能从读取权失效推断导航失败 |
| DSH 与界面 | 持久化工具回执和轮次事件 | 保持停止/终态归属，展示当前活动；不从 completed 推断业务成功 |

这是审查标准，不代表当前所有边界都已符合，也不授权现在重写整套架构。

## 成熟代码实际怎么做

本项目固定 `dsh-experimental-browser-use-playwright-mcp@0.2.2-rc.1`、`playwright-core@1.63.0-alpha-2026-08-31`。已读取本机实际安装包与 Chromium 源码，并与下面官方当前实现对照；当前上游不冒充本项目固定版本。

| 关切 | 官方实现与本地核对 | 本项目差距或应保留的约束 |
|---|---|---|
| 发出请求前开始收集导航事件 | Playwright `gotoImpl` 在调用执行层前装监听，并按返回的新文档身份筛事件；本机 coreBundle 同样如此。[源码](https://github.com/microsoft/playwright/blob/main/packages/playwright-core/src/server/frames.ts) | Native 在 Navigate 返回后装精确 observer，并用同步 candidate ID 配对；这个时序设计需覆盖回调交错，不能简单认定“缺一个延时” |
| 区分提交与继续加载 | 提交新文档后才有正文加载阶段；现代网页还会异步更新。[官方导航说明](https://playwright.dev/docs/navigations#navigation-events) | 当前 committed/shown 只证明导航和前台状态，不等于正文已读完；不应为了开页而要求整页完全静止 |
| 保留具体错误 | Playwright Chromium `_navigate` 转交 CDP errorText；Frame 保留导航中断、替代文档与关闭原因。[执行源码](https://github.com/microsoft/playwright/blob/main/packages/playwright-core/src/server/chromium/crPage.ts) | Native `NavigationObserver` 只向后交 committed/error-page/url；多种 EndNavigation 路径没有私有原因。这个诊断信息缺口已确认，但不是本次具体根因的证明 |
| 导航错误信息从哪来 | Chromium NavigationHandle 提供 `GetNetErrorCode`、导航ID、提交/同文档状态及部分取消线索；本机头文件具备相应接口。[官方接口](https://github.com/chromium/chromium/blob/main/content/public/browser/navigation_handle.h) | 应使用实际事件和拥有者变化原因定位，不让模型猜测；不能把未提交自动解释为网络超时 |
| Agent 如何使用导航 | Playwright MCP 委托 Tab 导航，再提供新快照；Tab 区分弹窗与下载。[工具](https://github.com/microsoft/playwright/blob/main/packages/playwright-core/src/tools/backend/navigate.ts)、[Tab](https://github.com/microsoft/playwright/blob/main/packages/playwright-core/src/tools/backend/tab.ts) | 可借鉴生命周期与结果采集；Aegis 当前共享、会话归属、撤权约束不同，不能宣称直接替换 Provider 就自然保留全部产品语义 |
| DSH 自己负责多少 | 固定本机包与[官方 Provider](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/experimental/browser-use-playwright-mcp/src/index.ts)均启动/连接 Playwright MCP；[文档](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/experimental/browser-use-playwright-mcp/README.md)明确启动、会话与清理职责 | DSH 负责循环/工具承载，不替当前自有 Native 导航机制背书；继续复用 DSH，不额外造模型循环 |

## 不改产品的实际对照

使用本机固定 Playwright 及独立 headless Google Chrome，每轮新建无登录 context，顺序导航同样两个网站，等待 DOMContentLoaded，单次20秒上限。未连接 Aegis 的已有窗口，无模型调用，无自动重试，无站点脚本补救。

| 轮次 | 小红书 | 随后B站 |
|---|---|---|
| 1 | 1650ms，302→`/explore` 200，文档提交及 DOMContentLoaded | 1723ms，200，实际URL为B站，文档提交及 DOMContentLoaded |
| 2 | 2119ms，同上 | 918ms，200，同上 |

两轮在B站调用进行期间均还记录到一次旧小红书页面的 framenavigated，URL仍为 `/explore`。这证明成熟执行层能在这两个样本中处理这种交错；仅凭此事件和URL不能断言它的具体同文档类别，或断言它就是用户原次失败原因。

证据：`.artifacts/navigation-foundation-20261130/playwright-navigation-control.mjs`、`playwright-navigation-control.json`。这是上游/网络基线，不是相同二进制、Profile和协议的严格对照，更不是 Aegis 通过；仅支持“该时刻该独立环境下两个站均可正常访问”。

随后增加真实登录弹窗的前提检查：新建独立 Chrome 页面并停留2秒后，本站跳至网络风险页面，正文为空、未取得可关闭的登录框；该样本**没有覆盖用户的关闭弹窗操作**。证据为同目录 `inspect-xhs-login.mjs`、`xhs-login-observation.json`。不尝试绕过站点限制，不把之前快速离站的基线冒充该变体通过。

另做本地上游夹具前提检查：独立 Chrome 关闭自有遮罩后，普通跨端口导航成功。但在目标请求已挂起后向旧页面注入 replaceState，Playwright evaluate 一直等待；改用同 target CDP Runtime.evaluate 也达到3秒控制器上限。这两版是**注入前提失败，非产品红例**；第一版只终止了经命令行/父PID/可执行路径核对的自有测试 Node，原日志和 `failure.json` 保留；第二版由 finally 释放响应并关闭自有浏览器。不能用此夹具宣布 Aegis 有/没有旧源脚本竞争，不能默认 Native ExecJs 在该阶段一定可执行。证据为 `playwright-inflight-source-control.*`。后续 Native 用例须先证明实际触发到所需事件。

## 历史：修复前的定位与修改门槛

下一步最小场景应是：无CU前件、当前标签已在动态页面，导航到另一个站；在新导航等待期间注入旧文档的同URL脚本更新。对照无脚本更新、真实外来导航、用户停止和撤权，记录精确 Native 分支及真实网络/文档事件。

| 必须分开的顺序 | 应有行为 |
|---|---|
| 旧轮结束→用户关登录框→发新请求 | 新请求从当前真实标签绑定，正常导航；不继承旧轮失效状态 |
| 用户自行滚动/点文章/前进后退后，再发新请求 | 使用发问时实际标签与新文档身份；不要求回到助手最早打开的位置 |
| 已发新导航→旧文档异步脚本通知 | 按实际导航及文档身份辨别，不从任何通知直接推断用户接管或目标成功 |
| 助手在途→用户主动切页/导航或停止 | 用户操作优先，旧任务安全结束；下一次新请求仍可独立开始 |

这些是产品要求与待验顺序，不是宣称已完成 Native 回归。

当时重点核查 `NavigationStarted` 对在途其他主框架通知的退役，与“撤销旧页面读取”是否混在了“取消本次导航”中；在该原件对照阶段它仍只是候选，尚无 Native 最小红例。当轮之后的真实红例、第一版否决、第二版转绿与验收范围均见本文前部，不能把当时的候选当作原网站事故的唯一根因。

当前不扩大改动：不加 sleep、通用重试、域名特判，不吞 unknown，不继续复用已失效授权，也不切换整套 Provider。若最小红例和精确原因闭合，再审一项对应机制修复；否则保留故障并补有界诊断，不能靠改提示掩盖。
