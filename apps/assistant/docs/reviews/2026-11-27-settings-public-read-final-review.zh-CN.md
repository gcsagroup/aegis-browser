# 设置导航与公开读取最终窄修独立复核

2026-11-27。审查者 `tool_loop_plan_review`。只读当前源码、测试、构建输出和原始日志；未构建、运行测试、启动模型或修改产品。结论：本次源码未发现新的阻断缺陷；**集成验收尚未全绿**，green2 唯一 Native 模型菜单用例仍失败，不能把静态结论写成该入口通过。

实际修复边界：

- [conversation-settings.ts](C:/Users/admin/Documents/ChatGPT/aegis-browser/apps/assistant/src/client/conversation-settings.ts:81) 的固定 Profile 导航只合并在途请求、清理自身禁用状态、在未 dispose 时报告固定安全错误；异步成功或失败都不再关闭菜单，也不受权限查询的 SID/generation 刷新影响。[历史菜单激活](C:/Users/admin/Documents/ChatGPT/aegis-browser/apps/assistant/src/client/conversation-settings.ts:101) 与[模型菜单激活](C:/Users/admin/Documents/ChatGPT/aegis-browser/apps/assistant/src/client/model-picker.ts:27) 分别同步关闭自己的原菜单。不存在旧回执选择并关闭新菜单的代码路径；关闭菜单不承诺回滚已经发出的原生导航。
- 权限读取与撤销仍用 `current(version,id)` 同时检查 disposed、菜单可见、generation 和当前 SID；没有把 Profile 导航的放行范围移植给权限操作。[app.ts](C:/Users/admin/Documents/ChatGPT/aegis-browser/apps/assistant/src/client/app.ts:943) 只在历史菜单 open→closed 时调用 `settings.closed()`，已经隐藏时不制造权限生命周期变更。[select()](C:/Users/admin/Documents/ChatGPT/aegis-browser/apps/assistant/src/client/app.ts:1706) 开始时清旧错误，绑定加载完成处不再抹掉期间新产生的 view 操作错误。
- [public-read.ts](C:/Users/admin/Documents/ChatGPT/aegis-browser/apps/assistant/src/public-read.ts:14) 只从预算内解析成功的顶层对象累积 `truncated === true`；`failed` 改为累积，故不会因先看到 blocked 就放弃后续预算内的截断事实。[firecrawl.ts](C:/Users/admin/Documents/ChatGPT/aegis-browser/apps/assistant/src/host/firecrawl.ts:141) 将此事实并入最终 JSON 的截断字段。没有递归解释 markdown，没有改变 MCP `isError`、资源准入上限、后执行持久 content 投影或既有取消合同。超预算部分仍不猜测；已解析的明确 blocked 仍优先 failed。

原始验证记录：

- `public-read-review-red-tests.log` 保留 4/4 失败：两个 truncated 丢失、连续回放设置错误丢失、模型菜单设置错误丢失。
- `public-read-and-settings-green2-tests.log` 已完整结束，187 tests、186 pass、1 fail、0 cancelled/skip；对应 exit JSON 为 1。两个 truncated、全部 8 连续回放、更新后的 settings-dialog 两项及新增 settings-navigation-generation 九项均通过。唯一失败是 test 120“model configuration from picker reports its failed fixed settings request while history is already closed”，超时且状态栏为空。原红不能被覆盖为成功。
- 九个新单测覆盖同 SID 权限乱序、跨 SID 导航错误、隐藏历史菜单、同步消费、迟回重开菜单、dispose、迟到撤权及请求合并。旧 settings-dialog 更新为同步关闭原菜单后，仍保留 coalesce、固定安全错误、dispose 和跨 SID 权限隔离断言，没有仅删除旧断言了事。它们是 JSDOM 模块测试，不是实际 Chromium 设置导航验收。连续回放覆盖原来真实失败的绑定时序，但未看到以门闩分别强制 select.ready 前/后错误返回的两种集成顺序。
- 唯一失败的[新 Native 驱动](C:/Users/admin/Documents/ChatGPT/aegis-browser/apps/assistant/tests/native-browser-app.test.ts:1796) 尚缺前置观测：直接点击 model-toggle，未等其 enabled 或断言父 model-picker 可见；setup.open 只等待输入、共享与 add-pages 就绪。配置子按钮常驻 DOM，自身 `hidden=false` 不代表父菜单已打开，而实际 toggle 在目录未准备好时禁用、配置 handler 对隐藏父菜单直接返回。这是与 `requests=0/status空` 相容的可证伪假设，当前失败日志没有请求计数/父菜单状态，**尚不能确认为驱动缺陷，也不能确认为修复后的产品缺陷**。应先记录这三个前置事实，保留原失败。
- 当前 peer 的 `small-blocked-after-truncated` 实际顺序是 truncated 块在前、blocked 块在后，能抓截断事实丢失，但不单独证明 blocked 在前也不会提前返回。源码已正确累积；最薄额外覆盖是将两块倒序，正式结果仍 failed 且 truncated=true，无需扩大机制。
- 构建 exit 0 来自根执行记录；本审没有重跑构建。当前 dist 源模块中能读到本次同步消费和 select 起点清理改动。真实 LLM 与实际 Chromium 窗口不在本次 green2 的证据范围。

现有 TLA 模型只映射仍存在的状态，不替已删除的状态再造全局机器：

| 现有模型 | 当前仍可映射的边界 | 本次不能由它证明 |
|---|---|---|
| [ViewRequests](C:/Users/admin/Documents/ChatGPT/aegis-browser/apps/assistant/formal/ViewRequests.tla:9) | 权限 state/revoke 的消费者代次、SID/context、dispose、迟回不能发布，旧请求不能清当前占用；取消不等于原操作回滚 | `Fresh` 明确要求 open、epoch、context，**不适用于**本次允许关菜单/换 SID 后报告安全错误的固定 Profile 导航。也不建模同步菜单激活、全局 operationError、binding.ready 返回顺序、HTTP 或原生导航。README 源码映射表中的 conversation-settings 泛称应按“权限支路”理解，不能扩称整个 facade 已证。 |
| [ModelPickerLifecycle](C:/Users/admin/Documents/ChatGPT/aegis-browser/apps/assistant/formal/ModelPickerLifecycle.tla:23) | selection 由正式投影确认、按 SID 保留 pending/等待提示、旧目录回包隔离、dispose 退休 | 没有 configure 导航、menu open/close、焦点、事件冒泡或 operationError 状态；不能证明本次模型菜单入口或其集成红例。公平性只承诺本地 Alarm 被调度，不承诺网络完成。 |
| [WebUiLifecycle](C:/Users/admin/Documents/ChatGPT/aegis-browser/apps/assistant/formal/WebUiLifecycle.tla:6) | Native 设置页面 connect/disconnect/import 与 cleanup，旧初始化不能留下多套 handler | 不包含助手菜单、Profile 单例导航、SID 加载、错误呈现、真实 DOM/Polymer；不能由初始化模型推断设置导航或 UI 已通过。 |

本次独立重新计算冻结 manifest 中全部 51 个 formal 路径：零 hash 漂移；6 个 `.tla` 也逐项与 `formal-20261127-stage-closeout/model-hashes.json` 一致。相关 SHA256：ViewRequests `49F866E865D8DDD81CC3F994897F407239100A76E7EFF89C3E9BFDEA196875CE`；ModelPickerLifecycle `6D4943382F837C0A1FEF6312FEB25CA64170ACE6F058576F88341168162380ED`；WebUiLifecycle `A4873FDE81C0D8016DE0AEC2C248D5DDDE32DF07086D2B96B26C7B428A093023`。未修改模型或重跑 TLC；原 runner 的 exit/oracle 错误及其已核定反例仍保留，不能借此次映射更改历史记录。

## 终版四项定向补审（追加，不替换前述失败）

只读核验 `settings-order-final-tests.log`：4 tests、4 pass、0 fail/cancelled/skip，10.10 秒；分别为 blocked→truncated 倒序、模型菜单固定设置失败、error-before-binding、error-after-binding。没有重跑任何测试。原 green2 的 186/187、exit 1 仍是原次结果；本次四项定向通过不冒充重新运行整个十文件集。

当前[模型菜单驱动](C:/Users/admin/Documents/ChatGPT/aegis-browser/apps/assistant/tests/native-browser-app.test.ts:1796) 先等待 `model-toggle.disabled === false`，点击后明确断言父 `model-picker.hidden === false`，才点击配置项。保留了实际 settings 请求恰好一次、固定安全错误显示且无 PRIVATE、SID 不变、零模型调用的正式断言。此前驱动确实缺少这两个前置条件；同一生产源码在只补前置等待/可见性检查后通过，支持将最后一项红例归为驱动未建立可操作菜单的前置条件问题。原失败瞬间没有记录 toggle/panel/request 数量，因此不追造“当时已证实 requests=0”的历史观测，也不将原先两条真实错误丢失回归混成驱动问题。

新增的[两种顺序](C:/Users/admin/Documents/ChatGPT/aegis-browser/apps/assistant/tests/native-browser-app.test.ts:1817) 使用真实构建 UI、TCP、官方 Host/Client 与受控 Native/模型 fixture：拦住目标 SID 的 `session/follow` 打开请求，同时分别拦住 settings 请求的 503 回包。before 分支先放错误，并等 facade 的配置禁用状态解除后才放行 follow；after 分支先放 follow，等模型菜单启用证明绑定/目录就绪，再放错误。两支都检查安全错误仍显示、草稿与目标 SID 保留、恰好一次导航请求且零模型调用。门闩确实控制了绑定两侧时序，而非依赖一次自然调度碰巧经过。

[倒序 peer](C:/Users/admin/Documents/ChatGPT/aegis-browser/apps/assistant/tests/support/firecrawl-server.ts:36) 的第一块为 `blocked:true`，第二块才有 `truncated:true`。[正式 Host 用例](C:/Users/admin/Documents/ChatGPT/aegis-browser/apps/assistant/tests/firecrawl-host.test.ts:192) 仍检查成功 MCP 的 `isError=false`、最终 JSON 合法且完整 UTF-8 字节数不超过 120000、failed 与 truncated 同时保留、下一次模型请求的事实为 failed、Client 不误标 unknown。这补上了先前“遇 blocked 立即返回”的覆盖缺口。

重新计算本次涉及的五个生产文件 SHA256，与上次独审完全一致：

| 文件 | SHA256 |
|---|---|
| `src/public-read.ts` | `A21A465953C4C18E38D87DB6F3D70D00A3C3806DA6F2B13E54FBA7247F9DCDA4` |
| `src/host/firecrawl.ts` | `244A3C3751ECC71BC10E44D6C86D41019B39FF1D2830C6E2A098DA503121CFC1` |
| `src/client/conversation-settings.ts` | `4F8A3E431B913160948832100DDEB8427C59E5A63755D3A0301D9AADD69D9D46` |
| `src/client/model-picker.ts` | `C10831FFE091C44AC3FF6DB774F977510E0EDD27E1D05410F19BFED39FC052F0` |
| `src/client/app.ts` | `4EB39012E9C47A217F90199F16FE1BED57D4926B4C889D739392DE4A5B54107F` |

冻结 manifest 内全部 51 个 formal 路径再次核对仍零漂移。上表三个模型的映射限制完全保留：本次导航错误和同步菜单语义由实际源码及受控集成测试支持，**不是旧 TLA 模型新增证明了导航正确性**；无需为已经删除的 async-close/generation 状态另造全局机器。实际 Chromium 窗口、真实 Profile 单例路由及真实 LLM 仍未由这四项证明。

运行回执限制：本次读取到 `settings-order-final-build.log` 为 0 字节，TAP 四项结尾完整；根确认当时没有另存 final exit JSON。根执行工具回执为 build session 51960 exit 0、最终 target session 55099 exit 0；本审独立核实的是落盘 TAP 4/4，两个进程 exit 0 来自根执行回执转述，并非独立落盘 JSON 或由空日志推导。没有为补回执而重跑构建或测试。
