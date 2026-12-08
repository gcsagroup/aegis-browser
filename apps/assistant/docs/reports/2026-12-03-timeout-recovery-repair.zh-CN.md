# 超时恢复小范围收口

日期：2026-12-03。基于 [超时机制调查](../research/2026-12-03-timeout-policy-review.zh-CN.md)。本轮只调整两个生产源码文件；不升级 DSH、不改官方安装包、不改网页操作策略、没有下载视觉权重。

## 修复内容与依据

| 问题 | 根因与改法 | 边界 |
| --- | --- | --- |
| 本地视觉启动超时误报“运行失败” | 启动的 35s signal 属于 Runtime，Service 只有外层 90s signal，未到期便把底层 AbortError 泛化。Runtime 现在按其 signal 的首个原因正规化为 TIMEOUT。 | 用户 Stop 仍为 CANCELLED；实际清理失败优先 RUNTIME_FAILED；其他已知配置/安装错误保留。 |
| 校验资产时超时误报“已取消” | 复查发现实际 `LocalVisionAssets.verifyInstalled` 会把 signal 到期转成 typed CANCELLED。补真实 Assets→Runtime→Service 红测后，同样由 Runtime 的期限来源区分超时和用户取消。 | 同时覆盖用户在资产校验时主动 Stop；不通过把所有 CANCELLED 都改成 TIMEOUT 处理。 |
| 缺省重试次数导致长等待 | 新旧未显式设置策略的 Pi 连接继承 SDK 的 5 次重试。现有产品 `model-providers.Config` 仅为官方 `RetryPolicySchema` 增加 `normal/maxRetries=1` 默认。 | 新旧缺省一致；显式 0、5、always 保留；不迁移重写用户文件；官方 DSH 仍负责退避、重试、失败 attempt 与最终状态。 |

生产改动：`src/host/local-vision-runtime.ts`、`src/host/model-providers.ts`。没有增加第二套重试循环、恢复队列、全局取消器或新的模型适配器包装。

## 为什么采用次数预算

固定 DSH rc.1 的官方策略支持次数、错误码及退避，不提供累计时间字段。若仅在错误 hook 中替换 signal，之后的请求仍使用 loop 自身的 samplingSignal，不能由此宣称实现了累计时间硬限。整个 turn 的倒计时还会把正常推理、网页操作或授权等待算入，可能误停健康任务。

本轮采用已有官方能力把缺省自动恢复限制为一次。原有 30s 适配层事件等待和 60s HTTP 配置保持不变：在每次都完全无适配层事件、均进入可恢复超时、没有更早取消等限定条件下，配置等待由约 194–197s 降为约 60.45–60.55s；这仍不含更早准备/清理等开销，**不是整个任务的硬上限**。实际有进展的长流继续执行。

新增默认通过独立 union 包裹官方 schema，避免修改共享节点；其余 profile 字段、`providers.default({}).volatile()` 与官方 apply/热更新入口原样保留。冷热启动、已经准备的请求快照、显式策略和非法策略拒绝均有验证。

## 实际验证

证据目录：`.artifacts/timeout-policy-repair-20261203/`。早先测试与编译失败原件保留，最终结果单独记账。

| 层级 | 实际结果 | 证据与限制 |
| --- | --- | --- |
| 修复前红测 | 启动 TIMEOUT 实际 RUNTIME_FAILED；资产期限实际 CANCELLED；缺省重试实际 5 而非 1 | `local-startup-before-validated.tap`、`asset-timeout-before.tap`、`policy-before.tap`。原取消和物理清理失败为通过的负对照，不冒称所有场景原本都失败。 |
| 标准构建 | 通过 | `build-final.log`；按 `scripts/build.mjs` 完成 TypeScript、固定内核核对和浏览器资源构建。没有 Chromium 源码变化，因此没有重新编译 Chromium。 |
| 针对性回归 | **61/61 通过，0 fail/cancel/skip；50.405s** | `final-regressions.tap`。含真实 Service/Runtime/owned Node child、真实官方 Pi/Host/Client＋受控 HTTP/SSE、设置冷热恢复与思考配置；不是真实云事故或窗口验收。 |
| 真实 Aegis Native 侧栏 | **固定浏览器测试 1/1 通过；37.095s** | `native-real-smoke-r2/result.xml` 和 `native-real-smoke-r2-receipt-audit.json`。从空配置添加服务、获取模型、保存、选择 Flash 低思考、正式完成数学回答、完整 DOM、返回/复用设置、移除连接。编译浏览器测试引擎与实际 Host/侧栏；不是人工 CU 验收。 |
| 真实 Ollama 多轮 | **5/5 符合预期** | `real-flash-multiround.json`。实际 `deepseek-v4.1-flash:1017`，服务声明支持 low，官方 Host/Client，独立临时 Profile。记住姓名→追问姓名→算术→开始数数后停止→换话题仍记得姓名；4次 completed＋1次 aborted，均无自动重试。不是 Native UI 多轮或云端故障注入。 |

真实多轮四次正常完成耗时分别为 1.440、1.501、1.213、1.259s；停止那轮在首可见事件后发出 Stop，2.247s 正式 aborted。只是这一组实际样本，不作为服务 SLA、所有网络状态的保证或模型能力全面验收。

多轮脚本结束后清理了自有临时 Profile，保留的是脚本、结果和终态摘要，没有将逐轮 journal/wire 复核算入这项结论。Native 用例使用当前源码构建的 Host 和侧栏资源，不能将其记成旧 v38 试用 ZIP 已更新后的验收。

受控用例覆盖：

- 首事件停顿、半截输出后停顿、持续 503、401 不重试、退避中 Stop。
- 健康流超过 HTTP 期限仍能完成，流 idle 约束保持独立。
- 失败片段保留 attempt 归属，成功重试不拼接旧半截；已完成工具不由请求恢复自动重放。
- 默认 1 与显式 0/5/always、非法策略、热更新、已准备请求快照、冷启动配置字节不变、官方共享 schema 无默认污染。
- 本地启动等待、资产校验等待、两处主动取消、物理清理失败阻止复用、子进程退出与临时 key 清理。
- Native 截图传输期限与持有观察期限隔离的既有回归。

## 真实测试中两个测试启动器问题

1. R1 在 Node 启动之前失败：自写 runner 指定的 deployment.json 未创建，Native `Launch` 路径检查约 4ms 即拒绝，之后测试等待 ReadyApp 到期。R2 在新的隔离 Profile 中补齐标准 services-only 配置，业务断言与 30s 测试等待保持原样。原失败文件保留。
2. R2 的 Native gtest 已退出 0、无失败，但自写汇总器错误地把 `formal_model_effort` 与字符串 `low` 比较。原固定 C++ 合同返回 `deepseek-v4.1-flash:1017/low`。独立回执审计使用这条精确合同，同时要求完整链路、正式 completed、full-DOM 和最终移除成功。未重跑或新增模型调用，没有把“任意包含 low”放宽成通过；原汇总 FAIL 仍保留。

## 保留的限制

两处生产改动均经过修改前方案审查与修改后独立复核，原件为 `main-recovery-defaults-implementation-review-b.md`、`local-startup-final-effects-review-c.json`。根审计 `final-audit.json` 对冻结 v38 与当前全部 172 个生产源码逐文件对照，确认仅两处预期文件变化，package、lockfile、runtime-version 未变；这不是整个试用包的重新封装验收。

- 未新增整轮或跨 step 的累计时间硬截止，也不声称配置的 60s 限制整段流。后续需先定义哪些恢复区间计入预算，再决定是否使用官方扩展点实现。
- 未凭这些样本改变 30s idle。不同模型、思考强度和长上下文的首事件/事件间隔仍应按阶段数据校准。
- Pi 链路的 Retry-After 元数据未见贯通，本轮未修改官方适配器来补它；不能声称已经完整支持供应商等待提示。
- 请求取消只确认客户端与自有进程清理，不证明远端 GPU 已停止或不再计费。
- 本地视觉的实际模型效果、推理性能与复杂网页操作仍按原独立验收范围处理。此次没有下载权重或将它们标为已验收。
- 原 v38 ZIP、冻结包及用户已打开的预览未改写、未重启。本轮产物是当前源码及标准构建输出，不能把旧窗口称为已经使用此次修复。
