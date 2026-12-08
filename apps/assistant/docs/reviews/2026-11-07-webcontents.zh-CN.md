# 独立 WebContents 侧栏：实现与对抗审查

日期：2026-11-07。分支 `codex/assistant-foundation`；基于诊断提交 `0199026` 继续。决策与职责见 [ADR-004](../ADR-004-native-webcontents.zh-CN.md)。

## 原故障与改动

用户打开诊断侧栏后，实际两次 `-385`、HTTP 0 确认旧 iframe 被 LNA 拦截。该问题发生在页面 HTTP 响应和聊天脚本运行前。保留证据，不把 HTTP 独立请求 200、iframe load 或先前模型测试当作容器已成功。

替换的是原生容器：原入口在助手开发模式下创建 `AssistantSidePanelView`，浏览器拥有全新 WebContents，以独立内存分区加载本次 loopback 主文档。新增精确导航策略、根 sandbox、原生状态／重试、50 秒 Host／15 秒导航超时、可见性同步及 Profile 销毁处理。保留官方 DSH 0.2.2-rc.1、模型适配、认证 HTTP、业务 UI 与会话事实归属。

移除 iframe 资源、父子握手、旧 Mojo Factory／PageHandler 和浏览器刷新 wrapper；在新模式禁用旧 Agent WebUI，不以旧执行服务兜底。HTTP 不允许 frame、worker 或外部嵌入，补上与新主文档对应的 Permissions-Policy。未新增模型工具、普通网页权限或本地网络例外。

## 独立审查及处置

| 关注点 | 发现与处置 |
| --- | --- |
| 全新 WebContents 的前提 | M155 实际带一个 initial blank entry；原错误的 entry count 0 条件已改为初始导航＋count 1＋初始且非恢复条目＋无 pending，避免每次启动被自己拒绝 |
| 导航覆盖 | 正常 URLLoader 和 commit-without-loader 两处接入；拒绝跳转、错误响应、外源／其他文档、子框架与非 GET。同步 History API 不受 throttle 覆盖，文档已明确，不夸大为所有 URL 变化均拦截 |
| 普通主文档默认能力 | 显式拒绝 popup／download／fullscreen／file chooser；保持根 sandbox，并使用非默认分区。检查过 FSA 桌面 picker 的非默认 HTTP 分区拒绝路径，但尚未在窗口攻击测试 |
| 侧栏缓存／可见性 | initially_hidden 内容须随挂入 Widget、层级加入、父可见性变化与文档提交同步；已补，防止 warm reopen 仍永久隐藏 |
| 生命周期 | Profile 即将销毁时先销毁内容、解除观察与 BrowserContext；视图可继续存活显示资料已关闭，不能再访问 Profile |
| 服务代际 | 进程 Handle 与实例身份的弱引用检查；每秒回收失效视图。明确只是有界检查，不声称每个 HTTP 请求都认证了端口进程 |
| 诊断 | 固定阶段／类别、限定脚本名与行号，有数量上限；不记录 URL、token、正文或 console 原文 |
| Csrc 原型退役 | 固定成功回执 SHA256、固定 source HEAD、六个固定路径，全部预检，逐叶备份／退役／复核，拒绝未知编辑与 reparse 路径。补齐 receipt、evidence、backup 父链检查后独立复查无阻断；构建入口不承担删除 |
| 文档事实 | 收紧同步 History 覆盖、View／Profile 生命周期和随包 Node 描述；当前仍是显式开发 Node 路径，生产随包待交付 |
| 首次窗口打开后的实际崩溃 | 原审查漏掉 `MarkAsSidePanel` 要求已有 primary FrameNode。实际 dump 精确指向 `SidePanelLoadingVoter::MarkAsSidePanel → AssistantSidePanelView::OnBootstrap`，fatal check 为 `page_node->GetPrimaryMainFrameNode()`。独立复核确认这是可选性能加票，普通网页侧栏不依赖它；删除调用与 include，不增加强制 renderer 或等待状态 |

原生实现由独立审查者逐段复读；应用、清理及构建入口由另一位审查者复读；主实现者按固定 M155 源码复核关键合同。结论只限源码与已运行的验证，不把“无新发现”当作产品验收。

## 实际验证

- 应用构建及自动回归 **39/39**；旧 iframe 两项测试退役，新增一项无能力凭证不能启动 Client 的用例。日志 `.artifacts/reviews/assistant-webcontents-tests-20261107.log`，SHA256 `CB03AA7E820D68D2B6F1AE31CEA546214BBDAC40C8F35D0E970831B0F48AE162`。
- 实际构建 DOM 页面 → 真实 HTTP → 官方 Host／Client → 公司模型：预期文字显示、一个 SDK 请求、11 个事件、正式 `completed`，worker 退出与临时数据清理通过。日志 `assistant-startup-diagnostics-2026-11-07/real-app-webcontents-unsandboxed.log`，SHA256 `2064C3EAA6ADC1CDF152C840278649A6779C6C296CC98555491EF4184B2F5721`。同脚本在受限环境中先失败且 SDK 请求为 0，未误记成功；放行授权测试进程后取得上述结果。此测试仍是 jsdom，不证明 Chromium CSP／sandbox 或真实侧栏交互。
- 本机 Csrc 六文件迁移通过，完整回执 `.artifacts/build/retire-iframe-20261107T044734588208Z/receipt.json`；备份同目录保留。
- 新容器 GN `--check`、C++／资源／链接 **31/31** 增量步骤通过：35,909 targets、5,048 files；回执 `.artifacts/build/assistant-dev-20261107T044742930Z/receipt.json`，SHA256 `21D84AE3919E0E8B626104C3480251DBF3E7848397F11619C1117E0960FBA516`，source `ffd9db13ba93b51821dc2a42d38c5681b7ea7b9b`、V8 `f4fc8939fbdcfcfb7fdc5bcb20414bcfce0881fb`。14 个输入与输出哈希绑定，`chrome.exe` 为 `61C4F30FEA713B75856D19AF51C503D275293FFCA986471E79F3C5CE1E6229FC`。
- 首次 0343 补丁按该回执导出并通过只读 apply 检查；PID 30928 的用户实际打开结果为**浏览器崩溃**，不是待验收或已可用。日志停在 bootstrap reply、导航之前。Crashpad 转储与当前本地 PDB 经 CDB 解析得到上表 CHECK，安全证明归档 `assistant-startup-diagnostics-2026-11-07/priority-crash-proof.json`，原始 dump 保留在隔离 Profile，未上传或对外输出内存。
- 崩溃修复只删除非必要优先级调用；独立审查确认不影响正常加载与安全合同。沿用前轮有效 GN 证明，**4/4** 原生增量编译／DLL 链接通过。最新回执 `.artifacts/build/assistant-dev-20261107T050018558Z/receipt.json`，SHA256 `C45C008D8BCC1FD852ACDA5BE3099F655F9488DE4AEA653B2CE74AFB8F7F506C`；最新 0343 SHA256 `391267F5BBF34B377BE32218CD7CE089E0E3E1649A2F420FCB71FEC4FB14FD97`，只读 apply 检查通过。`chrome.exe` 启动壳哈希仍与前次相同，实际代码所在 `chrome.dll` 已更新为 `D3BB704EDF084D77BE413E688995EBDDE76C49E1ABC1DF83FED30E72B9AE6B77`，不能只凭 EXE 哈希判定构建身份。PID 30252 身份见 `webcontents-priority-fix-preview.json`，实际复验结果见下一节；不能以构建成功覆盖窗口结果。

## 真实侧栏基础聊天：用户确认通过

2026-11-07，用户打开修复后的新侧栏，明确反馈“能聊天并收到回复”。核对同次进程 PID 30252、可执行路径、创建时间及实际 DLL 哈希，均与上述 4 步修复构建相符；产品提交 `0a6795d43c3c5d80c7494daaddf81767f8b9aded`，14 个 canonical 输入已在提交后再次核对成功回执。

新日志明确越过旧崩溃点：`ready_verified → bootstrap_reply → native_navigation_started → native_navigation_committed(http_status=200) → native_document_loaded`，没有本次错误阶段。归档 `.artifacts/reviews/assistant-startup-diagnostics-2026-11-07/startup-sidebar-chat-user-confirmed.log`，SHA256 `25877AB18D9D996DD8193171C4EEE7D36CAB3BF674A363BCD64AA6DB3F921F3C`；结构化证明 `sidebar-chat-user-confirmed.json` 分开记录原生观察与用户报告。没有读取聊天正文或额外调用模型。

本次可以记为“真实侧栏基础发送／收到回复，用户确认通过”。HTTP 200 与 document loaded 仅证明装载，聊天结果来自用户实际报告；不能混成 CU 视觉验收、逐事件模型请求验收或所有聊天行为已通过。

独立审查者已只读复核本次 9 行日志、归档哈希、结构化证明和四份状态文档；修正详细计划中残留的“仍在定位连接停滞”，其余证据范围一致。本次只更新记录，不修改产品代码、不重复构建或模型请求。

## 尚未通过的实际浏览器门槛

连续追问与多轮上下文、中文 IME／Enter 的具体行为、停止后继续、隐藏／重开不重发、失败／重试、普通页面与无痕不能越权、进程死亡与 Profile 销毁，仍须逐项验证。页面读取与共享也尚未接入。

CU 当前因无法可靠识别 Aegis 当前 URL 拒绝接管；没有改用其他自动化通道绕过。保留用户实际操作与反馈的证据等级，不因聊天已通就视为工具限制解除。
