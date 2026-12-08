# 新增资料与读取连续性：v3 小阶段方案

状态：本方案的限定 Native 与 Node 消费者阶段已通过独立末签，正式证据见 [执行记录](2026-12-07-material-reference-v3-evidence.zh-CN.md)。下文保留方案及逐步执行时的记录，末尾“尚未”措辞属于当时状态。

先修 Native 授权关系身份与待决只读结果，再接 Node 消费者。暂不开自动共享、不改资料容量或 CU。

## 输入、输出与事实归属

Node 的 ConversationBinding 冻结 RID 原目标集合、原文档、原证明与 View lease；Native 的已有 Grant 持实际 SID 的共享集合。Native 为每个仍存在的 SID→tab 授权关系增加一个随机代际，存于已有 Grant 内，键严格等于 pins。它不是另外的授权主库，不持历史撤销列表，也不自动授权。

- 新增 B：原 A 关系代际不变；撤销 A 后重加、Grant 被淘汰再建、迁到新 SID：A 代际新建。
- 导航和跨窗仍由原文档及 TrackedTab stamp 拒绝；不为共享变化旋转全局 tab stamp，不影响别的 SID 或 CU。
- 原生 `conversation-reference` 的 targetStamp 组合文档 stamp 和授权关系代际。普通 read-linked、Source/CU 仍用原 tab stamp。
- scope 只读查询不创建代际，不修复缺失事实；缺失立即拒绝。

## 原生小阶段

统一覆盖 seed、branch、rebind、pins、detach/close 的 Grant 构造/删除；完整提交后才回调。相同集合/noop/manual 重放不轮换代际。所有新授权关系用新随机值，只有同 SID 原 pins 中仍存在的成员才保留旧代际。

广告 linkedViewReadVersion=3。原生没有下行能力 ACK，因此新 Native 的 reference 路径统一是 v3；不声称同一 Native 同时协商出旧 v1/v2 语义。新 Node 连接旧 Native 的 v1/v2 及原 read-linked 仍严格使用原合同；未来未知版本禁用。

reference-read 入场仍要求当前集合 revision 精确匹配。读取已入场后，纯增加其他页不取消原 A；取消/结果出口必须检查原 A 授权代际、文档和 View/RID lease。旧 expected 及旧 revision 仍拒绝。proof 与入场之间再变化可能明确拒收，可重新观察，但不盲重放动作，也不保证所有并发都无瞬时拒绝。

## Node 下一小阶段

仅精确 v3 的 ConversationBinding 使用目标粒度：每次从原冻结集合查询局部新 proof，与原基线逐项比较原点、目标 context/tab/doc/url/代际，不能写回 binding 或扩大目标。检查前后 binding/lease 均存活。预算按原冻结集合≤10，不按增长后的目录。Registry 只在此显式模式允许无关成员变化，用户本地撤销 A 即使 Native ACK 尚未到也必须立即阻止；旧路径与整组读取仍保持原严格取消。

## 验证与资格

原生旧三例证据保留在 material-read-scope-red-*：2 准确失败、1 通过，once/retry0。最初纯增例要求旧 expected 不失败，比用户合同更强，保留为首拒绝诊断，不作为最终修复必须实现的合同。

最终纯增例改为旧 expected/旧 revision 仍拒绝、fresh 原 A 同 RID 成功，这是修前应通过的合同基线，不能冒称产品修复绿。真正原生回归保持 pending 原断言，并在 ABA 中增加 fresh targetStamp 必须变化的断言，修前须准确失败。再补撤销、同文档重加、同 URL 新文档、结束 lease、无关 SID、noop 与迟到回调。Node 旧 RID A 能继续、新 B 不可读、下一 RID可用 A/B、原冻结10预算、撤销先于ACK及并发乱序须单独验证。

自动测试、原生测试、真实侧栏 Flash LOW 分层记录；独立审查通过后再接消费者。最终全目标的三遍综合验收仍未完成。

### 原生已进入实现验证（尚未接 Node）

具体方案经独立源码审查放行。Native新增 Grant 当前成员代际，所有构造和删除通过统一helper；只有同SID pins更新继承，scope无读取副作用，不改TrackedTab/CU stamp。cap精确升3；pending/finish只识别view_stamp非空的conversation-reference，read-linked和入场whole revision仍严守。

标准test-only 010239560Z/EXE1F7D9FC085647858150EC99670574562BD076B498643CFEEF78801BF8D1192D4 的新准确红：合同基线SUCCESS、pending明确not-shared FAILURE、ABA新代际断言同stamp FAILURE，各一次无retry。原先更强旧scope必须直接成功的失败单独保留，不冒称其修成绿。

Native产品实现进入标准010809463Z构建（23162未collect完成），源码最小diff material-v3-broker.diff；独立首审无Required，仍须实测。新增四例覆盖pending撤销后重加、撤无关页/noop、另一SID撤销、同URL新doc，现共7例，尚未运行。不要在构建时编辑Native。

Node尚未改。新发现SessionService.share先全SID cancelPreparation，消费者必须与Registry一起处理。候选把现有sharing Set成员附symbol身份（Map），显式v3冻结原成员symbol+Nativeedge，target-scoped capture仅取消所选成员变化；default旧capture仍全rev严守。手动撤销即刻本地取消，不等ACK。reconcile未知保守清空后恢复可使旧RID永久失去旧读取，这是宁可失效的边界，不能借保留symbol特殊化未知；文本/下一RID应恢复，后续补变体。
