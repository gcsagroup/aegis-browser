# 助手服务重启：保留活窗口的聊天与共享事实

状态：实施前审查。仅处理同一浏览器、同一 Profile、同一批仍存活窗口中 Host 重启；整个浏览器冷恢复另列，不在本补丁中实施。

## 已确认原因

`AssistantRuntime::Fail/Start` 均调用 `AssistantBrowserBroker::Reset()`。当前 Reset 逐标签清除已提交的 shared 集合，再删除 WindowContext（连同 selected SID 和手动撤销水位）。新 Host 因此只能从活动页旧 binding 猜恢复聊天，出现“选 A，活动页绑定 B，重启后跑到 B”的错误。Host 正式历史/按 SID 草稿没有因此丢失，丢失的是 Native 活窗口事实。

当前63项分层测试通过，只覆盖实际 Host 子进程、持久草稿、官方流恢复及受控 UI，不代签原生窗口恢复。旧 `MANUAL_RestartHistoryAndDraft` 只覆盖旧按页模式/固定模型；保留旧证据。

## 最小职责调整

1. 区分 Broker 的服务重启清理与 Profile/对象销毁清理。只有 Runtime Fail/Start 走服务重启模式，析构、Profile 销毁及现有默认 Reset 仍完整清理。
2. Native 窗口仍是事实拥有者。重启清理入口仅在函数局部暂存每个准确活 window weak pointer 的 selected SID；保留标签自身当前完整 shared 集合（包括已经为空的撤销结果）。不引入第二个聊天库、按 URL 恢复或 Profile 全局 last SID。**不跨 Host 保留 manual-sharing 水位**：新 Host 的 sharingIntentVersion 从0开始，迁旧水位会拒绝合法的新操作；旧 Context ID 和创建意图代际一同退休已负责拦截旧请求。
3. 旧 Context/Surface/读取 Grant/导航/Actor/截图许可照原清理路径退休，保留物理 runner 原停止 ACK 门。重建新 Context 身份后将上述纯选聊元数据一次移回原活窗口，旧 Context ID、文档证明、输入 ref、控制 epoch 和在途请求不得复活。旧 pending creation intent 含原 context 代际，不能移到新代际冒充新用户创建。
4. 提取当前 OpenSurface 内创建/观察真实窗口 Context 的小段为共用内部函数，不创建假 Surface 或 capability 来恢复。新 Context 必须先接收保存的选聊，再 SyncTabs，避免初始化期间把新创建页归错聊天。关闭/跨 Profile 的窗口不重建；manual-sharing 水位跟新代际从0开始，既有撤销结果以真实 shared 空/非空集合保留。
5. 新 Host 仍通过现有官方 verifySession 核实选中 SID，读取仍需新 pins/当前文档校验；服务重启不等于授权新的 CU 任务。既有 session/task 控制许可语义保持，任务许可过期，显式 session 许可沿原合同处理。

独审补充的实现围栏：只保留最终成员结果，原页当前运行的 workspace source association 必须用现成 session/token CAS 清除，避免保留 shared 时漏掉原 SetShared(false) 的清理副作用。新 Context 的 selected SID 在发布和 SyncTabs 前设置，SyncTabs/清理回调之后按新 id、实际 weak window/Profile 重找，不沿用裸指针。一次重启清理期间如发生更强的默认 Reset/Profile 关闭或新用户选聊，旧函数局部快照不得回填覆盖；采用清理代际检查而非恢复调度器。

## 红绿与收口门

- 在现有 Native 会话 fixture 加准确反例：活动页 binding B，窗口选 A；A 有两个成员、其中一个主动取消；服务重启清理后新 Surface 的 catalog 仍选 A、只保留未撤销成员。旧 context/surface/read revision 不可用，新证明读取可用。先对旧产品运行红，再实现。
- 同一 Browser 两个窗口分别 A/B，重启恢复各自选择，不越窗；关闭窗口不因恢复重新出现。重复 Fail/Start 两次不改变共享结果，旧创建水位不跨代复活。
- 新服务的第一条 version1 手动共享/撤销必须成功；原 Context 的迟到 version1/更高请求仍被拒绝，不以复用旧 Context 或提高水位绕过。
- 复跑既有 HostReset 真实输入停止/任务许可到期/显式会话许可/新 context 身份测试，不能牺牲停止 ACK 或读权限。
- 使用既有真实 Native 侧栏恢复入口补验 saved 草稿/正式历史/共享投影与下一条真实输入。固定模型只记集成；最终 Flash low 自然题与整窗、正式日志单列。
- 标准 `assistant-dev.ps1` 增量构建；产品变化后重新冻结版本。之前71—77原失败保留，不能将旧版本散点证据拼成全目标三遍验收。

先由独立审查者攻击生命周期、回调重入、代际/权限和撤销边界，再落回归和最小实现。没有额外下载、打包、主预览重启或用户 Profile 操作。
