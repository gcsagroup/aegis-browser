# 对话内工具执行记录方案（只读，2026-11-27）

结论：最小范围是**扩展现有 Client 事件投影，再加一个正文同列的展开区**。正式 Host/Client 继续负责执行、取消、审批、历史及终态；不增加 Host 队列、运行状态机、日志主库或配置。当前只写方案，不改产品，不构建或运行浏览器/模型；Native QA 停在已交付准备稿，等当前 P2 验证结束后另开 UI 阶段。

## 已确定的用户呈现合同

- 运行时逐条看到实际动作；可收起/展开，结束后收起执行记录，回答正文独立正常显示。
- 不显示思考、reasoning 文本、原始工具名、命令、args、栈、凭据或填写值。不用中点分隔。
- 过程在正文同一列、同层级；标题、步骤文字与正文对齐，无卡片、单独边框、底色、阴影。
- 示例进行态为“正在打开 Python 文档网页”；有目标打开的正式语义证据后才能改为“Python 文档网页打开成功”；已确认未成功则“Python 文档网页打开未成功”。未知必须仍写“打开结果未确认”，不能冒充已知未执行或成功。
- 搜索保留必要关键词，点击/填写等保留类型和安全对象名称；长等待能分清模型、搜索、网页操作和审批，不猜服务端排队、推理阶段或网络根因。
- 失败、结果未知、尚待审批的摘要始终可见；折叠不能藏掉它们。审批答复入口保持原来独立的权限所有者。
- 展开/收起柔和过渡；尊重 reduced-motion。动画只控制显示，不生成或改变任何执行事实。

## 固定 rc1 官方代码能复用什么

核对的是官方 `0.2.2-rc.1` 完整源，固定 commit `66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db`。安装版协议仍以本项目已安装类型为准：`ToolResultMessage` 带 source、toolCallId、isError；它不是一个可直接替换产品列表的 ToolMessageList 组件。

1. [ui-tool slots](https://github.com/deepseek-ai/deepseek-harness/blob/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/packages/client/ui-tool/src/client/contract/slots.ts#L47) 公开 `ToolCallOwnerProps`：稳定 callId/toolName、preparing/start/result、阶段对应 block、独立 disclosure 及回调。[apply.ts](https://github.com/deepseek-ai/deepseek-harness/blob/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/packages/client/ui-tool/src/client/apply.ts#L37) 将 conversation.chat.node 的 tool-call 分发给 ToolCallTree，再按 wire name 分发 tool.call.toolview。[ToolCallTree](https://github.com/deepseek-ai/deepseek-harness/blob/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/packages/client/ui-tool/src/client/tool/ToolCallTree.tsx#L9) 复用同一路径处理 root/subcall。
2. [Conversation 记录合同](https://github.com/deepseek-ai/deepseek-harness/blob/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/packages/client/ui-conversation/src/client/contract/records.ts#L163) 的 ToolResultNode 带 callId、time、content、isError、error/meta、subCalls，允许 call=null、callTime=null，表示调用头不在已加载窗口；不能补造对象、时间或成功。官方[工具事件投影](https://github.com/deepseek-ai/deepseek-harness/blob/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/packages/client/ui-chat/src/client/conversation-nodes/tool.ts#L40) 区分模型还在准备参数与已出现 tool/call。上述原始字段是投影输入，不是要直接暴露给用户的展示模型。
3. **整轮折叠属于 ui-chat，单行详情属于 ui-tool。** [collapseTiming](https://github.com/deepseek-ai/deepseek-harness/blob/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/packages/client/ui-chat/src/chat-settings.ts#L16) 默认 completion；[turnProcessAlwaysOpen](https://github.com/deepseek-ai/deepseek-harness/blob/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/packages/client/ui-chat/src/client/contract/turn-process.ts#L47) 保持 live、aborted、interrupted、error 展开。[ChatNodeSeat](https://github.com/deepseek-ai/deepseek-harness/blob/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/packages/client/ui-chat/src/client/chat/ChatNodeSeat.tsx#L65) 还保护插话边界，并在整轮隐藏时推进单行 disclosure reset；[use-disclosure](https://github.com/deepseek-ai/deepseek-harness/blob/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/packages/client/ui-chat/src/client/chat/use-disclosure.ts#L10) 只拥有展开状态，不拥有执行。
4. **不能原样套官方 generic card。** [ToolRow](https://github.com/deepseek-ai/deepseek-harness/blob/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/packages/client/ui-tool/src/client/tool/components/ToolRow.tsx#L177) 可显示 raw input/output、错误首行并带视觉分隔符；[toolRowModel](https://github.com/deepseek-ai/deepseek-harness/blob/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/packages/client/ui-tool/src/client/tool/models/tool-call-model.ts#L321) 的 ok 是工具返回分类，不能自动翻译成业务动作成功。公开 client 入口导出插件和类型，未把 ToolRow 作为可独立直接挂接的公共组件。
5. 官方 [DisclosureRow](https://github.com/deepseek-ai/deepseek-harness/blob/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/packages/client/ui-primitives/src/DisclosureRow.tsx#L121) 用 open 控制 children、已有键盘/aria-expanded 规则；它本身不负责内容高度柔和展开。整套聊天 [flow-motion](https://github.com/deepseek-ai/deepseek-harness/blob/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/packages/client/ui-chat/src/client/chat/flow-motion.ts#L94) 另管布局动画及 reduced-motion，不应为一个执行区复制其整套 viewport 调度。

当前项目已有 React、ui-renderer/ui-slots 依赖，但未安装 ui-chat/ui-conversation/ui-tool 这一组合；[assistantClient](C:/Users/admin/Documents/ChatGPT/aegis-browser/apps/assistant/src/client/client.ts:20) 只暴露现有 connection/sessions/fileUpload，聊天主体是 app/transcript 的 DOM。直接接整套官方 Chat 图会扩大到 Conversation/Workspace/Slots 装配。本阶段借用上述职责和交互规则，保留现有事件消费者；不复制 SDK、改安装包或创建另一个 Client root。

## 最小产品改动边界

预计只需：现有 `transcript.ts` 增加每行执行记录投影；`task-progress.ts` 集中动作/对象/等待文案；一个小型 execution-records 视图；`app.ts` 挂接及对应样式/测试。具体文件拆分等实施时再定，不改 Host 执行协议或审批所有权。

- [transcript.ts:89](C:/Users/admin/Documents/ChatGPT/aegis-browser/apps/assistant/src/client/transcript.ts:89) 已消费正式 call/result、审批、turn/end、retry、实时工具准备等。当前 currentTools 在 result 后删除、turn/end 清空，适合当前单行进度，却不能充当完整历史列表。新增的是从同一官方窗口重建的**展示数组**，不是另一份运行队列。
- 每条以 sessionId、turn、step、callId 为身份，按正式 call 序号排序，结果乱序到达也只更新对应条。完整 JSON/结果正文不复制到展示模型，只保留安全 intent、对象、开始/结束序号时间、已确认 outcome。没有 tool/call 的模型参数片段不计执行次数，不展示成“已执行”。
- [transcript-order.ts](C:/Users/admin/Documents/ChatGPT/aegis-browser/apps/assistant/src/client/transcript-order.ts:52) 已按正式 step/input claim 切分插话所属段；记录按自己的 step 跟随该段，不能全塞到最新问题尾部。重答沿 answerVersions 的实际 turn 版本绑定；旧执行记录只能标历史，不冒充新版本重新执行。
- [app.ts:1318](C:/Users/admin/Documents/ChatGPT/aegis-browser/apps/assistant/src/client/app.ts:1318) 的 turn-answers 保持独立。新展开区放在同一 assistant-turn 中、正文之前；终态提示、预算/停止/未知提示及真实附件仍在折叠体外。复制回答和导出继续用正式文本，不混入执行清单或展开状态。
- 展开状态仅为 View 局部状态，按 SID/版本/行身份隔离；切 SID 的现有 reset 清理它。正式结束后收起细节一次，用户仍可重开；失败、停止、未知的关键摘要留在折叠体外，真正待授权的答复卡也不受折叠控制。这里借用官方分层职责，但按用户要求，不把“官方失败轮默认全展开”变成产品必须照搬的策略。不能因一次 rerender 持续强制开关，抢用户焦点或滚动位置。

## 动作文案必须依据语义结果

现有 [task-progress.ts](C:/Users/admin/Documents/ChatGPT/aegis-browser/apps/assistant/src/client/task-progress.ts:1) 已有工具类别、短标题、关键词与 hostname 提取，适合集中扩成进行态/结果态两个文案。对象取本轮可信资料或正式工具目标的安全名称；不从模型 description、reasoning 或错误原文生成标题。填写只显示字段名，不显示值；URL不带 userinfo、query、fragment；关键词短化、去控制字符，明确敏感字段不进入展示。对象过长只截短对象名，不把“未成功/未确认/等待批准”等结果词截掉。

| 收到的正式事实 | 可显示 | 不可推断 |
|---|---|---|
| 搜索调用，尚无结果 | 正在搜索“OpenAI 新闻”，等待搜索返回 | 服务端已排队、正在推理、已取得来源 |
| 搜索有效来源回执 | 已找到5条搜索资料；无来源则按真实 empty/error 展示未找到或未成功 | 已读取5页全文、已核实新闻正确 |
| 已确认目标网页导航/加载 | Python 文档网页打开成功 | 仅凭RPC返回或 document-changed 就说目标已正确打开 |
| 只有 createdTabId | 目标标签页已创建，网页加载待确认 | 目标网页已打开成功、正文已读取 |
| Native 对具体动作的已验证 applied | 对应控件点击/填写成功，限该动作层语义 | 整份表单目标完成、已经提交或可撤回 |
| not-applied / 明确工具错误 | 对应对象打开/点击/填写未成功 | unknown也算明确未执行 |
| unknown、取消后无确定结果、缺失语义回执 | 对应对象的操作结果未确认 | 取消必然没有副作用或操作成功 |
| 真实待审批 / 拒绝且未派发回执 | 打开目标网页等待你确认 / 操作未获批准 | 点过允许等于已执行、历史审批还能重新授权 |

Native 已有 [BrowserActionResult](C:/Users/admin/Documents/ChatGPT/aegis-browser/apps/assistant/src/browser/actions.ts:70) 的 applied/not-applied/unknown/document-changed 合同，open-tab 的 createdTabId 又有专门校验；复用 **Host 已校验的合同**，展示层只取安全字段，不把完整 APC/Node 校验器搬进浏览器 UI。公开阅读继续使用 publicReadOutcome 的 failed/unknown/empty/returned；truncated 表示节选，不能写全文读取成功。

MCP/PW 当前 [post-execute](C:/Users/admin/Documents/ChatGPT/aegis-browser/apps/assistant/src/host/playwright-workspace.ts:404) 主要持久化 bounded content/观察材料，没有通用动作效果 meta。现成 Generic row 的 ok 或普通RPC成功不足以写“网页打开成功”。缺少明确语义的分支先如实显示结果未确认；若后续需要补充语义，必须在其既有后端回执 owner 中形成可持久事实，经单独审查，不在 UI 解析 Markdown 路径/一句成功文案猜结果，也不增加第二执行引擎。

## 长等待、审批及边界

没有待决工具且本步已进入模型请求时显示“等待模型回复”；有搜索或网页调用时显示对应业务操作及“等待搜索返回/网页操作返回”；审批优先显示等待用户确认。模型 retry 用现有正式 llm/retry 事实。工具全部返回后，不让旧 browserTask 继续把等待模型误说成正在操作网页。现有事实只能指明等待哪类回执，不能细分远端排队、TLS或服务端推理；不能读私有诊断推断它们。

真实 Native 审批仍由 [action-approval.ts](C:/Users/admin/Documents/ChatGPT/aegis-browser/apps/assistant/src/client/action-approval.ts:7) 的 live answerer 管理，固定在折叠区外。精确可关联的正式 approval/asked/decided 才绑定到工具行；没有公开 callId 关联就保留现有独立审批，不猜“最近一条工具”。历史审批只读，不能因展开而重新答复。

SDK `SessionEventWindow.hasMore`、call/result配对缺失和未闭合轮次均要保留“不完整/结果未确认”语义；不能把已加载条数当整个任务总数，不能在刷新中把没有 result 的旧调用重新显示为正在执行。停止、继续、重试、重答依据正式身份归属，未回执不能补造 success。来源失败短状态和停止/预算等现有提示不受折叠影响。

## 展开动画及下一阶段验证

先选原生 details 或一个普通 flow 容器的 CSS height/grid 过渡，保持同列、无卡片装饰。原生 details 自带键盘语义；但关闭内容的动画支持和 CSS 行为须在实际 receipt 对应 Chromium 核验，不能先假设支持。也可采用薄的 grid 高度过渡，状态只有 open/closed，不另造执行状态。时长是产品取舍，先短而柔和；`prefers-reduced-motion: reduce` 关闭过渡。内容/失败摘要保持 DOM 身份，折叠前正确移交焦点，不把关闭区按钮留在 Tab 顺序。

沿现有 conversation viewport 规则，仅在用户跟随最新输出时调整；用户阅读历史、选择文字、窄侧栏、动画中新增步骤均不抢滚动。无工具的普通聊天不显示空清单，不显示思考占位。

后续最小验证：正式并行calls乱序results；已知失败/unknown/未派发不变success；审批不被折叠遮挡；正常完成自动收起且正文/复制不变；切SID、历史hasMore、同callId不同step、插话归属、停止继续及重答版本隔离；长等待不误报owner；实际Chromium柔和展开、窄宽度与reduced-motion。先用现有官方事件与受控Host覆盖边界，再做单独真实模型/原生验收，不把当前P2构建或旧截图计成新UI已验证。
