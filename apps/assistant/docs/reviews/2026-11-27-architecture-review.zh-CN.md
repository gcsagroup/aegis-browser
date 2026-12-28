# 近期助手改动架构审查

最新状态：五项确认缺陷和流式标题已完成窄修及所列回归，见[修复复审与未通过项](2026-11-27-navigation-repair-review.zh-CN.md)。仍未宣布整个 Agent 验收通过。下文保留 snapshot19 首轮发现及当时结论，原失败不被覆盖。

首轮结论（snapshot19）：**Request changes，当时的候选不具备合并或整体验收条件。** 核心职责仍沿用官方 DSH 和 Chromium；新增导航本身有明确需求依据。但真实协议入口遗漏、取消范围不一致、校验顺序不当，已经说明跨模块闭合和审查力度不足。不能用数百项受控测试通过，替代真实产品入口验证。

首轮审查期间暂停新增产品修复，只审查源码、已有原始运行证据，并在隔离副本中做一次测试变异。没有改产品源码、SDK、测试断言、用户 Profile 或当前预览。

## 审查范围与基线

- 当前工作分支：`codex/assistant-foundation`；Git 基线 `2272e865b1434102c469b15eaa2ec284c81ac2d2`（11-27 09:32）。工作区未提交内容包含今天多个阶段，不能全部算成“最近四小时新增”。
- 最近阶段 TS 对照使用实际留存的 snapshot-01（17:48:27）与 snapshot-19（21:17:44），共 15 个生产文件有变化；同时读取当前相对 HEAD 的模型配置、编辑发送、统计和执行显示改动。
- Native 本批导航增量与 HEAD 比较：broker 约净增 620 行；读取了相关 Channel、Runtime、取消、会话归属与测试 helper。没有只看作者报告或 diff 统计。
- 审查分工：A 交叉审 Native；C 交叉审 TS/Host；B 审 UI/投影与验证覆盖；主审复核源代码、Git 基线、原件及发现可达性。各人对自己写过的部分另作标记，不能算独立复审。
- `package.json`、锁文件和运行版本配置本批没有更改；本轮未修改安装后的 DSH 包。

## 必须处理的发现

| 编号 | 优先级、归属 | 问题与影响 | 证据强度 |
|---|---|---|---|
| AR-01 | P1，本批新增能力接线遗漏 | Native 宣告支持新导航，但真实进程通信白名单不接受三个新 RPC。首次提交绑定就能关闭整个 Host，普通聊天也会受影响。 | 确定源码路径；实际同版本运行在首问后断开、无模型轮次。未记录被拒绝的具体管道帧。 |
| AR-02 | P2，本批新增取消分支 | Esc 按整个 SID 退休所有预绑定导航，包括待发消息；Host 接收侧却仍只认 CU 中断。当前轮可能没取消，待发许可先被封。 | 静态调用链已闭合；尚未在真实窗口复现，不能冒称已跑红。 |
| AR-03 | P2，本批新增导航协调 | 在验证来源、URL 和目标之前就结束旧 CU。模型给错一个参数，即使导航零派发，也可能使原任务不能继续纠正。 | 确定调用顺序与状态赋值；尚缺活跃 CU 的完整回归。 |
| AR-04 | P2，HEAD 已存在的显示缺陷 | Native 审批使用策略名 `aegis.browser-control`，执行记录按实际工具名匹配，关联失败；顶部仍显示正在读取，实际正在等用户授权。 | 原始真实日志及未改候选的离线投影重放。审批卡仍存在，不是权限绕过。 |
| AR-05 | P2，HEAD 已存在的显示缺陷 | Host 正常复用本任务已创建标签时返回 `existing-task-tab`，Client 不认识这类回执，持久显示“结果未确认”。 | Host 正式正向返回与实际投影重放；不是新导航回执验证过严。 |

### AR-01：能力广告、协议入口和处理器未一起验

位置：`apps/browser/overlay/chrome/browser/ui/webui/aegis_agent/assistant_native_channel.cc:312`；新广告与处理器在 `assistant_browser_broker.cc:648`、`:2127`。

真实链路为：

```mermaid
flowchart LR
  U[真实侧栏提交] --> T[HTTP 载体]
  T --> B[冻结请求与来源标签]
  B --> N[发送 navigation-bind]
  N --> W[NativeChannel 方法白名单]
  W --> R[Broker 验证并发放导航许可]
  R --> H[官方 DSH 接纳消息与运行模型]
```

当前白名单漏掉 `context/navigation-bind`、`context/navigation`、`context/navigation-end`。Channel 将这些合法新请求判作协议错误，Runtime 随之关闭连接。因为绑定发生在官方接纳消息前，模型尚未开始就能出错。

真实样本 `nv-ds-new2` 已成功就绪并加载侧栏；首问开始到 `host_failed` 相差 91ms。日志只有工作目录来源的 Inbox 事件，没有本次人类输入接纳、`turn/start`、工具或模型输出。源码路径、已构建文件身份与现象吻合；没有证据把这次失败归到 Ollama。

为什么之前没抓到：13 个 Native 用例直接调用 `broker_->HandleRequest`，绕过 C++ Channel；TS framed fixture 使用模拟对端，也不会执行 C++ 白名单。两端分别正确不代表实际接头正确。前轮审查漏查了这层入口，这是交付验证漏项。

收敛方案：保留严格白名单，只登记准确三方法；用真实 framed Channel 证明它们能到处理器，并保留未知方法拒绝的负例。能力广告、方法集、payload 合同和真实载体应作为同一项交付检查。不要放宽 parser，也不要新增替代传输。

### AR-02：预绑定许可不等于当前正在执行的任务

位置：`assistant_browser_broker.cc:563`、`apps/assistant/src/browser/native-client.ts:318`；上游 `assistant_side_panel_view.cc:425`。

新 Native Esc 分支只检查同 SID、未 ended，未检查该 RID 是否正在导航。每个排队消息也有预绑定许可，因此它会扫描并封闭整个会话的许可。TS 中断通知则仍要求 `actionOpened || actionGrantAttempted`，纯导航不会满足；官方 Host 的精确取消可能收不到。

这还会在仅预绑定、没有浏览器动作时消费普通 UI 的 Escape。它是本批新增的行为；不应据此恢复用户已要求移除的聊天 Esc 停止功能。

收敛方案：没有在途浏览器操作时保留普通 UI Escape；有在途操作时只停止其精确 RID，并沿既有通知进入官方 Host 的 current/claimed 判断。不能在 Native 自建 pending 队列，也不能用“把全部待发也取消”掩盖 owner 不清。需要覆盖“当前导航＋同 SID 待发＋停止”及“只有菜单、没有在途动作”两类组合。

### AR-03：本地校验必须在不可恢复的状态变更前

位置：`native-client.ts:587` 先调用 `retireActions`，`:1568` 将旧 CU 标记结束；`native-navigation.ts:78` 此后才完成来源、URL 与 target 的 provider 校验。Host 工具层已有 target 枚举检查；实际可达的模型参数问题是错误 source_id、无法解析或禁止的 URL，不能说所有参数都没有前置校验。

例如同一请求已经观察并填写表单，模型下一步给了错误来源或非法网址。导航会在本地被拒绝，但旧 CU 已退休；`wasUsed` 仍为 false，后续 Host 又按旧执行已结束处理。不是“某个坏网址需要特殊兼容”，而是校验和提交副作用的顺序错误。

收敛方案：先做无副作用的参数、冻结来源与目标范围验证，再停止旧输入并等待 ACK；实际派发前仍重新检查活性。不要因一次本地参数错误，隐式取消整轮任务。增加已运行 CU 的负例，再验证正确参数可继续；不能只断言“没发 navigation RPC”。

### AR-04、AR-05：正式事实被界面重新解释错了

- 审批：`host/action-tools.ts:277` 使用固定策略别名；`client/execution-records.ts:234` 强求工具名相同；`client/transcript.ts:159` 的另一段审批识别只覆盖 Playwright。这是同一个正式审批事实被两条显示路径分别解释。现有受控用例没覆盖 Native 策略别名到执行显示的集成。
- 标签复用：`host/action-tools.ts:329` 返回合法复用回执；`client/execution-records.ts:154` 先要求原生动作字段，后续又只接受 `applied`，使复用落到 unknown。`transcript.ts:410` 再将其升为持久提示。

这两项从 HEAD 已存在，不能归咎于最近四小时新增；但本阶段在修改执行显示，仍需列入收敛范围。方案应是共享、明确地识别正式策略别名和复用回执；不扩大普通 unknown 的成功条件，不把“复用”写成“新建”或“已展示”，不再加一套运行状态。

## 架构、复用与风格判断

| 维度 | 当前判断 | 边界与收敛要求 |
|---|---|---|
| 模型循环、停止、消息队列、压缩 | 仍由 DSH 官方模块负责，没有发现本批另建模型循环或产品消息主库。 | 产品只读官方 Agent/Inbox/持久事件。`hasAcceptedPrompt` 没有本地 accepted-ID 缓存；其新增历史 insertion 语义需留有明确 SDK 版本依据。 |
| 配置与凭据 | 模型目录调用 `host.llm.discoverModels`，保存走官方 settings，密钥走 credentials。 | Ollama Cloud 的容量补充是明确端点、有限请求的提供方元数据适配；不能宣传成“全部零自写”，也不能泛化为按模型名猜容量。 |
| 导航与 DOM 操作 | 拆分有依据：空白页、跨站导航不应伪造 DOM 观察或读取授权。Native 复用 Chromium 的导航和标签管理。 | 私有导航 token、文档读取授权、CU ref 各有不同事实归属；不能为减少字段把它们合并为万能权限。 |
| 事实投影 | 新公开导航回执与私有 Native 合同已分开，执行投影不接收 navigation-bind 私有 token。 | “已创建、已提交、已显示、已读取”必须分别验证。多层边界校验是必要防护；显示规则分散、识别别名不一致则是应收敛的重复。 |
| 传输职责 | 尚有结构债：`server/transport.ts` 参与 prompt 接纳事实查询、浏览器许可转交与退休。 | 这不是第二队列，但已超出纯载体职责。应把完整接纳协调移到 Host 侧的一个明确入口，HTTP 只做参数/身份校验、调用和回包。单纯再加一层空包装无效。 |
| 模块规模 | 相对 HEAD：Native broker 2592→3212 行，NativeClient 1789→1960，app 2140→2160；前两者承担更多生命周期分支。最近阶段 snapshot01→19 的 NativeClient 则是 1835→1960，两个基线不可混用。 | 行数不是缺陷证明。应先固定 owner 和取消规则，再按既有 page-actions 模式局部整理；不做全库重构，不继续在多个钩子里堆近义布尔条件。 |
| 风格统一 | 新导航文件已有明确输入输出，执行控件保持纯显示职责；没有发现新增通用框架依赖。 | 整体还不能称为完全统一：长说明、状态判断和紧凑单行写法较多，理解路径跨多个模块。格式化不能修复 AR-01/02 的职责问题；先修合同与生命周期，再做局部可读性整理。 |

没有证据支持“为了过测故意放宽业务断言”这一动机判断。已保留的 Native 测试前提纠正与旧失败原件也不能直接算偷工减料。**但测试越过了真实入口、前轮交叉审查没抓到这点，是确定的验证不足。**

## 实际验证与限度

| 证据 | 实际结果 | 不能证明的内容 |
|---|---|---|
| 冻结候选 snapshot-19 的既有回归 | 33 个文件、481 项通过；本轮读取证据，没有无理由再跑全套。 | 真实 C++ Channel 和端到端业务可用。 |
| 既有 Native 定向回归 | 13/13 自然退出；读取实际 helper 后确认绕过了 Channel。 | 首条真实消息能被完整接纳。 |
| 新导航 TLA 模型 | 8 个正向配置完成；15 个指定破坏配置触发预期反例。 | 源码等价、协议注册完整、网络或整个 Agent 正确。 |
| 真实 Aegis `nv-ds-new2` | 侧栏就绪，首次提交 Host 断线；没有进入模型轮次。 | 不能记为双模型导航复测通过，也不能算模型能力失败。 |
| 本轮隔离变异检查 | 原投影测试 22/22；仅在隔离副本禁用错误优先后，21 过/1 失败；副本恢复且 hash 相同。 | 仅证明该取消结果负例能发现错误，不是完整变异分数。 |
| 日志与合同的离线投影 | 主审另跑独立脚本：snapshot01/19 均重现真实 Native 审批别名错配；两版本也均重现受控合法标签复用回执的误警，共 4 个合同反例。 | 复用回执是受控正式输入，不冒充真实浏览器运行；均未替代当前真实窗口回归。 |

本轮没有继续改产品代码。后续收敛顺序：AR-01 真实载体 → AR-02/03 取消与校验顺序 → AR-04/05 同源显示事实 → 双模型原短题、多轮组合与用户窗口验收。保持原业务断言，不扩下载、PDF、任意本地文件或新的 Agent 能力。

## 审查原件

- `.artifacts/acceptance-feedback-20261127/r28-architecture-review/independent-native-a.zh-CN.md`
- `.artifacts/acceptance-feedback-20261127/r28-architecture-review/independent-ts-c.zh-CN.md`
- `.artifacts/acceptance-feedback-20261127/r28-architecture-review/independent-ui-tests-b.zh-CN.md`
- `.artifacts/acceptance-feedback-20261127/r28-architecture-review/projection-mutation.json` 与原始/变异日志
- `.artifacts/feedback-research-20261127/nv-ds-new2/` 及 `.artifacts/rcu-nv-ds-new2/Default/AegisAssistant/runtime/`

本报告按已审输入给结论，没有声称穷尽所有 Native 生命周期或整个 Agent。P1 解决前不提交为可验收版本，不用“测试全绿”淡化真实失败。
