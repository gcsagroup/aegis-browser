# DSH rc.1 原生实时统计复用调查（2026-11-26）

## 结论

截图中的三项确实都来自 DSH 原生 UI，但并非一个可独立导入的“统计组件”：速度、缓存命中是 `dsh-client-ui-chat` 的 `ActivityPill` / `UsagePill`，通过 `conversation.composer.dock` 注册；圆环是 `dsh-client-ui-conversation` 的 `ContextMeter`，由原生 `ComposerBar` 直接渲染。rc.1 的公开包出口没有导出这三个组件，也没有独立 ContextMeter slot / factory。仅把它们原样嵌入现有纯 DOM 底栏，没有已公开的独立挂载合同。

可以成熟复用的是官方公开数据：Host 的 `dsh-token-meter` 提供 `tokenUsage`、`contextPressure`、`contextBreakdown`，另外同版 `dsh-session-stats` 提供 `sessionStats`。现有官方 Client / `SessionBinding.session.projections.faceOf(key)` 能直接订阅这些完成投影，产品无需另建 token 估算器、计时器或客户端全日志 fold。显示层做除法和格式化属于展示，采集与累计仍由官方 Host 负责。

但需保留两项限制：

1. 原生速度是**已结算步骤的累计解码速度**，不是流中每秒实时采样，更不是本轮从发送到完成的端到端速度。当前 `llm-pi-ai` 在终态才产出用量，未结束步骤没有可用的 token/s 分子。
2. 当前 `pi-ai@1.5.0` 与 DSH rc.1 适配链会把“上游未报告 usage / cache”折成零，原生统计不能恢复丢失的可用性信息。因此“上游缺 usage 不显示 0”的要求，不能仅接原生 Pill 或 `tokenUsage` 就宣称达成。没有可靠上报证据时应隐藏指标或显示未知；不能把字符数换算成 tok/s，也不能把缓存字段缺失写成 0% 命中。

本轮仅调查并新增本文；没有修改产品、安装或升级依赖、启动浏览器、调用模型。Gemma 服务正在恢复，未向它发出请求。

## 版本与核对范围

- Aegis：`codex/assistant-foundation`，读取时 HEAD `032a05dd223c74200e94becb8a696bd17ab67436`。工作区已有大量 dirty，未 reset 或覆盖。
- 实际安装：DSH `0.2.2-rc.1`、Cordis `4.1.0`、React / ReactDOM `18.3.1`、`@earendil-works/pi-ai@1.5.0`。
- 官方 rc.1 tag：`dsh-v0.2.2-rc.1` → commit `66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db`。下文 DSH 源码链接固定此 commit；实际能力另以 installed `package.json` / `.d.ts` / README / 构建物核对。
- 已单独下载 `dsh-client-ui-chat`、`dsh-client-ui-conversation`、`dsh-session-stats` 等官方同版 npm tarball 到系统临时目录，逐包 SHA-512 对照 registry 的 `dist.integrity`，只读解包，未运行包内脚本。
- 最新 DSH HEAD `4b399c39a6d1479cd84ca591b4d7c88e24d38a96` / `0.2.3-alpha.2` 仅对照出口，未用它替代 rc.1 的合同。此次对照的 chat/conversation index 仍未公开这三项组件。
- Ollama 官方开源实现固定到 `8ae8acb81afba9c3c67adf08190964eb7d1207ef`（2026-11-26）。云端实际部署版本、Gemma 当前响应是否完整携带缓存统计均未知，不能把开源实现等同本次真实云端验收。

## 组件属于谁、需要什么

| 截图项目 | 原生实现与输入 | 公开复用边界 |
| --- | --- | --- |
| `298 tok/s` | Chat `ActivityPill`；读 `sessionStats`，未挂该投影时回退到已加载 Chat 窗口的 `deriveStats` | `/client` index 不导出 Pill；原生插件在 `conversation.composer.dock` 注册 `id: activity, order: 0` |
| `缓存命中 96%` | Chat `UsagePill`；读全日志 `tokenUsage` | `/client` index 不导出 Pill；在同一 dock 注册 `id: usage, order: 1` |
| 圆环 `5%` | Conversation `ContextMeter`；读 `contextPressure` 与 `contextBreakdown` | 不是独立 slot / factory；原生 `ComposerBar` 内直接渲染，`/client` index 不导出 |

Chat 的 `ui-chat.performanceUsage` 为 `compact` 时，只保留可用的速度与缓存命中；`detailed` 才显示轮次/步骤、总量与统计对话框。截图文字与 compact 形态一致；仅凭截图不能确认用户配置具体值。圆环不属于这两个 dock entry。

`ActivityPill` 内部即使已有 `sessionStats` 也仍调用 `useChat`，随后选择投影优先、窗口 fold 兜底；不能只给它一个 `useProjection` 就当作依赖齐全。Pill 还需要 `usePerformanceUsage` 和 locale `t`。`ContextMeter` 本身只收 `useProjection` / `t`，但发布出口并没有向独立调用者开放它。

来源：[rc.1 StatsPills](https://github.com/deepseek-ai/deepseek-harness/blob/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/packages/client/ui-chat/src/client/chat/StatsPills.tsx)、[chat apply](https://github.com/deepseek-ai/deepseek-harness/blob/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/packages/client/ui-chat/src/client/apply.ts)、[chat public index](https://github.com/deepseek-ai/deepseek-harness/blob/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/packages/client/ui-chat/src/client/index.ts)、[ContextMeter](https://github.com/deepseek-ai/deepseek-harness/blob/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/packages/client/ui-conversation/src/client/skeleton/ContextMeter.tsx)、[conversation public index](https://github.com/deepseek-ai/deepseek-harness/blob/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/packages/client/ui-conversation/src/client/index.ts)。

### 原样复用 UI 的初始化合同

这些包的 `./client` 构建物通过 `window.__ModuleLoader__.load({ id, factory })` 注册，不是普通 React ESM。`./src/*` 虽列入 exports，rc.1 发布包未携带 src，不能据此依赖源码入口。内部 `.d.ts` 的存在也不等于 package exports 开放了这个子路径。

Chat 运行时 `inject` 为：`slots`、`sessions`、`uiWorkspace`、`uiSession`、`uiConversation`、`locale`、`configForms`、`connection`、`remote`、`remote.session`、`sidebarRight`、`fileDrag`。其 `dsh.client.inject` 包声明还包括 API workspace controller、input-trigger、layout、settings、context-menu 等真实客户端依赖。Conversation 运行时要求 `slots`、`sessions`、`fileUpload`、`uiSession`、`uiWorkspace`、`locale`、`configForms`。

Renderer 的公开 `ctx.uiRenderer.mount(container)` 挂载的是已装配应用的 `root`，不是任意内部组件。`ctx.slots.renderSlot()` 在 ctx 层只允许 `root`；其他 slot 由已声明子 slot 的 owner，通过组件 props 上的 `renderSlot` 渲染。`RenderOpts.only` 可以过滤 list id，但没有免除 owner、scope 和注入合同。`conversation.composer.dock` 是 session scope，归原生 composer owner 声明；这不是可以从纯 DOM 外部任意调用的全局组件目录。

当前 Aegis 已有真实官方 ModuleLoader / Client graph（`boot.ts`、`client.ts`、`platform.ts`），但 UI 为产品 DOM。增加原生 conversation/chat UI 图属于实质 UI 接入工作，涉及真实 session scope、locale、config forms、settings 与布局职责；不能用空服务、复制 context、伪造 loader 或从 SlotRegistry 取内部组件后直接调用，来声称完成复用。

来源：[npm chat rc.1 metadata](https://registry.npmjs.org/@deepseek-ai/dsh-client-ui-chat/0.2.2-rc.1)、[npm conversation rc.1 metadata](https://registry.npmjs.org/@deepseek-ai/dsh-client-ui-conversation/0.2.2-rc.1)、[官方 Modules README](https://github.com/deepseek-ai/deepseek-harness/blob/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/packages/client/modules/README.md)、[renderer registry](https://github.com/deepseek-ai/deepseek-harness/blob/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/packages/client/ui-renderer/src/client/registry.ts)、[slots contract](https://github.com/deepseek-ai/deepseek-harness/blob/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/packages/client/ui-slots/src/index.ts)。

## 可以直接消费的公开数据合同

以下来自公开 `/client` 类型和包 README，不依赖持久化 JSON 的内部路径。

| 官方服务/投影 | 数据与口径 | 不提供什么 |
| --- | --- | --- |
| `tokenUsage` | 全持久日志累计四个互斥桶：`uncachedInputTokens`、`outputTokens`、`cacheReadTokens`、`cacheWriteTokens`；reasoning 已含在 output，不二次相加 | 没有“上游确实上报”标记，没有当前模型专属统计，没有分母完整性标记 |
| `contextPressure` | 可选 `pressureTokens` 为最近提供方 prompt 用量；`projectedTokens` 为该锚点加后续 surface 的官方启发式增减；可选 `contextWindow` 来自最新 `request/context` | 三项并非原子请求快照；切模型后可暂时把旧压力配新容量；没有当前路由身份 |
| `contextBreakdown` | `systemTokens`、`toolsTokens`、`messageTokens` 是官方固定启发式构成 | 不是计费总量，不能相加后冒充 provider usage / projectedTokens |
| `sessionStats` | 全日志 `turns`、`steps`、`llmMs`、`toolMs`、`ttftMs`、`ttftSteps`、`decodeMs`、`decodeTokens`；跨历史分页、压缩与重载保持口径 | 没有流中已生成 token 计数，没有当前步骤实时速率，没有 usage completeness |
| `deriveTurnTokenUsage(events)` | `@deepseek-ai/dsh-token-meter/client` 公开纯函数；接完整 `turn/start` 到 `turn/end`，校验尝试边界与安全精确用量；缺必要证据返回 undefined，可选桶只在每次尝试都提供时出现 | 不修复上游已把“缺失”变成零的问题；不能把不完整历史窗口当完整 turn |

原生公式：

- 速度：`decodeTokens / (decodeMs / 1000)`，仅 `decodeMs > 0` 时显示。分子与分母来自全会话已结算样本；不包含排队、首 token 以前的等待或工具时间。rc.1 只检查大于零，近零分母可能放大读数，不宜拿它比较服务端推理能力。
- 缓存命中：`cacheReadTokens / (uncachedInputTokens + cacheReadTokens + cacheWriteTokens)`；prompt 分母为零时不显示。此口径为全会话累计，不是当前回复缓存率。
- 圆环：`(projectedTokens ?? pressureTokens) / contextWindow`，整数四舍五入，最大显示 100%；缺分子或容量时隐藏。旁边构成详情须标为近似值。

`ctx.tokenMeter.measure()` 是 Host 上的统一测量服务，可供压缩等消费者使用；当前 UI 无须新增 RPC 调用它。`ctx.tokenMeter.contextPressure(session)` 是 Host 同步读面。客户端优先消费上述投影，不复制估算规则。

来源：[token meter README](https://github.com/deepseek-ai/deepseek-harness/blob/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/packages/llm/token-meter/README.md)、[public projection vocabulary](https://github.com/deepseek-ai/deepseek-harness/blob/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/packages/llm/token-meter/src/projection.ts)、[public client outlet](https://github.com/deepseek-ai/deepseek-harness/blob/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/packages/llm/token-meter/src/client.ts)、[session-stats README](https://github.com/deepseek-ai/deepseek-harness/blob/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/packages/session/session-stats/README.md)、[stats public types](https://github.com/deepseek-ai/deepseek-harness/blob/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/packages/session/session-stats/src/types.ts)。

### 当前 Aegis 到这些数据还差什么

- `host.ts` 已装官方 `dsh-session-projection` / cache / API controller；`token-meter` 当前随 `options.compaction` 才挂载。公司模型装配传入 Basic/HistoricalCompaction 参数，所以该配置会启用 meter。不能泛称所有未配置/其他 Host 都必有这些键。
- 当前依赖与 Host 插件列表没有 `dsh-session-stats`；需要增加**同版**官方包与 Host 插件，才有可在纯 DOM 使用的全日志速度。不能把只有部分历史的 DOM transcript 重新计时当作替代。
- `SessionBinding.session.projections.faceOf(key)` 是公开 `ProjectionsFace`，返回有 `getSnapshot()` / `subscribe()` 的 observable。现有纯 DOM 客户端可以直接消费，不必为了数据再启一个 Client、React root 或 session controller。
- 官方 Client 负责 baseline、control frame、Host generation 切换、higher-seq-wins 与 stale cached 值处理。产品仅绑当前 session 的投影与订阅，不调用 concrete store 的 `apply` / `seed` / `clear`。

来源：[public session contract](https://github.com/deepseek-ai/deepseek-harness/blob/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/packages/api/session-controller/src/client/contract/session.ts)、[projection store contract](https://github.com/deepseek-ai/deepseek-harness/blob/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/packages/api/session-controller/src/client/sessions/projection-store.ts)；本地核对 `apps/assistant/src/host/host.ts`、`host/company-model.ts`、`client/boot.ts`、`client/client.ts`、`client/app.ts`。

## Ollama Cloud / OpenAI 兼容流怎样提供用量

官方文档支持 `https://ollama.com/v1` 直接云端 OpenAI 兼容调用，Chat Completions 的 `stream_options.include_usage` 在支持字段列表中。当前 installed pi-ai 的 OpenAI Completions 路径在 `supportsUsageInStreaming !== false` 时会自动设置 `{ include_usage: true }`；应保留此兼容能力，不能为了兼容错误将它全局禁用。

Ollama 原生 `/api` 指标在最终 `done: true` 分块提供，输入为 `prompt_eval_count`，输出为 `eval_count`，可选缓存读为 `prompt_eval_cached_count`；时间单位纳秒。官方 OpenAI 转换实现把它们映射为 `prompt_tokens`、`completion_tokens`、`total_tokens`，仅在原生缓存读有值时才携带 `prompt_tokens_details.cached_tokens`。OpenAI middleware 在终态、`include_usage` 为真时追加 `choices: []` 的 usage 分块，然后 `[DONE]`。因此 parser 必须先处理 usage，再判断 choices 是否为空；installed pi-ai 已按此顺序处理。

该语义允许结束后取得 provider token 计数与缓存信息，不保证流中每个 delta 都有用量，也不保证每个云端模型都返回缓存字段。开源 Ollama 还可携带 `timings`，但当前 DSH/Pi 公开投影没有将该服务端计时作为速度出口，不能从内部包或自定 JSON 路径拿它混入原生 `sessionStats`。

来源：[Ollama OpenAI compatibility](https://docs.ollama.com/api/openai-compatibility)、[Ollama usage metrics](https://docs.ollama.com/api/usage)、[固定版本 ToUsage](https://github.com/ollama/ollama/blob/8ae8acb81afba9c3c67adf08190964eb7d1207ef/openai/openai.go#L263)、[固定版本 streaming middleware](https://github.com/ollama/ollama/blob/8ae8acb81afba9c3c67adf08190964eb7d1207ef/middleware/openai.go#L102)。未调用 Ollama / Gemma 验证响应。

### 缺 usage 的信息损失发生在哪一层

逐层核对到如下事实：

1. installed pi-ai `dist/api/openai-completions.js` 创建消息时，usage input/output/cacheRead/cacheWrite/total 全为 0；仅收到 `chunk.usage` 或 `choice.usage` 才更新。
2. `parseChunkUsage` 对缺失 `prompt_tokens` / `completion_tokens` 使用 0，对三个兼容缓存字段都缺失也使用 0。因此无法从最终数值区分“未上报缓存”与“明确缓存读 0”。
3. DSH rc.1 `llm-pi-ai` 的 `mapUsage` 只在终态 done / error 产出 usage，并仅在 cacheRead/cacheWrite **大于 0** 时保留其可选字段。没有公开的 raw-usage availability / provenance 输出。
4. token-meter `tokenUsage` 把缺失 cache 可选桶折为 0；原生 UsagePill 对它直接算比例。只要存在输入用量，缺缓存字段就可能显示 0% 命中。若整块原始 usage 缺失，前面的初始化零也可能成为合法的终态零用量，`sessionStats` 把 output 0 当作可用数字。

因此：正输出而投影为全零时隐藏，能防住一类明显误报；它仍不能证明混合历史里所有分母都完整，也不能可靠区分真实零。`deriveTurnTokenUsage` 虽对可选桶更保守，但无法恢复在 pi-ai 边界已经丢失的信息。未经 raw usage 证据或上游改进，不应提供看似精确的 0%、0 tok/s 或“全会话已完整计费”承诺。

来源：[DSH rc.1 stream adapter](https://github.com/deepseek-ai/deepseek-harness/blob/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/packages/llm/llm-pi-ai/src/stream.ts)、[token-meter usage fold](https://github.com/deepseek-ai/deepseek-harness/blob/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/packages/llm/token-meter/src/usage-projection.ts)、[session-stats fold](https://github.com/deepseek-ai/deepseek-harness/blob/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/packages/session/session-stats/src/projection.ts)。Pi 行为以实际安装 `@earendil-works/pi-ai@1.5.0/dist/api/openai-completions.js` 为准，其官方来源为 [pi repository](https://github.com/earendil-works/pi/tree/main/packages/ai)；未把 main 当作安装版本。

## 各时机的显示与采集合同

| 时机 | 官方数据什么时候变化 | 产品应如何显示 |
| --- | --- | --- |
| 开始 / stream 进行中 | stats 可记录内部 step/first-token 边界，但公开累计速度尚无本步骤用量；tokenUsage/contextPressure 只有遇到已记录 usage 样本才更新。Pi 路径通常终态才给样本 | 显示上次已结算累计值并注明口径，或未知；不得用字符/字节/每个 delta 数量当 token，不用本地动画计时补速度 |
| assistant 正常结算 | `assistant/message` 使 stats 累加 LLM/TTFT/decode 与 provider output；tokenUsage 的最终样本替换同一次尝试流式样本，避免重复累计 | 对同一 Host 投影更新刷新；不能把这一步显示为“本轮已完成”，turn 仍可能接工具与下一步 |
| 重试 | token-meter 在 `llm/retry-started` 结束同尝试替换范围，后续重试另计费用量；stats 是官方 step 口径 | 不能简单取最后一次 output 覆盖全轮，也不自行拆解重试计时；保留官方语义 |
| 错误 / 取消 | `step/end` 仍计步骤；未装配 assistant/message 的部分流时间不计入 stats 时间总量；已记录的 usage 由 meter 保留。Pi error 也可能产出初始化零 | 不清空已有会话累计为 0，不假设取消免费，也不估算缺失的半轮 token；终止原因继续由官方 turn lifecycle 负责 |
| 切 SID | 每个绑定有各自的 projections observable；新 binding 可能尚无 baseline | 解除旧订阅，绑定新 session 后读取；异步 render 校验当前 binding/session，禁止旧值闪到新会话 |
| 切模型 / provider | 已发调用冻结自己的配置，下一步才用新配置；全日志 stats/tokenUsage 不按模型重置。contextPressure 的容量与压力独立 last-wins，官方允许暂时混配 | 累计速度标为会话已结算参考，不能冠为“当前模型速度”；圆环若要求请求一致性，切模型后先未知，待新路由请求证据完整再显示，不用新容量直接除旧压力并宣传准确 |
| 断连 / 重连 / Host 重启 | 官方 Client 基线与投影 control frame 重建，旧缓存向新序列基线让位；各 key 缺失为能力未提供或基线未到 | 继续使用同一个官方 Client 的生命周期，加载/离线状态不显示伪 0；不在产品手动 seed/clear 或重放另一套累计 |
| upstream 没 usage / cache / capacity | 可选字段可能缺失；Pi 还可能零化 usage。contextWindow 不存在时原生圆环直接无内容 | 未知/隐藏；不把 contextBreakdown 启发式总和代替 provider 总量，不把配置最大上下文当模型实际当前请求容量 |

特别说明：`contextPressure` 公开类型自己已注明“不是一个原子请求观测”。若产品要比原生 UI 更严格地保证切模型不混配，需依赖公开 typed request/selection 生命周期做展示可用性约束，或请上游提供 route/sample 身份；不能修改官方压力累计以伪造原子性。这个显示约束不应演变为第二个计量器。

## 最小成熟复用方案

### 当前优先方案：数据原生、显示薄层

1. 继续使用现有官方 ModuleLoader / Client graph；不另造 loader，不新增空服务，不改 installed 官方包。
2. 后续实现时增加锁定 **`@deepseek-ai/dsh-session-stats@0.2.2-rc.1`** 并挂 Host 插件，复用现有 sessionProjections；若底栏在无 compaction 的 Host 也必须存在，应把官方 token-meter 的挂载从 compaction 开关中独立出来。它不调用模型，不更改压缩政策。
3. 产品通过当前 `SessionBinding.session.projections.faceOf` 订阅四个公开 key。仅处理 DOM、未知状态、口径文案、单位、除法、可访问性、弹层与订阅释放；不计算 token、不保存第二份累计、不扫描日志补 stats、不另起请求。
4. `sessionStats` 缺失时显示未知，不用 Chat 内部窗口 fold 冒充全会话；`contextPressure`/capacity 缺失时隐藏圆环；approximate breakdown 明确为估算构成。
5. 对 Ollama Cloud 先保留未知，待服务恢复后的实际获准请求取得最终 raw usage/cache 证据；若要支持所有兼容网关并满足缺失不冒零，需要上游公开 usage/cache availability 或同等公开事实。当前 rc.1 没有这条合同，不能在产品里暗补 tokenizer / fetch monkey patch。此项调查不是恢复后自动请求 Gemma 的授权。

这个方案复用的是 DSH 原生统计服务、投影与 Client 同步。不能将它宣传为“三个原生 UI 组件已直接复用”；界面只是官方数据的产品呈现。没有经过上报证据限定的缓存率仍应未知。

### 原样 UI 的后续选择

若“必须就是原生三个控件”是不可替代条件，应把它作为单独、明确的官方 UI 集成任务：在现有 graph 中接真实 conversation/chat、ui-session、locale、configForms、settings 等服务，通过正式 renderer / composer owner 挂载，评估原生 composer 与现有输入框的职责。当前不建议为了三项读数引入整套隐藏 composer 或不可见输入行为。

更小且长期可维护的上游能力是提供独立 `conversation.stats` / ContextMeter factory 或公开组件出口，并公开 usage completeness / sample identity。当前 rc.1 没有这些，不能先复制内部源码再把复制件叫原生组件。

## 已验证与仍未验证

已做：installed 包版本、exports、README、`.d.ts` 与构建物阅读；官方同版 npm tarball 完整性核对；rc.1 tag 身份核对；官方源码链路与 Ollama 文档/实现交叉检查；Aegis Host/Client 装配阅读。

未做：产品实现、依赖变更、编译/测试、真实 WebUI/Chromium 验收、模型请求、Ollama Cloud usage 回包抓取。故结论为**接口与实现调查**，不是实时统计接入或真实产品验收通过。

## 给实现阶段的最小精确合同（按纯 DOM 方向收敛）

### 只新增一个同版包，不迁移 React 壳

依赖仅需新增 `"@deepseek-ai/dsh-session-stats": "0.2.2-rc.1"`。该包现有 peerDependencies 均已在项目安装：Cordis、dsh-llm、dsh-session、dsh-session-projection。它只有 Host fold 和类型出口，没有客户端 UI 或 `dsh.client` graph 行，不需要增加 client external / platform seed，也不需要引入 chat/conversation UI。

在现有 `host.ts` 的声明式 Loader rows 中使用项目已有 `row()` 入口：

```ts
row('token-meter', 'dsh-token-meter'),
row('session-stats', 'dsh-session-stats'),
```

将 token-meter 从 `options.compaction` 条件中移出；保持 Basic/HistoricalCompaction 自己的条件和政策。不要直接 `new TokenMeter`、不要再注册一份投影。TokenMeter `static inject = ['sessionProjections']`；session-stats `inject = ['sessionProjections']`，二者都不要求“已有可用模型”。TokenMeter 仅在实际 `measure` 解析 route 定价时可选消费 llm；注册服务和读取现成投影不会发模型请求。因此无模型的 cold Host 可以启动设置：`tokenUsage` / `sessionStats` 为官方初始零值，context 的可选字段未就绪，产品隐藏统计即可。

这里“始终注册”的副作用是所有会话都会维护额外投影与 checkpoint；不应修改其实现来回避。现有 sessionProjections/cache/controller 负责投影发布与持久化。session-stats 每步/工具对只维护固定量状态，不扫描客户端已加载历史来累计；meter 的 contextBreakdown 自身按官方 surface fold 工作。

### Client 只用公开类型和 observable

浏览器新增的都是 type-only import，构建时擦除，不新增运行时 loader 依赖：

```ts
import type {
  TokenUsageProjection, ContextPressureProjection, ContextBreakdownProjection,
} from '@deepseek-ai/dsh-token-meter/client';
import type { SessionStatsProjection } from '@deepseek-ai/dsh-session-stats/client';
```

四个 face 的正式消费方式相同：

```ts
const face = binding.session.projections.faceOf('tokenUsage');
const read = () => face.getSnapshot(); // 官方 outward face 的值类型为 unknown
const unsubscribe = face.subscribe(render);
```

其他 key 是 `contextPressure`、`contextBreakdown`、`sessionStats`。应在显示薄层校验对象与使用到的字段，再收窄为公开类型；未到基线/能力缺失就是 `undefined`。数字须有限、非负；需要整型计数的字段使用 safe integer。校验失败隐藏该项目，不抛出让输入框不可用，也不把 unknown cast 后当已验证数据。订阅建立后立即 render 一次；切 SID / dispose 解除全部旧订阅，render 闭包还校验 binding / generation，防止已排入微任务的旧更新越界。重连继续使用原 face，由官方 Client 换 baseline，不手动修改 store。

推荐最小显示门槛：

- 缓存：只有 `cacheReadTokens > 0` 且 prompt 分母 `uncachedInputTokens + cacheReadTokens + cacheWriteTokens > 0` 才显示百分比；零或缺失统一隐藏。当前“最近 turn”若没有正式 `assistant/message.data.usage.cacheReadTokens > 0` 证据，也不重新露出旧会话缓存率。
- 速度：只有正式 `assistant/message.data.usage.outputTokens > 0` 的终态样本、`sessionStats.decodeTokens > 0`、`decodeMs > 0` 且除法结果有限才显示。其数值只使用官方 `decodeTokens/decodeMs`；不读客户端 Date.now / performance.now，不数 text-delta 字符，不展开 chunk 计算第二套计时。接近零时能放大的原生时间口径仍需在 tooltip 说明，不能称服务端解码吞吐验收。
- 圆环：分子使用 `projectedTokens ?? pressureTokens`，要求正容量，缺失隐藏；百分比为显示除法，不从 breakdown 重建分子。此项目可以独立于 speed/cache 的 turn visibility，始终表示最近 provider 锚定后的上下文参考；模型切换导致暂时混配时隐藏或明确未知。

### current / lastTurn 只控制可见性，不另建逐轮统计

**可以**按官方 turn lifecycle 在新轮开始隐藏旧速度/缓存、在取消后不展示半轮样本，而且不需要反复读取 request 历史。实现时复用当前 app 已消费的 `binding.eventSource`，只维护展示身份与证据，例如：`currentTurn`、`lastTurn { turn, endReason }`、该 turn 是否有正式正 output/cache 的结算样本。它们不是 token 计数器。

按公开 `SessionEventChange` 增量处理：

| 公开 change / event | 展示状态动作 |
| --- | --- |
| 初次绑定、`change.kind === 'replace'` | 仅扫描当前窗口尾部一次恢复最新 turn 身份与该 turn 的正式结算样本；没有足够证据就隐藏，不为统计翻页/请求历史 |
| `append` 中的 `turn/start` | `currentTurn = turn`，清本轮正 output/cache 的展示证据，立即隐藏旧 speed/cache |
| `append` 或 `settle-assistant.entry` 的 durable `assistant/message` | 只接收匹配当前/最新 turn 的正式 usage 正值证据；`assistant/live-chunk`、`assistant/attempt` 和纯文本部分流不算 completed message |
| `append` 中的 `turn/end` | `currentTurn` 退出，记录 `lastTurn`；只有 `reason.kind === 'completed'` 且此 turn 有正式正样本才允许重新显示对应累计项；错误/取消一律保持该 turn 的 speed/cache 隐藏 |
| `prepend` | 不改变底栏最新 turn；若初次窗口连最新身份都不完整，保持未知，不借统计额外分页 |
| 同 binding 的投影变更 | 重绘累计数据，不重扫 events / requests；不能因此改变 turn 完成判断 |
| SID / Host generation 改变 | 释放旧订阅与身份，在官方 replace/baseline 后重新建立；不能把旧 turn 的正样本证据带入新基线 |

`settle-assistant` 必须处理；只处理 append 会漏掉 transient 被 durable settlement 替换时的正式用量证据。每个 window revision 处理一次，presentation 布尔证据重复设置也应幂等。现有 lifecycle / transcript 索引若已提供最新 turn，优先复用，不再创建竞争事实来源。

**不能**仅凭 `sessionStats` / `tokenUsage` 声称计算了 currentTurn / lastTurn 专属速度与缓存率：它们没有 turn 字段。上述开关控制“何时展示会话累计已结算参考”，不是把会话总量改名为“本轮”。官方 `ProjectionsFace` 也没有把 value 与 turn/end 的 seq 作为原子快照暴露；event 与 projection 更新间可能短暂看到上一份累计数据。文案若为“会话累计、已结算步骤”，该值仍真实；不能标为“刚完成这轮”。不要通过自行累计或相减多个非原子快照来伪造逐轮精确值。

若未来需要**精确逐轮** token 详情，可在明确保有完整该 turn 的情况下调用官方 `deriveTurnTokenUsage`；它仍没有逐轮 decode 时间，也不能恢复 pi-ai 缺 usage 的信息。那是另一个需求，不是本次底栏接入的必需动作。

### 接受正值门槛后的剩余风险

- “0/absent 统一隐藏”可以防止 UI 显示伪 0，不能证明全部统计样本完整。全会话已有正 cache 加上后续不报告 cache 的请求时，累计比例可能低估实际命中；已有正 output 加上缺 usage 被零化的步骤时，累计速度也可能偏低。要把它标为精确完整统计，仍需上游 availability/completeness 事实。正值门槛只是不冒零，不是补齐来源。
- 开始新轮隐藏与取消后隐藏会让多步骤长任务中暂时没有速度/缓存；这是减少误导的显示取舍。若未来要流中持续展示，应明确写“此前已结算累计”，不能改为逐字符估算。
- current/lastTurn 的展示身份必须从官方 lifecycle 复用；Host 不具模型时仍能初始化，不应把“没有统计数据”变成启动失败。
- 当前模型可能在同一 turn 下一步切换，累计统计依旧跨模型。禁止显示成当前选择模型的专属性能。
- 此收敛方案不要求真实模型测试前做新的路由探针。当前仍遵守不请求 Gemma；恢复后的任何模型验收由主任务按已有授权与服务状态另行安排。

注册与类型出处：[session-stats npm rc.1](https://registry.npmjs.org/@deepseek-ai/dsh-session-stats/0.2.2-rc.1)、[Host entry](https://github.com/deepseek-ai/deepseek-harness/blob/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/packages/session/session-stats/src/index.ts)、[TokenMeter entry](https://github.com/deepseek-ai/deepseek-harness/blob/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/packages/llm/token-meter/src/index.ts)、[Client event-source contract](https://github.com/deepseek-ai/deepseek-harness/blob/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/packages/api/session-controller/src/client/contract/events.ts)。

## 补充：完整 Web / Electron 前端源码审查

**DSH 有完整、成熟的 React 前端。**前文“没有独立统计组件出口”只限定“三个控件作为独立小部件”的已发布合同，不能推出“没有前端”或“不能复用完整前端的服务与成熟设计”。本次进一步取得官方固定 rc.1 commit 的完整源码归档，并实际追踪下列入口、装配和实现，结论仍是优先复用官方服务，按现有产品职责选择 UI 接入粒度。

源码归档来自官方 [codeload 固定 commit](https://codeload.github.com/deepseek-ai/deepseek-harness/tar.gz/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db)，大小 40,613,318 bytes。本地只读目录：

`C:\Users\admin\AppData\Local\Temp\aegis-dsh-full-frontend-rc1-20261126\deepseek-harness-66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db`

Windows tar 未能展开少量仓库 symlink（CLAUDE/skills/snapshot 引用）；此次需要的 Web/Desktop/包真实源码文件均可读取。不把解包过程写为全文件无错误，也不执行其中脚本。以上 release tag 不是 npm build provenance 的证明：Aegis `runtime-version.json` 另记 reference source commit `fcc0ad462172522aaf5c93a7b2e01f6b9f0b0159`，明确不是 npm build commit；client release commit 记录为 `c59d10a`。行为结论同时对照已安装/npm 同版构建物，不能仅用 tag 推定完全字节相同。

### Web 与 Electron 共用什么

完整链路为：

```mermaid
flowchart TD
  Host[Host Web profile 与官方 client-modules] --> Boot[注入 __DSH_BOOT__ 与正式 ModuleLoader]
  Web[apps/web/src/main.ts] --> Entry[AppWebEntry]
  Desktop[Electron 主进程与 preload] --> Web
  Desktop --> Boot
  Boot --> Entry
  Entry --> Loader[bootClient 启动 Client 插件树]
  Loader --> Renderer[uiRenderer.mount]
  Renderer --> Frame[ui-layout AppFrame / root]
  Frame --> Conversation[ui-session / ui-workspace / ui-conversation]
  Conversation --> Chat[ui-chat 与 composer slots]
  Frame --> Settings[ui-settings-general 设置窗口]
  Settings --> Models[settings.section / ui-settings-models]
```

- `apps/web/src/main.ts` 是实际浏览器入口，载入品牌字体、创建 `AppWebEntry` 并 `run()`。`apps/web/vite.config.ts` 明确拒绝 bare Vite standalone serve，原因是缺 Host 注入；完整体验应通过官方 `dsh web`，不能把静态 shell 当完整产品。
- `packages/client/web/src/boot.ts` 接正式 module loader、static module table、Host boot manifest，调用 `bootClient` 装配所有插件，再由 `mountClient` 依赖 `uiRenderer` 挂载。它不仅是一组散落 React 组件。
- `packages/client/ui-layout/src/client/index.ts` 注册 `root` 的 `AppFrame`，声明 sidebar / main / shell.overlay 等子 slot，`LayoutController` 管主面板和几何；session selection 留给官方 Session Controller。
- Electron `apps/desktop/src/main.ts` 加载打包的 `dsh-app://app/` Web 入口；`preload-app.ts` 交付 `dshDesktopBoot.ready()` 的注入表和 stream base URL，另提供文件、窗口等平台能力。它复用同一个 Web 应用，而不是另写一份模型设置页。
- 正式 profile 装配在 `packages/bundle/web-app/cordis.patch.yml`：Host `session-stats`，API/settings 等 controller，以及 ui-renderer、ui-session、ui-layout、ui-workspace、ui-settings、ui-settings-general、ui-settings-models、ui-conversation、ui-chat、ui-model-selection 等。`web-app` 的运行时 glue 提供 frontend-static / URL，前端实体在 apps/web 与 client 包。

入口：[Web main](https://github.com/deepseek-ai/deepseek-harness/blob/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/apps/web/src/main.ts)、[Web boot](https://github.com/deepseek-ai/deepseek-harness/blob/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/packages/client/web/src/boot.ts)、[官方 profile 装配](https://github.com/deepseek-ai/deepseek-harness/blob/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/packages/bundle/web-app/cordis.patch.yml)、[Electron main](https://github.com/deepseek-ai/deepseek-harness/blob/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/apps/desktop/src/main.ts)、[Electron preload](https://github.com/deepseek-ai/deepseek-harness/blob/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/apps/desktop/src/preload-app.ts)。

### 模型设置的完整实现，哪里成熟、哪里和 Aegis 不同

| 层 | 接收什么、做什么、输出什么 | 复用判断 |
| --- | --- | --- |
| `ui-settings` service | 接 Remote settings describe / invalidations；维护 redacted settings mirror，提供 `configForms` 与 `settingsSchema` | 成熟的公开插件服务，可用于真实可信 Settings Client；不是 React 设置窗口，也不能用其存在来证明当前 native WebUI 已接入 |
| `ui-settings-general` | 注册 `sidebar.settings` 的 `SettingsRoot`，声明 `settings.section` 与 onboarding/header/close slots，装配设置窗口 | 原生设置页 owner；要原样显示 ModelsSection 需真实此类 owner 或正式产品 owner，不必误迁移整个聊天 transcript |
| `ui-settings-models/store.ts` | join configurable provider directory、实际 routes、settings namespace、credential describe；输出页状态、每行状态与错误 | 处理了未激活/有 catalog error 的 provider、凭据 enrichment 失败、refresh 竞态；类本身未在 `/client` 作值导出，不能宣称可独立 import |
| `operations.ts` | Remote credentials set/unset、settings mutate、llm discoverModels；输出 written/conflict/refused/found | 合同清楚，适合核对 Aegis facade 是否重复了 Host 职责；这些 operation wrappers 未作为运行时独立 public export，底层 Host 服务已在 Aegis 直接复用 |
| `ProviderEditor` | 接 redacted namespace、profile draft 与 callbacks；只写可见字段的 path ops，按 revision 防并发覆盖，保存后采用新 revision，凭据阶段失败只重试该阶段 | 可直接通过整套原生 ModelsSection 复用，或借鉴这些不变量；不能把 redacted effective object 整体替换保存，否则可能删掉未显示字段 |
| `CustomProviderCard` | 路由名、协议、baseURL、可选 key、模型行；先写 profile、再写 credential，保留 committed 状态让凭据失败可重试 | 原生支持 catalog/native auth 与无显式 key；Aegis 当前只接受用户自定义 key 连接、UUID route、独立权限 facade，不能机械替换语义 |
| `ModelListEditor` + `llm-pi-ai/discovery.ts` | 草稿 endpoint/protocol/typed key → llm discoverModels；已知 provider 可直接返回 installed catalog，否则 GET 模型列表；用户勾选后只改 draft | **目录发现，不是生成测试**。失败可手填，候选保留容量/模态元数据，未在候选里的已有手填行保留；这些交互可直接借鉴 |
| Aegis `model-probe.ts` | 独立 Context，真实官方 llm/pi adapter 与 draft-only credential，发送固定短消息，要求终态及非空回答 | 在本次 rc.1 ModelsOperations 中没有等价 generation-test verb；不能用 fetch models / 配置成功替代它 |

补充一个命名误区：`ui-settings-shell` 是 bash/pwsh 执行器的设置卡，**不是设置窗口的 shell**；窗口实际由 `ui-settings-general` 的 `SettingsRoot` 承担。

官方设置保存 API key 或 custom provider 后保持当前模型选择，用户在 composer 选可用模型。Aegis facade 目前在尚无默认模型时自动将首个模型设默认，并有固定 native settings 入口、部署 provider 保护和 busy 约束；这是产品行为差异，不是“官方没做的都应补一套”。后续应以明确产品意图决定保留还是遵从原生，而不是直接照搬保存顺序。

凭据与配置是两个存储，官方编辑器明确承认分阶段写入；并非一次原子事务。Aegis 当前实现是新 credential 先写、再 mutate，失败后只清理可确认未引用的新 key；与官方 profile 先写再 key 的重试机制不同。两种顺序必须基于实际信任边界与恢复行为审查，不能因为官方 UI 较成熟就假设其中事务语义可无代价替换。删除同样只清理可证明由该页拥有的 derived key，原生删除操作与编辑的 revision fencing 也不是一套完全相同的路径。

来源：[settings service](https://github.com/deepseek-ai/deepseek-harness/blob/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/packages/client/ui-settings/src/client/index.ts)、[真正 SettingsRoot 装配](https://github.com/deepseek-ai/deepseek-harness/blob/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/packages/client/ui-settings-general/src/client/index.ts#L215)、[settings operations](https://github.com/deepseek-ai/deepseek-harness/blob/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/packages/client/ui-settings-models/src/client/operations.ts)、[settings store](https://github.com/deepseek-ai/deepseek-harness/blob/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/packages/client/ui-settings-models/src/client/store.ts)、[ProviderEditor](https://github.com/deepseek-ai/deepseek-harness/blob/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/packages/client/ui-settings-models/src/client/ProviderEditor.tsx)、[CustomProviderCard](https://github.com/deepseek-ai/deepseek-harness/blob/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/packages/client/ui-settings-models/src/client/CustomProviderCard.tsx)、[ModelListEditor](https://github.com/deepseek-ai/deepseek-harness/blob/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/packages/client/ui-settings-models/src/client/ModelListEditor.tsx)、[official discovery](https://github.com/deepseek-ai/deepseek-harness/blob/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/packages/llm/llm-pi-ai/src/discovery.ts#L269)。本地对应 Aegis 为 `apps/assistant/src/host/model-settings.ts` / `model-probe.ts`、Chromium `aegis_page/assistant_models.ts`。

### 模型选择：值得直接复用的公开服务，比一个下拉组件更重要

`ModelDirectoryResolver` / `ModelDirectory` 在 `/client` **是值导出**，与 ModelsSettingsStore 的边界不同。完整源码证实它们已经承担：

- Host generation 范围的 catalog 单飞加载和共享缓存，保留 reasoning 元数据；全请求错误与局部 provider failures 不混成“没有模型”。
- settings/document、credentials record/reference、llm adapters/models 的变更刷新；connection/reset 清 Host-specific 数据并重载。
- 每个 Client binding 一份 directory，由真实 session scope 释放；选模型 generation 防过时回执覆盖，pending 与 error 生命周期只维护一份。
- 从官方 modelSelection 投影读取 next route，与 catalog default 合成当前选择；不维护第二份模型选择事实。subagent addressed history 不激活 Agent-bound model RPC。
- 原生 `/model` 和 composer `conversation.input.model` 共享同一 directory。React ModelSelect 则负责分组/搜索、model 与 effort 双层菜单、键盘/焦点、spinner 与错误吐司。

因此 Aegis 当前 `model-picker.ts` 的 catalogGeneration、loading、pending Map、选择回执/投影等待与目录刷新，确有一部分适合由官方 directory 取代；保留 DOM 菜单并不妨碍这一方向。产品仍负责浏览器 view 可用性、busy/Inbox/图片兼容拒绝、固定设置跳转，不把这些浏览器边界搬给目录服务。

接入也不是零成本：正常模型插件 `apply` 的 inject 包含 commandUi、locale、sessions、slots、remote、remote.session；仅复用导出的 Resolver 时，class 自身只 inject sessions/remote/session，但发布包 factory 顶层仍要求真实 `dsh-client-ui-primitives`、React 等。Aegis 当前 static seed 尚未供应 ui-primitives，正常 `dsh.client.inject` 图又声明 ui-commands 等 supplier。必须按官方 ModuleLoader 的真实共享模块/插件合同完成供应，再在现有 Client Context 装配导出的 service；不能伪造 commandUi/slots、从源码摘取 hidden Catalog 类，或只写一个 cast 便宣称完成复用。该路径**可行性值得单独接入验证**，当前调查未执行原型，不把它写成已验收。

源码还揭示一个需核查的取值差异：当前 Aegis `selected()` 为 `next ?? lastUsed ?? catalog.default`，官方 directory 为 `next ?? catalog.default`。公开类型注明 lastUsed 是最近一次请求的模型，next 为 null 时由 Agent 初始 options 提供路由。后续默认变更/重连场景应核对显示是否与下次请求一致；这只是已确认代码差异，尚未复现成产品缺陷。

来源：[public model index / inject](https://github.com/deepseek-ai/deepseek-harness/blob/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/packages/client/ui-model-selection/src/client/index.ts)、[Resolver](https://github.com/deepseek-ai/deepseek-harness/blob/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/packages/client/ui-model-selection/src/client/service.ts)、[Directory](https://github.com/deepseek-ai/deepseek-harness/blob/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/packages/client/ui-model-selection/src/client/directory.ts)、[Catalog](https://github.com/deepseek-ai/deepseek-harness/blob/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/packages/client/ui-model-selection/src/client/catalog.ts)、[ModelSelect 成熟交互](https://github.com/deepseek-ai/deepseek-harness/blob/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/packages/client/ui-model-selection/src/client/ModelSelect.tsx)、[Web 官方 seed](https://github.com/deepseek-ai/deepseek-harness/blob/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/packages/client/web/src/seed.ts)。

### 按合理粒度复用，迁移代价判断

| 粒度 | 直接复用内容 | Aegis 仍负责 | 代价/当前建议 |
| --- | --- | --- | --- |
| Host 能力 | 官方 settings、credentials、llm discovery / pi provider、token-meter、session-stats | Native 权限入口、部署路由保护、真实生成测试编排、DOM 呈现 | 低；已大部分使用，统计新增同版包和投影薄层是当前最小方案 |
| 目录服务 | public ModelDirectoryResolver / ModelDirectory / store | DOM 模型菜单、浏览器 busy 与兼容性约束、固定设置导航 | 中；有明确减少重复状态逻辑的收益，需补真实模块供应与回归验证 |
| 可信设置 UI 子树 | 真实 ui-settings service + 原生 settings owner / ui-settings-models | Chromium trusted settings 载体、native bridge 与连接权限、部署产品行为 | 中高；可以独立于聊天全页迁移，但当前 native WebUI 无该官方 React/ModuleLoader图，需正式受信任 Settings Client，不能给侧栏 credentials 权限来省事 |
| conversation / composer 原生子树 | 官方输入模型 seat、dock 统计、ContextMeter、输入与局部交互 | 浏览器上下文、附件/引用、页面任务状态与 native actions | 高；有真可复用前端，但会触及当前输入、提交、引用、队列与焦点职责；不应为三个读数偷偷带入隐藏 composer |
| 全 Web 应用 | `dsh-web-app` profile + apps/web + AppWebEntry / 全 UI graph | Chromium 载体、浏览器特有工具与产品集成 | 最大；不只是换CSS或三个组件，需要明确哪些现有 Aegis 能力迁成官方 slots/plugins。本轮没有这个迁移授权，也没有实施 |
| 只读源码借鉴 | 用户草稿保留、目录失效、revision fencing、可选字段与容量输入、独立发现/生成测试语义 | 产品实现与未来维护 | 可立即作为审查依据；借鉴不等于直接导入，不能把复制内部实现称为官方运行时复用 |

当前建议没有变化，但依据已从“包出口”扩展到完整实现：统计优先官方服务/投影，纯 DOM 只呈现；模型选择优先评估官方目录服务；配置继续使用官方 Host 能力，逐项核对真实产品差异。保留完整原生设置子树作为可评估方案，而不是笼统否定 DSH 前端或一上来迁移整个 React 壳。

这次补充同样没有安装依赖、修改产品、启动 DSH/浏览器或请求模型。源码审查不代表上述集成已经编译或 E2E 通过。

## 主任务实施状态（当前证据）

本节是在主任务完成统计接入后补写的状态。前文“未实施 / 未安装依赖 / 未启动浏览器 / 未请求模型”描述的是调查与补充源码审查**当时的工作**，不是当前产品状态。本节以本次实际读取的实现、测试源码、已有日志、Native XML 与截图为依据；没有在补写时重跑模型或测试。

### 已落地的接入粒度

- `apps/assistant/src/client/session-statistics.ts` 已实现纯 DOM 统计薄层，只订阅官方 `sessionStats`、`tokenUsage`、`contextPressure` 以及 `connection.generation`。它没有 token 计数、逐字符速率、自建 stream 计时、request 历史扫描或第二份累计；当前也未消费 `contextBreakdown`，未实现原生构成详情弹层。
- `host/host.ts` 现在始终且唯一挂载 `token-meter`，另挂 `session-stats`；保留 compaction 自己的条件，统计不启用压缩政策。模型未配置的 cold Host 仍可启动 settings。
- `app.ts` 已在切换 binding 与释放生命周期接入；HTML/CSS 已在输入框下方提供三项读数。实际复用是官方 Host 服务、公开投影与 Client 同步，界面仍为产品 DOM，不是三个原生 React 控件的直接导入。
- 新增依赖锁定 `@deepseek-ai/dsh-session-stats@0.2.2-rc.1`。相对此轮安装前备份 `.artifacts/settings-repair-20261126/pnpm-before-stats.yaml` 已核对为新增 19 行；与 HEAD 的整份锁文件 diff 为新增 38 行，另含前置 dirty，不能把全部 diff 都归因于统计。
- 最终实现没有采用前文可选的 current/lastTurn 展示状态方案。速度与缓存率始终明确为**会话累计、已结算/已上报样本**；取消部分输出不产生新用量，也不清除取消以前的累计样本。切 SID 先清显示并解除旧订阅，后台旧 binding 不更新当前底栏；离线隐藏，官方基线恢复后重新呈现。

实际门槛为：速度要求有限的正 `decodeMs` 和安全整数正 `decodeTokens`；缓存要求正 `cacheReadTokens` 与有效 prompt 分母，零/缺失隐藏；context 缺分子/正容量时隐藏。tooltip 分别交代不含首字等待/工具时间、未上报缓存无法统计、context 只是参考且切模型可能暂沿用此前样本。Pi 适配零化缺 usage 的来源限制仍未消失，不能由正值门槛推导“完整精确计费统计”。

### 受控测试证据

`apps/assistant/tests/session-statistics.test.ts` 使用真实官方 Host / Client / projection / 持久化链路，模型是明确的受控 fixture，不是云端性能测试。已有 `.artifacts/settings-repair-20261126/statistics-tests.log` 记录 **2 tests / 2 pass / 0 fail**，覆盖：

1. 正式用量经官方投影显示，SID 切换不串值，后台旧会话不污染当前底栏，取消部分输出不补造 token，断线隐藏，Host/Client 冷重启后按持久日志回放恢复；未启用 compaction。
2. 无模型配置的官方 Host 具有 tokenMeter/settings，session-stats 仅挂一份，provider 列表为空仍可启动。

这些断言证明受控边界行为，不证明 Ollama 真实模型速度或所有提供方的 usage 完整性。原 `statistics-regressions.log` 为 **111 tests / 108 pass / 3 fail**，失败涉及 progress captions、history menu 和 continuation stop ACK；该原始失败日志保留。主任务按独立 review 对齐旧契约后，另一次 `contract-alignment-regressions.log` 已核对为 **16 tests / 16 pass / 0 fail**。这是后续针对性回归，不是把原来同一次 111 项重写为全过；也不在本文把测试契约对齐等同于证明全产品无回归。

### Native Ollama 全链路与统计显示证据

已读取 `.artifacts/settings-repair-20261126/statistics-native/result.xml`：`AssistantSettingsBrowserTest.MANUAL_ConfigureRealModelFromSidebar` 为 **1 test / 0 failures / 0 errors，20.822 秒**。XML 记录了添加、发现、真实短消息测试、保存、编辑/重载、返回同 SID 草稿、模型选择、真实聊天、Host `completed`、跨窗口复用等本次受测链路。

XML 的 `statistics_readings` 与 `screenshots/session-statistics.png` 实际一致：

| 项目 | 本次显示 | 证据限定 |
| --- | --- | --- |
| 速度 | `51.3 tok/s` | 官方已结算步骤的会话累计解码参考，不是逐字实时计时，不含首字等待和工具时间 |
| 缓存 | `缓存命中 3%` | 会话累计已上报缓存读占输入比例；未上报缓存不能据此补齐 |
| 上下文 | `20%`，tooltip `6,559 / 32,768 tokens` | provider 锚定加官方估算的参考占用；`32768` 是表单对新增模型填入的**产品默认配置**，不是本次发现了云端真实容量 |

本地来源：`apps/browser/overlay/chrome/browser/resources/settings/aegis_page/assistant_models.ts` 新增模型行默认 `contextWindow: 32768`；Host facade 的 describe fallback 也保留该值。当前 `host/model-settings.ts` 的 discover map 仅返回 id/name，表单候选也仅保留 id/name，没有沿用官方 DSH 能保留的已发现 capacity / capabilities；即使上游提供了这些字段，当前这条产品路径仍未完整传递。该边界尚未全面修复。因此不能把 20% 用来证明自动探测了云端上下文上限或该模型实际 admission 能力，本次只收口统计呈现，不扩写能力发现方案。

此次真实 Native 结果说明指定配置/选择/聊天/统计显示链路已跑通，不能扩大为全产品验收。截图与 XML 中显示的三个数字已相互核对；主任务仍在等待独立审查将这些读数与 Host 持久日志/投影进一步对齐，本节不把该独立审查写为已完成。

关键产物：[Native result.xml](../../../../.artifacts/settings-repair-20261126/statistics-native/result.xml)、[Native 统计截图](../../../../.artifacts/settings-repair-20261126/statistics-native/screenshots/session-statistics.png)、[受控统计测试日志](../../../../.artifacts/settings-repair-20261126/statistics-tests.log)、[原相关回归日志](../../../../.artifacts/settings-repair-20261126/statistics-regressions.log)、[后续契约对齐回归日志](../../../../.artifacts/settings-repair-20261126/contract-alignment-regressions.log)。
