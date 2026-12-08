# CU-02 再核对：动作检查超时与通道回执超时

这是修前诊断记录；当时未修改运行中的产品或依赖。后续窄修复及验收另见[已结算错误恢复](CU-02-settled-error-recovery.zh-CN.md)。该问题归现有CU-02，不另造一条重复问题，也不把官方仿真的交互障碍当作网络阻塞排除。

## 已确认的流程

| 谁负责 | 接收什么 | 实际做了什么 | 输出什么 |
| --- | --- | --- | --- |
| MiniWoB官方login-user-popup页面 | 用户聚焦输入框 | 按官方题目逻辑弹出提示，并禁用用户名、密码和提交按钮；取消提示后才重新启用 | 真实页面状态变化。这正是题目要处理的干扰，不是坏网或站点不可用 |
| Playwright MCP | 一次填表或输入请求 | 锁定版默认动作预算5秒；fill_form逐字段await locator.fill。E16 DS t1在密码框disabled的前置检查反复等待，没有进入该密码字段的实际填写 | handler抛TimeoutError，MCP等待handler返回后，给出正式isError工具回执及调用日志 |
| DSH MCP桥接 | 已收到的CallToolResult.isError | 将文本转成普通Error(text) | 工具失败；原来的执行层语义被压平 |
| Aegis Host | 上述工具失败 | actionOutcomeUncertain匹配诊断开头的TimeoutError，设置refused；随后要求无工具终答 | 模型无法再观察弹窗并纠偏，诚实报告未完成 |

本案可确认密码字段卡在派发前检查；此前字段已有执行，值是否留下仍需读页确认。不能把这个结论推广成“所有TimeoutError都没执行”。Playwright也可能在实际动作之后等待时超时，批次也可能部分生效。

E16随后已取得Gemma、DS各3次有效轨迹，六轮均未提交且无奖励，均在字段disabled的动作检查超时后进入Host stopped上下文，结果各0/3。Native均正常、运行时身份一致，不是网络失败。该结论限定本题此版本；模型获得恢复机会后能否完成仍待修后验证。

## 代码与轨迹依据

- 官方题目：`miniwob-upstream/miniwob/html/miniwob/login-user-popup.html`，focus触发showPopup，禁用字段，Cancel解除禁用。
- 锁定Playwright coreBundle：动作默认5秒，fill_form串行await fill；_fill先checkElementStates，再决定是否进入实际填值。BrowserBackend捕获handler错误后返回格式化工具结果。
- DSH：`@deepseek-ai/dsh-mcp-client/lib/index.js`的createExecutor对isError抛Error；client.callTool独立请求超时默认60秒。不能仅凭“5秒/60秒”数字决定能否继续。
- Host：`apps/assistant/src/host/playwright-workspace.ts`的actionOutcomeUncertain及tools/result hook。
- 原始证据：`formal-simulation1/wp-dse16t1.json`、`wp-gme16t1.json`及对应官方session journal。Native正常、运行时身份一致；两轮均未提交、无奖励，计任务未完成，不计外部阻塞。后续三轮结果见官方仿真表。
- [Playwright动作前置检查](https://playwright.dev/docs/actionability)、[MCP工具错误与协议错误的区分](https://ts.sdk.modelcontextprotocol.io/v2/servers/errors)。

## 修复边界

优先寻找执行层已有的可信结果结构，区分已结束的前置检查失败、批次部分生效和派发后状态未确认。正确恢复路径应先取得当前页面证据，后续操作仍走原审批。不得根据题号、控件名称、disabled文字、5000ms或所有isError写特例；不得直接删除全部TimeoutError守卫。

独立审查另查到官方主分支已提供McpToolError/HarnessError分类：MCP_TOOL_ERROR表示收到工具错误回执，MCP_TIMEOUT和MCP_CONNECTION_CLOSED表示在途结果不确定，MCP_SERVER_UNAVAILABLE表示未发送。现用rc.1与查询时已发布rc.5仍把isError压平；stock Provider也没有向Host公开raw callback。可跟进这份[官方错误契约](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/mcp/mcp-client/src/diagnostic.ts)，不自建另一套错误协议。但MCP_TOOL_ERROR本身仍不证明整个Playwright批次没有副作用，不能据此无条件重放。

用户停止、AbortSignal、TOOL_ABORTED、TOOL_OUTCOME_UNKNOWN、关闭/断线、RPC超时、停载未确认等原有边界继续保留。CU-21/26停止后不再派发旧动作的证据不能被这项修复削弱。获得恢复能力后模型能否完成原题尚未知，必须另测，不能从源码推导业务通过。
