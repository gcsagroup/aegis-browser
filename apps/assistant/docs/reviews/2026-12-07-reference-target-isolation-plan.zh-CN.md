# 冻结资料逐目标验证：小阶段方案

状态：已独立准入并实现，正在分层验证，见[独立审查](2026-12-07-reference-target-isolation-review.zh-CN.md)。属于 ADR-030 目录与读取预算分离的前置修复；不扩目录、不新增工具、不改变 Native、CU、正文和并发上限。

## 已确认根因

`NativeBrowserClient.checkLinkedScope` 在 v3 中对整个 `binding.linkedReads` 逐项核对本地成员身份，并向 Native 请求整份 proof。实际只读 A 时，冻结集合中的无关 B 被撤销、导航或关闭，也会使 A 失败。`prepare` 和已接纳 RID 的重复绑定同样重验整集合。Native 已有每个目标的授权边与文档戳，不需要新增权限机制。

## 职责与数据

- 初次接纳仍通过原完整 Native scope 冻结最多10个来源的元信息、Native proof 和本地 `referenceIdentity`，并完成原 lease/view 验证。冻结失败仍拒绝本次接纳，不懒到首次读取才创建授权边基线。
- 对已接纳 v3 RID，重复绑定、准备元信息只验证这个原请求仍被相同 binding/活 lease/相同 Native view SID 和 stamp 拥有；原目录是提交时历史元信息，不代表当前仍可读。不会重新解析为当前成员、扩大范围或替换 proof。
- `prepared=false` 的初次接纳不能被并发准备或读取旁路：v3 availability 和元信息入口都要求原绑定已完成准备，空目录也不能跳过。元信息只核本地原 lease 与 Native view，不冒充新的 Native RID 租约证明；真正正文入场和出口仍由原 Native 校验准确请求。
- 每次读取 A 只核 A 在冻结集合内的对象身份、原 document、本地成员 identity；通过现有 Native `reference-scope` 获取 A 的 fresh proof，与原 baseline 中准确的 context/tab/document/url/edge 比较，再使用 fresh revision 走原 `reference-read`。读取完成后仍按同一目标与原 owner 验证。
- 新增 B 不能进入旧 RID。撤销再添加同一 A（包括本地目录没有观察到中间状态）、同 URL 新文档、换 view ABA、请求结束和迟到响应均不得交付。无关 B 的撤销不能使 A 获得额外权限，也不能阻断 A。
- v1/v2/source-bound 的严格集合语义不变；不全局替换上限，不新增累计10页正文限制，不让只读资料成为 CU 工作页。

## 可证伪验证

1. A/B 已冻结，分别关闭、撤销、撤销后重加或导航 B：实际读 A 成功；读旧 B 拒绝；原冻结 proof 不变；准备/重复绑定不扩大范围。
2. 延迟 A 的 Native 正文响应时撤销 B，A 可交付；撤销 A 时即使迟到 body 到达仍拒绝。并行原 proof 迟回不覆盖 baseline。
3. 本地和 Native 各自独立的 A 撤销再添加都拒绝；拒绝 B 后同 RID 还能读 A，下一 RID 仍能正常创建。
4. 关闭无关远窗不阻断本地 A；读该远窗旧来源拒绝。原 view/surface/owner 关闭必须阻断元信息准备和正文。
5. v2 仍在集合变化后失败关闭；现有绑定竞态、旧请求不扩集合、正式 Host 持久元信息等相关回归保留。
6. 标准 JS 构建与相关测试分别记录；真实 Aegis 侧栏通过 mounted 输入框使用 Ollama Flash low，多轮原页读取期间关闭无关共享页，保留整浏览器截图、正式事件与固定 Native/运行时身份。合成协议测试不能冒充真实验收。

此阶段完成后才继续目录分页和压力选值；完整目标中的恢复、跨窗、图标、灰字及最终三遍综合验收仍保留。
