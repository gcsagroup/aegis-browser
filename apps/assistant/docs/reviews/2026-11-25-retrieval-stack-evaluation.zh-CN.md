# 搜索与正文读取：Local 限制、超时诊断和有无对照

核对日期：2026-11-25。延续[读取失败与插话修复](2026-11-25-read-interruption-repair.zh-CN.md)。本轮未修改生产运行逻辑或默认配置；新增的是可选手工诊断、对照题和证据记录。

结论：Firecrawl Local 可用，不需要为了本地抓取购买 Firecrawl Key；它有目标网站、浏览器、格式和本机容量限制。独立正文读取能力有价值，但 Firecrawl 不是唯一实现。当前 Exa Fetch 的组件试验可用，尚未接入 Aegis 产品链路。

时间政策与验收方法的后续澄清：见[官方超时/重试建议与验收清单](2026-11-25-research-timeouts-and-acceptance.zh-CN.md)。本文件的 60 秒是当时配置事实，不是行业统一标准，也不代表用户已明确要求把最终答案生成一并纳入该时限。

后续已按用户授权[撤除自建整轮截止并复用官方请求恢复](2026-11-25-official-request-recovery.zh-CN.md)。本文件下文的对照预算与产品策略保留为当时记录，不代表新版本仍执行该整轮时限。

## 实际公开研究流程

LLM 调用产品 `web_search({query})`；Host 的 Exa gateway 向固定 `web_search_advanced_exa` 发单条查询，使用 lite/highlights、关闭生成式 summary，当前一次最多 5 条结果。Host 交给模型的是 URL、标题及每条最多 800 字符的索引摘录，不是各网站全文。

LLM 判断资料是否足够：可直接依据这些摘录回答，也可继续改写查询；需要页面细节时，另调 `firecrawl_scrape({url,...})`。在上述 Local 配置中，本机 HTTP/Chrome 负责取得页面，Local 清理成 markdown 等格式，MCP/Host 把内容及 metadata/warning 送回模型，模型再组织回答和引用。给了直接 URL 时，可以跳过搜索。**不是 Exa 自动把整批结果交给 Firecrawl，也不是每次回答一定经过正文抓取。**

这是一般公开研究路径；共享标签页读取、登录态和网页操作另走已授权的浏览器能力。它们不由 Firecrawl 接管。具体依据：`src/host/search-tool.ts`、`src/search/exa-gateway.ts`、`src/search/types.ts`、`src/host/firecrawl.ts`。

## 先纠正配置身份

先前若干轮测试误用了 `acceptance-20261124/gemma26-firecrawl-playwright.json`：它启动本地 `firecrawl-mcp@3.41.0`，但后端是默认 Firecrawl Cloud，且没有 Key。该路径收到 IP 资格拒绝。**不能把这个拒绝算作 Local 失败，也不能据此说 Firecrawl 整体不可用。**

原有 `firecrawl-repair-20261124/candidate-local-plus-search.json` 才是本轮 Local 对照所用配置：

- `firecrawl-local.exe` 0.1.1，`mcp --public-only`。
- `FIRECRAWL_CLOUD=off`，`FIRECRAWL_MCP_PACKAGE=firecrawl-mcp@3.41.0`。
- 只开放 `firecrawl_scrape`、`firecrawl_map`；搜索由原 Exa gateway 负责。
- 不自动借用 CodeBuddy、WorkBuddy 或其他产品的 Key。

Local 二进制 SHA256：`598743FEA7BECE8DFDFADA9F463F2A47BFE8101363B0D09A7226E733E3A14F19`。`--version` 实际返回 `firecrawl-local 0.1.1`。Cargo 本地注册表保留同版本发布源码，路径为 `C:/Users/admin/.cargo/registry/src/index.crates.io-1949cf8c6b5b557f/firecrawl-local-0.1.1/`。其中 `.cargo_vcs_info.json` 记录提交 `7c16513e6ada9df5d9a6cfa6a1a1cfda3c841f9d`、`dirty=true`：只能将提交用于追溯，不能说发布源码逐字等于该 Git 提交。下列实现数字来自发布的 0.1.1 源码，不直接套用 main 分支。

## Local 0.1.1 的限制

| 边界 | 核实结果及影响 | 依据 |
| --- | --- | --- |
| 云端额度 | 现有 CLI/MCP 抓取入口中，`off` 时本地 scrape/map/crawl 不走 Firecrawl Cloud，不消耗其云端积分、匿名日额度或账号 RPM。不是“无限访问所有网站”，也不是对第三方任意库调用设置进程级网络防火墙 | `cloud.rs` 的 `allows`、`scrape_with_fallback`；`serve.rs` 路由 |
| 默认转云 | 未设值默认 `auto`；搜索、受阻页回退及其他云能力可能请求 Cloud。`off` 拒绝云路由并关闭受阻页回退；单独执行 `login` 仍是云登录动作 | `cloud.rs:292,394,650`；官方 Local 文档 |
| 搜索索引 | Local 没有本机全网搜索索引。关闭 Cloud 后，其 Firecrawl search 不可用；当前组合由 Exa 搜索，不受这一能力缺口影响 | `cloud.rs:532`；候选配置与 Exa gateway |
| 目标站策略 | 本机出口依旧可能被目标站限流、拒绝或要求验证码/登录。内置 Chrome 不保证解除验证；不是加一个 Firecrawl Key 就改变本地请求的目标站待遇 | `cloud.rs` blocked 判定；PubMed 实际回执 |
| 浏览器及登录 | JS 渲染需要已安装的 Chrome/Chromium；启动时新建临时 profile，同 Engine 复用，不继承 Aegis/日常 Chrome 的登录态。headers 只传给普通 HTTP fetch，当前 render 不传；Aegis 公开读取策略拒绝自定义 headers、profile、actions | `browser.rs:284-305`；`ScrapeOptions`；`src/host/firecrawl.ts` |
| 输出格式 | 支持 markdown/html/rawHtml/links，截图需要 Chrome；`json`、`summary` 等未知格式跳过并返回 warning。未知选项接受后忽略，不能把 API 字段能传入当作功能已实现；actions 不在 Local 支持的参数集合 | `scrape.rs:18-93,568` |
| 扫描文档 | PDF/Office 可本地解析，但没有 OCR；扫描 PDF 会提示相应页面文字缺失 | `documents.rs`；`scrape.rs:435` |
| 下载体积 | 普通 HTTP fetch 响应体上限 **32 MiB**、HTTP 重定向上限 **10**。这是该 fetch 路径的限制，不声称所有 Chrome 子资源也套同一大小上限 | `fetch.rs:27-28,241-250` |
| 超时 | 单次 HTTP fetch 默认 **30 秒**；需要浏览器时可另跑一次渲染。排队、启动 Chrome、创建页面和解析不全部包含在同一个总时钟内；不能说“一次 scrape 最多 30 秒” | `scrape.rs:349,378,616`；`browser.rs:345-360` |
| 并发与资源 | 每个 Engine 的浏览器槽位 **6**，HTML 解析槽位取可用 CPU 数。crawl 默认并发 **8**、可设 **1–64**，有 delay 时变成串行；batch 默认 **16**、可设 **1–128**。这些是实现容量控制，不是付费套餐限流 | `scrape.rs:262-274`；`crawl.rs:319-330`；`serve.rs:542-547` |
| 批量任务与发现 | crawl 默认上限 100 页；map 默认 5,000、最高 100,000 个 URL，但只依据 sitemap 与入口页链接，不保证发现全站。服务端 crawl/batch 作业驻内存、从创建起 1 小时过期，重启不保留；过期清理由作业访问/创建触发 | `crawl.rs` 默认值与 map；`serve.rs:37,367-408` |
| 启动依赖 | MCP 还需 Node 22+ / npx。首次安装或解析 MCP 包可能访问 npm；`CLOUD=off` 只关闭 Firecrawl Cloud，不等于不访问互联网。目标网页仍要联网 | `main.rs:180-238`；官方 Local 文档 |

当前产品另加：public-only 地址策略、只读工具白名单、map 最多 100 个 URL、Firecrawl 文本回执约 120,000 字节前缀及截断提示、单工具 60 秒等待、公开研究轮次 60 秒预算（首次公开工具时启用定时器，剩余额度从该轮起点计算）。这些是 Aegis 的配置/策略，不能算成 Local 组件的商业限制。停止接收回执也不等于已经证明所有下游物理请求停止。

另一个边界：Local 对验证码页可返回 `blocked=true`，同时 MCP `isError=false`。当前公开读取回执的 `returned` 只表示工具返回了资料，**不是正文已读成功证明**；模型还须遵守已有 policy，识别正文、blocked/warning、验证码和截断。本轮未新增将所有受阻内容归一化为正式失败的机制，也未证明所有验证墙都能被自动识别。

## Local 实测，不用 Cloud 失败代替

example.com 健康探针：01:57:38Z，MCP 连接 8.177 秒、总计 9.124 秒，标题正文实际返回。此后顺序做了四个 URL 的组件对照，没有并发冲击提供方。

| URL | Local 实际返回 | Local 用时 | 匿名 Exa Fetch 实际返回 / 用时 |
| --- | --- | --- | --- |
| Python errors 文档 | `local-fetch`、HTTP 200，27,896 字符 markdown；包含文末 add_note 和准确循环模板 | 0.856 秒 | 22,833 字符文本，两个字段均有 / 0.391 秒 |
| Coursera 西语五课 | `local-fetch`、200，20,969 字符 markdown；五门完整课程名 | 2.031 秒 | 7,660 字符文本；五门完整课程名 / 0.359 秒 |
| quotes.toscrape.com/js/ | `local-browser`、200，1,525 字符 markdown；十条引文实际出现 | 12.003 秒 | 1,210 字符文本，有十条引文 / 0.247 秒 |
| PubMed 38177590 | `local-browser`、203、`blocked=true`，187 字符验证墙；**没有取得目标正文** | 17.710 秒 | 5,939 字符，匹配真实文献标题/摘要与引用信息 / 1.169 秒；不是论文全文 |

上述用时是单次组件调用，不含完整模型回答。Exa 回执未给出缓存/抓取新鲜度或渲染方式，不能因它很快就断言实时执行了 JS。JS 演示页本身内嵌数据，不能扩成复杂交互网站验收。Local 的实际渲染由 engine 元数据确认。序列化 MCP 文本长度和正文 markdown 长度分开计数。

组件证据：仓库根 `.artifacts/exa-firecrawl-native-20261124/retrieval-components-1795572758249/` 中的八份原始回执和 `results.json`。

## 产品有无 Firecrawl 对照

预冻结 `ablation-manifest.json`；同一 Gemma 26B、同一匿名 Exa advanced gateway、同题、独立临时 Profile、相同 60 秒公开研究预算。两边均关闭辅助标题生成，只在 B 加入 Local。实际官方 Host/Client/HTTP 和编译 UI/JSDOM 跑八轮，非原生浏览器窗口验收。

| 真实题 | A：仅 Exa Search | B：Search + Local | 逐项判断 |
| --- | --- | --- | --- |
| Exa/Firecrawl 官方职责 | 28.442 秒 | 31.358 秒 | 两边回答核心有据；B 实际没调用 Firecrawl，不能把差异算成组件收益 |
| NASA 月球页面 | 27.008 秒 | 55.658 秒 | A 摘要已有正确体积比例，模型却把宽度比说成体积比；B 直接取得 24,563 字符正文，关键内容有据。不能把 A 的全部错误归咎于缺 Firecrawl，也不能把 B 的全部时间差归咎于抓取 |
| Python 文末精确示例 | 18.307 秒 | 17.959 秒 | A 摘要截断，模型编错了循环字符串；B 取得文末正文并答对 `f'Happened in Iteration {i+1}'` |
| Coursera 五门课 | 20.226 秒 | 22.446 秒 | A 在 UC Davis 官方搜索资料中已有完整五课，清单正确；B 直接取得指定 Coursera 页面并答对。A 最终引用精确性较弱 |

八轮均有正式 completed 终态，**不等于八个答案所有字段正确**。各题只跑一组，不给通过率或性能排名。A/B 工具规划和输出长度仍有差异。前两批 identity 的 contextualTitles 标签曾错误写成 true，原件保留并各加 correction；八份正式 journal 没有 session/title，当前 runner 已修正元数据。这个记录缺口不能用后来代码替代历史源码哈希证明。

正式结果目录：`.artifacts/product-acceptance-20261125/run-1795572339920`、`run-1795572446340`、`run-1795572652276`。独立复核在 `.artifacts/exa-firecrawl-native-20261124/firecrawl-ablation-independent.zh-CN.md`。

当前 `src/search/exa-gateway.ts` 只开放 `web_search_advanced_exa`。上述 `web_fetch_exa` 另连官方 MCP 做组件试验，**尚未接入产品**。结论是“需要可靠的正文读取能力，Firecrawl 不是唯一选择”，不是“产品现在移除 Firecrawl 也完全等价”。

## 三条长时间等待的已知原因与未知原因

旧 `run-1795570308139` 的 T11/R01/R02 均为 **0 工具调用**。首个模型 attempt 等待下一条 DSH chunk 超过 60 秒，官方正常重试一次；重试尚无输出时，75 秒测试安全停止，整题约 76 秒。不能将其称为 Firecrawl/Exa 超时。

`public-research-deadline.ts` 在第一项公开工具执行前才挂总预算定时器，虽然按 turn/start 扣减额度，但零工具的首次模型等待不会触发这个定时器。因此“公开研究 60 秒预算”不构成所有零输出模型等待也一定在 60 秒内结束的证明；上述旧三条就是这一边界的实际表现。本轮只完成诊断，未声称已经修复该全程截止缺口。

已核对锁定的 `dsh-llm-pi-ai@0.2.2-rc.1`、pi-ai、OpenAI 包：60 秒看的是转换后的 DSH 事件，不是 HTTP 头、SSE 心跳或任意网络字节；120 秒 OpenAI HTTP timeout 也不是整个 SSE 总截止。旧记录缺原始流，无法区分服务排队、网络或流字段问题，不能先定罪其中之一。

新增 opt-in wire 诊断后同题新跑：T11 29.873 秒 completed、R01 32.438 秒 completed。主请求首原始字节约 0.95–2.15 秒，首 DSH 约 0.99–2.55 秒，tokenize 约 26–35 毫秒；这些样本没有发现已有有效 delta 却丢失 DSH 转换的证据。R01 此时仍选错 Cloud 配置，但回答明确正文未读到、常识另列。新成功不能解释或抹掉旧失败，也不是历史失败请求的逐字节重放。

wire 证据：`run-1795571461760`、`run-1795571550771`，以及独立报告 `model-idle-firecrawl-independent.zh-CN.md`。私有合成请求体不作为公开交付内容，不记录凭据头。

## Key 的作用边界

| 服务 | 无 Key | 注册免费 Key | 与 Local 的关系 |
| --- | --- | --- | --- |
| Firecrawl Cloud | 匿名按 IP 的每日请求/积分上限，生产具体数值未公开；当前出口实测被匿名资格检查拒绝 | 官方当前 Free 为 1,000 credits/月，scrape/search/map 各 10 RPM、浏览器并发 2；同团队 Key 共享限额 | `CLOUD=off` 的本地路由不需要这个 Key；有 Key 也不让本机请求自动继承 Cloud 网络能力 |
| Exa hosted MCP | 搜索/Fetch 可匿名，但有免费每日限制，具体数值未公开；官方提示匿名路径需要 IPv4，代理/IPv6 可能受拒绝 | Starter 当前每月 $10 免费积分；标准 Search 10 QPS，Contents 100 QPS；账号/团队额度不是无限 | 当前 Exa 仍是上游服务；Firecrawl Local 不会把 Exa 也变成本地 |

有 Key 的当前团队余额、真实套餐和目标站表现未实测；没有擅自申请或借用 Key。付费梯度的完整独立核对另见 `firecrawl-official-limits-20261125.zh-CN.md`。MCP 的匿名试用不能套用到一般需要认证的 REST API。

官方依据：[Firecrawl Local](https://docs.firecrawl.dev/quickstarts/firecrawl-local)、[0.1.1 发布包](https://crates.io/crates/firecrawl-local/0.1.1)、[Firecrawl 限流](https://docs.firecrawl.dev/rate-limits)、[Firecrawl MCP keyless](https://docs.firecrawl.dev/mcp-server/keyless)、[Exa MCP](https://exa.ai/docs/get-started/exa-mcp)、[Exa Billing](https://exa.ai/docs/admin/billing)。配额是本次核对时的官方页面值。

## 本轮验证与剩余边界

手工诊断入口按既有 `scripts/build.mjs` 构建成功；产品 A/B 和组件回执经过独立只读复核。此前 89 项自动回归属于上一阶段的生产修复，本轮没有将其重跑或冒充新变更的验证。未做新的 Chromium 编译、真实用户窗口/Bombadil 验收，未修改安装后的官方依赖。

Local 发布源码的独立核对记录：`.artifacts/exa-firecrawl-native-20261124/firecrawl-local-0.1.1-independent.zh-CN.md`。已复核禁云的正常调用入口及条件、profile 复用、仅 HTTP 传 headers 等精度边界；没有将二进制哈希一致冒充可复现构建证明。

仍未知：历史三条 idle 的底层原因、Cloud/Exa 匿名具体生产日额度、Exa Fetch 的缓存新鲜度、多站点通用成功率、Local 下游在取消后的物理终止时间。保持这些缺口，不提高超时、不新增搜索引擎、不用题目特例掩盖。
