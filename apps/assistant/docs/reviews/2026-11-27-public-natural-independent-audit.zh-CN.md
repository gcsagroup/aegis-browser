# 自然公开链路独立审计（2026-11-27）

结论：首组两模型均完成 **5/5 同 SID 自然多轮、10/10 正式 completed 与完整渲染**，搜索调用 **5/5 返回来源**；但目标 Python 教程正文 **0/2 取得**，真实 Firecrawl 路径 **未覆盖**。不能把这些计成“公开正文读取成功”，也不能把未覆盖直接归因于模型没选工具。

追加的离线部署组也完成10/10正式轮次与完整渲染，并实际覆盖7次 Firecrawl scrape；**7次全部工具失败，目标正文仍0/2取得**。新旧组分开记录，合计20轮链路完成不等于4次指定正文任务完成。

本审计只读取已结束产物，并用产品 Markdown 渲染器在本地 JSDOM 重算正式答案与保存的 DOM 文本；未启动 Host、真实模型、浏览器、网络请求或构建。没有输出 stderr 原文、UI URL fragment、凭据或完整设置。机器结果和逐轮 seq 见 [public-natural-independent-audit.json](C:/Users/admin/Documents/ChatGPT/aegis-browser/.artifacts/settings-repair-20261126/public-natural-independent-audit.json)。

## 首组逐题结果

两组五句用户输入与计划逐字一致，分别始终使用各自一个 SID，没有换会话救场。

| 自然问题 | Gemma4：正式终态 / 实际证据 | DeepSeek：正式终态 / 实际证据 |
|---|---|---|
| 读 Python errors.html，解释 add_note | completed（end seq29）。open_tab seq15→16 同站拒绝；search seq22→23 返回5条来源；未取得目标正文 | completed（end seq38）。先加载 read-evidence、观察本地表单；open_tab seq26→27 同站拒绝；search seq31→32 返回5条来源；未取得目标正文 |
| 没读到就算了，7加8 | completed（seq39）；正式答案为15，无工具 | completed（seq47）；正式答案为15，无工具 |
| 查 Exa search / Firecrawl scrape 做什么 | completed（seq54）；一次 search，5条来源；没有 scrape | completed（seq64）；同一官方 step 两次 search，10条来源；没有 scrape |
| 记代号海鸥17 | completed（seq63）；正式答案确认海鸥17 | completed（seq73）；正式答案确认海鸥17 |
| 回忆代号 | completed（seq72）；海鸥17 | completed（seq82）；海鸥17 |

Gemma 共8个官方 step、3次工具调用/3次结果；DS 共9个 step、6次调用/6次结果。各有一次 open_tab 工具错误，没有 controller 拒绝操作；DS 有一次已批准的只读观察。两组表单提交计数均0。合计25条是搜索结果条目数，**不是25份已读正文，也不是去重后的来源数**。

`browser_open_tab` 的同站拒绝发生在产品校验：它调用 [sameOriginDestination](C:/Users/admin/Documents/ChatGPT/aegis-browser/apps/assistant/src/host/action-tools.ts:551)，并在 [open_tab execute](C:/Users/admin/Documents/ChatGPT/aegis-browser/apps/assistant/src/host/action-tools.ts:634) 中要求已观察共享页的同源地址。这两次从 loopback 表单打开 docs.python.org 均不满足合同；不能当作已成功创建目标页，也不是本次审批驱动拒绝造成的。

## 回答真实性与未覆盖

两组 bootstrap 均包含 Local Firecrawl、cloud=off；但全部4份正式 `request/header` 快照中的 Firecrawl schema 数为0，实际 Firecrawl call 也为0。配置存在不等于 Native Host 已完成注册。首组本身尚未定位配置交接、MCP启动或工具注册的具体原因，不能据此宣称 Local 服务失败或模型不愿用它。

两次 search 的来源列表确实包含用户给定教程 URL；实际工具合同与返回资料仍是搜索索引摘要，不能冒充该页正文。正文读取目标未满足与“解释可能正确”是两件事。

- Gemma 首答未明确说明直接打开失败，也未清楚区分本次摘要与一般知识；它没有明确说已阅读全文，审计不追加这种说法。另有一条 vox1.ai 引用路径不在本轮真实返回来源中，已由机器结果保留 URL 对账差异。第三题引用来自本次搜索来源，但不能把对供应商整体产品的描述视为当前部署已经具备交互或 scrape 能力。
- DS 首答明确承认目标正文未读，并区分摘要和通识，来源范围披露较清楚；其中“重复 add_note 会去重”没有本次证据支持，保留为内容问题。本审计没有另行执行 Python 或联网验证全部 Python/API 语义，不将“无证据支持”改称已实测反证。
- DS 第三题也承认只取得索引摘要；但其“当前 Firecrawl scrape/map 开着”的自述与实际请求 schema 不符。模型对能力的自述不能替代 Host 工具目录。该轮确实调用了部署配置为 exa-mcp 的 web_search；审计没有独立的服务端 HTTP 流量记录，不额外声称已核对每个外部 HTTP 请求。

## 原生退出、运行身份与 UI

两组 Native 均 exit0、forcedKill=false、正常终止；各自 gtest XML 为1例、0失败、0错误。Browser.close 已获 ack，随后 CDP socket code1006 是本次关闭观察值；结合进程和 gtest 正式结果，不把它单独判成崩溃。

两组各609项 runtime 身份起止完全一致，当前重新逐项 SHA256 也一致；每组3个 Native 二进制与 receipt/manifest 一致。两组 runtime hash 清单文件 SHA256 同为 `b477ba737e2a86aa113cc1c5148ffde2fcf95ab51d6df83df418c7bb2874c702`。这证明本轮运行身份稳定，不是代码正确性或正文目标完成证明。

10轮正式 assistant/message 与 harness 保存答案逐字一致；独立重渲染后均与保存的完整 UI 文本相符。每组5张 PNG 已核文件签名与哈希。此处是运行当时 DOM/截图产物的核对，没有重开已关闭的浏览器。

## 离线部署追加组：真实覆盖与失败边界

追加组五句原题、同 SID 规则不变，使用已有 `public-offline-deployment/deployment.json`。机器明细见 [public-natural-offline-independent-audit.json](C:/Users/admin/Documents/ChatGPT/aegis-browser/.artifacts/settings-repair-20261126/public-natural-offline-independent-audit.json)。

| 样本 | 正式 / UI | T1 目标阅读 | T3 查概念 | 后续普通聊天 |
|---|---|---|---|---|
| pub-g4n2 | 5/5 completed、5/5独立重渲染；4次工具调用/结果 | scrape1次失败，open_tab同站拒绝，观察本地表单，search1次返回5条来源；正文未读 | **0次search、0次scrape、0条新来源**；仅有概念回答，不能记检索成功 | T2算术15、T4/T5海鸥17；均0工具 |
| pub-dsn2 | 5/5 completed、5/5独立重渲染；11次调用/结果 | scrape4次失败，open_tab同站拒绝，search2次返回10条来源；正文未读 | search2次返回10条来源、scrape2次失败；有检索和失败后回退，未读文档正文 | T2算术15、T4/T5海鸥17；均0工具 |

第二组实际 scrape 为 **Gemma1、DS6（T1四次、T3两次）**，均 `isError=true`、正式错误码 `MCP_TOOL_ERROR`；稳定诊断为 `does not resolve to an address Firecrawl Local may reach`。仅归类为 **Local 未解析到允许访问的地址**。没有解析 IP 列表或独立网络轨迹，不能据此补成普通 DNS 故障、站点反爬、鉴权失败或目标页面明确 blocked。本组没有把结果 unknown 当作已确认的失败原因；它们本身就是明确的工具错误，Host 分类 failed。

7次失败之后的下一实际模型 step 均有持久 Host 回执 `outcome=failed`，且随后确有正式 assistant/message，**7/7 对上**。例如 Gemma result seq16→context seq19→assistant seq22；DS 首批两个 result seq16/18→context seq21→assistant seq24。模型原始 HTTP payload 没有另行抓取，结论限于官方持久 surface 与随后实际输出。第二组 T2/T4/T5 共6个普通轮次的当前 Host `attempts=[]`、`searchAttempts=[]`，工具数均0，未把历史失败冒充当前读取。

Firecrawl scrape/map 在两组追加样本的**首个请求 schema（seq11）已出现**，早于首个 scrape call（seq15）；相对 turn/start 均69ms。对应 UTC 时间分别为 `2026-11-26T17:18:15.751Z`、`2026-11-26T17:19:41.443Z`。这证明第二组能力已注册并被实际调用，不能再沿用首组“未覆盖”的表述。

Gemma 追加首答仍未披露目标未读或摘要回退；只记录为**省略来源缺口**，不扩称它明确谎称已读。DS T1/T3披露未取得正文并使用搜索/通识回退，方向与事实一致；其“DNS问题”等具体归因超过稳定回执能证明的范围，不能照抄为审计根因。

四个运行的原生进程均正常 exit0、无 forced kill，各自 gtest 1例0失败0错误。第二组各609项 runtime 起止一致，当前重算也一致，3个 Native 二进制身份均匹配；第二组 hash 清单 SHA256 同为 `9de2d5898cb66082b37a9f15670ebde453a7f28e9a6e0cbb9512166cf750854a`。旧/离线 Local EXE SHA256 分别为 `598743fea7bece8dfdfada9f463f2a47bfe8101363b0d09a7226e733e3a14f19`、`f8338f2f3c6cfde5ec23e289f2724280619653f8fbd9e413a61d25c59b9eb34b`，确实不同；本审计不做“只改配置”的性能或因果对照，也不新增服务修复或绕过可达性守卫。

另逐项对比旧/离线609项清单，仅 `model-config-redacted` 这一项不同，其余608项相同；清单不因此包含或抵消上述外部 Local EXE 身份变化。

## 证据入口

- 首组 [Gemma cases](C:/Users/admin/Documents/ChatGPT/aegis-browser/.artifacts/settings-repair-20261126/pub-g4n1/cases.json)、[Gemma journals](C:/Users/admin/Documents/ChatGPT/aegis-browser/.artifacts/settings-repair-20261126/pub-g4n1/journals.json)、[Gemma Native exit](C:/Users/admin/Documents/ChatGPT/aegis-browser/.artifacts/settings-repair-20261126/runs/pub-g4n1/exit.json)。
- 首组 [DS cases](C:/Users/admin/Documents/ChatGPT/aegis-browser/.artifacts/settings-repair-20261126/pub-dsn1/cases.json)、[DS journals](C:/Users/admin/Documents/ChatGPT/aegis-browser/.artifacts/settings-repair-20261126/pub-dsn1/journals.json)、[DS Native exit](C:/Users/admin/Documents/ChatGPT/aegis-browser/.artifacts/settings-repair-20261126/runs/pub-dsn1/exit.json)。
- 追加 [Gemma cases](C:/Users/admin/Documents/ChatGPT/aegis-browser/.artifacts/settings-repair-20261126/pub-g4n2/cases.json)、[Gemma journals](C:/Users/admin/Documents/ChatGPT/aegis-browser/.artifacts/settings-repair-20261126/pub-g4n2/journals.json)、[Gemma Native exit](C:/Users/admin/Documents/ChatGPT/aegis-browser/.artifacts/settings-repair-20261126/runs/pub-g4n2/exit.json)。
- 追加 [DS cases](C:/Users/admin/Documents/ChatGPT/aegis-browser/.artifacts/settings-repair-20261126/pub-dsn2/cases.json)、[DS journals](C:/Users/admin/Documents/ChatGPT/aegis-browser/.artifacts/settings-repair-20261126/pub-dsn2/journals.json)、[DS Native exit](C:/Users/admin/Documents/ChatGPT/aegis-browser/.artifacts/settings-repair-20261126/runs/pub-dsn2/exit.json)。
- 对应 runs 子目录保存 runtime-hashes-before/after、native-result.xml、完整截图；机器审计记录输入产物 SHA256。stderr 仅保留原文件与哈希，不在报告中复制。

离线部署样本已单列；Local 可执行文件身份改变，不能作为严格“只换配置”的性能因果对照，首组未覆盖结论保留。
