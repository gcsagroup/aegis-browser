# 搜索边界复核与选型收口

日期：2026-11-24。用户最新决定：没有更好的就保留 Exa，不再继续折腾候选；普通搜索通常应几秒完成，最多给一分钟。

## 当前决定

- 公开搜索继续采用 Exa 路线，不将 SearXNG、OpenSERP 或 GPTR 递归研究接成新的默认路径，不再追加本轮候选实验。
- 普通搜索的产品目标为秒级反馈，整项搜索任务最多 60 秒，包括重复检索和必要补读，不是每次工具调用重新给一分钟。到期停止追加搜索，以已有证据作答或明确说明缺口，不能无限只有“正在查”。
- 深度研究不冒充普通搜索；本次 GPTR 递归配置不进入默认搜索候选。没有实现或授权新的深度研究产品入口。
- **60 秒整项任务上限是本次确认的需求，尚未在产品代码中实施或验收。** 本轮没有修改产品配置、实际启动入口或运行时架构，不声称该上限已经生效。当前 Provider 的单次截止不能替代它。

## 先区分缺口归属

此前“缺整次查询截止、取消和完整错误信息”指 DSF 的未接入 Python 原型，不代表 Aegis 正式搜索三项都没有：

| 责任方 | 接收、执行与输出 | 已核对的范围 |
|---|---|---|
| 官方 DSH Host/Client | 接收任务和停止，持有真实轮次/终态及持久事件 | 不另建取消标志、任务状态机或聊天日志库 |
| Aegis HTTP SearchProvider | 接收 SearchRequest 与 AbortSignal，执行固定提供方请求并限制正文读取，输出来源或分类错误 | providers.ts 已有默认 15 秒整次调用截止、取消、迟到回包拒绝、大小限制和类型化错误 |
| Aegis Exa MCP Gateway | 接收相同请求，经官方 SDK 连接固定工具并返回有界摘要 | SDK 首次加载、握手和调用纳入现有截止；取消信号与连接清理已有实现 |
| 官方 web 服务及 Aegis 插件 | 接收来源/错误/限制说明，形成模型结果和正式日志 | host/search.ts 传递 SearchResult.notices，失败与成功空结果分开；错误不等于原样保存敏感远端正文 |
| SearXNG 研究适配 | 仅隔离研究，接收请求/信号，返回 API 结果与上游提示 | 原 runner 已有 15 秒 signal 和 unresponsive_engines notices；不属于已发布的新提供方 |
| DSF Python 原型 | 独立、未接入 Aegis | 仍缺整项截止/外部取消，重试可能叠加约 65 秒，丢弃上游错误详情；没有修它或采用它 |

## 实际回归与证据边界

使用当前已构建产物，定向运行 search-provider、exa-gateway、search-host 三组，共 **23 项全部通过**，约 13.54 秒。覆盖取消/截止、停滞正文、迟到响应、HTTP/鉴权/限额/格式错误、失败结果持久化，以及受控 Client 点击停止向真实 pending Provider 传递取消。

这是受控模型、测试传输及 Host/Client 边界验证，不是外网稳定性、真实模型能力或 Chromium 原生侧栏验收。本轮未重新编译。日志为 `.artifacts/search-research-20261124/search-boundary-preflight.log`。

## 本次仅补的一道真实递归 deep 实验

为核实之前漏测的模式，通过官方 Python API 显式调用 GPTResearcher(report_type="deep")，输入原西语专项问题；未预给课程数、答案链接或额外工具提示，未修改官方包。

| 项目 | 实际结果 |
|---|---|
| 官方版本/模式 | gpt-researcher 0.17.0，确认创建 DeepResearchSkill，日志实际进入深度 2 和深度 1 递归 |
| 配置 | breadth=3、depth=2、concurrency=4；SearX 检索；DeepSeek Flash 4.1，关闭思考 |
| 时间 | **900.307 秒**，夹具 15 分钟总上限到期后终止独立进程树 |
| 用户交付 | 没有最终报告/课程清单，记无最终交付；不能由此说资料 0/5，也不能评五门课覆盖 |
| 已知模型调用 | 31 次均 HTTP 200 且 usage 已返回；输入 64,133、输出 22,615，合计 **86,748 token** |
| 最大单次输入 | 9,183 token；没有产品 /tokenize 附加计数请求 |
| 实际异常 | 有 SearXNG 20 秒读超时、来源 403/429、网页超时和 PDF 读取中断；未证明与此前网络问题同因 |
| 取消边界 | 验证的是夹具的进程总截止保护，**未验证 GPTR 优雅取消或 Aegis 原生侧栏停止** |
| 日志缺口 | 父 research_observer 未传给递归子研究员，SearX retriever 也未保留每引擎异常；原始日志有错误，不能声称完整结构化错误已覆盖全链路 |

实验前的新隔离 SearXNG 组合出现了非空回执，但四次请求并未实际隔离单引擎，已降级为组合可用性观察，不叫“四引擎分别通过”。Brave/360 等确有贡献，不能由非空率推出题目完成率；新实例、时间及配置同时变化，也不能证明恢复只由某个改动造成。

证据：`.artifacts/search-research-20261124/boundary-followup-1795508223046/`，其中 gptr-recursive/ 保存 execution、process-result、result、summary、原始日志和模型 usage。result.json 的 elapsedMs=524094 是最后一次进度保存的旧快照，最终时间以进程开始/结束为准。

独立复核：`independent-review/boundary-deep-followup.json` 及中文记录。与此前 29 轮自然任务扩测、初始 9 轮、默认 MCP 研究报告实验分别统计；不再追加大批样本。

测试资源已清理：本次 Python/测量进程已退出，专用 SearXNG 容器经 ID/标签核对后停止；缓存和证据保留。未动用户日常浏览器、DSF 文件或既有六个 C++ dirty 文件。
