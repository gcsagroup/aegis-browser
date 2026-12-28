# 右键引用早期撤销：窄修复方案

新会话 A/B 引用暂不实施；先修已在旧同 SID 链复现的旧缺陷。证据：`quote-before-read-denial.json`，真实 Node Client + 帧通道、受控 Native，无真实浏览器/Host/模型。

顺序是 Native 已捕获引用 → 用户取消来源共享 → Node 第一次读取该引用 → 自动共享重新加入来源。当前 sharingIntentVersion 在第一次 Node 读取才冻结，不能代表用户原手势之前的授权。

## 最小候选

- 复用 Native `AssistantSelectionIntents` 已有最多16条、两分钟寿命的用户手势，每条只增加 `sharing_denied`、`sharing_spent`。二者只限制自动共享，绝不使文本失效；不用新的 URL 列表、永久 ledger 或共享主库。
- 给现有 `context/pins` 增加窄、版本协商的写入来源 `sharingIntent`：`{kind:'manual'}`，或 `{kind:'quote',intentId,document}`。与 expectedRevision / observation / expectedNavigation 等已有用途互斥。未带意图的维护同步和只读 preflight 不产生用户拒绝副作用。
- 产品 UI 的普通 share 操作才传 manual；原用户取消的 unconfirmedPins/reconcilePins 重试也必须保留这个 manual 来源，不能降格为无意图维护同步。Native 在完整校验成功后，将本窗口该 SID 未纳入集合的源页上的旧引用标 denied，包括尚未第一次绑定的空 recipient 引用；普通 same/no-op 也要处理该否定。过期/关闭/跨窗口的意图仍由现有 Current/Prune 处理。
- quote 写入只允许在 Native 当前集合基础上新增其真实源页，不能凭 B 引用增 C、删除后来加入的 C、更换其他文档或借用别的会话。原 window/SID/document/source binding 逐项核对；不放宽原 pins、容量和撤销校验。
- 完整验证成功后、调用任何外部回调/Actor End/metadata通知之前，同步消费原 Native quote意图并提交共享事实。任何校验失败都不能消费；普通写入撤销也须先同步标记再发通知。不要在 callback 后重新查找旧指针。
- Node share 将原 Native quote ID/document 传给 pins；取消在首次 Node read 之前仍会被 Native 原意图拒绝。Node 现有 sharingIntentVersion 和迟到结果围栏保留，负责已读取后的人机时序。Native 不因 Host 重启而忘记 denied/spent；原有 ACK/过期仍可移除整条手势。
- 对明确已否定/已消费的同一真实 quote，用窄错误码区分“文本仍有效、共享意图已退休”；Service 不更新为已共享，不重新加页，并读取真实状态。错误身份/文档仍沿精确 scope/stale 拒绝。既有草稿引用不丢。
- 无版本能力的旧 Native 继续原同 SID 协议，不宣称新保证。未知版本拒绝新能力；新 Native 与 Node 都核对能力依赖和同 context一致性。

## 动手前后的资格

1. 原生先取得 Native捕获后但首次Node读取前取消、未绑定源、same/no-op取消的准确反例，捕获须来自真实 renderer 文本选择及 Native Capture，不能只手工造 quote。取消后重新捕获是新用户手势，必须仍可授权，不能将新引用一起封死。
2. 正例原引用自动共享成功一次；失败参数不能耗掉随后正确共享。成功后 Host重新建连接/同上下文重试不能重放；ACK可重复且文本不重复。
3. 否定仅挡补共享，仍能 Read原文并 ACK；普通只读 expectedRevision/preflight不得改变pending意图。
4. 对已加C的全表旧写、B proof增C、替换文档、跨窗/会话、导航/关闭保留负例。所有状态提交在回调前，通过真实observer重入验证，不靠测试假计数。
5. Node真帧、已有菜单引用/手动撤销/ACK丢失的挂载UI组合；最后真实侧栏+Flash low。分清原生、受控模型、真实模型证据，不把一层通过替代全链路。

上述尚为待审方案。共享增长/CU阶段的原生回归和真实补验独立进行，不与此混算。
