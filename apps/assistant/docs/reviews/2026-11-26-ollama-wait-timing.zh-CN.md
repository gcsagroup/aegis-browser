# Ollama 模型与工具等待时序

2026-11-26。

**结论：这批 Ollama openai-completions 请求已有 HTTP 阶段事实，不能记为“只有 stream facts”。三个已结束、文件稳定的样本共 21 个 agent stream、23 个 HTTP request；单次模型首事件均为 0.728–1.691 秒。现有证据能把长工具等待与模型等待分开，仍不能拆出服务器内部排队、prefill、decode，也没有测 UI 绘制速度。**

本次仅只读源码/原始产物并写这两份审计文件；没有启动模型或浏览器、构建、联网或改产品。[机器 JSON](../../../../.artifacts/settings-repair-20261126/ollama-wire-timing-audit.json) 按 run、pid、streamId、requestId 保留各 HTTP 阶段、事件/可见文本/consumer 时序和不含正文的 delta 长度。paper-g41md1 在正常 exit 后读取，前后 stat 与双读 SHA256 一致。

| 样本 | agent | auxiliary | HTTP request | agent 首事件范围 ms | 中位 ms | 最大 consumer gap ms | 最大 text-delta gap ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| native-cucat-g41i2 | 4 | 1 | 5 | 1431–1691 | 1637.5 | 1 | 408 |
| paper-g41m1 | 12 | 1 | 13 | 728–1444 | 940 | 8 | 232 |
| paper-g41md1 | 5 | 0 | 5 | 816–1185 | 1003 | 1 | 无文字样本 |

auxiliary 单列，不进用户任务统计。g41i2 有一条用户 Stop 的 stream-return，以及一条 auxiliary 仅到 request-created 的截尾记录；后者不是完整慢响应。md1 五次都是工具调用，没有可见文字样本，不能把空样本记成 0ms 字间隔。本批每个 stream 一次 request-created，不表示重试路径永远只有一个 HTTP 请求。

已核调用链：用户连接 → dsh-llm-pi-ai 0.2.2-rc.1 → PiAI 1.5.0 openai-completions → OpenAI SDK 7.19.0 → 默认 global fetch。本批每个 stream 都有 request-created，Undici 的 headers/body 阶段也实际存在。g41i1/g41n2/g41m3 对应文件不存在，不能记为“stream-only”。

如果以后只见 stream 而无 HTTP，先分清：文件未启用/未绑定或已截尾、请求仍停在鉴权/转换/惰性导入等发送前阶段、取消发生在发送前、当前传输/Node 不发对应 Undici channel，或调用逃出 owner 的 AsyncLocalStorage。当前三批都不能用这些假设解释为“HTTP不可观测”；事实文件也没有 diagnostic-limit。

当前时间点的含义是：stream-start→request-created 为适配器准备；创建→body-sent 含本地建连/发送；发送→response-headers 含网络与上游总体等待；首 body buffer→首 Harness chunk 含读取/解析/转换。model-first-event 不是原始 SSE 首事件：PiAI start 会被丢弃；model-first-visible 才是首个非空可见文本，工具回合可以没有它。HTTP buffer 不等于 token 或字符。

约 11 秒可以在工具轴上出现。md1 step3 browser_tabs 的 call→result 是 9709ms，其中 call→asked 3613ms、批准等待 38ms、批准→result 6058ms；下一 step 的模型首事件仍为 858ms。save_link 的批准→result 3072ms，随后 TOOL_OUTCOME_UNKNOWN / aborted；不能把这段工具等待写成“模型三秒才出一个字”。同一用户问题到后续步骤的时间包含前面的工具和审批，不是单次模型 TTFT。

g41i2 最长匹配文字流含 1069 个 Unicode code point、644 个 text delta，首末 delta 跨 3270ms，最大间隔 408ms。三个样本的 Host 下游最大 consumer gap 也只有 1–8ms。这些记录没有显示 Host 每三秒收一个字，但不能否定另一轮的慢现象，更不能当作屏幕逐字速度；Client 发布和 DOM/paint 还未观测。

正常 model-finish/stream-end 旁的 ABORT_ERR，与 SDK/适配器结束迭代时主动中止未排空读流的源码行为相容；不能单凭 transport-error 判网络故障。另需区分截图时的 journal 导出与退出时原始日志：paper-g41m1 导出止于批准，原始 JSONL 在关闭时另写入 TOOL_OUTCOME_UNKNOWN 和 aborted。两种快照的 SHA 与工具时序都保留在 JSON。

最小后续探针复用现有 observer：在有 owner/requestId 隔离的 Undici body 回调里增加有上限的纯数字到达桶与最大间隔；在官方 llm/stream 层记录 visible text-delta 时间和长度，不存正文。准备阶段可在公开 llm-pi-ai/request-headers waterfall 记时间并原样返回 headers。无需包装 fetch、tee body、改 Dispatcher 或另建运行状态。

PiAI 有 onPayload/onResponse/onProviderStreamEvent，但当前 DSH 用户连接的 PiAiAdapterOptions/插件不提供这些观察回调，request-headers 只能看发送前。需要归一化前 provider SSE 时，应复用明确的官方适配器 observer 扩展点，只记数值，不改 payload、不存全 headers。若慢只在屏幕出现，应补同 run/turn/step 的 Client publication 与 DOM/paint 时间。

依据：[现有观测器](../../src/host/model-request-diagnostics.ts)，安装包 PiAiAdapter 的 streamWithSnapshot/profileOptions/toStreamChunks，PiAI openai-completions callbacks，OpenAI SDK 默认 fetch 与 Stream 关闭逻辑。精确实路径、行号和 SHA256 见 JSON；源码、日志与产品体验验收分别成立。


补充：root后续真实Aegis测到 detail-non2 与 detail-soff2 的完整正式答案分别在终态后约396/706ms与可见DOM一致（驱动抽样时点，不是精确paint）。首批驱动在end后250ms截取的答案可能仍是前缀，因此内容核分用正式assistant/message；这两例不支持秒级逐字由UI积压导致，亦不能否定旧Gemma网关的历史故障。
