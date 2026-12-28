# CU 工具目录与执行条件：阶段记录

2026-11-26。**36项受控自动回归与真实 Native/Ollama 四段同源任务通过；MCP等后续问题仍开放，整体目标继续进行。**

## 已核对的症结和取舍

用户原会话 `d4ca2d49-f6dc-4334-a2df-711d285e4cac` 的 21 次 UNKNOWN_TOOL 中，对应工具确实不在当次正式目录内。当前代码把尚未观察网页与硬件/版本是否支持混在工具 `when` 中，新请求必须先成功观察才会公布开页/导航等名字。这是已证实的一类诱因，不能解释全部 CU 失败。原调用还存在缺 `source_id` 的参数问题，本次不会偷偷补参。

同版 DSH rc.1 的实际顺序为 `inbox.claim → tools.resolve → systemPrompt.assemble → pre-step → model`。工具目录在 pre-step 之前冻结，pre-step 可刷新上下文，不能事后重算这次请求的工具目录。没有修改 SDK，也没有加第二个目录状态机。

产品层现在只负责：

- 用现有 Native 硬能力/版本与请求范围公布受支持工具；
- 执行时核对当前请求、有效权限、导航交接、精确目标文档和当时冻结的来源批次；
- 只有有效目标缺观察时抛公共 `HarnessError` 的 `observation-required`，交回官方工具结果供模型纠正；
- 取消、撤权、换 RID 与导航 pending 不伪装成“再观察就好”。

官方 Host/Client 继续负责日志、批次、取消与终态；Native 继续负责真实文档、授权 revision、Actor 和最终派发。

## 实际修改

| 位置 | 行为 |
| --- | --- |
| `src/host/action-tools.ts` | generic action、navigate、open、activate、enter 不再仅因没有观察而从目录消失；保留各自版本与硬能力门。 |
| 同文件执行边界 | 在审批/派发前按目标核对，观察 A 不能为 B 放行；支持新建工作页的精确 source/doc，不强求它属于原共享数组。 |
| 同文件 linked 路径 | 仅观察/普通填写；观察绑定 RID、source、doc 与 linkedSources 批次，旧批次不能继续 fill，click/scroll 不开放。 |
| 同文件开页复用 | `findCreatedTab` 早退移到精确前置校验之后；await 后再查取消、scope/RID、硬能力与导航状态，迟回不能变成成功。 |
| 既有自带观察的工具 | reload/history/set_checked 保持既有语义，不套外部观察门。 |

## 自动验证及独立审查

标准 JS 构建通过。六个测试文件的统一执行为 **36/36**（33 个顶层项＋3 个子项），退出码 0，无取消/跳过，自然退出。

证据：[`cu-catalog-reviewed-build.log`](C:/Users/admin/Documents/ChatGPT/aegis-browser/.artifacts/settings-repair-20261126/cu-catalog-reviewed-build.log)、[`cu-catalog-reviewed-tests.log`](C:/Users/admin/Documents/ChatGPT/aegis-browser/.artifacts/settings-repair-20261126/cu-catalog-reviewed-tests.log)。

| 场景 | 已实际验证 |
| --- | --- |
| 首步无观察、未预授权 | 五种受支持名字在目录内；明确观察错误，零审批/Actor/派发；第一次真实观察才审批。 |
| 目标 A/B 与同批次 | A 观察不为 B 放行；B 观察后按同一批次可只填写一次；缺 source_id 不补猜。 |
| 等待复用查询 | cancel / revoke / 换 claimed RID 后，迟回不能返回 existing-task-tab 成功，零开页/写入。 |
| linked | 同批次有效填写；换批次/换 RID 旧填写拒绝，拒绝进入下一模型上下文；所有阶段 click 拒绝。 |
| 导航/版本/旧引用 | 原同源导航、新文档、后台工作页、旧 Native 不支持能力等回归保持。 |
| 旧执行器停止失败后 steer | 上下文仍 unavailable/pageActions=false；即便模型故意调用冻结目录中有效 browser_action，也进正式权限拒绝；无新审批/Actor/派发，steer 入档一次，同轮普通回答 completed。 |
| 暂停继续展示 | 两例真实 Host/Client/HTTP/built app：迟回/SID、Inbox→正式 claim、冷重开、复制/Markdown 不露内部 cue，模型/日志仍保完整 cue。 |

独立审查者已亲读实际差异、负例和最终日志，没有发现新增阻断。这里的模型、provider/Native 事实受控，不是 Chromium 实机或真实模型验收。

### 原失败和测试校准

- `cu-catalog-red.log`：首模型目录缺支持的 browser_action 的真实红例保留。
- 第一轮 25 pass / 5 fail / 4 cancelled 保留于 `cu-catalog-ready-tests.log`；其中测试缺官方 approval 服务、未给审批来源、旧目录断言等原因分别定位，未改产品装作成功。
- 原“pre-step 变 unavailable 后 header 必须立即删工具”的断言与 rc.1 冻结合同不符。改为更直接的权限不变量：故意调用确在正式 header 内，结果必须权限拒绝；排除 UNKNOWN_TOOL/缺观察造成的假零派发。没有改 false 权限事实或删掉业务断言。
- 新继续展示测试的 Client 未 refresh、失败清理和历史按钮就绪问题已修测试本身，原日志保留。最终两例既有单跑自然通过，也纳入统一 36 项。

## 真实连续测试的实际边界

本轮已用真实 Ollama `deepseek-v4.1-flash:1017`、实际 Aegis 侧栏和隔离普通网页执行四段连续任务。实际目录与调用为产品 **Playwright workspace**，因此不能当 Native browser_* 修复的验证。

| 场景 | 当前结果 |
| --- | --- |
| 共享页仍可普通问答、不操作 | 通过；零浏览器工具。 |
| 称呼/备注/草稿勾选与核对 | 通过；实际字段与零提交已验。 |
| 后台开指南→读校验码→回表单回填 | 结果达成、路径未通过：真实新标签存在，码和回填正确、零提交；但模型的后台建页请求两次被scope拒绝，实际在原标签 goto指南→goBack 后读取/回填，不能计为完整后台读取成功。 |
| 点下一页→填写→点回原页 | 未完成。120 秒测试上限前 24 次工具调用、23 个结果、3 次点击超时，没有正式 turn/end；原失败保留。 |

证据：[`stages.json`](C:/Users/admin/Documents/ChatGPT/aegis-browser/.artifacts/settings-repair-20261126/native-cucat-a01/stages.json)、[`journals.json`](C:/Users/admin/Documents/ChatGPT/aegis-browser/.artifacts/settings-repair-20261126/native-cucat-a01/journals.json)。

最后一项没有 UNKNOWN_TOOL。两种目标写法均找到真实链接，随后停在官方 Playwright 的 visible/enabled/stable 等待。帧调度/后台状态是源码支持的待证假设，**尚不能说是控件禁用、模型能力差或已确定产品根因**。不采用 force click、拉长超时或网站特判来遮掩。

已在手工 ScenarioDriver 增加显式 Native 测试分支，避免它无条件开启 AI-control、自动给 Host 注入 Playwright endpoint。该开关只改变测试装配，产品后端选择未变；Native 增量构建和实际 browser_* 调用已随后完成，详见末节；此处保留前次 MCP 快照。

## 仍开放

Native/真实 LLM 回归、上述 MCP 点击等待和无进展收敛、跨站导航与新文档读取授权、真实网站资料预览、视觉对照、Gemma 服务恢复、异机和最终候选包刷新仍未关闭。形式模型只证明其有限抽象，不替代这些运行证据。


## 后续真实 Native 与形式验证（已实际完成）

前文“真实 Native 待验证”是此前快照。本阶段随后使用已构建回执 `assistant-dev-20261126T122130444Z`，真实 Ollama `deepseek-v4.1-flash:1017`、实际侧栏、官方 Host/Client 与 Native Actor，完成同 SID 的四个连续 turn。没有外部 Playwright 工具调用，四轮均正式 completed，工具错误为零、HTTP 提交为零；Native GTest 与进程正常结束，未强制终止，运行时哈希前后一致。

| 连续场景 | 实际用时（含 UI/页面后置核对，不含随后截图） | 结果 |
| --- | ---: | --- |
| 共享页面中普通书签问答 | 1.880s | 无浏览器工具/审批。 |
| 填称呼、备注，确保勾选草稿 | 13.515s | 实际字段符合，未提交。 |
| 后台开指南、读码、回原表单回填 | 11.038s | 真实 created tab / 新页观察；校验码回填正确，其他字段不变。 |
| 实际点下一页、填确认文本、点回表单 | 11.037s | 正式 Native 观察中 node28 的 field_value 为“完成”；返回后草稿完整，trusted 下一页点击为 true。 |

每个 CU turn 仅一次任务权限审批，不按每次点击/填写重复审批。依据 `approval/asked.callId` 关联正式 `tool/call.turn`，不能按 approval 事件本身不存在的 turn 字段过滤。实测工具包括 `browser_observe / browser_action / browser_set_checked / browser_open_tab`；未声称覆盖 activate、enter 或所有导航变体。

证据：[`stages.json`](C:/Users/admin/Documents/ChatGPT/aegis-browser/.artifacts/settings-repair-20261126/native-cucat-n01/stages.json)、[`journals.json`](C:/Users/admin/Documents/ChatGPT/aegis-browser/.artifacts/settings-repair-20261126/native-cucat-n01/journals.json)、[`verification.json`](C:/Users/admin/Documents/ChatGPT/aegis-browser/.artifacts/settings-repair-20261126/native-cucat-n01/verification.json)、[`exit.json`](C:/Users/admin/Documents/ChatGPT/aegis-browser/.artifacts/settings-repair-20261126/runs/cucat-n01/exit.json)、[实际侧栏截图](C:/Users/admin/Documents/ChatGPT/aegis-browser/.artifacts/settings-repair-20261126/runs/cucat-n01/catalog-stage-4.png)。

这是 headless 原生集成、受控普通网页与真实模型成功路径；不是公开网站、手工桌面视觉验收、所有异常路径或全产品验收。Node 为此轮控制器指定的可信 24.22.3；尚未据此宣称候选目录中 Node24.22.1/runtime 已重新复测。本轮 Native 成功也不能推翻前文 MCP 失败，两种工具输入/后端不同。

新增 [ActionCatalog 有限模型审查](../../formal/ActionCatalog-review.zh-CN.md)也完成：安全主模型 13,269 生成/9,085 不同状态，4 个稳定 progress 配置，10 个单门故障负例，均匹配各自预期。根任务已独立读核模型映射、15 份原始 TLC 日志/exit 与源码 SHA256：[`root-evidence-audit.json`](C:/Users/admin/Documents/ChatGPT/aegis-browser/.artifacts/formal-20261126-action-catalog/run-final-203026/root-evidence-audit.json)。正例 exit0，故障例 exit12 且命中指定权限不变量；不是将任意失败算反例。

当前可关闭 C01 的“支持目录与精确执行门分离”已验证范围，保留 MCP 点击等待、持续失败收敛、跨站授权和公开网站等后续问题。


### MCP 原轨迹判据复核

原始 stages.json 的第三项 passed 保留为当时按“实读码/回填/存在新页”得出的记录，没有覆写。随后逐项核对正式调用：seq70 Ctrl-click指南，seq82/94的browser_tabs(new)两次被scope拒绝，seq99再click指南，seq106原标签goto指南、seq113goBack、seq120回填。此序列证明读码结果，却不证明在新后台页读取；本报告已将该路径降级，后续不再合称MCP三项完整通过。

无LLM的首个actionability探针未复现，且newPage/bringToFront未覆盖上述goto/goBack关键序列；其后台变量也未成功成立。补测将按实际导航历史序列和同版Node重放，未证之前不修改点击实现。
