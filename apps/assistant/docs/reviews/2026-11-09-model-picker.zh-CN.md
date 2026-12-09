# 双模型选择与服务对照

2026-11-09，`codex/assistant-foundation`，基于 `9078fee` 及既有工作树继续；未升级固定 DSH `0.2.2-rc.1`，未改本阶段的 Chromium 原生代码。

## 已接能力与职责

- 部署文件保留原 `aegis-company` Gemma 路由，新增 `aegis-company-qwen`。两个路由一次注册给官方 `LlmPiAi`；URL、真实模型标识、模态及预算只来自可信部署配置。
- 服务实际声明：`192.168.9.101:8001` 的 `gemma-4-26B-A4B-it-uncensored-FP8-W8A16`，最大上下文65536；`192.168.9.120:8001` 的 `qwen3.8-flash-next-uncensored`，最大上下文262144。这些是服务声明，不能仅据部署名证明底层权重来源或实际长文能力。硬件、并行部署和排队配置均未知。
- 两个端点均通过本轮同图的计数、数值及证据边界探针，当前都登记 text/image。不是完整视觉基准。
- 前端输入行增加实际模型名称与下拉列表，没有假“自动”、未接通的思考开关或升级入口。正在回答、提交或切换未确认时禁用切换；保留聊天、草稿与图片。
- Client 使用公开 `binding.ctx.remote.session.modelCatalog/selectModel`；唯一选择事实为官方 `modelSelection` 投影的 `next ?? lastUsed ?? catalog.default`。不写 localStorage 模型状态，不将 RPC 回执冒充投影。
- 切换只改变目标 CID。当前组合没有 `configEditor`，官方保存默认值的尝试实际不写全局设置，因此新会话仍默认 Gemma。若以后引入 configEditor，必须重新评审这个默认范围。
- HTTP 只新增两个官方端点，严格校验参数、CID范围和实际目录成员；不接受 UI 传 URL、预算或模态。复用短 admission fence 防止与发送／重新回答交叉，真实运行态仍归官方 Host。含历史图片的会话不能切到不支持图片的路由。
- 配置仍是原启动命令使用的 `.artifacts/reviews/assistant-search-history-2026-11-08/company-with-search.json`，保留原搜索配置；修改前备份在本阶段证据目录。旧启动命令继续适用。

## 对抗审查及修正

独立审查者 `/root/foundation_runtime_review` 只读核对固定包、调用链、实际差异和证据，未发真实模型请求。

1. 原生选中来源尚未识别时，旧模型 binding 可能仍活着。统一 `releaseBinding()`，同时撤销模型订阅，并核对当前 CID/native selection 有效性；有负例回归。
2. 官方 `refreshProjections()` 在 ready 缓存下不发请求，不能证明切换已同步。改为临时保留目标官方 reference，等待“回执＋正式投影匹配”；失联或未确认保持 pending，并提示重新打开，不能默默放行发送。有真实 TCP/Host/Client 的延迟推送负例。
3. 同 requestId 等旧 admission 后可能覆盖新 holder。改成循环重新读取并获取短 fence。
4. 已兑现 ready Promise 在关闭后的 continuation 仍可能提交。await 后重验 disposed 和操作身份；有精确微任务生命周期负例。
5. 320px 窗口的菜单最初偏出左侧；修正右边距上限，保留至少12px可视间距。实际 Chrome 复验通过。

最终只读复查未发现新的必改问题。审查不是独立复跑或原生窗口验收。

## 验证及证据

目录：`.artifacts/reviews/assistant-model-picker-2026-11-09/`。

- 标准 `pnpm run build` 通过。模型配置、官方切换、双视图、旧CID迟到回执、冷重启、生成中拒绝、推送晚于回执和关闭保护等 **9/9** 定向通过，日志 `model-focused-final.log`。
- 模型相关及原生标签集成定向 **56/56**，`final-regression.log`。最后仅做窄屏定位修正，再核对上述9项及真实布局。
- 实际构建的界面＋官方 Host/Client＋受控模型/原生事实，在自建隔离 Chrome 中核验320/400/520/800宽度、菜单边界、输入宽度、正式选择勾选、Esc、菜单互斥和长草稿，5组检查通过，`model-ui-receipt.json`。不调用公司模型、不接管用户 Profile；不是 Aegis 原生窗口验收。
- 更广组 **69/70**；旧重新回答冷恢复用例仍失败，`regression.log`。它在直接 Host 重启后读取 inbox 就失败，尚未执行重新回答命令，不经过本阶段 HTTP、Client 或 company-model；此前 WIP 文档已有相同失败。本阶段不扩修、不宣称完整回归全绿。
- 两套真实服务直接对照：26题各1次、52个请求；Gemma整题全对19/26，Qwen26/26。逐题字段分数、首content片段、token/s、题目和原始输出在 `逐题统计.md`、`statistics.csv`、`report.json`、`complex/report.json`。4道视觉题复用同一ChartQA图片，不能泛化为视觉全覆盖。
- 用户要求不并行后，所有真实模型测试改全局串行，比较脚本也改为串行；前52次已在该要求前完成，当时两服务各一路。之后正式 Host/Client＋受控原生资料的6次补测，最大实际并发1：六共享页选型及改预算后追问，Qwen正确，Gemma错把容量需求理解成上限。约8333字符的两页资料完整送入，双方正确；该样本未触及12000字符总预算，不冒充截断边界测试。证据 `integrated-report.json`。
- 首版补测采样器误将 `data.stream` 数组当布尔终态，得到空文本；已从同一份正式 journal 离线恢复，未重跑模型。原始日志保留，修正说明在结果中。
- 使用真实部署中的搜索声明做有界串行 smoke：Qwen普通聊天有回复，并实际调用一次 web_search、取得工具结果后给出来源，3个模型请求以内；`full-config-smoke.json`。关闭标题生成以避免辅助推理并发，不使用用户数据。检索结果正确性不因此全部验收。

## 未扩大结论

token/s 使用接口报告的输出 token／完整请求秒数，包含等待，且Qwen报告中包含推理token，不能把它当作纯可见文本解码性能。首token是API首个非空content片段，可能含Markdown符号或空白，不是屏幕像素首字。不同服务地址不证明不同硬件，报告已纠正此前错误表述。

本轮不新增思考档位、不自动挑模型、不放大网页读取预算、不修此前的重新回答冷恢复、维基卡顿或手动共享引起的会话绑定规则。原生窗口中的模型切换与PNG框选仍待用户确认，不能用上述受控证据替代。
