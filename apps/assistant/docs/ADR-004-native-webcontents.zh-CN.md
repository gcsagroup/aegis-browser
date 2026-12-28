# ADR-004：浏览器持有独立 WebContents 承载助手

日期：2026-11-07。状态：采纳为当前开发接法；实际编译、窗口及聊天验收分别记录。替代 ADR-003 中的 WebUI／iframe 容器与父子握手，保留其 Host、Client、认证和构建边界。

## 为什么调整

真实诊断侧栏两次返回 `net_error=-385`、`http_status=0`，随后提交 opaque 错误文档。固定 Chromium 155 的 `net/base/net_error_list.h` 将 -385 定义为 `BLOCKED_BY_LOCAL_NETWORK_ACCESS_CHECKS`。因此原先 chrome-untrusted 父文档访问 loopback 子框架被 LNA 拦截；不是模型慢或 DSH 启动失败。原生刷新本身已成功，继续补刷新或消息重试不能解决这个问题。

日志与进程／构建身份见[实际子框架取证](reviews/2026-11-07-child-frame.zh-CN.md)。不关闭 LNA，不为整个 WebUI 来源追加本地网络例外。

## 谁负责什么

```mermaid
flowchart LR
  Entry[现有侧栏入口] --> View[原生 AssistantSidePanelView]
  View --> Runtime[Profile 拥有的 AssistantRuntime]
  Runtime --> Node[显式开发 Node 路径：官方 DSH Host]
  Runtime --> Ready[校验 PID／凭证摘要／端口]
  Ready --> Page[独立普通 WebContents：loopback 主文档]
  View --> Page
  Policy[仅绑定此 WebContents 的导航策略] --> Page
  Page --> Client[官方 Client 图＋轻量界面]
  Client --> HTTP[同源认证 HTTP／流]
  HTTP --> Node
```

| 模块 | 接收 | 做什么、输出什么 |
| --- | --- | --- |
| `AssistantRuntime` | 可信开发路径、普通 Profile、显式模型配置 | 管理 Node 进程、校验 ready 身份，返回本次 loopback 地址与服务代际检查；不拥有会话或模型循环 |
| `AssistantSidePanelView` | runtime 的启动结果 | 创建、展示和释放 WebContents；提供原生启动、错误、重试；页面关闭只释放视图，不停止 Profile Host |
| `assistant_page_policy` | 浏览器为新建内容附加的私有策略 | 在网络与无 URLLoader 的导航回调中限制本次根文档，拒绝跳转、外源／其他文档、子框架和非 GET 导航；不声称拦截同步 History API；普通标签不被附加此策略 |
| 页面与 HTTP | 首次 fragment 能力凭证、用户输入 | 立即清除 fragment；按原认证合同调用官方 Client／Host，呈现消息、停止、历史和草稿 |
| 官方 Host／Client | 原有正式请求与事件 | 原有执行、持久化、回执、同步、历史、停止与恢复职责不变 |

## 容器和权限

采用 Chromium `web_view_side_panel_view` 已有的普通网页侧栏方式：`views::WebView` 承载浏览器新建的普通 WebContents，loopback 应用是 primary main frame。不是 guest、不是 Glic PWC，也不声称拥有独占 renderer。

- 每个 Profile／服务代际使用非默认、内存 StoragePartition；不借用普通标签 Cookie／存储。重开同一服务可复用该内存分区，Host 的会话日志仍由 DSH 落盘。
- 根文档 sandbox 仅保留 scripts 与 same-origin；原生明确拒绝新窗口、下载、全屏和文件选择。HTTP 策略拒绝摄像头、麦克风、地理位置、剪贴板、屏幕捕获和支付等权限；CSP 拒绝子框架、worker、表单提交及其他站点嵌入。未开放网页操作／本机文件等模型工具。
- 附加策略只接受全新、未恢复历史的 WebContents。网络与无 URLLoader 的导航回调受限；renderer 同步 `pushState`／`replaceState` 不经过此 throttle，不获取新文档。它不是完整 URL 变化拦截保证；原生不接收网页指定的任意装载 URL。
- 服务退出或代际变化后拒绝新导航，视图每秒检查一次并回收失效页面。这是有界存活检查，不是每个 HTTP 请求对监听进程的身份认证；私有 HTTP 端点仍逐次检查能力与同源条件。
- 页面没有 WebUI Factory 或其他通用原生调用入口。未来原生读取桥仍须独立设计文档身份、共享授权和撤销，不能因为页面在侧栏里就默认可信。

## 非功能要求、失败与运行

原生状态面立即可见，不再等待 iframe 的 `load` 或 postMessage 才显示侧栏。Host 最长等待 50 秒，主文档导航最长等待 15 秒；超时、崩溃、错误文档或服务退出显示明确错误和重试，不退回旧 Agent。应用内部仍负责 Client 初始化的有界等待及真实错误。

输入草稿不因 Client 稍晚就绪被覆盖。独立页面的显示状态随侧栏挂入窗口、隐藏／重开同步；Profile 销毁先解除观察、delegate 和 WebContents，再释放 BrowserContext 引用。View 可以继续存活并显示资料已关闭，但不再访问已销毁的 Profile。

关闭视图与停止任务分离，重开从官方状态同步，不能重新提交上一条输入。诊断只写固定阶段、错误分类、限定脚本类别和行号；不记录 token、URL、正文或 console 原文。开发进程与日常浏览器 Profile 分开。生产 Node 随包、签名、升级和配置分发仍待交付。

## 比较过的替代方案

| 接法 | 取舍 |
| --- | --- |
| 保留 iframe，额外授予本地网络访问 | 来源例外不能表达本次端口／进程代际；会掩盖失败的容器前提，放弃 |
| 普通 WebContents 主文档 | 复用 Host、Client、HTTP、UI，新增窄导航与生命周期代码；当前采用，仍需实际浏览器验证 |
| 原生 WebUI＋窄 Mojo 资源／流传输 | 能减少本地监听面，但需实现 C++ 流、取消、背压与资源桥；保留备选，当前不并行维护第二套载体 |
| 直接套 Glic guest／PWC | 专用组件合同不同，PWC 要求 HTTPS；不冒用其组件身份 |

## 通过条件与回退

自动测试只证明应用边界；GN／C++ 链接只证明可编译。必须另外核对实际主文档提交、页面可见、中文输入、真实提问与回复、连续追问、停止、隐藏／重开不重发、错误和重试，以及普通页面／无痕不获得助手能力。主文档 HTTP 200 或 `native_document_loaded` 不等于官方 Client 已就绪。

独立审查覆盖首次空文档、导航旁路、Profile 销毁、进程代际、可见性、默认 delegate 权限和旧原型清理。仍不把源代码检查当作这些反向路径已在真实窗口执行。若独立页面也不能满足上述要求，按实际错误重新比较窄 Mojo 方案，不继续扩大权限例外。

旧原型在本机 Csrc 的六个文件按固定上一轮成功回执的 SHA256 校验、备份后逐项退役；项目构建入口本身不执行目录清理。canonical overlay 和 0343 补丁必须与新成功构建回执相符。
