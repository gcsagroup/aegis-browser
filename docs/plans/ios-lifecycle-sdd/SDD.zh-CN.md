# iOS 窗口展示、导航尝试与页面助手生命周期 SDD

日期：2026-11-16。实现基线：`8120c4ae30af82f6b325e0e32bf7f70d47389f1a`。范围：iOS；不改变部署目标、公开 BrowserTab/BrowserSession API、现有功能文案或远端协议。

## 需求与边界

| ID | 需求 | 验收边界 |
| --- | --- | --- |
| A1 | 根窗口的标签、助手、资料、设置、当前网站、下载、查找、阅读库、Markdown、窗口管理只有一个展示所有者 | 一个窗口只有一个当前根 sheet；新请求以 FIFO 保留，在旧 sheet 完成消失后交接；旧回调不能清除新请求 |
| A2 | 下载/Markdown 输入成为有身份的展示事件 | 消费事件时清除原 pending 值；下载上下文由路由值保留，关闭旧下载不清除后来输入 |
| A3 | 快捷键服从展示状态和窗口焦点 | 所有根展示和外链确认期间阻止浏览器操作；原生 Cmd-W 保持可接收并明确消费；空分组仍可新建标签；受保护展示期间不关闭页面或窗口 |
| A4 | 保留外链普通模式确认、VoiceOver、iPad/多窗口和现有 sheet 内容 | 每个 BrowserSession/根视图独立路由，无全局展示单例 |
| B1 | 导航尝试有独立、明确的状态所有者 | 身份创建、FIFO 绑定、重定向合并、失败授权和退休由组件维护，WebKit 访问仍在 MainActor BrowserTab |
| B2 | 保留主框架的实际方法和不安全重放面 | POST/body/stream/Authorization 不被重写为可安全 GET；重定向不能清除 unsafe 位；历史确认保留 WebKit 方法 |
| B3 | 旧 start/failure/finish 不能污染更新的导航 | WKNavigation 对象身份映射与 allow 顺序一起判定；退休和 store replacement 释放相应身份 |
| C1 | 助手选择、读取、确认、发送和取消从 View 提取 | View 只负责布局、焦点、导出与子界面；feature model 持有操作和状态 |
| C2 | 同意绑定实际文档、profile、窗口和请求配置 | tab UUID + instanceID + navigationEpoch + webViewGeneration + URL + profile；发送前及异步回调重新验证；窗口 inactive/close/profile change 撤销 |
| C3 | 不合作异步任务不能复活旧结果或持久化完成记录 | 代次和 lifetime 双闸；取消先撤销身份再 cancel；仅当前有效请求可发布或 finish(completed) |

非目标：新 UI、新依赖/框架、Access 协议或代理策略变更、模型服务账户体系重构、签名/商店发布。Access 账户不是当前模型服务的身份来源；模型配置和凭据在本次确认/发送边界采样，不把 Access token 带入助手。

## 所有权与不变量

应用共享服务保持原状。每个 SwiftUI Window 的 `BrowserSession.windowID` 对应一个 `BrowserPresentationCoordinator`。每个 `BrowserTab` 对应一个 `MainFrameNavigationState`。每次助手 sheet 对应一个 `PageAssistantModel` 与既有 `AssistantOperationLifetime`。

1. 展示当前项与待交接项都带 UUID；dismissal 的 token 必须匹配 retiring 项，才可推进。输入不再依赖多个 Bool 组合。
2. WebKit delegate、store 切换、document termination 和 publish 属性仍由 `BrowserTab` 执行；导航状态组件不持有 WebView，也不调用 host coordinator。
3. 一个 allow 只绑定一个导航；映射值记录 allowSequence，旧回调只退休自己的行。
4. 同意的是已读取的文档集合和模型目标，不是同 URL 的后续文档。tab 关闭/恢复同 UUID、同 URL reload、后台/前台来回都会使旧同意失效。
5. 任何 await 后都检查 lifetime、generation、窗口、profile、文档和取消状态；检查失败不会更新 output、busy、error 或任务完成状态。
6. 私密任务默认不落盘；中断不自动保存正文；外发仍需显式预览和确认。

## 状态转换

### A：窗口展示

`idle → presented(request)`；`presented(A) + request(B) → presented(A, queued:B)`；`dismiss(A.id) → dismissing(A, queued:B)`；`dismissed(A.id) → presented(B)`；旧 `dismissed` 忽略。用户下拉关闭只结束当前请求。profile 切换撤销敏感展示；后台撤销助手和查找。外链确认与 sheet 共用展示排他边界，确认后才切普通模式并开标签。

### B：主框架尝试

`begin → unbound(allowSequence)`；app load 返回对象或 `didStart → bound(WKNavigation identity)`；重定向只更新已确认同链；新 policy action 创建新 attempt。`commit/finish/fail/stop/store teardown → retire matching identity`。安全重试仅消费仍匹配的 failureID/recoveryOperationID，不因提取改变现有重试资格或 host-coordinator 调用顺序。

后退/前进保留遍历语义。应用按钮在 `navigateHistory` 捕获原 WebView、起始 item、精确目标 item 和 navigationID；可选代理失败只在同视图、同起始历史上下文和同代次下重新 `go(to:)`，不以 URL 重新 `load` 或追加历史。新导航、Stop、换库或历史上下文变化使旧恢复失效。WebKit 自发的手势或网页 `history.back/forward` 不公开精确目标，因此可选准备不能取消其遍历后再猜测目标；显式/强制代理仍拦截并保持 fail closed。`AccessNavigationRecoveryTests` 通过真实 HTTP 页与 WebKit 回调验证同 URL 不同 item、双向历史、迟到恢复、上下文变化和强制保护。

### C：页面助手

`selection → reading(captured identities) → preview → consent(captured config, goal, sources, lifetime) → sending → completed`。选择变化、文档变化、profile/窗口失效、close/cancel 转入 revoked/idle；读取和模型 task 的晚到回调被忽略。重试重新建立 consent；完成结果对应发送时的 goal/sources，保留现有保存/导出确认。

## 实施切片与任务

1. **SDD 与基线**：核对现有 lifetime、公开 API 与测试；建立本文件与验收矩阵。
2. **A 路由**：新增窗口内 coordinator；替换根 Bool；统一 sheet 分发；将窗口管理接入；下载/Markdown 事件即时捕获；把快捷键资格放到单一 policy；测试交接/旧 dismiss、多窗口、空组、阅读和 Markdown。
3. **B 导航**：提取 attempt 数据与状态操作；BrowserTab 保留副作用；用有意义接口处理 begin/adopt/bind/retire/current/failure；保留现有历史/重试/store 回归；新增组件测试与真实 WK lifecycle 测试。
4. **C 助手**：新增 feature model 和注入式 snapshot/stream 接缝；复用 AssistantOperationLifetime/window binding；精确来源身份和 consent；View 接入；新增 revoke-before-send、同 URL 导航、关闭恢复、后台切换和逆序响应测试。
5. **收尾**：xcodegen 最小工程差异；静态/本地快速检查；执行原生单测/UI smoke；修复实际失败；最终候选 fresh read-only built-in review；复审任何修复。

## 验证矩阵与交付

| 层 | 检查 | 结果记录规则 |
| --- | --- | --- |
| 源码 | `git diff --check`、项目生成差异、公开 API/本地化/隐私检查 | 绑定 baseline + 完整 diff/file hash |
| 单测 | presentation transition/keyboard policy、navigation state、PageAssistantModel lifetime | 运行 AegisTests，保存原始日志与候选 SHA |
| 集成 | 真实 WK provisional/start/redirect/late callback、历史与 popup POST；实际窗口页面/阅读库/Markdown 快捷键 | 保留现有 feature tests；失败注明首个实际失败与环境 |
| UI | 原有 root sheets、页面助手读取/确认/取消、无标签组恢复、iPad/多窗口 | 模拟器/设备证据分别记录，不用源码或编译替代 |
| 审查 | 最终候选的独立只读审查 | 独立提供需求/设计/原始测试；失败/不可用为 open gate |
| CI/设备/发布 | final SHA CI、真实设备、签名、商店 | 本实现不自动视作完成；另列实际结果 |

具体测试对应：`BrowserPresentationCoordinatorTests` 覆盖 FIFO、同 URL 事件、旧 dismiss、实际窗口命令与下载权限；`BrowserWindowCloseCommandTests` 覆盖原生 Close 菜单、当前标签分派、根/嵌套展示、窗口身份和旧桥接清理；`MainFrameNavigationStateTests` 覆盖绑定/退休及历史重定向重放面；`PageAssistantModelTests` 覆盖撤销前零发送、同 URL 新文档、凭据变化、不合作异步任务、读取中关闭和窗口隔离。`AegisUITests.testIPadCommandsDoNotCloseUnderlyingTabInReadingOrMarkdown` 通过真实窗口触发阅读库和 Markdown 交接，验证 Cmd-W 不穿透。

## 并发设计

全部新增 UI/功能模型和 WebKit 状态组件隔离在 `MainActor`。页面读取和模型流使用 `async/await`；助手 Task 连接同步用户动作到异步操作，并由 `AssistantOperationLifetime` 明确拥有和取消。每次 await、流片段、最终结果和持久化前复核操作身份。窗口所有者释放仅用 MainActor Task 清理其注册 UUID，旧清理不能移除新的窗口注册。没有新增 GCD、detached Task 或 unchecked Sendable。弹层交接依据 SwiftUI onDismiss，原生 alert 依据 UIKit dismiss completion，不用延时或轮询猜测关闭顺序。

窗口快捷键在执行时从其所属 `BrowserSession` 取得当前可见标签，不缓存标签对象；快速连续新建/关闭不依赖 SwiftUI 或 FocusedValues 完成刷新。执行前仍检查窗口未关闭及没有受保护展示，不能操作另一窗口。`testCachedWindowCommandsHandleRapidNewCloseWithoutAnyViewRefresh` 重用同一命令值连续新建/关闭十次，并验证另一窗口与后来打开的阅读展示保持不变。

`AegisAppDelegate.buildMenu(with:)` 在主菜单中保留关闭命令的位置，另在文件菜单加入新建标签和编辑网址。⌘T、⌘L、⌘W 使用独立标识的原生 `UIKeyCommand`，由接收按键的窗口处理。SwiftUI 不重复注册这三个按键。只有所属窗口在前台且无弹窗时才能执行，⌘L 仅通知该窗口选中网址。⌘F 在网页内交给 BrowserWebView 处理，文本编辑器使用系统查找。菜单保留网页查找按钮，避免重复注册。前后退和刷新沿用原有命令。

每个根窗口通过 `BrowserWindowCloseAttachment` 关联一个 `BrowserWindowCloseCommand`。原生 selector 的接收控制器提供实际 `UIWindow`，弱注册表只查该窗口，不回退到任意 key window。执行时复核注册、root controller、key window、前台 scene 和会话；在根路由、排队/消失交接或实际 UIKit 模态控制器存在时明确返回，消费关闭命令。空组同样消费；普通页面关闭所属窗口执行时的当前标签。桥接 UUID 和注册 UUID 保证旧拆卸不能清掉新所有者；UIKit 复制命令不会破坏分派。

`BrowserWindowCloseCommandTests` 验证 `.close` 中的系统 `performClose:` 被单一启用命令替换、复制 sender 后连续十次新建/关闭、根路由与消失交接、实际嵌套 UIKit 控制器、空组以及两个原生窗口的焦点隔离。根阅读库、根 Markdown 与子 Markdown 的真实键盘验收均检查应用前台状态、窗口数、底层网址、DOM 和标签数。普通页面的 T/W/L/F 验收保持原测试与时限。应用已接收按键后仍发出场景销毁请求属于产品失败，必须与未投递到应用的模拟器输入问题分别记录。

下载展示回执以事件 ID 保留，最多 32 个，超限最旧回执失效而非扩大权限。`ownsAccessDownload` 在执行时复核 window/profile/privateSessionID/tab instance/navigationEpoch/Access selection/exact host；展示冻结值不是授权。关闭旧弹层只释放自己的回执，不清除较新的 pending 下载。

可执行的原生验收入口：

```sh
xcodegen generate --spec apps/ios/project.yml
xcodebuild test -project apps/ios/Aegis.xcodeproj -scheme Aegis-Debug \
  -destination 'platform=iOS Simulator,id=<SIMULATOR_UDID>' \
  -only-testing:AegisTests/BrowserPresentationCoordinatorTests \
  -only-testing:AegisTests/BrowserWindowCloseCommandTests \
  -only-testing:AegisTests/MainFrameNavigationStateTests \
  -only-testing:AegisTests/PageAssistantModelTests \
  -only-testing:AegisTests/AccessNavigationRecoveryTests \
  -only-testing:AegisTests/NavigationPolicyIntegrationTests \
  -only-testing:AegisTests/TabLifecycleTests
```

iPad 集成另运行 `AegisUITests/testIPadKeyboardShortcutsNavigateAndManageTabs`、`testIPadCommandsDoNotCloseUnderlyingTabInReadingOrMarkdown`；助手 fixture 运行 `testRealPageModelAndCitation`、`testPrivateAssistantSendsOnlyAfterConsentAndSavesOnlyOnRequest` 和 `testStreamingDraftCannotBeSavedAfterCancellation`。需要按仓库开发文档准备嵌入式核心和 fixture 服务；模拟器、设备与签名使用各自证据。

## 回滚

以最终合并到 develop 的整体 squash 交付提交为单位回滚：先绑定当前 develop 与目标交付 SHA，再按仓库流程提交该交付提交的整体 revert，并执行受影响验收。开发分支的切片和诊断历史不能视为可独立回滚的发布单元。

若只回滚某个模块，必须重新构造完整候选，而非挑选历史实验提交：A 同步处理根路由、快捷键与 BrowserSession 下载事件/权限接口；B 同步处理 BrowserTab 适配与 MainFrameNavigationState；C 同步处理 PageAssistantModel 与 View 接入。各模块均需配套更新 Xcode 工程引用、调用方、测试及 SDD，再运行相关原生/UI 回归与独立审查，确认没有残留引用或跨模块行为差异。

没有存储 schema 变化，无数据迁移；持久化接口不变。回滚不清理用户数据、不删除失败日志、不重写既有证据。若真实 WK 行为发现不一致，先修复到基线语义，再重跑受影响测试与独立审查。

助手批量读取按已捕获来源增量订阅文档变化，不等整批结束。`testEarlierSourceNavigationRevokesBatchWhileLaterReadIgnoresCancellation` 在第二页读取不响应取消时导航第一页，验证立即撤销 busy/来源保护，并验证旧批次的迟到结果不能清除新批次保护。读取最终检查或错误分支遇到仍属于当前代次的无效生命周期时，也必须撤销当前操作，不能静默遗留运行状态。

## 模拟器键盘验收环境

键盘端到端验收需确认输入源持续连接，且系统实际将每次按键投递到被测应用所属场景。标签数量或页面就绪只证明产品状态，不证明下一次键盘设备接入后的命令注册已就绪。已观察到模拟器临时键盘接入期间，系统将 ⌘W 投递到桌面而非被测进程；此类回执属于输入环境无效，必须保留系统路由证据，不能用更长超时、隐藏重试或产品路由变更替代。应用和提交的测试只使用公开 API，持续输入源的隔离模拟器设置与原始验收记录由测试环境持有。普通 T/W/L/F 和阅读/子 Markdown/根 Markdown 的产品断言保持不变。

## 验收状态

本文列出验收要求，不以源码提取或工程生成替代原生执行结果。构建、测试、独立 review、CI、真实设备、签名和发布应分别绑定最终候选 SHA，附原始结果；未执行、失败或待完成项仍为 open gate。

## 2026-11-17 · 第二阶段

盘点以 `develop` 的 `6a05818a64a72519157f6e5f67e67024508ddc01` 为基础。交付分支以 `ef99ae79` 为基线，该提交只增加 Android 真机验收记录。

| 要求 | 本阶段状态 | 验收依据 |
| --- | --- | --- |
| A1、A3 | 第一阶段已交付窗口级展示协调和焦点隔离。 | 检查唯一展示所有者、旧 dismiss 回执、受保护界面的键盘命令和窗口关闭。 |
| A2、A4 | 应用内下载和 Markdown 路由已有事件身份。根窗口的文件输入、跨进程分享领取，以及读者内的异步资源加载仍有缺口。 | 维持现有窗口、普通模式确认和键盘验收，后续补充文档输入顺序和替换用例。 |
| B1、B3 | 第一阶段已交付主框架尝试身份及迟到回调防护。 | 保留 WebKit 重定向、历史导航和旧回调相关用例。 |
| B2 | 本阶段修复刷新、普通失败重试和内容规则初始化时的请求语义。 | HTTP 测试服务核对实际方法、正文、认证头和请求次数，验证历史前后项和普通、私密、受保护入口。 |
| C1、C2 | 第一阶段已交付页面助手模型、文档身份和发送前同意。 | 保留同 URL 新文档、凭据变化和窗口隔离用例。 |
| C3 | 本阶段收回成功、失败和取消后的流式回调写入权限。失效预览或结果清空时同步更新界面状态。 | 让注入的流服务保存回调并在终态之后触发，检查正文、状态与重新读取的保存报告。保存与迟到更新测试覆盖普通及私密模式。 |

页面助手继续使用 Swift `async/await`。流式回调只在所属代次有写入权限时更新界面。完成和失败在发布终态前关闭写入权限，保留合法的已完成结果和保存资格。取消先撤销权限，再取消任务。预览或结果因来源、选择或配置失效而清空时，界面和 VoiceOver 使用更新后的状态。生产模型客户端按序等待回调，回归测试通过可保留回调的替代实现验证模型边界。

导航重用现有 `async/await` 内容规则加载和导航代次。应用持有的原始完整请求在交给 WebKit 前等待规则可用。WebKit 自发导航在冷启动时只能继续可按原样重建的请求。首次刷新已恢复的标签从保存的网址加载。正在显示的文档独立保有已提交请求的方法和重放限制，取消临时导航后刷新仍使用当前文档的来源。失败重试以本次失败请求的地址和安全 GET/HEAD 方法为准。无法重放时提供后退或编辑网址操作，已加载的页面仍可供页面助手读取。继续以真实 WebKit 验证重定向、历史项和受保护路由。

### 下一阶段 · Markdown 输入和文档生命周期

1. 根窗口先分配事件身份，再异步读取文件。多个输入按接收顺序交给所属窗口。窗口关闭或切换 profile 后丢弃旧结果，读取失败有可见提示。Markdown 分享与链接分享在同一次唤醒中各自有机会处理。
2. 分享扩展和主应用使用原子领取，消费旧文档时只清理本次领取的文件。编码大小限制与解码后的 2 MiB 内容限制一致。验证领取旧分享期间写入新分享，以及包含大量转义字符的合法文档。
3. 读者按当前文档身份和操作代次发布资源与错误。验证等待 JavaScript 时打开另一份文档或关闭读者，旧的成功与失败均被丢弃。Markdown 助手的凭据和同意边界作为后续独立验收项。

## 第三阶段：Markdown 输入与读者生命周期（2026-11-17）

第二阶段 squash 提交 `44fa77420b00f05b6764abfbb35c4ddb149cb0bd` 的实际 develop push CI 成功后开始实施。最终分支基于 3X-UI 客户端合并提交 `8c9e9fee9ebe334c9e14782a2a9838a496c627fc`，并重新运行组合回归。本阶段落实上述 Markdown 下一阶段要求，保留前两阶段历史记录。并发使用 Swift async/await、actor 和 MainActor；不新增依赖或降低部署目标。

| 需求 | 实施与不变量 | 验收方式 |
| --- | --- | --- |
| A2/A4：窗口输入顺序与归属 | `BrowserInputOwner` 在接收文件/外链/分享唤醒时先占用带 UUID 的展示槽，再开始异步读取。成功、错误和无结果都按接收顺序解决；现成的设置、下载等展示也进入同一队列。未解决的槽同样阻止底层浏览器快捷键。 | 逆序完成、可见错误、空结果、重复深链、两个 inbox 同次唤醒、旧 dismiss 回执和缓存快捷键。 |
| A2/A4：取消与窗口/profile | profile 的同步 publisher 先撤销代次并清理旧敏感展示；不依赖 SwiftUI 合并更新后的 onChange，因此普通→私密→普通也不能复活旧工作。窗口关闭先结束所有展示，再取消任务。`isWindowClosed` 保留原属性类型及写入权限，并增加只读 publisher 供窗口内所有者同步观察。 | 任务启动前和 actor 入口都检查取消，不读文件/不领取新分享；正在读取时切换 profile 或关闭窗口，旧成功/失败都不能发布；另一窗口保持不变。 |
| 分享：跨进程所有权 | 固定 inbox 文件原子移动到同目录唯一 `.markdown-claim-` 文件，再有限读取和解码，最后只删除本次 claim。与链接 `.consuming-` 清理名称隔离；过期崩溃 claim 在后续消费时回收。生产者保持原子写入，仍是单槽分享，不改成持久队列。 | A 已领取→独立进程写 B→A 清理→B 仍可领取；多个独立消费者每个 envelope 只有一个胜者；过期、损坏、超限和崩溃残留清理。 |
| 分享：编码与解码对称 | 正文最多 2,097,152 个 UTF-8 字节且无 NUL；标题最多 300 个 Character 和 1,200 个 UTF-8 字节，按完整 Character 截断。JSON 包装上限为 `6 × (2,097,152 + 1,200) + 1,024 = 12,591,136` 字节，以覆盖控制字符转义；读取本身也受限，拒绝非普通文件及符号链接。 | 最大合法转义正文、Unicode 标题、非法 NUL、损坏/过期/超限 envelope、独立竞争消费。 |
| 读者：文档和操作身份 | 文件选择、拖入与 Raw 读取在接收动作内同步取得同一导入代次，最新输入胜出。资源读取同时检查文档 ID、渲染 token 和资源代次，在每次 await 后及错误分支重新验证；仅合并当前文档的资源，不恢复旧文档。 | 文件/Raw 逆序结果；JavaScript 与资源 I/O 分别挂起后替换文档，旧成功和失败均不能改写正文、资源、通知或导出状态。 |
| 读者：真实 WebKit 与结束状态 | 本地查看器为 iOS 的消息带渲染 token，并拒绝较旧渲染序号；桌面调用保持无 token 兼容。初始文档仅初始化一次。close 先撤销身份并取消所属任务，再移除 WebKit handlers，终态不可重启；PDF 发布也检查所属文档。渲染完成前显示加载状态并禁用相应操作。 | 包装查看器的真实 Promise 延迟/拒绝、旧桥消息、旧 DOM load、重复 close、profile 往返、导入/预览替换和关闭；保留 HTML 清理、图片权限及多页 PDF 回归。 |
| 读者：文件授权与 I/O | Markdown 文件、资源和 PDF 写入使用类型明确的 I/O actor；安全作用域在接收 URL 时取得，持续到实际 I/O 完成再释放，取消只撤销发布资格。分享扩展在 provider 回调持有临时 URL 时有限复制内容，再 await actor 编码/写入。下载 Markdown 预览也有独立可替换操作。 | JavaScript/文件 I/O 挂起期间关闭后，scope lease 不提前结束；实际返回后恰好释放。验证文件上限、路径包含和图片类型/预算。 |

### 本地验证与交付边界

- 首轮候选的 25 项模型/文件系统测试通过。扩大范围后的旧 WebKit fixture 未附着窗口、固定中文断言受到英文宿主语言影响，以及一个错误使用普通 HTTPS 代替应用深链的测试输入造成失败。随后将 fixture 附着真实拥有窗口、显式配置渲染器语言并使用正确深链；43 项受影响原生测试通过、零跳过。原失败结果保留。
- 最终应用候选 `e36994e40cbccbee410e412b1f3342c3210a8d67` 的 61 项组合原生回归通过、零跳过，包含 3X-UI 真实订阅/内置核心实连及新增 Markdown 状态、取消、真实 WebKit Promise、读取和分享边界。4 项 iPhone UI（含系统文件选择器取消、预览/源码/横屏、普通外链确认及后台同意）和 1 项 iPad 读者/阅读库 Cmd-W 回归通过，均零跳过。早先批次中的后台同意用例曾因 XCTest 等待动画超时；最终候选单独执行后在原时间限制内通过，未放宽超时或删改断言。独立复审与最终 HEAD 质量/托管 CI 另绑定交付记录。
- 独立进程演练编译未经替换的共享 Swift 收件箱代码，仅对错误文案使用本地桩；共享源码哈希与最终应用候选一致；两个 macOS 进程的 A/B 交错以及 12 个消费者竞争通过（1 个胜者、0 个错误）。它证明实际文件系统领取行为，不等于 iOS 系统分享面板、provider、拖入或文件选择器全部 UI 已验收。
- 14 语言的源码保持、资源注册、编译资源和 Foundation 行为检查通过。新增输入错误标题同时覆盖文档与链接，不把读取失败静默当作无输入。
- 真机、系统分享扩展完整 UI、任意第三方文件 provider、签名/商店和发布继续单列；Markdown 助手凭据/同意绑定仍是独立后续切片，本阶段不把 Access 测试账号当作模型服务身份。
- 独立复审候选 `a0364ea2` 发现共享查看器缺少活动补丁运输，以及下载 B 预检查失败尚未撤销异步预览 A 两项问题。补充活动增量补丁并实际按系列回放到相同查看器字节；预览所有者现在先撤销旧代次，再检查新文件，缺失文件也保有自己的错误。新增延迟 A/缺失 B 回归，修正后的最终质量门和复审重新执行，原失败记录保留。
