# CU-02：已结算的工具错误保留纠偏机会

2026-11-22。修前证据和归因保留在[根因核对](CU-02-action-timeout-reassessment.zh-CN.md)。本次只修工具错误在跨层传递时失去身份，不改题干、模型提示、审批、Provider或Playwright操作代码，不加站点判断。核心机制已验收收口：DS三道原题各3/3，Gemma已取得筛选成功及弹窗误选的不同结果。按用户最新要求，不以所有模型每题3/3作为修复停止条件；后续模型错误继续记表，不为单题追加特例。

## 修复的事实边界

| 谁负责 | 输入 | 处理 | 输出 |
| --- | --- | --- | --- |
| 官方Playwright服务 | 操作请求 | 原handler执行或报错；填表可能已有部分字段生效，点击也可能已派发后才超时 | 正式MCP成功或isError回执 |
| DSH MCP桥接 | 通过协议校验的isError回执 | 保留上游McpToolError/HarnessError身份 | 工具失败及MCP_TOOL_ERROR结构码 |
| Aegis Host | 正式DSH工具失败及本轮撤权信号 | 用户取消、明确结果未知、关闭/断线仍优先终止；已结算的普通错误保留工具 | 模型可重新观察；下一次操作重新走现有审批及文档身份检查 |

MCP_TOOL_ERROR只证明服务回了错误，不证明动作没有副作用，也不证明模型一定会正确纠偏。没有自动重放、自动改参或后台重试；已发生的请求和字段不会回滚。正常超时后的网页异步变化仍需重新观察和核对，不能将正常失败回执描述为“无操作已发送”。

现用DSH rc.1把isError压成普通Error，已发布rc.5在该分支仍如此。采用pnpm管理的窄回补：[固定上游契约](https://github.com/deepseek-ai/deepseek-harness/blob/2e39e70496aa02986ca6a820c5d497e816b69d7e/packages/mcp/mcp-client/src/diagnostic.ts#L46-L80)。仅回补isError身份；rc.1共用HarnessError从现有dsh-llm peer导入，上游新主线已移到dsh-error。没有手改安装目录，没有新传输/执行状态机。实际Provider、回归测试和Native执行器均已核对到同一份正式MCP桥接和同一个HarnessError类。Playwright core SHA256仍为789466f851474b5d821f2807f70ca6d254a4e2286bce2e0bc787d64af82c52cf。

## 已实际验证

| 验证 | 结果及范围 |
| --- | --- |
| 官方构建入口 | TypeScript及产品构建通过；未改浏览器C++，未重编Chromium |
| DSH真实工具管线 | isError转为持久结构码；部分输入后失败仍保留既有变化，随后只读不重放；未收到服务回执的超时仍按未知处理 |
| 错误分类反例 | 用户取消、AbortError、Request/Navigation aborted、TargetClosed、工作区关闭、显式Action outcome unknown保持终止 |
| 真实Chromium派发后超时 | 实际点击已发出一次导航请求才超时；原请求随后到达结果页，读取后请求仍仅一次。只证明读取不自动重发，不证明所有站点异步行为都相同 |
| 相关停止/交接/滚动自动回归 | 三个现有套件24项通过，另新增错误边界3项通过 |
| 正式Native侧栏错误恢复 | c02rec：不存在的目标可纠正；遮挡超时→snapshot→单独批准关闭遮挡→单独批准点击，真实效果一次。另一条通道超时61.337秒后无工具收尾、请求一次 |
| 正式Native侧栏停止 | c02t2/t3/t4三组：Stop前已派发的Enter保留一次；尚未派发为零；取消切页后新任务等旧handler结束，Enter只到原第一张；正常第三张仍可切换 |
| Gemma、DS原题 | DS的E16/M05/M18各3/3；Gemma筛选首轮完成、弹窗前两轮未完成，余轮继续记录。修前修后分表，不将受控模型测试当原题通过 |

侧栏证据使用真实Aegis UI、真实网页与正式DSH日志，但窗口由隔离Profile的headless测试驱动；它不等同手工桌面视觉验收。受控模型仅固定反例顺序，真实模型使用未经提示的原题。

证据目录：`.artifacts/browser-cu-release-bench-20261120/`下`playwright-workspace-pw-ws-c02rec.json`、`playwright-workspace-pw-ws-c02t2.json`至`t4.json`、`cu02-error-boundary.log`；原题保存在`final-acceptance-60-20261121/formal-cu02-after/`。各轮另记Provider实际解析到的MCP桥接路径/前后SHA，避免只验到Playwright core而漏掉本次修复主体。

## 审查及退出条件

独立审查发现并已修正：旧的裸aborted前缀不能被MCP_TOOL_ERROR短路；测试服务器应在启动浏览器前登记清理。其余检查覆盖实际依赖解析、取消优先级、部分生效和真实侧栏分离。

未来官方发行包具备该错误契约且实际Provider解析到它时，删除这份pnpm回补及锁文件hash，再跑同一管线/侧栏正反例。届时还应显式消费官方MCP_TIMEOUT、MCP_CONNECTION_CLOSED：新发行版会改写RPC诊断，不能继续只靠当前rc.1文字。当前未升级其他DSH包，不能把新主线其余分类能力记成已实现。
