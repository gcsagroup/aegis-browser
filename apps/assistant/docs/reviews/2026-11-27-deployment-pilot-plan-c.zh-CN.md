# 内网候选：service-only deployment 只读方案 C

结论：已有 Host、Native 启动路径和用户模型设置可直接复用；缺的是“从部署文件只装服务、不装公司模型”的配置入口。建议下一阶段增加明确 mode: "services-only" 分支，保留旧 company 配置的解析和装配合同。无需假模型、SDK 修改、另一执行引擎或 Native 新配置通道。本阶段仅交方案，先完成当前执行过程 UI 阶段收口，不实施、不构建、不运行网络。

## 已核实际调用链

1. 旧 [deployment.template.json](../../../../.artifacts/lan-pilot-20261126/portable/Aegis-Pilot-20261126/deployment.template.json) 同时放公司模型和 search/firecrawlMcp；它硬编码公司 route；新候选不默认预置此不稳定 route，legacy 公司入口仍保留。旧 [Start-Aegis.ps1:29](../../../../.artifacts/lan-pilot-20261126/portable/Aegis-Pilot-20261126/Start-Aegis.ps1:29) 读取模板，补 Firecrawl command/cwd/Node PATH/offline npm 环境后写到独立 Profile，再经原 model-config switch 传入 Native。
2. [assistant_runtime.cc:471](../../../browser/overlay/chrome/browser/ui/webui/aegis_agent/assistant_runtime.cc:471) 允许 config 路径为空；有值只验证可信绝对路径/存在，并在 482–484 原样转交 Node。Native 不解析公司模型字段。因此无需为了 service-only 新增命令行开关、WebUI 代理或 C++ 模型设置协议。
3. [server/main.ts:103](../../src/server/main.ts:103) 才是当前耦合点：只要有配置文件，必调 parseCompanyModelConfig，107 行必调 companyHostOptions。无配置则本来就只用 {dataRoot} 启动 Host。删除旧脚本的 model-config 参数虽然能去掉公司 route，却会同时丢掉配置中的搜索/Firecrawl，不能作为交付方案。
4. [host.ts:108](../../src/host/host.ts:108) 已明确支持空选择；[132–135](../../src/host/host.ts:132) 无条件装配官方 credentials-local、settings、model-providers/users adapter。官方 dsh-agent-default-model/lib/index.js:22–25 的 schema 是 required string，没有 nonempty 限制；产品已经用 provider/model 空字符串表达尚未配置，不伪装一个可用模型。
5. [model-settings.ts](../../src/host/model-settings.ts) 已用 DSH credentials 保存用户 Key、settings/CAS 保存用户 route；公开视图只给 keyConfigured。新 service-only 不需要保存/测试/发现的新 API，也不应把模型 Key 放部署模板。已有 model-settings.test 的冷设置场景从无 seed Host 开始验证这一点。
6. 搜索、Firecrawl、文档研究已有独立可信输入 parser：[search/config.ts](../../src/search/config.ts)、[host/firecrawl.ts:34](../../src/host/firecrawl.ts:34)、[documents/config.ts](../../src/documents/config.ts)。Host 的服务 options 与 model/prepare 本来就是独立字段，尚未存在一个可直接供 server 使用的 service-only 部署 parser。

## 推荐的最小输入与输出

新增明确的部署变体（名称为方案，当前尚不存在）：

~~~json
{
  "mode": "services-only",
  "search": {"provider": "exa-mcp"},
  "firecrawlMcp": {
    "command": "<由启动脚本解析为包内实际路径>",
    "args": ["mcp", "--public-only"],
    "env": {"FIRECRAWL_CLOUD": "off"},
    "tools": ["firecrawl_scrape", "firecrawl_map"],
    "toolCallTimeoutMs": 60000
  }
}
~~~

输入属于管理员/包启动文件，仍不可由页面、模型或工具参数提供。service-only 只允许 mode、search、firecrawlMcp、documentResearch；各服务叶值复用当前验证规则。Playwright 两标量仅保留在 legacy 配置，可信 Native endpoint 仍由原启动通道提供，新模式不扩能力。明确拒绝 baseURL/model/authentication/contextWindow/maxTokens/name/thinking/inputModalities/alternatives 等公司路由字段，防止“缺一个字段就悄悄退成另一模式”。未知 mode 拒绝。未带 mode 的旧文件仍完整走旧 parseCompanyModelConfig，不能把旧非法 company 文件自动解释成 service-only。

输出为普通 AssistantHostOptions：

- dataRoot 与现有浏览器上下文、可信 Playwright endpoint 等启动参数照旧。
- 配置哪些服务就传哪些现成服务 options；search 经 createSearchProvider，Firecrawl 仍交给原官方 MCP 和政策插件。空值/非法服务配置继续明确失败，不静默删掉。
- 不设置 deployment model、不调用 installCompanyProviders、不装 aegis-company/alternatives、不生成测试 bootstrap route。
- 用户默认模型、每 SID 选路和 Key 全由现有 DSH settings/credentials/Client 管理。没有用户模型时设置可打开、模型目录为空、Send 禁用；用户明确保存/选择后才可发送真实模型请求。
- compaction 直接沿 Host 对正常用户路由的既有公共默认，不复制不存在的 company exact modelPolicies，也不扩大 contextWindow。1024 headroom/maxTokens 是现有产品配置，不是行业常量。
- contextualTitles 可沿旧部署相同的产品设置启用，但不能为它制造启动模型；不得借本变更改重试、工具预算、审批、浏览器共享或停止机制。

documentResearch 的 provider/model/backendModel 仍是显式映射；它不会自动认识未来随机生成的用户 route ID。本轮不做动态后台模型映射或自动绑定，这是既有文档后台的独立合同。

## 预计最少职责改动

推荐 3 个小的产品路径，名称仅为建议：

1. 新增 src/host/deployment-config.ts：作为 server 的通用部署入口，区分显式 service-only 与 legacy company；给出 parseDeploymentConfig/deploymentHostOptions。
2. src/host/company-model.ts：保留既有公开 parseCompanyModelConfig/companyHostOptions 及路线合同；仅把当前公共服务字段的解析、服务 options 组合提取为小 helper，供 legacy 与新变体共同使用。继续复用已有 search/Firecrawl/document parser，Playwright 两个可信标量继续仅由 legacy parser 验证，不搬入三服务公共 helper。旧验证接受/拒绝集合、company adapter、modelPolicies/选路保持。
3. src/server/main.ts：切换到通用部署入口；后续 native channel、可信 CDP、诊断 sink、ready-file 和 shutdown 不变。listenAssistantApp 的 Playwright capability 仍由 legacy 的既有字段或可信 Native endpoint 决定。

不需要改 host.ts、模型表单/凭据模块或 Native C++。不为此新造配置中心、默认提供方列表、模型代理或兼容引擎。

下一候选另外生成新版模板/启动脚本：沿用当前服务 command/cwd、包内 Node/npm/npx、固定 MCP 版本、两个独立空 npm rc 和 offline 环境；仍通过原 model-config 文件路径传递。配置名称历史上含 model 不要求这次连带改 CLI。旧 portable 和本阶段原证据保留，不覆盖成“旧包本来如此”。

## 风险与交付边界

- **已有 Profile 的旧默认**：去掉 company adapter 不会自动清除 DSH 已保存的 aegis-company 默认。Host:259–261 本来允许 stale 用户选择，以便打开设置修复；Client 应保持不可用/Send gate，并允许用户显式选用户 route。不要自动删 Key、改默认或迁移历史 Session 路由。下一候选默认用新的独立试用 Profile；另外测试旧 Profile 可修复，不用新目录掩盖兼容边界。
- **服务配置与服务就绪不同**：Firecrawl 当前 failOnStartupError=false，Host ready 不保证 MCP tools/list 已成功。模板必须仍明确包含搜索和预期 Firecrawl 工具；候选验收须核实际模型可见 schema，而不是只看文件存在、MCP 进程存在或 Host ready。失败时保留诊断/明确报告，不能为使包启动而移除服务。
- **搜索凭据不归模型 Key**：exa-mcp 可用现有无 Key 配置；tavily/exa 直接模式的 Key 仍按其既有受信部署合同处理。用户模型 credentials 并不自动替搜索服务提供认证，不能混用或借其他产品 Key。
- **权限与网络范围**：service-only 仅改变装配来源；Firecrawl public-only、工具白名单、超时、正文事实分类、Native Profile/CDP 所有权与共享撤销规则都沿旧机制，不能借配置拆分扩大权限。
- **不承诺所有历史 company 会话继续可用**：失去旧 adapter 后旧 SID 的原模型可能不可用，用户需明确切模型；历史仍可读，不自动重放或切到另一计费账户。
- **全新用户资料**：候选包不携带开发 Profile、已保存 credentials 或测试模型配置。公开模板不应再出现旧公司 endpoint/模型卡；也不能换成“unused-bootstrap”来伪造这个条件。

## 最小验证计划（后续实施阶段执行）

1. **解析与回归**：显式 service-only 无公司字段可解析，未知字段/mode、混入 company 字段、非法服务叶值拒绝；legacy config、alternatives、thinking、cap、Playwright 预算的原测试保留，旧结果不因通用入口改变。
2. **Host/官方 Client 受控边界**：fresh service-only Host 的 deployment/providers/default 都没有公司 seed，真实 search 与 Firecrawl schemas 仍在；不发送任何模型请求也能 ready/开设置。经现有表单保存受控用户 Key 和模型，再用官方 Client 调模型/工具；断言无 ambient/fake fallback。冷重开保默认/Key且不自动继续；API/日志不泄露凭据。明确这是受控提供方，不记为真实云模型验收。
3. **正式 server 入口**：真实编译 main 读取 service-only 文件并通过原 Native 启动合同就绪，验证不装公司 route、服务 options 实际到达；缺文件/坏模式 fail closed、原 startup/shutdown/parent/stdio 回归通过。现有 server-main.test 用 startup-only 受控 company route，不能把它当成本次 service-only 已覆盖，应新增真实无 seed 分支。
4. **旧 Profile 与隔离**：预置旧 company 默认和已有历史，切 service-only 不清数据、不乱换模型，设置可修复；两 Profile 的用户凭据/默认互不串。不要为了让新测试绿而重写既有 Profile。
5. **候选 Native 业务验收**：从新包/新 Profile 开侧栏→无公司卡→现有设置添加 BYOK→真实发现/测试/保存→回同 SID 选择→真实聊天→真实搜索/公开读工具 schema 和结果→冷重开。另核 search/Firecrawl 服务配置保留、启动环境可追溯。组件/自动测试通过、包身份、Native 窗口、真实提供方结果分别记录，未验证项明确列出。

以上是可复用现有能力后的最小配置适配方案。当前没有执行这些验证，也未修改产品、旧 portable、依赖或默认服务。

范围对齐：旧 alternatives 检查曾漏列 firecrawlMcp，但实际顶层服务没有被替代路由覆写，这是继承边界；本轮不顺手收紧它，不改变 legacy 接受/拒绝合同。新增 service-only 不接受 Playwright 两标量。
