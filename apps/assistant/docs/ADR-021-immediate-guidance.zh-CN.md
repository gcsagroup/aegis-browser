# ADR-021：接纳后立即引导与在途操作收尾

日期：2026-11-28。状态：用户已明确选择本阶段优先立即引导；实现与最终产品验证进行中。

## 决策与职责

官方DSH rc.1的steer只让下一step接收输入，不能中断当前模型采样；CodeBuddy现有实现依赖本地维护的内核扩展。用户确认“只需要立即引导先”后，本产品采用两个精确锁版的pnpm发行补丁，而不是将官版下一步补充标成即时能力。

客户端只提交原官方`session/prompt(mode=steer, requestId)`，不调用整个turn的cancel，不自动重发旧问题，也不创建另一条输入队列。官方controller仍负责附件/模型准入、RID去重；官方Inbox持久接纳完成后，loop才能抢占该step。

```text
Client 普通发送 → 官方准入/RID → 官方Inbox接纳
                                  ↓
loop 当前step preparationSignal取消
   ├─ 模型采样/请求退避 → 保留真实可见前缀，正式interrupted结算
   ├─ 未派发准备/授权 → 取消，迟批准不能发旧操作
   └─ 已派发工具/Native请求 → 原caller lifetime，等待真实结果/必要收尾
                                  ↓
官方step结束 → 原next-step claim → 同turn构造包含新输入的请求
```

整个turn的Stop/dispose仍由原父signal控制，优先于引导。开放的tool-call不被补成正式调用；晚到采样块不能污染冻结前缀或新问题。已派发意味着进入工具/Native请求的接管责任边界，不等于已经发生物理输入；未知结果不能当作可安全重复。

`@deepseek-ai/dsh-agent-loop@0.2.2-rc.1`拥有每step准备控制；`@deepseek-ai/dsh-tools@0.2.2-rc.1`仅传播只读`preparationSignal`，取消尚未派发的准备与审批。原`exec.signal`、body/post/result生命周期及正式有序结算保留。没有fork controller/client/session/llm，也没有运行时字符串加载器。

产品浏览器层只通过独立可信`BrowserExecutionOptions`向已有最后preflight门传递准备信号。该参数不进入模型业务参数、Native帧、意图hash或持久回执。原授权卡能取消，迟到允许不能复活旧效果；已进入channel请求的任务不以准备取消抛弃ACK，也不通过撤销会话授权冒充取消。

## 维护与能力边界

- 两个补丁通过pnpm patchedDependencies和锁文件部署；保官方原始integrity、补丁SHA及补后文件身份。标准安装时应用，不手改installed包；旧证据snapshot的共享依赖不被替换。
- 确切版本或文件不匹配应明确拒绝构建/启动，不能让新UI配旧内核静默退回下一步；实际守卫接线及负控另记最终审查。
- 默认busy普通输入、图片/文件在成功准入后使用steer；普通空闲发送仍走queue。现有跨窗口linkedSources冻结范围合同只允许queue，本阶段不暗改该权限机制，该变体如实显示排队。
- 引导不是强杀任意JS或撤回已发送字节。request准备、工具和Native必须真实收敛；外部不合作或ACK永不返回不能由形式模型保证及时完成。未取得真实结果不能伪造完成。
- 官方以后提供等价合同，应先用相同回归证明可替代，再去除本地补丁；不叠加第二种抢占路径。

## 审查和验证边界

v3方案在实现前独立核对了实际rc.1/CodeBuddy代码。静态复核发现并修正了过宽catch吞工具异常、异步准备取消误成普通错误两项，保留旧候选和反例。

同一5项实际Host/Client回归，原锁依赖1过4红；独立标准pnpm安装的v2候选5/5通过。增强回归在同步abort观察中还核对了官方Inbox已接纳、父turn未取消、原前缀保存、迟块拒绝和相同RID重传不再抢占。这不是Native授权/物理动作或用户窗口验收。

独立GuidePreemption有限合同3正向通过、4故障变体分别命中整轮误取消、迟提案误派发、已派发误取消和晚块污染。公平性仅在adapter合作、准备结算和真实ACK最终返回的前提下成立，不证明源码等价或网络一定及时。

最终版本仍须核对实际补丁身份、Native旧授权/前置/在途三类边界、Client正文顺序、真实Ollama Gemma4与DS的立即引导/停止/继续/编辑组合以及图片接纳失败反控；未完成项不以5项绿或TLA代替。
