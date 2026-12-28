# CU-21：停止到达控件与回车派发点

2026-11-21。已接入当前锁定依赖，未升级 DSH、Playwright MCP 或 Playwright core。取消由 DSH/MCP 提供，工具处理器把同一个 AbortSignal 交给现有 Locator API；表单每字段、输入后的提交以及回车真正派发前检查取消。没有新增 Host 状态机或修改审批规则。

## 行为和边界

- 选择、填表、普通输入和逐字输入，取消继续传到现有 Playwright 执行路径。逐字输入与独立 Enter 在 `waitForCompletion` 回调开始时也检查取消，避免等待结束后才发送旧输入。
- 已应用的表单字段、已送达的按键或请求保留；没有撤销、回放或重发。原生键盘一次 press 已开始后的 down/up 区间不在本修复的撤回承诺内。
- UI 继续按正式 DSH 事件显示用户停止和操作结果未知，不能从“已请求取消”推断网页一定没有操作。
- 导航停止确认与切标签的迟到回执另归 CU-26，本提交不关闭该项。

## 实际验证

当前 Provider `0.2.2-rc.1` → MCP `0.0.80` → core `1.63.0-alpha-2026-08-31`。Provider 的实际 MCP CLI 解析到 core SHA256 `e710e7806a254febde7c99b3eb18a1c76a02a106a8bb54246d5e4f2892294763`；pnpm patch hash `wftxpgwe4b5g2labh3fhmuuoai`。修前保留 CU-29，SHA256 `bbb569306359d4cb750054d81bf735b1df1fbbd5717cbca2e5297a4c69c28a46`。

| 验证 | 修前 | 修后 |
| --- | --- | --- |
| 真实 Chromium/MCP 的选择、普通输入、逐字输入、分字段表单和回车 | 待派发的旧动作未被取消，回归失败 | 五种路径通过；下一次显式调用正常，首字段已生效的内容保留 |
| 真实 Aegis 侧栏，批准 Enter 后在派发边界按 Stop，再等 MCP 收到取消才放行 | `c21b2`：Stop 后收到 1 次旧请求 | `c21a2/a3/a4`：三次均 0 旧请求 |
| 真实侧栏，网页已经收到 Enter 才 Stop | 保留 1 次请求 | 三次均保留 1 次，不重发 |
| CU-29 滚动、重载、修饰键、悬停和正常导航回归 | 已通过的基线 | 本轮与停止套件合计 17 项通过 |

侧栏使用正式产品 UI、审批、DSH 日志和真实 Chromium；受控模型只为固定动作顺序。测试 CLI 仅在本机 fixture 的实际等待边界插入闸门，未伪造网页效果。早期 `c21b1/a1` 因测试 CLI 的 shebang 位置错误未进入任务，排除于业务结果。

原题使用实际默认 Provider，无测试闸门；每题 300 秒上限，Gemma 和 DeepSeek 各跑一次。

| 原题 | Gemma 26B | DeepSeek V4.1 Flash |
| --- | --- | --- |
| N01：从 PyPI 查找并打开 httpx 项目 | 通过；35.348 秒，46,987 累计 Token | 通过；49.076 秒，93,444 累计 Token。搜索遇验证页后自行进入项目页，原站正文已读；评分器因末次 find 不含 URL 未自动判分，按最后导航和后续同页证据人工核对 |
| N14：选择 Einstein、success 并读原话 | 通过；27.631 秒，29,241 累计 Token | 通过；29.835 秒，31,302 累计 Token |

以上 Token 为 SDK 累计输入输出消耗，不是单次上下文峰值。四轮均正常结束。原题验证的是正常功能没有回归；停止的因果证据来自上面的侧栏对照。

证据：[侧栏修前](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-c21b2.json)、[修后 1](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-c21a2.json)、[修后 2](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-c21a3.json)、[修后 3](../../../.artifacts/browser-cu-release-bench-20261120/playwright-workspace-pw-ws-c21a4.json)、[原题目录](../../../.artifacts/browser-cu-release-bench-20261120/cu21-targeted-results)、[回归](../tests/playwright-action-stop.test.ts)。独立审查复核了补丁、真实依赖解析和 b2/a2 原始轨迹，无阻断项。

设计依据：[MCP cancellation 的通知与竞态语义](https://modelcontextprotocol.io/specification/2025-11-25/basic/utilities/cancellation)、[Playwright 官方键盘工具](https://github.com/microsoft/playwright/blob/main/packages/playwright-core/src/tools/backend/keyboard.ts)。实际实现以本地锁定版本源码为准。
