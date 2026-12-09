# ADR-029：独立工作页与用户当前页分离

日期：2026-12-04。状态：**独立工作页及接管/交还核心链已实现，可交用户限定验收；完整录屏体验仍不宣称1:1完成**。用户已授权先做独立工作页，再做接管/暂停/继续。研究证据见[本轮实现核查](../../../.artifacts/muse-comparison-20261204/muse-implementation.zh-CN.md)。

## 最新实现与验收边界

正式TS capability、Host工作页工具、Native Actor和原生接管入口已接通。观看/悬停不暂停，主体左键接管等待真实旧输入ACK，明确Done交还后重新观察；Stop/撤权仍终结。普通DSH steer不得因换RID强制退出用户控制，现有lease的条件End以控制epoch和assistant阶段为最终准入，冲突保留lease等待明确交还；非取消的未知退役回执不会升级成强制End。官方aborted终态清理当前及已领取的插话RID。

当前canonical主程序/测试构建为 `assistant-dev-20261204T104033354Z/receipt.json`；标准TS构建r11、33项Host/Client/插话组合、36项Native回归及实体点击用例三个独立窗口通过。真实Aegis/Ollama Flash低思考r2三轮为completed、主动Stop、completed，正常退出且运行文件未变；该轮模型没有调用工作页Actor，不能据此声称真实模型Actor暂停/恢复也通过，后者已有真实原生固定用例证据。[完整范围、失败记录和证据](../../../.artifacts/muse-comparison-20261204/p0-core-acceptance-20261204.zh-CN.md)。

当前用户页直接纳入工作组、后台模式下当前页编辑/框选入口尚未统一；原当前页模式保留。活跃工作页任务期间的跨模型/强度立即中断发送拒绝并保留草稿，待任务完成或显式Stop后发送。可选后台模式、控制链回归和真实三轮控制入口验证不等于全部Muse交互或所有网站业务已通过，仍待用户最终验收。

## 历史阶段记录（以下不代表最新交付状态）

工作页 Native Actor 基础随后完成并通过限定验证：有限 observe/click/fill/root scroll 复用原执行器，观看不覆盖在途 RPC，浏览器跳转等待真实旧输入 ACK，局部取消后可在同一逻辑请求显式重新观察；真停止与暂停权限独立于可复用执行器保存。33项原生回归在两批独立 Profile 中全部通过。过程中发现并修复动态 hidden capturer 新 RVH 被初始化为 visible 的问题，补正仅新增 primary 分支，原精确可见性断言和跨站新 RVH 用例均通过。**正式 TS capability/Host 操作工具尚未公开，尚无这条 Actor 链的真实模型/用户UI验收；暂停后交还继续仍未完成。** [本阶段范围和逐轮失败记录](../../../.artifacts/muse-comparison-20261204/p0-workspace-actor-native.zh-CN.md)。下文“后台Actor尚未接通”保留为预览阶段的历史状态，不能读作当前Native源码未实现，也不能据Native验证推断产品全链已交付。

原生自动分组现已接在已确认owner的新页创建之后，不自动归组普通用户页。分组的限定验证见[分组验证](../../../.artifacts/muse-comparison-20261204/p0-workspace-group-verification.zh-CN.md)。工作页预览随后接通并另行验证：当前canonical构建、21项真实Native回归、231项相关TS/正式Host组合测试、真实侧栏/Ollama Flash低思考两轮通过其具体检查。集合有重叠，不累加成全产品验收；工作页Actor与可恢复接管未完成，实验性focused-group开启时的副作用仍未覆盖。

2026-12-04用户提供165.533秒真实Muse录屏，并明确授权按此还原交互、普通网页动作不重复CU授权。[逐段观察及完整验收要求](../../../.artifacts/muse-comparison-20261204/user-recording-analysis.zh-CN.md)补充了两点：明确当前页填写时可把原页纳入工作组，不能一律复制；用户接管后聊天中说“继续”也不能擅自夺回控制，须由明确交还入口恢复。工作页标签组、实时预览、Actor和暂停恢复按完整链路验收；基础分组不视为已交付全部体验。普通操作免重复授权不改变实际页面归属、文档时效、输入停止ACK和有外部影响提交的确认。

显式后台入口复用官方Host/Client的会话、提交、日志和停止；Native View CAS与正式RID绑定后，现有请求表承担工作页open/list/read/navigate/show，现有物理执行门阻止与Source路径并发变更。工作页具有独立的workspace_owner事实，不能冒充用户已共享页或复用其CU权限。用户切换普通页只更新当前页元数据；侧栏保持Native确认的后台SID。退回当前页模式取最新已确认的Source状态。导航提交、后台打开、正文已读和显式shown分别验证。

首版不开放工作页点击/填写/供模型使用的截图，不兼容后台模式下的当前页引用、框选、编辑重发；这些入口明确隐藏或拒绝并保留草稿。UI专用预览是独立的Native显示合同，不成为模型附件或CU授权。普通当前页模式保留。该收窄没有完成下文全部矩阵，也没有实现接管/暂停/继续。

工作页卡片现消费正式工具回执候选与Native当前View/owned文档校验，显示真实缩略图和“打开标签页”。修复新后台页绕过官方AddTab尺寸初始化而保持0×0的问题，按同一真实活动容器尺寸调用公开Resize；预览期间不重设已有页尺寸。JPEG长边≤512、字节≤256KiB、3秒总期限，单飞刷新、取消/换View丢迟图；同URL页面按精确tab/stamp打开。真实像素、超时恢复、退出及侧栏截图证据见[预览实施与验证](../../../.artifacts/muse-comparison-20261204/p0-preview-implementation.zh-CN.md)与[独立审查](../../../.artifacts/muse-comparison-20261204/p0-preview-verification-review.zh-CN.md)。

用户随后澄清且已实际观察Muse：打开对应工作页是观看，任务继续；点击主体接管后才暂停，完成后交还并继续。预览已作为独立稳定卡片显示，不沿普通附件“等正文写完才显示”的门控制；任务已结束和业务已确认仍分开。后台Actor尚未接通，不能凭本阶段声称“观看时Actor不停”或“接管后可交还”。下一块须复用同一物理Actor补导航文档交接、停止ACK和显式新观察恢复，再接同RID暂停/交还；不强制工具顺序，不重放未知输入。

## 需要解决什么

助手后台查资料时不应反复导航、滚动用户正在浏览的页面。用户切到其他普通标签浏览，不应丢失原工作目标或把任务变成结果未知。用户明确要在当前页操作、打开或展示时，仍应操作该目标，不能全部强改成后台新页。选择由模型根据实际需求及可用能力作出，不写用户关键词分流或固定工具顺序。

当前Native新页创建已使用后台disposition，但随后主动激活；导航租约与侧栏会话选择又分别依赖活动标签。单改UI、删除激活或放宽前台门都不能形成完整独立工作页。

## 谁负责什么

```mermaid
flowchart LR
  DSH[官方DSH：会话 轮次 日志 停止] --> Lease[Native：本轮工作页操作许可]
  Lease --> Tabs[Native：助手自有标签与精确文档]
  Tabs --> Actor[现有Actor：观察与执行]
  UserTab[用户当前标签] --> Context[共享/发问来源/截图的当前页]
  View[侧栏选择的会话] --> DSH
  Tabs --> Group[原生标签组与查看入口]
  Actor --> Facts[真实提交/后台/已显示/未知回执]
  Facts --> DSH
```

| 责任方 | 输入 | 行为及输出 |
| --- | --- | --- |
| 官方DSH Host | 真实SID/RID、工具调用、signal | 执行模型选择、审批、停止与持久日志；不增第二个agent循环或任务主库。 |
| Native浏览器 | 认证surface、本轮请求、实际Profile/窗口/标签/文档 | 登记工作页归属并校验操作许可；派发前及异步返回后核对当前性。标签来源事实不自动变成读取或CU授权。 |
| BrowserSessionService/NativeClient | Native浏览器事实和用户明确的会话/共享选择 | 投影当前用户页、侧栏会话和工作页；不能以活动标签代替工作目标，也不能将所有用户页强制改绑。 |
| Native Actor | 已授权的精确目标、当前观察与动作 | 沿现有执行器执行；真实后台能力经原生试验确认后才开放。未知结果不换执行器重放。 |
| 前端 | 官方聊天投影、Native页面及展示事实 | 保持工作会话可见，显示简洁进度与查看入口；后台已打开不能冒充已显示。 |

## 拟采用的合同

1. **身份分开。**用户活动页、侧栏当前会话、任务工作目标是三个事实。工作目标复用真实tabId、documentId、CID与现有assistant-task创建来源；URL/标题/组名不作主键。浏览器可见标签组负责组织，不承担授权。
2. **用户页与工作页分开。**当前页导航继续使用发送时冻结的目标与选择校验；助手独立工作页使用与RID关联的Native许可，普通组外选页不撤销它。不能由“同一Profile”或“已在同组”推导可操作范围。
3. **归属与许可分开。**工作页可在同会话追问间保留；操作许可逐RID取得，任务结束/Stop/撤权后失效。旧SID或旧RID的迟到结果不能创建新许可。网页弹出的后继页须有精确动作/创建归属，不能按同源或时间接近认领。
4. **展示是显式动作。**后台创建/导航提交返回后台事实，保留原活动页，不自动activate。用户明确要求展示时，沿实际标签身份执行查看/激活并单独确认shown。能力不足返回明确未派发或需前台，不能静默抢前台完成。
5. **侧栏显示不随普通浏览跳走。**进入独立工作任务后，用户浏览组外页面仍能看同一个任务会话；当前页上下文继续更新。任务完成不突然替换已显示的回答。用户明确新建/选择其他会话的行为保留，并沿现有停止和授权规则处理，不把普通切标签与显式换会话混同。
6. **后台动作逐项开放。**先实测普通DOM观察、点击、滚动、普通input填值、导航。后台Enter及依赖真实前台焦点的操作继续拒绝；不删除敏感控件、遮挡、时效和提交边界。隐藏页没有截图时据实报告，不制造视觉已确认。
7. **恢复不得扩大权限。**工作源页关闭、标签替换、移窗、导航、用户干预、共享撤销、surface关闭与Host结束分别处理。保留可说明的页面归属不等于可以恢复输入。第一项仍沿现有用户干预停止，第二项才增加明确暂停/接管/继续，不能用第一项暗中自动恢复。

具体IPC字段、入口及侧栏显示权归属要在落地前完成独立审查。本草稿不把尚未确定的新字段写成现有API，也不通过前端本地“任务状态”反向决定Native权限。

### 已审清的Native归属元数据合同

第一块先在既有 `AssistantTabData` 保存运行期 `workspace_owner`，只表示实际物理页归属，不代表仍有读取/输入许可。Native创建入口必须先确认是本次真正新插入的标签，才可原子提交 creation、binding和owner。

提交只接受仍为pending、无binding/共享/owner的全新元数据；SID/RID与现有Native标识口径一致，来源必须为 `assistant-task / userInitiated=false / browser-workspace`。成功只通知一次；失败零修改、零通知。复用creation单向提交防重复和A→B→A认领，不另加平行retired状态。

明确换到其他CID会清owner；编辑分支只对Native已核对的owned集合原子迁移，creation保留原始出处，单纯shared项不迁移归属。discard复制归属事实但旧文档/操作许可照常失效。冷恢复仍只恢复CID，不恢复workspace owner或CU许可。当前小块不开放工作工具，也不改变生产权限门。

后续操作准入明确分为“用户共享页的读取证明”和“本RID工作页token”两种依据，继续共用一个物理 `PrepareActionRunner` 和停止ACK；不伪造shared source补空白页。旧用户页锚点保持原严格选择/文档校验，工作请求归属与单次导航目标分开。具体Token、NativeView及投影字段还需在落地前再次审查。

### 已实现的Native视图路由第一小块

Surface现在独立保存运行期会话SID与Native生成的stamp，并提供严格state/select CAS。Host内部适配先复用官方会话目录验证，等待后核对Surface/Context/signal；同SID不能跳过旧stamp核对，隐藏推进stamp，关闭不恢复。没有事件触发旧ensure链，没有页改绑/共享/输入许可副作用，也没有自动重试或回滚未知ACK。

此块还未接UI选聊政策和正式RID/输入准入；路由ACK不等于Client ready或Renderer停止ACK。TS127项受控回归、Native canonical构建和9次独立原生运行已有证据，详见[限定验证](../../../.artifacts/muse-comparison-20261204/p0-1-conversation-view-verification.zh-CN.md)。真实工作页与P0验收仍未完成。

## 选择及取舍

优先沿现有Native标签和Actor扩展工作页范围，复用DSH Host/Client。现有DSH Playwright资源与生命周期作为已核对源码的复用参考；其AI-control attach为全局环回CDP，不能直接开放成按任务隔离的工作页后端。本轮不增加新CDP服务、任意JS工具或第二个浏览器内核，不在未知动作后切后端重试。

这比仅改background参数工作量大，但避免把当前页授权、工作页归属、活动标签和聊天选择继续混在一起。也不照搬Muse的远端租约、心跳及焦点抢回补偿；它们依赖不同部署条件，且后端实现未知。

## 按顺序实施与验收

第一项按以下小阶段推进，每阶段独立审查：

1. **执行能力取证。**隔离Profile对照当前实现、直接Actor后台行为及活动页副作用。只确认试过的动作，不据静态源码宣布可用。
2. **工作页合同。**Native实际归属与操作许可、后台导航回执和目标当前性；用户页旧路径保持原语义。覆盖跨SID/跨RID、同URL不同tab、关闭/换文档及迟到回执。
3. **会话和界面联调。**普通切标签不换工作会话、不闪加载、不抢活动页；显式换会话仍有正常行为。查看页与接管不混同。
4. **真实网站多轮。**Ollama Flash低思考，用用户自然原话查资料、打开多个页面、进入GitHub文件、下载，以及在组外浏览/切应用/关闭源页后追问。固定页、Native自动测试、真实模型与人工验收分别记录。

最低验证矩阵：

| 场景 | 必须看到什么 |
| --- | --- |
| 后台建两个跨站工作页 | 真实标签、同一任务归属；用户当前页及焦点不变；回执没有伪造shown。 |
| 用户在组外导航/滚动/切应用 | 工作目标和任务会话保持；用户页面没有收到助手输入。 |
| 用户明确当前页操作/展示 | 操作发送时或明确选中的目标；不能用后台新页代替。 |
| 同URL另一标签、另一会话、旧RID | 拒绝冒用，实际输入为零。 |
| 关闭/替换工作页、移窗、导航、撤权、Stop | 旧观察和输入失效；晚回执不复活授权；新一轮可正常取得新范围。 |
| 后台截图或Enter不可用 | 真实能力反馈；不造截图、不自动激活、不反复重放。 |
| 编辑重发和换模型 | 正式新RID/分支归属可追踪，不把旧任务许可搬到新任务。 |
| 明确换会话/关侧栏/关窗口 | 沿真实生命周期收尾；不能为维持后台任务留下悬空输入。 |

第二项P0必须等第一项上述核心行为收口后再实施。不得把“后台能建页”“编译通过”“源码上可行”写成两个P0已完成。

## 2026-12-04 Native请求归属合同进度

已在现有Native请求表/token内实现SourceAnchor/ViewOwner判别union。旧操作仍需真实来源，view租约只证明精确Surface/SID/stamp/RID归属，不授予读写；普通切页/文档/sharing变化撤旧来源事实而不退役新租约，显式view变化/hide/close/reset/End等沿相应作用域收尾。旧Actor先于navigation-bind占RID时，新用途准入拒绝混用，原action-end保持真实停止确认。

Node24.22.1既有构建及60项受控TS回归通过；canonical Native重编成功后16个独立原生用例通过，包含4项新合同/真实管道、旧导航/SPA、关闭/实际DownloadManager及ACK正负例。首次编译的字段重名/Dict左值Set错误已修，失败与成功回执都保留。又以全新Profile/空模型配置实际启动新Native/Host/Client，正常退出、runtime不变，无发送或模型调用。

证据在`.artifacts/muse-comparison-20261204/p0-1-request-owner-verification.zh-CN.md`及对应独立审查。本块TS仅接requestOwnerVersion严格注册；正式NativeClient bindings、prompt准入、工作页目标/工具、最终UI和真实模型仍未接，不代表P0①上线，冻结v50未更新。P0②继续等第一项收口。

## 2026-12-04 正式请求归属接入进度

NativeClient 现已在同一请求表中区分来源请求与 view 请求；正式 HTTP/Client 载体能携带精确 Native viewStamp。复用官方准入、持久接受事实、取消及 Host 收尾，新范围不借用旧来源的网页正文或工具。新范围与旧引用/selection/linkedSources 明确互斥，最终 app 显示策略和工作页工具尚未接通。

独立审查补齐了坏成功回执的 token 清理、明确拒绝与未知结果的区别、pending End 记录保留。最终构建及57项合同/channel/process、117项旧侧栏/HTTP/编辑、161项旧浏览器回归分别通过；这几组有重叠，不简单相加。7份正式HTTP证据覆盖多轮/切页/关源页、停止继续、准入/CAS等待、PNG/TXT上传及取消后重发、HTTP View关闭后Host继续。

详细证据和限制在`.artifacts/muse-comparison-20261204/p0-1-client-request-admission-verification.zh-CN.md`及独立源码复审。这一步没有修改Native源码或重复Chromium构建，也没有启动/更新冻结预览版；仍不能视为P0①或P0②完成。

另以新隔离Profile实际运行当前Native/Host及Ollama Flash low，显式HTTP view CAS后完成3轮自然文本；两轮之间的用户页文档导航没有改变选定对话。正式journal、有效路由、正常退出和runtime不变已核。当前app仍留旧空白会话，故这只是正式请求配套验证，不是新UI显示或独立工作页验收。

## 2026-12-04 普通聊天入口的限定收口

本节更新前述分阶段的“尚未接入”状态，不扩大整体验收结论。普通聊天现已协商并使用 Native View 请求，原页身份在发送时冻结，模型可用后台 open 或明确 adopt_current；原页候选不自动授予正文或输入权限。初始化发送竞争、未接受准备清理，以及编辑分支在回执延迟/丢失时的显示与 Stop 归属已修，并复用官方接受事实、已有通知和真实 Native View 回读。

最新 canonical Native 构建及 43 项原生回归通过，最新构建 UI/正式 Host/Client 的 26 项受控组合通过。真实 Aegis 侧栏以 Ollama Flash low 在两个独立 Profile 各完成“后台打开 GitHub PowerToys 后换话题”两轮，原活动页及文档保持，实际后台 HTTP 页面非错误页，后续零网页工具调用。原活动页为 newtab；原生正文读取遇到 page-loading 后，模型改用公开抓取，不将该轮计作原生读取通过。

原页自动归组、完整 Muse 交互与所有旧材料组合尚不能据此宣布验收。失败运行、构建、独立审查及真实截图的逐项边界见 [本次限定验证](../../../.artifacts/muse-comparison-20261204/ordinary-background-entry-verification.zh-CN.md)。

## 官方资料与本机证据

- [Muse浏览器帮助](https://www.meta.com/help/superintelligence/2124746764949121/)：工作标签组与查看/接管/停止的产品语义。
- [Chrome Tabs](https://developer.chrome.com/docs/extensions/reference/api/tabs#method-create)、[TabGroups](https://developer.chrome.com/docs/extensions/reference/api/tabGroups)：原生创建、激活、分组及组ID寿命。
- 固定Chromium `ffd9db13ba93b51821dc2a42d38c5681b7ea7b9b`及本仓库overlay：Actor preserve_page_visibility、click/scroll/fill/Enter的真实边界。
- [ADR-013](ADR-013-browser-cu-task-scope.zh-CN.md)、[ADR-019](ADR-019-browser-navigation.zh-CN.md)、[ADR-024](ADR-024-browser-command-and-observation-boundaries.zh-CN.md)：继承原有职责、回执和撤销规则；此草稿不将旧待实现项视为已实现。
