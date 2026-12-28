# 窗口会话消费者接入：独立审查

结论：NativeClient 的现代模式门禁、单 Window Service 初始化、可信工厂与 HTTP/UI 新建路径已形成可测试的小闭环。当前 Native 仍未发布 lifecycle/catalog 能力，不能称真实产品已启用。本次发现来源为空时晚取当前页的缺陷已由合格红绿修复；晚到 fresh 回复回选旧 SID 和 modern 旧 new 路由仍需下列窄资格闭合，之后再做新标准构建及组合验证。

本审查只读实际模块、Service、NativeClient、工厂、HTTP、UI/parser 与新增 framed/built-UI 测试和日志，没有改产品或运行 Native。没有把受控 Native wire 当真实 Chromium；也没有把 FixtureModel 当真实模型。

## 已确认的正向边界

- lifecycle 仅接受精确 version=1，并依赖既有 ViewOwner、workspace/currentSource、navigation v3、actions/control 的已知版本；同 Context 不接受混合 lifecycle 能力。现代 catalog 强制出现合法 null/SID，分页 revision/SID/selection/active/capability 一致，旧模式不接受新字段，未知未来版本拒绝。
- state/watch 先经同 Window Service 原队列 initialize，再刷新 metadata；两 Surface 首次并发只复用一个 create→seed。Surface 仍有独立 stamp，迟到 waiter 离开不自主提交，替代 Surface 复用官方返回和原来源。没有全 Profile 聊天主库或 pending-model 门禁。
- seed 通过内部官方工厂实际返回 SID，NativeClient 再核验该 SID，精确检查返回三字段、seededTabId 与冻结 source 一致、stamp 确实变化；无效/丢回执只退休旧 epoch，不回滚新 Native 选择。只有未取消的 Native busy/refused 保留原 owner。
- 现代禁 source-bound prompt；正式发送仍走 Native selected SID/stamp 与官方 Host admission。A/B region 的物理来源与附件目标分离保留，未更改 Native capture/selection 的 document/binding 门禁；A/B quote 仍是此前明确未完成的下一小步，没有假改 quote.sessionId。
- HTTP create 不接收 SID/cwd/preset；使用既有 admissions 的 Surface 入口围栏。状态/watch/create 注册已验证的物理 SID与 material SID；失效 B 的 source SID 为 null，不以 Native 字符串补正式范围。正式 API 仍由 scoped 与 Host 的实际目录负责。
- UI 现代新聊不再通用 create 后晚 CAS，先冻结点击时的 view/source，调用 createWindowConversation；现代 startup 不再次以物理 B 做旧 CAS。

## 已修：缺少来源 key 不能临时取得后来当前页

原 `createWindowConversation` 缺 key 时 await catalog 选择最新当前页。UI 在点击时 source key 不可用会省略字段；用户随后切到 C 而窗口会话 stamp 没变，fresh 将把 C 种入新会话，违反点击源冻结。

最终源码将缺 key 固定为 source=null，不借后来的当前页。`window-lifecycle-source-less-red.log` 实际旧分支失败为 late-C 被共享，期望为空；`window-lifecycle-native-source.log` 为七项 framed source 通过，其中新增用例在缺失 B/无 key 后切 late-C，新聊成功且共享空。首次自动初始化仍在自己的事务内冻结 Native source，不受这一显式 fresh 修正影响。

## Required：晚到 fresh 结果不能把较新会话 Z 回选成 Y

UI `openWorkspace` 现代分支拿到 stateY 后先 await select(Y)，随后无条件赋 workspaceView=Y，再 applyBrowserState(stateY)。若期间 watch 已把 liveBrowser/highestBrowserVersion 更新为 Z，applyBrowserState 会丢弃旧 stateY，但 editor 可能已选 Y、workspaceView 也已被旧结果写成 Y。finally 的 refresh 可能稍后纠偏，不能以这种最终纠偏替代“不把用户较新选择拉回旧会话”。Native 后续会拒绝旧 Y 发送，最终权限未放宽，但 UI/草稿选择仍会造成困扰。

需要 built-UI 资格：Y fresh 已提交，挂住其 HTTP 回执或官方 Y load；另一 Surface 显式选 Z并让 watch 到达；释放旧 Y。断言旧回复不把 editor/workspaceView 从 Z 回到 Y，Z 草稿保持，随后发送仍属于 Z。不能只检查旧 state 的 version 被拒绝，因为 select 和 workspaceView 赋值发生在该门禁之外。修复应在 await 边界核验当前事实/意图，复用已有选择机制，不另建并列聊天主库。

## Required：modern 旧 source new 路由仍可改绑物理页

NativeClient.newConversation 仍直接进入 Service.newConversation→无 candidate 的旧 create→context/rebind。现代 UI 已改用新入口，但已认证 `/bridge/browser/new` 仍接受 sourceCID/key；A=A 的普通页上该请求仍可新建 D、改物理 binding/共享，而窗口所选 A 保持，绕过本次窗口新聊合同。

最小处理是 modern 对这个旧 new 入口明确拒绝，旧 Native 模式保留；负例必须证明无 create/rebind/pins。不要为这条资格顺手拒绝或改写 openBranch，编辑分支已有单独例外；历史等旧入口按实际消费者另作精确核对。

## 当前测试层次

`window-lifecycle-native-source.log` 实际七项，通过真实帧传输但 Native/官方 SID事实受控：并发 Surface、普通页不 mint、当前页 seed/原 grant/物理 B 保留、orphan 来源、离开 waiter、stale fresh、提交后取消及无 source key 不晚投新页。

`window-lifecycle-app.log` 实际两项 built-UI 通过，使用 TCP、官方 Host/Client 与 FixtureModel：输入框草稿/新页/双 Surface 同会话、真实输入按钮发送、现代 ViewOwner绑定、新聊种子、factory 等待中换页不改投。它们不是 Native Chromium/真实 Flash；也没有覆盖上述 late-Z 与旧 new 路由负例。最初标准 JS build 在后续窄修之前，全部消费者稳定后仍需按标准入口构建相同源码再验，不用旧 dist 宣称新修正已产品化。

Native 发布 catalog SID 与 revision、真实截图/区域/同源 quote/当前源 CU、真实侧栏/Flash验收仍待后续；此记录不扩大到自动共享、目录扩容或 Actor 重构。

## 两项消费者修复与窄 Native 差异复审

已直接读取最新代码、qualified red 与最终 green 日志，没有运行 Native；标准 Native receipt `194717766Z` 尚在构建，以下不是 Native 编译/运行通过结论。

- modern 旧 new 路由现在在 NativeClient.newConversation:964 提前拒绝 unavailable，不进入旧 Service create/rebind。qualified red 为 Missing expected rejection，而非 fixture candidate 参数断言；新负例还核对无新增 create、无 rebind/pins。`window-lifecycle-native-source.log` 实际 11 项通过，包含现代 catalog 缺 SID 与 33 页中相同 revision 混 SID 的严格拒绝。
- modern fresh 不再直接 select/reassign 旧命令回执，仅经 applyBrowserState 的版本门禁；所有现代 watch 的 materialView 也在同一路径选择。相同 SID/stamp 时保留原 workspaceView 对象，避免单纯 metadata 通知使正在读取的合法 pending 无效。
- late UI qualified red 确实证明较新 Z 已送达而 editor 仍旧 A，另有失败后清理的异步噪声保留，不以噪声冒充业务断言。最终 built-UI `window-lifecycle-app-final.log` 为 3/3，包括监听 messages 的 SID 属性转换、释放旧 Y 回复后从未回到 Y、Z 草稿与 Native 选择保持。该日志只证明这三项 built UI/官方 Host/受控 Native 与模型，未称真实 Chromium。
- 前一次因新增 fixture NonNullable 类型错误失败的 build 不算通过；由其启动的旧 combo 已标 incomplete-stale-build，不能加入最终通过数。最终 JS 标准构建和实际新 dist 的三项 UI 证据单独记录，仍需最终完整组合。

### Native 新字段与 ordinary select

实际 broker 只增加 lifecycle version=1 发布、catalog 的 null/SID 字段，以及普通不同 SID 切换的 catalog revision。MAX 检查移到所有不同 SID 的提交前；same SID 幂等不升版；seed 的权限 revision/碰撞/容量等原门禁保持。

普通 select 在同步写 SID 后仅递增 catalog revision，不调用会检查/结束 Actor 的完整 Changed；既有 preview 核验与精确旧 epoch 退休保持。Node select 的 finally 仍通过同 Context Service.changed 唤醒各 Surface，故不为单纯发布 catalog SID 另造通知/Actor 事务。

已读增强 Native 首例：仅从完整 catalog 副本变更 conversationSessionId/revision 后要求整值相等；same SID catalog 不变，旧分页 revision 拒绝，permission 状态、binding、shared、workspace owner、metadata 通知数与当前 WebContents 均保持。没有放宽到只检查“SID 改了”而忽略其它字段。源码审查未发现该窄 Native 差异的新阻塞；必须等标准 build 和原生回归实跑。

### 相邻 history 晚回执变体：待资格确认

当前 modern 非 fresh 的 history target 路径仍保留 app:383-389 的 confirmWorkspaceView→select(id)→workspaceView=confirmed→applyBrowserState(await state)。如果该 history select 的回复晚于较新 Z watch，仍可能先同步回选旧 B，再靠随后 state 纠偏；它尚不符合“所有 modern command 都只经版本门禁”的描述。

已向根代理给出与 fresh 同样的 HTTP 回复 gate 变体，要求确认 editor 不曾从 Z 退回 B、草稿不回退。若资格成立，最小复用是 modern history 在 CAS 后只读取并 apply 实际 browserState，不直接用旧选择回执改 editor；不触及 Native/Actor/编辑分支。此处暂列待资格而非把尚未执行的变体说成已复现或已修。

## history 资格与 test-only 菜单驱动复审

已直接核对 history qualified red、mutation JSON、当前源码、最终四项 UI 日志及测试中的 SID 转换观察。history 变体现已确认并闭合：modern confirm 后仅 GET browserState→apply，不按旧确认回执直接 select。真正将条件 `if(lifecycle)` 反转构建后，red 精确为转换记录出现旧 history=true，虽最终 SID 可纠正仍判失败；这没有以最终纠偏掩盖短暂回选。当前 app.ts 的现场 SHA 与 mutation JSON 的 before/after 同为 `7A38975F7B73FB0128F9397D3F71162331C5103E1D78AF2BCB88ACA0C1BA9980`，精确恢复成立。

`window-lifecycle-app-qualified-final.log` 实际 4/4；fresh-Z 用例追加通过真实 composer 发送，FixtureModel 实际回答完成，并核对 Native ViewOwner 的 SID 为 Z。模型仍是明确的 fixture，不是 Flash。先前 263 项组合发生于 history 窄修前，不与四项简单相加冒充同一最终 bits 的完整组合。

同时亲读 `window-lifecycle-native-tests.log` 的 27/27 成功结尾；该日志与已 built 的 `194717766Z` 属于 Native 功能资格。当前追加 testdriver 的 `195826133Z` 仍是另一次正在构建的测试目标，不称已编译成功。前述 AX ghost 历史间歇退出问题仍不能由这次未复现推断根治。

### testdriver 两个固定 UI 动作

已读 `assistant_page_actions_browsertest.cc:4114-4188` 的真实入口与两段新增脚本：

- 仍仅从 fixture 输出目录消费 `controller.sidebar`，读取上限 100000，JSON 只接受 nonce/operation/text，nonce 1..64、去重且总数小于256；未知 operation/额外键拒绝。new 不接 text，history 的 text 只用于匹配一个 1..160 长度的 SID。
- new 只切换真实已挂载的固定菜单、点击 `#new`，disabled/hidden 拒绝；history 只打开既有 history panel，从固定 history-search-results 中找到 dataset.sessionId 完全等于传入值的真实按钮后点击，disabled/hidden/不存在均拒绝。
- history 参数通过 content::JsReplace 作为数据传入，不拼接成脚本、selector 或任意动作。没有新增任意 JS、任意 URL、DOM query 或模型工具入口；其 ack 仍沿既有 nonce、accepted 与只读 UI 状态返回。

这两个 test-only 动作的源审查通过，没有新增 Required，可用于计划中的真实新聊/历史菜单资格及整窗截图；不能以驱动 accepted 冒充会话切换/真实请求已完成，仍须核对实际 UI SID/资料、官方持久事件和下一轮。此处不要求重新扩展 Actor、自动共享或 testdriver 能力。

收尾再读 receipt 时 `195826133Z` 已变为 built；直接比较它与 `194717766Z` 的九个产品 artifact SHA，内容无差异。上文“仍在构建”保留为阅读时点，最终状态以此为准；testdriver 新动作仍等待计划中的真实运行，不将 built 本身算成动作验收。
