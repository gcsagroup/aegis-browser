# DSF 本地搜索调研复核：可采纳内容与需更正的结论

日期：2026-11-24。来源：用户指定的 `C:/Users/admin/WorkBuddy/2026-11-24-15-23-03/searxng-stack/调研-本地可部署搜索引擎选型.md` 及附带配置/客户端。文档是研究材料，不是修改授权；本轮没有修改用户文件、产品代码、搜索配置或官方包。

> 后续已收口：下文“递归 deep 实测为 0”是发现模式错误时的阶段记录。其后显式补测 1 道原题，15 分钟仍无最终交付；用户决定保留 Exa、停止候选测试，并将普通搜索总上限定为一分钟（尚未实施）。现有链路与未接入原型的缺口区分、23 项定向回归和补测证据见[收口记录](2026-11-24-search-boundary-closeout.zh-CN.md)。

## 结论

**有帮助，尤其是 GPT Researcher 模式检查和 SearXNG 可用引擎线索；但几项根因判断与当前源码/实测冲突，不能整份照搬。** 主流程和独立审查者均回到实际固定包及 journal 核对，不将另一 Agent 的结论当事实。

| 内容 | 复核结论 | 处置 |
|---|---|---|
| SearXNG 本地部署仍依赖上游 | 正确。当前本机 limiter=false；上游拒绝、验证码、冷却与后续网络超时应分开 | 保留分层说明，不把本机部署称为离线全网检索 |
| Brave、Google CSE、Sogou、360 在本机可用 | 新的有用线索，但该目录未找到对应原始查询/JSON/日志。当前 Aegis 测试未覆盖该指定组合，官方默认 brave 还是 disabled | 可做后续有界预检，不能据文字宣称已经恢复，也不能回填现有通过率 |
| GPTR 应核对 report_type | 关键有效提醒。发现我们此前直接测的 MCP 同名工具仍走默认 research_report，未启用递归 deep | 已更正两份本方报告，递归 deep 的有效实测数量为 0 |
| 4get 有官方 JSON API | 已核官方 api.txt，确有 /api/v1/web、status、npt 契约，项目定位仍是搜索代理 | 新增备选线索；尚未部署实测，不证明比 SearXNG/Exa 更好 |
| OpenSERP 无多引擎聚合/引擎超时 | 错误。固定 0.8.20 有 /mega/search，balanced 并行多引擎并合并，配置含 mega_timeout；我们的真实回执有多个 responded/failed 引擎 | 不采用其单引擎归因；不据此解释 5 分钟无最终交付 |
| 给 SearXNG 加代理/缩短冷却就能回到 3/3 | 没有实验支持的保证。缩短本地暂停不代表上游已解除阻断；新出口可能改变可用性，但收益未知 | 不直接改冷却、不加重试绕圈；先观测合法配置下实际返回 |
| 必须自己写停止/预算，DeerFlow/MiroFlow 完全不能接 | 结论过绝对。它们不能直接冒充 SearchProvider；独立研究服务仍可通过既有 API/MCP 交付研究结果。是否适用需验证职责、停止、资料范围和成本 | 继续优先复用完整现成能力，不把调研直接变成新自研运行状态机 |

## GPTR：三个不同的“deep/fast”不能混用

实际调用链来自固定 `gptr-mcp` commit `63884773685b1f12c7f0d9e283b3d71a5b9b5fda` 和本机安装 `gpt-researcher 0.17.0`：

1. 外层 DSH 可见 MCP 工具 `quick_search`、`deep_research`、`write_report` 等。自然任务选择哪个工具，是外层模型决策；7 次有效自然任务没有调用后两者。
2. 单独调用的 `deep_research(query)` 在 `gptr-mcp/server.py:112` 实际执行 `GPTResearcher(query)`，:116 调用 conduct_research。
3. 安装包 `agent.py:58` 默认 report_type=ReportType.ResearchReport.value；`utils/enum.py:21` 为 research_report，:27 的 DeepResearch 才是 deep。
4. `agent.py:198` 仅在 report_type==deep 时创建 DeepResearchSkill，:373—375 才走递归研究；默认普通流程走 ResearchConductor。因此“2/5 课”仍是实际失败结果，但只属于本次默认研究/报告配置，不能归到未启用的递归模式。
5. `MCP_STRATEGY=fast` 管的是 GPTR 内部消费 MCP retriever 时，原始查询调用一次并缓存，还是每个子查询都调用。`skills/researcher.py:336—370` 明确先检查 mcp_retrievers；它不控制外层 DSH 选择 quick_search/deep_research。不能因为变量也叫 fast 就认作元凶。
6. 本方 `probe-gptr.mjs:18` 与续跑配置明确设置 RETRIEVER=searx、SEARX_URL；不能猜测未配置而使用 Tavily。searx 属于有效内置 retriever，未见网络失败后自动切到 Tavily 的路径。

另外，当前枚举不把 deep_research 当作 report_type=deep 的别名；递归查询 breadth=3 也不等于最多只能找到三门课程。先前没有进入递归模式，更不能用该参数解释 2/5。

官方依据：[递归 Deep Research 的显式 report_type="deep"](https://docs.gptr.dev/docs/gpt-researcher/gptr/deep_research)、[固定 MCP 实现](https://github.com/assafelovic/gptr-mcp/blob/63884773685b1f12c7f0d9e283b3d71a5b9b5fda/server.py)。官方文档的广度示例与当前安装默认值存在差异，版本事实以上述实际安装源码为准。本轮只核实合同，没有新跑模型来弥补这一覆盖缺口。

独立逐行证据：`.artifacts/search-research-20261124/independent-review/dsf-gptr-contract-check.json` 及中文记录。

## 附带客户端：研究原型尚不适合直接接入

使用 code-review-and-quality 的正确性、职责、错误路径和性能检查，限定审查 `searxng_client.py` 的实际边界。未执行该文件、未运行网络请求，也没有把下述上界当实测时延。

- **需要处理：没有整次查询截止或外部取消。** 默认 timeout=6 秒；search 会先全引擎一次，再逐个四引擎补试；每个 _fetch 最多两次，并有 1 秒间隔。全部超时的理论等待接近 5×(6+1+6)=65 秒，实际 DNS/底层行为还可能影响上界，不能说发现层已受 4 秒总限时约束。
- **需要处理：吞掉了失败语义。** _fetch 把 HTTP/解析/网络错误统一变成 None，_normalize 只保留 results；上游 unresponsive_engines 等状态未输出给消费者。当前 Aegis 的 SearchResult.notices 已能携带这类信息，原型不能无声替代它。
- **职责与可读性：** 找链接、规范化和 TTL 缓存的分工容易理解；但缓存、引擎补试和重试是否需要在外层再建一份，须先核对 SearXNG/现有 Provider 的能力，不直接叠加调度。
- **来源边界：** 搜索摘要仍不是正文；产品接入须继续经过现有 URL/输出校验和取消合同。本次没有将此客户端接入 DSH，未产生新的授权或正文读取路径。

没有提供测试文件，也没有产品接入调用方，所以本轮不以修改第三方原型来制造回归通过。可采纳的是其研究线索，非宣告该代码已经可合入。

## 对 Aegis 的实际意义

本阶段 29 轮结果和限流观察继续有效，变化在解释范围：只能评价已经跑过的配置，不能把默认两路来源受阻外推成 SearXNG 全部引擎失效，也不能把默认 GPTR 研究模式当成递归 deep 已验收。

最有价值的后续验证应收窄为两项：拿到 DSF 可用引擎组合的实际回执；按官方明确 deep 入口在健康检索源下验证 GPTR 完整模式。两项都不需要先重写 Aegis 的 Agent 循环。正式采用之前仍要核实停止、真实终态、证据范围与交付，而不是凭架构图或配置名下结论。

已核官方资料：[SearXNG 搜索/引擎参数](https://docs.searxng.org/dev/search_api.html)、[4get API 契约](https://git.lolcat.ca/lolcat/4get/raw/branch/master/api.txt)、[OpenSERP 0.8.20 聚合实现说明](https://github.com/karust/openserp/blob/v0.8.20/README.md#usage)。未采用二手、出处不明的 RustXNG 参数或模型性能保证。
