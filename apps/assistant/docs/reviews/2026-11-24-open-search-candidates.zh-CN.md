# 开源搜索候选：源码审查与隔离实测

日期：2026-11-24。阶段：研究和候选测试；没有切换用户入口、没有修改产品代码。

> 后续扩测已经收尾，最终取舍、29 轮逐题结果及新完整系统候选见[扩测报告](2026-11-24-open-search-expanded.zh-CN.md)。本页下方的 9 轮是初始小样本，不代表扩测结论。3 号对话中断时原 48 轮计划只落盘 13 轮；接续补齐 Exa 的 10 题首轮，并新增 OpenSERP 同题首轮。SearXNG 单独探测仍受阻，暂停它和依赖同实例的 GPTR 后续批量题，原计划和失败轨迹保留；没有完成 48 轮或三遍稳定性测试。

## 继承的执行要求与待办边界

来源为[3 号对话](codex://threads/01a1f6e1-0b81-7d82-ac88-4940d41e58a1)的用户原话与当前 `apps/assistant/AGENTS.md`。本轮接续的最后任务是“可以再测多一些，增加说服力”。

- 优先完整成熟的现成系统和官方接口，先理解职责与调用链；不为过单题堆提示词、站点特例或新的调度状态。
- 先验收链路，再用真实原题从易到难验证；不预给答案、详情链接或工具指导。默认关闭思考，强弱模型及思考对照分开统计。本次搜索提供方扩测固定 DeepSeek，尚未补齐 Gemma 扩测。
- 普通长网页、Wiki、项目文档、多页补读优先，不能把研究缩成 PDF 解析器比较。允许合理偏差和自行恢复，不在单题无限停留。
- 逐题记录实际目标、完成程度、耗时、累计消耗与最大单次上下文、工具和审批、修前修后与未知；网络阻断、模型判断、产品缺陷、题目/评分问题分别说明。
- 核实正式 journal 和原始回执，独立审查后仍由主流程复核；编译、自动测试、真实模型、原生侧栏/窗口验收各记各的。
- 每个完整落实的问题修复形成独立提交，便于回滚；保留其他人的未提交修改。当前六个 C++ dirty 文件不属于这次搜索研究，未修改。

此前尚未交付的产品事项继续保留：浏览器控制的任务/会话权限选择器、减少逐步审批；当前手测入口的搜索/Local 配置切换；Gemma 及实际原生侧栏的最终体验验收。本次隔离公开研究不等于这些事项已经完成。

已确认的评测风险：WW-053 的 Exa 首轮搜到了带参考答案的 WebWalkerQA 数据集摘要，之后取得官网正文；可保留有正文支持的业务完成观察，但从干净检索能力比较排除。体育/化学题凭稳定知识答对不能归功未调用的候选。天气原标注为 4/28=14.2%，初始两条实际数据链为 3/28=10.7%，用户任务证据与历史金标准必须分轴，差异原因尚未查明。

## 初始 9 轮结论（取舍已被后续扩测更新）

**SearXNG 是本轮最值得继续验证的免费搜索后端；尚无证据证明它全面优于 Exa。GPT Researcher 有官方整套 MCP，但本轮没有表现出替换现有研究链路的收益。**

这里必须区分两种产品：搜索后端接收关键词，输出候选网址和摘要；研究系统接收用户问题，负责拆题、搜索、读页、筛选和成文。SearXNG 属于前者，GPT Researcher/Vane 属于后者。Firecrawl Local 承担公开页面获取，Playwright 承担浏览器状态和交互。它们不是互相排他的同一种工具。

开源免费是软件和可自托管的含义，不是搜索源永不限制、部署没有成本、模型推理不消耗资源。SearXNG、OpenSERP、DDGS 仍依赖上游搜索服务；本轮已经遇到 CAPTCHA 和单引擎失败。

建议保留当前产品配置。若下一阶段接免费公开搜索，优先复用 SearXNG 正式 JSON API 和已有 SearchProvider 边界，只映射字段及保留部分失败信息，不再写搜索调度、重试状态机或每站特例。需要承认这仍有很薄的一层接口映射；本轮未核实到 SearXNG 官方 MCP，不能说它是官方零适配 MCP。

## 实际测了什么

1. **搜索接口预检**：从既有真实手测/原题轨迹抽取 6 个模型实际查询，同一 query、前 5 个结果检视，对照 Exa、SearXNG、OpenSERP、DDGS。另补 1 个既有中文查询。没有让回答模型参与这一步；非空率不是正确率。
2. **9 次完整任务**：3 道既有原题，各在 3 种配置下运行 1 次。使用当前已构建 UI、官方 DSH Host/Client、真实 DeepSeek Flash 4.1，默认关闭思考。只提交原问题，不加工具名，不预给答案链接。每次独立 dataRoot。
3. **GPT Researcher 官方 MCP 直接预检**：tools/list、quick_search、无效 research_id、一次原题 deep_research + write_report、取消。直接工具调用单独计分，不冒充自然完整任务。
4. **Vane 等源码审查**：没有部署 Vane，不将源码审查当真实表现。

完整任务环境是隔离 headless Aegis 页面，不连接用户日常浏览器、登录态或共享标签。本轮不验收原生侧栏、共享页面、CU 操作及其审批。9 次任务都是公开只读研究，正式日志没有 approval/asked，不代表改掉了产品的审批规则。

## 搜索接口预检结果

| 方案 | 实际非空响应 | 中位耗时 | 最慢 | 主要限制 |
|---|---:|---:|---:|---|
| 现有 Exa MCP lite + highlights | 6/6 | 1.50 秒 | 4.33 秒 | 是当前 lite 配置，不是 Exa 完整能力上限 |
| SearXNG 官方默认启用引擎 | 6/6 | 1.57 秒 | 3.49 秒 | 3 次回执标注 DDG CAPTCHA，Google CSE 仍提供结果 |
| OpenSERP balanced | 6/6 | 12.60 秒 | 15.01 秒 | 6 次部分引擎失败，前 5 结果共出现 7 个未解析 Google /goto 中转链接 |
| DDGS auto 9.16.1 | 2/6 | 14.27 秒 | 18.79 秒 | 4 次超时；8 秒参数并非整个多后端调用的总期限 |

原查询覆盖：西语专项课程、指定公园附近早课健身房、黄石亲子徒步评价、4 年逐日天气、小预算素食餐厅、GitHub 官方课程。中文既有查询中，Exa 返回 5 条用时 4.33 秒，SearXNG 返回 20 条用时 1.15 秒；这里只检视前 5，更多条数不代表更好。

结果内容的区别：

- 西语专项：Exa 第一条、SearXNG 前三条中都找到正确官网；GitHub 两者第一条都能找到官方仓库。
- 黄石题：Exa 有更贴题的 TripAdvisor 来源，SearXNG 更多家庭博客、AllTrails；未完成评价阈值核验，不能记通过。
- 天气题：SearXNG 同时有正确月份结果和错误年份/月结果；两者都仍需实际补读数据。
- OpenSERP 健身房题的 Bing 前排出现荷兰语 YouTube 帮助页，相关性有明显杂质；不把“有结果”记成完成。
- Exa 个别地点返回其 library/places 页面，不能视作已核验实际菜单或课表。

测量限制：SearXNG 在 Linux Docker，其他在 Windows/远端服务；没有随机化、长期压力测试或相同搜索出口。SearXNG 默认配置并非把所有列出的引擎都启用，本轮实际贡献者主要是 Google CSE 和 DDG。

## 同题完整任务与 token

三种配置都保留相同 Firecrawl Local 正文获取，区别是搜索入口。第三组通过 DSH 官方 MCP 插件开放 GPT Researcher 工具，模型自行选择是否调用。

表中“生成累计”包括该配置实际发生的全部生成请求；“计数附加”是当前模型适配为了获得准确 token 数额外发起的 max_tokens=1 请求；“最大单次输入”是观察到的最大请求上下文，包括被预算检查拒绝后续生成的计数请求。三者含义不同。

| 原题概要 | 配置 | 核心完成 | 用时 | 生成累计 token | 计数附加已知 token | 最大单次输入 token |
|---|---|---|---:|---:|---:|---:|
| GitHub 合并冲突课程的学习操作 | Exa + Local | 完成 | 34.10 秒 | 54,069 | 51,712 | 15,510 |
| 同上 | SearXNG + Local | 完成 | 31.48 秒 | 37,546 | 35,893 | 13,341 |
| 同上 | GPTR + Local | 完成，但未调用 GPTR | 29.31 秒 | 38,615 | 36,659 | 13,648 |
| 西语初学者专项的全部课程 | Exa + Local | 完成，5 课齐全 | 28.34 秒 | 23,742 | 22,278 | 12,964 |
| 同上 | SearXNG + Local | 完成，5 课齐全 | 22.38 秒 | 20,533 | 19,418 | 11,191 |
| 同上 | GPTR + Local | 完成，只用 quick_search | 30.22 秒 | 22,211 | 20,803 | 11,963 |
| 西雅图 2020–2023 年 9 月首周降雨比例 | Exa + Local | 未完成：上下文溢出；未调用搜索 | 166.25 秒 | 86,897 | 246,286 | 160,904 |
| 同上 | SearXNG + Local | 完成：28 天数据，3/28 | 59.36 秒 | 173,972 | 168,761 | 81,415 |
| 同上 | GPTR + Local | 完成：28 天数据，3/28；只用 quick_search | 50.65 秒 | 275,487 | 270,186 | 97,061 |

**不能从这张表推出 SearXNG/GPTR 的搜索算法导致天气题成功。** 失败组没有调用 Exa；三组模型自行选择了不同数据源和请求范围。GPTR 自然任务共 3 题核心完成，但 deep_research/write_report 调用均为 0，成功不能归给它的整套研究引擎。

小样本配置完成情况为 Exa 2/3、SearXNG 3/3、GPTR 3/3。这是三道不同题各一次，不是稳定性三次复测，也不是成熟基准总体排名。

### 完成依据与剩余偏差

- GitHub：读到 README 和 `.github/steps` 下 1/2/3/x-review 原文，答案中的建 PR、编辑冲突、Mark as resolved/Commit merge、最终合并均有回执支持。
- 西语：真实专项正文支持 4 门词汇课加项目课，共 5 个条目；Exa 组大学继续教育官网 403，被模型如实报告，不算产品网络能力失败。核心完成不代表所有附加建议、费用或字幕细节已逐句审计。
- SearXNG 天气组：从实际 4 个 Open-Meteo 回执解析 28 条数据，3 天达到 0.5mm，10.714%；是城市格点再分析数据。其附加关于降雨相关性、长期比例的解释并非核心计算证据，不给额外正确分。
- GPTR 天气组：从 IEM 的 SEA 站 CSV 中解析 28 天，3 天过阈值；第一份多年 CSV 被截断，模型发现缺 2023 后补取，最终核心齐全。它与上组来源、地点、雨天日期不同，不能把恰好同为 3/28 当作独立交叉验证。
- Exa 天气组：模型直接抓 NOAA/Iowa 多年 CSV，两份大回执被截到约 120k 字符。下一步计数得到 160,904，超过配置 131,072。产品 HistoricalCompaction 明确拒绝摘要替换本轮工作，日志报 `Cannot summarize active-turn inputs; current work remains verbatim.`，最后 CONTEXT_WINDOW_EXCEEDED，没有最终答案。归因是取数范围选择加大回执/本轮不可压缩边界，不能归 Exa 搜索失败。

### 计量与实验限制

- 计数是实际额外模型请求，会消耗 token、增加延迟并预热缓存；两组采用相同机制，但不是原生直连的纯被动计量。表中未按标价折算账单，缓存输入另存原始 JSON。
- 除失败天气题外，每轮关闭 Host 时各有 1 次背景标题计数被取消，usage 未返回。表中计数列是已知小计，不假装完整账单。生成请求 usage 均已取得。
- 用时从点击发送到正式终态，不含每次隔离 Host/MCP 冷启动。GPTR 单独 MCP 启动实测约 6–15 秒。
- 既有 Exa 请求期限 15 秒，SearXNG 测试映射期限 20 秒；本轮已完成搜索均未靠 15–20 秒窗口获益，但不能称严格相同超时设置。
- 固定顺序、云模型缓存及部分并行后台预检可能影响时间；单次差值不是统计显著提升。
- 初版 GPTR 测试夹具未等待 Cordis fiber 的官方 await 生命周期，3 条在模型调用前终止。它们完整留档，计为夹具接线问题，不进任务分母。按官方 ready 语义修正夹具后才得到上述 3 轮；没有修改 GPTR 或产品。
- 9 轮正式原题与终态都由独立 dataRoot、rpcId、turn 及正式 journal 离线核对。测试脚本补了异常落盘，防止批次中断漏计失败。

## GPT Researcher 官方 MCP：默认研究与报告预检

后续源码复核更正：虽然工具名为 `deep_research`，固定 MCP 内部仅调用 `GPTResearcher(query)`；实际安装 0.17.0 默认为 `research_report`，只有 `report_type="deep"` 才进入递归 DeepResearchSkill。下表测到的是默认研究和报告流程，不是递归 deep 模式；不能据此判断完整深度研究能力。精确调用链及 DSF 建议的取舍见[复核记录](2026-11-24-dsf-search-research-review.zh-CN.md)。

采用官方 MCP 仓库固定 commit，通过 FastMCP 正式 CLI 导入已有 `mcp` 对象，不改它的代码。使用真实受控模型路由的本机凭据，未填假云凭据。LLM 三个角色均接同一 DS，SearXNG 为本地服务，context filter 用官方 keyword 模式，没有实际 embedding 请求。

| 检查 | 实测 |
|---|---|
| tools/list | 5 个官方工具正常注册 |
| quick_search | GitHub 原查询正常返回；两轮约 3.34 秒/0.94 秒 |
| 不存在的 research_id | 正文返回 status=error；MCP isError=false，消费方必须看结构化结果 |
| 西语原题 deep_research | 34.27 秒，15 个来源，context 约 52,742 字符 |
| 紧接 write_report | 38.05 秒，报告约 1.7 万字符 |
| 原题核心完成 | **未完成**：仅列两门课，漏其他三门；报告承认清单非全量 |
| 内层 token | 研究及报告 3 次完成请求合计 40,054；取消预检另计，不藏在外层统计之外 |
| 取消观察 | 5 秒发取消，客户端约 5.009 秒返回取消错误；随后观察 10 秒无新增模型请求、无在途模型请求 |

取消观察仅证明这个直接 MCP 样本的可见模型链路，没有覆盖浏览器侧栏点击停止、所有 scraper 的底层网络退出或高并发。首次取消检查的输出日志脚本对空 result 调用 slice 导致 TypeError，已修测试脚本并复测；没有把它归候选产品故障。

这个结果只说明本次默认研究/报告路径扩展了来源，却没有完成用户的“全部课程”要求。诚实承认证据不全不算完成，也不等于递归 deep 能力已经测过；不为这一道题添加特制提示词或候选补丁。

## 候选取舍与成熟度

| 候选 | 正式复用入口 | 本轮判断 |
|---|---|---|
| SearXNG | 官方容器、JSON Search API | 优先继续验证的搜索后端；不负责完整研究写作 |
| GPT Researcher | 官方 GPTR MCP + 正式 retriever/LLM 配置 | 协议和免费检索配置可用，整套研究收益尚未证明 |
| OpenSERP | 官方服务 API/CLI、官方独立 MCP | 入口完整，本机结果更慢且有相关性/URL问题，暂不优先 |
| DDGS | 官方 Python API、HTTP API/MCP | 轻便，但本机 auto 4/6 超时，当前出口不宜优先 |
| Vane（原 Perplexica） | 官方完整应用和 /api/search | 仅源码审查：取消未传研究、异步异常终态缺口与既往痛点重合，暂未部署 |

源码依据：Vane API route 启动 searchAsync 没有 await/catch，断流只移除 listeners；SearXNG 健康字段在其 wrapper 被丢弃。speed/balanced 主要使用摘要，quality 才挑最多 3 页抽正文。官方 issue #1197 有相关异常挂起报告，但不能外推所有模式或当前每轮都失败。主仓维护、MCP 子仓维护、安装兼容与真实结果分别判断，不凭 stars 当可靠性证明。

其他项目：Whoogle 官方 README 已宣布停止维护/不能继续使用；Stract 已归档；Mwmbl、Marginalia 有独立索引但覆盖或定位不同，不作为通用商业搜索等价替代。Jina 的开源 MCP 不等于其云搜索/Reader 服务本身完整开源免费。全量自托管 Firecrawl 的搜索可以接 SearXNG/DDG，但不会凭空多一个独立搜索索引；单文件 Firecrawl Local 与全量服务不要混称。

资源仅有快照：SearXNG 容器约 113.4 MiB（不含 Docker Desktop VM），GPTR 某次研究进程树工作集约 118 MiB（不含远端 DS 模型）。这不是同任务同步采样峰值或整机占用。GPTR 安装环境解析约 233 个依赖，已冻结实际清单；不把部署下载时间混入单次研究时间。

## 版本、证据与后续边界

- 产品工作树基于 `11e28053`；本轮未改 TS/产品配置。浏览器 6 个已有 C++ dirty 文件属于既有工作，未触碰。隔离页面使用当前 dist，不冒充新 Chromium 原生侧栏构建验收。
- SearXNG：`2026.11.23-a7163d091`，镜像 digest `sha256:a7fc607aa6723f5a8982105bcc5ffba4d1b9fc7c6922a31a88d6e4cba49ef12a`。
- OpenSERP：0.8.20；DDGS：9.16.1。
- GPTR：gpt-researcher 0.17.0、FastMCP 3.4.11；MCP 仓库 `63884773685b1f12c7f0d9e283b3d71a5b9b5fda`，实际依赖见 freeze。不能将网页提示的更新版本与本轮安装版本混同。
- 所有测试与原始数据：`.artifacts/search-research-20261124/`。`summary.json` 是接口预检；`ui-summary.json` 是完整任务计量；`ui-1795497930128/results.json`、`ui-1795498405474/results.json` 是正式 9 轮。
- 本轮模型和测试进程已退出，隔离 SearXNG 容器经 ID/标签核对后停止；下载缓存及结果保留，不继续占用后台研究服务。实际 dist 和浏览器 SHA256 另存 `build-identity.json`。
- GPTR 直接研究：`gptr-research-preflight.json`；取消复测：`gptr-preflight.json`；独立审查和逐日数值审计在 `independent-review/`。
- 本轮只记录大回执预算缺口，不趁搜索调研改压缩策略。后续若修，按统一内容预算和官方工具 offload/上下文机制研究，不按 NOAA、某个题号或单站格式做特例。
- 当前没有证据要求整体替换 Exa，也没有理由为“完整框架”强行采用 GPTR。下一阶段若继续，应让 SearXNG 与现有路线在更多中文、时效、多条件、失败收尾样本中同题复跑，先验证用户任务收益，再定部署；不先扩一套调度框架。

## 官方来源

- [SearXNG 正式搜索 API](https://docs.searxng.org/dev/search_api.html)、[官方容器部署](https://docs.searxng.org/admin/installation-docker.html)
- [GPT Researcher 官方 MCP](https://github.com/assafelovic/gptr-mcp)、[LLM 配置](https://docs.gptr.dev/docs/gpt-researcher/llms)、[研究配置与 context filter](https://docs.gptr.dev/docs/gpt-researcher/gptr/config)
- [FastMCP 官方 CLI 启动已有实例](https://gofastmcp.com/docs/deployment/running-server)
- [OpenSERP 官方服务](https://github.com/karust/openserp)、[官方 MCP](https://github.com/openserpapi/mcp)
- [DDGS 官方项目](https://github.com/deedy5/ddgs)
- [Vane 固定源码 API](https://github.com/ItzCrazyKns/Vane/blob/348feca3e378fb4157b217724ed508dc707f853f/src/app/api/search/route.ts)、[官方异常报告 #1197](https://github.com/ItzCrazyKns/Vane/issues/1197)

源码下载 URL、固定 SHA、校验摘要分别在 source-manifest.json / extra-source-manifest.json / gptr-source-manifest.json，独立审查没有替代主流程的实际模型证据。
