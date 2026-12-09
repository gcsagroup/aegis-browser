# 窗口首次初始化与普通标签：下一步实施前核对

状态：提案，尚未实施；先审调用链与可复现资格，再决定具体改动。Native seed 基础及补强断言已限定完成，最终标准 receipt180630681Z；不代替消费链验证。

## 已确认的调用链

1. NativeClient.state 目前先调用 BrowserSessionService.state（默认 bindActive=true），之后 surfaceProjection 才读取 Native 所选 view。
2. Service.refresh 的 tail 串行 refresh；ensure 对活跃且无 binding/inherited SID 的普通页调用 factory.createSession，然后 bind/pins。UI 稍后才用 selectConversationView 确认窗口聊天，tail 不覆盖这段 CAS 空档。
3. 一个 Profile Host 中，同一实际 Native Context 只有一个 BrowserSessionService，所有 Surface 共用该 tail。无需假设多 writer 而再做一个聊天主库。
4. Service.selection 同时承载物理 tab/CID 和 currentSourceKey；若不再给普通页创建正式 CID，就不能只关掉 create 而丢掉截图、引用、当前页 CU 的来源身份。NativeClient.viewSource 现代分支也仍检查 state.sessionId 和 legacy selectionKey，必须一起核对消费者，不能只让 UI 看起来不换聊天。
5. 1b.2a 的 Creation.conversation_snapshot 尚未进入 catalog/TS；它与旧 sourceSessionId 分离。普通链接可能旧物理 binding=B、窗口选择=A，不能按旧 sourceSessionId 共享给 B。一次创建为空/未知也不能借晚期 A 补授权。

## 收紧下一步范围

先完成“首次初始化的一次正式 create＋Native seed，以及窗口已有所选聊天时不为普通页 mint 正式会话”的端到端控制链。复用官方 DSH create({sessionId}) 与现有 Window Service 串行队列、Native seed/view。不要把多窗口恢复、全部新页自动共享、目录扩容、Actor 控制耦合一起重写。

对当前活页的 physical binding 只保留 Native correlation；它不再选择正式聊天，也不是读取/输入权限。若需要给未绑定页补 correlation，必须沿 Native bind 的空值 CAS，不改变非空 binding，不把 correlation 当共享意图。是否必须补 binding，或可把现代 currentSource selector 从旧 CID 中独立出来，要先逐个核对截图/引用/当前页操作消费者后选择更小且完整的方案；不能先凭喜好改。

## 初始化事务约束

- 已有 Native view：恢复/核验实际 SID，不创建聊天。普通切页的旧 binding/sourceSID 不覆盖它。
- 空 Native view：在第一次 factory await 前冻结实际窗口/Surface/view stamp/源 selector。内部生成一个候选，复用官方命名创建；实际返回 SID 为准。
- 队列要覆盖 create→Native seed commit。不能 refresh 返回后再由 UI 完成此关键事务，否则第二 Surface/切页 state 仍可能再 create。
- 同一 pending 意图复用一次 promise；首条 prompt 在 Native view 未确认前不能进入正式 Host。通过内部 factory 使用候选，不开放通用 UI session/create 的任意参数。
- CAS 拒绝、Surface 关闭、用户改选、超时/取消或迟到结果：不把旧源改投新页，不回滚已提交选择，不重放未知操作。ACK 丢失只读 Native 当前事实；若已是 Z，不假设 Y 没提交。
- 官方 create 只在 blank 等条件下复用输入候选。不能在已开始 turn 后反复 create；同候选返回不同实际 SID、冷恢复与目录冲突沿已验证 DSH 规则，不自写 blank 判断。
- 共享显示以 Native 实际 metadata 和当前产品目录为准；不能因命令结果包含 seededTabId 就给一个已关闭/换文档的缓存记录补权。新 seed 后需核实 Registry、Native pins/doc proof 与 materialView 的一致性。

## 不能遗漏但另列的后续点

- 普通新页按创建时 Native snapshot 归属；新页自动共享必须是一次性的用户创建意图。重连后不能拿 immutable creation 再恢复用户取消的共享。需要审消费/撤销与 Native 元数据的最小合同，不按 URL 或自然语言关键词判断。
- 新 Y 当前页种子后，物理 binding 可能仍是旧 A。当前 Service.ensure 的 old-return、hydrated 和 activeSession reconcile 不能漏同步 Y 的资料，也不能为了同步只读资料提前停止无关 Actor。要用真实调用资格决定是否需要改变这里。
- 不把当前页 key 与正式聊天 ID 耦合，不把 Native readonly grant 更新混入 CU 权限。共享 membership、当前活文档 proof 与物理输入 owner 各归其现有事实负责人。
- 初始 KnownEmpty/Unknown 创建快照、新用户首次多个标签、脚本弹页、A→Y 等待期间新页、手动取消共享、history restore、Surface 置换/Host 重启仍须分阶段覆盖。

## 首批红绿资格

受控官方 Host＋真实 Native 协议：已有 view A、活跃无绑定普通 B时正式 create 调用为0；首次空 view 两 Surface/切页连续 state 只得到1个正式 SID；factory gate期间切页/关闭或选Z，不误共享/不创建额外聊天；返回不同SID采用实际值；create/seed ACK丢失不盲重放；拒绝后下一轮和草稿可继续。

现有截图、区域截图、当前页引用、当前页CU与只读资料测试必须继续通过，不能只用会话数量断言掩盖“聊天稳定了但新页不可用”。随后再接实际侧栏/Flash低思考与整浏览器截图；Native/Host合成通过不等于产品通过。

## 审查后收紧的实施选择（待复审）

1. 采用原 Native context/bind 空值 CAS：窗口正式 A 已核验时，未绑定的当前页只补 A correlation，不 create、不自动 pins。保留非空 B 和现有 SourceCID/selectionKey；不单独另造 SourceKey。这能复用现 region/capture/currentSource 门禁，避免为换会话把来源权限改宽。
2. 不绕过 verify B。尤其不能把未验证 B 填进 state.sessionId/registry：transport.ts588/1167 把它加到 view.sessions 授正式 Host scope。缺失/失败 B 暂只允许保留已验证 material A、保持 B 不可用，不能把 B 当成“无绑定新用户”另造正式聊天。本步若不支持 orphan B 的截图，就明确未完成；不伪称 quote A/B 已好。
3. 首次空 view 先区分：物理 B 存在且官方验证通过，沿普通 select 恢复 B，不默认新 Y/重新授权；真无可恢复 binding 才 named create→seed。Broker Reset/窗口完整冷恢复仍单列，不以这条退回物理 B 冒充“恢复最后选择 Y”。
4. 在 catalog 用明确 capability 版本发布 passive conversationSessionId（null/实际SID），让所有 Service refresh/watch/selected 都看到 Native 窗口事实，不能只在 NativeClient.state 初次阻止 create。字段进入严格 parser；分页同一 revision 与 SID 必须一致。所选SID变化也须更新 catalog 版本，不能在相同版本下混页；不为纯 view 变化改 pins/CU。
5. 初始化在单 Window Service 现有串行队列中覆盖 read→官方 create→Native seed。NativeClient.state/watch 提供该 Surface 的窄 read/select/seed 桥；普通 refresh 在现代空 view 下不制造任何页聊天，首条 prompt 仍须等初始化确认。正式 create 参数只扩可信内部 factory，通用 session/create 仍只接受空请求。不同 Surface 的重复 state 在第一个 commit 后只恢复实际 view。
6. 新 seed metadata 需要独立于 physical ensure old-return 同步已验证 shared SID。保留 unconfirmedPins 的用户撤销优先，不从旧 Native hint 重加被撤销页。原 Actor/只读 scope 的联动要先读实测，不为本步硬塞自动共享或提前 End；全部新标签自动共享继续下一小阶段，不声称本步已完成该规则。
7. 现 quote A/B 未兼容（app.ts2471、NativeClient.captureSelection949等）明确单列，后续借 region 的 Source/attachment 分离做窄用户引用流程；不改 quote.sessionId 假装 Native 源事实。本步测试要保住既有同源 quote，不把它当作完整 A/B quote通过。

上述原生新能力需和实际消费者一起启用；混版本缺字段/不识别要拒绝，不能回退成旧 per-tab create 后声称现代会话已生效。实际 UI fresh 按钮、一次性创建快照消费、目录与 CU/read scope 分离仍按后续闭环，不在本步无资格地一起改。
