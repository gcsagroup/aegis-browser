# ActionCatalog 有限合同审查（2026-11-26）

结论：在下列有限边界和人工源码映射下，目录发现与执行准入可以分开；目录中已有名字不授予执行权。TLC 主安全配置未发现违反；稳定环境下的四个明确调用场景可前进；十个单门故障配置均产生指定不变量的反例。这是有限合同和故障控制证据，不是实现全链路证明，也不能把配置个数当作覆盖率。

## 事实所有者与源码映射

| 所有者/入口 | 接收什么、做什么、输出什么 | 模型对应 |
|---|---|---|
| 已安装的官方 `@deepseek-ai/dsh-agent-loop@0.2.2-rc.1`，`lib/index.js:670-685` | Inbox claim 本步输入；`tools.resolve` 得到 toolSet；`systemPrompt.assemble` 使用该 toolSet；随后才执行 `agent/pre-step` | `Claim → Resolve → Assemble → PreStep`。schema 在 assemble 前已由 resolve 冻结，assemble 只保存同一目录 |
| `host/browser-context.ts:273-280,385-392,497-512` | claim 事件提供当前 RID；pre-step 可刷新导航上下文。新 claimed RID 不继承旧任务上下文 | `env.rid`、`claimed`、`env.scope`；环境变化可插入各阶段 |
| `host/action-tools.ts:209-239` | 共享观察绑定 `requestId + sources 引用 + source_id + documentId`；能力变化保留同一来源批次时观察仍有效 | `sharedObservation` 和 `SharedChecks`。`batch` 是不可复用的对象身份，不是 URL |
| `host/action-tools.ts:280-320,529-539,607-638` | 目录按 provider 当前 runtime availability 发现工具；执行重新取当前 scope、核对 claim/capability/目标观察 | `Names` 不读取观察；`SharedDispatchAuthorized` 在派发时核对 RID、来源目标、文档、批次、有效能力和取消/导航状态 |
| `host/action-tools.ts:286-304` | linked fill 使用独立的 `linkedObservation`；绑定 `linkedSources` 引用，不能借共享观察 | `linkedObservation`、`LinkedUsed`、`LinkedDispatchAuthorized` |
| `host/action-tools.ts:322-328` | `findCreatedTab` await 返回后先检查取消，再检查同一 scope、claimed RID、创建能力与 navigationPending，最后才能返回已有标签成功 | `BeginFind / FindReply`、`OpenReuseAuthorized` |

`page / linked / open` 抽象相应 payload 能力与 provider 当前可用性形成的有效谓词，不表示已经得到一次实际用户批准。正式权限、Native 授权、ref 消耗和副作用仍归实现所有者。

不能把“权限失效后 header 绝不出现工具名”写成安全不变量：resolve/assemble 早于 pre-step；能力随后失效时已经冻结的名字可以保留。`CatalogMatchesResolved` 只检查来源于当时 resolve 的目录被冻结，并不要求它始终等于当前能力。后续执行必须拒绝失效事实。

## 有限范围和时间见证

- 2 个目标、2 个 RID、2 个文档身份、每类来源 2 个批次；一次明确工具调用，分别选择 shared action、linked fill 或 open reuse。
- 每轮最多 2 种环境扰动，每种至多一次；批次只从初始身份进入替换身份，禁止 A→B→A 复用掩盖实际对象变化。能力只撤销、不恢复；文档替换、批次替换、claim/RID 变化、取消、导航等待和能力刷新均可插入流程。
- 共享与 linked 各保留一次观察；linked 调用之前也可合法先观察 shared，这不会给 linked fill 准入。没有枚举实际 Map 的任意多次累积/重观察或任意多轮工具计划。
- `event` 保存派发当时的 current、claim、target 和 observation；open 同时保存 await 前与接收时见证。之后发生撤销不会使此前合法派发的历史记录被倒判违规。
- 只将 `findCreatedTab` await 显式拆开。普通 provider/approval/Native 的全部 await、challenge、URL 同源策略、一次性 ref、IPC 与外部副作用没有在此逐步展开。

安全主配置不要求网络返回。四个 progress 配置只对稳定能力、明确工具调用的本地步骤及模拟 find 响应施加弱公平；`shared-refresh` 额外必经一次更换 scope 对象但保留 sources 批次的能力刷新，然后仍能派发。它们排除“全部拒绝来取得安全”，不证明网络/RPC 必定返回、LLM 一定选正确目标或真实业务目标完成。

## 最终实际运行

工具为现有 Java 17.0.21.1 / TLC 2.19；单 worker、512MB heap；每个配置用独立 `-Djava.io.tmpdir` 和 metadir。最终证据目录：

`.artifacts/formal-20261126-action-catalog/run-final-203026/`

该目录内 `run-action-catalog.ps1` 可复现；`results.json` 保存 expected/actual exit 与命名不变量；各配置的 `tlc.log` 与 `exit.txt` 保存原始输出。`model-sha256.json` 绑定本次 TLA 源码。最终安全遍历为 **13,269 生成 / 9,085 不同状态，exit 0**。

| 正向配置 | 检查内容 | 生成 / 不同状态 | 实际 exit |
|---|---|---:|---:|
| `ActionCatalog.cfg` | 类型、冻结目录、共享/linked 派发、open 迟回准入 | 13,269 / 9,085 | 0 |
| `ActionCatalog.progress-shared.cfg` | 稳定同目标/同快照共享动作能成功 | 9 / 9 | 0 |
| `ActionCatalog.progress-linked.cfg` | 稳定 linked 观察和填写能成功 | 23 / 19 | 0 |
| `ActionCatalog.progress-open.cfg` | 稳定 find 响应可接纳复用 | 11 / 11 | 0 |
| `ActionCatalog.progress-shared-refresh.cfg` | 能力刷新保留来源批次后仍能动作 | 11 / 11 | 0 |

每个负向配置只设置一个命名 Fault，其他守卫保留；以下均 **exit 12** 且输出指定不变量，而不是解析、无初态、类型或未赋值错误：

| 配置后缀 | 单独放松的门 | 实际命中的不变量 |
|---|---|---|
| `shared-rid` | 观察的 RID 必须是当前 RID | `SharedDispatchAuthorized` |
| `shared-target` | 观察必须属于所操作目标 | `SharedDispatchAuthorized` |
| `shared-batch` | 观察必须属于当前 sources 批次 | `SharedDispatchAuthorized` |
| `linked-batch` | linked 观察必须属于当前 linkedSources 批次 | `LinkedDispatchAuthorized` |
| `linked-borrow` | 将共享观察错误地借给 linked fill | `LinkedDispatchAuthorized` |
| `open-cancel` | await 后重新检查取消 | `OpenReuseAuthorized` |
| `open-scope` | await 后仍是同一 scope 对象 | `OpenReuseAuthorized` |
| `open-rid` | await 后 claimed RID 仍与请求相同 | `OpenReuseAuthorized` |
| `open-capability` | await 后创建能力仍有效 | `OpenReuseAuthorized` |
| `open-pending` | await 后不得处于导航等待 | `OpenReuseAuthorized` |

例如 `open-cancel` 的反例是：claim→resolve→assemble→pre-step→合法共享观察→BeginFind→Cancel→FindReply；错误开关使最后一步仍记录成功，`OpenReuseAuthorized` 因接收时 cancelled 为 TRUE 而失败。安全配置保留同一检查则不会接纳该迟回。

初稿运行及两次自审修订的日志保留在同级旧 run 目录，未作为最终结果：最早两次为 cwd/config 路径错误，一次为空值与 record 的 TLC 比较类型错误；随后修正了 shared 观察基线可达性，以及有限批次身份不能复用的抽象问题。

## 交付边界

只新增 `ActionCatalog.tla`、`ActionCatalog*.cfg` 与本审查记录；未修改产品代码或旧模型，未构建 JavaScript、未运行浏览器。按 code-review-and-quality 检查了职责映射、单门故障与实际命名失败；根任务还需独立读核。编译通过、自动测试、真实 Native/网站/模型与产品验收均不由本模型替代。
