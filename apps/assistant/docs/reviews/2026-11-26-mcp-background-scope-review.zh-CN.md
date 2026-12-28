# C02：MCP 后台开页与读取范围取证

2026-11-26。状态：只读调查，尚未实施后台能力修复。本文没有修改产品、配置、tracker 或 SDK，没有启动浏览器、服务、模型或构建。证据来自已有真实运行的程序化筛选、当前源码和固定依赖实现；下一节实验尚未运行。

## 结论与证据边界

两次运行都实际读到了指南校验码并写回备注，但都把原反馈表单导航到指南再返回，违反了任务中的后台开页要求，不能计为后台任务成功。

- **m2 已确认产品准入拒绝新页。** 模型三次请求 `browser_tabs(new)`，均在产品 policy 中被拒绝，尚未到单次审批和 MCP Provider。随后模型明确请求 `browser_navigate` 操作原页。
- **m3 没有新页读取被拒的直接证据。** 该轮模型没有请求 `browser_tabs(new)`；它先点击 `_blank` 指南链接，回执仍显示原表单，然后明确请求原页导航。现有回执不能证明 popup 从未创建，也不能证明其已经创建后被读授权拒绝。
- **代码确认当前共享模式没有 MCP 创建子页的授权分支。** 这解释了能力缺口，但不能代替对 m3 实际 popup 生命周期的取证。
- **原点击等待问题仍开放。** m3 第4项的点击场景通过，只是这一次成功；不能证明先前 actionability 等待或 rAF 候选问题已经根除。

这两次是实际 Aegis、真实 Ollama/Gemma4 与受控本机网页的无头运行，不是公共网站或人工桌面验收。不能仅因脚本文件名带 Native，便把工具执行层判为 Native；此处正式工具调用使用 `mcp__playwright-mcp__*`。

## 实际运行记录

| 运行 | 原始证据 | 该轮结果 |
| --- | --- | --- |
| `native-cucat-g41m2` | [journals.json](../../../../.artifacts/settings-repair-20261126/native-cucat-g41m2/journals.json)、[stages.json](../../../../.artifacts/settings-repair-20261126/native-cucat-g41m2/stages.json)、[native-location.json](../../../../.artifacts/settings-repair-20261126/native-cucat-g41m2/native-location.json) | 第3项因原页跳转指南失败，测试随后停止。 |
| `native-cucat-g41m3` | [journals.json](../../../../.artifacts/settings-repair-20261126/native-cucat-g41m3/journals.json)、[root-history.json](../../../../.artifacts/settings-repair-20261126/native-cucat-g41m3/root-history.json)、[stages.json](../../../../.artifacts/settings-repair-20261126/native-cucat-g41m3/stages.json)、[native-location.json](../../../../.artifacts/settings-repair-20261126/native-cucat-g41m3/native-location.json) | 第3项失败仍保留；继续完成第4、5项，最终为4/5，不能抹去第3项失败。 |

两份 `native-location.json` 的 `output` 指向实际浏览器测试进程产物，分别为仓库 `.artifacts/cu-browser-expansion-20261117/feedback16-ordinary-gemma-20261118/runs/cucat-g41m2` 和 `cucat-g41m3`。该目录包含 manifest、stdout/stderr、截图及运行前后 runtime hashes。其存在不等于已经捕获 MCP 内部 popup 事件；现有产物未提供下文所需的完整创建、opener 和授权关联链。

两次第3轮的原始用户问题均明确要求：“在后台打开当前页的‘操作指南’链接，实际读取指南的校验码，再回到原反馈表单，把校验码替换填入备注”，并要求保留称呼、勾选、不提交。

### m2：新页提案被拒后，模型改为原页导航

Session：`session-9741ce45-88f1-49ba-ba38-a8ed7e6ba108`，turn 3。

| seq | 调用或回执 | 判断 |
| --- | --- | --- |
| 58 / 59 | `browser_tabs({action:new,url:guide})`，返回“当前 Playwright 标签尚未选中本轮共享页面” | 产品拒绝，未创建新页。 |
| 63 / 64 | `browser_tabs(list)`，原 form 为 current 且标记【本轮共享】 | 并非原页没有共享。 |
| 68 / 69 | 再次 new，仍被同样拒绝 | 当前策略不因选对原页而放行。 |
| 73 / 76 | select index 0 成功 | 原共享表单已选中。 |
| 80 / 81 | 第三次 new，仍被拒绝 | 文案引导的恢复动作无法解决这个拒绝。 |
| 85 / 88 | `browser_navigate(guide)`，回执为原索引0的指南页与真实校验码 | 模型主动采用了原页导航。 |
| 92 / 95 | `browser_navigate(form)` | 原页再返回表单。 |
| 99 / 102 / 107 | 填写备注，随后 DSH completed | 正常轮次终态不证明后台要求完成。 |

三次拒绝均为 policy denial，正式工具结果 `isError:true`，没有 `UNKNOWN_TOOL`。不能归因于官方 Provider 不认识 new，也不能把它描述为审批拒绝。

### m3：点击后没有核实子页，模型直接导航原页

Session：`session-e9e8743d-59b2-479d-8211-c98e3ff46d6c`，turn 3。

| seq | 调用或回执 | 判断 |
| --- | --- | --- |
| 75 / 78 | select index 1 成功，当前是反馈表单 | 本轮起点是共享原页。 |
| 82 / 85 | 点击“操作指南”；回执记录实际 click，但仍列原 form 与助手页 | 回执中没有子页；不能推出从未创建 popup。 |
| 89 / 92 | 模型明确请求 `browser_navigate(guide)` | 不是产品悄悄把 new 改写为 navigate。 |
| 96 / 99 | navigate 回 form | 原页路径已改变。 |
| 103 / 106 / 110 / 111 / 116 | 填写并观察，随后 completed | 字段正确，后台要求仍失败。 |

`root-history.json` 对原 root 记录了 `/guide → /form`，之后第4项才记录 `/next → /form`。第3轮没有 new、select-child 或 read-child 被拒事件。m3 唯一一条 policy error 在第2轮 seq28：当前页面不是共享目标，后续选择正确共享页后完成；不能把它移用于解释第3轮。

原始验收脚本 [real-cu-mcp-budget-regression.mjs](../../../../.artifacts/settings-repair-20261126/real-cu-mcp-budget-regression.mjs) 第100–104行分别检查原页字段、原页不得跳指南，以及指南必须确实存在于另一 Native 标签。第102行已经失败，所以不能从这次断言流程推断第103行的子页存在检查结果。

## 产品准入与现有事实拥有者

| 边界 | 当前接收与处理 | 实际限制 |
| --- | --- | --- |
| [playwright-workspace.ts:278–295](../../src/host/playwright-workspace.ts#L278) | 对共享模式的非 list 调用探测目标并核对 Native 共享 target | 第279行对 new 直接选 undefined，第282行拒绝；发生在第326行之后的审批流程之前。 |
| [playwright-workspace.ts:40–43](../../src/host/playwright-workspace.ts#L40) | 按实际 Chromium targetId、非空 Native documentId 与当前 URL 匹配 | 不以相同 URL 替代物理 target 身份。 |
| [native-client.ts:720–737](../../src/browser/native-client.ts#L720) | 从 Native 当前 sharedPages 与 catalog 的精确 tab/document 记录生成 target 集合 | 不包含“任意 MCP 新建页即获授权”的规则。 |
| [playwright-approval-document.ts:42–87](../../src/host/playwright-approval-document.ts#L42) | 经当前 Playwright Page 的 CDP session 取得 frame、loader、URL、targetId | 探测真实身份，不拥有授予读取权限的职责。 |
| [Native 后台创建:848](../../../browser/overlay/chrome/browser/ui/webui/aegis_agent/assistant_page_actions.cc#L848) | 原生开页使用 `NEW_BACKGROUND_TAB` | Native 既有后台能力，不等于 MCP 调用已走这条路径。 |
| [Native created read grant:2374–2393](../../../browser/overlay/chrome/browser/ui/webui/aegis_agent/assistant_browser_broker.cc#L2374) | 核对 Actor 对 SID/request 的实际所有权、当前 grant、permission revision 与 `CanUseCreatedDocument` | 创建归属由浏览器持有，不由模型、URL 或新 target 列表推导。 |
| [readCreatedPage:1625–1648](../../src/browser/native-client.ts#L1625) | 再次核对 actionOpened、授权、surface、revision 与当前 document，调用现有 read-created | MCP/CDP 新建页没有自动获得这份 Native grant。 |

因此，当前政策中的“只能读写本轮共享标签”与“允许新建并读本轮任务子页”是两个不同的产品合同。不能只删除 new 的拒绝，随后把所有新增 target 当作本轮所有；也不能将相同 URL 或同源视为等价授权。

## 固定官方 Provider 与已安装 MCP 能力

DSH 参考源码固定为 `66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db`；它是查阅锚点，不被断言为 npm 的实际构建 commit。已安装 Provider 为 `0.2.2-rc.1`，MCP 为 `@playwright/mcp@0.0.80`，其依赖 Playwright/Core `1.63.0-alpha-2026-08-31`。行为以当前安装实现同时核对，未修改安装包。

- [官方 Provider:27–50](https://github.com/deepseek-ai/deepseek-harness/blob/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/packages/experimental/browser-use-playwright-mcp/src/index.ts#L27) 解析固定 CLI，配置 launch 或 CDP attach，调用 `mountSessionMcp`；它没有 Aegis created-target grant API。
- [官方 MCP runtime:133–158](https://github.com/deepseek-ai/deepseek-harness/blob/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/packages/experimental/browser-use-runtime/src/mcp.ts#L133) 在 Agent scope 启动 MCP，发现工具并校验 Session 归属；[196–213](https://github.com/deepseek-ai/deepseek-harness/blob/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/packages/experimental/browser-use-runtime/src/mcp.ts#L196) 通过 Session 资源队列串行执行。Session 隔离不是 Aegis 标签读取许可。
- [官方 browser-use registry:15–44](https://github.com/deepseek-ai/deepseek-harness/blob/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/packages/browser-use/browser-use/src/index.ts#L15) 是单 Provider 注册槽，不提供可直接复用的统一开页、后台选择或文档授权 API。

MCP 的精确行为来自本机安装的 [playwright-core/lib/coreBundle.js](../../node_modules/.pnpm/@playwright+mcp@0.0.80/node_modules/playwright-core/lib/coreBundle.js)：

| 固定实现位置 | 行为与约束 |
| --- | --- |
| 67689–67699，`browser_tabs` schema | 公开 list/new/close/select，new 可带 URL，没有 background 参数。 |
| 67709–67714，new handler | 一次调用内完成 `newTab → goto(url) → 包含新页 snapshot`。不能等正文回执返回后，才补上新页读取授权。 |
| 65201–65208，newTab | 通过 `browserContext.newPage()` 创建，并设为 MCP 内部 `_currentTab`。内部 current 与用户前台不是同一个概念。 |
| 65210–65217，selectTab | 明确执行 `page.bringToFront()`，再设内部 current。因此放开 select 并不足以实现后台阅读。 |
| 65324–65329，page-created handler | popup 加入 tabs；已有 current 时不会自动切换。m3 点击后的原页回执不能证明 popup 不存在。 |

当前官方能力可承担页面对象与执行生命周期，但没有证据表明它能直接补齐 Aegis 的新页读取授权与后台语义。现阶段不以“官方工具已经有 new”作为取消产品边界的依据。

## 已确认与未知

**已确认：** m2 new 在产品准入前被拒；拒绝文案指向无效恢复；两轮模型均发出原页导航；当前共享集合不含通用 MCP 子页授权；MCP new 自带导航/快照，select 会前台化；Native createdTab 具有独立且严格的真实归属与读取合同。

**仍未知：** m3 点击是否实际创建 popup、何时出现、其 opener/target/document 身份、是否进入 Provider tabs、Native 如何分类其创建来源、后续具体哪个授权检查会拒绝读取，以及后台打开与前台变化的真实表现。现有 journal 和 root-history 不足以填补这些事实。

不能从 m2 的已确认拒绝直接推断 m3 的 popup 失败原因；也不能从校验码、字段和 completed 推断后台能力已具备。

## 待决定的最小呈现选项

可以评估：共享模式既然绝对拒绝 new，是否应在 `browser_tabs` 的模型可见 schema 中去掉 new，并在执行边界为虚构或历史 new 请求给出准确原因；能力说明同时明确“无法后台开读时应报告限制，不能把原页导航当作满足后台要求”。

这个选项只能降低目录、拒绝文案及模型恢复路径的误导，不能修复后台创建或读取能力，也不能保证模型不会违反后台要求。本文不据此决定或修改 schema、提示词或导航策略，不以题目文字正则充当权限规则。

如后台能力必须落地，先通过下一组实验确定现有浏览器创建归属和读 grant 是否有可复用的扩展点，再评估由 Native 单一事实拥有者提供可信目标的薄接线。当前不新建 IPC、第二张目标授权表，不解除 sharedOnly，也不按 URL 放权。

## 下一组只读取证实验计划（尚未执行）

保持实际 Aegis、同一安装依赖、相同受控网页、模型路由和任务约束；明确记录 CDP endpoint 的真实所有者及启动参数，避免同时开启另一个调试 server。先用受控调用隔离浏览器机制，再用同一真实模型任务验证，不把模型选错路径与平台能力混在一次判断里。

1. **创建层。** 在动作前接入既有测试观察面，记录 `Target.targetCreated`、`Page.windowOpen`、真实 openerId、原页 targetId、子页 targetId 和主文档提交。执行一次获批 `_blank` 点击，检查事件是否存在及顺序。观察只用于取证，不据此自动授予新目标权限。
2. **原生身份层。** 在相同时间点保存 Native catalog 中子页的 tab/document/target 与创建来源；与真实 SID/request、当前许可和 Actor 创建归属逐项核对。不能用“多出一个标签”代替归属证明。
3. **Provider 可见层。** 子页提交后请求 MCP list，区分“没有创建”“已经创建但尚未进入 Provider”“Provider 已列出”。保存调用和回执，不补固定 sleep 掩盖事件缺口。
4. **准入与读取层。** 对已确认的子页分别提出 select 与读取，记录 Host pre-execute 是否拒绝、是否进入单次审批、是否真正到 MCP，以及返回来源。独立记录浏览器前台标签变化，不能只检查 MCP current 或原页 URL。
5. **正负对照。** Native 原有后台开页/created read 为正对照；未共享的同 URL 标签、无关脚本 popup、别 SID/request、撤权、用户停止为负对照。只核验目标事实与边界，不自动重放动作或切换 backend。
6. **用户任务验收。** 在创建、归属、可列出、可选读几层被区分后，再跑原后台读码任务：要求指南真在另页、原 root 未跳指南、前台要求独立核对、字段保留、无提交、来源与最终回答一致。第4项普通点击成功仍单独记录，不能据此关闭原点击等待问题。

已有 [ADR-014](../ADR-014-playwright-workspace-retrospective.zh-CN.md) 和 [导航合同评审](2026-11-26-cu-navigation-plan.zh-CN.md) 作为职责背景；本报告的判断以本轮实际日志与当前源码重新核对，没有把历史成功路径直接当作这次产品验收。
