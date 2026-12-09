# ADR-025：用户自选的本地视觉观察辅助

日期：2026-12-01。状态：已实现默认关闭的本地截图观察辅助，并完成相关回归及真实 Native 下载/开关验证；侧栏读图仍有失败，尚未验收通过。详细证据见[本轮记录](reviews/2026-12-01-optional-local-vision.zh-CN.md)。

## 问题与范围

当前 Native 已能读取当前共享 HTML 网页的真实视口截图。主模型不接受图片时，图片不能进入它的请求；不能把截图成功误当成视觉理解，更不能因此恢复已停止或结果未知的旧网页操作。

用户要求可选本地视觉兜底，并询问侧栏拉伸、网页缩放及窗口变化对截图定位的影响。本阶段接入本地**观察辅助**，不开放截图坐标点击，不扩成通用本地模型管理平台。

## 决定与事实归属

```mermaid
flowchart TD
  U[用户：下载并自行开启本地视觉辅助] --> S[Profile 内设置与经过校验的固定模型包]
  A[DSH 主 Agent 自主选择查看网页截图] --> N[Native：核实共享范围与当前文档，捕获视口]
  N --> V{当前主模型支持图片？}
  V -->|支持| I[正式 DSH 图片附件进入原主模型]
  V -->|不支持且用户已开启| L[本机 llama.cpp：一次视觉观察调用]
  S --> L
  L --> T[带来源及捕获时间的辅助模型描述]
  T --> A
  A --> E[现有 Native Actor：独立校验并执行网页操作]
```

- DSH 仍拥有唯一 Agent loop、会话日志、停止与终态。复用现有 `model-probe.ts` 的隔离 Context + 官方 LlmRuntime/PiAi 插件做一次辅助调用；它没有 Agent、Inbox、SessionController 或第二套操作循环。
- Native 仍拥有 Profile、标签、文档、共享读取及真实输入权限；截图和辅助模型的描述均不能充当操作完成回执。
- 用户主模型支持图片时沿原路径；只有不支持图片且本地辅助已开启、包已验证时才允许辅助读图。主模型网络出错不触发静默切换提供方。
- 辅助模型只收到这次截图与有界问题，不收到全部会话。返回文字明确属于模型观察，不伪造节点 ID、坐标执行权或成功状态；结果通过正式工具事件交回主模型。
- 这是网页截图辅助；本轮没有把用户上传图片的全局准入改为自动辅助路由。

## 设置、资源和生命周期

默认关闭，不自动下载，不自动加载。设置页复用已有模型设置载体，短请求启动/查询/取消下载，显示真实进度；下载完成仍保持关闭，由用户开启。下载前说明模型、约 1.6GB 下载量、本地资源消耗，以及视觉描述可能随主对话交给当前模型服务。

固定候选为官方 Qwen3-VL-2B-Instruct 的 Q4_K_M 主权重与 Q8_0 projector，模型仓库 revision `52d6c8ffea26cc873ac5ad116f8631268d7eb503`；配套官方 llama.cpp b12445 CPU portable，源码 commit `ef3848f9d7d4cf7b6b2abfc3b4c960b55d6d9e91`。实际字节数、SHA256、许可证及官方来源固定在资源清单；不接受模型/网页传入的下载地址、路径或命令。

包使用流式下载、增量校验和完整校验后提交；取消、失败和磁盘不足不得生成可用状态。关闭设置时终止正在进行的辅助推理；只结束本服务持有的子进程。并发有界，不建立后台任务队列。

本机运行器绑定 127.0.0.1 与临时端口，每实例随机鉴权；关闭 WebUI、slots 与 MCP proxy，使用必要环境白名单，不继承云 Key 或 LLAMA_ARG_*。实际参数须来自 b12445 的 help，不能照搬更新版本参数。只连接自己持有、存活且鉴权身份匹配的进程，不复用任意已有本机服务。

Windows Native 为每个 Host 持有不继承的 kill-on-job-close Job。Profile 退出或 Host stdio 断开沿原 Fail/Child 清理路径关闭 Job，覆盖本机运行器后代；不是按进程名全局结束。LaunchProcess 的 Job 分配并非启动前原子挂接，不作此保证；模型只能在 Host 已就绪且用户开启后按需启动。

Host 的普通就绪不等待整包校验。首次视觉使用可取消地等待已在途的校验，设置 state 仍为短查询；不重复起校验或下载，等待期间关闭/换代会拒绝旧调用。完整请求的90秒预算包括这段等待。CPU观测可能较慢，不能靠调大预算或采用截断文字来宣布通过。

## 几何与未知结果

截图是某一时点的观察。现有 capture 校验 RWHV 身份、bounds 和 DSF，但不保证网页 zoom、滚动或同尺寸 DOM 重排未发生；释放后的 captureId 也不是永久点击凭证。

因此本阶段不给 `x/y` 点击接口。以后若增加视觉定位，应复用 Actor 已有 DIP/frame/hit-test 链，将模型候选绑定为当前页面的一次性目标，并在输入前再验。截图预处理、原始像素与 DIP 的变换必须可追溯；发生侧栏拉伸、zoom、滚动或全/半屏切换后，刷新观察而不是简单平移旧坐标。真正 unknown 操作先核实业务状态，不盲目重放。

## 取舍与验收门

- 采用现成 llama.cpp 和官方 DSH 适配，不自行实现推理协议；未选外部 Ollama 安装作为用户的隐藏前提。
- CPU 可覆盖没有可用独显的设备，但速度较慢。独立候选在本机约 18 秒/张，细节题有“看不清”；不能宣传万能识图或稳定精确点击。
- 必测：默认关闭零下载/零进程；真实进度、断流/损坏/取消；关闭中途拒绝迟到结果；Profile 隔离、重启持久；主模型图片路径不回退；text-only 请求不混入图片块；真实本机 cold/warm；真实 Aegis 多轮、停止、切模型/强度；Host 单独被杀且浏览器仍活时后代退出。
- 通过构建、受控合同、本机模型推理和真实 Aegis 业务验收分别记录。不得用单次 HTTP 成功宣布整体 CU 已验收。

## 成熟参考

- [Chrome 本地模型下载交互](https://developer.chrome.com/docs/ai/inform-users-of-model-download)：可用性检查、用户触发及进度。借鉴交互，不声称 Aegis 可直接取得 Google 的模型服务。
- [llama.cpp 多模态说明](https://github.com/ggml-org/llama.cpp/blob/ef3848f9d7d4cf7b6b2abfc3b4c960b55d6d9e91/docs/multimodal.md)：主权重、projector、正式 OpenAI-compatible 接口。
- [Qwen 官方模型](https://huggingface.co/Qwen/Qwen3-VL-2B-Instruct-GGUF/tree/52d6c8ffea26cc873ac5ad116f8631268d7eb503)：固定版本的通用视觉模型，不沿用先前专项 CU 权重。
- [Claude CU 截图坐标与偏差说明](https://platform.claude.com/docs/en/agents-and-tools/tool-use/computer-use-tool#size-screenshots-to-fit-image-limits)：截图缩放与坐标反向映射，不保证模型每次定位正确。

独立改前审查与源码证据：`.artifacts/vision-fallback-20261201/plan-review.md`、`local-vision-host-plan-b.md`、`native-grounding-geometry-plan.zh-CN.md`。

后续对照了 CodeBuddy 当前 `vision-routing.mjs` 与其固定 Qwen Computer 驱动。采用其紧凑、只读、不把视觉解释当回执的方向；未迁移桌面执行器、整窗截图默认策略、服务特定thinking参数或裸XY入口。其 HTTP 视觉别名与 Aegis 本机2B的硬件/权重不同，不作为同条件模型速度基准。对照证据：`.artifacts/vision-fallback-20261201/cbd-vision-comparison.zh-CN.md`。
