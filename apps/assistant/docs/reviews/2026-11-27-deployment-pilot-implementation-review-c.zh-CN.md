# service-only deployment：独立实现审查 C

结论：已逐项比较最终三处生产源码与本阶段 source-before，未发现未结清源码阻断。显式 service-only 只装原有三类服务，模型完全沿现有用户 settings/credentials；legacy company 的接受范围与装配保留。main 仍在 Host 阶段、停止围栏内建立最终 options，并由同一份 options 决定实际 Host 和网页能力标志。

本审查没有构建、启动服务、运行模型或网络。审查期间主任务执行的首轮 26 项中有一项本人测试驱动错误，已按同版 Client 公开加载合同修正；没有修改产品或放宽业务断言。具体执行状态见后文。

## 范围与身份

对照 [.artifacts/deployment-pilot-20261127/source-before](../../../../.artifacts/deployment-pilot-20261127/source-before) 阅读 legacy/config/main 实际差异；新增 deployment-config.ts 完整阅读。结合 [方案 C](2026-11-27-deployment-pilot-plan-c.zh-CN.md)、已有 Host、模型设置、Native 启动和叶 parser 追链，不以另位审查者结论代替代码。

| 生产文件 | SHA-256 |
|---|---|
| src/host/deployment-config.ts | 6fbfc6c99543bd5ecd367ad9153b700e47bb782a8c8355c944669eaa53cccce5 |
| src/host/company-model.ts | 2106470786604f6d644b31d745bcf71ecbf8fbd4b8cb8e9d0bd5b182d01c6e8f |
| src/server/main.ts | a76d04c2868816681a62037e72e9647310974f1f8db2691789ba0e0742895535 |

这只界定本次 runtime 源码候选；旧便携包与未来候选包身份、Native 资源和真实业务验收不是同一件事。

## 三处实现的职责与边界

### 1. 新入口严格选择模式，没有降级绕过旧模型验证

[deployment-config.ts:8](../../src/host/deployment-config.ts:8) 先判断输入对象和是否有 own mode。没有 mode 的输入仍交给原 parseCompanyModelConfig；null/数组/非对象也交回原 parser 拒绝。显式 mode 必须精确为 services-only，因此 mode:null、undefined、未知字符串不会变成“没有配置”，也不会继续试 legacy。

服务模式的顶层仅允许 mode/search/firecrawlMcp/documentResearch。公司模型、alternatives、Playwright 两标量和未知字段均拒绝；不能把坏 company 文件或已含模型字段的混合文件解释成无模型服务配置。只有“文件路径根本未提供”才走 main 原来无 config 的启动分支。

parseAssistantServices 只负责三服务叶值，不负责外层 schema；两个入口分别持有严格白名单。null/false/非法对象不是关闭服务的开关，会继续进入已有叶 parser 失败。省略叶字段则确实不启用该服务，没有隐式搜索或 MCP。

### 2. 共享 helper 是原表达式提取，legacy 语义没有扩大或收紧

[company-model.ts:25](../../src/host/company-model.ts:25) 的 AssistantServiceConfig、parseAssistantServices、assistantServiceOptions 分离“可信配置解析”和“Host options 装配”。三叶仍分别用原 search、Firecrawl、documentResearch parser；构造搜索提供方也仍只在 options factory 发生。

逐项对照旧文件：company 顶层白名单、authentication、URL、model、contextWindow/maxTokens、name/thinking/modalities、Playwright 路径与步数验证、alternatives 递归/去重/默认输入能力全部未改。return 的三段叶解析与 factory 的三段 options 表达式仅提为 helper，顺序及 undefined/真值条件与旧版相同。company adapter、默认 seed、prepare 和 exact compaction modelPolicies 的构造也未改变。

既有 alternatives 检查漏列 firecrawlMcp，而顶层服务不由 alternatives 覆写；这是继承边界，本轮没有顺手收紧或改变 legacy 接受集合。公共 helper 的输入类型是已受信配置，不是新增模型/RPC 权限入口。

### 3. service-only 装配没有公司路线或默认模型

[deploymentHostOptions:18](../../src/host/deployment-config.ts:18) 对服务模式只给 dataRoot、contextualTitles 与三叶服务 options，没有 model/prepare/company modelPolicies，也不接受可执行浏览器路径。旧配置则仍调用 companyHostOptions。

已有 Host 固定装配用户 credentials/settings/live PiAi adapter，空 seed 被官方配置表达为 provider/model 空字符串；服务模式不需要注册一个 unused-bootstrap，也不需要改 SDK。公共 compaction 默认仍由 Host 管用户路由；不会复制不存在的 company exact map，也没有提高上下文窗口。

模型设置、Key 保存/复用、每 SID 选择、CAS、取消和重试所有者均未移动。搜索或 Firecrawl 出现在工具集合不表示有可用模型；fresh 用户仍须明确添加并选择自己的连接后才能发送。

### 4. main 保留阶段与停止围栏，Host 与能力标志读同一份最终 options

[main.ts:103](../../src/server/main.ts:103) 仍在 configuration 阶段读取/JSON.parse/验证文件；新增泛化 parser 不改变路径来源或 Native capability。对象组合留在 startupPhase=host 之后，且 deploymentHostOptions 在 !stopRequested 内调用；未挪到配置读取阶段或停止判断之前。

hostOptions:108 的初始值只是 dataRoot。正常启动中，它在 110–111 合并 deployment options 与另行验证的可信 Native endpoint，然后只建立一次 Host；listener:125 读取同一 hostOptions 的 playwrightExecutable/playwrightEndpoint，避免用原 config 类型或重新调用 factory 产生不同判断。停止请求为真时不运行 factory、不创建 Host/listener/ready-file；其余通道、诊断 sink、父进程检查和清理链与原版一致。新 import type 在编译后没有运行时副作用。

Native runtime 原来已经把配置路径作为可选可信文件透传，没有新增 C++ 通道或把服务配置交给模型。新模式不支持 Playwright 两标量，legacy 和可信 Native endpoint 的原能力路径仍保留。

## 旧 Profile、凭据与无自动切换

三处产品修改都没有改 dataRoot、profile patch、credentials 文件或默认模型保存逻辑。现有 Host:259–261 仅验证显式 deployment seed，允许旧的不可用用户选择留存，以便打开设置修复；service-only 不提供 seed，因此不会通过公司 adapter 假装修复旧偏好。

本人新增的实际 Host 回归直接经官方 settings 持久化旧公司默认，再在 service-only 冷开：旧默认保持、无公司 adapter；保存健康用户 route 不替换既有非空默认，直到明确 default 操作才改变。没有自动删 Key、静默 fallback、重写历史 Session 或跨账户调用。此例覆盖全局旧默认修复，不等价于所有历史旧 SID 迁移验收。

用户 Key 仍由现有模型设置写入官方 credentials，公共状态只有 keyConfigured；本模式没有从模板借模型 Key。搜索直接 Key 模式仍遵循旧服务配置合同，不会自动借用户模型 Key。

## 已核测试、驱动修正与实际限制

主任务 [build-1.exit.json](../../../../.artifacts/deployment-pilot-20261127/build-1.exit.json) 为 exitCode0。四文件 [tests-1.log](../../../../.artifacts/deployment-pilot-20261127/tests-1.log) 自然结束 26 项：25通过/1失败、0跳过、exit1。

唯一失败在本人冷恢复测试：新建官方 Client 后只等 connection generation，直接 retain(existingSid)，SDK 抛 unknown session。失败前实际用户 route 调用、HTTP 与 search schema、冷 state 默认/Key 均已经通过，但 retain 没有开始，因此不能称冷 SID 复用已验收。

已核同版 SDK 的明确依据：

- dsh-api-session-controller/lib/client.js:3025 只允许已物化 session、已加载 summaries 或有正式地址的 ID 进入 retain。
- 公开 contract/sessions.d.ts:100–104 定义 refresh():Promise<void>；client.js:3922 委托 refreshList，3271–3283 通过 session.list 安装 Host-authoritative summaries。
- 产品 app.ts:2105 先 await sessions.refresh，之后才选择/retain 历史 SID。

据此仅修本人新 test 的 existing 分支：await client.sessions.refresh，再等公开 list.byId 包含原 ID，然后 retain 原 ID。没有创建替代 SID，也未放宽同 SID、零自动重放、第二回答、Key 恢复、search schema 断言。本审查没有自行执行修后验证；该首轮失败应归驱动装载顺序，原日志仍保留。

主任务后续 [final-target-tests.log](../../../../.artifacts/deployment-pilot-20261127/final-target-tests.log) 已自然结束 8/8、0失败/0跳过；[final-target.exit.json](../../../../.artifacts/deployment-pilot-20261127/final-target.exit.json) 的 build/tests 均为退出码0（不是测试数量）。冷恢复同 SID、零重放及第二回答断言现已通过。这是修正后的单文件定向复跑，不把首轮 25/26 改写成一次全绿 26 项。结束时再次核三份生产哈希与上表一致。

新增八项覆盖严格/mixed/null/模式缺失、服务字段分离与复制、legacy 原合同/无隐式 seed/PW 扩能、实际官方 Host/Client 用户 route、search schema、冷恢复以及旧默认不静默替换。模型响应来自明确受控 loopback HTTP，不是实际云模型。本轮新 Host 集成没有启动 Firecrawl peer；Firecrawl 叶解析与 options 传递通过不等于实际 tools/list/schema 就绪。

server-main 新矩阵覆盖带 search 的无 seed 启动和未知/混合 mode 安全诊断，旧 company/main 生命周期与模型设置相关回归保留。此次只读审源码/日志，并未执行它们；构建通过、受控测试、实际候选包和真实用户提供方验收分别记录。

## 下一候选交付门槛

本次只实现 runtime 配置入口。新模板/launcher 必须明确保留 search 与 Firecrawl，去掉公司默认预置而不是去掉整个配置文件；旧公司入口仍保留。包内 command/cwd、Node/PATH、固定 MCP 与 offline 环境不能因此丢失。Host ready 不证明 Firecrawl schema 可用，既有 fail-soft 行为也不能被当作默默关闭服务的理由。

后续新包需独立验证：正确 runtime/hash/全新独立 Profile→无公司默认卡→现有 BYOK 设置→真实发现/测试/保存/选路/聊天→实际搜索与公开读 schema/结果→冷重开。服务故障、旧 Profile 和历史 SID 的剩余范围据实列出，不以这次受控 HTTP 或可启动文件代替包验收。

维护成本主要是一层明确模式分派及三个公共服务字段的共享组合，职责没有扩到模型代理、默认提供方引擎或第二状态机。当前未发现需要扩大本轮产品改动的阻断。
