# CU 操作后确认：成熟做法与 Aegis 现状

日期：2026-11-29。检查基线：`291119c91227a0c82274ad1de66e559ed3e1d5ce`。本记录是调研和现状审查，不是新增 CU 修复或整体验收。

后续已针对实际复现的只读交接断点实施窄修；最终范围及分层验证见[导航交接验证](2026-11-29-navigation-readback-validation.zh-CN.md)。以下保留修前检查基线，不把后续结果混写为旧版事实。

结论：需要用操作后的实际状态确认结果；确认可以来自页面结构、控件值、浏览器回执或截图。不是所有操作都必须额外截图，也不是每次都需要多发一次模型请求。已有回执包含足够的新证据时应直接使用；证据不足时再观察。执行器负责提供事实，模型负责结合用户需求判断任务是否完成，两者不能互相冒充。

## 官方资料核对

| 方案 | 已核实的行为 | 可借鉴的边界 |
| --- | --- | --- |
| 本机 Codex Windows CU 插件 | 已安装的 `computer-use/26.1120.50957/docs/guidance.md` 在 Act and refresh 中要求观察、检查、执行一个动作并立即刷新。支持无障碍树与截图两种观察；操作或刷新失败后先重新观察，不沿用旧索引重试。 | Codex 的这份操作指导确实要求动作后重新看状态。不能由此声称所有版本、所有 CU 表面都有一个强制的最终业务验收器。 |
| OpenAI Computer Use API | 操作组执行后把更新截图交回模型；文档还要求核对应用里的实际结果。[官方循环](https://developers.openai.com/api/docs/guides/tools-computer-use) | 截图是观察方式，目标是把真实反馈交回决策方。API 不是 Codex 桌面端内部源码，二者证据分开。 |
| OpenAI Computer drivers | Helper 顺序执行一次动作，随后取截图；不会自动重放 driver 动作。[官方说明](https://developers.openai.com/api/docs/guides/tools-computer-use-sdk-drivers) | 确认可以重读状态，不能把不确定的提交当作失败重新执行。 |
| Playwright MCP | 多数工具默认在动作后带新结构快照，也可以关闭自动附带；导航后旧引用失效。视觉任务可另取截图。[Snapshots](https://playwright.dev/mcp/snapshots) | 不使用视觉模型也能形成动作—观察循环；返回新快照时不必机械再调用 snapshot。 |
| Playwright | 动作前可操作性检查和动作后的断言是不同环节。断言会在期限内重新读取目标状态；页面 load 不代表异步业务处理完成。[Actionability](https://playwright.dev/docs/actionability)、[Assertions](https://playwright.dev/docs/test-assertions)、[Navigations](https://playwright.dev/docs/navigations) | 等待应围绕预期结果，不能只固定睡几秒或等网络完全空闲。测试断言不是让产品按测试题关键词分派任务。 |
| Browser Use 1.0 | 区分运行状态、Agent 自报 success 和 judge 结果；重要外部动作仍应独立核实。Judge 可查看轨迹和末尾截图，但自身也可能出错。[Output](https://docs.browser-use.com/open-source/output) | 结束不等于成功；再问一个模型不是确定事实。其 Cloud V4 judge 是可选能力，不能混同 1.0 库默认行为。[Cloud Judge](https://docs.browser-use.com/cloud/agent/judge) |
| Stagehand v4 | act 返回的是动作执行结果；官方表单范例另外检查实际输入值，并约束最多一次提交、核对未知提交后再考虑重跑。[Act](https://docs.stagehand.dev/v4/basics/act)、[表单范例](https://docs.stagehand.dev/v4/cookbooks/approve-form-submission) | 引用其动作与任务分层、先核实后恢复；不把示例中的简化 submitted 字段当作服务端业务成功证明。 |

## 当前 Aegis 的实际边界

| 场景 | 当前代码事实 | 尚不能据此证明 |
| --- | --- | --- |
| 独立导航、前台展示 | `src/browser/navigation.ts:1–60` 分开记录派发、导航 committed、前台 shown；实际目标标签另有身份。 | 页面正文正确、可继续操作、论文已下载。 |
| 普通左键点击 | `src/host/action-tools.ts:539–550` 在适用的同文档、同请求场景尝试取得新观察，返回 nextObservation 与可见变化。条件不成立时要求新文档观察。 | 有变化不等于目标成功，无变化也不能单独证明失败。 |
| 普通文本、搜索框填写 | `action-tools.ts:534–538` 默认路径尝试新观察；`browser_observe` 返回实际 field_value，缺失或不完整值有明确含义。 | 应用已保存输入或服务端已收到。 |
| checkbox / radio | `action-tools.ts:718–745` 已符合目标时不点击，否则最多点一次再观察；verified 仅限该控件。 | 整份表单或任务已完成。 |
| date / range / select | Native 的 `renderer/actor/type_tool.cc:543–589`、`select_tool.cc:119–152` 已有同步设值后同文档、控件和实际值核对；Host 不因此自动带完整新观察。 | 网页异步保存、服务端收到、整个用户目标完成；也不能据此称 Host 的快速反馈选项已开。 |
| 拖放 / 滚动 / 右键菜单 | 工具说明与 `skills/browser-use/SKILL.md` 要求动作后观察。 | 所有分支都会自动提供足够的任务结果证据。 |
| 表单最终提交、回车 | `action-tools.ts:475–508` 明确派发不等于提交成功；部分回车结果带新观察，普通提交回执要求核对实际结果。未知结果不重放。 | 仅凭 applied、attempted 或页面 URL 就宣称提交成功。 |
| 同源 CU 导航后的交接 | `browser-context.ts:586–619` 在原授权仍有效、目标身份吻合等条件通过后更新资料，并自动观察新目标，把控件放进下一步上下文。它与独立导航回执是不同路径。 | 所有跨站、新页、未共享页都具备同等正文或控件权限。 |
| Native 因 timeout / unknown 退役后的收尾 | `src/host/browser-context.ts:639–664` 仅在同一请求、live step、无插话等门控下尝试一次受限目标页回读；`480–496` 负责呈现该事实。用户 Stop 的取消信号会阻止续读。 | 一般预算用尽或用户 Stop 后都会回读；覆盖正常完成分支的通用业务验收。 |

容易误判的现成能力：`nativeValueFeedback` 的快速填写分支存在且有测试，但正式 installer `browser-context.ts:348–349` 只传 navigationHandoff，没有开启该选项。不能将可选分支测试通过写成生产已启用。默认普通文本填写的新观察仍实际存在，不能反过来说完全没有检查。

## 真实样本能证明到哪里

保存的 Native + Flash 低思考 `cr88-cold1`：用户问“能在当前标签页打开resnet吗”，正式日志 seq39/40 记录同一 tab 的 committed 与 shown。随后“打开了吗”又调用了一次 activate，seq54/55 证实同一 tab 前台展示；页面 URL、文档、SID 与实际可见状态一致，原报告保留 `redundantDisplayCall=true`。

因此该样本证明“已经打开并展示”有真实证据，不再只是猜测；它没有读取正文，也不能用重复 activate 来证明正文核验。不能从这一个样本推断所有 CU 已稳定，更不能覆盖用户此前所有“做到了却停下”的情形。那些情形需逐条关联当时动作回执、后续观察、模型输入与停止原因。

## 建议的最小原则（尚未实施）

1. Native / Provider 输出实际发生了什么、目标身份和新状态。Host 在现有调用内携带这些事实，不增加第二执行器、第二会话库或硬编码任务关键词路由。
2. 模型根据用户目标判断需要核对哪些结果。打开并给用户看，核对实际导航与前台；填写，核对实际值；提交，核对确认页或收据；下载，核对下载终态与交付文件。这里只是证据需求示例，不是待加入的固定任务分派规则。
3. 已有同一目标的新鲜充分观察就复用，欠缺时补最小读取；页面状态不明确再用截图。不要为了“最后一定再看一次”重复激活、重开页面或做无关抓取。
4. 异步结果在请求仍存活、授权有效、未收到 Stop 且未超等待期限时观察。此范围内可以重复读；不能自动重放未知提交。观察仍不足时，准确说明已执行部分和未确认部分；不假装成功，也不把未知写成确定失败。
5. 产品保证权限、文档身份、回执和停止语义；不另造一个通用规则引擎去代替模型理解用户目标。必要时改进工具合同或 Skill，但须先复现具体断点并与原方案对照。

后续验收应覆盖：动作确实生效、动作被拒未派发、已派发但页面结果延迟、导航换文档、新标签交接、成功后普通问答、确认前 Stop / 插话、提交回执丢失。断言同时检查真实页面状态和助手表述；不得只凭工具 completed 或模型说“已完成”判通过。

本轮证据级别：当前源码核对、官方资料调研、既有真实样本复核。没有新增 CU 产品代码，没有声称本轮重新跑过真实 CU 全场景，也没有据此宣布整体验收通过。

独立源码复核记录：`.artifacts/core-repair-20261129/cu-post-action-observation-review-a-v1.zh-CN.md`。已按实际代码修正受限回读的适用条件，补齐同源 CU 导航后自动观察与 Native 同步值核对；没有以未开启选项的测试代替生产路径。
