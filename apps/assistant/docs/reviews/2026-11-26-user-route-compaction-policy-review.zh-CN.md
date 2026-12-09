# 用户模型路由压缩策略独立审查

日期：2026-11-26。结论：采用字段级公共策略合并，复用既有 HistoricalCompaction / 官方 Basic 驱动，未发现本次默认 32K 与正常窗口范围内的方案阻断。此记录是只读诊断和实现前审查，不是修复或真实复测通过。

## 已确认症状与责任

现场为 [mt-g4a1 cases](../../../../.artifacts/settings-repair-20261126/mt-g4a1/cases.json)，原始 SID 为 session-c002ec7a-cb14-41aa-bef0-c4ef48084f13。正式日志 T23 正常完成；T24 seq224 为 assistant/attempt，虽已流出完整告别文本，却没有成功 assistant/message。seq226 正式 turn/end 为 CONTEXT_WINDOW_EXCEEDED，UI 显示回答未完成。不能凭可见全文判成功，也不是渲染延迟造成的失败。

该 attempt 用量为 inputTokens=1141、cacheReadTokens=32032、outputTokens=15、totalTokens=33188。安装版 pi-ai 的 silent-overflow 判断实际比较 input+cacheRead=33173 > contextWindow=32768；它不以 totalTokens 作此判断。DSH llm-pi-ai 把该结果映射为正式 CONTEXT_WINDOW_EXCEEDED，官方 Agent 结束为 error。

token-meter 的 contextPressure 使用 input+cacheRead+cacheWrite；该 Profile 的官方投影缓存实录 pressureTokens=33173、contextWindow=32768，没有漏 cache。Basic 使用的 TokenMeter.measure 也把 cache 计入 usage 基线；它在请求头可对齐时取不低于完整启发式锚点的 usage，否则使用启发式估算。本次无证据将失败归因于计数低估，也未离线重放每轮完整 measurement。

## 为什么没有自动压缩

产品 [companyHostOptions](../../src/host/company-model.ts) 为启动时 company/alternatives 构造精确 modelPolicies；[product.apply](../../src/host/product.ts) 仅在收到 compaction 配置时安装 [HistoricalCompaction](../../src/host/compaction.ts)。

已读取现场生成的 runtime-profile-v3/node_modules/@gcsa-aegis/assistant-composition/cordis.patch.yml：token-meter 行存在；assistant-client.compaction 为 auto:true、thresholdRatio:0.7、compactionRetries:0、maxOverflowRetries:0。唯一 modelPolicy 是 aegis-company/unused-bootstrap，headroomTokens=8192、摘要 maxTokens=2048；没有公共 headroomTokens/maxTokens。

实际请求使用新建的 aegis-user-* / gemma4:31b，不能命中 company 精确策略。官方 Basic 因而采用公共默认 headroomTokens=65536、摘要 maxTokens=65536。此时 W=32768、有效主请求输出预留 O=4096，W−O−65536<0，无法生成合法压力预算。官方 pre-step 捕获 TargetPressureConfigError，警告后继续原请求；maxOverflowRetries=0 又保留了原溢出错误。

因此不能说 Basic 没安装，也不能再补一个独立 driver：Basic 构造器在 auto 为 true 时自行注册 pre-step、模型切换和 request-error 监听；抽象 CompactionEngine 只提供 ctx.compaction 服务身份。问题是公共路由策略不适用于当前容量，而静态精确覆盖没有包含动态用户路由。

## 审查通过的最小方案

Host 装配采用字段级合并：

```ts
{
  auto: true,
  thresholdRatio: 0.7,
  headroomTokens: 1024,
  maxTokens: 1024,
  compactionRetries: 0,
  maxOverflowRetries: 0,
  ...options.compaction,
}
```

- 保留显式字段的优先级，尤其 auto:false。不能改成 options.compaction ?? defaults，否则已有 company 对象仍会使用户路由落回 65536；也不能用 || true 覆盖 false。
- 官方继续合并精确 modelPolicies，company 原有 headroom/摘要上限仍优先于公共值。不静态复制启动时用户连接列表，后续新增路由自然使用公共策略。
- W=32768、O=4096 时，阈值为 floor(min(W×0.7,W−O−1024))=22937；默认保留预算 floor((W−O)×0.16)=4587。公共 maxTokens=1024 是辅助摘要输出上限，不修改用户主回答的 4096 上限。
- 继续由 HistoricalCompaction 保护当前轮新准入内容；不启用 overflow 全表面摘要重试，不改 SDK、模型窗口、计量公式、请求终态或取消机制。
- 在没有配置模型的 Host 中安装服务，不等于发起模型调用：没有有效路由/历史时官方不会自行启动摘要。

已对照安装版 package exports / .d.ts / lib，以及本机完整官方 rc.1 源码（tag commit 66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db）。公开可复用的是 BasicCompactionEngine 和配置类型；resolveTargetPolicy/resolveCompactSpec 是包内部实现，没有公开的动态 policy resolver 回调。唯一受支持的子类定制点为 summarize。当前方案没有必要改私有方法、重载插件或自建路由监听器。

## 容量与验证边界

官方要求 W−O−headroom>0，且 retained budget 小于触发阈值。产品设置目前接受 contextWindow≥256，因此固定 1024 headroom 并不适用于全部合法微型窗口：例如 W=256、O=64 时压力预算为负；O=W 时任何压缩政策都没有正常输入预算。方案明确针对当前默认 32K 与正常窗口，不宣称微型窗口通用，本次不扩大为模型 schema 修改或兼容引擎。显式覆盖仍由官方校验。

待实施后的受控验证应通过真实 Host/官方 Client 和真实历史压力触发，不 mock token-meter：

1. 无部署 seed 后新增用户路由，确认会产生正式压缩事务，并在同 SID 继续保留最近问题。
2. 带 company bootstrap 后切入另一个用户路由，确认精确 modelPolicy 不匹配时公共策略仍生效。
3. 显式 auto:false 保留；company 精确覆盖仍生效。继续覆盖现有当前问题保护、取消和冷恢复。

随后复跑原 24/29 轮真实模型场景，分别核对正式终态、压缩事务、辅助摘要请求、原件日志与 UI。受控压缩通过不能替代这一步；修正容量策略也不能保证全部启发式估值或服务端行为都不再溢出。

本审查没有修改产品、SDK 或依赖，没有构建、调用模型或启动浏览器。
