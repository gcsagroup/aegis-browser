# 新增资料与进行中读取：下一小阶段取证

以下保留修改前取证。后续 v3 窄阶段已实现并通过独立审查，见 [正式证据](2026-12-07-material-reference-v3-evidence.zh-CN.md)。普通新标签自动共享仍未实现，不能把这项前置通过写成自动共享完成。

## 当前确认

- 当前正式构建上重跑 `check-shared-addition-read.mjs`：同 RID 首先成功读 A，加入 B 后再次读未变化的 A 得到 `stale-document`；下一 RID 可以读 A 并看到 A/B。结果见 `shared-addition-read-diagnostic.json`。这是实际 Node Client/帧通道配合受控 Native，不能代替真实浏览器证明。
- Node 的 `checkLinkedScope`、`captureLinkedRead` 等位置比较整个 SID 的 `sourceRevision`。Native `HandleLinkedReadScope` 则将整个 grant 的 revision 写入每个目标证明，并与 expected 完全比较。新增其他成员可能使旧目标的证明失效。
- Native linked-read 的结果出口也比较 grant revision。不能只删一处 Node 判断便声称根治；也不能从源码存在判断直接断言它是上述实验的首个拒绝层。
- 之前真实 `free-b-22` 证明新增资料后私有 Actor 可以继续存在，不能因此宣称旧 RID 的读取证明也一直有效。

## 不变边界

RID 的原始目标集合不能随目录增长自动扩大。原来只选 A 的请求，加入 B 后仍不能借旧 RID 读取 B；下一轮独立准备才可选择新资料。撤销 A、A 文档改变、撤销后重加 A、跨窗口/Profile、会话切换和租约退休仍须拒绝旧证明。加入 B 不授予任何新 CU 操作。

## 下一步先做的区分实验

1. 用真实 Native 文档和原会话租约，记录 A 的 document、targetStamp、原 proof 及 grant revision；仅加入 B，再核对究竟哪些身份改变，旧 proof 在哪个出口被拒。
2. 同一原 RID 查询其原始 A 集合的**当前只读 proof**，核查是否可复用现有 `context/reference-scope` 与原 lease。该查询不建立新成员、文档授权或聊天，不允许重选来源。
3. 对照 A→A/B、撤销 A、A 撤销后重加、A 同 URL 新文档、会话切换、读取途中目录变化；分别检查旧 RID 的 A/B、新 RID 的 A/B、已排队/迟到读取结果。
4. 先明确 Native 协议的现有保证、per-document stamp 的更新入口和 Node 单请求并发，再决定需要改变哪层。不能把目录总版本直接当成某个目标已撤销，也不能把最新目录直接替换为原请求范围。

## 待审候选，未实施

考虑沿用原请求冻结的目标集合，在实际 Native lease 存活、原文档和目标 stamp 一致、该目标仍获授权时，重新核验该集合的只读 proof。目录中新增的成员不会被带入。仅目标身份与授权全保留的总版本变化才有资格继续；并发与迟到 proof 必须防止旧结果覆盖新核验。

现有 Native proof 查询、绑定和结果出口应先取证并复用；不预设新增协议、另一份权限库或自动重试执行动作。若当前协议不足，独立审查后再定最小改动，而不是先放宽 revision 检查。

此项与 A/B 引用分发、资料目录/每轮读取预算、冷恢复及最终三遍真实验收分别记录，原目标继续保持。

## 当前文档交叉检查

- [Kubernetes API 版本说明](https://kubernetes.io/docs/reference/using-api/api-concepts/#resource-versions) 明确区分单个对象最后修改的版本与列表构造时的版本。这里可借鉴的是先说清版本属于哪个对象；不能仅凭一个集合版本变化就认定某个成员撤销，也不能据此推定我们已有每个授权关系的版本。
- [DOM Standard：可取消 API](https://dom.spec.whatwg.org/#using-abortcontroller-and-abortsignal-objects-in-apis) 要求已取消的 signal 立即拒绝，错误沿取消原因传播。后续只读观察应是原有效父任务下的新操作，不能复活已取消的 promise 或忽略租约取消。

这些资料用于核对版本归属和取消边界，并不替代当前 Native 授权合同或实际矩阵。已确认现有 targetStamp 不记录共享撤销；仅换当前 proof、忽略总版本尚不能排除撤销后重加。另有冻结8个本地+2个远程目标后，本地新加1页使 live计数变11的预算变体，须按原 RID 的冻结集合验证，不顺手扩大共享上限。
