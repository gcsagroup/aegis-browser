# ADR-024：浏览器级动作、网页观察与结果确认

状态：当前下载／关页部分已实现，原生与真实模型验收中；其余浏览器级入口为范围决策，不能记为已交付。

用户于 2026-12-01 明确将操作范围扩到 Aegis 浏览器，包括顶部控件；不是只在网页 DOM 内点击。同时要求参考公开 Codex/CU 实现与成熟框架，不通过关键词、固定工具顺序或站点补丁强迫模型。

## 职责与事实

```mermaid
flowchart LR
  M[模型选择动作] --> H[DSH 工具执行与批准]
  H --> B[当前 Profile 和窗口的 Native 能力]
  B --> C[浏览器导航、标签和 DownloadManager]
  B --> P[网页 Actor 控件输入]
  C --> R[独立的真实效果回执]
  P --> R
  R --> M
  R --> U[侧栏简洁过程与最终回答]
```

模型决定是否使用搜索、页面控件、文件链接或浏览器命令。Host 接收模型工具调用，沿 DSH 批准、取消和正式事件处理；Native 校验窗口、Profile、会话、标签、文档及权限，调用浏览器现有实现，输出可核实事实。UI 展示事实，不从工具 Promise 成功、模型措辞或网络字节数推导业务完成。

浏览器原生命令优先覆盖地址导航、标签、历史、刷新和下载等固有功能；页面结构用于网页内容和控件。坐标视觉将作为单独能力接入，必须绑定真实窗口、截图与几何版本。当前主模型上传图片／框选截图识别已存在，不等于模型能自主截图点击浏览器顶栏；本地兜底视觉模型仍未安装接入。

## 本阶段决策

1. 下载是文件生命周期，不能冒充文档导航提交。精确本次导航 ID 的 `IsDownload` 只证明响应已交 DownloadManager，安全策略仍可拒绝。v3 回 `navigation.status=download`，不造 GUID 或 complete；原源文档、完整 URL、窗口、选择和租约仍有效时可保留浏览器命令能力。
2. 显式文件下载复用当前共享页 RFH 的 `CreateDownloadUrlParameters` 与 Profile DownloadManager。可选 HTTP(S) URL 双端校验；没有自定 header、路径、shell 或安装执行。准确 item/GUID 来自这次下载的真实回调。安全检查保持；它是显式浏览器下载，不宣称等同网页自动下载所有限制。
3. 不从“同窗口、相近时间、相同 URL”认领一个用户的下载。导航转下载没有精确 item 关联时不猜 GUID，不重下。若未来增加更深关联，必须另有真实请求归属。
4. 批量关闭可包含当前助手任务页。准备阶段冻结同会话、仍共享且不在关闭清单的保留页；批准后通过已有精确选择路径显示保留页，再重核全组，最后关闭原 source。没有保留页时明确拒绝，保留窗口，不凭空新建页。固定页、其他任务、撤销、文档换代等门保持。离开事件由 Chrome 正常关闭流程处理；注册了 beforeunload/pagehide/visibilitychange 不等于实际需要用户确认。同步销毁才回 closed，已交正常关闭但仍存活回 close-requested，不能据此宣称页面已关或确认框已弹。原 source 开始关闭前封住旧写租约，用户取消 Chrome 确认也不复活旧写授权。
5. 普通网页输入、物理浏览器窗口焦点、后继文档和业务目标分别确认。重观察按需要使用，不能每步硬塞截图，也不能用清除失败文案代替解决错误。无法确认的副作用不自动重放。
6. 当前共享标签元数据与准确 GUID 下载状态属于只读信息，不以旧源文档仍可修改为前提。沿既有请求 binding 的 SID/RID、surface/context/origin 寿命与 Native 选择 epoch 验证；正式 Stop/请求结束立即封住信息寿命，异步响应再次验权。标签集合来自现有 catalog，下载结果来自 DownloadManager 原 item 的会话和窗口归属，不另存浏览器副本、不猜“最新下载”。这些查询不恢复 CU 或正文读取权限。

## 浏览器范围与尚未覆盖项

地址 URL 导航、任务新页、前台展示、会话绑定、下载和任务标签关闭已有具体 Native 路径，分别验收。既有网页 Actor 的刷新和历史操作有其文档／同源边界，不能据此宣称浏览器顶栏任意跨站历史操作已经完整支持。打开下载管理界面、其它浏览器顶栏控件、自主视觉截图点击和可选本地视觉下载为待核／待实现；不得仅提供模糊鼠标入口后把全部浏览器功能算作完成。

## 权衡与验收

原生命令比模拟顶栏像素点击更稳定，也能给出准确对象身份，但每种能力要有实际浏览器事件与受控的作用域。视觉更通用，但需要截图几何、焦点、时效和确认机制，不能作为全部成功事实的捷径。保持现有 Host/Client/Native 分层，不新增全局任务状态库、浏览器副本或“最后一次下载”猜测表。

按原始用户话术在真实 Aegis／Ollama 运行；核文件字节、ZIP 内容、真实标签／共享／会话及正式日志。保留不同站点与变体失败。编译、受控协议测试、原生行为、真实模型与人工体验分别记录；本 ADR 不替代最终验收。

## 依据

- 本机固定 Chromium 的 NavigationHandle、NavigationController、DownloadManager、DownloadUrlParameters、浏览器命令及 TabStripModel 源码。
- `.artifacts/acceptance-feedback-20261201/navigation-download-attribution-plan-review.zh-CN.md` 与 `implementation-download-close-review.zh-CN.md` 的独立核对。
- 公开 Codex 源码调研另行固定 commit 记录；Windows CU 执行器的可见边界不能由开源仓库名称推断。
- 官方 [Codex 工具失败处理](https://github.com/openai/codex/blob/51957a2da59d330260046b92d5bed01b5a42d7b1/codex-rs/core/src/tools/parallel.rs#L176) 与 [取消迟回测试](https://github.com/openai/codex/blob/51957a2da59d330260046b92d5bed01b5a42d7b1/codex-rs/core/tests/suite/dynamic_tool_cancellation.rs#L175)：普通错误返回模型、结果沿原 call_id、迟回不进入后续模型输入；调查未运行其 Rust 测试。
- 官方 [Computer use 接入合同](https://developers.openai.com/api/docs/guides/tools-computer-use)：动作生成完成、执行回执和应用实际结果验证分开。复用 Aegis 既有 DSH 循环与有效新观察，不照搬另一执行器，也不强制每步额外截图。
