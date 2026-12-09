# Services-only 部署入口：实施独立审查 B

2026-11-27，`tool_loop_plan_review`。结论：**当前三文件源码符合已审窄方案，未发现遗留实施阻断；不需要新增 Native/SDK 通道、模型 bootstrap、配置库或执行引擎。** 本结论限于源码和测试断言审查，构建与测试尚未在本审查中验证，不代表新版内网包已可交付。

本次逐处对照 `.artifacts/deployment-pilot-20261127/source-before/` 的 company-model.ts、server/main.ts 和原 server-main.test.ts，并完整读取新 deployment-config.ts、8 项 deployment-config.test.ts；复核既有 Host 空选择、设置/凭据/CAS、模型 Send gate、服务 parser 与启动诊断边界。没有运行构建、测试、Host、服务、浏览器或模型，没有改产品和测试。

## 实际改动及事实归属

- **company-model.ts 仍负责 legacy 公司部署。** 三项服务的原表达式按原顺序提取为 parseAssistantServices/assistantServiceOptions：缺省 undefined 仍省略，显式 null 仍进入原叶 parser 拒绝；search 仍由 createSearchProvider 变成实际 Host provider，Firecrawl/documentResearch 仍传原已验证对象。公司根字段白名单、URL/认证/模型/容量/thinking、Playwright 验证、alternatives 处理、company provider 安装闭包和 compaction policies 均未改。顶层 parsed config 及原叶值的冻结/复制边界保留。
- **deployment-config.ts 只做可信文件分流和装配。** 无 own mode 的值仍交原 parseCompanyModelConfig；显式未知 mode 拒绝。services-only 只接 mode/search/firecrawlMcp/documentResearch，混入公司或 Playwright 字段拒绝，不把旧坏文件降级成服务模式。服务模式的 options 仅 dataRoot、原产品 contextualTitles 与显式三项服务，不设 model/prepare，不安装 aegis-company，不生成 modelPolicies、Key、默认搜索或可执行浏览器能力。
- **main.ts 保留 Native 的原配置路径与运行生命周期。** 原 --model-config 仍是唯一文件入口；Native 的可信路径/stdio/capability/parent-watch/readiness/shutdown 不变。configuration 阶段只 read/JSON.parse/parse DTO；host 阶段且 !stopRequested 内才装配服务工厂和可信 endpoint，随后由唯一 hostOptions 同时供 startAssistantHost 与 listener 的 playwrightWorkspace 判定。无配置文件仍为原 {dataRoot} 模式。

没有公司 seed 依赖的 Host、官方 settings/credentials、用户 adapter 与 Client Send gate 已存在，所以这三项新增只是产品部署 JSON 的窄适配。新文件经由 company-model 导入现有函数会加载其定义，但不调用 company 的 prepare/安装闭包，不等于安装或启用公司路由。legacy 公司 Gemma 入口继续保留，服务模式也不会删除旧 Profile 的公司默认、用户 Key 或历史。

## 审中发现及修正

首版 main 在 configuration/config-ready 前调用 deploymentHostOptions，因而将 createSearchProvider 工厂从旧 host 阶段提前；若工厂异常，诊断 phase 可能改变，停止后也多做一次工厂创建。当前合法配置与正常 Node 下未观察到实际坏路径，审查时明确为精确语义差异，未捏造成产品失败。

根随后收紧为当前代码：先完成解析并记录 config-ready，再进入 host phase；!stopRequested 内装配最终 options。已独立重读修正。因此文件缺失/访问拒绝/无效模式或叶值仍属原 configuration 安全错误分类；工厂及 Host 失败留在 host 分类，listener/readiness 分类不变。新旧配置异常的原始 message、配置路径、URL、Key 仍不进入 startupDiagnostic 输出。

另确认 inherited 边界：旧 alternatives 禁止 search/documentResearch/Playwright，但未禁止 firecrawlMcp，递归 parser 可以接受该字段；实际顶层服务不会被 alternative 覆写。这次实际 diff 没有顺手改变这个旧接受集合，也没有扩大其执行能力。它不是本轮新缺陷，不借本次配置拆分修复。

## 测试断言审查与尚缺证据

已完整读新增 8 项测试，覆盖：裸新模式不合成模型或服务；三叶 parser 和 Host options 类型及调用者后改不污染；严格 mode/混合字段/PW 拒绝；null 与非法叶值拒绝；legacy 路由/公司 policies/PW 保留；旧坏文件不降级；fresh 无 seed Host 经真实 settings/credentials 和官方 Client 使用受控 loopback 用户路由；同 SID 冷重开不重放；旧公司默认保留到用户显式修复。

其中用户路由用真实本地 HTTP/SSE 和 TEST_ONLY Key，不安装 dummy company adapter；实际请求检查 web_search schema，并确认未配置 Firecrawl 时不凭空出现工具。测试将 contextualTitles/skills 关闭以隔离目标；不能把这个受控模型结果记为真实云模型验收。没有改现有 settings revision/CAS 实现，既有冲突与 Key 回归仍应保持。

server-main.test.ts 原启动、EPERM parent probe、安全诊断与 ready 冲突断言保留，新增无 seed + 显式 Exa 的编译 main 分支，以及 unknown-mode/mixed-mode 的 MODEL_CONFIG_INVALID、安全输出与无 ready 断言。这证明目标设计了真实 main 子进程路径；**源码存在不等于已经跑过**。

本轮没有新模式实际 Firecrawl MCP peer 的端到端 schema 证明：当前新测试只核三叶的配置/装配，fresh Host 集成主要证明搜索和用户模型路径；旧 firecrawl-host 用例可复用为执行机制回归，但不能冒称新包服务已就绪。后续包验收须在新 Profile 实看允许的 scrape/map schemas、实际公开读取与搜索结果。failOnStartupError=false 使 Host ready 与 MCP 工具可用不是同一事实。documentResearch 的显式 provider/model/backendModel 映射也不会自动匹配未来随机用户 provider ID，本轮没有增加动态绑定能力。

尚未验证构建/测试结果、候选包身份、新 Native 窗口添加/发现/测试/保存用户 Key、真实服务/真实模型及冷重开。旧包与旧 Profile 不应为了本轮通过而被覆盖或自动清理。

## 实际核读源码身份

| 文件 | SHA-256 |
| --- | --- |
| source-before/company-model.ts | EDBAA935F33F82F6081010D16C7FED91D695B6367C22AC33993770BE0E33E489 |
| source-before/server/main.ts | 2A471BE8802760E32EE48E12BE2FAD7ACD818FDC78DC56335D3B5620943ADC15 |
| src/host/company-model.ts | 2106470786604F6D644B31D745BCF71ECBF8FBD4B8CB8E9D0BD5B182D01C6E8F |
| src/host/deployment-config.ts | 6FBFC6C99543BD5ECD367AD9153B700E47BB782A8C8355C944669EAA53CCCCE5 |
| src/server/main.ts（阶段修正后） | A76D04C2868816681A62037E72E9647310974F1F8DB2691789BA0E0742895535 |
| tests/deployment-config.test.ts | B84AFE2AB4B50AB92AA85297336833EF7A75C79C88AAF602EA8DDCD7EF964144 |
| tests/server-main.test.ts | 3FFEEAFD135149BCECD82C912C42705D58C1F0330E069C9468093097A6704F02 |

## 后续验证补记

独立读取后续原日志：首批 `tests-1.log` 为26项中25过/1失败；最后 `final-target-tests.log` 为新增部署8项全过、无 fail/cancel/skip，退出记录 `final-target.exit.json` 的 build=0/tests=0 表示两步退出码。没有把它写成重跑26/26。原冷附着失败通过测试 Client 显式 refresh 官方会话目录、等待已知 SID 基线后 retain 修正；原正式调用/Key/冷不重放断言保留，未改产品迎合它。最终测试文件 SHA 为 `c1d940c825d31d7e009ad05316c548294573da3b722bcbfac00f043e297d0da4`。

随后实际包 Host 的 registered 与 official step-admitted 两层 schema 检查均有原 exit0：fresh无seed与真实已保存用户route都保留 web_search、仅允许 scrape/map，没有公司seed或额外 Firecrawl search，未发模型轮次。真实包运行时配置qa3、四轮DS/搜索/冷重开及仍失败的公开抓取，已在 `2026-11-27-package-startup-boundaries-review-b.zh-CN.md` 文末分层审查，不外推普通窗口。冻结210条源码及8项UI/51项formal当前哈希核对无漂移，delta仍是3生产/2测试。
