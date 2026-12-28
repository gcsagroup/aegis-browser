# AgentExecution 的源码映射与边界

基线：2272e865。此规格检查当前 Inbox、模型、工具、正式终态、视图之间的高层接口交错，不是第二个产品运行时，也不是对所有实现模块的机械组合证明。

| 边界 | 当前合同与模型动作 | 不作的推断 |
| --- | --- | --- |
| claim → prepare → 普通输入落档 → stream | 官方 dsh-agent-loop 的 step；BeginPreparation/PrepareAttempt/AppendInput/DispatchModel 分开 | claim 不等于普通输入已经落档；同 RPC 去重空窗见 AgentInbox，不补造 claimed set |
| 选模与路由 | pre-step 固定 provider/model；每次 prepareCall 捕获当时 registration/profile；本 attempt 的 prepared handle 固定 | 下一次 retry 可以重新 prepare 后使用更新配置；Key 值不保证在 prepare 时已解析；SelectionFixed 是本 step 的有限前提，不证明选模 UI |
| retry | 官方 retry 事件、可取消 backoff、重新 prepare；首次输入不重复 append | 不重放已完成工具，但模型后来生成新 callId 的语义重复操作并不自动去重 |
| 正式 tool/call → body → post → result | 官方 tools pipeline；四段独立，effect 可以早于结果 | RPC 成功或 ABORTED 不证明动作未发生 |
| approval → admission/dispatch | AllowTool 与 DispatchTool 分开；authority 表示该操作相关的具体准入合同 | Native 文档、权限 revision、challenge 与 ACK 由 NativeActionHandshake 证明；撤共享不会禁止独立公开搜索 |
| Stop → cancel receipt → quiescence → end | StopReceipt 不改正式终态；已开始 body 不被抛弃，post/result 后再 end | timer、取消确认不能直接保证 Host idle；已发生 effect 不回滚 |
| 正式 call 未开始即 Stop | RecoverUnstartedCall 追加 unknown，再允许正式 end | 当前只抽象已经正式 tool/call 的闭合；assistant 提案但尚未 call 的更细 ToolCallRecovery 路径不在此规格 |
| 旧 carrier packet 与视图 | packet 可任意迟到；只允许原 SID/epoch 更新当前显示；正式历史保留 | 不禁止旧事实进入自己的历史；重连/四流载体由 HttpStreamCarrier 等独立检查 |

所有 append/存储操作在该有限场景中可用；磁盘错误或掉电不在 FormalCallClosed 的保证内。每工具的模型分支只允许一个 call 和一个结果；预算内部、图片字节、搜索解析、压缩事务分别由对应规格/实现测试承担。

正向 safety 不依赖网络公平。chat/tool/retry/stop 的进展配置给 WF(Next)，代表受控响应、body 与后处理可结清的封闭场景；BodyQuiesces 可以先于 ApplyEffect，因此 EventuallyEnds **只表示收尾，不表示业务效果成功**。真实服务永不返回仍可能等待，不能以本地公平假设冒称修好。

独立方案与代码审查：mcp_actionability_probe。审查先发现 prepare 与输入顺序、Stop 后 call 闭合两处抽象错误，已据实际官方代码拆开；没有改产品或 SDK。原 SANY 语法错误、TLC action-level 错误均保留，不计有效检查。最终 execution-preflight3 的 13 个检查有效；rollback 的原 exit13 为精确 Action property 反例，旧 runner 误只认 liveness 文案，修正 runner 后单独 execution-action-check 重跑有效。

14 cfg 为 5 正向与 9 故意故障，故障包括路由中途变更、retry 重放 effect/丢 receipt、撤权/Stop 后派发、取消回执当 end、未收尾先 end、旧包更新新视图、回滚已发生 effect。所有正向配置同时注册 EffectMonotone；四个 stable 配置另检查 EventuallyEnds。
