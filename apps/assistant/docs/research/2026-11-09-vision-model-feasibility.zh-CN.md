# 26B 视觉 API 与 2B 本地兜底核验

日期：2026-11-09。用户提供 GCSA 的 LFM3-VL-2B GGUF，并说明同事建议 26B 走 API、2B 放用户本地兜底。本轮为模型与部署可行性核验，不改助手产品代码、DSH 版本、服务配置或浏览器运行版，不进行 Computer Use。

**已确认：公司现有 Gemma 26B API 能处理真实图片并流式回答；GCSA 2B Q4＋projector 也已在本机纯 CPU 上完成相同的两张基础测试。** 该结果不覆盖复杂中文截图或长任务。路线建议为“26B 主力＋本地基础模式”，模型独立于浏览器按需下载，详见[提案 ADR-007](../ADR-007-remote-primary-local-vision-fallback.zh-CN.md)。

## 1. 26B：真实请求证据

读取现有可信开发配置，`/v1/models` 返回 `gemma-4-26B-A4B-it-uncensored-FP8-W8A16`，服务标记为 vLLM、上下文 65,536。没有借用其他产品凭据，没有更改现有配置。

测试图片由本机生成，不含用户截图／网页或公司资料。两张 800×460 PNG 使用不同随机五位数字和红圆／蓝方块数量；两次使用同一个不含答案的中文问题，仅通过 `image_url` 内嵌 PNG 字节提供视觉信息。请求采用 `/v1/chat/completions`，`stream:true`、`temperature:0`、`max_tokens:256`。

| 图片 | 图片真值（数字／红圆／蓝方块） | 模型实际结果 | 首个可见文字 | 整轮耗时 | 终态 |
| --- | --- | --- | --- | --- | --- |
| A | 53220／3／2 | 全部一致 | 0.802 秒 | 2.066 秒 | HTTP 200、`finish_reason:stop`、`[DONE]` |
| B | 43314／1／4 | 全部一致 | 0.744 秒 | 2.013 秒 | HTTP 200、`finish_reason:stop`、`[DONE]` |

这确认的是**该部署的图片输入与基础识别链路**，不只看 HTTP 成功或模型说“我能看图”。它不是中文长截图、微小字体、复杂图表、多图、视频、Computer Use 或助手原生窗口验收；两次耗时也不是压力测试或服务 SLA。

## 2. 2B：仓库与运行前提

已从 Hugging Face 官方 API 和固定修订原文核对，不以搜索摘要代替文件内容：

- 仓库：`GCSA-AiLab/LFM3-VL-2B-Uncensored-GGUF`，修订 `bb1eb5de4358e565ebbbc38398b959e005d5a5da`。
- 基座：`LiquidAI/LFM3-VL-2B`；其本次核对的修订为 `71d8e745d97c224984e0f20412f532a5ce9dfd3e`。
- 作者说明保留视觉编码器；必须同时加载语言 GGUF 和 `mmproj-LFM3-VL-F16.gguf`，仅语言权重不能看图。
- Q4_K_M 为 **1,099,627,136 字节**，projector 为 **378,995,296 字节**，合计 **1,478,622,432 字节，约 1.48 GB／1.38 GiB**。这是文件大小，不是峰值内存／显存。
- 官方基座要求 llama.cpp **b11960／v0.8.0 或更高**。部署页旧通用下载表还列 b7075，不能照旧表取包。本次固定官方 CPU x64 **b12211**，实际 `--version` 返回 `0.9.0-dev / build 12211 / commit 7d7f02875`。
- 官方基座明确不推荐多轮对话或复杂推理。GCSA 的既有报告只评 BF16 源模型，未分别评测量化包，也不是本产品截图／中文阅读任务的验收。因此本地候选先限定为基础视觉和短任务。

原生硬件核对：Ryzen 7 4800H、8 核 16 线程、可见物理内存约 31.4 GiB；GTX 1650 Ti 4 GiB，当前驱动 457.49。选择可移除 CPU 运行时验证，未安装驱动、CUDA、Ollama 或其他系统依赖。4 GiB 显存不构成全 GPU 加载及流畅运行保证。

许可证文件为 LFM Open License v1.0，并非 Apache／MIT。商业内置分发前须结合公司情况核对该文件的适用条件和分发要求；本轮不作公司适用性结论。

## 3. 本地试跑状态

普通下载曾超时，改为严格核对 Content-Range 的可续传分段；仅写入独立忽略目录。CPU ZIP、语言 GGUF、projector 均通过固定大小及 SHA256 校验：

| 文件 | SHA256 |
| --- | --- |
| b12211 CPU ZIP | `23729000408c6968faf5e322afc99319d3b8c576ba872ef7663d9b89810090f3` |
| Q4_K_M | `37eda1fafa67521e35429908cec357d5acab68002bc82409dc0495195f9a928d` |
| projector | `bd8407643d6daeca76737141e8a85602d84ed8747d587f5d85de4e492f4dc8ff` |

本机实际启动 CPU 版 `llama-server`，仅监听 `127.0.0.1` 的临时端口：6 线程、context 4096、单 slot、GPU offload 为 0、reasoning budget 为 0；使用内嵌模板，没有自造提示模板。就绪用时 **2.091 秒**。它并非 128K 长上下文或默认思考配置的速度测量。

| 图片 | 结果 | 首个可见文字 | 整轮耗时 | 终态 |
| --- | --- | --- | --- | --- |
| 同一图片 A | 数字／红圆／蓝方块全部一致 | 4.289 秒 | 5.231 秒 | HTTP 200、`stop`、`[DONE]` |
| 同一图片 B | 数字／红圆／蓝方块全部一致 | 4.316 秒 | 5.411 秒 | HTTP 200、`stop`、`[DONE]` |

两次仍使用相同不含答案的问题，并发送相同 PNG。启动器有外层就绪预算及 240 秒探测进程总超时，结束后仅终止自己创建的 server；没有关闭浏览器或已有服务。记录中的 server exit code 1 为 Windows 主动 terminate 的结果，不以此推断推理崩溃。server 已停止，模型文件保留供后续复用。

因此可以说“这个固定 Q4 包在这台电脑上完成了基本图片识别”，尚不能说“所有电脑上都可流畅兜底”。没有量化峰值进程内存，也没有 GPU、中文小字、多图、多轮、视频或并发质量结果。

## 4. 为什么助手现在仍然看不到图片

服务具备视觉，与产品已送出图片是两回事。当前源码仍为：

1. `company-model.ts` 模型输入只注册 `text`。
2. `app.ts` 提交 `attachments: []`。
3. `transport.ts` 的 `session/prompt` 只允许一个文字 content block。
4. `browser-context.ts` 明确 `screenshot:false`。

本轮未修改上述门槛。固定 DSH 的附件与 LLM 类型已有持久图片引用、按模型准备图片和能力判断的正式合同；后续应接通截图／粘贴、官方上传与持久化、历史展示、模型图片请求，不只把 `text` 改成 `text,image` 就宣布完成。

## 5. 结论与后续门槛

建议先利用已验证的 26B 接通正式图片输入，减少同时排查模型和浏览器两条链路的变量。本地服务与远端共用图片消息和同一官方会话，明确提示本地降级；不引入第二个 Agent 循环，不在流中途混接模型，不在用户停止后改由本地继续。

本地“能载入／能回答”还须与“可给普通用户兜底”分开。后者至少要验证真实中文截图、短文本摘要、取消、冷启动、峰值内存、限额／断网、模型未安装和恢复远端；网页检索离线不可用、多页长历史需预算处理，均不得隐藏。

安装包问题已与用户说明：若捆绑两份权重，会多出约 1.48 GB 文件及运行时；建议按需下载，离线电脑提前部署。该建议获用户同意，尚未实施打包或下载管理器。

独立审查确认 26B 的 PNG 哈希、实际图像、问题和答案相符，未把真值发入模型请求；同时要求降级提案明确首字前超时的在途执行风险、用户停止优先，已补充。读流内部计时检查不是硬总期限，本地另有外层进程超时；不把这一点伪装成产品取消验收。

本地试跑后，审查者另只读核对 local 结果、server 日志、CPU 参数、两图终态和进程收尾，与记录一致，未重复调用模型。三份最终下载另经只读复核，大小与 SHA256 均匹配。清理冗余下载分片的操作被自动审批以“blocked by policy”拦截，未提供细因；没有换路径绕过，分片保留，不影响模型文件或上述结果。

## 6. 来源与本机复验入口

- [GCSA 固定模型卡](https://huggingface.co/GCSA-AiLab/LFM3-VL-2B-Uncensored-GGUF/blob/bb1eb5de4358e565ebbbc38398b959e005d5a5da/README.md)／[固定文件 API](https://huggingface.co/api/models/GCSA-AiLab/LFM3-VL-2B-Uncensored-GGUF/tree/bb1eb5de4358e565ebbbc38398b959e005d5a5da)
- [官方固定基座说明](https://huggingface.co/LiquidAI/LFM3-VL-2B/blob/71d8e745d97c224984e0f20412f532a5ce9dfd3e/README.md)／[LiquidAI 部署要求](https://docs.liquid.ai/deployment/on-device/llama-cpp)
- [llama.cpp b12211 官方发行](https://github.com/ggml-org/llama.cpp/releases/tag/b12211)／[多模态接口说明](https://github.com/ggml-org/llama.cpp/blob/master/docs/multimodal.md)
- [固定许可证](https://huggingface.co/GCSA-AiLab/LFM3-VL-2B-Uncensored-GGUF/blob/bb1eb5de4358e565ebbbc38398b959e005d5a5da/LICENSE)

本机 `.artifacts/reviews/assistant-vision-feasibility-2026-11-09/` 保存合成 PNG、真值清单、探测脚本、`remote-results.json`、`local-results.json`、`local-execution.json`、server 日志、下载清单及校验值。它们不含用户资料和密钥，仍是未入库本机证据，不代表另一台机器可以直接取得。远端权重本身不可从本次客户端请求证明身份，模型名称来自配置及服务发现。
