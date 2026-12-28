# 模型设置两项 P2：生产改动审查 B

2026-11-27，审查者 `tool_loop_plan_review`。结论：**八个生产文件的实际差异未发现阻断缺陷**；刷新采用明确放弃并整体重载，官方 CAS 和凭据写入合同未放宽；凭据问题沿正式 code 在各自出口呈现。构建、受控自动测试与 Native 部署分开记录，不能据此声称实际 chrome://settings 已更新。

本审对照 `.artifacts/model-settings-p2-20261127/source-before/` 逐个读完八个 diff，追读现行调用者与官方安装包；不构建、不跑测试、不启动模型/浏览器、不修改生产或测试。新增 refresh 九项测试和 existing form 的两行 confirm 调整此前由本审查者编写；本报告对生产改动的审查不是生产作者自审，也不把自己的测试称为独立测试作者验证，实际执行结果以本次读取的原始日志为依据。

## 刷新实现

[assistant_models.ts](C:/Users/admin/Documents/ChatGPT/aegis-browser/apps/browser/overlay/chrome/browser/resources/settings/aegis_page/assistant_models.ts:98) 将同步填充分为 `populateEditor`、用户编辑入口 `loadEditor`、清理 `clearEditor`，没有新增持久状态、自动合并或保存重试。populate 同步更新 source/revision、名称/URL/协议、模型参数映射、Key 清空与 placeholder/hint、模型 ID、候选、dirty；不会发请求、确认或取消。

[reload](C:/Users/admin/Documents/ChatGPT/aegis-browser/apps/browser/overlay/chrome/browser/resources/settings/aegis_page/assistant_models.ts:187) 在请求前捕获 editing 与 sourceId；只有打开且 dirty 的编辑器询问一次放弃确认。拒绝直接返回，不请求 state，也不动草稿或协议选项。确认不提前清内容；state 成功且 [run 的 generation 守卫](C:/Users/admin/Documents/ChatGPT/aegis-browser/apps/browser/overlay/chrome/browser/resources/settings/aegis_page/assistant_models.ts:59) 通过后，才重建协议候选、列表并按同 sourceId 整体填充。期间输入触发原 invalidate、关闭/销毁也退休请求；旧回包不会部分更新新输入。state 失败仍保留原 Key/dirty/revision。

clean 编辑器同样全量重载；其他 provider 排在列表前面不改变编辑目标。sourceId 已删除走 clearEditor＋明确提示，不调用 `populateEditor(undefined)`，因此不变新增。原本新增草稿则明确建立最新 revision 的空新建基线。刷新成功不调用 invalidate，避免给完成的 state 多发 cancel。保留原用户 edit/close 的确认与取消职责。

[Host model-settings.ts](C:/Users/admin/Documents/ChatGPT/aegis-browser/apps/assistant/src/host/model-settings.ts:85) 此次只增加固定凭据错误分类；save 的前置 revision 检查、draftKey、credential 引用/清理、正式 `settings.mutate(..., revision)` 均无 diff。`model-providers` 是跨 provider 的整个设置条目版本，不因只改了 B 就给 A 自动 rebase。已安装 `dsh-settings 0.2.2-rc.1` 仍在 ConfigEditor.edit 回调内部重新核 expectedRevision，未改包。

## 凭据分类及其他出口

| 出口 | 实际改动与边界 |
|---|---|
| [model-probe.ts](C:/Users/admin/Documents/ChatGPT/aegis-browser/apps/assistant/src/host/model-probe.ts:11) | 只扩展两个正式 code 和固定中文映射，保留 MISSING 与 AUTH 的区别。既有配置检查、调用、deadline 与取消优先级不变；不复制官方 Key 正则、不读取原错误正文分类。 |
| [model-settings.ts](C:/Users/admin/Documents/ChatGPT/aegis-browser/apps/assistant/src/host/model-settings.ts:169) | caller cancellation 仍最先处理；discover 等抛出的正式 INVALID/MISSING code 转成 ModelProbeError 的固定安全文案。没有回传原 message/cause/credentialRef。 |
| [transcript.ts](C:/Users/admin/Documents/ChatGPT/aegis-browser/apps/assistant/src/client/transcript.ts:57) | modelFailureNotice 接收正式终态 code，给出“格式无效／缺少 Key”固定提示；不据回答或 provider prose 猜错误。 |
| [model-picker.ts](C:/Users/admin/Documents/ChatGPT/aegis-browser/apps/assistant/src/client/model-picker.ts:86) | catalog.failures 非空显示“有模型连接暂不可用，请打开设置检查”；仅 groups/failures 都空才称未配置。没有读取 failure.message 猜 Key，没有自动选健康 provider、fallback 或放行 Send。 |
| [task-progress.ts](C:/Users/admin/Documents/ChatGPT/aegis-browser/apps/assistant/src/client/task-progress.ts:61) | 只给已存在的正式重试等待补准确原因，不创建重试。requesting 文案及取消/执行合同不变。 |
| [diagnostic-export.ts](C:/Users/admin/Documents/ChatGPT/aegis-browser/apps/assistant/src/host/diagnostic-export.ts:16)、[model-request-diagnostics.ts](C:/Users/admin/Documents/ChatGPT/aegis-browser/apps/assistant/src/host/model-request-diagnostics.ts:39) | 各自 whitelist 增加两个 code，保留原字段白名单、大小预算和原错误/正文省略；没有增加凭据引用、URL、payload 或原 message。 |

官方同版 `dsh-llm` 声明 INVALID_CREDENTIAL 为提供了但不可用的凭据，区别于缺少凭据；默认 retryableCodes 只有 EMPTY_RESPONSE/RATE_LIMIT/SERVER/TIMEOUT/TRANSPORT。pi-ai 的保存引用解析调用官方 assertUsableApiKey；draft discovery 调用官方 normalizeApiKey，网络/HTTP/JSON 错误仍有它们自己的分类。此次八个 diff 没有改 SDK、凭据存储、请求路由或 retry policy。

## 原始日志与驱动处置

证据目录 `.artifacts/model-settings-p2-20261127/`：

- `red-build-attempt1-type-error.log` 是测试 SessionId 品牌类型问题，build exit JSON 为 1；不算产品行为红例。test-only 品牌修正后 `red-build-exit.json` 为 0。
- `red-tests.log` 是 22 tests、7 pass / 15 fail、0 cancelled/skip，exit 1，原件保留；其中旧驱动先保存坏 Key 再打开 UI，官方 catalog 已阻止 Send，不能把未到正式 turn/error 的前置失败当成聊天终态缺陷。修正为合法目录先建会话、另一设置入口再改坏同 route 后，`red-target-tests.log` 仍在实际错误文案处失败（正式错误 code 已是 INVALID_CREDENTIAL，UI 仍通用重试提示），1/1 fail、exit 1，证明此处原展示缺口。
- `green-build-exit.json` 为 0。首轮 `green-tests.log` 为 111 tests、110 pass / 1 fail、0 cancelled/skip，`green-tests-exit.json` 为 1，不改写成整组全绿。刷新九项、真实 CAS、probe/发现、双 route catalog、诊断与默认不重试均已通过。
- 首轮唯一失败发生在“修正 Key 后恢复”的等待：UI click 之后提交准备仍有异步工作，原 Client lastAgentError 尚未清；app 渲染旧轮通用错误，而 app-page.wait 默认先拒绝任何全局 error，再执行新轮完成 predicate。该日志未等到第二轮成功或失败，不能直接认定产品不恢复。现行官方 Session.prompt 会清 lastAgentError，产品没为此改 global error 行为。
- 最终 test-only 调整只允许等待期间存在旧 error，同时将“最终全局 error 消失”加入完成 predicate；保留两个正式 turn/end、末轮 completed、同 SID、DOM 答案含 15、HTTP 总共仅 1 次、页面零错误等断言。`final-target-tests.log` 1/1 pass、0 fail/cancel/skip；对应 final-target build/test exit JSON 均为 0。它补齐原唯一未完成用例，不冒充又跑了一遍 111 项。

刷新真实 Host 用例在 Host 前置 revision 检查之后，于旧 Key resolve 处设门闩；用官方 settings 改另一个 provider，再放行原 save，实际 mutate/CAS 返回 SETTINGS_CONFLICT，配置文件字节不变；显式重新读取后保存成功，B 的外部修改保留，loopback HTTP 调用仍为 0。这比仅由假服务返回 conflict 更有区分力。纯控表单用例与真实 Host 用例都没有外网请求或真实供应商 Key。

凭据 loopback 用例实测非 ASCII、嵌入空格、零宽字符 Key 被官方适配器拒绝且 HTTP 0；预先取消保持 CANCELLED，合法 Key 路径成功。既有 model-probe 回归仍验证 HTTP 401 为 AUTH、空响应与执行中取消。catalog 反例验证坏默认不放行 Send、健康 provider 仍可被用户明确选择并完成，默认值不被偷偷改掉。默认策略下 INVALID/MISSING 零自动重试、已完成工具不重放；新增 retry 文本只是既有事实呈现。

## 限制与部署状态

没有本次源码 blocker。MISSING 的新增回归主要为正式 code 的受控错误/呈现及 sink 投影，不能倒称实际删除凭据引用后的完整浏览器链已测。诊断 code whitelist 的测试直接向 sink 提供已分类 fact；它不证明所有请求准备阶段错误都会产生 llm/stream 观测。provider message 伪装 code 的防线由实际 code-only 调用链核对，本轮未见独立新增的 HTTP 正文伪装码负例。

`native-plan-exit.json` 为 1，scope 明确是 plan、不是 build；原 log 因 allowlist 外 `chrome/browser/devtools/protocol/devtools_protocol_browsertest.cc` 改动停止。这不证明 Native TS 产品逻辑有错，也不证明构建树/EXE 已更新。本审不处理该外部文件，不能拿旧 EXE 或 assistant 普通构建替代新的 chrome://settings 资源部署与实际窗口验收。未启动真实 LLM；本轮不扩大旧 TLA 模型的证明范围。

## 生产审查快照 SHA256

| 文件 | 当前 SHA256 |
|---|---|
| Native `assistant_models.ts` | `5A0523F21762B301B771837BABF2BFA8442353195F5A45DA146F994CE66E1C11` |
| `host/model-probe.ts` | `8698145B47B1DAA13BA5B43DFEE84C496F90B8FEF2C92DCADD5602BE0240246D` |
| `host/model-settings.ts` | `E0EE6222C06D8A2B9C7A28B48F8D3D5FBEF314907075529B5E3EDD7CB8265F13` |
| `client/transcript.ts` | `506D2A5B0B413DE149924E035D74814002A66B9FD98C9D95F0D1CD4F3C4097BE` |
| `client/task-progress.ts` | `65D5CB63159A103D0D7914C454F20A3916428CEDE836E7B0375553AC6683D7FF` |
| `client/model-picker.ts` | `75601A886E5B8D6EDFC97E3AB2CF7D9FC0B4AEED62BBC1DC977F4436CA7B0E19` |
| `host/diagnostic-export.ts` | `904CF262072DFBE89767140933683BB872F36C66548BF41A2C1E7F615DFAC239` |
| `host/model-request-diagnostics.ts` | `F71E6D3FB50B9604FA639DA1D04B9EE6A90ECA1C36A19068550210412381A582` |

本报告由上述源码/差异与落盘日志支持；没有合并、部署或真正浏览器验收的额外结论。
