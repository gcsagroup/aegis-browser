# ADR-012：DSH 调度、Aegis 原生执行的浏览器基础操作

状态：当前动作合同升级为 actionsVersion 11，区分动作前控件策略拒绝与授权失效；保留会话首次确认与自然语言工具发现。Node、原生构建、测试执行和窗口验收分别记录在本轮审查报告，不以编译代替测试。Windows UIA 的测试隔离不代表已修复该系统清理问题。

## 目标与责任

接入主页面观察、点击、普通输入框填写、滚动和同会话标签切换。普通聊天不创建 CU task、不观察控件、不多调用模型；取消后先停止旧输入，再准许新动作。DSH 继续唯一负责工具调度、正式会话、终态和日志。Chromium 的 Actor 服务自身可能随 Profile 初始化，这与创建本功能的操作任务分开记录。

```mermaid
flowchart LR
  U[用户自然语言委托操作 或 /browser-use] --> C[经过认证的产品 prompt]
  C --> H[DSH 正式执行循环与工具日志]
  H --> T[受限 browser_observe / browser_action / browser_switch_tab]
  T --> P[首次需要时 DSH 询问本会话权限并记录决定]
  P --> B[Native 校验许可版本/会话/窗口/共享版本/真实文档]
  B --> A[Chromium Actor 执行器]
  A --> R[Renderer 真实事件与结构观察]
  R --> H
  X[取消或撤权] --> G[封住该窗口动作入口]
  G --> S[停止 Actor 与所属在途加载]
  S --> Q[旧 RFH 处理取消的异步屏障]
  Q --> G
```

## 决定

- 复用 DSH `defineTool`、step-time admission、`agent/inbox/claimed`、turn signal 和 `agent/turn-stopping`。工具集在 pre-step 前解析，因此准入绑定官方已 claimed 的 requestId，不能扫描同CID遗留 binding。执行时还要再次检查本轮能力。
- 用户可用自然语言提出操作任务，也保留 `/browser-use` 选择 Skill 的快捷方式。模型决定是否加载 Skill 和调用 CU，不由 Host 根据中文关键词路由。Skill 可自动发现，但加载、网页文字、引文、模型自述和历史均不能授予权限。`pageActions` 表示本轮可请求受控操作，不等于用户已确认。新合同为 `actionsVersion:11`；旧 Native 不暴露操作工具，普通聊天及兼容的只读能力继续。
- 首次实际 CU 工具通过已安装的 DSH `user-approval` 服务询问。调用所在的 Agent scope 正式 inject `approval`；专用 `aegis.browser-control` 答复器按 agent/tool/call 精确匹配并使用正式 prepend，避免被通用 Remote 转发广播给其他 View。未接入的答复器直接 unavailable，不落入通用审批兜底。`approval/decided` 成功提交后才允许 Native grant；UI 回答端点仅回答 DSH，不直接 grant。
- 权限事实归 Native 的 Profile+SID，首次 grant 校验可见有效侧栏、当前会话、原读取 revision、实际共享文档及许可 revision CAS。grant/revoke 都推进许可版本；每个 Node request 冻结该版本，begin/action 均核对，旧请求不能因撤权后重新批准而复活。同会话、同 Profile 的后续请求复用许可，但仍逐操作检查共享、文档及停止屏障。Host 重连沿用 Native 活着时的许可；整个浏览器重启重新确认，不从历史审计恢复许可。不同 SID、fork 和 Profile 不继承。
- 确认严格绑定首次发送问题的 View/surface/session/request；Reload、关闭 View、取消或文档变化不能迁移旧批准，同请求拒绝后不反复询问。侧栏的实时答复器复用既有 HTTP 认证/Origin/View 边界，20 秒 long-poll、30 秒独立 UI 存活租约；失联结束为 unavailable，普通聊天不关闭。这个租约是确认界面的资源生命周期，不增加模型超时、重试或自动补发。慢用户持续保持界面连接即可继续考虑。
- 原生复用 Chromium `ActorKeyedService` / ToolRequest 和既有 `BuildAgentObservationNodes`。不接全浏览器 CDP，不另开浏览器，不复用旧 Aegis Agent 的规划、模型配置和任务循环，也不伪造 `AgentTaskScope.model_destination`。
- 共享页面准备与普通聊天不查询操作许可、不建立 runner、不创建 Actor task。首次真正操作且许可通过后，才惰性建立停止入口；确认弹窗的 Esc 走官方会话 cancel，执行中的 Esc 继续走 Native 停止屏障。工具调用前的普通准备/模型规划仍使用原停止按钮；不能为了提前捕获 Esc 而把所有共享聊天都启动为 CU。页面观察/操作才创建 Actor task，单纯切换标签不需要 Actor task。观察和动作在同窗口串行；关闭控制面、切换到别CID、撤销共享、非受控文档变化或Host失联会终止本轮操作。普通停止不撤销会话许可，设置中的撤销会失效会话许可并请求停止各窗口操作。
- ref 由浏览器生成，绑定真实文档与当前观察；一次动作后失效。只使用观察得到的节点；点击文字子节点时解析到真实控件再检查既有提交/敏感边界。填入不自动按回车。结果报告实际状态，不把派发或新观察当用户目标已经完成。
- HTTP(S) 实际链接的后代文字沿既有 `click_target_node_id` 绑定到已观察的真实 anchor，不猜坐标、不替换模型参数。策略同时核验所选文字的 label/text 和解析目标的提交/敏感信息，父链接 URL 或中性标签不能消除原文字“确认付款”的限制。
- 最终交易控件谓词仅在自身入口把“付款”规范为“支付”后复用原规则，覆盖“确认/確認付款”等同义终态文案；删除规范化后重复的付款词/分支，不新增词表。“付款方式”“查看付款记录”“比较支付方案”等资料入口仍不因此被归为最终交易。非空密码沿原 APC redaction / IsObservable 过滤整个节点，不为触发 `requires-user` 放宽隐私输出；未观察目标仍为派发前 `invalid-target`，不打断合法后续输入。
- v11 的 `document-changed` 必须带 `changeKind:new-document|same-document` 与真实 `inputStopped:true`。前者仍要求旧物理文档已被替换；后者仅由 Native 对原 WeakDocument/RFH、Profile/window/tab 与同 origin 的真实主文档提交作证，全局含 URL 的文档校验不变。同文档提交立即撤销旧 ref/节点/视口、读取 grant 和捕获材料，保持合法在途输入及网站 XHR，等原 Actor 完成、旧 renderer CancelTool/QueryVersion ACK 后退役旧 Actor，不调用 WebContents::Stop。
- 动作完成后才发生的同文档 URL 更新，由 Native 即时发送 `context/action-context-changed`，携带 context/catalog revision、原 SID/request/source、精确用户许可 revision、旧/新文档与 `pending|ready|retired`。phase 仅投影实际输入/ACK/停止事实。Client 只使用原 `binding.navigation` 槽合并目标、等待 ACK，在原下一 step 重新核验用户许可、更新读取/source revisions、原子捕获后替换上下文；旧提案在派发前被拒绝，模型自行观察或报告，不自动重放。捕获期间再变、错位、通道丢失、撤权与取消均封门，迟到事件不恢复授权；不增加轮询、兜底计时器、模型调用或第二任务循环。
- 新事件同时列入 Native stdio 发送方法白名单与 Client 接收合同；未知方法继续关闭通道。该边界须以真实 Runtime/Windows 管道/Node 的有序往返验证，Broker回调测试及手工framed Client测试不代表发送链已覆盖。
- Native 仅对两类派发前缺观察返回 `observation-required`：真实文档、RFH、Actor task 与授权仍有效时，ref 已消费或不匹配；或 Broker 已核准当前合法 request 的 owner、真实文档/读取 grant 与精确用户许可 epoch，但本轮尚无观察，既有 holder 完整为空（无 task、绑定的 renderer、文档/节点/视口/ref/token、目标 tab/有效 WeakDocument、navigation/mutation），且 Run 已先排除空 request、busy/stopping。后一类包括旧轮 End ACK 清理后合法接纳的新 request，不沿用跨轮 ref；不把单独 `!task_` 当作可恢复。曾观察后的 Actor 遗失、pending stop/navigation、真实文档或授权失败仍封门。Node 仅在实际 click/fill/scroll/select RPC 的这一类拒绝后保留观察入口，由模型决定是否重新观察；不刷新授权、不代选节点、不重放动作。准备、观察或切换阶段异常，以及未经 Native 验证的文档变化、撤权、取消、未知结果仍结束本轮权限。
- 同一组真实文档/任务/ref校验通过后，目标不在本次已过滤观察列表或不适合动作时，返回既有 `invalid-target`，不派发、不消费ref，允许模型纠正。actionsVersion 11 将明确发生在 Actor 派发前的提交/敏感控件策略拒绝返回为 `requires-user`，`policyReason` 严格限定 `submit-control` 或 `sensitive-control`，并固定 `inputStopped:true`、空ref/节点/视口及 `truncated:false`。这只说明该动作未派发，保留原任务供模型选择其他合法入口或报告需要用户，不授予提交/敏感控件的新权限，不代改参数、重新观察或重放。真实 `scope-mismatch`、非受控文档变化、撤权、取消及未知结果仍结束原入口；旧 Native 不匹配版本时保持关闭。控件因折叠消失不再被误报为整个文档失效。
- 标签级切换独立为 `browser_switch_tab(source_id)`，不要求 DOM ref；仍核验共享集合、同CID、当前真实文档及物理停止门禁。切换消费旧 ref，保留旧 Actor/RFH/remote 供 End 确认原输入停止，激活后核对真实活动标签，下一次页面动作必须重新观察。
- 观察的 `view` 来自本次 APC：活动标签事实、根滚动区域与已脱敏节点的 `in_viewport`。根滚动数据缺失时为 null；节点可见性缺失为未知，后台标签自己的视口可见不代表当前用户看到，包围框可见也不保证无遮挡。APC原生坐标不与CSS或截图像素混算。页面动作回执不携带旧视口；切换回执只确认实际激活，不伪造观察。最终节点JSON按既有150kB限制截断并标记。
- Node已知本轮操作权限结束时，下一步通过DSH正式持久上下文将 `pageActions` 从true降为false，原页面证据不改写；不增加授权刷新、模型调用或自动恢复。Native仍负责执行时的真实权限校验。
- 观察中的 `is_checked` / `is_disabled` 仅补充 APC 确实提供的控件状态；字段缺失是未知。非敏感文本型控件另返回可选 `field_value`，直接绑定其 `node_id`；已知空串与未取得值分别表示，不根据旁边文本推测。值仅来自通过原有隐私过滤的 APC，复用文本脱敏、2048字节单值与128KiB总预算；脱敏或截断时标记 `field_value_incomplete:true`，不作为完整值。普通只读观察不返回表单值；经APC或本地规则识别为密码、OTP、信用卡等敏感内容，以及隐藏或跨框架子树仍不提供。值可读取不表示控件可填写。沿用v4可选节点字段，不改变执行或取消合同，也不由Host判断用户目标是否完成。
- 首版限制在用户共享的当前已加载HTTP(S)主文档。没有导航、任意脚本、坐标、桌面或跨域iframe工具。Actor策略保留其常规安全检查并限制当前URL；这不是绝对导航防火墙（同URL重载及执行器允许的特殊页面仍可能变化）。Native另外校验真实文档并撤销旧操作，新文档不继承授权。切换只允许同CID共享标签，避免改写既有标签绑定及丢失当前停止入口。

## 取消合同

Native 首先封住动作入口并使旧回调失效，再停止 Actor。取消触达实际旧RFH，不能在导航后只询问新RFH。固定Chromium的 `AssociatedRemote` 没有 QueryVersion 包装方法，本实现仅在一处通过公开的 `internal_state()` 访问标准控制查询；这需要随Chromium版本升级重新核验。

同associated group及发送sequence上的查询回包，只确认之前同步的 `CancelTool` 已被旧Renderer处理。它不撤回已发生的点击、字符、mouse-up、网络请求或网页脚本副作用。实际在途动作的页面加载另外停止；正常授权结束和单纯观察不停止用户其他加载。

断连、超时不冒充确认。旧RFH仍活且未确认时，动作入口保持关闭，普通聊天仍可进行；旧RFH确认销毁后可释放入口。物理runner按真实窗口由Broker持有，最多64个，Host重启/Nativecontext重建不销毁尚未确认的停止gate；无引用且已停稳的runner可清理。这不保留单轮操作授权，恢复仍需新的请求、共享版本和文档核对；会话许可另以 Native 当前事实为准。结束回执只对同一session/request幂等，不能用别CID的停止结果关闭当前任务。Node 工具在取消时等待原生停止回执；原生不响应时结束为未知，不能盲目重放。

Esc 只在所属浏览器窗口的可见助手中生效，不安装全局键盘钩子。Native 先核实当前标签 CID，封住该轮入口，再发送带 context/session/request 的中断事实。Host 核对当前正式 turn 与 signal 后调用 DSH `agent.cancel({kind:'user'})`，迟到或重复事件不能取消后续聊天。仍有活动所有者时消费这一对按键；只有已结束请求的线索时保留浏览器默认 Esc 行为。

中断原因通过官方工具结果 finalizer 和下一轮正式上下文交给模型。页面准备尚未产生原始 user/message 时，追加独立 source 的中断事实，不伪造用户问题；工具调用期间不插入额外 user 消息拆开调用与结果。DSH 的 abort 分支不经过普通 turn-stopping 钩子，因此工具之外的正式 aborted/UI idle 本身不是物理停止确认；原生 gate 仍独立封闭到 ACK，模型可见事实明确保留未知的操作后果。

## 取舍与替代

- 官方 DSH Playwright provider 适合隔离测试，但其 MCP 取消不保证浏览器工作停止，也不表达 Aegis 的窗口、共享与文档权限，因此不原样挂入生产。
- 旧 `AegisActorBridge` 有成熟动作示例，但其 scope 验证与旧模型路由耦合；直接复用执行器可避免第二套模型权限。
- 暂不做全桌面真实鼠标，不保证跨导航长任务、任意站点、复杂编辑器或用户任务正确率。以上属于后续能力，不能由基础动作测试外推。
- 测试分别核对真实事件/取消屏障、Native授权与协议、DSH持久工具结果、真实模型选择和产品窗口，不能以编译成功替代。

## 验证入口

Node：`browser-actions.test.ts`、`action-tools-host.test.ts` 及原有网页/Skill/普通聊天回归。原生：`assistant_page_actions_browsertest.cc`，通过既有 `assistant-dev.ps1 -VerificationTargets assistant_action_browsertests` 构建，再显式执行测试程序。构建回执中的 testsExecuted=false 只代表未执行，不自动改成通过。
