# DSH 指定会话 ID 与初始 seed：只读核查

结论：可以复用已安装 **0.2.2-rc.1** 的官方 `create({sessionId})`，减少失败重试造出多个空聊天；不需要因此另建永久 create 幂等账本。但它是**符合条件时复用 blank 会话**，不是无条件“同请求 ID 永远同一结果”。还需要一个仅初始化期间存在的候选意图/同一 promise，和 Native seed CAS；不能把这个官方 API 当作两者的替代。

初版只读核对当前安装包、官方自带 README/类型/Host 与 Client 实现，以及 Aegis 当前调用入口；随后按根代理明确要求增加了末节的隔离 Host 实验。未改产品或构建；Host 实测与仍未执行的 Native seed/产品资格分开记录。

## 核对的官方版本与入口

- `apps/assistant/package.json` 固定 `@deepseek-ai/dsh-api-session-controller=0.2.2-rc.1`；安装包 package.json 版本相同，官方仓库目录为 `deepseek-ai/deepseek-harness/packages/api/session-controller`。
- [SessionCreateRequest](../../node_modules/@deepseek-ai/dsh-api-session-controller/lib/types/types.d.ts:264)：269-270 允许命名要复用的 blank 或尚未存储的新 ID；276 明确响应 ID 可能不同。
- [Client create](../../node_modules/@deepseek-ai/dsh-api-session-controller/lib/types/client/sessions/service.d.ts:179)：同义参数；实际 service.js:319-324 返回 manager 的 **response.sessionId**，不返回输入候选。manager.js:443-456 把该实际 ID 加入目录占位，供后续 retain，而不是等目录刷新猜到它。
- [官方 README](../../node_modules/@deepseek-ai/dsh-api-session-controller/README.md:48) 对复用条件、目录冲突、writer 和实际返回值有完整说明；下文进一步核对实际 Host 实现，没有只凭类型名推断幂等。

## Host 实际判断

| 情况 | 当前 Host 行为 | 依据 |
| --- | --- | --- |
| 未指定 ID | 每次 mint 新 session UUID | index.js:235-237、421-423 |
| 指定 ID 尚无存储 | 以指定 ID 创建 | claim:338-344 |
| 同一 Host 并发指定同 ID | 按该 ID 的 promise chain 串行处理；链完成后清除，不是持久账本 | createSession:238；inOrder:318-325 |
| 已有 live blank，符合 placement | 复用原 live Agent；可调整其 preset | claim:329-336；reuseLive:379-393 |
| 已有 cold blank，符合 placement | 取得 writer 后 resume；取得 writer 后再次检查 blank | claim:345-376；reuseSetup:395-402 |
| 已开始过 turn、已归档或不在所要求 Workspace | 原会话不改，mint 另一 ID | claim:365；live reuse predicate:381；reusable:680 |
| cold blank 被其他 writer 持有 | 不抢 writer；根据当前 live owner 重试 claim 或 mint 新 ID | claim:374-376 |
| 同 ID 的目录不同 | `session/conflict`，不能把它当作可安全复用 | live:334；cold:355；rejectCreation:992-996 |
| subagent 所有权 | 拒绝普通会话创建/复用，返回对应 agent-busy | claim:332、354；rejectCreation:997 |

blank 的含义也已核对：live `isBlank:405-408` 使用官方 turnBoundary projection，要求 `openTurnStartSeq===null && lastTurn===0`；cold `356` 检查没有任何 `turn/start`。不能用正文为空、最近一次失败、UI 没显示消息或有无草稿替代。preset/model 等非 turn 元数据不等于已经开始一轮。

Host 级 `inOrder` 不跨进程。两个独立 Host 同时认为候选尚不存在时，底层持久层还可能产生 create/writer 竞争错误：persistence-jsonl `create:297-301` 有 SessionAlreadyExists，`openWrite` 有 SessionAlreadyOwned；claim 中“观察为不存在直接 create”这条分支没有通用重试账本，未知错误可由 rejectCreation:998 变成 gateway/internal。不能宣称跨 Host 也无条件串行同 ID。Aegis 的常规目标应保持现有每 Profile 单 Host。

## 对 Aegis 最小方案的约束

1. **候选 ID 属于一次初始/新聊意图。** Native 冻结原窗口、Surface epoch、当前页/文档/selection 等事实时，给这一意图一个随机候选。它不是已经选中的聊天，不是 grants，也不是 JS currentSID 主库。
2. **同一意图复用一个官方 create promise。** 当前 `refresh` 的 tail 只串行 refresh，不能覆盖 state 返回到前端确认 Native view 的空档。多 Surface、切页和重复 state 不各自调用 create；已有非空 Native view 直接恢复/verify，不创建候选。
3. **内部调用官方能力。** 当前 `server/main.ts:129-131` 的内部 factory 调 `sessionController.create({})`，可以在经过窄合同扩展后内部传候选；不复制 DSH 的 blank/writer 判断。
4. **实际响应 ID 为准。** Native seed 事务必须使用官方返回的实际 SID，不能假定它等于候选或把候选预先 bind/share。若返回不同 ID，应先校验响应和原意图仍有效，再进入同一次 Native CAS；不得悄悄给候选或“最新当前页”授权。
5. **保留 Native seed CAS。** DSH create 不知道浏览器窗口是否切页、是否撤销共享或是否已有任务；它不能原子提交窗口所选 SID 与当前页种子。初次和显式新聊应复用这一窄 CAS，不新增两套补偿。
6. **丢 ACK 不等于重放 create。** seed CAS 已确认成功后，以 Native view/原意图结果和官方会话核对；正式会话可能已经开始 turn，此后重调 create(candidate) 会 mint 新 ID。原 seed facts 失效不能被最新当前页补证据。
7. **不扩大通用远端 create 权限。** 当前 `transport.ts:249-250` 明确只接受空 create request；不为这个功能开放 UI 自由指定 cwd、preset、Workspace 或任意旧 SID。通过可信内部 factory/窄产品意图入口使用 Native 冻结候选。

短暂 pending 意图可以复用现有产品 admission/初始化 promise 的职责，不需要成为一个跨重启的聊天主库或永久幂等账本。它的边界是：持有此次冻结事实、候选与实际返回值；成功后由 Native 所选 SID 接管；取消/context 结束则退休。恢复规则不能假装不存在这段中间状态。

## 不能省掉的失败判断

- **收到的实际 SID 可能与候选不同。** 如果为一个已非 blank 的候选调用 create，Host 会 mint S；S 的 ACK 丢失后再对原候选 create，仍可能 mint T。因此“每次重试同候选就绝无多余聊天”并不成立。常规路径用一次 promise＋初始提交前不放行该意图的首条 prompt，能避免本产品自己制造这一条件；无法确认是否提交时先核对，不盲重试。
- **同 ID 串行不是候选预留锁。** 其他操作仍可让这个 blank 开始 turn。应沿用现有短 admission 门禁协调 pending seed 与本产品发送；不能靠 UI loading 文案或随机 ID 的低碰撞率代替提交边界。
- **Workspace attach 可在发布之后失败。** 官方 create:686-692 的错误会携带已经创建的实际 SID；此时不能因 Promise rejected 就认定什么都没创建。当前 Aegis 不开放这些 override，可以保持这项不扩范围；今后若接 Workspace 再处理该已发布事实。
- **复用 blank 可能写 preset 元数据。** 不把任意历史列表中的 blank 当候选，避免借“空聊天复用”改变其他用户草稿所在的会话。使用本意图新生成的候选，不挑选与本意图无关的空白记录。

## 下一小阶段需要的资格

隔离官方 Host、不调用模型：首次指定候选；同 Host 同 ID 多次并发；cold blank 重启后复用；已开始 turn 后返回不同 ID；归档/目录冲突/已有 writer。明确区分 Host 源码与真实调用结果。

随后用真实 Native＋受控 async gate：首次空 view、factory/create 期间切页、两 Surface 并发、create 成功但 response 丢失、seed 成功但 ACK 丢失、返回不同 SID、候选已非 blank、停止/关闭后迟到完成。断言不重复正式创建、不把旧 seed 补到新页、不影响原会话与下一轮，并继续保留纯快照阶段不改 grants 的负例。

本研究支持继续使用 DSH 官方命名创建能力，尚不足以直接放行 seed 实现；仍须先冻结相应 Native 事务与 admission 合同。

## 隔离官方 Host 实践：最终 6/6

脚本 `.artifacts/notice-closeout-20261206/dsh-named-seed-probe.mjs` 使用当前已构建 `dist/src/host/host.js` 和已构建 FixtureModel。每次数据目录与 cwd 均是证据子目录内新建的独立目录；关闭 contextualTitles/skills，不提供浏览器、搜索、MCP、真实模型或 Key，启动前移除子进程中凭据变量，禁用 fetch。没有启动 Aegis，也没有改 Native、source、dist 或安装包。

最终报告：`.artifacts/notice-closeout-20261206/dsh-named-seed-evidence/run-vUQwu9/report.json`；完整日志 `dsh-named-seed-probe.log`，自然 **exit 0**。这是官方 Host 控制链与持久化实验，不是模型质量、真实浏览器或 seed 产品验收。

| 实测 | 实际结果 | 模型调用与持久事实 |
| --- | --- | --- |
| 同 Host 对同候选并发 create 两次 | 两次都返回 `session-2e7da87a-83e5-4e3c-a95a-0f7cce07654e`，等于候选 | FixtureModel 0 次；turn/start 0；无额外事件 |
| blank 再 create 同候选 | 同一 SID，原事件不变 | FixtureModel 仍 0 |
| 同候选换 cwd | 明确 `session/conflict`，原会话不变 | FixtureModel 仍 0 |
| 正式 controller.prompt「你好」 | accepted=true，1 个正式 turn/start，turn/end=completed | FixtureModel.stream 恰 1 次；完整 12 个官方事件另存 |
| 已开始过 turn 后 create 原候选 | 实际返回 `session-9d4e6562-7083-4ee8-a5bd-29803138f0ec`，与请求候选不同；新会话 blank | 原 12 个事件逐项未改；没有额外模型调用 |
| dispose 后同 home 冷启动，重用新 blank | 返回该新 SID；原 SID 的 12 个持久事件逐项仍在 | FixtureModel 总计仍 1；cold observation 读取正式持久记录 |

正式事件文件为该 run 下的 `original-session-official-events.json` 与 `original-session-persisted-events-after-restart.json`。断言检查 user/message 的 source.rpcId 对应正式请求，原事件每个 seq 的内容在重启后仍相等。没有把普通返回值或 fixture 文本当作持久化证明。

最终运行启动/释放了两个 Host，`disposedHosts=2`；`realModelRequests=0`、`fetchAttempts=0`、剩余凭据环境变量 0、外部 credential refs 0、清理后凭据值文件命中 0；已构建 Host 文件前后 SHA256 相同。另一个 writer 未做实测，保留前文源码证据，不扩成多进程锁测试。

### 首跑 guard 与临时凭据处理

首跑 `run-FMaKQq` 的同样六项业务断言全部通过，但总 guard 为 false：官方 ClientConnection 会自动在全新 home 生成 `client-connection/browser-session` 本地 grant（官方实现 index.js:273、297），不是模型 API Key。没有记录其 secret 值。首跑报告与 `dsh-named-seed-probe-initial-guard.log` 保留原失败状态，没有把失败改成绿。

脚本随后增加严格的收尾：Host 全部 dispose 后，解析该临时 home 的凭据文件，要求 refs 为 0、records 恰一个且名字/类型/版本完全是已知的自动本地 browser grant，再只删除这个已验证、独立实验生成的临时凭据文件；任何未知记录仍使 guard 失败，不被豁免。首跑的同一临时文件也按相同条件清理，回执 `dsh-named-seed-initial-grant-cleanup.json` 保留。官方历史文件、脚本和失败证据未删除。

清理后重新执行整个实验，得到上述最终 6/6 和所有 guard 通过。两次运行各恰 1 次受控 fixture stream，真实模型均为 0；不把重跑累加成 12 个不同案例。
