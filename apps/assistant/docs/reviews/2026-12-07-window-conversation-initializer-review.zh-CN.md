# 窗口初始化模块：接入前独立审查

结论：Service 单队列与可信内部 named-create 工厂边界合理，不需要全 Profile 的 pending-model 状态。现模块尚未接入 NativeClient/能力/HTTP/UI，不能计为产品初始化完成。接入前有两项具体 Required：未知 seed 结果不能由下一个普通 ensure 自动重放；Host 验证等待后不能把已失效 Native 选择作为成功结果返回。

本次只读实际 `window-conversation.ts`、Service wrappers、BrowserSessionFactory、server/main、HTTP create 参数限制以及十一项测试与日志，没有改产品或运行 Native。Service 前一步组合日志实际为 236/236；这不替代新模块的标准 build/Host/Native 接入资格。

## 合理的现有边界

- 创建状态属于一个 Window Service 的短期意图，只保存一次官方 create promise 和冻结 source，没有另存“当前选择 SID”。每个 initialize/fresh 经原 serialized tail；桥直接读 Native catalog，不递归调用另一个会入同队列的 refresh。
- await 的 Surface 取消只退出本 waiter，官方结果的迟到 completion 不会自行发 seed/prompt；下一 Surface 可复用同一 promise 和原 source。新显式 fresh 意图可以取代旧创建意图，旧 promise 也有 rejection observer。
- 当前 Native A 存在时核验 A，不以物理 B 替代；空 view 有可恢复 B 时 verify 后 select，不重授共享。缺失 B 保留错误，显式 fresh 才能另建。
- 创建候选仅经 BrowserSessionFactory 的内部可选参数进入 server/main:130-131，调用官方 create({sessionId})；实际返回 SID 为准。HTTP transport:249-250 仍要求 create 空参数，未对 UI 放开 cwd/preset/sessionId 等覆盖。
- 没有必要因一个窗口初始化阻挡另一窗口使用同一历史聊天。正式发送仍必须由官方 Host admission 及本窗口 Native ViewOwner/session/stamp 证明；本模块不接管 Host 轮次状态。

## Required 1：未知 seed ACK 后、空 view 下的下次 ensure 仍会重复 seed

`commit` catch 只读回 Native 后抛错，但 ensure 仅在 commit 成功后清理 this.creation。若首次 seed 抛 service-lost，而 state 仍为空/旧 stamp，创建结果保留；下次普通 ensure 再次走 `this.creation ??= ...`，取得同一 SID，再调用 surface.seed。注释“Never repeat seed”目前只约束一个 commit 调用内，没有覆盖跨调用重放。

这不要求新 Host 状态机，而是同一个初始化命令是否已尝试、交付是否未知的有限事实。需保留未知尝试的围栏或等价错误回执：下次普通 ensure 可以读 Native 事实，但不能据空值推断旧 seed 永未提交并自动再发；用户新的显式意图另行继续。对确定无副作用 refusal 是否允许后续再尝试可按 Native delivery 合同处理，不把所有异常一概当已提交。

合格红测：create 一次；seed 记录一次后抛未知交付错误，读回仍 null；首次 ensure 拒绝后再次普通 ensure，seed 次数必须仍为 1，不能回退选择或共享另一页。再证明显式新 intent 能继续。现十一例覆盖 ACK 后 Y 和 Z，未覆盖空 view；现代码将自动调用第二次 seed。

## Required 2：Host verify await 期间改选后，不返回旧 A/stamp

ensure 的已有选择分支为 state(A)→await verify(A)→return before；catalog 发现非空的分支也为 state(current)→await verify(current)→return current。两处都没有在验证等待后复核 Native 当前 view。

若等待时用户显式选择 Y，模块仍会把 A/旧 stamp 返回为成功。后续 Native ViewOwner 会拒绝旧 A，所以现有权限最终门仍在；但初始化接口不能向 UI/material 消费者确认已经过期的选择。应在 await 后复核同一 Native view，或明确返回 stale 交后续新 state 接续；不能为修复又 select 回 A。

合格红测：已有 A，gate verify(A)，Native 改选 Y，再释放；不得返回旧 A/旧 stamp，不发 create/select/seed，不阻止下一次正式读取 Y。另一个 catalog 非空分支同样检查。此改动只是验证现事实，没有全 Profile 阻塞或模型流程约束。

## 当前十一项资格的限度

`window-initializer-source-test.log` 实际 11/11，为受控适配器 source 测试。fixture 的 epoch-* 不是 Native UUID，它按接口测试意图逻辑，不承担 wire parser；没有真实官方 SID 创建、Native Surface 生命周期、HTTP 权限或侧栏。

已有用例明确区分 candidate 与 actual SID、冻结源在切页后不改投新页、waiter 离开后无迟到 seed、ACK 后 Y/Z、stale fresh 不 create、factory 错误不自动循环与显式意图恢复、错误工厂复用原 SID 拒绝。上述两个遗漏应补到同一小模块测试，而不是借其它调用层的最后拒绝冒充该接口成功结果正确。

修复后再做标准 JS build、Service wrapper 的并发双 Surface 资格和窄接入；不回头扩 Actor、重启存储或已收口 Native seed。

## 两项修复复审与相邻取消资格

已直接读取最终模块和新增测试、`window-initializer-review-races-red.log` 及 green 日志。原两项 Required 的修复成立：

- Creation 新增有限 seedFailure 事实，只有实际调用过 seed 才可能设置；下一普通 ensure 在无 Native 选择时直接返回旧失败，不重发未知命令。实际红测为 seed 次数 2!=1，修后同用例通过并继续证明显式 fresh 可恢复；Y/Z 的 Native 实际选择优先核验，不因旧 fence 回滚。
- 两处已有 Native 选择分支共同进入 existing：verify 后重新读取 SID 和 stamp，变化则 stale。实际红测为旧实现未拒绝过期 A，修后通过；下一次读取 Z 成功，不 create/select 回 A。
- 正常忙碌仅允许 NativeChannelError(busy, delivery=refused) 例外，错误只名 busy 仍被 fence。合并日志 `window-initializer-service-source-tests.log` 实际 24/24，包含初始化 15 项和 Service 9 项；单独 source-test.log 的 13 项是较早快照，不能错写成该文件已含 15。

仍有一条直接相邻的取消资格需在启用前补齐：commit 中的 signal.throwIfAborted 会将 caller signal.reason 原样抛出，外层 seed.catch 当前只检查 error 的 code/delivery；若 seed 已调用但交付未知，而 signal 以 NativeChannelError(busy,refused) 取消，当前会把取消误归为本次 Native 的明确写前拒绝，不保存 seedFailure，后续 ensure 可重发。应以实际本次调用事实分类，被取消的已尝试命令不能仅因 reason 形似 Native busy 被放行；最小防线包含 signal 未取消的条件，不增加 Host 状态机。

建议受控测试挂住已调用 seed，使用 busy/refused 形状的 caller reason 取消后返回空 view；第二普通 ensure 不得再次 seed；正常真实 busy/refused 仍允许 owner 结束后继续。此为同一 ACK/取消合同的窄负例，不要求审尚未完成的 NativeClient、HTTP/UI 接入。

## 取消负例闭合：模块内部 source 审查通过

已亲读 `window-initializer-cancel-red.log`：实跑 16 项，原 15 通过，新增第 16 项准确因第二次 ensure 未拒绝而失败。最终模块只将安全例外收紧为 `!signal.aborted && NativeChannelError(busy,refused)`；已尝试命令被取消时仍存 seedFailure，不能以 caller reason 的 code/delivery 冒充本次 Native 写前拒绝。

新增测试确实在实际调用 seed 后的 finally 取消，随后更换正常适配器、使用全新未取消 signal，再次普通 ensure，要求拒绝且 seed 总数仍为 1，不是只证明第一个调用失败。正常 busy/refused 与未知 busy 两个对照仍保留。最终 `window-initializer-service-source-tests.log` 实际 25/25（初始化 16 + Service 9）。

据此原两项 Required 及相邻取消资格均闭合，初始化模块内部 source 审查通过；没有新增 Required。消费者接入正在独立实施，本审查没有阅读未完成接入或把 source 结果升级为标准 build、正式 Host、Native、HTTP/UI 与真实侧栏验收。
