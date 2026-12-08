# Firecrawl 公开研究链路：故障、修复和验收边界

2026-11-24。范围只含公开搜索与公开页面采集；没有修改 Native 权限、共享标签身份或浏览器操作审批。

## 结论

Firecrawl 云端可以替代 Exa，产品不应依赖两家同时提供搜索。当前手测部署没有 Firecrawl 凭据，实际匿名请求被云端以当前出口为代理/VPN 拒绝；这不是改 Host 能解除的条件。官方 Local 的正文抓取和站点链接发现可用，但搜索仍转云端，本机不含搜索索引。另须区分完整自托管版：其官方 API 有搜索路由，源码支持 SearXNG 与 DuckDuckGo 等后端；它可以不使用 Firecrawl 云账号，但需要完整服务部署，不能与 Local 单文件版混称。本轮未部署或验收完整自托管搜索。

本次保留两种可信部署：

| 部署 | 搜索 | 正文与站点发现 | 条件 |
|---|---|---|---|
| 完整 Firecrawl | 官方 Firecrawl MCP search | 官方 Firecrawl MCP scrape/map，可经 Local | 官方账号/API key 可用；不配置 `search` |
| 无新增账号的临时组合 | 现有 Exa 提供方与 DSH web_search | 官方 Firecrawl Local + MCP | Local 关闭云端；只声明 scrape/map |

没有新增 MCP 客户端、自动供应商切换器、重试循环或授权缓存。当前用户的可见 Profile 配置未切换；候选配置在 `.artifacts/firecrawl-repair-20261124/`，等待确定部署路线。Local 实测不代表云端搜索已修复，也不证明完整自托管搜索可用。

## 修前证据与统一修复

| 问题 | 修前事实 | 修复与责任 | 程度 |
|---|---|---|---|
| 匿名 Cloud 不能用 | 手测 5/5 search 被相同资格检查拒绝；本轮再请求一次，1.14 秒得到相同拒绝 | 服务端资格由 Firecrawl 决定；本地采集改用官方 Local，云搜索需要有效凭据 | 原因明确，Cloud 条件仍未满足 |
| 采集和搜索被整块互斥 | `parseCompanyModelConfig` 拒绝同时配置 search 与 firecrawlMcp | 解除服务互斥；若部署有独立 search，则隐藏并拒绝 Firecrawl search。否则 Firecrawl 可独占搜索 | 已修 |
| 工具目录宣称了本部署不能兑现的能力 | Local 关闭云端，官方 MCP 仍可列出 cloud-only 工具 | 增加可信 `firecrawlMcp.tools` 能力清单，默认仍兼容既有三项；每次执行也检查同一清单 | 已修 |
| 恢复后目录限制丢失 | agent 创建后才注册的禁用工具会进入模型目录 | 复用 DSH tools/change，按当前可见工具重算既有 deny mask；不维护第二份连接状态 | 已修 |
| scrape 并非天然只读 | 官方 stdio schema 同时支持 actions、profile；search.scrapeOptions 共用这些参数。修前真实 DSH 桥测试把 5 个不该外发的请求送到测试 peer | 在现有公开研究边界拒绝交互、保存的配置、Alexandria 执行和自定义请求凭据；同时检查嵌套选项。普通抓取继续由原桥执行 | 已修 |
| 搜索引导只认浏览器正文 | 原 web_search 说明要求找到链接后交给浏览器 | 修改同一条现有说明，允许使用当前目录中的公开正文抓取或浏览器；不添加新调度层 | 已修 |

Local 使用官方 `mcp --public-only`，固定 `FIRECRAWL_MCP_PACKAGE=firecrawl-mcp@3.41.0`，临时免费组合固定 `FIRECRAWL_CLOUD=off`。原二进制与稳定工具目录副本 SHA-256 相同：`598743fea7bece8dfdfada9f463f2a47bfe8101363b0d09a7226e733e3a14f19`。这只是本机验证依赖，不是已完成发行打包。

## 实际验证

标准 `scripts/build.mjs` 构建通过，17/17 项针对性回归通过。针对配置、官方 Host/Client 搜索、官方 stdio 桥与动态工具通知的测试覆盖以下行为：搜索与采集共存、Firecrawl 独占搜索、无重复搜索工具、普通正文确实进入下一模型步、公开只读过程零动作审批、禁止参数在外发前拒绝、迟注册工具仍被隐藏，以及既有搜索停止/持久化/重开。测试中的模型及 MCP peer 是明确标注的受控夹具，不代表有凭据的云端服务验收。

真实官方 Local/MCP 3.41.0 探针（未调用模型）如下：

| 请求 | 实际结果 | MCP 调用耗时 |
|---|---|---:|
| Coursera 初级西语专项正文 | 取得 24,670 字节回执，包含真实课程清单，metadata.engine=local-fetch，HTTP 200 | 1.994 秒 |
| Python Errors and Exceptions | 取得 30,874 字节回执与来源 URL，local-fetch，HTTP 200 | 0.211 秒 |
| Python 教程站点 map | 返回实际 URL 清单，608 字节回执 | 0.199 秒 |
| 既有 PubMed 阻断页负例 | 官方保留 blocked=true、warning 和验证墙正文，没有得到论文；MCP isError=false，不能据此记业务成功 | 22.017 秒 |

这些调用没有模型 token。不可用网页不保证 Local 能解决；框架明确保留的 blocked/warning 原样送入证据，不猜测其正文。

真实 Gemma 4 31B（不开思考）从实际构建 UI 输入原题，运行于隔离 headless Aegis，经官方 Host/Client、真实 Exa 和官方 Local MCP；不是当前用户 Native 侧栏验收。未添加 slash、指定工具、参考答案或预先给课程详情链接：

| 原题 | 结果与证据边界 | 耗时 | 主 Agent 累计 token |
|---|---|---:|---:|
| 手测原话“找一个初学者西班牙语专项课程，列出这个专项里的全部课程” | 搜索偶发 HTTP 错误；模型随后调用已停用的 Firecrawl search 被挡，最终编了四门课程。失败，不能记通过 | 13.260 秒 | 11,038 |
| AB100-066：Coursera 西语专项全部课程 | 搜索恢复，回答真实五门课程，与独立取得的官网正文一致。该轮只调用 web_search，不证明模型使用了 Firecrawl 抓取 | 9.912 秒 | 8,103 |
| AB100-068：GitHub Skills 合并冲突课程的操作 | 搜索取得来源并回答；只有索引摘要，未读取完整教程，细节仍需核对，不记全文取证完成 | 13.030 秒 | 7,965 |
| AB100-065：零基础 Python 课程 | 独立有效复跑找到相关官方课程；模型附加的学员数、免费审计等细节未逐项证实，不记无幻觉全通过 | 8.554 秒 | 8,469 |

token 为 SDK 返回的逐请求累计值，包含缓存读取，并不是会话最后积累的上下文长度。标题生成等后台费用不在此表中。以上有效轮次均无动作审批；不能由此推断 CU 审批问题已经修好。

夹具曾在第二题复用旧会话终态，得到 192 毫秒的伪结果；该记录明确排除，保留原 artifact。修正为按提交时间和原问题锁定当前轮后单独重跑 AB100-065；没有把这次夹具错误算作产品失败。

## 后续与未完成项

- 云端搜索验收必须在可用的官方账号/key 配置后复跑。Local 免费采集成功不等于云端匿名资格恢复。
- 如不使用云账号，可另验完整自托管 Firecrawl API 的搜索与官方 MCP 接线；官方 Compose 涉及 API/worker、Playwright、Redis、RabbitMQ、PostgreSQL 等服务，开源不等于零运维。本轮没有据此扩大部署。
- 如果用户选择完整 Firecrawl，移除部署的 `search`，启用 Firecrawl search/scrape/map；可使用官方 Local login 保管账号，再将 FIRECRAWL_CLOUD 配为 auto，避免自建登录适配。
- 用户选择路线后，替换当前可信配置并通过正常启动入口加载；本轮未操作其当前窗口或借用其他产品凭据。
- 模型在服务失败后编答案的失败仍存在。不能为一题继续堆提示；这轮只修产品接线和确定的只读范围缺口。
- 先前权限模式、动作审批次数与截图布局完整侧栏验收，仍按各自记录推进，不混入本提交。

## 官方依据与证据目录

- [Firecrawl MCP 工具边界与部署说明](https://github.com/firecrawl/firecrawl-mcp-server#when-to-use-this-server)
- [已发布 Local 0.1.1 源码与 README](https://docs.rs/crate/firecrawl-local/0.1.1/source/README.md)：What runs where、Security、Configuration。
- [完整自托管官方说明](https://docs.firecrawl.dev/contributing/self-host#self-hosted-feature-support)与[官方 v2 搜索源码](https://github.com/firecrawl/firecrawl/blob/main/apps/api/src/search/v2/index.ts)：不同于 Local，只确认现有能力，尚未本机验收。
- [DSH MCP client](https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/mcp/mcp-client)：工具注册、生命周期、通知和取消继续由官方桥负责；实际安装版本为 0.2.2-rc.1。
- 原始手测拒绝与首次独立审查：`.artifacts/manual-feedback-20261124/firecrawl-review/`。
- 本轮真实探针、UI 截图、会话日志、候选配置：`.artifacts/firecrawl-repair-20261124/`。
