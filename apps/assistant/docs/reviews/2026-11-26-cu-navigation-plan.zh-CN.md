# CU 导航、工具目录与目标访问统一方案（只读草案）

日期：2026-11-26。状态：供主任务评审，未实施、未测试。本轮只读当前代码、指定用户 journal 与官方源码/文档，没有调用模型、启动浏览器或修改产品/依赖；不修改已完成的统计调研文档。

## 结论

建议继续由 DSH 拥有执行循环、正式工具目录/结果和终态，Aegis Native 拥有 Profile/窗口/标签/真实文档、用户授权、实际导航与停止回执。需要统一两组目前耦合过紧的条件：

1. **运行时支持某工具**与**当前已观察、可执行某动作**分开。目录公布运行时确实支持的能力；执行入口再验证观察、授权、文档和停止状态，返回可纠正的前置条件结果。不要仅因还没有观察，就把已支持的导航/开页工具从目录消失，最后只让模型收到 `UNKNOWN_TOOL`。
2. **允许去目标地址**与**允许将目标正文/控件/截图交给模型**分开。跨站导航可以在明确的任务导航许可下执行；新文档不继承旧页读取 grant。创建标签、提交导航、目标可读、新观察、用户目标完成是不同事实。

这不是把 `sameOriginDestination` 删除或把 Playwright 工具箱整体换进产品。Host、Native PagePolicy、回执解析、catalog/source 刷新、创建页读取等多处都已有同源假设，须以一个明确的任务目标合同整体调整，保留现有取消/撤权/一次性引用与真实身份校验。

## 当前证据：21 次错误发生在哪一步

只读取指定 journal 的工具/目录/错误元数据，没有在本文复制个人对话正文、目标网址或原始页面内容。文件为主任务指定的 `.artifacts/profiles/assistant-user-20261126/.../session-d4ca2d49-f6dc-4334-a2df-711d285e4cac/session.v4.jsonl`，共 238 条记录。

| 事实 | 独立核对结果 |
| --- | --- |
| 正式错误字段 | `tool/result.data.error.code === UNKNOWN_TOOL`，共 21 次 |
| 按 turn | turn 3：10 次；turn 6：10 次；turn 7：1 次 |
| 调用名 | `browser_open_tab` 19 次，`browser_navigate` 2 次 |
| 对照当时目录 | 21 次名称均未在各自最近的 `request/header.header.tools` 中提供 |
| turn 3 | header seq 39/46 有 `browser_observe` 等工具，但无 open/navigate；调用没有先获得本轮观察 |
| turn 6/7 | 最近 header seq 119 无 `browser_*`；不能仅凭此推断为什么该轮没有 Native 能力，需要同一运行的 Native/provider 日志才能进一步归因 |
| turn 8 | seq 194 调用 `browser_observe(tab-8)`，seq 197 返回 `observed`、有效 ref、185 nodes；seq 200 目录随后包含 action / open / navigate |
| 参数问题 | 19 次 open 调用仅含 url，而当前 Native 工具定义还要求 source_id；修复目录之后仍需面对参数/能力合同，不能悄悄以当前标签补 source_id |
| turn 终态 | turn 3/6/7 日志为 `completed`；这说明 DSH 结束该轮，不证明导航或用户目标完成 |

**确定的直接失败点**是 DSH 工具解析：这些调用没有到 Native 执行。它们不是“跨源地址被 Native 拒绝”的证据。另一个从代码独立确认的能力限制才是同源导航。不能把两者合并成单一根因，也不能据此判定换模型便能修复机制。

本轮未按要求重新运行红绿复现，因此以上是 journal 序列与源码合同核对，不是已验证修复。

## 当前职责与门控链

代码读取时：分支 `codex/assistant-foundation`、HEAD `032a05dd223c74200e94becb8a696bd17ab67436`，工作区既有 dirty 保留。DSH 安装版 `0.2.2-rc.1`；官方参考源码固定 `66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db`，不能把其 release tag 当 npm build provenance。行为同时核对 installed 类型/实现。

| 层 | 现在接收/处理/输出 | 已确认边界 |
| --- | --- | --- |
| DSH tools/agent-loop | `tools.resolve()` 冻结当步 admitted set，再 assemble，再 `agent/pre-step`；调用只可执行这个 set 内的定义 | `when=false` 同时从 schema 与 dispatch 排除；即使同批次先 observe，不能让当步原本不存在的 open 事后获得准入。不是 DSH bug，不应 patch SDK |
| `host/action-tools.ts` | 按当前 claimed request、provider 可用性注册工具；generic action/open/navigate/enter 的 admission 依赖当前观察 | `hasCurrentObservation` 绑定 request + frozen sources + observed documents + navigation 非 pending；不是全站通用浏览器能力目录 |
| Host browser-context | 组装当前 sources/能力/读取指引，pre-step 按正式导航握手更新来源、必要时新观察 | 当前指引明确同源目标与先 observe；能力关闭时仍可能留有历史工具记录，需显式提供“此刻不可用”的事实，而不是让模型用历史当目录 |
| `browser/native-client.ts` | 每动作核对 binding、surface、读取/source revision、permission epoch；解析真实回执；导航后 capture 新上下文再重新开原逻辑 request | 已有严密的 late reply / cancel / revoke 防复活握手，应复用；跨站不能只改 Host URL 检查 |
| Native broker / PageActions | 校验真实 Profile、窗口、tab、document/RFH 与授权；Actor 执行；发布 createdTab/navigation/stop 事实 | open-tab/navigate/history/点击新页含同源检查；createdTabId 不是可读授权 |
| Registry / read grant | 共享选源与 exact document grant 分离；创建页读需要任务归属、当前 grant、permission revision 与 Native created-document 身份 | 必须保留；不把稳定 tabId、同 URL 或任务创建来源当作新文档正文许可 |

关键当前源码：`apps/assistant/src/host/action-tools.ts:176,235,512,549,610,625`；`host/browser-context.ts:244,297,396,499`；`browser/native-client.ts:739,1118,1204,1489`；`browser/actions.ts:105` 的回执 URL 校验；Native `assistant_page_actions.cc:70,321,745,819,1213,1283,2003,2025` 与 `assistant_browser_broker.cc:978,1675,1820,2374`。

其中 PageActions 的 explicit navigate/open-tab 及 anchor `_blank` 创建都检查 opener origin；approved POST redirect 仅接受受限同源 303 单跳，history 还检查 GET-only。Host 的 parser 对 click-created URL 也有同源约束。跨站扩展必须同时审这些入口，而不是不断给网站加例外。

## 成熟实现能直接复用什么

### DSH 官方 browser-use / Playwright provider

官方 `dsh-browser-use` **只是单 provider 注册槽**，不提供统一操作 API，也不替 Aegis 判断可读页或导航权限。`experimental-browser-use-playwright-mcp` 通过同版 shared runtime 与 MCP client，把固定 `@playwright/mcp@0.0.80` 的工具供给每个 live Session：

- 在 `agent/created` 等待连接/发现完成后才允许 queued input 运行；Session 级串行队列，跨 turn 复用；attach 只允许一个 Session 占有，释放前等待 owned work。
- MCP catalog 先 fetch / 校验完整下一代，再换注册；失败保留上一代或整代回滚，不展示半份目录。工具名称/描述/schema 来自 provider；不会依据“上一轮观察是否存在”把本来支持的 goto/new-tab 定义随意隐藏。
- 结果、截图和错误仍经正常 DSH tool pipeline / session journal；取消不撤销已经到浏览器的动作。上游 provider 不替 Aegis 的 Native grant 提供授权。

直接复用 DSH 的正式工具/审批/事件/生命周期；借鉴 provider 初始化、完整目录、Session 串行与等待清理。当前 Aegis 已有的 Playwright workspace policy 还独立做共享 target identity、schema 预检、审批后文档复核与未知结果停止，不能以“官方 provider”名义绕掉。当前阶段保持 Chromium Native 主执行层，不自动切 backend、不新开外部浏览器、不新增第二个 Agent loop。

固定源码：[browser-use service](https://github.com/deepseek-ai/deepseek-harness/blob/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/packages/browser-use/browser-use/src/index.ts)、[Playwright provider](https://github.com/deepseek-ai/deepseek-harness/blob/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/packages/experimental/browser-use-playwright-mcp/src/index.ts)、[runtime MCP lifecycle](https://github.com/deepseek-ai/deepseek-harness/blob/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/packages/experimental/browser-use-runtime/src/mcp.ts)、[Session resource queue](https://github.com/deepseek-ai/deepseek-harness/blob/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/packages/experimental/browser-use-runtime/src/index.ts)、[MCP tool synchronization](https://github.com/deepseek-ai/deepseek-harness/blob/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/packages/mcp/mcp-client/src/tools.ts)、[DSH frozen step admission](https://github.com/deepseek-ai/deepseek-harness/blob/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/packages/core/agent-loop/src/agent.ts#L283)。

### 已存在的官方错误/调用策略：可复用，但各自边界不同

已核对完整固定 rc.1 `guard/`、core tools/agent-loop/session、base profile，并向官方 npm 下载同版 policy tarball 校验 SHA-512、读取发布 `.d.ts`。没有安装、执行或修改这些包。

| 真实包/公开合同 | 实际行为与导出 | 能否解决连续 UNKNOWN_TOOL |
| --- | --- | --- |
| `@deepseek-ai/dsh-repeat-tool-reminder@0.2.2-rc.1` | 包根实际导出 `name`、`Config`、`apply`；配置为 thresholds（默认3/5/8）、include/exclude 工具名通配、argumentsPreviewChars。按 live Agent 的“工具名+完整规范化参数”记录连续重复，在 `tools/post-execute` 用 `additionalContexts` 增加署名提醒，保留原错误/结果；用户新消息重置 | 可覆盖一部分 exact-repeat，包括正常归一化到 post-execute 的 unknown/deny；**只有建议，没有veto/强制停止，也不是连续错误次数预算**。换URL或参数会打断重复链，换工具也会重置 |
| `@deepseek-ai/dsh-tool-call-timeout-policy@0.2.2-rc.1` | 包根实际导出 `TOOL_TIMEOUT`、`name`、`inject`、`apply`；在 `tools/execute` 读取正式 ToolDefinition.timeoutMs，组合 signal、等待实现真正静止，再映射自有超时结果 | 处理挂起的单次合作式调用，不约束调用次数。UNKNOWN_TOOL没有定义/timeoutMs，直接delegate，快速错误循环根本不会消耗这个超时 |
| `@deepseek-ai/dsh-agent-loop` 的 `maxParallelToolCalls` | 正式 Config / public service：每步同时在途的 parallel-safe 工具调用上限 | 并发度不是总调用预算、最大step或连续错误阈值，不能调小后宣称解决循环 |
| `@deepseek-ai/dsh-session` 的 `ToolCallRecovery` | 包根公开值导出；从已提交events追踪尚无结果的tool call，补 `TOOL_NOT_STARTED` / `TOOL_OUTCOME_UNKNOWN` 保守结果，平衡中断/crash/fork日志 | 不是重试器，不会重发工具，也不识别已经有 UNKNOWN_TOOL 结果的无进展循环 |
| `@deepseek-ai/dsh-agent` 的 `PreStepDecision` | 根公开类型为 `enter` / `reject`；官方 driver 对 reject 结束该轮为 blocked | 可以承载另行评审的最小收敛policy，但**本身不计算失败预算**，不能称内置连续错误guard |
| `@deepseek-ai/dsh-llm-retry` | 官方 provider-routed model-request recovery policy，处理请求错误与provider retryPolicy | 不是工具失败重放或目录恢复，不能把UNKNOWN_TOOL塞进LLM请求重试来掩盖目录问题 |

官方 base 的 `cordis.patch.yml` 默认启用 timeout-policy 与 repeat-tool-reminder；Aegis 是显式小图，不继承完整base。已核对当前 `apps/assistant/package.json` / lock / `host.ts`，没有这两个policy，不能说“DSH默认有所以Aegis正在用”。`timeout-policy` 源注释残留的 `dsh-timeout-guard` 是重命名建议，不是本次确认存在的发布包名，方案不使用该名字。

在已检查的 rc.1 core loop Config 和 guard 家族中，**没有发现现成、公开可配置的连续工具错误硬预算 / 总工具调用次数预算**。不能将 jobs 的唤醒次数、maxParallelToolCalls、maxTokens 或工具timeout当作等价能力。Aegis `playwright-workspace.ts` 已有产品层 step/context预算与正式收尾，属于当前workspace适配，不是官方通用插件，也没有作用于这次Native UNKNOWN_TOOL序列；可借鉴其官方hook/取消接线，不扩成新执行器。

对本journal的适用性也已做不输出参数的计数：turn3的最长完全相同连续调用为7，turn6为1；journal没有 repeat-tool-reminder 来源记录。因此官方提醒值得优先评估复用，但不能承诺它会截住turn6这类参数变化的10次失败，更不能说提醒本身已提供硬收敛。

建议顺序：先修目录与前置合同；在明确授权的后续实现中评估同版官方 repeat-tool-reminder 作为通用提醒（原错误保留、参数预览不泄露URL凭据/隐私）；如需挂起调用timeout，仅在真实合作式工具声明预算并保留Native停止ACK合同后接入官方timeout-policy。剩余“同一能力版本、同一类不可用调用”的硬收敛才是 D4 的产品小policy提案，不伪装成现成官方包，也不为21次日志新增站点/参数特例。

出处：[repeat npm rc.1](https://registry.npmjs.org/@deepseek-ai/dsh-repeat-tool-reminder/0.2.2-rc.1)、[repeat实现与公开Config](https://github.com/deepseek-ai/deepseek-harness/blob/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/packages/guard/repeat-tool-reminder/src/index.ts)、[timeout npm rc.1](https://registry.npmjs.org/@deepseek-ai/dsh-tool-call-timeout-policy/0.2.2-rc.1)、[timeout实现](https://github.com/deepseek-ai/deepseek-harness/blob/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/packages/guard/timeout-policy/src/index.ts)、[base装配](https://github.com/deepseek-ai/deepseek-harness/blob/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/packages/bundle/base/cordis.patch.yml)、[ToolCallRecovery公开导出](https://github.com/deepseek-ai/deepseek-harness/blob/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/packages/core/session/src/index.ts)、[恢复实现](https://github.com/deepseek-ai/deepseek-harness/blob/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/packages/core/session/src/repair.ts)、[Agent loop Config](https://github.com/deepseek-ai/deepseek-harness/blob/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/packages/core/agent-loop/src/index.ts)。
### Playwright / Browser Use / Chromium

- Playwright 用独立 Page 对象表示 tab/popup，预先订阅 page/popup 事件再触发动作，因果关联实际新页面；不靠“当前前台”或猜新增第几页。其 actionability 校验与重试 locators 可借鉴，但点击可执行不等于业务成功，也不能把 Playwright locator 重解析直接替代 Aegis 的一次性 ref。[Pages](https://playwright.dev/docs/pages)、[Auto-waiting](https://playwright.dev/docs/actionability)
- Playwright 区分 navigation commit 与 loading；URL 或 load 完成仍不能证明 hydration/业务结果。采用实际 commit、目标身份和内容后置条件，不为观察补固定 sleep 或网络空闲猜测。[Navigations](https://playwright.dev/docs/navigations)
- 当前 Browser Use 文档把域名导航限制与 secret 的域范围分开，并说明自有 Chrome/连接模式的拦截覆盖不同；它不覆盖全部子资源或任意联网。可借鉴“入口检查+浏览器事件再核验”和范围声明，不能把它的全 tab reset 复制到用户正在用的 Aegis，也不能声称域名名单就是读取隔离。[Domains](https://docs.browser-use.com/open-source/domains)
- Playwright MCP 当前官方明确 origins 选项不是安全边界，且不覆盖 redirects；不能据此为 Aegis 增加跨站正文自动访问。[官方配置说明](https://github.com/microsoft/playwright.dev/blob/main/mcp/configuration/options.mdx)
- Chromium 导航本来可跨 security context；有 beforeunload、redirect、下载/204、不提交、同文档与多条并发 NavigationRequest。复用 NavigationHandle/实际 document 生命周期，不用 cancel+重新打开模拟 redirect。[Life of a Navigation](https://chromium.googlesource.com/chromium/src/+/main/docs/navigation.md)、[Navigation Concepts](https://chromium.googlesource.com/chromium/src/+/main/docs/navigation_concepts.md)

以上教程在 2026-11-26 读取，语义参考不等于当前固定 Chromium/Playwright binary 已具备全部最新版行为；需要按项目现有版本验证，未升级依赖。

## 方案中的四项决定（均为待评审）

### D1：能力目录稳定，执行前置条件可解释

目录只由 provider 生命周期、Native feature/version、合法 Session/surface 和正式安全范围决定；DOM 观察是否存在、ref 是否已消费、加载是否结束，是执行前置条件。已支持的工具在执行时返回真实 `observation-required` / `not-shared` / `invalid-target` 等，而不是先隐藏工具再产生无法指路的 UNKNOWN_TOOL。

DOM click/fill/select 等继续要求目标同一次最新观察，不降低 Native gate。明确 URL 的 navigate / open-tab 不依赖 DOM node/ref，应依赖正确的任务/窗口目标与导航许可；不应为开一个 URL 强制读取当前页面控件。没有可共享起始页时若要提供开 URL 能力，应以正式 browser-level 导航合同表达；不能偷偷取用户当前 tab 补 source_id。

普通纯聊天不因此创建 Actor task、读取页面或询问权限。运行时完全没有 CU 时，不装假工具；上下文明确列当前能力缺失、历史工具名不可沿用。能力变化依既有 DSH request header/tool-update 机制在**下一步**发布；不在本步修改 frozen toolSet。

权衡：schema 可能比“当前立刻能执行的工具”略多，但前置条件明确且不越权，减少目录抖动/旧历史工具误用。已有能力门禁不能只删掉 `when`：须把它们有序放在真实执行边界并验证没有隐式补参、旧 ref 或许可复活。

### D2：导航目标与内容访问授权分离

继续使用现有 task/session CU permission；其中记录用户实际批准的导航范围（明确目标 URL / origin 或 task 范围），不靠页面文字、Skill、模型承诺授予。HTTP(S)、凭据 URL、特殊/内部页面、Profile/窗口/无痕等原有检查保留。目标来源于用户地址、搜索或已读链接只是候选，不自动成为读取许可。

授权后的跨站开页/导航只可以先返回 Native 已确认的标签/导航身份和有限回执。新文档访问另走既有共享/任务选源 UI 与 exact read grant；用户可明确把新目标纳入任务读取范围，随后每次真实 document/permission revision 变化重新核验。不要把跨站后第一次 capture 本身当“征得新授权”：**必须在 capture/截图/APC 发送前先建立访问许可**。

原同源路径可继续复用已允许的受控 handoff；跨源到达 B、再跳 C 时，不能把 A 的正文权限扩成 B/C。用户已有 tab、任务新建 tab、其他窗口 linked source 分清：创建 provenance 只表示谁创建，不能替代分享决定。读权限和操作许可也不互相替代；表单最终提交仍单独确认。

权衡：跨站可以真实到达，但可能停在“已打开，等待纳入任务范围”而不读内容。产品须给清楚的一次任务范围确认，避免每个 DOM 动作审批；不能为了流畅隐式分享全 Profile。

### D3：Native 负责一个物理导航事实，Host 只投影

复用现有 source/session/request、DSH callId、permission epoch、停止 ACK、NavigationHandle 与创建页 provenance。导航/开页在派发前挂好因果观察，回执分清 started、实际 committed document / createdTabId、loading、read-access、inputStopped、unknown。若需增加跨站 capability/字段，按现有 Native 版本协商显式新增；Host 与 parser 不以旧版同源合同猜新字段。

沿现有 `context/action-context-changed` 与 `refreshActionContext` 的双向校验接续：停止旧输入 → 失效旧 ref/读 grant → 验证真实提交与任务许可 → 新目标访问获准后 capture → 新观察。新 URL 同时出现在当前页/新 tab/重定向中不能证明正确归属；tabId、documentId、origin、navigation/call 关系与 permission revision 一起核对。

结果未知时用既有请求/Native 事实查收据；仅有相同 URL 的 tab 不能证明它由本次调用创建。不自动再 open/goto，不重发可能 POST 的 navigation，不重放点击，不擅自关闭用户页“回滚”。beforeunload、认证/支付、下载、crash 等保留实际状态并交还用户。

### D4：失败通过正式 DSH 循环收敛

优先评估上节已确认的官方 repeat-tool-reminder；下面硬收敛部分是仍需评审的产品policy，不是已经存在的官方预算插件。利用公开 `tools/result` 观察最终冻结错误，补充指导应优先使用正式 `PostToolDecision.additionalContexts`，保留原 tool/result、isError/code；`agent/pre-step` 提供当前可信能力事实。不改 SDK、不假造成功工具回执、不自己 append turn/end。

同一正式 turn、同一工具、同一能力/文档版本下：首次前置失败只给一个可执行的纠正路径；只有观察成功、目标授权完成或真实能力 generation 改变才重新开放对应决策。若下一批仍**全部**是同一批不可用浏览器调用、没有新的观察/许可/目录或其他成功进展，应在正式下一 pre-step 采用已有 reject 合同结束为 `blocked`，并显示精确原因，防止再耗十轮。混合任务仍有其他工具取得进展时不无差别结束；该 guard 只记录恢复预算，不负责执行或判断网页业务完成。具体阈值与 mixed-batch 行为需在实现前用受控用例锁定。

`UNKNOWN_TOOL` 不应触发自动观察、授权、换工具名/补参数或更换 backend；这些都会将失败悄悄转换成未请求的动作。真正不支持/无权访问时，产品应报告未执行与缺失前置条件，不先承诺已经能打开。DSH `completed` 也只表示循环结束，任务完成需独立证据。

## 预期统一流程

```mermaid
sequenceDiagram
  participant M as 模型 / DSH正式step
  participant H as Host工具适配
  participant N as Native Broker / Actor
  participant U as 用户 / 现有共享UI
  M->>H: 用当前目录提出操作
  H->>N: 校验任务目标与前置条件
  alt DOM动作缺观察
    N-->>M: observation-required（未派发）
    M->>H: browser_observe 合法目标
    H->>N: 读取/操作许可与实际文档核验
    N-->>M: 新观察和一次性ref
  else 明确URL导航或开标签
    H->>U: 现有DSH审批（范围未授权时）
    U-->>N: 精确任务导航许可
    H->>N: 按当前任务与call派发一次
    N-->>H: 实际提交/创建/停止回执
    alt 新目标无正文访问许可
      H-->>M: 已打开但未读，需纳入任务范围
      U->>N: 明确共享新目标/任务范围
    end
    H->>N: 验证新文档grant后读取/观察
    N-->>M: 新目标证据与新ref
  end
  M->>H: 对照页面后置条件确认结果
  H-->>M: 区分派发成功、网页结果与业务完成
```

## 失败分类与允许的下一步

| 当前结果 | 是否可能已产生页面副作用 | 下一步 |
| --- | --- | --- |
| UNKNOWN_TOOL / schema 无效 | 无对应工具 body/Native 动作 | 提供当前目录/参数事实；最多一次纠正机会；同版本重复失败收敛，不调用别名替它执行 |
| observation-required / invalid-target | Native 明确派发前拒绝 | 同目标重新观察或选真实目标；不复用旧 ref，不自动重放原动作 |
| not-shared / 许可缺失 | 没有新内容访问权 | 通过现有 UI 显式选源/批准范围；普通聊天可继续，拒绝后不重复询问 |
| unsupported destination / 跨站未授权 | 导航前可确认未派发时无；若点击已到页面，按实际回执 | 说明该目标不可执行；不改成另一站或悄悄沿用旧读许可 |
| createdTabId / committed | 物理页已创建/提交 | 不重复开页；核实加载及内容访问，再观察；不直接宣布完成 |
| document-changed + inputStopped | 旧动作可能已完成 | 走现有授权/文档握手，废弃旧 ref；只有新访问许可有效才 capture |
| timeout / unknown / 停止未确认 | 可能已执行，结果未知 | 封住后续写入，查同 call 的真实 Native 状态或交还用户；不重发/回滚 |
| 用户撤权、取消、接管或目标移窗/关闭 | 既有动作可能已发生 | 保留实际结果，停止门等待原目标 ACK；迟到成功不恢复权限 |
| 业务后置条件缺失 | 工具可能成功但用户目标未证实 | 新的获准观察/读取核验；不足则报告未确认，不让 LLM 文案或turn completed代替证据 |

## 验证矩阵（拟定，尚未执行）

先复用项目已有 build/test 入口与 `action-tools-host`、`action-navigation-host`、`action-navigation-negative`、Native broker / PageActions browser tests；避免只测一层 mock 就说实际浏览器通过。

| 层级与场景 | 核心断言 | 证据要求 |
| --- | --- | --- |
| Host + 官方DSH，首步无观察但runtime支持 | 目录与执行职责一致；DOM动作返回观察前置条件；明确URL开页不预读DOM；普通聊天无Actor/审批 | 正式 request/header、tool/result 与 Native dispatch 计数 |
| observe→action，同步单batch/下一step | frozen toolSet 语义不被绕过；新旧目录边界清楚；支持的名字不因瞬态观察条件循环UNKNOWN | 固定fixture model输出，无真实模型请求 |
| runtime确无CU / Native旧版 | 无假工具；可信能力上下文明确；历史名字/仅url参数不能触发补参派发 | 版本能力矩阵、0 Native副作用 |
| 重复不可用工具与混合batch | 一个恢复机会后无进展收敛；不同合法工具仍可推进；不广播跨Agent控制 | 正式turn blocked/工具日志；批次顺序与预算断言 |
| 同源A→A2 / SPA hash与pushState | 保持现有能力；旧ref失效，新观察有效，不靠固定sleep | Host/Native双向时序与旧RFH停止证据 |
| A→B同tab、A→B后台newtab | 导航获准可到达；B正文/APC/截图在分享前均不泄露；授予B后新document grant生效 | 真实Native网络/commit、分享前0捕获、分享后正式读取 |
| `_blank` / window.open / 竞争新页 | 只绑定本次call的实际child；同URL另tab不冒领；没有新页不重复点击 | opener/action/child provenance，真实窗口和标签身份 |
| 重定向A→B→C / 303 / 307 / POST | 导航范围与实际redirect政策逐项核验；新origin不继承read；不cancel+restart模拟redirect | NavigationHandle链、方法/commit/授权记录；禁止重复提交 |
| 204/下载/认证/beforeunload | 未产生新document时不伪造新页面已读；不擅自通过原生对话框 | 实际Native结果与用户可见状态 |
| 授权等待时文档/目标/窗口变化 | 审批不能迁移到新target；过期CAS拒绝，页面未遭补执行 | 正式approval与grant revision前后比较 |
| 导航/捕获中取消、撤权、断线 | 封门先于晚回执；旧Actor/renderer ACK仍指向原目标；不被迟到capture复活 | 既有negative用例扩展+真实Native通道测试 |
| 同URL重载/BFCache/返回历史 | URL相同不代表同document；旧grant/ref失效，不串到恢复页 | 实际document token/RFH/history identity |
| SID/fork/Profile/无痕/跨窗口 | 不继承别的任务/Session/私密Profile权限；移窗不会让源窗口代为控制 | 真实双窗/多SID，sharing前后和负例 |
| 已完成动作后未知回执/重连 | 同call不重复开页/导航/提交；缓存URL不当作收据；不关用户页回滚 | call/physical receipt、target lifecycle、派发次数 |
| 结果确认 | 读到目标内容并满足任务后置条件才判业务完成 | 真实页面证据+用户任务标准，不能只看OK或completed |
| 代表网站回归 | 搜索→跨站资料→返回同源表单、登录跳转、正常浏览并行等通用机制；不加入站点判断 | 同一build/provider/提示/页面与任务标准；正/反例对照 |

建议验收顺序：确定性 Host/DSH 契约 → Native 本地跨origin固定页面/双窗口 → 现有真实任务回归 → 最后才是同条件真实模型验收。最后一层另行按主任务授权开展；本次没有运行任何层，也未重启之前暂停的模型比较任务。

## 适用限制与实施范围

- 本方案只准备当前 Native CU 机制；没有接入 browser-use Python/CDP 或升级 DSH。现有 experimental Playwright workspace 如继续保留，也应消费统一授权/目标事实；不能自动在Native失败后切到更宽backend。
- 不能删除全部同源限制：浏览器页面脚本的同源安全、跨origin iframe、凭据、表单提交与本产品读授权是不同职责。这里只讨论获准的顶层导航/任务新页，不开放任意脚本或跨框架内容。
- 任务级跨站导航范围与新目标首次读取UX，仍是需主任务评审的产品决定；默认方案是先开页，再显式纳入任务访问范围，不能在本次只读阶段擅自扩大授权。
- 更稳定的目录可修复一类错误诱因，不保证模型永不幻觉、页面永不变化或任务完成率。21次错误尚未以当前build复现，不能写成已定位并修复全部CU根因。
- 本轮只新增本文；产品、已安装包、已有统计文档、用户journal与导出均未修改。没有模型/浏览器/Native任务运行，也无编译、自动测试、产品验收通过声明。
