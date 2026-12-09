# 窗口会话初始化：消费者接入证据

本阶段只接通窗口初始化和显式新聊，不代表 ADR-030 全部完成。Native 所选 SID 是窗口事实；DSH 创建、核验和保存正式聊天；Service 原串行队列覆盖创建到 seed；HTTP 只传递冻结意图；侧栏按版本化 Native 状态选择聊天。普通切页只补空的来源 correlation，不另外创建正式聊天，不把 correlation 当共享或 CU 许可。

## 源码和文档依据

- 已安装的 DSH `0.2.2-rc.1` 官方 types、README、Client 和 Host 实现，详见 [命名创建调研](2026-12-07-dsh-named-session-seed-research.zh-CN.md)。`create({sessionId})` 的实际响应可不同于候选，不复制 blank/writer 判断；通用 UI `session/create` 仍只接受空请求。
- [Chrome sidePanel 官方文档](https://developer.chrome.com/docs/extensions/reference/api/sidePanel) 区分跨页持续侧栏和 tab-specific 面板。它支持“换页不必换聊天”的界面基础，不等于所有网页已被授权读取。
- [Chrome tabs 官方文档](https://developer.chrome.com/docs/extensions/reference/api/tabs) 区分窗口/标签身份与获取页面资料所需权限。Aegis 沿实际 Native 身份和 grant 校验，不从 URL 或显示名称推断权限。
- Muse 已核对的客户端材料只作体验和边界参照，不能用它推断未知的服务端实现。此次没有关键词路由、强制工具流程或新模型执行内核。

## 已确认并修复的反例

| 问题 | 根因与修正 | 实际证据 |
|---|---|---|
| 未知 seed 被重复调用 | 空 readback 不证明未提交；围栏保留未知结果，只接受未取消的明确 Native busy/refused 作为可再尝试资格 | initializer 16 项；包含带 busy/refused 形状的 caller cancellation 合格红绿与条件变异 |
| 新聊误共享后来页面 | 缺来源 key 时重新读 current catalog，取得了点击后的 C | `window-lifecycle-source-less-red.log` 实际得到 late-C，期望为空；固定缺 key 为 null 后通过 |
| 新聊旧回复回选 Y | 在版本门禁前直接 select(Y)，较新 watch Z 不能阻止它 | `window-lifecycle-late-ui-red.log`；统一由 applyBrowserState 处理 watch/command 后通过，随后输入框发送仍在 Z |
| 历史旧回复回选旧会话 | history confirm 后同样在版本门禁外直接选择 | `window-lifecycle-history-red.log` 条件变异捕获了短暂旧 SID；恢复源码和重新标准构建后通过 |
| 旧新聊接口绕过窗口规则 | 现代 NativeClient 仍可进入 per-tab Service.newConversation/rebind | `window-lifecycle-legacy-new-qualified-red.log` 原入口未拒绝；现代入口明确 unavailable，未 create/rebind/pins |
| 刷新撤销的资料复活 | 官方核验等待期间重写 pins 或把旧资料并入新增集合 | Service 只投影 Native membership，先删已撤销成员，不在被动刷新中补权限；9 项服务边界通过 |

取消错误形状、来源和历史变异都已恢复原始字节，保留恢复 SHA。变异产物不用于真实浏览器验收。

## 分层验证

- `window-lifecycle-native-source.log`：11 项真实帧传输测试，Native/正式 SID事实受控。覆盖双 Surface 一次创建、ordinary 新页零额外创建、原 grant 和物理 binding 保留、孤立来源不进入正式 scope、离开 waiter 不迟到 seed、source-less fresh、旧入口拒绝、必需 CID和33条分页混 SID拒绝。
- `window-lifecycle-app-qualified-final.log`：4 项 built UI、TCP、官方 Host/Client、受控 Native 和 FixtureModel。实际输入、点击新聊/历史、保留草稿、双 Surface、延迟回执和后续 Z 发送。不是 Chromium 或真实模型验证。
- `window-lifecycle-combination-final.log`：263/263，exit 0、零取消/跳过，包含模块、服务、帧边界及既有 Native/引用/编辑/来源组合。该批在最后的 history UI 窄修之前；history 修正另由上述最终4项验证，不把两批描述成同一时刻全量跑过。
- 标准 JS 构建 `window-lifecycle-build-final.log`：exit 0。曾有一次新增 fixture 类型声明错误导致构建失败；随后启动的未完成组合已停止并标为 `combination-incomplete-stale-build`，不计通过。没有放宽类型检查。
- 标准 Native receipt `assistant-dev-20261206T194717766Z`：built。`window-lifecycle-native-tests.log`：27/27、exit 0，含全目录只允许 SID/revision 变化、permission/binding/shared/metadata 不变，以及旧 revision 分页拒绝。int MAX 容量保护本阶段为源码审查，未灌满整数范围。
- 后续仅为真实菜单资格扩展固定 test driver 的 new/history 操作；控制器标准构建和真实侧栏结果另记，不能沿用上一测试 EXE 的 SHA。

## 真实侧栏限定补验：free-b-18

最终 test driver receipt 为 `assistant-dev-20261206T195826133Z`，built。九个产品产物与 Native27项通过的前一构建逐项相同（根代理另行比较写入 `window-lifecycle-controller-products.json`），新 test EXE 的 SHA 由真实运行脚本重新核验。

`free-b-18/report.json` 最终 `LOCAL_REFERENCE_AND_WINDOW_NEW_HISTORY_UI_VERIFIED`、进程 exit 0。使用真实挂载侧栏的输入/Enter/发送、新聊及历史按钮、Native 实际窗口和网页；无 Aegis CU/CDP、无模型工具注入。六个对话轮次中首轮为显式注入 HTTP401 的负例，后五轮真实 Flash，正式轮次配置均为 low。两次模型实际调用 read_page 读取仍共享的茶文章；在未共享 GitHub 当前页上继续旧聊天，手动撤销/恢复资料、关闭原文章后下一轮均继续完成。

实际新聊按钮建立新 SID，只共享当时的 GitHub 当前页，原物理来源 CID 保留。新聊天输入框/模型设置可写；本次没有在新 SID 发真实模型请求，不借此宣称已完成该项。再用真实历史按钮返回原 SID，原草稿恢复，已关闭的茶文章与新聊天的 GitHub 种子都没有进入原聊天资料。

保存42张 PNG，其中 **32张完整浏览器窗口截图**，每张都有 before/after 活页和窗口 bounds 的 Native 回执，32项均 captured；其余是页面观察图，不能混称整窗截图。已实际查看失败恢复、新聊以及历史恢复的整窗图。关键新聊/历史截图为 `browser-window-31.png`、`browser-window-32.png`。

运行前后记录的 runtime hashes 相同，清理错误0、凭据扫描命中0；自有测试进程已退出。终端有一次官方 Client 控制流取消警告，未投影为侧栏红字；没有据此改官方包。独立标题辅助调用为 Flash，源码选择模型最前的可用档位，和正式对话轮次 low 分别记录；不把未携 effort 的辅助网络记录说成显式 low。

上述为本阶段限定产品证据，不是最后三遍全面验收，自动测试数目也不相加冒充真实验收轮数。

## 明确未包含

新普通页按创建快照一次性自动共享、超过10页目录与每轮读取预算分离、A/B文字 quote、完整 Sidebar/Host 重启恢复，以及最终固定构建的三遍全面真实复测仍在总目标内。现代新聊 seed 不覆盖这些缺口；不以本阶段编译和自动测试通过宣布整个助手验收完成。
