# G4 标签、会话及共享集合合同

状态：2026-11-07 实施合同，分支 codex/assistant-foundation。G3 当前页实现是基线；不迁入旧 Agent 内核，不改 DSH 0.2.2-rc.1。

## 已确认规则

- 顶部＋、收藏夹新开、复制标签各有独立聊天；相同 URL 不是会话身份。
- 真实用户从 A 的链接／按钮（含右键新标签）打开 B：B 继承 A 当时的聊天并自动共享。A 即使已取消共享，也不能阻止 B 加入，更不能因此把 A 重新共享。
- 同一标签导航保留聊天与该标签在会话中的共享状态。A 未共享时导航到 C，仍未共享；切标签仅切显示，不把已有共享集合替换成活动页。
- 非用户主动创建、来源无法确认的新标签，默认独立且不自动共享。不能拿 Chromium TabStrip opener 非空或 Navigate 补出的 source_contents 当用户来源。
- 开启助手前已有、尚无会话关联的普通标签，在实际选择并使用助手时才懒创建独立聊天并默认共享；不一次性替所有后台标签建聊天。已有会话的取消共享状态保持不变，不能因重开界面再次默认共享。
- 手动将其他标签加入共享不改变该标签原聊天。关闭标签移出当前集合，旧资料保留；侧栏关闭不销毁已接受任务的准备。
- 首版不额外设计“整组标签切到新聊天”按钮。旧会话从历史入口恢复；浏览器历史恢复与最近关闭的技术线索分开，不能永久按 URL 绑定。

## 权威与职责

原生维护本窗口真实标签目录、文档、创建来源及读取授权。产品服务维护 Tab→DSH session 和 session↔shared Tabs；需要新聊天时调用官方 Host。Native 的 binding/pins 数据只是产品写入的原生副本与恢复线索，不能凭旧 metadata 复活读取权限。官方 Host/Client 仍负责聊天、停止、事件与重连。

当前共享意图尚未持久化。完整助手服务故障、重启或 Reset 时，原生清除所有已跟踪活标签的共享恢复副本及读取授权，保留聊天 CID 和创建事实。新 Host 可以恢复已绑定聊天，但这些旧聊天需要用户重新共享页面；取消共享的回执未知也不能借旧副本重新授权。普通关闭、重开侧栏不触发此清理，仍保留同一窗口的共享集合与已接受任务。此取舍不等于已实现冷重启共享恢复，也不改变尚无聊天关联的标签在首次使用时的默认规则。

G3 基线的 BrowserContextRegistry 未接入生产，全局 aegis.selected 加上只读活动页的 broker 是串话原因。G4 源码已由产品服务接入 Registry，原生模式不再由 localStorage 选择聊天。空白标签也先有身份与绑定，不能等 HTTP 文档才建聊天；新源码是否可用须另经构建与窗口验收。

## 私有载体 v2

仍为父子 stdio、4 字节 LE 长度、UTF-8 JSON，1 MiB 帧、16 在途、10 秒上限。信封 version=2，显式 stdio-v2；不与旧载体静默混用。Source snapshot 仍使用现有 version=1 的正文字段，补齐 typed truncated。

Native→Node：surface/open 保留 surfaceId/contextId/capability/scope；surface/closed、context/closed 保留；新增 context/changed {contextId,revision}。来源事件只报告事实，不决定会话。

Node→Native：

- context/catalog {contextId,revision?,cursor?} → NativeCatalogPage。每页最多32项；首请求不带 revision/cursor，后页必须带首帧 revision，发生变化拒绝。产品只能原子应用完整目录，不应用半份。字段以 src/browser/session-contract.ts 为准。
- context/bind {contextId,tabId,sessionId} → {sessionId}。写入不透明会话副本；原生不创建聊天。产品确认官方会话存在，原生确认真实标签仍在本窗口。
- context/pins {contextId,sessionId,tabIds,documents} → {revision}。最多10个标签；包含不可读标签的共享意图，但只给当前有效 documents 读取授权。先验证整组，再原子替换。相同身份幂等，标题变化本身不是权限身份变化。
- context/rebind {contextId,tabId,expectedSessionId,sessionId,catalogRevision,document} → {sessionId}。仅供＋新对话的原子比较并交换；只接受当前活动标签、旧绑定和创建前冻结的目录／文档。将该标签从旧共享移出、绑定官方新CID并默认共享；document可为null，此时不授予正文读取。失败零变更、未知回执先目录对账，不自动重试。细节见[ADR-006](ADR-006-new-conversation.zh-CN.md)。
- context/read 保留 contextId/sessionId/requestId/document/revision，读取明确指定的已共享标签，而非活动标签。前后核对 Profile/窗口/标签/WeakDocument/URL/授权版本，保留48k UTF-8上限及 truncated。
- context/open-session {contextId,sessionId} → {tabId}。仅供经产品验证的用户历史选择，在本窗口新开普通标签并绑定旧会话；不向模型注册导航工具。完整展开工作区另行实现。
- context/open-link {contextId,sessionId,sourceTabId,url} → {tabId}。仅供用户点击助手回答中的完整HTTP(S)链接。原生重新核对活动标签、聊天副本、Profile与窗口；创建前冻结来源，回入后重新验证存活成员。新页记录user-link创建事实，由产品核验官方会话并按10页上限加入共享；不直接写binding、读取正文或给模型开放导航。未知回执可能已经开页，不自动重试。

创建关系必须捕获**创建时的 sourceSessionId**：否则来源页关闭、重绑或事件晚到，会把 B 错配到来源页后来的聊天。BrowserWebContentsDelegate 的 OpenURLFromTab/AddNewContents 提供真实 source／原始手势，NativeTabData 保存产品的 CID 副本。顶部＋也可能有 TabStrip opener；chrome::AddWebContents 会强制 user_gesture=true，必须使用原始值。TYPED/AUTO_BOOKMARK 只是导航类型，不能等同用户授权；顶部＋、复制、收藏夹须在具体用户命令入口记录独立创建事实。未确认来源不能短暂接入旧聊天再偷偷迁移。

当前页身份、读取授权与恢复线索分层：live profile/window/document/grant 必须重新校验；旧浏览器 scope 不能直接拿来冷恢复。普通 chrome://history 的 URL 条目不天然包含 TabRestore extra_data，恢复缺口保留独立任务，不用 URL 猜测弥补。

## 产品与 HTTP/Client 合同

NativeBrowserClient 委托独立产品会话服务／Registry，移除窗口级 intents 布尔权威。Main 在 Host 启动后注入 BrowserSessionFactory；UI 或 HTTP 不能指定原生 context/window 或上传 snapshot。

- state(surfaceId,signal?) → NativeSurfaceState，当前标签的会话由产品决定。
- watch(surfaceId,afterVersion,signal?) → 状态改变后的同一结构，支持物理取消。关闭 Surface 回收监听，Window 产品状态继续存在。
- share(surfaceId,sessionId,tabId,enabled,selectionKey,signal?) → 更新后的状态，只改变指定会话的集合。
- newConversation(surfaceId,sessionId,selectionKey,signal?) → 实际当前状态。HTTP `/bridge/browser/new` 只接旧sessionId与selectionKey；官方工厂创建新会话，调用方不能指定目标CID／标签／窗口。接受后由窗口持有，重复在途意图复用，旧会话运行与草稿保留。
- bindPrompt(surfaceId,sessionId,requestId,selectionKey?) 异步刷新并校验提交范围，绑定发送时标签与会话；旧视图不能把消息投到新标签。相同已绑定 requestId 不得换会话／窗口／标签。
- openHistory(surfaceId,sessionId,selectionKey,signal?) → void。验证旧会话存在，Native 新标签事件驱动显示，不由 UI 直接 select 任意聊天。
- openLink(surfaceId,sessionId,url,selectionKey,signal?) → void。只能使用当前已配对的UI与其官方会话；产品两次核对选择范围，来源tabId由目录产生，不接受HTTP指定。HTTP命令是`/bridge/browser/link`，严格接收sessionId/url/selectionKey。界面仅在链接激活时调用，不把它注册为模型工具；新页打开成功也不自动发起模型或正文读取。
- resolveCapability/hasSurface/onSurfaceClosed/prepare/close 保留职责。无原生 surface 的纯聊天仍可运行且明确不可读网页。

UI 在 beginSubmission 后、prompt 前向 HTTP 载体登记 requestId→selectionKey；载体只带这个范围头，不修改官方 prompt 合同。Scope 在服务端再次由新鲜目录核验。切换到新绑定期间保存原会话草稿、禁发送、清除旧显示；新状态 ready 后才 retain 官方会话。不自动重发已接受问题。

每轮按会话共享集合捕获正文，传播 Native 截断事实并公平分配总计12,000字符。提交时标签的 shared/readable 标记也进入正式 runtime-context：当前 A 未共享而 B 已共享时，不能把 B 冒充“当前页”。切到其他标签不取消旧集合的准备；真实导航／关闭／撤销只影响引用了该标签的准备。资料已进入模型后仍保持历史版本。

共享命令在校验 live surface、发送时选择及目标后接受，由真实窗口生命周期持有，界面或 HTTP 提前关闭不撤销已接收的用户意图。**增加共享在 Native ACK 后才扩大集合；取消共享在产品侧立即生效，Native 后续失败也不自动反悔。** 未确认撤销仅记录会话需要重下当前 Registry 集合，不另存第二份 desired 集合；状态刷新尝试幂等收敛，读取前必须取得当前授权确认。不共享任何页仍可普通聊天。

Native 的恢复副本每个真实标签只在当前产品服务中导入一次，不能每次刷新都覆盖用户后来取消的状态。完整服务重启与普通关侧栏的区别按上文故障恢复边界执行。

## 开发与审查顺序

1. 目录／创建事实与产品 Registry：空白页、相同 URL、A未共享→B新开共享、A原页导航保持关闭。
2. 官方会话创建与切页选择：切换竞态、迟到创建、过期提交、同聊天切A/B、另一个聊天运行不受影响。
3. 指定标签权限与多页捕获：后台读A+B、未共享不读、撤销取消、窗口／文档／Profile隔离、截断与预算。
4. 轻量共享列表和历史入口；保留草稿、多轮、停止、侧栏关闭重开。
5. 独立审查后用标准差量同步／增量构建，在新版本窗口手动验收。G3 原样控件测试的 Windows AX/COM 公共收尾失败单独保留，不关闭检查。
