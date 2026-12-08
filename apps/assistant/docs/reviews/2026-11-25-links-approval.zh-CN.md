# 右键链接与授权：目标 2 工程收尾

依据[分阶段目标](../plans/2026-11-24-product-stability-goals.zh-CN.md)。用户已明确要求：无法进行的窗口验证保留未验收、跳过并继续，不等待其手测。本文不把跳过写为通过。

## 确认的问题与修复

### 原生右键链接无反应

实际 Chromium 源码中，新标签菜单经 RenderViewContextMenu::ExecuteCommand 调 source WebContents::OpenURL；新窗口经 OpenURLWithExtraHeaders 到同一委托。Base 使用 CreateBrowserInitiated，带 started_from_context_menu=true。侧栏原 OpenURLFromTab 无条件返回空，所以这些菜单与左键的产品桥接不是同一入口。

修复位于主仓库 overlay 的 assistant_side_panel_view.cc/.h：只接收该视图自己的 WebContents、同 Profile 的活浏览器、当前服务代次和当前已提交侧栏文档发起的原生菜单请求。只允许 HTTP(S) 且无用户名/密码、限定 URL 长度，以及新标签/新窗口/隐身窗口目标。重新使用 Chromium 的 CreateBrowserInitiated 构造干净导航，仅携带目标 URL、用户选定的新页面方式和用户手势，不转发侧栏的 referrer、initiator、sourceSiteInstance、POST、请求头或 opener。

原有 renderer 导航、popup 等入口未获得这一能力。对应 C++ 回归草稿核对新标签与新窗口、空 referrer、无 opener、原侧栏页面不变，以及普通当前页、renderer 发起、非菜单、javascript 和退休服务拒绝。

**源码已改，原生编译与菜单实际点击尚未验证。** 标准构建入口 assistant-dev.ps1 的 plan 拒绝共享 Chromium 树中 chrome/browser/devtools/protocol/devtools_protocol_browsertest.cc 的额外 34 行测试改动；主仓库无其 canonical 文件。未覆盖/还原该改动、未扩大白名单、未绕过标准入口直接编译。C++ 回归没有运行，当前浏览器二进制不包含本次右键修复，不能向用户宣称右键已可用。

### 点击批准或停止后，HTTP 回执可能无期限等待

源码检查发现 answerActionApproval、closeActionApprovals、endActionRequest 直接用界面生命期 signal 请求 HTTP；没有响应期限，answer/end 的 JSON 正文读取同样没有。Native 10 秒 RPC 截止只覆盖服务端已收到请求之后的内部操作，HTTP server.requestTimeout 只限制请求接收，不能保证客户端等响应结束。

先加入遵守 AbortSignal 的停滞 fetch 回归，旧代码在 6 秒后仍无结果，goal2-control-red.log 记录该失败。修复仅在 http-transport.ts 给上述三类短命令使用同一 approvalReceipt 包装：每条回执 12 秒，保留 Native 默认 10 秒及传输余量；合并已有界面和调用者取消，信号持续覆盖请求和正文读取。

人工批准 watch、人类考虑时间、DSH 执行和重试策略保持其原职责。旧请求继续携带捕获的 explicitView，不重新建立视图。超时不自动重试，不推断操作未发生，仅报告回执或停止结果尚未确认，并提示核对页面/按 Esc。

批准回执超时后，现有 UI 还会向原 RID 请求 End；若这一步也丢失回执，完整错误呈现可能经历两个 12 秒阶段。**每条回执有界不等于整个界面必在 12 秒内结束**，也不证明物理输入已经停止。

## 事实归属与边界

- DSH 持久 approval/decided 必须先于 Native grant/提交派发，模型声称批准不构成授权。
- 浏览器拥有 Profile、文档、任务 RID、一次性挑战和实际输入停止；Client 只显示当前卡片并递交明确答案。
- 拒绝/撤销、切换或替换文档、取消以及旧回执不能恢复原授权；未知副作用不自动重放。
- 当前没有证据要求重写权限系统。已有关键机制先验证，改动限于实际右键入口缺失和已复现的回执等待漏洞。

## 实际验证与审查

| 项目 | 结果及实际范围 |
|---|---|
| 标准助手构建 | scripts/build.mjs 成功退出 0；Node 24.22.1；goal2-control-build.log |
| 原有授权边界 4 文件 | 63/63，通过；goal2-approval-boundaries.log。包含正式决定先于 grant、拒绝、撤销、切页/关页、取消、迟答、旧 RID 及普通聊天恢复 |
| 新增控制回执及相关 HTTP/UI/Host 回归 | 29/29，通过；goal2-control-green.log。与前表有重叠，不相加为 92 个不同测试 |
| 停滞响应 | 三条命令在响应头前停滞，另有 answer/end 在正文期间停滞，5 个请求并发；约 12.03 秒均拒绝，view 只开一次、命令各发一次 |
| 原生增量构建 | 标准 plan 被上述外部脏改动挡住，未构建、未运行 C++ 用例 |
| 真实侧栏/菜单、真实物理网页授权 | 未验收；按用户明确指示保留跳过 |

以上日志位于仓库 .artifacts/exa-firecrawl-native-20261124/。63/29 项中的 Host、Client、HTTP、DSH 为实际产品/官方服务路径，但 Native 输入和模型为受控 fixture；不能称实际 Chromium 授权和窗口行为通过。

独立审查者读取实际 Chromium 菜单生成参数与委托链、主仓库右键差异、63 项日志及关键断言，未发现右键草稿确定缺陷；另外复核无期限回执问题、最小包装、旧 view 和取消边界、响应头与正文测试，未发现新增确定缺陷。原生源码未编译的风险如上保留。

方案依据：[MDN AbortSignal.timeout](https://developer.mozilla.org/en-US/docs/Web/API/AbortSignal/timeout_static)、[MDN AbortSignal](https://developer.mozilla.org/en-US/docs/Web/API/AbortSignal)、[Node HTTP requestTimeout](https://nodejs.org/docs/latest-v24.x/api/http.html#serverrequesttimeout)，并核对本机 NativeChannel 默认 10 秒。没有从论坛复制未验证的补丁；本次根因由本地源码和红绿回归确定。
