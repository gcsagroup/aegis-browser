# 平层工具执行记录：实施前独立审查 B

2026-11-27，`tool_loop_plan_review`。结论：**可以在现有 DOM Client 内小范围实现，无需迁移聊天栈或增加执行引擎；实施前必须收紧返回资料文案和搜索错误去重覆盖两个合同。** 本文是方案审查，不是实现验收，也不把计划中的风险写成已发生产品缺陷。

只读了两份方案、现行 transcript/order/app/task-progress、来源与审批组件、Native actions/Host action-tools、PW post-execute、公开读取与文件解析，并核对已安装 rc.1 的 Session/tools/approval 合同和固定源码树里的 UI slots/turn-process/records。没有修改产品或测试、构建、运行模型/浏览器。

## 必须收紧的两项

1. **`publicReadOutcome=returned` 不能写成“已返回正文／正文读取成功”。** [当前 helper](C:/Users/admin/Documents/ChatGPT/aegis-browser/apps/assistant/src/public-read.ts:14) 对普通非空文本、没有 markdown 的完整对象都可能返回 returned；[Host 自身提示](C:/Users/admin/Documents/ChatGPT/aegis-browser/apps/assistant/src/host/public-read-receipts.ts:34) 明确只表示工具返回资料，不保证全文或逐项核实。最小成功文案应是“已返回网页资料”，已知 truncated 再称节选。合法 pageReadingDisplay 可以陈述“已返回指定范围片段／查找未命中”，搜索资料与真实 FileBlock/交付 metadata 则各用自己的语义，不上升为目标问题已解决。
2. **`processHasSearchFeedback` 必须表示所有待覆盖错误都确有可见承载。** 可选参数默认 false 是合适的兼容边界；不能凭 `some(search)`、一个过程错误或“过程区存在”就隐藏原短状态。[来源 evidence](C:/Users/admin/Documents/ChatGPT/aegis-browser/apps/assistant/src/client/transcript.ts:237) 在重答时沿用旧 searches，而新版本不应复制旧 operations；插话拆段后 evidence 又仍汇总在 tail。部分覆盖时简单 boolean 会吞掉未承载错误。按既有 `search.key = turn:step:callId` 做全覆盖核对：只有全部相关非取消错误均在当前实际显示的过程摘要中被覆盖时才置 true，否则保留“搜索遇到问题”。不按 query 猜关联，不删除错误事实，不引入 Host 去重状态。

根的补充已修正原表格另一处重要歧义：副作用工具的 `isError`、ABORTED 或传输失败不等于“没有执行”。现有 PW TOOL_OUTCOME_UNKNOWN 本来就是 isError；官方 tools 在 body 已调用后取消也可替换成功结果为 ABORTED。只有已验证 not-applied、未派发或正式拒绝/not-sent 才能写未成功/未获批准；其余操作效果仍未确认。读取/搜索没有页面写入副作用，可说本次检索/读取未成功，但不把超时说成站点不存在或未找到资料。

## 最小投影接线

- 新纯模块接正式 `tool/call` 与匹配 `tool/result`，键为 SID/turn/step/callId，排序按 call 的 seq；实时 delta、reasoning、模型自述动作不新增记录。正式 call 只证明请求进入工具流水线，审批或派发前仍可被拒绝，标题用“操作记录”，不把条数称为“已执行 N 次”。结束时间只取对应结果事件；历史缺头不补名字、对象或耗时，不能用结果时间冒充开始时间。
- currentTools 是瞬时进度，result/turn-end 后会删；不能拿它当历史列表。新展示数组从同一官方事件窗口重建，不持有运行队列、权限、重试或恢复命令。结果只更新完整键对应的历史条目，不能因当前 activeTurn 改变而把旧结果接给新问题。
- [orderTranscriptRows](C:/Users/admin/Documents/ChatGPT/aegis-browser/apps/assistant/src/client/transcript-order.ts:70) 的 group 当前先 spread original，再清空 answers/files/evidence。新增 operations 后必须同样先清空，再按每条 operation.step 归属加入，并由 operation 本身创建分组。否则只有工具、没有答案/附件的插话前段会丢失，或整轮清单重复到每个问题段。[末尾 row filter](C:/Users/admin/Documents/ChatGPT/aegis-browser/apps/assistant/src/client/transcript.ts:384) 也必须计入 operations.length。无需重写 claim/step 排序算法。
- 不在 regeneration 的旧 evidence 复制分支复制 operations。新文字重答没有新调用就没有“重新执行”记录；选择旧版本仍能查看旧版本实际过程。复制与导出继续使用正式回答文本，不从 disclosure DOM 或动作标题生成回答。
- SessionEventWindow.hasMore 表示较旧历史尚未加载，不能把当前条数当整项任务总数。没有 result 不等于仍在运行；结束、停止、冷恢复旧未闭合轮次、孤立结果都保留“不完整／结果未确认”。只有当前正式 owner 的待决 call 才能显示进行态。可传入现有窗口/owner 事实，不需要另建状态库。

## 领域结果及审批边界

Native 顶层 structured result 只能在已匹配的 Native 工具名与 Host 检查过的产品合同中解释。不能跨到 MCP/PW 文本查找相同的 status。现有 [parseActionResult](C:/Users/admin/Documents/ChatGPT/aegis-browser/apps/assistant/src/browser/actions.ts:120) 绑定请求 source/document/url 并校验状态；Client 只做有界安全投影，不复制 Buffer/APC/全部 Node 校验器。

`applied` 的文案限定于相应动作；提交点击/回车只证明派发，不证明提交成功或可以再试。createdTabId 只说标签已创建；document-changed 只证明文档变化，不证明目标地址正确打开。缺目标加载/领域 metadata 的 workspace 操作留“结果未确认”，不解析 Markdown、快照路径或一句成功文字。Native 取消的 finalizeContent 现已明确 `operationOutcome:unknown`，应保留这一事实。

官方 approval/asked 只有 id/toolName/可选 callId，**没有 turn/step 字段**；decided 只按 asked id 配对。若绑定行状态，应在所属打开 turn 内找到唯一未决完整调用键，再保存 asked-id→该键；不唯一、无头或缺 callId 就不猜最近行/activeStep。allowed-once 不等于执行成功。现有 [action-approval](C:/Users/admin/Documents/ChatGPT/aegis-browser/apps/assistant/src/client/action-approval.ts:7) 才是真正 live answerer，仍放输入区外侧原位置，不放折叠体、不复活历史答复按钮，不从操作记录调用权限 API。

## 展开与等待

新 view 只拥有 open/terminalSeen：正常 completed 首次折叠；错误/停止默认展开，用户主动合拢后后续 render 不反复打开。失败/未知/未批准的汇总在折叠体外，正文、审批、停止/预算提示和附件也在外。历史正常完成初始收起；切 SID/版本沿既有行身份销毁或隔离。根补充的策略符合默认完成折叠原则，没有必要复制整套 ui-chat/ToolRow；官方 generic 卡会暴露 raw 输入/输出，本产品不应直接套用。

[task-progress](C:/Users/admin/Documents/ChatGPT/aegis-browser/apps/assistant/src/client/task-progress.ts:118) 当前 browserTask 会在所有工具返回后继续占用“正在操作网页”的文案；可以收紧这个**展示 fallback**，不改变 Native Host 的跨 step 清理/退役策略。`activeStep` 本身也不是网络请求已发出的证据：pre-step 仍可能在准备/交接。没有明确模型请求事实时用准备下一步的保守文案，不猜远端排队或推理；不要为了细分等待读取私有诊断。

对象名只取公开允许的安全字段，经短化与 textContent 呈现。没有可靠控件名时用“网页控件／字段”，不为了标题解析填写值、APC 当前值、模型 description 或原始错误。URL 只取安全站点信息，不带凭据/query/fragment；原始工具名与 args 只在内部匹配，不作 fallback 标题。动画限显示层，关闭时控制焦点与 Tab 顺序、尊重 reduced-motion，沿现有 viewport 规则不抢历史阅读或选中文字；Chromium 实际动画和窄侧栏仍须单独验收。

## 最少应先红的边界

1. 只有 tool-call-delta 为零操作记录；正式 call 才新增，未知工具也不泄漏名字/args。
2. 两个 step 重用同 callId、并行结果乱序、旧 turn/SID 结果不串位。
3. body 后 ABORTED/TOOL_OUTCOME_UNKNOWN 不显示未执行；明确 not-applied/拒绝 not-sent 与允许后尚无结果分开。
4. createdTabId/document-changed/RPC 成功不足以显示目标网页打开成功；returned 不说全文。
5. 插话前只有工具无文本仍保留所属段；重答无新调用不复制历史执行；孤立结果和 hasMore 不造进行态。
6. completed 折叠一次、手动重开可保持，错误摘要始终可见，live 审批不受折叠影响。
7. 零来源搜索错误只有一个可见短反馈；重答继承、拆段或部分覆盖不吞旧错误。普通聊天无空过程区，回答复制/导出无变化。

审查文档 SHA256：主方案 `A9ADC08754344661613A920ABF247C235186A31E9D762041B4ACB306DE3DEFFB`；用户收口要求 `48DB6507C1406DC6069D201F01CF2B22AE6BF991B4DB7C6AA661928449A24F7C`。根随后在协作消息中提供的最小实现补充已一并审查；本报告不要求扩大后端、增加设置项或迁移官方 UI 栈。
