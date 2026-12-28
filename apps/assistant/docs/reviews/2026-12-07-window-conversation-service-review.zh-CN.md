# 窗口会话 Service 内部小步：独立实现审查

结论：现代模式关闭默认值、空绑定 correlation 与正式创建分离、失效 B 不进入 Registry 的方向符合已审合同。当前只是一项尚未接入 NativeClient/能力发布的 Service 内部实现；六项 source 测试不能计作 Native、Host、UI 或初始化事务验收。共享 hydration 的并发撤销与部分减少失败需要下列合格资格，未闭合前不放行启用。

本次直接阅读 `session-service.ts` 新增 ensureSource/hydrateMaterials/refresh 分支、实际 Registry、Native pins 实现及测试和 qualified-red/first-green 日志。没有修改产品、运行测试或构建。主仓库 diff 同时带有本轮更早改动，本审查没有把旧 branch/navigation/reference 代码算成本次新增。

## 已确认的窄改动

- 第五构造参数 conversationLifecycle 默认 false，当前 NativeClient 构造没有传 true；未启用产品消费路径。
- 现代 refresh 先核验被动 Native 正式 SID；ensureSource 不调用 create/pins，空活页使用已经核验的正式 A，非空 B 保持，task provenance 只作已有来源 correlation。原 context/bind 空值 CAS 是唯一补绑定入口。
- 现代空 view 无 binding 的页保持未绑定，等待独立初始化；不因切页或脚本创建正式 SID。
- B 查询失败时不 attach 未验证 B，也不造替代聊天；正式 A 仍经过独立验证。最终 state 的物理 SID/keys 为空，不会仅凭缺失 B 给 HTTP 正式范围加 B。此处仍未接真实 state/watch/Host A 后续发送，不能提前称整个 UI 已恢复。
- 种子 Y 的共享同步在 ensureSource 的 old-return 外执行，解决了已有物理 B 时完全漏掉 Y 的直接原因。unconfirmedPins 在 hydration 之前阻止撤销未知 ACK 被 hint 覆盖，正式 A 与物理 B 的 pending denial 分别 reconcile。

## 六项测试的证据范围

已读 `window-conversation-service-qualified-red.log`，Y 用例旧实现准确因 sharedTabs=[] 而非“应为零次幂等 bind”的错误假设失败。`window-conversation-service-first-green.log` 为六项 source 测试通过；最初非资格 red 不替代 qualified-red，且这些日志均不证明后续追加用例执行。

fixture 是内存 Native metadata/bridge 和受控官方 SID lookup：能够证明 create/pins/bind 次数、Registry 和 projection 结果，但没有真实 Native wire、官方 Host 会话、权限入口、截图字节或侧栏。缺失 B 用例只证明 Service 不 attach B，不单独证明 HTTP view.sessions 与真实 A 的下一轮发送；这些属于后续接入资格。

## Required 1：旧 catalog hint 不能在验证 await 之后恢复真实撤销

即使改为完整 groups（包含旧 SID 的空集合）并禁止 union 本地旧分享，当前 hydration 仍可能读取 A/B hint → 等待 verify(A) → Native 已撤销 A/B 并升 catalog revision → verify 返回 → 无条件 pins(A,[B])。最后的 latest catalog 稳定检查发生在 pins 之后，观察到的可能已经是本次重新写回的 A；它不能撤销已造成的补权。

Native `context/pins` 的 expectedRevision（broker:5133-5138、5220-5225）只允许完整原 grant 相同的前置验证，并不是可变 membership 的 CAS；expectedNavigation 只验来源物理 binding/stamp，不证明共享意图仍有效。因此不能把它们直接当过期 hydration 的解决办法。

需要先有真实受控 gate 资格：catalog 先提供 A/B，暂停 verify(A)，外部 Native 撤销并升版，释放 await；断言没有重新写入 A/B、Registry/可见资料不复活且下一轮可继续。优先评估现代 hydration 是否仅做经验证的 Native metadata→Registry 投影，实际读权交既有 Native scope/read 验证；seed 本来已经创建 Native grant。不应让普通 refresh 凭旧 metadata 再次等价于用户授权。若未来冷 Native Context 恢复确需重建 grant，须另有当前事实限定，不能在此用普通 pins 静默覆盖真实撤销。

## Required 2：非空 group 的移除不能被新增失败阻塞

完整 groups 的空集合可处理 A 全部消失，但还要覆盖同一 A 原共享 [B,C]、Native 更新为 [C,D]，随后 verify(A)/pins 失败。若只在全部成功之后 replaceSharedTabs，catch 将留下原 [B,C]，已撤销 B 仍出现在 Registry/UI。Native 最终读口拒绝 B 不能替代共享显示的正确性。

对已知减少应先按现有 Registry 撤销/取消读的机制同步到仍被当前 Native metadata 允许的交集，再单独核验新增 D；新增失败不能阻挡已知拒绝。此要求不扩大能力，只要求否定事实先行，不另建权限库。根代理正在补外部撤销用例和完整 groups，本审查不并发修改。

以上是当前 hydration 新增边界的具体可达资格，不要求重写 Actor。默认未启用保留；修正和对应红绿后再复审该内部小步，随后继续已规划的 Native/HTTP/UI 接入。

## 两项 Required 修正复审：内部 source 小步通过

已只读复核最终 `syncMaterials:122-150`、refresh 调用位置和九项测试，并直接读取外部撤销 red、两项 race red、九项 green 与 mutation 失败日志。**两项 Required 已在此内部小步闭合，没有发现需要再扩产品范围的新增 Required。** 当前结论仍不放大成 NativeClient/HTTP/UI 已启用或正式初始化已完成。

- syncMaterials 不再调用 pins，也不写 Native metadata；旧/新 catalog 的 SID 并集包含消失 SID 的空集合。先把 Registry 减到当前 Native membership 交集，再等待官方核验新增，失败保持交集。它不借普通 refresh 制造用户再次授权；实际 Native reference-scope/read 的文档、grant、RID 证明继续负责真实读取。
- verify 等待期间撤销的测试确实在旧实现得到 Native `['chat-A']` 而非期望空集合，证明旧 pins 将撤销重新写回；最终测试要求 Native 仍空、projection 空、pins=0。gate 暂停的是读取旧 catalog 后的官方验证，能产生同一过期快照资格，不以 gate 名称推断虚假的 Native 实例。
- 同 A 的 [B,C]→[C,D] 测试实际让新增核验失败；旧实现准确保留 [B,C]，最终要求只剩 C、D 不加入。提前减少不是只有代码注释，负例与正断言都真实命中。
- 完整外部撤销那一例单独 red 为旧 Registry A 残留；九项 green 同时保留 Y 资料同步、物理 B 不改绑、空 view 不 mint、失效 B 不入 Registry、未确认本地撤销不恢复、同源脚本/用户页 correlation 的原六项。
- `window-service-mutation.json` 反转真实 `retained.length !== current.length` 为 `===`；实际 mutant 日志第九项失败为多出 B，另有相关两项失败。不能将它写成“只运行第九项”：日志实跑九项、6 pass/3 fail，其中指定资格准确失败。当前源文件与备份现场 SHA 同为 `82E49BB8206F2A9D7CFE7BF9F30BCCFD43CAD27EEDC3C3527665A3E0BD8A466B`，精确恢复成立。

本次 source green 为 9/9；组合 13 文件仍在进行时未将其计为通过。标准 JS build 的根代理回执为 exit0，审查者未重复运行。默认 conversationLifecycle=false、NativeClient 未接入、能力未发布均保持；真实 Native catalog 版控、一次 create→seed 队列、HTTP scope、截图/quote、草稿/下一轮和实际侧栏仍按原计划分别验收。
