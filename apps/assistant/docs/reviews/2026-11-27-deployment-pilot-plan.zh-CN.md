# 内网候选部署小阶段：实施方案（2026-11-27）

执行过程 UI 阶段已完成所列真实/受控门槛并冻结。下一步仅解决真实交付耦合：旧包用模型部署文件同时启用搜索/Firecrawl，并预置不再作为新包默认的内网 Gemma route。删除 model-config 会丢服务，填 unused-bootstrap 又会给用户假模型；均不采用。

经独立方案 C 与 B、实际 server/Native/Host 调用链核对后，改动限定三个产品路径：

1. company-model.ts 仅提取现有 search/firecrawlMcp/documentResearch 三个叶配置解析与服务 options 组合供复用。legacy parseCompanyModelConfig/companyHostOptions 的接受集合、公司路由/prepare/压缩策略、Playwright 标量验证原样保留，不顺手修 alternatives 现有边缘行为。
2. 新 deployment-config.ts 按显式 mode:'services-only' 分流，只接受 mode 和上述三项服务字段；未知 mode、null、公司模型字段或额外能力拒绝。未带 mode 完整走原 company parser，不把坏 legacy 文件降级成新模式。新模式没有 model/prepare/company modelPolicies；不默认任何服务或借用环境 Key。
3. server/main.ts 采用通用解析/装配入口。现有 Native 文件路径、stdio、诊断、启动和退出不变；最终 options 合并可信 Playwright endpoint 后，同时用于 Host 与 app 的 workspace 判断。

模型仍完全使用现有 DSH settings/credentials 和 Client，缺用户配置时如实不可发送但设置可用；保存/发现/测试逻辑不变。新候选默认用独立新 Profile，不迁移或删除旧 Profile 的默认、Key、历史，也不静默选其他计费路由。

先做严格解析与 legacy 回归、无seed Host/官方Client、正式main无模型启动/安全拒绝、冷恢复/旧选择修复；然后另准备新便携目录（保留旧包），包含真实服务/Node依赖、无开发Key/测试Profile/假路由，核服务schema与实际Native模型配置、搜索和连续使用。不会用 fail-soft ready 冒充服务可用，也不把本机试用称异机交付已验。

此阶段不改 SDK、Native、模型UI、执行/权限/重试，不启用额外默认提供方或开发模型。参考与风险详见 deployment-pilot-plan-c 文档及方案审查B的协作记录。