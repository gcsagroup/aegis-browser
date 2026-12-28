# 共享更新与旧动作回执：提交顺序

范围：仅把 context/pins 中旧物理 Actor 的 End 从提交前移至提交后的清理段，建立引用一次性消费所需的无外调提交点。暂不实现 quote、新页自动共享、读取版本变化或填表能力。

## 事实与待证实

前一元数据阶段已让所有共享提示静默整体写入，并在清理回调前发布目录版本。但 pins 仍可能在 permission_revision 上限/容量拒绝之前 End，且 End 会同步给待决动作回执、触发上下文变更。这些代码事实不能单独证明真实用户已遇到数据破坏。

先加真实 Native 用例：实际建立私有任务并观察成功，第二次 renderer observe 尚未回包时撤销共享；旧动作的退休回调同步读取目录，要求看到完整的新集合及新目录版本。先检查回调确实尚未发生，再发 pins，不用人为构造结果。准确红后才改。

## 候选

- 所有参数、身份、navigation ACK、revision/容量可拒绝检查先完成。原 SourceBound/navigation handoff、严格私有纯增例外、64 grants 淘汰判据、读取和输入权限不改。
- 原应 End 的 shared_ptr 只暂存于本次调用；局部选择不能 End、通知或创建新 owner。完成原 grant/metadata/目录版本提交，冻结本次需清理的旧 read IDs。
- 沿现 RetireLinkedActions 先匹配、标记全部旧 linked owner，再进入回调段。可给它一个默认空的 before_stopping OnceClosure，供本处执行暂存的旧主 runner End；其后只用已冻结 Stop 身份列表和 Owns 精确检查，无 this/context/grant 引用。这样主 End 回调若引入新 owner，不会再以旧 result_revision 广泛匹配新 owner。
- 所有外调之后只有局部值、weak owner、固定旧 read IDs 和纯通知 closures；不能再次写旧集合。回调内销毁 Broker 或更新为较新共享意图，都不得使旧外层覆写它。
- ConsumeNavigationGrant 的有效 handoff 成功路径不外调；它失败时会 Stop，实施前需保证原验证已经同步证明其前置，不能对隐藏 Stop 视而不见。

## 理论依据及限制

[Chromium callback 文档](https://chromium.googlesource.com/chromium/src/+/main/docs/callback.md) 说明 OnceCallback 的一次所有权以及 WeakPtr receiver 在销毁后的取消语义、同 sequence 要求。这里复用现有 UI sequence、弱句柄与局部回调，不创建通用事务框架；WeakPtr 不能替代提交顺序或防止“旧回调匹配新 owner”。

[Chrome activeTab](https://developer.chrome.com/docs/extensions/develop/concepts/activeTab) 可支持临时授权必须由实际页面身份与导航/关闭生命周期管理的原则，不能直接作为 Aegis 的共享权限实现。Aegis 的具体撤销和 Actor ACK 仍以本地 Native 正负资格证明。

## 完成条件

同一 pending-Actor 回调断言准确红绿；不成功的 pins 不应停止现有 Actor；重入较新意图与销毁安全；原导航 handoff/私有增长/SourceBound/借用页/撤销/linked 原生边界保持。按标准入口构建、做一次有意义的条件变异并恢复，再跑受影响生命周期组。分开报告原生与真实侧栏，不能把本阶段说成 quote 或自动共享已完成。

## 实施与实际资格（最终恢复回归前）

原生红 `223529191Z` 的唯一用例准确失败：真实 pending renderer observe 被 End 退休并回报 unknown，但同步目录仍含旧共享，版本 17==17。标准窄修 `223935840Z` 后同一用例实际 1/1 通过。没有用协议错误、空结果或 crash 充当红资格。

产品只把原 End 改为本次局部 stop_actions，完整原 grant/quiet metadata/catalog/read IDs 提交后，交给 RetireLinkedActions 的一次闭包。它先选定并标记全部旧 linked owner，才发主 End；之后仅使用局部 Stop 身份和 Owns。原 navigation 与私有增长停止判据、容量、读 revision、输入授权均未变。

三个保护场景复用真实动作 helper：原回调检查、较新共享重入、回调销毁 Broker。增加 wrong-document 的准确 stale-document 拒绝后 Owns/CanKeep 保持；这不是 MAX revision 或64个 grant 全部在用的覆盖。后两极端分支目前只有源码顺序核查，没有添加产品注入接口伪造资格。

首次反转可空 before_stopping guard 的实验使默认空调用者 Run(null) 崩溃，明确不合格，原始记录保存在 `pins-actor-publication-mutation-guard-unqualified-*`。随后只反转新的 deferred-stop 选择条件，标准 mutant `224927691Z` 的唯一用例准确 FAILURE：callback_seen=false，说明遗漏 End 被断言抓到；仅失败后的测试清理不能使断言通过。canonical 源码前后 SHA 均为 `B5A763FEC990DC9D5CA08D2B57E62E8281F61F733E345ED43B02732E31EC24AB`。

此刻源码已恢复，compiled mutant 仍须标准恢复；最终脚本将验证恢复回执/EXE SHA，并执行原82+本轮3+五项现成导航交接=90项、零重试。不提前将未结束的恢复或回归计通过。

## 标准恢复与最终原生结果

后续标准恢复回执 `225256837Z` 已 built；canonical broker SHA 为上述 B5A，实际测试程序 SHA 为 `3C843F4A18A9A5E36CA22D08CC37E663E5010CF88B6EE8D686CA6C9891B3179A`，与回执一致。实际 `pins-actor-publication-final-summary.json` 为 **90 个 SUCCESS，各一次，零重试**，原始日志退出0、165秒。源码恢复与程序恢复分别验证，错误 mutant 未用于真实侧栏任务。

90项包括原82项、三个待决动作回调场景，以及五个现成同文档/后台/重定向/同RID连续导航/CU导航填写交接。最大 revision 与64 grants全部在用仍不在本次实际资格内；这两分支的“不提前End”仅由源码顺序审查支持，不作泛化通过。

本阶段完成的是已接受共享事实先提交，随后退休旧 Actor、清理旧 linked/read，再发纯通知；测试没有放宽权限或用失败后 cleanup 代替正常产品 End。quote 一次性授权、自动共享、读取 proof、真实填表能力和最终固定最新版本三遍综合侧栏仍独立待办。
