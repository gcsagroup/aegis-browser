# 普通新标签自动共享：实施前核查

此阶段先复现现有机制的影响，不立即启用自动共享。窗口初始化的限定验收已完成；本文件不把后续设想记为已实现。

## 已读到的事实

1. 创建时 `conversation_snapshot` 已独立于旧 opener/source SID，但没有一次性消费标记。不能在每次 refresh 根据 immutable creation 再次添加资料，否则手动取消、Host重连后会复活。跨窗拖动还须核对创建窗口，不能把原窗口意图当成目的窗口新的授权。
2. `context/pins` 既修改共享/文档 grant，也在同 session 的非 navigation-grant 更新时调用 `context.actions->End()`。`PhysicalActionsFor` 把同一 runner 赋给 context.actions；ViewOwner 的私有工作页也使用该物理 runner。不能假设 pins 只是资料显示的更新。
3. Native reference proof 带完整 grant.revision；JS Registry 对同聊天任何增减/文档变化递增 sourceRevision、取消准备中的读取；linked scope 与 capture 都检查此完整版本。直接自动加页可能使原来仍有效的 A 读取失败。
4. 当前目录和读取预算同用10页限制，Native/JS/HTTP/UI/Host边界各有校验。不得先把全仓常量改大，也不能删除撤销/文档/ABA 的版本检查来“保持任务”。

## 第一项资格

用真实 Native Broker 与真实私有工作页建立活 ViewOwner/Actor，先验证观察成功、拥有者准确。再通过现有 pins 只新增一个普通资料页，保留旧全部文档身份。检查原 Actor 是否仍可观察，并证明新增共享页不能成为该工作任务的操作目标。

若确认是权限更新的附带终止，最小候选仅区分“纯新增资料”与“旧授权撤销/替换”，并保持 SourceBound 路由原校验及工作页独立 owner。候选须经独立审查及正负 Native 资格后才能改。读 proof/目录预算另列，不能用 CU 保持证明整个自动共享已安全。

## 后续仍须先决定

- 自动共享的一次性 Native消费、失败/取消/Host重启和用户取消的优先级。
- 创建时窗口与 SID 的真实出处，KnownEmpty/Unknown、拖动、复制、丢弃、历史恢复、脚本弹页及地址栏/右键新页入口。
- 新增资料不扩大已冻结请求；撤销或同 URL 新文档不能凭旧证明继续读取。需要源码和反例证明，再选最小实现，不预设新权限账本或修改 revision 语义。
- 数量保护和正文预算分离、当前页超过目录/读取上限、压力与真实侧栏变体，仍依 ADR-030 的验收条件。

## 已执行的读取诊断

`check-shared-addition-read.mjs` 用已构建 NativeClient、真实帧传输与受控 Native事实执行，无 Chromium/Host/模型/凭据。先在旧请求实际读出 A；通过现有 share/pins 加入另一页，A 的文档身份未变，旧请求读 A 得到 `stale-document`。结束旧 RID 后，新 RID 可读 A，且看到 A 与新增页两份资料。结果见 `shared-addition-read-diagnostic.json`。它证实读取版本的整体失效，不证明真实模型因此结束或整个聊天损坏。

独立审查确认 `context.actions` 与工作任务的 physical runner 同指针。下一项 Native 资格先断言旧 owner 仍存在，再观察，避免“重新 observe 自动创建另一个任务”掩盖原任务被终止。候选只保护仍活的严格私有 OwnedWorkspacePage；借来的用户页、SourceBound、旧授权移除/替换仍保留原规则。本项通过也不能替代读取/自动共享的完整资格。

首个原生运行确实在只增资料后返回 `control-changed`，但旧 `Owns` 当时仍为 true：End 的实际清理异步完成，不能以暂存 SID/RID 说明任务仍活。加强资格为变动前后同时检查 `CanKeepObservedTab`（含停止/忙碌及真实 Actor 状态），再检查后续观察。新测试最初一处额外页错误码期望与现合同不符，已按 HandleWorkspace 的未拥有目标拒绝改为精确 `stale-document`，不接受任意错误；最早编译失败和零匹配旧 EXE 运行均保留为未合格记录，不算反例或通过。

拟用的纯新增判定逐个检查旧 pin：仍在新集合中，而且原有文档的“存在/不存在”也不变，存在时 Native身份相同；新集合必须严格更大。这样不能把旧页导航后授权消失、新文档补入混称新增。只有同 SID/RID、同 physical runner、当前 ViewOwner、严格 OwnedWorkspacePage 私有目标可保留；不改 grant revision、不替代新的 CU 授权，也不沿该例外保护 borrowed/SourceBound。

[Chrome activeTab 文档](https://developer.chrome.com/docs/extensions/develop/concepts/activeTab) 可作为按实际目标管理临时访问、导航/关闭撤销的参考；Aegis 的读取授权与 CU owner 不照搬扩展权限，仍须按自身实际合同证明连续授权和撤销。不能借“目标没变”删除 ABA 或取消后的校验。

## 私有工作页纯增长的限定验证

- 四个真实 Native 正负用例已通过：私有任务纯增资料持续、SourceBound 增量仍停、旧资料文档更新不走增长例外、借用用户页仍停。删除资料也要求停止，新资料页仍不能成为该私有任务的输入目标。
- 真实反转 Owned 条件的构建 `203947546Z` 使私有正例与借用反例分别准确失败；源码字节已恢复，之后标准恢复构建 `204810793Z`、最后仅测试生命周期修补构建 `205718091Z` 均 built。九个产品产物 SHA 在两次恢复后的构建间全部相同。
- 大回归首轮实际 77成功/1测试崩溃，保留原日志。崩溃是旧分组用例未结束活 View就切其他聊天，收到 busy 后解引用空 stamp；该例不调用 pins。保留 busy+原State不变断言，再验证真实 End ACK 后分组隔离，未改产品门禁。最终 Workspace（含三种派生fixture）+Conversation+linked指定例实际 **78/78**，139秒，零重试；summary/log 为 `sharing-addition-final-*`。
- 真实侧栏 `free-b-19` 三轮 Flash low 已完成，用户自然要求覆盖 GitHub文件、ESLint官网、普洱茶历史；网页均实际打开、会话连续、前端无遗留失败。该轮没有取得“已实际输入的私有Actor中加入资料”资格，三项仍标 notCovered，不能把正常完成混称 Actor增长已验。整窗截图与官方日志保留；下一轮资格拟直接要求真实活Actor，而不额外要求其已输入一次。

上述不会启用普通新标签自动共享。旧请求读取 proof 的整版本失效、一次性创建消费、A/B文字引用和最终三遍综合验收仍待完成。
