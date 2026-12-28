# Gemma思考档位核验

2026-11-09。用户追问Gemma有没有思考档位，以及最低档表现。只核对当前公司Gemma服务和固定版本源码，没有新增模型推理、改产品或服务配置。

## 当前结论

当前 `192.168.9.101:8001` 的 vLLM `0.20.0` 接口接受 `reasoning_effort=low/medium/high`，但不能因此认定Gemma会按档位减少思考。在实际render边界，已测的low／high没有落实成不同的模型输入或生成预算；目前只核实了开／关两种可区分配置，不存在已验证有效的“低档”成绩。

## 实际渲染证据

使用同一道费用题、相同系统提示、temperature=0、768输出上限，7次顺序调用 `/v1/chat/completions/render`。该路径只渲染输入／参数，未执行生成。完整request和response保存在根目录 `.artifacts/reviews/assistant-gemma-effort-2026-11-09/`。

| 请求配置 | 输入token数 | 与普通开启的关系 |
|---|---:|---|
| 默认 | 181 | 预填空thought，和开启不同 |
| `enable_thinking=true` | 178 | 开启基线 |
| 只传 `reasoning_effort=low` | 181 | 与默认完全相同，未变成轻量思考 |
| 开启＋顶层low | 178 | 与开启完全相同 |
| 开启＋顶层high | 178 | 与开启完全相同 |
| 开启＋模板kwargs内low | 178 | 与开启完全相同 |
| 开启＋模板kwargs内high | 178 | 与开启完全相同 |

除了随机request_id，开启基线和上述4种low／high组合的完整GenerateRequest相等，包括token_ids、sampling_params、模态features和传输参数；sampling_params均未暴露thinking_token_budget字段，没有体现不同的单独思考预算。字段缺失不表述成服务显式返回null，也不推导预算禁用或无限。`render-comparison.json`保留哈希与字段比较。

这是当前服务在渲染边界未产生不同档位的证据，不是low模式的GPU性能实测。不将“参数被接受”冒充档位有效，也不把再次得到不同延迟或答案当成档位生效证明。

## 固定源码和模型模板对照

- [vLLM v0.20.0 ChatCompletionRequest](https://github.com/vllm-project/vllm/blob/v0.20.0/vllm/entrypoints/openai/chat_completion/protocol.py) 的 `build_chat_params` 将reasoning_effort传给模板；另有独立的thinking_token_budget字段进入生成参数，两者不同。
- [Google官方Gemma模板](https://huggingface.co/google/gemma-4-26B-A4B-it/blob/main/chat_template.jinja) 使用enable_thinking布尔值，当前正文不引用reasoning_effort。公开官方模板不是公司服务模板的身份凭据；对实际部署的判断以公司render输出为准。
- 最新vLLM文档中的自动开启逻辑不能直接替代0.20.0部署事实。当前实测单传low仍与默认渲染相同。

## 已有表现和后续边界

前两轮真实推理证据仍适用：默认Gemma19/26，首正文中位0.235秒；开启24/26，首正文中位19.869秒。本阶段不产生新的准确率或延迟成绩，不能将其中任一组改名“低档”。原26题的小样本、非同期、来源字段歧义等限制见[开启思考记录](2026-11-09-gemma-thinking.zh-CN.md)。

要形成折中档，需要另外验证服务的思考token预算或其他明确机制：既要实际约束思考，又要保留最终答案，不能只降低max_tokens使答案被截断。这不等于Gemma已提供原生low档，本阶段未开展这类推理试验。

独立审查者 `/root/foundation_runtime_review` 最终只读复核通过：七份基础payload、181／178输入token、哈希及完整生成对象比较均独立复算一致；没有访问模型服务。原“思考预算null”口径已改为字段未暴露。结论只限当前服务已测渲染路径，不将CPU结果冒充真实低档推理，不推广所有Gemma版本。
