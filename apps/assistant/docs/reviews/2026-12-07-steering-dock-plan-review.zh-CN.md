# 插话临时队列卡：改前独立审查

结论：可以按此窄方案取得准确红例后实施，没有必须新增Host状态、队列或DSH修改的阻塞。修正仅应影响dock呈现，不能影响真实Inbox、续做判断或提交回执。本次只读核代码与当前安装合同，未构建、跑测试/模型或操作窗口，不视为实现/真实验收通过。

## 已确认的责任与根因

- 当前固定DSH 0.2.2-rc.1的`lib/client.js:2292–2315`在beginSubmission时固定placement；运行中的steer为steering，queue为queued，空闲提交为transcript。`snapshot.d.ts:30–43,59–61`明确该字段是提交开始时的显示位置，不随Inbox接收改成dock。
- `client.js:2380–2405,2797–2905`中，Host回执或带同rpcId的真实Inbox插入使acceptPrompt发布acceptedSubmissions；快照只暴露accepted子集。steering在Inbox接收后仍保留，直到正式user/message及必要水位到达；queued在队列接收时退休。因此不能把pendingSubmissions存在解释成未接收，也不能凭它替Host领取消息。
- 产品`input-delivery.ts:43–68`仅排除transcript回执，实际next-step中的本地accepted steering仍创建PendingInput。旧采样清理屏障延长这个真实窗口，是合格的根因复现方向。
- app的session订阅会renderControls，后者向inputDelivery.update传running/paused；但现update仅更新已有view按钮，不重算行集。因此新规则必须重新render，否则同一个Inbox在停止、恢复或迟到acceptance后显示不更新。

## 实施必须守住的边界

1. 新过滤只接受同一binding快照里的精确非空requestId，且同时满足placement=steering、kind=next-step、running、!paused。下一轮queue、queued来源后来提升为next-step、外来/冷恢复无本地echo的next-step、其他SID或错误RPC都保留。原transcript去重合同不顺手改动。
2. 已有视图的retained（editing/inFlight/waiting，见pending-input.ts:74）必须优先保留。如果该真实Inbox项只是因新显示规则隐藏，不得让旧view落入not-seen分支的`set(undefined)`；那会伪造已claim并将编辑回执错写成“原消息已开始处理”。保留视图仍用真实item更新。只有完整Inbox确实无该项，才沿旧路径宣告不再存在；unknown seed仍不代表claim。
3. update重render可以复用当前render，无需定时器或新缓存；render不应调用changed导致renderControls递归。绑定切换、迟到回执继续按原owner守卫，不能为隐藏而修改续做检查`continuationInbox`。
4. Stop完成后running=false，接受但未claim的Inbox应重现，仍能编辑/移除/继续；继续不得生成第二条用户消息或重发原RPC。采样被中断不等于整个turn已停止，不能只按某次模型abort隐藏/显示。

## 红例与后续验证的必要性

新增interjection-app清理屏障确实经真实输入框、Host和Client；先核输入框已因接受清空、Host Inbox确实仍有该文本，再断言dock，避免已经claim后才观察的假通过。当前两个新例在同一早期断言处会先失败；Stop分支在修前尚未走到，不能据两个红数宣称Stop已测。

建议给这条插话本身接现成MutationObserver，记录整个接收/清理窗口是否出现可见dock行。当前新例只断言某一时刻hidden，能杀现有持续显示问题，单独不足以证明“从不闪”；既有pendingFrames断言只覆盖第一题。修后继续/Stop两支及组件中的运行切换、明确queue、外来next-step、retained编辑和迟回执即可，不需要扩原生构建。

另一个呈现取舍应如实记录：当前app.renderTranscript只从eventSource正式user/message生成聊天行，没有消费pendingSubmissions画本地聊天echo。因此仅隐藏dock时，接受后输入框清空到claim之间，这条插话可能短暂没有文字回显。这不是Inbox丢失，也不要求本阶段虚构正式user行；不要把本修复描述成“已立即显示在正文”。若需要立即回显，应另用官方accepted echo作明确非持久的呈现，而非新增提交状态。

此次不把当前`steering-dock/red.log`的单文件PASS当准确红资格；产品尚未修改，后续应核真正新增用例编译及断言失败位置，再审修复和正式证据。
