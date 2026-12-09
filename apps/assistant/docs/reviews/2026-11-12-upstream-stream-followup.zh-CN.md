# 上游流停顿：采样对照与真实取消验证

日期：2026-11-12，北京时间。基线 `0659f9e`。本阶段只做调研、诊断和记录，没有改变产品源码、依赖、提示词、模型配置、输出额度、超时或重试，也没有操作真实浏览器窗口。

“流停顿”指一轮还在运行、输出暂时没有继续；“过早收尾”指这一轮已正常结束，需要用户新发“继续”。本阶段研究前者，不把后者记为网络或超时故障。

## 结论

暂未查清旧的长停顿根因。新对照没有复现秒级停顿，不能据此认定诊断采样是原因或宣布修复。真实的正式 Client 取消已验证：生成中途取消被接受，本地上游读取约 17 毫秒退出，原轮约 24 毫秒进入用户中止，同 CID 下一轮约 0.56 秒正常回答。服务端 GPU 实际停止时刻仍未知。

现有证据更适合继续核对实际服务调度参数和逐请求时间线，不支持改大超时、增加重试或给所有聊天自动发“继续”。

## 同构件采样开关对照

使用相同实际 Host、TCP loopback、产品 HTTP transport、官方 Client、Gemma 和冻结 Native 材料，仍不是 Renderer/window 验收。BA-04 原题、第一轮页面身份和完整节选逐字核对相同；每次新建独立评测会话，随后在**该原 CID**问同一道算术。标题关闭、Thinking 关闭，产品参数不变。

唯一实验开关是诊断 `/metrics` 采样：off 跳过 before/during/after 全部采样请求，保留 raw、adapter、Host、HTTP、Client 和事件循环观测，不伪造指标响应。四次使用同一新诊断构件，输入见证完全相同。

| 次序 | 采样 | 首轮输入/输出 tokens | 首有效输出 | 首轮总耗时 | 最大正文间隔 | 同 CID 算术耗时 |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| 1 | off | 3249 / 419 | 1.363 秒 | 15.932 秒 | 37.8 毫秒 | 1.971 秒 |
| 2 | on | 3250 / 553 | 1.361 秒 | 20.618 秒 | 44.4 毫秒 | 2.063 秒 |
| 3 | off | 3250 / 510 | 1.364 秒 | 19.128 秒 | 36.9 毫秒 | 2.021 秒 |
| 4 | on | 3247 / 491 | 1.361 秒 | 18.423 秒 | 42.1 毫秒 | 2.011 秒 |

8 次生成均 HTTP200、stop、usage、DONE；四次原 CID 算术都答 `5`，没有工具、额外生成重试或评测截止。最终计数与 usage 输入一致，输出预算仍按完整输入动态计算。Host→Client 元数据、HTTP 正文元数据对账通过。

普通请求 ID 和捕获时间保持真实，因此完整输入仍有少量 token 差异；回答长度、缓存、其它负载、运行顺序也未控制。不能用总耗时直接计算采样开销，不能把早前 v1 探针的 26.270 秒与此表当成严格单变量比较。样本不支持“关掉 metrics 就能修好”。

四个首轮的非空正文 delta 数分别为 418、552、509、490，与各自输出 token 数接近；这描述的是本轮表现，不据此反推实际 `stream_interval`，也不把 HTTP read、delta 和 token 普遍等同。

## 对原两次停顿再核对

沿用[首次 HTTP 调查](2026-11-12-http-stream-stalls.zh-CN.md)的原始 metadata，未重新运行或改写原请求：

- 2.026944 秒间隔恢复时，读取返回 253 字节，仅一条 2 字符正文 delta；随后 100 毫秒共三条 delta。
- 1.274378 秒间隔恢复时，也是 253 字节、一条 2 字符 delta，随后 100 毫秒三条。
- 两个间隔内部，各有独立指标请求 HTTP200 返回，耗时约 28、26 毫秒。

没有看到“大量已生成内容在恢复瞬间集中送达”的表现，也不能说整个 API/网络在那段时间都不可用。但另一请求不一定到同一 worker，小片段也不能排除连接级故障、背压或上游解析器抑制输出；这些观测不能给 GPU、代理或网络定责。

## 真正生成中的取消

通过实际公司服务请求逐行数到 300。首个 Client 正文 delta 到达时，同步确认尚无上游 finish/DONE/EOF 或 adapter finish；随后仅调用公开 `binding.session.cancel()`，没有直接 abort socket。

取消返回 `{ok:true, value:{accepted:true}}`；正式终态为 `{kind:'aborted', reason:{kind:'user'}}`。从调用取消起，本地上游 pending read 约 16.983 毫秒退出，取消回执约 22.565 毫秒，原轮 settled 约 24.260 毫秒。产品转录保留已收到的 `1`。该请求没有最终 usage，输出消耗未知，不按零计算。

随后同一 binding/CID 的算术请求 0.558 秒答 `5`，HTTP200/stop/usage/DONE，没有重放被取消的数数任务。不是新建对话恢复。这里证明客户端/Host 的取消交付和续聊成立，不能证明 GPU 在 17 或 24 毫秒时已经停止。

独立审查补上了：检查 CancelResult.ok/accepted、排除先完成后取消的竞态、保留正式中止原因、取消回执采用有界诊断等待。完整进入取消分支的本地受控预检通过后才执行真实模型；较早普通 preflight 只验 wrapper，不算取消验收。

## 固定版本源码带来的排查方向

只读 `/version` 在本日重新返回 vLLM **0.20.0**。以下核对该版本官方 tag，是机制参考，不证明部署没有补丁或采用默认参数。

1. **混合调度。** 官方文档说明 prefill 与 decode 可以共批；批次 token 预算影响首字和逐 token 延迟的取舍。decode 优先不保证固定发字周期。实际预算未知，不先调整。[同版调优说明](https://docs.vllm.ai/en/v0.20.0/configuration/optimization/#chunked-prefill)
2. **发布频率。** `stream_interval` 按 token 数而不是秒数计；大于 1 时可能累计后发布，首 token 和结束另行处理。实际值仍待核对。[v0.20.0 配置](https://github.com/vllm-project/vllm/blob/v0.20.0/vllm/config/scheduler.py#L135-L139)、[输出处理](https://github.com/vllm-project/vllm/blob/v0.20.0/vllm/v1/engine/output_processor.py#L269-L288)
3. **指标及取消。** `/metrics` 导出 Prometheus registry；输出 handler 中也有同步指标记账，存在 CPU 开销，但没有证明它导致本次间隔。生成器收到取消/关闭后会调用 engine abort；当前部署实际传播和调度时刻仍需服务端证据。[指标入口](https://github.com/vllm-project/vllm/blob/v0.20.0/vllm/entrypoints/serve/instrumentator/metrics.py)、[输出 handler](https://github.com/vllm-project/vllm/blob/v0.20.0/vllm/v1/engine/async_llm.py#L605-L646)、[取消路径](https://github.com/vllm-project/vllm/blob/v0.20.0/vllm/v1/engine/async_llm.py#L542-L550)

没有请求当前部署 `/server_info`。该开发接口返回完整配置、环境和系统信息，不是少数字段选择查询，不为取得几个参数启用开发模式。[注册条件](https://github.com/vllm-project/vllm/blob/v0.20.0/vllm/entrypoints/serve/instrumentator/__init__.py#L24-L28)、[返回结构](https://github.com/vllm-project/vllm/blob/v0.20.0/vllm/entrypoints/serve/instrumentator/server_info.py#L39-L55)

## 用户补充的部署信息与版本差异

用户随后提供启动片段：dtype=bfloat16、max_model_len=65536、max_num_seqs=4、max_num_batched_tokens=8192、async_scheduling 开启，并开启 gemma4 工具及推理解析器。被测 Client 的端口确为 8001、路径 /v1、配置窗口 65536，与所给片段的端口/窗口一致；这本身不证明全部运行参数已回读。

同事截图用 **vLLM 0.26.0** 解释未指定参数的默认值。北京时间 10:40 再次只读核对，被测端点 `/version` 仍返回 **0.20.0**。截图中的 stream_interval=1 是默认值推导，enable_chunked_prefill=True 也明确标为推定；不能把它们当作已读取的实际运行配置。版本差异不证明这两个数值错误，只说明依据尚未对齐。反向代理情况仍未知。参数、截图推断和端点观测分开保存于 `deployment-evidence.json`。

8192 token 的每步预算和最多 4 序列，使共批计算/调度成为合理排查方向，但参数本身没有据此被证明配错。`bfloat16` 也不能单独证明推理慢；量化、GPU 硬件和运行负载等还未核对。本阶段没有关闭解析器或调整任何服务参数。

对“纯粹是 LLM 算得慢”的评价：若指时间主要花在等待上游推理服务，符合当前样本；若指已排除调度、CPU 输出处理、代理及网络，现有证据不够。客户端读取等待不等于 GPU 始终在计算。当前没有依据继续给 Aegis 主链路打补丁；先对齐实际版本与运行配置，再决定服务侧最小对照。

## 验证与证据

本机 `.artifacts/reviews/stream-upstream-20261112/verification.json` 的离线验证 exit0，核对原题、第一轮真实材料、同 CID、计数、终态、接受回执及原始日志。A/B 各 run 的 711 项输入见证、取消 run 的 712 项均前后不变；这不是测试数量。执行的诊断模块已按哈希归档 `executed/`，没有修改历史实验文件来冒充新构件结果。

本阶段新增 8 次正常 A/B 生成、1 次主动取消生成和 1 次正常续聊；主动取消与异常失败分列。没有重做助手/Chromium 构建或声称窗口验收通过。产品无改动，未引入常驻采样、额外模型调用、恢复循环或新状态机。

下一步核对版本差异、未显式给出的发布/分块配置及服务端逐请求时间线。已确认的启动参数不再重复询问；客户端证据和响应 ID 保留，当前未知保持未知。
