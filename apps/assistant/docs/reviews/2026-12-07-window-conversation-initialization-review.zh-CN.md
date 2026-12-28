# 窗口初始化与物理来源：独立方案审查

结论：优先复用现有 `context/bind` 的空绑定 CAS，为普通活页补已验证的窗口 SID 作为物理 correlation；保留原有非空 binding。现阶段不需要新的 SourceKey 协议。提案方向可行，但不能只删除 create 或把旧来源 B 的 Host 验证删掉：初始化恢复分支、状态携带的正式会话权限和种子资料同步必须一并闭合。下面的阻塞补入合同后，再作小范围实现。

本审查直接阅读实际 Service、NativeClient、Registry、HTTP、UI 和 Native bind/capture/selection/navigation 消费者；没有改产品、运行测试或构建。没有把其他代理的通过报告当本方案已经验证。阶段 1b.2a 的 Native 创建快照仍不由本阶段消费，不把旧 sourceSessionId 当新窗口快照。

## 为什么复用物理 binding 更小

| 现有入口 | 实际负责与校验 | 对方案的约束 |
| --- | --- | --- |
| Native `context/bind`，broker:5019-5039 | 查真实同窗 tab，非空且不同 SID 拒绝；BindFirstSession/SetBinding；不写 pins、不授 CU | 可以补空 binding=A，不覆盖已有 B，不需要新 Native RPC |
| Native `context/capture-begin`，broker:5629-5633 | 真实当前 tab、capture document 相同且 physical binding 等于传入 SID | 只有 CurrentSourceKey 而没有物理 SID，截图仍失败 |
| Native `context/selection`，broker:4808-4812 | 真实当前 HTML 文档与 physical binding | 引用文字同样不能直接摆脱物理关联 |
| NativeClient `viewSource`，849-875；region，977-1042 | 正式目标 A 由 viewStamp 校验；物理来源 SID 从 Service 获取；多次 await 后重新核验 | 已支持目标 A 与物理 B 不同，复用该分工即可 |
| Native `navigation-bind` ViewOwner/currentSource，2429-2431、2497-2527 | 窗口正式 SID/viewStamp 与真实来源 tab/selection/source stamp 分开证明 | currentSource CU 不要求 physical binding 等于正式聊天，但 JS 必须仍生成 selector |
| Service selection，280-293、359-362 | 当前仅在 Registry 找得到 tab SID 时生成 key/currentSourceKey | 只取消 ensure/create 会把未绑定普通页的两种 key 一起清空，连 CU 来源也丢失 |

因此第一实现可令已有 Native view A 的活跃空绑定页：先核验正式 A，原 `context/bind(tab,A)` 成功后 `attachTab(...,A,false)`，不 auto-share、不调用 pins、不新建正式 SID。背景空绑定页没有立即截图需求，可继续只 track identity；不能为“保持 source”追溯共享全部页。真正的用户创建自动共享仍以后续 Native 创建快照的一次性消费为准。

## Required：实施前必须固定的四处边界

### 1. Native view 为空时，不能把已有恢复入口当全新用户

现 UI `client/app.ts:1291-1308` 在 materialView 有 SID 时优先选择该正式聊天；materialView 为空时仍以 Service 的实际物理 SID B 为旧入口。`AssistantTabData` 的恢复记录保留 binding，而新的 WindowContext 选择没有持久化。ADR-030:41 也规定首次“建立或恢复”。

所以“所有空 Native view 一律 named-create+seed”会在重启后的存活恢复页 B 上改为新 Y。这与是否新增完整窗口持久化是两回事：至少不能无声删除已有正式 B 的恢复机会。

最小合同应区分：

- 已有 Native view A：验证 A，只恢复/使用 A，不由物理 B 覆盖。
- Native view 空、当前 Native binding B 存在且官方 Host 确认 B：复用 B 初始化 view；普通 select 不新增共享，不以 B 恢复其已关闭资料。
- Native view 空且没有可恢复 SID：才冻结首次源、命名 create 并 seed。
- Native binding B 缺失或官方查询出错：不是“没有历史”。保留明确失败与后续重试/历史选择，不把失败吞成 fresh create。对 orphan B 的特殊处理须明确收窄，见下一项。

这里只保留现有可用恢复入口，不宣称能从单个 B 还原重启前真实选中的 A。

### 2. 物理 B 并非处处只是 correlation，不能直接绕过 Host 验证

`context.ts:153-164` 明确要求 attachTab 的 SID 已在官方 DSH 存在；`session-service.ts:136/140` 会核验 binding SID 和恢复的 shared SID。region、selection 和 ack RPC 自身确实只用 B 做 Native owner，没有向 Host B 发请求，但跨模块仍有正式聊天消费者：

- `server/transport.ts:588` 的 browser watch，以及 `1167` 的 state/share/new，直接将 `state.sessionId` 加入 `view.sessions`。
- `transport.ts:200-208` 的 scoped/journal 请求以该集合为正式 Host 会话范围。
- NativeClient 的 legacy `bindPrompt:1044-1095`、Service 的旧 new/history/branch/link 仍将这个 SID 用于正式聊天行为；`openLink:661` 还显式 verify 该 SID。

所以“删除 verify(B)，仍 attachTab(B)/返回 state.sessionId=B”不是纯 correlation 改动，还会改变正式会话入场范围。不得在本阶段凭 Native SID 语法或 binding 元数据推定 Host 会话已验证。

推荐第一实现保留 B 的既有验证。若把 orphan B 也列为本阶段必须可截图/可操作，则最小扩展不是新造 SourceKey，而是把既有物理 Selection 与已验证的正式会话作用域明确分离：Native B 只用于内部来源操作，不 attach 未验证 B，不经 browser state/watch 给正式 view.sessions 补 B；正式 A 与真正 shared SID 仍由官方目录核验。这个扩展要有专门红绿资格和 HTTP scope 负例，不能口头称作已兼容。若暂不做，应明确 orphan B 未完成，不能把已有 A 的整轮 UI 测试当它已通过。

### 3. 初始化门禁必须覆盖 Service 的所有入口，不能只包 NativeClient.state

现 `NativeClient.state:826-829` 先 Service.state/ensure 后读 view，确实是普通页 mint 正式 SID 的直接顺序；但 `watch→service.watch→state`（service:334-343）、`selected→refresh(true)`（352-355）、authorize（565-572）也能自行 refresh。一个 Profile/Context 的 Service 有自己的 tail（87-89），所有入口都必须使用同一个现代初始化/ensure 合同，否则普通 state 修完，watch/截图/分享还可能走旧 create。

已有窗口 SID 必须来自 Native 当前事实；队列内一次 create→seed 事务可以持有冻结副本和 pending promise，不另建 currentSID 主库。不能在外部先读 A，等队列后直接把它当最新选择，也不能在 serialized 内递归调用另一个会进入同一 tail 的 state/refresh/selected。普通页 correlation 的迟到空绑定 CAS 不是读权，不能因它成功而向旧 A 或新 Y 自动 pins。

此外当前 `NATIVE_CONVERSATION_VIEW_VERSION=1` 还不区分 seed 能力，Native seed 先前明确未 advertised。启用消费者时必须有新旧 Native 的精确能力合同，未知版本不尝试 seed；不能假设只要 state/select 可用，旧 Native 就支持新 operation。可以沿既有版本协商处理，不需要并列聊天协议。

### 4. seed 成功后的 metadata 必须同步到当前正式 Y，不能沿物理 B 的 old-return 跳过

Service.ensure 在 105-106 已有 Registry binding 就直接返回；首次恢复共享的逻辑位于后面，且 refresh:265-266 只对物理 activeSession reconcile。`projectMaterials:346-350` 是纯投影，绝不替 Native 的 sharedSessionIds 补入 Registry。

因此 Native seed 正确提交 Y、页面仍绑定 B 时，仅把 materialView=Y 返回给 UI 不够：同一 Host 中已 hydrated 的 B 可能一直不接收 Y 的新资料。必须将“确认物理关联”和“核对 Native 正式 Y 的活资料”分清，沿原 Registry/pins/document/revision 校验完成必要同步；不借全量重建、StartConversation 或旧 rebind 擦除 B/A 的资料。

恢复 shared 的核对必须尊重本地待确认撤销 `unconfirmedPins`（177-187）与显式共享意图版本。不能在未知 ACK 后把 Native 暂存旧 metadata 当用户重新允许，从而恢复取消共享。

## 引用文字：现有 A/B 缺口不能当本方案已有能力

region 已按目标 A/来源 B 分开，但菜单引用文字没有完整采用同一合同：

- `client/app.ts:2471` 要求 liveBrowser.sessionId 等于 editorSessionId，A/B 不同则直接不投递。
- `NativeClient.captureSelection:949-965` 和 acknowledgeSelection:967-974 直接 selected(传入正式 SID,key)，没有 viewSource gesture；sourceSelectionId 自动 share 在 885 又走 captureSelection。

因此保留 correlation 可以保持 A=A 时现有 quote，也不必回归 region A/B；不能据此声称 A/B quote 已通。如果这一步承诺“当前页引用”包含已有 B/新 Y，必须增加与截图同等强度的目标/来源分离、迟到和消费资格，并仍由 Native 的真实 quote intent 授予一次自动 share，不能靠 UI 文档自报补权。若引用暂留下一小步，验收范围应明确写出。

## 最小可实施顺序与合格测试

1. 在现有 Service 单队列内先闭合“选中/可恢复/全新”的三分支与能力协商。已有可信 view A + 普通空绑定页 B：正式 create=0、物理空 CAS 补 A、pins=0、新共享=0；已有非空 B 不覆盖。首次全新两 Surface/切页只复用一个 create/seed 事务。
2. 同步当前正式 Y 的种子 metadata，旧 A/B grant/revision/取消共享保持；查询失败不得 mint 替代聊天。按上文明确 orphan B 与 quote A/B 是否属于本步，未实现不能默认为通过。
3. 必须保留真实 Native 和 HTTP/UI 的资格：未绑定 HTTP 页、PDF/内部页截图能力、真实 region/多 region、A=A quote，A/B region/currentSource CU、取消后迟到、factory 等待中选 Z/关 Surface、create 返回不同 SID、seed ACK 丢失后已为 Z不重放，以及下一轮和草稿继续。若实现 orphan B，要另测 browser state/watch 不将未核验 B加入正式 Host scope。

不要求这一步扩共享目录、重启存储或 Actor 调度；也不因“不做完整恢复”而忽略本次改动会改变的现有入口。完成上述限定后可以小范围动手，之后实际源码与红绿仍需独立复审。

## 收紧后的七项选择复审：允许开始首批红测与实现

已重新阅读初始化 plan 末尾七条，并复核实际 HandleConversationView/Changed/catalog 和 Service refresh 的消费者。四项 Required 已有明确处置：空 view 保留经官方验证的 B 恢复、没有绕过 B/Host scope 验证、catalog 同版本 SID 事实覆盖所有 refresh 入口、seed metadata 独立核对并保留撤销优先；quote A/B 和 orphan B 的截图没有冒充已完成。**可以按此开始首批红测与小范围实现，不需要再次打开已收口 Native seed，亦不要求另造 Actor/permission 事务。**

三条应直接进入首批测试/实现的精确边界：

1. **SID 独变也要能被 watch 看见。** Native 新 passive SID 必须与 catalog revision 一起发布，分页时相同 revision 的 SID 相同。现 Service:235-240 的 tab/active diff 不涵盖 SID，但 NativeClient.event:479-482 对既有 context/changed 已调用 service.changed()+scheduleRefresh，select finally:575 也会唤醒。优先证明这条已有通知链可用，不要求新增并列通知或机械重复增 version。资格应保持全部 tabs/active/document 不变，仅选中 SID A→Y，再确认等待中的 watch 返回新事实；缺字段/未知能力不得回退旧 per-tab create。
2. **ordinary select 的新 catalog 不变量也要处理 MAX。** 目前 broker:4270-4272 的 catalog_revision MAX 预检只在 seed 分支，Changed:1115 到 MAX 后不再递增。若普通不同 SID select 也成为 catalog 内容变化，必须在提交前拒绝无法升版的情形，不能在相同 revision 下换 SID。same SID 幂等无需制造变更；拒绝要保留原 SID/stamp、grants 和输入 owner。沿新字段必要门禁处理即可，不为此重写容量体系。
3. **已验证 A 与失效 B 要真正隔离。** 本阶段允许 B 来源不可用而继续 A，不等于继续抛出旧 ensure 的 active 错误。应从真实 state/watch 入口证明：verify B 拒绝后不新增聊天、不覆盖 B、不把 B 加正式 Host scope；material A 和下一轮正式发送仍能继续，B 的 selection/capture 不伪装为可用。不要仅以 Native 仍存 A 推断 UI/HTTP 已恢复。A=A quote、A/B region/currentSource 与撤销保持原必测，A/B quote 单列不算通过。

第 5 条的单 Service 队列与 Surface 窄桥是可实施方向，具体补丁仍要检查递归入队、Surface 等待期间关闭、迟到 create 与新选择 Z。第一批测试先固定已接受的输入输出，不要求在编码前穷尽未来重启存储或自动共享协议。
