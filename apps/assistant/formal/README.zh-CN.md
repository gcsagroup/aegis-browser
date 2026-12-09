# 助手有限状态检查

## 2026-11-29 实际验证对照

[最新全范围报告](../docs/reviews/2026-11-29-full-agent-validation.zh-CN.md)保留当前实际失败，不把下列有限模型通过扩张为所有实现/网络/用户体验通过。本轮未为数量重新遍历全部形式文件。`AgentInbox` 本就区分Claim/AppendPrepared：不重复准入的安全性不保证已显示accepted输入在准备Stop后进入后问可回顾材料；该真实缺口仍待修。browser-watch断线后旧stream未确认清理的HTTP/lease生命周期也不由此模型覆盖。后续若改这些机制，先补对应性质和失败轨迹，再与实现/真实Native证据核对。

## 2026-11-28 待发消息 accepted echo 边界

本次按官方 Client 的实际接纳/退休语义修正 `AgentInbox` 的有限抽象，新增停止后仍有 accepted steer echo 的正例和恢复旧空echo条件的负控；实际六配置、非空准备轨迹及明确未建模范围见 [专项核对](AgentInbox-accepted-echo-review.zh-CN.md)。这不是“整个agent全部状态通过”。下方各历史检查保留其原版本与边界。

## 2026-11-26 本轮现行状态审查

这些是**人工映射源码的有限抽象**，不是自动提取 TypeScript/C++，也不证明全部产品状态或所有网络情形。TLC 按列出的有限边界遍历组合；GUI、HTTP/IPC、真实网站、模型输出和原生导航仍由实现测试验收。禁止拿历史 `AssistantPipeline` 的总研究截止来证明现行请求恢复策略。

| 模型 | 有限边界 | 本轮正向遍历 |
|---|---|---|
| `ModelSettings` | 2 Profile；各一次换 Key、准备调用与探测 | 209,713 生成 / 41,616 不同状态 |
| `ViewRequests` | 1 view、2 jobs、epoch 0..3、两种上下文 | 25,478 生成 / 9,944 不同状态 |
| `ModelPickerLifecycle` | 2 SID、2目录请求、各一次选择、epoch 0..3 | 108,704 生成 / 28,220 不同状态 |
| `WebUiLifecycle` | 2 次挂载初始化；同元素可在 import 返回前重挂 | 39 生成 / 25 不同状态 |

四个正向配置均 exit 0。十个负向/修复前配置均在指定性质失败：

| 配置 | 故意放开的错误或旧实现 | 必须出现的失败 |
|---|---|---|
| `ModelSettings.key-loss` | 丢回执即删除已经提交的 Key | `CommittedKeyAvailable` |
| `ModelSettings.cross-key` | 跨 Profile 借 Key | `ProfileKeyOwned` |
| `ModelSettings.split` | 地址、凭据引用分开提交 | `RoutePairAtomic` |
| `ModelSettings.stale` | 编辑/关闭后接纳旧测试结果 | `NoStaleProbePublication` |
| `ViewRequests.stale` | 丢掉消费者代次/上下文守卫 | `NoStalePublication` |
| `ViewRequests.busy` | 旧请求 finally 清掉新请求占用 | `CurrentRequestKeepsBusy` |
| `ModelPickerLifecycle.late-feedback` | 等 RPC 结束后才启动等待提示 | `NoSilentActiveWait` 活性反例，exit 13 |
| `ModelPickerLifecycle.receipt` | 单凭回执就当成正式模型选择 | `SelectionHasAuthority` |
| `ModelPickerLifecycle.catalog` | 接纳旧目录代次结果 | `CatalogIsCurrent` |
| `WebUiLifecycle.pre-fix` | 重挂后两次 import 都只查 isConnected | `OneLiveInitialization` |

安全性质反例须为 exit 12 且点名相应 invariant；解析失败、无初态、未赋值等均不算。日志保留了初稿语法/优先级错误和共享 Temp 无写权限的失败，最终有效运行单独位于 `.artifacts/formal-20261126-ui/run-085154/`。Java 用独立 `-Djava.io.tmpdir`，没有改共享 Temp ACL。

### 源码对应、职责与限制

| 实现所有者 | 负责的输入与输出 | 模型核对 | 尚需实现验证 |
|---|---|---|---|
| `client/conversation-settings.ts`、Native `assistant_models.ts` | 捕获请求所属视图/会话/编辑代次，只把当前结果写回；取消不当成服务端回滚 | `ViewRequests` 抽象的是单消费者结果隔离与占用，不逐行模拟每只菜单 | 菜单打开合并、焦点、权限拒绝/撤销、具体 12s/32s 定时、写入提交由实现与原生回归核对 |
| `host/model-settings.ts`、官方 Settings/Credentials | 整组路由和 Key 引用提交，丢回执也不能误删已引用 Key | `ModelSettings` | 实际存储、Profile、鉴权、重启、HTTP 取消，不能凭抽象声称密钥平台安全已证 |
| `client/model-picker.ts`、官方 selection/目录投影 | 按 SID 保留 pending；回执和投影可乱序；旧目录不覆盖新绑定；等待提示跟随 owning SID，完成后清除 | `ModelPickerLifecycle` | 当前模型不枚举所有 provider/refusal 码或任意多次选择；缓存目录可以在刷新时保留，检查的是不得接受过期新回包 |
| Native `aegis_page.ts` | 连接代次退休尚未完成的初始化；卸载释放相同监听器和表单 | `WebUiLifecycle` | 只建模 AI 表单初始化/cleanup。其他旧设置模式的所有监听器、Polymer DOM、浏览器路由与视觉不能由此推断 |

`ModelPickerLifecycle` 唯一公平性假设是本地 `Alarm` 最终被调度；**没有假设网络、retain.ready 或模型切换 RPC 最终结束**。因此它证明的是持续活动会话的等待会得到解释或退出该状态，不保证上游完成。`ViewRequests`、`ModelSettings`、`WebUiLifecycle` 只查安全性；可选 Timeout 动作不代表已经证明所有请求都会超时收敛。没有用 symmetry reduction 做活性检查。

状态模块之外仍要验证：自定义 select/键盘/IME、菜单互斥及真实焦点；原生 singleton 同 Profile 跨窗口激活且保草稿；材料预览必须来自实际提供的正文；继续命令不能漏到气泡/待发/复制/导出；真实 LLM 结束原因；服务限流、断连与冷启动。模型内容质量及 CU 跨站能力不是 TLA+ 能凭这四个模型解决的问题。

### 反例落回实现

- 修复前 `aegis_page.ts` 真正源码在受控 DOM 壳中复现：连续挂载→卸载→重挂，实际触发两次读取；修后只一次。`lifecycle-before.log` 以 `2 !== 1` 失败，`lifecycle-after.log` 通过；原生 settings-route 又覆盖同元素重挂与三次刷新几何。不能把它倒称为用户录屏闪烁的唯一原因。
- 模型选择的计时原先在 finally 才启动：官方 Client 的 ready/RPC 没有独立有限结束保证。现从 pending 建立时计时，按 SID 存放仅展示用的等待标记，正式 finish 时清理。真实 Host/Client 的受控挂起回归核对不重发、不假选中及完成后提示消失。
- 代码审查的条件变异另在**隔离编译副本**把 settings-menu 代次等号反转；基线2/2通过，变异被既有撤销权限用例拒绝。没有修改运行中产品源码来做破坏性试验。

### 复现

工具沿用已有 Java17 和 TLC jar，不安装到产品。下例在 `apps/assistant/formal` 执行，每次选新 meta/tmp 目录：

```powershell
$tlaJava = '<repo>/.artifacts/formal-20261124/java/zulu17.70.201-ca-jre17.0.21.1-win_x64/bin/java.exe'
$tlaJar = '<repo>/.artifacts/formal-20261124/tla2tools-cbd.jar'
$tlaOut = '<独立输出目录>'
& $tlaJava "-Djava.io.tmpdir=$tlaOut/tmp" -XX:+UseParallelGC -Xmx512m -cp $tlaJar tlc2.TLC -workers 1 -config ModelPickerLifecycle.cfg -metadir "$tlaOut/meta" ModelPickerLifecycle
```

完整本机运行清单在 `.artifacts/settings-repair-20261126/run-formal.ps1`。正式源码/二进制、真实场景与范围记录见 [本轮收口清单](../docs/plans/2026-11-26-user-smoke-closeout.zh-CN.md)。方法边界遵循 [TLA+ 官方高层说明](https://lamport.azurewebsites.net/tla/high-level-view.html)与 [TLC 配置说明](https://www.docs.tlapl.us/using%3Atlc%3Aconfig_file)。

---

## 2026-11-25 历史检查（非现行研究截止验收）

以下是当时结果原记录。`AssistantPipeline` 的总研究截止假设已经废弃，保留供追溯，不计入上表现行四个模型的结论。


2026-11-25。这里验证两个协议抽象的有限状态空间，不把 TLC 结果当作 TypeScript/C++、模型质量或真实窗口的证明。工具来源和边界按 [TLA+ 官方说明](https://lamport.azurewebsites.net/tla/tools.html)与[高层说明](https://lamport.azurewebsites.net/tla/high-level-view.html)解释。

## 负责什么

| 模型 | 输入与状态 | 检查的输出约束 | 对应实现边界 |
|---|---|---|---|
| `AssistantPipeline.tla` | 提问、模型步骤、搜索/读取/动作、停止、撤销共享、文档变化、重启、配置变化、迟到回复 | 失效任务不能发布；研究总预算不能逐工具重置；无授权不能动作；无共享不能读；已准备请求不能换模型；在定时器与到期处理弱公平假设下研究终止 | 官方 Host/Client 持有轮次与正式终态；`public-research-deadline.ts` 持有研究截止；`browser-context.ts`、Native 持有文档/请求授权；投影只展示事实 |
| `ModelSettings.tla` | 两个 Profile 各一次新 Key 写入、整组路由提交、提交回执丢失、一个已准备调用、一次探测及草稿编辑/关闭 | 已提交和已准备调用仍有 Key；Profile 不借用别人的 Key；地址与凭据引用整组切换；过期探测不发布 | `host/model-settings.ts`、`host/model-selection.ts`、`host/model-probe.ts` 和浏览器 `assistant_models.ts`；使用官方 ConfigEditor/Credentials，不建第二套配置存储 |

源码与模型人工对应，未机械提取代码。`Deadline=2` 只是两个抽象时钟步，不是实测 60 秒；时钟交付和到期取消依赖所列公平性。网络可用性、平台 ACL、实际 HTTP/IPC、真实密钥内容、跨轮/多会话执行、页面副作用及模型答复正确性仍需实现测试。

## 本次范围与结果

| 正向配置 | 有限范围 | 实际结果 |
|---|---|---|
| `AssistantPipeline.cfg` | 1 会话、1 轮、最多 3 步、截止 2、文档/配置代次各 0/1 | 13,498,193 生成状态，2,657,832 不同状态，深度 23；不变量与活性检查通过，3分19秒 |
| `ModelSettings.cfg` | 2 Profile；各一次替换、准备调用、探测；编辑版本 0/1 | 209,713 生成状态，41,616 不同状态，深度 17；不变量通过，2秒 |

七个反例配置必须失败于预期不变量，不能把任意报错计为捕获缺陷：

| 配置 | 故意放开的错误 | 实际被违反的不变量 |
|---|---|---|
| `AssistantPipeline.stale.cfg` | 接受失效任务回复 | `NoLatePublication` |
| `AssistantPipeline.reset.cfg` | 每次派工具重置总预算 | `ResearchBounded` |
| `AssistantPipeline.retarget.cfg` | 已准备请求被新配置改向 | `ModelRequestPinned` |
| `ModelSettings.key-loss.cfg` | 丢失提交回执时删除已提交 Key | `CommittedKeyAvailable` |
| `ModelSettings.stale.cfg` | 接受编辑/关闭后的旧探测 | `NoStaleProbePublication` |
| `ModelSettings.cross-key.cfg` | 准备调用时取另一 Profile 的 Key | `ProfileKeyOwned` |
| `ModelSettings.split.cfg` | 地址更新与凭据引用分开提交 | `RoutePairAtomic` |

七个最终负向运行均为 TLC exit 12，且日志明确包含对应 invariant violated。最初 stale/retarget 的 OR 表达式少了赋值右侧括号，造成变量未赋值而非预期反例；已修规格表达式并重跑。早期 exit 75 不计作有效反例。

## 复现

从 `apps/assistant/formal` 目录执行，模块使用裸名称，输出目录每次唯一。本机使用项目既有 CBD 工具 TLC 1.7.4 和 Java 17；不要求工具安装在产品目录。

```powershell
$tlaJava = 'C:/Users/admin/Documents/ChatGPT/aegis-browser/.artifacts/formal-20261124/java/zulu17.70.201-ca-jre17.0.21.1-win_x64/bin/java.exe'
$tlaJar = 'C:/Users/admin/Documents/ChatGPT/aegis-browser/.artifacts/formal-20261124/tla2tools-cbd.jar'
$tlaMeta = Join-Path $env:TEMP ('aegis-tlc-' + [guid]::NewGuid())
& $tlaJava -XX:+UseParallelGC -Xmx768m -cp $tlaJar tlc2.TLC -workers 2 -config AssistantPipeline.cfg -metadir $tlaMeta AssistantPipeline
$LASTEXITCODE # 正向预期 0
```

换为 `ModelSettings.cfg` / `ModelSettings` 运行设置模型。负向则换相应 `.cfg`、新 metadir，核对 exit 12 和指定不变量；不是只检查非零退出。

实际日志在仓库 `.artifacts/formal-20261124/`：`goal4-final-positive.log`、`goal4-final-{stale,reset,retarget}.log`、`goal4-settings-positive.log`、`goal4-settings-{key-loss,stale,cross-key,split}.log`。独立审查另见同目录 `independent-review-goal4.zh-CN.md`。端到端题目和不可测范围另见[产品验收记录](../docs/reviews/2026-11-25-product-acceptance.zh-CN.md)。


## 2026-11-26 ActionCatalog 有限合同

新[ActionCatalog 审查](ActionCatalog-review.zh-CN.md)核验目录冻结与精确执行、linked快照和开页复用迟回；安全主配置及4个稳定progress、10个命名故障配置均已运行。现有Java17/TLC2.19，实际复现脚本与root独立日志审计在文档指向目录；不替代Native/真实模型或网络验收。旧AssistantPipeline中的历史一分钟研究预算不作为当前产品限时依据。
