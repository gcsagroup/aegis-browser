# CU-26：取消后的导航与标签交接

2026-11-21。已接入锁定的 DSH Provider `0.2.2-rc.1`、Playwright MCP `0.0.80`、core `1.63.0-alpha-2026-08-31`。没有升级框架或改动审批规则。目标是让同一工作区的下一次工具调用等旧处理结束，避免旧切换迟到后改写当前标签。

## 谁负责什么

- DSH/MCP 继续负责用户 Stop、转向及原 AbortSignal。Context 的 ensure/new/select 和显式导航/后退接收该信号，在异步返回后、提交当前标签前检查；已经发生的物理前台切换不作撤回承诺。
- 仅独立创建、非附接/远程/扩展/共享的 Chromium 工作区，BrowserBackend 复用 Playwright 的 Semaphore 按工作区串行执行工具。排队取消的调用获得执行机会时先检查信号，不能执行已取消的关页等动作。
- 已开始的显式导航因外部取消结束时，向同一页发送 `Page.stopLoading`，等浏览器确认后才释放工具队列。拒绝或五秒未确认则保留禁用事实，拒绝该工作区后续调用；诊断沿用 `Action outcome unknown:`，进入现有 Host 收尾处理。
- 不是输入或 HTTP 事务的撤销。网站已经收到的请求、页面脚本效果、已经启动的下载和异步文件保存可能保留；没有回放或自动重发。

## 验证结果

| 验证范围 | 结果 |
| --- | --- |
| 同版本真实 Chromium/MCP 直接回归 | 修前基线不能阻止新工具越过旧处理，不能确认停载；修后切标签三轮及停载确认/拒绝/超时共七项通过 |
| 真实 Aegis 侧栏，停止切到第二张后立即发新任务 | `c26a1/a2/a3` 三次均先等待旧 handler，旧处理结束后 Enter 只到原第一张一次；没有发到第二张 |
| 同侧栏随后正常切第三张 | 三次均到第三张，真实 Enter 各一次 |
| 实际默认 Provider，无镜像，导航 Stop 和转向 | `c26nav`：两条旧导航各仅一个 pending GET，取消后连接关闭，没有迟到重定向/POST；新任务等旧连接关闭后到新地址，POST 一次 |
| CU-21/CU-29 相关真实浏览器回归 | 三个套件合计 24 项通过；最后只补两条失败诊断前缀后再跑 CU-26 七项，全通过 |

三次切标签侧栏和默认导航侧栏验证时 core SHA256 为 `9dbc1451621824974a6bae547190625aefd74bc1efe707db5d11a30c1632d0ad`。最终版只将两条停载未确认错误加上现有 Host 可识别的结果未知前缀，SHA256 `789466f851474b5d821f2807f70ca6d254a4e2286bce2e0bc787d64af82c52cf`，pnpm hash `txymkoiqlts7le6sgc5yey26lu`。最终七项覆盖了该诊断断言；没有更改成功交接分支。独立审查复核了实际 Provider 解析、逐轮请求和最终诊断。

测试侧栏用受控模型固定动作顺序，仍通过真实 UI、正式审批、官方 DSH 日志和真实网页效果判断。专项原题另用真实模型、实际默认 Provider、原问题、300 秒上限，无测试闸门。

| 原题 | Gemma 26B | DeepSeek V4.1 Flash |
| --- | --- | --- |
| B02：点击打开新窗口，读取新页标题 | 通过；31.578 秒 / 72,277 累计 Token。无效 ref 后自行纠正，真实开页、切标签，以绑定 URL 的属性读取取得 h1 | 通过；41.488 秒 / 112,959 累计 Token |
| B23：Coursera 专项、机构、实践项目、技能 | 未通过；两次原题分别 37.442 秒 / 34,377 Token、36.533 秒 / 26,033 Token。模型把 AX 整行当选择器，并遇评测拒批；保留 CU-16/20，不为本题追加提示或特例 | 原题证据齐全；81.351 秒 / 231,340 Token。实际读详情、展开项目和全部技能；完成后关闭技能弹窗被评测拒绝，既有评分器未自动计分，按题意和逐份正文人工核对 |

原题说明正常能力及剩余模型/评测问题；停止和标签隔离的因果证据来自专项。允许纠偏，未要求第一下绝对成功或每轮更快。

完整 Node 自动化另跑 879 项：855 通过、22 失败、2 取消。当前失败涉及未先 observe 的旧 Native value feedback fixture、消息插入的终态断言及模型选择的官方投影；对应套件没有启用 Playwright 工作区，未经过本补丁路径。它们单列复核，不将全库写成全绿，也不扩大本次 CU-26 改动范围。浏览器 C++ 未修改，没有重编 Chromium。

证据：[切标签侧栏 1](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-c26a1.json)、[侧栏 2](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-c26a2.json)、[侧栏 3](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-c26a3.json)、[默认入口导航](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-c26nav.json)、[原题](../../../.artifacts/browser-cu-release-bench-20261120/cu26-targeted-results)、[最终七项](../../../.artifacts/browser-cu-release-bench-20261120/cu26-final-diagnostic-regression.log)、[全库结果](../../../.artifacts/browser-cu-release-bench-20261120/cu26-full-unit.log)。

依据：[MCP 取消通知并不等待对方完成](https://modelcontextprotocol.io/specification/2025-11-25/basic/utilities/cancellation)、[Playwright Context](https://github.com/microsoft/playwright/blob/main/packages/playwright-core/src/tools/backend/context.ts)、[Chromium 159 的整页停载实现](https://github.com/chromium/chromium/blob/159.0.8154.6/content/browser/devtools/protocol/page_handler.cc#L2036-L2044)。后退、带 URL 新标签和下载路径有源码传递覆盖，但没有据此宣称这些路径的取消均完成真实侧栏验收。
