# Attached Chromium 原文件交付诊断与方案比较

2026-11-26。本记录独立读取真实下载阶段证据、非 LLM 对照的原始 JSON 和当前安装源码；本轮只新增本文档，没有构建、运行浏览器／模型或修改产品。下载产品修复尚未实现。

**结论：当前 attached `save_link` 使用了不成立的 Playwright Download 合同。默认 attach 保留浏览器下载设置，浏览器能下载完成，但 Playwright 没有建立 Download；仅打开 Browser 事件后，Download.path 虽结清，却指向不存在的 UUID 临时路径。完整方案宜让 Native DownloadManager 提供本请求拥有的真实下载回执和受限文件读取，Host 继续使用官方 DSH 附件存储。现有 legacy 下载代码能复用部分机制，但不是新助手可直接调用的接口。**

## 证据与验证范围

真实自然请求：

- [paper-g41m1](../../../../.artifacts/settings-repair-20261126/paper-g41m1/cases.json)、[正式日志](../../../../.artifacts/settings-repair-20261126/paper-g41m1/journals.json)：turn 3 下载 arXiv 1706.03762，浏览器有完整 PDF，工具未返回。原测试超时后立即观察 UI，不能据此断言停止失效。
- [paper-g41md2 原始审计](../../../../.artifacts/settings-repair-20261126/paper-g41md2/root-download-audit.json)：`call_pox34sn6` 的 prepare 在 527ms 返回，官方 click 在 1177ms 返回；首个 collect pending 在 1690ms。约 12142ms 时 Page 下载完成、磁盘 PDF 可核对；之后 collect 仍 pending，没有 file-identified／CAS 开始。测试停止后约 685ms 得到正式 `user` aborted。详见[工具阶段显示记录](2026-11-26-tool-progress-and-download-wait.zh-CN.md)。该真实样本定位到事件／Download.path 收集，不能单独区分二者。

非 LLM 对照由 root 执行，本轮独立读取其 [report.json](../../../../.artifacts/settings-repair-20261126/download-attach-control-nz0D4L/report.json) 与 events、pathChecks、files 字段；不是照抄控制脚本摘要：

| 条件 | 原始事件与路径 | 文件事实 |
|---|---|---|
| launch | PW.Download 1816ms；path 1953ms fulfilled | `pw-artifacts/<guid>` 存在；MCP 输出也有原文件副本。 |
| attach-default | Page completed 1460ms；PW.Download=false；path not-started | 私有 `native-downloads/controlled-original.pdf` 存在。 |
| attach-events | 同一 PW 根连接先发 default+eventsEnabled；Browser completed 1440ms；PW path 1442ms fulfilled | PW 返回 `pw-artifacts/<guid>`，lstat 为 ENOENT；Browser.progress.filePath 指向真实 native-downloads 文件。 |

三组各只有一次 `/original.pdf` 请求；实际原文件均为 611 字节、`%PDF-`，SHA-256 均为 `fc93f6b00ae87ed6a576772f15d0ec93e07b0474e9deec6302124ffb4b2fac72`。每组都是新建私有 Profile／输出目录，没有实际用户 Profile；close 均 fulfilled，未报告 cleanupError。launch 的额外被动 Browser CDPSession 是另一个 handler，其没收到 Browser 事件不作为失败证据。

运行身份：Node v24.22.3；@playwright/mcp 0.0.80；playwright-core 1.63.0-alpha-2026-08-31；实际 core bundle SHA-256 为 `c784c9a59920a49312a42835533b13e649e0f0018514be2a0a774c922b67f26b`。安装包包含项目已有补丁，不能将它称为未经修改的 npm 原包。

[控制脚本](../../../../.artifacts/settings-repair-20261126/download-attach-control.mjs) 使用同版公开 `createConnection(config, contextGetter)`、官方 SDK InMemoryTransport、官方 browser_click；PW 事件和 path 在 VM 外观察。它排除了此次 Download 合同缺陷必须依赖模型或跨 VM 后台 Promise 的解释，但没有覆盖完整 Provider／Host／审批／CAS，更不是原文件交付的产品验收。附件响应是受控本地附件，不能直接代表所有 inline PDF、登录下载或重定向。

## 固定源码调用链

下列 PW 行号属于安装的 [coreBundle.js](../../node_modules/.pnpm/@playwright+mcp@0.0.80/node_modules/playwright-core/lib/coreBundle.js)。它通过 pnpm 链接到报告中的实际 core；以报告的 hash 绑定本次证据。

| 源码与行号 | 责任与输出 |
|---|---|
| [Provider lib/index.js](../../node_modules/@deepseek-ai/dsh-experimental-browser-use-playwright-mcp/lib/index.js)，23–49 | 官方 Provider 启动固定 MCP CLI；attach 只传 cdp endpoint，工具调用和会话生命周期交给 DSH MCP bridge。 |
| PW 73485–73494 | MCP createCDPBrowser 显式传 `noDefaults:true`。 |
| PW 43143–43156 | attach 默认 context 的 acceptDownloads 为 internal-browser-default；PW 的 downloadsPath 默认取 artifactsDir。 |
| PW 38598–38604 | internal-browser-default 跳过 Browser.setDownloadBehavior，因此也没有同时开启 Browser 下载事件。launch 默认 accept（51457–51460），会设置 allowAndName 和自身临时目录。 |
| PW 38360–38361、38508–38525 | CRBrowser 监听 Browser.downloadWillBegin/Progress；前者建立 Download，后者通知完成。不从 Page 下载事件建立同一对象。 |
| PW 52138–52150 | Download artifact 路径按 downloadsPath/(downloadFilename ?? guid) 构造。 |
| PW 38521–38525 | 完成事件只取 guid/state，未消费 Browser.progress.filePath。 |
| PW 58286–58290、58142–58149 | Download.path 等待 artifact 完成后返回既定路径；saveAs 也依赖这个 artifact，不能凭“path fulfilled”证明磁盘文件存在。 |
| PW 64731–64733、64802–64813 | MCP observer 后台 saveAs；click 没有等待这个 Promise 作为正式文件交付。 |
| PW 65675–65689、65765–65768 | 返回 content 只有 text/image；下载完成只写 Events 文本，没有结构化原文件 receipt。_meta.json 也只把 Events 做成字符串（65651–65653）。 |

本地实际 Chromium 源根由 Native build receipt 指向 `C:/src/aegis-win/src`。当前 `content/browser/devtools/protocol/browser_handler.cc`：89 默认关闭下载事件，797–798 关闭时直接返回；755–784 从 DownloadItem COMPLETE 产生真实可选 filePath。`page_handler.cc:1167–1189` 只需 Page.enable 即产生另一路 Page 下载事件。公开协议也明确 eventsEnabled 默认 false，完成 filePath 可缺失、文件不保证仍存在：[Browser.pdl](https://github.com/ChromeDevTools/devtools-protocol/blob/master/pdl/domains/Browser.pdl#L128-L181)。本轮未核该外部源码树的完整 dirty 状态；运行结果仍以实际二进制与 report 为准。

VM runner 在 PW 67527–67531 每次新建 Context，却直接传入同一 tab.page；67546–67547 只撤销异常监听，没有清理 Page 属性或取消所有后台 Promise。没有 afterEvaluate 设置，不能套用该模式特有的跨 Context Promise 停滞示例。现在不需要继续围绕 fresh VM 加补丁；如仍怀疑独立 VM 缺陷，应另设只改变该变量的实验。

## A：Native 下载事实与文件交付合同

可复用的是底层下载管理、归属和核验方式，不是旧 Agent 的整个任务运行时：

| 现有源码 | 可复用的事实／限制 |
|---|---|
| [aegis_browser_tools.cc](../../../browser/overlay/chrome/browser/aegis/agent/aegis_browser_tools.cc)，2320–2407 | 检查当前 tab／frame／origin 后，用 frame 创建参数并调用 DownloadManager.DownloadUrl；callback 对应实际 DownloadItem。 |
| 同文件 2391–2398 | 旧下载明确 omit credentials、拒绝跨源 redirect、要求浏览器安全检查；不能机械替代现有网页点击下载的认证、重定向语义。 |
| 同文件 2658–2697 | pending token 绑定 task；取消后迟到启动会取消该 item；成功后 GUID 进入 task-owned 集合。 |
| 同文件 2411–2453、2567–2639 | list/verify 只处理 task-owned GUID；完成、安全、文件存在、预期摘要一致分别表达，没有把所有完成都叫 verified。 |
| 同文件 943–985、885–939 | 从 Native 回执的 GUID 取得 GetTargetFilePath；拒绝危险／未完成，读后再核 item/path/state；本地 hash 校验使用 NO_FOLLOW 与前后文件信息。现有 Review 只回状态/hash，不交付文件字节。 |
| [aegis_agent_service.cc](../../../browser/overlay/chrome/browser/aegis/agent/aegis_agent_service.cc)，3911–3937 | 下载证据绑定旧 AgentTask，Review 要求旧任务 completed 且已有 receipt。新助手不能伪造一个旧任务来复用它。 |

[旧回归](../../../browser/overlay/chrome/browser/aegis/agent/aegis_agent_service_unittest.cc)：777–808 检查唯一当前观察链接、task/document、不完整 URL 歧义；2210–2215 拒绝无 Native receipt 的复查；2217 起检查 stop 只取消活跃 owned 下载。这里只读这些测试，没有运行。

新助手当前 [BrowserContextProvider](../../src/host/browser-context.ts):64–119、[NativeChannel](../../src/browser/native-channel.ts):10、78，以及 [broker 请求分派](../../../browser/overlay/chrome/browser/ui/webui/aegis_agent/assistant_browser_broker.cc):1530–2253 没有 download 能力／方法。**A 需要新增小型 Native 合同，现状并非直接接线即可。**

建议最小职责：

1. Native 接收当前 SID/RID、精确源文档和一次已批准下载意图，核对真实链接并拥有实际启动／GUID。不能按 URL 搜遍下载历史，也不能把旧用户文件登记成本任务下载。PW ref 与 Native Actor ref 不是同一身份，来源绑定必须明确设计。
2. Native 从自己的 DownloadItem 提供 started／complete／interrupted／cancelled、安全状态、原文件名、字节与有界文件读取能力。读取依据 Native 拥有的句柄／GUID，不接收模型、本页或客户端任意本地路径。
3. Host 读取该文件后调用既有 `ctx.attachments.saveFileStream`；只有 CAS 完整提交后，正式 tool/result 才输出 FileAttachmentRef。模型、UI 不获得用户本地路径。DSH 仍独占 turn/end，Native 只给下载事实。
4. stop／权限撤销／文档失效清理仅限本请求拥有的 pending start／GUID／读取；已经完成的用户下载不随附件交付取消而删除。不要再自动点击或重新 fetch 来掩盖先前下载。

现有 NativeChannel 已有 request/cancel 与逐请求有界传输，不需第二套 IPC：[runtime](../../../browser/overlay/chrome/browser/ui/webui/aegis_agent/assistant_runtime.cc):411–412 转到 broker；broker:2557–2567 处理已有请求取消。载体为 1 MiB JSON frame（NativeChannel TS:5、C++:36），因此新增文件交付应使用已有有界分片思路或 Native 受控暂存，不能一次塞入20MiB。具体句柄／分片方法、capability/version 和期限仍待设计，本文不预定新 IPC 名称。

官方 DSH 附件合同已经覆盖确切字节流与持久化：[AttachmentStore 类型](../../node_modules/@deepseek-ai/dsh-attachment/lib/types/index.d.ts):93–117。无需重做聊天附件、CAS 或会话文件下载 API。

## B：公开 CDPSession 观察器与官方点击

Playwright 的公开 `browser.newBrowserCDPSession()` 与 `CDPSession.send/on` 可承担一个固定下载观察器，沿现有官方 browser_click 执行动作；不必另开 WebSocket、实现输入引擎、重写重连或修改安装包。它可以从 Browser.completed.filePath 获得浏览器实际路径，摆脱错误的 Download.path 假定。

但它还不是本次已经成立的安全产品方案：

- **default+eventsEnabled 不是纯订阅。** Chromium browser_handler.cc:567–572 先调用 DoSetDownloadBehavior；610–619 安装整个 BrowserContext 的 DEFAULT override。`devtools_download_manager_delegate.cc:59–78` 直接修改共享 behavior/path，最新 override 生效，关闭时也不恢复更早的 override。因此不能将控制实验的开关直接称作对日常浏览器完全被动。
- Browser 事件覆盖 context，frameId/GUID 与当前 SID/RID/批准的 click 之间没有现成 callId。仅凭来源 frame、URL 或“第一个事件”不足以证明本请求拥有下载；普通并发下载、同页后台下载、用户操作、迟到事件均须拒绝误领，取消也不能伤及他人下载。
- filePath 是可选且文件可已被移走；危险／阻止状态、替换／链接、完整读取、同名文件、跨 tab／popup／frame、关闭与导航均须有边界。公开 CDP 的 completed 不等于浏览器安全状态和本任务授权已核验。
- 现有 MCP observer 的 saveAs 和 Events 文本不能当原文件 receipt；也不应将 APIRequestContext 二次 GET、打印 PDF 或另建 context 下载当作原点击的同一交付。

固定 DSH Provider 将浏览器对象留在 MCP 子进程，只通过 stdio 暴露工具。其 [SessionMcpOptions](../../node_modules/.pnpm/@deepseek-ai+dsh-experimental-bro_2y6nofrrmb3aixijun4stvei4y/node_modules/@deepseek-ai/dsh-experimental-browser-use-runtime/lib/types/mcp.d.ts):35–58 只有 command/args/env/timeout；实现 mcp.js:81–108 挂载 MCP client。没有公开的 BrowserContext／CDPSession／下载事件回调。

DSH MCP client 的公开 [createMcpToolDefinition](../../node_modules/@deepseek-ai/dsh-mcp-client/lib/types/tools.d.ts):73–101 接收单次 raw-result callback，生命周期和 transport 明确由调用者负责；不是访问现有 Provider 连接的后门。当前 bridge 的 index.js:193–200 只传工具参数、signal、timeout，连接初始化 648–697 自己持有 Client。MCP progress 通知也不携带本地浏览器下载权属或文件内容。

因此 B 可以在现有固定 Host-authored run_code 内使用官方 CDPSession 做下一阶段的窄可行性验证；若要把对象直接交给 Host，就需要另行拥有 Provider／launcher 生命周期，已经超出一个 save_link 小修。不能把控制脚本里的 ConnectOverCDPTransport 注入搬成产品第二个 CDP 载体。

另查公开上游快照 `4b399c39a6d1479cd84ca591b4d7c88e24d38a96`：[Playwright Provider](https://github.com/deepseek-ai/deepseek-harness/blob/4b399c39a6d1479cd84ca591b4d7c88e24d38a96/packages/experimental/browser-use-playwright-mcp/src/index.ts) 仍以 CLI/stdin 挂载；新增的 [McpClientHost](https://github.com/deepseek-ai/deepseek-harness/blob/4b399c39a6d1479cd84ca591b4d7c88e24d38a96/packages/mcp/mcp-client/src/host.ts) 提供 validate/mount/probe/authorization，并未暴露现有浏览器对象或 CDP 事件。该快照不是当前安装 rc.1，不能据此声称升级即可修复。

## C：诚实撤销 attached save_link，仅缓解

在 attached 模式缺少可靠交付能力时，不在模型目录中宣称可以产生原文件卡片；冻结目录后的既有调用仍应明确拒绝。保留 launch 已验证合同，能力按实际 backend/capability 判断，不按网站、论文或模型名称特殊处理。

这能避免批准后空等180秒和虚假能力承诺，但不能交付用户要求的文件，不能记作下载功能修复。页面链接、浏览器已下载提示与会话附件必须如实区分；也不能无提示导航原页或二次网络读取代替。

## 建议与下一阶段验收

| 选择 | 当前判断 | 新 Native 合同 |
|---|---|---|
| A：Native owned receipt＋有界原文件读取，Host存CAS | 完整修复的优先方向；复用既有下载机制，新增职责较清楚，Native/MCP动作都能沿同一文件事实交付。 | 需要；当前 legacy 任务接口不能直接充当新助手合同。 |
| B：public CDPSession 观察＋官方点击 | 候选可行性路线；代码表面较少，但尚缺权属与不改变共享下载策略的证明。 | 纯实验不必；若权属／安全事实需Native补齐，最终仍需要。 |
| C：撤销 attached 能力 | 小范围止损，可先做；不能关闭原文件交付问题。 | 不需要。 |

不要放宽全部 noDefaults、全局 allowAndName、接管用户下载目录、枚举本地文件找“最新PDF”或解析 Markdown 路径。当前最小可维护路线是：先选定 A 的明确输入／输出／所有权和 B 的未满足项，再决定实施；如先止损则用 C，单独记录未完成能力。

实施前仍缺：当前 source-link 到 Native 精确文档的绑定方式；保留凭据与跨站重定向的产品语义；危险／等待用户确认的下载处理；完成后只读交付与 stop 的关系；Native 句柄和读取是否在导航后继续有效。旧下载的凭据策略不能默认为新助手需求。

之后的 red-capable 回归应沿真实 attach：一个批准只启动一次下载；原 bytes/hash 与会话 FileAttachmentRef 一致；没有 Browser 事件和没有真实路径时及时明确失败；并发普通下载不被读取／取消；用户 stop、导航／关页／Profile关闭、权限撤销和迟到回执不能交付旧文件；超20MiB、危险／中断、文件删除／替换／链接均不伪报成功；成功后附件卡经现有授权 API 下载仍是同一 SHA。再分别验收本地 attachment/inline PDF、实际 arXiv、登录下载和跨站跳转，保留 launch 正例。通过控制脚本和编译均不替代这些产品验收。
