# ADR-019：基础导航独立于网页控件操作

状态：11-27 原始 ResNet 日志及双模型重定向复测后完成第二次职责审查，按下文复用现有公开导航工具实施中。默认当前页、明确新页及未知点击后的有限展示均须验证；不是已交付能力。

## 用户需求与现状

用户应能在新标签页/空白页直接说“找这篇论文并打开”“把这个攻略显示给我”，也能要求下载真实论文原文件。新页面继续原对话。不能要求用户先找一个HTTP网页、共享并观察后才能打开另一站点。

当前正式日志已证明缺口：目标会话T1–T4的messagePage是tab-1、shared=true、readable=false，sources=[]，pageActions=false，模型没有任何browser工具；T5进入HTTP测试页后，目录立即出现开页/导航/激活，且实际创建任务页。开启共享并不能使空白页变成可读取的来源。

当前`browser_open_tab`/`browser_navigate`既在Host要求已观察共享来源和同源目标，又在Native要求有效HTTP HTML文档。不是替换一个模型或教它多调用一次就能完成。

## 决策

将“确定网址的浏览器导航”与“读取页面/操作DOM控件”分开。复用官方DSH轮次、工具、审批、取消与持久事件；复用Chromium导航、标签与下载管理器。浏览器级导航以真实Profile/window/tab及其会话绑定为锚点，不以可读取DOM存在为前提。已知网址直接打开目标，不先创建无意义空白页再导航。

```mermaid
flowchart LR
  U[用户需求] --> H[官方DSH模型与工具执行]
  H --> S[现有搜索服务\n找到候选网址]
  S --> N[浏览器导航接口\n打开目标并按需求显示]
  N --> T[真实标签与原会话绑定]
  T --> R[需要阅读时\n单独核共享/阅读范围]
  T --> C[需要网页交互时\n原CU观察/授权/控件链]
  T --> D[需要原文件时\n浏览器下载管理器与真实回执]
```

谁接收、做什么、输出什么：

| 组件 | 输入 | 职责及输出 |
| --- | --- | --- |
| 模型/官方DSH工具 | 用户需求、已有来源 | 决定目标；从ToolExecution取得SID/RID/callId/signal，不允许模型伪造这些身份。 |
| 搜索/抓取 | 关键词/网址 | 发现及读取资料；不能把抓取的Markdown当成下载的原论文。 |
| Host浏览器接入 | 正式工具调用、明确URL、用户展示意图 | 校验URL及任务范围，复用已冻结bindPrompt关系；不加第二个聊天库、任务队列或浏览器脚本执行器。 |
| Native导航 | 活跃Profile/window、来源tab绑定、有效请求与网址 | 操作实际标签；回创建/导航/显示事实，发生未知结果不自动再开一次。 |
| 共享/原CU | 对应文档与独立授权 | 原读取、观察、控件和提交边界保持；新页来源与会话绑定不自动授予正文或操作权限。 |
| 下载管理器 | 明确原文件地址/真实网页frame | 按浏览器安全策略发起、跟踪真实下载；实际完成与文件存在才算下载完成。 |

## 必须保留的边界

- 目标是有限长、无URL内嵌凭据的HTTP(S)地址；正常跨站不应被旧CU同源规则误拦。`javascript:`、`file:`、内部配置页等不能由模型借此任意打开。
- Native验证真实window/tab/Profile及来源CID，不按URL或标题找“同一个”标签。不通过手改页面、执行任意JS或旧AgentTask模型循环来绕过。
- `bindPrompt`本已支持空文档tab；复用该正式请求锚点，而不是制造一个共享HTML页。取消、切会话、关闭surface/源tab、较新用户选择都需在派发前再次验证。
- 新页Native creation仍为`assistant-task`、userInitiated=false、捕获创建时CID/RID；Host沿已修规则继承CID。旧非空绑定不强迁移。用户后来明确要求任务新页自动共享，沿已实现的安全收尾共享规则执行；不在尚活跃的旧CU中途扩大授权，也不因共享获得DOM操作许可。
- `context/open-link`仅供认证产品中的真实用户点击，其`user-link`来源会触发不同共享规则，不能直接给模型调用或伪造用户手势。
- “标签已创建”“导航已提交”“已显示到前台”“已读取正文”“文件已下载”是不同事实；阶段“已完成”也不能代替这些后置条件。
- 公开复用`browser_navigate`和`browser_activate_tab`，不再新增近义`browser_show_page`。原始ResNet任务seq27已经用完整arXiv网址调用navigate，被旧同源门提前拒绝，随后才退回Google.goto点击；保留原名称可直接修复这条路径。新Native能力下，navigate使用独立浏览器导航后端，默认current、明确target=new才另开前台页；source_id省略仍锚定发问页，不取执行时恰好active的页。旧Native继续旧CU合同，不静默降级不支持的模式。
- 既有`browser_open_tab`保留“已授权同源CU后台工作页”合同，不因为基础导航扩大created-document/后台填表/Actor所有权。新导航创建事实不塞进旧CU创建页Map，也不携带DOM ref或正文授权。
- 导航的范围来自受认证submit及bindPrompt冻结的本RID/window/tab；Native另发token，比较同一catalog快照的selection/source stamp，防止同SID A→B→A。普通CU结束不等于导航结束；用户Stop、显式撤权、真正claimed新输入、turn终态及owner失效才封闭导航范围。前台创建后核新tab实际active，不再要求原source仍active。beforeunload和浏览器安全策略保留。
- 原未知点击只在停止ACK、精确创建证明及原owner仍有效时，给模型一次仅含activate的机会，目标限原RID实际创建的页；不能重新navigate、另开或恢复CU。模型调用是明确展示选择，后台研究不会因存在新页便自动抢前台。该机会发生在finalizer.close前，已有预算/停止收尾没有豁免。
- 用户最新明确“帮我点开”的本意是在当前标签打开。基础导航默认应使用发问时的当前标签，明确要求新标签时才另开；旧“首批只交付前台新页”方案不再满足需求。后续实现前需单独审查当前页导航、草稿/历史与来源失效边界，不能以新页展示冒充当前页通过。已有共享HTTP同源范围先复用`browser_navigate`/链接点击纠正模型输入；这不解除空白/跨站缺口。下载另行验收。

## 下载单独闭环

优先复用固定Chromium的`DownloadManager`、`DownloadItem`终态/字节/真实文件和既有校验。不要复用旧Aegis AgentTask聊天/计划引擎，仅借鉴其下载底层。文件路径由浏览器管理，不允许模型任意指定系统路径，不自动运行下载文件。

无共享HTML不意味着能省略安全frame。Chromium文档明确无frame构造的检查较少。先核项目固定版本能否从真实来源frame安全发起，不能为了空白起点换成低检查路径。初次“开始下载”只记started；长下载不可被现有10秒Native RPC直接误判，也不能超时后盲目重下；可以用原生GUID与状态查询/事件管理，而不是第二个模型任务循环。

先开网页再保存原文件是可分阶段验证的正向路径。PDF在浏览器中展示、下载到本机、交付会话文件卡、任意本地文件访问分别验收，不以一个链接或模型文字替代。

## 验收矩阵

| 情景 | 必须观察的实际后置条件 |
| --- | --- |
| 纯新标签页→用户指定HTTP(S)网址 | 无前置共享HTML仍可开页；实际URL正确，侧栏CID不变。 |
| “点开/进入”与明确“新标签打开” | 前者保留原tab身份并导航，后者新建且继承CID；不能把新页前台当成原页导航。 |
| 空白页→搜索论文/攻略→跨站展示 | 有真实搜索来源；实际目标标签在前台；不能以任意新tab或答案中的链接代替。 |
| 新建目标页→后续普通对话 | 继续原SID，安全收尾共享后下一问取得真实正文并能正常答；手动撤回优先，不得继续发送新正文。 |
| 已共享页原CU任务 | 观察、后台工作页、填表、拒绝与撤权保持原合同，不被基础导航改坏。 |
| 停止/切会话/关闭页/断开 | 派发前不操作；派发后不承诺回滚；迟回不归新请求，不自动重复。 |
| 论文PDF下载 | 对应真实DownloadItem完成、文件存在、字节/hash及PDF签名；不是MD转PDF。 |
| 下载失败/取消/安全策略拦截 | 清楚结束或等待用户；无静默重下、误报完成或自动执行。 |
| 老Native不支持新接口 | 不广告虚假能力，明确不可用；不能退化到冒充真实点击。 |

## 证据与成熟依据

- 根`.artifacts/task-tab-binding-20261127/blank-navigation-review-b.zh-CN.md`：当前源码与同SID正式门控证据。
- 根`.artifacts/feedback-research-20261127/browser-navigation-download-design-a.zh-CN.md`：独立职责/安全/下载接口审查。
- 根`.artifacts/feedback-research-20261127/browser-show-page-design-review-a.zh-CN.md`：对窄展示入口与既有CU隔离的独立复审，已据此修订上一稿泛化三工具的提议。
- 根`.artifacts/acceptance-feedback-20261127/r26-browser-navigation-plan-review-a.zh-CN.md`及`r26-native-navigation-wire-c-v3.zh-CN.md`：原seq27拒绝及两模型unknown后前台失败的复核、公开名称复用、独立导航绑定和一次有限展示方案；替代前述show_page命名建议，未将其记为运行验收。
- [Chrome标签API](https://developer.chrome.com/docs/extensions/reference/api/tabs)：创建/更新标签是浏览器操作，独立于页面DOM。
- [Chrome下载API](https://developer.chrome.com/docs/extensions/reference/api/downloads)：发起、观察和完成是独立生命周期。
- [Playwright新建页面示例](https://playwright.dev/docs/api/class-browsercontext#browser-context-new-page)：新建页面可直接goto目标，不要求先观察一个来源HTML。
- [Chromium DownloadUrlParameters](https://raw.githubusercontent.com/chromium/chromium/main/components/download/public/common/download_url_parameters.h)：设计参考；实施须再核固定构建版本。

本ADR记录实施约束，不关闭该能力缺口。只有原current跨站任务、明确new及保留old-click未知分支的实际双模型前台验收成立，才可将对应部分标为交付；其他下载/PDF边界仍另验。
