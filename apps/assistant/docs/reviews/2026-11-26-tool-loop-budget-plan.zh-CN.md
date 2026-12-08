# 工具循环有限预算与统一收尾：实施前审查

2026-11-26。状态：症结与扩展点已核，独立审查后按下述边界实施。本次不恢复任意“整轮60秒”截止，也不修改 DSH SDK。

## 已确认事实

| 事实 | 当前源码/日志 |
| --- | --- |
| 实际 MCP 连续任务在反复尝试后没有终态 | `native-cucat-a01/journals.json` turn4：24次调用、23次结果、3次点击超时、24个step/start，120秒测试上限前无turn/end，UNKNOWN_TOOL为0。 |
| 未显式给预算时，旧MCP收尾完全跳过 | `host/playwright-workspace.ts` 的 `stepBudget === undefined || ...` 同时绕过现有上下文余量检查。 |
| 自动CDP endpoint不能正常配置原预算 | `company-model.ts` 和 `host.ts` 都把显式 playwrightStepBudget 与 executable 绑定；实际 Aegis 的 endpoint 来自 Native runtime。 |
| Native也没有通用工具步骤上限 | `browser-context.ts` 只有 retired readback 的封锁/收尾，与MCP实现分散。 |
| 官方循环没有兜底总次数 | 已安装 rc.1 agent-loop 按工具结果继续；repeat-tool-reminder只提醒相邻重复，交替工具可重置；tool timeout管单次调用，不管工具循环。 |
| 不同路由的精确计量能力不同 | 公司提供方走自身精确预检；用户PiAi提供方仍有估算context/maxTokens保护，但不经过公司的WorkspaceWireBudget观察器。不能借用公司tokenize服务处理用户提供方。 |

## 成熟做法与产品取舍

Vercel ToolLoopAgent 用明确的停止条件限制模型步骤，默认20步；文档也区分“模型自然停止”和“停止条件触发”。[官方 loop control](https://ai-sdk.dev/docs/agents/loop-control)。

browser-use 的现行迁移说明采用可配置的 max_steps，并预留最终交付步骤；其默认数值与前者不同，说明不存在统一行业阈值。[官方迁移说明](https://github.com/browser-use/browser-use/blob/main/MIGRATING.md)。

这里复用机制，不引入其他框架。拟定默认20个有工具调用的 DSH step/batch，作为本产品第一版取舍；一次batch可含多个tool call，不把它说成20次点击。它是可用性和成本的有限兜底，不是“连续20次失败”检测，也不证明页面有无业务进展。根据后续真实任务长度再调整，不以固定题目调参。

## 职责与实现边界

1. 一份 agent/官方turn 级公共 finalizer，承担计数、closing位置、无工具收尾、steering及清理。Native/MCP不再分别保存一份同类closing状态；同一scope只能注册一次executor，不能在现有两处分散注册之外再叠第三个。
2. 匹配本Agent、带input.log的非空工具batch按(turn,step)去重，每个有工具提议的官方step仅计一次；成功、失败、拒绝、UNKNOWN_TOOL均消耗额度，换名字/换参数不能重置。普通无工具回答不占用工具批次额度；人工审批等待不受额外钟表截止。
3. 同一机制覆盖 Native、Playwright，也计入同一agent中的搜索/资料等工具。计数不依赖网页授权、RID或工具前缀，无浏览器授权的search-only也不能绕过。普通steering仍可保持同一官方turn；换RID不重置额度，也不强制拆turn。它只约束工具循环，不代替提供方的单次请求超时、重试或真实token计量。
4. 保留现有 Playwright 显式预算的含义；不加设置页、配置别名或模型路由特判。解除endpoint/executable的误耦合。默认与显式override的来源须在代码和测试中清楚。
5. 计数与浏览器事实分开：Native保留授权、导航交接与至多一次readRetiredAction；MCP保留目录、审批、文档校验、结果未知分类。公共finalizer只消费它们已确认的停止/关闭事实，不自行观察页面或猜业务完成。
6. 批次结清达到上限时，下一步最多一个官方无工具closing step（保留SDK原有有界请求重试，不宣称严格一次网络请求）。Native已有readback可把准备好事实的当前step指定为closing；公共机制保留这个扩展点。
7. 必须同时封住describe与实际execute.toolSet。DSH在pre-step前冻结目录，单靠藏schema不够；收尾时模型仍造真实/虚构工具，零派发并抛现有BROWSER_FINAL_TOOL_CALL，由官方Host落error，不再启动denial循环。
8. 第N批完整结清时立即通过已有官方持久消息或Inbox记录预算已用完、额度和已用批次，不能只等下一次请求刷新动态context才入档；后者可能被stop/revoke/预检失败截断。此事实不唤醒旧任务，UI/模型投影复用同一事实。UI用简短明确的“操作达到上限”类状态呈现。正常总结对应的completed只说明轮次结束，不能当业务完成；总结失败沿用官方error。
9. 不手写turn/end，不加第二套会话/取消/重试状态机，不自动重放未知结果，不无声切后端或供应商。停止、撤权及新用户输入的处理仍服从官方Inbox和真实请求所有权。

## 计划验证与关闭条件

| 层级 | 必查行为 |
| --- | --- |
| 受控官方Host/Client | Native/MCP分别重复、交替、连续错误、未知工具；第N批后至多一次无工具总结。 |
| 收尾反例 | 模型强行请求已注册工具/虚构工具：正式拒绝，零副作用，BROWSER_FINAL_TOOL_CALL终态，没有额外generation。 |
| 生命周期 | N-1/N边界、batch多call、下一turn重置、收尾中stop/revoke/steer、正式消息只入档一次，释放原监听器。 |
| 既有机制 | Native retired只读核对仍最多一次；冻结schema迟回不能漏执行；MCP目录与坐标策略、模型提供方边界不变。 |
| 持久化/UI | 预算事实冷重开可追溯；明确未完成，不重复找补；不露内部长指令。 |
| 真实模型 | 使用真实Ollama及实际Aegis跑正常连续任务和受控故障任务。自然完成与预算耗尽分开验收，确认后者清晰停止。 |

原MCP点击actionability/BFCache问题单独排查；预算治理只解决可靠收敛，不把“优雅失败”计成该网页任务成功。前一阶段 Native/Ollama 4/4 正常场景同样不能替代本阶段失控路径验证。


## 独立审查后的补充边界

- Native自己的retirement会abort workspace lifetime，不能因此误取消它原有的一次readback总结。Native先按既有权限取得事实，再指定当前step closing；普通预算关闭下一step，两者相撞只收尾一次。显式用户stop优先，不触发补读取。
- turn-stopping先释放撤权监听，避免正常endActions误杀总结；matching turn/end与Agent dispose清理内存。冷恢复只读已入档预算事实，由SDK关闭未完turn，不恢复旧closing或自动继续生成。
- 不采用experimental上游专用appendPluginRecord。事实的source必须由Host创建，不能显示为用户气泡或内部长指令，复制/导出/历史也应明确处理。
- 验证增加：无浏览器授权search-only、同turn换RID、耗尽后prepareRequest失败、最后一批同时retirement、预算入档后退出。收尾强造工具必须进入真正执行封锁，而不是用UNKNOWN_TOOL天然零派发冒充。

独立审查已读当前方案、SDK合同及对应实现/测试意图，未发现需要修改SDK或另起执行引擎的理由。默认20仍是产品初值，后续以真实任务验收，不是行业标准。
