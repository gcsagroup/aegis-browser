# 共享元数据先整体发布：限定前置阶段

本小步先取得真实 Native 反例，不直接实施引用消费，也不启用自动共享。

## 源码风险及资格

现 `context/pins` 在替换 grant 后逐标签 `SetShared`。SetShared 当场同步通知该标签的观察者，后续标签尚未更新。观察者可能看到半套共享目录；若回调内有更新的取消操作，外层返回后还可能把旧集合的后半部分写回。

新增两项真实 Broker/TabData 资格，当前只改测试并标准编译：一项在首次真实 TabData通知时查询两页元数据和 Native目录，要求都是新集合；另一项在该通知内向真实 Broker取消全部共享，要求外层不得再恢复后一个页。输入文档来自实际 renderer 和 Native catalog，不手工改 grant、不跳过断言。

## 最小候选（反例后才实施）

- 复用已有 `CommitSharedMetadata`，先静默提交本次所有受影响标签的共享位，再执行收集到的 weak notification closure。包括旧 grant 容量回收的 metadata；不增加第二个集合或发布层。
- 原 grant/revision、容量判定、文档/窗口核验、纯增长私有Actor例外及 SourceBound的 End 判据均保持。读取撤销仍在同次操作中处理。
- 在任何后续外部回调之前先收集需要撤销的 read IDs；FinishRead / linked retirement / metadata通知可能销毁 Broker，调用后用现有 weak owner核验，不继续访问旧 context/grant引用。已接受提交的回执只反映其实际版本，不把它回写为较新状态。
- 通知只发布当前事实，不再执行旧布尔写入，因此回调里的更新意图胜出。回调关闭窗口/Broker不允许 UAF。

## 明确保留

本步不是整个 pins 的全面原子化：现 Actor End在revision/capacity拒绝前的时序仍要单独核查；不把它描述成已完成 plan/commit/notify 全事务。引用 denied/spent 不能直接塞到 End之前；该写点还须在后续窄阶段明确资格。只读preflight/same scope不因此产生任何新的用户撤销或消费副作用。

## 验证

两项资格须准确红→同一断言绿；再实际变异一次整体提交顺序并恢复源/bits。加通知中关闭context的真实负例，保留相应版本/撤销与整个 Workspace/Conversation原回归。模型/真实侧栏验收和Native层严格区分，不重复把前轮真实开页算作本步真实共享通知资格。
