# 新聊天当前页种子：Native 窄事务（实施前审查）

本小阶段只补 Native 原子提交基础，不启用普通标签页消费、不改变通用 session/create，不声称完成真实新聊天产品验收。

## 输入与事实归属

- 官方 DSH Host 创建/核验正式 SID；可信产品适配器只传实际返回 SID。Native 不生成聊天历史或判断 blank。
- 产品在创建 await 前冻结原 Surface、view stamp，以及 catalog 当前页的 sourceId/sourceStamp/expectedSelectionStamp；无当前页传 null。不传 URL 授权。
- 在现有 context/conversation-view 增加窄 operation=seed。仅此操作接受 currentSource；普通 state/select 的原合同不变。新操作暂不在 surface/open 宣告能力，待整条消费链完成后再启用。
- Native 校验可见且确认的同 Profile/窗口 Surface、原 view stamp、新 SID。新 SID 在本窗口已有 grant、physical binding、shared 元数据或等于当前 SID，则拒绝；丢 ACK 由 state 读回，不能重做 seed。读回若已是 Z，不能据此认定 Y 从未提交；保留未知结果，不重放 Y。

## 提交与失败

1. 协议错误、Surface/窗口越界、旧 view stamp：提交前拒绝。
2. 活 navigation owner（Source/View 均按 RequestOwnerCurrent）、现有 actions_.find(window_id) 的 runner 非 idle 或 BrowserMutationPending：提交前 busy；只 peek，不调用 PrepareActionRunner；不 End，不改变旧 SID/共享/epoch。idle 同时覆盖 request/task/busy/stopping，不能以切换聊天绕过正在执行/取消中的任务。Source 活请求即便 anchor 过期也不自动 end 偷放行；等待原请求正式结束。
3. source descriptor 语法合法但实际页已关闭、导航或切走（含 foreign/未知 sourceId）：可以选择新 SID，但不共享任何页；回执 seededTabId=null。绝不改为提交时的新当前页，也不给 foreign 页授权。Surface/context 本身越界仍硬拒绝。调用者据实显示，后续显式用户操作可重新添加。
4. 当前页仍完全匹配：新 SID 的 pins 只含该页；可读 HTML 文档沿 TabDocument 产生 proof；NTP/PDF/错误页仅保留 membership，不制造 HTML 读取权。
5. 不驱逐旧聊天资料来容纳新种子。现有 grants 64、实际匹配页的 shared 64 或 permission/catalog revision 溢出：提交前 unavailable；无关页满额不阻止 source soft-skip。容量拆分另阶段处理。
6. 先同步提交窗口 SID、所有同窗口 Surface epoch、Y grant、种子 metadata，再发出 Changed 与 metadata 通知。无源/失效源也保留空 grant Y，不能再 seed 同一个 Y 复活权限。保留旧聊天所有 grants/shared/binding、Actor 和工作页所有权。普通 select 仍不改变 grants。
7. 沿现有 CommitBranchMetadata 模式增加小 CommitSharedMetadata：同步变更 metadata，返回仅持有弱 WebContents 的通知 closure；原 SetShared 复用并立即通知。seed 延迟通知到完整提交后。Changed 本身会 CheckCurrent/End/capture，亦是回调边界；其后必须 weak/relookup，不能盲解引用旧 Context/Surface。

为什么不直接旧 rebind：旧 StartConversation 会移除旧共享且换物理 binding；当前需求要求旧聊天资料保留。为什么不先 pins 再 select：两次 RPC 会暴露部分提交，CAS 失败也可能已改权限。

## 源码与文档依据

- 当前 DSH 0.2.2-rc.1 命名创建、响应实际 SID 与 blank 条件已核对并做隔离 Host 6/6；见同目录 named-session-seed-research。
- broker.cc 的 HandleConversationView 已在通知前提交所有窗口 view epoch；context/pins/TabDocument 是现有权限/实际文档事实入口。AssistantTabData::SetShared 只通知 Changed，未旋转文档 stamp；无证据支持新增另一套共享存储。
- 2026-12-07 重新读取 [Chrome sidePanel](https://developer.chrome.com/docs/extensions/reference/api/sidePanel)：全局面板可跨标签保持；不规定聊天共享权限。[Muse 帮助](https://www.meta.com/help/superintelligence/2124746764949121/)只支持独立工作组/组内控制等可见边界，不据此推导所有标签自动授权。

## 验证资格

- 先构造 seed 操作的红测：A 已共享旧页，选 Y 后仅种子 B，A 不变、binding 不变；从 catalog proof 实际 reference-read 可读。
- 创建等待期间切页、关闭、同 URL 新文档：选 Y 但不给 C/新文档补权；旧 view/hide/另 Surface 已选 Z：整次拒绝。
- live ViewOwner busy；物理输入/取消中 busy；ended tombstone不误 busy。原任务仍可继续/结束。
- 无当前页、NTP、错误页，跨窗口/profile selector、已有 Y、重复 seed/丢 ACK 读回；保留旧 shared 元数据。
- 元数据订阅重入时看到 SID/grant/所有 Surface stamp 的一致提交；销毁不崩溃。
- 标准 Native 增量构建和本组回归；独立实际 diff 审查。模型/真实侧栏资格留给消费链接入后，不能把 Native 通过算为整体验收。
