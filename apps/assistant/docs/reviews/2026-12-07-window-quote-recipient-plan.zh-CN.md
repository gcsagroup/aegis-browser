# 新会话后的文字引用：实施前方案

本阶段只处理真实右键引用的来源页与接收会话不一致，不改共享数量、自动共享、模型或正文排版。先由独立审查核对方案，再建立反例后实现。

## 已确认的调用链

- Native `AssistantSelectionIntents::Capture` 将标签页 physical binding 写入 intent.session；`Current`、Pending/Read/ACK 都继续用这个值。
- Native catalog 用当前标签的 binding 过滤 pending；selection RPC 也要求 binding 等于请求 sessionId。
- Node captureSelection、rememberQuoteGesture 和 UI deliverMenuQuotes 同样要求当前 source SID 等于编辑器 SID。
- 现代窗口新会话有意保留标签的旧 physical CID，窗口编辑器选择新 SID。这些校验因此拒绝真实用户在当前页面发往新聊天的引用。截图已有 viewSource 路径，文字引用尚未接通。
- HTTP 和官方 Host 要求引用 sessionId 等于正式接收会话，不能把原 Native B 引用返回后直接改成 A。

## 责任与候选边界

1. Native 用户实际右键调用时，分别冻结真实 source binding B、document/window，以及当前窗口实际选择的接收 SID A。复用 CaptureConversation 现有 Native 查询，不添加 JS 当前会话主库。物理 binding 和旧材料完全不变。
2. 原 Intent 的 Current 持续验证 source B、原 window/document/过期；Pending/Read/ACK 按冻结接收者 A。尚未初始化的空接收者只沿原 BindFirstSession 的首次绑定规则处理；未知窗口不借晚到的新 SID 扩权。
3. 增加窄、显式版本化 selection-view 能力。现代 menu selection/ACK 使用已有 Surface/viewStamp 加真实 document，必须匹配当前窗口 A、原 Native intent A 和原来源 document；不以 URL、UI metadata 或 B 的 journal 代替授权。旧 Native 没有能力时沿原同 SID 合同，不偷偷删除校验。
4. Node 复用 viewSource 区分已验证来源 B 与目标 A，在所有异步边界复核。Native 返回的 quote.sessionId=A 是捕获时真实接收者，而非返回后改写。来源 B 缺失正式日志仍维持拒绝；不借该修复放宽 orphan source。
5. UI 捕获已有 BrowserViewGesture，不以 liveBrowser.sessionId===editorId 挡住 A/B；延迟回复仍受 selectionLifetime、原 editor/当前 source/view 围栏。HTTP 仅接收严格 gesture 字段，既有正式 scoped 检查保留。
6. 引用触发的自动共享仍使用原一次性 quote intent + sharingIntentVersion，来源 B 校验与目标 A 分开。不让新路径绕过用户手动取消、过期、重复、容量或文档撤销。文本入草稿与共享确认分开，失败仍保留引用草稿；不将共享失败伪报为引用丢失。

## 应先取得的反例和验收

- Native：实际选中文本并捕获菜单意图，source B/window A；pending 面向 A，原 binding B 不变。用准确 Surface/stamp A 读取/ACK；错误 SID/stamp/窗口/document、导航、关闭、过期拒绝。不把人工构造 quote 当真实捕获。
- Node 真帧：同 A/B 与同 A/A，目的地变化、active-page ABA、晚结果、未知能力、错误 Native 返回 SID/identity；捕获不修改 source grant。
- Service：真 quote 共享到 A，而不是 B；用户取消胜出，重复 ACK 不重复引用/补共享。原权限负例保持精确错误，不放宽断言。
- 挂载 UI + 官方 Host/Client：实际菜单引用投递到新聊天草稿；切换聊天或来源后晚结果不入错误草稿；真实输入框下一条能发送，文本不重复，旧历史/材料不变。
- 最后真实 Aegis/Flash low 补验，整浏览器截图和官方日志。合成帧、原生测试、实际产品分别记载，不互相代替。

## 理论参考及其限制

[Chrome contextMenus](https://developer.chrome.com/docs/extensions/reference/api/contextMenus) 的实际点击数据区分 selectionText、pageUrl、frameId 和真实 tab；[tabs.sendMessage](https://developer.chrome.com/docs/extensions/reference/api/tabs#method-sendMessage) 提供特定 documentId 定位。可借鉴的是冻结真实用户调用的来源、按文档核验迟到消息；它们没有定义 Aegis 的聊天接收规则，该规则必须由上述 Native 窗口事实和本地正负用例证明。Muse 打包代码能提供客户端线索，不能冒充其不可见服务端的权限或停止实现。
