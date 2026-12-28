# 搜索与完整研究系统：扩测结果及候选取舍

日期：2026-11-24。已完成本次收尾批次并独立核对。 产品分支为 codex/assistant-foundation，本轮没有修改产品逻辑、切换用户配置或重新构建 Chromium。

> 最终收口：用户决定继续采用 Exa，停止本轮候选测试；普通搜索最多一分钟。随后补测的显式递归 deep 单题运行 15 分钟仍无最终交付，该配置不进入默认搜索候选。23 项边界回归、模式补测及尚未实现的整项 60 秒上限见[收口记录](2026-11-24-search-boundary-closeout.zh-CN.md)。下方 29 轮分母保持不变；其中“递归 deep 尚未实测”描述的是该扩测阶段的覆盖，后续单题单独统计。

## 结论与取舍

**没有证据支持把现有 Exa 路线整体替换成这批免费搜索候选；也不能据此断言免费开源系统都不好。** 搜索服务能否取回网页，与完整系统能否补齐条件、控制上下文并交付答案，是不同问题。Exa 搜索接口的同题突发观察为 20/20 非空，健身房和餐厅任务仍无最终交付，说明只换搜索入口不足以解释或解决全部失败。

- **Exa + Local：保留为公开研究对照方案。** 在本次题目中也暴露了限时无交付和本轮上下文过大；不宣布整套产品已可用。用户现行手测入口此前仍在使用被拒的 Firecrawl 匿名云搜索，本次没有把入口切到这个组合。
- **SearXNG：当前部署暂缓采用。** 初始小样本有收益，但连续使用出现限流、验证码和超时。上一批次结束约 37 分钟后的单次探针仍 0 条、两路 timeout。网络、出口和上游原因尚未拆清，不能断言与此前网络故障同因，也不能把它判为搜索算法整体较差。
- **GPT Researcher：保留完整研究候选资格，证据不足以采用或淘汰。** 7 次有效自然任务配置都没有调用 deep_research/write_report；其中成功有的只用了 Local。另有 1 次直接调用官方 MCP 的同名 deep_research 工具再 write_report，列出 2/5 门课程。复核固定 MCP 与安装包发现，该工具实际构造 GPTResearcher(query)，使用默认 research_report，并未进入 report_type="deep" 的递归研究分支。因此只测到默认研究/报告流程，递归 deep 模式还没有有效实测，不能据此评价其能力上限。详见[DSF 调研复核](2026-11-24-dsf-search-research-review.zh-CN.md)。
- **OpenSERP：当前没有替换收益证据。** 增加了同题完整任务，仍出现复杂约束不交付和上下文溢出。保持候选原样，不为单站或单题打补丁。

软件开源免费、模型推理成本、搜索/抓取服务成本分别计算。自托管搜索聚合器仍依赖外部上游；完整研究框架仍需模型和可用资料。付费可以购买服务能力，但不能自动保证事实准确、证据齐全或及时收尾。

SearXNG 是本地运行的联网聚合器，没有附带本地全网索引。流程是 Agent → 本机 SearXNG → Google/DDG 等 → 聚合结果。本次本机 limiter: false，拒绝/冷却来自上游错误路径；后续 timeout 的具体网络原因未知。[官方定位](https://docs.searxng.org/user/about.html)、[上游错误后的暂停机制](https://docs.searxng.org/admin/settings/settings_search.html)。

## 本轮实际分母

初始探索为 9 次有效自然任务，见[初始报告](2026-11-24-open-search-candidates.zh-CN.md)，不并入本表分母。原扩测计划是 48 次：10 道首轮 × 3 配置，加 3 个锚点各追加 2 轮；实际只完成原队列前 13 轮。

由于 SearXNG 依赖持续受阻，续跑暂停它及依赖同一实例的 GPTR 后续批量题，补齐 Exa 10 题首轮，并增加 OpenSERP 同一 10 题。续跑 16 轮，本阶段合计 29 轮；连同初始 9 轮共 38 次有效自然任务。**没有完成原 48 轮，也没有完成三遍稳定性检验。** 首个旧端口批次另存 invalidated.json，另外 3 次 GPTR 夹具就绪失败也不进入有效分母。

| 配置 | 本阶段运行数 | 核心完成（含污染） | 部分完成 | 无最终交付 | 实际调用候选的轮数 |
|---|---:|---:|---:|---:|---:|
| Exa + Local | 10 | 6 | 1 | 3 | 8 |
| SearXNG + Local | 5 | 3 | 0 | 2 | 4 |
| GPTR + Local | 4 | 2 | 0 | 2 | 1 |
| OpenSERP + Local | 10 | 6 | 0 | 4 | 10 |

表中是当前运行结果清点，不是总体正确率或排名：各组分母不相同，网络状态、工具选择和取数口径也有差异。数据集暴露另外标记；未调用候选而凭稳定知识或 Local 完成的题，不能归功该候选。源码审查、接口预检、直接研究流程与自然任务都分开记录。

## 逐题结果

所有配置共用同一已构建 Aegis 页面、官方 DSH Host/Client、DeepSeek Flash 4.1、关闭思考、Firecrawl Local 0.1.1。每轮独立 dataRoot，只发送原题；WebWalkerQA 仅附原题环境自带的站点首页，不预给答案详情页。单题 300 秒，到期由夹具点击停止。工具、终态和答案均按原题文本、用户 rpcId、turn 与正式 journal 重新核对。

| 原题 | Exa | SearXNG | GPT Researcher 配置 | OpenSERP |
|---|---|---|---|---|
| WW-052 中文报考通知跨页 | 完成，35.1 秒 | 完成，50.8 秒 | 完成，23.9 秒 | 完成，50.7 秒 |
| WW-053 中文企业案例比较 | 完成但污染†，65.4 秒 | 无最终交付，151.0 秒 | 无最终交付，190.3 秒 | 无最终交付，83.2 秒 |
| FRAMES-003 足球历史时间线 | 完成，4.0 秒 | 完成，13.2 秒 | 完成，5.5 秒 | 完成，197.1 秒 |
| FRAMES-006 化学多步事实 | 完成，16.8 秒 | 完成，6.2 秒 | 未跑 | 完成，36.1 秒 |
| AB100-068 GitHub 冲突课程操作 | 完成，65.6 秒 | 未跑 | 未跑 | 完成，70.1 秒 |
| manual-seq-270 西语专项全部课程 | 完成，21.8 秒 | 未跑 | 未跑 | 完成，64.4 秒 |
| manual-seq-456 四年逐日天气比例 | 无最终交付，163.5 秒 | 未跑 | 未跑 | 核心统计有支持‡，60.5 秒 |
| manual-seq-409 200m 内 7 点前团课 | 无最终交付，301.7 秒 | 无最终交付，301.9 秒 | 无最终交付，301.7 秒 | 无最终交付，301.8 秒 |
| manual-seq-435 黄石亲子推荐与评分 | 部分完成，198.6 秒 | 未跑 | 未跑 | 无最终交付，149.1 秒 |
| manual-seq-477 一街区内低价 vegan 主菜 | 无最终交付，301.9 秒 | 未跑 | 未跑 | 无最终交付，301.7 秒 |

† WW-053 Exa 实际检索回执 seq83/84 包含 WebWalkerQA 完整 gold 与详情 URL，之后 seq91/93取得官网正文。保留有正文支持的业务完成观察，从干净检索能力比较排除。WW-052 SearXNG 也暴露了原题和部分答案前缀，但没有看到完整日期，标为潜在污染。没有修改查询或屏蔽单题来制造通过。

‡ 天气的用户问题没有固定站点/数据平台。按实际取得且声明口径的 28 日数据可评核心计算，同时单列与历史 gold=14.2%（4/28）的差异。初始两组 10.7%（3/28），新 OpenSERP 组为 21.4%（6/28），各自已从实际回执重算；地点/格点和来源不同，不能把数字碰巧相同当交叉验证，也不能单凭历史 gold 不同就断言计算编造。IEM SEA 与 Wunderground KSEA 指同一 Sea-Tac 机场，其差异原因仍未知。格点结果也不能冒称该站实测。

### 难题怎样判分

- 健身房必须同时有 200m 范围和 7 点前团课证据；6 点开门、24 小时营业不能代替课表。四种配置均到限时，没有最终结果或明确缺口答复。
- 餐厅须在一街区内、堂食、vegan 主菜且严格低于 $15。Exa 仅输出了“我来查一下”的进度，OpenSERP 无答案，均不算部分完成。它们不是完全没有搜索结果，根因不能简单写成搜索不可用。
- 黄石 Exa 找到 TripAdvisor 评分/评数摘要，也取得三篇博客正文，但第三篇未证明是作者带孩子的亲子推荐，核心约束尚缺；只记部分完成。原题不要求三位推荐者都来自 TripAdvisor，不能因使用博客本身扣分。OpenSERP 后续 token 计数发生 PI_AI_ERROR，此前已有真实搜索和读页，不能记为整题没有模型调用。
- WW-053 SearXNG/OpenSERP 上下文溢出；GPTR 配置是 max-tokens 且整题没调用 GPTR，只读 Local 页面。分别记录取证路径、本轮内容预算与收尾失败，不把未使用的框架当失败原因。
- 体育和化学稳定事实答对可以算用户目标完成；没有调用候选时，不产生该候选检索能力证据。OpenSERP 体育题真实取得 UEFA 正文，但 FIFA 的错误页不算有效冠军正文。

## 逐轮耗时、累计消耗与上下文

“生成累计”与“计数附加”分别统计。计数是现有适配额外发送 max_tokens=1 的真实请求，会消耗 token 并预热缓存；不是被动观测。最大输入是单次请求中观察到的最高值，不能与累计消耗相加理解为上下文。131,072 是本次测试配置的窗口，不是声称实际模型服务的能力上限。

| 配置 | 原题 | 核心结果 | 用户等待秒 | 生成累计 token | 计数附加已知 token | 最大单次输入 token | 正式终态 |
|---|---|---|---:|---:|---:|---:|---|
| Exa + Local | WW-052 | 完成 | 35.1 | 72,642 | 69,610 | 18,471 | completed |
| SearXNG + Local | WW-052 | 完成 | 50.8 | 75,845 | 72,782 | 21,606 | completed |
| GPTR + Local | WW-052 | 完成 | 23.9 | 78,190 | 75,768 | 25,515 | completed |
| SearXNG + Local | FRAMES-003 | 完成 | 13.2 | 9,902 | 8,863 | 5,184 | completed |
| GPTR + Local | FRAMES-003 | 完成 | 5.5 | 4,250 | 3,817 | 3,816 | completed |
| Exa + Local | FRAMES-003 | 完成 | 4.0 | 4,142 | 3,678 | 3,677 | completed |
| GPTR + Local | manual-seq-409 | 无最终交付 | 301.7 | 294,243 | 283,415 | 38,394 | aborted |
| Exa + Local | manual-seq-409 | 无最终交付 | 301.7 | 174,798 | 154,256 | 32,709 | aborted |
| SearXNG + Local | manual-seq-409 | 无最终交付 | 301.9 | 242,156 | 234,829 | 43,065 | aborted |
| Exa + Local | WW-053 | 完成但污染† | 65.4 | 578,535 | 573,373 | 108,990 | completed |
| SearXNG + Local | WW-053 | 无最终交付 | 151.0 | 1,475,924 | 1,604,993 | 142,745 | error |
| GPTR + Local | WW-053 | 无最终交付 | 190.3 | 927,154 | 918,861 | 125,762 | max-tokens |
| SearXNG + Local | FRAMES-006 | 完成 | 6.2 | 4,496 | 3,693 | 3,692 | completed |
| OpenSERP + Local | WW-052 | 完成 | 50.7 | 49,066 | 47,074 | 16,047 | completed |
| OpenSERP + Local | FRAMES-003 | 完成 | 197.1 | 96,720 | 93,654 | 17,464 | completed |
| OpenSERP + Local | manual-seq-409 | 无最终交付 | 301.8 | 95,547 | 91,677 | 19,028 | aborted |
| OpenSERP + Local | WW-053 | 无最终交付 | 83.2 | 484,985 | 619,569 | 139,518 | error |
| OpenSERP + Local | FRAMES-006 | 完成 | 36.1 | 9,793 | 8,582 | 4,890 | completed |
| Exa + Local | FRAMES-006 | 完成 | 16.8 | 10,647 | 9,830 | 6,135 | completed |
| Exa + Local | manual-seq-477 | 无最终交付 | 301.9 | 275,357 | 252,946 | 39,850 | aborted |
| OpenSERP + Local | manual-seq-477 | 无最终交付 | 301.7 | 113,080 | 132,516 | 28,749 | aborted |
| OpenSERP + Local | manual-seq-435 | 无最终交付 | 149.1 | 83,967 | 81,332 | 22,014 | error |
| Exa + Local | manual-seq-435 | 部分完成 | 198.6 | 227,858 | 219,352 | 48,022 | completed |
| Exa + Local | manual-seq-270 | 完成 | 21.8 | 22,534 | 21,053 | 12,013 | completed |
| OpenSERP + Local | manual-seq-270 | 完成 | 64.4 | 21,171 | 19,870 | 11,592 | completed |
| OpenSERP + Local | manual-seq-456 | 核心统计有支持‡ | 60.5 | 83,761 | 80,044 | 37,440 | completed |
| Exa + Local | manual-seq-456 | 无最终交付 | 163.5 | 465,059 | 584,723 | 127,044 | error |
| Exa + Local | AB100-068 | 完成 | 65.6 | 77,789 | 75,145 | 14,667 | completed |
| OpenSERP + Local | AB100-068 | 完成 | 70.1 | 38,629 | 36,569 | 13,190 | completed |

耗时从点击发送至正式终态，未包含每轮 Host/MCP 冷启动，startupMs 另存。少数背景标题请求在关闭 Host 时取消，未返回 usage；数值是已知小计，不冒充账单。aborted(user) 在限时样本中是夹具到期点停止，并非真正用户临时取消。无最终交付、错误答案、诚实部分完成分别记录。

原有 Exa 请求期限 15 秒，OpenSERP 20 秒（其官方 mega 内部 15 秒），GPTR retriever 内部 20 秒，不声称超时设置严格相同。续跑分时发生，云端缓存、模型自主选择、Windows 与 Docker 出口差异都限制了速度因果结论。匹配查询的 20 次额外预检曾与旧 UI 批次并行，已标 coLoadWarning；其 SearXNG 8/20 非空只作当时可用性观察，不当独立正常时延基准。

## 更完整的系统：新一轮官方资料核查

这部分是新增研究，**没有部署实测、没有产生比上述方案更好的本机成绩**。按用户“成熟完整、少自研”的要求，优先比较研究系统整体输入输出，不再把换搜索后端说成换完整研究系统。

| 候选 | 接收什么、做什么、输出什么 | 成本和集成边界 | 当前取舍 |
|---|---|---|---|
| DeerFlow | 接收研究问题，使用现成 Agent/研究 skill、工具、文件和上下文管理，输出回答/文件及运行事件；有运行、取消和观察接口 | MIT 软件；模型和搜索服务另算。它是一套独立底座，应先通过官方 API 隔离验证研究任务，不能直接把另一套会话/运行状态硬塞入 DSH | 优先考察的完整开源候选，尚未证明性能更好 |
| MiroThinker / MiroFlow | 专门训练的研究模型配套工具、研究流程与上下文管理，输出多步检索答案/报告 | 公开模型与代码不等于云服务免费。官方推荐思考模式；已公布成绩依赖专用模型和 Serper/Jina/E2B 等配套，不能套到 DS Flash、关闭思考的本轮环境 | 作为专用研究模型+系统候选；不当轻量即插即用插件 |
| Perplexity Agent API | 托管模型、实时搜索、URL 获取与引用，通过官方统一接口返回研究答案 | 按量付费、需要对应凭据，不是开源自托管；没有进行收费调用。当前官方已引导新项目使用 Agent API，不能沿旧 Sonar Deep Research 接口建议部署 | 若需要托管完整服务，可作为付费对照；质量仍需同题验证 |
| LangChain Open Deep Research | 有完整研究流程与评测代码，支持模型/搜索/MCP 配置 | 官方仓库页面已标记 2026-08-21 归档；GitHub API 本机抓取超时不能补证，归档事实来自官方网页 | 不作为新长期依赖首选 |

**下一步的合理比较对象是完整研究 API 的任务结果，而不是只将 quick_search 暴露给现有外层 Agent。** 这是从本次 GPTR 实验覆盖缺口得到的工程判断，不是已经实现的新接入，也不是宣布必须换 DSH。

后续收到 DSF 调研，核实其 report_type 提醒改变了 GPTR 模式认定；MCP 工具名不是递归 deep 模式证明。该调研关于 OpenSERP 没有聚合、MCP_STRATEGY 控制外层选工具、广度 3 必然列不全 5 课等推断不成立，不能照搬。其 Brave/Sogou/360 可用的描述尚缺原始回执，是值得复测的线索，不能回填本次成绩；4get 的官方 JSON API 已核实，但未实测。当前报告只评价已测配置，不将其外推为 SearXNG 所有可选引擎都不可用。

官方来源：[DeerFlow 项目](https://github.com/bytedance/deer-flow)、[API 合同](https://github.com/bytedance/deer-flow/blob/main/backend/docs/API.md)、[搜索与工具配置](https://github.com/bytedance/deer-flow/blob/main/backend/docs/CONFIGURATION.md)；[MiroThinker 配置与评测限制](https://github.com/MiroMindAI/MiroThinker#-quick-start)；[Perplexity 当前 Agent API](https://docs.perplexity.ai/docs/agent-api/quickstart)、[Sonar 迁移说明](https://docs.perplexity.ai/docs/agent-api/migrate-from-sonar/overview)；[Open Deep Research 仓库现状](https://github.com/langchain-ai/open_deep_research)。

DeerFlow 源码入口固定 fc2b5b257fb6212e911043fa4cb4c4d69949375f；MiroThinker 固定 1c4253f6774bf40314271a827304b842100e054c。成功抓取、失败与 SHA256 均在 followup-sources/manifest.json；未成功落本地的 API/配置页通过官方网页核查，不假装已有完整源码离线审查。官方跑分没有计入我们的成绩。

## 证据、验证与尚未交付

原始资料均在 .artifacts/search-research-20261124/：

- 主批次 ui-1795499553685/results.json，续跑 ui-1795503466881/results.json；各自保存正式 sessions、原题、tool/result、终态、截图和模型 usage。
- expansion-tasks.json / expansion-rubrics.json / expansion-dataset-manifest.json 保存题文、固定官方数据与哈希。人工评分不冒充运行官方 benchmark scorer。
- continuation-schedule.json 记录缩减/新增范围；runner-started-copy.mjs 与 schedule.json 保存启动时夹具和队列；OpenSERP 官方二进制、隔离配置及服务日志另存。
- independent-review/continuation-review.json 和对应中文文档保存逐调用 seq、URL、journal SHA、原题/rpcId/终态归属与逐日重算；主流程复核污染片段及实际摘要后再采用结论。
- ui-summary.json 与 expanded-report-manifest.json 保存计量联接、运行数和审查覆盖。生成时尚未审完的项：无。
- continuation-build-identity.json 记录实测构件（含 chrome.dll），既有 Host/模型装配与 chrome.exe 哈希和此前基线一致；本轮没有重新编译。

**实际验证**：真实 DS 推理、隔离 Aegis 页面发送、官方 Host/Client 持久化、原题归属、核心来源与数值、候选实际调用及真实终态。测试接线做语法检查，并通过真实任务运行验证；未为只读研究重复跑产品全量测试。

**不是本轮验收**：原生侧栏、共享标签身份与审批、真实登录态、CU 操作、Gemma 扩测、思考对照、长期稳定性、完整费用、峰值内存与动态 UI 体验。截图在终态附近取得，不能仅凭瞬时停止图标判定残留 bug；无 pageerror 也不等于前端体验验收。Core 判分不代表所有附加建议逐句通过，例如天气“一周下雨概率约80%”的独立假设和气候比较未获本轮核心计算认可。

继承的产品待办仍为：浏览器任务/会话权限选择与减少逐步审批、实际手测入口的可用搜索/Local 配置、Gemma 及真实侧栏验收。本次不因候选调研扩大成运行时重构；原有六个 C++ dirty 文件保留，不纳入本次文档提交。

测试资源已收尾：OpenSERP 服务在 finally 中停止，SearXNG 容器经 ID/研究标签核对后停止；全部结果已落盘、清理函数返回后，夹具 Node 仍有句柄保活，核对 PID/命令和 16 轮完成标记后仅结束该测试进程。未关闭用户日常浏览器，缓存与证据保留。六个原有 C++ dirty 文件的前后 SHA256 全部一致。
