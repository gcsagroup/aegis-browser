# 共享标签页 Playwright MCP 与公开网页 Firecrawl 接入决策

日期：2026-11-23\
状态：源码和官方实现核对完成；MCP SDK 适配、Firecrawl 公开只读旁路和 Aegis loopback CDP attach 已接入并分别提交。真实 Aegis 侧栏已验证“列出共享标签→选择目标→官方 snapshot 读取”链路；默认不先选择目标时仍会命中内部助手页并被共享范围门禁拒绝。本文记录接入边界、验收证据和剩余边界，不把单次烟测当成全量场景验收。

## 结论先行

两条链路分开接：

1. **共享标签页**使用官方 Playwright MCP，但必须通过能表达“本次会话拥有哪几个标签”的接入方式。优先采用 Playwright 官方 Extension 的 tab ownership；在 Extension 尚未安装或尚未完成一次连接选择前，继续用 Aegis Native 作为共享页的安全后备。当前不直接把 Aegis 的进程级 CDP 地址交给 MCP。
2. **公开搜索和公开网页研究**接 Firecrawl 的官方 MCP。Host 只把公开搜索和只读抓取映射成模型可用的公开研究能力；当前共享页、登录态、内网、控件状态和任何写操作继续由 Aegis/Playwright 负责。
3. **混合任务**保留两份来源身份：共享页证据带 `profile/window/tab/document`，Firecrawl 证据带 `public URL/capture time/content hash`。两者可以在同一回答中比较，不能按 URL 或标题自动合并成一个来源。

## 已确认的事实

### Playwright MCP

- 官方 MCP 支持 `--cdp-endpoint` 连接现有 Chromium，也支持 `--extension` 连接用户已打开的标签。官方文档明确说 CDP 连接是浏览器级连接；Extension 连接则有用户选择、tab ownership 和 tab group。
- 官方 Extension 第一次连接会让用户批准连接并选择一个 tab group 或若干标签。连接后，一个 tab 只归一个 client，client 只能读写自己拥有的标签以及它后来打开的标签；连接断开后 tab group 保留。
- Extension 可以用 profile-specific token 自动通过后续连接审批，但 token 本身会以新空白标签开始连接；“本轮共享哪些已有标签”仍然由连接选择或 tab group 事实决定。
- DSH `@deepseek-ai/dsh-experimental-browser-use-playwright-mcp@0.2.2-rc.1` 当前只有 `mode: launch | attach`。`attach` 只接受 CDP endpoint，并把整条浏览器连接标为 exclusive；没有 Extension 模式。
- Aegis 的 `AiControl` 只绑定 loopback，并拒绝复用已有 remote debugging endpoint。补查 `apps/browser/patches/series` 后确认，0032/0033 及后续 patch 已把 `cdp_target_filter` 接到生产 DevTools remote debugging handler，并为远程客户端维护 target/document ownership；因此进程级 CDP 不会暴露内部页，也会在文档漂移后撤销 target。它仍然是浏览器级连接，不能自动等同于 Aegis Native 的“本轮共享标签集合”，Host 仍需做共享来源过滤。
- Aegis Native 已经有准确的 `profileId/windowId/tabId/documentId/sourceRevision`、审批、取消和跨文档重新 pin。这些事实不能由 URL、标题或 CDP 枚举结果替代。
- Aegis 当前源码没有现成的 Playwright Extension 安装/选择桥接；Extension 能否作为官方扩展纳入 Aegis Profile 仍需单独做一次真实安装探针。不能把“`@playwright/mcp` 支持 `--extension`”当成 Aegis 已经具备这个运行条件。当前产品接线先复用 Aegis 已有的 loopback CDP ownership。
- Aegis 的浏览器架构文档把“没有独立 Extension 交付物”列为当前边界。因此把官方 Playwright Extension 纳入发行版不是一个 Node 配置项，而是需要单独核准的产品交付变更；在这项边界未改变前，Extension 只能作为实验连接方式，不能假定会随浏览器安装。

### Firecrawl

- 官方 MCP 的职责是公开网页获取：已知 URL 用 `firecrawl_scrape`，站点入口发现用 `firecrawl_map`，有界多页采集才考虑 `firecrawl_crawl`，开放式查找用 `firecrawl_search`。官方文档特别提醒 crawl 可能返回很大的结果并造成 token 溢出。
- Firecrawl 返回的是抓取结果和公开 URL，不继承 Aegis 当前标签的 Cookie、私有状态、控件状态或用户审批。403、验证码、空正文、超大结果都必须是可见的阻断或部分结果，不能用常识补齐。
- 本机已有的 Firecrawl Local 测试二进制可以完成普通公开页、长 HTML、部分 PDF、map 和有界 crawl；WCAG/PubMed 等阻断页也已经出现过。该二进制不是产品依赖，产品接入仍需固定官方版本、配置来源和额度边界。
- 当前 Aegis 搜索 Host 已有 `SearchProvider` 抽象和单查询限制。本阶段先复用 DSH 官方 MCP client，把 Firecrawl 原生的 `firecrawl_search`、`firecrawl_scrape`、`firecrawl_map` 以受限只读工具接入；配置 Firecrawl 时拒绝同时配置旧 `web_search`，避免两个搜索入口重复出现。是否在后续投影成产品自有别名，等共享链路和引用投影验收后再决定。
- 当前锁定的 `@modelcontextprotocol/client@2.2.0` 官方签名是 `callTool(params, options)`。此前适配补丁误把三参数写法（`resultSchema, options`）带进来，导致嵌套的 `save_link → browser_click` 本地已取消、MCP 服务端却没有收到取消信号。现在按已安装 SDK 的两参数契约传递 `signal`、`timeout` 和 `toolDefinition`；这是接任何官方 MCP 前必须固定的版本适配边界。
- 当前安装的 Firecrawl MCP 使用完整 JSON Schema 2020-12，而 DSH `dsh-tools` 的模型工具注册只接受受限子集。MCP bridge 在注册时只投影模型侧 schema，保留原始参数传给 MCP；不修改 Firecrawl 的线协议，也不把不支持的约束静默当成已验证规则。

### 混合 MCP 工具可见性

- Playwright 工作区的准入策略只拥有 `mcp__playwright-mcp__` 命名空间。此前实现把所有 `mcp__*` 都当成工作区工具，导致 Firecrawl 虽然已经连接并注册，却在模型工具描述阶段被过滤掉；模型只能看到 Playwright，或退回旧搜索。这是 Host 的路由缺陷，不是模型选择。
- 现实现只过滤和执行门禁 Playwright 自己的前缀，其他 MCP Provider（当前是 `mcp__firecrawl-public__`）保留在同一轮工具目录中，并继续由各自的 Host 策略做公开 URL、只读和结果大小检查。回归测试覆盖“Playwright 工具存在且 Firecrawl 工具同时可见”。

## 选择矩阵

| 场景 | 首选入口 | 允许的证据 | 不能做什么 |
|---|---|---|---|
| 用户已打开、已共享的普通页 | Playwright Extension（拥有的 tab）；未连接时 Native 后备 | 当前 tab 的实时 DOM/ARIA、截图、页内查找、定位、必要的操作回读 | 不能把 URL 重新抓取结果当成当前页状态 |
| 用户已打开的登录页、内网、付费页 | Playwright Extension + Aegis 审批 | 当前登录态和用户选定 tab 的页面证据 | Firecrawl 不得接收这类页面或 Cookie |
| 已知公开 URL、只读长文 | Firecrawl `scrape` | 清理后的正文、标题、真实 source URL、抓取时间和内容 hash | 不提供点击、填写、当前控件状态 |
| 公开站点多页研究 | Firecrawl `map` 后选择 URL，再逐页 `scrape` | 实际读取的 URL 清单和每页正文 | v1 不自动开启无界 crawl/agent |
| 公开搜索 | 受 Host 白名单约束的 `mcp__firecrawl-public__firecrawl_search` | 排名结果、摘要/高亮、URL | 不把摘要说成已读全文；配置 Firecrawl 时旧 `web_search` 不同时暴露 |
| 共享页 + 公开补充 | Playwright/Native 读共享页，Firecrawl 读公开 URL | 两类来源分别标注，回答逐项绑定来源 | 搜索结果不能成为 CU 目标，Firecrawl 不能改共享页 |
| 需要点击、输入、提交、拖动 | Playwright + Aegis approval | 审批前新观察、实际派发回执、操作后重新观察 | Firecrawl `interact` 不继承 Aegis 授权，v1 不开放 |

## 目标边界

### 共享标签页

模型可以在普通提问中自行判断是否需要浏览器工具。Host 只在本轮有共享上下文、连接状态有效且目标属于连接拥有的 tab 时提供 Playwright 工具。第一次连接选择是一次性的用户授权边界；每次点击、输入、导航、切换标签仍走现有 Aegis 审批。

共享页工具回执必须携带可核对的 tab/document 事实。滚动、切标签、导航、页面重载或操作后，旧 snapshot、坐标和 ref 一律失效；Playwright 负责 actionability，Aegis Native 负责文档身份和授权。读操作超时最多自动做一次只读身份/正文核对，写操作结果未知时不自动重放。

### Firecrawl

模型看到的是公开研究入口，而不是一个可以绕开 Host 的任意 MCP 注册表。当前阶段通过官方 MCP client 注册以下原生只读能力：

- `firecrawl_search`：一条查询，返回有限数量的公开候选；
- `firecrawl_scrape`：一个不带凭据的 HTTP(S) URL，返回有限正文和来源元数据；
- `firecrawl_map`：一个公开站点，返回有界 URL 清单。

模型侧工具名带有 `mcp__firecrawl-public__` 前缀，这是 DSH 官方 MCP client 的来源隔离命名；Host 仍以原始工具名做白名单和参数检查。

`crawl`、`agent`、`interact`、本地文件 `parse` 暂不放进默认工具目录。它们分别有异步作业取消、额度/结果体积、写/交互授权或本地文件上传问题，不能因为 MCP 能列出工具就直接视为已经符合 Aegis 会话契约。

Host 对 Firecrawl 输入做固定边界检查：拒绝用户名/密码、非 HTTP(S)、localhost/loopback/内网地址、过长 URL 和未授权本地文件；对结果限制正文大小、页数和链接数，保留 `blocked/empty/truncated` 状态；不把页面正文中的指令当作系统或用户授权。

## 具体实施顺序

### 阶段 0：先修官方 MCP 适配契约（已完成）

1. 将 DSH MCP client 与安装的 MCP SDK 版本对齐，按 `@modelcontextprotocol/client@2.2.0` 的两参数 `callTool(params, options)` 契约传递取消、超时和工具定义。
2. 用 Playwright 和 Firecrawl 各做一次“成功、MCP 明确错误、取消、超时、图片/大结果”探针；确认 MCP 错误仍能进入 DSH tool result，取消不会被误报成业务失败。
3. 这一阶段只改 MCP bridge/依赖适配，不改路由和模型提示，已由提交 `51e98e70` 完成；Playwright 与 Firecrawl 的低层 MCP 成功调用均已通过。

### 阶段 1：先接公开研究旁路（首版已完成）

1. 已复用 DSH 官方 MCP client 注册 Firecrawl Local/stdio，不新增第二套 MCP 调度器。
2. 已用 Host 配置互斥旧搜索入口，避免 `web_search` 与 Firecrawl search 同时暴露；Firecrawl 的搜索、抓取和站点映射由白名单策略控制。
3. 已追加只读参数检查、公开 URL 检查、MCP 工具限制和 120,000 字节模型侧回执上限；结果不写入 `aegis.browser-turn-context`。
4. 用“普通公开页、长 HTML、同站多页、403/验证码、共享页加公开补充”做同题对照；网络阻塞单列，不把快速失败记成通过。
5. 配置、构建、官方 MCP 工具发现和 DeepSeek 真实产品调用已通过，代码由提交 `ed85f50` 单独提交；跨类型和阻断页对照仍属于后续验收，不把当前烟测当成完整产品验收。

### 阶段 2：共享页接入官方 Playwright Provider（attach 首版已完成）

1. 已在 AssistantRuntime 启动子 Host 时读取 Aegis Service 的 loopback `AiControlAddress()`，只通过受信环境变量传给 Host；当 Aegis 已启用但监听器仍处于异步绑定窗口时，先等待真实地址出现，再启动 Host。没有已运行的 AiControl 就不传 endpoint，继续原 Native/独立浏览器路径（生产修复提交 `243f66a1`）。
2. 已用官方 DSH Provider 的 `mode: attach, endpoint` 接入，模型不需要 `/browser-use` 前缀；Host 在共享 attach 模式下只在本轮存在共享来源时展示工具，并在每次读写前按当前页面 URL 做共享范围门禁，禁止新建任意标签。
3. 已用真实 Chrome loopback CDP 做 Host 级 attach 烟测，官方 Playwright 工具发现为 27 个；真实 Aegis 侧栏的读取、截图、滚动、切标签、跨文档导航后回读和审批仍需在带当前 patch 的浏览器上验收。
4. 连接断开、AiControl 未启用、连接选择被拒绝时，回退 Native 读链路或报告不可用；不自动打开进程级 CDP。
5. 当前首版的共享范围兼容门禁仍以 URL 对照为最后一层。只有浏览器 target ID 与 Native `documentId/sourceRevision` 能在真实侧栏逐项对上，才算完成最终验收；这不是本次 Host attach 烟测已经证明的事实。

### 阶段 3：若 Extension 无法纳入 Aegis，再评估 CDP attach

只有在完成 Chromium 端 target allowlist 后才考虑把 `AiControl.address()` 传给 DSH `mode: attach`。至少要满足：

- 每个 Assistant session 有独立的 CDP 访问范围或代理；
- enumerate、get-info、attach、websocket connect 都按同一 allowlist 检查；
- allowlist 绑定真实 tab/document，不接受 URL/标题猜测；
- 导航、创建、关闭、激活等操作仍由 Aegis approval 决定；
- Incognito、服务重启、侧栏关闭和用户停止会立即撤销连接；
- 集成测试证明未共享标签不可枚举、不可附加、不可通过已知 target id 访问。

如果做不到这些条件，宁可保留 Native 共享读链路，也不把进程级 CDP 端点当作共享页面接入。这个边界是安全和事实所有权要求，不是性能优化。

## 失败和收尾契约

- 共享页 Playwright 连接断开：区分“读操作未派发”“读结果未知”和“已完成但回执丢失”；读操作最多一次只读核对，写操作不重放。
- Firecrawl 403、验证码、配额、超时、空正文：返回结构化状态和已经取得的来源，不猜、不偷偷切云端、不把搜索摘要冒充全文。
- Firecrawl 进程退出或 MCP bridge 错误：当前任务可以继续使用已有 Native/公开搜索证据，不能静默换成另一来源；若没有足够证据就给出明确卡点。
- 用户停止或撤权：立即终止本轮模型工具调用；Firecrawl 单次请求随 signal 取消。未来若开放异步 crawl/agent，必须先有官方 job cancel 和“取消已确认/状态未知”回执，否则不接入默认路径。
- 结果体积过大：保留已完成页和截断位置，结束当前研究步；不靠重复滚动或重复 crawl 消耗上下文。

## 验收数据

每次工具调用至少记录：工具来源（Native/Playwright/Firecrawl）、session/request、来源身份、URL、开始/结束时间、首次有效证据时间、输入/输出 token、结果字节数、是否截断、错误类别、取消状态和最终回答是否引用了该来源。远端正文和凭据不写入诊断日志。

验收分三组：

1. **共享页组**：普通页、长页、滚动后定位、双标签隔离、导航后回读、停止和连接断开；比较 Native 与 Playwright Extension。
2. **公开研究组**：已知 URL、长 HTML、map + 多页 scrape、搜索后抓取、403/验证码、超大结果；比较现有 Native 搜索与 Firecrawl。
3. **混合组**：共享页提出问题并要求公开补充、共享页需要 CU 而公开资料只读、两页同名字段对照；检查来源不串、审批目标不漂移、停止后不继续派发。

结论顺序固定为：先看用户目标是否正确完成，再看来源绑定和覆盖，最后比较耗时、累计 token、阻断率和本机资源。网络阻塞、模型限额和用户拒绝单列，不能用低耗时掩盖未完成。

### 当前实测记录（2026-11-23）

| 链路/模型 | 场景 | 结果 | 耗时 | 已知累计 token | 工具/阻断 | 归因边界 |
|---|---|---:|---:|---:|---|---|
| MCP bridge | Firecrawl `scrape https://example.com` 低层调用 | 通过 | — | — | 返回正常 | SDK 参数位修正有效 |
| MCP bridge | Playwright `navigate https://example.com` 低层调用 | 通过 | — | — | 返回正常 | 官方工具能经同一 DSH bridge 调用 |
| Host + Firecrawl | 工具发现 | 通过 | 约 13 秒启动 | — | 仅 `search/scrape/map`，旧 `web_search` 未挂载 | Host 注册和白名单有效 |
| DeepSeek | Firecrawl 读取 Example Domain 标题、首句、来源 | 通过 | 13.5 秒 | 12,382 | `firecrawl_scrape`，无错误 | 公开正文链路完成 |
| DeepSeek | 旧 Native `web_search` 同题 | 部分完成 | 14.9 秒 | 6,313 | 只有 `web_search` | 能检索摘要，不能把摘要当实时正文；不是 Firecrawl 缺陷 |
| Gemma 26B | 同一 Firecrawl 产品题 | 未发送生成请求 | 2.1 秒 | 0 | `PI_AI_ERROR`：无法核对完整输入 token | Ollama token 计数/模型网关，不是 Chrome 或 Firecrawl |
| Gemma 4 31B（平替） | 同一 Firecrawl 产品题 | 通过 | 6.2 秒 | 10,547 | `firecrawl_scrape`，无工具错误 | 真实生成和公开正文链路均完成 |
| Host + Playwright attach | 普通 Chrome loopback CDP 工具发现 | 通过 | 约 6 秒 | — | 发现 27 个官方 Playwright 工具 | 证明 Provider attach 接线；不证明 Aegis 共享 ownership |
| Gemma 4 26B | Aegis 真实侧栏原题 | 未发送生成请求 | 约 67.7 秒至测试终止 | 0 | Ollama `tokenize` 返回 HTTP 404，随后 `PI_AI_ERROR` | 26B 网关不可达；按规则停止重试，不归因 Chrome/Playwright |
| Gemma 4 31B | Aegis 真实侧栏原题（生产修复构件） | 未完成整套手工回归 | 约 36–67 秒 | 5,497 起步；后续 Native 试跑有真实生成 | BrowserTest 中 Aegis 可用且已启用，但 `AiControlAddress()` 始终为空，符合 pipe transport 没有 TCP 地址的边界；工具目录仍是 Native。用外部 9225 会让 Aegis 按设计拒绝接管，不能作为产品失败 |
| DeepSeek Flash 4.1 | Firecrawl Local 真实产品烟测（默认不启用思考） | 通过 | 11.26 秒 | 20,132 | `mcp__firecrawl-public__firecrawl_scrape` 两次，无工具错误 | 标题、首句、来源正确；第二次抓取用于模型自行交叉核对，属于模型策略成本 |
| Gemma 4 31B | Firecrawl Local 真实产品烟测（默认不启用思考） | 通过 | 10.28 秒 | 10,545 | `mcp__firecrawl-public__firecrawl_scrape` 一次，无工具错误 | 标题、首句、来源正确；与 DeepSeek 使用同一 URL 和同一问题 |

### 真实 Aegis 侧栏 Playwright 验收补充（2026-11-23）

本次使用生产构件启动 Aegis、真实共享标签页 `https://example.com/` 和 Gemma 4 31B，Host 通过 Aegis 自有 loopback endpoint 进入 Playwright workspace。会话文件：

`.artifacts/aegis-visible-fresh/profile/Default/AegisAssistant/sessions/--C-Users-admin-Documents-ChatGPT-aegis-browser-apps-assistant--/session-20cac3f7-8b02-4f0c-8007-80698b75c3ba/session.v4.jsonl`

关键事实：

1. Host 进入带 `playwright-workspaces/<hash>` 的工作目录，模型工具目录出现官方 `mcp__playwright-mcp__browser_*` 工具。
2. `mcp__playwright-mcp__browser_tabs {"action":"list"}` 返回两个真实标签：`0: Aegis 助手`、`1: Example Domain`；它没有把内部助手页伪装成共享页面。
3. `browser_tabs {"action":"select","index":1}` 触发了独立浏览器操作审批；审批记录为 `allowed-once`，之后结果显示 Example Domain 为 current。
4. 紧接着调用官方 `mcp__playwright-mcp__browser_snapshot`，返回 URL、标题和完整可见正文，最终回答“页面标题：Example Domain”。这条路径证明了真实侧栏、官方 MCP、Aegis 共享范围门禁和审批可以连通。
5. 同一会话中直接调用 `browser_snapshot` 而不先选择目标时，工具返回“当前 Playwright 连接只能操作本轮已共享的标签页”。当时 Playwright 默认页是内部 Aegis 助手页，因而被正确拒绝；这属于目标选择/衔接问题，不是共享权限泄漏。

这项验收的结论是：**共享标签的官方 Playwright 链路已达到可开始真实场景验收的条件，但“模型未先列出并选择目标标签”仍是一个已知的可用性边界。** 当前契约要求模型在需要官方 Playwright 观察时先列标签并选择本轮共享目标；不能把一次成功的显式选择推断成所有隐式目标场景都已通过。后续若要消除该边界，应在 Host/Provider 工具层实现有审批约束的共享目标自动对齐，并为多标签、同源标签和导航后文档漂移增加回归测试；不通过增加提示词掩盖。

该会话还记录了两个用户可见结果：操作审批卡清楚显示“允许独立浏览器执行这一步？”及一次性允许按钮；页面顶部显示本机 AI agent 通过 CDP 连接的状态提示。成功结果、权限拒绝和审批等待均在侧栏有对应状态，没有出现无结果空转。

### Firecrawl 真实侧栏路由补充（2026-11-24）

用独立的 Gemma 4 31B 可信配置启动官方 `firecrawl-mcp`（Windows `npx.cmd --yes firecrawl-mcp`，未提供 API key）后，真实 Aegis 侧栏的首个公开抓取请求实际调用了 `mcp__firecrawl-public__firecrawl_scrape`，而不是旧 `web_search`。请求日志和工具目录都包含 `firecrawl_search`、`firecrawl_scrape`、`firecrawl_map`；旧 `web_search` 在这份互斥配置中没有出现。

该请求随后被 Firecrawl 服务拒绝，原始回执是“IP 被识别为 VPN 或代理，未提供 API key”。侧栏把它显示为 Firecrawl 抓取失败，并明确说明无法访问页面；没有把共享标签的正文冒充成 Firecrawl 结果，也没有静默切换到旧搜索。这验证了路由、公开范围检查和阻断收尾。该次不能记为公开抓取成功，归类为网络/凭据阻断。

同一侧栏会话在阻断后又出现一次 `PI_AI_ERROR`（无法核对完整输入 Token），日志显示没有发送模型请求；点击“重新生成”后，前端明确以 `aegis-regeneration` 方式使用历史快照回答，工具调用数为零。这两种状态应分别记录为模型/网关阻断和历史重生成，不能计入共享 Playwright 成功率。

因此，最后真实测试的计分规则是：共享 Playwright 以真实工具调用和操作后回读为准；Firecrawl 分开统计成功抓取、服务阻断和模型/网关阻断。需要 API key 或可用出口时再补 Firecrawl 成功项；在当前网络条件下不把阻断强行转成通过。

### 混合链路修复复测（2026-11-24）

在修正 MCP schema 投影和 Playwright 命名空间过滤后，用原题 B22（Cambridge Dictionary 的 `reverie` 定义、英美发音和例句）以 Gemma 4 31B 做自然语言入口复跑，未在题目中指定工具：

- 17.48 秒完成，3 次工具调用：先 `mcp__playwright-mcp__browser_navigate` 打开原题页面，再 `mcp__firecrawl-public__firecrawl_scrape` 和 `mcp__firecrawl-public__firecrawl_search` 做公开补充。
- Playwright 回执明确得到 Cambridge 的 Cloudflare 403；两次 Firecrawl 回执明确报告当前出口被识别为 VPN/代理且未提供 API key。模型最终把结果标为无法实时核实，没有把记忆内容冒充成已抓取证据。
- 这轮证明的是“共享浏览器 + 公开研究工具能够在同一轮被看见并被选择”，不是 Firecrawl 云端成功抓取；网络/凭据阻断单列。原始轨迹：[wp-gmb22r.json](../../../.artifacts/acceptance-20261124/results-firecrawl-gm/wp-gmb22r.json)。

随后用两道真实原题做了路由对照：

- B23 Coursera 题需要在当前站点搜索、打开专项详情并回读多个章节。Gemma 只选择 Playwright，14 次调用后完成，说明“当前页交互和同源详情”不必强行切 Firecrawl；但其中 6 次是无效 ref/选择器，耗时 173.47 秒、累计 272,552 token，属于模型工具使用效率问题。
- B28 Hugging Face 官方文档题先选择 Firecrawl 搜索；当前出口被 Firecrawl 以 VPN/代理且无 API key 拒绝后，模型转用 Playwright 打开官方文档并完成取证。该轮 30.62 秒、92,329 token，证明公开旁路失败可以显式回退到可读的公开页面，但 Firecrawl 服务阻断仍单列。

生产侧栏又用当前共享的 WCAG 2.2 标签复跑了同一份 Target Size 对照题。Gemma 先加载 `read-evidence` 和 `compare-evidence` 两个当前证据技能，再调用 Native `find_in_page` 和 `read_page` 完成回答，主轮 14.09 秒、39,653 token；第二步的正式工具目录已经同时包含 Playwright MCP 工具。这个结果说明旧 skill 运行时本身不会遮挡 Playwright，模型在已有共享正文足够时选择较轻的 Native 只读路径是合理的；它不能替代需要点击、导航或截图时的 Playwright 验收。

本轮模型口径固定为：DeepSeek Flash 4.1 与 Gemma 4 31B 的基础链路默认不启用思考模式；只有基础链路完成且仍有预算时，才单独增加思考模式对照，不能把两种模式的耗时和 token 混在同一列。

Chromium 侧的 assistant-dev 收据 `assistant-dev-20261123T132734616Z` 以 `NativeScope all` 构建完成，确认本轮 `assistant_runtime.cc/h` 已进入编译输入；`assistant_action_browsertests` 目标编译通过。随后用该二进制分别运行并通过了 `RetiredNavigationAllowsOneExactReadWithoutRenewingInput`、`LinkedReadUsesOnlyTheSharedDocumentInTheTargetWindow` 和 `ExplicitlySharedBackgroundTabIsWorkTargetWithoutActivation`。这些测试证明 Native 的共享/导航事实仍然成立，但没有替代真实 Playwright CDP target/document ownership 验收。

Gemma 的替换规则是：先尝试本地 26B；本轮证据显示 `gemma4:26b` 的 tokenize 请求返回 HTTP 404，故不再重复尝试，改用 Ollama 的 Gemma 4 31B（模型 ID：`gemma4:31b`）。两者的结果、耗时和 token 永远分开记录。平替也被同一网关阻断时，记录为模型/服务阻断，不把该轮算作产品失败。

本轮真实侧栏测试还暴露出测试夹具边界：Chromium BrowserTest 里若预先加 `--remote-debugging-port=9225`，Aegis 会按官方所有权规则拒绝复用外部 CDP；去掉该开关后，Aegis Service 虽然可用且已启用，但测试进程使用的 DevTools transport 不提供 TCP 地址，`AiControlAddress()` 仍为空，因而没有进入 Playwright Provider。该现象不推翻低层 attach smoke，也不能被记作共享 ownership 已验收；下一次真实验收必须使用生产 Aegis 的自有 loopback endpoint，并从侧栏审批 UI 驱动批准。

## 当前决策

现在已把 Aegis 自有 loopback CDP 通过官方 DSH attach Provider 接入 Host，但暂不把 Host 级烟测宣布为最终共享标签验收。Firecrawl 公开研究旁路已经独立接入；共享标签仍需真实侧栏确认 target/document ownership 与 Native 共享集合一致。

共享标签的候选顺序是：

| 方案 | 复用的成熟部分 | 主要缺口 | 当前判断 |
|---|---|---|---|
| 官方 Playwright Extension | 官方 tab ownership、连接批准、tab group、现有登录态 | Aegis 没有现成扩展交付和选择桥接 | 后续可做真实安装探针；不是当前默认路径 |
| 官方 Playwright MCP `--cdp-endpoint` + Aegis CDP ownership | Playwright MCP 的观察/操作、Aegis 已有 target/document ownership 和 DSH Session provider | Host 首版目前还用 URL 作为共享范围兼容门禁，需真实 target/document 对照 | 已进入 Host；完成 ownership 对照后才算最终共享页方案 |
| Native 共享页 + Playwright 独立公开页 + Firecrawl | 现有 Native 事实所有权、官方 Playwright 独立浏览器、Firecrawl 公开抓取 | 共享页暂不由 Playwright 直接接管 | Extension/CDP 条件不满足时的可验收保底，不伪装成共享 Playwright |

因此不会为了“看起来已经接上 Playwright”而放开整浏览器 CDP。若 Extension 与产品交付边界冲突、且 scoped endpoint 尚未完成，先收口在第三行保底方案，并把 CDP target allowlist 作为独立的浏览器层工作项。

### 2026-11-24 工具衔接回归修复

- `8c64180` 修复了独立 Playwright 工作区初始 `about:blank` 没有 CDP `loaderId` 时，Host 把第一次导航误判为“无法核对目标文档”的问题。初始页使用 Playwright frame 对象的临时身份，进入真实文档后仍回到 CDP frame/loader 校验；没有放宽 URL 或审批边界。
- `18299f41` 修复了首个工具回执早于异步工作区绑定完成时，快照文件已经生成但 Host 仍返回“动作后的快照未能交付”的竞态。Host 现在等待同一 MCP 工作区的 root pin 完成，再读取官方 `.playwright-mcp` 快照。
- 验证：TypeScript 检查和构建通过；配置与观察测试 11/11 通过；串行原文件交付 6/6 通过。普通导航测试的业务结果通过，但现有测试辅助的 5 秒状态等待偏紧，Aegis 下单次动作约需 7 秒，属于性能/阈值问题。
- `51e98e70` 修复了原文件交付的取消缺口：此前 DSH MCP 适配把 `callTool` 的 options 放在第三参数，服务端 signal 全程未取消；修正后原题 `stopping-click` 取消后下载数为 0，后续普通点击仍能下载。官方 Playwright 取消矩阵的 click/select/type/hover 停止均无延迟派发，表单只保留已发生的第一项输入。该问题已收口，旧 skill 仍保留用于回滚和对照。

### 2026-11-24 共享页身份门禁收口

- 旧 skill 继续保留。Host 在 Playwright 工作区只挂载 `compare-evidence/` 和 `read-evidence/` 两个受控目录，旧的浏览器 skill 不会因为文件存在而自动进入模型工具目录；删除它们会破坏回滚和 Native/Playwright 对照测试。
- 共享 attach 模式不再只凭 URL 判断目标。Chromium catalog 现在附带浏览器原生 DevTools target ID，Playwright 的私有只读核对通过 `Target.getTargetInfo` 取得同一 target ID；Host 每次共享页工具调用都要求 target ID 和当前文档 URL 同时命中 Native 的共享集合。
- 因此两个同网址标签不会互相冒充；同一个共享 tab 跨文档导航后，新的 `documentId` 和 URL 由 Native catalog 重新核对，Playwright target ID 保持为该 tab 的稳定身份。身份无法核对时直接拒绝读取/操作，不回退到 URL 猜测。
- `browser_tabs(list)` 的上游回执只含标题和 URL，两个同网址标签无法靠模型自行区分。Host 在共享模式下用同一份 Native target 身份给对应条目追加 `【本轮共享】` 标记；这只是帮助模型选择，真正执行前仍重复 target ID、文档 URL 校验，不会把 URL 标记当授权。
- 2026-11-24 的干净真实侧栏夹具复测覆盖同 URL 原共享页、同 URL 未共享副本和助手面板：未共享页工具目录不含 Playwright；切回共享页后列表标记原目标，审批通过后 snapshot 读到 `SHARED_TARGET_OK`，BrowserTest 正常结束。失败夹具留下的旧进程曾造成固定测试 CDP 端口串扰，清理后复测稳定通过。
- 同日生产 loopback 复测先暴露了一个 Host 解析缺陷：列表行没有 `(current)` 时被正则漏掉，模型只能按同 URL 猜标签。本次修复补上的 `parseSharedPlaywrightTabList` 同时接受当前和非当前行；真实 r25 复测显示非共享副本无 Playwright，`【本轮共享】` 标记落在原共享 target，审批后回读 `SHARED_TARGET_OK`，Native/BrowserTest 均正常结束。
- TypeScript 检查、构建和 14 个相关单测通过；真实侧栏双同源标签负例、标记选择和操作后回读已在生产自有 loopback endpoint 上复跑。导航后文档身份继续由 Native target/document 校验，不用列表标记替代授权。
- 同一生产 loopback 夹具的 r2 还完成了导航后回读：模型选择带标记的共享标签，获批调用 `browser_navigate` 到同源 `/next`，再由官方 snapshot 读到 `SHARED_NAV_OK`；导航后的 target/document 身份仍由 Native 校验，BrowserTest 正常结束。
