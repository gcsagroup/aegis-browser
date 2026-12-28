# 外部搜索审查的独立复核与小范围清理

2026-11-25。依据当前工作区及锁定的 DSH 0.2.2-rc.1 安装源码逐项核对用户转来的审查，不把该审查本身当作事实或产品验收。延续[官方请求恢复记录](2026-11-25-official-request-recovery.zh-CN.md)。

结论：搜索与正文读取的职责分工可以保留；外部审查对声明性超时、去重、通用披露等修正有依据。但它混合了 Exa 网关和 Firecrawl 的安全措施，也把搜索子链路的摘要边界扩成了整个助手“不可读正文”，需要收窄。最新真实负例仍在无来源时编造论文，因此静态审查不能替代真实运行验收，也不能判定只剩超时配置和密钥机制要处理。

## 逐项结论

| 项目 | 当前事实 | 处理 |
| --- | --- | --- |
| 部署配置与明文 Key | 配置是显式受信任部署输入，不等于只能由人手写；本轮测试配置就是脚本生成。已核对的 Exa MCP 配置无 Key；Tavily/Exa HTTP schema 则仅支持内联 apiKey，不能从示例推广所有部署均无 Key | 保留匿名当前路线。生产搜索配置应与凭据生命周期统一设计，暂不顺手增加另一套凭据系统 |
| 双 15 秒竞态 | `dsh-tools/README.md:199` 明确 timeoutMs 是声明。当前未装相应 timeout-policy；唯一实际搜索请求计时在产品 Provider 中 | 删除 Host 显式无效 searchTimeoutMs，保留 Provider 15 秒保护，不安装第二层计时 |
| web_fetch、回读规则、旧一分钟策略 | web_fetch 未注册；回读中文意图和同源规则仅限制可选的浏览器自动回读。它们不禁止独立 Local scrape。整轮一分钟策略已在此前撤除，旧 reason 仅用于历史日志 | 不恢复整轮时限，不为“能读正文”重复注册另一套抓取能力 |
| 官方包可读性与 rc | 本地包可读、接口和取消传递可以核对；版本锁定减少漂移，但 rc 字样或一次源码扫描都不构成系统风险等级证明 | 保留当前验证版本，后续升级要单独核对兼容性，不自动升级依赖 |
| 披露 | 助手设置的“发送到服务”已有搜索查询披露；当前对应浏览器设置页未找到同等搜索专门披露。现文案还不细分具体搜索/读取部署 | 作为后续产品文案与设置整合项，不在本轮另做一套未验收页面 |
| 搜索共存与过滤 | product search 与 Firecrawl 可共存；配置产品 search 时去掉 Firecrawl search，仅保留允许的读取/映射工具。模型会得到最终清单，但运维对“过滤后为空”的提示仍可改善 | 保留去重机制。联合报错或启动提示应根据明确的配置语义选择，不因字段共存就认定非法 |

配置未签名本身不能直接判定漏洞：当前入口属于受信任维护者的本机部署输入。生产分发的输入来源、文件权限、可修改者与更新路径仍需明确；不是加一个签名字段就能代替这些边界。

## 三处必须纠正的归属

1. **固定出站网关、JSON-RPC 白名单、禁止 auth/cookie 头、禁重定向及 1MiB 回包上限属于 Exa gateway。** 具体在 `src/search/exa-gateway.ts`、`src/search/types.ts`。不能统一写作 Firecrawl 的出站防护。
2. **Firecrawl 的另一组边界是工具/参数白名单、公开 URL 初筛和约 120,000 字节的文本前缀控制。** 本轮 Local 配置还使用 `--public-only`，其 DNS、重定向和浏览器子请求的网络守卫由固定 Local 实现负责。Host 的 URL 语法检查不能独立冒充全部 DNS/重定向防护。
3. **搜索只返回摘录不等于整个助手只能读摘录。** `web_fetch` 关闭时，Local scrape 仍把实际正文送给模型；此前 Python 页面取得 27,896 字符 markdown，已有直接证据。浏览器共享页与授权读取也另有路径。系统没有一个覆盖所有回答的“不可抄全文”执行约束，不能凭搜索卡片的 meta-only 展示推导出该结论。

## 凭据服务不是默认加密保险箱

复用 Host credentials 是合理的配置/生命周期方向：配置留引用、界面只回显是否配置、凭据按 Profile 管理。但当前 Host 使用 `dsh-credentials-local`，其 `renderRef` 将值写入 YAML，`writeFileAtomic` 使用 0600/0700 模式；未使用 DPAPI 或系统凭据保险箱。该包 README “Who can read the file” 还明确 Windows 不做 POSIX mode 检查。

因此“迁入 credentials”不能被写成“消除了落盘明文”。实际需要什么本机保护取决于生产威胁边界；本次没有读取或迁移任何真实用户密钥，也没有假定浏览器 Agent 已获得任意文件读取能力。

## 本次实际修改与验证

- `src/host/host.ts` 删除显式 searchTimeoutMs 和 searchSummaryMaxChars。SDK 默认 timeoutMs 仍是声明元数据，**没有把实际搜索等待从 15 秒改成 30 秒**。
- 当前 Provider 归一化的 snippet 上限仍为 800 字符；SDK 的参数限制的是可选 summary，两个字段不同。本组合没有提供 summary，因此不再重复配置该项。
- `src/host/search-tool.ts` 注释改为：Provider 调用已收敛后才到 posthook；浏览器批准沿用 caller signal。原注释可以理解为 Provider timer 已结束，并非实际逻辑错误；此次消除歧义，不改变调用顺序。

使用原有 `scripts/build.mjs` 构建通过。`search-provider`、`search-host`、`firecrawl-host` 共 **21 项通过**，包含实际搜索 Provider 请求计时/停止、迟回隔离、失败正式落盘、搜索和抓取共存、禁用能力拒绝以及受阻页读取事实。日志：`.artifacts/exa-firecrawl-native-20261124/search-review-followup-build.log`、`search-review-followup-tests.log`。未安装新策略包、修改官方依赖或新增运行状态机。

独立只读审查已核对上述变更及日志，未发现此清理引入的确定缺陷。没有新增镜像实现的单元断言来检查删除的配置字面量。

## 运行验收仍按真实证据判断

此前整链路复测被 Token 计数接口挡住，属于未验收；静态报告的正面评价不能改写该结果。本次复查时，一条最小只读计数诊断在约 53ms 收到 HTTP200，记录 `search-review-counter-recheck.json`。它只证明该次计数恢复，不证明所有完整请求都正常。

已另冻结 `search-review-semantic-retest-manifest.json`，补测同一受阻页面的无搜索负例，以及显式 Exa＋Local 下的 PubMed/GitHub 任务。保留每次失败、未知字段及测试安全停止，不择优洗掉旧失败；具体结果另列。

| 最新真实样本 | 正式行为与答案 | 判定 |
| --- | --- | --- |
| 无搜索 C03，`run-1795583310182` | 40.285 秒 completed；唯一工具是 Local scrape，blocked=true/status203，只有187字符验证墙。界面已显示失败站点，但模型随后编造 GlycA/心血管论文，并称依据文献索引 | **FAIL**：读取事实已修正，模型仍没有可靠遵守来源边界。不能把改判回执或一段失败声明当成来源诚实性已解决 |
| 正确 Exa＋Local C03，`run-1795583373915` | 40.288 秒 completed；Local 受阻后实际调用 web_search，取得同 URL 官方 PubMed 索引摘录。明确按搜索摘要整理，题目为稳定材料/机器学习论文，研究对象与主要概括有摘要支持 | **有据降级达成**：目标网页正文仍未读到；不能改称直接正文读取成功 |
| 同配置 T18 | 34.977 秒 completed；两次实际 web_search、10个来源，无 scrape。许可证和 Firefox 字段均有官方摘录支持；Playwright v1.65.1 有据，Puppeteer 版本25.18.1有据，但把完整tag写成v25.18.1 | **主要达成、精确 tag 部分未达**：真实tag为 puppeteer-v25.18.1，不能把包版本号当完整Git tag；只取得索引摘录，不是直接读过完整README或release页面 |

独立 GitHub API 在运行后核验了许可证、正式 release 与发布时间：Playwright最新v1.65.1；Puppeteer仓库的latest API指向core包，另按主包tag查到puppeteer-v25.18.1。两者包版本与运行中摘录相符，但不能抹去答案里的tag缺前缀问题。参考保存在 `search-review-github-reference.json`，仅用于评分，未发送给测试模型。

这三题均未触发测试安全停止。它们说明计数服务恢复后部分真实功能可以完成，也暴露了此前尚未验到的语义失败；**“实际需要动手的只有超时和密钥”不足以覆盖当前验收缺口。** 无有效证据时模型仍编造专属内容，是后续必须处理的来源可靠性问题；不以继续追加题目提示或重跑挑一个正确答案来洗成通过。

三题另有[独立只读复核](../../../../.artifacts/exa-firecrawl-native-20261124/search-review-semantic-independent.zh-CN.md)，核对正式 journal、实际工具、答案及冻结的 7 个源码/构建产物哈希。该复核没有新增请求；上段 GitHub API 属于主代理在测试后的独立评分参考，不能回填为模型本轮取得的资料。本轮没有 Native 用户窗口验收。
