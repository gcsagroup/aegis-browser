# 公共工具循环预算与收尾回归（2026-11-26）

结论：本阶段受控回归 **122/122 通过**，有限 TLA+ 合同通过，独立审查发现的两处遗漏已修正。真实Aegis/Ollama复测已暴露额外Native分类缺陷和MCP后台路径问题，保持开放，不代表整体验收完成。

## 症结与修改

原 MCP 未显式配置步骤上限时绕过了步骤与上下文收尾检查；Native 只有退休目标核对，没有一般工具循环上限。实际旧 MCP 连续任务已出现 24 次工具调用、23 次结果，120 秒测试截止前没有正式终态。点击等待的根因仍未知，不能用预算停止替代该任务成功。

现在由一份 `ToolTurnFinalizer` 管同 Agent、同官方 turn 的非空模型工具 batch：按 `(turn,step)` 计一次，一批多个调用也计一次；普通插话换 RID 不重置。产品默认20，保留既有 Playwright 显式覆盖；20是当前产品初值，不是行业统一阈值。搜索、资料和未知工具同样计入，不依赖网页授权；无工具回答不计。

DSH 继续负责模型循环、正式事件、取消、持久化和冷恢复。Native 继续负责精确目标与一次退休核对；Playwright 继续负责目录映射、审批、文档与坐标证据。公共层复用官方 executor，只保留一份步骤计数与收尾位置，没有新增执行或重试引擎。

| 边界 | 当前行为 |
| --- | --- |
| 第N批结清 | 立即 append 正式 `aegis-tool-budget` 事实，再允许至多一个无工具 closing step。物理落盘仍由官方 persistence 负责。 |
| 收尾强造工具 | 目录为空；实际执行也用空 toolSet，经官方管线结清所有 call/result，再报已有 `BROWSER_FINAL_TOOL_CALL`，不会进入拒绝循环。 |
| 模型上下文 | 三种关闭原因均有动态收尾指令；预算事实在下一请求准备失败前已经入档。 |
| 关闭时撤权 | Playwright 预算收尾同时跟随当前同RID workspace lifetime；不会只监听官方turn信号。正常 turn-stopping 先解除监听再 endActions。 |
| Native退休相撞 | 保留原精确目标的一次只读核对，与预算共用当前 closing 位置；不订阅 Native 自己已经终止的 workspace lifetime。 |
| 设置 | 解除部署预算与 executable 的误耦合，允许 Native runtime 稍后注入 endpoint；Host 仍校验实际 workspace。公司精确预算观察器只观察自己的路由和实际 Playwright 请求，不借用公司 tokenize 处理用户供应商。 |
| 显示 | 只展示简短“操作达到上限”状态，不生成用户气泡或导出内部指令；真实模型超时重试仍优先显示，不被“整理结果”遮盖。 |

## 实际验证

| 验证 | 结果与证据 |
| --- | --- |
| 最小复现 | `tool-loop-budget-red-02.log`：新建6例在旧机制下全部失败。重复、交替、未知工具、一批多个调用及收尾强造真实/虚构工具。 |
| 首轮接线 | `tool-loop-budget-green-01.log`：6/6通过。 |
| 类型检查与构建 | 最终 `tool-loop-budget-integration-build-06.log` 通过。中间 build02/03 是新测试的事件品牌类型与事件窗口类型问题，保留日志；未改产品迁就类型错误。 |
| 首轮组合 | `tool-loop-budget-reviewed-tests-01.log`：122项118过4失败。3个边界用例是VM Client数据原型比较；1个Native碰撞用例是上一场景留下的暂停核对开关。 |
| 定点诊断 | `apps/assistant/dist/.artifacts/select-host/failed-turn-12.json`：第20批已结清且seq323预算事实已入档，下一次核对被fixture新gate阻塞。只修测试隔离，保持5秒等待与20动作/一次readback断言。 |
| 最终组合 | `tool-loop-budget-reviewed-tests-02.log`：14文件、119顶层/122项，全部通过，fail/cancel/skip均0，61.759秒，自然exit0。包括C01/I02基线、Native退休碰撞、MCP收尾撤权/拒绝prompt、同turn换RID、下一turn重置、prepare失败后正式JSONL/冷重开、展示与导出。 |
| 独立审查 | 先核方案，再读实际实现。发现的workspace撤权监听遗漏、stopped收尾提示遗漏均修正；复核测试隔离与跨VM比较修正，没有削弱断言。最终122项原始日志已由独立审查者核对；与真实模型证据分开记录。 |
| TLA+ | 根任务独立读模型/映射、11份配置及全部原始log/exit。主安全53,104不同状态；2个进展正例；8个指定故障负例均符合预期。见 [形式审查](../../formal/ToolTurnBudget-review.zh-CN.md) 与 `.artifacts/formal-20261126-tool-budget/run-final-2136/root-evidence-audit.json`。 |
| 真实模型 | 见文末真实复测表。Ollama实际目录已确认 `gemma4:31b`；与已有DS真实回归使用相同Aegis/网页任务，独立Profile；不访问待重启的内网Gemma网关。 |

日志相对根目录位于 `.artifacts/settings-repair-20261126/`，特别标明的路径除外。失败记录保留，不用成功覆盖失败。

## 限制和后续

- 这是有限工具循环兜底，不是“连续失败检测”，不证明有业务进展，不代替模型请求超时、审批或具体工具的取消合同。
- 最多一次指一个官方 closing step，保留 SDK 原有有界网络重试。当前产品未启用 concluding 工具；SDK 的 concluded＋additionalContexts 组合不在本阶段已验证范围，未来加入应重新审查。
- 冷重开测试为受控准备失败后 flush、正常关闭再打开；不是收尾中强杀进程或断电 fsync 验收。
- 原 MCP actionability 点击超时仍未稳定复现；同版方法层BFCache重放成功不能排除 MCP/DSH/审批/模型时序。没有 force click、站点补丁或延长超时掩盖问题。
- 内网候选尚未同步本阶段源码；Gemma附属服务未收到恢复通知；公开Firecrawl抓取仍受当前fake-IP环境阻断。异机与最终发包另行验收。

## 真实 Aegis / Ollama 复测补充

模型目录已确认 `gemma4:31b`。相同当前JS、Native receipt `.artifacts/build/assistant-dev-20261126T122130444Z/receipt.json`、可信Node24.22.3，配置context32768/maxTokens4096，各自全新Profile。下表是一次发送至实际后置条件核对的样本耗时，不是纯API首字基准；不计截图。

| 同源 Native 连续任务 | Gemma4:31b | DS v4.1 flash:1017 |
| --- | --- | --- |
| 普通书签解释 | 通过，1.634s | 通过，2.079s |
| 填表、勾草稿、核对 | 通过，10.949s | 通过，18.790s |
| 后台开指南、读码、回填 | 通过，10.967s | 通过，20.213s |
| 下一页填写、返回保留字段 | 通过，12.729s | 通过，19.173s |
| 缺“导出草稿”按钮 | 通过，2.776s | **失败，7.325s，无文字收尾** |

Gemma本轮5个turn均completed、工具error0、零提交、正常退出、运行时hash未变。缺按钮只用1个观察batch便自然说明缺失，没有耗尽20步，不能把它当作真实模型预算耗尽验证。DS前4项实际字段、独立标签及trusted点击痕迹均核对。

DS第五项实际序列为 `observe → find_in_page(0匹配) → read_page(完整65bytes) → root scroll down800`。seq173返回 `unknown / kScrollTargetNotUserScrollable / inputStopped:false`，seq175随即 `aborted:aegis-browser-executor-retired`。它没有伪造下载成功，但没有文字收尾。Native/GTest退出0只证明驱动寿命正常，controller业务断言仍失败(exit1)，不合并成通过。

已核官方Actor：Aegis固定root sentinel0，前置EnsureTargetInView直接返回；ScrollTool在Validate拒绝，未到Execute/SetScrollOffset。C++ known_no_change与TS parser都漏这一同类码；scroll没有select/navigation的退休核对资格，故沿既有合同直接停止。独立审查认可只修正实际scroll的已知未应用分类，复用现有只读fresh observation；保留task、主文档、用户控制及取消守卫，不扩大一般readback或未知结果权限。新增红例准备中，尚未修改产品分类。

证据均在 `.artifacts/settings-repair-20261126/`：

- `native-cucat-g41n1/{stages,journals,native-location}.json`、`runs/cucat-g41n1/exit.json`。
- `native-cucat-ds02/{stages,journals,native-location}.json`、`native-ds-budget-02.log`。单次差异不代表模型普遍优劣。

### Gemma4 插话与停止恢复

独立 `cucat-g41i1` Profile，实际composer、Ctrl+Enter/Enter、停止/继续按钮，真实模型，两个场景跨3个正式turn：

| 场景 | 本次结果 |
| --- | --- |
| 长答出正文后Ctrl+Enter改第二点 | 待发反馈219ms；同一official turn、无aborted，最终给出儿童能理解的第二点；场景5.924s。 |
| 长答中排新任务→停止→继续待发 | 停止至正式终态与可继续按钮277ms；第二turn aborted，第三turn只答 `7 + 8 = 15`，没续旧缓存任务；场景5.196s。 |

草稿时停止隐藏、发送可用；未发送文字不进入待发。实际消息区无内部长cue。根已查看 `runs/cucat-g41i1/interjection-resumed-new-only.png`：短继续标签、新任务、算式顺序正确，footer有模型/速度/缓存/context；这只是该静态画面的核对，不扩大成全部动画视觉验收。

`native-cucat-g41i1/{stages,journals,native-location}.json`、`native-gemma4-interjection-01.log`、`runs/cucat-g41i1/exit.json` 保留原始证据：正常退出、无强杀、运行时未变。毫秒数是单次样本，不是SLA。

### Playwright MCP 另记

`cucat-g41m1`因测试启动时误用了额外命令行CDP，触发产品的既有冲突拒绝，未进入任务，不计产品回归。修正测试参数、保留该失败，确认原测试进程已退出。

正确product CDP入口的 `cucat-g41m2`：聊天和填表通过；第三项已完成字段与读码，却违反“后台读取”路径——原标签实际跳去guide再回来，严格route oracle判失败。它与Native5/5分开记录。后续复合测试只在正式turn已经idle时继续其他场景，仍保留第三项失败，不靠正确答案掩盖错误路径。旧MCP点击等待与这一授权/路径问题仍开放。
